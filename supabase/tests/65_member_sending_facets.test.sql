-- SND-16/M13: protected Sending facets and confirmed-contact counts.
begin;
select plan(134);
grant provena_web, provena_worker, provena_backup to postgres
  with inherit false, set true;

select has_function('private','load_member_sending_facets',
  array['uuid','uuid','uuid','uuid[]'],
  'the member Sending facet has one exact protected signature');
select has_function('private','load_role_contact_counts',
  array['uuid','uuid','uuid'],
  'the Role count seam has one exact protected signature');
select has_function('private','stop_enrollment',
  array['uuid','uuid','uuid','uuid','uuid'],
  'Stop has one exact protected command signature');
select has_function('private','resume_enrollment',
  array['uuid','uuid','uuid','uuid','uuid'],
  'Resume has one exact protected command signature');
select has_function('private','reassign_enrollment',
  array['uuid','uuid','uuid','uuid','boolean','uuid'],
  'Reassign has one exact protected command signature');
select has_function('private','resume_mailbox_sends',
  array['uuid','uuid','uuid','uuid'],
  'Resume sends has one exact protected command signature');
select has_function('private','load_sending_connection_summary',
  array['uuid','uuid','text'],
  'M13 preserves the one protected Settings connection signature');
select has_function('private','load_mailbox_sending_block',
  array['uuid','uuid','uuid','timestamp with time zone'],
  'mailbox health has one exact protected Role-scoped signature');
select has_function('private','list_mailboxes_for_health_evaluation',
  array['integer'],'health evaluation has one bounded worker-list signature');
select has_function('private','evaluate_mailbox_health',
  array['uuid','timestamp with time zone'],
  'health evaluation has one exact mailbox-scoped worker signature');

select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'the web runtime can load scoped member Sending facets');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'the worker cannot load the CPL member facet');
select ok(not pg_catalog.has_function_privilege('service_role',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('anon',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'API roles cannot bypass the protected member facet');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_role_contact_counts(uuid,uuid,uuid)','EXECUTE'),
  'the web runtime can load confirmed Role contact counts');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.load_role_contact_counts(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role',
  'private.load_role_contact_counts(uuid,uuid,uuid)','EXECUTE'),
  'worker and generic service roles cannot load CPL Role counts');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.stop_enrollment(uuid,uuid,uuid,uuid,uuid)','EXECUTE'),
  'the web runtime can request an exact enrollment Stop');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.stop_enrollment(uuid,uuid,uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role',
  'private.stop_enrollment(uuid,uuid,uuid,uuid,uuid)','EXECUTE'),
  'worker and generic service roles cannot impersonate a CPL Stop');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.resume_enrollment(uuid,uuid,uuid,uuid,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
  'private.reassign_enrollment(uuid,uuid,uuid,uuid,boolean,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
  'private.resume_mailbox_sends(uuid,uuid,uuid,uuid)','EXECUTE'),
  'the web runtime alone can execute the remaining CPL controls');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.resume_enrollment(uuid,uuid,uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.reassign_enrollment(uuid,uuid,uuid,uuid,boolean,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.resume_mailbox_sends(uuid,uuid,uuid,uuid)','EXECUTE'),
  'the worker cannot impersonate the remaining CPL controls');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_sending_connection_summary(uuid,uuid,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.load_sending_connection_summary(uuid,uuid,text)','EXECUTE'),
  'only the web runtime can read the widened Settings connection summary');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_mailbox_sending_block(uuid,uuid,uuid,timestamp with time zone)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.load_mailbox_sending_block(uuid,uuid,uuid,timestamp with time zone)','EXECUTE'),
  'only the web runtime can read protected mailbox health');
select ok(pg_catalog.has_function_privilege('provena_worker',
  'private.list_mailboxes_for_health_evaluation(integer)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_worker',
  'private.evaluate_mailbox_health(uuid,timestamp with time zone)','EXECUTE'),
  'the worker can list and evaluate bounded mailbox health candidates');
select ok(not pg_catalog.has_function_privilege('provena_web',
  'private.list_mailboxes_for_health_evaluation(integer)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
  'private.evaluate_mailbox_health(uuid,timestamp with time zone)','EXECUTE'),
  'the web runtime cannot impersonate automatic health evaluation');

set local role provena_web;
select is(private.load_member_sending_facets(null,null,null,null)->>'outcome',
  'invalid_request','null facet scope fails closed');
select is(private.load_member_sending_facets(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003','{}'::uuid[])->>'outcome',
  'actor_forbidden','an unknown actor pair cannot read Sending facts');
select is(private.load_role_contact_counts(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003')->>'outcome',
  'actor_forbidden','an unknown actor pair cannot read Role contact counts');
select is(private.stop_enrollment(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',
  '65000000-0000-4000-8000-000000000004',
  '65000000-0000-4000-8000-000000000005')->>'outcome',
  'not_found','an unknown actor pair cannot probe enrollment existence');
select is(private.resume_enrollment(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',
  '65000000-0000-4000-8000-000000000004',
  '65000000-0000-4000-8000-000000000005')->>'outcome',
  'not_found','an unknown actor pair cannot probe Resume eligibility');
select is(private.reassign_enrollment(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',
  '65000000-0000-4000-8000-000000000004',true,
  '65000000-0000-4000-8000-000000000005')->>'outcome',
  'not_found','an unknown actor pair cannot probe Reassign eligibility');
select is(private.resume_mailbox_sends(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',
  '65000000-0000-4000-8000-000000000004')->>'outcome',
  'not_found','an unknown actor pair cannot probe a mailbox halt');
select is((select pg_catalog.count(*)::integer
  from private.load_sending_connection_summary(
    '65000000-0000-4000-8000-000000000001',
    '65000000-0000-4000-8000-000000000002','instantly')),0,
  'an unknown actor pair cannot read global connection or reply counts');
select is(private.load_mailbox_sending_block(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',pg_catalog.transaction_timestamp())->>'outcome',
  'unavailable','an unknown actor pair cannot probe Role mailbox health');

set local role provena_migrator;

reset role;
create function pg_temp.m13(n integer) returns uuid language sql immutable as $fn$
  select ('65000000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.m13_snapshot() returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'readiness',pg_catalog.jsonb_build_object('minimumWarmupHours',minimum_warmup_hours,
      'minimumHealthScore',minimum_health_score,'inboxDailySendCap',inbox_daily_send_cap),
    'dayPolicy',pg_catalog.jsonb_build_object('dailyCap',inbox_daily_send_cap,
      'rampStart',ramp_start,'rampIncrement',ramp_increment,
      'rampRestartDays',ramp_restart_days,'timeZone',send_time_zone,
      'weekdays',send_weekdays,'windowStartMinute',window_start_minute,
      'windowEndMinute',window_end_minute),
    'releaseIntervalMinutes',release_interval_minutes,
    'bounceRateHalt',bounce_rate_halt,'complaintRateHalt',complaint_rate_halt,
    'rateMinimumSends',rate_minimum_sends) from app.sending_policy where id;
$fn$;
insert into auth.users(id) values(pg_temp.m13(101));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.m13(111),pg_temp.m13(101),'m13-cpl@example.test','Synthetic M13 CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.m13(121),'M13 Company','m13-company','UTC',pg_temp.m13(111));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.m13(131),pg_temp.m13(121),'M13 Role','active','UTC',pg_temp.m13(111));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,
  status,config_json,capabilities_json,connected_at,last_health_check_at,
  created_by_member_id) values(pg_temp.m13(141),'instantly','global','global',
  'Synthetic Instantly','connected','{}','{}',now(),now(),pg_temp.m13(111));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.m13(151),pg_temp.m13(121),pg_temp.m13(131),
   'm13.example'::extensions.citext,'ready',now()-interval '30 days',
   now()-interval '29 days',pg_temp.m13(141),pg_temp.m13(111));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
  warmup_health_score,health_status,provider_connection_id) values
  (pg_temp.m13(161),pg_temp.m13(151),pg_temp.m13(121),'sam',
   'sam@m13.example'::extensions.citext,'Sam','Fixture','Head of Talent','ready',true,
   now()-interval '500 hours',99,'healthy',pg_temp.m13(141));
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.m13(171),pg_temp.m13(121),pg_temp.m13(131),pg_temp.m13(111));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,
  schema_version,created_by_member_id,origin,content_hash) values
  (pg_temp.m13(181),pg_temp.m13(171),pg_temp.m13(121),1,1,pg_temp.m13(111),
   'cpl_edited',pg_catalog.repeat('a',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.m13(182),pg_temp.m13(181),1,0,'Synthetic subject','<p>First.</p>','[]'),
  (pg_temp.m13(183),pg_temp.m13(181),2,3,null,'<p>Follow-up.</p>','[]');
update app.campaigns set current_version_id=pg_temp.m13(181),
  client_reviewed_version_id=pg_temp.m13(181),
  client_reviewed_by_member_id=pg_temp.m13(111),client_reviewed_at=now(),
  status='launched',launched_at=now(),launched_version_id=pg_temp.m13(181)
where id=pg_temp.m13(171);
insert into app.provider_object_mappings(id,provider_connection_id,object_type,
  internal_type,internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.m13(191),pg_temp.m13(141),'campaign','provider_campaign',
   pg_temp.m13(192),'m13-provider-campaign','{}',now());
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
  sending_inbox_id,provider_connection_id,provider_mapping_id,launch_state,
  serialized_version_id,serialized_at,desired_generation,desired_state,
  observed_generation,observed_state) values
  (pg_temp.m13(192),pg_temp.m13(171),pg_temp.m13(131),pg_temp.m13(121),
   pg_temp.m13(161),pg_temp.m13(141),pg_temp.m13(191),'live',pg_temp.m13(181),
   now(),1,'active',1,'active');
insert into app.people(id,first_name,last_name,full_name) values
  (pg_temp.m13(201),'Ari','Candidate','Ari Candidate'),
  (pg_temp.m13(202),'Bea','Candidate','Bea Candidate');
insert into app.contact_methods(id,person_id,kind,classification,value,
  normalized_value,verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.m13(211),pg_temp.m13(201),'email','personal',
   'ari@example.test'::extensions.citext,'ari@example.test'::extensions.citext,
   'verified',now(),now(),now()),
  (pg_temp.m13(212),pg_temp.m13(202),'email','personal',
   'bea@example.test'::extensions.citext,'bea@example.test'::extensions.citext,
   'verified',now(),now(),now());
insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at) values
  (pg_temp.m13(221),pg_temp.m13(131),pg_temp.m13(201),pg_temp.m13(231),now()),
  (pg_temp.m13(222),pg_temp.m13(131),pg_temp.m13(202),pg_temp.m13(232),now());
insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
  company_id,to_state,actor_kind,source_type,occurred_at) values
  (pg_temp.m13(231),pg_temp.m13(221),1,pg_temp.m13(131),pg_temp.m13(121),
   'surfaced','system','manual',now()),
  (pg_temp.m13(232),pg_temp.m13(222),1,pg_temp.m13(131),pg_temp.m13(121),
   'surfaced','system','manual',now());
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.m13(241),pg_temp.m13(171),pg_temp.m13(181),pg_temp.m13(111),
   'm13-batch',now(),pg_catalog.repeat('b',64));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,published_at,status,
  selected_contact_method_id) values
  (pg_temp.m13(251),pg_temp.m13(171),pg_temp.m13(181),pg_temp.m13(241),
   pg_temp.m13(221),pg_temp.m13(131),pg_temp.m13(201),now(),'enrolled',pg_temp.m13(211)),
  (pg_temp.m13(252),pg_temp.m13(171),pg_temp.m13(181),pg_temp.m13(241),
   pg_temp.m13(222),pg_temp.m13(131),pg_temp.m13(202),now(),'enrolled',pg_temp.m13(212));
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  idempotency_key,company_id,sending_inbox_id) values
  (pg_temp.m13(261),pg_temp.m13(251),pg_temp.m13(181),pg_temp.m13(221),
   pg_temp.m13(201),'email',pg_temp.m13(211),'active',pg_temp.m13(141),
   'm13-enrollment-a',pg_temp.m13(121),pg_temp.m13(161)),
  (pg_temp.m13(262),pg_temp.m13(252),pg_temp.m13(181),pg_temp.m13(222),
   pg_temp.m13(202),'email',pg_temp.m13(212),'active',pg_temp.m13(141),
   'm13-enrollment-b',pg_temp.m13(121),pg_temp.m13(161));

-- More than one worker page proves the health scan rotates durably instead of
-- selecting the same first hundred forever. One already halted mailbox is
-- deliberately excluded from both pages.
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
  warmup_health_score,health_status,provider_connection_id)
select pg_temp.m13(1000+n),pg_temp.m13(151),pg_temp.m13(121),'health'||n,
  ('health'||n||'@m13.example')::extensions.citext,'Health',n::text,'Sender',
  'ready',true,now()-interval '500 hours',99,'healthy',pg_temp.m13(141)
from pg_catalog.generate_series(1,101) n;
update app.sending_inboxes set halted_at=now(),halt_reason='bounce_rate',
  halt_rate=0.1,halt_window_sent_count=70,halt_evidence_hash=pg_catalog.repeat('d',64)
where id=pg_temp.m13(1101);
create temporary table m13_health_page_one(sending_inbox_id uuid) on commit drop;
create temporary table m13_health_page_two(sending_inbox_id uuid) on commit drop;
grant select,insert on m13_health_page_one,m13_health_page_two to provena_worker;
set local role provena_worker;
insert into m13_health_page_one select * from private.list_mailboxes_for_health_evaluation(100);
insert into m13_health_page_two select * from private.list_mailboxes_for_health_evaluation(100);
reset role; set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from m13_health_page_one),100,
  'the first health page is bounded to one hundred mailboxes');
select ok(not exists(select 1 from m13_health_page_one where sending_inbox_id=pg_temp.m13(1100))
    and exists(select 1 from m13_health_page_two where sending_inbox_id=pg_temp.m13(1100)),
  'the durable cursor advances to a mailbox beyond the first page');
select is((select pg_catalog.count(distinct sending_inbox_id)::integer from (
    select sending_inbox_id from m13_health_page_one union all
    select sending_inbox_id from m13_health_page_two) pages),101,
  'successive bounded pages fairly cover every eligible mailbox');
select ok(not exists(select 1 from m13_health_page_one where sending_inbox_id=pg_temp.m13(1101))
    and not exists(select 1 from m13_health_page_two where sending_inbox_id=pg_temp.m13(1101)),
  'already halted mailboxes are excluded while the cursor advances');

create temporary table m13_results(name text primary key,value jsonb) on commit drop;
grant select,insert on m13_results to provena_web,provena_worker;
set local role provena_web;
insert into m13_results values('stop-wrong-role',private.stop_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(1099),pg_temp.m13(262),pg_temp.m13(300)));
insert into m13_results values('resume-wrong-role',private.resume_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(1099),pg_temp.m13(262),pg_temp.m13(300)));
insert into m13_results values('stop-first',private.stop_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(131),pg_temp.m13(262),pg_temp.m13(301)));
insert into m13_results values('stop-replay',private.stop_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(131),pg_temp.m13(262),pg_temp.m13(302)));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='stop-wrong-role'),
  'not_found','Stop binds the exact Role and enrollment without leaking cross-Role truth');
select is((select value->>'outcome' from m13_results where name='resume-wrong-role'),
  'not_found','Resume binds the exact Role and enrollment without leaking cross-Role truth');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(262)),1,
  'crafted cross-Role controls add no transition before the accepted Stop');
select is((select count(*)::integer from app.enrollment_holds
  where sequence_enrollment_id=pg_temp.m13(262) and cause='manual'),1,
  'crafted cross-Role controls add no hold before the accepted Stop');
select is((select value->>'outcome' from m13_results where name='stop-first'),
  'stop_requested','Stop creates durable intent for an exact enrollment');
select is((select value->>'transitionId' from m13_results where name='stop-first'),
  (select value->>'transitionId' from m13_results where name='stop-replay'),
  'a repeated Stop replays the exact open transition');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(262)),1,
  'Stop replay never duplicates the provider transition');
select is((select count(*)::integer from app.audit_events
  where action='enrollment.stop_requested' and resource_id=pg_temp.m13(262)),1,
  'the material Stop request is audited exactly once');
update app.sequence_enrollments set status='stopped',completed_at=now()
where id=pg_temp.m13(262);
select is((select status::text from app.campaign_memberships where id=pg_temp.m13(252)),
  'completed','confirmed manual Stop settlement completes its membership projection');

insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count,bounced_count,complained_count,released_count,projected_followup_count)
select pg_temp.m13(121),pg_temp.m13(161),day,
  pg_temp.m13_snapshot(),
  'America/Chicago',day::timestamptz,day::timestamptz+interval '8 hours',30,1,
  10,case when day=date '2026-09-09' then 1 else 0 end,0,10,0
from pg_catalog.generate_series(date '2026-09-04',date '2026-09-09',interval '1 day') day;
set local role provena_worker;
select is(private.evaluate_mailbox_health(pg_temp.m13(161),
  '2026-09-10 12:00:00+00')->>'outcome','evidence_unavailable',
  'six complete days cannot masquerade as a seven-calendar-day health window');
reset role; set local role provena_migrator;
select is((select halted_at is null from app.sending_inboxes where id=pg_temp.m13(161)),
  true,'incomplete evidence leaves the mailbox running');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count,bounced_count,complained_count,released_count,projected_followup_count)
select pg_temp.m13(121),pg_temp.m13(161),date '2026-09-10',pg_temp.m13_snapshot(),
  'America/Chicago','2026-09-10 00:00:00+00','2026-09-10 08:00:00+00',30,1,10,1,0,10,0
from app.sending_policy where id;
set local role provena_worker;
select is(private.evaluate_mailbox_health(pg_temp.m13(161),
  '2026-09-10 12:00:00+00')->>'outcome','halted',
  'a complete seven-day bounce rate above the stored threshold halts the mailbox');
reset role; set local role provena_migrator;
select ok((select halted_at is not null and halt_reason='bounce_rate'
  and halt_window_sent_count=70 from app.sending_inboxes where id=pg_temp.m13(161)),
  'the durable halt retains the rate kind and exact denominator');
select is((select count(*)::integer from app.provider_campaign_transitions
  where provider_campaign_id=pg_temp.m13(192) and kind='halt'
    and inputs_json->>'cause'='mailbox_health'),1,
  'health creates exactly one distinct mailbox-scoped Halt intent');
select is((select count(*)::integer from app.outbox_events event
  join app.provider_campaign_transitions transition on transition.id=event.aggregate_id
  where transition.provider_campaign_id=pg_temp.m13(192)
    and transition.inputs_json->>'cause'='mailbox_health'),1,
  'the mailbox pause intent emits one registered provider-command event');
select is((select count(*)::integer from app.enrollment_holds
  where sequence_enrollment_id=pg_temp.m13(261) and cause='mailbox_health'
    and cleared_at is null),1,'health creates one durable enrollment hold');
select is((select status::text from app.sequence_enrollments where id=pg_temp.m13(261)),
  'stopping','health queues the active enrollment for provider-confirmed Stop');
select is((select count(*)::integer from app.operator_tasks
  where dedupe_key like 'mailbox_health:%' and status='open'),1,
  'health raises one deduplicated operator task');
set local role provena_worker;
select is(private.evaluate_mailbox_health(pg_temp.m13(161),
  '2026-09-10 12:00:00+00')->>'outcome','already_halted',
  'health evaluation replay is idempotent after the durable halt');
reset role; set local role provena_migrator;
select is((select count(*)::integer from app.provider_campaign_transitions
  where provider_campaign_id=pg_temp.m13(192) and kind='halt'
    and inputs_json->>'cause'='mailbox_health'),1,
  'health replay cannot duplicate its provider Halt intent');
create temporary table m13_halt_identity as
select transition.id as transition_id,transition.outbox_event_id,event.correlation_id
from app.provider_campaign_transitions transition
join app.outbox_events event on event.id=transition.outbox_event_id
where transition.provider_campaign_id=pg_temp.m13(192) and transition.kind='halt';
grant select on m13_halt_identity to provena_worker;

set local role provena_worker;
insert into m13_results values('halt-command',private.load_sending_day_command(
  (select transition_id from m13_halt_identity),
  (select outbox_event_id from m13_halt_identity),
  (select correlation_id from m13_halt_identity)));
insert into m13_results values('halt-candidate',private.load_sending_day_control_candidate(
  pg_temp.m13(192),(select outbox_event_id from m13_halt_identity),
  'halt',(select correlation_id from m13_halt_identity),pg_temp.m13(401),clock_timestamp()));
insert into m13_results values('halt-enqueue',private.enqueue_sending_day_control_candidate(
  pg_temp.m13(401),pg_temp.m13(192),(select transition_id from m13_halt_identity),
  'pause',pg_catalog.repeat('c',64),2,
  (select (value->>'controlOrdinal')::bigint from m13_results where name='halt-candidate'),
  null,null,null,null));
insert into m13_results select 'halt-claim',pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.m13(401),pg_temp.m13(402),
  pg_temp.m13(403),120) claimed;
reset role; set local role provena_migrator;
update app.provider_campaign_control_requests set state='abandoned'
where provider_campaign_id=pg_temp.m13(192) and id<>pg_temp.m13(401)
  and state in ('queued','claimed');
set local role provena_worker;
insert into m13_results select 'halt-claim-after-order',pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.m13(401),pg_temp.m13(402),
  pg_temp.m13(403),120) claimed;
insert into m13_results values('halt-recheck',private.recheck_sending_day_control(
  pg_temp.m13(401),pg_temp.m13(402),1,pg_temp.m13(403),1));
insert into m13_results values('halt-settle',private.settle_sending_day_control(
  pg_temp.m13(401),pg_temp.m13(402),1,pg_temp.m13(403),1,
  'confirmed','readback',pg_temp.m13(901)::text,null));
reset role; set local role provena_migrator;
select is((select value->>'transitionKind' from m13_results where name='halt-command'),
  'halt','the provider-command loader preserves the distinct Halt transition kind');
select is((select (value->>'transitionKind')||':'||(value->>'operation')
  from m13_results where name='halt-candidate'),'halt:pause',
  'the Halt lane maps only its provider operation to pause');
select is((select value->>'outcome' from m13_results where name='halt-enqueue'),
  'enqueued','the exact Halt intent enters the ordered provider-control lane');
select is((select value->>'outcome' from m13_results where name='halt-claim'),
  'predecessor_unresolved','Halt cannot overtake an unresolved lead-control predecessor');
select is((select value->>'outcome' from m13_results where name='halt-claim-after-order'),
  'claimed','the ordered Halt provider effect takes both owner and effect fences');
select is((select value->>'outcome' from m13_results where name='halt-recheck'),
  'ready','the exact launched campaign and halted inbox pass the pre-HTTP recheck');
select is((select value->>'projection' from m13_results where name='halt-settle'),
  'current','confirmed exact Halt readback settles as current');
select ok((select observed_state='paused' and launch_state='paused'
  and desired_state='paused' and desired_generation=observed_generation
  from app.provider_campaigns where id=pg_temp.m13(192)),
  'current Halt settlement records exact paused provider truth');
select is((select state from app.provider_campaign_transitions
  where provider_campaign_id=pg_temp.m13(192) and kind='halt'),'done',
  'current Halt settlement completes only its exact transition');
select is((select status::text from app.campaigns where id=pg_temp.m13(171)),
  'launched','mailbox Halt settlement never widens into a whole-campaign pause');
select is(private.load_sending_day_control_candidate(pg_temp.m13(192),
  (select outbox_event_id from m13_halt_identity),'pause',
  (select correlation_id from m13_halt_identity),pg_temp.m13(404),clock_timestamp()
  )->>'outcome','blocked',
  'the manual Pause caller cannot claim a mailbox-scoped Halt transition');
select is(private.settle_sending_day_control(pg_temp.m13(401),pg_temp.m13(405),1,
  pg_temp.m13(406),1,'confirmed','readback',pg_temp.m13(901)::text,null)->>'outcome',
  'stale','wrong owner and effect tokens cannot replay Halt settlement');
update app.enrollment_control_transitions set state='failed',
  failure_code='provider_unavailable',resolution='refused',settled_at=now()
where sequence_enrollment_id=pg_temp.m13(261) and kind='stop';
update app.sequence_enrollments set status='paused',paused_at=now()
where id=pg_temp.m13(261);
update app.provider_campaigns set observed_state='paused'
where id=pg_temp.m13(192);
update app.campaigns set status='paused' where id=pg_temp.m13(171);
set local role provena_web;
insert into m13_results values('resume-mailbox',private.resume_mailbox_sends(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(161),pg_temp.m13(303)));
insert into m13_results values('resume-mailbox-replay',private.resume_mailbox_sends(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(161),pg_temp.m13(303)));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='resume-mailbox'),
  'resume_requested','Resume sends clears a paused-Role mailbox-health halt');
select is((select (value->>'resumeTransitionCount')::integer from m13_results
  where name='resume-mailbox'),0,
  'Resume sends never activates an enrollment while its Role is paused');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(261) and kind='resume'
    and cause='mailbox_health'),0,'the paused Role has no premature lead Resume');
select ok((select halted_at is null and halt_resumed_by_member_id=pg_temp.m13(111)
    and health_acknowledged_evidence_hash is not null
  from app.sending_inboxes where id=pg_temp.m13(161)),
  'Resume sends records the Member and exact acknowledged evidence');
select is((select count(*)::integer from app.audit_events
  where action='sending_inbox.resume_requested' and resource_id=pg_temp.m13(161)),1,
  'Resume sends is audited exactly once');
select is((select value->>'outcome' from m13_results where name='resume-mailbox-replay'),
  'not_halted','a replay after acknowledgement cannot clear or audit the halt twice');
set local role provena_worker;
insert into m13_results values('acknowledged-health',private.evaluate_mailbox_health(
  pg_temp.m13(161),'2026-09-10 12:00:00+00'));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='acknowledged-health'),
  'healthy','the exact acknowledged seven-day evidence cannot immediately re-halt');
select ok((select halted_at is null from app.sending_inboxes where id=pg_temp.m13(161)),
  'the acknowledged window leaves the mailbox unhalted');
create temporary table m13_campaign_resume_input(lock_version bigint) on commit drop;
insert into m13_campaign_resume_input select lock_version from app.campaigns
  where id=pg_temp.m13(171);
grant select on m13_campaign_resume_input to provena_web;
set local role provena_web;
insert into m13_results select 'campaign-resume',pg_catalog.to_jsonb(resumed)
from private.resume_campaign(pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),
  (select lock_version from m13_campaign_resume_input),pg_temp.m13(181),null,
  pg_temp.m13(304)) resumed;
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='campaign-resume'),
  'resumed','the campaign resumes after the health cause was acknowledged');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(261) and kind='resume'
    and cause='mailbox_health'),1,
  'campaign Resume appends the deferred provider-confirmed lead Resume');

-- A later health cycle is causally newer than the prior completed Resume.
update app.enrollment_control_transitions set state='done',resolution='confirmed',
  settled_at=now(),dispatched_at=coalesce(dispatched_at,now()),readback_at=now(),
  observed_lead_state='active',observed_scope='lead'
where sequence_enrollment_id=pg_temp.m13(261) and kind='resume'
  and cause='mailbox_health';
update app.sequence_enrollments set status='active',resumed_at=now()
where id=pg_temp.m13(261);
update app.campaigns set status='launched' where id=pg_temp.m13(171);
update app.provider_campaigns set launch_state='live',desired_state='active',
  observed_state='active',observed_generation=desired_generation
where id=pg_temp.m13(192);
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count,bounced_count,complained_count,released_count,projected_followup_count)
select pg_temp.m13(121),pg_temp.m13(161),date '2026-09-11',pg_temp.m13_snapshot(),
  'America/Chicago','2026-09-11 00:00:00+00','2026-09-11 08:00:00+00',30,1,10,1,0,10,0;
set local role provena_worker;
insert into m13_results values('second-health-cycle',private.evaluate_mailbox_health(
  pg_temp.m13(161),'2026-09-11 12:00:00+00'));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='second-health-cycle'),
  'halted','changed seven-day evidence starts a second health cycle');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(261) and kind='stop'
    and cause='mailbox_health'),2,
  'the second health cycle appends a causally newer Stop');
update app.enrollment_control_transitions set state='failed',
  failure_code='provider_unavailable',resolution='refused',settled_at=now()
where id=(select id from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(261) and kind='stop'
    and cause='mailbox_health' order by control_generation desc limit 1);
update app.sequence_enrollments set status='paused',paused_at=now()
where id=pg_temp.m13(261);
update app.campaigns set status='paused' where id=pg_temp.m13(171);
set local role provena_web;
insert into m13_results values('second-mailbox-resume',private.resume_mailbox_sends(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(161),pg_temp.m13(305)));
reset role; set local role provena_migrator;
create temporary table m13_second_campaign_resume_input(lock_version bigint) on commit drop;
insert into m13_second_campaign_resume_input select lock_version from app.campaigns
  where id=pg_temp.m13(171);
grant select on m13_second_campaign_resume_input to provena_web;
set local role provena_web;
insert into m13_results select 'second-campaign-resume',pg_catalog.to_jsonb(resumed)
from private.resume_campaign(pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),
  (select lock_version from m13_second_campaign_resume_input),pg_temp.m13(181),null,
  pg_temp.m13(306)) resumed;
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='second-mailbox-resume'),
  'resume_requested','the second paused-Role mailbox recovery is accepted');
select is((select value->>'outcome' from m13_results where name='second-campaign-resume'),
  'resumed','the second campaign recovery succeeds');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(261) and kind='resume'
    and cause='mailbox_health'),2,
  'a completed prior Resume cannot block the newer health Stop generation');

-- Missing provider state cannot erase the local safety action.
insert into app.people(id,first_name,last_name,full_name) values
  (pg_temp.m13(203),'Cam','Candidate','Cam Candidate');
insert into app.contact_methods(id,person_id,kind,classification,value,
  normalized_value,verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.m13(213),pg_temp.m13(203),'email','personal',
   'cam@example.test'::extensions.citext,'cam@example.test'::extensions.citext,
   'verified',now(),now(),now());
insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at) values
  (pg_temp.m13(223),pg_temp.m13(131),pg_temp.m13(203),pg_temp.m13(233),now());
insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
  company_id,to_state,actor_kind,source_type,occurred_at) values
  (pg_temp.m13(233),pg_temp.m13(223),1,pg_temp.m13(131),pg_temp.m13(121),
   'surfaced','system','manual',now());
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,published_at,status,
  selected_contact_method_id) values
  (pg_temp.m13(253),pg_temp.m13(171),pg_temp.m13(181),pg_temp.m13(241),
   pg_temp.m13(223),pg_temp.m13(131),pg_temp.m13(203),now(),'enrolled',pg_temp.m13(213));
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  idempotency_key,company_id,sending_inbox_id) values
  (pg_temp.m13(263),pg_temp.m13(253),pg_temp.m13(181),pg_temp.m13(223),
   pg_temp.m13(203),'email',pg_temp.m13(213),'active',pg_temp.m13(141),
   'm13-enrollment-provider-missing',pg_temp.m13(121),pg_temp.m13(1100));
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count,bounced_count,complained_count,released_count,projected_followup_count)
select pg_temp.m13(121),pg_temp.m13(1100),day,pg_temp.m13_snapshot(),
  'America/Chicago',day::timestamptz,day::timestamptz+interval '8 hours',30,1,
  10,1,0,10,0 from pg_catalog.generate_series(
    date '2026-09-04',date '2026-09-10',interval '1 day') day;
set local role provena_worker;
insert into m13_results values('provider-missing-health',private.evaluate_mailbox_health(
  pg_temp.m13(1100),'2026-09-10 12:00:00+00'));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='provider-missing-health'),
  'halted','missing provider state cannot suppress a measured local halt');
select is((select value->>'providerTransitionId' from m13_results
  where name='provider-missing-health'),null,
  'a missing provider campaign creates no fictional provider transition');
select ok((select halted_at is not null from app.sending_inboxes
  where id=pg_temp.m13(1100)),'the provider-missing mailbox stays durably halted');
select is((select count(*)::integer from app.enrollment_holds
  where sequence_enrollment_id=pg_temp.m13(263) and cause='mailbox_health'
    and cleared_at is null),1,'provider absence cannot erase the enrollment hold');
select is((select status::text from app.sequence_enrollments where id=pg_temp.m13(263)),
  'paused','provider absence still stops local release eligibility');
select is((select count(*)::integer from app.operator_tasks
  where dedupe_key='mailbox_health:'||pg_temp.m13(1100)::text||':2026-09-10'
    and type='provider_failure' and status='open'),1,
  'provider absence retains the operator work needed for recovery');

-- Reassign remains capability-unavailable, but only after the exact SS33
-- source, acknowledgement and canonical target releasability are proven.
insert into app.provider_object_mappings(id,provider_connection_id,object_type,
  internal_type,internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.m13(193),pg_temp.m13(141),'campaign','provider_campaign',
   pg_temp.m13(194),pg_temp.m13(902)::text,'{}',now());
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
  sending_inbox_id,provider_connection_id,provider_mapping_id,launch_state,
  serialized_version_id,serialized_at,desired_generation,desired_state,
  observed_generation,observed_state) values
  (pg_temp.m13(194),pg_temp.m13(171),pg_temp.m13(131),pg_temp.m13(121),
   pg_temp.m13(1099),pg_temp.m13(141),pg_temp.m13(193),'live',pg_temp.m13(181),
   now(),1,'active',1,'active');
insert into app.people(id,first_name,last_name,full_name) values
  (pg_temp.m13(204),'Dee','Candidate','Dee Candidate');
insert into app.contact_methods(id,person_id,kind,classification,value,
  normalized_value,verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.m13(214),pg_temp.m13(204),'email','personal',
   'dee@example.test'::extensions.citext,'dee@example.test'::extensions.citext,
   'verified',now(),now(),now());
insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at) values
  (pg_temp.m13(224),pg_temp.m13(131),pg_temp.m13(204),pg_temp.m13(234),now());
insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
  company_id,to_state,actor_kind,source_type,occurred_at) values
  (pg_temp.m13(234),pg_temp.m13(224),1,pg_temp.m13(131),pg_temp.m13(121),
   'surfaced','system','manual',now());
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,published_at,status,
  selected_contact_method_id) values
  (pg_temp.m13(254),pg_temp.m13(171),pg_temp.m13(181),pg_temp.m13(241),
   pg_temp.m13(224),pg_temp.m13(131),pg_temp.m13(204),now(),'enrolled',pg_temp.m13(214));
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,paused_at,
  provider_connection_id,idempotency_key,company_id,sending_inbox_id) values
  (pg_temp.m13(264),pg_temp.m13(254),pg_temp.m13(181),pg_temp.m13(224),
   pg_temp.m13(204),'email',pg_temp.m13(214),'paused',now(),pg_temp.m13(141),
   'm13-enrollment-reassign',pg_temp.m13(121),pg_temp.m13(161));
insert into app.enrollment_holds(sequence_enrollment_id,company_id,
  campaign_membership_id,cause,applied_by_actor_kind) values
  (pg_temp.m13(264),pg_temp.m13(121),pg_temp.m13(254),'mailbox_unusable','system');
set local role provena_web;
insert into m13_results values('reassign-ack',private.reassign_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(264),pg_temp.m13(1099),false,
  pg_temp.m13(305)));
insert into m13_results values('reassign-same',private.reassign_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(264),pg_temp.m13(161),true,
  pg_temp.m13(306)));
reset role; set local role provena_migrator;
update app.provider_campaigns set launch_state='queued' where id=pg_temp.m13(194);
set local role provena_web;
insert into m13_results values('reassign-not-live',private.reassign_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(264),pg_temp.m13(1099),true,
  pg_temp.m13(310)));
reset role; set local role provena_migrator;
update app.provider_campaigns set launch_state='live' where id=pg_temp.m13(194);
update app.provider_connections set status='disconnected',last_error_code='provider_unauthorized'
where id=pg_temp.m13(141);
set local role provena_web;
insert into m13_results values('reassign-disconnected',private.reassign_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(264),pg_temp.m13(1099),true,
  pg_temp.m13(307)));
reset role; set local role provena_migrator;
update app.provider_connections set status='connected',last_error_code=null
where id=pg_temp.m13(141);
set local role provena_web;
insert into m13_results values('reassign-gated',private.reassign_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(264),pg_temp.m13(1099),true,
  pg_temp.m13(308)));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='reassign-ack'),
  'acknowledgement_required','Reassign requires the exact sender-change acknowledgement');
select is((select value->>'outcome' from m13_results where name='reassign-same'),
  'mailbox_not_releasable','Reassign refuses the current mailbox as its own target');
select is((select value->>'outcome' from m13_results where name='reassign-not-live'),
  'mailbox_not_releasable','a target campaign must be provider-confirmed live');
select is((select value->>'outcome' from m13_results where name='reassign-disconnected'),
  'mailbox_not_releasable','a disconnected global provider makes the target unavailable');
select is((select value->>'outcome' from m13_results where name='reassign-gated'),
  'capability_unavailable','a valid target still fails closed at the unproven capability gate');

update app.enrollment_holds set cleared_at=now(),
  cleared_by_member_id=pg_temp.m13(111)
where sequence_enrollment_id=pg_temp.m13(264) and cause='mailbox_unusable'
  and cleared_at is null;
insert into app.enrollment_holds(sequence_enrollment_id,company_id,
  campaign_membership_id,cause,applied_by_actor_kind)
values(pg_temp.m13(264),pg_temp.m13(121),pg_temp.m13(254),
  'replied_on_other_role','system');
update app.provider_campaigns set launch_state='queued' where id=pg_temp.m13(192);
set local role provena_web;
insert into m13_results values('other-role-not-live',private.resume_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(131),pg_temp.m13(264),pg_temp.m13(311)));
reset role; set local role provena_migrator;
update app.provider_campaigns set launch_state='live' where id=pg_temp.m13(192);
update app.provider_connections set status='disconnected',revoked_at=now(),
  last_error_code='provider_unauthorized' where id=pg_temp.m13(141);
set local role provena_web;
insert into m13_results values('other-role-provider-revoked',private.resume_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(131),pg_temp.m13(264),pg_temp.m13(312)));
reset role; set local role provena_migrator;
update app.provider_connections set status='connected',revoked_at=null,
  last_error_code=null,last_health_check_at=now() where id=pg_temp.m13(141);
set local role provena_web;
insert into m13_results values('other-role-resume',private.resume_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(131),pg_temp.m13(264),pg_temp.m13(307)));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='other-role-not-live'),
  'mailbox_not_releasable','Resume refuses a provider campaign not confirmed live');
select is((select value->>'outcome' from m13_results where name='other-role-provider-revoked'),
  'mailbox_not_releasable','Resume refuses a revoked or disconnected global provider');
select is((select value->>'outcome' from m13_results where name='other-role-resume'),
  'resume_requested','Resume positively supports replied_on_other_role');
select is((select cause from app.enrollment_control_transitions
  where id=((select value->>'transitionId' from m13_results
    where name='other-role-resume')::uuid)),'replied_on_other_role',
  'the positive Resume preserves its exact hold cause');
update app.provider_campaign_control_requests set state='abandoned',updated_at=now()
where provider_campaign_id=pg_temp.m13(192) and state='queued';
set local role provena_worker;
insert into m13_results select 'other-role-claim',pg_catalog.to_jsonb(claimed)
from private.claim_enrollment_control_request(
  ((select value->>'transitionId' from m13_results where name='other-role-resume')::uuid),
  'm13-other-role',pg_temp.m13(407),pg_temp.m13(408),120) claimed;
insert into m13_results values('other-role-dispatched',pg_catalog.jsonb_build_object(
  'outcome',private.mark_enrollment_control_request_dispatched(
    ((select value->>'transitionId' from m13_results where name='other-role-resume')::uuid),
    pg_temp.m13(407))));
insert into m13_results values('other-role-failed',pg_catalog.jsonb_build_object(
  'outcome',private.record_enrollment_control_failure(
    ((select value->>'transitionId' from m13_results where name='other-role-resume')::uuid),
    pg_temp.m13(407),'provider_rejected',true)));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='other-role-failed'),
  'operator_required','a permanent Resume failure settles safely for operator recovery');
select is((select count(*)::integer from app.enrollment_holds
  where sequence_enrollment_id=pg_temp.m13(264) and cause='replied_on_other_role'
    and cleared_at is null),1,'a failed Resume restores the exact cleared hold');
set local role provena_web;
insert into m13_results values('other-role-retry',private.resume_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(131),pg_temp.m13(264),pg_temp.m13(309)));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='other-role-retry'),
  'resume_requested','the restored hold permits an explicit safe retry');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(264) and kind='resume'
    and cause='replied_on_other_role'),2,
  'failure and retry remain distinct immutable Resume generations');
set local role provena_worker;
insert into m13_results select 'other-role-retry-claim',pg_catalog.to_jsonb(claimed)
from private.claim_enrollment_control_request(
  ((select value->>'transitionId' from m13_results where name='other-role-retry')::uuid),
  'm13-other-role-retry',pg_temp.m13(409),pg_temp.m13(410),120) claimed;
insert into m13_results values('other-role-retry-dispatched',pg_catalog.jsonb_build_object(
  'outcome',private.mark_enrollment_control_request_dispatched(
    ((select value->>'transitionId' from m13_results where name='other-role-retry')::uuid),
    pg_temp.m13(409))));
insert into m13_results select 'other-role-retry-readback',pg_catalog.to_jsonb(readback)
from private.record_enrollment_resumed(
  ((select value->>'transitionId' from m13_results where name='other-role-retry')::uuid),
  pg_temp.m13(409),2,pg_catalog.jsonb_build_object(
    'providerCampaignId',pg_temp.m13(192),'scope','lead',
    'observedAt',pg_catalog.clock_timestamp()+interval '1 second',
    'leadState','active','leadInterestStatus',null)) readback;
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results
  where name='other-role-retry-readback'),'resumed',
  'provider-confirmed positive Resume settles through exact lead readback');
select ok((select status='active' and resumed_at is not null
    from app.sequence_enrollments where id=pg_temp.m13(264))
  and not exists(select 1 from app.enrollment_holds
    where sequence_enrollment_id=pg_temp.m13(264) and cleared_at is null),
  'confirmed Resume activates the enrollment and leaves no causal hold');

-- A reply on another Role arrives after Resume crossed its HTTP boundary.
-- Keep the exact owner until readback, then compensate in that same lane.
update app.sequence_enrollments set status='paused' where id=pg_temp.m13(264);
insert into app.enrollment_holds(sequence_enrollment_id,company_id,
  campaign_membership_id,cause,applied_by_actor_kind)
values(pg_temp.m13(264),pg_temp.m13(121),pg_temp.m13(254),'mailbox_unusable','system');
set local role provena_web;
insert into m13_results values('reply-race-resume',private.resume_enrollment(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(131),pg_temp.m13(264),pg_temp.m13(5100)));
set local role provena_worker;
insert into m13_results select 'reply-race-claim',pg_catalog.to_jsonb(claimed)
from private.claim_enrollment_control_request(
  ((select value->>'transitionId' from m13_results where name='reply-race-resume')::uuid),
  'reply-race',pg_temp.m13(5101),pg_temp.m13(5102),120) claimed;
insert into m13_results values('reply-race-dispatched',pg_catalog.jsonb_build_object(
  'outcome',private.mark_enrollment_control_request_dispatched(
    ((select value->>'transitionId' from m13_results where name='reply-race-resume')::uuid),
    pg_temp.m13(5101))));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='reply-race-dispatched'),
  'dispatched','the raced Resume really acquired and crossed the dispatch fence');
insert into app.enrollment_holds(sequence_enrollment_id,company_id,
  campaign_membership_id,cause,applied_by_actor_kind,applied_by_provider_connection_id)
values(pg_temp.m13(264),pg_temp.m13(121),pg_temp.m13(254),
  'replied_on_other_role','provider',pg_temp.m13(141));
update app.sequence_enrollments set status='stopping' where id=pg_temp.m13(264);
set local role provena_worker;
insert into m13_results select 'reply-race-stale',pg_catalog.to_jsonb(readback)
from private.record_enrollment_resumed(
  ((select value->>'transitionId' from m13_results where name='reply-race-resume')::uuid),
  pg_temp.m13(5101),999,pg_catalog.jsonb_build_object(
    'providerCampaignId',pg_temp.m13(192),'scope','lead',
    'observedAt',pg_catalog.clock_timestamp()+interval '1 second',
    'leadState','active','leadInterestStatus',null)) readback;
reset role; set local role provena_migrator;
select ok((select state='running' and claim_token=pg_temp.m13(5101)
  from app.enrollment_control_transitions where id=(
    select (value->>'transitionId')::uuid from m13_results where name='reply-race-resume')),
  'stale-generation readback cannot retire the live Resume claim');
set local role provena_worker;
insert into m13_results select 'reply-race-readback',pg_catalog.to_jsonb(readback)
from private.record_enrollment_resumed(
  ((select value->>'transitionId' from m13_results where name='reply-race-resume')::uuid),
  pg_temp.m13(5101),3,pg_catalog.jsonb_build_object(
    'providerCampaignId',pg_temp.m13(192),'scope','lead',
    'observedAt',pg_catalog.clock_timestamp()+interval '1 second',
    'leadState','active','leadInterestStatus',null)) readback;
reset role; set local role provena_migrator;
select is((select state from app.enrollment_control_transitions where id=(
  select (value->>'transitionId')::uuid from m13_results where name='reply-race-resume')),
  'done','exact active readback settles the old Resume as evidence');
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(264) and control_generation=4
    and kind='stop' and cause='replied_on_other_role' and outbox_event_id is not null),1,
  'readback atomically appends the reply Stop after the exact Resume');
select is((select status::text from app.sequence_enrollments where id=pg_temp.m13(264)),
  'stopping','provider Resume readback cannot expose a replied-on-other-Role member as active');
select is((select count(*)::integer from app.enrollment_holds
  where sequence_enrollment_id=pg_temp.m13(264) and cause='replied_on_other_role'
    and cleared_at is null),1,'compensation preserves the independent reply hold');
set local role provena_worker;
insert into m13_results select 'reply-race-duplicate',pg_catalog.to_jsonb(readback)
from private.record_enrollment_resumed(
  ((select value->>'transitionId' from m13_results where name='reply-race-resume')::uuid),
  pg_temp.m13(5101),3,pg_catalog.jsonb_build_object(
    'providerCampaignId',pg_temp.m13(192),'scope','lead',
    'observedAt',pg_catalog.clock_timestamp()+interval '1 second',
    'leadState','active','leadInterestStatus',null)) readback;
reset role; set local role provena_migrator;
select is((select count(*)::integer from app.enrollment_control_transitions
  where sequence_enrollment_id=pg_temp.m13(264) and control_generation>3),1,
  'duplicate old Resume readback cannot append another Stop');

insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.m13(132),pg_temp.m13(121),'Senior SDR','active','UTC',pg_temp.m13(111));
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.m13(172),pg_temp.m13(121),pg_temp.m13(132),pg_temp.m13(111));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,
  schema_version,created_by_member_id,origin,content_hash) values
  (pg_temp.m13(184),pg_temp.m13(172),pg_temp.m13(121),1,1,pg_temp.m13(111),
   'cpl_edited',pg_catalog.repeat('e',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.m13(185),pg_temp.m13(184),1,0,'Other Role','<p>First.</p>','[]'),
  (pg_temp.m13(186),pg_temp.m13(184),2,3,null,'<p>Follow-up.</p>','[]');
update app.campaigns set current_version_id=pg_temp.m13(184) where id=pg_temp.m13(172);
insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at) values
  (pg_temp.m13(225),pg_temp.m13(132),pg_temp.m13(201),pg_temp.m13(236),now());
insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
  company_id,from_state,to_state,actor_kind,source_type,occurred_at) values
  (pg_temp.m13(235),pg_temp.m13(225),1,pg_temp.m13(132),pg_temp.m13(121),
   null,'surfaced','system','manual',now()),
  (pg_temp.m13(236),pg_temp.m13(225),2,pg_temp.m13(132),pg_temp.m13(121),
   'surfaced','replied','system','manual',now());
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.m13(242),pg_temp.m13(172),pg_temp.m13(184),pg_temp.m13(111),
   'm13-other-role-batch',now(),pg_catalog.repeat('f',64));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,published_at,status,
  selected_contact_method_id) values
  (pg_temp.m13(255),pg_temp.m13(172),pg_temp.m13(184),pg_temp.m13(242),
   pg_temp.m13(225),pg_temp.m13(132),pg_temp.m13(201),now(),'enrolled',pg_temp.m13(211));
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,completed_at,
  provider_connection_id,idempotency_key,company_id,sending_inbox_id) values
  (pg_temp.m13(265),pg_temp.m13(255),pg_temp.m13(184),pg_temp.m13(225),
   pg_temp.m13(201),'email',pg_temp.m13(211),'replied',now(),pg_temp.m13(141),
   'm13-other-role-reply',pg_temp.m13(121),pg_temp.m13(161));

set local role provena_web;
insert into m13_results values('facet',private.load_member_sending_facets(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),array[pg_temp.m13(251)]));
insert into m13_results values('summary-page',private.load_member_sending_facets_with_summary(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),array[pg_temp.m13(251)]));
insert into m13_results values('summary-empty-page',private.load_member_sending_facets_with_summary(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),'{}'::uuid[]));
select is((select value->'summaryMembers' from m13_results where name='summary-page'),
  (select value->'summaryMembers' from m13_results where name='summary-empty-page'),
  'whole-campaign status refinements are independent of the visible page');
select is((select pg_catalog.jsonb_array_length(value->'members') from m13_results where name='summary-page'),
  1,'personal detail remains bounded to the protected page');
select is((select pg_catalog.jsonb_array_length(value->'members') from m13_results where name='summary-empty-page'),
  0,'an empty page exposes no personal detail');
reset role; set local role provena_migrator;
select is((select pg_catalog.jsonb_array_length(value->'summaryMembers') from m13_results where name='summary-page'),
  (select pg_catalog.count(*)::integer from app.campaign_memberships where campaign_id=pg_temp.m13(171)),
  'the summary covers exactly the campaign membership population');
select ok(not exists(select 1 from m13_results result,
  lateral pg_catalog.jsonb_array_elements(result.value->'summaryMembers') item
  where result.name='summary-page' and (item ? 'enrollment' or item ? 'candidateFirstName')),
  'whole-campaign summaries carry status operands without personal details');
select is((select value#>>'{members,0,candidateFirstName}' from m13_results
  where name='facet'),'Ari','the full facet projects the candidate first name');
select is((select value#>>'{members,0,enrollment,stepPosition}' from m13_results
  where name='facet'),'1','the full facet projects step N from durable execution history');
select is((select value#>>'{members,0,enrollment,stepCount}' from m13_results
  where name='facet'),'2','the full facet projects total campaign steps');
select is((select value#>>'{members,0,enrollment,campaignPaused}' from m13_results
  where name='facet'),'false','mailbox health remains distinct from a Role campaign pause');
select is((select value#>>'{members,0,enrollment,mailboxReleasable}' from m13_results
  where name='facet'),'true',
  'the facet reports a live, healthy and canonically warmed mailbox as releasable');
select is((select value#>>'{members,0,enrollment,repliedOnOtherRoleTitle}' from m13_results
  where name='facet'),'Senior SDR','the facet names the persisted other Role reply');

update app.provider_connections set status='disconnected',
  last_error_code='provider_unauthorized' where id=pg_temp.m13(141);
set local role provena_web;
insert into m13_results values('disconnected-summary',private.load_member_sending_facets(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),'{}'::uuid[]));
reset role; set local role provena_migrator;
update app.provider_connections set status='connected',last_error_code=null
where id=pg_temp.m13(141);
update app.sending_inboxes set halted_at=now(),halt_reason='bounce_rate',
  halt_rate=0.03,halt_window_sent_count=100,
  halt_evidence_hash=pg_catalog.repeat('a',64)
where sending_domain_id=pg_temp.m13(151) and retired_at is null;
set local role provena_web;
insert into m13_results values('halted-summary',private.load_member_sending_facets(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),'{}'::uuid[]));
reset role; set local role provena_migrator;
select is((select value#>>'{summary,notSendingReason}' from m13_results
  where name='disconnected-summary'),'provider_disconnected',
  'the whole-Role summary persists a disconnected provider independently of page rows');
select is((select value#>>'{summary,notSendingReason}' from m13_results
  where name='halted-summary'),'all_mailboxes_halted',
  'the whole-Role summary persists that every live mailbox is halted');
update app.sending_inboxes set halted_at=null,halt_reason=null,halt_rate=null,
  halt_window_sent_count=null,halt_evidence_hash=null
where sending_domain_id=pg_temp.m13(151) and retired_at is null;

update app.sequence_enrollments set status='stopped',completed_at=now()
where id=pg_temp.m13(261);
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  idempotency_key,company_id,sending_inbox_id,reassigned_from_enrollment_id) values
  (pg_temp.m13(266),pg_temp.m13(251),pg_temp.m13(181),pg_temp.m13(221),
   pg_temp.m13(201),'email',pg_temp.m13(211),'pending',pg_temp.m13(141),
   'm13-successor',pg_temp.m13(121),pg_temp.m13(1099),pg_temp.m13(261));
set local role provena_web;
insert into m13_results values('successor-facet',private.load_member_sending_facets(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),array[pg_temp.m13(251)]));
insert into m13_results values('empty-facet',private.load_member_sending_facets(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),'{}'::uuid[]));
reset role; set local role provena_migrator;
select is((select value#>>'{members,0,enrollment,enrollmentId}' from m13_results
  where name='successor-facet'),pg_temp.m13(266)::text,
  'the current successor dominates its superseded terminal enrollment');
select ok((select pg_catalog.jsonb_array_length(value->'members')=0
    and (value#>>'{summary,unmatchedReplyCount}')::integer=0
    from m13_results where name='empty-facet'),
  'an empty page still returns the complete Role-scoped summary');

update app.campaign_memberships set status='blocked',blocked_reason='suppressed'
where id=pg_temp.m13(251);
update app.sequence_enrollments set status='suppressed',completed_at=now()
where id=pg_temp.m13(266);
set local role provena_web;
insert into m13_results values('suppressed-facet',private.load_member_sending_facets(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),array[pg_temp.m13(251)]));
reset role; set local role provena_migrator;
update app.campaign_memberships set blocked_reason='lead_rejected'
where id=pg_temp.m13(251);
set local role provena_web;
insert into m13_results values('lead-rejected-facet',private.load_member_sending_facets(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),array[pg_temp.m13(251)]));
reset role; set local role provena_migrator;
update app.campaign_memberships set blocked_reason='email_bounced',
  selected_contact_method_id=null where id=pg_temp.m13(251);
update app.sequence_enrollments set status='bounced' where id=pg_temp.m13(266);
set local role provena_web;
insert into m13_results values('bounced-facet',private.load_member_sending_facets(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),array[pg_temp.m13(251)]));
reset role; set local role provena_migrator;
select is((select value#>'{members,0,summary}' from m13_results
  where name='suppressed-facet'),'null'::jsonb,
  'a real suppressed membership leaves Publish blocked truth authoritative');
select is((select value#>'{members,0,summary}' from m13_results
  where name='lead-rejected-facet'),'null'::jsonb,
  'a real lead-rejected membership leaves Publish blocked truth authoritative');
select is((select value#>'{members,0,summary}' from m13_results
  where name='bounced-facet'),'null'::jsonb,
  'a real hard bounce leaves Publish bounced truth authoritative');
update app.members set status='revoked',revoked_at=now()
where id=pg_temp.m13(111);
set local role provena_web;
insert into m13_results values('revoked-facet',private.load_member_sending_facets(
  pg_temp.m13(111),pg_temp.m13(101),pg_temp.m13(171),'{}'::uuid[]));
reset role; set local role provena_migrator;
select is((select value->>'outcome' from m13_results where name='revoked-facet'),
  'actor_forbidden','revocation closes the next protected facet read');
select ok(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.evaluate_mailbox_health(uuid,timestamp with time zone)'::regprocedure),
    'for update')>0 and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.resume_mailbox_sends(uuid,uuid,uuid,uuid)'::regprocedure),
    'for update')>0,
  'health and Resume commands retain explicit row locks for concurrent callers');

select is((select minimum_runtime_revision from app.schema_revisions
  where revision='20260908065000'),'20260908022000',
  'the facet migration preserves the database runtime compatibility floor');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc
  where oid='private.load_member_sending_facets(uuid,uuid,uuid,uuid[])'::regprocedure),1,
  'the facet signature is unique');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc
  where oid='private.load_role_contact_counts(uuid,uuid,uuid)'::regprocedure),1,
  'the Role count signature is unique');

select * from finish();
rollback;
