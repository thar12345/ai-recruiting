begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-671. The switch refuses a Role whose current Role Brain version has no seniority band, but a
-- Role that was switched on before the band existed, and a Role whose band is cleared after the
-- switch, would still open cycles and build target lists. Both gates now refuse the same way,
-- with the code seniority_band_missing, evaluated after company_brain_missing and the client stage
-- and on the Role Brain version the readiness rule already reads: the approved version, which the
-- approval check before it requires to be the current one.
--
-- Nothing here adds a table, a column, a function or a grant. Four existing function bodies, one
-- check and seven compatibility wrappers are patched in place, the way the switch was patched for
-- the band:
--
--   * private.autonomous_sourcing_cycle_blocker and private.autonomous_sourcing_target_list_build_blocker
--     return the new code. Every start of a cycle goes through the first: the Member request door,
--     Run next cycle now, the cron's visit and the first cycle a finished build opens, and so does the
--     Role page's start blocker. Every target list build a Member can ask for goes through the second,
--     and so does the Refresh button's blocker. The switch-on build is queued by the switch, which
--     already refuses a Role without a band, and a build for a cycle that is already in flight is
--     the concern of the slices that read the band from the cycle's pinned version.
--   * private.autonomous_sourcing_advance_state reports an eighth wait, seniority_band_missing, after
--     client_stage_unknown, so the Role page and the cron say what the engine is waiting for instead
--     of reporting a start that the gate would refuse. Its run_now_blocker is the blocker's answer.
--     The domain's decideAutonomousSourcingAdvance holds the same rule in the same place.
--   * private.advance_autonomous_sourcing_role_v2 names the wait for a start that the gate refused
--     under it; any other unknown refusal was read as a missing Company Brain.
--   * autonomous_sourcing_target_list_builds_outcome_check accepts the new code, because a finished
--     build stores the gate's answer when it cannot open the Role's first cycle.
--   * The old-name wrappers the company stage left for a deployed build (the Role read, Run next
--     cycle now, the state read, the cron's visit, the build's completion and failure, and the build
--     read) read client_stage_unknown as company_brain_missing, the nearest refusal that build knows.
--     They read seniority_band_missing the same way, and the build read maps the Refresh blocker too.
--
-- A band-less Role never pauses: the pause conditions are states a Member can only clear by a change
-- elsewhere, and the band is entered on the Role Brain and approved like any other edit. The Role
-- waits, as it does for a missing Company Brain. A cycle already in flight is not touched, and
-- neither is the band-less version it pinned.
--
-- Rolling compatibility. The doors a deployed build calls keep their names, signatures and result
-- shapes, and answer only codes that build already reads, through the wrappers above. The one door
-- that still answers the new code as it is, the Refresh request, is rejected by a deployed build's
-- strict reader and shown as unavailable, which fails closed and opens nothing. The new web and
-- worker builds read the revision, so both minimums move; the ledger floor does not, because no
-- deployed build writes anything that stops being valid.

do $check$
declare
  function_signature text;
begin
  foreach function_signature in array array[
    'private.autonomous_sourcing_cycle_blocker(uuid)',
    'private.autonomous_sourcing_target_list_build_blocker(uuid)',
    'private.autonomous_sourcing_advance_state(uuid)',
    'private.advance_autonomous_sourcing_role_v2(uuid,uuid)',
    'private.advance_autonomous_sourcing_role(uuid,uuid)',
    'private.load_autonomous_sourcing_role(uuid,uuid,uuid)',
    'private.request_autonomous_sourcing_cycle_v2(uuid,uuid,uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_advance(uuid,uuid,uuid)',
    'private.complete_autonomous_sourcing_target_list_build(uuid,uuid)',
    'private.fail_autonomous_sourcing_target_list_build(uuid,uuid,text)',
    'private.load_autonomous_sourcing_target_list_build(uuid,uuid,uuid)',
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
      $old$    return 'client_stage_unknown';
  end if;
$old$,
      $new$    return 'client_stage_unknown';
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
      $old$        found_state := 'client_stage_unknown';
      elsif exists ($old$,
      $new$        found_state := 'client_stage_unknown';
      elsif not exists (
        select 1 from app.role_brain_versions as band_version
        where band_version.id = brain_record.current_version_id
          and band_version.seniority_band_json is not null
      ) then
        found_state := 'seniority_band_missing';
      elsif exists ($new$
    ],
    array[
      'private.advance_autonomous_sourcing_role_v2(uuid,uuid)',
      $old$      when 'client_stage_unknown' then 'client_stage_unknown'
      else 'company_brain_missing' end,$old$,
      $new$      when 'client_stage_unknown' then 'client_stage_unknown'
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
        'company_brain_missing', 'client_stage_unknown', 'seniority_band_missing',
        'cycle_active', 'sourcing_search_active', 'monthly_cap_reached',
        'no_target_companies')));

-- ---------------------------------------------------------------------------
-- 3. The old names a deployed build calls read the new code as one it knows
-- ---------------------------------------------------------------------------

-- Each body is the company stage's, with the mapping widened from client_stage_unknown to both codes that
-- a deployed build does not know. The signatures, result shapes, owners and grants stay, and so do the
-- comments except the ones below.
create or replace function private.load_autonomous_sourcing_role(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (
  outcome text, role_json jsonb, cycle_json jsonb, spend_json jsonb, targets_json jsonb,
  targets_truncated boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome,
    case when loaded.role_json ->> 'startBlocker' in (
        'client_stage_unknown', 'seniority_band_missing')
      then loaded.role_json || pg_catalog.jsonb_build_object(
        'startBlocker', 'company_brain_missing')
      else loaded.role_json end,
    loaded.cycle_json, loaded.spend_json, loaded.targets_json, loaded.targets_truncated
  from private.load_autonomous_sourcing_role_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

create or replace function private.request_autonomous_sourcing_cycle_v2(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_idempotency_key uuid,
  p_correlation_id uuid)
returns table (
  outcome text, cycle_id uuid, cycle_number integer, outbox_event_id uuid,
  was_replayed boolean, decisions_since_cycle integer, decision_batch_min integer)
language sql
volatile
security definer
set search_path = ''
as $function$
  select case when requested.outcome in ('client_stage_unknown', 'seniority_band_missing')
      then 'company_brain_missing' else requested.outcome end,
    requested.cycle_id, requested.cycle_number, requested.outbox_event_id,
    requested.was_replayed, requested.decisions_since_cycle, requested.decision_batch_min
  from private.request_autonomous_sourcing_cycle_v3(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_idempotency_key,
    p_correlation_id) as requested;
$function$;

create or replace function private.load_autonomous_sourcing_advance(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (outcome text, advance_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome,
    case when loaded.advance_json ->> 'state' in (
          'client_stage_unknown', 'seniority_band_missing')
        or loaded.advance_json ->> 'runNowBlocker' in (
          'client_stage_unknown', 'seniority_band_missing')
      then loaded.advance_json || pg_catalog.jsonb_build_object(
        'state', case when loaded.advance_json ->> 'state' in (
            'client_stage_unknown', 'seniority_band_missing')
          then 'company_brain_missing' else loaded.advance_json ->> 'state' end,
        'runNowBlocker', case when loaded.advance_json ->> 'runNowBlocker' in (
            'client_stage_unknown', 'seniority_band_missing')
          then 'company_brain_missing' else loaded.advance_json ->> 'runNowBlocker' end)
      else loaded.advance_json end
  from private.load_autonomous_sourcing_advance_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

create or replace function private.advance_autonomous_sourcing_role(
  p_role_id uuid, p_correlation_id uuid)
returns table (
  outcome text, state text, cleared_reason text, cycle_id uuid, outbox_event_id uuid)
language sql
volatile
security definer
set search_path = ''
as $function$
  select advanced.outcome,
    case when advanced.state in ('client_stage_unknown', 'seniority_band_missing')
      then 'company_brain_missing' else advanced.state end,
    advanced.cleared_reason, advanced.cycle_id, advanced.outbox_event_id
  from private.advance_autonomous_sourcing_role_v2(p_role_id, p_correlation_id) as advanced;
$function$;

create or replace function private.complete_autonomous_sourcing_target_list_build(
  p_build_id uuid, p_claim_token uuid)
returns table (
  outcome text, cycle_start_outcome text, added_count integer, merged_count integer,
  not_confirmed_count integer, not_checked_count integer)
language sql
volatile
security definer
set search_path = ''
as $function$
  select completed.outcome,
    case when completed.cycle_start_outcome in (
        'client_stage_unknown', 'seniority_band_missing')
      then 'company_brain_missing' else completed.cycle_start_outcome end,
    completed.added_count, completed.merged_count, completed.not_confirmed_count,
    completed.not_checked_count
  from private.complete_autonomous_sourcing_target_list_build_v2(
    p_build_id, p_claim_token) as completed;
$function$;

create or replace function private.fail_autonomous_sourcing_target_list_build(
  p_build_id uuid, p_claim_token uuid, p_error_code text)
returns table (outcome text, cycle_start_outcome text)
language sql
volatile
security definer
set search_path = ''
as $function$
  select failed.outcome,
    case when failed.cycle_start_outcome in (
        'client_stage_unknown', 'seniority_band_missing')
      then 'company_brain_missing' else failed.cycle_start_outcome end
  from private.fail_autonomous_sourcing_target_list_build_v2(
    p_build_id, p_claim_token, p_error_code) as failed;
$function$;

-- The build read also carries the Refresh blocker, which the wrapper left as it was because the build gate
-- had no code a deployed build lacked.
create or replace function private.load_autonomous_sourcing_target_list_build(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns table (outcome text, build_json jsonb, refresh_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select loaded.outcome,
    case when loaded.build_json ->> 'cycleStartOutcome' in (
        'client_stage_unknown', 'seniority_band_missing')
      then loaded.build_json || pg_catalog.jsonb_build_object(
        'cycleStartOutcome', 'company_brain_missing')
      else loaded.build_json end,
    case when loaded.refresh_json ->> 'blocker' = 'seniority_band_missing'
      then loaded.refresh_json || pg_catalog.jsonb_build_object(
        'blocker', 'company_brain_missing')
      else loaded.refresh_json end
  from private.load_autonomous_sourcing_target_list_build_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as loaded;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Comments
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_cycle_blocker(uuid) is
  'PRO-632, PRO-657, PRO-672, PRO-671. The first reason a Role cannot start a cycle, or null: not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, client_stage_unknown (the client has no recorded stage), seniority_band_missing (the approved Role Brain version has no seniority band), cycle_active, sourcing_search_active (a Crust or Exa search run of the Role is queued, running, evaluating or partially completed), monthly_cap_reached (the month''s spend plus one lookup would pass the Role''s cap) or no_target_companies (the approved Role Brain version has no non-blank target_company item, the Role has no queued non-mentioned target and no market company could be added). The request door, the cron''s start, the first cycle of a finished build and the Role read all call it, so the button and the command agree. A helper; granted to no runtime role.';
comment on function private.autonomous_sourcing_target_list_build_blocker(uuid) is
  'PRO-644, PRO-671. Why a Role cannot start a target list build now, or null: not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing (the approved Role Brain version has no seniority band) or monthly_cap_reached (month spend plus everything in flight plus the build reserve). Helper, granted to no runtime.';
comment on function private.request_autonomous_sourcing_cycle(uuid, uuid, uuid, uuid, uuid) is
  'PRO-632, PRO-671. Active-Member command that starts one manual cycle for a Role. Refuses, writing nothing, with the first code private.autonomous_sourcing_cycle_blocker returns. Otherwise one transaction writes the outbox event, the job run, the queued cycle pinned to the current policy and the approved Role Brain version, one autonomous_sourcing.cycle_requested audit row and a 24 hour idempotency record; a repeat of a finished request returns replayed with the same ids, and the same key for another request returns idempotency_conflict. Closed outcomes: requested, replayed, actor_forbidden, invalid_request, role_not_found, idempotency_conflict, not_enabled, paused, role_inactive, role_brain_not_approved, company_brain_missing, client_stage_unknown, seniority_band_missing, cycle_active, sourcing_search_active, monthly_cap_reached, no_target_companies. Web only.';
comment on function private.request_autonomous_sourcing_target_list_build(uuid, uuid, uuid, uuid, uuid) is
  'PRO-644, PRO-671. Web only. A Member asks for a new target list build for a Role. Refused, with nothing written, when the engine is off or paused, the Role or its Brains are not ready (the approved Role Brain version needs a seniority band), or the build reserve would pass the monthly cap. A Role has one active build: a request made while one runs answers with it. An accepted request writes the build, its job run, the outbox event, an audit row and an idempotency record in one transaction. Closed outcomes: requested, running, replayed, actor_forbidden, invalid_request, role_not_found, role_inactive, not_enabled, paused, role_brain_not_approved, company_brain_missing, seniority_band_missing, monthly_cap_reached, idempotency_conflict.';
comment on function private.autonomous_sourcing_advance_state(uuid) is
  'PRO-649, PRO-659, PRO-672, PRO-671. What the engine would do for a Role now: not_enabled, paused with the first pause condition that holds, one of eight waits, or starting with the trigger a cycle would carry; the stored pause whose cause has gone; the newest ended cycle since the switch with its waiting and decided counts; the results waiting for a decision over all cycles; the decisions since the last cycle; and why Run next cycle now would be refused. A cycle or target list build in flight is waited for before any pause is read. The low approval pause counts the newest ended cycles, as many as low_approval_cycle_count of the current policy version says (two by default). A Role whose client has no recorded stage waits as client_stage_unknown after the Company Brain, and a Role whose approved Role Brain version has no seniority band waits as seniority_band_missing after that. The cron reads it under the Role''s locks and the Role page without them. Helper, granted to no runtime.';
comment on function private.advance_autonomous_sourcing_role_v2(uuid, uuid) is
  'PRO-650, PRO-672, PRO-671. One visit of the cron to one Role with the wait state as it is, including client_stage_unknown and seniority_band_missing. A Role whose approved Role Brain version has no seniority band waits and opens nothing. Worker only.';
comment on function private.load_autonomous_sourcing_role(uuid, uuid, uuid) is
  'PRO-632, PRO-672, PRO-671. The Role read as a deployed build reads it: the second door with client_stage_unknown and seniority_band_missing read as company_brain_missing. Web only.';
comment on function private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid) is
  'PRO-653, PRO-672, PRO-671. The request door as a deployed build reads it: the third door with client_stage_unknown and seniority_band_missing read as company_brain_missing. Web only.';
comment on function private.load_autonomous_sourcing_advance(uuid, uuid, uuid) is
  'PRO-650, PRO-672, PRO-671. The state read as a deployed build reads it: the second door with client_stage_unknown and seniority_band_missing read as company_brain_missing. Web only.';
comment on function private.advance_autonomous_sourcing_role(uuid, uuid) is
  'PRO-650, PRO-672, PRO-671. One visit as a deployed worker reads it: the second door with client_stage_unknown and seniority_band_missing read as company_brain_missing. Worker only.';
comment on function private.complete_autonomous_sourcing_target_list_build(uuid, uuid) is
  'PRO-644, PRO-672, PRO-671. Ends a build as a deployed worker reads it: the second door with client_stage_unknown and seniority_band_missing read as company_brain_missing. Worker only.';
comment on function private.fail_autonomous_sourcing_target_list_build(uuid, uuid, text) is
  'PRO-644, PRO-672, PRO-671. Fails a build as a deployed worker reads it: the second door with client_stage_unknown and seniority_band_missing read as company_brain_missing. Worker only.';
comment on function private.load_autonomous_sourcing_target_list_build(uuid, uuid, uuid) is
  'PRO-644, PRO-672, PRO-671. The latest build as a deployed build reads it: the second door with client_stage_unknown and seniority_band_missing read as company_brain_missing in the outcome of its cycle start, and a Refresh blocker of seniority_band_missing read the same way. Web only.';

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
    'private.advance_autonomous_sourcing_role_v2(uuid,uuid)',
    'private.advance_autonomous_sourcing_role(uuid,uuid)',
    'private.load_autonomous_sourcing_role(uuid,uuid,uuid)',
    'private.request_autonomous_sourcing_cycle_v2(uuid,uuid,uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_advance(uuid,uuid,uuid)',
    'private.complete_autonomous_sourcing_target_list_build(uuid,uuid)',
    'private.fail_autonomous_sourcing_target_list_build(uuid,uuid,text)',
    'private.load_autonomous_sourcing_target_list_build(uuid,uuid,uuid)'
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
-- four bodies, seven wrappers and one check gain the answer seniority_band_missing. The doors a deployed
-- build calls read it as company_brain_missing, and the one that still answers it as it is fails closed in a
-- deployed build's strict reader. Nothing a deployed build writes becomes invalid. The new builds read and
-- map the answer, and run the gate only against a database that applies it, so both minimums move to this
-- revision.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261127041922', '20261117030958', null);

reset search_path;
reset role;

commit;
