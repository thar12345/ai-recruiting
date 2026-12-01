import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseClientConnectConsentConcurrencyArguments(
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
const sources = ["slack", "gmail"];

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

type Outcome = Readonly<Record<string, unknown>> & { outcome: string };
type Role = "provena_web" | "provena_worker";
type Statement = Readonly<{ sql: string; args: readonly unknown[] }>;

function client(name: string) {
  return new Client({
    application_name: `provena_client_connect_consent_${name}`,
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
  throw new Error("Client connect consent contender did not block.");
}

async function backendPid(connection: Client): Promise<number> {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  return pid.rows[0].pid;
}

/**
 * The first session runs its door as the web runtime and holds the
 * transaction open. The second runs its door and is proven blocked before the
 * first commits. The second then sees what the first committed.
 */
async function race(
  owner: Client,
  first: Client,
  second: Client,
  winner: Statement,
  loser: Statement,
): Promise<Readonly<{ winner: Outcome; loser: Outcome }>> {
  const secondPid = await backendPid(second);
  await first.query("begin");
  await first.query("set local role provena_web");
  const won = await first.query<{ value: Outcome }>(winner.sql, [
    ...winner.args,
  ]);
  await second.query("begin");
  await second.query("set local role provena_web");
  const waiting = second
    .query<{ value: Outcome }>(loser.sql, [...loser.args])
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
  if ("error" in lost) throw new Error("Consent contender failed.");
  await second.query("commit");
  const winnerValue = won.rows[0]?.value;
  const loserValue = lost.result.rows[0]?.value;
  assert.ok(winnerValue && loserValue);
  return { winner: winnerValue, loser: loserValue };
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

type Fixture = Readonly<{
  clientId: string;
  companyId: string;
  memberId: string;
  authUserId: string;
}>;

async function createFixture(owner: Client): Promise<Fixture> {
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
    "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Consent Owner','active')",
    [member, auth, `consent-owner-${member}@example.test`],
  );
  await owner.query(
    "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,$2,$3,'UTC',$4::uuid)",
    [company, `Consent Race ${company}`, `consent-race-${company}`, member],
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
  return {
    clientId: registered.clientId as string,
    companyId: company,
    memberId: member,
    authUserId: auth,
  };
}

/** A sign-in handle from the real begin door, as the authorize route stores it. */
async function newHandle(owner: Client, fixture: Fixture): Promise<string> {
  const handle = `handle-${randomUUID()}`;
  const began = await asRole(owner, "provena_worker", {
    sql: beginSql,
    args: [
      fixture.clientId,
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
  return handle;
}

/** An invitation from the real create door, for the existing Company or a proposed name. */
async function newInvite(
  owner: Client,
  fixture: Fixture,
  proposed: string | null,
): Promise<string> {
  const token = `invite-${randomUUID()}`;
  const created = await asRole(owner, "provena_web", {
    sql: inviteSql,
    args: [
      fixture.memberId,
      fixture.authUserId,
      proposed === null ? fixture.companyId : null,
      proposed,
      proposed === null ? null : "denied",
      `consent-contact-${randomUUID()}@example.test`,
      null,
      sha256(token),
      randomUUID(),
      randomUUID(),
    ],
  });
  assert.equal(created.outcome, "accepted");
  return token;
}

function accepting(
  handle: string,
  invite: string,
  companyName: string | null,
): Statement {
  return {
    sql: acceptSql,
    args: [
      sha256(handle),
      sha256(invite),
      "Synthetic Contact",
      "Synthetic Title",
      companyName,
      null,
      sources,
      sha256(`code-${randomUUID()}`),
      randomUUID(),
    ],
  };
}

type ConsentState = Readonly<{
  connections: number;
  grants: number;
  sourceRows: number;
  inviteStatus: string;
  consumed: boolean;
}>;

const consentStateSql = `select
  (select count(*)::integer from app.client_connections where invitation_id = (select id from app.client_connect_invitations where token_hash = $2)) as connections,
  (select count(*)::integer from app.mcp_oauth_grants where authorization_request_id = (select id from app.mcp_oauth_authorization_requests where handle_hash = $1)) as grants,
  (select count(*)::integer from app.client_connection_source_grants where connection_id in (select id from app.client_connections where invitation_id = (select id from app.client_connect_invitations where token_hash = $2))) as "sourceRows",
  (select status from app.client_connect_invitations where token_hash = $2) as "inviteStatus",
  (select consumed_at is not null from app.mcp_oauth_authorization_requests where handle_hash = $1) as consumed`;

const reviewSql = `select
  review_reason as reason,
  review_company_id = (select id from app.companies where name = $2) as "matchedIsTheNewCompany"
from app.client_connect_invitations where token_hash = $1`;

async function main() {
  if (!parseClientConnectConsentConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    const fixture = await createFixture(owner);

    // Two allows of one handle: the second waits on the request, then finds it consumed.
    {
      const handle = await newHandle(owner, fixture);
      const invite = await newInvite(owner, fixture, null);
      const result = await race(
        owner,
        first,
        second,
        accepting(handle, invite, null),
        accepting(handle, invite, null),
      );
      assert.equal(result.winner.outcome, "connected");
      assert.equal(result.loser.outcome, "unavailable");
      const state = await snapshot<ConsentState>(owner, consentStateSql, [
        sha256(handle),
        sha256(invite),
      ]);
      assert.deepEqual(state, {
        connections: 1,
        grants: 1,
        sourceRows: 6,
        inviteStatus: "accepted",
        consumed: true,
      });
    }

    // Two handles for one invite: the second takes its own request, waits on the invite, then
    // finds it accepted with no token pair issued, so it resumes the one connection.
    {
      const winnerHandle = await newHandle(owner, fixture);
      const loserHandle = await newHandle(owner, fixture);
      const invite = await newInvite(owner, fixture, null);
      const result = await race(
        owner,
        first,
        second,
        accepting(winnerHandle, invite, null),
        accepting(loserHandle, invite, null),
      );
      assert.equal(result.winner.outcome, "connected");
      assert.equal(result.loser.outcome, "connected");
      for (const handle of [winnerHandle, loserHandle]) {
        const state = await snapshot<ConsentState>(owner, consentStateSql, [
          sha256(handle),
          sha256(invite),
        ]);
        assert.deepEqual(state, {
          connections: 1,
          grants: 1,
          sourceRows: 6,
          inviteStatus: "accepted",
          consumed: true,
        });
      }
      const audits = await snapshot<{ created: number; resumed: number }>(
        owner,
        `select
          (select count(*)::integer from app.audit_events where action = 'client_connect.connection_created' and resource_id = (select id from app.client_connections where invitation_id = (select id from app.client_connect_invitations where token_hash = $1))) as created,
          (select count(*)::integer from app.audit_events where action = 'client_connect.connection_resumed' and resource_id = (select id from app.client_connections where invitation_id = (select id from app.client_connect_invitations where token_hash = $1))) as resumed`,
        [sha256(invite)],
      );
      assert.deepEqual(audits, { created: 1, resumed: 1 });
    }

    // Two invites proposing the same new name: one creates the Company, the other stops for review.
    {
      const name = `Consent Race Works ${randomUUID()}`;
      const winnerHandle = await newHandle(owner, fixture);
      const loserHandle = await newHandle(owner, fixture);
      const winnerInvite = await newInvite(owner, fixture, name);
      const loserInvite = await newInvite(owner, fixture, name);
      const result = await race(
        owner,
        first,
        second,
        accepting(winnerHandle, winnerInvite, name),
        accepting(loserHandle, loserInvite, name),
      );
      assert.equal(result.winner.outcome, "connected");
      assert.equal(result.loser.outcome, "needs_review");
      const companies = await snapshot<{ companies: number }>(
        owner,
        "select count(*)::integer as companies from app.companies where name = $1",
        [name],
      );
      assert.equal(companies.companies, 1);
      const requests = await snapshot<{ requests: number }>(
        owner,
        "select count(*)::integer as requests from app.context_requests where company_id = (select id from app.companies where name = $1)",
        [name],
      );
      assert.equal(requests.requests, 1);
      const won = await snapshot<ConsentState>(owner, consentStateSql, [
        sha256(winnerHandle),
        sha256(winnerInvite),
      ]);
      assert.deepEqual(won, {
        connections: 1,
        grants: 1,
        sourceRows: 6,
        inviteStatus: "accepted",
        consumed: true,
      });
      const lost = await snapshot<ConsentState>(owner, consentStateSql, [
        sha256(loserHandle),
        sha256(loserInvite),
      ]);
      const review = await snapshot<{
        reason: string;
        matchedIsTheNewCompany: boolean;
      }>(owner, reviewSql, [sha256(loserInvite), name]);
      assert.equal(lost.connections, 0);
      assert.equal(lost.grants, 0);
      assert.equal(lost.inviteStatus, "needs_review");
      assert.equal(lost.consumed, true);
      assert.equal(review.reason, "company_name_collision");
      assert.equal(review.matchedIsTheNewCompany, true);
    }

    console.log("Client connect consent concurrency passed.");
  } finally {
    for (const connection of [first, second, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  main().catch(() => {
    console.error("Client connect consent concurrency failed.");
    process.exitCode = 1;
  });
