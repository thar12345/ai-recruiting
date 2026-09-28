import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import {
  collectEmployerCompanyIds,
  evaluateSourcingChecklist,
  runSourcingChatTurn,
  runSourcingJudgementBatchWithRetries,
  runSourcingRun,
  setSourcingChecklistAllowance,
  type CompanyFactsClockPort,
  type CompanyFactsProviderPort,
  type CompleteSourcingChatTurnCommand,
  type SettleSourcingJudgementBatchCommand,
  type SourcingChatAgentPort,
  type SourcingChatRecentTurn,
  type SourcingChatTurnClaim,
  type SourcingChatTurnPort,
  type SourcingChatTurnSourceLine,
  type SourcingExploreValuesPort,
  type SourcingFindCompaniesPort,
  type SourcingJudgementBatchCriterion,
  type SourcingJudgementBatchRow,
  type SourcingPeoplePreviewPort,
  type SourcingProfileJudgePort,
  type SourcingResolvePort,
  type SourcingRunEvaluationPort,
  type SourcingRunPort,
  type SourcingRunScoredRow,
  type SourcingRunSearchPort,
} from "@provena/application";
import {
  forEachSourcingChecklistPredicate,
  isSourcingChecklistSpec,
  sourcingChatEstimateSampleSize,
  sourcingChecklistJudgementCriteria,
  sourcingSearchSpecSchema,
  type SourcingChatQuestion,
  type SourcingChatResolvedAnswer,
  type SourcingChecklistEvidence,
  type SourcingChecklistSpec,
  type SourcingSignalScores,
} from "@provena/contracts";

import { writeCanaryEvidenceFile } from "./ai-account-canary.js";
import {
  answerSourcingChatQuestions,
  composeAnsweredMessage,
} from "./sourcing-canary-answers.js";
import {
  createSourcingCanaryCreditLedger,
  emptySourcingCanaryObservations,
  runSourcingCanary,
  sourcingCanaryCases,
  sourcingCanaryEstimateSampleWorstCaseCredits,
  sourcingCanaryFindCompaniesWorstCaseCredits,
  sourcingCanaryPreviewPeopleWorstCaseCredits,
  sourcingCanaryRunSearchWorstCaseCredits,
  sourcingCanaryScanCreditCap,
  sourcingChatTurnSchemaVersion,
  type SourcingCanaryCaseId,
  type SourcingCanaryCasePlan,
  type SourcingCanaryCreditLedger,
  type SourcingCanaryDependencies,
  type SourcingCanaryInvocation,
  type SourcingCanaryObservations,
  type SourcingCanaryReport,
} from "./sourcing-canary-core.js";
import {
  createInMemoryRescore,
  createInMemoryScanRun,
  runInMemoryRescore,
  runInMemoryScan,
  type InMemoryScanRow,
} from "./sourcing-canary-scan.js";
import {
  collectSourcingCanaryPreflight,
  localSourcingCanaryEvidencePath,
  sourcingCanaryPromptPins,
  type SourcingCanaryContext,
  type SourcingCanaryPromptRow,
} from "./sourcing-canary-system.js";
import {
  composeLocalCompanyFacts,
  createLocalCompanyFactsProvider,
  systemCompanyFactsClock,
  type InMemoryCompanyFactsStore,
  type LocalCompanyFacts,
} from "./sourcing-local-company-facts.js";
import type { LocalSourcingChatTools } from "./sourcing-local-tools.js";

/**
 * F14 (PRO-264). Mirrors A15 (`ai-account-canary.ts`): real provider
 * adapters (OpenAI, Crust) driven through the real application use cases
 * (`runSourcingChatTurn`, `runSourcingRun`, `runSourcingJudgementBatchWithRetries`)
 * against inline, frozen in-memory ports with `unreachable` stubs, so nothing
 * is written to PostgreSQL. Only `preview` (the default) is safe to run
 * without a reviewed go-ahead; `execute` makes real, billed provider calls.
 *
 * `writeCanaryEvidenceFile` and `readLocalAiCanaryCredential` (via
 * `sourcing-canary-system.ts`) are the two pieces this canary reuses from
 * the A14/A15 lane rather than re-implementing, per the plan; every other
 * preflight and wiring piece here is this canary's own, because its cohort,
 * budgets and report shape are not A14/A15's. All provider adapter modules
 * are reached only through a dynamic `import()` inside the function that
 * actually needs one (never at this module's top level, and never in
 * `preview` mode): `@provena/integrations/*` and `@provena/config/crust-probe`
 * begin with `import "server-only"`, which throws unconditionally outside
 * `--conditions=react-server`, and this module must stay loadable under
 * plain `tsx --test` for its own tests.
 */

/**
 * The provider-facing constructors every case reaches its providers through.
 * `systemProviders` builds the real OpenAI and Crust adapters, each behind a
 * dynamic `import()` -- `@provena/integrations/*` begins with
 * `import "server-only"`, which throws unconditionally outside
 * `--conditions=react-server`, and this module must stay loadable under plain
 * `tsx --test`. The seam exists so the canary's own case logic (dependent
 * state, answered bundles, scans, rescores, judgement) is tested end to end
 * against fakes with no provider call.
 */
export interface SourcingCanaryProviders {
  readonly chatAgent: (
    apiKey: string,
    onRound: (milliseconds: number) => void,
  ) => Promise<SourcingChatAgentPort>;
  readonly chatTools: (apiKey: string) => Promise<LocalSourcingChatTools>;
  readonly companyFactsClock: CompanyFactsClockPort;
  readonly companyFactsProvider: (
    apiKey: string,
  ) => Promise<CompanyFactsProviderPort>;
  readonly profileJudge: (
    apiKey: string,
    onRound: (milliseconds: number) => void,
  ) => Promise<SourcingProfileJudgePort>;
  readonly runSearch: (apiKey: string) => Promise<SourcingRunSearchPort>;
}

/** Times each round trip to the model without ever touching its content. */
function timedSender<Body, Options, Response>(
  sender: {
    create: (body: Body, options: Options) => Promise<Response>;
  },
  onRound: (milliseconds: number) => void,
): { create: (body: Body, options: Options) => Promise<Response> } {
  return {
    create: async (body, options) => {
      const before = Date.now();
      try {
        return await sender.create(body, options);
      } finally {
        onRound(Date.now() - before);
      }
    },
  };
}

export const systemSourcingCanaryProviders: SourcingCanaryProviders = {
  chatAgent: async (apiKey, onRound) => {
    const {
      createOpenAISourcingChatAgentFromSender,
      createOpenAISourcingChatSender,
    } = await import("@provena/integrations/sourcing-chat/openai");
    return createOpenAISourcingChatAgentFromSender(
      timedSender(createOpenAISourcingChatSender(apiKey), onRound),
    );
  },
  chatTools: async (apiKey) => {
    const { createLocalSourcingChatTools } =
      await import("./sourcing-local-tools.js");
    return createLocalSourcingChatTools(apiKey);
  },
  companyFactsClock: systemCompanyFactsClock,
  companyFactsProvider: (apiKey) => createLocalCompanyFactsProvider(apiKey),
  profileJudge: async (apiKey, onRound) => {
    const {
      createOpenAISourcingProfileJudgeFromSender,
      createOpenAISourcingProfileJudgeSender,
    } = await import("@provena/integrations/sourcing-judgement/openai");
    return createOpenAISourcingProfileJudgeFromSender(
      timedSender(createOpenAISourcingProfileJudgeSender(apiKey), onRound),
    );
  },
  runSearch: async (apiKey) => {
    const { createLocalSourcingRunSearch } =
      await import("./sourcing-local-tools.js");
    return createLocalSourcingRunSearch(apiKey);
  },
};

// ---------------------------------------------------------------------------
// Instrumentation: wraps the real ports so the evidence can carry per-tool
// timing and counts without ever touching the message, spec, or profile
// content flowing through them.
// ---------------------------------------------------------------------------

type ToolName =
  | "estimate_checklist"
  | "explore_values"
  | "find_companies"
  | "preview_people"
  | "resolve";

interface Instrumentation {
  readonly perToolMs: number[];
  readonly toolCounts: Record<string, number>;
}

function newInstrumentation(): Instrumentation {
  return { perToolMs: [], toolCounts: {} };
}

function recordTool(
  instrumentation: Instrumentation,
  name: ToolName,
  ms: number,
): void {
  instrumentation.perToolMs.push(ms);
  instrumentation.toolCounts[name] =
    (instrumentation.toolCounts[name] ?? 0) + 1;
}

function instrumentedResolve(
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

function instrumentedExplore(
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
function creditGatedPreview(
  inner: SourcingPeoplePreviewPort,
  ledger: ReturnType<typeof createSourcingCanaryCreditLedger>,
  instrumentation: Instrumentation,
  onCreditsMilli: (creditsMilli: number) => void,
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
      return outcome;
    },
  });
}

function creditGatedFindCompanies(
  inner: SourcingFindCompaniesPort,
  ledger: ReturnType<typeof createSourcingCanaryCreditLedger>,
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

// ---------------------------------------------------------------------------
// The in-memory `SourcingChatTurnPort`. One instance per case: a canary run
// never reuses a claim across cases, exactly like `ai-account-canary.ts`'s
// own per-case in-memory database objects.
// ---------------------------------------------------------------------------

const unreachable = async (): Promise<never> => {
  throw new Error("Unused sourcing canary operation.");
};

type TurnFixture = Readonly<{
  companyName: string;
  message: string;
  roleBrainItems: readonly SourcingChatTurnSourceLine[];
  roleTitle: string;
}>;

function turnClaim(
  fixture: TurnFixture,
  prompt: SourcingCanaryPromptRow,
  jobId: string,
  conversation: TurnConversation,
): SourcingChatTurnClaim {
  return Object.freeze({
    aiRunId: randomUUID(),
    answers: conversation.answers,
    baseSpec: null,
    baseVersionEstimated: false,
    baseVersionId: null,
    claimToken: randomUUID(),
    companyId: randomUUID(),
    companyName: fixture.companyName,
    jobId,
    memberMessage: conversation.message ?? fixture.message,
    model: prompt.model,
    outputSchema: prompt.outputSchema,
    promptTemplate: prompt.promptTemplate,
    promptVersionId: prompt.id,
    reasoningEffort: prompt.reasoningEffort,
    recentTurns: conversation.recentTurns,
    roleId: randomUUID(),
    roleTitle: fixture.roleTitle,
    schemaVersion: sourcingChatTurnSchemaVersion,
    sources: fixture.roleBrainItems,
    strategyId: null,
    turnId: randomUUID(),
  });
}

/** What precedes a turn: earlier turns of the same Role and, for an answered
 * bundle, this turn's own resolved answers and the message the request door
 * composes from them. */
type TurnConversation = Readonly<{
  answers: readonly SourcingChatResolvedAnswer[] | null;
  message: string | null;
  recentTurns: readonly SourcingChatRecentTurn[];
}>;

const firstTurn: TurnConversation = Object.freeze({
  answers: null,
  message: null,
  recentTurns: Object.freeze([]),
});

function createCanaryChatTurnPort(
  claim: SourcingChatTurnClaim,
  jobId: string,
): SourcingChatTurnPort & {
  readonly completion: () => CompleteSourcingChatTurnCommand | undefined;
  readonly failure: () => Readonly<{ errorCode: string }> | undefined;
} {
  let completion: CompleteSourcingChatTurnCommand | undefined;
  let failure: Readonly<{ errorCode: string }> | undefined;
  return {
    admitSourcingChatLookup: async () =>
      Object.freeze({ outcome: "admitted" as const }),
    claimSourcingChatTurn: async (requestedJobId: string) =>
      requestedJobId === jobId
        ? Object.freeze({ claim, outcome: "claimed" as const })
        : Object.freeze({ outcome: "not_found" as const }),
    completeSourcingChatTurn: async (command) => {
      completion = command;
      return Object.freeze({
        outcome: "completed" as const,
        resultVersionId: command.spec === null ? null : randomUUID(),
        strategyId: null,
        turnId: claim.turnId,
        versionNumber: command.spec === null ? null : 1,
      });
    },
    completion: () => completion,
    deadLetterSourcingChatTurn: unreachable,
    failSourcingChatTurn: async (command) => {
      failure = Object.freeze({ errorCode: command.errorCode });
      return Object.freeze({ outcome: "failed" as const });
    },
    failure: () => failure,
    recordSourcingChatTurnProgress: async () =>
      Object.freeze({ outcome: "recorded" as const }),
    requestSourcingChatTurn: unreachable,
  };
}

/** F12 (PRO-262). A `web_search` round is invisible to any of the four
 * function-tool ports; the only durable signal a canary can read back is the
 * completed turn's own persisted `webSources`. */
function toolCountsWithWebSearch(
  instrumentation: Instrumentation,
  webSourceCount: number,
): Readonly<Record<string, number>> {
  return Object.freeze({
    ...instrumentation.toolCounts,
    ...(webSourceCount > 0 ? { web_search: 1 } : {}),
  });
}

function safeErrorCategory(code: string): string {
  if (/credit|quota/u.test(code)) return "credits";
  if (/rate/u.test(code)) return "rate_limit";
  if (/timeout/u.test(code)) return "timeout";
  if (/refus/u.test(code)) return "refusal";
  if (/invalid/u.test(code)) return "invalid_output";
  if (/config|credential/u.test(code)) return "configuration";
  return "provider_failure";
}

interface TurnExecution {
  /** The last turn's completed command, or undefined when it never
   * completed. */
  readonly completion: CompleteSourcingChatTurnCommand | undefined;
  readonly crustCreditsUsedMilli: number;
  readonly errorCategory: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly perRoundModelMs: readonly number[];
  readonly perToolMs: readonly number[];
  readonly toolCallCount: number;
  readonly toolCounts: Readonly<Record<string, number>>;
  /** False when a turn ended without a usage figure to report. */
  readonly usageReported: boolean;
}

/**
 * One real sourcing chat turn: the real OpenAI adapter and Crust tool ports
 * driven through `runSourcingChatTurn` against the in-memory turn port.
 * `companyFacts` is offered only to the checklist cases, which is what
 * switches `estimate_checklist` on; the F4-F13 cases pass null and keep the
 * tool set they were reviewed with.
 */
async function executeTurn(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  fixture: TurnFixture,
  ledger: SourcingCanaryCreditLedger,
  companyFacts: LocalCompanyFacts | null,
  conversation: TurnConversation,
): Promise<TurnExecution> {
  const jobId = randomUUID();
  const claim = turnClaim(fixture, context.turnPrompt, jobId, conversation);
  const port = createCanaryChatTurnPort(claim, jobId);
  const instrumentation = newInstrumentation();
  let crustCreditsUsedMilli = 0;
  // The estimate's company-facts spend reaches Crust through the company
  // provider, not a tool port, so this turn's share is the bundle's own
  // reported spend before and after (a chain's second turn shares the bundle).
  const companyCreditsBefore =
    companyFacts?.counters.reportedCreditsMilli() ?? 0;
  const rawTools = await providers.chatTools(context.crustApiKey);
  const tools = Object.freeze({
    // S4 (PRO-304): `estimate_checklist` is offered only with a company-facts
    // bundle, exactly as an unconfigured deployable leaves it off.
    companyFacts: companyFacts === null ? null : companyFacts.ports,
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
    ),
    resolve: instrumentedResolve(rawTools.resolve, instrumentation),
  });

  const perRoundModelMs: number[] = [];
  const agent = await providers.chatAgent(context.openAiApiKey, (ms) =>
    perRoundModelMs.push(ms),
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
  const errorCategory =
    result?.outcome === "completed" || result?.outcome === "unchanged"
      ? null
      : safeErrorCategory(failure?.errorCode ?? "provider_failure");

  return Object.freeze({
    completion,
    crustCreditsUsedMilli,
    errorCategory,
    inputTokens: completion?.inputTokenCount ?? 0,
    outputTokens: completion?.outputTokenCount ?? 0,
    perRoundModelMs: Object.freeze(perRoundModelMs),
    perToolMs: Object.freeze(instrumentation.perToolMs),
    toolCallCount: result?.toolCallCount ?? 0,
    toolCounts: toolCountsWithWebSearch(
      instrumentation,
      completion?.webSources.length ?? 0,
    ),
    usageReported: completion !== undefined,
  });
}

/** Two consecutive turns of one case, reported as one: spend and usage add,
 * the first error wins, and the completion is the later turn's. */
function mergeExecutions(
  first: TurnExecution,
  second: TurnExecution,
): TurnExecution {
  const toolCounts: Record<string, number> = { ...first.toolCounts };
  for (const [name, count] of Object.entries(second.toolCounts)) {
    toolCounts[name] = (toolCounts[name] ?? 0) + count;
  }
  return Object.freeze({
    completion: second.completion,
    crustCreditsUsedMilli:
      first.crustCreditsUsedMilli + second.crustCreditsUsedMilli,
    errorCategory: first.errorCategory ?? second.errorCategory,
    inputTokens: first.inputTokens + second.inputTokens,
    outputTokens: first.outputTokens + second.outputTokens,
    perRoundModelMs: Object.freeze([
      ...first.perRoundModelMs,
      ...second.perRoundModelMs,
    ]),
    perToolMs: Object.freeze([...first.perToolMs, ...second.perToolMs]),
    toolCallCount: first.toolCallCount + second.toolCallCount,
    toolCounts: Object.freeze(toolCounts),
    usageReported: first.usageReported && second.usageReported,
  });
}

function turnInvocation(
  context: SourcingCanaryContext,
  execution: TurnExecution,
  observations: SourcingCanaryObservations = emptySourcingCanaryObservations(),
): SourcingCanaryInvocation {
  return Object.freeze({
    crustCreditsUsed: execution.crustCreditsUsedMilli / 1000,
    errorCategory: execution.errorCategory,
    matchCount: null,
    model: context.turnPrompt.model,
    observations,
    perRoundModelMs: execution.perRoundModelMs,
    perToolMs: execution.perToolMs,
    schemaAccepted: execution.errorCategory === null,
    semanticAccepted: execution.errorCategory === null,
    tierHistogram: null,
    toolCounts: execution.toolCounts,
    usage: Object.freeze({
      inputTokens: execution.inputTokens,
      outputTokens: execution.outputTokens,
      status: execution.usageReported
        ? ("reported" as const)
        : ("unknown" as const),
      toolCalls: execution.toolCallCount,
    }),
  });
}

function planOf(caseId: SourcingCanaryCaseId): SourcingCanaryCasePlan {
  const plan = sourcingCanaryCases.find((item) => item.id === caseId);
  if (plan === undefined) throw new Error(`Unknown sourcing canary case.`);
  return plan;
}

async function invokeTurnCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  fixture: TurnFixture,
  caseId: SourcingCanaryCaseId,
): Promise<SourcingCanaryInvocation> {
  const ledger = createSourcingCanaryCreditLedger(
    planOf(caseId).crustCreditLimit,
  );
  const execution = await executeTurn(
    context,
    providers,
    fixture,
    ledger,
    null,
    firstTurn,
  );
  return turnInvocation(context, execution);
}

// ---------------------------------------------------------------------------
// `run_100_with_judgement`: F6's run and F13's judgement, driven directly --
// not through a turn -- against a fixed, hand-written spec with one
// judgement criterion.
// ---------------------------------------------------------------------------

const runCaseSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze(["Account Executive"]),
    }),
  ]),
  ranking: Object.freeze([
    Object.freeze({
      companyIds: null,
      kind: "judgement",
      max: null,
      min: null,
      signal: null,
      text: "Sold into finance or fintech teams.",
      values: null,
      weight: "medium",
    }),
  ]),
  sort: "stable",
});

const runCaseBatchSize = 100;
const runCaseJudgementBatchRowCount = 25;

function createCanaryRunPort(
  jobId: string,
  runId: string,
): SourcingRunPort & {
  readonly creditsUsedMilli: () => number | null;
  readonly rows: () => readonly Readonly<{
    id: string;
    row: SourcingRunScoredRow;
  }>[];
} {
  const persisted: Readonly<{ id: string; row: SourcingRunScoredRow }>[] = [];
  let creditsUsedMilli: number | null = null;
  return {
    claimSourcingRun: async (requestedJobId: string) =>
      requestedJobId === jobId
        ? Object.freeze({
            claim: Object.freeze({
              claimToken: randomUUID(),
              companyId: randomUUID(),
              jobId,
              requestedBatchSize: runCaseBatchSize,
              roleId: randomUUID(),
              runId,
              specJson: runCaseSpec,
            }),
            outcome: "claimed" as const,
          })
        : Object.freeze({ outcome: "not_found" as const }),
    completeSourcingRun: async (command) => {
      creditsUsedMilli = command.creditsUsedMilli;
      return Object.freeze({
        netNewCount: command.returnedCount - command.quarantinedCount,
        outcome: "evaluating" as const,
        runId,
      });
    },
    creditsUsedMilli: () => creditsUsedMilli,
    deadLetterSourcingRun: unreachable,
    failSourcingRun: unreachable,
    loadSourcingRunResultsPage: unreachable,
    persistSourcingRunChunk: async (command) => {
      for (const row of command.rows) {
        persisted.push(Object.freeze({ id: randomUUID(), row }));
      }
      return Object.freeze({
        identityConflictCount: 0,
        outcome: "persisted" as const,
        persistedCount: command.rows.length,
        runDuplicateCount: 0,
      });
    },
    requestSourcingRun: unreachable,
    requestSourcingRunRescore: unreachable,
    rows: () => Object.freeze([...persisted]),
  };
}

/** One row an offline judgement batch holds. A checklist row also carries
 * what the code evaluation staged for it (`provisional`): the evidence, band
 * and score the judge worker's `begin_sourcing_judgement_batch` would read
 * back from `code_checklist_evidence_json`. */
export interface CanaryEvaluationEntry {
  readonly id: string;
  readonly provisional?: Readonly<{
    band: "hidden" | "match" | "near_miss";
    evidence: SourcingChecklistEvidence;
    matchScore: number | null;
    signalScores: SourcingSignalScores;
  }>;
  readonly row: SourcingRunScoredRow;
}

export function createCanaryRunEvaluationPort(
  jobId: string,
  runId: string,
  criteria: readonly SourcingJudgementBatchCriterion[],
  batches: readonly (readonly CanaryEvaluationEntry[])[],
  prompt: SourcingCanaryPromptRow,
  options: Readonly<{ runKind?: "checklist" | "legacy" }> = {},
): SourcingRunEvaluationPort & {
  readonly settlements: () => readonly SettleSourcingJudgementBatchCommand[];
} {
  const runKind = options.runKind ?? "legacy";
  const settlements: SettleSourcingJudgementBatchCommand[] = [];
  const scored = new Set<string>();
  const attempts = new Map<number, number>();
  const claims = new Map<
    number,
    Readonly<{ aiRunId: string; claimToken: string }>
  >();
  const settledClaims = new Map<
    string,
    Readonly<{ command: string; scoredCount: number }>
  >();
  return {
    beginSourcingJudgementBatch: async (command) => {
      if (command.jobId !== jobId) {
        return Object.freeze({ outcome: "stale" as const });
      }
      const batch = batches[command.batchIndex];
      if (batch === undefined)
        return Object.freeze({ outcome: "stale" as const });
      const unresolved = batch.filter((entry) => !scored.has(entry.id));
      if (unresolved.length === 0) {
        return Object.freeze({ outcome: "already_scored" as const });
      }
      if (claims.has(command.batchIndex)) {
        return Object.freeze({ outcome: "busy" as const });
      }
      const attemptNumber = (attempts.get(command.batchIndex) ?? 0) + 1;
      if (attemptNumber > 3) {
        return Object.freeze({ outcome: "retry_exhausted" as const });
      }
      attempts.set(command.batchIndex, attemptNumber);
      const aiRunId = randomUUID();
      const claimToken = randomUUID();
      claims.set(command.batchIndex, { aiRunId, claimToken });
      const rows: SourcingJudgementBatchRow[] = unresolved.map((entry) =>
        Object.freeze({
          codeChecklistEvidence: entry.provisional?.evidence ?? null,
          profileJson: entry.row.profileJson,
          provisionalBand: entry.provisional?.band ?? null,
          provisionalMatchScore: entry.provisional?.matchScore ?? null,
          resultId: entry.id,
          signalScoresJson:
            entry.provisional?.signalScores ?? entry.row.signalScores,
        }),
      );
      return Object.freeze({
        aiRunId,
        attemptNumber,
        claimToken,
        criteria,
        model: prompt.model,
        outcome: "claimed" as const,
        outputSchemaJson: prompt.outputSchema,
        promptTemplate: prompt.promptTemplate,
        reasoningEffort: prompt.reasoningEffort,
        rows: Object.freeze(rows),
        runKind,
      });
    },
    beginSourcingRunEvaluation: unreachable,
    settleSourcingJudgementBatch: async (command) => {
      if (command.jobId !== jobId) {
        return Object.freeze({ outcome: "stale" as const, scoredCount: null });
      }
      const key = `${command.batchIndex}:${command.aiRunId}:${command.claimToken}`;
      const serialized = JSON.stringify(command);
      const replay = settledClaims.get(key);
      if (replay !== undefined) {
        return Object.freeze({
          outcome:
            replay.command === serialized
              ? ("replayed" as const)
              : ("stale" as const),
          scoredCount:
            replay.command === serialized ? replay.scoredCount : null,
        });
      }
      const claim = claims.get(command.batchIndex);
      const batch = batches[command.batchIndex];
      if (
        claim === undefined ||
        batch === undefined ||
        claim.aiRunId !== command.aiRunId ||
        claim.claimToken !== command.claimToken ||
        command.diagnostics.expectedCount !==
          batch.filter((entry) => !scored.has(entry.id)).length ||
        command.diagnostics.validCount !== command.rows.length ||
        command.diagnostics.missingCount !==
          command.diagnostics.expectedCount - command.rows.length ||
        (command.errorCode === null &&
          command.diagnostics.missingCount !== 0) ||
        new Set(command.rows.map((row) => row.resultId)).size !==
          command.rows.length ||
        command.rows.some(
          (row) =>
            !batch.some((entry) => entry.id === row.resultId) ||
            scored.has(row.resultId),
        )
      ) {
        return Object.freeze({ outcome: "stale" as const, scoredCount: null });
      }
      settlements.push(command);
      for (const row of command.rows) scored.add(row.resultId);
      claims.delete(command.batchIndex);
      settledClaims.set(key, {
        command: serialized,
        scoredCount: command.rows.length,
      });
      return Object.freeze({
        outcome: "settled" as const,
        scoredCount: command.rows.length,
      });
    },
    settlements: () => Object.freeze([...settlements]),
    finalizeSourcingRunEvaluation: async (requestedJobId) => {
      if (requestedJobId !== jobId) {
        return Object.freeze({
          eligibleCount: null,
          outcome: "not_found" as const,
          runId: null,
          scoredCount: null,
        });
      }
      if (claims.size > 0) {
        return Object.freeze({
          eligibleCount: batches.reduce((sum, batch) => sum + batch.length, 0),
          outcome: "busy" as const,
          runId,
          scoredCount: scored.size,
        });
      }
      const eligibleCount = batches.reduce(
        (sum, batch) => sum + batch.length,
        0,
      );
      return Object.freeze({
        eligibleCount,
        outcome:
          scored.size === eligibleCount
            ? ("completed" as const)
            : ("failed" as const),
        runId,
        scoredCount: scored.size,
      });
    },
  };
}

async function invokeRunCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
): Promise<SourcingCanaryInvocation> {
  const jobId = randomUUID();
  const runId = randomUUID();
  const search = await providers.runSearch(context.crustApiKey);
  const port = createCanaryRunPort(jobId, runId);
  const clock = { now: () => new Date() };

  const runOutcome = await runSourcingRun(port, search, jobId, clock);
  if (runOutcome.outcome !== "completed") {
    return Object.freeze({
      crustCreditsUsed: (port.creditsUsedMilli() ?? 0) / 1000,
      errorCategory: "provider_failure",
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

  const rows = port.rows();
  const batches: (readonly Readonly<{
    id: string;
    row: SourcingRunScoredRow;
  }>[])[] = [];
  for (
    let index = 0;
    index < rows.length;
    index += runCaseJudgementBatchRowCount
  ) {
    batches.push(rows.slice(index, index + runCaseJudgementBatchRowCount));
  }

  const criteria: SourcingJudgementBatchCriterion[] = [
    Object.freeze({
      requirementId: null,
      role: "preference" as const,
      strategyCriterionId: randomUUID(),
      text: runCaseSpec.ranking[0]!.text,
      weight: runCaseSpec.ranking[0]!.weight as "high" | "low" | "medium",
    }),
  ];
  const evaluationPort = createCanaryRunEvaluationPort(
    jobId,
    runId,
    criteria,
    batches,
    context.profileJudgementPrompt,
  );

  const perRoundModelMs: number[] = [];
  const judge = await providers.profileJudge(context.openAiApiKey, (ms) =>
    perRoundModelMs.push(ms),
  );

  await Promise.all(
    batches.map((_batch, batchIndex) =>
      runSourcingJudgementBatchWithRetries(
        evaluationPort,
        judge,
        jobId,
        batchIndex,
      ),
    ),
  );

  const settlements = evaluationPort.settlements();
  const finalization =
    await evaluationPort.finalizeSourcingRunEvaluation(jobId);
  const tierHistogram: Record<string, number> = {};
  let inputTokens = 0;
  let outputTokens = 0;
  let scoredCount = 0;
  for (const settlement of settlements) {
    inputTokens += settlement.inputTokenCount;
    outputTokens += settlement.outputTokenCount;
    for (const row of settlement.rows) {
      scoredCount += 1;
      const tierKey = String(row.tier);
      tierHistogram[tierKey] = (tierHistogram[tierKey] ?? 0) + 1;
    }
  }

  const errorCategory =
    finalization.outcome === "completed" &&
    finalization.scoredCount === rows.length
      ? null
      : "provider_failure";
  return Object.freeze({
    crustCreditsUsed: (port.creditsUsedMilli() ?? 0) / 1000,
    errorCategory,
    matchCount: scoredCount,
    model: context.profileJudgementPrompt.model,
    observations: emptySourcingCanaryObservations(),
    perRoundModelMs: Object.freeze(perRoundModelMs),
    perToolMs: Object.freeze([]),
    schemaAccepted: errorCategory === null && scoredCount === rows.length,
    semanticAccepted: errorCategory === null && scoredCount === rows.length,
    tierHistogram: Object.freeze(tierHistogram),
    toolCounts: Object.freeze({}),
    usage: Object.freeze({
      inputTokens,
      outputTokens,
      status: "reported" as const,
      toolCalls: 0,
    }),
  });
}

// ---------------------------------------------------------------------------
// The checklist cases (S7). Their turns offer the full production tool set,
// and the cases of one reference request share in-memory state: the question
// bundle, the spec the answered turn saved, the company-facts cache and the
// scan's persisted rows. A chain is never shared across the two requests.
// ---------------------------------------------------------------------------

type ChainName = "nyc" | "sf";

interface ChainState {
  /** The company-facts cache, shared so a scan reuses what a turn's estimate
   * already fetched, exactly as the product's PostgreSQL cache is. */
  store: InMemoryCompanyFactsStore | undefined;
  bundle:
    | Readonly<{
        agentReply: string;
        message: string;
        questions: readonly SourcingChatQuestion[];
      }>
    | undefined;
  scan:
    | Readonly<{ asOfDateUtc: string; rows: readonly InMemoryScanRow[] }>
    | undefined;
  spec: SourcingChecklistSpec | undefined;
}

function newChain(): ChainState {
  return {
    bundle: undefined,
    scan: undefined,
    spec: undefined,
    store: undefined,
  };
}

/** A case that would read state an earlier case never produced. Nothing is
 * dispatched; the run stops on it. */
function missingStateInvocation(): SourcingCanaryInvocation {
  return Object.freeze({
    crustCreditsUsed: 0,
    errorCategory: "dependency_missing",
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

function specKindOf(
  completion: CompleteSourcingChatTurnCommand | undefined,
): SourcingCanaryObservations["specKind"] {
  if (completion === undefined) return null;
  if (completion.spec === null) return "none";
  return isSourcingChecklistSpec(completion.spec) ? "checklist" : "legacy";
}

/** Whether a requirement's rule tree applies a company-class definition --
 * what "or other high-growth startups" becomes. */
function hasDefinitionRequirement(spec: SourcingChecklistSpec): boolean {
  let found = false;
  for (const requirement of spec.requirements) {
    forEachSourcingChecklistPredicate(requirement.rule, (predicate) => {
      if (predicate.kind === "employer_definition") found = true;
    });
  }
  return found;
}

function savedChecklistSpec(
  completion: CompleteSourcingChatTurnCommand | undefined,
): SourcingChecklistSpec | undefined {
  const spec = completion?.spec;
  return spec !== null && spec !== undefined && isSourcingChecklistSpec(spec)
    ? spec
    : undefined;
}

async function checklistTurnFacts(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
  ledger: SourcingCanaryCreditLedger,
): Promise<LocalCompanyFacts> {
  const facts = composeLocalCompanyFacts(
    await providers.companyFactsProvider(context.crustApiKey),
    ledger,
    providers.companyFactsClock,
    chain.store,
  );
  chain.store = facts.store;
  return facts;
}

async function invokeQuestionsTurnCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
  fixture: TurnFixture,
  caseId: SourcingCanaryCaseId,
): Promise<SourcingCanaryInvocation> {
  const ledger = createSourcingCanaryCreditLedger(
    planOf(caseId).crustCreditLimit,
  );
  const facts = await checklistTurnFacts(context, providers, chain, ledger);
  const execution = await executeTurn(
    context,
    providers,
    fixture,
    ledger,
    facts,
    firstTurn,
  );
  const completion = execution.completion;
  const questions = completion?.questions ?? null;
  if (completion !== undefined && completion.spec === null && questions) {
    chain.bundle = Object.freeze({
      agentReply: completion.agentReply,
      message: fixture.message,
      questions,
    });
  }
  return turnInvocation(context, execution, {
    ...emptySourcingCanaryObservations(),
    questionCount: questions?.length ?? null,
    specKind: specKindOf(completion),
  });
}

/** The follow-up turn that answers a question bundle: the deterministic
 * policy chooses each answer, the request door's composed message is
 * reproduced, and the first turn sits in `recentTurns` exactly as the claim
 * would carry it. */
function answeredConversation(
  bundle: NonNullable<ChainState["bundle"]>,
): Readonly<{
  conversation: TurnConversation;
  defaultedCount: number;
}> {
  const { answers, defaultedCount } = answerSourcingChatQuestions(
    bundle.questions,
  );
  return Object.freeze({
    conversation: Object.freeze({
      answers,
      message: composeAnsweredMessage(answers),
      recentTurns: Object.freeze([
        Object.freeze({
          agentReply: bundle.agentReply,
          answers: null,
          memberMessage: bundle.message,
          questions: bundle.questions,
        }),
      ]),
    }),
    defaultedCount,
  });
}

async function invokeAnsweredTurnCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
  fixture: TurnFixture,
  caseId: SourcingCanaryCaseId,
): Promise<SourcingCanaryInvocation> {
  if (chain.bundle === undefined) return missingStateInvocation();
  const { conversation, defaultedCount } = answeredConversation(chain.bundle);
  const ledger = createSourcingCanaryCreditLedger(
    planOf(caseId).crustCreditLimit,
  );
  const facts = await checklistTurnFacts(context, providers, chain, ledger);
  const execution = await executeTurn(
    context,
    providers,
    fixture,
    ledger,
    facts,
    conversation,
  );
  const spec = savedChecklistSpec(execution.completion);
  chain.spec = spec;
  return turnInvocation(context, execution, {
    ...emptySourcingCanaryObservations(),
    defaultedQuestionCount: defaultedCount,
    definitionRequirement:
      spec === undefined ? null : hasDefinitionRequirement(spec),
    questionCount: chain.bundle.questions.length,
    specKind: specKindOf(execution.completion),
  });
}

/** The NYC request: one turn, and when the agent answers with a bundle
 * instead of a spec, one answered follow-up under the same policy. */
async function invokeNycTurnCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
  fixture: TurnFixture,
  caseId: SourcingCanaryCaseId,
): Promise<SourcingCanaryInvocation> {
  const ledger = createSourcingCanaryCreditLedger(
    planOf(caseId).crustCreditLimit,
  );
  const facts = await checklistTurnFacts(context, providers, chain, ledger);
  let execution = await executeTurn(
    context,
    providers,
    fixture,
    ledger,
    facts,
    firstTurn,
  );
  let questionCount = 0;
  let defaultedCount = 0;
  const firstCompletion = execution.completion;
  if (
    execution.errorCategory === null &&
    firstCompletion !== undefined &&
    firstCompletion.spec === null &&
    firstCompletion.questions !== null
  ) {
    const bundle = Object.freeze({
      agentReply: firstCompletion.agentReply,
      message: fixture.message,
      questions: firstCompletion.questions,
    });
    questionCount = bundle.questions.length;
    const answered = answeredConversation(bundle);
    defaultedCount = answered.defaultedCount;
    execution = mergeExecutions(
      execution,
      await executeTurn(
        context,
        providers,
        fixture,
        ledger,
        facts,
        answered.conversation,
      ),
    );
  }
  const spec = savedChecklistSpec(execution.completion);
  chain.spec = spec;
  return turnInvocation(context, execution, {
    ...emptySourcingCanaryObservations(),
    defaultedQuestionCount: questionCount === 0 ? null : defaultedCount,
    definitionRequirement:
      spec === undefined ? null : hasDefinitionRequirement(spec),
    questionCount: questionCount === 0 ? null : questionCount,
    specKind: specKindOf(execution.completion),
  });
}

/** Reserves each page's worst case before the paid call and returns the
 * unused part once the provider reports the actual cost, so a scan's many
 * pages are held to the cap they would actually spend rather than ten times
 * a worst case. */
function ledgerGatedRunSearch(
  inner: SourcingRunSearchPort,
  ledger: SourcingCanaryCreditLedger,
): SourcingRunSearchPort {
  return Object.freeze({
    provider: inner.provider,
    search: async (
      request: Parameters<SourcingRunSearchPort["search"]>[0],
      context: Parameters<SourcingRunSearchPort["search"]>[1],
    ) => {
      if (!ledger.reserveSearchCall(sourcingCanaryRunSearchWorstCaseCredits)) {
        return Object.freeze({
          dispatched: false,
          errorCode: "provider_rate_limited" as const,
          metadata: Object.freeze({ creditsUsedMilli: null }),
          outcome: "failed" as const,
        });
      }
      const outcome = await inner.search(request, context);
      ledger.settleSearchCall(
        sourcingCanaryRunSearchWorstCaseCredits,
        outcome.metadata.creditsUsedMilli === null
          ? null
          : outcome.metadata.creditsUsedMilli / 1000,
      );
      return outcome;
    },
  });
}

const scanRequestedMatchCount = 25;
const scanPageSize = 100;

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

async function invokeScanCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
  caseId: SourcingCanaryCaseId,
): Promise<SourcingCanaryInvocation> {
  const spec = chain.spec;
  if (spec === undefined) return missingStateInvocation();
  const ledger = createSourcingCanaryCreditLedger(
    planOf(caseId).crustCreditLimit,
  );
  const search = ledgerGatedRunSearch(
    await providers.runSearch(context.crustApiKey),
    ledger,
  );
  const facts = await checklistTurnFacts(context, providers, chain, ledger);
  const jobId = randomUUID();
  const asOfDateUtc = todayUtc();
  const run = createInMemoryScanRun({
    creditCapMilli: sourcingCanaryScanCreditCap * 1000,
    jobId,
    pageSize: scanPageSize,
    poolAsOfDate: asOfDateUtc,
    requestedMatchCount: scanRequestedMatchCount,
    runId: randomUUID(),
    specJson: spec,
  });
  const clock = {
    now: () => new Date(),
    sleepUntil: async (instant: Date) => {
      const wait = Math.max(0, instant.getTime() - Date.now());
      await new Promise<void>((resolve) => setTimeout(resolve, wait));
    },
  };
  const outcome = await runInMemoryScan(run, search, facts.ports, clock, jobId);
  const snapshot = run.snapshot();
  chain.scan = Object.freeze({ asOfDateUtc, rows: run.persistedRows() });
  const completed = outcome.outcome === "completed";
  return Object.freeze({
    crustCreditsUsed:
      (snapshot.peopleCreditsUsedMilli + snapshot.companyCreditsUsedMilli) /
      1000,
    errorCategory: completed ? null : "provider_failure",
    matchCount: snapshot.matchCount,
    model: null,
    observations: Object.freeze({
      ...emptySourcingCanaryObservations(),
      bandHistogram: Object.freeze({
        hidden: snapshot.hiddenCount,
        match: snapshot.matchCount,
        near_miss: snapshot.nearMissCount,
      }),
      companyCreditsUsed: snapshot.companyCreditsUsedMilli / 1000,
      hiddenCount: snapshot.hiddenCount,
      nearMissCount: snapshot.nearMissCount,
      pageCount: snapshot.pageCount,
      scannedCount: snapshot.scannedCount,
      stopReason: completed ? outcome.stopReason : "failed",
    }),
    perRoundModelMs: Object.freeze([]),
    perToolMs: Object.freeze([]),
    schemaAccepted: completed,
    semanticAccepted: completed,
    tierHistogram: null,
    toolCounts: Object.freeze({}),
    usage: Object.freeze({
      inputTokens: 0,
      outputTokens: 0,
      status: "reported" as const,
      toolCalls: 0,
    }),
  });
}

/** Widens the first tenure requirement's allowance, the edit a recruiter
 * makes when a near-miss is close enough to count. A spec with no tenure
 * requirement is rescored unchanged: the zero-cost re-check is the point,
 * not the edit. */
function widenedForRescore(spec: SourcingChecklistSpec): SourcingChecklistSpec {
  const target = spec.requirements.find(
    (requirement) =>
      requirement.rule.kind === "role_tenure_months" ||
      requirement.rule.kind === "company_tenure_months" ||
      requirement.rule.kind === "years_of_experience",
  );
  if (target === undefined) return spec;
  const edited = setSourcingChecklistAllowance(spec, target.id, {
    max: 24,
    min: 12,
  });
  return edited.ok ? edited.spec : spec;
}

async function invokeRescoreCase(
  chain: ChainState,
): Promise<SourcingCanaryInvocation> {
  const { scan, spec, store } = chain;
  if (spec === undefined || scan === undefined || store === undefined) {
    return missingStateInvocation();
  }
  // No provider is composed for a rescore at all. The one counter below is a
  // guard that would read non-zero only if something reached for the network
  // through the global `fetch` while it ran.
  let providerCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((...arguments_: Parameters<typeof fetch>) => {
    providerCalls += 1;
    return originalFetch(...arguments_);
  }) as typeof fetch;
  const jobId = randomUUID();
  const claimToken = randomUUID();
  const rescore = createInMemoryRescore(scan.rows, claimToken);
  let persisted = false;
  try {
    persisted = await runInMemoryRescore(
      rescore,
      { loadCompanyFacts: store.loadCompanyFacts },
      jobId,
      claimToken,
      widenedForRescore(spec),
      scan.asOfDateUtc,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
  const bands = rescore.rescoredBands();
  const errorCategory = persisted ? null : "provider_failure";
  return Object.freeze({
    crustCreditsUsed: 0,
    errorCategory,
    matchCount: bands["match"] ?? 0,
    model: null,
    observations: Object.freeze({
      ...emptySourcingCanaryObservations(),
      bandHistogram: bands,
      hiddenCount: bands["hidden"] ?? 0,
      nearMissCount: bands["near_miss"] ?? 0,
      providerCalls,
      scannedCount: scan.rows.length,
    }),
    perRoundModelMs: Object.freeze([]),
    perToolMs: Object.freeze([]),
    schemaAccepted: persisted,
    semanticAccepted: persisted,
    tierHistogram: null,
    toolCounts: Object.freeze({}),
    usage: Object.freeze({
      inputTokens: 0,
      outputTokens: 0,
      status: "reported" as const,
      toolCalls: 0,
    }),
  });
}

/** A hand-written judgement requirement, standing for the fuzzy condition no
 * catalog field or company fact answers. Synthetic: it is asked of real scan
 * survivors but names nobody. */
const nycJudgementRequirementText =
  "Has carried a quota in an outbound sales development role.";
const nycJudgementRequirementLabel = "Carried a sales development quota";
const nycJudgementRequirementId = "carried-a-quota";
// Four batches of twenty-five: the token and attempt bounds the case is
// reserved for.
const judgementBatchRowCount = 25;
const judgementMaximumSurvivors = 4 * judgementBatchRowCount;

async function invokeNycJudgementCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
): Promise<SourcingCanaryInvocation> {
  const { scan, spec, store } = chain;
  if (spec === undefined || scan === undefined || store === undefined) {
    return missingStateInvocation();
  }
  const judgementSpec = sourcingSearchSpecSchema.parse({
    ...spec,
    requirements: [
      ...spec.requirements,
      {
        allowance: { max: null, min: null },
        id: nycJudgementRequirementId,
        label: nycJudgementRequirementLabel,
        origin: "member",
        rule: { kind: "judgement", text: nycJudgementRequirementText },
      },
    ],
  });
  if (!isSourcingChecklistSpec(judgementSpec)) {
    return missingStateInvocation();
  }

  // Stage the code survivors exactly as the scan worker does for a version
  // with a judgement criterion: everything the code checks did not hide is
  // held for the judge, with the evidence the code produced.
  const companyFacts = await store.loadCompanyFacts(
    collectEmployerCompanyIds(scan.rows.map((entry) => entry.row)),
  );
  const evaluated = evaluateSourcingChecklist(
    judgementSpec,
    scan.rows.map((entry) => ({
      profileJson: entry.row.profileJson,
      providerRank: entry.row.providerRank,
    })),
    { asOfDateUtc: scan.asOfDateUtc, companyFacts },
  );
  const survivors: CanaryEvaluationEntry[] = [];
  scan.rows.forEach((entry, index) => {
    const result = evaluated[index];
    if (result === undefined || result.band === "hidden") return;
    survivors.push(
      Object.freeze({
        id: entry.id,
        provisional: Object.freeze({
          band: result.band,
          evidence: result.checklistEvidence,
          matchScore: result.matchScore,
          signalScores: result.signalScores,
        }),
        row: entry.row,
      }),
    );
  });
  const judged = survivors.slice(0, judgementMaximumSurvivors);
  const batches: (readonly CanaryEvaluationEntry[])[] = [];
  for (let index = 0; index < judged.length; index += judgementBatchRowCount) {
    batches.push(judged.slice(index, index + judgementBatchRowCount));
  }

  const criteria: SourcingJudgementBatchCriterion[] =
    sourcingChecklistJudgementCriteria(judgementSpec).map((criterion) =>
      Object.freeze({
        requirementId:
          criterion.role === "requirement" ? nycJudgementRequirementId : null,
        role: criterion.role,
        strategyCriterionId: randomUUID(),
        text: criterion.text,
        weight: criterion.weight ?? ("high" as const),
      }),
    );
  const jobId = randomUUID();
  const evaluationPort = createCanaryRunEvaluationPort(
    jobId,
    randomUUID(),
    criteria,
    batches,
    context.profileJudgementPrompt,
    { runKind: "checklist" },
  );

  const perRoundModelMs: number[] = [];
  const judge = await providers.profileJudge(context.openAiApiKey, (ms) =>
    perRoundModelMs.push(ms),
  );

  await Promise.all(
    batches.map((_batch, batchIndex) =>
      runSourcingJudgementBatchWithRetries(
        evaluationPort,
        judge,
        jobId,
        batchIndex,
      ),
    ),
  );

  const finalization =
    await evaluationPort.finalizeSourcingRunEvaluation(jobId);
  const bandHistogram: Record<string, number> = {};
  const tierHistogram: Record<string, number> = {};
  let inputTokens = 0;
  let outputTokens = 0;
  let scoredCount = 0;
  for (const settlement of evaluationPort.settlements()) {
    inputTokens += settlement.inputTokenCount;
    outputTokens += settlement.outputTokenCount;
    for (const row of settlement.rows) {
      scoredCount += 1;
      if (row.kind === "checklist") {
        bandHistogram[row.band] = (bandHistogram[row.band] ?? 0) + 1;
        const tierKey = row.tier === null ? "hidden" : String(row.tier);
        tierHistogram[tierKey] = (tierHistogram[tierKey] ?? 0) + 1;
      }
    }
  }

  const allJudged =
    judged.length > 0 &&
    judged.length === survivors.length &&
    finalization.outcome === "completed" &&
    finalization.scoredCount === judged.length;
  const errorCategory =
    finalization.outcome === "completed" ||
    finalization.outcome === "failed" ||
    judged.length === 0
      ? null
      : "provider_failure";
  return Object.freeze({
    crustCreditsUsed: 0,
    errorCategory,
    matchCount: scoredCount,
    model: context.profileJudgementPrompt.model,
    observations: Object.freeze({
      ...emptySourcingCanaryObservations(),
      bandHistogram: Object.freeze(bandHistogram),
      scannedCount: scan.rows.length,
    }),
    perRoundModelMs: Object.freeze(perRoundModelMs),
    perToolMs: Object.freeze([]),
    schemaAccepted: allJudged,
    semanticAccepted: allJudged,
    tierHistogram: Object.freeze(tierHistogram),
    toolCounts: Object.freeze({}),
    usage: Object.freeze({
      inputTokens,
      outputTokens,
      status: "reported" as const,
      toolCalls: 0,
    }),
  });
}

// ---------------------------------------------------------------------------
// The cohort's own fixture content: the seven F4-F13 turn cases are lifted
// from `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`'s
// reviewed cases so this canary's synthetic inputs are not invented fresh; the
// two reference requests are the plan's own section 10 wording, verbatim.
// ---------------------------------------------------------------------------

const foundingAeMustHave: SourcingChatTurnSourceLine = Object.freeze({
  kind: "role_brain" as const,
  ordinal: 0,
  section: "must_have",
  text: "Founding sales experience closing enterprise deals.",
});

type LegacyTurnCaseId =
  | "simple_turn"
  | "vague_explore_values"
  | "vague_find_companies"
  | "vague_preview_people"
  | "vague_resolve"
  | "vague_web_search"
  | "zero_result_repair";

const turnFixtures: Record<LegacyTurnCaseId, TurnFixture> = {
  simple_turn: Object.freeze({
    companyName: "Warp",
    message: "senior engineers in NY",
    roleBrainItems: Object.freeze([foundingAeMustHave]),
    roleTitle: "Founding Account Executive",
  }),
  vague_explore_values: Object.freeze({
    companyName: "Warp",
    message: "Find founding AEs",
    roleBrainItems: Object.freeze([]),
    roleTitle: "Founding Account Executive",
  }),
  vague_find_companies: Object.freeze({
    companyName: "Warp",
    message: "Find engineers from high-growth startups",
    roleBrainItems: Object.freeze([]),
    roleTitle: "Founding Account Executive",
  }),
  vague_preview_people: Object.freeze({
    companyName: "Warp",
    message: "sales people",
    roleBrainItems: Object.freeze([]),
    roleTitle: "Founding Account Executive",
  }),
  vague_resolve: Object.freeze({
    companyName: "Warp",
    message: "people who used to work at Ramp",
    roleBrainItems: Object.freeze([]),
    roleTitle: "Founding Account Executive",
  }),
  vague_web_search: Object.freeze({
    companyName: "Warp",
    message: "Find engineers at YC W21 companies",
    roleBrainItems: Object.freeze([]),
    roleTitle: "Founding Account Executive",
  }),
  zero_result_repair: Object.freeze({
    companyName: "Warp",
    message: "senior salespeople based in Nowhereville",
    roleBrainItems: Object.freeze([]),
    roleTitle: "Founding Account Executive",
  }),
};

const softwareEngineerBrainLine: SourcingChatTurnSourceLine = Object.freeze({
  kind: "role_brain" as const,
  ordinal: 0,
  section: "must_have",
  text: "Shipped production software at a product company.",
});

const sdrBrainLine: SourcingChatTurnSourceLine = Object.freeze({
  kind: "role_brain" as const,
  ordinal: 0,
  section: "must_have",
  text: "Outbound prospecting experience.",
});

/** Plan section 10.2, verbatim. */
const sfEngineersFixture: TurnFixture = Object.freeze({
  companyName: "Warp",
  message:
    "find me software engineers in SF who have worked at robinhood, palantir, or other high growth startups. They should have vested some equity at their current company but not stuck at the same company for too long.",
  roleBrainItems: Object.freeze([softwareEngineerBrainLine]),
  roleTitle: "Software Engineer",
});

/** Plan section 10.1, verbatim. */
const nycSdrFixture: TurnFixture = Object.freeze({
  companyName: "Warp",
  message:
    "SDRs who have worked at Ramp or other high growth startups based in NYC that have been at their current role for 1-2 years and have been promoted once.",
  roleBrainItems: Object.freeze([sdrBrainLine]),
  roleTitle: "Sales Development Representative",
});

export function createInvoker(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders = systemSourcingCanaryProviders,
): (caseId: SourcingCanaryCaseId) => Promise<SourcingCanaryInvocation> {
  // The in-memory state the dependent cases share, one chain per reference
  // request. It lives only as long as this invoker, i.e. one execute run.
  const chains: Record<ChainName, ChainState> = {
    nyc: newChain(),
    sf: newChain(),
  };
  return async (caseId) => {
    switch (caseId) {
      case "run_100_with_judgement":
        return invokeRunCase(context, providers);
      case "sf_engineers_questions_turn":
        return invokeQuestionsTurnCase(
          context,
          providers,
          chains.sf,
          sfEngineersFixture,
          caseId,
        );
      case "sf_engineers_answered_turn":
        return invokeAnsweredTurnCase(
          context,
          providers,
          chains.sf,
          sfEngineersFixture,
          caseId,
        );
      case "sf_engineers_scan":
        return invokeScanCase(context, providers, chains.sf, caseId);
      case "sf_engineers_rescore":
        return invokeRescoreCase(chains.sf);
      case "nyc_sdr_turn":
        return invokeNycTurnCase(
          context,
          providers,
          chains.nyc,
          nycSdrFixture,
          caseId,
        );
      case "nyc_sdr_scan":
        return invokeScanCase(context, providers, chains.nyc, caseId);
      case "nyc_sdr_judgement":
        return invokeNycJudgementCase(context, providers, chains.nyc);
      default:
        return invokeTurnCase(context, providers, turnFixtures[caseId], caseId);
    }
  };
}

/** Every synthetic string this canary sends a provider. Exported so the
 * evidence test can prove none of them reaches the report. */
export function sourcingCanarySyntheticInputs(): readonly string[] {
  return Object.freeze([
    foundingAeMustHave.text,
    softwareEngineerBrainLine.text,
    sdrBrainLine.text,
    nycJudgementRequirementText,
    nycJudgementRequirementLabel,
    nycJudgementRequirementId,
    ...runCaseSpec.filters.flatMap((filter) => [...filter.values]),
    ...runCaseSpec.ranking.map((criterion) => criterion.text),
    ...[
      ...Object.values(turnFixtures),
      sfEngineersFixture,
      nycSdrFixture,
    ].flatMap((fixture) => [
      fixture.companyName,
      fixture.message,
      fixture.roleTitle,
      ...fixture.roleBrainItems.map((item) => item.text),
    ]),
  ]);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export function evidenceContents(
  report: SourcingCanaryReport,
  context: SourcingCanaryContext | undefined,
): string {
  return `${JSON.stringify(
    {
      ...report,
      cohort: sourcingCanaryCases,
      formatVersion: "local-sourcing-canary-v1",
      promptPins:
        context === undefined ? [] : sourcingCanaryPromptPins(context),
    },
    null,
    2,
  )}\n`;
}

function systemDependencies(
  expectedCommit: string,
): SourcingCanaryDependencies {
  let approvedContext: SourcingCanaryContext | undefined;
  return Object.freeze({
    createInvoker: async (context: unknown) => {
      if (context !== approvedContext || approvedContext === undefined) {
        throw new Error("Sourcing canary preflight failed.");
      }
      return createInvoker(approvedContext);
    },
    now: () => new Date(),
    preflight: async () => {
      const result = await collectSourcingCanaryPreflight(expectedCommit);
      approvedContext = result.context;
      return result;
    },
    record: async (report: SourcingCanaryReport, initial: boolean) =>
      writeCanaryEvidenceFile(
        localSourcingCanaryEvidencePath,
        evidenceContents(report, approvedContext),
        initial,
      ),
  });
}

export async function runSourcingCanaryCli(
  arguments_: readonly string[],
  dependencies?: SourcingCanaryDependencies,
): Promise<number> {
  const parsedArguments =
    arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  // A zero-argument invocation defaults to `preview` (unlike A14/A15's five
  // named phases, this cohort has exactly one always-safe default mode), but
  // an explicit mode name must otherwise match one of the two forms exactly.
  const mode = parsedArguments.length === 0 ? "preview" : parsedArguments[0];
  if (
    (mode !== "preview" && mode !== "execute") ||
    (mode === "preview" && parsedArguments.length > 1) ||
    (mode === "execute" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-f14"))
  ) {
    console.error(
      "Usage: pnpm local:sourcing:canary -- preview | execute --confirm-reviewed-f14 <commit> workspace-owner workflows-openai-project",
    );
    return 2;
  }
  const live = mode === "execute";
  const expectedCommit = live ? (parsedArguments[2] ?? null) : null;
  const report = await runSourcingCanary(
    live ? "execute" : "preview",
    expectedCommit,
    Object.freeze({
      operator: parsedArguments[3] ?? "unconfirmed",
      project: parsedArguments[4] ?? "unconfirmed",
    }),
    dependencies ?? systemDependencies(expectedCommit ?? ""),
  );
  console.log(
    JSON.stringify({ ...report, cohort: sourcingCanaryCases }, null, 2),
  );
  return report.status === "passed" || report.status === "preview" ? 0 : 1;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runSourcingCanaryCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error("Sourcing canary failed without exposing provider data.");
      process.exitCode = 1;
    });
}
