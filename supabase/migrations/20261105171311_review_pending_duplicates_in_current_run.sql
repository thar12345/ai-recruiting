begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-501: a person an earlier run surfaced is decided from the run that
-- finds them again.
--
-- A run that finds a person who already has a Candidacy on the Role writes a
-- duplicate row (eligibility 'duplicate', exclusion_reason
-- 'existing_candidacy') with no Candidacy of its own. Until now that row only
-- said "Also in Run N", so a Member had to go back to the earlier run to
-- decide the person.
--
-- 1. private.load_sourcing_duplicate_decision_rows names, for each duplicate
--    row of a run whose Candidacy is still undecided, the row the decision is
--    made on: the Candidacy's eligible pending or skipped row on a kept,
--    unsuperseded search or import run of the Role. The web reads that row's
--    review facets through private.load_sourcing_run_review_facets and posts
--    the decision to it, so approve_reviewed_candidate and
--    reject_reviewed_candidate keep every fence they already apply
--    (suppression, Role and Brain state, completeness, lock version). Once
--    the Candidacy is decided, the door names the row the decision was
--    recorded on instead, so the card reads that stored decision. The door
--    decides nothing and writes nothing.
-- 2. The results page no longer lists a duplicate row whose Candidacy was
--    already decided when the run found the person, and the run's Match and
--    Near-miss counts no longer count one: there was nothing left to do with
--    them in this run. A Candidacy decided after the run found the person,
--    from this run's card or elsewhere, stays listed with its decision, so a
--    card does not vanish under the Member who just decided it.
--
-- The page keeps its signature and row shape, and the new door is a web-only
-- read nothing deployed calls, so the ledger floor stays at the previous head
-- row's. The web build that calls the door raises its own minimum in
-- packages/database/src/schema-compatibility.ts.
-- ---------------------------------------------------------------------------

-- A Candidacy that left surfaced with no approval or rejection recorded since
-- the row was written was decided before the run found the person: either by
-- a review decision made earlier, or by a path that records none.
create function private.sourcing_duplicate_decided_before_found(
  p_role_id uuid,
  p_person_id uuid,
  p_eligibility text,
  p_exclusion_reason text,
  p_found_at timestamptz
)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select p_eligibility = 'duplicate'
    and p_exclusion_reason = 'existing_candidacy'
    and exists (
      select 1
      from app.candidacies as decided
      where decided.role_id = p_role_id
        and decided.person_id = p_person_id
        and decided.current_pipeline_state
          <> 'surfaced'::app.candidate_pipeline_state
        and not exists (
          select 1
          from app.review_actions as later
          where later.candidacy_id = decided.id
            and later.action in ('approve', 'reject')
            and later.occurred_at >= p_found_at
        )
    );
$function$;

comment on function private.sourcing_duplicate_decided_before_found(uuid, uuid, text, text, timestamptz) is
  'PRO-501. Internal predicate. True for a duplicate result (existing_candidacy) whose person''s Candidacy on the Role had already left surfaced (approved or rejected) when the result was written at p_found_at, so the results page neither lists nor counts it. A Candidacy approved or rejected at or after p_found_at reads false. No runtime role can execute it.';

revoke all privileges on function private.sourcing_duplicate_decided_before_found(uuid, uuid, text, text, timestamptz)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

create function private.load_sourcing_duplicate_decision_rows(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[]
)
returns table (outcome text, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_run_id is null or p_result_ids is null
    or pg_catalog.cardinality(p_result_ids) > 100
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  if not exists (
    select 1 from app.members m where m.id = p_actor_member_id
      and m.auth_user_id = p_actor_auth_user_id
      and m.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.roles r join app.companies c on c.id = r.company_id
    where r.id = p_role_id and c.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.sourcing_runs sr
    where sr.id = p_run_id and sr.role_id = p_role_id
      and (private.is_search_run_source(sr.source)
        or sr.source = 'linkedin_url_import'::app.run_source)
  ) then
    return query select 'run_not_found'::text, null::jsonb;
    return;
  end if;

  -- The leading row marks a successful read, so a request that matches no
  -- duplicate is told apart from one the database could not answer.
  return query select 'loaded'::text, null::jsonb;

  return query
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'resultId', rr.id,
      'decisionRunId', target.run_id,
      'decisionResultId', target.result_id)
  from app.sourcing_run_results rr
  join app.candidacies ca
    on ca.role_id = rr.role_id and ca.person_id = rr.person_id
  cross join lateral (
    -- An undecided Candidacy: its row a decision is accepted on. A run a
    -- continuation or a rescore superseded hands its rows to its child, and a
    -- stopped search keeps rows nobody can open, so neither is named. When
    -- more than one row qualifies the newest run's is taken. Whether that row
    -- can be decided right now is the review facets' answer, not this door's.
    (select live.id as result_id, live_run.id as run_id
    from app.sourcing_run_results live
    join app.sourcing_runs live_run
      on live_run.id = live.sourcing_run_id and live_run.role_id = live.role_id
    where ca.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
      and live.candidacy_id = ca.id
      and live.role_id = p_role_id
      and live.sourcing_run_id <> p_run_id
      and live.eligibility = 'eligible'
      and live.review_disposition in ('pending', 'skipped')
      and (private.is_search_run_source(live_run.source)
        or live_run.source = 'linkedin_url_import'::app.run_source)
      and live_run.status <> 'cancelled'::app.run_status
      and not exists (
        select 1 from app.sourcing_runs child
        where child.parent_run_id = live_run.id
          and child.status = 'completed'::app.run_status)
    order by live_run.created_at desc, live_run.id desc, live.id
    limit 1)
    union all
    -- A Candidacy decided after this run found the person, which the results
    -- page still lists: the row its latest decision was recorded on.
    (select decided_row.id as result_id, decided_run.id as run_id
    from app.review_actions decision
    join app.sourcing_run_results decided_row
      on decided_row.id = decision.sourcing_run_result_id
      and decided_row.candidacy_id = ca.id
    join app.sourcing_runs decided_run
      on decided_run.id = decided_row.sourcing_run_id
      and decided_run.role_id = decided_row.role_id
    where ca.current_pipeline_state <> 'surfaced'::app.candidate_pipeline_state
      and decision.candidacy_id = ca.id
      and decision.action in ('approve', 'reject')
      and decision.occurred_at >= rr.created_at
      and decided_row.role_id = p_role_id
      and decided_row.sourcing_run_id <> p_run_id
      and (private.is_search_run_source(decided_run.source)
        or decided_run.source = 'linkedin_url_import'::app.run_source)
    order by decision.occurred_at desc, decision.id
    limit 1)
  ) target
  where rr.sourcing_run_id = p_run_id and rr.role_id = p_role_id
    and rr.id = any (p_result_ids)
    and rr.eligibility = 'duplicate'
    and rr.exclusion_reason = 'existing_candidacy'
  order by rr.match_rank, rr.id;
end
$function$;

revoke all privileges on function private.load_sourcing_duplicate_decision_rows(uuid, uuid, uuid, uuid, uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_duplicate_decision_rows(uuid, uuid, uuid, uuid, uuid[])
to provena_web;

comment on function private.load_sourcing_duplicate_decision_rows(uuid, uuid, uuid, uuid, uuid[]) is
  'PRO-501. For at most 100 results of one run, each duplicate (existing_candidacy) row with the run and result of another search or import run of the Role its person is decided on. While the Candidacy is surfaced that is its eligible pending or skipped row on a kept, unsuperseded run, the newest run''s first; once it was approved or rejected at or after the duplicate was written, the row that latest decision was recorded on. A duplicate with no such row is absent. Active-Member-pair, active-Company Role and run-source checked like private.load_sourcing_run_review_facets. The first row is the loaded marker with a null row_json. It reads no suppression, Role, Brain or completeness state: the caller reads the named row''s review facets for those. Web only.';

do $patch_results_page$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      -- A duplicate whose Candidacy was decided before it was found is not
      -- listed.
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $marker$      and rr.eligibility<>'filtered'
  ), company_groups as ($marker$,
        $replacement$      and rr.eligibility<>'filtered'
      and not private.sourcing_duplicate_decided_before_found(
        rr.role_id,rr.person_id,rr.eligibility,rr.exclusion_reason,rr.created_at)
  ), company_groups as ($replacement$,
        1),
      -- Nor counted among the run's Matches and Near misses.
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $marker$    pg_catalog.count(*) filter (where rr.band='match')::integer as match_count,
    pg_catalog.count(*) filter (where rr.band='near_miss')::integer as near_miss_count,$marker$,
        $replacement$    pg_catalog.count(*) filter (where rr.band='match'
      and not private.sourcing_duplicate_decided_before_found(
        rr.role_id,rr.person_id,rr.eligibility,rr.exclusion_reason,rr.created_at))::integer as match_count,
    pg_catalog.count(*) filter (where rr.band='near_miss'
      and not private.sourcing_duplicate_decided_before_found(
        rr.role_id,rr.person_id,rr.eligibility,rr.exclusion_reason,rr.created_at))::integer as near_miss_count,$replacement$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker %.',
        patch.signature, occurrences, patch.marker;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$patch_results_page$;

comment on function private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text) is
  'PRO-326. Reads one thread''s run: its newest completed, evaluating or scoring-incomplete run by default, or the named run when it belongs to the thread (run_not_found otherwise). A null thread is thread_required; an id that is not this Role''s is thread_not_found. PRO-327: each duplicate row (existing_candidacy) carries alsoIn, the thread and run that opened the Role''s Candidacy for that person and its shared decision, read for the selected page only. PRO-501: a duplicate row whose Candidacy was already approved or rejected when the run found the person is neither listed nor counted among the run''s Matches and Near misses; one decided later stays listed with its decision.';

do $check$
declare
  door constant text := 'private.load_sourcing_duplicate_decision_rows(uuid,uuid,uuid,uuid,uuid[])';
  helper constant text := 'private.sourcing_duplicate_decided_before_found(uuid,uuid,text,text,timestamptz)';
  page constant text := 'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid,text)';
begin
  if pg_catalog.to_regprocedure(door) is null
    or pg_catalog.to_regprocedure(helper) is null
    or pg_catalog.to_regprocedure(page) is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
    or pg_catalog.to_regclass('app.sourcing_run_results_candidacy_idx') is null
    or pg_catalog.to_regclass('app.candidacies_role_person_key') is null
    or pg_catalog.to_regclass('app.review_actions_candidacy_idx') is null
  then
    raise exception 'PRO-501: an object this migration relies on is missing';
  end if;
  if not pg_catalog.has_function_privilege('provena_web', door, 'execute')
    or pg_catalog.has_function_privilege('provena_worker', door, 'execute')
    or pg_catalog.has_function_privilege('provena_backup', door, 'execute')
    or pg_catalog.has_function_privilege('provena_web', helper, 'execute')
    or pg_catalog.has_function_privilege('provena_worker', helper, 'execute')
  then
    raise exception 'PRO-501: the duplicate decision door must execute for web only';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.regexp_matches(
      pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(page)),
      'sourcing_duplicate_decided_before_found', 'g')) <> 3
  then
    raise exception 'PRO-501: the results page does not leave decided duplicates out';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261105171311', '20261101021046', null);

reset search_path;
reset role;

commit;
