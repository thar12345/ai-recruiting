import { randomUUID } from "node:crypto";

import {
  runSourcingChatTurn,
  unavailableSourcingCompanyLookup,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  type CompleteSourcingChatTurnCommand,
  type SourcingChatAgentPort,
  type SourcingChatExaAdmission,
  type SourcingChatTurnClaim,
  type SourcingChatTurnEnvelopeCompletion,
  type SourcingChatTurnEnvelopeStore,
  type SourcingChatTurnPort,
  type SourcingChatTurnThreadContext,
  type SourcingCompanyLookupOutcome,
  type SourcingCompanyLookupPort,
} from "@provena/application";

import type { ExaSpendLedger } from "./exa-spend-ledger.js";
import { ledgerGatedCompanyLookup } from "./exa-spend-ledger.js";
import {
  noSourcingCanaryFailureDetail,
  sanitizeSourcingCanaryFailureDetail,
  type SourcingCanaryFailureDetail,
} from "./sourcing-canary-core.js";
import type { LocalExaSourcingPorts } from "./sourcing-local-tools.js";

/**
 * S7 (PRO-306), retargeted to Exa by PRO-490. The one instrumented sourcing
 * chat turn the canary and the eval recorder both run: the real OpenAI adapter
 * and the Exa company lookup driven through `runSourcingChatTurn` against an
 * in-memory turn port, so nothing is written to PostgreSQL. Every provider is
 * reached through `SourcingTurnProviders`, whose real implementation defers
 * each `@provena/integrations/*` import (they begin with
 * `import "server-only"`) and whose fakes let the callers' own logic be tested
 * with no provider call.
 *
 * Extracted from the canary so a recorded fixture and a canary run cannot
 * drift apart on what a turn is: the same envelope (v6, prompt v24), the same
 * tool set, the same Exa dollar ledger, the same error categories.
 */

/** A raw request/response pair as it crossed the wire to the model. The
 * recorder reads tool rounds back out of these; the canary never does. */
export type SourcingChatWireExchange = Readonly<{
  request: unknown;
  response: unknown;
}>;

export interface SourcingTurnProviders {
  readonly chatAgent: (
    apiKey: string,
    onRound: (milliseconds: number) => void,
    onWire?: (exchange: SourcingChatWireExchange) => void,
  ) => Promise<SourcingChatAgentPort>;
  /** The Exa company lookup and people search for one key. */
  readonly exaPorts: (apiKey: string) => Promise<LocalExaSourcingPorts>;
}

/** Observers a caller may attach to a turn. All optional and read-only. */
export interface SourcingTurnTaps {
  /** Hears every lookup that reached the provider, in order. */
  readonly onLookup?: (outcome: SourcingCompanyLookupOutcome) => void;
  readonly onWire?: (exchange: SourcingChatWireExchange) => void;
}

// ---------------------------------------------------------------------------
// Instrumentation: wraps the real lookup so the evidence can carry per-tool
// timing and counts without ever touching the message, spec, or company
// content flowing through it.
// ---------------------------------------------------------------------------

export type ToolName = "company_lookup" | "web_search";

export interface Instrumentation {
  readonly perToolMs: number[];
  readonly toolCounts: Record<string, number>;
}

export function newInstrumentation(): Instrumentation {
  return { perToolMs: [], toolCounts: {} };
}

export function recordTool(
  instrumentation: Instrumentation,
  name: ToolName,
  ms: number,
): void {
  instrumentation.perToolMs.push(ms);
  instrumentation.toolCounts[name] =
    (instrumentation.toolCounts[name] ?? 0) + 1;
}

/** Times a lookup that reached the provider. A refusal by the ledger is not a
 * lookup and is not counted. */
export function instrumentedCompanyLookup(
  inner: SourcingCompanyLookupPort,
  instrumentation: Instrumentation,
  onLookup?: (outcome: SourcingCompanyLookupOutcome) => void,
): SourcingCompanyLookupPort {
  return Object.freeze({
    lookup: async (
      request: Parameters<SourcingCompanyLookupPort["lookup"]>[0],
      context: Parameters<SourcingCompanyLookupPort["lookup"]>[1],
    ) => {
      const before = Date.now();
      const outcome = await inner.lookup(request, context);
      if (outcome.outcome !== "failed" || outcome.dispatched) {
        recordTool(instrumentation, "company_lookup", Date.now() - before);
        onLookup?.(outcome);
      }
      return outcome;
    },
    provider: inner.provider,
  });
}

export const unreachable = async (): Promise<never> => {
  throw new Error("Unused sourcing canary operation.");
};

// ---------------------------------------------------------------------------
// The in-memory `SourcingChatTurnPort`. One instance per turn: a run never
// reuses a claim across turns.
// ---------------------------------------------------------------------------

/** What the thread carries into a turn beyond the claim: the pasted job
 * description and, once a persona is approved, its text and query plan. */
export type CanaryTurnThread = Readonly<{
  jobDescriptionText: string | null;
  promptText: string | null;
  queryPlan: Readonly<Record<string, unknown>> | null;
}>;

export const emptyCanaryTurnThread: CanaryTurnThread = Object.freeze({
  jobDescriptionText: null,
  promptText: null,
  queryPlan: null,
});

export function createCanaryChatTurnPort(
  claim: SourcingChatTurnClaim,
  jobId: string,
  thread: CanaryTurnThread = emptyCanaryTurnThread,
): SourcingChatTurnPort &
  SourcingChatTurnEnvelopeStore &
  SourcingChatExaAdmission & {
    readonly admissions: () => number;
    readonly completion: () => SourcingChatTurnEnvelopeCompletion | undefined;
    readonly failure: () => SourcingCanaryFailureDetail | undefined;
    /** Micro-dollars the turn reported through `recordSourcingChatTurnSpend`. */
    readonly recordedSpendMicroUsd: () => number;
  } {
  let completion: SourcingChatTurnEnvelopeCompletion | undefined;
  let failure: SourcingCanaryFailureDetail | undefined;
  let admissions = 0;
  let recordedSpendMicroUsd = 0;
  const claimOutcome = (requestedJobId: string) =>
    requestedJobId === jobId
      ? Object.freeze({ claim, outcome: "claimed" as const })
      : Object.freeze({ outcome: "not_found" as const });
  const completed = (command: CompleteSourcingChatTurnCommand) => {
    return Object.freeze({
      outcome: "completed" as const,
      resultVersionId: command.spec === null ? null : randomUUID(),
      strategyId: null,
      turnId: claim.turnId,
      versionNumber: command.spec === null ? null : 1,
    });
  };
  return {
    // The shared Exa gate paces a deployed worker; a one-shot local turn has
    // no other caller to wait on, and its dollars are held by the ledger.
    admissions: () => admissions,
    admitExaCompanyLookup: async () => {
      admissions += 1;
      return Object.freeze({
        admissionId: randomUUID(),
        outcome: "admitted" as const,
      });
    },
    admitSourcingChatLookup: async () =>
      Object.freeze({ outcome: "admitted" as const }),
    claimSourcingChatTurn: async (requestedJobId: string) =>
      claimOutcome(requestedJobId),
    claimSourcingChatTurnV2: async (requestedJobId: string) => {
      const outcome = claimOutcome(requestedJobId);
      return Object.freeze({
        claim: outcome,
        thread:
          outcome.outcome === "claimed"
            ? (Object.freeze({
                jobDescriptionText: thread.jobDescriptionText,
                locked: false,
                newestRunSource: null,
                promptText: thread.promptText,
                queryPlan: thread.queryPlan,
              }) satisfies SourcingChatTurnThreadContext)
            : null,
      });
    },
    completeSourcingChatTurn: async (command) => completed(command),
    completeSourcingChatTurnEnvelope: async (command) => {
      completion = command;
      return completed(command);
    },
    completion: () => completion,
    deadLetterSourcingChatTurn: unreachable,
    failSourcingChatTurn: async (command) => {
      // Only the closed, content-free detail is kept: never `command.output`,
      // the model's rejected envelope, and never the offending company ids.
      failure = sanitizeSourcingCanaryFailureDetail({
        errorCode: command.errorCode,
        failureIssues: command.errorDetail?.issues ?? [],
        failureReason: command.errorDetail?.reason ?? null,
        ungroundedCompanyIdCount:
          command.errorDetail?.companyIds?.length ?? null,
      });
      return Object.freeze({ outcome: "failed" as const });
    },
    failure: () => failure,
    recordExaCompanyLookupCooldown: async () => undefined,
    recordSourcingChatTurnProgress: async () =>
      Object.freeze({ outcome: "recorded" as const }),
    recordSourcingChatTurnSpend: async (command) => {
      recordedSpendMicroUsd += command.costMicroUsd;
      return Object.freeze({ outcome: "recorded" as const });
    },
    recordedSpendMicroUsd: () => recordedSpendMicroUsd,
    recordSourcingSystemTurn: unreachable,
    requestSourcingChatTurn: unreachable,
    stopSourcingChatTurn: unreachable,
  };
}

/** A `web_search` round is invisible to the company lookup port; the only
 * durable signal a canary can read back is the completed turn's own persisted
 * `webSources`. */
export function toolCountsWithWebSearch(
  instrumentation: Instrumentation,
  webSourceCount: number,
): Readonly<Record<string, number>> {
  return Object.freeze({
    ...instrumentation.toolCounts,
    ...(webSourceCount > 0 ? { web_search: 1 } : {}),
  });
}

export function safeErrorCategory(code: string): string {
  if (/credit|quota/u.test(code)) return "credits";
  if (/rate/u.test(code)) return "rate_limit";
  if (/timeout/u.test(code)) return "timeout";
  if (/refus/u.test(code)) return "refusal";
  if (/invalid/u.test(code)) return "invalid_output";
  if (/config|credential/u.test(code)) return "configuration";
  return "provider_failure";
}

export interface TurnExecution extends SourcingCanaryFailureDetail {
  /** The last turn's completed command, or undefined when it never
   * completed. */
  readonly completion: SourcingChatTurnEnvelopeCompletion | undefined;
  readonly errorCategory: string | null;
  /** Micro-dollars the ledger charged for this turn's lookups. */
  readonly exaCostMicroUsd: number;
  /** Lookups the ledger refused during this turn: the session's cap was hit. */
  readonly exaRefusalCount: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly perRoundModelMs: readonly number[];
  readonly perToolMs: readonly number[];
  /** Whether the chat adapter spent its one bounded repair round on the
   * turn's final answer. A flag only. */
  readonly repairRoundUsed: boolean;
  readonly toolCallCount: number;
  readonly toolCounts: Readonly<Record<string, number>>;
  /** False when a turn ended without a usage figure to report. */
  readonly usageReported: boolean;
}

/** The token usage of every model response that crossed the wire, summed. A
 * turn the application rejected has no completion to read usage from, yet its
 * requests were billed, so the canary's cost is read from what was actually
 * returned. */
function wireUsageTotals(
  exchanges: readonly SourcingChatWireExchange[],
): Readonly<{
  inputTokens: number;
  outputTokens: number;
  responses: number;
}> {
  let inputTokens = 0;
  let outputTokens = 0;
  let responses = 0;
  for (const exchange of exchanges) {
    const usage = (exchange.response as { usage?: unknown } | null)?.usage;
    if (typeof usage !== "object" || usage === null) continue;
    const { input_tokens: input, output_tokens: output } = usage as {
      input_tokens?: unknown;
      output_tokens?: unknown;
    };
    if (
      typeof input !== "number" ||
      typeof output !== "number" ||
      !Number.isSafeInteger(input) ||
      !Number.isSafeInteger(output) ||
      input < 0 ||
      output < 0
    ) {
      continue;
    }
    inputTokens += input;
    outputTokens += output;
    responses += 1;
  }
  return Object.freeze({ inputTokens, outputTokens, responses });
}

/**
 * One real sourcing chat turn on the search-provider envelope (claim schema
 * version 6): the Exa company lookup is the only tool port offered, behind the
 * session's dollar ledger; the Crust-era ports are the unavailable sentinels.
 * With no Exa key the lookup port is the unavailable one, the turn is offered
 * no tool, and nothing is called.
 */
export async function runInstrumentedTurn(options: {
  readonly claim: SourcingChatTurnClaim;
  readonly exaApiKey: string;
  readonly ledger: ExaSpendLedger;
  readonly openAiApiKey: string;
  readonly providers: SourcingTurnProviders;
  readonly taps?: SourcingTurnTaps;
  readonly thread?: CanaryTurnThread;
}): Promise<TurnExecution> {
  const { claim, ledger, providers } = options;
  const jobId = claim.jobId;
  const port = createCanaryChatTurnPort(claim, jobId, options.thread);
  const instrumentation = newInstrumentation();
  let exaCostMicroUsd = 0;
  const refusalsBefore = ledger.refusals();
  const rawPorts = await providers.exaPorts(options.exaApiKey);
  const companyLookup =
    rawPorts.companyLookup === unavailableSourcingCompanyLookup
      ? unavailableSourcingCompanyLookup
      : instrumentedCompanyLookup(
          ledgerGatedCompanyLookup(
            rawPorts.companyLookup,
            ledger,
            (charged) => {
              exaCostMicroUsd += charged;
            },
          ),
          instrumentation,
          options.taps?.onLookup,
        );
  const tools = Object.freeze({
    companyFacts: null,
    companyLookup,
    explore: unavailableSourcingExploreValues,
    findCompanies: unavailableSourcingFindCompanies,
    preview: unavailableSourcingPeoplePreview,
    resolve: unavailableSourcingResolve,
  });

  const perRoundModelMs: number[] = [];
  const exchanges: SourcingChatWireExchange[] = [];
  const agent = await providers.chatAgent(
    options.openAiApiKey,
    (ms) => perRoundModelMs.push(ms),
    (exchange) => {
      exchanges.push(exchange);
      options.taps?.onWire?.(exchange);
    },
  );

  const clock = { now: () => new Date() };
  let result;
  try {
    result = await runSourcingChatTurn(port, agent, tools, jobId, clock);
  } catch {
    result = undefined;
  }

  const completion = port.completion();
  const failure = port.failure();
  const succeeded =
    result?.outcome === "completed" || result?.outcome === "unchanged";
  // The failure command is the fullest record; the run result's own closed
  // code and reason cover a failure that never reached the port.
  const failureDetail = succeeded
    ? noSourcingCanaryFailureDetail
    : sanitizeSourcingCanaryFailureDetail({
        errorCode: failure?.errorCode ?? result?.errorCode ?? null,
        failureIssues: failure?.failureIssues ?? [],
        failureReason: failure?.failureReason ?? result?.failureReason ?? null,
        ungroundedCompanyIdCount: failure?.ungroundedCompanyIdCount ?? null,
      });
  const errorCategory = succeeded
    ? null
    : safeErrorCategory(failureDetail.errorCode ?? "provider_failure");

  // A completed turn's own usage is authoritative (the adapter summed it
  // across rounds); a turn that never completed was still billed for the
  // responses that came back, which only the wire records.
  const wire = wireUsageTotals(exchanges);
  const wireOnly = completion === undefined && wire.responses > 0;

  return Object.freeze({
    ...failureDetail,
    completion,
    errorCategory,
    exaCostMicroUsd,
    exaRefusalCount: ledger.refusals() - refusalsBefore,
    inputTokens: completion?.inputTokenCount ?? wire.inputTokens,
    outputTokens: completion?.outputTokenCount ?? wire.outputTokens,
    perRoundModelMs: Object.freeze(perRoundModelMs),
    perToolMs: Object.freeze(instrumentation.perToolMs),
    repairRoundUsed: result?.repairRoundUsed ?? false,
    toolCallCount: result?.toolCallCount ?? 0,
    toolCounts: toolCountsWithWebSearch(
      instrumentation,
      completion?.webSources.length ?? 0,
    ),
    usageReported: completion !== undefined || wireOnly,
  });
}

/** Two consecutive turns of one case, reported as one: spend and usage add,
 * the first error wins, and the completion is the later turn's. */
export function mergeExecutions(
  first: TurnExecution,
  second: TurnExecution,
): TurnExecution {
  const toolCounts: Record<string, number> = { ...first.toolCounts };
  for (const [name, count] of Object.entries(second.toolCounts)) {
    toolCounts[name] = (toolCounts[name] ?? 0) + count;
  }
  const failed = first.errorCategory !== null ? first : second;
  return Object.freeze({
    completion: second.completion,
    errorCategory: first.errorCategory ?? second.errorCategory,
    errorCode: failed.errorCode,
    exaCostMicroUsd: first.exaCostMicroUsd + second.exaCostMicroUsd,
    exaRefusalCount: first.exaRefusalCount + second.exaRefusalCount,
    failureIssues: failed.failureIssues,
    failureReason: failed.failureReason,
    ungroundedCompanyIdCount: failed.ungroundedCompanyIdCount,
    inputTokens: first.inputTokens + second.inputTokens,
    outputTokens: first.outputTokens + second.outputTokens,
    perRoundModelMs: Object.freeze([
      ...first.perRoundModelMs,
      ...second.perRoundModelMs,
    ]),
    perToolMs: Object.freeze([...first.perToolMs, ...second.perToolMs]),
    repairRoundUsed: first.repairRoundUsed || second.repairRoundUsed,
    toolCallCount: first.toolCallCount + second.toolCallCount,
    toolCounts: Object.freeze(toolCounts),
    usageReported: first.usageReported && second.usageReported,
  });
}
