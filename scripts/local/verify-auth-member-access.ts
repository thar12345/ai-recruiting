import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWebDatabaseUrl } from "./environment.js";

const failureMessage = "Local Auth member access verification failed.";

interface BoundMemberRow {
  readonly auth_user_id: string;
  readonly member_id: string;
}

interface MemberStateRow {
  readonly auth_user_id: string | null;
  readonly email: string;
  readonly id: string;
  readonly lock_version: string;
  readonly status: "active" | "revoked";
}

interface RevokeMemberRow {
  readonly lock_version: string | null;
  readonly member_id: string | null;
  readonly outcome: "actor_forbidden" | "conflict" | "last_active" | "revoked";
}

interface AddMemberRow {
  readonly lock_version: string | null;
  readonly member_id: string | null;
  readonly outcome:
    | "actor_forbidden"
    | "already_active"
    | "created"
    | "invalid_email"
    | "reactivated";
}

function fail(): never {
  throw new Error(failureMessage);
}

function runtimeClient(applicationName: string): Client {
  return new Client({
    application_name: applicationName,
    connectionString: localWebDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
}

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready") fail();
}

async function createFixtures(
  owner: Client,
  authUserIds: readonly string[],
  members: readonly { readonly email: string; readonly id: string }[],
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query(
      `insert into auth.users (id)
       select auth_user.id
       from pg_catalog.unnest($1::uuid[]) as auth_user(id)`,
      [authUserIds],
    );
    await owner.query("set local role provena_migrator");
    for (const member of members) {
      await owner.query(
        `insert into app.members (id, email)
         values ($1::uuid, $2::extensions.citext)`,
        [member.id, member.email],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function requireNoActiveMembers(owner: Client): Promise<void> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count
       from app.members as member
       where member.status = 'active'::app.member_status`,
    );
    if (result.rows[0]?.row_count !== "0") fail();
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function requireFixtureIdsAbsent(
  owner: Client,
  authUserIds: readonly string[],
  memberIds: readonly string[],
): Promise<void> {
  await owner.query("begin transaction read only");
  try {
    const authUsers = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count
       from auth.users as auth_user
       where auth_user.id = any($1::uuid[])`,
      [authUserIds],
    );
    await owner.query("set local role provena_migrator");
    const members = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count
       from app.members as member
       where member.id = any($1::uuid[])`,
      [memberIds],
    );
    const auditEvents = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count
       from app.audit_events as audit_event
       where audit_event.member_id = any($1::uuid[])
         or (
           audit_event.resource_type = 'member'
           and audit_event.resource_id = any($1::uuid[])
         )`,
      [memberIds],
    );
    if (
      authUsers.rows.length !== 1 ||
      authUsers.rows[0]?.row_count !== "0" ||
      members.rows.length !== 1 ||
      members.rows[0]?.row_count !== "0" ||
      auditEvents.rows.length !== 1 ||
      auditEvents.rows[0]?.row_count !== "0"
    ) {
      fail();
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function removeFixtures(
  owner: Client,
  authUserIds: readonly string[],
  memberIds: readonly string[],
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.audit_events as audit_event
       where audit_event.member_id = any($1::uuid[])
         or (
           audit_event.resource_type = 'member'
           and audit_event.resource_id = any($1::uuid[])
         )`,
      [memberIds],
    );
    await owner.query("delete from app.members where id = any($1::uuid[])", [
      memberIds,
    ]);
    await owner.query("reset role");
    await owner.query("set local session_replication_role = origin");
    await owner.query("delete from auth.users where id = any($1::uuid[])", [
      authUserIds,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function bind(
  client: Client,
  authUserId: string,
  email: string,
): Promise<readonly BoundMemberRow[]> {
  const result = await client.query<BoundMemberRow>(
    `select
       member.member_id::text,
       member.auth_user_id::text
     from private.bind_authenticated_member(
       $1::uuid,
       $2::extensions.citext,
       null::text,
       null::text
     ) as member`,
    [authUserId, email],
  );
  return result.rows;
}

async function readFixtureState(
  owner: Client,
  memberIds: readonly string[],
): Promise<readonly MemberStateRow[]> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<MemberStateRow>(
      `select
         member.id::text,
         member.auth_user_id::text,
         member.email::text,
         member.lock_version::text,
         member.status::text
       from app.members as member
       where member.id = any($1::uuid[])
       order by member.id`,
      [memberIds],
    );
    await owner.query("commit");
    return result.rows;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function revokeMember(owner: Client, memberId: string): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query(
      `update app.members as member
       set
         status = 'revoked'::app.member_status,
         revoked_at = pg_catalog.transaction_timestamp(),
         lock_version = member.lock_version + 1,
         updated_at = pg_catalog.transaction_timestamp()
       where member.id = $1::uuid`,
      [memberId],
    );
    if (result.rowCount !== 1) fail();
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function revokeMemberCommand(
  client: Client,
  actorMemberId: string,
  actorAuthUserId: string,
  targetMemberId: string,
  expectedLockVersion: bigint,
): Promise<readonly RevokeMemberRow[]> {
  const result = await client.query<RevokeMemberRow>(
    `select
       command_result.outcome,
       command_result.member_id::text,
       command_result.lock_version::text
     from private.manage_member_revoke(
       $1::uuid,
       $2::uuid,
       $3::uuid,
       $4::bigint
     ) as command_result`,
    [
      actorMemberId,
      actorAuthUserId,
      targetMemberId,
      expectedLockVersion.toString(),
    ],
  );
  return result.rows;
}

async function addMemberCommand(
  client: Client,
  actorMemberId: string,
  actorAuthUserId: string,
  email: string,
): Promise<readonly AddMemberRow[]> {
  const result = await client.query<AddMemberRow>(
    `select
       command_result.outcome,
       command_result.member_id::text,
       command_result.lock_version::text
     from private.manage_member_add(
       $1::uuid,
       $2::uuid,
       $3::extensions.citext
     ) as command_result`,
    [actorMemberId, actorAuthUserId, email],
  );
  return result.rows;
}

async function requireBlockedBy(
  owner: Client,
  blockedProcessId: number,
  blockingProcessId: number,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await owner.query<{ readonly is_blocked: boolean }>(
      `select $1::integer = any(
         pg_catalog.pg_blocking_pids($2::integer)
       ) as is_blocked`,
      [blockingProcessId, blockedProcessId],
    );
    if (result.rows[0]?.is_blocked === true) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  fail();
}

async function readAllowlistRevokeAuditCount(
  owner: Client,
  memberIds: readonly string[],
): Promise<string> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count
       from app.audit_events as audit_event
       where audit_event.action = 'member.allowlist_revoked'
         and audit_event.resource_type = 'member'
         and audit_event.member_id = any($1::uuid[])
         and audit_event.resource_id = any($1::uuid[])`,
      [memberIds],
    );
    await owner.query("commit");
    return result.rows[0]?.row_count ?? "";
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function verifyLocalAuthMemberAccess(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) fail();

  const owner = new Client({
    application_name: "provena_auth_member_access_verify_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const firstRuntime = runtimeClient("provena_auth_member_access_verify_a");
  const secondRuntime = runtimeClient("provena_auth_member_access_verify_b");
  const authUserIds = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ] as const;
  const members = [
    {
      email: `same-member-${randomUUID()}@example.invalid`,
      id: randomUUID(),
    },
    {
      email: `same-user-a-${randomUUID()}@example.invalid`,
      id: randomUUID(),
    },
    {
      email: `same-user-b-${randomUUID()}@example.invalid`,
      id: randomUUID(),
    },
    {
      email: `revoke-race-a-${randomUUID()}@example.invalid`,
      id: randomUUID(),
    },
    {
      email: `revoke-race-b-${randomUUID()}@example.invalid`,
      id: randomUUID(),
    },
  ] as const;
  const memberIds = members.map(({ id }) => id);
  let ownerConnected = false;
  let firstRuntimeConnected = false;
  let secondRuntimeConnected = false;
  let firstRuntimeTransactionOpen = false;
  let secondRuntimeTransactionOpen = false;
  let pendingSecondRevoke: Promise<readonly RevokeMemberRow[]> | undefined;
  let fixtureIdsOwned = false;
  let failed = false;

  try {
    await requireReadyTopology(prepared.session.runtime);
    await owner.connect();
    ownerConnected = true;
    await firstRuntime.connect();
    firstRuntimeConnected = true;
    await secondRuntime.connect();
    secondRuntimeConnected = true;
    await requireNoActiveMembers(owner);
    await requireFixtureIdsAbsent(owner, authUserIds, memberIds);
    fixtureIdsOwned = true;
    await createFixtures(owner, authUserIds, members);

    const sameMemberResults = await Promise.all([
      bind(firstRuntime, authUserIds[0], members[0].email),
      bind(secondRuntime, authUserIds[1], members[0].email),
    ]);
    if (sameMemberResults.flat().length !== 1) fail();
    const sameMemberWinner = sameMemberResults.flat()[0];
    if (
      sameMemberWinner === undefined ||
      sameMemberWinner.member_id !== members[0].id ||
      !authUserIds
        .slice(0, 2)
        .some((authUserId) => authUserId === sameMemberWinner.auth_user_id)
    ) {
      fail();
    }

    const sameUserResults = await Promise.all([
      bind(firstRuntime, authUserIds[2], members[1].email),
      bind(secondRuntime, authUserIds[2], members[2].email),
    ]);
    const sameUserWinner = sameUserResults.flat()[0];
    if (
      sameUserResults.flat().length !== 1 ||
      sameUserWinner === undefined ||
      sameUserWinner.auth_user_id !== authUserIds[2] ||
      !members.slice(1, 3).some(({ id }) => id === sameUserWinner.member_id)
    ) {
      fail();
    }

    const state = await readFixtureState(owner, memberIds);
    if (
      state.length !== 5 ||
      state.filter(({ auth_user_id }) => auth_user_id !== null).length !== 2 ||
      state.filter(
        ({ auth_user_id }) => auth_user_id === sameMemberWinner.auth_user_id,
      ).length !== 1 ||
      state.filter(({ auth_user_id }) => auth_user_id === authUserIds[2])
        .length !== 1 ||
      state.some(
        ({ auth_user_id, lock_version, status }) =>
          status !== "active" ||
          (auth_user_id === null ? lock_version !== "0" : lock_version !== "1"),
      )
    ) {
      fail();
    }

    await revokeMember(owner, members[0].id);
    const revoked = await firstRuntime.query(
      `select member.member_id
       from private.find_active_member(
         $1::uuid,
         $2::extensions.citext
       ) as member`,
      [sameMemberWinner.auth_user_id, members[0].email],
    );
    if (revoked.rows.length !== 0) fail();

    await revokeMember(owner, members[1].id);
    await revokeMember(owner, members[2].id);

    const raceActorBindings = await Promise.all([
      bind(firstRuntime, authUserIds[3], members[3].email),
      bind(secondRuntime, authUserIds[4], members[4].email),
    ]);
    if (
      raceActorBindings[0].length !== 1 ||
      raceActorBindings[0][0]?.member_id !== members[3].id ||
      raceActorBindings[0][0]?.auth_user_id !== authUserIds[3] ||
      raceActorBindings[1].length !== 1 ||
      raceActorBindings[1][0]?.member_id !== members[4].id ||
      raceActorBindings[1][0]?.auth_user_id !== authUserIds[4]
    ) {
      fail();
    }

    const firstProcess = await firstRuntime.query<{
      readonly process_id: number;
    }>("select pg_catalog.pg_backend_pid() as process_id");
    const secondProcess = await secondRuntime.query<{
      readonly process_id: number;
    }>("select pg_catalog.pg_backend_pid() as process_id");
    const firstProcessId = firstProcess.rows[0]?.process_id;
    const secondProcessId = secondProcess.rows[0]?.process_id;
    if (firstProcessId === undefined || secondProcessId === undefined) fail();

    await firstRuntime.query("begin");
    firstRuntimeTransactionOpen = true;
    await secondRuntime.query("begin");
    secondRuntimeTransactionOpen = true;

    const firstRevoke = await revokeMemberCommand(
      firstRuntime,
      members[3].id,
      authUserIds[3],
      members[3].id,
      1n,
    );
    pendingSecondRevoke = revokeMemberCommand(
      secondRuntime,
      members[4].id,
      authUserIds[4],
      members[4].id,
      1n,
    );
    await requireBlockedBy(owner, secondProcessId, firstProcessId);

    await firstRuntime.query("commit");
    firstRuntimeTransactionOpen = false;
    const secondRevoke = await pendingSecondRevoke;
    pendingSecondRevoke = undefined;
    await secondRuntime.query("commit");
    secondRuntimeTransactionOpen = false;

    if (
      firstRevoke.length !== 1 ||
      firstRevoke[0]?.outcome !== "revoked" ||
      firstRevoke[0].member_id !== members[3].id ||
      firstRevoke[0].lock_version !== "2" ||
      secondRevoke.length !== 1 ||
      secondRevoke[0]?.outcome !== "last_active" ||
      secondRevoke[0].member_id !== null ||
      secondRevoke[0].lock_version !== null
    ) {
      fail();
    }

    const raceState = await readFixtureState(owner, [
      members[3].id,
      members[4].id,
    ]);
    if (
      raceState.length !== 2 ||
      raceState.filter(({ status }) => status === "active").length !== 1 ||
      raceState.filter(({ status }) => status === "revoked").length !== 1 ||
      (await readAllowlistRevokeAuditCount(owner, [
        members[3].id,
        members[4].id,
      ])) !== "1"
    ) {
      fail();
    }

    const reactivated = await addMemberCommand(
      secondRuntime,
      members[4].id,
      authUserIds[4],
      members[3].email,
    );
    const staleBindingRevoke = await revokeMemberCommand(
      firstRuntime,
      members[3].id,
      authUserIds[3],
      members[4].id,
      1n,
    );
    if (
      reactivated.length !== 1 ||
      reactivated[0]?.outcome !== "reactivated" ||
      reactivated[0].member_id !== members[3].id ||
      reactivated[0].lock_version !== "3" ||
      staleBindingRevoke.length !== 1 ||
      staleBindingRevoke[0]?.outcome !== "actor_forbidden" ||
      staleBindingRevoke[0].member_id !== null ||
      staleBindingRevoke[0].lock_version !== null
    ) {
      fail();
    }
    await requireReadyTopology(prepared.session.runtime);
  } catch {
    failed = true;
  } finally {
    if (firstRuntimeConnected && firstRuntimeTransactionOpen) {
      await firstRuntime.query("rollback").catch(() => (failed = true));
      firstRuntimeTransactionOpen = false;
    }
    if (pendingSecondRevoke !== undefined) {
      await pendingSecondRevoke.catch(() => undefined);
      pendingSecondRevoke = undefined;
    }
    if (secondRuntimeConnected && secondRuntimeTransactionOpen) {
      await secondRuntime.query("rollback").catch(() => (failed = true));
      secondRuntimeTransactionOpen = false;
    }
    if (ownerConnected && fixtureIdsOwned) {
      try {
        await removeFixtures(owner, authUserIds, memberIds);
        await requireFixtureIdsAbsent(owner, authUserIds, memberIds);
      } catch {
        failed = true;
      }
    }
    await Promise.all([
      ownerConnected ? owner.end().catch(() => (failed = true)) : undefined,
      firstRuntimeConnected
        ? firstRuntime.end().catch(() => (failed = true))
        : undefined,
      secondRuntimeConnected
        ? secondRuntime.end().catch(() => (failed = true))
        : undefined,
    ]);
    if (!prepared.session.dispose()) failed = true;
  }

  if (failed) fail();
}

export async function runLocalAuthMemberAccessCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm test:auth-foundation");
    return 2;
  }
  try {
    await verifyLocalAuthMemberAccess();
    console.log("Local Auth member access verification passed.");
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
  void runLocalAuthMemberAccessCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
