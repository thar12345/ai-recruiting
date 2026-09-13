-- PRO-210: a Strategy generation AI run records the cost of its reported
-- usage at the pinned model rate card, like scoring and the Strategy
-- expansion and feedback-review purposes. Synthetic data only; no provider
-- call.
begin;

select no_plan();

create function pg_temp.pro210_id(n integer)
returns uuid language sql immutable as $function$
  select ('a2100000-0000-4000-9000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid
$function$;

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260913180100'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the generation cost revision preserves the runtime compatibility floor'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.ai_runs'::regclass
      and trigger_row.tgname = 'ai_runs_strategy_generation_cost'
      and not trigger_row.tgisinternal
  )
  and not exists (
    select 1 from pg_catalog.unnest(array[
      'public','anon','authenticated','provena_web','provena_worker','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(caller.role_name,
      'private.price_strategy_generation_ai_run()', 'EXECUTE')
  ),
  'generation runs are priced by a trigger no caller can invoke directly'
);

-- A Role with approved and ready Brains and one claimed generation pinned to
-- the seeded gpt-5.6-terra Filters V3 prompt.
reset role;
insert into auth.users(id) values (pg_temp.pro210_id(1));
set local role provena_migrator;

insert into app.members(id, auth_user_id, email, display_name, status)
values (pg_temp.pro210_id(10), pg_temp.pro210_id(1), 'pro210@example.test',
  'PRO-210 synthetic CPL', 'active');
insert into app.companies(id, name, slug, status, time_zone, created_by_member_id)
values (pg_temp.pro210_id(20), 'PRO-210 Company', 'pro210-company', 'active', 'UTC',
  pg_temp.pro210_id(10));
insert into app.roles(id, company_id, title, status, weekly_approval_target,
  created_by_member_id)
values (pg_temp.pro210_id(30), pg_temp.pro210_id(20), 'Platform Engineer', 'draft', 3,
  pg_temp.pro210_id(10));
set constraints all immediate;
set constraints all deferred;
insert into app.role_brains(id, role_id) values (pg_temp.pro210_id(40), pg_temp.pro210_id(30));
insert into app.role_brain_versions(id, role_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id)
values (pg_temp.pro210_id(41), pg_temp.pro210_id(40), 1, 'human_edit', 1, repeat('a', 64),
  '{"must_have":"covered","nice_to_have":"not_covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"not_covered","seniority":"not_covered","selling_point":"not_covered"}',
  pg_temp.pro210_id(10));
insert into app.role_brain_items(id, role_brain_version_id, stable_key, section,
  display_text, ordinal, origin_kind, created_by_member_id, evidence_exemption_reason)
values (pg_temp.pro210_id(42), pg_temp.pro210_id(41), 'must_have:backend', 'must_have',
  'Production backend experience.', 0, 'human_authored', pg_temp.pro210_id(10),
  'Synthetic pgTAP fact.');
insert into app.role_brain_approvals(role_brain_version_id, approved_by_member_id, approved_at)
values (pg_temp.pro210_id(41), pg_temp.pro210_id(10), pg_catalog.transaction_timestamp());
update app.role_brains set current_version_id = pg_temp.pro210_id(41),
  latest_approved_version_id = pg_temp.pro210_id(41), lock_version = 1
where id = pg_temp.pro210_id(40);
insert into app.company_brains(id, company_id) values (pg_temp.pro210_id(43), pg_temp.pro210_id(20));
insert into app.company_brain_versions(id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id)
select pg_temp.pro210_id(44), pg_temp.pro210_id(43), 1, 'human_edit', 2, repeat('b', 64),
  pg_catalog.jsonb_object_agg(section, pg_catalog.jsonb_build_object('coverage', 'unknown',
    'provenance', 'cpl_edited', 'researched_at', null, 'human_edit_reason', 'No verified fact.')),
  pg_temp.pro210_id(10)
from pg_catalog.unnest(array['what_they_do','stage_and_funding','competitor',
  'talent_source','selling_point']) section;
update app.company_brains set current_version_id = pg_temp.pro210_id(44)
where id = pg_temp.pro210_id(43);

update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
where capability = 'strategy_generation' and activated_at is not null and retired_at is null;
update app.ai_prompt_versions set activated_at = pg_catalog.transaction_timestamp()
where capability = 'strategy_generation' and version_number = 9;

create temporary table pro210_request on commit drop as
select request.outcome, request.job_id, request.outbox_event_id, request.correlation_id
from private.request_strategy_generation(pg_temp.pro210_id(10), pg_temp.pro210_id(1),
  pg_temp.pro210_id(30), pg_temp.pro210_id(41), pg_temp.pro210_id(44), null, 0,
  pg_temp.pro210_id(51), pg_temp.pro210_id(51)) request;
select is((select outcome from pro210_request), 'created',
  'a synthetic request creates generation intent');
select job_id as pro210_job, outbox_event_id as pro210_outbox,
  correlation_id as pro210_correlation
from pro210_request \gset

select pg_catalog.count(*) from private.claim_outbox_events(1, 300, 'pgtap-pro210',
  pg_temp.pro210_id(52), array['provena/strategy.generate.requested.v1']);
select private.mark_outbox_published(:'pro210_outbox'::uuid, pg_temp.pro210_id(52),
  :'pro210_outbox'::uuid, pg_catalog.transaction_timestamp());
select pg_catalog.count(*) from private.register_strategy_workflow_run(:'pro210_job'::uuid,
  :'pro210_outbox'::uuid, 'pgtap-pro210', :'pro210_correlation'::uuid);
select outcome as pro210_claimed, ai_run_id as pro210_run
from private.claim_strategy_generation(:'pro210_job'::uuid, :'pro210_outbox'::uuid,
  'pgtap-pro210', :'pro210_correlation'::uuid, pg_temp.pro210_id(90), 120) \gset
select is(:'pro210_claimed'::text, 'claimed', 'the generation job is claimed');

select results_eq(
  format($$select model, cost_minor, cost_calculation_status
    from app.ai_runs where id = %L::uuid$$, :'pro210_run'),
  $$values ('gpt-5.6-terra'::text, 0::bigint, 'unknown'::text)$$,
  'a claimed generation run has no usage and an unknown cost of 0'
);

update app.ai_runs
set usage_measurement_status = 'reported', input_token_count = 17668,
  output_token_count = 7084, total_token_count = 24752
where id = :'pro210_run'::uuid;
select results_eq(
  format($$select cost_minor, currency, cost_calculation_status
    from app.ai_runs where id = %L::uuid$$, :'pro210_run'),
  $$values (13::bigint, 'USD'::text, 'calculated'::text)$$,
  'reported usage is priced at 2 and 12 micro-USD per token, rounded up to cents'
);

update app.ai_runs
set usage_measurement_status = 'unknown', input_token_count = null,
  output_token_count = null, total_token_count = null
where id = :'pro210_run'::uuid;
select results_eq(
  format($$select cost_minor, cost_calculation_status
    from app.ai_runs where id = %L::uuid$$, :'pro210_run'),
  $$values (0::bigint, 'unknown'::text)$$,
  'unknown usage keeps an unknown cost of 0'
);

select ok(
  not exists (
    select 1 from app.ai_runs
    where capability <> 'strategy_generation'
      and cost_calculation_status = 'calculated'
      and id = :'pro210_run'::uuid
  ),
  'only Strategy generation runs are priced by this trigger'
);

select * from finish();
rollback;
