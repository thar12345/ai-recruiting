/**
 * PRO-656. The daily market news research. A daily door queues one task for each industry the
 * switched-on Roles recruit from and each company the market scores highest, and a worker runs
 * one task in steps:
 *
 * 1. research: claim, begin (which holds the call's price under the day's cap and writes the AI
 *    run before the call), one model call with the web search it must use, grounding of each
 *    event on its own, and the record of the answer and its cost;
 * 2. confirm: an Exa lookup for each strong event about a company the market does not track,
 *    paid from the same cap, which tracks the company only when Exa returns it;
 * 3. recompute: the openness score of each company the task changed, in the domain;
 * 4. complete.
 *
 * Every step claims the task and releases the claim, so the claim token never leaves a step. The
 * model's answer is untrusted text and stays inside the research step: a name, a domain, an
 * address, an industry label or a company's own text is never in a step result. A result carries
 * identifiers, codes and counts only. Nothing here retries a paid call: a call whose answer cannot
 * be recorded leaves its AI run open, and the next claim after the lease charges the reserve and
 * never sends the task again.
 */

import {
  marketNewsResearchOutputSchema,
  marketNewsResearchRequestedEnvelopeSchema,
  type MarketNewsResearchInput,
} from "@provena/contracts";
import {
  groundMarketNewsEvents,
  marketNewsResearchFailureResultCodes,
  parseMarketSignalRules,
  type AiRunCost,
  type MarketNewsBeginOutcome,
  type MarketNewsCandidate,
  type MarketNewsClaimOutcome,
  type MarketNewsCompleteOutcome,
  type MarketNewsDeadLetterOutcome,
  type MarketNewsDropCounts,
  type MarketNewsEnqueueOutcome,
  type MarketNewsFailOutcome,
  type MarketNewsFailResultCode,
  type MarketNewsGroundingScope,
  type MarketNewsKeptEvent,
  type MarketNewsKnownCompany,
  type MarketNewsListing,
  type MarketNewsLookupBeginOutcome,
  type MarketNewsLookupOutcome,
  type MarketNewsLookupSettleOutcome,
  type MarketNewsRecordResult,
  type MarketNewsReleaseOutcome,
  type MarketNewsResearchFailureResultCode,
  type MarketNewsResearchState,
  type MarketNewsResultCode,
  type MarketNewsSignalInsertOutcome,
  type MarketNewsTaskScope,
  type MarketNewsTaskStatus,
  type MarketSignalRules,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import {
  confirmAutonomousSourcingTargetCompany,
  type AutonomousSourcingProviderRefusalCode,
} from "./autonomous-sourcing-company-confirmation.ts";
import type {
  MarketNewsResearchPort,
  MarketNewsResearchPrompt,
} from "./market-news-research-port.ts";
import {
  recomputeMarketCompanySignals,
  type MarketSignalPort,
} from "./market-signal-recompute.ts";
import type { SourcingChatExaAdmission } from "./sourcing-chat-tools.ts";
import type { SourcingCompanyLookupPort } from "./sourcing-company-lookup-port.ts";
import type { SourcingRunSearchErrorCode } from "./sourcing-run-search-port.ts";

// ---------------------------------------------------------------------------
// The daily door
// ---------------------------------------------------------------------------

export type EnqueueMarketNewsResearchCommand = Readonly<{
  correlationId: string;
}>;

export type EnqueueMarketNewsResearchPortResult =
  | Readonly<{
      outcome: Exclude<MarketNewsEnqueueOutcome, "invalid_request">;
      /** The UTC day, as `YYYY-MM-DD`. */
      runDate: string;
      industryTasks: number;
      companyTasks: number;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export interface MarketNewsEnqueuePort {
  enqueueMarketNewsResearch: (
    command: EnqueueMarketNewsResearchCommand,
  ) => Promise<EnqueueMarketNewsResearchPortResult>;
}

/**
 * Asks the database to pick the day's subjects once and queue one task for each. A command the
 * door would refuse is refused here.
 */
export async function enqueueMarketNewsResearch(
  port: MarketNewsEnqueuePort,
  command: EnqueueMarketNewsResearchCommand,
): Promise<EnqueueMarketNewsResearchPortResult> {
  if (command.correlationId === "") {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  return port.enqueueMarketNewsResearch(command);
}

// ---------------------------------------------------------------------------
// The worker doors
// ---------------------------------------------------------------------------

/** A candidate still to look up, with the text to send Exa. Never leaves the confirmation step. */
export type MarketNewsPendingCandidate = Readonly<{
  candidateId: string;
  /** The model's company name. */
  name: string;
  /** The model's domain, when it wrote one. */
  domain: string | null;
  /** The company text sent to Exa, at most 200 characters. */
  queryText: string;
}>;

export type ClaimMarketNewsResearchPortResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      taskId: string;
      taskStatus: Extract<
        MarketNewsTaskStatus,
        "queued" | "confirming" | "recorded"
      >;
      researchState: MarketNewsResearchState;
      /** The UTC day the task is for, as `YYYY-MM-DD`. */
      researchOn: string;
      pendingCandidates: readonly MarketNewsPendingCandidate[];
      /** Up to twenty companies whose signals or listing the task changed. */
      recomputeCompanyIds: readonly string[];
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{
      outcome: Exclude<MarketNewsClaimOutcome, "claimed" | "busy">;
    }>;

/** What the research call is told, as the begin door stored it. */
export type MarketNewsResearchContext = Readonly<{
  scope: MarketNewsTaskScope;
  industryLabel: string | null;
  company: Readonly<{ id: string; name: string; domain: string | null }> | null;
  /** The first day of the research window, as `YYYY-MM-DD`. */
  researchFrom: string;
  /** The research day, as `YYYY-MM-DD`. */
  researchTo: string;
  /** The pinned policy's rules document, read here by the domain. */
  rules: unknown;
  lookbackDays: number;
  dedupeDays: number;
  confirmationsPerTask: number;
  /** Every market company, for an industry task to match against. */
  knownCompanies: readonly MarketNewsKnownCompany[];
}>;

export type BeginMarketNewsResearchPortResult =
  | Readonly<{
      outcome: "admitted";
      aiRunId: string;
      promptVersionId: string;
      prompt: MarketNewsResearchPrompt;
      context: MarketNewsResearchContext;
    }>
  | Readonly<{
      outcome: Exclude<MarketNewsBeginOutcome, "admitted">;
    }>;

/** What one call measured and cost, and what grounding made of its answer. */
type MarketNewsRecordMeasurement = Readonly<{
  /** Null when the provider's reply carries none. */
  providerResponseId: string | null;
  inputTokenCount: number;
  outputTokenCount: number;
  usageMeasurementStatus: "reported" | "unknown";
  /** From 0 to 4. */
  toolCallCount: number;
  cost: AiRunCost;
}>;

export type RecordMarketNewsResearchCommand = MarketNewsRecordMeasurement &
  Readonly<{ taskId: string; aiRunId: string }> &
  (
    | Readonly<{
        outcome: "succeeded";
        events: readonly MarketNewsKeptEvent[];
        candidates: readonly MarketNewsCandidate[];
        listings: readonly MarketNewsListing[];
        dropCounts: MarketNewsDropCounts;
        eventsReturned: number;
      }>
    | Readonly<{
        outcome: "failed";
        errorCode: MarketNewsResearchFailureResultCode;
      }>
  );

export type RecordMarketNewsResearchPortResult = Readonly<{
  outcome: MarketNewsRecordResult;
  signalsInserted: number;
  duplicates: number;
  candidatesQueued: number;
  listedRecorded: number;
}>;

export type BeginMarketNewsCompanyLookupCommand = Readonly<{
  jobRunId: string;
  claimToken: string;
  candidateId: string;
  /** `query_refused` marks the candidate refused without a lookup. */
  skipReason: "query_refused" | null;
}>;

export type BeginMarketNewsCompanyLookupPortResult =
  | Readonly<{ outcome: "admitted"; candidateId: string }>
  | Readonly<{
      outcome: Exclude<MarketNewsLookupBeginOutcome, "admitted">;
    }>;

/** What one lookup answered, as the settle door keeps it. */
export type SettleMarketNewsCompanyLookupCommand = Readonly<{
  candidateId: string;
  outcome: MarketNewsLookupOutcome;
  /** Set for `resolved` only: Exa's own id, name and domain, never the model's. */
  exaCompanyId: string | null;
  name: string | null;
  domain: string | null;
  costMicroUsd: number;
  /** False when `costMicroUsd` is the standard price or zero, not what Exa reported. */
  costReported: boolean;
  errorCode: SourcingRunSearchErrorCode | null;
}>;

export type SettleMarketNewsCompanyLookupPortResult = Readonly<{
  outcome: MarketNewsLookupSettleOutcome;
  signalOutcome: MarketNewsSignalInsertOutcome | null;
}>;

export type DeadLetterMarketNewsResearchPortResult =
  | Readonly<{
      outcome: Exclude<MarketNewsDeadLetterOutcome, "busy">;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

export interface MarketNewsWorkerPort {
  claimMarketNewsResearch: (
    jobRunId: string,
  ) => Promise<ClaimMarketNewsResearchPortResult>;
  beginMarketNewsResearch: (
    command: Readonly<{ jobRunId: string; claimToken: string }>,
  ) => Promise<BeginMarketNewsResearchPortResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  recordMarketNewsResearch: (
    command: RecordMarketNewsResearchCommand,
  ) => Promise<RecordMarketNewsResearchPortResult>;
  beginMarketNewsCompanyLookup: (
    command: BeginMarketNewsCompanyLookupCommand,
  ) => Promise<BeginMarketNewsCompanyLookupPortResult>;
  /** Not fenced by the claim: the provider was paid either way. */
  settleMarketNewsCompanyLookup: (
    command: SettleMarketNewsCompanyLookupCommand,
  ) => Promise<SettleMarketNewsCompanyLookupPortResult>;
  releaseMarketNewsResearch: (
    command: Readonly<{ jobRunId: string; claimToken: string }>,
  ) => Promise<Readonly<{ outcome: MarketNewsReleaseOutcome }>>;
  completeMarketNewsResearch: (
    command: Readonly<{ jobRunId: string; claimToken: string }>,
  ) => Promise<Readonly<{ outcome: MarketNewsCompleteOutcome }>>;
  failMarketNewsResearch: (
    command: Readonly<{
      jobRunId: string;
      claimToken: string;
      resultCode: MarketNewsFailResultCode;
    }>,
  ) => Promise<Readonly<{ outcome: MarketNewsFailOutcome }>>;
  deadLetterMarketNewsResearch: (
    jobRunId: string,
  ) => Promise<DeadLetterMarketNewsResearchPortResult>;
}

// ---------------------------------------------------------------------------
// What the model is asked
// ---------------------------------------------------------------------------

/**
 * The request's input from what the begin door stored: the window and one subject. The industry
 * label and a company's name and domain are the only text in it, and the adapter quotes each as
 * untrusted data.
 */
export function buildMarketNewsResearchInput(
  context: MarketNewsResearchContext,
): MarketNewsResearchInput {
  const researchWindow = Object.freeze({
    from: context.researchFrom,
    to: context.researchTo,
  });
  if (context.scope === "industry") {
    if (context.industryLabel === null) {
      throw new Error("market_news_industry_label_missing");
    }
    return Object.freeze({
      researchWindow,
      subject: Object.freeze({
        industry: context.industryLabel,
        scope: "industry" as const,
      }),
    });
  }
  if (context.company === null) {
    throw new Error("market_news_company_missing");
  }
  return Object.freeze({
    researchWindow,
    subject: Object.freeze({
      company: Object.freeze({
        domain: context.company.domain,
        name: context.company.name,
      }),
      scope: "company" as const,
    }),
  });
}

function groundingScopeOf(
  context: MarketNewsResearchContext,
): MarketNewsGroundingScope {
  if (context.scope === "industry") {
    return { companies: context.knownCompanies, kind: "industry" };
  }
  if (context.company === null) {
    throw new Error("market_news_company_missing");
  }
  return { company: context.company, kind: "company" };
}

// ---------------------------------------------------------------------------
// Step 1: research
// ---------------------------------------------------------------------------

export type MarketNewsResearchStepDependencies = Readonly<{
  doors: Pick<
    MarketNewsWorkerPort,
    | "beginMarketNewsResearch"
    | "claimMarketNewsResearch"
    | "failMarketNewsResearch"
    | "recordMarketNewsResearch"
    | "releaseMarketNewsResearch"
  >;
  research: MarketNewsResearchPort;
  /** False when the gate or the key is missing: the task ends configuration_unavailable. */
  available: boolean;
  clock?: AiRunClock;
}>;

export type MarketNewsResearchStepResult = Readonly<{
  /**
   * `researched`: the answer is stored, now or by an earlier attempt, and the claim is released.
   * `failed`: the call was made and the task ended with `resultCode`. `ended`: nothing was sent
   * and the task ended with `resultCode`. `interrupted`: the claim found a call a crash left
   * open, charged it the reserve and ended the task. `busy`, `stale` and `not_found` leave the
   * task as it is.
   */
  outcome:
    | "researched"
    | "failed"
    | "ended"
    | "interrupted"
    | "busy"
    | "stale"
    | "not_found";
  resultCode: MarketNewsResultCode | null;
  /** Whether this step sent the research call. */
  callMade: boolean;
  /** The task, an identifier, null before a claim. */
  taskId: string | null;
  eventsReturned: number;
  signalsInserted: number;
  duplicates: number;
  candidatesQueued: number;
  listedRecorded: number;
  /** How many events were dropped under each reason, before the database's own drops. */
  dropCounts: MarketNewsDropCounts | null;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

function researchResult(
  outcome: MarketNewsResearchStepResult["outcome"],
  fields: Partial<Omit<MarketNewsResearchStepResult, "outcome">> = {},
): MarketNewsResearchStepResult {
  return Object.freeze({
    callMade: false,
    candidatesQueued: 0,
    dropCounts: null,
    duplicates: 0,
    eventsReturned: 0,
    listedRecorded: 0,
    resultCode: null,
    retryAt: null,
    signalsInserted: 0,
    taskId: null,
    ...fields,
    outcome,
  });
}

const maximumToolCalls = 4;

function responseIdOf(value: string | null | undefined): string | null {
  return typeof value === "string" &&
    value === value.trim() &&
    value.length >= 1 &&
    value.length <= 255
    ? value
    : null;
}

function measurementOf(
  model: string,
  clock: AiRunClock,
  measured: Partial<{
    inputTokenCount: number;
    outputTokenCount: number;
    providerResponseId: string | null;
    toolCallCount: number;
    usage: Parameters<typeof priceOpenAiRun>[1];
  }>,
): MarketNewsRecordMeasurement {
  const usage = measured.usage ?? null;
  return {
    cost: priceOpenAiRun(model, usage, clock),
    inputTokenCount: usage === null ? 0 : (measured.inputTokenCount ?? 0),
    outputTokenCount: usage === null ? 0 : (measured.outputTokenCount ?? 0),
    providerResponseId: responseIdOf(measured.providerResponseId),
    toolCallCount: Math.min(
      Math.max(measured.toolCallCount ?? 0, 0),
      maximumToolCalls,
    ),
    usageMeasurementStatus: usage === null ? "unknown" : "reported",
  };
}

const failureCodes: ReadonlySet<string> = new Set(
  marketNewsResearchFailureResultCodes,
);

function isFailureCode(
  code: string,
): code is MarketNewsResearchFailureResultCode {
  return failureCodes.has(code);
}

/**
 * Runs one task's research call once and records its answer and cost before anything else. The
 * claim token and the answer's text stay inside this step. A refusal before the call (the
 * research is not configured, the prompt is off, the day's cap is reached, the task is of an
 * earlier day) ends the task at no cost. An answer that is refused as a whole (a refusal, a
 * cut-off, an unreadable body, no completed search, unreadable search results) is recorded as a
 * failure and charged what it measured, or the reserve. An answer that parses is grounded event by
 * event and what it kept is recorded. A throw from the record door propagates: the AI run stays
 * open, and the next claim after the lease charges the reserve and never calls again.
 */
export async function runMarketNewsResearchStep(
  dependencies: MarketNewsResearchStepDependencies,
  command: Readonly<{ jobRunId: string }>,
): Promise<MarketNewsResearchStepResult> {
  const { doors } = dependencies;
  const clock = dependencies.clock ?? systemAiRunClock;

  const claim = await doors.claimMarketNewsResearch(command.jobRunId);
  if (claim.outcome === "busy") {
    return researchResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome === "interrupted") {
    return researchResult("interrupted", {
      resultCode: "research_interrupted",
    });
  }
  if (claim.outcome !== "claimed") return researchResult(claim.outcome);
  const taskId = claim.taskId;

  const release = async (
    fields: Partial<Omit<MarketNewsResearchStepResult, "outcome">>,
  ): Promise<MarketNewsResearchStepResult> => {
    const released = await doors.releaseMarketNewsResearch({
      claimToken: claim.claimToken,
      jobRunId: command.jobRunId,
    });
    return released.outcome === "released"
      ? researchResult("researched", { taskId, ...fields })
      : researchResult("stale", { taskId });
  };

  if (claim.researchState === "settled") return release({});

  if (!dependencies.available) {
    const failed = await doors.failMarketNewsResearch({
      claimToken: claim.claimToken,
      jobRunId: command.jobRunId,
      resultCode: "configuration_unavailable",
    });
    if (failed.outcome === "ended") {
      return researchResult("ended", {
        resultCode: "configuration_unavailable",
        taskId,
      });
    }
    return researchResult("stale", { taskId });
  }

  const begun = await doors.beginMarketNewsResearch({
    claimToken: claim.claimToken,
    jobRunId: command.jobRunId,
  });
  if (begun.outcome !== "admitted") {
    switch (begun.outcome) {
      case "cap_reached":
      case "expired":
      case "prompt_unavailable":
        return researchResult("ended", { resultCode: begun.outcome, taskId });
      case "already_begun":
      case "stale":
      case "invalid_request":
        return researchResult("stale", { taskId });
    }
  }

  const record = async (
    recording: Parameters<typeof doors.recordMarketNewsResearch>[0],
  ) => {
    const recorded = await doors.recordMarketNewsResearch(recording);
    if (recorded.outcome === "stale") return null;
    if (recorded.outcome !== "recorded" && recorded.outcome !== "replayed") {
      // The call was paid and the answer cannot be kept, so retrying the step must not call again:
      // the AI run stays open until a claim after the lease settles it as interrupted.
      throw new Error("market_news_research_record_refused");
    }
    return recorded;
  };
  const recordFailure = async (
    errorCode: MarketNewsResearchFailureResultCode,
    measured: MarketNewsRecordMeasurement,
    callMade: boolean,
  ): Promise<MarketNewsResearchStepResult> => {
    const recorded = await record({
      ...measured,
      aiRunId: begun.aiRunId,
      errorCode,
      outcome: "failed",
      taskId,
    });
    return recorded === null
      ? researchResult("stale", { callMade, taskId })
      : researchResult("failed", { callMade, resultCode: errorCode, taskId });
  };

  const none = measurementOf(begun.prompt.model, clock, {});
  const rules: MarketSignalRules | null = parseMarketSignalRules(
    begun.context.rules,
  );
  if (rules === null) {
    // The window and the rules are the project's own data: a rules document that cannot be read
    // is a fault before any call, which charges nothing.
    return recordFailure("configuration_unavailable", none, false);
  }

  let input: MarketNewsResearchInput;
  try {
    input = buildMarketNewsResearchInput(begun.context);
  } catch {
    return recordFailure("configuration_unavailable", none, false);
  }

  let outcome: Awaited<ReturnType<MarketNewsResearchPort["research"]>>;
  try {
    outcome = await dependencies.research.research({
      ...begun.prompt,
      input,
    });
  } catch {
    // The call may have been sent, so the run is settled as a failure the door charges the reserve
    // for, instead of left open for a lease to find.
    return recordFailure("provider_unknown_failure", none, true);
  }

  const measured = measurementOf(begun.prompt.model, clock, outcome);
  if (outcome.outcome === "failed") {
    const code = outcome.errorCode;
    return recordFailure(
      isFailureCode(code) ? code : "provider_unknown_failure",
      measured,
      code !== "configuration_unavailable",
    );
  }

  const parsed = marketNewsResearchOutputSchema.safeParse(outcome.output);
  if (!parsed.success) {
    return recordFailure("market_news_output_invalid", measured, true);
  }

  const grounded = groundMarketNewsEvents({
    asOf: begun.context.researchTo,
    confirmationsPerTask: begun.context.confirmationsPerTask,
    dedupeDays: begun.context.dedupeDays,
    events: parsed.data.events,
    lookbackDays: begun.context.lookbackDays,
    returnedSourceUrls: outcome.returnedSourceUrls,
    rules,
    scope: groundingScopeOf(begun.context),
  });

  const recorded = await record({
    ...measured,
    aiRunId: begun.aiRunId,
    candidates: grounded.candidates,
    dropCounts: grounded.drops,
    events: grounded.events,
    eventsReturned: grounded.eventsReturned,
    listings: grounded.listings,
    outcome: "succeeded",
    taskId,
  });
  if (recorded === null) {
    return researchResult("stale", { callMade: true, taskId });
  }
  return release({
    callMade: true,
    candidatesQueued: recorded.candidatesQueued,
    dropCounts: grounded.drops,
    duplicates: recorded.duplicates,
    eventsReturned: grounded.eventsReturned,
    listedRecorded: recorded.listedRecorded,
    signalsInserted: recorded.signalsInserted,
  });
}

// ---------------------------------------------------------------------------
// Step 2: confirmation
// ---------------------------------------------------------------------------

export type MarketNewsConfirmationStepDependencies = Readonly<{
  doors: Pick<
    MarketNewsWorkerPort,
    | "beginMarketNewsCompanyLookup"
    | "claimMarketNewsResearch"
    | "releaseMarketNewsResearch"
    | "settleMarketNewsCompanyLookup"
  >;
  admission: SourcingChatExaAdmission;
  lookup: SourcingCompanyLookupPort;
  /**
   * False when the gate or the key is missing. The step then begins no lookup, reserves no spend
   * and sends nothing, whatever the claim lists: a task already past research is left to complete
   * with its candidates unsent.
   */
  available: boolean;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
  /** How long one step may spend before it yields. Defaults to 200 seconds. */
  budgetMilliseconds?: number;
}>;

/** Why a round stopped sending lookups. */
export type MarketNewsConfirmationStopReason =
  | "configuration_unavailable"
  | "provider_rate_limited"
  | "provider_unavailable"
  | AutonomousSourcingProviderRefusalCode;

export type MarketNewsConfirmationStepResult = Readonly<{
  /**
   * `done`: every candidate the claim listed was handled. `yielded`: the round ran out of time or
   * the shared gate stayed busy, so the next round continues. `stopped`: `stopReason` ended the
   * lookups. `interrupted`, `busy`, `stale` and `not_found` leave the task as it is.
   */
  outcome:
    | "done"
    | "yielded"
    | "stopped"
    | "interrupted"
    | "busy"
    | "stale"
    | "not_found";
  stopReason: MarketNewsConfirmationStopReason | null;
  lookupsSent: number;
  confirmed: number;
  notConfirmed: number;
  /** Candidates this round left for a later round or for the end of the task. */
  pending: number;
  /** How long the provider asked to wait, when it rate-limited. */
  retryAfterMs: number | null;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

function confirmationResult(
  outcome: MarketNewsConfirmationStepResult["outcome"],
  fields: Partial<Omit<MarketNewsConfirmationStepResult, "outcome">> = {},
): MarketNewsConfirmationStepResult {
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
export const marketNewsConfirmationConcurrency = 3;
/** A round that cannot finish another lookup and its settlement stops here. */
const yieldMarginMilliseconds = 35_000;
const defaultBudgetMilliseconds = 200_000;

/**
 * Confirms the candidates one claim lists, one Exa call each, three at a time, and ends with the
 * claim released so the next step claims cleanly. A company is held to the Member rule: a name the
 * model invented or misspelled finds no company, never the nearest one. The market's daily cap pays
 * for every lookup, and a candidate Exa does not confirm is dropped, never tracked. A stop (a
 * rate limit, an unavailable provider or a refusal of the account) halts new lookups, and the
 * candidates left go unsent when the task completes. Without the gate or the key it begins no
 * lookup at all and stops as `configuration_unavailable`. A throw from the settle door propagates after
 * the other lookups in flight were settled: the lookup stays dispatching, and the next claim after
 * the lease settles it as interrupted instead of sending the company again.
 */
export async function runMarketNewsCompanyConfirmationStep(
  dependencies: MarketNewsConfirmationStepDependencies,
  command: Readonly<{ jobRunId: string; correlationId: string }>,
): Promise<MarketNewsConfirmationStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const startedAt = now().getTime();
  const { doors } = dependencies;

  const claim = await doors.claimMarketNewsResearch(command.jobRunId);
  if (claim.outcome === "busy") {
    return confirmationResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome === "interrupted") return confirmationResult("interrupted");
  if (claim.outcome !== "claimed") return confirmationResult(claim.outcome);

  if (!dependencies.available) {
    const released = await doors.releaseMarketNewsResearch({
      claimToken: claim.claimToken,
      jobRunId: command.jobRunId,
    });
    if (released.outcome !== "released") return confirmationResult("stale");
    return confirmationResult("stopped", {
      pending: claim.pendingCandidates.length,
      stopReason: "configuration_unavailable",
    });
  }

  const queue = [...claim.pendingCandidates];
  let lookupsSent = 0;
  let confirmed = 0;
  let notConfirmed = 0;
  let handled = 0;
  let stopReason: MarketNewsConfirmationStopReason | null = null;
  let retryAfterMs: number | null = null;
  let yielded = false;
  let stale = false;

  const stop = (reason: MarketNewsConfirmationStopReason): void => {
    stopReason ??= reason;
  };
  const halted = (): boolean => stopReason !== null || yielded || stale;

  const handle = async (
    candidate: MarketNewsPendingCandidate,
  ): Promise<void> => {
    const confirmation = await confirmAutonomousSourcingTargetCompany(
      dependencies,
      {
        begin: async (skipReason) => {
          const begun = await doors.beginMarketNewsCompanyLookup({
            candidateId: candidate.candidateId,
            claimToken: claim.claimToken,
            jobRunId: command.jobRunId,
            skipReason,
          });
          return begun.outcome === "admitted"
            ? { admitted: true as const, lookupId: begun.candidateId }
            : { admitted: false as const, refusal: begun.outcome };
        },
        company: {
          domain: candidate.domain,
          kind: "news",
          name: candidate.name,
        },
        correlationId: command.correlationId,
        latestWaitEnd: new Date(startedAt + budget - yieldMarginMilliseconds),
        queryText: candidate.queryText,
      },
    );

    if (confirmation.kind === "query_refused") {
      if (confirmation.refusal === "query_refused") handled += 1;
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
        case "already_settled":
        case "cap_reached":
        case "expired":
        case "query_refused":
          // The door settled the candidate without a lookup, and the spend is the day's.
          handled += 1;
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

    const settled = await doors.settleMarketNewsCompanyLookup({
      candidateId: confirmation.lookupId,
      costMicroUsd: confirmation.record.costMicroUsd,
      costReported: confirmation.record.costReported,
      domain: confirmation.record.domain,
      errorCode: confirmation.record.errorCode,
      exaCompanyId: confirmation.record.providerCompanyId,
      name: confirmation.record.name,
      outcome: confirmation.record.outcome,
    });
    if (
      settled.outcome === "invalid_request" ||
      settled.outcome === "not_found"
    ) {
      // The provider was paid and the answer cannot be kept, so retrying the step must not look
      // the company up again: the lookup stays dispatching.
      throw new Error("market_news_lookup_settle_refused");
    }
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      if (halted()) return;
      if (now().getTime() - startedAt + yieldMarginMilliseconds > budget) {
        yielded = true;
        return;
      }
      const candidate = queue.shift();
      if (candidate === undefined) return;
      await handle(candidate);
    }
  };

  const settled = await Promise.allSettled(
    Array.from({ length: marketNewsConfirmationConcurrency }, worker),
  );
  const rejected = settled.find((result) => result.status === "rejected");
  if (rejected !== undefined) throw rejected.reason;
  if (stale) return confirmationResult("stale", { lookupsSent });

  const released = await doors.releaseMarketNewsResearch({
    claimToken: claim.claimToken,
    jobRunId: command.jobRunId,
  });
  if (released.outcome !== "released") {
    return confirmationResult("stale", { lookupsSent });
  }

  const remaining = claim.pendingCandidates.length - handled;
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
// Step 3: the companies the task changed are evaluated
// ---------------------------------------------------------------------------

/** The most companies one task evaluates: an answer holds at most twenty events. */
export const marketNewsMaximumRecomputedCompanies = 20;

export type MarketNewsRecomputeStepDependencies = Readonly<{
  doors: Pick<
    MarketNewsWorkerPort,
    "claimMarketNewsResearch" | "releaseMarketNewsResearch"
  >;
  signals: MarketSignalPort;
}>;

export type MarketNewsRecomputeStepResult = Readonly<{
  outcome: "recomputed" | "interrupted" | "busy" | "stale" | "not_found";
  /** How many companies the task changed. */
  companies: number;
  /** Companies whose evaluation was applied. */
  applied: number;
  /**
   * Companies whose evaluation was refused because their inputs or the rules moved on, or the day
   * ended. They are rescored by the next day's daily evaluation, not the same day's.
   */
  skipped: number;
  /** Companies the database did not find or refused: a defect, never expected. */
  refused: number;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

function recomputeResult(
  outcome: MarketNewsRecomputeStepResult["outcome"],
  fields: Partial<Omit<MarketNewsRecomputeStepResult, "outcome">> = {},
): MarketNewsRecomputeStepResult {
  return Object.freeze({
    applied: 0,
    companies: 0,
    refused: 0,
    retryAt: null,
    skipped: 0,
    ...fields,
    outcome,
  });
}

/**
 * Evaluates the signals and openness score of each company the task changed, from what is now
 * stored, so a new signal scores the same day and not the next. The companies are read from
 * PostgreSQL by the claim. The daily evaluation of every company runs at 03:37 UTC, before the news
 * research at 05:13 UTC, so it does not run again the same day: a company this step skips because
 * its inputs or the rules moved on keeps its earlier score until that evaluation rescores it the
 * next day. No retry follows. No provider is called.
 */
export async function recomputeMarketNewsCompanies(
  dependencies: MarketNewsRecomputeStepDependencies,
  command: Readonly<{ jobRunId: string }>,
): Promise<MarketNewsRecomputeStepResult> {
  const { doors } = dependencies;
  const claim = await doors.claimMarketNewsResearch(command.jobRunId);
  if (claim.outcome === "busy") {
    return recomputeResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome === "interrupted") return recomputeResult("interrupted");
  if (claim.outcome !== "claimed") return recomputeResult(claim.outcome);

  const companyIds = claim.recomputeCompanyIds.slice(
    0,
    marketNewsMaximumRecomputedCompanies,
  );
  let applied = 0;
  let skipped = 0;
  let refused = 0;
  for (const marketCompanyId of companyIds) {
    const recomputed = await recomputeMarketCompanySignals(
      dependencies.signals,
      { marketCompanyId },
    );
    if (recomputed.outcome === "applied") applied += 1;
    else if (
      recomputed.outcome === "stale" ||
      recomputed.outcome === "expired"
    ) {
      skipped += 1;
    } else refused += 1;
  }

  const released = await doors.releaseMarketNewsResearch({
    claimToken: claim.claimToken,
    jobRunId: command.jobRunId,
  });
  if (released.outcome !== "released") return recomputeResult("stale");
  return recomputeResult("recomputed", {
    applied,
    companies: companyIds.length,
    refused,
    skipped,
  });
}

// ---------------------------------------------------------------------------
// Step 4: completion
// ---------------------------------------------------------------------------

export type MarketNewsCompletionStepResult =
  | Readonly<{
      outcome: "completed" | "replayed";
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "interrupted" | "stale" | "not_found" }>;

/**
 * Ends the task: claim, then complete inside one step so the claim token never leaves it. The door
 * sends the candidates no lookup answered unsent. A claim that finds the task already ended is
 * `stale`, which is how a retry of a step whose result was lost ends.
 */
export async function completeMarketNewsResearchStep(
  doors: Pick<
    MarketNewsWorkerPort,
    "claimMarketNewsResearch" | "completeMarketNewsResearch"
  >,
  command: Readonly<{ jobRunId: string }>,
): Promise<MarketNewsCompletionStepResult> {
  const claim = await doors.claimMarketNewsResearch(command.jobRunId);
  if (claim.outcome === "busy") {
    return Object.freeze({ outcome: "busy" as const, retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") {
    return Object.freeze({ outcome: claim.outcome });
  }
  const completed = await doors.completeMarketNewsResearch({
    claimToken: claim.claimToken,
    jobRunId: command.jobRunId,
  });
  switch (completed.outcome) {
    case "completed":
    case "replayed":
      return Object.freeze({ outcome: completed.outcome });
    case "stale":
    case "not_found":
      return Object.freeze({ outcome: completed.outcome });
    case "invalid_state":
    case "invalid_request":
      // The answer has not been stored, so the task cannot end as recorded here.
      throw new Error("market_news_research_complete_refused");
  }
}

// ---------------------------------------------------------------------------
// The retries-exhausted state
// ---------------------------------------------------------------------------

/**
 * An envelope that no longer parses is `not_found`: guessing at a record id would dead-letter
 * somebody else's task.
 */
export async function deadLetterMarketNewsResearch(
  doors: Pick<MarketNewsWorkerPort, "deadLetterMarketNewsResearch">,
  eventData: unknown,
): Promise<DeadLetterMarketNewsResearchPortResult> {
  const original =
    marketNewsResearchRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterMarketNewsResearch(original.data.recordId);
}
