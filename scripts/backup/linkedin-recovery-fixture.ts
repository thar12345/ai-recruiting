import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { deriveProviderEffectIdentity } from "../../packages/domain/src/provider-effect.js";

export interface LinkedInRecoveryFixture {
  readonly companyId: string;
  readonly memberId: string;
  readonly roleId: string;
  readonly campaignId: string;
  readonly emailVersionId: string;
  readonly batchId: string;
  readonly personId: string;
  readonly candidacyId: string;
  readonly membershipId: string;
  readonly providerId: string;
  readonly physicalSenderId: string;
  readonly senderAccountId: string;
  readonly versionId: string;
  readonly newerVersionId: string;
  readonly contextId: string;
  readonly reviewId: string;
  readonly enrollmentId: string;
  readonly invitationId: string;
  readonly attemptId: string;
  readonly stageId: string;
  readonly effectId: string;
}
export interface LinkedInRecoveryExpectation {
  readonly fixture: LinkedInRecoveryFixture;
  readonly fingerprint: string;
  readonly pollId: string;
  readonly participationId: string;
  readonly importSubjectId: string;
  readonly startSubjectId: string;
  readonly executionId: string;
}
export const linkedInRecoveryRowIncrements: Readonly<Record<string, bigint>> =
  Object.freeze({
    "app.audit_events": 4n,
    "app.outbox_events": 0n,
    "app.linkedin_control_intents": 1n,
    "app.linkedin_control_executions": 1n,
    "app.linkedin_control_execution_intents": 1n,
    "app.linkedin_control_observations": 2n,
    "app.linkedin_role_resumes": 1n,
    "app.linkedin_stage_participations": 1n,
    "app.linkedin_delivery_effect_subjects": 2n,
    "app.linkedin_delivery_effect_members": 2n,
    "app.roles": 1n,
    "app.campaigns": 1n,
    "app.campaign_versions": 1n,
    "app.campaign_steps": 2n,
    "app.campaign_publication_batches": 1n,
    "app.campaign_memberships": 1n,
    "app.people": 1n,
    "app.person_identifiers": 1n,
    "app.candidacies": 1n,
    "app.candidate_state_events": 3n,
    "app.provider_connections": 1n,
    "app.linkedin_company_workspaces": 1n,
    "app.linkedin_physical_senders": 1n,
    "app.linkedin_sender_accounts": 1n,
    "app.linkedin_role_senders": 1n,
    "app.client_linkedin_invitations": 1n,
    "app.client_linkedin_attempts": 1n,
    "app.linkedin_sequence_versions": 2n,
    "app.linkedin_sequence_sender_contexts": 1n,
    "app.linkedin_sequence_reviews": 1n,
    "app.linkedin_sequence_states": 1n,
    "app.linkedin_role_activations": 1n,
    "app.sequence_enrollments": 1n,
    "app.linkedin_enrollment_actions": 3n,
    "app.outreach_contact_history": 1n,
    "app.outreach_contact_identity_keys": 1n,
    "app.contact_safety_subjects": 2n,
    "app.outreach_person_reservations": 2n,
    "app.linkedin_sender_profile_owners": 1n,
    "app.linkedin_admission_observations": 1n,
    "app.linkedin_campaign_stages": 1n,
    "app.linkedin_campaign_stage_effects": 5n,
    "app.idempotency_records": 2n,
    "app.linkedin_inbox_polls": 1n,
    "app.linkedin_message_observations": 2n,
    "app.conversations": 1n,
    "app.enrollment_conversations": 1n,
  });
export function linkedInRecoveryFixture(
  companyId: string,
  memberId: string,
): LinkedInRecoveryFixture {
  return {
    companyId,
    memberId,
    roleId: randomUUID(),
    campaignId: randomUUID(),
    emailVersionId: randomUUID(),
    batchId: randomUUID(),
    personId: randomUUID(),
    candidacyId: randomUUID(),
    membershipId: randomUUID(),
    providerId: randomUUID(),
    physicalSenderId: randomUUID(),
    senderAccountId: randomUUID(),
    versionId: randomUUID(),
    newerVersionId: randomUUID(),
    contextId: randomUUID(),
    reviewId: randomUUID(),
    enrollmentId: randomUUID(),
    invitationId: randomUUID(),
    attemptId: randomUUID(),
    stageId: randomUUID(),
    effectId: randomUUID(),
  };
}
function requireProof(value: boolean): void {
  if (!value) throw new Error("Synthetic LinkedIn recovery proof failed.");
}
function effectIdentity(f: LinkedInRecoveryFixture) {
  const result = deriveProviderEffectIdentity({
    provider: "heyreach",
    effectName: "linkedin_stage_list_create",
    subjectId: f.effectId,
  });
  if (!result.ok)
    throw new Error("Synthetic LinkedIn recovery identity failed.");
  return result.value;
}
const scopes = (f: LinkedInRecoveryFixture) =>
  [
    ["linkedin_company_workspaces", "company_id", f.companyId, 1],
    ["linkedin_physical_senders", "id", f.physicalSenderId, 1],
    ["linkedin_sender_accounts", "id", f.senderAccountId, 1],
    ["linkedin_role_senders", "role_id", f.roleId, 1],
    ["client_linkedin_invitations", "id", f.invitationId, 1],
    ["client_linkedin_attempts", "id", f.attemptId, 1],
    ["linkedin_sequence_versions", "campaign_id", f.campaignId, 2],
    ["linkedin_sequence_sender_contexts", "campaign_id", f.campaignId, 1],
    ["linkedin_sequence_reviews", "campaign_id", f.campaignId, 1],
    ["linkedin_sequence_states", "campaign_id", f.campaignId, 1],
    ["linkedin_role_activations", "role_id", f.roleId, 1],
    [
      "linkedin_enrollment_actions",
      "sequence_enrollment_id",
      f.enrollmentId,
      3,
    ],
    ["outreach_contact_history", "role_id", f.roleId, 1],
    ["outreach_contact_identity_keys", "contact_history_id", f.roleId, 1],
    ["outreach_person_reservations", "enrollment_id", f.enrollmentId, 2],
    ["linkedin_sender_profile_owners", "enrollment_id", f.enrollmentId, 1],
    [
      "linkedin_admission_observations",
      "campaign_membership_id",
      f.membershipId,
      1,
    ],
    ["linkedin_campaign_stages", "id", f.stageId, 1],
    ["linkedin_campaign_stage_effects", "stage_id", f.stageId, 5],
    ["sequence_enrollments", "id", f.enrollmentId, 1],
    ["idempotency_records", "resource_id", f.stageId, 2],
    ["contact_safety_subjects", "company_id", f.companyId, 2],
    ["linkedin_inbox_polls", "enrollment_id", f.enrollmentId, 1],
    ["linkedin_message_observations", "poll_id", f.enrollmentId, 2],
    ["conversations", "candidacy_id", f.candidacyId, 1],
    ["enrollment_conversations", "sequence_enrollment_id", f.enrollmentId, 1],
    ["linkedin_stage_participations", "stage_id", f.stageId, 1],
    ["linkedin_delivery_effect_subjects", "stage_id", f.stageId, 2],
    ["linkedin_delivery_effect_members", "subject_id", f.stageId, 2],
    ["audit_events", "correlation_id", f.stageId, 4],
    ["outbox_events", "correlation_id", f.stageId, 0],
    ["linkedin_control_intents", "role_id", f.roleId, 1],
    ["linkedin_role_resumes", "role_id", f.roleId, 1],
    ["linkedin_control_executions", "role_id", f.roleId, 1],
    ["linkedin_control_execution_intents", "execution_id", f.roleId, 1],
    ["linkedin_control_observations", "execution_id", f.roleId, 2],
  ] as const;
/** The Resume receipt is the only idempotency row not keyed by the stage. */
const resumeScope = (f: LinkedInRecoveryFixture) =>
  `linkedin.resume:${f.memberId}:${f.roleId}`;
async function fingerprint(
  client: Client,
  f: LinkedInRecoveryFixture,
): Promise<string> {
  const hashes: string[] = [];
  for (const [table, column, id, count] of scopes(f)) {
    // Table and column names come exclusively from the fixed inventory above.
    // Contact keys are scoped through their original immutable contact record.
    const predicate =
      table === "outreach_contact_identity_keys"
        ? "contact_history_id in(select id from app.outreach_contact_history where role_id=$1::uuid)"
        : table === "linkedin_delivery_effect_members"
          ? "subject_id in(select id from app.linkedin_delivery_effect_subjects where stage_id=$1::uuid)"
          : table === "linkedin_message_observations"
            ? "poll_id in(select id from app.linkedin_inbox_polls where enrollment_id=$1::uuid)"
            : table === "contact_safety_subjects"
              ? "company_id=$1::uuid and ((subject_kind='person' and subject_key=$2) or (subject_kind='linkedin_url' and subject_key=$3))"
              : table === "linkedin_control_execution_intents" ||
                  table === "linkedin_control_observations"
                ? "execution_id in(select id from app.linkedin_control_executions where role_id=$1::uuid)"
                : table === "idempotency_records"
                  ? "(resource_id=$1::uuid or scope=$2)"
                  : `${column}=$1::uuid`;
    const result = await client.query<{ count: string; fingerprint: string }>(
      `select count(*)::text as count,encode(extensions.digest(coalesce(jsonb_agg(to_jsonb(item) order by to_jsonb(item)::text),'[]'::jsonb)::text,'sha256'),'hex') as fingerprint from app.${table} item where ${predicate}`,
      table === "contact_safety_subjects"
        ? [f.companyId, f.personId, `linkedin.com/in/recovery-${f.personId}`]
        : table === "idempotency_records"
          ? [id, resumeScope(f)]
          : [table === "outreach_contact_identity_keys" ? f.roleId : id],
    );
    const row = result.rows[0];
    requireProof(
      result.rows.length === 1 &&
        row?.count === String(count) &&
        /^[0-9a-f]{64}$/u.test(row.fingerprint),
    );
    hashes.push(`${table}:${row?.fingerprint}`);
  }
  const coherence = await client.query<{ coherent: boolean }>(
    `select state.current_version_id=$2::uuid and enrollment.linkedin_version_id=$3::uuid
      and enrollment.linkedin_sender_context_id=$4::uuid and enrollment.linkedin_sender_account_id=$5::uuid
      and stage.version_id=enrollment.linkedin_version_id and stage.sender_context_id=enrollment.linkedin_sender_context_id
      and stage.review_id=enrollment.linkedin_review_id and stage.sender_account_id=enrollment.linkedin_sender_account_id
      and stage.status='unknown' and message.state='unknown' and message.provider_attempted_at is not null
      and activation.enabled and activation.generation=3 and activation.pause_kind is null and activation.paused_at is null
      and execution.operation='pause_campaign' and execution.stage_id=stage.id and execution.state='observed_paused' and execution.quiescence='unproven'
      and execution.possible_dispatch_at is not null and execution.acknowledged_at is not null and execution.observed_campaign_status='PAUSED'
      and execution.claim_token is null and execution.provider_campaign_id=stage.provider_campaign_id and execution.closed_by_resume_id=resume.id
      and resume.company_id=enrollment.company_id and resume.from_generation=2 and resume.to_generation=3 and resume.actor_member_id=$9::uuid
      and exists(select 1 from app.linkedin_control_execution_intents link where link.execution_id=execution.id and link.intent_id=control.id)
      and (select count(*) from app.linkedin_control_observations observation where observation.execution_id=execution.id and observation.kind in ('acknowledged','readback'))=2
      and control.kind='pause' and control.cause='manual_pause' and control.company_id=enrollment.company_id
      and control.target_json->>'type'='stage' and control.target_json->>'stageId'=stage.id::text
      and control.target_json->>'providerCampaignId'=stage.provider_campaign_id
      and control.target_json->>'senderAccountId'=enrollment.linkedin_sender_account_id::text
      and participant.version_id=enrollment.linkedin_version_id and participant.review_id=enrollment.linkedin_review_id
      and participant.sender_context_id=enrollment.linkedin_sender_context_id and participant.sender_account_id=enrollment.linkedin_sender_account_id
      and participant.enrollment_id=enrollment.id and participant.provider_connection_id=enrollment.provider_connection_id
      and participant.physical_sender_id=context.physical_sender_id and participant.profile_url=enrollment.linkedin_profile_url
      and participant.provider_list_id=stage.provider_list_id and participant.provider_campaign_id=stage.provider_campaign_id
      and participant.rendering_fingerprint=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(enrollment.linkedin_rendering_json::text,'UTF8')),'hex')
      and participant.campaign_lead_id='600' and participant.member_id='ACoRecoverySynthetic' and participant.membership_observed_at is not null
      and imported.revision=2 and imported.possible_dispatch_at is not null and imported.unknown_at is not null and imported.unknown_reason='mutation_unresolved'
      and imported.acknowledged_at is null and started.revision=2 and started.possible_dispatch_at is not null
      and started.acknowledged_at is not null and started.unknown_at is not null and started.unknown_reason='read_unavailable'
      and imported.provider_list_id=stage.provider_list_id and imported.provider_campaign_id=stage.provider_campaign_id
      and started.provider_list_id=stage.provider_list_id and started.provider_campaign_id=stage.provider_campaign_id
      and exists(select 1 from app.linkedin_delivery_effect_members member where member.subject_id=imported.id and member.participation_id=participant.id and member.membership_observed_at=participant.membership_observed_at)
      and exists(select 1 from app.linkedin_delivery_effect_members member where member.subject_id=started.id and member.participation_id=participant.id and member.membership_observed_at is null)
      and message.actual_sent_at is null and not exists(select 1 from app.outreach_person_reservations where enrollment_id=enrollment.id and released_at is not null)
      and invitation.status='unknown' and attempt.state='unknown' and attempt.claim_token is null
      and invitation.token_hash ~ '^[a-f0-9]{64}$'
      and poll.mode='thread' and poll.claim_token is null and poll.lease_expires_at is null
      and poll.provider_connection_id=enrollment.provider_connection_id and poll.sender_account_id=enrollment.linkedin_sender_account_id
      and poll.provider_account_id='501' and poll.profile_url=enrollment.linkedin_profile_url
      and poll.physical_sender_id=context.physical_sender_id and poll.history_start_at=first_action.actual_sent_at
      and poll.first_managed_action_id=first_action.id and poll.hold_reasons @> array['direction_unproven']::text[]
      and poll.history_coverage='reported_count_matches'
      and (select count(*) from app.linkedin_message_observations observation where observation.poll_id=poll.id and observation.direction='unknown' and observation.message_id is null and observation.occurred_at>poll.history_start_at)=2
      and (select count(*) from app.linkedin_message_observations observation where observation.poll_id=poll.id and observation.payload_json='{"redacted":true}'::jsonb and observation.redacted_at>=observation.retention_expires_at)=1
      and not exists(select 1 from app.messages canonical where canonical.conversation_id=poll.conversation_id)
      and exists(select 1 from app.enrollment_conversations mapping where mapping.sequence_enrollment_id=enrollment.id and mapping.conversation_id=poll.conversation_id)
      as coherent
     from app.linkedin_sequence_states state
     join app.sequence_enrollments enrollment on enrollment.id=$6::uuid
     join app.linkedin_campaign_stages stage on stage.id=$7::uuid
     join app.linkedin_enrollment_actions message on message.sequence_enrollment_id=enrollment.id and message.kind='message'
     join app.client_linkedin_invitations invitation on invitation.id=$8::uuid
     join app.client_linkedin_attempts attempt on attempt.invitation_id=invitation.id
     join app.linkedin_inbox_polls poll on poll.enrollment_id=enrollment.id
     join app.linkedin_sequence_sender_contexts context on context.id=enrollment.linkedin_sender_context_id
     join app.linkedin_enrollment_actions first_action on first_action.sequence_enrollment_id=enrollment.id and first_action.kind='request'
     join app.linkedin_stage_participations participant on participant.stage_id=stage.id and participant.enrollment_id=enrollment.id
     join app.linkedin_delivery_effect_subjects imported on imported.stage_id=stage.id and imported.operation='import'
     join app.linkedin_delivery_effect_subjects started on started.stage_id=stage.id and started.operation='start' 
     join app.linkedin_role_activations activation on activation.role_id=stage.role_id
     join app.linkedin_control_intents control on control.role_id=stage.role_id
     join app.linkedin_control_executions execution on execution.role_id=stage.role_id
     join app.linkedin_role_resumes resume on resume.role_id=stage.role_id
     where state.campaign_id=$1::uuid`,
    [
      f.campaignId,
      f.newerVersionId,
      f.versionId,
      f.contextId,
      f.senderAccountId,
      f.enrollmentId,
      f.stageId,
      f.invitationId,
      f.memberId,
    ],
  );
  requireProof(
    coherence.rows.length === 1 && coherence.rows[0]?.coherent === true,
  );
  return createHash("sha256").update(hashes.join("\n")).digest("hex");
}

/** A synthetic retained backup graph; no provider operation or outbox is emitted. */
export async function seedLinkedInRecoveryFixture(
  client: Client,
  f: LinkedInRecoveryFixture,
): Promise<LinkedInRecoveryExpectation> {
  const q = async (sql: string, ...args: unknown[]) => client.query(sql, args);
  await q(
    "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1,$2,'LinkedIn recovery Role','active','UTC',$3)",
    f.roleId,
    f.companyId,
    f.memberId,
  );
  await q(
    "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1,$2,$3,$4)",
    f.campaignId,
    f.companyId,
    f.roleId,
    f.memberId,
  );
  await q(
    "insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values($1,$2,$3,1,1,$4,'cpl_edited',repeat('b',64))",
    f.emailVersionId,
    f.campaignId,
    f.companyId,
    f.memberId,
  );
  await q(
    "insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values($1,1,0,'Synthetic subject','<p>Synthetic copy.</p>','[]'),($1,2,3,null,'<p>Synthetic follow-up.</p>','[]')",
    f.emailVersionId,
  );
  await q(
    "update app.campaigns set current_version_id=$2 where id=$1",
    f.campaignId,
    f.emailVersionId,
  );
  await q(
    "insert into app.people(id,full_name) values($1,'Synthetic LinkedIn Person')",
    f.personId,
  );
  const profile = `https://www.linkedin.com/in/recovery-${f.personId}/`;
  const normalized = `linkedin.com/in/recovery-${f.personId}`;
  await q(
    "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) values($1,'linkedin_url',$2,$3,true,now(),now())",
    f.personId,
    profile,
    normalized,
  );
  const eventId = randomUUID();
  await q(
    "insert into app.candidacies(id,role_id,person_id,current_pipeline_state,current_state_event_id,surfaced_at) values($1,$2,$3,'surfaced',$4,now())",
    f.candidacyId,
    f.roleId,
    f.personId,
    eventId,
  );
  await q(
    "insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,company_id,from_state,to_state,actor_kind,source_type,occurred_at) values($1,$2,1,$3,$4,null,'surfaced','system','linkedin_recovery_fixture',now())",
    eventId,
    f.candidacyId,
    f.roleId,
    f.companyId,
  );
  await q(
    "select private.transition_candidate($1,'cpl_approved','member',$2,null,null,null,'review_action',null,null,null,now(),null,null,null)",
    f.candidacyId,
    f.memberId,
  );
  await q(
    "insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash) values($1,$2,$3,$4,$5,now(),private.campaign_publication_request_hash(array[$6::uuid]))",
    f.batchId,
    f.campaignId,
    f.emailVersionId,
    f.memberId,
    randomUUID(),
    f.candidacyId,
  );
  await q(
    "insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at) values($1,$2,$3,$4,$5,$6,$7,'linkedin_only',now(),now(),now())",
    f.membershipId,
    f.campaignId,
    f.emailVersionId,
    f.batchId,
    f.candidacyId,
    f.roleId,
    f.personId,
  );
  await q(
    "select private.transition_candidate($1,'published','member',$2,null,null,null,'campaign_membership',$3,null,null,now(),null,null,null)",
    f.candidacyId,
    f.memberId,
    f.membershipId,
  );
  await q(
    "insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id) values($1,'heyreach','company',$2::uuid::text,$2,'Synthetic recovery HeyReach','connected','{}','{}',now(),$3)",
    f.providerId,
    f.companyId,
    f.memberId,
  );
  await q(
    "insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values($1,$2,'123','ready')",
    f.companyId,
    f.providerId,
  );
  await q(
    "insert into app.linkedin_physical_senders(id,normalized_profile_url) values($1,$2)",
    f.physicalSenderId,
    `https://www.linkedin.com/in/recovery-${f.physicalSenderId}/`,
  );
  await q(
    "insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at) values($1,$2,$3,$4,'501','Synthetic Manager',$5,now())",
    f.senderAccountId,
    f.companyId,
    f.providerId,
    f.physicalSenderId,
    f.memberId,
  );
  await q(
    "insert into app.linkedin_role_senders(role_id,company_id,sender_account_id,sender_title,assigned_by_member_id) values($1,$2,$3,'Hiring manager',$4)",
    f.roleId,
    f.companyId,
    f.senderAccountId,
    f.memberId,
  );
  await q(
    "insert into app.linkedin_sequence_versions(id,campaign_id,version_number,connection_note,recruiting_message,origin,created_by_member_id) values($1,$2,1,'Hello {first_name}','About {role_title}','cpl_edited',$4),($3,$2,2,'Updated note','Updated message','cpl_edited',$4)",
    f.versionId,
    f.campaignId,
    f.newerVersionId,
    f.memberId,
  );
  await q(
    "insert into app.linkedin_sequence_sender_contexts(id,campaign_id,physical_sender_id,first_name,title) values($1,$2,$3,'Synthetic','Hiring manager')",
    f.contextId,
    f.campaignId,
    f.physicalSenderId,
  );
  await q(
    "insert into app.linkedin_sequence_reviews(id,campaign_id,version_id,sender_context_id,reviewed_by_member_id) values($1,$2,$3,$4,$5)",
    f.reviewId,
    f.campaignId,
    f.versionId,
    f.contextId,
    f.memberId,
  );
  await q(
    "insert into app.linkedin_sequence_states(campaign_id,current_version_id,current_sender_context_id,reviewed_id,lock_version) values($1,$2,$3,$4,4)",
    f.campaignId,
    f.newerVersionId,
    f.contextId,
    f.reviewId,
  );
  await q(
    "insert into app.linkedin_role_activations(role_id,campaign_id,activated_by_member_id) values($1,$2,$3)",
    f.roleId,
    f.campaignId,
    f.memberId,
  );
  const fixed = {
    "{sender_first_name}": "Synthetic",
    "{sender_title}": "Hiring manager",
    "{role_title}": "LinkedIn recovery Role",
    "{company_name}": "Recovery smoke Company",
  };
  const rendering = {
    schemaVersion: 1,
    inputs: { ...fixed, "{first_name}": "Synthetic" },
    connectionNote: "Hello Synthetic",
    recruitingMessage: "About LinkedIn recovery Role",
  };
  await q(
    "insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,status,provider_connection_id,idempotency_key,company_id,linkedin_version_id,linkedin_sender_context_id,linkedin_sender_account_id,linkedin_review_id,linkedin_rendering_json,linkedin_profile_url,linkedin_first_eligible_at,linkedin_queue_entered_at) values($1,$2,null,$3,$4,'linkedin','active',$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,now(),now())",
    f.enrollmentId,
    f.membershipId,
    f.candidacyId,
    f.personId,
    f.providerId,
    `linkedin-membership:${f.membershipId}`,
    f.companyId,
    f.versionId,
    f.contextId,
    f.senderAccountId,
    f.reviewId,
    JSON.stringify(rendering),
    profile,
  );
  await q(
    "insert into app.contact_safety_subjects(company_id,subject_kind,subject_key) values($1,'person',$2),($1,'linkedin_url',$3)",
    f.companyId,
    f.personId,
    normalized,
  );
  await q(
    "select private.reserve_outreach_person($1,$2,$3,$4)",
    f.companyId,
    f.personId,
    f.roleId,
    f.enrollmentId,
  );
  await q(
    "insert into app.linkedin_sender_profile_owners(physical_sender_id,normalized_profile_url,enrollment_id) values($1,$2,$3)",
    f.physicalSenderId,
    profile,
    f.enrollmentId,
  );
  await q(
    "insert into app.linkedin_admission_observations(campaign_membership_id,enrollment_id) values($1,$2)",
    f.membershipId,
    f.enrollmentId,
  );
  await q(
    "insert into app.linkedin_enrollment_actions(sequence_enrollment_id,kind,state,provider_attempted_at,actual_sent_at,observed_at) values($1,'request','confirmed',now()-interval '32 days',now()-interval '32 days',null),($1,'acceptance','confirmed',null,null,now()-interval '31 days 20 minutes'),($1,'message','unknown',now()-interval '1 day',null,null)",
    f.enrollmentId,
  );
  await q(
    "insert into app.client_linkedin_invitations(id,company_id,role_id,expected_profile_url,sender_title,proxy_country_code,token_hash,created_by_member_id,status,generation,sender_account_id,correlation_id) values($1,$2,$3,$4,'Hiring manager','CA',$5,$6,'unknown',1,$7,$8)",
    f.invitationId,
    f.companyId,
    f.roleId,
    `https://www.linkedin.com/in/recovery-${f.physicalSenderId}/`,
    createHash("sha256").update(randomUUID()).digest("hex"),
    f.memberId,
    f.senderAccountId,
    randomUUID(),
  );
  await q(
    "insert into app.client_linkedin_attempts(id,invitation_id,provider_connection_id,provider_workspace_id,generation,operation,state,provider_account_id,settled_at,failure_code) values($1,$2,$3,'123',1,'reconnect','unknown','501',now(),'outcome_unknown')",
    f.attemptId,
    f.invitationId,
    f.providerId,
  );
  await q(
    "insert into app.linkedin_campaign_stages(id,company_id,role_id,campaign_id,version_id,sender_context_id,review_id,sender_account_id,physical_sender_id,provider_connection_id,provider_workspace_id,stage,fixed_inputs_json,rendering_fingerprint,status,last_reason_code,provider_list_id,provider_campaign_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'123','invite',$11::jsonb,private.linkedin_stage_fixed_input_fingerprint($11::jsonb),'unknown','provider_effect_unresolved','100','200')",
    f.stageId,
    f.companyId,
    f.roleId,
    f.campaignId,
    f.versionId,
    f.contextId,
    f.reviewId,
    f.senderAccountId,
    f.physicalSenderId,
    f.providerId,
    JSON.stringify(fixed),
  );
  await q(
    "insert into app.linkedin_campaign_stage_effects(id,stage_id,operation) values($1,$2,'list_create')",
    f.effectId,
    f.stageId,
  );
  await q(
    "insert into app.linkedin_campaign_stage_effects(stage_id,operation) select $1,operation from unnest(array['campaign_create','sequence','settings','schedule']) operation",
    f.stageId,
  );
  const identity = effectIdentity(f);
  await q(
    "insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,expires_at) values($1,$2,$4,'processing','linkedin_campaign_stage',$3,'{\"state\":\"ambiguous\"}',now(),now()+interval '1 day')",
    identity.scope,
    identity.idempotencyKey,
    f.stageId,
    `${identity.requestFingerprint}|${f.stageId}`,
  );
  const ledger = await seedDeliveryRecoveryEvidence(client, f);
  const pollId = await seedInboxRecoveryEvidence(client, f);
  await client.query(
    "select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('campaign-role:'||$1::uuid::text,0))",
    [f.roleId],
  );
  await client.query("select id from app.roles where id=$1::uuid for update", [
    f.roleId,
  ]);
  await client.query(
    "select id from app.campaigns where id=$1::uuid for update",
    [f.campaignId],
  );
  const controls = await client.query<{ created: number }>(
    "select private.append_linkedin_role_control($1,'manual_pause',$2,$3) as created",
    [f.roleId, `recovery:${f.roleId}`, f.stageId],
  );
  requireProof(controls.rows[0]?.created === 1);
  const executionId = await seedRemoteControlRecoveryEvidence(client, f);
  return {
    fixture: f,
    fingerprint: await fingerprint(client, f),
    pollId,
    ...ledger,
    executionId,
  };
}
/** Drives the Role pause through the fenced worker doors to an observed pause,
 * then an explicit reviewed Resume. The lease is installed for this Role only,
 * so the drill never runs the global claim door over unrelated work, and no
 * provider is called. Caller already holds the Role advisory lock. */
async function seedRemoteControlRecoveryEvidence(
  client: Client,
  f: LinkedInRecoveryFixture,
): Promise<string> {
  const materialized = await client.query<{ created: number }>(
    "select private.materialize_linkedin_control_executions($1) as created",
    [f.roleId],
  );
  requireProof(materialized.rows[0]?.created === 1);
  const claimToken = randomUUID();
  const claimed = await client.query<{ id: string }>(
    "with leased as (update app.linkedin_control_executions set state='claimed',claim_token=$2,claim_generation=1,lease_expires_at=pg_catalog.transaction_timestamp()+interval '5 minutes',attempts=1,revision=revision+1 where role_id=$1 and operation='pause_campaign' and state='requested' returning id) select id::text as id from leased",
    [f.roleId, claimToken],
  );
  const executionId = claimed.rows[0]?.id;
  requireProof(claimed.rows.length === 1 && executionId !== undefined);
  if (executionId === undefined)
    throw new Error("Synthetic LinkedIn remote control recovery failed.");
  await client.query("set local role provena_worker");
  const fenced = async (
    sql: string,
    extra: readonly unknown[],
    state: string,
  ) => {
    const result = await client.query<{
      result: { outcome: string; state: string };
    }>(sql, [executionId, claimToken, 1, ...extra]);
    requireProof(
      result.rows[0]?.result.outcome === "recorded" &&
        result.rows[0].result.state === state,
    );
  };
  await fenced(
    "select private.mark_linkedin_control_dispatching($1,$2,$3) as result",
    [],
    "dispatching",
  );
  await fenced(
    "select private.record_linkedin_control_result($1,$2,$3,$4::jsonb) as result",
    [JSON.stringify({ kind: "acknowledged" })],
    "acknowledged",
  );
  await fenced(
    "select private.record_linkedin_control_result($1,$2,$3,$4::jsonb) as result",
    [
      JSON.stringify({
        kind: "readback",
        campaignStatus: "PAUSED",
        leadStatus: null,
        providerMemberId: null,
      }),
    ],
    "observed_paused",
  );
  await client.query("reset role");
  const member = await client.query<{ auth: string }>(
    "select auth_user_id::text as auth from app.members where id=$1 and status='active'",
    [f.memberId],
  );
  const auth = member.rows[0]?.auth;
  requireProof(member.rows.length === 1 && auth !== undefined);
  await client.query("set local role provena_web");
  const view = await client.query<{
    result: { outcome: string; reviewFingerprint: string };
  }>("select private.load_linkedin_control_executions($1,$2,$3,$4) as result", [
    f.memberId,
    auth,
    f.companyId,
    f.roleId,
  ]);
  const reviewed = view.rows[0]?.result;
  requireProof(
    reviewed?.outcome === "loaded" &&
      /^[0-9a-f]{64}$/u.test(reviewed.reviewFingerprint),
  );
  const resumed = await client.query<{
    result: { outcome: string; generation: number };
  }>("select private.resume_linkedin_role($1,$2,$3::jsonb) as result", [
    f.memberId,
    auth,
    JSON.stringify({
      companyId: f.companyId,
      roleId: f.roleId,
      expectedGeneration: 2,
      reviewFingerprint: reviewed?.reviewFingerprint,
      idempotencyKey: randomUUID(),
      correlationId: f.stageId,
    }),
  ]);
  await client.query("reset role");
  requireProof(
    resumed.rows[0]?.result.outcome === "resumed" &&
      resumed.rows[0].result.generation === 3,
  );
  return executionId;
}
async function seedDeliveryRecoveryEvidence(
  client: Client,
  f: LinkedInRecoveryFixture,
): Promise<
  Readonly<{
    participationId: string;
    importSubjectId: string;
    startSubjectId: string;
  }>
> {
  await client.query("set local role provena_worker");
  const participation = await client.query<{
    result: {
      outcome: string;
      participation: {
        participationId: string;
        stageId: string;
        enrollmentId: string;
      };
    };
  }>("select private.ensure_linkedin_stage_participation($1,$2,$3) as result", [
    f.enrollmentId,
    f.stageId,
    f.stageId,
  ]);
  const part = participation.rows[0]?.result;
  requireProof(
    part?.outcome === "created" &&
      part.participation.stageId === f.stageId &&
      part.participation.enrollmentId === f.enrollmentId &&
      /^[0-9a-f-]{36}$/u.test(part.participation.participationId),
  );
  if (part === undefined)
    throw new Error("Synthetic LinkedIn delivery recovery admission failed.");
  const participationId = part.participation.participationId;
  const ensureSubject = async (operation: "import" | "start") => {
    const result = await client.query<{
      result: {
        outcome: string;
        subject: {
          subjectId: string;
          stageId: string;
          operation: string;
          participationIds: readonly string[];
        };
      };
    }>(
      "select private.ensure_linkedin_delivery_effect_subject($1,$2,$3::uuid[],$4) as result",
      [operation, f.stageId, [participationId], f.stageId],
    );
    const value = result.rows[0]?.result;
    requireProof(
      value?.outcome === "created" &&
        value.subject.stageId === f.stageId &&
        value.subject.operation === operation &&
        value.subject.participationIds.length === 1 &&
        value.subject.participationIds[0] === participationId &&
        /^[0-9a-f-]{36}$/u.test(value.subject.subjectId),
    );
    if (value === undefined)
      throw new Error("Synthetic LinkedIn delivery recovery subject failed.");
    return value.subject.subjectId;
  };
  const record = async (
    subjectId: string,
    revision: number,
    sql: string,
    values: readonly unknown[],
  ) => {
    const result = await client.query<{
      result: { outcome: string; revision: number };
    }>(sql, [subjectId, revision, ...values]);
    requireProof(
      result.rows[0]?.result.outcome === "recorded" &&
        result.rows[0].result.revision === revision + 1,
    );
  };
  const importSubjectId = await ensureSubject("import");
  await record(
    importSubjectId,
    0,
    "select private.record_linkedin_delivery_effect_evidence($1,$2,jsonb_build_object('kind','membership','observedAt',clock_timestamp(),'participationId',$3::uuid,'providerCampaignId','200','providerAccountId','501','profileUrl',$4::text,'campaignLeadId','600','memberId','ACoRecoverySynthetic')) as result",
    [participationId, `https://www.linkedin.com/in/recovery-${f.personId}/`],
  );
  await record(
    importSubjectId,
    1,
    "select private.record_linkedin_delivery_effect_evidence($1,$2,jsonb_build_object('kind','unknown','observedAt',clock_timestamp(),'reasonCode','mutation_unresolved')) as result",
    [],
  );
  const startSubjectId = await ensureSubject("start");
  await record(
    startSubjectId,
    0,
    "select private.record_linkedin_delivery_effect_evidence($1,$2,jsonb_build_object('kind','acknowledgment','observedAt',clock_timestamp(),'providerCampaignId','200')) as result",
    [],
  );
  await record(
    startSubjectId,
    1,
    "select private.record_linkedin_delivery_effect_evidence($1,$2,jsonb_build_object('kind','unknown','observedAt',clock_timestamp(),'reasonCode','read_unavailable')) as result",
    [],
  );
  await client.query("reset role");
  return { participationId, importSubjectId, startSubjectId };
}
async function seedInboxRecoveryEvidence(
  client: Client,
  f: LinkedInRecoveryFixture,
): Promise<string> {
  const empty = await client.query<{ empty: boolean }>(
    "select not exists(select 1 from app.linkedin_inbox_polls) and not exists(select 1 from app.linkedin_message_observations) as empty",
  );
  requireProof(empty.rows[0]?.empty === true);
  async function claim(mode: "discovery" | "thread") {
    const result = await client.query<{ result: Record<string, unknown> }>(
      "select private.claim_linkedin_inbox_poll('123') as result",
    );
    const value = result.rows[0]?.result;
    const uuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
    if (
      typeof value !== "object" ||
      value === null ||
      value.outcome !== "claimed" ||
      value.mode !== mode ||
      value.enrollmentId !== f.enrollmentId ||
      typeof value.pollId !== "string" ||
      !uuid.test(value.pollId) ||
      typeof value.claimToken !== "string" ||
      !uuid.test(value.claimToken) ||
      typeof value.generation !== "number" ||
      !Number.isSafeInteger(value.generation) ||
      value.generation < 1
    )
      throw new Error("Synthetic LinkedIn inbox recovery admission failed.");
    return {
      pollId: value.pollId,
      claimToken: value.claimToken,
      generation: value.generation,
    };
  }
  const conversation = {
    conversationId: `recovery-thread-${f.enrollmentId}`,
    senderAccountId: "501",
    profileUrl: `https://www.linkedin.com/in/recovery-${f.personId}/`,
    lastMessageAt: new Date(Date.now() - 86_400_000).toISOString(),
    reportedTotalMessages: 2,
  };
  await client.query("set local role provena_worker");
  const discovery = await claim("discovery");
  const bound = await client.query<{ result: { outcome: string } }>(
    "select private.settle_linkedin_inbox_discovery($1,$2,$3,$4::jsonb) as result",
    [
      discovery.pollId,
      discovery.claimToken,
      discovery.generation,
      JSON.stringify({
        outcome: "observed",
        conversations: [conversation],
        nextCursor: null,
        reportedTotalCount: 1,
        timeBounds: "advisory",
        absenceProof: false,
      }),
    ],
  );
  requireProof(bound.rows[0]?.result.outcome === "persisted");
  await client.query("reset role");
  // Historical receipt time has no runtime writer. Like the 320 pgTAP
  // retention fixture, this seeds one coherent expired receipt; the real
  // worker redacts it, then the real fenced settlement replays its stable ID.
  const expired = await client.query<{ fact: unknown }>(
    `with fact as (
    select jsonb_build_object('messageId','synthetic-expired','occurredAt',private.linkedin_inbox_fact_timestamp(now()-interval '31 days 10 minutes'),
      'direction','unknown','senderMarker','CANDIDATE','body','Synthetic expired fact','subject',null,'postLink',null,'isInMail',false,'kind','text','providerType',null) as value
  ) insert into app.linkedin_message_observations(poll_id,provider_connection_id,provider_account_id,provider_message_id,external_thread_id,identity_sha256,payload_sha256,direction,kind,occurred_at,payload_json,first_received_at,retention_expires_at)
    select $1,$2,'501','synthetic-expired',$3,
      encode(sha256(convert_to(jsonb_build_array('501'::text,'synthetic-expired'::text)::text,'UTF8')),'hex'),
      encode(sha256(convert_to(fact.value::text,'UTF8')),'hex'),'unknown','text',now()-interval '31 days 10 minutes',fact.value,now()-interval '31 days',now()-interval '1 day' from fact
    returning payload_json as fact`,
    [discovery.pollId, f.providerId, conversation.conversationId],
  );
  requireProof(expired.rows.length === 1);
  await client.query("set local role provena_worker");
  const redacted = await client.query<{ affected: number }>(
    "select private.redact_linkedin_inbox_observations(1) as affected",
  );
  requireProof(redacted.rows[0]?.affected === 1);
  const thread = await claim("thread");
  requireProof(thread.pollId === discovery.pollId);
  const fresh = {
    messageId: "synthetic-retained",
    occurredAt: conversation.lastMessageAt,
    direction: "unknown",
    senderMarker: "CANDIDATE",
    body: "Synthetic retained fact",
    subject: null,
    postLink: null,
    isInMail: false,
    kind: "text",
    providerType: null,
  };
  const payload = {
    conversation,
    messages: [expired.rows[0]?.fact, fresh],
    sourceMessageCount: 2,
    excludedBeforeBoundaryCount: 0,
    boundaryAmbiguousCount: 0,
    historyCoverage: "reported_count_matches",
  };
  const settled = await client.query<{
    result: {
      outcome: string;
      observationsCreated: number;
      messagesCreated: number;
    };
  }>(
    "select private.settle_linkedin_inbox_thread($1,$2,$3,$4::jsonb) as result",
    [
      thread.pollId,
      thread.claimToken,
      thread.generation,
      JSON.stringify(payload),
    ],
  );
  requireProof(
    settled.rows[0]?.result.outcome === "held" &&
      settled.rows[0]?.result.observationsCreated === 1 &&
      settled.rows[0]?.result.messagesCreated === 0,
  );
  const replay = await client.query<{
    result: {
      outcome: string;
      observationsCreated: number;
      messagesCreated: number;
    };
  }>(
    "select private.settle_linkedin_inbox_thread($1,$2,$3,$4::jsonb) as result",
    [
      thread.pollId,
      thread.claimToken,
      thread.generation,
      JSON.stringify(payload),
    ],
  );
  requireProof(
    replay.rows[0]?.result.outcome === "stale" &&
      replay.rows[0]?.result.observationsCreated === 0 &&
      replay.rows[0]?.result.messagesCreated === 0,
  );
  await client.query("reset role");
  return thread.pollId;
}
async function requireImmutable(
  client: Client,
  sql: string,
  id: string,
  code = "P0001",
) {
  await client.query("savepoint linkedin_recovery_guard");
  let rejected = false;
  try {
    await client.query(sql, [id]);
  } catch (error) {
    rejected =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === code;
  }
  await client.query("rollback to savepoint linkedin_recovery_guard");
  await client.query("release savepoint linkedin_recovery_guard");
  requireProof(rejected);
}
export async function verifyLinkedInRecoveryFixture(
  client: Client,
  expected: LinkedInRecoveryExpectation,
): Promise<void> {
  const f = expected.fixture;
  requireProof((await fingerprint(client, f)) === expected.fingerprint);
  await client.query("begin");
  try {
    await requireImmutable(
      client,
      "update app.linkedin_sequence_versions set connection_note='Changed' where id=$1",
      f.versionId,
    );
    await requireImmutable(
      client,
      "update app.linkedin_sequence_sender_contexts set first_name='Changed' where id=$1",
      f.contextId,
    );
    await requireImmutable(
      client,
      "update app.sequence_enrollments set linkedin_rendering_json='{}' where id=$1",
      f.enrollmentId,
      "23514",
    );
    await requireImmutable(
      client,
      "update app.linkedin_inbox_polls set history_start_at=history_start_at-interval '1 second' where id=$1",
      expected.pollId,
      "55000",
    );
    await requireImmutable(
      client,
      'update app.linkedin_message_observations set payload_json=\'{"body":"forbidden replay"}\',redacted_at=null where poll_id=$1 and redacted_at is not null',
      expected.pollId,
      "55000",
    );
    await requireImmutable(
      client,
      "update app.linkedin_message_observations set direction='outbound' where poll_id=$1",
      expected.pollId,
      "55000",
    );
    await requireImmutable(
      client,
      "update app.linkedin_stage_participations set profile_url='https://www.linkedin.com/in/changed/' where id=$1",
      expected.participationId,
      "55000",
    );
    await requireImmutable(
      client,
      "update app.linkedin_stage_participations set member_id='Changed' where id=$1",
      expected.participationId,
      "55000",
    );
    await requireImmutable(
      client,
      "update app.linkedin_delivery_effect_subjects set unknown_at=null,unknown_reason=null where id=$1",
      expected.importSubjectId,
      "55000",
    );
    await requireImmutable(
      client,
      "delete from app.linkedin_delivery_effect_members where subject_id=$1",
      expected.startSubjectId,
      "55000",
    );
    await requireImmutable(
      client,
      "delete from app.linkedin_control_intents where role_id=$1",
      f.roleId,
      "55000",
    );
    await requireImmutable(
      client,
      "update app.linkedin_control_executions set possible_dispatch_at=null,revision=revision+1 where id=$1",
      expected.executionId,
      "55000",
    );
    await requireImmutable(
      client,
      "update app.linkedin_control_observations set reason_code='replayed' where execution_id=$1",
      expected.executionId,
      "55000",
    );
    await requireImmutable(
      client,
      "delete from app.linkedin_control_execution_intents where execution_id=$1",
      expected.executionId,
      "55000",
    );
    await requireImmutable(
      client,
      "delete from app.linkedin_role_resumes where role_id=$1",
      f.roleId,
      "55000",
    );
    await client.query("set local role provena_worker");
    const release = await client.query<{ result: { outcome: string } }>(
      "select private.release_linkedin_pre_contact_reservation($1) as result",
      [f.enrollmentId],
    );
    await client.query("reset role");
    requireProof(release.rows[0]?.result.outcome === "held");
    await client.query("set local role provena_worker");
    const stale = await client.query<{
      result: {
        outcome: string;
        observationsCreated: number;
        messagesCreated: number;
      };
    }>(
      "select private.settle_linkedin_inbox_thread($1,$2,0,'{}'::jsonb) as result",
      [expected.pollId, randomUUID()],
    );
    requireProof(
      stale.rows[0]?.result.outcome === "stale" &&
        stale.rows[0]?.result.observationsCreated === 0 &&
        stale.rows[0]?.result.messagesCreated === 0,
    );
    const inventory = await client.query<{
      result: {
        outcome: string;
        targets: readonly {
          participationId: string;
          campaignLeadId: string;
          memberId: string;
          state: string;
          subjects: readonly { subjectId: string; unknownAt: string | null }[];
        }[];
      };
    }>(
      "select private.load_linkedin_delivery_control_targets($1,$2) as result",
      [f.roleId, f.enrollmentId],
    );
    const target = inventory.rows[0]?.result.targets?.[0];
    requireProof(
      inventory.rows[0]?.result.outcome === "loaded" &&
        inventory.rows[0].result.targets.length === 1 &&
        target?.participationId === expected.participationId &&
        target.campaignLeadId === "600" &&
        target.memberId === "ACoRecoverySynthetic" &&
        target.state === "membership_observed" &&
        target.subjects.length === 2 &&
        target.subjects.every((subject) => subject.unknownAt !== null),
    );
    const controls = await client.query<{
      result: {
        outcome: string;
        intents: readonly {
          companyId: string;
          roleId: string;
          kind: string;
          cause: string;
          target: {
            type: string;
            stageId: string;
            providerCampaignId: string;
            providerAccountId: string;
          };
        }[];
      };
    }>("select private.load_linkedin_control_intents($1,$2,$3) as result", [
      f.companyId,
      f.roleId,
      f.enrollmentId,
    ]);
    const control = controls.rows[0]?.result.intents?.[0];
    requireProof(
      controls.rows[0]?.result.outcome === "loaded" &&
        controls.rows[0].result.intents.length === 1 &&
        control?.companyId === f.companyId &&
        control.roleId === f.roleId &&
        control.kind === "pause" &&
        control.cause === "manual_pause" &&
        control.target.type === "stage" &&
        control.target.stageId === f.stageId &&
        control.target.providerCampaignId === "200" &&
        control.target.providerAccountId === "501",
    );
    const replay = await client.query<{
      result: { outcome: string; revision: number };
    }>(
      "select private.record_linkedin_delivery_effect_evidence($1,0,jsonb_build_object('kind','unknown','observedAt',clock_timestamp(),'reasonCode','mutation_unresolved')) as result",
      [expected.importSubjectId],
    );
    requireProof(
      replay.rows[0]?.result.outcome === "replayed" &&
        replay.rows[0].result.revision === 2,
    );
    await client.query("reset role");
    requireProof((await fingerprint(client, f)) === expected.fingerprint);
  } finally {
    await client.query("rollback");
  }
}
/** Caller uses the existing owner-only replica cleanup after the drill. */
export async function cleanLinkedInRecoveryFixture(
  client: Client,
  f: LinkedInRecoveryFixture,
): Promise<void> {
  await client.query(
    "delete from app.linkedin_delivery_effect_members where subject_id in(select id from app.linkedin_delivery_effect_subjects where stage_id=$1)",
    [f.stageId],
  );
  await client.query(
    "delete from app.linkedin_message_observations where poll_id in(select id from app.linkedin_inbox_polls where enrollment_id=$1)",
    [f.enrollmentId],
  );
  await client.query(
    "delete from app.outreach_contact_identity_keys where contact_history_id in(select id from app.outreach_contact_history where role_id=$1)",
    [f.roleId],
  );
  for (const table of [
    "linkedin_control_observations",
    "linkedin_control_execution_intents",
  ])
    await client.query(
      `delete from app.${table} where execution_id in(select id from app.linkedin_control_executions where role_id=$1)`,
      [f.roleId],
    );
  await client.query("delete from app.idempotency_records where scope=$1", [
    resumeScope(f),
  ]);
  for (const [table, column, id] of scopes(f).toReversed()) {
    if (
      table === "outreach_contact_identity_keys" ||
      table === "contact_safety_subjects" ||
      table === "linkedin_message_observations" ||
      table === "linkedin_delivery_effect_members" ||
      table === "linkedin_control_observations" ||
      table === "linkedin_control_execution_intents"
    )
      continue;
    await client.query(`delete from app.${table} where ${column}=$1::uuid`, [
      id,
    ]);
  }
  await client.query(
    "delete from app.contact_safety_subjects where company_id=$1 and (subject_key=$2 or subject_key=$3)",
    [f.companyId, f.personId, `linkedin.com/in/recovery-${f.personId}`],
  );
  await client.query("delete from app.campaign_memberships where id=$1", [
    f.membershipId,
  ]);
  await client.query(
    "delete from app.campaign_publication_batches where id=$1",
    [f.batchId],
  );
  await client.query(
    "delete from app.candidate_state_events where candidacy_id=$1",
    [f.candidacyId],
  );
  await client.query("delete from app.candidacies where id=$1", [
    f.candidacyId,
  ]);
  await client.query("delete from app.person_identifiers where person_id=$1", [
    f.personId,
  ]);
  await client.query("delete from app.people where id=$1", [f.personId]);
  await client.query(
    "delete from app.campaign_steps where campaign_version_id=$1",
    [f.emailVersionId],
  );
  await client.query("delete from app.campaign_versions where id=$1", [
    f.emailVersionId,
  ]);
  await client.query("delete from app.campaigns where id=$1", [f.campaignId]);
  await client.query("delete from app.roles where id=$1", [f.roleId]);
  await client.query("delete from app.provider_connections where id=$1", [
    f.providerId,
  ]);
}
