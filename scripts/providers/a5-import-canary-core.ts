import { createHash } from "node:crypto";
import {
  decideCandidateImportLookup,
  type CandidateImportLookupPort,
} from "@provena/application";
import { canonicalStrategyJson } from "@provena/domain";

/** An operator may replace only these two literals in a separately reviewed packet. */
export function a5ImportCanaryPlan(
  fullName = "A5 Synthetic Candidate",
  company = "A5 Synthetic Company",
) {
  for (const value of [fullName, company]) {
    if (
      value.length < 1 ||
      value.length > 200 ||
      value !== value.trim().normalize("NFC") ||
      /[\p{Cc}\p{Cs}]/u.test(value)
    )
      throw new Error("Invalid canary identity.");
  }
  const identity = { company, fullName, limit: 2 as const, schemaVersion: 1 };
  return Object.freeze({
    caseId: "name_company_ambiguity" as const,
    apiVersion: "2025-11-01" as const,
    maximumCalls: 1 as const,
    maximumReturnedProfiles: 2 as const,
    maximumMilliCredits: 60 as const,
    requestChecksum: createHash("sha256")
      .update(canonicalStrategyJson(identity))
      .digest("hex"),
    input: {
      company,
      fullName,
      limit: 2 as const,
      maximumCreditsMilli: 60 as const,
    },
  });
}

/** No candidate, request ID, provider text or submitted name enters this report. */
export async function executeA5ImportCanary(
  command: Readonly<{
    plan: ReturnType<typeof a5ImportCanaryPlan>;
    sourceSha: string;
    expectedSourceSha: string;
    authorizedRequestChecksum: string;
  }>,
  dependencies: Readonly<{
    now: () => number;
    claim: (
      input: Readonly<{
        caseId: string;
        requestChecksum: string;
        sourceSha: string;
      }>,
    ) => Promise<boolean>;
    createLookup: () => Promise<CandidateImportLookupPort>;
  }>,
) {
  // Rebuild the closed request so a caller cannot widen the passed plan.
  const plan = a5ImportCanaryPlan(
    command.plan.input.fullName,
    command.plan.input.company,
  );
  const base = {
    schemaVersion: 1,
    caseId: plan.caseId,
    apiVersion: plan.apiVersion,
    observedAt: new Date(dependencies.now()).toISOString(),
    sourceSha: command.sourceSha,
    requestChecksum: plan.requestChecksum,
    maximumCalls: 1,
    maximumReturnedProfiles: 2,
    estimatedMaximumMilliCredits: 60,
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
  let result;
  try {
    const lookup = await dependencies.createLookup();
    result = await lookup.lookupExactNameAndCompany(plan.input);
  } catch {
    return {
      ...base,
      outcome: "dispatch_or_configuration_unknown",
      calls: null,
      actualMilliCredits: null,
    } as const;
  }
  const returnedCount =
    result.observation.outcome === "found"
      ? result.observation.candidates.length
      : null;
  const billingVerified =
    result.receipt.usageOutcome === "known" &&
    returnedCount !== null &&
    result.receipt.creditsUsedMilli === returnedCount * 30 &&
    returnedCount <= 2 &&
    result.receipt.creditsUsedMilli <= 60;
  const decision = decideCandidateImportLookup(
    {
      ...plan.input,
      linkedInUrl: null,
      location: null,
      profileText: null,
      title: null,
    },
    result.observation,
  );
  return {
    ...base,
    calls: result.receipt.providerDispatched ? 1 : 0,
    actualMilliCredits: result.receipt.creditsUsedMilli,
    returnedCount,
    totalCount: result.receipt.totalCount,
    cursorState: result.receipt.cursorState,
    resolution: decision.outcome,
    outcome:
      billingVerified && result.receipt.requestHash === plan.requestChecksum
        ? "operator_assessment_required"
        : "billing_or_shape_unverified",
    ambiguityObserved: decision.outcome === "ambiguous",
    urlLookup: "blocked_no_total_cost_bound",
    sourcePiiReachesScorer: false,
  } as const;
}
