import { randomUUID } from "node:crypto";

import {
  runSourcingChatTurn,
  unavailableSourcingCompanyLookup,
  type CompleteSourcingChatTurnCommand,
  type SourcingChatAgentPort,
  type SourcingChatExaAdmission,
  type SourcingChatTurnClaim,
  type SourcingChatTurnEnvelopeStore,
  type SourcingChatTurnPort,
  type SourcingExploreValuesPort,
  type SourcingFindCompaniesPort,
  type SourcingPeoplePreviewPort,
  type SourcingResolvePort,
} from "@provena/application";
import { sourcingChatEstimateSampleSize } from "@provena/contracts";

import {
  noSourcingCanaryFailureDetail,
  sanitizeSourcingCanaryFailureDetail,
  sourcingCanaryEstimateSampleWorstCaseCredits,
  sourcingCanaryFindCompaniesWorstCaseCredits,
  sourcingCanaryPreviewPeopleWorstCaseCredits,
  type SourcingCanaryCreditLedger,
  type SourcingCanaryFailureDetail,
} from "./sourcing-canary-core.js";
import type { LocalCompanyFacts } from "./sourcing-local-company-facts.js";
import type { LocalSourcingChatTools } from "./sourcing-local-tools.js";

/**
 * S7 (PRO-306). The one instrumented sourcing chat turn the canary and the
 * eval recorder both run: the real OpenAI adapter and Crust tool ports driven
 * through `runSourcingChatTurn` against an in-memory turn port, so nothing is
 * written to PostgreSQL. Every provider is reached through
 * `SourcingTurnProviders`, whose real implementation defers each
 * `@provena/integrations/*` import (they begin with `import "server-only"`)
 * and whose fakes let the callers' own logic be tested with no provider call.
 *
 * Extracted from the canary so a recorded fixture and a canary run cannot
 * drift apart on what a turn is: the same tool set, the same credit ledger,
 * the same error categories.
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
  readonly chatTools: (apiKey: string) => Promise<LocalSourcingChatTools>;
}

/** Observers a caller may attach to a turn. All optional and read-only. */
export interface SourcingTurnTaps {
  readonly onPreview?: (
    request: Parameters<SourcingPeoplePreviewPort["previewPeople"]>[0],
    outcome: Awaited<ReturnType<SourcingPeoplePreviewPort["previewPeople"]>>,
    isEstimate: boolean,
  ) => void;
  readonly onWire?: (exchange: SourcingChatWireExchange) => void;
}

// ---------------------------------------------------------------------------
// Instrumentation: wraps the real ports so the evidence can carry per-tool
// timing and counts without ever touching the message, spec, or profile
// content flowing through them.
// ---------------------------------------------------------------------------

export type ToolName =
  | "estimate_checklist"
  | "explore_values"
  | "find_companies"
  | "preview_people"
  | "resolve";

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

export function instrumentedResolve(
  inner: SourcingResolvePort,
  instrumentation: Instrumentation,
): SourcingResolvePort {
  return Object.freeze({
    resolveCompanies: async (
      names: Parameters<SourcingResolvePort["resolveCompanies"]>[0],
      context: Parameters<SourcingResolvePort["resolveCompanies"]>[1],
    ) => {
      const before = Date.now();
      const outcome = await inner.resolveCompanies(names, context);
      recordTool(instrumentation, "resolve", Date.now() - before);
      return outcome;
    },
    suggestValues: async (
      kind: Parameters<SourcingResolvePort["suggestValues"]>[0],
      query: Parameters<SourcingResolvePort["suggestValues"]>[1],
      context: Parameters<SourcingResolvePort["suggestValues"]>[2],
    ) => {
      const before = Date.now();
      const outcome = await inner.suggestValues(kind, query, context);
      recordTool(instrumentation, "resolve", Date.now() - before);
      return outcome;
    },
  });
}

export function instrumentedExplore(
  inner: SourcingExploreValuesPort,
  instrumentation: Instrumentation,
): SourcingExploreValuesPort {
  return Object.freeze({
    exploreValues: async (
      request: Parameters<SourcingExploreValuesPort["exploreValues"]>[0],
      context: Parameters<SourcingExploreValuesPort["exploreValues"]>[1],
    ) => {
      const before = Date.now();
      const outcome = await inner.exploreValues(request, context);
      recordTool(instrumentation, "explore_values", Date.now() - before);
      return outcome;
    },
  });
}

/**
 * Gates the paid dispatch immediately in front of the real Crust call: both
 * `preview_people` and `find_companies` admit through the product's shared
 * "search" endpoint, which carries no sub-tool identity of its own, so a
 * credit-aware admission check at that seam could only ever reserve the
 * costlier of the two for every call. Gating at the port instead lets each
 * tool's own documented worst case apply, keeping the reservation this
 * canary actually enforces equal to `sourcingCanaryReservation`'s own
 * arithmetic. The product's real rate gate is untouched by this; this ledger
 * is this canary's own additional, conservative safety net.
 */
export function creditGatedPreview(
  inner: SourcingPeoplePreviewPort,
  ledger: SourcingCanaryCreditLedger,
  instrumentation: Instrumentation,
  onCreditsMilli: (creditsMilli: number) => void,
  onOutcome?: (
    request: Parameters<SourcingPeoplePreviewPort["previewPeople"]>[0],
    outcome: Awaited<ReturnType<SourcingPeoplePreviewPort["previewPeople"]>>,
    isEstimate: boolean,
  ) => void,
): SourcingPeoplePreviewPort {
  return Object.freeze({
    provider: inner.provider,
    previewPeople: async (
      request: Parameters<SourcingPeoplePreviewPort["previewPeople"]>[0],
      context: Parameters<SourcingPeoplePreviewPort["previewPeople"]>[1],
    ) => {
      // `estimate_checklist` samples through this same port with its own
      // fixed 100-person page, which `preview_people` (at most ten) never
      // asks for: the request size is the one durable signal that tells the
      // two apart, and each gets its own documented worst case.
      const isEstimate = request.limit >= sourcingChatEstimateSampleSize;
      const worstCaseCredits = isEstimate
        ? sourcingCanaryEstimateSampleWorstCaseCredits
        : sourcingCanaryPreviewPeopleWorstCaseCredits;
      if (!ledger.reserveSearchCall(worstCaseCredits)) {
        return Object.freeze({
          creditsUsedMilli: null,
          dispatched: false as const,
          errorCode: "provider_rate_limited" as const,
          outcome: "failed" as const,
        });
      }
      const before = Date.now();
      const outcome = await inner.previewPeople(request, context);
      recordTool(
        instrumentation,
        isEstimate ? "estimate_checklist" : "preview_people",
        Date.now() - before,
      );
      if (outcome.dispatched && outcome.creditsUsedMilli !== null) {
        onCreditsMilli(outcome.creditsUsedMilli);
      }
      onOutcome?.(request, outcome, isEstimate);
      return outcome;
    },
  });
}

export function creditGatedFindCompanies(
  inner: SourcingFindCompaniesPort,
  ledger: SourcingCanaryCreditLedger,
  instrumentation: Instrumentation,
  onCreditsMilli: (creditsMilli: number) => void,
): SourcingFindCompaniesPort {
  return Object.freeze({
    provider: inner.provider,
    findCompanies: async (
      request: Parameters<SourcingFindCompaniesPort["findCompanies"]>[0],
      context: Parameters<SourcingFindCompaniesPort["findCompanies"]>[1],
    ) => {
      if (
        !ledger.reserveSearchCall(sourcingCanaryFindCompaniesWorstCaseCredits)
      ) {
        return Object.freeze({
          creditsUsedMilli: null,
          dispatched: false as const,
          errorCode: "provider_rate_limited" as const,
          outcome: "failed" as const,
        });
      }
      const before = Date.now();
      const outcome = await inner.findCompanies(request, context);
      recordTool(instrumentation, "find_companies", Date.now() - before);
      if (outcome.dispatched && outcome.creditsUsedMilli !== null) {
        onCreditsMilli(outcome.creditsUsedMilli);
      }
      return outcome;
    },
  });
}

export const unreachable = async (): Promise<never> => {
  throw new Error("Unused sourcing canary operation.");
};

// ---------------------------------------------------------------------------
// The in-memory `SourcingChatTurnPort`. One instance per turn: a run never
// reuses a claim across turns.
// ---------------------------------------------------------------------------

export function createCanaryChatTurnPort(
  claim: SourcingChatTurnClaim,
  jobId: string,
): SourcingChatTurnPort &
  SourcingChatTurnEnvelopeStore &
  SourcingChatExaAdmission & {
    readonly completion: () => CompleteSourcingChatTurnCommand | undefined;
    readonly failure: () => SourcingCanaryFailureDetail | undefined;
  } {
  let completion: CompleteSourcingChatTurnCommand | undefined;
  let failure: SourcingCanaryFailureDetail | undefined;
  const claimOutcome = (requestedJobId: string) =>
    requestedJobId === jobId
      ? Object.freeze({ claim, outcome: "claimed" as const })
      : Object.freeze({ outcome: "not_found" as const });
  const completed = (command: CompleteSourcingChatTurnCommand) => {
    completion = command;
    return Object.freeze({
      outcome: "completed" as const,
      resultVersionId: command.spec === null ? null : randomUUID(),
      strategyId: null,
      turnId: claim.turnId,
      versionNumber: command.spec === null ? null : 1,
    });
  };
  return {
    // The Crust-era canaries run the previous envelope, so no lookup is
    // admitted and the thread carries nothing the previous branch reads.
    admitExaCompanyLookup: async () =>
      Object.freeze({ outcome: "unavailable" as const }),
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
            ? Object.freeze({
                jobDescriptionText: null,
                locked: false,
                newestRunSource: null,
                promptText: null,
                queryPlan: null,
              })
            : null,
      });
    },
    completeSourcingChatTurn: async (command) => completed(command),
    completeSourcingChatTurnEnvelope: async (command) => completed(command),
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
    recordSourcingChatTurnSpend: async () =>
      Object.freeze({ outcome: "recorded" as const }),
    recordSourcingSystemTurn: unreachable,
    requestSourcingChatTurn: unreachable,
    stopSourcingChatTurn: unreachable,
  };
}

/** F12 (PRO-262). A `web_search` round is invisible to any of the four
 * function-tool ports; the only durable signal a canary can read back is the
 * completed turn's own persisted `webSources`. */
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
  readonly completion: CompleteSourcingChatTurnCommand | undefined;
  readonly crustCreditsUsedMilli: number;
  readonly errorCategory: string | null;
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
 * One real sourcing chat turn. `companyFacts` is offered only to the
 * checklist cases, which is what switches `estimate_checklist` on; a caller
 * that passes null keeps the F4-F13 tool set exactly as it was reviewed.
 */
export async function runInstrumentedTurn(options: {
  readonly claim: SourcingChatTurnClaim;
  readonly companyFacts: LocalCompanyFacts | null;
  readonly crustApiKey: string;
  readonly ledger: SourcingCanaryCreditLedger;
  readonly openAiApiKey: string;
  readonly providers: SourcingTurnProviders;
  readonly taps?: SourcingTurnTaps;
}): Promise<TurnExecution> {
  const { claim, companyFacts, ledger, providers } = options;
  const jobId = claim.jobId;
  const port = createCanaryChatTurnPort(claim, jobId);
  const instrumentation = newInstrumentation();
  let crustCreditsUsedMilli = 0;
  // The estimate's company-facts spend reaches Crust through the company
  // provider, not a tool port, so this turn's share is the bundle's own
  // reported spend before and after (a chain's second turn shares the bundle).
  const companyCreditsBefore =
    companyFacts?.counters.reportedCreditsMilli() ?? 0;
  const rawTools = await providers.chatTools(options.crustApiKey);
  const tools = Object.freeze({
    // S4 (PRO-304): `estimate_checklist` is offered only with a company-facts
    // bundle, exactly as an unconfigured deployable leaves it off.
    companyFacts: companyFacts === null ? null : companyFacts.ports,
    companyLookup: unavailableSourcingCompanyLookup,
    explore: instrumentedExplore(rawTools.explore, instrumentation),
    findCompanies: creditGatedFindCompanies(
      rawTools.findCompanies,
      ledger,
      instrumentation,
      (milli) => (crustCreditsUsedMilli += milli),
    ),
    preview: creditGatedPreview(
      rawTools.preview,
      ledger,
      instrumentation,
      (milli) => (crustCreditsUsedMilli += milli),
      options.taps?.onPreview,
    ),
    resolve: instrumentedResolve(rawTools.resolve, instrumentation),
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

  crustCreditsUsedMilli +=
    (companyFacts?.counters.reportedCreditsMilli() ?? 0) - companyCreditsBefore;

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
    crustCreditsUsedMilli,
    errorCategory,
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
    crustCreditsUsedMilli:
      first.crustCreditsUsedMilli + second.crustCreditsUsedMilli,
    errorCategory: first.errorCategory ?? second.errorCategory,
    errorCode: failed.errorCode,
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
