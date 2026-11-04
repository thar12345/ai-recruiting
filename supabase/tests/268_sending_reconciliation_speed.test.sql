begin;
select plan(24);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.t268(n integer) returns uuid language sql immutable as $fn$
  select ('26800000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.t268(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name)
  values (pg_temp.t268(11), pg_temp.t268(1), 'pro514-recovery@example.test', 'Recovery synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.t268(20), 'PRO-514 Company A', 'pro514-company-a', 'UTC', pg_temp.t268(11)),
  (pg_temp.t268(21), 'PRO-514 Company B', 'pro514-company-b', 'UTC', pg_temp.t268(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
  values
    (pg_temp.t268(30), 'instantly', 'global', 'global', 'Synthetic sending',
      'connected', now(), '{}', '{}', null, pg_temp.t268(11)),
    (pg_temp.t268(31), 'instantly', 'company', pg_temp.t268(21)::text,
      'Synthetic foreign sending', 'connected', now(), '{}', '{}',
      pg_temp.t268(21), pg_temp.t268(11));

create temporary table t268_slot(
  slot integer primary key, role_id uuid, campaign_id uuid, version_id uuid,
  batch_id uuid, membership_id uuid, candidacy_id uuid, person_id uuid,
  enrollment_id uuid, inbox_id uuid, provider_campaign_id uuid,
  lead_email text, mailbox_address text) on commit drop;
grant select on t268_slot to provena_web, provena_worker;

-- One published candidate per slot, carried through the checked candidacy doors
-- so no membership exists without a real published candidate, then released
-- into an enrollment with the Company and mailbox M10 requires.
create function pg_temp.t268_slot(
  p_slot integer, p_company uuid, p_person uuid, p_email text, p_local text,
  p_claim_address boolean default true)
returns void language plpgsql as $fn$
declare
  rid uuid := pg_temp.t268(p_slot * 1000 + 1);
  cid uuid := pg_temp.t268(p_slot * 1000 + 2);
  vid uuid := pg_temp.t268(p_slot * 1000 + 3);
  bid uuid := pg_temp.t268(p_slot * 1000 + 4);
  mid uuid := pg_temp.t268(p_slot * 1000 + 5);
  did uuid := pg_temp.t268(p_slot * 1000 + 6);
  iid uuid := pg_temp.t268(p_slot * 1000 + 7);
  pcid uuid := pg_temp.t268(p_slot * 1000 + 8);
  eid uuid := pg_temp.t268(p_slot * 1000 + 9);
  ctid uuid := pg_temp.t268(p_slot * 1000 + 10);
  pmid uuid := pg_temp.t268(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Completion fixture ' || p_slot, 'active', 'UTC', pg_temp.t268(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.t268(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.t268(11), 'cpl_edited', pg_catalog.repeat('c', 64));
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
    pg_temp.t268(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);

  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.t268(11), 'completion-fixture-' || p_slot,
      now() - interval '2 hours',
      private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, p_person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.t268(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, p_company, rid, 'completion-' || p_slot || '.example', pg_temp.t268(11), pg_temp.t268(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, p_local, p_local || '@completion-' || p_slot || '.example',
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.t268(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.t268(30), 'campaign', 'provider_campaign', pcid,
      'provider-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.t268(30), pmid);

  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, p_person, 'email', ctid, 'active',
      pg_temp.t268(30), p_company, iid, now() - interval '90 minutes',
      'completion-enrollment-' || p_slot);
  if p_claim_address then
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(p_email), p_person, pcid, eid,
        now() - interval '90 minutes');
  end if;

  insert into t268_slot values (
    p_slot, rid, cid, vid, bid, mid, candidacy, p_person, eid, iid, pcid,
    private.normalize_email(p_email), p_local || '@completion-' || p_slot || '.example');
end
$fn$;



-- Recovery discovery decides completeness inline. Each slot is staged so the
-- inline decision must agree with private.sequence_completion_send_time:
-- 1 both steps sent, 2 one step sent, 3 a pending observation for the second
-- step, 4 the second step carried only by a slot fulfillment, 5 both steps sent
-- but an independent hold applies.
select pg_temp.t268_slot(1, pg_temp.t268(20), pg_temp.t268(9001), 'recovery.one@example.test', 'sender');
select pg_temp.t268_slot(2, pg_temp.t268(20), pg_temp.t268(9002), 'recovery.two@example.test', 'sender');
select pg_temp.t268_slot(3, pg_temp.t268(20), pg_temp.t268(9003), 'recovery.three@example.test', 'sender');
select pg_temp.t268_slot(4, pg_temp.t268(20), pg_temp.t268(9004), 'recovery.four@example.test', 'sender');
select pg_temp.t268_slot(5, pg_temp.t268(20), pg_temp.t268(9005), 'recovery.five@example.test', 'sender');
insert into app.sequence_step_executions(
  id,sequence_enrollment_id,campaign_version_id,provider_connection_id,
  channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
select pg_temp.t268(20000 + slot.slot * 10 + step.position),slot.enrollment_id,
  slot.version_id,pg_temp.t268(30),'email',slot.candidacy_id,step.id,
  'scheduled',now()-interval '2 days'+step.position*interval '1 hour',1
from t268_slot slot join app.campaign_steps step on step.campaign_version_id=slot.version_id;
set constraints all immediate;
set constraints all deferred;

create function pg_temp.confirm_step(p_slot integer,p_position integer,p_attribute_first boolean default false)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare slot_row record; observation_id uuid; sent_row record; execution_id uuid;
  occurred_value timestamptz:=now()-interval '2 days'+p_position*interval '1 hour';
  external_id text:='completion-send-'||p_slot||'-'||p_position;
begin
  select * into slot_row from pg_temp.t268_slot where slot=p_slot;
  execution_id:=pg_temp.t268(20000+p_slot*10+p_position);
  select recorded.observation_id into observation_id
  from private.record_sending_observation(
    pg_temp.t268(30),'send','reconcile',null,'email',external_id,
    occurred_value,occurred_value,pg_temp.sha(external_id),
    slot_row.enrollment_id,null,pg_temp.t268(900)) recorded;
  if p_attribute_first then
    perform * from private.settle_sending_observation_attribution(
      observation_id,execution_id,slot_row.version_id,null,null,null,null,now());
  end if;
  select * into sent_row from private.record_send_confirmed(
    slot_row.enrollment_id,observation_id,external_id,'Synthetic sent copy',
    'Synthetic subject',occurred_value,null,pg_temp.t268(900));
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
  select * into slot_row from pg_temp.t268_slot where slot=p_slot;
  select recorded.observation_id into observation_id
  from private.record_sending_observation(
    pg_temp.t268(30),'send','reconcile',null,'email',external_id,
    occurred_value,occurred_value,pg_temp.sha(external_id),
    slot_row.enrollment_id,null,pg_temp.t268(900)) recorded;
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
select pg_temp.pending_step(4,2),slot.enrollment_id,2,array[pg_temp.t268(20000+4*10+2)],
  now()-interval '2 days'+interval '2 hours'
from t268_slot slot where slot.slot=4;

-- Model rows whose completion was missed: send facts are present, the
-- dispositions are stale.
update app.sequence_enrollments set status='active',completed_at=null
where id in (select enrollment_id from t268_slot);
update app.campaign_memberships set status='enrolled'
where id in (select membership_id from t268_slot);
insert into app.enrollment_holds(sequence_enrollment_id,company_id,
  campaign_membership_id,cause,applied_by_actor_kind)
values(pg_temp.t268(5009),pg_temp.t268(20),pg_temp.t268(5005),'mailbox_unusable','system');

create temporary table t268_expected as
select slot.slot,private.sequence_completion_send_time(slot.enrollment_id) is not null as send_facts_complete
from t268_slot slot;
grant select on t268_expected to provena_worker;
select is((select pg_catalog.array_agg(slot order by slot) from t268_expected where send_facts_complete),
  array[1,4,5],'send facts complete slots 1, 4 (fulfillment) and 5 only');

set local role provena_worker;
select is(private.reconcile_sequence_completions(100),2,
  'recovery completes exactly the unheld slots whose send facts are complete');
select is(private.reconcile_sequence_completions(100),0,
  'a completed slot leaves recovery discovery');
reset role; set local role provena_migrator;
select is((select pg_catalog.array_agg(slot.slot order by slot.slot)
  from t268_slot slot join app.sequence_enrollments enrollment on enrollment.id=slot.enrollment_id
  where enrollment.status='completed_no_response'),array[1,4],
  'only the fully sent slot and the fulfilled slot completed');
select is((select status::text from app.sequence_enrollments where id=pg_temp.t268(2009)),'active',
  'one confirmed step does not complete a two-step sequence');
select is((select status::text from app.sequence_enrollments where id=pg_temp.t268(3009)),'active',
  'a pending observation is not a send fact');
select is((select status::text from app.sequence_enrollments where id=pg_temp.t268(5009)),'active',
  'an independent hold keeps complete send facts from completing the enrollment');
select is((select completed_at from app.sequence_enrollments where id=pg_temp.t268(4009)),
  now()-interval '2 days'+interval '2 hours','a fulfilled slot completes at its recorded time');
select is((select pg_catalog.count(*)::integer from app.campaign_memberships
  where id in (pg_temp.t268(1005),pg_temp.t268(4005)) and status='completed'),2,
  'recovery settles membership completion with the enrollment');


-- Replanned enrollments: the open plan, not the enrolled version, decides which
-- positions must be sent, and a send reaches a position through the plan steps
-- (any plan, including a superseded one) when its execution belongs to another
-- copy version. The enrolled version (two steps) is never the source here.
-- 6 and 7 hold an open three-position plan, with three and two sends.
-- 8 and 9 hold a superseded plan that owns the sent executions and an open plan
-- on a later version, with sends at both positions and at one.
select pg_temp.t268_slot(6, pg_temp.t268(20), pg_temp.t268(9006), 'replan.one@example.test', 'sender');
select pg_temp.t268_slot(7, pg_temp.t268(20), pg_temp.t268(9007), 'replan.two@example.test', 'sender');
select pg_temp.t268_slot(8, pg_temp.t268(20), pg_temp.t268(9008), 'replan.three@example.test', 'sender');
select pg_temp.t268_slot(9, pg_temp.t268(20), pg_temp.t268(9009), 'replan.four@example.test', 'sender');

create function pg_temp.t268_copy(p_slot integer, p_k integer, p_steps integer, p_superseded boolean)
returns void language plpgsql as $fn$
declare
  slot_row record;
  version_id uuid := pg_temp.t268(p_slot * 1000 + 100 + p_k);
  transition_id uuid := pg_temp.t268(p_slot * 1000 + 400 + p_k);
  serialization_id uuid := pg_temp.t268(p_slot * 1000 + 410 + p_k);
  request_id uuid := pg_temp.t268(p_slot * 1000 + 420 + p_k);
  plan_id uuid := pg_temp.t268(p_slot * 1000 + 430 + p_k);
begin
  select * into slot_row from pg_temp.t268_slot where slot = p_slot;
  insert into app.campaign_versions(id, campaign_id, company_id, version_number, schema_version,
      created_by_member_id, origin, content_hash)
    values (version_id, slot_row.campaign_id, pg_temp.t268(20), 1 + p_k, 1, pg_temp.t268(11),
      'cpl_edited', pg_catalog.repeat((1 + p_k)::text, 64));
  insert into app.campaign_steps(id, campaign_version_id, position, day_offset, subject_template,
      body_template, template_variables_json)
    select pg_temp.t268(p_slot * 1000 + 200 + p_k * 10 + step.n), version_id, step.n, (step.n - 1) * 3,
      case when step.n = 1 then 'Replanned subject' end, '<p>Replanned step ' || step.n || '</p>', '[]'::jsonb
    from pg_catalog.generate_series(1, p_steps) as step(n);
  insert into app.provider_campaign_transitions(id, provider_campaign_id, campaign_id, role_id, company_id,
      kind, step, state, desired_generation, request_hash, inputs_json)
    values (transition_id, slot_row.provider_campaign_id, slot_row.campaign_id, slot_row.role_id,
      pg_temp.t268(20), 'resume', 'update', 'running', 100 + p_k, pg_catalog.repeat('8', 64), '{}'::jsonb);
  insert into app.provider_campaign_serializations(id, provider_campaign_id, campaign_id, transition_id,
      source_version_id, payload_hash, step_mapping_json, desired_generation, requested_at, acknowledged_at,
      prepared_request_hash, pinned_source_json)
    values (serialization_id, slot_row.provider_campaign_id, slot_row.campaign_id, transition_id, version_id,
      pg_catalog.repeat('7', 64), '[]'::jsonb, 100 + p_k, now(), now(), pg_catalog.repeat('6', 64), '{}'::jsonb);
  insert into app.provider_campaign_control_requests(id, provider_campaign_id, control_ordinal, subject_kind,
      subject_id, operation, request_hash, desired_generation, state, resolution, projection, external_id,
      reason, settled_at)
    values (request_id, slot_row.provider_campaign_id, p_k, 'provider_campaign_transition', transition_id,
      'update', pg_catalog.repeat('5', 64), 100 + p_k, 'settled', 'confirmed', 'current',
      'replan-' || p_slot || '-' || p_k, 'readback', now());
  insert into app.sequence_step_executions(id, sequence_enrollment_id, campaign_version_id,
      provider_connection_id, channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
    select pg_temp.t268(p_slot * 1000 + 300 + p_k * 10 + step.n), slot_row.enrollment_id, version_id,
      pg_temp.t268(30), 'email', slot_row.candidacy_id,
      pg_temp.t268(p_slot * 1000 + 200 + p_k * 10 + step.n), 'scheduled',
      now() - interval '2 days' + step.n * interval '1 hour', 1
    from pg_catalog.generate_series(1, p_steps) as step(n);
  insert into app.sequence_send_plans(id, sequence_enrollment_id, provider_campaign_id, campaign_version_id,
      serialization_id, control_request_id, policy_snapshot_json, anchor_policy_day, superseded_at)
    values (plan_id, slot_row.enrollment_id, slot_row.provider_campaign_id, version_id, serialization_id,
      request_id, '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}'::jsonb, current_date, case when p_superseded then now() end);
  insert into app.sequence_send_plan_steps(plan_id, provider_position, campaign_step_id,
      sequence_step_execution_id)
    select plan_id, step.n, pg_temp.t268(p_slot * 1000 + 200 + p_k * 10 + step.n),
      pg_temp.t268(p_slot * 1000 + 300 + p_k * 10 + step.n)
    from pg_catalog.generate_series(1, p_steps) as step(n);
end $fn$;

-- An applied, attributed send bound to one copy's execution.
create function pg_temp.t268_copy_send(p_slot integer, p_k integer, p_position integer)
returns void language plpgsql as $fn$
declare
  slot_row record;
  occurred_value timestamptz := pg_catalog.date_trunc('second', now() - interval '2 days')
    + p_position * interval '1 hour';
  resource_value text := 'replan-send-' || p_slot || '-' || p_k || '-' || p_position;
begin
  select * into slot_row from pg_temp.t268_slot where slot = p_slot;
  insert into app.sending_observations(id, provider_connection_id, provider, kind, source,
      provider_resource_type, provider_resource_id, occurred_at, evidence_sha256, association_state,
      sequence_enrollment_id, sequence_step_execution_id, campaign_version_id, application_state,
      applied_at, correlation_id)
    values (pg_temp.t268(p_slot * 1000 + 500 + p_k * 10 + p_position), pg_temp.t268(30), 'instantly', 'send',
      'reconcile', 'email', resource_value, occurred_value, pg_temp.sha(resource_value), 'attributed',
      slot_row.enrollment_id, pg_temp.t268(p_slot * 1000 + 300 + p_k * 10 + p_position),
      pg_temp.t268(p_slot * 1000 + 100 + p_k), 'applied', occurred_value, pg_temp.t268(900));
end $fn$;

select pg_temp.t268_copy(6, 1, 3, false);
select pg_temp.t268_copy_send(6, 1, 1);
select pg_temp.t268_copy_send(6, 1, 2);
select pg_temp.t268_copy_send(6, 1, 3);
select pg_temp.t268_copy(7, 1, 3, false);
select pg_temp.t268_copy_send(7, 1, 1);
select pg_temp.t268_copy_send(7, 1, 2);
select pg_temp.t268_copy(8, 1, 2, true);
select pg_temp.t268_copy(8, 2, 2, false);
select pg_temp.t268_copy_send(8, 1, 1);
select pg_temp.t268_copy_send(8, 1, 2);
select pg_temp.t268_copy(9, 1, 2, true);
select pg_temp.t268_copy(9, 2, 2, false);
select pg_temp.t268_copy_send(9, 1, 1);

create temporary table t268_plan_expected as
select slot.slot,private.sequence_completion_send_time(slot.enrollment_id) is not null as send_facts_complete
from t268_slot slot where slot.slot between 6 and 9;
select is((select pg_catalog.array_agg(slot order by slot) from t268_plan_expected where send_facts_complete),
  array[6,8],'send facts complete the open three-position plan and the plan owned by a superseded copy only');
set local role provena_worker;
select is(private.reconcile_sequence_completions(100),2,
  'recovery completes exactly the replanned enrollments whose send facts are complete');
reset role; set local role provena_migrator;
select is((select pg_catalog.array_agg(slot.slot order by slot.slot)
  from t268_slot slot join app.sequence_enrollments enrollment on enrollment.id=slot.enrollment_id
  where slot.slot between 6 and 9 and enrollment.status='completed_no_response'),array[6,8],
  'only the fully sent open plan and the superseded-plan sends completed');
select is((select status::text from app.sequence_enrollments where id=pg_temp.t268(7009)),'active',
  'two of three planned positions do not complete although the enrolled version has two steps');
select is((select status::text from app.sequence_enrollments where id=pg_temp.t268(9009)),'active',
  'a send at one position of a superseded plan does not complete the open plan');

-- The slot resolver reads candidate executions once and refuses above 50. Evidence
-- already consumed as attributed skips the lookup that bounds candidates itself,
-- so these cases reach the resolver's own bound: 50 equal candidates fulfill
-- the slot, a 51st is refused.
create function pg_temp.t268b(ns integer, n bigint) returns uuid language sql immutable as $fn$
  select ('26800000-0000-4000-' || pg_catalog.lpad(ns::text, 4, '0') || '-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.t268_boundary_group(g integer) returns void language plpgsql as $fn$
declare
  co uuid := pg_temp.t268(20);
  conn uuid := pg_temp.t268(30);
  member uuid := pg_temp.t268(11);
  role_id uuid := pg_temp.t268b(10, g);
  camp uuid := pg_temp.t268b(11, g);
  ver uuid := pg_temp.t268b(12, g);
  s1 uuid := pg_temp.t268b(13, g * 10 + 1);
  s2 uuid := pg_temp.t268b(13, g * 10 + 2);
  s3 uuid := pg_temp.t268b(13, g * 10 + 3);
  dom uuid := pg_temp.t268b(14, g);
  inbox uuid := pg_temp.t268b(15, g);
  pcid uuid := pg_temp.t268b(16, g);
  pmid uuid := pg_temp.t268b(17, g);
  trn uuid := pg_temp.t268b(18, g);
  ser uuid := pg_temp.t268b(19, g);
  batch uuid := pg_temp.t268b(20, g);
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (role_id, co, 'Boundary role ' || g, 'active', 'UTC', member);
  insert into app.sending_domains(id, company_id, role_id, domain_name, status, ordered_at,
      provider_connection_id, created_by_member_id)
    values (dom, co, role_id, ('g' || g || '.example.test')::extensions.citext, 'warming',
      now() - interval '30 days', conn, member);
  insert into app.sending_inboxes(id, sending_domain_id, company_id, local_part, email, first_name,
      last_name, title, warmup_status, warmup_enabled, provider_connection_id, created_at, warmup_started_at)
    values (inbox, dom, co, 'sender', ('sender@g' || g || '.example.test')::extensions.citext,
      'Synthetic', 'Sender', 'Recruiter', 'ready', true, conn, now() - interval '30 days', now() - interval '29 days');
  insert into app.campaigns(id, company_id, role_id, created_by_member_id) values (camp, co, role_id, member);
  insert into app.provider_object_mappings(id, provider_connection_id, object_type, internal_type,
      internal_id, external_id, metadata_json, first_seen_at)
    values (pmid, conn, 'campaign', 'provider_campaign', pcid, 'pc-' || g, '{}', now() - interval '10 days');
  insert into app.provider_campaigns(id, campaign_id, role_id, company_id, sending_inbox_id,
      provider_connection_id, provider_mapping_id, launch_state, desired_state, desired_generation, created_at)
    values (pcid, camp, role_id, co, inbox, conn, pmid, 'created', 'inactive', 1, now() - interval '10 days');
  insert into app.campaign_versions(id, campaign_id, company_id, version_number, schema_version,
      created_by_member_id, origin, content_hash)
    values (ver, camp, co, 1, 1, member, 'cpl_edited', pg_catalog.repeat('1', 64));
  insert into app.campaign_steps(id, campaign_version_id, position, day_offset, subject_template,
      body_template, template_variables_json) values
    (s1, ver, 1, 0, 'A role for {first_name}', '<p>Hello {first_name}</p>', '["{first_name}"]'),
    (s2, ver, 2, 3, null, '<p>Following up ' || g || '</p>', '[]'),
    (s3, ver, 3, 6, null, '<p>Last note ' || g || '</p>', '[]');
  update app.campaigns set current_version_id = ver where id = camp;
  insert into app.provider_campaign_transitions(id, provider_campaign_id, campaign_id, role_id, company_id,
      kind, step, state, desired_generation, request_hash, inputs_json, settled_at)
    values (trn, pcid, camp, role_id, co, 'launch', 'serialise', 'done', 1, pg_catalog.repeat('2', 64),
      pg_catalog.jsonb_build_object('campaignVersionId', ver), now() - interval '9 days');
  insert into app.provider_campaign_serializations(id, provider_campaign_id, campaign_id, transition_id,
      source_version_id, payload_hash, step_mapping_json, desired_generation, requested_at, acknowledged_at,
      prepared_request_hash, pinned_source_json)
    values (ser, pcid, camp, trn, ver, pg_catalog.repeat('3', 64),
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('body', '<p>Hello {{firstName}}</p>', 'position', 1, 'providerDelay', 3,
          'providerStep', '0_0_0', 'sourceStepId', s1, 'sourcePosition', 1, 'subject', 'A role for {{firstName}}'),
        pg_catalog.jsonb_build_object('body', '<p>Following up ' || g || '</p>', 'position', 2, 'providerDelay', 3,
          'providerStep', '0_1_0', 'sourceStepId', s2, 'sourcePosition', 2, 'subject', ''),
        pg_catalog.jsonb_build_object('body', '<p>Last note ' || g || '</p>', 'position', 3, 'providerDelay', 0,
          'providerStep', '0_2_0', 'sourceStepId', s3, 'sourcePosition', 3, 'subject', '')),
      1, now() - interval '9 days', now() - interval '9 days', pg_catalog.repeat('4', 64), '{}');
  insert into app.mailbox_send_ledger(company_id, sending_inbox_id, policy_day, policy_snapshot_json,
      send_time_zone, window_start_at, window_end_at, total_allowance, ramp_day, sent_count)
    values (co, inbox, (now() - interval '8 days')::date,
      '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
      'UTC', now() - interval '8 days', now() - interval '8 days' + interval '8 hours', 1000, 1, 0);
  insert into app.send_release_batches(id, company_id, role_id, campaign_id, campaign_version_id,
      provider_campaign_id, sending_inbox_id, ledger_day, run_id, slot_key, request_hash, serialization_id,
      desired_generation, sender_inputs_json, policy_snapshot_json, frozen_member_count, excluded_json,
      state, correlation_id, settled_at)
    select batch, co, role_id, camp, ver, pcid, inbox, ledger.policy_day, pg_temp.t268b(21, g), 'boundary',
      pg_catalog.repeat('5', 64), ser, 1, '{}', ledger.policy_snapshot_json, 1,
      '{"schemaVersion":1,"excluded":[]}', 'settled', pg_temp.t268b(22, g), now() - interval '8 days'
    from app.mailbox_send_ledger ledger where ledger.sending_inbox_id = inbox;
end
$fn$;

-- One enrollment released in its group's batch, with its three executions.
create function pg_temp.t268_boundary_slot(g integer, n bigint) returns void language plpgsql as $fn$
declare
  co uuid := pg_temp.t268(20);
  conn uuid := pg_temp.t268(30);
  member uuid := pg_temp.t268(11);
  role_id uuid := pg_temp.t268b(10, g);
  camp uuid := pg_temp.t268b(11, g);
  ver uuid := pg_temp.t268b(12, g);
  inbox uuid := pg_temp.t268b(15, g);
  pcid uuid := pg_temp.t268b(16, g);
  batch uuid := pg_temp.t268b(20, g);
  person uuid := pg_temp.t268b(30, n);
  contact uuid := pg_temp.t268b(31, n);
  pub uuid := pg_temp.t268b(32, n);
  mem uuid := pg_temp.t268b(33, n);
  enr uuid := pg_temp.t268b(34, n);
  conv uuid := pg_temp.t268b(35, n);
  email text := 'lead' || n || '@example.test';
  candidacy uuid;
begin
  insert into app.people(id, full_name) values (person, 'Ada Synthetic ' || n);
  insert into app.contact_methods(id, person_id, classification, value, normalized_value, verification_status,
      verified_at, first_seen_at, last_seen_at)
    values (contact, person, 'personal', email, email, 'verified', now() - interval '12 days',
      now() - interval '13 days', now() - interval '12 days');
  select created.candidacy_id into candidacy from private.open_candidacy(role_id, person, 'system', null, null,
    null, null, 't268_boundary', null, now() - interval '12 days', null, null) created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member', member, null, null, null,
    'review_action', null, null, null, now() - interval '12 days', null, null, null);
  insert into app.campaign_publication_batches(id, campaign_id, campaign_version_id, published_by_member_id,
      idempotency_key, confirmed_at, request_hash)
    values (pub, camp, ver, member, 't268-pub-' || n, now() - interval '11 days',
      private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
      role_id, person_id, status, published_at, selected_contact_method_id)
    values (mem, camp, ver, pub, candidacy, role_id, person, 'email_eligible', now() - interval '11 days', contact);
  insert into app.sequence_enrollments(id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
      channel, contact_method_id, status, provider_connection_id, company_id, sending_inbox_id, release_batch_id,
      released_at, enrolled_at, idempotency_key)
    values (enr, mem, ver, candidacy, person, 'email', contact, 'active', conn, co, inbox, batch,
      now() - interval '8 days', now() - interval '8 days', 't268-enrollment-' || n);
  insert into app.send_release_batch_members(release_batch_id, sending_inbox_id, sequence_enrollment_id,
      campaign_membership_id, candidacy_id, person_id, contact_method_id, normalized_email, frozen_first_name,
      outcome, evidence_kind, provider_lead_id, settled_at)
    values (batch, inbox, enr, mem, candidacy, person, contact, email, 'Ada', 'accepted', 'per_item_response',
      'lead-' || n, now() - interval '8 days');
  insert into app.sending_address_ownership(sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, provider_lead_id, claimed_at)
    values (inbox, co, email, person, pcid, enr, 'lead-' || n, now() - interval '8 days');
  insert into app.conversations(id, company_id, role_id, candidacy_id, campaign_id, channel, provider_connection_id,
      status)
    values (conv, co, role_id, candidacy, camp, 'email', conn, 'open');
  insert into app.enrollment_conversations(sequence_enrollment_id, conversation_id, company_id, role_id,
      candidacy_id, campaign_id)
    values (enr, conv, co, role_id, candidacy, camp);
end
$fn$;


select pg_temp.t268_boundary_group(1);
select pg_temp.t268_boundary_slot(1, 1);

create temporary table t268_boundary(observation_id uuid) on commit drop;
create function pg_temp.t268_boundary_attempts(p_from integer, p_to integer)
returns void language plpgsql as $fn$
declare enrollment_row app.sequence_enrollments;
begin
  select * into enrollment_row from app.sequence_enrollments where id = pg_temp.t268b(34, 1);
  insert into app.sequence_step_executions(id, sequence_enrollment_id, campaign_version_id,
      provider_connection_id, channel, candidacy_id, campaign_step_id, status, scheduled_for, attempt_number)
    select pg_temp.t268b(37, attempt.n), enrollment_row.id, enrollment_row.campaign_version_id,
      enrollment_row.provider_connection_id, 'email', enrollment_row.candidacy_id, pg_temp.t268b(13, 11),
      'scheduled', now() - interval '7 days' + attempt.n * interval '1 minute', attempt.n
    from pg_catalog.generate_series(p_from, p_to) as attempt(n);
end $fn$;
select pg_temp.t268_boundary_attempts(1, 50);

create function pg_temp.t268_boundary_send() returns uuid language plpgsql as $fn$
declare
  occurred_value timestamptz := pg_catalog.date_trunc('second', now() - interval '7 days');
  observation uuid;
  confirmed record;
begin
  select recorded.observation_id into observation from private.record_sending_observation(
    pg_temp.t268(30), 'send', 'reconcile', null, 'email', 'boundary-res', occurred_value, occurred_value,
    pg_temp.sha('boundary-res'), pg_temp.t268b(34, 1), null, pg_temp.t268b(22, 1), null, 'pc-1',
    'sender@g1.example.test', 'lead1@example.test', null) recorded;
  select * into confirmed from private.record_send_confirmed(pg_temp.t268b(34, 1), observation, null, null,
    null, occurred_value, null, pg_temp.t268b(22, 1));
  if confirmed.outcome <> 'recorded' then
    raise exception 'boundary send was not recorded: %', confirmed.outcome;
  end if;
  insert into app.sending_outbound_evidence_acknowledgements(
    provider_connection_id, provider_resource_id, external_message_id, provider_campaign_external_id,
    mailbox_address, recipient_address, provider_step, subject, body_text, body_unavailable, occurred_at,
    resource_created_at, disposition, observation_ids, reason_code, evidence_sha256, acknowledged_at,
    retention_expires_at)
    values (pg_temp.t268(30), 'boundary-res', 'boundary-rfc', 'pc-1', 'sender@g1.example.test',
      'lead1@example.test', '0_0_0', 'A role for Ada', '<p>Hello Ada</p>', false, occurred_value,
      occurred_value + interval '5 seconds', 'attributed', pg_catalog.jsonb_build_array(observation), null,
      private.sending_outbound_evidence_sha256('boundary-res', 'boundary-rfc', 'pc-1',
        'sender@g1.example.test', 'lead1@example.test', '0_0_0', 'A role for Ada', '<p>Hello Ada</p>',
        occurred_value, occurred_value + interval '5 seconds'),
      occurred_value + interval '10 seconds', occurred_value + interval '10 seconds' + interval '90 days');
  return observation;
end $fn$;
insert into t268_boundary select pg_temp.t268_boundary_send();

select is(private.fulfill_sequence_slot_from_outbound_evidence(pg_temp.t268(30), 'boundary-res',
    (select observation_id from t268_boundary)), 'recorded',
  'exactly 50 equal candidate executions still fulfill the slot');
select is((select pg_catalog.cardinality(fulfillment.candidate_execution_ids)
  from app.sequence_slot_fulfillments fulfillment
  where fulfillment.observation_id=(select observation_id from t268_boundary)),50,
  'the recorded fulfillment carries all 50 candidates');
select pg_temp.t268_boundary_attempts(51, 51);
select is(private.fulfill_sequence_slot_from_outbound_evidence(pg_temp.t268(30), 'boundary-res',
    (select observation_id from t268_boundary)), 'unresolved',
  'a 51st candidate execution refuses the slot');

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
  where revision.revision='20261104210500' and revision.minimum_runtime_revision='20261101021046'
    and revision.release_sha is null),
  'the revision keeps the previous runtime floor because every signature is unchanged');
select * from finish();
rollback;
