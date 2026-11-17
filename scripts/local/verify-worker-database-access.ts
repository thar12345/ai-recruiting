import { verifyHeyReachExportDatabaseAccess } from "./verify-heyreach-export-database-access.ts";
import { verifyEnrichmentConnectionDatabaseAccess } from "./verify-enrichment-connection-database-access.ts";
import { randomUUID } from "node:crypto";
import { verifyEnrichmentDatabaseAccess } from "./verify-enrichment-database-access.ts";
import { verifyPublicationDatabaseAccess } from "./verify-publication-database-access.ts";
import { verifySequenceReleaseConcurrency } from "./verify-sequence-release-concurrency.ts";
import { pathToFileURL } from "node:url";

import {
  deriveProviderEffectIdentity,
  planOutboxFailure,
  type ProviderEffectIdentity,
} from "@provena/domain";
import { Client, DatabaseError } from "pg";

import {
  cleanUpWithoutOutranking,
  describeCaughtDiagnostic,
  diagnosticValue,
} from "./cleanup-diagnostics.ts";
import {
  executeProviderEffect,
  type ProviderEffectAttempt,
} from "../../packages/application/src/provider-effects.js";
import {
  createDatabase,
  RuntimeDatabaseError,
  type Database,
} from "../../packages/database/src/client.js";
import { providerIdempotencyFor } from "../../packages/database/src/provider-effect-repository.js";
import { provisioningStoreFor } from "../../packages/database/src/provisioning-repository.js";
import { sendingSyncStoreFor } from "../../packages/database/src/sending-sync-repository.js";
import { runProviderEffectConformance } from "../../packages/testkit/src/provider-effect-conformance.js";
import {
  sendingSyncCasePolicy,
  sendingSyncObservationCases,
  sendingSyncRejectedWrites,
  type SendingSyncFixtureMailbox,
} from "../../packages/testkit/src/sending-sync-cases.js";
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
 *
 * The warm-up sync store runs here too: one synthetic Company, Role, sending
 * domain and three mailboxes on `example.invalid` are written as the migrator,
 * the shared transition cases the in-memory store also passes are replayed
 * through the worker adapter, provisioning and the connection probe are
 * exercised, and the fixture and the connection row the probe created are
 * removed.
 *
 * The provisioning store runs on a second fixture of the same shape: the
 * worker loads the domain's order intent and one mailbox's, records the
 * accepted order once (a repeat under the same name is a no-op, another name
 * is refused), fails the domain and one mailbox for good, and every refusal
 * the functions make reaches the adapter as a runtime error.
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

interface SendingSyncFixture {
  readonly companyId: string;
  readonly domainName: string;
  readonly mailboxes: Readonly<
    Record<SendingSyncFixtureMailbox, Readonly<{ email: string; id: string }>>
  >;
  readonly memberId: string;
  readonly roleId: string;
  readonly sendingDomainId: string;
}

interface SendingSyncInboxRow {
  readonly health_status: string;
  readonly last_health_sync_at: Date | null;
  readonly provider_connection_id: string | null;
  readonly provider_mapping_id: string | null;
  readonly safe_to_send_at: Date | null;
  readonly warmup_health_score: number | null;
  readonly warmup_started_at: Date | null;
  readonly warmup_status: string;
}

interface SendingSyncDomainRow {
  readonly failure_code: string | null;
  readonly provider_connection_id: string | null;
  readonly provider_mapping_id: string | null;
  readonly provisioning_started_at: Date | null;
  readonly status: string;
}

interface SendingSyncConnectionRow {
  readonly connected_at: Date | null;
  readonly last_error_code: string | null;
  readonly last_health_check_at: Date | null;
  readonly status: string;
}

interface SendingPolicyRow {
  readonly minimum_health_score: number;
  readonly minimum_warmup_hours: number;
}

const sendingSyncFixtureMailboxes: readonly SendingSyncFixtureMailbox[] =
  Object.freeze(["first", "second", "third"]);

export const workerFoundationCheckMarker = "provena_worker_foundation_check";

export interface WorkerFoundationRefusal {
  readonly check: string;
  readonly expected: string | null;
  readonly found: string | null;
}

// Re-exported so a reader of this lane's marker grammar finds the value
// description beside it rather than one module over.
export { describeCaughtDiagnostic };

function reportCleanupRefusal(stage: string, caught: unknown): void {
  console.error(
    formatWorkerFoundationRefusal(stage, {
      expected: "cleanup to complete",
      found: describeCaughtDiagnostic(caught),
    }),
  );
}

export function formatWorkerFoundationRefusal(
  check: string,
  detail?: Readonly<{ expected: string; found: string }>,
): string {
  const named = `${workerFoundationCheckMarker}:${diagnosticValue(check)}`;
  return detail === undefined
    ? named
    : `${named} expected=${diagnosticValue(detail.expected)} found=${diagnosticValue(detail.found)}`;
}

/**
 * Only this lane's own fixed marker line is readable; nothing else on stderr
 * is. A swallowed stage failure still marks the run before cleanup adds its
 * own, so the first marker is the earliest refusal rather than the last.
 */
export function parseWorkerFoundationRefusal(
  stderr: string,
): WorkerFoundationRefusal | null {
  const matched =
    /(?:^|\n)provena_worker_foundation_check:([A-Za-z0-9][A-Za-z0-9 .,:/_-]{0,79})(?: expected=([A-Za-z0-9][A-Za-z0-9 .,:/_-]{0,79}) found=([A-Za-z0-9][A-Za-z0-9 .,:/_-]{0,79}))?\r?(?:\n|$)/u.exec(
      stderr,
    );
  if (matched === null) return null;
  return {
    check: matched[1] ?? "",
    expected: matched[2] ?? null,
    found: matched[3] ?? null,
  };
}

/**
 * Names the refusing check on stderr, then throws the unchanged fixed message.
 * What each caller enforces is untouched; only what it reports is not.
 */
function fail(
  check: string,
  detail?: Readonly<{ expected: string; found: string }>,
): never {
  console.error(formatWorkerFoundationRefusal(check, detail));
  throw new Error(failureMessage);
}

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready")
    fail("supabase_topology_ready", {
      expected: "ready",
      found:
        "state" in topology ? topology.state : `failure:${topology.failure}`,
    });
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
    if (result.rows[0]?.row_count !== "0")
      fail("outbox_free_of_lane_event_types", {
        expected: "0",
        found: result.rows[0]?.row_count ?? "no_row",
      });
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
      fail("lane_fixtures_absent", {
        expected: "events 0, tasks 0, effects 0",
        found: `events ${events.rows[0]?.row_count ?? "no_row"}, tasks ${tasks.rows[0]?.row_count ?? "no_row"}, effects ${effects.rows[0]?.row_count ?? "no_row"}`,
      });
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
    if (result.rowCount !== 1)
      fail("provider_effect_lease_lapsed", {
        expected: "1 row",
        found: `${result.rowCount ?? 0} rows`,
      });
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
  if (!identity.ok)
    fail("provider_effect_identity_derived", {
      expected: "ok",
      found: identity.error.code,
    });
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
      fail("provider_effect_one_winner_under_race", {
        expected: "performed 1, winners 1, losers 1",
        found: `performed ${performed}, winners ${winners.length}, losers ${losers.length}, loser outcome ${losers[0]?.outcome ?? "none"}`,
      });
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
  if (result.outcome !== "ambiguous")
    fail("provider_effect_ambiguous_outcome", {
      expected: "ambiguous",
      found: result.outcome,
    });

  const row = await readProviderEffectRow(owner, identity);
  if (
    row?.status !== "processing" ||
    row.state !== "ambiguous" ||
    row.reason_code !== "provider_exposes_no_queryable_resource"
  ) {
    fail("provider_effect_ambiguity_row", {
      expected: "processing, ambiguous, provider_exposes_no_queryable_resource",
      found: `${row?.status ?? "no_row"}, ${row?.state ?? "none"}, ${row?.reason_code ?? "none"}`,
    });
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
    fail("provider_effect_conformance", {
      expected: `${results.length} scenarios, 0 failed`,
      found: `${results.length} scenarios, ${failures.length} failed`,
    });
  }

  await requireOnePerformAcrossConnections(worker, createSubjectId());
  await requireAmbiguityVisible(owner, worker, createSubjectId());
}

function createSendingSyncFixture(): SendingSyncFixture {
  const token = randomUUID().slice(0, 8);
  const domainName = `sync-lane-${token}.example.invalid`;
  return {
    companyId: randomUUID(),
    domainName,
    mailboxes: Object.fromEntries(
      sendingSyncFixtureMailboxes.map((mailbox) => [
        mailbox,
        { email: `${mailbox}@${domainName}`, id: randomUUID() },
      ]),
    ) as SendingSyncFixture["mailboxes"],
    memberId: randomUUID(),
    roleId: randomUUID(),
    sendingDomainId: randomUUID(),
  };
}

function sendingSyncMailboxIds(fixture: SendingSyncFixture): string[] {
  return sendingSyncFixtureMailboxes.map(
    (mailbox) => fixture.mailboxes[mailbox].id,
  );
}

async function createSendingSyncRows(
  owner: Client,
  fixture: SendingSyncFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (id, email, display_name)
       values ($1::uuid, $2::text, 'Sync Lane Member')`,
      [fixture.memberId, `member@${fixture.domainName}`],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Sync Lane Company', $2::text, 'America/New_York', $3::uuid
       )`,
      [fixture.companyId, fixture.domainName, fixture.memberId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 'Sync Lane Role', 'active', 'America/New_York',
         $3::uuid
       )`,
      [fixture.roleId, fixture.companyId, fixture.memberId],
    );
    await owner.query(
      `insert into app.sending_domains (
         id, company_id, role_id, domain_name, status, ordered_at,
         created_by_member_id
       ) values (
         $1::uuid, $2::uuid, $3::uuid, $4::text, 'requested',
         pg_catalog.transaction_timestamp(), $5::uuid
       )`,
      [
        fixture.sendingDomainId,
        fixture.companyId,
        fixture.roleId,
        fixture.domainName,
        fixture.memberId,
      ],
    );
    for (const mailbox of sendingSyncFixtureMailboxes) {
      await owner.query(
        `insert into app.sending_inboxes (
           id, sending_domain_id, company_id, local_part, email,
           first_name, last_name, title, warmup_status
         ) values (
           $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text,
           $6::text, 'Mailbox', $7::text, 'not_started'
         )`,
        [
          fixture.mailboxes[mailbox].id,
          fixture.sendingDomainId,
          fixture.companyId,
          mailbox,
          fixture.mailboxes[mailbox].email,
          mailbox,
          `${mailbox} Title`,
        ],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function readAsMigrator<Row extends object>(
  owner: Client,
  text: string,
  values: readonly unknown[],
): Promise<readonly Row[]> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<Row>(text, [...values]);
    await owner.query("commit");
    return result.rows;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function readSendingSyncInbox(
  owner: Client,
  sendingInboxId: string,
): Promise<SendingSyncInboxRow> {
  const rows = await readAsMigrator<SendingSyncInboxRow>(
    owner,
    `select
       inbox_row.warmup_status::text,
       inbox_row.health_status,
       inbox_row.warmup_started_at,
       inbox_row.warmup_health_score::integer,
       inbox_row.safe_to_send_at,
       inbox_row.last_health_sync_at,
       inbox_row.provider_connection_id::text,
       inbox_row.provider_mapping_id::text
     from app.sending_inboxes as inbox_row
     where inbox_row.id = $1::uuid`,
    [sendingInboxId],
  );
  return (
    rows[0] ??
    fail("sending_inbox_row_readable", {
      expected: "1 row",
      found: `${rows.length} rows`,
    })
  );
}

async function readSendingSyncDomain(
  owner: Client,
  sendingDomainId: string,
): Promise<SendingSyncDomainRow> {
  const rows = await readAsMigrator<SendingSyncDomainRow>(
    owner,
    `select
       domain_row.status::text,
       domain_row.failure_code,
       domain_row.provisioning_started_at,
       domain_row.provider_connection_id::text,
       domain_row.provider_mapping_id::text
     from app.sending_domains as domain_row
     where domain_row.id = $1::uuid`,
    [sendingDomainId],
  );
  return (
    rows[0] ??
    fail("sending_domain_row_readable", {
      expected: "1 row",
      found: `${rows.length} rows`,
    })
  );
}

async function countDomainMappingsFor(
  owner: Client,
  sendingDomainId: string,
): Promise<string> {
  const rows = await readAsMigrator<{ readonly row_count: string }>(
    owner,
    `select pg_catalog.count(*)::text as row_count
     from app.provider_object_mappings as mapping_row
     where mapping_row.internal_type = 'sending_domain'
       and mapping_row.internal_id = $1::uuid`,
    [sendingDomainId],
  );
  return rows[0]?.row_count ?? "";
}

const globalInstantlyConnection = `
  from app.provider_connections as connection_row
  where connection_row.provider = 'instantly'
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global'`;

async function readGlobalConnection(
  owner: Client,
): Promise<SendingSyncConnectionRow | null> {
  const rows = await readAsMigrator<SendingSyncConnectionRow>(
    owner,
    `select
       connection_row.status::text,
       connection_row.connected_at,
       connection_row.last_health_check_at,
       connection_row.last_error_code
     ${globalInstantlyConnection}`,
    [],
  );
  if (rows.length > 1)
    fail("global_connection_row_unique", {
      expected: "at most 1 row",
      found: `${rows.length} rows`,
    });
  return rows[0] ?? null;
}

async function verifyClientMailboxSettlement(
  owner: Client,
  worker: Database,
  fixture: SendingSyncFixture,
): Promise<void> {
  const invitationId = randomUUID();
  const sessionId = randomUUID();
  const claimToken = randomUUID();
  const correlationId = randomUUID();
  let failureInFlight = false;
  try {
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.client_mailbox_invitations (
         id, company_id, email, first_name, last_name, title,
         token_hash, admin_token_hash, status, created_by_member_id, correlation_id
       ) values ($1::uuid, $2::uuid, $3::text, 'Synthetic', 'Client', 'Recruiter',
         repeat(replace($1::text, '-', ''), 2),
         repeat(replace($4::text, '-', ''), 2), 'connecting', $5::uuid, $6::uuid)`,
      [
        invitationId,
        fixture.companyId,
        `client@${fixture.domainName}`,
        sessionId,
        fixture.memberId,
        correlationId,
      ],
    );
    const inserted = await owner.query<{ provider_connection_id: string }>(
      `insert into app.client_mailbox_oauth_sessions (
         id, invitation_id, provider_connection_id, correlation_id,
         operation, status, claim_token, claimed_at
       ) select $1, $2, connection_row.id, $3, 'initialize', 'claimed', $4,
         pg_catalog.transaction_timestamp() ${globalInstantlyConnection}
       returning provider_connection_id::text`,
      [sessionId, invitationId, correlationId, claimToken],
    );
    await owner.query("commit");
    const providerConnectionId = inserted.rows[0]?.provider_connection_id;
    if (inserted.rowCount !== 1 || providerConnectionId === undefined)
      fail("client_mailbox_fixture_connection");
    const claim = {
      id: sessionId,
      claimToken,
      correlationId,
      providerConnectionId,
      providerWorkspaceId: null,
      operation: "initialize" as const,
      sessionId: null,
      email: null,
    };
    const result = {
      outcome: "rejected" as const,
      errorCode: "access_denied",
      kind: "unauthorized" as const,
      retryable: false,
      retryAfterMs: null,
    };
    // Use the actual Prisma-backed worker: a pg-only test cannot detect a
    // void result failing to deserialize after its transaction has committed.
    await worker.settleClientMailboxWork(claim, result);
    await worker.settleClientMailboxWork(claim, result);
    const rows = await readAsMigrator<{ settled_once: boolean }>(
      owner,
      `select s.status='settled' and s.claim_token is null
         and s.completed_at is not null and s.result_code='failed'
         and i.status='failed' and i.lock_version=1
         and (select count(*) from app.audit_events
           where resource_id=s.id and action='client_mailbox.provider_settled')=1
         as settled_once
       from app.client_mailbox_oauth_sessions s
       join app.client_mailbox_invitations i on i.id=s.invitation_id
       where s.id=$1::uuid`,
      [sessionId],
    );
    if (rows.length !== 1 || rows[0]?.settled_once !== true)
      fail("client_mailbox_settlement_returns_and_persists_once");
  } catch (caught) {
    failureInFlight = true;
    await owner.query("rollback");
    throw caught;
  } finally {
    await cleanUpWithoutOutranking(
      async () => {
        await owner.query("begin");
        try {
          // Audit evidence is immutable; only this synthetic session's rows
          // are removed, following the worker foundation cleanup convention.
          await owner.query("set local session_replication_role = replica");
          await owner.query("set local role provena_migrator");
          await owner.query(
            "delete from app.audit_events where resource_type='client_mailbox_session' and resource_id=$1::uuid",
            [sessionId],
          );
          await owner.query(
            "delete from app.client_mailbox_oauth_sessions where id=$1::uuid",
            [sessionId],
          );
          await owner.query(
            "delete from app.client_mailbox_invitations where id=$1::uuid",
            [invitationId],
          );
          await owner.query("commit");
        } catch (caught) {
          await owner.query("rollback");
          throw caught;
        }
        const rows = await readAsMigrator<{ absent: boolean }>(
          owner,
          `select not exists(select 1 from app.client_mailbox_oauth_sessions where id=$1::uuid)
             and not exists(select 1 from app.client_mailbox_invitations where id=$2::uuid)
             and not exists(select 1 from app.audit_events where resource_id=$1::uuid)
             as absent`,
          [sessionId, invitationId],
        );
        if (rows[0]?.absent !== true) fail("client_mailbox_fixture_removed");
      },
      {
        failureInFlight,
        report: (found) =>
          console.error(
            formatWorkerFoundationRefusal("cleanup_client_mailbox_settlement", {
              expected: "cleanup to complete",
              found,
            }),
          ),
      },
    );
  }
}

async function countMappingsFor(
  owner: Client,
  sendingInboxId: string,
): Promise<string> {
  const rows = await readAsMigrator<{ readonly row_count: string }>(
    owner,
    `select pg_catalog.count(*)::text as row_count
     from app.provider_object_mappings as mapping_row
     where mapping_row.internal_type = 'sending_inbox'
       and mapping_row.internal_id = $1::uuid`,
    [sendingInboxId],
  );
  return rows[0]?.row_count ?? "";
}

/**
 * The shared cases were computed against the seeded policy; a local database
 * whose floors differ would fail them for a reason that is not the adapter's.
 */
async function requireCasePolicy(owner: Client): Promise<void> {
  const rows = await readAsMigrator<SendingPolicyRow>(
    owner,
    `select
       policy.minimum_warmup_hours::integer,
       policy.minimum_health_score::integer
     from private.current_sending_policy() as policy`,
    [],
  );
  const policy = rows[0];
  if (
    rows.length !== 1 ||
    policy?.minimum_warmup_hours !== sendingSyncCasePolicy.minimumWarmupHours ||
    policy.minimum_health_score !== sendingSyncCasePolicy.minimumHealthScore
  ) {
    fail("sending_policy_matches_shared_cases", {
      expected: `1 row, ${sendingSyncCasePolicy.minimumWarmupHours} warm-up hours, ${sendingSyncCasePolicy.minimumHealthScore} health score`,
      found: `${rows.length} rows, ${policy?.minimum_warmup_hours ?? "none"} warm-up hours, ${policy?.minimum_health_score ?? "none"} health score`,
    });
  }
}

function sameInstant(left: Date | null, right: Date | null): boolean {
  return left === null || right === null
    ? left === right
    : left.getTime() === right.getTime();
}

async function requireRuntimeRefusal(
  attempt: () => Promise<unknown>,
): Promise<void> {
  try {
    await attempt();
  } catch (error) {
    if (error instanceof RuntimeDatabaseError) return;
    fail("adapter_refuses_with_runtime_error", {
      expected: "RuntimeDatabaseError",
      found: "other_error",
    });
  }
  fail("adapter_refuses_with_runtime_error", {
    expected: "RuntimeDatabaseError",
    found: "no_error",
  });
}

async function verifySendingSync(
  owner: Client,
  worker: Database,
  fixture: SendingSyncFixture,
): Promise<void> {
  const store = sendingSyncStoreFor(worker);
  await requireCasePolicy(owner);
  // Nothing has probed on a freshly reset database, so no connection row
  // exists yet and a mailbox cannot be mapped onto one.
  if (
    (await store.loadConnectionStatus({ provider: "instantly" })) !== null ||
    (await readGlobalConnection(owner)) !== null
  ) {
    fail("no_connection_row_before_probe", {
      expected: "absent",
      found: "present",
    });
  }

  const listed = await store.listMailboxesForSync({ limit: 100 });
  for (const mailbox of sendingSyncFixtureMailboxes) {
    const candidate = listed.find(
      ({ sendingInboxId }) => sendingInboxId === fixture.mailboxes[mailbox].id,
    );
    if (
      candidate === undefined ||
      candidate.sendingDomainId !== fixture.sendingDomainId ||
      candidate.email !== fixture.mailboxes[mailbox].email ||
      candidate.hasSent ||
      candidate.providerMappingId !== null ||
      candidate.lastHealthSyncAt !== null ||
      candidate.warmupStatus !== "not_started"
    ) {
      fail(`sending_mailbox_listed_for_sync:${mailbox}`, {
        expected: "listed, unmapped, unsynced, not_started",
        found:
          candidate === undefined
            ? "not_listed"
            : `listed, mapped ${candidate.providerMappingId !== null}, synced ${candidate.lastHealthSyncAt !== null}, ${candidate.warmupStatus}`,
      });
    }
  }

  // The adapter refuses these before any query; the row proves nothing ran.
  const firstInboxId = fixture.mailboxes.first.id;
  const untouched = await readSendingSyncInbox(owner, firstInboxId);
  for (const rejected of sendingSyncRejectedWrites) {
    await requireRuntimeRefusal(() =>
      store.recordObservation({
        ...rejected.write,
        sendingInboxId: fixture.mailboxes[rejected.mailbox].id,
      }),
    );
  }
  const afterRejections = await readSendingSyncInbox(owner, firstInboxId);
  if (
    afterRejections.warmup_status !== untouched.warmup_status ||
    !sameInstant(
      afterRejections.last_health_sync_at,
      untouched.last_health_sync_at,
    )
  ) {
    fail("rejected_observation_left_row_untouched", {
      expected: untouched.warmup_status,
      found: afterRejections.warmup_status,
    });
  }

  for (const observationCase of sendingSyncObservationCases) {
    const result = await store.recordObservation({
      ...observationCase.write,
      sendingInboxId: fixture.mailboxes[observationCase.mailbox].id,
    });
    if (
      result.inboxStatus !== observationCase.expected.inboxStatus ||
      result.domainStatus !== observationCase.expected.domainStatus
    ) {
      fail(`sending_sync_observation_case:${observationCase.name}`, {
        expected: `${observationCase.expected.inboxStatus}, ${observationCase.expected.domainStatus}`,
        found: `${result.inboxStatus}, ${result.domainStatus}`,
      });
    }
    if (
      observationCase.mailbox === "first" &&
      observationCase.expected.inboxStatus === "ready"
    ) {
      const row = await readSendingSyncInbox(owner, firstInboxId);
      const startedAt =
        observationCase.write.warmupStartedAt ??
        fail(`sending_sync_case_warmup_started_at:${observationCase.name}`, {
          expected: "an instant",
          found: "none",
        });
      const floorMilliseconds =
        sendingSyncCasePolicy.minimumWarmupHours * 3_600_000;
      if (
        row.warmup_status !== "ready" ||
        row.health_status !== observationCase.write.healthStatus ||
        row.warmup_health_score !== observationCase.write.warmupHealthScore ||
        !sameInstant(row.warmup_started_at, startedAt) ||
        !sameInstant(
          row.safe_to_send_at,
          new Date(startedAt.getTime() + floorMilliseconds),
        ) ||
        !sameInstant(row.last_health_sync_at, observationCase.write.observedAt)
      ) {
        fail(`ready_mailbox_row:${observationCase.name}`, {
          expected: "ready, warmed, safe-to-send and synced",
          found: `${row.warmup_status}, score ${row.warmup_health_score ?? "none"}, safe-to-send ${row.safe_to_send_at !== null}`,
        });
      }
    }
  }

  const finalFirst = await readSendingSyncInbox(owner, firstInboxId);
  const finalDomain = await readSendingSyncDomain(
    owner,
    fixture.sendingDomainId,
  );
  const firstCase =
    sendingSyncObservationCases[0] ??
    fail("shared_observation_cases_present", {
      expected: "at least 1 case",
      found: "0 cases",
    });
  if (
    finalFirst.warmup_status !== "not_started" ||
    finalFirst.warmup_started_at !== null ||
    finalFirst.safe_to_send_at !== null ||
    finalFirst.warmup_health_score !== null ||
    finalDomain.status !== "ready" ||
    !sameInstant(
      finalDomain.provisioning_started_at,
      firstCase.write.observedAt,
    )
  ) {
    fail("final_sync_state_after_cases", {
      expected: "mailbox not_started, domain ready",
      found: `mailbox ${finalFirst.warmup_status}, domain ${finalDomain.status}`,
    });
  }

  await requireRuntimeRefusal(() =>
    store.recordProvisioned({
      externalId: fixture.mailboxes.first.email,
      sendingInboxId: firstInboxId,
    }),
  );
  const mappingsAfterRefusal = await countMappingsFor(owner, firstInboxId);
  if (mappingsAfterRefusal !== "0")
    fail("refused_provisioning_left_no_mapping", {
      expected: "0 mappings",
      found: `${mappingsAfterRefusal} mappings`,
    });

  await store.recordConnectionProbe({
    errorCode: null,
    provider: "instantly",
    status: "connected",
  });
  const connected =
    (await readGlobalConnection(owner)) ??
    fail("connection_row_created_by_probe", {
      expected: "1 row",
      found: "no row",
    });
  if (
    connected.status !== "connected" ||
    connected.connected_at === null ||
    connected.last_health_check_at === null ||
    connected.last_error_code !== null
  ) {
    fail("connected_probe_row", {
      expected: "connected, dated, no error",
      found: `${connected.status}, connected-at ${connected.connected_at !== null}, error ${connected.last_error_code ?? "none"}`,
    });
  }
  await store.recordConnectionProbe({
    errorCode: "rate_limited",
    provider: "instantly",
    status: "degraded",
  });
  const degraded = await store.loadConnectionStatus({ provider: "instantly" });
  const degradedRow =
    (await readGlobalConnection(owner)) ??
    fail("connection_row_after_degraded_probe", {
      expected: "1 row",
      found: "no row",
    });
  if (
    degraded?.status !== "degraded" ||
    degraded.lastErrorCode !== "rate_limited" ||
    degraded.lastHealthCheckAt === null ||
    !sameInstant(
      degraded.lastHealthCheckAt,
      degradedRow.last_health_check_at,
    ) ||
    !sameInstant(degradedRow.connected_at, connected.connected_at)
  ) {
    fail("degraded_probe_row", {
      expected: "degraded, rate_limited, first connected_at retained",
      found: `${degradedRow.status}, ${degradedRow.last_error_code ?? "none"}`,
    });
  }
  await requireRuntimeRefusal(() =>
    store.recordConnectionProbe({
      errorCode: "Rate-Limited",
      provider: "instantly",
      status: "disconnected",
    }),
  );

  const provisioned = await store.recordProvisioned({
    externalId: fixture.mailboxes.first.email,
    sendingInboxId: firstInboxId,
  });
  const provisionedAgain = await store.recordProvisioned({
    externalId: fixture.mailboxes.first.email.toUpperCase(),
    sendingInboxId: firstInboxId,
  });
  await requireRuntimeRefusal(() =>
    store.recordProvisioned({
      externalId: fixture.mailboxes.second.email,
      sendingInboxId: firstInboxId,
    }),
  );
  const mapped = await readSendingSyncInbox(owner, firstInboxId);
  const mappingsAfterProvisioning = await countMappingsFor(owner, firstInboxId);
  if (
    provisioned.providerMappingId !== provisionedAgain.providerMappingId ||
    mappingsAfterProvisioning !== "1" ||
    mapped.provider_mapping_id !== provisioned.providerMappingId ||
    mapped.provider_connection_id === null
  ) {
    fail("provisioned_mailbox_mapping", {
      expected: "1 mapping reused and attached to the connection",
      found: `${mappingsAfterProvisioning} mappings, connection ${mapped.provider_connection_id !== null}, repeat reused ${provisioned.providerMappingId === provisionedAgain.providerMappingId}`,
    });
  }
  const relisted = await store.listMailboxesForSync({ limit: 100 });
  if (
    relisted.find(({ sendingInboxId }) => sendingInboxId === firstInboxId)
      ?.providerMappingId !== provisioned.providerMappingId
  ) {
    fail("relisted_mailbox_keeps_mapping", {
      expected: "the recorded mapping",
      found: `${relisted.length} listed, mapping retained false`,
    });
  }
}

/**
 * Everything the provisioning store writes, through the worker login, against
 * a domain still waiting for its order. The connection row the sync lane's
 * probe created is what an accepted order attaches the domain to, so this
 * runs after the sync store has been exercised.
 */
async function verifyProvisioning(
  owner: Client,
  worker: Database,
  fixture: SendingSyncFixture,
): Promise<void> {
  const store = provisioningStoreFor(worker);
  const first = fixture.mailboxes.first;
  const second = fixture.mailboxes.second;

  const intent =
    (await store.loadIntent({
      sendingDomainId: fixture.sendingDomainId,
    })) ??
    fail("domain_order_intent_readable", {
      expected: "1 intent",
      found: "none",
    });
  if (
    intent.companyId !== fixture.companyId ||
    intent.roleId !== fixture.roleId ||
    intent.domainName !== fixture.domainName ||
    intent.domainStatus !== "requested" ||
    intent.failureCode !== null ||
    intent.mailboxes.length !== sendingSyncFixtureMailboxes.length
  ) {
    fail("domain_order_intent_fields", {
      expected: `requested, no failure code, ${sendingSyncFixtureMailboxes.length} mailboxes`,
      found: `${intent.domainStatus}, ${intent.failureCode ?? "no failure code"}, ${intent.mailboxes.length} mailboxes`,
    });
  }
  const orderedLocalParts = [...sendingSyncFixtureMailboxes].sort();
  intent.mailboxes.forEach((mailbox, index) => {
    const label =
      orderedLocalParts[index] ??
      fail("intent_mailbox_count_matches_fixture", {
        expected: `${orderedLocalParts.length} mailboxes`,
        found: `${intent.mailboxes.length} mailboxes`,
      });
    if (
      mailbox.localPart !== label ||
      mailbox.sendingInboxId !== fixture.mailboxes[label].id ||
      mailbox.email !== fixture.mailboxes[label].email ||
      mailbox.firstName !== label ||
      mailbox.lastName !== "Mailbox" ||
      mailbox.warmupStatus !== "not_started"
    ) {
      fail(`intent_mailbox_identity:${label}`, {
        expected: "matching local part, name and not_started",
        found: `${mailbox.localPart}, ${mailbox.warmupStatus}`,
      });
    }
  });
  const mailboxIntent =
    (await store.loadMailboxIntent({
      sendingInboxId: first.id,
    })) ??
    fail("mailbox_order_intent_readable", {
      expected: "1 intent",
      found: "none",
    });
  if (
    mailboxIntent.sendingDomainId !== fixture.sendingDomainId ||
    mailboxIntent.domainStatus !== "requested" ||
    mailboxIntent.mailbox.sendingInboxId !== first.id ||
    mailboxIntent.mailbox.email !== first.email
  ) {
    fail("mailbox_order_intent_fields", {
      expected: "the fixture domain and requested status",
      found: `${mailboxIntent.domainStatus}, same domain ${mailboxIntent.sendingDomainId === fixture.sendingDomainId}`,
    });
  }
  if (
    (await store.loadIntent({ sendingDomainId: randomUUID() })) !== null ||
    (await store.loadMailboxIntent({ sendingInboxId: randomUUID() })) !== null
  ) {
    fail("unknown_order_intent_is_absent", {
      expected: "none",
      found: "an intent",
    });
  }
  await requireRuntimeRefusal(() =>
    store.loadIntent({ sendingDomainId: "domain-1" }),
  );

  const ordered = await store.recordDomainOrdered({
    externalId: fixture.domainName.toUpperCase(),
    sendingDomainId: fixture.sendingDomainId,
  });
  const orderedAgain = await store.recordDomainOrdered({
    externalId: fixture.domainName,
    sendingDomainId: fixture.sendingDomainId,
  });
  await requireRuntimeRefusal(() =>
    store.recordDomainOrdered({
      externalId: `other-${fixture.domainName}`,
      sendingDomainId: fixture.sendingDomainId,
    }),
  );
  const provisioning = await readSendingSyncDomain(
    owner,
    fixture.sendingDomainId,
  );
  if (
    ordered.providerMappingId !== orderedAgain.providerMappingId ||
    provisioning.status !== "provisioning" ||
    provisioning.provisioning_started_at === null ||
    provisioning.provider_mapping_id !== ordered.providerMappingId ||
    provisioning.provider_connection_id === null ||
    (await countDomainMappingsFor(owner, fixture.sendingDomainId)) !== "1" ||
    (await readSendingSyncInbox(owner, first.id)).provider_connection_id ===
      null ||
    (await store.loadIntent({ sendingDomainId: fixture.sendingDomainId }))
      ?.domainStatus !== "provisioning"
  ) {
    fail("accepted_order_attached_domain", {
      expected: "provisioning, 1 domain mapping, mailbox attached",
      found: `${provisioning.status}, mapping ${provisioning.provider_mapping_id !== null}, connection ${provisioning.provider_connection_id !== null}`,
    });
  }

  await requireRuntimeRefusal(() =>
    store.recordDomainFailed({
      failureCode: "unsupported" as "payment_failed",
      sendingDomainId: fixture.sendingDomainId,
    }),
  );
  await store.recordDomainFailed({
    failureCode: "provider_unavailable",
    sendingDomainId: fixture.sendingDomainId,
  });
  await store.recordDomainFailed({
    failureCode: "provider_unavailable",
    sendingDomainId: fixture.sendingDomainId,
  });
  await requireRuntimeRefusal(() =>
    store.recordDomainFailed({
      failureCode: "payment_failed",
      sendingDomainId: fixture.sendingDomainId,
    }),
  );
  const failedDomain = await readSendingSyncDomain(
    owner,
    fixture.sendingDomainId,
  );
  if (
    failedDomain.status !== "failed" ||
    failedDomain.failure_code !== "provider_unavailable" ||
    (await readSendingSyncInbox(owner, first.id)).warmup_status !==
      "not_started"
  ) {
    fail("failed_domain_leaves_mailboxes_alone", {
      expected: "failed, provider_unavailable",
      found: `${failedDomain.status}, ${failedDomain.failure_code ?? "no failure code"}`,
    });
  }

  await store.recordInboxOrderFailed({
    failureCode: "mailbox_invalid",
    sendingInboxId: second.id,
  });
  await store.recordInboxOrderFailed({
    failureCode: "mailbox_invalid",
    sendingInboxId: second.id,
  });
  await requireRuntimeRefusal(() =>
    store.recordInboxOrderFailed({
      failureCode: "payment_failed",
      sendingInboxId: second.id,
    }),
  );
  const failedInbox = await readSendingSyncInbox(owner, second.id);
  if (
    failedInbox.warmup_status !== "failed" ||
    failedInbox.health_status !== "mailbox_invalid" ||
    (await readSendingSyncInbox(owner, first.id)).warmup_status !==
      "not_started" ||
    (await store.loadMailboxIntent({ sendingInboxId: second.id }))?.mailbox
      .warmupStatus !== "failed"
  ) {
    fail("failed_mailbox_order", {
      expected: "failed, mailbox_invalid",
      found: `${failedInbox.warmup_status}, ${failedInbox.health_status}`,
    });
  }
}

async function removeSendingSyncRows(
  owner: Client,
  fixture: SendingSyncFixture,
): Promise<void> {
  const mailboxIds = sendingSyncMailboxIds(fixture);
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `update app.sending_inboxes as inbox_row
       set provider_connection_id = null, provider_mapping_id = null
       where inbox_row.id = any($1::uuid[])`,
      [mailboxIds],
    );
    await owner.query(
      `update app.sending_domains as domain_row
       set provider_connection_id = null, provider_mapping_id = null
       where domain_row.id = $1::uuid`,
      [fixture.sendingDomainId],
    );
    await owner.query(
      `delete from app.provider_object_mappings as mapping_row
       where mapping_row.internal_type = 'sending_inbox'
         and mapping_row.internal_id = any($1::uuid[])`,
      [mailboxIds],
    );
    await owner.query(
      `delete from app.provider_object_mappings as mapping_row
       where mapping_row.internal_type = 'sending_domain'
         and mapping_row.internal_id = $1::uuid`,
      [fixture.sendingDomainId],
    );
    await owner.query(
      `delete from app.sending_inboxes as inbox_row
       where inbox_row.id = any($1::uuid[])`,
      [mailboxIds],
    );
    await owner.query(
      `delete from app.sending_domains as domain_row
       where domain_row.id = $1::uuid`,
      [fixture.sendingDomainId],
    );
    await owner.query(
      `delete from app.roles as role_row where role_row.id = $1::uuid`,
      [fixture.roleId],
    );
    await owner.query(
      "delete from app.company_sending_domains where company_id=$1::uuid",
      [fixture.companyId],
    );
    await owner.query(
      `delete from app.companies as company_row
       where company_row.id = $1::uuid`,
      [fixture.companyId],
    );
    await owner.query(
      `delete from app.members as member_row where member_row.id = $1::uuid`,
      [fixture.memberId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * The lane's probe created the global row, and both fixtures' mappings hang
 * off it. `provider_connections` is an exported table the recovery drill
 * expects empty after migrations, so the row leaves with the lane rather than
 * being reset, once nothing references it.
 */
async function removeGlobalConnection(owner: Client): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(`delete ${globalInstantlyConnection}`);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function requireSendingSyncRowsAbsent(
  owner: Client,
  fixture: SendingSyncFixture,
): Promise<void> {
  const rows = await readAsMigrator<{ readonly row_count: string }>(
    owner,
    `select (
       (select pg_catalog.count(*) from app.sending_inboxes as inbox_row
        where inbox_row.id = any($1::uuid[]))
       + (select pg_catalog.count(*) from app.provider_object_mappings as mapping_row
          where mapping_row.internal_type = 'sending_inbox'
            and mapping_row.internal_id = any($1::uuid[]))
       + (select pg_catalog.count(*) from app.provider_object_mappings as mapping_row
          where mapping_row.internal_type = 'sending_domain'
            and mapping_row.internal_id = $2::uuid)
       + (select pg_catalog.count(*) from app.sending_domains as domain_row
          where domain_row.id = $2::uuid)
       + (select pg_catalog.count(*) from app.roles as role_row
          where role_row.id = $3::uuid)
       + (select pg_catalog.count(*) from app.companies as company_row
          where company_row.id = $4::uuid)
       + (select pg_catalog.count(*) from app.members as member_row
          where member_row.id = $5::uuid)
     )::text as row_count`,
    [
      sendingSyncMailboxIds(fixture),
      fixture.sendingDomainId,
      fixture.roleId,
      fixture.companyId,
      fixture.memberId,
    ],
  );
  if (rows[0]?.row_count !== "0")
    fail("sending_fixture_rows_removed", {
      expected: "0",
      found: rows[0]?.row_count ?? "no_row",
    });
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
    fail("web_login_refused_worker_function", {
      expected: `SQLSTATE ${insufficientPrivilegeCode}`,
      found:
        error instanceof DatabaseError
          ? `SQLSTATE ${error.code ?? "none"}`
          : "other_error",
    });
  }
  fail("web_login_refused_worker_function", {
    expected: `SQLSTATE ${insufficientPrivilegeCode}`,
    found: "no_error",
  });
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
  await requireInsufficientPrivilege(() =>
    web.query(
      `select listed.sending_inbox_id
       from private.list_sending_inboxes_for_provider_sync(1::integer) as listed`,
    ),
  );
  await requireInsufficientPrivilege(() =>
    web.query(
      `select loaded.sending_domain_id
       from private.load_role_sending_intent($1::uuid) as loaded`,
      [randomUUID()],
    ),
  );
}

export async function verifyLocalWorkerDatabaseAccess(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared))
    fail("local_supabase_session_prepared", {
      expected: "a session",
      found: prepared.failure,
    });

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
  const lanePair = {
    expected: "2 dispatchable event types",
    found: `${dispatchableEventTypes.length} event types`,
  };
  const published = createFixture(
    dispatchableEventTypes[0] ?? fail("lane_event_types_present", lanePair),
    "company",
    null,
  );
  const deadLettered = createFixture(
    dispatchableEventTypes[1] ?? fail("lane_event_types_present", lanePair),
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
  const sendingSyncFixture = createSendingSyncFixture();
  const provisioningFixture = createSendingSyncFixture();
  let worker: ReturnType<typeof createDatabase> | undefined;
  let ownerConnected = false;
  let webConnected = false;
  let fixturesOwned = false;
  let sendingSyncOwned = false;
  let provisioningOwned = false;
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
    sendingSyncOwned = true;
    await createSendingSyncRows(owner, sendingSyncFixture);
    provisioningOwned = true;
    await createSendingSyncRows(owner, provisioningFixture);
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
      fail("worker_claims_exactly_its_fixtures", {
        expected: `${eventIds.length} rows on the lane token at attempt 0`,
        found: `${claimed.length} rows`,
      });
    }

    const secondClaim = await worker.claim({
      batchSize: 50,
      claimToken: randomUUID(),
      eventTypes: dispatchableEventTypes,
      leaseSeconds,
      now: new Date(),
      workerId,
    });
    if (secondClaim.length !== 0)
      fail("leased_rows_are_not_reclaimed", {
        expected: "0 rows",
        found: `${secondClaim.length} rows`,
      });

    const wrongTokenPublication = await worker.markPublished({
      claimToken: randomUUID(),
      externalEventId: published.id,
      id: published.id,
      now: new Date(),
    });
    if (wrongTokenPublication !== "claim_lost")
      fail("wrong_token_cannot_publish", {
        expected: "claim_lost",
        found: wrongTokenPublication,
      });

    const publication = await worker.markPublished({
      claimToken,
      externalEventId: published.id,
      id: published.id,
      now: new Date(),
    });
    if (publication !== "finalized")
      fail("lease_holder_publishes", {
        expected: "finalized",
        found: publication,
      });

    const claimedDeadLetter = claimed.find(({ id }) => id === deadLettered.id);
    if (claimedDeadLetter === undefined)
      fail("dead_letter_fixture_was_claimed", {
        expected: "the second fixture",
        found: "not claimed",
      });
    const failureNow = new Date();
    const plan = planOutboxFailure({
      attemptCount: claimedDeadLetter.attemptCount,
      eventId: claimedDeadLetter.id,
      failure: { errorCode: "outbox_event_unregistered", permanent: true },
      firstEligibleAt: claimedDeadLetter.firstEligibleAt,
      now: failureNow,
    });
    if (plan.decision !== "dead_letter")
      fail("permanent_failure_plans_dead_letter", {
        expected: "dead_letter",
        found: plan.decision,
      });
    const failure = await worker.recordFailure({
      claimToken,
      errorCode: "outbox_event_unregistered",
      id: deadLettered.id,
      now: failureNow,
      plan,
    });
    if (failure !== "finalized")
      fail("dead_letter_finalizes", {
        expected: "finalized",
        found: failure,
      });
    const raisedTasks = await countOpenTasks(
      owner,
      `outbox_event:${deadLettered.id}`,
      "provider_failure",
    );
    if (raisedTasks !== "1")
      fail("dead_letter_raised_one_open_task", {
        expected: "1 open task",
        found: `${raisedTasks} open tasks`,
      });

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
    const repeatedTasks = await countOpenTasks(
      owner,
      `outbox_event:${deadLettered.id}`,
      "provider_failure",
    );
    if (repeatedFailure !== "claim_lost" || repeatedTasks !== "1")
      fail("repeated_raise_reuses_the_open_task", {
        expected: "claim_lost and 1 open task",
        found: `${repeatedFailure} and ${repeatedTasks} open tasks`,
      });

    await worker.raise({
      dedupeKey: providerEffectDedupeKey,
      reasonCode: "provider_effect_ambiguous",
      subjectId: randomUUID(),
      subjectType: "provider_effect",
      type: "provider_failure",
    });
    const effectTasks = await countOpenTasks(
      owner,
      providerEffectDedupeKey,
      "provider_failure",
    );
    if (effectTasks !== "1")
      fail("provider_effect_raised_one_open_task", {
        expected: "1 open task",
        found: `${effectTasks} open tasks`,
      });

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
      fail("final_outbox_row_states", {
        expected: "2 rows, succeeded and dead_lettered, both unleased",
        found: `${state.length} rows, ${publishedState?.status ?? "missing"} and ${deadLetteredState?.status ?? "missing"}`,
      });
    }

    await verifyPublicationDatabaseAccess(
      resolveLocalDatabaseConnectionUrl(),
      localWebDatabaseUrl,
    );
    await verifySequenceReleaseConcurrency(
      resolveLocalDatabaseConnectionUrl(),
      localWebDatabaseUrl,
      localWorkerDatabaseUrl,
    );
    await verifyHeyReachExportDatabaseAccess(
      resolveLocalDatabaseConnectionUrl(),
      localWebDatabaseUrl,
    );
    await verifyEnrichmentDatabaseAccess(
      resolveLocalDatabaseConnectionUrl(),
      localWebDatabaseUrl,
      localWorkerDatabaseUrl,
    );
    await verifyEnrichmentConnectionDatabaseAccess(
      resolveLocalDatabaseConnectionUrl(),
      localWebDatabaseUrl,
      localWorkerDatabaseUrl,
    );
    await verifyProviderEffects(owner, worker, createProviderEffectSubjectId);
    await verifySendingSync(owner, worker, sendingSyncFixture);
    await verifyClientMailboxSettlement(owner, worker, sendingSyncFixture);
    await verifyProvisioning(owner, worker, provisioningFixture);
    await requireWebLoginRefused(web);
    await requireReadyTopology(prepared.session.runtime);
  } catch (caught) {
    // An error that reached fail() already named its check above; one that did
    // not would otherwise leave the lane reporting that something failed
    // without saying what or where.
    console.error(
      formatWorkerFoundationRefusal("stage_failed", {
        expected: "every stage to complete",
        found: describeCaughtDiagnostic(caught),
      }),
    );
    failed = true;
  } finally {
    if (worker !== undefined) {
      await worker.close().catch((caught: unknown) => {
        reportCleanupRefusal("cleanup_worker_connection", caught);
        failed = true;
      });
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
      } catch (caught) {
        reportCleanupRefusal("cleanup_publication_fixtures", caught);
        failed = true;
      }
    }
    if (ownerConnected && provisioningOwned) {
      try {
        await removeSendingSyncRows(owner, provisioningFixture);
        await requireSendingSyncRowsAbsent(owner, provisioningFixture);
      } catch (caught) {
        reportCleanupRefusal("cleanup_provisioning_rows", caught);
        failed = true;
      }
    }
    if (ownerConnected && sendingSyncOwned) {
      try {
        await removeSendingSyncRows(owner, sendingSyncFixture);
        await requireSendingSyncRowsAbsent(owner, sendingSyncFixture);
        await removeGlobalConnection(owner);
        if ((await readGlobalConnection(owner)) !== null)
          fail("probe_connection_row_removed", {
            expected: "no row",
            found: "1 row",
          });
      } catch (caught) {
        reportCleanupRefusal("cleanup_probe_connection", caught);
        failed = true;
      }
    }
    await Promise.all([
      ownerConnected
        ? owner.end().catch((caught: unknown) => {
            reportCleanupRefusal("cleanup_owner_connection", caught);
            failed = true;
          })
        : undefined,
      webConnected
        ? web.end().catch((caught: unknown) => {
            reportCleanupRefusal("cleanup_web_connection", caught);
            failed = true;
          })
        : undefined,
    ]);
    if (!prepared.session.dispose()) {
      // The disposer reports by return value, so there is no error to describe.
      // Say that outright: a marker shaped like the others would send the next
      // reader hunting an exception that never existed.
      console.error(
        formatWorkerFoundationRefusal("cleanup_session_dispose", {
          expected: "the session to dispose",
          found: "disposer returned false without throwing",
        }),
      );
      failed = true;
    }
  }

  if (failed)
    fail("lane_completed_and_cleaned_up", {
      expected: "every stage and cleanup succeeded",
      found: "a stage or cleanup failed",
    });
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
  } catch (caught) {
    console.error(
      formatWorkerFoundationRefusal("unhandled_lane_error", {
        expected: "the lane to report its own refusal",
        found: describeCaughtDiagnostic(caught),
      }),
    );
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
