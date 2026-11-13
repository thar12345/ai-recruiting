begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-572. A search spends the provider's money for as long as its pages are
-- claimed, and a claim checked the Role and Company but not the Member who
-- asked for the run. A Member revoked after requesting a search kept spending
-- until the run ended.
--
-- claim_sourcing_run_page_v2 now refuses a page whose run was requested by a
-- Member who is no longer active. Like an inactive Role, it settles the run and
-- its job failed in the same transaction, so the next claim answers
-- already_settled and no page is ever issued. The Role check comes first, so an
-- inactive Role keeps answering role_inactive. The check is a plain read: a
-- revocation that commits while a page is in flight is caught by the next
-- claim, the same moment a revocation before the page is claimed would be.
--
-- The definition is derived from the one the database holds, and the patch
-- refuses to run unless its marker occurs exactly once, so a changed definition
-- fails the migration instead of being half-patched.

alter table app.sourcing_runs
  drop constraint sourcing_runs_failure_code_check,
  add constraint sourcing_runs_failure_code_check check (
    failure_code is null or failure_code in (
      'configuration_unavailable', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_not_entitled',
      'provider_rate_limited', 'provider_invalid_request',
      'provider_unavailable', 'provider_timeout', 'provider_response_invalid',
      'sourcing_search_outcome_unknown', 'sourcing_run_spec_invalid',
      'workflow_retries_exhausted', 'role_inactive',
      'sourcing_scoring_incomplete', 'requester_inactive'
    )
  );

do $patch_requester_inactive$
declare
  definition text;
  marker constant text := $m$    return query select 'role_inactive'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;
$m$;
  replacement constant text := marker || $r$
  if not exists (
    select 1 from app.members as requester_row
    where requester_row.id = run_record.requested_by_member_id
      and requester_row.status = 'active'::app.member_status
  ) then
    if job_record.status in ('pending'::app.work_status, 'processing'::app.work_status)
      and run_record.status in ('queued'::app.run_status, 'running'::app.run_status)
    then
      perform private.settle_sourcing_run_failed(
        job_record.id, run_record.id, 'requester_inactive', run_record.credits_used_milli
      );
    end if;
    return query select 'requester_inactive'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer,
      null::bigint, null::integer, null::jsonb;
    return;
  end if;
$r$;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.claim_sourcing_run_page_v2(uuid, integer)'::pg_catalog.regprocedure)
  into strict definition;
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
    / pg_catalog.length(marker);
  if occurrences <> 1 then
    raise exception 'Unexpected definition of private.claim_sourcing_run_page_v2: found % occurrences of the marker.',
      occurrences;
  end if;
  execute pg_catalog.replace(definition, marker, replacement);
end
$patch_requester_inactive$;

comment on function private.claim_sourcing_run_page_v2(uuid, integer) is
  'PRO-481, PRO-485, PRO-572: claim_sourcing_run_page for either source. An exa_search page is one query variant (variant_index, query_variant), numbered from the previous page''s variant (cursor_in) or the run''s starting variant and kept as the page''s cursor_in. It stops with pool_exhausted once the previous page reported provider_exhausted, then with credit_cap when spend so far plus the variant''s projected price (7000 + max(0, numResults - 10) * 1000 micro-dollars) would pass the run''s cap and with page_cap past the run''s variant cap, and returns remaining_cost_micro_usd; its provider effect is recorded under provider_effect:exa. A stop on an Exa run also returns the pinned spec in spec_json. It refuses an inactive Role or Company with role_inactive, then a run whose requesting Member is no longer active with requester_inactive, and settles the run and its job failed with that code.';

revoke all privileges on function private.claim_sourcing_run_page_v2(uuid, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant execute on function private.claim_sourcing_run_page_v2(uuid, integer)
to provena_worker;

do $check$
begin
  if pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.claim_sourcing_run_page_v2(uuid, integer)'::pg_catalog.regprocedure),
    'requester_inactive') = 0
  then
    raise exception 'claim_sourcing_run_page_v2 does not refuse an inactive requester';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sourcing_runs'::pg_catalog.regclass
      and constraint_row.conname = 'sourcing_runs_failure_code_check'
      and pg_catalog.strpos(
        pg_catalog.pg_get_constraintdef(constraint_row.oid), 'requester_inactive') > 0
  ) then
    raise exception 'sourcing_runs_failure_code_check does not accept requester_inactive';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113120000', '20261101021046', null);

reset search_path;
reset role;

commit;
