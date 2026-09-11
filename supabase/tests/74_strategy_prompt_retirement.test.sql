begin;
select plan(15);

insert into auth.users(id) values ('00000000-0000-4000-9000-000000007401');
set local role provena_migrator;

insert into app.members(id,auth_user_id,email,display_name,status) values (
  '00000000-0000-4000-9000-000000007411',
  '00000000-0000-4000-9000-000000007401',
  'prompt-retirement@example.com','Prompt Retirement','active'
);
insert into app.companies(id,name,slug,status,time_zone,created_by_member_id)
values ('00000000-0000-4000-9000-000000007421','Retirement Company',
  'prompt-retirement-company','active','UTC',
  '00000000-0000-4000-9000-000000007411');
insert into app.roles(id,company_id,title,status,weekly_approval_target,created_by_member_id)
values ('00000000-0000-4000-9000-000000007431',
  '00000000-0000-4000-9000-000000007421','Platform Engineer','draft',3,
  '00000000-0000-4000-9000-000000007411');
set constraints all immediate;
set constraints all deferred;
insert into app.role_brains(id,role_id) values (
  '00000000-0000-4000-9000-000000007441','00000000-0000-4000-9000-000000007431'
);
insert into app.role_brain_versions(id,role_brain_id,version_number,source,
  schema_version,content_checksum,section_coverage_json,created_by_member_id)
values ('00000000-0000-4000-9000-000000007451',
  '00000000-0000-4000-9000-000000007441',1,'human_edit',1,repeat('a',64),
  '{"must_have":"covered","nice_to_have":"not_covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"not_covered","seniority":"not_covered","selling_point":"not_covered"}',
  '00000000-0000-4000-9000-000000007411');
insert into app.role_brain_items(id,role_brain_version_id,stable_key,section,
  display_text,ordinal,origin_kind,created_by_member_id,evidence_exemption_reason)
values ('00000000-0000-4000-9000-000000007461',
  '00000000-0000-4000-9000-000000007451','must_have:backend','must_have',
  'Production backend experience.',0,'human_authored',
  '00000000-0000-4000-9000-000000007411','Synthetic pgTAP fact.');
insert into app.role_brain_approvals(role_brain_version_id,approved_by_member_id,approved_at)
values ('00000000-0000-4000-9000-000000007451','00000000-0000-4000-9000-000000007411',transaction_timestamp());
update app.role_brains set current_version_id='00000000-0000-4000-9000-000000007451',
  latest_approved_version_id='00000000-0000-4000-9000-000000007451',lock_version=1
where id='00000000-0000-4000-9000-000000007441';
insert into app.company_brains(id,company_id) values (
  '00000000-0000-4000-9000-000000007442','00000000-0000-4000-9000-000000007421');
insert into app.company_brain_versions(id,company_brain_id,version_number,
  source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
select '00000000-0000-4000-9000-000000007452',
  '00000000-0000-4000-9000-000000007442',1,'human_edit',2,repeat('b',64),
  jsonb_object_agg(section,jsonb_build_object('coverage','unknown',
    'provenance','cpl_edited','researched_at',null,'human_edit_reason','No verified fact.')),
  '00000000-0000-4000-9000-000000007411'
from unnest(array['what_they_do','stage_and_funding','competitor','talent_source','selling_point']) section;
update app.company_brains set current_version_id='00000000-0000-4000-9000-000000007452'
where id='00000000-0000-4000-9000-000000007442';

-- This transaction's prompt lifecycle changes and synthetic data roll back.
update app.ai_prompt_versions set retired_at=transaction_timestamp()
where capability='strategy_generation' and activated_at is not null and retired_at is null;
insert into app.ai_prompt_versions(id,capability,version_number,provider,
  model_default,prompt_template,output_schema_json,schema_hash,activated_at)
select id,'strategy_generation',version,'testkit','strategy-generator-fake',
  'Synthetic local-only Strategy prompt.',
  '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}',
  'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d',
  case when version=900007401 then transaction_timestamp() else null end
from (values
  ('00000000-0000-4000-9000-000000007471'::uuid,900007401),
  ('00000000-0000-4000-9000-000000007472'::uuid,900007402)
) prompt(id,version);

create function pg_temp.request_generation(key uuid)
returns table(outcome text,job_id uuid,outbox_event_id uuid,correlation_id uuid)
language sql as $function$
  select request.outcome,request.job_id,request.outbox_event_id,request.correlation_id
  from private.request_strategy_generation(
    '00000000-0000-4000-9000-000000007411','00000000-0000-4000-9000-000000007401',
    '00000000-0000-4000-9000-000000007431','00000000-0000-4000-9000-000000007451',
    '00000000-0000-4000-9000-000000007452',null,0,key,key
  ) request;
$function$;
create temporary table original_request on commit drop as
select * from pg_temp.request_generation('00000000-0000-4000-9000-000000007481');
select is((select outcome from original_request),'created','the original prompt creates durable intent');

do $failure$
declare request record; claim record;
begin
  select * into request from original_request;
  perform private.claim_outbox_events(1,300,'pgtap-prompt-retirement',
    '00000000-0000-4000-9000-000000007491',array['provena/strategy.generate.requested.v1']);
  perform private.mark_outbox_published(request.outbox_event_id,
    '00000000-0000-4000-9000-000000007491',request.outbox_event_id,transaction_timestamp());
  perform private.register_strategy_workflow_run(request.job_id,request.outbox_event_id,
    'pgtap-prompt-retirement',request.correlation_id);
  select * into claim from private.claim_strategy_generation(request.job_id,
    request.outbox_event_id,'pgtap-prompt-retirement',request.correlation_id,
    '00000000-0000-4000-9000-000000007492',120);
  if claim.outcome<>'claimed' then raise exception 'Synthetic generation was not claimed'; end if;
  perform private.fail_strategy_generation(request.job_id,claim.ai_run_id,
    '00000000-0000-4000-9000-000000007492','provider_not_configured',false,0,0,'unknown',null);
end
$failure$;
select is((select status::text from app.job_runs where id=(select job_id from original_request)),
  'failed','the original attempt records its controlled provider failure');
select is((select outcome from pg_temp.request_generation('00000000-0000-4000-9000-000000007482')),
  'retry_required','an unretired terminal attempt still requires a bounded retry');
select is((select (workspace_json->'latestGeneration'->>'retryEligible')::boolean
  from private.load_role_strategy_workspace('00000000-0000-4000-9000-000000007411',
    '00000000-0000-4000-9000-000000007401','00000000-0000-4000-9000-000000007431')),
  true,'the workspace offers retry while its pinned prompt is usable');

update app.ai_prompt_versions set retired_at=transaction_timestamp()
where id='00000000-0000-4000-9000-000000007471';
select is((select outcome from pg_temp.request_generation('00000000-0000-4000-9000-000000007483')),
  'prompt_unavailable','retirement alone does not authorize an unconfigured generation');
update app.ai_prompt_versions set activated_at=transaction_timestamp()
where id='00000000-0000-4000-9000-000000007472';
select results_eq(
  $$select outcome,(workspace_json->>'generationEligible')::boolean,
    workspace_json->'latestGeneration'='null'::jsonb
    from private.load_role_strategy_workspace('00000000-0000-4000-9000-000000007411',
      '00000000-0000-4000-9000-000000007401','00000000-0000-4000-9000-000000007431')$$,
  $$values ('not_started'::text,true,true)$$,
  'the workspace offers a fresh request after prompt retirement');
select is((select outcome from private.retry_strategy_generation(
  '00000000-0000-4000-9000-000000007411','00000000-0000-4000-9000-000000007401',
  '00000000-0000-4000-9000-000000007431',(select job_id from original_request),
  '00000000-0000-4000-9000-000000007451','00000000-0000-4000-9000-000000007452',
  null,null,0,'00000000-0000-4000-9000-000000007484','00000000-0000-4000-9000-000000007484')),
  'prompt_unavailable','retry never substitutes a new prompt into the old lineage');
select is((select outcome from private.request_strategy_generation(
  '00000000-0000-4000-9000-000000007411','00000000-0000-4000-9000-000000007499',
  '00000000-0000-4000-9000-000000007431','00000000-0000-4000-9000-000000007451',
  '00000000-0000-4000-9000-000000007452',null,0,
  '00000000-0000-4000-9000-000000007485','00000000-0000-4000-9000-000000007485')),
  'actor_forbidden','fresh requests retain exact Member-pair authorization');

create temporary table replacement_request on commit drop as
select * from pg_temp.request_generation('00000000-0000-4000-9000-000000007486');
select is((select outcome from replacement_request),'created','a fresh request can replace the retired-prompt failure');
select is((select prompt_version_id from app.strategy_generation_jobs
  where job_run_id=(select job_id from replacement_request)),
  '00000000-0000-4000-9000-000000007472'::uuid,'the new attempt pins the newly active prompt');
select results_eq(
  $$select j.status::text,d.prompt_version_id from app.job_runs j
    join app.strategy_generation_jobs d on d.job_run_id=j.id
    where j.id=(select job_id from original_request)$$,
  $$values ('failed'::text,'00000000-0000-4000-9000-000000007471'::uuid)$$,
  'the original failed attempt and prompt lineage remain unchanged');
select is((select submission_count from app.strategy_ai_submission_buckets
  where member_id='00000000-0000-4000-9000-000000007411' and capability='strategy_generation'),
  2,'the fresh request consumes the existing daily submission budget');
select ok((select d.role_brain_version_id=o.role_brain_version_id
    and d.company_brain_version_id=o.company_brain_version_id
    and d.predecessor_job_run_id is null
  from app.strategy_generation_jobs d cross join app.strategy_generation_jobs o
  where d.job_run_id=(select job_id from replacement_request)
    and o.job_run_id=(select job_id from original_request)),
  'recovery preserves both Brain versions and starts a distinct prompt lineage');
select results_eq(
  $$select outcome,job_id=(select job_id from original_request)
    from pg_temp.request_generation('00000000-0000-4000-9000-000000007481')$$,
  $$values ('replayed'::text,true)$$,'the old request key still replays its original result');
select results_eq(
  $$select outcome,job_id=(select job_id from replacement_request)
    from pg_temp.request_generation('00000000-0000-4000-9000-000000007486')$$,
  $$values ('replayed'::text,true)$$,'the replacement request is independently idempotent');

set constraints all immediate;
select * from finish();
rollback;
