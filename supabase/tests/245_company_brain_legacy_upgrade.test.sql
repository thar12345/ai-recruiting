begin;
grant provena_worker to postgres with inherit false, set true;
select plan(4);
insert into auth.users(id) values ('00000000-0000-4000-8000-000000024501');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,status) values ('00000000-0000-4000-8000-000000024511','00000000-0000-4000-8000-000000024501','brain-upgrade@example.test','active');
insert into app.companies(id,name,slug,primary_domain,status,time_zone,created_by_member_id) values ('00000000-0000-4000-8000-000000024521','Upgrade Company','legacy-research-upgrade-company','upgrade.example.test','active','UTC','00000000-0000-4000-8000-000000024511');
insert into app.company_brains(id,company_id) values ('00000000-0000-4000-8000-000000024531','00000000-0000-4000-8000-000000024521');
insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
values ('00000000-0000-4000-8000-000000024541','00000000-0000-4000-8000-000000024531',1,'human_edit',1,pg_catalog.repeat('a',64),
'{"what_they_do":true,"stage_and_funding":true,"competitor":true,"talent_source":true,"selling_point":true}'::jsonb,'00000000-0000-4000-8000-000000024511');
insert into app.company_brain_items(company_brain_version_id,section,display_text,ordinal,stable_key,origin_kind,created_by_member_id)
select '00000000-0000-4000-8000-000000024541',section,case when section='what_they_do' then 'Human confirmed company description.' else 'Historical ' || section end,0,section || ':original',case when section='what_they_do' then 'human_authored' else 'legacy_unverified' end,case when section='what_they_do' then '00000000-0000-4000-8000-000000024511'::uuid else null end
from pg_catalog.unnest(array['what_they_do','stage_and_funding','competitor','talent_source','selling_point']) as section;
update app.company_brains set current_version_id='00000000-0000-4000-8000-000000024541',lock_version=1 where id='00000000-0000-4000-8000-000000024531';
update app.ai_prompt_versions set retired_at=pg_catalog.transaction_timestamp() where capability='company_brain_generation' and activated_at is not null and retired_at is null;
update app.ai_prompt_versions set activated_at=pg_catalog.transaction_timestamp() where capability='company_brain_generation' and version_number=8;
create temporary table upgrade_request on commit drop as select * from private.request_company_brain_refresh('00000000-0000-4000-8000-000000024511','00000000-0000-4000-8000-000000024501','00000000-0000-4000-8000-000000024521',1,'00000000-0000-4000-8000-000000024541',null,'00000000-0000-4000-8000-000000024551','00000000-0000-4000-8000-000000024552');
select is((select outcome from upgrade_request),'created','existing refresh door queues historical five-section upgrade');
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from upgrade_request);
select is((select outcome from private.register_company_brain_workflow_run((select job_id from upgrade_request),(select outbox_event_id from upgrade_request),'upgrade-research-run')),'registered','upgrade uses existing durable workflow registration');
create temporary table upgrade_claim on commit drop as select * from private.claim_company_brain_generation((select job_id from upgrade_request),(select outbox_event_id from upgrade_request),'00000000-0000-4000-8000-000000024553',120,'upgrade-research-run');
select is((select outcome from upgrade_claim),'claimed','existing worker claims legacy research upgrade');
select ok((select requested_sections @> array['customers_and_business_model','technology_and_engineering','growth_and_momentum','founders_and_team'] from upgrade_claim),'legacy upgrade researches every newly introduced section in the first run');
select * from finish();
rollback;
