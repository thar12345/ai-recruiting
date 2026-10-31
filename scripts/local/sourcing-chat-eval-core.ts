import type {
  CompleteSourcingChatTurnCommand,
  SourcingChatTurnIntent,
} from "@provena/application";
import { isSourcingChecklistSpec } from "@provena/contracts";

import type { SourcingCanaryFailureIssue } from "./sourcing-canary-core.js";
import { percentile } from "./statistics.js";
import {
  openAiModelPrice,
  openAiUsageUsd,
  type PricedOpenAiModel,
} from "./openai-model-prices.js";

/**
 * S7 (PRO-306). The pure rules shared by the eval recorder and the model
 * comparison: what a case expects, whether a run met it, what a run costs and
 * how it is summarised. No I/O and no provider: everything a paid run decides
 * after the fact is decided here, so it can be tested without one.
 */

/**
 * `checklist`, `legacy` and `questions` are the Crust-era envelope's outcomes;
 * `answer`, `clarify`, `proposal` and `acknowledge` are the search-provider
 * envelope's four kinds (PRO-484), and are met only by a turn that ended as
 * that kind.
 */
export type EvalKind =
  | "acknowledge"
  | "answer"
  | "checklist"
  | "clarify"
  | "legacy"
  | "proposal"
  | "questions"
  | "refused";

export type EvalToolName =
  | "company_lookup"
  | "estimate_checklist"
  | "explore_values"
  | "find_companies"
  | "preview_people"
  | "resolve"
  | "web_search";

/**
 * The data-only expectation a fixture case carries.
 *
 * `kind` is one acceptable outcome or a set of them, and a turn meets it by
 * ending as any member. It is written from what the case's request states or
 * implies, never from what a recorded model happened to do (a fixture that
 * teaches to the recording measures nothing):
 *
 * - a request that states or implies a recall-safe pool condition -- a title,
 *   a place, a seniority -- accepts a saved spec, so `checklist` (or `legacy`,
 *   which any saved spec meets) rather than `questions`;
 * - a request that gives no such condition, or is ambiguous in a way that
 *   changes who is found, also accepts `questions`, because asking is the
 *   answer the prompt asks for then;
 * - `tools` lists only the tools the request cannot be answered without: a
 *   named company needs `resolve`, a fact tied to a public event needs
 *   `web_search`. A tool the model may or may not reach for -- `find_companies`
 *   for "a kind of company", which a checklist states as a `company_class`
 *   definition -- is never required.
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
  | "acknowledge"
  | "answer"
  | "checklist"
  | "clarify"
  | "failed"
  | "legacy"
  | "proposal"
  | "questions";

export function observedKindOf(
  completion:
    | (CompleteSourcingChatTurnCommand &
        Readonly<{ turnIntent?: SourcingChatTurnIntent | null }>)
    | undefined,
  errorCategory: string | null,
): EvalObservedKind {
  if (errorCategory !== null || completion === undefined) return "failed";
  // A search-provider turn names its own kind; the spec says nothing about it.
  if (completion.turnIntent !== undefined && completion.turnIntent !== null) {
    return completion.turnIntent;
  }
  if (completion.spec === null) return "questions";
  return isSourcingChecklistSpec(completion.spec) ? "checklist" : "legacy";
}

/**
 * Whether an observed kind satisfies an expected one, or any of a set of them.
 * `legacy` is met by any saved spec, because a checklist answers a request
 * written before checklists existed just as well; `checklist` needs a
 * checklist; `questions` needs no saved spec; `refused` is met only by a turn
 * that failed its own validation.
 */
export function kindMatches(
  expected: EvalKind | readonly EvalKind[],
  observed: EvalObservedKind,
): boolean {
  if (typeof expected !== "string") {
    return expected.some((kind) => kindMatches(kind, observed));
  }
  switch (expected) {
    case "checklist":
      return observed === "checklist";
    case "legacy":
      return observed === "legacy" || observed === "checklist";
    case "questions":
      return observed === "questions";
    case "refused":
      return observed === "failed";
    case "acknowledge":
    case "answer":
    case "clarify":
    case "proposal":
      return observed === expected;
  }
}

/** Every expected tool was used; using more is never a failure. */
export function toolsMet(
  expected: readonly EvalToolName[],
  used: readonly string[],
): boolean {
  return expected.every((tool) => used.includes(tool));
}

export interface EvalCaseObservation {
  readonly errorCategory: string | null;
  readonly expect: EvalExpect;
  readonly observedKind: EvalObservedKind;
  readonly toolsUsed: readonly string[];
}

export interface EvalCaseScore {
  readonly kindMet: boolean;
  /** Completed through `runSourcingChatTurn` and met its own expectation. */
  readonly passed: boolean;
  readonly toolsMet: boolean;
}

export function scoreEvalCase(observation: EvalCaseObservation): EvalCaseScore {
  const kindMet = kindMatches(
    observation.expect.kind,
    observation.observedKind,
  );
  const expectsRefusal = acceptedKinds(observation.expect).includes("refused");
  const toolsAreMet = toolsMet(observation.expect.tools, observation.toolsUsed);
  return Object.freeze({
    kindMet,
    passed:
      (expectsRefusal || observation.errorCategory === null) &&
      kindMet &&
      toolsAreMet,
    toolsMet: toolsAreMet,
  });
}

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

/** The caps a recording or comparison run is approved under: one Crust credit
 * ledger for the run, and a USD cap per model sized from the dated prices at
 * the adapter's own per-turn maxima. They are enforced differently. The ledger
 * refuses a paid tool call it cannot cover and the turn goes on without it, so
 * running out of credits never stops a run; the USD cap stops the run before a
 * turn that could pass it. The Crust cap is 200 since PRO-321 (2026-10-04):
 * the fixture holds 51 live cases, and a recording on prompt v18 had spent
 * 111.8 credits by its thirty-third turn. It was 120 from PRO-314 and 40
 * before that. */
export const evalRunCrustCreditsCap = 200;

export const evalRunUsdCaps: Readonly<Record<PricedOpenAiModel, number>> =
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
  return openAiUsageUsd(
    model,
    turnMaximumRequests * turnInputTokenBound,
    turnMaximumRequests * turnOutputTokenBound,
    turnMaximumWebSearches,
  );
}

export function evalUsdCapFor(model: string): number | null {
  return openAiModelPrice(model) === null
    ? null
    : (evalRunUsdCaps[model as PricedOpenAiModel] ?? null);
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
  return openAiUsageUsd(
    model,
    usage.inputTokens,
    usage.outputTokens,
    webSearches,
  );
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

export { percentile };

export interface EvalRunCaseResult {
  readonly caseId: string;
  readonly crustCreditsMilli: number;
  readonly durationMs: number;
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
  readonly crustCreditsPerTurn: number;
  readonly failuresByCategory: Readonly<Record<string, number>>;
  readonly kindMisses: number;
  readonly latencyP50Ms: number | null;
  readonly latencyP95Ms: number | null;
  readonly passRate: number | null;
  readonly passed: number;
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
  const totalCredits = results.reduce(
    (sum, result) => sum + result.crustCreditsMilli,
    0,
  );
  return Object.freeze({
    cases: results.length,
    costPerTurnUsd:
      priced.length === 0
        ? null
        : priced.reduce((sum, cost) => sum + cost, 0) / priced.length,
    crustCreditsPerTurn:
      results.length === 0 ? 0 : totalCredits / 1000 / results.length,
    failuresByCategory: Object.freeze(failures),
    kindMisses: scores.filter((score) => !score.kindMet).length,
    latencyP50Ms: percentile(durations, 0.5),
    latencyP95Ms: percentile(durations, 0.95),
    passRate: results.length === 0 ? null : passed / results.length,
    passed,
    toolMisses: scores.filter((score) => !score.toolsMet).length,
    totalUsd:
      priced.length === 0 ? null : priced.reduce((sum, cost) => sum + cost, 0),
    unpricedTurns: costs.length - priced.length,
  });
}
