-- SND-06 blocking-review recovery: frozen launch input and fenced finalization.
-- Synthetic fixtures only. No provider is contacted and nothing sends.
begin;
select plan(44);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.s6(n integer) returns uuid language sql immutable as $fn$
  select ('62000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(seed, 'sha256'), 'hex');
$fn$;

insert into auth.users(id) values (pg_temp.s6(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.s6(11),pg_temp.s6(1),'snd06-member@example.test','SND06 Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.s6(21),'SND06 Company','snd06-company','UTC',pg_temp.s6(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.s6(31),pg_temp.s6(21),'SND06 Role','active','UTC',pg_temp.s6(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values
  (pg_temp.s6(51),'instantly','global','global','Synthetic Instantly','connected','{}','{}',now(),now(),pg_temp.s6(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
    provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.s6(41),pg_temp.s6(21),pg_temp.s6(31),'snd06.example'::extensions.citext,
    'warming',now()-interval '30 days',now()-interval '29 days',pg_temp.s6(51),pg_temp.s6(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
    last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
    provider_connection_id) values
  (pg_temp.s6(61),pg_temp.s6(41),pg_temp.s6(21),'one','one@snd06.example'::extensions.citext,
    'Original','Sender','Recruiter','ready',true,now()-interval '500 hours',99,pg_temp.s6(51)),
  (pg_temp.s6(62),pg_temp.s6(41),pg_temp.s6(21),'two','two@snd06.example'::extensions.citext,
    'Second','Sender','Recruiter','ready',true,now()-interval '500 hours',99,pg_temp.s6(51)),
  (pg_temp.s6(63),pg_temp.s6(41),pg_temp.s6(21),'three','three@snd06.example'::extensions.citext,
    'Third','Sender','Recruiter','ready',true,now()-interval '500 hours',99,pg_temp.s6(51));
\ir fixtures/sending-mailbox-identity.psql

insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.s6(71),pg_temp.s6(21),pg_temp.s6(31),pg_temp.s6(11));
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
    created_by_member_id,origin,content_hash) values
  (pg_temp.s6(81),pg_temp.s6(71),pg_temp.s6(21),1,1,pg_temp.s6(11),'cpl_edited',pg_temp.sha('copy'));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
    body_template,template_variables_json) values
  (pg_temp.s6(81),1,0,'Synthetic subject','<p>Hello {first_name}.</p>','["{first_name}"]'),
  (pg_temp.s6(81),2,3,null,'<p>Synthetic follow-up.</p>','[]');
update app.campaigns set status='launched',current_version_id=pg_temp.s6(81),
  launched_version_id=pg_temp.s6(81),launched_at=now(),
  client_reviewed_version_id=pg_temp.s6(81),client_reviewed_by_member_id=pg_temp.s6(11),
  client_reviewed_at=now() where id=pg_temp.s6(71);

insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
    provider_connection_id,launch_state,desired_state,desired_generation) values
  (pg_temp.s6(91),pg_temp.s6(71),pg_temp.s6(31),pg_temp.s6(21),pg_temp.s6(61),
    pg_temp.s6(51),'queued','inactive',1);
insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
    company_id,kind,step,state,desired_generation,request_hash,inputs_json,
    created_by_member_id) values
  (pg_temp.s6(101),pg_temp.s6(91),pg_temp.s6(71),pg_temp.s6(31),pg_temp.s6(21),
    'launch','create','pending',1,pg_temp.sha('launch'),pg_catalog.jsonb_build_object(
      'schemaVersion',1,'targetState','active','campaignVersionId',pg_temp.s6(81),
      'sendingInboxId',pg_temp.s6(61),'mailboxAddress','one@snd06.example',
      'desiredGeneration',1),pg_temp.s6(11));

create temporary table s6_results(name text primary key,value jsonb) on commit drop;
grant select,insert,update on s6_results to provena_web,provena_worker;
insert into s6_results select 'event',pg_catalog.jsonb_build_object(
  'requestId',t.outbox_event_id,'correlationId',o.correlation_id)
from app.provider_campaign_transitions t join app.outbox_events o on o.id=t.outbox_event_id
where t.id=pg_temp.s6(101);

select is((select pg_catalog.count(*)::integer from app.outbox_events
  where aggregate_id=pg_temp.s6(101)),1,'the launch transition owns one durable delivery');

set local role provena_worker;
insert into s6_results select 'loaded',private.load_sending_launch_event(pg_temp.s6(101),
  (value->>'correlationId')::uuid) from s6_results where name='event';
insert into s6_results select 'serialized',private.record_sending_launch_serialization(
  pg_temp.s6(101),pg_temp.sha('payload'),pg_temp.sha('prepared'),
  (select value->'source' from s6_results where name='loaded'),
  '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":3}]');
set local role provena_migrator;

select is((select value->>'outcome' from s6_results where name='loaded'),'loaded',
  'the real outbox correlation loads the launch');
select is((select id from app.provider_campaign_control_requests
  where subject_id=pg_temp.s6(101)),
  (select (value->>'requestId')::uuid from s6_results where name='event'),
  'the durable control id is the exact outbox request id');
select is((select value->>'outcome' from s6_results where name='serialized'),'recorded',
  'copy, sender, day policy and safety serialization are pinned before create');

update app.sending_inboxes set warmup_status='not_started',warmup_started_at=null,
  warmup_health_score=null where id=pg_temp.s6(61);
set local role provena_worker;
insert into s6_results select 'cold-before-effect',private.load_sending_launch_event(
  pg_temp.s6(101),(value->>'correlationId')::uuid) from s6_results where name='event';
set local role provena_migrator;
select is((select (value->>'outcome')||':'||(value->>'reason') from s6_results
  where name='cold-before-effect'),'blocked:held',
  'serialization alone cannot bypass current readiness before a provider effect exists');
update app.sending_inboxes set warmup_status='ready',warmup_started_at=now()-interval '500 hours',
  warmup_health_score=99 where id=pg_temp.s6(61);

update app.sending_inboxes set first_name='Corrected',title='Changed title' where id=pg_temp.s6(61);
update app.sending_policy set inbox_daily_send_cap=15,window_start_minute=540 where id;
create temporary table fixture_edited_identity as select * from app.sending_inboxes where id=pg_temp.s6(61);
grant select on fixture_edited_identity to provena_worker;
set local role provena_worker;
select is(private.load_sending_launch_event(pg_temp.s6(101),
  (select (value->>'correlationId')::uuid from s6_results where name='event'))->>'outcome',
  'blocked','a sender edit closes positive loading until its exact identity is observed');
select is(private.record_sending_mailbox_identity_observation(i.id,i.identity_revision,
  i.provider_mapping_id,i.email::text,i.first_name,i.last_name,clock_timestamp()),'verified',
  'the worker verifies the edited identity before retrying positive readiness')
from fixture_edited_identity i;

set local role provena_worker;
insert into s6_results select 'reloaded',private.load_sending_launch_event(pg_temp.s6(101),
  (value->>'correlationId')::uuid) from s6_results where name='event';
insert into s6_results select 'claim',pg_catalog.to_jsonb(claimed) from
  private.claim_provider_campaign_control(
    (select (value->>'requestId')::uuid from s6_results where name='event'),
    pg_temp.s6(111),pg_temp.s6(112),317) claimed;
set local role provena_migrator;
update app.sending_inboxes set warmup_health_score=0 where id=pg_temp.s6(61);
set local role provena_worker;
insert into s6_results select 'recheck-downgraded',private.recheck_sending_launch_control(
  (select (value->>'requestId')::uuid from s6_results where name='event'),
  pg_temp.s6(111),1,pg_temp.s6(112),1);
insert into s6_results select 'not-dispatched',private.settle_sending_launch_control(
  (select (value->>'requestId')::uuid from s6_results where name='event'),
  pg_temp.s6(111),1,pg_temp.s6(112),1,'not_dispatched','not_dispatched',null);
set local role provena_migrator;
update app.sending_inboxes set warmup_health_score=99 where id=pg_temp.s6(61);
set local role provena_worker;
insert into s6_results select 'reclaim',pg_catalog.to_jsonb(claimed) from
  private.claim_provider_campaign_control(
    (select (value->>'requestId')::uuid from s6_results where name='event'),
    pg_temp.s6(113),pg_temp.s6(114),120) claimed;
insert into s6_results select 'not-dispatched-receipt',private.read_sending_launch_settlement(
  (select (value->>'requestId')::uuid from s6_results where name='event'),
  pg_temp.s6(111),1,pg_temp.s6(112),1);
insert into s6_results select 'recheck',private.recheck_sending_launch_control(
  (select (value->>'requestId')::uuid from s6_results where name='event'),
  (select (value->>'owner_token')::uuid from s6_results where name='reclaim'),
  (select (value->>'owner_generation')::bigint from s6_results where name='reclaim'),
  (select (value->>'effect_token')::uuid from s6_results where name='reclaim'),
  (select (value->>'effect_generation')::bigint from s6_results where name='reclaim'));
insert into s6_results select 'dead-letter-active',private.fail_sending_launch(
  pg_temp.s6(101),'retries_exhausted');
set local role provena_migrator;

select is((select value->'source' from s6_results where name='reloaded'),
  (select value->'source' from s6_results where name='loaded'),
  'retry reloads the exact frozen sender and policy day after mutable rows change');
select is((select (value->>'outcome')||':'||(value->>'reason') from s6_results
  where name='recheck-downgraded'),'blocked:held',
  'the fenced pre-create recheck observes a warm-up downgrade');
select is((select value->>'outcome' from s6_results where name='not-dispatched'),'settled',
  'a refused pre-create admission records exact-fence no-dispatch evidence');
select is((select state from app.provider_campaign_control_requests where id=
  (select (value->>'requestId')::uuid from s6_results where name='event')),'claimed',
  'not-dispatched control is replayable and can be claimed after readiness recovers');
select is((select (value->>'outcome')||':'||(value->>'resolution') from s6_results
  where name='not-dispatched-receipt'),'settled:not_dispatched',
  'the prior exact fence remains recoverable after a successor reclaims the queue');
select is((select acquired_at from app.provider_campaign_control_settlement_receipts
  where request_id=(select (value->>'requestId')::uuid from s6_results where name='event')
    and owner_token=pg_temp.s6(111)),
  (select (value->>'acquired_at')::timestamptz from s6_results where name='claim'),
  'the receipt preserves the exact acquisition time for a non-default lease');
select is((select expires_at from app.provider_campaign_control_settlement_receipts
  where request_id=(select (value->>'requestId')::uuid from s6_results where name='event')
    and owner_token=pg_temp.s6(111)),
  (select (value->>'expires_at')::timestamptz from s6_results where name='claim'),
  'the receipt preserves the exact expiry time for a non-default lease');
select is((select pg_catalog.count(*)::integer
  from app.provider_campaign_control_settlement_receipts
  where request_id=(select (value->>'requestId')::uuid from s6_results where name='event')),1,
  'the retryable settlement writes one append-only receipt');
select is((select value->>'outcome' from s6_results where name='recheck'),'ready',
  'replay rechecks recovered readiness and returns a usable exact intent');
select is((select value->'intent'->>'requestId' from s6_results where name='recheck'),
  (select value->>'requestId' from s6_results where name='event'),
  'recheck returns the exact claimed request rather than a synthetic correlation');
select is((select value->>'outcome' from s6_results where name='dead-letter-active'),'in_flight',
  'retry exhaustion cannot dead-letter a control while another delivery owns its lease');

set local role provena_worker;
insert into s6_results select 'ambiguous-settled',private.settle_sending_launch_control(
  (select (value->>'requestId')::uuid from s6_results where name='event'),
  (select (value->>'owner_token')::uuid from s6_results where name='reclaim'),
  (select (value->>'owner_generation')::bigint from s6_results where name='reclaim'),
  (select (value->>'effect_token')::uuid from s6_results where name='reclaim'),
  (select (value->>'effect_generation')::bigint from s6_results where name='reclaim'),
  'ambiguous','provider_unknown',null);
insert into s6_results select 'dead-letter-ambiguous',private.fail_sending_launch(
  pg_temp.s6(101),'retries_exhausted');
set local role provena_migrator;
update app.sending_inboxes set first_name='Changed again' where id=pg_temp.s6(61);
set local role provena_worker;
select is(private.load_sending_launch_event(pg_temp.s6(101),pg_temp.s6(9999))->>'outcome',
  'missing','identity drift never bypasses exact outbox correlation during recovery');
select is(private.recheck_sending_launch_control(
  (select (value->>'requestId')::uuid from s6_results where name='event'),
  (select (value->>'owner_token')::uuid from s6_results where name='reclaim'),
  (select (value->>'owner_generation')::bigint from s6_results where name='reclaim'),
  (select (value->>'effect_token')::uuid from s6_results where name='reclaim'),
  (select (value->>'effect_generation')::bigint from s6_results where name='reclaim'))->>'outcome',
  'blocked','historical recovery cannot admit a new create using the released old fence');
set local role provena_migrator;
update app.sending_inboxes set warmup_status='not_started',warmup_started_at=null,
  warmup_health_score=null where id=pg_temp.s6(61);
set local role provena_worker;
insert into s6_results select 'cold-recovery-load',private.load_sending_launch_event(
  pg_temp.s6(101),(value->>'correlationId')::uuid) from s6_results where name='event';
set local role provena_migrator;
update app.idempotency_records set started_at=started_at-interval '121 seconds'
where scope='provider_effect:instantly'
  and idempotency_key='v1|instantly_campaign_create|'||pg_temp.s6(101)::text;
set local role provena_worker;
insert into s6_results select 'reconcile-claim',pg_catalog.to_jsonb(claimed) from
  private.claim_provider_campaign_control(
    (select (value->>'requestId')::uuid from s6_results where name='event'),
    pg_temp.s6(115),pg_temp.s6(116),120) claimed;
set local role provena_migrator;
update app.sending_inboxes set warmup_status='ready',warmup_started_at=now()-interval '500 hours',
  warmup_health_score=99 where id=pg_temp.s6(61);
set local role provena_worker;
select is(private.recheck_sending_launch_control(
  (select (value->>'requestId')::uuid from s6_results where name='event'),
  (select (value->>'owner_token')::uuid from s6_results where name='reconcile-claim'),
  (select (value->>'owner_generation')::bigint from s6_results where name='reconcile-claim'),
  (select (value->>'effect_token')::uuid from s6_results where name='reconcile-claim'),
  (select (value->>'effect_generation')::bigint from s6_results where name='reconcile-claim'))->>'reason',
  'release_authority_authorization_missing',
  'even the current recovery fence cannot admit a positive correction with unverified identity');
insert into s6_results select 'settled',private.settle_sending_launch_control(
  (select (value->>'requestId')::uuid from s6_results where name='event'),
  (select (value->>'owner_token')::uuid from s6_results where name='reconcile-claim'),
  (select (value->>'owner_generation')::bigint from s6_results where name='reconcile-claim'),
  (select (value->>'effect_token')::uuid from s6_results where name='reconcile-claim'),
  (select (value->>'effect_generation')::bigint from s6_results where name='reconcile-claim'),
  'confirmed','readback',pg_temp.s6(901)::text);
insert into s6_results select 'dead-letter-settled',private.fail_sending_launch(
  pg_temp.s6(101),'retries_exhausted');
set local role provena_web;
insert into s6_results select 'paused',pg_catalog.to_jsonb(paused) from private.pause_campaign(
  pg_temp.s6(11),pg_temp.s6(1),pg_temp.s6(71),0,pg_temp.s6(121)) paused;
set local role provena_worker;
insert into s6_results select 'stale-finalize',private.finalize_sending_launch(
  pg_temp.s6(101),(select (value->>'requestId')::uuid from s6_results where name='event'),1);
set local role provena_migrator;

select is((select value->>'outcome' from s6_results where name='ambiguous-settled'),'settled',
  'an unknown provider create records ambiguous evidence and returns the control to its queue');
select is((select value->>'outcome' from s6_results where name='dead-letter-ambiguous'),
  'recovery_required','retry exhaustion cannot fail a queued control with an ambiguous provider effect');
select is((select value->>'outcome' from s6_results where name='cold-recovery-load'),'loaded',
  'a durable possible create remains loadable for read-only reconciliation after sender identity and warm-up truthfully drift');
select is((select value->'source' from s6_results where name='cold-recovery-load'),
  (select value->'source' from s6_results where name='loaded'),
  'cold recovery returns only the immutable source pinned before the provider attempt');
select is((select value->>'mode' from s6_results where name='reconcile-claim'),'reconcile',
  'the existing provider-effect liability can only be claimed for readback reconciliation');
select is((select value->>'outcome' from s6_results where name='settled'),'settled',
  'confirmed create evidence settles before projection');
select is((select value->>'outcome' from s6_results where name='dead-letter-settled'),
  'recovery_required','retry exhaustion cannot fail a possibly committed provider create');
select is((select value->>'outcome' from s6_results where name='paused'),'paused',
  'Pause can advance lifecycle and generation before finalization');
select is((select value->>'outcome' from s6_results where name='stale-finalize'),'stale',
  'the old create finalizer loses to Pause');
select ok((select desired_state='paused' and desired_generation=2 and provider_mapping_id is null
  from app.provider_campaigns where id=pg_temp.s6(91)),
  'stale finalization cannot overwrite Pause or attach its provider mapping');
select is((select state from app.provider_campaign_transitions where id=pg_temp.s6(101)),
  'superseded','the stale launch remains immutable superseded history');

-- Two later-ready inboxes join the launched campaign exactly once. One is
-- retired before claim; the other proves external IDs cannot be stolen.
update app.campaigns set status='launched',lock_version=2 where id=pg_temp.s6(71);
set local role provena_worker;
insert into s6_results select 'joins',pg_catalog.to_jsonb(queued)
  from private.queue_ready_provider_campaign_joins(10) queued;
set local role provena_migrator;
select is((select (value->>'created')::integer from s6_results where name='joins'),2,
  'ready mailboxes added after Launch each receive one inactive join intent');
select is((select pg_catalog.count(*)::integer from app.provider_campaigns
  where campaign_id=pg_temp.s6(71) and retired_at is null),3,
  'Launch plus joins remains bounded to one campaign per each of three mailboxes');

insert into s6_results select 'join-two',pg_catalog.jsonb_build_object(
  'transitionId',t.id,'requestId',t.outbox_event_id,'correlationId',o.correlation_id,
  'providerCampaignId',p.id)
from app.provider_campaigns p join app.provider_campaign_transitions t
  on t.provider_campaign_id=p.id and t.kind='join'
join app.outbox_events o on o.id=t.outbox_event_id where p.sending_inbox_id=pg_temp.s6(62);
insert into s6_results select 'join-three',pg_catalog.jsonb_build_object(
  'transitionId',t.id,'requestId',t.outbox_event_id,'correlationId',o.correlation_id)
from app.provider_campaigns p join app.provider_campaign_transitions t
  on t.provider_campaign_id=p.id and t.kind='join'
join app.outbox_events o on o.id=t.outbox_event_id where p.sending_inbox_id=pg_temp.s6(63);
update app.sending_inboxes set retired_at=now(),warmup_status='retired' where id=pg_temp.s6(63);

set local role provena_worker;
insert into s6_results select 'retired-load',private.load_sending_launch_event(
  (value->>'transitionId')::uuid,(value->>'correlationId')::uuid)
from s6_results where name='join-three';
insert into s6_results select 'join-two-load',private.load_sending_launch_event(
  (value->>'transitionId')::uuid,(value->>'correlationId')::uuid)
from s6_results where name='join-two';
insert into s6_results select 'join-two-serialized',private.record_sending_launch_serialization(
  (select (value->>'transitionId')::uuid from s6_results where name='join-two'),
  pg_temp.sha('payload-two'),pg_temp.sha('prepared-two'),
  (select value->'source' from s6_results where name='join-two-load'),
  '[{"position":1,"providerDelay":0},{"position":2,"providerDelay":3}]');
insert into s6_results select 'join-two-claim',pg_catalog.to_jsonb(claimed) from
  private.claim_provider_campaign_control(
    (select (value->>'requestId')::uuid from s6_results where name='join-two'),
    pg_temp.s6(131),pg_temp.s6(132),120) claimed;
insert into s6_results select 'join-two-settled',private.settle_sending_launch_control(
  (select (value->>'requestId')::uuid from s6_results where name='join-two'),
  pg_temp.s6(131),1,pg_temp.s6(132),1,'confirmed','readback',pg_temp.s6(902)::text);
set local role provena_migrator;
insert into app.provider_object_mappings(provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at) values
  (pg_temp.s6(51),'campaign','provider_campaign',pg_temp.s6(999),pg_temp.s6(902)::text,
    '{}',now(),now());
set local role provena_worker;
insert into s6_results select 'collision-finalize',private.finalize_sending_launch(
  (select (value->>'transitionId')::uuid from s6_results where name='join-two'),
  (select (value->>'requestId')::uuid from s6_results where name='join-two'),1);
insert into s6_results select 'terminal-replay',private.load_sending_launch_event(
  (select (value->>'transitionId')::uuid from s6_results where name='join-two'),
  (select (value->>'correlationId')::uuid from s6_results where name='join-two'));
set local role provena_migrator;

select is((select (value->>'outcome')||':'||(value->>'reason') from s6_results
  where name='retired-load'),'blocked:lifecycle_unavailable',
  'a mailbox retired after join is refused before any provider call');
select is((select value->>'outcome' from s6_results where name='collision-finalize'),'failed',
  'an external provider id already owned by another internal campaign fails closed');
select is((select failure_code from app.provider_campaign_transitions where id=
  (select (value->>'transitionId')::uuid from s6_results where name='join-two')),
  'external_id_conflict','the collision is retained as a named terminal failure');
select is((select (value->>'outcome')||':'||(value->>'reason') from s6_results
  where name='terminal-replay'),'blocked:lifecycle_unavailable',
  'a terminal failed transition cannot re-enter provider creation');

select throws_ok(
  $$select private.settle_sending_launch_control(
    pg_temp.s6(9991),pg_temp.s6(9992),1,pg_temp.s6(9993),1,
    'ambiguous','definite_rejection',null)$$,
  '22023','Sending launch settlement input is invalid.',
  'the launch settlement boundary rejects mismatched resolution and reason evidence');
select throws_ok(
  $$select private.settle_sending_launch_control(
    pg_temp.s6(9991),pg_temp.s6(9992),1,pg_temp.s6(9993),1,
    'confirmed','readback','not-a-provider-campaign-id')$$,
  '22023','Sending launch settlement input is invalid.',
  'the launch settlement boundary rejects provider IDs the application cannot parse');
select throws_ok(
  $$select private.settle_sending_launch_control(
    pg_temp.s6(9991),pg_temp.s6(9992),1,pg_temp.s6(9993),1,
    'confirmed','readback',null)$$,
  '22023','Sending launch settlement input is invalid.',
  'the launch settlement boundary rejects a confirmed result without a provider ID');
select throws_ok(
  $$insert into app.provider_campaign_control_settlement_receipts(
      request_id,owner_token,owner_generation,effect_token,effect_generation,
      acquired_at,expires_at,resolution,projection,external_id,reason)
    select id,pg_temp.s6(9994),1,pg_temp.s6(9995),1,now(),now()+interval '2 minutes',
      'not_dispatched','current',null,'not_dispatched'
    from app.provider_campaign_control_requests limit 1$$,
  '23514',null,
  'the immutable receipt table rejects a semantically invalid projection tuple');
select throws_ok(
  $$update app.provider_campaign_control_settlement_receipts set reason=reason$$,
  '23514','Provider campaign control settlement receipts are append-only.',
  'settlement receipts cannot be updated');
select throws_ok(
  $$delete from app.provider_campaign_control_settlement_receipts$$,
  '23514','Provider campaign control settlement receipts are append-only.',
  'settlement receipts cannot be deleted');

select * from finish();
rollback;
