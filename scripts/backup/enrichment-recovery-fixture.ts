import { randomUUID } from "node:crypto";
import type { Client } from "pg";

/** Synthetic expectations for the existing local backup smoke runner only. */
export interface EnrichmentRecoveryFixture {
  readonly companyId: string;
  readonly roleId: string;
  readonly memberId: string;
  readonly campaignId: string;
  readonly versionId: string;
  readonly batchId: string;
  readonly requestId: string;
  readonly personId: string;
  readonly candidacyId: string;
  readonly membershipId: string;
  readonly providerId: string;
}
export interface EnrichmentRecoveryExpectation {
  readonly fixture: EnrichmentRecoveryFixture;
  readonly fingerprint: string;
}
export function enrichmentRecoveryFixture(
  companyId: string,
  roleId: string,
  memberId: string,
): EnrichmentRecoveryFixture {
  return {
    companyId,
    roleId,
    memberId,
    campaignId: randomUUID(),
    versionId: randomUUID(),
    batchId: randomUUID(),
    requestId: randomUUID(),
    personId: randomUUID(),
    candidacyId: randomUUID(),
    membershipId: randomUUID(),
    providerId: randomUUID(),
  };
}
function requireProof(proven: boolean): void {
  if (!proven) throw new Error("Synthetic enrichment recovery proof failed.");
}
async function fingerprint(
  client: Client,
  fixture: EnrichmentRecoveryFixture,
): Promise<string> {
  const result = await client.query<{ fingerprint: string; coherent: boolean }>(
    `
    select encode(extensions.digest(jsonb_build_object(
      'batch',to_jsonb(batch),'work',to_jsonb(work),'attempt',to_jsonb(attempt),
      'gate',to_jsonb(gate),'tokenGate',to_jsonb(token_gate),
      'effect',to_jsonb(effect),'member',to_jsonb(member),
      'request',to_jsonb(request)
    )::text,'sha256'),'hex') as fingerprint,
      work.state='waiting' and work.reason_code='provider_unavailable'
      and work.ambiguity_replacements_used=1 and work.generation=0
      and attempt.status='failed' and attempt.error_code='ambiguous'
      and attempt.provider_credits_used=1.25 and attempt.provider_cost_minor is null
      and attempt.currency is null and attempt.provider_dispatched
      and effect.status='processing' and effect.response_json->>'state'='ambiguous' and gate.permit_id is null
      and gate.cooldown_until>clock_timestamp() and gate.next_allowed_at>clock_timestamp()
      and token_gate.last_admission_id=attempt.id and token_gate.last_endpoint='contact'
      and token_gate.last_admitted_at is not null and token_gate.discovery_probe_token is null
      and member.status='pending_enrichment' as coherent
    from app.campaign_publication_batches as batch
    join app.enrichment_work_items as work on work.publication_batch_id=batch.id
    join app.enrichment_attempts as attempt on attempt.work_item_id=work.id
    join app.idempotency_records as effect on effect.scope='provider_effect:crust' and effect.idempotency_key=attempt.idempotency_key
    join app.campaign_memberships as member on member.id=work.campaign_membership_id
    join app.outbox_events as request on request.id=work.request_outbox_id
    cross join app.enrichment_call_gate as gate
    cross join app.crust_token_rate_gate as token_gate
    where batch.id=$1::uuid`,
    [fixture.batchId],
  );
  const row = result.rows[0];
  requireProof(
    result.rows.length === 1 &&
      row?.coherent === true &&
      /^[0-9a-f]{64}$/u.test(row.fingerprint),
  );
  if (row === undefined)
    throw new Error("Synthetic enrichment recovery row missing.");
  return row.fingerprint;
}

/** Caller owns the existing synthetic Role graph and local fixture transaction. */
export async function seedEnrichmentRecoveryFixture(
  client: Client,
  fixture: EnrichmentRecoveryFixture,
): Promise<EnrichmentRecoveryExpectation> {
  const existing = await client.query<{ empty: boolean }>(
    "select not exists(select 1 from app.enrichment_call_gate) and not exists(select 1 from app.crust_token_rate_gate) and not exists(select 1 from app.provider_connections where provider='crust' and scope_type='global' and scope_key='global') as empty",
  );
  requireProof(existing.rows[0]?.empty === true);
  await client.query(
    "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
    [fixture.campaignId, fixture.companyId, fixture.roleId, fixture.memberId],
  );
  await client.query(
    "insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values($1::uuid,$2::uuid,$3::uuid,1,1,$4::uuid,'cpl_edited',repeat('a',64))",
    [
      fixture.versionId,
      fixture.campaignId,
      fixture.companyId,
      fixture.memberId,
    ],
  );
  await client.query(
    "insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values($1::uuid,1,0,'Synthetic subject','<p>Synthetic opening.</p>','[]'),($1::uuid,2,3,null,'<p>Synthetic follow-up.</p>','[]')",
    [fixture.versionId],
  );
  await client.query(
    "update app.campaigns set current_version_id=$2::uuid where id=$1::uuid",
    [fixture.campaignId, fixture.versionId],
  );
  await client.query(
    "insert into app.people(id,full_name) values($1::uuid,'Synthetic enrichment Person')",
    [fixture.personId],
  );
  await client.query(
    "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) values($1::uuid,'linkedin_url',$2,$3,true,now(),now())",
    [
      fixture.personId,
      `https://www.linkedin.com/in/${fixture.personId}`,
      `linkedin.com/in/${fixture.personId}`,
    ],
  );
  const eventId = randomUUID();
  await client.query(
    "insert into app.candidacies(id,role_id,person_id,current_pipeline_state,current_state_event_id,surfaced_at) values($1::uuid,$2::uuid,$3::uuid,'surfaced',$4::uuid,now())",
    [fixture.candidacyId, fixture.roleId, fixture.personId, eventId],
  );
  await client.query(
    "insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,company_id,from_state,to_state,actor_kind,source_type,occurred_at) values($1::uuid,$2::uuid,1,$3::uuid,$4::uuid,null,'surfaced','system','enrichment_fixture',now())",
    [eventId, fixture.candidacyId, fixture.roleId, fixture.companyId],
  );
  await client.query(
    "select * from private.transition_candidate($1::uuid,'cpl_approved','member',$2::uuid,null,null,null,'review_action',null,null,null,now(),null,null,null)",
    [fixture.candidacyId, fixture.memberId],
  );
  await client.query(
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
  await client.query(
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
  await client.query(
    "select * from private.transition_candidate($1::uuid,'published','member',$2::uuid,null,null,null,'campaign_membership',$3::uuid,null,null,now(),null,null,null)",
    [fixture.candidacyId, fixture.memberId, fixture.membershipId],
  );
  const correlationId = randomUUID();
  await client.query(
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

  await client.query(
    `with observed as materialized(
       select clock_timestamp() as at
     ), proof as materialized(
       select jsonb_build_object(
         'schemaVersion',1,
         'observedAt',private.enrichment_timestamp(observed.at),
         'expiresAt',private.enrichment_timestamp(observed.at+interval '15 minutes'),
         'endpointGranted',true,
         'personalEmailGranted',true,
         'personalEmailStatusGranted',true,
         'creditsRemaining',null,
         'effectiveRateLimitRpm',null,
         'tokenLimitRpm',null
       ) as value from observed
     )
     insert into app.provider_connections(
       id,provider,scope_type,scope_key,display_name,status,connected_at,
       capabilities_json,config_json
     )
     select $1::uuid,'crust','global','global','Synthetic recovery Crust',
       'connected',clock_timestamp(),'{}',jsonb_build_object(
         'contactEnrichmentAdmissionV1',proof.value,
         'contactEnrichmentObservationV1',jsonb_build_object(
           'schemaVersion',1,
           'observedAt',proof.value->'observedAt',
           'status','connected',
           'errorCode',null,
           'admissionProof',proof.value,
           'observedAccess',jsonb_build_object(
             'personalEmailGranted',true,
             'personalEmailStatusGranted',true,
             'effectiveRateLimitRpm',null,
             'tokenLimitRpm',null
           ),
           'creditsRemaining',null,
           'retryAfterMs',null,
           'billingEvidence',null
         )
       )
     from proof`,
    [fixture.providerId],
  );
  await client.query("set local role provena_worker");
  const registered = await client.query<{ result: { outcome: string } }>(
    "select private.register_enrichment_work($1::uuid,$2::uuid,0) as result",
    [fixture.batchId, fixture.requestId],
  );
  requireProof(registered.rows[0]?.result.outcome === "registered");
  await client.query("reset role");
  const work = await client.query<{ id: string }>(
    "select id from app.enrichment_work_items where publication_batch_id=$1::uuid",
    [fixture.batchId],
  );
  requireProof(work.rows.length === 1);
  await client.query("set local role provena_worker");
  const claimed = await client.query<{
    result: {
      outcome: string;
      fence: { attemptId: string; claimToken: string };
    };
  }>(
    "select private.claim_enrichment_attempt($1::uuid,0,0,null,$2::uuid) as result",
    [work.rows[0]?.id, randomUUID()],
  );
  const claim = claimed.rows[0]?.result;
  if (claim?.outcome !== "admitted") {
    throw new Error(
      `Synthetic enrichment recovery claim was ${claim?.outcome ?? "missing"}: ${JSON.stringify(claim)}.`,
    );
  }
  if (claim === undefined)
    throw new Error("Synthetic enrichment claim missing.");
  const settled = await client.query<{ result: { outcome: string } }>(
    "select private.fail_enrichment_attempt($1::uuid,0,$2::uuid,$3::jsonb,$4::uuid) as result",
    [
      claim.fence.attemptId,
      claim.fence.claimToken,
      JSON.stringify({
        outcome: "ambiguous",
        errorCode: "provider_unavailable",
        dispatched: true,
        metadata: {
          creditsUsed: 1.25,
          requestId: null,
          retryAfterMs: 86_400_000,
          rateRemaining: null,
        },
      }),
      randomUUID(),
    ],
  );
  requireProof(settled.rows[0]?.result.outcome === "settled");
  await client.query("reset role");
  // Longer than the bounded restore run; never inferred from a provider or used
  // to admit a call. The receipt/evidence itself came from the protected commands.
  await client.query(
    "update app.enrichment_call_gate set next_allowed_at=clock_timestamp()+interval '1 day' where singleton",
  );
  return { fixture, fingerprint: await fingerprint(client, fixture) };
}
export async function verifyEnrichmentRecoveryFixture(
  client: Client,
  expected: EnrichmentRecoveryExpectation,
): Promise<void> {
  requireProof(
    (await fingerprint(client, expected.fixture)) === expected.fingerprint,
  );
  await client.query(
    "select private.release_enrichment_permit(null,null,null)",
  );
  requireProof(
    (await fingerprint(client, expected.fixture)) === expected.fingerprint,
  );
}
/** Called inside the smoke runner's existing owner-only replica cleanup. */
export async function cleanEnrichmentRecoveryFixture(
  client: Client,
  fixture: EnrichmentRecoveryFixture,
): Promise<void> {
  await client.query(
    "delete from app.enrichment_call_gate where singleton and (work_item_id is null or work_item_id in(select id from app.enrichment_work_items where publication_batch_id=$1::uuid))",
    [fixture.batchId],
  );
  await client.query(
    "delete from app.audit_events where resource_id in(select id from app.enrichment_attempts where campaign_membership_id=$1::uuid)",
    [fixture.membershipId],
  );
  await client.query(
    "delete from app.idempotency_records where scope='provider_effect:crust' and idempotency_key in(select idempotency_key from app.enrichment_attempts where campaign_membership_id=$1::uuid)",
    [fixture.membershipId],
  );
  await client.query(
    "delete from app.crust_token_rate_gate where singleton and last_admission_id in(select id from app.enrichment_attempts where campaign_membership_id=$1::uuid)",
    [fixture.membershipId],
  );
  await client.query(
    "delete from app.enrichment_attempts where campaign_membership_id=$1::uuid",
    [fixture.membershipId],
  );
  await client.query(
    "delete from app.enrichment_work_items where publication_batch_id=$1::uuid",
    [fixture.batchId],
  );
  await client.query("delete from app.outbox_events where id=$1::uuid", [
    fixture.requestId,
  ]);
  await client.query("delete from app.campaign_memberships where id=$1::uuid", [
    fixture.membershipId,
  ]);
  await client.query(
    "delete from app.campaign_publication_batches where id=$1::uuid",
    [fixture.batchId],
  );
  await client.query(
    "delete from app.candidate_state_events where candidacy_id=$1::uuid",
    [fixture.candidacyId],
  );
  await client.query("delete from app.candidacies where id=$1::uuid", [
    fixture.candidacyId,
  ]);
  await client.query(
    "delete from app.person_identifiers where person_id=$1::uuid",
    [fixture.personId],
  );
  await client.query("delete from app.people where id=$1::uuid", [
    fixture.personId,
  ]);
  await client.query(
    "delete from app.campaign_steps where campaign_version_id=$1::uuid",
    [fixture.versionId],
  );
  await client.query("delete from app.campaign_versions where id=$1::uuid", [
    fixture.versionId,
  ]);
  await client.query("delete from app.campaigns where id=$1::uuid", [
    fixture.campaignId,
  ]);
  await client.query("delete from app.provider_connections where id=$1::uuid", [
    fixture.providerId,
  ]);
  const residue = await client.query<{ empty: boolean }>(
    `
    select not exists(select 1 from app.enrichment_call_gate)
      and not exists(select 1 from app.crust_token_rate_gate)
      and not exists(select 1 from app.enrichment_work_items where publication_batch_id=$1::uuid)
      and not exists(select 1 from app.enrichment_attempts where campaign_membership_id=$2::uuid)
      and not exists(select 1 from app.campaign_memberships where id=$2::uuid)
      and not exists(select 1 from app.campaign_publication_batches where id=$1::uuid)
      and not exists(select 1 from app.outbox_events where id=$3::uuid)
      and not exists(select 1 from app.candidate_state_events where candidacy_id=$4::uuid)
      and not exists(select 1 from app.candidacies where id=$4::uuid)
      and not exists(select 1 from app.person_identifiers where person_id=$5::uuid)
      and not exists(select 1 from app.people where id=$5::uuid)
      and not exists(select 1 from app.campaign_steps where campaign_version_id=$6::uuid)
      and not exists(select 1 from app.campaign_versions where id=$6::uuid)
      and not exists(select 1 from app.campaigns where id=$7::uuid)
      and not exists(select 1 from app.provider_connections where id=$8::uuid) as empty
    `,
    [
      fixture.batchId,
      fixture.membershipId,
      fixture.requestId,
      fixture.candidacyId,
      fixture.personId,
      fixture.versionId,
      fixture.campaignId,
      fixture.providerId,
    ],
  );
  requireProof(residue.rows[0]?.empty === true);
}
