begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-671. The switch refuses a Role whose current Role Brain version has no seniority band, but a
-- Role that was switched on before the band existed, and a Role whose band is cleared after the
-- switch, would still open cycles and build target lists. Both gates now refuse the same way,
-- with the code seniority_band_missing, evaluated after company_brain_missing and on the Role
-- Brain version the readiness rule already reads: the approved version, which the approval check
-- before it requires to be the current one.
--
-- Nothing here adds a table, a column, a function or a grant. Four existing function bodies and one
-- check are patched in place, the way the switch was patched for the band:
--
--   * private.autonomous_sourcing_cycle_blocker and private.autonomous_sourcing_target_list_build_blocker
--     return the new code. Every start of a cycle goes through the first: the Member request door,
--     Run next cycle now, the cron's visit and the first cycle a finished build opens, and so does the
--     Role page's start blocker. Every target list build a Member can ask for goes through the second,
--     and so does the Refresh button's blocker. The switch-on build is queued by the switch, which
--     already refuses a Role without a band, and a build for a cycle that is already in flight is
--     the concern of the slices that read the band from the cycle's pinned version.
--   * private.autonomous_sourcing_advance_state reports a seventh wait, seniority_band_missing, after
--     company_brain_missing, so the Role page and the cron say what the engine is waiting for instead
--     of reporting a start that the gate would refuse. Its run_now_blocker is the blocker's answer.
--     The domain's decideAutonomousSourcingAdvance holds the same rule in the same place.
--   * private.advance_autonomous_sourcing_role names the wait for a start that the gate refused
--     under it; any other unknown refusal was read as a missing Company Brain.
--   * autonomous_sourcing_target_list_builds_outcome_check accepts the new code, because a finished
--     build stores the gate's answer when it cannot open the Role's first cycle.
--
-- A band-less Role never pauses: the pause conditions are states a Member can only clear by a change
-- elsewhere, and the band is entered on the Role Brain and approved like any other edit. The Role
-- waits, as it does for a missing Company Brain. A cycle already in flight is not touched, and
-- neither is the band-less version it pinned.
--
-- Rolling compatibility. The doors keep their signatures, result shapes and every answer they gave
-- before; they add one answer to closed sets that a deployed build reads. A deployed web build that
-- reads a band-less Role, or is refused for one, does not know the value and its strict reader
-- rejects the answer: the Role page shows it as unavailable and the Start and Refresh requests
-- fail, so nothing is opened. A deployed worker that visits a band-less Role, or finishes a build
-- for one, rejects the answer for that Role alone (the cron counts a visit that throws, and a
-- build's completion is a no-op the second time). Every one of those fails closed, as the
-- switch's refusal does, and none can open a cycle or a build, so the doors are patched in place
-- and no version-2 door is added. The new web and worker builds read the revision, so both
-- minimums move; the ledger floor does not, because no deployed build writes anything that
-- stops being valid.

do $check$
declare
  function_signature text;
begin
  foreach function_signature in array array[
    'private.autonomous_sourcing_cycle_blocker(uuid)',
    'private.autonomous_sourcing_target_list_build_blocker(uuid)',
    'private.autonomous_sourcing_advance_state(uuid)',
    'private.advance_autonomous_sourcing_role(uuid,uuid)',
    'private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)',
    'private.request_autonomous_sourcing_target_list_build(uuid,uuid,uuid,uuid,uuid)',
    'private.open_autonomous_sourcing_cycle(uuid,uuid,text)',
    'private.finish_autonomous_sourcing_target_list_build(uuid,text,text,text)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the band gates rely on is missing: %', function_signature;
    end if;
  end loop;
  if not exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.role_brain_versions'::pg_catalog.regclass
      and attribute_row.attname = 'seniority_band_json'
      and not attribute_row.attisdropped) then
    raise exception 'The Role Brain seniority band column is missing.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid
        = 'app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass
      and constraint_row.conname = 'autonomous_sourcing_target_list_builds_outcome_check') then
    raise exception 'The target list builds outcome check is missing.';
  end if;
  if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure),
      'seniority_band_missing') <> 0
    or pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.autonomous_sourcing_target_list_build_blocker(uuid)'::pg_catalog.regprocedure),
      'seniority_band_missing') <> 0
    or pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure),
      'seniority_band_missing') <> 0 then
    raise exception 'The band gates already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The two gates, the advance state and the cron's visit
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a replaced body that
-- differs refuses the migration instead of silently skipping the change.
do $patch$
declare
  patches text[][] := array[
    array[
      'private.autonomous_sourcing_cycle_blocker(uuid)',
      $old$    return 'company_brain_missing';
  end if;
$old$,
      $new$    return 'company_brain_missing';
  end if;
  if not exists (
    select 1 from app.role_brain_versions as band_version
    where band_version.id = brain_record.current_version_id
      and band_version.seniority_band_json is not null
  ) then
    return 'seniority_band_missing';
  end if;
$new$
    ],
    array[
      'private.autonomous_sourcing_target_list_build_blocker(uuid)',
      $old$    return 'company_brain_missing';
  end if;
$old$,
      $new$    return 'company_brain_missing';
  end if;
  if not exists (
    select 1 from app.role_brain_versions as band_version
    where band_version.id = brain_record.current_version_id
      and band_version.seniority_band_json is not null
  ) then
    return 'seniority_band_missing';
  end if;
$new$
    ],
    array[
      'private.autonomous_sourcing_advance_state(uuid)',
      $old$        found_state := 'company_brain_missing';
      elsif exists ($old$,
      $new$        found_state := 'company_brain_missing';
      elsif not exists (
        select 1 from app.role_brain_versions as band_version
        where band_version.id = brain_record.current_version_id
          and band_version.seniority_band_json is not null
      ) then
        found_state := 'seniority_band_missing';
      elsif exists ($new$
    ],
    array[
      'private.advance_autonomous_sourcing_role(uuid,uuid)',
      $old$      when 'sourcing_search_active' then 'waiting_for_sourcing_run'
      else 'company_brain_missing' end,$old$,
      $new$      when 'sourcing_search_active' then 'waiting_for_sourcing_run'
      when 'seniority_band_missing' then 'seniority_band_missing'
      else 'company_brain_missing' end,$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    marker := patches[patch_index][2];
    select pg_catalog.pg_get_functiondef(
      patches[patch_index][1]::pg_catalog.regprocedure
    ) into strict definition;
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    execute pg_catalog.replace(definition, marker, patches[patch_index][3]);
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 2. A finished build stores the gate's answer
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_target_list_builds
  drop constraint autonomous_sourcing_target_list_builds_outcome_check,
  add constraint autonomous_sourcing_target_list_builds_outcome_check check (
    cycle_start_outcome is null or (
      status in ('completed', 'failed')
      and cycle_start_outcome in (
        'opened', 'not_enabled', 'paused', 'role_inactive', 'role_brain_not_approved',
        'company_brain_missing', 'seniority_band_missing', 'cycle_active',
        'sourcing_search_active', 'monthly_cap_reached', 'no_target_companies')));

-- ---------------------------------------------------------------------------
-- 3. Comments
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_cycle_blocker(uuid) is
  'PRO-632, PRO-657, PRO-671. The first reason a Role cannot start a cycle, or null: not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing (the approved Role Brain version has no seniority band), cycle_active, sourcing_search_active (a Crust or Exa search run of the Role is queued, running, evaluating or partially completed), monthly_cap_reached (the month''s spend plus one lookup would pass the Role''s cap) or no_target_companies (the approved Role Brain version has no non-blank target_company item, the Role has no queued non-mentioned target and no market company could be added). The request door, the cron''s start, the first cycle of a finished build and the Role read all call it, so the button and the command agree. A helper; granted to no runtime role.';
comment on function private.autonomous_sourcing_target_list_build_blocker(uuid) is
  'PRO-644, PRO-671. Why a Role cannot start a target list build now, or null: not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing (the approved Role Brain version has no seniority band) or monthly_cap_reached (month spend plus everything in flight plus the build reserve). Helper, granted to no runtime.';
comment on function private.request_autonomous_sourcing_cycle(uuid, uuid, uuid, uuid, uuid) is
  'PRO-632, PRO-671. Active-Member command that starts one manual cycle for a Role. Refuses, writing nothing, with the first code private.autonomous_sourcing_cycle_blocker returns. Otherwise one transaction writes the outbox event, the job run, the queued cycle pinned to the current policy and the approved Role Brain version, one autonomous_sourcing.cycle_requested audit row and a 24 hour idempotency record; a repeat of a finished request returns replayed with the same ids, and the same key for another request returns idempotency_conflict. Closed outcomes: requested, replayed, actor_forbidden, invalid_request, role_not_found, idempotency_conflict, not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing, cycle_active, sourcing_search_active, monthly_cap_reached, no_target_companies. Web only.';
comment on function private.request_autonomous_sourcing_target_list_build(uuid, uuid, uuid, uuid, uuid) is
  'PRO-644, PRO-671. Web only. A Member asks for a new target list build for a Role. Refused, with nothing written, when the engine is off or paused, the Role or its Brains are not ready (the approved Role Brain version needs a seniority band), or the build reserve would pass the monthly cap. A Role has one active build: a request made while one runs answers with it. An accepted request writes the build, its job run, the outbox event, an audit row and an idempotency record in one transaction. Closed outcomes: requested, running, replayed, actor_forbidden, invalid_request, role_not_found, role_inactive, not_enabled, paused, role_brain_not_approved, company_brain_missing, seniority_band_missing, monthly_cap_reached, idempotency_conflict.';
comment on function private.autonomous_sourcing_advance_state(uuid) is
  'PRO-649, PRO-659, PRO-671. What the engine would do for a Role now: not_enabled, paused with the first pause condition that holds, one of seven waits (a cycle, a build, the Company Brain, the seniority band of the approved Role Brain version, a sourcing search, decisions, or learning), or starting with the trigger a cycle would carry; the stored pause whose cause has gone; the newest ended cycle since the switch with its waiting and decided counts; the results waiting for a decision over all cycles; the decisions since the last cycle; and why Run next cycle now would be refused. A cycle or target list build in flight is waited for before any pause is read. The low approval pause counts the newest ended cycles, as many as low_approval_cycle_count of the current policy version says (two by default). The cron reads it under the Role''s locks and the Role page without them. Helper, granted to no runtime.';
comment on function private.advance_autonomous_sourcing_role(uuid, uuid) is
  'PRO-649, PRO-671. Worker only. One visit of the cron to one Role in its own transaction. It takes Company share, Role no key update, Role Brain share, Company Brain share and the settings row, each with skip locked, and answers busy without writing when any is held. Then it pauses the Role for the first condition that holds (writing the code, a lock version and one autonomous_sourcing.paused audit row only when the reason changes), or clears a pause whose cause is gone (one autonomous_sourcing.unpaused row) and waits or opens the next cycle through private.open_autonomous_sourcing_cycle with the switch_on or threshold trigger. A Role whose approved Role Brain version has no seniority band waits and opens nothing. A start the gate refuses for a pause condition is written as that pause. Closed outcomes: started, paused, waiting, not_enabled, busy, not_found. Raises 22023 for a missing id.';

-- ---------------------------------------------------------------------------
-- 4. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature text;
begin
  foreach function_signature in array array[
    'private.autonomous_sourcing_cycle_blocker(uuid)',
    'private.autonomous_sourcing_target_list_build_blocker(uuid)',
    'private.autonomous_sourcing_advance_state(uuid)',
    'private.advance_autonomous_sourcing_role(uuid,uuid)'
  ] loop
    if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(function_signature::pg_catalog.regprocedure),
      'seniority_band_missing') = 0 then
      raise exception 'A function does not carry the band gate: %', function_signature;
    end if;
  end loop;
  if pg_catalog.strpos(
      pg_catalog.pg_get_constraintdef((
        select constraint_row.oid
        from pg_catalog.pg_constraint as constraint_row
        where constraint_row.conrelid
            = 'app.autonomous_sourcing_target_list_builds'::pg_catalog.regclass
          and constraint_row.conname
            = 'autonomous_sourcing_target_list_builds_outcome_check')),
      'seniority_band_missing') = 0 then
    raise exception 'The target list builds outcome check does not accept the band gate.';
  end if;
  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.autonomous_sourcing_cycle_blocker(uuid)', 'EXECUTE')
      or pg_catalog.has_function_privilege(runtime_role.role_name,
        'private.autonomous_sourcing_target_list_build_blocker(uuid)', 'EXECUTE')
      or pg_catalog.has_function_privilege(runtime_role.role_name,
        'private.autonomous_sourcing_advance_state(uuid)', 'EXECUTE')
  ) then
    raise exception 'A band gate helper is callable by a runtime role.';
  end if;
  if not pg_catalog.has_function_privilege('provena_worker',
      'private.advance_autonomous_sourcing_role(uuid,uuid)', 'EXECUTE')
    or pg_catalog.has_function_privilege('provena_web',
      'private.advance_autonomous_sourcing_role(uuid,uuid)', 'EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web',
      'private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)', 'EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker',
      'private.request_autonomous_sourcing_cycle(uuid,uuid,uuid,uuid,uuid)', 'EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web',
      'private.request_autonomous_sourcing_target_list_build(uuid,uuid,uuid,uuid,uuid)',
      'EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker',
      'private.request_autonomous_sourcing_target_list_build(uuid,uuid,uuid,uuid,uuid)',
      'EXECUTE') then
    raise exception 'A patched door lost its grant or gained one.';
  end if;
end
$check$;

-- Not purely additive for a deployed build, which is why the web and worker minimums move and the
-- ledger floor does not. No table, column, function or grant changes and no returned key moves;
-- four bodies and one check gain the answer seniority_band_missing. A deployed web or worker build
-- that meets it rejects the answer in its strict reader and fails closed, and nothing it still
-- writes becomes invalid. The new builds read and map the answer, and run the gate only against a
-- database that applies it, so both minimums move to this revision.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261126221736', '20261117030958', null);

reset search_path;
reset role;

commit;
