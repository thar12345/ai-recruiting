import { createHash } from "node:crypto";

import {
  normalizeProfessionalSearchReceiptRows,
  type ProfessionalSearchPort,
} from "@provena/application";
import {
  sourcingCrustSearchTransportRequestSchema,
  sourcingProfessionalSearchProjectionV1,
  type SourcingProfessionalProfileSnapshot,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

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
