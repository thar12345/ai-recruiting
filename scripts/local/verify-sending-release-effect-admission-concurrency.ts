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
  "connection-admission-first",
  "connection-admission-first-blocking",
  "connection-invalidation-first",
  "connection-invalidation-first-blocking",
  "verify",
  "cleanup",
] as const;
type Stage = (typeof admissionConcurrencyStages)[number];

interface Fixture {
  readonly memberId: string;
  readonly connectionId: string;
  readonly campaignId: string;
  readonly productCampaignId: string;
  readonly companyId: string;
  readonly roleId: string;
  readonly inboxId: string;
  readonly domainId: string;
  readonly versionId: string;
  readonly externalId: string;
  readonly transitionA: string;
  readonly transitionB: string;
  readonly transitionC: string;
  readonly transitionD: string;
  readonly controlA: string;
  readonly controlB: string;
  readonly controlC: string;
  readonly controlD: string;
  readonly claimA: string;
  readonly claimB: string;
  readonly claimC: string;
  readonly claimD: string;
  readonly effectClaimA: string;
  readonly effectClaimB: string;
  readonly effectClaimC: string;
  readonly effectClaimD: string;
  readonly correlations: readonly string[];
}

function fixtureIds(): Fixture {
  return {
    memberId: randomUUID(),
    connectionId: randomUUID(),
    campaignId: randomUUID(),
    productCampaignId: randomUUID(),
    companyId: randomUUID(),
    roleId: randomUUID(),
    inboxId: randomUUID(),
    domainId: randomUUID(),
    versionId: randomUUID(),
    externalId: randomUUID(),
    transitionA: randomUUID(),
    transitionB: randomUUID(),
    transitionC: randomUUID(),
    transitionD: randomUUID(),
    controlA: randomUUID(),
    controlB: randomUUID(),
    controlC: randomUUID(),
    controlD: randomUUID(),
    claimA: randomUUID(),
    claimB: randomUUID(),
    claimC: randomUUID(),
    claimD: randomUUID(),
    effectClaimA: randomUUID(),
    effectClaimB: randomUUID(),
    effectClaimC: randomUUID(),
    effectClaimD: randomUUID(),
    correlations: Array.from({ length: 12 }, () => randomUUID()),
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
      exists(select 1 from app.schema_revisions where revision='20260915040000')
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
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,'Synthetic admission company',$2,'UTC',$3)`,
      [fixture.companyId, `snd20b-${fixture.companyId}`, fixture.memberId],
    );
    await admin.query(
      `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
       values($1,$2,'Synthetic admission role','active','UTC',$3)`,
      [fixture.roleId, fixture.companyId, fixture.memberId],
    );
    await admin.query(
      `insert into app.company_sending_domains(id,company_id,domain_name)
       values($1,$2,$3)`,
      [
        fixture.domainId,
        fixture.companyId,
        `snd20b-${fixture.domainId}.example.invalid`,
      ],
    );
    await admin.query(
      `insert into app.sending_domains(id,company_sending_domain_id,company_id,role_id,domain_name,status,
        ordered_at,provisioning_started_at,provider_connection_id,created_by_member_id)
       values($1,$1,$2,$3,$4,'warming',now()-interval '30 days',now()-interval '29 days',$5,$6)`,
      [
        fixture.domainId,
        fixture.companyId,
        fixture.roleId,
        `snd20b-${fixture.domainId}.example.invalid`,
        fixture.connectionId,
        fixture.memberId,
      ],
    );
    await admin.query(
      `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
        first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
        warmup_health_score,provider_connection_id,provider_reported_daily_cap)
       values($1,$2,$3,'sender',$4,'Synthetic','Sender','Recruiter','ready',true,
        now()-interval '28 days',99,$5,30)`,
      [
        fixture.inboxId,
        fixture.domainId,
        fixture.companyId,
        `sender@snd20b-${fixture.domainId}.example.invalid`,
        fixture.connectionId,
      ],
    );
    // Positive admission requires an actual worker identity observation, even
    // when every provider result in this disposable fixture is synthetic.
    await admin.query("reset role");
    await admin.query("set local session_replication_role=origin");
    await admin.query("set local role provena_worker");
    await admin.query(
      "select private.record_sending_inbox_provisioned($1,$2)",
      [fixture.inboxId, `sender@snd20b-${fixture.domainId}.example.invalid`],
    );
    await admin.query("set local role provena_migrator");
    const mailbox = await admin.query<{
      identity_revision: string;
      provider_mapping_id: string;
    }>(
      "select identity_revision::text,provider_mapping_id from app.sending_inboxes where id=$1",
      [fixture.inboxId],
    );
    const observed = mailbox.rows[0];
    if (observed === undefined) throw new Error();
    await admin.query("set local role provena_worker");
    const identity = await admin.query<{ status: string }>(
      "select private.record_sending_mailbox_identity_observation($1,$2,$3,$4,'Synthetic','Sender',clock_timestamp()) as status",
      [
        fixture.inboxId,
        observed.identity_revision,
        observed.provider_mapping_id,
        `sender@snd20b-${fixture.domainId}.example.invalid`,
      ],
    );
    if (identity.rows[0]?.status !== "verified") throw new Error();
    await admin.query("reset role");
    await admin.query("set local session_replication_role=replica");
    await admin.query("set local role provena_migrator");
    await admin.query(
      `insert into app.campaigns(id,company_id,role_id,created_by_member_id)
       values($1,$2,$3,$4)`,
      [
        fixture.productCampaignId,
        fixture.companyId,
        fixture.roleId,
        fixture.memberId,
      ],
    );
    await admin.query(
      `insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
        created_by_member_id,origin,content_hash) values($1,$2,$3,1,1,$4,'cpl_edited',repeat('a',64))`,
      [
        fixture.versionId,
        fixture.productCampaignId,
        fixture.companyId,
        fixture.memberId,
      ],
    );
    await admin.query(
      `insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
        body_template,template_variables_json) values
        ($1,1,0,'Synthetic subject','<p>Synthetic copy.</p>','[]'),
        ($1,2,3,null,'<p>Synthetic follow-up.</p>','[]')`,
      [fixture.versionId],
    );
    await admin.query(
      `update app.campaigns set status='launched',current_version_id=$2,launched_version_id=$2,
        launched_at=now(),client_reviewed_version_id=$2,client_reviewed_by_member_id=$3,
        client_reviewed_at=now() where id=$1`,
      [fixture.productCampaignId, fixture.versionId, fixture.memberId],
    );
    await admin.query(
      `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
         sending_inbox_id,provider_connection_id,launch_state,desired_state,
         serialized_version_id,serialized_at)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'queued',
         'active',$7::uuid,now())`,
      [
        fixture.campaignId,
        fixture.productCampaignId,
        fixture.roleId,
        fixture.companyId,
        fixture.inboxId,
        fixture.connectionId,
        fixture.versionId,
      ],
    );
    await prepareConfiguredDay(admin, fixture);
    await admin.query("set local session_replication_role=replica");
    await admin.query("set local role provena_migrator");
    await admin.query(
      `update app.provider_campaigns set owner_claim_token=$2,
      owner_claim_generation=1,owner_lease_expires_at=clock_timestamp()+interval '10 minutes',
      next_control_ordinal=6 where id=$1`,
      [fixture.campaignId, fixture.claimA],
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
       values($1::uuid,$2::uuid,2,'provider_campaign_transition',$3::uuid,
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

/** Real protected day settlement; only its provider readback is synthetic. */
async function prepareConfiguredDay(
  admin: Client,
  fixture: Fixture,
): Promise<void> {
  await admin.query("reset role");
  await admin.query("set local session_replication_role=origin");
  await admin.query("set local role provena_migrator");
  const mappingId = randomUUID();
  await admin.query(
    `insert into app.provider_object_mappings(id,provider_connection_id,
    object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at,last_synced_at)
    values($1,$2,'campaign','provider_campaign',$3,$4,'{}',now(),now())`,
    [mappingId, fixture.connectionId, fixture.campaignId, fixture.externalId],
  );
  await admin.query(
    "update app.provider_campaigns set provider_mapping_id=$2,launch_state='created' where id=$1",
    [fixture.campaignId, mappingId],
  );
  await admin.query(
    "select private.ensure_mailbox_send_ledger($1,clock_timestamp())",
    [fixture.campaignId],
  );
  // This race fixture needs an open window regardless of the wall-clock weekday.
  // Scope synthetic bounds to this inbox; never change shared sending policy.
  await admin.query(
    `update app.mailbox_send_ledger set
    window_start_at=date_trunc('milliseconds',clock_timestamp()-interval '1 hour'),
    window_end_at=date_trunc('milliseconds',clock_timestamp()+interval '1 hour'),
    total_allowance=10 where sending_inbox_id=$1`,
    [fixture.inboxId],
  );
  const day = await admin.query<{ transition_id: string }>(
    `select requested.transition_id from private.request_provider_campaign_day_authorization(
      $1,(clock_timestamp() at time zone (select send_time_zone from app.sending_policy where id))::date,1) requested`,
    [fixture.campaignId],
  );
  const transitionId = day.rows[0]?.transition_id;
  if (typeof transitionId !== "string") throw new Error();
  await admin.query(
    `insert into app.provider_campaign_serializations(provider_campaign_id,
    campaign_id,transition_id,source_version_id,payload_hash,prepared_request_hash,
    pinned_source_json,step_mapping_json,desired_generation)
    values($1,$2,$3,$4,repeat('b',64),repeat('c',64),'{}','[]',1)`,
    [
      fixture.campaignId,
      fixture.productCampaignId,
      transitionId,
      fixture.versionId,
    ],
  );
  const proof = await admin.query<{ proof: Record<string, unknown> }>(
    `select jsonb_build_object(
    'externalId',$2::text,'sourceVersionId',$3::uuid,'payloadSha256',repeat('b',64),
    'authorization',jsonb_build_object('providerCampaignId',$4::uuid,'generation',1,
      'totalAllowance',total_allowance,'window',jsonb_build_object('policyDay',policy_day,
      'opensAt',floor(extract(epoch from window_start_at)*1000)::bigint,
      'closesAt',floor(extract(epoch from window_end_at)*1000)::bigint))) as proof
    from app.mailbox_send_ledger where sending_inbox_id=$1`,
    [
      fixture.inboxId,
      fixture.externalId,
      fixture.versionId,
      fixture.campaignId,
    ],
  );
  const requestId = randomUUID();
  await admin.query("set local role provena_worker");
  await admin.query(
    `select private.enqueue_provider_campaign_control($1,$2,
    'provider_campaign_transition',$3,'configure_day',repeat('c',64),1)`,
    [requestId, fixture.campaignId, transitionId],
  );
  const claimed = await admin.query<{
    owner_token: string;
    owner_generation: string;
    effect_token: string;
    effect_generation: string;
    outcome: string;
  }>("select * from private.claim_provider_campaign_control($1,$2,$3,120)", [
    requestId,
    randomUUID(),
    randomUUID(),
  ]);
  const claim = claimed.rows[0];
  if (claim?.outcome !== "claimed") throw new Error();
  const settled = await admin.query<{ result: { projection?: string } }>(
    `select private.settle_sending_day_control($1,$2,$3,$4,$5,'confirmed','readback',$6,$7::jsonb) as result`,
    [
      requestId,
      claim.owner_token,
      claim.owner_generation,
      claim.effect_token,
      claim.effect_generation,
      fixture.externalId,
      JSON.stringify(proof.rows[0]?.proof),
    ],
  );
  if (settled.rows[0]?.result.projection !== "current") throw new Error();
  await admin.query("reset role");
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
  index: 1 | 2 | 3,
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

async function beginAdditionalAdmission(
  database: Client,
  fixture: Fixture,
  control: "C" | "D",
): Promise<string> {
  const values =
    control === "C"
      ? [fixture.controlC, fixture.claimC, 3, fixture.effectClaimC, 8]
      : [fixture.controlD, fixture.claimD, 4, fixture.effectClaimD, 9];
  await database.query("begin");
  await database.query("set local role provena_worker");
  const result = await database.query<{
    readonly result: Record<string, unknown>;
  }>(
    `select private.admit_sending_release_effect(
      $1::uuid,$2::uuid,$3::bigint,$4::uuid,1,$5::text,$6::uuid) as result`,
    [
      ...values.slice(0, 4),
      credentialDigest,
      fixture.correlations[values[4] as number],
    ],
  );
  const outcome = result.rows[0]?.result.outcome;
  if (typeof outcome !== "string") throw new Error();
  return outcome;
}

async function beginConnectionInvalidation(
  database: Client,
  fixture: Fixture,
): Promise<void> {
  await database.query("begin");
  await database.query("set local role provena_migrator");
  await database.query(
    `update app.provider_connections
     set status='disconnected',last_error_code='provider_unauthorized',
       updated_at=pg_catalog.clock_timestamp()
     where id=$1::uuid`,
    [fixture.connectionId],
  );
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
       values($1::uuid,$2::uuid,3,'provider_campaign_transition',$3::uuid,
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

async function prepareAdditionalControl(
  admin: Client,
  fixture: Fixture,
  control: "C" | "D",
): Promise<void> {
  const values =
    control === "C"
      ? {
          claim: fixture.claimC,
          control: fixture.controlC,
          effectClaim: fixture.effectClaimC,
          generation: 3,
          ordinal: 4,
          transition: fixture.transitionC,
        }
      : {
          claim: fixture.claimD,
          control: fixture.controlD,
          effectClaim: fixture.effectClaimD,
          generation: 4,
          ordinal: 5,
          transition: fixture.transitionD,
        };
  await admin.query("begin");
  try {
    await admin.query("set local session_replication_role=replica");
    await admin.query("set local role provena_migrator");
    await admin.query(
      `update app.provider_campaigns set owner_claim_token=$2::uuid,
         owner_claim_generation=$3::bigint,
         owner_lease_expires_at=pg_catalog.clock_timestamp()+interval '10 minutes'
       where id=$1::uuid`,
      [fixture.campaignId, values.claim, values.generation],
    );
    await admin.query(
      `insert into app.provider_campaign_transitions(id,provider_campaign_id,
         campaign_id,role_id,company_id,kind,step,state,desired_generation,
         request_hash,inputs_json)
       select $2::uuid,id,campaign_id,role_id,company_id,'resume','activate',
         'running',1,pg_catalog.repeat('5',64),'{}'::jsonb
       from app.provider_campaigns where id=$1::uuid`,
      [fixture.campaignId, values.transition],
    );
    await admin.query(
      `insert into app.provider_campaign_control_requests(id,provider_campaign_id,
         control_ordinal,subject_kind,subject_id,operation,request_hash,
         desired_generation,claim_token,claim_generation,lease_expires_at,state)
       values($1::uuid,$2::uuid,$3::bigint,'provider_campaign_transition',$4::uuid,
         'activate',pg_catalog.repeat('6',64),1,$5::uuid,$6::bigint,
         pg_catalog.clock_timestamp()+interval '10 minutes','claimed')`,
      [
        values.control,
        fixture.campaignId,
        values.ordinal,
        values.transition,
        values.claim,
        values.generation,
      ],
    );
    await admin.query(
      `insert into app.idempotency_records(scope,idempotency_key,request_hash,status,
         started_at,expires_at,claim_token,claim_generation)
       values('provider_effect:instantly',$1::text,$1::text,'processing',
         pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp()+interval '30 days',
         $2::uuid,1)`,
      [
        `v1|instantly_campaign_activate|${values.transition}`,
        values.effectClaim,
      ],
    );
    await admin.query("commit");
  } catch (caught) {
    await admin.query("rollback").catch(() => undefined);
    throw caught;
  }
}

async function reconnectProvider(
  admin: Client,
  fixture: Fixture,
): Promise<void> {
  await admin.query("begin");
  try {
    await admin.query("set local role provena_migrator");
    await admin.query(
      `update app.provider_connections
       set status='connected',last_error_code=null,
         last_health_check_at=pg_catalog.clock_timestamp(),
         updated_at=pg_catalog.clock_timestamp()
       where id=$1::uuid`,
      [fixture.connectionId],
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
    `delete from app.provider_campaign_control_settlement_receipts where request_id in
      (select id from app.provider_campaign_control_requests where provider_campaign_id=$1::uuid)`,
    [fixture.campaignId],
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
        `v1|instantly_campaign_activate|${fixture.transitionC}`,
        `v1|instantly_campaign_activate|${fixture.transitionD}`,
      ],
    ],
  );
  await admin.query(
    `delete from app.idempotency_records where scope='provider_effect:instantly'
      and idempotency_key in(select private.sending_control_effect_key('configure_day',id)
        from app.provider_campaign_transitions where provider_campaign_id=$1 and kind='authorize_day')`,
    [fixture.campaignId],
  );
  await admin.query(
    "delete from app.provider_campaign_serializations where provider_campaign_id=$1",
    [fixture.campaignId],
  );
  await admin.query(
    "delete from app.mailbox_send_ledger where sending_inbox_id=$1",
    [fixture.inboxId],
  );
  await admin.query(
    "delete from app.provider_campaign_transitions where provider_campaign_id=$1::uuid",
    [fixture.campaignId],
  );
  await admin.query("delete from app.provider_campaigns where id=$1::uuid", [
    fixture.campaignId,
  ]);
  await admin.query(
    "delete from app.provider_object_mappings where provider_connection_id=$1",
    [fixture.connectionId],
  );
  await admin.query(
    "delete from app.campaign_steps where campaign_version_id=$1",
    [fixture.versionId],
  );
  await admin.query("delete from app.campaign_versions where campaign_id=$1", [
    fixture.productCampaignId,
  ]);
  await admin.query("delete from app.campaigns where id=$1", [
    fixture.productCampaignId,
  ]);
  await admin.query("delete from app.sending_inboxes where id=$1", [
    fixture.inboxId,
  ]);
  await admin.query("delete from app.sending_domains where id=$1", [
    fixture.domainId,
  ]);
  await admin.query("delete from app.roles where id=$1", [fixture.roleId]);
  await admin.query(
    "delete from app.company_sending_domains where company_id=$1::uuid",
    [fixture.companyId],
  );
  await admin.query("delete from app.companies where id=$1", [
    fixture.companyId,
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
  // Local Supabase intentionally does not grant postgres SET on the worker
  // role. Superuser connections assume the worker role inside each transaction
  // so function privileges still exercise the production caller boundary.
  const admissionA = client("snd20b-admission-a", port, true);
  const admissionB = client("snd20b-admission-b", port, true);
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

    await operator.query("begin");
    await operator.query("set local role provena_release_operator");
    await authorize(operator, fixture, evidenceId, 3);
    await operator.query("commit");
    await prepareAdditionalControl(admin, fixture, "C");

    stage = "connection-admission-first";
    const connectionAdmissionPid = await pid(admissionA);
    const blockedInvalidationPid = await pid(revocationB);
    if (
      (await beginAdditionalAdmission(admissionA, fixture, "C")) !== "admitted"
    )
      throw new Error();
    stage = "connection-admission-first-blocking";
    const blockedInvalidation = beginConnectionInvalidation(
      revocationB,
      fixture,
    );
    await requireBlocked(
      observer,
      blockedInvalidationPid,
      connectionAdmissionPid,
    );
    await admissionA.query("commit");
    await blockedInvalidation;
    await revocationB.query("commit");

    await reconnectProvider(admin, fixture);
    await prepareAdditionalControl(admin, fixture, "D");
    stage = "connection-invalidation-first";
    const invalidatorPid = await pid(revocationA);
    const blockedConnectionAdmissionPid = await pid(admissionB);
    await beginConnectionInvalidation(revocationA, fixture);
    stage = "connection-invalidation-first-blocking";
    const blockedConnectionAdmission = beginAdditionalAdmission(
      admissionB,
      fixture,
      "D",
    );
    await requireBlocked(
      observer,
      blockedConnectionAdmissionPid,
      invalidatorPid,
    );
    await revocationA.query("commit");
    if (
      // The activation-specific protected recheck now detects this invalidation
      // before release-authority lookup; it must still refuse any admission.
      (await blockedConnectionAdmission) !== "stale_control"
    )
      throw new Error();
    await admissionB.query("commit");

    stage = "verify";
    const result = await admin.query<{
      readonly chronology: boolean;
      readonly count: string;
    }>(
      `select
        (select pg_catalog.count(*)::text
         from app.sending_release_effect_admissions
         where provider_connection_id=$1::uuid) as count,
        exists(
          select 1
          from app.sending_release_effect_admissions admission
          join app.sending_release_authorization_revocations revocation
            on revocation.authorization_id=admission.authorization_id
          where admission.control_request_id=$2::uuid
            and revocation.revoked_at >= admission.admitted_at
        ) as chronology`,
      [fixture.connectionId, fixture.controlA],
    );
    if (result.rows[0]?.count !== "2" || result.rows[0]?.chronology !== true)
      throw new Error();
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
