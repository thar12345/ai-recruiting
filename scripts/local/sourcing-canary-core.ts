/**
 * F14 (PRO-264). The pure engine behind `pnpm local:sourcing:canary`: a
 * sibling of `ai-account-canary-core.ts`, not an extension of it. That
 * core's report and reservation shapes are A14/A15-specific (Role/Company
 * Brain workflows, a single USD budget) and carry no notion of a Crust
 * credit budget; this module owns its own closed cohort, its own two-budget
 * reservation (OpenAI USD and Crust credits) and its own report shape, but
 * copies that core's proven control flow: preview is a pure, provider-free
 * dry run; execute walks the cohort sequentially, records after every case,
 * and stops on the first failure rather than spending further budget once
 * something is already wrong.
 */

export type SourcingCanaryCaseId =
  | "simple_turn"
  | "vague_resolve"
  | "vague_explore_values"
  | "vague_find_companies"
  | "vague_web_search"
  | "vague_preview_people"
  | "zero_result_repair"
  | "run_100_with_judgement";

/** The tool loop's own catalogue (`packages/contracts/src/sourcing-chat-tools.ts`)
 * plus a null case for a turn expected to use no tool at all. Semantic
 * acceptance for a turn case is exactly "this tool's own count is at least
 * one" (or, for `null`, "no tool was used") -- nothing here retries a case
 * whose expected tool the model chose not to use. */
export type SourcingCanaryExpectedTool =
  | "explore_values"
  | "find_companies"
  | "preview_people"
  | "resolve"
  | "web_search"
  | null;

export interface SourcingCanaryCasePlan {
  /** `sourcing_chat_turn` for every turn case; `sourcing_run_and_judgement`
   * for the one case that drives F6/F13 directly instead of a turn. */
  readonly capability: "sourcing_chat_turn" | "sourcing_run_and_judgement";
  /** Worst-case Crust credits this case's own tool budget could spend,
   * reserved before dispatch by `createSourcingCanaryCreditLedger` --
   * conservative, documented per-call estimates (see `sourcingCanaryCases`'s
   * own comment), not a live-priced figure: no pricing call is made by this
   * canary, live or otherwise. */
  readonly crustCreditLimit: number;
  readonly expectedTool: SourcingCanaryExpectedTool;
  readonly id: SourcingCanaryCaseId;
  readonly inputTokenLimit: number;
  readonly model: "gpt-5.6-luna" | "gpt-6-sol";
  readonly outputTokenLimit: number;
  readonly toolCallLimit: number;
}

/** Per-call worst-case Crust credits. Documented, conservative estimates:
 * this canary makes no pricing call (live or preview) to confirm them, and
 * its own admission ledger enforces the reservation regardless of what a
 * dispatched call actually reports back. */
export const sourcingCanaryPreviewPeopleWorstCaseCredits = 0.3;
// Twenty-five rows (the tool's own row cap) at 0.03 credit per result.
export const sourcingCanaryFindCompaniesWorstCaseCredits = 0.75;
export const sourcingCanaryRunSearchWorstCaseCredits = 3;

const turnToolCallLimit = 8; // sourcingChatToolMaximumCallsPerTurn
// Token bounds follow the adapters' own hard maxima rather than an expected
// figure, because usage is summed across rounds: a turn is at most four tool
// rounds plus a forced final round, each capped at 6,000 output tokens and
// replaying every prior round's items as input. A tighter bound would fail a
// healthy multi-round turn and end the one permitted execution early.
const turnMaximumRequests = 5;
const turnInputTokenLimit = turnMaximumRequests * 20_000;
const turnOutputTokenLimit = turnMaximumRequests * 6_000;
const turnMaximumWebSearches = 2; // sourcingChatToolMaximumWebSearchesPerTurn
const webSearchCallUsd = 0.01;
// Four batches, each retried locally up to three times
// (`sourcingJudgementBatchMaxAttempts`), at the judge's 16,000-token output cap.
const judgementMaximumRequests = 4 * 3;
const turnCreditLimit =
  3 * sourcingCanaryPreviewPeopleWorstCaseCredits +
  sourcingCanaryFindCompaniesWorstCaseCredits;

export const sourcingCanaryCases = Object.freeze([
  Object.freeze({
    capability: "sourcing_chat_turn",
    crustCreditLimit: turnCreditLimit,
    expectedTool: null,
    id: "simple_turn",
    inputTokenLimit: turnInputTokenLimit,
    model: "gpt-6-sol",
    outputTokenLimit: turnOutputTokenLimit,
    // The tools are offered on every turn, so the budget bound is the same;
    // `expectedTool: null` is what records whether the model used one.
    toolCallLimit: turnToolCallLimit,
  }),
  Object.freeze({
    capability: "sourcing_chat_turn",
    crustCreditLimit: turnCreditLimit,
    expectedTool: "resolve",
    id: "vague_resolve",
    inputTokenLimit: turnInputTokenLimit,
    model: "gpt-6-sol",
    outputTokenLimit: turnOutputTokenLimit,
    toolCallLimit: turnToolCallLimit,
  }),
  Object.freeze({
    capability: "sourcing_chat_turn",
    crustCreditLimit: turnCreditLimit,
    expectedTool: "explore_values",
    id: "vague_explore_values",
    inputTokenLimit: turnInputTokenLimit,
    model: "gpt-6-sol",
    outputTokenLimit: turnOutputTokenLimit,
    toolCallLimit: turnToolCallLimit,
  }),
  Object.freeze({
    capability: "sourcing_chat_turn",
    crustCreditLimit: turnCreditLimit,
    expectedTool: "find_companies",
    id: "vague_find_companies",
    inputTokenLimit: turnInputTokenLimit,
    model: "gpt-6-sol",
    outputTokenLimit: turnOutputTokenLimit,
    toolCallLimit: turnToolCallLimit,
  }),
  Object.freeze({
    capability: "sourcing_chat_turn",
    crustCreditLimit: turnCreditLimit,
    expectedTool: "web_search",
    id: "vague_web_search",
    inputTokenLimit: turnInputTokenLimit,
    model: "gpt-6-sol",
    outputTokenLimit: turnOutputTokenLimit,
    toolCallLimit: turnToolCallLimit,
  }),
  Object.freeze({
    capability: "sourcing_chat_turn",
    crustCreditLimit: turnCreditLimit,
    expectedTool: "preview_people",
    id: "vague_preview_people",
    inputTokenLimit: turnInputTokenLimit,
    model: "gpt-6-sol",
    outputTokenLimit: turnOutputTokenLimit,
    toolCallLimit: turnToolCallLimit,
  }),
  Object.freeze({
    capability: "sourcing_chat_turn",
    crustCreditLimit: turnCreditLimit,
    expectedTool: "preview_people",
    id: "zero_result_repair",
    inputTokenLimit: turnInputTokenLimit,
    model: "gpt-6-sol",
    outputTokenLimit: turnOutputTokenLimit,
    toolCallLimit: turnToolCallLimit,
  }),
  Object.freeze({
    capability: "sourcing_run_and_judgement",
    crustCreditLimit: sourcingCanaryRunSearchWorstCaseCredits,
    expectedTool: null,
    id: "run_100_with_judgement",
    // Four judgement batches of twenty-five profiles each; the search call
    // itself carries no token cost.
    inputTokenLimit: judgementMaximumRequests * 40_000,
    model: "gpt-5.6-luna",
    outputTokenLimit: judgementMaximumRequests * 16_000,
    toolCallLimit: 0,
  }),
] as const satisfies readonly SourcingCanaryCasePlan[]);

const gpt56LunaPrice = Object.freeze({
  input: 0.2,
  output: 1.2,
}); // USD per 1M tokens; short-context pricing only, every case here is well
// under the long-context threshold every other local canary uses.

// S1 (PRO-300): prompt v9 retired v8's gpt-5.6-luna for every sourcing_chat_turn
// case, so this cohort now prices two models. Documented, conservative
// estimates like gpt56LunaPrice above -- this canary makes no pricing call
// (live or preview) to confirm either, and never prices below the model it
// actually dispatches.
const gpt6SolPrice = Object.freeze({
  input: 0.25,
  output: 1.5,
}); // USD per 1M tokens; short-context pricing only, same rationale as above.

function openAiPriceOf(
  model: SourcingCanaryCasePlan["model"],
): Readonly<{ input: number; output: number }> {
  return model === "gpt-6-sol" ? gpt6SolPrice : gpt56LunaPrice;
}

function openAiUsdWorstCase(cases: readonly SourcingCanaryCasePlan[]): number {
  return cases.reduce((sum, item) => {
    const price = openAiPriceOf(item.model);
    return (
      sum +
      (item.inputTokenLimit * price.input +
        item.outputTokenLimit * price.output) /
        1_000_000 +
      (item.capability === "sourcing_chat_turn"
        ? turnMaximumWebSearches * webSearchCallUsd
        : 0)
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

export const sourcingCanaryOpenAiUsdCap = 10;
export const sourcingCanaryCrustCreditsCap = 15;

export interface SourcingCanaryReservation {
  readonly crustCreditsCap: number;
  readonly crustCreditsWorstCase: number;
  readonly openAiUsdCap: number;
  readonly openAiUsdWorstCase: number;
}

export const sourcingCanaryReservation: SourcingCanaryReservation =
  Object.freeze({
    crustCreditsCap: sourcingCanaryCrustCreditsCap,
    crustCreditsWorstCase: crustCreditsWorstCase(sourcingCanaryCases),
    openAiUsdCap: sourcingCanaryOpenAiUsdCap,
    openAiUsdWorstCase: Number(
      openAiUsdWorstCase(sourcingCanaryCases).toFixed(6),
    ),
  });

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
   * whether it was admitted. Never refunded: a canary run reserves
   * conservatively once per call and never re-credits itself mid-run, the
   * same discipline `docs/plans/immutable-meandering-summit.md` names as
   * "the product's own admission seam." */
  readonly reserveSearchCall: (worstCaseCredits: number) => boolean;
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

/** One case's raw outcome, as the invoker returns it. Metadata only: no
 * message, spec, criterion text, company/person name, URL or raw provider
 * error may ever appear on this shape -- the evidence writer trusts that
 * boundary rather than re-sanitizing it. */
export interface SourcingCanaryInvocation {
  readonly crustCreditsUsed: number;
  readonly errorCategory: string | null;
  readonly matchCount: number | null;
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

export interface SourcingCanaryPreflight {
  readonly backlogCount: number;
  readonly commit: string;
  readonly commitMatches: boolean;
  readonly context?: unknown;
  readonly crustCredentialVerified: boolean;
  readonly openAiCredentialVerified: boolean;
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
): SourcingCanaryReport {
  return Object.freeze({
    authorization,
    blockers: Object.freeze(blockers),
    cases: Object.freeze([]),
    commit,
    completedAt: null,
    reservation: sourcingCanaryReservation,
    startedAt: null,
    status,
  });
}

function failedInvocation(): SourcingCanaryInvocation {
  return Object.freeze({
    crustCreditsUsed: 0,
    errorCategory: "provider_failure",
    matchCount: null,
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

function cost(
  model: SourcingCanaryCasePlan["model"],
  inputTokens: number,
  outputTokens: number,
  webSearches: number,
): number {
  const price = openAiPriceOf(model);
  return (
    (inputTokens * price.input + outputTokens * price.output) / 1_000_000 +
    webSearches * webSearchCallUsd
  );
}

/** Whether the case's own expected tool actually ran (or, for `null`,
 * that nothing did) -- the one semantic check this canary can make about a
 * live model's tool choice without guessing at its wording. */
function toolExpectationMet(
  expectedTool: SourcingCanaryExpectedTool,
  toolCounts: Readonly<Record<string, number>>,
): boolean {
  if (expectedTool === null) {
    return Object.values(toolCounts).every((count) => count === 0);
  }
  return (toolCounts[expectedTool] ?? 0) >= 1;
}

export async function runSourcingCanary(
  mode: "execute" | "preview",
  expectedCommit: string | null,
  authorization: SourcingCanaryReport["authorization"],
  dependencies: SourcingCanaryDependencies,
  cases: readonly SourcingCanaryCasePlan[] = sourcingCanaryCases,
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

  const state = await dependencies.preflight();
  const blockers = [
    ...(!state.targetVerified ? ["target_unverified"] : []),
    ...(!state.commitMatches || state.commit !== expectedCommit
      ? ["commit_mismatch"]
      : []),
    ...(state.backlogCount !== 0 ? ["sourcing_backlog_present"] : []),
    ...(!state.promptsVerified ? ["prompt_mismatch"] : []),
    ...(!state.openAiCredentialVerified
      ? ["openai_credential_unavailable"]
      : []),
    ...(!state.crustCredentialVerified ? ["crust_credential_unavailable"] : []),
    ...(state.priorExecution ? ["cohort_already_attempted"] : []),
    ...(state.context === undefined ? ["preflight_incomplete"] : []),
  ];
  if (blockers.length > 0) {
    return emptyReport("blocked", authorization, blockers, state.commit);
  }

  let current: SourcingCanaryReport = Object.freeze({
    ...emptyReport("running", authorization, [], state.commit),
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
    let invocation: SourcingCanaryInvocation;
    try {
      invocation = await invoke(item.id);
    } catch {
      invocation = failedInvocation();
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
      caseId: item.id,
      elapsedMs,
      estimatedCostUsd:
        invocation.usage.status === "reported"
          ? cost(
              item.model,
              invocation.usage.inputTokens,
              invocation.usage.outputTokens,
              invocation.toolCounts["web_search"] ?? 0,
            )
          : null,
      semanticAccepted:
        invocation.semanticAccepted && withinBounds && expectationMet,
    });
    // A model that chose a different tool is a finding about quality, not a
    // budget or safety failure: it is recorded and the cohort continues, so
    // one tool choice cannot cost the only permitted execution its latency
    // measurements. Everything else stops the run.
    const safeToContinue =
      invocation.errorCategory === null &&
      invocation.schemaAccepted &&
      invocation.semanticAccepted &&
      withinBounds;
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
    status: current.cases.every((item) => item.semanticAccepted)
      ? "passed"
      : "failed",
  });
  await dependencies.record(current, false);
  return current;
}
