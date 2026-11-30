import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseContextRequestConcurrencyArguments(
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

type Outcome = Readonly<Record<string, unknown>> & { outcome: string };
type Runtime = "provena_web" | "provena_worker";
type Call = Readonly<{
  runtime: Runtime;
  sql: string;
  /** Read when the call runs, so a call can name a row written after it was described. */
  args: readonly unknown[] | (() => readonly unknown[]);
}>;
type NewClient = (name: string) => Client;
export type ContextRequestFixture = Readonly<{
  companyId: string;
  connectionIds: readonly [string, string];
  memberId: string;
  authUserId: string;
  roleId: string;
}>;
type CreateFixture = (owner: Client) => Promise<ContextRequestFixture>;

function localClient(name: string): Client {
  return new Client({
    application_name: `provena_context_request_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
}

const requestRoleSql =
  "select private.request_role_context($1::uuid,$2::uuid,$3::uuid,$4::uuid)::jsonb as value";
const refreshSql =
  "select private.request_context_refresh($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)::jsonb as value";
export const requestFollowUpSql =
  "select private.request_context_follow_up($1::uuid,$2::text[],$3::uuid)::jsonb as value";
export const askAssistantSql =
  "select private.ask_client_assistant($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::uuid)::jsonb as value";
const sweepSql =
  "select private.sweep_context_requests($1::integer,$2::uuid)::jsonb as value";
const recordSql =
  "select private.record_context_ask_results($1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::uuid)::jsonb as value";
const acceptSql =
  "select private.accept_context_item_part($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::text,$9::text,$10::date,$11::text,$12::integer,$13::integer,$14::text,$15::text,$16::uuid)::jsonb as value";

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
  throw new Error("Context request contender did not block.");
}

async function backendPid(connection: Client): Promise<number> {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  return pid.rows[0].pid;
}

async function run(connection: Client, call: Call): Promise<Outcome> {
  const args = typeof call.args === "function" ? call.args() : call.args;
  const result = await connection.query<{ value: Outcome }>(call.sql, [
    ...args,
  ]);
  const value = result.rows[0]?.value;
  assert.ok(value);
  return value;
}

/**
 * The first session runs its call and holds its transaction open. The second
 * runs its own call and is proven blocked before the first commits, then sees
 * what the first committed. Neither may fail, so a deadlock (40P01) fails the
 * lane. `afterFirst` runs between the two calls, while the first transaction is
 * open, to write a row the second call names and the first must not see.
 */
async function race(
  owner: Client,
  first: Client,
  second: Client,
  firstCall: Call,
  secondCall: Call,
  afterFirst?: () => Promise<void>,
): Promise<Readonly<{ winner: Outcome; loser: Outcome }>> {
  const secondPid = await backendPid(second);
  await first.query("begin");
  await first.query(`set local role ${firstCall.runtime}`);
  const winner = await run(first, firstCall);
  if (afterFirst !== undefined) await afterFirst();
  await second.query("begin");
  await second.query(`set local role ${secondCall.runtime}`);
  const waiting = run(second, secondCall).then(
    (value) => ({ value }),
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
    throw new Error("Context request contender failed.");
  }
  await second.query("commit");
  return { winner, loser: lost.value };
}

async function asRuntime(connection: Client, call: Call): Promise<Outcome> {
  await connection.query("begin");
  try {
    await connection.query(`set local role ${call.runtime}`);
    const value = await run(connection, call);
    await connection.query("commit");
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

async function asOwner(owner: Client, query: string, args: readonly unknown[]) {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query(query, [...args]);
    await owner.query("commit");
    return result.rows;
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}

/**
 * One Company with two active connections and one draft Role, written as the
 * owner role: the lane proves the doors' locks, not the consent flow that the
 * consent lane already races.
 */
export async function createLocalContextRequestFixture(
  owner: Client,
): Promise<ContextRequestFixture> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  const role = randomUUID();
  const oauthClient = randomUUID();
  const connectionIds = [randomUUID(), randomUUID()] as const;
  await owner.query(
    "grant provena_web, provena_worker to postgres with inherit false, set true",
  );
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Request Owner','active')",
      [member, auth, `request-owner-${member}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,$2,$3,'UTC',$4::uuid)",
      [company, `Request Race ${company}`, `request-race-${company}`, member],
    );
    await owner.query(
      "insert into app.roles(id,company_id,title,created_by_member_id) values($1::uuid,$2::uuid,'Synthetic Request Role',$3::uuid)",
      [role, company, member],
    );
    await owner.query(
      "insert into app.mcp_oauth_clients(id,client_id,kind,client_name,redirect_uris_json,metadata_checksum,metadata_fetched_at) values($1::uuid,$2,'cimd','Synthetic assistant','[\"https://claude.ai/api/mcp/auth_callback\"]'::jsonb,$3,pg_catalog.now())",
      [
        oauthClient,
        `https://request-${oauthClient}.example.test/meta`,
        sha256(`client-${oauthClient}`),
      ],
    );
    for (const connectionId of connectionIds) {
      await owner.query(
        "insert into app.client_connect_invitations(id,company_id,contact_email,token_hash,status,opened_at,accepted_at,created_by_member_id,correlation_id) values($1::uuid,$2::uuid,$3,$4,'accepted',pg_catalog.now(),pg_catalog.now(),$5::uuid,$6::uuid)",
        [
          connectionId,
          company,
          `request-contact-${connectionId}@example.test`,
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
          `request-contact-${connectionId}@example.test`,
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
    roleId: role,
  };
}

type RequestState = Readonly<{
  companyInitial: number;
  roleInitial: number;
  refresh: number;
  events: number;
  audit: number;
}>;

const requestStateSql = `select
  (select count(*)::integer from app.context_requests where company_id = $1 and kind = 'company_initial') as "companyInitial",
  (select count(*)::integer from app.context_requests where company_id = $1 and kind = 'role_initial') as "roleInitial",
  (select count(*)::integer from app.context_requests where company_id = $1 and kind = 'refresh') as refresh,
  (select count(*)::integer from app.outbox_events where aggregate_type = 'context_request'
    and aggregate_id in (select id from app.context_requests where company_id = $1)) as events,
  (select count(*)::integer from app.audit_events where action = 'context_request.queued'
    and after_json->>'companyId' = $1::text) as audit`;

type FulfilmentState = Readonly<{
  status: string;
  fulfilledAtSet: boolean;
  results: number;
  distinctConnections: number;
}>;

const fulfilmentStateSql = `select
  request_row.status,
  request_row.fulfilled_at is not null as "fulfilledAtSet",
  (select count(*)::integer from app.context_ask_results where ask_id in (select id from app.context_request_asks where request_id = request_row.id)) as results,
  (select count(distinct connection_id)::integer from app.context_ask_results where ask_id in (select id from app.context_request_asks where request_id = request_row.id)) as "distinctConnections"
from app.context_requests as request_row where request_row.id = $1`;

type LinkedItemState = Readonly<{
  status: string;
  fulfilledAtSet: boolean;
  fulfilledAtIsFirstActivity: boolean;
  linkedItems: number;
}>;

const linkedItemStateSql = `select
  request_row.status,
  request_row.fulfilled_at is not null as "fulfilledAtSet",
  request_row.fulfilled_at = request_row.first_activity_at as "fulfilledAtIsFirstActivity",
  (select count(*)::integer from app.context_items
    where ask_id = $2::uuid and ask_linked and status = 'complete') as "linkedItems"
from app.context_requests as request_row where request_row.id = $1::uuid`;

type FollowUpState = Readonly<{
  gapFollowUps: number;
  memberQuestions: number;
  events: number;
  audit: number;
  questionTexts: number;
}>;

const followUpStateSql = `select
  (select count(*)::integer from app.context_requests where company_id = $1::uuid and kind = 'follow_up' and queued_by = 'brain_build') as "gapFollowUps",
  (select count(*)::integer from app.context_requests where company_id = $1::uuid and kind = 'follow_up' and queued_by = 'member') as "memberQuestions",
  (select count(*)::integer from app.outbox_events where aggregate_type = 'context_request'
    and aggregate_id in (select id from app.context_requests where company_id = $1::uuid and kind = 'follow_up')) as events,
  (select count(*)::integer from app.audit_events where action = 'context_request.queued'
    and after_json->>'companyId' = $1::text and after_json->>'kind' = 'follow_up') as audit,
  (select count(*)::integer from app.context_request_asks where company_id = $1::uuid
    and ask_code = 'member_question' and question_text is not null) as "questionTexts"`;

/** One settled build of the Company Brain, with the version it made, written as the owner role. */
async function settledBuild(
  owner: Client,
  companyId: string,
  brainId: string,
  versionNumber: number,
): Promise<string> {
  const versionId = randomUUID();
  const buildId = randomUUID();
  await asOwner(
    owner,
    "insert into app.context_brains(id,company_id,role_id,scope) values($1::uuid,$2::uuid,null,'company') on conflict do nothing",
    [brainId, companyId],
  );
  await asOwner(
    owner,
    "insert into app.context_brain_versions(id,brain_id,company_id,role_id,scope,version_number,source,build_id,content_checksum,item_count,correlation_id) values($1::uuid,$2::uuid,$3::uuid,null,'company',$4::integer,'composed',$5::uuid,$6,1,$7::uuid)",
    [
      versionId,
      brainId,
      companyId,
      versionNumber,
      buildId,
      sha256(`version-${versionId}`),
      randomUUID(),
    ],
  );
  await asOwner(
    owner,
    "insert into app.context_brain_builds(id,brain_id,company_id,role_id,scope,reason,last_requested_at,status,version_id,completed_at,correlation_id) values($1::uuid,$2::uuid,$3::uuid,null,'company','extraction_finished',pg_catalog.statement_timestamp(),'published',$4::uuid,pg_catalog.clock_timestamp(),$5::uuid)",
    [buildId, brainId, companyId, versionId, randomUUID()],
  );
  return buildId;
}

function results(askIds: readonly string[], outcome: string): string {
  return JSON.stringify(askIds.map((askId) => ({ askId, outcome })));
}

/**
 * Case 1: a Member's Role request and the sweep reach one Role together; the
 * scope lock lets one request exist and one event be written for it. Case 2:
 * two refreshes of one scope after the first request was fulfilled give one
 * refresh. Case 3: two connections each report the last asks of one request
 * and the request is fulfilled once, with every result stored. Case 4: another path holds a scope's
 * lock and then records that scope's past-due request, while the sweep reaches the same Company;
 * the sweep waits on the lock without holding the request row, so the two never deadlock. Case 5:
 * one connection reports every ask of a queued request and holds its transaction while another
 * connection completes an item linked to an ask of that request; the item waits for the request
 * row, then finishes without moving the request again. Case 6: a build's follow-up and the
 * follow-up of a newer build that settled meanwhile reach one scope together; the scope lock
 * leaves one open gap follow-up and one event, and the second answers already_open. Case 7: two
 * questions for one scope together give one question, one audit row and one stored text.
 */
export async function verifyContextRequestRaces(
  newClient: NewClient,
  createFixture: CreateFixture,
): Promise<void> {
  const owner = newClient("owner");
  const first = newClient("first");
  const second = newClient("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);

    // The Member's Role door against the sweep, for the same Role.
    {
      const fixture = await createFixture(owner);
      const result = await race(
        owner,
        first,
        second,
        {
          runtime: "provena_web",
          sql: requestRoleSql,
          args: [
            fixture.memberId,
            fixture.authUserId,
            fixture.roleId,
            randomUUID(),
          ],
        },
        { runtime: "provena_worker", sql: sweepSql, args: [500, randomUUID()] },
      );
      assert.equal(result.winner.outcome, "queued");
      assert.equal(result.loser.outcome, "swept");
      const state = await snapshot<RequestState>(owner, requestStateSql, [
        fixture.companyId,
      ]);
      assert.deepEqual(state, {
        companyInitial: 1,
        roleInitial: 1,
        refresh: 0,
        events: 2,
        audit: 1,
      });
    }

    // Two refreshes of one scope once its first request was fulfilled.
    {
      const fixture = await createFixture(owner);
      await asOwner(
        owner,
        "select private.queue_initial_context_requests($1::uuid,'client_connect',$2::uuid,200)",
        [fixture.companyId, randomUUID()],
      );
      await asOwner(
        owner,
        "update app.context_requests set status = 'fulfilled', first_activity_at = pg_catalog.transaction_timestamp(), fulfilled_at = pg_catalog.transaction_timestamp() where company_id = $1::uuid and kind = 'company_initial'",
        [fixture.companyId],
      );
      const refresh = (): Call => ({
        runtime: "provena_web",
        sql: refreshSql,
        args: [
          fixture.memberId,
          fixture.authUserId,
          fixture.companyId,
          null,
          randomUUID(),
        ],
      });
      const result = await race(owner, first, second, refresh(), refresh());
      assert.equal(result.winner.outcome, "queued");
      assert.equal(result.loser.outcome, "already_open");
      assert.equal(result.loser.requestId, result.winner.requestId);
      const state = await snapshot<RequestState>(owner, requestStateSql, [
        fixture.companyId,
      ]);
      assert.deepEqual(state, {
        companyInitial: 1,
        roleInitial: 1,
        refresh: 1,
        events: 3,
        audit: 1,
      });
    }

    // Two connections report the last asks of one request together.
    {
      const fixture = await createFixture(owner);
      const [one, two] = fixture.connectionIds;
      await asOwner(
        owner,
        "select private.queue_initial_context_requests($1::uuid,'client_connect',$2::uuid,200)",
        [fixture.companyId, randomUUID()],
      );
      const requestRows = await asOwner(
        owner,
        "select id from app.context_requests where company_id = $1::uuid and kind = 'company_initial'",
        [fixture.companyId],
      );
      const requestId = (requestRows[0] as { id: string }).id;
      const askRows = await asOwner(
        owner,
        "select id from app.context_request_asks where request_id = $1::uuid order by position",
        [requestId],
      );
      const askIds = askRows.map((row) => (row as { id: string }).id);
      assert.equal(askIds.length, 9);
      const opening = await asRuntime(owner, {
        runtime: "provena_worker",
        sql: recordSql,
        args: [
          one,
          fixture.companyId,
          requestId,
          results(askIds.slice(0, 7), "found"),
          randomUUID(),
        ],
      });
      assert.equal(opening.outcome, "recorded");
      assert.equal(opening.status, "in_progress");
      const report = (connectionId: string, askId: string): Call => ({
        runtime: "provena_worker",
        sql: recordSql,
        args: [
          connectionId,
          fixture.companyId,
          requestId,
          results([askId], "nothing_found"),
          randomUUID(),
        ],
      });
      const result = await race(
        owner,
        first,
        second,
        report(one, askIds[7] as string),
        report(two, askIds[8] as string),
      );
      assert.equal(result.winner.outcome, "recorded");
      assert.equal(result.winner.status, "in_progress");
      assert.equal(result.loser.outcome, "recorded");
      assert.equal(result.loser.status, "fulfilled");
      const state = await snapshot<FulfilmentState>(owner, fulfilmentStateSql, [
        requestId,
      ]);
      assert.deepEqual(state, {
        status: "fulfilled",
        fulfilledAtSet: true,
        results: 9,
        distinctConnections: 2,
      });
    }

    // A past-due open Company request and a Role with none, with the scope lock held elsewhere.
    {
      const fixture = await createFixture(owner);
      await asOwner(
        owner,
        "select private.queue_context_request($1::uuid,null,'company_initial','client_connect',null,$2::uuid)",
        [fixture.companyId, randomUUID()],
      );
      await asOwner(
        owner,
        "update app.context_requests set queued_at = queued_at - interval '15 days', expires_at = expires_at - interval '15 days' where company_id = $1::uuid and kind = 'company_initial'",
        [fixture.companyId],
      );
      const secondPid = await backendPid(second);
      await first.query("begin");
      await first.query(
        "select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1::text, 0))",
        [`context_request:${fixture.companyId}:company`],
      );
      await second.query("begin");
      await second.query("set local role provena_worker");
      const waiting = run(second, {
        runtime: "provena_worker",
        sql: sweepSql,
        args: [500, randomUUID()],
      }).then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      try {
        await blocked(owner, secondPid);
        await first.query("set local role provena_migrator");
        await first.query(
          "update app.context_requests set status = 'expired', expired_at = pg_catalog.transaction_timestamp() where company_id = $1::uuid and kind = 'company_initial' and status in ('queued', 'in_progress')",
          [fixture.companyId],
        );
        await first.query("commit");
      } catch (error) {
        await first.query("rollback").catch(() => undefined);
        await waiting;
        await second.query("rollback").catch(() => undefined);
        throw error;
      }
      const swept = await waiting;
      if ("error" in swept) {
        await second.query("rollback").catch(() => undefined);
        throw new Error("Context request contender failed.");
      }
      await second.query("commit");
      assert.equal(swept.value.outcome, "swept");
      const state = await snapshot<RequestState>(owner, requestStateSql, [
        fixture.companyId,
      ]);
      assert.deepEqual(state, {
        companyInitial: 1,
        roleInitial: 1,
        refresh: 0,
        events: 2,
        audit: 0,
      });
    }

    // A connection fulfils a queued request while another completes a linked item for it.
    {
      const fixture = await createFixture(owner);
      const [one, two] = fixture.connectionIds;
      await asOwner(
        owner,
        "select private.queue_initial_context_requests($1::uuid,'client_connect',$2::uuid,200)",
        [fixture.companyId, randomUUID()],
      );
      const requestRows = await asOwner(
        owner,
        "select id from app.context_requests where company_id = $1::uuid and kind = 'company_initial'",
        [fixture.companyId],
      );
      const requestId = (requestRows[0] as { id: string }).id;
      const askRows = await asOwner(
        owner,
        "select id from app.context_request_asks where request_id = $1::uuid order by position",
        [requestId],
      );
      const askIds = askRows.map((row) => (row as { id: string }).id);
      assert.equal(askIds.length, 9);
      const result = await race(
        owner,
        first,
        second,
        {
          runtime: "provena_worker",
          sql: recordSql,
          args: [
            two,
            fixture.companyId,
            requestId,
            results(askIds, "found"),
            randomUUID(),
          ],
        },
        {
          runtime: "provena_worker",
          sql: acceptSql,
          args: [
            one,
            fixture.companyId,
            askIds[0],
            null,
            "document",
            "slack",
            "Slack · Synthetic",
            "Synthetic item",
            null,
            null,
            null,
            1,
            1,
            `Synthetic linked item ${randomUUID()}`,
            randomUUID(),
            randomUUID(),
          ],
        },
      );
      assert.equal(result.winner.outcome, "recorded");
      assert.equal(result.winner.status, "fulfilled");
      assert.equal(result.loser.outcome, "accepted");
      assert.equal(result.loser.askStatus, "linked");
      const state = await snapshot<LinkedItemState>(owner, linkedItemStateSql, [
        requestId,
        askIds[0],
      ]);
      assert.deepEqual(state, {
        status: "fulfilled",
        fulfilledAtSet: true,
        fulfilledAtIsFirstActivity: true,
        linkedItems: 1,
      });
    }

    // A build's follow-up and a newer build's, for one Brain, together.
    {
      const fixture = await createFixture(owner);
      const brainId = randomUUID();
      const older = await settledBuild(owner, fixture.companyId, brainId, 1);
      let newer = "";
      const result = await race(
        owner,
        first,
        second,
        {
          runtime: "provena_worker",
          sql: requestFollowUpSql,
          args: [
            older,
            ["company_overview_product", "company_competitors"],
            randomUUID(),
          ],
        },
        {
          runtime: "provena_worker",
          sql: requestFollowUpSql,
          args: () => [
            newer,
            ["company_overview_product", "company_technology"],
            randomUUID(),
          ],
        },
        async () => {
          // The newer build settles while the older one's follow-up is being written.
          newer = await settledBuild(owner, fixture.companyId, brainId, 2);
        },
      );
      assert.equal(result.winner.outcome, "queued");
      assert.equal(result.loser.outcome, "already_open");
      assert.equal(result.loser.requestId, result.winner.requestId);
      const state = await snapshot<FollowUpState>(owner, followUpStateSql, [
        fixture.companyId,
      ]);
      assert.deepEqual(state, {
        gapFollowUps: 1,
        memberQuestions: 0,
        events: 1,
        audit: 0,
        questionTexts: 0,
      });
    }

    // Two questions for one scope together.
    {
      const fixture = await createFixture(owner);
      const ask = (): Call => ({
        runtime: "provena_web",
        sql: askAssistantSql,
        args: [
          fixture.memberId,
          fixture.authUserId,
          fixture.companyId,
          null,
          "Why did the last two senior hires leave within a year?",
          randomUUID(),
        ],
      });
      const result = await race(owner, first, second, ask(), ask());
      assert.equal(result.winner.outcome, "queued");
      assert.equal(result.loser.outcome, "already_open");
      assert.equal(result.loser.requestId, result.winner.requestId);
      const state = await snapshot<FollowUpState>(owner, followUpStateSql, [
        fixture.companyId,
      ]);
      assert.deepEqual(state, {
        gapFollowUps: 0,
        memberQuestions: 1,
        events: 1,
        audit: 1,
        questionTexts: 1,
      });
    }
  } finally {
    for (const connection of [first, second, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

async function main() {
  if (!parseContextRequestConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  await verifyContextRequestRaces(
    localClient,
    createLocalContextRequestFixture,
  );
  console.log("Context request concurrency passed.");
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  main().catch(() => {
    console.error("Context request concurrency failed.");
    process.exitCode = 1;
  });
