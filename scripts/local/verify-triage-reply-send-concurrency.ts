import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { Client } from "pg";

/**
 * Reply send is the only Triage command that delivers email, and send-once is
 * the only thing standing between a double-click and a second message to a
 * candidate. These races drive that guarantee from two connections.
 *
 * `request_triage_reply_send` takes the candidacy for update before it asks
 * whether a send is live, because one send is live per candidacy and a
 * candidacy can carry several threads. Two requests on sibling threads
 * therefore serialise on the candidacy and the second is refused by name; two
 * requests carrying one idempotency key, the shape a double-click and a
 * redelivered event both take, serialise the same way and the second replays
 * the first send. Neither may reach the partial unique index
 * `triage_reply_sends_one_live_key`: a unique-violation would be a crash
 * where the command owes an outcome.
 *
 * `claim_triage_reply_send` takes the send row for update before it reads its
 * status, so two workers handed one delivery serialise there and only one is
 * given the text to send. The stuck-send sweep takes the same row, so a claim
 * racing it must see the send it gave up on rather than send it late.
 *
 * Every race effect but the committed sends and the sweep rolls back; only
 * synthetic fixtures remain in this disposable database.
 */

const portArg = process.argv.find((value) =>
  value.startsWith("--database-port="),
);
const port = Number(portArg?.slice("--database-port=".length));
if (
  !Number.isInteger(port) ||
  port < 1_024 ||
  port > 65_535 ||
  (port !== 54_322 && !process.argv.includes("--allow-alternate-local-port")) ||
  !process.argv.includes("--confirm-disposable-local")
) {
  throw new Error(
    "Use a disposable localhost database port with --confirm-disposable-local.",
  );
}

function client(name: string): Client {
  return new Client({
    application_name: name,
    connectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`,
    connectionTimeoutMillis: 5_000,
    query_timeout: 15_000,
  });
}

type Settled<T> =
  | Readonly<{ error: null; result: T }>
  | Readonly<{ error: unknown; result: null }>;

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (result) => ({ error: null, result }),
    (error: unknown) => ({ error, result: null }),
  );
}

type Slot = Readonly<{
  inboxId: string;
  mailboxAddress: string;
  candidacyId: string;
  conversationIds: readonly string[];
}>;

async function main(): Promise<void> {
  const owner = client("tri14-owner");
  const workerA = client("tri14-a");
  const workerB = client("tri14-b");
  let connectionId: string = randomUUID();
  const authUserId = randomUUID();
  const memberId = randomUUID();
  const companyId = randomUUID();
  const suffix = randomUUID();

  await Promise.all([owner.connect(), workerA.connect(), workerB.connect()]);
  try {
    const pid = async (worker: Client): Promise<number> => {
      const value = (
        await worker.query<{ pid: number }>("select pg_backend_pid() as pid")
      ).rows[0]?.pid;
      assert.ok(value !== undefined);
      return value;
    };
    const workerAPid = await pid(workerA);
    const workerBPid = await pid(workerB);
    const waitForBlock = async (blocker: number, waiter: number) => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const waiting = await owner.query<{ blocked: boolean }>(
          "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
          [blocker, waiter],
        );
        if (waiting.rows[0]?.blocked) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.fail("the race did not reach its row-lock checkpoint");
    };

    await owner.query(
      "grant provena_worker to postgres with inherit false, set true",
    );
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );

    // A Role whose mailbox carried `threads` answerable Triage threads for one
    // published candidate: the newest outbound message names the mailbox a
    // reply goes out of, and each inbound reply carries the provider identifier
    // an answer is threaded onto.
    const slot = async (
      label: string,
      threads: number,
      sharedMailbox?: Pick<Slot, "inboxId" | "mailboxAddress">,
    ): Promise<Slot> => {
      const roleId = randomUUID();
      const personId = randomUUID();
      const contactId = randomUUID();
      const candidacyId = randomUUID();
      const stateEventId = randomUUID();
      const domainId = randomUUID();
      const inboxId = sharedMailbox?.inboxId ?? randomUUID();
      const domainName = `tri14-${label}-${suffix}.example.test`;
      const mailboxAddress =
        sharedMailbox?.mailboxAddress ?? `sender@${domainName}`;
      const conversationIds: string[] = [];

      await owner.query(
        `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
         values($1,$2,$3,'active','UTC',$4)`,
        [roleId, companyId, `TRI14 ${label} role`, memberId],
      );
      await owner.query("insert into app.people(id,full_name) values($1,$2)", [
        personId,
        `TRI14 ${label} person`,
      ]);
      await owner.query(
        `insert into app.contact_methods(id,person_id,kind,classification,value,
         normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
         values($1,$2,'email','personal',$3,$3,'verified',now(),now(),now())`,
        [contactId, personId, `tri14-${label}-${suffix}@example.test`],
      );
      await owner.query(
        `insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at)
         values($1,$2,$3,$4,now())`,
        [candidacyId, roleId, personId, stateEventId],
      );
      await owner.query(
        `insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
         company_id,to_state,actor_kind,source_type,occurred_at)
         values($1,$2,1,$3,$4,'surfaced','system','manual',now())`,
        [stateEventId, candidacyId, roleId, companyId],
      );
      if (sharedMailbox === undefined) {
        await owner.query(
          `insert into app.sending_domains(id,company_id,role_id,domain_name,status,
         created_by_member_id,provider_connection_id)
         values($1,$2,$3,$4,'ready',$5,$6)`,
          [domainId, companyId, roleId, domainName, memberId, connectionId],
        );
        await owner.query(
          `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
         first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
         warmup_health_score,provider_connection_id)
         values($1,$2,$3,'sender',$4,'Sender','Fixture','Head of Talent','ready',true,
         now()-interval '500 hours',99,$5)`,
          [inboxId, domainId, companyId, mailboxAddress, connectionId],
        );

        // Prove the exact synthetic sender through the same worker recorder as sync.
        await owner.query("set local role provena_worker");
        await owner.query(
          "select private.record_sending_inbox_provisioned($1,$2)",
          [inboxId, mailboxAddress],
        );
        await owner.query("set local role provena_migrator");
        const identity = await owner.query<{
          identity_revision: string;
          provider_mapping_id: string;
        }>(
          "select identity_revision::text,provider_mapping_id from app.sending_inboxes where id=$1",
          [inboxId],
        );
        await owner.query("set local role provena_worker");
        const verified = await owner.query<{ status: string }>(
          "select private.record_sending_mailbox_identity_observation($1,$2,$3,$4,'Sender','Fixture',clock_timestamp()) as status",
          [
            inboxId,
            identity.rows[0]!.identity_revision,
            identity.rows[0]!.provider_mapping_id,
            mailboxAddress,
          ],
        );
        assert.equal(verified.rows[0]?.status, "verified");
        await owner.query("set local role provena_migrator");
      }
      for (let index = 0; index < threads; index += 1) {
        const conversationId = randomUUID();
        const outboundId = randomUUID();
        const inboundId = randomUUID();
        await owner.query(
          `insert into app.conversations(id,company_id,role_id,candidacy_id,channel,
           provider_connection_id,status,subject_snapshot)
           values($1,$2,$3,$4,'email',$5,'open','Synthetic subject')`,
          [conversationId, companyId, roleId, candidacyId, connectionId],
        );
        await owner.query(
          `insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,
           person_id,channel,direction,sender_actor_kind,sender_sending_inbox_id,
           sender_provider_connection_id,subject,body_text,provider_connection_id,
           delivery_status,occurred_at)
           values($1,$2,$3,$4,$5,$6,'email','outbound','provider',$7,$8,
           'Synthetic subject','Synthetic outreach body.',$8,'delivered',
           now()-interval '1 day')`,
          [
            outboundId,
            conversationId,
            companyId,
            roleId,
            candidacyId,
            personId,
            inboxId,
            connectionId,
          ],
        );
        await owner.query(
          `insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,
           person_id,channel,direction,sender_actor_kind,sender_person_id,subject,
           external_message_id,body_text,provider_connection_id,delivery_status,occurred_at)
           values($1,$2,$3,$4,$5,$6,'email','inbound','person',$6,'Re: Synthetic subject',
           $7,'Synthetic interest.',$8,'delivered',now()-interval '1 hour')`,
          [
            inboundId,
            conversationId,
            companyId,
            roleId,
            candidacyId,
            personId,
            `tri14-reply-${inboundId}`,
            connectionId,
          ],
        );
        await owner.query(
          `insert into app.replies(message_id,match_status,triage_status,received_at,
           last_activity_at,address_differs)
           values($1,'matched','unread',now()-interval '1 hour',now()-interval '1 hour',false)`,
          [inboundId],
        );
        conversationIds.push(conversationId);
      }

      return { candidacyId, conversationIds, inboxId, mailboxAddress };
    };

    await owner.query("begin");
    await owner.query("set constraints all deferred");
    await owner.query("insert into auth.users(id) values($1)", [authUserId]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members(id,auth_user_id,email,display_name)
       values($1,$2,$3,'TRI14 concurrency')`,
      [memberId, authUserId, `tri14-${memberId}@example.test`],
    );
    const globalConnection = await owner.query<{ id: string }>(
      "select id from app.provider_connections where provider='instantly' and scope_type='global' and scope_key='global'",
    );
    if (globalConnection.rows[0]) connectionId = globalConnection.rows[0].id;
    else {
      await owner.query(
        `insert into app.provider_connections(id,provider,scope_type,scope_key,
         display_name,status,connected_at,last_health_check_at,config_json,capabilities_json,created_by_member_id)
         values($1,'instantly','global','global','TRI14 synthetic sending','connected',now(),now(),'{}','{}',$2)`,
        [connectionId, memberId],
      );
    }
    await owner.query(
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,'TRI14 reply send',$2,'UTC',$3)`,
      [companyId, `tri14-send-${companyId}`, memberId],
    );
    // Two threads of one candidacy, and a single-thread candidacy for the
    // repeated-key request and the sweep.
    const siblings = await slot("siblings", 2);
    const single = await slot("single", 1);
    await owner.query("commit");

    const threadVersion = async (
      conversationId: string | undefined,
    ): Promise<number> => {
      assert.ok(conversationId !== undefined);
      const version = (
        await owner.query<{ version: string }>(
          "select triage_lock_version as version from app.conversations where id=$1",
          [conversationId],
        )
      ).rows[0]?.version;
      assert.ok(version !== undefined);
      return Number(version);
    };
    const liveSends = async (candidacyId: string): Promise<number> => {
      const rows = await owner.query<{ count: number }>(
        "select count(*)::int as count from app.triage_reply_sends where candidacy_id=$1",
        [candidacyId],
      );
      assert.ok(rows.rows[0] !== undefined);
      return rows.rows[0].count;
    };
    const sqlState = (error: unknown): unknown =>
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined;
    const requestSend = async (
      worker: Client,
      conversationId: string | undefined,
      body: string,
      idempotencyKey: string,
      lockVersion?: number,
    ) =>
      worker.query<{
        outcome: string;
        send_id: string | null;
        was_replayed: boolean;
      }>(
        `select outcome, send_id, was_replayed
         from private.request_triage_reply_send($1,$2,$3,$4,$5,$6,$7,null,true)`,
        [
          memberId,
          authUserId,
          conversationId,
          lockVersion ?? (await threadVersion(conversationId)),
          idempotencyKey,
          randomUUID(),
          body,
        ],
      );
    const claim = (worker: Client, sendId: string | null | undefined) =>
      worker.query<{
        outcome: string;
        claim_token: string | null;
        lease_expires_at: Date | null;
      }>(
        "select outcome, claim_token, lease_expires_at from private.claim_triage_reply_send($1)",
        [sendId],
      );
    const sendRow = async (sendId: string | null | undefined) => {
      const rows = await owner.query<{
        status: string;
        error_code: string | null;
        claim_count: number;
        claim_token: string | null;
        completed_at: Date | null;
      }>(
        `select status, error_code, claim_count, claim_token, completed_at
         from app.triage_reply_sends where id=$1`,
        [sendId],
      );
      assert.ok(rows.rows[0] !== undefined);
      return rows.rows[0];
    };

    // Race 1: two Members press Reply on two threads of one candidacy. The
    // first holds the candidacy; the second waits on it and is refused by
    // name, never by the one-live-send unique index.
    const siblingVersion = await threadVersion(siblings.conversationIds[1]);
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const firstSend = await requestSend(
      workerA,
      siblings.conversationIds[0],
      "A synthetic reply from the first Member.",
      randomUUID(),
    );
    assert.equal(firstSend.rows[0]?.outcome, "queued");
    const siblingSendId = firstSend.rows[0]?.send_id ?? null;
    assert.ok(siblingSendId !== null);
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const blockedSibling = settle(
      requestSend(
        workerB,
        siblings.conversationIds[1],
        "A synthetic reply from the second Member.",
        randomUUID(),
        siblingVersion,
      ),
    );
    try {
      await waitForBlock(workerAPid, workerBPid);
    } finally {
      await workerA.query("commit");
      const result = await blockedSibling;
      await workerB.query("rollback");
      assert.equal(
        sqlState(result.error),
        undefined,
        "the second request must answer, not raise",
      );
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "send_in_flight");
      assert.equal(result.result?.rows[0]?.send_id, null);
    }
    assert.equal(await liveSends(siblings.candidacyId), 1);

    // Race 2: one Reply pressed twice, or one event delivered twice: the same
    // idempotency key on one thread. The second waits on the candidacy and
    // replays the first send rather than writing a second.
    const doubleKey = randomUUID();
    const doubleBody = "A synthetic reply pressed twice.";
    const doubleVersion = await threadVersion(single.conversationIds[0]);
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const firstPress = await requestSend(
      workerA,
      single.conversationIds[0],
      doubleBody,
      doubleKey,
      doubleVersion,
    );
    assert.equal(firstPress.rows[0]?.outcome, "queued");
    const singleSendId = firstPress.rows[0]?.send_id ?? null;
    assert.ok(singleSendId !== null);
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const blockedPress = settle(
      requestSend(
        workerB,
        single.conversationIds[0],
        doubleBody,
        doubleKey,
        doubleVersion,
      ),
    );
    try {
      await waitForBlock(workerAPid, workerBPid);
    } finally {
      await workerA.query("commit");
      const result = await blockedPress;
      await workerB.query("rollback");
      assert.equal(
        sqlState(result.error),
        undefined,
        "the repeated press must answer, not raise",
      );
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "replayed");
      assert.equal(result.result?.rows[0]?.send_id, singleSendId);
      assert.equal(result.result?.rows[0]?.was_replayed, true);
    }
    assert.equal(await liveSends(single.candidacyId), 1);

    // Race 3: one delivery handed to two workers. The first claims the send;
    // the second waits on its row and is told the lease is held, so only one
    // worker is ever given the text to put on the wire.
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const firstClaim = await claim(workerA, siblingSendId);
    assert.equal(firstClaim.rows[0]?.outcome, "claimed");
    const claimToken = firstClaim.rows[0]?.claim_token ?? null;
    assert.ok(claimToken !== null);
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const blockedClaim = settle(claim(workerB, siblingSendId));
    try {
      await waitForBlock(workerAPid, workerBPid);
    } finally {
      await workerA.query("commit");
      const result = await blockedClaim;
      await workerB.query("rollback");
      assert.equal(sqlState(result.error), undefined);
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "busy");
      assert.equal(
        result.result?.rows[0]?.claim_token,
        null,
        "a busy claim hands out no token",
      );
    }
    const claimed = await sendRow(siblingSendId);
    assert.equal(claimed.status, "claimed");
    assert.equal(claimed.claim_count, 1);
    assert.equal(claimed.claim_token, claimToken);

    // Race 4: the stuck-send sweep and a claim reach one send together. The
    // send was queued a day ago with no provider effect of its own, so the
    // sweep gives up on it; the claim waiting behind the sweep must see the
    // refusal rather than send the reply late. The lifecycle trigger freezes
    // `created_at`, so time passing is written around it.
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "alter table app.triage_reply_sends disable trigger triage_reply_sends_protected",
    );
    await owner.query(
      "update app.triage_reply_sends set created_at=now()-interval '25 hours' where id=$1",
      [singleSendId],
    );
    await owner.query(
      "alter table app.triage_reply_sends enable trigger triage_reply_sends_protected",
    );
    await owner.query("commit");
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const swept = await workerA.query<{ expired: number }>(
      "select expired from private.sweep_stuck_triage_reply_sends(100,now())",
    );
    assert.ok((swept.rows[0]?.expired ?? 0) >= 1);
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const blockedStaleClaim = settle(claim(workerB, singleSendId));
    try {
      await waitForBlock(workerAPid, workerBPid);
    } finally {
      await workerA.query("commit");
      const result = await blockedStaleClaim;
      await workerB.query("rollback");
      assert.equal(sqlState(result.error), undefined);
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "stale");
      assert.equal(result.result?.rows[0]?.claim_token, null);
    }
    const expired = await sendRow(singleSendId);
    assert.equal(expired.status, "refused");
    assert.equal(expired.error_code, "send_expired");
    assert.equal(expired.claim_count, 0);
    assert.notEqual(expired.completed_at, null);

    // Different candidacies and Roles share one last mailbox unit. The inbox
    // claim must serialize them even though their thread locks never overlap.
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    const budgetFirst = await slot("budget-first", 1);
    const budgetSecond = await slot("budget-second", 1, budgetFirst);
    await owner.query(
      "update app.sending_inboxes set provider_reported_daily_cap=1 where id=$1",
      [budgetFirst.inboxId],
    );
    await owner.query("commit");
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const budgetFirstSend = await requestSend(
      workerA,
      budgetFirst.conversationIds[0],
      "Synthetic budget winner.",
      randomUUID(),
    );
    await workerA.query("commit");
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const budgetSecondSend = await requestSend(
      workerB,
      budgetSecond.conversationIds[0],
      "Synthetic budget loser.",
      randomUUID(),
    );
    await workerB.query("commit");
    assert.equal(budgetFirstSend.rows[0]?.outcome, "queued");
    assert.equal(budgetSecondSend.rows[0]?.outcome, "queued");
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const budgetWinner = await claim(workerA, budgetFirstSend.rows[0]?.send_id);
    assert.equal(budgetWinner.rows[0]?.outcome, "claimed");
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const budgetWaiter = settle(
      claim(workerB, budgetSecondSend.rows[0]?.send_id),
    );
    await waitForBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    const budgetLoser = await budgetWaiter;
    assert.equal(budgetLoser.error, null);
    assert.equal(budgetLoser.result?.rows[0]?.outcome, "refused");
    await workerB.query("commit");
    assert.equal(
      (await sendRow(budgetSecondSend.rows[0]?.send_id)).error_code,
      "mailbox_daily_limit",
    );
    const budget = await owner.query<{ used: number }>(
      "select count(*)::integer as used from app.triage_reply_sends where sending_inbox_id=$1 and status='claimed'",
      [budgetFirst.inboxId],
    );
    assert.equal(budget.rows[0]?.used, 1);

    process.stdout.write(
      "TRI-14 reply send concurrency: sibling-thread requests refused by name, a repeated request replayed, a second claim told the lease is held, a claim behind the stuck-send sweep refused, and concurrent cross-role replies serialized against one mailbox allowance verification passed.\n",
    );
  } finally {
    await Promise.allSettled([owner.end(), workerA.end(), workerB.end()]);
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : "unknown failure"}\n`,
  );
  process.exitCode = 1;
});
