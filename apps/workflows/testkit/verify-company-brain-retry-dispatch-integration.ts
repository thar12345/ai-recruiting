import { randomUUID } from "node:crypto";

import {
  dispatchCompanyBrainOutboxBatch,
  requestCompanyBrainRefresh,
  retryCompanyBrainGeneration,
  runCompanyBrainGeneration,
  type OutboxEventPublisherPort,
} from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import { FakeCompanyBrainResearch } from "@provena/testkit";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../../../scripts/local/workflow-runtime-diagnostics.js";

const failureMessage =
  "The local Company Brain retry dispatch integration check failed.";

interface RetryFixture {
  readonly authUserId: string;
  readonly brainId: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly idempotencyKey: string;
  readonly memberId: string;
  readonly priorCorrelationId: string;
  readonly priorJobId: string;
  readonly priorOutboxId: string;
}

function fail(): never {
  throw new Error(failureMessage);
}

function createFixture(): RetryFixture {
  return Object.freeze({
    authUserId: randomUUID(),
    brainId: randomUUID(),
    companyId: randomUUID(),
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    memberId: randomUUID(),
    priorCorrelationId: randomUUID(),
    priorJobId: randomUUID(),
    priorOutboxId: randomUUID(),
  });
}

async function dispatchUntilPublished(
  worker: Database,
  publisher: OutboxEventPublisherPort,
  publications: Parameters<OutboxEventPublisherPort["publish"]>[0][],
  eventId: string,
  workerLabel: string,
): Promise<Parameters<OutboxEventPublisherPort["publish"]>[0]> {
  // Browser acceptance retains its product history, including valid A3 work.
  // Drain that singleton lane through the real dispatcher until this verifier's
  // exact event is reached instead of assuming it owns the global queue.
  for (let batch = 0; batch < 100; batch += 1) {
    const publicationOffset = publications.length;
    const dispatched = await dispatchCompanyBrainOutboxBatch(
      { alerts: worker, dispatch: worker, publisher },
      {
        batchSize: 50,
        claimToken: randomUUID(),
        leaseSeconds: 300,
        now: new Date(),
        workerId: `${workerLabel}-${randomUUID()}`,
      },
    );
    const outcome = dispatched.outcomes.find(
      (candidate) => candidate.eventId === eventId,
    );
    const batchPublications = publications.slice(publicationOffset);
    if (
      dispatched.outcomes.length === 0 ||
      batchPublications.length !== dispatched.outcomes.length ||
      dispatched.outcomes.some(
        (candidate) =>
          candidate.outcome !== "published" ||
          !batchPublications.some(
            (publication) => publication.externalEventId === candidate.eventId,
          ),
      )
    ) {
      fail();
    }
    if (outcome !== undefined) {
      const publication = batchPublications.find(
        (candidate) => candidate.externalEventId === eventId,
      );
      if (outcome.outcome !== "published" || publication === undefined) fail();
      return publication;
    }
  }
  fail();
}

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready") fail();
}

async function insertFixture(
  owner: Client,
  fixture: RetryFixture,
): Promise<void> {
  const suffix = fixture.companyId.replaceAll("-", "");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      fixture.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (
         id, auth_user_id, email, display_name, status
       ) values ($1::uuid, $2::uuid, $3::text, 'Synthetic A3 Operator', 'active')`,
      [
        fixture.memberId,
        fixture.authUserId,
        `a3-retry-${suffix}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Synthetic Retry Company', $2::text, 'active', 'UTC',
         $3::uuid
       )`,
      [fixture.companyId, `a3-retry-${suffix}`, fixture.memberId],
    );
    await owner.query(
      `insert into app.company_brains (id, company_id)
       values ($1::uuid, $2::uuid)`,
      [fixture.brainId, fixture.companyId],
    );
    await owner.query(
      `insert into app.outbox_events (
         id, aggregate_type, aggregate_id, event_type, payload_json,
         payload_schema_version, idempotency_key, correlation_id, status,
         published_at
       ) values (
         $1::uuid, 'company_brain', $2::uuid,
         'provena/company-brain.generate.requested.v1', $3::jsonb, 1,
         $4::text, $5::uuid, 'succeeded', pg_catalog.transaction_timestamp()
       )`,
      [
        fixture.priorOutboxId,
        fixture.brainId,
        JSON.stringify({
          candidacyId: null,
          causationId: null,
          companyId: fixture.companyId,
          correlationId: fixture.priorCorrelationId,
          outboxEventId: fixture.priorOutboxId,
          recordId: fixture.priorJobId,
          roleId: null,
          schemaVersion: 1,
        }),
        `a3-retry-prior:${fixture.priorOutboxId}`,
        fixture.priorCorrelationId,
      ],
    );
    await owner.query(
      `insert into app.job_runs (
         id, job_type, workload_lane, subject_type, subject_id, status,
         attempt_number, idempotency_key, input_json, completed_at, error_code,
         correlation_id, trigger_kind, workflow_outbox_event_id
       ) values (
         $1::uuid, 'generate-company-brain-v1', 'bulk', 'company_brain',
         $2::uuid, 'failed', 1, $3::text, $4::jsonb,
         pg_catalog.transaction_timestamp(), 'provider_refused', $5::uuid,
         'initial', $6::uuid
       )`,
      [
        fixture.priorJobId,
        fixture.brainId,
        `a3-retry-prior-job:${fixture.priorJobId}`,
        JSON.stringify({
          companyBrainId: fixture.brainId,
          companyId: fixture.companyId,
        }),
        fixture.priorCorrelationId,
        fixture.priorOutboxId,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function removeFixture(
  owner: Client,
  fixture: RetryFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.operator_tasks where company_id = $1::uuid`,
      [fixture.companyId],
    );
    await owner.query(
      `delete from app.audit_events
       where member_id = $1::uuid
         or correlation_id in (
           select correlation_id from app.job_runs
           where subject_id = $2::uuid
         )
         or resource_id in (
           select id from app.company_brain_versions
           where company_brain_id = $2::uuid
         )`,
      [fixture.memberId, fixture.brainId],
    );
    await owner.query(
      `delete from app.idempotency_records
       where scope like 'company_brain%'
         and response_json ->> 'companyBrainId' = $1::text`,
      [fixture.brainId],
    );
    await owner.query(
      `delete from app.company_brain_sources
       where company_brain_version_id in (
         select id from app.company_brain_versions
         where company_brain_id = $1::uuid
       )`,
      [fixture.brainId],
    );
    await owner.query(
      `delete from app.company_brain_items
       where company_brain_version_id in (
         select id from app.company_brain_versions
         where company_brain_id = $1::uuid
       )`,
      [fixture.brainId],
    );
    await owner.query(
      `delete from app.company_brain_versions
       where company_brain_id = $1::uuid`,
      [fixture.brainId],
    );
    await owner.query(
      `delete from app.ai_run_sources where ai_run_id in (
         select id from app.ai_runs where job_run_id in (
           select id from app.job_runs where subject_id = $1::uuid
         )
       )`,
      [fixture.brainId],
    );
    await owner.query(
      `delete from app.ai_runs where job_run_id in (
         select id from app.job_runs where subject_id = $1::uuid
       )`,
      [fixture.brainId],
    );
    await owner.query(
      `delete from app.outbox_events
       where aggregate_type = 'company_brain' and aggregate_id = $1::uuid`,
      [fixture.brainId],
    );
    await owner.query(
      `delete from app.job_runs
       where job_type = 'generate-company-brain-v1'
         and subject_type = 'company_brain' and subject_id = $1::uuid`,
      [fixture.brainId],
    );
    await owner.query("delete from app.company_brains where id = $1::uuid", [
      fixture.brainId,
    ]);
    await owner.query("delete from app.companies where id = $1::uuid", [
      fixture.companyId,
    ]);
    await owner.query("delete from app.members where id = $1::uuid", [
      fixture.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("delete from auth.users where id = $1::uuid", [
      fixture.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function generateWhilePromptSwitches(
  owner: Client,
  worker: Database,
  command: Parameters<typeof runCompanyBrainGeneration>[2],
): ReturnType<typeof runCompanyBrainGeneration> {
  const successorId = randomUUID();
  let generation: ReturnType<typeof runCompanyBrainGeneration> | undefined;
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const active = await owner.query<{ id: string }>(
      `select id::text from app.ai_prompt_versions
       where capability='company_brain_generation' and activated_at is not null
         and retired_at is null for update`,
    );
    const previousId = active.rows[0]?.id;
    if (previousId === undefined || active.rows.length !== 1) fail();
    await owner.query(
      "update app.ai_prompt_versions set retired_at=pg_catalog.transaction_timestamp() where id=$1::uuid",
      [previousId],
    );
    await owner.query(
      `insert into app.ai_prompt_versions (
         id,capability,version_number,provider,model_default,prompt_template,
         output_schema_json,schema_hash,reasoning_effort,activated_at
       ) select $1::uuid,capability,
         (select max(version_number)+1 from app.ai_prompt_versions where capability='company_brain_generation'),
         provider,model_default,prompt_template,output_schema_json,schema_hash,
         reasoning_effort,pg_catalog.transaction_timestamp()
       from app.ai_prompt_versions where id=$2::uuid`,
      [successorId, previousId],
    );
    generation = runCompanyBrainGeneration(
      worker,
      new FakeCompanyBrainResearch("full"),
      command,
    );
    const deadline = Date.now() + 5_000;
    let blocked = false;
    while (Date.now() < deadline) {
      const waiting = await owner.query<{ blocked: boolean }>(
        `select exists(select 1 from pg_catalog.pg_stat_activity as activity
         where pg_catalog.pg_backend_pid()=any(pg_catalog.pg_blocking_pids(activity.pid))) as blocked`,
      );
      if (waiting.rows[0]?.blocked) {
        blocked = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (!blocked) fail();
    await owner.query("commit");
    const result = await generation;
    const pin = await owner.query<{ id: string }>(
      "select prompt_version_id::text as id from app.ai_runs where job_run_id=$1::uuid",
      [command.jobId],
    );
    if (result.outcome !== "completed" || pin.rows[0]?.id !== successorId)
      fail();
    return result;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    if (generation !== undefined) await generation.catch(() => undefined);
    throw error;
  }
}

async function exerciseRetryDispatch(
  owner: Client,
  web: Database,
  worker: Database,
  fixture: RetryFixture,
): Promise<void> {
  const command = Object.freeze({
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    companyId: fixture.companyId,
    correlationId: fixture.correlationId,
    expectedLockVersion: 0,
    expectedTerminalJobId: fixture.priorJobId,
    idempotencyKey: fixture.idempotencyKey,
  });
  const requested = await retryCompanyBrainGeneration(web, command);
  if (!requested.ok || requested.recovery.replayed) fail();
  const replayed = await retryCompanyBrainGeneration(web, command);
  if (
    !replayed.ok ||
    !replayed.recovery.replayed ||
    replayed.recovery.jobId !== requested.recovery.jobId ||
    replayed.recovery.outboxEventId !== requested.recovery.outboxEventId
  ) {
    fail();
  }

  const publications: Parameters<OutboxEventPublisherPort["publish"]>[0][] = [];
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
  const publication = await dispatchUntilPublished(
    worker,
    publisher,
    publications,
    requested.recovery.outboxEventId,
    "local-a3-retry",
  );
  if (
    publication?.externalEventId !== requested.recovery.outboxEventId ||
    publication.envelope.causationId !== fixture.priorOutboxId ||
    publication.envelope.recordId !== requested.recovery.jobId ||
    publication.envelope.companyId !== fixture.companyId
  ) {
    fail();
  }

  const initialRunId = randomUUID();
  const registered = await worker.registerCompanyBrainWorkflowRun({
    jobId: requested.recovery.jobId,
    outboxEventId: requested.recovery.outboxEventId,
    workflowRunId: initialRunId,
  });
  if (registered.outcome !== "registered") fail();
  const initial = await generateWhilePromptSwitches(owner, worker, {
    claimToken: randomUUID(),
    jobId: requested.recovery.jobId,
    outboxEventId: requested.recovery.outboxEventId,
    workflowRunId: initialRunId,
  });
  if (initial.outcome !== "completed" || initial.versionId === null) fail();

  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `update app.ai_runs set completed_at = pg_catalog.transaction_timestamp()
         - interval '2 months'
       where job_run_id = $1::uuid and status = 'succeeded'`,
      [requested.recovery.jobId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
  const firstRefresh = await requestCompanyBrainRefresh(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    companyId: fixture.companyId,
    correlationId: randomUUID(),
    expectedCurrentVersionId: initial.versionId,
    expectedLockVersion: 1,
    expectedTerminalRefreshJobId: null,
    idempotencyKey: randomUUID(),
  });
  if (!firstRefresh.ok) fail();
  await dispatchUntilPublished(
    worker,
    publisher,
    publications,
    firstRefresh.refresh.outboxEventId,
    "local-a3-refresh",
  );
  const failedRunId = randomUUID();
  await worker.registerCompanyBrainWorkflowRun({
    jobId: firstRefresh.refresh.jobId,
    outboxEventId: firstRefresh.refresh.outboxEventId,
    workflowRunId: failedRunId,
  });
  const failedRefresh = await runCompanyBrainGeneration(
    worker,
    new FakeCompanyBrainResearch({
      errorCode: "provider_refused",
      kind: "failure",
      retryable: false,
    }),
    {
      claimToken: randomUUID(),
      jobId: firstRefresh.refresh.jobId,
      outboxEventId: firstRefresh.refresh.outboxEventId,
      workflowRunId: failedRunId,
    },
  );
  if (failedRefresh.outcome !== "failed") fail();

  const retriedRefresh = await requestCompanyBrainRefresh(web, {
    actorAuthUserId: fixture.authUserId,
    actorMemberId: fixture.memberId,
    companyId: fixture.companyId,
    correlationId: randomUUID(),
    expectedCurrentVersionId: initial.versionId,
    expectedLockVersion: 1,
    expectedTerminalRefreshJobId: firstRefresh.refresh.jobId,
    idempotencyKey: randomUUID(),
  });
  if (!retriedRefresh.ok) fail();
  const retryPublication = await dispatchUntilPublished(
    worker,
    publisher,
    publications,
    retriedRefresh.refresh.outboxEventId,
    "local-a3-refresh-retry",
  );
  if (
    retryPublication?.envelope.causationId !==
    firstRefresh.refresh.outboxEventId
  ) {
    fail();
  }
  const retryRunId = randomUUID();
  await worker.registerCompanyBrainWorkflowRun({
    jobId: retriedRefresh.refresh.jobId,
    outboxEventId: retriedRefresh.refresh.outboxEventId,
    workflowRunId: retryRunId,
  });
  const completedRefresh = await runCompanyBrainGeneration(
    worker,
    new FakeCompanyBrainResearch("partial"),
    {
      claimToken: randomUUID(),
      jobId: retriedRefresh.refresh.jobId,
      outboxEventId: retriedRefresh.refresh.outboxEventId,
      workflowRunId: retryRunId,
    },
  );
  if (
    completedRefresh.outcome !== "completed" ||
    completedRefresh.versionId !== initial.versionId
  ) {
    fail();
  }

  const state = await owner.query<{
    readonly job_count: number;
    readonly outbox_status: string;
    readonly prior_status: string;
    readonly version_count: number;
  }>(
    `select
       (select pg_catalog.count(*)::integer from app.job_runs
        where subject_id = $1::uuid) as job_count,
       (select status::text from app.outbox_events
        where id = $2::uuid) as outbox_status,
       (select status::text from app.outbox_events
        where id = $3::uuid) as prior_status,
       (select pg_catalog.count(*)::integer from app.company_brain_versions
        where company_brain_id = $1::uuid) as version_count`,
    [fixture.brainId, requested.recovery.outboxEventId, fixture.priorOutboxId],
  );
  const row = state.rows[0];
  if (
    row?.job_count !== 4 ||
    row.outbox_status !== "succeeded" ||
    row.prior_status !== "succeeded" ||
    row.version_count !== 1
  ) {
    fail();
  }
}

export async function verifyCompanyBrainRetryDispatchIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const owner = new Client({
    application_name: "provena_company_brain_retry_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const fixture = createFixture();
  let web: Database | undefined;
  let worker: Database | undefined;
  let ownerConnected = false;
  let fixtureInserted = false;
  let failed = false;
  let stage: WorkflowRuntimeChildStage = "topology";
  const cleanupFailed = (caught?: unknown): void => {
    reportWorkflowRuntimeChildFailure("cleanup", caught);
    failed = true;
  };

  try {
    await requireReadyTopology(prepared.session.runtime);
    stage = "fixture";
    await owner.connect();
    ownerConnected = true;
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    await insertFixture(owner, fixture);
    fixtureInserted = true;
    stage = "exercise";
    await exerciseRetryDispatch(owner, web, worker, fixture);
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (worker !== undefined) await worker.close().catch(cleanupFailed);
    if (web !== undefined) await web.close().catch(cleanupFailed);
    if (ownerConnected && fixtureInserted) {
      await removeFixture(owner, fixture).catch(cleanupFailed);
    }
    if (ownerConnected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) fail();
}
