-- Operator-only acceptance ledger. Synthetic data; no provider call.
begin;
select no_plan();
grant provena_worker,provena_web to postgres with inherit false,set true;

create function pg_temp.la(n integer) returns uuid language sql immutable as $fn$
  select ('74000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision='20260910120000'
  and minimum_runtime_revision='20260908022000'),'the additive ledger records the current compatibility floor');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class where oid in(
  'app.local_outreach_acceptance_database_identity'::regclass,
  'app.local_outreach_acceptance_runs'::regclass,
  'app.local_outreach_acceptance_recipients'::regclass,
  'app.local_outreach_acceptance_effects'::regclass,
  'app.local_outreach_acceptance_reconciliations'::regclass) and relrowsecurity),5,
  'all local acceptance relations are default-deny RLS tables');
select ok(not exists(select 1 from pg_catalog.unnest(array[
  'app.local_outreach_acceptance_database_identity','app.local_outreach_acceptance_runs',
  'app.local_outreach_acceptance_recipients','app.local_outreach_acceptance_effects',
  'app.local_outreach_acceptance_reconciliations']) target(name)
  cross join pg_catalog.unnest(array['public','anon','authenticated','service_role','provena_web','provena_worker']) caller(name)
  where pg_catalog.has_table_privilege(caller.name,target.name,'SELECT')
    or pg_catalog.has_table_privilege(caller.name,target.name,'INSERT')
    or pg_catalog.has_table_privilege(caller.name,target.name,'UPDATE')),
  'no runtime identity has raw ledger access');
select ok(not exists(select 1 from pg_catalog.unnest(array[
  'app.local_outreach_acceptance_database_identity','app.local_outreach_acceptance_runs',
  'app.local_outreach_acceptance_recipients','app.local_outreach_acceptance_effects',
  'app.local_outreach_acceptance_reconciliations']) target(name)
  where not pg_catalog.has_table_privilege('provena_backup',target.name,'SELECT')
    or not exists(select 1 from pg_catalog.pg_policy policy
      where policy.polrelid=target.name::regclass and policy.polpermissive and policy.polcmd='r'
        and pg_catalog.pg_get_expr(policy.polqual,policy.polrelid)='true'
        and (select oid from pg_catalog.pg_roles where rolname='provena_backup')=any(policy.polroles))),
  'all exported ledger relations have the exact backup read door');
select ok(not exists(select 1 from pg_catalog.unnest(array[
  'configure_local_outreach_acceptance_database(text,text)',
  'create_local_outreach_acceptance_run(text,uuid,uuid,uuid,uuid,uuid,jsonb,text[],integer,integer,bigint,integer,integer,integer,timestamptz,uuid,text,text,timestamptz,uuid,jsonb)',
  'bind_local_outreach_acceptance_inbox(text,uuid,uuid)',
  'reserve_local_outreach_acceptance_effect(text,uuid,text,text,text,text,uuid,uuid,text,bigint,uuid,integer)',
  'mark_local_outreach_acceptance_effect_calling(text,uuid,uuid,uuid)',
  'settle_local_outreach_acceptance_effect(text,uuid,uuid,uuid,text,text,numeric)',
  'halt_local_outreach_acceptance_run(text,uuid,text)',
  'reconcile_local_outreach_acceptance_effect(text,uuid,uuid,uuid,uuid,text,text,numeric)']) target(signature)
  cross join pg_catalog.unnest(array['public','anon','authenticated','service_role','provena_web','provena_worker']) caller(name)
  where pg_catalog.has_function_privilege(caller.name,'private.'||target.signature,'EXECUTE')),
  'the ledger exposes no product or worker execution door');
select ok(pg_catalog.pg_get_functiondef(
  'private.mark_local_outreach_acceptance_effect_calling(text,uuid,uuid,uuid)'::regprocedure)
  like '%reason":"operation_not_bound"%',
  'campaign mutation calls remain closed until the exact B-owned control fence is pinned');
select is((select pg_catalog.count(*)::integer from information_schema.columns
  where table_schema='app' and table_name like 'local_outreach_acceptance_%'
    and column_name in('email','raw_email','recipient_email')),0,
  'the durable boundary stores recipient digests, never raw email columns');

insert into auth.users(id) values(pg_temp.la(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.la(2),pg_temp.la(1),'synthetic-ledger@example.test','Synthetic ledger operator');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.la(10),'Synthetic local acceptance','local-acceptance-ledger','UTC',pg_temp.la(2));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.la(11),pg_temp.la(10),'Synthetic role','active','UTC',pg_temp.la(2));
insert into app.role_brains(id,role_id) values(pg_temp.la(12),pg_temp.la(11));
insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,
  content_checksum,section_coverage_json,created_by_member_id) values
  (pg_temp.la(13),pg_temp.la(12),1,'human_edit',1,'synthetic-local-acceptance-brain','{}',pg_temp.la(2));
update app.role_brains set current_version_id=pg_temp.la(13),latest_approved_version_id=pg_temp.la(13)
where id=pg_temp.la(12);
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.la(14),pg_temp.la(10),pg_temp.la(11),pg_temp.la(2));
insert into app.people(id,full_name) values
  (pg_temp.la(21),'Synthetic recipient one'),(pg_temp.la(22),'Synthetic recipient two'),
  (pg_temp.la(23),'Synthetic recipient three');
insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) values
  (pg_temp.la(21),'linkedin_url','https://www.linkedin.com/in/synthetic-la-1','linkedin.com/in/synthetic-la-1',true,now(),now()),
  (pg_temp.la(22),'linkedin_url','https://www.linkedin.com/in/synthetic-la-2','linkedin.com/in/synthetic-la-2',true,now(),now()),
  (pg_temp.la(23),'linkedin_url','https://www.linkedin.com/in/synthetic-la-3','linkedin.com/in/synthetic-la-3',true,now(),now());
create temporary table la_candidates(ordinal integer primary key,candidacy_id uuid,person_id uuid) on commit drop;
insert into la_candidates
select source.ordinal,opened.candidacy_id,source.person_id from (values
  (1,pg_temp.la(21)),(2,pg_temp.la(22)),(3,pg_temp.la(23))) source(ordinal,person_id)
cross join lateral private.open_candidacy(pg_temp.la(11),source.person_id,'system',null,null,null,null,
  'local_acceptance_fixture',null,now(),null,null) opened;
select private.transition_candidate(candidacy_id,'cpl_approved','member',pg_temp.la(2),null,null,null,
  'review_action',null,null,null,now(),null,null,null) from la_candidates;

create function pg_temp.la_recipients() returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'ordinal',ordinal,'candidacyId',candidacy_id,'personId',person_id,
    'testRecipientHash','hmac-sha256:'||pg_catalog.repeat(ordinal::text,64)) order by ordinal) from la_candidates;
$fn$;
create function pg_temp.la_recipients_reversed() returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_agg(recipient order by (recipient->>'ordinal')::integer desc)
  from pg_catalog.jsonb_array_elements(pg_temp.la_recipients()) recipient;
$fn$;
create function pg_temp.la_recipients_equivalent_spellings() returns jsonb language sql stable as $fn$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'ordinal',pg_catalog.to_jsonb(((recipient->>'ordinal')||'.0')::numeric),
    'candidacyId',pg_catalog.upper(recipient->>'candidacyId'),
    'personId',pg_catalog.upper(recipient->>'personId'),
    'testRecipientHash',recipient->>'testRecipientHash'
  ) order by (recipient->>'ordinal')::integer desc)
  from pg_catalog.jsonb_array_elements(pg_temp.la_recipients()) recipient;
$fn$;
create function pg_temp.la_mutation_bounds() returns jsonb language sql immutable as $fn$
  select '{"activate":1,"configureDay":0,"create":1,"pause":0,"update":0}'::jsonb;
$fn$;
create function pg_temp.la_create(p_run uuid,p_plan_seed text default 'b',p_expires timestamptz default now()+interval '10 minutes')
returns jsonb language sql volatile as $fn$
  select private.create_local_outreach_acceptance_run(
    'sha256:'||pg_catalog.repeat('a',64),$1,pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),null,
    pg_temp.la_recipients(),array['instantly_order'],
    1,0,0,0,0,0,$3,pg_temp.la(2),'sending_setup','sha256:'||pg_catalog.repeat($2,64),now(),null,null)
$fn$;

select is(private.configure_local_outreach_acceptance_database(
  'sha256:'||pg_catalog.repeat('a',64),'wrong-confirmation'),'refused',
  'database identity configuration requires explicit operator confirmation');
select is(private.configure_local_outreach_acceptance_database(
  'sha256:'||pg_catalog.repeat('a',64),'CONFIGURE_DISPOSABLE_LOCAL_ACCEPTANCE_DATABASE'),'configured',
  'the operator pins one disposable local identity');
select is(private.configure_local_outreach_acceptance_database(
  'sha256:'||pg_catalog.repeat('b',64),'CONFIGURE_DISPOSABLE_LOCAL_ACCEPTANCE_DATABASE'),'refused',
  'the database identity cannot be changed in place');
select is(pg_temp.la_create(pg_temp.la(30))->>'outcome','created','an exact three-recipient scope is created atomically');
select is(pg_temp.la_create(pg_temp.la(30))->>'outcome','replayed','identical run creation replays');
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(30),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),null,
  pg_temp.la_recipients_reversed(),array['instantly_order'],1,0,0,0,0,0,
  now()+interval '10 minutes',pg_temp.la(2),'sending_setup','sha256:'||pg_catalog.repeat('b',64),now(),null,null)->>'outcome',
  'replayed','recipient JSON order is canonical and does not create a false conflict');
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(30),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),null,
  pg_temp.la_recipients_equivalent_spellings(),array['instantly_order'],1,0,0,0,0,0,
  now()+interval '10 minutes',pg_temp.la(2),'sending_setup','sha256:'||pg_catalog.repeat('b',64),now(),null,null)->>'outcome',
  'replayed','typed recipient canonicalization replays equivalent UUID and ordinal spellings');
select is(pg_temp.la_create(pg_temp.la(30),'c')->>'outcome','conflict','a reused run id with changed plan scope conflicts');
select is((select pg_catalog.count(*)::integer from app.local_outreach_acceptance_recipients where run_id=pg_temp.la(30)),3,
  'the durable allowlist contains exactly three candidacy/person/hash tuples');
select throws_ok($sql$
  insert into app.local_outreach_acceptance_effects(
    run_id,capability,idempotency_key,request_hash,claim_token
  ) values(
    '74000000-0000-4000-8000-000000000030','campaign_mutation',
    'v1|campaign_mutation|------------------------------------',repeat('a',64),
    '74000000-0000-4000-8000-000000000040'
  )
$sql$,'23502',null,'every effect requires a closed operation identity');
select is(pg_temp.la_create(pg_temp.la(31),'b',now()-interval '1 second')->>'outcome','refused',
  'expired authority is refused before any row is written');
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(36),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),null,
  pg_catalog.jsonb_set(pg_temp.la_recipients(),'{0,testRecipientHash}',
    pg_catalog.to_jsonb('sha256:'||pg_catalog.repeat('1',64))),array['instantly_order'],1,0,0,0,0,0,
  now()+interval '10 minutes',pg_temp.la(2),'sending_setup','sha256:'||pg_catalog.repeat('b',64),now(),null,null)->>'outcome',
  'refused','an unkeyed recipient-address digest is never accepted');
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(32),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),null,
  pg_temp.la_recipients(),array['instantly_order','recipient_release'],1,0,0,0,0,0,
  now()+interval '10 minutes',pg_temp.la(2),'sending_setup','sha256:'||pg_catalog.repeat('b',64),now(),null,null)->>'outcome',
  'refused','sending setup cannot carry recipient or outreach authority');
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(48),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation'],0,0,0,1,0,0,
  now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),null)->>'outcome',
  'refused','campaign mutation authority requires exact per-operation bounds');
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(49),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation'],0,0,0,2,0,0,
  now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),
  '{"activate":2,"configureDay":0,"create":0,"pause":0,"update":0}'::jsonb)->>'outcome',
  'refused','one permit cannot authorize a repeated provider campaign operation');

select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(33),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),pg_temp.la_mutation_bounds())->>'outcome',
  'scope_not_ready','outreach authority is refused without exact reviewed copy and a healthy ready inbox');

insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id)
values(pg_temp.la(15),'instantly','global','global','Synthetic acceptance connection','connected',
  '{}','{}',now(),now(),pg_temp.la(2));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id)
values(pg_temp.la(16),pg_temp.la(10),pg_temp.la(11),'acceptance-ledger.example','warming',
  now()-interval '30 days',now()-interval '29 days',pg_temp.la(15),pg_temp.la(2));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,
  last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,
  provider_connection_id,health_status,last_health_sync_at)
values(pg_temp.la(18),pg_temp.la(16),pg_temp.la(10),'sender','sender@acceptance-ledger.example',
  'Synthetic','Sender','Head of Talent','ready',true,now()-interval '500 hours',99,
  pg_temp.la(15),'healthy',now());
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at)
values(pg_temp.la(19),pg_temp.la(15),'email_account','sending_inbox',pg_temp.la(18),
  'synthetic-acceptance-inbox','{}',now(),now());
update app.sending_inboxes set provider_mapping_id=pg_temp.la(19) where id=pg_temp.la(18);
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
  created_by_member_id,origin,content_hash)
values(pg_temp.la(17),pg_temp.la(14),pg_temp.la(10),1,1,pg_temp.la(2),'cpl_edited',pg_catalog.repeat('d',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.la(17),1,0,'Synthetic subject','<p>Synthetic copy.</p>','[]'),
  (pg_temp.la(17),2,3,null,'<p>Synthetic follow-up.</p>','[]');
update app.campaigns set current_version_id=pg_temp.la(17),client_reviewed_version_id=pg_temp.la(17),
  client_reviewed_by_member_id=pg_temp.la(2),client_reviewed_at=now() where id=pg_temp.la(14);
select is((select outcome from private.publish_campaign_members(
  pg_temp.la(2),pg_temp.la(1),pg_temp.la(11),
  array(select candidacy_id from la_candidates order by candidacy_id),
  'local-acceptance-publication',pg_temp.la(50))),'published',
  'the synthetic three-subject cohort enters the real pending-enrichment state');
select is(pg_temp.la_create(pg_temp.la(41))->>'outcome','created',
  'sending setup may be authorized after the exact subjects are Published');
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),null,
  pg_temp.la_recipients(),array['contact_enrichment'],0,3,6,0,0,0,
  now()+interval '10 minutes',pg_temp.la(2),'contact_enrichment',null,now(),null,null)->>'outcome',
  'created','contact enrichment receives its own short-lived inbox-independent authority');
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,
  verification_status,verified_at,first_seen_at,last_seen_at)
select pg_temp.la(60+ordinal),person_id,'email','personal',
  'recipient-'||ordinal||'@example.test','recipient-'||ordinal||'@example.test',
  'verified',now(),now(),now() from la_candidates;
update app.campaign_memberships membership set status='email_eligible',
  selected_contact_method_id=pg_temp.la(60+candidate.ordinal),enrichment_completed_at=now()
from la_candidates candidate where membership.candidacy_id=candidate.candidacy_id;
update app.campaign_memberships set status='linkedin_only',selected_contact_method_id=null,
  linkedin_only_at=now() where candidacy_id=(select candidacy_id from la_candidates where ordinal=1);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(42),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),pg_temp.la_mutation_bounds())->>'outcome',
  'scope_not_ready','email-send authority cannot include a LinkedIn-only subject');
update app.campaign_memberships set status='email_eligible',
  selected_contact_method_id=pg_temp.la(61),linkedin_only_at=null
  where candidacy_id=(select candidacy_id from la_candidates where ordinal=1);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),pg_temp.la_mutation_bounds())->>'outcome',
  'created','outreach scope binds exact reviewed copy and a healthy ready inbox');
select is((select campaign_version_id from app.local_outreach_acceptance_runs where id=pg_temp.la(34)),
  pg_temp.la(17),'the reviewed campaign version is durably pinned');
select is((select campaign_mutation_bounds from app.local_outreach_acceptance_runs where id=pg_temp.la(34)),
  pg_temp.la_mutation_bounds(),'the exact signed per-operation mutation ceilings are durably pinned');
update app.provider_connections set status='disconnected' where id=pg_temp.la(15);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(43),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),pg_temp.la_mutation_bounds())->>'outcome',
  'scope_not_ready','a disconnected global Instantly connection closes outreach authority');
update app.provider_connections set status='connected' where id=pg_temp.la(15);
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at,last_synced_at)
values(pg_temp.la(70),pg_temp.la(15),'email_account','sending_inbox',pg_temp.la(71),
  'unrelated-synthetic-inbox','{}',now(),now());
update app.sending_inboxes set provider_mapping_id=pg_temp.la(70) where id=pg_temp.la(18);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(44),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),pg_temp.la_mutation_bounds())->>'outcome',
  'scope_not_ready','a provider mapping for another inbox cannot authorize the selected inbox');
update app.sending_inboxes set provider_mapping_id=pg_temp.la(19) where id=pg_temp.la(18);
update app.provider_connections set last_health_check_at=now()-interval '31 minutes' where id=pg_temp.la(15);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(45),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),pg_temp.la_mutation_bounds())->>'outcome',
  'scope_not_ready','a stale Instantly connection observation cannot authorize outreach');
update app.provider_connections set last_health_check_at=now() where id=pg_temp.la(15);
update app.sending_inboxes set last_health_sync_at=now()-interval '31 minutes' where id=pg_temp.la(18);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(46),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),pg_temp.la_mutation_bounds())->>'outcome',
  'scope_not_ready','a stale inbox health sync cannot authorize outreach');
update app.sending_inboxes set last_health_sync_at=now() where id=pg_temp.la(18);
insert into app.campaign_versions(id,campaign_id,company_id,version_number,parent_version_id,
  schema_version,created_by_member_id,origin,content_hash)
values(pg_temp.la(20),pg_temp.la(14),pg_temp.la(10),2,pg_temp.la(17),1,pg_temp.la(2),
  'cpl_edited',pg_catalog.repeat('e',64));
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
  body_template,template_variables_json) values
  (pg_temp.la(20),1,0,'Unreviewed subject','<p>Unreviewed copy.</p>','[]'),
  (pg_temp.la(20),2,3,null,'<p>Unreviewed follow-up.</p>','[]');
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(47),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(20),pg_temp.la_mutation_bounds())->>'outcome',
  'scope_not_ready','outreach authority cannot bind a signed Campaign version other than the locked current version');
update app.campaigns set current_version_id=pg_temp.la(20) where id=pg_temp.la(14);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(39),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(20),pg_temp.la_mutation_bounds())->>'outcome',
  'scope_not_ready','a newer unreviewed Campaign version cannot be pinned by a fresh run');
select is((select campaign_version_id from app.local_outreach_acceptance_runs where id=pg_temp.la(34)),
  pg_temp.la(17),'a later Campaign mutation cannot rewrite the version already pinned');
update app.campaigns set current_version_id=pg_temp.la(17) where id=pg_temp.la(14);
update app.campaigns set status='paused',launched_version_id=pg_temp.la(17),launched_at=now()
  where id=pg_temp.la(14);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(37),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),pg_temp.la_mutation_bounds())->>'outcome',
  'created','a fresh short-lived permit can resume a paused exact reviewed campaign');
select is((select campaign_version_id from app.local_outreach_acceptance_runs where id=pg_temp.la(37)),
  pg_temp.la(17),'the paused run still pins the exact launched/current/reviewed version');
update app.sending_inboxes set health_status='unhealthy' where id=pg_temp.la(18);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(35),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),pg_temp.la(18),
  pg_temp.la_recipients(),array['campaign_mutation','email_send','recipient_release'],
  0,0,0,2,3,9,now()+interval '10 minutes',pg_temp.la(2),'outreach_execution',null,now(),pg_temp.la(17),pg_temp.la_mutation_bounds())->>'outcome',
  'scope_not_ready','a no-longer-healthy inbox closes a fresh outreach scope');

select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),'contact_enrichment',
  'enrich_personal_email','v1|enrich_personal_email|'||pg_temp.la(21),pg_catalog.repeat('a',64),
  (select candidacy_id from la_candidates where ordinal=1),pg_temp.la(21),'hmac-sha256:'||pg_catalog.repeat('1',64),2,pg_temp.la(40),0))->>'outcome',
  'reserved','the operator can reserve one exact bounded enrichment fence');
select is((select pg_catalog.count(*)::integer from app.local_outreach_acceptance_effects),1,
  'reservation persists exactly one provider-liability fence');
select is((select reserved_contact_enrichment_calls from app.local_outreach_acceptance_runs where id=pg_temp.la(38)),1,
  'the lifetime enrichment counter advances atomically');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),'contact_enrichment',
  'enrich_personal_email','v1|enrich_personal_email|'||pg_temp.la(21),pg_catalog.repeat('a',64),
  (select candidacy_id from la_candidates where ordinal=1),pg_temp.la(21),'hmac-sha256:'||pg_catalog.repeat('1',64),2,pg_temp.la(40),0))->>'outcome',
  'replayed','an exact reservation replay returns its durable fence without advancing counters');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),'contact_enrichment',
  'enrich_personal_email','v1|enrich_personal_email|'||pg_temp.la(21),pg_catalog.repeat('b',64),
  (select candidacy_id from la_candidates where ordinal=1),pg_temp.la(21),'hmac-sha256:'||pg_catalog.repeat('1',64),2,pg_temp.la(40),0))->>'reason',
  'idempotency_conflict','same effect identity with a different request is a closed conflict');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),'contact_enrichment',
  'enrich_personal_email','v1|enrich_personal_email|'||pg_temp.la(22),pg_catalog.repeat('c',64),
  (select candidacy_id from la_candidates where ordinal=1),pg_temp.la(21),'hmac-sha256:'||pg_catalog.repeat('1',64),2,pg_temp.la(41),0))->>'reason',
  'operation_already_reserved','one subject cannot consume enrichment twice under different UUID suffixes');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),'contact_enrichment',
  'enrich_personal_email','v1|email_send_liability|'||pg_temp.la(24),pg_catalog.repeat('f',64),
  (select candidacy_id from la_candidates where ordinal=2),pg_temp.la(22),'hmac-sha256:'||pg_catalog.repeat('2',64),2,pg_temp.la(24),0))->>'reason',
  'invalid_request','the idempotency key operation segment must equal the closed operation identity');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),'contact_enrichment',
  'enrich_personal_email','v1|enrich_personal_email|'||pg_temp.la(25),pg_catalog.repeat('e',64),
  (select candidacy_id from la_candidates where ordinal=2),pg_temp.la(22),'hmac-sha256:'||pg_catalog.repeat('2',64),3,pg_temp.la(25),0))->>'reason',
  'invalid_request','one enrichment subject cannot reserve more than two whole credits');
update app.campaign_memberships set status='pending_enrichment',selected_contact_method_id=null,
  enrichment_completed_at=null where candidacy_id=(select candidacy_id from la_candidates where ordinal=1);
select is((private.mark_local_outreach_acceptance_effect_calling(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(38)),pg_temp.la(40)))->>'outcome',
  'refused','the immediate call door stays closed without the canonical enrichment work and effect fence');
select is((private.mark_local_outreach_acceptance_effect_calling(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(38)),pg_temp.la(40)))->>'reason',
  'operation_not_bound','contact enrichment cannot race the feature-owned work item and shared call gate');
select is((private.settle_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(38)),pg_temp.la(40),
  'failed','provider_refused_before_dispatch',0.125))->>'outcome','refused',
  'a pre-dispatch refusal cannot invent actual provider credit evidence');
update app.local_outreach_acceptance_effects set state='calling',possible_effect_at=now()
  where run_id=pg_temp.la(38);
select is((private.settle_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(38)),pg_temp.la(40),
  'failed','provider_failed_after_dispatch',2.125))->>'creditOverage','per_effect',
  'fractional credits from a dispatched failure are retained and classified rather than guessed away');
select is((private.settle_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(38)),pg_temp.la(40),
  'failed','provider_failed_after_dispatch',2.125))->>'actualCreditedLiability','2.125',
  'exact terminal replay exposes the canonical decimal evidence');
select is((select status from app.local_outreach_acceptance_runs where id=pg_temp.la(38)),'halted',
  'an actual-credit overage atomically halts the whole run');
select is((select actual_contact_enrichment_credited_liability from app.local_outreach_acceptance_runs where id=pg_temp.la(38)),2.125::numeric,
  'actual credits remain durable evidence even when they exceed the reservation');
update app.campaign_memberships set status='pending_enrichment',selected_contact_method_id=null,
  enrichment_completed_at=null where campaign_id=pg_temp.la(14);
select is(private.create_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(52),pg_temp.la(10),pg_temp.la(11),pg_temp.la(14),null,
  pg_temp.la_recipients(),array['contact_enrichment'],0,3,6,0,0,0,
  now()+interval '10 minutes',pg_temp.la(2),'contact_enrichment',null,now(),null,null)->>'outcome',
  'created','a second CE scope can retain unknown dispatched credit evidence');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(52),'contact_enrichment',
  'enrich_personal_email','v1|enrich_personal_email|'||pg_temp.la(22),pg_catalog.repeat('2',64),
  (select candidacy_id from la_candidates where ordinal=2),pg_temp.la(22),'hmac-sha256:'||pg_catalog.repeat('2',64),2,pg_temp.la(53),0))->>'outcome',
  'reserved','unknown evidence starts from an exact reserved CE fence');
update app.local_outreach_acceptance_effects set state='calling',possible_effect_at=now()
  where run_id=pg_temp.la(52);
select is((private.settle_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(52),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(52)),pg_temp.la(53),
  'ambiguous','provider_credit_unknown',null))->>'creditOverage','unknown',
  'unknown actual credit evidence is explicit rather than coerced to zero');
select is((select halt_code from app.local_outreach_acceptance_runs where id=pg_temp.la(52)),
  'credit_evidence_unknown','unknown actual credit evidence durably halts the run as a dispute');
select is(private.reconcile_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(52),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(52)),pg_temp.la(54),pg_temp.la(53),
  'unknown','provider_credit_unknown',null),'reconciled',
  'operator reconciliation retains an explicitly unknown credit observation');
select is(private.reconcile_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(52),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(52)),pg_temp.la(54),pg_temp.la(53),
  'unknown','provider_credit_unknown',null),'replayed',
  'an exact unknown reconciliation replays');
select is(private.reconcile_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(52),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(52)),pg_temp.la(54),pg_temp.la(53),
  'unknown','provider_credit_unknown',0.125),'conflict',
  'known fractional evidence conflicts with an earlier unknown observation');
select is(private.reconcile_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(52),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(52)),pg_temp.la(55),pg_temp.la(53),
  'succeeded','provider_succeeded',null),'refused',
  'a known successful outcome cannot omit actual credit evidence');
select is(private.reconcile_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(52),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(52)),pg_temp.la(56),pg_temp.la(53),
  'unknown','provider_credit_unknown',0.1234567891),'refused',
  'credit evidence beyond the durable decimal scale is refused instead of rounded');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),'recipient_release','instantly_leads_add',
  'v1|instantly_leads_add|'||pg_temp.la(81),pg_catalog.repeat('4',64),
  (select candidacy_id from la_candidates where ordinal=2),pg_temp.la(22),'hmac-sha256:'||pg_catalog.repeat('2',64),0,pg_temp.la(82),0))->>'outcome',
  'reserved','one exact recipient release can reserve its subject');
select is((private.mark_local_outreach_acceptance_effect_calling(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(34)
    and operation='instantly_leads_add'),pg_temp.la(82)))->>'reason','operation_not_bound',
  'recipient release cannot call before exact release-batch capacity and physical obligations are pinned');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),'recipient_release','instantly_leads_add',
  'v1|instantly_leads_add|'||pg_temp.la(83),pg_catalog.repeat('5',64),
  (select candidacy_id from la_candidates where ordinal=2),pg_temp.la(22),'hmac-sha256:'||pg_catalog.repeat('2',64),0,pg_temp.la(84),0))->>'reason',
  'operation_already_reserved','one subject cannot be released twice under different UUID suffixes');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),'email_send','email_send_liability',
  'v1|email_send_liability|'||pg_temp.la(85),pg_catalog.repeat('6',64),
  (select candidacy_id from la_candidates where ordinal=2),pg_temp.la(22),'hmac-sha256:'||pg_catalog.repeat('2',64),0,pg_temp.la(86),1))->>'reason',
  'bound_exhausted','send liability cannot precede a successful durable release for the exact subject');
insert into app.local_outreach_acceptance_effects(id,run_id,capability,operation,idempotency_key,request_hash,
  candidacy_id,person_id,test_recipient_hash,reserved_credited_liability,reserved_send_liability,
  actual_credited_liability,state,claim_token,resolution_code,possible_effect_at,settled_at)
select pg_temp.la(87),pg_temp.la(34),'recipient_release','instantly_leads_add',
  'v1|instantly_leads_add|'||pg_temp.la(87),pg_catalog.repeat('7',64),candidacy_id,person_id,
  'hmac-sha256:'||pg_catalog.repeat('3',64),0,0,0,'succeeded',pg_temp.la(88),'provider_accepted',now(),now()
from la_candidates where ordinal=3;
update app.local_outreach_acceptance_recipients set release_effect_id=pg_temp.la(87),released_at=now()
where run_id=pg_temp.la(34) and person_id=pg_temp.la(23);
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),'email_send','email_send_liability',
  'v1|email_send_liability|'||pg_temp.la(89),pg_catalog.repeat('8',64),
  (select candidacy_id from la_candidates where ordinal=3),pg_temp.la(23),'hmac-sha256:'||pg_catalog.repeat('3',64),0,pg_temp.la(90),3))->>'outcome',
  'reserved','one released subject can reserve at most its full three-message liability once');
select is((private.mark_local_outreach_acceptance_effect_calling(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(34)
    and operation='email_send_liability'),pg_temp.la(90)))->>'reason','operation_not_bound',
  'reserved physical-send liability cannot use the immediate provider-call door');
select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),'email_send','email_send_liability',
  'v1|email_send_liability|'||pg_temp.la(91),pg_catalog.repeat('9',64),
  (select candidacy_id from la_candidates where ordinal=3),pg_temp.la(23),'hmac-sha256:'||pg_catalog.repeat('3',64),0,pg_temp.la(92),1))->>'reason',
  'bound_exhausted','a second UUID cannot mint more send liability for the same subject');
select is((select reserved_recipients from app.local_outreach_acceptance_runs where id=pg_temp.la(34)),2,
  'the distinct release/send subject union advances the recipient bound exactly once per subject');
select is((select reserved_sends from app.local_outreach_acceptance_runs where id=pg_temp.la(34)),3,
  'the lifetime physical-send liability counter retains the exact bounded amount');
select is(private.halt_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),'operator_stop'),'replayed',
  'the operator halt door is monotonic after an automatic safety halt');
select is(private.halt_local_outreach_acceptance_run(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(38),'different_reason'),'replayed',
  'halt cannot resume or rewrite its first reason');
select is((select halt_code from app.local_outreach_acceptance_runs where id=pg_temp.la(38)),
  'credit_overage','the first halt reason remains durable');

select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(41),'instantly_order','instantly_domain_order',
  'v1|instantly_domain_order|'||pg_temp.la(95),pg_catalog.repeat('b',64),
  null,null,null,0,pg_temp.la(96),0))->>'outcome','reserved',
  'the exact signed order ceiling can reserve an operator-only fence');
select is((private.mark_local_outreach_acceptance_effect_calling(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(41),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(41)
    and operation='instantly_domain_order'),pg_temp.la(96)))->>'reason','operation_not_bound',
  'domain order cannot call before its exact durable order intent and provider-effect fence are pinned');

select is((private.reserve_local_outreach_acceptance_effect(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),'campaign_mutation','instantly_campaign_create',
  'v1|instantly_campaign_create|'||pg_temp.la(93),pg_catalog.repeat('a',64),
  null,null,null,0,pg_temp.la(94),0))->>'outcome','reserved',
  'the signed campaign-operation ceiling can reserve an operator-only fence');
select is((private.mark_local_outreach_acceptance_effect_calling(
  'sha256:'||pg_catalog.repeat('a',64),pg_temp.la(34),
  (select id from app.local_outreach_acceptance_effects where run_id=pg_temp.la(34)
    and operation='instantly_campaign_create'),pg_temp.la(94)))->>'reason','operation_not_bound',
  'a campaign mutation cannot cross the call edge without the exact B-owned control fence');

select * from finish();
rollback;
