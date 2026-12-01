import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseMcpCallAdmissionConcurrencyArguments(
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
const admitSql =
  "select private.admit_client_connection_call($1::uuid,$2::uuid) as value";

type Outcome = Readonly<Record<string, unknown>> & { outcome: string };
type Role = "provena_web" | "provena_worker";
type Statement = Readonly<{ sql: string; args: readonly unknown[] }>;
type Connection = Readonly<{ connectionId: string; companyId: string }>;
type NewClient = (name: string) => Client;
type CreateConnection = (owner: Client) => Promise<Connection>;

function localClient(name: string): Client {
  return new Client({
    application_name: `provena_mcp_call_admission_${name}`,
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
  throw new Error("MCP call admission contender did not block.");
}

async function backendPid(connection: Client): Promise<number> {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  return pid.rows[0].pid;
}

async function asRole(connection: Client, role: Role, statement: Statement) {
  await connection.query("begin");
  try {
    await connection.query(`set local role ${role}`);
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
 * The first session admits as the worker runtime and holds its transaction
 * open. The second admits for the same connection and is proven blocked
 * before the first commits. The second then sees what the first committed.
 */
async function race(
  owner: Client,
  first: Client,
  second: Client,
  admission: Statement,
): Promise<Readonly<{ winner: Outcome; loser: Outcome }>> {
  const secondPid = await backendPid(second);
  await first.query("begin");
  await first.query("set local role provena_worker");
  const won = await first.query<{ value: Outcome }>(admission.sql, [
    ...admission.args,
  ]);
  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second
    .query<{ value: Outcome }>(admission.sql, [...admission.args])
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
  if ("error" in lost) throw new Error("Admission contender failed.");
  await second.query("commit");
  const winnerValue = won.rows[0]?.value;
  const loserValue = lost.result.rows[0]?.value;
  assert.ok(winnerValue && loserValue);
  return { winner: winnerValue, loser: loserValue };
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
 * A real connection, made through the production doors: a registered client,
 * a sign-in handle, an invitation from a Member and the client's consent.
 */
export async function createLocalConnection(
  owner: Client,
): Promise<Connection> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  await owner.query(
    "grant provena_web, provena_worker to postgres with inherit false, set true",
  );
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Admission Owner','active')",
    [member, auth, `admission-owner-${member}@example.test`],
  );
  await owner.query(
    "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,$2,$3,'UTC',$4::uuid)",
    [company, `Admission Race ${company}`, `admission-race-${company}`, member],
  );
  await owner.query("commit");
  const registered = await asRole(owner, "provena_worker", {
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

  const handle = `handle-${randomUUID()}`;
  const began = await asRole(owner, "provena_worker", {
    sql: beginSql,
    args: [
      registered.clientId,
      redirectUri,
      createHash("sha256")
        .update(`verifier-${randomUUID()}`)
        .digest("base64url"),
      resource,
      ["context:write"],
      "synthetic-state",
      sha256(handle),
    ],
  });
  assert.equal(began.outcome, "accepted");

  const inviteToken = `invite-${randomUUID()}`;
  const invited = await asRole(owner, "provena_web", {
    sql: inviteSql,
    args: [
      member,
      auth,
      company,
      null,
      null,
      `admission-contact-${randomUUID()}@example.test`,
      null,
      sha256(inviteToken),
      randomUUID(),
      randomUUID(),
    ],
  });
  assert.equal(invited.outcome, "accepted");

  const connected = await asRole(owner, "provena_web", {
    sql: acceptSql,
    args: [
      sha256(handle),
      sha256(inviteToken),
      "Synthetic Contact",
      "Synthetic Title",
      null,
      null,
      ["slack", "gmail"],
      sha256(`code-${randomUUID()}`),
      randomUUID(),
    ],
  });
  assert.equal(connected.outcome, "connected");
  const row = await snapshot<{ id: string }>(
    owner,
    "select id from app.client_connections where invitation_id = (select id from app.client_connect_invitations where token_hash = $1)",
    [sha256(inviteToken)],
  );
  return { connectionId: row.id, companyId: company };
}

type Counter = Readonly<{
  rows: number;
  minute: number | null;
  day: number | null;
}>;

const counterSql = `select
  (select count(*)::integer from app.client_connection_call_counters where connection_id = $1) as rows,
  (select minute_count from app.client_connection_call_counters where connection_id = $1) as minute,
  (select day_count from app.client_connection_call_counters where connection_id = $1) as day`;

/**
 * Case 1 puts a connection one call under its minute limit and races two
 * admissions. Case 2 races the first two admissions of a connection that has
 * no counter row yet.
 */
export async function verifyMcpCallAdmissionRaces(
  newClient: NewClient,
  createConnection: CreateConnection,
): Promise<void> {
  const owner = newClient("owner");
  const first = newClient("first");
  const second = newClient("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);

    // One call under the minute limit: exactly one of two contenders gets it.
    {
      const connection = await createConnection(owner);
      const statement: Statement = {
        sql: admitSql,
        args: [connection.connectionId, connection.companyId],
      };
      for (let call = 0; call < 29; call += 1) {
        const admitted = await asRole(owner, "provena_worker", statement);
        assert.equal(admitted.outcome, "admitted");
      }
      // Windows in the future cannot roll over while the race runs.
      await owner.query("begin");
      await owner.query("set local role provena_migrator");
      await owner.query(
        "update app.client_connection_call_counters set minute_started_at = pg_catalog.date_trunc('minute', pg_catalog.statement_timestamp()) + interval '1 hour', day_started_on = pg_catalog.timezone('UTC', pg_catalog.statement_timestamp())::date + 1 where connection_id = $1::uuid",
        [connection.connectionId],
      );
      await owner.query("commit");
      const before = await snapshot<Counter>(owner, counterSql, [
        connection.connectionId,
      ]);
      assert.deepEqual(before, { rows: 1, minute: 29, day: 29 });

      const result = await race(owner, first, second, statement);
      assert.equal(result.winner.outcome, "admitted");
      assert.equal(result.loser.outcome, "rate_limited");
      assert.equal(result.loser.window, "minute");
      assert.equal(typeof result.loser.retryAfterSeconds, "number");
      const after = await snapshot<Counter>(owner, counterSql, [
        connection.connectionId,
      ]);
      assert.deepEqual(after, { rows: 1, minute: 30, day: 30 });
    }

    // No counter row yet: both first calls are admitted and counted once each.
    {
      const connection = await createConnection(owner);
      const none = await snapshot<Counter>(owner, counterSql, [
        connection.connectionId,
      ]);
      assert.deepEqual(none, { rows: 0, minute: null, day: null });
      const result = await race(owner, first, second, {
        sql: admitSql,
        args: [connection.connectionId, connection.companyId],
      });
      assert.equal(result.winner.outcome, "admitted");
      assert.equal(result.loser.outcome, "admitted");
      const after = await snapshot<Counter>(owner, counterSql, [
        connection.connectionId,
      ]);
      assert.deepEqual(after, { rows: 1, minute: 2, day: 2 });
    }
  } finally {
    for (const connection of [first, second, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

async function main() {
  if (!parseMcpCallAdmissionConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  await verifyMcpCallAdmissionRaces(localClient, createLocalConnection);
  console.log("MCP call admission concurrency passed.");
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  main().catch(() => {
    console.error("MCP call admission concurrency failed.");
    process.exitCode = 1;
  });
