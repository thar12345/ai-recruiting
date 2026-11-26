-- SND-07 worker-only runtime doors. Provider calls are not part of this test.
begin;
select plan(58);
grant provena_worker to postgres with inherit false, set true;

select is(
  (select revision from app.schema_revisions order by revision desc limit 1),
  '20261126060900',
  'the combined head includes Sending, Triage, Candidate Review, Sourcing through the contact summary correction, and the final Slack intro, inactive-owner, scheduling, and weekly approval migrations, and the checklist evidence v4, chat prompt v15, company facts stage and size and teaching chat prompt v16, and the checklist scan page cap migrations, and the checklist evidence v5 migration and the schema-only chat prompt v17 migration, and the teaching chat prompt v18 migration, and the forty-page checklist scan cap migration, and the chat prompt v19 migration, and the sourcing chat threads migration and the results overlap facet migration, and the sourcing review facets migration, and the candidate review Skip retirement migration, and the starting mailbox allowance migration, and the judgement lineage versions migration, and the review decision context migration, and the candidate decision lineage migration, and the post-introduction stage doors migration, and the approval reasons migration, and the criterion verdict corrections migration, and the company data-use policy migration, and the sourcing label samples migration, and the protected attribute rule usage migration, and the terminal candidate outcomes migration, and the sourcing sample labels migration, and scoped submission link normalization, and the training dataset reader migration, and the decision context focus view migration, and the pre-opt-in company creation revocation migration, and the reasonless approve wrapper retirement migration, and the nullable judgement signal prompt migration, and the sourcing judgement fail-closed migration, and the location routing chat prompt v21 migration, and the atomic Role intake suppression CSV migration, and formatted Slack submissions and client notes, and the sourcing read path indexes migration, and the bounded unfinished review runs read migration, and the sourcing results page scale migration, and the sourcing status read migration, and the company logo migration, and shared company sending domains, and the archive Role migration, and the job-fit chat prompt v22 migration, and the named employer chat prompt v23 migration, and the sourcing scan resume after judgement migration, and canonical candidate name population, and sending approval readiness, and explicit non-expiring sending approval, and activation of the reviewed triage reply draft prompt, and the LinkedIn profile imports migration, physical send identity and correction, and provider text-space comparison, and the role candidates read migration, and the role candidate detail read migration, and the sourcing chat turn stop migration, and the sourcing run stop migration, and the stopped search candidacy adoption migration, and retained send attribution retries, provider text ampersand comparison, and bounced send history acknowledgement, and ordered-domain forwarding and prompt-switch claim settlement and native Company Brain prompt activation, and the Exa chat sourcing foundation, and the role candidates found-by migration, and the sourcing chat prompt v24 migration, and the Exa scan pool exhaustion and continuation migration, and the sourcing version requirement labels migration, and the protected attribute usage provider migration, and the LinkedIn imports by chat migration, and the Exa judge evidence migration, and the profile judgement prompt v3 migration, and the sourcing chat prompt v25 migration, and the Slack card logo favicon service migration, and guarded unattempted launch recovery, and the Outreach bounced attention acknowledgement, and readable Slack transcript activation, and the Slack card preview with logo removal, and the once-per-call review suppression migration, and the page-scoped role candidates found-by migration, and the persist chunk suppression migration, and the sourcing judgement batch budget migration, and the sourcing chat prompt v26 migration, and the sending reconciliation speed migration, and the unused sourcing indexes migration, and the Sourcing card profiles migration, and the pending duplicate review migration, and the Exa Slack display fields migration, and the Company Brain claim reasoning settlement migration, and the agent conversation storage migration, and the agent tool read doors migration, and the sourcing run requester check migration, and the agent turn runtime migration, and the chat pilot enrollment migration, and the agent proposed actions migration, and the agent transcript retention migration, and the agent sourcing reads migration, and the AI run cost migration, and the agent job watches migration, and the agent audit context migration, and interested reply Slack notifications, and the agent sourcing briefs migration, and the agent company lookup migration, and the agent chat prompt v2 migration, and the hidden judgement verdicts migration, and the agent sourcing search migration, and the agent chat prompt v3 migration, and the agent pack review migration, and the agent sourcing find more migration, and the agent chat prompt v4 migration, and the agent batch decision context migration, and the agent chat prompt v5 migration, and the chat rollout migration, and archived system Instantly connection provenance, and the agent chat prompt v6 migration, and the Role activation migration, and the agent chat prompt v7 migration, and the agent chat prompt v8 migration, and the agent chat prompt v9 migration, and the agent chat prompt v10 migration, and the agent sourcing brief v2 migration, and the agent chat prompt v11 migration, and the historical reply ownership guard, client mailbox origin and capacity, reply ownership follow-up holds, historical reply review, and shared mailbox Triage reply capacity migrations, and client mailbox lifecycle, activation, inbound privacy, and bounded historical reply review migrations, and the candidate decision switch migration, and the candidate rejection reasons migration, and the late send webhook attribution migration, and the autonomous sourcing foundation migration, and the autonomous sourcing cycle targets migration, and the autonomous sourcing personas migration, and the autonomous sourcing searches migration, and the autonomous sourcing judgement migration, and the autonomous sourcing review migration, and the candidacy origin reads migration, and the autonomous sourcing persona prompt activation migration, and the autonomous sourcing judgement prompt activation migration, and the autonomous sourcing target list migration, and the autonomous sourcing target list edits migration, and the autonomous sourcing exclusions migration, and the autonomous sourcing member companies migration, and the autonomous sourcing target company prompt migration, and the autonomous sourcing target list builds migration, and the autonomous sourcing target company prompt activation migration, and the autonomous sourcing target list answer detail migration, and the autonomous sourcing reject sample migration, and the autonomous reject redaction migration, and the autonomous sourcing learnings migration, and the autonomous sourcing learning prompt migration, and the autonomous sourcing learning runs migration, and the autonomous sourcing approval learning migration, and the autonomous sourcing feedback prompts migration, and the autonomous sourcing advance migration, and the autonomous sourcing Role Brain suggestions migration, and the autonomous sourcing activity migration, and the market company tracking migration, and the market headcount backfill migration, and the market company snapshots migration, and the market signals migration, and the market news research prompt migration, and the market news research migration, and the market news research prompt activation migration, and the autonomous sourcing feedback prompts activation migration, and the autonomous sourcing learning prompt activation migration, and the autonomous sourcing market group migration, and the market signal reads migration, and the autonomous sourcing policy changes migration, and the autonomous sourcing policy remaining limits migration, and the autonomous sourcing review metrics migration, and the autonomous sourcing outcome metrics migration, and the autonomous sourcing judge replay migration, and the autonomous sourcing learning replay migration, and LinkedIn authoring, connection and verified sender context, admission, inactive preparation, CSV retirement, Members facts and inbox polling transport and delivery ledger migrations'
  '20261122202653',
  'the combined head includes Sending, Triage, Candidate Review, Sourcing through the contact summary correction, and the final Slack intro, inactive-owner, scheduling, and weekly approval migrations, and the checklist evidence v4, chat prompt v15, company facts stage and size and teaching chat prompt v16, and the checklist scan page cap migrations, and the checklist evidence v5 migration and the schema-only chat prompt v17 migration, and the teaching chat prompt v18 migration, and the forty-page checklist scan cap migration, and the chat prompt v19 migration, and the sourcing chat threads migration and the results overlap facet migration, and the sourcing review facets migration, and the candidate review Skip retirement migration, and the starting mailbox allowance migration, and the judgement lineage versions migration, and the review decision context migration, and the candidate decision lineage migration, and the post-introduction stage doors migration, and the approval reasons migration, and the criterion verdict corrections migration, and the company data-use policy migration, and the sourcing label samples migration, and the protected attribute rule usage migration, and the terminal candidate outcomes migration, and the sourcing sample labels migration, and scoped submission link normalization, and the training dataset reader migration, and the decision context focus view migration, and the pre-opt-in company creation revocation migration, and the reasonless approve wrapper retirement migration, and the nullable judgement signal prompt migration, and the sourcing judgement fail-closed migration, and the location routing chat prompt v21 migration, and the atomic Role intake suppression CSV migration, and formatted Slack submissions and client notes, and the sourcing read path indexes migration, and the bounded unfinished review runs read migration, and the sourcing results page scale migration, and the sourcing status read migration, and the company logo migration, and shared company sending domains, and the archive Role migration, and the job-fit chat prompt v22 migration, and the named employer chat prompt v23 migration, and the sourcing scan resume after judgement migration, and canonical candidate name population, and sending approval readiness, and explicit non-expiring sending approval, and activation of the reviewed triage reply draft prompt, and the LinkedIn profile imports migration, physical send identity and correction, and provider text-space comparison, and the role candidates read migration, and the role candidate detail read migration, and the sourcing chat turn stop migration, and the sourcing run stop migration, and the stopped search candidacy adoption migration, and retained send attribution retries, provider text ampersand comparison, and bounced send history acknowledgement, and ordered-domain forwarding and prompt-switch claim settlement and native Company Brain prompt activation, and the Exa chat sourcing foundation, and the role candidates found-by migration, and the sourcing chat prompt v24 migration, and the Exa scan pool exhaustion and continuation migration, and the sourcing version requirement labels migration, and the protected attribute usage provider migration, and the LinkedIn imports by chat migration, and the Exa judge evidence migration, and the profile judgement prompt v3 migration, and the sourcing chat prompt v25 migration, and the Slack card logo favicon service migration, and guarded unattempted launch recovery, and the Outreach bounced attention acknowledgement, and readable Slack transcript activation, and the Slack card preview with logo removal, and the once-per-call review suppression migration, and the page-scoped role candidates found-by migration, and the persist chunk suppression migration, and the sourcing judgement batch budget migration, and the sourcing chat prompt v26 migration, and the sending reconciliation speed migration, and the unused sourcing indexes migration, and the Sourcing card profiles migration, and the pending duplicate review migration, and the Exa Slack display fields migration, and the Company Brain claim reasoning settlement migration, and the agent conversation storage migration, and the agent tool read doors migration, and the sourcing run requester check migration, and the agent turn runtime migration, and the chat pilot enrollment migration, and the agent proposed actions migration, and the agent transcript retention migration, and the agent sourcing reads migration, and the AI run cost migration, and the agent job watches migration, and the agent audit context migration, and interested reply Slack notifications, and the agent sourcing briefs migration, and the agent company lookup migration, and the agent chat prompt v2 migration, and the hidden judgement verdicts migration, and the agent sourcing search migration, and the agent chat prompt v3 migration, and the agent pack review migration, and the agent sourcing find more migration, and the agent chat prompt v4 migration, and the agent batch decision context migration, and the agent chat prompt v5 migration, and the chat rollout migration, and archived system Instantly connection provenance, and the agent chat prompt v6 migration, and the Role activation migration, and the agent chat prompt v7 migration, and the agent chat prompt v8 migration, and the agent chat prompt v9 migration, and the agent chat prompt v10 migration, and the agent sourcing brief v2 migration, and the agent chat prompt v11 migration, and the historical reply ownership guard, client mailbox origin and capacity, reply ownership follow-up holds, historical reply review, and shared mailbox Triage reply capacity migrations, and client mailbox lifecycle, activation, inbound privacy, and bounded historical reply review migrations, and the candidate decision switch migration, and the candidate rejection reasons migration, and the late send webhook attribution migration and LinkedIn authoring, connection and verified sender context, admission, inactive preparation, CSV retirement, Members facts and inbox polling transport and delivery ledger and local control authority migrations'
);

select is(
  (select pg_catalog.count(*)::integer from (values
    ('private.ensure_mailbox_send_ledger(uuid,timestamp with time zone)'),
    ('private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,timestamp with time zone)'),
    ('private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb)'),
    ('private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint)'),
    ('private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'),
    ('private.read_sending_day_control_settlement(uuid,uuid,bigint,uuid,bigint)'),
    ('private.read_completed_sending_day_control(uuid)'),
    ('private.load_sending_day_command(uuid,uuid,uuid)'),
    ('private.list_sending_day_renewals(integer)'),
    ('private.fail_sending_day_command(uuid,text)')
  ) door(signature)
  where pg_catalog.has_function_privilege('provena_worker',door.signature,'EXECUTE')),
  10,
  'the worker can execute every SND-07 protected door'
);

select is(
  (select pg_catalog.count(*)::integer from (values
    ('private.ensure_mailbox_send_ledger(uuid,timestamp with time zone)'),
    ('private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid,timestamp with time zone)'),
    ('private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb)'),
    ('private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint)'),
    ('private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'),
    ('private.read_sending_day_control_settlement(uuid,uuid,bigint,uuid,bigint)'),
    ('private.read_completed_sending_day_control(uuid)'),
    ('private.load_sending_day_command(uuid,uuid,uuid)'),
    ('private.list_sending_day_renewals(integer)'),
    ('private.fail_sending_day_command(uuid,text)')
  ) door(signature), (values('provena_web'),('authenticated'),('anon'),('service_role')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,door.signature,'EXECUTE')),
  0,
  'web and generic API roles cannot execute SND-07 worker doors'
);

set local role provena_worker;

select throws_ok(
  $$select private.list_sending_day_renewals(201)$$,
  '22023','Sending day renewal limit is invalid.',
  'renewal discovery is bounded'
);

select is(
  private.load_sending_day_control_candidate(
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002','launch',
    '00000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000004'
  )->>'outcome',
  'unavailable',
  'the worker loader fails closed when its immutable transition is absent'
);

select is(
  private.recheck_sending_day_control(
    '00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000005',1,
    '00000000-0000-4000-8000-000000000006',1
  )->>'reason',
  'missing',
  'the pre-HTTP recheck refuses a missing durable control'
);

select is(
  private.settle_sending_day_control(
    '00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000005',1,
    '00000000-0000-4000-8000-000000000006',1,
    'confirmed','readback','00000000-0000-4000-8000-000000000007',null
  )->>'outcome',
  'stale',
  'atomic settlement changes nothing without the exact durable owner and effect fences'
);

reset role;

create function pg_temp.s7(n integer) returns uuid language sql immutable as $fn$
  select ('63000000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.s7_sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(seed,'sha256'),'hex');
$fn$;
create function pg_temp.s7_snapshot() returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_build_object('schemaVersion',1,
    'readiness',pg_catalog.jsonb_build_object('minimumWarmupHours',minimum_warmup_hours,
      'minimumHealthScore',minimum_health_score,'inboxDailySendCap',inbox_daily_send_cap),
    'dayPolicy',pg_catalog.jsonb_build_object('timeZone',send_time_zone,
      'weekdays',pg_catalog.to_jsonb(send_weekdays),'windowStartMinute',window_start_minute,
      'windowEndMinute',window_end_minute,'dailyCap',inbox_daily_send_cap,
      'rampStart',ramp_start,'rampIncrement',ramp_increment,
      'rampRestartDays',ramp_restart_days),
    'releaseIntervalMinutes',release_interval_minutes,'bounceRateHalt',bounce_rate_halt,
    'complaintRateHalt',complaint_rate_halt,'rateMinimumSends',rate_minimum_sends)
  from app.sending_policy where id;
$fn$;

insert into auth.users(id) values(pg_temp.s7(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s7(11),pg_temp.s7(1),'snd07@example.test','SND07 Fixture');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s7(21),'SND07 Company','snd07-company','UTC',pg_temp.s7(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s7(31),pg_temp.s7(21),'SND07 Role','active','UTC',pg_temp.s7(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.s7(41),'instantly','global','global','Synthetic Instantly','connected','{}','{}',
    timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-31 00:00:00+00',pg_temp.s7(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.s7(51),pg_temp.s7(21),pg_temp.s7(31),'snd07.example'::extensions.citext,
    'warming',timestamptz '2026-10-01 00:00:00+00',timestamptz '2026-10-02 00:00:00+00',
    pg_temp.s7(41),pg_temp.s7(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,provider_reported_daily_cap) values
  (pg_temp.s7(61),pg_temp.s7(51),pg_temp.s7(21),'sender',
    'sender@snd07.example'::extensions.citext,'Synthetic','Sender','Recruiter','ready',true,
    timestamptz '2026-08-01 00:00:00+00',99,pg_temp.s7(41),30);
-- Synthetic matching account proof, independent from this lane's day clock.
set local role provena_worker;
select private.record_sending_inbox_provisioned(pg_temp.s7(61),'sender@snd07.example');
set local role provena_migrator;
select private.record_sending_mailbox_identity_observation(i.id,i.identity_revision,i.provider_mapping_id,i.email::text,i.first_name,i.last_name,clock_timestamp()) from app.sending_inboxes i where i.id=pg_temp.s7(61);
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s7(71),pg_temp.s7(21),pg_temp.s7(31),pg_temp.s7(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s7(72),pg_temp.s7(71),pg_temp.s7(21),1,1,pg_temp.s7(11),'cpl_edited',pg_temp.s7_sha('copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.s7(72),1,0,'Synthetic subject','<p>Hello {first_name}.</p>','["{first_name}"]'),
  (pg_temp.s7(72),2,3,null,'<p>Synthetic follow-up.</p>','[]');
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at) values
  (pg_temp.s7(81),pg_temp.s7(41),'campaign','provider_campaign',pg_temp.s7(91),
    pg_temp.s7(901)::text,'{}',timestamptz '2026-10-01 00:00:00+00',
    timestamptz '2026-10-31 00:00:00+00');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id,launch_state,desired_state,desired_generation) values
  (pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),pg_temp.s7(61),
    pg_temp.s7(41),pg_temp.s7(81),'created','inactive',1);
update app.campaigns set status='launched',current_version_id=pg_temp.s7(72),
  launched_version_id=pg_temp.s7(72),launched_at=now(),
  client_reviewed_version_id=pg_temp.s7(72),client_reviewed_by_member_id=pg_temp.s7(11),
  client_reviewed_at=now() where id=pg_temp.s7(71);
update app.sending_policy set send_time_zone='America/New_York',
  send_weekdays='{1,2,3,4,5,6,7}'::smallint[],window_start_minute=480,
  window_end_minute=960,inbox_daily_send_cap=30,ramp_start=10,ramp_increment=4,
  ramp_restart_days=7 where id;

select is(
  private.ensure_mailbox_send_ledger(pg_temp.s7(91),timestamptz '2026-11-01 03:59:00+00')->>'policyDay',
  '2026-10-31','the injected instant opens the first ledger on its exact local policy day');
select ok((select ramp_day=1 and total_allowance=10 and sent_count=0 and released_count=0
  from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61) and policy_day=date '2026-10-31'),
  'the first day starts at ramp one with complete zero-valued evidence counters');
select ok(
  (private.ensure_mailbox_send_ledger(pg_temp.s7(91),timestamptz '2026-11-01 03:59:30+00')->>'created')::boolean is false
  and (select pg_catalog.count(*)=1 from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)),
  'replay within the same policy day returns the one existing ledger');

update app.sending_policy set window_start_minute=90,window_end_minute=180 where id;
select throws_ok(
  $$select private.ensure_mailbox_send_ledger('63000000-0000-4000-8000-000000000091',
    timestamptz '2026-11-01 04:00:00+00')$$,
  '22007',null,'a repeated DST wall time is refused instead of guessed');
update app.sending_policy set window_start_minute=480,window_end_minute=960 where id;
update app.mailbox_send_ledger set released_count=5 where sending_inbox_id=pg_temp.s7(61)
  and policy_day=date '2026-10-31';
select is(
  private.ensure_mailbox_send_ledger(pg_temp.s7(91),timestamptz '2026-11-01 04:00:00+00')->>'policyDay',
  '2026-11-01','the same authoritative instant crosses local midnight exactly once');
select ok((select ramp_day=1 and total_allowance=10
    and window_start_at=timestamptz '2026-11-01 13:00:00+00'
  from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61) and policy_day=date '2026-11-01'),
  'released but zero-sent history does not mature the ramp and the post-DST window is exact');

update app.mailbox_send_ledger set sent_count=1,released_count=1
where sending_inbox_id=pg_temp.s7(61) and policy_day=date '2026-11-01';

insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day,
  projected_followup_count,released_count,sent_count,carried_over_count,bounced_count,complained_count)
select pg_temp.s7(21),pg_temp.s7(61),day_value,pg_temp.s7_snapshot(),'America/New_York',
  day_window.window_start_at,day_window.window_end_at,30,day_value-date '2026-11-01',0,5,0,0,0,0
from pg_catalog.generate_series(date '2026-11-03',date '2026-11-09',interval '1 day') series(value)
cross join lateral (select series.value::date as day_value) day
cross join lateral private.sending_day_window(day_value,'America/New_York',480,960,
  '{1,2,3,4,5,6,7}'::smallint[]) day_window;
select ok((select opened->>'restarted'='true' and opened->>'rampDay'='1'
  from (select private.ensure_mailbox_send_ledger(pg_temp.s7(91),
    timestamptz '2026-11-10 17:00:00+00') opened) result),
  'seven complete calendar days with zero confirmed sends restart the ramp at one');
delete from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)
  and policy_day=date '2026-11-08';
select is(private.ensure_mailbox_send_ledger(pg_temp.s7(91),
  timestamptz '2026-11-11 17:00:00+00')->>'reason','history_incomplete',
  'a gap inside the bounded restart horizon fails closed');

insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values(pg_temp.s7(101),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
  'pause','pause','pending',1,pg_catalog.repeat('a',64),'{}',pg_temp.s7(11));
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(
    event_type='provena/provider-command.execute.requested.v1'
    and aggregate_type='provider_campaign_transition'
    and payload_json->>'recordId'=pg_temp.s7(101)::text)
  from app.outbox_events where aggregate_id=pg_temp.s7(101)),
  'an authorized pause transition emits one IDs-only provider-command event');
select private.enqueue_sending_day_command_event(pg_temp.s7(101),null);
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(101)),1,
  'replaying event production cannot duplicate the provider command');

insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values
  (pg_temp.s7(102),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
    'launch','create','pending',1,pg_catalog.repeat('b',64),'{}',pg_temp.s7(11)),
  (pg_temp.s7(103),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
    'join','create','pending',1,pg_catalog.repeat('c',64),'{}',pg_temp.s7(11));
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(102)
      and event_type='provena/provider-command.execute.requested.v1'),0,
  'Launch emits no provider command before inactive creation is done');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(103)
      and event_type='provena/provider-command.execute.requested.v1'),0,
  'Join emits no provider command before inactive creation is done');
update app.provider_campaign_transitions set state='done',settled_at=now()
  where id in (pg_temp.s7(102),pg_temp.s7(103));
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id in (pg_temp.s7(102),pg_temp.s7(103))
      and event_type='provena/provider-command.execute.requested.v1'),0,
  'a done Launch or Join still emits nothing until inactive creation is durably armed');
update app.provider_campaigns set desired_state='active' where id=pg_temp.s7(91);
select private.enqueue_sending_day_command_event(pg_temp.s7(102),
  (select outbox_event_id from app.provider_campaign_transitions where id=pg_temp.s7(102)));
select private.enqueue_sending_day_command_event(pg_temp.s7(103),
  (select outbox_event_id from app.provider_campaign_transitions where id=pg_temp.s7(103)));
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(
    command.causation_id=transition.outbox_event_id
    and command.payload_json->>'causationId'=transition.outbox_event_id::text)
  from app.provider_campaign_transitions transition
  join app.outbox_events command on command.aggregate_id=transition.id
    and command.event_type='provena/provider-command.execute.requested.v1'
  where transition.id=pg_temp.s7(102)),
  'Launch confirmation emits one command caused by its exact create event');
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(
    command.causation_id=transition.outbox_event_id
    and command.payload_json->>'causationId'=transition.outbox_event_id::text)
  from app.provider_campaign_transitions transition
  join app.outbox_events command on command.aggregate_id=transition.id
    and command.event_type='provena/provider-command.execute.requested.v1'
  where transition.id=pg_temp.s7(103)),
  'Join confirmation emits one command caused by its exact create event');

insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
values
  (pg_temp.s7(104),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
    'resume','update','pending',1,pg_catalog.repeat('d',64),'{}',pg_temp.s7(11)),
  (pg_temp.s7(105),pg_temp.s7(91),pg_temp.s7(71),pg_temp.s7(31),pg_temp.s7(21),
    'resume_sends','activate','pending',1,pg_catalog.repeat('e',64),'{}',pg_temp.s7(11));
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(causation_id is null)
  from app.outbox_events where aggregate_id=pg_temp.s7(104)
    and event_type='provena/provider-command.execute.requested.v1'),
  'Resume insertion emits one command without invented causation');
select ok((select pg_catalog.count(*)=1 and pg_catalog.bool_and(causation_id is null)
  from app.outbox_events where aggregate_id=pg_temp.s7(105)
    and event_type='provena/provider-command.execute.requested.v1'),
  'Resume-sends insertion emits one command without invented causation');

select private.enqueue_sending_day_command_event(pg_temp.s7(102),null);
select private.enqueue_sending_day_command_event(pg_temp.s7(103),null);
select private.enqueue_sending_day_command_event(pg_temp.s7(104),null);
select private.enqueue_sending_day_command_event(pg_temp.s7(105),null);
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(102)
      and event_type='provena/provider-command.execute.requested.v1'),1,
  'Launch command replay remains exactly once');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(103)
      and event_type='provena/provider-command.execute.requested.v1'),1,
  'Join command replay remains exactly once');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(104)
      and event_type='provena/provider-command.execute.requested.v1'),1,
  'Resume command replay remains exactly once');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_id=pg_temp.s7(105)
      and event_type='provena/provider-command.execute.requested.v1'),1,
  'Resume-sends command replay remains exactly once');

update app.provider_campaigns set observed_state='active' where id=pg_temp.s7(91);
select is(private.load_sending_day_control_candidate(
    pg_temp.s7(91),(select id from app.outbox_events where aggregate_id=pg_temp.s7(102)
      and event_type='provena/provider-command.execute.requested.v1'),
    'launch',(select correlation_id from app.outbox_events where aggregate_id=pg_temp.s7(102)
      and event_type='provena/provider-command.execute.requested.v1'),
    pg_temp.s7(190),timestamptz '2026-11-10 17:00:00+00')->>'reason',
  'provider_expiry_reopen_proof_required',
  'a prior-day active readback stays explicitly gated without SND-20 expiry and reopening proof');
select is((select pg_catalog.count(*)::integer from app.provider_campaign_control_requests
    where provider_campaign_id=pg_temp.s7(91) and operation='configure_day'),0,
  'the unproved next-day reopening gate allocates no provider effect');
update app.provider_campaigns set observed_state='inactive' where id=pg_temp.s7(91);

select ok(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.finalize_sending_launch(uuid,uuid,bigint)'::regprocedure),
  'desired_state=''active''')>0,
  'M12 additively replaces the launch finalizer so upgrade installs arm confirmed creates');

-- A real configured-before-open control must settle as current, while the
-- deferred activation becomes terminal no-dispatch evidence. At opening a new
-- activation can then claim without the abandoned predecessor blocking it.
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,projected_followup_count,released_count,sent_count,carried_over_count,
  bounced_count,complained_count)
values(pg_temp.s7(21),pg_temp.s7(61),(clock_timestamp() at time zone 'America/New_York')::date,
  pg_temp.s7_snapshot(),'America/New_York',date_trunc('milliseconds',clock_timestamp()+interval '5 minutes'),
  date_trunc('milliseconds',clock_timestamp()+interval '65 minutes'),10,1,0,0,0,0,0,0)
on conflict(sending_inbox_id,policy_day) do update set
  window_start_at=excluded.window_start_at,window_end_at=excluded.window_end_at,
  total_allowance=excluded.total_allowance;
set local role provena_worker;
create temporary table s7_day_results(name text primary key,value jsonb) on commit drop;
grant select,insert on s7_day_results to provena_worker,provena_migrator;
insert into s7_day_results select 'authorization',pg_catalog.to_jsonb(requested)
from private.request_provider_campaign_day_authorization(pg_temp.s7(91),
  (clock_timestamp() at time zone 'America/New_York')::date,1) requested;
set local role provena_migrator;
insert into app.provider_campaign_serializations(provider_campaign_id,campaign_id,
  transition_id,source_version_id,payload_hash,prepared_request_hash,pinned_source_json,
  step_mapping_json,desired_generation)
select pg_temp.s7(91),pg_temp.s7(71),(value->>'transition_id')::uuid,pg_temp.s7(72),
  pg_temp.s7_sha('day-payload'),pg_temp.s7_sha('day-request'),'{}','[]',1
from s7_day_results where name='authorization';
insert into s7_day_results select 'configure-readback',pg_catalog.jsonb_build_object(
  'externalId',pg_temp.s7(901)::text,'sourceVersionId',pg_temp.s7(72),
  'payloadSha256',pg_temp.s7_sha('day-payload'),'authorization',
  pg_catalog.jsonb_build_object('providerCampaignId',pg_temp.s7(91),'generation',1,
    'totalAllowance',10,'window',pg_catalog.jsonb_build_object(
      'policyDay',ledger.policy_day,
      'opensAt',pg_catalog.floor(extract(epoch from ledger.window_start_at)*1000)::bigint,
      'closesAt',pg_catalog.floor(extract(epoch from ledger.window_end_at)*1000)::bigint)))
from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=pg_temp.s7(61)
  and ledger.policy_day=(clock_timestamp() at time zone 'America/New_York')::date;
set local role provena_worker;
insert into s7_day_results select 'configure-enqueued',pg_catalog.to_jsonb(enqueued)
from private.enqueue_provider_campaign_control(pg_temp.s7(301),pg_temp.s7(91),
  'provider_campaign_transition',
  (select (value->>'transition_id')::uuid from s7_day_results where name='authorization'),
  'configure_day',pg_temp.s7_sha('configure'),1) enqueued;
insert into s7_day_results select 'configure-claim',pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s7(301),pg_temp.s7(302),pg_temp.s7(303),120) claimed;
insert into s7_day_results select 'configure-recheck',private.recheck_sending_day_control(
  pg_temp.s7(301),pg_temp.s7(302),1,pg_temp.s7(303),1);
select is((select value->>'outcome' from s7_day_results where name='configure-recheck'),'ready',
  'configure_day is authorized before the daily window opens');
insert into s7_day_results select 'configure-null-readback',private.settle_sending_day_control(
  pg_temp.s7(301),pg_temp.s7(302),1,pg_temp.s7(303),1,'confirmed','readback',
  pg_temp.s7(901)::text,null);
select is((select value->>'outcome' from s7_day_results where name='configure-null-readback'),'stale',
  'a genuinely claimed configure_day refuses confirmed settlement without readback');
set local role provena_migrator;
select ok((select state='claimed' and claim_token=pg_temp.s7(302)
  from app.provider_campaign_control_requests where id=pg_temp.s7(301)),
  'missing configure_day readback does not consume the current claim');
select ok((select authorization_state<>'confirmed' from app.provider_campaigns where id=pg_temp.s7(91))
  and not exists(select 1 from app.provider_campaign_control_settlement_receipts where request_id=pg_temp.s7(301)),
  'missing configure_day readback installs neither authorization nor a settlement receipt');
set local role provena_worker;
insert into s7_day_results select 'configure-settle',private.settle_sending_day_control(
  pg_temp.s7(301),pg_temp.s7(302),1,pg_temp.s7(303),1,'confirmed','readback',
  pg_temp.s7(901)::text,(select value from s7_day_results where name='configure-readback'));
select is((select value->>'projection' from s7_day_results where name='configure-settle'),'current',
  'verified configure_day settlement remains current before opening');
set local role provena_migrator;
select ok((select authorization_state='confirmed' and observed_state='inactive'
  from app.provider_campaigns where id=pg_temp.s7(91)),
  'pre-window configuration persists exact inactive authorization evidence');
set local role provena_worker;
insert into s7_day_results select 'before-opening-load',private.load_sending_day_control_candidate(
  pg_temp.s7(91),(select (value->>'transition_id')::uuid from s7_day_results where name='authorization'),
  'daily_opening',pg_temp.s7(307),pg_temp.s7(398),clock_timestamp());
select is((select value->>'outcome' from s7_day_results where name='before-opening-load'),
  'waiting_window','a configured healthy day waits before allocating an activation');
set local role provena_migrator;
select ok(not exists(select 1 from app.provider_campaign_control_requests
  where provider_campaign_id=pg_temp.s7(91) and operation='activate'),
  'overnight waiting creates no activation control or effect');
select ok((select state not in ('failed','ambiguous','superseded') from app.provider_campaign_transitions
  where id=(select (value->>'transition_id')::uuid from s7_day_results where name='authorization')),
  'normal waiting leaves the day authorization resumable');
set local role provena_worker;
insert into s7_day_results select 'activate-enqueued',pg_catalog.to_jsonb(enqueued)
from private.enqueue_provider_campaign_control(pg_temp.s7(304),pg_temp.s7(91),
  'provider_campaign_transition',
  (select (value->>'transition_id')::uuid from s7_day_results where name='authorization'),
  'activate',pg_temp.s7_sha('activate-before'),1) enqueued;
insert into s7_day_results select 'activate-claim',pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s7(304),pg_temp.s7(305),pg_temp.s7(306),120) claimed;
select is(private.load_sending_day_control_candidate(
  pg_temp.s7(91),(select (value->>'transition_id')::uuid from s7_day_results where name='authorization'),
  'daily_opening',pg_temp.s7(307),pg_temp.s7(399),clock_timestamp())->>'outcome',
  'candidate','an existing activation claim still reaches fenced reconciliation before opening');
insert into s7_day_results select 'activate-deferred',private.settle_sending_day_control(
  pg_temp.s7(304),pg_temp.s7(305),1,pg_temp.s7(306),1,
  'not_dispatched','not_dispatched',null,null);
set local role provena_migrator;
select is((select state from app.provider_campaign_control_requests where id=pg_temp.s7(304)),
  'abandoned','a pre-window activation deferral is terminal no-dispatch evidence, not a queued blocker');
update app.mailbox_send_ledger set window_start_at=date_trunc('milliseconds',clock_timestamp()-interval '5 minutes'),
  window_end_at=date_trunc('milliseconds',clock_timestamp()+interval '55 minutes')
where sending_inbox_id=pg_temp.s7(61)
  and policy_day=(clock_timestamp() at time zone 'America/New_York')::date;
update app.provider_campaigns provider set
  confirmed_window_start_at=ledger.window_start_at,confirmed_window_end_at=ledger.window_end_at
from app.mailbox_send_ledger ledger where provider.id=pg_temp.s7(91)
  and ledger.sending_inbox_id=provider.sending_inbox_id
  and ledger.policy_day=provider.authorized_ledger_day;
set local role provena_worker;
insert into s7_day_results select 'opening-load',private.load_sending_day_control_candidate(
  pg_temp.s7(91),(select (value->>'transition_id')::uuid from s7_day_results where name='authorization'),
  'daily_opening',pg_temp.s7(307),pg_temp.s7(308),clock_timestamp());
select is((select (value->>'outcome')||':'||(value->>'operation') from s7_day_results
  where name='opening-load'),'candidate:activate',
  'daily opening advances to a fresh activation after interactive deferral');
insert into s7_day_results select 'opening-enqueued',pg_catalog.to_jsonb(enqueued)
from private.enqueue_provider_campaign_control(pg_temp.s7(308),pg_temp.s7(91),
  'provider_campaign_transition',
  (select (value->>'transition_id')::uuid from s7_day_results where name='authorization'),
  'activate',pg_temp.s7_sha('activate-opening'),1) enqueued;
insert into s7_day_results select 'opening-claim',pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s7(308),pg_temp.s7(309),pg_temp.s7(310),120) claimed;
insert into s7_day_results select 'opening-recheck',private.recheck_sending_day_control(
  pg_temp.s7(308),pg_temp.s7(309),1,pg_temp.s7(310),1);
select ok((select value->>'outcome'='ready' and (value->>'predecessorUnresolved')::boolean is false
  and value->'dayControl'->>'status'='eligible' from s7_day_results where name='opening-recheck'),
  'opening-time activation has current authorization and no unresolved predecessor');
insert into s7_day_results select 'opening-no-dispatch',private.settle_sending_day_control(
  pg_temp.s7(308),pg_temp.s7(309),1,pg_temp.s7(310),1,
  'not_dispatched','not_dispatched',null,null);
set local role provena_migrator;
update app.provider_campaign_control_requests set state='abandoned'
where id=pg_temp.s7(308) and state='queued';

-- Preserve the preceding no-dispatch case and give its successor a distinct
-- owner/effect fence. Both configure and activate need the full dated readback;
-- a confirmed HTTP result alone cannot make the provider campaign live.
insert into s7_day_results select 'activation-readback',pg_catalog.jsonb_set(
  (select value from s7_day_results where name='configure-readback'),
  '{authorization,window}',pg_catalog.jsonb_build_object(
    'policyDay',ledger.policy_day,
    'opensAt',pg_catalog.floor(extract(epoch from ledger.window_start_at)*1000)::bigint,
    'closesAt',pg_catalog.floor(extract(epoch from ledger.window_end_at)*1000)::bigint))
from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=pg_temp.s7(61)
  and ledger.policy_day=(clock_timestamp() at time zone 'America/New_York')::date;
set local role provena_worker;
insert into s7_day_results select 'activation-enqueued',pg_catalog.to_jsonb(enqueued)
from private.enqueue_provider_campaign_control(pg_temp.s7(311),pg_temp.s7(91),
  'provider_campaign_transition',
  (select (value->>'transition_id')::uuid from s7_day_results where name='authorization'),
  'activate',pg_temp.s7_sha('activate-confirmed'),1) enqueued;
insert into s7_day_results select 'activation-claim',pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s7(311),pg_temp.s7(312),pg_temp.s7(313),120) claimed;
select is((select value->>'outcome' from s7_day_results where name='activation-claim'),'claimed',
  'a fresh activation claims after the no-dispatch predecessor without bypassing the ordered lane');
insert into s7_day_results select 'activation-null-readback',private.settle_sending_day_control(
  pg_temp.s7(311),pg_temp.s7(312),(claim.value->>'owner_generation')::bigint,
  pg_temp.s7(313),(claim.value->>'effect_generation')::bigint,
  'confirmed','readback',pg_temp.s7(901)::text,null)
from s7_day_results claim where claim.name='activation-claim';
select is((select value->>'outcome' from s7_day_results where name='activation-null-readback'),'stale',
  'a genuinely claimed activate refuses confirmed settlement without dated readback');
set local role provena_migrator;
select ok((select request.state='claimed' and provider.observed_state='inactive'
    and provider.launch_state<>'live' from app.provider_campaign_control_requests request
    join app.provider_campaigns provider on provider.id=request.provider_campaign_id
    where request.id=pg_temp.s7(311))
  and not exists(select 1 from app.provider_campaign_control_settlement_receipts where request_id=pg_temp.s7(311)),
  'missing activation readback retains the claim and cannot create live state or a receipt');
set local role provena_worker;
insert into s7_day_results select 'activation-settled',private.settle_sending_day_control(
  pg_temp.s7(311),pg_temp.s7(312),(claim.value->>'owner_generation')::bigint,
  pg_temp.s7(313),(claim.value->>'effect_generation')::bigint,
  'confirmed','readback',pg_temp.s7(901)::text,
  (select value from s7_day_results where name='activation-readback'))
from s7_day_results claim where claim.name='activation-claim';
select is((select value->>'projection' from s7_day_results where name='activation-settled'),'current',
  'the same activation claim settles current with the exact in-window readback');
set local role provena_migrator;
select ok((select provider.authorization_state='confirmed' and provider.observed_state='active'
    and provider.launch_state='live' and transition.state='done'
  from app.provider_campaigns provider join app.provider_campaign_transitions transition
    on transition.id=provider.authorized_transition_id where provider.id=pg_temp.s7(91)),
  'confirmed activation advances provider live state and completes its exact day transition');
select is((select count(*)::integer from app.provider_campaign_control_settlement_receipts
  where request_id=pg_temp.s7(311) and resolution='confirmed' and projection='current'),1,
  'successful activation records one current receipt under its exact owner and effect fences');

-- A closed weekday writes its zero-allowance ledger but allocates no provider
-- control, and the loader reports a plain wait. This separate fixture starts
-- inactive as before: carrying the previous active observation into a later
-- day correctly hits the unproven-expiry gate instead of this closed-day case.
update app.provider_campaigns set observed_state='inactive',launch_state='created'
where id=pg_temp.s7(91);
update app.sending_policy set send_weekdays='{1}'::smallint[] where id;
delete from app.mailbox_send_ledger where sending_inbox_id=pg_temp.s7(61)
  and policy_day=date '2027-01-03';
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,projected_followup_count,released_count,sent_count,carried_over_count,
  bounced_count,complained_count)
values(pg_temp.s7(21),pg_temp.s7(61),date '2027-01-03',pg_temp.s7_snapshot(),
  'America/New_York',null,null,0,1,0,0,0,0,0,0);
set local role provena_worker;
insert into s7_day_results select 'closed-authorization',pg_catalog.to_jsonb(requested)
from private.request_provider_campaign_day_authorization(pg_temp.s7(91),date '2027-01-03',1) requested;
insert into s7_day_results select 'closed-load',private.load_sending_day_control_candidate(
  pg_temp.s7(91),(select (value->>'transition_id')::uuid from s7_day_results where name='closed-authorization'),
  'daily_opening',pg_temp.s7(311),pg_temp.s7(312),timestamptz '2027-01-03 17:00:00+00');
select is((select value->>'outcome' from s7_day_results where name='closed-load'),'waiting_window',
  'a closed weekday reports waiting_window');
set local role provena_migrator;
select is((select count(*)::integer from app.provider_campaign_control_requests
  where subject_id=(select (value->>'transition_id')::uuid from s7_day_results
    where name='closed-authorization')),0,
  'a closed weekday allocates no provider control');

-- Durable least-recently-inspected ordering moves the first page behind the
-- remaining campaign, so a target beyond 100 progresses on the next sweep.
set local role provena_migrator;
update app.sending_policy set send_weekdays='{1,2,3,4,5,6,7}'::smallint[] where id;
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
select pg_temp.s7(4000+n),pg_temp.s7(21),'Fair Role '||n,'active','UTC',pg_temp.s7(11)
from generate_series(1,101) n;
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id)
select pg_temp.s7(5000+n),pg_temp.s7(21),pg_temp.s7(4000+n),
  ('fair-'||n||'.example')::extensions.citext,'warming',now()-interval '30 days',
  now()-interval '29 days',pg_temp.s7(41),pg_temp.s7(11)
from generate_series(1,101) n;
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,provider_reported_daily_cap)
select pg_temp.s7(6000+n),pg_temp.s7(5000+n),pg_temp.s7(21),'sender',
  ('sender@fair-'||n||'.example')::extensions.citext,'Fair','Sender','Recruiter',
  'ready',true,now()-interval '500 hours',99,pg_temp.s7(41),30
from generate_series(1,101) n;
insert into app.campaigns(id,company_id,role_id,created_by_member_id)
select pg_temp.s7(1000+n),pg_temp.s7(21),pg_temp.s7(4000+n),pg_temp.s7(11)
from generate_series(1,101) n;
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash)
select pg_temp.s7(2000+n),pg_temp.s7(1000+n),pg_temp.s7(21),1,1,pg_temp.s7(11),
  'cpl_edited',pg_temp.s7_sha('fair-copy-'||n) from generate_series(1,101) n;
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json)
select pg_temp.s7(2000+n),position,case position when 1 then 0 else 3 end,
  case position when 1 then 'Synthetic subject' else null end,
  '<p>Synthetic renewal.</p>','[]'::jsonb
from generate_series(1,101) n cross join generate_series(1,2) position;
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,launch_state,desired_state,desired_generation,last_reconciled_at)
select pg_temp.s7(3000+n),pg_temp.s7(1000+n),pg_temp.s7(4000+n),pg_temp.s7(21),
  pg_temp.s7(6000+n),pg_temp.s7(41),'queued','active',1,timestamptz '2000-01-01 00:00:00+00'
from generate_series(1,101) n;
update app.campaigns campaign set status='launched',current_version_id=version.id,
  launched_version_id=version.id,launched_at=now(),client_reviewed_version_id=version.id,
  client_reviewed_by_member_id=pg_temp.s7(11),client_reviewed_at=now()
from app.campaign_versions version where version.campaign_id=campaign.id
  and campaign.id between pg_temp.s7(1001) and pg_temp.s7(1101);
set local role provena_worker;
create temporary table s7_first_page as select * from private.list_sending_day_renewals(100);
create temporary table s7_second_page as select * from private.list_sending_day_renewals(100);
select is((select count(*)::integer from s7_first_page),100,
  'the renewal sweep remains bounded to its requested first page');
select ok(not exists(select 1 from s7_first_page where provider_campaign_id=pg_temp.s7(3101))
    and exists(select 1 from s7_second_page where provider_campaign_id=pg_temp.s7(3101)),
  'durable renewal ordering advances a campaign beyond the first 100 on the next sweep');
set local role provena_migrator;
select ok((select cursor_json ? 'afterProviderCampaignId'
    and last_succeeded_at is not null from app.integration_sync_cursors
    where provider_connection_id=pg_temp.s7(41) and resource_type='sending_day_renewal'),
  'renewal discovery persists its dedicated cursor after the later campaign');
select is((select last_reconciled_at from app.provider_campaigns where id=pg_temp.s7(3101)),
  timestamptz '2000-01-01 00:00:00+00',
  'renewal pagination never overwrites provider observation freshness');

create temporary table s7_results(name text primary key,value jsonb) on commit drop;
grant select,insert on s7_results to provena_worker;
set local role provena_worker;
insert into s7_results select 'enqueued',pg_catalog.to_jsonb(enqueued)
from private.enqueue_provider_campaign_control(pg_temp.s7(201),pg_temp.s7(91),
  'provider_campaign_transition',pg_temp.s7(101),'pause',pg_catalog.repeat('f',64),1) enqueued;
insert into s7_results select 'claimed',pg_catalog.to_jsonb(claimed)
from private.claim_provider_campaign_control(pg_temp.s7(201),pg_temp.s7(202),pg_temp.s7(203),120) claimed;
set local role provena_migrator;
-- This later race has a newer paused provider observation; the old claim must
-- preserve it even though an earlier generation really activated above.
update app.provider_campaigns set desired_generation=2,desired_state='paused',
  launch_state='paused',observed_state='paused',observed_generation=2
  where id=pg_temp.s7(91);
set local role provena_worker;
insert into s7_results select 'settled',private.settle_sending_day_control(
  pg_temp.s7(201),pg_temp.s7(202),1,pg_temp.s7(203),1,
  'confirmed','readback',pg_temp.s7(901)::text,null);
set local role provena_migrator;
select is((select value->>'projection' from s7_results where name='settled'),
  'evidence_only','a pause/generation race cannot project confirmed provider evidence as current');
select ok((select request.state='settled' and request.resolution='confirmed'
    and request.projection='evidence_only' and provider.launch_state='paused'
    and provider.observed_state='paused' and provider.observed_generation=2
  from app.provider_campaign_control_requests request
  join app.provider_campaigns provider on provider.id=request.provider_campaign_id
  where request.id=pg_temp.s7(201)),
  'the stale settlement is retained for recovery without making the campaign live');

select * from finish();
rollback;
