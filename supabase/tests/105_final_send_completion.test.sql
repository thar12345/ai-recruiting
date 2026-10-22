begin;
select plan(39);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.ob(n integer) returns uuid language sql immutable as $fn$
  select ('10500000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.ob(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name)
  values (pg_temp.ob(11), pg_temp.ob(1), 'observations-cpl@example.test', 'Completion synthetic CPL');
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.ob(20), 'Completion Company A', 'completion-company-a', 'UTC', pg_temp.ob(11)),
  (pg_temp.ob(21), 'Completion Company B', 'completion-company-b', 'UTC', pg_temp.ob(11));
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
    values (rid, p_company, 'Completion fixture ' || p_slot, 'active', 'UTC', pg_temp.ob(11));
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
    pg_temp.ob(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);

  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.ob(11), 'completion-fixture-' || p_slot,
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
    values (did, p_company, rid, 'completion-' || p_slot || '.example', pg_temp.ob(11), pg_temp.ob(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, p_local, p_local || '@completion-' || p_slot || '.example',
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
      'completion-enrollment-' || p_slot);
  if p_claim_address then
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(p_email), p_person, pcid, eid,
        now() - interval '90 minutes');
  end if;

  insert into ob_slot values (
    p_slot, rid, cid, vid, bid, mid, candidacy, p_person, eid, iid, pcid,
    private.normalize_email(p_email), p_local || '@completion-' || p_slot || '.example');
end
$fn$;


select pg_temp.ob_slot(1, pg_temp.ob(20), pg_temp.ob(9001), 'completion.one@example.test', 'sender');
select pg_temp.ob_slot(2, pg_temp.ob(20), pg_temp.ob(9002), 'completion.two@example.test', 'sender');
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
  external_id text:='completion-send-'||p_slot||'-'||p_position;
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

select pg_temp.confirm_step(1,1);
select is((select status::text from app.sequence_enrollments where id=pg_temp.ob(1009)),
  'active','one confirmed step does not finish a two-step sequence');
select pg_temp.confirm_step(1,2);
select is((select status::text from app.sequence_enrollments where id=pg_temp.ob(1009)),
  'completed_no_response','final provisional attribution completes without a provider completion callback');
select is((select status::text from app.campaign_memberships where id=pg_temp.ob(1005)),
  'completed','final send completes the membership in the same transaction');
select is((select completed_at from app.sequence_enrollments where id=pg_temp.ob(1009)),
  now()-interval '2 days'+interval '2 hours','completion time is the actual last send occurrence');
select is((select count(*)::integer from app.sending_observations where kind='sequence_completed'),
  0,'send completion does not invent a provider completion observation');
select pg_temp.confirm_step(1,2);
select is((select count(*)::integer from app.message_delivery_events delivery
  join app.messages message on message.id=delivery.message_id
  where delivery.status='sent' and message.candidacy_id=(select candidacy_id from ob_slot where slot=1)),
  2,'replayed final send does not duplicate delivery evidence');
select pg_temp.confirm_step(2,2,true);
select is((select status::text from app.sequence_enrollments where id=pg_temp.ob(2009)),
  'active','a final step arriving first does not stand in for the missing first step');
select pg_temp.confirm_step(2,1,true);
select is((select status::text from app.sequence_enrollments where id=pg_temp.ob(2009)),
  'completed_no_response','confirmation after attribution also derives completion from all steps');
select is((select completed_at from app.sequence_enrollments where id=pg_temp.ob(2009)),
  now()-interval '2 days'+interval '2 hours','out-of-order delivery preserves the latest actual send time');

-- Model pre-upgrade rows with complete applied send facts but stale active
-- dispositions. Recovery never backfills on migration or requires a callback.
update app.sequence_enrollments set status='active',completed_at=null
where id in (pg_temp.ob(1009),pg_temp.ob(2009));
update app.campaign_memberships set status='enrolled'
where id in (pg_temp.ob(1005),pg_temp.ob(2005));
set local role provena_worker;
select is(private.reconcile_sequence_completions(1),1,
  'the worker completes only its bounded batch');
select is(private.reconcile_sequence_completions(1),1,
  'the next batch reaches the next enrollment instead of reprocessing the first');
select is(private.reconcile_sequence_completions(100),0,
  'completed rows leave recovery discovery');
reset role; set local role provena_migrator;
select is((select count(*)::integer from app.campaign_memberships
  where id in (pg_temp.ob(1005),pg_temp.ob(2005)) and status='completed'),2,
  'recovery also settles membership completion');
select throws_ok('select private.reconcile_sequence_completions(0)',
  '22023','Sequence completion recovery limit is invalid.','zero recovery limit is refused');
select throws_ok('select private.reconcile_sequence_completions(101)',
  '22023','Sequence completion recovery limit is invalid.','oversized recovery limit is refused');
select ok(has_function_privilege('provena_worker','private.reconcile_sequence_completions(integer)','execute'),
  'worker alone exposes bounded recovery');
select ok(not has_function_privilege('provena_web','private.reconcile_sequence_completions(integer)','execute'),
  'web cannot execute recovery');
select ok(not has_function_privilege('provena_worker','private.complete_sequence_from_send_facts(uuid)','execute'),
  'worker cannot bypass bounded discovery with the internal completion helper');

update app.sequence_enrollments set status='stopped' where id=pg_temp.ob(1009);
update app.campaign_memberships set status='enrolled' where id=pg_temp.ob(1005);
select is(private.complete_sequence_from_send_facts(pg_temp.ob(1009)),
  'refused_enrollment_not_active','complete evidence never reopens a stopped enrollment');
update app.sequence_enrollments set status='paused',completed_at=null,paused_at=now()
where id=pg_temp.ob(1009);
select is(private.complete_sequence_from_send_facts(pg_temp.ob(1009)),
  'refused_enrollment_not_active','complete evidence never changes a paused enrollment');
update app.sequence_enrollments set status='active',paused_at=null where id=pg_temp.ob(1009);
insert into app.enrollment_holds(sequence_enrollment_id,company_id,
  campaign_membership_id,cause,applied_by_actor_kind)
values(pg_temp.ob(1009),pg_temp.ob(20),pg_temp.ob(1005),'mailbox_unusable','system');
select is(private.reconcile_sequence_completions(100),0,
  'an active enrollment with an independent hold is not completed');

-- Real late reply capture preserves the historical completion disposition but
-- must change the protected member outcome from "No response" to "Replied".
create temporary table late_reply_results(outcome text, message_id uuid) on commit drop;
create temporary table late_reply_facets(label text primary key,value jsonb) on commit drop;
grant select,insert on late_reply_results,late_reply_facets to provena_worker,provena_web;
create function pg_temp.capture_late_reply(p_slot integer)
returns table(outcome text,message_id uuid) language plpgsql as $fn$
declare slot_row record; observation_id uuid; resource_id text:='late-reply-'||p_slot;
begin
  select * into slot_row from pg_temp.ob_slot where slot=p_slot;
  select observed.observation_id into observation_id
  from private.record_sending_observation(
    pg_temp.ob(30),'reply','reconcile',null,'email',resource_id,
    now(),now(),pg_temp.sha(resource_id),slot_row.enrollment_id,null,pg_temp.ob(900),
    p_observed_provider_campaign_external_id=>'provider-campaign-'||p_slot,
    p_observed_mailbox_address=>slot_row.mailbox_address,
    p_observed_lead_email=>slot_row.lead_email,
    p_reply_external_message_id=>resource_id,
    p_reply_body_text=>'Synthetic late reply',p_reply_content_unavailable=>false,
    p_reply_address_differs=>false) observed;
  return query select replied.outcome,replied.message_id from private.record_reply(
    slot_row.enrollment_id,observation_id,pg_temp.ob(30),slot_row.provider_campaign_id,
    slot_row.lead_email,slot_row.mailbox_address,null,resource_id,null,
    'Synthetic late reply',false,null,now(),false,null,pg_temp.ob(900)) replied;
end $fn$;
-- The helper only composes worker-owned protected commands inside this rollback fixture.
grant execute on function pg_temp.capture_late_reply(integer) to provena_worker;

set local role provena_web;
insert into late_reply_facets values('before',private.load_member_sending_facets(
  pg_temp.ob(11),pg_temp.ob(1),pg_temp.ob(2002),array[pg_temp.ob(2005)]));
select is(private.load_member_sending_facets_with_summary(
  pg_temp.ob(11),pg_temp.ob(1),pg_temp.ob(2002),'{}'::uuid[])#>>'{summaryMembers,0,summary,bucket}',
  'no_response','the complete summary retains no response before a late reply');
set local role provena_worker;
insert into late_reply_results select * from pg_temp.capture_late_reply(2);
insert into late_reply_results select * from pg_temp.capture_late_reply(2);
set local role provena_web;
insert into late_reply_facets values('after',private.load_member_sending_facets(
  pg_temp.ob(11),pg_temp.ob(1),pg_temp.ob(2002),array[pg_temp.ob(2005)]));
select is(private.load_member_sending_facets_with_summary(
  pg_temp.ob(11),pg_temp.ob(1),pg_temp.ob(2002),'{}'::uuid[])#>>'{summaryMembers,0,summary,bucket}',
  'replied','a late matched reply changes the complete summary even off the visible page');
select is(private.load_member_sending_facets(
  pg_temp.ob(11),pg_temp.ob(999),pg_temp.ob(2002),array[pg_temp.ob(2005)])->>'outcome',
  'actor_forbidden','late reply detail still requires the exact active actor pair');
select is(private.load_member_sending_facets(
  pg_temp.ob(11),pg_temp.ob(1),pg_temp.ob(1002),array[pg_temp.ob(2005)])->>'outcome',
  'membership_not_found','late reply detail cannot cross the requested campaign scope');
set local role provena_migrator;
select is((select count(*)::integer from late_reply_results where outcome='recorded'),1,
  'a real late reply is captured once after every send completed');
select is((select count(*)::integer from late_reply_results where outcome='duplicate'),1,
  'late reply replay reuses the durable reply fact');
select is((select status::text from app.sequence_enrollments where id=pg_temp.ob(2009)),
  'completed_no_response','late reply does not rewrite the historical execution disposition');
select is((select completed_at from app.sequence_enrollments where id=pg_temp.ob(2009)),
  now()-interval '2 days'+interval '2 hours','late reply preserves the actual final send completion time');
select is((select value#>>'{members,0,summary,bucket}' from late_reply_facets where label='before'),
  'no_response','the member is genuinely no response before the late reply');
select is((select value#>>'{members,0,summary,bucket}' from late_reply_facets where label='after'),
  'replied','the member summary counts the independently persisted late reply');
select is((select value#>>'{members,0,enrollment,state}' from late_reply_facets where label='after'),
  'completed_no_response','the facet retains the terminal execution history independently');
select is((select (value#>>'{members,0,enrollment,reply,receivedAt}')::timestamptz
  from late_reply_facets where label='after'),now(),'the facet carries the actual late reply time');
select is((select value#>>'{members,0,enrollment,reply,handoffState}' from late_reply_facets where label='after'),
  'pending','the late reply does not pretend Triage accepted the handoff');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.ob(2009)),0,
  'a reply to finished history cannot enqueue new sending or reopen a control');

-- Unknown or unmatched reply identity cannot manufacture a replied outcome.
update app.replies set match_status='unmatched'
where message_id=(select message_id from late_reply_results limit 1);
set local role provena_web;
select is(private.load_member_sending_facets(
  pg_temp.ob(11),pg_temp.ob(1),pg_temp.ob(2002),array[pg_temp.ob(2005)])#>>'{members,0,summary,bucket}',
  'no_response','an unmatched reply is not attributed to the member by projection');
select is(private.load_member_sending_facets_with_summary(
  pg_temp.ob(11),pg_temp.ob(1),pg_temp.ob(2002),'{}'::uuid[])#>>'{summaryMembers,0,summary,bucket}',
  'no_response','the complete summary does not attribute an unmatched late reply');
set local role provena_migrator;
update app.replies set match_status='manually_matched'
where message_id=(select message_id from late_reply_results limit 1);
set local role provena_web;
select is(private.load_member_sending_facets(
  pg_temp.ob(11),pg_temp.ob(1),pg_temp.ob(2002),array[pg_temp.ob(2005)])#>>'{members,0,summary,bucket}',
  'replied','an explicitly matched late reply also reaches the member summary');
select is(private.load_member_sending_facets_with_summary(
  pg_temp.ob(11),pg_temp.ob(1),pg_temp.ob(2002),'{}'::uuid[])#>>'{summaryMembers,0,summary,bucket}',
  'replied','an explicitly matched late reply reaches the complete summary');
reset role;
select * from finish();
rollback;
