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

import { createLinkedInConcurrencyFixtureSql } from "./verify-linkedin-inbox-concurrency.js";

const failureMessage =
  "Local LinkedIn delivery ledger concurrency verification failed.";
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
/** Evidence doors refuse a future observedAt against the database clock, which
 * can trail the host clock by about a millisecond. Read the database's own
 * clock, truncated to milliseconds, so fixture evidence is never "future". */
async function databaseNow(observer: Client): Promise<string> {
  const result = await observer.query<{ ms: string }>(
    "select floor(extract(epoch from pg_catalog.clock_timestamp())*1000)::bigint::text as ms",
  );
  return new Date(Number(result.rows[0]?.ms)).toISOString();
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
async function invoke(
  target: Client,
  query: string,
  values: readonly unknown[],
): Promise<Record<string, unknown>> {
  const result = await target.query<{ value: unknown }>(query, [...values]);
  return record(result.rows[0]?.value);
}
async function execute(connectionString: string): Promise<void> {
  const prefix = randomUUID().slice(0, 8),
    workspace = String(Number.parseInt(prefix, 16) + 1000000000);
  const id = (n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const owner = client(connectionString, "linkedin-ledger-owner"),
    observer = client(connectionString, "linkedin-ledger-observer"),
    left = client(localWorkerDatabaseUrl, "linkedin-ledger-left"),
    right = client(localWorkerDatabaseUrl, "linkedin-ledger-right");
  const clients = [owner, observer, left, right];
  const roleBarrier = () =>
    owner.query(
      "select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||$1::uuid::text,0))",
      [id(31)],
    );
  try {
    await Promise.all(clients.map((c) => c.connect()));
    currentCheck = "fixture";
    await owner.query(createLinkedInConcurrencyFixtureSql(prefix, workspace));
    const first = await invoke(
      left,
      "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
      [id(111), randomUUID()],
    );
    assert.equal(first.outcome, "admitted");
    const enrollmentA = text(first.enrollmentId);
    const stage = await invoke(
      left,
      "select private.request_linkedin_stage_for_enrollment($1::uuid,'invite',$2::uuid) as value",
      [enrollmentA, randomUUID()],
    );
    assert.equal(stage.outcome, "accepted");
    const stageId = text(stage.stageId);
    const second = await invoke(
      left,
      "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
      [id(112), randomUUID()],
    );
    assert.equal(second.outcome, "admitted");
    const enrollmentB = text(second.enrollmentId);
    currentCheck = "duplicate-participation";
    const ensureB = (target: Client) =>
      invoke(
        target,
        "select private.ensure_linkedin_stage_participation($1::uuid,$2::uuid,$3::uuid) as value",
        [enrollmentB, stageId, randomUUID()],
      );
    const participants = await race(
      owner,
      observer,
      left,
      right,
      roleBarrier,
      () => ensureB(left),
      () => ensureB(right),
    );
    assert.deepEqual(participants.map((v) => v.outcome).sort(), [
      "created",
      "replayed",
    ]);
    const participationB = text(
      record(participants[0]?.participation).participationId,
    );
    assert.equal(
      record(participants[1]?.participation).participationId,
      participationB,
    );
    const retainedA = await invoke(
      left,
      "select private.ensure_linkedin_stage_participation($1::uuid,$2::uuid,$3::uuid) as value",
      [enrollmentA, stageId, randomUUID()],
    );
    assert.equal(retainedA.outcome, "replayed");
    const participationA = text(
      record(retainedA.participation).participationId,
    );
    await owner.query("begin;set local role provena_migrator");
    await owner.query(
      "update app.linkedin_campaign_stages set provider_list_id='100',provider_campaign_id='200' where id=$1",
      [stageId],
    );
    await owner.query("commit");
    console.log(
      "LinkedIn delivery ledger concurrency: check=duplicate-participation passed.",
    );
    const ensureSubject = (
      target: Client,
      operation: "import" | "start",
      scope: readonly string[],
    ) =>
      invoke(
        target,
        "select private.ensure_linkedin_delivery_effect_subject($1::text,$2::uuid,$3::uuid[],$4::uuid) as value",
        [operation, stageId, [...scope], randomUUID()],
      );
    currentCheck = "duplicate-subject";
    const imports = await race(
      owner,
      observer,
      left,
      right,
      roleBarrier,
      () => ensureSubject(left, "import", [participationA]),
      () => ensureSubject(right, "import", [participationA]),
    );
    assert.deepEqual(imports.map((v) => v.outcome).sort(), [
      "created",
      "replayed",
    ]);
    const subjectA = text(record(imports[0]?.subject).subjectId);
    assert.equal(record(imports[1]?.subject).subjectId, subjectA);
    console.log(
      "LinkedIn delivery ledger concurrency: check=duplicate-subject passed.",
    );
    // Only an import that may have reached the provider is Start scope.
    const dispatchRisk = async (target: Client, subjectId: string) =>
      invoke(
        target,
        "select private.record_linkedin_delivery_effect_evidence($1::uuid,0,$2::jsonb) as value",
        [
          subjectId,
          JSON.stringify({
            kind: "dispatch_risk",
            observedAt: await databaseNow(observer),
          }),
        ],
      );
    assert.equal((await dispatchRisk(left, subjectA)).outcome, "recorded");
    const importB = await ensureSubject(left, "import", [participationB]);
    assert.equal(importB.outcome, "created");
    const subjectB = text(record(importB.subject).subjectId);
    currentCheck = "start-scope-growth";
    const growth = await race(
      owner,
      observer,
      left,
      right,
      roleBarrier,
      () => ensureSubject(left, "start", [participationA]),
      () => dispatchRisk(right, subjectB),
    );
    assert.ok(
      growth[0]?.outcome === "created" || growth[0]?.outcome === "conflict",
    );
    assert.equal(growth[1]?.outcome, "recorded");
    // A Start scope registered before B may have reached the provider was
    // never dispatched, so the complete scope supersedes it.
    const complete = await ensureSubject(left, "start", [
      participationA,
      participationB,
    ]);
    assert.equal(complete.outcome, "created");
    const starts = await owner.query<{ count: number; dispatched: number }>(
      "select count(*)::integer as count,count(*) filter (where possible_dispatch_at is not null)::integer as dispatched from app.linkedin_delivery_effect_subjects where stage_id=$1 and operation='start'",
      [stageId],
    );
    assert.deepEqual(starts.rows[0], {
      count: growth[0]?.outcome === "created" ? 2 : 1,
      dispatched: 0,
    });
    console.log(
      "LinkedIn delivery ledger concurrency: check=start-scope-growth passed.",
    );
    const evidence = {
      kind: "membership",
      observedAt: await databaseNow(observer),
      participationId: participationA,
      providerCampaignId: "200",
      providerAccountId: "501",
      profileUrl: `https://www.linkedin.com/in/${prefix}-candidate-101/`,
      campaignLeadId: "300",
      memberId: "ACoSyntheticMemberA",
    };
    currentCheck = "start-membership-evidence";
    const memberRace = await race(
      owner,
      observer,
      left,
      right,
      roleBarrier,
      () =>
        invoke(
          left,
          "select private.record_linkedin_delivery_effect_evidence($1::uuid,1,$2::jsonb) as value",
          [subjectA, JSON.stringify(evidence)],
        ),
      () => ensureSubject(right, "start", [participationA, participationB]),
    );
    assert.equal(memberRace[0]?.outcome, "recorded");
    assert.equal(memberRace[1]?.outcome, "replayed");
    const observed = await owner.query<{
      campaign_lead_id: string;
      member_id: string;
    }>(
      "select campaign_lead_id,member_id from app.linkedin_stage_participations where id=$1",
      [participationA],
    );
    assert.deepEqual(observed.rows[0], {
      campaign_lead_id: "300",
      member_id: "ACoSyntheticMemberA",
    });
    console.log(
      "LinkedIn delivery ledger concurrency: check=start-membership-evidence passed.",
    );
    currentCheck = "stop-late-evidence";
    await owner.query("begin;set local role provena_migrator");
    await roleBarrier();
    await owner.query(
      "update app.sequence_enrollments set status='stopped',completed_at=clock_timestamp(),stop_reason='manual' where id=$1",
      [enrollmentB],
    );
    await owner.query(
      "update app.linkedin_enrollment_actions set state='stopped' where sequence_enrollment_id=$1",
      [enrollmentB],
    );
    const absent = await owner.query<{ proof: boolean }>(
      "select private.enrollment_has_no_dispatch_proof($1::uuid) as proof",
      [enrollmentB],
    );
    assert.equal(absent.rows[0]?.proof, false);
    const backend = await pid(right);
    const late = invoke(
      right,
      "select private.record_linkedin_delivery_effect_evidence($1::uuid,1,$2::jsonb) as value",
      [
        subjectB,
        JSON.stringify({
          kind: "unknown",
          observedAt: await databaseNow(observer),
          reasonCode: "mutation_unresolved",
        }),
      ],
    );
    void late.catch(() => undefined);
    try {
      await blocked(observer, backend);
      await owner.query("commit");
      assert.equal((await late).outcome, "recorded");
    } catch (error) {
      await owner.query("rollback");
      await Promise.allSettled([late]);
      throw error;
    }
    assert.equal(
      (
        await invoke(
          left,
          "select private.release_linkedin_pre_contact_reservation($1::uuid) as value",
          [enrollmentB],
        )
      ).outcome,
      "held",
    );
    const inventory = await invoke(
      left,
      "select private.load_linkedin_delivery_control_targets($1::uuid,null) as value",
      [id(31)],
    );
    assert.equal(inventory.outcome, "loaded");
    assert.ok(Array.isArray(inventory.targets));
    assert.equal(inventory.targets.length, 2);
    const target = inventory.targets
      .map(record)
      .find((v) => v.enrollmentId === enrollmentB);
    assert.ok(target);
    assert.equal(target.state, "possible_import");
    assert.equal(target.memberId, null);
    const final = await owner.query<{
      status: string;
      uncertain: boolean;
      reserved: boolean;
      contacts: number;
    }>(
      "select enrollment.status::text as status,subject.unknown_at is not null and subject.possible_dispatch_at is not null as uncertain,exists(select 1 from app.outreach_person_reservations reservation where reservation.enrollment_id=enrollment.id and reservation.released_at is null) as reserved,(select count(*)::integer from app.outreach_contact_history history where history.company_id=enrollment.company_id) as contacts from app.sequence_enrollments enrollment cross join app.linkedin_delivery_effect_subjects subject where enrollment.id=$1 and subject.id=$2",
      [enrollmentB, subjectB],
    );
    assert.deepEqual(final.rows[0], {
      status: "stopped",
      uncertain: true,
      reserved: true,
      contacts: 0,
    });
    console.log(
      "LinkedIn delivery ledger concurrency: check=stop-late-evidence passed.",
    );
    await revokeLinkedInLaneMembers(
      connectionString,
      `-${prefix}@example.test`,
    );
  } finally {
    await owner.query("rollback").catch(() => undefined);
    await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  }
}
export async function verifyLocalLinkedInDeliveryLedgerConcurrency(): Promise<void> {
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
export function parseLinkedInDeliveryLedgerConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    new Set(arguments_).size === 2 &&
    arguments_.includes("--database-port=54322") &&
    arguments_.includes("--confirm-disposable-local")
  );
}
export async function runLocalLinkedInDeliveryLedgerConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseLinkedInDeliveryLedgerConcurrencyArguments(arguments_)) {
    console.error(
      "Usage: pnpm test:linkedin-delivery-ledger-concurrency-foundation --database-port=54322 --confirm-disposable-local",
    );
    return 2;
  }
  try {
    await verifyLocalLinkedInDeliveryLedgerConcurrency();
    console.log(
      "Local LinkedIn delivery ledger concurrency verification passed.",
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
  void runLocalLinkedInDeliveryLedgerConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
