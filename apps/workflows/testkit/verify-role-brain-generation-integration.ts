import { createHash, randomUUID } from "node:crypto";

import {
  approveRoleBrain,
  loadRoleBrainWorkspace,
  recordRoleTranscript,
  requestRoleBrainGeneration,
  type OutboxEventPublisherPort,
  type RoleBrainExtractorPort,
} from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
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
import { createA2OutboxDispatcher } from "../src/inngest/a2-outbox-dispatcher.js";
import { createGenerateRoleBrain } from "../src/inngest/generate-role-brain.js";

const failureMessage =
  "The local Role Brain generation integration check failed.";
const transcriptText = "TypeScript is required.";
const speakerLabel = "Hiring manager";

interface GenerationFixture {
  readonly approvalCorrelationId: string;
  readonly authUserId: string;
  readonly brainId: string;
  readonly companyId: string;
  readonly generationCorrelationId: string;
  readonly generationIdempotencyKey: string;
  readonly memberId: string;
  readonly roleId: string;
  readonly transcriptCorrelationId: string;
  readonly transcriptIdempotencyKey: string;
}

function fail(): never {
  throw new Error(failureMessage);
}

function fixture(): GenerationFixture {
  return Object.freeze({
    approvalCorrelationId: randomUUID(),
    authUserId: randomUUID(),
    brainId: randomUUID(),
    companyId: randomUUID(),
    generationCorrelationId: randomUUID(),
    generationIdempotencyKey: randomUUID(),
    memberId: randomUUID(),
    roleId: randomUUID(),
    transcriptCorrelationId: randomUUID(),
    transcriptIdempotencyKey: randomUUID(),
  });
}

function checksum(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function transcriptLineChecksum(): string {
  return checksum(`1\u001f${speakerLabel}\u001f\u001f${transcriptText}`);
}

function extractorOutput() {
  return Object.freeze({
    anti_pattern: Object.freeze({ coverage: "not_covered", items: [] }),
    location_rule: Object.freeze({ coverage: "not_covered", items: [] }),
    must_have: Object.freeze({
      coverage: "covered",
      items: Object.freeze([
        Object.freeze({
          displayText: "TypeScript",
          evidenceLineNumbers: Object.freeze([1]),
        }),
      ]),
    }),
    nice_to_have: Object.freeze({ coverage: "not_covered", items: [] }),
    salary_band: Object.freeze({ coverage: "not_covered", items: [] }),
    selling_point: Object.freeze({ coverage: "not_covered", items: [] }),
    seniority: Object.freeze({ coverage: "not_covered", items: [] }),
    target_background: Object.freeze({
      coverage: "not_covered",
      items: [],
    }),
    target_company: Object.freeze({ coverage: "not_covered", items: [] }),
  });
}

async function insertFixture(
  owner: Client,
  input: GenerationFixture,
): Promise<void> {
  const suffix = input.companyId.replaceAll("-", "");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (
         id, auth_user_id, email, display_name, status
       ) values ($1::uuid, $2::uuid, $3::text, 'Synthetic A2 Operator', 'active')`,
      [
        input.memberId,
        input.authUserId,
        `a2-generation-${suffix}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Synthetic A2 Company', $2::text, 'active', 'UTC', $3::uuid
       )`,
      [input.companyId, `a2-generation-${suffix}`, input.memberId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, created_by_member_id
       ) values ($1::uuid, $2::uuid, 'Synthetic A2 Role', 'draft', $3::uuid)`,
      [input.roleId, input.companyId, input.memberId],
    );
    await owner.query(
      "insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)",
      [input.brainId, input.roleId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function exercise(
  owner: Client,
  web: Database,
  worker: Database,
  input: GenerationFixture,
): Promise<void> {
  const actor = {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
  } as const;
  const transcriptCommand = {
    ...actor,
    artifact: null,
    callOccurredAt: null,
    capturedAt: new Date("2026-09-05T12:00:00.000Z"),
    contentChecksum: checksum(transcriptText),
    correlationId: input.transcriptCorrelationId,
    idempotencyKey: input.transcriptIdempotencyKey,
    lines: [
      {
        contentChecksum: transcriptLineChecksum(),
        lineNumber: 1,
        speakerLabel,
        startedOffsetMs: null,
        text: transcriptText,
      },
    ],
    rawText: transcriptText,
    roleId: input.roleId,
    sourceKind: "granola_paste" as const,
  };
  const recorded = await recordRoleTranscript(web, transcriptCommand);
  const recordedAgain = await recordRoleTranscript(web, transcriptCommand);
  if (
    !recorded.ok ||
    recorded.transcript.wasReplayed ||
    !recordedAgain.ok ||
    !recordedAgain.transcript.wasReplayed ||
    recordedAgain.transcript.transcriptId !== recorded.transcript.transcriptId
  ) {
    fail();
  }

  const generationCommand = {
    ...actor,
    correlationId: input.generationCorrelationId,
    idempotencyKey: input.generationIdempotencyKey,
    roleId: input.roleId,
    transcriptId: recorded.transcript.transcriptId,
  };
  const requested = await requestRoleBrainGeneration(web, generationCommand);
  if (!requested.ok || requested.generation.wasReplayed) fail();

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
  const dispatcher = createA2OutboxDispatcher(
    new Inngest({ id: "local-role-brain-generation-dispatch", isDev: true }),
    worker,
    { claimToken: randomUUID, now: () => new Date(), publisher },
  );
  const timer: {
    events: [{ data: { cron: string }; name: string }];
  } = {
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  };
  const dispatched = await new InngestTestEngine({
    function: dispatcher,
  }).execute(timer);
  const publication = publications.find(
    (event) => event.externalEventId === requested.generation.outboxEventId,
  );
  if (
    dispatched.error !== undefined ||
    publications.length !== 1 ||
    publication?.envelope.recordId !== requested.generation.jobId
  ) {
    fail();
  }
  const dispatchedAgain = await new InngestTestEngine({
    function: dispatcher,
  }).execute(timer);
  if (dispatchedAgain.error !== undefined || publications.length !== 1) fail();

  let extractorCalls = 0;
  const extractor: RoleBrainExtractorPort = Object.freeze({
    extract: async () => {
      extractorCalls += 1;
      return Object.freeze({
        costMinor: 0,
        inputTokenCount: 10,
        outcome: "succeeded" as const,
        output: extractorOutput(),
        outputTokenCount: 5,
      });
    },
  });
  const generator = createGenerateRoleBrain(
    new Inngest({ id: "local-role-brain-generation-worker", isDev: true }),
    worker,
    extractor,
  );
  const generationEvent: {
    events: [{ data: typeof publication.envelope; name: string }];
  } = {
    events: [
      {
        data: publication.envelope,
        name: "provena/role-brain.generate.requested.v1",
      },
    ],
  };
  const completed = await new InngestTestEngine({
    function: generator,
  }).execute(generationEvent);
  const completedAgain = await new InngestTestEngine({
    function: generator,
  }).execute(generationEvent);
  if (
    completed.error !== undefined ||
    completedAgain.error !== undefined ||
    extractorCalls !== 1
  ) {
    fail();
  }

  const replayed = await requestRoleBrainGeneration(web, generationCommand);
  if (
    !replayed.ok ||
    !replayed.generation.wasReplayed ||
    replayed.generation.jobId !== requested.generation.jobId ||
    replayed.generation.outboxEventId !== requested.generation.outboxEventId
  ) {
    fail();
  }

  const unapproved = await loadRoleBrainWorkspace(web, {
    ...actor,
    roleId: input.roleId,
  });
  if (!unapproved.ok) fail();
  const version = unapproved.workspace.currentVersion;
  const item = version?.items[0];
  if (
    version === null ||
    version.source !== "ai" ||
    version.versionNumber !== 1 ||
    version.items.length !== 1 ||
    item?.displayText !== "TypeScript" ||
    item.originKind !== "ai_extracted" ||
    item.evidence.length !== 1 ||
    item.evidence[0]?.lineNumber !== 1 ||
    item.evidence[0].text !== transcriptText ||
    unapproved.workspace.latestApprovedVersionId !== null ||
    unapproved.workspace.lockVersion !== 1 ||
    unapproved.workspace.generation?.status !== "succeeded" ||
    unapproved.workspace.transcripts.length !== 1
  ) {
    fail();
  }

  const approvalCommand = {
    ...actor,
    correlationId: input.approvalCorrelationId,
    expectedCurrentVersionId: version.id,
    expectedLockVersion: 1,
    roleId: input.roleId,
  };
  const approved = await approveRoleBrain(web, approvalCommand);
  const approvedAgain = await approveRoleBrain(web, approvalCommand);
  if (
    !approved.ok ||
    approved.approval.wasReplayed ||
    !approvedAgain.ok ||
    !approvedAgain.approval.wasReplayed ||
    approvedAgain.approval.versionId !== version.id
  ) {
    fail();
  }

  const reloaded = await loadRoleBrainWorkspace(web, {
    ...actor,
    roleId: input.roleId,
  });
  if (
    !reloaded.ok ||
    reloaded.workspace.currentVersionId !== version.id ||
    reloaded.workspace.latestApprovedVersionId !== version.id ||
    reloaded.workspace.lockVersion !== 2 ||
    reloaded.workspace.currentVersion?.items[0]?.evidence[0]?.text !==
      transcriptText
  ) {
    fail();
  }

  const state = await owner.query<{
    readonly ai_status: string;
    readonly approval_count: number;
    readonly job_status: string;
    readonly outbox_status: string;
    readonly version_count: number;
  }>(
    `select
       job_row.status::text as job_status,
       outbox_row.status::text as outbox_status,
       ai_row.status::text as ai_status,
       (select pg_catalog.count(*)::integer from app.role_brain_versions as row
        where row.role_brain_id = brain_row.id) as version_count,
       (select pg_catalog.count(*)::integer from app.role_brain_approvals as row
        where row.role_brain_version_id = brain_row.current_version_id) as approval_count
     from app.role_brains as brain_row
     join app.job_runs as job_row on job_row.id = $2::uuid
     join app.outbox_events as outbox_row on outbox_row.id = $3::uuid
     join app.ai_runs as ai_row on ai_row.id = $4::uuid
     where brain_row.id = $1::uuid`,
    [
      input.brainId,
      requested.generation.jobId,
      requested.generation.outboxEventId,
      requested.generation.aiRunId,
    ],
  );
  const row = state.rows[0];
  if (
    row?.job_status !== "succeeded" ||
    row.outbox_status !== "succeeded" ||
    row.ai_status !== "succeeded" ||
    row.version_count !== 1 ||
    row.approval_count !== 1
  ) {
    fail();
  }
}

async function removeFixture(
  owner: Client,
  input: GenerationFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.audit_events
       where member_id = $1::uuid
          or correlation_id = any($2::uuid[])`,
      [
        input.memberId,
        [
          input.transcriptCorrelationId,
          input.generationCorrelationId,
          input.approvalCorrelationId,
        ],
      ],
    );
    await owner.query(
      `delete from app.idempotency_records
       where idempotency_key = any($1::text[])`,
      [[input.transcriptIdempotencyKey, input.generationIdempotencyKey]],
    );
    await owner.query(
      "delete from app.outbox_events where aggregate_id = $1::uuid",
      [input.brainId],
    );
    await owner.query("delete from app.job_runs where subject_id = $1::uuid", [
      input.brainId,
    ]);
    await owner.query(
      `delete from app.role_brain_approvals where role_brain_version_id in
         (select id from app.role_brain_versions where role_brain_id = $1::uuid)`,
      [input.brainId],
    );
    await owner.query(
      `delete from app.role_brain_item_evidence where role_brain_item_id in
         (select item_row.id from app.role_brain_items as item_row
          join app.role_brain_versions as version_row
            on version_row.id = item_row.role_brain_version_id
          where version_row.role_brain_id = $1::uuid)`,
      [input.brainId],
    );
    await owner.query(
      `delete from app.role_brain_items where role_brain_version_id in
         (select id from app.role_brain_versions where role_brain_id = $1::uuid)`,
      [input.brainId],
    );
    await owner.query(
      "delete from app.role_brain_versions where role_brain_id = $1::uuid",
      [input.brainId],
    );
    await owner.query(
      `delete from app.ai_run_sources where ai_run_id in
         (select id from app.ai_runs where input_manifest_json ->> 'roleBrainId' = $1::text)`,
      [input.brainId],
    );
    await owner.query(
      "delete from app.ai_runs where input_manifest_json ->> 'roleBrainId' = $1::text",
      [input.brainId],
    );
    await owner.query(
      `delete from app.transcript_lines where transcript_id in
         (select id from app.intake_transcripts where role_id = $1::uuid)`,
      [input.roleId],
    );
    await owner.query(
      "delete from app.intake_transcripts where role_id = $1::uuid",
      [input.roleId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      input.brainId,
    ]);
    const deletedStrategy = await owner.query(
      "delete from app.strategies where role_id = $1::uuid returning id",
      [input.roleId],
    );
    if (deletedStrategy.rowCount !== 1) fail();
    await owner.query("delete from app.roles where id = $1::uuid", [
      input.roleId,
    ]);
    await owner.query("delete from app.companies where id = $1::uuid", [
      input.companyId,
    ]);
    await owner.query("delete from app.members where id = $1::uuid", [
      input.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("delete from auth.users where id = $1::uuid", [
      input.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function verifyRoleBrainGenerationIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const input = fixture();
  const owner = new Client({
    application_name: "provena_role_brain_generation_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let web: Database | undefined;
  let worker: Database | undefined;
  let connected = false;
  let inserted = false;
  let failed = false;
  let stage: WorkflowRuntimeChildStage = "topology";
  const cleanupFailed = (caught?: unknown): void => {
    reportWorkflowRuntimeChildFailure("cleanup", caught);
    failed = true;
  };
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    stage = "fixture";
    await owner.connect();
    connected = true;
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    await insertFixture(owner, input);
    inserted = true;
    stage = "exercise";
    await exercise(owner, web, worker, input);
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (worker !== undefined) await worker.close().catch(cleanupFailed);
    if (web !== undefined) await web.close().catch(cleanupFailed);
    if (connected && inserted) {
      await removeFixture(owner, input).catch(cleanupFailed);
    }
    if (connected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) fail();
}
