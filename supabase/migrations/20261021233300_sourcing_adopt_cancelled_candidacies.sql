begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-454: the people a stopped search surfaced are not lost to the next one.
--
-- A search opens a Candidacy for each person it admits, and a stopped search
-- keeps the rows it wrote. Left alone, the next search would answer each of
-- those people as a duplicate of a Candidacy no kept search shows, so they
-- could never be reviewed. Admission now takes such a Candidacy over: when
-- only stopped searches refer to it, it is still surfaced and no decision is
-- recorded on it, the next search's row is eligible on that same Candidacy,
-- unless the person has been suppressed since. Every other case is unchanged.
-- Until a search takes it over, such a Candidacy is not part of the Role's
-- candidate pipeline, so the Candidates tab neither lists nor counts it and its
-- slide-over cannot open it. The results page's "also in" facet likewise
-- never names a stopped search as the one that opened a duplicate's Candidacy.
--
-- The helper is internal and the reads keep their signatures and rows, so
-- no runtime build changes shape and the ledger floor stays at the previous
-- head row's.
-- ---------------------------------------------------------------------------

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261021233300', '20261021042258', null);

-- The one definition of a Candidacy that only stopped searches hold: still
-- surfaced, named by at least one result of a stopped search, by no result of
-- a search that was kept and by no recorded review decision.
create function private.candidacy_held_only_by_stopped_searches(
  p_candidacy_id uuid
)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (
      select 1
      from app.candidacies as surfaced_candidacy
      where surfaced_candidacy.id = p_candidacy_id
        and surfaced_candidacy.current_pipeline_state
          = 'surfaced'::app.candidate_pipeline_state
    )
    and exists (
      select 1
      from app.sourcing_run_results as stopped_result
      join app.sourcing_runs as stopped_run
        on stopped_run.id = stopped_result.sourcing_run_id
      where stopped_result.candidacy_id = p_candidacy_id
        and stopped_run.status = 'cancelled'::app.run_status
    )
    and not exists (
      select 1
      from app.sourcing_run_results as kept_result
      join app.sourcing_runs as kept_run
        on kept_run.id = kept_result.sourcing_run_id
      where kept_result.candidacy_id = p_candidacy_id
        and kept_run.status <> 'cancelled'::app.run_status
    )
    and not exists (
      select 1
      from app.review_actions as decision
      where decision.candidacy_id = p_candidacy_id
    );
$function$;

comment on function private.candidacy_held_only_by_stopped_searches(uuid) is
  'PRO-454. Internal predicate. True when the Candidacy is still surfaced, at least one result of a cancelled search names it, no result of a kept search does and no review decision is recorded on it. Admission takes such a Candidacy over, and the Candidates tab leaves it out. No runtime role can execute it.';

revoke all privileges on function private.candidacy_held_only_by_stopped_searches(uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

do $patch_existing_doors$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      -- A Candidacy only stopped searches refer to, still surfaced and with
      -- no decision recorded on it, is taken over by this search exactly as a
      -- lineage's own Candidacy is.
      ('private.admit_checklist_survivor(uuid, uuid, uuid, uuid, uuid, timestamptz, uuid, uuid, text, boolean)',
        $marker$if not is_lineage_candidacy then$marker$,
        $replacement$if not is_lineage_candidacy
      and private.candidacy_held_only_by_stopped_searches(existing_candidacy_id)
    then
      -- A person suppressed since the stopped search is not taken back: the
      -- check a fresh Candidacy gets applies to a taken-over one too.
      suppression_id_value := private.find_person_suppression(
        (
          select role_row.company_id
          from app.roles as role_row
          where role_row.id = p_role_id
        ),
        p_person_id
      );
      if suppression_id_value is not null then
        return query select
          'suppressed'::text, 'company_suppressed'::text,
          'not_reviewable'::text, null::uuid;
        return;
      end if;
      is_lineage_candidacy := true;
    end if;

    if not is_lineage_candidacy then$replacement$,
        1),
      -- The run a duplicate row says opened its Candidacy is never a stopped
      -- one, which the Member cannot open.
      ('private.load_sourcing_run_results_filtered_page(uuid, uuid, uuid, uuid, integer, integer, text, text, text, text, uuid, text)',
        $marker$where origin_row.candidacy_id=candidacy.id$marker$,
        $replacement$where origin_row.candidacy_id=candidacy.id
          and origin_run.status <> 'cancelled'::app.run_status$replacement$,
        1),
      -- The Candidates tab does not list or count a Candidacy only stopped
      -- searches hold.
      ('private.load_role_candidates(uuid, uuid, uuid, text, integer, integer)',
        $marker$    group by candidacy_row.current_pipeline_state$marker$,
        $replacement$      and not private.candidacy_held_only_by_stopped_searches(
        candidacy_row.id)
    group by candidacy_row.current_pipeline_state$replacement$,
        1),
      ('private.load_role_candidates(uuid, uuid, uuid, text, integer, integer)',
        $marker$    and (p_state is null$marker$,
        $replacement$    and not private.candidacy_held_only_by_stopped_searches(
      candidacy_row.id)
    and (p_state is null$replacement$,
        1),
      -- Nor can the slide-over open one.
      ('private.load_role_candidate_detail(uuid, uuid, uuid, uuid)',
        $marker$      and candidacy_row.role_id = p_role_id
  ) then
    return query select 'not_found'::text, null::jsonb;$marker$,
        $replacement$      and candidacy_row.role_id = p_role_id
      and not private.candidacy_held_only_by_stopped_searches(
        candidacy_row.id)
  ) then
    return query select 'not_found'::text, null::jsonb;$replacement$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker.',
        patch.signature, occurrences;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$patch_existing_doors$;

comment on function private.admit_checklist_survivor(
  uuid, uuid, uuid, uuid, uuid, timestamptz, uuid, uuid, text, boolean
) is
  'S6 (PRO-305). Candidacy -> suppression -> open_candidacy admission, including S5a''s lineage Candidacy and disposition rule. p_defer_when_open=true turns the "no existing Candidacy, no suppression" branch into awaiting_judgement instead of opening one; a duplicate or suppressed row is resolved either way. PRO-454: a Candidacy that only stopped (cancelled) searches refer to, that is still surfaced and has no recorded decision, is taken over like a lineage Candidacy instead of answering duplicate.';

comment on function private.load_role_candidates(uuid, uuid, uuid, text, integer, integer) is
  'PRO-468. Reads the whole candidate pipeline of one Role in an active Company for the Candidates tab: one summary row (total, filtered total, a count for each of the 16 pipeline states, offset, limit, page count) followed by one page of candidacies, optionally narrowed to one state, ordered by when the current state began (newest first) then candidacy id. A row carries the name, current title and company, tier, score as text, the state, its start, lock_version as text and whether a campaign membership is LinkedIn only. Counts and rows share one snapshot. Outcomes: loaded, actor_forbidden, role_not_found, invalid_request (unknown state, negative offset, limit outside 1 to 100). Active-Member-pair checked; archived Roles stay readable; web runtime only. PRO-454: a Candidacy that only stopped searches hold (still surfaced, no kept search or review decision names it) is neither listed nor counted.';

comment on function private.load_role_candidate_detail(uuid, uuid, uuid, uuid) is
  'PRO-469. Reads one candidacy of a Role in an active Company for the Candidates tab slide-over: name, headline, current title and company, state and when it began, tier, score as text, whether a campaign membership is LinkedIn only, the saved profile (the candidacy''s snapshot, else the person''s current one; null when it is redacted or there is none) with its schema version, and the state history in sequence order with each event''s actor kind and, for a Member, display name. The state-change reason is a Member note and is never returned. Outcomes: loaded, actor_forbidden, role_not_found, invalid_request (no candidacy id), not_found (no such candidacy on this Role). Active-Member-pair checked; archived Roles stay readable; web runtime only. PRO-454: a Candidacy that only stopped searches hold is not_found, as it is absent from the Candidates tab.';

do $check$
begin
  if pg_catalog.pg_get_functiondef(
       'private.admit_checklist_survivor(uuid,uuid,uuid,uuid,uuid,timestamptz,uuid,uuid,text,boolean)'::pg_catalog.regprocedure
     ) not like '%candidacy_held_only_by_stopped_searches%'
    or pg_catalog.pg_get_functiondef(
       'private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid,text)'::pg_catalog.regprocedure
     ) not like '%origin_run.status <> ''cancelled''::app.run_status%'
    or pg_catalog.pg_get_functiondef(
       'private.load_role_candidates(uuid,uuid,uuid,text,integer,integer)'::pg_catalog.regprocedure
     ) not like '%candidacy_held_only_by_stopped_searches%'
    or pg_catalog.pg_get_functiondef(
       'private.load_role_candidate_detail(uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure
     ) not like '%candidacy_held_only_by_stopped_searches%'
    or pg_catalog.has_function_privilege(
      'provena_web',
      'private.admit_checklist_survivor(uuid,uuid,uuid,uuid,uuid,timestamptz,uuid,uuid,text,boolean)',
      'EXECUTE')
    or pg_catalog.has_function_privilege(
      'provena_worker',
      'private.candidacy_held_only_by_stopped_searches(uuid)',
      'EXECUTE')
    or pg_catalog.has_function_privilege(
      'provena_worker',
      'private.admit_checklist_survivor(uuid,uuid,uuid,uuid,uuid,timestamptz,uuid,uuid,text,boolean)',
      'EXECUTE')
  then
    raise exception using errcode = '55000',
      message = 'PRO-454: admission does not take over a stopped search''s Candidacy';
  end if;
end
$check$;

reset search_path;
reset role;

commit;
