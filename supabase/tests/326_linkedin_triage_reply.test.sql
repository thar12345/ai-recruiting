begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261127081400' and minimum_runtime_revision='20261127081300' and release_sha is null),'LinkedIn Triage reply revision recorded on the reply-capture runtime floor');
grant provena_web,provena_worker,provena_release_operator to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32600000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
-- Operator doors run under provena_release_operator, which has no access to the
-- pgTAP extension schema, so only the door call switches role; every
-- assertion runs as the session owner.
create function pg_temp.as_operator(p_statement text) returns jsonb language plpgsql as $f$
declare result_value jsonb;
begin
  execute 'set local role provena_release_operator';
  execute p_statement into result_value;
  execute 'reset role';
  return result_value;
end
$f$;
create temporary table results(name text primary key,result jsonb);
grant select,insert,update on results to provena_migrator,provena_worker,provena_web;
create function pg_temp.message_fact(p_id text,p_time timestamptz,p_marker text default 'ME',p_body text default 'Synthetic managed message') returns jsonb language sql as $f$
 select pg_catalog.jsonb_build_object('messageId',p_id,'occurredAt',pg_catalog.to_char(p_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'direction',case when p_marker='ME' then 'outbound' else 'unknown' end,'senderMarker',p_marker,'body',p_body,'subject',null,'postLink',null,'isInMail',false,'kind','text','providerType',null);
$f$;
create function pg_temp.conversation_fact(p_thread text default 'thread-326') returns jsonb language sql as $f$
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
create function pg_temp.obs(p_message text) returns uuid language sql stable as $f$
 select (result->>p_message)::uuid from results where name='observations';
$f$;
grant execute on function pg_temp.message_fact(text,timestamptz,text,text),pg_temp.conversation_fact(text),pg_temp.thread_payload(jsonb),pg_temp.claim_named(text),pg_temp.settle_thread(text,jsonb),pg_temp.reduce_named(text),pg_temp.r(text),pg_temp.obs(text) to provena_web,provena_worker,provena_migrator;
create function pg_temp.conv() returns uuid language sql stable as $f$
 select (result->>'conversationId')::uuid from results where name='poll';
$f$;
create function pg_temp.reply_state() returns jsonb language sql as $f$
 select private.load_linkedin_triage_reply_state(pg_temp.lid(11),pg_temp.lid(1),pg_temp.conv());
$f$;
create function pg_temp.request_at(p_key integer,p_body text,p_version bigint,p_latest uuid,p_enabled boolean default true) returns jsonb language sql as $f$
 select private.request_linkedin_triage_reply(pg_temp.lid(11),pg_temp.lid(1),pg_temp.conv(),p_version,p_latest,p_body,pg_temp.lid(p_key),pg_temp.lid(990),p_enabled);
$f$;
create function pg_temp.request_now(p_name text,p_key integer,p_body text) returns jsonb language sql as $f$
 insert into results(name,result) select p_name,pg_temp.request_at(p_key,p_body,(current_state->>'lockVersion')::bigint,(current_state->>'latestMessageId')::uuid)
 from (select pg_temp.reply_state() as current_state) page returning result;
$f$;
create function pg_temp.send_id(p_name text) returns uuid language sql stable as $f$
 select (result->>'sendId')::uuid from results where name=p_name;
$f$;
create function pg_temp.claim_send(p_name text,p_send uuid,p_token integer,p_lease integer default 120) returns jsonb language sql as $f$
 insert into results(name,result) values(p_name,private.claim_linkedin_triage_reply(p_send,pg_temp.lid(p_token),p_lease)) returning result;
$f$;
create function pg_temp.mark_send(p_claim text) returns jsonb language sql as $f$
 select private.mark_linkedin_triage_reply_dispatching((result->>'sendId')::uuid,(result->>'claimToken')::uuid,(result->>'claimGeneration')::bigint,pg_catalog.repeat('a',64)) from results where name=p_claim;
$f$;
create function pg_temp.record_send(p_claim text,p_result jsonb) returns jsonb language sql as $f$
 select private.record_linkedin_triage_reply_result((result->>'sendId')::uuid,(result->>'claimToken')::uuid,(result->>'claimGeneration')::bigint,p_result) from results where name=p_claim;
$f$;
create function pg_temp.echo(p_name text,p_send uuid,p_messages jsonb) returns jsonb language sql as $f$
 select private.expedite_linkedin_reply_poll(p_send);
 select pg_temp.claim_named(p_name);
 select pg_temp.settle_thread(p_name,pg_temp.thread_payload(p_messages));
$f$;
grant execute on function pg_temp.conv(),pg_temp.reply_state(),pg_temp.request_at(integer,text,bigint,uuid,boolean),pg_temp.request_now(text,integer,text),pg_temp.send_id(text),
 pg_temp.claim_send(text,uuid,integer,integer),pg_temp.mark_send(text),pg_temp.record_send(text,jsonb),pg_temp.echo(text,uuid,jsonb) to provena_web,provena_worker,provena_migrator;
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin326@example.test','Admission CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Company A','linkedin326-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Company B','linkedin326-b','UTC',pg_temp.lid(11));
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
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub326-a',now(),repeat('1',64)),
(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub326-b',now(),repeat('2',64)),
(pg_temp.lid(93),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(11),'pub326-c',now(),repeat('3',64));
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
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'admission326',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach326-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach326-b',pg_temp.lid(902))),
('attach-c',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(62),'',0,'attach326-c',pg_temp.lid(903)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy326-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy326-b',pg_temp.lid(902))),
('copy-c',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),1,null,'Hello {first_name}','About the role',null,'copy326-c',pg_temp.lid(903)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),
('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32))),
('state-c',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33)));
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(999),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'forbidden326',pg_temp.lid(901))->>'outcome','actor_forbidden','activation requires exact Member identity');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'unreviewed326',pg_temp.lid(901))->>'outcome','review_required','unreviewed copy cannot activate');
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'));
insert into results values
('activate-a',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate326-a',pg_temp.lid(901))),
('activate-b',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'),3,'activate326-b',pg_temp.lid(902))),
('activate-c',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'),3,'activate326-c',pg_temp.lid(903)));
select is((select result->>'outcome' from results where name='activate-a'),'activated','exact reviewed role activated once');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate326-a',pg_temp.lid(901))->>'outcome','replayed','activation replay keeps original durable authority');
set local role provena_worker;
insert into results values('admit-a',private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='admit-a'),'admitted','published no-email candidate admitted atomically');
select is(private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901))->>'enrollmentId',(select result->>'enrollmentId' from results where name='admit-a'),'duplicate admission returns same enrollment');
select is(private.admit_linkedin_candidate(pg_temp.lid(112),pg_temp.lid(902))->>'reason','concurrent_outreach','another role cannot concurrently own outreach');
select is(private.admit_linkedin_candidate(pg_temp.lid(113),pg_temp.lid(903))->>'outcome','admitted','another company remains independent');
select is(private.admit_linkedin_candidate(pg_temp.lid(114),pg_temp.lid(902))->>'outcome','admitted','unused candidate name and sender title are not prerequisites');
reset role;


-- Structure, grants and RLS.
select has_table('app','linkedin_triage_replies','the LinkedIn Triage reply table exists');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_triage_replies'::regclass),'the reply table has row-level security');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies where schemaname='app' and tablename='linkedin_triage_replies' and policyname='backup_select'),1,'backup reads replies through backup_select');
select ok(not pg_catalog.has_table_privilege('provena_web','app.linkedin_triage_replies','SELECT')
  and not pg_catalog.has_table_privilege('provena_worker','app.linkedin_triage_replies','SELECT')
  and pg_catalog.has_table_privilege('provena_backup','app.linkedin_triage_replies','SELECT'),'runtimes never read the reply table directly');
select has_index('app','linkedin_triage_replies','linkedin_triage_replies_one_live_key','one live send per conversation index exists');
select has_index('app','linkedin_triage_replies','linkedin_triage_replies_echo_idx','echo match index exists');
select ok(pg_catalog.has_function_privilege('provena_web','private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web','private.load_linkedin_triage_reply_state(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker','private.load_linkedin_triage_reply_state(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated','private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)','EXECUTE'),
  'the Member doors belong to the web runtime only');
select ok((select bool_and(pg_catalog.has_function_privilege('provena_worker',signature,'EXECUTE') and not pg_catalog.has_function_privilege('provena_web',signature,'EXECUTE')
  and not pg_catalog.has_function_privilege('anon',signature,'EXECUTE'))
  from pg_catalog.unnest(array['private.claim_linkedin_triage_reply(uuid,uuid,integer)','private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint)',
    'private.record_linkedin_triage_reply_result(uuid,uuid,bigint,jsonb)','private.expedite_linkedin_reply_poll(uuid)',
    'private.sweep_linkedin_triage_replies(integer)','private.list_linkedin_triage_replies_due(integer)']) signature),'the worker doors belong to the worker runtime only');
select ok((select bool_and(not pg_catalog.has_function_privilege('provena_worker',signature,'EXECUTE') and not pg_catalog.has_function_privilege('provena_web',signature,'EXECUTE'))
  from pg_catalog.unnest(array['private.linkedin_reply_normalized_body(text)','private.linkedin_manual_reply_authority_is_current(uuid,uuid)',
    'private.linkedin_triage_reply_poll(uuid)','private.linkedin_triage_latest_message(uuid)','private.linkedin_reply_inbound_unreviewed(uuid)',
    'private.linkedin_triage_reply_refusal(uuid,uuid,uuid)','private.create_linkedin_triage_reply_message(uuid,timestamptz,boolean)',
    'private.reconcile_linkedin_reply_echo(uuid,uuid,jsonb)']) signature),'admission, echo and message helpers have no runtime grant');
select ok(pg_catalog.has_function_privilege('provena_worker','private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web','private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb)','EXECUTE'),'the replaced inbox settlement keeps its worker-only grant');

-- A managed thread whose text reply the Member linked into Triage and whose
-- voice note the Member dismissed: nothing inbound is left unreviewed.
set local role provena_migrator;
select ok(not private.linkedin_manual_reply_authority_is_current(null,null),'hiring-manager authority is closed until it is recorded');
select is(private.linkedin_reply_normalized_body(E'  Hi é\r\nthere\r \n'),E'Hi é\nthere','reply text is NFC with LF line ends and trimmed');
select ok(private.linkedin_reply_normalized_body(E'a\tb') is null and private.linkedin_reply_normalized_body(E' \n ') is null
  and private.linkedin_reply_normalized_body(pg_catalog.repeat('x',4001)) is null and private.linkedin_reply_normalized_body(pg_catalog.repeat('x',4000)) is not null,
  'control characters, blank text and more than 4000 characters are refused');
update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=pg_catalog.transaction_timestamp()-interval '10 minutes',actual_sent_at=pg_catalog.transaction_timestamp()-interval '10 minutes'
where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a') and kind='request';
set local role provena_worker;
select is(pg_temp.claim_named('discovery-1')->>'outcome','claimed','confirmed request opens discovery');
select is(private.settle_linkedin_inbox_discovery((pg_temp.r('discovery-1')->>'pollId')::uuid,(pg_temp.r('discovery-1')->>'claimToken')::uuid,1,
 pg_catalog.jsonb_build_object('outcome','observed','conversations',pg_catalog.jsonb_build_array(pg_temp.conversation_fact()),'nextCursor',null,'reportedTotalCount',1,'timeBounds','advisory','absenceProof',false))->>'outcome','persisted','discovery binds the original thread');
select is(pg_temp.claim_named('thread-1')->>'mode','thread','thread read is claimed');
select pg_temp.settle_thread('thread-1',pg_temp.thread_payload(pg_catalog.jsonb_build_array(
  pg_temp.message_fact('managed-1',pg_catalog.transaction_timestamp()-interval '9 minutes'),
  pg_temp.message_fact('reply-1',pg_catalog.transaction_timestamp()-interval '8 minutes','CANDIDATE','I am interested'),
  pg_temp.message_fact('voice-1',pg_catalog.transaction_timestamp()-interval '7 minutes','CANDIDATE',null)||'{"kind":"voice","providerType":"voice_note"}'::jsonb)))->>'outcome';
select pg_temp.reduce_named('reduce-1')->>'outcome';
select pg_temp.reduce_named('reduce-2')->>'outcome';
select pg_temp.reduce_named('reduce-3')->>'outcome';
select is(pg_temp.reduce_named('reduce-4')->>'outcome','idle','every observation is reduced once');
set local role provena_migrator;
insert into results values('observations',(select pg_catalog.jsonb_object_agg(observation.provider_message_id,observation.id) from app.linkedin_message_observations observation
  join app.linkedin_inbox_polls poll on poll.id=observation.poll_id where poll.company_id=pg_temp.lid(21)));
insert into results values('poll',(select pg_catalog.jsonb_build_object('id',poll.id,'enrollmentId',poll.enrollment_id,'conversationId',poll.conversation_id,'historyStartAt',poll.history_start_at)
  from app.linkedin_inbox_polls poll where poll.company_id=pg_temp.lid(21)));
set local role provena_web;
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('reply-1'),'link',(pg_temp.r('poll')->>'enrollmentId')::uuid,null,1,pg_temp.lid(964),pg_temp.lid(961))->>'outcome','resolved','the Member links the text reply into Triage');
select is(private.resolve_linkedin_reply_quarantine(pg_temp.lid(11),pg_temp.lid(1),pg_temp.obs('voice-1'),'dismiss',null,null,1,pg_temp.lid(967),pg_temp.lid(968))->>'outcome','resolved','the Member dismisses the voice note');

-- Reads and request refusals while hiring-manager authority is closed.
insert into results values('state-closed',pg_temp.reply_state());
select is(pg_temp.r('state-closed')->'composer','{"available":false,"refusalCode":"authority_unavailable"}'::jsonb,'every other check passes, so only the missing hiring-manager authority closes the composer');
select is((select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(pg_temp.r('state-closed')) key),
  array['composer','conversationId','latestMessageId','lockVersion','originalSenderName','outcome','sends'],'the state document has its frozen keys');
select ok(pg_temp.r('state-closed')->>'originalSenderName'='Taylor Example' and pg_temp.r('state-closed')->'sends'='[]'::jsonb
  and pg_temp.r('state-closed')->>'latestMessageId' is not null,'the state names the original sender and has no sends yet');
select is(private.load_linkedin_triage_reply_state(pg_temp.lid(11),pg_temp.lid(999),pg_temp.conv())->>'outcome','actor_forbidden','the read requires the exact active Member');
select is(private.load_linkedin_triage_reply_state(pg_temp.lid(11),pg_temp.lid(1),null)->>'outcome','invalid_request','the read requires a conversation');
select is(private.load_linkedin_triage_reply_state(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(4040))->>'outcome','not_found','an unknown conversation is not found');
select is(pg_temp.request_at(700,'Thanks',(pg_temp.r('state-closed')->>'lockVersion')::bigint,(pg_temp.r('state-closed')->>'latestMessageId')::uuid),
  '{"outcome":"refused","refusalCode":"authority_unavailable"}'::jsonb,'the request refuses without hiring-manager authority');
select is(private.request_linkedin_triage_reply(pg_temp.lid(11),pg_temp.lid(999),pg_temp.conv(),0,null,'Thanks',pg_temp.lid(700),pg_temp.lid(990),true)->>'outcome','actor_forbidden','the request requires the exact active Member');
select is(private.request_linkedin_triage_reply(pg_temp.lid(11),pg_temp.lid(1),pg_temp.conv(),0,null,'Thanks',null,pg_temp.lid(990),true)->>'outcome','invalid_request','the request requires an idempotency key');
select is(pg_temp.request_at(700,E'tab\there',0,null)->>'outcome','invalid_body','a control character is refused');
select is(pg_temp.request_at(700,E'  \r\n ',0,null)->>'outcome','invalid_body','blank text is refused');
select is(pg_temp.request_at(700,pg_catalog.repeat('x',4001),0,null)->>'outcome','invalid_body','text over 4000 characters is refused');
select is(pg_temp.request_at(700,'Thanks',(pg_temp.r('state-closed')->>'lockVersion')::bigint+1,(pg_temp.r('state-closed')->>'latestMessageId')::uuid),
  pg_catalog.jsonb_build_object('outcome','lock_conflict','lockVersion',(pg_temp.r('state-closed')->>'lockVersion')::bigint),'a stale Triage version conflicts');
select is(pg_temp.request_at(700,'Thanks',(pg_temp.r('state-closed')->>'lockVersion')::bigint,pg_temp.lid(4041)),
  pg_catalog.jsonb_build_object('outcome','thread_changed','latestMessageId',pg_temp.r('state-closed')->>'latestMessageId'),'a composer that missed a message is refused');
select is(pg_temp.request_at(700,'Thanks',(pg_temp.r('state-closed')->>'lockVersion')::bigint,(pg_temp.r('state-closed')->>'latestMessageId')::uuid,false)->>'outcome','reply_disabled','the runtime gate refuses before admission');

-- Every admission refusal, each alone.
set local role provena_migrator;
savepoint refusal;
update app.conversations set external_thread_id='thread-other' where id=pg_temp.conv();
set local role provena_web;
select is(pg_temp.reply_state()#>>'{composer,refusalCode}','thread_binding_unproven','a thread whose provider binding no longer matches is read-only');
rollback to refusal;
set local role provena_migrator;
update app.linkedin_inbox_polls set hold_reasons=array['message_conflict'] where id=(pg_temp.r('poll')->>'id')::uuid;
set local role provena_web;
select is(pg_temp.reply_state()#>>'{composer,refusalCode}','history_unavailable','terminal history holds block replies');
rollback to refusal;
set local role provena_migrator;
update app.linkedin_sender_accounts set health_checked_at=pg_catalog.clock_timestamp()-interval '31 minutes' where id=pg_temp.lid(61);
set local role provena_web;
select is(pg_temp.request_at(700,'Thanks',(pg_temp.r('state-closed')->>'lockVersion')::bigint,(pg_temp.r('state-closed')->>'latestMessageId')::uuid),
  '{"outcome":"refused","refusalCode":"original_sender_unavailable"}'::jsonb,'a stale health check blocks the original sender and never falls back');
rollback to refusal;
set local role provena_migrator;
insert into app.linkedin_sender_incidents(company_id,sender_account_id,episode,opened_by,owner_member_id) values(pg_temp.lid(21),pg_temp.lid(61),1,'health',pg_temp.lid(11));
set local role provena_web;
select is(pg_temp.reply_state()#>>'{composer,refusalCode}','sender_incident_open','an open sender incident blocks replies');
rollback to refusal;
set local role provena_migrator;
insert into app.company_suppressions(id,company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id)
values(pg_temp.lid(701),pg_temp.lid(21),pg_temp.lid(101),'client_dnc','cpl_manual',true,'member',pg_temp.lid(11));
set local role provena_web;
select is(pg_temp.reply_state()#>>'{composer,refusalCode}','person_suppressed','a suppressed Person cannot be replied to');
rollback to refusal;
set local role provena_migrator;
insert into app.company_suppressions(id,company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id)
values(pg_temp.lid(702),pg_temp.lid(21),null,'client_dnc','cpl_manual',true,'member',pg_temp.lid(11));
insert into app.company_suppression_identifiers(suppression_id,company_id,kind,raw_value,normalized_value)
values(pg_temp.lid(702),pg_temp.lid(21),'linkedin_url','https://www.linkedin.com/in/ada-example/',private.normalize_linkedin_url('https://www.linkedin.com/in/ada-example/'));
set local role provena_web;
select is(pg_temp.reply_state()#>>'{composer,refusalCode}','person_suppressed','a suppressed LinkedIn URL blocks replies');
rollback to refusal;
set local role provena_migrator;
insert into app.linkedin_message_observations(poll_id,provider_connection_id,provider_account_id,provider_message_id,external_thread_id,identity_sha256,payload_sha256,direction,kind,occurred_at,payload_json)
values((pg_temp.r('poll')->>'id')::uuid,pg_temp.lid(41),'501','late-1','thread-326',pg_catalog.encode(pg_catalog.sha256('late-1'::bytea),'hex'),pg_catalog.encode(pg_catalog.sha256('late-1p'::bytea),'hex'),'unknown','text',pg_catalog.transaction_timestamp()-interval '1 minute','{"body":"new"}');
set local role provena_web;
select is(pg_temp.reply_state()#>>'{composer,refusalCode}','inbound_unreviewed','new inbound evidence must be reviewed before replying');
rollback to refusal;
set local role provena_migrator;
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,status,provider_connection_id,idempotency_key,company_id,linkedin_version_id,linkedin_sender_context_id,linkedin_sender_account_id,linkedin_review_id,linkedin_rendering_json,linkedin_profile_url,linkedin_first_eligible_at,linkedin_queue_entered_at,completed_at)
select pg_temp.lid(801),pg_temp.lid(112),null,(select candidacy_id from candidates where slot=2),source.person_id,'linkedin','completed_no_response',source.provider_connection_id,'reply326-contested',source.company_id,state.current_version_id,state.current_sender_context_id,source.linkedin_sender_account_id,state.reviewed_id,
 private.render_linkedin_admission_copy('Hello','About the role',source.linkedin_rendering_json->'inputs'),source.linkedin_profile_url,source.linkedin_first_eligible_at,source.linkedin_queue_entered_at,pg_catalog.transaction_timestamp()
from app.sequence_enrollments source join app.linkedin_sequence_states state on state.campaign_id=pg_temp.lid(72)
where source.id=(pg_temp.r('poll')->>'enrollmentId')::uuid;
insert into app.linkedin_enrollment_actions(id,sequence_enrollment_id,kind,state,provider_attempted_at,actual_sent_at)
values(pg_temp.lid(802),pg_temp.lid(801),'request','confirmed',(pg_temp.r('poll')->>'historyStartAt')::timestamptz+interval '90 seconds',(pg_temp.r('poll')->>'historyStartAt')::timestamptz+interval '90 seconds');
insert into app.linkedin_inbox_polls(enrollment_id,company_id,role_id,candidacy_id,provider_connection_id,sender_account_id,physical_sender_id,provider_account_id,provider_workspace_id,profile_url,first_managed_action_id,history_start_at)
values(pg_temp.lid(801),pg_temp.lid(21),pg_temp.lid(32),(select candidacy_id from candidates where slot=2),pg_temp.lid(41),pg_temp.lid(61),pg_temp.lid(51),'501','123','https://www.linkedin.com/in/ada-example/',pg_temp.lid(802),(pg_temp.r('poll')->>'historyStartAt')::timestamptz+interval '90 seconds');
set local role provena_web;
select is(pg_temp.reply_state()#>>'{composer,refusalCode}','thread_contested','a thread another Role also contacted cannot be confirmed as this Role''s');
rollback to refusal;

-- Authority recorded by an operator: the full path runs. The grant names the
-- original sender within Company A and the authoring Member for manual replies.
reset role;
select is(pg_temp.as_operator($op$select private.record_linkedin_delivery_capability_evidence(pg_temp.lid(41),'123',pg_catalog.repeat('a',64),pg_catalog.repeat('e',64),array['rate_limits'],
  pg_catalog.now()+interval '30 days',pg_temp.lid(11),pg_temp.lid(980),pg_temp.lid(981))$op$)->>'outcome','recorded','manual reply capability evidence recorded');
select is(pg_temp.as_operator($op$select private.authorize_linkedin_delivery('123',pg_temp.lid(51),pg_temp.lid(21),null,array['manual_reply'],array[pg_temp.lid(11)],
  pg_catalog.now()-interval '1 minute',pg_catalog.now()+interval '30 days',pg_catalog.repeat('c',64),pg_temp.lid(11),pg_temp.lid(982),pg_temp.lid(983))$op$)->>'outcome','authorized','manual reply authority granted');
set local role provena_web;
insert into results values('state-0',pg_temp.reply_state());
select is(pg_temp.r('state-0')->'composer','{"available":true,"refusalCode":null}'::jsonb,'the composer opens once every check passes');
-- A late reply to a Role archived through its own command, which also stops the
-- Role's LinkedIn work, can still be answered.
set local role provena_migrator;
savepoint archived_role;
insert into results values('archived-role-id',pg_catalog.to_jsonb((select role_id from app.conversations where id=pg_temp.conv())));
set local role provena_web;
select is((select outcome from private.archive_role(pg_temp.lid(11),pg_temp.lid(1),(pg_temp.r('archived-role-id')#>>'{}')::uuid,pg_temp.lid(995))),
  'archived','the Role is archived through its own command');
select is(pg_temp.reply_state()->'composer','{"available":true,"refusalCode":null}'::jsonb,'an archived Role''s thread keeps its composer open');
select is(pg_temp.request_now('request-archived',730,'A late answer')->>'outcome','queued','an archived Role''s thread queues a reply');
rollback to archived_role;
set local role provena_web;
insert into results values('request-1',pg_temp.request_at(701,E'  Hello Ada,\r\nthanks for replying.  ',(pg_temp.r('state-0')->>'lockVersion')::bigint,(pg_temp.r('state-0')->>'latestMessageId')::uuid));
select ok(pg_temp.r('request-1')->>'outcome'='queued' and pg_temp.r('request-1')->'replayed'='false'::jsonb
  and (pg_temp.r('request-1')->>'lockVersion')::bigint=(pg_temp.r('state-0')->>'lockVersion')::bigint+1,'the reply is queued and moves the Triage version');
select is(pg_temp.request_at(701,E'  Hello Ada,\r\nthanks for replying.  ',(pg_temp.r('state-0')->>'lockVersion')::bigint,(pg_temp.r('state-0')->>'latestMessageId')::uuid),
  pg_temp.r('request-1')||'{"replayed":true}'::jsonb,'a double submit with the same key replays the stored response');
select is(pg_temp.request_at(701,'Something else',(pg_temp.r('state-0')->>'lockVersion')::bigint,(pg_temp.r('state-0')->>'latestMessageId')::uuid)->>'outcome','idempotency_conflict','a key reused for other text conflicts');
select is(pg_temp.request_at(702,'Again',(pg_temp.r('state-0')->>'lockVersion')::bigint,(pg_temp.r('state-0')->>'latestMessageId')::uuid)->>'outcome','lock_conflict','a second composer on the old version conflicts');
select is(pg_temp.request_now('request-dup',702,'Again'),pg_catalog.jsonb_build_object('outcome','send_in_flight','sendId',pg_temp.r('request-1')->>'sendId'),'a fresh composer is refused while the send is live');
select is(pg_temp.reply_state()#>>'{composer,refusalCode}','send_in_flight','the composer is closed while the send is live');
set local role provena_migrator;
select ok((select body_text=E'Hello Ada,\nthanks for replying.' and state='queued' and provider_account_id='501' and provider_workspace_id='123'
  and provider_conversation_id='thread-326' and sender_account_id=pg_temp.lid(61) and physical_sender_id=pg_temp.lid(51) and author_member_id=pg_temp.lid(11)
  and person_id=pg_temp.lid(101) and poll_id=(pg_temp.r('poll')->>'id')::uuid and active_conversation_id=pg_temp.conv()
  and expected_latest_message_id=(pg_temp.r('state-0')->>'latestMessageId')::uuid
  from app.linkedin_triage_replies where id=pg_temp.send_id('request-1')),'the intent freezes normalized text, the original sender account and the existing provider conversation');
select is((select pg_catalog.array_agg(key order by key collate "C") from app.outbox_events event cross join pg_catalog.jsonb_object_keys(event.payload_json) key
  where event.id=(pg_temp.r('request-1')->>'outboxEventId')::uuid and event.event_type='provena/linkedin-reply.send.requested.v1' and event.aggregate_id=pg_temp.send_id('request-1')),
  array['candidacyId','causationId','companyId','correlationId','outboxEventId','recordId','roleId','schemaVersion'],'the outbox event carries identifiers only');
select is((select pg_catalog.count(*)::integer from app.audit_events where action='linkedin.triage_reply_requested' and resource_id=pg_temp.send_id('request-1')),1,'the request is audited once');
select throws_ok(pg_catalog.format('update app.linkedin_triage_replies set body_text=%L where id=%L','Changed',pg_temp.send_id('request-1')),'55000',null,'the intent is frozen');
select throws_ok(pg_catalog.format('update app.linkedin_triage_replies set expected_latest_message_id=null where id=%L',pg_temp.send_id('request-1')),'55000',null,'the message the reply answers is frozen');
select throws_ok(pg_catalog.format('delete from app.linkedin_triage_replies where id=%L',pg_temp.send_id('request-1')),'55000',null,'a send is never deleted');
select throws_ok(pg_catalog.format('update app.linkedin_triage_replies set state=%L,possible_dispatch_at=now() where id=%L','dispatching',pg_temp.send_id('request-1')),'55000',null,'a queued send cannot skip the claim');

-- Worker: claim, possible-dispatch mark, accepted, then the echo confirms it.
set local role provena_worker;
select is(pg_temp.claim_send('claim-bad',pg_temp.send_id('request-1'),801,10),'{"outcome":"invalid_request"}'::jsonb,'a lease outside 30..300 seconds is invalid');
select is(pg_temp.claim_send('claim-missing',pg_temp.lid(4042),801),'{"outcome":"not_found"}'::jsonb,'an unknown send is not found');
select ok(private.list_linkedin_triage_replies_due(10)->>'outcome'='listed','the due list is readable');
select is((select pg_catalog.array_agg(key order by key collate "C") from pg_catalog.jsonb_object_keys(pg_temp.claim_send('claim-1',pg_temp.send_id('request-1'),801)) key),
  array['bodyText','claimGeneration','claimToken','conversationId','correlationId','outcome','providerConnectionId','sendId','senderAccountId','workspaceId'],'the claim has its frozen keys');
select ok(pg_temp.r('claim-1')->>'outcome'='claimed' and pg_temp.r('claim-1')->>'senderAccountId'='501' and pg_temp.r('claim-1')->>'conversationId'='thread-326'
  and pg_temp.r('claim-1')->>'workspaceId'='123' and pg_temp.r('claim-1')->>'bodyText'=E'Hello Ada,\nthanks for replying.' and (pg_temp.r('claim-1')->>'claimGeneration')::integer=1,
  'the claim returns the frozen original account, provider conversation and text');
select is(pg_temp.claim_send('claim-busy',pg_temp.send_id('request-1'),802)->>'outcome','busy','a second claim waits for the live lease');
select is(private.mark_linkedin_triage_reply_dispatching(pg_temp.send_id('request-1'),pg_temp.lid(801),2),'{"outcome":"stale"}'::jsonb,'a wrong generation is fenced out');
select is(pg_temp.mark_send('claim-1'),'{"outcome":"dispatching"}'::jsonb,'admission passes again under the fence and possible dispatch is recorded');
select is(pg_temp.mark_send('claim-1'),'{"outcome":"stale"}'::jsonb,'a second mark is stale');
select is(pg_temp.record_send('claim-1','{"kind":"accepted","extra":1}'),'{"outcome":"invalid_request"}'::jsonb,'a result with unknown fields is invalid');
select is(private.record_linkedin_triage_reply_result(pg_temp.send_id('request-1'),pg_temp.lid(802),1,'{"kind":"accepted"}'),'{"outcome":"stale"}'::jsonb,'a foreign claim token cannot record');
set local role provena_migrator;
select throws_ok(pg_catalog.format('update app.linkedin_triage_replies set possible_dispatch_at=null,state=%L where id=%L','claimed',pg_temp.send_id('request-1')),'55000',null,'possible dispatch can never be cleared or re-claimed');
set local role provena_worker;
select is(pg_temp.record_send('claim-1','{"kind":"accepted"}'),'{"outcome":"recorded","state":"accepted"}'::jsonb,'HeyReach acceptance is recorded');
set local role provena_migrator;
insert into results values('send-1-accepted',(select pg_catalog.to_jsonb(send) from app.linkedin_triage_replies send where id=pg_temp.send_id('request-1')));
select ok((select message.sender_actor_kind='member' and message.sender_member_id=pg_temp.lid(11) and message.direction='outbound' and message.channel='linkedin'
  and message.delivery_status='sent' and message.delivered_at is null and message.body_text=E'Hello Ada,\nthanks for replying.' and message.conversation_id=pg_temp.conv()
  from app.messages message where message.id=(pg_temp.r('send-1-accepted')->>'sent_message_id')::uuid),'acceptance creates the Member-authored message, sent but not yet delivered');
set local role provena_web;
select is(pg_temp.reply_state()->'composer','{"available":true,"refusalCode":null}'::jsonb,'an accepted send no longer blocks the composer');
set local role provena_worker;
select ok(pg_temp.echo('echo-1',pg_temp.send_id('request-1'),pg_catalog.jsonb_build_array(pg_temp.message_fact('echo-1',pg_catalog.clock_timestamp(),'ME',E'Hello Ada,\r\nthanks for replying.')))->>'outcome' in ('persisted','held'),'the inbox read carrying the echo persists');
set local role provena_migrator;
select ok((select send.state='confirmed' and send.sent_message_id=(pg_temp.r('send-1-accepted')->>'sent_message_id')::uuid and send.confirmed_at is not null and send.completed_at is not null
  and send.echo_observation_id=(select id from app.linkedin_message_observations where provider_message_id='echo-1')
  from app.linkedin_triage_replies send where send.id=pg_temp.send_id('request-1')),'the echo confirms the send into the same message');
select ok((select observation.message_id=(pg_temp.r('send-1-accepted')->>'sent_message_id')::uuid from app.linkedin_message_observations observation where observation.provider_message_id='echo-1')
  and (select delivery_status='delivered' and delivered_at is not null from app.messages where id=(pg_temp.r('send-1-accepted')->>'sent_message_id')::uuid),
  'the echo observation links the Member message, now delivered');
select is((select pg_catalog.count(*)::integer from app.messages where conversation_id=pg_temp.conv() and body_text=E'Hello Ada,\nthanks for replying.'),1,'accepted then echo yields exactly one message');
set local role provena_worker;
select is(pg_temp.record_send('claim-1','{"kind":"accepted"}'),'{"outcome":"recorded","state":"confirmed"}'::jsonb,'a replayed record after confirmation is a no-op');

-- Echo first, then the HTTP answer; and an unmatched ME text.
set local role provena_web;
select is(pg_temp.request_now('request-2',703,'Second note')->>'outcome','queued','a second reply queues after the first settles');
set local role provena_worker;
select is(pg_temp.claim_send('claim-2',pg_temp.send_id('request-2'),803)->>'outcome','claimed','the second send is claimed');
select pg_temp.echo('echo-3',pg_temp.send_id('request-2'),pg_catalog.jsonb_build_array(pg_temp.message_fact('echo-3',pg_catalog.clock_timestamp(),'ME','Typed on LinkedIn directly')));
select is(pg_temp.mark_send('claim-2'),'{"outcome":"dispatching"}'::jsonb,'an outbound ME message after the answered one does not refuse dispatch');
select pg_temp.echo('echo-2',pg_temp.send_id('request-2'),pg_catalog.jsonb_build_array(pg_temp.message_fact('echo-2',pg_catalog.clock_timestamp(),'ME','Second note')));
select is(pg_temp.record_send('claim-2','{"kind":"accepted"}'),'{"outcome":"recorded","state":"confirmed"}'::jsonb,'acceptance after the echo leaves the confirmed send alone');
set local role provena_migrator;
select ok((select send.state='confirmed' and message.sender_actor_kind='member' and message.delivery_status='delivered' and message.accepted_at is null
  from app.linkedin_triage_replies send join app.messages message on message.id=send.sent_message_id where send.id=pg_temp.send_id('request-2')),'an echo before acceptance creates the Member message once');
select is((select pg_catalog.count(*)::integer from app.messages where conversation_id=pg_temp.conv() and body_text='Second note'),1,'echo then accepted yields exactly one message');
select ok((select sender_actor_kind='provider' from app.messages where conversation_id=pg_temp.conv() and body_text='Typed on LinkedIn directly'),'ME text matching no send stays a provider message');

-- Equal text: the oldest possible dispatch takes the first echo.
set local role provena_web;
select is(pg_temp.request_now('request-3',704,'Same words')->>'outcome','queued','third send queued');
set local role provena_worker;
select pg_temp.claim_send('claim-3',pg_temp.send_id('request-3'),804);
select pg_temp.mark_send('claim-3');
select is(pg_temp.record_send('claim-3','{"kind":"accepted"}')->>'state','accepted','third send accepted');
set local role provena_web;
select is(pg_temp.request_now('request-4',705,'Same words')->>'outcome','queued','fourth send with equal text queued');
set local role provena_worker;
select pg_temp.claim_send('claim-4',pg_temp.send_id('request-4'),805);
select pg_temp.mark_send('claim-4');
select is(pg_temp.record_send('claim-4','{"kind":"accepted"}')->>'state','accepted','fourth send accepted');
set local role provena_migrator;
savepoint overdue;
alter table app.linkedin_triage_replies disable trigger linkedin_triage_replies_protected;
update app.linkedin_triage_replies set accepted_at=accepted_at-interval '31 minutes' where id=pg_temp.send_id('request-4');
alter table app.linkedin_triage_replies enable trigger linkedin_triage_replies_protected;
update app.linkedin_inbox_polls set last_succeeded_at=pg_catalog.clock_timestamp() where id=(pg_temp.r('poll')->>'id')::uuid;
set local role provena_worker;
select is(private.sweep_linkedin_triage_replies(10)#>'{counts,echoOverdue}','1'::jsonb,'an accepted send with no echo after a later healthy read raises work');
select is(private.sweep_linkedin_triage_replies(10)#>'{counts,echoOverdue}','0'::jsonb,'echo-overdue work is raised once');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.operator_tasks where type='manual_triage' and dedupe_key='linkedin_reply_echo_overdue:'||pg_temp.send_id('request-4')::text),1,'the echo-overdue task names the send');
rollback to overdue;
set local role provena_worker;
select pg_temp.echo('echo-4',pg_temp.send_id('request-3'),pg_catalog.jsonb_build_array(pg_temp.message_fact('echo-4',pg_catalog.clock_timestamp(),'ME','Same words')));
set local role provena_migrator;
select ok((select state='confirmed' from app.linkedin_triage_replies where id=pg_temp.send_id('request-3'))
  and (select state='accepted' from app.linkedin_triage_replies where id=pg_temp.send_id('request-4')),'the first echo confirms the older possible dispatch only');
set local role provena_worker;
select pg_temp.echo('echo-5',pg_temp.send_id('request-4'),pg_catalog.jsonb_build_array(pg_temp.message_fact('echo-5',pg_catalog.clock_timestamp(),'ME','Same words')));
set local role provena_migrator;
select ok((select state='confirmed' from app.linkedin_triage_replies where id=pg_temp.send_id('request-4')),'the second echo confirms the newer send');
select is((select pg_catalog.count(*)::integer from app.messages where conversation_id=pg_temp.conv() and body_text='Same words'),2,'two equal sends yield exactly two messages');

-- A reply answers the message the Member saw. A later Member message does not
-- refuse it; a later inbound message refuses it unsent.
savepoint member_after;
set local role provena_web;
select is(pg_temp.request_now('request-cpl',720,'Answering what I saw')->>'outcome','queued','a reply is queued against the latest message');
set local role provena_worker;
select pg_temp.claim_send('claim-cpl',pg_temp.send_id('request-cpl'),820);
set local role provena_migrator;
insert into app.messages(conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,sender_member_id,body_text,provider_connection_id,delivery_status,sent_at,occurred_at)
select id,company_id,role_id,candidacy_id,pg_temp.lid(101),'linkedin','outbound','member',pg_temp.lid(11),'A colleague wrote meanwhile',provider_connection_id,'sent',pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp()
from app.conversations where id=pg_temp.conv();
set local role provena_worker;
select is(pg_temp.mark_send('claim-cpl'),'{"outcome":"dispatching"}'::jsonb,'a Member message after the answered one does not refuse dispatch');
rollback to member_after;
set local role provena_migrator;
savepoint inbound_after;
set local role provena_web;
select is(pg_temp.request_now('request-stale',721,'Answering an old message')->>'outcome','queued','a reply is queued against the latest message');
set local role provena_worker;
select pg_temp.claim_send('claim-stale',pg_temp.send_id('request-stale'),821);
set local role provena_migrator;
insert into app.messages(conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,sender_person_id,body_text,provider_connection_id,delivery_status,occurred_at)
select id,company_id,role_id,candidacy_id,pg_temp.lid(101),'linkedin','inbound','person',pg_temp.lid(101),'Actually, one more question',provider_connection_id,'delivered',pg_catalog.clock_timestamp()
from app.conversations where id=pg_temp.conv();
set local role provena_worker;
select is(pg_temp.mark_send('claim-stale'),'{"outcome":"refused","code":"thread_changed"}'::jsonb,'an inbound message after the answered one refuses dispatch');
set local role provena_migrator;
select ok((select state='refused' and refusal_code='thread_changed' and possible_dispatch_at is null and completed_at is not null
  from app.linkedin_triage_replies where id=pg_temp.send_id('request-stale')),'a thread_changed refusal is terminal and provably unsent');
rollback to inbound_after;

-- A refusal under the possible-dispatch fence is terminal and provably unsent.
savepoint fenced_refusal;
set local role provena_web;
select is(pg_temp.request_now('request-5',706,'Will be refused')->>'outcome','queued','fifth send queued');
set local role provena_worker;
select pg_temp.claim_send('claim-5',pg_temp.send_id('request-5'),806);
set local role provena_migrator;
insert into app.company_suppressions(id,company_id,person_id,reason,source_type,is_active,created_by_actor_kind,created_by_member_id)
values(pg_temp.lid(703),pg_temp.lid(21),pg_temp.lid(101),'client_dnc','cpl_manual',true,'member',pg_temp.lid(11));
set local role provena_worker;
select is(pg_temp.mark_send('claim-5'),'{"outcome":"refused","code":"person_suppressed"}'::jsonb,'suppression found at the fence refuses');
set local role provena_migrator;
select ok((select state='refused' and refusal_code='person_suppressed' and possible_dispatch_at is null and completed_at is not null and claim_token is null
  from app.linkedin_triage_replies where id=pg_temp.send_id('request-5')),'a fenced refusal never carries a possible-dispatch mark');
rollback to fenced_refusal;

-- Lapsed claims: before the mark they requeue, a day-old queued send expires.
set local role provena_web;
select is(pg_temp.request_now('request-6',707,'Requeued note')->>'outcome','queued','sixth send queued');
set local role provena_worker;
select pg_temp.claim_send('claim-6',pg_temp.send_id('request-6'),807,30);
set local role provena_migrator;
alter table app.linkedin_triage_replies disable trigger linkedin_triage_replies_protected;
update app.linkedin_triage_replies set lease_expires_at=pg_catalog.clock_timestamp()-interval '1 second' where id=pg_temp.send_id('request-6');
alter table app.linkedin_triage_replies enable trigger linkedin_triage_replies_protected;
set local role provena_worker;
select is(private.sweep_linkedin_triage_replies(10)#>'{counts,requeued}','1'::jsonb,'a lapsed claim before the mark is requeued');
select is(pg_temp.claim_send('claim-6b',pg_temp.send_id('request-6'),808)->>'claimGeneration','2','a requeued send is claimed under a new generation');
set local role provena_migrator;
alter table app.linkedin_triage_replies disable trigger linkedin_triage_replies_protected;
update app.linkedin_triage_replies set lease_expires_at=pg_catalog.clock_timestamp()-interval '1 second' where id=pg_temp.send_id('request-6');
alter table app.linkedin_triage_replies enable trigger linkedin_triage_replies_protected;
set local role provena_worker;
select private.sweep_linkedin_triage_replies(10);
set local role provena_migrator;
alter table app.linkedin_triage_replies disable trigger linkedin_triage_replies_protected;
update app.linkedin_triage_replies set created_at=created_at-interval '25 hours' where id=pg_temp.send_id('request-6');
alter table app.linkedin_triage_replies enable trigger linkedin_triage_replies_protected;
set local role provena_worker;
select is(pg_temp.claim_send('claim-6c',pg_temp.send_id('request-6'),809),'{"outcome":"refused","code":"send_expired"}'::jsonb,'a day-old queued send is refused rather than sent late');

-- Ambiguity blocks the conversation until the echo or a day passes.
set local role provena_web;
select is(pg_temp.request_now('request-7',708,'Maybe sent')->>'outcome','queued','seventh send queued');
set local role provena_worker;
select pg_temp.claim_send('claim-7',pg_temp.send_id('request-7'),810);
select pg_temp.mark_send('claim-7');
select is(pg_temp.record_send('claim-7','{"kind":"ambiguous","unknownCode":"provider_timeout"}'),'{"outcome":"recorded","state":"unknown"}'::jsonb,'an ambiguous answer is unknown');
set local role provena_web;
select is(pg_temp.reply_state()#>>'{composer,refusalCode}','send_in_flight','an unknown send blocks new replies');
select is(pg_temp.request_now('request-blocked',709,'Another')->>'outcome','send_in_flight','a new reply is refused while a send may have been sent');
select is((select send->>'unknownCode' from pg_catalog.jsonb_array_elements(pg_temp.reply_state()->'sends') send where send->>'sendId'=pg_temp.send_id('request-7')::text),'provider_timeout','the send list says why it may have been sent');
set local role provena_worker;
select is(private.sweep_linkedin_triage_replies(10)#>'{counts,unresolved}','0'::jsonb,'a fresh unknown send stays unknown');
set local role provena_migrator;
alter table app.linkedin_triage_replies disable trigger linkedin_triage_replies_protected;
update app.linkedin_triage_replies set unknown_at=unknown_at-interval '25 hours' where id=pg_temp.send_id('request-7');
alter table app.linkedin_triage_replies enable trigger linkedin_triage_replies_protected;
set local role provena_worker;
select is(private.sweep_linkedin_triage_replies(10)#>'{counts,unresolved}','1'::jsonb,'a day-old unknown send becomes unresolved');
set local role provena_migrator;
select ok((select state='unresolved' and active_conversation_id is null from app.linkedin_triage_replies where id=pg_temp.send_id('request-7'))
  and exists(select 1 from app.operator_tasks where type='manual_triage' and status='open' and dedupe_key='linkedin_reply_unresolved:'||pg_temp.send_id('request-7')::text),
  'an unresolved send raises manual Triage work and frees the composer');
set local role provena_worker;
select pg_temp.echo('echo-6',pg_temp.send_id('request-7'),pg_catalog.jsonb_build_array(pg_temp.message_fact('echo-6',pg_catalog.clock_timestamp(),'ME','Maybe sent')));
set local role provena_migrator;
select ok((select state='confirmed' and unknown_code='provider_timeout' and sent_message_id is not null from app.linkedin_triage_replies where id=pg_temp.send_id('request-7')),
  'a late echo still confirms an unresolved send and keeps why it was unknown');

-- The sender's message budget is spent: the mark defers the reply unsent to
-- the next Toronto budget day without touching its expiry clock.
savepoint budget_deferral;
set local role provena_migrator;
insert into app.linkedin_sender_action_budgets(physical_sender_id,budget_day,action_kind,cap,manual_reserve,consumed)
values(pg_temp.lid(51),private.linkedin_budget_day(pg_catalog.clock_timestamp()),'message',50,15,50)
on conflict(physical_sender_id,budget_day,action_kind) do update set consumed=50;
set local role provena_web;
select is(pg_temp.request_now('request-9',711,'Over budget')->>'outcome','queued','a reply queues while the budget is spent');
set local role provena_worker;
select pg_temp.claim_send('claim-9',pg_temp.send_id('request-9'),814);
insert into results values('mark-9',pg_temp.mark_send('claim-9'));
select is(pg_temp.r('mark-9')->>'outcome','deferred_budget','a reply over the message cap is deferred, never sent');
set local role provena_migrator;
select is((pg_temp.r('mark-9')->>'retryAt')::timestamptz,private.linkedin_next_budget_day_start(pg_catalog.clock_timestamp()),'it is due again when the next budget day opens');
select ok((select state='queued' and claim_token is null and possible_dispatch_at is null and deferred_until=(pg_temp.r('mark-9')->>'retryAt')::timestamptz
  and created_at=(select created_at from app.linkedin_triage_replies where id=pg_temp.send_id('request-9'))
  from app.linkedin_triage_replies where id=pg_temp.send_id('request-9')),'the deferred reply is queued, unsent, and keeps its original request time for expiry');
select ok(not exists(select 1 from app.linkedin_action_admissions where triage_reply_id=pg_temp.send_id('request-9')),'no reservation is spent for a deferred reply');
set local role provena_worker;
select is(pg_temp.claim_send('claim-9b',pg_temp.send_id('request-9'),815)->>'outcome','busy','a deferred reply is not claimed before the next budget day');
select ok(not exists(select 1 from pg_catalog.jsonb_array_elements(private.list_linkedin_triage_replies_due(100)->'sends') send where send->>'sendId'=pg_temp.send_id('request-9')::text),
  'a deferred reply is not re-emitted');
rollback to budget_deferral;

-- Manual replies ignore the send window and may use the manual reserve that
-- automated messages cannot.
savepoint manual_calendar;
set local role provena_migrator;
do $outside_window$
declare minute_value integer:=extract(hour from pg_catalog.clock_timestamp() at time zone 'America/Toronto')::integer*60+extract(minute from pg_catalog.clock_timestamp() at time zone 'America/Toronto')::integer;
begin
  update app.linkedin_delivery_policy set window_start_minute=case when minute_value<1438 then minute_value+1 else 0 end,
    window_end_minute=case when minute_value<1438 then minute_value+2 else 1 end;
end
$outside_window$;
insert into app.linkedin_sender_action_budgets(physical_sender_id,budget_day,action_kind,cap,manual_reserve,consumed)
values(pg_temp.lid(51),private.linkedin_budget_day(pg_catalog.clock_timestamp()),'message',50,15,35)
on conflict(physical_sender_id,budget_day,action_kind) do update set consumed=greatest(app.linkedin_sender_action_budgets.consumed,35);
select ok(private.linkedin_next_window_slot(pg_catalog.clock_timestamp())>pg_catalog.clock_timestamp(),'the delivery window is closed now');
select ok(not private.linkedin_action_budget_available(pg_temp.lid(51),'message'),'automated messages have reached the manual reserve');
set local role provena_web;
select is(pg_temp.request_now('request-10',712,'Outside the window')->>'outcome','queued','a reply queues outside the window');
set local role provena_worker;
select pg_temp.claim_send('claim-10',pg_temp.send_id('request-10'),816);
select is(pg_temp.mark_send('claim-10'),'{"outcome":"dispatching"}'::jsonb,'a manual reply dispatches outside the window from the manual reserve');
set local role provena_migrator;
select ok(exists(select 1 from app.linkedin_action_admissions where triage_reply_id=pg_temp.send_id('request-10') and source='manual_reply' and action_kind='message'),
  'the manual reply spent one message of the sender''s budget day');
select ok(exists(select 1 from app.linkedin_delivery_effect_admissions where triage_reply_id=pg_temp.send_id('request-10') and effect_kind='manual_reply'),
  'the manual reply recorded which grant admitted it');
rollback to manual_calendar;

-- Deferral never extends the 24-hour expiry measured from the request.
savepoint deferral_expiry;
set local role provena_migrator;
insert into app.linkedin_sender_action_budgets(physical_sender_id,budget_day,action_kind,cap,manual_reserve,consumed)
values(pg_temp.lid(51),private.linkedin_budget_day(pg_catalog.clock_timestamp()),'message',50,15,50)
on conflict(physical_sender_id,budget_day,action_kind) do update set consumed=50;
set local role provena_web;
select is(pg_temp.request_now('request-11',713,'Deferred then expired')->>'outcome','queued','a reply queues while the budget is spent');
set local role provena_worker;
select pg_temp.claim_send('claim-11',pg_temp.send_id('request-11'),817);
select is(pg_temp.mark_send('claim-11')->>'outcome','deferred_budget','the reply is deferred');
set local role provena_migrator;
alter table app.linkedin_triage_replies disable trigger linkedin_triage_replies_protected;
update app.linkedin_triage_replies set created_at=pg_catalog.clock_timestamp()-interval '25 hours' where id=pg_temp.send_id('request-11');
alter table app.linkedin_triage_replies enable trigger linkedin_triage_replies_protected;
set local role provena_worker;
select is(pg_temp.claim_send('claim-11b',pg_temp.send_id('request-11'),818),'{"outcome":"refused","code":"send_expired"}'::jsonb,
  'a deferred reply older than a day is refused as expired, never sent late');
set local role provena_migrator;
select ok((select state='refused' and refusal_code='send_expired' and possible_dispatch_at is null from app.linkedin_triage_replies where id=pg_temp.send_id('request-11')),
  'the expired reply is provably unsent');
rollback to deferral_expiry;

-- A crash after the mark: the lapsed lease settles unknown and the intent is
-- never handed out again.
set local role provena_web;
select is(pg_temp.request_now('request-8',710,'Crashed worker')->>'outcome','queued','eighth send queued');
set local role provena_worker;
select pg_temp.claim_send('claim-8',pg_temp.send_id('request-8'),811,30);
select pg_temp.mark_send('claim-8');
set local role provena_migrator;
alter table app.linkedin_triage_replies disable trigger linkedin_triage_replies_protected;
update app.linkedin_triage_replies set lease_expires_at=pg_catalog.clock_timestamp()-interval '1 second' where id=pg_temp.send_id('request-8');
alter table app.linkedin_triage_replies enable trigger linkedin_triage_replies_protected;
set local role provena_worker;
select is(pg_temp.claim_send('claim-8b',pg_temp.send_id('request-8'),812),'{"outcome":"stale"}'::jsonb,'a lapsed possible dispatch is never reclaimed');
select is(pg_temp.claim_send('claim-8c',pg_temp.send_id('request-8'),813),'{"outcome":"stale"}'::jsonb,'and stays unclaimable');
select is(pg_temp.record_send('claim-8','{"kind":"accepted"}'),'{"outcome":"stale"}'::jsonb,'the crashed worker cannot record after the lapse settled');
set local role provena_migrator;
select ok((select state='unknown' and unknown_code='lease_lapsed' and possible_dispatch_at is not null from app.linkedin_triage_replies where id=pg_temp.send_id('request-8')),
  'the lapsed possible dispatch is unknown');
set local role provena_web;
select is((select send->>'state' from pg_catalog.jsonb_array_elements(pg_temp.reply_state()->'sends') send where send->>'sendId'=pg_temp.send_id('request-8')::text),'unknown','the crashed send is listed as unknown');
select ok(pg_catalog.jsonb_array_length(pg_temp.reply_state()->'sends')=7,'every surviving send is listed');

reset role;
select * from finish();
rollback;
