import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import {
  runSourcingChatTurn,
  runSourcingJudgementBatchWithRetries,
  runSourcingRun,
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
} from "@provena/application";

import { writeCanaryEvidenceFile } from "./ai-account-canary.js";
import {
  createSourcingCanaryCreditLedger,
  runSourcingCanary,
  sourcingCanaryCases,
  sourcingCanaryFindCompaniesWorstCaseCredits,
  sourcingCanaryPreviewPeopleWorstCaseCredits,
  type SourcingCanaryCaseId,
  type SourcingCanaryDependencies,
  type SourcingCanaryInvocation,
  type SourcingCanaryReport,
} from "./sourcing-canary-core.js";
import {
  collectSourcingCanaryPreflight,
  localSourcingCanaryEvidencePath,
  sourcingCanaryPromptPins,
  type SourcingCanaryContext,
  type SourcingCanaryPromptRow,
} from "./sourcing-canary-system.js";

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

// ---------------------------------------------------------------------------
// Instrumentation: wraps the real ports so the evidence can carry per-tool
// timing and counts without ever touching the message, spec, or profile
// content flowing through them.
// ---------------------------------------------------------------------------

type ToolName =
  "explore_values" | "find_companies" | "preview_people" | "resolve";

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
      if (
        !ledger.reserveSearchCall(sourcingCanaryPreviewPeopleWorstCaseCredits)
      ) {
        return Object.freeze({
          creditsUsedMilli: null,
          dispatched: false as const,
          errorCode: "provider_rate_limited" as const,
          outcome: "failed" as const,
        });
      }
      const before = Date.now();
      const outcome = await inner.previewPeople(request, context);
      recordTool(instrumentation, "preview_people", Date.now() - before);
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
): SourcingChatTurnClaim {
  return Object.freeze({
    aiRunId: randomUUID(),
    answers: null,
    baseSpec: null,
    baseVersionEstimated: false,
    baseVersionId: null,
    claimToken: randomUUID(),
    companyId: randomUUID(),
    companyName: fixture.companyName,
    jobId,
    memberMessage: fixture.message,
    model: prompt.model,
    outputSchema: prompt.outputSchema,
    promptTemplate: prompt.promptTemplate,
    promptVersionId: prompt.id,
    reasoningEffort: prompt.reasoningEffort,
    recentTurns: Object.freeze([]) as readonly SourcingChatRecentTurn[],
    roleId: randomUUID(),
    roleTitle: fixture.roleTitle,
    schemaVersion: 2,
    sources: fixture.roleBrainItems,
    strategyId: null,
    turnId: randomUUID(),
  });
}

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

async function invokeTurnCase(
  context: SourcingCanaryContext,
  fixture: TurnFixture,
): Promise<SourcingCanaryInvocation> {
  const jobId = randomUUID();
  const claim = turnClaim(fixture, context.turnPrompt, jobId);
  const port = createCanaryChatTurnPort(claim, jobId);
  const ledger = createSourcingCanaryCreditLedger(
    3 * sourcingCanaryPreviewPeopleWorstCaseCredits +
      sourcingCanaryFindCompaniesWorstCaseCredits,
  );
  const instrumentation = newInstrumentation();
  let crustCreditsUsedMilli = 0;
  // Dynamic for the same reason as the OpenAI sender below:
  // `sourcing-local-tools.ts`'s own Crust adapter factories are themselves
  // async and dynamically import `@provena/integrations/crust`, whose
  // adapters begin with `import "server-only"`.
  const { createLocalSourcingChatTools } =
    await import("./sourcing-local-tools.js");
  const rawTools = await createLocalSourcingChatTools(context.crustApiKey);
  const tools = Object.freeze({
    // S4 (PRO-304): this canary exercises F4-F13's tool set only; company
    // facts (the estimate_checklist tool's own port bundle) are out of its
    // scope, so the tool stays unoffered here exactly as an unconfigured
    // deployable would leave it.
    companyFacts: null,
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
  // Dynamic, deferred to this call: `openai-sourcing-chat.ts` begins with
  // `import "server-only"`, which throws unconditionally unless resolved
  // under `--conditions=react-server` (only `execute` mode ever reaches
  // here; `preview` mode and this canary's own tests never do), mirroring
  // `ai-account-canary.ts`'s own dynamic `import("@provena/integrations/role-brain/openai")`.
  const {
    createOpenAISourcingChatAgentFromSender,
    createOpenAISourcingChatSender,
  } = await import("@provena/integrations/sourcing-chat/openai");
  const sender = createOpenAISourcingChatSender(context.openAiApiKey);
  const agent: SourcingChatAgentPort = createOpenAISourcingChatAgentFromSender({
    create: async (body, options) => {
      const before = Date.now();
      try {
        return await sender.create(body, options);
      } finally {
        perRoundModelMs.push(Date.now() - before);
      }
    },
  });

  const clock = { now: () => new Date() };
  let result;
  try {
    result = await runSourcingChatTurn(port, agent, tools, jobId, clock);
  } catch {
    result = undefined;
  }

  const completion = port.completion();
  const failure = port.failure();
  const errorCategory =
    result?.outcome === "completed" || result?.outcome === "unchanged"
      ? null
      : safeErrorCategory(failure?.errorCode ?? "provider_failure");

  const webSourceCount = completion?.webSources.length ?? 0;
  return Object.freeze({
    crustCreditsUsed: crustCreditsUsedMilli / 1000,
    errorCategory,
    matchCount: null,
    perRoundModelMs: Object.freeze(perRoundModelMs),
    perToolMs: Object.freeze(instrumentation.perToolMs),
    schemaAccepted: errorCategory === null,
    semanticAccepted: errorCategory === null,
    tierHistogram: null,
    toolCounts: toolCountsWithWebSearch(instrumentation, webSourceCount),
    usage: Object.freeze({
      inputTokens: completion?.inputTokenCount ?? 0,
      outputTokens: completion?.outputTokenCount ?? 0,
      status:
        completion !== undefined ? ("reported" as const) : ("unknown" as const),
      toolCalls: result?.toolCallCount ?? 0,
    }),
  });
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

export function createCanaryRunEvaluationPort(
  jobId: string,
  runId: string,
  criteria: readonly SourcingJudgementBatchCriterion[],
  batches: readonly (readonly Readonly<{
    id: string;
    row: SourcingRunScoredRow;
  }>[])[],
  prompt: SourcingCanaryPromptRow,
): SourcingRunEvaluationPort & {
  readonly settlements: () => readonly SettleSourcingJudgementBatchCommand[];
} {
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
          codeChecklistEvidence: null,
          profileJson: entry.row.profileJson,
          provisionalBand: null,
          provisionalMatchScore: null,
          resultId: entry.id,
          signalScoresJson: entry.row.signalScores,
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
        reasoningEffort: null,
        rows: Object.freeze(rows),
        runKind: "legacy" as const,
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
): Promise<SourcingCanaryInvocation> {
  const jobId = randomUUID();
  const runId = randomUUID();
  // Dynamic for the same reason `invokeTurnCase`'s own Crust tool import is.
  const { createLocalSourcingRunSearch } =
    await import("./sourcing-local-tools.js");
  const search = await createLocalSourcingRunSearch(context.crustApiKey);
  const port = createCanaryRunPort(jobId, runId);
  const clock = { now: () => new Date() };

  const runOutcome = await runSourcingRun(port, search, jobId, clock);
  if (runOutcome.outcome !== "completed") {
    return Object.freeze({
      crustCreditsUsed: (port.creditsUsedMilli() ?? 0) / 1000,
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
  // Dynamic for the same reason `invokeTurnCase`'s own chat-adapter import
  // is: `openai-sourcing-profile-judge.ts` also begins with
  // `import "server-only"`.
  const {
    createOpenAISourcingProfileJudgeFromSender,
    createOpenAISourcingProfileJudgeSender,
  } = await import("@provena/integrations/sourcing-judgement/openai");
  const sender = createOpenAISourcingProfileJudgeSender(context.openAiApiKey);
  const judge: SourcingProfileJudgePort =
    createOpenAISourcingProfileJudgeFromSender({
      create: async (body, options) => {
        const before = Date.now();
        try {
          return await sender.create(body, options);
        } finally {
          perRoundModelMs.push(Date.now() - before);
        }
      },
    });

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
// The eight-case cohort's own fixture content, lifted from
// `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`'s
// reviewed cases so this canary's synthetic inputs are not invented fresh.
// ---------------------------------------------------------------------------

const foundingAeMustHave: SourcingChatTurnSourceLine = Object.freeze({
  kind: "role_brain" as const,
  ordinal: 0,
  section: "must_have",
  text: "Founding sales experience closing enterprise deals.",
});

const turnFixtures: Record<
  Exclude<SourcingCanaryCaseId, "run_100_with_judgement">,
  TurnFixture
> = {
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

function createInvoker(
  context: SourcingCanaryContext,
): (caseId: SourcingCanaryCaseId) => Promise<SourcingCanaryInvocation> {
  return async (caseId) => {
    if (caseId === "run_100_with_judgement") return invokeRunCase(context);
    return invokeTurnCase(context, turnFixtures[caseId]);
  };
}

/** Every synthetic string this canary sends a provider. Exported so the
 * evidence test can prove none of them reaches the report. */
export function sourcingCanarySyntheticInputs(): readonly string[] {
  return Object.freeze([
    foundingAeMustHave.text,
    ...runCaseSpec.filters.flatMap((filter) => [...filter.values]),
    ...runCaseSpec.ranking.map((criterion) => criterion.text),
    ...Object.values(turnFixtures).flatMap((fixture) => [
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
