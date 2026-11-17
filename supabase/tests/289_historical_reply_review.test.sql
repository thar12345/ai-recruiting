-- Synthetic historical owners exercise durable ambiguity holds without provider calls.
begin;
select no_plan();
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';
set local track_functions = 'all';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('27700000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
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
  (pg_temp.tid(20), 'Hold Company A', 'historical-review-company-a', 'UTC', pg_temp.tid(11)),
  (pg_temp.tid(21), 'Hold Company B', 'historical-review-company-b', 'UTC', pg_temp.tid(11));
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
  domain_name text := 'historical-review-' || p_slot || '.example.test';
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
    values (bid, cid, vid, pg_temp.tid(11), 'historical-review-fixture-' || p_slot,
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
    title, provider_connection_id,origin,warmup_enabled)
    values (iid, did, p_company, local_part, local_part || '@' || domain_name,
      'Sender', 'Synthetic', 'Head of Talent', pg_temp.tid(30),'provisioned',true);
  insert into app.provider_object_mappings(
    id, provider_connection_id, object_type, internal_type, internal_id,
    external_id, metadata_json, first_seen_at)
    values (pmid, pg_temp.tid(30), 'campaign', 'provider_campaign', pcid,
      'historical-review-campaign-' || p_slot, '{}', now());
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
        'historical-review-enrollment-' || p_slot);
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
select pg_temp.slot(3, pg_temp.tid(20), 1);

-- A terminal enrollment remains a possible reply owner even when the provider
-- campaign is retired and a later enrollment owns the current address pointer.
update app.sequence_enrollments set status = 'completed_no_response', completed_at = now()
where id = pg_temp.tid(1009);
update app.provider_campaigns set retired_at = now() where id = pg_temp.tid(1008);
insert into app.provider_object_mappings(
  id, provider_connection_id, object_type, internal_type, internal_id,
  external_id, metadata_json, first_seen_at)
values (pg_temp.tid(5011), pg_temp.tid(30), 'campaign', 'provider_campaign',
  pg_temp.tid(5008), 'historical-review-campaign-new', '{}', now());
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
  sending_inbox_id, now(), 'historical-review-new-enrollment'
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
create function pg_temp.capture(p_n integer,p_slot integer,p_attributed uuid default null,p_at timestamptz default now())
returns void language plpgsql as $fn$
declare obs uuid; result record;
begin
  select observation_id into obs from private.record_sending_observation(
    pg_temp.tid(30),case when p_attributed is null then 'unattributed_inbound' else 'reply' end,'reconcile',null,'email','review-message-'||p_n,
    p_at,null,pg_temp.sha('review-message-'||p_n),p_attributed,null,pg_temp.tid(900),
    null,'historical-review-campaign-new',
    'linker'||p_slot||'@historical-review-'||p_slot||'.example.test','lead.u1@example.test',null,
    'review-message-'||p_n,'review-thread-'||p_n,'Synthetic ambiguous reply.',
    false,'Re: Synthetic subject','lead.u1@example.test',false);
  select * into result from private.record_unattributed_inbound(obs,'review-message-'||p_n,
    'review-thread-'||p_n,'Synthetic ambiguous reply.',false,'Re: Synthetic subject',
    'lead.u1@example.test','linker'||p_slot||'@historical-review-'||p_slot||'.example.test',
    p_at,pg_temp.tid(900),false);
  insert into captures(n,observation_id,message_id,outcome) values(p_n,obs,result.message_id,result.outcome);
end
$fn$;

grant execute on function pg_temp.capture(integer,integer,uuid,timestamptz) to provena_worker;

select ok(exists(select 1 from app.schema_revisions where revision='20261117024949'
  and minimum_runtime_revision='20261117024949'),'historical inbox fields require the updated runtime floor');
select ok(pg_catalog.has_function_privilege('provena_web','private.load_historical_reply_reviews(uuid,uuid,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web','private.review_historical_reply(uuid,uuid,uuid,uuid,uuid,text,text,bigint,uuid,uuid,boolean)','EXECUTE'),'review doors are Member web capabilities');
select ok(not exists(select 1 from pg_catalog.unnest(array['anon','authenticated','service_role','provena_worker','provena_backup','provena_release_operator']) caller(name)
  cross join pg_catalog.unnest(array['private.load_historical_reply_reviews(uuid,uuid,uuid)',
    'private.review_historical_reply(uuid,uuid,uuid,uuid,uuid,text,text,bigint,uuid,uuid,boolean)']) door(signature)
  where pg_catalog.has_function_privilege(caller.name,door.signature,'EXECUTE')),'other runtime roles cannot review');
select ok(not pg_catalog.has_function_privilege('provena_web','private.historical_reply_review_candidates(uuid)','EXECUTE'),'historical candidate evidence is internal');

set local role provena_worker;
select pg_temp.capture(1,1,null,now()+interval '1 second');
select pg_temp.capture(2,1,null,now()+interval '2 seconds');
set local role provena_migrator;
update captures c set conversation_id=m.conversation_id from app.messages m where m.id=c.message_id;
set local role provena_worker;
select * from private.bind_sending_conversation_thread((select conversation_id from captures where n=1),'review-merged',pg_temp.tid(30));
select * from private.bind_sending_conversation_thread((select conversation_id from captures where n=2),'review-merged',pg_temp.tid(30));
set local role provena_migrator;
update captures c set conversation_id=m.conversation_id,lock_version=conversation.triage_lock_version
  from app.messages m join app.conversations conversation on conversation.id=m.conversation_id where m.id=c.message_id;
select is((select count(distinct conversation_id)::integer from captures),1,'protected thread binding merges two ownerless messages');
select is((select sending_domain_id from app.sending_inboxes where id=pg_temp.tid(1007)),pg_temp.tid(1006),'historical mailbox uses the supported provisioned campaign path');
select is((select pg_catalog.jsonb_array_length(private.load_historical_reply_reviews(pg_temp.tid(11),pg_temp.tid(1),conversation_id)->'replies') from captures where n=1),2,'both messages have independent review work');
select is((select pg_catalog.jsonb_array_length(private.load_historical_reply_reviews(pg_temp.tid(11),pg_temp.tid(1),conversation_id)#>'{replies,0,candidates}') from captures where n=1),3,'reader includes terminal and exact successor history');

-- A future claim cannot retroactively own an already-received reply.
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
  channel,contact_method_id,status,provider_connection_id,company_id,sending_inbox_id,enrolled_at,completed_at,idempotency_key)
select pg_temp.tid(6009),campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,
  contact_method_id,'completed_no_response',provider_connection_id,company_id,sending_inbox_id,
  now()+interval '3 seconds',now()+interval '3 seconds','review-future-enrollment'
from app.sequence_enrollments where id=pg_temp.tid(5009);
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,person_id,provider_campaign_id,sequence_enrollment_id,claimed_at)
select sending_inbox_id,company_id,normalized_email,person_id,provider_campaign_id,pg_temp.tid(6009),now()+interval '3 seconds'
from app.sending_address_ownership where sequence_enrollment_id=pg_temp.tid(5009);
select coalesce(pg_catalog.sum(calls),0)::bigint as ownership_calls_before
from pg_catalog.pg_stat_xact_user_functions
where funcid='private.reply_ownership_candidates(uuid,text,text,text)'::pg_catalog.regprocedure
\gset
select is((select count(*)::integer from private.historical_reply_review_candidates((select message_id from captures where n=1))),3,'later ownership is excluded by immutable claim time');
select is(
  (select coalesce(pg_catalog.sum(calls),0)::bigint from pg_catalog.pg_stat_xact_user_functions
    where funcid='private.reply_ownership_candidates(uuid,text,text,text)'::pg_catalog.regprocedure)
    - :'ownership_calls_before'::bigint,
  1::bigint,
  'one reply resolves ownership once despite multiple historical inbox enrollments'
);


set local role provena_web;
select is(private.load_historical_reply_reviews(pg_temp.tid(13),pg_temp.tid(3),(select conversation_id from captures where n=1))->>'outcome','actor_forbidden','revoked Member cannot read reviews');
select is(private.review_historical_reply(pg_temp.tid(13),pg_temp.tid(3),(select conversation_id from captures where n=1),
  (select message_id from captures where n=1),pg_temp.tid(1009),'link',null,0,pg_temp.tid(701),pg_temp.tid(900),false)->>'outcome','actor_forbidden','revoked Member cannot resolve obligations');
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=1),
  (select message_id from captures where n=1),pg_temp.tid(2009),'link',null,(select lock_version from captures where n=1),pg_temp.tid(702),pg_temp.tid(900),false)->>'outcome','candidate_not_eligible','same person in another company is never selectable');
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=1),
  (select message_id from captures where n=1),pg_temp.tid(6009),'link',null,(select lock_version from captures where n=1),pg_temp.tid(703),pg_temp.tid(900),false)->>'outcome','candidate_not_eligible','future ownership is refused by the command');
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=1),
  (select message_id from captures where n=1),pg_temp.tid(1009),'link',null,999,pg_temp.tid(704),pg_temp.tid(900),false)->>'outcome','triage_conflict','stale message review cannot resolve obligations');
select is((select outcome from private.link_unmatched_reply(pg_temp.tid(11),pg_temp.tid(1),
  (select message_id from captures where n=1),(select candidacy_id from ts where slot=1),
  (select lock_version from captures where n=1),pg_temp.tid(705),pg_temp.tid(900),false)),
  'membership_not_eligible','legacy linking cannot silently choose the newest enrollment');
select is((select outcome from private.dismiss_unmatched_reply(pg_temp.tid(11),pg_temp.tid(1),
  (select conversation_id from captures where n=2),(select lock_version from captures where n=2),
  pg_temp.tid(706),pg_temp.tid(900),'Newest reply is not a candidate')),'dismissed','ordinary dismissal resolves only the newest reply');
set local role provena_migrator;
update captures c set lock_version=conversation.triage_lock_version from app.conversations conversation where conversation.id=c.conversation_id;
select is((select count(*)::integer from app.reply_ownership_hold_obligations where resolved_at is null),1,'older obligation survives newest dismissal');
select is((select triage_state from app.conversations where id=(select conversation_id from captures where n=1)),'handled','newest dismissal closes the thread');
select is((select pg_catalog.jsonb_array_length(private.load_historical_reply_reviews(pg_temp.tid(11),pg_temp.tid(1),conversation_id)->'replies') from captures where n=1),1,'older work is still readable on a handled thread');

set local role provena_web;
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=1),
  (select message_id from captures where n=1),pg_temp.tid(1009),'link',null,(select lock_version from captures where n=1),pg_temp.tid(707),pg_temp.tid(900),false)->>'outcome','reviewed','CPL can link an older reply to its exact terminal historical enrollment');
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=1),
  (select message_id from captures where n=1),pg_temp.tid(1009),'link',null,(select lock_version from captures where n=1),pg_temp.tid(707),pg_temp.tid(900),false)->>'wasReplayed','true','lost-response retry replays without touching another message');
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=1),
  (select message_id from captures where n=1),pg_temp.tid(5009),'link',null,(select lock_version from captures where n=1),pg_temp.tid(707),pg_temp.tid(900),false)->>'outcome','idempotency_conflict','retry cannot change selected enrollment');
set local role provena_migrator;
select is((select mapping.sequence_enrollment_id from app.enrollment_conversations mapping join app.messages m on m.conversation_id=mapping.conversation_id where m.id=(select message_id from captures where n=1)),pg_temp.tid(1009),'reply attaches to selected predecessor, not newest enrollment');
select is((select close_outcome from app.conversations c join app.messages m on m.conversation_id=c.id where m.id=(select message_id from captures where n=1)),null::text,'newer message dismissal is not copied onto linked older reply');
select is((select last_inbound_at from app.conversations c join app.messages m on m.conversation_id=c.id where m.id=(select message_id from captures where n=1)),now()+interval '1 second','linked target last inbound comes from selected reply');
select is((select close_outcome from app.conversations where id=(select conversation_id from captures where n=2)),'dismissed','remaining newer thread keeps its own dismissal');
select is((select count(*)::integer from app.reply_ownership_hold_obligations where resolved_at is null),0,'exact decisions resolve all obligations one message at a time');
select is((select count(*)::integer from app.enrollment_holds where cause='reply_ownership_ambiguous' and cleared_at is null),1,'review does not automatically clear the follow-up hold');
select is((select count(*)::integer from app.enrollment_control_transitions where kind='resume'),0,'review never requests automatic Resume');
select ok(exists(select 1 from app.enrollment_holds where sequence_enrollment_id=pg_temp.tid(3009) and cause='replied_on_other_role' and cleared_at is null),'terminal owner late reply stops same-person live work on another mailbox');
select is((select status::text from app.sequence_enrollments where id=pg_temp.tid(1009)),'completed_no_response','late link preserves terminal predecessor disposition');
select ok((select status<>'completed' from app.campaign_memberships where id=pg_temp.tid(1005)),'terminal predecessor does not complete shared successor membership');
select is((select count(*)::integer from app.audit_events where action='triage.historical_reply_reviewed'),1,'link decision has one durable audit despite replay');

-- Exact dismissal of older work remains possible after a newer dismissal.
set local role provena_worker;
select pg_temp.capture(3,1,null,now()+interval '4 seconds');
select pg_temp.capture(4,1,null,now()+interval '5 seconds');
set local role provena_migrator;
update captures c set conversation_id=m.conversation_id from app.messages m where m.id=c.message_id;
set local role provena_worker;
select * from private.bind_sending_conversation_thread((select conversation_id from captures where n=3),'review-second-merged',pg_temp.tid(30));
select * from private.bind_sending_conversation_thread((select conversation_id from captures where n=4),'review-second-merged',pg_temp.tid(30));
set local role provena_migrator;
update captures c set conversation_id=m.conversation_id,lock_version=conversation.triage_lock_version
  from app.messages m join app.conversations conversation on conversation.id=m.conversation_id where m.id=c.message_id;
set local role provena_web;
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=4),
  (select message_id from captures where n=4),null,'dismiss','Newest exact dismissal',(select lock_version from captures where n=4),
  pg_temp.tid(708),pg_temp.tid(900),false)->>'outcome','reviewed','new command dismisses newest while older remains pending');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(private.load_triage_inbox(
  pg_temp.tid(11),pg_temp.tid(1),'all_roles','unmatched',null,null,null,false,null,50)->'rows') row_doc
  where row_doc->>'conversationId'=(select conversation_id::text from captures where n=3)
    and row_doc->>'pendingHistoricalReplyReview'='true'
    and row_doc#>>'{facts,triageState}'='handled'),
  'default inbox keeps handled thread discoverable with an explicit pending historical review');
set local role provena_migrator;
select is((private.load_triage_counts(pg_temp.tid(11),pg_temp.tid(1),'all_roles',null,null,null)#>>'{counts,unmatched}')::integer,
  (select count(*)::integer from app.conversations c where c.status='unmatched' and c.triage_state is not null
    and (c.triage_state<>'handled' or private.historical_reply_review_conversation_is_pending(c.id))),
  'tab count includes pending historical review without reopening the latest reply');

set local role provena_migrator;
update captures c set lock_version=conversation.triage_lock_version from app.conversations conversation where conversation.id=c.conversation_id;
set local role provena_web;
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=3),
  (select message_id from captures where n=3),null,'dismiss','Older reviewed separately',(select lock_version from captures where n=3),pg_temp.tid(709),pg_temp.tid(900),false)->>'outcome','reviewed','exact dismissal resolves older pending reply on handled thread');
set local role provena_migrator;
select is((select count(*)::integer from app.reply_ownership_hold_obligations where resolved_at is null),0,'older exact dismissal resolves only its own remaining obligations');
select is((select triage_state from app.conversations where id=(select conversation_id from captures where n=4)),'handled','latest-first exact dismissal leaves thread handled after older review');
select is((select close_reason_summary from app.conversations where id=(select conversation_id from captures where n=4)),'Newest exact dismissal','older dismissal preserves latest closing reason');
select ok(not exists(select 1 from pg_catalog.jsonb_array_elements(private.load_triage_inbox(
  pg_temp.tid(11),pg_temp.tid(1),'all_roles','unmatched',null,null,null,false,null,50)->'rows') row_doc
  where row_doc->>'conversationId'=(select conversation_id::text from captures where n=3)),
  'handled thread leaves the default inbox after its final pending historical review resolves');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(private.load_triage_inbox(
  pg_temp.tid(11),pg_temp.tid(1),'all_roles','unmatched',null,null,null,true,null,50)->'rows') row_doc
  where row_doc->>'conversationId'=(select conversation_id::text from captures where n=3)
    and not (row_doc ? 'pendingHistoricalReplyReview')),
  'show closed retains the resolved thread without a stale pending-review indicator');


select ok(exists(select 1 from app.triage_edge_cases where reply_message_id=(select message_id from captures where n=3)
  and details_json->>'detail'='Older reviewed separately'),'dismissal note is preserved on the selected message');
select is((select count(*)::integer from app.enrollment_control_transitions where kind='resume'),0,'later review also leaves follow-ups stopped');

set local role provena_worker;
select pg_temp.capture(5,1,null,now()+interval '6 seconds');
set local role provena_migrator;
update captures c set conversation_id=m.conversation_id,lock_version=conversation.triage_lock_version
  from app.messages m join app.conversations conversation on conversation.id=m.conversation_id where m.id=c.message_id;
update app.roles set status='archived',archived_at=now() where id=pg_temp.tid(1001);
set local role provena_web;
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=5),
  (select message_id from captures where n=5),pg_temp.tid(1009),'link',null,(select lock_version from captures where n=5),pg_temp.tid(710),pg_temp.tid(900),false)->>'outcome','owner_inactive','archived historical Role cannot be linked');
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=5),
  (select message_id from captures where n=5),null,'dismiss',pg_catalog.repeat('x',2001),(select lock_version from captures where n=5),pg_temp.tid(711),pg_temp.tid(900),false)->>'outcome','invalid_request','overlong note is refused before resolving');
set local role provena_migrator;
update app.companies set status='archived',archived_at=now() where id=pg_temp.tid(20);
set local role provena_web;
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=5),
  (select message_id from captures where n=5),null,'dismiss',null,(select lock_version from captures where n=5),pg_temp.tid(712),pg_temp.tid(900),false)->>'outcome','owner_inactive','archived Company blocks all review decisions');
set local role provena_migrator;
select ok(exists(select 1 from app.reply_ownership_hold_obligations where message_id=(select message_id from captures where n=5) and resolved_at is null),'all refused decisions leave review obligations intact');
-- Terminal-only ownership still needs exact review without inventing follow-up obligations.
select pg_temp.slot(7,pg_temp.tid(21),1);
update app.sequence_enrollments set status='completed_no_response',completed_at=now() where id=pg_temp.tid(7009);
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
  channel,contact_method_id,status,provider_connection_id,company_id,sending_inbox_id,enrolled_at,completed_at,idempotency_key)
select pg_temp.tid(8009),campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,
  contact_method_id,'completed_no_response',provider_connection_id,company_id,sending_inbox_id,
  now()-interval '1 hour',now(),'terminal-review-second'
from app.sequence_enrollments where id=pg_temp.tid(7009);
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,person_id,provider_campaign_id,sequence_enrollment_id,claimed_at)
select sending_inbox_id,company_id,normalized_email,person_id,provider_campaign_id,pg_temp.tid(8009),now()-interval '1 hour'
from app.sending_address_ownership where sequence_enrollment_id=pg_temp.tid(7009);
update app.provider_campaigns set retired_at=now() where id=pg_temp.tid(7008);
set local role provena_worker;
select pg_temp.capture(6,7,null,now()+interval '7 seconds');
select pg_temp.capture(7,7,null,now()+interval '8 seconds');
set local role provena_migrator;
update captures c set conversation_id=m.conversation_id from app.messages m where m.id=c.message_id;
set local role provena_worker;
select * from private.bind_sending_conversation_thread((select conversation_id from captures where n=6),'review-terminal-merged',pg_temp.tid(30));
select * from private.bind_sending_conversation_thread((select conversation_id from captures where n=7),'review-terminal-merged',pg_temp.tid(30));
set local role provena_migrator;
update captures c set conversation_id=m.conversation_id,lock_version=conversation.triage_lock_version
  from app.messages m join app.conversations conversation on conversation.id=m.conversation_id where m.id=c.message_id;
select is((select count(*)::integer from app.reply_ownership_hold_obligations where message_id in(select message_id from captures where n in(6,7))),0,'terminal owners have no fake live hold obligations');
select is((select pg_catalog.jsonb_array_length(private.load_historical_reply_reviews(pg_temp.tid(11),pg_temp.tid(1),conversation_id)->'replies') from captures where n=6),2,'terminal-only replies are independently reviewable');
select is((select pg_catalog.jsonb_array_length(private.load_historical_reply_reviews(pg_temp.tid(11),pg_temp.tid(1),conversation_id)#>'{replies,0,candidates}') from captures where n=6),2,'retired provider campaign preserves both exact historical choices');
set local role provena_web;
select is((select outcome from private.link_unmatched_reply(pg_temp.tid(11),pg_temp.tid(1),
  (select message_id from captures where n=6),(select candidacy_id from ts where slot=7),
  (select lock_version from captures where n=6),pg_temp.tid(713),pg_temp.tid(900),false)),
  'membership_not_eligible','legacy link cannot guess among terminal owners');
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=7),
  (select message_id from captures where n=7),null,'dismiss','Terminal latest dismissed',(select lock_version from captures where n=7),
  pg_temp.tid(714),pg_temp.tid(900),false)->>'outcome','reviewed','terminal-only latest reply can be explicitly dismissed');
set local role provena_migrator;
update captures c set lock_version=conversation.triage_lock_version from app.conversations conversation where conversation.id=c.conversation_id;
select is((select triage_state from app.conversations where id=(select conversation_id from captures where n=7)),'handled','newest terminal dismissal closes while older review remains');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(private.load_triage_inbox(
  pg_temp.tid(11),pg_temp.tid(1),'all_roles','unmatched',null,null,null,false,null,50)->'rows') row_doc
  where row_doc->>'conversationId'=(select conversation_id::text from captures where n=6)
    and row_doc->>'pendingHistoricalReplyReview'='true'),
  'terminal-only pending history is discoverable without live follow-up obligations');
select is((private.load_triage_badge(pg_temp.tid(11),pg_temp.tid(1))->>'count')::integer,
  (select count(*)::integer from app.conversations c where c.triage_state is not null
    and private.triage_conversation_is_visible(c.id)
    and ((c.status='open' and c.triage_state='unread') or (c.status='unmatched' and c.triage_state<>'handled')
      or private.historical_reply_review_conversation_is_pending(c.id))),
  'navigation badge counts terminal-only pending historical review on handled threads');

select is((select pg_catalog.jsonb_array_length(private.load_historical_reply_reviews(pg_temp.tid(11),pg_temp.tid(1),conversation_id)->'replies') from captures where n=6),1,'terminal dismissal cannot reappear as pending');
set local role provena_web;
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=7),
  (select message_id from captures where n=7),null,'dismiss',null,(select lock_version from captures where n=7),
  pg_temp.tid(715),pg_temp.tid(900),false)->>'outcome','not_pending','second terminal dismissal cannot repeat effects');
select is(private.review_historical_reply(pg_temp.tid(11),pg_temp.tid(1),(select conversation_id from captures where n=6),
  (select message_id from captures where n=6),pg_temp.tid(7009),'link',null,(select lock_version from captures where n=6),
  pg_temp.tid(716),pg_temp.tid(900),false)->>'outcome','reviewed','older terminal-only reply links to the selected enrollment');
set local role provena_migrator;
select is((select close_outcome from app.conversations c join app.messages m on m.conversation_id=c.id where m.id=(select message_id from captures where n=6)),null::text,'terminal-only move does not copy another message dismissal');
select is((select close_reason_summary from app.conversations where id=(select conversation_id from captures where n=7)),'Terminal latest dismissed','terminal-only source preserves newest closing reason');
select is((select status::text from app.sequence_enrollments where id=pg_temp.tid(7009)),'completed_no_response','selected terminal-only owner remains terminal');
select is((select outcome from private.reopen_dismissed_unmatched_reply((select conversation_id from captures where n=7),pg_temp.tid(900))),
  'reopened','operator can explicitly reopen a dismissed historical reply');
select ok(private.historical_reply_review_is_pending((select message_id from captures where n=7)),
  'explicit operator reopen restores exact historical review despite retained dismissal audit');
select * from finish();
rollback;
