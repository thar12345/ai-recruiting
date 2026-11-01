import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import {
  collectEmployerCompanyIds,
  createExaCompanyFactsProvider,
  evaluateSourcingChecklist,
  runSourcingJudgementBatch,
  sourcingJudgementBatchMaxAttempts,
  type CompanyFactsClockPort,
  type CompanyFactsStorePort,
  type RunSourcingJudgementBatchOutcome,
  type SettleSourcingJudgementBatchCommand,
  type SourcingChatRecentTurn,
  type SourcingChatTurnClaim,
  type SourcingChatTurnEnvelopeCompletion,
  type SourcingChatTurnSourceLine,
  type SourcingJudgementBatchCriterion,
  type SourcingJudgementBatchRow,
  type SourcingProfileJudgePort,
  type SourcingRunEvaluationPort,
  type SourcingRunScoredRow,
} from "@provena/application";
import {
  sourcingChecklistAllowanceUnit,
  sourcingChecklistJudgementCriteria,
  sourcingChecklistSpecV2Schema,
  sourcingQueryPlanSchema,
  type SourcingChatOptionQuestion,
  type SourcingChatResolvedAnswer,
  type SourcingChecklistEvidence,
  type SourcingChecklistSpecV2,
  type SourcingSignalScores,
} from "@provena/contracts";

import { writeCanaryEvidenceFile } from "./ai-account-canary.js";
import {
  createExaSpendLedger,
  defaultExaSessionCapMicroUsd,
  exaBudgetExhaustedCode,
  extractExaCapUsdFlag,
  ledgerGatedCompanyLookup,
  ledgerGatedPeopleSearch,
  type ExaSpendLedger,
} from "./exa-spend-ledger.js";
import {
  answerSourcingChatQuestions,
  composeAnsweredMessage,
  type SourcingCanaryGrowthWindow,
} from "./sourcing-canary-answers.js";
import {
  emptySourcingCanaryObservations,
  noSourcingCanaryFailureDetail,
  resolveSourcingCanaryRehearsalCases,
  runSourcingCanary,
  sourcingCanaryCaseIds,
  sourcingCanaryCases,
  sourcingCanaryScanCostCapMicroUsd,
  sourcingCanaryScanMaxResultsPerVariant,
  sourcingCanaryScanVariantCap,
  sourcingChatTurnSchemaVersion,
  type SourcingCanaryCaseId,
  type SourcingCanaryCasePlan,
  type SourcingCanaryDependencies,
  type SourcingCanaryInvocation,
  type SourcingCanaryObservations,
  type SourcingCanaryPhase,
  type SourcingCanaryReport,
} from "./sourcing-canary-core.js";
import {
  createInMemoryCompanyFactsStore,
  createInMemoryExaScanRun,
  createInMemoryRescore,
  inMemoryExaScanContinuationRefusal,
  runInMemoryExaScan,
  runInMemoryRescore,
  systemCompanyFactsClock,
  type InMemoryCompanyFactsStore,
  type InMemoryExaScanContinuationSource,
  type InMemoryScanRow,
} from "./sourcing-canary-exa-scan.js";
import {
  collectSourcingCanaryPreflight,
  parseSourcingCanaryAttemptNumber,
  prepareSourcingCanaryRehearsalOutput,
  resolveSourcingCanaryRehearsalOutput,
  sourcingCanaryAttemptFormat,
  sourcingCanaryAttemptTarget,
  sourcingCanaryExecuteFormat,
  sourcingCanaryOwnEvidencePath,
  sourcingCanaryPromptPins,
  sourcingCanaryRehearsalFormat,
  type SourcingCanaryAttemptTarget,
  type SourcingCanaryContext,
  type SourcingCanaryPromptRow,
} from "./sourcing-canary-system.js";
import {
  emptyCanaryTurnThread,
  mergeExecutions,
  runInstrumentedTurn,
  unreachable,
  type CanaryTurnThread,
  type SourcingChatWireExchange,
  type SourcingTurnProviders,
  type TurnExecution,
} from "./sourcing-turn-harness.js";

/** The worker spends the judge's attempts one step at a time; the canary spends
 * them in one loop and stops at the first scored or non-retryable outcome. */
async function runJudgementBatchAttempts(
  port: SourcingRunEvaluationPort,
  judge: SourcingProfileJudgePort,
  jobId: string,
  batchIndex: number,
  companyFacts?: Pick<CompanyFactsStorePort, "loadCompanyFacts">,
): Promise<RunSourcingJudgementBatchOutcome> {
  let last: RunSourcingJudgementBatchOutcome = Object.freeze({
    errorCode: "provider_unavailable" as const,
    outcome: "unscored" as const,
    retryable: false,
  });
  for (
    let attempt = 0;
    attempt < sourcingJudgementBatchMaxAttempts;
    attempt += 1
  ) {
    last = await runSourcingJudgementBatch(
      port,
      judge,
      jobId,
      batchIndex,
      companyFacts,
    );
    if (last.outcome !== "unscored" || !last.retryable) return last;
  }
  return last;
}

/**
 * F14 (PRO-264), retargeted to Exa by PRO-490. Mirrors A15
 * (`ai-account-canary.ts`): real provider adapters (OpenAI, Exa) driven
 * through the real application use cases (`runSourcingChatTurn` on the
 * search-provider envelope, `runSourcingScanPage`'s Exa branch,
 * `runSourcingJudgementBatch`) against inline, frozen in-memory ports, so
 * nothing is written to PostgreSQL. Only `preview` (the default) is safe to run
 * without a reviewed go-ahead; `execute` makes real, billed provider calls.
 *
 * Every Exa call of a session passes through one dollar ledger
 * (`exa-spend-ledger.ts`): five dollars by default, changed only by an explicit
 * `--exa-cap-usd` flag. A call it refuses is recorded as `exa_budget_exhausted`
 * and stops the run, so no further provider call is made.
 *
 * `execute` is one-shot (its evidence file is its own guard) and is attempt 1
 * of the Exa cohort. `attempt` retries it: attempt N (2 and up) writes
 * `scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_ATTEMPT_<N>_EVIDENCE.json`
 * (`local-sourcing-canary-attempt-v2`, which is also its own one-shot guard)
 * and is blocked unless the failed evidence of the attempt before it -- the
 * `execute` file for attempt 2, attempt N-1's own file after that -- exists with
 * exactly the SHA-256 the operator pinned on the command line.
 *
 * `writeCanaryEvidenceFile` and `readLocalAiCanaryCredential` (via
 * `sourcing-canary-system.ts`) are the two pieces this canary reuses from the
 * A14/A15 lane rather than re-implementing; every other preflight and wiring
 * piece here is this canary's own, because its cohort, budgets and report shape
 * are not A14/A15's. All provider adapter modules are reached only through a
 * dynamic `import()` inside the function that actually needs one (never at this
 * module's top level, and never in `preview` mode): `@provena/integrations/*`
 * and `@provena/config/exa-probe` begin with `import "server-only"`, which
 * throws unconditionally outside `--conditions=react-server`, and this module
 * must stay loadable under plain `tsx --test` for its own tests.
 */

/**
 * The provider-facing constructors every case reaches its providers through.
 * `systemProviders` builds the real OpenAI and Exa adapters, each behind a
 * dynamic `import()`. The seam exists so the canary's own case logic
 * (dependent state, answered bundles, scans, rescores, judgement) is tested end
 * to end against fakes with no provider call.
 */
export interface SourcingCanaryProviders extends SourcingTurnProviders {
  readonly companyFactsClock: CompanyFactsClockPort;
  readonly profileJudge: (
    apiKey: string,
    onRound: (milliseconds: number) => void,
  ) => Promise<SourcingProfileJudgePort>;
}

/** Times each round trip to the model, and hands a caller that asked for it
 * the raw exchange. The canary never asks; the eval recorder does, to read
 * its tool rounds back out. */
export function timedSender<Body, Options, Response>(
  sender: {
    create: (body: Body, options: Options) => Promise<Response>;
  },
  onRound: (milliseconds: number) => void,
  onWire?: (exchange: SourcingChatWireExchange) => void,
): { create: (body: Body, options: Options) => Promise<Response> } {
  return {
    create: async (body, options) => {
      const before = Date.now();
      try {
        const response = await sender.create(body, options);
        onWire?.({ request: body, response });
        return response;
      } finally {
        onRound(Date.now() - before);
      }
    },
  };
}

export const systemSourcingCanaryProviders: SourcingCanaryProviders = {
  chatAgent: async (apiKey, onRound, onWire) => {
    const {
      createOpenAISourcingChatAgentFromSender,
      createOpenAISourcingChatSender,
    } = await import("@provena/integrations/sourcing-chat/openai");
    return createOpenAISourcingChatAgentFromSender(
      timedSender(createOpenAISourcingChatSender(apiKey), onRound, onWire),
    );
  },
  companyFactsClock: systemCompanyFactsClock,
  exaPorts: async (apiKey) => {
    const { createLocalExaSourcingPorts } =
      await import("./sourcing-local-tools.js");
    return createLocalExaSourcingPorts(apiKey);
  },
  profileJudge: async (apiKey, onRound) => {
    const {
      createOpenAISourcingProfileJudgeFromSender,
      createOpenAISourcingProfileJudgeSender,
    } = await import("@provena/integrations/sourcing-judgement/openai");
    return createOpenAISourcingProfileJudgeFromSender(
      timedSender(createOpenAISourcingProfileJudgeSender(apiKey), onRound),
    );
  },
};

type TurnFixture = Readonly<{
  companyName: string;
  /** The Role's pasted job description, or null for a Role with none. */
  jobDescription: string | null;
  message: string;
  roleBrainItems: readonly SourcingChatTurnSourceLine[];
  roleTitle: string;
}>;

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

function turnClaim(
  fixture: TurnFixture,
  prompt: SourcingCanaryPromptRow,
  jobId: string,
  conversation: TurnConversation,
): SourcingChatTurnClaim {
  return Object.freeze({
    aiRunId: randomUUID(),
    answers: conversation.answers,
    baseEstimate: null,
    baseSpec: null,
    baseVersionEstimated: false,
    baseVersionId: null,
    claimToken: randomUUID(),
    companyId: randomUUID(),
    companyName: fixture.companyName,
    jobId,
    kind: "message",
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

function threadOf(fixture: TurnFixture): CanaryTurnThread {
  return fixture.jobDescription === null
    ? emptyCanaryTurnThread
    : Object.freeze({
        jobDescriptionText: fixture.jobDescription,
        promptText: null,
        queryPlan: null,
      });
}

/**
 * One real sourcing chat turn for a canary case: the case's claim, run through
 * the shared instrumented turn on the session's Exa ledger.
 */
async function executeTurn(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  fixture: TurnFixture,
  ledger: ExaSpendLedger,
  conversation: TurnConversation,
): Promise<TurnExecution> {
  return runInstrumentedTurn({
    claim: turnClaim(fixture, context.turnPrompt, randomUUID(), conversation),
    exaApiKey: context.exaApiKey,
    ledger,
    openAiApiKey: context.openAiApiKey,
    providers,
    thread: threadOf(fixture),
  });
}

function planVariantCount(queryPlan: unknown): number | null {
  const parsed = sourcingQueryPlanSchema.safeParse(queryPlan);
  return parsed.success ? parsed.data.variants.length : null;
}

/** The persona a completed proposal turn stored, re-read against the v2 spec
 * schema, or undefined for any other turn. */
function proposedSpec(
  completion: SourcingChatTurnEnvelopeCompletion | undefined,
): SourcingChecklistSpecV2 | undefined {
  if (completion?.turnIntent !== "proposal") return undefined;
  const parsed = sourcingChecklistSpecV2Schema.safeParse(completion.spec);
  return parsed.success ? parsed.data : undefined;
}

/**
 * What every turn case records about its own answer, whichever case it is:
 * what it completed as, how many questions it asked, whether it proposed a
 * persona and how many variants its plan holds, and whether the adapter spent
 * its repair round. Counts and closed labels only.
 */
function turnObservations(
  execution: TurnExecution,
  extra: Partial<SourcingCanaryObservations> = {},
): SourcingCanaryObservations {
  const completion = execution.completion;
  return Object.freeze({
    ...emptySourcingCanaryObservations(),
    proposalPresent: completion === undefined ? null : completion.spec !== null,
    queryPlanVariantCount:
      completion === undefined ? null : planVariantCount(completion.queryPlan),
    questionCount:
      completion?.turnIntent === "clarify"
        ? (completion.questions?.length ?? null)
        : null,
    repairRoundUsed: execution.repairRoundUsed,
    turnIntent: completion?.turnIntent ?? null,
    ...extra,
  });
}

function turnInvocation(
  context: SourcingCanaryContext,
  execution: TurnExecution,
  observations: SourcingCanaryObservations = turnObservations(execution),
): SourcingCanaryInvocation {
  return Object.freeze({
    errorCategory: execution.errorCategory,
    errorCode: execution.errorCode,
    exaCostMicroUsd: execution.exaCostMicroUsd,
    failureIssues: execution.failureIssues,
    failureReason: execution.failureReason,
    matchCount: null,
    model: context.turnPrompt.model,
    observations,
    perRoundModelMs: execution.perRoundModelMs,
    perToolMs: execution.perToolMs,
    schemaAccepted: execution.errorCategory === null,
    semanticAccepted: execution.errorCategory === null,
    tierHistogram: null,
    toolCounts: execution.toolCounts,
    ungroundedCompanyIdCount: execution.ungroundedCompanyIdCount,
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

function noDispatchInvocation(
  observations: SourcingCanaryObservations,
  errorCategory: string | null = null,
): SourcingCanaryInvocation {
  return Object.freeze({
    ...noSourcingCanaryFailureDetail,
    errorCategory,
    exaCostMicroUsd: 0,
    matchCount: null,
    model: null,
    observations,
    perRoundModelMs: Object.freeze([]),
    perToolMs: Object.freeze([]),
    schemaAccepted: errorCategory === null,
    semanticAccepted: errorCategory === null,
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

function planOf(caseId: SourcingCanaryCaseId): SourcingCanaryCasePlan {
  const plan = sourcingCanaryCases.find((item) => item.id === caseId);
  if (plan === undefined) throw new Error(`Unknown sourcing canary case.`);
  return plan;
}

async function invokePlainTurnCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  ledger: ExaSpendLedger,
  fixture: TurnFixture,
): Promise<SourcingCanaryInvocation> {
  const execution = await executeTurn(
    context,
    providers,
    fixture,
    ledger,
    firstTurn,
  );
  return turnInvocation(context, execution);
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

// ---------------------------------------------------------------------------
// The reference requests. Their cases share in-memory state: the question
// bundle, the persona the proposal stored, the company-facts cache and the
// scan's persisted rows. A chain is never shared across the two requests.
// ---------------------------------------------------------------------------

type ChainName = "nyc" | "sf";

interface ChainState {
  /** The first turn's question bundle, when it asked one. */
  bundle:
    | Readonly<{
        agentReply: string;
        message: string;
        questions: readonly SourcingChatOptionQuestion[];
      }>
    | undefined;
  /** The sentence the policy answers the bundle's last free-text question
   * with. */
  readonly freeText: string;
  /** How the answer policy settles a growth-timing question for this
   * reference request. */
  readonly growthWindow: SourcingCanaryGrowthWindow;
  /** The persona the proposal stored: its spec, with the plan the scan runs. */
  proposal: SourcingChecklistSpecV2 | undefined;
  /** The lineage tip's persisted rows: the scan's own, replaced by the
   * continuation's (parent rows carried plus its own) once "Find more" runs.
   * `source` is what a continuation of it would read from its parent. */
  scan:
    | Readonly<{
        asOfDateUtc: string;
        rows: readonly InMemoryScanRow[];
        source: InMemoryExaScanContinuationSource;
      }>
    | undefined;
  /** The company-facts cache, shared so a later scan reuses what an earlier
   * one already looked up, exactly as the product's PostgreSQL cache is. */
  readonly store: InMemoryCompanyFactsStore;
}

function newChain(
  growthWindow: SourcingCanaryGrowthWindow,
  freeText: string,
  clock: CompanyFactsClockPort,
): ChainState {
  return {
    bundle: undefined,
    freeText,
    growthWindow,
    proposal: undefined,
    scan: undefined,
    store: createInMemoryCompanyFactsStore(clock),
  };
}

/** A case that would read state an earlier case never produced. Nothing is
 * dispatched; the case is recorded as skipped. */
function missingStateInvocation(): SourcingCanaryInvocation {
  return noDispatchInvocation(
    emptySourcingCanaryObservations(),
    "dependency_missing",
  );
}

/** The follow-up turn that answers a question bundle: the deterministic policy
 * chooses each answer, the request door's composed message is reproduced, and
 * the first turn sits in `recentTurns` exactly as the claim would carry it. */
function answeredConversation(chain: ChainState): Readonly<{
  conversation: TurnConversation;
  defaultedCount: number;
  freeTextCount: number;
}> {
  const bundle = chain.bundle;
  if (bundle === undefined) throw new Error("No question bundle to answer.");
  const { answers, defaultedCount, freeTextCount } =
    answerSourcingChatQuestions(
      bundle.questions,
      chain.growthWindow,
      chain.freeText,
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
    freeTextCount,
  });
}

/** Keeps what a finished turn leaves for the later cases of its chain. */
function rememberTurn(
  chain: ChainState,
  fixture: TurnFixture,
  completion: SourcingChatTurnEnvelopeCompletion | undefined,
): void {
  if (completion === undefined) return;
  if (completion.turnIntent === "clarify" && completion.questions !== null) {
    chain.bundle = Object.freeze({
      agentReply: completion.agentReply,
      message: fixture.message,
      questions: completion.questions as readonly SourcingChatOptionQuestion[],
    });
    return;
  }
  const spec = proposedSpec(completion);
  if (spec !== undefined) chain.proposal = spec;
}

/** The first message of a reference request. Whether it asks or proposes is
 * the agent's choice and recorded as a finding. */
async function invokeClarifyTurnCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  ledger: ExaSpendLedger,
  chain: ChainState,
  fixture: TurnFixture,
): Promise<SourcingCanaryInvocation> {
  const execution = await executeTurn(
    context,
    providers,
    fixture,
    ledger,
    firstTurn,
  );
  rememberTurn(chain, fixture, execution.completion);
  return turnInvocation(context, execution);
}

/** The answered follow-up that proposes. When the first turn proposed without
 * asking, there is nothing to answer and no turn is run. */
async function invokeProposalTurnCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  ledger: ExaSpendLedger,
  chain: ChainState,
  fixture: TurnFixture,
): Promise<SourcingCanaryInvocation> {
  if (chain.proposal !== undefined) {
    return noDispatchInvocation(
      Object.freeze({
        ...emptySourcingCanaryObservations(),
        notApplicableReason: "proposal_already_made" as const,
        proposalPresent: true,
        queryPlanVariantCount: chain.proposal.queryPlan.variants.length,
        turnIntent: "proposal" as const,
      }),
    );
  }
  if (chain.bundle === undefined) return missingStateInvocation();
  const answered = answeredConversation(chain);
  const execution = await executeTurn(
    context,
    providers,
    fixture,
    ledger,
    answered.conversation,
  );
  rememberTurn(chain, fixture, execution.completion);
  return turnInvocation(
    context,
    execution,
    turnObservations(execution, {
      defaultedQuestionCount: answered.defaultedCount,
      freeTextAnswerCount: answered.freeTextCount,
      questionCount: chain.bundle.questions.length,
    }),
  );
}

/** The SF request: one case, and when the agent answers with a bundle instead
 * of a proposal, one answered follow-up under the same policy. */
async function invokeTwoStepTurnCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  ledger: ExaSpendLedger,
  chain: ChainState,
  fixture: TurnFixture,
): Promise<SourcingCanaryInvocation> {
  let execution = await executeTurn(
    context,
    providers,
    fixture,
    ledger,
    firstTurn,
  );
  rememberTurn(chain, fixture, execution.completion);
  let questionCount: number | null = null;
  let defaultedCount: number | null = null;
  let freeTextCount: number | null = null;
  if (
    execution.errorCategory === null &&
    execution.completion?.turnIntent === "clarify" &&
    chain.bundle !== undefined
  ) {
    questionCount = chain.bundle.questions.length;
    const answered = answeredConversation(chain);
    defaultedCount = answered.defaultedCount;
    freeTextCount = answered.freeTextCount;
    execution = mergeExecutions(
      execution,
      await executeTurn(
        context,
        providers,
        fixture,
        ledger,
        answered.conversation,
      ),
    );
    rememberTurn(chain, fixture, execution.completion);
  }
  return turnInvocation(
    context,
    execution,
    turnObservations(execution, {
      defaultedQuestionCount: defaultedCount,
      freeTextAnswerCount: freeTextCount,
      questionCount,
    }),
  );
}

// ---------------------------------------------------------------------------
// The scan cases
// ---------------------------------------------------------------------------

const scanRequestedMatchCount = 25;
const scanPageSize = 100;

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

const scanClock = {
  now: () => new Date(),
  sleepUntil: async (instant: Date) => {
    const wait = Math.max(0, instant.getTime() - Date.now());
    await new Promise<void>((resolve) => setTimeout(resolve, wait));
  },
};

/** The approved persona with every variant asking for at most the canary's
 * ten results, so each variant costs one base price however large the plan
 * the model wrote. */
export function clampedScanSpec(
  spec: SourcingChecklistSpecV2,
): SourcingChecklistSpecV2 {
  return Object.freeze({
    ...spec,
    queryPlan: Object.freeze({
      ...spec.queryPlan,
      variants: spec.queryPlan.variants.map((variant) =>
        Object.freeze({
          ...variant,
          numResults: Math.min(
            variant.numResults,
            sourcingCanaryScanMaxResultsPerVariant,
          ),
        }),
      ),
    }),
  });
}

/** Drives one scan run -- a root scan, or a continuation of `continueFrom` --
 * through the real page loop against the real people search and company
 * lookup, both behind the session's Exa ledger. The run holds its own ten-cent
 * cap and two-variant budget, so a continuation is held to the same bounds as
 * the scan it extends. */
async function invokeScanRun(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  ledger: ExaSpendLedger,
  chain: ChainState,
  continueFrom: InMemoryExaScanContinuationSource | null,
  asOfDateUtc: string,
): Promise<SourcingCanaryInvocation> {
  if (chain.proposal === undefined) return missingStateInvocation();
  const spec = clampedScanSpec(chain.proposal);
  const raw = await providers.exaPorts(context.exaApiKey);
  const spentBefore = ledger.spentMicroUsd();
  let companyCostMicroUsd = 0;
  const companyLookup = ledgerGatedCompanyLookup(
    raw.companyLookup,
    ledger,
    (charged) => {
      companyCostMicroUsd += charged;
    },
  );
  const search = ledgerGatedPeopleSearch(raw.peopleSearch, ledger);
  const jobId = randomUUID();
  const run = createInMemoryExaScanRun({
    continueFrom,
    costCapMicroUsd: sourcingCanaryScanCostCapMicroUsd,
    jobId,
    pageSize: scanPageSize,
    poolAsOfDate: asOfDateUtc,
    requestedMatchCount: scanRequestedMatchCount,
    runId: randomUUID(),
    specJson: spec,
    variantCap: sourcingCanaryScanVariantCap,
  });
  const outcome = await runInMemoryExaScan(
    run,
    { companyLookup, search },
    {
      clock: providers.companyFactsClock,
      // The page builds its own Exa provider over the lookup and the page's
      // employers; this one answers for no employer.
      provider: createExaCompanyFactsProvider(companyLookup, new Map(), {
        correlationId: jobId,
        now: () => new Date(),
      }),
      store: chain.store,
    },
    scanClock,
    jobId,
  );
  const snapshot = run.snapshot();
  const completed = outcome.outcome === "completed";
  if (completed || continueFrom === null) {
    chain.scan = Object.freeze({
      asOfDateUtc,
      rows: run.persistedRows(),
      source: run.continuationSource(),
    });
  }
  return Object.freeze({
    ...noSourcingCanaryFailureDetail,
    errorCategory: completed ? null : "provider_failure",
    exaCostMicroUsd: ledger.spentMicroUsd() - spentBefore,
    matchCount: snapshot.matchCount,
    model: null,
    observations: Object.freeze({
      ...emptySourcingCanaryObservations(),
      bandHistogram: Object.freeze({
        hidden: snapshot.hiddenCount,
        match: snapshot.matchCount,
        near_miss: snapshot.nearMissCount,
      }),
      carriedCount: continueFrom === null ? null : snapshot.carriedCount,
      companyCostMicroUsd,
      hiddenCount: snapshot.hiddenCount,
      nearMissCount: snapshot.nearMissCount,
      newPersonCount: run.persistedRows().length - snapshot.carriedCount,
      pageCount: snapshot.pageCount,
      scannedCount: snapshot.scannedCount,
      stopReason: completed ? outcome.stopReason : "failed",
      variantCount: snapshot.variantIndices.length,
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

async function invokeScanCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  ledger: ExaSpendLedger,
  chain: ChainState,
): Promise<SourcingCanaryInvocation> {
  return invokeScanRun(context, providers, ledger, chain, null, todayUtc());
}

/**
 * "Find more" over the chain's scan: the product's continuation, run through
 * the same page loop. It applies the continuation door's eligibility -- the
 * parent completed with a cursor in the `more_available` state that still names
 * a variant of the plan -- and otherwise records the case as not applicable
 * without a provider call, since a refused continuation is a fact about the
 * plan, not a failure of the canary. It likewise makes no call when the
 * scan's Matches already meet the target. The child starts at the parent's next
 * variant, inherits its pool date and company-facts cache and carries its rows
 * forward.
 */
async function invokeFindMoreCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  ledger: ExaSpendLedger,
  chain: ChainState,
): Promise<SourcingCanaryInvocation> {
  const parent = chain.scan;
  if (chain.proposal === undefined || parent === undefined) {
    return missingStateInvocation();
  }
  const spec = clampedScanSpec(chain.proposal);
  const refusal = inMemoryExaScanContinuationRefusal(parent.source, spec);
  if (refusal === "continuation_unavailable") return missingStateInvocation();
  const notApplicableReason =
    refusal === "plan_exhausted"
      ? parent.source.stopReason === "pool_exhausted"
        ? "pool_exhausted"
        : "plan_exhausted"
      : parent.source.matchCount >= scanRequestedMatchCount
        ? "target_already_met"
        : null;
  if (notApplicableReason === null) {
    return invokeScanRun(
      context,
      providers,
      ledger,
      chain,
      parent.source,
      parent.asOfDateUtc,
    );
  }
  const bands = { hidden: 0, match: 0, near_miss: 0 };
  for (const entry of parent.rows) {
    if (entry.row.band === "match") bands.match += 1;
    else if (entry.row.band === "near_miss") bands.near_miss += 1;
    else if (entry.row.band === "hidden") bands.hidden += 1;
  }
  return Object.freeze({
    ...noDispatchInvocation(
      Object.freeze({
        ...emptySourcingCanaryObservations(),
        bandHistogram: Object.freeze(bands),
        carriedCount: 0,
        companyCostMicroUsd: 0,
        hiddenCount: bands.hidden,
        nearMissCount: bands.near_miss,
        newPersonCount: 0,
        notApplicableReason,
        pageCount: 0,
        scannedCount: 0,
        stopReason: parent.source.stopReason,
        variantCount: 0,
      }),
    ),
    matchCount: bands.match,
  });
}

/** Widens the first tolerance-bearing requirement's allowance, the edit a
 * recruiter makes when a near-miss is close enough to count. A persona with
 * none is rescored unchanged: the zero-cost re-check is the point, not the
 * edit. */
export function widenedForRescore(
  spec: SourcingChecklistSpecV2,
): SourcingChecklistSpecV2 {
  const target = spec.requirements.find((requirement) => {
    const unit = sourcingChecklistAllowanceUnit(requirement.rule);
    return unit === "months" || unit === "years";
  });
  if (target === undefined) return spec;
  const years = sourcingChecklistAllowanceUnit(target.rule) === "years";
  return Object.freeze({
    ...spec,
    requirements: spec.requirements.map((requirement) =>
      requirement.id === target.id
        ? {
            ...requirement,
            allowance: years ? { max: 3, min: 2 } : { max: 24, min: 12 },
          }
        : requirement,
    ),
  });
}

async function invokeRescoreCase(
  chain: ChainState,
): Promise<SourcingCanaryInvocation> {
  const { proposal, scan } = chain;
  if (proposal === undefined || scan === undefined) {
    return missingStateInvocation();
  }
  // A rescore composes no provider port: its only dependency is the company
  // facts cache read below, so it has no route to a provider and the
  // observation of zero calls is structural. Intercepting the global `fetch`
  // would prove the same thing less legibly and is outside this repository's
  // reviewed ambient-access allowlist.
  const providerCalls = 0;
  const jobId = randomUUID();
  const claimToken = randomUUID();
  const rescore = createInMemoryRescore(scan.rows, claimToken);
  const persisted = await runInMemoryRescore(
    rescore,
    { loadCompanyFacts: chain.store.loadCompanyFacts },
    jobId,
    claimToken,
    widenedForRescore(proposal),
    scan.asOfDateUtc,
  );
  const bands = rescore.rescoredBands();
  const errorCategory = persisted ? null : "provider_failure";
  return Object.freeze({
    ...noSourcingCanaryFailureDetail,
    errorCategory,
    exaCostMicroUsd: 0,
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
 * company fact answers. Synthetic: it is asked of real scan survivors but
 * names nobody. */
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
  const { proposal, scan } = chain;
  if (proposal === undefined || scan === undefined) {
    return missingStateInvocation();
  }
  const judgementSpec = sourcingChecklistSpecV2Schema.parse({
    ...proposal,
    requirements: [
      ...proposal.requirements,
      {
        allowance: { max: null, min: null },
        id: nycJudgementRequirementId,
        label: nycJudgementRequirementLabel,
        origin: "chosen",
        rule: {
          companyIds: null,
          definitionId: null,
          kind: "judgement",
          max: null,
          min: null,
          minMonths: null,
          quantifier: null,
          scope: null,
          text: nycJudgementRequirementText,
          value: null,
          values: null,
        },
      },
    ],
  });

  // Stage the code survivors exactly as the scan worker does for a version
  // with a judgement criterion: everything the code checks did not hide is
  // held for the judge, with the evidence the code produced.
  const companyFacts = await chain.store.loadCompanyFacts(
    "exa",
    collectEmployerCompanyIds(scan.rows.map((entry) => entry.row)),
  );
  const evaluated = evaluateSourcingChecklist(
    judgementSpec,
    scan.rows.map((entry) => ({
      profileJson: entry.row.profileJson,
      providerRank: entry.row.providerRank,
    })),
    { asOfDateUtc: scan.asOfDateUtc, companyFacts, provider: "exa" },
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
      // The judge reads each survivor's employer description from the same
      // cache the scan filled, as the worker's evaluation job does.
      runJudgementBatchAttempts(evaluationPort, judge, jobId, batchIndex, {
        loadCompanyFacts: chain.store.loadCompanyFacts,
      }),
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
    ...noSourcingCanaryFailureDetail,
    errorCategory,
    exaCostMicroUsd: 0,
    matchCount: scoredCount,
    model: context.profileJudgementPrompt.model,
    observations: Object.freeze({
      ...emptySourcingCanaryObservations(),
      bandHistogram: Object.freeze(bandHistogram),
      judgedCount: scoredCount,
      scannedCount: scan.rows.length,
      survivorCount: survivors.length,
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
// The cohort's own fixture content: the two plain turns are short synthetic
// questions; the two reference requests are the plan's own section 10 wording,
// verbatim.
// ---------------------------------------------------------------------------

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

const plainAnswerFixture: TurnFixture = Object.freeze({
  companyName: "Warp",
  jobDescription: null,
  message: "Which companies compete with Warp?",
  roleBrainItems: Object.freeze([sdrBrainLine]),
  roleTitle: "Sales Development Representative",
});

const vagueWebSearchFixture: TurnFixture = Object.freeze({
  companyName: "Warp",
  jobDescription: null,
  message: "Find engineers at YC W21 companies",
  roleBrainItems: Object.freeze([]),
  roleTitle: "Software Engineer",
});

/** Plan section 10.2, verbatim. */
const sfEngineersFixture: TurnFixture = Object.freeze({
  companyName: "Warp",
  jobDescription:
    "Warp is hiring a Software Engineer in San Francisco. You will build and ship product features end to end.",
  message:
    "find me software engineers in SF who have worked at robinhood, palantir, or other high growth startups. They should have vested some equity at their current company but not stuck at the same company for too long.",
  roleBrainItems: Object.freeze([softwareEngineerBrainLine]),
  roleTitle: "Software Engineer",
});

/** Plan section 10.1, verbatim. */
const nycSdrFixture: TurnFixture = Object.freeze({
  companyName: "Warp",
  jobDescription:
    "Warp is hiring a Sales Development Representative in New York. You will research prospects, run outbound sequences and book meetings for account executives.",
  message:
    "SDRs who have worked at Ramp or other high growth startups based in NYC that have been at their current role for 1-2 years and have been promoted once.",
  roleBrainItems: Object.freeze([sdrBrainLine]),
  roleTitle: "Sales Development Representative",
});

/** The sentence the answer policy gives the last free-text question of each
 * request. */
const nycFreeTextAnswer =
  "Keep it to people who have carried a quota in an outbound role.";
const sfFreeTextAnswer = "Leave out people at staffing agencies.";

/** Marks a case whose ledger refused a call. The refusal is a budget failure,
 * not a quality finding: the run stops on it and the evidence names it. */
function withLedgerFinding(
  invocation: SourcingCanaryInvocation,
  refusalsBefore: number,
  ledger: ExaSpendLedger,
): SourcingCanaryInvocation {
  if (ledger.refusals() === refusalsBefore) return invocation;
  return Object.freeze({
    ...invocation,
    errorCategory: "credits",
    errorCode: exaBudgetExhaustedCode,
    failureReason: null,
    schemaAccepted: false,
    semanticAccepted: false,
  });
}

export function createInvoker(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders = systemSourcingCanaryProviders,
  exaCapMicroUsd: number = defaultExaSessionCapMicroUsd,
): (caseId: SourcingCanaryCaseId) => Promise<SourcingCanaryInvocation> {
  // One Exa ledger for the whole session, however many cases it runs, and the
  // in-memory state the dependent cases share, one chain per reference
  // request. They live only as long as this invoker, i.e. one execute run. The
  // NYC request is answered "today" to reproduce the reference method (plan
  // section 5.3); the SF request "while there".
  const ledger = createExaSpendLedger(exaCapMicroUsd);
  const chains: Record<ChainName, ChainState> = {
    nyc: newChain("today", nycFreeTextAnswer, providers.companyFactsClock),
    sf: newChain("while_there", sfFreeTextAnswer, providers.companyFactsClock),
  };
  const run = async (
    caseId: SourcingCanaryCaseId,
  ): Promise<SourcingCanaryInvocation> => {
    switch (caseId) {
      case "plain_answer_turn":
        return invokePlainTurnCase(
          context,
          providers,
          ledger,
          plainAnswerFixture,
        );
      case "vague_web_search_turn":
        return invokePlainTurnCase(
          context,
          providers,
          ledger,
          vagueWebSearchFixture,
        );
      case "nyc_sdr_clarify_turn":
        return invokeClarifyTurnCase(
          context,
          providers,
          ledger,
          chains.nyc,
          nycSdrFixture,
        );
      case "nyc_sdr_proposal_turn":
        return invokeProposalTurnCase(
          context,
          providers,
          ledger,
          chains.nyc,
          nycSdrFixture,
        );
      case "nyc_sdr_scan":
        return invokeScanCase(context, providers, ledger, chains.nyc);
      case "nyc_sdr_find_more":
        return invokeFindMoreCase(context, providers, ledger, chains.nyc);
      case "nyc_sdr_judgement":
        return invokeNycJudgementCase(context, providers, chains.nyc);
      case "nyc_sdr_rescore":
        return invokeRescoreCase(chains.nyc);
      case "sf_engineers_turn":
        return invokeTwoStepTurnCase(
          context,
          providers,
          ledger,
          chains.sf,
          sfEngineersFixture,
        );
      case "sf_engineers_scan":
        return invokeScanCase(context, providers, ledger, chains.sf);
    }
  };
  return async (caseId) => {
    planOf(caseId);
    const refusalsBefore = ledger.refusals();
    const spentBefore = ledger.spentMicroUsd();
    let invocation: SourcingCanaryInvocation;
    try {
      invocation = await run(caseId);
    } catch {
      // A case that threw may already have been charged: the ledger charges a
      // call that was sent even when it then fails. Read what it holds now, so
      // the evidence shows the dollars the session spent and not zero. The
      // error itself is dropped; only the closed category is recorded.
      invocation = Object.freeze({
        ...noDispatchInvocation(
          emptySourcingCanaryObservations(),
          "provider_failure",
        ),
        exaCostMicroUsd: ledger.spentMicroUsd() - spentBefore,
        usage: Object.freeze({
          inputTokens: 0,
          outputTokens: 0,
          status: "unknown" as const,
          toolCalls: 0,
        }),
      });
    }
    return withLedgerFinding(invocation, refusalsBefore, ledger);
  };
}

/** Every synthetic string this canary sends a provider. Exported so the
 * evidence test can prove none of them reaches the report. */
export function sourcingCanarySyntheticInputs(): readonly string[] {
  return Object.freeze([
    softwareEngineerBrainLine.text,
    sdrBrainLine.text,
    nycJudgementRequirementText,
    nycJudgementRequirementLabel,
    nycJudgementRequirementId,
    nycFreeTextAnswer,
    sfFreeTextAnswer,
    ...[
      plainAnswerFixture,
      vagueWebSearchFixture,
      sfEngineersFixture,
      nycSdrFixture,
    ].flatMap((fixture) => [
      fixture.companyName,
      ...(fixture.jobDescription === null ? [] : [fixture.jobDescription]),
      fixture.message,
      fixture.roleTitle,
      ...fixture.roleBrainItems.map((item) => item.text),
    ]),
  ]);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/** What a rehearsal report additionally carries: the cases the operator
 * asked for and the cases that therefore ran. */
export interface SourcingCanaryRehearsalScope {
  readonly cases: readonly SourcingCanaryCasePlan[];
  readonly requested: readonly SourcingCanaryCaseId[];
}

export function evidenceContents(
  report: SourcingCanaryReport,
  context: SourcingCanaryContext | undefined,
  phase: SourcingCanaryPhase = "initial",
  attempt?: SourcingCanaryAttemptTarget,
  rehearsal?: SourcingCanaryRehearsalScope,
): string {
  if (phase === "attempt" && attempt === undefined) {
    throw new Error("Attempt evidence needs its attempt target.");
  }
  if (phase === "rehearsal" && rehearsal === undefined) {
    throw new Error("A rehearsal report needs its scope.");
  }
  return `${JSON.stringify(
    {
      ...report,
      ...(phase === "attempt" && attempt !== undefined
        ? { attempt: attempt.attempt }
        : {}),
      ...(phase === "rehearsal" && rehearsal !== undefined
        ? {
            rehearsal: {
              ran: rehearsal.cases.map((item) => item.id),
              requested: rehearsal.requested,
            },
          }
        : {}),
      cohort: rehearsal?.cases ?? sourcingCanaryCases,
      // The session's Exa spend, as the ledger charged it case by case: the
      // cap it ran under and what the cases cost, so a stopped run still shows
      // how far it got.
      exaSpend: {
        capMicroUsd: Math.round(report.reservation.exaUsdCap * 1_000_000),
        spentMicroUsd: report.cases.reduce(
          (sum, item) => sum + item.exaCostMicroUsd,
          0,
        ),
      },
      formatVersion:
        phase === "rehearsal"
          ? sourcingCanaryRehearsalFormat
          : phase === "attempt"
            ? sourcingCanaryAttemptFormat
            : sourcingCanaryExecuteFormat,
      ...(phase === "attempt" && attempt !== undefined
        ? {
            predecessorEvidence: {
              path: attempt.predecessorRepoPath,
              sha256: attempt.predecessorSha256,
            },
          }
        : {}),
      promptPins:
        context === undefined ? [] : sourcingCanaryPromptPins(context),
    },
    null,
    2,
  )}\n`;
}

function systemDependencies(
  expectedCommit: string,
  phase: SourcingCanaryPhase,
  exaCapMicroUsd: number,
  attempt?: SourcingCanaryAttemptTarget,
  rehearsal?: Readonly<{
    out: string;
    scope: SourcingCanaryRehearsalScope;
  }>,
): SourcingCanaryDependencies {
  let approvedContext: SourcingCanaryContext | undefined;
  return Object.freeze({
    createInvoker: async (context: unknown) => {
      if (context !== approvedContext || approvedContext === undefined) {
        throw new Error("Sourcing canary preflight failed.");
      }
      return createInvoker(
        approvedContext,
        systemSourcingCanaryProviders,
        exaCapMicroUsd,
      );
    },
    now: () => new Date(),
    preflight: async () => {
      const result = await collectSourcingCanaryPreflight(
        expectedCommit,
        phase,
        attempt,
      );
      approvedContext = result.context;
      return result;
    },
    record: async (report: SourcingCanaryReport, initial: boolean) => {
      if (phase === "rehearsal" && rehearsal !== undefined) {
        // A rehearsal has no one-shot guard: every write replaces the last,
        // so a report is always the latest state of the latest rehearsal.
        await prepareSourcingCanaryRehearsalOutput(rehearsal.out);
        await writeCanaryEvidenceFile(
          rehearsal.out,
          evidenceContents(
            report,
            approvedContext,
            phase,
            undefined,
            rehearsal.scope,
          ),
          false,
        );
        return;
      }
      await writeCanaryEvidenceFile(
        sourcingCanaryOwnEvidencePath(phase, attempt),
        evidenceContents(report, approvedContext, phase, attempt),
        initial,
      );
    },
  });
}

const sourcingCanaryUsage =
  "Usage: pnpm local:sourcing:canary -- preview | execute --confirm-reviewed-pro-490 <commit> workspace-owner workflows-openai-project | attempt --confirm-reviewed-pro-490-attempt <N> <predecessor-sha256> <commit> workspace-owner workflows-openai-project | rehearse --cases <case-id,case-id,...> --out <path-outside-canary-evidence>.json workspace-owner workflows-openai-project; any live form accepts --exa-cap-usd <dollars> to change the five-dollar Exa session cap";

/** The comma-separated ids an operator typed, or null when the list is empty,
 * carries an empty item or repeats one. */
function parseRehearsalCaseIds(value: string): readonly string[] | null {
  const ids = value.split(",").map((id) => id.trim());
  if (ids.some((id) => id === "") || new Set(ids).size !== ids.length) {
    return null;
  }
  return Object.freeze(ids);
}

export async function runSourcingCanaryCli(
  rawArguments: readonly string[],
  dependencies?: SourcingCanaryDependencies,
): Promise<number> {
  const withoutSeparator =
    rawArguments[0] === "--" ? rawArguments.slice(1) : rawArguments;
  // The only way to change the Exa session cap is this flag, and a malformed
  // one is refused rather than defaulted.
  const capFlag = extractExaCapUsdFlag(withoutSeparator);
  if (!capFlag.ok) {
    console.error(capFlag.message);
    console.error(sourcingCanaryUsage);
    return 2;
  }
  const parsedArguments = capFlag.args;
  const exaCapMicroUsd = capFlag.capMicroUsd ?? defaultExaSessionCapMicroUsd;
  // A zero-argument invocation defaults to `preview` (unlike A14/A15's named
  // phases, this cohort has exactly one always-safe default mode), but an
  // explicit mode name must otherwise match one of the four forms exactly.
  const mode = parsedArguments.length === 0 ? "preview" : parsedArguments[0];
  if (
    (mode !== "preview" &&
      mode !== "execute" &&
      mode !== "attempt" &&
      mode !== "rehearse") ||
    (mode === "preview" && parsedArguments.length > 1) ||
    (mode === "execute" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-pro-490")) ||
    (mode === "attempt" &&
      (parsedArguments.length !== 7 ||
        parsedArguments[1] !== "--confirm-reviewed-pro-490-attempt")) ||
    (mode === "rehearse" &&
      (parsedArguments.length !== 7 ||
        parsedArguments[1] !== "--cases" ||
        parsedArguments[3] !== "--out"))
  ) {
    console.error(sourcingCanaryUsage);
    return 2;
  }
  let attempt: SourcingCanaryAttemptTarget | undefined;
  if (mode === "attempt") {
    const attemptNumber = parseSourcingCanaryAttemptNumber(
      parsedArguments[2] ?? "",
    );
    const predecessorSha256 = parsedArguments[3] ?? "";
    if (attemptNumber === null || !/^[0-9a-f]{64}$/u.test(predecessorSha256)) {
      console.error(sourcingCanaryUsage);
      return 2;
    }
    attempt = sourcingCanaryAttemptTarget(attemptNumber, predecessorSha256);
  }

  // A rehearsal runs only the named cases and their dependencies, and writes
  // its report to a scratch file the operator names, never to `scripts/local/canary-evidence/`.
  let rehearsal:
    | Readonly<{
        out: string;
        scope: SourcingCanaryRehearsalScope;
      }>
    | undefined;
  if (mode === "rehearse") {
    const requested = parseRehearsalCaseIds(parsedArguments[2] ?? "");
    const out = resolveSourcingCanaryRehearsalOutput(parsedArguments[4] ?? "");
    if (requested === null || out === null) {
      console.error(
        requested === null
          ? "A rehearsal needs a non-empty list of distinct case ids."
          : "A rehearsal's --out must be a .json file outside scripts/local/canary-evidence/.",
      );
      console.error(sourcingCanaryUsage);
      return 2;
    }
    const resolved = resolveSourcingCanaryRehearsalCases(requested);
    if ("unknown" in resolved) {
      console.error(
        `Unknown case ids: ${resolved.unknown.join(", ")}. Known: ${sourcingCanaryCaseIds.join(", ")}.`,
      );
      return 2;
    }
    rehearsal = Object.freeze({
      out,
      scope: Object.freeze({
        cases: resolved.cases,
        requested: Object.freeze(requested as readonly SourcingCanaryCaseId[]),
      }),
    });
  }

  const live = mode !== "preview";
  const phase: SourcingCanaryPhase =
    mode === "attempt"
      ? "attempt"
      : mode === "rehearse"
        ? "rehearsal"
        : "initial";
  // An attempt carries its number and the predecessor's hash before the
  // commit and the two authorization words; a rehearsal has no commit, and its
  // authorization words follow its two flags.
  const offset = mode === "attempt" || mode === "rehearse" ? 2 : 0;
  const expectedCommit =
    mode === "rehearse"
      ? "HEAD"
      : live
        ? (parsedArguments[2 + offset] ?? null)
        : null;
  const cases = rehearsal?.scope.cases ?? sourcingCanaryCases;
  const report = await runSourcingCanary(
    live ? "execute" : "preview",
    expectedCommit,
    Object.freeze({
      operator: parsedArguments[3 + offset] ?? "unconfirmed",
      project: parsedArguments[4 + offset] ?? "unconfirmed",
    }),
    dependencies ??
      systemDependencies(
        expectedCommit ?? "",
        phase,
        exaCapMicroUsd,
        attempt,
        rehearsal,
      ),
    cases,
    phase,
    exaCapMicroUsd,
  );
  console.log(JSON.stringify({ ...report, cohort: cases }, null, 2));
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
