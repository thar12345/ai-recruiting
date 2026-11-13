import type { SourcingChatTurnEnvelopeCompletion } from "@provena/application";

import { defaultExaSessionCapMicroUsd } from "./exa-spend-ledger.js";
import { estimateModelUsageUsd } from "@provena/domain";

import type {
  SourcingCanaryFailureIssue,
  SourcingEvalModel,
} from "./sourcing-canary-core.js";
import { percentile } from "./statistics.js";

/**
 * S7 (PRO-306), retargeted to the search-provider chat by PRO-490. The pure
 * rules shared by the eval recorder and the model comparison: what a case
 * expects, whether a run met it, what a run costs and how it is summarised. No
 * I/O and no provider: everything a paid run decides after the fact is decided
 * here, so it can be tested without one.
 */

/**
 * The four kinds a search-provider turn completes as (`answer`, `clarify`,
 * `proposal`, `acknowledge`), and `refused` for a case whose output the
 * application must reject.
 */
export type EvalKind =
  "acknowledge" | "answer" | "clarify" | "proposal" | "refused";

export type EvalToolName = "company_lookup" | "web_search";

/**
 * The data-only expectation a fixture case carries.
 *
 * `kind` is one acceptable outcome or a set of them, and a turn meets it by
 * ending as any member. It is written from what the case's request states or
 * implies, never from what a recorded model happened to do (a fixture that
 * teaches to the recording measures nothing). `tools` lists only the tools the
 * request cannot be answered without; using more is never a failure.
 *
 * Question count and proposal presence are not fields of the expectation: they
 * follow from the kind. A `clarify` turn is a bundle of one to three questions,
 * and a `proposal` turn carries a persona with a query plan. A recording is
 * scored on both, so a turn that completed as the right kind without its shape
 * does not pass.
 *
 * `refused` stands alone: it is a case whose output the application must
 * reject.
 */
export interface EvalExpect {
  readonly kind: EvalKind | readonly EvalKind[];
  readonly tools: readonly EvalToolName[];
}

/** The outcomes an expectation accepts, as a list. */
export function acceptedKinds(expected: EvalExpect): readonly EvalKind[] {
  return typeof expected.kind === "string" ? [expected.kind] : expected.kind;
}

/** An expectation's accepted kinds for a table or a log line. */
export function describeAcceptedKinds(expected: EvalExpect): string {
  return acceptedKinds(expected).join(" | ");
}

/** What a turn actually ended as. `failed` is a turn that did not complete
 * through `runSourcingChatTurn`: a provider failure or a refused answer. */
export type EvalObservedKind =
  "acknowledge" | "answer" | "clarify" | "failed" | "proposal";

/** A turn names its own kind; nothing else about it says what it was. */
export function observedKindOf(
  completion:
    Pick<SourcingChatTurnEnvelopeCompletion, "turnIntent"> | undefined,
  errorCategory: string | null,
): EvalObservedKind {
  if (errorCategory !== null || completion === undefined) return "failed";
  return completion.turnIntent ?? "failed";
}

/**
 * Whether an observed kind satisfies an expected one, or any of a set of them.
 * `refused` is met only by a turn that failed its own validation.
 */
export function kindMatches(
  expected: EvalKind | readonly EvalKind[],
  observed: EvalObservedKind,
): boolean {
  if (typeof expected !== "string") {
    return expected.some((kind) => kindMatches(kind, observed));
  }
  return expected === "refused" ? observed === "failed" : observed === expected;
}

/** Every expected tool was used; using more is never a failure. */
export function toolsMet(
  expected: readonly EvalToolName[],
  used: readonly string[],
): boolean {
  return expected.every((tool) => used.includes(tool));
}

/** A clarify turn asks one to three questions. */
export const evalClarifyQuestionCount = Object.freeze({ max: 3, min: 1 });

export interface EvalCaseObservation {
  readonly errorCategory: string | null;
  readonly expect: EvalExpect;
  readonly observedKind: EvalObservedKind;
  /** Whether the turn proposed a persona with a query plan; null when it did
   * not complete. */
  readonly proposalPresent: boolean | null;
  /** How many questions the turn asked; null when it asked none. */
  readonly questionCount: number | null;
  readonly toolsUsed: readonly string[];
}

export interface EvalCaseScore {
  readonly kindMet: boolean;
  /** Completed through `runSourcingChatTurn` and met its own expectation,
   * including the shape its kind implies. */
  readonly passed: boolean;
  /** A proposal turn carried a proposal; any other kind carries no demand. */
  readonly proposalMet: boolean;
  /** A clarify turn asked one to three questions; any other kind carries no
   * demand. */
  readonly questionCountMet: boolean;
  readonly toolsMet: boolean;
}

export function scoreEvalCase(observation: EvalCaseObservation): EvalCaseScore {
  const kindMet = kindMatches(
    observation.expect.kind,
    observation.observedKind,
  );
  const expectsRefusal = acceptedKinds(observation.expect).includes("refused");
  const toolsAreMet = toolsMet(observation.expect.tools, observation.toolsUsed);
  const questionCountMet =
    observation.observedKind !== "clarify" ||
    (observation.questionCount !== null &&
      observation.questionCount >= evalClarifyQuestionCount.min &&
      observation.questionCount <= evalClarifyQuestionCount.max);
  const proposalMet =
    observation.observedKind !== "proposal" ||
    observation.proposalPresent === true;
  return Object.freeze({
    kindMet,
    passed:
      (expectsRefusal || observation.errorCategory === null) &&
      kindMet &&
      toolsAreMet &&
      questionCountMet &&
      proposalMet,
    proposalMet,
    questionCountMet,
    toolsMet: toolsAreMet,
  });
}

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

/** The caps a recording or comparison run is approved under: one Exa dollar
 * ledger for the session (D10: five dollars, changed only by an explicit
 * `--exa-cap-usd`), and a USD cap per model sized from the dated prices at the
 * adapter's own per-turn maxima. They are enforced differently. The ledger
 * refuses a lookup it cannot cover and records it as `exa_budget_exhausted`,
 * which stops the run at that case; the USD cap stops the run before a turn
 * that could pass it. */
export const evalRunExaUsdCap = defaultExaSessionCapMicroUsd / 1_000_000;

export const evalRunUsdCaps: Readonly<Record<SourcingEvalModel, number>> =
  Object.freeze({
    "gpt-6-astra": 90,
    "gpt-6-luna": 2,
    "gpt-6-sol": 20,
  });

/** At most five requests a turn (four tool rounds and a forced final), each
 * bounded at 20,000 input and 6,000 output tokens, plus two hosted searches:
 * the same per-turn maxima the canary reserves for. */
const turnMaximumRequests = 5;
const turnInputTokenBound = 20_000;
const turnOutputTokenBound = 6_000;
const turnMaximumWebSearches = 2;

/** The most one turn can cost at `model`'s dated price, or null when the
 * model has none -- a run on an unpriced model has no bound to abort at, so it
 * is refused up front. */
export function evalTurnWorstCaseUsd(model: string): number | null {
  return estimateModelUsageUsd("openai", model, {
    inputTokens: turnMaximumRequests * turnInputTokenBound,
    outputTokens: turnMaximumRequests * turnOutputTokenBound,
    webSearchCalls: turnMaximumWebSearches,
  });
}

export function evalUsdCapFor(model: string): number | null {
  return Object.hasOwn(evalRunUsdCaps, model)
    ? evalRunUsdCaps[model as SourcingEvalModel]
    : null;
}

export interface EvalRunBudget {
  /** True when one more turn's worst case still fits under the USD cap. */
  readonly canStartAnotherTurn: () => boolean;
  /** Adds a finished turn's measured cost; an unmeasurable turn is charged
   * its worst case, never zero. */
  readonly recordTurn: (usd: number | null) => void;
  readonly spentUsd: () => number;
}

export function createEvalRunBudget(
  model: string,
  capUsd: number,
): EvalRunBudget | null {
  const worstCase = evalTurnWorstCaseUsd(model);
  if (worstCase === null) return null;
  let spent = 0;
  return Object.freeze({
    canStartAnotherTurn: () => spent + worstCase <= capUsd,
    recordTurn: (usd: number | null) => {
      spent += usd ?? worstCase;
    },
    spentUsd: () => spent,
  });
}

/** What one turn cost in USD, from its reported usage; null when the usage was
 * never reported or the model has no dated price. */
export function evalTurnUsd(
  model: string,
  usage: Readonly<{
    inputTokens: number;
    outputTokens: number;
    reported: boolean;
  }>,
  webSearches: number,
): number | null {
  if (!usage.reported) return null;
  return estimateModelUsageUsd("openai", model, {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    webSearchCalls: webSearches,
  });
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

export { percentile };

export interface EvalRunCaseResult {
  readonly caseId: string;
  readonly durationMs: number;
  /** Micro-dollars of Exa spend the turn caused, as the session ledger
   * charged it. */
  readonly exaCostMicroUsd: number;
  /** The turn's closed failure code (`provider_unavailable`,
   * `sourcing_chat_output_invalid`, ...); null when it completed. Absent from
   * run files written before PRO-321. */
  readonly errorCode?: string | null;
  /** The application's closed, content-free failure detail, sanitized by the
   * canary's `sanitizeSourcingCanaryFailureDetail`: present only on a failed
   * turn and never written to the fixture. At most ten issues, each a schema
   * `path` and `code`; the ungrounded company ids are only counted. */
  readonly failureIssues?: readonly SourcingCanaryFailureIssue[];
  readonly failureReason?: string | null;
  readonly ungroundedCompanyIdCount?: number | null;
  /** Present on a failed turn, and on a completed turn in which a hosted search
   * did not complete: each hosted search item as
   * `<exchange>:<action type>:<status>`. Never written to the fixture. */
  readonly webSearchCallStatuses?: readonly string[];
  readonly errorCategory: string | null;
  readonly expect: EvalExpect;
  readonly observedKind: EvalObservedKind;
  readonly proposalPresent: boolean | null;
  readonly questionCount: number | null;
  readonly toolsUsed: readonly string[];
  readonly usage: Readonly<{
    inputTokens: number;
    outputTokens: number;
    reported: boolean;
    webSearches: number;
  }>;
}

export interface EvalRunSummary {
  readonly cases: number;
  readonly costPerTurnUsd: number | null;
  readonly exaUsdPerTurn: number;
  readonly failuresByCategory: Readonly<Record<string, number>>;
  readonly kindMisses: number;
  readonly latencyP50Ms: number | null;
  readonly latencyP95Ms: number | null;
  readonly passRate: number | null;
  readonly passed: number;
  /** Proposal turns that carried no proposal. */
  readonly proposalMisses: number;
  /** Clarify turns that asked fewer than one or more than three questions. */
  readonly questionCountMisses: number;
  readonly toolMisses: number;
  readonly totalUsd: number | null;
  /** Turns whose cost could not be priced (unreported usage, or a model with
   * no dated price); the totals above leave them out rather than guess. */
  readonly unpricedTurns: number;
}

/** Summarises one run's turns at `model`'s dated price. Pass rate is over
 * every scored turn; cost is over the turns that could be priced. */
export function summarizeEvalRun(
  model: string,
  results: readonly EvalRunCaseResult[],
): EvalRunSummary {
  const scores = results.map((result) => scoreEvalCase(result));
  const passed = scores.filter((score) => score.passed).length;
  const costs = results.map((result) =>
    evalTurnUsd(model, result.usage, result.usage.webSearches),
  );
  const priced = costs.filter((cost): cost is number => cost !== null);
  const failures: Record<string, number> = {};
  for (const result of results) {
    if (result.errorCategory === null) continue;
    failures[result.errorCategory] = (failures[result.errorCategory] ?? 0) + 1;
  }
  const durations = results.map((result) => result.durationMs);
  const totalExaMicroUsd = results.reduce(
    (sum, result) => sum + result.exaCostMicroUsd,
    0,
  );
  return Object.freeze({
    cases: results.length,
    costPerTurnUsd:
      priced.length === 0
        ? null
        : priced.reduce((sum, cost) => sum + cost, 0) / priced.length,
    exaUsdPerTurn:
      results.length === 0 ? 0 : totalExaMicroUsd / 1_000_000 / results.length,
    failuresByCategory: Object.freeze(failures),
    kindMisses: scores.filter((score) => !score.kindMet).length,
    latencyP50Ms: percentile(durations, 0.5),
    latencyP95Ms: percentile(durations, 0.95),
    passRate: results.length === 0 ? null : passed / results.length,
    passed,
    proposalMisses: scores.filter((score) => !score.proposalMet).length,
    questionCountMisses: scores.filter((score) => !score.questionCountMet)
      .length,
    toolMisses: scores.filter((score) => !score.toolsMet).length,
    totalUsd:
      priced.length === 0 ? null : priced.reduce((sum, cost) => sum + cost, 0),
    unpricedTurns: costs.length - priced.length,
  });
}
