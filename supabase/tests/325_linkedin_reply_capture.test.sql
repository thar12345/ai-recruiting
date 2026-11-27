begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261126221300' and minimum_runtime_revision='20261126221300' and release_sha is null),'LinkedIn reply capture revision recorded with its own runtime floor');
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32500000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
create temporary table results(name text primary key,result jsonb);
grant select,insert,update on results to provena_migrator,provena_worker,provena_web;
create function pg_temp.message_fact(p_id text,p_time timestamptz,p_marker text default 'ME',p_body text default 'Synthetic managed message') returns jsonb language sql as $f$
 select pg_catalog.jsonb_build_object('messageId',p_id,'occurredAt',pg_catalog.to_char(p_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'direction',case when p_marker='ME' then 'outbound' else 'unknown' end,'senderMarker',p_marker,'body',p_body,'subject',null,'postLink',null,'isInMail',false,'kind','text','providerType',null);
$f$;
create function pg_temp.conversation_fact(p_thread text default 'thread-325') returns jsonb language sql as $f$
 select pg_catalog.jsonb_build_object('conversationId',p_thread,'senderAccountId','501','profileUrl','https://www.linkedin.com/in/ada-example/','lastMessageAt',null,'reportedTotalMessages',1);
$f$;
create function pg_temp.thread_payload(p_messages jsonb) returns jsonb language sql as $f$
 select pg_catalog.jsonb_build_object('conversation',pg_temp.conversation_fact()||pg_catalog.jsonb_build_object('reportedTotalMessages',pg_catalog.jsonb_array_length(p_messages)),
 'messages',p_messages,'sourceMessageCount',pg_catalog.jsonb_array_length(p_messages),'excludedBeforeBoundaryCount',0,'boundaryAmbiguousCount',0,'historyCoverage','reported_count_matches');
$f$;
create function pg_temp.claim_named(p_name text) returns jsonb language sql as $f$
 insert into results(name,result) values(p_name,private.claim_linkedin_inbox_poll('123')) returning result;
$f$;
create function pg_temp.settle_thread(p_name text,p_payload jsonb) returns jsonb language sql as $f$
 select private.settle_linkedin_inbox_thread((result->>'pollId')::uuid,(result->>'claimToken')::uuid,(result->>'generation')::bigint,p_payload) from results where name=p_name;
$f$;
create function pg_temp.reduce_named(p_name text) returns jsonb language sql as $f$
 insert into results(name,result) values(p_name,private.reduce_linkedin_inbound_observation(pg_temp.lid(950))) returning result;
$f$;
create function pg_temp.r(p_name text) returns jsonb language sql stable as $f$
 select result from results where name=p_name;
$f$;
create function pg_temp.reject_control_intent() returns trigger language plpgsql as $f$
begin raise exception using errcode='P0617',message='LinkedIn control inventory incomplete'; end $f$;
create function pg_temp.break_control_intent() returns trigger language plpgsql as $f$
begin raise exception using errcode='XX000',message='Synthetic reduction failure'; end $f$;
create function pg_temp.obs(p_message text) returns uuid language sql stable as $f$
 select (result->>p_message)::uuid from results where name='observations';
$f$;
grant execute on function pg_temp.message_fact(text,timestamptz,text,text),pg_temp.conversation_fact(text),pg_temp.thread_payload(jsonb),pg_temp.claim_named(text),pg_temp.settle_thread(text,jsonb),pg_temp.reduce_named(text),pg_temp.r(text),pg_temp.obs(text) to provena_web,provena_worker,provena_migrator;
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin325@example.test','Admission CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Company A','linkedin325-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Company B','linkedin325-b','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
(pg_temp.lid(31),pg_temp.lid(21),'Role A','active','UTC',pg_temp.lid(11)),
(pg_temp.lid(32),pg_temp.lid(21),'Role B','active','UTC',pg_temp.lid(11)),
(pg_temp.lid(33),pg_temp.lid(22),'Other company','active','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(41),'heyreach','global','global','Synthetic HeyReach','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status)
values(pg_temp.lid(21),pg_temp.lid(41),'123','ready'),(pg_temp.lid(22),pg_temp.lid(41),'124','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url)
values(pg_temp.lid(51),'https://www.linkedin.com/in/manager-a/'),(pg_temp.lid(52),'https://www.linkedin.com/in/manager-b/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(61),pg_temp.lid(21),pg_temp.lid(41),pg_temp.lid(51),'501','Taylor Example',pg_temp.lid(11),now()),
(pg_temp.lid(62),pg_temp.lid(22),pg_temp.lid(41),pg_temp.lid(52),'502','Robin Example',pg_temp.lid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
(pg_temp.lid(71),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(11)),
(pg_temp.lid(72),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(11)),
(pg_temp.lid(73),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values
(pg_temp.lid(81),pg_temp.lid(71),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('1',64)),
(pg_temp.lid(82),pg_temp.lid(72),pg_temp.lid(21),1,1,pg_temp.lid(11),'cpl_edited',repeat('2',64)),
(pg_temp.lid(83),pg_temp.lid(73),pg_temp.lid(22),1,1,pg_temp.lid(11),'cpl_edited',repeat('3',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
select version.id,step.position,step.day_offset,step.subject,'<p>Plain email copy</p>','[]'::jsonb
from app.campaign_versions version cross join (values(1,0,'Hello'),(2,3,null)) step(position,day_offset,subject)
where version.id in (pg_temp.lid(81),pg_temp.lid(82),pg_temp.lid(83));
update app.campaigns set current_version_id=case id when pg_temp.lid(71) then pg_temp.lid(81) when pg_temp.lid(72) then pg_temp.lid(82) else pg_temp.lid(83) end
where id in (pg_temp.lid(71),pg_temp.lid(72),pg_temp.lid(73));
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub325-a',now(),repeat('1',64)),
(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub325-b',now(),repeat('2',64)),
(pg_temp.lid(93),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(11),'pub325-c',now(),repeat('3',64));
insert into app.people(id,full_name) values(pg_temp.lid(101),'Ada Example'),(pg_temp.lid(102),'...');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
values(pg_temp.lid(101),'linkedin_url','https://www.linkedin.com/in/ada-example/','linkedin.com/in/ada-example',true,now(),now()),
(pg_temp.lid(102),'linkedin_url','https://www.linkedin.com/in/no-name/','linkedin.com/in/no-name',true,now(),now());
create temporary table candidates(slot integer primary key,role_id uuid,campaign_id uuid,version_id uuid,batch_id uuid,person_id uuid,candidacy_id uuid,membership_id uuid);
grant select on candidates to provena_web,provena_worker;
insert into candidates(slot,role_id,campaign_id,version_id,batch_id,person_id,membership_id) values
(1,pg_temp.lid(31),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(91),pg_temp.lid(101),pg_temp.lid(111)),
(2,pg_temp.lid(32),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(92),pg_temp.lid(101),pg_temp.lid(112)),
(3,pg_temp.lid(33),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(93),pg_temp.lid(101),pg_temp.lid(113)),
(4,pg_temp.lid(32),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(92),pg_temp.lid(102),pg_temp.lid(114));
update candidates fixture set candidacy_id=opened.candidacy_id from(
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'admission325',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach325-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach325-b',pg_temp.lid(902))),
('attach-c',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(62),'',0,'attach325-c',pg_temp.lid(903)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy325-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy325-b',pg_temp.lid(902))),
('copy-c',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),1,null,'Hello {first_name}','About the role',null,'copy325-c',pg_temp.lid(903)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),
('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32))),
('state-c',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33)));
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(999),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'forbidden325',pg_temp.lid(901))->>'outcome','actor_forbidden','activation requires exact Member identity');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'unreviewed325',pg_temp.lid(901))->>'outcome','review_required','unreviewed copy cannot activate');
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'));
insert into results values
('activate-a',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate325-a',pg_temp.lid(901))),
('activate-b',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'),3,'activate325-b',pg_temp.lid(902))),
('activate-c',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'),3,'activate325-c',pg_temp.lid(903)));
select is((select result->>'outcome' from results where name='activate-a'),'activated','exact reviewed role activated once');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate325-a',pg_temp.lid(901))->>'outcome','replayed','activation replay keeps original durable authority');
set local role provena_worker;
insert into results values('admit-a',private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='admit-a'),'admitted','published no-email candidate admitted atomically');
select is(private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901))->>'enrollmentId',(select result->>'enrollmentId' from results where name='admit-a'),'duplicate admission returns same enrollment');
select is(private.admit_linkedin_candidate(pg_temp.lid(112),pg_temp.lid(902))->>'reason','concurrent_outreach','another role cannot concurrently own outreach');
select is(private.admit_linkedin_candidate(pg_temp.lid(113),pg_temp.lid(903))->>'outcome','admitted','another company remains independent');
select is(private.admit_linkedin_candidate(pg_temp.lid(114),pg_temp.lid(902))->>'outcome','admitted','unused candidate name and sender title are not prerequisites');
reset role;

-- Structure, grants and RLS.
select has_table('app','linkedin_inbound_dispositions','reducer dispositions table exists');
select has_table('app','linkedin_reply_quarantine_resolutions','quarantine resolution receipts table exists');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_inbound_dispositions'::regclass)
  and (select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_reply_quarantine_resolutions'::regclass),'new tables have row-level security');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies where schemaname='app' and tablename in ('linkedin_inbound_dispositions','linkedin_reply_quarantine_resolutions') and policyname='backup_select'),2,'backup reads both tables through backup_select');
select ok(not pg_catalog.has_table_privilege('provena_web','app.linkedin_inbound_dispositions','SELECT')
  and not pg_catalog.has_table_privilege('provena_worker','app.linkedin_reply_quarantine_resolutions','SELECT')
  and pg_catalog.has_table_privilege('provena_backup','app.linkedin_inbound_dispositions','SELECT'),'runtimes never read the tables directly');
select has_index('app','linkedin_inbound_dispositions','linkedin_inbound_dispositions_pending_idx','pending quarantine index covers only unresolved reviews');
select has_index('app','linkedin_inbound_dispositions','linkedin_inbound_dispositions_enrollment_idx','enrollment reply index exists');
select has_index('app','linkedin_message_observations','linkedin_message_observations_received_idx','reducer scan index exists');
select has_index('app','linkedin_inbox_polls','linkedin_inbox_polls_identity_idx','contest lookup index exists');
select ok(pg_catalog.has_function_privilege('provena_web','private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web','private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)','EXECUTE'),'both Submit signatures keep their web-only grants');
select ok(pg_catalog.has_function_privilege('provena_worker','private.reduce_linkedin_inbound_observation(uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.reduce_linkedin_inbound_observation(uuid)','EXECUTE'),'only the worker reduces');
select ok(pg_catalog.has_function_privilege('provena_web','private.load_linkedin_reply_quarantines(uuid,uuid,text,uuid,uuid,integer)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web','private.load_linkedin_reply_quarantine_detail(uuid,uuid,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web','private.resolve_linkedin_reply_quarantine(uuid,uuid,uuid,text,uuid,text,bigint,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.resolve_linkedin_reply_quarantine(uuid,uuid,uuid,text,uuid,text,bigint,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated','private.load_linkedin_reply_quarantine_detail(uuid,uuid,uuid)','EXECUTE'),'quarantine review doors belong to the web runtime only');
select ok(not pg_catalog.has_function_privilege('provena_web','private.capture_linkedin_reply_internal(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.capture_linkedin_reply_internal(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.lock_linkedin_reply_scope(uuid[],uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.load_triage_inbox_without_channel(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.load_triage_thread_without_channel(uuid,uuid,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web','private.load_triage_thread(uuid,uuid,uuid)','EXECUTE'),'internal capture, lock and Email core helpers have no runtime grant');

-- Managed thread with one outbound echo, one text and one voice observation.
-- Ungranted helpers run as their owner, as in 323; the session login holds no EXECUTE.
set local role provena_migrator;
select ok(private.linkedin_inbound_marker_is_proven('CORRESPONDENT') and not private.linkedin_inbound_marker_is_proven('ME') and not private.linkedin_inbound_marker_is_proven('CANDIDATE')
  and not private.linkedin_inbound_marker_is_proven('correspondent') and not private.linkedin_inbound_marker_is_proven(null),'only the exact CORRESPONDENT marker is proven inbound and ME never is');
update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=pg_catalog.transaction_timestamp()-interval '10 minutes',actual_sent_at=pg_catalog.transaction_timestamp()-interval '10 minutes'
where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a') and kind='request';
insert into results values('company-b-before',(select pg_catalog.jsonb_build_object('status',enrollment.status) from app.sequence_enrollments enrollment
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id where membership.id=pg_temp.lid(113)));
set local role provena_worker;
select is(private.reduce_linkedin_inbound_observation(null)->>'outcome','invalid_request','reducer requires a correlation');
select is(private.reduce_linkedin_inbound_observation(pg_temp.lid(950))->>'outcome','idle','no observation means an idle reducer');
select is(pg_temp.claim_named('discovery-1')->>'outcome','claimed','confirmed request opens discovery');
select is(private.settle_linkedin_inbox_discovery((pg_temp.r('discovery-1')->>'pollId')::uuid,(pg_temp.r('discovery-1')->>'claimToken')::uuid,1,
 pg_catalog.jsonb_build_object('outcome','observed','conversations',pg_catalog.jsonb_build_array(pg_temp.conversation_fact()),'nextCursor',null,'reportedTotalCount',1,'timeBounds','advisory','absenceProof',false))->>'outcome','persisted','discovery binds the original thread');
-- The proven CORRESPONDENT marker attributes the recipient's text and voice
-- replies through the reducer without Member review.
savepoint proven_marker;
select is(pg_temp.claim_named('thread-1')->>'mode','thread','thread read is claimed for the proven marker');
select is(pg_temp.settle_thread('thread-1',pg_temp.thread_payload(pg_catalog.jsonb_build_array(
  pg_temp.message_fact('managed-1',pg_catalog.transaction_timestamp()-interval '9 minutes'),
  pg_temp.message_fact('reply-1',pg_catalog.transaction_timestamp()-interval '8 minutes','CORRESPONDENT','I am interested REPLY-BODY-MARKER'),
  pg_temp.message_fact('voice-1',pg_catalog.transaction_timestamp()-interval '7 minutes','CORRESPONDENT',null)||'{"kind":"voice","providerType":"voice_note"}'::jsonb)))->>'outcome','held','a proven incoming marker still holds the poll until it is reduced');
set local role provena_migrator;
insert into results values('observations',(select pg_catalog.jsonb_object_agg(observation.provider_message_id,observation.id) from app.linkedin_message_observations observation
  join app.linkedin_inbox_polls poll on poll.id=observation.poll_id where poll.company_id=pg_temp.lid(21)));
insert into results values('poll',(select pg_catalog.jsonb_build_object('id',poll.id,'enrollmentId',poll.enrollment_id,'conversationId',poll.conversation_id,'historyStartAt',poll.history_start_at)
  from app.linkedin_inbox_polls poll where poll.company_id=pg_temp.lid(21)));
set local role provena_worker;
select pg_temp.reduce_named('proven-1')->>'outcome';
select pg_temp.reduce_named('proven-2')->>'outcome';
select pg_temp.reduce_named('proven-3')->>'outcome';
select is(pg_temp.reduce_named('proven-4')->>'outcome','idle','every proven-marker observation is reduced exactly once');
set local role provena_migrator;
select is((select pg_catalog.jsonb_object_agg(observation.provider_message_id,disposition.disposition||':'||coalesce(disposition.reason_code,'-'))
  from app.linkedin_inbound_dispositions disposition join app.linkedin_message_observations observation on observation.id=disposition.observation_id where disposition.company_id=pg_temp.lid(21)),
  '{"managed-1":"outbound_echo:-","reply-1":"attributed:-","voice-1":"attributed:-"}'::jsonb,
  'CORRESPONDENT text and voice reduce to attributed replies');
select ok((select body_text like 'I am interested%' and sender_actor_kind='person' and conversation_id=(pg_temp.r('poll')->>'conversationId')::uuid
  from app.messages where id=(select message_id from app.linkedin_message_observations where id=pg_temp.obs('reply-1'))),'the attributed text reply is a Person message on the original conversation');
select is((select pg_catalog.count(*)::integer from app.replies reply join app.messages message on message.id=reply.message_id where message.company_id=pg_temp.lid(21) and reply.match_status='matched'),2,'each attributed observation is one matched reply');
select is((select pg_catalog.count(*)::integer from app.reply_classification_handoffs handoff join app.messages message on message.id=handoff.message_id where message.company_id=pg_temp.lid(21) and handoff.state='pending'),2,'each attributed reply has a pending Triage handoff');
select is((select status::text from app.sequence_enrollments where id=(pg_temp.r('poll')->>'enrollmentId')::uuid),'replied','an attributed reply ends the enrollment as replied');
select ok(exists(select 1 from app.linkedin_control_intents where cause='reply' and source_key='reply:'||(pg_temp.r('poll')->>'enrollmentId'))
  and not exists(select 1 from app.linkedin_control_intents where company_id=pg_temp.lid(21) and source_key like 'quarantine:%'),'attribution appends the reply Stop and no quarantine hold');
select ok(not private.linkedin_inbound_is_unsettled((pg_temp.r('poll')->>'enrollmentId')::uuid),'attributed observations no longer hold positive effects');
rollback to savepoint proven_marker;
select is(pg_temp.claim_named('thread-1')->>'mode','thread','thread read is claimed');
select is(pg_temp.settle_thread('thread-1',pg_temp.thread_payload(pg_catalog.jsonb_build_array(
  pg_temp.message_fact('managed-1',pg_catalog.transaction_timestamp()-interval '9 minutes'),
  pg_temp.message_fact('reply-1',pg_catalog.transaction_timestamp()-interval '8 minutes','CANDIDATE','I am interested REPLY-BODY-MARKER'),
  pg_temp.message_fact('voice-1',pg_catalog.transaction_timestamp()-interval '7 minutes','CANDIDATE',null)||'{"kind":"voice","providerType":"voice_note"}'::jsonb)))->>'outcome','held','unknown direction holds the poll');
set local role provena_migrator;
insert into results values('observations',(select pg_catalog.jsonb_object_agg(observation.provider_message_id,observation.id) from app.linkedin_message_observations observation
  join app.linkedin_inbox_polls poll on poll.id=observation.poll_id where poll.company_id=pg_temp.lid(21)));
insert into results values('poll',(select pg_catalog.jsonb_build_object('id',poll.id,'enrollmentId',poll.enrollment_id,'conversationId',poll.conversation_id,'historyStartAt',poll.history_start_at)
  from app.linkedin_inbox_polls poll where poll.company_id=pg_temp.lid(21)));
select ok(private.linkedin_inbound_is_unsettled((pg_temp.r('poll')->>'enrollmentId')::uuid),'a persisted undisposed inbound observation is a positive-effect hold');

-- An incomplete control inventory rolls capture back, holds unsent work and
-- raises operator work without fabricating a Stop intent.
savepoint inventory_incomplete;
select ok((select pg_catalog.count(*)::integer from app.linkedin_enrollment_actions where sequence_enrollment_id=(pg_temp.r('poll')->>'enrollmentId')::uuid and state in ('waiting','ready'))>0,'the fixture still has unsent LinkedIn work');
insert into results values('status-before-incomplete',(select pg_catalog.jsonb_build_object('status',status) from app.sequence_enrollments where id=(pg_temp.r('poll')->>'enrollmentId')::uuid));
create trigger synthetic_intent_failure before insert on app.linkedin_control_intents for each row execute function pg_temp.reject_control_intent();
set local role provena_worker;
select pg_temp.reduce_named('incomplete-1')->>'outcome';
select pg_temp.reduce_named('incomplete-2')->>'outcome';
select pg_temp.reduce_named('incomplete-3')->>'outcome';
select is(pg_temp.reduce_named('incomplete-4')->>'outcome','idle','an incomplete inventory still disposes every observation once');
set local role provena_migrator;
select is((select pg_catalog.jsonb_object_agg(observation.provider_message_id,disposition.disposition||':'||coalesce(disposition.reason_code,'-'))
  from app.linkedin_inbound_dispositions disposition join app.linkedin_message_observations observation on observation.id=disposition.observation_id where disposition.company_id=pg_temp.lid(21)),
  '{"managed-1":"outbound_echo:-","reply-1":"quarantined:control_inventory_incomplete","voice-1":"quarantined:control_inventory_incomplete"}'::jsonb,
  'P0617 records a closed control_inventory_incomplete quarantine');
select is((select pg_catalog.count(*)::integer from app.linkedin_enrollment_actions where sequence_enrollment_id=(pg_temp.r('poll')->>'enrollmentId')::uuid and kind in ('request','message') and state in ('waiting','ready')),0,'P0617 still holds the Person''s unsent LinkedIn work');
select is((select pg_catalog.count(*)::integer from app.linkedin_control_intents where company_id=pg_temp.lid(21) and source_key like 'quarantine:%'),0,'P0617 fabricates no Stop intent');
select is((select pg_catalog.jsonb_build_object('status',status) from app.sequence_enrollments where id=(pg_temp.r('poll')->>'enrollmentId')::uuid),pg_temp.r('status-before-incomplete'),'P0617 rolls the enrollment stop back with the failed controls');
select is((select pg_catalog.count(*)::integer from app.operator_tasks where company_id=pg_temp.lid(21) and type='manual_triage' and status='open' and dedupe_key like 'linkedin_reply_capture_incomplete:%'),2,'each incomplete observation raises one operator task');
select is((select pg_catalog.count(*)::integer from app.messages where company_id=pg_temp.lid(21) and channel='linkedin' and direction='inbound'),0,'P0617 enters nothing into Triage');
select ok(private.linkedin_inbound_is_unsettled((pg_temp.r('poll')->>'enrollmentId')::uuid),'an incomplete-inventory quarantine keeps holding positive effects');
rollback to inventory_incomplete;
set local role provena_migrator;

-- Any other reduction failure is recorded per observation and fails closed,
-- so it can never block later observations.
savepoint reduction_failure;
create trigger synthetic_reduction_failure before insert on app.linkedin_control_intents for each row execute function pg_temp.break_control_intent();
set local role provena_worker;
select pg_temp.reduce_named('failed-1')->>'outcome';
select pg_temp.reduce_named('failed-2')->>'outcome';
select pg_temp.reduce_named('failed-3')->>'outcome';
select is(pg_temp.reduce_named('failed-4')->>'outcome','idle','a failing observation never blocks the rest of the queue');
set local role provena_migrator;
select is((select pg_catalog.jsonb_object_agg(observation.provider_message_id,disposition.disposition||':'||coalesce(disposition.reason_code,'-'))
  from app.linkedin_inbound_dispositions disposition join app.linkedin_message_observations observation on observation.id=disposition.observation_id where disposition.company_id=pg_temp.lid(21)),
  '{"managed-1":"outbound_echo:-","reply-1":"quarantined:reduction_failed","voice-1":"quarantined:reduction_failed"}'::jsonb,
  'an unexpected failure is recorded as a closed reduction_failed quarantine');
select is((select pg_catalog.count(*)::integer from app.linkedin_enrollment_actions where sequence_enrollment_id=(pg_temp.r('poll')->>'enrollmentId')::uuid and kind in ('request','message') and state in ('waiting','ready')),0,'a failed reduction still holds the Person''s unsent LinkedIn work');
select is((select pg_catalog.count(*)::integer from app.operator_tasks where company_id=pg_temp.lid(21) and type='manual_triage' and status='open' and dedupe_key like 'linkedin_reply_reduction_failed:%'),2,'each failed reduction raises one operator task');
select ok((select pg_catalog.bool_and(after_json->>'failureSqlstate'='XX000') from app.audit_events where action='linkedin.inbound_reduced' and resource_id in (pg_temp.obs('reply-1'),pg_temp.obs('voice-1'))),'the failure code is audited, never swallowed');
select ok(private.linkedin_inbound_is_unsettled((pg_temp.r('poll')->>'enrollmentId')::uuid),'a failed reduction keeps holding positive effects');
rollback to reduction_failure;
set local role provena_migrator;

-- A thread the same sender and profile later contacted for another Role is
-- contested: both original enrollments are held and offered, nothing else.
savepoint contested_thread;
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,status,provider_connection_id,idempotency_key,company_id,linkedin_version_id,linkedin_sender_context_id,linkedin_sender_account_id,linkedin_review_id,linkedin_rendering_json,linkedin_profile_url,linkedin_first_eligible_at,linkedin_queue_entered_at,completed_at)
select pg_temp.lid(801),pg_temp.lid(112),null,(select candidacy_id from candidates where slot=2),source.person_id,'linkedin','completed_no_response',source.provider_connection_id,'reply325-contested',source.company_id,state.current_version_id,state.current_sender_context_id,source.linkedin_sender_account_id,state.reviewed_id,
 private.render_linkedin_admission_copy('Hello','About the role',source.linkedin_rendering_json->'inputs'),source.linkedin_profile_url,source.linkedin_first_eligible_at,source.linkedin_queue_entered_at,pg_catalog.transaction_timestamp()
from app.sequence_enrollments source join app.linkedin_sequence_states state on state.campaign_id=pg_temp.lid(72)
where source.id=(pg_temp.r('poll')->>'enrollmentId')::uuid;
insert into app.linkedin_enrollment_actions(id,sequence_enrollment_id,kind,state,provider_attempted_at,actual_sent_at)
values(pg_temp.lid(802),pg_temp.lid(801),'request','confirmed',(select occurred_at from app.linkedin_message_observations where id=pg_temp.obs('reply-1')),(select occurred_at from app.linkedin_message_observations where id=pg_temp.obs('reply-1')));
select ok(not exists(select 1 from app.linkedin_inbox_polls where enrollment_id=pg_temp.lid(801)),'the contesting enrollment has managed contact but no inbox poll yet');
select is(private.linkedin_thread_contest_start((pg_temp.r('poll')->>'id')::uuid),(select occurred_at from app.linkedin_message_observations where id=pg_temp.obs('reply-1')),'the contest starts at the other enrollment''s contact, independent of polls');
select ok(private.linkedin_inbound_is_unsettled(pg_temp.lid(801)),'an undisposed message the contesting enrollment could own holds its positive effects before reduction');
set local role provena_worker;
select pg_temp.reduce_named('contested-1')->>'outcome';
select pg_temp.reduce_named('contested-2')->>'outcome';
select pg_temp.reduce_named('contested-3')->>'outcome';
select is(pg_temp.reduce_named('contested-4')->>'outcome','idle','every contested observation is disposed once');
set local role provena_migrator;
select is((select pg_catalog.jsonb_object_agg(observation.provider_message_id,disposition.disposition||':'||coalesce(disposition.reason_code,'-'))
  from app.linkedin_inbound_dispositions disposition join app.linkedin_message_observations observation on observation.id=disposition.observation_id where disposition.company_id=pg_temp.lid(21)),
  '{"managed-1":"outbound_echo:-","reply-1":"quarantined:thread_contested","voice-1":"quarantined:thread_contested"}'::jsonb,
  'a message at or after the other contact boundary is contested, never attributed automatically');
select is((select pg_catalog.count(distinct sequence_enrollment_id)::integer from app.linkedin_control_intents where source_key='quarantine:'||pg_temp.obs('reply-1')::text),2,'the poll-less contesting enrollment also receives the quarantine Stop');
select ok(private.linkedin_inbound_is_unsettled(pg_temp.lid(801)),'a pending contested quarantine holds the contesting enrollment''s positive effects');
set local role provena_web;
insert into results values('contested-list',private.load_linkedin_reply_quarantines(pg_temp.lid(11),pg_temp.lid(1),'all_roles',pg_temp.lid(21),null,50));
select is((select pg_catalog.jsonb_agg(candidate->>'enrollmentId' order by candidate->>'enrollmentId') from pg_catalog.jsonb_array_elements(pg_temp.r('contested-list')->'rows') row_doc
  cross join pg_catalog.jsonb_array_elements(row_doc->'candidates') candidate where row_doc->>'observationId'=pg_temp.obs('reply-1')::text),
  (select pg_catalog.jsonb_agg(value order by value) from pg_catalog.jsonb_array_elements_text(pg_catalog.jsonb_build_array(pg_temp.r('poll')->>'enrollmentId',pg_temp.lid(801)::text)) value),
  'a contested message offers exactly both original enrollments');
insert into results values('contested-link',private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'link',pg_temp.lid(801),null,1,pg_temp.lid(980),pg_temp.lid(981)));
select is(pg_temp.r('contested-link')->>'outcome','resolved','a Member may link a contested message to the other offered Role');
set local role provena_migrator;
select ok((select message.role_id=pg_temp.lid(32) and conversation.role_id=pg_temp.lid(32) and conversation.id<>(pg_temp.r('poll')->>'conversationId')::uuid
  from app.messages message join app.conversations conversation on conversation.id=message.conversation_id
  where message.id=(select message_id from app.linkedin_message_observations where id=pg_temp.obs('reply-1'))),'the linked reply lands in the chosen Role''s own conversation, never the original Role thread');
rollback to contested_thread;
set local role provena_migrator;

-- The same sender provider account and profile under another Company's own
-- connection is part of the safety set: held, stopped and contesting, but not
-- capturable here, so it is never offered as a link choice.
savepoint cross_company_contest;
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.lid(23),'Company C','linkedin325-c','UTC',pg_temp.lid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.lid(34),pg_temp.lid(23),'Role C','active','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(42),'heyreach','company',pg_temp.lid(23)::text,pg_temp.lid(23),'Synthetic HeyReach C','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values(pg_temp.lid(23),pg_temp.lid(42),'125','ready');
insert into app.linkedin_physical_senders(id,normalized_profile_url) values(pg_temp.lid(53),'https://www.linkedin.com/in/manager-c/');
insert into app.linkedin_sender_accounts(id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
values(pg_temp.lid(63),pg_temp.lid(23),pg_temp.lid(42),pg_temp.lid(53),'501','Casey Example',pg_temp.lid(11),now());
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values(pg_temp.lid(74),pg_temp.lid(23),pg_temp.lid(34),pg_temp.lid(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values(pg_temp.lid(84),pg_temp.lid(74),pg_temp.lid(23),1,1,pg_temp.lid(11),'cpl_edited',repeat('4',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
values(pg_temp.lid(84),1,0,'Hello','<p>Plain email copy</p>','[]'::jsonb),(pg_temp.lid(84),2,3,null,'<p>Plain email copy</p>','[]'::jsonb);
update app.campaigns set current_version_id=pg_temp.lid(84) where id=pg_temp.lid(74);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash) values(pg_temp.lid(94),pg_temp.lid(74),pg_temp.lid(84),pg_temp.lid(11),'pub325-c2',now(),repeat('4',64));
insert into results select 'cross-candidacy',pg_catalog.jsonb_build_object('id',result.candidacy_id) from private.open_candidacy(pg_temp.lid(34),pg_temp.lid(101),'system',null,null,null,null,'admission325',null,now(),null,null) result;
select result.outcome from private.transition_candidate((pg_temp.r('cross-candidacy')->>'id')::uuid,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
values(pg_temp.lid(115),pg_temp.lid(74),pg_temp.lid(84),pg_temp.lid(94),(pg_temp.r('cross-candidacy')->>'id')::uuid,pg_temp.lid(34),pg_temp.lid(101),'linkedin_only',now(),now(),now());
select result.outcome from private.transition_candidate((pg_temp.r('cross-candidacy')->>'id')::uuid,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',pg_temp.lid(115),null,null,now(),null,null,null) result;
-- Company C pins its own reviewed copy and verified sender context through the
-- real doors, then admits the same Person, as Company A did.
set local role provena_web;
insert into results values
('cross-attach',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(23),pg_temp.lid(34),pg_temp.lid(63),'',0,'attach325-cross',pg_temp.lid(904))),
('cross-copy',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(34),1,null,'Hello','About the role',null,'copy325-cross',pg_temp.lid(904)));
insert into results values('cross-state',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(34)));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(34),(pg_temp.r('cross-copy')->>'versionId')::uuid,2,(pg_temp.r('cross-state')#>>'{snapshot,sender,id}')::uuid);
insert into results values('cross-activate',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(34),(pg_temp.r('cross-copy')->>'versionId')::uuid,(pg_temp.r('cross-state')#>>'{snapshot,sender,id}')::uuid,3,'activate325-cross',pg_temp.lid(904)));
select is(pg_temp.r('cross-activate')->>'outcome','activated','Company C activates its own reviewed copy and sender');
set local role provena_worker;
insert into results values('cross-admit',private.admit_linkedin_candidate(pg_temp.lid(115),pg_temp.lid(904)));
select is(pg_temp.r('cross-admit')->>'outcome','admitted','the same Person is admitted independently at Company C');
set local role provena_migrator;
select ok((select enrollment.provider_connection_id=pg_temp.lid(42) and account.provider_account_id='501'
    and pg_catalog.rtrim(enrollment.linkedin_profile_url,'/')||'/'='https://www.linkedin.com/in/ada-example/'
  from app.sequence_enrollments enrollment join app.linkedin_sender_accounts account on account.id=enrollment.linkedin_sender_account_id
  where enrollment.id=(pg_temp.r('cross-admit')->>'enrollmentId')::uuid),'the Company C enrollment shares the sender provider account and profile on its own connection');
update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=(pg_temp.r('poll')->>'historyStartAt')::timestamptz+interval '30 seconds',actual_sent_at=(pg_temp.r('poll')->>'historyStartAt')::timestamptz+interval '30 seconds'
where sequence_enrollment_id=(pg_temp.r('cross-admit')->>'enrollmentId')::uuid and kind='request';
select ok(private.linkedin_inbound_is_unsettled((pg_temp.r('cross-admit')->>'enrollmentId')::uuid),'another Company''s enrollment on the same sender account and profile is held before reduction');
set local role provena_worker;
select pg_temp.reduce_named('cross-1')->>'outcome';
select pg_temp.reduce_named('cross-2')->>'outcome';
select pg_temp.reduce_named('cross-3')->>'outcome';
select is(pg_temp.reduce_named('cross-4')->>'outcome','idle','every cross-Company contested observation is disposed once');
set local role provena_migrator;
select is((select disposition.disposition||':'||disposition.reason_code from app.linkedin_inbound_dispositions disposition where disposition.observation_id=pg_temp.obs('reply-1')),
  'quarantined:thread_contested','a safety-set member on another connection makes the message contested, never attributed');
select ok(exists(select 1 from app.linkedin_control_intents where sequence_enrollment_id=(pg_temp.r('cross-admit')->>'enrollmentId')::uuid and source_key='quarantine:'||pg_temp.obs('reply-1')::text),'the other Company''s enrollment receives the quarantine Stop');
select ok(private.linkedin_inbound_is_unsettled((pg_temp.r('cross-admit')->>'enrollmentId')::uuid),'the other Company''s enrollment stays held while the quarantine is pending');
set local role provena_web;
insert into results values('cross-list',private.load_linkedin_reply_quarantines(pg_temp.lid(11),pg_temp.lid(1),'all_roles',pg_temp.lid(21),null,50));
select is((select row_doc->'candidates' from pg_catalog.jsonb_array_elements(pg_temp.r('cross-list')->'rows') row_doc where row_doc->>'observationId'=pg_temp.obs('reply-1')::text),
  (select pg_catalog.jsonb_agg(choice) from pg_catalog.jsonb_array_elements((select row_doc->'candidates' from pg_catalog.jsonb_array_elements(pg_temp.r('cross-list')->'rows') row_doc where row_doc->>'observationId'=pg_temp.obs('reply-1')::text)) choice
    where choice->>'enrollmentId'<>(pg_temp.r('cross-admit')->>'enrollmentId')),
  'the other connection''s enrollment is never offered as a link choice');
select is(pg_catalog.jsonb_array_length((select row_doc->'candidates' from pg_catalog.jsonb_array_elements(pg_temp.r('cross-list')->'rows') row_doc where row_doc->>'observationId'=pg_temp.obs('reply-1')::text)),1,'only the capturable original enrollment is offered');
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'link',(pg_temp.r('cross-admit')->>'enrollmentId')::uuid,null,1,pg_temp.lid(985),pg_temp.lid(986))->>'outcome','enrollment_not_offered','linking to another connection''s enrollment is refused');
rollback to cross_company_contest;
set local role provena_migrator;
-- Pre-boundary and redacted evidence enter through retained rows only.
insert into app.linkedin_message_observations(poll_id,provider_connection_id,provider_account_id,provider_message_id,external_thread_id,identity_sha256,payload_sha256,direction,kind,occurred_at,payload_json,redacted_at)
values((pg_temp.r('poll')->>'id')::uuid,pg_temp.lid(41),'501','pre-1','thread-325',pg_catalog.encode(pg_catalog.sha256('pre-1'::bytea),'hex'),pg_catalog.encode(pg_catalog.sha256('pre-1p'::bytea),'hex'),'unknown','text',(pg_temp.r('poll')->>'historyStartAt')::timestamptz,'{"body":"old"}',null),
((pg_temp.r('poll')->>'id')::uuid,pg_temp.lid(41),'501','redacted-1','thread-325',pg_catalog.encode(pg_catalog.sha256('redacted-1'::bytea),'hex'),pg_catalog.encode(pg_catalog.sha256('redacted-1p'::bytea),'hex'),'unknown','text',pg_catalog.transaction_timestamp()-interval '6 minutes','{"redacted":true}',pg_catalog.clock_timestamp());
update results set result=(select pg_catalog.jsonb_object_agg(observation.provider_message_id,observation.id) from app.linkedin_message_observations observation
  join app.linkedin_inbox_polls poll on poll.id=observation.poll_id where poll.company_id=pg_temp.lid(21)) where name='observations';
set local role provena_worker;
select pg_temp.reduce_named('reduce-1')->>'outcome';
select pg_temp.reduce_named('reduce-2')->>'outcome';
select pg_temp.reduce_named('reduce-3')->>'outcome';
select pg_temp.reduce_named('reduce-4')->>'outcome';
select pg_temp.reduce_named('reduce-5')->>'outcome';
select is(pg_temp.reduce_named('reduce-6')->>'outcome','idle','every observation is reduced exactly once');
set local role provena_migrator;
select is((select pg_catalog.jsonb_object_agg(observation.provider_message_id,disposition.disposition||':'||coalesce(disposition.reason_code,'-'))
  from app.linkedin_inbound_dispositions disposition join app.linkedin_message_observations observation on observation.id=disposition.observation_id where disposition.company_id=pg_temp.lid(21)),
  '{"managed-1":"outbound_echo:-","pre-1":"pre_boundary_history:-","reply-1":"quarantined:direction_unproven","voice-1":"quarantined:direction_unproven","redacted-1":"quarantined:evidence_redacted"}'::jsonb,
  'ME echoes, pre-boundary history, unproven direction and redacted evidence each reduce to their closed disposition');
select is((select pg_catalog.count(*)::integer from app.messages where company_id=pg_temp.lid(21) and channel='linkedin' and direction='inbound'),0,'quarantine creates no inbound message');
select is((select pg_catalog.count(*)::integer from app.replies reply join app.messages message on message.id=reply.message_id where message.company_id=pg_temp.lid(21)),0,'quarantine creates no reply or Triage handoff');
select ok((select triage_state is null from app.conversations where id=(pg_temp.r('poll')->>'conversationId')::uuid),'quarantine never opens a Triage thread');
select is((select status::text from app.sequence_enrollments where id=(pg_temp.r('poll')->>'enrollmentId')::uuid),'stopping','quarantine stops the candidate enrollment with remote liability');
select is((select pg_catalog.count(*)::integer from app.linkedin_enrollment_actions where sequence_enrollment_id=(pg_temp.r('poll')->>'enrollmentId')::uuid and kind in ('request','message') and state in ('waiting','ready')),0,'quarantine holds waiting and ready LinkedIn work');
select is((select pg_catalog.count(*)::integer from app.linkedin_control_intents where company_id=pg_temp.lid(21) and cause='reply' and source_key like 'quarantine:%' and kind='stop'),3,'each quarantined observation appends its own remote Stop intent');
select is((select pg_catalog.count(*)::integer from app.linkedin_control_intents where company_id=pg_temp.lid(21) and source_key in ('quarantine:'||pg_temp.obs('pre-1')::text,'quarantine:'||pg_temp.obs('managed-1')::text)),0,'outbound echoes and pre-boundary history create no hold');
select is((select pg_catalog.jsonb_build_object('status',enrollment.status) from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id where membership.id=pg_temp.lid(113)),
  pg_temp.r('company-b-before'),'the same Person at another Company is untouched');
select is((select pg_catalog.count(*)::integer from app.operator_tasks where company_id=pg_temp.lid(21) and dedupe_key like 'linkedin_reply_capture_incomplete:%'),0,'a complete inventory raises no operator task');
select ok(private.linkedin_inbound_is_unsettled((pg_temp.r('poll')->>'enrollmentId')::uuid),'a quarantined observation keeps holding positive effects');
select throws_ok(pg_catalog.format('update app.linkedin_inbound_dispositions set disposition=%L where observation_id=%L','attributed',pg_temp.obs('reply-1')),'55000',null,'a disposition cannot be rewritten');
select throws_ok(pg_catalog.format('delete from app.linkedin_inbound_dispositions where observation_id=%L',pg_temp.obs('reply-1')),'55000',null,'a disposition cannot be deleted');
select throws_ok(pg_catalog.format('update app.linkedin_inbound_dispositions set review_version=2 where observation_id=%L',pg_temp.obs('managed-1')),'55000',null,'only a pending quarantine review version may advance');

-- Member review reads.
set local role provena_web;
insert into results values
('list-all',private.load_linkedin_reply_quarantines(pg_temp.lid(11),pg_temp.lid(1),'all_roles',null,null,50)),
('list-mine',private.load_linkedin_reply_quarantines(pg_temp.lid(11),pg_temp.lid(1),'my_roles',null,null,50)),
('list-one',private.load_linkedin_reply_quarantines(pg_temp.lid(11),pg_temp.lid(1),'all_roles',pg_temp.lid(21),pg_temp.lid(31),1)),
('detail-text',private.load_linkedin_reply_quarantine_detail(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'))),
('detail-voice',private.load_linkedin_reply_quarantine_detail(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('voice-1'))),
('detail-echo',private.load_linkedin_reply_quarantine_detail(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('managed-1'))),
('counts-before',private.load_triage_counts(pg_temp.lid(11),pg_temp.lid(1),'all_roles',pg_temp.lid(21),null,null)),
('badge-before',private.load_triage_badge(pg_temp.lid(11),pg_temp.lid(1)));
select is(private.load_linkedin_reply_quarantines(pg_temp.lid(11),pg_temp.lid(999),'all_roles',null,null,50)->>'outcome','actor_forbidden','quarantine list requires the exact active Member');
select is(private.load_linkedin_reply_quarantines(pg_temp.lid(11),pg_temp.lid(1),'all_roles',null,null,0)->>'outcome','invalid_request','quarantine list bounds its page');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.r('list-all')->'rows') row_doc where row_doc->>'companyId'=pg_temp.lid(21)::text),3,'every pending fixture quarantine is listed');
select is((select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(pg_temp.r('list-all')->'rows'->0) key),
  array['candidateName','candidates','companyId','companyName','contentAvailable','observationId','occurredAt','reasonCode','reducedAt','roleId','roleTitle','version'],'a quarantine row has its frozen keys and no body');
select is((select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(pg_temp.r('list-all')->'rows'->0->'candidates'->0) key),
  array['candidacyId','candidateName','companyId','companyName','enrollmentId','enrollmentStatus','roleId','roleTitle'],'each offered link choice has its frozen keys');
select ok(pg_temp.r('list-all')::text not like '%REPLY-BODY-MARKER%','the list never carries a message body');
select is((select row_doc->'candidates' from pg_catalog.jsonb_array_elements(pg_temp.r('list-all')->'rows') row_doc where row_doc->>'observationId'=pg_temp.obs('reply-1')::text),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('enrollmentId',pg_temp.r('poll')->>'enrollmentId','candidacyId',(select candidacy_id from candidates where slot=1),
    'candidateName','Ada Example','companyId',pg_temp.lid(21),'companyName','Company A','roleId',pg_temp.lid(31),'roleTitle','Role A','enrollmentStatus','stopping')),
  'an uncontested thread offers only its original enrollment');
select is(pg_catalog.jsonb_array_length(pg_temp.r('list-mine')->'rows'),0,'My roles excludes quarantines on Roles the actor does not own');
select ok(pg_catalog.jsonb_array_length(pg_temp.r('list-one')->'rows')=1 and (pg_temp.r('list-one')->>'truncated')::boolean,'a short page reports truncation');
select ok(pg_temp.r('detail-text')->>'outcome'='loaded' and (pg_temp.r('detail-text')->>'contentAvailable')::boolean and pg_temp.r('detail-text')->>'body' like '%REPLY-BODY-MARKER%','the detail door returns retained text');
select is((select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(pg_temp.r('detail-text')) key),
  array['body','candidates','companyId','companyName','contentAvailable','observationId','occurredAt','outcome','reasonCode','roleId','roleTitle','version'],'the detail document has its frozen keys');
select ok(pg_temp.r('detail-text')->>'reasonCode'='direction_unproven' and pg_temp.r('detail-text')->>'roleTitle'='Role A' and pg_temp.r('detail-text')->>'companyName'='Company A','the detail carries reason and original placement');
select is(pg_temp.r('detail-text')->'candidates',(select row_doc->'candidates' from pg_catalog.jsonb_array_elements(pg_temp.r('list-all')->'rows') row_doc where row_doc->>'observationId'=pg_temp.obs('reply-1')::text),
  'the detail offers the same link choices as the list');
select ok(pg_temp.r('detail-voice')->>'outcome'='loaded' and not (pg_temp.r('detail-voice')->>'contentAvailable')::boolean and pg_temp.r('detail-voice')->'body'='null'::jsonb,'voice has no body');
select is(pg_temp.r('detail-echo')->>'outcome','not_found','only pending quarantines have a detail');
select is((pg_temp.r('counts-before')->>'linkedinReviewCount')::integer,3,'counts carry the pending LinkedIn review count');
select ok((pg_temp.r('badge-before')->>'linkedinReviewCount')::integer>=3,'the badge carries the pending LinkedIn review count');

-- Resolution refusals.
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(999),pg_temp.obs('reply-1'),'link',(pg_temp.r('poll')->>'enrollmentId')::uuid,null,1,pg_temp.lid(960),pg_temp.lid(961))->>'outcome','actor_forbidden','resolution requires the exact active Member');
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'link',null,null,1,pg_temp.lid(960),pg_temp.lid(961))->>'outcome','invalid_request','link requires an enrollment');
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'dismiss',(pg_temp.r('poll')->>'enrollmentId')::uuid,null,1,pg_temp.lid(960),pg_temp.lid(961))->>'outcome','invalid_request','dismiss names no enrollment');
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('managed-1'),'dismiss',null,null,1,pg_temp.lid(960),pg_temp.lid(961))->>'outcome','not_found','an echo is not reviewable');
reset role;
set local role provena_migrator;
insert into results values('company-b-enrollment',(select pg_catalog.jsonb_build_object('id',enrollment.id) from app.sequence_enrollments enrollment where enrollment.campaign_membership_id=pg_temp.lid(113)));
set local role provena_web;
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'link',(pg_temp.r('company-b-enrollment')->>'id')::uuid,null,1,pg_temp.lid(962),pg_temp.lid(961))->>'outcome','enrollment_not_offered','a reply never attaches to another Company or Role by Person identity');
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'link',(pg_temp.r('poll')->>'enrollmentId')::uuid,null,2,pg_temp.lid(963),pg_temp.lid(961)),
  '{"outcome":"quarantine_conflict","version":1}'::jsonb,'a stale review version is refused with the current version');

-- Link captures the reply atomically.
insert into results values('link-text',private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'link',(pg_temp.r('poll')->>'enrollmentId')::uuid,null,1,pg_temp.lid(964),pg_temp.lid(961)));
select is(pg_temp.r('link-text'),pg_catalog.jsonb_build_object('outcome','resolved','decision','link','conversationId',pg_temp.r('poll')->>'conversationId','version',2,'replayed',false),'link resolves onto the original thread');
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'link',(pg_temp.r('poll')->>'enrollmentId')::uuid,null,1,pg_temp.lid(964),pg_temp.lid(965)),
  pg_temp.r('link-text')||'{"replayed":true}'::jsonb,'an exact replay returns the stored receipt');
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'dismiss',null,null,1,pg_temp.lid(964),pg_temp.lid(965))->>'outcome','idempotency_conflict','a key reused for another command conflicts');
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'dismiss',null,null,2,pg_temp.lid(966),pg_temp.lid(965))->>'outcome','already_resolved','a resolved quarantine cannot be resolved again');
insert into results values('link-voice',private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('voice-1'),'link',(pg_temp.r('poll')->>'enrollmentId')::uuid,null,1,pg_temp.lid(967),pg_temp.lid(968)));
select is(pg_temp.r('link-voice')->>'outcome','resolved','a non-text observation is linkable');
insert into results values('dismiss-redacted',private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('redacted-1'),'dismiss',null,'  Not the candidate  ',1,pg_temp.lid(969),pg_temp.lid(970)));
select is(pg_temp.r('dismiss-redacted'),'{"outcome":"resolved","decision":"dismiss","conversationId":null,"version":2,"replayed":false}'::jsonb,'dismiss records a receipt and captures nothing');

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.messages where company_id=pg_temp.lid(21) and channel='linkedin' and direction='inbound'),2,'each link creates exactly one inbound LinkedIn message');
select ok((select body_text like 'I am interested%' and content_availability='available' and sender_actor_kind='person' and conversation_id=(pg_temp.r('poll')->>'conversationId')::uuid
  from app.messages where id=(select message_id from app.linkedin_message_observations where id=pg_temp.obs('reply-1'))),'the text reply is a Person message on the original conversation');
select ok((select body_text='' and content_availability='unavailable' from app.messages where id=(select message_id from app.linkedin_message_observations where id=pg_temp.obs('voice-1'))),'voice is a content-unavailable reply');
select is((select pg_catalog.count(*)::integer from app.replies reply join app.messages message on message.id=reply.message_id where message.company_id=pg_temp.lid(21) and reply.match_status='matched' and reply.external_thread_id_evidence='thread-325'),2,'each capture is a matched reply with thread evidence');
select is((select pg_catalog.count(*)::integer from app.reply_classification_handoffs handoff join app.messages message on message.id=handoff.message_id where message.company_id=pg_temp.lid(21) and handoff.state='pending'),2,'each capture has a pending Triage handoff');
select is((select pg_catalog.count(*)::integer from app.outbox_events event join app.messages message on message.id=event.aggregate_id where message.company_id=pg_temp.lid(21) and event.event_type='provena/reply.classify.requested.v1'),2,'each capture enqueues the existing classification request');
select is((select triage_state from app.conversations where id=(pg_temp.r('poll')->>'conversationId')::uuid),'unread','the original LinkedIn conversation opens in Triage');
select is((select status::text from app.sequence_enrollments where id=(pg_temp.r('poll')->>'enrollmentId')::uuid),'replied','the captured reply ends the original enrollment as replied');
select ok((select completed_at is not null from app.sequence_enrollments where id=(pg_temp.r('poll')->>'enrollmentId')::uuid)
  and (select status::text from app.campaign_memberships where id=pg_temp.lid(111))='completed','the Email cascade half completes the LinkedIn-only membership and enrollment');
select is((select pg_catalog.count(*)::integer from app.linkedin_enrollment_actions where sequence_enrollment_id=(pg_temp.r('poll')->>'enrollmentId')::uuid and kind in ('request','message') and state in ('waiting','ready')),0,'reply keeps LinkedIn work held');
select ok(exists(select 1 from app.linkedin_control_intents where cause='reply' and source_key='reply:'||(pg_temp.r('poll')->>'enrollmentId')),'the reply cascade appends its own remote Stop intent');
select is((select pg_catalog.jsonb_object_agg(observation_id::text,review_version) from app.linkedin_inbound_dispositions where observation_id in (pg_temp.obs('reply-1'),pg_temp.obs('voice-1'),pg_temp.obs('redacted-1'))),
  pg_catalog.jsonb_build_object(pg_temp.obs('reply-1'),2,pg_temp.obs('voice-1'),2,pg_temp.obs('redacted-1'),2),'resolution advances every review version once');
select is((select note from app.linkedin_reply_quarantine_resolutions where observation_id=pg_temp.obs('redacted-1')),'Not the candidate','dismiss keeps the trimmed note');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='linkedin.reply_quarantine_resolved' and resource_id in (pg_temp.obs('reply-1'),pg_temp.obs('voice-1'),pg_temp.obs('redacted-1'))),3,'every resolution is audited once');
select throws_ok(pg_catalog.format('delete from app.linkedin_reply_quarantine_resolutions where observation_id=%L',pg_temp.obs('redacted-1')),'55000',null,'resolution receipts are append-only');
select is((select pg_catalog.jsonb_build_object('status',enrollment.status) from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id where membership.id=pg_temp.lid(113)),
  pg_temp.r('company-b-before'),'capture never reaches the same Person at another Company');

-- Triage shows a matched thread only once its latest reply leaves pending
-- classification, exactly as for Email.
set local role provena_migrator;
insert into results values('captured',pg_catalog.jsonb_build_object(
  'text',(select message_id from app.linkedin_message_observations where id=pg_temp.obs('reply-1')),
  'voice',(select message_id from app.linkedin_message_observations where id=pg_temp.obs('voice-1'))));
set local role provena_web;
insert into results values('inbox-pending',private.load_triage_inbox(pg_temp.lid(11),pg_temp.lid(1),'all_roles','other',pg_temp.lid(21),null,null,true,null,50));
select ok(not exists(select 1 from pg_catalog.jsonb_array_elements(pg_temp.r('inbox-pending')->'rows') row_doc where row_doc->>'conversationId'=pg_temp.r('poll')->>'conversationId'),
  'a LinkedIn thread whose latest reply awaits classification stays hidden');
set local role provena_worker;
insert into results select 'accept-voice',pg_catalog.to_jsonb(accepted) from private.accept_reply_handoff((pg_temp.r('captured')->>'voice')::uuid,1,true,pg_catalog.now(),pg_temp.lid(973)) accepted;
insert into results select 'accept-text',pg_catalog.to_jsonb(accepted) from private.accept_reply_handoff((pg_temp.r('captured')->>'text')::uuid,1,false,pg_catalog.now(),pg_temp.lid(974)) accepted;
set local role provena_migrator;
select is((select classification_state from app.replies where message_id=(pg_temp.r('captured')->>'voice')::uuid),'awaiting_content','a non-text LinkedIn reply is accepted without classification and stays awaiting content');
select is((select classification_state from app.replies where message_id=(pg_temp.r('captured')->>'text')::uuid),'not_enabled','a text LinkedIn reply follows the existing classifier gate');
select is((select pg_catalog.count(*)::integer from app.reply_classification_jobs where message_id=(pg_temp.r('captured')->>'voice')::uuid),0,'no classification job exists for a content-unavailable reply');

-- Triage and Members read the LinkedIn reply.
set local role provena_web;
insert into results values
('inbox',private.load_triage_inbox(pg_temp.lid(11),pg_temp.lid(1),'all_roles','other',pg_temp.lid(21),null,null,true,null,50)),
('thread',private.load_triage_thread(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('poll')->>'conversationId')::uuid)),
('counts-after',private.load_triage_counts(pg_temp.lid(11),pg_temp.lid(1),'all_roles',pg_temp.lid(21),null,null)),
('facts',private.load_linkedin_member_facts(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),array[pg_temp.lid(111)]));
select ok((select row_doc->>'channel'='linkedin' and row_doc->'senderAddress'='null'::jsonb and row_doc->'receivingMailboxAddress'='null'::jsonb and row_doc->'subject'='null'::jsonb
  and row_doc#>'{facts,providerStopPending}'='false'::jsonb and row_doc->>'roleId'=pg_temp.lid(31)::text
  from pg_catalog.jsonb_array_elements(pg_temp.r('inbox')->'rows') row_doc where row_doc->>'conversationId'=pg_temp.r('poll')->>'conversationId'),'a LinkedIn thread whose latest reply is non-text becomes visible with the channel discriminator and no Email fields');
select ok(pg_temp.r('thread')->>'outcome'='loaded' and pg_temp.r('thread')#>>'{thread,channel}'='linkedin' and pg_temp.r('thread')#>'{thread,actionRow}'='null'::jsonb
  and pg_temp.r('thread')#>'{thread,receivingMailboxAddress}'='null'::jsonb,'the LinkedIn thread has no reply composer or Email addresses');
select is((pg_temp.r('counts-after')->>'linkedinReviewCount')::integer,0,'resolved quarantines leave the review count');
set local role provena_migrator;
select ok(not private.linkedin_inbound_is_unsettled((pg_temp.r('poll')->>'enrollmentId')::uuid)
  and not private.linkedin_reply_inbound_unreviewed((pg_temp.r('poll')->>'id')::uuid),'a resolved quarantine no longer holds positive outreach or blocks a Triage reply');
set local role provena_web;
select ok(pg_temp.r('facts')#>>'{members,0,enrollment,conversationId}'=pg_temp.r('poll')->>'conversationId'
  and pg_temp.r('facts')#>'{members,0,enrollment,replyActivity,count}'='2'::jsonb
  and pg_temp.r('facts')#>>'{members,0,enrollment,repliedAt}' is not null,'Members facts carry the earliest captured reply and its activity');
select is((select outcome from private.request_triage_reply_send(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('poll')->>'conversationId')::uuid,0,pg_temp.lid(971),pg_temp.lid(972),'Thanks',null,true,false)),
  'channel_unsupported','replying to LinkedIn from Triage is refused');
reset role;
savepoint linkedin_submit;
set local role provena_migrator;
insert into app.role_brains(id,role_id) values(pg_temp.lid(941),pg_temp.lid(31));
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
values(pg_temp.lid(942),pg_temp.lid(941),1,'human_edit',1,'linkedin-submit-checksum','{}',pg_temp.lid(11));
update app.role_brains set current_version_id=pg_temp.lid(942),latest_approved_version_id=pg_temp.lid(942) where id=pg_temp.lid(941);
set local role provena_web;
select is((select outcome from private.submit_from_triage(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('poll')->>'conversationId')::uuid,
  (pg_temp.r('thread')#>>'{thread,triageLockVersion}')::bigint,pg_temp.lid(975),pg_temp.lid(976),'Synthetic note',null,false)),
  'submitted','Submit accepts a LinkedIn conversation');
set local role provena_migrator;
select ok((select pg_catalog.count(*)>0 from app.submission_transcript_messages transcript join app.submissions submission on submission.id=transcript.submission_id
    where submission.candidacy_id=(select candidacy_id from app.conversations where id=(pg_temp.r('poll')->>'conversationId')::uuid))
  and not exists(select 1 from app.submission_transcript_messages transcript join app.submissions submission on submission.id=transcript.submission_id
    join app.messages message on message.id=transcript.message_id
    where submission.candidacy_id=(select candidacy_id from app.conversations where id=(pg_temp.r('poll')->>'conversationId')::uuid)
      and message.direction='outbound' and private.slack_transcript_line(message.id)->>'author' is distinct from 'Taylor Example'),
  'a LinkedIn submission freezes the conversation, and the client card names outbound messages after the LinkedIn sender');
reset role;
rollback to linkedin_submit;
set local role provena_web;
select isnt((select outcome from private.submit_from_triage(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('poll')->>'conversationId')::uuid,0,pg_temp.lid(977),pg_temp.lid(976),'Synthetic note',null)),
  'channel_unsupported','the rolling-compatibility Submit no longer refuses a LinkedIn conversation');
select is(pg_temp.r('thread')#>'{thread,ownerActive}','true'::jsonb,'a LinkedIn thread on an active Role and Company reports its owner active');
select ok(exists(select 1 from pg_catalog.jsonb_array_elements(pg_temp.r('thread')#>'{thread,messages}') message where message->>'direction'='outbound')
  and not exists(select 1 from pg_catalog.jsonb_array_elements(pg_temp.r('thread')#>'{thread,messages}') message
    where message->>'direction'='outbound' and (message->>'senderDisplayName') is distinct from 'Taylor Example'),'outbound LinkedIn messages carry the LinkedIn sender''s name, not an unknown sender');
reset role;
savepoint archived_owner;
set local role provena_migrator;
update app.roles set status='archived',archived_at=pg_catalog.transaction_timestamp() where id=pg_temp.lid(31);
set local role provena_web;
insert into results values('thread-archived',private.load_triage_thread(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('poll')->>'conversationId')::uuid));
select ok(pg_temp.r('thread-archived')->>'outcome'='loaded' and pg_temp.r('thread-archived')#>'{thread,ownerActive}'='false'::jsonb,'an archived Role makes the LinkedIn thread owner inactive');
rollback to archived_owner;
set local role provena_web;
select ok(pg_catalog.jsonb_typeof(pg_temp.r('thread')#>'{thread,availability,submission}')='boolean' and pg_temp.r('thread')#>'{thread,submissionInFlight}'='false'::jsonb
  and pg_temp.r('thread')#>'{thread,availability,replySend}'='false'::jsonb
  and pg_temp.r('thread')#>'{thread,availability,unmatchedLinking}'='false'::jsonb,'the LinkedIn thread carries Submit facts but no Email reply send or unmatched linking');

reset role;
select * from finish();
rollback;
