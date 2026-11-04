-- PRO-491. The chat shows the LinkedIn imports of the chat it is in. The
-- existing read, load_linkedin_imports, returns the Role's ten newest imports
-- whatever chat they belong to, so a Role with many imports in other chats
-- hides this chat's older ones, and it does not say why a run failed. This read
-- is scoped to one chat before it takes the newest ten, and it carries each
-- run's failure code, which tells an import whose judging ran out
-- (sourcing_scoring_incomplete, whose candidates are still readable) from one
-- that failed outright. The old read is kept for builds that still call it.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.load_linkedin_imports_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_strategy_id uuid
)
returns table (outcome text, imports_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  imports_value jsonb;
begin
  if not exists (
    select 1 from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  if p_role_id is null or not exists (
    select 1 from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  if p_strategy_id is null or not exists (
    select 1 from app.strategies as strategy_row
    where strategy_row.id = p_strategy_id
      and strategy_row.role_id = p_role_id
  ) then
    return query select 'thread_not_found'::text, null::jsonb;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(newest.import_json order by newest.created_at desc),
    '[]'::jsonb)
  into imports_value
  from (
    select import_row.created_at,
      pg_catalog.jsonb_build_object(
        'importId', import_row.id,
        'status', import_row.status,
        'rowCount', import_row.row_count,
        'succeededRowCount', import_row.succeeded_row_count,
        'failedRowCount', import_row.failed_row_count,
        'createdAt', import_row.created_at,
        'completedAt', import_row.completed_at,
        'importedByName', nullif(pg_catalog.btrim(requester.display_name), ''),
        'runId', run_row.id,
        'runNumber', run_row.run_number,
        'runStatus', run_row.status,
        'failureCode', run_row.failure_code,
        'strategyId', run_row.strategy_id,
        'rows', (
          select coalesce(pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'rowNumber', line.row_number,
              'linkedinUrl', line.normalized_json ->> 'linkedinUrl',
              'status', line.status,
              'outcome', case
                when line.status = 'pending'::app.work_status then 'pending'
                when line.status = 'processing'::app.work_status then 'processing'
                else coalesce(line.normalized_json ->> 'outcome', 'failed') end,
              'errorCode', line.error_code,
              'fullName', person.full_name,
              'headline', person.current_headline,
              'resultId', result_row.id,
              'eligibility', result_row.eligibility,
              'exclusionReason', result_row.exclusion_reason,
              'band', result_row.band,
              'reviewDisposition', result_row.review_disposition,
              'candidacyId', coalesce(line.candidacy_id, result_row.candidacy_id),
              'candidacyState', candidacy.current_pipeline_state
            ) order by line.row_number), '[]'::jsonb)
          from app.import_rows as line
          left join app.people as person on person.id = line.person_id
          left join app.sourcing_run_results as result_row
            on result_row.sourcing_run_id = run_row.id
            and result_row.provider_rank = line.row_number
          left join app.candidacies as candidacy
            on candidacy.id = coalesce(line.candidacy_id, result_row.candidacy_id)
          where line.import_id = import_row.id
        )
      ) as import_json
    from app.imports as import_row
    join app.sourcing_runs as run_row on run_row.source_import_id = import_row.id
    join app.members as requester on requester.id = import_row.created_by_member_id
    where import_row.role_id = p_role_id
      and import_row.type = 'linkedin_urls'
      and run_row.strategy_id = p_strategy_id
    order by import_row.created_at desc, import_row.id desc
    limit 10
  ) as newest;

  return query select 'loaded'::text, imports_value;
end
$function$;

revoke all privileges on function private.load_linkedin_imports_v2(uuid, uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_linkedin_imports_v2(uuid, uuid, uuid, uuid)
to provena_web;

comment on function private.load_linkedin_imports_v2(uuid, uuid, uuid, uuid) is
  'PRO-491. One chat''s ten newest LinkedIn imports with every URL''s outcome, as imports_json in the keys load_linkedin_imports returns plus failureCode, the run''s failure code (null unless the run failed). The chat is taken before the limit, so another chat''s imports never displace this one''s. Outcomes: loaded, actor_forbidden, role_not_found, thread_not_found (an unknown chat or one of another Role). Active-Member-pair checked and the Role''s Company must be active; web runtime only.';

do $check$
begin
  if pg_catalog.to_regprocedure('private.load_linkedin_imports_v2(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_linkedin_imports(uuid,uuid,uuid)') is null
  then
    raise exception 'PRO-491: the by-chat imports read was not created beside the Role-wide one';
  end if;
end
$check$;

-- Only the web reads this door. The ledger floor stays at the previous head's:
-- an older worker never calls it, and the web floor is raised in the build that
-- does.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261031090000', '20261031000300', null);

reset search_path;
reset role;

commit;
