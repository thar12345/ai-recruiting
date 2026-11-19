-- A late send webhook still attributes its step when it names the exact provider email.
begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261118221512' and minimum_runtime_revision='20261117030958'),'late webhook attribution is expand-only for older runtimes');
select has_function('private','list_relevant_provisional_sends_with_resource',array['uuid','jsonb','integer','integer','bigint'],'worker has a lookup that returns the provisional email id');
select ok(pg_catalog.has_function_privilege('provena_worker','private.list_relevant_provisional_sends_with_resource(uuid,jsonb,integer,integer,bigint)','EXECUTE'),'worker can read provisional email ids');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),('provena_web'),('provena_release_operator'),('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,'private.list_relevant_provisional_sends_with_resource(uuid,jsonb,integer,integer,bigint)','EXECUTE')),'other roles cannot read provisional sends');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),('provena_web'),('provena_worker'),('provena_release_operator'),('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,'private.sending_exact_email_send_observations(uuid,text,text,text,text)','EXECUTE')),'exact email owners stay internal to the attribution doors');
grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.s24(n integer) returns uuid language sql immutable as $fn$
  select ('66000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s24(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s24(11),pg_temp.s24(1),'snd24-member@example.test','SND24 Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s24(21),'SND24 Company','snd24-company','UTC',pg_temp.s24(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s24(31),pg_temp.s24(21),'SND24 Role','active','UTC',pg_temp.s24(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s24(51),'instantly','global','global','Synthetic Instantly','connected',
    '{"preserved":{"owner":"probe"}}','{}',now(),pg_temp.s24(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provider_connection_id,created_by_member_id) values
  (pg_temp.s24(41),pg_temp.s24(21),pg_temp.s24(31),'example.test'::extensions.citext,
    'warming',now()-interval '30 days',pg_temp.s24(51),pg_temp.s24(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,provider_connection_id,created_at,
    warmup_started_at) values
  (pg_temp.s24(61),pg_temp.s24(41),pg_temp.s24(21),'sender',
    'sender@example.test'::extensions.citext,'Synthetic','Sender','Recruiter',
    'ready',true,pg_temp.s24(51),'2026-08-02T00:00:00Z','2026-08-03T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s24(71),pg_temp.s24(21),pg_temp.s24(31),pg_temp.s24(11));
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
    internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s24(82),pg_temp.s24(51),'campaign','provider_campaign',pg_temp.s24(81),
    pg_temp.s24(91)::text,'{}','2026-08-01T00:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,provider_mapping_id,launch_state,desired_state,
    desired_generation,created_at) values
  (pg_temp.s24(81),pg_temp.s24(71),pg_temp.s24(31),pg_temp.s24(21),pg_temp.s24(61),
    pg_temp.s24(51),pg_temp.s24(82),'created','inactive',1,'2026-08-03T00:00:00Z');

-- One fully scoped provisional send. The immutable serialization carries the
-- exact provider payload; the release member carries the recipient merge value.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s24(101),pg_temp.s24(71),pg_temp.s24(21),1,1,pg_temp.s24(11),
    'cpl_edited',repeat('1',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s24(102),pg_temp.s24(101),1,0,'Hello {first_name}',
    '<p>Hello' || pg_catalog.chr(160) || '{first_name} &amp; team</p>','["{first_name}"]'),
  (pg_temp.s24(103),pg_temp.s24(101),2,3,null,'<p>Following up</p>','[]');
update app.campaigns set current_version_id=pg_temp.s24(101) where id=pg_temp.s24(71);
insert into app.people(id,full_name) values(pg_temp.s24(111),'Ada Synthetic');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.s24(112),pg_temp.s24(111),'personal','ada@example.test',
    'ada@example.test','verified','2026-09-10T10:00:00Z','2026-09-10T09:00:00Z',
    '2026-09-10T10:00:00Z');
select candidacy_id into temporary table s24_candidacy from private.open_candidacy(
  pg_temp.s24(31),pg_temp.s24(111),'system',null,null,null,null,'snd24_fixture',null,
  '2026-09-10T09:00:00Z',null,null);
select outcome into temporary table s24_transition from private.transition_candidate((select candidacy_id from s24_candidacy),
  'cpl_approved','member',pg_temp.s24(11),null,null,null,'review_action',null,null,
  null,'2026-09-10T09:05:00Z',null,null,null);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.s24(113),pg_temp.s24(71),pg_temp.s24(101),pg_temp.s24(11),'snd24-attribution',
    '2026-09-10T09:10:00Z',private.campaign_publication_request_hash(
      array[(select candidacy_id from s24_candidacy)]));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id) values
  (pg_temp.s24(114),pg_temp.s24(71),pg_temp.s24(101),pg_temp.s24(113),
    (select candidacy_id from s24_candidacy),pg_temp.s24(31),pg_temp.s24(111),
    'email_eligible','2026-09-10T09:10:00Z',pg_temp.s24(112));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at) values
  (pg_temp.s24(115),pg_temp.s24(81),pg_temp.s24(71),pg_temp.s24(31),pg_temp.s24(21),
    'launch','serialise','done',1,repeat('2',64),
    jsonb_build_object('campaignVersionId',pg_temp.s24(101)),'2026-09-10T09:20:00Z');
insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,
  transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,
  requested_at,acknowledged_at,prepared_request_hash,pinned_source_json) values
  (pg_temp.s24(116),pg_temp.s24(81),pg_temp.s24(71),pg_temp.s24(115),pg_temp.s24(101),
    repeat('3',64),jsonb_build_array(jsonb_build_object('body','<p>Hello' || pg_catalog.chr(160) || '{{firstName}} &amp; team</p>',
      'position',1,'providerDelay',3,'providerStep','0_0_0','sourceStepId',pg_temp.s24(102),
      'sourcePosition',1,'subject','Hello {{firstName}}'),jsonb_build_object('body','<p>Following up</p>',
      'position',2,'providerDelay',0,'providerStep','0_1_0','sourceStepId',pg_temp.s24(103),
      'sourcePosition',2,'subject','')),1,'2026-09-10T09:15:00Z',
    '2026-09-10T09:20:00Z',repeat('4',64),'{}');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count) values
  (pg_temp.s24(21),pg_temp.s24(61),'2026-09-10',
   '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
   'UTC','2026-09-10T09:00:00Z','2026-09-10T17:00:00Z',10,1,0);
insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,
  provider_campaign_id,sending_inbox_id,ledger_day,run_id,slot_key,request_hash,
  serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,
  frozen_member_count,excluded_json,state,correlation_id,settled_at)
select pg_temp.s24(117),pg_temp.s24(21),pg_temp.s24(31),pg_temp.s24(71),pg_temp.s24(101),
  pg_temp.s24(81),pg_temp.s24(61),'2026-09-10',pg_temp.s24(118),'attribution',repeat('5',64),
  pg_temp.s24(116),1,'{}',ledger.policy_snapshot_json,1,
  '{"schemaVersion":1,"excluded":[]}','settled',pg_temp.s24(119),'2026-09-10T09:30:00Z'
from app.mailbox_send_ledger as ledger where ledger.sending_inbox_id=pg_temp.s24(61)
  and ledger.policy_day='2026-09-10';
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,release_batch_id,released_at,enrolled_at,idempotency_key) values
  (pg_temp.s24(120),pg_temp.s24(114),pg_temp.s24(101),
    (select candidacy_id from s24_candidacy),pg_temp.s24(111),'email',pg_temp.s24(112),
    'active',pg_temp.s24(51),pg_temp.s24(21),pg_temp.s24(61),pg_temp.s24(117),
    '2026-09-10T09:30:00Z','2026-09-10T09:30:00Z','snd24-enrollment');
insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,
  sequence_enrollment_id,campaign_membership_id,candidacy_id,person_id,contact_method_id,
  normalized_email,frozen_first_name,outcome,evidence_kind,provider_lead_id,settled_at) values
  (pg_temp.s24(117),pg_temp.s24(61),pg_temp.s24(120),pg_temp.s24(114),
    (select candidacy_id from s24_candidacy),pg_temp.s24(111),pg_temp.s24(112),
    'ada@example.test','Ada','accepted','per_item_response','lead-1',
    '2026-09-10T09:30:00Z');
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,
  person_id,provider_campaign_id,sequence_enrollment_id,provider_lead_id,claimed_at) values
  (pg_temp.s24(61),pg_temp.s24(21),'ada@example.test',pg_temp.s24(111),pg_temp.s24(81),
    pg_temp.s24(120),'lead-1','2026-09-10T09:30:00Z');
insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,
  provider_connection_id,status) values
  (pg_temp.s24(121),pg_temp.s24(21),pg_temp.s24(31),(select candidacy_id from s24_candidacy),
    pg_temp.s24(71),'email',pg_temp.s24(51),'open');
insert into app.enrollment_conversations(sequence_enrollment_id,conversation_id,company_id,
  role_id,candidacy_id,campaign_id) values
  (pg_temp.s24(120),pg_temp.s24(121),pg_temp.s24(21),pg_temp.s24(31),
    (select candidacy_id from s24_candidacy),pg_temp.s24(71));


insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s24(123),pg_temp.s24(120),pg_temp.s24(101),pg_temp.s24(51),'email',
  (select candidacy_id from s24_candidacy),pg_temp.s24(102),'scheduled','2026-09-10T12:00:00Z',1);

insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s24(124),pg_temp.s24(120),pg_temp.s24(101),pg_temp.s24(51),'email',
  (select candidacy_id from s24_candidacy),pg_temp.s24(103),'scheduled','2026-09-13T12:00:00Z',1);
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,company_id,
  sending_inbox_id,ledger_day,planned_send_at)
select id,sequence_enrollment_id,pg_temp.s24(21),pg_temp.s24(61),scheduled_for::date,scheduled_for
from app.sequence_step_executions where sequence_enrollment_id=pg_temp.s24(120);
set constraints all immediate;

create function pg_temp.webhook(resource text, occurred timestamptz, digest text, mailbox text default 'sender@example.test', recipient text default 'ada@example.test')
returns uuid language plpgsql as $fn$
declare inbox_id uuid:=pg_catalog.gen_random_uuid(); result_id uuid; dedupe_id uuid;
begin
  insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
  values(pg_temp.s24(51),'email_sent',digest,digest,pg_catalog.now()+interval '7 days') returning id into dedupe_id;
  insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,
    payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
  values(inbox_id,pg_temp.s24(51),'instantly',dedupe_id,'email_sent','{}',digest,
    occurred,occurred,occurred,occurred+interval '30 days',pg_temp.s24(119));
  select observation_id into result_id from private.record_sending_observation(
    pg_temp.s24(51),'send','webhook',inbox_id,case when resource is null then null else 'email' end,resource,occurred,occurred,digest,
    pg_temp.s24(120),null,pg_temp.s24(119),null,pg_temp.s24(91)::text,
    mailbox,recipient,null);
  return result_id;
end
$fn$;
create function pg_temp.confirm(observation uuid)
returns text language sql as $fn$
  select outcome from private.record_send_confirmed(pg_temp.s24(120),observation,
    null,null,null,(select occurred_at from app.sending_observations where id=observation),
    (select occurred_at from app.sending_observations where id=observation),pg_temp.s24(119));
$fn$;

create function pg_temp.history(resource text, step text, subject text, body text, occurred timestamptz)
returns jsonb language sql as $fn$
  select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('providerResourceId',resource,
    'externalMessageId',resource||'-rfc','providerCampaignId',pg_temp.s24(91)::text,
    'mailboxAddress','sender@example.test','recipientAddress','ada@example.test','providerStep',step,
    'subject',subject,'bodyText',body,'occurredAt',occurred,'createdAt',occurred+interval '5 seconds'));
$fn$;
create function pg_temp.lookup(resource text, step text, subject text, body text, occurred timestamptz)
returns jsonb language sql as $fn$
  select value from private.list_relevant_provisional_sends(pg_temp.s24(51),
    pg_temp.history(resource,step,subject,body,occurred),8,50,60000);
$fn$;
create function pg_temp.strand(resource text, step text, subject text, body text, occurred timestamptz,
  recipient text default 'ada@example.test')
returns text language sql as $fn$
  select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s24(51),resource,resource||'-rfc',
    pg_temp.s24(91)::text,'sender@example.test',recipient,step,subject,body,occurred,
    occurred+interval '5 seconds','unresolved',array[]::uuid[],'send_callback_unobserved',occurred+interval '10 minutes');
$fn$;

-- Production shape: Instantly stored the first email at 12:00:00 and delivered
-- its callback, stamped 12:04:38, outside the 60 second occurrence window.
select pg_temp.webhook('late-first','2026-09-10T12:04:38Z',repeat('a',64)) id into temporary table first_report;
select is(pg_temp.confirm((select id from first_report)),'recorded','late first callback is recorded as a physical send');
select is(pg_temp.lookup('late-first','0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z')->>'state',
  'candidate','the exact provider email id matches outside the occurrence window');
select is(pg_temp.lookup('late-first','0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z')#>>'{observation,observationId}',
  (select id::text from first_report),'the candidate is the late callback');
select ok(not (pg_temp.lookup('late-first','0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z')->'observation' ? 'providerResourceId'),
  'the original lookup keeps its shape for older runtimes');
select is((select value#>>'{observation,providerResourceId}' from private.list_relevant_provisional_sends_with_resource(pg_temp.s24(51),
    pg_temp.history('late-first','0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z'),8,50,60000)),
  'late-first','the worker lookup returns the provisional email id');
select is(pg_temp.lookup('other-email','0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:04:30Z')->>'state',
  'unobserved','a different provider email is not matched even inside the window');

select is(pg_temp.strand('late-first','0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z'),
  'acknowledged','reproduces the history row stranded as a missed callback');
select pg_temp.webhook('late-followup','2026-09-13T12:05:00Z',repeat('b',64)) id into temporary table followup_report;
select is(pg_temp.confirm((select id from followup_report)),'recorded','late follow-up callback is recorded');
-- A runtime older than this revision refuses the exact late callback by time.
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s24(51),'late-followup',
    'late-followup-rfc',pg_temp.s24(91)::text,'sender@example.test','ada@example.test','0_1_0','Re: Hello Ada',
    '<p>Following up</p>','2026-09-13T12:00:00Z','2026-09-13T12:00:05Z','unresolved',
    array[(select id from followup_report)],'evidence_not_found','2026-09-13T12:10:00Z')),
  'acknowledged','the follow-up is retained the way an older runtime refuses it');
select is(pg_temp.strand('no-owner','0_1_0','Re: Hello Ada','<p>Following up</p>','2026-09-13T15:00:00Z'),
  'acknowledged','a genuinely missed callback is retained too');
select ok(private.sequence_completion_send_time(pg_temp.s24(120)) is null,
  'reproduces the sequence that cannot complete');
select is((select count(*) from private.list_retryable_sending_attribution(50,'2026-09-13T16:00:00Z')),2::bigint,
  'only stranded rows with an exact unbound owner are retried');

create temporary table retained_before as select id,provider_resource_id,evidence_sha256,acknowledged_at,retention_expires_at
  from app.sending_outbound_evidence_acknowledgements where provider_connection_id=pg_temp.s24(51);
create temporary table message_count_before as select count(*) n from app.messages;
create temporary table ledger_before as select sum(sent_count) n from app.mailbox_send_ledger;
create temporary table outbox_before as select count(*) n from app.outbox_events;
grant select on retained_before to provena_worker;
set local role provena_worker;
select is((select outcome from private.retry_retained_sending_attribution(
  (select id from retained_before where provider_resource_id='late-first'),'2026-09-13T16:00:00Z')),
  'attributed','worker attributes the late first send by its email id');
select is((select outcome from private.retry_retained_sending_attribution(
  (select id from retained_before where provider_resource_id='late-followup'),'2026-09-13T16:00:00Z')),
  'attributed','worker then attributes the late follow-up');
select is((select outcome from private.retry_retained_sending_attribution(
  (select id from retained_before where provider_resource_id='late-followup'),'2026-09-13T16:00:00Z')),
  'ineligible','replaying the successful retry is harmless');
select is((select outcome from private.retry_retained_sending_attribution(
  (select id from retained_before where provider_resource_id='no-owner'),'2026-09-13T16:00:00Z')),
  'ineligible','a missed callback with no exact owner is never guessed');
select is((select count(*) from private.list_retryable_sending_attribution(50,'2026-09-13T16:10:00Z')),0::bigint,
  'repaired evidence leaves the retry queue');
set local role provena_migrator;
select is((select sequence_step_execution_id from app.sending_observations where id=(select id from first_report)),
  pg_temp.s24(123),'the late first callback is linked to the first step');
select is((select sequence_step_execution_id from app.sending_observations where id=(select id from followup_report)),
  pg_temp.s24(124),'the late follow-up is linked to the second step');
select is((select disposition||':'||observation_ids::text from app.sending_outbound_evidence_acknowledgements
  where provider_connection_id=pg_temp.s24(51) and provider_resource_id='late-first'),
  'attributed:["'||(select id from first_report)||'"]','the history row is now attributed to its callback');
select is((select status::text from app.sequence_enrollments where id=pg_temp.s24(120)),'completed_no_response',
  'the sequence completes once every step is attributed');
select is((select count(*) from app.messages),(select n from message_count_before),'repair creates no additional message');
select is((select sum(sent_count) from app.mailbox_send_ledger),(select n from ledger_before),'repair never counts or sends another email');
select is((select count(*) from app.outbox_events),(select n from outbox_before),'repair schedules no new provider side effect');
select ok(not exists(select 1 from retained_before before join app.sending_outbound_evidence_acknowledgements after using(id)
  where before.evidence_sha256<>after.evidence_sha256 or before.acknowledged_at<>after.acknowledged_at
    or before.retention_expires_at<>after.retention_expires_at),'immutable evidence and retention stay unchanged');

-- An owner whose recorded recipient differs from the history row is never queued.
select pg_temp.webhook('identity-mismatch','2026-09-15T10:05:00Z',repeat('d',64)) id into temporary table mismatch_report;
select is(pg_temp.confirm((select id from mismatch_report)),'recorded','another exact callback is recorded');
select is(pg_temp.strand('identity-mismatch','0_1_0','Re: Hello Ada','<p>Following up</p>','2026-09-15T10:00:00Z',
  'grace@example.test'),'acknowledged','its history row names another recipient');
select is((select count(*) from private.list_retryable_sending_attribution(50,'2026-09-15T11:00:00Z')),0::bigint,
  'an exact email id cannot cross recipient identity');

-- Finalizing a delivery closes the stalled completion task raised for it.
create temporary table stalled_inbox as select webhook_inbox_id as id, pg_catalog.gen_random_uuid() as claim
  from app.sending_observations where id=(select id from followup_report);
select ok(private.raise_operator_task('sending_attention','sending_completion_evidence_stalled:'||(select id from stalled_inbox),
  'webhook_inbox',(select id from stalled_inbox),'sending_completion_evidence_stalled') is not null,'a stalled completion task is open');
select ok(private.raise_operator_task('sending_attention','unrelated_attention:'||(select id from stalled_inbox),
  'webhook_inbox',(select id from stalled_inbox),'unrelated_attention') is not null,'an unrelated task is open for the same delivery');
update app.webhook_inbox set status='processing',claimed_by='process-webhook-inbox-v1',
  claim_token=(select claim from stalled_inbox),lease_expires_at='2026-09-15T12:05:00Z',last_attempt_at='2026-09-15T12:00:00Z'
  where id=(select id from stalled_inbox);
select is((select outcome from private.finalize_webhook_delivery((select id from stalled_inbox),(select claim from stalled_inbox),
  'applied','2026-09-15T12:01:00Z')),'finalized','the completion delivery is finalized');
select is((select status from app.operator_tasks where dedupe_key='sending_completion_evidence_stalled:'||(select id from stalled_inbox)),
  'completed','the stalled completion task closes with its delivery');
select is((select status from app.operator_tasks where dedupe_key='unrelated_attention:'||(select id from stalled_inbox)),
  'open','other tasks for the delivery stay open');

-- A callback without an email id still relies on the occurrence window.
select pg_temp.webhook(null,'2026-09-14T10:05:00Z',repeat('c',64)) id into temporary table idless_report;
select is(pg_temp.confirm((select id from idless_report)),'recorded','a callback without an email id is recorded');
select is(pg_temp.lookup('idless-late','0_1_0','Re: Hello Ada','<p>Following up</p>','2026-09-14T10:00:00Z')->>'state',
  'unobserved','without an email id a late callback is not matched');
select is(pg_temp.lookup('idless-near','0_1_0','Re: Hello Ada','<p>Following up</p>','2026-09-14T10:04:30Z')->>'state',
  'candidate','without an email id a callback inside the window still matches');
select * from finish();
rollback;
