import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseClientConnectionControlConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

const resource = "https://mcp.example.test/mcp";
const redirectUri = "https://claude.ai/api/mcp/auth_callback";

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const registerSql =
  "select private.register_mcp_oauth_client($1::text,$2::text,$3::text,$4::jsonb,$5::text) as value";
const beginSql =
  "select private.begin_mcp_authorization($1::text,$2::text,$3::text,$4::text,$5::text[],$6::text,$7::text) as value";
const inviteSql =
  "select private.create_client_connect_invitation($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::text,$9::uuid,$10::uuid) as value";
const acceptSql =
  "select private.accept_client_connection($1::text,$2::text,$3::text,$4::text,$5::text,$6::text,$7::text[],$8::text,$9::uuid) as value";
const exchangeSql =
  "select private.exchange_mcp_authorization_code($1::text,$2::text,$3::text,$4::text,$5::text,$6::text,$7::text,$8::uuid) as value";
const refreshSql =
  "select private.refresh_mcp_token($1::text,$2::text,$3::text,$4::text[],$5::text,$6::text,$7::uuid) as value";
const disconnectSql =
  "select private.disconnect_client_connection($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::bigint,$7::uuid) as value";
const narrowSql =
  "select private.narrow_client_connection_sources($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text[],$6::bigint,$7::uuid) as value";

type Outcome = Readonly<Record<string, unknown>> & { outcome: string };
type Role = "provena_web" | "provena_worker";
type Statement = Readonly<{
  role: Role;
  sql: string;
  args: readonly unknown[];
}>;
type NewClient = (name: string) => Client;
type Fixture = Readonly<{
  memberId: string;
  authUserId: string;
  companyId: string;
  connectionId: string;
  clientId: string;
  challenge: string;
  accessHash: string;
  refreshHash: string;
}>;
type CreateFixture = (owner: Client) => Promise<Fixture>;

function localClient(name: string): Client {
  return new Client({
    application_name: `provena_client_connection_control_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
}

async function blocked(owner: Client, pid: number) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer))>0 as blocked",
      [pid],
    );
    if (state.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Connection control contender did not block.");
}

async function backendPid(connection: Client): Promise<number> {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  return pid.rows[0].pid;
}

async function asRole(connection: Client, statement: Statement) {
  await connection.query("begin");
  try {
    await connection.query(`set local role ${statement.role}`);
    const result = await connection.query<{ value: Outcome }>(statement.sql, [
      ...statement.args,
    ]);
    await connection.query("commit");
    const value = result.rows[0]?.value;
    assert.ok(value);
    return value;
  } catch (error) {
    await connection.query("rollback");
    throw error;
  }
}

/**
 * The first session runs its door and holds its transaction open. The second
 * runs its own door and is proven blocked, by `pg_blocking_pids`, before the
 * first commits. The second then sees what the first committed. A deadlock
 * (40P01) on either session fails the lane by name.
 */
async function race(
  owner: Client,
  first: Client,
  second: Client,
  firstStatement: Statement,
  secondStatement: Statement,
): Promise<Readonly<{ first: Outcome; second: Outcome }>> {
  const secondPid = await backendPid(second);
  await first.query("begin");
  await first.query(`set local role ${firstStatement.role}`);
  const won = await first.query<{ value: Outcome }>(firstStatement.sql, [
    ...firstStatement.args,
  ]);
  await second.query("begin");
  await second.query(`set local role ${secondStatement.role}`);
  const waiting = second
    .query<{ value: Outcome }>(secondStatement.sql, [...secondStatement.args])
    .then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting;
    throw error;
  }
  const lost = await waiting;
  if ("error" in lost) {
    const code = (lost.error as { code?: unknown }).code;
    assert.notEqual(code, "40P01", "Connection control contenders deadlocked.");
    throw new Error("Connection control contender failed.");
  }
  await second.query("commit");
  const firstValue = won.rows[0]?.value;
  const secondValue = lost.result.rows[0]?.value;
  assert.ok(firstValue && secondValue);
  return { first: firstValue, second: secondValue };
}

async function snapshot<T>(
  owner: Client,
  query: string,
  args: readonly unknown[],
): Promise<T> {
  await owner.query("begin isolation level repeatable read read only");
  await owner.query("set local role provena_migrator");
  try {
    const result = await owner.query(query, [...args]);
    assert.equal(result.rows.length, 1);
    return result.rows[0] as T;
  } finally {
    await owner.query("commit");
  }
}

/**
 * A real connection with a real token pair, made through the production
 * doors: a registered client, a sign-in handle, an invitation from a Member,
 * the client's consent for Slack and Gmail, and the code exchange.
 */
export async function createLocalControlFixture(
  owner: Client,
): Promise<Fixture> {
  const authUserId = randomUUID();
  const memberId = randomUUID();
  const companyId = randomUUID();
  await owner.query(
    "grant provena_web, provena_worker to postgres with inherit false, set true",
  );
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [
    authUserId,
  ]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Control Owner','active')",
    [memberId, authUserId, `control-owner-${memberId}@example.test`],
  );
  await owner.query(
    "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,$2,$3,'UTC',$4::uuid)",
    [
      companyId,
      `Control Race ${companyId}`,
      `control-race-${companyId}`,
      memberId,
    ],
  );
  await owner.query("commit");
  const registered = await asRole(owner, {
    role: "provena_worker",
    sql: registerSql,
    args: [
      "dynamic",
      null,
      "Synthetic assistant",
      JSON.stringify([redirectUri]),
      sha256(`client-${randomUUID()}`),
    ],
  });
  assert.equal(registered.outcome, "registered");
  assert.equal(typeof registered.clientId, "string");
  const clientId = registered.clientId as string;

  const handle = `handle-${randomUUID()}`;
  const verifier = `verifier-${randomUUID()}`;
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const began = await asRole(owner, {
    role: "provena_worker",
    sql: beginSql,
    args: [
      clientId,
      redirectUri,
      challenge,
      resource,
      ["context:write", "offline_access"],
      "synthetic-state",
      sha256(handle),
    ],
  });
  assert.equal(began.outcome, "accepted");

  const inviteToken = `invite-${randomUUID()}`;
  const invited = await asRole(owner, {
    role: "provena_web",
    sql: inviteSql,
    args: [
      memberId,
      authUserId,
      companyId,
      null,
      null,
      `control-contact-${randomUUID()}@example.test`,
      null,
      sha256(inviteToken),
      randomUUID(),
      randomUUID(),
    ],
  });
  assert.equal(invited.outcome, "accepted");

  const code = `code-${randomUUID()}`;
  const connected = await asRole(owner, {
    role: "provena_web",
    sql: acceptSql,
    args: [
      sha256(handle),
      sha256(inviteToken),
      "Synthetic Contact",
      "Synthetic Title",
      null,
      null,
      ["slack", "gmail"],
      sha256(code),
      randomUUID(),
    ],
  });
  assert.equal(connected.outcome, "connected");

  const accessHash = sha256(`access-${randomUUID()}`);
  const refreshHash = sha256(`refresh-${randomUUID()}`);
  const exchanged = await asRole(owner, {
    role: "provena_worker",
    sql: exchangeSql,
    args: [
      sha256(code),
      clientId,
      redirectUri,
      challenge,
      resource,
      accessHash,
      refreshHash,
      randomUUID(),
    ],
  });
  assert.equal(exchanged.outcome, "issued");

  const row = await snapshot<{ id: string }>(
    owner,
    "select id from app.client_connections where invitation_id = (select id from app.client_connect_invitations where token_hash = $1)",
    [sha256(inviteToken)],
  );
  return {
    memberId,
    authUserId,
    companyId,
    connectionId: row.id,
    clientId,
    challenge,
    accessHash,
    refreshHash,
  };
}

type State = Readonly<{
  status: string;
  end_reason: string | null;
  ended_by_member_id: string | null;
  disconnect_reason: string | null;
  lock_version: string;
  granted: string[];
  grant_revoked: boolean;
  member_audits: number;
  narrow_audits: number;
  revoke_audits: number;
}>;

const stateSql = `select c.status, c.end_reason, c.ended_by_member_id, c.disconnect_reason,
  c.lock_version::text as lock_version,
  (select coalesce(array_agg(g.source_group order by g.source_group collate "C"), '{}')
    from app.client_connection_source_grants g where g.connection_id = c.id and g.granted) as granted,
  (select bool_and(o.revoked_at is not null) from app.mcp_oauth_grants o where o.connection_id = c.id) as grant_revoked,
  (select count(*)::integer from app.audit_events where action = 'client_connection.disconnected' and resource_id = c.id) as member_audits,
  (select count(*)::integer from app.audit_events where action = 'client_connection.sources_narrowed' and resource_id = c.id) as narrow_audits,
  (select count(*)::integer from app.audit_events where action = 'mcp_oauth.grant_revoked'
    and resource_id in (select o.id from app.mcp_oauth_grants o where o.connection_id = c.id)) as revoke_audits
  from app.client_connections c where c.id = $1`;

function disconnect(
  fixture: Fixture,
  reason: string,
  expectedLockVersion: number,
): Statement {
  return {
    role: "provena_web",
    sql: disconnectSql,
    args: [
      fixture.memberId,
      fixture.authUserId,
      fixture.companyId,
      fixture.connectionId,
      reason,
      expectedLockVersion,
      randomUUID(),
    ],
  };
}

function narrow(
  fixture: Fixture,
  keep: readonly string[],
  expectedLockVersion: number,
): Statement {
  return {
    role: "provena_web",
    sql: narrowSql,
    args: [
      fixture.memberId,
      fixture.authUserId,
      fixture.companyId,
      fixture.connectionId,
      [...keep],
      expectedLockVersion,
      randomUUID(),
    ],
  };
}

function refresh(
  fixture: Fixture,
  presentedRefreshHash: string,
  nextRefreshHash: string,
): Statement {
  return {
    role: "provena_worker",
    sql: refreshSql,
    args: [
      presentedRefreshHash,
      fixture.clientId,
      resource,
      null,
      sha256(`access-${randomUUID()}`),
      nextRefreshHash,
      randomUUID(),
    ],
  };
}

async function stateOf(owner: Client, fixture: Fixture): Promise<State> {
  return snapshot<State>(owner, stateSql, [fixture.connectionId]);
}

/**
 * Five races. Every one proves the second session is blocked on the first
 * and that no deadlock occurs, then checks what was committed.
 */
export async function verifyClientConnectionControlRaces(
  newClient: NewClient,
  createFixture: CreateFixture,
): Promise<void> {
  const owner = newClient("owner");
  const first = newClient("first");
  const second = newClient("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);

    // 1. Two disconnects with the same version: one wins, one finds it ended.
    {
      const fixture = await createFixture(owner);
      const result = await race(
        owner,
        first,
        second,
        disconnect(fixture, "person_left", 0),
        disconnect(fixture, "other", 0),
      );
      assert.equal(result.first.outcome, "disconnected");
      assert.equal(result.second.outcome, "already_inactive");
      assert.equal(result.second.endReason, "member_disconnect");
      const state = await stateOf(owner, fixture);
      assert.equal(state.status, "inactive");
      assert.equal(state.end_reason, "member_disconnect");
      assert.equal(state.ended_by_member_id, fixture.memberId);
      assert.equal(state.disconnect_reason, "person_left");
      assert.equal(state.lock_version, "1");
      assert.equal(state.grant_revoked, true);
      assert.equal(state.member_audits, 1);
      assert.equal(state.revoke_audits, 1);
    }

    // 2. Narrow first, then disconnect with the same version: the disconnect
    // waits for the narrowing and finds the version moved.
    {
      const fixture = await createFixture(owner);
      const result = await race(
        owner,
        first,
        second,
        narrow(fixture, ["slack"], 0),
        disconnect(fixture, "person_left", 0),
      );
      assert.equal(result.first.outcome, "narrowed");
      assert.equal(result.second.outcome, "stale");
      assert.equal(result.second.lockVersion, 1);
      const state = await stateOf(owner, fixture);
      assert.equal(state.status, "active");
      assert.equal(state.lock_version, "1");
      assert.deepEqual(state.granted, ["slack"]);
      assert.equal(state.grant_revoked, false);
      assert.equal(state.member_audits, 0);
      assert.equal(state.narrow_audits, 1);
    }

    // 3. Disconnect first, then narrow with the same version: the narrowing
    // waits and finds the connection ended.
    {
      const fixture = await createFixture(owner);
      const result = await race(
        owner,
        first,
        second,
        disconnect(fixture, "wrong_person", 0),
        narrow(fixture, ["slack"], 0),
      );
      assert.equal(result.first.outcome, "disconnected");
      assert.equal(result.second.outcome, "inactive");
      const state = await stateOf(owner, fixture);
      assert.equal(state.status, "inactive");
      assert.equal(state.lock_version, "1");
      assert.deepEqual(state.granted, ["gmail", "slack"]);
      assert.equal(state.narrow_audits, 0);
      assert.equal(state.member_audits, 1);
    }

    // 4. Two narrowings with the same version: one wins, the other is stale.
    {
      const fixture = await createFixture(owner);
      const result = await race(
        owner,
        first,
        second,
        narrow(fixture, ["slack"], 0),
        narrow(fixture, ["gmail"], 0),
      );
      assert.equal(result.first.outcome, "narrowed");
      assert.equal(result.second.outcome, "stale");
      assert.equal(result.second.lockVersion, 1);
      const state = await stateOf(owner, fixture);
      assert.equal(state.lock_version, "1");
      assert.deepEqual(state.granted, ["slack"]);
      assert.equal(state.narrow_audits, 1);
    }

    // 5. A worker holds the grant lock through a refresh token reuse while a
    // Member disconnects. Both take the grant first and the connection second,
    // so the disconnect waits instead of deadlocking, and finds the connection
    // already ended by the reuse.
    {
      const fixture = await createFixture(owner);
      const rotated = sha256(`refresh-${randomUUID()}`);
      const refreshed = await asRole(
        owner,
        refresh(fixture, fixture.refreshHash, rotated),
      );
      assert.equal(refreshed.outcome, "issued");
      const result = await race(
        owner,
        first,
        second,
        refresh(
          fixture,
          fixture.refreshHash,
          sha256(`refresh-${randomUUID()}`),
        ),
        disconnect(fixture, "security_concern", 0),
      );
      assert.equal(result.first.outcome, "invalid_grant");
      assert.equal(result.second.outcome, "already_inactive");
      assert.equal(result.second.endReason, "refresh_token_reuse");
      const state = await stateOf(owner, fixture);
      assert.equal(state.status, "inactive");
      assert.equal(state.end_reason, "refresh_token_reuse");
      assert.equal(state.ended_by_member_id, null);
      assert.equal(state.disconnect_reason, null);
      assert.equal(state.lock_version, "1");
      assert.equal(state.grant_revoked, true);
      assert.equal(state.member_audits, 0);
      assert.equal(state.revoke_audits, 1);
    }
  } finally {
    for (const connection of [first, second, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

async function main() {
  if (!parseClientConnectionControlConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  await verifyClientConnectionControlRaces(
    localClient,
    createLocalControlFixture,
  );
  console.log("Client connection control concurrency passed.");
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  main().catch(() => {
    console.error("Client connection control concurrency failed.");
    process.exitCode = 1;
  });
