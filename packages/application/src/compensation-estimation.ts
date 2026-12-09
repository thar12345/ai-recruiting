import {
  candidateCompensationSchema,
  type CandidateCompensation,
} from "@provena/contracts";
import { boundCompensationConfidence, type ModelUsage } from "@provena/domain";

import {
  buildCompensationProfile,
  type CompensationProfile,
} from "./compensation-profile.ts";

export type CompensationModelRequest = Readonly<{
  asOfUtc: string;
  profile: CompensationProfile;
  model: string;
  promptTemplate: string;
  reasoningEffort: "minimal" | "low" | "medium" | "high";
  jsonSchema: Readonly<Record<string, unknown>>;
}>;
export type CompensationModelOutcome =
  | Readonly<{
      outcome: "estimated";
      estimate: unknown;
      usage: ModelUsage | null;
    }>
  | Readonly<{ outcome: "unavailable"; usage: ModelUsage | null }>
  | Readonly<{
      outcome: "failed";
      code: "provider_unavailable" | "output_invalid";
      usage?: ModelUsage | null;
    }>;

export type CompensationModelPort = Readonly<{
  estimate: (
    request: CompensationModelRequest,
  ) => Promise<CompensationModelOutcome>;
}>;

export type CompensationClaim = Readonly<{
  asOfUtc: string;
  outcome: "claimed";
  claimToken: string;
  snapshot: unknown;
  model: string;
  promptTemplate: string;
  reasoningEffort: "minimal" | "low" | "medium" | "high";
  jsonSchema: Readonly<Record<string, unknown>>;
}>;
export type CompensationJobPort = Readonly<{
  claimCompensation: (
    estimateId: string,
  ) => Promise<
    | CompensationClaim
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "settled" | "unavailable" }>
  >;
  deadLetterCompensation: (
    estimateId: string,
  ) => Promise<
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "settled" | "not_found" }>
  >;
  settleCompensation: (
    command: Readonly<{
      estimateId: string;
      claimToken: string;
      estimate: CandidateCompensation | null;
      usage: ModelUsage | null;
      failureCode:
        | "profile_unavailable"
        | "provider_unavailable"
        | "output_invalid"
        | null;
    }>,
  ) => Promise<"settled" | "stale">;
}>;

/** The database reader shares the output boundary with the model consumer. */
export function readCandidateCompensation(
  value: unknown,
): CandidateCompensation | null {
  const parsed = candidateCompensationSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * The model names the primary job when a profile lists several ongoing ones
 * (a side project, an advisory role, a career break, one employer listed
 * twice). That choice is an inference, so its confidence stays below the level
 * that can place a candidate in the above-budget group.
 */
const concurrentRolesConfidenceCeiling = 3;

function boundEstimate(
  estimate: CandidateCompensation,
  profile: CompensationProfile,
): CandidateCompensation | null {
  const matchingRole = profile.currentEmployment.some(
    (entry) =>
      entry.title === estimate.currentRole.title &&
      entry.employerName === estimate.currentRole.employer,
  );
  if (!matchingRole) return null;
  const concurrentRoles = profile.currentEmployment.length > 1;
  const evidence = {
    currentRoleKnown: matchingRole,
    locationKnown:
      profile.location !== null ||
      profile.currentEmployment.some((entry) => entry.location !== null),
    scopeDescribed:
      profile.workNarrative !== null && profile.workNarrative.length >= 100,
    historyKnown:
      profile.historyTruncated === false &&
      profile.currentEmployment.every((entry) => entry.startDate !== null),
    componentsSupported: true,
  };
  if (!evidence.currentRoleKnown) return null;
  const confidenceReason = !evidence.locationKnown
    ? "location_unknown"
    : !evidence.historyKnown
      ? "limited_history"
      : !evidence.scopeDescribed
        ? "role_scope_unclear"
        : null;
  const boundComponent = (
    component: CandidateCompensation["base"],
  ): CandidateCompensation["base"] => {
    if (component.status !== "estimated") return component;
    const confidence = boundCompensationConfidence(component.confidence, {
      ...evidence,
      locationKnown:
        evidence.locationKnown &&
        component.confidenceReason !== "location_unknown",
      scopeDescribed:
        evidence.scopeDescribed &&
        component.confidenceReason !== "role_scope_unclear",
      historyKnown:
        evidence.historyKnown &&
        component.confidenceReason !== "limited_history",
      componentsSupported:
        component.confidenceReason !== "component_assumptions",
    });
    if (confidence === null)
      return { status: "unavailable", reason: "current_role_unknown" };
    // Picking one of several current jobs is the inference, so the card names
    // it even when the model's own confidence was already at or below the cap.
    if (concurrentRoles)
      return {
        ...component,
        confidence:
          confidence > concurrentRolesConfidenceCeiling
            ? concurrentRolesConfidenceCeiling
            : confidence,
        confidenceReason: confidenceReason ?? "role_scope_unclear",
      };
    return {
      ...component,
      confidence,
      confidenceReason: confidenceReason ?? component.confidenceReason,
    };
  };
  const base = boundComponent(estimate.base);
  const bonus = boundComponent(estimate.bonus);
  const equity = boundComponent(estimate.equity);
  let total = boundComponent(estimate.total);
  for (const component of [base, bonus, equity]) {
    if (
      total.status === "estimated" &&
      component.status === "estimated" &&
      component.confidence < total.confidence
    ) {
      total = {
        ...total,
        confidence: component.confidence,
        confidenceReason: component.confidenceReason,
      };
    }
  }
  return readCandidateCompensation({
    ...estimate,
    base,
    bonus,
    equity,
    total,
  });
}

/** The paid operation runs only after durable admission. Its return is content-free. */
export async function runCompensationEstimate(
  store: CompensationJobPort,
  model: CompensationModelPort,
  estimateId: string,
): Promise<
  | "settled"
  | "stale"
  | "unavailable"
  | Readonly<{ outcome: "busy"; retryAt: string }>
> {
  const claim = await store.claimCompensation(estimateId);
  if (claim.outcome === "settled") return "settled";
  if (claim.outcome === "busy") return claim;
  if (claim.outcome !== "claimed") return claim.outcome;
  const profile = buildCompensationProfile(claim.snapshot);
  // Byte limits also bound tokens for non-ASCII profiles under the reserved call cost.
  if (
    profile === null ||
    new TextEncoder().encode(JSON.stringify(profile)).byteLength > 40_000
  ) {
    return store.settleCompensation({
      estimateId,
      claimToken: claim.claimToken,
      estimate: null,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
        webSearchCalls: 0,
      },
      failureCode: "profile_unavailable",
    });
  }
  const response = await model.estimate({
    asOfUtc: claim.asOfUtc,
    profile,
    model: claim.model,
    promptTemplate: claim.promptTemplate,
    reasoningEffort: claim.reasoningEffort,
    jsonSchema: claim.jsonSchema,
  });
  if (response.outcome === "failed") {
    return store.settleCompensation({
      estimateId,
      claimToken: claim.claimToken,
      estimate: null,
      failureCode: response.code,
      usage: response.usage ?? null,
    });
  }
  const parsed =
    response.outcome === "estimated"
      ? readCandidateCompensation(response.estimate)
      : null;
  const estimate = parsed === null ? null : boundEstimate(parsed, profile);
  return store.settleCompensation({
    estimateId,
    claimToken: claim.claimToken,
    estimate,
    usage: response.usage,
    failureCode:
      response.outcome === "estimated" && estimate === null
        ? "output_invalid"
        : null,
  });
}
