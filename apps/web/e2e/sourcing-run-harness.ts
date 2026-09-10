import { randomUUID } from "node:crypto";

import {
  assessStrategyExecutionReadiness,
  generateStrategyFeedbackReview,
  requestSourcingRun,
  type SourcingRunCommandStore,
  type StrategyFeedbackReviewAgent,
  type StrategyFeedbackReviewAgentInput,
  type StrategyIndexedValueCheck,
} from "@provena/application";
import { createDatabase } from "@provena/database";
import { Client } from "pg";

import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";

const harnessFailureMessage = "Synthetic sourcing Run harness failed.";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

type HarnessStage = "database" | "preparation" | "request" | "value-check";

class HarnessError extends Error {
  constructor(
    readonly stage: HarnessStage,
    readonly detail?: string,
  ) {
    super(harnessFailureMessage);
  }
}

type HarnessRequest =
  | Readonly<{
      authUserId: string;
      kind: "create";
      memberId: string;
      roleId: string;
      strategyFeedbackReviewId: string | null;
    }>
  | Readonly<{
      correlationId: string;
      kind: "settle-feedback";
      scenario: "no_change" | "changed";
      outboxEventId: string;
      reviewId: string;
    }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRequest(value: unknown): value is HarnessRequest {
  if (
    isRecord(value) &&
    Object.keys(value).sort().join(",") ===
      "correlationId,kind,outboxEventId,reviewId,scenario" &&
    (value.scenario === "no_change" || value.scenario === "changed") &&
    value.kind === "settle-feedback"
  ) {
    return (
      typeof value.correlationId === "string" &&
      uuidPattern.test(value.correlationId) &&
      typeof value.outboxEventId === "string" &&
      uuidPattern.test(value.outboxEventId) &&
      typeof value.reviewId === "string" &&
      uuidPattern.test(value.reviewId)
    );
  }
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") ===
      "authUserId,kind,memberId,roleId,strategyFeedbackReviewId" &&
    value.kind === "create" &&
    typeof value.authUserId === "string" &&
    uuidPattern.test(value.authUserId) &&
    typeof value.memberId === "string" &&
    uuidPattern.test(value.memberId) &&
    typeof value.roleId === "string" &&
    uuidPattern.test(value.roleId) &&
    (value.strategyFeedbackReviewId === null ||
      (typeof value.strategyFeedbackReviewId === "string" &&
        uuidPattern.test(value.strategyFeedbackReviewId)))
  );
}

const feedbackAgent = (
  scenario: "no_change" | "changed",
): StrategyFeedbackReviewAgent =>
  Object.freeze({
    async generate(input: StrategyFeedbackReviewAgentInput) {
      return Object.freeze({
        output: Object.freeze({
          afterState:
            scenario === "changed"
              ? {
                  ...input.baseContent,
                  criteria: {
                    ...input.baseContent.criteria,
                    items: input.baseContent.criteria.items.map(
                      (item, index) =>
                        index === 0
                          ? {
                              ...item,
                              description: `${item.description} Assess the reviewed scope.`,
                            }
                          : item,
                    ),
                  },
                }
              : input.baseContent,
          changedBlocks: scenario === "changed" ? ["criteria" as const] : [],
          reason: "The exact feedback set does not support a Strategy change.",
          schemaVersion: 1 as const,
          sourceFeedbackEventIds: Object.freeze(
            input.feedbackInputs.map(({ feedbackEventId }) => feedbackEventId),
          ),
          warnings: Object.freeze([]),
        }),
        status: "succeeded" as const,
        usage: Object.freeze({
          estimatedCostMilliUsd: 0,
          inputTokens: 1,
          outputTokens: 1,
        }),
      });
    },
  });

async function settleSyntheticStrategyFeedbackReview(
  request: Extract<HarnessRequest, { kind: "settle-feedback" }>,
) {
  const database = createDatabase(localWorkerDatabaseUrl, {
    runtime: "worker",
  });
  try {
    return await generateStrategyFeedbackReview(
      { agent: feedbackAgent(request.scenario), store: database },
      {
        correlationId: request.correlationId,
        outboxEventId: request.outboxEventId,
        reviewId: request.reviewId,
        workflowRunId: randomUUID(),
      },
      { claimToken: randomUUID },
    );
  } finally {
    await database.close().catch(() => undefined);
  }
}

/** Real request use case with one explicit, test-only available policy. */
async function createSyntheticPendingSourcingRun(
  request: Extract<HarnessRequest, { kind: "create" }>,
) {
  const database = (() => {
    try {
      return createDatabase(localWebDatabaseUrl, { runtime: "web" });
    } catch {
      throw new HarnessError("database");
    }
  })();
  try {
    const command = Object.freeze({
      actorAuthUserId: request.authUserId,
      actorMemberId: request.memberId,
      roleId: request.roleId,
    });
    const loaded = await database.loadSourcingRunPreparation(command);
    if (loaded.outcome !== "loaded") {
      const diagnostic = new Client({ connectionString: localWebDatabaseUrl });
      await diagnostic.connect();
      try {
        const raw = await diagnostic.query<{ result: { outcome?: unknown } }>(
          `select private.load_sourcing_run_preparation(
             $1::uuid,$2::uuid,$3::uuid
           ) as result`,
          [request.memberId, request.authUserId, request.roleId],
        );
        const outcome = raw.rows[0]?.result.outcome;
        throw new HarnessError(
          "preparation",
          typeof outcome === "string" ? outcome : loaded.outcome,
        );
      } finally {
        await diagnostic.end().catch(() => undefined);
      }
    }
    const preparation = loaded.preparation;
    const readiness = await assessStrategyExecutionReadiness({
      accountContext: preparation.accountContext,
      approved: preparation.approved,
      asOfDateUtc: preparation.asOfDateUtc,
      content: preparation.strategy.content,
      exactVersionId: preparation.strategy.identity.strategyVersionId,
      filtersSchemaVersion: preparation.strategy.identity.filtersSchemaVersion,
      indexedValueChecks: preparation.indexedValueChecks,
      mappingContractId: preparation.strategy.identity.mappingContractId,
      roleActive: preparation.roleActive,
      upstreamCurrent: preparation.upstreamCurrent,
    });
    if (
      readiness.outcome !== "supported" &&
      readiness.outcome !== "value_check_required"
    ) {
      throw new HarnessError("value-check");
    }
    const exactChecks: readonly StrategyIndexedValueCheck[] =
      readiness.outcome === "value_check_required"
        ? readiness.checks.map((check) =>
            Object.freeze({ ...check, status: "exact" as const }),
          )
        : preparation.indexedValueChecks;
    const store: SourcingRunCommandStore = Object.freeze({
      loadSourcingRunPreparation: async () =>
        Object.freeze({
          outcome: "loaded" as const,
          preparation: Object.freeze({
            ...preparation,
            executionPolicy: Object.freeze({
              outcome: "available" as const,
              scoringCostPolicyId: "synthetic-browser-scoring-v1",
              scoringReservationMilliUsdPerCandidate: 140,
            }),
            indexedValueChecks: Object.freeze([...exactChecks]),
          }),
        }),
      startSourcingRun: database.startSourcingRun,
    });
    const result = await requestSourcingRun(store, {
      ...command,
      correlationId: randomUUID(),
      expectedRoleLockVersion: preparation.roleLockVersion,
      expectedStrategy: preparation.strategy.identity,
      idempotencyKey: randomUUID(),
      requestedBatchSize: 300,
      strategyFeedbackReviewId: request.strategyFeedbackReviewId,
    });
    if (!result.ok || result.outcome !== "created") {
      throw new HarnessError("request");
    }
    return Object.freeze({
      runId: result.run.sourcingRunId,
      runNumber: result.run.runNumber,
    });
  } finally {
    await database.close().catch(() => undefined);
  }
}

function sendResult(message: unknown, exitCode: number): void {
  if (process.send === undefined) process.exit(1);
  process.send(message, (error) => process.exit(error === null ? exitCode : 1));
}

process.once("message", (message: unknown) => {
  if (!isRequest(message)) {
    sendResult({ kind: "error" }, 1);
    return;
  }
  if (message.kind === "settle-feedback") {
    void settleSyntheticStrategyFeedbackReview(message).then(
      (settled) => sendResult({ kind: "settled", outcome: settled.outcome }, 0),
      () => sendResult({ kind: "error", stage: "database" }, 1),
    );
    return;
  }
  void createSyntheticPendingSourcingRun(message).then(
    (created) => sendResult({ kind: "created", ...created }, 0),
    (error: unknown) =>
      sendResult(
        {
          kind: "error",
          detail: error instanceof HarnessError ? error.detail : undefined,
          stage: error instanceof HarnessError ? error.stage : "database",
        },
        1,
      ),
  );
});
