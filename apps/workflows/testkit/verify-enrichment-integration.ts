import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import type { EnrichmentMemberStore } from "@provena/application";
import {
  campaignMemberEnrichmentRequestedEventName,
  campaignMemberEnrichmentRequestedSchema,
  publicationEnrichmentRequestedEnvelopeSchema,
  type CampaignMemberEnrichmentRequested,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import {
  FakeContactEnrichmentDiscovery,
  FakeContactEnrichmentProvider,
  RecordingEventPublisher,
} from "@provena/testkit";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import {
  cleanEnrichmentRuntimeFixtures,
  seedEnrichmentRuntimeFixture,
  type EnrichmentRuntimeFixture,
} from "../../../scripts/local/verify-enrichment-database-access.js";
import { createA2OutboxDispatcher } from "../src/inngest/a2-outbox-dispatcher.js";
import {
  createEnrichCampaignMember,
  deadLetterEnrichmentMember,
  enrichmentMemberMaximumCycles,
} from "../src/inngest/enrich-campaign-member.js";
import { createOutboxDispatcher } from "../src/inngest/outbox-dispatcher.js";
import {
  createEnrichPublication,
  enrichPublication,
} from "../src/inngest/enrich-publication.js";
import type {
  EnrichmentDeliverySteps,
  EnrichmentTransportEvent,
} from "../src/inngest/enrichment-delivery.js";
import { recoverEnrichmentDeliveries } from "../src/inngest/enrichment-recovery.js";
import { probeEnrichmentConnection } from "../src/inngest/enrichment-connection-probe.js";

const failureMessage =
  "The local enrichment workflow integration check failed.";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resultField(value: unknown, key: string): unknown {
  if (!record(value) || !Object.hasOwn(value, key))
    throw new Error(failureMessage);
  return value[key];
}

/** Only explicit test factories can select these transports; no request leaves this process. */
function client() {
  return new Inngest({
    id: "enrichment-runtime-proof",
    isDev: true,
    fetch: async () => {
      throw new Error("enrichment_test_network_forbidden");
    },
  });
}

function discovery() {
  const provider = new FakeContactEnrichmentDiscovery();
  provider.respondWith("permissions", {
    kind: "response",
    status: 200,
    body: {
      api_version: "2025-11-01",
      token_limit_rpm: null,
      endpoints: [
        {
          path: "/person/contact/enrich",
          category: "Person",
          status: "enabled",
          effective_rate_limit_rpm: null,
          fields: {
            enabled: [
              "contact.personal_emails.email",
              "contact.personal_emails.status",
            ],
            disabled: [],
          },
        },
      ],
    },
  });
  return provider; // The default credit fixture deliberately retains unknown credits.
}

function contact(fixture: EnrichmentRuntimeFixture) {
  const provider = new FakeContactEnrichmentProvider();
  provider.respondWith({
    kind: "response",
    status: 200,
    headers: { "x-credits-used": "1.25" },
    body: [
      {
        matched_on: `https://www.linkedin.com/in/${fixture.personId}`,
        match_type: "professional_network_profile_url",
        matches: [
          {
            confidence_score: 1,
            person_data: {
              contact: {
                personal_emails: [
                  {
                    email: `synthetic-${fixture.personId}@example.test`,
                    status: "deliverable",
                  },
                ],
              },
            },
          },
        ],
      },
    ],
  });
  return provider;
}

/** Inspect the actual safe checkpoint/event boundary, never raw provider results. */
function safeHistory(value: unknown) {
  const text = JSON.stringify(value);
  assert.equal(
    /linkedin[.]com|@example[.]test|personal_emails|profileUrl|claimToken|permitId|x-credits-used/.test(
      text ?? "",
    ),
    false,
  );
}

/** A deterministic transport journal, distinct from the SDK engine used below. */
function journal(failSend = false) {
  const checkpoints = new Map<string, unknown>();
  const events: EnrichmentTransportEvent[] = [];
  let failNext = failSend;
  const steps: EnrichmentDeliverySteps = {
    async run(id, operation) {
      if (checkpoints.has(id)) return checkpoints.get(id);
      const result = await operation();
      safeHistory(result);
      checkpoints.set(id, result);
      return result;
    },
    async sendEvent(id, event) {
      safeHistory(event);
      if (checkpoints.has(id)) return checkpoints.get(id);
      if (failNext) {
        failNext = false;
        throw new Error("synthetic_transport_interrupted");
      }
      events.push(event);
      const result = { ids: [event.id] };
      checkpoints.set(id, result);
      return result;
    },
  };
  return { steps, checkpoints, events };
}

async function member(
  store: EnrichmentMemberStore,
  provider: FakeContactEnrichmentProvider,
  data: CampaignMemberEnrichmentRequested,
) {
  const history: unknown[] = [];
  const run = await new InngestTestEngine({
    function: createEnrichCampaignMember(client(), store, provider),
    // Sleep is a non-runnable SDK checkpoint. Resolve only its named transport
    // boundary; every claim still uses real DB time and the persisted deadline.
    steps: Array.from(
      { length: enrichmentMemberMaximumCycles - 1 },
      (_, cycle) => ({
        id: `wait-for-enrichment-admission-${cycle}`,
        handler: () => undefined,
      }),
    ),
    transformCtx: (context) => {
      const mocked = mockCtx(context);
      const original = mocked.step.run;
      const capturing: typeof original = Object.assign(
        (
          id: Parameters<typeof original>[0],
          handler: Parameters<typeof original>[1],
        ) =>
          original(id, async () => {
            const result = await handler();
            safeHistory(result);
            history.push(result);
            return result;
          }),
        original,
      );
      return { ...mocked, step: { ...mocked.step, run: capturing } };
    },
  }).execute({
    events: [{ name: campaignMemberEnrichmentRequestedEventName, data }],
  });
  safeHistory(run.result);
  return { ...run, history };
}

/** One scheduled scan of a registered dispatcher over the real outbox. */
async function scan(
  workflow: ConstructorParameters<typeof InngestTestEngine>[0]["function"],
) {
  return new InngestTestEngine({ function: workflow }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
}

async function envelope(database: Database, fixture: EnrichmentRuntimeFixture) {
  const result = await database.loadEnrichmentIntent({
    batchId: fixture.batchId,
    requestOutboxId: fixture.requestId,
  });
  assert.equal(result.outcome, "available");
  if (result.outcome !== "available") throw new Error(failureMessage);
  return result.intent.envelope;
}

async function fanout(database: Database, fixture: EnrichmentRuntimeFixture) {
  const transport = journal();
  const result = await enrichPublication(
    database,
    transport.steps,
    await envelope(database, fixture),
    discovery(),
  );
  assert.equal(result.outcome, "completed");
  assert.equal(result.acknowledged, 1);
  assert.equal(transport.events.length, 1);
  return campaignMemberEnrichmentRequestedSchema.parse(
    transport.events[0]?.data,
  );
}

async function state(owner: Client, data: CampaignMemberEnrichmentRequested) {
  const result = await owner.query<{
    state: string;
    delivery_ordinal: number;
    last_claimed_delivery_ordinal: number | null;
    recovery_count: number;
    ambiguity_count: number;
    attempts: number;
    credits_used: string | null;
    member_status: string;
    acknowledged: boolean;
  }>(
    `select w.state,w.delivery_ordinal::integer,w.last_claimed_delivery_ordinal::integer,
      w.recovery_count,w.ambiguity_replacements_used as ambiguity_count,w.dispatch_acknowledged_at is not null as acknowledged,
      m.status::text as member_status,
      (select count(*)::integer from app.enrichment_attempts a where a.work_item_id=w.id) as attempts,
      (select sum(a.provider_credits_used)::text from app.enrichment_attempts a where a.work_item_id=w.id) as credits_used
    from app.enrichment_work_items w join app.campaign_memberships m on m.id=w.campaign_membership_id
    where w.id=$1::uuid`,
    [data.workItemId],
  );
  assert.equal(result.rows.length, 1);
  return result.rows[0]!;
}

/**
 * The rolling retry budget as M4 spends it, read through the same predicate the
 * protected admission uses rather than inferred from a raw attempt count.
 */
async function rollingBudget(owner: Client, membershipId: string) {
  const result = await owner.query<{ admitted: number }>(
    `select pg_catalog.count(*)::integer as admitted from app.enrichment_attempts as attempt
     where attempt.campaign_membership_id=$1::uuid
       and attempt.call_admitted_at>pg_catalog.clock_timestamp()
         -pg_catalog.make_interval(hours=>(select retry_budget_hours from app.enrichment_policy where singleton))`,
    [membershipId],
  );
  return result.rows[0]?.admitted;
}

/** Move only this synthetic wait's due schedule, never an admitted call or immutable timestamp. */
async function due(owner: Client, data: CampaignMemberEnrichmentRequested) {
  await owner.query(
    `update app.enrichment_work_items set recovery_at=clock_timestamp()-interval '1 second',
    next_eligible_at=case when state='waiting' then clock_timestamp()-interval '1 second' else next_eligible_at end
    where id=$1::uuid and state in ('queued','waiting')`,
    [data.workItemId],
  );
}

/**
 * An interrupted call leaves its permit held until the policy's own expiry, and
 * nothing releases it early: that is the point of the two crash cases. Wait for
 * the database to time it out rather than clearing it, which would erase the
 * evidence the case exists to leave behind.
 */
async function permitFree(owner: Client, signal: AbortSignal) {
  // Admission reclaims an expired permit itself, then spaces the next call from
  // the expiry boundary, so waiting only for expiry still loses the first claim.
  const result = await owner.query<{ delay_ms: number }>(`select greatest(0,
    ceil(extract(epoch from (gate.expires_at
      +pg_catalog.make_interval(secs=>policy.call_spacing_seconds)
      -pg_catalog.clock_timestamp()))*1000))::integer as delay_ms
    from app.enrichment_call_gate as gate, app.enrichment_policy as policy
    where gate.singleton and policy.singleton and gate.permit_id is not null`);
  const milliseconds = result.rows[0]?.delay_ms ?? 0;
  assert.ok(
    milliseconds <= 50_000,
    `only the ordinary permit expiry plus call spacing is expected, waited ${milliseconds}ms`,
  );
  if (milliseconds > 0) await delay(milliseconds + 250, undefined, { signal });
}

async function nextCall(owner: Client, signal: AbortSignal) {
  const result = await owner.query<{ delay_ms: number }>(`select greatest(0,
    ceil(extract(epoch from (greatest(next_allowed_at,cooldown_until)-clock_timestamp()))*1000))::integer as delay_ms
    from app.enrichment_call_gate where singleton`);
  const milliseconds = result.rows[0]?.delay_ms ?? 0;
  assert.ok(
    milliseconds <= 7_000,
    `expected only the ordinary six-second permit release spacing, waited ${milliseconds}ms`,
  );
  if (milliseconds > 0) await delay(milliseconds + 25, undefined, { signal });
}

async function exercise(
  owner: Client,
  database: Database,
  web: Database,
  fixtures: EnrichmentRuntimeFixture[],
  providerId: string,
  signal: AbortSignal,
) {
  const fresh = async () => {
    signal.throwIfAborted();
    return seedEnrichmentRuntimeFixture(owner, fixtures);
  };
  await owner.query(
    `insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,config_json,capabilities_json)
    values($1::uuid,'crust','global','global','Synthetic workflow proof','degraded',null,'{"syntheticFixtureMarker":true}','{}')`,
    [providerId],
  );

  // A committed publication with no parent/work is recovered from its canonical
  // initial outbox. No fixture-created child intent or alternate registration path.
  const initial = await fresh();
  assert.equal(
    (
      await owner.query<{ count: number }>(
        "select count(*)::integer as count from app.enrichment_work_items where publication_batch_id=$1::uuid",
        [initial.batchId],
      )
    ).rows[0]?.count,
    0,
  );
  await owner.query(
    "update app.campaign_publication_batches set enrichment_recovery_at=clock_timestamp()-interval '1 second' where id=$1::uuid",
    [initial.batchId],
  );
  const recovered = journal();
  const recoveredSummary = await recoverEnrichmentDeliveries(
    database,
    recovered.steps,
    randomUUID(),
  );
  assert.equal(recoveredSummary.acknowledged, 1);
  assert.equal(recovered.events.length, 1);
  assert.equal(
    recovered.events[0]?.name,
    "provena/publication.enrich.requested.v1",
  );
  assert.deepEqual(
    publicationEnrichmentRequestedEnvelopeSchema.parse(
      recovered.events[0]?.data,
    ),
    await envelope(database, initial),
  );

  // Simulate termination immediately after the parent's actual registration.
  // The canonical parent event above is retained, but it has not probed or sent.
  await database.registerEnrichmentWork({
    batchId: initial.batchId,
    requestOutboxId: initial.requestId,
    generation: 0,
  });
  const listed = await database.listEnrichmentWork({
    batchId: initial.batchId,
    requestOutboxId: initial.requestId,
    generation: 0,
    afterWorkItemId: null,
    limit: 100,
  });
  assert.equal(listed.outcome, "available");
  if (listed.outcome !== "available" || !listed.items[0])
    throw new Error(failureMessage);
  const item = listed.items[0];
  const unclaimed = campaignMemberEnrichmentRequestedSchema.parse({
    schemaVersion: 1,
    workItemId: item.workItemId,
    membershipId: item.membershipId,
    generation: 0,
    requestOutboxId: item.requestOutboxId,
    deliveryOrdinal: 0,
    correlationId: randomUUID(),
  });
  await due(owner, unclaimed);
  const childRecovery = journal();
  assert.equal(
    (
      await recoverEnrichmentDeliveries(
        database,
        childRecovery.steps,
        randomUUID(),
      )
    ).acknowledged,
    1,
  );
  let original = campaignMemberEnrichmentRequestedSchema.parse(
    childRecovery.events[0]?.data,
  );
  assert.equal(original.deliveryOrdinal, 1);

  // Actual M4 missing-proof waits through the real child factory. Bounded sleeps
  // are skipped by TestEngine, but SQL time/admission are never replaced.
  const unused = contact(initial);
  const waited = await member(database, unused, original);
  assert.equal(waited.error, undefined);
  assert.equal(resultField(waited.result, "outcome"), "deferred");
  assert.equal(waited.history.length, enrichmentMemberMaximumCycles);
  assert.equal(unused.dispatches.length, 0);
  for (const acknowledged of [true, false]) {
    if (!acknowledged)
      await owner.query(
        "update app.enrichment_work_items set dispatch_acknowledged_at=null where id=$1::uuid",
        [original.workItemId],
      );
    const before = await state(owner, original);
    assert.equal(before.acknowledged, acknowledged);
    await due(owner, original);
    const recovery = journal();
    const summary = await recoverEnrichmentDeliveries(
      database,
      recovery.steps,
      randomUUID(),
    );
    assert.equal(summary.acknowledged, 1);
    const successor = campaignMemberEnrichmentRequestedSchema.parse(
      recovery.events[0]?.data,
    );
    assert.equal(successor.deliveryOrdinal, before.delivery_ordinal + 1);
    const after = await state(owner, successor);
    assert.equal(after.recovery_count, 0);
    assert.equal(after.ambiguity_count, 0);
    assert.equal(after.attempts, 0);
    assert.equal(await rollingBudget(owner, initial.membershipId), 0);
    const stale = await member(database, unused, original);
    assert.equal(resultField(stale.result, "outcome"), "stale");
    assert.deepEqual(await state(owner, successor), after);
    assert.equal(
      (await deadLetterEnrichmentMember(database, original)).outcome,
      "stale",
    );
    if (acknowledged) {
      original = successor;
      const successorWait = await member(database, unused, original);
      assert.equal(resultField(successorWait.result, "outcome"), "deferred");
    } else original = successor;
  }

  // Actual ack → committed recovery → claim: the old SDK child cannot consume
  // the newly reserved ordinal or reset its missing-claim recovery allowance.
  let raced: CampaignMemberEnrichmentRequested | null = null;
  const raceStore: EnrichmentMemberStore = {
    ...database,
    async acknowledgeEnrichmentDelivery(command) {
      const acknowledged =
        await database.acknowledgeEnrichmentDelivery(command);
      await due(owner, original);
      const transport = journal();
      await recoverEnrichmentDeliveries(
        database,
        transport.steps,
        randomUUID(),
      );
      raced = campaignMemberEnrichmentRequestedSchema.parse(
        transport.events[0]?.data,
      );
      return acknowledged;
    },
  };
  const oldClaim = await member(raceStore, unused, original);
  assert.equal(resultField(oldClaim.result, "outcome"), "stale");
  assert.ok(raced);
  const raceState = await state(owner, raced);
  assert.equal(raceState.delivery_ordinal, original.deliveryOrdinal + 1);
  assert.equal(raceState.recovery_count, 1);
  assert.notEqual(
    raceState.last_claimed_delivery_ordinal,
    raceState.delivery_ordinal,
  );
  assert.equal(raceState.attempts, 0);
  assert.equal(unused.dispatches.length, 0);
  original = raced;

  // M5 alone creates the grant proof: real protected reservation/observation,
  // strict synthetic discovery and the same parent/cron coordinator as production.
  const account = discovery();
  const observed = await probeEnrichmentConnection(
    database,
    account,
    journal().steps,
    randomUUID(),
    { createProbeToken: randomUUID, now: () => new Date() },
  );
  assert.equal(observed.outcome, "recorded");
  assert.deepEqual(account.dispatches, ["permissions", "credits"]);
  const storedProof = await owner.query<{
    proven: boolean;
    preserved: boolean;
  }>(
    "select config_json ? 'contactEnrichmentAdmissionV1' as proven, config_json->'syntheticFixtureMarker'='true'::jsonb as preserved from app.provider_connections where id=$1::uuid",
    [providerId],
  );
  assert.equal(storedProof.rows[0]?.proven, true);
  assert.equal(storedProof.rows[0]?.preserved, true);

  await due(owner, original);
  const paid = contact(initial);
  const success = await member(database, paid, original);
  assert.equal(success.error, undefined);
  assert.equal(resultField(success.result, "outcome"), "settled");
  const completed = await state(owner, original);
  assert.equal(completed.state, "completed");
  assert.equal(completed.member_status, "email_eligible");
  assert.equal(completed.attempts, 1);
  assert.equal(Number(completed.credits_used), 1.25);
  assert.equal(paid.dispatches.length, 1);
  await member(database, paid, original);
  assert.deepEqual(await state(owner, original), completed);
  assert.equal(paid.dispatches.length, 1);

  // The real SDK parent runs over a newly registered graph with its current M5
  // proof. Only the exact send step is replaced; all protected commands run.
  const sdkFixture = await fresh();
  await database.registerEnrichmentWork({
    batchId: sdkFixture.batchId,
    requestOutboxId: sdkFixture.requestId,
    generation: 0,
  });
  const sdkPage = await database.listEnrichmentWork({
    batchId: sdkFixture.batchId,
    requestOutboxId: sdkFixture.requestId,
    generation: 0,
    afterWorkItemId: null,
    limit: 100,
  });
  if (sdkPage.outcome !== "available" || !sdkPage.items[0])
    throw new Error(failureMessage);
  const sendId = `enrichment:child:${sdkPage.items[0].workItemId}:0:${sdkFixture.requestId}:0`;
  const sdkEnvelope = await envelope(database, sdkFixture);
  const parent = await new InngestTestEngine({
    function: createEnrichPublication(client(), database, discovery()),
    steps: [{ id: `send-${sendId}`, handler: () => ({ ids: [sendId] }) }],
  }).execute({
    events: [
      {
        name: "provena/publication.enrich.requested.v1",
        data: sdkEnvelope,
      },
    ],
  });
  assert.equal(parent.error, undefined);
  assert.equal(resultField(parent.result, "acknowledged"), 1);
  safeHistory(parent.result);
  const sdkEvent = campaignMemberEnrichmentRequestedSchema.parse({
    schemaVersion: 1,
    workItemId: sdkPage.items[0].workItemId,
    membershipId: sdkPage.items[0].membershipId,
    generation: 0,
    requestOutboxId: sdkFixture.requestId,
    deliveryOrdinal: 0,
    correlationId: sdkEnvelope.correlationId,
  });
  assert.equal(
    (await deadLetterEnrichmentMember(database, sdkEvent)).outcome,
    "failed",
  );

  // A lost business-commit acknowledgement cannot turn replay into another call.
  const committed = await fresh();
  const committedEvent = await fanout(database, committed);
  const committedProvider = contact(committed);
  await nextCall(owner, signal);
  const commitThenLose: EnrichmentMemberStore = {
    ...database,
    async completeEnrichmentAttempt(command) {
      await database.completeEnrichmentAttempt(command);
      throw new Error("synthetic_commit_ack_lost");
    },
  };
  const uncertainCommit = await member(
    commitThenLose,
    committedProvider,
    committedEvent,
  );
  assert.ok(uncertainCommit.error);
  assert.equal((await state(owner, committedEvent)).state, "completed");
  const repeated = await member(database, committedProvider, committedEvent);
  assert.equal(repeated.error, undefined);
  assert.equal(committedProvider.dispatches.length, 1);
  assert.equal((await state(owner, committedEvent)).attempts, 1);

  // Two genuinely unclaimed children: a transport failure cannot discard a valid
  // sibling from the same bounded recovery scan. Retry retains the ordinal cache.
  const left = await fresh();
  const right = await fresh();
  const leftEvent = await fanout(database, left);
  const rightEvent = await fanout(database, right);
  await due(owner, leftEvent);
  await due(owner, rightEvent);
  const lossy = journal(true);
  const first = await recoverEnrichmentDeliveries(
    database,
    lossy.steps,
    randomUUID(),
  );
  assert.equal(first.unavailable, 1);
  assert.equal(first.acknowledged, 1);
  const second = await recoverEnrichmentDeliveries(
    database,
    lossy.steps,
    randomUUID(),
  );
  assert.equal(second.unavailable, 0);
  assert.equal(second.acknowledged, 2);
  assert.equal(new Set(lossy.events.map((event) => event.id)).size, 2);
  for (const event of lossy.events) {
    const data = campaignMemberEnrichmentRequestedSchema.parse(event.data);
    const observed = await state(owner, data);
    assert.equal(observed.delivery_ordinal, 1);
    assert.equal(observed.recovery_count, 1);
    assert.equal(observed.attempts, 0);
  }

  // Exhausted no-call delivery and an explicit Member Retry preserve the initial
  // intent, create a new generation/outbox once, and fence old child callbacks.
  const latestLeft = campaignMemberEnrichmentRequestedSchema.parse(
    lossy.events.find(
      (event) =>
        campaignMemberEnrichmentRequestedSchema.parse(event.data)
          .membershipId === left.membershipId,
    )?.data,
  );
  assert.equal(
    (await deadLetterEnrichmentMember(database, latestLeft)).outcome,
    "failed",
  );
  const retryCommand = {
    actorAuthUserId: left.authId,
    actorMemberId: left.memberId,
    batchId: left.batchId,
    expectedGeneration: 0,
    idempotencyKey: randomUUID(),
    correlationId: randomUUID(),
  };
  const retried = await web.retryEnrichmentBatch(retryCommand);
  assert.equal(retried.outcome, "retried");
  if (retried.outcome !== "retried") throw new Error(failureMessage);
  assert.equal(retried.generation, 1);
  assert.notEqual(retried.requestOutboxId, left.requestId);
  assert.deepEqual(await web.retryEnrichmentBatch(retryCommand), {
    ...retried,
    outcome: "replayed",
  });
  const staleRetry = await web.retryEnrichmentBatch({
    ...retryCommand,
    idempotencyKey: randomUUID(),
  });
  assert.deepEqual(staleRetry, { outcome: "stale_generation" });
  const retryLineage = await owner.query<{
    generation: number;
    outbox_count: number;
    request_outbox_id: string;
  }>(
    `select batch.enrichment_generation::integer as generation,
      batch.enrichment_request_outbox_id::text as request_outbox_id,
      (select pg_catalog.count(*)::integer
         from app.outbox_events as event
        where event.aggregate_type = 'campaign_publication_batch'
          and event.aggregate_id = batch.id
          and event.event_type = 'provena/publication.enrich.requested.v1') as outbox_count
     from app.campaign_publication_batches as batch
     where batch.id = $1::uuid`,
    [left.batchId],
  );
  assert.deepEqual(retryLineage.rows, [
    {
      generation: 1,
      outbox_count: 2,
      request_outbox_id: retried.requestOutboxId,
    },
  ]);
  const newGeneration = await fanout(database, {
    ...left,
    requestId: retried.requestOutboxId,
  });
  assert.equal(newGeneration.generation, 1);
  assert.equal(newGeneration.deliveryOrdinal, 0);
  assert.equal(
    (await deadLetterEnrichmentMember(database, latestLeft)).outcome,
    "stale",
  );
  assert.equal((await state(owner, newGeneration)).attempts, 0);

  // A settled miss is a successful call with nothing selectable, not an error:
  // M4 records the disposition on the attempt and moves the Member to LinkedIn
  // only. Nothing here may read as a failure the Retry action could redrive.
  const missed = await fresh();
  const missedEvent = await fanout(database, missed);
  const missProvider = new FakeContactEnrichmentProvider();
  missProvider.respondWith({
    kind: "response",
    status: 200,
    headers: { "x-credits-used": "0.5" },
    body: [
      {
        matched_on: `https://www.linkedin.com/in/${missed.personId}`,
        match_type: "professional_network_profile_url",
        matches: [
          {
            confidence_score: 1,
            person_data: { contact: { personal_emails: [] } },
          },
        ],
      },
    ],
  });
  await nextCall(owner, signal);
  const missRun = await member(database, missProvider, missedEvent);
  assert.equal(missRun.error, undefined);
  assert.equal(
    resultField(missRun.result, "outcome"),
    "settled",
    "a true miss must settle rather than defer",
  );
  const missState = await state(owner, missedEvent);
  assert.equal(missState.state, "miss");
  assert.equal(missState.member_status, "linkedin_only");
  assert.equal(missState.attempts, 1);
  assert.equal(missProvider.dispatches.length, 1);
  const missAttempt = await owner.query<{
    status: string;
    outcome: string | null;
    dispatched: boolean;
  }>(
    `select status,outcome,provider_dispatched as dispatched from app.enrichment_attempts
     where campaign_membership_id=$1::uuid`,
    [missed.membershipId],
  );
  assert.equal(missAttempt.rows[0]?.status, "succeeded");
  assert.equal(missAttempt.rows[0]?.outcome, "not_found");
  assert.equal(missAttempt.rows[0]?.dispatched, true);
  // Re-entry on settled work never buys a second look at the same person.
  await member(database, missProvider, missedEvent);
  assert.equal(missProvider.dispatches.length, 1);
  assert.deepEqual(await state(owner, missedEvent), missState);

  // The same person waits a minute, proved from the refusal the gate persisted
  // rather than by sleeping through it. This follows the miss deliberately: a
  // successful call leaves a reusable fresh contact, and admission reuses that
  // before the spacing rule is ever reached.
  const twin = await seedEnrichmentRuntimeFixture(
    owner,
    fixtures,
    missed.personId,
  );
  const twinEvent = await fanout(database, twin);
  await nextCall(owner, signal);
  const twinProvider = contact(twin);
  const twinRun = await member(database, twinProvider, twinEvent);
  assert.equal(resultField(twinRun.result, "outcome"), "deferred");
  assert.equal(twinProvider.dispatches.length, 0);
  const spacing = await owner.query<{
    reason_code: string | null;
    next_eligible_at: string | null;
  }>(
    `select reason_code,next_eligible_at::text as next_eligible_at
     from app.enrichment_work_items where id=$1::uuid`,
    [twinEvent.workItemId],
  );
  assert.equal(spacing.rows[0]?.reason_code, "person_spacing");
  const sharedAdmission = await owner.query<{ admitted: string }>(
    `select call_admitted_at::text as admitted from app.enrichment_attempts
     where campaign_membership_id=$1::uuid order by call_admitted_at desc limit 1`,
    [missed.membershipId],
  );
  const personGap =
    Date.parse(spacing.rows[0]?.next_eligible_at ?? "") -
    Date.parse(sharedAdmission.rows[0]?.admitted ?? "");
  assert.ok(
    personGap >= 60_000,
    `a second call on one person waits the full person spacing; the gate offered ${personGap}ms after the previous admission`,
  );
  assert.equal((await state(owner, twinEvent)).attempts, 0);
  assert.equal(await rollingBudget(owner, twin.membershipId), 0);

  // The account states the probe findings say are current: an entitlement
  // refusal holds the whole batch, not just the Member that met it, and the
  // Member stays pending rather than being recorded as having no address.
  const halted = await fresh();
  const haltedEvent = await fanout(database, halted);
  const haltProvider = new FakeContactEnrichmentProvider();
  haltProvider.respondWith({
    kind: "response",
    status: 403,
    body: { error: { type: "permission_error" } },
  });
  await nextCall(owner, signal);
  const haltRun = await member(database, haltProvider, haltedEvent);
  assert.equal(haltRun.error, undefined);
  assert.equal(
    resultField(haltRun.result, "outcome"),
    "settled",
    "an entitlement refusal must settle rather than defer",
  );
  const haltState = await state(owner, haltedEvent);
  assert.equal(haltState.state, "held");
  assert.equal(haltState.member_status, "pending_enrichment");
  assert.equal(haltState.attempts, 1);
  const haltBatch = await owner.query<{
    halt_code: string | null;
    halted: boolean;
    dispatch_state: string;
  }>(
    `select enrichment_halt_code as halt_code,enrichment_halted_at is not null as halted,
      enrichment_dispatch_state::text as dispatch_state
     from app.campaign_publication_batches where id=$1::uuid`,
    [halted.batchId],
  );
  assert.equal(haltBatch.rows[0]?.halt_code, "provider_not_entitled");
  assert.equal(haltBatch.rows[0]?.halted, true);
  assert.equal(haltBatch.rows[0]?.dispatch_state, "held");
  const degradedConnection = await owner.query<{
    admission_proven: boolean;
    error_code: string | null;
    status: string;
  }>(
    `select status::text as status,last_error_code as error_code,
      config_json ? 'contactEnrichmentAdmissionV1' as admission_proven
     from app.provider_connections where id=$1::uuid`,
    [providerId],
  );
  assert.equal(degradedConnection.rows[0]?.status, "degraded");
  assert.equal(degradedConnection.rows[0]?.error_code, "provider_not_entitled");
  assert.equal(degradedConnection.rows[0]?.admission_proven, false);
  // Held work is not admitted, so a wake spends no permit and calls nothing.
  await due(owner, haltedEvent);
  const haltReentry = await member(database, haltProvider, haltedEvent);
  assert.notEqual(resultField(haltReentry.result, "outcome"), "settled");
  assert.equal(haltProvider.dispatches.length, 1);
  assert.equal((await state(owner, haltedEvent)).attempts, 1);

  // The account-level refusal deliberately clears every batch's admission
  // proof. Retire the synthetic settled probe instead of waiting its real
  // fifteen-minute cadence, then let the next parent restore proof only through
  // M5's real protected reservation and healthy fake observation.
  await owner.query(
    `update app.provider_connections
     set config_json=config_json-'contactEnrichmentDiscoveryV1'
     where id=$1::uuid`,
    [providerId],
  );

  // Provena's own rate rules are SQL on clock_timestamp(), so nothing here can
  // fake time and nothing tries to: the spacing is read back from the admitted
  // timestamps M4 wrote. Six seconds between calls is the ten-a-minute rule,
  // and these fixtures are four different people so only that global gate can
  // separate them.
  const contenders: EnrichmentRuntimeFixture[] = [];
  for (let index = 0; index < 4; index += 1) contenders.push(await fresh());
  for (const contender of contenders) {
    const event = await fanout(database, contender);
    await nextCall(owner, signal);
    const provider = contact(contender);
    const run = await member(database, provider, event);
    assert.equal(
      resultField(run.result, "outcome"),
      "settled",
      `contending call ${contender.membershipId.slice(0, 8)} must settle rather than defer`,
    );
    assert.equal(provider.dispatches.length, 1);
  }
  const admissions = await owner.query<{ admitted: string }>(
    `select call_admitted_at::text as admitted from app.enrichment_attempts
     where campaign_membership_id=any($1::uuid[]) order by call_admitted_at`,
    [contenders.map(({ membershipId }) => membershipId)],
  );
  assert.equal(admissions.rows.length, contenders.length);
  const started = admissions.rows.map(({ admitted }) => Date.parse(admitted));
  for (const [index, admitted] of started.entries()) {
    if (index === 0) continue;
    const gap = admitted - (started[index - 1] ?? Number.NaN);
    assert.ok(
      gap >= 6_000,
      `ten calls a minute is six seconds between admitted calls; call ${index} started ${gap}ms after call ${index - 1}`,
    );
  }

  // The release side of the rule the refusal above proved, deferred to here on
  // purpose. Backdating the prior admission is not available and should not be:
  // `enrichment_attempts` refuses an update, so the only way to observe the
  // release is to let the spacing elapse on the database's own clock. Running it
  // after the contention measurement spends most of that minute on a wait the
  // lane already owes, rather than adding one. It stays ahead of the two
  // interrupted cases, whose held permit would block a fresh admission. The
  // remaining wait is
  // read from the deadline the gate persisted, so it stays correct either way.
  const releaseAt = Date.parse(spacing.rows[0]?.next_eligible_at ?? "");
  assert.ok(
    Number.isFinite(releaseAt),
    "the gate must persist when a spaced call becomes eligible",
  );
  const remaining = releaseAt - Date.now();
  if (remaining > 0) await delay(remaining + 250, undefined, { signal });
  await due(owner, twinEvent);
  await nextCall(owner, signal);
  const released = await member(database, twinProvider, twinEvent);
  assert.equal(
    resultField(released.result, "outcome"),
    "settled",
    "a second call on one person must settle once the spacing has elapsed",
  );
  assert.equal(twinProvider.dispatches.length, 1);
  assert.equal(await rollingBudget(owner, twin.membershipId), 1);

  // The two interrupted cases below leave the global call permit held until
  // it expires, so every case that needs a fresh admission runs before them.
  // An acknowledged child can die after dispatch but before the SQL settlement.
  // Re-entry and exhausted transport never claim a second call or erase its live
  // attempt. Expiry/ambiguity reduction is independently proved by M4 suite40.
  const crashed = await fresh();
  const crashEvent = await fanout(database, crashed);
  const crashProvider = contact(crashed);
  await nextCall(owner, signal);
  const loseBeforeCommit: EnrichmentMemberStore = {
    ...database,
    async completeEnrichmentAttempt() {
      throw new Error("synthetic_worker_interrupted");
    },
  };
  const interrupted = await member(loseBeforeCommit, crashProvider, crashEvent);
  assert.ok(interrupted.error);
  const processing = await state(owner, crashEvent);
  assert.equal(processing.state, "processing");
  assert.equal(processing.attempts, 1);
  const resumed = await member(database, crashProvider, crashEvent);
  assert.equal(resultField(resumed.result, "outcome"), "stale");
  assert.equal(
    (await deadLetterEnrichmentMember(database, crashEvent)).outcome,
    "stale",
  );
  assert.equal(crashProvider.dispatches.length, 1);
  assert.deepEqual(await state(owner, crashEvent), processing);

  // A worker that dies between admission and dispatch leaves the permit and a
  // pending attempt behind. Nothing may treat that as a definite non-call: the
  // permit expires on its own and re-entry cannot buy a replacement.
  const abandoned = await fresh();
  const abandonedEvent = await fanout(database, abandoned);
  const abandonedProvider = contact(abandoned);
  await permitFree(owner, signal);
  await nextCall(owner, signal);
  const dieAfterAdmission: EnrichmentMemberStore = {
    ...database,
    async claimEnrichmentAttempt(command) {
      const claim = await database.claimEnrichmentAttempt(command);
      if (claim.outcome === "admitted")
        throw new Error("synthetic_worker_lost_before_dispatch");
      return claim;
    },
  };
  const abandonedRun = await member(
    dieAfterAdmission,
    abandonedProvider,
    abandonedEvent,
  );
  assert.ok(abandonedRun.error);
  assert.equal(abandonedProvider.dispatches.length, 0);
  const admitted = await state(owner, abandonedEvent);
  assert.equal(admitted.state, "processing");
  assert.equal(admitted.attempts, 1);
  const permit = await owner.query<{ held: boolean; work_item: string | null }>(
    `select permit_id is not null as held,work_item_id::text as work_item
     from app.enrichment_call_gate where singleton`,
  );
  assert.equal(permit.rows[0]?.held, true);
  assert.equal(permit.rows[0]?.work_item, abandonedEvent.workItemId);
  const abandonedAttempt = await owner.query<{
    status: string;
    dispatched: boolean | null;
  }>(
    `select status,provider_dispatched as dispatched from app.enrichment_attempts
     where campaign_membership_id=$1::uuid`,
    [abandoned.membershipId],
  );
  assert.equal(abandonedAttempt.rows[0]?.status, "processing");
  assert.notEqual(abandonedAttempt.rows[0]?.dispatched, true);
  const abandonedReentry = await member(
    database,
    abandonedProvider,
    abandonedEvent,
  );
  assert.notEqual(resultField(abandonedReentry.result, "outcome"), "settled");
  assert.equal(abandonedProvider.dispatches.length, 0);
  assert.equal((await state(owner, abandonedEvent)).attempts, 1);
  assert.equal(
    (await deadLetterEnrichmentMember(database, abandonedEvent)).outcome,
    "stale",
  );

  // A known billed-discovery receipt closes both cached-proof reuse and later
  // parent fanout. The strict fake produces the receipt without any HTTP call.
  const billed = discovery();
  billed.respondWith("permissions", {
    kind: "response",
    status: 200,
    body: {},
    headers: { "x-credits-used": "0.25" },
  });
  const billing = await billed.discover({
    correlationId: randomUUID(),
    deadline: new Date(Date.now() + 10_000),
  });
  assert.equal(billing.outcome, "failed");
  assert.equal(billing.receipts[0]?.metadata.creditsUsed, 0.25);
  assert.deepEqual(billed.dispatches, ["permissions"]);
  assert.equal(
    (
      await database.latchEnrichmentDiscoveryBilling({
        connectionId: providerId,
        correlationId: randomUUID(),
        discoveryStage: "permissions",
        creditsUsed: 0.25,
      })
    ).outcome,
    "latched",
  );
  const held = await fresh();
  const refusedDiscovery = discovery();
  const heldTransport = journal();
  const heldParent = await enrichPublication(
    database,
    heldTransport.steps,
    await envelope(database, held),
    refusedDiscovery,
  );
  assert.equal(heldParent.outcome, "held");
  assert.equal(refusedDiscovery.dispatches.length, 0);
  assert.equal(heldTransport.events.length, 0);
  assert.equal(
    (
      await owner.query<{ count: number }>(
        "select count(*)::integer as count from app.enrichment_attempts where campaign_membership_id=$1::uuid",
        [held.membershipId],
      )
    ).rows[0]?.count,
    0,
  );

  // Publish commits the intent as an ordinary outbox row, so the lane that
  // actually carries it is the generic dispatcher's protected claim rather than
  // this module calling the parent directly. The capability lanes scan the same
  // table and must leave it alone. This runs last: the generic claim drains
  // every sibling fixture's row, and nothing after it may need a call permit.
  const carried = await fresh();
  const carriedEnvelope = await envelope(database, carried);
  const publisher = new RecordingEventPublisher();
  const dispatcherDependencies = {
    claimToken: randomUUID,
    now: () => new Date(),
    publisher,
  };
  const carriedStatus = async () =>
    (
      await owner.query<{ status: string }>(
        "select status::text as status from app.outbox_events where id=$1::uuid",
        [carried.requestId],
      )
    ).rows[0]?.status;
  assert.equal(await carriedStatus(), "pending");

  // A2 is the foil because its claim is pure; A4's would run a Strategy
  // recovery scan against shared rows this lane does not own.
  const capabilityLane = await scan(
    createA2OutboxDispatcher(client(), database, dispatcherDependencies),
  );
  assert.equal(capabilityLane.error, undefined);
  assert.equal(await carriedStatus(), "pending");
  assert.equal(publisher.published.length, 0);

  const genericLane = await scan(
    createOutboxDispatcher(client(), database, dispatcherDependencies),
  );
  assert.equal(genericLane.error, undefined);
  assert.equal(await carriedStatus(), "succeeded");
  const carriedPublications = publisher.published.filter(
    ({ externalEventId }) => externalEventId === carried.requestId,
  );
  assert.equal(carriedPublications.length, 1);
  assert.equal(
    carriedPublications[0]?.eventName,
    "provena/publication.enrich.requested.v1",
  );
  safeHistory(carriedPublications[0]?.envelope);
  assert.deepEqual(
    publicationEnrichmentRequestedEnvelopeSchema.parse(
      carriedPublications[0]?.envelope,
    ),
    carriedEnvelope,
  );

  // The finished row is not carried twice, so a repeated scan cannot hand the
  // same committed intent to the parent again.
  const repeatedLane = await scan(
    createOutboxDispatcher(client(), database, dispatcherDependencies),
  );
  assert.equal(repeatedLane.error, undefined);
  assert.equal(
    publisher.published.filter(
      ({ externalEventId }) => externalEventId === carried.requestId,
    ).length,
    1,
  );
}

/** Existing checked runner only: no standalone CLI, production flag or provider lookup. */
export async function verifyEnrichmentIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    console.error("provena_enrichment_runtime_stage:prepare");
    throw new Error(failureMessage);
  }
  const owner = new Client({
    application_name: "provena_enrichment_workflow_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
  const fixtures: EnrichmentRuntimeFixture[] = [];
  const providerId = randomUUID();
  let database: Database | undefined;
  let web: Database | undefined;
  let connected = false;
  let ownsGate = false;
  let failed = false;
  let stage: "topology" | "empty-state" | "exercise" = "topology";
  let failureStage: "topology" | "empty-state" | "exercise" | "cleanup" | null =
    null;
  const termination = new AbortController();
  const stop = () => {
    failed = true;
    termination.abort();
  };
  process.once("SIGTERM", stop);
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    assert.ok("state" in topology && topology.state === "ready");
    termination.signal.throwIfAborted();
    await owner.connect();
    connected = true;
    stage = "empty-state";
    await owner.query("set role provena_migrator");
    const existing = await owner.query<{ count: number }>(`select (
      (select count(*) from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global') +
      (select count(*) from app.enrichment_call_gate))::integer as count`);
    assert.equal(
      existing.rows[0]?.count,
      0,
      "never replace a pre-existing connection or permit gate",
    );
    ownsGate = true;
    database = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    stage = "exercise";
    await exercise(
      owner,
      database,
      web,
      fixtures,
      providerId,
      termination.signal,
    );
  } catch (caught) {
    // The stage marker alone cannot say which assertion refused. Node prints
    // expected against actual for assert failures, and these are synthetic
    // fixtures, so the assertion text is safe here where a provider payload
    // would not be; safeHistory already guards everything that carries one.
    console.error(
      caught instanceof Error ? caught.message : "non-error thrown",
    );
    console.error(
      (caught instanceof Error ? (caught.stack ?? "") : "")
        .split("\n")
        .filter((line) => line.includes("verify-enrichment-integration"))
        .slice(0, 2)
        .join(" | "),
    );
    failureStage = stage;
    failed = true;
  } finally {
    if (web)
      await web.close().catch(() => {
        failed = true;
      });
    if (database)
      await database.close().catch(() => {
        failed = true;
      });
    if (connected && ownsGate)
      await cleanEnrichmentRuntimeFixtures(
        owner,
        fixtures,
        providerId,
        ownsGate,
      ).catch(() => {
        failed = true;
      });
    if (connected)
      await owner.end().catch(() => {
        failed = true;
      });
    if (!prepared.session.dispose()) failed = true;
    process.removeListener("SIGTERM", stop);
  }
  if (failed) {
    console.error(
      `provena_enrichment_runtime_stage:${failureStage ?? "cleanup"}`,
    );
    throw new Error(failureMessage);
  }
}
