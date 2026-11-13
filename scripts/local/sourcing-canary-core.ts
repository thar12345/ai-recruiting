/**
 * F14 (PRO-264), extended by S7 (PRO-306) and retargeted to Exa by PRO-490.
 * The pure engine behind `pnpm local:sourcing:canary`: a sibling of
 * `ai-account-canary-core.ts`, not an extension of it. That core's report and
 * reservation shapes are A14/A15-specific (Role/Company Brain workflows, a
 * single USD budget); this module owns its own closed cohort, its own
 * two-budget reservation (OpenAI and Exa dollars) and its own report shape,
 * but copies that core's proven control flow: preview is a pure, provider-free
 * dry run; execute walks the cohort sequentially, records after every case,
 * and stops on the first failure rather than spending further budget once
 * something is already wrong.
 *
 * The cohort follows the chat-only Exa flow: a plain answer, a hosted web
 * search, a clarifying question bundle, the answered bundle's proposal and its
 * query plan, a scan of the plan's first variants, "Find more" from the next
 * variant, judgement of the survivors and a rescore -- for the NYC SDR request
 * -- and the SF engineers request through its own turn and scan. Those cases
 * depend on each other's state, so a case may name the earlier cases it
 * `dependsOn`.
 *
 * A turn that ends `sourcing_chat_output_invalid` is a finding about the
 * agent's output, not a budget or safety failure: it is recorded with the
 * application's own closed, content-free failure detail and the cohort
 * continues, skipping only the cases that depend on it. A call the Exa
 * session ledger refused (`exa_budget_exhausted`) is a budget failure: the
 * run stops.
 */

import { estimateModelUsageUsd } from "@provena/domain";
import { defaultExaSessionCapMicroUsd } from "./exa-spend-ledger.js";

/** The models the sourcing search compares. `@provena/domain` holds their
 * dated prices; the canary and the eval recorder accept no other, so a price
 * added there for another capability never widens what a paid run may use. */
export const sourcingEvalModels = [
  "gpt-6-astra",
  "gpt-6-luna",
  "gpt-6-sol",
] as const;
export type SourcingEvalModel = (typeof sourcingEvalModels)[number];

export type SourcingCanaryCaseId =
  | "plain_answer_turn"
  | "vague_web_search_turn"
  | "nyc_sdr_clarify_turn"
  | "nyc_sdr_proposal_turn"
  | "nyc_sdr_scan"
  | "nyc_sdr_find_more"
  | "nyc_sdr_judgement"
  | "nyc_sdr_rescore"
  | "sf_engineers_turn"
  | "sf_engineers_scan";

/** The tools the chat agent has (`company_lookup` and the hosted
 * `web_search`) plus two closed expectations for a case that names no
 * particular tool. Semantic acceptance for a turn case is exactly "this
 * tool's own count is at least one"; for `null`, "no tool was used"; for
 * `any`, always met -- the agent may look a company up or not, and either is
 * a finding the report shows, never a failure. Nothing here retries a case
 * whose expected tool the model chose not to use. */
export type SourcingCanaryExpectedTool =
  "any" | "company_lookup" | "web_search" | null;

/** The kinds a chat turn can complete as. */
export type SourcingCanaryTurnIntent =
  "acknowledge" | "answer" | "clarify" | "proposal";

/** What a case's own recorded observations must show for it to count as
 * accepted, beyond the tool expectation and the pinned bounds. Every field
 * reads a count or a closed label -- never content. */
export interface SourcingCanaryAcceptance {
  /** Every survivor the case staged for the judge came back judged, and there
   * was at least one. */
  readonly everySurvivorJudged?: true;
  /** At most this many micro-dollars of Exa spend, people search and company
   * lookups together. */
  readonly maxExaCostMicroUsd?: number;
  /** At least this many Matches (a scan, or a continuation's whole lineage)
   * or judged survivors (a judgement pass). */
  readonly minMatchCount?: number;
  /** The turn completed as one of these kinds. */
  readonly turnIntent?: readonly SourcingCanaryTurnIntent[];
  /** The turn asked between `min` and `max` clarifying questions. */
  readonly questionCount?: Readonly<{ max: number; min: number }>;
  /** The turn proposed a persona with a query plan of at least this many
   * variants. */
  readonly queryPlanVariants?: Readonly<{ min: number }>;
  /** The scan ended on a named stop reason other than a failure. */
  readonly scanStopped?: true;
  /** The turn completed: it ended without an error as one of the four kinds. */
  readonly turnCompleted?: true;
  /** Not a single provider call was made. */
  readonly zeroProviderCalls?: true;
}

export interface SourcingCanaryCasePlan {
  readonly acceptance?: SourcingCanaryAcceptance;
  /** `sourcing_chat_turn` for every turn case; `sourcing_scan`/
   * `sourcing_find_more`/`sourcing_rescore`/`sourcing_judgement` for the Exa
   * scan engine's own cases. */
  readonly capability:
    | "sourcing_chat_turn"
    | "sourcing_find_more"
    | "sourcing_judgement"
    | "sourcing_rescore"
    | "sourcing_scan";
  /** Earlier cases whose in-memory state this case reads; each must appear
   * before it in the cohort. */
  readonly dependsOn?: readonly SourcingCanaryCaseId[];
  /** Worst-case micro-dollars this case's own Exa budget could spend --
   * documented per-call prices (`exa-spend-ledger.ts`), not a live-priced
   * figure: no pricing call is made by this canary, live or otherwise. The
   * session ledger enforces the cap regardless of what a call reports. */
  readonly exaCostLimitMicroUsd: number;
  readonly expectedTool: SourcingCanaryExpectedTool;
  readonly id: SourcingCanaryCaseId;
  readonly inputTokenLimit: number;
  readonly model: SourcingEvalModel;
  readonly outputTokenLimit: number;
  readonly toolCallLimit: number;
  /** The most hosted `web_search` calls the case's turns could make, priced
   * into the OpenAI reservation. */
  readonly webSearchLimit: number;
}

/** What one Exa search of up to ten results costs, and so one company lookup:
 * 7,000 micro-dollars (`sourcingQueryPlanBaseCostMicroUsd`). */
export const sourcingCanaryExaCallMicroUsd = 7_000;
/** The most lookups one turn may make (`sourcingChatToolMaximumCompanyLookupsPerTurn`). */
const turnMaximumLookups = 10;
/** The per-run dollar cap the canary's scans are requested with: ten cents,
 * far under the product's default run cap, so an owner-approved execution
 * stays cheap. */
export const sourcingCanaryScanCostCapMicroUsd = 100_000;
/** The variants one scan issues; a continuation issues the next ones. */
export const sourcingCanaryScanVariantCap = 2;
/** The most results a scan's variant asks for: the plan's own numbers are
 * clamped to it, so a variant costs one base price. */
export const sourcingCanaryScanMaxResultsPerVariant = 10;

/** The `schema_version` `claim_sourcing_chat_turn` sends for the
 * search-provider envelope (prompt v24). Shared with the eval recorder so a
 * canary and a recording send byte-identical request bodies. */
export const sourcingChatTurnSchemaVersion = 6;

const turnToolCallLimit = 12; // sourcingChatToolMaximumCallsPerTurnV6
// Token bounds follow the adapters' own hard maxima rather than an expected
// figure, because usage is summed across rounds: a turn is at most four tool
// rounds plus a forced final round (5) plus the one bounded repair round the
// adapter may spend on a final answer the application would reject, each
// capped at 6,000 output tokens and replaying every prior round's items as
// input. A tighter bound would fail a healthy multi-round turn and end the one
// permitted execution early.
const turnMaximumRequests = 5 + 1;
const turnInputTokenLimit = turnMaximumRequests * 20_000;
const turnOutputTokenLimit = turnMaximumRequests * 6_000;
const turnMaximumWebSearches = 2; // sourcingChatToolMaximumWebSearchesPerTurn
// Four batches, each retried locally up to three times
// (`sourcingJudgementBatchMaxAttempts`), at the judge's 16,000-token output cap.
const judgementMaximumRequests = 4 * 3;
const turnExaCostLimit = turnMaximumLookups * sourcingCanaryExaCallMicroUsd;

const solModel: SourcingEvalModel = "gpt-6-sol";

function turnAcceptance(
  extra: Partial<SourcingCanaryAcceptance> = {},
): SourcingCanaryAcceptance {
  return Object.freeze({ turnCompleted: true, ...extra });
}

function turnCase(
  id: SourcingCanaryCaseId,
  expectedTool: SourcingCanaryExpectedTool,
  extra: Partial<SourcingCanaryCasePlan> = {},
): SourcingCanaryCasePlan {
  return Object.freeze({
    acceptance: turnAcceptance(),
    capability: "sourcing_chat_turn" as const,
    exaCostLimitMicroUsd: turnExaCostLimit,
    expectedTool,
    id,
    inputTokenLimit: turnInputTokenLimit,
    model: solModel,
    outputTokenLimit: turnOutputTokenLimit,
    toolCallLimit: turnToolCallLimit,
    webSearchLimit: turnMaximumWebSearches,
    ...extra,
  });
}

/** The reservation for a case that runs up to two turns (a first message and
 * one answered follow-up under the same deterministic policy). */
function twoTurnExtra(): Partial<SourcingCanaryCasePlan> {
  return {
    exaCostLimitMicroUsd: 2 * turnExaCostLimit,
    inputTokenLimit: 2 * turnInputTokenLimit,
    outputTokenLimit: 2 * turnOutputTokenLimit,
    toolCallLimit: 2 * turnToolCallLimit,
    webSearchLimit: 2 * turnMaximumWebSearches,
  };
}

const noModelTokens = Object.freeze({
  inputTokenLimit: 0,
  outputTokenLimit: 0,
  toolCallLimit: 0,
  webSearchLimit: 0,
});

function scanCase(
  id: SourcingCanaryCaseId,
  capability: "sourcing_find_more" | "sourcing_scan",
  dependsOn: readonly SourcingCanaryCaseId[],
  minMatchCount: number,
): SourcingCanaryCasePlan {
  return Object.freeze({
    acceptance: Object.freeze({
      maxExaCostMicroUsd: sourcingCanaryScanCostCapMicroUsd,
      minMatchCount,
      scanStopped: true,
    }),
    capability,
    dependsOn,
    exaCostLimitMicroUsd: sourcingCanaryScanCostCapMicroUsd,
    expectedTool: null,
    id,
    model: solModel,
    ...noModelTokens,
  });
}

/**
 * The cohort: two plain turns that exercise each chat tool, then the two
 * reference requests (plan section 10) end to end. The NYC chain is
 * clarify -> answered bundle -> proposal -> scan -> Find more -> judgement ->
 * rescore; the SF chain is one turn (a bundle answered by the same policy, or
 * a direct proposal) and a scan.
 *
 * Match expectations are the least the first Exa live run can honestly be held
 * to: a scan of the plan's first two variants must find one Match, and the
 * continuation five across the whole lineage. The ticket's "at least five
 * across two variants" is unproven on Exa until a live run measures it; the
 * owner raises these after that run.
 */
export const sourcingCanaryCases: readonly SourcingCanaryCasePlan[] =
  Object.freeze([
    turnCase("plain_answer_turn", "company_lookup", {
      acceptance: turnAcceptance({ turnIntent: ["answer"] }),
    }),
    turnCase("vague_web_search_turn", "web_search", {
      acceptance: turnAcceptance({ turnIntent: ["answer"] }),
    }),
    turnCase("nyc_sdr_clarify_turn", "any", {
      acceptance: turnAcceptance({
        questionCount: { max: 3, min: 1 },
        turnIntent: ["clarify"],
      }),
    }),
    turnCase("nyc_sdr_proposal_turn", "any", {
      acceptance: turnAcceptance({
        queryPlanVariants: { min: 2 },
        turnIntent: ["proposal"],
      }),
      dependsOn: ["nyc_sdr_clarify_turn"],
    }),
    scanCase("nyc_sdr_scan", "sourcing_scan", ["nyc_sdr_proposal_turn"], 1),
    scanCase("nyc_sdr_find_more", "sourcing_find_more", ["nyc_sdr_scan"], 5),
    Object.freeze({
      acceptance: Object.freeze({
        everySurvivorJudged: true as const,
        minMatchCount: 1,
      }),
      capability: "sourcing_judgement" as const,
      dependsOn: ["nyc_sdr_find_more"] as const,
      exaCostLimitMicroUsd: 0,
      expectedTool: null,
      id: "nyc_sdr_judgement" as const,
      // Four judgement batches of twenty-five survivors, each retried locally
      // up to three times.
      inputTokenLimit: judgementMaximumRequests * 40_000,
      model: solModel,
      outputTokenLimit: judgementMaximumRequests * 16_000,
      toolCallLimit: 0,
      webSearchLimit: 0,
    }),
    Object.freeze({
      acceptance: Object.freeze({ zeroProviderCalls: true }),
      capability: "sourcing_rescore" as const,
      dependsOn: ["nyc_sdr_find_more"] as const,
      exaCostLimitMicroUsd: 0,
      expectedTool: null,
      id: "nyc_sdr_rescore" as const,
      model: solModel,
      ...noModelTokens,
    }),
    turnCase("sf_engineers_turn", "any", {
      ...twoTurnExtra(),
      acceptance: turnAcceptance({
        queryPlanVariants: { min: 2 },
        turnIntent: ["proposal"],
      }),
    }),
    scanCase("sf_engineers_scan", "sourcing_scan", ["sf_engineers_turn"], 1),
  ] as const satisfies readonly SourcingCanaryCasePlan[]);

/**
 * A cohort is well formed when its ids are unique and every `dependsOn`
 * names an earlier case: a dependent reads state its dependency wrote, so
 * running it first (or without it) can only misreport. Returns the problems
 * found, empty when the cohort is sound.
 */
export function validateSourcingCanaryCohort(
  cases: readonly SourcingCanaryCasePlan[],
): readonly string[] {
  const problems: string[] = [];
  const seen = new Set<SourcingCanaryCaseId>();
  for (const item of cases) {
    if (seen.has(item.id)) problems.push(`duplicate_case:${item.id}`);
    for (const dependency of item.dependsOn ?? []) {
      if (!seen.has(dependency)) {
        problems.push(`dependency_not_earlier:${item.id}<-${dependency}`);
      }
    }
    seen.add(item.id);
  }
  return Object.freeze(problems);
}

/** The ids of every case in the cohort, in order. */
export const sourcingCanaryCaseIds: readonly SourcingCanaryCaseId[] =
  Object.freeze(sourcingCanaryCases.map((item) => item.id));

/**
 * The cases a rehearsal of `requested` runs: exactly the requested ones plus
 * everything they transitively depend on (a dependent reads state its
 * dependency wrote, so it cannot run alone), in cohort order. Ids this cohort
 * has no case for are returned instead, and nothing runs.
 */
export function resolveSourcingCanaryRehearsalCases(
  requested: readonly string[],
):
  | Readonly<{ cases: readonly SourcingCanaryCasePlan[] }>
  | Readonly<{
      unknown: readonly string[];
    }> {
  const known = new Map(sourcingCanaryCases.map((item) => [item.id, item]));
  const unknown = requested.filter(
    (id) => !known.has(id as SourcingCanaryCaseId),
  );
  if (unknown.length > 0) return Object.freeze({ unknown });
  const wanted = new Set<SourcingCanaryCaseId>();
  const visit = (id: SourcingCanaryCaseId): void => {
    if (wanted.has(id)) return;
    wanted.add(id);
    for (const dependency of known.get(id)?.dependsOn ?? []) visit(dependency);
  };
  for (const id of requested) visit(id as SourcingCanaryCaseId);
  return Object.freeze({
    cases: Object.freeze(
      sourcingCanaryCases.filter((item) => wanted.has(item.id)),
    ),
  });
}

function openAiUsdWorstCase(cases: readonly SourcingCanaryCasePlan[]): number {
  return cases.reduce((sum, item) => {
    const usd = estimateModelUsageUsd("openai", item.model, {
      inputTokens: item.inputTokenLimit,
      outputTokens: item.outputTokenLimit,
      webSearchCalls: item.webSearchLimit,
    });
    if (usd === null) {
      throw new Error(`No dated price for the case model ${item.model}.`);
    }
    return sum + usd;
  }, 0);
}

function exaUsdWorstCase(cases: readonly SourcingCanaryCasePlan[]): number {
  return (
    cases.reduce((sum, item) => sum + item.exaCostLimitMicroUsd, 0) / 1_000_000
  );
}

export const sourcingCanaryOpenAiUsdCap = 15;

export interface SourcingCanaryReservation {
  /** The Exa session cap in dollars: five by default (D10), or the explicit
   * `--exa-cap-usd` the owner passed. */
  readonly exaUsdCap: number;
  readonly exaUsdWorstCase: number;
  readonly openAiUsdCap: number;
  readonly openAiUsdWorstCase: number;
}

/** The reservation for a set of cases: the whole cohort's for `execute` and
 * `attempt`, a named subset's for a rehearsal. The caps are the same either
 * way; only the worst case a subset can spend is smaller. */
export function sourcingCanaryReservationFor(
  cases: readonly SourcingCanaryCasePlan[],
  exaCapMicroUsd: number = defaultExaSessionCapMicroUsd,
): SourcingCanaryReservation {
  return Object.freeze({
    exaUsdCap: exaCapMicroUsd / 1_000_000,
    exaUsdWorstCase: Number(exaUsdWorstCase(cases).toFixed(6)),
    openAiUsdCap: sourcingCanaryOpenAiUsdCap,
    openAiUsdWorstCase: Number(openAiUsdWorstCase(cases).toFixed(6)),
  });
}

export const sourcingCanaryReservation: SourcingCanaryReservation =
  sourcingCanaryReservationFor(sourcingCanaryCases);

/** The models the cohort's reservation was computed for: a pinned prompt row
 * on any other model would be priced wrongly, so preflight blocks it. */
export const sourcingCanaryPricedModels: readonly SourcingEvalModel[] =
  Object.freeze(
    [...new Set(sourcingCanaryCases.map((item) => item.model))].sort(),
  );

// ---------------------------------------------------------------------------
// Report shapes
// ---------------------------------------------------------------------------

export interface SourcingCanaryUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly status: "reported" | "unknown";
  readonly toolCalls: number;
}

/** Counts and closed labels a case observed about its own result. Nothing
 * here is content: no message, spec, criterion, name or URL may be placed on
 * this shape -- the evidence writer trusts that boundary. */
export interface SourcingCanaryObservations {
  /** What a turn completed as; null for a case that runs no turn, or a turn
   * that did not complete. */
  readonly turnIntent: SourcingCanaryTurnIntent | null;
  /** Questions the agent's bundle asked, or null when a case has no bundle. */
  readonly questionCount: number | null;
  /** Of those, how many the deterministic answer policy could not match to a
   * rule and left on the agent's default option, and how many it answered in
   * its own words. */
  readonly defaultedQuestionCount: number | null;
  readonly freeTextAnswerCount: number | null;
  /** Whether a turn proposed a persona, and how many variants its query plan
   * holds; null when the case ran no turn. */
  readonly proposalPresent: boolean | null;
  readonly queryPlanVariantCount: number | null;
  /** A scan's own stop reason; `failed` when it never completed. */
  readonly stopReason: string | null;
  /** Query variants a scan issued, and people it stored that no earlier run of
   * its lineage held. */
  readonly variantCount: number | null;
  readonly newPersonCount: number | null;
  readonly pageCount: number | null;
  readonly scannedCount: number | null;
  readonly nearMissCount: number | null;
  readonly hiddenCount: number | null;
  /** Micro-dollars a scan spent on company lookups alone (already inside
   * `exaCostMicroUsd`). */
  readonly companyCostMicroUsd: number | null;
  /** Rows a continuation carried in from its parent scan; null for any other
   * case. A continuation's own `scannedCount`, `pageCount` and cost count only
   * what it fetched itself, while its band counts cover the lineage. */
  readonly carriedCount: number | null;
  /** Why a case was not run: a continuation whose parent's plan or pool left
   * nothing more to find, or whose Matches already met the target; a proposal
   * that came on the first turn. Null for every case that ran. */
  readonly notApplicableReason:
    | "plan_exhausted"
    | "pool_exhausted"
    | "proposal_already_made"
    | "target_already_met"
    | null;
  /** Provider (search or company) calls a rescore made; must be zero. */
  readonly providerCalls: number | null;
  /** Rows by band after the last scoring pass this case ran. */
  readonly bandHistogram: Readonly<Record<string, number>> | null;
  /** How many survivors a judgement case staged for the judge, and how many
   * came back judged; both null for a case that judges nothing. */
  readonly survivorCount: number | null;
  readonly judgedCount: number | null;
  /** Whether the chat adapter spent its one bounded repair round on a turn's
   * final answer, for a case that runs a turn; null otherwise. A flag, never
   * the issues or either answer. */
  readonly repairRoundUsed: boolean | null;
}

export function emptySourcingCanaryObservations(): SourcingCanaryObservations {
  return Object.freeze({
    bandHistogram: null,
    carriedCount: null,
    companyCostMicroUsd: null,
    defaultedQuestionCount: null,
    freeTextAnswerCount: null,
    hiddenCount: null,
    judgedCount: null,
    nearMissCount: null,
    newPersonCount: null,
    notApplicableReason: null,
    pageCount: null,
    proposalPresent: null,
    providerCalls: null,
    queryPlanVariantCount: null,
    questionCount: null,
    repairRoundUsed: null,
    scannedCount: null,
    stopReason: null,
    survivorCount: null,
    turnIntent: null,
    variantCount: null,
  });
}

/** One zod issue or compiler error of a failed turn: the closed code and the
 * schema field path, never the value that failed to validate. */
export interface SourcingCanaryFailureIssue {
  readonly code: string;
  readonly path: string;
}

/** The application's own closed, content-free account of why a turn failed
 * (`RunSourcingChatTurnResult` and the `failSourcingChatTurn` command's
 * `failureDetail`), carried beside the coarse `errorCategory`. */
export interface SourcingCanaryFailureDetail {
  /** The closed error code itself, such as `sourcing_chat_output_invalid` or
   * `provider_unknown_failure`; null when no turn failed or none was named. */
  readonly errorCode: string | null;
  /** At most ten issues, first ten only. */
  readonly failureIssues: readonly SourcingCanaryFailureIssue[];
  /** The closed `SourcingChatTurnFailureReason` of an output-invalid turn. */
  readonly failureReason: string | null;
  /** How many company ids the model named that no source grounded -- a count,
   * never the ids. */
  readonly ungroundedCompanyIdCount: number | null;
}

export const noSourcingCanaryFailureDetail: SourcingCanaryFailureDetail =
  Object.freeze({
    errorCode: null,
    failureIssues: Object.freeze([]),
    failureReason: null,
    ungroundedCompanyIdCount: null,
  });

const maximumFailureIssues = 10;
const redacted = "(redacted)";
const failureCodePattern = /^[a-z][a-z0-9_]{0,63}$/u;
const failurePathPattern = /^[A-Za-z0-9_.()[\]-]{1,200}$/u;

/**
 * Keeps only what the application's failure detail is defined to carry: a
 * lowercase snake_case code, a schema field path made of identifier
 * characters, dots, brackets and parentheses, and a count. Anything else
 * (a stray sentence, a value, a name) is replaced, so a defect upstream can
 * cost a diagnostic but never put content in the evidence file.
 */
export function sanitizeSourcingCanaryFailureDetail(
  detail: Partial<SourcingCanaryFailureDetail> | undefined,
): SourcingCanaryFailureDetail {
  const closedCode = (value: string | null | undefined): string | null =>
    value === null || value === undefined
      ? null
      : failureCodePattern.test(value)
        ? value
        : redacted;
  const count = detail?.ungroundedCompanyIdCount;
  return Object.freeze({
    errorCode: closedCode(detail?.errorCode),
    failureIssues: Object.freeze(
      (detail?.failureIssues ?? [])
        .slice(0, maximumFailureIssues)
        .map((issue) =>
          Object.freeze({
            code: closedCode(issue.code) ?? redacted,
            path:
              issue.path === ""
                ? "(root)"
                : failurePathPattern.test(issue.path)
                  ? issue.path
                  : redacted,
          }),
        ),
    ),
    failureReason: closedCode(detail?.failureReason),
    ungroundedCompanyIdCount:
      typeof count === "number" && Number.isSafeInteger(count) && count >= 0
        ? count
        : null,
  });
}

/** One case's raw outcome, as the invoker returns it. Metadata only: no
 * message, spec, criterion text, company/person name, URL or raw provider
 * error may ever appear on this shape -- the evidence writer sanitizes the
 * failure detail but trusts the rest of that boundary. */
export interface SourcingCanaryInvocation extends SourcingCanaryFailureDetail {
  readonly errorCategory: string | null;
  /** Micro-dollars of Exa spend the case caused, as the session ledger
   * charged it. */
  readonly exaCostMicroUsd: number;
  readonly matchCount: number | null;
  /** The model the case's prompt row actually dispatched -- the price is
   * read from this, never from the plan, so a cost is never quoted for a
   * model that did not run. Null when no model ran. */
  readonly model: string | null;
  readonly observations: SourcingCanaryObservations;
  readonly perRoundModelMs: readonly number[];
  readonly perToolMs: readonly number[];
  readonly schemaAccepted: boolean;
  readonly semanticAccepted: boolean;
  readonly tierHistogram: Readonly<Record<string, number>> | null;
  readonly toolCounts: Readonly<Record<string, number>>;
  readonly usage: SourcingCanaryUsage;
}

export interface SourcingCanaryReportCase extends SourcingCanaryInvocation {
  readonly caseId: SourcingCanaryCaseId;
  readonly elapsedMs: number;
  readonly estimatedCostUsd: number | null;
  /** Whether the case's own expected tool ran (or, for a case that expects
   * none, that none did). A recorded finding about the model's tool choice:
   * it never fails a case or the run. Null for a skipped case. */
  readonly toolExpectationMet: boolean | null;
  /** Whether the case stayed inside its token, tool-call and Exa dollar bounds.
   * Null for a skipped case. */
  readonly withinBounds: boolean | null;
  /** True for a case that was never dispatched because a case it depends on
   * did not succeed: no provider call, zero usage. */
  readonly skipped: boolean;
  readonly skipReason: "dependency_failed" | null;
}

export interface SourcingCanaryReport {
  readonly authorization: Readonly<{ operator: string; project: string }>;
  readonly blockers: readonly string[];
  readonly cases: readonly SourcingCanaryReportCase[];
  readonly commit: string;
  readonly completedAt: string | null;
  readonly reservation: SourcingCanaryReservation;
  readonly startedAt: string | null;
  readonly status: "blocked" | "failed" | "passed" | "preview" | "running";
}

/** `initial` is `execute`, attempt 1 of the Exa cohort; `attempt` is every
 * later retry (attempt 2 and up), each pinned to the failed evidence of the
 * attempt before it by the SHA-256 the operator typed; `rehearsal` is the
 * cheap iteration mode: a named subset of the cohort under the same caps and
 * ledgers on any clean commit, with no one-shot guard and no predecessor,
 * whose report is a scratch file and never evidence. */
export type SourcingCanaryPhase = "attempt" | "initial" | "rehearsal";

export interface SourcingCanaryPreflight {
  readonly backlogCount: number;
  readonly commit: string;
  readonly commitMatches: boolean;
  readonly context?: unknown;
  readonly exaCredentialVerified: boolean;
  readonly openAiCredentialVerified: boolean;
  /** The model each pinned prompt row dispatches. */
  readonly pinnedModels: readonly string[];
  /** Whether the predecessor attempt's evidence exists, is the exact
   * reviewed file (its SHA-256 pinned) and records `failed`. Read only for
   * the attempt phase; `execute` ignores it. */
  readonly predecessorVerified?: boolean;
  /** Whether this phase's own evidence file already exists: `execute`'s for
   * the initial phase, the attempt's own otherwise. */
  readonly priorExecution: boolean;
  readonly promptsVerified: boolean;
  readonly targetVerified: boolean;
}

export interface SourcingCanaryDependencies {
  readonly createInvoker: (
    context: unknown,
  ) => Promise<
    (caseId: SourcingCanaryCaseId) => Promise<SourcingCanaryInvocation>
  >;
  readonly now: () => Date;
  readonly preflight: () => Promise<SourcingCanaryPreflight>;
  readonly record: (
    report: SourcingCanaryReport,
    initial: boolean,
  ) => Promise<void>;
}

function emptyReport(
  status: SourcingCanaryReport["status"],
  authorization: SourcingCanaryReport["authorization"],
  blockers: readonly string[],
  commit = "preview",
  reservation: SourcingCanaryReservation = sourcingCanaryReservation,
): SourcingCanaryReport {
  return Object.freeze({
    authorization,
    blockers: Object.freeze(blockers),
    cases: Object.freeze([]),
    commit,
    completedAt: null,
    reservation,
    startedAt: null,
    status,
  });
}

function failedInvocation(
  errorCategory: string | null = "provider_failure",
): SourcingCanaryInvocation {
  return Object.freeze({
    ...noSourcingCanaryFailureDetail,
    errorCategory,
    exaCostMicroUsd: 0,
    matchCount: null,
    model: null,
    observations: emptySourcingCanaryObservations(),
    perRoundModelMs: Object.freeze([]),
    perToolMs: Object.freeze([]),
    schemaAccepted: false,
    semanticAccepted: false,
    tierHistogram: null,
    toolCounts: Object.freeze({}),
    usage: Object.freeze({
      inputTokens: 0,
      outputTokens: 0,
      status: "unknown" as const,
      toolCalls: 0,
    }),
  });
}

/** A case that was not executed because a dependency did not succeed: no
 * provider call was made, so every count and the usage are zero. */
function skippedCase(caseId: SourcingCanaryCaseId): SourcingCanaryReportCase {
  return Object.freeze({
    ...failedInvocation(null),
    caseId,
    elapsedMs: 0,
    errorCategory: null,
    estimatedCostUsd: 0,
    skipReason: "dependency_failed" as const,
    skipped: true,
    toolExpectationMet: null,
    withinBounds: null,
    usage: Object.freeze({
      inputTokens: 0,
      outputTokens: 0,
      status: "reported" as const,
      toolCalls: 0,
    }),
  });
}

/** Whether the case's own expected tool actually ran (or, for `null`, that
 * nothing did; for `any`, always) -- the one semantic check this canary can
 * make about a live model's tool choice without guessing at its wording. */
function toolExpectationMet(
  expectedTool: SourcingCanaryExpectedTool,
  toolCounts: Readonly<Record<string, number>>,
): boolean {
  if (expectedTool === "any") return true;
  if (expectedTool === null) {
    return Object.values(toolCounts).every((count) => count === 0);
  }
  return (toolCounts[expectedTool] ?? 0) >= 1;
}

/** Whether a case's recorded observations meet its own acceptance criteria.
 * A case with none is trivially accepted here; its tool expectation and
 * bounds are checked separately. */
export function acceptanceMet(
  acceptance: SourcingCanaryAcceptance | undefined,
  invocation: SourcingCanaryInvocation,
): boolean {
  if (acceptance === undefined) return true;
  const observed = invocation.observations;
  if (acceptance.turnIntent !== undefined) {
    if (
      observed.turnIntent === null ||
      !acceptance.turnIntent.includes(observed.turnIntent)
    ) {
      return false;
    }
  }
  if (acceptance.questionCount !== undefined) {
    const { max, min } = acceptance.questionCount;
    if (
      observed.questionCount === null ||
      observed.questionCount < min ||
      observed.questionCount > max
    ) {
      return false;
    }
  }
  if (acceptance.queryPlanVariants !== undefined) {
    if (
      observed.proposalPresent !== true ||
      observed.queryPlanVariantCount === null ||
      observed.queryPlanVariantCount < acceptance.queryPlanVariants.min
    ) {
      return false;
    }
  }
  if (acceptance.scanStopped === true) {
    if (observed.stopReason === null || observed.stopReason === "failed") {
      return false;
    }
  }
  if (
    acceptance.minMatchCount !== undefined &&
    (invocation.matchCount === null ||
      invocation.matchCount < acceptance.minMatchCount)
  ) {
    return false;
  }
  if (
    acceptance.maxExaCostMicroUsd !== undefined &&
    invocation.exaCostMicroUsd > acceptance.maxExaCostMicroUsd
  ) {
    return false;
  }
  if (acceptance.zeroProviderCalls === true) {
    if (observed.providerCalls !== 0 || invocation.exaCostMicroUsd !== 0) {
      return false;
    }
  }
  if (acceptance.turnCompleted === true) {
    // A turn is complete when it ended without an error as one of the four
    // kinds; a turn that failed, or never named its kind, decided nothing.
    if (invocation.errorCategory !== null || observed.turnIntent === null) {
      return false;
    }
  }
  if (acceptance.everySurvivorJudged === true) {
    if (
      observed.survivorCount === null ||
      observed.judgedCount === null ||
      observed.survivorCount < 1 ||
      observed.judgedCount !== observed.survivorCount
    ) {
      return false;
    }
  }
  return true;
}

/**
 * The dependencies of `item` whose own recorded case did not produce the
 * state a dependent reads: not run at all, skipped, or run with an error or a
 * rejected schema. A dependent whose dependency's *tool choice* was merely
 * unexpected still runs -- that is a finding about quality, not a missing
 * state.
 */
export function unmetDependencies(
  item: SourcingCanaryCasePlan,
  recorded: readonly SourcingCanaryReportCase[],
): readonly SourcingCanaryCaseId[] {
  return Object.freeze(
    (item.dependsOn ?? []).filter((dependency) => {
      const found = recorded.find((entry) => entry.caseId === dependency);
      return (
        found === undefined ||
        found.skipped ||
        found.errorCategory !== null ||
        !found.schemaAccepted
      );
    }),
  );
}

export async function runSourcingCanary(
  mode: "execute" | "preview",
  expectedCommit: string | null,
  authorization: SourcingCanaryReport["authorization"],
  dependencies: SourcingCanaryDependencies,
  cases: readonly SourcingCanaryCasePlan[] = sourcingCanaryCases,
  phase: SourcingCanaryPhase = "initial",
  exaCapMicroUsd: number = defaultExaSessionCapMicroUsd,
): Promise<SourcingCanaryReport> {
  if (mode === "preview") {
    return emptyReport(
      "preview",
      authorization,
      [],
      "preview",
      sourcingCanaryReservationFor(cases, exaCapMicroUsd),
    );
  }
  if (
    expectedCommit === null ||
    authorization.operator !== "workspace-owner" ||
    authorization.project !== "workflows-openai-project"
  ) {
    return emptyReport(
      "blocked",
      authorization,
      ["authorization_missing"],
      "preview",
      sourcingCanaryReservationFor(cases, exaCapMicroUsd),
    );
  }

  const rehearsal = phase === "rehearsal";
  const reservation = sourcingCanaryReservationFor(cases, exaCapMicroUsd);
  const state = await dependencies.preflight();
  const pricedModels = new Set<string>(cases.map((item) => item.model));
  const blockers = [
    ...(!state.targetVerified ? ["target_unverified"] : []),
    // A rehearsal runs on whatever clean commit HEAD is (the preflight has
    // already required the tracked tree to match it); every other phase runs
    // only the exact commit the operator reviewed.
    ...(!rehearsal && (!state.commitMatches || state.commit !== expectedCommit)
      ? ["commit_mismatch"]
      : []),
    ...(state.backlogCount !== 0 ? ["sourcing_backlog_present"] : []),
    ...(!state.promptsVerified ? ["prompt_mismatch"] : []),
    ...(state.pinnedModels.some((model) => !pricedModels.has(model))
      ? ["prompt_model_mismatch"]
      : []),
    ...(!state.openAiCredentialVerified
      ? ["openai_credential_unavailable"]
      : []),
    ...(!state.exaCredentialVerified ? ["exa_credential_unavailable"] : []),
    ...(phase !== "initial" && !rehearsal && state.predecessorVerified !== true
      ? ["predecessor_evidence_mismatch"]
      : []),
    ...(!rehearsal && state.priorExecution ? ["cohort_already_attempted"] : []),
    ...(state.context === undefined ? ["preflight_incomplete"] : []),
    ...(validateSourcingCanaryCohort(cases).length > 0
      ? ["cohort_malformed"]
      : []),
  ];
  if (blockers.length > 0) {
    return emptyReport(
      "blocked",
      authorization,
      blockers,
      state.commit,
      reservation,
    );
  }

  let current: SourcingCanaryReport = Object.freeze({
    ...emptyReport("running", authorization, [], state.commit, reservation),
    startedAt: dependencies.now().toISOString(),
  });
  await dependencies.record(current, true);

  let invoke: Awaited<ReturnType<SourcingCanaryDependencies["createInvoker"]>>;
  try {
    invoke = await dependencies.createInvoker(state.context);
  } catch {
    current = Object.freeze({
      ...current,
      blockers: Object.freeze(["provider_composition_failed"]),
      completedAt: dependencies.now().toISOString(),
      status: "failed",
    });
    await dependencies.record(current, false);
    return current;
  }

  for (const item of cases) {
    const before = dependencies.now().getTime();
    if (unmetDependencies(item, current.cases).length > 0) {
      // Nothing is dispatched: a dependent that would read state its
      // dependency never produced can only misreport, and spends budget doing
      // so. The dependency's own failure is what the cohort continued past, so
      // the dependent is recorded as skipped rather than stopping the run.
      current = Object.freeze({
        ...current,
        cases: Object.freeze([...current.cases, skippedCase(item.id)]),
        completedAt: null,
        status: "running",
      });
      await dependencies.record(current, false);
      continue;
    }
    let invocation: SourcingCanaryInvocation;
    try {
      invocation = await invoke(item.id);
    } catch {
      invocation = failedInvocation();
    }
    if (invocation.errorCategory === "dependency_missing") {
      // The invoker found the in-memory state a dependency should have left
      // behind absent (a turn that answered but saved no bundle, say). Nothing
      // was dispatched, so it is a skip, not a failure.
      current = Object.freeze({
        ...current,
        cases: Object.freeze([...current.cases, skippedCase(item.id)]),
        completedAt: null,
        status: "running",
      });
      await dependencies.record(current, false);
      continue;
    }
    const elapsedMs = Math.max(0, dependencies.now().getTime() - before);
    const validUsage =
      Number.isSafeInteger(invocation.usage.inputTokens) &&
      invocation.usage.inputTokens >= 0 &&
      Number.isSafeInteger(invocation.usage.outputTokens) &&
      invocation.usage.outputTokens >= 0 &&
      Number.isSafeInteger(invocation.usage.toolCalls) &&
      invocation.usage.toolCalls >= 0;
    const withinBounds =
      validUsage &&
      invocation.usage.inputTokens <= item.inputTokenLimit &&
      invocation.usage.outputTokens <= item.outputTokenLimit &&
      invocation.usage.toolCalls <= item.toolCallLimit &&
      invocation.exaCostMicroUsd <= item.exaCostLimitMicroUsd;
    const expectationMet = toolExpectationMet(
      item.expectedTool,
      invocation.toolCounts,
    );
    const result: SourcingCanaryReportCase = Object.freeze({
      ...invocation,
      ...sanitizeSourcingCanaryFailureDetail(invocation),
      caseId: item.id,
      elapsedMs,
      estimatedCostUsd:
        invocation.usage.status === "reported" && invocation.model !== null
          ? estimateModelUsageUsd("openai", invocation.model, {
              inputTokens: invocation.usage.inputTokens,
              outputTokens: invocation.usage.outputTokens,
              webSearchCalls: invocation.toolCounts["web_search"] ?? 0,
            })
          : null,
      // The model's tool choice is recorded beside this, never inside it: a
      // case is accepted for what it produced within its bounds, not for
      // which lookup the model preferred.
      semanticAccepted:
        invocation.semanticAccepted &&
        withinBounds &&
        acceptanceMet(item.acceptance, invocation),
      skipReason: null,
      skipped: false,
      toolExpectationMet: expectationMet,
      withinBounds,
    });
    // A model that chose a different tool, a run that missed an acceptance
    // number, and a chat turn whose output the application refused as invalid
    // are findings about quality, not budget or safety failures: each is
    // recorded and the cohort continues, so one miss cannot cost an
    // owner-approved execution its remaining measurements. Everything else --
    // a bound or cap exceeded, a provider, credential, rate or timeout
    // failure, a failed scan, judgement or rescore, a thrown invoker -- stops
    // the run.
    const qualityFinding =
      item.capability === "sourcing_chat_turn" &&
      invocation.errorCode === "sourcing_chat_output_invalid";
    const safeToContinue =
      withinBounds &&
      ((invocation.errorCategory === null &&
        invocation.schemaAccepted &&
        invocation.semanticAccepted) ||
        qualityFinding);
    current = Object.freeze({
      ...current,
      cases: Object.freeze([...current.cases, result]),
      completedAt: safeToContinue ? null : dependencies.now().toISOString(),
      status: safeToContinue ? "running" : "failed",
    });
    await dependencies.record(current, false);
    if (!safeToContinue) return current;
  }

  current = Object.freeze({
    ...current,
    completedAt: dependencies.now().toISOString(),
    // `passed` needs every case to have run to a clean, accepted outcome:
    // no error, no skip, inside its bounds and meeting its own acceptance. A
    // tool-choice miss alone never fails the run.
    status: current.cases.every(
      (item) =>
        !item.skipped &&
        item.errorCategory === null &&
        item.schemaAccepted &&
        item.withinBounds === true &&
        item.semanticAccepted,
    )
      ? "passed"
      : "failed",
  });
  await dependencies.record(current, false);
  return current;
}
