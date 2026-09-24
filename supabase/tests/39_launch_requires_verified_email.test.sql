-- PUB-04/M3: the protected launch and the six-state read share one operand.
begin;
select no_plan();
grant provena_web to postgres with inherit false, set true;

create function pg_temp.launch_id(n integer) returns uuid language sql immutable as $fn$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
insert into auth.users(id) values(pg_temp.launch_id(39001)),(pg_temp.launch_id(39002));
set local role provena_migrator;
select ok(exists(select 1 from app.schema_revisions where revision='20260907051537'
  and minimum_runtime_revision='20260904200000' and release_sha is null),
  'M3 records its actual revision without raising the existing worker runtime floor');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc where oid in (
  'private.launch_campaign(uuid,uuid,uuid,bigint,uuid)'::regprocedure,
  'private.load_role_outreach_summary(uuid,uuid,uuid)'::regprocedure)
  and proowner = 'provena_migrator'::regrole and prosecdef and proconfig = array['search_path=""']::text[]), 2,
  'both replaced functions retain migrator ownership, definer rights and an empty search path');
select ok(not exists(select 1 from pg_catalog.unnest(array['public','anon','authenticated','service_role','provena_worker','provena_backup']) as caller(name)
  cross join pg_catalog.unnest(array['private.launch_campaign(uuid,uuid,uuid,bigint,uuid)',
    'private.load_role_outreach_summary(uuid,uuid,uuid)']) as door(signature)
  where pg_catalog.has_function_privilege(caller.name,door.signature,'EXECUTE')),
  'API, worker and backup identities cannot execute the launch or summary door');
select ok(pg_catalog.has_function_privilege('provena_web','private.launch_campaign(uuid,uuid,uuid,bigint,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web','private.load_role_outreach_summary(uuid,uuid,uuid)','EXECUTE'),
  'the web role retains both protected doors');
select ok(pg_catalog.pg_get_function_result('private.load_role_outreach_summary(uuid,uuid,uuid)'::regprocedure) like '%member_counts_json jsonb%'
  and pg_catalog.pg_get_function_result('private.load_role_outreach_summary(uuid,uuid,uuid)'::regprocedure) not like '%published_member_count%',
  'the summary exposes the new JSON operand and removes the old ambiguous total');

insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.launch_id(39011),pg_temp.launch_id(39001),'launch-count-cpl@example.test','Launch counts CPL'),
  (pg_temp.launch_id(39012),pg_temp.launch_id(39002),'launch-count-other@example.test','Other synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.launch_id(39021),'Launch counts Company','launch-counts-test','UTC',pg_temp.launch_id(39011));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
    config_json,capabilities_json,connected_at,created_by_member_id)
values(pg_temp.launch_id(39031),'instantly','global','global','Synthetic Instantly','connected',
  '{}','{}',now(),pg_temp.launch_id(39011));
create temporary table launch_cases(slot integer primary key,label text,statuses app.campaign_member_status[],expected_counts jsonb,can_launch boolean,
  role_id uuid,campaign_id uuid,version_id uuid,domain_id uuid,inbox_id uuid,batch_id uuid) on commit drop;
insert into launch_cases(slot,label,statuses,expected_counts,can_launch) values
  (1,'none','{}','{"pending":0,"eligible":0,"linkedinOnly":0,"blocked":0,"enrolled":0,"completed":0}',false),
  (2,'pending only','{pending_enrichment,pending_enrichment}','{"pending":2,"eligible":0,"linkedinOnly":0,"blocked":0,"enrolled":0,"completed":0}',false),
  (3,'LinkedIn only','{linkedin_only}','{"pending":0,"eligible":0,"linkedinOnly":1,"blocked":0,"enrolled":0,"completed":0}',false),
  (4,'blocked only','{blocked}','{"pending":0,"eligible":0,"linkedinOnly":0,"blocked":1,"enrolled":0,"completed":0}',false),
  (5,'enrolled only','{enrolled}','{"pending":0,"eligible":0,"linkedinOnly":0,"blocked":0,"enrolled":1,"completed":0}',false),
  (6,'completed only','{completed}','{"pending":0,"eligible":0,"linkedinOnly":0,"blocked":0,"enrolled":0,"completed":1}',false),
  (7,'one eligible','{email_eligible}','{"pending":0,"eligible":1,"linkedinOnly":0,"blocked":0,"enrolled":0,"completed":0}',true),
  (8,'mixed','{pending_enrichment,linkedin_only,blocked,email_eligible,enrolled,completed}','{"pending":1,"eligible":1,"linkedinOnly":1,"blocked":1,"enrolled":1,"completed":1}',true);
update launch_cases set role_id=pg_temp.launch_id(39100+slot),campaign_id=pg_temp.launch_id(39200+slot),version_id=pg_temp.launch_id(39300+slot),
  domain_id=pg_temp.launch_id(39400+slot),inbox_id=pg_temp.launch_id(39500+slot),batch_id=pg_temp.launch_id(39600+slot);
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
  select role_id,pg_temp.launch_id(39021),'Launch counts ' || label,'active','UTC',pg_temp.launch_id(39011) from launch_cases;
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,provisioning_started_at,created_by_member_id)
  select domain_id,pg_temp.launch_id(39021),role_id,('launch-count-' || slot || '.example')::extensions.citext,'warming',now()-interval '30 days',
    now()-interval '29 days',pg_temp.launch_id(39011) from launch_cases;
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,provider_connection_id)
  select inbox_id,domain_id,pg_temp.launch_id(39021),'sam',('sam@launch-count-' || slot || '.example')::extensions.citext,
    'Sam','Fixture','Head of Talent','ready',true,now()-interval '500 hours',99,
    pg_temp.launch_id(39031) from launch_cases;
\ir fixtures/sending-mailbox-identity.psql

insert into app.campaigns(id,company_id,role_id,created_by_member_id)
  select campaign_id,pg_temp.launch_id(39021),role_id,pg_temp.launch_id(39011) from launch_cases;
insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash)
  select version_id,campaign_id,pg_temp.launch_id(39021),1,1,pg_temp.launch_id(39011),'cpl_edited',pg_catalog.repeat('a',64) from launch_cases;
insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json)
  select version_id,step.n,step.day_offset,step.subject,'<p>Synthetic launch copy.</p>','[]'
  from launch_cases cross join(values(1,0,'Synthetic subject'),(2,3,null)) as step(n,day_offset,subject);
update app.campaigns as campaign set current_version_id=fixture.version_id,client_reviewed_version_id=fixture.version_id,
  client_reviewed_by_member_id=pg_temp.launch_id(39011),client_reviewed_at=now() from launch_cases as fixture where campaign.id=fixture.campaign_id;

-- Synthetic upstream records use the existing transition doors; Published is
-- still sourced by a real membership. No public candidate-writing task exists.
create temporary table launch_members(case_slot integer,ordinal bigint,status app.campaign_member_status,person_id uuid,candidacy_id uuid,
  membership_id uuid,contact_id uuid,primary key(case_slot,ordinal)) on commit drop;
insert into launch_members(case_slot,ordinal,status,person_id,membership_id,contact_id)
  select fixture.slot,item.ordinal,item.status,pg_temp.launch_id(40000+fixture.slot*100+item.ordinal::integer),
    pg_temp.launch_id(41000+fixture.slot*100+item.ordinal::integer),
    case when item.status in('email_eligible','enrolled','completed') then pg_temp.launch_id(42000+fixture.slot*100+item.ordinal::integer) end
  from launch_cases as fixture cross join lateral pg_catalog.unnest(fixture.statuses) with ordinality as item(status,ordinal);
insert into app.people(id,full_name) select person_id,'Synthetic launch candidate ' || case_slot || '-' || ordinal from launch_members;
update launch_members as member set candidacy_id=opened.candidacy_id from (
  select fixture.case_slot,fixture.ordinal,created.candidacy_id from launch_members as fixture join launch_cases as role_case on role_case.slot=fixture.case_slot
  cross join lateral private.open_candidacy(role_case.role_id,fixture.person_id,'system',null,null,null,null,'launch_counts_fixture',null,now(),null,null) as created
) as opened where member.case_slot=opened.case_slot and member.ordinal=opened.ordinal;
select transitioned.outcome from launch_members as fixture cross join lateral private.transition_candidate(
  fixture.candidacy_id,'cpl_approved','member',pg_temp.launch_id(39011),null,null,null,'review_action',null,null,null,now(),null,null,null) as transitioned;
insert into app.contact_methods(id,person_id,kind,classification,value,normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
  select contact_id,person_id,'email','personal','launch-' || person_id::text || '@example.test','launch-' || person_id::text || '@example.test',
    'verified',now(),now(),now() from launch_members where contact_id is not null;
insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,request_hash)
  select fixture.batch_id,fixture.campaign_id,fixture.version_id,pg_temp.launch_id(39011),'launch-counts-' || fixture.slot,now(),
    private.campaign_publication_request_hash(array(select candidacy_id from launch_members where case_slot=fixture.slot order by candidacy_id))
  from launch_cases as fixture where pg_catalog.cardinality(fixture.statuses)>0;
insert into app.campaign_memberships(id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
  selected_contact_method_id,linkedin_only_at,blocked_reason)
  select member.membership_id,fixture.campaign_id,fixture.version_id,fixture.batch_id,member.candidacy_id,fixture.role_id,member.person_id,member.status,now(),
    member.contact_id,case when member.status='linkedin_only' then now() end,case when member.status='blocked' then 'suppressed' end
  from launch_members as member join launch_cases as fixture on fixture.slot=member.case_slot;
select transitioned.outcome from launch_members as fixture cross join lateral private.transition_candidate(
  fixture.candidacy_id,'published','member',pg_temp.launch_id(39011),null,null,null,'campaign_membership',fixture.membership_id,null,null,now(),null,null,null) as transitioned;
set constraints all immediate;
set constraints all deferred;

create temporary table launch_effect_baseline as select
  (select count(*) from app.outbox_events) as outbox_count,
  (select count(*) from app.idempotency_records where scope like 'provider_effect:%') as effect_count,
  (select count(*) from app.messages) as message_count;
grant select on launch_cases to provena_web;

set local role provena_web;
select is((select summary.member_counts_json from private.load_role_outreach_summary(pg_temp.launch_id(39011),pg_temp.launch_id(39001),fixture.role_id) as summary),
  fixture.expected_counts,'exact six-key summary counts for ' || fixture.label) from launch_cases as fixture order by fixture.slot;
select is((select count(*)::integer from private.load_role_outreach_summary(pg_temp.launch_id(39011),pg_temp.launch_id(39002),pg_temp.launch_id(39101))),0,
  'a forged active actor pair cannot load even the empty summary');
select ok((select role_id is null and member_counts_json='{"pending":0,"eligible":0,"linkedinOnly":0,"blocked":0,"enrolled":0,"completed":0}'::jsonb
  from private.load_role_outreach_summary(pg_temp.launch_id(39011),pg_temp.launch_id(39001),pg_temp.launch_id(39999))),
  'a missing Role keeps its missing identity while counts stay exact zero');
select is((select result.outcome from private.launch_campaign(pg_temp.launch_id(39011),pg_temp.launch_id(39002),pg_temp.launch_id(39207),0,pg_temp.launch_id(39998)) as result),
  'actor_forbidden','verified membership does not bypass the active Member pair');
select is((select result.outcome || ':' || pg_catalog.array_to_string(result.unmet_gates,',')
  from private.launch_campaign(pg_temp.launch_id(39011),pg_temp.launch_id(39001),fixture.campaign_id,0,pg_temp.launch_id(39998)) as result),
  'blocked:published_members','the stored command refuses ' || fixture.label) from launch_cases as fixture where not fixture.can_launch order by fixture.slot;

set local role provena_migrator;
select ok(not exists(select 1 from app.campaigns as campaign join launch_cases as fixture on campaign.id=fixture.campaign_id
  where campaign.status<>'draft' or campaign.lock_version<>0 or campaign.launched_at is not null or campaign.launched_version_id is not null),
  'none of the forced refusals changes campaign state, version, lock or launch timestamp');
select is((select count(*)::integer from app.audit_events where action='campaign.launched' and resource_id in(select campaign_id from launch_cases)),0,
  'the forced refusals append no launch audit');
set local role provena_web;
select is((select result.outcome || ':' || result.launched_campaign_status::text || ':' || result.launched_lock_version::text || ':' || pg_catalog.cardinality(result.unmet_gates)::text
  from private.launch_campaign(pg_temp.launch_id(39011),pg_temp.launch_id(39001),fixture.campaign_id,0,pg_temp.launch_id(39998)) as result),
  'launched:launched:1:0','one eligible member opens the command for ' || fixture.label) from launch_cases as fixture where fixture.can_launch order by fixture.slot;

set local role provena_migrator;
set constraints all immediate;
select is((select count(*)::integer from app.campaigns as campaign join launch_cases as fixture on campaign.id=fixture.campaign_id
  where fixture.can_launch and campaign.status='launched' and campaign.lock_version=1 and campaign.launched_at is not null
    and campaign.launched_version_id=fixture.version_id and campaign.client_reviewed_version_id=fixture.version_id),2,
  'both successful launches pin the exact reviewed version once');
select is((select count(*)::integer from app.audit_events where action='campaign.launched' and resource_id in(select campaign_id from launch_cases)
  and after_json->>'publishedMembers'='1' and after_json->>'sendableInboxes'='1'),2,
  'each launch audit records the eligible operand rather than the six-member mixed total');
select ok((select (select count(*) from app.outbox_events)=outbox_count+2
  and (select count(*) from app.idempotency_records where scope like 'provider_effect:%')=effect_count
  and (select count(*) from app.messages)=message_count from launch_effect_baseline),
  'successful launches each append one durable SND06 outbox event while blocked launches create no effect or message');
set local role provena_web;
select is((select summary.member_counts_json from private.load_role_outreach_summary(pg_temp.launch_id(39011),pg_temp.launch_id(39001),fixture.role_id) as summary),
  fixture.expected_counts,'launch leaves membership counts unchanged for ' || fixture.label) from launch_cases as fixture where fixture.can_launch order by fixture.slot;
select * from finish();
rollback;
