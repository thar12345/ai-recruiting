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
  "Local LinkedIn control concurrency verification failed.";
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
async function serializedAfter<T>(
  owner: Client,
  observer: Client,
  contender: Client,
  first: () => Promise<T>,
  second: () => Promise<Record<string, unknown>>,
): Promise<readonly [T, Record<string, unknown>]> {
  await owner.query("begin;set local role provena_migrator");
  let pending: Promise<Record<string, unknown>> | undefined;
  try {
    const result = await first();
    const backend = await pid(contender);
    pending = second();
    void pending.catch(() => undefined);
    await blocked(observer, backend);
    await owner.query("commit");
    return [result, await pending];
  } catch (error) {
    await owner.query("rollback");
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
async function execute(connectionString: string): Promise<void> {
  for (const controlFirst of [true, false]) {
    const prefix = randomUUID().slice(0, 8);
    const id = (n: number) =>
      `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const owner = client(connectionString, "linkedin-control-owner"),
      observer = client(connectionString, "linkedin-control-observer"),
      worker = client(localWorkerDatabaseUrl, "linkedin-control-worker"),
      member = client(localWebDatabaseUrl, "linkedin-control-member");
    const clients = [owner, observer, worker, member];
    try {
      await Promise.all(clients.map((c) => c.connect()));
      currentCheck = "fixture";
      await owner.query(
        createLinkedInConcurrencyFixtureSql(
          prefix,
          String(Number.parseInt(prefix, 16) + 1000000000),
        ),
      );
      const admitted = await invoke(
        worker,
        "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
        [id(111), randomUUID()],
      );
      assert.equal(admitted.outcome, "admitted");
      const enrollment = text(admitted.enrollmentId);
      const requested = await invoke(
        worker,
        "select private.request_linkedin_stage_for_enrollment($1::uuid,'invite',$2::uuid) as value",
        [enrollment, randomUUID()],
      );
      assert.equal(requested.outcome, "accepted");
      const stage = text(requested.stageId);
      const participation = await invoke(
        worker,
        "select private.ensure_linkedin_stage_participation($1::uuid,$2::uuid,$3::uuid) as value",
        [enrollment, stage, randomUUID()],
      );
      const participant = text(
        record(participation.participation).participationId,
      );
      const claim = await invoke(
        worker,
        "select private.claim_linkedin_stage_preparation($1::uuid) as value",
        [stage],
      );
      assert.equal(claim.outcome, "claimed");
      await owner.query("begin;set local role provena_migrator");
      await owner.query(
        "update app.linkedin_campaign_stages set provider_list_id='100',provider_campaign_id='200' where id=$1",
        [stage],
      );
      await owner.query(
        "update app.sequence_enrollments set status='failed',completed_at=now() where id=$1",
        [enrollment],
      );
      await owner.query("commit");
      const register = (target: Client) =>
        invoke(
          target,
          "select private.ensure_linkedin_delivery_effect_subject('import',$1::uuid,array[$2::uuid],$3::uuid) as value",
          [stage, participant, randomUUID()],
        );
      const stop = (target: Client) =>
        invoke(
          target,
          "select pg_catalog.jsonb_build_object('created',private.append_linkedin_enrollment_control($1::uuid,'reply',$2,$3::uuid)) as value",
          [enrollment, `synthetic:${prefix}`, randomUUID()],
        );
      currentCheck = controlFirst
        ? "terminal-control-before-registration"
        : "terminal-registration-before-control";
      if (controlFirst) {
        const [, result] = await serializedAfter(
          owner,
          observer,
          worker,
          () => stop(owner),
          () => register(worker),
        );
        assert.equal(result.outcome, "not_ready");
      } else {
        const [registered] = await serializedAfter(
          owner,
          observer,
          member,
          () => register(owner),
          () =>
            invoke(
              member,
              "select private.stop_linkedin_enrollment($1::uuid,$2::uuid,$3::jsonb) as value",
              [
                id(11),
                id(1),
                JSON.stringify({
                  companyId: id(21),
                  roleId: id(31),
                  enrollmentId: enrollment,
                  expectedStatus: "failed",
                  idempotencyKey: randomUUID(),
                  correlationId: randomUUID(),
                }),
              ],
            ),
        );
        assert.equal(registered.outcome, "created");
      }
      const debts = await owner.query<{ kind: string; proof: string | null }>(
        "select kind,target_json->>'proof' as proof from app.linkedin_control_intents where sequence_enrollment_id=$1 order by id",
        [enrollment],
      );
      assert.equal(debts.rows.length, 1);
      assert.equal(debts.rows[0]?.kind, controlFirst ? "local_stop" : "stop");
      assert.equal(
        debts.rows[0]?.proof,
        controlFirst ? "proven_no_dispatch" : null,
      );
      console.log(
        `LinkedIn control concurrency: check=${currentCheck} passed.`,
      );
      // A pending second enrollment exercises command CAS independently of the retained terminal target.
      const second = await invoke(
        worker,
        "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
        [id(112), randomUUID()],
      );
      assert.equal(second.outcome, "admitted");
      const secondEnrollment = text(second.enrollmentId);
      const pauseKey = randomUUID();
      const pauseCommand = {
        companyId: id(21),
        roleId: id(31),
        expectedGeneration: 1,
        idempotencyKey: pauseKey,
        correlationId: randomUUID(),
      };
      const pause = (target: Client, command = pauseCommand) =>
        invoke(
          target,
          "select private.pause_linkedin_role($1::uuid,$2::uuid,$3::jsonb) as value",
          [id(11), id(1), JSON.stringify(command)],
        );
      currentCheck = "pause-versus-stage-installation";
      const install = (target: Client) =>
        invoke(
          target,
          "select private.request_linkedin_stage_for_enrollment($1::uuid,'message',$2::uuid) as value",
          [secondEnrollment, randomUUID()],
        );
      let paused: Record<string, unknown>;
      if (controlFirst) {
        const [result, installed] = await serializedAfter(
          owner,
          observer,
          worker,
          () => pause(owner),
          () => install(worker),
        );
        paused = result;
        assert.equal(installed.outcome, "not_ready");
      } else {
        const [installed, result] = await serializedAfter(
          owner,
          observer,
          member,
          () => install(owner),
          () => pause(member),
        );
        assert.equal(installed.outcome, "accepted");
        paused = result;
        const stagePause = await owner.query<{ count: number }>(
          "select count(*)::integer as count from app.linkedin_control_intents where role_id=$1 and kind='pause' and target_json->>'stageId'=$2",
          [id(31), installed.stageId],
        );
        assert.equal(stagePause.rows[0]?.count, 1);
      }
      assert.equal(paused.outcome, "paused");
      const authority = await invoke(
        worker,
        "select private.authorize_linkedin_stage_effect($1::uuid,$2::uuid,$3::bigint,'list_create') as value",
        [stage, claim.claimToken, claim.generation],
      );
      assert.equal(authority.outcome, "held");
      assert.deepEqual(await pause(member), paused);
      assert.equal(
        (await pause(member, { ...pauseCommand, expectedGeneration: 2 }))
          .outcome,
        "conflict",
      );
      assert.equal(
        (await pause(member, { ...pauseCommand, idempotencyKey: randomUUID() }))
          .outcome,
        "conflict",
      );
      const stopCommand = {
        companyId: id(21),
        roleId: id(31),
        enrollmentId: secondEnrollment,
        expectedStatus: "active",
        idempotencyKey: randomUUID(),
        correlationId: randomUUID(),
      };
      const staleStop = await invoke(
        member,
        "select private.stop_linkedin_enrollment($1::uuid,$2::uuid,$3::jsonb) as value",
        [id(11), id(1), JSON.stringify(stopCommand)],
      );
      assert.equal(staleStop.outcome, "conflict");
      const pending = await owner.query<{ status: string }>(
        "select status::text from app.sequence_enrollments where id=$1",
        [secondEnrollment],
      );
      assert.equal(pending.rows[0]?.status, "pending");
      console.log(
        "LinkedIn control concurrency: check=pause-stage-authority-and-replay-fences passed.",
      );
      if (controlFirst) {
        currentCheck = "inventory-overflow-rollback";
        await owner.query("begin;set local role provena_migrator");
        await owner.query(
          `with variants as (
          select pg_catalog.gen_random_uuid() as new_id,source.*,source.fixed_inputs_json||pg_catalog.jsonb_build_object('{company_name}','Synthetic retained cohort '||n) as inputs
          from app.linkedin_campaign_stages source cross join pg_catalog.generate_series(1,1000)n where source.id=$1
        ) insert into app.linkedin_campaign_stages select (pg_catalog.jsonb_populate_record(null::app.linkedin_campaign_stages,pg_catalog.to_jsonb(variants)-'new_id'-'inputs'||pg_catalog.jsonb_build_object('id',new_id,'fixed_inputs_json',inputs,'rendering_fingerprint',private.linkedin_stage_fixed_input_fingerprint(inputs)))).* from variants`,
          [stage],
        );
        await owner.query(
          `insert into app.linkedin_stage_participations select (pg_catalog.jsonb_populate_record(null::app.linkedin_stage_participations,pg_catalog.to_jsonb(participant)||pg_catalog.jsonb_build_object('id',pg_catalog.gen_random_uuid(),'stage_id',stage.id))).*
          from app.linkedin_stage_participations participant cross join app.linkedin_campaign_stages stage where participant.id=$1 and stage.role_id=$2 and stage.id<>$3`,
          [participant, id(31), stage],
        );
        await owner.query("commit");
        const snapshot = async () =>
          (
            await owner.query<{ value: unknown }>(
              `select pg_catalog.jsonb_build_object('activation',(select pg_catalog.to_jsonb(a) from app.linkedin_role_activations a where role_id=$1),'intents',(select pg_catalog.count(*) from app.linkedin_control_intents where role_id=$1),'receipts',(select pg_catalog.count(*) from app.idempotency_records where scope like '%'||$1::uuid::text),'audit',(select pg_catalog.count(*) from app.audit_events where resource_id=$1)) as value`,
              [id(31)],
            )
          ).rows[0]?.value;
        const before = await snapshot();
        assert.equal(
          (
            await pause(member, {
              ...pauseCommand,
              expectedGeneration: 2,
              idempotencyKey: randomUUID(),
            })
          ).outcome,
          "incomplete",
        );
        assert.deepEqual(await snapshot(), before);
        const inventory = await invoke(
          worker,
          "select private.load_linkedin_delivery_control_targets($1::uuid,null) as value",
          [id(31)],
        );
        assert.equal(inventory.outcome, "incomplete");
        console.log(
          "LinkedIn control concurrency: check=inventory-overflow-rollback passed.",
        );
      }
      await revokeLinkedInLaneMembers(
        connectionString,
        `-${prefix}@example.test`,
      );
    } finally {
      await owner.query("rollback").catch(() => undefined);
      await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
    }
  }
}
export async function verifyLocalLinkedInControlConcurrency(): Promise<void> {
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
export function parseLinkedInControlConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    new Set(arguments_).size === 2 &&
    arguments_.includes("--database-port=54322") &&
    arguments_.includes("--confirm-disposable-local")
  );
}
export async function runLocalLinkedInControlConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseLinkedInControlConcurrencyArguments(arguments_)) {
    console.error(
      "Usage: pnpm test:linkedin-control-concurrency-foundation --database-port=54322 --confirm-disposable-local",
    );
    return 2;
  }
  try {
    await verifyLocalLinkedInControlConcurrency();
    console.log("Local LinkedIn control concurrency verification passed.");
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
  void runLocalLinkedInControlConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
