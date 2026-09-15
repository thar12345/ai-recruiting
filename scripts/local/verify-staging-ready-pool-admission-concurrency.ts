import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import {
  admitStagingReadyPool,
  type StagingReadyPoolArguments,
  type StagingReadyPoolConfig,
} from "../outreach/admit-staging-ready-pool.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

const confirmation = "--confirm-disposable-local";
const failureMessage = "Staging ready-pool database verification failed.";
const successMessage = "Staging ready-pool database verification passed.";
const projectRef = "abcdefghijklmnopqrst";

interface Fixture {
  readonly companyId: string;
  readonly memberId: string;
  readonly peopleIds: readonly [string, string, string, string];
  readonly roleId: string;
  readonly sourceIds: readonly [string, string, string, string];
}

interface CreatedFixture extends Fixture {
  readonly candidacyIds: readonly [string, string, string, string];
}

interface Target {
  readonly connectionString: string;
  readonly port: number;
}

function fixture(): Fixture {
  return {
    companyId: randomUUID(),
    memberId: randomUUID(),
    peopleIds: [randomUUID(), randomUUID(), randomUUID(), randomUUID()],
    roleId: randomUUID(),
    sourceIds: [randomUUID(), randomUUID(), randomUUID(), randomUUID()],
  };
}

function parseTarget(arguments_: readonly string[]): Target | null {
  if (
    arguments_.length < 1 ||
    arguments_.length > 2 ||
    arguments_[0] !== confirmation
  ) {
    return null;
  }
  const portArgument = arguments_[1];
  if (
    portArgument !== undefined &&
    !/^--database-port=\d{1,5}$/u.test(portArgument)
  ) {
    return null;
  }
  const port = Number(portArgument?.slice("--database-port=".length) ?? 54322);
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65_535) return null;

  const url = new URL(resolveLocalDatabaseConnectionUrl());
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/postgres") return null;
  url.port = String(port);
  return { connectionString: url.toString(), port };
}

function client(connectionString: string, applicationName: string): Client {
  return new Client({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
  });
}

async function requireTopology(owner: Client): Promise<void> {
  const result = await owner.query<{
    readonly revision: boolean;
    readonly version: number;
  }>(`select
      pg_catalog.current_setting('server_version_num')::integer as version,
      pg_catalog.to_regprocedure(
        'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)'
      ) is not null as revision`);
  const row = result.rows[0];
  if (row?.version === undefined || row.version < 170_000 || !row.revision) {
    throw new Error(failureMessage);
  }
}

async function createFixture(
  owner: Client,
  input: Fixture,
): Promise<CreatedFixture> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query("set local search_path = ''");
    await owner.query(
      `insert into app.members(id,email,display_name,status)
       values($1::pg_catalog.uuid,$2::extensions.citext,'Synthetic verifier','active')`,
      [input.memberId, `ready-pool-${input.memberId}@example.invalid`],
    );
    await owner.query(
      `insert into app.companies(
         id,name,slug,status,time_zone,created_by_member_id
       ) values(
         $1::pg_catalog.uuid,'Synthetic verifier',$2::extensions.citext,
         'active','UTC',$3::pg_catalog.uuid
       )`,
      [input.companyId, `ready-pool-${input.companyId}`, input.memberId],
    );
    await owner.query(
      `insert into app.roles(
         id,company_id,title,status,time_zone,created_by_member_id
       ) values(
         $1::pg_catalog.uuid,$2::pg_catalog.uuid,'Synthetic verifier',
         'active','UTC',$3::pg_catalog.uuid
       )`,
      [input.roleId, input.companyId, input.memberId],
    );
    await owner.query(
      `insert into app.people(id,full_name)
       select source.person_id,'Synthetic verifier'
       from pg_catalog.unnest($1::pg_catalog.uuid[]) as source(person_id)`,
      [input.peopleIds],
    );
    const opened = await owner.query<{ readonly candidacyId: string }>(
      `select result.candidacy_id as "candidacyId"
       from pg_catalog.unnest($1::pg_catalog.uuid[])
         with ordinality as source(person_id,ordinality)
       cross join lateral private.open_candidacy(
         $3::pg_catalog.uuid,
         source.person_id,
         'system'::app.actor_kind,
         null::pg_catalog.uuid,
         null::pg_catalog.uuid,
         null::pg_catalog.uuid,
         null::pg_catalog.uuid,
         'staging_ready_pool_verifier_fixture'::pg_catalog.text,
         ($2::pg_catalog.uuid[])[source.ordinality],
         null::pg_catalog.timestamptz,
         null::pg_catalog.uuid,
         null::pg_catalog.jsonb
       ) as result`,
      [input.peopleIds, input.sourceIds, input.roleId],
    );
    if (opened.rows.length !== 4) throw new Error(failureMessage);
    const candidacyIds = opened.rows.map((row) => row.candidacyId);
    if (
      candidacyIds.some((id) => typeof id !== "string") ||
      new Set(candidacyIds).size !== 4
    ) {
      throw new Error(failureMessage);
    }
    await owner.query("commit");
    const strategyRoots = await owner.query<{ readonly count: string }>(
      `select pg_catalog.count(*)::text as count from app.strategies
       where role_id=$1::pg_catalog.uuid and company_id=$2::pg_catalog.uuid`,
      [input.roleId, input.companyId],
    );
    if (strategyRoots.rows[0]?.count !== "1") throw new Error(failureMessage);
    return {
      ...input,
      candidacyIds: candidacyIds as [string, string, string, string],
    };
  } catch (caught) {
    await owner.query("rollback").catch(() => undefined);
    throw caught;
  }
}

function admissionArguments(
  created: CreatedFixture,
): StagingReadyPoolArguments {
  return {
    actorMemberId: created.memberId,
    candidacyIds: created.candidacyIds.slice(0, 3) as [string, string, string],
    confirmedProjectRef: projectRef,
    environment: "staging",
    roleId: created.roleId,
  };
}

function admissionConfig(connectionString: string): StagingReadyPoolConfig {
  return { directUrl: connectionString, environment: "staging", projectRef };
}

function runAdmission(
  connectionString: string,
  created: CreatedFixture,
  applicationName: string,
  onConnected?: (pid: number) => void,
) {
  return admitStagingReadyPool(
    admissionConfig(connectionString),
    admissionArguments(created),
    (suppliedConnectionString) => {
      if (suppliedConnectionString !== connectionString) {
        throw new Error(failureMessage);
      }
      const database = client(connectionString, applicationName);
      return {
        connect: async () => {
          await database.connect();
          const result = await database.query<{ readonly pid: number }>(
            "select pg_catalog.pg_backend_pid() as pid",
          );
          const pid = result.rows[0]?.pid;
          if (!Number.isSafeInteger(pid) || pid === undefined) {
            throw new Error(failureMessage);
          }
          onConnected?.(pid);
        },
        end: async () => database.end(),
        query: async (statement, parameters) => {
          const result =
            parameters === undefined
              ? await database.query<Record<string, unknown>>(statement)
              : await database.query<Record<string, unknown>>(statement, [
                  ...parameters,
                ]);
          return { rows: result.rows };
        },
      };
    },
  );
}

async function transitionFourth(
  blocker: Client,
  created: CreatedFixture,
): Promise<void> {
  await blocker.query("begin");
  await blocker.query("set local role provena_migrator");
  await blocker.query("set local search_path = ''");
  const result = await blocker.query<{ readonly outcome: string }>(
    `select transition.outcome
     from private.transition_candidate(
       $1::pg_catalog.uuid,
       'cpl_approved'::app.candidate_pipeline_state,
       'member'::app.actor_kind,
       $2::pg_catalog.uuid,
       null::pg_catalog.uuid,
       null::pg_catalog.uuid,
       null::pg_catalog.uuid,
       'staging_ready_pool_verifier_fourth'::pg_catalog.text,
       $3::pg_catalog.uuid,
       null::pg_catalog.text,
       0::pg_catalog.int8,
       null::pg_catalog.timestamptz,
       null::pg_catalog.uuid,
       null::pg_catalog.uuid,
       null::pg_catalog.jsonb
     ) as transition`,
    [created.candidacyIds[3], created.memberId, created.sourceIds[3]],
  );
  if (result.rows[0]?.outcome !== "transitioned") {
    throw new Error(failureMessage);
  }
}

async function requireTableFenceBlocked(
  observer: Client,
  blockedPid: number,
  blockerPid: number,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await observer.query<{ readonly blocked: boolean }>(
      `select
         $2::integer = any(pg_catalog.pg_blocking_pids($1::integer))
         and exists(
           select 1
           from pg_catalog.pg_locks as waiting
           where waiting.pid=$1::integer
             and waiting.relation='app.candidacies'::pg_catalog.regclass
             and waiting.mode='ShareRowExclusiveLock'
             and not waiting.granted
         )
         and exists(
           select 1
           from pg_catalog.pg_locks as held
           where held.pid=$2::integer
             and held.relation='app.candidacies'::pg_catalog.regclass
             and held.mode='RowExclusiveLock'
             and held.granted
         ) as blocked`,
      [blockedPid, blockerPid],
    );
    if (result.rows[0]?.blocked === true) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(failureMessage);
}

async function requireSelectedStates(
  owner: Client,
  created: CreatedFixture,
  expectedState: "cpl_approved" | "surfaced",
  expectedEventCount: number,
): Promise<void> {
  const selected = created.candidacyIds.slice(0, 3);
  const result = await owner.query<{
    readonly eventCount: string;
    readonly matchingCount: string;
    readonly roleApprovedCount: string;
  }>(
    `select
      (select pg_catalog.count(*)::text
       from app.candidacies as candidacy
       where candidacy.id=any($1::pg_catalog.uuid[])
         and candidacy.role_id=$2::pg_catalog.uuid
         and candidacy.current_pipeline_state=$3::app.candidate_pipeline_state)
        as "matchingCount",
      (select pg_catalog.count(*)::text
       from app.candidate_state_events as event
       where event.candidacy_id=any($1::pg_catalog.uuid[])) as "eventCount",
      (select pg_catalog.count(*)::text
       from app.candidacies as candidacy
       where candidacy.role_id=$2::pg_catalog.uuid
         and candidacy.current_pipeline_state='cpl_approved')
        as "roleApprovedCount"`,
    [selected, created.roleId, expectedState],
  );
  const row = result.rows[0];
  if (
    row?.matchingCount !== "3" ||
    row.eventCount !== String(expectedEventCount) ||
    row.roleApprovedCount !== (expectedState === "cpl_approved" ? "3" : "1")
  ) {
    throw new Error(failureMessage);
  }
}

async function removeFourth(
  owner: Client,
  created: CreatedFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "delete from app.candidate_state_events where candidacy_id=$1::pg_catalog.uuid",
      [created.candidacyIds[3]],
    );
    await owner.query(
      "delete from app.candidacies where id=$1::pg_catalog.uuid",
      [created.candidacyIds[3]],
    );
    await owner.query("delete from app.people where id=$1::pg_catalog.uuid", [
      created.peopleIds[3],
    ]);
    await owner.query("commit");
  } catch (caught) {
    await owner.query("rollback").catch(() => undefined);
    throw caught;
  }
}

async function verifyInactiveRoleRefusal(
  owner: Client,
  connectionString: string,
  created: CreatedFixture,
): Promise<void> {
  await updateRoleLifecycle(owner, created.roleId, "archived");
  let refused = false;
  try {
    await runAdmission(connectionString, created, "ready_pool_inactive");
  } catch {
    refused = true;
  }
  if (!refused) throw new Error(failureMessage);
  const events = await owner.query<{ readonly count: string }>(
    `select pg_catalog.count(*)::text as count
     from app.candidate_state_events
     where candidacy_id=any($1::pg_catalog.uuid[])`,
    [created.candidacyIds.slice(0, 3)],
  );
  if (events.rows[0]?.count !== "3") throw new Error(failureMessage);
  await updateRoleLifecycle(owner, created.roleId, "active");
}

async function updateRoleLifecycle(
  owner: Client,
  roleId: string,
  status: "active" | "archived",
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `update app.roles
       set status=$2::app.role_status,
           archived_at=case when $2::app.role_status='archived'
             then pg_catalog.transaction_timestamp() else null end
       where id=$1::pg_catalog.uuid`,
      [roleId, status],
    );
    await owner.query("commit");
  } catch (caught) {
    await owner.query("rollback").catch(() => undefined);
    throw caught;
  }
}

async function cleanup(owner: Client, input: Fixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.candidate_state_events
       where candidacy_id in(
         select id from app.candidacies where role_id=$1::pg_catalog.uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      "delete from app.candidacies where role_id=$1::pg_catalog.uuid",
      [input.roleId],
    );
    await owner.query(
      "delete from app.people where id=any($1::pg_catalog.uuid[])",
      [input.peopleIds],
    );
    // Role creation also commits a deferred Strategy root. Replica-mode fixture
    // cleanup must remove that exact child before deleting its Role/Company.
    await owner.query(
      `delete from app.strategies
       where role_id=$1::pg_catalog.uuid and company_id=$2::pg_catalog.uuid`,
      [input.roleId, input.companyId],
    );
    await owner.query("delete from app.roles where id=$1::pg_catalog.uuid", [
      input.roleId,
    ]);
    await owner.query(
      "delete from app.companies where id=$1::pg_catalog.uuid",
      [input.companyId],
    );
    await owner.query("delete from app.members where id=$1::pg_catalog.uuid", [
      input.memberId,
    ]);
    const remaining = await owner.query<{ readonly count: string }>(
      `select (
         (select pg_catalog.count(*) from app.members where id=$1::pg_catalog.uuid)
         +(select pg_catalog.count(*) from app.companies where id=$2::pg_catalog.uuid)
         +(select pg_catalog.count(*) from app.roles where id=$3::pg_catalog.uuid)
         +(select pg_catalog.count(*) from app.people where id=any($4::pg_catalog.uuid[]))
         +(select pg_catalog.count(*) from app.candidacies where role_id=$3::pg_catalog.uuid)
         +(select pg_catalog.count(*) from app.strategies where role_id=$3::pg_catalog.uuid)
         +(select pg_catalog.count(*) from app.candidate_state_events
           where source_id=any($5::pg_catalog.uuid[]))
       )::text as count`,
      [
        input.memberId,
        input.companyId,
        input.roleId,
        input.peopleIds,
        input.sourceIds,
      ],
    );
    if (remaining.rows[0]?.count !== "0") throw new Error(failureMessage);
    await owner.query("commit");
  } catch (caught) {
    await owner.query("rollback").catch(() => undefined);
    throw caught;
  }
}

export async function verifyStagingReadyPoolAdmissionConcurrency(
  target: Target,
): Promise<void> {
  const owner = client(target.connectionString, "ready_pool_verifier_owner");
  const blocker = client(
    target.connectionString,
    "ready_pool_verifier_blocker",
  );
  const input = fixture();
  let created: CreatedFixture | null = null;
  let blockerConnected = false;
  let ownerConnected = false;
  let failureInFlight = false;
  let cleanupFailed = false;
  try {
    await owner.connect();
    ownerConnected = true;
    await blocker.connect();
    blockerConnected = true;
    await requireTopology(owner);
    created = await createFixture(owner, input);
    await transitionFourth(blocker, created);
    const blockerPidResult = await blocker.query<{ readonly pid: number }>(
      "select pg_catalog.pg_backend_pid() as pid",
    );
    const blockerPid = blockerPidResult.rows[0]?.pid;
    if (!Number.isSafeInteger(blockerPid) || blockerPid === undefined) {
      throw new Error(failureMessage);
    }

    let resolveAdmissionPid: (pid: number) => void = () => undefined;
    const admissionPid = new Promise<number>((resolve) => {
      resolveAdmissionPid = resolve;
    });
    const blockedAdmission = runAdmission(
      target.connectionString,
      created,
      "ready_pool_verifier_blocked",
      resolveAdmissionPid,
    ).then(
      () => true,
      () => false,
    );
    const blockedPid = await admissionPid;
    await requireTableFenceBlocked(owner, blockedPid, blockerPid);
    await blocker.query("commit");
    if (await blockedAdmission) throw new Error(failureMessage);
    await requireSelectedStates(owner, created, "surfaced", 3);

    await removeFourth(owner, created);
    await verifyInactiveRoleRefusal(owner, target.connectionString, created);
    const result = await runAdmission(
      target.connectionString,
      created,
      "ready_pool_verifier_success",
    );
    if (
      result.approvedCount !== 3 ||
      result.transitionedCount !== 3 ||
      result.alreadyApprovedCount !== 0
    ) {
      throw new Error(failureMessage);
    }
    await requireSelectedStates(owner, created, "cpl_approved", 6);
  } catch {
    failureInFlight = true;
    throw new Error(failureMessage);
  } finally {
    if (blockerConnected) {
      await blocker.query("rollback").catch(() => undefined);
    }
    if (ownerConnected) {
      try {
        await cleanup(owner, input);
      } catch {
        cleanupFailed = true;
      }
    }
    await Promise.all([
      ownerConnected ? owner.end().catch(() => undefined) : Promise.resolve(),
      blockerConnected
        ? blocker.end().catch(() => undefined)
        : Promise.resolve(),
    ]);
    if (!failureInFlight && cleanupFailed) throw new Error(failureMessage);
  }
}

async function run(arguments_: readonly string[]): Promise<number> {
  const target = parseTarget(arguments_);
  if (target === null) {
    console.error(failureMessage);
    return 2;
  }
  try {
    await verifyStagingReadyPoolAdmissionConcurrency(target);
    console.log(successMessage);
    return 0;
  } catch {
    console.error(failureMessage);
    return 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void run(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
