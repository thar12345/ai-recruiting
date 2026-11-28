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
  "Local LinkedIn reply capture concurrency verification failed.";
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
/** The first door runs inside an open transaction on `holder`, whose login has
 * the door's real runtime role; the contender must then wait on its locks. */
async function serializedAfter(
  holder: Client,
  observer: Client,
  contender: Client,
  first: () => Promise<Record<string, unknown>>,
  second: () => Promise<Record<string, unknown>>,
): Promise<readonly [Record<string, unknown>, Record<string, unknown>]> {
  await holder.query("begin");
  let pending: Promise<Record<string, unknown>> | undefined;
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
export function createLinkedInReplyCaptureFixtureSql(
  prefix: string,
  workspace: string,
): string {
  if (!/^[a-f0-9]{8}$/u.test(prefix) || !/^[1-9][0-9]{0,15}$/u.test(workspace))
    throw new Error(failureMessage);
  return `begin;
 create function pg_temp.reply_id(n integer) returns uuid language sql immutable as $fixture$ select ('${prefix}-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid $fixture$;
 insert into auth.users(id) values(pg_temp.reply_id(1));
 set local role provena_migrator;
 insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.reply_id(11),pg_temp.reply_id(1),'reply-${prefix}@example.test','Synthetic CPL');
 insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.reply_id(21),'Reply company A','reply-a-${prefix}','UTC',pg_temp.reply_id(11)),(pg_temp.reply_id(22),'Reply company B','reply-b-${prefix}','UTC',pg_temp.reply_id(11));
 insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.reply_id(31),pg_temp.reply_id(21),'Synthetic role','active','UTC',pg_temp.reply_id(11));
 insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id) values(pg_temp.reply_id(41),'heyreach','company',pg_temp.reply_id(21)::text,pg_temp.reply_id(21),'Synthetic reply A','connected','{}','{}',now(),pg_temp.reply_id(11)),(pg_temp.reply_id(42),'heyreach','company',pg_temp.reply_id(22)::text,pg_temp.reply_id(22),'Synthetic reply B','connected','{}','{}',now(),pg_temp.reply_id(11));
 insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.reply_id(21),pg_temp.reply_id(41),'${workspace}','ready'),(pg_temp.reply_id(22),pg_temp.reply_id(42),'${workspace}','ready');
 insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.reply_id(51),'https://www.linkedin.com/in/${prefix}-manager/');
 insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at) values(pg_temp.reply_id(61),pg_temp.reply_id(21),pg_temp.reply_id(41),pg_temp.reply_id(51),'501','Taylor Example',pg_temp.reply_id(11),now());
 insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.reply_id(71),pg_temp.reply_id(21),pg_temp.reply_id(31),pg_temp.reply_id(11));
 insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values(pg_temp.reply_id(81),pg_temp.reply_id(71),pg_temp.reply_id(21),1,1,pg_temp.reply_id(11),'cpl_edited',repeat('1',64));
 insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values(pg_temp.reply_id(81),1,0,'Synthetic email','<p>Synthetic email.</p>','[]'),(pg_temp.reply_id(81),2,3,null,'<p>Synthetic followup.</p>','[]');
 update app.campaigns set current_version_id=pg_temp.reply_id(81) where id=pg_temp.reply_id(71);
 insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash) values(pg_temp.reply_id(91),pg_temp.reply_id(71),pg_temp.reply_id(81),pg_temp.reply_id(11),'${prefix}-pub',now(),repeat('1',64));
 insert into app.people(id,first_name,last_name,full_name) select pg_temp.reply_id(n),'Synthetic','Candidate '||n,'Synthetic Candidate '||n from generate_series(101,102)n;
 insert into app.person_identifiers(person_id,kind,provider_connection_id,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) select pg_temp.reply_id(n),'linkedin_url',pg_temp.reply_id(41),'https://www.linkedin.com/in/${prefix}-candidate-'||n||'/','linkedin.com/in/${prefix}-candidate-'||n,true,now(),now() from generate_series(101,102)n;
 create temp table reply_candidates(person_id uuid,candidacy_id uuid,membership_id uuid);
 insert into reply_candidates(person_id,membership_id) select pg_temp.reply_id(n),pg_temp.reply_id(n+10) from generate_series(101,102)n;
 update reply_candidates fixture set candidacy_id=opened.candidacy_id from(select fixture.person_id,result.candidacy_id from reply_candidates fixture cross join lateral private.open_candidacy(pg_temp.reply_id(31),fixture.person_id,'system',null,null,null,null,'reply_fixture',null,now(),null,null) result) opened where opened.person_id=fixture.person_id;
 select result.outcome from reply_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.reply_id(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
 insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at) select membership_id,pg_temp.reply_id(71),pg_temp.reply_id(81),pg_temp.reply_id(91),candidacy_id,pg_temp.reply_id(31),person_id,'linkedin_only',now(),now(),now() from reply_candidates;
 select result.outcome from reply_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.reply_id(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
 select private.attach_client_linkedin_sender(pg_temp.reply_id(11),pg_temp.reply_id(1),pg_temp.reply_id(21),pg_temp.reply_id(31),pg_temp.reply_id(61),'',0,'${prefix}-attach',pg_temp.reply_id(901));
 create temp table reply_copy(version_id uuid,context_id uuid);
 insert into reply_copy(version_id) select (private.save_linkedin_sequence(pg_temp.reply_id(11),pg_temp.reply_id(1),pg_temp.reply_id(31),1,null,'Hello','Synthetic role',null,'${prefix}-copy',pg_temp.reply_id(901))->>'versionId')::uuid;
 update reply_copy set context_id=(private.load_linkedin_sequence(pg_temp.reply_id(11),pg_temp.reply_id(1),pg_temp.reply_id(31))#>>'{snapshot,sender,id}')::uuid;
 select private.review_linkedin_sequence(pg_temp.reply_id(11),pg_temp.reply_id(1),pg_temp.reply_id(31),version_id,2,context_id) from reply_copy;
 select private.activate_linkedin_role(pg_temp.reply_id(11),pg_temp.reply_id(1),pg_temp.reply_id(31),version_id,context_id,3,'${prefix}-activate',pg_temp.reply_id(901)) from reply_copy;
 insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.reply_id(32),pg_temp.reply_id(21),'Synthetic second role','active','UTC',pg_temp.reply_id(11));
 insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.reply_id(72),pg_temp.reply_id(21),pg_temp.reply_id(32),pg_temp.reply_id(11));
 insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values(pg_temp.reply_id(82),pg_temp.reply_id(72),pg_temp.reply_id(21),1,1,pg_temp.reply_id(11),'cpl_edited',repeat('2',64));
 insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values(pg_temp.reply_id(82),1,0,'Synthetic email','<p>Synthetic email.</p>','[]'),(pg_temp.reply_id(82),2,3,null,'<p>Synthetic followup.</p>','[]');
 update app.campaigns set current_version_id=pg_temp.reply_id(82) where id=pg_temp.reply_id(72);
 insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash) values(pg_temp.reply_id(92),pg_temp.reply_id(72),pg_temp.reply_id(82),pg_temp.reply_id(11),'${prefix}-pub-b',now(),repeat('2',64));
 create temp table reply_second(candidacy_id uuid);
 insert into reply_second select result.candidacy_id from private.open_candidacy(pg_temp.reply_id(32),pg_temp.reply_id(101),'system',null,null,null,null,'reply_fixture',null,now(),null,null) result;
 select result.outcome from reply_second fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.reply_id(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
 insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at) select pg_temp.reply_id(113),pg_temp.reply_id(72),pg_temp.reply_id(82),pg_temp.reply_id(92),candidacy_id,pg_temp.reply_id(32),pg_temp.reply_id(101),'linkedin_only',now(),now(),now() from reply_second;
 select result.outcome from reply_second fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.reply_id(11),null,null,null,'campaign_membership',pg_temp.reply_id(113),null,null,now(),null,null,null) result;
 select private.attach_client_linkedin_sender(pg_temp.reply_id(11),pg_temp.reply_id(1),pg_temp.reply_id(21),pg_temp.reply_id(32),pg_temp.reply_id(61),'',0,'${prefix}-attach-b',pg_temp.reply_id(902));
 create temp table reply_second_copy(version_id uuid,context_id uuid);
 insert into reply_second_copy(version_id) select (private.save_linkedin_sequence(pg_temp.reply_id(11),pg_temp.reply_id(1),pg_temp.reply_id(32),1,null,'Hello','Synthetic second role',null,'${prefix}-copy-b',pg_temp.reply_id(902))->>'versionId')::uuid;
 update reply_second_copy set context_id=(private.load_linkedin_sequence(pg_temp.reply_id(11),pg_temp.reply_id(1),pg_temp.reply_id(32))#>>'{snapshot,sender,id}')::uuid;
 select private.review_linkedin_sequence(pg_temp.reply_id(11),pg_temp.reply_id(1),pg_temp.reply_id(32),version_id,2,context_id) from reply_second_copy;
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
async function count(owner: Client, query: string, values: readonly unknown[]) {
  const result = await owner.query<{ count: number }>(query, [...values]);
  const value = result.rows[0]?.count;
  if (typeof value !== "number") throw new Error(failureMessage);
  return value;
}
const reduceSql =
  "select private.reduce_linkedin_inbound_observation($1::uuid) as value";
const resolveSql =
  "select private.resolve_linkedin_reply_quarantine($1::uuid,$2::uuid,$3::uuid,'link',$4::uuid,null,1,$5::uuid,$6::uuid) as value";
async function execute(connectionString: string) {
  const prefix = randomUUID().slice(0, 8);
  const workspace = String(Number.parseInt(prefix, 16) + 1000000000);
  const id = (n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const owner = client(connectionString, "linkedin-reply-owner"),
    observer = client(connectionString, "linkedin-reply-observer"),
    left = client(localWorkerDatabaseUrl, "linkedin-reply-left"),
    right = client(localWorkerDatabaseUrl, "linkedin-reply-right"),
    memberLeft = client(localWebDatabaseUrl, "linkedin-reply-member-left"),
    memberRight = client(localWebDatabaseUrl, "linkedin-reply-member-right");
  const clients = [owner, observer, left, right, memberLeft, memberRight];
  try {
    await Promise.all(clients.map((target) => target.connect()));
    currentCheck = "fixture";
    await owner.query(createLinkedInReplyCaptureFixtureSql(prefix, workspace));
    const admitted = await invoke(
      left,
      "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
      [id(111), randomUUID()],
    );
    assert.equal(admitted.outcome, "admitted");
    const enrollmentId = text(admitted.enrollmentId);
    const stageRequest = await invoke(
      left,
      "select private.request_linkedin_stage_for_enrollment($1::uuid,'invite',$2::uuid) as value",
      [enrollmentId, randomUUID()],
    );
    assert.equal(stageRequest.outcome, "accepted");
    const stageId = text(stageRequest.stageId);
    const participation = await invoke(
      left,
      "select private.ensure_linkedin_stage_participation($1::uuid,$2::uuid,$3::uuid) as value",
      [enrollmentId, stageId, randomUUID()],
    );
    const participationId = text(
      record(participation.participation).participationId,
    );
    await owner.query("begin;set local role provena_migrator");
    await owner.query(
      "update app.linkedin_campaign_stages set provider_list_id='100',provider_campaign_id='200' where id=$1",
      [stageId],
    );
    await owner.query("commit");
    await owner.query("begin;set local role provena_migrator");
    await owner.query(
      "update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=pg_catalog.clock_timestamp()-interval '1 hour',actual_sent_at=pg_catalog.clock_timestamp()-interval '1 hour' where sequence_enrollment_id=$1 and kind='request'",
      [enrollmentId],
    );
    await owner.query("commit");
    const discovery = await invoke(
      left,
      "select private.claim_linkedin_inbox_poll($1::text) as value",
      [workspace],
    );
    assert.equal(discovery.outcome, "claimed");
    const pollId = text(discovery.pollId);
    const conversation = {
      conversationId: `thread-${prefix}`,
      senderAccountId: discovery.providerAccountId,
      profileUrl: discovery.profileUrl,
      lastMessageAt: null,
      reportedTotalMessages: 1,
    };
    assert.equal(
      (
        await invoke(
          left,
          "select private.settle_linkedin_inbox_discovery($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value",
          [
            discovery.pollId,
            discovery.claimToken,
            discovery.generation,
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
    // Message times derive from the database boundary, never this host clock.
    const boundary = Date.parse(text(discovery.historyStartAt));
    let offset = 0;
    const message = (name: string) => ({
      messageId: `${name}-${prefix}`,
      occurredAt: new Date(boundary + ++offset * 1000).toISOString(),
      direction: "unknown",
      senderMarker: "CANDIDATE",
      body: "Synthetic candidate reply.",
      subject: null,
      postLink: null,
      isInMail: false,
      kind: "text",
      providerType: null,
    });
    const claimThread = async () => {
      await owner.query("begin;set local role provena_migrator");
      await owner.query(
        "update app.linkedin_inbox_polls set next_poll_at=case when id=$1 then pg_catalog.clock_timestamp()-interval '1 minute' else pg_catalog.clock_timestamp()+interval '1 day' end where company_id=$2",
        [pollId, id(21)],
      );
      await owner.query(
        "update app.linkedin_company_workspaces set inbox_read_admissions_at='{}' where provider_workspace_id=$1",
        [workspace],
      );
      await owner.query("commit");
      const claim = await invoke(
        left,
        "select private.claim_linkedin_inbox_poll($1::text) as value",
        [workspace],
      );
      assert.equal(claim.mode, "thread");
      assert.equal(claim.pollId, pollId);
      return claim;
    };
    const settle = (
      target: Client,
      claim: Record<string, unknown>,
      messages: readonly Record<string, unknown>[],
    ) =>
      invoke(
        target,
        "select private.settle_linkedin_inbox_thread($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value",
        [
          claim.pollId,
          claim.claimToken,
          claim.generation,
          JSON.stringify({
            conversation: {
              ...conversation,
              reportedTotalMessages: messages.length,
            },
            messages,
            sourceMessageCount: messages.length,
            excludedBeforeBoundaryCount: 0,
            boundaryAmbiguousCount: 0,
            historyCoverage: "reported_count_matches",
          }),
        ],
      );
    const observe = async (...names: string[]) =>
      assert.equal(
        (await settle(left, await claimThread(), names.map(message))).outcome,
        "held",
      );
    const lockPoll = () =>
      owner.query(
        "select 1 from app.linkedin_inbox_polls where id=$1 for update",
        [pollId],
      );
    const reduce = (target: Client) =>
      invoke(target, reduceSql, [randomUUID()]);
    const drain = async () => {
      for (let step = 0; step < 25; step++)
        if ((await reduce(left)).outcome === "idle") return;
      throw new Error(failureMessage);
    };
    const settled = async () => {
      const result = await owner.query<{ observed: number; disposed: number }>(
        "select count(*)::integer as observed,count(disposition.observation_id)::integer as disposed from app.linkedin_message_observations observation left join app.linkedin_inbound_dispositions disposition on disposition.observation_id=observation.id where observation.poll_id=$1",
        [pollId],
      );
      const row = result.rows[0];
      assert.ok(row);
      assert.equal(row.disposed, row.observed);
      return row.observed;
    };

    currentCheck = "parallel-reducers";
    await observe("a", "b");
    const reduced = await race(
      owner,
      observer,
      left,
      right,
      lockPoll,
      () => reduce(left),
      () => reduce(right),
    );
    assert.deepEqual(
      reduced.map(
        (row) => `${String(row.disposition)}:${String(row.reasonCode)}`,
      ),
      ["quarantined:direction_unproven", "quarantined:direction_unproven"],
    );
    assert.notEqual(reduced[0]?.observationId, reduced[1]?.observationId);
    assert.equal((await reduce(left)).outcome, "idle");
    assert.equal(await settled(), 2);
    console.log(
      "LinkedIn reply capture concurrency: check=parallel-reducers passed.",
    );
    const [firstObservation, secondObservation] = reduced.map((row) =>
      text(row.observationId),
    );

    currentCheck = "reducer-versus-settlement";
    await observe("c");
    const pending = await claimThread();
    const [settledReduce, settledPage] = await race(
      owner,
      observer,
      left,
      right,
      lockPoll,
      () => reduce(left),
      () => settle(right, pending, [message("d")]),
    );
    assert.equal(settledReduce.outcome, "reduced");
    assert.equal(settledPage.outcome, "held");
    assert.equal(settledPage.observationsCreated, 1);
    await drain();
    assert.equal(await settled(), 4);
    console.log(
      "LinkedIn reply capture concurrency: check=reducer-versus-settlement passed.",
    );

    currentCheck = "reducer-versus-control-claim";
    await observe("e");
    const [claimReduce, controlClaim] = await race(
      owner,
      observer,
      left,
      right,
      async () => {
        await owner.query(
          "select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||$1::text,0))",
          [id(31)],
        );
        await lockPoll();
      },
      () => reduce(left),
      () =>
        invoke(
          right,
          "select private.claim_linkedin_control_executions(10,$1::uuid,300) as value",
          [randomUUID()],
        ),
    );
    assert.equal(claimReduce.outcome, "reduced");
    assert.equal(controlClaim.outcome, "claimed");
    assert.equal(
      (
        await invoke(
          right,
          "select private.claim_linkedin_control_executions(10,$1::uuid,300) as value",
          [randomUUID()],
        )
      ).outcome,
      "claimed",
    );
    assert.equal(
      await count(
        owner,
        "select count(*)::integer as count from app.linkedin_control_intents intent where intent.role_id=$1 and intent.kind='stop' and not exists(select 1 from app.linkedin_control_execution_intents link where link.intent_id=intent.id)",
        [id(31)],
      ),
      0,
    );
    console.log(
      "LinkedIn reply capture concurrency: check=reducer-versus-control-claim passed.",
    );

    currentCheck = "duplicate-link";
    const linked = await race(
      owner,
      observer,
      memberLeft,
      memberRight,
      lockPoll,
      () =>
        invoke(memberLeft, resolveSql, [
          id(11),
          id(1),
          firstObservation,
          enrollmentId,
          randomUUID(),
          randomUUID(),
        ]),
      () =>
        invoke(memberRight, resolveSql, [
          id(11),
          id(1),
          firstObservation,
          enrollmentId,
          randomUUID(),
          randomUUID(),
        ]),
    );
    assert.deepEqual(linked.map((row) => row.outcome).sort(), [
      "already_resolved",
      "resolved",
    ]);
    assert.equal(
      await count(
        owner,
        "select count(*)::integer as count from app.messages where company_id=$1 and channel='linkedin' and direction='inbound'",
        [id(21)],
      ),
      1,
    );
    console.log(
      "LinkedIn reply capture concurrency: check=duplicate-link passed.",
    );

    currentCheck = "link-versus-manual-stop";
    const status = await owner.query<{ status: string }>(
      "select status::text as status from app.sequence_enrollments where id=$1",
      [enrollmentId],
    );
    const expectedStatus = text(status.rows[0]?.status);
    const [stopped, resolved] = await race(
      owner,
      observer,
      memberLeft,
      memberRight,
      () =>
        owner.query(
          "select 1 from app.sequence_enrollments where id=$1 for update",
          [enrollmentId],
        ),
      () =>
        invoke(
          memberLeft,
          "select private.stop_linkedin_enrollment($1::uuid,$2::uuid,$3::jsonb) as value",
          [
            id(11),
            id(1),
            JSON.stringify({
              companyId: id(21),
              roleId: id(31),
              enrollmentId,
              expectedStatus,
              idempotencyKey: randomUUID(),
              correlationId: randomUUID(),
            }),
          ],
        ),
      () =>
        invoke(memberRight, resolveSql, [
          id(11),
          id(1),
          secondObservation,
          enrollmentId,
          randomUUID(),
          randomUUID(),
        ]),
    );
    assert.equal(resolved?.outcome, "resolved");
    assert.ok(["stopping", "conflict"].includes(text(stopped?.outcome)));
    assert.equal(
      await count(
        owner,
        "select count(*)::integer as count from app.linkedin_enrollment_actions where sequence_enrollment_id=$1 and kind in ('request','message') and state in ('waiting','ready')",
        [enrollmentId],
      ),
      0,
    );
    console.log(
      "LinkedIn reply capture concurrency: check=link-versus-manual-stop passed.",
    );

    const heldReduce = async (name: string) => {
      await observe(name);
      return () => reduce(left);
    };

    currentCheck = "reducer-versus-admission";
    const [admissionReduce, secondAdmission] = await serializedAfter(
      left,
      observer,
      right,
      await heldReduce("h"),
      () =>
        invoke(
          right,
          "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
          [id(112), randomUUID()],
        ),
    );
    assert.equal(admissionReduce.outcome, "reduced");
    assert.equal(secondAdmission.outcome, "admitted");
    assert.equal(await settled(), 6);
    console.log(
      "LinkedIn reply capture concurrency: check=reducer-versus-admission passed.",
    );

    currentCheck = "reducer-versus-delivery-subject";
    const [subjectReduce, subject] = await serializedAfter(
      left,
      observer,
      right,
      await heldReduce("i"),
      () =>
        invoke(
          right,
          "select private.ensure_linkedin_delivery_effect_subject('import',$1::uuid,array[$2::uuid],$3::uuid) as value",
          [stageId, participationId, randomUUID()],
        ),
    );
    assert.equal(subjectReduce.outcome, "reduced");
    // A pending quarantine on this recipient refuses any later positive import.
    assert.equal(subject.outcome, "not_ready");
    assert.equal(await settled(), 7);
    console.log(
      "LinkedIn reply capture concurrency: check=reducer-versus-delivery-subject passed.",
    );

    currentCheck = "reducer-versus-resume";
    const [resumeReduce, resumed] = await serializedAfter(
      left,
      observer,
      memberRight,
      await heldReduce("j"),
      () =>
        invoke(
          memberRight,
          "select private.resume_linkedin_role($1::uuid,$2::uuid,$3::jsonb) as value",
          [
            id(11),
            id(1),
            JSON.stringify({
              companyId: id(21),
              roleId: id(31),
              expectedGeneration: 1,
              reviewFingerprint: "0".repeat(64),
              idempotencyKey: randomUUID(),
              correlationId: randomUUID(),
            }),
          ],
        ),
    );
    assert.equal(resumeReduce.outcome, "reduced");
    assert.equal(typeof resumed.outcome, "string");
    assert.notEqual(resumed.outcome, "resumed");
    assert.equal(await settled(), 8);
    console.log(
      "LinkedIn reply capture concurrency: check=reducer-versus-resume passed.",
    );

    currentCheck = "reducer-versus-contesting-poll";
    const reduceContested = await heldReduce("k");
    // A second Role of the same Person and sender has managed contact but no
    // inbox poll yet; the claim inserts that poll while a reduction holds it.
    await owner.query("begin;set local role provena_migrator");
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,status,provider_connection_id,idempotency_key,company_id,linkedin_version_id,linkedin_sender_context_id,linkedin_sender_account_id,linkedin_review_id,linkedin_rendering_json,linkedin_profile_url,linkedin_first_eligible_at,linkedin_queue_entered_at,completed_at)
       select $1::uuid,membership.id,null,membership.candidacy_id,source.person_id,'linkedin','completed_no_response',source.provider_connection_id,$2::text,source.company_id,state.current_version_id,state.current_sender_context_id,source.linkedin_sender_account_id,state.reviewed_id,
         source.linkedin_rendering_json,source.linkedin_profile_url,source.linkedin_first_eligible_at,source.linkedin_queue_entered_at,pg_catalog.clock_timestamp()
       from app.sequence_enrollments source join app.campaign_memberships membership on membership.id=$3::uuid
       join app.linkedin_sequence_states state on state.campaign_id=membership.campaign_id where source.id=$4::uuid`,
      [id(801), `${prefix}-contesting`, id(113), enrollmentId],
    );
    await owner.query(
      "insert into app.linkedin_enrollment_actions(sequence_enrollment_id,kind,state,provider_attempted_at,actual_sent_at) select $1::uuid,'request','confirmed',history_start_at+interval '500 milliseconds',history_start_at+interval '500 milliseconds' from app.linkedin_inbox_polls where id=$2",
      [id(801), pollId],
    );
    await owner.query(
      "update app.linkedin_company_workspaces set inbox_read_admissions_at='{}' where provider_workspace_id=$1",
      [workspace],
    );
    await owner.query("commit");
    const [contestReduce, contestClaim] = await serializedAfter(
      left,
      observer,
      right,
      reduceContested,
      () =>
        invoke(
          right,
          "select private.claim_linkedin_inbox_poll($1::text) as value",
          [workspace],
        ),
    );
    assert.equal(
      `${String(contestReduce.disposition)}:${String(contestReduce.reasonCode)}`,
      "quarantined:thread_contested",
    );
    assert.equal(typeof contestClaim.outcome, "string");
    // A fresh poll always starts in discovery; it never inherits the thread.
    assert.equal(
      await count(
        owner,
        "select count(*)::integer as count from app.linkedin_inbox_polls where enrollment_id=$1 and mode='discovery' and conversation_id is null",
        [id(801)],
      ),
      1,
    );
    assert.equal(
      await count(
        owner,
        "select count(distinct sequence_enrollment_id)::integer as count from app.linkedin_control_intents where source_key='quarantine:'||$1",
        [text(contestReduce.observationId)],
      ),
      2,
    );
    assert.equal(await settled(), 9);
    console.log(
      "LinkedIn reply capture concurrency: check=reducer-versus-contesting-poll passed.",
    );

    currentCheck = "reducer-versus-suppression";
    await observe("f");
    const [suppressionReduce, suppression] = await race(
      owner,
      observer,
      left,
      memberRight,
      () =>
        owner.query("select 1 from app.companies where id=$1 for update", [
          id(21),
        ]),
      () => reduce(left),
      async () => {
        const result = await memberRight.query<{ outcome: string }>(
          "select outcome from private.apply_company_suppression($1::uuid,$2::uuid,$3::uuid,'Synthetic reply race Person','manual','manual',$4::jsonb,pg_catalog.clock_timestamp(),$5::uuid)",
          [
            id(11),
            id(1),
            id(21),
            JSON.stringify([
              {
                kind: "linkedin_url",
                rawValue: `https://www.linkedin.com/in/${prefix}-candidate-101/`,
                normalizedValue: `linkedin.com/in/${prefix}-candidate-101`,
              },
            ]),
            randomUUID(),
          ],
        );
        return record(result.rows[0]);
      },
    );
    assert.equal(suppressionReduce.outcome, "reduced");
    assert.equal(suppression.outcome, "created");
    assert.equal(await settled(), 10);
    console.log(
      "LinkedIn reply capture concurrency: check=reducer-versus-suppression passed.",
    );

    currentCheck = "reducer-versus-role-archive";
    await observe("g");
    const [archiveReduce, archived] = await race(
      owner,
      observer,
      left,
      memberRight,
      () =>
        owner.query("select 1 from app.roles where id=$1 for update", [id(31)]),
      () => reduce(left),
      async () => {
        const result = await memberRight.query<{ outcome: string }>(
          "select outcome from private.archive_role($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
          [id(11), id(1), id(31), randomUUID()],
        );
        return record(result.rows[0]);
      },
    );
    assert.equal(archiveReduce.outcome, "reduced");
    assert.equal(typeof archived.outcome, "string");
    assert.equal(await settled(), 11);
    assert.equal(
      await count(
        owner,
        "select count(*)::integer as count from app.linkedin_enrollment_actions where sequence_enrollment_id=$1 and kind in ('request','message') and state in ('waiting','ready')",
        [enrollmentId],
      ),
      0,
    );
    console.log(
      "LinkedIn reply capture concurrency: check=reducer-versus-role-archive passed.",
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
export async function verifyLocalLinkedInReplyCaptureConcurrency(): Promise<void> {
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
export function parseLinkedInReplyCaptureConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    new Set(arguments_).size === 2 &&
    arguments_.includes("--database-port=54322") &&
    arguments_.includes("--confirm-disposable-local")
  );
}
export async function runLocalLinkedInReplyCaptureConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseLinkedInReplyCaptureConcurrencyArguments(arguments_)) {
    console.error(
      "Usage: pnpm test:linkedin-reply-capture-concurrency-foundation --database-port=54322 --confirm-disposable-local",
    );
    return 2;
  }
  try {
    await verifyLocalLinkedInReplyCaptureConcurrency();
    console.log(
      "Local LinkedIn reply capture concurrency verification passed.",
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
  void runLocalLinkedInReplyCaptureConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
