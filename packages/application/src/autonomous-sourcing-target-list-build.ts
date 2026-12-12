/**
 * PRO-644. One build of a Role's target list. The target company agent proposes
 * companies, each recommended one is confirmed with one Exa lookup, and the
 * confirmed ones are merged into the list beside the companies the Role Brain
 * names. A build runs in three steps, each one claim of the build's job:
 *
 * 1. research: one paid agent call. The AI run is written before the call and the
 *    proposals and their cost are saved before any lookup, so a retry never repeats
 *    the call.
 * 2. confirmation: one lookup for each recommended proposal, three at a time,
 *    through the shared confirmation step. Each lookup is written dispatching
 *    before it is sent, so a retry never repeats a lookup already sent.
 * 3. completion: the build ends, the confirmed companies are merged and the first
 *    cycle opens when the build was asked to.
 *
 * Company names, reasons and Brain text live inside a step: step results carry
 * identifiers, codes and counts only, and nothing here logs a name.
 */

import {
  autonomousSourcingTargetListBuildRequestedEnvelopeSchema,
  emptyAutonomousSourcingTargetCompanyDrops,
  type AutonomousSourcingTargetCompanyAnswerDetail,
} from "@provena/contracts";
import type {
  AiRunCost,
  AutonomousSourcingTargetListBuildCycleStartOutcome,
  AutonomousSourcingTargetListBuildErrorCode,
  AutonomousSourcingTargetListBuildStatus,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import {
  confirmAutonomousSourcingTargetCompany,
  keepConfirmedCompanyFacts,
  targetLookupFields,
  type AutonomousSourcingProviderRefusalCode,
  type AutonomousSourcingStageFactsPort,
} from "./autonomous-sourcing-company-confirmation.ts";
import type {
  RecordAutonomousSourcingTargetLookupCommand,
  RecordAutonomousSourcingTargetLookupPortResult,
} from "./autonomous-sourcing-cycle.ts";
import {
  buildAutonomousTargetCompanyRequest,
  resolveAutonomousTargetCompanyAnswer,
  type AutonomousTargetCompanyAgentOutcome,
  type AutonomousTargetCompanyAgentPort,
  type AutonomousTargetCompanyAnswer,
  type AutonomousTargetCompanyContext,
  type AutonomousTargetCompanyFailureCode,
  type AutonomousTargetCompanyPrompt,
} from "./autonomous-sourcing-target-companies.ts";
import type { SourcingChatExaAdmission } from "./sourcing-chat-tools.ts";
import type { SourcingCompanyLookupPort } from "./sourcing-company-lookup-port.ts";

// ---------------------------------------------------------------------------
// The doors' answers
// ---------------------------------------------------------------------------

/** Where a claimed build's research stands. */
export type AutonomousSourcingTargetListResearchState =
  | "not_begun"
  /** A call a crash left was failed and charged, and is never sent again. */
  | "interrupted"
  | "settled";

export type AutonomousSourcingPendingProposal = Readonly<{
  proposalId: string;
  name: string;
  domain: string | null;
  /** The company text sent to the provider, at most 200 characters. */
  queryText: string;
}>;

export type ClaimAutonomousSourcingTargetListBuildPortResult =
  | Readonly<{
      outcome: "claimed";
      roleId: string;
      claimToken: string;
      leaseExpiresAt: string;
      buildStatus: Extract<
        AutonomousSourcingTargetListBuildStatus,
        "researching" | "confirming"
      >;
      researchState: AutonomousSourcingTargetListResearchState;
      /** The recommended proposals still to confirm; empty before research settles. */
      pendingProposals: readonly AutonomousSourcingPendingProposal[];
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/** The refusals that end a build before the agent is called. */
export type AutonomousSourcingTargetListResearchRefusal = Extract<
  AutonomousSourcingTargetListBuildErrorCode,
  "not_enabled" | "role_inactive" | "prompt_unavailable" | "monthly_cap_reached"
>;

export type BeginAutonomousSourcingTargetListResearchPortResult =
  | Readonly<{
      outcome: "admitted";
      aiRunId: string;
      promptVersionId: string;
      prompt: AutonomousTargetCompanyPrompt;
      /** The bounded Brain and job description text the build pinned, not yet masked. */
      context: AutonomousTargetCompanyContext;
    }>
  | Readonly<{
      outcome:
        | AutonomousSourcingTargetListResearchRefusal
        | "already_begun"
        | "stale"
        | "invalid_request"
        | "not_found";
    }>;

/** The codes a provider failure may carry when the door records it. */
export type AutonomousSourcingTargetListProviderFailureCode = Extract<
  AutonomousSourcingTargetListBuildErrorCode,
  | "configuration_unavailable"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_permission_denied"
  | "provider_rate_limited"
  | "provider_refused"
  | "provider_timeout"
  | "provider_unavailable"
  | "provider_unknown_failure"
  | "provider_incomplete"
  | "search_missing"
>;

export type RecordAutonomousSourcingTargetListProposalsCommand = Readonly<{
  buildId: string;
  aiRunId: string;
  outcome:
    | "succeeded"
    | "output_invalid"
    | "protected_attribute"
    | "provider_failed"
    | "agent_unavailable";
  /** Set for `succeeded` only. */
  answer: AutonomousTargetCompanyAnswer | null;
  /** Set for `provider_failed` and `agent_unavailable` only. */
  errorCode: AutonomousSourcingTargetListProviderFailureCode | null;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type RecordAutonomousSourcingTargetListProposalsPortResult =
  | Readonly<{
      outcome: "recorded";
      recommendedCount: number;
      exclusionsAdded: number;
      exclusionsSkipped: number;
    }>
  | Readonly<{
      outcome: "replayed" | "stale" | "invalid_request" | "not_found";
    }>;

/**
 * What became of the agent's answer, in counts and paths only. Not fenced by the
 * claim: it is written once per call, after the call was settled.
 */
export type NoteAutonomousSourcingTargetListAnswerCommand = Readonly<{
  aiRunId: string;
  buildId: string;
  detail: AutonomousSourcingTargetCompanyAnswerDetail;
}>;

export type NoteAutonomousSourcingTargetListAnswerPortResult = Readonly<{
  outcome: "recorded" | "replayed" | "invalid_request" | "not_found";
}>;

export type BeginAutonomousSourcingProposalLookupCommand = Readonly<{
  buildId: string;
  claimToken: string;
  proposalId: string;
  /** `query_refused` marks the proposal not confirmed without a lookup. */
  skipReason: "query_refused" | null;
}>;

export type BeginAutonomousSourcingProposalLookupPortResult =
  | Readonly<{ outcome: "admitted"; lookupId: string }>
  | Readonly<{
      outcome:
        | "skipped"
        | "already_dispatched"
        | "stale"
        | "invalid_request"
        | "not_found"
        | "company_excluded"
        | "not_enabled"
        | "role_inactive"
        | "monthly_cap_reached";
    }>;

export type ReleaseAutonomousSourcingTargetListBuildPortResult = Readonly<{
  outcome: "released" | "stale";
}>;

export type AutonomousSourcingTargetListBuildCompletionCounts = Readonly<{
  addedCount: number;
  mergedCount: number;
  notConfirmedCount: number;
  notCheckedCount: number;
}>;

export type CompleteAutonomousSourcingTargetListBuildPortResult =
  | (Readonly<{
      outcome: "completed";
      /** Null when the build was not asked to open the first cycle. */
      cycleStartOutcome: AutonomousSourcingTargetListBuildCycleStartOutcome | null;
    }> &
      AutonomousSourcingTargetListBuildCompletionCounts)
  | Readonly<{
      outcome: "replayed";
      cycleStartOutcome: AutonomousSourcingTargetListBuildCycleStartOutcome | null;
    }>
  | Readonly<{ outcome: "stale" | "invalid_state" | "not_found" }>;

export type FailAutonomousSourcingTargetListBuildPortResult =
  | Readonly<{
      outcome: "failed" | "replayed";
      cycleStartOutcome: AutonomousSourcingTargetListBuildCycleStartOutcome | null;
    }>
  | Readonly<{ outcome: "stale" | "invalid_request" | "not_found" }>;

export type DeadLetterAutonomousSourcingTargetListBuildPortResult =
  | Readonly<{ outcome: "dead_lettered" | "replayed" | "not_found" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

/** The reasons a worker may give when it fails a build. */
export type AutonomousSourcingTargetListBuildFailureCode = Exclude<
  AutonomousSourcingTargetListBuildErrorCode,
  "workflow_retries_exhausted"
>;

export interface AutonomousSourcingTargetListBuildWorkerPort {
  claimAutonomousSourcingTargetListBuild: (
    buildId: string,
  ) => Promise<ClaimAutonomousSourcingTargetListBuildPortResult>;
  beginAutonomousSourcingTargetListResearch: (
    command: Readonly<{ buildId: string; claimToken: string }>,
  ) => Promise<BeginAutonomousSourcingTargetListResearchPortResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  recordAutonomousSourcingTargetListProposals: (
    command: RecordAutonomousSourcingTargetListProposalsCommand,
  ) => Promise<RecordAutonomousSourcingTargetListProposalsPortResult>;
  /** Diagnostic only: a failed write never changes what the build did. */
  noteAutonomousSourcingTargetListAnswer: (
    command: NoteAutonomousSourcingTargetListAnswerCommand,
  ) => Promise<NoteAutonomousSourcingTargetListAnswerPortResult>;
  beginAutonomousSourcingProposalLookup: (
    command: BeginAutonomousSourcingProposalLookupCommand,
  ) => Promise<BeginAutonomousSourcingProposalLookupPortResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  recordAutonomousSourcingTargetLookup: (
    command: RecordAutonomousSourcingTargetLookupCommand,
  ) => Promise<RecordAutonomousSourcingTargetLookupPortResult>;
  releaseAutonomousSourcingTargetListBuild: (
    command: Readonly<{ buildId: string; claimToken: string }>,
  ) => Promise<ReleaseAutonomousSourcingTargetListBuildPortResult>;
  completeAutonomousSourcingTargetListBuild: (
    command: Readonly<{ buildId: string; claimToken: string }>,
  ) => Promise<CompleteAutonomousSourcingTargetListBuildPortResult>;
  failAutonomousSourcingTargetListBuild: (
    command: Readonly<{
      buildId: string;
      claimToken: string;
      errorCode: AutonomousSourcingTargetListBuildFailureCode;
    }>,
  ) => Promise<FailAutonomousSourcingTargetListBuildPortResult>;
  deadLetterAutonomousSourcingTargetListBuild: (
    buildId: string,
  ) => Promise<DeadLetterAutonomousSourcingTargetListBuildPortResult>;
}

// ---------------------------------------------------------------------------
// Step 1: research
// ---------------------------------------------------------------------------

export type AutonomousSourcingTargetListResearchStepDependencies = Readonly<{
  doors: Pick<
    AutonomousSourcingTargetListBuildWorkerPort,
    | "beginAutonomousSourcingTargetListResearch"
    | "claimAutonomousSourcingTargetListBuild"
    | "failAutonomousSourcingTargetListBuild"
    | "noteAutonomousSourcingTargetListAnswer"
    | "recordAutonomousSourcingTargetListProposals"
    | "releaseAutonomousSourcingTargetListBuild"
  >;
  agent: AutonomousTargetCompanyAgentPort;
  clock?: AiRunClock;
}>;

export type AutonomousSourcingTargetListResearchStepResult = Readonly<{
  /**
   * `researched`: the proposals are recorded (now or by an earlier attempt).
   * `failed`: the build ended with `errorCode`. `busy`, `stale` and `not_found`
   * leave the build as it is.
   */
  outcome: "researched" | "failed" | "busy" | "stale" | "not_found";
  errorCode: AutonomousSourcingTargetListBuildErrorCode | null;
  /** Whether this step called the agent. */
  agentCalled: boolean;
  recommended: number;
  exclusionsAdded: number;
  exclusionsSkipped: number;
  /** What became of the answer, in counts and paths; null when no answer was read. */
  answerDetail: AutonomousSourcingTargetCompanyAnswerDetail | null;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

function researchResult(
  outcome: AutonomousSourcingTargetListResearchStepResult["outcome"],
  fields: Partial<
    Omit<AutonomousSourcingTargetListResearchStepResult, "outcome">
  > = {},
): AutonomousSourcingTargetListResearchStepResult {
  return Object.freeze({
    agentCalled: false,
    answerDetail: null,
    errorCode: null,
    exclusionsAdded: 0,
    exclusionsSkipped: 0,
    recommended: 0,
    retryAt: null,
    ...fields,
    outcome,
  });
}

const agentUnavailableCodes: ReadonlySet<AutonomousTargetCompanyFailureCode> =
  new Set([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ]);

type SettledResearch = Pick<
  RecordAutonomousSourcingTargetListProposalsCommand,
  | "answer"
  | "cost"
  | "errorCode"
  | "inputTokenCount"
  | "outcome"
  | "outputTokenCount"
> &
  Readonly<{ detail: AutonomousSourcingTargetCompanyAnswerDetail | null }>;

/** An answer that could not be read before any rule ran. */
function unreadableAnswer(
  code: string,
): AutonomousSourcingTargetCompanyAnswerDetail {
  return Object.freeze({
    drops: Object.freeze(emptyAutonomousSourcingTargetCompanyDrops()),
    issues: Object.freeze([{ code, path: "$" }]),
    kept: null,
    reason: "output_invalid",
    received: null,
    result: "invalid",
    schemaVersion: 1,
  });
}

/**
 * What to record for one agent outcome. A call is priced from the usage it
 * reported whether it answered or failed after a paid response: usage the
 * provider returned is never dropped, and a call with none is never given an
 * amount, so the door charges the reserve.
 */
function judgeResearch(
  agentOutcome: AutonomousTargetCompanyAgentOutcome,
  mapping: Parameters<typeof resolveAutonomousTargetCompanyAnswer>[1],
  model: string,
  clock: AiRunClock,
): SettledResearch {
  const usage = agentOutcome.usage ?? null;
  const cost = priceOpenAiRun(model, usage, clock);
  const tokens = {
    inputTokenCount: agentOutcome.inputTokenCount ?? 0,
    outputTokenCount: agentOutcome.outputTokenCount ?? 0,
  };
  if (agentOutcome.outcome === "failed") {
    const code = agentOutcome.errorCode;
    if (code === "target_company_output_invalid") {
      return {
        ...tokens,
        answer: null,
        cost,
        detail: unreadableAnswer(agentOutcome.invalidKind ?? "output_invalid"),
        errorCode: null,
        outcome: "output_invalid",
      };
    }
    return {
      ...tokens,
      answer: null,
      cost,
      detail: null,
      errorCode:
        code === "target_company_search_missing" ? "search_missing" : code,
      outcome: agentUnavailableCodes.has(code)
        ? "agent_unavailable"
        : "provider_failed",
    };
  }
  const resolved = resolveAutonomousTargetCompanyAnswer(
    agentOutcome.output,
    mapping,
  );
  if (resolved.outcome === "invalid") {
    return {
      ...tokens,
      answer: null,
      cost,
      detail: resolved.detail,
      errorCode: null,
      outcome: resolved.reason,
    };
  }
  return {
    ...tokens,
    answer: resolved.answer,
    cost,
    detail: resolved.detail,
    errorCode: null,
    outcome: "succeeded",
  };
}

/**
 * Calls the agent once for one claim of the build, and records its proposals and
 * cost before anything else. The claim token and the Brain text stay inside this
 * step. Research that already settled, or that a crash left interrupted, never
 * calls the agent again: an interrupted call was charged the reserve and the
 * build fails with `research_interrupted`. A refusal before the call (the prompt
 * is off, the switch is off, the cap is reached) fails the build at no cost.
 * A throw from the record door propagates: the run stays processing, and the next
 * claim after the lease settles it as interrupted instead of calling again.
 */
export async function runAutonomousSourcingTargetListResearchStep(
  dependencies: AutonomousSourcingTargetListResearchStepDependencies,
  command: Readonly<{ buildId: string }>,
): Promise<AutonomousSourcingTargetListResearchStepResult> {
  const { doors } = dependencies;
  const clock = dependencies.clock ?? systemAiRunClock;

  const claim = await doors.claimAutonomousSourcingTargetListBuild(
    command.buildId,
  );
  if (claim.outcome === "busy") {
    return researchResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return researchResult(claim.outcome);

  const fail = async (
    errorCode: AutonomousSourcingTargetListBuildFailureCode,
    agentCalled: boolean,
  ): Promise<AutonomousSourcingTargetListResearchStepResult> => {
    const failed = await doors.failAutonomousSourcingTargetListBuild({
      buildId: command.buildId,
      claimToken: claim.claimToken,
      errorCode,
    });
    if (failed.outcome !== "failed" && failed.outcome !== "replayed") {
      return researchResult("stale", { agentCalled });
    }
    return researchResult("failed", { agentCalled, errorCode });
  };
  const release = async (
    fields: Partial<
      Omit<AutonomousSourcingTargetListResearchStepResult, "outcome">
    >,
  ): Promise<AutonomousSourcingTargetListResearchStepResult> => {
    const released = await doors.releaseAutonomousSourcingTargetListBuild({
      buildId: command.buildId,
      claimToken: claim.claimToken,
    });
    return released.outcome === "released"
      ? researchResult("researched", fields)
      : researchResult("stale", fields);
  };

  if (claim.researchState === "interrupted") {
    return fail("research_interrupted", false);
  }
  if (claim.researchState === "settled") return release({});

  const begun = await doors.beginAutonomousSourcingTargetListResearch({
    buildId: command.buildId,
    claimToken: claim.claimToken,
  });
  if (begun.outcome !== "admitted") {
    switch (begun.outcome) {
      case "not_enabled":
      case "role_inactive":
      case "prompt_unavailable":
      case "monthly_cap_reached":
        return fail(begun.outcome, false);
      case "already_begun":
      case "stale":
      case "invalid_request":
        return researchResult("stale");
      case "not_found":
        return researchResult("not_found");
    }
  }

  const { mapping, request } = buildAutonomousTargetCompanyRequest(
    begun.prompt,
    begun.context,
  );
  let agentOutcome: AutonomousTargetCompanyAgentOutcome;
  try {
    agentOutcome = await dependencies.agent.recommend(request);
  } catch {
    // The call may have been sent, so the run is settled as a failure the door
    // charges the reserve for, instead of left processing for a lease to find.
    agentOutcome = {
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: false,
    };
  }

  const judged = judgeResearch(
    agentOutcome,
    mapping,
    begun.prompt.model,
    clock,
  );
  const { detail, ...settled } = judged;
  const recorded = await doors.recordAutonomousSourcingTargetListProposals({
    ...settled,
    aiRunId: begun.aiRunId,
    buildId: command.buildId,
  });
  if (recorded.outcome === "stale") {
    return researchResult("stale", { agentCalled: true });
  }
  if (recorded.outcome !== "recorded" && recorded.outcome !== "replayed") {
    // The call was paid and the answer cannot be kept, so retrying the step must
    // not call the agent again: the run stays processing until its lease lapses.
    throw new Error("autonomous_sourcing_target_list_record_refused");
  }

  // The record is final, so what became of the answer is written now. A throw
  // here propagates: the next claim finds the research settled and never calls
  // the agent again, so only the diagnostic is lost.
  if (detail !== null) {
    await doors.noteAutonomousSourcingTargetListAnswer({
      aiRunId: begun.aiRunId,
      buildId: command.buildId,
      detail,
    });
  }

  if (judged.outcome !== "succeeded") {
    // The door ended the build with the failure.
    return researchResult("failed", {
      agentCalled: true,
      answerDetail: detail,
      errorCode:
        judged.outcome === "output_invalid" ||
        judged.outcome === "protected_attribute"
          ? judged.outcome
          : judged.errorCode,
    });
  }
  return release({
    agentCalled: true,
    answerDetail: detail,
    exclusionsAdded:
      recorded.outcome === "recorded" ? recorded.exclusionsAdded : 0,
    exclusionsSkipped:
      recorded.outcome === "recorded" ? recorded.exclusionsSkipped : 0,
    recommended:
      recorded.outcome === "recorded" ? recorded.recommendedCount : 0,
  });
}

// ---------------------------------------------------------------------------
// Step 2: confirmation
// ---------------------------------------------------------------------------

export type AutonomousSourcingProposalConfirmationStepDependencies = Readonly<{
  doors: Pick<
    AutonomousSourcingTargetListBuildWorkerPort,
    | "beginAutonomousSourcingProposalLookup"
    | "claimAutonomousSourcingTargetListBuild"
    | "recordAutonomousSourcingTargetLookup"
    | "releaseAutonomousSourcingTargetListBuild"
  >;
  /** Keeps the size and funding the confirmed company's Exa answer carried. */
  stage: AutonomousSourcingStageFactsPort;
  admission: SourcingChatExaAdmission;
  lookup: SourcingCompanyLookupPort;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
  /** How long one step may spend before it yields. Defaults to 200 seconds. */
  budgetMilliseconds?: number;
}>;

/** Why a round stopped sending lookups. */
export type AutonomousSourcingProposalConfirmationStopReason =
  | "not_enabled"
  | "role_inactive"
  | "monthly_cap_reached"
  | "provider_rate_limited"
  | "provider_unavailable"
  | AutonomousSourcingProviderRefusalCode;

export type AutonomousSourcingProposalConfirmationStepResult = Readonly<{
  /**
   * `done`: every proposal the claim listed was handled. `yielded`: the round ran
   * out of time or the shared gate stayed busy, so the next round continues.
   * `stopped`: `stopReason` ended the lookups. `busy`, `stale` and `not_found`
   * leave the build as it is.
   */
  outcome: "done" | "yielded" | "stopped" | "busy" | "stale" | "not_found";
  stopReason: AutonomousSourcingProposalConfirmationStopReason | null;
  lookupsSent: number;
  confirmed: number;
  notConfirmed: number;
  /** Proposals this round left for a later round or for the end of the build. */
  pending: number;
  /** How long the provider asked to wait, when it rate-limited. */
  retryAfterMs: number | null;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

function confirmationResult(
  outcome: AutonomousSourcingProposalConfirmationStepResult["outcome"],
  fields: Partial<
    Omit<AutonomousSourcingProposalConfirmationStepResult, "outcome">
  > = {},
): AutonomousSourcingProposalConfirmationStepResult {
  return Object.freeze({
    confirmed: 0,
    lookupsSent: 0,
    notConfirmed: 0,
    pending: 0,
    retryAfterMs: null,
    retryAt: null,
    stopReason: null,
    ...fields,
    outcome,
  });
}

/** Lookups in flight at once. */
export const autonomousSourcingProposalConfirmationConcurrency = 3;
/** A round that cannot finish another lookup and its settlement stops here. */
const yieldMarginMilliseconds = 35_000;
const defaultBudgetMilliseconds = 200_000;

/**
 * Confirms the recommended proposals one claim lists, one provider call each,
 * three at a time, and ends with the claim released so the next step claims
 * cleanly. A stop (the switch off, a cap, the provider rate-limiting, unavailable
 * or refusing the engine) halts new lookups; the ones already sent are recorded.
 * A throw from the record door propagates after the other lookups in flight were
 * recorded: the lookup stays dispatching, and the next claim after the lease
 * settles it as interrupted instead of sending the company again.
 */
export async function runAutonomousSourcingProposalConfirmationStep(
  dependencies: AutonomousSourcingProposalConfirmationStepDependencies,
  command: Readonly<{ buildId: string; correlationId: string }>,
): Promise<AutonomousSourcingProposalConfirmationStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const startedAt = now().getTime();
  const { doors } = dependencies;

  const claim = await doors.claimAutonomousSourcingTargetListBuild(
    command.buildId,
  );
  if (claim.outcome === "busy") {
    return confirmationResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return confirmationResult(claim.outcome);

  const queue = [...claim.pendingProposals];
  let lookupsSent = 0;
  let confirmed = 0;
  let notConfirmed = 0;
  let handled = 0;
  let stopReason: AutonomousSourcingProposalConfirmationStopReason | null =
    null;
  let retryAfterMs: number | null = null;
  let yielded = false;
  let stale = false;

  const stop = (
    reason: AutonomousSourcingProposalConfirmationStopReason,
  ): void => {
    stopReason ??= reason;
  };
  const halted = (): boolean => stopReason !== null || yielded || stale;

  const handle = async (
    proposal: AutonomousSourcingPendingProposal,
  ): Promise<void> => {
    const confirmation = await confirmAutonomousSourcingTargetCompany(
      dependencies,
      {
        begin: async (skipReason) => {
          const begun = await doors.beginAutonomousSourcingProposalLookup({
            buildId: command.buildId,
            claimToken: claim.claimToken,
            proposalId: proposal.proposalId,
            skipReason,
          });
          return begun.outcome === "admitted"
            ? { admitted: true as const, lookupId: begun.lookupId }
            : { admitted: false as const, refusal: begun.outcome };
        },
        company: {
          domain: proposal.domain,
          kind: "recommended",
          name: proposal.name,
        },
        correlationId: command.correlationId,
        latestWaitEnd: new Date(startedAt + budget - yieldMarginMilliseconds),
        queryText: proposal.queryText,
      },
    );

    if (confirmation.kind === "query_refused") {
      if (confirmation.refusal === "skipped") handled += 1;
      else stale = true;
      return;
    }
    if (confirmation.kind === "gate_busy") {
      yielded = true;
      return;
    }
    if (confirmation.kind === "gate_unavailable") {
      stop("provider_unavailable");
      return;
    }
    if (confirmation.kind === "not_begun") {
      switch (confirmation.refusal) {
        case "already_dispatched":
        case "company_excluded":
        case "skipped":
          handled += 1;
          return;
        case "not_enabled":
        case "role_inactive":
        case "monthly_cap_reached":
          stop(confirmation.refusal);
          return;
        case "stale":
        case "invalid_request":
        case "not_found":
          stale = true;
          return;
      }
    }

    lookupsSent += 1;
    handled += 1;
    if (confirmation.record.outcome === "resolved") confirmed += 1;
    else if (confirmation.record.outcome !== "not_sent") notConfirmed += 1;
    if (confirmation.rateLimited) {
      stop("provider_rate_limited");
      retryAfterMs = confirmation.retryAfterMs;
    } else if (confirmation.providerRefusal !== null) {
      stop(confirmation.providerRefusal);
    } else if (confirmation.providerUnavailable) {
      stop("provider_unavailable");
    }

    const recorded = await doors.recordAutonomousSourcingTargetLookup({
      ...targetLookupFields(confirmation.record),
      lookupId: confirmation.lookupId,
    });
    if (
      recorded.outcome === "invalid_request" ||
      recorded.outcome === "not_found"
    ) {
      // The provider was paid and the answer cannot be kept, so retrying the
      // step must not look the company up again: the lookup stays dispatching.
      throw new Error("autonomous_sourcing_proposal_lookup_record_refused");
    }
    await keepConfirmedCompanyFacts(dependencies.stage, confirmation.record);
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      if (halted()) return;
      if (now().getTime() - startedAt + yieldMarginMilliseconds > budget) {
        yielded = true;
        return;
      }
      const proposal = queue.shift();
      if (proposal === undefined) return;
      await handle(proposal);
    }
  };

  const settled = await Promise.allSettled(
    Array.from(
      { length: autonomousSourcingProposalConfirmationConcurrency },
      worker,
    ),
  );
  const rejected = settled.find((result) => result.status === "rejected");
  if (rejected !== undefined) throw rejected.reason;
  if (stale) return confirmationResult("stale", { lookupsSent });

  const released = await doors.releaseAutonomousSourcingTargetListBuild({
    buildId: command.buildId,
    claimToken: claim.claimToken,
  });
  if (released.outcome !== "released") {
    return confirmationResult("stale", { lookupsSent });
  }

  const remaining = claim.pendingProposals.length - handled;
  const fields = {
    confirmed,
    lookupsSent,
    notConfirmed,
    pending: remaining,
    retryAfterMs,
    stopReason,
  };
  if (stopReason !== null) return confirmationResult("stopped", fields);
  return confirmationResult(
    yielded && remaining > 0 ? "yielded" : "done",
    fields,
  );
}

// ---------------------------------------------------------------------------
// Step 3: completion
// ---------------------------------------------------------------------------

export type AutonomousSourcingTargetListCompletionStepResult =
  | (Readonly<{
      outcome: "completed";
      cycleStartOutcome: AutonomousSourcingTargetListBuildCycleStartOutcome | null;
    }> &
      AutonomousSourcingTargetListBuildCompletionCounts)
  | Readonly<{
      outcome: "replayed" | "failed";
      cycleStartOutcome: AutonomousSourcingTargetListBuildCycleStartOutcome | null;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/**
 * Ends the build: claim, then complete inside one step so the claim token never
 * leaves it. The door marks the names no lookup answered as not checked, merges
 * the confirmed companies and opens the first cycle when the build was asked to.
 * A claim that finds the build already ended is `stale`, which is how a retry of
 * a step whose result was lost ends. A build whose research a crash left
 * interrupted fails instead of completing.
 */
export async function completeAutonomousSourcingTargetListBuildStep(
  doors: Pick<
    AutonomousSourcingTargetListBuildWorkerPort,
    | "claimAutonomousSourcingTargetListBuild"
    | "completeAutonomousSourcingTargetListBuild"
    | "failAutonomousSourcingTargetListBuild"
  >,
  command: Readonly<{ buildId: string }>,
): Promise<AutonomousSourcingTargetListCompletionStepResult> {
  const claim = await doors.claimAutonomousSourcingTargetListBuild(
    command.buildId,
  );
  if (claim.outcome === "busy") {
    return Object.freeze({ outcome: "busy" as const, retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") {
    return Object.freeze({ outcome: claim.outcome });
  }
  if (claim.researchState === "interrupted") {
    const failed = await doors.failAutonomousSourcingTargetListBuild({
      buildId: command.buildId,
      claimToken: claim.claimToken,
      errorCode: "research_interrupted",
    });
    if (failed.outcome === "failed" || failed.outcome === "replayed") {
      return Object.freeze({
        cycleStartOutcome: failed.cycleStartOutcome,
        outcome: "failed" as const,
      });
    }
    return Object.freeze({ outcome: "stale" as const });
  }
  const completed = await doors.completeAutonomousSourcingTargetListBuild({
    buildId: command.buildId,
    claimToken: claim.claimToken,
  });
  switch (completed.outcome) {
    case "completed":
    case "replayed":
      return completed;
    case "stale":
    case "not_found":
      return Object.freeze({ outcome: completed.outcome });
    case "invalid_state":
      // Research has not settled, so the build cannot end as completed here.
      throw new Error("autonomous_sourcing_target_list_complete_refused");
  }
}

/**
 * The retries-exhausted state. An envelope that no longer parses is `not_found`:
 * guessing at a record id would dead-letter somebody else's build.
 */
export async function deadLetterAutonomousSourcingTargetListBuild(
  doors: Pick<
    AutonomousSourcingTargetListBuildWorkerPort,
    "deadLetterAutonomousSourcingTargetListBuild"
  >,
  eventData: unknown,
): Promise<DeadLetterAutonomousSourcingTargetListBuildPortResult> {
  const original =
    autonomousSourcingTargetListBuildRequestedEnvelopeSchema.safeParse(
      eventData,
    );
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterAutonomousSourcingTargetListBuild(
    original.data.recordId,
  );
}
