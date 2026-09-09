import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWebDatabaseUrl } from "./environment.js";

const failureMessage =
  "Local campaign sequence concurrency verification failed.";

interface FixtureIds {
  readonly authUserId: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly draftCorrelationId: string;
  readonly draftIdempotencyKey: string;
  readonly memberId: string;
  readonly roleBrainApprovalId: string;
  readonly roleBrainId: string;
  readonly roleBrainVersionId: string;
  readonly roleId: string;
  readonly saveIdempotencyKey: string;
}

interface SaveRow {
  readonly campaign_id: string | null;
  readonly lock_version: string | null;
  readonly outcome: string;
  readonly version_id: string | null;
  readonly version_number: number | null;
}

interface DraftRow {
  readonly ai_run_id: string | null;
  readonly campaign_id: string | null;
  readonly draft_id: string | null;
  readonly job_id: string | null;
  readonly outbox_event_id: string | null;
  readonly outcome: string;
  readonly role_id: string | null;
  readonly was_replayed: boolean;
}

interface ApprovalRow {
  readonly approved_version_id: string | null;
  readonly outcome: string;
  readonly version_number: number | null;
  readonly was_replayed: boolean;
}

function fail(): never {
  throw new Error(failureMessage);
}

function fixtureIds(): FixtureIds {
  return {
    authUserId: randomUUID(),
    companyId: randomUUID(),
    correlationId: randomUUID(),
    draftCorrelationId: randomUUID(),
    draftIdempotencyKey: randomUUID(),
    memberId: randomUUID(),
    roleBrainApprovalId: randomUUID(),
    roleBrainId: randomUUID(),
    roleBrainVersionId: randomUUID(),
    roleId: randomUUID(),
    saveIdempotencyKey: `campaign-concurrency-${randomUUID()}`,
  };
}

function runtimeClient(
  applicationName: string,
  connectionString: string = localWebDatabaseUrl,
): Client {
  return new Client({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready") fail();
}

async function requireBlockedBy(
  observer: Client,
  blockedProcessId: number,
  blockingProcessId: number,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await observer.query<{ readonly is_blocked: boolean }>(
      `select $1::integer = any(
         pg_catalog.pg_blocking_pids($2::integer)
       ) as is_blocked`,
      [blockingProcessId, blockedProcessId],
    );
    if (result.rows[0]?.is_blocked === true) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  fail();
}

async function requireFixtureAbsent(
  owner: Client,
  ids: FixtureIds,
): Promise<void> {
  const auth = await owner.query<{ readonly present: boolean }>(
    "select exists (select 1 from auth.users where id = $1::uuid) as present",
    [ids.authUserId],
  );
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const app = await owner.query<{ readonly present: boolean }>(
      `select
         exists (select 1 from app.members where id = $1::uuid)
         or exists (select 1 from app.companies where id = $2::uuid)
         or exists (select 1 from app.roles where id = $3::uuid)
         or exists (select 1 from app.strategies where role_id = $3::uuid)
         or exists (select 1 from app.campaigns where role_id = $3::uuid)
         as present`,
      [ids.memberId, ids.companyId, ids.roleId],
    );
    await owner.query("commit");
    if (auth.rows[0]?.present !== false || app.rows[0]?.present !== false) {
      fail();
    }
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function createFixture(owner: Client, ids: FixtureIds): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      ids.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (
         id, auth_user_id, email, display_name, status
       ) values (
         $1::uuid, $2::uuid, $3::extensions.citext,
         'Campaign Concurrency Reviewer', 'active'
       )`,
      [
        ids.memberId,
        ids.authUserId,
        `campaign-concurrency-${ids.memberId}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Campaign Concurrency Company', $2::extensions.citext,
         'active', 'UTC', $3::uuid
       )`,
      [ids.companyId, `campaign-concurrency-${ids.companyId}`, ids.memberId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, weekly_approval_target, time_zone,
         created_by_member_id, activated_at
       ) values (
         $1::uuid, $2::uuid, 'Campaign Concurrency Engineer', 'active',
         3, 'UTC', $3::uuid, pg_catalog.transaction_timestamp()
       )`,
      [ids.roleId, ids.companyId, ids.memberId],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id)
       values ($1::uuid, $2::uuid)`,
      [ids.roleBrainId, ids.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1,
         pg_catalog.repeat('a', 64),
         '{
           "must_have":"not_covered",
           "nice_to_have":"not_covered",
           "anti_pattern":"not_covered",
           "target_company":"not_covered",
           "target_background":"not_covered",
           "salary_band":"not_covered",
           "location_rule":"not_covered",
           "seniority":"not_covered",
           "selling_point":"not_covered"
         }'::jsonb,
         $3::uuid
       )`,
      [ids.roleBrainVersionId, ids.roleBrainId, ids.memberId],
    );
    await owner.query(
      `insert into app.role_brain_approvals (
         id, role_brain_version_id, approved_by_member_id, approved_at
       ) values (
         $1::uuid, $2::uuid, $3::uuid, pg_catalog.transaction_timestamp()
       )`,
      [ids.roleBrainApprovalId, ids.roleBrainVersionId, ids.memberId],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $2::uuid,
         latest_approved_version_id = $2::uuid,
         lock_version = 1,
         updated_at = pg_catalog.transaction_timestamp()
       where id = $1::uuid`,
      [ids.roleBrainId, ids.roleBrainVersionId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function setFixtureBrainApproval(
  owner: Client,
  ids: FixtureIds,
  approved: boolean,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "delete from app.role_brain_approvals where id = $1::uuid",
      [ids.roleBrainApprovalId],
    );
    if (approved) {
      await owner.query(
        `insert into app.role_brain_approvals (
           id, role_brain_version_id, approved_by_member_id, approved_at
         ) values (
           $1::uuid, $2::uuid, $3::uuid, pg_catalog.transaction_timestamp()
         )`,
        [ids.roleBrainApprovalId, ids.roleBrainVersionId, ids.memberId],
      );
    }
    await owner.query(
      `update app.role_brains
       set latest_approved_version_id = $2::uuid,
         lock_version = $3::bigint,
         updated_at = pg_catalog.transaction_timestamp()
       where id = $1::uuid`,
      [
        ids.roleBrainId,
        approved ? ids.roleBrainVersionId : null,
        approved ? 1 : 0,
      ],
    );
    await owner.query("reset role");
    await owner.query("set local session_replication_role = origin");
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function saveFirstSequence(
  client: Client,
  ids: FixtureIds,
): Promise<SaveRow> {
  const result = await client.query<SaveRow>(
    `select command_result.outcome,
       command_result.campaign_id::text,
       command_result.version_id::text,
       command_result.version_number,
       command_result.lock_version::text
     from private.save_campaign_sequence(
       $1::uuid, $2::uuid, $3::uuid, 0::bigint, null::uuid,
       '[
         {"dayOffset":0,"subject":"Hello","body":"<p>Opening.</p>"},
         {"dayOffset":3,"subject":null,"body":"<p>Follow-up.</p>"},
         {"dayOffset":7,"subject":null,"body":"<p>Final note.</p>"}
       ]'::jsonb,
       'cpl_edited', null::uuid, null::jsonb, $4::text, $5::uuid
     ) command_result`,
    [
      ids.memberId,
      ids.authUserId,
      ids.roleId,
      ids.saveIdempotencyKey,
      ids.correlationId,
    ],
  );
  if (result.rows.length !== 1 || result.rows[0] === undefined) fail();
  return result.rows[0];
}

async function requestFirstDraft(
  client: Client,
  ids: FixtureIds,
): Promise<DraftRow> {
  const result = await client.query<DraftRow>(
    `select command_result.outcome,
       command_result.draft_id::text,
       command_result.job_id::text,
       command_result.ai_run_id::text,
       command_result.outbox_event_id::text,
       command_result.campaign_id::text,
       command_result.role_id::text,
       command_result.was_replayed
     from private.request_campaign_copy_draft(
       $1::uuid, $2::uuid, $3::uuid, 'sequence', null::uuid,
       null::smallint, '[0,3,7]'::jsonb, 'manual', null::jsonb,
       null::text, null::text, $4::uuid, $5::uuid
     ) command_result`,
    [
      ids.memberId,
      ids.authUserId,
      ids.roleId,
      ids.draftIdempotencyKey,
      ids.draftCorrelationId,
    ],
  );
  if (result.rows.length !== 1 || result.rows[0] === undefined) fail();
  return result.rows[0];
}

async function approveRoleBrain(
  client: Client,
  ids: FixtureIds,
): Promise<ApprovalRow> {
  const result = await client.query<ApprovalRow>(
    `select command_result.outcome,
       command_result.approved_version_id::text,
       command_result.version_number,
       command_result.was_replayed
     from private.approve_role_brain(
       $1::uuid, $2::uuid, $3::uuid, 0::bigint, $4::uuid, $5::uuid
     ) command_result`,
    [
      ids.memberId,
      ids.authUserId,
      ids.roleId,
      ids.roleBrainVersionId,
      ids.correlationId,
    ],
  );
  if (result.rows.length !== 1 || result.rows[0] === undefined) fail();
  return result.rows[0];
}

function requireSaveWinner(row: SaveRow): void {
  if (
    row.outcome !== "saved" ||
    row.campaign_id === null ||
    row.version_id === null ||
    row.version_number !== 1 ||
    row.lock_version !== "1"
  ) {
    fail();
  }
}

function requireDraftLoser(row: DraftRow, ids: FixtureIds): void {
  if (
    row.outcome !== "invalid_request" ||
    row.draft_id !== null ||
    row.job_id !== null ||
    row.ai_run_id !== null ||
    row.outbox_event_id !== null ||
    row.campaign_id !== null ||
    row.role_id !== ids.roleId ||
    row.was_replayed
  ) {
    fail();
  }
}

function requireUnapprovedDraft(row: DraftRow): void {
  if (
    row.outcome !== "role_brain_not_approved" ||
    row.draft_id !== null ||
    row.job_id !== null ||
    row.ai_run_id !== null ||
    row.outbox_event_id !== null ||
    row.campaign_id !== null ||
    row.role_id !== null ||
    row.was_replayed
  ) {
    fail();
  }
}

function requireApprovalWinner(row: ApprovalRow, ids: FixtureIds): void {
  if (
    row.outcome !== "approved" ||
    row.approved_version_id !== ids.roleBrainVersionId ||
    row.version_number !== 1 ||
    row.was_replayed
  ) {
    fail();
  }
}

async function requireExactCardinalities(
  owner: Client,
  ids: FixtureIds,
): Promise<void> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<{
      readonly audits: string;
      readonly campaigns: string;
      readonly draft_idempotency: string;
      readonly drafts: string;
      readonly jobs: string;
      readonly outbox_events: string;
      readonly save_idempotency: string;
      readonly steps: string;
      readonly versions: string;
    }>(
      `select
         (select pg_catalog.count(*)::text from app.campaigns
           where role_id = $1::uuid) as campaigns,
         (select pg_catalog.count(*)::text from app.campaign_versions
           where campaign_id in (
             select id from app.campaigns where role_id = $1::uuid
           )) as versions,
         (select pg_catalog.count(*)::text from app.campaign_steps step_row
           join app.campaign_versions version_row
             on version_row.id = step_row.campaign_version_id
           join app.campaigns campaign_row
             on campaign_row.id = version_row.campaign_id
           where campaign_row.role_id = $1::uuid) as steps,
         (select pg_catalog.count(*)::text from app.campaign_copy_drafts
           where role_id = $1::uuid) as drafts,
         (select pg_catalog.count(*)::text from app.job_runs
           where subject_type = 'campaign_copy_draft'
             and subject_id in (
               select id from app.campaign_copy_drafts where role_id = $1::uuid
             )) as jobs,
         (select pg_catalog.count(*)::text from app.outbox_events
           where aggregate_type = 'campaign'
             and aggregate_id in (
               select id from app.campaigns where role_id = $1::uuid
             )) as outbox_events,
         (select pg_catalog.count(*)::text from app.idempotency_records
           where scope = 'campaign.save_sequence'
             and idempotency_key = $2::text) as save_idempotency,
         (select pg_catalog.count(*)::text from app.idempotency_records
           where scope = 'campaign_copy_draft:' || $1::uuid::text
             and idempotency_key = $3::uuid::text) as draft_idempotency,
         (select pg_catalog.count(*)::text from app.audit_events
           where member_id = $4::uuid
             and action = 'campaign.sequence_saved') as audits`,
      [
        ids.roleId,
        ids.saveIdempotencyKey,
        ids.draftIdempotencyKey,
        ids.memberId,
      ],
    );
    await owner.query("commit");
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      row?.campaigns !== "1" ||
      row.versions !== "1" ||
      row.steps !== "3" ||
      row.drafts !== "0" ||
      row.jobs !== "0" ||
      row.outbox_events !== "0" ||
      row.save_idempotency !== "1" ||
      row.draft_idempotency !== "0" ||
      row.audits !== "1"
    ) {
      fail();
    }
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function removeFixture(owner: Client, ids: FixtureIds): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.idempotency_records
       where idempotency_key in ($1::text, $2::uuid::text)`,
      [ids.saveIdempotencyKey, ids.draftIdempotencyKey],
    );
    await owner.query(
      "delete from app.audit_events where member_id = $1::uuid",
      [ids.memberId],
    );
    await owner.query(
      `delete from app.campaign_steps
       where campaign_version_id in (
         select version_row.id
         from app.campaign_versions version_row
         join app.campaigns campaign_row
           on campaign_row.id = version_row.campaign_id
         where campaign_row.role_id = $1::uuid
       )`,
      [ids.roleId],
    );
    await owner.query(
      `delete from app.campaign_versions
       where campaign_id in (
         select id from app.campaigns where role_id = $1::uuid
       )`,
      [ids.roleId],
    );
    await owner.query("delete from app.campaigns where role_id = $1::uuid", [
      ids.roleId,
    ]);
    await owner.query(
      "delete from app.role_brain_approvals where id = $1::uuid",
      [ids.roleBrainApprovalId],
    );
    await owner.query(
      "delete from app.role_brain_versions where id = $1::uuid",
      [ids.roleBrainVersionId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      ids.roleBrainId,
    ]);
    await owner.query("delete from app.strategies where role_id = $1::uuid", [
      ids.roleId,
    ]);
    await owner.query("delete from app.roles where id = $1::uuid", [
      ids.roleId,
    ]);
    await owner.query("delete from app.companies where id = $1::uuid", [
      ids.companyId,
    ]);
    await owner.query("delete from app.members where id = $1::uuid", [
      ids.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("set local session_replication_role = origin");
    await owner.query("delete from auth.users where id = $1::uuid", [
      ids.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function verifyCampaignSequenceConcurrencyAgainstDatabase(
  ownerConnectionString: string,
  webConnectionString: string,
): Promise<void> {
  const owner = new Client({
    application_name: "provena_campaign_sequence_concurrency_observer",
    connectionString: ownerConnectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const blocker = new Client({
    application_name: "provena_campaign_sequence_concurrency_blocker",
    connectionString: ownerConnectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const saveRuntime = runtimeClient(
    "provena_campaign_sequence_concurrency_save",
    webConnectionString,
  );
  const draftRuntime = runtimeClient(
    "provena_campaign_sequence_concurrency_draft",
    webConnectionString,
  );
  const approvalRuntime = runtimeClient(
    "provena_campaign_sequence_concurrency_approval",
    webConnectionString,
  );
  const ids = fixtureIds();
  let ownerConnected = false;
  let blockerConnected = false;
  let saveConnected = false;
  let draftConnected = false;
  let approvalConnected = false;
  let blockerTransactionOpen = false;
  let saveTransactionOpen = false;
  let approvalTransactionOpen = false;
  let pendingDraft: Promise<DraftRow> | undefined;
  let pendingApproval: Promise<ApprovalRow> | undefined;
  let fixtureOwned = false;
  let failed = false;

  try {
    await owner.connect();
    ownerConnected = true;
    await blocker.connect();
    blockerConnected = true;
    await saveRuntime.connect();
    saveConnected = true;
    await draftRuntime.connect();
    draftConnected = true;
    await approvalRuntime.connect();
    approvalConnected = true;
    await requireFixtureAbsent(owner, ids);
    fixtureOwned = true;
    await createFixture(owner, ids);

    const saveProcess = await saveRuntime.query<{
      readonly process_id: number;
    }>("select pg_catalog.pg_backend_pid() as process_id");
    const blockerProcess = await blocker.query<{
      readonly process_id: number;
    }>("select pg_catalog.pg_backend_pid() as process_id");
    const draftProcess = await draftRuntime.query<{
      readonly process_id: number;
    }>("select pg_catalog.pg_backend_pid() as process_id");
    const approvalProcess = await approvalRuntime.query<{
      readonly process_id: number;
    }>("select pg_catalog.pg_backend_pid() as process_id");
    const saveProcessId = saveProcess.rows[0]?.process_id;
    const blockerProcessId = blockerProcess.rows[0]?.process_id;
    const draftProcessId = draftProcess.rows[0]?.process_id;
    const approvalProcessId = approvalProcess.rows[0]?.process_id;
    if (
      saveProcessId === undefined ||
      blockerProcessId === undefined ||
      draftProcessId === undefined ||
      approvalProcessId === undefined
    ) {
      fail();
    }

    await setFixtureBrainApproval(owner, ids, false);
    await blocker.query("begin");
    blockerTransactionOpen = true;
    await blocker.query("set local role provena_migrator");
    await blocker.query(
      "select 1 from app.roles where id = $1::uuid for update",
      [ids.roleId],
    );

    pendingDraft = requestFirstDraft(draftRuntime, ids);
    await requireBlockedBy(owner, draftProcessId, blockerProcessId);

    await approvalRuntime.query("begin");
    approvalTransactionOpen = true;
    pendingApproval = approveRoleBrain(approvalRuntime, ids);
    await requireBlockedBy(owner, approvalProcessId, draftProcessId);

    await blocker.query("commit");
    blockerTransactionOpen = false;
    requireUnapprovedDraft(await pendingDraft);
    pendingDraft = undefined;
    requireApprovalWinner(await pendingApproval, ids);
    pendingApproval = undefined;
    await approvalRuntime.query("rollback");
    approvalTransactionOpen = false;
    await setFixtureBrainApproval(owner, ids, true);

    await saveRuntime.query("begin");
    saveTransactionOpen = true;
    requireSaveWinner(await saveFirstSequence(saveRuntime, ids));

    pendingDraft = requestFirstDraft(draftRuntime, ids);
    await requireBlockedBy(owner, draftProcessId, saveProcessId);
    await saveRuntime.query("commit");
    saveTransactionOpen = false;

    requireDraftLoser(await pendingDraft, ids);
    pendingDraft = undefined;
    await requireExactCardinalities(owner, ids);
  } catch {
    failed = true;
  } finally {
    if (blockerConnected && blockerTransactionOpen) {
      await blocker.query("rollback").catch(() => (failed = true));
      blockerTransactionOpen = false;
    }
    if (saveConnected && saveTransactionOpen) {
      await saveRuntime.query("rollback").catch(() => (failed = true));
      saveTransactionOpen = false;
    }
    if (pendingDraft !== undefined) {
      await pendingDraft.catch(() => undefined);
      pendingDraft = undefined;
    }
    if (pendingApproval !== undefined) {
      await pendingApproval.catch(() => undefined);
      pendingApproval = undefined;
    }
    if (approvalConnected && approvalTransactionOpen) {
      await approvalRuntime.query("rollback").catch(() => (failed = true));
      approvalTransactionOpen = false;
    }
    if (ownerConnected && fixtureOwned) {
      try {
        await removeFixture(owner, ids);
        await requireFixtureAbsent(owner, ids);
      } catch {
        failed = true;
      }
    }
    await Promise.all([
      ownerConnected ? owner.end().catch(() => (failed = true)) : undefined,
      blockerConnected ? blocker.end().catch(() => (failed = true)) : undefined,
      saveConnected
        ? saveRuntime.end().catch(() => (failed = true))
        : undefined,
      draftConnected
        ? draftRuntime.end().catch(() => (failed = true))
        : undefined,
      approvalConnected
        ? approvalRuntime.end().catch(() => (failed = true))
        : undefined,
    ]);
  }

  if (failed) fail();
}

export async function verifyLocalCampaignSequenceConcurrency(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) fail();

  let failed = false;
  try {
    await requireReadyTopology(prepared.session.runtime);
    await verifyCampaignSequenceConcurrencyAgainstDatabase(
      resolveLocalDatabaseConnectionUrl(),
      localWebDatabaseUrl,
    );
    await requireReadyTopology(prepared.session.runtime);
  } catch {
    failed = true;
  } finally {
    if (!prepared.session.dispose()) failed = true;
  }

  if (failed) fail();
}

export async function runLocalCampaignSequenceConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm test:campaign-sequence-concurrency-foundation");
    return 2;
  }
  try {
    await verifyLocalCampaignSequenceConcurrency();
    console.log("Local campaign sequence concurrency verification passed.");
    return 0;
  } catch {
    console.error(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalCampaignSequenceConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
