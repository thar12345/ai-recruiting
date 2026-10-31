/**
 * F14 (PRO-264), extended by S7 (PRO-306). The pure engine behind
 * `pnpm local:sourcing:canary`: a sibling of `ai-account-canary-core.ts`, not
 * an extension of it. That core's report and reservation shapes are
 * A14/A15-specific (Role/Company Brain workflows, a single USD budget) and
 * carry no notion of a Crust credit budget; this module owns its own closed
 * cohort, its own two-budget reservation (OpenAI USD and Crust credits) and
 * its own report shape, but copies that core's proven control flow: preview
 * is a pure, provider-free dry run; execute walks the cohort sequentially,
 * records after every case, and stops on the first failure rather than
 * spending further budget once something is already wrong.
 *
 * S7 adds the checklist engine's own cohort: the two reference requests
 * (plan section 10) driven end to end -- a question bundle, an answered turn
 * with an estimate, a paged scan, a rescore from the cache, and a judgement
 * pass over a scan's survivors. Those cases depend on each other's state, so
 * a case may name the earlier cases it `dependsOn`.
 *
 * A turn that ends `sourcing_chat_output_invalid` is a finding about the
 * agent's output, not a budget or safety failure: it is recorded with the
 * application's own closed, content-free failure detail and the cohort
 * continues, skipping only the cases that depend on it.
 */

import {
  openAiModelPrice,
  openAiUsageUsd,
  openAiWebSearchCallUsd,
  type PricedOpenAiModel,
} from "./openai-model-prices.js";

export type SourcingCanaryCaseId =
  | "simple_turn"
  | "vague_resolve"
  | "vague_explore_values"
  | "vague_find_companies"
  | "vague_web_search"
  | "vague_preview_people"
  | "zero_result_repair"
  | "run_100_with_judgement"
  | "sf_engineers_questions_turn"
  | "sf_engineers_answered_turn"
  | "sf_engineers_scan"
  | "sf_engineers_rescore"
  | "nyc_sdr_turn"
  | "nyc_sdr_scan"
  | "nyc_sdr_find_more"
  | "nyc_sdr_judgement";

/** The tool loop's own catalogue (`packages/contracts/src/sourcing-chat-tools.ts`)
 * plus two closed expectations for a turn that names no particular tool.
 * Semantic acceptance for a turn case is exactly "this tool's own count is at
 * least one"; for `null`, "no tool was used"; for `free_lookup_only`, "no paid
 * tool was used" -- the prompt teaches the agent to learn a field's vocabulary
 * with the free `resolve` and `explore_values` lookups before writing a
 * filter, so using them is correct, while `preview_people`, `find_companies`,
 * `estimate_checklist` and `web_search` are not expected there. Nothing here
 * retries a case whose expected tool the model chose not to use. */
export type SourcingCanaryExpectedTool =
  | "estimate_checklist"
  | "explore_values"
  | "find_companies"
  | "free_lookup_only"
  | "preview_people"
  | "resolve"
  | "web_search"
  | null;

/** The tools that cost no credit and no hosted-search call: the free lookups
 * a `free_lookup_only` case may use. */
export const sourcingCanaryFreeLookupTools: readonly string[] = Object.freeze([
  "explore_values",
  "resolve",
]);

/** What a case's own recorded observations must show for it to count as
 * accepted, beyond the tool expectation and the pinned bounds. Every field
 * reads a count or a closed label -- never content. */
export interface SourcingCanaryAcceptance {
  /** The saved spec has a requirement naming an employer OR a company-class
   * definition. */
  readonly definitionRequirement?: true;
  /** Every survivor the case staged for the judge came back judged, and there
   * was at least one. */
  readonly everySurvivorJudged?: true;
  /** At most this many Crust credits spent, people search and company facts
   * together. */
  readonly maxCrustCredits?: number;
  /** At least this many Matches (a scan, or a continuation's whole lineage)
   * or judged survivors (a judgement pass). */
  readonly minMatchCount?: number;
  /** The turn asked between `min` and `max` clarifying questions and saved
   * no spec. */
  readonly questionCount?: Readonly<{ max: number; min: number }>;
  /** The saved checklist keeps a person location in its pool: a non-derived
   * filter on person_city, person_region or person_country. */
  readonly poolLocationFilter?: true;
  /** The turn saved a spec of this kind. */
  readonly savedSpec?: "checklist";
  /** The scan ended on a named stop reason other than a failure. */
  readonly scanStopped?: true;
  /** The turn completed: it either saved a spec or asked a question bundle.
   * A turn that failed, or answered with neither, is not a completed one. */
  readonly turnCompleted?: true;
  /** Not a single provider call was made. */
  readonly zeroProviderCalls?: true;
}

export interface SourcingCanaryCasePlan {
  readonly acceptance?: SourcingCanaryAcceptance;
  /** `sourcing_chat_turn` for every turn case; `sourcing_run_and_judgement`
   * for the one case that drives F6/F13 directly instead of a turn;
   * `sourcing_scan`/`sourcing_find_more`/`sourcing_rescore`/
   * `sourcing_judgement` for the checklist engine's own cases. */
  readonly capability:
    | "sourcing_chat_turn"
    | "sourcing_find_more"
    | "sourcing_judgement"
    | "sourcing_rescore"
    | "sourcing_run_and_judgement"
    | "sourcing_scan";
  /** Worst-case Crust credits this case's own tool budget could spend,
   * reserved before dispatch by `createSourcingCanaryCreditLedger` --
   * conservative, documented per-call estimates (see `sourcingCanaryCases`'s
   * own comment), not a live-priced figure: no pricing call is made by this
   * canary, live or otherwise. */
  readonly crustCreditLimit: number;
  /** Earlier cases whose in-memory state this case reads; each must appear
   * before it in the cohort. */
  readonly dependsOn?: readonly SourcingCanaryCaseId[];
  readonly expectedTool: SourcingCanaryExpectedTool;
  readonly id: SourcingCanaryCaseId;
  readonly inputTokenLimit: number;
  readonly model: PricedOpenAiModel;
  readonly outputTokenLimit: number;
  readonly toolCallLimit: number;
  /** The most hosted `web_search` calls the case's turns could make, priced
   * into the OpenAI reservation. */
  readonly webSearchLimit: number;
}

/** Per-call worst-case Crust credits. Documented, conservative estimates:
 * this canary makes no pricing call (live or preview) to confirm them, and
 * its own admission ledger enforces the reservation regardless of what a
 * dispatched call actually reports back. */
export const sourcingCanaryPreviewPeopleWorstCaseCredits = 0.3;
// Twenty-five rows (the tool's own row cap) at 0.03 credit per result.
export const sourcingCanaryFindCompaniesWorstCaseCredits = 0.75;
export const sourcingCanaryRunSearchWorstCaseCredits = 3;
/** One 100-person estimate sample: the tool's own fixed page at 0.03 credit
 * per result. */
export const sourcingCanaryEstimateSampleWorstCaseCredits = 3;
/** The estimate's own company-facts spend is trimmed to a fixed 12-credit
 * ceiling (`sourcingChatEstimateCeilingMilli`). */
export const sourcingCanaryEstimateCompanyFactsWorstCaseCredits = 12;
/** A snapshot is 0.03 credit per company; a history fetch 2 credits per
 * company (plan section 12). */
export const sourcingCanarySnapshotWorstCaseCreditsPerCompany = 0.03;
export const sourcingCanaryHistoryWorstCaseCreditsPerCompany = 2;
/** The per-run credit cap the canary's scans are requested with. It was the
 * Run card's cap when the cohort was recorded; the product's default is 250
 * credits since PRO-320 (100 from PRO-315), and the canary keeps 30 so its
 * reservation, bounds and recorded evidence stay valid. */
export const sourcingCanaryScanCreditCap = 30;
/** A scan's ledger holds the cap plus one page's price: the claim admits a
 * page while the cap still leaves room for one more page, so a full page can
 * be in flight when the running total sits at the cap. */
const scanLedgerCredits =
  sourcingCanaryScanCreditCap + sourcingCanaryRunSearchWorstCaseCredits;

/** The `schema_version` `claim_sourcing_chat_turn` sent for the previous
 * provider's envelope (S4 moved it 4 -> 5). Shared with the eval recorder so a
 * canary or a recording sends byte-identical request bodies. Production now
 * claims 6, so a canary or recording of the previous provider needs a prompt
 * written for envelope 5 until both are retargeted to the search provider. */
export const sourcingChatTurnSchemaVersion = 5;

const turnToolCallLimit = 8; // sourcingChatToolMaximumCallsPerTurn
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
const turnCreditLimit =
  3 * sourcingCanaryPreviewPeopleWorstCaseCredits +
  sourcingCanaryFindCompaniesWorstCaseCredits;
/** A turn that offers the full production tool set: the F4-F13 tools plus
 * `estimate_checklist`'s one sample and its trimmed company-facts spend. */
export const sourcingCanaryFullToolTurnCreditLimit =
  turnCreditLimit +
  sourcingCanaryEstimateSampleWorstCaseCredits +
  sourcingCanaryEstimateCompanyFactsWorstCaseCredits;

const solModel: PricedOpenAiModel = "gpt-6-sol";

function scanAcceptance(minMatchCount?: number): SourcingCanaryAcceptance {
  return Object.freeze({
    maxCrustCredits: sourcingCanaryScanCreditCap,
    ...(minMatchCount === undefined ? {} : { minMatchCount }),
    scanStopped: true,
  });
}

const rescoreAcceptance: SourcingCanaryAcceptance = Object.freeze({
  zeroProviderCalls: true,
});

const nycTurnAcceptance: SourcingCanaryAcceptance = Object.freeze({
  definitionRequirement: true,
  poolLocationFilter: true,
  savedSpec: "checklist",
  turnCompleted: true,
});

function turnCase(
  id: SourcingCanaryCaseId,
  expectedTool: SourcingCanaryExpectedTool,
  extra: Partial<SourcingCanaryCasePlan> = {},
): SourcingCanaryCasePlan {
  return Object.freeze({
    acceptance: Object.freeze({ turnCompleted: true }),
    capability: "sourcing_chat_turn" as const,
    crustCreditLimit: turnCreditLimit,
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
    crustCreditLimit: 2 * sourcingCanaryFullToolTurnCreditLimit,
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

/**
 * The eight F4-F13 cases keep their tool set (`companyFacts` stays null, so
 * `estimate_checklist` is never offered) and their bounds. The seven
 * checklist cases follow the two reference requests (NYC SDRs and SF
 * engineers) and offer the full production tool set.
 */
export const sourcingCanaryCases: readonly SourcingCanaryCasePlan[] =
  Object.freeze([
    turnCase("simple_turn", "free_lookup_only"),
    turnCase("vague_resolve", "resolve"),
    turnCase("vague_explore_values", "explore_values"),
    turnCase("vague_find_companies", "find_companies"),
    turnCase("vague_web_search", "web_search"),
    turnCase("vague_preview_people", "preview_people"),
    turnCase("zero_result_repair", "preview_people"),
    Object.freeze({
      acceptance: Object.freeze({ everySurvivorJudged: true }),
      capability: "sourcing_run_and_judgement" as const,
      crustCreditLimit: sourcingCanaryRunSearchWorstCaseCredits,
      expectedTool: null,
      id: "run_100_with_judgement" as const,
      // Four judgement batches of twenty-five profiles each; the search call
      // itself carries no token cost.
      inputTokenLimit: judgementMaximumRequests * 40_000,
      model: solModel,
      outputTokenLimit: judgementMaximumRequests * 16_000,
      toolCallLimit: 0,
      webSearchLimit: 0,
    }),
    turnCase("sf_engineers_questions_turn", "free_lookup_only", {
      acceptance: { questionCount: { max: 3, min: 1 }, turnCompleted: true },
      crustCreditLimit: sourcingCanaryFullToolTurnCreditLimit,
    }),
    turnCase("sf_engineers_answered_turn", "estimate_checklist", {
      acceptance: { savedSpec: "checklist", turnCompleted: true },
      crustCreditLimit: sourcingCanaryFullToolTurnCreditLimit,
      dependsOn: ["sf_engineers_questions_turn"],
    }),
    Object.freeze({
      acceptance: scanAcceptance(1),
      capability: "sourcing_scan" as const,
      crustCreditLimit: scanLedgerCredits,
      dependsOn: ["sf_engineers_answered_turn"] as const,
      expectedTool: null,
      id: "sf_engineers_scan" as const,
      model: solModel,
      ...noModelTokens,
    }),
    Object.freeze({
      acceptance: rescoreAcceptance,
      capability: "sourcing_rescore" as const,
      crustCreditLimit: 0,
      dependsOn: ["sf_engineers_scan"] as const,
      expectedTool: null,
      id: "sf_engineers_rescore" as const,
      model: solModel,
      ...noModelTokens,
    }),
    turnCase("nyc_sdr_turn", "free_lookup_only", {
      ...twoTurnExtra(),
      acceptance: nycTurnAcceptance,
    }),
    Object.freeze({
      // One 30-credit run cannot reach the reference's twenty Matches at the
      // observed match density, so the scan itself is accepted for what any
      // scan must do -- complete on a named stop reason inside its own cap --
      // and the ticket's twenty-Match criterion moves to the continuation.
      acceptance: scanAcceptance(),
      capability: "sourcing_scan" as const,
      crustCreditLimit: scanLedgerCredits,
      dependsOn: ["nyc_sdr_turn"] as const,
      expectedTool: null,
      id: "nyc_sdr_scan" as const,
      model: solModel,
      ...noModelTokens,
    }),
    Object.freeze({
      // The acceptance criterion of the whole ticket: at least twenty
      // Matches across the lineage, each run inside its own 30-credit cap.
      acceptance: scanAcceptance(20),
      capability: "sourcing_find_more" as const,
      crustCreditLimit: scanLedgerCredits,
      dependsOn: ["nyc_sdr_scan"] as const,
      expectedTool: null,
      id: "nyc_sdr_find_more" as const,
      model: solModel,
      ...noModelTokens,
    }),
    Object.freeze({
      acceptance: Object.freeze({
        everySurvivorJudged: true as const,
        minMatchCount: 1,
      }),
      capability: "sourcing_judgement" as const,
      crustCreditLimit: 0,
      dependsOn: ["nyc_sdr_find_more"] as const,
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
    const price = openAiModelPrice(item.model);
    if (price === null) {
      throw new Error(`No dated price for the case model ${item.model}.`);
    }
    return (
      sum +
      (item.inputTokenLimit * price.input +
        item.outputTokenLimit * price.output) /
        1_000_000 +
      item.webSearchLimit * openAiWebSearchCallUsd
    );
  }, 0);
}

function crustCreditsWorstCase(
  cases: readonly SourcingCanaryCasePlan[],
): number {
  return Number(
    cases.reduce((sum, item) => sum + item.crustCreditLimit, 0).toFixed(4),
  );
}

export const sourcingCanaryOpenAiUsdCap = 15;
// The cohort's worst case is 180.15 credits: the SF and NYC scans and the NYC
// continuation each reserve a 30-credit run cap plus one page's price.
export const sourcingCanaryCrustCreditsCap = 185;

export interface SourcingCanaryReservation {
  readonly crustCreditsCap: number;
  readonly crustCreditsWorstCase: number;
  readonly openAiUsdCap: number;
  readonly openAiUsdWorstCase: number;
}

/** The reservation for a set of cases: the whole cohort's for `execute`,
 * `continue` and `attempt`, a named subset's for a rehearsal. The caps are the
 * same either way; only the worst case a subset can spend is smaller. */
export function sourcingCanaryReservationFor(
  cases: readonly SourcingCanaryCasePlan[],
): SourcingCanaryReservation {
  return Object.freeze({
    crustCreditsCap: sourcingCanaryCrustCreditsCap,
    crustCreditsWorstCase: crustCreditsWorstCase(cases),
    openAiUsdCap: sourcingCanaryOpenAiUsdCap,
    openAiUsdWorstCase: Number(openAiUsdWorstCase(cases).toFixed(6)),
  });
}

export const sourcingCanaryReservation: SourcingCanaryReservation =
  sourcingCanaryReservationFor(sourcingCanaryCases);

/** The models the cohort's reservation was computed for: a pinned prompt row
 * on any other model would be priced wrongly, so preflight blocks it. */
export const sourcingCanaryPricedModels: readonly PricedOpenAiModel[] =
  Object.freeze(
    [...new Set(sourcingCanaryCases.map((item) => item.model))].sort(),
  );

// ---------------------------------------------------------------------------
// The credit ledger: a pure, testable stand-in for the product's own
// `admit_sourcing_chat_lookup` -> `admit_crust_token_rate` seam. The real
// product gate gates call *rate*; this canary-only ledger additionally
// gates *worst-case credit reservation*, since a canary run has no operator
// standing by to raise a rate limit if the model gets tool-happy.
// ---------------------------------------------------------------------------

export interface SourcingCanaryCreditLedger {
  readonly remainingCredits: () => number;
  /** Reserves `worstCaseCredits` against the remaining budget and returns
   * whether it was admitted. A turn's tool calls are never refunded: they
   * reserve conservatively once per call and never re-credit themselves
   * mid-run, the same discipline as the product's own admission seam. */
  readonly reserveSearchCall: (worstCaseCredits: number) => boolean;
  /** Returns the unused part of an earlier reservation once the provider has
   * reported what the call actually cost, so a scan's many small pages do not
   * starve its own later pages. A missing or larger report keeps the whole
   * reservation charged; nothing is ever credited beyond what was reserved. */
  readonly settleSearchCall: (
    reservedCredits: number,
    actualCredits: number | null,
  ) => void;
}

export function createSourcingCanaryCreditLedger(
  capCredits: number,
): SourcingCanaryCreditLedger {
  let remaining = capCredits;
  return Object.freeze({
    remainingCredits: () => remaining,
    reserveSearchCall: (worstCaseCredits: number) => {
      if (worstCaseCredits > remaining) return false;
      remaining -= worstCaseCredits;
      return true;
    },
    settleSearchCall: (
      reservedCredits: number,
      actualCredits: number | null,
    ) => {
      if (actualCredits === null || actualCredits >= reservedCredits) return;
      remaining += reservedCredits - Math.max(0, actualCredits);
    },
  });
}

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
  /** Questions the agent's bundle asked, or null when a case has no bundle. */
  readonly questionCount: number | null;
  /** Of those, how many the deterministic answer policy could match to a
   * rule and how many it left on the default option. */
  readonly defaultedQuestionCount: number | null;
  /** Whether a saved spec is a checklist, a legacy spec, or none at all. */
  readonly specKind: "checklist" | "legacy" | "none" | null;
  /** A saved checklist has a requirement naming an employer or a definition
   * (an OR of the two counts). */
  readonly definitionRequirement: boolean | null;
  /** A saved checklist narrows its pool by a person location filter; null
   * when no checklist was saved. */
  readonly poolLocationFilter: boolean | null;
  /** A scan's own stop reason; `failed` when it never completed. */
  readonly stopReason: string | null;
  readonly pageCount: number | null;
  readonly scannedCount: number | null;
  readonly nearMissCount: number | null;
  readonly hiddenCount: number | null;
  /** Crust credits a scan spent on company facts alone (already inside
   * `crustCreditsUsed`). */
  readonly companyCreditsUsed: number | null;
  /** Rows a continuation carried in from its parent scan; null for any other
   * case. A continuation's own `scannedCount`, `pageCount` and credits count
   * only what it fetched itself, while its band counts cover the lineage. */
  readonly carriedCount: number | null;
  /** Why a continuation was not run: the parent's stop reason left nothing
   * more to find, it stored no usable cursor, or its Matches already met the
   * target. Null for every case that ran or is not a continuation. */
  readonly notApplicableReason:
    "no_cursor" | "pool_exhausted" | "target_already_met" | null;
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
    companyCreditsUsed: null,
    defaultedQuestionCount: null,
    definitionRequirement: null,
    hiddenCount: null,
    judgedCount: null,
    nearMissCount: null,
    notApplicableReason: null,
    pageCount: null,
    poolLocationFilter: null,
    providerCalls: null,
    questionCount: null,
    repairRoundUsed: null,
    scannedCount: null,
    specKind: null,
    stopReason: null,
    survivorCount: null,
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
  readonly crustCreditsUsed: number;
  readonly errorCategory: string | null;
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
  /** Whether the case stayed inside its token, tool-call and credit bounds.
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

/** `initial` is `execute`; `continuation` is the retry of the same cohort
 * once a failed first attempt (which consumed `execute`'s one-shot guard)
 * is on record -- mirroring A14's `continue` phase; `attempt` is every later
 * retry, each pinned to the failed evidence of the attempt before it;
 * `rehearsal` is the cheap iteration mode: a named subset of the cohort under
 * the same caps and ledgers on any clean commit, with no one-shot guard and no
 * predecessor, whose report is a scratch file and never evidence. */
export type SourcingCanaryPhase =
  "attempt" | "continuation" | "initial" | "rehearsal";

export interface SourcingCanaryPreflight {
  readonly backlogCount: number;
  readonly commit: string;
  readonly commitMatches: boolean;
  readonly context?: unknown;
  readonly crustCredentialVerified: boolean;
  readonly openAiCredentialVerified: boolean;
  /** The model each pinned prompt row dispatches. */
  readonly pinnedModels: readonly string[];
  /** Whether the predecessor attempt's evidence exists, is the exact
   * reviewed file (its SHA-256 pinned) and records `failed`. Read only for
   * the continuation and attempt phases; `execute` ignores it. */
  readonly predecessorVerified?: boolean;
  /** Whether this phase's own evidence file already exists: `execute`'s for
   * the initial phase, the continuation's or attempt's own otherwise. */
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
    crustCreditsUsed: 0,
    errorCategory,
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

/** Whether the case's own expected tool actually ran (or, for `null`,
 * that nothing did; for `free_lookup_only`, that nothing paid did) -- the one
 * semantic check this canary can make about a live model's tool choice
 * without guessing at its wording. */
function toolExpectationMet(
  expectedTool: SourcingCanaryExpectedTool,
  toolCounts: Readonly<Record<string, number>>,
): boolean {
  if (expectedTool === null) {
    return Object.values(toolCounts).every((count) => count === 0);
  }
  if (expectedTool === "free_lookup_only") {
    return Object.entries(toolCounts).every(
      ([name, count]) =>
        count === 0 || sourcingCanaryFreeLookupTools.includes(name),
    );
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
  if (acceptance.questionCount !== undefined) {
    const { max, min } = acceptance.questionCount;
    if (
      observed.specKind !== "none" ||
      observed.questionCount === null ||
      observed.questionCount < min ||
      observed.questionCount > max
    ) {
      return false;
    }
  }
  if (
    acceptance.savedSpec !== undefined &&
    observed.specKind !== acceptance.savedSpec
  ) {
    return false;
  }
  if (
    acceptance.definitionRequirement === true &&
    observed.definitionRequirement !== true
  ) {
    return false;
  }
  if (
    acceptance.poolLocationFilter === true &&
    observed.poolLocationFilter !== true
  ) {
    return false;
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
    acceptance.maxCrustCredits !== undefined &&
    invocation.crustCreditsUsed > acceptance.maxCrustCredits
  ) {
    return false;
  }
  if (acceptance.zeroProviderCalls === true) {
    if (observed.providerCalls !== 0 || invocation.crustCreditsUsed !== 0) {
      return false;
    }
  }
  if (acceptance.turnCompleted === true) {
    // A turn is complete when it ended without an error and either saved a
    // spec or asked a question bundle; a null-spec reply with no bundle
    // decided nothing.
    if (
      invocation.errorCategory !== null ||
      observed.specKind === null ||
      (observed.specKind === "none" && (observed.questionCount ?? 0) < 1)
    ) {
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
): Promise<SourcingCanaryReport> {
  if (mode === "preview") {
    return emptyReport("preview", authorization, []);
  }
  if (
    expectedCommit === null ||
    authorization.operator !== "workspace-owner" ||
    authorization.project !== "workflows-openai-project"
  ) {
    return emptyReport("blocked", authorization, ["authorization_missing"]);
  }

  const rehearsal = phase === "rehearsal";
  const reservation = sourcingCanaryReservationFor(cases);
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
    ...(!state.crustCredentialVerified ? ["crust_credential_unavailable"] : []),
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
      invocation.crustCreditsUsed <= item.crustCreditLimit;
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
          ? openAiUsageUsd(
              invocation.model,
              invocation.usage.inputTokens,
              invocation.usage.outputTokens,
              invocation.toolCounts["web_search"] ?? 0,
            )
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
