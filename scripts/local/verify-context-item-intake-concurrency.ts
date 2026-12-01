import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseContextItemIntakeConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const acceptSql =
  "select private.accept_context_item_part($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::text,$9::text,$10::date,$11::text,$12::integer,$13::integer,$14::text,$15::text,$16::uuid) as value";

const addMemberItemSql =
  "select private.add_member_context_item($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::text,$9::uuid,$10::uuid) as value";

type Outcome = Readonly<Record<string, unknown>> & { outcome: string };
type Statement = Readonly<{
  sql: string;
  role: "provena_web" | "provena_worker";
  args: readonly unknown[];
}>;
type NewClient = (name: string) => Client;
type Company = Readonly<{
  companyId: string;
  connectionIds: readonly string[];
  memberId: string;
  authUserId: string;
}>;
type CreateCompany = (owner: Client, connections: number) => Promise<Company>;

function localClient(name: string): Client {
  return new Client({
    application_name: `provena_context_item_intake_${name}`,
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
  throw new Error("Context item intake contender did not block.");
}

async function backendPid(connection: Client): Promise<number> {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  return pid.rows[0].pid;
}

function submission(
  connectionId: string,
  companyId: string,
  options: Readonly<{
    content: string;
    idempotencyKey: string;
    itemKey?: string;
    partIndex?: number;
    partCount?: number;
  }>,
): Statement {
  return {
    sql: acceptSql,
    role: "provena_worker",
    args: [
      connectionId,
      companyId,
      null,
      null,
      "document",
      "slack",
      "Slack · Synthetic",
      "Synthetic item",
      null,
      null,
      options.itemKey ?? null,
      options.partIndex ?? 1,
      options.partCount ?? 1,
      options.content,
      options.idempotencyKey,
      randomUUID(),
    ],
  };
}

/** A Member's add of pasted text to the whole Company, through the web door. */
function memberAdd(
  company: Company,
  options: Readonly<{ content: string; idempotencyKey: string }>,
): Statement {
  return {
    sql: addMemberItemSql,
    role: "provena_web",
    args: [
      company.memberId,
      company.authUserId,
      company.companyId,
      null,
      "document",
      "member_paste",
      "Synthetic item",
      options.content,
      options.idempotencyKey,
      randomUUID(),
    ],
  };
}

async function asRuntime(connection: Client, statement: Statement) {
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
 * The first session runs its door as its runtime and holds its
 * transaction open. The second runs its own call and is proven blocked before
 * the first commits, then sees what the first committed. Neither may fail, so
 * a deadlock (40P01) fails the lane.
 */
async function race(
  owner: Client,
  first: Client,
  second: Client,
  firstCall: Statement,
  secondCall: Statement,
): Promise<Readonly<{ winner: Outcome; loser: Outcome }>> {
  const secondPid = await backendPid(second);
  await first.query("begin");
  await first.query(`set local role ${firstCall.role}`);
  const won = await first.query<{ value: Outcome }>(firstCall.sql, [
    ...firstCall.args,
  ]);
  await second.query("begin");
  await second.query(`set local role ${secondCall.role}`);
  const waiting = second
    .query<{ value: Outcome }>(secondCall.sql, [...secondCall.args])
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
    await second.query("rollback").catch(() => undefined);
    throw error;
  }
  const lost = await waiting;
  if ("error" in lost) {
    await second.query("rollback").catch(() => undefined);
    throw new Error("Context item intake contender failed.");
  }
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
 * One Company with the requested number of active connections that allow the
 * Slack source group, written as the owner role: the lane proves the door's
 * locks, not the consent flow that the consent lane already races.
 */
export async function createLocalContextCompany(
  owner: Client,
  connections: number,
): Promise<Company> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  const oauthClient = randomUUID();
  const connectionIds = Array.from({ length: connections }, () => randomUUID());
  await owner.query(
    "grant provena_web, provena_worker to postgres with inherit false, set true",
  );
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Intake Owner','active')",
      [member, auth, `intake-owner-${member}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,$2,$3,'UTC',$4::uuid)",
      [company, `Intake Race ${company}`, `intake-race-${company}`, member],
    );
    await owner.query(
      "insert into app.mcp_oauth_clients(id,client_id,kind,client_name,redirect_uris_json,metadata_checksum,metadata_fetched_at) values($1::uuid,$2,'cimd','Synthetic assistant','[\"https://claude.ai/api/mcp/auth_callback\"]'::jsonb,$3,pg_catalog.now())",
      [
        oauthClient,
        `https://intake-${oauthClient}.example.test/meta`,
        sha256(`client-${oauthClient}`),
      ],
    );
    for (const connectionId of connectionIds) {
      await owner.query(
        "insert into app.client_connect_invitations(id,company_id,contact_email,token_hash,status,opened_at,accepted_at,created_by_member_id,correlation_id) values($1::uuid,$2::uuid,$3,$4,'accepted',pg_catalog.now(),pg_catalog.now(),$5::uuid,$6::uuid)",
        [
          connectionId,
          company,
          `intake-contact-${connectionId}@example.test`,
          sha256(`invite-${connectionId}`),
          member,
          randomUUID(),
        ],
      );
      await owner.query(
        "insert into app.client_connections(id,company_id,invitation_id,oauth_client_id,contact_email,contact_name,contact_title,assistant,company_domain_mismatch,correlation_id) values($1::uuid,$2::uuid,$1::uuid,$3::uuid,$4,'Synthetic Contact','Synthetic Title','claude',false,$5::uuid)",
        [
          connectionId,
          company,
          oauthClient,
          `intake-contact-${connectionId}@example.test`,
          randomUUID(),
        ],
      );
      await owner.query(
        "insert into app.client_connection_source_grants(connection_id,source_group,granted,changed_by_kind) select $1::uuid, every_group.source_group, every_group.source_group = 'slack', 'client' from (values ('slack'),('google_drive'),('gmail'),('notion'),('meeting_notes'),('other_documents')) every_group(source_group)",
        [connectionId],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return {
    companyId: company,
    connectionIds,
    memberId: member,
    authUserId: auth,
  };
}

type State = Readonly<{
  complete: number;
  duplicate: number;
  receiving: number;
  outbox: number;
  parts: number;
  records: number;
}>;

const stateSql = `select
  (select count(*)::integer from app.context_items where company_id = $1 and status = 'complete') as complete,
  (select count(*)::integer from app.context_items where company_id = $1 and status = 'refused' and refusal_reason = 'duplicate') as duplicate,
  (select count(*)::integer from app.context_items where company_id = $1 and status = 'receiving') as receiving,
  (select count(*)::integer from app.outbox_events where aggregate_type = 'context_item'
    and aggregate_id in (select id from app.context_items where company_id = $1)) as outbox,
  (select count(*)::integer from app.context_item_parts where item_id in (select id from app.context_items where company_id = $1)) as parts,
  (select count(*)::integer from app.idempotency_records where scope = 'context_item.submit'
    and idempotency_key like any (select id::text || ':%' from app.client_connections where company_id = $1)) as records`;

/**
 * Case 1: two connections of one Company send the same text; the content lock
 * lets one item complete and the other see it. Case 2: one connection sends
 * the same text under two idempotency keys; the counter row lock orders them.
 * Case 3: one key sent twice answers identically and writes once. Case 4: the
 * last two parts of a three-part item arrive together and the item completes
 * exactly once. Case 5: a Member adds text through the web door while a
 * connector sends the same text for the same scope, in each order; both doors
 * take the one content lock, so exactly one complete item holds the text and
 * the second caller is blocked on that lock and then told it is a duplicate.
 */
export async function verifyContextItemIntakeRaces(
  newClient: NewClient,
  createCompany: CreateCompany,
): Promise<void> {
  const owner = newClient("owner");
  const first = newClient("first");
  const second = newClient("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);

    // Same text, two connections of one Company.
    {
      const company = await createCompany(owner, 2);
      const [one, two] = company.connectionIds as [string, string];
      const content = `Synthetic shared text ${randomUUID()}`;
      const result = await race(
        owner,
        first,
        second,
        submission(one, company.companyId, {
          content,
          idempotencyKey: "case-1-a",
        }),
        submission(two, company.companyId, {
          content,
          idempotencyKey: "case-1-b",
        }),
      );
      assert.equal(result.winner.outcome, "accepted");
      assert.equal(result.loser.outcome, "duplicate");
      assert.equal(result.loser.itemId, result.winner.itemId);
      const state = await snapshot<State>(owner, stateSql, [company.companyId]);
      assert.deepEqual(state, {
        complete: 1,
        duplicate: 1,
        receiving: 0,
        outbox: 1,
        parts: 0,
        records: 2,
      });
    }

    // Same text, one connection, two idempotency keys.
    {
      const company = await createCompany(owner, 1);
      const [one] = company.connectionIds as [string];
      const content = `Synthetic repeated text ${randomUUID()}`;
      const result = await race(
        owner,
        first,
        second,
        submission(one, company.companyId, {
          content,
          idempotencyKey: "case-2-a",
        }),
        submission(one, company.companyId, {
          content,
          idempotencyKey: "case-2-b",
        }),
      );
      assert.equal(result.winner.outcome, "accepted");
      assert.equal(result.loser.outcome, "duplicate");
      assert.equal(result.loser.itemId, result.winner.itemId);
      const state = await snapshot<State>(owner, stateSql, [company.companyId]);
      assert.deepEqual(state, {
        complete: 1,
        duplicate: 1,
        receiving: 0,
        outbox: 1,
        parts: 0,
        records: 2,
      });
    }

    // The same idempotency key twice.
    {
      const company = await createCompany(owner, 1);
      const [one] = company.connectionIds as [string];
      const call = submission(one, company.companyId, {
        content: `Synthetic replayed text ${randomUUID()}`,
        idempotencyKey: "case-3",
      });
      const result = await race(owner, first, second, call, call);
      assert.equal(result.winner.outcome, "accepted");
      assert.deepEqual(result.loser, result.winner);
      const state = await snapshot<State>(owner, stateSql, [company.companyId]);
      assert.deepEqual(state, {
        complete: 1,
        duplicate: 0,
        receiving: 0,
        outbox: 1,
        parts: 0,
        records: 1,
      });
    }

    // The last two parts of a three-part item, together.
    {
      const company = await createCompany(owner, 1);
      const [one] = company.connectionIds as [string];
      const itemKey = `case-4-${randomUUID()}`;
      const part = (index: number) =>
        submission(one, company.companyId, {
          content: `Synthetic part ${String(index)} ${randomUUID()}`,
          idempotencyKey: `case-4-part-${String(index)}`,
          itemKey,
          partIndex: index,
          partCount: 3,
        });
      const opening = await asRuntime(owner, part(1));
      assert.equal(opening.outcome, "received");
      const result = await race(owner, first, second, part(2), part(3));
      assert.equal(result.winner.outcome, "received");
      assert.equal(result.winner.receivedPartCount, 2);
      assert.equal(result.loser.outcome, "accepted");
      assert.equal(result.loser.itemId, result.winner.itemId);
      assert.equal(typeof result.loser.outboxEventId, "string");
      const state = await snapshot<State>(owner, stateSql, [company.companyId]);
      assert.deepEqual(state, {
        complete: 1,
        duplicate: 0,
        receiving: 0,
        outbox: 1,
        parts: 0,
        records: 3,
      });
    }

    // A Member add and a connector submission of the same text, in each order.
    {
      const company = await createCompany(owner, 1);
      const [one] = company.connectionIds as [string];
      const memberFirst = `Synthetic member text ${randomUUID()}`;
      const result = await race(
        owner,
        first,
        second,
        memberAdd(company, {
          content: memberFirst,
          idempotencyKey: randomUUID(),
        }),
        submission(one, company.companyId, {
          content: memberFirst,
          idempotencyKey: "case-5-connector",
        }),
      );
      assert.equal(result.winner.outcome, "added");
      assert.equal(result.loser.outcome, "duplicate");
      assert.equal(result.loser.itemId, result.winner.itemId);
      const connectorFirst = `Synthetic connector text ${randomUUID()}`;
      const reverse = await race(
        owner,
        first,
        second,
        submission(one, company.companyId, {
          content: connectorFirst,
          idempotencyKey: "case-5-connector-first",
        }),
        memberAdd(company, {
          content: connectorFirst,
          idempotencyKey: randomUUID(),
        }),
      );
      assert.equal(reverse.winner.outcome, "accepted");
      assert.equal(reverse.loser.outcome, "duplicate");
      assert.equal(reverse.loser.itemId, reverse.winner.itemId);
      const state = await snapshot<State>(owner, stateSql, [company.companyId]);
      assert.deepEqual(state, {
        complete: 2,
        duplicate: 1,
        receiving: 0,
        outbox: 2,
        parts: 0,
        records: 2,
      });
      const provenance = await snapshot<{ provenances: string }>(
        owner,
        "select string_agg(provenance, ',' order by provenance) as provenances from app.context_items where company_id = $1 and status = 'complete'",
        [company.companyId],
      );
      assert.equal(provenance.provenances, "assistant_reported,member");
    }
  } finally {
    for (const connection of [first, second, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

async function main() {
  if (!parseContextItemIntakeConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  await verifyContextItemIntakeRaces(localClient, createLocalContextCompany);
  console.log("Context item intake concurrency passed.");
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  main().catch(() => {
    console.error("Context item intake concurrency failed.");
    process.exitCode = 1;
  });
