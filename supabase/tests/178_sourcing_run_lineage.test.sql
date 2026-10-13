-- S5a (PRO-303): a checklist scan can continue from its own stored provider
-- cursor into a child run ("Find N more"), and a tuning edit can re-check
-- everyone already scanned from stored profile snapshots and the S3
-- company-facts cache at zero Crustdata cost ("rescore"). Proves the new
-- lineage columns/table, the 13-arg request door's continuation branch and
-- its carry-forward, the extended 6-arg completion door, the lineage-tip
-- filter on the unfinished-review list, run_superseded on approve/reject/
-- skip, the tuning save and its rescore doors, and grants.
begin;

select plan(67);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260929000000'
      and revision.minimum_runtime_revision = '20260929000000'
      and revision.release_sha is null
  ),
  'the sourcing run lineage revision is additive over the S4 prompt v11 floor'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_class as table_row
    join pg_catalog.pg_namespace as schema_row
      on schema_row.oid = table_row.relnamespace
    where schema_row.nspname = 'app' and table_row.relname = 'sourcing_rescore_batches'
  ),
  'app.sourcing_rescore_batches exists'
);

select is(
  (
    select pg_catalog.array_agg(column_row.attname::text order by column_row.attname)
    from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.sourcing_runs'::regclass
      and column_row.attname in (
        'parent_run_id', 'lineage_kind', 'lineage_root_run_id',
        'pool_as_of_date', 'carried_result_count',
        'carried_requirement_pass_counts_json'
      )
      and column_row.attnum > 0 and not column_row.attisdropped
  ),
  array[
    'carried_requirement_pass_counts_json', 'carried_result_count',
    'lineage_kind', 'lineage_root_run_id', 'parent_run_id', 'pool_as_of_date'
  ]::text[],
  'every new sourcing_runs lineage column exists'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_attribute as column_row
    where column_row.attrelid = 'app.sourcing_run_results'::regclass
      and column_row.attname = 'carried_from_result_id'
      and column_row.attnum > 0 and not column_row.attisdropped
  ),
  'sourcing_run_results.carried_from_result_id exists'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_indexes
    where schemaname = 'app' and tablename = 'sourcing_runs'
      and indexname = 'sourcing_runs_one_child_per_parent_idx'
  ),
  'the one-child-per-parent partial unique index exists'
);

-- ---------------------------------------------------------------------------
-- Fixtures: one active Role with an approved checklist strategy version.
-- ---------------------------------------------------------------------------

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000017801');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
values (
  '00000000-0000-4000-8000-000000017802',
  '00000000-0000-4000-8000-000000017801',
  'lineage-fixture@example.com',
  'Lineage CPL'
);

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000017803',
  'Lineage Fixture',
  'lineage-fixture',
  'America/New_York',
  '00000000-0000-4000-8000-000000017802'
);

insert into app.roles (
  id, company_id, title, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017804',
  '00000000-0000-4000-8000-000000017803',
  'Lineage Role',
  'active'::app.role_status,
  'America/New_York',
  '00000000-0000-4000-8000-000000017802'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000017805',
  '00000000-0000-4000-8000-000000017804'
);

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017806',
  '00000000-0000-4000-8000-000000017805',
  1, 'human_edit'::app.brain_version_source, 1,
  'lineage-fixture-checksum', '{}'::jsonb,
  '00000000-0000-4000-8000-000000017802'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000017806',
  latest_approved_version_id = '00000000-0000-4000-8000-000000017806'
where id = '00000000-0000-4000-8000-000000017805';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
values (
  '00000000-0000-4000-8000-000000017807',
  '00000000-0000-4000-8000-000000017804',
  '00000000-0000-4000-8000-000000017808',
  '00000000-0000-4000-8000-000000017808'
);

insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason,
  created_by_member_id
) values (
  '00000000-0000-4000-8000-000000017808',
  '00000000-0000-4000-8000-000000017807',
  1, 'human_edit'::app.strategy_version_source,
  '00000000-0000-4000-8000-000000017806',
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme',
  'No preferences yet',
  'Synthetic S5a lineage fixture.',
  '00000000-0000-4000-8000-000000017802'
);

insert into app.strategy_approvals (id, strategy_version_id, approved_by_member_id, approved_at)
values (
  '00000000-0000-4000-8000-000000017809',
  '00000000-0000-4000-8000-000000017808',
  '00000000-0000-4000-8000-000000017802',
  pg_catalog.transaction_timestamp()
);

-- ---------------------------------------------------------------------------
-- The root scan run: real request/claim/dispatch/persist/settle/complete,
-- stopping credit_cap with a more_available cursor (a low cap is the
-- simplest way to force a continuation-eligible stop reason without a
-- twenty-five-row page of synthetic matches).
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id, run_number
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', '00000000-0000-4000-8000-000000017808',
  0, 100, null, 'r-root-1', pg_catalog.gen_random_uuid(),
  25, 3500
) \gset root_

select is(:'root_outcome'::text, 'created', 'the root request creates a scan run');

select outcome, page_id, claim_token
from private.claim_sourcing_run_page(:'root_job_id'::uuid, 1)
\gset root_page1_

select is(:'root_page1_outcome'::text, 'page', 'the root run claims page 1');

-- Reset the shared account-wide gate so every later page claim in this file
-- -- each its own run, admitted in immediate succession -- is not spuriously
-- blocked by the spacing one admission imposes, following
-- 176_sourcing_scan_pages.test.sql's own reset idiom.
update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

select is(
  (select pool_as_of_date from app.sourcing_runs where id = :'root_run_id'::uuid),
  current_date,
  'the root run stores today as its pool_as_of_date'
);

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'root_job_id'::uuid, :'root_page1_claim_token'::uuid, :'root_page1_page_id'::uuid
) \gset root_dispatch1_

select is(:'root_dispatch1_outcome'::text, 'dispatched', 'the root page dispatches');

select outcome, persisted_count
from private.persist_sourcing_run_chunk(
  :'root_job_id'::uuid, :'root_page1_claim_token'::uuid,
  '[{"providerRank":1,"providerPersonId":"crust-lineage-1","linkedinUrl":null,"firstName":"Match","lastName":"One","fullName":"Match One","headline":null,"currentTitle":null,"currentCompanyName":null,"photoUrl":null,"profileJson":{"schemaVersion":4,"fullName":"Match One"},"contentChecksum":"c111111111111111111111111111111111111111111111111111111111111111","matchRank":1,"matchScore":90,"signalScores":{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}},"band":"match","checklistEvidence":{"schemaVersion":1,"closeness":1,"requirements":[{"id":"r1","status":"pass","closeness":1,"evidence":{"employer":"Acme","months":24,"promotions":1,"truncated":false}}]}}]'::jsonb
) \gset root_chunk1_

select is(:'root_chunk1_outcome'::text, 'persisted', 'the root page persists its one match row');

select outcome, match_count
from private.settle_sourcing_run_page(
  :'root_job_id'::uuid, :'root_page1_claim_token'::uuid, :'root_page1_page_id'::uuid,
  'persisted', 100, 1000, 'root-cursor-1', 'more_available', 500, null,
  '[{"id":"r1","passedCount":1}]'::jsonb
) \gset root_settle1_

select is(
  :'root_settle1_outcome'::text || ':' || :'root_settle1_match_count'::text,
  'persisted:1', 'settling the root page derives match_count 1'
);

select outcome, claim_token, stop_reason
from private.claim_sourcing_run_page(:'root_job_id'::uuid, 2)
\gset root_page2_

select is(
  :'root_page2_outcome'::text || ':' || :'root_page2_stop_reason'::text,
  'stop:credit_cap', 'the root run stops credit_cap once its low cap is exceeded'
);

select outcome
from private.complete_sourcing_run(
  :'root_job_id'::uuid, :'root_page2_claim_token'::uuid, 0, 0, null, 'credit_cap'
) \gset root_complete_

select is(:'root_complete_outcome'::text, 'completed', 'the root run completes');

select is(
  (
    select provider_cursor_json ->> 'cursor' || ':' || (provider_cursor_json ->> 'state')
    from app.sourcing_runs where id = :'root_run_id'::uuid
  ),
  'root-cursor-1:more_available',
  'the completed root run stores a more_available cursor'
);

select id as result_1
from app.sourcing_run_results
where sourcing_run_id = :'root_run_id'::uuid and provider_rank = 1
\gset root_

-- ---------------------------------------------------------------------------
-- Continuation refusals that need no strategy edit.
-- ---------------------------------------------------------------------------

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', '00000000-0000-4000-8000-000000017808',
  0, 100, null, 'r-non-newest-parent', pg_catalog.gen_random_uuid(),
  50, 30000, :'root_result_1'::uuid, current_date
) \gset bad_parent_

select is(
  :'bad_parent_outcome'::text, 'continuation_unavailable',
  'a p_parent_run_id that is not the Role''s own newest crust_search run is refused'
);

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', '00000000-0000-4000-8000-000000017808',
  0, 100, '{"different":true}'::jsonb, 'r-pool-changed', pg_catalog.gen_random_uuid(),
  50, 30000, :'root_run_id'::uuid, current_date
) \gset pool_changed_

select is(
  :'pool_changed_outcome'::text, 'pool_changed',
  'a byte-different provider query on an otherwise eligible continuation is refused pool_changed'
);

-- ---------------------------------------------------------------------------
-- Continuation happy path: carries the root's row forward and seeds
-- cursor_in on page 1 from the inherited cursor.
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id, run_number
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', '00000000-0000-4000-8000-000000017808',
  0, 100, null, 'r-continuation-1', pg_catalog.gen_random_uuid(),
  50, 30000, :'root_run_id'::uuid, current_date
) \gset cont_

select is(:'cont_outcome'::text, 'created', 'the continuation request succeeds against the exact parent/version/query');

select
  parent_run_id::text, lineage_kind, lineage_root_run_id::text,
  pool_as_of_date::text, carried_result_count
from app.sourcing_runs where id = :'cont_run_id'::uuid
\gset cont_row_

select is(
  :'cont_row_parent_run_id'::text || ':' || :'cont_row_lineage_kind'::text || ':'
    || :'cont_row_lineage_root_run_id'::text || ':' || :'cont_row_carried_result_count'::text,
  :'root_run_id'::text || ':continuation:' || :'root_run_id'::text || ':1',
  'the continuation stores its parent, kind, root and carried count'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'cont_run_id'::uuid
      and carried_from_result_id = :'root_result_1'::uuid
      and band = 'match' and eligibility = 'eligible'
  ),
  1,
  'the continuation carries the root''s one row forward with its band and eligibility'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'cont_run_id'::uuid
      and carried_from_result_id is not null
      and provider_rank <= 1000
  ),
  0,
  'a carried row''s provider rank is offset past every page rank, so the child''s own page 1 is never skipped'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.candidate_evaluations ce
    join app.sourcing_run_results rr on rr.id = ce.sourcing_run_result_id
    where rr.sourcing_run_id = :'cont_run_id'::uuid and ce.evaluation_kind = 'checklist'
  ),
  1,
  'the continuation copies the carried row''s checklist evaluation'
);

select outcome, cursor_in, claim_token, pool_as_of_date
from private.claim_sourcing_run_page(:'cont_job_id'::uuid, 1)
\gset cont_page1_

select is(
  :'cont_page1_outcome'::text || ':' || :'cont_page1_cursor_in'::text,
  'page:root-cursor-1',
  'the continuation''s first page claim seeds cursor_in from the inherited parent cursor'
);

select is(
  :'cont_page1_pool_as_of_date'::date,
  current_date,
  'claim_sourcing_run_page returns the run''s pool_as_of_date on a page claim'
);

update app.crust_token_rate_gate
set next_allowed_at = '-infinity', cooldown_until = null
where singleton;

-- ---------------------------------------------------------------------------
-- One-child-per-parent: once the continuation exists, a second request
-- naming the root as parent is refused continuation_unavailable -- the root
-- is no longer the Role's newest crust_search run, so this also makes a
-- second live child of the same parent unreachable through the request
-- door -- and the partial unique index backstops it directly too.
-- ---------------------------------------------------------------------------

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', '00000000-0000-4000-8000-000000017808',
  0, 100, null, 'r-second-continuation', pg_catalog.gen_random_uuid(),
  50, 30000, :'root_run_id'::uuid, current_date
) \gset second_cont_

select is(
  :'second_cont_outcome'::text, 'continuation_unavailable',
  'a second continuation naming the now-superseded root as parent is refused continuation_unavailable'
);

-- A direct duplicate-child insert, using status = completed (outside the
-- pre-existing one-active-run index's own status set, so the only unique
-- constraint at risk is the new one-child-per-parent index) and a fresh job
-- run so job_run_id uniqueness cannot also fire.
create temporary table duplicate_child_probe (
  sqlstate_value text, constraint_name text
) on commit drop;

create temporary table duplicate_child_probe_input (root_run_id uuid) on commit drop;
insert into duplicate_child_probe_input values (:'root_run_id'::uuid);

do $duplicate_child$
declare
  new_job_id uuid := pg_catalog.gen_random_uuid();
  probe_root_run_id uuid := (select root_run_id from duplicate_child_probe_input);
begin
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at
  ) values (
    new_job_id, 'execute-sourcing-scan-v1', 'bulk', 'sourcing_run',
    pg_catalog.gen_random_uuid(), 'succeeded'::app.work_status, 1,
    'duplicate-child-probe', '{}'::jsonb, pg_catalog.gen_random_uuid(),
    pg_catalog.transaction_timestamp()
  );
  begin
    insert into app.sourcing_runs (
      id, role_id, strategy_id, run_number, source, strategy_version_id,
      role_brain_version_id,
      requested_batch_size, status, requested_by_member_id, job_run_id, correlation_id,
      parent_run_id, lineage_kind, lineage_root_run_id, page_size, requested_match_count,
      completed_at
    ) values (
      pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000017804',
      '00000000-0000-4000-8000-000000017807', 999,
      'crust_search', '00000000-0000-4000-8000-000000017808',
      '00000000-0000-4000-8000-000000017806', 100, 'completed'::app.run_status,
      '00000000-0000-4000-8000-000000017802', new_job_id, pg_catalog.gen_random_uuid(),
      probe_root_run_id, 'continuation', probe_root_run_id, 100, 50,
      pg_catalog.transaction_timestamp()
    );
    insert into duplicate_child_probe values (null, null);
  exception when unique_violation then
    insert into duplicate_child_probe
    values (sqlstate, (select pg_catalog.split_part(pg_catalog.split_part(sqlerrm, '"', 2), '"', 1)));
  end;
end
$duplicate_child$;

select is(
  (select sqlstate_value || ':' || constraint_name from duplicate_child_probe),
  '23505:sourcing_runs_one_child_per_parent_idx',
  'a direct second completed child of the same parent violates the one-child-per-parent index'
);

-- Complete the continuation so completion sync and later assertions can run.
select outcome
from private.mark_sourcing_run_page_dispatched(
  :'cont_job_id'::uuid, :'cont_page1_claim_token'::uuid,
  (select id from app.sourcing_run_pages where sourcing_run_id = :'cont_run_id'::uuid and page_ordinal = 1)
) \gset cont_dispatch1_

select is(:'cont_dispatch1_outcome'::text, 'dispatched', 'the continuation''s own first page dispatches');

-- The parent row's disposition changes mid-scan; completion sync must adopt
-- it onto the carried row rather than the stale value it started with.
update app.sourcing_run_results
set review_disposition = 'approved'
where id = :'root_result_1'::uuid;

select outcome
from private.settle_sourcing_run_page(
  :'cont_job_id'::uuid,
  :'cont_page1_claim_token'::uuid,
  (select id from app.sourcing_run_pages where sourcing_run_id = :'cont_run_id'::uuid and page_ordinal = 1),
  'persisted', 0, 0, null, 'provider_exhausted', 500, null, '[]'::jsonb
) \gset cont_settle1_

select is(:'cont_settle1_outcome'::text, 'persisted', 'the continuation''s own page settles');

select outcome, claim_token
from private.claim_sourcing_run_page(:'cont_job_id'::uuid, 2)
\gset cont_page2_

select outcome
from private.complete_sourcing_run(
  :'cont_job_id'::uuid, :'cont_page2_claim_token'::uuid, 0, 0, null, 'pool_exhausted'
) \gset cont_complete_

select is(:'cont_complete_outcome'::text, 'completed', 'the continuation completes');

select is(
  (
    select review_disposition from app.sourcing_run_results
    where sourcing_run_id = :'cont_run_id'::uuid and carried_from_result_id = :'root_result_1'::uuid
  ),
  'approved',
  'completion sync copies the parent''s mid-scan disposition onto the carried row'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.sourcing_run_results
    where sourcing_run_id = :'cont_run_id'::uuid and match_rank is not null
  ),
  1,
  'the whole-run re-rank at completion covers the carried row too'
);

-- ---------------------------------------------------------------------------
-- Review refuses run_superseded on a run with a completed child.
-- ---------------------------------------------------------------------------

select outcome
from private.approve_reviewed_candidate(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', :'root_run_id'::uuid, :'root_result_1'::uuid,
  (select candidacy_id from app.sourcing_run_results where id = :'root_result_1'::uuid),
  (select profile_snapshot_id from app.sourcing_run_results where id = :'root_result_1'::uuid),
  '00000000-0000-4000-8000-000000017808', 0, 'pending',
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),null::jsonb,array['strong_trajectory'],2,null,null::jsonb
) \gset superseded_approve_

select is(
  :'superseded_approve_outcome'::text, 'run_superseded',
  'approve_reviewed_candidate refuses run_superseded once its run has a completed child'
);

select is(
  (
    select pg_catalog.count(*)::integer from (
      select row_json ->> 'runId' as run_id from private.load_unfinished_candidate_review_runs(
        '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
        '00000000-0000-4000-8000-000000017804', null, 10
      )
      where outcome = 'loaded' and row_json ->> 'runId' = :'root_run_id'::text
    ) matched
  ),
  0,
  'the unfinished-review list excludes the superseded root run'
);

-- ---------------------------------------------------------------------------
-- Continuation refusals that need a strategy edit: not_approved and version
-- drift, both against the now-completed continuation as the lineage's
-- newest run.
-- ---------------------------------------------------------------------------

select outcome, version_id
from private.save_sourcing_strategy_edit(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', 0,
  '00000000-0000-4000-8000-000000017808',
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme","Globex"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme or Globex', 'No preferences yet', 'Widen the employer requirement.',
  'edit-unapproved-1', pg_catalog.gen_random_uuid()
) \gset unapproved_edit_

select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', :'unapproved_edit_version_id'::uuid,
  1, 100, null, 'r-not-approved', pg_catalog.gen_random_uuid(),
  50, 30000, :'cont_run_id'::uuid, current_date
) \gset not_approved_

select is(
  :'not_approved_outcome'::text, 'not_approved',
  'a continuation refuses not_approved once the current version has no approval'
);

-- Re-approve the edited version so the tuning save below has an
-- approved-and-current version to CAS against.
select outcome
from private.set_sourcing_strategy_approval(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', 1, :'unapproved_edit_version_id'::uuid, true,
  pg_catalog.gen_random_uuid()
) \gset reapprove_

select is(:'reapprove_outcome'::text, 'approved', 'the widened version is re-approved');

-- A continuation off the completed continuation now refuses because the
-- current version no longer equals its own pinned version.
select outcome
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', :'unapproved_edit_version_id'::uuid,
  2, 100, null, 'r-version-drift', pg_catalog.gen_random_uuid(),
  50, 30000, :'cont_run_id'::uuid, current_date
) \gset version_drift_

select is(
  :'version_drift_outcome'::text, 'continuation_unavailable',
  'a continuation refuses once the current version no longer matches the parent''s pinned version'
);

-- ---------------------------------------------------------------------------
-- save_sourcing_checklist_tuning refuses run_active before writing anything.
-- ---------------------------------------------------------------------------

select outcome, job_id
from private.request_sourcing_run(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', :'unapproved_edit_version_id'::uuid,
  2, 100, null, 'r-active-for-tuning', pg_catalog.gen_random_uuid(),
  25, 3500
) \gset active_for_tuning_

select is(:'active_for_tuning_outcome'::text, 'created', 'a fresh run is created to block tuning');

select outcome
from private.save_sourcing_checklist_tuning(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', 2, :'unapproved_edit_version_id'::uuid,
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme', 'No preferences yet', 'Blocked while active.',
  'tuning-blocked-1', pg_catalog.gen_random_uuid()
) \gset tuning_active_

select is(
  :'tuning_active_outcome'::text, 'run_active',
  'save_sourcing_checklist_tuning refuses run_active while a search is in flight'
);

select is(
  (select pg_catalog.count(*)::integer from app.strategy_versions where strategy_id = '00000000-0000-4000-8000-000000017807'),
  2,
  'a run_active refusal writes no new strategy version'
);

-- Dead-letter the in-flight job so the lineage is idle again. The
-- newest-completed-run lookup then falls back to the completed
-- continuation, skipping this now-failed run.
select outcome
from private.dead_letter_sourcing_scan(:'active_for_tuning_job_id'::uuid)
\gset active_dead_letter_

select is(:'active_dead_letter_outcome'::text, 'dead_lettered', 'the blocking job is dead-lettered');

-- ---------------------------------------------------------------------------
-- save_sourcing_checklist_tuning happy path: writes the version and requests
-- a rescore atomically off the lineage tip (the completed continuation),
-- then replays under the same idempotency key.
-- ---------------------------------------------------------------------------

select outcome, version_id, rescore_run_id, rescore_job_id
from private.save_sourcing_checklist_tuning(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', 2, :'unapproved_edit_version_id'::uuid,
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme', 'No preferences yet', 'Tuning save.',
  'tuning-save-1', pg_catalog.gen_random_uuid()
) \gset tuning_

select is(:'tuning_outcome'::text, 'saved', 'the tuning save succeeds once no search is active');

select
  parent_run_id::text, lineage_kind,
  coalesce(page_size::text, '<null>') as page_size_display,
  coalesce(requested_match_count::text, '<null>') as requested_match_count_display,
  coalesce(stop_reason, '<null>') as stop_reason_display
from app.sourcing_runs where id = :'tuning_rescore_run_id'::uuid
\gset rescore_row_

select is(
  :'rescore_row_parent_run_id'::text || ':' || :'rescore_row_lineage_kind'::text || ':'
    || :'rescore_row_page_size_display'::text || ':'
    || :'rescore_row_requested_match_count_display'::text || ':'
    || :'rescore_row_stop_reason_display'::text,
  :'cont_run_id'::text || ':rescore:<null>:<null>:<null>',
  'the rescore run pins the completed continuation as its parent and carries no scan shape'
);

select outcome, version_id, rescore_run_id
from private.save_sourcing_checklist_tuning(
  '00000000-0000-4000-8000-000000017802', '00000000-0000-4000-8000-000000017801',
  '00000000-0000-4000-8000-000000017804', 2, :'unapproved_edit_version_id'::uuid,
  '{"kind":"checklist","schemaVersion":1,"filters":[{"placeholder":true}],"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme', 'No preferences yet', 'Tuning save.',
  'tuning-save-1', pg_catalog.gen_random_uuid()
) \gset tuning_replay_

select is(
  :'tuning_replay_outcome'::text || ':' || :'tuning_replay_rescore_run_id'::text,
  'replayed:' || :'tuning_rescore_run_id'::text,
  'replaying the tuning save under the same idempotency key returns the original version and rescore run'
);

-- ---------------------------------------------------------------------------
-- Build five people directly onto the completed continuation (the rescore's
-- parent) covering every persist_sourcing_rescore_chunk branch, then settle
-- the rescore through its own worker-only doors.
-- ---------------------------------------------------------------------------

insert into app.people (id, first_name, last_name, full_name)
values
  ('00000000-0000-4000-8000-00000001a001', 'Approved', 'Stays', 'Approved Stays'),
  ('00000000-0000-4000-8000-00000001a002', 'Rejected', 'Stays', 'Rejected Stays'),
  ('00000000-0000-4000-8000-00000001a003', 'Hidden', 'ToMatch', 'Hidden ToMatch'),
  ('00000000-0000-4000-8000-00000001a004', 'Match', 'ToHidden', 'Match ToHidden'),
  ('00000000-0000-4000-8000-00000001a005', 'Redacted', 'Snapshot', 'Redacted Snapshot');

insert into app.person_profile_snapshots (
  id, person_id, provider_connection_id, external_profile_id, profile_schema_version,
  full_name, evidence_scope, profile_json, content_checksum, observed_at
)
select
  snap.id, snap.person_id,
  (select id from app.provider_connections where provider = 'crust' and scope_type = 'global'),
  snap.external_id, 4, snap.full_name, 'search', snap.profile_json,
  snap.checksum, pg_catalog.transaction_timestamp()
from (values
  ('00000000-0000-4000-8000-00000001b001'::uuid, '00000000-0000-4000-8000-00000001a001'::uuid, 'crust-a001', 'Approved Stays', '{"schemaVersion":4,"fullName":"Approved Stays"}'::jsonb, 'd0000000000000000000000000000000000000000000000000000000000001'),
  ('00000000-0000-4000-8000-00000001b002'::uuid, '00000000-0000-4000-8000-00000001a002'::uuid, 'crust-a002', 'Rejected Stays', '{"schemaVersion":4,"fullName":"Rejected Stays"}'::jsonb, 'd0000000000000000000000000000000000000000000000000000000000002'),
  ('00000000-0000-4000-8000-00000001b003'::uuid, '00000000-0000-4000-8000-00000001a003'::uuid, 'crust-a003', 'Hidden ToMatch', '{"schemaVersion":4,"fullName":"Hidden ToMatch"}'::jsonb, 'd0000000000000000000000000000000000000000000000000000000000003'),
  ('00000000-0000-4000-8000-00000001b004'::uuid, '00000000-0000-4000-8000-00000001a004'::uuid, 'crust-a004', 'Match ToHidden', '{"schemaVersion":4,"fullName":"Match ToHidden"}'::jsonb, 'd0000000000000000000000000000000000000000000000000000000000004'),
  ('00000000-0000-4000-8000-00000001b005'::uuid, '00000000-0000-4000-8000-00000001a005'::uuid, 'crust-a005', 'Redacted Snapshot', '{"schemaVersion":4,"fullName":"Redacted Snapshot"}'::jsonb, 'd0000000000000000000000000000000000000000000000000000000000005')
) as snap(id, person_id, external_id, full_name, profile_json, checksum);

-- Redact person 5's snapshot up front, as S1's worker would have.
update app.person_profile_snapshots
set profile_json = '{"redacted":true}'::jsonb, profile_redacted_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-00000001b005';

-- Open real Candidacies for 1, 2 and 4 so their pipeline state is genuine.
select candidacy_id as cand1 from private.open_candidacy(
  '00000000-0000-4000-8000-000000017804', '00000000-0000-4000-8000-00000001a001',
  'system'::app.actor_kind, null, null, null, null, 'sourcing_run_result',
  pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp(), pg_catalog.gen_random_uuid(),
  '{"schemaVersion":1}'::jsonb
) \gset p1_
select candidacy_id as cand2 from private.open_candidacy(
  '00000000-0000-4000-8000-000000017804', '00000000-0000-4000-8000-00000001a002',
  'system'::app.actor_kind, null, null, null, null, 'sourcing_run_result',
  pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp(), pg_catalog.gen_random_uuid(),
  '{"schemaVersion":1}'::jsonb
) \gset p2_
select candidacy_id as cand4 from private.open_candidacy(
  '00000000-0000-4000-8000-000000017804', '00000000-0000-4000-8000-00000001a004',
  'system'::app.actor_kind, null, null, null, null, 'sourcing_run_result',
  pg_catalog.gen_random_uuid(), pg_catalog.transaction_timestamp(), pg_catalog.gen_random_uuid(),
  '{"schemaVersion":1}'::jsonb
) \gset p4_

update app.candidacies set current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state
where id in (:'p1_cand1'::uuid, :'p4_cand4'::uuid);
update app.candidacies set current_pipeline_state = 'cpl_rejected'::app.candidate_pipeline_state
where id = :'p2_cand2'::uuid;

insert into app.sourcing_run_results (
  id, sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
  profile_snapshot_id, provider_rank, match_rank, match_score, signal_scores_json,
  band, is_net_new, eligibility, exclusion_reason, review_disposition
)
select
  row.id, :'cont_run_id'::uuid, '00000000-0000-4000-8000-000000017804',
  '00000000-0000-4000-8000-000000017808', row.person_id, row.candidacy_id,
  row.snapshot_id, row.provider_rank, row.match_rank, row.match_score,
  '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
  row.band, false, row.eligibility, row.exclusion_reason, row.disposition
from (values
  ('00000000-0000-4000-8000-00000001c001'::uuid, '00000000-0000-4000-8000-00000001a001'::uuid, :'p1_cand1'::uuid, '00000000-0000-4000-8000-00000001b001'::uuid, 101, 11, 90::numeric, 'match', 'eligible', null::text, 'approved'),
  ('00000000-0000-4000-8000-00000001c002'::uuid, '00000000-0000-4000-8000-00000001a002'::uuid, :'p2_cand2'::uuid, '00000000-0000-4000-8000-00000001b002'::uuid, 102, 12, 80::numeric, 'match', 'eligible', null::text, 'rejected'),
  ('00000000-0000-4000-8000-00000001c003'::uuid, '00000000-0000-4000-8000-00000001a003'::uuid, null::uuid, '00000000-0000-4000-8000-00000001b003'::uuid, 103, null, null::numeric, 'hidden', 'filtered', 'checklist_hidden', 'not_reviewable'),
  ('00000000-0000-4000-8000-00000001c004'::uuid, '00000000-0000-4000-8000-00000001a004'::uuid, :'p4_cand4'::uuid, '00000000-0000-4000-8000-00000001b004'::uuid, 104, 13, 85::numeric, 'match', 'eligible', null::text, 'approved'),
  ('00000000-0000-4000-8000-00000001c005'::uuid, '00000000-0000-4000-8000-00000001a005'::uuid, null::uuid, '00000000-0000-4000-8000-00000001b005'::uuid, 105, null, null::numeric, 'hidden', 'filtered', 'checklist_hidden', 'not_reviewable')
) as row(id, person_id, candidacy_id, snapshot_id, provider_rank, match_rank, match_score, band, eligibility, exclusion_reason, disposition);

insert into app.candidate_evaluations (
  id, sourcing_run_result_id, role_id, person_id, candidacy_id, strategy_version_id,
  profile_snapshot_id, score, tier, ranking_reason, thresholds_version, evaluation_kind,
  checklist_evidence_json
)
select
  pg_catalog.gen_random_uuid(), row.result_id, '00000000-0000-4000-8000-000000017804',
  row.person_id, row.candidacy_id, '00000000-0000-4000-8000-000000017808', row.snapshot_id,
  row.score, 1, 'checklist_match', 1, 'checklist',
  pg_catalog.jsonb_build_object('schemaVersion', 1, 'closeness', 1, 'requirements', '[]'::jsonb)
from (values
  ('00000000-0000-4000-8000-00000001c001'::uuid, '00000000-0000-4000-8000-00000001a001'::uuid, :'p1_cand1'::uuid, '00000000-0000-4000-8000-00000001b001'::uuid, 90::numeric),
  ('00000000-0000-4000-8000-00000001c002'::uuid, '00000000-0000-4000-8000-00000001a002'::uuid, :'p2_cand2'::uuid, '00000000-0000-4000-8000-00000001b002'::uuid, 80::numeric),
  ('00000000-0000-4000-8000-00000001c004'::uuid, '00000000-0000-4000-8000-00000001a004'::uuid, :'p4_cand4'::uuid, '00000000-0000-4000-8000-00000001b004'::uuid, 85::numeric)
) as row(result_id, person_id, candidacy_id, snapshot_id, score);

select is(
  (select pg_catalog.count(*)::integer from app.sourcing_run_results where sourcing_run_id = :'cont_run_id'::uuid),
  6,
  'the continuation now carries its own root row plus the five synthetic fixture rows'
);

-- ---------------------------------------------------------------------------
-- claim_sourcing_rescore / load_sourcing_rescore_batch /
-- persist_sourcing_rescore_chunk / complete_sourcing_rescore
-- ---------------------------------------------------------------------------

select outcome, claim_token, batch_count
from private.claim_sourcing_rescore(:'tuning_rescore_job_id'::uuid)
\gset rescore_claim_

select is(
  :'rescore_claim_outcome'::text || ':' || :'rescore_claim_batch_count'::text,
  'claimed:1',
  'claim_sourcing_rescore claims the run and seeds exactly one batch for six parent rows'
);

select is(
  (select status from app.sourcing_runs where id = :'tuning_rescore_run_id'::uuid),
  'running', 'claim_sourcing_rescore moves the run to running'
);

select is(
  (
    select pg_catalog.count(*)::integer from private.load_sourcing_rescore_batch(
      :'tuning_rescore_job_id'::uuid, :'rescore_claim_claim_token'::uuid, 0
    )
  ),
  6,
  'load_sourcing_rescore_batch returns all six of the continuation''s rows'
);

select is(
  (
    select redacted from private.load_sourcing_rescore_batch(
      :'tuning_rescore_job_id'::uuid, :'rescore_claim_claim_token'::uuid, 0
    ) where sourcing_run_result_id = '00000000-0000-4000-8000-00000001c005'::uuid
  ),
  true,
  'load_sourcing_rescore_batch marks the redacted snapshot''s row redacted'
);

-- Simulate the application's own evaluation: everyone re-checked as before
-- except person 3 (Hidden -> Match) and person 4 (Match -> Hidden); person
-- 5 is omitted (redacted, never evaluated) and the root's own carried row
-- (:'root_result_1') is also re-checked as still matching.
select outcome, persisted_count, not_rechecked_count
from private.persist_sourcing_rescore_chunk(
  :'tuning_rescore_job_id'::uuid, :'rescore_claim_claim_token'::uuid, 0,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'sourcingRunResultId', (
        select id from app.sourcing_run_results
        where sourcing_run_id = :'cont_run_id'::uuid and carried_from_result_id = :'root_result_1'::uuid
      ),
      'band', 'match', 'matchScore', 92,
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', pg_catalog.jsonb_build_object('schemaVersion', 1, 'closeness', 1, 'requirements', '[]'::jsonb)
    ),
    pg_catalog.jsonb_build_object(
      'sourcingRunResultId', '00000000-0000-4000-8000-00000001c001',
      'band', 'match', 'matchScore', 91,
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', pg_catalog.jsonb_build_object('schemaVersion', 1, 'closeness', 1, 'requirements', '[]'::jsonb)
    ),
    pg_catalog.jsonb_build_object(
      'sourcingRunResultId', '00000000-0000-4000-8000-00000001c002',
      'band', 'match', 'matchScore', 81,
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', pg_catalog.jsonb_build_object('schemaVersion', 1, 'closeness', 1, 'requirements', '[]'::jsonb)
    ),
    pg_catalog.jsonb_build_object(
      'sourcingRunResultId', '00000000-0000-4000-8000-00000001c003',
      'band', 'match', 'matchScore', null,
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', pg_catalog.jsonb_build_object('schemaVersion', 1, 'closeness', 1, 'requirements', '[]'::jsonb)
    ),
    pg_catalog.jsonb_build_object(
      'sourcingRunResultId', '00000000-0000-4000-8000-00000001c004',
      'band', 'hidden',
      'signalScores', '{"schemaVersion":1,"criteria":[],"judgementPending":0,"facts":{"tenure":{"averageMonths":null,"currentMonths":null,"employers":0},"trajectory":{"label":"unknown","promotions":0,"spanMonths":null}}}'::jsonb,
      'checklistEvidence', pg_catalog.jsonb_build_object('schemaVersion', 1, 'closeness', 0, 'requirements', '[]'::jsonb)
    ),
    pg_catalog.jsonb_build_object('sourcingRunResultId', '00000000-0000-4000-8000-00000001c005')
  ),
  '[{"id":"r1","passedCount":5}]'::jsonb
) \gset rescore_persist_

select is(
  :'rescore_persist_outcome'::text || ':' || :'rescore_persist_persisted_count'::text || ':'
    || :'rescore_persist_not_rechecked_count'::text,
  'persisted:6:1',
  'the rescore batch persists all six rows, one of them not re-checked (the redacted snapshot)'
);

-- Person 1 (approved, linked lineage Candidacy): stays approved.
select is(
  (
    select rr.review_disposition || ':' || rr.candidacy_id::text
    from app.sourcing_run_results rr
    where rr.sourcing_run_id = :'tuning_rescore_run_id'::uuid
      and rr.carried_from_result_id = '00000000-0000-4000-8000-00000001c001'::uuid
  ),
  'approved:' || :'p1_cand1'::text,
  'an approved Candidacy stays approved on the rescore''s own row'
);

-- Person 2 (rejected, linked lineage Candidacy): stays rejected.
select is(
  (
    select rr.review_disposition || ':' || rr.candidacy_id::text
    from app.sourcing_run_results rr
    where rr.sourcing_run_id = :'tuning_rescore_run_id'::uuid
      and rr.carried_from_result_id = '00000000-0000-4000-8000-00000001c002'::uuid
  ),
  'rejected:' || :'p2_cand2'::text,
  'a rejected Candidacy stays rejected on the rescore''s own row'
);

-- Person 3 (was Hidden with no Candidacy, now matches): opens a fresh
-- Candidacy, pending.
select is(
  (
    select rr.eligibility || ':' || rr.review_disposition || ':' || (rr.candidacy_id is not null)::text
    from app.sourcing_run_results rr
    where rr.sourcing_run_id = :'tuning_rescore_run_id'::uuid
      and rr.carried_from_result_id = '00000000-0000-4000-8000-00000001c003'::uuid
  ),
  'eligible:pending:true',
  'a formerly Hidden person who now matches opens a fresh, pending Candidacy'
);

select is(
  (
    select (rr.match_score is null)::text || ':' || (ce.score is null)::text || ':' || ce.tier::text
    from app.sourcing_run_results rr
    join app.candidate_evaluations ce on ce.sourcing_run_result_id = rr.id
    where rr.sourcing_run_id = :'tuning_rescore_run_id'::uuid
      and rr.carried_from_result_id = '00000000-0000-4000-8000-00000001c003'::uuid
  ),
  'true:true:1',
  'a Match with no ranking score (a checklist without preferences) persists with a null checklist score'
);

-- Person 4 (was approved and Match, now Hidden): the Candidacy is untouched.
select is(
  (
    select rr.candidacy_id from app.sourcing_run_results rr
    where rr.sourcing_run_id = :'tuning_rescore_run_id'::uuid
      and rr.carried_from_result_id = '00000000-0000-4000-8000-00000001c004'::uuid
  ),
  null::uuid,
  'a person who is now Hidden gets no candidacy_id on the rescore''s own row'
);

select is(
  (select current_pipeline_state::text from app.candidacies where id = :'p4_cand4'::uuid),
  'cpl_approved',
  'a decided person who is now Hidden keeps their Candidacy''s prior pipeline state'
);

-- Person 5 (redacted snapshot): carried as filtered, not re-checked.
select is(
  (
    select eligibility || ':' || band from app.sourcing_run_results
    where sourcing_run_id = :'tuning_rescore_run_id'::uuid
      and carried_from_result_id = '00000000-0000-4000-8000-00000001c005'::uuid
  ),
  'filtered:hidden',
  'a redacted snapshot is carried forward as filtered/hidden and not re-checked'
);

-- A repeated persist call for the same batch replays rather than double
-- counting, while the job is still processing (before completion).
select outcome
from private.persist_sourcing_rescore_chunk(
  :'tuning_rescore_job_id'::uuid, :'rescore_claim_claim_token'::uuid, 0,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('sourcingRunResultId', '00000000-0000-4000-8000-00000001c005')
  ),
  '[]'::jsonb
) \gset rescore_persist_replay_

select is(:'rescore_persist_replay_outcome'::text, 'replayed', 'persisting an already-persisted rescore batch replays');

select outcome, match_count, hidden_count, not_rechecked_count
from private.complete_sourcing_rescore(:'tuning_rescore_job_id'::uuid, :'rescore_claim_claim_token'::uuid)
\gset rescore_complete_

select is(
  :'rescore_complete_outcome'::text || ':' || :'rescore_complete_match_count'::text || ':'
    || :'rescore_complete_hidden_count'::text || ':' || :'rescore_complete_not_rechecked_count'::text,
  'completed:4:2:1',
  'complete_sourcing_rescore derives match/hidden/not-rechecked counts and completes the run'
);

select is(
  (select credits_used_milli from app.sourcing_runs where id = :'tuning_rescore_run_id'::uuid),
  0::bigint,
  'a rescore spends zero credits'
);

-- ---------------------------------------------------------------------------
-- Grants: web versus worker versus no runtime role.
-- ---------------------------------------------------------------------------

select ok(
  pg_catalog.has_function_privilege('provena_web', 'private.save_sourcing_checklist_tuning(uuid,uuid,uuid,bigint,uuid,jsonb,text,text,text,text,uuid)', 'execute'),
  'provena_web may call save_sourcing_checklist_tuning'
);

select ok(
  not pg_catalog.has_function_privilege('provena_worker', 'private.save_sourcing_checklist_tuning(uuid,uuid,uuid,bigint,uuid,jsonb,text,text,text,text,uuid)', 'execute'),
  'provena_worker may not call save_sourcing_checklist_tuning'
);

select ok(
  pg_catalog.has_function_privilege('provena_worker', 'private.claim_sourcing_rescore(uuid)', 'execute'),
  'provena_worker may call claim_sourcing_rescore'
);

select ok(
  not pg_catalog.has_function_privilege('provena_web', 'private.claim_sourcing_rescore(uuid)', 'execute'),
  'provena_web may not call claim_sourcing_rescore'
);

select ok(
  pg_catalog.has_function_privilege('provena_worker', 'private.persist_sourcing_rescore_chunk(uuid,uuid,integer,jsonb,jsonb)', 'execute'),
  'provena_worker may call persist_sourcing_rescore_chunk'
);

select ok(
  pg_catalog.has_function_privilege('provena_worker', 'private.complete_sourcing_rescore(uuid,uuid)', 'execute'),
  'provena_worker may call complete_sourcing_rescore'
);

select ok(
  pg_catalog.has_function_privilege('provena_worker', 'private.dead_letter_sourcing_rescore(uuid,text)', 'execute'),
  'provena_worker may call dead_letter_sourcing_rescore'
);

select ok(
  not pg_catalog.has_function_privilege('provena_web', 'private.request_sourcing_checklist_rescore(uuid,uuid,uuid,uuid,uuid,uuid)', 'execute')
    and not pg_catalog.has_function_privilege('provena_worker', 'private.request_sourcing_checklist_rescore(uuid,uuid,uuid,uuid,uuid,uuid)', 'execute'),
  'request_sourcing_checklist_rescore is internal only -- no runtime role may call it directly'
);

select ok(
  not pg_catalog.has_function_privilege('provena_web', 'private.rescore_claim_job(uuid,uuid)', 'execute')
    and not pg_catalog.has_function_privilege('provena_worker', 'private.rescore_claim_job(uuid,uuid)', 'execute'),
  'rescore_claim_job is internal only -- no runtime role may call it directly'
);

select * from finish();

rollback;
