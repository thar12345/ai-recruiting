import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client, types as pgTypes } from "pg";

import {
  dispatchOutboxBatch,
  unavailableSendingHistoryCursorStore,
  type ReplyClassifierPort,
  type SendingHistoryPageProcessor,
  type SendingMailObservation,
} from "@provena/application";
import { triageClassificationRunRequestedEventName } from "@provena/contracts";
import {
  createContactInvalidationRepository,
  createOperatorAlertRepository,
  createOutboxRepository,
  createSendingHistoryRepository,
  createSendingReplyRepository,
  createSendingWebhookRepository,
  createTriageClassificationRepository,
  createTriageIntakeRepository,
  createTriageReplySendRepository,
  createTriageReadRepository,
  createTriageThreadRepository,
  type SendingWebhookQueryExecutor,
} from "@provena/database";
import { FakeReplyClassifier } from "@provena/testkit";

import { createInstantlyWebhookHandler } from "../src/app/api/webhooks/instantly/[connectionPublicId]/handler.js";
import { createAcceptReply } from "../src/inngest/accept-reply.js";
import { createClassifyReply } from "../src/inngest/classify-reply.js";
import { createOutboxPublisher } from "../src/inngest/outbox-publisher.js";
import {
  createProcessWebhookInbox,
  type ProcessWebhookInboxDatabase,
} from "../src/inngest/process-webhook-inbox.js";
import { createReconcileSending } from "../src/inngest/reconcile-sending.js";
import { createSendingInboundHistoryReducer } from "../src/lib/sending-history.js";
import {
  insertMatchedWebhookFixture,
  matchedWebhookFixture,
  type MatchedWebhookFixture,
} from "./verify-sending-webhook-integration.js";

/**
 * TRI-07: phase 1 of Triage, proven across Sending and Triage.
 *
 * Every reply enters the way production records it: through the authenticated
 * Instantly webhook route and `process-webhook-inbox-v1`, or through the history
 * poll's own inbound reducer. Every event leaves through the real generic
 * outbox dispatcher and publisher, whose sender is captured rather than sent,
 * and is consumed by the registered `accept-reply-v1`, `classify-reply-v1` and
 * `reconcile-sending-v1` functions over the worker's own repositories. Member
 * commands and reads are the web repositories. The classifier is the testkit
 * fake: nothing contacts OpenAI or Instantly.
 *
 * Five stories:
 *  1. A reply delivered twice by webhook and once by poll is one thread, one
 *     accepted handoff and one classification, however often each event is
 *     redelivered.
 *  2. A Member's relabel made while the classification is running survives
 *     the classification completing.
 *  3. A reply after the thread was handled and the enrollment stopped reopens
 *     the thread unread, keeps the earlier outcome, is counted by the badge and
 *     restarts nothing.
 *  4. A body-less webhook reply waits for content (the facts TS7 and TS21 are
 *     drawn from) and is classified once the poll attaches its body, through
 *     reconcile's content-arrived hook.
 *  5. Handoffs that aged before Triage was deployed — pending and published,
 *     and failed with nothing published — are accepted through reconcile's
 *     due-list hook without spending Sending's backfill or dispatch budget.
 *
 * The database is disposable: fixtures are synthetic and remain, as the other
 * port-configurable verifiers leave theirs. Assertions are scoped to this run's
 * identifiers, because the lane shares the database with earlier verifiers.
 */

const replyHandoffEventName = "provena/reply.classify.requested.v1";
const webhookProcessEventName = "provena/webhook.process.requested.v1";
const dueHandoffAgeMilliseconds = 6 * 60 * 1_000;

export type Captured = Readonly<{ data: unknown; id: string; name: string }>;

export function inngest(): Inngest {
  return new Inngest({
    id: "triage-acceptance",
    isDev: true,
    fetch: async () => {
      throw new Error("triage_acceptance_network_forbidden");
    },
  });
}

export function executor(client: Client): SendingWebhookQueryExecutor {
  return async (strings, ...values) => {
    let text = strings[0] ?? "";
    for (let index = 0; index < values.length; index += 1) {
      text += "$" + String(index + 1) + (strings[index + 1] ?? "");
    }
    const result = await client.query(text, values as unknown[]);
    return result.rows;
  };
}

export async function one<T extends Record<string, unknown>>(
  client: Client,
  text: string,
  values: readonly unknown[] = [],
): Promise<T> {
  const result = await client.query<T>(text, values as unknown[]);
  assert.equal(result.rows.length, 1, text);
  return result.rows[0]!;
}

/** Resolve once `predicate` holds, polling the database. */
export async function eventually(
  predicate: () => Promise<boolean>,
  message: string,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(message);
}

/** A classifier whose answer waits until the story releases it. */
class HeldClassifier implements ReplyClassifierPort {
  readonly inner = new FakeReplyClassifier("success");
  #release: () => void = () => undefined;
  readonly #released = new Promise<void>((resolve) => {
    this.#release = resolve;
  });

  release(): void {
    this.#release();
  }

  classify: ReplyClassifierPort["classify"] = async (request) => {
    await this.#released;
    return this.inner.classify(request);
  };
}

export type Harness = Readonly<{
  connectionId: string;
  /** The session superuser, which only the shared fixture helper uses. */
  fixtureOwner: Client;
  /** Reads and the few writes that stand in for time passing, as the migrator. */
  owner: Client;
  publicId: string;
  secret: string;
  web: Client;
  worker: Client;
}>;

export type Story = Readonly<{
  actor: Readonly<{ actorAuthUserId: string; actorMemberId: string }>;
  fixture: MatchedWebhookFixture;
}>;

export function workerPorts(harness: Harness) {
  const query = executor(harness.worker);
  const alerts = createOperatorAlertRepository(query);
  const webhooks = createSendingWebhookRepository(query);
  const replies = createSendingReplyRepository(query);
  const history = createSendingHistoryRepository(query, async () => []);
  const intake = createTriageIntakeRepository(query);
  const classification = createTriageClassificationRepository(query);
  const replySends = createTriageReplySendRepository(query);
  const outbox = createOutboxRepository(query);
  return Object.freeze({
    alerts,
    classification,
    history,
    intake,
    invalidation: createContactInvalidationRepository(query),
    outbox,
    replies,
    replySends,
    webhooks,
  });
}

export function webPorts(harness: Harness) {
  const query = executor(harness.web);
  return Object.freeze({
    reads: createTriageReadRepository(query),
    threads: createTriageThreadRepository(query),
  });
}

export async function createStory(harness: Harness): Promise<Story> {
  const fixture = matchedWebhookFixture();
  await insertMatchedWebhookFixture(
    harness.fixtureOwner,
    harness.connectionId,
    fixture,
  );
  // The badge reads My roles once a Member has an assigned Role, so each
  // story's badge counts that story's threads and nothing another lane left.
  await harness.owner.query(
    `update app.roles set assigned_member_id=$2::uuid where id=$1::uuid`,
    [fixture.roleId, fixture.memberId],
  );
  // The shared fixture leaves the candidacy surfaced. A published candidate is
  // the one whose reply may move it to replied, so take it there through the
  // pipeline's own door, as Review and Publish do.
  for (const [toState, sourceType, sourceId] of [
    ["cpl_approved", "review_action", null],
    ["published", "campaign_membership", fixture.membershipId],
  ] as const) {
    const moved = await one<{ outcome: string }>(
      harness.owner,
      `select outcome from private.transition_candidate(
         $1::uuid,$2::app.candidate_pipeline_state,'member',$3::uuid,null,null,
         null,$4,$5::uuid,null,null,now(),null,null,null)`,
      [fixture.candidacyId, toState, fixture.memberId, sourceType, sourceId],
    );
    assert.equal(moved.outcome, "transitioned");
  }
  return Object.freeze({
    actor: Object.freeze({
      actorAuthUserId: fixture.authUserId,
      actorMemberId: fixture.memberId,
    }),
    fixture,
  });
}

/** The authenticated route and its inbox processor, as production runs them. */
export async function deliverWebhook(
  harness: Harness,
  story: Story,
  reply: Readonly<{
    body: string | null;
    emailId: string;
    occurredAt: Date;
    /** An address no enrollment owns: the reply arrives unmatched. */
    unknownSender?: string;
    threadId: string;
  }>,
): Promise<void> {
  const ports = workerPorts(harness);
  const correlationId = randomUUID();
  const sender = reply.unknownSender ?? story.fixture.leadEmail;
  const handler = createInstantlyWebhookHandler({
    createStore: () => ({ ...ports.webhooks, close: async () => undefined }),
    loadConfig: () =>
      ({
        instantlyWebhookSecret: harness.secret,
        workerDatabaseUrl: "postgresql://unused.invalid/provena",
      }) as never,
    now: () => new Date(),
    randomId: () => correlationId,
  });
  const response = await handler(
    new Request("http://127.0.0.1/webhook", {
      body: JSON.stringify({
        campaign_id: story.fixture.externalCampaignId,
        email: sender,
        email_account: story.fixture.mailboxAddress,
        email_id: reply.emailId,
        event_type: "reply_received",
        lead_email: sender,
        ...(reply.unknownSender === undefined
          ? { provena_enrollment_id: story.fixture.enrollmentId }
          : {}),
        reply_subject: "Re: Synthetic role",
        reply_text: reply.body,
        step: 1,
        thread_id: reply.threadId,
        timestamp: reply.occurredAt.toISOString(),
        workspace: "tri07-workspace",
      }),
      headers: { Authorization: "Bearer " + harness.secret },
      method: "POST",
    }),
    harness.publicId,
  );
  assert.equal(response.status, 202);
  const accepted = await harness.owner.query<{ data: unknown }>(
    `select event.payload_json as data
     from app.webhook_inbox as inbox
     join app.outbox_events as event
       on event.aggregate_type='webhook_inbox' and event.aggregate_id=inbox.id
     where inbox.provider_connection_id=$1::uuid
       and inbox.correlation_id=$2::uuid
       and event.event_type=$3`,
    [harness.connectionId, correlationId, webhookProcessEventName],
  );
  for (const row of accepted.rows) {
    const result = await new InngestTestEngine({
      function: createProcessWebhookInbox(
        inngest(),
        {
          ...ports.webhooks,
          ...ports.replies,
          ...ports.invalidation,
          ...ports.alerts,
        } as ProcessWebhookInboxDatabase,
        { claimToken: randomUUID, now: () => new Date() },
        { record: () => undefined },
      ),
    }).execute({ events: [{ data: row.data, name: webhookProcessEventName }] });
    assert.equal(result.error, undefined);
  }
}

/** One inbound email as the history poll reduces it. */
export async function deliverPoll(
  harness: Harness,
  story: Story,
  reply: Readonly<{
    body: string | null;
    emailId: string;
    occurredAt: Date;
    threadId: string;
  }>,
): Promise<void> {
  const ports = workerPorts(harness);
  const reducer = createSendingInboundHistoryReducer({
    alerts: ports.alerts,
    identity: { findEnrollment: ports.webhooks.findSendingEnrollment },
    replies: ports.replies,
    store: {
      recordInboundObservation: ports.history.recordInboundObservation,
      recordReplyContent: ports.replies.recordReplyContent,
      recordUnattributedInbound: ports.replies.recordUnattributedInbound,
    },
  });
  const now = new Date();
  const observation: SendingMailObservation = {
    bodyHtml: null,
    bodyText: reply.body,
    campaignId: story.fixture.externalCampaignId,
    createdAt: new Date(reply.occurredAt.valueOf() + 1_000).toISOString(),
    direction: "inbound",
    externalConversationId: reply.threadId,
    externalMessageId: "<" + reply.emailId + "@example.invalid>",
    fromEmail: story.fixture.leadEmail,
    id: reply.emailId,
    leadEmail: story.fixture.leadEmail,
    // The provider lead the shared fixture's address ownership records.
    leadId: `lead-${story.fixture.enrollmentId}`,
    mailboxEmail: story.fixture.mailboxAddress,
    occurredAt: reply.occurredAt.toISOString(),
    providerStep: "1",
    rawType: 2,
    subject: "Re: Synthetic role",
    toEmails: [story.fixture.mailboxAddress],
  };
  const result = await reducer.reduce({
    claim: {
      cursor: null,
      cursorId: randomUUID(),
      kind: "inbound",
      mailboxEmail: story.fixture.mailboxAddress,
      previousCursors: [],
      providerCampaignId: story.fixture.externalCampaignId,
      providerConnectionId: harness.connectionId,
      scanLowerBound: new Date(now.valueOf() - 3_600_000),
      scanUpperBound: now,
      watermarkAt: null,
    },
    observation,
    observedAt: now,
  });
  assert.equal(result.outcome, "applied");
}

/**
 * The generic dispatcher over exactly `eventTypes`, publishing through the
 * production publisher into a captured sender.
 */
export async function dispatch(
  harness: Harness,
  eventTypes: readonly string[],
  now: Date = new Date(),
): Promise<readonly Captured[]> {
  const ports = workerPorts(harness);
  const captured: Captured[] = [];
  for (;;) {
    const result = await dispatchOutboxBatch(
      {
        alerts: ports.alerts,
        dispatch: ports.outbox,
        publisher: createOutboxPublisher({
          send: async (event) => {
            captured.push(event);
            return { ids: [event.id] };
          },
        }),
      },
      {
        batchSize: 50,
        claimToken: randomUUID(),
        eventTypes,
        leaseSeconds: 300,
        now,
        workerId: "triage-acceptance",
      },
    );
    for (const outcome of result.outcomes) {
      assert.equal(outcome.outcome, "published", outcome.reasonCode ?? "");
    }
    if (result.outcomes.length === 0) return captured;
  }
}

export function forMessage(events: readonly Captured[], messageId: string) {
  return events.filter(
    (event) => (event.data as { recordId?: unknown }).recordId === messageId,
  );
}

export async function acceptDelivery(
  harness: Harness,
  event: Captured,
  now: Date = new Date(),
): Promise<Record<string, unknown>> {
  const ports = workerPorts(harness);
  const result = await new InngestTestEngine({
    function: createAcceptReply(
      inngest(),
      { ...ports.intake, ...ports.alerts },
      true,
      () => now,
    ),
  }).execute({ events: [{ data: event.data, name: event.name }] });
  assert.equal(result.error, undefined);
  return result.result as Record<string, unknown>;
}

export async function classifyDelivery(
  harness: Harness,
  event: Captured,
  classifier: ReplyClassifierPort,
): Promise<Record<string, unknown>> {
  const ports = workerPorts(harness);
  const result = await new InngestTestEngine({
    function: createClassifyReply(inngest(), ports.classification, classifier),
  }).execute({ events: [{ data: event.data, name: event.name }] });
  assert.equal(result.error, undefined);
  return result.result as Record<string, unknown>;
}

async function reconcile(harness: Harness, now: Date) {
  const ports = workerPorts(harness);
  const idle: SendingHistoryPageProcessor = {
    processPage: async () => {
      throw new Error("triage_acceptance_history_not_claimed");
    },
  };
  const result = await new InngestTestEngine({
    function: createReconcileSending(
      inngest(),
      // No history resource is claimed: this run is the Triage hooks alone.
      unavailableSendingHistoryCursorStore,
      { attribution: idle, inbound: idle, outbound: idle },
      null,
      null,
      null,
      { now: () => now, token: randomUUID },
      null,
      null,
      null,
      undefined,
      null,
      null,
      {
        config: { openAiApiKey: "unused-fake", triageClassifierEnabled: true },
        store: {
          ...ports.intake,
          ...ports.classification,
          // The gate-free stuck sweep runs in every reconcile, so this
          // phase-1 run drives the real function too.
          sweepStuckTriageReplySends:
            ports.replySends.sweepStuckTriageReplySends,
          sweepStaleAmbiguousTriageReplySends:
            ports.replySends.sweepStaleAmbiguousTriageReplySends,
        },
      },
    ),
  }).execute({
    events: [
      { data: { cron: "*/5 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
  assert.equal(result.error, undefined);
}

export async function messageFor(
  harness: Harness,
  emailId: string,
): Promise<Readonly<{ conversationId: string; messageId: string }>> {
  const row = await one<{ conversation_id: string; message_id: string }>(
    harness.owner,
    `select message.id::text as message_id,
       message.conversation_id::text as conversation_id
     from app.messages as message
     where message.provider_connection_id=$1::uuid
       and message.direction='inbound'
       and message.external_message_id=$2`,
    [harness.connectionId, emailId],
  );
  return Object.freeze({
    conversationId: row.conversation_id,
    messageId: row.message_id,
  });
}

export async function replyFacts(harness: Harness, messageId: string) {
  return one<{
    acknowledged_generation: number | null;
    backfill_count: number;
    classification_state: string;
    current_label: string | null;
    current_label_source: string | null;
    dispatch_attempt: number;
    dispatch_generation: number;
    handoff_state: string;
    jobs: number;
    predicted_label: string | null;
    trigger_kinds: string[] | null;
    triage_accepted: boolean;
  }>(
    harness.owner,
    `select reply.classification_state, reply.current_label::text,
       reply.current_label_source, reply.predicted_label::text,
       reply.triage_accepted_at is not null as triage_accepted,
       handoff.state as handoff_state, handoff.acknowledged_generation,
       handoff.backfill_count, handoff.dispatch_attempt,
       handoff.dispatch_generation,
       (select pg_catalog.count(*)::int4 from app.reply_classification_jobs as job
        where job.message_id=reply.message_id) as jobs,
       (select pg_catalog.array_agg(job.trigger_kind order by job.attempt_number)
        from app.reply_classification_jobs as job
        where job.message_id=reply.message_id) as trigger_kinds
     from app.replies as reply
     join app.reply_classification_handoffs as handoff
       on handoff.message_id=reply.message_id
     where reply.message_id=$1::uuid`,
    [messageId],
  );
}

/** Story 1: duplicate webhook and poll deliveries converge. */
async function duplicateDeliveriesConverge(harness: Harness): Promise<void> {
  const story = await createStory(harness);
  const reply = {
    body: "Happy to talk about the role next week.",
    emailId: "tri07-dup-" + randomUUID(),
    occurredAt: new Date(Date.now() - 60_000),
    threadId: "tri07-dup-thread-" + randomUUID(),
  };
  await deliverWebhook(harness, story, reply);
  await deliverWebhook(harness, story, reply);
  await deliverPoll(harness, story, reply);
  await deliverPoll(harness, story, reply);
  const { conversationId, messageId } = await messageFor(
    harness,
    reply.emailId,
  );

  const thread = await one<{ inbound: number; threads: number }>(
    harness.owner,
    `select
       (select pg_catalog.count(*)::int4 from app.conversations as conversation
        where conversation.candidacy_id=$1::uuid
          and conversation.triage_state is not null) as threads,
       (select pg_catalog.count(*)::int4 from app.messages as message
        join app.replies as reply on reply.message_id=message.id
        where message.conversation_id=$2::uuid) as inbound`,
    [story.fixture.candidacyId, conversationId],
  );
  assert.deepEqual(thread, { inbound: 1, threads: 1 });

  const handoffs = forMessage(
    await dispatch(harness, [replyHandoffEventName]),
    messageId,
  );
  assert.equal(handoffs.length, 1);
  const first = await acceptDelivery(harness, handoffs[0]!);
  assert.equal(first.outcome, "accepted");
  assert.equal(first.acknowledgement, "accepted");
  assert.equal(first.classificationState, "requested");
  const redelivered = await acceptDelivery(harness, handoffs[0]!);
  assert.equal(redelivered.outcome, "already_accepted");

  const classifier = new FakeReplyClassifier("success");
  const classifications = forMessage(
    await dispatch(harness, [triageClassificationRunRequestedEventName]),
    (
      await one<{ id: string }>(
        harness.owner,
        `select id::text from app.reply_classification_jobs where message_id=$1::uuid`,
        [messageId],
      )
    ).id,
  );
  assert.equal(classifications.length, 1);
  await classifyDelivery(harness, classifications[0]!, classifier);
  await classifyDelivery(harness, classifications[0]!, classifier);
  assert.equal(classifier.requests.length, 1);

  const facts = await replyFacts(harness, messageId);
  assert.equal(facts.handoff_state, "accepted");
  assert.equal(facts.acknowledged_generation, 1);
  assert.equal(facts.jobs, 1);
  assert.equal(facts.classification_state, "labelled");
  assert.equal(facts.current_label, "interested");
  assert.equal(facts.current_label_source, "ai");
  const transitions = await one<{ replied: number }>(
    harness.owner,
    `select pg_catalog.count(*)::int4 as replied from app.candidate_state_events
     where candidacy_id=$1::uuid and to_state='replied'`,
    [story.fixture.candidacyId],
  );
  assert.equal(transitions.replied, 1);
}

/** Story 2: a relabel made mid-classification survives its completion. */
async function relabelSurvivesSlowClassification(
  harness: Harness,
): Promise<void> {
  const story = await createStory(harness);
  const reply = {
    body: "Please tell me more about the team.",
    emailId: "tri07-slow-" + randomUUID(),
    occurredAt: new Date(Date.now() - 60_000),
    threadId: "tri07-slow-thread-" + randomUUID(),
  };
  await deliverWebhook(harness, story, reply);
  const { conversationId, messageId } = await messageFor(
    harness,
    reply.emailId,
  );
  const [handoff] = forMessage(
    await dispatch(harness, [replyHandoffEventName]),
    messageId,
  );
  assert.ok(handoff);
  assert.equal((await acceptDelivery(harness, handoff)).outcome, "accepted");
  const job = await one<{ id: string }>(
    harness.owner,
    `select id::text from app.reply_classification_jobs where message_id=$1::uuid`,
    [messageId],
  );
  const [event] = forMessage(
    await dispatch(harness, [triageClassificationRunRequestedEventName]),
    job.id,
  );
  assert.ok(event);

  const classifier = new HeldClassifier();
  const running = classifyDelivery(harness, event, classifier);
  await eventually(
    async () =>
      (
        await one<{ status: string }>(
          harness.owner,
          `select status::text from app.reply_classification_jobs where id=$1::uuid`,
          [job.id],
        )
      ).status === "processing",
    "the classification was never claimed",
  );

  const web = webPorts(harness);
  const loaded = await web.reads.loadTriageThread({
    actor: story.actor,
    conversationId,
  });
  assert.equal(loaded.outcome, "loaded");
  if (loaded.outcome !== "loaded") return;
  assert.equal(loaded.thread.classification.jobLive, true);
  const relabelled = await web.threads.relabelTriageThread({
    actor: story.actor,
    conversationId,
    correlationId: randomUUID(),
    expectedLockVersion: loaded.thread.triageLockVersion,
    idempotencyKey: randomUUID(),
    label: "not_interested",
  });
  assert.equal(relabelled.outcome, "relabelled");

  classifier.release();
  await running;
  assert.equal(classifier.inner.requests.length, 1);

  const facts = await replyFacts(harness, messageId);
  assert.equal(facts.classification_state, "labelled");
  assert.equal(facts.predicted_label, "interested");
  assert.equal(facts.current_label, "not_interested");
  assert.equal(facts.current_label_source, "member");
  const history = await harness.owner.query<{ label: string; source: string }>(
    `select to_label::text as label, source::text from app.reply_label_events
     where reply_message_id=$1::uuid`,
    [messageId],
  );
  assert.deepEqual(
    history.rows.map((row) => `${row.source}:${row.label}`).sort(),
    ["ai:interested", "member:not_interested"],
  );
  const reread = await web.reads.loadTriageThread({
    actor: story.actor,
    conversationId,
  });
  assert.equal(reread.outcome, "loaded");
  if (reread.outcome !== "loaded") return;
  assert.equal(reread.thread.label.current, "not_interested");
  assert.equal(reread.thread.label.source, "member");
  assert.equal(reread.thread.classification.predictedLabel, "interested");
}

/** Story 3: a reply after handling and the enrollment's stop reopens the thread. */
async function lateReplyReopens(harness: Harness): Promise<void> {
  const story = await createStory(harness);
  const classifyPendingReply = async (messageId: string) => {
    assert.equal(await badge(harness, story), 0);
    const job = await one<{ id: string }>(
      harness.owner,
      "select id::text from app.reply_classification_jobs where message_id=$1::uuid",
      [messageId],
    );
    const events = forMessage(
      await dispatch(harness, [triageClassificationRunRequestedEventName]),
      job.id,
    );
    assert.equal(events.length, 1);
    await classifyDelivery(
      harness,
      events[0]!,
      new FakeReplyClassifier("success"),
    );
    assert.equal(await badge(harness, story), 1);
  };
  const threadId = "tri07-late-thread-" + randomUUID();
  const firstReply = {
    body: "Not the right time for me.",
    emailId: "tri07-late-a-" + randomUUID(),
    occurredAt: new Date(Date.now() - 3_600_000),
    threadId,
  };
  await deliverWebhook(harness, story, firstReply);
  const first = await messageFor(harness, firstReply.emailId);
  const [handoff] = forMessage(
    await dispatch(harness, [replyHandoffEventName]),
    first.messageId,
  );
  assert.ok(handoff);
  assert.equal((await acceptDelivery(harness, handoff)).outcome, "accepted");

  const web = webPorts(harness);
  await classifyPendingReply(first.messageId);
  assert.deepEqual(await badge(harness, story), 1);
  const opened = await web.threads.openTriageThread({
    actor: story.actor,
    conversationId: first.conversationId,
    correlationId: randomUUID(),
  });
  assert.equal(opened.outcome, "opened");
  assert.deepEqual(await badge(harness, story), 0);
  const beforeDecline = await web.reads.loadTriageThread({
    actor: story.actor,
    conversationId: first.conversationId,
  });
  assert.equal(beforeDecline.outcome, "loaded");
  if (beforeDecline.outcome !== "loaded") return;
  const declined = await one<{ outcome: string }>(
    harness.web,
    `select outcome from private.decline_triage_thread(
       $1::uuid,$2::uuid,$3::uuid,$4::int8,$5::uuid,$6::uuid,$7::jsonb,null)`,
    [
      story.actor.actorMemberId,
      story.actor.actorAuthUserId,
      first.conversationId,
      beforeDecline.thread.triageLockVersion,
      randomUUID(),
      randomUUID(),
      JSON.stringify(["not_a_fit_for_role"]),
    ],
  );
  assert.equal(declined.outcome, "declined");
  assert.deepEqual(await badge(harness, story), 0);

  const stopped = await one<{ status: string }>(
    harness.owner,
    `select status::text from app.sequence_enrollments where id=$1::uuid`,
    [story.fixture.enrollmentId],
  );
  assert.notEqual(stopped.status, "active");

  const lateReply = {
    body: "Actually, circumstances changed. Can we talk?",
    emailId: "tri07-late-b-" + randomUUID(),
    occurredAt: new Date(Date.now() - 60_000),
    threadId,
  };
  await deliverPoll(harness, story, lateReply);
  const late = await messageFor(harness, lateReply.emailId);
  assert.equal(late.conversationId, first.conversationId);

  const thread = await one<{
    close_outcome: string | null;
    reopened: boolean;
    reopened_from_outcome: string | null;
    triage_state: string;
  }>(
    harness.owner,
    `select triage_state, close_outcome, reopened_from_outcome,
       reopened_at is not null and reopened_at >= handled_at as reopened
     from app.conversations where id=$1::uuid`,
    [first.conversationId],
  );
  assert.deepEqual(thread, {
    close_outcome: "declined",
    reopened: true,
    reopened_from_outcome: "declined",
    triage_state: "unread",
  });
  // Reopening is immediate; the inbox waits for the new reply's classification.
  assert.deepEqual(await badge(harness, story), 0);

  const [lateHandoff] = forMessage(
    await dispatch(harness, [replyHandoffEventName]),
    late.messageId,
  );
  assert.ok(lateHandoff);
  assert.equal(
    (await acceptDelivery(harness, lateHandoff)).outcome,
    "accepted",
  );
  await classifyPendingReply(late.messageId);
  const reloaded = await web.reads.loadTriageThread({
    actor: story.actor,
    conversationId: first.conversationId,
  });
  assert.equal(reloaded.outcome, "loaded");
  if (reloaded.outcome !== "loaded") return;
  assert.equal(reloaded.thread.triageState, "unread");
  assert.equal(reloaded.thread.closing.reopenedFromOutcome, "declined");
  assert.equal(reloaded.thread.latestReplyMessageId, late.messageId);

  const unchanged = await one<{ replied: number; status: string }>(
    harness.owner,
    `select enrollment.status::text,
       (select pg_catalog.count(*)::int4 from app.candidate_state_events as event
        where event.candidacy_id=$2::uuid and event.to_state='replied') as replied
     from app.sequence_enrollments as enrollment where enrollment.id=$1::uuid`,
    [story.fixture.enrollmentId, story.fixture.candidacyId],
  );
  assert.deepEqual(unchanged, { replied: 1, status: stopped.status });
}

export async function badge(harness: Harness, story: Story): Promise<number> {
  const result = await webPorts(harness).reads.loadTriageBadge(story.actor);
  assert.equal(result.outcome, "loaded");
  return result.outcome === "loaded" ? result.count : -1;
}

/** Story 4: a body-less reply waits, then is classified once its body lands. */
async function bodylessReplyClassifiedOnArrival(
  harness: Harness,
): Promise<void> {
  const story = await createStory(harness);
  const reply = {
    emailId: "tri07-bodyless-" + randomUUID(),
    occurredAt: new Date(Date.now() - 120_000),
    threadId: "tri07-bodyless-thread-" + randomUUID(),
  };
  await deliverWebhook(harness, story, { ...reply, body: null });
  const { conversationId, messageId } = await messageFor(
    harness,
    reply.emailId,
  );
  const [handoff] = forMessage(
    await dispatch(harness, [replyHandoffEventName]),
    messageId,
  );
  assert.ok(handoff);
  const accepted = await acceptDelivery(harness, handoff);
  assert.equal(accepted.outcome, "accepted");
  assert.equal(accepted.classificationState, "awaiting_content");

  const web = webPorts(harness);
  const waiting = await web.reads.loadTriageThread({
    actor: story.actor,
    conversationId,
  });
  assert.equal(waiting.outcome, "loaded");
  if (waiting.outcome !== "loaded") return;
  assert.equal(waiting.thread.classification.state, "awaiting_content");
  assert.equal(waiting.thread.messages.at(-1)?.contentAvailable, false);
  assert.equal(waiting.thread.messages.at(-1)?.body, null);

  // Reconcile before the body arrives requests nothing for this reply.
  await reconcile(harness, new Date());
  assert.equal((await replyFacts(harness, messageId)).jobs, 0);

  await deliverPoll(harness, story, {
    ...reply,
    body: "Yes, I would like to hear more.",
  });
  const attached = await one<{ content_availability: string }>(
    harness.owner,
    `select content_availability from app.messages where id=$1::uuid`,
    [messageId],
  );
  assert.equal(attached.content_availability, "available");

  await reconcile(harness, new Date());
  const requested = await replyFacts(harness, messageId);
  assert.equal(requested.jobs, 1);
  assert.deepEqual(requested.trigger_kinds, ["content_arrived"]);
  assert.equal(requested.classification_state, "requested");

  const job = await one<{ id: string }>(
    harness.owner,
    `select id::text from app.reply_classification_jobs where message_id=$1::uuid`,
    [messageId],
  );
  const [event] = forMessage(
    await dispatch(harness, [triageClassificationRunRequestedEventName]),
    job.id,
  );
  assert.ok(event);
  const classifier = new FakeReplyClassifier("success");
  await classifyDelivery(harness, event, classifier);
  assert.equal(classifier.requests.length, 1);
  assert.equal(
    classifier.requests[0]?.input.messages.at(-1)?.body,
    "Yes, I would like to hear more.",
  );

  // A later reconcile finds nothing left to request.
  await reconcile(harness, new Date());
  const labelled = await replyFacts(harness, messageId);
  assert.equal(labelled.jobs, 1);
  assert.equal(labelled.classification_state, "labelled");
  assert.equal(labelled.current_label, "interested");
}

/** Story 5: aged handoffs are accepted without spending Sending's budget. */
async function agedHandoffsAcceptedWithoutBudget(
  harness: Harness,
): Promise<void> {
  const pendingStory = await createStory(harness);
  const failedStory = await createStory(harness);
  const pendingReply = {
    body: "Checking in on this role.",
    emailId: "tri07-aged-pending-" + randomUUID(),
    occurredAt: new Date(Date.now() - 7_200_000),
    threadId: "tri07-aged-pending-thread-" + randomUUID(),
  };
  const failedReply = {
    body: "Is this still open?",
    emailId: "tri07-aged-failed-" + randomUUID(),
    occurredAt: new Date(Date.now() - 7_200_000),
    threadId: "tri07-aged-failed-thread-" + randomUUID(),
  };
  await deliverWebhook(harness, failedStory, failedReply);
  const failed = await messageFor(harness, failedReply.emailId);
  // The only producer of a failed handoff: Sending's recovery exhausting its
  // generation budget while every publication attempt fails.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await harness.owner.query(
      `update app.outbox_events as event_row
       set status='failed', last_error_code='outbox_attempt_budget_exhausted'
       from app.reply_classification_handoffs as handoff
       where handoff.message_id=$1::uuid
         and event_row.id=handoff.current_outbox_event_id`,
      [failed.messageId],
    );
    await harness.worker.query(
      `select * from private.recover_reply_classification_handoffs(50, now())`,
    );
  }
  await deliverWebhook(harness, pendingStory, pendingReply);
  const pending = await messageFor(harness, pendingReply.emailId);
  // Published, then never consumed: Triage's worker was not yet deployed.
  const published = forMessage(
    await dispatch(harness, [replyHandoffEventName]),
    pending.messageId,
  );
  assert.equal(published.length, 1);

  const before = {
    failed: await replyFacts(harness, failed.messageId),
    pending: await replyFacts(harness, pending.messageId),
  };
  assert.equal(before.failed.handoff_state, "failed");
  assert.equal(before.pending.handoff_state, "pending");
  assert.equal(before.failed.triage_accepted, false);
  assert.equal(before.pending.triage_accepted, false);
  const outboxBefore = await handoffOutboxCount(harness, [
    failed.messageId,
    pending.messageId,
  ]);

  const now = new Date(Date.now() + dueHandoffAgeMilliseconds);
  // The hook takes at most fifty rows per run and this lane shares its
  // database, so run it until both replies are reached.
  for (let run = 0; run < 10; run += 1) {
    await reconcile(harness, now);
    const [failedNow, pendingNow] = await Promise.all([
      replyFacts(harness, failed.messageId),
      replyFacts(harness, pending.messageId),
    ]);
    if (failedNow.triage_accepted && pendingNow.handoff_state === "accepted")
      break;
  }

  const after = {
    failed: await replyFacts(harness, failed.messageId),
    pending: await replyFacts(harness, pending.messageId),
  };
  assert.equal(after.pending.triage_accepted, true);
  assert.equal(after.pending.handoff_state, "accepted");
  assert.equal(after.pending.acknowledged_generation, 1);
  assert.equal(after.pending.jobs, 1);
  assert.equal(after.failed.triage_accepted, true);
  // Nothing was ever published for it, so nothing is acknowledged and the
  // handoff stays Sending's failed row until Sending's own backfill revives it.
  assert.equal(after.failed.handoff_state, "failed");
  assert.equal(after.failed.jobs, 1);
  for (const key of ["failed", "pending"] as const) {
    assert.equal(after[key].backfill_count, before[key].backfill_count);
    assert.equal(after[key].dispatch_attempt, before[key].dispatch_attempt);
    assert.equal(
      after[key].dispatch_generation,
      before[key].dispatch_generation,
    );
  }
  assert.equal(
    await handoffOutboxCount(harness, [failed.messageId, pending.messageId]),
    outboxBefore,
  );
  const refused = await one<{ open: number }>(
    harness.owner,
    `select pg_catalog.count(*)::int4 as open from app.operator_tasks
     where dedupe_key=$1 and status='open'`,
    ["triage_ack_refused:" + failed.messageId],
  );
  assert.equal(refused.open, 1);
  // Acceptance queues classification; neither new job has produced a label yet.
  assert.equal(after.pending.classification_state, "requested");
  assert.equal(after.failed.classification_state, "requested");
  assert.equal(await badge(harness, pendingStory), 0);
  assert.equal(await badge(harness, failedStory), 0);
}

async function handoffOutboxCount(
  harness: Harness,
  messageIds: readonly string[],
): Promise<number> {
  const row = await one<{ count: number }>(
    harness.owner,
    `select pg_catalog.count(*)::int4 as count from app.outbox_events
     where event_type=$1 and payload_json->>'recordId' = any($2::text[])`,
    [replyHandoffEventName, messageIds],
  );
  return row.count;
}

/**
 * Connects the lane's clients, selects a synthetic Instantly connection and
 * runs `stories` in order, closing every client afterwards.
 * `label` names this lane's rows, so two lanes on one database stay apart.
 */
export async function runTriageAcceptanceStories(
  databaseUrl: string,
  label: string,
  stories: readonly (readonly [string, (harness: Harness) => Promise<void>])[],
  globalSending = false,
): Promise<void> {
  const connect = async (name: string, role: string | null) => {
    const client = new Client({
      application_name: name,
      connectionString: databaseUrl,
      connectionTimeoutMillis: 10_000,
      query_timeout: 30_000,
      // The repositories read int8 as the runtime's Prisma client returns it.
      types: {
        getTypeParser: (oid, format) =>
          oid === 20
            ? (value: string) => BigInt(value)
            : pgTypes.getTypeParser(oid, format),
      },
    });
    await client.connect();
    if (role !== null) await client.query(`set role ${role}`);
    return client;
  };
  const fixtureOwner = await connect(
    `provena_${label}_acceptance_fixture`,
    null,
  );
  const clients = [fixtureOwner];
  try {
    await fixtureOwner.query(
      "grant provena_web, provena_worker to postgres with inherit false, set true",
    );
    const owner = await connect(
      `provena_${label}_acceptance_owner`,
      "provena_migrator",
    );
    clients.push(owner);
    const worker = await connect(
      `provena_${label}_acceptance_worker`,
      "provena_worker",
    );
    clients.push(worker);
    const web = await connect(`provena_${label}_acceptance_web`, "provena_web");
    clients.push(web);
    let connectionId: string = randomUUID();
    let publicId: string = randomUUID();
    const creatorAuthUserId = randomUUID();
    const creatorMemberId = randomUUID();
    await fixtureOwner.query("begin");
    try {
      await fixtureOwner.query("insert into auth.users(id) values($1::uuid)", [
        creatorAuthUserId,
      ]);
      await fixtureOwner.query("set local role provena_migrator");
      await fixtureOwner.query(
        `insert into app.members(id,auth_user_id,email,display_name)
         values($1::uuid,$2::uuid,$3,$4)`,
        [
          creatorMemberId,
          creatorAuthUserId,
          `${label}-${creatorMemberId}@example.invalid`,
          `${label.toUpperCase()} acceptance connection owner`,
        ],
      );
      // Positive reply sending needs the canonical global identity mapping.
      // Reuse an earlier synthetic lane's connection without changing its health.
      const existing = globalSending
        ? await fixtureOwner.query<{ id: string; public_id: string }>(
            "select id,public_id from app.provider_connections where provider='instantly' and scope_type='global' and scope_key='global'",
          )
        : { rows: [] };
      if (existing.rows[0]) {
        connectionId = existing.rows[0].id;
        publicId = existing.rows[0].public_id;
      } else {
        await fixtureOwner.query(
          `insert into app.provider_connections(
             id,provider,scope_type,scope_key,display_name,status,connected_at,
             config_json,capabilities_json,public_id,created_by_member_id)
           values($1::uuid,'instantly',$6,$2,$3,
             'connected',now(),'{}','{}',$4::uuid,$5::uuid)`,
          [
            connectionId,
            globalSending ? "global" : `${label}-${connectionId}`,
            `${label.toUpperCase()} acceptance`,
            publicId,
            creatorMemberId,
            globalSending ? "global" : "workspace",
          ],
        );
      }
      await fixtureOwner.query("commit");
    } catch (error) {
      await fixtureOwner.query("rollback").catch(() => undefined);
      throw error;
    }
    const harness: Harness = Object.freeze({
      connectionId,
      fixtureOwner,
      owner,
      publicId,
      secret: `${label}-webhook-${randomUUID()}`,
      web,
      worker,
    });
    for (const [name, story] of stories) {
      await story(harness);
      console.log(`PASS ${name}`);
    }
  } finally {
    for (const client of clients.reverse()) {
      await client.end().catch(() => undefined);
    }
  }
}

export async function verifyTriagePhase1Acceptance(
  databaseUrl: string,
): Promise<void> {
  await runTriageAcceptanceStories(databaseUrl, "tri07", [
    ["duplicate webhook and poll", duplicateDeliveriesConverge],
    ["relabel during a slow classification", relabelSurvivesSlowClassification],
    ["late reply after handling and stop", lateReplyReopens],
    ["body-less reply classified on arrival", bodylessReplyClassifiedOnArrival],
    ["aged handoffs through the due list", agedHandoffsAcceptedWithoutBudget],
  ]);
}
