import { randomUUID } from "node:crypto";

import {
  companyBrainGenerationErrorCodes,
  dispatchCompanyBrainOutboxBatch,
  runCompanyBrainGeneration,
  type CompanyBrainGenerationPort,
  type OutboxEventPublisherPort,
} from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import { unavailableCompanyBrainResearch } from "@provena/integrations/company-brain/openai";
import {
  FakeCompanyBrainResearch,
  type CompanyBrainFakeScenario,
} from "@provena/testkit";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";

const harnessFailureMessage = "Synthetic Company Brain worker failed.";
type HarnessFailureStage =
  | "database"
  | "publish"
  | "register"
  | "register-already-terminal"
  | "register-duplicate"
  | "register-not-found"
  | "run"
  | "run-claim"
  | "run-complete"
  | "run-fail"
  | "run-heartbeat"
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
  jobId: string;
  outboxEventId: string;
}>;

export type SettledCompanyBrainJob = Readonly<{
  outcome: "completed" | "failed" | "stale";
  providerRequestCount: number;
}>;

type HarnessRequest = Readonly<{
  companySlug: string;
  kind: "settle";
  scenario: CompanyBrainFakeScenario | "configuration_unavailable";
}>;

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScenario(
  value: unknown,
): value is CompanyBrainFakeScenario | "configuration_unavailable" {
  if (
    value === "configuration_unavailable" ||
    value === "empty" ||
    value === "full" ||
    value === "invalid_source" ||
    value === "partial"
  ) {
    return true;
  }
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") === "errorCode,kind,retryable" &&
    value.kind === "failure" &&
    typeof value.retryable === "boolean" &&
    typeof value.errorCode === "string" &&
    companyBrainGenerationErrorCodes.includes(
      value.errorCode as (typeof companyBrainGenerationErrorCodes)[number],
    )
  );
}

function isRequest(value: unknown): value is HarnessRequest {
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") === "companySlug,kind,scenario" &&
    value.kind === "settle" &&
    typeof value.companySlug === "string" &&
    value.companySlug.length <= 200 &&
    slugPattern.test(value.companySlug) &&
    isScenario(value.scenario)
  );
}

async function publishLatestIntent(
  companySlug: string,
  database: Database,
): Promise<PendingJob> {
  const owner = new Client({
    application_name: "provena_e2e_company_brain_worker",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await owner.connect();
    await owner.query("begin transaction read only");
    await owner.query("set local role provena_migrator");
    const selection = await owner.query<{
      job_id: string;
      outbox_event_id: string;
    }>(
      `select job_row.id::text as job_id,
         event_row.id::text as outbox_event_id
       from app.companies as company_row
       join app.company_brains as brain_row
         on brain_row.company_id = company_row.id
       join app.job_runs as job_row
         on job_row.subject_id = brain_row.id
       join app.outbox_events as event_row
         on event_row.aggregate_type = 'company_brain'
         and event_row.aggregate_id = brain_row.id
         and event_row.event_type =
           'provena/company-brain.generate.requested.v1'
         and event_row.payload_schema_version = 1
         and event_row.payload_json ->> 'recordId' = job_row.id::text
         and event_row.payload_json ->> 'outboxEventId' = event_row.id::text
       where job_row.job_type = 'generate-company-brain-v1'
         and job_row.subject_type = 'company_brain'
         and company_row.slug = $1::extensions.citext
         and job_row.status = 'pending'::app.work_status
         and event_row.status = 'pending'::app.work_status
       order by job_row.attempt_number desc, job_row.created_at desc,
         job_row.id desc
       limit 1`,
      [companySlug],
    );
    const pending = selection.rows[0];
    if (selection.rows.length !== 1 || pending === undefined) {
      throw new Error(harnessFailureMessage);
    }
    await owner.query("commit");
    const pendingJob = Object.freeze({
      jobId: pending.job_id,
      outboxEventId: pending.outbox_event_id,
    });
    const publications: Parameters<OutboxEventPublisherPort["publish"]>[0][] =
      [];
    const publisher: OutboxEventPublisherPort = Object.freeze({
      publish: async (
        event: Parameters<OutboxEventPublisherPort["publish"]>[0],
      ) => {
        publications.push(event);
        return Object.freeze({
          externalEventId: event.externalEventId,
          outcome: "accepted" as const,
        });
      },
    });
    const dispatched = await dispatchCompanyBrainOutboxBatch(
      { alerts: database, dispatch: database, publisher },
      {
        batchSize: 50,
        claimToken: randomUUID(),
        leaseSeconds: 300,
        now: new Date(),
        workerId: `e2e-a3-${randomUUID()}`,
      },
    );
    if (
      !publications.some(
        ({ externalEventId }) => externalEventId === pendingJob.outboxEventId,
      ) ||
      !dispatched.outcomes.some(
        ({ eventId, outcome }) =>
          eventId === pendingJob.outboxEventId && outcome === "published",
      )
    ) {
      throw new Error(harnessFailureMessage);
    }
    return pendingJob;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new HarnessError("publish", { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

/** Execute the real fenced worker against local PostgreSQL with an explicit fake port. */
export async function settleLatestCompanyBrainJob(
  companySlug: string,
  scenario: CompanyBrainFakeScenario | "configuration_unavailable",
): Promise<SettledCompanyBrainJob> {
  const database = (() => {
    try {
      return createDatabase(localWorkerDatabaseUrl, {
        runtime: "worker",
      });
    } catch (error) {
      throw new HarnessError("database", { cause: error });
    }
  })();
  try {
    const pending = await publishLatestIntent(companySlug, database);
    const fakeResearch =
      scenario === "configuration_unavailable"
        ? null
        : new FakeCompanyBrainResearch(scenario);
    const research = fakeResearch ?? unavailableCompanyBrainResearch;
    const workflowRunId = randomUUID();
    const registered = await database.registerCompanyBrainWorkflowRun({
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
    const stagedDatabase: CompanyBrainGenerationPort = {
      claimCompanyBrainGeneration: (command) =>
        database
          .claimCompanyBrainGeneration(command)
          .catch((error: unknown) => {
            throw new HarnessError("run-claim", { cause: error });
          }),
      completeCompanyBrainGeneration: (command) =>
        database
          .completeCompanyBrainGeneration(command)
          .catch((error: unknown) => {
            throw new HarnessError("run-complete", { cause: error });
          }),
      deadLetterCompanyBrainGeneration: (command) =>
        database.deadLetterCompanyBrainGeneration(command),
      failCompanyBrainGeneration: (command) =>
        database.failCompanyBrainGeneration(command).catch((error: unknown) => {
          throw new HarnessError("run-fail", { cause: error });
        }),
      heartbeatCompanyBrainGeneration: (command) =>
        database
          .heartbeatCompanyBrainGeneration(command)
          .catch((error: unknown) => {
            throw new HarnessError("run-heartbeat", { cause: error });
          }),
      registerCompanyBrainWorkflowRun: (command) =>
        database.registerCompanyBrainWorkflowRun(command),
    };
    const result = await runCompanyBrainGeneration(stagedDatabase, research, {
      claimToken: randomUUID(),
      jobId: pending.jobId,
      outboxEventId: pending.outboxEventId,
      workflowRunId,
    }).catch((error: unknown) => {
      if (error instanceof HarnessError) throw error;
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
      outcome: result.outcome,
      providerRequestCount: fakeResearch?.requests.length ?? 0,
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
  if (process.send === undefined) {
    process.exit(1);
  }
  process.send(message, (error) => process.exit(error === null ? exitCode : 1));
}

process.once("message", (message: unknown) => {
  if (!isRequest(message)) {
    sendResult({ kind: "error" }, 1);
    return;
  }
  void settleLatestCompanyBrainJob(message.companySlug, message.scenario).then(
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
