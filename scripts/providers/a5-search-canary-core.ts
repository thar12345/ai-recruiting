import { createHash } from "node:crypto";

import {
  buildStrategyCrustdataSearchRequest,
  compileStrategyCrustdataFilters,
  normalizeProfessionalSearchReceiptRows,
  type ProfessionalSearchPort,
} from "@provena/application";
import {
  sourcingCrustResponseAliasManifestV2,
  sourcingCrustSearchTransportRequestSchema,
  sourcingProfessionalProfileSnapshotV2Schema,
  sourcingProfessionalSearchProjectionV1,
  sourcingProfessionalSearchProjectionV2,
  type SourcingProfessionalProfileSnapshot,
  type SourcingProfessionalProfileSnapshotV2,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";
import { sourcingCrustSearchCompilerInputFixture } from "@provena/testkit";

export type A5SearchCanaryCase = "search_semantics";

const semanticFilters = {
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
        {
          field: "experience.employment_details.current.title",
          type: "[.]",
          value: "Platform Engineer",
        },
      ],
    },
    {
      field: "experience.employment_details.current.company_headcount_latest",
      type: "=<",
      value: 500,
    },
    {
      field: "experience.employment_details.current.start_date",
      type: "=<",
      value: "2024-09-10",
    },
    { field: "basic_profile.headline", type: "(!)", value: "Intern" },
    {
      field: "professional_network.location.raw",
      type: "geo_distance",
      value: { lat_lng: [43.6532, -79.3832], distance: 50, unit: "km" },
    },
  ],
};

/** Fixed, reviewable request. A case is one call and cannot page or replace it. */
export function a5SearchCanaryPlan(caseId: A5SearchCanaryCase) {
  const request = sourcingCrustSearchTransportRequestSchema.parse({
    fields: [...sourcingProfessionalSearchProjectionV1],
    filters: semanticFilters,
    limit: 5,
    sorts: [{ field: "crustdata_person_id", order: "asc" }],
  });
  const requestChecksum = createHash("sha256")
    .update(canonicalStrategyJson(request))
    .digest("hex");
  return Object.freeze({
    apiVersion: "2025-11-01" as const,
    caseId,
    maximumCalls: 1 as const,
    maximumMilliCredits: request.limit * 30,
    request,
    requestChecksum,
    sourcePiiReachesScorer: false as const,
  });
}

export type A5SearchCanaryDependencies = Readonly<{
  now: () => number;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: A5SearchCanaryCase;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /** Factories are called only after authorization and a durable claim. */
  createSearch: () => Promise<ProfessionalSearchPort>;
}>;

type Check = "matched" | "contradicted" | "unverified";

function beforeCutoff(
  field: SourcingProfessionalProfileSnapshot["currentEmployment"][number]["startDate"],
): Check {
  if (field.availability !== "present" || field.value === null)
    return "unverified";
  const { precision, value } = field.value;
  const earliest =
    precision === "year"
      ? `${value}-01-01`
      : precision === "month"
        ? `${value}-01`
        : value;
  const latest =
    precision === "year"
      ? `${value}-12-31`
      : precision === "month"
        ? `${value}-31`
        : value;
  if (latest <= "2024-09-10") return "matched";
  return earliest > "2024-09-10" ? "contradicted" : "unverified";
}

/** Inspect source only in memory; aggregate output contains no person facts. */
export function inspectA5SearchSemantics(
  profiles: readonly SourcingProfessionalProfileSnapshot[],
) {
  const sameEmployment = { matched: 0, contradicted: 0, unverified: 0 };
  const exclusion = { matched: 0, contradicted: 0, unverified: 0 };
  for (const profile of profiles) {
    const jobs: Check[] = profile.currentEmployment.map((job) => {
      const title: Check =
        job.title.availability !== "present" || job.title.value === null
          ? "unverified"
          : /\b(?:software|platform) engineer\b/iu.test(job.title.value)
            ? "matched"
            : "contradicted";
      const size: Check =
        job.companyHeadcount.availability !== "present" ||
        job.companyHeadcount.value === null
          ? "unverified"
          : job.companyHeadcount.value <= 500
            ? "matched"
            : "contradicted";
      const checks = [title, size, beforeCutoff(job.startDate)];
      return checks.includes("contradicted")
        ? "contradicted"
        : checks.includes("unverified")
          ? "unverified"
          : "matched";
    });
    const complete =
      !profile.collectionEvidence.currentEmployment.truncated &&
      profile.collectionEvidence.currentEmployment.originalCount ===
        profile.currentEmployment.length;
    const correlated: Check = jobs.includes("matched")
      ? "matched"
      : jobs.includes("unverified") || !complete
        ? "unverified"
        : "contradicted";
    sameEmployment[correlated] += 1;
    const headline: Check =
      profile.headline.availability !== "present" ||
      profile.headline.value === null
        ? "unverified"
        : /intern/iu.test(profile.headline.value)
          ? "contradicted"
          : "matched";
    exclusion[headline] += 1;
  }
  return Object.freeze({
    sameEmploymentTitleAlternativeTenureAndSize: sameEmployment,
    headlineExclusion: exclusion,
    // The reviewed professional projection carries no reliable coordinates.
    // A label such as Toronto is not proof of a 50 km radius.
    radius: "unverified_without_coordinate_evidence" as const,
  });
}

/**
 * A manual canary is not business Run intent. A crashed/uncertain canary retains
 * its journal and cannot be replayed into a second paid operation.
 */
export async function executeA5SearchCanary(
  command: Readonly<{
    caseId: A5SearchCanaryCase;
    authorizedRequestChecksum: string;
    expectedSourceSha: string;
    sourceSha: string;
  }>,
  dependencies: A5SearchCanaryDependencies,
) {
  const plan = a5SearchCanaryPlan(command.caseId);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: command.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    maximumCalls: 1,
    maximumReturnedProfiles: plan.request.limit,
    estimatedMaximumMilliCredits: plan.maximumMilliCredits,
    apiVersion: plan.apiVersion,
  } as const;
  if (
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.expectedSourceSha !== command.sourceSha ||
    command.authorizedRequestChecksum !== plan.requestChecksum
  )
    return { ...base, outcome: "authorization_mismatch", calls: 0 } as const;
  if (
    !(await dependencies.claim({
      caseId: command.caseId,
      requestChecksum: plan.requestChecksum,
      sourceSha: command.sourceSha,
    }))
  )
    return { ...base, outcome: "attempt_already_retained", calls: 0 } as const;

  // No provider result or exception is serialized. The return type is an
  // aggregate allowlist, never a spread of a provider-owned object.
  let result;
  try {
    const search = await dependencies.createSearch();
    result = await search.search(plan.request, {
      correlationId: `a5-canary-${command.caseId}`,
      deadline: new Date(dependencies.now() + 30_000),
    });
  } catch {
    return {
      ...base,
      outcome: "dispatch_or_configuration_unknown",
      calls: null,
      actualMilliCredits: null,
    } as const;
  }
  const actualMilliCredits = result.metadata.creditsUsedMilli;
  if (result.outcome !== "accepted")
    return {
      ...base,
      outcome: "provider_did_not_complete",
      calls: result.dispatched ? 1 : 0,
      actualMilliCredits,
      providerOutcome: result.outcome,
    } as const;
  const returned = result.value.profiles.length;
  if (returned > plan.request.limit)
    return {
      ...base,
      outcome: "cardinality_exceeded",
      calls: 1,
      actualMilliCredits,
      returned,
    } as const;
  const normalized = await normalizeProfessionalSearchReceiptRows(
    result.value.profiles,
    { observedAt: base.observedAt },
  );
  const billing =
    actualMilliCredits === null
      ? "unknown"
      : actualMilliCredits !== returned * 30
        ? "mismatch"
        : "reconciled";
  // The reviewed canary requests the V1 projection, so every accepted row is a
  // version-1 snapshot.
  const semantics = inspectA5SearchSemantics(
    normalized.accepted.flatMap((profile) =>
      profile.record.snapshot.schemaVersion === 1
        ? [profile.record.snapshot]
        : [],
    ),
  );
  const contradicted =
    semantics.sameEmploymentTitleAlternativeTenureAndSize.contradicted > 0 ||
    semantics.headlineExclusion.contradicted > 0;
  return {
    ...base,
    outcome:
      billing !== "reconciled" ||
      normalized.quarantined.length > 0 ||
      contradicted
        ? "acceptance_blocked"
        : "operator_semantic_review_required",
    calls: 1,
    returned,
    normalized: normalized.accepted.length,
    quarantined: normalized.quarantined.length,
    actualMilliCredits,
    billing,
    continuationPresent: result.value.nextCursor !== null,
    totalCount: result.value.totalCount,
    semantics,
    sourcePiiReachesScorer: false,
  } as const;
}

export type A5SearchProjectionV2CanaryCase =
  "projection_v2_rows" | "projection_v2_shape" | "projection_v2_title";

/**
 * A second reviewed title group. It proves the object-shaped normalized_title
 * fix on the live account with a request that is not a replay of the rows case.
 */
const titleRowsFilters = Object.freeze({
  op: "and",
  conditions: [
    {
      op: "or",
      conditions: [
        {
          field: "experience.employment_details.current.title",
          type: "[.]",
          value: "Senior Software Engineer",
        },
        {
          field: "experience.employment_details.current.title",
          type: "[.]",
          value: "Staff Software Engineer",
        },
      ],
    },
  ],
});

/**
 * A broad, reviewable current-title filter: the reviewed semantic canary's own
 * title group, kept as the first outer group the wire contract requires. The
 * synthetic golden-vector Strategy matched no profile on the observed account,
 * which cannot prove a response shape; this case keeps the compiler's exact V2
 * fields and sort.
 */
const broadRowsFilters = Object.freeze({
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
        {
          field: "experience.employment_details.current.title",
          type: "[.]",
          value: "Platform Engineer",
        },
      ],
    },
  ],
});

/**
 * Live shape verification for Search projection V2. The request is the
 * compiler's own V2 output for the synthetic Strategy fixture with the limit
 * cut to three rows, so the account proves exactly the fields and sort a V2 Run
 * sends. A 200-credit balance reserve is refused before any paid call.
 */
export async function a5SearchProjectionV2CanaryPlan(
  caseId: A5SearchProjectionV2CanaryCase = "projection_v2_shape",
) {
  const compiled = await compileStrategyCrustdataFilters(
    sourcingCrustSearchCompilerInputFixture,
  );
  if (!compiled.ok)
    throw new Error("Synthetic Strategy compilation unavailable.");
  const prepared = await buildStrategyCrustdataSearchRequest({
    compiled: compiled.value,
    excludedLinkedInProfileUrls: [],
    maximumExclusions: 1,
    projection: sourcingProfessionalSearchProjectionV2,
    requestedBatchSize: 100,
  });
  if (!prepared.ok) throw new Error("Synthetic Search request unavailable.");
  const request = sourcingCrustSearchTransportRequestSchema.parse({
    ...prepared.value.request,
    ...(caseId === "projection_v2_rows"
      ? { filters: broadRowsFilters }
      : caseId === "projection_v2_title"
        ? { filters: titleRowsFilters }
        : {}),
    limit: 3,
  });
  const requestChecksum = createHash("sha256")
    .update(canonicalStrategyJson(request))
    .digest("hex");
  return Object.freeze({
    apiVersion: "2025-11-01" as const,
    caseId,
    compilerId: prepared.value.compilerId,
    maximumCalls: 1 as const,
    maximumMilliCredits: request.limit * 30,
    minimumCreditsRemaining: 200,
    request,
    requestChecksum,
    sourcePiiReachesScorer: false as const,
  });
}

type RawValueKind =
  "absent" | "array" | "boolean" | "null" | "number" | "object" | "string";

function rawValueKind(value: unknown): RawValueKind {
  if (value === undefined) return "absent";
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "boolean":
      return "boolean";
    case "number":
      return "number";
    case "string":
      return "string";
    default:
      return "object";
  }
}

function readRawPath(value: unknown, path: string): unknown {
  let current = value;
  for (const key of path.split(".")) {
    if (
      typeof current !== "object" ||
      current === null ||
      Array.isArray(current) ||
      !Object.hasOwn(current, key)
    )
      return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function tallyKinds(values: readonly unknown[]) {
  const counts: Partial<Record<RawValueKind, number>> = {};
  for (const value of values) {
    const kind = rawValueKind(value);
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return Object.freeze(counts);
}

const inspectedEmploymentKeys = Object.freeze([
  ...Object.values(sourcingCrustResponseAliasManifestV2.employmentFacts),
  "company_headcount_latest",
  "company_type",
  "end_date",
  "start_date",
  "title",
]);

/**
 * Value kinds and provider key names only. No provider value, identifier or
 * person fact leaves this function.
 */
export function inspectA5ProjectionV2Rows(rows: readonly unknown[]) {
  const employmentKeys = new Set<string>();
  const employment = Object.fromEntries(
    (["current", "past"] as const).map((scope) => {
      const entries = rows.flatMap((row) => {
        const list = readRawPath(row, `experience.employment_details.${scope}`);
        return Array.isArray(list) ? list : [];
      });
      for (const entry of entries)
        if (
          typeof entry === "object" &&
          entry !== null &&
          !Array.isArray(entry)
        )
          for (const key of Object.keys(entry))
            if (/^[a-z][a-z0-9_]{0,63}$/u.test(key)) employmentKeys.add(key);
      return [
        scope,
        Object.freeze({
          entries: entries.length,
          fields: Object.freeze(
            Object.fromEntries(
              inspectedEmploymentKeys.map((key) => [
                key,
                tallyKinds(entries.map((entry) => readRawPath(entry, key))),
              ]),
            ),
          ),
        }),
      ];
    }),
  );
  const normalizedTitleKeys = new Set<string>();
  for (const row of rows) {
    const title = readRawPath(row, "basic_profile.normalized_title");
    if (typeof title === "object" && title !== null && !Array.isArray(title))
      for (const key of Object.keys(title))
        if (/^[a-z][a-z0-9_]{0,63}$/u.test(key)) normalizedTitleKeys.add(key);
  }
  return Object.freeze({
    rows: rows.length,
    normalizedTitleKeys: Object.freeze([...normalizedTitleKeys].sort()),
    profile: Object.freeze(
      Object.fromEntries(
        Object.values(sourcingCrustResponseAliasManifestV2.profile).map(
          (path) => [
            path,
            tallyKinds(rows.map((row) => readRawPath(row, path))),
          ],
        ),
      ),
    ),
    employment: Object.freeze(employment),
    employmentKeys: Object.freeze([...employmentKeys].sort().slice(0, 64)),
  });
}

const availabilityFacts = Object.freeze([
  "companyHeadcount",
  "companyHeadcountRange",
  "companyStatus",
  "companyType",
  "employmentType",
  "functionCategory",
  "isDefault",
  "location",
  "seniorityLevel",
  "yearsAtCompanyRaw",
] as const);

function tallyAvailability(
  values: readonly Readonly<{ availability: string }>[],
) {
  const counts: Record<string, number> = {};
  for (const value of values)
    counts[value.availability] = (counts[value.availability] ?? 0) + 1;
  return Object.freeze(counts);
}

/** Closed availability tokens of the normalized V2 facts. */
export function inspectA5ProjectionV2Snapshots(
  snapshots: readonly SourcingProfessionalProfileSnapshotV2[],
) {
  const jobs = snapshots.flatMap((snapshot) => [
    ...snapshot.currentEmployment,
    ...snapshot.pastEmployment,
  ]);
  return Object.freeze({
    profileUpdatedAt: tallyAvailability(
      snapshots.map((snapshot) => snapshot.profileUpdatedAt),
    ),
    profileRanking: tallyAvailability(
      snapshots.map((snapshot) => snapshot.profileRanking),
    ),
    normalizedTitle: tallyAvailability(
      snapshots.map((snapshot) => snapshot.normalizedTitle),
    ),
    employment: Object.freeze(
      Object.fromEntries(
        availabilityFacts.map((fact) => [
          fact,
          tallyAvailability(jobs.map((job) => job[fact])),
        ]),
      ),
    ),
  });
}

export type A5SearchProjectionV2CanaryDependencies = Readonly<{
  now: () => number;
  /** Must durably commit an exclusive, non-reusable attempt before returning. */
  claim: (
    input: Readonly<{
      caseId: A5SearchProjectionV2CanaryCase;
      requestChecksum: string;
      sourceSha: string;
    }>,
  ) => Promise<boolean>;
  /**
   * Free account preflight, called only after authorization and a durable
   * claim. It must refuse when the balance is below the plan's reserve.
   */
  openAccount: () => Promise<
    Readonly<{
      creditsRemaining: number | null;
      entitledSearchFields: readonly string[];
      readBalanceAfter: () => Promise<number | null>;
      search: ProfessionalSearchPort;
    }>
  >;
}>;

export async function executeA5SearchProjectionV2Canary(
  command: Readonly<{
    authorizedRequestChecksum: string;
    caseId?: A5SearchProjectionV2CanaryCase;
    expectedSourceSha: string;
    sourceSha: string;
  }>,
  dependencies: A5SearchProjectionV2CanaryDependencies,
) {
  const plan = await a5SearchProjectionV2CanaryPlan(
    command.caseId ?? "projection_v2_shape",
  );
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    caseId: plan.caseId,
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    compilerId: plan.compilerId,
    sorts: plan.request.sorts.map((sort) => `${sort.field}:${sort.order}`),
    maximumCalls: 1,
    maximumReturnedProfiles: plan.request.limit,
    estimatedMaximumMilliCredits: plan.maximumMilliCredits,
    minimumCreditsRemaining: plan.minimumCreditsRemaining,
    apiVersion: plan.apiVersion,
  } as const;
  if (
    !/^[0-9a-f]{40}$/u.test(command.sourceSha) ||
    command.expectedSourceSha !== command.sourceSha ||
    command.authorizedRequestChecksum !== plan.requestChecksum
  )
    return { ...base, outcome: "authorization_mismatch", calls: 0 } as const;
  if (
    !(await dependencies.claim({
      caseId: plan.caseId,
      requestChecksum: plan.requestChecksum,
      sourceSha: command.sourceSha,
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
  const balances = { creditsRemainingBefore: account.creditsRemaining };
  let result;
  try {
    result = await account.search.search(plan.request, {
      correlationId: `a5-canary-${plan.caseId}`,
      deadline: new Date(dependencies.now() + 30_000),
    });
  } catch {
    return {
      ...base,
      ...balances,
      outcome: "dispatch_or_configuration_unknown",
      calls: null,
      actualMilliCredits: null,
    } as const;
  }
  const creditsRemainingAfter = await account
    .readBalanceAfter()
    .catch(() => null);
  const actualMilliCredits = result.metadata.creditsUsedMilli;
  if (result.outcome !== "accepted")
    return {
      ...base,
      ...balances,
      creditsRemainingAfter,
      outcome: "provider_did_not_complete",
      calls: result.dispatched ? 1 : 0,
      actualMilliCredits,
      providerOutcome: result.outcome,
      providerErrorCode: result.errorCode,
    } as const;
  const returned = result.value.profiles.length;
  if (returned > plan.request.limit)
    return {
      ...base,
      ...balances,
      creditsRemainingAfter,
      outcome: "cardinality_exceeded",
      calls: 1,
      actualMilliCredits,
      returned,
    } as const;
  const rawFields = inspectA5ProjectionV2Rows(result.value.profiles);
  const normalized = await normalizeProfessionalSearchReceiptRows(
    result.value.profiles,
    { observedAt: base.observedAt, profileSchemaVersion: 2 },
  );
  const snapshots = normalized.accepted.flatMap((profile) =>
    profile.record.snapshot.schemaVersion === 2
      ? [profile.record.snapshot]
      : [],
  );
  const snapshotV2Valid = snapshots.filter(
    (snapshot) =>
      sourcingProfessionalProfileSnapshotV2Schema.safeParse(snapshot).success,
  ).length;
  const billing =
    actualMilliCredits === null
      ? "unknown"
      : actualMilliCredits !== returned * 30
        ? "mismatch"
        : "reconciled";
  const blocked =
    billing !== "reconciled" ||
    returned === 0 ||
    normalized.quarantined.length > 0 ||
    snapshots.length !== normalized.accepted.length ||
    snapshotV2Valid !== snapshots.length;
  return {
    ...base,
    ...balances,
    creditsRemainingAfter,
    outcome: blocked ? "acceptance_blocked" : "operator_shape_review_required",
    calls: 1,
    returned,
    totalCount: result.value.totalCount,
    continuationPresent: result.value.nextCursor !== null,
    actualMilliCredits,
    billing,
    entitledSearchFields: account.entitledSearchFields,
    rawFields,
    normalized: normalized.accepted.length,
    snapshotV2Valid,
    quarantined: normalized.quarantined.length,
    quarantine: normalized.quarantined.map((item) => ({
      reason: item.reason,
      evidence: item.evidence,
    })),
    normalizedAvailability: inspectA5ProjectionV2Snapshots(snapshots),
    sourcePiiReachesScorer: false,
  } as const;
}
