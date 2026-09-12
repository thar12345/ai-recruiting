begin;
select plan(30);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260912110000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'latest-prompt regeneration records an additive schema revision'
);

select ok(
  not pg_catalog.has_function_privilege('provena_web',
    'private.strategy_version_regeneration_reason(uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.strategy_version_regeneration_reason(uuid,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.strategy_regeneration_reason(uuid,uuid,integer,text)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.strategy_version_generation_prompt_id(uuid)', 'EXECUTE'),
  'the shared regeneration rule is reachable only through the protected command and read'
);

insert into auth.users(id) values ('00000000-0000-4000-9000-000000008501');
set local role provena_migrator;

select results_eq(
  $$select coalesce(private.strategy_regeneration_reason(
      rule_case.generation_prompt, rule_case.active_prompt,
      rule_case.filters_schema, rule_case.contract
    ), 'none')
    from (values
      (1, 'a4000000-0000-4000-8000-00000000000f'::uuid,
        'a4000000-0000-4000-8000-00000000000f'::uuid, 3,
        'crust-person-search-2025-11-01.strategy-filters-v3'),
      (2, 'a4000000-0000-4000-8000-00000000000f'::uuid,
        'a4000000-0000-4000-8000-00000000000f'::uuid, 2,
        'crust-person-search-2025-11-01.strategy-filters-v2'),
      (3, 'a4000000-0000-4000-8000-00000000000d'::uuid,
        'a4000000-0000-4000-8000-00000000000d'::uuid, 2,
        'crust-person-search-2025-11-01.strategy-filters-v2'),
      (4, 'a4000000-0000-4000-8000-00000000000d'::uuid,
        'a4000000-0000-4000-8000-00000000000f'::uuid, 2,
        'crust-person-search-2025-11-01.strategy-filters-v2'),
      (5, null::uuid, 'a4000000-0000-4000-8000-00000000000f'::uuid, 3,
        'crust-person-search-2025-11-01.strategy-filters-v3'),
      (6, 'a4000000-0000-4000-8000-00000000000f'::uuid, null::uuid, 2,
        'crust-person-search-2025-11-01.strategy-filters-v2')
    ) as rule_case(ordinal, generation_prompt, active_prompt, filters_schema, contract)
    order by rule_case.ordinal$$,
  $$values ('none'::text), ('contract_superseded'), ('none'),
    ('prompt_superseded'), ('prompt_superseded'), ('none')$$,
  'the rule refuses same-prompt V3 and V2-targeting lineages and names newer prompts and older contracts'
);

insert into app.members(id,auth_user_id,email,display_name,status) values (
  '00000000-0000-4000-9000-000000008511',
  '00000000-0000-4000-9000-000000008501',
  'regenerate-latest-prompt@example.com','Regenerate Latest Prompt','active'
);
insert into app.companies(id,name,slug,status,time_zone,created_by_member_id)
values ('00000000-0000-4000-9000-000000008521','Regeneration Company',
  'regeneration-company','active','UTC',
  '00000000-0000-4000-9000-000000008511');
insert into app.roles(id,company_id,title,status,weekly_approval_target,created_by_member_id)
values ('00000000-0000-4000-9000-000000008531',
  '00000000-0000-4000-9000-000000008521','Platform Engineer','draft',3,
  '00000000-0000-4000-9000-000000008511');
set constraints all immediate;
set constraints all deferred;

insert into app.role_brains(id,role_id) values (
  '00000000-0000-4000-9000-000000008541','00000000-0000-4000-9000-000000008531'
);
insert into app.role_brain_versions(id,role_brain_id,version_number,source,
  schema_version,content_checksum,section_coverage_json,created_by_member_id)
values ('00000000-0000-4000-9000-000000008551',
  '00000000-0000-4000-9000-000000008541',1,'human_edit',1,repeat('a',64),
  '{"must_have":"covered","nice_to_have":"not_covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"covered","seniority":"not_covered","selling_point":"not_covered"}',
  '00000000-0000-4000-9000-000000008511');
insert into app.role_brain_items(id,role_brain_version_id,stable_key,section,
  display_text,structured_value_json,ordinal,origin_kind,created_by_member_id,
  evidence_exemption_reason)
values
  ('00000000-0000-4000-9000-000000008561','00000000-0000-4000-9000-000000008551',
    'must_have:typescript','must_have','TypeScript is required.',null,0,
    'human_authored','00000000-0000-4000-9000-000000008511','Synthetic pgTAP fact.'),
  ('00000000-0000-4000-9000-000000008562','00000000-0000-4000-9000-000000008551',
    'location_rule:toronto','location_rule','Toronto centre.',
    '{"latitude":43.6532,"longitude":-79.3832}',0,'human_authored',
    '00000000-0000-4000-9000-000000008511','Synthetic pgTAP coordinate.');
insert into app.role_brain_approvals(role_brain_version_id,approved_by_member_id,approved_at)
values ('00000000-0000-4000-9000-000000008551',
  '00000000-0000-4000-9000-000000008511',transaction_timestamp());
update app.role_brains set current_version_id='00000000-0000-4000-9000-000000008551',
  latest_approved_version_id='00000000-0000-4000-9000-000000008551',lock_version=1
where id='00000000-0000-4000-9000-000000008541';

insert into app.company_brains(id,company_id) values (
  '00000000-0000-4000-9000-000000008542','00000000-0000-4000-9000-000000008521');
insert into app.company_brain_versions(id,company_brain_id,version_number,
  source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
values ('00000000-0000-4000-9000-000000008552',
  '00000000-0000-4000-9000-000000008542',1,'human_edit',2,repeat('b',64),
  '{
    "what_they_do":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "stage_and_funding":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "competitor":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."},
    "talent_source":{"coverage":"supported","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"CPL supplied Toronto evidence."},
    "selling_point":{"coverage":"unknown","provenance":"cpl_edited","researched_at":null,"human_edit_reason":"No verified fact."}
  }',
  '00000000-0000-4000-9000-000000008511');
insert into app.company_brain_items(id,company_brain_version_id,section,
  display_text,structured_value_json,ordinal,stable_key,origin_kind,
  created_by_member_id)
values ('00000000-0000-4000-9000-000000008563',
  '00000000-0000-4000-9000-000000008552','talent_source','Toronto centre.',
  '{"latitude":43.6532,"longitude":-79.3832}',0,'talent_source:toronto',
  'human_authored','00000000-0000-4000-9000-000000008511');
update app.company_brains set current_version_id='00000000-0000-4000-9000-000000008552'
where id='00000000-0000-4000-9000-000000008542';

-- This transaction's prompt lifecycle changes and synthetic data roll back.
update app.ai_prompt_versions set retired_at=transaction_timestamp()
where capability='strategy_generation' and activated_at is not null and retired_at is null;
insert into app.ai_prompt_versions(id,capability,version_number,provider,
  model_default,prompt_template,output_schema_json,schema_hash,activated_at)
select id,'strategy_generation',version,'testkit','strategy-generator-fake',
  'Synthetic local-only Strategy prompt.',
  '{"additionalProperties":false,"properties":{"schemaVersion":{"const":1}},"required":["schemaVersion"],"type":"object"}',
  'becd8db71aa9cecebeb388ec285cd8f8e3ff3758a9bfc5d027d29e8720d3dc9d',
  case when version=900008501 then transaction_timestamp() else null end
from (values
  ('00000000-0000-4000-9000-000000008571'::uuid,900008501),
  ('00000000-0000-4000-9000-000000008572'::uuid,900008502)
) prompt(id,version);

create function pg_temp.request_generation(
  p_version uuid,
  p_key uuid,
  p_auth uuid default '00000000-0000-4000-9000-000000008501',
  p_role_brain uuid default '00000000-0000-4000-9000-000000008551',
  p_company_brain uuid default '00000000-0000-4000-9000-000000008552'
)
returns table(outcome text,job_id uuid,outbox_event_id uuid,correlation_id uuid)
language sql as $function$
  select request.outcome,request.job_id,request.outbox_event_id,request.correlation_id
  from private.request_strategy_generation(
    '00000000-0000-4000-9000-000000008511',p_auth,
    '00000000-0000-4000-9000-000000008531',p_role_brain,p_company_brain,
    p_version,
    (select lock_version from app.strategies
      where role_id='00000000-0000-4000-9000-000000008531'),
    p_key,p_key
  ) request;
$function$;

create function pg_temp.workspace_projection()
returns table(state text,eligible boolean,reason text)
language sql as $function$
  select workspace.workspace_json ->> 'state',
    (workspace.workspace_json ->> 'generationEligible')::boolean,
    coalesce(workspace.workspace_json ->> 'regenerationReason','none')
  from private.load_role_strategy_workspace(
    '00000000-0000-4000-9000-000000008511',
    '00000000-0000-4000-9000-000000008501',
    '00000000-0000-4000-9000-000000008531'
  ) workspace;
$function$;

-- Publishes, claims and completes one exact job with the synthetic V1 result
-- the testkit prompt's reviewed contract accepts.
create function pg_temp.settle_generation(p_job uuid, p_claim_token uuid)
returns uuid
language plpgsql as $function$
declare
  job_record app.job_runs%rowtype;
  claim record;
  completed record;
  generated jsonb := pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'content', pg_catalog.jsonb_build_object(
      'filters', '{"schemaVersion":1,"root":{"id":"root","kind":"all","children":[{"id":"toronto_radius","kind":"radius","field":"person_location","relation":"within","center":{"kind":"coordinates","latitude":43.6532,"longitude":-79.3832},"radiusKm":50}]},"hardConstraints":[]}'::jsonb,
      'criteria', '{"schemaVersion":1,"items":[{"id":"typescript_depth","label":"TypeScript depth","description":"Prioritize strong TypeScript experience.","effect":"positive","magnitude":1,"weightLabel":"low","ordinal":0,"hardConstraintFilterIds":[]}]}'::jsonb
    ),
    'grounding', pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'entries', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'block', 'filters', 'itemKey', 'toronto_radius',
          'sources', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'sourceKind', 'company_brain_item',
            'sourceKey', 'company_source_001',
            'contentChecksum', private.strategy_sha256('Toronto centre.')
          ))
        ),
        pg_catalog.jsonb_build_object(
          'block', 'criteria', 'itemKey', 'typescript_depth',
          'sources', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'sourceKind', 'role_brain_item',
            'sourceKey', 'role_source_001',
            'contentChecksum', private.strategy_sha256('TypeScript is required.')
          ))
        )
      )
    )
  );
begin
  select job_row.* into job_record from app.job_runs as job_row where job_row.id = p_job;
  perform private.claim_outbox_events(1, 300, 'pgtap-regenerate-latest',
    p_claim_token, array['provena/strategy.generate.requested.v1']);
  perform private.mark_outbox_published(job_record.workflow_outbox_event_id,
    p_claim_token, job_record.workflow_outbox_event_id, transaction_timestamp());
  perform private.register_strategy_workflow_run(p_job,
    job_record.workflow_outbox_event_id, 'pgtap-regenerate-' || p_job::text,
    job_record.correlation_id);
  select * into claim from private.claim_strategy_generation(p_job,
    job_record.workflow_outbox_event_id, 'pgtap-regenerate-' || p_job::text,
    job_record.correlation_id, p_claim_token, 120);
  if claim.outcome <> 'claimed' then
    raise exception 'Synthetic generation was not claimed: %', claim.outcome;
  end if;
  select * into completed from private.complete_strategy_generation(p_job,
    claim.ai_run_id, p_claim_token, generated,
    private.strategy_content_checksum(
      generated -> 'content' -> 'filters', generated -> 'content' -> 'criteria'
    ),
    private.strategy_grounding_checksum(generated -> 'grounding'),
    13, 25, 'reported', 'pgtap-regenerate-latest');
  if completed.outcome <> 'created' then
    raise exception 'Synthetic generation was not completed: %', completed.outcome;
  end if;
  return completed.version_id;
end
$function$;

create temporary table initial_request on commit drop as
select * from pg_temp.request_generation(null,'00000000-0000-4000-9000-000000008581');
select is((select outcome from initial_request),'created',
  'the active prompt creates the initial Strategy intent');

create temporary table initial_version on commit drop as
select pg_temp.settle_generation((select job_id from initial_request),
  '00000000-0000-4000-9000-000000008582') as version_id;
set constraints all immediate;
set constraints all deferred;

select is(
  private.strategy_version_generation_prompt_id((select version_id from initial_version)),
  '00000000-0000-4000-9000-000000008571'::uuid,
  'a generated version resolves the prompt that generated it');
select results_eq($$select * from pg_temp.workspace_projection()$$,
  $$values ('generated_unreviewed'::text,false,'none'::text)$$,
  'a Strategy generated by the active prompt offers no regeneration');
select is((select outcome from pg_temp.request_generation(
    (select version_id from initial_version),'00000000-0000-4000-9000-000000008583')),
  'strategy_current','the active prompt cannot regenerate its own current Strategy');

create temporary table edited_version on commit drop as
select edited.* from private.edit_strategy(
  '00000000-0000-4000-9000-000000008511','00000000-0000-4000-9000-000000008501',
  '00000000-0000-4000-9000-000000008531',
  (select version_id from initial_version),
  (select content_checksum from app.strategy_versions
    where id=(select version_id from initial_version)),
  (select lock_version from app.strategies
    where role_id='00000000-0000-4000-9000-000000008531'),
  'criteria',null,
  '{"schemaVersion":1,"items":[{"id":"typescript_depth","label":"TypeScript platform depth","description":"Prioritize strong TypeScript platform experience.","effect":"positive","magnitude":1,"weightLabel":"low","ordinal":0,"hardConstraintFilterIds":[]}]}'::jsonb,
  'Clarify the platform signal.',
  '00000000-0000-4000-9000-000000008584','00000000-0000-4000-9000-000000008584'
) edited;
set constraints all immediate;
set constraints all deferred;

select results_eq(
  $$select edited.outcome, version_row.creation_channel,
      version_row.parent_version_id = (select version_id from initial_version)
    from edited_version edited
    join app.strategy_versions version_row on version_row.id = edited.strategy_version_id$$,
  $$values ('created'::text,'direct_edit'::text,true)$$,
  'a direct edit appends a human-edited version on the generated lineage');
select is(
  private.strategy_version_generation_prompt_id(
    (select strategy_version_id from edited_version)),
  '00000000-0000-4000-9000-000000008571'::uuid,
  'a human-edited version inherits the prompt of its nearest generated ancestor');
select results_eq($$select * from pg_temp.workspace_projection()$$,
  $$values ('changed_unreviewed'::text,false,'none'::text)$$,
  'a human edit under the same active prompt stays current');
select is((select outcome from pg_temp.request_generation(
    (select strategy_version_id from edited_version),
    '00000000-0000-4000-9000-000000008585')),
  'strategy_current','the same prompt still refuses to regenerate over a human edit');
select is((select approved.outcome from private.approve_strategy(
    '00000000-0000-4000-9000-000000008511','00000000-0000-4000-9000-000000008501',
    '00000000-0000-4000-9000-000000008531',
    (select strategy_version_id from edited_version),
    (select content_checksum from edited_version),
    (select lock_version from app.strategies
      where role_id='00000000-0000-4000-9000-000000008531'),
    '00000000-0000-4000-9000-000000008586','00000000-0000-4000-9000-000000008586'
  ) approved),
  'created','the human-edited version is approved');
set constraints all immediate;
set constraints all deferred;

update app.ai_prompt_versions set retired_at=transaction_timestamp()
where id='00000000-0000-4000-9000-000000008571';
update app.ai_prompt_versions set activated_at=transaction_timestamp()
where id='00000000-0000-4000-9000-000000008572';

select results_eq($$select * from pg_temp.workspace_projection()$$,
  $$values ('approved'::text,true,'prompt_superseded'::text)$$,
  'a newer active prompt offers regeneration while the approved human edit stays current');

select is((select outcome from pg_temp.request_generation(
    (select strategy_version_id from edited_version),
    '00000000-0000-4000-9000-000000008591',
    p_auth => '00000000-0000-4000-9000-000000008599')),
  'actor_forbidden','regeneration keeps exact Member-pair authorization');
select is((select outcome from pg_temp.request_generation(
    (select version_id from initial_version),'00000000-0000-4000-9000-000000008592')),
  'stale','regeneration keeps the exact current Strategy fence');
select is((select outcome from pg_temp.request_generation(
    (select strategy_version_id from edited_version),
    '00000000-0000-4000-9000-000000008593',
    p_role_brain => '00000000-0000-4000-9000-000000008598')),
  'role_brain_not_approved','regeneration keeps the exact approved Role Brain requirement');
select is((select outcome from pg_temp.request_generation(
    (select strategy_version_id from edited_version),
    '00000000-0000-4000-9000-000000008594',
    p_company_brain => '00000000-0000-4000-9000-000000008597')),
  'company_brain_unavailable','regeneration keeps the exact current Company Brain requirement');

savepoint daily_policy;
update app.strategy_ai_submission_buckets
set submission_count=submission_count+1, updated_at=transaction_timestamp()
where member_id='00000000-0000-4000-9000-000000008511'
  and role_id='00000000-0000-4000-9000-000000008531'
  and capability='strategy_generation';
update app.strategy_ai_submission_buckets
set submission_count=submission_count+1, updated_at=transaction_timestamp()
where member_id='00000000-0000-4000-9000-000000008511'
  and role_id='00000000-0000-4000-9000-000000008531'
  and capability='strategy_generation';
update app.strategy_ai_submission_buckets
set submission_count=submission_count+1, updated_at=transaction_timestamp()
where member_id='00000000-0000-4000-9000-000000008511'
  and role_id='00000000-0000-4000-9000-000000008531'
  and capability='strategy_generation';
update app.strategy_ai_submission_buckets
set submission_count=submission_count+1, updated_at=transaction_timestamp()
where member_id='00000000-0000-4000-9000-000000008511'
  and role_id='00000000-0000-4000-9000-000000008531'
  and capability='strategy_generation';
select outcome as daily_policy_outcome from pg_temp.request_generation(
  (select strategy_version_id from edited_version),
  '00000000-0000-4000-9000-000000008595')
\gset
rollback to savepoint daily_policy;
select is(:'daily_policy_outcome'::text,'rate_limited',
  'the daily submission policy still bounds regeneration');

savepoint inactive_prompt;
update app.ai_prompt_versions set retired_at=transaction_timestamp()
where id='00000000-0000-4000-9000-000000008572';
select (select outcome from pg_temp.request_generation(
    (select strategy_version_id from edited_version),
    '00000000-0000-4000-9000-000000008596'))
  || ':' || projection.eligible::text || ':' || projection.reason
  as inactive_prompt_result
from pg_temp.workspace_projection() projection
\gset
rollback to savepoint inactive_prompt;
select is(:'inactive_prompt_result'::text,'prompt_unavailable:false:none',
  'without an active prompt nothing is regenerable and the request fails closed');

savepoint stale_brain;
insert into app.company_brain_versions(id,company_brain_id,version_number,
  parent_version_id,source,schema_version,content_checksum,section_coverage_json,
  created_by_member_id)
select '00000000-0000-4000-9000-000000008553',
  '00000000-0000-4000-9000-000000008542',2,
  '00000000-0000-4000-9000-000000008552','human_edit',2,repeat('c',64),
  jsonb_object_agg(section,jsonb_build_object('coverage','unknown',
    'provenance','cpl_edited','researched_at',null,'human_edit_reason','No verified fact.')),
  '00000000-0000-4000-9000-000000008511'
from unnest(array['what_they_do','stage_and_funding','competitor','talent_source','selling_point']) section;
update app.company_brains set current_version_id='00000000-0000-4000-9000-000000008553'
where id='00000000-0000-4000-9000-000000008542';
select projection.state || ':' || projection.eligible::text || ':' || projection.reason
  as stale_brain_result
from pg_temp.workspace_projection() projection
\gset
rollback to savepoint stale_brain;
select is(:'stale_brain_result'::text,'stale:true:none',
  'a changed Brain keeps ordinary stale regeneration without a prompt reason');

create temporary table regeneration_request on commit drop as
select * from pg_temp.request_generation(
  (select strategy_version_id from edited_version),
  '00000000-0000-4000-9000-000000008587');
select is((select outcome from regeneration_request),'created',
  'the newer prompt creates regeneration intent over the approved human edit');
select ok(
  exists (
    select 1
    from regeneration_request as requested
    join app.strategy_generation_jobs as detail_row
      on detail_row.job_run_id = requested.job_id
    join app.job_runs as job_row on job_row.id = requested.job_id
    join app.outbox_events as event_row
      on event_row.id = detail_row.initial_outbox_event_id
    where detail_row.base_strategy_version_id
        = (select strategy_version_id from edited_version)
      and detail_row.prompt_version_id = '00000000-0000-4000-9000-000000008572'
      and job_row.trigger_kind = 'strategy_regeneration'
      and event_row.payload_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'recordId', requested.job_id,
        'outboxEventId', requested.outbox_event_id,
        'companyId', '00000000-0000-4000-9000-000000008521'::uuid,
        'roleId', '00000000-0000-4000-9000-000000008531'::uuid,
        'candidacyId', null,
        'correlationId', requested.correlation_id,
        'causationId', null
      )
      and exists (
        select 1 from app.audit_events as audit_row
        where audit_row.action = 'strategy.generation_requested'
          and audit_row.resource_id = requested.job_id
          and audit_row.after_json ->> 'promptVersionId'
            = '00000000-0000-4000-9000-000000008572'
      )
  ),
  'regeneration pins the exact base and newer prompt with IDs-only outbox and audit evidence'
);
select is((select submission_count from app.strategy_ai_submission_buckets
    where member_id='00000000-0000-4000-9000-000000008511'
      and role_id='00000000-0000-4000-9000-000000008531'
      and capability='strategy_generation'),
  2,'regeneration consumes the same daily submission budget');
select results_eq(
  $$select outcome, job_id = (select job_id from regeneration_request)
    from pg_temp.request_generation(
      (select strategy_version_id from edited_version),
      '00000000-0000-4000-9000-000000008587')$$,
  $$values ('replayed'::text,true)$$,
  'the regeneration request key replays its original intent');
select is((select outcome from pg_temp.request_generation(
    (select strategy_version_id from edited_version),
    '00000000-0000-4000-9000-000000008588')),
  'already_active','a second regeneration cannot run concurrently');
select results_eq($$select * from pg_temp.workspace_projection()$$,
  $$values ('queued'::text,false,'prompt_superseded'::text)$$,
  'queued regeneration keeps its reason and offers no second request');

create temporary table regenerated_version on commit drop as
select pg_temp.settle_generation((select job_id from regeneration_request),
  '00000000-0000-4000-9000-000000008589') as version_id;
set constraints all immediate;
set constraints all deferred;

select results_eq(
  $$select version_row.creation_channel,
      version_row.parent_version_id = (select strategy_version_id from edited_version),
      private.strategy_version_generation_prompt_id(version_row.id)
        = '00000000-0000-4000-9000-000000008572'::uuid,
      strategy_row.current_version_id = version_row.id,
      strategy_row.latest_approved_version_id
        = (select strategy_version_id from edited_version)
    from regenerated_version regenerated
    join app.strategy_versions version_row on version_row.id = regenerated.version_id
    join app.strategies strategy_row on strategy_row.id = version_row.strategy_id$$,
  $$values ('brain_generation'::text,true,true,true,true)$$,
  'regeneration appends a new unapproved version under the newer prompt');
select results_eq($$select * from pg_temp.workspace_projection()$$,
  $$values ('generated_unreviewed'::text,false,'none'::text)$$,
  'the regenerated version relocks approval and is current for the active prompt');
select is((select outcome from pg_temp.request_generation(
    (select version_id from regenerated_version),
    '00000000-0000-4000-9000-00000000858a')),
  'strategy_current','the regenerated version is not offered again under the same prompt');
select results_eq(
  $$select version_number, creation_channel from app.strategy_versions
    where strategy_id = (select id from app.strategies
      where role_id='00000000-0000-4000-9000-000000008531')
    order by version_number$$,
  $$values (1,'brain_generation'::text),(2,'direct_edit'::text),(3,'brain_generation'::text)$$,
  'earlier generated and human-edited versions remain in history');

set constraints all immediate;
select * from finish();
rollback;
