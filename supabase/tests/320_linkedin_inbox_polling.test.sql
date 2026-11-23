begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261122184024'),'managed inbox transport revision recorded');
grant provena_web,provena_worker to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('32000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
insert into auth.users(id) values(pg_temp.lid(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin320@example.test','Admission CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Company A','linkedin320-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Company B','linkedin320-b','UTC',pg_temp.lid(11));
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
values(pg_temp.lid(91),pg_temp.lid(71),pg_temp.lid(81),pg_temp.lid(11),'pub320-a',now(),repeat('1',64)),
(pg_temp.lid(92),pg_temp.lid(72),pg_temp.lid(82),pg_temp.lid(11),'pub320-b',now(),repeat('2',64)),
(pg_temp.lid(93),pg_temp.lid(73),pg_temp.lid(83),pg_temp.lid(11),'pub320-c',now(),repeat('3',64));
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
 select fixture.slot,result.candidacy_id from candidates fixture cross join lateral private.open_candidacy(fixture.role_id,fixture.person_id,'system',null,null,null,null,'admission320',null,now(),null,null) result
) opened where fixture.slot=opened.slot;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'cpl_approved','member',pg_temp.lid(11),null,null,null,'review_action',null,null,null,now(),null,null,null) result;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,enrichment_completed_at,linkedin_only_at)
select membership_id,campaign_id,version_id,batch_id,candidacy_id,role_id,person_id,'linkedin_only',now(),now(),now() from candidates;
select result.outcome from candidates fixture cross join lateral private.transition_candidate(fixture.candidacy_id,'published','member',pg_temp.lid(11),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) result;
set local role provena_web;
create temporary table results(name text primary key,result jsonb);
grant select,insert on results to provena_migrator,provena_worker;
insert into results values
('attach-a',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(31),pg_temp.lid(61),'',0,'attach320-a',pg_temp.lid(901))),
('attach-b',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(21),pg_temp.lid(32),pg_temp.lid(61),'',0,'attach320-b',pg_temp.lid(902))),
('attach-c',private.attach_client_linkedin_sender(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(22),pg_temp.lid(33),pg_temp.lid(62),'',0,'attach320-c',pg_temp.lid(903)));
insert into results values
('copy-a',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),1,null,'Hello {first_name}','About {role_title}',null,'copy320-a',pg_temp.lid(901))),
('copy-b',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),1,null,'Hello','About the role',null,'copy320-b',pg_temp.lid(902))),
('copy-c',private.save_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),1,null,'Hello {first_name}','About the role',null,'copy320-c',pg_temp.lid(903)));
insert into results values('state-a',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31))),
('state-b',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32))),
('state-c',private.load_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33)));
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(999),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'forbidden320',pg_temp.lid(901))->>'outcome','actor_forbidden','activation requires exact Member identity');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),2,'unreviewed320',pg_temp.lid(901))->>'outcome','review_required','unreviewed copy cannot activate');
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'));
select private.review_linkedin_sequence(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),2,(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'));
insert into results values
('activate-a',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate320-a',pg_temp.lid(901))),
('activate-b',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(32),(select(result->>'versionId')::uuid from results where name='copy-b'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-b'),3,'activate320-b',pg_temp.lid(902))),
('activate-c',private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(33),(select(result->>'versionId')::uuid from results where name='copy-c'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-c'),3,'activate320-c',pg_temp.lid(903)));
select is((select result->>'outcome' from results where name='activate-a'),'activated','exact reviewed role activated once');
select is(private.activate_linkedin_role(pg_temp.lid(11),pg_temp.lid(1),pg_temp.lid(31),(select(result->>'versionId')::uuid from results where name='copy-a'),(select(result#>>'{snapshot,sender,id}')::uuid from results where name='state-a'),3,'activate320-a',pg_temp.lid(901))->>'outcome','replayed','activation replay keeps original durable authority');
set local role provena_worker;
insert into results values('admit-a',private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901)));
select is((select result->>'outcome' from results where name='admit-a'),'admitted','published no-email candidate admitted atomically');
select is(private.admit_linkedin_candidate(pg_temp.lid(111),pg_temp.lid(901))->>'enrollmentId',(select result->>'enrollmentId' from results where name='admit-a'),'duplicate admission returns same enrollment');
select is(private.admit_linkedin_candidate(pg_temp.lid(112),pg_temp.lid(902))->>'reason','concurrent_outreach','another role cannot concurrently own outreach');
select is(private.admit_linkedin_candidate(pg_temp.lid(113),pg_temp.lid(903))->>'outcome','admitted','another company remains independent');
select is(private.admit_linkedin_candidate(pg_temp.lid(114),pg_temp.lid(902))->>'outcome','admitted','unused candidate name and sender title are not prerequisites');
reset role;
set local role provena_web;

grant update on results to provena_worker,provena_migrator;
set local role provena_migrator;
create function pg_temp.message_fact(p_id text,p_time timestamptz,p_marker text default 'ME',p_body text default 'Synthetic managed message') returns jsonb language sql as $f$
 select pg_catalog.jsonb_build_object('messageId',p_id,'occurredAt',pg_catalog.to_char(p_time at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'direction',case when p_marker='ME' then 'outbound' else 'unknown' end,'senderMarker',p_marker,'body',p_body,'subject',null,'postLink',null,'isInMail',false,'kind','text','providerType',null);
$f$;
create function pg_temp.conversation_fact(p_thread text default 'thread-320') returns jsonb language sql as $f$
 select pg_catalog.jsonb_build_object('conversationId',p_thread,'senderAccountId','501','profileUrl','https://www.linkedin.com/in/ada-example/','lastMessageAt',null,'reportedTotalMessages',1);
$f$;
create function pg_temp.thread_payload(p_messages jsonb,p_before integer default 0,p_boundary integer default 0,p_gap integer default 0) returns jsonb language sql as $f$
 select pg_catalog.jsonb_build_object('conversation',pg_temp.conversation_fact()||pg_catalog.jsonb_build_object('reportedTotalMessages',pg_catalog.jsonb_array_length(p_messages)+p_before+p_boundary+p_gap),
 'messages',p_messages,'sourceMessageCount',pg_catalog.jsonb_array_length(p_messages)+p_before+p_boundary,'excludedBeforeBoundaryCount',p_before,'boundaryAmbiguousCount',p_boundary,'historyCoverage',case when p_gap=0 then 'reported_count_matches' else 'reported_count_gap' end);
$f$;
create function pg_temp.claim_named(p_name text) returns jsonb language sql as $f$
 insert into results(name,result) values(p_name,private.claim_linkedin_inbox_poll('123')) returning result;
$f$;
create function pg_temp.settle_thread(p_name text,p_payload jsonb) returns jsonb language sql as $f$
 select private.settle_linkedin_inbox_thread((result->>'pollId')::uuid,(result->>'claimToken')::uuid,(result->>'generation')::bigint,p_payload) from results where name=p_name;
$f$;
grant execute on function pg_temp.message_fact(text,timestamptz,text,text),pg_temp.conversation_fact(text),pg_temp.thread_payload(jsonb,integer,integer,integer),pg_temp.claim_named(text),pg_temp.settle_thread(text,jsonb) to provena_worker;
set local role provena_worker;
select is(private.claim_linkedin_inbox_poll('123')->>'outcome','unavailable','queued/accepted intent never opens personal history');
set local role provena_migrator;
update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=pg_catalog.transaction_timestamp()-interval '10 minutes',actual_sent_at=pg_catalog.transaction_timestamp()-interval '10 minutes'
where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a') and kind='request';
set local role provena_worker;
select is(pg_temp.claim_named('discovery-1')->>'outcome','claimed','confirmed actual request opens one frozen discovery scope');
select is((select result->>'profileUrl' from results where name='discovery-1'),'https://www.linkedin.com/in/ada-example/','transport derives its canonical trailing slash from admitted immutable profile');
select is(private.claim_linkedin_inbox_poll('123')->>'outcome','unavailable','one live sender scope claim excludes duplicate reads');
select is(private.settle_linkedin_inbox_discovery((select(result->>'pollId')::uuid from results where name='discovery-1'),pg_temp.lid(999),1,'{}')->>'outcome','stale','wrong claim token cannot settle or move cursor');
savepoint discovery_refusals;
select is(private.settle_linkedin_inbox_discovery((select(result->>'pollId')::uuid from results where name='discovery-1'),(select(result->>'claimToken')::uuid from results where name='discovery-1'),1,
 pg_catalog.jsonb_build_object('outcome','observed','conversations',pg_catalog.jsonb_build_array(pg_temp.conversation_fact()||'{"profileUrl":"https://www.linkedin.com/in/other-person/"}'::jsonb),'nextCursor',null,'reportedTotalCount',1,'timeBounds','advisory','absenceProof',false))->>'outcome','invalid_request','cross-profile discovery cannot bind personal history');
select is(private.settle_linkedin_inbox_discovery((select(result->>'pollId')::uuid from results where name='discovery-1'),(select(result->>'claimToken')::uuid from results where name='discovery-1'),1,
 pg_catalog.jsonb_build_object('outcome','observed','conversations',pg_catalog.jsonb_build_array(pg_temp.conversation_fact()),'nextCursor',pg_catalog.jsonb_build_object('value','opaque-cursor','scopeHash',repeat('0',64)),'reportedTotalCount',1,'timeBounds','advisory','absenceProof',false))->>'outcome','invalid_request','cursor fingerprint must match frozen exact account/profile/window');
select is(private.settle_linkedin_inbox_discovery((select(result->>'pollId')::uuid from results where name='discovery-1'),(select(result->>'claimToken')::uuid from results where name='discovery-1'),1,
 pg_catalog.jsonb_build_object('outcome','observed','conversations',pg_catalog.jsonb_build_array(pg_temp.conversation_fact()),'nextCursor',null,'reportedTotalCount',2,'timeBounds','advisory','absenceProof',false))->>'outcome','held','reported missing thread coverage cannot prove a unique recruiting thread');
set local role provena_migrator;
select is((select count(*)::integer from app.conversations where channel='linkedin'),0,'coverage gap creates no canonical thread binding');
rollback to discovery_refusals;
savepoint discovery_ambiguous;
select is(private.settle_linkedin_inbox_discovery((select(result->>'pollId')::uuid from results where name='discovery-1'),(select(result->>'claimToken')::uuid from results where name='discovery-1'),1,
 pg_catalog.jsonb_build_object('outcome','observed','conversations',pg_catalog.jsonb_build_array(pg_temp.conversation_fact(),pg_temp.conversation_fact('second-thread')),'nextCursor',null,'reportedTotalCount',2,'timeBounds','advisory','absenceProof',false))->>'outcome','held','multiple personal threads are an explicit ambiguity hold');
rollback to discovery_ambiguous;
select is(private.settle_linkedin_inbox_discovery((select(result->>'pollId')::uuid from results where name='discovery-1'),(select(result->>'claimToken')::uuid from results where name='discovery-1'),1,
 pg_catalog.jsonb_build_object('outcome','observed','conversations',pg_catalog.jsonb_build_array(pg_temp.conversation_fact()),'nextCursor',null,'reportedTotalCount',1,'timeBounds','advisory','absenceProof',false))->>'outcome','persisted','one full discovery cycle binds exact canonical original thread');
select is(pg_temp.claim_named('thread-1')->>'mode','thread','next durable read uses bound thread, not broad personal inbox');
select is(pg_temp.settle_thread('thread-1',pg_temp.thread_payload(pg_catalog.jsonb_build_array(pg_temp.message_fact('pre-boundary',pg_catalog.transaction_timestamp()-interval '11 minutes'))))->>'outcome','invalid_request','SQL refuses pre-boundary content even from forged worker payload');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_message_observations),0,'refused personal content leaves no body, ID or hash');
set local role provena_worker;
select is(pg_temp.settle_thread('thread-1',pg_temp.thread_payload(pg_catalog.jsonb_build_array(pg_temp.message_fact('exact-boundary',pg_catalog.transaction_timestamp()-interval '10 minutes'))))->>'outcome','invalid_request','exact-boundary content is not captured');
select is(pg_temp.settle_thread('thread-1',pg_temp.thread_payload(pg_catalog.jsonb_build_array(pg_temp.message_fact('managed-1',pg_catalog.transaction_timestamp()-interval '9 minutes')),2,1))->>'outcome','held','boundary ambiguity is retained without excluded personal content');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_message_observations),1,'only strictly post-boundary observation persisted');
select is((select count(*)::integer from app.messages where channel='linkedin'),1,'ME ordinary text canonicalizes exactly one outbound message');
select is((select count(*)::integer from app.messages where channel='linkedin' and direction='inbound'),0,'polling does not fabricate incoming semantic proof');
select ok((select sender_actor_kind='provider' and sender_member_id is null from app.messages where channel='linkedin'),'ME text without a matching Triage reply stays a provider message');
select is((select count(*)::integer from app.linkedin_triage_replies),0,'no Triage reply exists for unmatched ME text to settle into');
select ok((select boundary_ambiguous from app.linkedin_inbox_polls),'boundary uncertainty never silently clears');
select is((select count(*)::integer from app.replies),0,'polling-only slice does not bypass canonical reply/Triage flow');
select is((select count(*)::integer from app.messages where channel='linkedin' and external_message_id is not null),0,'raw provider message identity is not misrepresented as globally unique');
update app.linkedin_inbox_polls set next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select pg_temp.claim_named('thread-replay');
select is(pg_temp.settle_thread('thread-replay',pg_temp.thread_payload(pg_catalog.jsonb_build_array(pg_temp.message_fact('managed-1',pg_catalog.transaction_timestamp()-interval '9 minutes'))))->>'messagesCreated','0','stable provider message replay never sends or duplicates canonical content');
set local role provena_migrator;
update app.linkedin_inbox_polls set next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select pg_temp.claim_named('unknown-1');
select is(pg_temp.settle_thread('unknown-1',pg_temp.thread_payload(pg_catalog.jsonb_build_array(pg_temp.message_fact('unknown-direction',pg_catalog.transaction_timestamp()-interval '8 minutes','CANDIDATE'))))->>'outcome','held','unproved sender marker remains protected unknown evidence');
set local role provena_migrator;
select is((select count(*)::integer from app.messages where channel='linkedin'),1,'unknown direction cannot become an ordinary message or reply');
select ok((select hold_reasons @> array['direction_unproven','unsupported_message'] from app.linkedin_inbox_polls),'durable uncertainty gates future sending readiness');
update app.linkedin_inbox_polls set next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select pg_temp.claim_named('media-1');
select is(pg_temp.settle_thread('media-1',pg_temp.thread_payload(pg_catalog.jsonb_build_array(pg_temp.message_fact('voice-1',pg_catalog.transaction_timestamp()-interval '7 minutes')||'{"kind":"voice","body":null,"providerType":"voice_note"}'::jsonb)))->>'messagesCreated','0','voice media never becomes an empty plain DM');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_message_observations),3,'unsupported media retained as bounded protected evidence');
update app.linkedin_inbox_polls set next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select pg_temp.claim_named('conflict-1');
select is(pg_temp.settle_thread('conflict-1',pg_temp.thread_payload(pg_catalog.jsonb_build_array(pg_temp.message_fact('managed-1',pg_catalog.transaction_timestamp()-interval '9 minutes','ME','Changed contradictory body'),pg_temp.message_fact('must-not-leak',pg_catalog.transaction_timestamp()-interval '6 minutes'))))->>'outcome','held','same stable identity with contradictory content holds the whole page');
set local role provena_migrator;
select is((select count(*)::integer from app.linkedin_message_observations),3,'conflicting page atomically retains no additional content');
select is((select count(*)::integer from app.messages where channel='linkedin'),1,'canonical first content remains immutable on contradiction');
set local role provena_worker;
select is(private.claim_linkedin_inbox_poll('123')->>'outcome','unavailable','identity contradiction cannot silently keep polling as ready');
reset role;

savepoint stored_slash_profile;
set local role provena_migrator;
-- Restored managed rows can retain the supported slash form without rewriting
-- the original admitted no-slash enrollment or requiring another send.
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,channel,status,provider_connection_id,idempotency_key,company_id,linkedin_version_id,linkedin_sender_context_id,linkedin_sender_account_id,linkedin_review_id,linkedin_rendering_json,linkedin_profile_url,linkedin_first_eligible_at,linkedin_queue_entered_at,completed_at)
select pg_temp.lid(801),pg_temp.lid(112),null,(select candidacy_id from candidates where slot=2),source.person_id,'linkedin','completed_no_response',source.provider_connection_id,'inbox320-stored-slash',source.company_id,state.current_version_id,state.current_sender_context_id,source.linkedin_sender_account_id,state.reviewed_id,
 private.render_linkedin_admission_copy('Hello','About the role',source.linkedin_rendering_json->'inputs'),pg_catalog.rtrim(source.linkedin_profile_url,'/')||'/',source.linkedin_first_eligible_at,source.linkedin_queue_entered_at,pg_catalog.transaction_timestamp()
from app.sequence_enrollments source join app.linkedin_sequence_states state on state.campaign_id=pg_temp.lid(72)
where source.id=(select(result->>'enrollmentId')::uuid from results where name='admit-a');
insert into app.linkedin_enrollment_actions(sequence_enrollment_id,kind,state,provider_attempted_at,actual_sent_at)
values(pg_temp.lid(801),'request','confirmed',pg_catalog.transaction_timestamp()-interval '10 minutes',pg_catalog.transaction_timestamp()-interval '10 minutes');
set local role provena_worker;
select is(pg_temp.claim_named('stored-slash')->>'profileUrl','https://www.linkedin.com/in/ada-example/','supported stored slash profile preserves exact canonical transport scope');
set local role provena_migrator;
select ok(private.linkedin_inbox_scope_is_usable((select(result->>'pollId')::uuid from results where name='stored-slash'),'123'),'scope recheck derives identical transport identity from stored slash form');
select is((select linkedin_profile_url from app.sequence_enrollments where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a')),'https://www.linkedin.com/in/ada-example','transport normalization never rewrites immutable admitted recipient');
rollback to stored_slash_profile;

savepoint retention;
set local role provena_migrator;
insert into app.linkedin_message_observations(id,poll_id,provider_connection_id,provider_account_id,provider_message_id,external_thread_id,identity_sha256,payload_sha256,direction,kind,occurred_at,payload_json,first_received_at,retention_expires_at)
select pg_temp.lid(701),poll.id,poll.provider_connection_id,'501','expired-1',poll.external_thread_id,
 pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array('501'::text,'expired-1'::text)::text,'UTF8')),'hex'),
 pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(fact.value::text,'UTF8')),'hex'),'outbound','text',pg_catalog.date_trunc('milliseconds',pg_catalog.transaction_timestamp()-interval '5 minutes'),fact.value,
 pg_catalog.transaction_timestamp()-interval '31 days',pg_catalog.transaction_timestamp()-interval '1 day'
from app.linkedin_inbox_polls poll cross join lateral(select pg_temp.message_fact('expired-1',pg_catalog.date_trunc('milliseconds',pg_catalog.transaction_timestamp()-interval '5 minutes'))||pg_catalog.jsonb_build_object('occurredAt',private.linkedin_inbox_fact_timestamp(pg_catalog.date_trunc('milliseconds',pg_catalog.transaction_timestamp()-interval '5 minutes'))) as value) fact;
set local role provena_worker;
select is(private.redact_linkedin_inbox_observations(250),1,'thirty-day protected raw content is redacted by bounded worker pass');
set local role provena_migrator;
select is((select payload_json from app.linkedin_message_observations where id=pg_temp.lid(701)),'{"redacted":true}'::jsonb,'expired raw fact is replaced by an explicit redaction marker');
update app.linkedin_inbox_polls set hold_reasons='{}',next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select pg_temp.claim_named('redacted-replay');
select is(pg_temp.settle_thread('redacted-replay',pg_temp.thread_payload(pg_catalog.jsonb_build_array(pg_temp.message_fact('expired-1',pg_catalog.date_trunc('milliseconds',pg_catalog.transaction_timestamp()-interval '5 minutes')))))->>'observationsCreated','0','replay of expired stable identity creates no new content receipt');
set local role provena_migrator;
select is((select payload_json from app.linkedin_message_observations where id=pg_temp.lid(701)),'{"redacted":true}'::jsonb,'replay cannot resurrect redacted raw content');
select is((select count(*)::integer from app.messages where channel='linkedin'),1,'redacted replay does not invent a historical canonical text message');
select throws_ok($q$update app.linkedin_message_observations set payload_json='{"body":"restore forbidden"}'::jsonb,redacted_at=null where id=pg_temp.lid(701)$q$,'55000','Managed message identity is immutable; expired raw content can only be redacted.','raw redaction is irreversible even for trusted updates');
select ok((select not hold_reasons @> array['message_conflict'] from app.linkedin_inbox_polls),'redacted duplicate matches its original normalized fingerprint');
rollback to retention;

savepoint timestamp_and_media;
set local role provena_migrator;
update app.linkedin_inbox_polls set hold_reasons='{}',next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select pg_temp.claim_named('offset');
select is(pg_temp.settle_thread('offset',pg_temp.thread_payload(pg_catalog.jsonb_build_array(
 pg_temp.message_fact('offset-1',pg_catalog.transaction_timestamp())||pg_catalog.jsonb_build_object('occurredAt',pg_catalog.to_char(pg_catalog.transaction_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US')||'+00:00')
)))->>'messagesCreated','1','offset and provider submillisecond timestamps remain supported');
set local role provena_migrator;
update app.linkedin_inbox_polls set next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select pg_temp.claim_named('inmail-post');
select is(pg_temp.settle_thread('inmail-post',pg_temp.thread_payload(pg_catalog.jsonb_build_array(
 pg_temp.message_fact('inmail-1',pg_catalog.transaction_timestamp())||'{"isInMail":true}'::jsonb,
 pg_temp.message_fact('post-1',pg_catalog.transaction_timestamp())||'{"postLink":"https://example.test/post"}'::jsonb
)))->>'messagesCreated','0','InMail and post-share observations never impersonate ordinary text messages');
rollback to timestamp_and_media;

savepoint budget;
set local role provena_migrator;
update app.linkedin_inbox_polls set hold_reasons='{}',next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values(pg_temp.lid(23),'Budget alias','linkedin320-budget-alias','UTC',pg_temp.lid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.lid(42),'heyreach','company',pg_temp.lid(23)::text,pg_temp.lid(23),'Synthetic workspace alias','connected','{}','{}',now(),pg_temp.lid(11));
insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status,inbox_read_admissions_at)
values(pg_temp.lid(23),pg_temp.lid(42),'123','ready',array_fill(pg_catalog.clock_timestamp(),array[19]));
update app.linkedin_company_workspaces set inbox_read_admissions_at='{}' where company_id=pg_temp.lid(21);
set local role provena_worker;
select is(pg_temp.claim_named('budget-20')->>'outcome','claimed','twentieth admitted read is allowed across workspace aliases');
select is(private.fail_linkedin_inbox_poll((select(result->>'pollId')::uuid from results where name='budget-20'),(select(result->>'claimToken')::uuid from results where name='budget-20'),(select(result->>'generation')::bigint from results where name='budget-20'),'read_failed'),'settled','failed HTTP consumes admitted read without refund');
set local role provena_migrator;
update app.linkedin_inbox_polls set next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select is(private.claim_linkedin_inbox_poll('123')->>'outcome','unavailable','twenty-first read refused before HTTP across all company aliases');
set local role provena_migrator;
update app.linkedin_company_workspaces set inbox_read_admissions_at=array[pg_catalog.clock_timestamp()-interval '60 seconds'] where company_id in(pg_temp.lid(21),pg_temp.lid(23));
set local role provena_worker;
select is(pg_temp.claim_named('budget-pruned')->>'outcome','claimed','rolling boundary prunes stamps older than or exactly sixty seconds');
rollback to budget;

savepoint stale;
set local role provena_migrator;
update app.linkedin_inbox_polls set hold_reasons='{}',next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select pg_temp.claim_named('expired');
set local role provena_migrator;
update app.linkedin_inbox_polls set lease_expires_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select is(pg_temp.settle_thread('expired',pg_temp.thread_payload(pg_catalog.jsonb_build_array(pg_temp.message_fact('expired-content',pg_catalog.transaction_timestamp()))))->>'outcome','stale','expired lease cannot retain content or advance history');
select is(private.fail_linkedin_inbox_poll((select(result->>'pollId')::uuid from results where name='expired'),(select(result->>'claimToken')::uuid from results where name='expired'),(select(result->>'generation')::bigint from results where name='expired'),'read_failed'),'stale','expired read cannot overwrite latest error/coverage');
rollback to stale;

savepoint late_boundary;
set local role provena_migrator;
update app.linkedin_inbox_polls set hold_reasons='{}',next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
update app.linkedin_enrollment_actions set state='confirmed',provider_attempted_at=pg_catalog.transaction_timestamp()-interval '12 minutes',actual_sent_at=pg_catalog.transaction_timestamp()-interval '12 minutes'
where sequence_enrollment_id=(select(result->>'enrollmentId')::uuid from results where name='admit-a') and kind='message';
set local role provena_worker;
select is(private.claim_linkedin_inbox_poll('123')->>'outcome','unavailable','late earlier managed proof cannot silently widen or ignore attribution boundary');
set local role provena_migrator;
select ok((select hold_reasons @> array['boundary_conflict'] from app.linkedin_inbox_polls),'late boundary contradiction is explicit durable reconciliation hold');
select is((select count(*)::integer from app.linkedin_message_observations),3,'earlier boundary proof cannot import older personal content');
rollback to late_boundary;

savepoint completed_history;
set local role provena_migrator;
update app.linkedin_inbox_polls set hold_reasons='{}',next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
update app.roles set status='archived',archived_at=pg_catalog.transaction_timestamp() where id=pg_temp.lid(31);
update app.sequence_enrollments set status='completed_no_response',completed_at=pg_catalog.transaction_timestamp() where id=(select(result->>'enrollmentId')::uuid from results where name='admit-a');
update app.linkedin_sender_accounts set status='disconnected' where id=pg_temp.lid(61);
set local role provena_worker;
select is(pg_temp.claim_named('completed-history')->>'outcome','claimed','completion, closed role and disconnected sender preserve scoped history reconciliation');
set local role provena_migrator;
update app.provider_connections set status='revoked',revoked_at=pg_catalog.clock_timestamp() where id=pg_temp.lid(41);
set local role provena_worker;
select is(pg_temp.settle_thread('completed-history',pg_temp.thread_payload('[]'))->>'outcome','held','revoked workspace access refuses retention even for an outstanding claim');
set local role provena_migrator;
update app.linkedin_inbox_polls set next_poll_at=pg_catalog.clock_timestamp()-interval '1 second';
set local role provena_worker;
select is(private.claim_linkedin_inbox_poll('123')->>'outcome','unavailable','revoked provider scope cannot admit another read');
rollback to completed_history;

reset role;
select ok(not pg_catalog.has_table_privilege('provena_worker','app.linkedin_message_observations','SELECT'),'worker cannot directly read retained observation content');
select ok(not pg_catalog.has_function_privilege('provena_web','private.claim_linkedin_inbox_poll(text)','EXECUTE'),'Member/public application cannot claim provider inbox reads');
select ok(not pg_catalog.has_function_privilege('authenticated','private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb)','EXECUTE'),'public API cannot inject canonical messages');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.linkedin_inbox_scope_is_usable(uuid,text)','EXECUTE'),'runtime cannot bypass protected scope through helper');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_inbox_polls'::regclass),'poll leases have row-level security');
select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.linkedin_message_observations'::regclass),'protected observations have row-level security');
set local role provena_migrator;
select is(private.linkedin_inbox_utf16_length('A😀'),3::bigint,'transport SQL text cap matches UTF16 adapter units');
reset role;
select * from finish();
rollback;
