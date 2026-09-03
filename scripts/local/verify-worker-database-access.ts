import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import {
  deriveProviderEffectIdentity,
  planOutboxFailure,
  type ProviderEffectIdentity,
} from "@provena/domain";
import { Client, DatabaseError } from "pg";

import {
  executeProviderEffect,
  type ProviderEffectAttempt,
} from "../../packages/application/src/provider-effects.js";
import {
  createDatabase,
  type Database,
} from "../../packages/database/src/client.js";
import { providerIdempotencyFor } from "../../packages/database/src/provider-effect-repository.js";
import { runProviderEffectConformance } from "../../packages/testkit/src/provider-effect-conformance.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import { localWebDatabaseUrl, localWorkerDatabaseUrl } from "./environment.js";

/**
 * Proves, against the real local roles, that the worker login can drain the
 * outbox, raise operator tasks, and hold provider-effect claims through the
 * protected functions and that the web login cannot touch the same functions.
 * The provider-effect conformance suite runs here over the database adapter,
 * and two independent worker connections race one claim. The fixtures are two
 * synthetic outbox rows whose envelopes carry UUIDs only and effect rows named
 * by random subjects; everything the lane writes is removed before it exits.
 */

const failureMessage = "Local worker database access verification failed.";
const dispatchableEventTypes = Object.freeze([
  "provena/company-brain.generate.requested.v1",
  "provena/role-sending.setup.requested.v1",
]);
const insufficientPrivilegeCode = "42501";
const leaseSeconds = 300;

interface OutboxFixture {
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly eventType: string;
  readonly id: string;
  readonly idempotencyKey: string;
  readonly recordId: string;
  readonly roleId: string | null;
}

interface OutboxStateRow {
  readonly claim_token: string | null;
  readonly id: string;
  readonly last_error_code: string | null;
  readonly published_at: string | null;
  readonly status: string;
}

interface ProviderEffectRow {
  readonly reason_code: string | null;
  readonly state: string | null;
  readonly status: string;
}

const providerEffectName = "send_sequence_step";

function fail(): never {
  throw new Error(failureMessage);
}

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready") fail();
}

function createFixture(
  eventType: string,
  aggregateType: string,
  roleId: string | null,
): OutboxFixture {
  const id = randomUUID();
  return {
    aggregateId: randomUUID(),
    aggregateType,
    companyId: randomUUID(),
    correlationId: randomUUID(),
    eventType,
    id,
    idempotencyKey: `worker-foundation:${aggregateType}:${id}`,
    recordId: randomUUID(),
    roleId,
  };
}

function envelope(fixture: OutboxFixture): Record<string, unknown> {
  return {
    candidacyId: null,
    causationId: null,
    companyId: fixture.companyId,
    correlationId: fixture.correlationId,
    outboxEventId: fixture.id,
    recordId: fixture.recordId,
    roleId: fixture.roleId,
    schemaVersion: 1,
  };
}

async function requireNoClaimableRows(owner: Client): Promise<void> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count
       from app.outbox_events as event_row
       where event_row.event_type = any($1::text[])
         and event_row.status in (
           'pending'::app.work_status, 'processing'::app.work_status
         )`,
      [[...dispatchableEventTypes]],
    );
    if (result.rows[0]?.row_count !== "0") fail();
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function createFixtures(
  owner: Client,
  fixtures: readonly OutboxFixture[],
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    for (const fixture of fixtures) {
      await owner.query(
        `insert into app.outbox_events (
           id, aggregate_type, aggregate_id, event_type, payload_json,
           payload_schema_version, idempotency_key, correlation_id
         ) values (
           $1::uuid, $2::text, $3::uuid, $4::text, $5::jsonb,
           1, $6::text, $7::uuid
         )`,
        [
          fixture.id,
          fixture.aggregateType,
          fixture.aggregateId,
          fixture.eventType,
          JSON.stringify(envelope(fixture)),
          fixture.idempotencyKey,
          fixture.correlationId,
        ],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function readFixtureState(
  owner: Client,
  eventIds: readonly string[],
): Promise<readonly OutboxStateRow[]> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<OutboxStateRow>(
      `select
         event_row.id::text,
         event_row.status::text,
         event_row.claim_token::text,
         event_row.published_at::text,
         event_row.last_error_code
       from app.outbox_events as event_row
       where event_row.id = any($1::uuid[])
       order by event_row.id`,
      [eventIds],
    );
    await owner.query("commit");
    return result.rows;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function countOpenTasks(
  owner: Client,
  dedupeKey: string,
  type: string,
): Promise<string> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count
       from app.operator_tasks as task_row
       where task_row.dedupe_key = $1::text
         and task_row.type = $2::text
         and task_row.status = 'open'`,
      [dedupeKey, type],
    );
    await owner.query("commit");
    return result.rows[0]?.row_count ?? "";
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * Effect rows are matched by the subject UUID that ends every idempotency key,
 * so the cleanup does not depend on which effect names the conformance suite
 * chose and still finds rows a scenario left behind after failing early.
 */
const providerEffectRowsBySubject = `
  from app.idempotency_records as effect_row
  where effect_row.scope like 'provider_effect:%'
    and pg_catalog.right(effect_row.idempotency_key, 36) = any($1::text[])`;

async function requireFixturesAbsent(
  owner: Client,
  eventIds: readonly string[],
  dedupeKeys: readonly string[],
  subjectIds: readonly string[],
): Promise<void> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const events = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count
       from app.outbox_events as event_row
       where event_row.id = any($1::uuid[])`,
      [eventIds],
    );
    const tasks = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count
       from app.operator_tasks as task_row
       where task_row.dedupe_key = any($1::text[])`,
      [dedupeKeys],
    );
    const effects = await owner.query<{ readonly row_count: string }>(
      `select pg_catalog.count(*)::text as row_count ${providerEffectRowsBySubject}`,
      [subjectIds],
    );
    if (
      events.rows[0]?.row_count !== "0" ||
      tasks.rows[0]?.row_count !== "0" ||
      effects.rows[0]?.row_count !== "0"
    ) {
      fail();
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function removeFixtures(
  owner: Client,
  eventIds: readonly string[],
  dedupeKeys: readonly string[],
  subjectIds: readonly string[],
): Promise<void> {
  await owner.query("begin");
  try {
    // Outbox payloads are immutable by trigger; the lane owns these rows, so
    // the cleanup runs with triggers disabled the way the Auth lane does.
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.operator_tasks as task_row
       where task_row.dedupe_key = any($1::text[])`,
      [dedupeKeys],
    );
    await owner.query(
      `delete from app.outbox_events as event_row
       where event_row.id = any($1::uuid[])`,
      [eventIds],
    );
    await owner.query(`delete ${providerEffectRowsBySubject}`, [subjectIds]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function readProviderEffectRow(
  owner: Client,
  identity: ProviderEffectIdentity,
): Promise<ProviderEffectRow | null> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<ProviderEffectRow>(
      `select
         effect_row.status,
         effect_row.response_json ->> 'state' as state,
         effect_row.response_json ->> 'reasonCode' as reason_code
       from app.idempotency_records as effect_row
       where effect_row.scope = $1::text
         and effect_row.idempotency_key = $2::text`,
      [identity.scope, identity.idempotencyKey],
    );
    await owner.query("commit");
    return result.rows[0] ?? null;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * A crashed holder, without waiting for the clock: the store anchors leases
 * on its own transaction time, so the anchor is moved back the way suite 21
 * does it.
 */
async function lapseProviderEffectLease(
  owner: Client,
  identity: ProviderEffectIdentity,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query(
      `update app.idempotency_records as effect_row
       set started_at = effect_row.started_at - interval '1 hour'
       where effect_row.scope = $1::text
         and effect_row.idempotency_key = $2::text
         and effect_row.status = 'processing'`,
      [identity.scope, identity.idempotencyKey],
    );
    if (result.rowCount !== 1) fail();
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

function providerEffectIdentityFor(subjectId: string): ProviderEffectIdentity {
  const identity = deriveProviderEffectIdentity({
    effectName: providerEffectName,
    provider: "instantly",
    subjectId,
  });
  if (!identity.ok) fail();
  return identity.value;
}

/**
 * Two worker connections race the same intent. One claim wins the insert, the
 * other either finds the claim held or arrives after it completed; both
 * readings mean the provider was called once.
 */
async function requireOnePerformAcrossConnections(
  worker: Database,
  subjectId: string,
): Promise<void> {
  const second = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
  try {
    let performed = 0;
    const attempt: ProviderEffectAttempt = {
      fingerprint: {
        effectName: providerEffectName,
        provider: "instantly",
        subjectId,
      },
      perform: async () => {
        performed += 1;
        return { externalId: `external-${performed}`, outcome: "accepted" };
      },
      // Reconciliation is never reached under a live lease; if it were, an
      // indeterminate answer keeps the lane from performing a second time.
      reconcile: async () => ({
        reasonCode: "lane_reconciliation_unexpected",
        state: "indeterminate",
      }),
      resourceType: "sequence_message",
    };
    const options = { leaseSeconds, now: new Date() };
    const results = await Promise.all([
      executeProviderEffect(
        { idempotency: providerIdempotencyFor(worker) },
        attempt,
        options,
      ),
      executeProviderEffect(
        { idempotency: providerIdempotencyFor(second) },
        attempt,
        options,
      ),
    ]);
    const winners = results.filter(
      (result) => "replayed" in result && !result.replayed,
    );
    const losers = results.filter((result) => !winners.includes(result));
    if (
      performed !== 1 ||
      winners.length !== 1 ||
      winners[0]?.outcome !== "confirmed" ||
      losers.length !== 1 ||
      !(
        losers[0]?.outcome === "in_flight" ||
        (losers[0]?.outcome === "confirmed" && losers[0].replayed)
      )
    ) {
      fail();
    }
  } finally {
    await second.close();
  }
}

/**
 * A lost response the provider cannot reconcile leaves the claim held and the
 * ambiguous marker on the row, where an operator's plain query finds it.
 */
async function requireAmbiguityVisible(
  owner: Client,
  worker: Database,
  subjectId: string,
): Promise<void> {
  const identity = providerEffectIdentityFor(subjectId);
  const result = await executeProviderEffect(
    { idempotency: providerIdempotencyFor(worker) },
    {
      fingerprint: {
        effectName: providerEffectName,
        provider: "instantly",
        subjectId,
      },
      perform: async () => ({
        outcome: "ambiguous",
        reasonCode: "provider_call_deadline_exceeded",
      }),
      reconcile: async () => ({
        reasonCode: "provider_exposes_no_queryable_resource",
        state: "indeterminate",
      }),
      resourceType: "sequence_message",
    },
    { leaseSeconds, now: new Date() },
  );
  if (result.outcome !== "ambiguous") fail();

  const row = await readProviderEffectRow(owner, identity);
  if (
    row?.status !== "processing" ||
    row.state !== "ambiguous" ||
    row.reason_code !== "provider_exposes_no_queryable_resource"
  ) {
    fail();
  }
}

async function verifyProviderEffects(
  owner: Client,
  worker: Database,
  createSubjectId: () => string,
): Promise<void> {
  const results = await runProviderEffectConformance({
    createBackend: () => ({
      idempotency: providerIdempotencyFor(worker),
      lapseLease: (identity) => lapseProviderEffectLease(owner, identity),
      readAmbiguity: async (identity) => {
        const row = await readProviderEffectRow(owner, identity);
        return row?.status === "processing" &&
          row.state === "ambiguous" &&
          row.reason_code !== null
          ? { reasonCode: row.reason_code }
          : null;
      },
    }),
    createSubjectId,
    now: () => new Date(),
  });
  const failures = results.filter(({ passed }) => !passed);
  if (results.length === 0 || failures.length !== 0) {
    // Scenario details name outcomes and reason codes only.
    for (const failure of failures) {
      console.error(
        `Provider effect conformance: ${failure.name}: ${failure.detail ?? ""}`,
      );
    }
    fail();
  }

  await requireOnePerformAcrossConnections(worker, createSubjectId());
  await requireAmbiguityVisible(owner, worker, createSubjectId());
}

async function requireInsufficientPrivilege(
  probe: () => Promise<unknown>,
): Promise<void> {
  try {
    await probe();
  } catch (error) {
    if (
      error instanceof DatabaseError &&
      error.code === insufficientPrivilegeCode
    ) {
      return;
    }
    fail();
  }
  fail();
}

async function requireWebLoginRefused(web: Client): Promise<void> {
  await requireInsufficientPrivilege(() =>
    web.query(
      `select claimed.id
       from private.claim_outbox_events(
         1::integer, $1::integer, 'web-login-probe'::text, $2::uuid, $3::text[]
       ) as claimed`,
      [leaseSeconds, randomUUID(), [...dispatchableEventTypes]],
    ),
  );
  const identity = providerEffectIdentityFor(randomUUID());
  await requireInsufficientPrivilege(() =>
    web.query(
      `select claimed.outcome
       from private.claim_provider_effect(
         $1::text, $2::text, $3::text, $4::integer
       ) as claimed`,
      [
        identity.scope,
        identity.idempotencyKey,
        identity.requestFingerprint,
        leaseSeconds,
      ],
    ),
  );
}

export async function verifyLocalWorkerDatabaseAccess(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) fail();

  const owner = new Client({
    application_name: "provena_worker_access_verify_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const web = new Client({
    application_name: "provena_worker_access_verify_web",
    connectionString: localWebDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  const published = createFixture(
    dispatchableEventTypes[0] ?? fail(),
    "company",
    null,
  );
  const deadLettered = createFixture(
    dispatchableEventTypes[1] ?? fail(),
    "sending_domain",
    randomUUID(),
  );
  const fixtures = [published, deadLettered] as const;
  const eventIds = fixtures.map(({ id }) => id);
  const providerEffectDedupeKey = `provider_effect:warm_up_sync:${randomUUID()}`;
  const dedupeKeys = [
    `outbox_event:${published.id}`,
    `outbox_event:${deadLettered.id}`,
    providerEffectDedupeKey,
  ];
  const workerId = "worker-foundation-lane";
  const providerEffectSubjectIds: string[] = [];
  const createProviderEffectSubjectId = () => {
    const subjectId = randomUUID();
    providerEffectSubjectIds.push(subjectId);
    return subjectId;
  };
  let worker: ReturnType<typeof createDatabase> | undefined;
  let ownerConnected = false;
  let webConnected = false;
  let fixturesOwned = false;
  let failed = false;

  try {
    await requireReadyTopology(prepared.session.runtime);
    await owner.connect();
    ownerConnected = true;
    await web.connect();
    webConnected = true;
    await requireNoClaimableRows(owner);
    await requireFixturesAbsent(
      owner,
      eventIds,
      dedupeKeys,
      providerEffectSubjectIds,
    );
    fixturesOwned = true;
    await createFixtures(owner, fixtures);
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });

    const claimToken = randomUUID();
    const claimed = await worker.claim({
      batchSize: 50,
      claimToken,
      eventTypes: dispatchableEventTypes,
      leaseSeconds,
      now: new Date(),
      workerId,
    });
    if (
      claimed.length !== 2 ||
      [...claimed.map(({ id }) => id)].sort().join(",") !==
        [...eventIds].sort().join(",") ||
      claimed.some(
        (event) =>
          event.claimToken !== claimToken ||
          event.attemptCount !== 0 ||
          !dispatchableEventTypes.includes(event.eventType),
      )
    ) {
      fail();
    }

    const secondClaim = await worker.claim({
      batchSize: 50,
      claimToken: randomUUID(),
      eventTypes: dispatchableEventTypes,
      leaseSeconds,
      now: new Date(),
      workerId,
    });
    if (secondClaim.length !== 0) fail();

    const wrongTokenPublication = await worker.markPublished({
      claimToken: randomUUID(),
      externalEventId: published.id,
      id: published.id,
      now: new Date(),
    });
    if (wrongTokenPublication !== "claim_lost") fail();

    const publication = await worker.markPublished({
      claimToken,
      externalEventId: published.id,
      id: published.id,
      now: new Date(),
    });
    if (publication !== "finalized") fail();

    const claimedDeadLetter = claimed.find(({ id }) => id === deadLettered.id);
    if (claimedDeadLetter === undefined) fail();
    const failureNow = new Date();
    const plan = planOutboxFailure({
      attemptCount: claimedDeadLetter.attemptCount,
      eventId: claimedDeadLetter.id,
      failure: { errorCode: "outbox_event_unregistered", permanent: true },
      firstEligibleAt: claimedDeadLetter.firstEligibleAt,
      now: failureNow,
    });
    if (plan.decision !== "dead_letter") fail();
    const failure = await worker.recordFailure({
      claimToken,
      errorCode: "outbox_event_unregistered",
      id: deadLettered.id,
      now: failureNow,
      plan,
    });
    if (failure !== "finalized") fail();
    if (
      (await countOpenTasks(
        owner,
        `outbox_event:${deadLettered.id}`,
        "provider_failure",
      )) !== "1"
    ) {
      fail();
    }

    // The dispatcher raises the same key after a dead letter; a repeat must
    // find the open task rather than add a second one.
    await worker.raise({
      dedupeKey: `outbox_event:${deadLettered.id}`,
      reasonCode: plan.reason,
      subjectId: deadLettered.id,
      subjectType: "outbox_event",
      type: "provider_failure",
    });
    const repeatedFailure = await worker.recordFailure({
      claimToken,
      errorCode: "outbox_event_unregistered",
      id: deadLettered.id,
      now: new Date(),
      plan,
    });
    if (
      repeatedFailure !== "claim_lost" ||
      (await countOpenTasks(
        owner,
        `outbox_event:${deadLettered.id}`,
        "provider_failure",
      )) !== "1"
    ) {
      fail();
    }

    await worker.raise({
      dedupeKey: providerEffectDedupeKey,
      reasonCode: "provider_effect_ambiguous",
      subjectId: randomUUID(),
      subjectType: "provider_effect",
      type: "provider_failure",
    });
    if (
      (await countOpenTasks(
        owner,
        providerEffectDedupeKey,
        "provider_failure",
      )) !== "1"
    ) {
      fail();
    }

    const state = await readFixtureState(owner, eventIds);
    const publishedState = state.find(({ id }) => id === published.id);
    const deadLetteredState = state.find(({ id }) => id === deadLettered.id);
    if (
      state.length !== 2 ||
      publishedState?.status !== "succeeded" ||
      publishedState.claim_token !== null ||
      publishedState.published_at === null ||
      deadLetteredState?.status !== "dead_lettered" ||
      deadLetteredState.claim_token !== null ||
      deadLetteredState.last_error_code !== "outbox_event_unregistered"
    ) {
      fail();
    }

    await verifyProviderEffects(owner, worker, createProviderEffectSubjectId);
    await requireWebLoginRefused(web);
    await requireReadyTopology(prepared.session.runtime);
  } catch {
    failed = true;
  } finally {
    if (worker !== undefined) {
      await worker.close().catch(() => (failed = true));
    }
    if (ownerConnected && fixturesOwned) {
      try {
        await removeFixtures(
          owner,
          eventIds,
          dedupeKeys,
          providerEffectSubjectIds,
        );
        await requireFixturesAbsent(
          owner,
          eventIds,
          dedupeKeys,
          providerEffectSubjectIds,
        );
      } catch {
        failed = true;
      }
    }
    await Promise.all([
      ownerConnected ? owner.end().catch(() => (failed = true)) : undefined,
      webConnected ? web.end().catch(() => (failed = true)) : undefined,
    ]);
    if (!prepared.session.dispose()) failed = true;
  }

  if (failed) fail();
}

export async function runLocalWorkerDatabaseAccessCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm test:worker-foundation");
    return 2;
  }
  try {
    await verifyLocalWorkerDatabaseAccess();
    console.log("Local worker database access verification passed.");
    return 0;
  } catch {
    console.error(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalWorkerDatabaseAccessCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
