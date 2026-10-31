-- PRO-485: an exa_search run's scan reaches pool_exhausted and can be
-- continued. Proves that a page's variant follows the previous page's variant
-- (and a continuation's own starting variant), that a previous page reporting
-- provider_exhausted stops the run before any cap does, that a stop carries
-- the pinned spec for an Exa run only, that Find more continues the thread's
-- newest completed Exa run from its next variant with a bounded variant cap
-- (and answers plan_exhausted or continuation_unavailable otherwise), and that
-- the helper that writes the judging turn records a transition once and is
-- callable by no role.
begin;

select plan(23);

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261031000400'
      and revision.minimum_runtime_revision = '20261031000300'
      and revision.release_sha is null
  ),
  'the Exa scan revision keeps the previous runtime floor: every deployed door survives'
);

select has_function(
  'private', 'write_sourcing_system_turn', array['uuid', 'jsonb'],
  'the helper that writes a run lifecycle turn from a door exists'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.claim_sourcing_run_page_v2(uuid,integer)', 'EXECUTE')::text
      || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.write_sourcing_system_turn(uuid,jsonb)', 'EXECUTE')::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated'), (6, 'public')
    ) as role_row(ordinal, role_name)
  ),
  'provena_web:false:false,provena_worker:true:false,provena_backup:false:false,anon:false:false,authenticated:false:false,public:false:false',
  'only the worker claims a page, and no role calls the system-turn helper'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000024801');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values ('00000000-0000-4000-8000-000000024811',
  '00000000-0000-4000-8000-000000024801', 'exa-scan@example.test', 'Exa Scan CPL');

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values ('00000000-0000-4000-8000-000000024821', 'Exa Scan Co',
  'exa-scan-co', 'America/New_York', '00000000-0000-4000-8000-000000024811');

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values ('00000000-0000-4000-8000-000000024831', '00000000-0000-4000-8000-000000024821',
  'Exa Scan Role', 'active'::app.role_status, 'America/New_York',
  '00000000-0000-4000-8000-000000024811');

insert into app.role_brains (id, role_id)
values ('00000000-0000-4000-8000-000000024841', '00000000-0000-4000-8000-000000024831');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values ('00000000-0000-4000-8000-000000024842', '00000000-0000-4000-8000-000000024841',
  1, 'human_edit'::app.brain_version_source, 1, 'exa-scan-brain', '{}'::jsonb,
  '00000000-0000-4000-8000-000000024811');

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000024842',
  latest_approved_version_id = '00000000-0000-4000-8000-000000024842'
where id = '00000000-0000-4000-8000-000000024841';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values ('00000000-0000-4000-8000-000000024851', '00000000-0000-4000-8000-000000024831',
  '00000000-0000-4000-8000-000000024861', '00000000-0000-4000-8000-000000024861');

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason,
  created_by_member_id, prompt_text, query_plan_json
) values ('00000000-0000-4000-8000-000000024861', '00000000-0000-4000-8000-000000024851',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000024842',
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme', 'No preferences yet', 'Synthetic Exa scan fixture.',
  '00000000-0000-4000-8000-000000024811', 'Senior engineers who worked at Acme.',
  '{"schemaVersion":1,"variants":[{"query":"senior engineer formerly at Acme","numResults":10},{"query":"staff engineer Acme alumni","numResults":10},{"query":"principal engineer Acme","numResults":10}]}'::jsonb);

-- ---------------------------------------------------------------------------
-- Run 1: a plan that ends in pool_exhausted
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024831', '00000000-0000-4000-8000-000000024861',
  0, 100, null, 'exa-scan-run-1', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024851',
  'exa_search', null, null
) \gset run1_

select is(:'run1_outcome'::text, 'created', 'an exa_search run is requested');

select outcome, claim_token, page_id, variant_index
from private.claim_sourcing_run_page_v2(:'run1_job_id'::uuid, 1)
\gset run1_page1_

select is(
  :'run1_page1_outcome'::text || ':' || :'run1_page1_variant_index'::text || ':'
    || (select page_row.cursor_in from app.sourcing_run_pages as page_row
        where page_row.id = :'run1_page1_page_id'::uuid),
  'page:0:0',
  'the first page is variant 0, and its cursor_in records the variant index'
);

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'run1_job_id'::uuid, :'run1_page1_claim_token'::uuid, :'run1_page1_page_id'::uuid
) \gset run1_dispatch1_

select outcome
from private.settle_sourcing_run_page(
  :'run1_job_id'::uuid, :'run1_page1_claim_token'::uuid, :'run1_page1_page_id'::uuid,
  'persisted', 10, null, '1', 'more_available', null, null, '[]'::jsonb, 7000, 0
) \gset run1_settle1_

-- A claimed page that is claimed again keeps its own variant.
select outcome, page_id, variant_index
from private.claim_sourcing_run_page_v2(:'run1_job_id'::uuid, 2)
\gset run1_page2_

select is(
  :'run1_page2_outcome'::text || ':' || :'run1_page2_variant_index'::text,
  'page:1',
  'the second page is the variant after the previous page''s'
);

select variant_index
from private.claim_sourcing_run_page_v2(:'run1_job_id'::uuid, 2)
\gset run1_page2_again_

select is(
  :'run1_page2_again_variant_index'::text, '1',
  'a claimed page that is claimed again returns its own variant index'
);

select outcome, claim_token
from private.claim_sourcing_run_page_v2(:'run1_job_id'::uuid, 2)
\gset run1_page2_token_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'run1_job_id'::uuid, :'run1_page2_token_claim_token'::uuid, :'run1_page2_page_id'::uuid
) \gset run1_dispatch2_

-- The second variant found nobody new, so the pool is exhausted with a variant
-- still in the plan.
select outcome
from private.settle_sourcing_run_page(
  :'run1_job_id'::uuid, :'run1_page2_token_claim_token'::uuid, :'run1_page2_page_id'::uuid,
  'persisted', 10, null, null, 'provider_exhausted', null, null, '[]'::jsonb, 7000, 0
) \gset run1_settle2_

select outcome, stop_reason, claim_token, (spec_json is not null) as has_spec
from private.claim_sourcing_run_page_v2(:'run1_job_id'::uuid, 3)
\gset run1_stop_

select is(
  :'run1_stop_outcome'::text || ':' || :'run1_stop_stop_reason'::text,
  'stop:pool_exhausted',
  'a previous page that reported provider_exhausted stops the run before the variant cap and the dollar cap'
);

select ok(
  :'run1_stop_has_spec'::boolean,
  'a stop on an Exa run carries the pinned spec'
);

select outcome
from private.complete_sourcing_run(
  :'run1_job_id'::uuid, :'run1_stop_claim_token'::uuid, 0, 0, null, 'pool_exhausted'
) \gset run1_complete_

select is(
  :'run1_complete_outcome'::text || ':' || (select run_row.status::text || ':' || run_row.stop_reason
      from app.sourcing_runs as run_row where run_row.id = :'run1_run_id'::uuid),
  'completed:completed:pool_exhausted',
  'the run completes with the stop reason the claim named'
);

-- ---------------------------------------------------------------------------
-- Find more
-- ---------------------------------------------------------------------------

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024831', '00000000-0000-4000-8000-000000024861',
  0, 100, null, 'exa-scan-more-1', pg_catalog.gen_random_uuid(), 50, null,
  :'run1_run_id'::uuid, current_date, '00000000-0000-4000-8000-000000024851',
  'exa_search', null, null
) \gset exhausted_

select is(
  :'exhausted_outcome'::text, 'plan_exhausted',
  'Find more on a run that exhausted its pool has no variant left to issue'
);

-- Run 2: stops on the dollar cap with variants left.
select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024831', '00000000-0000-4000-8000-000000024861',
  0, 100, null, 'exa-scan-run-2', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024851',
  'exa_search', 100000, null
) \gset run2_

select is(:'run2_outcome'::text, 'created', 'a second exa_search run is requested once the first completed');

select claim_token, page_id
from private.claim_sourcing_run_page_v2(:'run2_job_id'::uuid, 1)
\gset run2_page1_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'run2_job_id'::uuid, :'run2_page1_claim_token'::uuid, :'run2_page1_page_id'::uuid
) \gset run2_dispatch1_

select outcome
from private.settle_sourcing_run_page(
  :'run2_job_id'::uuid, :'run2_page1_claim_token'::uuid, :'run2_page1_page_id'::uuid,
  'persisted', 10, null, '1', 'more_available', null, null, '[]'::jsonb, 95000, 0
) \gset run2_settle1_

select outcome, stop_reason, claim_token
from private.claim_sourcing_run_page_v2(:'run2_job_id'::uuid, 2)
\gset run2_stop_

select is(
  :'run2_stop_outcome'::text || ':' || :'run2_stop_stop_reason'::text,
  'stop:credit_cap',
  'spend of 95,000 plus another 10-result variant passes the 100,000 cap'
);

select outcome
from private.complete_sourcing_run(
  :'run2_job_id'::uuid, :'run2_stop_claim_token'::uuid, 0, 0, null, 'credit_cap'
) \gset run2_complete_

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024831', '00000000-0000-4000-8000-000000024861',
  0, 100, null, 'exa-scan-more-stale', pg_catalog.gen_random_uuid(), 50, null,
  :'run1_run_id'::uuid, current_date, '00000000-0000-4000-8000-000000024851',
  'exa_search', null, null
) \gset stale_parent_

select is(
  :'stale_parent_outcome'::text, 'continuation_unavailable',
  'Find more names the thread''s newest run, not an older one'
);

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024831', '00000000-0000-4000-8000-000000024861',
  0, 100, null, 'exa-scan-more-2', pg_catalog.gen_random_uuid(), 50, null,
  :'run2_run_id'::uuid, current_date, '00000000-0000-4000-8000-000000024851',
  'exa_search', null, null
) \gset child_

select is(:'child_outcome'::text, 'created',
  'Find more continues a completed Exa run that stopped with variants left');

select is(
  (
    select run_row.lineage_kind || ':' || run_row.lineage_root_run_id::text || ':'
      || (run_row.provider_cursor_json ->> 'variantIndex') || ':'
      || run_row.query_variant_cap::text || ':' || run_row.cost_micro_usd::text
      || ':' || run_row.cost_cap_micro_usd::text
    from app.sourcing_runs as run_row where run_row.id = :'child_run_id'::uuid
  ),
  'continuation:' || :'run2_run_id' || ':1:2:0:2500000',
  'the child starts at the parent''s next variant, may issue only the variants left, and has its own cap and spend'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_runs as run_row
    where run_row.id = :'child_run_id'::uuid
      and run_row.parent_run_id = :'run2_run_id'::uuid
      and run_row.carried_result_count = 0
  ),
  1,
  'the child names its parent and carries its result count'
);

select variant_index
from private.claim_sourcing_run_page_v2(:'child_job_id'::uuid, 1)
\gset child_page1_

select is(
  :'child_page1_variant_index'::text, '1',
  'the continuation''s first page issues the variant after the ones its parent issued'
);

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024831', '00000000-0000-4000-8000-000000024861',
  0, 100, null, 'exa-scan-more-3', pg_catalog.gen_random_uuid(), 50, null,
  :'child_run_id'::uuid, current_date, '00000000-0000-4000-8000-000000024851',
  'exa_search', null, null
) \gset unfinished_

select is(
  :'unfinished_outcome'::text, 'continuation_unavailable',
  'a parent that has not completed cannot be continued'
);

-- ---------------------------------------------------------------------------
-- The system-turn helper
-- ---------------------------------------------------------------------------

select private.write_sourcing_system_turn(
  :'run2_run_id'::uuid,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'kind', 'run_status', 'runId', :'run2_run_id'::uuid,
    'steps', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'code', 'judging', 'detailCount', 4))))
) as judging_turn_id
\gset

select ok(:'judging_turn_id' is not null, 'the helper records a judging turn in the run''s thread');

select is(
  private.write_sourcing_system_turn(
    :'run2_run_id'::uuid,
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', 'run_status', 'runId', :'run2_run_id'::uuid,
      'steps', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'code', 'judging', 'detailCount', 4))))
  ),
  :'judging_turn_id'::uuid,
  'a repeated transition of the same run records once'
);

select throws_ok(
  pg_catalog.format(
    $sql$select private.write_sourcing_system_turn(%L::uuid,
      '[{"kind":"text","text":"not a run status"}]'::jsonb)$sql$,
    :'run2_run_id'),
  '22023', null,
  'the helper writes run_status components only'
);

select ok(
  pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.begin_sourcing_run_evaluation_unchecked(uuid)'::pg_catalog.regprocedure),
    'write_sourcing_system_turn') > 0,
  'beginning the evaluation of an Exa run writes the judging turn'
);

select * from finish();
rollback;
