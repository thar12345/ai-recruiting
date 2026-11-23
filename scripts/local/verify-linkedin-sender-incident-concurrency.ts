import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { revokeLinkedInLaneMembers } from "./linkedin-lane-members.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWebDatabaseUrl, localWorkerDatabaseUrl } from "./environment.js";
import { requireAvailableLocalPorts } from "./verify-workflow-runtime.js";

const failureMessage =
  "Local LinkedIn sender incident concurrency verification failed.";
let currentCheck = "topology";

function client(connectionString: string, name: string) {
  return new Client({
    connectionString,
    application_name: name,
    connectionTimeoutMillis: 10000,
    query_timeout: 15000,
    options: "-c statement_timeout=15s",
  });
}
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(failureMessage);
  return Object.fromEntries(Object.entries(value));
}
async function pid(target: Client): Promise<number> {
  const result = await target.query<{ pid: number }>(
    "select pg_catalog.pg_backend_pid() as pid",
  );
  const value = result.rows[0]?.pid;
  if (typeof value !== "number") throw new Error(failureMessage);
  return value;
}
async function blocked(observer: Client, backend: number) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const result = await observer.query<{ blocked: boolean }>(
      "select cardinality(pg_catalog.pg_blocking_pids($1::integer))>0 as blocked",
      [backend],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("Expected database barrier was not observed.");
}
/** The first operation runs inside an open transaction on `holder`, whose
 * login has the door's real runtime role; the contender must then wait on it.
 * Runtime doors are never called as the migrator, which has no EXECUTE. */
async function serializedAfter<First, Second>(
  holder: Client,
  observer: Client,
  contender: Client,
  first: () => Promise<First>,
  second: () => Promise<Second>,
): Promise<readonly [First, Second]> {
  await holder.query("begin");
  let pending: Promise<Second> | undefined;
  try {
    const result = await first();
    const backend = await pid(contender);
    pending = second();
    void pending.catch(() => undefined);
    await blocked(observer, backend);
    await holder.query("commit");
    return [result, await pending];
  } catch (error) {
    await holder.query("rollback");
    await Promise.allSettled([pending]);
    throw error;
  }
}
async function invoke(
  target: Client,
  query: string,
  values: readonly unknown[],
): Promise<Record<string, unknown>> {
  const result = await target.query<{ value: unknown }>(query, [...values]);
  return record(result.rows[0]?.value);
}

export function createLinkedInSenderIncidentFixtureSql(
  prefix: string,
  workspace: string,
  providerAccount: string,
): string {
  if (
    !/^[a-f0-9]{8}$/u.test(prefix) ||
    !/^[1-9][0-9]{0,15}$/u.test(workspace) ||
    !/^[1-9][0-9]{0,18}$/u.test(providerAccount)
  )
    throw new Error(failureMessage);
  return `begin;
 create function pg_temp.sid(n integer) returns uuid language sql immutable as $fixture$ select ('${prefix}-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid $fixture$;
 insert into auth.users(id) values(pg_temp.sid(1)),(pg_temp.sid(2));
 set local role provena_migrator;
 insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.sid(11),pg_temp.sid(1),'incident-owner-${prefix}@example.test','Synthetic Owner'),(pg_temp.sid(12),pg_temp.sid(2),'incident-cpl-${prefix}@example.test','Synthetic CPL');
 insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.sid(21),'Incident company','incident-${prefix}','UTC',pg_temp.sid(11));
 insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id,assigned_member_id) values(pg_temp.sid(31),pg_temp.sid(21),'Synthetic role','active','UTC',pg_temp.sid(11),pg_temp.sid(12));
 insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id) values(pg_temp.sid(41),'heyreach','company',pg_temp.sid(21)::text,pg_temp.sid(21),'Synthetic incident workspace','connected','{}','{}',now(),pg_temp.sid(11));
 insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.sid(21),pg_temp.sid(41),'${workspace}','ready');
 insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.sid(51),'https://www.linkedin.com/in/${prefix}-incident/');
 insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at,next_health_check_at) values(pg_temp.sid(61),pg_temp.sid(21),pg_temp.sid(41),pg_temp.sid(51),'${providerAccount}','Taylor Example',pg_temp.sid(11),now()-interval '1 hour',now()+interval '1 hour');
 insert into app.linkedin_role_senders(role_id,company_id,sender_account_id,sender_title,assigned_by_member_id) values(pg_temp.sid(31),pg_temp.sid(21),pg_temp.sid(61),'',pg_temp.sid(11));
 insert into app.client_linkedin_invitations(id,company_id,role_id,expected_profile_url,sender_title,proxy_country_code,token_hash,created_by_member_id,status,generation,sender_account_id,correlation_id) values(pg_temp.sid(121),pg_temp.sid(21),pg_temp.sid(31),'https://www.linkedin.com/in/${prefix}-incident/','','US',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('incident-${prefix}','UTF8')),'hex'),pg_temp.sid(11),'verifying',0,pg_temp.sid(61),pg_temp.sid(901));
 reset role;commit;`;
}

async function execute(connectionString: string): Promise<void> {
  const prefix = randomUUID().slice(0, 8);
  const workspace = String(Number.parseInt(prefix, 16) + 1000000000);
  const providerAccount = `${workspace}7`;
  const profileUrl = `https://www.linkedin.com/in/${prefix}-incident/`;
  const id = (n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const owner = client(connectionString, "linkedin-incident-owner"),
    observer = client(connectionString, "linkedin-incident-observer"),
    worker = client(localWorkerDatabaseUrl, "linkedin-incident-worker"),
    member = client(localWebDatabaseUrl, "linkedin-incident-member"),
    rival = client(localWebDatabaseUrl, "linkedin-incident-rival");
  const clients = [owner, observer, worker, member, rival];
  let generation = 0;

  const asMigrator = async (query: string, values: readonly unknown[] = []) => {
    await owner.query("begin;set local role provena_migrator");
    try {
      await owner.query(query, [...values]);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
  };
  const claimHealth = async () => {
    await asMigrator(
      "update app.linkedin_sender_accounts set next_health_check_at=pg_catalog.transaction_timestamp()-interval '1 minute' where id=$1",
      [id(61)],
    );
    const result = await worker.query<{ value: unknown }>(
      "select private.claim_linkedin_account_health($1::text,10) as value",
      [workspace],
    );
    const claims = result.rows[0]?.value;
    if (!Array.isArray(claims)) throw new Error(failureMessage);
    const claim = claims
      .map(record)
      .find((value) => value.senderAccountId === id(61));
    if (claim === undefined) throw new Error(failureMessage);
    return claim;
  };
  const settleHealth = async (
    claim: Record<string, unknown>,
    status: "connected" | "disconnected",
  ) => {
    const result = await worker.query<{ value: unknown }>(
      "select private.settle_linkedin_account_health($1::uuid,$2::uuid,$3::bigint,$4::text,$5::text) as value",
      [
        id(61),
        claim.claimToken,
        claim.generation,
        status,
        status === "connected" ? profileUrl : null,
      ],
    );
    return result.rows[0]?.value;
  };
  const healthRound = async (status: "connected" | "disconnected") =>
    assert.equal(await settleHealth(await claimHealth(), status), "settled");
  const openAttempt = async () => {
    generation += 1;
    const claimToken = randomUUID();
    const attemptId = randomUUID();
    await asMigrator(
      "update app.client_linkedin_invitations set generation=$2,status='verifying' where id=$1",
      [id(121), generation],
    );
    await asMigrator(
      "insert into app.client_linkedin_attempts(id,invitation_id,provider_connection_id,provider_workspace_id,generation,operation,claim_token,lease_expires_at,provider_account_id) values($1,$2,$3,$4,$5,'reconnect',$6,pg_catalog.transaction_timestamp()+interval '90 seconds',$7)",
      [
        attemptId,
        id(121),
        id(41),
        workspace,
        generation,
        claimToken,
        providerAccount,
      ],
    );
    return { attemptId, claimToken, generation };
  };
  const settleAttemptDisconnected = (
    target: Client,
    attempt: { attemptId: string; claimToken: string; generation: number },
  ) =>
    invoke(
      target,
      "select private.settle_client_linkedin_attempt($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value",
      [
        attempt.attemptId,
        attempt.claimToken,
        attempt.generation,
        JSON.stringify({
          status: "disconnected",
          providerAccountId: providerAccount,
        }),
      ],
    );
  const incidents = async () =>
    (
      await owner.query<{
        id: string;
        episode: string;
        opened_by: string;
        resolved: boolean;
        owner_member_id: string;
        owner_lock_version: string;
        task_id: string | null;
        task_status: string | null;
        task_assignee: string | null;
      }>(
        "select incident.id::text,incident.episode::text,incident.opened_by,incident.resolved_at is not null as resolved,incident.owner_member_id::text,incident.owner_lock_version::text,task.id::text as task_id,task.status as task_status,task.assigned_member_id::text as task_assignee from app.linkedin_sender_incidents incident left join app.operator_tasks task on task.linkedin_sender_incident_id=incident.id where incident.company_id=$1 order by incident.episode",
        [id(21)],
      )
    ).rows;
  const current = async () => {
    const open = (await incidents()).filter((row) => !row.resolved);
    assert.equal(open.length, 1);
    const value = open[0];
    if (value === undefined || value.task_id === null)
      throw new Error(failureMessage);
    return value;
  };
  const resetVerifiedAt = () =>
    asMigrator(
      "update app.linkedin_sender_accounts set verified_at=pg_catalog.transaction_timestamp()-interval '1 hour' where id=$1",
      [id(61)],
    );
  const changeTask =
    (target: Client, door: "dismiss" | "restore") => async (taskId: string) =>
      invoke(
        target,
        `select private.${door}_linkedin_sender_task($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid) as value`,
        [id(12), id(2), taskId, randomUUID(), randomUUID()],
      );

  try {
    await Promise.all(clients.map((c) => c.connect()));
    currentCheck = "fixture";
    await owner.query(
      createLinkedInSenderIncidentFixtureSql(
        prefix,
        workspace,
        providerAccount,
      ),
    );

    currentCheck = "health_vs_attempt_disconnect";
    const firstClaim = await claimHealth();
    const firstAttempt = await openAttempt();
    const [healthSettled, attemptSettled] = await serializedAfter(
      worker,
      observer,
      member,
      () => settleHealth(firstClaim, "disconnected"),
      () => settleAttemptDisconnected(member, firstAttempt),
    );
    assert.equal(healthSettled, "settled");
    assert.equal(attemptSettled.outcome, "settled");
    const opened = await incidents();
    assert.equal(opened.length, 1);
    assert.equal(opened[0]?.opened_by, "health");
    assert.equal(opened[0]?.task_status, "open");

    currentCheck = "dismiss_vs_recovery";
    const episodeOne = await current();
    const recoveryClaim = await claimHealth();
    const [dismissed, recovered] = await serializedAfter(
      member,
      observer,
      worker,
      () => changeTask(member, "dismiss")(episodeOne.task_id ?? ""),
      () => settleHealth(recoveryClaim, "connected"),
    );
    assert.equal(dismissed.outcome, "dismissed");
    assert.equal(recovered, "settled");
    const afterDismissRace = await incidents();
    assert.equal(afterDismissRace.length, 1);
    assert.equal(afterDismissRace[0]?.resolved, true);
    assert.equal(afterDismissRace[0]?.task_status, "completed");

    currentCheck = "restore_vs_recovery";
    await resetVerifiedAt();
    await healthRound("disconnected");
    const episodeTwo = await current();
    assert.equal(episodeTwo.episode, "2");
    assert.equal(
      (await changeTask(member, "dismiss")(episodeTwo.task_id ?? "")).outcome,
      "dismissed",
    );
    const restoreClaim = await claimHealth();
    const [restored, recoveredAgain] = await serializedAfter(
      member,
      observer,
      worker,
      () => changeTask(member, "restore")(episodeTwo.task_id ?? ""),
      () => settleHealth(restoreClaim, "connected"),
    );
    assert.equal(restored.outcome, "restored");
    assert.equal(recoveredAgain, "settled");
    const afterRestoreRace = (await incidents()).find(
      (row) => row.episode === "2",
    );
    assert.equal(afterRestoreRace?.resolved, true);
    assert.equal(afterRestoreRace?.task_status, "completed");

    currentCheck = "recovery_then_disconnect";
    await resetVerifiedAt();
    await healthRound("disconnected");
    assert.equal((await current()).episode, "3");
    const lastRecoveryClaim = await claimHealth();
    const lateAttempt = await openAttempt();
    const [lastRecovery, lateDisconnect] = await serializedAfter(
      worker,
      observer,
      member,
      () => settleHealth(lastRecoveryClaim, "connected"),
      () => settleAttemptDisconnected(member, lateAttempt),
    );
    assert.equal(lastRecovery, "settled");
    assert.equal(lateDisconnect.outcome, "settled");
    const episodeFour = await current();
    assert.equal(episodeFour.episode, "4");
    assert.equal(episodeFour.opened_by, "attempt");
    assert.equal(episodeFour.task_status, "open");
    assert.equal(
      (await incidents()).filter((row) => row.episode === "3")[0]?.resolved,
      true,
    );

    currentCheck = "competing_owner_changes";
    const ownerSql =
      "select private.change_linkedin_sender_incident_owner($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::uuid,$7::uuid) as value";
    const [reassigned, conflicted] = await serializedAfter(
      member,
      observer,
      rival,
      () =>
        invoke(member, ownerSql, [
          id(11),
          id(1),
          episodeFour.id,
          id(12),
          0,
          randomUUID(),
          randomUUID(),
        ]),
      () =>
        invoke(rival, ownerSql, [
          id(12),
          id(2),
          episodeFour.id,
          id(11),
          0,
          randomUUID(),
          randomUUID(),
        ]),
    );
    assert.equal(reassigned.outcome, "reassigned");
    assert.deepEqual(conflicted, {
      outcome: "state_conflict",
      ownerMemberId: id(12),
      ownerLockVersion: 1,
    });
    const owned = await current();
    assert.equal(owned.owner_member_id, id(12));
    assert.equal(owned.owner_lock_version, "1");
    assert.equal(owned.task_assignee, id(12));
    const setupOwner = await owner.query<{ owner: string }>(
      "select owner_member_id::text as owner from app.linkedin_sender_accounts where id=$1",
      [id(61)],
    );
    assert.equal(setupOwner.rows[0]?.owner, id(11));
    console.log(`LinkedIn sender incidents: check=${currentCheck} passed.`);
    await revokeLinkedInLaneMembers(
      connectionString,
      `-${prefix}@example.test`,
    );
  } finally {
    await owner.query("rollback").catch(() => undefined);
    await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  }
}

export async function verifyLocalLinkedInSenderIncidentConcurrency(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new Error(failureMessage);
  try {
    await requireAvailableLocalPorts([3000, 3001, 3102, 3120, 8288]);
    const before = await verifyLocalSupabaseTopology(prepared.session.runtime);
    if (!("state" in before) || before.state !== "ready")
      throw new Error(failureMessage);
    await execute(resolveLocalDatabaseConnectionUrl());
    const after = await verifyLocalSupabaseTopology(prepared.session.runtime);
    if (!("state" in after) || after.state !== "ready")
      throw new Error(failureMessage);
  } finally {
    if (!prepared.session.dispose()) throw new Error(failureMessage);
  }
}

export function parseLinkedInSenderIncidentConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    new Set(arguments_).size === 2 &&
    arguments_.includes("--database-port=54322") &&
    arguments_.includes("--confirm-disposable-local")
  );
}

export async function runLocalLinkedInSenderIncidentConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseLinkedInSenderIncidentConcurrencyArguments(arguments_)) {
    console.error(
      "Usage: pnpm test:linkedin-sender-incident-concurrency-foundation --database-port=54322 --confirm-disposable-local",
    );
    return 2;
  }
  try {
    await verifyLocalLinkedInSenderIncidentConcurrency();
    console.log(
      "Local LinkedIn sender incident concurrency verification passed.",
    );
    return 0;
  } catch (error) {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string" &&
      /^[A-Z0-9_]{1,30}$/u.test(error.code)
        ? error.code
        : "refused";
    console.error(`${failureMessage} check=${currentCheck} code=${code}`);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalLinkedInSenderIncidentConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
