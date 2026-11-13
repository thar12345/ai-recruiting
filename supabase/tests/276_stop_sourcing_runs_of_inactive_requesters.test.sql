-- PRO-572: a sourcing run stops when the Member who requested it is no longer
-- active. Proves that claim_sourcing_run_page_v2 refuses the next page of such a
-- run with requester_inactive, settles the run and its job failed with that code
-- in the same call and issues no page, that a revocation after a first page
-- stops the second, that the next claim answers already_settled, that an
-- inactive Role is still reported as role_inactive first, that a Crust run is
-- stopped too, and that a Member who is still active is not affected. The claims
-- run as provena_worker, the only runtime that holds the door.
begin;

select plan(26);

grant provena_worker to postgres with inherit false, set true;

create function pg_temp.fid(p_n integer) returns uuid language sql immutable as $fn$
  select ('00000000-0000-4000-8000-0000000276' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid;
$fn$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261113120000'
      and revision.minimum_runtime_revision = '20261101021046'
      and revision.release_sha is null
  ),
  'the requester check revision keeps the ledger runtime floor'
);

select has_function(
  'private', 'claim_sourcing_run_page_v2', array['uuid', 'integer'],
  'the page claim keeps its signature'
);

select is(
  (
    select pg_catalog.string_agg(
      role_row.role_name || ':' || pg_catalog.has_function_privilege(
        role_row.role_name,
        'private.claim_sourcing_run_page_v2(uuid,integer)', 'EXECUTE')::text,
      ',' order by role_row.ordinal
    )
    from (values
      (1, 'provena_web'), (2, 'provena_worker'), (3, 'provena_backup'),
      (4, 'anon'), (5, 'authenticated'), (6, 'public')
    ) as role_row(ordinal, role_name)
  ),
  'provena_web:false,provena_worker:true,provena_backup:false,anon:false,authenticated:false,public:false',
  'only the worker claims a page'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sourcing_runs'::pg_catalog.regclass
      and constraint_row.conname = 'sourcing_runs_failure_code_check'
      and pg_catalog.strpos(
        pg_catalog.pg_get_constraintdef(constraint_row.oid), 'requester_inactive') > 0
      and pg_catalog.strpos(
        pg_catalog.pg_get_constraintdef(constraint_row.oid), 'role_inactive') > 0
  ),
  'the failure code check lists requester_inactive beside the codes it already had'
);

-- ---------------------------------------------------------------------------
-- Fixtures: six Roles in one Company, each with its own requesting Member.
-- 1 stays active. 2 is revoked before its first page. 3 is revoked after its
-- first page settles. 4 is revoked and its Role paused. 5 requested a Crust run.
-- 6 is revoked while its first page is left dispatched, as after a crash.
-- ---------------------------------------------------------------------------

insert into auth.users (id)
select pg_temp.fid(10 + member_number)
from pg_catalog.generate_series(1, 6) as member_number;

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name)
select pg_temp.fid(20 + member_number), pg_temp.fid(10 + member_number),
  'requester-' || member_number || '@example.test',
  'Requester ' || member_number
from pg_catalog.generate_series(1, 6) as member_number;

insert into app.companies (id, name, slug, time_zone, created_by_member_id)
values (pg_temp.fid(81), 'Requester Check Co', 'requester-check-co',
  'America/New_York', pg_temp.fid(21));

insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
select pg_temp.fid(30 + role_number), pg_temp.fid(81),
  'Requester Check Role ' || role_number, 'active'::app.role_status,
  'America/New_York', pg_temp.fid(21)
from pg_catalog.generate_series(1, 6) as role_number;

insert into app.role_brains (id, role_id)
select pg_temp.fid(40 + role_number), pg_temp.fid(30 + role_number)
from pg_catalog.generate_series(1, 6) as role_number;

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version, content_checksum,
  section_coverage_json, created_by_member_id
)
select pg_temp.fid(50 + role_number), pg_temp.fid(40 + role_number),
  1, 'human_edit'::app.brain_version_source, 1,
  'requester-check-brain-' || role_number, '{}'::jsonb, pg_temp.fid(21)
from pg_catalog.generate_series(1, 6) as role_number;

update app.role_brains as brain_row
set current_version_id = version_row.id,
  latest_approved_version_id = version_row.id
from app.role_brain_versions as version_row
where version_row.role_brain_id = brain_row.id
  and version_row.content_checksum like 'requester-check-brain-%';

insert into app.strategies (id, role_id, current_version_id, latest_approved_version_id)
select pg_temp.fid(60 + role_number), pg_temp.fid(30 + role_number),
  pg_temp.fid(70 + role_number), pg_temp.fid(70 + role_number)
from pg_catalog.generate_series(1, 6) as role_number;

-- Five versions carry a query plan, for an Exa run; the fifth is a plain
-- checklist for a Crust run.
insert into app.strategy_versions (
  id, strategy_id, version_number, source, role_brain_version_id, filters_json,
  filters_display_text, criteria_display_text, change_reason,
  created_by_member_id, prompt_text, query_plan_json
)
select pg_temp.fid(70 + role_number), pg_temp.fid(60 + role_number),
  1, 'human_edit'::app.strategy_version_source, pg_temp.fid(50 + role_number),
  '{"kind":"checklist","schemaVersion":1,"filters":{"pool":[]},"ranking":[],"sort":"stable","requirements":[{"id":"r1","kind":"employer","quantifier":"any","values":["Acme"]}],"definitions":[],"notes":{"assumptions":[],"answers":[]}}'::jsonb,
  'Employer includes Acme', 'No preferences yet', 'Synthetic requester check fixture.',
  pg_temp.fid(21),
  case when role_number <> 5 then 'Senior engineers who worked at Acme.' end,
  case when role_number <> 5 then
    '{"schemaVersion":1,"variants":[{"query":"senior engineer formerly at Acme","numResults":10},{"query":"staff engineer Acme alumni","numResults":10},{"query":"principal engineer Acme","numResults":10}]}'::jsonb
  end
from pg_catalog.generate_series(1, 6) as role_number;

-- ---------------------------------------------------------------------------
-- Requests, while every requester is still active
-- ---------------------------------------------------------------------------

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(21), pg_temp.fid(11), pg_temp.fid(31), pg_temp.fid(71),
  0, 100, null, 'requester-check-run-1', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(61), 'exa_search', null, null
) \gset active_

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(22), pg_temp.fid(12), pg_temp.fid(32), pg_temp.fid(72),
  0, 100, null, 'requester-check-run-2', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(62), 'exa_search', null, null
) \gset beforepage_

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(23), pg_temp.fid(13), pg_temp.fid(33), pg_temp.fid(73),
  0, 100, null, 'requester-check-run-3', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(63), 'exa_search', null, null
) \gset afterpage_

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(24), pg_temp.fid(14), pg_temp.fid(34), pg_temp.fid(74),
  0, 100, null, 'requester-check-run-4', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(64), 'exa_search', null, null
) \gset paused_

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(25), pg_temp.fid(15), pg_temp.fid(35), pg_temp.fid(75),
  0, 100, null, 'requester-check-run-5', pg_catalog.gen_random_uuid(), 50, 30000,
  null, current_date, pg_temp.fid(65), 'crust_search', null, null
) \gset crust_

select outcome, run_id, job_id
from private.request_sourcing_run(
  pg_temp.fid(26), pg_temp.fid(16), pg_temp.fid(36), pg_temp.fid(76),
  0, 100, null, 'requester-check-run-6', pg_catalog.gen_random_uuid(), 50, null,
  null, current_date, pg_temp.fid(66), 'exa_search', null, null
) \gset crash_

select is(
  :'active_outcome'::text || ':' || :'beforepage_outcome'::text || ':'
    || :'afterpage_outcome'::text || ':' || :'paused_outcome'::text || ':'
    || :'crust_outcome'::text || ':' || :'crash_outcome'::text,
  'created:created:created:created:created:created',
  'every requester starts a run while active'
);

-- ---------------------------------------------------------------------------
-- First pages, claimed while their requesters are active
-- ---------------------------------------------------------------------------

reset role;
set local role provena_worker;

select outcome
from private.claim_sourcing_run_page_v2(:'active_job_id'::uuid, 1)
\gset active_page1_

select outcome, claim_token, page_id
from private.claim_sourcing_run_page_v2(:'afterpage_job_id'::uuid, 1)
\gset afterpage_page1_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'afterpage_job_id'::uuid, :'afterpage_page1_claim_token'::uuid,
  :'afterpage_page1_page_id'::uuid
) \gset afterpage_dispatch1_

select outcome
from private.settle_sourcing_run_page(
  :'afterpage_job_id'::uuid, :'afterpage_page1_claim_token'::uuid,
  :'afterpage_page1_page_id'::uuid,
  'persisted', 10, null, '1', 'more_available', null, null, '[]'::jsonb, 7000, 0
) \gset afterpage_settle1_

select outcome, claim_token, page_id
from private.claim_sourcing_run_page_v2(:'crash_job_id'::uuid, 1)
\gset crash_page1_

select outcome
from private.mark_sourcing_run_page_dispatched(
  :'crash_job_id'::uuid, :'crash_page1_claim_token'::uuid,
  :'crash_page1_page_id'::uuid
) \gset crash_dispatch1_

reset role;

select is(
  :'active_page1_outcome'::text || ':' || :'afterpage_page1_outcome'::text || ':'
    || :'afterpage_settle1_outcome'::text,
  'page:page:persisted',
  'a requester who is still active is issued a page'
);

select is(
  :'crash_page1_outcome'::text || ':' || :'crash_dispatch1_outcome'::text,
  'page:dispatched',
  'a page is issued and dispatched to the provider before its requester is revoked'
);

select run_row.cost_micro_usd as crash_cost_before
from app.sourcing_runs as run_row where run_row.id = :'crash_run_id'::uuid
\gset

-- ---------------------------------------------------------------------------
-- Revocations
-- ---------------------------------------------------------------------------

set local role provena_migrator;

update app.members as member_row
set status = 'revoked'::app.member_status,
  revoked_at = pg_catalog.transaction_timestamp()
where member_row.id in (
  pg_temp.fid(22), pg_temp.fid(23), pg_temp.fid(24), pg_temp.fid(25),
  pg_temp.fid(26)
);

update app.roles as role_row
set status = 'paused'::app.role_status,
  paused_at = pg_catalog.transaction_timestamp()
where role_row.id = pg_temp.fid(34);

reset role;

-- ---------------------------------------------------------------------------
-- Revoked before the first page
-- ---------------------------------------------------------------------------

set local role provena_worker;

select outcome
from private.claim_sourcing_run_page_v2(:'beforepage_job_id'::uuid, 1)
\gset beforepage_claim_

reset role;

select is(
  :'beforepage_claim_outcome'::text, 'requester_inactive',
  'a run whose requester was revoked before its first page is refused'
);

select is(
  (select run_row.status::text || ':' || run_row.failure_code
    from app.sourcing_runs as run_row where run_row.id = :'beforepage_run_id'::uuid),
  'failed:requester_inactive',
  'the refusal settles the run failed with the requester code'
);

select is(
  (select job_row.status::text || ':' || job_row.error_code
    from app.job_runs as job_row where job_row.id = :'beforepage_job_id'::uuid),
  'failed:requester_inactive',
  'the refusal settles the job failed with the same code'
);

select is(
  (
    select (select pg_catalog.count(*) from app.sourcing_run_pages as page_row
        where page_row.sourcing_run_id = :'beforepage_run_id'::uuid)::text
      || ':' || run_row.cost_micro_usd::text
    from app.sourcing_runs as run_row where run_row.id = :'beforepage_run_id'::uuid
  ),
  '0:0',
  'the refused run issued no page and spent nothing'
);

set local role provena_worker;

select outcome
from private.claim_sourcing_run_page_v2(:'beforepage_job_id'::uuid, 1)
\gset beforepage_again_

reset role;

select is(
  :'beforepage_again_outcome'::text, 'already_settled',
  'the next claim of a settled run answers already_settled'
);

set local role provena_migrator;

select throws_ok(
  pg_catalog.format(
    'update app.sourcing_runs set failure_code = %L where id = %L',
    'not_a_failure_code', :'beforepage_run_id'),
  '23514',
  'new row for relation "sourcing_runs" violates check constraint "sourcing_runs_failure_code_check"',
  'the failure code check still refuses a code it does not list'
);

reset role;

-- ---------------------------------------------------------------------------
-- Revoked after the first page settled
-- ---------------------------------------------------------------------------

set local role provena_worker;

select outcome
from private.claim_sourcing_run_page_v2(:'afterpage_job_id'::uuid, 2)
\gset afterpage_claim2_

reset role;

select is(
  :'afterpage_claim2_outcome'::text, 'requester_inactive',
  'a requester revoked after the first page stops the second'
);

select is(
  (select run_row.status::text || ':' || run_row.failure_code
    from app.sourcing_runs as run_row where run_row.id = :'afterpage_run_id'::uuid),
  'failed:requester_inactive',
  'the run settles failed with the requester code'
);

select is(
  (
    select pg_catalog.string_agg(
      page_row.page_ordinal::text || ':' || page_row.status::text, ','
      order by page_row.page_ordinal)
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = :'afterpage_run_id'::uuid
  ),
  '1:persisted',
  'the page that settled before the revocation stays persisted and no second page exists'
);

set local role provena_worker;

select outcome
from private.claim_sourcing_run_page_v2(:'afterpage_job_id'::uuid, 2)
\gset afterpage_again_

reset role;

select is(
  :'afterpage_again_outcome'::text, 'already_settled',
  'the next claim of the stopped run answers already_settled'
);

-- ---------------------------------------------------------------------------
-- A page left dispatched by a crash, then the requester revoked
-- ---------------------------------------------------------------------------

set local role provena_worker;

select outcome
from private.claim_sourcing_run_page_v2(:'crash_job_id'::uuid, 1)
\gset crash_claim_

reset role;

select is(
  :'crash_claim_outcome'::text, 'requester_inactive',
  'the same ordinal claimed again after a revocation is refused, not re-issued'
);

select is(
  (select run_row.status::text || ':' || run_row.failure_code
    from app.sourcing_runs as run_row where run_row.id = :'crash_run_id'::uuid),
  'failed:requester_inactive',
  'the run whose page was left dispatched settles failed with the requester code'
);

select is(
  (
    select page_row.status::text || ':' || coalesce(page_row.cost_micro_usd::text, 'none')
      || ':' || run_row.cost_micro_usd::text
    from app.sourcing_run_pages as page_row
    join app.sourcing_runs as run_row on run_row.id = page_row.sourcing_run_id
    where page_row.id = :'crash_page1_page_id'::uuid
  ),
  'dispatched:none:' || :'crash_cost_before'::text,
  'the refusal neither charges nor marks the dispatched page, and the run''s cost is unchanged'
);

-- ---------------------------------------------------------------------------
-- The Role is checked first
-- ---------------------------------------------------------------------------

set local role provena_worker;

select outcome
from private.claim_sourcing_run_page_v2(:'paused_job_id'::uuid, 1)
\gset paused_claim_

reset role;

select is(
  :'paused_claim_outcome'::text, 'role_inactive',
  'a paused Role is reported as role_inactive before the requester is looked at'
);

select is(
  (select run_row.status::text || ':' || run_row.failure_code
    from app.sourcing_runs as run_row where run_row.id = :'paused_run_id'::uuid),
  'failed:role_inactive',
  'the run of a paused Role keeps the Role code'
);

-- ---------------------------------------------------------------------------
-- A Crust run is stopped too
-- ---------------------------------------------------------------------------

set local role provena_worker;

select outcome
from private.claim_sourcing_run_page_v2(:'crust_job_id'::uuid, 1)
\gset crust_claim_

reset role;

select is(
  :'crust_claim_outcome'::text, 'requester_inactive',
  'a crust_search run whose requester was revoked is refused too'
);

select is(
  (select run_row.source::text || ':' || run_row.status::text || ':' || run_row.failure_code
    from app.sourcing_runs as run_row where run_row.id = :'crust_run_id'::uuid),
  'crust_search:failed:requester_inactive',
  'the Crust run settles failed with the requester code'
);

-- ---------------------------------------------------------------------------
-- The run of an active requester is untouched
-- ---------------------------------------------------------------------------

select is(
  (select run_row.status::text || ':' || coalesce(run_row.failure_code, 'none')
    from app.sourcing_runs as run_row where run_row.id = :'active_run_id'::uuid),
  'running:none',
  'revoking other Members leaves the run of an active requester running'
);

set local role provena_worker;

select outcome
from private.claim_sourcing_run_page_v2(:'active_job_id'::uuid, 1)
\gset active_again_

reset role;

select is(
  :'active_again_outcome'::text, 'page',
  'an active requester''s claimed page is returned again, not refused'
);

select * from finish();
rollback;
