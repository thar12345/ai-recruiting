import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { revokeLinkedInLaneMembers } from "./linkedin-lane-members.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWebDatabaseUrl, localWorkerDatabaseUrl } from "./environment.js";
import { createLinkedInReplyCaptureFixtureSql } from "./verify-linkedin-reply-capture-concurrency.js";
import { requireAvailableLocalPorts } from "./verify-workflow-runtime.js";

const failureMessage =
  "Local LinkedIn Triage reply concurrency verification failed.";
let currentCheck = "topology";

const requestSql =
  "select private.request_linkedin_triage_reply($1::uuid,$2::uuid,$3::uuid,$4::bigint,$5::uuid,$6::text,$7::uuid,$8::uuid,true) as value";
const stateSql =
  "select private.load_linkedin_triage_reply_state($1::uuid,$2::uuid,$3::uuid) as value";
const claimSql =
  "select private.claim_linkedin_triage_reply($1::uuid,$2::uuid,$3::integer) as value";
const markSql =
  "select private.mark_linkedin_triage_reply_dispatching($1::uuid,$2::uuid,$3::bigint,$4::text) as value";
const replyCredential = "a".repeat(64);
const recordSql =
  "select private.record_linkedin_triage_reply_result($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value";
const sweepSql = "select private.sweep_linkedin_triage_replies(100) as value";
const settleSql =
  "select private.settle_linkedin_inbox_thread($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value";
const reduceSql =
  "select private.reduce_linkedin_inbound_observation($1::uuid) as value";
const resolveSql =
  "select private.resolve_linkedin_reply_quarantine($1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid,null,1,$6::uuid,$7::uuid) as value";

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
  // Some doors do tens of milliseconds of work before reaching the contested
  // lock, so the probe is bounded by time rather than by a poll count.
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const result = await observer.query<{ blocked: boolean }>(
      "select pg_catalog.cardinality(pg_catalog.pg_blocking_pids($1::integer))>0 as blocked",
      [backend],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Expected database barrier was not observed.");
}
async function invoke(
  target: Client,
  query: string,
  values: readonly unknown[],
): Promise<Record<string, unknown>> {
  const result = await target.query<{ value: unknown }>(query, [...values]);
  return record(result.rows[0]?.value);
}
async function scalar(
  owner: Client,
  query: string,
  values: readonly unknown[],
): Promise<unknown> {
  const result = await owner.query<{ value: unknown }>(query, [...values]);
  return result.rows[0]?.value;
}
/** Holds `holder`'s open transaction while `waiter` provably blocks on it. */
async function serialize(
  observer: Client,
  holder: Client,
  hold: () => Promise<unknown>,
  waiter: Client,
  wait: () => Promise<Record<string, unknown>>,
) {
  await holder.query("begin");
  let pending: Promise<Record<string, unknown>> | undefined;
  try {
    const held = await hold();
    const waiterPid = await pid(waiter);
    pending = wait();
    void pending.catch(() => undefined);
    await blocked(observer, waiterPid);
    await holder.query("commit");
    return { held, waited: await pending };
  } catch (error) {
    await holder.query("rollback").catch(() => undefined);
    await pending?.catch(() => undefined);
    throw error;
  }
}
/** Blocks both racers behind one owner lock, then releases them together. */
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
    // Record how each contender ended if it returned before the barrier, so a
    // missing barrier names the side and its outcome code (no row data).
    const early: Record<string, string> = {};
    void first.then(
      (value) => (early.left = String(value.outcome)),
      (error: unknown) => (early.left = `error:${errorCode(error)}`),
    );
    void second.then(
      (value) => (early.right = String(value.outcome)),
      (error: unknown) => (early.right = `error:${errorCode(error)}`),
    );
    for (const [side, backend] of [
      ["left", leftPid],
      ["right", rightPid],
    ] as const) {
      try {
        await blocked(observer, backend);
      } catch {
        throw new Error(
          `Expected database barrier was not observed: side=${side} early=${early[side] ?? "pending"}`,
        );
      }
    }
    await owner.query("commit");
    return await Promise.all([first, second]);
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    await Promise.allSettled([first, second]);
    throw error;
  }
}
function errorCode(error: unknown): string {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Z0-9_]{1,30}$/u.test(error.code)
    ? error.code
    : "unknown";
}
async function asOwner(owner: Client, statement: string, values: unknown[]) {
  await owner.query("begin;set local role provena_migrator");
  try {
    await owner.query(statement, values);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function asOperator(owner: Client, statement: string, values: unknown[]) {
  await owner.query("begin;set local role provena_release_operator");
  try {
    await owner.query(statement, values);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function execute(connectionString: string) {
  const prefix = randomUUID().slice(0, 8);
  const workspace = String(Number.parseInt(prefix, 16) + 1000000000);
  const id = (n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const owner = client(connectionString, "linkedin-triage-reply-owner"),
    observer = client(connectionString, "linkedin-triage-reply-observer"),
    left = client(localWorkerDatabaseUrl, "linkedin-triage-reply-left"),
    right = client(localWorkerDatabaseUrl, "linkedin-triage-reply-right"),
    memberLeft = client(
      localWebDatabaseUrl,
      "linkedin-triage-reply-member-left",
    ),
    memberRight = client(
      localWebDatabaseUrl,
      "linkedin-triage-reply-member-right",
    );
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
    await asOwner(
      owner,
      "update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=pg_catalog.clock_timestamp()-interval '1 hour',actual_sent_at=pg_catalog.clock_timestamp()-interval '1 hour' where sequence_enrollment_id=$1 and kind='request'",
      [enrollmentId],
    );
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
    let sequence = 0;
    // Message times come from the database clock, never this host.
    const message = async (
      marker: "ME" | "CANDIDATE",
      body: string,
    ): Promise<Record<string, unknown>> => ({
      messageId: `m${++sequence}-${prefix}`,
      occurredAt: new Date(
        text(
          await scalar(
            owner,
            "select pg_catalog.to_char(pg_catalog.clock_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') as value",
            [],
          ),
        ),
      ).toISOString(),
      direction: marker === "ME" ? "outbound" : "unknown",
      senderMarker: marker,
      body,
      subject: null,
      postLink: null,
      isInMail: false,
      kind: "text",
      providerType: null,
    });
    const claimThread = async () => {
      await owner.query("begin;set local role provena_migrator");
      await owner.query(
        "update app.linkedin_inbox_polls set next_poll_at=pg_catalog.clock_timestamp()-interval '1 minute' where id=$1",
        [pollId],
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
      invoke(target, settleSql, [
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
      ]);
    const observe = async (...messages: Record<string, unknown>[]) => {
      const settled = await settle(left, await claimThread(), messages);
      assert.ok(["persisted", "held"].includes(text(settled.outcome)));
    };
    // Every candidate observation is reduced and its quarantine reviewed, so
    // the next reply is admissible again.
    const review = async (decision: "link" | "dismiss") => {
      for (let step = 0; step < 25; step++) {
        const reduced = await invoke(left, reduceSql, [randomUUID()]);
        if (reduced.outcome === "idle") break;
        if (reduced.disposition !== "quarantined") continue;
        const resolved = await invoke(memberLeft, resolveSql, [
          id(11),
          id(1),
          reduced.observationId,
          decision,
          decision === "link" ? enrollmentId : null,
          randomUUID(),
          randomUUID(),
        ]);
        assert.equal(resolved.outcome, "resolved");
      }
    };
    await observe(await message("CANDIDATE", "Synthetic candidate reply."));
    await review("link");
    const conversationId = text(
      await scalar(
        owner,
        "select conversation_id as value from app.linkedin_inbox_polls where id=$1",
        [pollId],
      ),
    );
    const candidacyId = text(
      await scalar(
        owner,
        "select candidacy_id as value from app.linkedin_inbox_polls where id=$1",
        [pollId],
      ),
    );
    // An operator records manual-reply authority for the original sender and
    // the authoring Member, so the dispatch path can be raced.
    await asOperator(
      owner,
      "select private.record_linkedin_delivery_capability_evidence($1::uuid,$2::text,$3::text,$4::text,array['rate_limits']::text[],now()+interval '1 day',$5::uuid,$6::uuid,$7::uuid)",
      [
        id(41),
        workspace,
        replyCredential,
        "e".repeat(64),
        id(11),
        randomUUID(),
        randomUUID(),
      ],
    );
    await asOperator(
      owner,
      "select private.authorize_linkedin_delivery($1::text,$2::uuid,$3::uuid,null,array['manual_reply']::text[],array[$4::uuid],now()-interval '1 minute',now()+interval '12 hours',$5::text,$4::uuid,$6::uuid,$7::uuid)",
      [
        workspace,
        id(51),
        id(21),
        id(11),
        "c".repeat(64),
        randomUUID(),
        randomUUID(),
      ],
    );

    const state = () =>
      invoke(memberLeft, stateSql, [id(11), id(1), conversationId]);
    const request = (
      target: Client,
      current: Record<string, unknown>,
      key: string,
      body: string,
    ) =>
      invoke(target, requestSql, [
        id(11),
        id(1),
        conversationId,
        current.lockVersion,
        current.latestMessageId,
        body,
        key,
        randomUUID(),
      ]);
    const queue = async (body: string) => {
      const queued = await request(
        memberLeft,
        await state(),
        randomUUID(),
        body,
      );
      assert.equal(queued.outcome, "queued");
      return text(queued.sendId);
    };
    const claim = async (target: Client, sendId: string, lease = 120) =>
      invoke(target, claimSql, [sendId, randomUUID(), lease]);
    const fence = (claimed: Record<string, unknown>) => [
      claimed.sendId,
      claimed.claimToken,
      claimed.claimGeneration,
    ];
    const mark = (target: Client, claimed: Record<string, unknown>) =>
      invoke(target, markSql, [...fence(claimed), replyCredential]);
    const result = (
      target: Client,
      claimed: Record<string, unknown>,
      outcome: Record<string, unknown>,
    ) =>
      invoke(target, recordSql, [...fence(claimed), JSON.stringify(outcome)]);
    const accept = async (sendId: string) => {
      const claimed = await claim(left, sendId);
      assert.equal(claimed.outcome, "claimed");
      assert.equal((await mark(left, claimed)).outcome, "dispatching");
      assert.deepEqual(await result(left, claimed, { kind: "accepted" }), {
        outcome: "recorded",
        state: "accepted",
      });
    };
    const sendState = async (sendId: string) =>
      text(
        await scalar(
          owner,
          "select state as value from app.linkedin_triage_replies where id=$1",
          [sendId],
        ),
      );
    const messagesWith = async (body: string) =>
      Number(
        await scalar(
          owner,
          "select pg_catalog.count(*)::integer as value from app.messages where conversation_id=$1 and body_text=$2",
          [conversationId, body],
        ),
      );
    // A same-state lease change is refused by the state trigger, so the lapse
    // is simulated with the trigger off inside one owner transaction.
    const expireLease = async (sendId: string) => {
      await owner.query("begin;set local role provena_migrator");
      try {
        await owner.query(
          "alter table app.linkedin_triage_replies disable trigger linkedin_triage_replies_protected",
        );
        await owner.query(
          "update app.linkedin_triage_replies set lease_expires_at=pg_catalog.clock_timestamp()-interval '1 second' where id=$1",
          [sendId],
        );
        await owner.query(
          "alter table app.linkedin_triage_replies enable trigger linkedin_triage_replies_protected",
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
    };
    const lockCandidacy = () =>
      owner.query("select 1 from app.candidacies where id=$1 for update", [
        candidacyId,
      ]);

    currentCheck = "double-submit-same-key";
    const opened = await state();
    assert.deepEqual(opened.composer, { available: true, refusalCode: null });
    const sameKey = randomUUID();
    const replayed = await race(
      owner,
      observer,
      memberLeft,
      memberRight,
      lockCandidacy,
      () => request(memberLeft, opened, sameKey, "First reply"),
      () => request(memberRight, opened, sameKey, "First reply"),
    );
    assert.deepEqual(
      replayed.map((row) => row.outcome),
      ["queued", "queued"],
    );
    assert.deepEqual(replayed.map((row) => row.replayed).sort(), [false, true]);
    assert.equal(replayed[0]?.sendId, replayed[1]?.sendId);
    assert.equal(await messagesWith("First reply"), 0);
    assert.equal(
      await scalar(
        owner,
        "select pg_catalog.count(*)::integer as value from app.linkedin_triage_replies where conversation_id=$1",
        [conversationId],
      ),
      1,
    );
    await accept(text(replayed[0]?.sendId));
    console.log(
      "LinkedIn Triage reply concurrency: check=double-submit-same-key passed.",
    );

    currentCheck = "double-submit-other-key";
    const second = await state();
    const different = await race(
      owner,
      observer,
      memberLeft,
      memberRight,
      lockCandidacy,
      () => request(memberLeft, second, randomUUID(), "Second reply"),
      () => request(memberRight, second, randomUUID(), "Second reply"),
    );
    assert.deepEqual(different.map((row) => row.outcome).sort(), [
      "lock_conflict",
      "queued",
    ]);
    const secondSend = text(
      different.find((row) => row.outcome === "queued")?.sendId,
    );
    assert.equal(
      (await request(memberRight, await state(), randomUUID(), "Third"))
        .outcome,
      "send_in_flight",
    );
    await accept(secondSend);
    console.log(
      "LinkedIn Triage reply concurrency: check=double-submit-other-key passed.",
    );

    currentCheck = "stale-view";
    const viewed = await state();
    await observe(await message("ME", "Typed on LinkedIn directly."));
    const changed = await request(memberLeft, viewed, randomUUID(), "Late");
    assert.equal(changed.outcome, "thread_changed");
    const stale = await request(
      memberLeft,
      {
        ...viewed,
        latestMessageId: changed.latestMessageId,
        lockVersion: Number(viewed.lockVersion) - 1,
      },
      randomUUID(),
      "Late",
    );
    assert.equal(stale.outcome, "lock_conflict");
    console.log("LinkedIn Triage reply concurrency: check=stale-view passed.");

    currentCheck = "two-claims";
    const contested = await queue("Contested claim");
    const claims = await race(
      owner,
      observer,
      left,
      right,
      () =>
        owner.query(
          "select 1 from app.linkedin_triage_replies where id=$1 for update",
          [contested],
        ),
      () => claim(left, contested),
      () => claim(right, contested),
    );
    assert.deepEqual(claims.map((row) => row.outcome).sort(), [
      "busy",
      "claimed",
    ]);
    const winner = claims.find((row) => row.outcome === "claimed");
    assert.ok(winner);
    assert.equal((await mark(left, winner)).outcome, "dispatching");
    assert.equal(
      (await result(left, winner, { kind: "accepted" })).state,
      "accepted",
    );
    console.log("LinkedIn Triage reply concurrency: check=two-claims passed.");

    currentCheck = "echo-versus-accepted";
    const racing = await queue("Echo race");
    const racingClaim = await claim(left, racing);
    assert.equal((await mark(left, racingClaim)).outcome, "dispatching");
    const pollClaim = await claimThread();
    const echoMessage = await message("ME", "Echo race");
    const [accepted, echoed] = await race(
      owner,
      observer,
      left,
      right,
      () =>
        owner.query("select 1 from app.conversations where id=$1 for update", [
          conversationId,
        ]),
      () => result(left, racingClaim, { kind: "accepted" }),
      () => settle(right, pollClaim, [echoMessage]),
    );
    assert.equal(accepted.outcome, "recorded");
    assert.ok(["accepted", "confirmed"].includes(text(accepted.state)));
    assert.ok(["persisted", "held"].includes(text(echoed.outcome)));
    assert.equal(await sendState(racing), "confirmed");
    assert.equal(await messagesWith("Echo race"), 1);
    console.log(
      "LinkedIn Triage reply concurrency: check=echo-versus-accepted passed.",
    );

    currentCheck = "crash-after-mark";
    const crashed = await queue("Crashed worker");
    const crashedClaim = await claim(left, crashed, 30);
    assert.equal((await mark(left, crashedClaim)).outcome, "dispatching");
    await expireLease(crashed);
    assert.deepEqual(await claim(right, crashed), { outcome: "stale" });
    assert.deepEqual(await claim(right, crashed), { outcome: "stale" });
    assert.equal(await sendState(crashed), "unknown");
    assert.equal(
      (await request(memberLeft, await state(), randomUUID(), "Blocked"))
        .outcome,
      "send_in_flight",
    );
    await observe(await message("ME", "Crashed worker"));
    assert.equal(await sendState(crashed), "confirmed");
    assert.equal(await messagesWith("Crashed worker"), 1);
    console.log(
      "LinkedIn Triage reply concurrency: check=crash-after-mark passed.",
    );

    currentCheck = "timeout-then-echo";
    const timedOut = await queue("Timed out");
    const timedOutClaim = await claim(left, timedOut);
    assert.equal((await mark(left, timedOutClaim)).outcome, "dispatching");
    assert.deepEqual(
      await result(left, timedOutClaim, {
        kind: "ambiguous",
        unknownCode: "provider_timeout",
      }),
      { outcome: "recorded", state: "unknown" },
    );
    await observe(await message("ME", "Timed out"));
    assert.equal(await sendState(timedOut), "confirmed");
    assert.equal(await messagesWith("Timed out"), 1);
    console.log(
      "LinkedIn Triage reply concurrency: check=timeout-then-echo passed.",
    );

    currentCheck = "sweep-versus-claim";
    const swept = await queue("Swept claim");
    assert.equal((await claim(left, swept, 30)).outcome, "claimed");
    await expireLease(swept);
    // Claim first: the sweep skips the row the claim holds instead of waiting
    // on it or requeueing it.
    await left.query("begin");
    try {
      const claimFirst = await claim(left, swept);
      assert.equal(claimFirst.outcome, "claimed");
      assert.equal(claimFirst.claimGeneration, 2);
      const skipped = await invoke(right, sweepSql, []);
      assert.equal(record(skipped.counts).requeued, 0);
      await left.query("commit");
    } catch (error) {
      await left.query("rollback").catch(() => undefined);
      throw error;
    }
    assert.equal(await sendState(swept), "claimed");
    await expireLease(swept);
    const sweepFirst = await serialize(
      observer,
      right,
      () => invoke(right, sweepSql, []),
      left,
      () => claim(left, swept),
    );
    assert.equal(record(record(sweepFirst.held).counts).requeued, 1);
    assert.equal(sweepFirst.waited.outcome, "claimed");
    assert.equal((await mark(left, sweepFirst.waited)).outcome, "dispatching");
    assert.equal(
      (await result(left, sweepFirst.waited, { kind: "accepted" })).state,
      "accepted",
    );
    console.log(
      "LinkedIn Triage reply concurrency: check=sweep-versus-claim passed.",
    );

    currentCheck = "mark-versus-new-inbound";
    const beforeInbound = await queue("Before inbound");
    const beforeInboundClaim = await claim(left, beforeInbound);
    const inboundClaim = await claimThread();
    const inboundMessage = await message("CANDIDATE", "Synthetic follow-up.");
    const markFirst = await serialize(
      observer,
      left,
      () => mark(left, beforeInboundClaim),
      right,
      () => settle(right, inboundClaim, [inboundMessage]),
    );
    assert.equal(record(markFirst.held).outcome, "dispatching");
    assert.ok(["persisted", "held"].includes(text(markFirst.waited.outcome)));
    assert.equal(
      (await result(left, beforeInboundClaim, { kind: "accepted" })).state,
      "accepted",
    );
    await review("dismiss");
    const afterInbound = await queue("After inbound");
    const afterInboundClaim = await claim(left, afterInbound);
    const laterClaim = await claimThread();
    const laterMessage = await message("CANDIDATE", "Another follow-up.");
    const settleFirst = await serialize(
      observer,
      right,
      () => settle(right, laterClaim, [laterMessage]),
      left,
      () => mark(left, afterInboundClaim),
    );
    assert.deepEqual(settleFirst.waited, {
      outcome: "refused",
      code: "inbound_unreviewed",
    });
    assert.equal(await sendState(afterInbound), "refused");
    await review("dismiss");
    console.log(
      "LinkedIn Triage reply concurrency: check=mark-versus-new-inbound passed.",
    );

    currentCheck = "mark-versus-account-flip";
    const flipStatement =
      "update app.linkedin_sender_accounts set status='disconnected' where id=$1";
    const restore = () =>
      asOwner(
        owner,
        "update app.linkedin_sender_accounts set status='connected',verified_at=pg_catalog.clock_timestamp(),health_checked_at=pg_catalog.clock_timestamp() where id=$1",
        [id(61)],
      );
    const beforeFlip = await queue("Before flip");
    const beforeFlipClaim = await claim(left, beforeFlip);
    const markBeforeFlip = await serialize(
      observer,
      left,
      () => mark(left, beforeFlipClaim),
      owner,
      async () => {
        await owner.query("begin;set local role provena_migrator");
        await owner.query(flipStatement, [id(61)]);
        await owner.query("commit");
        return { outcome: "flipped" };
      },
    );
    assert.equal(record(markBeforeFlip.held).outcome, "dispatching");
    assert.equal(
      await scalar(
        owner,
        "select pg_catalog.count(*)::integer as value from app.linkedin_sender_incidents where sender_account_id=$1 and resolved_at is null",
        [id(61)],
      ),
      1,
    );
    assert.equal(
      (await result(left, beforeFlipClaim, { kind: "accepted" })).state,
      "accepted",
    );
    await restore();
    const afterFlip = await queue("After flip");
    const afterFlipClaim = await claim(left, afterFlip);
    const flipFirst = await serialize(
      observer,
      owner,
      async () => {
        await owner.query("set local role provena_migrator");
        return owner.query(flipStatement, [id(61)]);
      },
      left,
      () => mark(left, afterFlipClaim),
    );
    assert.deepEqual(flipFirst.waited, {
      outcome: "refused",
      code: "original_sender_unavailable",
    });
    await restore();
    console.log(
      "LinkedIn Triage reply concurrency: check=mark-versus-account-flip passed.",
    );

    currentCheck = "mark-versus-suppression";
    const suppressed = await queue("Before suppression");
    const suppressedClaim = await claim(left, suppressed);
    const suppressionFirst = await serialize(
      observer,
      memberRight,
      async () => {
        const created = await memberRight.query<{ outcome: string }>(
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
        return created.rows[0]?.outcome;
      },
      left,
      () => mark(left, suppressedClaim),
    );
    assert.equal(suppressionFirst.held, "created");
    assert.deepEqual(suppressionFirst.waited, {
      outcome: "refused",
      code: "person_suppressed",
    });
    assert.equal(
      await scalar(
        owner,
        "select pg_catalog.count(*)::integer as value from app.linkedin_triage_replies where conversation_id=$1 and state='refused' and possible_dispatch_at is not null",
        [conversationId],
      ),
      0,
    );
    console.log(
      "LinkedIn Triage reply concurrency: check=mark-versus-suppression passed.",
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
export async function verifyLocalLinkedInTriageReplyConcurrency(): Promise<void> {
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
export function parseLinkedInTriageReplyConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    new Set(arguments_).size === 2 &&
    arguments_.includes("--database-port=54322") &&
    arguments_.includes("--confirm-disposable-local")
  );
}
export async function runLocalLinkedInTriageReplyConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseLinkedInTriageReplyConcurrencyArguments(arguments_)) {
    console.error(
      "Usage: pnpm test:linkedin-triage-reply-concurrency-foundation --database-port=54322 --confirm-disposable-local",
    );
    return 2;
  }
  try {
    await verifyLocalLinkedInTriageReplyConcurrency();
    console.log("Local LinkedIn Triage reply concurrency verification passed.");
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
    // The barrier detail carries only a side name and an outcome code.
    const barrier =
      error instanceof Error &&
      error.message.startsWith("Expected database barrier was not observed:")
        ? ` ${error.message.slice("Expected database barrier was not observed: ".length)}`
        : "";
    console.error(
      `${failureMessage} check=${currentCheck} code=${code}${barrier}`,
    );
    return 1;
  }
}
const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalLinkedInTriageReplyConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
