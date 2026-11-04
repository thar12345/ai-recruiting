begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-503: private.load_unfinished_candidate_review_runs and
-- private.load_sourcing_run_review_facets called the per-person suppression
-- lookup for every result row, and again for every aggregate that read the
-- row, so a run of a few thousand results ran for minutes and hit the web
-- statement timeout. Each door now resolves the Company's suppressed person
-- set once per call and tests a row against it, and the unfinished-runs counts
-- classify each row once for all of their aggregates. Suppression stays live
-- and fail closed: the set covers a person suppression and every LinkedIn and
-- email identifier a suppression carries, for active suppressions of the
-- Company only, which is what the per-person lookup matches.
--
-- Both bodies are the live definitions: the 20261015 definitions as patched in
-- place by 20261020145703 and 20261031000100, so Exa and import runs stay
-- eligible. Signatures, return shapes, JSON keys and grants are unchanged.
--
-- The two normalisers cost about 1.5 ms per call, but carry the default
-- planner cost of 100, so the planner chose to recompute them over every
-- identifier row instead of probing their expression indexes. The raised cost
-- is a planner hint only.
-- ---------------------------------------------------------------------------

alter function private.normalize_linkedin_url(text) cost 1000;
alter function private.normalize_email(text) cost 1000;

create or replace function private.load_unfinished_candidate_review_runs(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_before_run_number bigint default null, p_limit integer default 10
)
returns table (outcome text, row_json jsonb, has_more boolean)
language plpgsql stable security definer set search_path = ''
as $function$
declare rows_json jsonb[]; fetched integer := 0; company_value uuid; run_cursor refcursor; run_row record; thread_row record; counts record;
  suppressed_person_ids uuid[];
begin
  if p_limit is null or p_limit not between 1 and 25 or p_before_run_number is not null and p_before_run_number < 1
  then return query select 'invalid_request',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.members m where m.id=p_actor_member_id
    and m.auth_user_id=p_actor_auth_user_id and m.status='active'::app.member_status)
  then return query select 'actor_forbidden',null::jsonb,null::boolean; return; end if;
  if not exists(select 1 from app.roles r join app.companies c on c.id=r.company_id
    where r.id=p_role_id and c.status='active'::app.company_status)
  then return query select 'role_not_found',null::jsonb,null::boolean; return; end if;

  select r.company_id into company_value from app.roles r where r.id=p_role_id;

  -- The Company's suppressed people, resolved once for the whole call. Three
  -- branches match every way a person is suppressed: by person, by a LinkedIn
  -- identifier of the person, or by an email identifier of the person. The
  -- identifier lists are read first and compared with `= any (array(...))` so
  -- the planner probes the normalised-value expression indexes; a plain join
  -- makes it normalise every identifier row. Only active suppressions count.
  suppressed_person_ids := array(
    select suppression.person_id from app.company_suppressions suppression
    where suppression.company_id = company_value and suppression.is_active
      and suppression.person_id is not null
    union
    select identifier.person_id from app.person_identifiers identifier
    where identifier.kind = 'linkedin_url'
      and private.normalize_linkedin_url(identifier.raw_value) = any (array(
        select suppressed.normalized_value
        from app.company_suppressions suppression
        join app.company_suppression_identifiers suppressed
          on suppressed.suppression_id = suppression.id and suppressed.kind = 'linkedin_url'
        where suppression.company_id = company_value and suppression.is_active))
    union
    select contact.person_id from app.contact_methods contact
    where contact.kind = 'email'
      and private.normalize_email(contact.value::text) = any (array(
        select suppressed.normalized_value
        from app.company_suppressions suppression
        join app.company_suppression_identifiers suppressed
          on suppressed.suppression_id = suppression.id and suppressed.kind = 'email'
        where suppression.company_id = company_value and suppression.is_active)));

  -- An explicit cursor is planned for its first rows, so the scan follows the
  -- run_number index and each fetch costs one run. The per-run count below
  -- runs only until p_limit + 1 runs are listed, so an unfinished page costs
  -- the same however many runs follow it.
  open run_cursor for
    select sr.id run_id,sr.run_number,sr.completed_at,sr.strategy_id
    from app.sourcing_runs sr
    where sr.role_id=p_role_id and (private.is_search_run_source(sr.source) or sr.source = 'linkedin_url_import'::app.run_source)
      and sr.status='completed'::app.run_status
      and (p_before_run_number is null or sr.run_number < p_before_run_number)
      -- S5a (PRO-303): a lineage tip only -- a run with a completed
      -- continuation or rescore child is superseded and never listed.
      and not exists (
        select 1 from app.sourcing_runs child
        where child.parent_run_id=sr.id and child.status='completed'::app.run_status
      )
      -- Necessary for pending_count or skipped_count to be positive; a fully
      -- decided run is dropped by an index probe without reading its results.
      and (select exists (
        select 1 from app.sourcing_run_results gate
        where gate.sourcing_run_id=sr.id and gate.eligibility='eligible'
          and gate.review_disposition in ('pending','skipped')
      ))
    order by sr.run_number desc;
  loop
    fetch run_cursor into run_row;
    exit when not found;
    select st.title,st.thread_number into thread_row
    from app.strategies st where st.id=run_row.strategy_id and st.role_id=p_role_id;
    if not found then continue; end if;
    -- Materialized so the row is classified once and all five aggregates read
    -- that result; an inlined subquery is evaluated again for each FILTER.
    with classified as materialized (
      select rr.id result_id,rr.match_rank,rr.review_disposition,
        -- A row is actionable only when it is eligible, undecided, surfaced
        -- and not suppressed. Any other row, including one whose candidacy is
        -- missing, is not actionable.
        case when rr.eligibility='eligible' and rr.review_disposition in ('pending','skipped')
          and ca.current_pipeline_state='surfaced'::app.candidate_pipeline_state
          then not (rr.person_id = any (suppressed_person_ids))
          else false end actionable
      from app.sourcing_run_results rr
      left join app.candidacies ca on ca.id=rr.candidacy_id and ca.role_id=rr.role_id and ca.person_id=rr.person_id
      where rr.sourcing_run_id=run_row.run_id and rr.role_id=p_role_id
    )
    select count(*) stored_count,
      count(*) filter(where classified.actionable and classified.review_disposition='pending') pending_count,
      count(*) filter(where classified.actionable and classified.review_disposition='skipped') skipped_count,
      count(*) filter(where classified.review_disposition='approved') approved_count,
      count(*) filter(where classified.review_disposition='rejected') rejected_count,
      count(*) filter(where classified.review_disposition not in ('approved','rejected')
        and not classified.actionable) unavailable_count,
      (pg_catalog.array_agg(classified.result_id order by classified.match_rank,classified.result_id)
        filter(where classified.actionable and classified.review_disposition='pending'))[1] entry_pending,
      (pg_catalog.array_agg(classified.result_id order by classified.match_rank,classified.result_id)
        filter(where classified.actionable and classified.review_disposition='skipped'))[1] entry_skipped
    into counts
    from classified;
    if counts.pending_count>0 or counts.skipped_count>0 then
      rows_json:=pg_catalog.array_append(rows_json,pg_catalog.jsonb_build_object(
        'runId',run_row.run_id,'runNumber',run_row.run_number,'completedAt',run_row.completed_at,
        'strategyId',run_row.strategy_id,'threadTitle',thread_row.title,'threadNumber',thread_row.thread_number,
        'storedCount',counts.stored_count,'pendingCount',counts.pending_count,'skippedCount',counts.skipped_count,
        'approvedCount',counts.approved_count,'rejectedCount',counts.rejected_count,'unavailableCount',counts.unavailable_count,
        'entryPass',case when counts.pending_count>0 then 'pending' else 'skipped' end,
        'entryResultId',case when counts.pending_count>0 then counts.entry_pending else counts.entry_skipped end));
      fetched:=fetched+1;
      exit when fetched>p_limit;
    end if;
  end loop;
  close run_cursor;
  if rows_json is null then return query select 'loaded',null::jsonb,false; return; end if;
  return query select 'loaded',v,fetched>p_limit from pg_catalog.unnest(rows_json[1:p_limit]) v;
end
$function$;

create or replace function private.load_sourcing_run_review_facets(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_result_ids uuid[],
  p_include_profiles boolean,
  p_include_criteria boolean
)
returns table (outcome text, run_json jsonb, row_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  coverage_missing_count integer;
  coverage_inconsistent boolean;
  complete_result_ids uuid[];
  count_record record;
  superseded boolean;
  run_finished boolean;
  role_active boolean;
  brain_approved boolean;
  reasons_json jsonb;
  suppressed_person_ids uuid[];
begin
  if p_result_ids is null or p_include_profiles is null or p_include_criteria is null
    or pg_catalog.cardinality(p_result_ids) > 100
  then
    return query select 'invalid_request'::text, null::jsonb, null::jsonb;
    return;
  end if;

  if not exists (
    select 1 from app.members m where m.id = p_actor_member_id
      and m.auth_user_id = p_actor_auth_user_id
      and m.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.roles r join app.companies c on c.id = r.company_id
    where r.id = p_role_id and c.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select sr.* into run_record from app.sourcing_runs sr
  where sr.id = p_run_id and sr.role_id = p_role_id
    and (private.is_search_run_source(sr.source) or sr.source = 'linkedin_url_import'::app.run_source);
  if run_record.id is null then
    return query select 'run_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select r.* into role_record from app.roles r where r.id = p_role_id;
  select rb.* into brain_record from app.role_brains rb where rb.role_id = p_role_id;

  -- The Company's suppressed people, resolved once for the whole call. Three
  -- branches match every way a person is suppressed: by person, by a LinkedIn
  -- identifier of the person, or by an email identifier of the person. The
  -- identifier lists are read first and compared with `= any (array(...))` so
  -- the planner probes the normalised-value expression indexes; a plain join
  -- makes it normalise every identifier row. Only active suppressions count.
  suppressed_person_ids := array(
    select suppression.person_id from app.company_suppressions suppression
    where suppression.company_id = role_record.company_id and suppression.is_active
      and suppression.person_id is not null
    union
    select identifier.person_id from app.person_identifiers identifier
    where identifier.kind = 'linkedin_url'
      and private.normalize_linkedin_url(identifier.raw_value) = any (array(
        select suppressed.normalized_value
        from app.company_suppressions suppression
        join app.company_suppression_identifiers suppressed
          on suppressed.suppression_id = suppression.id and suppressed.kind = 'linkedin_url'
        where suppression.company_id = role_record.company_id and suppression.is_active))
    union
    select contact.person_id from app.contact_methods contact
    where contact.kind = 'email'
      and private.normalize_email(contact.value::text) = any (array(
        select suppressed.normalized_value
        from app.company_suppressions suppression
        join app.company_suppression_identifiers suppressed
          on suppressed.suppression_id = suppression.id and suppressed.kind = 'email'
        where suppression.company_id = role_record.company_id and suppression.is_active)));

  superseded := exists (
    select 1 from app.sourcing_runs child
    where child.parent_run_id = run_record.id
      and child.status = 'completed'::app.run_status
  );
  -- One completeness pass answers the run figure and every row's flag below.
  select pg_catalog.count(*) filter (where not completeness.complete),
    coalesce(pg_catalog.bool_or(completeness.evaluation_count > 1
      or (completeness.evaluation_count = 1 and not completeness.complete)), false),
    coalesce(pg_catalog.array_agg(completeness.result_id)
      filter (where completeness.complete), '{}'::pg_catalog.uuid[])
  into coverage_missing_count, coverage_inconsistent, complete_result_ids
  from private.sourcing_run_evaluation_completeness(run_record.id, null) completeness;
  run_finished := run_record.status = 'completed'::app.run_status
    and coverage_missing_count = 0
    and not coverage_inconsistent;
  role_active := role_record.status = 'active'::app.role_status;
  brain_approved := brain_record.id is not null
    and brain_record.current_version_id is not null
    and brain_record.latest_approved_version_id is not distinct from brain_record.current_version_id;

  -- "Actionable" is the queue read's own definition, so the counts agree with
  -- the figures Members saw on the review route.
  with classified as materialized (
    select rr.id, rr.candidacy_id, rr.review_disposition,
      case when rr.eligibility = 'eligible'
          and rr.review_disposition in ('pending', 'skipped')
          and ca.current_pipeline_state = 'surfaced'::app.candidate_pipeline_state
        then not (rr.person_id = any (suppressed_person_ids))
        else false end as actionable,
      ca.current_pipeline_state as pipeline_state
    from app.sourcing_run_results rr
    left join app.candidacies ca on ca.id = rr.candidacy_id
      and ca.role_id = rr.role_id and ca.person_id = rr.person_id
    where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id
  )
  select
    pg_catalog.count(*) filter (where actionable)::integer as undecided_count,
    pg_catalog.count(*) filter (where review_disposition = 'approved')::integer as approved_count,
    pg_catalog.count(*) filter (where review_disposition = 'rejected')::integer as rejected_count,
    pg_catalog.count(*) filter (where review_disposition not in ('approved', 'rejected')
      and not actionable)::integer as unavailable_count,
    pg_catalog.count(distinct candidacy_id) filter (where candidacy_id is not null
      and pipeline_state = 'cpl_approved'::app.candidate_pipeline_state)::integer as ready_count
  into count_record
  from classified;

  reasons_json := pg_catalog.jsonb_build_object(
    'standardCatalogVersion', 1,
    'standards', pg_catalog.jsonb_build_array('too_senior', 'too_junior',
      'wrong_industry', 'tenure_too_long', 'already_done_exact_role'),
    'brainVersionId', case when brain_approved then brain_record.current_version_id else null end,
    'brain', case when brain_approved then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'itemId', bi.id, 'stableKey', bi.stable_key, 'text', bi.display_text)
        order by bi.ordinal, bi.id)
      from app.role_brain_items bi
      where bi.role_brain_version_id = brain_record.current_version_id
        and bi.section = 'anti_pattern'), '[]'::jsonb) else '[]'::jsonb end);

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'runId', run_record.id,
      'runSuperseded', superseded,
      'roleActive', role_active,
      'roleBrainApproved', brain_approved,
      'undecidedCount', count_record.undecided_count,
      'approvedCount', count_record.approved_count,
      'rejectedCount', count_record.rejected_count,
      'unavailableCount', count_record.unavailable_count,
      'readyCount', count_record.ready_count,
      'rejectionReasons', reasons_json),
    null::jsonb;

  return query
  select 'loaded'::text, null::jsonb,
    pg_catalog.jsonb_build_object(
      'resultId', rr.id,
      'candidacyId', rr.candidacy_id,
      'profileSnapshotId', rr.profile_snapshot_id,
      'strategyVersionId', rr.strategy_version_id,
      'candidacyLockVersion', ca.lock_version::text,
      'reviewDisposition', rr.review_disposition,
      'reviewable', reason.value is null,
      'unavailableReason', reason.value,
      'decision', case when terminal.id is null then null
        else pg_catalog.jsonb_build_object(
          'action', terminal.action,
          'actorMemberId', terminal.actor_member_id,
          'actorDisplayName', actor.display_name,
          'occurredAt', terminal.occurred_at,
          'feedback', case when fe.id is null then null
            else pg_catalog.jsonb_build_object(
              'sourceKind', fe.structured_feedback_json->>'sourceKind',
              'sourceText', fe.structured_feedback_json->>'sourceText',
              'note', fe.structured_feedback_json->>'note') end) end)
    || case when p_include_profiles then pg_catalog.jsonb_build_object(
        'profileSchemaVersion', ps.profile_schema_version,
        'profile', ps.profile_json) else '{}'::jsonb end
    || case when p_include_criteria then pg_catalog.jsonb_build_object('criteria', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'criterionEvaluationId', cr.id,
            'strategyCriterionId', sc.id,
            'requirementId', jc.requirement_id,
            'role', jc.role,
            'judgeOutcome', cr.outcome,
            'correction', case when corr.id is null then null
              else pg_catalog.jsonb_build_object(
                'humanVerdict', corr.human_verdict,
                'note', corr.note,
                'actorMemberId', corr.actor_member_id,
                'occurredAt', corr.occurred_at) end)
          order by sc.ordinal, sc.id)
        from app.candidate_evaluations ce
        join app.criterion_evaluations cr on cr.candidate_evaluation_id = ce.id
        join app.strategy_criteria sc on sc.id = cr.strategy_criterion_id
          and sc.strategy_version_id = cr.strategy_version_id
        join private.sourcing_version_judgement_criteria(rr.strategy_version_id) jc
          on jc.criterion_key = sc.criterion_key
        left join app.criterion_verdict_corrections corr
          on corr.review_action_id = terminal.id and corr.strategy_criterion_id = sc.id
        where ce.sourcing_run_result_id = rr.id
          and ce.strategy_version_id = rr.strategy_version_id), '[]'::pg_catalog.jsonb))
      else '{}'::pg_catalog.jsonb end
  from app.sourcing_run_results rr
  join app.person_profile_snapshots ps
    on ps.id = rr.profile_snapshot_id and ps.person_id = rr.person_id
  left join app.candidacies ca on ca.id = rr.candidacy_id
    and ca.role_id = rr.role_id and ca.person_id = rr.person_id
  -- A decision lives on the result it was made on. A row a continuation or a
  -- rescore carried forward is a different result of the same Candidacy, so it
  -- reads the Candidacy's decision once its own disposition says one was made.
  left join lateral (
    select decided.* from (
      (select ra.* from app.review_actions ra
        where ra.sourcing_run_result_id = rr.id
          and ra.action in ('approve', 'reject')
        order by ra.occurred_at desc, ra.id
        limit 1)
      union all
      (select ra.* from app.review_actions ra
        where rr.candidacy_id is not null
          and ra.candidacy_id = rr.candidacy_id
          and rr.review_disposition in ('approved', 'rejected')
          and ra.action in ('approve', 'reject')
        order by ra.occurred_at desc, ra.id
        limit 1)
    ) decided
    order by (decided.sourcing_run_result_id = rr.id) desc,
      decided.occurred_at desc, decided.id
    limit 1) terminal on true
  left join app.members actor on actor.id = terminal.actor_member_id
  left join app.feedback_events fe on fe.id = terminal.feedback_event_id
    and fe.candidacy_id = terminal.candidacy_id
  cross join lateral (select case
    when terminal.id is not null
      or rr.review_disposition in ('approved', 'rejected') then 'already_decided'
    when superseded then 'run_superseded'
    when not role_active then 'role_inactive'
    when not brain_approved then 'role_brain_not_approved'
    when not run_finished
      or (rr.eligibility = 'eligible'
        and not (rr.id = any (complete_result_ids))) then 'candidate_changed'
    when rr.eligibility <> 'eligible' then 'ineligible'
    when ca.id is null
      or ca.current_pipeline_state is distinct from 'surfaced'::app.candidate_pipeline_state
      then 'candidate_changed'
    when rr.person_id = any (suppressed_person_ids)
      then 'suppressed'
    else null end as value) reason
  where rr.sourcing_run_id = run_record.id and rr.role_id = p_role_id
    and rr.id = any (p_result_ids)
  order by rr.match_rank, rr.id;
end
$function$;

revoke all privileges on function private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer) to provena_web;

revoke all privileges on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean)
to provena_web;

comment on function private.load_unfinished_candidate_review_runs(uuid, uuid, uuid, bigint, integer) is
  'Role-wide list of unfinished completed lineage tips of search and import runs, newest first, each row carrying the owning thread''s strategyId, threadTitle and threadNumber. Walks the Role''s runs newest first and stops once the page and one more run are listed; a run''s results are counted only after the review queue index shows an eligible pending or skipped row, so a fully decided run is skipped without reading its results. PRO-503: the Company''s suppressed people (by person, LinkedIn identifier or email identifier, active suppressions only) are resolved once per call and each row is classified once for all counts. Suppression is read live and fails closed.';

comment on function private.load_sourcing_run_review_facets(uuid, uuid, uuid, uuid, uuid[], boolean, boolean) is
  'PRO-347. private.load_sourcing_run_review_facets plus, when p_include_criteria is true, one criteria key per row: the judged criteria of the row''s stored evaluation in strategy order, each with the Member''s correction stored with the row''s decision, if any. Active-Member-pair checked; web only; reads nothing a Member cannot already open on the review route. PRO-432: the run''s completeness is read once from private.sourcing_run_evaluation_completeness and feeds the finished flag and every row''s candidate_changed test; a row''s terminal decision is found through its own result id and, for a carried row that is decided, through its Candidacy. PRO-503: the Company''s suppressed people (by person, LinkedIn identifier or email identifier, active suppressions only) are resolved once per call and feed both the counts and each row''s suppressed reason; suppression is read live and fails closed.';

do $check$
declare
  unfinished constant text := 'private.load_unfinished_candidate_review_runs(uuid,uuid,uuid,bigint,integer)';
  facets constant text := 'private.load_sourcing_run_review_facets(uuid,uuid,uuid,uuid,uuid[],boolean,boolean)';
begin
  if pg_catalog.to_regprocedure(unfinished) is null
    or pg_catalog.to_regprocedure(facets) is null
    or pg_catalog.to_regprocedure('private.normalize_linkedin_url(text)') is null
    or pg_catalog.to_regprocedure('private.normalize_email(text)') is null
    or pg_catalog.to_regprocedure('private.is_search_run_source(app.run_source)') is null
  then
    raise exception 'PRO-503: a function the review reads rely on is missing';
  end if;
  if pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(unfinished))
      like '%find_person_suppression%'
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(facets))
      like '%find_person_suppression%'
  then
    raise exception 'PRO-503: a review read still looks suppression up per row';
  end if;
  if pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(unfinished))
      not like '%is_search_run_source(sr.source)%'
    or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(facets))
      not like '%is_search_run_source(sr.source)%'
  then
    raise exception 'PRO-503: a review read lost the search-run source predicate';
  end if;
  if pg_catalog.to_regclass('app.person_identifiers_suppression_linkedin_idx') is null
    or pg_catalog.to_regclass('app.contact_methods_suppression_email_idx') is null
    or pg_catalog.to_regclass('app.company_suppressions_company_person_key') is null
    or pg_catalog.to_regclass('app.company_suppression_identifiers_company_kind_value_key') is null
  then
    raise exception 'PRO-503: an index the suppressed person set relies on is missing';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_proc normaliser
      where normaliser.oid in (
        pg_catalog.to_regprocedure('private.normalize_linkedin_url(text)'),
        pg_catalog.to_regprocedure('private.normalize_email(text)'))
        and normaliser.procost = 1000) <> 2
  then
    raise exception 'PRO-503: a suppression normaliser kept the default planner cost';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261104210000', '20261101021046', null);

reset search_path;
reset role;

commit;
