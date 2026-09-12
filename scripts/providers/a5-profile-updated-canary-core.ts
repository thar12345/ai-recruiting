import { createHash } from "node:crypto";

import { canonicalStrategyJson } from "@provena/domain";

/**
 * PRO-185: does Search `metadata.updated_at` describe the person's own
 * activity or the provider's refresh of its cached record? Two three-row
 * Searches over one broad current-title group read the oldest and the newest
 * `updated_at` values beside each row's employment dates. Only dates are
 * inspected, only aggregate dates and counts are reported, and every other
 * response value is discarded in memory.
 */
export const a5ProfileUpdatedCanaryCaseId = "profile_updated_meaning" as const;

export type A5ProfileUpdatedOrder = "asc" | "desc";

const orders: readonly A5ProfileUpdatedOrder[] = Object.freeze(["asc", "desc"]);

const filters = Object.freeze({
  op: "and",
  conditions: Object.freeze([
    Object.freeze({
      op: "or",
      conditions: Object.freeze([
        Object.freeze({
          field: "experience.employment_details.current.title",
          type: "[.]",
          value: "Software Engineer",
        }),
      ]),
    }),
  ]),
});

export function a5ProfileUpdatedSearchRequest(order: A5ProfileUpdatedOrder) {
  return Object.freeze({
    fields: Object.freeze([
      "metadata.updated_at",
      "experience.employment_details.current",
      "experience.employment_details.past",
    ] as const),
    filters,
    limit: 3 as const,
    sorts: Object.freeze([
      Object.freeze({ field: "metadata.updated_at", order }),
    ]),
  });
}

export type A5ProfileUpdatedSearchRequest = ReturnType<
  typeof a5ProfileUpdatedSearchRequest
>;

export function a5ProfileUpdatedCanaryPlan() {
  const requests = orders.map((order) => a5ProfileUpdatedSearchRequest(order));
  const requestChecksum = createHash("sha256")
    .update(
      canonicalStrategyJson({
        caseId: a5ProfileUpdatedCanaryCaseId,
        requests,
      }),
    )
    .digest("hex");
  return Object.freeze({
    apiVersion: "2025-11-01" as const,
    caseId: a5ProfileUpdatedCanaryCaseId,
    maximumCalls: 2 as const,
    // Two Searches of at most three rows at 30 milli-credits per row.
    maximumMilliCredits: 180 as const,
    minimumCreditsRemaining: 200,
    orders,
    requestChecksum,
    requests,
  });
}

export type A5ProfileUpdatedSearchAnswer =
  | Readonly<{
      body: unknown;
      creditsUsedMilli: number | null;
      dispatched: true;
      outcome: "accepted";
    }>
  | Readonly<{
      creditsUsedMilli: number | null;
      dispatched: boolean;
      httpStatus: number | null;
      outcome: "failed";
    }>;

export type A5ProfileUpdatedCanaryDependencies = Readonly<{
  now: () => number;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: string;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /** Free account preflight that refuses below the plan's credit reserve. */
  openAccount: () => Promise<
    Readonly<{
      creditsRemaining: number | null;
      readBalanceAfter: () => Promise<number | null>;
      search: (
        request: A5ProfileUpdatedSearchRequest,
      ) => Promise<A5ProfileUpdatedSearchAnswer>;
    }>
  >;
}>;

const dayMilliseconds = 86_400_000;

/** The leading calendar day of an ISO date or date-time; partial dates take their first day. */
export function a5ProfileUpdatedDay(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/u.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = match[2] === undefined ? 1 : Number(match[2]);
  const day = match[3] === undefined ? 1 : Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const epoch = Date.UTC(year, month - 1, day);
  return Number.isFinite(epoch) ? Math.floor(epoch / dayMilliseconds) : null;
}

function isoDay(day: number): string {
  return new Date(day * dayMilliseconds).toISOString().slice(0, 10);
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

type RowDates = Readonly<{
  latestEmploymentChangeDay: number | null;
  updatedDay: number | null;
}>;

/** Dates only: the row's `updated_at` day and its latest employment start or end day. */
function rowDates(profile: unknown): RowDates {
  const row = record(profile);
  const updatedDay = a5ProfileUpdatedDay(record(row?.metadata)?.updated_at);
  const employment = record(record(row?.experience)?.employment_details);
  const days: number[] = [];
  for (const scope of ["current", "past"] as const) {
    const entries = employment?.[scope];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const values = record(entry);
      for (const key of ["start_date", "end_date"] as const) {
        const parsed = a5ProfileUpdatedDay(values?.[key]);
        if (parsed !== null) days.push(parsed);
      }
    }
  }
  return Object.freeze({
    latestEmploymentChangeDay: days.length === 0 ? null : Math.max(...days),
    updatedDay,
  });
}

export type A5ProfileUpdatedOrderSummary = Readonly<{
  actualMilliCredits: number | null;
  billing: "mismatch" | "reconciled" | "unknown";
  /** Rows whose latest employment start or end falls within 30 days before `updated_at`. */
  employmentChangeWithin30DaysOfUpdate: number;
  /** Smallest whole-day gap from a row's latest employment change to its `updated_at`. */
  minimumDaysFromEmploymentChangeToUpdate: number | null;
  order: A5ProfileUpdatedOrder;
  orderedAsRequested: boolean;
  outcome: "accepted";
  returned: number;
  rowsWithEmploymentDates: number;
  rowsWithUpdatedAt: number;
  updatedAtMaximumDay: string | null;
  updatedAtMinimumDay: string | null;
  /** Largest whole-day gap from a row's `updated_at` to the observation day. */
  updatedAtMaximumAgeDays: number | null;
}>;

/** Closed aggregate of one accepted answer; no value but dates and counts leaves. */
export function summarizeA5ProfileUpdatedAnswer(
  order: A5ProfileUpdatedOrder,
  body: unknown,
  creditsUsedMilli: number | null,
  observedDay: number,
): A5ProfileUpdatedOrderSummary | null {
  const profiles = record(body)?.profiles;
  if (!Array.isArray(profiles) || profiles.length > 3) return null;
  const rows = profiles.map(rowDates);
  const updated = rows.flatMap((row) =>
    row.updatedDay === null ? [] : [row.updatedDay],
  );
  const gaps = rows.flatMap((row) =>
    row.updatedDay === null || row.latestEmploymentChangeDay === null
      ? []
      : [row.updatedDay - row.latestEmploymentChangeDay],
  );
  const ordered = updated.every((day, index) =>
    index === 0
      ? true
      : order === "asc"
        ? day >= updated[index - 1]!
        : day <= updated[index - 1]!,
  );
  return Object.freeze({
    actualMilliCredits: creditsUsedMilli,
    billing:
      creditsUsedMilli === null
        ? "unknown"
        : creditsUsedMilli === profiles.length * 30
          ? "reconciled"
          : "mismatch",
    employmentChangeWithin30DaysOfUpdate: gaps.filter(
      (gap) => gap >= 0 && gap <= 30,
    ).length,
    minimumDaysFromEmploymentChangeToUpdate:
      gaps.length === 0 ? null : Math.min(...gaps),
    order,
    orderedAsRequested: ordered,
    outcome: "accepted",
    returned: profiles.length,
    rowsWithEmploymentDates: rows.filter(
      (row) => row.latestEmploymentChangeDay !== null,
    ).length,
    rowsWithUpdatedAt: updated.length,
    updatedAtMaximumAgeDays:
      updated.length === 0 ? null : observedDay - Math.min(...updated),
    updatedAtMaximumDay:
      updated.length === 0 ? null : isoDay(Math.max(...updated)),
    updatedAtMinimumDay:
      updated.length === 0 ? null : isoDay(Math.min(...updated)),
  });
}

/**
 * The oldest `updated_at` of a pool of this size being only weeks old, with no
 * employment change near it, reads as a provider refresh time rather than the
 * person's own activity. It is an indication for the operator, not proof.
 */
function indication(
  ascending: A5ProfileUpdatedOrderSummary,
  descending: A5ProfileUpdatedOrderSummary,
) {
  if (
    ascending.updatedAtMaximumAgeDays === null ||
    ascending.rowsWithUpdatedAt === 0 ||
    descending.rowsWithUpdatedAt === 0
  )
    return "indeterminate" as const;
  const nearChanges =
    ascending.employmentChangeWithin30DaysOfUpdate +
    descending.employmentChangeWithin30DaysOfUpdate;
  return ascending.updatedAtMaximumAgeDays <= 90 && nearChanges === 0
    ? ("provider_refresh_time_indicated" as const)
    : ("person_activity_not_excluded" as const);
}

/**
 * A manual canary is not business intent. A crashed or uncertain canary keeps
 * its journal and cannot be replayed into a second paid operation.
 */
export async function executeA5ProfileUpdatedCanary(
  command: Readonly<{
    authorizedRequestChecksum: string;
    expectedSourceChecksum: string;
    sourceChecksum: string;
  }>,
  dependencies: A5ProfileUpdatedCanaryDependencies,
) {
  const plan = a5ProfileUpdatedCanaryPlan();
  const observedAt = dependencies.now();
  const base = {
    schemaVersion: 1,
    observedAt: new Date(observedAt).toISOString(),
    caseId: plan.caseId,
    sourceChecksum: command.sourceChecksum,
    requestChecksum: plan.requestChecksum,
    maximumCalls: plan.maximumCalls,
    estimatedMaximumMilliCredits: plan.maximumMilliCredits,
    minimumCreditsRemaining: plan.minimumCreditsRemaining,
    apiVersion: plan.apiVersion,
  } as const;
  if (
    !/^[0-9a-f]{64}$/u.test(command.sourceChecksum) ||
    command.expectedSourceChecksum !== command.sourceChecksum ||
    command.authorizedRequestChecksum !== plan.requestChecksum
  )
    return { ...base, outcome: "authorization_mismatch", calls: 0 } as const;
  if (
    !(await dependencies.claim({
      caseId: plan.caseId,
      requestChecksum: plan.requestChecksum,
      sourceSha: command.sourceChecksum.slice(0, 40),
    }))
  )
    return { ...base, outcome: "attempt_already_retained", calls: 0 } as const;

  let account;
  try {
    account = await dependencies.openAccount();
  } catch {
    return {
      ...base,
      outcome: "account_preflight_refused_no_paid_call",
      calls: 0,
    } as const;
  }
  const creditsRemainingBefore = account.creditsRemaining;
  const observedDay = Math.floor(observedAt / dayMilliseconds);
  const summaries: A5ProfileUpdatedOrderSummary[] = [];
  let calls = 0;
  for (const [index, order] of plan.orders.entries()) {
    let answer: A5ProfileUpdatedSearchAnswer;
    try {
      answer = await account.search(plan.requests[index]!);
    } catch {
      return {
        ...base,
        creditsRemainingBefore,
        outcome: "dispatch_or_configuration_unknown",
        calls: null,
        orders: summaries,
      } as const;
    }
    if (answer.dispatched) calls += 1;
    const summary =
      answer.outcome === "accepted"
        ? summarizeA5ProfileUpdatedAnswer(
            order,
            answer.body,
            answer.creditsUsedMilli,
            observedDay,
          )
        : null;
    if (summary === null)
      return {
        ...base,
        creditsRemainingBefore,
        creditsRemainingAfter: await account
          .readBalanceAfter()
          .catch(() => null),
        outcome: "search_did_not_complete",
        calls,
        failedOrder: order,
        httpStatus: answer.outcome === "failed" ? answer.httpStatus : null,
        actualMilliCredits: answer.creditsUsedMilli,
        orders: summaries,
      } as const;
    summaries.push(summary);
  }
  const creditsRemainingAfter = await account
    .readBalanceAfter()
    .catch(() => null);
  const [ascending, descending] = summaries;
  const blocked = summaries.some(
    (summary) =>
      summary.billing !== "reconciled" || !summary.orderedAsRequested,
  );
  return {
    ...base,
    creditsRemainingBefore,
    creditsRemainingAfter,
    outcome: blocked ? "acceptance_blocked" : "operator_assessment_required",
    calls,
    orders: summaries,
    indication: indication(ascending!, descending!),
    sourcePiiRetention: "memory_only_dates_and_counts_reported",
  } as const;
}
