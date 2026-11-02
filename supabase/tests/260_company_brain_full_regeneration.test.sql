begin;
grant usage on schema extensions to provena_release_operator;
grant provena_web, provena_worker, provena_release_operator to postgres with inherit false, set true;
select plan(65);
create function pg_temp.rid(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id) values (pg_temp.rid(260001));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,status)
values(pg_temp.rid(260011),pg_temp.rid(260001),'regeneration@example.test','active');
insert into app.companies(id,name,slug,primary_domain,status,time_zone,created_by_member_id)
select pg_temp.rid(260000+n),'Regeneration fixture '||n,'regeneration-fixture-'||n,
  'regeneration.example.test','active','UTC',pg_temp.rid(260011)
from pg_catalog.generate_series(21,28) n;
insert into app.company_brains(id,company_id)
select pg_temp.rid(260100+n),pg_temp.rid(260000+n) from pg_catalog.generate_series(21,28) n;
insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,
  content_checksum,section_coverage_json,created_by_member_id)
select pg_temp.rid(260200+n),pg_temp.rid(260100+n),1,'human_edit',case when n=28 then 3 else 2 end,pg_catalog.repeat('a',64),
  (select pg_catalog.jsonb_object_agg(section,pg_catalog.jsonb_build_object(
    'coverage','supported','provenance','cpl_edited','researched_at',null,'human_edit_reason','Synthetic prior edit'))
   from pg_catalog.unnest(case when n=28 then array['what_they_do','customers_and_business_model','competitor','technology_and_engineering','stage_and_funding','growth_and_momentum','founders_and_team','selling_point','talent_source'] else array['what_they_do','stage_and_funding','competitor','talent_source','selling_point'] end) section),
  pg_temp.rid(260011)
from pg_catalog.generate_series(21,28) n;
insert into app.company_brain_items(company_brain_version_id,section,display_text,ordinal,stable_key,origin_kind,created_by_member_id)
select pg_temp.rid(260200+n),section,'Prior human content '||section,0,section||':old','human_authored',pg_temp.rid(260011)
from pg_catalog.generate_series(21,28) n cross join
  pg_catalog.unnest(case when n=28 then array['what_they_do','customers_and_business_model','competitor','technology_and_engineering','stage_and_funding','growth_and_momentum','founders_and_team','selling_point','talent_source'] else array['what_they_do','stage_and_funding','competitor','talent_source','selling_point'] end) section;
update app.company_brains b set current_version_id=v.id,lock_version=1
from app.company_brain_versions v where v.company_brain_id=b.id and b.id between pg_temp.rid(260121) and pg_temp.rid(260128);
create temporary table requests(slot integer,outcome text,company_brain_id uuid,current_version_id uuid,
  lock_version bigint,job_id uuid,outbox_event_id uuid,replayed boolean) on commit drop;
create temporary table claims on commit drop as select 0 as slot, c.* from private.claim_company_brain_generation(
  pg_temp.rid(269991),pg_temp.rid(269992),pg_temp.rid(269993),120,'missing-regeneration-run') c with no data;
create function pg_temp.regenerate(n integer,k integer) returns table(
  outcome text,company_brain_id uuid,current_version_id uuid,lock_version bigint,job_id uuid,outbox_event_id uuid,replayed boolean
) language sql as $$
  select * from private.prepare_company_brain_regeneration(pg_temp.rid(260011),pg_temp.rid(260001),
    pg_temp.rid(260000+n),pg_temp.rid(260200+n),1,pg_temp.rid(261000+k),pg_temp.rid(262000+k),true)
$$;
create function pg_temp.draft(mode text) returns jsonb language sql as $$
  with sections as (select section from pg_catalog.unnest(array['what_they_do','customers_and_business_model','competitor',
    'technology_and_engineering','stage_and_funding','growth_and_momentum','founders_and_team','selling_point','talent_source']) section),
  supported as (select section from sections where case when mode='empty' then false
    when mode='partial' then section='what_they_do' else section<>'talent_source' end)
  select pg_catalog.jsonb_build_object('canonicalContent','fresh synthetic research',
    'contentState',case when mode='empty' then 'empty' else 'partial' end,
    'coverage',(select pg_catalog.jsonb_object_agg(section,case when section in(select section from supported) then 'supported' else 'unknown' end) from sections),
    'sources',case when mode='empty' then '[]'::jsonb else pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'checksumInput','synthetic source','publisher','example.test','title','Fresh evidence','url','https://example.test/fresh')) end,
    'items',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('section',section,'ordinal',0,'origin','web_researched',
      'stableKey',section||':fresh','text','Fresh research '||section,'sourceUrls',pg_catalog.jsonb_build_array('https://example.test/fresh'))) from supported),'[]'::jsonb))
$$;
grant execute on function pg_temp.rid(integer), pg_temp.regenerate(integer,integer), pg_temp.draft(text)
to provena_release_operator,provena_worker,provena_web;
grant select,insert on requests,claims to provena_release_operator,provena_worker,provena_web;
reset role;
select ok(has_function_privilege('provena_release_operator','private.prepare_company_brain_regeneration(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)','EXECUTE'),'only the operator can request full replacement');
select ok(not exists(select 1 from pg_catalog.unnest(array['anon','authenticated','service_role','authenticator','provena_web','provena_worker','provena_backup']) role_name
  where has_function_privilege(role_name,'private.prepare_company_brain_regeneration(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)','EXECUTE')),'ordinary runtimes cannot request full replacement');
select is((select minimum_runtime_revision from app.schema_revisions where revision='20261102190552'),'20261101021046','full regeneration preserves the runtime floor');
set local role provena_release_operator;
select is((select outcome from private.prepare_company_brain_regeneration(pg_temp.rid(260011),pg_temp.rid(269999),pg_temp.rid(260021))),'actor_forbidden','wrong actor identity fails closed');
select is((select outcome from private.prepare_company_brain_regeneration(pg_temp.rid(260011),pg_temp.rid(260001),pg_temp.rid(269999))),'not_found','unknown company is refused');
select is((select outcome from private.prepare_company_brain_regeneration(pg_temp.rid(260011),pg_temp.rid(260001),pg_temp.rid(260021))),'inspected','default operation only inspects identifiers');
select is((select outcome from private.prepare_company_brain_regeneration(pg_temp.rid(260011),pg_temp.rid(260001),pg_temp.rid(260021),null,null,null,null,true)),'invalid_request','replacement requires exact reviewed snapshot and request identity');
insert into requests select 1,r.* from pg_temp.regenerate(21,1) r;
select is((select outcome from requests where slot=1),'created','fully human-edited legacy brain can be explicitly regenerated');
select is((select outcome from pg_temp.regenerate(21,1)),'replayed','same request never queues twice');
select is((select outcome from pg_temp.regenerate(22,1)),'idempotency_conflict','request key cannot be reused for a different company');
select is((select outcome from pg_temp.regenerate(21,2)),'active_job_exists','another key cannot queue a concurrent run');
reset role;
select is((select current_version_id from app.company_brains where id=pg_temp.rid(260121)),pg_temp.rid(260221),'old version remains current while research is pending');
select is((select count(*)::integer from app.job_runs where subject_id=pg_temp.rid(260121)),1,'replays and duplicates leave exactly one job');
select is((select input_json->>'researchMode' from app.job_runs where id=(select job_id from requests where slot=1)),'full_regeneration','full replacement intent is durable');
select is((select count(*)::integer from app.audit_events where action='company_brain.regeneration_requested' and resource_id=pg_temp.rid(260121)),1,'replacement intent is audited once');
set local role provena_migrator;
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from requests where slot=1);
set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run((select job_id from requests where slot=1),
  (select outbox_event_id from requests where slot=1),'regeneration-run-1')),'registered','scenario 1 registers through the existing workflow');
insert into claims select 1,c.* from private.claim_company_brain_generation((select job_id from requests where slot=1),
  (select outbox_event_id from requests where slot=1),pg_temp.rid(263001),120,'regeneration-run-1') c;
select is((select outcome from claims where slot=1),'claimed','existing worker claims a full regeneration');
select ok((select requested_sections @> array['what_they_do','customers_and_business_model','competitor','technology_and_engineering',
  'stage_and_funding','growth_and_momentum','founders_and_team','selling_point'] from claims where slot=1),'all eight active research sections are requested');
set local role provena_worker;
select is((select outcome from private.complete_company_brain_generation((select job_id from requests where slot=1),
  (select ai_run_id from claims where slot=1),pg_temp.rid(263001),'{}'::jsonb,pg_temp.draft('full'),100,100,'reported','regeneration-response-1',8)),
  'created','scenario 1 settles with created');
reset role;

select is((select count(*)::integer from app.company_brain_items where company_brain_version_id=(select current_version_id from app.company_brains where id=pg_temp.rid(260121))),8,'new version contains eight freshly researched sections');
select is((select count(*)::integer from app.company_brain_items where company_brain_version_id=(select current_version_id from app.company_brains where id=pg_temp.rid(260121)) and origin_kind='human_authored'),0,'no old human items carry into the new version');
select is((select count(*)::integer from app.company_brain_items where company_brain_version_id=pg_temp.rid(260221)),5,'all old human items remain in the historical version');
select is((select parent_version_id from app.company_brain_versions where id=(select current_version_id from app.company_brains where id=pg_temp.rid(260121))),pg_temp.rid(260221),'published version retains history lineage');
select is((select count(*)::integer from app.company_brain_sources where company_brain_version_id=(select current_version_id from app.company_brains where id=pg_temp.rid(260121))),8,'fresh items retain their new citations');
select is((select count(*)::integer from app.audit_events where action='company_brain.regeneration_completed' and resource_id=(select current_version_id from app.company_brains where id=pg_temp.rid(260121))),1,'publication is audited as regeneration');
set local role provena_release_operator;
select is((select outcome from pg_temp.regenerate(21,1)),'replayed','original request replays after the current version changes');
set local role provena_migrator;
update app.idempotency_records set status='processing',completed_at=null
where scope='company_brain.regeneration.request' and idempotency_key=pg_temp.rid(261002)::text;
set local role provena_release_operator;
select is((select outcome from pg_temp.regenerate(21,2)),'idempotency_conflict','an unresolved durable request cannot be treated as fresh intent');

set local role provena_release_operator;
insert into requests select 2,r.* from pg_temp.regenerate(22,3) r;
select is((select outcome from requests where slot=2),'created','scenario 2 requests regeneration');
set local role provena_migrator;
update app.company_brains set lock_version=lock_version+1 where id=pg_temp.rid(260122);
set local role provena_migrator;
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from requests where slot=2);
set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run((select job_id from requests where slot=2),
  (select outbox_event_id from requests where slot=2),'regeneration-run-2')),'registered','scenario 2 registers through the existing workflow');
insert into claims select 2,c.* from private.claim_company_brain_generation((select job_id from requests where slot=2),
  (select outbox_event_id from requests where slot=2),pg_temp.rid(263002),120,'regeneration-run-2') c;
select is((select outcome from claims where slot=2),'stale_superseded','an edit before claim refuses provider work');
reset role;
select is((select count(*)::integer from app.ai_runs where job_run_id=(select job_id from requests where slot=2)),0,'stale claim creates no provider attempt');
set local role provena_release_operator;
insert into requests select 3,r.* from pg_temp.regenerate(23,4) r;
select is((select outcome from requests where slot=3),'created','scenario 3 requests regeneration');
set local role provena_migrator;
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from requests where slot=3);
set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run((select job_id from requests where slot=3),
  (select outbox_event_id from requests where slot=3),'regeneration-run-3')),'registered','scenario 3 registers through the existing workflow');
insert into claims select 3,c.* from private.claim_company_brain_generation((select job_id from requests where slot=3),
  (select outbox_event_id from requests where slot=3),pg_temp.rid(263003),120,'regeneration-run-3') c;
set local role provena_migrator;
update app.company_brains set lock_version=lock_version+1 where id=pg_temp.rid(260123);
set local role provena_worker;
select is((select outcome from private.complete_company_brain_generation((select job_id from requests where slot=3),
  (select ai_run_id from claims where slot=3),pg_temp.rid(263003),'{}'::jsonb,pg_temp.draft('full'),100,100,'reported','regeneration-response-3',8)),
  'stale_superseded','scenario 3 settles with stale_superseded');
reset role;
select is((select current_version_id from app.company_brains where id=pg_temp.rid(260123)),pg_temp.rid(260223),'an edit during research preserves the current version');
set local role provena_release_operator;
insert into requests select 4,r.* from pg_temp.regenerate(24,5) r;
select is((select outcome from requests where slot=4),'created','scenario 4 requests regeneration');
set local role provena_migrator;
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from requests where slot=4);
set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run((select job_id from requests where slot=4),
  (select outbox_event_id from requests where slot=4),'regeneration-run-4')),'registered','scenario 4 registers through the existing workflow');
insert into claims select 4,c.* from private.claim_company_brain_generation((select job_id from requests where slot=4),
  (select outbox_event_id from requests where slot=4),pg_temp.rid(263004),120,'regeneration-run-4') c;
select is((select outcome from private.fail_company_brain_generation((select job_id from requests where slot=4),(select ai_run_id from claims where slot=4),
  pg_temp.rid(263004),'provider_refused',false,0,0,'unknown',null,0)),'failed','provider failure settles durably');
reset role;
select is((select current_version_id from app.company_brains where id=pg_temp.rid(260124)),pg_temp.rid(260224),'provider failure preserves the old brain');
set local role provena_web;
insert into requests select 8,r.outcome,r.company_brain_id,pg_temp.rid(260224),1,r.job_id,r.outbox_event_id,r.replayed
from private.request_company_brain_refresh(pg_temp.rid(260011),pg_temp.rid(260001),pg_temp.rid(260024),1,pg_temp.rid(260224),
  (select job_id from requests where slot=4),pg_temp.rid(261008),pg_temp.rid(262008)) r;
select is((select outcome from requests where slot=8),'created','exact terminal retry remains available');
reset role;
select is((select input_json->>'researchMode' from app.job_runs where id=(select job_id from requests where slot=8)),'full_regeneration','terminal retry retains full replacement intent');
select is((select causation_id from app.outbox_events where id=(select outbox_event_id from requests where slot=8)),
  (select outbox_event_id from requests where slot=4),'terminal retry preserves outbox causation');
set local role provena_migrator;
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from requests where slot=8);
set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run((select job_id from requests where slot=8),
  (select outbox_event_id from requests where slot=8),'regeneration-run-8')),'registered','scenario 8 registers through the existing workflow');
insert into claims select 8,c.* from private.claim_company_brain_generation((select job_id from requests where slot=8),
  (select outbox_event_id from requests where slot=8),pg_temp.rid(263008),120,'regeneration-run-8') c;
select ok((select requested_sections @> array['what_they_do','customers_and_business_model','competitor','technology_and_engineering',
  'stage_and_funding','growth_and_momentum','founders_and_team','selling_point'] from claims where slot=8),'retry still researches all eight sections');
set local role provena_worker;
select is((select outcome from private.complete_company_brain_generation((select job_id from requests where slot=8),
  (select ai_run_id from claims where slot=8),pg_temp.rid(263008),'{}'::jsonb,pg_temp.draft('full'),100,100,'reported','regeneration-response-8',8)),
  'created','scenario 8 settles with created');
reset role;
set local role provena_release_operator;
insert into requests select 5,r.* from pg_temp.regenerate(25,6) r;
select is((select outcome from requests where slot=5),'created','scenario 5 requests regeneration');
set local role provena_migrator;
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from requests where slot=5);
set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run((select job_id from requests where slot=5),
  (select outbox_event_id from requests where slot=5),'regeneration-run-5')),'registered','scenario 5 registers through the existing workflow');
insert into claims select 5,c.* from private.claim_company_brain_generation((select job_id from requests where slot=5),
  (select outbox_event_id from requests where slot=5),pg_temp.rid(263005),120,'regeneration-run-5') c;
set local role provena_worker;
select is((select outcome from private.complete_company_brain_generation((select job_id from requests where slot=5),
  (select ai_run_id from claims where slot=5),pg_temp.rid(263005),'{}'::jsonb,pg_temp.draft('empty'),100,100,'reported','regeneration-response-5',8)),
  'no_change','scenario 5 settles with no_change');
reset role;
select is((select current_version_id from app.company_brains where id=pg_temp.rid(260125)),pg_temp.rid(260225),'empty research does not replace the usable old brain');
set local role provena_release_operator;
insert into requests select 6,r.* from pg_temp.regenerate(26,7) r;
select is((select outcome from requests where slot=6),'created','scenario 6 requests regeneration');
set local role provena_migrator;
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from requests where slot=6);
set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run((select job_id from requests where slot=6),
  (select outbox_event_id from requests where slot=6),'regeneration-run-6')),'registered','scenario 6 registers through the existing workflow');
insert into claims select 6,c.* from private.claim_company_brain_generation((select job_id from requests where slot=6),
  (select outbox_event_id from requests where slot=6),pg_temp.rid(263006),120,'regeneration-run-6') c;
set local role provena_worker;
select is((select outcome from private.complete_company_brain_generation((select job_id from requests where slot=6),
  (select ai_run_id from claims where slot=6),pg_temp.rid(263006),'{}'::jsonb,pg_temp.draft('partial'),100,100,'reported','regeneration-response-6',8)),
  'created','scenario 6 settles with created');
reset role;
select is((select count(*)::integer from app.company_brain_items where company_brain_version_id=(select current_version_id from app.company_brains where id=pg_temp.rid(260126))),1,'unsupported fresh sections do not inherit old content');
select is((select section_coverage_json->'stage_and_funding'->>'coverage' from app.company_brain_versions where id=(select current_version_id from app.company_brains where id=pg_temp.rid(260126))),'unknown','missing fresh evidence is represented honestly');
set local role provena_release_operator;
insert into requests select 9,r.* from pg_temp.regenerate(28,11) r;
select is((select outcome from requests where slot=9),'created','fully human-edited native brain also permits explicit regeneration');
set local role provena_migrator;
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from requests where slot=9);
set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run((select job_id from requests where slot=9),
  (select outbox_event_id from requests where slot=9),'regeneration-run-9')),'registered','native regeneration registers normally');
insert into claims select 9,c.* from private.claim_company_brain_generation((select job_id from requests where slot=9),
  (select outbox_event_id from requests where slot=9),pg_temp.rid(263009),120,'regeneration-run-9') c;
select is((select outcome from claims where slot=9),'claimed','native all-human sections are eligible only through explicit regeneration');
select is((select outcome from private.complete_company_brain_generation((select job_id from requests where slot=9),
  (select ai_run_id from claims where slot=9),pg_temp.rid(263009),'{}'::jsonb,pg_temp.draft('full'),100,100,'reported','regeneration-response-9',8)),
  'created','native all-human brain is replaced by fresh research');
reset role;
select is((select count(*)::integer from app.company_brain_items where company_brain_version_id=pg_temp.rid(260228)),9,'native historical items remain intact');
set local role provena_release_operator;
insert into requests select 7,r.* from pg_temp.regenerate(27,9) r;
select is((select outcome from requests where slot=7),'created','scenario 7 requests regeneration');
set local role provena_migrator;
update app.ai_prompt_versions set retired_at=pg_catalog.transaction_timestamp()
where capability='company_brain_generation' and activated_at is not null and retired_at is null;
set local role provena_release_operator;
select is((select outcome from pg_temp.regenerate(25,10)),'configuration_unavailable','new request refuses unavailable native research');
set local role provena_migrator;
update app.outbox_events set status='succeeded',published_at=pg_catalog.transaction_timestamp() where id=(select outbox_event_id from requests where slot=7);
set local role provena_worker;
select is((select outcome from private.register_company_brain_workflow_run((select job_id from requests where slot=7),
  (select outbox_event_id from requests where slot=7),'regeneration-run-7')),'registered','scenario 7 registers through the existing workflow');
insert into claims select 7,c.* from private.claim_company_brain_generation((select job_id from requests where slot=7),
  (select outbox_event_id from requests where slot=7),pg_temp.rid(263007),120,'regeneration-run-7') c;
select is((select outcome from claims where slot=7),'configuration_unavailable','claim refuses a native prompt retired after the request');
reset role;
select is((select count(*)::integer from app.ai_runs where job_run_id=(select job_id from requests where slot=7)),0,'configuration refusal creates no provider attempt');
select is((select current_version_id from app.company_brains where id=pg_temp.rid(260127)),pg_temp.rid(260227),'configuration refusal retains the old version');
select * from finish();
rollback;
