import { createHash } from "node:crypto";

import type { ProfessionalSearchPort } from "@provena/application";
import {
  sourcingCrustSearchTransportRequestSchema,
  sourcingProfessionalSearchProjectionV1,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import type { ObservedHttp } from "./a5-strategy-pacing-canary-core.ts";

export type A5RateWindowCanaryCase = "sourcing_search_rate_window";

export const a5RateWindowCanaryCases: readonly A5RateWindowCanaryCase[] = [
  "sourcing_search_rate_window",
];

/** Stop before any Search whose reserved liability would pass one credit. */
const cumulativeMilliCreditCeiling = 1_000;
const reserveCredits = 200;
const searchCount = 2;
const searchMilliCreditsPerRow = 30;

/** Synthetic literals only: current software engineers who are not interns. */
const filters = {
  op: "and",
  conditions: [
    {
      op: "or",
      conditions: [
        {
          field: "experience.employment_details.current.title",
          type: "[.]",
          value: "Software Engineer",
        },
      ],
    },
    { field: "basic_profile.headline", type: "(!)", value: "Intern" },
  ],
};

/** Fixed, reviewable packet: two identical `limit: 1` Searches, back to back. */
export function a5RateWindowCanaryPlan(caseId: A5RateWindowCanaryCase) {
  const request = sourcingCrustSearchTransportRequestSchema.parse({
    fields: [...sourcingProfessionalSearchProjectionV1],
    filters,
    limit: 1,
    sorts: [{ field: "crustdata_person_id", order: "asc" }],
  });
  const packet = {
    apiVersion: "2025-11-01",
    purpose: "rate_window_reset_is_not_a_cooldown",
    request,
    searches: searchCount,
    spacing: "back_to_back",
  } as const;
  return Object.freeze({
    ...packet,
    caseId,
    cumulativeMilliCreditCeiling,
    estimatedMaximumMilliCredits:
      searchCount * request.limit * searchMilliCreditsPerRow,
    maximumReturnedProfiles: searchCount * request.limit,
    requestChecksum: createHash("sha256")
      .update(canonicalStrategyJson(packet))
      .digest("hex"),
    reserveCredits,
  });
}

export type A5RateWindowAccountRead = Readonly<{
  credits: number | null;
  http: readonly ObservedHttp[];
}>;

export type A5RateWindowCanaryDependencies = Readonly<{
  now: () => number;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: string;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /** Free account reads: remaining credits and each answer's rate headers. */
  readAccount: () => Promise<A5RateWindowAccountRead>;
  /** The reviewed Search adapter, reporting every HTTP response it receives. */
  createSearch: (
    observe: (http: ObservedHttp) => void,
  ) => Promise<ProfessionalSearchPort>;
}>;

/**
 * A manual canary is not business intent. Output is an aggregate allowlist:
 * no profile field, person identifier, request id or credential crosses.
 */
export async function executeA5RateWindowCanary(
  command: Readonly<{
    caseId: A5RateWindowCanaryCase;
    authorizedRequestChecksum: string;
    expectedSourceSha: string;
    sourceSha: string;
  }>,
  dependencies: A5RateWindowCanaryDependencies,
) {
  const plan = a5RateWindowCanaryPlan(command.caseId);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: plan.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    apiVersion: plan.apiVersion,
  } as const;
  if (
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.expectedSourceSha !== command.sourceSha ||
    command.authorizedRequestChecksum !== plan.requestChecksum
  )
    return { ...base, outcome: "authorization_mismatch" } as const;
  if (
    !(await dependencies.claim({
      caseId: plan.caseId,
      requestChecksum: plan.requestChecksum,
      sourceSha: command.sourceSha,
    }))
  )
    return { ...base, outcome: "attempt_already_retained" } as const;
  const before = await dependencies.readAccount();
  if (before.credits === null || before.credits < reserveCredits)
    return {
      ...base,
      outcome: "reserve_protected",
      accountCreditsBefore: before.credits,
      accountHttpBefore: before.http,
    } as const;

  let lastHttp: ObservedHttp | null = null;
  const search = await dependencies.createSearch((http) => {
    lastHttp = http;
  });
  const calls: Record<string, unknown>[] = [];
  let spentMilli = 0;
  let windowResetWithoutCooldown = 0;
  const startedAt = dependencies.now();
  let previousEnd: number | null = null;
  for (let ordinal = 1; ordinal <= plan.searches; ordinal += 1) {
    const liability = plan.request.limit * searchMilliCreditsPerRow;
    if (spentMilli + liability > cumulativeMilliCreditCeiling) break;
    lastHttp = null;
    const began = dependencies.now();
    const result = await search.search(plan.request, {
      correlationId: "a5-rate-window-canary",
      deadline: new Date(began + 30_000),
    });
    const ended = dependencies.now();
    const http = lastHttp as ObservedHttp | null;
    const accepted = result.outcome === "accepted";
    if (
      accepted &&
      http?.rateLimitReset !== null &&
      http?.rateLimitReset !== undefined &&
      (http.rateLimitRemaining ?? 0) > 0 &&
      result.metadata.retryAfterMs === null
    )
      windowResetWithoutCooldown += 1;
    calls.push({
      id: `search_${ordinal}`,
      endpoint: "professional_search_adapter",
      startedAfterMs: began - startedAt,
      gapAfterPreviousMs: previousEnd === null ? null : began - previousEnd,
      durationMs: ended - began,
      http,
      providerDispatched: result.dispatched,
      providerOutcome: result.outcome,
      providerErrorCode: accepted ? null : result.errorCode,
      returnedProfiles: accepted ? result.value.profiles.length : null,
      totalCount: accepted ? result.value.totalCount : null,
      creditsMilli: result.metadata.creditsUsedMilli,
      rateRemaining: result.metadata.rateRemaining,
      adapterRetryAfterMs: result.metadata.retryAfterMs,
    });
    previousEnd = ended;
    spentMilli += result.metadata.creditsUsedMilli ?? liability;
    if (!accepted) break;
  }
  const after = await dependencies.readAccount();
  return {
    ...base,
    outcome: "operator_review_required",
    accountCreditsBefore: before.credits,
    accountCreditsAfter: after.credits,
    accountHttpBefore: before.http,
    accountHttpAfter: after.http,
    calls,
    spentMilli,
    backToBackWithoutCooldown:
      calls.length === plan.searches &&
      windowResetWithoutCooldown === plan.searches,
  } as const;
}
