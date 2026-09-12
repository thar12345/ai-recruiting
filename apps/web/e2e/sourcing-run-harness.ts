import { randomUUID } from "node:crypto";

import {
  checkStrategyIndexedValues,
  generateStrategyFeedbackReview,
  requestSourcingRun,
  type StrategyFeedbackReviewAgent,
  type StrategyFeedbackReviewAgentInput,
} from "@provena/application";
import { createDatabase } from "@provena/database";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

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

/** Real request use case with a scoped, executable synthetic scoring prerequisite. */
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
  const worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
  });
  let ownerConnected = false;
  let scoringPrompt:
    { activated_at: Date | null; retired_at: Date | null } | undefined;
  try {
    await owner.connect();
    ownerConnected = true;
    const lifecycle = await owner.query<{
      activated_at: Date | null;
      retired_at: Date | null;
    }>(
      "select activated_at,retired_at from app.ai_prompt_versions where id='a5080000-0000-4000-8000-000000000001'::uuid",
    );
    scoringPrompt = lifecycle.rows[0];
    if (scoringPrompt === undefined || scoringPrompt.retired_at !== null)
      throw new HarnessError("preparation");
    await owner.query("set role provena_migrator");
    await owner.query(
      "update app.ai_prompt_versions set activated_at=coalesce(activated_at,clock_timestamp()) where id='a5080000-0000-4000-8000-000000000001'::uuid",
    );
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
    const checked = await checkStrategyIndexedValues(
      {
        ...command,
        strategyVersionId:
          loaded.preparation.strategy.identity.strategyVersionId,
        correlationId: randomUUID(),
      },
      {
        store: worker,
        provider: {
          check: async ({ requestedValue }) => ({
            outcome: "answered",
            suggestions: [requestedValue],
            creditsUsedMilli: 0,
            retryAfterMs: null,
          }),
        },
        newClaimToken: randomUUID,
        now: () => performance.now(),
        wait: (milliseconds) =>
          new Promise((resolve) => setTimeout(resolve, milliseconds)),
      },
    );
    if (checked.outcome !== "complete" && checked.outcome !== "checked")
      throw new HarnessError("value-check");
    const reloaded = await database.loadSourcingRunPreparation(command);
    if (reloaded.outcome !== "loaded") throw new HarnessError("preparation");
    const preparation = reloaded.preparation;
    const result = await requestSourcingRun(database, {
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
    await worker.close().catch(() => undefined);
    if (ownerConnected) {
      try {
        if (scoringPrompt !== undefined) {
          await owner.query("reset role");
          await owner.query("begin");
          await owner.query("set local session_replication_role=replica");
          await owner.query("set local role provena_migrator");
          await owner.query(
            "update app.ai_prompt_versions set activated_at=$1::timestamptz,retired_at=$2::timestamptz where id='a5080000-0000-4000-8000-000000000001'::uuid",
            [scoringPrompt.activated_at, scoringPrompt.retired_at],
          );
          await owner.query("commit");
        }
      } finally {
        await owner.end().catch(() => undefined);
      }
    }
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
