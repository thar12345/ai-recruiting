import { randomUUID } from "node:crypto";

import { runStrategyGeneration } from "@provena/application";
import { createDatabase } from "@provena/database";
import {
  createStrategyGeneratorFake,
  type StrategyGeneratorFakeOptions,
} from "@provena/testkit";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";

const harnessFailureMessage = "Synthetic Strategy worker failed.";

type HarnessFailureStage =
  | "database"
  | "publish"
  | "register"
  | "register-already-terminal"
  | "register-duplicate"
  | "register-not-found"
  | "run"
  | "run-result-already_terminal"
  | "run-result-busy"
  | "run-result-cancelled"
  | "run-result-not_found"
  | "run-result-retryable_failure";

class HarnessError extends Error {
  constructor(
    readonly stage: HarnessFailureStage,
    options?: ErrorOptions,
  ) {
    super(harnessFailureMessage, options);
  }
}

type PendingJob = Readonly<{
  companyId: string;
  correlationId: string;
  jobId: string;
  outboxEventId: string;
  roleId: string;
}>;

export type StrategyHarnessScenario =
  | "success"
  | Readonly<{
      errorCode: "provider_refused";
      kind: "failure";
    }>;

export type SettledStrategyJob = Readonly<{
  correlationId: string;
  criterionCount: number;
  filterCount: number;
  outcome: "completed" | "failed" | "stale";
  providerRequestCount: number;
  sourceCount: number;
  versionId: string | null;
  versionNumber: number | null;
}>;

type HarnessRequest = Readonly<{
  kind: "settle";
  roleId: string;
  scenario: StrategyHarnessScenario;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScenario(value: unknown): value is StrategyHarnessScenario {
  return (
    value === "success" ||
    (isRecord(value) &&
      Object.keys(value).sort().join(",") === "errorCode,kind" &&
      value.kind === "failure" &&
      value.errorCode === "provider_refused")
  );
}

function isRequest(value: unknown): value is HarnessRequest {
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") === "kind,roleId,scenario" &&
    value.kind === "settle" &&
    typeof value.roleId === "string" &&
    uuidPattern.test(value.roleId) &&
    isScenario(value.scenario)
  );
}

async function publishLatestIntent(roleId: string): Promise<PendingJob> {
  const owner = new Client({
    application_name: "provena_e2e_strategy_worker",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    const selected = await owner.query<{
      company_id: string;
      correlation_id: string;
      job_id: string;
      outbox_event_id: string;
      role_id: string;
    }>(
      `select detail_row.company_id::text,
         job_row.correlation_id::text,
         job_row.id::text as job_id,
         event_row.id::text as outbox_event_id,
         detail_row.role_id::text
       from app.job_runs as job_row
       join app.strategy_generation_jobs as detail_row
         on detail_row.job_run_id = job_row.id
       join app.outbox_events as event_row
         on event_row.id = job_row.workflow_outbox_event_id
         and event_row.id = detail_row.initial_outbox_event_id
         and event_row.aggregate_type = 'strategy'
         and event_row.aggregate_id = detail_row.strategy_id
         and event_row.event_type =
           'provena/strategy.generate.requested.v1'
         and event_row.payload_schema_version = 1
         and event_row.correlation_id = job_row.correlation_id
         and event_row.payload_json ->> 'recordId' = job_row.id::text
         and event_row.payload_json ->> 'outboxEventId' = event_row.id::text
         and event_row.payload_json ->> 'companyId' = detail_row.company_id::text
         and event_row.payload_json ->> 'roleId' = detail_row.role_id::text
       where job_row.job_type = 'generate-strategy-v1'
         and job_row.subject_type = 'strategy'
         and detail_row.role_id = $1::uuid
         and job_row.status = 'pending'::app.work_status
         and event_row.status = 'pending'::app.work_status
       order by job_row.attempt_number desc, job_row.created_at desc,
         job_row.id desc
       limit 1
       for update of job_row, event_row`,
      [roleId],
    );
    const pending = selected.rows[0];
    if (selected.rows.length !== 1 || pending === undefined) {
      throw new Error(harnessFailureMessage);
    }
    const published = await owner.query(
      `update app.outbox_events
       set status = 'succeeded'::app.work_status,
         published_at = pg_catalog.transaction_timestamp()
       where id = $1::uuid and status = 'pending'::app.work_status`,
      [pending.outbox_event_id],
    );
    if (published.rowCount !== 1) throw new Error(harnessFailureMessage);
    await owner.query("commit");
    return Object.freeze({
      companyId: pending.company_id,
      correlationId: pending.correlation_id,
      jobId: pending.job_id,
      outboxEventId: pending.outbox_event_id,
      roleId: pending.role_id,
    });
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new HarnessError("publish", { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

/** Execute the real fenced worker against local PostgreSQL with an explicit fake port. */
export async function settleLatestStrategyJob(
  roleId: string,
  scenario: StrategyHarnessScenario,
): Promise<SettledStrategyJob> {
  const pending = await publishLatestIntent(roleId);
  const database = (() => {
    try {
      return createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    } catch (error) {
      throw new HarnessError("database", { cause: error });
    }
  })();
  const generatorOptions: StrategyGeneratorFakeOptions =
    scenario === "success"
      ? Object.freeze({})
      : Object.freeze({
          failure: Object.freeze({ errorCode: scenario.errorCode }),
        });
  const generator = createStrategyGeneratorFake(generatorOptions);
  const workflowRunId = randomUUID();

  try {
    const registered = await database.registerStrategyWorkflowRun({
      correlationId: pending.correlationId,
      jobId: pending.jobId,
      outboxEventId: pending.outboxEventId,
      workflowRunId,
    });
    if (
      registered.outcome !== "registered" &&
      registered.outcome !== "replayed"
    ) {
      const stage =
        registered.outcome === "already_terminal"
          ? "register-already-terminal"
          : registered.outcome === "duplicate_delivery"
            ? "register-duplicate"
            : "register-not-found";
      throw new HarnessError(stage);
    }
    const result = await runStrategyGeneration(database, generator, {
      claimToken: randomUUID(),
      companyId: pending.companyId,
      correlationId: pending.correlationId,
      jobId: pending.jobId,
      outboxEventId: pending.outboxEventId,
      roleId: pending.roleId,
      workflowRunId,
    }).catch((error: unknown) => {
      throw new HarnessError("run", { cause: error });
    });
    if (
      result.outcome !== "completed" &&
      result.outcome !== "failed" &&
      result.outcome !== "stale"
    ) {
      throw new HarnessError(`run-result-${result.outcome}`);
    }
    return Object.freeze({
      correlationId: pending.correlationId,
      criterionCount: result.criterionCount,
      filterCount: result.filterCount,
      outcome: result.outcome,
      providerRequestCount: generator.invocationCount(),
      sourceCount: result.sourceCount,
      versionId: result.versionId,
      versionNumber: result.versionNumber,
    });
  } catch (error) {
    throw error instanceof HarnessError
      ? error
      : new HarnessError("register", { cause: error });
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
  void settleLatestStrategyJob(message.roleId, message.scenario).then(
    (settled) => sendResult({ kind: "settled", ...settled }, 0),
    (error: unknown) =>
      sendResult(
        {
          kind: "error",
          stage: error instanceof HarnessError ? error.stage : "database",
        },
        1,
      ),
  );
});
