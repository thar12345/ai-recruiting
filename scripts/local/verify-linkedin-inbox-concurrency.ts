import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { revokeLinkedInLaneMembers } from "./linkedin-lane-members.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWorkerDatabaseUrl } from "./environment.js";
import { requireAvailableLocalPorts } from "./verify-workflow-runtime.js";

const failureMessage = "Local LinkedIn inbox concurrency verification failed.";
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
function text(value: unknown): string {
  if (typeof value !== "string") throw new Error(failureMessage);
  return value;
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
      "select exists(select 1 from pg_catalog.pg_locks where pid=$1 and not granted) as blocked",
      [backend],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("Expected database barrier was not observed.");
}
async function race(
  owner: Client,
  observer: Client,
  left: Client,
  right: Client,
  lock: () => Promise<unknown>,
  leftOperation: () => Promise<Record<string, unknown>>,
  rightOperation: () => Promise<Record<string, unknown>>,
) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  let first: Promise<Record<string, unknown>> | undefined;
  let second: Promise<Record<string, unknown>> | undefined;
  try {
    await lock();
    const [leftPid, rightPid] = await Promise.all([pid(left), pid(right)]);
    first = leftOperation();
    second = rightOperation();
    void first.catch(() => undefined);
    void second.catch(() => undefined);
    await Promise.all([
      blocked(observer, leftPid),
      blocked(observer, rightPid),
    ]);
    await owner.query("commit");
    return await Promise.all([first, second]);
  } catch (error) {
    await owner.query("rollback");
    await Promise.allSettled([first, second]);
    throw error;
  }
}
export function createLinkedInConcurrencyFixtureSql(
  prefix: string,
  workspace: string,
): string {
  if (!/^[a-f0-9]{8}$/u.test(prefix) || !/^[1-9][0-9]{0,15}$/u.test(workspace))
    throw new Error(failureMessage);
  return `begin;
 create function pg_temp.inbox_id(n integer) returns uuid language sql immutable as $fixture$ select ('${prefix}-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid $fixture$;
 insert into auth.users(id) values(pg_temp.inbox_id(1));
 set local role provena_migrator;
 insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.inbox_id(11),pg_temp.inbox_id(1),'inbox-${prefix}@example.test','Synthetic CPL');
 insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.inbox_id(21),'Inbox company A','inbox-a-${prefix}','UTC',pg_temp.inbox_id(11)),(pg_temp.inbox_id(22),'Inbox company B','inbox-b-${prefix}','UTC',pg_temp.inbox_id(11));
 insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.inbox_id(31),pg_temp.inbox_id(21),'Synthetic role','active','UTC',pg_temp.inbox_id(11));
 insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id) values(pg_temp.inbox_id(41),'heyreach','company',pg_temp.inbox_id(21)::text,pg_temp.inbox_id(21),'Synthetic inbox A','connected','{}','{}',now(),pg_temp.inbox_id(11)),(pg_temp.inbox_id(42),'heyreach','company',pg_temp.inbox_id(22)::text,pg_temp.inbox_id(22),'Synthetic inbox B','connected','{}','{}',now(),pg_temp.inbox_id(11));
 insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.inbox_id(21),pg_temp.inbox_id(41),'${workspace}','ready'),(pg_temp.inbox_id(22),pg_temp.inbox_id(42),'${workspace}','ready');
 insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.inbox_id(51),'https://www.linkedin.com/in/${prefix}-manager/');
 insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at) values(pg_temp.inbox_id(61),pg_temp.inbox_id(21),pg_temp.inbox_id(41),pg_temp.inbox_id(51),'501','Taylor Example',pg_temp.inbox_id(11),now());
 insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.inbox_id(71),pg_temp.inbox_id(21),pg_temp.inbox_id(31),pg_temp.inbox_id(11));
 insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values(pg_temp.inbox_id(81),pg_temp.inbox_id(71),pg_temp.inbox_id(21),1,1,pg_temp.inbox_id(11),'cpl_edited',repeat('1',64));
 insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values(pg_temp.inbox_id(81),1,0,'Synthetic email','<p>Synthetic email.</p>','[]'),(pg_temp.inbox_id(81),2,3,null,'<p>Synthetic followup.</p>','[]');
 update app.campaigns set current_version_id=pg_temp.inbox_id(81) where id=pg_temp.inbox_id(71);
 insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash) values(pg_temp.inbox_id(91),pg_temp.inbox_id(71),pg_temp.inbox_id(81),pg_temp.inbox_id(11),'${prefix}-pub',now(),repeat('1',64));
 insert into app.people(id,first_name,last_name,full_name) select pg_temp.inbox_id(n),'Synthetic','Candidate '||n,'Synthetic Candidate '||n from generate_series(101,102)n;
 insert into app.person_identifiers(person_id,kind,provider_connection_id,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) select pg_temp.inbox_id(n),'linkedin_url',pg_temp.inbox_id(41),'https://www.linkedin.com/in/${prefix}-candidate-'||n||'/','linkedin.com/in/${prefix}-candidate-'||n,true,now(),now() from generate_series(101,102)n;
 create temp table inbox_candidates(person_id uuid,candidacy_id uuid,membership_id uuid);
 insert into inbox_candidates(person_id,membership_id) select pg_temp.inbox_id(n),pg_temp.inbox_id(n+10) from generate_series(101,102)n;
 update inbox_candidates fixture set candidacy_id=opened.candidacy_id from(select fixture.person_id,result.candidacy_id from inbox_candidates fixture cross join lateral private.open_candidacy(pg_temp.inbox_id(31),fixture.person_id,'system',null,null,null,null,'inbox_fixture',null,now(),null,null) result) opened where opened.person_id=fixture.person_id;
 select result.outcome from inbox_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.inbox_id(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
 insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at) select membership_id,pg_temp.inbox_id(71),pg_temp.inbox_id(81),pg_temp.inbox_id(91),candidacy_id,pg_temp.inbox_id(31),person_id,'linkedin_only',now(),now(),now() from inbox_candidates;
 select result.outcome from inbox_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.inbox_id(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
 select private.attach_client_linkedin_sender(pg_temp.inbox_id(11),pg_temp.inbox_id(1),pg_temp.inbox_id(21),pg_temp.inbox_id(31),pg_temp.inbox_id(61),'',0,'${prefix}-attach',pg_temp.inbox_id(901));
 create temp table inbox_copy(version_id uuid,context_id uuid);
 insert into inbox_copy(version_id) select (private.save_linkedin_sequence(pg_temp.inbox_id(11),pg_temp.inbox_id(1),pg_temp.inbox_id(31),1,null,'Hello','Synthetic role',null,'${prefix}-copy',pg_temp.inbox_id(901))->>'versionId')::uuid;
 update inbox_copy set context_id=(private.load_linkedin_sequence(pg_temp.inbox_id(11),pg_temp.inbox_id(1),pg_temp.inbox_id(31))#>>'{snapshot,sender,id}')::uuid;
 select private.review_linkedin_sequence(pg_temp.inbox_id(11),pg_temp.inbox_id(1),pg_temp.inbox_id(31),version_id,2,context_id) from inbox_copy;
 select private.activate_linkedin_role(pg_temp.inbox_id(11),pg_temp.inbox_id(1),pg_temp.inbox_id(31),version_id,context_id,3,'${prefix}-activate',pg_temp.inbox_id(901)) from inbox_copy;
 reset role;commit;`;
}
async function invoke(
  target: Client,
  query: string,
  values: readonly unknown[],
): Promise<Record<string, unknown>> {
  const result = await target.query<{ value: unknown }>(query, [...values]);
  return record(result.rows[0]?.value);
}
async function execute(connectionString: string) {
  const prefix = randomUUID().slice(0, 8);
  const workspace = String(Number.parseInt(prefix, 16) + 1000000000);
  const id = (n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const owner = client(connectionString, "linkedin-inbox-owner"),
    observer = client(connectionString, "linkedin-inbox-observer"),
    left = client(localWorkerDatabaseUrl, "linkedin-inbox-left"),
    right = client(localWorkerDatabaseUrl, "linkedin-inbox-right");
  const clients = [owner, observer, left, right];
  try {
    await Promise.all(clients.map((target) => target.connect()));
    currentCheck = "fixture";
    await owner.query(createLinkedInConcurrencyFixtureSql(prefix, workspace));
    for (const membership of [111, 112])
      assert.equal(
        (
          await invoke(
            left,
            "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
            [id(membership), randomUUID()],
          )
        ).outcome,
        "admitted",
      );
    await owner.query("begin;set local role provena_migrator");
    await owner.query(
      "update app.linkedin_enrollment_actions action set state='confirmed',provider_attempted_at=now()-interval '1 hour',actual_sent_at=now()-interval '1 hour' from app.sequence_enrollments enrollment where action.sequence_enrollment_id=enrollment.id and enrollment.company_id=$1 and action.kind='request'",
      [id(21)],
    );
    await owner.query("commit");
    const initial = await invoke(
      left,
      "select private.claim_linkedin_inbox_poll($1::text) as value",
      [workspace],
    );
    assert.equal(initial.outcome, "claimed");
    await left.query(
      "select private.fail_linkedin_inbox_poll($1::uuid,$2::uuid,$3::bigint,'read_failed')",
      [initial.pollId, initial.claimToken, initial.generation],
    );
    await owner.query("begin;set local role provena_migrator");
    await owner.query(
      "update app.linkedin_inbox_polls set next_poll_at=now()-interval '1 minute',last_started_at=null,hold_reasons='{}' where company_id=$1",
      [id(21)],
    );
    await owner.query(
      "update app.linkedin_company_workspaces set inbox_read_admissions_at=array_fill(clock_timestamp(),array[case company_id when $1::uuid then 9 else 10 end]) where provider_workspace_id=$2",
      [id(21), workspace],
    );
    await owner.query("commit");
    const seeded = await owner.query<{ count: number }>(
      "select count(*)::integer as count from app.linkedin_inbox_polls where company_id=$1",
      [id(21)],
    );
    assert.equal(seeded.rows[0]?.count, 2);
    currentCheck = "workspace-budget";
    const admissions = await race(
      owner,
      observer,
      left,
      right,
      () =>
        owner.query(
          "select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('heyreach-inbox-workspace:'||$1::text,0))",
          [workspace],
        ),
      () =>
        invoke(
          left,
          "select private.claim_linkedin_inbox_poll($1::text) as value",
          [workspace],
        ),
      () =>
        invoke(
          right,
          "select private.claim_linkedin_inbox_poll($1::text) as value",
          [workspace],
        ),
    );
    assert.deepEqual(admissions.map((row) => row.outcome).sort(), [
      "claimed",
      "unavailable",
    ]);
    const allowance = await owner.query<{ count: number }>(
      "select sum(cardinality(inbox_read_admissions_at))::integer as count from app.linkedin_company_workspaces where provider_workspace_id=$1",
      [workspace],
    );
    assert.equal(allowance.rows[0]?.count, 20);
    const first = admissions.find((row) => row.outcome === "claimed");
    assert.ok(first);
    console.log("LinkedIn inbox concurrency: check=workspace-budget passed.");
    const boundary = Date.parse(text(first.historyStartAt));
    const occurredAt = new Date(boundary + 1000).toISOString();
    const conversation = {
      conversationId: `thread-${prefix}`,
      senderAccountId: first.providerAccountId,
      profileUrl: first.profileUrl,
      lastMessageAt: occurredAt,
      reportedTotalMessages: 2,
    };
    assert.equal(
      (
        await invoke(
          left,
          "select private.settle_linkedin_inbox_discovery($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value",
          [
            first.pollId,
            first.claimToken,
            first.generation,
            JSON.stringify({
              outcome: "observed",
              conversations: [conversation],
              nextCursor: null,
              reportedTotalCount: 1,
              timeBounds: "advisory",
              absenceProof: false,
            }),
          ],
        )
      ).outcome,
      "persisted",
    );
    await owner.query("begin;set local role provena_migrator");
    await owner.query(
      "update app.linkedin_company_workspaces set inbox_read_admissions_at='{}' where provider_workspace_id=$1",
      [workspace],
    );
    await owner.query(
      "update app.linkedin_inbox_polls set next_poll_at=case id when $1::uuid then now()-interval '1 minute' else now()+interval '1 day' end where company_id=$2",
      [first.pollId, id(21)],
    );
    await owner.query("commit");
    const thread = await invoke(
      left,
      "select private.claim_linkedin_inbox_poll($1::text) as value",
      [workspace],
    );
    assert.equal(thread.outcome, "claimed");
    assert.equal(thread.mode, "thread");
    assert.equal(thread.pollId, first.pollId);
    const message = {
      messageId: `message-${prefix}`,
      occurredAt,
      direction: "outbound",
      senderMarker: "ME",
      body: "Synthetic managed recruiting message.",
      subject: null,
      postLink: null,
      isInMail: false,
      kind: "text",
      providerType: null,
    };
    const payload = {
      conversation,
      messages: [message],
      sourceMessageCount: 2,
      excludedBeforeBoundaryCount: 1,
      boundaryAmbiguousCount: 0,
      historyCoverage: "reported_count_matches",
    };
    currentCheck = "private-history-boundary";
    const rejected = await invoke(
      left,
      "select private.settle_linkedin_inbox_thread($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value",
      [
        thread.pollId,
        thread.claimToken,
        thread.generation,
        JSON.stringify({
          ...payload,
          messages: [
            {
              ...message,
              occurredAt: new Date(boundary - 1000).toISOString(),
              body: "Synthetic pre-outreach private message.",
            },
          ],
        }),
      ],
    );
    assert.equal(rejected.outcome, "invalid_request");
    currentCheck = "same-fence-settlement";
    const settle = (target: Client) =>
      invoke(
        target,
        "select private.settle_linkedin_inbox_thread($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value",
        [
          thread.pollId,
          thread.claimToken,
          thread.generation,
          JSON.stringify(payload),
        ],
      );
    const settled = await race(
      owner,
      observer,
      left,
      right,
      () =>
        owner.query(
          "select 1 from app.linkedin_inbox_polls where id=$1 for update",
          [thread.pollId],
        ),
      () => settle(left),
      () => settle(right),
    );
    assert.deepEqual(settled.map((row) => row.outcome).sort(), [
      "persisted",
      "stale",
    ]);
    assert.equal(
      settled.reduce((sum, row) => sum + Number(row.observationsCreated), 0),
      1,
    );
    assert.equal(
      settled.reduce((sum, row) => sum + Number(row.messagesCreated), 0),
      1,
    );
    const facts = await owner.query<{
      observations: number;
      messages: number;
      private_bodies: number;
    }>(
      "select count(*)::integer as observations,count(message_id)::integer as messages,count(*) filter(where payload_json::text like '%Synthetic pre-outreach private message.%')::integer as private_bodies from app.linkedin_message_observations where poll_id=$1",
      [thread.pollId],
    );
    assert.deepEqual(facts.rows[0], {
      observations: 1,
      messages: 1,
      private_bodies: 0,
    });
    console.log(
      "LinkedIn inbox concurrency: check=same-fence-settlement passed.",
    );
    await revokeLinkedInLaneMembers(
      connectionString,
      `-${prefix}@example.test`,
    );
  } finally {
    await owner.query("rollback").catch(() => undefined);
    await Promise.all(
      clients.map((target) => target.end().catch(() => undefined)),
    );
  }
}
export async function verifyLocalLinkedInInboxConcurrency(): Promise<void> {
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
export function parseLinkedInInboxConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    new Set(arguments_).size === 2 &&
    arguments_.includes("--database-port=54322") &&
    arguments_.includes("--confirm-disposable-local")
  );
}
export async function runLocalLinkedInInboxConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseLinkedInInboxConcurrencyArguments(arguments_)) {
    console.error(
      "Usage: pnpm test:linkedin-inbox-concurrency-foundation --database-port=54322 --confirm-disposable-local",
    );
    return 2;
  }
  try {
    await verifyLocalLinkedInInboxConcurrency();
    console.log("Local LinkedIn inbox concurrency verification passed.");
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
  void runLocalLinkedInInboxConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
