import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { Client } from "pg";

/**
 * Triage decisions that call Sending's cascades take Sending's lock order.
 *
 * Not interested suppresses the Person at the Company and linking an unmatched
 * reply runs the reply stop cascade, and both of those Sending paths expect
 * Company and Person to be held before any candidacy. Each race below holds the
 * first lock the canonical order takes, lets the Triage command queue behind
 * it, then runs the Sending writer to completion in the holding transaction.
 * Had the Triage command taken a candidacy, conversation or reply before the
 * Company, the Sending writer would wait on it and PostgreSQL would report a
 * deadlock. Two Submits, or two draft requests, on two threads of one
 * candidacy serialise on the candidacy and the second is refused by name. Not
 * interested races an open and a relabel on the Person's sibling thread in both
 * orders. A link whose unlocked discovery found no enrollment, racing a release
 * that creates one, fails as a serialization conflict instead of converting the
 * unmatched conversation in place, and its retry links into the enrollment's
 * conversation. Those later races hold no lock of their own: each command holds
 * only what it takes.
 *
 * Every race effect but the last rolls back; only synthetic fixtures remain in
 * this disposable database.
 */

const portArg = process.argv.find((value) =>
  value.startsWith("--database-port="),
);
const port = Number(portArg?.slice("--database-port=".length));
if (
  !Number.isInteger(port) ||
  port < 1_024 ||
  port > 65_535 ||
  (port !== 54_322 && !process.argv.includes("--allow-alternate-local-port")) ||
  !process.argv.includes("--confirm-disposable-local")
) {
  throw new Error(
    "Use a disposable localhost database port with --confirm-disposable-local.",
  );
}

function client(name: string): Client {
  return new Client({
    application_name: name,
    connectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`,
    connectionTimeoutMillis: 5_000,
    query_timeout: 15_000,
  });
}

type Settled<T> =
  | Readonly<{ error: null; result: T }>
  | Readonly<{ error: unknown; result: null }>;

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (result) => ({ error: null, result }),
    (error: unknown) => ({ error, result: null }),
  );
}

async function main(): Promise<void> {
  const owner = client("tri08-owner");
  const workerA = client("tri08-a");
  const workerB = client("tri08-b");
  const connectionId = randomUUID();
  const authUserId = randomUUID();
  const memberId = randomUUID();
  const correlationId = randomUUID();
  const ids = Object.fromEntries(
    [
      "company",
      "roleA",
      "roleB",
      "campaignB",
      "versionB",
      "stepB",
      "stepB2",
      "person",
      "contact",
      "candidacyA",
      "candidacyB",
      "eventA",
      "eventB",
      "publicationB",
      "membershipB",
      "domainB",
      "inboxB",
      "mappingB",
      "providerCampaignB",
      "enrollmentB",
      "observationB",
      "brainA",
      "brainVersionA",
      "threadA1",
      "threadA2",
      "replyA1",
      "replyA2",
      "unmatchedConversation",
      "unmatchedReply",
      "snapshotA",
      "roleC",
      "brainC",
      "brainVersionC",
      "domainC",
      "inboxC",
      "campaignC",
      "versionC",
      "mappingC",
      "providerCampaignC",
      "authorizeTransitionC",
      "serializeTransitionC",
      "serializationC",
      "publicationC",
      "personD",
      "contactD",
      "candidacyD",
      "eventD",
      "membershipD",
      "unmatchedConversationC",
      "unmatchedReplyC",
    ].map((key) => [key, randomUUID()]),
  ) as Readonly<Record<string, string>>;
  const leadEmail = `triage-${ids.person}@example.test`;
  const mailboxAddress = `sender@triage-${ids.domainB}.example.test`;
  const providerCampaignExternalId = `tri08-campaign-${ids.providerCampaignB}`;
  const replyOccurredAt = new Date();
  const releaseEmail = `release-${ids.personD}@example.test`;
  const releaseMailbox = `sam@release-${ids.domainC}.example.test`;
  const policyDay = replyOccurredAt.toISOString().slice(0, 10);

  await Promise.all([owner.connect(), workerA.connect(), workerB.connect()]);
  try {
    const pid = async (worker: Client): Promise<number> => {
      const value = (
        await worker.query<{ pid: number }>("select pg_backend_pid() as pid")
      ).rows[0]?.pid;
      assert.ok(value !== undefined);
      return value;
    };
    const workerAPid = await pid(workerA);
    const workerBPid = await pid(workerB);
    const waitForBlock = async (blocker: number, waiter: number) => {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const waiting = await owner.query<{ blocked: boolean }>(
          "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
          [blocker, waiter],
        );
        if (waiting.rows[0]?.blocked) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.fail("the race did not reach its row-lock checkpoint");
    };

    await owner.query(
      "grant provena_worker to postgres with inherit false, set true",
    );
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    await owner.query("begin");
    await owner.query("set constraints all deferred");
    await owner.query("insert into auth.users(id) values($1)", [authUserId]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members(id,auth_user_id,email,display_name)
       values($1,$2,$3,'TRI08 concurrency')`,
      [memberId, authUserId, `tri08-${memberId}@example.test`],
    );
    await owner.query(
      `insert into app.provider_connections(id,provider,scope_type,scope_key,
       display_name,status,connected_at,config_json,capabilities_json,
       created_by_member_id)
       values($1,'instantly','workspace',$2,'TRI08 concurrency','connected',now(),
       '{}','{}',$3)`,
      [connectionId, `tri08-${connectionId}`, memberId],
    );
    await owner.query(
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,'TRI08 lock order',$2,'UTC',$3)`,
      [ids.company, `tri08-lock-${ids.company}`, memberId],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
       values($1,$3,'TRI08 thread role','active','UTC',$4),
             ($2,$3,'TRI08 sending role','active','UTC',$4)`,
      [ids.roleA, ids.roleB, ids.company, memberId],
    );
    await owner.query(
      `insert into app.role_brains(id,role_id,current_version_id,latest_approved_version_id)
       values($1,$2,$3,$3)`,
      [ids.brainA, ids.roleA, ids.brainVersionA],
    );
    await owner.query(
      `insert into app.role_brain_versions(id,role_brain_id,version_number,source,
       schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values($1,$2,1,'human_edit',1,repeat('e',64),'{}',$3)`,
      [ids.brainVersionA, ids.brainA, memberId],
    );
    await owner.query(
      `insert into app.campaigns(id,company_id,role_id,created_by_member_id)
       values($1,$2,$3,$4)`,
      [ids.campaignB, ids.company, ids.roleB, memberId],
    );
    await owner.query(
      `insert into app.campaign_versions(id,campaign_id,company_id,version_number,
       schema_version,created_by_member_id,origin,content_hash)
       values($1,$2,$3,1,1,$4,'cpl_edited',repeat('a',64))`,
      [ids.versionB, ids.campaignB, ids.company, memberId],
    );
    await owner.query(
      `insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
       subject_template,body_template,template_variables_json)
       values($1,$3,1,0,'Synthetic','<p>Synthetic.</p>','[]'),
             ($2,$3,2,2,null,'<p>Follow up.</p>','[]')`,
      [ids.stepB, ids.stepB2, ids.versionB],
    );
    await owner.query(
      "update app.campaigns set current_version_id=$2 where id=$1",
      [ids.campaignB, ids.versionB],
    );
    await owner.query(
      "insert into app.people(id,full_name) values($1,'TRI08 lock person')",
      [ids.person],
    );
    await owner.query(
      `insert into app.contact_methods(id,person_id,kind,classification,value,
       normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
       values($1,$2,'email','personal',$3,$3,'verified',now(),now(),now())`,
      [ids.contact, ids.person, leadEmail],
    );
    await owner.query(
      `insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at)
       values($1,$2,$3,$4,now()),($5,$6,$3,$7,now())`,
      [
        ids.candidacyA,
        ids.roleA,
        ids.person,
        ids.eventA,
        ids.candidacyB,
        ids.roleB,
        ids.eventB,
      ],
    );
    await owner.query(
      `insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
       company_id,to_state,actor_kind,source_type,occurred_at)
       values($1,$2,1,$3,$7,'surfaced','system','manual',now()),
             ($4,$5,1,$6,$7,'surfaced','system','manual',now())`,
      [
        ids.eventA,
        ids.candidacyA,
        ids.roleA,
        ids.eventB,
        ids.candidacyB,
        ids.roleB,
        ids.company,
      ],
    );
    await owner.query(
      `insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
       published_by_member_id,idempotency_key,confirmed_at,request_hash)
       values($1,$2,$3,$4,$5,now(),repeat('b',64))`,
      [
        ids.publicationB,
        ids.campaignB,
        ids.versionB,
        memberId,
        `tri08-${ids.publicationB}`,
      ],
    );
    await owner.query(
      `insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
       publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
       selected_contact_method_id)
       values($1,$2,$3,$4,$5,$6,$7,'email_eligible',now(),$8)`,
      [
        ids.membershipB,
        ids.campaignB,
        ids.versionB,
        ids.publicationB,
        ids.candidacyB,
        ids.roleB,
        ids.person,
        ids.contact,
      ],
    );
    await owner.query(
      `insert into app.sending_domains(id,company_id,role_id,domain_name,
       created_by_member_id,provider_connection_id)
       values($1,$2,$3,$4,$5,$6)`,
      [
        ids.domainB,
        ids.company,
        ids.roleB,
        `triage-${ids.domainB}.example.test`,
        memberId,
        connectionId,
      ],
    );
    await owner.query(
      `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
       first_name,last_name,title,provider_connection_id)
       values($1,$2,$3,'sender',$4,'Sender','TRI08','Recruiter',$5)`,
      [ids.inboxB, ids.domainB, ids.company, mailboxAddress, connectionId],
    );
    await owner.query(
      `insert into app.provider_object_mappings(id,provider_connection_id,
       object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
       values($1,$2,'campaign','provider_campaign',$3,$4,'{}',now())`,
      [
        ids.mappingB,
        connectionId,
        ids.providerCampaignB,
        providerCampaignExternalId,
      ],
    );
    await owner.query(
      `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
       sending_inbox_id,provider_connection_id,provider_mapping_id)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [
        ids.providerCampaignB,
        ids.campaignB,
        ids.roleB,
        ids.company,
        ids.inboxB,
        connectionId,
        ids.mappingB,
      ],
    );
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,
       campaign_version_id,candidacy_id,person_id,channel,contact_method_id,status,
       provider_connection_id,company_id,sending_inbox_id,enrolled_at,idempotency_key)
       values($1,$2,$3,$4,$5,'email',$6,'active',$7,$8,$9,now(),$10)`,
      [
        ids.enrollmentB,
        ids.membershipB,
        ids.versionB,
        ids.candidacyB,
        ids.person,
        ids.contact,
        connectionId,
        ids.company,
        ids.inboxB,
        `tri08-${ids.enrollmentB}`,
      ],
    );
    await owner.query(
      `insert into app.sending_address_ownership(sending_inbox_id,company_id,
       normalized_email,person_id,provider_campaign_id,sequence_enrollment_id)
       values($1,$2,$3,$4,$5,$6)`,
      [
        ids.inboxB,
        ids.company,
        leadEmail,
        ids.person,
        ids.providerCampaignB,
        ids.enrollmentB,
      ],
    );
    await owner.query(
      `insert into app.sending_observations(id,provider_connection_id,provider,kind,
       source,occurred_at,evidence_sha256,association_state,sequence_enrollment_id,
       application_state,correlation_id,observed_provider_campaign_external_id,
       observed_mailbox_address,observed_lead_email,reply_content_sha256)
       values($1,$2,'instantly','reply','reconcile',$5,repeat('c',64),'attributed',
       $3,'pending',$4,$6,$7,$8,
       private.reply_observation_content_sha256(
         null,null,'Synthetic reply',false,null,null,$7,$5,false))`,
      [
        ids.observationB,
        connectionId,
        ids.enrollmentB,
        correlationId,
        replyOccurredAt,
        providerCampaignExternalId,
        mailboxAddress,
        leadEmail,
      ],
    );
    // Two matched Triage threads on candidacy A. Inserting the reply opens
    // each thread through the Triage trigger.
    for (const [conversationId, messageId] of [
      [ids.threadA1, ids.replyA1],
      [ids.threadA2, ids.replyA2],
    ] as const) {
      await owner.query(
        `insert into app.conversations(id,company_id,role_id,candidacy_id,channel,
         provider_connection_id,status)
         values($1,$2,$3,$4,'email',$5,'open')`,
        [conversationId, ids.company, ids.roleA, ids.candidacyA, connectionId],
      );
      await owner.query(
        `insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,
         person_id,channel,direction,sender_actor_kind,sender_person_id,body_text,
         provider_connection_id,delivery_status,occurred_at)
         values($1,$2,$3,$4,$5,$6,'email','inbound','person',$6,'Synthetic interest',
         $7,'delivered',now())`,
        [
          messageId,
          conversationId,
          ids.company,
          ids.roleA,
          ids.candidacyA,
          ids.person,
          connectionId,
        ],
      );
      await owner.query(
        `insert into app.replies(message_id,match_status,triage_status,received_at,
         last_activity_at,address_differs)
         values($1,'matched','unread',now(),now(),false)`,
        [messageId],
      );
    }
    // An unmatched reply addressed to role B's mailbox.
    await owner.query(
      `insert into app.conversations(id,channel,provider_connection_id,status)
       values($1,'email',$2,'unmatched')`,
      [ids.unmatchedConversation, connectionId],
    );
    await owner.query(
      `insert into app.messages(id,conversation_id,channel,direction,sender_actor_kind,
       sender_provider_connection_id,body_text,provider_connection_id,delivery_status,
       occurred_at)
       values($1,$2,'email','inbound','provider',$3,'Synthetic unmatched',$3,
       'delivered',now())`,
      [ids.unmatchedReply, ids.unmatchedConversation, connectionId],
    );
    await owner.query(
      `insert into app.message_participants(message_id,ordinal,role,actor_kind,
       sending_inbox_id,address_snapshot)
       values($1,0,'to','provider',$2,$3)`,
      [ids.unmatchedReply, ids.inboxB, mailboxAddress],
    );
    await owner.query(
      `insert into app.message_participants(message_id,ordinal,role,actor_kind,
       address_snapshot) values($1,0,'from','system',$2)`,
      [ids.unmatchedReply, leadEmail],
    );
    await owner.query(
      `insert into app.replies(message_id,match_status,triage_status,received_at,
       last_activity_at,address_differs)
       values($1,'unmatched','unread',now(),now(),false)`,
      [ids.unmatchedReply],
    );
    // Candidacy A's stored profile and the note prompt's activation, a later
    // seed, so a draft can be requested on either of its threads.
    await owner.query(
      `insert into app.person_profile_snapshots(id,person_id,profile_schema_version,
       full_name,current_headline,current_company_name,current_title,profile_json,
       content_checksum,observed_at)
       values($1,$2,1,'TRI08 lock person','Synthetic headline','Synthetic Company',
       'Synthetic title','{}',repeat('a',64),now())`,
      [ids.snapshotA, ids.person],
    );
    await owner.query(
      `update app.ai_prompt_versions set activated_at=now()
       where capability='triage_submission_note' and version_number=1
         and activated_at is null`,
    );
    // Positive Sending uses the shared synthetic global connection. Reuse its
    // identity without changing its health or any other fixture's mappings.
    const globalConnection = await owner.query<{ id: string }>(
      "select id from app.provider_connections where provider='instantly' and scope_type='global' and scope_key='global'",
    );
    const releaseConnectionId = globalConnection.rows[0]?.id ?? randomUUID();
    if (globalConnection.rows.length === 0) {
      await owner.query(
        `insert into app.provider_connections(id,provider,scope_type,scope_key,
         display_name,status,connected_at,last_health_check_at,config_json,capabilities_json,created_by_member_id)
         values($1,'instantly','global','global','TRI08 synthetic sending','connected',now(),now(),'{}','{}',$2)`,
        [releaseConnectionId, memberId],
      );
    }
    // Role C is launched and authorised to release today: Person D is
    // published on it and never enrolled, and has replied from their address
    // to Role C's mailbox without being attributed.
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
       values($1,$2,'TRI08 release role','active','UTC',$3)`,
      [ids.roleC, ids.company, memberId],
    );
    await owner.query(
      `insert into app.role_brains(id,role_id,current_version_id,latest_approved_version_id)
       values($1,$2,$3,$3)`,
      [ids.brainC, ids.roleC, ids.brainVersionC],
    );
    await owner.query(
      `insert into app.role_brain_versions(id,role_brain_id,version_number,source,
       schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values($1,$2,1,'human_edit',1,repeat('f',64),'{}',$3)`,
      [ids.brainVersionC, ids.brainC, memberId],
    );
    await owner.query(
      `insert into app.sending_domains(id,company_id,role_id,domain_name,status,
       ordered_at,provisioning_started_at,created_by_member_id,provider_connection_id)
       values($1,$2,$3,$4,'warming',now()-interval '30 days',now()-interval '29 days',$5,$6)`,
      [
        ids.domainC,
        ids.company,
        ids.roleC,
        `release-${ids.domainC}.example.test`,
        memberId,
        releaseConnectionId,
      ],
    );
    await owner.query(
      `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
       first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
       warmup_health_score,provider_connection_id)
       values($1,$2,$3,'sam',$4,'Sam','Fixture','Head of Talent','ready',true,
       now()-interval '500 hours',99,$5)`,
      [
        ids.inboxC,
        ids.domainC,
        ids.company,
        releaseMailbox,
        releaseConnectionId,
      ],
    );
    await owner.query(
      `insert into app.campaigns(id,company_id,role_id,created_by_member_id)
       values($1,$2,$3,$4)`,
      [ids.campaignC, ids.company, ids.roleC, memberId],
    );
    await owner.query(
      `insert into app.campaign_versions(id,campaign_id,company_id,version_number,
       schema_version,created_by_member_id,origin,content_hash)
       values($1,$2,$3,1,1,$4,'cpl_edited',repeat('a',64))`,
      [ids.versionC, ids.campaignC, ids.company, memberId],
    );
    await owner.query(
      `insert into app.campaign_steps(campaign_version_id,position,day_offset,
       subject_template,body_template,template_variables_json)
       values($1,1,0,'Synthetic','<p>Synthetic.</p>','[]'),
             ($1,2,3,null,'<p>Follow up.</p>','[]')`,
      [ids.versionC],
    );
    await owner.query(
      `insert into app.provider_object_mappings(id,provider_connection_id,
       object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
       values($1,$2,'campaign','provider_campaign',$3,$4,'{}',now())`,
      [
        ids.mappingC,
        releaseConnectionId,
        ids.providerCampaignC,
        `tri08-release-${ids.providerCampaignC}`,
      ],
    );
    await owner.query(
      `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
       sending_inbox_id,provider_connection_id,provider_mapping_id,launch_state,
       serialized_version_id,serialized_at,desired_generation,desired_state,
       observed_generation,observed_state)
       values($1,$2,$3,$4,$5,$6,$7,'live',$8,now(),1,'active',1,'active')`,
      [
        ids.providerCampaignC,
        ids.campaignC,
        ids.roleC,
        ids.company,
        ids.inboxC,
        releaseConnectionId,
        ids.mappingC,
        ids.versionC,
      ],
    );
    // The race can run during 23:59 UTC; keep its synthetic window open for that final minute.
    await owner.query(
      `insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
       policy_snapshot_json,send_time_zone,window_start_at,window_end_at,
       total_allowance,ramp_day,sent_count)
       values($1,$2,$3,$4,'UTC',date_trunc('day',now()),
       date_trunc('day',now())+interval '1 day'-interval '1 microsecond',10,1,0)`,
      [
        ids.company,
        ids.inboxC,
        policyDay,
        {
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
        },
      ],
    );
    await owner.query(
      `insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
       role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
       ledger_day,settled_at)
       values($1,$2,$3,$4,$5,'authorize_day','verify_day','done',1,repeat('c',64),
       '{"schemaVersion":1}',$6,now())`,
      [
        ids.authorizeTransitionC,
        ids.providerCampaignC,
        ids.campaignC,
        ids.roleC,
        ids.company,
        policyDay,
      ],
    );
    await owner.query(
      `insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
       role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,
       settled_at)
       values($1,$2,$3,$4,$5,'resume','serialise','done',1,repeat('b',64),
       '{"schemaVersion":1}',now())`,
      [
        ids.serializeTransitionC,
        ids.providerCampaignC,
        ids.campaignC,
        ids.roleC,
        ids.company,
      ],
    );
    await owner.query(
      `insert into app.provider_campaign_serializations(id,provider_campaign_id,
       campaign_id,transition_id,source_version_id,payload_hash,step_mapping_json,
       desired_generation,requested_at,acknowledged_at)
       values($1,$2,$3,$4,$5,repeat('d',64),'[]',1,now(),now())`,
      [
        ids.serializationC,
        ids.providerCampaignC,
        ids.campaignC,
        ids.serializeTransitionC,
        ids.versionC,
      ],
    );
    await owner.query(
      `update app.provider_campaigns set authorization_state='confirmed',
       authorized_ledger_day=$2,authorized_transition_id=$3,confirmed_daily_limit=10,
       confirmed_window_start_at=date_trunc('day',now()),
       confirmed_window_end_at=date_trunc('day',now())+interval '1 day'-interval '1 microsecond',
       authorization_confirmed_at=now() where id=$1`,
      [ids.providerCampaignC, policyDay, ids.authorizeTransitionC],
    );
    await owner.query(
      `update app.campaigns set current_version_id=$2,client_reviewed_version_id=$2,
       client_reviewed_by_member_id=$3,client_reviewed_at=now(),status='launched',
       launched_at=now(),launched_version_id=$2 where id=$1`,
      [ids.campaignC, ids.versionC, memberId],
    );
    await owner.query(
      `insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
       published_by_member_id,idempotency_key,confirmed_at,request_hash,excluded_json)
       values($1,$2,$3,$4,$5,now(),repeat('e',64),'{"schemaVersion":1,"excluded":[]}')`,
      [
        ids.publicationC,
        ids.campaignC,
        ids.versionC,
        memberId,
        `tri08-release-${ids.publicationC}`,
      ],
    );
    await owner.query(
      `insert into app.people(id,first_name,last_name,full_name)
       values($1,'Release','Candidate','Release Candidate')`,
      [ids.personD],
    );
    await owner.query(
      `insert into app.contact_methods(id,person_id,kind,classification,value,
       normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
       values($1,$2,'email','personal',$3,$3,'verified',now(),now(),now())`,
      [ids.contactD, ids.personD, releaseEmail],
    );
    await owner.query(
      `insert into app.candidacies(id,role_id,person_id,current_pipeline_state,
       current_state_event_id,surfaced_at)
       values($1,$2,$3,'surfaced',$4,now())`,
      [ids.candidacyD, ids.roleC, ids.personD, ids.eventD],
    );
    await owner.query(
      `insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
       company_id,to_state,actor_kind,source_type,occurred_at)
       values($1,$2,1,$3,$4,'surfaced','system','manual',now())`,
      [ids.eventD, ids.candidacyD, ids.roleC, ids.company],
    );
    await owner.query(
      `select outcome from private.transition_candidate($1,'cpl_approved','member',$2,
       null,null,null,'review_action',null,null,null,now(),null,null,null)`,
      [ids.candidacyD, memberId],
    );
    await owner.query(
      `insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
       publication_batch_id,candidacy_id,role_id,person_id,status,
       selected_contact_method_id,published_at)
       values($1,$2,$3,$4,$5,$6,$7,'email_eligible',$8,now()-interval '10 minutes')`,
      [
        ids.membershipD,
        ids.campaignC,
        ids.versionC,
        ids.publicationC,
        ids.candidacyD,
        ids.roleC,
        ids.personD,
        ids.contactD,
      ],
    );
    await owner.query(
      `select outcome from private.transition_candidate($1,'published','member',$2,
       null,null,null,'campaign_membership',$3,null,null,now(),null,null,null)`,
      [ids.candidacyD, memberId, ids.membershipD],
    );
    await owner.query(
      `insert into app.conversations(id,channel,provider_connection_id,status)
       values($1,'email',$2,'unmatched')`,
      [ids.unmatchedConversationC, releaseConnectionId],
    );
    await owner.query(
      `insert into app.messages(id,conversation_id,channel,direction,sender_actor_kind,
       sender_provider_connection_id,body_text,provider_connection_id,delivery_status,
       occurred_at)
       values($1,$2,'email','inbound','provider',$3,'Synthetic unmatched',$3,
       'delivered',now())`,
      [ids.unmatchedReplyC, ids.unmatchedConversationC, releaseConnectionId],
    );
    await owner.query(
      `insert into app.message_participants(message_id,ordinal,role,actor_kind,
       sending_inbox_id,address_snapshot)
       values($1,0,'to','provider',$2,$3)`,
      [ids.unmatchedReplyC, ids.inboxC, releaseMailbox],
    );
    await owner.query(
      `insert into app.message_participants(message_id,ordinal,role,actor_kind,
       address_snapshot) values($1,0,'from','system',$2)`,
      [ids.unmatchedReplyC, releaseEmail],
    );
    await owner.query(
      `insert into app.replies(message_id,match_status,triage_status,received_at,
       last_activity_at,address_differs)
       values($1,'unmatched','unread',now(),now(),false)`,
      [ids.unmatchedReplyC],
    );
    // Use the worker observation door, not manufactured verified columns.
    await owner.query("set local role provena_worker");
    await owner.query(
      "select private.record_sending_inbox_provisioned($1,$2)",
      [ids.inboxC, releaseMailbox],
    );
    await owner.query("set local role provena_migrator");
    const identity = await owner.query<{
      identity_revision: string;
      provider_mapping_id: string;
    }>(
      "select identity_revision::text,provider_mapping_id from app.sending_inboxes where id=$1",
      [ids.inboxC],
    );
    await owner.query("set local role provena_worker");
    const identityResult = await owner.query<{ status: string }>(
      "select private.record_sending_mailbox_identity_observation($1,$2,$3,$4,'Sam','Fixture',clock_timestamp()) as status",
      [
        ids.inboxC,
        identity.rows[0]!.identity_revision,
        identity.rows[0]!.provider_mapping_id,
        releaseMailbox,
      ],
    );
    assert.equal(identityResult.rows[0]?.status, "verified");
    await owner.query("set local role provena_migrator");
    await owner.query("commit");

    const threadVersion = async (
      conversationId: string | undefined,
    ): Promise<number> => {
      assert.ok(conversationId !== undefined);
      const version = (
        await owner.query<{ version: string }>(
          "select triage_lock_version as version from app.conversations where id=$1",
          [conversationId],
        )
      ).rows[0]?.version;
      assert.ok(version !== undefined);
      return Number(version);
    };
    const recordReply = (worker: Client) =>
      worker.query<{ outcome: string }>(
        `select outcome from private.record_reply($1,$2,$3,$4,$5,$6,null,
         null,null,'Synthetic reply',false,null,$7,false,null,$8)`,
        [
          ids.enrollmentB,
          ids.observationB,
          connectionId,
          ids.providerCampaignB,
          leadEmail,
          mailboxAddress,
          replyOccurredAt,
          correlationId,
        ],
      );
    const notInterested = async (worker: Client) =>
      worker.query<{ outcome: string; suppression_outcome: string | null }>(
        `select outcome, suppression_outcome
         from private.close_triage_thread_not_interested($1,$2,$3,$4,$5,$6,
           '["not_looking"]'::jsonb,'')`,
        [
          memberId,
          authUserId,
          ids.threadA1,
          await threadVersion(ids.threadA1),
          randomUUID(),
          randomUUID(),
        ],
      );
    const link = async (worker: Client) =>
      worker.query<{ outcome: string }>(
        `select outcome from private.link_unmatched_reply($1,$2,$3,$4,$5,$6,$7,false)`,
        [
          memberId,
          authUserId,
          ids.unmatchedReply,
          ids.candidacyB,
          await threadVersion(ids.unmatchedConversation),
          randomUUID(),
          randomUUID(),
        ],
      );
    const submit = async (worker: Client, conversationId: string | undefined) =>
      worker.query<{ outcome: string }>(
        `select outcome from private.submit_from_triage($1,$2,$3,$4,$5,$6,
           'A synthetic note.',null)`,
        [
          memberId,
          authUserId,
          conversationId,
          await threadVersion(conversationId),
          randomUUID(),
          randomUUID(),
        ],
      );

    // Race 1: a reply for the same Person on another Role holds the Company;
    // Not interested queues behind it holding nothing the reply needs.
    await workerA.query("begin");
    await workerA.query("set local role provena_migrator");
    await workerA.query(
      "select 1 from app.companies where id=$1 for no key update",
      [ids.company],
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const blockedNotInterested = settle(notInterested(workerB));
    try {
      await waitForBlock(workerAPid, workerBPid);
      assert.equal((await recordReply(workerA)).rows[0]?.outcome, "recorded");
    } finally {
      await workerA.query("rollback");
      const result = await blockedNotInterested;
      await workerB.query("rollback");
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "closed_not_interested");
      assert.equal(result.result?.rows[0]?.suppression_outcome, "created");
    }

    // Reverse: Not interested owns its locks; the reply waits, then records.
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    assert.equal(
      (await notInterested(workerB)).rows[0]?.outcome,
      "closed_not_interested",
    );
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const blockedReply = settle(recordReply(workerA));
    try {
      await waitForBlock(workerBPid, workerAPid);
    } finally {
      await workerB.query("rollback");
      const result = await blockedReply;
      await workerA.query("rollback");
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "recorded");
    }

    // Race 2: a reply for the link's target enrollment holds the Company; the
    // link queues behind it and then links onto the untouched enrollment.
    await workerA.query("begin");
    await workerA.query("set local role provena_migrator");
    await workerA.query(
      "select 1 from app.companies where id=$1 for no key update",
      [ids.company],
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const blockedLink = settle(link(workerB));
    try {
      await waitForBlock(workerAPid, workerBPid);
      assert.equal((await recordReply(workerA)).rows[0]?.outcome, "recorded");
    } finally {
      await workerA.query("rollback");
      const result = await blockedLink;
      await workerB.query("rollback");
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "linked");
    }

    // Reverse: the link owns the enrollment's locks; the reply waits.
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    assert.equal((await link(workerB)).rows[0]?.outcome, "linked");
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const blockedLinkedReply = settle(recordReply(workerA));
    try {
      await waitForBlock(workerBPid, workerAPid);
    } finally {
      await workerB.query("rollback");
      const result = await blockedLinkedReply;
      await workerA.query("rollback");
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "recorded");
    }

    const sqlState = (error: unknown): unknown =>
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined;
    const openThread = (worker: Client, conversationId: string | undefined) =>
      worker.query<{ outcome: string }>(
        "select outcome from private.open_triage_thread($1,$2,$3,$4)",
        [memberId, authUserId, conversationId, randomUUID()],
      );
    const relabel = async (
      worker: Client,
      conversationId: string | undefined,
      label: string,
    ) =>
      worker.query<{ outcome: string }>(
        `select outcome from private.relabel_triage_thread($1,$2,$3,$4,$5,$6,
           $7::app.reply_label)`,
        [
          memberId,
          authUserId,
          conversationId,
          await threadVersion(conversationId),
          randomUUID(),
          randomUUID(),
          label,
        ],
      );
    const requestDraft = (worker: Client, conversationId: string | undefined) =>
      worker.query<{ outcome: string }>(
        `select outcome from private.request_message_draft($1,$2,$3,$4,$5,
           'submission_note',null,null,null,null)`,
        [memberId, authUserId, conversationId, randomUUID(), randomUUID()],
      );

    // Race 4: Member reads and relabels on the Person's sibling thread hold
    // the candidacy a Not interested on the other thread must lock for update.
    // Neither is taken with the Company lock held by the test: each command
    // holds only what it takes itself.
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    assert.equal(
      (await openThread(workerA, ids.threadA2)).rows[0]?.outcome,
      "opened",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const notInterestedBehindOpen = settle(notInterested(workerB));
    try {
      await waitForBlock(workerAPid, workerBPid);
      assert.equal(
        (await relabel(workerA, ids.threadA2, "interested")).rows[0]?.outcome,
        "relabelled",
      );
    } finally {
      await workerA.query("commit");
      const result = await notInterestedBehindOpen;
      await workerB.query("rollback");
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "closed_not_interested");
    }

    // Reverse: Not interested holds the Person's candidacies; the relabel on
    // the sibling thread waits for it and then applies.
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    assert.equal(
      (await notInterested(workerB)).rows[0]?.outcome,
      "closed_not_interested",
    );
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const relabelBehindNotInterested = settle(
      relabel(workerA, ids.threadA2, "other"),
    );
    try {
      await waitForBlock(workerBPid, workerAPid);
    } finally {
      await workerB.query("rollback");
      const result = await relabelBehindNotInterested;
      await workerA.query("commit");
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "relabelled");
    }

    // Race 5: two draft requests on two threads of one candidacy. The first
    // holds the candidacy; the second waits on it and is refused by name, never
    // by the one-live-job unique index.
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    assert.equal(
      (await requestDraft(workerA, ids.threadA1)).rows[0]?.outcome,
      "created",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const blockedDraft = settle(requestDraft(workerB, ids.threadA2));
    try {
      await waitForBlock(workerAPid, workerBPid);
    } finally {
      await workerA.query("commit");
      const result = await blockedDraft;
      await workerB.query("commit");
      assert.equal(sqlState(result.error), undefined);
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "draft_in_progress");
    }
    const draftJobs = await owner.query<{ count: number }>(
      "select count(*)::int as count from app.message_draft_jobs where candidacy_id=$1",
      [ids.candidacyA],
    );
    assert.equal(draftJobs.rows[0]?.count, 1);

    // Race 3: two Submits on two threads of one candidacy. The first commits;
    // the second waits on the candidacy and is refused by name.
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    assert.equal(
      (await submit(workerA, ids.threadA1)).rows[0]?.outcome,
      "submitted",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const blockedSubmit = settle(submit(workerB, ids.threadA2));
    try {
      await waitForBlock(workerAPid, workerBPid);
    } finally {
      await workerA.query("commit");
      const result = await blockedSubmit;
      await workerB.query("commit");
      assert.equal(result.error, null);
      assert.equal(result.result?.rows[0]?.outcome, "submission_in_flight");
    }
    const submissions = await owner.query<{ count: number }>(
      "select count(*)::int as count from app.submissions where candidacy_id=$1",
      [ids.candidacyA],
    );
    assert.equal(submissions.rows[0]?.count, 1);

    // Race 6: a release enrolls Person D while a link of D's unmatched reply
    // is between its unlocked discovery, which found no enrollment, and its
    // locks. The link must not convert the unmatched conversation in place
    // beside the enrollment that now exists: it fails as a serialization
    // conflict, and a retry links into the enrollment's conversation.
    const linkD = async (worker: Client) =>
      worker.query<{ outcome: string; conversation_id: string | null }>(
        `select outcome, conversation_id
         from private.link_unmatched_reply($1,$2,$3,$4,$5,$6,$7,false)`,
        [
          memberId,
          authUserId,
          ids.unmatchedReplyC,
          ids.candidacyD,
          await threadVersion(ids.unmatchedConversationC),
          randomUUID(),
          randomUUID(),
        ],
      );
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const released = await workerA.query<{ outcome: string }>(
      "select outcome from private.release_members($1,$2,$3::uuid[],$4,'tri08-release',$5)",
      [
        ids.inboxC,
        ids.providerCampaignC,
        [ids.membershipD],
        randomUUID(),
        randomUUID(),
      ],
    );
    assert.equal(released.rows[0]?.outcome, "released");
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const linkBehindRelease = settle(linkD(workerB));
    try {
      await waitForBlock(workerAPid, workerBPid);
    } finally {
      await workerA.query("commit");
      const result = await linkBehindRelease;
      await workerB.query("rollback");
      assert.equal(
        result.result,
        null,
        "the link must not act on stale discovery",
      );
      assert.equal(sqlState(result.error), "40001");
    }
    await workerB.query("set role provena_web");
    const retried = (await linkD(workerB)).rows[0];
    await workerB.query("reset role");
    const enrollmentThread = await owner.query<{ conversation_id: string }>(
      `select mapping.conversation_id
       from app.sequence_enrollments as enrollment
       join app.enrollment_conversations as mapping
         on mapping.sequence_enrollment_id = enrollment.id
       where enrollment.campaign_membership_id=$1`,
      [ids.membershipD],
    );
    assert.equal(retried?.outcome, "linked");
    assert.equal(
      retried?.conversation_id,
      enrollmentThread.rows[0]?.conversation_id,
    );
    assert.notEqual(retried?.conversation_id, ids.unmatchedConversationC);

    process.stdout.write(
      "TRI-08 Not interested and reply ordering, unmatched link and reply ordering, Not interested beside sibling-thread reads and relabels, serialised draft requests and Submits on one candidacy, and link against a concurrent release verification passed.\n",
    );
  } finally {
    await Promise.allSettled([owner.end(), workerA.end(), workerB.end()]);
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : "unknown failure"}\n`,
  );
  process.exitCode = 1;
});
