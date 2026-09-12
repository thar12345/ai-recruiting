import { createHash, randomUUID } from "node:crypto";

import {
  requestRoleBrainDiff,
  type OutboxEventPublisherPort,
  type RoleBrainDiffExtractorPort,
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
import { createGenerateRoleBrainDiff } from "../src/inngest/generate-role-brain-diff.js";

const failureMessage = "The local Role Brain diff integration check failed.";

interface DiffFixture {
  readonly authUserId: string;
  readonly baseItemId: string;
  readonly baseTranscriptId: string;
  readonly baseVersionId: string;
  readonly brainId: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly idempotencyKey: string;
  readonly memberId: string;
  readonly roleId: string;
  readonly weeklyLineId: string;
  readonly weeklyTranscriptId: string;
}

function fail(): never {
  throw new Error(failureMessage);
}

function fixture(): DiffFixture {
  return Object.freeze({
    authUserId: randomUUID(),
    baseItemId: randomUUID(),
    baseTranscriptId: randomUUID(),
    baseVersionId: randomUUID(),
    brainId: randomUUID(),
    companyId: randomUUID(),
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    memberId: randomUUID(),
    roleId: randomUUID(),
    weeklyLineId: randomUUID(),
    weeklyTranscriptId: randomUUID(),
  });
}

function checksum(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function insertFixture(owner: Client, input: DiffFixture): Promise<void> {
  const suffix = input.companyId.replaceAll("-", "");
  const baseText = "TypeScript is required.";
  const weeklyText = "Distributed systems are now required.";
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
      [input.memberId, input.authUserId, `a2-diff-${suffix}@example.invalid`],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Synthetic A2 Company', $2::text, 'active', 'UTC', $3::uuid
       )`,
      [input.companyId, `a2-diff-${suffix}`, input.memberId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, created_by_member_id
       ) values ($1::uuid, $2::uuid, 'Synthetic A2 Role', 'draft', $3::uuid)`,
      [input.roleId, input.companyId, input.memberId],
    );
    await owner.query(
      `insert into app.intake_transcripts (
         id, role_id, version_number, source_kind, raw_text, captured_at,
         content_checksum, created_by_member_id
       ) values
         ($1::uuid, $2::uuid, 1, 'granola_paste', $3::text,
          pg_catalog.transaction_timestamp(), $4::text, $5::uuid),
         ($6::uuid, $2::uuid, 2, 'granola_paste', $7::text,
          pg_catalog.transaction_timestamp(), $8::text, $5::uuid)`,
      [
        input.baseTranscriptId,
        input.roleId,
        baseText,
        checksum(baseText),
        input.memberId,
        input.weeklyTranscriptId,
        weeklyText,
        checksum(weeklyText),
      ],
    );
    await owner.query(
      `insert into app.transcript_lines (
         id, transcript_id, line_number, speaker_label, text, content_checksum
       ) values (
         $1::uuid, $2::uuid, 1, 'Hiring manager', $3::text, $4::text
       )`,
      [
        input.weeklyLineId,
        input.weeklyTranscriptId,
        weeklyText,
        checksum(weeklyText),
      ],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id)
       values ($1::uuid, $2::uuid)`,
      [input.brainId, input.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, transcript_id,
         created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1, $3::text,
         pg_catalog.jsonb_build_object(
           'must_have', 'covered',
           'nice_to_have', 'not_covered',
           'anti_pattern', 'not_covered',
           'target_company', 'not_covered',
           'target_background', 'not_covered',
           'salary_band', 'not_covered',
           'location_rule', 'not_covered',
           'seniority', 'not_covered',
           'selling_point', 'not_covered'
         ), $4::uuid, $5::uuid
       )`,
      [
        input.baseVersionId,
        input.brainId,
        checksum(baseText),
        input.baseTranscriptId,
        input.memberId,
      ],
    );
    await owner.query(
      `insert into app.role_brain_items (
         id, role_brain_version_id, stable_key, section, display_text,
         ordinal, origin_kind, created_by_member_id,
         evidence_exemption_reason
       ) values (
         $1::uuid, $2::uuid, 'must_have:synthetic', 'must_have',
         'TypeScript', 0, 'human_authored', $3::uuid,
         'Synthetic local integration evidence.'
       )`,
      [input.baseItemId, input.baseVersionId, input.memberId],
    );
    await owner.query(
      `update app.role_brains set current_version_id = $1::uuid
       where id = $2::uuid`,
      [input.baseVersionId, input.brainId],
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
  input: DiffFixture,
): Promise<void> {
  const requested = await requestRoleBrainDiff(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: input.correlationId,
    expectedCurrentVersionId: input.baseVersionId,
    expectedLockVersion: 0,
    idempotencyKey: input.idempotencyKey,
    roleId: input.roleId,
    transcriptId: input.weeklyTranscriptId,
  });
  if (!requested.ok || requested.diff.wasReplayed) fail();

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
    new Inngest({ id: "local-role-brain-diff-dispatch", isDev: true }),
    worker,
    {
      claimToken: randomUUID,
      now: () => new Date(),
      publisher,
    },
  );
  const dispatched = await new InngestTestEngine({
    function: dispatcher,
  }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
  const publication = publications.find(
    (event) => event.externalEventId === requested.diff.outboxEventId,
  );
  if (
    dispatched.error !== undefined ||
    publication?.externalEventId !== requested.diff.outboxEventId ||
    publication.envelope.recordId !== requested.diff.jobId
  ) {
    fail();
  }

  const extractor: RoleBrainDiffExtractorPort = Object.freeze({
    extractDiff: async () =>
      Object.freeze({
        costMinor: 0,
        inputTokenCount: 10,
        outcome: "succeeded" as const,
        output: Object.freeze({
          proposals: Object.freeze([
            Object.freeze({
              evidenceLineNumbers: Object.freeze([1]),
              operation: "change" as const,
              proposedDisplayText: "TypeScript and distributed systems",
              section: "must_have" as const,
              targetOrdinal: 1,
            }),
          ]),
        }),
        outputTokenCount: 5,
      }),
  });
  const generator = createGenerateRoleBrainDiff(
    new Inngest({ id: "local-role-brain-diff-worker", isDev: true }),
    worker,
    extractor,
  );
  const completed = await new InngestTestEngine({
    function: generator,
  }).execute({
    events: [
      {
        data: publication.envelope,
        name: "provena/role-brain.diff.requested.v1",
      },
    ],
  });
  if (completed.error !== undefined) {
    fail();
  }

  const state = await owner.query<{
    readonly approval_count: number;
    readonly change_set_status: string;
    readonly current_version_id: string;
    readonly job_status: string;
    readonly latest_approved_version_id: string | null;
    readonly outbox_status: string;
    readonly proposal_count: number;
  }>(
    `select
       set_row.status as change_set_status,
       job_row.status::text as job_status,
       outbox_row.status::text as outbox_status,
       brain_row.current_version_id::text,
       brain_row.latest_approved_version_id::text,
       (select pg_catalog.count(*)::integer
        from app.role_brain_change_proposals as proposal_row
        where proposal_row.change_set_id = set_row.id) as proposal_count,
       (select pg_catalog.count(*)::integer
        from app.role_brain_approvals as approval_row
        join app.role_brain_versions as version_row
          on version_row.id = approval_row.role_brain_version_id
        where version_row.role_brain_id = brain_row.id) as approval_count
     from app.role_brain_change_sets as set_row
     join app.job_runs as job_row on job_row.subject_id = set_row.id
     join app.outbox_events as outbox_row on outbox_row.aggregate_id = set_row.id
     join app.role_brains as brain_row on brain_row.id = set_row.role_brain_id
     where set_row.id = $1::uuid`,
    [requested.diff.changeSetId],
  );
  const row = state.rows[0];
  if (
    row?.change_set_status !== "reviewable" ||
    row.job_status !== "succeeded" ||
    row.outbox_status !== "succeeded" ||
    row.current_version_id !== input.baseVersionId ||
    row.latest_approved_version_id !== null ||
    row.proposal_count !== 1 ||
    row.approval_count !== 0
  ) {
    fail();
  }
}

async function removeFixture(owner: Client, input: DiffFixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.role_brain_change_proposal_evidence
       where proposal_id in (
         select proposal_row.id from app.role_brain_change_proposals as proposal_row
         join app.role_brain_change_sets as set_row
           on set_row.id = proposal_row.change_set_id
         where set_row.role_brain_id = $1::uuid
       )`,
      [input.brainId],
    );
    await owner.query(
      `delete from app.role_brain_change_proposals
       where change_set_id in (
         select id from app.role_brain_change_sets where role_brain_id = $1::uuid
       )`,
      [input.brainId],
    );
    await owner.query(
      `delete from app.outbox_events where aggregate_id in (
         select id from app.role_brain_change_sets where role_brain_id = $1::uuid
       )`,
      [input.brainId],
    );
    await owner.query(
      `delete from app.job_runs where subject_id in (
         select id from app.role_brain_change_sets where role_brain_id = $1::uuid
       )`,
      [input.brainId],
    );
    await owner.query(
      `delete from app.ai_run_sources where ai_run_id in (
         select ai_run_id from app.role_brain_change_sets where role_brain_id = $1::uuid
       )`,
      [input.brainId],
    );
    await owner.query(
      `delete from app.ai_runs where id in (
         select ai_run_id from app.role_brain_change_sets where role_brain_id = $1::uuid
       )`,
      [input.brainId],
    );
    await owner.query(
      "delete from app.role_brain_change_sets where role_brain_id = $1::uuid",
      [input.brainId],
    );
    await owner.query(
      "delete from app.audit_events where member_id = $1::uuid",
      [input.memberId],
    );
    await owner.query(
      "delete from app.idempotency_records where idempotency_key = $1::text",
      [input.idempotencyKey],
    );
    await owner.query(
      "delete from app.role_brain_items where role_brain_version_id = $1::uuid",
      [input.baseVersionId],
    );
    await owner.query(
      "delete from app.role_brain_versions where id = $1::uuid",
      [input.baseVersionId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      input.brainId,
    ]);
    await owner.query(
      "delete from app.transcript_lines where transcript_id = $1::uuid",
      [input.weeklyTranscriptId],
    );
    await owner.query(
      "delete from app.intake_transcripts where role_id = $1::uuid",
      [input.roleId],
    );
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

export async function verifyRoleBrainDiffIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const input = fixture();
  const owner = new Client({
    application_name: "provena_role_brain_diff_integration_owner",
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
