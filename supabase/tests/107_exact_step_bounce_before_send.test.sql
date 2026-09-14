begin;
select plan(18);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.ob(n integer) returns uuid language sql immutable as $fn$
  select ('10700000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.ob(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name)
  values (pg_temp.ob(11), pg_temp.ob(1), 'observations-cpl@example.test', 'Exact bounce synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.ob(20), 'Exact bounce Company A', 'exact-bounce-company-a', 'UTC', pg_temp.ob(11)),
  (pg_temp.ob(21), 'Exact bounce Company B', 'exact-bounce-company-b', 'UTC', pg_temp.ob(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
  values
    (pg_temp.ob(30), 'instantly', 'global', 'global', 'Synthetic sending',
      'connected', now(), '{}', '{}', null, pg_temp.ob(11)),
    (pg_temp.ob(31), 'instantly', 'company', pg_temp.ob(21)::text,
      'Synthetic foreign sending', 'connected', now(), '{}', '{}',
      pg_temp.ob(21), pg_temp.ob(11));

create temporary table ob_slot(
  slot integer primary key, role_id uuid, campaign_id uuid, version_id uuid,
  batch_id uuid, membership_id uuid, candidacy_id uuid, person_id uuid,
  enrollment_id uuid, inbox_id uuid, provider_campaign_id uuid,
  lead_email text, mailbox_address text) on commit drop;
grant select on ob_slot to provena_web, provena_worker;

-- One published candidate per slot, carried through the checked candidacy doors
-- so no membership exists without a real published candidate, then released
-- into an enrollment with the Company and mailbox M10 requires.
create function pg_temp.ob_slot(
  p_slot integer, p_company uuid, p_person uuid, p_email text, p_local text,
  p_claim_address boolean default true)
returns void language plpgsql as $fn$
declare
  rid uuid := pg_temp.ob(p_slot * 1000 + 1);
  cid uuid := pg_temp.ob(p_slot * 1000 + 2);
  vid uuid := pg_temp.ob(p_slot * 1000 + 3);
  bid uuid := pg_temp.ob(p_slot * 1000 + 4);
  mid uuid := pg_temp.ob(p_slot * 1000 + 5);
  did uuid := pg_temp.ob(p_slot * 1000 + 6);
  iid uuid := pg_temp.ob(p_slot * 1000 + 7);
  pcid uuid := pg_temp.ob(p_slot * 1000 + 8);
  eid uuid := pg_temp.ob(p_slot * 1000 + 9);
  ctid uuid := pg_temp.ob(p_slot * 1000 + 10);
  pmid uuid := pg_temp.ob(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Exact bounce fixture ' || p_slot, 'active', 'UTC', pg_temp.ob(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.ob(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.ob(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  insert into app.people(id, full_name) values (p_person, 'Exact bounce person ' || p_slot)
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
    pg_temp.ob(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);

  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.ob(11), 'exact-bounce-fixture-' || p_slot,
      now() - interval '2 hours',
      private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, p_person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.ob(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, p_company, rid, 'exact-bounce-' || p_slot || '.example', pg_temp.ob(11), pg_temp.ob(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, p_local, p_local || '@exact-bounce-' || p_slot || '.example',
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.ob(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.ob(30), 'campaign', 'provider_campaign', pcid,
      'provider-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.ob(30), pmid);

  insert into app.sequence_enrollments(
    id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
    channel, contact_method_id, status, provider_connection_id, company_id,
    sending_inbox_id, enrolled_at, idempotency_key)
    values (eid, mid, vid, candidacy, p_person, 'email', ctid, 'active',
      pg_temp.ob(30), p_company, iid, now() - interval '90 minutes',
      'exact-bounce-enrollment-' || p_slot);
  if p_claim_address then
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(p_email), p_person, pcid, eid,
        now() - interval '90 minutes');
  end if;

  insert into ob_slot values (
    p_slot, rid, cid, vid, bid, mid, candidacy, p_person, eid, iid, pcid,
    private.normalize_email(p_email), p_local || '@exact-bounce-' || p_slot || '.example');
end
$fn$;


select pg_temp.ob_slot(1, pg_temp.ob(20), pg_temp.ob(9001), 'exact-bounce.one@example.test', 'sender');
select pg_temp.ob_slot(2, pg_temp.ob(20), pg_temp.ob(9002), 'exact-bounce.two@example.test', 'sender');
insert into app.sequence_step_executions(
  id,sequence_enrollment_id,campaign_version_id,provider_connection_id,
  channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
select pg_temp.ob(20000 + slot.slot * 10 + step.position),slot.enrollment_id,
  slot.version_id,pg_temp.ob(30),'email',slot.candidacy_id,step.id,
  'scheduled',now()-interval '2 days'+step.position*interval '1 hour',1
from ob_slot slot join app.campaign_steps step on step.campaign_version_id=slot.version_id;
set constraints all immediate;
set constraints all deferred;

create function pg_temp.confirm_step(p_slot integer,p_position integer,p_attribute_first boolean default false)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare slot_row record; observation_id uuid; sent_row record; execution_id uuid;
  occurred_value timestamptz:=now()-interval '2 days'+p_position*interval '1 hour';
  external_id text:='exact-bounce-send-'||p_slot||'-'||p_position;
begin
  select * into slot_row from pg_temp.ob_slot where slot=p_slot;
  execution_id:=pg_temp.ob(20000+p_slot*10+p_position);
  select recorded.observation_id into observation_id
  from private.record_sending_observation(
    pg_temp.ob(30),'send','reconcile',null,'email',external_id,
    occurred_value,occurred_value,pg_temp.sha(external_id),
    slot_row.enrollment_id,null,pg_temp.ob(900)) recorded;
  if p_attribute_first then
    perform * from private.settle_sending_observation_attribution(
      observation_id,execution_id,slot_row.version_id,null,null,null,null,now());
  end if;
  select * into sent_row from private.record_send_confirmed(
    slot_row.enrollment_id,observation_id,external_id,'Synthetic sent copy',
    'Synthetic subject',occurred_value,null,pg_temp.ob(900));
  if not p_attribute_first then
    perform * from private.settle_sending_observation_attribution(
      observation_id,execution_id,slot_row.version_id,sent_row.message_id,
      external_id,'Synthetic sent copy','Synthetic subject',now());
  end if;
  return observation_id;
end $fn$;

-- An earlier real sent step must never be adopted for an exactly identified
-- later step just because the bounce has no external message ID.
select pg_temp.confirm_step(2,1);

create temporary table bounce_results(slot integer,outcome text,delivery_event_id uuid,
  contact_method_id uuid,campaign_membership_id uuid,sequence_enrollment_id uuid,
  observed_at timestamptz) on commit drop;
grant select,insert on bounce_results to provena_worker;
insert into app.sending_observations(
  id,provider_connection_id,provider,kind,source,provider_resource_type,
  provider_resource_id,occurred_at,evidence_sha256,association_state,
  sequence_enrollment_id,campaign_version_id,sequence_step_execution_id,
  application_state,correlation_id,observed_provider_campaign_external_id,
  observed_mailbox_address,observed_lead_email)
select pg_temp.ob(30000+slot),pg_temp.ob(30),'instantly','hard_bounce','reconcile',
  case when slot=1 then 'email' end,
  case when slot=1 then 'exact-bounce-message-1' end,
  now(),pg_temp.sha('exact-bounce-'||slot),'attributed',
  enrollment_id,version_id,pg_temp.ob(20000+slot*10+2),'pending',pg_temp.ob(900),
  'provider-campaign-'||slot,mailbox_address,lead_email
from ob_slot;

set local role provena_worker;
select lives_ok($sql$insert into bounce_results select 1,bounced.*
  from private.record_hard_bounce(pg_temp.ob(30001),pg_temp.ob(900)) bounced$sql$,
  'exact step with an external message ID allocates its bounce-before-send message');
reset role;set local role provena_migrator;
select is((select outcome from bounce_results where slot=1),'recorded',
  'the exact-step bounce is persisted');
select ok((select message_id is not null from app.sequence_step_executions where id=pg_temp.ob(20012)),
  'the exact execution is linked to the allocated message');
select is((select message.external_message_id from app.messages message
  join app.sequence_step_executions execution on execution.message_id=message.id
  where execution.id=pg_temp.ob(20012)),'exact-bounce-message-1',
  'the allocated message preserves the provider identity');
select is((select count(*)::integer from app.message_delivery_events delivery
  join app.messages message on message.id=delivery.message_id
  join app.sequence_step_executions execution on execution.message_id=message.id
  where execution.id=pg_temp.ob(20012) and delivery.status='bounced'),1,
  'delivery evidence resolves through the exact execution for contact invalidation');
select is((select message.body_text from app.messages message
  join app.sequence_step_executions execution on execution.message_id=message.id
  where execution.id=pg_temp.ob(20012)),'','bounce evidence does not invent message content');
select is((select status::text from app.sequence_enrollments where id=pg_temp.ob(1009)),
  'bounced','the enrollment cannot continue after a hard bounce');
set local role provena_worker;
select is((select outcome from private.record_hard_bounce(pg_temp.ob(30001),pg_temp.ob(900))),
  'duplicate','replay retains the original exact-step allocation');
reset role;set local role provena_migrator;
select is((select count(*)::integer from app.message_delivery_events
  where sending_observation_id=pg_temp.ob(30001)),1,'bounce replay writes no duplicate delivery');

set local role provena_worker;
select lives_ok($sql$insert into bounce_results select 2,bounced.*
  from private.record_hard_bounce(pg_temp.ob(30002),pg_temp.ob(900)) bounced$sql$,
  'an exactly identified step without an external ID also allocates a message');
reset role;set local role provena_migrator;
select is((select outcome from bounce_results where slot=2),'recorded',
  'an earlier sent step cannot erase the exact later bounce attribution');
select isnt((select message_id from app.sequence_step_executions where id=pg_temp.ob(20022)),
  (select message_id from app.sequence_step_executions where id=pg_temp.ob(20021)),
  'the bounced step never steals the earlier step message');
select is((select status from app.sequence_step_executions where id=pg_temp.ob(20021)),
  'sent','earlier sent history remains intact');

set local role provena_worker;
select private.invalidate_contact_method_for_bounce(
  contact_method_id,campaign_membership_id,observed_at,delivery_event_id,pg_temp.ob(900))
from bounce_results where slot=1;
reset role;set local role provena_migrator;
select is((select verification_status::text from app.contact_methods where id=pg_temp.ob(1010)),
  'invalid','the existing Enrichment command consumes exact-step bounce evidence');
insert into app.sending_observations(
  id,provider_connection_id,provider,kind,source,provider_resource_type,
  provider_resource_id,occurred_at,evidence_sha256,association_state,
  sequence_enrollment_id,application_state,correlation_id)
values(pg_temp.ob(30003),pg_temp.ob(30),'instantly','send','reconcile','email',
  'exact-bounce-message-1',now()-interval '5 seconds',pg_temp.sha('late-exact-send'),
  'attributed',pg_temp.ob(1009),'pending',pg_temp.ob(900));
create temporary table late_send_result(message_id uuid) on commit drop;
grant select,insert on late_send_result to provena_worker;
set local role provena_worker;
insert into late_send_result select message_id from private.record_send_confirmed(
  pg_temp.ob(1009),pg_temp.ob(30003),'exact-bounce-message-1',
  'Actual sent body','Actual sent subject',now()-interval '5 seconds',null,pg_temp.ob(900));
reset role;set local role provena_migrator;
select is((select message_id from late_send_result),
  (select delivery.message_id from app.message_delivery_events delivery
    where delivery.sending_observation_id=pg_temp.ob(30001)),
  'late send confirmation adopts the exact bounce-created message');
select is((select count(*)::integer from app.messages where candidacy_id=
  (select candidacy_id from ob_slot where slot=1) and direction='outbound'),1,
  'bounce then send still creates one physical outbound message');
select is((select status::text from app.sequence_enrollments where id=pg_temp.ob(1009)),
  'bounced','late send confirmation cannot undo the bounce disposition');
select is((select count(*)::integer from app.contact_bounce_applications
  where delivery_event_id=(select delivery_event_id from bounce_results where slot=1)),1,
  'exact-step evidence produces one contact invalidation receipt');

select * from finish();
rollback;
