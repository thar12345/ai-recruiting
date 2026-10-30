import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";

const failureMessage =
  "Local Outreach acceptance concurrency verification failed.";
const databaseIdentity = `sha256:${"a".repeat(64)}`;
const configureBlockKey = "740000000000000001";
const createBlockKey = "740000000000000002";

interface Fixture {
  readonly authUserId: string;
  readonly campaignId: string;
  readonly companyId: string;
  readonly memberId: string;
  readonly people: readonly string[];
  readonly roleBrainId: string;
  readonly roleBrainVersionId: string;
  readonly roleId: string;
  readonly runId: string;
}

interface RunResult {
  readonly outcome: string;
  readonly runId?: string;
}

interface VerificationTarget {
  readonly connectionString: string;
  readonly dispose: () => boolean;
  readonly verify: () => Promise<boolean>;
}

function fixture(): Fixture {
  return Object.freeze({
    authUserId: randomUUID(),
    campaignId: randomUUID(),
    companyId: randomUUID(),
    memberId: randomUUID(),
    people: Object.freeze([randomUUID(), randomUUID(), randomUUID()]),
    roleBrainId: randomUUID(),
    roleBrainVersionId: randomUUID(),
    roleId: randomUUID(),
    runId: randomUUID(),
  });
}

function client(connectionString: string, applicationName: string): Client {
  return new Client({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

async function processId(database: Client): Promise<number> {
  const result = await database.query<{ readonly process_id: number }>(
    "select pg_catalog.pg_backend_pid() as process_id",
  );
  const value = result.rows[0]?.process_id;
  assert.notEqual(value, undefined, failureMessage);
  return value as number;
}

async function databaseNow(database: Client): Promise<Date> {
  // The acceptance door rejects future issue times, so even slight host/VM
  // clock skew must not decide whether this fixture reaches its intended lock.
  const result = await database.query<{ readonly now: Date }>(
    "select pg_catalog.clock_timestamp() as now",
  );
  const value = result.rows[0]?.now;
  assert.ok(
    value instanceof Date && Number.isFinite(value.getTime()),
    failureMessage,
  );
  return value;
}

async function requireBlockedBy(
  observer: Client,
  blockedProcessId: number,
  blockingProcessId: number,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await observer.query<{ readonly is_blocked: boolean }>(
      `select $1::integer=any(pg_catalog.pg_blocking_pids($2::integer))
         as is_blocked`,
      [blockingProcessId, blockedProcessId],
    );
    if (result.rows[0]?.is_blocked === true) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(failureMessage);
}

async function installBlockingTrigger(
  owner: Client,
  target: "database_identity" | "runs",
): Promise<void> {
  const table =
    target === "database_identity"
      ? "local_outreach_acceptance_database_identity"
      : "local_outreach_acceptance_runs";
  const key =
    target === "database_identity" ? configureBlockKey : createBlockKey;
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(`
      create function private.__test_local_outreach_${target}_block()
      returns trigger language plpgsql volatile set search_path='' as $function$
      begin
        perform pg_catalog.pg_advisory_xact_lock(${key}::bigint);
        return new;
      end $function$;
      create trigger __test_local_outreach_${target}_block
      before insert on app.${table}
      for each row execute function private.__test_local_outreach_${target}_block()
    `);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function removeBlockingTrigger(
  owner: Client,
  target: "database_identity" | "runs",
): Promise<void> {
  const table =
    target === "database_identity"
      ? "local_outreach_acceptance_database_identity"
      : "local_outreach_acceptance_runs";
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(`
      drop trigger if exists __test_local_outreach_${target}_block on app.${table};
      drop function if exists private.__test_local_outreach_${target}_block()
    `);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function createFixture(
  owner: Client,
  ids: Fixture,
): Promise<readonly { candidacyId: string; personId: string }[]> {
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      ids.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members(id,auth_user_id,email,display_name,status)
       values($1::uuid,$2::uuid,$3::extensions.citext,
         'Local Outreach concurrency operator','active')`,
      [
        ids.memberId,
        ids.authUserId,
        `local-outreach-concurrency-${ids.memberId}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies(
         id,name,slug,status,time_zone,created_by_member_id
       ) values(
         $1::uuid,'Local Outreach concurrency company',$2::extensions.citext,
         'active','UTC',$3::uuid
       )`,
      [
        ids.companyId,
        `local-outreach-concurrency-${ids.companyId}`,
        ids.memberId,
      ],
    );
    await owner.query(
      `insert into app.roles(
         id,company_id,title,status,time_zone,created_by_member_id
       ) values(
         $1::uuid,$2::uuid,'Local Outreach concurrency role','active','UTC',$3::uuid
       )`,
      [ids.roleId, ids.companyId, ids.memberId],
    );
    await owner.query(
      "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
      [ids.roleBrainId, ids.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions(
         id,role_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id
       ) values($1::uuid,$2::uuid,1,'human_edit',1,$3::text,'{}'::jsonb,$4::uuid)`,
      [ids.roleBrainVersionId, ids.roleBrainId, "b".repeat(64), ids.memberId],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id=$2::uuid,latest_approved_version_id=$2::uuid
       where id=$1::uuid`,
      [ids.roleBrainId, ids.roleBrainVersionId],
    );
    await owner.query(
      `insert into app.campaigns(id,company_id,role_id,created_by_member_id)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid)`,
      [ids.campaignId, ids.companyId, ids.roleId, ids.memberId],
    );
    await owner.query(
      `insert into app.people(id,full_name)
       select person_id,'Local Outreach concurrency recipient '||ordinality
       from pg_catalog.unnest($1::uuid[]) with ordinality source(person_id,ordinality)`,
      [ids.people],
    );
    await owner.query(
      `insert into app.person_identifiers(
         person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at
       )
       select person_id,'linkedin_url',
         'https://www.linkedin.com/in/local-outreach-concurrency-'||ordinality,
         'linkedin.com/in/local-outreach-concurrency-'||ordinality,
         true,now(),now()
       from pg_catalog.unnest($1::uuid[]) with ordinality source(person_id,ordinality)`,
      [ids.people],
    );
    const candidates = await owner.query<{
      readonly candidacy_id: string;
      readonly person_id: string;
    }>(
      `select opened.candidacy_id,source.person_id
       from pg_catalog.unnest($1::uuid[]) source(person_id)
       cross join lateral private.open_candidacy(
         $2::uuid,source.person_id,'system',null,null,null,null,
         'local_acceptance_fixture',null,now(),null,null
       ) opened`,
      [ids.people, ids.roleId],
    );
    for (const candidate of candidates.rows) {
      await owner.query(
        `select private.transition_candidate(
          $1::uuid,'cpl_approved','member',$2::uuid,null,null,null,
          'review_action',null,null,null,now(),null,null,null
        )`,
        [candidate.candidacy_id, ids.memberId],
      );
    }
    await owner.query("commit");
    return Object.freeze(
      candidates.rows.map((candidate) =>
        Object.freeze({
          candidacyId: candidate.candidacy_id,
          personId: candidate.person_id,
        }),
      ),
    );
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function cleanup(owner: Client, ids: Fixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "delete from app.local_outreach_acceptance_reconciliations where run_id in(select id from app.local_outreach_acceptance_runs where role_id=$1::uuid)",
      [ids.roleId],
    );
    await owner.query(
      "delete from app.local_outreach_acceptance_effects where run_id in(select id from app.local_outreach_acceptance_runs where role_id=$1::uuid)",
      [ids.roleId],
    );
    await owner.query(
      "delete from app.local_outreach_acceptance_recipients where run_id in(select id from app.local_outreach_acceptance_runs where role_id=$1::uuid)",
      [ids.roleId],
    );
    await owner.query(
      "delete from app.local_outreach_acceptance_runs where role_id=$1::uuid",
      [ids.roleId],
    );
    await owner.query(
      "delete from app.candidate_state_events where candidacy_id in(select id from app.candidacies where role_id=$1::uuid)",
      [ids.roleId],
    );
    await owner.query("delete from app.candidacies where role_id=$1::uuid", [
      ids.roleId,
    ]);
    await owner.query(
      "delete from app.person_identifiers where person_id=any($1::uuid[])",
      [ids.people],
    );
    await owner.query("delete from app.people where id=any($1::uuid[])", [
      ids.people,
    ]);
    await owner.query("delete from app.campaigns where id=$1::uuid", [
      ids.campaignId,
    ]);
    await owner.query("delete from app.strategies where role_id=$1::uuid", [
      ids.roleId,
    ]);
    await owner.query("delete from app.role_brain_versions where id=$1::uuid", [
      ids.roleBrainVersionId,
    ]);
    await owner.query("delete from app.role_brains where id=$1::uuid", [
      ids.roleBrainId,
    ]);
    await owner.query("delete from app.roles where id=$1::uuid", [ids.roleId]);
    await owner.query("delete from app.companies where id=$1::uuid", [
      ids.companyId,
    ]);
    await owner.query("delete from app.members where id=$1::uuid", [
      ids.memberId,
    ]);
    await owner.query(
      "delete from app.local_outreach_acceptance_database_identity where database_identity=$1::text",
      [databaseIdentity],
    );
    await owner.query("reset role");
    await owner.query("set local session_replication_role=origin");
    await owner.query("delete from auth.users where id=$1::uuid", [
      ids.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function verificationTarget(
  arguments_: readonly string[],
): Promise<VerificationTarget | null> {
  if (arguments_.length === 0) {
    const prepared = prepareLocalSupabaseSession();
    if (!("session" in prepared)) return null;
    return {
      connectionString: resolveLocalDatabaseConnectionUrl(),
      dispose: prepared.session.dispose,
      verify: async () => {
        const topology = await verifyLocalSupabaseTopology(
          prepared.session.runtime,
        );
        return "state" in topology && topology.state === "ready";
      },
    };
  }
  if (
    arguments_.length !== 1 ||
    !arguments_[0]?.startsWith("--database-url=")
  ) {
    return null;
  }
  const value = arguments_[0].slice("--database-url=".length);
  try {
    const parsed = new URL(value);
    if (
      !["postgres:", "postgresql:"].includes(parsed.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname) ||
      parsed.port === "" ||
      parsed.port === "54322"
    ) {
      throw new Error(failureMessage);
    }
    return {
      connectionString: value,
      dispose: () => true,
      verify: async () => true,
    };
  } catch {
    return null;
  }
}

async function verifyConcurrency(connectionString: string): Promise<void> {
  const owner = client(connectionString, "local_outreach_concurrency_owner");
  const blocker = client(
    connectionString,
    "local_outreach_concurrency_blocker",
  );
  const first = client(connectionString, "local_outreach_concurrency_first");
  const second = client(connectionString, "local_outreach_concurrency_second");
  const ids = fixture();
  let connected = false;
  let configureTrigger = false;
  let runTrigger = false;
  let blockerLocked = false;
  const pending = new Set<Promise<unknown>>();
  try {
    await Promise.all([
      owner.connect(),
      blocker.connect(),
      first.connect(),
      second.connect(),
    ]);
    connected = true;
    const [blockerPid, firstPid, secondPid] = await Promise.all([
      processId(blocker),
      processId(first),
      processId(second),
    ]);
    await Promise.all([
      first.query("set role provena_migrator"),
      second.query("set role provena_migrator"),
    ]);

    await installBlockingTrigger(owner, "database_identity");
    configureTrigger = true;
    await blocker.query("select pg_catalog.pg_advisory_lock($1::bigint)", [
      configureBlockKey,
    ]);
    blockerLocked = true;
    const configureFirst = first.query<{ readonly outcome: string }>(
      `select private.configure_local_outreach_acceptance_database(
         $1::text,'CONFIGURE_DISPOSABLE_LOCAL_ACCEPTANCE_DATABASE'
       ) as outcome`,
      [databaseIdentity],
    );
    pending.add(configureFirst);
    await requireBlockedBy(owner, firstPid, blockerPid);
    const configureSecond = second.query<{ readonly outcome: string }>(
      `select private.configure_local_outreach_acceptance_database(
         $1::text,'CONFIGURE_DISPOSABLE_LOCAL_ACCEPTANCE_DATABASE'
       ) as outcome`,
      [databaseIdentity],
    );
    pending.add(configureSecond);
    await requireBlockedBy(owner, secondPid, firstPid);
    await blocker.query("select pg_catalog.pg_advisory_unlock($1::bigint)", [
      configureBlockKey,
    ]);
    blockerLocked = false;
    const configured = await Promise.all([configureFirst, configureSecond]);
    pending.delete(configureFirst);
    pending.delete(configureSecond);
    assert.deepEqual(
      configured.map((result) => result.rows[0]?.outcome).sort(),
      ["configured", "replayed"],
      failureMessage,
    );
    await removeBlockingTrigger(owner, "database_identity");
    configureTrigger = false;

    const candidates = await createFixture(owner, ids);
    assert.equal(candidates.length, 3, failureMessage);
    const recipients = candidates.map((candidate, index) => ({
      candidacyId: candidate.candidacyId,
      ordinal: index + 1,
      personId: candidate.personId,
      testRecipientHash: `hmac-sha256:${String(index + 1).repeat(64)}`,
    }));
    const issuedAt = await databaseNow(owner);
    const expiresAt = new Date(issuedAt.getTime() + 10 * 60 * 1_000);
    const parameters = [
      databaseIdentity,
      ids.runId,
      ids.companyId,
      ids.roleId,
      ids.campaignId,
      JSON.stringify(recipients),
      expiresAt.toISOString(),
      ids.memberId,
      `sha256:${"c".repeat(64)}`,
      issuedAt.toISOString(),
    ];
    const createQuery = `select private.create_local_outreach_acceptance_run(
      $1::text,$2::uuid,$3::uuid,$4::uuid,$5::uuid,null,
      $6::jsonb,array['instantly_order']::text[],1,0,0,0,0,0,
      $7::timestamptz,$8::uuid,'sending_setup',$9::text,$10::timestamptz,
      null::uuid,null::jsonb
    ) as result`;

    await installBlockingTrigger(owner, "runs");
    runTrigger = true;
    await blocker.query("select pg_catalog.pg_advisory_lock($1::bigint)", [
      createBlockKey,
    ]);
    blockerLocked = true;
    const createFirst = first.query<{ readonly result: RunResult }>(
      createQuery,
      parameters,
    );
    pending.add(createFirst);
    await requireBlockedBy(owner, firstPid, blockerPid);
    const createSecond = second.query<{ readonly result: RunResult }>(
      createQuery,
      parameters,
    );
    pending.add(createSecond);
    await requireBlockedBy(owner, secondPid, firstPid);
    await blocker.query("select pg_catalog.pg_advisory_unlock($1::bigint)", [
      createBlockKey,
    ]);
    blockerLocked = false;
    const created = await Promise.all([createFirst, createSecond]);
    pending.delete(createFirst);
    pending.delete(createSecond);
    assert.deepEqual(
      created.map((result) => result.rows[0]?.result.outcome).sort(),
      ["created", "replayed"],
      failureMessage,
    );
    const reserveQuery = `select private.reserve_local_outreach_acceptance_effect(
      $1::text,$2::uuid,'instantly_order','instantly_domain_order',$3::text,
      $4::text,null::uuid,null::uuid,null::text,0,$5::uuid,0
    ) as result`;
    const firstEffectParameters = [
      databaseIdentity,
      ids.runId,
      `v1|instantly_domain_order|${randomUUID()}`,
      "d".repeat(64),
      randomUUID(),
    ];
    const secondEffectParameters = [
      databaseIdentity,
      ids.runId,
      `v1|instantly_domain_order|${randomUUID()}`,
      "e".repeat(64),
      randomUUID(),
    ];
    await first.query("begin");
    const firstReservation = await first.query<{ readonly result: RunResult }>(
      reserveQuery,
      firstEffectParameters,
    );
    assert.equal(
      firstReservation.rows[0]?.result.outcome,
      "reserved",
      failureMessage,
    );
    const blockedSecondReservation = second.query<{
      readonly result: RunResult;
    }>(reserveQuery, secondEffectParameters);
    pending.add(blockedSecondReservation);
    await requireBlockedBy(owner, secondPid, firstPid);
    await first.query("commit");
    const secondReservation = await blockedSecondReservation;
    pending.delete(blockedSecondReservation);
    assert.equal(
      secondReservation.rows[0]?.result.outcome,
      "refused",
      failureMessage,
    );

    const reverseRunId = randomUUID();
    const reverseParameters = [...parameters];
    reverseParameters[1] = reverseRunId;
    const reverseCreated = await first.query<{ readonly result: RunResult }>(
      createQuery,
      reverseParameters,
    );
    assert.equal(
      reverseCreated.rows[0]?.result.outcome,
      "created",
      failureMessage,
    );
    const reverseFirstEffect = [
      databaseIdentity,
      reverseRunId,
      `v1|instantly_domain_order|${randomUUID()}`,
      "f".repeat(64),
      randomUUID(),
    ];
    const reverseSecondEffect = [
      databaseIdentity,
      reverseRunId,
      `v1|instantly_domain_order|${randomUUID()}`,
      "1".repeat(64),
      randomUUID(),
    ];
    await second.query("begin");
    const reverseWinner = await second.query<{ readonly result: RunResult }>(
      reserveQuery,
      reverseSecondEffect,
    );
    assert.equal(
      reverseWinner.rows[0]?.result.outcome,
      "reserved",
      failureMessage,
    );
    const blockedFirstReservation = first.query<{ readonly result: RunResult }>(
      reserveQuery,
      reverseFirstEffect,
    );
    pending.add(blockedFirstReservation);
    await requireBlockedBy(owner, firstPid, secondPid);
    await second.query("commit");
    const reverseLoser = await blockedFirstReservation;
    pending.delete(blockedFirstReservation);
    assert.equal(
      reverseLoser.rows[0]?.result.outcome,
      "refused",
      failureMessage,
    );
    const boundedEffects = await owner.query<{
      readonly effects: number;
      readonly orders: number;
    }>(
      `select (select pg_catalog.count(*)::integer from app.local_outreach_acceptance_effects
        where run_id=$1::uuid) as effects,(select reserved_orders from app.local_outreach_acceptance_runs
        where id=$1::uuid) as orders`,
      [reverseRunId],
    );
    assert.deepEqual(
      boundedEffects.rows[0],
      { effects: 1, orders: 1 },
      failureMessage,
    );
    await first.query(
      `update app.local_outreach_acceptance_runs
         set status='halted',halted_at=now(),halt_code='provider_outcome_ambiguous'
       where id=any($1::uuid[])`,
      [[ids.runId, reverseRunId]],
    );
    await first.query(
      `update app.local_outreach_acceptance_effects
         set state='ambiguous',possible_effect_at=now(),settled_at=now(),
           resolution_code='provider_outcome_ambiguous',actual_credited_liability=0
       where run_id=any($1::uuid[])`,
      [[ids.runId, reverseRunId]],
    );
    const reconciliationId = randomUUID();
    const reconcileQuery = `select private.reconcile_local_outreach_acceptance_effect(
      $1::text,$2::uuid,
      (select id from app.local_outreach_acceptance_effects where run_id=$2::uuid),
      $3::uuid,$4::uuid,'unknown',$5::text,0::numeric
    ) as outcome`;
    const firstReconciliationParameters = [
      databaseIdentity,
      ids.runId,
      reconciliationId,
      firstEffectParameters[4],
      "first_run_observation",
    ];
    const secondReconciliationParameters = [
      databaseIdentity,
      reverseRunId,
      reconciliationId,
      reverseSecondEffect[4],
      "second_run_observation",
    ];
    await first.query("begin");
    const firstReconciliation = await first.query<{
      readonly outcome: string;
    }>(reconcileQuery, firstReconciliationParameters);
    assert.equal(
      firstReconciliation.rows[0]?.outcome,
      "reconciled",
      failureMessage,
    );
    const blockedCrossRunReconciliation = second.query<{
      readonly outcome: string;
    }>(reconcileQuery, secondReconciliationParameters);
    pending.add(blockedCrossRunReconciliation);
    await requireBlockedBy(owner, secondPid, firstPid);
    await first.query("commit");
    const conflictingReconciliation = await blockedCrossRunReconciliation;
    pending.delete(blockedCrossRunReconciliation);
    assert.equal(
      conflictingReconciliation.rows[0]?.outcome,
      "conflict",
      failureMessage,
    );
    const replayedReconciliation = await first.query<{
      readonly outcome: string;
    }>(reconcileQuery, firstReconciliationParameters);
    assert.equal(
      replayedReconciliation.rows[0]?.outcome,
      "replayed",
      failureMessage,
    );
    const expiryRunId = randomUUID();
    const expiryIssuedAt = await databaseNow(owner);
    const expiryExpiresAt = new Date(expiryIssuedAt.getTime() + 3_000);
    const expiryParameters = [
      ...parameters.slice(0, 1),
      expiryRunId,
      ...parameters.slice(2, 6),
      expiryExpiresAt.toISOString(),
      ...parameters.slice(7, 9),
      expiryIssuedAt.toISOString(),
    ];
    const expiryLock = await blocker.query<{ readonly key: string }>(
      `select pg_catalog.hashtextextended(
         'local_outreach_acceptance_run:'||$1::uuid::text,0
       )::text as key`,
      [expiryRunId],
    );
    const expiryLockKey = expiryLock.rows[0]?.key;
    assert.notEqual(expiryLockKey, undefined, failureMessage);
    await blocker.query("select pg_catalog.pg_advisory_lock($1::bigint)", [
      expiryLockKey,
    ]);
    blockerLocked = true;
    const expiryCreate = first.query<{ readonly result: RunResult }>(
      createQuery,
      expiryParameters,
    );
    pending.add(expiryCreate);
    await requireBlockedBy(owner, firstPid, blockerPid);
    await blocker.query(
      `select pg_catalog.pg_sleep(greatest(0,
         extract(epoch from ($1::timestamptz-pg_catalog.clock_timestamp()))
       ))`,
      [expiryExpiresAt.toISOString()],
    );
    await blocker.query("select pg_catalog.pg_advisory_unlock($1::bigint)", [
      expiryLockKey,
    ]);
    blockerLocked = false;
    const expired = await expiryCreate;
    pending.delete(expiryCreate);
    assert.equal(expired.rows[0]?.result.outcome, "refused", failureMessage);
    const expiredDurable = await owner.query<{ readonly runs: number }>(
      `select pg_catalog.count(*)::integer as runs
         from app.local_outreach_acceptance_runs where id=$1::uuid`,
      [expiryRunId],
    );
    assert.equal(expiredDurable.rows[0]?.runs, 0, failureMessage);
    const durable = await owner.query<{
      readonly recipients: number;
      readonly runs: number;
    }>(
      `select
         (select pg_catalog.count(*)::integer
          from app.local_outreach_acceptance_runs where id=$1::uuid) as runs,
         (select pg_catalog.count(*)::integer
          from app.local_outreach_acceptance_recipients where run_id=$1::uuid)
           as recipients`,
      [ids.runId],
    );
    assert.deepEqual(
      durable.rows[0],
      { recipients: 3, runs: 1 },
      failureMessage,
    );
  } finally {
    if (blockerLocked) {
      await blocker
        .query("select pg_catalog.pg_advisory_unlock_all()")
        .catch(() => undefined);
    }
    await Promise.allSettled([...pending]);
    if (connected) {
      try {
        if (runTrigger) await removeBlockingTrigger(owner, "runs");
        if (configureTrigger)
          await removeBlockingTrigger(owner, "database_identity");
        await cleanup(owner, ids);
      } finally {
        await Promise.allSettled([
          second.end(),
          first.end(),
          blocker.end(),
          owner.end(),
        ]);
      }
    }
  }
}

export async function main(arguments_: readonly string[]): Promise<void> {
  const target = await verificationTarget(arguments_);
  if (target === null) throw new Error(failureMessage);
  try {
    if (!(await target.verify())) throw new Error(failureMessage);
    await verifyConcurrency(target.connectionString);
    if (!(await target.verify())) throw new Error(failureMessage);
    process.stdout.write("Local Outreach acceptance concurrency verified.\n");
  } finally {
    if (!target.dispose()) throw new Error(failureMessage);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch(() => {
    process.stderr.write(`${failureMessage}\n`);
    process.exitCode = 1;
  });
}
