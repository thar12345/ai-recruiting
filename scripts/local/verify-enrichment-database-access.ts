import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { executeEnrichmentWork } from "../../packages/application/src/enrichment-work-executor.ts";
import { createDatabase } from "../../packages/database/src/client.ts";
import { createContactInvalidationRepository } from "../../packages/database/src/contact-invalidation-repository.ts";
import { createEnrichmentRecoveryRepository } from "../../packages/database/src/enrichment-recovery-repository.ts";
import {
  createEnrichmentWorkRepository,
  createRetryEnrichmentBatchRepository,
} from "../../packages/database/src/enrichment-work-repository.ts";
import type { EnrichmentQueryExecutor } from "../../packages/database/src/enrichment-repository-values.ts";
import { cleanUpWithoutOutranking } from "./cleanup-diagnostics.ts";

type Fixture = Readonly<{
  authId: string;
  memberId: string;
  companyId: string;
  roleId: string;
  campaignId: string;
  versionId: string;
  batchId: string;
  requestId: string;
  personId: string;
  candidacyId: string;
  membershipId: string;
}>;
type BounceEvidenceFixture = Readonly<{
  connectionId: string;
  contactMethodId: string;
  conversationId: string;
  deliveryEventId: string;
  domainId: string;
  enrollmentId: string;
  executionId: string;
  inboxId: string;
  messageId: string;
  membershipId: string;
  observedAt: string;
}>;

// Shared only by the loopback-only workflow verifier. These helpers create and
// remove synthetic fixture graphs; neither is imported by production code.
export type { Fixture as EnrichmentRuntimeFixture };
export {
  seed as seedEnrichmentRuntimeFixture,
  clean as cleanEnrichmentRuntimeFixtures,
};
function connection(url: string, name: string): Client {
  return new Client({
    connectionString: url,
    application_name: name,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}
function executor(client: Client): EnrichmentQueryExecutor {
  return async (parts, ...values) => {
    const sql = parts.reduce(
      (text, part, index) => text + (index === 0 ? "" : `$${index}`) + part,
      "",
    );
    return (await client.query(sql, [...values])).rows;
  };
}
function repository(client: Client) {
  return createEnrichmentWorkRepository(executor(client));
}
async function seed(
  owner: Client,
  fixtures: Fixture[],
  personId: string = randomUUID(),
): Promise<Fixture> {
  const fixture: Fixture = {
    authId: randomUUID(),
    memberId: randomUUID(),
    companyId: randomUUID(),
    roleId: randomUUID(),
    campaignId: randomUUID(),
    versionId: randomUUID(),
    batchId: randomUUID(),
    requestId: randomUUID(),
    personId,
    candidacyId: randomUUID(),
    membershipId: randomUUID(),
  };
  fixtures.push(fixture);
  await owner.query("reset role");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      fixture.authId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name) values($1::uuid,$2::uuid,$3,'Synthetic enrichment CPL')",
      [
        fixture.memberId,
        fixture.authId,
        `enrichment-${fixture.memberId}@example.test`,
      ],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic enrichment Company',$2,'UTC',$3::uuid)",
      [fixture.companyId, `enrichment-${fixture.companyId}`, fixture.memberId],
    );
    await owner.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1::uuid,$2::uuid,'Synthetic enrichment Role','active','UTC',$3::uuid)",
      [fixture.roleId, fixture.companyId, fixture.memberId],
    );
    await owner.query(
      "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
      [fixture.campaignId, fixture.companyId, fixture.roleId, fixture.memberId],
    );
    await owner.query(
      "insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values($1::uuid,$2::uuid,$3::uuid,1,1,$4::uuid,'cpl_edited',repeat('a',64))",
      [
        fixture.versionId,
        fixture.campaignId,
        fixture.companyId,
        fixture.memberId,
      ],
    );
    await owner.query(
      "insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values($1::uuid,1,0,'Synthetic subject','<p>Synthetic opening.</p>','[]'),($1::uuid,2,3,null,'<p>Synthetic follow-up.</p>','[]')",
      [fixture.versionId],
    );
    await owner.query(
      "update app.campaigns set current_version_id=$2::uuid where id=$1::uuid",
      [fixture.campaignId, fixture.versionId],
    );
    const person = await owner.query(
      "insert into app.people(id,full_name) values($1::uuid,'Synthetic enrichment Person') on conflict(id) do nothing returning id",
      [fixture.personId],
    );
    if (person.rowCount === 1)
      await owner.query(
        "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) values($1::uuid,'linkedin_url',$2,$3,true,now(),now())",
        [
          fixture.personId,
          `https://www.linkedin.com/in/${fixture.personId}`,
          `linkedin.com/in/${fixture.personId}`,
        ],
      );
    const eventId = randomUUID();
    await owner.query(
      "insert into app.candidacies(id,role_id,person_id,current_pipeline_state,current_state_event_id,surfaced_at) values($1::uuid,$2::uuid,$3::uuid,'surfaced',$4::uuid,now())",
      [fixture.candidacyId, fixture.roleId, fixture.personId, eventId],
    );
    await owner.query(
      "insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,company_id,from_state,to_state,actor_kind,source_type,occurred_at) values($1::uuid,$2::uuid,1,$3::uuid,$4::uuid,null,'surfaced','system','enrichment_fixture',now())",
      [eventId, fixture.candidacyId, fixture.roleId, fixture.companyId],
    );
    await owner.query(
      "select * from private.transition_candidate($1::uuid,'cpl_approved','member',$2::uuid,null,null,null,'review_action',null,null,null,now(),null,null,null)",
      [fixture.candidacyId, fixture.memberId],
    );
    await owner.query(
      "insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,now(),private.campaign_publication_request_hash(array[$6::uuid]))",
      [
        fixture.batchId,
        fixture.campaignId,
        fixture.versionId,
        fixture.memberId,
        randomUUID(),
        fixture.candidacyId,
      ],
    );
    await owner.query(
      "insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,'pending_enrichment',now())",
      [
        fixture.membershipId,
        fixture.campaignId,
        fixture.versionId,
        fixture.batchId,
        fixture.candidacyId,
        fixture.roleId,
        fixture.personId,
      ],
    );
    await owner.query(
      "select * from private.transition_candidate($1::uuid,'published','member',$2::uuid,null,null,null,'campaign_membership',$3::uuid,null,null,now(),null,null,null)",
      [fixture.candidacyId, fixture.memberId, fixture.membershipId],
    );
    const correlationId = randomUUID();
    await owner.query(
      "insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id) values($1::uuid,'campaign_publication_batch',$2::uuid,'provena/publication.enrich.requested.v1',$3::jsonb,1,$4,$5::uuid)",
      [
        fixture.requestId,
        fixture.batchId,
        JSON.stringify({
          schemaVersion: 1,
          outboxEventId: fixture.requestId,
          companyId: fixture.companyId,
          roleId: fixture.roleId,
          recordId: fixture.batchId,
          candidacyId: null,
          causationId: null,
          correlationId,
        }),
        `publication.enrich.requested.v1:${fixture.batchId}`,
        correlationId,
      ],
    );
    await owner.query("commit");
    await owner.query("set role provena_migrator");
    return fixture;
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}
async function seedBounceEvidence(
  owner: Client,
  source: Fixture,
): Promise<BounceEvidenceFixture> {
  const evidence: BounceEvidenceFixture = {
    connectionId: randomUUID(),
    contactMethodId: randomUUID(),
    conversationId: randomUUID(),
    deliveryEventId: randomUUID(),
    domainId: randomUUID(),
    enrollmentId: randomUUID(),
    executionId: randomUUID(),
    inboxId: randomUUID(),
    messageId: randomUUID(),
    membershipId: source.membershipId,
    observedAt: new Date().toISOString(),
  };
  const email = `ce10-reuse-${randomUUID()}@example.test`;
  await owner.query("reset role");
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    await owner.query(
      `insert into app.contact_methods(id,person_id,kind,classification,value,
         normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
       values($1::uuid,$2::uuid,'email','personal',$3,$3,'verified',now(),now(),now())`,
      [evidence.contactMethodId, source.personId, email],
    );
    await owner.query(
      `update app.campaign_memberships set status='email_eligible',
         selected_contact_method_id=$2::uuid,enrichment_completed_at=now()
       where id=$1::uuid`,
      [source.membershipId, evidence.contactMethodId],
    );
    await owner.query(
      `insert into app.provider_connections(id,provider,scope_type,scope_key,
         company_id,display_name,status,connected_at,config_json,capabilities_json,
         created_by_member_id)
       values($1::uuid,'instantly','company',$2::text,$2::uuid,
         'Synthetic CE-10 bounce evidence','connected',now(),'{}','{}',$3::uuid)`,
      [evidence.connectionId, source.companyId, source.memberId],
    );
    await owner.query(
      `insert into app.sending_domains(id,company_id,role_id,domain_name,
         created_by_member_id,provider_connection_id)
       values($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6::uuid)`,
      [
        evidence.domainId,
        source.companyId,
        source.roleId,
        `ce10-${evidence.domainId}.example.invalid`,
        source.memberId,
        evidence.connectionId,
      ],
    );
    await owner.query(
      `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,
         email,first_name,last_name,title,provider_connection_id)
       values($1::uuid,$2::uuid,$3::uuid,'sender',$4,'Synthetic','Sender',
         'Recruiter',$5::uuid)`,
      [
        evidence.inboxId,
        evidence.domainId,
        source.companyId,
        `sender-${evidence.inboxId}@example.invalid`,
        evidence.connectionId,
      ],
    );
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,
         campaign_version_id,candidacy_id,person_id,channel,contact_method_id,
         status,provider_connection_id,idempotency_key,company_id,sending_inbox_id)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'email',$6::uuid,
         'active',$7::uuid,$8,$9::uuid,$10::uuid)`,
      [
        evidence.enrollmentId,
        source.membershipId,
        source.versionId,
        source.candidacyId,
        source.personId,
        evidence.contactMethodId,
        evidence.connectionId,
        `ce10-reuse-race:${evidence.enrollmentId}`,
        source.companyId,
        evidence.inboxId,
      ],
    );
    await owner.query(
      `insert into app.conversations(id,company_id,role_id,candidacy_id,
         campaign_id,channel,provider_connection_id,status)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'email',$6::uuid,'open')`,
      [
        evidence.conversationId,
        source.companyId,
        source.roleId,
        source.candidacyId,
        source.campaignId,
        evidence.connectionId,
      ],
    );
    await owner.query(
      `insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,
         person_id,channel,direction,sender_actor_kind,sender_sending_inbox_id,
         sender_provider_connection_id,body_text,provider_connection_id,
         delivery_status,sent_at,occurred_at)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'email',
         'outbound','provider',$7::uuid,$8::uuid,'Synthetic CE-10 sent message',
         $8::uuid,'sent',now(),now())`,
      [
        evidence.messageId,
        evidence.conversationId,
        source.companyId,
        source.roleId,
        source.candidacyId,
        source.personId,
        evidence.inboxId,
        evidence.connectionId,
      ],
    );
    await owner.query(
      `insert into app.sequence_step_executions(id,sequence_enrollment_id,
         campaign_version_id,provider_connection_id,channel,candidacy_id,
         campaign_step_id,message_id,status,scheduled_for,sent_at,attempt_number)
       select $1::uuid,$2::uuid,$3::uuid,$4::uuid,'email',$5::uuid,step.id,
         $6::uuid,'sent',now(),now(),1
       from app.campaign_steps as step
       where step.campaign_version_id=$3::uuid order by step.position limit 1`,
      [
        evidence.executionId,
        evidence.enrollmentId,
        source.versionId,
        evidence.connectionId,
        source.candidacyId,
        evidence.messageId,
      ],
    );
    await owner.query(
      `insert into app.message_delivery_events(id,message_id,status,
         provider_connection_id,failure_code,occurred_at)
       values($1::uuid,$2::uuid,'bounced',$3::uuid,'hard_bounce',$4::timestamptz)`,
      [
        evidence.deliveryEventId,
        evidence.messageId,
        evidence.connectionId,
        evidence.observedAt,
      ],
    );
    await owner.query("commit");
    await owner.query("set role provena_migrator");
    return evidence;
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}
async function clean(
  owner: Client,
  fixtures: readonly Fixture[],
  providerId: string,
  ownsGate: boolean,
  bounceEvidence: readonly BounceEvidenceFixture[] = [],
) {
  await owner.query("reset role");
  await owner.query("begin");
  try {
    // Local foundation-only random-ID graphs. Immutable evidence cannot be
    // removed by either runtime login, so only this owner cleanup disables FKs.
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    for (const evidence of bounceEvidence) {
      await owner.query(
        "delete from app.audit_events where resource_type='contact_method' and resource_id=$1::uuid",
        [evidence.contactMethodId],
      );
      await owner.query(
        "delete from app.contact_bounce_applications where delivery_event_id=$1::uuid",
        [evidence.deliveryEventId],
      );
      await owner.query(
        "delete from app.message_delivery_events where id=$1::uuid",
        [evidence.deliveryEventId],
      );
      await owner.query(
        "delete from app.sequence_step_executions where id=$1::uuid",
        [evidence.executionId],
      );
      await owner.query("delete from app.messages where id=$1::uuid", [
        evidence.messageId,
      ]);
      await owner.query("delete from app.conversations where id=$1::uuid", [
        evidence.conversationId,
      ]);
      await owner.query(
        "delete from app.sequence_enrollments where id=$1::uuid",
        [evidence.enrollmentId],
      );
      await owner.query("delete from app.sending_inboxes where id=$1::uuid", [
        evidence.inboxId,
      ]);
      await owner.query("delete from app.sending_domains where id=$1::uuid", [
        evidence.domainId,
      ]);
      await owner.query(
        "delete from app.provider_connections where id=$1::uuid",
        [evidence.connectionId],
      );
    }
    const ownedTransitionIds = (
      await owner.query<{ id: string }>(
        `select transition.id::text as id
         from app.enrollment_control_transitions as transition
         where transition.role_id=any($1::uuid[])`,
        [fixtures.map((fixture) => fixture.roleId)],
      )
    ).rows.map(({ id }) => id);
    const ownedOperatorTaskKeys = ownedTransitionIds.flatMap((id) => [
      `enrollment_stop_unconfirmed:${id}`,
      `enrollment_control_permanent:${id}`,
    ]);
    await owner.query(
      "delete from app.operator_tasks where dedupe_key=any($1::text[])",
      [ownedOperatorTaskKeys],
    );
    await owner.query(
      `delete from app.outbox_events
       where aggregate_type='enrollment_control_transition'
         and aggregate_id=any($1::uuid[])`,
      [ownedTransitionIds],
    );
    await owner.query(
      `delete from app.provider_campaign_control_requests
       where subject_kind='enrollment_control_transition'
         and subject_id=any($1::uuid[])`,
      [ownedTransitionIds],
    );
    await owner.query(
      `delete from app.enrollment_holds
       where source_transition_id=any($1::uuid[])
         or campaign_membership_id=any($2::uuid[])`,
      [ownedTransitionIds, fixtures.map((fixture) => fixture.membershipId)],
    );
    await owner.query(
      "delete from app.enrollment_control_transitions where id=any($1::uuid[])",
      [ownedTransitionIds],
    );
    if (ownsGate)
      await owner.query("delete from app.enrichment_call_gate where singleton");
    for (const f of fixtures) {
      await owner.query(
        "delete from app.idempotency_records where scope='provider_effect:crust' and idempotency_key in(select idempotency_key from app.enrichment_attempts where campaign_membership_id=$1::uuid)",
        [f.membershipId],
      );
      await owner.query(
        "delete from app.audit_events where member_id=$1::uuid or resource_id in(select id from app.enrichment_attempts where campaign_membership_id=$2::uuid) or resource_id in(select id from app.enrichment_work_items where campaign_membership_id=$2::uuid) or resource_id=$2::uuid",
        [f.memberId, f.membershipId],
      );
      await owner.query(
        "delete from app.enrichment_attempts where campaign_membership_id=$1::uuid",
        [f.membershipId],
      );
      await owner.query(
        "delete from app.enrichment_work_items where publication_batch_id=$1::uuid",
        [f.batchId],
      );
      await owner.query(
        "delete from app.outbox_events where aggregate_type='campaign_publication_batch' and aggregate_id=$1::uuid",
        [f.batchId],
      );
      await owner.query(
        "delete from app.idempotency_records where scope='enrichment_batch_retry:'||$1::text",
        [f.batchId],
      );
      await owner.query(
        "delete from app.contact_safety_checks where role_id=$1::uuid",
        [f.roleId],
      );
      await owner.query(
        "delete from app.campaign_memberships where id=$1::uuid",
        [f.membershipId],
      );
      await owner.query(
        "delete from app.campaign_publication_batches where id=$1::uuid",
        [f.batchId],
      );
      await owner.query(
        "delete from app.candidate_state_events where role_id=$1::uuid",
        [f.roleId],
      );
      await owner.query("delete from app.candidacies where id=$1::uuid", [
        f.candidacyId,
      ]);
      await owner.query(
        "delete from app.campaign_steps where campaign_version_id=$1::uuid",
        [f.versionId],
      );
      await owner.query("delete from app.campaign_versions where id=$1::uuid", [
        f.versionId,
      ]);
      await owner.query("delete from app.campaigns where id=$1::uuid", [
        f.campaignId,
      ]);
      await owner.query(
        "delete from app.role_target_events where role_id=$1::uuid",
        [f.roleId],
      );
      await owner.query("delete from app.strategies where role_id=$1::uuid", [
        f.roleId,
      ]);
      await owner.query("delete from app.roles where id=$1::uuid", [f.roleId]);
      await owner.query(
        "delete from app.suppression_events where suppression_id in(select id from app.company_suppressions where company_id=$1::uuid)",
        [f.companyId],
      );
      await owner.query(
        "delete from app.company_suppression_identifiers where suppression_id in(select id from app.company_suppressions where company_id=$1::uuid)",
        [f.companyId],
      );
      await owner.query(
        "delete from app.company_suppressions where company_id=$1::uuid",
        [f.companyId],
      );
      await owner.query(
        "delete from app.contact_safety_subjects where company_id=$1::uuid",
        [f.companyId],
      );
      await owner.query("delete from app.companies where id=$1::uuid", [
        f.companyId,
      ]);
      await owner.query("delete from app.members where id=$1::uuid", [
        f.memberId,
      ]);
    }
    for (const personId of new Set(fixtures.map((f) => f.personId))) {
      await owner.query(
        "delete from app.person_identifiers where person_id=$1::uuid",
        [personId],
      );
      await owner.query(
        "delete from app.contact_methods where person_id=$1::uuid",
        [personId],
      );
      await owner.query("delete from app.people where id=$1::uuid", [personId]);
    }
    // Some scenarios share a Company while using different Members. Delete
    // actor-scoped immutable evidence only after every shared graph is gone so
    // a later fixture cannot leave an earlier loop iteration's audit behind.
    await owner.query(
      "delete from app.audit_events where member_id=any($1::uuid[])",
      [fixtures.map((fixture) => fixture.memberId)],
    );
    // M5 workflow verification appends safe discovery audits on this same owned
    // random connection. Remove them before the fixture connection itself.
    await owner.query(
      "delete from app.audit_events where resource_type='provider_connection' and resource_id=$1::uuid",
      [providerId],
    );
    await owner.query(
      "delete from app.provider_connections where id=$1::uuid",
      [providerId],
    );
    await owner.query(
      "delete from app.sourcing_endpoint_call_gates where endpoint in ('search','profile') and permit_id is null",
    );
    await owner.query("delete from app.crust_token_rate_gate where singleton");
    await owner.query("reset role");
    for (const f of fixtures)
      await owner.query("delete from auth.users where id=$1::uuid", [f.authId]);
    await owner.query("commit");
    const residue = await owner.query<{ count: string }>(
      `select (
        (select count(*) from app.roles where id=any($1::uuid[])) +
        (select count(*) from app.strategies where role_id=any($1::uuid[])) +
        (select count(*) from app.candidacies where role_id=any($1::uuid[])) +
        (select count(*) from app.candidate_state_events where role_id=any($1::uuid[])) +
        (select count(*) from app.campaigns where role_id=any($1::uuid[])) +
        (select count(*) from app.campaign_memberships where role_id=any($1::uuid[])) +
        (select count(*) from app.enrollment_control_transitions where id=any($10::uuid[])) +
        (select count(*) from app.enrollment_holds where campaign_membership_id=any($9::uuid[]) or source_transition_id=any($10::uuid[])) +
        (select count(*) from app.provider_campaign_control_requests where subject_kind='enrollment_control_transition' and subject_id=any($10::uuid[])) +
        (select count(*) from app.outbox_events where aggregate_type='enrollment_control_transition' and aggregate_id=any($10::uuid[])) +
        (select count(*) from app.operator_tasks where dedupe_key=any($11::text[])) +
        (select count(*) from app.contact_safety_checks where role_id=any($1::uuid[])) +
        (select count(*) from app.companies where id=any($2::uuid[])) +
        (select count(*) from app.company_suppressions where company_id=any($2::uuid[])) +
        (select count(*) from app.company_suppression_identifiers where company_id=any($2::uuid[])) +
        (select count(*) from app.contact_safety_subjects where company_id=any($2::uuid[])) +
        (select count(*) from app.members where id=any($3::uuid[])) +
        (select count(*) from app.suppression_events where actor_member_id=any($3::uuid[])) +
        (select count(*) from app.audit_events where member_id=any($3::uuid[])) +
        (select count(*) from auth.users where id=any($4::uuid[])) +
        (select count(*) from app.enrichment_work_items where publication_batch_id=any($5::uuid[])) +
        (select count(*) from app.campaign_publication_batches where id=any($5::uuid[])) +
        (select count(*) from app.outbox_events where id=any($6::uuid[]) or (aggregate_type='campaign_publication_batch' and aggregate_id=any($5::uuid[]))) +
        (select count(*) from app.idempotency_records where scope in(select 'enrichment_batch_retry:'||id::text from unnest($5::uuid[]) as batches(id))) +
        (select count(*) from app.enrichment_attempts where provider_connection_id=$7::uuid) +
        (select count(*) from app.provider_connections where id=$7::uuid) +
        (select count(*) from app.audit_events where resource_type='provider_connection' and resource_id=$7::uuid) +
        (select count(*) from app.people where id=any($8::uuid[])) +
        (select count(*) from app.contact_methods where person_id=any($8::uuid[])) +
        (select count(*) from app.person_identifiers where person_id=any($8::uuid[])) +
        (select count(*) from app.provider_connections where id=any($12::uuid[])) +
        (select count(*) from app.sending_domains where id=any($13::uuid[])) +
        (select count(*) from app.sending_inboxes where id=any($14::uuid[])) +
        (select count(*) from app.sequence_enrollments where id=any($15::uuid[])) +
        (select count(*) from app.conversations where id=any($16::uuid[])) +
        (select count(*) from app.messages where id=any($17::uuid[])) +
        (select count(*) from app.sequence_step_executions where id=any($18::uuid[])) +
        (select count(*) from app.message_delivery_events where id=any($19::uuid[])) +
        (select count(*) from app.contact_bounce_applications where delivery_event_id=any($19::uuid[])) +
        (select count(*) from app.audit_events where resource_type='contact_method' and resource_id=any($20::uuid[]))
      )::text as count`,
      [
        fixtures.map((f) => f.roleId),
        fixtures.map((f) => f.companyId),
        fixtures.map((f) => f.memberId),
        fixtures.map((f) => f.authId),
        fixtures.map((f) => f.batchId),
        fixtures.map((f) => f.requestId),
        providerId,
        fixtures.map((f) => f.personId),
        fixtures.map((f) => f.membershipId),
        ownedTransitionIds,
        ownedOperatorTaskKeys,
        bounceEvidence.map((evidence) => evidence.connectionId),
        bounceEvidence.map((evidence) => evidence.domainId),
        bounceEvidence.map((evidence) => evidence.inboxId),
        bounceEvidence.map((evidence) => evidence.enrollmentId),
        bounceEvidence.map((evidence) => evidence.conversationId),
        bounceEvidence.map((evidence) => evidence.messageId),
        bounceEvidence.map((evidence) => evidence.executionId),
        bounceEvidence.map((evidence) => evidence.deliveryEventId),
        bounceEvidence.map((evidence) => evidence.contactMethodId),
      ],
    );
    assert.equal(
      residue.rows[0]?.count,
      "0",
      "owned enrichment fixture graph was fully removed",
    );
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}
async function pid(client: Client): Promise<number> {
  const value = (
    await client.query<{ pid: number }>("select pg_backend_pid() as pid")
  ).rows[0]?.pid;
  assert.equal(typeof value, "number");
  return value!;
}
async function blocked(
  owner: Client,
  waiter: number,
  blocker: number,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  let delay = 10;
  while (Date.now() < deadline) {
    const result = await owner.query<{ blocked: boolean }>(
      "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
      [blocker, waiter],
    );
    if (result.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 100);
  }
  throw new Error(
    "Enrichment concurrency fixture did not reach its expected lock.",
  );
}
async function transactionId(connection: Client): Promise<string> {
  const result = await connection.query<{ transaction_id: string }>(
    "select pg_catalog.pg_current_xact_id()::text as transaction_id",
  );
  const value = result.rows[0]?.transaction_id;
  if (value === undefined || !/^\d+$/u.test(value))
    throw new Error("PostgreSQL did not assign the fixture transaction an ID.");
  return value;
}

// PostgreSQL exposes a row wait as a transactionid lock rather than exposing
// the target tuple. Capture the fixture transaction's XID before its protected
// command, then require the observed edge to wait on that exact XID. Relation
// locks corroborate the same edge's command footprint; they are not treated as
// the causal lock on their own.
async function tracedBlockedOnFixture(
  inspector: Client,
  waiter: number,
  rootBlocker: number,
  blockerTransactionId: string,
  relations: readonly string[],
  waiterQueryFragment: string,
  blockerQueryFragment: string,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  let delay = 10;
  while (Date.now() < deadline) {
    const result = await inspector.query<{
      blocked: boolean;
      blocker_query_matches: boolean;
      relation_trace: boolean;
      transaction_wait_trace: boolean;
      waiter_query_matches: boolean;
    }>(
      `with recursive edges(waiter_pid,blocker_pid) as (
         select $1::integer,blocker
         from pg_catalog.unnest(pg_catalog.pg_blocking_pids($1::integer)) as direct(blocker)
         union
         select edge.blocker_pid,blocker
         from edges as edge
         cross join lateral pg_catalog.unnest(
           pg_catalog.pg_blocking_pids(edge.blocker_pid)
         ) as next(blocker)
       )
       select
         exists(select 1 from edges where blocker_pid=$2::integer) as blocked,
         exists(
           select 1 from edges as edge
           join pg_catalog.pg_locks as waiting
             on waiting.pid=edge.waiter_pid and not waiting.granted
               and waiting.locktype='transactionid'
           join pg_catalog.pg_locks as held
             on held.pid=edge.blocker_pid and held.granted
               and held.locktype=waiting.locktype
               and held.transactionid=waiting.transactionid
           join pg_catalog.pg_stat_activity as blocker_activity
             on blocker_activity.pid=edge.blocker_pid
               and blocker_activity.backend_xid::text=$6::text
           where edge.blocker_pid=$2::integer
             and waiting.transactionid::text=$6::text
         ) as transaction_wait_trace,
         exists(
           select 1
           from edges as edge
           join pg_catalog.pg_locks as waiting_relation
             on waiting_relation.pid=edge.waiter_pid
           join pg_catalog.pg_locks as blocker_relation
             on blocker_relation.relation=waiting_relation.relation
               and blocker_relation.pid=edge.blocker_pid
               and blocker_relation.granted
           where edge.blocker_pid=$2::integer
             and waiting_relation.granted
             and waiting_relation.relation=any(
               select pg_catalog.to_regclass(name)
               from pg_catalog.unnest($3::text[]) as expected(name)
             )
         ) as relation_trace,
         coalesce((select query like '%'||$4::text||'%' from pg_catalog.pg_stat_activity where pid=$1::integer),false)
           as waiter_query_matches,
         coalesce((select query like '%'||$5::text||'%' from pg_catalog.pg_stat_activity where pid=$2::integer),false)
           as blocker_query_matches`,
      [
        waiter,
        rootBlocker,
        relations,
        waiterQueryFragment,
        blockerQueryFragment,
        blockerTransactionId,
      ],
    );
    const trace = result.rows[0];
    if (
      trace?.blocked &&
      trace.transaction_wait_trace &&
      trace.relation_trace &&
      trace.waiter_query_matches &&
      trace.blocker_query_matches
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 2, 100);
  }
  throw new Error(
    `Enrichment concurrency fixture did not trace ${relations.join(" or ")} from blocker to waiter.`,
  );
}
async function resetCallGate(owner: Client): Promise<void> {
  await owner.query(
    `update app.enrichment_call_gate set
       permit_id=null,work_item_id=null,claim_token=null,acquired_at=null,
       expires_at=null,last_released_at=now()-interval '2 minutes',
       next_allowed_at=now()-interval '1 minute',cooldown_until=null
     where singleton`,
  );
}
const emptyResult = {
  outcome: "accepted",
  dispatched: true,
  metadata: {
    creditsUsed: null,
    requestId: null,
    retryAfterMs: null,
    rateRemaining: null,
  },
  value: {
    identityMatch: "matched",
    personalObservations: [],
    discardedBusinessCount: 0,
    unrecognizedStatusCount: 0,
  },
} as const;
function deliverableResult(emailAddress: string) {
  return {
    outcome: "accepted",
    dispatched: true,
    metadata: {
      creditsUsed: 3,
      requestId: `ce10-${randomUUID()}`,
      retryAfterMs: null,
      rateRemaining: 17,
    },
    value: {
      identityMatch: "matched",
      personalObservations: [
        {
          emailAddress,
          normalizedValue: emailAddress,
          providerStatus: "deliverable",
          verification: "verified",
        },
      ],
      discardedBusinessCount: 0,
      unrecognizedStatusCount: 0,
    },
  } as const;
}

/** Called only by the existing loopback-only foundation runner; never a CLI or provider probe. */
export async function verifyEnrichmentDatabaseAccess(
  ownerUrl: string,
  webUrl: string,
  workerUrl: string,
): Promise<void> {
  const owner = connection(ownerUrl, "provena_enrichment_verify_owner");
  const first = connection(workerUrl, "provena_enrichment_verify_first");
  const second = connection(workerUrl, "provena_enrichment_verify_second");
  const inspector = connection(ownerUrl, "provena_enrichment_verify_inspector");
  const fixtures: Fixture[] = [];
  const bounceEvidence: BounceEvidenceFixture[] = [];
  const providerId = randomUUID();
  let ownsGate = false;
  const database = createDatabase(workerUrl, { runtime: "worker" });
  const web = connection(webUrl, "provena_enrichment_verify_web");
  const webPeer = connection(webUrl, "provena_enrichment_verify_web_peer");
  let scenario = "initialization";
  let failureInFlight = false;
  try {
    const opened = await Promise.allSettled([
      owner.connect(),
      first.connect(),
      second.connect(),
      inspector.connect(),
      web.connect(),
      webPeer.connect(),
    ]);
    const failed = opened.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
    await owner.query("set role provena_migrator");
    assert.equal(
      (
        await owner.query<{ count: string }>(
          "select count(*)::text from app.enrichment_call_gate",
        )
      ).rows[0]?.count,
      "0",
    );
    const proof = {
      schemaVersion: 1,
      observedAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 14 * 60_000).toISOString(),
      endpointGranted: true,
      personalEmailGranted: true,
      personalEmailStatusGranted: true,
      creditsRemaining: null,
      effectiveRateLimitRpm: null,
      tokenLimitRpm: null,
    };
    const contactObservation = {
      schemaVersion: 1,
      observedAt: proof.observedAt,
      status: "connected",
      errorCode: null,
      admissionProof: proof,
      observedAccess: {
        personalEmailGranted: true,
        personalEmailStatusGranted: true,
        effectiveRateLimitRpm: proof.effectiveRateLimitRpm,
        tokenLimitRpm: proof.tokenLimitRpm,
      },
      creditsRemaining: proof.creditsRemaining,
      retryAfterMs: null,
      billingEvidence: null,
    };
    const connectionConfig = {
      contactEnrichmentAdmissionV1: proof,
      contactEnrichmentObservationV1: contactObservation,
    };
    const cappedProof = { ...proof, tokenLimitRpm: 60 };
    const cappedConnectionConfig = {
      contactEnrichmentAdmissionV1: cappedProof,
      contactEnrichmentObservationV1: {
        ...contactObservation,
        admissionProof: cappedProof,
        observedAccess: {
          ...contactObservation.observedAccess,
          tokenLimitRpm: 60,
        },
      },
    };
    await owner.query(
      "insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,connected_at,config_json,capabilities_json) values($1::uuid,'crust','global','global','Synthetic enrichment runtime proof','connected',now(),$2::jsonb,'{}')",
      [providerId, JSON.stringify(connectionConfig)],
    );
    ownsGate = true;
    const a = await seed(owner, fixtures);
    const b = await seed(owner, fixtures, a.personId);
    const c = await seed(owner, fixtures);
    const d = await seed(owner, fixtures);
    const e = await seed(owner, fixtures);
    const retryReplayFixture = await seed(owner, fixtures);
    const retryConflictFixture = await seed(owner, fixtures);
    const suppressionAdmissionFixture = await seed(owner, fixtures);
    const suppressionSettlementFixture = await seed(owner, fixtures);
    const retryCompletionFixture = await seed(owner, fixtures);
    const reuseTargetFixture = await seed(owner, fixtures);
    const reuseSourceFixture = await seed(
      owner,
      fixtures,
      reuseTargetFixture.personId,
    );
    const staleTakeoverFixture = await seed(owner, fixtures);
    const connectionBillingFixture = await seed(owner, fixtures);
    const connectionRevokedFixture = await seed(owner, fixtures);
    const connectionExpiryFixture = await seed(owner, fixtures);
    const abCapFixture = await seed(owner, fixtures);
    const abBillingFixture = await seed(owner, fixtures);
    const abRevokedFixture = await seed(owner, fixtures);
    const works = new Map<string, string>();
    for (const f of fixtures) {
      const intent = await database.loadEnrichmentIntent({
        batchId: f.batchId,
        requestOutboxId: f.requestId,
      });
      assert.equal(intent.outcome, "available");
      assert.equal(
        (
          await database.registerEnrichmentWork({
            batchId: f.batchId,
            requestOutboxId: f.requestId,
            generation: 0,
          })
        ).outcome,
        "registered",
      );
      const page = await database.listEnrichmentWork({
        batchId: f.batchId,
        requestOutboxId: f.requestId,
        generation: 0,
        afterWorkItemId: null,
        limit: 100,
      });
      assert.equal(page.outcome, "available");
      if (page.outcome !== "available")
        throw new Error("Missing synthetic work page.");
      assert.equal(page.items.length, 1);
      assert.equal(page.nextWorkItemId, null);
      const work = page.items[0];
      assert.ok(work);
      works.set(f.batchId, work.workItemId);
    }
    bounceEvidence.push(await seedBounceEvidence(owner, reuseSourceFixture));
    const command = (f: Fixture) => ({
      workItemId: works.get(f.batchId)!,
      expectedGeneration: 0,
      expectedDeliveryOrdinal: 0,
      expectedClaimToken: null,
      correlationId: randomUUID(),
    });
    const firstRepo = repository(first);
    const secondRepo = repository(second);
    const firstPid = await pid(first);
    const secondPid = await pid(second);
    const ownerPid = await pid(owner);
    const webPid = await pid(web);
    const webPeerPid = await pid(webPeer);

    scenario = "A/B aggregate cap interleaving";
    await owner.query(
      "select private.release_enrichment_permit(null,null,null)",
    );
    await owner.query(
      "update app.enrichment_call_gate set permit_id=null,work_item_id=null,claim_token=null,acquired_at=null,expires_at=null,last_released_at=null,next_allowed_at='-infinity',cooldown_until=null where singleton",
    );
    await owner.query(
      "update app.crust_token_rate_gate set last_admission_id=null,last_endpoint=null,last_admitted_at=null,next_allowed_at='-infinity',cooldown_until=null,discovery_probe_token=null,discovery_permit_expires_at=null,discovery_token_limit_rpm=null where singleton",
    );
    await owner.query(
      "update app.provider_connections set status='connected',revoked_at=null,last_error_code=null,config_json=$2::jsonb where id=$1::uuid",
      [providerId, JSON.stringify(cappedConnectionConfig)],
    );
    await owner.query("begin");
    await owner.query("select private.lock_sourcing_endpoint_permit('search')");
    assert.equal(
      (
        await owner.query<{ outcome: string }>(
          "select private.admit_crust_token_rate($1::uuid,'search',60,true)->>'outcome' as outcome",
          [randomUUID()],
        )
      ).rows[0]?.outcome,
      "admitted",
    );
    const capBlockedContact = secondRepo.claimEnrichmentAttempt(
      command(abCapFixture),
    );
    void capBlockedContact.catch(() => undefined);
    await blocked(inspector, secondPid, ownerPid);
    await owner.query("commit");
    const capResult = await capBlockedContact;
    assert.equal(capResult.outcome, "resolved");
    if (capResult.outcome === "resolved") {
      assert.equal(capResult.workState.state, "waiting");
      if (capResult.workState.state === "waiting")
        assert.equal(capResult.workState.reasonCode, "provider_cooldown");
    }
    assert.equal(
      (
        await owner.query<{ count: string }>(
          "select count(*)::text from app.enrichment_attempts where campaign_membership_id=$1::uuid",
          [abCapFixture.membershipId],
        )
      ).rows[0]?.count,
      "0",
    );

    for (const [fixture, change] of [
      [abBillingFixture, "billing"],
      [abRevokedFixture, "revocation"],
    ] as const) {
      scenario = `A/B ${change} interleaving`;
      await owner.query(
        "update app.crust_token_rate_gate set last_admission_id=null,last_endpoint=null,last_admitted_at=null,next_allowed_at='-infinity',cooldown_until=null,discovery_probe_token=null,discovery_permit_expires_at=null,discovery_token_limit_rpm=null where singleton",
      );
      await owner.query(
        "update app.provider_connections set status='connected',revoked_at=null,last_error_code=null,config_json=$2::jsonb where id=$1::uuid",
        [providerId, JSON.stringify(connectionConfig)],
      );
      await owner.query("begin");
      // This is the exact A lock prefix a future Search/Profile admission uses:
      // endpoint permit, aggregate token, then canonical connection. B owns a
      // different physical gate and must wait at the shared token without a cycle.
      await owner.query(
        "select private.lock_sourcing_endpoint_permit('search')",
      );
      await owner.query(
        "select private.admit_crust_token_rate($1::uuid,'search',null,false)",
        [randomUUID()],
      );
      const blockedContact = secondRepo.claimEnrichmentAttempt(
        command(fixture),
      );
      void blockedContact.catch(() => undefined);
      await blocked(inspector, secondPid, ownerPid);
      if (change === "billing")
        await owner.query(
          "select private.latch_enrichment_discovery_billing($1::uuid,$2::uuid,'permissions',0.25)",
          [providerId, randomUUID()],
        );
      else
        await owner.query(
          "update app.provider_connections set status='revoked',revoked_at=clock_timestamp() where id=$1::uuid",
          [providerId],
        );
      await owner.query("commit");
      const result = await blockedContact;
      assert.equal(result.outcome, "resolved");
      if (result.outcome === "resolved") {
        assert.equal(result.workState.state, "held");
        if (result.workState.state === "held")
          assert.equal(
            result.workState.reasonCode,
            change === "billing"
              ? "provider_discovery_billed"
              : "provider_not_configured",
          );
      }
      assert.equal(
        (
          await owner.query<{ count: string }>(
            "select count(*)::text from app.enrichment_attempts where campaign_membership_id=$1::uuid",
            [fixture.membershipId],
          )
        ).rows[0]?.count,
        "0",
      );
    }
    await owner.query(
      "update app.provider_connections set status='connected',revoked_at=null,last_error_code=null,config_json=$2::jsonb where id=$1::uuid",
      [providerId, JSON.stringify(connectionConfig)],
    );

    for (const [fixture, sameKey] of [
      [retryReplayFixture, true],
      [retryConflictFixture, false],
    ] as const) {
      scenario = sameKey
        ? "simultaneous Retry replay"
        : "simultaneous Retry generation conflict";
      const failed = await database.failUnadmittedEnrichmentWork({
        ...command(fixture),
        requestOutboxId: fixture.requestId,
        errorCode: "dispatch_failed",
      });
      assert.equal(failed.outcome, "failed");
      const retryCommand = {
        actorMemberId: fixture.memberId,
        actorAuthUserId: fixture.authId,
        batchId: fixture.batchId,
        expectedGeneration: 0,
        idempotencyKey: randomUUID(),
        correlationId: randomUUID(),
      };
      await web.query("begin");
      const firstRetry = await createRetryEnrichmentBatchRepository(
        executor(web),
      ).retryEnrichmentBatch(retryCommand);
      assert.equal(firstRetry.outcome, "retried");
      const secondRetry = createRetryEnrichmentBatchRepository(
        executor(webPeer),
      ).retryEnrichmentBatch({
        ...retryCommand,
        idempotencyKey: sameKey ? retryCommand.idempotencyKey : randomUUID(),
      });
      void secondRetry.catch(() => undefined);
      await blocked(inspector, webPeerPid, webPid);
      await web.query("commit");
      const replay = await secondRetry;
      assert.equal(replay.outcome, sameKey ? "replayed" : "stale_generation");
      if (firstRetry.outcome !== "retried")
        throw new Error("Missing synthetic Retry result.");
      if (sameKey)
        assert.deepEqual(replay, { ...firstRetry, outcome: "replayed" });
      const state = await owner.query<{
        generation: string;
        works: string;
        events: string;
        retries: string;
        attempts: string;
      }>(
        `select enrichment_generation::text as generation,
          (select count(*)::text from app.enrichment_work_items where publication_batch_id=$1::uuid) as works,
          (select count(*)::text from app.outbox_events where aggregate_type='campaign_publication_batch' and aggregate_id=$1::uuid) as events,
          (select count(*)::text from app.idempotency_records where scope='enrichment_batch_retry:'||$1::text) as retries,
          (select count(*)::text from app.enrichment_attempts where campaign_membership_id=$2::uuid) as attempts
         from app.campaign_publication_batches where id=$1::uuid`,
        [fixture.batchId, fixture.membershipId],
      );
      assert.deepEqual(state.rows, [
        {
          generation: "1",
          works: "2",
          events: "2",
          retries: "1",
          attempts: "0",
        },
      ]);
    }
    scenario = "verified reuse serializes with contact invalidation";
    const reuseEvidence = bounceEvidence[0]!;
    await first.query("begin");
    const reuseTransactionId = await transactionId(first);
    const reused = await firstRepo.claimEnrichmentAttempt(
      command(reuseTargetFixture),
    );
    assert.equal(reused.outcome, "resolved");
    if (reused.outcome === "resolved") {
      assert.equal(reused.workState.state, "completed");
      if (reused.workState.state === "completed")
        assert.equal(
          reused.workState.contactMethodId,
          reuseEvidence.contactMethodId,
        );
    }
    const invalidationBehindReuse = createContactInvalidationRepository(
      executor(second),
    ).invalidateContactMethodForBounce({
      campaignMembershipId: reuseEvidence.membershipId,
      contactMethodId: reuseEvidence.contactMethodId,
      correlationId: randomUUID(),
      deliveryEventId: reuseEvidence.deliveryEventId,
      observedAt: reuseEvidence.observedAt,
    });
    void invalidationBehindReuse.catch(() => undefined);
    await tracedBlockedOnFixture(
      inspector,
      secondPid,
      firstPid,
      reuseTransactionId,
      ["app.people", "app.contact_methods"],
      "invalidate_contact_method_for_bounce",
      "claim_enrichment_attempt",
    );
    await first.query("commit");
    assert.equal((await invalidationBehindReuse).outcome, "invalidated");
    assert.deepEqual(
      (
        await owner.query<{
          contact_status: string;
          source_status: string;
          target_selection: string | null;
          target_status: string;
        }>(
          `select contact.verification_status::text as contact_status,
             source.status::text as source_status,
             target.status::text as target_status,
             target.selected_contact_method_id::text as target_selection
           from app.contact_methods as contact
           join app.campaign_memberships as source on source.id=$2::uuid
           join app.campaign_memberships as target on target.id=$3::uuid
           where contact.id=$1::uuid`,
          [
            reuseEvidence.contactMethodId,
            reuseSourceFixture.membershipId,
            reuseTargetFixture.membershipId,
          ],
        )
      ).rows,
      [
        {
          contact_status: "invalid",
          source_status: "blocked",
          target_selection: null,
          target_status: "blocked",
        },
      ],
    );

    scenario = "expired attempt takeover fences stale completion";
    await resetCallGate(owner);
    const staleAdmission = await firstRepo.claimEnrichmentAttempt(
      command(staleTakeoverFixture),
    );
    assert.equal(staleAdmission.outcome, "admitted");
    if (staleAdmission.outcome !== "admitted")
      throw new Error("Missing stale-takeover admission.");
    await owner.query(
      `update app.enrichment_work_items set
         lease_expires_at=now()-interval '2 minutes',
         recovery_at=now()-interval '2 minutes'
       where id=$1::uuid`,
      [works.get(staleTakeoverFixture.batchId)!],
    );
    await owner.query(
      `update app.idempotency_records set started_at=now()-interval '3 minutes'
       where scope='provider_effect:crust' and idempotency_key=$1`,
      [`v1|enrich_personal_email|${staleAdmission.fence.attemptId}`],
    );
    await second.query("begin");
    const takeoverTransactionId = await transactionId(second);
    const recovery = await createEnrichmentRecoveryRepository(
      executor(second),
    ).recoverEnrichmentWork({
      batchLimit: 100,
      workItemLimit: 100,
      correlationId: randomUUID(),
    });
    assert.ok(recovery.workItemsExamined >= 1);
    const staleCompletion = firstRepo.completeEnrichmentAttempt({
      fence: staleAdmission.fence,
      result: deliverableResult(`ce10-stale-${randomUUID()}@example.test`),
      correlationId: randomUUID(),
    });
    void staleCompletion.catch(() => undefined);
    await tracedBlockedOnFixture(
      inspector,
      firstPid,
      secondPid,
      takeoverTransactionId,
      ["app.enrichment_work_items", "app.enrichment_attempts"],
      "complete_enrichment_attempt",
      "recover_enrichment_work",
    );
    await second.query("commit");
    assert.equal((await staleCompletion).outcome, "stale");
    assert.deepEqual(
      (
        await owner.query<{
          attempt_status: string;
          contact_method_id: string | null;
          work_state: string;
        }>(
          `select attempt.status::text as attempt_status,
             attempt.contact_method_id::text,
             work.state::text as work_state
           from app.enrichment_attempts as attempt
           join app.enrichment_work_items as work on work.id=attempt.work_item_id
           where attempt.id=$1::uuid`,
          [staleAdmission.fence.attemptId],
        )
      ).rows,
      [
        {
          attempt_status: "failed",
          contact_method_id: null,
          work_state: "waiting",
        },
      ],
    );

    scenario = "suppression transaction blocks enrichment admission";
    await web.query("begin");
    const admissionSuppressionTransactionId = await transactionId(web);
    const admissionSuppression = await web.query<{ outcome: string }>(
      "select outcome from private.apply_company_suppression($1::uuid,$2::uuid,$3::uuid,'Synthetic admission race Person','manual','manual',$4::jsonb,now(),$5::uuid)",
      [
        suppressionAdmissionFixture.memberId,
        suppressionAdmissionFixture.authId,
        suppressionAdmissionFixture.companyId,
        JSON.stringify([
          {
            kind: "linkedin_url",
            rawValue: `https://www.linkedin.com/in/${suppressionAdmissionFixture.personId}`,
            normalizedValue: `linkedin.com/in/${suppressionAdmissionFixture.personId}`,
          },
        ]),
        randomUUID(),
      ],
    );
    assert.equal(admissionSuppression.rows[0]?.outcome, "created");
    const admissionBehindSuppression = firstRepo.claimEnrichmentAttempt(
      command(suppressionAdmissionFixture),
    );
    void admissionBehindSuppression.catch(() => undefined);
    await tracedBlockedOnFixture(
      inspector,
      firstPid,
      webPid,
      admissionSuppressionTransactionId,
      ["app.companies"],
      "claim_enrichment_attempt",
      "apply_company_suppression",
    );
    await web.query("commit");
    const blockedAdmission = await admissionBehindSuppression;
    assert.equal(blockedAdmission.outcome, "resolved");
    if (blockedAdmission.outcome === "resolved") {
      assert.equal(blockedAdmission.workState.state, "blocked");
      if (blockedAdmission.workState.state === "blocked")
        assert.equal(blockedAdmission.workState.reasonCode, "suppressed");
    }
    assert.deepEqual(
      (
        await owner.query<{
          attempts: number;
          member_status: string;
          selected_contact_method_id: string | null;
        }>(
          `select
             (select count(*)::integer from app.enrichment_attempts
              where campaign_membership_id=member.id) as attempts,
             member.status::text as member_status,
             member.selected_contact_method_id::text
           from app.campaign_memberships as member where member.id=$1::uuid`,
          [suppressionAdmissionFixture.membershipId],
        )
      ).rows,
      [
        {
          attempts: 0,
          member_status: "blocked",
          selected_contact_method_id: null,
        },
      ],
    );

    scenario = "suppression transaction blocks enrichment settlement";
    await resetCallGate(owner);
    const settlementAdmission = await firstRepo.claimEnrichmentAttempt(
      command(suppressionSettlementFixture),
    );
    assert.equal(settlementAdmission.outcome, "admitted");
    if (settlementAdmission.outcome !== "admitted")
      throw new Error("Missing suppression-settlement admission.");
    await web.query("begin");
    const settlementSuppressionTransactionId = await transactionId(web);
    const settlementSuppression = await web.query<{ outcome: string }>(
      "select outcome from private.apply_company_suppression($1::uuid,$2::uuid,$3::uuid,'Synthetic settlement race Person','manual','manual',$4::jsonb,now(),$5::uuid)",
      [
        suppressionSettlementFixture.memberId,
        suppressionSettlementFixture.authId,
        suppressionSettlementFixture.companyId,
        JSON.stringify([
          {
            kind: "linkedin_url",
            rawValue: `https://www.linkedin.com/in/${suppressionSettlementFixture.personId}`,
            normalizedValue: `linkedin.com/in/${suppressionSettlementFixture.personId}`,
          },
        ]),
        randomUUID(),
      ],
    );
    assert.equal(settlementSuppression.rows[0]?.outcome, "created");
    const retainedEmail = `ce10-retained-${randomUUID()}@example.test`;
    const settlementBehindSuppression = firstRepo.completeEnrichmentAttempt({
      fence: settlementAdmission.fence,
      result: deliverableResult(retainedEmail),
      correlationId: randomUUID(),
    });
    void settlementBehindSuppression.catch(() => undefined);
    await tracedBlockedOnFixture(
      inspector,
      firstPid,
      webPid,
      settlementSuppressionTransactionId,
      ["app.companies"],
      "complete_enrichment_attempt",
      "apply_company_suppression",
    );
    await web.query("commit");
    const blockedSettlement = await settlementBehindSuppression;
    assert.equal(blockedSettlement.outcome, "settled");
    if (blockedSettlement.outcome === "settled") {
      assert.equal(blockedSettlement.workState.state, "blocked");
      if (blockedSettlement.workState.state === "blocked")
        assert.equal(blockedSettlement.workState.reasonCode, "suppressed");
    }
    assert.deepEqual(
      (
        await owner.query<{
          attempt_status: string;
          contact_count: number;
          credits_used: string;
          member_status: string;
          selected_contact_method_id: string | null;
        }>(
          `select attempt.status::text as attempt_status,
             attempt.provider_credits_used::text as credits_used,
             member.status::text as member_status,
             member.selected_contact_method_id::text,
             (select count(*)::integer from app.contact_methods as contact
              where contact.person_id=member.person_id
                and contact.normalized_value=$2::extensions.citext
                and contact.verification_status='verified'
                and contact.invalidated_at is null) as contact_count
           from app.enrichment_attempts as attempt
           join app.campaign_memberships as member
             on member.id=attempt.campaign_membership_id
           where attempt.id=$1::uuid`,
          [settlementAdmission.fence.attemptId, retainedEmail],
        )
      ).rows,
      [
        {
          attempt_status: "succeeded",
          contact_count: 1,
          credits_used: "3",
          member_status: "blocked",
          selected_contact_method_id: null,
        },
      ],
    );

    scenario = "completion transaction blocks Member Retry";
    await resetCallGate(owner);
    const completionAdmission = await firstRepo.claimEnrichmentAttempt(
      command(retryCompletionFixture),
    );
    assert.equal(completionAdmission.outcome, "admitted");
    if (completionAdmission.outcome !== "admitted")
      throw new Error("Missing Retry-completion admission.");
    await first.query("begin");
    const completionTransactionId = await transactionId(first);
    const completedBeforeRetry = await firstRepo.completeEnrichmentAttempt({
      fence: completionAdmission.fence,
      result: emptyResult,
      correlationId: randomUUID(),
    });
    assert.equal(completedBeforeRetry.outcome, "settled");
    const retryBehindCompletion = createRetryEnrichmentBatchRepository(
      executor(web),
    ).retryEnrichmentBatch({
      actorMemberId: retryCompletionFixture.memberId,
      actorAuthUserId: retryCompletionFixture.authId,
      batchId: retryCompletionFixture.batchId,
      expectedGeneration: 0,
      idempotencyKey: randomUUID(),
      correlationId: randomUUID(),
    });
    void retryBehindCompletion.catch(() => undefined);
    await tracedBlockedOnFixture(
      inspector,
      webPid,
      firstPid,
      completionTransactionId,
      ["app.campaigns", "app.campaign_publication_batches"],
      "retry_enrichment_batch",
      "complete_enrichment_attempt",
    );
    await first.query("commit");
    assert.deepEqual(await retryBehindCompletion, {
      outcome: "nothing_to_retry",
    });
    assert.deepEqual(
      (
        await owner.query<{
          events: number;
          generation: string;
          member_status: string;
          retries: number;
        }>(
          `select batch.enrichment_generation::text as generation,
             member.status::text as member_status,
             (select count(*)::integer from app.idempotency_records
              where scope='enrichment_batch_retry:'||batch.id::text) as retries,
             (select count(*)::integer from app.outbox_events
              where aggregate_type='campaign_publication_batch'
                and aggregate_id=batch.id) as events
           from app.campaign_publication_batches as batch
           join app.campaign_memberships as member
             on member.publication_batch_id=batch.id
           where batch.id=$1::uuid`,
          [retryCompletionFixture.batchId],
        )
      ).rows,
      [
        {
          events: 1,
          generation: "0",
          member_status: "linkedin_only",
          retries: 0,
        },
      ],
    );

    scenario = "duplicate same-work admission";
    await resetCallGate(owner);
    await first.query("begin");
    const admitted = await firstRepo.claimEnrichmentAttempt(command(a));
    assert.equal(admitted.outcome, "admitted");
    if (admitted.outcome !== "admitted")
      throw new Error("Missing synthetic admission.");
    assert.equal(
      Date.parse(admitted.permit.expiresAt) -
        Date.parse(admitted.permit.acquiredAt),
      40_000,
    );
    const duplicate = secondRepo.claimEnrichmentAttempt(command(a));
    void duplicate.catch(() => undefined);
    await blocked(inspector, secondPid, firstPid);
    await first.query("commit");
    assert.equal((await duplicate).outcome, "stale");
    scenario = "cross-Company active Person fence";
    const competing = await secondRepo.claimEnrichmentAttempt(command(b));
    assert.equal(competing.outcome, "resolved");
    if (competing.outcome === "resolved") {
      assert.equal(competing.workState.state, "waiting");
      if (competing.workState.state === "waiting")
        assert.equal(competing.workState.reasonCode, "person_in_flight");
    }
    assert.equal(
      (
        await owner.query<{ count: string }>(
          "select count(*)::text from app.enrichment_attempts where person_id=$1::uuid",
          [a.personId],
        )
      ).rows[0]?.count,
      "1",
    );
    scenario = "Retry refuses a possible in-flight call";
    assert.deepEqual(
      await createRetryEnrichmentBatchRepository(
        executor(web),
      ).retryEnrichmentBatch({
        actorMemberId: a.memberId,
        actorAuthUserId: a.authId,
        batchId: a.batchId,
        expectedGeneration: 0,
        idempotencyKey: randomUUID(),
        correlationId: randomUUID(),
      }),
      { outcome: "unavailable", reasonCode: "batch_in_progress" },
    );
    scenario = "suppression wins over late completion";
    const suppressed = await web.query<{ outcome: string }>(
      "select outcome from private.apply_company_suppression($1::uuid,$2::uuid,$3::uuid,'Synthetic suppressed Person','manual','manual_add',$4::jsonb,now(),$5::uuid)",
      [
        a.memberId,
        a.authId,
        a.companyId,
        JSON.stringify([
          {
            kind: "linkedin_url",
            rawValue: `https://www.linkedin.com/in/${a.personId}`,
            normalizedValue: `linkedin.com/in/${a.personId}`,
          },
        ]),
        randomUUID(),
      ],
    );
    assert.equal(suppressed.rows[0]?.outcome, "created");
    const settled = await database.completeEnrichmentAttempt({
      fence: admitted.fence,
      result: emptyResult,
      correlationId: randomUUID(),
    });
    assert.equal(settled.outcome, "settled");
    if (settled.outcome === "settled")
      assert.equal(settled.workState.state, "blocked");
    scenario = "settled Person retains sixty-second admission spacing";
    const spaced = await secondRepo.claimEnrichmentAttempt(command(b));
    assert.equal(spaced.outcome, "resolved");
    if (spaced.outcome === "resolved") {
      assert.equal(spaced.workState.state, "waiting");
      if (spaced.workState.state === "waiting")
        assert.equal(spaced.workState.reasonCode, "person_spacing");
    }
    scenario = "release starts the six-second global gate";
    const gated = await firstRepo.claimEnrichmentAttempt(command(c));
    assert.equal(gated.outcome, "resolved");
    if (gated.outcome === "resolved") {
      assert.equal(gated.workState.state, "waiting");
      if (gated.workState.state === "waiting")
        assert.equal(gated.workState.reasonCode, "call_gate");
    }
    assert.equal(
      (
        await owner.query<{ spacing: string }>(
          "select extract(epoch from next_allowed_at-last_released_at)::text as spacing from app.enrichment_call_gate where singleton",
        )
      ).rows[0]?.spacing,
      "6.000000",
    );
    scenario = "entitlement rechecked after gate wait";
    await owner.query(
      "update app.enrichment_call_gate set last_released_at=now()-interval '2 minutes',next_allowed_at=now()-interval '1 minute',cooldown_until=null where singleton",
    );
    await owner.query("begin");
    await owner.query(
      "select singleton from app.enrichment_call_gate where singleton for update",
    );
    const waiting = firstRepo.claimEnrichmentAttempt(command(c));
    void waiting.catch(() => undefined);
    await blocked(inspector, firstPid, ownerPid);
    await owner.query(
      "update app.provider_connections set config_json='{}' where id=$1::uuid",
      [providerId],
    );
    await owner.query("commit");
    const refused = await waiting;
    assert.equal(refused.outcome, "resolved");
    if (refused.outcome === "resolved") {
      assert.equal(refused.workState.state, "waiting");
      if (refused.workState.state === "waiting")
        assert.equal(refused.workState.reasonCode, "provider_unavailable");
    }
    assert.equal(
      (
        await owner.query<{ count: string }>(
          "select count(*)::text from app.enrichment_attempts where campaign_membership_id=$1::uuid",
          [c.membershipId],
        )
      ).rows[0]?.count,
      "0",
    );
    scenario = "proof expiry evaluated with post-lock time";
    await owner.query(
      "update app.provider_connections set config_json=$2::jsonb where id=$1::uuid",
      [providerId, JSON.stringify(connectionConfig)],
    );
    await owner.query("begin");
    await owner.query(
      "select singleton from app.enrichment_call_gate where singleton for update",
    );
    const expiring = firstRepo.claimEnrichmentAttempt(command(e));
    void expiring.catch(() => undefined);
    await blocked(inspector, firstPid, ownerPid);
    // The claim has already started. Keep its original valid observedAt, and
    // expire after that start but before releasing the proven gate barrier.
    await owner.query(
      "with expiry as materialized(select to_jsonb(private.enrichment_timestamp(clock_timestamp()+interval '50 milliseconds')) as value) update app.provider_connections set config_json=jsonb_set(jsonb_set(config_json,'{contactEnrichmentAdmissionV1,expiresAt}',expiry.value),'{contactEnrichmentObservationV1,admissionProof,expiresAt}',expiry.value) from expiry where id=$1::uuid",
      [providerId],
    );
    await owner.query("select pg_sleep(0.1)");
    await owner.query("commit");
    const expired = await expiring;
    assert.equal(expired.outcome, "resolved");
    if (expired.outcome === "resolved") {
      assert.equal(expired.workState.state, "waiting");
      if (expired.workState.state === "waiting")
        assert.equal(expired.workState.reasonCode, "provider_unavailable");
    }
    assert.equal(
      (
        await owner.query<{ count: string }>(
          "select count(*)::text from app.enrichment_attempts where campaign_membership_id=$1::uuid",
          [e.membershipId],
        )
      ).rows[0]?.count,
      "0",
    );
    for (const [fixture, change] of [
      [connectionBillingFixture, "billing"],
      [connectionRevokedFixture, "revocation"],
      [connectionExpiryFixture, "expiry"],
    ] as const) {
      scenario = `connection ${change} wins before paid admission`;
      await owner.query(
        "update app.provider_connections set status='connected',revoked_at=null,last_error_code=null,config_json=$2::jsonb where id=$1::uuid",
        [providerId, JSON.stringify(connectionConfig)],
      );
      await owner.query("begin");
      // The exact non-key lock taken by M5 config/status writes. PostgreSQL's
      // FK KEY SHARE alone does not conflict with it; claim must own the row.
      await owner.query(
        "select id from app.provider_connections where id=$1::uuid for no key update",
        [providerId],
      );
      const claim = firstRepo.claimEnrichmentAttempt(command(fixture));
      void claim.catch(() => undefined);
      await blocked(inspector, firstPid, ownerPid);
      if (change === "billing") {
        // Presence is a durable stop even when status/error/proof disagree.
        await owner.query(
          "update app.provider_connections set config_json=config_json||'{\"contactEnrichmentBillingV1\":null}'::jsonb where id=$1::uuid",
          [providerId],
        );
      } else if (change === "revocation") {
        await owner.query(
          "update app.provider_connections set status='revoked',revoked_at=clock_timestamp() where id=$1::uuid",
          [providerId],
        );
      } else {
        await owner.query(
          "with expiry as materialized(select to_jsonb(private.enrichment_timestamp(clock_timestamp()+interval '50 milliseconds')) as value) update app.provider_connections set config_json=jsonb_set(jsonb_set(config_json,'{contactEnrichmentAdmissionV1,expiresAt}',expiry.value),'{contactEnrichmentObservationV1,admissionProof,expiresAt}',expiry.value) from expiry where id=$1::uuid",
          [providerId],
        );
        await owner.query("select pg_sleep(0.1)");
      }
      await owner.query("commit");
      const result = await claim;
      assert.equal(result.outcome, "resolved");
      if (result.outcome === "resolved") {
        assert.equal(
          result.workState.state,
          change === "expiry" ? "waiting" : "held",
        );
        if (
          result.workState.state === "waiting" ||
          result.workState.state === "held"
        )
          assert.equal(
            result.workState.reasonCode,
            change === "billing"
              ? "provider_discovery_billed"
              : change === "expiry"
                ? "provider_unavailable"
                : "provider_not_configured",
          );
      }
      assert.equal(
        (
          await owner.query<{ count: number }>(
            "select count(*)::integer as count from app.enrichment_attempts where campaign_membership_id=$1::uuid",
            [fixture.membershipId],
          )
        ).rows[0]?.count,
        0,
      );
      assert.equal(
        (
          await owner.query<{ clear: boolean }>(
            "select permit_id is null as clear from app.enrichment_call_gate where singleton",
          )
        ).rows[0]?.clear,
        true,
      );
    }
    scenario = "real protected adapter with injected provider";
    await owner.query(
      "update app.provider_connections set status='connected',revoked_at=null,last_error_code=null,config_json=$2::jsonb where id=$1::uuid",
      [providerId, JSON.stringify(connectionConfig)],
    );
    let calls = 0;
    const executed = await executeEnrichmentWork(
      {
        work: database,
        provider: {
          provider: "crust",
          async enrich() {
            calls++;
            return emptyResult;
          },
        },
      },
      command(d),
      { now: () => new Date() },
    );
    assert.equal(calls, 1);
    assert.equal(executed.outcome, "settled");
    if (executed.outcome === "settled")
      assert.equal(executed.workState.state, "miss");
    await executeEnrichmentWork(
      {
        work: database,
        provider: {
          provider: "crust",
          async enrich() {
            calls++;
            return emptyResult;
          },
        },
      },
      command(d),
      { now: () => new Date() },
    );
    assert.equal(calls, 1);
  } catch {
    // Only a fixed scenario label reaches the enclosing runner; SQL errors,
    // connection URLs and provider/contact fields never enter its output.
    failureInFlight = true;
    console.error(`Enrichment database scenario failed: ${scenario}.`);
    throw new Error(`Enrichment database verification failed (${scenario}).`);
  } finally {
    await Promise.allSettled([
      first.query("rollback"),
      second.query("rollback"),
      owner.query("rollback"),
      web.query("rollback"),
      webPeer.query("rollback"),
    ]);
    await database.close().catch(() => undefined);
    await cleanUpWithoutOutranking(
      async () => {
        try {
          if (fixtures.length > 0 || ownsGate)
            await clean(owner, fixtures, providerId, ownsGate, bounceEvidence);
        } finally {
          await Promise.allSettled([
            owner.end(),
            first.end(),
            second.end(),
            inspector.end(),
            web.end(),
            webPeer.end(),
          ]);
        }
      },
      {
        failureInFlight,
        report: (described) =>
          console.error(
            `Enrichment database cleanup failed after ${scenario}: ${described}.`,
          ),
      },
    );
  }
}
