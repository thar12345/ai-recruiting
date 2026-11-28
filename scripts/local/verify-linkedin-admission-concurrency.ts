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

const failureMessage =
  "Local LinkedIn admission concurrency verification failed.";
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
async function blocked(
  observer: Client,
  pid: number,
  lockType?: string,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await observer.query<{ blocked: boolean }>(
      `select exists(select 1 from pg_catalog.pg_locks where pid=$1 and not granted and ($2::text is null or locktype=$2)) as blocked`,
      [pid, lockType ?? null],
    );
    if (result.rows[0]?.blocked === true) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("Expected database barrier was not observed.");
}
async function backendPid(target: Client): Promise<number> {
  const result = await target.query<{ pid: number }>(
    "select pg_catalog.pg_backend_pid() as pid",
  );
  const pid = result.rows[0]?.pid;
  if (typeof pid !== "number") throw new Error(failureMessage);
  return pid;
}
function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(failureMessage);
  return Object.fromEntries(Object.entries(value));
}
async function admit(
  target: Client,
  membershipId: string,
  correlationId: string,
) {
  const result = await target.query<{ value: unknown }>(
    "select private.admit_linkedin_candidate($1::uuid,$2::uuid) as value",
    [membershipId, correlationId],
  );
  return record(result.rows[0]?.value);
}
async function race(
  owner: Client,
  observer: Client,
  left: Client,
  right: Client,
  companyId: string,
  leftOperation: () => Promise<Record<string, unknown>>,
  rightOperation: () => Promise<Record<string, unknown>>,
) {
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    "select 1 from app.companies where id=$1 for no key update",
    [companyId],
  );
  let leftResult: Promise<Record<string, unknown>> | undefined;
  let rightResult: Promise<Record<string, unknown>> | undefined;
  try {
    const leftPid = await backendPid(left);
    const rightPid = await backendPid(right);
    leftResult = leftOperation();
    rightResult = rightOperation();
    void leftResult.catch(() => undefined);
    void rightResult.catch(() => undefined);
    await Promise.all([
      blocked(observer, leftPid),
      blocked(observer, rightPid),
    ]);
    await owner.query("commit");
    return await Promise.all([leftResult, rightResult]);
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    await Promise.allSettled([leftResult, rightResult]);
    throw error;
  }
}

function fixtureSql(prefix: string): string {
  if (!/^[a-f0-9]{8}$/u.test(prefix)) throw new Error(failureMessage);
  return `begin;
 create function pg_temp.race_id(n integer) returns uuid language sql immutable as $fixture$
 select ('${prefix}-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid $fixture$;
 insert into auth.users(id) values(pg_temp.race_id(1));
 set local role provena_migrator;
 insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.race_id(11),pg_temp.race_id(1),'admission-${prefix}@example.test','Concurrency CPL');
 insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.race_id(21),'Concurrency company','admission-${prefix}','UTC',pg_temp.race_id(11));
 insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
 (pg_temp.race_id(31),pg_temp.race_id(21),'Role A','active','UTC',pg_temp.race_id(11)),(pg_temp.race_id(32),pg_temp.race_id(21),'Role B','active','UTC',pg_temp.race_id(11));
 insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
 values(pg_temp.race_id(41),'heyreach','company',pg_temp.race_id(21)::text,pg_temp.race_id(21),'Synthetic HeyReach','connected','{}','{}',now(),pg_temp.race_id(11)),
 (pg_temp.race_id(42),'crust','company',pg_temp.race_id(21)::text,pg_temp.race_id(21),'Synthetic alias source','connected','{}','{}',now(),pg_temp.race_id(11));
 insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.race_id(21),pg_temp.race_id(41),'123','ready');
 insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.race_id(51),'https://www.linkedin.com/in/${prefix}-manager-a/'),(pg_temp.race_id(52),'https://www.linkedin.com/in/${prefix}-manager-b/');
 insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
 values(pg_temp.race_id(61),pg_temp.race_id(21),pg_temp.race_id(41),pg_temp.race_id(51),'501','Taylor Example',pg_temp.race_id(11),now()),
 (pg_temp.race_id(62),pg_temp.race_id(21),pg_temp.race_id(41),pg_temp.race_id(52),'502','Morgan Example',pg_temp.race_id(11),now());
 insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.race_id(71),pg_temp.race_id(21),pg_temp.race_id(31),pg_temp.race_id(11)),(pg_temp.race_id(72),pg_temp.race_id(21),pg_temp.race_id(32),pg_temp.race_id(11));
 insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
 values(pg_temp.race_id(81),pg_temp.race_id(71),pg_temp.race_id(21),1,1,pg_temp.race_id(11),'cpl_edited',repeat('1',64)),(pg_temp.race_id(82),pg_temp.race_id(72),pg_temp.race_id(21),1,1,pg_temp.race_id(11),'cpl_edited',repeat('2',64));
 insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
 select version.id,step.position,step.day_offset,step.subject,'<p>Synthetic copy.</p>','[]'::jsonb from app.campaign_versions version
 cross join(values(1,0,'Hello'),(2,3,null)) step(position,day_offset,subject) where version.id in(pg_temp.race_id(81),pg_temp.race_id(82));
 update app.campaigns set current_version_id=case id when pg_temp.race_id(71) then pg_temp.race_id(81) else pg_temp.race_id(82) end where id in(pg_temp.race_id(71),pg_temp.race_id(72));
 insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
 values(pg_temp.race_id(91),pg_temp.race_id(71),pg_temp.race_id(81),pg_temp.race_id(11),'${prefix}-pub-a',now(),repeat('1',64)),(pg_temp.race_id(92),pg_temp.race_id(72),pg_temp.race_id(82),pg_temp.race_id(11),'${prefix}-pub-b',now(),repeat('2',64));
 insert into app.people(id,first_name,last_name,full_name) select pg_temp.race_id(n),'Synthetic','Candidate '||n,'Synthetic Candidate '||n from generate_series(101,108) n;
 insert into app.person_identifiers(person_id,kind,provider_connection_id,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
 select pg_temp.race_id(n),'linkedin_url',case when n in(104,106) then pg_temp.race_id(42) else pg_temp.race_id(41) end,
 'https://www.linkedin.com/in/${prefix}-candidate-'||(case n when 104 then 103 when 106 then 105 else n end)||'/',
 'linkedin.com/in/${prefix}-candidate-'||(case n when 104 then 103 when 106 then 105 else n end),true,now(),now() from generate_series(101,108) n;
 insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
 values(pg_temp.race_id(206),pg_temp.race_id(105),'email','personal','email-${prefix}-105@example.test','email-${prefix}-105@example.test','verified',now(),now(),now()),
 (pg_temp.race_id(209),pg_temp.race_id(108),'email','personal','email-${prefix}-108@example.test','email-${prefix}-108@example.test','verified',now(),now(),now());
 create temp table race_candidates(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,person_id uuid,candidacy_id uuid,membership_id uuid,contact_id uuid);
 insert into race_candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id,contact_id) values
 (1,pg_temp.race_id(31),pg_temp.race_id(71),pg_temp.race_id(81),pg_temp.race_id(91),pg_temp.race_id(101),pg_temp.race_id(111),null),
 (2,pg_temp.race_id(31),pg_temp.race_id(71),pg_temp.race_id(81),pg_temp.race_id(91),pg_temp.race_id(102),pg_temp.race_id(112),null),
 (3,pg_temp.race_id(32),pg_temp.race_id(72),pg_temp.race_id(82),pg_temp.race_id(92),pg_temp.race_id(102),pg_temp.race_id(113),null),
 (4,pg_temp.race_id(31),pg_temp.race_id(71),pg_temp.race_id(81),pg_temp.race_id(91),pg_temp.race_id(103),pg_temp.race_id(114),null),
 (5,pg_temp.race_id(32),pg_temp.race_id(72),pg_temp.race_id(82),pg_temp.race_id(92),pg_temp.race_id(104),pg_temp.race_id(115),null),
 (6,pg_temp.race_id(31),pg_temp.race_id(71),pg_temp.race_id(81),pg_temp.race_id(91),pg_temp.race_id(105),pg_temp.race_id(116),pg_temp.race_id(206)),
 (7,pg_temp.race_id(32),pg_temp.race_id(72),pg_temp.race_id(82),pg_temp.race_id(92),pg_temp.race_id(106),pg_temp.race_id(117),null),
 (8,pg_temp.race_id(31),pg_temp.race_id(71),pg_temp.race_id(81),pg_temp.race_id(91),pg_temp.race_id(107),pg_temp.race_id(118),null),
 (9,pg_temp.race_id(31),pg_temp.race_id(71),pg_temp.race_id(81),pg_temp.race_id(91),pg_temp.race_id(108),pg_temp.race_id(119),pg_temp.race_id(209));
 update race_candidates fixture set candidacy_id=opened.candidacy_id from(select fixture.slot,result.candidacy_id from race_candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'concurrency_fixture',null,now(),null,null) result) opened where opened.slot=fixture.slot;
 select result.outcome from race_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.race_id(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
 insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,selected_contact_method_id,published_at,enrichment_completed_at,linkedin_only_at)
 select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,
 case when contact_id is null then 'linkedin_only' else 'email_eligible' end::app.campaign_member_status,contact_id,now(),now(),case when contact_id is null then now() end from race_candidates;
 select result.outcome from race_candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.race_id(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
 set local role provena_migrator;
 select private.attach_client_linkedin_sender(pg_temp.race_id(11),pg_temp.race_id(1),pg_temp.race_id(21),pg_temp.race_id(31),pg_temp.race_id(61),'',0,'${prefix}-attach-a',pg_temp.race_id(901));
 select private.attach_client_linkedin_sender(pg_temp.race_id(11),pg_temp.race_id(1),pg_temp.race_id(21),pg_temp.race_id(32),pg_temp.race_id(62),'',0,'${prefix}-attach-b',pg_temp.race_id(902));
 create temp table race_copy(role_id uuid,version_id uuid,context_id uuid);
 insert into race_copy(role_id,version_id) select pg_temp.race_id(31),(private.save_linkedin_sequence(pg_temp.race_id(11),pg_temp.race_id(1),pg_temp.race_id(31),1,null,'Hello','About this role',null,'${prefix}-copy-a',pg_temp.race_id(901))->>'versionId')::uuid;
 insert into race_copy(role_id,version_id) select pg_temp.race_id(32),(private.save_linkedin_sequence(pg_temp.race_id(11),pg_temp.race_id(1),pg_temp.race_id(32),1,null,'Hello','About this role',null,'${prefix}-copy-b',pg_temp.race_id(902))->>'versionId')::uuid;
 update race_copy set context_id=(private.load_linkedin_sequence(pg_temp.race_id(11),pg_temp.race_id(1),role_id)#>>'{snapshot,sender,id}')::uuid;
 select private.review_linkedin_sequence(pg_temp.race_id(11),pg_temp.race_id(1),role_id,version_id,2,context_id) from race_copy;
 select private.activate_linkedin_role(pg_temp.race_id(11),pg_temp.race_id(1),role_id,version_id,context_id,3,'${prefix}-activate-'||role_id::text,pg_temp.race_id(901)) from race_copy;
 reset role;
 commit;`;
}

function emailFixtureSql(): string {
  return `begin;
 set local role provena_migrator;
 insert into app.role_brains(id,role_id) values(pg_temp.race_id(301),pg_temp.race_id(31));
 insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
 values(pg_temp.race_id(302),pg_temp.race_id(301),1,'human_edit',1,repeat('a',64),'{}',pg_temp.race_id(11));
 update app.role_brains set current_version_id=pg_temp.race_id(302),latest_approved_version_id=pg_temp.race_id(302) where id=pg_temp.race_id(301);
 insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,provisioning_started_at,created_by_member_id)
 values(pg_temp.race_id(303),pg_temp.race_id(21),pg_temp.race_id(31),'race-'||pg_temp.race_id(21)::text||'.example.test','warming',now()-interval '30 days',now()-interval '29 days',pg_temp.race_id(11));
 insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
 select pg_temp.race_id(304),'instantly','global','global','Synthetic Instantly','connected','{}','{}',now(),pg_temp.race_id(11)
 where not exists(select 1 from app.provider_connections where provider='instantly' and scope_type='global' and scope_key='global');
 create temp table race_instantly as select id from app.provider_connections where provider='instantly' and scope_type='global' and scope_key='global';
 insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,health_status,last_health_sync_at,provider_connection_id)
 select pg_temp.race_id(305),pg_temp.race_id(303),pg_temp.race_id(21),'sam',('sam@race-'||pg_temp.race_id(21)::text||'.example.test')::extensions.citext,'Sam','Example','Manager','ready',true,now()-interval '500 hours',99,'healthy',now(),id from race_instantly;
 set local role provena_migrator;
 select private.record_sending_inbox_provisioned(pg_temp.race_id(305),('sam@race-'||pg_temp.race_id(21)::text||'.example.test'));
 set local role provena_migrator;
 select private.record_sending_mailbox_identity_observation(id,identity_revision,provider_mapping_id,email::text,first_name,last_name,clock_timestamp()) from app.sending_inboxes where id=pg_temp.race_id(305);
 set local role provena_migrator;
 update app.campaigns set client_reviewed_version_id=pg_temp.race_id(81),client_reviewed_by_member_id=pg_temp.race_id(11),client_reviewed_at=now(),status='launched',launched_at=now(),launched_version_id=pg_temp.race_id(81) where id=pg_temp.race_id(71);
 insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day,sent_count)
 values(pg_temp.race_id(21),pg_temp.race_id(305),(now() at time zone 'UTC')::date,
 '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":480,"windowEndMinute":960},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
 'UTC',now()-interval '1 hour',now()+interval '4 hours',10,1,0);
 insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
 select pg_temp.race_id(306),id,'campaign','provider_campaign',pg_temp.race_id(307),'race-'||pg_temp.race_id(307)::text,'{}',now() from race_instantly;
 insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id,provider_mapping_id,launch_state,serialized_version_id,serialized_at,desired_generation,desired_state,observed_generation,observed_state)
 select pg_temp.race_id(307),pg_temp.race_id(71),pg_temp.race_id(31),pg_temp.race_id(21),pg_temp.race_id(305),id,pg_temp.race_id(306),'live',pg_temp.race_id(81),now(),1,'active',1,'active' from race_instantly;
 insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,ledger_day,settled_at)
 values(pg_temp.race_id(308),pg_temp.race_id(307),pg_temp.race_id(71),pg_temp.race_id(31),pg_temp.race_id(21),'authorize_day','verify_day','done',1,repeat('a',64),'{"schemaVersion":1}',(now() at time zone 'UTC')::date,now()),
 (pg_temp.race_id(309),pg_temp.race_id(307),pg_temp.race_id(71),pg_temp.race_id(31),pg_temp.race_id(21),'resume','serialise','done',1,repeat('b',64),'{"schemaVersion":1}',null,now());
 insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,requested_at,acknowledged_at)
 values(pg_temp.race_id(310),pg_temp.race_id(307),pg_temp.race_id(71),pg_temp.race_id(309),pg_temp.race_id(81),repeat('a',64),'[]',1,now(),now());
 update app.provider_campaigns set authorization_state='confirmed',authorized_ledger_day=(now() at time zone 'UTC')::date,authorized_transition_id=pg_temp.race_id(308),confirmed_daily_limit=10,confirmed_window_start_at=(select window_start_at from app.mailbox_send_ledger where sending_inbox_id=pg_temp.race_id(305)),confirmed_window_end_at=(select window_end_at from app.mailbox_send_ledger where sending_inbox_id=pg_temp.race_id(305)),authorization_confirmed_at=now() where id=pg_temp.race_id(307);
 reset role;
 commit;`;
}
async function release(
  target: Client,
  id: (n: number) => string,
  membership: number,
) {
  const result = await target.query<Record<string, unknown>>(
    "select * from private.release_members($1::uuid,$2::uuid,$3::uuid[],$4::uuid,$5::text,$6::uuid)",
    [
      id(305),
      id(307),
      [id(membership)],
      randomUUID(),
      "concurrency-" + randomUUID(),
      randomUUID(),
    ],
  );
  return record(result.rows[0]);
}
async function execute(connectionString: string): Promise<void> {
  const prefix = randomUUID().slice(0, 8);
  const id = (n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const owner = client(connectionString, "linkedin-concurrency-owner");
  const observer = client(connectionString, "linkedin-concurrency-observer");
  const left = client(localWorkerDatabaseUrl, "linkedin-concurrency-left");
  const right = client(localWorkerDatabaseUrl, "linkedin-concurrency-right");
  const clients = [owner, observer, left, right];
  try {
    await Promise.all(clients.map((target) => target.connect()));
    currentCheck = "linkedin-fixture";
    await owner.query(fixtureSql(prefix));

    currentCheck = "duplicate-admission";
    const duplicate = await race(
      owner,
      observer,
      left,
      right,
      id(21),
      () => admit(left, id(111), randomUUID()),
      () => admit(right, id(111), randomUUID()),
    );
    assert.deepEqual(duplicate.map((result) => result.outcome).sort(), [
      "admitted",
      "already_admitted",
    ]);
    assert.equal(duplicate[0]?.enrollmentId, duplicate[1]?.enrollmentId);
    console.log(
      "LinkedIn admission concurrency: check=duplicate-admission passed.",
    );
    for (const [first, second] of [
      [112, 113],
      [114, 115],
    ] as const) {
      currentCheck =
        first === 112 ? "cross-role-admission" : "canonical-alias-admission";
      const results = await race(
        owner,
        observer,
        left,
        right,
        id(21),
        () => admit(left, id(first), randomUUID()),
        () => admit(right, id(second), randomUUID()),
      );
      assert.equal(
        results.filter((result) => result.outcome === "admitted").length,
        1,
      );
      assert.equal(
        results.filter(
          (result) =>
            result.outcome === "excluded" &&
            result.reason === "concurrent_outreach",
        ).length,
        1,
      );
      console.log(
        `LinkedIn admission concurrency: check=${currentCheck} passed.`,
      );
    }
    currentCheck = "email-fixture";
    await owner.query(emailFixtureSql());
    currentCheck = "cross-channel-admission";
    const channels = await race(
      owner,
      observer,
      left,
      right,
      id(21),
      () => release(left, id, 116),
      () => admit(right, id(117), randomUUID()),
    );
    const emailReleased =
      channels[0]?.outcome === "released" && channels[0]?.released_count === 1;
    const linkedInAdmitted = channels[1]?.outcome === "admitted";
    assert.notEqual(emailReleased, linkedInAdmitted);
    if (!emailReleased) assert.equal(channels[0]?.outcome, "nothing_released");
    if (!linkedInAdmitted)
      assert.equal(channels[1]?.reason, "concurrent_outreach");
    console.log(
      "LinkedIn admission concurrency: check=cross-channel-admission passed.",
    );
    currentCheck = "late-contact-dispatch-guard";
    const lateBatch = await release(left, id, 119);
    assert.equal(lateBatch.outcome, "released");
    assert.equal(lateBatch.released_count, 1);
    assert.equal(typeof lateBatch.batch_id, "string");
    const releaseBatchId = lateBatch.batch_id;
    const beforeContact = await left.query<{ reason: string }>(
      "select private.recheck_release_before_dispatch($1::uuid) as reason",
      [releaseBatchId],
    );
    assert.equal(beforeContact.rows[0]?.reason, "clear");
    const controlId = randomUUID();
    const ownerToken = randomUUID();
    const effectToken = randomUUID();
    await left.query(
      "select * from private.enqueue_provider_campaign_control($1::uuid,$2::uuid,'send_release_batch',$3::uuid,'leads_add',(select request_hash from private.load_release_batch_payload($3::uuid) limit 1),1)",
      [controlId, id(307), releaseBatchId],
    );
    const effectClaim = await left.query<Record<string, unknown>>(
      "select * from private.claim_provider_campaign_control($1::uuid,$2::uuid,$3::uuid,120)",
      [controlId, ownerToken, effectToken],
    );
    const fence = record(effectClaim.rows[0]);
    assert.equal(fence.outcome, "claimed");
    await owner.query(`begin;set local role provena_migrator;
      do $fixture$ begin if not exists(select 1 from race_instantly where id=pg_temp.race_id(304)) then raise exception 'Synthetic authority requires its own provider connection'; end if; end $fixture$;
      update app.provider_connections set config_json=pg_catalog.jsonb_build_object('workspace_id','synthetic-${prefix}'),last_health_check_at=clock_timestamp() where id=pg_temp.race_id(304);
      create temp table race_authority_results(name text primary key,value jsonb);
      grant select,insert on race_authority_results to provena_release_operator;
      set local role provena_release_operator;
      insert into race_authority_results values('evidence',private.record_sending_release_capability_evidence(pg_temp.race_id(304),'synthetic-${prefix}','sha256:'||repeat('a',64),array['all_step_and_carry_over_counting','counter_reset_time_zone','reopen_unfinished_positions','same_day_counter_preservation','seven_zero_day_restart','stale_control_fencing','unattended_window_expiry'],clock_timestamp(),clock_timestamp()+interval '2 days','sha256:'||repeat('b',64),pg_temp.race_id(11),pg_temp.race_id(316)));
      insert into race_authority_results select 'authorization',private.authorize_sending_release((value->>'evidenceId')::uuid,pg_temp.race_id(11),'Synthetic disposable-local contact guard authority.',clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 day',pg_temp.race_id(317),pg_temp.race_id(318)) from race_authority_results where name='evidence';
      commit;`);
    const admitEffect = async () => {
      const admitted = await left.query<{ result: unknown }>(
        "select private.admit_sending_release_effect($1::uuid,$2::uuid,$3::bigint,$4::uuid,$5::bigint,$6::text,$7::uuid) as result",
        [
          controlId,
          fence.owner_token,
          fence.owner_generation,
          fence.effect_token,
          fence.effect_generation,
          `sha256:${"a".repeat(64)}`,
          randomUUID(),
        ],
      );
      return record(admitted.rows[0]?.result);
    };
    assert.equal((await admitEffect()).outcome, "admitted");
    assert.equal((await admitEffect()).outcome, "replayed");
    await owner.query(`begin;set local role provena_migrator;
      create temp table race_late_candidate as select candidacy_id from private.open_candidacy(pg_temp.race_id(32),pg_temp.race_id(108),'system',null,null,null,null,'late_contact_fixture',null,now(),null,null);
      insert into app.conversations(id,company_id,role_id,candidacy_id,channel,provider_connection_id)
      select pg_temp.race_id(314),pg_temp.race_id(21),pg_temp.race_id(32),candidate.candidacy_id,'email',provider.id from race_late_candidate candidate cross join race_instantly provider;
      insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,sender_member_id,provider_connection_id,body_text,delivery_status,sent_at,occurred_at)
      select pg_temp.race_id(315),pg_temp.race_id(314),pg_temp.race_id(21),pg_temp.race_id(32),candidate.candidacy_id,pg_temp.race_id(108),'email','outbound','member',pg_temp.race_id(11),provider.id,'Synthetic historical contact.','sent',now(),now() from race_late_candidate candidate cross join race_instantly provider;
      commit;`);
    const afterContact = await left.query<{ reason: string }>(
      "select private.recheck_release_before_dispatch($1::uuid) as reason",
      [releaseBatchId],
    );
    assert.equal(afterContact.rows[0]?.reason, "prior_role_contact");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.deepEqual(await admitEffect(), {
        schemaVersion: 1,
        outcome: "denied",
        reason: "prior_role_contact",
      });
    }
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    const policyFacts = await owner.query<{
      history: boolean;
      suppressed: boolean;
      reserved: boolean;
    }>(
      `select exists(select 1 from app.outreach_contact_history where source_kind='message' and source_id=$1::uuid) as history, private.find_person_suppression($2::uuid,$3::uuid) is not null as suppressed,exists(select 1 from app.outreach_person_reservations where company_id=$2::uuid and person_id=$3::uuid and role_id=$4::uuid and released_at is null) as reserved`,
      [id(315), id(21), id(108), id(31)],
    );
    assert.deepEqual(policyFacts.rows[0], {
      history: true,
      suppressed: false,
      reserved: true,
    });
    await owner.query("commit");
    console.log(
      "LinkedIn admission concurrency: check=late-contact-dispatch-guard passed.",
    );
    currentCheck = "scoped-email-ordering";
    await owner.query(`begin;set local role provena_migrator;
   insert into app.scoped_sending_grants(id,campaign_id,sending_inbox_id,provider_campaign_id,provider_connection_id,source_version_id,source_generation,provider_workspace_key,provider_credential_sha256,payload_sha256,policy_snapshot,member_count,lifetime_liability_limit,valid_from,valid_until,approved_by_member_id,idempotency_key,request_sha256,correlation_id)
   select pg_temp.race_id(311),pg_temp.race_id(71),pg_temp.race_id(305),pg_temp.race_id(307),id,pg_temp.race_id(81),1,'synthetic', 'sha256:'||repeat('a',64),repeat('a',64),'{}',1,3,now()-interval '2 days',now()-interval '1 day',pg_temp.race_id(11),pg_temp.race_id(312),repeat('a',64),pg_temp.race_id(313) from race_instantly;
   insert into app.scoped_sending_grant_members(grant_id,campaign_membership_id,contact_method_id,contact_value)
   values(pg_temp.race_id(311),pg_temp.race_id(119),pg_temp.race_id(209),'email-${prefix}-108@example.test');reset role;commit;`);
    const emailPid = await backendPid(right);
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    let pendingEmail: Promise<Record<string, unknown>> | undefined;
    try {
      // Hold the real admission prefix. The scoped email door must wait on the
      // role advisory before taking the campaign row required by this admission.
      await owner.query(
        "select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||$1::text,0))",
        [id(31)],
      );
      await owner.query(
        "select 1 from app.companies where id=$1 for no key update",
        [id(21)],
      );

      pendingEmail = release(right, id, 119);
      void pendingEmail.catch(() => undefined);
      await blocked(observer, emailPid, "advisory");
      assert.equal(
        (await admit(owner, id(118), randomUUID())).outcome,
        "admitted",
      );
      await owner.query("commit");
      assert.equal((await pendingEmail).outcome, "send_check_unavailable");
      console.log(
        "LinkedIn admission concurrency: check=scoped-email-ordering passed.",
      );
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      await pendingEmail?.catch(() => undefined);
      throw error;
    }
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
export async function verifyLocalLinkedInAdmissionConcurrency(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new Error(failureMessage);
  try {
    currentCheck = "quiescent-local-runtime";
    await requireAvailableLocalPorts([3_000, 3_001, 3_102, 3_120, 8_288]);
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
export function parseLinkedInAdmissionConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return (
    arguments_.length === 2 &&
    new Set(arguments_).size === 2 &&
    arguments_.includes("--database-port=54322") &&
    arguments_.includes("--confirm-disposable-local")
  );
}
export async function runLocalLinkedInAdmissionConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseLinkedInAdmissionConcurrencyArguments(arguments_)) {
    console.error(
      "Usage: pnpm test:linkedin-admission-concurrency-foundation --database-port=54322 --confirm-disposable-local",
    );
    return 2;
  }
  try {
    await verifyLocalLinkedInAdmissionConcurrency();
    console.log("Local LinkedIn admission concurrency verification passed.");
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
    const object =
      typeof error === "object" &&
      error !== null &&
      "message" in error &&
      typeof error.message === "string"
        ? /^permission denied for (?:table|schema|function|sequence) ([a-z_]+)(?:\([a-z, ]*\))?$/u.exec(
            error.message,
          )?.[1]
        : undefined;
    console.error(
      `${failureMessage} check=${currentCheck} code=${code} object=${object ?? "unavailable"}`,
    );
    return 1;
  }
}
const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalLinkedInAdmissionConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
