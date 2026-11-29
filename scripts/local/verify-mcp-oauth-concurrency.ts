import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseMcpOAuthConcurrencyArguments(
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
const challengeOf = (verifier: string) =>
  createHash("sha256").update(verifier).digest("base64url");

const registerSql =
  "select private.register_mcp_oauth_client($1::text,$2::text,$3::text,$4::jsonb,$5::text) as value";
const beginSql =
  "select private.begin_mcp_authorization($1::text,$2::text,$3::text,$4::text,$5::text[],$6::text,$7::text) as value";
const issueSql =
  "select private.issue_mcp_authorization_code($1::text,$2::uuid,$3::uuid,$4::text) as value";
const exchangeSql =
  "select private.exchange_mcp_authorization_code($1::text,$2::text,$3::text,$4::text,$5::text,$6::text,$7::text,$8::uuid) as value";
const refreshSql =
  "select private.refresh_mcp_token($1::text,$2::text,$3::text,$4::text[],$5::text,$6::text,$7::uuid) as value";
const revokeSql =
  "select private.revoke_mcp_grant($1::text,$2::text,$3::uuid) as value";
const authenticateSql =
  "select private.authenticate_mcp_token($1::text,$2::text) as value";

type Outcome = Readonly<Record<string, unknown>> & { outcome: string };

function client(name: string) {
  return new Client({
    application_name: `provena_mcp_oauth_${name}`,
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
  throw new Error("MCP OAuth contender did not block.");
}

async function backendPid(connection: Client): Promise<number> {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  return pid.rows[0].pid;
}

type Statement = Readonly<{ sql: string; args: readonly unknown[] }>;

/**
 * The first session runs its door and holds the transaction open. The second
 * runs its door against the same row, and is proven blocked before the first
 * commits. The second then sees what the first committed.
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
  await first.query("set local role provena_worker");
  const won = await first.query<{ value: Outcome }>(winner.sql, [
    ...winner.args,
  ]);
  await second.query("begin");
  await second.query("set local role provena_worker");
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
  if ("error" in lost) throw new Error("MCP OAuth contender failed.");
  await second.query("commit");
  const winnerValue = won.rows[0]?.value;
  const loserValue = lost.result.rows[0]?.value;
  assert.ok(winnerValue && loserValue);
  return { winner: winnerValue, loser: loserValue };
}

async function asWorker(connection: Client, statement: Statement) {
  await connection.query("begin");
  try {
    await connection.query("set local role provena_worker");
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
  connectionId: string;
}>;
type Company = Omit<Fixture, "connectionId">;

async function createCompany(owner: Client): Promise<Company> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  await owner.query(
    "grant provena_worker to postgres with inherit false, set true",
  );
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic MCP Owner','active')",
    [member, auth, `mcp-oauth-${member}@example.test`],
  );
  await owner.query(
    "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,$2,$3,'UTC',$4::uuid)",
    [company, `MCP OAuth ${company}`, `mcp-oauth-${company}`, member],
  );
  await owner.query("commit");
  const registered = await asWorker(owner, {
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
  };
}

/**
 * A grant names a real connection of its own Company, so each race gets an
 * accepted invitation and a connection of its own, as the consent step leaves
 * them. Revoking a grant that issued tokens ends its connection, so a race
 * that shared one would leave the next race on an ended connection and make
 * its authentication checks pass for the wrong reason.
 */
async function createConnection(
  owner: Client,
  company: Company,
): Promise<Fixture> {
  const connectionId = randomUUID();
  const contactEmail = `mcp-oauth-contact-${connectionId}@example.test`;
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.client_connect_invitations(id,company_id,contact_email,token_hash,status,opened_at,accepted_at,created_by_member_id,correlation_id) values($1::uuid,$2::uuid,$3,$4,'accepted',now(),now(),$5::uuid,$6::uuid)",
      [
        connectionId,
        company.companyId,
        contactEmail,
        sha256(connectionId),
        company.memberId,
        randomUUID(),
      ],
    );
    await owner.query(
      "insert into app.client_connections(id,company_id,invitation_id,oauth_client_id,contact_email,contact_name,contact_title,assistant,company_domain_mismatch,correlation_id) select $1::uuid,$2::uuid,$1::uuid,client.id,$3,'Synthetic Contact','Synthetic Title','other',false,$4::uuid from app.mcp_oauth_clients as client where client.client_id=$5",
      [
        connectionId,
        company.companyId,
        contactEmail,
        randomUUID(),
        company.clientId,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return { ...company, connectionId };
}

type Secrets = Readonly<{
  code: string;
  verifier: string;
  access: string;
  refresh: string;
}>;

/** A grant issued through the real begin door and the consent helper, never a direct insert. */
async function issueGrant(
  owner: Client,
  fixture: Fixture,
): Promise<Readonly<{ grantId: string; secrets: Secrets }>> {
  const secrets: Secrets = {
    code: `code-${randomUUID()}`,
    verifier: `verifier-${randomUUID()}`,
    access: `access-${randomUUID()}`,
    refresh: `refresh-${randomUUID()}`,
  };
  const handle = `handle-${randomUUID()}`;
  const began = await asWorker(owner, {
    sql: beginSql,
    args: [
      fixture.clientId,
      redirectUri,
      challengeOf(secrets.verifier),
      resource,
      ["context:write", "offline_access"],
      "synthetic-state",
      sha256(handle),
    ],
  });
  assert.equal(began.outcome, "accepted");
  // The helper has no runtime grant: only its owner can call it, as the consent step will.
  await owner.query("begin");
  let value: Outcome | undefined;
  try {
    await owner.query("set local role provena_migrator");
    const issued = await owner.query<{ value: Outcome }>(issueSql, [
      sha256(handle),
      fixture.companyId,
      fixture.connectionId,
      sha256(secrets.code),
    ]);
    value = issued.rows[0]?.value;
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  assert.equal(value?.outcome, "issued");
  return { grantId: value.grantId as string, secrets };
}

function exchange(
  fixture: Fixture,
  secrets: Secrets,
  access: string,
  refresh: string,
): Statement {
  return {
    sql: exchangeSql,
    args: [
      sha256(secrets.code),
      fixture.clientId,
      redirectUri,
      challengeOf(secrets.verifier),
      resource,
      sha256(access),
      sha256(refresh),
      randomUUID(),
    ],
  };
}

function refreshing(
  fixture: Fixture,
  presented: string,
  access: string,
  refresh: string,
): Statement {
  return {
    sql: refreshSql,
    args: [
      sha256(presented),
      fixture.clientId,
      resource,
      null,
      sha256(access),
      sha256(refresh),
      randomUUID(),
    ],
  };
}

async function authenticates(owner: Client, access: string): Promise<boolean> {
  const value = await asWorker(owner, {
    sql: authenticateSql,
    args: [sha256(access), resource],
  });
  return value.outcome === "authenticated";
}

type GrantState = Readonly<{
  tokens: number;
  reason: string | null;
  audits: number;
}>;
type ConnectionState = Readonly<{
  status: string;
  end_reason: string | null;
  lock_version: string;
}>;

const connectionStateSql = `select status, end_reason, lock_version::text as lock_version
  from app.client_connections where id = $1::uuid`;

const grantStateSql = `select
  (select count(*)::integer from app.mcp_oauth_tokens where grant_id = $1::uuid) as tokens,
  (select revoke_reason from app.mcp_oauth_grants where id = $1::uuid) as reason,
  (select count(*)::integer from app.audit_events where action = 'mcp_oauth.grant_revoked' and resource_id = $1::uuid) as audits`;

async function main() {
  if (!parseMcpOAuthConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    const company = await createCompany(owner);

    // Two exchanges of one code: exactly one issues tokens, the replay revokes the grant.
    {
      const fixture = await createConnection(owner, company);
      const { grantId, secrets } = await issueGrant(owner, fixture);
      const result = await race(
        owner,
        first,
        second,
        exchange(
          fixture,
          secrets,
          `${secrets.access}-first`,
          `${secrets.refresh}-first`,
        ),
        exchange(
          fixture,
          secrets,
          `${secrets.access}-second`,
          `${secrets.refresh}-second`,
        ),
      );
      assert.equal(result.winner.outcome, "issued");
      assert.equal(result.loser.outcome, "invalid_grant");
      const state = await snapshot<GrantState>(owner, grantStateSql, [grantId]);
      assert.deepEqual(state, {
        tokens: 1,
        reason: "authorization_code_reuse",
        audits: 1,
      });
      assert.equal(
        await authenticates(owner, `${secrets.access}-first`),
        false,
        "the winner's access token must die with the revoked grant",
      );
      // The winner issued tokens, so the replay ends the connection too.
      assert.deepEqual(
        await snapshot<ConnectionState>(owner, connectionStateSql, [
          fixture.connectionId,
        ]),
        {
          status: "inactive",
          end_reason: "authorization_code_reuse",
          lock_version: "1",
        },
      );
    }

    // Two refreshes of one refresh token: one rotates, the replay revokes the grant.
    {
      const fixture = await createConnection(owner, company);
      const { grantId, secrets } = await issueGrant(owner, fixture);
      const exchanged = await asWorker(
        owner,
        exchange(fixture, secrets, secrets.access, secrets.refresh),
      );
      assert.equal(exchanged.outcome, "issued");
      // Live before the race, so a refused token afterwards is the revocation's doing.
      assert.equal(await authenticates(owner, secrets.access), true);
      assert.deepEqual(
        await snapshot<ConnectionState>(owner, connectionStateSql, [
          fixture.connectionId,
        ]),
        { status: "active", end_reason: null, lock_version: "0" },
      );
      const result = await race(
        owner,
        first,
        second,
        refreshing(
          fixture,
          secrets.refresh,
          `${secrets.access}-a`,
          `${secrets.refresh}-a`,
        ),
        refreshing(
          fixture,
          secrets.refresh,
          `${secrets.access}-b`,
          `${secrets.refresh}-b`,
        ),
      );
      assert.equal(result.winner.outcome, "issued");
      assert.equal(result.loser.outcome, "invalid_grant");
      const state = await snapshot<GrantState>(owner, grantStateSql, [grantId]);
      assert.deepEqual(state, {
        tokens: 2,
        reason: "refresh_token_reuse",
        audits: 1,
      });
      assert.equal(await authenticates(owner, secrets.access), false);
      assert.equal(await authenticates(owner, `${secrets.access}-a`), false);
      assert.deepEqual(
        await snapshot<ConnectionState>(owner, connectionStateSql, [
          fixture.connectionId,
        ]),
        {
          status: "inactive",
          end_reason: "refresh_token_reuse",
          lock_version: "1",
        },
      );
    }

    // A revocation holds the grant lock first, so a concurrent refresh waits and then fails.
    {
      const fixture = await createConnection(owner, company);
      const { grantId, secrets } = await issueGrant(owner, fixture);
      assert.equal(
        (
          await asWorker(
            owner,
            exchange(fixture, secrets, secrets.access, secrets.refresh),
          )
        ).outcome,
        "issued",
      );
      assert.equal(await authenticates(owner, secrets.access), true);
      assert.deepEqual(
        await snapshot<ConnectionState>(owner, connectionStateSql, [
          fixture.connectionId,
        ]),
        { status: "active", end_reason: null, lock_version: "0" },
      );
      const result = await race(
        owner,
        first,
        second,
        {
          sql: revokeSql,
          args: [sha256(secrets.refresh), fixture.clientId, randomUUID()],
        },
        refreshing(
          fixture,
          secrets.refresh,
          `${secrets.access}-r`,
          `${secrets.refresh}-r`,
        ),
      );
      assert.equal(result.winner.outcome, "revoked");
      assert.equal(result.loser.outcome, "invalid_grant");
      const state = await snapshot<GrantState>(owner, grantStateSql, [grantId]);
      assert.deepEqual(state, {
        tokens: 1,
        reason: "client_revocation",
        audits: 1,
      });
      assert.equal(await authenticates(owner, secrets.access), false);
      assert.deepEqual(
        await snapshot<ConnectionState>(owner, connectionStateSql, [
          fixture.connectionId,
        ]),
        {
          status: "inactive",
          end_reason: "client_revocation",
          lock_version: "1",
        },
      );
    }

    // Two identical dynamic registrations share one client, whichever commits first.
    {
      const checksum = sha256(`dedupe-${randomUUID()}`);
      const args = [
        "dynamic",
        null,
        null,
        JSON.stringify([redirectUri]),
        checksum,
      ];
      const result = await race(
        owner,
        first,
        second,
        { sql: registerSql, args },
        { sql: registerSql, args },
      );
      assert.equal(result.winner.outcome, "registered");
      assert.equal(result.loser.outcome, "registered");
      assert.equal(result.loser.clientId, result.winner.clientId);
      const count = await snapshot<{ clients: number }>(
        owner,
        "select count(*)::integer as clients from app.mcp_oauth_clients where metadata_checksum = $1",
        [checksum],
      );
      assert.equal(count.clients, 1);
    }

    console.log("MCP OAuth concurrency passed.");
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
    console.error("MCP OAuth concurrency failed.");
    process.exitCode = 1;
  });
