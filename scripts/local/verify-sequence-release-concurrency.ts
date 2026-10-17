import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import { Client } from "pg";

type Fixture = Readonly<{
  authId: string;
  memberId: string;
  companyId: string;
  roleId: string;
  brainId: string;
  brainVersionId: string;
  domainId: string;
  inboxId: string;
  connectionId: string;
  campaignId: string;
  versionId: string;
  mappingId: string;
  providerCampaignId: string;
  transitionId: string;
  serializationTransitionId: string;
  serializationId: string;
  publicationId: string;
  policyDay: string;
  people: readonly Readonly<{
    personId: string;
    contactId: string;
    candidacyId: string;
    membershipId: string;
    email: string;
  }>[];
}>;

type ReleaseRow = Readonly<{
  outcome: string;
  batch_id: string | null;
  released_count: number | null;
}>;

function client(url: string, name: string): Client {
  return new Client({
    connectionString: url,
    application_name: name,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}

async function pid(connection: Client): Promise<number> {
  const result = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  const value = result.rows[0]?.pid;
  if (value === undefined) assert.fail("backend pid was not returned");
  return value;
}

async function requireBlockedBy(
  owner: Client,
  blockedPid: number,
  blockerPid: number,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  let delay = 10;
  while (Date.now() < deadline) {
    const result = await owner.query<{ blocked: boolean }>(
      `select $2::integer = any(pg_blocking_pids($1::integer)) as blocked`,
      [blockedPid, blockerPid],
    );
    if (result.rows[0]?.blocked === true) return;
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 100);
  }
  assert.fail("release transaction was not blocked by the expected writer");
}

async function seed(
  owner: Client,
  connectionId: string,
  candidateCount: number,
  allowance = 10,
): Promise<Fixture> {
  const now = new Date();
  const policyDay = now.toISOString().slice(0, 10);
  const fixture: Fixture = {
    authId: randomUUID(),
    memberId: randomUUID(),
    companyId: randomUUID(),
    roleId: randomUUID(),
    brainId: randomUUID(),
    brainVersionId: randomUUID(),
    domainId: randomUUID(),
    inboxId: randomUUID(),
    connectionId,
    campaignId: randomUUID(),
    versionId: randomUUID(),
    mappingId: randomUUID(),
    providerCampaignId: randomUUID(),
    transitionId: randomUUID(),
    serializationTransitionId: randomUUID(),
    serializationId: randomUUID(),
    publicationId: randomUUID(),
    policyDay,
    people: Array.from({ length: candidateCount }, () => ({
      personId: randomUUID(),
      contactId: randomUUID(),
      candidacyId: randomUUID(),
      membershipId: randomUUID(),
      email: `m10-race-${randomUUID()}@example.test`,
    })),
  };
  const snapshot = {
    schemaVersion: 1,
    readiness: {
      minimumWarmupHours: 336,
      minimumHealthScore: 80,
      inboxDailySendCap: 30,
    },
    dayPolicy: {
      dailyCap: 30,
      rampStart: 10,
      rampIncrement: 4,
      rampRestartDays: 7,
      timeZone: "UTC",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      windowStartMinute: 0,
      windowEndMinute: 1439,
    },
    releaseIntervalMinutes: 30,
    bounceRateHalt: 0.02,
    complaintRateHalt: 0.001,
    rateMinimumSends: 50,
  };

  await owner.query("reset role");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      fixture.authId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name) values($1,$2,$3,'Synthetic M10 race member')",
      [fixture.memberId, fixture.authId, `${fixture.memberId}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1,'Synthetic M10 race Company',$2,'UTC',$3)",
      [fixture.companyId, `m10-race-${fixture.companyId}`, fixture.memberId],
    );
    await owner.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1,$2,'Synthetic M10 race Role','active','UTC',$3)",
      [fixture.roleId, fixture.companyId, fixture.memberId],
    );
    await owner.query("insert into app.role_brains(id,role_id) values($1,$2)", [
      fixture.brainId,
      fixture.roleId,
    ]);
    await owner.query(
      "insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values($1,$2,1,'human_edit',1,$3,'{}',$4)",
      [fixture.brainVersionId, fixture.brainId, randomUUID(), fixture.memberId],
    );
    await owner.query(
      "update app.role_brains set current_version_id=$2,latest_approved_version_id=$2 where id=$1",
      [fixture.brainId, fixture.brainVersionId],
    );
    await owner.query(
      "insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,provisioning_started_at,created_by_member_id) values($1,$2,$3,$4,'warming',now()-interval '30 days',now()-interval '29 days',$5)",
      [
        fixture.domainId,
        fixture.companyId,
        fixture.roleId,
        `m10-${fixture.domainId}.example`,
        fixture.memberId,
      ],
    );
    await owner.query(
      "insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at) values($1,'instantly','global','global',null,'Synthetic M10 provider','connected','{}','{}',now()) on conflict(id) do nothing",
      [fixture.connectionId],
    );
    await owner.query(
      "insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,provider_connection_id) values($1,$2,$3,'sam',$4,'Sam','Fixture','Head of Talent','ready',true,now()-interval '500 hours',99,$5)",
      [
        fixture.inboxId,
        fixture.domainId,
        fixture.companyId,
        `sam@${fixture.domainId}.example`,
        fixture.connectionId,
      ],
    );
    await owner.query(
      "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1,$2,$3,$4)",
      [fixture.campaignId, fixture.companyId, fixture.roleId, fixture.memberId],
    );
    await owner.query(
      "insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values($1,$2,$3,1,1,$4,'cpl_edited',repeat('a',64))",
      [
        fixture.versionId,
        fixture.campaignId,
        fixture.companyId,
        fixture.memberId,
      ],
    );
    await owner.query(
      "insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values($1,1,0,'Synthetic subject','<p>Synthetic opening.</p>','[]'),($1,2,3,null,'<p>Synthetic follow-up.</p>','[]')",
      [fixture.versionId],
    );
    await owner.query(
      "insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at) values($1,$2,'campaign','provider_campaign',$3,$4,'{}',now())",
      [
        fixture.mappingId,
        fixture.connectionId,
        fixture.providerCampaignId,
        `external-${fixture.providerCampaignId}`,
      ],
    );
    await owner.query(
      "insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id,provider_mapping_id,launch_state,serialized_version_id,serialized_at,desired_generation,desired_state,observed_generation,observed_state) values($1,$2,$3,$4,$5,$6,$7,'live',$8,now(),1,'active',1,'active')",
      [
        fixture.providerCampaignId,
        fixture.campaignId,
        fixture.roleId,
        fixture.companyId,
        fixture.inboxId,
        fixture.connectionId,
        fixture.mappingId,
        fixture.versionId,
      ],
    );
    await owner.query(
      "insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day,sent_count) values($1,$2,$3,$4,'UTC',date_trunc('day',now()),date_trunc('day',now())+interval '23 hours 59 minutes',$5,1,0)",
      [
        fixture.companyId,
        fixture.inboxId,
        fixture.policyDay,
        snapshot,
        allowance,
      ],
    );
    await owner.query(
      "insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,ledger_day,settled_at) values($1,$2,$3,$4,$5,'authorize_day','verify_day','done',1,repeat('c',64),'{\"schemaVersion\":1}',$6,now())",
      [
        fixture.transitionId,
        fixture.providerCampaignId,
        fixture.campaignId,
        fixture.roleId,
        fixture.companyId,
        fixture.policyDay,
      ],
    );
    await owner.query(
      "insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at) values($1,$2,$3,$4,$5,'resume','serialise','done',1,repeat('b',64),'{\"schemaVersion\":1}',now())",
      [
        fixture.serializationTransitionId,
        fixture.providerCampaignId,
        fixture.campaignId,
        fixture.roleId,
        fixture.companyId,
      ],
    );
    await owner.query(
      "insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,requested_at,acknowledged_at) values($1,$2,$3,$4,$5,repeat('d',64),'[]',1,now(),now())",
      [
        fixture.serializationId,
        fixture.providerCampaignId,
        fixture.campaignId,
        fixture.serializationTransitionId,
        fixture.versionId,
      ],
    );
    await owner.query(
      "update app.provider_campaigns set authorization_state='confirmed',authorized_ledger_day=$2,authorized_transition_id=$3,confirmed_daily_limit=$4,confirmed_window_start_at=date_trunc('day',now()),confirmed_window_end_at=date_trunc('day',now())+interval '23 hours 59 minutes',authorization_confirmed_at=now() where id=$1",
      [
        fixture.providerCampaignId,
        fixture.policyDay,
        fixture.transitionId,
        allowance,
      ],
    );
    await owner.query(
      "update app.campaigns set current_version_id=$2,client_reviewed_version_id=$2,client_reviewed_by_member_id=$3,client_reviewed_at=now(),status='launched',launched_at=now(),launched_version_id=$2 where id=$1",
      [fixture.campaignId, fixture.versionId, fixture.memberId],
    );
    await owner.query(
      "insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash,excluded_json) values($1,$2,$3,$4,$5,now(),repeat('e',64),'{\"schemaVersion\":1,\"excluded\":[]}')",
      [
        fixture.publicationId,
        fixture.campaignId,
        fixture.versionId,
        fixture.memberId,
        `m10-race-${fixture.publicationId}`,
      ],
    );
    for (const person of fixture.people) {
      await owner.query(
        "insert into app.people(id,first_name,last_name,full_name) values($1,'Race','Candidate','Race Candidate')",
        [person.personId],
      );
      await owner.query(
        "insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at) values($1,$2,'email','personal',$3,$3,'verified',now(),now(),now())",
        [person.contactId, person.personId, person.email],
      );
      const eventId = randomUUID();
      await owner.query(
        "insert into app.candidacies(id,role_id,person_id,current_pipeline_state,current_state_event_id,surfaced_at) values($1,$2,$3,'surfaced',$4,now())",
        [person.candidacyId, fixture.roleId, person.personId, eventId],
      );
      await owner.query(
        "insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,company_id,from_state,to_state,actor_kind,source_type,occurred_at) values($1,$2,1,$3,$4,null,'surfaced','system','m10_race_fixture',now())",
        [eventId, person.candidacyId, fixture.roleId, fixture.companyId],
      );
      await owner.query(
        "select outcome from private.transition_candidate($1,'cpl_approved','member',$2,null,null,null,'review_action',null,null,null,now(),null,null,null)",
        [person.candidacyId, fixture.memberId],
      );
      await owner.query(
        "insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,selected_contact_method_id,published_at) values($1,$2,$3,$4,$5,$6,$7,'email_eligible',$8,now()-interval '10 minutes')",
        [
          person.membershipId,
          fixture.campaignId,
          fixture.versionId,
          fixture.publicationId,
          person.candidacyId,
          fixture.roleId,
          person.personId,
          person.contactId,
        ],
      );
      await owner.query(
        "select outcome from private.transition_candidate($1,'published','member',$2,null,null,null,'campaign_membership',$3,null,null,now(),null,null,null)",
        [person.candidacyId, fixture.memberId, person.membershipId],
      );
    }
    await owner.query("commit");
    return fixture;
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}

async function verifyMailboxIdentity(
  owner: Client,
  worker: Client,
  fixture: Fixture,
): Promise<void> {
  // A synthetic provider account readback uses the same worker-only identity
  // recorder as reconciliation. Warm-up readiness alone is not identity proof.
  await worker.query("select private.record_sending_inbox_provisioned($1,$2)", [
    fixture.inboxId,
    `sam@${fixture.domainId}.example`,
  ]);
  const mailbox = await owner.query<{
    identity_revision: string;
    provider_mapping_id: string;
  }>(
    "select identity_revision::text,provider_mapping_id from app.sending_inboxes where id=$1",
    [fixture.inboxId],
  );
  const identity = await worker.query<{ status: string }>(
    "select private.record_sending_mailbox_identity_observation($1,$2,$3,$4,'Sam','Fixture',clock_timestamp()) as status",
    [
      fixture.inboxId,
      mailbox.rows[0]!.identity_revision,
      mailbox.rows[0]!.provider_mapping_id,
      `sam@${fixture.domainId}.example`,
    ],
  );
  assert.equal(identity.rows[0]?.status, "verified");
}

async function release(
  connection: Client,
  fixture: Fixture,
  memberIds: readonly string[],
  runId: string,
  slot: string,
): Promise<ReleaseRow> {
  const result = await connection.query<ReleaseRow>(
    "select outcome,batch_id,released_count from private.release_members($1,$2,$3::uuid[],$4,$5,$6)",
    [
      fixture.inboxId,
      fixture.providerCampaignId,
      memberIds,
      runId,
      slot,
      randomUUID(),
    ],
  );
  assert.equal(result.rows.length, 1);
  return result.rows[0]!;
}

async function prepareBounceEvidence(
  owner: Client,
  worker: Client,
  fixture: Fixture,
): Promise<
  Readonly<{
    contactId: string;
    deliveryId: string;
    membershipId: string;
    observedAt: string;
  }>
> {
  const candidate = fixture.people[0]!;
  const initial = await release(
    worker,
    fixture,
    [candidate.membershipId],
    randomUUID(),
    "invalidation-setup",
  );
  assert.equal(initial.outcome, "released");
  const enrollment = await owner.query<{ id: string }>(
    "select id from app.sequence_enrollments where release_batch_id=$1",
    [initial.batch_id],
  );
  const enrollmentId = enrollment.rows[0]!.id;
  await worker.query(
    "select outcome from private.settle_pending_enrollments($1::uuid,'per_item_response',true,jsonb_build_array(jsonb_build_object('sequenceEnrollmentId',$2::text,'outcome','accepted','providerLeadId',$3::text,'connectionId',$4::text,'providerCampaignId',$5::text,'sendingInboxId',$6::text,'normalizedEmail',$7::text)),$8::uuid)",
    [
      initial.batch_id,
      enrollmentId,
      `lead-${enrollmentId}`,
      fixture.connectionId,
      fixture.providerCampaignId,
      fixture.inboxId,
      candidate.email,
      randomUUID(),
    ],
  );
  const execution = await owner.query<{ id: string }>(
    "select id from app.sequence_step_executions where sequence_enrollment_id=$1 order by scheduled_for limit 1",
    [enrollmentId],
  );
  const conversationId = randomUUID();
  const messageId = randomUUID();
  const deliveryId = randomUUID();
  const observedAt = new Date().toISOString();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,provider_connection_id,status) values($1,$2,$3,$4,$5,'email',$6,'open')",
    [
      conversationId,
      fixture.companyId,
      fixture.roleId,
      candidate.candidacyId,
      fixture.campaignId,
      fixture.connectionId,
    ],
  );
  await owner.query(
    "insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,sender_sending_inbox_id,sender_provider_connection_id,body_text,provider_connection_id,delivery_status,sent_at,occurred_at) values($1,$2,$3,$4,$5,$6,'email','outbound','provider',$7,$8,'Synthetic sent message',$8,'sent',now(),now())",
    [
      messageId,
      conversationId,
      fixture.companyId,
      fixture.roleId,
      candidate.candidacyId,
      candidate.personId,
      fixture.inboxId,
      fixture.connectionId,
    ],
  );
  await owner.query(
    "update app.sequence_step_executions set status='sent',message_id=$2,sent_at=now() where id=$1",
    [execution.rows[0]!.id, messageId],
  );
  await owner.query(
    "insert into app.message_delivery_events(id,message_id,status,provider_connection_id,failure_code,occurred_at) values($1,$2,'bounced',$3,'hard_bounce',$4)",
    [deliveryId, messageId, fixture.connectionId, observedAt],
  );
  await owner.query(
    "update app.sequence_enrollments set status='completed_no_response',completed_at=now() where id=$1",
    [enrollmentId],
  );
  await owner.query(
    "update app.campaign_memberships set status='email_eligible' where id=$1",
    [candidate.membershipId],
  );
  await owner.query("commit");
  return Object.freeze({
    contactId: candidate.contactId,
    deliveryId,
    membershipId: candidate.membershipId,
    observedAt,
  });
}

async function prepareBounceObservation(
  owner: Client,
  worker: Client,
  fixture: Fixture,
): Promise<string> {
  const candidate = fixture.people[0]!;
  const released = await release(
    worker,
    fixture,
    [candidate.membershipId],
    randomUUID(),
    "bounce-lock-order",
  );
  assert.equal(released.outcome, "released");
  assert.ok(released.batch_id);
  const enrollment = await owner.query<{ id: string }>(
    "select id from app.sequence_enrollments where release_batch_id=$1",
    [released.batch_id],
  );
  const enrollmentId = enrollment.rows[0]!.id;
  await worker.query(
    "select outcome from private.settle_pending_enrollments($1::uuid,'per_item_response',true,jsonb_build_array(jsonb_build_object('sequenceEnrollmentId',$2::text,'outcome','accepted','providerLeadId',$3::text,'connectionId',$4::text,'providerCampaignId',$5::text,'sendingInboxId',$6::text,'normalizedEmail',$7::text)),$8::uuid)",
    [
      released.batch_id,
      enrollmentId,
      `lead-${enrollmentId}`,
      fixture.connectionId,
      fixture.providerCampaignId,
      fixture.inboxId,
      candidate.email,
      randomUUID(),
    ],
  );
  const execution = await owner.query<{ id: string }>(
    "select id from app.sequence_step_executions where sequence_enrollment_id=$1 order by id limit 1",
    [enrollmentId],
  );
  const evidenceHash = createHash("sha256")
    .update(`bounce-lock-order:${randomUUID()}`)
    .digest("hex");
  const observation = await worker.query<{ observation_id: string }>(
    `select observation_id from private.record_sending_observation(
       $1::uuid,'hard_bounce','reconcile',null,'campaign',$2,now(),null,$3,
       $4::uuid,null,$5::uuid,null,$2,$6,$7,$4::uuid)`,
    [
      fixture.connectionId,
      `external-${fixture.providerCampaignId}`,
      evidenceHash,
      enrollmentId,
      randomUUID(),
      `sam@${fixture.domainId}.example`,
      candidate.email,
    ],
  );
  const observationId = observation.rows[0]!.observation_id;
  const settled = await worker.query<{ outcome: string }>(
    "select outcome from private.settle_sending_observation_attribution($1,$2,$3,null,null,null,null,now())",
    [observationId, execution.rows[0]!.id, fixture.versionId],
  );
  assert.equal(settled.rows[0]?.outcome, "settled");
  return observationId;
}

async function recordBounce(
  worker: Client,
  observationId: string,
): Promise<string> {
  const result = await worker.query<{ outcome: string }>(
    "select outcome from private.record_hard_bounce($1,$2)",
    [observationId, randomUUID()],
  );
  return result.rows[0]!.outcome;
}

export async function verifySequenceReleaseConcurrency(
  ownerUrl: string,
  webUrl: string,
  workerUrl: string,
  cleanup = true,
): Promise<void> {
  const owner = client(ownerUrl, "m10_release_owner");
  const first = client(workerUrl, "m10_release_first");
  const second = client(workerUrl, "m10_release_second");
  const web = client(webUrl, "m10_release_suppression");
  const reassign = client(ownerUrl, "m10_bounce_reassign");
  await Promise.all([
    owner.connect(),
    first.connect(),
    second.connect(),
    web.connect(),
    reassign.connect(),
  ]);
  const [firstPid, secondPid, webPid, reassignPid] = await Promise.all([
    pid(first),
    pid(second),
    pid(web),
    pid(reassign),
  ]);
  const fixtures: Fixture[] = [];
  const connectionId = randomUUID();
  try {
    const ledger = await seed(owner, connectionId, 4, 2);
    fixtures.push(ledger);
    await verifyMailboxIdentity(owner, first, ledger);
    await first.query("begin");
    const won = await release(
      first,
      ledger,
      ledger.people.slice(0, 2).map((row) => row.membershipId),
      randomUUID(),
      "ledger-a",
    );
    assert.equal(won.outcome, "released");
    const blocked = release(
      second,
      ledger,
      ledger.people.slice(2).map((row) => row.membershipId),
      randomUUID(),
      "ledger-b",
    );
    await requireBlockedBy(owner, secondPid, firstPid);
    await first.query("commit");
    assert.equal((await blocked).outcome, "no_capacity");
    const ledgerCount = await owner.query<{ released_count: number }>(
      "select released_count from app.mailbox_send_ledger where sending_inbox_id=$1 and policy_day=$2",
      [ledger.inboxId, ledger.policyDay],
    );
    assert.equal(ledgerCount.rows[0]?.released_count, 2);

    const replay = await seed(owner, connectionId, 1);
    fixtures.push(replay);
    await verifyMailboxIdentity(owner, first, replay);
    const replayRun = randomUUID();
    await first.query("begin");
    const original = await release(
      first,
      replay,
      [replay.people[0]!.membershipId],
      replayRun,
      "replay",
    );
    const replayed = release(
      second,
      replay,
      [replay.people[0]!.membershipId],
      replayRun,
      "replay",
    );
    await requireBlockedBy(owner, secondPid, firstPid);
    await first.query("commit");
    const replayResult = await replayed;
    assert.equal(original.outcome, "released");
    assert.equal(replayResult.outcome, "replayed");
    assert.equal(replayResult.batch_id, original.batch_id);

    const suppression = await seed(owner, connectionId, 1);
    fixtures.push(suppression);
    await verifyMailboxIdentity(owner, first, suppression);
    const suppressed = suppression.people[0]!;
    await web.query("begin");
    const suppressionResult = await web.query<{ outcome: string }>(
      "select outcome from private.apply_company_suppression($1,$2,$3,'Synthetic race Person','manual','manual',$4::jsonb,now(),$5)",
      [
        suppression.memberId,
        suppression.authId,
        suppression.companyId,
        JSON.stringify([
          {
            kind: "email",
            rawValue: suppressed.email,
            normalizedValue: suppressed.email,
          },
        ]),
        randomUUID(),
      ],
    );
    assert.equal(suppressionResult.rows[0]?.outcome, "created");
    const suppressedRelease = release(
      first,
      suppression,
      [suppressed.membershipId],
      randomUUID(),
      "suppression",
    );
    await requireBlockedBy(owner, firstPid, webPid);
    await web.query("commit");
    assert.equal((await suppressedRelease).outcome, "nothing_released");

    const releaseBeforeSuppression = await seed(owner, connectionId, 1);
    fixtures.push(releaseBeforeSuppression);
    await verifyMailboxIdentity(owner, first, releaseBeforeSuppression);
    const releaseBeforeSuppressionPerson = releaseBeforeSuppression.people[0]!;
    await first.query("begin");
    const releaseBeforeSuppressionResult = await release(
      first,
      releaseBeforeSuppression,
      [releaseBeforeSuppressionPerson.membershipId],
      randomUUID(),
      "release-before-suppression",
    );
    assert.equal(releaseBeforeSuppressionResult.outcome, "released");
    const blockedSuppression = web.query<{ outcome: string }>(
      "select outcome from private.apply_company_suppression($1,$2,$3,'Synthetic reverse race Person','manual','manual',$4::jsonb,now(),$5)",
      [
        releaseBeforeSuppression.memberId,
        releaseBeforeSuppression.authId,
        releaseBeforeSuppression.companyId,
        JSON.stringify([
          {
            kind: "email",
            rawValue: releaseBeforeSuppressionPerson.email,
            normalizedValue: releaseBeforeSuppressionPerson.email,
          },
        ]),
        randomUUID(),
      ],
    );
    await requireBlockedBy(owner, webPid, firstPid);
    await first.query("commit");
    assert.equal((await blockedSuppression).rows[0]?.outcome, "created");

    const suppressionBeforeBounce = await seed(owner, connectionId, 1);
    fixtures.push(suppressionBeforeBounce);
    await verifyMailboxIdentity(owner, first, suppressionBeforeBounce);
    const suppressionBeforeBouncePerson = suppressionBeforeBounce.people[0]!;
    const suppressionBeforeBounceObservation = await prepareBounceObservation(
      owner,
      first,
      suppressionBeforeBounce,
    );
    await web.query("begin");
    const suppressionBeforeBounceResult = await web.query<{ outcome: string }>(
      "select outcome from private.apply_company_suppression($1,$2,$3,'Synthetic bounce race Person','manual','manual',$4::jsonb,now(),$5)",
      [
        suppressionBeforeBounce.memberId,
        suppressionBeforeBounce.authId,
        suppressionBeforeBounce.companyId,
        JSON.stringify([
          {
            kind: "email",
            rawValue: suppressionBeforeBouncePerson.email,
            normalizedValue: suppressionBeforeBouncePerson.email,
          },
        ]),
        randomUUID(),
      ],
    );
    assert.equal(suppressionBeforeBounceResult.rows[0]?.outcome, "created");
    const blockedBounce = recordBounce(
      second,
      suppressionBeforeBounceObservation,
    );
    await requireBlockedBy(owner, secondPid, webPid);
    await web.query("commit");
    assert.equal(await blockedBounce, "recorded");

    const bounceBeforeSuppression = await seed(owner, connectionId, 1);
    fixtures.push(bounceBeforeSuppression);
    await verifyMailboxIdentity(owner, first, bounceBeforeSuppression);
    const bounceBeforeSuppressionPerson = bounceBeforeSuppression.people[0]!;
    const bounceBeforeSuppressionObservation = await prepareBounceObservation(
      owner,
      first,
      bounceBeforeSuppression,
    );
    await second.query("begin");
    assert.equal(
      await recordBounce(second, bounceBeforeSuppressionObservation),
      "recorded",
    );
    const suppressionAfterBounce = web.query<{ outcome: string }>(
      "select outcome from private.apply_company_suppression($1,$2,$3,'Synthetic reverse bounce race Person','manual','manual',$4::jsonb,now(),$5)",
      [
        bounceBeforeSuppression.memberId,
        bounceBeforeSuppression.authId,
        bounceBeforeSuppression.companyId,
        JSON.stringify([
          {
            kind: "email",
            rawValue: bounceBeforeSuppressionPerson.email,
            normalizedValue: bounceBeforeSuppressionPerson.email,
          },
        ]),
        randomUUID(),
      ],
    );
    await requireBlockedBy(owner, webPid, secondPid);
    await second.query("commit");
    assert.equal((await suppressionAfterBounce).rows[0]?.outcome, "created");

    // A real invalidation race is assembled from persisted outbound evidence.
    const invalidation = await seed(owner, connectionId, 1);
    fixtures.push(invalidation);
    await verifyMailboxIdentity(owner, first, invalidation);
    const invalidationEvidence = await prepareBounceEvidence(
      owner,
      first,
      invalidation,
    );
    await second.query("begin");
    const invalidationResult = await second.query<{
      result: { outcome: string };
    }>(
      "select private.invalidate_contact_method_for_bounce($1,$2,$3,$4,$5) as result",
      [
        invalidationEvidence.contactId,
        invalidationEvidence.membershipId,
        invalidationEvidence.observedAt,
        invalidationEvidence.deliveryId,
        randomUUID(),
      ],
    );
    assert.equal(invalidationResult.rows[0]?.result.outcome, "invalidated");
    const invalidatedRelease = release(
      first,
      invalidation,
      [invalidationEvidence.membershipId],
      randomUUID(),
      "invalidation",
    );
    await requireBlockedBy(owner, firstPid, secondPid);
    await second.query("commit");
    assert.equal((await invalidatedRelease).outcome, "nothing_released");

    const releaseBeforeInvalidation = await seed(owner, connectionId, 1);
    fixtures.push(releaseBeforeInvalidation);
    await verifyMailboxIdentity(owner, first, releaseBeforeInvalidation);
    const reverseInvalidationEvidence = await prepareBounceEvidence(
      owner,
      first,
      releaseBeforeInvalidation,
    );
    await first.query("begin");
    const reverseInvalidationRelease = await release(
      first,
      releaseBeforeInvalidation,
      [reverseInvalidationEvidence.membershipId],
      randomUUID(),
      "release-before-invalidation",
    );
    // Historical address ownership now refuses a new enrollment even for the
    // same Person. The refused release still holds the Person lock until this
    // transaction commits, so invalidation must wait behind it.
    assert.equal(reverseInvalidationRelease.outcome, "nothing_released");
    const blockedInvalidation = second.query<{ result: { outcome: string } }>(
      "select private.invalidate_contact_method_for_bounce($1,$2,$3,$4,$5) as result",
      [
        reverseInvalidationEvidence.contactId,
        reverseInvalidationEvidence.membershipId,
        reverseInvalidationEvidence.observedAt,
        reverseInvalidationEvidence.deliveryId,
        randomUUID(),
      ],
    );
    await requireBlockedBy(owner, secondPid, firstPid);
    await first.query("commit");
    assert.equal(
      (await blockedInvalidation).rows[0]?.result.outcome,
      "invalidated",
    );

    // This fixture simulates the mandatory SND-16 reassignment protocol; no
    // production reassignment command exists here. Commit a same-address
    // successor while bounce waits on the shared membership/channel lock, then
    // prove bounce re-discovers and halts it instead of using a pre-lock snapshot.
    const reassignment = await seed(owner, connectionId, 1);
    fixtures.push(reassignment);
    await verifyMailboxIdentity(owner, first, reassignment);
    const reassignmentObservation = await prepareBounceObservation(
      owner,
      first,
      reassignment,
    );
    const predecessor = await owner.query<{
      campaign_membership_id: string;
      id: string;
    }>(
      "select id,campaign_membership_id from app.sequence_enrollments where company_id=$1 order by created_at desc,id desc limit 1",
      [reassignment.companyId],
    );
    const predecessorId = predecessor.rows[0]!.id;
    const membershipId = predecessor.rows[0]!.campaign_membership_id;
    const successorId = randomUUID();
    await reassign.query("begin");
    await reassign.query("set local role provena_migrator");
    await reassign.query(
      "select 1 from app.campaign_memberships where id=$1 for share",
      [membershipId],
    );
    await reassign.query(
      "select private.lock_sequence_membership_channel($1::uuid,'email')",
      [membershipId],
    );
    await reassign.query(
      "update app.sequence_enrollments set status='stopped',stop_reason='reassigned',completed_at=now(),updated_at=now() where id=$1",
      [predecessorId],
    );
    await reassign.query(
      `insert into app.sequence_enrollments(
         id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
         channel,contact_method_id,status,provider_connection_id,company_id,
         sending_inbox_id,enrolled_at,idempotency_key,reassigned_from_enrollment_id)
       select $1,id_campaign.campaign_membership_id,id_campaign.campaign_version_id,
         id_campaign.candidacy_id,id_campaign.person_id,id_campaign.channel,
         id_campaign.contact_method_id,'active',id_campaign.provider_connection_id,
         id_campaign.company_id,id_campaign.sending_inbox_id,now(),$2,id_campaign.id
       from app.sequence_enrollments as id_campaign where id_campaign.id=$3`,
      [successorId, `reassign-race:${successorId}`, predecessorId],
    );
    await reassign.query(
      `insert into app.sequence_step_executions(
         sequence_enrollment_id,campaign_version_id,provider_connection_id,
         channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
       select $1,predecessor.campaign_version_id,predecessor.provider_connection_id,
         predecessor.channel,predecessor.candidacy_id,step_row.id,'scheduled',
         now()+step_row.day_offset*interval '1 day',1
       from app.sequence_enrollments as predecessor
       inner join app.campaign_steps as step_row
         on step_row.campaign_version_id=predecessor.campaign_version_id
       where predecessor.id=$2`,
      [successorId, predecessorId],
    );
    const bounceBehindReassign = recordBounce(second, reassignmentObservation);
    await requireBlockedBy(owner, secondPid, reassignPid);
    await reassign.query("commit");
    assert.equal(await bounceBehindReassign, "recorded");
    const successor = await owner.query<{
      cancelled: number;
      status: string;
    }>(
      `select enrollment.status::text as status,
         count(*) filter(where execution.status='cancelled')::integer as cancelled
       from app.sequence_enrollments as enrollment
       inner join app.sequence_step_executions as execution
         on execution.sequence_enrollment_id=enrollment.id
       where enrollment.id=$1 group by enrollment.status`,
      [successorId],
    );
    assert.equal(successor.rows[0]?.status, "bounced");
    assert.equal(successor.rows[0]?.cancelled, 2);

    // A later replay must perform the safety projection again. This covers a
    // successor committed after the first delivery receipt already existed.
    const replaySuccessorId = randomUUID();
    await reassign.query("begin");
    await reassign.query("set local role provena_migrator");
    await reassign.query(
      "select 1 from app.campaign_memberships where id=$1 for share",
      [membershipId],
    );
    await reassign.query(
      "select private.lock_sequence_membership_channel($1::uuid,'email')",
      [membershipId],
    );
    await reassign.query(
      `insert into app.sequence_enrollments(
         id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
         channel,contact_method_id,status,provider_connection_id,company_id,
         sending_inbox_id,enrolled_at,idempotency_key,reassigned_from_enrollment_id)
       select $1,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
         channel,contact_method_id,'active',provider_connection_id,company_id,
         sending_inbox_id,now(),$2,id
       from app.sequence_enrollments where id=$3`,
      [
        replaySuccessorId,
        `reassign-replay-race:${replaySuccessorId}`,
        successorId,
      ],
    );
    await reassign.query(
      `insert into app.sequence_step_executions(
         sequence_enrollment_id,campaign_version_id,provider_connection_id,
         channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
       select $1,predecessor.campaign_version_id,predecessor.provider_connection_id,
         predecessor.channel,predecessor.candidacy_id,step_row.id,'scheduled',
         now()+step_row.day_offset*interval '1 day',1
       from app.sequence_enrollments as predecessor
       inner join app.campaign_steps as step_row
         on step_row.campaign_version_id=predecessor.campaign_version_id
       where predecessor.id=$2`,
      [replaySuccessorId, successorId],
    );
    await reassign.query("commit");
    assert.equal(
      await recordBounce(second, reassignmentObservation),
      "duplicate",
    );
    const replaySuccessor = await owner.query<{
      cancelled: number;
      status: string;
    }>(
      `select enrollment.status::text as status,
         count(*) filter(where execution.status='cancelled')::integer as cancelled
       from app.sequence_enrollments as enrollment
       inner join app.sequence_step_executions as execution
         on execution.sequence_enrollment_id=enrollment.id
       where enrollment.id=$1 group by enrollment.status`,
      [replaySuccessorId],
    );
    assert.equal(replaySuccessor.rows[0]?.status, "bounced");
    assert.equal(replaySuccessor.rows[0]?.cancelled, 2);
  } finally {
    await Promise.allSettled([
      first.query("rollback"),
      second.query("rollback"),
      web.query("rollback"),
      reassign.query("rollback"),
    ]);
    if (cleanup && fixtures.length > 0) {
      const cleanedTransitionIds: string[] = [];
      await owner.query("reset role");
      await owner.query("begin");
      await owner.query("set local session_replication_role=replica");
      await owner.query("set local role provena_migrator");
      for (const fixture of fixtures.toReversed()) {
        const company = fixture.companyId;
        const transitionIds = (
          await owner.query<{ id: string }>(
            "select id::text as id from app.enrollment_control_transitions where company_id=$1::uuid",
            [company],
          )
        ).rows.map(({ id }) => id);
        cleanedTransitionIds.push(...transitionIds);
        await owner.query(
          "delete from app.audit_events where member_id=$3::uuid or resource_id=$4::uuid or (correlation_id is not null and (resource_id in(select id from app.campaigns where company_id=$1) or resource_id=any($2::uuid[])))",
          [
            company,
            fixture.people.map((row) => row.contactId),
            fixture.memberId,
            fixture.inboxId,
          ],
        );
        await owner.query(
          "delete from app.contact_bounce_applications where person_id in(select id from app.people where id=any($1::uuid[]))",
          [fixture.people.map((row) => row.personId)],
        );
        await owner.query(
          "delete from app.message_delivery_events where message_id in(select id from app.messages where company_id=$1)",
          [company],
        );
        await owner.query(
          "delete from app.sending_observations where sequence_enrollment_id in(select id from app.sequence_enrollments where company_id=$1)",
          [company],
        );
        await owner.query(
          "delete from app.sequence_step_executions where sequence_enrollment_id in(select id from app.sequence_enrollments where company_id=$1)",
          [company],
        );
        await owner.query("delete from app.messages where company_id=$1", [
          company,
        ]);
        await owner.query(
          "delete from app.enrollment_conversations where sequence_enrollment_id in(select id from app.sequence_enrollments where company_id=$1)",
          [company],
        );
        await owner.query("delete from app.conversations where company_id=$1", [
          company,
        ]);
        await owner.query(
          "delete from app.send_execution_reservations where company_id=$1",
          [company],
        );
        await owner.query(
          "delete from app.sending_address_ownership where company_id=$1",
          [company],
        );
        await owner.query(
          "delete from app.send_release_batch_members where release_batch_id in(select id from app.send_release_batches where company_id=$1)",
          [company],
        );
        await owner.query(
          `delete from app.operator_tasks
           where dedupe_key=any(
             select unnest(array[
               'enrollment_stop_unconfirmed:'||transition_id,
               'enrollment_control_permanent:'||transition_id
             ])
             from unnest($1::uuid[]) as transition(transition_id)
           )`,
          [transitionIds],
        );
        await owner.query(
          "delete from app.operator_tasks where dedupe_key=$1",
          [`release_address_conflict:${fixture.inboxId}:${fixture.policyDay}`],
        );
        await owner.query(
          `delete from app.provider_campaign_control_requests
           where subject_kind='enrollment_control_transition'
             and subject_id=any($1::uuid[])`,
          [transitionIds],
        );
        await owner.query(
          `delete from app.idempotency_records
           where scope='provider_effect:instantly'
             and idempotency_key=any(
               select 'v1|instantly_lead_stop|'||transition_id
               from unnest($1::uuid[]) as transition(transition_id)
             )`,
          [transitionIds],
        );
        await owner.query(
          "delete from app.outbox_events where aggregate_type='enrollment_control_transition' and aggregate_id=any($1::uuid[])",
          [transitionIds],
        );
        await owner.query(
          "delete from app.enrollment_holds where source_transition_id=any($1::uuid[]) or sequence_enrollment_id in(select id from app.sequence_enrollments where company_id=$2::uuid)",
          [transitionIds, company],
        );
        await owner.query(
          "delete from app.enrollment_control_transitions where id=any($1::uuid[])",
          [transitionIds],
        );
        await owner.query(
          "delete from app.sequence_enrollments where company_id=$1",
          [company],
        );
        await owner.query(
          "delete from app.send_release_batches where company_id=$1",
          [company],
        );
        await owner.query(
          "delete from app.contact_safety_checks where company_id=$1",
          [company],
        );
        await owner.query(
          "delete from app.contact_safety_subjects where company_id=$1",
          [company],
        );
        await owner.query(
          "delete from app.company_suppression_identifiers where company_id=$1",
          [company],
        );
        await owner.query(
          "delete from app.suppression_events where suppression_id in(select id from app.company_suppressions where company_id=$1)",
          [company],
        );
        await owner.query(
          "delete from app.company_suppressions where company_id=$1",
          [company],
        );
        await owner.query(
          "delete from app.campaign_memberships where campaign_id=$1",
          [fixture.campaignId],
        );
        await owner.query(
          "delete from app.campaign_publication_batches where campaign_id=$1",
          [fixture.campaignId],
        );
        await owner.query(
          "delete from app.candidate_state_events where role_id=$1",
          [fixture.roleId],
        );
        await owner.query("delete from app.candidacies where role_id=$1", [
          fixture.roleId,
        ]);
        await owner.query(
          "delete from app.contact_methods where person_id=any($1::uuid[])",
          [fixture.people.map((row) => row.personId)],
        );
        await owner.query("delete from app.people where id=any($1::uuid[])", [
          fixture.people.map((row) => row.personId),
        ]);
        await owner.query(
          "delete from app.provider_campaign_serializations where provider_campaign_id=$1",
          [fixture.providerCampaignId],
        );
        await owner.query(
          "delete from app.provider_campaign_transitions where provider_campaign_id=$1",
          [fixture.providerCampaignId],
        );
        await owner.query("delete from app.provider_campaigns where id=$1", [
          fixture.providerCampaignId,
        ]);
        await owner.query(
          "delete from app.provider_object_mappings where provider_connection_id=$1 and internal_id=any($2::uuid[])",
          [fixture.connectionId, [fixture.providerCampaignId, fixture.inboxId]],
        );
        await owner.query(
          "delete from app.mailbox_send_ledger where sending_inbox_id=$1",
          [fixture.inboxId],
        );
        await owner.query(
          "delete from app.campaign_steps where campaign_version_id=$1",
          [fixture.versionId],
        );
        await owner.query(
          "delete from app.campaign_versions where campaign_id=$1",
          [fixture.campaignId],
        );
        await owner.query("delete from app.campaigns where id=$1", [
          fixture.campaignId,
        ]);
        await owner.query("delete from app.sending_inboxes where id=$1", [
          fixture.inboxId,
        ]);
        await owner.query("delete from app.sending_domains where id=$1", [
          fixture.domainId,
        ]);
        await owner.query(
          "delete from app.role_brain_versions where role_brain_id=$1",
          [fixture.brainId],
        );
        await owner.query("delete from app.role_brains where id=$1", [
          fixture.brainId,
        ]);
        await owner.query("delete from app.strategies where role_id=$1", [
          fixture.roleId,
        ]);
        await owner.query("delete from app.roles where id=$1", [
          fixture.roleId,
        ]);
        await owner.query(
          "delete from app.company_sending_domains where company_id=$1::uuid",
          [fixture.companyId],
        );
        await owner.query("delete from app.companies where id=$1", [
          fixture.companyId,
        ]);
        await owner.query("delete from app.members where id=$1", [
          fixture.memberId,
        ]);
        await owner.query("reset role");
        await owner.query("delete from auth.users where id=$1", [
          fixture.authId,
        ]);
        await owner.query("set local role provena_migrator");
      }
      // The shared connection belongs exclusively to this fixture set. Accepted
      // lead readbacks also append lead mappings, after the initial account and
      // campaign mappings; remove those only after every fixture is cleaned.
      await owner.query(
        "delete from app.provider_object_mappings where provider_connection_id=$1",
        [connectionId],
      );
      await owner.query("delete from app.provider_connections where id=$1", [
        connectionId,
      ]);
      await owner.query("commit");
      const fixtureResidue = await owner.query<{ count: string }>(
        `select (
          (select count(*) from app.audit_events where member_id=any($1::uuid[]) or resource_id=any($9::uuid[])) +
          (select count(*) from app.provider_connections where id=$8::uuid) +
          (select count(*) from app.provider_object_mappings where provider_connection_id=$8::uuid or internal_id=any($9::uuid[])) +
          (select count(*) from app.members where id=any($1::uuid[])) +
          (select count(*) from auth.users where id=any($2::uuid[])) +
          (select count(*) from app.companies where id=any($3::uuid[])) +
          (select count(*) from app.roles where id=any($4::uuid[])) +
          (select count(*) from app.campaigns where id=any($5::uuid[])) +
          (select count(*) from app.enrollment_control_transitions where id=any($6::uuid[])) +
          (select count(*) from app.enrollment_holds where source_transition_id=any($6::uuid[])) +
          (select count(*) from app.provider_campaign_control_requests
            where subject_kind='enrollment_control_transition' and subject_id=any($6::uuid[])) +
          (select count(*) from app.operator_tasks
            where dedupe_key=any($7::text[])) +
          (select count(*) from app.outbox_events
            where aggregate_type='enrollment_control_transition' and aggregate_id=any($6::uuid[])) +
          (select count(*) from app.sending_observations
            where sequence_enrollment_id in(select id from app.sequence_enrollments where company_id=any($3::uuid[]))) +
          (select count(*) from app.enrollment_conversations
            where sequence_enrollment_id in(select id from app.sequence_enrollments where company_id=any($3::uuid[]))) +
          (select count(*) from app.messages where company_id=any($3::uuid[])) +
          (select count(*) from app.message_delivery_events
            where message_id in(select id from app.messages where company_id=any($3::uuid[])))
        )::text as count`,
        [
          fixtures.map((fixture) => fixture.memberId),
          fixtures.map((fixture) => fixture.authId),
          fixtures.map((fixture) => fixture.companyId),
          fixtures.map((fixture) => fixture.roleId),
          fixtures.map((fixture) => fixture.campaignId),
          cleanedTransitionIds,
          fixtures.map(
            (fixture) =>
              `release_address_conflict:${fixture.inboxId}:${fixture.policyDay}`,
          ),
          connectionId,
          fixtures.map((fixture) => fixture.inboxId),
        ],
      );
      assert.equal(fixtureResidue.rows[0]?.count, "0");
    }
    await Promise.all([
      owner.end(),
      first.end(),
      second.end(),
      web.end(),
      reassign.end(),
    ]);
  }
}
