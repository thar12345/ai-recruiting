-- PRO-485: an exa_search run's scan reaches pool_exhausted and can be
-- continued. Proves that a page's variant follows the previous page's variant
-- (and a continuation's own starting variant), that a previous page reporting
-- provider_exhausted stops the run before any cap does, that a stop carries
-- the pinned spec for an Exa run only, that Find more continues the thread's
-- newest completed Exa run from its next variant with a bounded variant cap
-- (and answers plan_exhausted or continuation_unavailable otherwise), and that
-- the helper that writes the judging turn records a transition once and is
-- callable by no role. A continuation prices its pages at the variant they
-- issued, and a page lost after dispatch (a re-claim, a lease that ran out, a
-- dead letter) is charged once.
begin;

select plan(33);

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

select ok(
  exists (select 1 from app.schema_revisions
    where revision = '20261117234325' and minimum_runtime_revision = '20261117030958'),
  'the pack target revision keeps the runtime floor'
);

select ok(
  not pg_catalog.has_function_privilege('provena_web', 'private.sourcing_exa_pack_counts(uuid)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('provena_worker', 'private.sourcing_exa_pack_counts(uuid)', 'EXECUTE')
    and not pg_catalog.has_function_privilege('authenticated', 'private.sourcing_exa_pack_counts(uuid)', 'EXECUTE'),
  'only the checked doors can use the internal pack counts'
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

create temp table exa_repeat_profiles as
select rank, pg_catalog.gen_random_uuid() as person_id,
  pg_catalog.gen_random_uuid() as snapshot_id
from pg_catalog.generate_series(1, 50) as rank;

insert into app.people (id, full_name)
select person_id, 'Synthetic Repeat ' || rank from exa_repeat_profiles;

insert into app.person_profile_snapshots (
  id, person_id, profile_schema_version, full_name, profile_json, content_checksum, observed_at
)
select snapshot_id, person_id, 2, 'Synthetic Repeat ' || rank,
  '{"schemaVersion":2}'::jsonb, pg_catalog.repeat('a', 64), pg_catalog.transaction_timestamp()
from exa_repeat_profiles;

insert into app.sourcing_run_results (
  sourcing_run_id, role_id, strategy_version_id, person_id, profile_snapshot_id,
  provider_rank, is_net_new, eligibility, exclusion_reason, review_disposition,
  band, match_rank, match_score, signal_scores_json
)
select :'run1_run_id'::uuid, '00000000-0000-4000-8000-000000024831',
  '00000000-0000-4000-8000-000000024861', person_id, snapshot_id, rank,
  false, 'duplicate', 'existing_candidacy', 'not_reviewable', 'match', rank, 90, '{}'::jsonb
from exa_repeat_profiles;

select outcome
from private.settle_sourcing_run_page(
  :'run1_job_id'::uuid, :'run1_page1_claim_token'::uuid, :'run1_page1_page_id'::uuid,
  'persisted', 50, null, '1', 'more_available', null, null, '[]'::jsonb, 7000, 0
) \gset run1_settle1_

select is(
  (select match_count from app.sourcing_runs where id = :'run1_run_id'::uuid),
  50,
  'the run has enough raw matches to reach the old target'
);

-- A claimed page that is claimed again keeps its own variant.
select outcome, page_id, variant_index
from private.claim_sourcing_run_page_v2(:'run1_job_id'::uuid, 2)
\gset run1_page2_

select is(
  :'run1_page2_outcome'::text || ':' || :'run1_page2_variant_index'::text,
  'page:1',
  'the second page uses variant 1 even though repeat candidates reached the raw target'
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
-- A plan whose variants differ in price, and pages lost after dispatch
-- ---------------------------------------------------------------------------

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
values ('00000000-0000-4000-8000-000000024931', '00000000-0000-4000-8000-000000024821',
  'Exa Scan Priced Role', 'active'::app.role_status, 'America/New_York',
  '00000000-0000-4000-8000-000000024811');

insert into app.role_brains (id, role_id)
values ('00000000-0000-4000-8000-000000024941', '00000000-0000-4000-8000-000000024931');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
) values ('00000000-0000-4000-8000-000000024942', '00000000-0000-4000-8000-000000024941',
  1, 'human_edit'::app.brain_version_source, 1, 'exa-scan-priced-brain', '{}'::jsonb,
  '00000000-0000-4000-8000-000000024811');

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000024942',
  latest_approved_version_id = '00000000-0000-4000-8000-000000024942'
where id = '00000000-0000-4000-8000-000000024941';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values ('00000000-0000-4000-8000-000000024951', '00000000-0000-4000-8000-000000024931',
  '00000000-0000-4000-8000-000000024961', '00000000-0000-4000-8000-000000024961');

-- Variant 0 costs 7,000, variant 1 (sixty results) 57,000, variant 2 7,000.
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason,
  created_by_member_id, prompt_text, query_plan_json
) values ('00000000-0000-4000-8000-000000024961', '00000000-0000-4000-8000-000000024951',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000024942',
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme', 'No preferences yet', 'Synthetic priced Exa scan fixture.',
  '00000000-0000-4000-8000-000000024811', 'Senior engineers who worked at Acme.',
  '{"schemaVersion":1,"variants":[{"query":"senior engineer formerly at Acme","numResults":10},{"query":"staff engineer Acme alumni","numResults":60},{"query":"principal engineer Acme","numResults":10}]}'::jsonb);

-- The parent issues only variant 0, then stops on its variant cap.
select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024931', '00000000-0000-4000-8000-000000024961',
  0, 100, null, 'exa-priced-parent', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024951',
  'exa_search', null, 1
) \gset priced_parent_

select claim_token, page_id
from private.claim_sourcing_run_page_v2(:'priced_parent_job_id'::uuid, 1)
\gset priced_parent_page_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'priced_parent_job_id'::uuid, :'priced_parent_page_claim_token'::uuid,
  :'priced_parent_page_page_id'::uuid
) \gset priced_parent_dispatch_

select outcome
from private.settle_sourcing_run_page(
  :'priced_parent_job_id'::uuid, :'priced_parent_page_claim_token'::uuid,
  :'priced_parent_page_page_id'::uuid,
  'persisted', 10, null, '1', 'more_available', null, null, '[]'::jsonb, 7000, 0
) \gset priced_parent_settle_

select claim_token
from private.claim_sourcing_run_page_v2(:'priced_parent_job_id'::uuid, 2)
\gset priced_parent_stop_

select outcome
from private.complete_sourcing_run(
  :'priced_parent_job_id'::uuid, :'priced_parent_stop_claim_token'::uuid, 0, 0, null, 'page_cap'
) \gset priced_parent_complete_

select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024931', '00000000-0000-4000-8000-000000024961',
  0, 100, null, 'exa-priced-child', pg_catalog.gen_random_uuid(), 50, null,
  :'priced_parent_run_id'::uuid, current_date, '00000000-0000-4000-8000-000000024951',
  'exa_search', null, null
) \gset priced_child_

-- The child's first page is its ordinal 1 but the plan's variant 1.
select claim_token, page_id, variant_index
from private.claim_sourcing_run_page_v2(:'priced_child_job_id'::uuid, 1)
\gset priced_child_page_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'priced_child_job_id'::uuid, :'priced_child_page_claim_token'::uuid,
  :'priced_child_page_page_id'::uuid
) \gset priced_child_dispatch_

select outcome
from private.settle_sourcing_run_page(
  :'priced_child_job_id'::uuid, :'priced_child_page_claim_token'::uuid,
  :'priced_child_page_page_id'::uuid,
  'ambiguous', null, null, null, null, null, 'provider_timeout', null, null, 0
) \gset priced_child_settle_

select is(
  :'priced_child_page_variant_index'::text || ':'
    || (select page_row.cost_micro_usd::text from app.sourcing_run_pages as page_row
        where page_row.id = :'priced_child_page_page_id'::uuid) || ':'
    || (select run_row.cost_micro_usd::text from app.sourcing_runs as run_row
        where run_row.id = :'priced_child_run_id'::uuid),
  '1:57000:57000',
  'an ambiguous page of a continuation is charged the price of the variant it issued, not of the variant its ordinal names'
);

-- Run P1: the worker is lost after dispatching, and the page is claimed again.
select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024931', '00000000-0000-4000-8000-000000024961',
  0, 100, null, 'exa-priced-lost-1', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024951',
  'exa_search', null, null
) \gset lost1_

select claim_token, page_id
from private.claim_sourcing_run_page_v2(:'lost1_job_id'::uuid, 1)
\gset lost1_page_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'lost1_job_id'::uuid, :'lost1_page_claim_token'::uuid, :'lost1_page_page_id'::uuid
) \gset lost1_dispatch_

select outcome
from private.claim_sourcing_run_page_v2(:'lost1_job_id'::uuid, 1)
\gset lost1_reclaim_

select is(
  :'lost1_reclaim_outcome'::text || ':'
    || (select page_row.status || ':' || page_row.cost_micro_usd::text
        from app.sourcing_run_pages as page_row
        where page_row.id = :'lost1_page_page_id'::uuid) || ':'
    || (select run_row.cost_micro_usd::text from app.sourcing_runs as run_row
        where run_row.id = :'lost1_run_id'::uuid),
  'ambiguous:ambiguous:7000:7000',
  'a page found dispatched at a re-claim is charged its variant''s price'
);

-- The lost worker reports its cost late: the run is failed and its claim
-- cleared, so nothing is charged a second time.
select outcome
from private.settle_sourcing_run_page(
  :'lost1_job_id'::uuid, :'lost1_page_claim_token'::uuid, :'lost1_page_page_id'::uuid,
  'persisted', 10, null, '1', 'more_available', null, null, '[]'::jsonb, 7000, 0
) \gset lost1_late_

select is(
  :'lost1_late_outcome'::text || ':'
    || (select run_row.cost_micro_usd::text from app.sourcing_runs as run_row
        where run_row.id = :'lost1_run_id'::uuid),
  'stale:7000',
  'a late settlement after the re-claim charges nothing more'
);

-- Run P2: the lease runs out before the worker can settle.
select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024931', '00000000-0000-4000-8000-000000024961',
  0, 100, null, 'exa-priced-lost-2', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024951',
  'exa_search', null, null
) \gset lost2_

select claim_token, page_id
from private.claim_sourcing_run_page_v2(:'lost2_job_id'::uuid, 1)
\gset lost2_page_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'lost2_job_id'::uuid, :'lost2_page_claim_token'::uuid, :'lost2_page_page_id'::uuid
) \gset lost2_dispatch_

update app.job_runs
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 minute'
where id = :'lost2_job_id'::uuid;

select outcome
from private.settle_sourcing_run_page(
  :'lost2_job_id'::uuid, :'lost2_page_claim_token'::uuid, :'lost2_page_page_id'::uuid,
  'persisted', 10, null, '1', 'more_available', null, null, '[]'::jsonb, 9000, 0
) \gset lost2_first_

select is(
  :'lost2_first_outcome'::text || ':'
    || (select page_row.status || ':' || page_row.cost_micro_usd::text
        from app.sourcing_run_pages as page_row
        where page_row.id = :'lost2_page_page_id'::uuid) || ':'
    || (select run_row.cost_micro_usd::text from app.sourcing_runs as run_row
        where run_row.id = :'lost2_run_id'::uuid),
  'lease_expired:dispatched:9000:9000',
  'a settlement whose lease ran out records the cost its worker reported, and leaves the page for the re-claim'
);

select outcome
from private.settle_sourcing_run_page(
  :'lost2_job_id'::uuid, :'lost2_page_claim_token'::uuid, :'lost2_page_page_id'::uuid,
  'persisted', 10, null, '1', 'more_available', null, null, '[]'::jsonb, 9000, 0
) \gset lost2_second_

select outcome
from private.claim_sourcing_run_page_v2(:'lost2_job_id'::uuid, 1)
\gset lost2_reclaim_

select is(
  :'lost2_second_outcome'::text || ':' || :'lost2_reclaim_outcome'::text || ':'
    || (select page_row.status || ':' || page_row.cost_micro_usd::text
        from app.sourcing_run_pages as page_row
        where page_row.id = :'lost2_page_page_id'::uuid) || ':'
    || (select run_row.cost_micro_usd::text from app.sourcing_runs as run_row
        where run_row.id = :'lost2_run_id'::uuid),
  'lease_expired:ambiguous:ambiguous:9000:9000',
  'a repeated report and then the re-claim charge the page once, at the cost already recorded'
);

-- Run P3: the retries run out with a request in flight.
select outcome, run_id, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000024811', '00000000-0000-4000-8000-000000024801',
  '00000000-0000-4000-8000-000000024931', '00000000-0000-4000-8000-000000024961',
  0, 100, null, 'exa-priced-lost-3', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, '00000000-0000-4000-8000-000000024951',
  'exa_search', null, null
) \gset lost3_

select claim_token, page_id
from private.claim_sourcing_run_page_v2(:'lost3_job_id'::uuid, 1)
\gset lost3_page_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'lost3_job_id'::uuid, :'lost3_page_claim_token'::uuid, :'lost3_page_page_id'::uuid
) \gset lost3_dispatch_

update app.job_runs
set lease_expires_at = pg_catalog.transaction_timestamp() - interval '1 minute'
where id = :'lost3_job_id'::uuid;

select outcome
from private.dead_letter_sourcing_scan(:'lost3_job_id'::uuid, 'workflow_retries_exhausted')
\gset lost3_dead_

select is(
  :'lost3_dead_outcome'::text || ':'
    || (select page_row.status || ':' || page_row.cost_micro_usd::text
        from app.sourcing_run_pages as page_row
        where page_row.id = :'lost3_page_page_id'::uuid) || ':'
    || (select run_row.cost_micro_usd::text from app.sourcing_runs as run_row
        where run_row.id = :'lost3_run_id'::uuid),
  'dead_lettered:ambiguous:7000:7000',
  'a dead-lettered scan charges the dispatched page it leaves ambiguous'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.charge_lost_exa_scan_page(uuid,uuid,bigint,text)', 'EXECUTE')::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated'), (6, 'public')
    ) as role_row(ordinal, role_name)
  ),
  'provena_web:false,provena_worker:false,provena_backup:false,anon:false,authenticated:false,public:false',
  'no role calls the helper that charges a lost page'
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
