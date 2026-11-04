begin;
select plan(16);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.t267(n integer) returns uuid language sql immutable as $fn$
  select ('26700000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.t267(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name)
  values (pg_temp.t267(11), pg_temp.t267(1), 'pro514-recovery@example.test', 'Recovery synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.t267(20), 'PRO-514 Company A', 'pro514-company-a', 'UTC', pg_temp.t267(11)),
  (pg_temp.t267(21), 'PRO-514 Company B', 'pro514-company-b', 'UTC', pg_temp.t267(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
  values
    (pg_temp.t267(30), 'instantly', 'global', 'global', 'Synthetic sending',
      'connected', now(), '{}', '{}', null, pg_temp.t267(11)),
    (pg_temp.t267(31), 'instantly', 'company', pg_temp.t267(21)::text,
      'Synthetic foreign sending', 'connected', now(), '{}', '{}',
      pg_temp.t267(21), pg_temp.t267(11));

create temporary table t267_slot(
  slot integer primary key, role_id uuid, campaign_id uuid, version_id uuid,
  batch_id uuid, membership_id uuid, candidacy_id uuid, person_id uuid,
  enrollment_id uuid, inbox_id uuid, provider_campaign_id uuid,
  lead_email text, mailbox_address text) on commit drop;
grant select on t267_slot to provena_web, provena_worker;

-- One published candidate per slot, carried through the checked candidacy doors
-- so no membership exists without a real published candidate, then released
-- into an enrollment with the Company and mailbox M10 requires.
create function pg_temp.t267_slot(
  p_slot integer, p_company uuid, p_person uuid, p_email text, p_local text,
  p_claim_address boolean default true)
returns void language plpgsql as $fn$
declare
  rid uuid := pg_temp.t267(p_slot * 1000 + 1);
  cid uuid := pg_temp.t267(p_slot * 1000 + 2);
  vid uuid := pg_temp.t267(p_slot * 1000 + 3);
  bid uuid := pg_temp.t267(p_slot * 1000 + 4);
  mid uuid := pg_temp.t267(p_slot * 1000 + 5);
  did uuid := pg_temp.t267(p_slot * 1000 + 6);
  iid uuid := pg_temp.t267(p_slot * 1000 + 7);
  pcid uuid := pg_temp.t267(p_slot * 1000 + 8);
  eid uuid := pg_temp.t267(p_slot * 1000 + 9);
  ctid uuid := pg_temp.t267(p_slot * 1000 + 10);
  pmid uuid := pg_temp.t267(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Completion fixture ' || p_slot, 'active', 'UTC', pg_temp.t267(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.t267(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.t267(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  insert into app.people(id, full_name) values (p_person, 'Completion person ' || p_slot)
    on conflict (id) do nothing;
  insert into app.contact_methods(
    id, person_id, classification, value, normalized_value, verification_status,
    verified_at, first_seen_at, last_seen_at)
    values (ctid, p_person, 'personal', p_email, private.normalize_email(p_email),
      'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, p_person, 'system', null, null, null, null,
    'observation_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.t267(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);

  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.t267(11), 'completion-fixture-' || p_slot,
      now() - interval '2 hours',
      private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, p_person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.t267(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, p_company, rid, 'completion-' || p_slot || '.example', pg_temp.t267(11), pg_temp.t267(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, p_local, p_local || '@completion-' || p_slot || '.example',
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.t267(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.t267(30), 'campaign', 'provider_campaign', pcid,
      'provider-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.t267(30), pmid);

  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, p_person, 'email', ctid, 'active',
      pg_temp.t267(30), p_company, iid, now() - interval '90 minutes',
      'completion-enrollment-' || p_slot);
  if p_claim_address then
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(p_email), p_person, pcid, eid,
        now() - interval '90 minutes');
  end if;

  insert into t267_slot values (
    p_slot, rid, cid, vid, bid, mid, candidacy, p_person, eid, iid, pcid,
    private.normalize_email(p_email), p_local || '@completion-' || p_slot || '.example');
end
$fn$;



-- Recovery discovery decides completeness inline. Each slot is staged so the
-- inline decision must agree with private.sequence_completion_send_time:
-- 1 both steps sent, 2 one step sent, 3 a pending observation for the second
-- step, 4 the second step carried only by a slot fulfillment, 5 both steps sent
-- but an independent hold applies.
select pg_temp.t267_slot(1, pg_temp.t267(20), pg_temp.t267(9001), 'recovery.one@example.test', 'sender');
select pg_temp.t267_slot(2, pg_temp.t267(20), pg_temp.t267(9002), 'recovery.two@example.test', 'sender');
select pg_temp.t267_slot(3, pg_temp.t267(20), pg_temp.t267(9003), 'recovery.three@example.test', 'sender');
select pg_temp.t267_slot(4, pg_temp.t267(20), pg_temp.t267(9004), 'recovery.four@example.test', 'sender');
select pg_temp.t267_slot(5, pg_temp.t267(20), pg_temp.t267(9005), 'recovery.five@example.test', 'sender');
insert into app.sequence_step_executions(
  id,sequence_enrollment_id,campaign_version_id,provider_connection_id,
  channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
select pg_temp.t267(20000 + slot.slot * 10 + step.position),slot.enrollment_id,
  slot.version_id,pg_temp.t267(30),'email',slot.candidacy_id,step.id,
  'scheduled',now()-interval '2 days'+step.position*interval '1 hour',1
from t267_slot slot join app.campaign_steps step on step.campaign_version_id=slot.version_id;
set constraints all immediate;
set constraints all deferred;

create function pg_temp.confirm_step(p_slot integer,p_position integer,p_attribute_first boolean default false)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare slot_row record; observation_id uuid; sent_row record; execution_id uuid;
  occurred_value timestamptz:=now()-interval '2 days'+p_position*interval '1 hour';
  external_id text:='completion-send-'||p_slot||'-'||p_position;
begin
  select * into slot_row from pg_temp.t267_slot where slot=p_slot;
  execution_id:=pg_temp.t267(20000+p_slot*10+p_position);
  select recorded.observation_id into observation_id
  from private.record_sending_observation(
    pg_temp.t267(30),'send','reconcile',null,'email',external_id,
    occurred_value,occurred_value,pg_temp.sha(external_id),
    slot_row.enrollment_id,null,pg_temp.t267(900)) recorded;
  if p_attribute_first then
    perform * from private.settle_sending_observation_attribution(
      observation_id,execution_id,slot_row.version_id,null,null,null,null,now());
  end if;
  select * into sent_row from private.record_send_confirmed(
    slot_row.enrollment_id,observation_id,external_id,'Synthetic sent copy',
    'Synthetic subject',occurred_value,null,pg_temp.t267(900));
  if not p_attribute_first then
    perform * from private.settle_sending_observation_attribution(
      observation_id,execution_id,slot_row.version_id,sent_row.message_id,
      external_id,'Synthetic sent copy','Synthetic subject',now());
  end if;
  return observation_id;
end $fn$;


create function pg_temp.pending_step(p_slot integer,p_position integer)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare slot_row record; observation_id uuid;
  occurred_value timestamptz:=now()-interval '2 days'+p_position*interval '1 hour';
  external_id text:='recovery-send-'||p_slot||'-'||p_position;
begin
  select * into slot_row from pg_temp.t267_slot where slot=p_slot;
  select recorded.observation_id into observation_id
  from private.record_sending_observation(
    pg_temp.t267(30),'send','reconcile',null,'email',external_id,
    occurred_value,occurred_value,pg_temp.sha(external_id),
    slot_row.enrollment_id,null,pg_temp.t267(900)) recorded;
  return observation_id;
end $fn$;

select pg_temp.confirm_step(1,1);
select pg_temp.confirm_step(1,2);
select pg_temp.confirm_step(2,1);
select pg_temp.confirm_step(3,1);
select pg_temp.pending_step(3,2);
select pg_temp.confirm_step(4,1);
select pg_temp.confirm_step(5,1);
select pg_temp.confirm_step(5,2);
insert into app.sequence_slot_fulfillments(observation_id,sequence_enrollment_id,
  provider_position,candidate_execution_ids,occurred_at)
select pg_temp.pending_step(4,2),slot.enrollment_id,2,array[pg_temp.t267(20000+4*10+2)],
  now()-interval '2 days'+interval '2 hours'
from t267_slot slot where slot.slot=4;

-- Model rows whose completion was missed: send facts are present, the
-- dispositions are stale.
update app.sequence_enrollments set status='active',completed_at=null
where id in (select enrollment_id from t267_slot);
update app.campaign_memberships set status='enrolled'
where id in (select membership_id from t267_slot);
insert into app.enrollment_holds(sequence_enrollment_id,company_id,
  campaign_membership_id,cause,applied_by_actor_kind)
values(pg_temp.t267(5009),pg_temp.t267(20),pg_temp.t267(5005),'mailbox_unusable','system');

create temporary table t267_expected as
select slot.slot,private.sequence_completion_send_time(slot.enrollment_id) is not null as send_facts_complete
from t267_slot slot;
grant select on t267_expected to provena_worker;
select is((select pg_catalog.array_agg(slot order by slot) from t267_expected where send_facts_complete),
  array[1,4,5],'send facts complete slots 1, 4 (fulfillment) and 5 only');

set local role provena_worker;
select is(private.reconcile_sequence_completions(100),2,
  'recovery completes exactly the unheld slots whose send facts are complete');
select is(private.reconcile_sequence_completions(100),0,
  'a completed slot leaves recovery discovery');
reset role; set local role provena_migrator;
select is((select pg_catalog.array_agg(slot.slot order by slot.slot)
  from t267_slot slot join app.sequence_enrollments enrollment on enrollment.id=slot.enrollment_id
  where enrollment.status='completed_no_response'),array[1,4],
  'only the fully sent slot and the fulfilled slot completed');
select is((select status::text from app.sequence_enrollments where id=pg_temp.t267(2009)),'active',
  'one confirmed step does not complete a two-step sequence');
select is((select status::text from app.sequence_enrollments where id=pg_temp.t267(3009)),'active',
  'a pending observation is not a send fact');
select is((select status::text from app.sequence_enrollments where id=pg_temp.t267(5009)),'active',
  'an independent hold keeps complete send facts from completing the enrollment');
select is((select completed_at from app.sequence_enrollments where id=pg_temp.t267(4009)),
  now()-interval '2 days'+interval '2 hours','a fulfilled slot completes at its recorded time');
select is((select pg_catalog.count(*)::integer from app.campaign_memberships
  where id in (pg_temp.t267(1005),pg_temp.t267(4005)) and status='completed'),2,
  'recovery settles membership completion with the enrollment');

-- Planner settings and grants of the reconciliation functions.
select ok((select function_row.proconfig @> array['join_collapse_limit=1']::text[]
  and function_row.proconfig @> array['search_path=""']::text[]
  from pg_catalog.pg_proc function_row
  where function_row.oid='private.sending_outbound_execution_candidates(uuid)'::pg_catalog.regprocedure),
  'candidate discovery plans its joins in the written order');
select ok((select function_row.proconfig @> array['join_collapse_limit=1']::text[]
  and function_row.proconfig @> array['search_path=""']::text[]
  from pg_catalog.pg_proc function_row
  where function_row.oid='private.acknowledge_sending_outbound_evidence_before_replanning(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)'::pg_catalog.regprocedure),
  'the acknowledgement proof plans its joins in the written order');
select ok(pg_catalog.has_function_privilege('provena_worker','private.reconcile_sequence_completions(integer)','execute')
  and pg_catalog.has_function_privilege('provena_worker','private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)','execute'),
  'the worker keeps its two doors');
select ok(not pg_catalog.has_function_privilege('provena_web','private.reconcile_sequence_completions(integer)','execute')
  and not pg_catalog.has_function_privilege('provena_web','private.acknowledge_sending_outbound_evidence(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)','execute'),
  'the web runtime cannot call either door');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.fulfill_sequence_slot_from_outbound_evidence(uuid,text,uuid)','execute')
  and not pg_catalog.has_function_privilege('provena_worker','private.sending_outbound_execution_candidates(uuid)','execute')
  and not pg_catalog.has_function_privilege('provena_worker','private.acknowledge_sending_outbound_evidence_before_replanning(uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)','execute'),
  'the helpers behind the doors stay unreachable by the worker');
select is((select pg_catalog.pg_get_indexdef(index_row.indexrelid)
  from pg_catalog.pg_index index_row
  where index_row.indexrelid='app.sending_outbound_evidence_connection_observations_idx'::pg_catalog.regclass),
  'CREATE INDEX sending_outbound_evidence_connection_observations_idx ON app.sending_outbound_evidence_acknowledgements USING btree (provider_connection_id, observation_ids)',
  'retained outbound evidence is indexed by connection and exact observation ids');
select ok(exists(select 1 from app.schema_revisions revision
  where revision.revision='20261104020500' and revision.minimum_runtime_revision='20261101021046'
    and revision.release_sha is null),
  'the revision keeps the previous runtime floor because every signature is unchanged');
select * from finish();
rollback;
