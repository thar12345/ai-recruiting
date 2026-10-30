-- Retained provider HTML resolves a sequence slot without weakening identity or copy checks.
begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261023154803' and minimum_runtime_revision='20261021042258'),'retry migration preserves compatibility with older runtimes');
select has_function('private','retry_retained_sending_attribution',array['uuid','timestamp with time zone'],'retained attribution has a protected worker door');
select ok(pg_catalog.has_function_privilege('provena_worker','private.retry_retained_sending_attribution(uuid,timestamptz)','EXECUTE'),'worker can retry retained attribution');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),('provena_web'),('provena_release_operator'),('provena_backup')) caller(name)
  cross join (values ('private.retry_retained_sending_attribution(uuid,timestamptz)'),('private.list_retryable_sending_attribution(integer,timestamptz)')) door(signature)
  where pg_catalog.has_function_privilege(caller.name,door.signature,'EXECUTE')),'other roles cannot read or repair private evidence');
grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.s23(n integer) returns uuid language sql immutable as $fn$
  select ('65000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.s23(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s23(11),pg_temp.s23(1),'snd23-member@example.test','SND23 Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s23(21),'SND23 Company','snd23-company','UTC',pg_temp.s23(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s23(31),pg_temp.s23(21),'SND23 Role','active','UTC',pg_temp.s23(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.s23(51),'instantly','global','global','Synthetic Instantly','connected',
    '{"preserved":{"owner":"probe"}}','{}',now(),pg_temp.s23(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provider_connection_id,created_by_member_id) values
  (pg_temp.s23(41),pg_temp.s23(21),pg_temp.s23(31),'example.test'::extensions.citext,
    'warming',now()-interval '30 days',pg_temp.s23(51),pg_temp.s23(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,provider_connection_id,created_at,
    warmup_started_at) values
  (pg_temp.s23(61),pg_temp.s23(41),pg_temp.s23(21),'sender',
    'sender@example.test'::extensions.citext,'Synthetic','Sender','Recruiter',
    'ready',true,pg_temp.s23(51),'2026-08-02T00:00:00Z','2026-08-03T00:00:00Z');
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s23(71),pg_temp.s23(21),pg_temp.s23(31),pg_temp.s23(11));
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
    internal_id,external_id,metadata_json,first_seen_at) values
  (pg_temp.s23(82),pg_temp.s23(51),'campaign','provider_campaign',pg_temp.s23(81),
    pg_temp.s23(91)::text,'{}','2026-08-01T00:00:00Z');
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,provider_mapping_id,launch_state,desired_state,
    desired_generation,created_at) values
  (pg_temp.s23(81),pg_temp.s23(71),pg_temp.s23(31),pg_temp.s23(21),pg_temp.s23(61),
    pg_temp.s23(51),pg_temp.s23(82),'created','inactive',1,'2026-08-03T00:00:00Z');

-- One fully scoped provisional send. The immutable serialization carries the
-- exact provider payload; the release member carries the recipient merge value.
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash) values
  (pg_temp.s23(101),pg_temp.s23(71),pg_temp.s23(21),1,1,pg_temp.s23(11),
    'cpl_edited',repeat('1',64));
insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
  subject_template,body_template,template_variables_json) values
  (pg_temp.s23(102),pg_temp.s23(101),1,0,'Hello {first_name}',
    '<p>Hello' || pg_catalog.chr(160) || '{first_name} &amp; team</p>','["{first_name}"]'),
  (pg_temp.s23(103),pg_temp.s23(101),2,3,null,'<p>Following up</p>','[]');
update app.campaigns set current_version_id=pg_temp.s23(101) where id=pg_temp.s23(71);
insert into app.people(id,full_name) values(pg_temp.s23(111),'Ada Synthetic');
insert into app.contact_methods(id,person_id,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at) values
  (pg_temp.s23(112),pg_temp.s23(111),'personal','ada@example.test',
    'ada@example.test','verified','2026-09-10T10:00:00Z','2026-09-10T09:00:00Z',
    '2026-09-10T10:00:00Z');
select candidacy_id into temporary table s23_candidacy from private.open_candidacy(
  pg_temp.s23(31),pg_temp.s23(111),'system',null,null,null,null,'snd23_fixture',null,
  '2026-09-10T09:00:00Z',null,null);
select outcome into temporary table s23_transition from private.transition_candidate((select candidacy_id from s23_candidacy),
  'cpl_approved','member',pg_temp.s23(11),null,null,null,'review_action',null,null,
  null,'2026-09-10T09:05:00Z',null,null,null);
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
  published_by_member_id,idempotency_key,confirmed_at,request_hash) values
  (pg_temp.s23(113),pg_temp.s23(71),pg_temp.s23(101),pg_temp.s23(11),'snd23-attribution',
    '2026-09-10T09:10:00Z',private.campaign_publication_request_hash(
      array[(select candidacy_id from s23_candidacy)]));
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
  publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id) values
  (pg_temp.s23(114),pg_temp.s23(71),pg_temp.s23(101),pg_temp.s23(113),
    (select candidacy_id from s23_candidacy),pg_temp.s23(31),pg_temp.s23(111),
    'email_eligible','2026-09-10T09:10:00Z',pg_temp.s23(112));
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
  company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at) values
  (pg_temp.s23(115),pg_temp.s23(81),pg_temp.s23(71),pg_temp.s23(31),pg_temp.s23(21),
    'launch','serialise','done',1,repeat('2',64),
    jsonb_build_object('campaignVersionId',pg_temp.s23(101)),'2026-09-10T09:20:00Z');
insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,
  transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,
  requested_at,acknowledged_at,prepared_request_hash,pinned_source_json) values
  (pg_temp.s23(116),pg_temp.s23(81),pg_temp.s23(71),pg_temp.s23(115),pg_temp.s23(101),
    repeat('3',64),jsonb_build_array(jsonb_build_object('body','<p>Hello' || pg_catalog.chr(160) || '{{firstName}} &amp; team</p>',
      'position',1,'providerDelay',3,'providerStep','0_0_0','sourceStepId',pg_temp.s23(102),
      'sourcePosition',1,'subject','Hello {{firstName}}'),jsonb_build_object('body','<p>Following up</p>',
      'position',2,'providerDelay',0,'providerStep','0_1_0','sourceStepId',pg_temp.s23(103),
      'sourcePosition',2,'subject','')),1,'2026-09-10T09:15:00Z',
    '2026-09-10T09:20:00Z',repeat('4',64),'{}');
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
  ramp_day,sent_count) values
  (pg_temp.s23(21),pg_temp.s23(61),'2026-09-10',
   '{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,"minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,"rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC","weekdays":[1,2,3,4,5],"windowStartMinute":540,"windowEndMinute":1020},"releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,"rateMinimumSends":50}',
   'UTC','2026-09-10T09:00:00Z','2026-09-10T17:00:00Z',10,1,0);
insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,
  provider_campaign_id,sending_inbox_id,ledger_day,run_id,slot_key,request_hash,
  serialization_id,desired_generation,sender_inputs_json,policy_snapshot_json,
  frozen_member_count,excluded_json,state,correlation_id,settled_at)
select pg_temp.s23(117),pg_temp.s23(21),pg_temp.s23(31),pg_temp.s23(71),pg_temp.s23(101),
  pg_temp.s23(81),pg_temp.s23(61),'2026-09-10',pg_temp.s23(118),'attribution',repeat('5',64),
  pg_temp.s23(116),1,'{}',ledger.policy_snapshot_json,1,
  '{"schemaVersion":1,"excluded":[]}','settled',pg_temp.s23(119),'2026-09-10T09:30:00Z'
from app.mailbox_send_ledger as ledger where ledger.sending_inbox_id=pg_temp.s23(61)
  and ledger.policy_day='2026-09-10';
insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
  candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
  company_id,sending_inbox_id,release_batch_id,released_at,enrolled_at,idempotency_key) values
  (pg_temp.s23(120),pg_temp.s23(114),pg_temp.s23(101),
    (select candidacy_id from s23_candidacy),pg_temp.s23(111),'email',pg_temp.s23(112),
    'active',pg_temp.s23(51),pg_temp.s23(21),pg_temp.s23(61),pg_temp.s23(117),
    '2026-09-10T09:30:00Z','2026-09-10T09:30:00Z','snd23-enrollment');
insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,
  sequence_enrollment_id,campaign_membership_id,candidacy_id,person_id,contact_method_id,
  normalized_email,frozen_first_name,outcome,evidence_kind,provider_lead_id,settled_at) values
  (pg_temp.s23(117),pg_temp.s23(61),pg_temp.s23(120),pg_temp.s23(114),
    (select candidacy_id from s23_candidacy),pg_temp.s23(111),pg_temp.s23(112),
    'ada@example.test','Ada','accepted','per_item_response','lead-1',
    '2026-09-10T09:30:00Z');
insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,
  person_id,provider_campaign_id,sequence_enrollment_id,provider_lead_id,claimed_at) values
  (pg_temp.s23(61),pg_temp.s23(21),'ada@example.test',pg_temp.s23(111),pg_temp.s23(81),
    pg_temp.s23(120),'lead-1','2026-09-10T09:30:00Z');
insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,
  provider_connection_id,status) values
  (pg_temp.s23(121),pg_temp.s23(21),pg_temp.s23(31),(select candidacy_id from s23_candidacy),
    pg_temp.s23(71),'email',pg_temp.s23(51),'open');
insert into app.enrollment_conversations(sequence_enrollment_id,conversation_id,company_id,
  role_id,candidacy_id,campaign_id) values
  (pg_temp.s23(120),pg_temp.s23(121),pg_temp.s23(21),pg_temp.s23(31),
    (select candidacy_id from s23_candidacy),pg_temp.s23(71));


insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s23(123),pg_temp.s23(120),pg_temp.s23(101),pg_temp.s23(51),'email',
  (select candidacy_id from s23_candidacy),pg_temp.s23(102),'scheduled','2026-09-10T12:00:00Z',1);

insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,
  provider_connection_id,channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
values(pg_temp.s23(124),pg_temp.s23(120),pg_temp.s23(101),pg_temp.s23(51),'email',
  (select candidacy_id from s23_candidacy),pg_temp.s23(103),'scheduled','2026-09-13T12:00:00Z',1);
insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,company_id,
  sending_inbox_id,ledger_day,planned_send_at)
select id,sequence_enrollment_id,pg_temp.s23(21),pg_temp.s23(61),scheduled_for::date,scheduled_for
from app.sequence_step_executions where sequence_enrollment_id=pg_temp.s23(120);
set constraints all immediate;

create function pg_temp.webhook(resource text, occurred timestamptz, digest text, mailbox text default 'sender@example.test', recipient text default 'ada@example.test')
returns uuid language plpgsql as $fn$
declare inbox_id uuid:=pg_catalog.gen_random_uuid(); result_id uuid; dedupe_id uuid;
begin
  insert into app.webhook_dedupe_keys(provider_connection_id,event_type,payload_sha256,dedupe_key,expires_at)
  values(pg_temp.s23(51),'email_sent',digest,digest,pg_catalog.now()+interval '7 days') returning id into dedupe_id;
  insert into app.webhook_inbox(id,provider_connection_id,provider,webhook_dedupe_key_id,event_type,
    payload_json,payload_sha256,signature_verified_at,received_at,next_attempt_at,retention_expires_at,correlation_id)
  values(inbox_id,pg_temp.s23(51),'instantly',dedupe_id,'email_sent','{}',digest,
    occurred,occurred,occurred,occurred+interval '30 days',pg_temp.s23(119));
  select observation_id into result_id from private.record_sending_observation(
    pg_temp.s23(51),'send','webhook',inbox_id,case when resource is null then null else 'email' end,resource,occurred,occurred,digest,
    pg_temp.s23(120),null,pg_temp.s23(119),null,pg_temp.s23(91)::text,
    mailbox,recipient,null);
  return result_id;
end
$fn$;
create function pg_temp.confirm(observation uuid)
returns text language sql as $fn$
  select outcome from private.record_send_confirmed(pg_temp.s23(120),observation,
    null,null,null,(select occurred_at from app.sending_observations where id=observation),
    (select occurred_at from app.sending_observations where id=observation),pg_temp.s23(119));
$fn$;


insert into app.campaign_steps(id,campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
values(pg_temp.s23(104),pg_temp.s23(101),3,6,null,'<p>Last follow-up</p>','[]');
create function pg_temp.member_progress() returns jsonb language sql as $fn$
  select private.load_member_sending_facets(pg_temp.s23(11),pg_temp.s23(1),pg_temp.s23(71),array[pg_temp.s23(114)]);
$fn$;
grant execute on function pg_temp.member_progress() to provena_web;
select pg_temp.webhook('retained-first','2026-09-10T12:00:00Z',repeat('a',64)) id into temporary table first_report;
select is(pg_temp.confirm((select id from first_report)),'recorded','first send is recorded');
select pg_temp.webhook('retained-followup','2026-09-13T12:00:00Z',repeat('b',64)) id into temporary table followup_report;
select is(pg_temp.confirm((select id from followup_report)),'recorded','follow-up send is recorded');
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s23(51),
  'retained-first','first-rfc',pg_temp.s23(91)::text,'sender@example.test','ada@example.test',
  '0_0_0','Hello Ada','<p>Hello Ada & team</p>','2026-09-10T12:00:00Z','2026-09-10T12:00:05Z',
  'unresolved',array[(select id from first_report)],'execution_evidence_not_found','2026-09-10T12:02:00Z')),
  'acknowledged','retain the historical refusal before comparison was corrected');
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s23(51),
  'retained-followup','followup-rfc',pg_temp.s23(91)::text,'sender@example.test','ada@example.test',
  '0_1_0','Re: Hello Ada','<p>Following up</p>','2026-09-13T12:00:00Z','2026-09-13T12:00:05Z',
  'unresolved',array[(select id from followup_report)],'execution_evidence_not_found','2026-09-13T12:02:00Z')),
  'acknowledged','follow-up also remains unresolved without the original subject proof');
select is((select count(*) from private.sending_outbound_execution_candidates((select id from first_report)) c
  where c.provider_position=1 and c.subject='Hello Ada' and private.sending_bodies_match(c.body_text,'<p>Hello Ada & team</p>')),
  1::bigint,'current comparison proves retained first-send text with provider ampersand and space conversion');
select ok(private.sequence_slot_send_time(pg_temp.s23(120),2) is null,
  'reproduces the stale progress despite two recorded sends');
select is((select count(*) from private.sending_outbound_execution_candidates((select id from followup_report)) where provider_position=2),
  0::bigint,'follow-up candidates are blocked by the unlinked first send');
select is((select count(*) from private.list_retryable_sending_attribution(50,'2026-09-13T13:00:00Z')),2::bigint,
  'retained evidence remains discoverable after a provider cursor would have advanced');
set local role provena_web;
select is(pg_temp.member_progress()#>>'{members,0,enrollment,stepPosition}','1','Member projection reproduces Step 1 before repair');
select is(pg_temp.member_progress()#>>'{members,0,enrollment,stepCount}','3','the sequence has three steps');
set local role provena_migrator;
create temporary table retained_before as select id,evidence_sha256,acknowledged_at,retention_expires_at
  from app.sending_outbound_evidence_acknowledgements where provider_connection_id=pg_temp.s23(51);
create temporary table message_count_before as select count(*) n from app.messages;
create temporary table ledger_before as select sum(sent_count) n from app.mailbox_send_ledger;
create temporary table outbox_before as select count(*) n from app.outbox_events;
grant select on first_report,followup_report,retained_before,message_count_before,ledger_before to provena_worker;
set local role provena_worker;
select is((select outcome from private.retry_retained_sending_attribution(
  (select id from retained_before order by acknowledged_at limit 1),'2026-09-13T13:00:00Z')),
  'attributed','worker repairs the historical first-send attribution');
select is((select outcome from private.retry_retained_sending_attribution(
  (select id from retained_before order by acknowledged_at desc limit 1),'2026-09-13T13:00:00Z')),
  'attributed','worker then resolves the inherited-subject follow-up');
select is((select outcome from private.retry_retained_sending_attribution(
  (select id from retained_before order by acknowledged_at desc limit 1),'2026-09-13T13:00:00Z')),
  'ineligible','replaying the successful retry is harmless');
select is((select count(*) from private.list_retryable_sending_attribution(50,'2026-09-13T13:10:00Z')),0::bigint,
  'repaired evidence leaves the retry queue');
set local role provena_web;
select is(pg_temp.member_progress()#>>'{members,0,enrollment,stepPosition}','2','Member projection shows Step 2 after evidence repair');
set local role provena_migrator;
select is((select status from app.sequence_enrollments where id=pg_temp.s23(120)),'active','step three remains unsent and the sequence remains active');
select ok(private.sequence_slot_send_time(pg_temp.s23(120),2) is not null,'follow-up now contributes to sequence progress');
select is((select sequence_step_execution_id from app.sending_observations where id=(select id from followup_report)),
  pg_temp.s23(124),'the exact second-step execution is linked');
select is((select count(*) from app.messages),(select n from message_count_before),'repair creates no additional message');
select is((select sum(sent_count) from app.mailbox_send_ledger),(select n from ledger_before),'repair never counts or sends another email');
select is((select count(*) from app.outbox_events),(select n from outbox_before),'repair schedules no new provider side effect');
select ok(not exists(select 1 from retained_before before join app.sending_outbound_evidence_acknowledgements after using(id)
  where before.evidence_sha256<>after.evidence_sha256 or before.acknowledged_at<>after.acknowledged_at
    or before.retention_expires_at<>after.retention_expires_at),'immutable evidence and retention stay unchanged');
select pg_temp.webhook('retained-mismatch','2026-09-13T14:00:00Z',repeat('c',64)) id into temporary table mismatch_report;
select is(pg_temp.confirm((select id from mismatch_report)),'recorded','another physical send can be recorded with unknown copy');
select is((select outcome from private.acknowledge_sending_outbound_evidence(pg_temp.s23(51),
  'retained-mismatch','mismatch-rfc',pg_temp.s23(91)::text,'sender@example.test','ada@example.test',
  '0_1_0','Re: Hello Ada','<p>Different words</p>','2026-09-13T14:00:00Z','2026-09-13T14:00:05Z',
  'unresolved',array[(select id from mismatch_report)],'execution_evidence_not_found','2026-09-13T14:02:00Z')),
  'acknowledged','retain nonmatching content rather than guessing from the ordinal');
select id into temporary table mismatch_evidence from app.sending_outbound_evidence_acknowledgements where provider_resource_id='retained-mismatch';
grant select on mismatch_evidence to provena_worker;
set local role provena_worker;
select is((select outcome from private.retry_retained_sending_attribution((select id from mismatch_evidence),'2026-09-13T14:03:00Z')),
  'unresolved','different copy cannot be attributed');
select is((select count(*) from private.list_retryable_sending_attribution(1,'2026-09-13T14:04:00Z')),0::bigint,'unresolved evidence waits before retrying');
select is((select count(*) from private.list_retryable_sending_attribution(1,'2026-09-13T14:09:00Z')),1::bigint,'unresolved evidence becomes due again independently of provider cursors');
select throws_ok($$select * from private.list_retryable_sending_attribution(101,'2026-09-13T14:09:00Z')$$,'22023','Sending attribution retry input is invalid.','retry scan is bounded');
select is((select outcome from private.retry_retained_sending_attribution((select id from mismatch_evidence),'2027-01-01T00:00:00Z')),'ineligible','expired evidence is never reused');
set local role provena_migrator;
select ok((select sequence_step_execution_id is null from app.sending_observations where id=(select id from mismatch_report)),'unmatched physical send keeps its copy unknown');
select ok(not exists(select 1 from app.sequence_slot_fulfillments where observation_id=(select id from mismatch_report)),'unmatched copy does not invent sequence progress');
select * from finish();
rollback;
