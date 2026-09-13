import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { describeCaughtDiagnostic } from "./cleanup-diagnostics.js";

const confirmation = "--confirm-disposable-local";
const failurePrefix = "SND-20B admission concurrency verification failed";
const credentialDigest = `sha256:${"b".repeat(64)}`;
const capabilities = [
  "all_step_and_carry_over_counting",
  "counter_reset_time_zone",
  "reopen_unfinished_positions",
  "same_day_counter_preservation",
  "seven_zero_day_restart",
  "stale_control_fencing",
  "unattended_window_expiry",
] as const;

export const admissionConcurrencyStages = [
  "arguments",
  "connect",
  "topology",
  "fixture",
  "admission-first",
  "admission-first-blocking",
  "revocation-first",
  "revocation-first-blocking",
  "verify",
  "cleanup",
] as const;
type Stage = (typeof admissionConcurrencyStages)[number];

interface Fixture {
  readonly memberId: string;
  readonly connectionId: string;
  readonly campaignId: string;
  readonly transitionA: string;
  readonly transitionB: string;
  readonly controlA: string;
  readonly controlB: string;
  readonly claimA: string;
  readonly claimB: string;
  readonly effectClaimA: string;
  readonly effectClaimB: string;
  readonly correlations: readonly string[];
}

function fixtureIds(): Fixture {
  return {
    memberId: randomUUID(),
    connectionId: randomUUID(),
    campaignId: randomUUID(),
    transitionA: randomUUID(),
    transitionB: randomUUID(),
    controlA: randomUUID(),
    controlB: randomUUID(),
    claimA: randomUUID(),
    claimB: randomUUID(),
    effectClaimA: randomUUID(),
    effectClaimB: randomUUID(),
    correlations: Array.from({ length: 8 }, () => randomUUID()),
  };
}

function connectionUrl(port: number, asAdmin = false): string {
  const url = new URL(resolveLocalDatabaseConnectionUrl());
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/postgres") {
    throw new Error();
  }
  url.port = String(port);
  if (asAdmin) url.username = "supabase_admin";
  return url.toString();
}

function client(name: string, port: number, asAdmin = false): Client {
  return new Client({
    application_name: name,
    connectionString: connectionUrl(port, asAdmin),
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
  });
}

async function pid(database: Client): Promise<number> {
  const result = await database.query<{ readonly pid: number }>(
    "select pg_catalog.pg_backend_pid() as pid",
  );
  const value = result.rows[0]?.pid;
  if (!Number.isSafeInteger(value) || value === undefined) throw new Error();
  return value;
}

async function requireBlocked(
  observer: Client,
  blockedPid: number,
  blockerPid: number,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await observer.query<{ readonly blocked: boolean }>(
      "select $2::integer = any(pg_catalog.pg_blocking_pids($1::integer)) as blocked",
      [blockedPid, blockerPid],
    );
    if (result.rows[0]?.blocked === true) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error();
}

async function requireTopology(owner: Client): Promise<void> {
  const result = await owner.query<{
    readonly connection_count: string;
    readonly revision: boolean;
    readonly version: number;
  }>(`select
      pg_catalog.current_setting('server_version_num')::integer as version,
      exists(select 1 from app.schema_revisions where revision='20260913161000')
        and pg_catalog.to_regprocedure(
          'private.admit_sending_release_effect(uuid,uuid,bigint,uuid,bigint,text,uuid)'
        ) is not null as revision,
      (select pg_catalog.count(*)::text from app.provider_connections
       where provider='instantly' and scope_type='global' and scope_key='global')
        as connection_count`);
  const row = result.rows[0];
  if (
    row?.version === undefined ||
    row.version < 170_000 ||
    !row.revision ||
    row.connection_count !== "0"
  ) {
    throw new Error();
  }
}

async function createFixture(admin: Client, fixture: Fixture): Promise<void> {
  await admin.query("begin");
  try {
    await admin.query("set local session_replication_role=replica");
    await admin.query("set local role provena_migrator");
    await admin.query(
      `insert into app.members(id,email,display_name)
       values($1::uuid,$2::extensions.citext,'SND-20B Concurrency')`,
      [fixture.memberId, `snd20b-${fixture.memberId}@example.invalid`],
    );
    await admin.query(
      `insert into app.provider_connections(id,provider,scope_type,scope_key,
         display_name,status,config_json,capabilities_json,connected_at,
         last_health_check_at,created_by_member_id)
       values($1::uuid,'instantly','global','global','Synthetic SND-20B',
         'connected','{"workspace_id":"synthetic-workspace"}','{}',
         pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp(),$2::uuid)`,
      [fixture.connectionId, fixture.memberId],
    );
    await admin.query(
      `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
         sending_inbox_id,provider_connection_id,launch_state,desired_state,
         owner_claim_token,owner_claim_generation,owner_lease_expires_at,
         next_control_ordinal)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'queued',
         'active',$7::uuid,1,pg_catalog.clock_timestamp()+interval '10 minutes',3)`,
      [
        fixture.campaignId,
        randomUUID(),
        randomUUID(),
        randomUUID(),
        randomUUID(),
        fixture.connectionId,
        fixture.claimA,
      ],
    );
    await admin.query(
      `insert into app.provider_campaign_transitions(id,provider_campaign_id,
         campaign_id,role_id,company_id,kind,step,state,desired_generation,
         request_hash,inputs_json)
       select $2::uuid,id,campaign_id,role_id,company_id,'launch','activate',
         'running',1,pg_catalog.repeat('1',64),'{}'::jsonb
       from app.provider_campaigns where id=$1::uuid`,
      [fixture.campaignId, fixture.transitionA],
    );
    await admin.query(
      `insert into app.provider_campaign_control_requests(id,provider_campaign_id,
         control_ordinal,subject_kind,subject_id,operation,request_hash,
         desired_generation,claim_token,claim_generation,lease_expires_at,state)
       values($1::uuid,$2::uuid,1,'provider_campaign_transition',$3::uuid,
         'activate',pg_catalog.repeat('2',64),1,$4::uuid,1,
         pg_catalog.clock_timestamp()+interval '10 minutes','claimed')`,
      [
        fixture.controlA,
        fixture.campaignId,
        fixture.transitionA,
        fixture.claimA,
      ],
    );
    await admin.query(
      `insert into app.idempotency_records(scope,idempotency_key,request_hash,status,
         started_at,expires_at,claim_token,claim_generation)
       values('provider_effect:instantly',$1::text,$1::text,'processing',
         pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp()+interval '30 days',
         $2::uuid,1)`,
      [
        `v1|instantly_campaign_activate|${fixture.transitionA}`,
        fixture.effectClaimA,
      ],
    );
    await admin.query("commit");
  } catch (caught) {
    await admin.query("rollback").catch(() => undefined);
    throw caught;
  }
}

async function recordEvidence(
  operator: Client,
  fixture: Fixture,
): Promise<string> {
  const result = await operator.query<{
    readonly result: Record<string, unknown>;
  }>(
    `select private.record_sending_release_capability_evidence(
      $1::uuid,'synthetic-workspace',$2::text,$3::text[],
      pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp()+interval '7 days',
      $4::text,$5::uuid,$6::uuid) as result`,
    [
      fixture.connectionId,
      credentialDigest,
      capabilities,
      `sha256:${"a".repeat(64)}`,
      fixture.memberId,
      fixture.correlations[0],
    ],
  );
  const id = result.rows[0]?.result.evidenceId;
  if (result.rows[0]?.result.outcome !== "recorded" || typeof id !== "string")
    throw new Error();
  return id;
}

async function authorize(
  operator: Client,
  fixture: Fixture,
  evidenceId: string,
  index: 1 | 2,
): Promise<string> {
  const result = await operator.query<{
    readonly result: Record<string, unknown>;
  }>(
    `select private.authorize_sending_release($1::uuid,$2::uuid,
      'Synthetic concurrency authority',pg_catalog.clock_timestamp()-interval '1 second',
      pg_catalog.clock_timestamp()+interval '1 day',$3::uuid,$4::uuid) as result`,
    [
      evidenceId,
      fixture.memberId,
      fixture.correlations[index],
      fixture.correlations[index + 2],
    ],
  );
  const id = result.rows[0]?.result.authorizationId;
  if (result.rows[0]?.result.outcome !== "authorized" || typeof id !== "string")
    throw new Error();
  return id;
}

async function beginAdmission(
  database: Client,
  fixture: Fixture,
  control: "A" | "B",
): Promise<string> {
  await database.query("begin");
  await database.query("set local role provena_worker");
  const result = await database.query<{
    readonly result: Record<string, unknown>;
  }>(
    `select private.admit_sending_release_effect(
      $1::uuid,$2::uuid,$3::bigint,$4::uuid,$5::bigint,$6::text,$7::uuid) as result`,
    control === "A"
      ? [
          fixture.controlA,
          fixture.claimA,
          1,
          fixture.effectClaimA,
          1,
          credentialDigest,
          fixture.correlations[5],
        ]
      : [
          fixture.controlB,
          fixture.claimB,
          2,
          fixture.effectClaimB,
          1,
          credentialDigest,
          fixture.correlations[6],
        ],
  );
  const outcome = result.rows[0]?.result.outcome;
  if (typeof outcome !== "string") throw new Error();
  return outcome;
}

async function beginRevocation(
  database: Client,
  fixture: Fixture,
  authorizationId: string,
  index: 0 | 1,
): Promise<string> {
  await database.query("begin");
  await database.query("set local role provena_release_operator");
  const result = await database.query<{
    readonly result: Record<string, unknown>;
  }>(
    `select private.revoke_sending_release_authorization(
      $1::uuid,$2::uuid,'Synthetic concurrency revocation',$3::uuid,$4::uuid
    ) as result`,
    [
      authorizationId,
      fixture.memberId,
      fixture.correlations[index + 1],
      fixture.correlations[index + 6],
    ],
  );
  const outcome = result.rows[0]?.result.outcome;
  if (typeof outcome !== "string") throw new Error();
  return outcome;
}

async function prepareSecondControl(
  admin: Client,
  fixture: Fixture,
): Promise<void> {
  await admin.query("begin");
  try {
    await admin.query("set local session_replication_role=replica");
    await admin.query("set local role provena_migrator");
    await admin.query(
      `update app.provider_campaigns set owner_claim_token=$2::uuid,
         owner_claim_generation=2,
         owner_lease_expires_at=pg_catalog.clock_timestamp()+interval '10 minutes'
       where id=$1::uuid`,
      [fixture.campaignId, fixture.claimB],
    );
    await admin.query(
      `insert into app.provider_campaign_transitions(id,provider_campaign_id,
         campaign_id,role_id,company_id,kind,step,state,desired_generation,
         request_hash,inputs_json)
       select $2::uuid,id,campaign_id,role_id,company_id,'resume','activate',
         'running',1,pg_catalog.repeat('3',64),'{}'::jsonb
       from app.provider_campaigns where id=$1::uuid`,
      [fixture.campaignId, fixture.transitionB],
    );
    await admin.query(
      `insert into app.provider_campaign_control_requests(id,provider_campaign_id,
         control_ordinal,subject_kind,subject_id,operation,request_hash,
         desired_generation,claim_token,claim_generation,lease_expires_at,state)
       values($1::uuid,$2::uuid,2,'provider_campaign_transition',$3::uuid,
         'activate',pg_catalog.repeat('4',64),1,$4::uuid,2,
         pg_catalog.clock_timestamp()+interval '10 minutes','claimed')`,
      [
        fixture.controlB,
        fixture.campaignId,
        fixture.transitionB,
        fixture.claimB,
      ],
    );
    await admin.query(
      `insert into app.idempotency_records(scope,idempotency_key,request_hash,status,
         started_at,expires_at,claim_token,claim_generation)
       values('provider_effect:instantly',$1::text,$1::text,'processing',
         pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp()+interval '30 days',
         $2::uuid,1)`,
      [
        `v1|instantly_campaign_activate|${fixture.transitionB}`,
        fixture.effectClaimB,
      ],
    );
    await admin.query("commit");
  } catch (caught) {
    await admin.query("rollback").catch(() => undefined);
    throw caught;
  }
}

async function cleanup(admin: Client, fixture: Fixture): Promise<void> {
  await admin.query("rollback").catch(() => undefined);
  await admin.query("begin");
  await admin.query("set local session_replication_role=replica");
  await admin.query("set local role provena_migrator");
  await admin.query(
    "delete from app.audit_events where correlation_id=any($1::uuid[])",
    [fixture.correlations],
  );
  await admin.query(
    "delete from app.sending_release_effect_admissions where provider_connection_id=$1::uuid",
    [fixture.connectionId],
  );
  await admin.query(
    `delete from app.sending_release_authorization_revocations where authorization_id in
      (select id from app.sending_release_authorizations where provider_connection_id=$1::uuid)`,
    [fixture.connectionId],
  );
  await admin.query(
    "delete from app.sending_release_authorizations where provider_connection_id=$1::uuid",
    [fixture.connectionId],
  );
  await admin.query(
    "delete from app.sending_release_capability_evidence where provider_connection_id=$1::uuid",
    [fixture.connectionId],
  );
  await admin.query(
    "delete from app.provider_campaign_control_requests where provider_campaign_id=$1::uuid",
    [fixture.campaignId],
  );
  await admin.query(
    `delete from app.idempotency_records where scope='provider_effect:instantly'
       and idempotency_key=any($1::text[])`,
    [
      [
        `v1|instantly_campaign_activate|${fixture.transitionA}`,
        `v1|instantly_campaign_activate|${fixture.transitionB}`,
      ],
    ],
  );
  await admin.query(
    "delete from app.provider_campaign_transitions where provider_campaign_id=$1::uuid",
    [fixture.campaignId],
  );
  await admin.query("delete from app.provider_campaigns where id=$1::uuid", [
    fixture.campaignId,
  ]);
  await admin.query("delete from app.provider_connections where id=$1::uuid", [
    fixture.connectionId,
  ]);
  await admin.query("delete from app.members where id=$1::uuid", [
    fixture.memberId,
  ]);
  await admin.query("commit");
}

export function parseAdmissionConcurrencyArguments(
  args: readonly string[],
): number | null {
  if (args[0] !== confirmation || args.length > 2) return null;
  if (args.length === 1) return 54322;
  const match = /^--database-port=(\d{4,5})$/u.exec(args[1] ?? "");
  const port = Number(match?.[1]);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null;
}

export function formatAdmissionConcurrencyFailure(
  stage: Stage,
  cause: unknown,
): string {
  const safeStage = admissionConcurrencyStages.includes(stage)
    ? stage
    : "arguments";
  return `${failurePrefix}: stage=${safeStage} cause=${describeCaughtDiagnostic(cause)}.`;
}

export async function verifySendingReleaseEffectAdmissionConcurrency(
  port = 54322,
): Promise<void> {
  const fixture = fixtureIds();
  const admin = client("snd20b-admin", port, true);
  const operator = client("snd20b-operator", port);
  const admissionA = client("snd20b-admission-a", port);
  const admissionB = client("snd20b-admission-b", port);
  const revocationA = client("snd20b-revocation-a", port);
  const revocationB = client("snd20b-revocation-b", port);
  const observer = client("snd20b-observer", port);
  const clients = [
    admin,
    operator,
    admissionA,
    admissionB,
    revocationA,
    revocationB,
    observer,
  ];
  let stage: Stage = "connect";
  let created = false;
  try {
    await Promise.all(clients.map((database) => database.connect()));
    stage = "topology";
    await requireTopology(admin);
    stage = "fixture";
    await createFixture(admin, fixture);
    created = true;
    await operator.query("begin");
    await operator.query("set local role provena_release_operator");
    const evidenceId = await recordEvidence(operator, fixture);
    const authorizationA = await authorize(operator, fixture, evidenceId, 1);
    await operator.query("commit");

    stage = "admission-first";
    const admissionPid = await pid(admissionA);
    const revocationPid = await pid(revocationB);
    if ((await beginAdmission(admissionA, fixture, "A")) !== "admitted")
      throw new Error();
    stage = "admission-first-blocking";
    const blockedRevocation = beginRevocation(
      revocationB,
      fixture,
      authorizationA,
      0,
    );
    await requireBlocked(observer, revocationPid, admissionPid);
    await admissionA.query("commit");
    if ((await blockedRevocation) !== "revoked") throw new Error();
    await revocationB.query("commit");

    await operator.query("begin");
    await operator.query("set local role provena_release_operator");
    const authorizationB = await authorize(operator, fixture, evidenceId, 2);
    await operator.query("commit");
    await prepareSecondControl(admin, fixture);

    stage = "revocation-first";
    const revokerPid = await pid(revocationA);
    const blockedAdmissionPid = await pid(admissionB);
    if (
      (await beginRevocation(revocationA, fixture, authorizationB, 1)) !==
      "revoked"
    )
      throw new Error();
    stage = "revocation-first-blocking";
    const blockedAdmission = beginAdmission(admissionB, fixture, "B");
    await requireBlocked(observer, blockedAdmissionPid, revokerPid);
    await revocationA.query("commit");
    if ((await blockedAdmission) !== "authorization_revoked") throw new Error();
    await admissionB.query("commit");

    stage = "verify";
    const result = await admin.query<{ readonly count: string }>(
      `select pg_catalog.count(*)::text as count
       from app.sending_release_effect_admissions
       where provider_connection_id=$1::uuid and control_request_id=$2::uuid`,
      [fixture.connectionId, fixture.controlA],
    );
    if (result.rows[0]?.count !== "1") throw new Error();
  } catch (caught) {
    throw new Error(formatAdmissionConcurrencyFailure(stage, caught));
  } finally {
    await Promise.all(
      clients.map((database) =>
        database.query("rollback").catch(() => undefined),
      ),
    );
    if (created) await cleanup(admin, fixture);
    await Promise.all(
      clients.map((database) => database.end().catch(() => undefined)),
    );
  }
}

async function run(args: readonly string[]): Promise<number> {
  const port = parseAdmissionConcurrencyArguments(args);
  if (port === null) {
    console.error(
      `Usage: pnpm test:sending-release-effect-admission-concurrency ${confirmation} [--database-port=54322]`,
    );
    return 2;
  }
  try {
    await verifySendingReleaseEffectAdmissionConcurrency(port);
    console.log("SND-20B admission concurrency verification passed.");
    return 0;
  } catch (caught) {
    console.error(
      caught instanceof Error
        ? caught.message
        : formatAdmissionConcurrencyFailure("connect", caught),
    );
    return 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void run(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
