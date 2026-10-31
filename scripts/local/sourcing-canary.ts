import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import {
  collectEmployerCompanyIds,
  evaluateSourcingChecklist,
  runSourcingJudgementBatch,
  sourcingJudgementBatchMaxAttempts,
  runSourcingRun,
  setSourcingChecklistAllowance,
  type CompanyFactsClockPort,
  type CompanyFactsProviderPort,
  type CompleteSourcingChatTurnCommand,
  type RunSourcingJudgementBatchOutcome,
  type SettleSourcingJudgementBatchCommand,
  type SourcingChatRecentTurn,
  type SourcingChatTurnClaim,
  type SourcingChatTurnSourceLine,
  type SourcingJudgementBatchCriterion,
  type SourcingJudgementBatchRow,
  type SourcingProfileJudgePort,
  type SourcingRunEvaluationPort,
  type SourcingRunPort,
  type SourcingRunScoredRow,
  type SourcingRunSearchPort,
} from "@provena/application";
import {
  forEachSourcingChecklistPredicate,
  isSourcingChecklistSpec,
  sourcingChecklistJudgementCriteria,
  sourcingSearchSpecSchema,
  type SourcingChatOptionQuestion,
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
  type SourcingCanaryGrowthWindow,
} from "./sourcing-canary-answers.js";
import {
  createSourcingCanaryCreditLedger,
  emptySourcingCanaryObservations,
  noSourcingCanaryFailureDetail,
  resolveSourcingCanaryRehearsalCases,
  runSourcingCanary,
  sourcingCanaryCaseIds,
  sourcingCanaryCases,
  sourcingCanaryRunSearchWorstCaseCredits,
  sourcingCanaryScanCreditCap,
  sourcingChatTurnSchemaVersion,
  type SourcingCanaryCaseId,
  type SourcingCanaryCasePlan,
  type SourcingCanaryCreditLedger,
  type SourcingCanaryDependencies,
  type SourcingCanaryInvocation,
  type SourcingCanaryObservations,
  type SourcingCanaryPhase,
  type SourcingCanaryReport,
} from "./sourcing-canary-core.js";
import {
  createInMemoryRescore,
  createInMemoryScanRun,
  inMemoryScanContinuationRefusal,
  runInMemoryRescore,
  runInMemoryScan,
  type InMemoryScanContinuationSource,
  type InMemoryScanRow,
} from "./sourcing-canary-scan.js";
import {
  mergeExecutions,
  runInstrumentedTurn,
  unreachable,
  type SourcingChatWireExchange,
  type SourcingTurnProviders,
  type TurnExecution,
} from "./sourcing-turn-harness.js";
import {
  collectSourcingCanaryPreflight,
  localSourcingCanaryPredecessorEvidenceRepoPath,
  localSourcingCanaryPredecessorEvidenceSha256,
  parseSourcingCanaryAttemptNumber,
  prepareSourcingCanaryRehearsalOutput,
  resolveSourcingCanaryRehearsalOutput,
  sourcingCanaryAttemptFormat,
  sourcingCanaryAttemptTarget,
  sourcingCanaryContinuationFormat,
  sourcingCanaryOwnEvidencePath,
  sourcingCanaryPromptPins,
  sourcingCanaryRehearsalFormat,
  type SourcingCanaryAttemptTarget,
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

/** The worker spends the judge's attempts one step at a time; the canary spends
 * them in one loop and stops at the first scored or non-retryable outcome. */
async function runJudgementBatchAttempts(
  port: SourcingRunEvaluationPort,
  judge: SourcingProfileJudgePort,
  jobId: string,
  batchIndex: number,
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
    last = await runSourcingJudgementBatch(port, judge, jobId, batchIndex);
    if (last.outcome !== "unscored" || !last.retryable) return last;
  }
  return last;
}

/**
 * F14 (PRO-264). Mirrors A15 (`ai-account-canary.ts`): real provider
 * adapters (OpenAI, Crust) driven through the real application use cases
 * (`runSourcingChatTurn`, `runSourcingRun`, `runSourcingJudgementBatch`)
 * against inline, frozen in-memory ports with `unreachable` stubs, so nothing
 * is written to PostgreSQL. Only `preview` (the default) is safe to run
 * without a reviewed go-ahead; `execute` makes real, billed provider calls.
 *
 * `continue` (S7, PRO-306) is A14's continuation shape: `execute` is one-shot
 * (its evidence file is its own guard), and the first live attempt failed at
 * `simple_turn` on an OpenAI strict-schema rejection before any tokens or
 * credits were spent. `continue` re-runs the whole cohort with the same caps
 * and reservation, writes its own evidence file, and is blocked unless the
 * pinned failed first-attempt evidence is on record and no continuation file
 * exists yet.
 *
 * `attempt` is the same shape for every later retry (attempt 3 and up): each
 * attempt writes `scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_ATTEMPT_<N>_EVIDENCE.json`
 * (`local-sourcing-canary-attempt-v1`, which is also its own one-shot guard)
 * and is blocked unless the failed evidence of the attempt before it -- the
 * continuation file for attempt 3, attempt N-1's own file after that -- exists
 * with exactly the SHA-256 the operator pinned on the command line.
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
export interface SourcingCanaryProviders extends SourcingTurnProviders {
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
    baseEstimate: null,
    baseSpec: conversation.baseSpec,
    baseVersionEstimated: false,
    baseVersionId: conversation.baseSpec === null ? null : randomUUID(),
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

/** What precedes a turn: earlier turns of the same Role and, for an answered
 * bundle, this turn's own resolved answers and the message the request door
 * composes from them. */
type TurnConversation = Readonly<{
  answers: readonly SourcingChatResolvedAnswer[] | null;
  /** The saved version a follow-up turn edits, or null for a first turn. */
  baseSpec: SourcingChecklistSpec | null;
  message: string | null;
  recentTurns: readonly SourcingChatRecentTurn[];
}>;

const firstTurn: TurnConversation = Object.freeze({
  answers: null,
  baseSpec: null,
  message: null,
  recentTurns: Object.freeze([]),
});

/** The SF follow-up sent when the first turn saved a checklist instead of
 * asking: it asks for the estimate the answered turn would otherwise have
 * produced, so `estimate_checklist` is still exercised either way. */
const sfEstimateFollowUpMessage =
  "Before we run this, estimate how many people we can expect to find and roughly what it will cost.";

/**
 * One real sourcing chat turn for a canary case: the case's claim, run
 * through the shared instrumented turn.
 */
async function executeTurn(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  fixture: TurnFixture,
  ledger: SourcingCanaryCreditLedger,
  companyFacts: LocalCompanyFacts | null,
  conversation: TurnConversation,
): Promise<TurnExecution> {
  return runInstrumentedTurn({
    claim: turnClaim(fixture, context.turnPrompt, randomUUID(), conversation),
    companyFacts,
    crustApiKey: context.crustApiKey,
    ledger,
    openAiApiKey: context.openAiApiKey,
    providers,
  });
}

/**
 * What every turn case records about its own answer, whichever case it is:
 * the kind of spec it saved (`none` for a question or a failure), how many
 * questions it asked, whether a saved checklist names an employer definition,
 * and whether the adapter spent its repair round. Counts and closed labels
 * only.
 */
function turnObservations(
  execution: TurnExecution,
  extra: Partial<SourcingCanaryObservations> = {},
): SourcingCanaryObservations {
  const completion = execution.completion;
  const spec = savedChecklistSpec(completion);
  return Object.freeze({
    ...emptySourcingCanaryObservations(),
    definitionRequirement:
      spec === undefined ? null : hasDefinitionRequirement(spec),
    poolLocationFilter: spec === undefined ? null : hasPoolLocationFilter(spec),
    questionCount: completion?.questions?.length ?? null,
    repairRoundUsed: execution.repairRoundUsed,
    specKind: specKindOf(completion) ?? "none",
    ...extra,
  });
}

function turnInvocation(
  context: SourcingCanaryContext,
  execution: TurnExecution,
  observations: SourcingCanaryObservations = turnObservations(execution),
): SourcingCanaryInvocation {
  return Object.freeze({
    crustCreditsUsed: execution.crustCreditsUsedMilli / 1000,
    errorCategory: execution.errorCategory,
    errorCode: execution.errorCode,
    failureIssues: execution.failureIssues,
    failureReason: execution.failureReason,
    ungroundedCompanyIdCount: execution.ungroundedCompanyIdCount,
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
    stopSourcingRun: unreachable,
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
      ...noSourcingCanaryFailureDetail,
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
      runJudgementBatchAttempts(evaluationPort, judge, jobId, batchIndex),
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
    ...noSourcingCanaryFailureDetail,
    crustCreditsUsed: (port.creditsUsedMilli() ?? 0) / 1000,
    errorCategory,
    matchCount: scoredCount,
    model: context.profileJudgementPrompt.model,
    observations: Object.freeze({
      ...emptySourcingCanaryObservations(),
      judgedCount: scoredCount,
      survivorCount: rows.length,
    }),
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
  /** How the answer policy settles a growth-timing question for this
   * reference request. */
  readonly growthWindow: SourcingCanaryGrowthWindow;
  /** The company-facts cache, shared so a scan reuses what a turn's estimate
   * already fetched, exactly as the product's PostgreSQL cache is. */
  store: InMemoryCompanyFactsStore | undefined;
  bundle:
    | Readonly<{
        agentReply: string;
        message: string;
        questions: readonly (
          SourcingChatOptionQuestion | SourcingChatQuestion
        )[];
      }>
    | undefined;
  /** The first turn's reply when it saved a checklist rather than asking. */
  firstReply: string | undefined;
  /** The lineage tip's persisted rows: the scan's own, replaced by the
   * continuation's (parent rows carried plus its own) once "Find more" runs.
   * `source` is what a continuation of it would read from its parent. */
  scan:
    | Readonly<{
        asOfDateUtc: string;
        rows: readonly InMemoryScanRow[];
        source: InMemoryScanContinuationSource;
      }>
    | undefined;
  spec: SourcingChecklistSpec | undefined;
}

function newChain(growthWindow: SourcingCanaryGrowthWindow): ChainState {
  return {
    bundle: undefined,
    firstReply: undefined,
    growthWindow,
    scan: undefined,
    spec: undefined,
    store: undefined,
  };
}

/** A case that would read state an earlier case never produced. Nothing is
 * dispatched; the run stops on it. */
function missingStateInvocation(): SourcingCanaryInvocation {
  return Object.freeze({
    ...noSourcingCanaryFailureDetail,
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

const poolLocationFields: ReadonlySet<string> = new Set([
  "person_city",
  "person_region",
  "person_country",
]);

/** Whether the pool carries a person location the recruiter asked for --
 * what "based in NYC" becomes, rather than a judgement about the profile. */
function hasPoolLocationFilter(spec: SourcingChecklistSpec): boolean {
  return spec.filters.some(
    (filter) =>
      (filter.derived ?? null) === null && poolLocationFields.has(filter.field),
  );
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
  } else {
    const spec = savedChecklistSpec(completion);
    if (spec !== undefined && completion !== undefined) {
      chain.spec = spec;
      chain.firstReply = completion.agentReply;
    }
  }
  return turnInvocation(context, execution);
}

/** The follow-up turn that answers a question bundle: the deterministic
 * policy chooses each answer, the request door's composed message is
 * reproduced, and the first turn sits in `recentTurns` exactly as the claim
 * would carry it. */
function answeredConversation(
  bundle: NonNullable<ChainState["bundle"]>,
  growthWindow: SourcingCanaryGrowthWindow,
): Readonly<{
  conversation: TurnConversation;
  defaultedCount: number;
}> {
  const { answers, defaultedCount } = answerSourcingChatQuestions(
    bundle.questions,
    growthWindow,
  );
  return Object.freeze({
    conversation: Object.freeze({
      answers,
      baseSpec: null,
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
  if (chain.bundle === undefined) {
    return invokeEstimateFollowUpCase(
      context,
      providers,
      chain,
      fixture,
      caseId,
    );
  }
  const { conversation, defaultedCount } = answeredConversation(
    chain.bundle,
    chain.growthWindow,
  );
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
  return turnInvocation(
    context,
    execution,
    turnObservations(execution, {
      defaultedQuestionCount: defaultedCount,
      questionCount: chain.bundle.questions.length,
    }),
  );
}

/** The SF second turn when the first turn saved a checklist without asking:
 * a follow-up on that saved version asking for the estimate. */
async function invokeEstimateFollowUpCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
  fixture: TurnFixture,
  caseId: SourcingCanaryCaseId,
): Promise<SourcingCanaryInvocation> {
  const base = chain.spec;
  const firstReply = chain.firstReply;
  if (base === undefined || firstReply === undefined) {
    return missingStateInvocation();
  }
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
    Object.freeze({
      answers: null,
      baseSpec: base,
      message: sfEstimateFollowUpMessage,
      recentTurns: Object.freeze([
        Object.freeze({
          agentReply: firstReply,
          answers: null,
          memberMessage: fixture.message,
          questions: null,
        }),
      ]),
    }),
  );
  chain.spec = savedChecklistSpec(execution.completion) ?? base;
  return turnInvocation(
    context,
    execution,
    turnObservations(execution, {
      defaultedQuestionCount: 0,
      questionCount: 0,
    }),
  );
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
    const answered = answeredConversation(bundle, chain.growthWindow);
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
  return turnInvocation(
    context,
    execution,
    turnObservations(execution, {
      defaultedQuestionCount: questionCount === 0 ? null : defaultedCount,
      questionCount: questionCount === 0 ? null : questionCount,
    }),
  );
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

const scanClock = {
  now: () => new Date(),
  sleepUntil: async (instant: Date) => {
    const wait = Math.max(0, instant.getTime() - Date.now());
    await new Promise<void>((resolve) => setTimeout(resolve, wait));
  },
};

/** Drives one scan run -- a root scan, or a continuation of `continueFrom` --
 * through the real page loop against the real paged search and company-facts
 * provider. Both share the run's 30-credit cap and its own page budget, so a
 * continuation is held to the same bounds as the scan it extends. */
async function invokeScanRun(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
  caseId: SourcingCanaryCaseId,
  continueFrom: InMemoryScanContinuationSource | null,
  asOfDateUtc: string,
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
  const run = createInMemoryScanRun({
    continueFrom,
    creditCapMilli: sourcingCanaryScanCreditCap * 1000,
    jobId,
    pageSize: scanPageSize,
    poolAsOfDate: asOfDateUtc,
    requestedMatchCount: scanRequestedMatchCount,
    runId: randomUUID(),
    specJson: spec,
  });
  const outcome = await runInMemoryScan(
    run,
    search,
    facts.ports,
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
      carriedCount: continueFrom === null ? null : snapshot.carriedCount,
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

async function invokeScanCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
  caseId: SourcingCanaryCaseId,
): Promise<SourcingCanaryInvocation> {
  return invokeScanRun(context, providers, chain, caseId, null, todayUtc());
}

/**
 * "Find more" over the chain's scan: the product's continuation, run through
 * the same page loop. It applies `request_sourcing_run`'s eligibility -- the
 * parent completed on `target_reached`, `credit_cap` or `page_cap` with a real
 * `more_available` cursor -- and otherwise records the case as not applicable
 * without a provider call, since a refused continuation is a fact about the
 * pool, not a failure of the canary. It likewise makes no call when the scan's
 * Matches already meet the target: the web action's target is the lineage-wide
 * total, so there is nothing left to find. The child inherits the parent's
 * pool date, cursor and company-facts cache, and carries its rows forward.
 */
async function invokeFindMoreCase(
  context: SourcingCanaryContext,
  providers: SourcingCanaryProviders,
  chain: ChainState,
  caseId: SourcingCanaryCaseId,
): Promise<SourcingCanaryInvocation> {
  const parent = chain.scan;
  if (chain.spec === undefined || parent === undefined) {
    return missingStateInvocation();
  }
  const refusal = inMemoryScanContinuationRefusal(parent.source);
  const notApplicableReason =
    refusal === "no_cursor"
      ? "no_cursor"
      : refusal !== null
        ? "pool_exhausted"
        : parent.source.matchCount >= scanRequestedMatchCount
          ? "target_already_met"
          : null;
  if (notApplicableReason === null) {
    return invokeScanRun(
      context,
      providers,
      chain,
      caseId,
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
    ...noSourcingCanaryFailureDetail,
    crustCreditsUsed: 0,
    errorCategory: null,
    matchCount: bands.match,
    model: null,
    observations: Object.freeze({
      ...emptySourcingCanaryObservations(),
      bandHistogram: Object.freeze(bands),
      carriedCount: 0,
      companyCreditsUsed: 0,
      hiddenCount: bands.hidden,
      nearMissCount: bands.near_miss,
      notApplicableReason,
      pageCount: 0,
      scannedCount: 0,
      stopReason: parent.source.stopReason,
    }),
    perRoundModelMs: Object.freeze([]),
    perToolMs: Object.freeze([]),
    schemaAccepted: true,
    semanticAccepted: true,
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
    { loadCompanyFacts: store.loadCompanyFacts },
    jobId,
    claimToken,
    widenedForRescore(spec),
    scan.asOfDateUtc,
  );
  const bands = rescore.rescoredBands();
  const errorCategory = persisted ? null : "provider_failure";
  return Object.freeze({
    ...noSourcingCanaryFailureDetail,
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
    "crust",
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
      runJudgementBatchAttempts(evaluationPort, judge, jobId, batchIndex),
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
    crustCreditsUsed: 0,
    errorCategory,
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
  // The NYC request is answered "today" to reproduce the reference method
  // (plan section 5.3); the SF request "while there".
  const chains: Record<ChainName, ChainState> = {
    nyc: newChain("today"),
    sf: newChain("while_there"),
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
      case "nyc_sdr_find_more":
        return invokeFindMoreCase(context, providers, chains.nyc, caseId);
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
    sfEstimateFollowUpMessage,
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
      formatVersion:
        phase === "rehearsal"
          ? sourcingCanaryRehearsalFormat
          : phase === "attempt"
            ? sourcingCanaryAttemptFormat
            : phase === "continuation"
              ? sourcingCanaryContinuationFormat
              : "local-sourcing-canary-v1",
      ...(phase === "continuation"
        ? {
            predecessorEvidence: {
              path: localSourcingCanaryPredecessorEvidenceRepoPath,
              sha256: localSourcingCanaryPredecessorEvidenceSha256,
            },
          }
        : {}),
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
      return createInvoker(approvedContext);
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
  "Usage: pnpm local:sourcing:canary -- preview | execute --confirm-reviewed-f14 <commit> workspace-owner workflows-openai-project | continue --confirm-reviewed-s7-continuation <commit> workspace-owner workflows-openai-project | attempt --confirm-reviewed-s7-attempt <N> <predecessor-sha256> <commit> workspace-owner workflows-openai-project | rehearse --cases <case-id,case-id,...> --out <path-outside-docs>.json workspace-owner workflows-openai-project";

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
  arguments_: readonly string[],
  dependencies?: SourcingCanaryDependencies,
): Promise<number> {
  const parsedArguments =
    arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  // A zero-argument invocation defaults to `preview` (unlike A14/A15's named
  // phases, this cohort has exactly one always-safe default mode), but an
  // explicit mode name must otherwise match one of the five forms exactly.
  const mode = parsedArguments.length === 0 ? "preview" : parsedArguments[0];
  if (
    (mode !== "preview" &&
      mode !== "execute" &&
      mode !== "continue" &&
      mode !== "attempt" &&
      mode !== "rehearse") ||
    (mode === "preview" && parsedArguments.length > 1) ||
    (mode === "execute" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-f14")) ||
    (mode === "continue" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-s7-continuation")) ||
    (mode === "attempt" &&
      (parsedArguments.length !== 7 ||
        parsedArguments[1] !== "--confirm-reviewed-s7-attempt")) ||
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
      : mode === "continue"
        ? "continuation"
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
      systemDependencies(expectedCommit ?? "", phase, attempt, rehearsal),
    cases,
    phase,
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
