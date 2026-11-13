begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-583. The agent's sourcing read tools. Three web-only reads, none of them
-- a table: the Role's sourcing runs as candidate packs with their requirements,
-- the person behind each candidate of one run, and a bounded text view of a
-- Role's Brain, its Company's Brain and its job description. A pack is a
-- sourcing run: there is no pack table and no copy of a run's results, so the
-- counts here and the rows the Sourcing tab pages through come from the same
-- predicate. Every door checks the active Member pair and an active Company,
-- and returns a closed outcome.
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.sourcing_runs') is null
    or pg_catalog.to_regclass('app.sourcing_run_results') is null
    or pg_catalog.to_regclass('app.strategies') is null
    or pg_catalog.to_regclass('app.strategy_versions') is null
    or pg_catalog.to_regclass('app.candidate_evaluations') is null
    or pg_catalog.to_regclass('app.job_description_versions') is null
    or pg_catalog.to_regclass('app.role_brains') is null
    or pg_catalog.to_regclass('app.role_brain_items') is null
    or pg_catalog.to_regclass('app.company_brains') is null
    or pg_catalog.to_regclass('app.company_brain_items') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regprocedure('private.sourcing_run_evaluation_completeness(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.sourcing_duplicate_decided_before_found(uuid,uuid,text,text,timestamptz)') is null then
    raise exception 'PRO-583: the agent sourcing read doors need the sourcing, Brain and job description tables and the run helpers.';
  end if;
end
$check$;

-- The Role's search runs as packs, newest first. With a run id, only that
-- run, and its requirements: id, label and whether the requirement tests a
-- protected attribute (estimated age, years since graduation or inferred
-- gender), anywhere in its rule tree, so a caller can keep it out of a model's
-- view. Counts are the Sourcing results page's own: a banded row that is not
-- filtered and not a duplicate decided before the run found the person.
create function private.load_agent_sourcing_packs(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_limit integer
)
returns table (
  outcome text,
  total_count integer,
  packs_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  pack_total integer;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_limit is null or p_limit not between 1 and 20
  then
    return query select 'invalid_request'::text, null::integer, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::integer, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'role_not_found'::text, null::integer, null::jsonb;
    return;
  end if;

  select pg_catalog.count(*)::integer
  into pack_total
  from app.sourcing_runs as run_row
  join app.strategy_versions as version_row
    on version_row.id = run_row.strategy_version_id
  where run_row.role_id = p_role_id
    and private.is_search_run_source(run_row.source)
    and run_row.status <> 'cancelled'::app.run_status
    and version_row.filters_json ->> 'kind' = 'checklist'
    and version_row.filters_json ->> 'schemaVersion' in ('1', '2')
    and (p_run_id is null or run_row.id = p_run_id);

  if p_run_id is not null and pack_total = 0 then
    return query select 'run_not_found'::text, null::integer, null::jsonb;
    return;
  end if;

  return query
  select 'loaded'::text, pack_total,
    coalesce(
      pg_catalog.jsonb_agg(page_row.pack_json order by page_row.run_number desc),
      '[]'::jsonb)
  from (
    select run_row.run_number,
      pg_catalog.jsonb_build_object(
        'runId', run_row.id,
        'strategyId', run_row.strategy_id,
        'threadNumber', strategy_row.thread_number,
        'strategyVersionId', run_row.strategy_version_id,
        'runNumber', run_row.run_number,
        'source', run_row.source::pg_catalog.text,
        'status', run_row.status::pg_catalog.text,
        'readable',
          run_row.status in ('completed'::app.run_status, 'evaluating'::app.run_status)
          or (run_row.status = 'failed'::app.run_status
            and run_row.failure_code = 'sourcing_scoring_incomplete'),
        'createdAt', run_row.created_at,
        'matchCount', counts.match_count,
        'nearMissCount', counts.near_miss_count,
        'requirements', case when p_run_id is null then null else (
          select coalesce(
            pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'id', requirement.item ->> 'id',
                'label', requirement.item ->> 'label',
                'protected', pg_catalog.jsonb_path_exists(
                  requirement.item,
                  '$.rule.** ? (@.kind == "estimated_age" || @.kind == "years_since_graduation" || @.kind == "inferred_gender")',
                  '{}'::jsonb,
                  true)
              ) order by requirement.item_position),
            '[]'::jsonb)
          from pg_catalog.jsonb_array_elements(
            version_row.filters_json -> 'requirements')
            with ordinality as requirement(item, item_position)
          where pg_catalog.jsonb_typeof(requirement.item) = 'object'
        ) end
      ) as pack_json
    from app.sourcing_runs as run_row
    join app.strategies as strategy_row
      on strategy_row.id = run_row.strategy_id
      and strategy_row.role_id = run_row.role_id
    join app.strategy_versions as version_row
      on version_row.id = run_row.strategy_version_id
    cross join lateral (
      select
        pg_catalog.count(*) filter (where result_row.band = 'match')::integer as match_count,
        pg_catalog.count(*) filter (where result_row.band = 'near_miss')::integer as near_miss_count
      from app.sourcing_run_results as result_row
      where result_row.sourcing_run_id = run_row.id
        and result_row.eligibility <> 'filtered'
        and not private.sourcing_duplicate_decided_before_found(
          result_row.role_id, result_row.person_id, result_row.eligibility,
          result_row.exclusion_reason, result_row.created_at)
    ) as counts
    where run_row.role_id = p_role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status <> 'cancelled'::app.run_status
      and version_row.filters_json ->> 'kind' = 'checklist'
      and version_row.filters_json ->> 'schemaVersion' in ('1', '2')
      and (p_run_id is null or run_row.id = p_run_id)
    order by run_row.run_number desc
    limit case when p_run_id is null then p_limit else 1 end
  ) as page_row;
end
$function$;

revoke all privileges on function private.load_agent_sourcing_packs(uuid, uuid, uuid, uuid, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_agent_sourcing_packs(uuid, uuid, uuid, uuid, integer)
to provena_web;

comment on function private.load_agent_sourcing_packs(uuid, uuid, uuid, uuid, integer) is
  'PRO-583. The Role''s checklist search runs (crust_search, exa_search; never a cancelled run or an import) as packs, newest run first, at most p_limit (1 to 20), with total_count of all of them. Each pack: runId, strategyId (the thread), threadNumber, strategyVersionId, runNumber, source, status, readable (the Sourcing results page can read the run), createdAt and the run''s Match and Near-miss counts by the results page''s own predicate. With p_run_id only that run, plus its requirements [{id, label, protected}] in spec order, protected being true when the rule tree holds estimated_age, years_since_graduation or inferred_gender. Outcomes: loaded, actor_forbidden, role_not_found (also an archived Company), run_not_found, invalid_request. Active-Member-pair checked. Web only.';

-- The person, band and stored evidence of up to 100 candidates of one run, so
-- an agent tool can name the people a result concerns and read one candidate's
-- per-requirement verdicts. Only a row the results page lists (a Match or Near
-- miss that is not filtered and not a decided duplicate) is returned, and its
-- evidence only once the row is completely scored, as the page shows it. The
-- leading row marks a successful read, so a request that matches no row is told
-- apart from one the database could not answer.
create function private.load_agent_sourcing_results(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[]
)
returns table (
  outcome text,
  result_id uuid,
  person_id uuid,
  band text,
  checklist_evidence jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_run_id is null or p_result_ids is null
    or pg_catalog.cardinality(p_result_ids) not between 1 and 100
    or pg_catalog.array_position(p_result_ids, null::uuid) is not null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.sourcing_runs as run_row
    where run_row.id = p_run_id
      and run_row.role_id = p_role_id
      and private.is_search_run_source(run_row.source)
      and run_row.status <> 'cancelled'::app.run_status
  ) then
    return query select 'run_not_found'::text, null::uuid, null::uuid,
      null::text, null::jsonb;
    return;
  end if;

  return query select 'loaded'::text, null::uuid, null::uuid, null::text,
    null::jsonb;

  return query
  select 'loaded'::text, result_row.id, result_row.person_id, result_row.band,
    evaluation.checklist_evidence_json
  from app.sourcing_run_results as result_row
  left join private.sourcing_run_evaluation_completeness(p_run_id, null::uuid)
    as completeness on completeness.result_id = result_row.id
  left join lateral (
    select evaluation_row.checklist_evidence_json
    from app.candidate_evaluations as evaluation_row
    where evaluation_row.sourcing_run_result_id = result_row.id
      and evaluation_row.strategy_version_id = result_row.strategy_version_id
      and result_row.eligibility = 'eligible'
      and coalesce(completeness.complete, false)
    order by evaluation_row.id
    limit 1
  ) as evaluation on true
  where result_row.sourcing_run_id = p_run_id
    and result_row.role_id = p_role_id
    and result_row.id = any (p_result_ids)
    and result_row.band in ('match', 'near_miss')
    and result_row.eligibility <> 'filtered'
    and not private.sourcing_duplicate_decided_before_found(
      result_row.role_id, result_row.person_id, result_row.eligibility,
      result_row.exclusion_reason, result_row.created_at)
  order by result_row.match_rank, result_row.id;
end
$function$;

revoke all privileges on function private.load_agent_sourcing_results(uuid, uuid, uuid, uuid, uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_agent_sourcing_results(uuid, uuid, uuid, uuid, uuid[])
to provena_web;

comment on function private.load_agent_sourcing_results(uuid, uuid, uuid, uuid, uuid[]) is
  'PRO-583. For 1 to 100 results of one search run of the Role: result_id, person_id, band and the stored checklist evidence, for each that the Sourcing results page lists (a Match or Near miss that is not filtered and not a duplicate decided before the run found the person) in match rank order. The evidence is null until the row is completely scored, as the page shows it. A result id of another run or Role is absent. The first row is a loaded marker with null columns. Outcomes: loaded, actor_forbidden, role_not_found (also an archived Company), run_not_found (also a cancelled run or an import), invalid_request. Active-Member-pair checked. Web only.';

-- A Role's context as bounded text: its Role Brain (the latest approved
-- version, else the current one), its Company's Brain and its current job
-- description, at most 80 items a Brain. Item text is read to 856 characters
-- and the job description to 8,256: 256 past the 600 and 8,000 a model reads,
-- so the caller masks personal data on text that runs past its own cut, and
-- only then cuts, and an address or number that straddles the cut is masked
-- whole. Each item and the job description say whether the door itself cut
-- them. Lengths count code points, as left() and char_length() do. It leaves
-- out everything that identifies a person or a source: no transcript line or
-- speaker, no evidence excerpt, no source URL, no hiring manager and no
-- scheduling link.
create function private.load_agent_role_brief(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  brief_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  return query
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'roleId', role_row.id,
      'roleTitle', role_row.title,
      'roleStatus', role_row.status::pg_catalog.text,
      'companyId', company_row.id,
      'companyName', company_row.name,
      'companySlug', company_row.slug::pg_catalog.text,
      'roleBrain', pg_catalog.jsonb_build_object(
        'state', case
          when role_brain_row.id is null or role_brain_row.current_version_id is null
            then 'absent'
          when role_brain_row.latest_approved_version_id is null then 'not_approved'
          when role_brain_row.latest_approved_version_id = role_brain_row.current_version_id
            then 'approved'
          else 'changed_since_approval' end,
        'versionId', role_brain_version.id,
        'versionNumber', role_brain_version.version_number,
        'itemCount', coalesce(role_brain_items.item_count, 0),
        'items', coalesce(role_brain_items.items_json, '[]'::jsonb)),
      'companyBrain', pg_catalog.jsonb_build_object(
        'versionId', company_brain_version.id,
        'versionNumber', company_brain_version.version_number,
        'itemCount', coalesce(company_brain_items.item_count, 0),
        'items', coalesce(company_brain_items.items_json, '[]'::jsonb)),
      'jobDescription', case when job_description.id is null then null
        else pg_catalog.jsonb_build_object(
          'versionId', job_description.id,
          'sourceKind', job_description.source_kind,
          'fetchStatus', job_description.fetch_status::pg_catalog.text,
          'characterCount', pg_catalog.char_length(
            coalesce(job_description.effective_text, '')),
          'text', pg_catalog.left(job_description.effective_text, 8256),
          'truncated', pg_catalog.char_length(
            coalesce(job_description.effective_text, '')) > 8256) end)
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  left join app.role_brains as role_brain_row on role_brain_row.role_id = role_row.id
  left join app.role_brain_versions as role_brain_version
    on role_brain_version.id = coalesce(
      role_brain_row.latest_approved_version_id, role_brain_row.current_version_id)
    and role_brain_version.role_brain_id = role_brain_row.id
  left join lateral (
    select pg_catalog.count(*)::integer as item_count,
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'section', item_row.section,
          'ordinal', item_row.ordinal,
          'text', pg_catalog.left(item_row.display_text, 856),
          'truncated', pg_catalog.char_length(item_row.display_text) > 856)
        order by item_row.item_position)
        filter (where item_row.item_position <= 80) as items_json
    from (
      select role_item.section, role_item.ordinal, role_item.display_text,
        pg_catalog.row_number() over (
          order by pg_catalog.array_position(
              array['must_have', 'nice_to_have', 'anti_pattern', 'target_company',
                'target_background', 'salary_band', 'location_rule', 'seniority',
                'selling_point'], role_item.section),
            role_item.section, role_item.ordinal) as item_position
      from app.role_brain_items as role_item
      where role_item.role_brain_version_id = role_brain_version.id
    ) as item_row
  ) as role_brain_items on true
  left join app.company_brains as company_brain_row
    on company_brain_row.company_id = company_row.id
  left join app.company_brain_versions as company_brain_version
    on company_brain_version.id = company_brain_row.current_version_id
    and company_brain_version.company_brain_id = company_brain_row.id
  left join lateral (
    select pg_catalog.count(*)::integer as item_count,
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'section', item_row.section,
          'ordinal', item_row.ordinal,
          'text', pg_catalog.left(item_row.display_text, 856),
          'truncated', pg_catalog.char_length(item_row.display_text) > 856)
        order by item_row.item_position)
        filter (where item_row.item_position <= 80) as items_json
    from (
      select company_item.section, company_item.ordinal, company_item.display_text,
        pg_catalog.row_number() over (
          order by pg_catalog.array_position(
              array['what_they_do', 'customers_and_business_model', 'competitor',
                'technology_and_engineering', 'stage_and_funding',
                'growth_and_momentum', 'founders_and_team', 'selling_point',
                'talent_source'], company_item.section),
            company_item.section, company_item.ordinal) as item_position
      from app.company_brain_items as company_item
      where company_item.company_brain_version_id = company_brain_version.id
    ) as item_row
  ) as company_brain_items on true
  left join app.job_description_versions as job_description
    on job_description.id = role_row.current_job_description_id
    and job_description.role_id = role_row.id
  where role_row.id = p_role_id
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;

  if not found then
    return query select 'role_not_found'::text, null::jsonb;
  end if;
end
$function$;

revoke all privileges on function private.load_agent_role_brief(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function private.load_agent_role_brief(uuid, uuid, uuid)
to provena_web;

comment on function private.load_agent_role_brief(uuid, uuid, uuid) is
  'PRO-583. A Role''s context as bounded text for an agent tool: role and Company names, the Role Brain (state absent, not_approved, approved or changed_since_approval; the latest approved version''s items, else the current one''s), the Company Brain''s current items (each at most 80 items, in the Brain''s section order) and the current job description. Item text is read to 856 characters and the job description to 8,256, a margin past the 600 and 8,000 the model reads, so the caller masks personal data before it cuts; truncated says the door itself cut that text, and characterCount is the job description''s full length. It returns no transcript line, speaker, evidence excerpt, source URL, hiring manager or scheduling link. Outcomes: loaded, actor_forbidden, role_not_found (also an archived Company), invalid_request. Active-Member-pair checked. Web only.';
do $check$
declare
  doors constant text[] := array[
    'private.load_agent_sourcing_packs(uuid,uuid,uuid,uuid,integer)',
    'private.load_agent_sourcing_results(uuid,uuid,uuid,uuid,uuid[])',
    'private.load_agent_role_brief(uuid,uuid,uuid)'];
  door text;
begin
  foreach door in array doors loop
    if pg_catalog.to_regprocedure(door) is null
      or not pg_catalog.has_function_privilege('provena_web', door, 'execute')
      or pg_catalog.has_function_privilege('provena_worker', door, 'execute')
      or pg_catalog.has_function_privilege('provena_backup', door, 'execute')
      or pg_catalog.has_function_privilege('authenticated', door, 'execute')
      or pg_catalog.has_function_privilege('anon', door, 'execute')
      or pg_catalog.has_function_privilege('provena_release_operator', door, 'execute')
    then
      raise exception 'PRO-583: % must execute for the web runtime only.', door;
    end if;
  end loop;
end
$check$;

-- The three reads are web only and nothing deployed calls them, so the ledger
-- floor stays; the web minimum moves in the build that offers the tools.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113230700', '20261101021046', null);

reset search_path;
reset role;

commit;
