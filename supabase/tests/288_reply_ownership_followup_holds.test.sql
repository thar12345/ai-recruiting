-- Synthetic historical owners exercise durable ambiguity holds without provider calls.
begin;
select plan(42);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('27600000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)), (pg_temp.tid(2)), (pg_temp.tid(3));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'hold-cpl-one@example.test', 'Hold synthetic CPL'),
  (pg_temp.tid(12), pg_temp.tid(2), 'hold-cpl-two@example.test', 'Hold second CPL');
insert into app.members(id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(13), pg_temp.tid(3), 'hold-cpl-revoked@example.test', 'Hold revoked CPL',
    'revoked', now());
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(20), 'Hold Company A', 'ownership-hold-company-a', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(21), 'Hold Company B', 'ownership-hold-company-b', 'UTC', pg_temp.tid(11));
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, connected_at,
  config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(30), 'instantly', 'global', 'global', 'Synthetic sending',
  'connected', now(), '{}', '{}', null, pg_temp.tid(11));

create temporary table ts(
  slot integer primary key, company_id uuid, role_id uuid, campaign_id uuid, version_id uuid,
  membership_id uuid, candidacy_id uuid, person_id uuid, enrollment_id uuid,
  inbox_id uuid, provider_campaign_id uuid, lead_email text, mailbox_address text)
  on commit drop;
grant select on ts to provena_web, provena_worker;
create function pg_temp.slot(p_slot integer, p_company uuid, p_person_slot integer default null,
  p_enrol boolean default true)
returns void language plpgsql as $fn$
declare
  person uuid := pg_temp.tid(9000 + coalesce(p_person_slot, p_slot));
  email text := 'lead.u' || coalesce(p_person_slot, p_slot) || '@example.test';
  local_part text := 'linker' || p_slot;
  domain_name text := 'ownership-hold-' || p_slot || '.example.test';
  rid uuid := pg_temp.tid(p_slot * 1000 + 1);
  cid uuid := pg_temp.tid(p_slot * 1000 + 2);
  vid uuid := pg_temp.tid(p_slot * 1000 + 3);
  bid uuid := pg_temp.tid(p_slot * 1000 + 4);
  mid uuid := pg_temp.tid(p_slot * 1000 + 5);
  did uuid := pg_temp.tid(p_slot * 1000 + 6);
  iid uuid := pg_temp.tid(p_slot * 1000 + 7);
  pcid uuid := pg_temp.tid(p_slot * 1000 + 8);
  eid uuid := pg_temp.tid(p_slot * 1000 + 9);
  ctid uuid := pg_temp.tid(coalesce(p_person_slot, p_slot) * 1000 + 10);
  pmid uuid := pg_temp.tid(p_slot * 1000 + 11);
  candidacy uuid;
begin
  insert into app.roles(id, company_id, title, status, time_zone, created_by_member_id)
    values (rid, p_company, 'Hold fixture ' || p_slot, 'active', 'UTC', pg_temp.tid(11));
  insert into app.campaigns(id, company_id, role_id, created_by_member_id)
    values (cid, p_company, rid, pg_temp.tid(11));
  insert into app.campaign_versions(
    id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
    values (vid, cid, p_company, 1, 1, pg_temp.tid(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  insert into app.campaign_steps(
    campaign_version_id, position, day_offset, subject_template, body_template,
    template_variables_json)
    values (vid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
      (vid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]');
  update app.campaigns set current_version_id = vid where id = cid;

  if p_person_slot is null then
    insert into app.people(id, full_name) values (person, 'Hold person ' || p_slot);
    insert into app.contact_methods(
      id, person_id, classification, value, normalized_value, verification_status,
      verified_at, first_seen_at, last_seen_at)
      values (ctid, person, 'personal', email, private.normalize_email(email),
        'verified', now() - interval '2 hours', now() - interval '3 hours', now() - interval '2 hours');
  end if;

  select created.candidacy_id into candidacy
  from private.open_candidacy(rid, person, 'system', null, null, null, null,
    'triage_fixture', null, now(), null, null) as created;
  perform * from private.transition_candidate(candidacy, 'cpl_approved', 'member',
    pg_temp.tid(11), null, null, null, 'review_action', null, null, null, now(), null, null, null);
  insert into app.campaign_publication_batches(
    id, campaign_id, campaign_version_id, published_by_member_id, idempotency_key,
    confirmed_at, request_hash)
    values (bid, cid, vid, pg_temp.tid(11), 'ownership-hold-fixture-' || p_slot,
      now() - interval '2 hours', private.campaign_publication_request_hash(array[candidacy]));
  insert into app.campaign_memberships(
    id, campaign_id, campaign_version_id, publication_batch_id, candidacy_id,
    role_id, person_id, status, published_at, selected_contact_method_id)
    values (mid, cid, vid, bid, candidacy, rid, person, 'email_eligible',
      now() - interval '2 hours', ctid);
  perform * from private.transition_candidate(candidacy, 'published', 'member',
    pg_temp.tid(11), null, null, null, 'campaign_membership', mid, null, null,
    now(), null, null, null);

  insert into app.sending_domains(
    id, company_id, role_id, domain_name, created_by_member_id, provider_connection_id)
    values (did, p_company, rid, domain_name, pg_temp.tid(11), pg_temp.tid(30));
  insert into app.sending_inboxes(
    id, sending_domain_id, company_id, local_part, email, first_name, last_name,
    title, provider_connection_id)
    values (iid, did, p_company, local_part, local_part || '@' || domain_name,
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.tid(30));
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.tid(30), 'campaign', 'provider_campaign', pcid,
      'ownership-hold-campaign-' || p_slot, '{}', now());
  insert into app.provider_campaigns(
    id, campaign_id, role_id, company_id, sending_inbox_id,
    provider_connection_id, provider_mapping_id)
    values (pcid, cid, rid, p_company, iid, pg_temp.tid(30), pmid);
  if p_enrol then
    insert into app.sequence_enrollments(
      id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
      channel, contact_method_id, status, provider_connection_id, company_id,
      sending_inbox_id, enrolled_at, idempotency_key)
      values (eid, mid, vid, candidacy, person, 'email', ctid, 'active',
        pg_temp.tid(30), p_company, iid, now() - interval '90 minutes',
        'ownership-hold-enrollment-' || p_slot);
    insert into app.sending_address_ownership(
      sending_inbox_id, company_id, normalized_email, person_id,
      provider_campaign_id, sequence_enrollment_id, claimed_at)
      values (iid, p_company, private.normalize_email(email), person, pcid, eid,
        now() - interval '90 minutes');
  end if;

  insert into ts values (p_slot, p_company, rid, cid, vid, mid, candidacy, person,
    case when p_enrol then eid end, iid, pcid,
    private.normalize_email(email), local_part || '@' || domain_name);
end
$fn$;


select pg_temp.slot(1, pg_temp.tid(20));
select pg_temp.slot(2, pg_temp.tid(21), 1);

-- A terminal enrollment remains a possible reply owner even when the provider
-- campaign is retired and a later enrollment owns the current address pointer.
update app.sequence_enrollments set status = 'completed_no_response', completed_at = now()
where id = pg_temp.tid(1009);
update app.provider_campaigns set retired_at = now() where id = pg_temp.tid(1008);
insert into app.provider_object_mappings(
  id, provider_connection_id, object_type, internal_type, internal_id,
  external_id, metadata_json, first_seen_at)
values (pg_temp.tid(5011), pg_temp.tid(30), 'campaign', 'provider_campaign',
  pg_temp.tid(5008), 'ownership-hold-campaign-new', '{}', now());
insert into app.provider_campaigns(
  id, campaign_id, role_id, company_id, sending_inbox_id,
  provider_connection_id, provider_mapping_id)
values (pg_temp.tid(5008), pg_temp.tid(1002), pg_temp.tid(1001),
  pg_temp.tid(20), pg_temp.tid(1007), pg_temp.tid(30), pg_temp.tid(5011));
insert into app.sequence_enrollments(
  id, campaign_membership_id, campaign_version_id, candidacy_id, person_id,
  channel, contact_method_id, status, provider_connection_id, company_id,
  sending_inbox_id, enrolled_at, idempotency_key)
select pg_temp.tid(5009), campaign_membership_id, campaign_version_id, candidacy_id,
  person_id, channel, contact_method_id, 'active', provider_connection_id, company_id,
  sending_inbox_id, now(), 'ownership-hold-new-enrollment'
from app.sequence_enrollments where id = pg_temp.tid(1009);
insert into app.sending_address_ownership(
  id, sending_inbox_id, company_id, normalized_email, person_id,
  provider_campaign_id, sequence_enrollment_id, predecessor_ownership_id)
select pg_temp.tid(5020), sending_inbox_id, company_id, normalized_email, person_id,
  pg_temp.tid(5008), pg_temp.tid(5009), id
from app.sending_address_ownership where sequence_enrollment_id = pg_temp.tid(1009);
insert into app.sending_address_current_owners(sending_inbox_id, normalized_email, ownership_id)
values (pg_temp.tid(1007), 'lead.u1@example.test', pg_temp.tid(5020));

-- A third historical owner ensures the later live owner is not lost to a two-row candidate limit.
insert into app.sequence_enrollments(
  id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,
  contact_method_id,status,provider_connection_id,company_id,sending_inbox_id,
  enrolled_at,completed_at,idempotency_key)
select pg_temp.tid(4009),campaign_membership_id,campaign_version_id,candidacy_id,
  person_id,channel,contact_method_id,'completed_no_response',provider_connection_id,
  company_id,sending_inbox_id,now()-interval '1 hour',now(),'hold-extra-terminal'
from app.sequence_enrollments where id=pg_temp.tid(1009);
insert into app.sending_address_ownership(
  sending_inbox_id,company_id,normalized_email,person_id,provider_campaign_id,sequence_enrollment_id)
select sending_inbox_id,company_id,normalized_email,person_id,provider_campaign_id,pg_temp.tid(4009)
from app.sending_address_ownership where sequence_enrollment_id=pg_temp.tid(1009);

create temporary table captures(n integer,observation_id uuid,message_id uuid,outcome text,conversation_id uuid,lock_version bigint) on commit drop;
grant select,insert,update on captures to provena_worker,provena_web;
create function pg_temp.capture(p_n integer,p_slot integer,p_attributed uuid default null)
returns void language plpgsql as $fn$
declare obs uuid; result record;
begin
  select observation_id into obs from private.record_sending_observation(
    pg_temp.tid(30),case when p_attributed is null then 'unattributed_inbound' else 'reply' end,'reconcile',null,'email','hold-message-'||p_n,
    now(),null,pg_temp.sha('hold-message-'||p_n),p_attributed,null,pg_temp.tid(900),
    null,'ownership-hold-campaign-new',
    'linker'||p_slot||'@ownership-hold-'||p_slot||'.example.test','lead.u1@example.test',null,
    'hold-message-'||p_n,'hold-thread-'||p_n,'Synthetic ambiguous reply.',
    false,'Re: Synthetic subject','lead.u1@example.test',false);
  select * into result from private.record_unattributed_inbound(obs,'hold-message-'||p_n,
    'hold-thread-'||p_n,'Synthetic ambiguous reply.',false,'Re: Synthetic subject',
    'lead.u1@example.test','linker'||p_slot||'@ownership-hold-'||p_slot||'.example.test',
    now(),pg_temp.tid(900),false);
  insert into captures(n,observation_id,message_id,outcome) values(p_n,obs,result.message_id,result.outcome);
end
$fn$;

grant execute on function pg_temp.capture(integer,integer,uuid) to provena_worker;

select ok(exists(select 1 from app.schema_revisions where revision='20261117024942'
  and minimum_runtime_revision='20261117024942'),'strict facet consumers require the current web runtime');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.reply_ownership_hold_obligations'::regclass),'obligations use RLS');
select ok(not exists(select 1 from pg_catalog.unnest(array['provena_web','provena_worker','anon','authenticated','service_role']) caller(name)
  where pg_catalog.has_table_privilege(caller.name,'app.reply_ownership_hold_obligations','SELECT,INSERT,UPDATE,DELETE')),'runtime roles cannot access obligation rows directly');
select ok(pg_catalog.has_table_privilege('provena_backup','app.reply_ownership_hold_obligations','SELECT'),'backup can retain durable obligations');
select ok(not exists(select 1 from pg_catalog.unnest(array['public','anon','authenticated','service_role','provena_web','provena_worker','provena_backup']) caller(name)
  cross join pg_catalog.unnest(array['private.lock_reply_ownership_scope(uuid,text)',
    'private.apply_reply_ownership_holds(uuid,uuid)','private.resolve_reply_ownership_hold_obligations(uuid,uuid)']) helper(signature)
  where pg_catalog.has_function_privilege(caller.name,helper.signature,'EXECUTE')),'new helpers are internal only');
select has_index('app','reply_ownership_hold_obligations','reply_ownership_hold_obligations_pending_idx','pending enrollment lookup is indexed');

set local role provena_worker;
select pg_temp.capture(1,1,pg_temp.tid(5009));
set local role provena_migrator;
select is((select outcome from captures where n=1),'recorded','stale attributed evidence recovers into ownerless Triage');
select is((select count(*)::integer from app.reply_ownership_hold_obligations),1,'only the live historical candidate receives an obligation');
select is((select sequence_enrollment_id from app.reply_ownership_hold_obligations),pg_temp.tid(5009),'all historical candidates are examined beyond the first two');
select is((select status::text from app.sequence_enrollments where id=pg_temp.tid(5009)),'stopping','capture persists Stop intent without claiming provider confirmation');
select is((select count(*)::integer from app.sequence_enrollments where id in(pg_temp.tid(1009),pg_temp.tid(4009)) and status='completed_no_response'),2,'terminal history remains terminal');
select is((select status::text from app.sequence_enrollments where id=pg_temp.tid(2009)),'active','same person at another company is untouched');
select ok((select kind='stop' and cause='reply_ownership_ambiguous' and state='pending'
  and provider_campaign_id=pg_temp.tid(5008) and outbox_event_id is not null
  from app.enrollment_control_transitions where sequence_enrollment_id=pg_temp.tid(5009)),'exact historical campaign Stop intent and outbox are atomic');
select is((select count(*)::integer from app.enrollment_conversations),0,'ambiguous capture does not guess a conversation owner');
select is((select private.load_member_sending_facets(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(1002),array[pg_temp.tid(1005)])
  #>>'{members,0,enrollment,activeHolds,0,reviewPending}'),'true','canonical member facet exposes pending review');

set local role provena_worker;
select is((select outcome from private.record_unattributed_inbound(
  (select observation_id from captures where n=1),'hold-message-1','hold-thread-1',
  'Synthetic ambiguous reply.',false,'Re: Synthetic subject','lead.u1@example.test',
  'linker1@ownership-hold-1.example.test',now(),pg_temp.tid(900),false)),
  'duplicate','repeated evidence is idempotent');
select pg_temp.capture(2,1);
set local role provena_migrator;
select is((select count(*)::integer from app.reply_ownership_hold_obligations),2,'each reply creates its own durable review obligation');
select is((select count(*)::integer from app.enrollment_holds where cause='reply_ownership_ambiguous' and cleared_at is null),1,'multiple replies share one aggregate enrollment hold');
select is((select count(*)::integer from app.enrollment_control_transitions where sequence_enrollment_id=pg_temp.tid(5009)),1,'a pending Stop is reused across replies and retries');
select throws_ok($sql$update app.enrollment_holds set cleared_at=now(),cleared_by_member_id=pg_temp.tid(11)
  where cause='reply_ownership_ambiguous'$sql$,'23514','Reply ownership review is still pending.','no clear path can discard unresolved obligations');
select throws_ok($sql$delete from app.reply_ownership_hold_obligations$sql$,'23514','Reply ownership obligations are append-only.','obligation evidence cannot be deleted');

update captures set conversation_id=m.conversation_id,lock_version=c.triage_lock_version
from app.messages m join app.conversations c on c.id=m.conversation_id where m.id=captures.message_id;
set local role provena_web;
select is((select outcome from private.dismiss_unmatched_reply(pg_temp.tid(13),pg_temp.tid(3),
  (select conversation_id from captures where n=1),(select lock_version from captures where n=1),
  pg_temp.tid(8001),pg_temp.tid(900),null)),'actor_forbidden','revoked Members cannot resolve obligations');
select is((select outcome from private.dismiss_unmatched_reply(pg_temp.tid(11),pg_temp.tid(1),
  (select conversation_id from captures where n=1),(select lock_version from captures where n=1),
  pg_temp.tid(8002),pg_temp.tid(900),null)),'dismissed','successful CPL dismissal resolves its reply');
set local role provena_migrator;
select is((select count(*)::integer from app.reply_ownership_hold_obligations where resolved_at is null),1,'resolving one reply cannot clear another reply');
select is((select count(*)::integer from app.enrollment_holds where cause='reply_ownership_ambiguous' and cleared_at is null),1,'Triage does not automatically clear the aggregate hold');
select is((select status::text from app.sequence_enrollments where id=pg_temp.tid(5009)),'stopping','Triage does not auto-resume follow-ups');
set local role provena_web;
select is(private.resume_enrollment(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(1001),pg_temp.tid(5009),pg_temp.tid(900))->>'outcome','not_paused','Resume cannot skip pending provider Stop confirmation');
set local role provena_migrator;
update app.enrollment_control_transitions set state='done',resolution='confirmed',settled_at=now(),
  readback_at=now(),observed_scope='lead',observed_lead_state='stopped'
where sequence_enrollment_id=pg_temp.tid(5009) and kind='stop';
update app.sequence_enrollments set status='paused',paused_at=now() where id=pg_temp.tid(5009);
update app.campaigns set status='launched',launched_at=now(),launched_version_id=pg_temp.tid(1003),
  client_reviewed_version_id=pg_temp.tid(1003),client_reviewed_by_member_id=pg_temp.tid(11),client_reviewed_at=now()
where id=pg_temp.tid(1002);
insert into app.enrollment_holds(sequence_enrollment_id,company_id,campaign_membership_id,cause,
  applied_by_actor_kind,applied_by_provider_connection_id)
values(pg_temp.tid(5009),pg_temp.tid(20),pg_temp.tid(1005),'replied_on_other_role','provider',pg_temp.tid(30));
set local role provena_web;
select is(private.resume_enrollment(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(1001),pg_temp.tid(5009),pg_temp.tid(900))->>'outcome',
  'held','a real reply hold does not replace an unresolved ambiguity obligation');
set local role provena_migrator;
select is((select count(*)::integer from app.enrollment_holds where sequence_enrollment_id=pg_temp.tid(5009) and cleared_at is null),2,
  'pending review and its replacement hold remain distinct');
set local role provena_web;
select is((select outcome from private.dismiss_unmatched_reply(pg_temp.tid(11),pg_temp.tid(1),
  (select conversation_id from captures where n=2),(select lock_version from captures where n=2),
  pg_temp.tid(8003),pg_temp.tid(900),null)),'dismissed','second reply has its own explicit decision');
set local role provena_migrator;
select is((select count(*)::integer from app.reply_ownership_hold_obligations where resolved_at is null),0,'both obligations are resolved independently');
select is((select hold->>'reviewPending' from pg_catalog.jsonb_array_elements(
  private.load_member_sending_facets(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(1002),array[pg_temp.tid(1005)])
  #>'{members,0,enrollment,activeHolds}') hold where hold->>'cause'='reply_ownership_ambiguous'),
  'false','review completion is projected without an automatic Resume');
select is((select count(*)::integer from app.enrollment_control_transitions where kind='resume'),0,'resolving all obligations never creates Resume intent');
select throws_ok($sql$update app.reply_ownership_hold_obligations set resolved_at=null,resolved_by_member_id=null$sql$,
  '23514','Reply ownership obligation evidence is immutable.','human resolution cannot be rewritten');

-- Contradictory campaign evidence still holds a sole plausible historical owner.
set local role provena_worker;
select pg_temp.capture(3,2);
set local role provena_migrator;
select is((select outcome from captures where n=3),'recorded','sole historical owner with conflicting campaign evidence remains ownerless');
select ok(exists(select 1 from app.reply_ownership_hold_obligations where sequence_enrollment_id=pg_temp.tid(2009)),
  'the sole plausible owner is held despite contradictory provider attribution');
select is((select status::text from app.sequence_enrollments where id=pg_temp.tid(2009)),'stopping','conflicting sole-owner evidence cannot continue sending');

update app.provider_connections set last_health_check_at=now() where id=pg_temp.tid(30);
update app.sending_inboxes set warmup_status='ready',warmup_enabled=true,
  warmup_started_at=now()-interval '500 hours',warmup_health_score=99,
  health_status='healthy',last_health_sync_at=now(),provider_reported_daily_cap=150
where id=pg_temp.tid(1007);
update app.provider_campaigns set launch_state='live',serialized_version_id=pg_temp.tid(1003),serialized_at=now(),
  desired_state='active',observed_state='active',observed_generation=desired_generation
where id=pg_temp.tid(5008);
\ir fixtures/sending-mailbox-identity.psql
set local role provena_web;
select is(private.resume_enrollment(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(1001),pg_temp.tid(5009),pg_temp.tid(900))->>'outcome',
  'resume_requested','explicit Resume accepts the exact fully reviewed ambiguity and real reply hold pair');
set local role provena_migrator;
select is((select count(*)::integer from app.enrollment_holds where sequence_enrollment_id=pg_temp.tid(5009) and cleared_at is null),0,
  'explicit Resume clears only the two reviewed recoverable causes');

-- A lost-response replay snapshots no new owners after the reply was reviewed.
update app.sequence_enrollments set status='completed_no_response',completed_at=now() where id=pg_temp.tid(5009);
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
  channel,contact_method_id,status,provider_connection_id,company_id,sending_inbox_id,enrolled_at,idempotency_key)
select pg_temp.tid(7009),campaign_membership_id,campaign_version_id,candidacy_id,person_id,
  channel,contact_method_id,'active',provider_connection_id,company_id,sending_inbox_id,now(),'hold-future-enrollment'
from app.sequence_enrollments where id=pg_temp.tid(5009);
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,person_id,
  provider_campaign_id,sequence_enrollment_id)
select sending_inbox_id,company_id,normalized_email,person_id,provider_campaign_id,pg_temp.tid(7009)
from app.sending_address_ownership where sequence_enrollment_id=pg_temp.tid(5009);
set local role provena_worker;
select is((select outcome from private.record_unattributed_inbound(
  (select observation_id from captures where n=1),'hold-message-1','hold-thread-1',
  'Synthetic ambiguous reply.',false,'Re: Synthetic subject','lead.u1@example.test',
  'linker1@ownership-hold-1.example.test',now(),pg_temp.tid(900),false)),
  'duplicate','reviewed old reply remains an idempotent duplicate after a later enrollment');
set local role provena_migrator;
select ok(not exists(select 1 from app.reply_ownership_hold_obligations where sequence_enrollment_id=pg_temp.tid(7009)),
  'duplicate replay cannot create unresolvable obligations for a future owner');
select is((select status::text from app.sequence_enrollments where id=pg_temp.tid(7009)),'active','future owner is untouched by old replay');

select * from finish();
rollback;
