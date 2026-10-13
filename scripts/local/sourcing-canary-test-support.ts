import {
  emptySourcingCanaryObservations,
  noSourcingCanaryFailureDetail,
  sourcingCanaryCases,
  type SourcingCanaryCaseId,
  type SourcingCanaryInvocation,
  type SourcingCanaryObservations,
} from "./sourcing-canary-core.js";

/**
 * Test-only builders shared by the canary's two test files: an invocation
 * shaped to satisfy exactly what a case's own plan requires -- its expected
 * tool, its acceptance criteria and its pinned bounds -- so a test can then
 * break one requirement at a time.
 */

function observationsFor(caseId: SourcingCanaryCaseId): {
  readonly matchCount: number | null;
  readonly observations: SourcingCanaryObservations;
} {
  const plan = sourcingCanaryCases.find((item) => item.id === caseId);
  const acceptance = plan?.acceptance;
  let observations: SourcingCanaryObservations =
    emptySourcingCanaryObservations();
  let matchCount: number | null = null;
  if (acceptance?.questionCount !== undefined) {
    observations = {
      ...observations,
      questionCount: acceptance.questionCount.min,
      specKind: "none",
    };
  }
  if (acceptance?.savedSpec !== undefined) {
    observations = { ...observations, specKind: acceptance.savedSpec };
  }
  if (acceptance?.turnCompleted === true) {
    observations = {
      ...observations,
      repairRoundUsed: false,
      specKind: observations.specKind ?? "checklist",
    };
  }
  if (acceptance?.everySurvivorJudged === true) {
    observations = { ...observations, judgedCount: 1, survivorCount: 1 };
  }
  if (acceptance?.definitionRequirement === true) {
    observations = { ...observations, definitionRequirement: true };
  }
  if (acceptance?.poolLocationFilter === true) {
    observations = { ...observations, poolLocationFilter: true };
  }
  if (acceptance?.scanStopped === true) {
    observations = { ...observations, stopReason: "target_reached" };
  }
  if (acceptance?.zeroProviderCalls === true) {
    observations = { ...observations, providerCalls: 0 };
  }
  if (acceptance?.minMatchCount !== undefined) {
    matchCount = acceptance.minMatchCount;
  }
  return { matchCount, observations };
}

/** A success outcome that satisfies the case's own tool expectation and
 * acceptance criteria. */
export function passingInvocationFor(
  caseId: SourcingCanaryCaseId,
): SourcingCanaryInvocation {
  const plan = sourcingCanaryCases.find((item) => item.id === caseId);
  if (plan === undefined) throw new Error(`unknown case id ${caseId}`);
  // `null` and `free_lookup_only` are both satisfied by a turn that used no
  // tool at all.
  const expectedTool =
    plan.expectedTool === "free_lookup_only" ? null : plan.expectedTool;
  const { matchCount, observations } = observationsFor(caseId);
  return Object.freeze({
    ...noSourcingCanaryFailureDetail,
    crustCreditsUsed: 0,
    errorCategory: null,
    matchCount,
    model: plan.model,
    observations,
    perRoundModelMs: Object.freeze([100]),
    perToolMs: Object.freeze([]),
    schemaAccepted: true,
    semanticAccepted: true,
    tierHistogram: null,
    toolCounts:
      expectedTool === null
        ? Object.freeze({})
        : Object.freeze({ [expectedTool]: 1 }),
    usage: Object.freeze({
      // A scan or rescore case has no model tokens at all.
      inputTokens: Math.min(10, plan.inputTokenLimit),
      outputTokens: Math.min(5, plan.outputTokenLimit),
      status: "reported" as const,
      toolCalls: expectedTool === null ? 0 : 1,
    }),
  });
}

/** A turn the application refused as `sourcing_chat_output_invalid`: the
 * closed, content-free detail its failure command carries, and no tokens
 * reported. */
export function invalidOutputInvocationFor(
  caseId: SourcingCanaryCaseId,
): SourcingCanaryInvocation {
  return Object.freeze({
    ...passingInvocationFor(caseId),
    errorCategory: "invalid_output",
    errorCode: "sourcing_chat_output_invalid",
    failureIssues: Object.freeze([
      Object.freeze({ code: "invalid_type", path: "filters.0.values" }),
    ]),
    failureReason: "spec_schema_invalid",
    schemaAccepted: false,
    semanticAccepted: false,
    ungroundedCompanyIdCount: null,
    usage: Object.freeze({
      inputTokens: 0,
      outputTokens: 0,
      status: "unknown" as const,
      toolCalls: 1,
    }),
  });
}
