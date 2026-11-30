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
import { createLinkedInConcurrencyFixtureSql } from "./verify-linkedin-inbox-concurrency.js";

const failureMessage =
  "Local LinkedIn delivery concurrency verification failed.";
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
function claims(value: Record<string, unknown>): Record<string, unknown>[] {
  assert.equal(value.outcome, "claimed");
  if (!Array.isArray(value.claims)) throw new Error(failureMessage);
  return value.claims.map(record);
}
async function pid(target: Client): Promise<number> {
  const result = await target.query<{ pid: number }>(
    "select pg_catalog.pg_backend_pid() as pid",
  );
  const value = result.rows[0]?.pid;
  if (typeof value !== "number") throw new Error(failureMessage);
  return value;
}
/** Time-bounded barrier: the contender must be waiting on a lock another
 * backend holds before the holder commits. */
async function blocked(observer: Client, backend: number) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const result = await observer.query<{ blocked: boolean }>(
      "select cardinality(pg_catalog.pg_blocking_pids($1::integer))>0 as blocked",
      [backend],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Expected database barrier was not observed.");
}
/** The first operation runs inside an open transaction on `holder`, whose
 * login (or `set local role`) has the door's real runtime role; the contender
 * must then wait on it before the holder commits. */
async function serializedAfter(
  holder: Client,
  observer: Client,
  contender: Client,
  first: () => Promise<Record<string, unknown>>,
  second: () => Promise<Record<string, unknown>>,
  holderRole?: string,
): Promise<readonly [Record<string, unknown>, Record<string, unknown>]> {
  await holder.query("begin");
  let pending: Promise<Record<string, unknown>> | undefined;
  try {
    if (holderRole !== undefined)
      await holder.query(`set local role ${holderRole}`);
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
async function asOperator(
  owner: Client,
  query: string,
  values: readonly unknown[],
): Promise<Record<string, unknown>> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_release_operator");
    const result = await invoke(owner, query, values);
    await owner.query("commit");
    return result;
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}

const claimSql =
  "select private.claim_linkedin_delivery_slots($1::integer,$2::uuid,120,$3::text) as value";
const admitSql =
  "select private.admit_linkedin_delivery_effect($1::uuid,$2::uuid,$3::bigint,$4::uuid) as value";
const markSql =
  "select private.mark_linkedin_delivery_dispatching($1::uuid,$2::uuid,$3::bigint,$4::uuid,$5::text) as value";
const recordSql =
  "select private.record_linkedin_delivery_result($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value";
const authorizeSql =
  "select private.authorize_linkedin_delivery($1::text,$2::uuid,$3::uuid,null,array['invite_import','invite_start','message_import']::text[],'{}'::uuid[],now()-interval '1 minute',now()+interval '12 hours',$4::text,$5::uuid,$6::uuid,$7::uuid) as value";
const credential = "a".repeat(64);
function text(value: unknown): string {
  if (typeof value !== "string") throw new Error(failureMessage);
  return value;
}

function fence(claim: Record<string, unknown>) {
  return [
    claim.dispatchId,
    claim.claimToken,
    claim.claimGeneration,
    claim.subjectId,
  ] as const;
}

async function execute(connectionString: string): Promise<void> {
  const prefix = randomUUID().slice(0, 8);
  const workspace = String(Number.parseInt(prefix, 16) + 1000000000);
  const id = (n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const owner = client(connectionString, "linkedin-delivery-owner"),
    observer = client(connectionString, "linkedin-delivery-observer"),
    worker = client(localWorkerDatabaseUrl, "linkedin-delivery-worker"),
    rival = client(localWorkerDatabaseUrl, "linkedin-delivery-rival"),
    inbox = client(localWorkerDatabaseUrl, "linkedin-delivery-inbox"),
    member = client(localWebDatabaseUrl, "linkedin-delivery-member");
  const clients = [owner, observer, worker, rival, inbox, member];
  let policyChanged = false;
  const ours = (items: readonly Record<string, unknown>[]) =>
    items.filter((item) => item.companyId === id(21));
  try {
    await Promise.all(clients.map((target) => target.connect()));
    currentCheck = "fixture";
    await owner.query(createLinkedInConcurrencyFixtureSql(prefix, workspace));
    const enrollments: string[] = [];
    for (const membership of [111, 112]) {
      const admitted = await invoke(
        worker,
        "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
        [id(membership), randomUUID()],
      );
      assert.equal(admitted.outcome, "admitted");
      enrollments.push(String(admitted.enrollmentId));
    }
    const stage = await invoke(
      worker,
      "select private.request_linkedin_stage_for_enrollment($1::uuid,'invite',$2::uuid) as value",
      [enrollments[0], randomUUID()],
    );
    assert.equal(stage.outcome, "accepted");
    await owner.query("begin;set local role provena_migrator");
    // Calendar-verified preparation is proven elsewhere; the owner settles
    // the stage prepared and opens the window so the lane is hour-independent.
    await owner.query(
      "update app.linkedin_campaign_stages set provider_list_id='100',provider_campaign_id='200',status='prepared',claim_token=null,lease_expires_at=null where company_id=$1",
      [id(21)],
    );
    await owner.query(
      "update app.linkedin_delivery_policy set window_start_minute=0,window_end_minute=1440",
    );
    await owner.query("commit");
    policyChanged = true;
    const evidence = await asOperator(
      owner,
      "select private.record_linkedin_delivery_capability_evidence($1::uuid,$2::text,$3::text,$4::text,array['acceptance_timestamp','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour']::text[],now()+interval '1 day',$5::uuid,$6::uuid,$7::uuid) as value",
      [
        id(41),
        workspace,
        credential,
        "e".repeat(64),
        id(11),
        randomUUID(),
        randomUUID(),
      ],
    );
    assert.equal(evidence.outcome, "recorded");
    const grant = await asOperator(owner, authorizeSql, [
      workspace,
      id(51),
      id(21),
      "c".repeat(64),
      id(11),
      randomUUID(),
      randomUUID(),
    ]);
    assert.equal(grant.outcome, "authorized");

    const owned = async (query: string, values: readonly unknown[]) => {
      await owner.query("begin;set local role provena_migrator");
      try {
        await owner.query(query, [...values]);
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback");
        throw error;
      }
    };
    const count = async (query: string, values: readonly unknown[]) => {
      const result = await owner.query<{ count: number }>(query, [...values]);
      const value = result.rows[0]?.count;
      if (typeof value !== "number") throw new Error(failureMessage);
      return value;
    };
    const claimRun = (target: Client, limit: number) =>
      invoke(target, claimSql, [limit, randomUUID(), credential]);

    currentCheck = "two_claimers";
    // A rival claimer waits on the first claimer's Role fences, then sees its
    // claim and takes only capacity that is still free.
    const [firstRun, rivalRun] = await serializedAfter(
      worker,
      observer,
      rival,
      () => claimRun(worker, 1),
      () => claimRun(rival, 5),
    );
    const first = ours(claims(firstRun));
    const rivalClaims = ours(claims(rivalRun));
    assert.equal(first.length, 1);
    assert.equal(rivalClaims.length, 1);
    const claim = first[0];
    const rivalClaim = rivalClaims[0];
    if (claim === undefined || rivalClaim === undefined)
      throw new Error(failureMessage);
    assert.notEqual(rivalClaim.enrollmentId, claim.enrollmentId);
    const budget = await owner.query<{ consumed: number }>(
      "select consumed from app.linkedin_sender_action_budgets where physical_sender_id=$1 and action_kind='invite'",
      [id(51)],
    );
    assert.equal(budget.rows[0]?.consumed, 2);
    // The rival's import is returned unsent so later checks own the queue.
    assert.equal(
      (
        await invoke(worker, recordSql, [
          rivalClaim.dispatchId,
          rivalClaim.claimToken,
          rivalClaim.claimGeneration,
          JSON.stringify({
            kind: "not_dispatched",
            errorCode: "synthetic_hold",
          }),
        ])
      ).outcome,
      "recorded",
    );
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);

    currentCheck = "revocation_vs_mark";
    assert.equal(
      (await invoke(worker, admitSql, [...fence(claim)])).outcome,
      "admitted",
    );
    const [revoked, refused] = await serializedAfter(
      owner,
      observer,
      rival,
      () =>
        invoke(
          owner,
          "select private.revoke_linkedin_delivery_authorization($1::uuid,'consent_withdrawn',$2::uuid,$3::uuid,$4::uuid) as value",
          [grant.authorizationId, id(11), randomUUID(), randomUUID()],
        ),
      () => invoke(rival, markSql, [...fence(claim), credential]),
      "provena_release_operator",
    );
    assert.equal(revoked.outcome, "revoked");
    assert.deepEqual(refused, {
      outcome: "refused",
      code: "authority_revoked",
    });
    const unsent = await owner.query<{ state: string; marked: boolean }>(
      "select state,possible_dispatch_at is not null as marked from app.linkedin_delivery_dispatches where id=$1",
      [claim.dispatchId],
    );
    assert.deepEqual(unsent.rows[0], { state: "refused", marked: false });
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);
    const regrant = await asOperator(owner, authorizeSql, [
      workspace,
      id(51),
      id(21),
      "d".repeat(64),
      id(11),
      randomUUID(),
      randomUUID(),
    ]);
    assert.equal(regrant.outcome, "authorized");

    currentCheck = "budget_contention";
    // One invitation of today's cap remains. Two claimers compete for it: the
    // second waits on the first's fences and then finds the cap spent.
    await owned(
      "update app.linkedin_sender_action_budgets set consumed=cap+refunded-1 where physical_sender_id=$1 and action_kind='invite' and budget_day=private.linkedin_budget_day(pg_catalog.clock_timestamp())",
      [id(51)],
    );
    const admissionsSql =
      "select count(*)::integer as count from app.linkedin_action_admissions where physical_sender_id=$1 and action_kind='invite'";
    const admissionsBefore = await count(admissionsSql, [id(51)]);
    const [lastRun, exhaustedRun] = await serializedAfter(
      worker,
      observer,
      rival,
      () => claimRun(worker, 5),
      () => claimRun(rival, 5),
    );
    const last = ours(claims(lastRun));
    assert.equal(last.length, 1);
    assert.equal(ours(claims(exhaustedRun)).length, 0);
    assert.equal(await count(admissionsSql, [id(51)]), admissionsBefore + 1);
    assert.equal(
      await count(
        "select (consumed-refunded-cap)::integer as count from app.linkedin_sender_action_budgets where physical_sender_id=$1 and action_kind='invite' order by budget_day desc limit 1",
        [id(51)],
      ),
      0,
    );
    const imported = last[0];
    if (imported === undefined) throw new Error(failureMessage);
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);

    currentCheck = "mark_vs_reply_capture";
    // The other candidate accepted: their invitation was sent, so their inbox
    // is polled and their message is due. An inbound message persisted first
    // makes the waiting mark refuse; the message is never sent after it.
    const contacted = enrollments.find(
      (enrollment) => enrollment !== imported.enrollmentId,
    );
    if (contacted === undefined) throw new Error(failureMessage);
    await owned(
      "update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=pg_catalog.clock_timestamp()-interval '1 hour',actual_sent_at=pg_catalog.clock_timestamp()-interval '1 hour' where sequence_enrollment_id=$1 and kind='request'",
      [contacted],
    );
    await owned(
      "update app.linkedin_enrollment_actions set state=case kind when 'acceptance' then 'confirmed' else 'ready' end,observed_at=case kind when 'acceptance' then pg_catalog.clock_timestamp()-interval '30 minutes' else observed_at end,eligible_at=case kind when 'message' then pg_catalog.clock_timestamp()-interval '1 minute' else eligible_at end where sequence_enrollment_id=$1 and kind in ('acceptance','message')",
      [contacted],
    );
    const messageStage = await invoke(
      worker,
      "select private.request_linkedin_stage_for_enrollment($1::uuid,'message',$2::uuid) as value",
      [contacted, randomUUID()],
    );
    assert.equal(messageStage.outcome, "accepted");
    await owned(
      "update app.linkedin_campaign_stages set provider_list_id='102',provider_campaign_id='202',status='prepared',claim_token=null,lease_expires_at=null where id=$1",
      [text(messageStage.stageId)],
    );
    const discovery = await invoke(
      inbox,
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
          inbox,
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
    const message = ours(claims(await claimRun(worker, 5)));
    assert.equal(message.length, 1);
    const continuation = message[0];
    if (continuation === undefined || continuation.stage !== "message")
      throw new Error(failureMessage);
    assert.equal(continuation.enrollmentId, contacted);
    assert.equal(
      (await invoke(worker, admitSql, [...fence(continuation)])).outcome,
      "admitted",
    );
    await owned(
      "update app.linkedin_inbox_polls set next_poll_at=case when id=$1 then pg_catalog.clock_timestamp()-interval '1 minute' else pg_catalog.clock_timestamp()+interval '1 day' end where company_id=$2",
      [pollId, id(21)],
    );
    await owned(
      "update app.linkedin_company_workspaces set inbox_read_admissions_at='{}' where provider_workspace_id=$1",
      [workspace],
    );
    const thread = await invoke(
      inbox,
      "select private.claim_linkedin_inbox_poll($1::text) as value",
      [workspace],
    );
    assert.equal(thread.mode, "thread");
    assert.equal(thread.pollId, pollId);
    // Message times derive from the database boundary, never this host clock.
    const boundary = Date.parse(text(discovery.historyStartAt));
    const [captured, markAfterCapture] = await serializedAfter(
      inbox,
      observer,
      rival,
      () =>
        invoke(
          inbox,
          "select private.settle_linkedin_inbox_thread($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value",
          [
            thread.pollId,
            thread.claimToken,
            thread.generation,
            JSON.stringify({
              conversation,
              messages: [
                {
                  messageId: `reply-${prefix}`,
                  occurredAt: new Date(boundary + 1000).toISOString(),
                  direction: "unknown",
                  senderMarker: "CANDIDATE",
                  body: "Synthetic candidate reply.",
                  subject: null,
                  postLink: null,
                  isInMail: false,
                  kind: "text",
                  providerType: null,
                },
              ],
              sourceMessageCount: 1,
              excludedBeforeBoundaryCount: 0,
              boundaryAmbiguousCount: 0,
              historyCoverage: "reported_count_matches",
            }),
          ],
        ),
      () => invoke(rival, markSql, [...fence(continuation), credential]),
    );
    assert.equal(captured.outcome, "held");
    assert.equal(markAfterCapture.outcome, "refused");
    assert.ok(
      ["inbound_received", "enrollment_stopped"].includes(
        text(markAfterCapture.code),
      ),
    );
    const messageState = await owner.query<{ state: string; marked: boolean }>(
      "select state,possible_dispatch_at is not null as marked from app.linkedin_delivery_dispatches where id=$1",
      [continuation.dispatchId],
    );
    assert.deepEqual(messageState.rows[0], { state: "refused", marked: false });
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);

    currentCheck = "skip_vs_reply_capture";
    // The claim refuses the candidate's due message (unsettled inbound) and
    // records the skip while holding the Role fence; the reduction of that
    // inbound message (reply-scope lock: Role rows, then enrollments) waits
    // and then completes. Neither deadlocks and no message is reserved.
    const [skipRun, reducedAfterSkip] = await serializedAfter(
      worker,
      observer,
      inbox,
      () => claimRun(worker, 5),
      () =>
        invoke(
          inbox,
          "select private.reduce_linkedin_inbound_observation($1::uuid) as value",
          [randomUUID()],
        ),
    );
    assert.equal(ours(claims(skipRun)).length, 0);
    assert.equal(reducedAfterSkip.outcome, "reduced");
    const skippedMessage = await owner.query<{ code: string | null }>(
      "select delivery_skip_code as code from app.linkedin_enrollment_actions where sequence_enrollment_id=$1 and kind='message'",
      [contacted],
    );
    assert.deepEqual(skippedMessage.rows[0], { code: "inbound_received" });
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);

    currentCheck = "mark_vs_reply_scope";
    // The held inbound message is quarantined, then a Member links it as the
    // candidate's reply while a mark for another candidate on the same Role is
    // open. The mark holds Role and campaign rows before any enrollment, so the
    // reply-scope lock (Role rows, then enrollments) waits instead of
    // deadlocking, and the capture completes once the mark commits.
    for (let step = 0; ; step++) {
      if (step >= 25) throw new Error(failureMessage);
      const reduced = await invoke(
        inbox,
        "select private.reduce_linkedin_inbound_observation($1::uuid) as value",
        [randomUUID()],
      );
      if (reduced.outcome === "idle") break;
    }
    const observation = await owner.query<{ id: string }>(
      "select observation.id from app.linkedin_message_observations observation join app.linkedin_inbound_dispositions disposition on disposition.observation_id=observation.id where observation.poll_id=$1 and disposition.disposition='quarantined'",
      [pollId],
    );
    const observationId = text(observation.rows[0]?.id);
    assert.equal(
      (await invoke(worker, admitSql, [...fence(imported)])).outcome,
      "admitted",
    );
    const [markedFirst, linked] = await serializedAfter(
      worker,
      observer,
      member,
      () => invoke(worker, markSql, [...fence(imported), credential]),
      () =>
        invoke(
          member,
          "select private.resolve_linkedin_reply_quarantine($1::uuid,$2::uuid,$3::uuid,'link',$4::uuid,null,1,$5::uuid,$6::uuid) as value",
          [id(11), id(1), observationId, contacted, randomUUID(), randomUUID()],
        ),
    );
    assert.deepEqual(markedFirst, { outcome: "dispatching" });
    assert.equal(linked.outcome, "resolved");
    // The captured reply's own candidate never received the message.
    assert.equal(
      await count(
        "select count(*)::integer as count from app.linkedin_delivery_dispatches dispatch where dispatch.enrollment_id=$1 and dispatch.possible_dispatch_at is not null",
        [contacted],
      ),
      0,
    );
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);

    currentCheck = "pause_vs_mark";
    // A definite retryable rejection requeues the import, which is claimed and
    // admitted again before a Role pause races its mark.
    assert.equal(
      (
        await invoke(worker, recordSql, [
          imported.dispatchId,
          imported.claimToken,
          imported.claimGeneration,
          JSON.stringify({ kind: "retryable", errorCode: "synthetic_retry" }),
        ])
      ).state,
      "queued",
    );
    await owned(
      "update app.linkedin_delivery_dispatches set next_attempt_at=pg_catalog.clock_timestamp()-interval '1 second' where id=$1",
      [imported.dispatchId],
    );
    const second = ours(claims(await claimRun(worker, 5)))[0];
    if (second === undefined || second.dispatchId !== imported.dispatchId)
      throw new Error(failureMessage);
    assert.equal(
      (await invoke(worker, admitSql, [...fence(second)])).outcome,
      "admitted",
    );
    const [paused, pauseRefused] = await serializedAfter(
      member,
      observer,
      rival,
      () =>
        invoke(
          member,
          "select private.pause_linkedin_role($1::uuid,$2::uuid,$3::jsonb) as value",
          [
            id(11),
            id(1),
            JSON.stringify({
              companyId: id(21),
              roleId: id(31),
              expectedGeneration: "1",
              idempotencyKey: randomUUID(),
              correlationId: randomUUID(),
            }),
          ],
        ),
      () => invoke(rival, markSql, [...fence(second), credential]),
    );
    assert.equal(paused.outcome, "paused");
    assert.equal(pauseRefused.outcome, "refused");
    assert.equal(pauseRefused.code, "activation_disabled");
    // Only the import marked before the retryable rejection ever carried
    // possible dispatch; the refused re-mark added none.
    assert.equal(
      await count(
        "select count(*)::integer as count from app.linkedin_delivery_dispatches where company_id=$1 and possible_dispatch_at is not null",
        [id(21)],
      ),
      1,
    );
    assert.equal(
      await count(
        "select count(*)::integer as count from app.linkedin_delivery_dispatches where id=$1 and state='refused' and attempts=1",
        [imported.dispatchId],
      ),
      1,
    );
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);
    await revokeLinkedInLaneMembers(
      connectionString,
      `-${prefix}@example.test`,
    );
  } finally {
    await owner.query("rollback").catch(() => undefined);
    if (policyChanged)
      await owner
        .query(
          "begin;set local role provena_migrator;update app.linkedin_delivery_policy set window_start_minute=540,window_end_minute=1200;commit",
        )
        .catch(() => undefined);
    await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  }
}

/** Four more synthetic candidates on the fixture Role and a second Role
 * whose contact history makes the first two fail contact policy. Runs on the
 * fixture's own connection, which holds its pg_temp helpers. */
function extraCandidatesSql(prefix: string): string {
  if (!/^[a-f0-9]{8}$/u.test(prefix)) throw new Error(failureMessage);
  return `begin;
 set local role provena_migrator;
 insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.inbox_id(32),pg_temp.inbox_id(21),'Synthetic other role','active','UTC',pg_temp.inbox_id(11));
 insert into app.people(id,first_name,last_name,full_name) select pg_temp.inbox_id(n),'Synthetic','Candidate '||n,'Synthetic Candidate '||n from generate_series(103,106)n;
 insert into app.person_identifiers(person_id,kind,provider_connection_id,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) select pg_temp.inbox_id(n),'linkedin_url',pg_temp.inbox_id(41),'https://www.linkedin.com/in/${prefix}-candidate-'||n||'/','linkedin.com/in/${prefix}-candidate-'||n,true,now(),now() from generate_series(103,106)n;
 delete from inbox_candidates;
 insert into inbox_candidates(person_id,membership_id) select pg_temp.inbox_id(n),pg_temp.inbox_id(n+10) from generate_series(103,106)n;
 update inbox_candidates fixture set candidacy_id=opened.candidacy_id from(select fixture.person_id,result.candidacy_id from inbox_candidates fixture cross join lateral private.open_candidacy(pg_temp.inbox_id(31),fixture.person_id,'system',null,null,null,null,'inbox_fixture',null,now(),null,null) result) opened where opened.person_id=fixture.person_id;
 select result.outcome from inbox_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.inbox_id(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
 insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at) select membership_id,pg_temp.inbox_id(71),pg_temp.inbox_id(81),pg_temp.inbox_id(91),candidacy_id,pg_temp.inbox_id(31),person_id,'linkedin_only',now(),now(),now() from inbox_candidates;
 select result.outcome from inbox_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.inbox_id(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
 reset role;commit;`;
}

/** Start, import and skip races on a fresh fixture. */
async function executeStartAndSkip(connectionString: string): Promise<void> {
  const prefix = randomUUID().slice(0, 8);
  const workspace = String(Number.parseInt(prefix, 16) + 1000000000);
  const id = (n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const owner = client(connectionString, "linkedin-delivery-start-owner"),
    observer = client(connectionString, "linkedin-delivery-start-observer"),
    worker = client(localWorkerDatabaseUrl, "linkedin-delivery-start-worker"),
    rival = client(localWorkerDatabaseUrl, "linkedin-delivery-start-rival"),
    member = client(localWebDatabaseUrl, "linkedin-delivery-start-member");
  const clients = [owner, observer, worker, rival, member];
  let policyChanged = false;
  const ours = (items: readonly Record<string, unknown>[]) =>
    items.filter((item) => item.companyId === id(21));
  const owned = async (query: string, values: readonly unknown[]) => {
    await owner.query("begin;set local role provena_migrator");
    try {
      await owner.query(query, [...values]);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
  };
  const count = async (query: string, values: readonly unknown[]) => {
    const result = await owner.query<{ count: number }>(query, [...values]);
    const value = result.rows[0]?.count;
    if (typeof value !== "number") throw new Error(failureMessage);
    return value;
  };
  const claimRun = (target: Client, limit: number) =>
    invoke(target, claimSql, [limit, randomUUID(), credential]);
  const record = (claim: Record<string, unknown>, result: unknown) =>
    invoke(worker, recordSql, [
      claim.dispatchId,
      claim.claimToken,
      claim.claimGeneration,
      JSON.stringify(result),
    ]);
  try {
    await Promise.all(clients.map((target) => target.connect()));
    currentCheck = "start_fixture";
    await owner.query(createLinkedInConcurrencyFixtureSql(prefix, workspace));
    await owner.query(extraCandidatesSql(prefix));
    const enrollments: string[] = [];
    for (const membership of [111, 112, 113, 114, 115, 116]) {
      const admitted = await invoke(
        worker,
        "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
        [id(membership), randomUUID()],
      );
      assert.equal(admitted.outcome, "admitted");
      enrollments.push(text(admitted.enrollmentId));
    }
    const enrollment = (index: number) => {
      const value = enrollments[index];
      if (value === undefined) throw new Error(failureMessage);
      return value;
    };
    const stage = await invoke(
      worker,
      "select private.request_linkedin_stage_for_enrollment($1::uuid,'invite',$2::uuid) as value",
      [enrollment(0), randomUUID()],
    );
    assert.equal(stage.outcome, "accepted");
    const stageId = text(stage.stageId);
    await owned(
      "update app.linkedin_campaign_stages set provider_list_id='100',provider_campaign_id='200',status='prepared',claim_token=null,lease_expires_at=null where company_id=$1",
      [id(21)],
    );
    await owned(
      "update app.linkedin_delivery_policy set window_start_minute=0,window_end_minute=1440",
      [],
    );
    policyChanged = true;
    assert.equal(
      await count(
        "select count(*)::integer as count from app.linkedin_stage_participations where stage_id=$1",
        [stageId],
      ),
      6,
    );
    assert.equal(
      (
        await asOperator(
          owner,
          "select private.record_linkedin_delivery_capability_evidence($1::uuid,$2::text,$3::text,$4::text,array['acceptance_timestamp','calendar_readback','dispatch_point_of_no_return','p10','rate_limits','sequence_end_behaviour']::text[],now()+interval '1 day',$5::uuid,$6::uuid,$7::uuid) as value",
          [
            id(41),
            workspace,
            credential,
            "e".repeat(64),
            id(11),
            randomUUID(),
            randomUUID(),
          ],
        )
      ).outcome,
      "recorded",
    );
    assert.equal(
      (
        await asOperator(owner, authorizeSql, [
          workspace,
          id(51),
          id(21),
          "c".repeat(64),
          id(11),
          randomUUID(),
          randomUUID(),
        ])
      ).outcome,
      "authorized",
    );
    // The first two candidates were contacted for another Role since they
    // were admitted, so contact policy refuses them per head.
    for (const [index, person] of [
      [0, 101],
      [1, 102],
    ] as const)
      await owned(
        "select private.record_outreach_contact($1::uuid,$2::uuid,$3::uuid,'linkedin','message',$4::uuid,pg_catalog.clock_timestamp()-interval '1 day')",
        [id(21), id(person), id(32), id(900 + index)],
      );
    const stopCommand = async (enrollmentId: string) => {
      const status = await owner.query<{ status: string }>(
        "select status::text as status from app.sequence_enrollments where id=$1",
        [enrollmentId],
      );
      return JSON.stringify({
        companyId: id(21),
        roleId: id(31),
        enrollmentId,
        expectedStatus: text(status.rows[0]?.status),
        idempotencyKey: randomUUID(),
        correlationId: randomUUID(),
      });
    };
    const stopSql =
      "select private.stop_linkedin_enrollment($1::uuid,$2::uuid,$3::jsonb) as value";
    const dispatchesFor = (enrollmentId: string) =>
      count(
        "select count(*)::integer as count from app.linkedin_delivery_dispatches where enrollment_id=$1",
        [enrollmentId],
      );
    const skipOf = async (enrollmentId: string) => {
      const result = await owner.query<{ code: string | null; due: boolean }>(
        "select delivery_skip_code as code,coalesce(delivery_skipped_until<=pg_catalog.clock_timestamp(),true) as due from app.linkedin_enrollment_actions where sequence_enrollment_id=$1 and kind='request'",
        [enrollmentId],
      );
      return result.rows[0];
    };

    currentCheck = "skip_vs_stop";
    // The claim records skips for the two refused heads, serves the third and
    // holds the Role fence; a Stop of a skipped head waits, then wins.
    const [skippingRun, stoppedAfterSkip] = await serializedAfter(
      worker,
      observer,
      member,
      () => claimRun(worker, 1),
      async () =>
        invoke(member, stopSql, [
          id(11),
          id(1),
          await stopCommand(enrollment(0)),
        ]),
    );
    const third = ours(claims(skippingRun))[0];
    if (third === undefined) throw new Error(failureMessage);
    assert.equal(third.enrollmentId, enrollment(2));
    assert.ok(["stopped", "stopping"].includes(text(stoppedAfterSkip.outcome)));
    assert.deepEqual(await skipOf(enrollment(0)), {
      code: "contact_policy",
      due: false,
    });
    assert.equal(await dispatchesFor(enrollment(0)), 0);
    // A Stop that commits first excludes the head from the scan: no skip is
    // written for it and it is never imported.
    await owned(
      "update app.linkedin_enrollment_actions set delivery_skipped_until=pg_catalog.clock_timestamp()-interval '1 second' where sequence_enrollment_id=$1 and kind='request'",
      [enrollment(1)],
    );
    const [stoppedFirst, runAfterStop] = await serializedAfter(
      member,
      observer,
      worker,
      async () =>
        invoke(member, stopSql, [
          id(11),
          id(1),
          await stopCommand(enrollment(1)),
        ]),
      () => claimRun(worker, 1),
    );
    assert.ok(["stopped", "stopping"].includes(text(stoppedFirst.outcome)));
    const fourth = ours(claims(runAfterStop))[0];
    if (fourth === undefined) throw new Error(failureMessage);
    assert.equal(fourth.enrollmentId, enrollment(3));
    assert.deepEqual(await skipOf(enrollment(1)), {
      code: "contact_policy",
      due: true,
    });
    assert.equal(await dispatchesFor(enrollment(1)), 0);
    for (const claim of [third, fourth])
      assert.equal(
        (
          await record(claim, {
            kind: "not_dispatched",
            errorCode: "synthetic_hold",
          })
        ).state,
        "queued",
      );
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);

    currentCheck = "import_mark_vs_start";
    // An import being marked holds the Role fence; the claim waiting on it
    // then sees the import possibly in flight and writes no Start.
    const pair = ours(claims(await claimRun(worker, 2)));
    assert.deepEqual(
      pair.map((claim) => claim.enrollmentId),
      [enrollment(4), enrollment(5)],
    );
    const [observedImport, pendingImport] = pair;
    if (observedImport === undefined || pendingImport === undefined)
      throw new Error(failureMessage);
    for (const claim of pair)
      assert.equal(
        (await invoke(worker, admitSql, [...fence(claim)])).outcome,
        "admitted",
      );
    assert.equal(
      (await invoke(worker, markSql, [...fence(observedImport), credential]))
        .outcome,
      "dispatching",
    );
    assert.equal(
      (
        await record(observedImport, {
          kind: "acknowledged",
          importCounts: null,
        })
      ).state,
      "acknowledged",
    );
    assert.equal(
      (
        await record(observedImport, {
          kind: "membership",
          lead: {
            campaignLeadId: "601",
            memberId: "ACoSyntheticDelivery601",
            campaignStatus: "InSequence",
            connectionStatus: "ConnectionSent",
            messageStatus: "None",
          },
        })
      ).state,
      "observed",
    );
    const [importMarked, startBlocked] = await serializedAfter(
      worker,
      observer,
      rival,
      () => invoke(worker, markSql, [...fence(pendingImport), credential]),
      () => claimRun(rival, 1),
    );
    assert.deepEqual(importMarked, { outcome: "dispatching" });
    assert.equal(ours(claims(startBlocked)).length, 0);
    assert.equal(
      await count(
        "select count(*)::integer as count from app.linkedin_delivery_dispatches where stage_id=$1 and operation='start'",
        [stageId],
      ),
      0,
    );
    assert.equal(
      (
        await record(pendingImport, {
          kind: "acknowledged",
          importCounts: null,
        })
      ).state,
      "acknowledged",
    );
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);

    currentCheck = "start_vs_import";
    // A claim writing the Start holds the Role fence; the claim waiting on it
    // then offers no import for that stage while the Start is in flight, not
    // even a requeued one that fell due meanwhile.
    const [startRun, importsAfterStart] = await serializedAfter(
      worker,
      observer,
      rival,
      () => claimRun(worker, 1),
      async () => {
        await owned(
          "update app.linkedin_delivery_dispatches set next_attempt_at=pg_catalog.clock_timestamp()-interval '1 second' where enrollment_id=$1",
          [enrollment(3)],
        );
        return claimRun(rival, 5);
      },
    );
    const start = ours(claims(startRun))[0];
    if (start === undefined || start.operation !== "start")
      throw new Error(failureMessage);
    assert.equal(ours(claims(importsAfterStart)).length, 0);
    assert.equal(
      await count(
        "select count(*)::integer as count from app.linkedin_delivery_dispatches where enrollment_id=$1 and state='queued'",
        [enrollment(3)],
      ),
      1,
    );
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);

    currentCheck = "rescoped_start_vs_import";
    // An import becoming possibly dispatched (ledger evidence under the Role
    // fence) races the Start's mark: the mark waits, sees a lead outside its
    // frozen scope and refuses, so the Start is re-scoped rather than sent.
    assert.equal(
      (await invoke(worker, admitSql, [...fence(start)])).outcome,
      "admitted",
    );
    const subject = await owner.query<{ id: string }>(
      "select member.subject_id as id from app.linkedin_delivery_effect_members member join app.linkedin_delivery_effect_subjects subject on subject.id=member.subject_id join app.linkedin_stage_participations participant on participant.id=member.participation_id where subject.operation='import' and participant.enrollment_id=$1",
      [enrollment(2)],
    );
    const clock = await observer.query<{ now: string }>(
      "select pg_catalog.to_jsonb(pg_catalog.clock_timestamp())#>>'{}' as now",
    );
    const [grown, staleStart] = await serializedAfter(
      worker,
      observer,
      rival,
      () =>
        invoke(
          worker,
          "select private.record_linkedin_delivery_effect_evidence($1::uuid,0,$2::jsonb) as value",
          [
            text(subject.rows[0]?.id),
            JSON.stringify({
              kind: "dispatch_risk",
              observedAt: clock.rows[0]?.now,
            }),
          ],
        ),
      () => invoke(rival, markSql, [...fence(start), credential]),
    );
    assert.equal(grown.outcome, "recorded");
    assert.deepEqual(staleStart, {
      outcome: "refused",
      code: "subject_unresolved",
    });
    assert.equal(
      await count(
        "select count(*)::integer as count from app.linkedin_delivery_dispatches where stage_id=$1 and operation='start' and possible_dispatch_at is not null",
        [stageId],
      ),
      0,
    );
    console.log(`LinkedIn delivery: check=${currentCheck} passed.`);
    await revokeLinkedInLaneMembers(
      connectionString,
      `-${prefix}@example.test`,
    );
  } finally {
    await owner.query("rollback").catch(() => undefined);
    if (policyChanged)
      await owner
        .query(
          "begin;set local role provena_migrator;update app.linkedin_delivery_policy set window_start_minute=540,window_end_minute=1200;commit",
        )
        .catch(() => undefined);
    await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  }
}

export async function verifyLocalLinkedInDeliveryConcurrency(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new Error(failureMessage);
  try {
    await requireAvailableLocalPorts([3000, 3001, 3102, 3120, 8288]);
    const before = await verifyLocalSupabaseTopology(prepared.session.runtime);
    if (!("state" in before) || before.state !== "ready")
      throw new Error(failureMessage);
    await execute(resolveLocalDatabaseConnectionUrl());
    await executeStartAndSkip(resolveLocalDatabaseConnectionUrl());
    const after = await verifyLocalSupabaseTopology(prepared.session.runtime);
    if (!("state" in after) || after.state !== "ready")
      throw new Error(failureMessage);
  } finally {
    if (!prepared.session.dispose()) throw new Error(failureMessage);
  }
}

export function parseLinkedInDeliveryConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    new Set(arguments_).size === 2 &&
    arguments_.includes("--database-port=54322") &&
    arguments_.includes("--confirm-disposable-local")
  );
}

export async function runLocalLinkedInDeliveryConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseLinkedInDeliveryConcurrencyArguments(arguments_)) {
    console.error(
      "Usage: pnpm test:linkedin-delivery-concurrency-foundation --database-port=54322 --confirm-disposable-local",
    );
    return 2;
  }
  try {
    await verifyLocalLinkedInDeliveryConcurrency();
    console.log("Local LinkedIn delivery concurrency verification passed.");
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
  void runLocalLinkedInDeliveryConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
