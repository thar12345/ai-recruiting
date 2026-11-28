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
  "Local LinkedIn remote control concurrency verification failed.";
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
async function blocked(observer: Client, backend: number) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const result = await observer.query<{ blocked: boolean }>(
      "select cardinality(pg_catalog.pg_blocking_pids($1::integer))>0 as blocked",
      [backend],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("Expected database barrier was not observed.");
}
/** Runs `first` inside an open owner transaction, proves `second` waits on it,
 * then commits and returns both results. */
/** The first operation runs inside an open transaction on `holder`, whose
 * login has the door's real runtime role; the contender must then wait on it.
 * Runtime doors are never called as the migrator, which has no EXECUTE. */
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
async function invoke(
  target: Client,
  query: string,
  values: readonly unknown[],
): Promise<Record<string, unknown>> {
  const result = await target.query<{ value: unknown }>(query, [...values]);
  return record(result.rows[0]?.value);
}

const claimSql =
  "select private.claim_linkedin_control_executions(10,$1::uuid,300) as value";
const markSql =
  "select private.mark_linkedin_control_dispatching($1::uuid,$2::uuid,$3::bigint) as value";
const recordSql =
  "select private.record_linkedin_control_result($1::uuid,$2::uuid,$3::bigint,$4::jsonb) as value";

async function execute(connectionString: string): Promise<void> {
  const prefix = randomUUID().slice(0, 8);
  const id = (n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const owner = client(connectionString, "linkedin-remote-control-owner"),
    observer = client(connectionString, "linkedin-remote-control-observer"),
    worker = client(localWorkerDatabaseUrl, "linkedin-remote-control-worker"),
    rival = client(localWorkerDatabaseUrl, "linkedin-remote-control-rival"),
    member = client(localWebDatabaseUrl, "linkedin-remote-control-member");
  const clients = [owner, observer, worker, rival, member];
  const ours = async (executionIds: readonly unknown[]) =>
    (
      await owner.query<{ id: string }>(
        "select id::text from app.linkedin_control_executions where company_id=$1 and id=any($2::uuid[])",
        [id(21), executionIds],
      )
    ).rows.map((row) => row.id);
  const execution = async (where: string, values: readonly unknown[]) => {
    const result = await owner.query<{ value: unknown }>(
      `select pg_catalog.to_jsonb(e) as value from app.linkedin_control_executions e where e.company_id=$1 and ${where}`,
      [id(21), ...values],
    );
    assert.equal(result.rows.length, 1);
    return record(result.rows[0]?.value);
  };
  try {
    await Promise.all(clients.map((c) => c.connect()));
    currentCheck = "fixture";
    await owner.query(
      createLinkedInConcurrencyFixtureSql(
        prefix,
        String(Number.parseInt(prefix, 16) + 1000000000),
      ),
    );
    const enrollments: string[] = [];
    for (const membership of [111, 112]) {
      const admitted = await invoke(
        worker,
        "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
        [id(membership), randomUUID()],
      );
      assert.equal(admitted.outcome, "admitted");
      enrollments.push(text(admitted.enrollmentId));
    }
    const [first, second] = enrollments;
    if (first === undefined || second === undefined)
      throw new Error(failureMessage);
    const requested = await invoke(
      worker,
      "select private.request_linkedin_stage_for_enrollment($1::uuid,'invite',$2::uuid) as value",
      [first, randomUUID()],
    );
    assert.equal(requested.outcome, "accepted");
    const stage = text(requested.stageId);
    const participations: string[] = [];
    for (const enrollment of enrollments) {
      const bound = await invoke(
        worker,
        "select private.ensure_linkedin_stage_participation($1::uuid,$2::uuid,$3::uuid) as value",
        [enrollment, stage, randomUUID()],
      );
      participations.push(text(record(bound.participation).participationId));
    }
    const [firstParticipation, secondParticipation] = participations;
    await owner.query("begin;set local role provena_migrator");
    await owner.query(
      "update app.linkedin_campaign_stages set provider_list_id='100',provider_campaign_id='200' where id=$1",
      [stage],
    );
    await owner.query("commit");
    // The second recipient is possibly imported, so its later Stop is remote work.
    assert.equal(
      (
        await invoke(
          worker,
          "select private.ensure_linkedin_delivery_effect_subject('import',$1::uuid,array[$2::uuid],$3::uuid) as value",
          [stage, secondParticipation, randomUUID()],
        )
      ).outcome,
      "created",
    );
    const pauseCommand = {
      companyId: id(21),
      roleId: id(31),
      expectedGeneration: 1,
      idempotencyKey: randomUUID(),
      correlationId: randomUUID(),
    };

    currentCheck = "positive-registration-before-pause";
    const [subject, paused] = await serializedAfter(
      rival,
      observer,
      member,
      () =>
        invoke(
          rival,
          "select private.ensure_linkedin_delivery_effect_subject('import',$1::uuid,array[$2::uuid],$3::uuid) as value",
          [stage, firstParticipation, randomUUID()],
        ),
      () =>
        invoke(
          member,
          "select private.pause_linkedin_role($1::uuid,$2::uuid,$3::jsonb) as value",
          [id(11), id(1), JSON.stringify(pauseCommand)],
        ),
    );
    assert.equal(subject.outcome, "created");
    assert.equal(paused.outcome, "paused");
    assert.equal(paused.generation, 2);
    const subjectId = text(record(subject.subject).subjectId);
    // linkedin_positive_effect_is_current has no runtime grant (pgTAP 323 tests
    // it directly); here assert its inputs: the subject registered before the
    // pause keeps generation 1 while the activation moved to disabled gen 2.
    const stamped = await owner.query<{
      generation: string;
      activationGeneration: string;
      enabled: boolean;
    }>(
      'select subject.activation_generation::text as generation,activation.generation::text as "activationGeneration",activation.enabled from app.linkedin_delivery_effect_subjects subject join app.linkedin_campaign_stages stage on stage.id=subject.stage_id join app.linkedin_role_activations activation on activation.role_id=stage.role_id where subject.id=$1',
      [subjectId],
    );
    assert.deepEqual(stamped.rows[0], {
      generation: "1",
      activationGeneration: "2",
      enabled: false,
    });
    console.log(`LinkedIn remote control: check=${currentCheck} passed.`);

    currentCheck = "double-claim";
    const firstToken = randomUUID();
    const [winner, loser] = await serializedAfter(
      rival,
      observer,
      worker,
      () => invoke(rival, claimSql, [firstToken]),
      () => invoke(worker, claimSql, [randomUUID()]),
    );
    const won = claims(winner).filter(
      (item) => item.operation === "pause_campaign" && item.stageId === stage,
    );
    assert.equal(won.length, 1);
    const pauseClaim = won[0];
    if (pauseClaim === undefined) throw new Error(failureMessage);
    assert.deepEqual(
      await ours(claims(loser).map((item) => item.executionId)),
      [],
    );
    const pauseId = text(pauseClaim.executionId);
    console.log(`LinkedIn remote control: check=${currentCheck} passed.`);

    currentCheck = "dispatch-before-resume";
    const view = await invoke(
      member,
      "select private.load_linkedin_control_executions($1::uuid,$2::uuid,$3::uuid,$4::uuid) as value",
      [id(11), id(1), id(21), id(31)],
    );
    assert.equal(view.outcome, "loaded");
    const resume = (fingerprint: unknown, key = randomUUID()) =>
      invoke(
        member,
        "select private.resume_linkedin_role($1::uuid,$2::uuid,$3::jsonb) as value",
        [
          id(11),
          id(1),
          JSON.stringify({
            companyId: id(21),
            roleId: id(31),
            expectedGeneration: 2,
            reviewFingerprint: fingerprint,
            idempotencyKey: key,
            correlationId: randomUUID(),
          }),
        ],
      );
    const [marked, refused] = await serializedAfter(
      rival,
      observer,
      member,
      () =>
        invoke(rival, markSql, [
          pauseId,
          firstToken,
          pauseClaim.claimGeneration,
        ]),
      () => resume(view.reviewFingerprint),
    );
    assert.deepEqual(marked, { outcome: "recorded", state: "dispatching" });
    assert.equal(refused.outcome, "controls_in_flight");
    const pauseFence = [pauseId, firstToken, pauseClaim.claimGeneration];
    assert.equal(
      (
        await invoke(worker, recordSql, [
          ...pauseFence,
          JSON.stringify({ kind: "acknowledged" }),
        ])
      ).state,
      "acknowledged",
    );
    assert.equal(
      (
        await invoke(worker, recordSql, [
          ...pauseFence,
          JSON.stringify({
            kind: "readback",
            campaignStatus: "PAUSED",
            leadStatus: null,
            providerMemberId: null,
          }),
        ])
      ).state,
      "observed_paused",
    );
    console.log(`LinkedIn remote control: check=${currentCheck} passed.`);

    currentCheck = "stop-versus-materialization";
    const stop = (enrollment: string, target: Client) =>
      invoke(
        target,
        "select private.stop_linkedin_enrollment($1::uuid,$2::uuid,$3::jsonb) as value",
        [
          id(11),
          id(1),
          JSON.stringify({
            companyId: id(21),
            roleId: id(31),
            enrollmentId: enrollment,
            expectedStatus: "pending",
            idempotencyKey: randomUUID(),
            correlationId: randomUUID(),
          }),
        ],
      );
    assert.equal((await stop(second, member)).outcome, "stopping");
    const stopToken = randomUUID();
    const [materialized, stopped] = await serializedAfter(
      rival,
      observer,
      member,
      () => invoke(rival, claimSql, [stopToken]),
      () => stop(first, member),
    );
    assert.equal(stopped.outcome, "stopping");
    const stopClaim = claims(materialized).find(
      (item) => item.participationId === secondParticipation,
    );
    if (stopClaim === undefined) throw new Error(failureMessage);
    const laterClaim = claims(await invoke(worker, claimSql, [randomUUID()]));
    assert.ok(
      laterClaim.some((item) => item.participationId === firstParticipation),
    );
    const perParticipation = await owner.query<{ count: number }>(
      "select count(*)::integer as count from app.linkedin_control_executions where company_id=$1 and operation='stop_lead' group by participation_id order by participation_id",
      [id(21)],
    );
    assert.deepEqual(
      perParticipation.rows.map((row) => row.count),
      [1, 1],
    );
    const unlinked = await owner.query<{ count: number }>(
      "select count(*)::integer as count from app.linkedin_control_intents intent where intent.company_id=$1 and intent.kind in ('pause','stop') and not exists(select 1 from app.linkedin_control_execution_intents link where link.intent_id=intent.id)",
      [id(21)],
    );
    assert.equal(unlinked.rows[0]?.count, 0);
    console.log(`LinkedIn remote control: check=${currentCheck} passed.`);

    currentCheck = "expired-lease-reclaim";
    const stopId = text(stopClaim.executionId);
    const staleFence = [stopId, stopToken, stopClaim.claimGeneration];
    assert.equal(
      (await invoke(worker, markSql, staleFence)).state,
      "dispatching",
    );
    const beforeExpiry = await execution("e.id=$2", [stopId]);
    await owner.query("begin;set local role provena_migrator");
    await owner.query(
      "update app.linkedin_control_executions set lease_expires_at=pg_catalog.transaction_timestamp()-interval '1 second',revision=revision+1 where id=$1",
      [stopId],
    );
    await owner.query("commit");
    // A held re-claim is skipped, not waited on, by a concurrent claimer.
    await worker.query("begin");
    const reclaimToken = randomUUID();
    try {
      const reclaimed = claims(
        await invoke(worker, claimSql, [reclaimToken]),
      ).find((item) => item.executionId === stopId);
      if (reclaimed === undefined) throw new Error(failureMessage);
      assert.equal(
        reclaimed.claimGeneration,
        Number(stopClaim.claimGeneration) + 1,
      );
      const skipped = claims(await invoke(rival, claimSql, [randomUUID()]));
      assert.ok(skipped.every((item) => item.executionId !== stopId));
      await worker.query("commit");
    } catch (error) {
      await worker.query("rollback");
      throw error;
    }
    assert.equal(
      (
        await invoke(rival, recordSql, [
          ...staleFence,
          JSON.stringify({ kind: "acknowledged" }),
        ])
      ).outcome,
      "stale",
    );
    const afterExpiry = await execution("e.id=$2", [stopId]);
    assert.equal(afterExpiry.state, "claimed");
    assert.equal(
      afterExpiry.possible_dispatch_at,
      beforeExpiry.possible_dispatch_at,
    );
    const possiblySent = await owner.query<{ count: number }>(
      "select count(*)::integer as count from app.linkedin_control_observations where execution_id=$1 and claim_generation=$2 and kind='unknown' and reason_code='mutation_unresolved'",
      [stopId, stopClaim.claimGeneration],
    );
    assert.equal(possiblySent.rows[0]?.count, 1);
    console.log(`LinkedIn remote control: check=${currentCheck} passed.`);

    currentCheck = "resume-before-positive-registration";
    // Both imports may have reached HeyReach, so both are Start scope and the
    // registration below is refused by the control fences, not by scope.
    const imports = await owner.query<{ id: string }>(
      "select subject.id from app.linkedin_delivery_effect_subjects subject join app.linkedin_delivery_effect_members member on member.subject_id=subject.id where subject.operation='import' and member.participation_id=any($1::uuid[]) order by subject.id",
      [[firstParticipation, secondParticipation]],
    );
    assert.equal(imports.rows.length, 2);
    for (const row of imports.rows) {
      const clock = await observer.query<{ now: string }>(
        "select pg_catalog.to_jsonb(pg_catalog.clock_timestamp())#>>'{}' as now",
      );
      assert.equal(
        (
          await invoke(
            worker,
            "select private.record_linkedin_delivery_effect_evidence($1::uuid,0,$2::jsonb) as value",
            [
              row.id,
              JSON.stringify({
                kind: "dispatch_risk",
                observedAt: clock.rows[0]?.now,
              }),
            ],
          )
        ).outcome,
        "recorded",
      );
    }
    const reviewed = await invoke(
      member,
      "select private.load_linkedin_control_executions($1::uuid,$2::uuid,$3::uuid,$4::uuid) as value",
      [id(11), id(1), id(21), id(31)],
    );
    const resumeKey = randomUUID();
    const [resumed, registration] = await serializedAfter(
      member,
      observer,
      worker,
      () =>
        invoke(
          member,
          "select private.resume_linkedin_role($1::uuid,$2::uuid,$3::jsonb) as value",
          [
            id(11),
            id(1),
            JSON.stringify({
              companyId: id(21),
              roleId: id(31),
              expectedGeneration: 2,
              reviewFingerprint: reviewed.reviewFingerprint,
              idempotencyKey: resumeKey,
              correlationId: randomUUID(),
            }),
          ],
        ),
      () =>
        invoke(
          worker,
          "select private.ensure_linkedin_delivery_effect_subject('start',$1::uuid,array[$2::uuid,$3::uuid],$4::uuid) as value",
          [stage, firstParticipation, secondParticipation, randomUUID()],
        ),
    );
    assert.deepEqual(resumed, { outcome: "resumed", generation: 3 });
    assert.equal(registration.outcome, "not_ready");
    const closed = await execution("e.id=$2", [pauseId]);
    assert.equal(closed.state, "observed_paused");
    assert.notEqual(closed.closed_by_resume_id, null);
    const stops = await owner.query<{ count: number }>(
      "select count(*)::integer as count from app.linkedin_control_executions where company_id=$1 and operation='stop_lead' and closed_by_resume_id is null",
      [id(21)],
    );
    assert.equal(stops.rows[0]?.count, 2);
    console.log(`LinkedIn remote control: check=${currentCheck} passed.`);
    await revokeLinkedInLaneMembers(
      connectionString,
      `-${prefix}@example.test`,
    );
  } finally {
    await owner.query("rollback").catch(() => undefined);
    await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  }
}

export async function verifyLocalLinkedInRemoteControlConcurrency(): Promise<void> {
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

export function parseLinkedInRemoteControlConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    new Set(arguments_).size === 2 &&
    arguments_.includes("--database-port=54322") &&
    arguments_.includes("--confirm-disposable-local")
  );
}

export async function runLocalLinkedInRemoteControlConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseLinkedInRemoteControlConcurrencyArguments(arguments_)) {
    console.error(
      "Usage: pnpm test:linkedin-remote-control-concurrency-foundation --database-port=54322 --confirm-disposable-local",
    );
    return 2;
  }
  try {
    await verifyLocalLinkedInRemoteControlConcurrency();
    console.log(
      "Local LinkedIn remote control concurrency verification passed.",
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
  void runLocalLinkedInRemoteControlConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
