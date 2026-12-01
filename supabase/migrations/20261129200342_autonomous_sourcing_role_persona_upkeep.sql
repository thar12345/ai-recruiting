begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-786. Keeping a Role's personas up to date before each round: what the Members' decisions say
-- about each persona, which persona they retire, which one has nothing new left to find, and
-- whether the persona writer must run again.
--
-- 1. Role personas gain the columns of exhaustion: the version a persona's last round found nothing
--    new for, when and in which cycle. A persona is exhausted exactly while that version is its
--    current one, so a new version ends it without anything clearing the columns.
-- 2. Two immutable tables hold what an upkeep decided: one row for each cycle with every reason,
--    the run it asked for and the counts, and one row for each persona that was active then, with
--    the numbers of its current version and the clusters. The second is the frozen feedback the
--    writer reads for the run the first one asked for. Ids, codes and counts only: no note, no
--    profile text, no person.
-- 3. Helpers: the numbers of every persona version, counting each person once; the rules of
--    exhaustion, a new cluster and the run trigger; the cluster rule over a version's reject picks;
--    and the retirement, with the floor that keeps the Role from being left with none.
-- 4. A before-insert trigger on persona searches refuses a planned search for an exhausted version,
--    so the plan door cannot be talked into one.
-- 5. The persona search plan's load door of PRO-787 is replaced whole, with the same signature and
--    outcomes and one more key for each persona: exhausted.
-- 6. Three doors: the upkeep a round runs once under the Role's lock, the frozen feedback of a
--    persona run, and the per persona and per version numbers for the web.
--
-- Nothing calls the upkeep door yet: the round job of a later ticket does. The writer step reads the
-- feedback door, which answers `none` for a run no upkeep asked for.
--
-- Locks. The upkeep door takes the Company for share, the Role for no key update and the cycle for
-- share, then the Role's active personas for update by id: the order of the persona writer's request
-- and of a Member's edit, so a Member's change and an upkeep serialise on the Role row and the
-- second sees the first's result. The request it makes of the writer is the writer's own door, in
-- the same transaction, so a retirement never lands without the run it forces.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_table text;
  required_function text;
  required_column text;
  load_definition text;
begin
  foreach required_table in array array[
    'app.roles', 'app.companies', 'app.autonomous_sourcing_cycles',
    'app.autonomous_sourcing_settings', 'app.autonomous_sourcing_policy_versions',
    'app.autonomous_sourcing_briefs', 'app.autonomous_sourcing_learning_versions',
    'app.autonomous_sourcing_target_companies', 'app.autonomous_sourcing_results',
    'app.autonomous_sourcing_judgements', 'app.autonomous_sourcing_review_decisions',
    'app.autonomous_sourcing_role_personas', 'app.autonomous_sourcing_role_persona_versions',
    'app.autonomous_sourcing_role_persona_companies', 'app.autonomous_sourcing_persona_runs',
    'app.autonomous_sourcing_persona_run_uncovered_companies',
    'app.autonomous_sourcing_cycle_role_personas', 'app.autonomous_sourcing_persona_searches',
    'app.audit_events', 'app.schema_revisions']::text[] loop
    if pg_catalog.to_regclass(required_table) is null then
      raise exception 'The persona upkeep prerequisites are missing: %.', required_table;
    end if;
  end loop;
  foreach required_function in array array[
    'private.request_autonomous_sourcing_persona_writing(uuid, uuid, text, uuid, uuid, uuid, uuid)',
    'private.load_autonomous_sourcing_persona_search_plan_inputs(uuid)',
    'private.autonomous_sourcing_company_low_approval(integer, integer, integer, integer)',
    'private.autonomous_sourcing_role_persona_offerable_companies(uuid)',
    'private.current_autonomous_sourcing_policy()',
    'private.reject_immutable_product_row()']::text[] loop
    if pg_catalog.to_regprocedure(required_function) is null then
      raise exception 'The persona upkeep prerequisites are missing: %.', required_function;
    end if;
  end loop;
  foreach required_column in array array[
    'app.autonomous_sourcing_cycles.brief_id',
    'app.autonomous_sourcing_cycles.persona_searches_planned_at',
    'app.autonomous_sourcing_results.persona_search_id',
    'app.autonomous_sourcing_results.role_persona_version_id',
    'app.autonomous_sourcing_persona_searches.returned_count',
    'app.autonomous_sourcing_persona_searches.profiles_found',
    'app.autonomous_sourcing_policy_versions.persona_retire_min_decisions',
    'app.autonomous_sourcing_policy_versions.persona_retire_max_approval_percent',
    'app.autonomous_sourcing_policy_versions.persona_company_pool',
    'app.autonomous_sourcing_policy_versions.persona_rewrite_min_rejects',
    'app.autonomous_sourcing_policy_versions.persona_rewrite_share_percent']::text[] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = pg_catalog.to_regclass(
          pg_catalog.regexp_replace(required_column, '\.[^.]*$', ''))
        and attribute_row.attname = pg_catalog.regexp_replace(required_column, '^.*\.', '')
        and not attribute_row.attisdropped)
    then
      raise exception 'The persona upkeep prerequisites are missing: %.', required_column;
    end if;
  end loop;

  -- The load door is replaced whole below, so its live text must be the one this migration was
  -- written against: it already lists the personas and knows nothing of exhaustion.
  load_definition := pg_catalog.pg_get_functiondef(
    'private.load_autonomous_sourcing_persona_search_plan_inputs(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(load_definition, '''personas''') = 0
    or pg_catalog.strpos(load_definition, 'exhausted_version_id') <> 0
  then
    raise exception 'The persona search plan load door is not the text the persona upkeep replaces.';
  end if;

  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_role_personas'::pg_catalog.regclass
        and attribute_row.attname in (
          'exhausted_version_id', 'exhausted_at', 'exhausted_cycle_id')
        and not attribute_row.attisdropped)
    or pg_catalog.to_regclass('app.autonomous_sourcing_persona_upkeeps') is not null
    or pg_catalog.to_regclass('app.autonomous_sourcing_persona_upkeep_personas') is not null
    or pg_catalog.to_regprocedure(
      'private.apply_autonomous_sourcing_role_persona_upkeep(uuid, uuid)') is not null
  then
    raise exception 'The persona upkeep objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Exhaustion of a persona
-- ---------------------------------------------------------------------------

-- Neither foreign key names the persona's own primary key: a composite key on (…, id) reads to
-- Prisma as one-to-one (PRO-92), so the version is pinned by Role like the current pointer is and
-- the trigger below keeps it on the persona's current version.
alter table app.autonomous_sourcing_role_personas
  add column exhausted_version_id uuid,
  add column exhausted_at timestamptz,
  add column exhausted_cycle_id uuid,
  add constraint autonomous_sourcing_role_personas_exhausted_version_fkey
    foreign key (exhausted_version_id, role_id)
    references app.autonomous_sourcing_role_persona_versions (id, role_id) on delete restrict,
  add constraint autonomous_sourcing_role_personas_exhausted_cycle_fkey
    foreign key (exhausted_cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  add constraint autonomous_sourcing_role_personas_exhausted_check check (
    (exhausted_version_id is null) = (exhausted_at is null)
    and (exhausted_at is null) = (exhausted_cycle_id is null));

comment on column app.autonomous_sourcing_role_personas.exhausted_version_id is
  'PRO-786. The version the persona was found to have nothing new left to find at: its newest earlier round planned nothing because every pair was exhausted, or every search it sent persisted and stored nobody new. The persona is exhausted exactly while this is its current version, so a new version ends it; the columns are never cleared. Written only by the upkeep door.';
comment on column app.autonomous_sourcing_role_personas.exhausted_at is
  'PRO-786. When the upkeep marked the persona exhausted. Null with the version.';
comment on column app.autonomous_sourcing_role_personas.exhausted_cycle_id is
  'PRO-786. The cycle whose upkeep marked the persona exhausted. Null with the version.';

create function private.guard_autonomous_sourcing_role_persona_exhaustion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.exhausted_version_id is distinct from old.exhausted_version_id
    or new.exhausted_at is distinct from old.exhausted_at
    or new.exhausted_cycle_id is distinct from old.exhausted_cycle_id
  then
    if new.exhausted_version_id is null
      or new.exhausted_version_id is distinct from new.current_version_id
      or new.status <> 'active'
    then
      raise exception using errcode = '55000',
        message = 'A Role persona is marked exhausted only at its current version while it is active.';
    end if;
  end if;
  return new;
end
$function$;

comment on function private.guard_autonomous_sourcing_role_persona_exhaustion() is
  'PRO-786. Trigger function of app.autonomous_sourcing_role_personas: a change of the exhaustion columns must name the persona''s current version and an active persona, and never clears them. Granted to no runtime.';

create trigger autonomous_sourcing_role_personas_exhaustion_guard
  before update on app.autonomous_sourcing_role_personas
  for each row execute function private.guard_autonomous_sourcing_role_persona_exhaustion();

-- ---------------------------------------------------------------------------
-- 2. Helpers that the tables' checks call
-- ---------------------------------------------------------------------------

-- A map of quick pick to the number of current rejects that carry it: keys from the closed list of
-- nine picks, values whole numbers.
create function private.autonomous_sourcing_reject_reason_counts_are_valid(p_counts jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_counts is not null
    and pg_catalog.jsonb_typeof(p_counts) = 'object'
    and not exists (
      select 1
      from pg_catalog.jsonb_each(case when pg_catalog.jsonb_typeof(p_counts) = 'object'
        then p_counts else '{}'::pg_catalog.jsonb end) as entry (key, value)
      where entry.key <> all (array[
          'wrong_level', 'wrong_background', 'wrong_company_type', 'company_too_strong',
          'job_hopper', 'location', 'great_fit', 'strong_company', 'other']::text[])
        or pg_catalog.jsonb_typeof(entry.value) <> 'number'
        or (entry.value #>> '{}') !~ '^[0-9]{1,9}$');
$function$;

comment on function private.autonomous_sourcing_reject_reason_counts_are_valid(jsonb) is
  'PRO-786. Whether a jsonb value is an object whose keys are quick picks and whose values are whole numbers. Used by a CHECK of the upkeep tables. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 3. The tables of an upkeep
-- ---------------------------------------------------------------------------

-- One upkeep for each cycle and one for each run. Both unique keys carry role_id beside the cycle or the
-- run because the foreign keys do: Prisma reads a composite foreign key over a single-column unique key as
-- one-to-one and refuses it unless the unique key has the same columns.
create table app.autonomous_sourcing_persona_upkeeps (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  cycle_id uuid not null,
  brief_id uuid not null,
  learnings_version_id uuid,
  policy_version_id uuid not null,
  decision text not null,
  reasons text[] not null,
  run_trigger text,
  persona_run_id uuid,
  run_outcome text,
  active_before smallint not null,
  active_after smallint not null,
  retired_count smallint not null default 0,
  flagged_count smallint not null default 0,
  exhausted_count smallint not null default 0,
  new_uncovered_count smallint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_persona_upkeeps_pkey primary key (id),
  constraint autonomous_sourcing_persona_upkeeps_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_persona_upkeeps_cycle_key unique (cycle_id, role_id),
  constraint autonomous_sourcing_persona_upkeeps_run_key unique (persona_run_id, role_id),
  constraint autonomous_sourcing_persona_upkeeps_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_persona_upkeeps_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_upkeeps_brief_fkey
    foreign key (brief_id, role_id)
    references app.autonomous_sourcing_briefs (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_upkeeps_learnings_fkey
    foreign key (learnings_version_id, role_id)
    references app.autonomous_sourcing_learning_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_upkeeps_policy_fkey
    foreign key (policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  constraint autonomous_sourcing_persona_upkeeps_run_fkey
    foreign key (persona_run_id, role_id)
    references app.autonomous_sourcing_persona_runs (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_upkeeps_decision_check check (
    decision in ('reuse', 'write')),
  constraint autonomous_sourcing_persona_upkeeps_reasons_check check (
    reasons <@ array[
      'first', 'brief_changed', 'retire_floor', 'all_exhausted', 'feedback', 'lessons',
      'uncovered_companies']::text[]
    and (decision = 'write') = (pg_catalog.cardinality(reasons) > 0)),
  constraint autonomous_sourcing_persona_upkeeps_trigger_check check (
    (run_trigger is null) = (decision = 'reuse')
    and (run_trigger is null or run_trigger in ('first', 'brief_changed', 'feedback', 'lessons'))),
  constraint autonomous_sourcing_persona_upkeeps_outcome_check check (
    (run_outcome is null) = (decision = 'reuse')
    and (run_outcome is null or run_outcome in ('queued', 'replayed', 'run_open'))),
  constraint autonomous_sourcing_persona_upkeeps_link_check check (
    (persona_run_id is not null) = coalesce(run_outcome in ('queued', 'replayed'), false)),
  constraint autonomous_sourcing_persona_upkeeps_counts_check check (
    active_before >= 0 and active_after >= 0 and retired_count >= 0 and flagged_count >= 0
    and exhausted_count >= 0 and new_uncovered_count >= 0
    and (active_before = 0 or active_after >= 1))
);

comment on table app.autonomous_sourcing_persona_upkeeps is
  'PRO-786. What the persona upkeep decided for one role_personas cycle, before its searches were planned: reuse the current personas or write them again, every reason that held, the persona run it asked for (or that another run was already writing) and the counts of what it retired, flagged and marked exhausted. One row for each cycle, so a repeat of the upkeep returns it and writes nothing. Immutable, written by the upkeep door only. Ids, codes and counts only.';
comment on column app.autonomous_sourcing_persona_upkeeps.reasons is
  'PRO-786. Every reason the writer was asked to run for, in the order first, brief_changed, retire_floor, all_exhausted, feedback, lessons, uncovered_companies. Empty exactly when the decision is reuse. The run records only the first one''s trigger; this holds all of them.';
comment on column app.autonomous_sourcing_persona_upkeeps.run_trigger is
  'PRO-786. The trigger the persona run was requested with: the trigger of the first reason in order. Null for reuse.';
comment on column app.autonomous_sourcing_persona_upkeeps.persona_run_id is
  'PRO-786. The persona run this upkeep requested, for a queued or replayed request. Null for reuse and when another run was already writing (run_outcome run_open).';
comment on column app.autonomous_sourcing_persona_upkeeps.run_outcome is
  'PRO-786. queued (a new run), replayed (the run this upkeep already asked for) or run_open (another run, such as a Member''s request, was already writing and none was linked). Null for reuse.';
comment on column app.autonomous_sourcing_persona_upkeeps.active_before is
  'PRO-786. How many personas were active when the upkeep began.';
comment on column app.autonomous_sourcing_persona_upkeeps.active_after is
  'PRO-786. How many were active after the retirements. At least one when there was one before.';
comment on column app.autonomous_sourcing_persona_upkeeps.new_uncovered_count is
  'PRO-786. How many of the target list''s top companies no active persona named and the last completed run did not already report uncovered.';

create table app.autonomous_sourcing_persona_upkeep_personas (
  upkeep_id uuid not null,
  role_id uuid not null,
  persona_id uuid not null,
  persona_version_id uuid not null,
  action text not null,
  held boolean not null,
  found integer not null default 0,
  code_passed integer not null default 0,
  strong integer not null default 0,
  maybe integer not null default 0,
  no integer not null default 0,
  approved integer not null default 0,
  rejected integer not null default 0,
  sample_approved integer not null default 0,
  sample_rejected integer not null default 0,
  reject_reason_counts jsonb not null default '{}'::jsonb,
  cluster_codes text[] not null default '{}'::text[],
  cluster_total_rejects integer not null default 0,
  cluster_triggered boolean not null default false,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_persona_upkeep_personas_pkey primary key (upkeep_id, persona_id),
  constraint autonomous_sourcing_persona_upkeep_personas_upkeep_fkey
    foreign key (upkeep_id, role_id)
    references app.autonomous_sourcing_persona_upkeeps (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_upkeep_personas_persona_fkey
    foreign key (persona_id, role_id)
    references app.autonomous_sourcing_role_personas (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_upkeep_personas_version_fkey
    foreign key (persona_version_id, persona_id)
    references app.autonomous_sourcing_role_persona_versions (id, persona_id) on delete restrict,
  constraint autonomous_sourcing_persona_upkeep_personas_action_check check (
    action in ('kept', 'retired', 'flagged', 'floor_kept', 'exhausted')),
  constraint autonomous_sourcing_persona_upkeep_personas_counts_check check (
    found >= 0 and code_passed >= 0 and strong >= 0 and maybe >= 0 and no >= 0
    and approved >= 0 and rejected >= 0 and sample_approved >= 0 and sample_rejected >= 0
    and cluster_total_rejects >= 0),
  constraint autonomous_sourcing_persona_upkeep_personas_clusters_check check (
    cluster_codes <@ array['wrong_level', 'wrong_background', 'job_hopper', 'location']::text[]
    and (not cluster_triggered or pg_catalog.cardinality(cluster_codes) > 0)),
  constraint autonomous_sourcing_persona_upkeep_personas_reasons_check check (
    private.autonomous_sourcing_reject_reason_counts_are_valid(reject_reason_counts)),
  constraint autonomous_sourcing_persona_upkeep_personas_held_check check (
    not (held and action in ('retired', 'floor_kept')))
);

comment on table app.autonomous_sourcing_persona_upkeep_personas is
  'PRO-786. One row for each persona that was active when an upkeep ran: what the upkeep did with it (kept, retired, flagged, kept by the floor or marked exhausted), whether a Member held it, the numbers of its current version counting each person once, how its current rejects were spread over the quick picks and which reject clusters it had. This is the frozen feedback the persona writer receives for the run the upkeep requested: codes and counts only, never a note or a person. Decisions and verdicts are counted independently, so no count is checked against another. Immutable.';
comment on column app.autonomous_sourcing_persona_upkeep_personas.action is
  'PRO-786. kept (left as it was), retired (below the approval bar, retired low_approval), flagged (a Member holds it and it is below the bar), floor_kept (every persona was below the bar and none held, so the best stayed) or exhausted (marked exhausted at this version by this upkeep).';
comment on column app.autonomous_sourcing_persona_upkeep_personas.found is
  'PRO-786. People the version''s persisted searches returned, before any check.';
comment on column app.autonomous_sourcing_persona_upkeep_personas.code_passed is
  'PRO-786. People that passed the code check and became results of this version, one for each person.';
comment on column app.autonomous_sourcing_persona_upkeep_personas.approved is
  'PRO-786. Current approvals of this version''s results, the reject sample left out and a superseded decision not counted.';
comment on column app.autonomous_sourcing_persona_upkeep_personas.sample_approved is
  'PRO-786. Current approvals on the reject sample, which measures the judge and so is never in the approval rate or a cluster.';
comment on column app.autonomous_sourcing_persona_upkeep_personas.reject_reason_counts is
  'PRO-786. For each quick pick, how many current non-sample rejects of this version carry it. Counts only.';
comment on column app.autonomous_sourcing_persona_upkeep_personas.cluster_codes is
  'PRO-786. The persona rewrite codes that repeat among the version''s current non-sample rejects, most frequent first.';
comment on column app.autonomous_sourcing_persona_upkeep_personas.cluster_total_rejects is
  'PRO-786. How many current non-sample rejects the clusters were counted over, with or without a pick.';
comment on column app.autonomous_sourcing_persona_upkeep_personas.cluster_triggered is
  'PRO-786. Whether this persona''s cluster asked for the writer: it is new, or the rejects grew by the policy minimum since the run that answered it. Never true for a held persona.';

create trigger autonomous_sourcing_persona_upkeeps_immutable
  before update or delete on app.autonomous_sourcing_persona_upkeeps
  for each row execute function private.reject_immutable_product_row();
create trigger autonomous_sourcing_persona_upkeep_personas_immutable
  before update or delete on app.autonomous_sourcing_persona_upkeep_personas
  for each row execute function private.reject_immutable_product_row();

create index autonomous_sourcing_persona_upkeeps_role_idx
  on app.autonomous_sourcing_persona_upkeeps (role_id, created_at desc);
create index autonomous_sourcing_persona_upkeep_personas_version_idx
  on app.autonomous_sourcing_persona_upkeep_personas (persona_version_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 4. Row-level security and grants of the two tables
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_persona_upkeeps', 'autonomous_sourcing_persona_upkeep_personas'
  ] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 5. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The numbers of every persona version of a Role, each person counted once. A result belongs to the
-- one version that found it (one row for each Role and person), the judge's verdict is the newest
-- judged row of the result, and the decision is the current one: a decision a later row supersedes
-- is not counted. A decision on the reject sample is reported apart (sample_approved,
-- sample_rejected) and never enters approved, rejected, the reject picks or the pick counts, which
-- is how the company approval rate treats it. found is what the version's persisted searches
-- returned before any check. Notes are never read.
--
-- This is the one place the numbers are computed. The judge and the review ticket of the persona
-- mode write the judgements and decisions tables this reads; if either keeps them elsewhere it
-- replaces this function whole, with the same signature and columns.
create function private.autonomous_sourcing_role_persona_version_stats(p_role_id uuid)
returns table (
  persona_id uuid,
  persona_version_id uuid,
  found integer,
  code_passed integer,
  strong integer,
  maybe integer,
  no integer,
  approved integer,
  rejected integer,
  sample_approved integer,
  sample_rejected integer,
  reject_reason_counts jsonb,
  reject_picks jsonb
)
language sql
stable
security definer
set search_path = ''
as $function$
  with found_rows as (
    select search_row.persona_version_id,
      coalesce(pg_catalog.sum(search_row.returned_count), 0)::integer as found
    from app.autonomous_sourcing_persona_searches as search_row
    where search_row.role_id = p_role_id and search_row.status = 'persisted'
    group by search_row.persona_version_id
  ),
  passed as (
    select result_row.id as result_id, result_row.role_persona_version_id as persona_version_id
    from app.autonomous_sourcing_results as result_row
    where result_row.role_id = p_role_id and result_row.role_persona_version_id is not null
  ),
  verdicts as (
    select distinct on (judgement_row.result_id) judgement_row.result_id, judgement_row.verdict
    from app.autonomous_sourcing_judgements as judgement_row
    where judgement_row.role_id = p_role_id and judgement_row.status = 'judged'
    order by judgement_row.result_id, judgement_row.created_at desc,
      judgement_row.attempt desc, judgement_row.id desc
  ),
  decisions as (
    select distinct on (decision_row.result_id) decision_row.id, decision_row.result_id,
      decision_row.decision, decision_row.reject_sample, decision_row.quick_picks
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.role_id = p_role_id
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id)
    order by decision_row.result_id, decision_row.decided_at desc, decision_row.id desc
  ),
  facts as (
    select passed.persona_version_id,
      pg_catalog.count(*)::integer as code_passed,
      (pg_catalog.count(*) filter (where verdicts.verdict = 'strong'))::integer as strong,
      (pg_catalog.count(*) filter (where verdicts.verdict = 'maybe'))::integer as maybe,
      (pg_catalog.count(*) filter (where verdicts.verdict = 'no'))::integer as no,
      (pg_catalog.count(*) filter (
        where decisions.decision = 'approved' and not decisions.reject_sample))::integer as approved,
      (pg_catalog.count(*) filter (
        where decisions.decision = 'rejected' and not decisions.reject_sample))::integer as rejected,
      (pg_catalog.count(*) filter (
        where decisions.decision = 'approved' and decisions.reject_sample))::integer
        as sample_approved,
      (pg_catalog.count(*) filter (
        where decisions.decision = 'rejected' and decisions.reject_sample))::integer
        as sample_rejected
    from passed
    left join verdicts on verdicts.result_id = passed.result_id
    left join decisions on decisions.result_id = passed.result_id
    group by passed.persona_version_id
  ),
  rejects as (
    select passed.persona_version_id, decisions.id as decision_id, decisions.quick_picks
    from passed
    join decisions on decisions.result_id = passed.result_id
    where decisions.decision = 'rejected' and not decisions.reject_sample
  ),
  pick_counts as (
    select rejects.persona_version_id, pick.code,
      pg_catalog.count(distinct rejects.decision_id)::integer as picked
    from rejects
    cross join lateral pg_catalog.unnest(rejects.quick_picks) as pick (code)
    group by rejects.persona_version_id, pick.code
  ),
  pick_maps as (
    select pick_counts.persona_version_id,
      pg_catalog.jsonb_object_agg(pick_counts.code, pick_counts.picked) as counts
    from pick_counts
    group by pick_counts.persona_version_id
  ),
  pick_lists as (
    select rejects.persona_version_id,
      pg_catalog.jsonb_agg(pg_catalog.to_jsonb(rejects.quick_picks) order by rejects.decision_id)
        as picks
    from rejects
    group by rejects.persona_version_id
  )
  select version_row.persona_id,
    version_row.id,
    coalesce(found_rows.found, 0),
    coalesce(facts.code_passed, 0),
    coalesce(facts.strong, 0),
    coalesce(facts.maybe, 0),
    coalesce(facts.no, 0),
    coalesce(facts.approved, 0),
    coalesce(facts.rejected, 0),
    coalesce(facts.sample_approved, 0),
    coalesce(facts.sample_rejected, 0),
    coalesce(pick_maps.counts, '{}'::pg_catalog.jsonb),
    coalesce(pick_lists.picks, '[]'::pg_catalog.jsonb)
  from app.autonomous_sourcing_role_persona_versions as version_row
  left join found_rows on found_rows.persona_version_id = version_row.id
  left join facts on facts.persona_version_id = version_row.id
  left join pick_maps on pick_maps.persona_version_id = version_row.id
  left join pick_lists on pick_lists.persona_version_id = version_row.id
  where version_row.role_id = p_role_id
  order by version_row.persona_id, version_row.version_number;
$function$;

comment on function private.autonomous_sourcing_role_persona_version_stats(uuid) is
  'PRO-786. The numbers of every persona version of a Role, one row each with zeros filled in: people found (the persisted searches'' returned_count), results of the version, the newest judged verdict of each result, and the current decision of each result with the reject sample reported apart, plus the quick pick counts and the pick lists of the current non-sample rejects that the cluster rule reads. Every person counts once. Reads no note. The one place these numbers are computed; a later ticket that keeps verdicts or decisions elsewhere replaces it whole. Helper, granted to no runtime.';

-- The rule of a persona's exhaustion, in integers. See
-- packages/domain/src/autonomous-sourcing/role-persona-upkeep.ts.
create function private.autonomous_sourcing_role_persona_round_exhausted(
  p_plan_status text,
  p_sent integer,
  p_persisted integer,
  p_new integer,
  p_unsettled integer
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(
    p_plan_status = 'exhausted'
    or (p_plan_status = 'planned' and p_unsettled = 0 and p_sent > 0
      and p_persisted = p_sent and p_new = 0),
    false);
$function$;

comment on function private.autonomous_sourcing_role_persona_round_exhausted(text, integer, integer, integer, integer) is
  'PRO-786. Whether a persona''s newest earlier round left it with nothing new: the plan found every pair exhausted, or every search it sent persisted and stored nobody new. The same rule as the domain function. Helper, granted to no runtime.';

create function private.autonomous_sourcing_role_persona_cluster_is_new(
  p_has_clusters boolean,
  p_total integer,
  p_answered integer,
  p_min integer
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(
    p_has_clusters and (p_answered is null or p_total >= p_answered + p_min),
    false);
$function$;

comment on function private.autonomous_sourcing_role_persona_cluster_is_new(boolean, integer, integer, integer) is
  'PRO-786. Whether a persona''s reject clusters are new since the writer last answered them: the first time, or when the rejects have grown by the policy minimum since. The same rule as the domain function. Helper, granted to no runtime.';

-- The run trigger of a list of reasons: the trigger of the first reason in the order of precedence.
create function private.autonomous_sourcing_role_persona_upkeep_trigger(p_reasons text[])
returns text
language sql
immutable
set search_path = ''
as $function$
  select case first_reason.reason
    when 'first' then 'first'
    when 'brief_changed' then 'brief_changed'
    when 'retire_floor' then 'feedback'
    when 'all_exhausted' then 'feedback'
    when 'feedback' then 'feedback'
    when 'lessons' then 'lessons'
    when 'uncovered_companies' then 'feedback'
  end
  from (
    select precedence.reason
    from pg_catalog.unnest(array[
        'first', 'brief_changed', 'retire_floor', 'all_exhausted', 'feedback', 'lessons',
        'uncovered_companies']::text[]) with ordinality as precedence (reason, reason_position)
    where precedence.reason = any (p_reasons)
    order by precedence.reason_position
    limit 1
  ) as first_reason;
$function$;

comment on function private.autonomous_sourcing_role_persona_upkeep_trigger(text[]) is
  'PRO-786. The persona run trigger of a list of upkeep reasons: the trigger of the first reason in the order first, brief_changed, retire_floor, all_exhausted, feedback, lessons, uncovered_companies; null for none. The same map as the domain. Helper, granted to no runtime.';

-- The quick picks that repeat among the current non-sample rejects of one persona version, from the
-- version's pick lists as the stats helper returns them: the same rule as
-- private.autonomous_sourcing_persona_reject_clusters, which reads the per-company searches. Every
-- reject is in the total, with or without a pick; only the four picks a persona can act on are
-- candidates, in the order a tie is broken. Most frequent first.
create function private.autonomous_sourcing_role_persona_clusters(
  p_picks jsonb,
  p_min integer,
  p_share integer
)
returns table (reason_code text, code_position integer, reject_count integer, total_rejects integer)
language sql
immutable
set search_path = ''
as $function$
  select code.reason_code, code.code_position::integer, counted.reject_count, total.rejected_count
  from pg_catalog.unnest(
      array['wrong_level', 'wrong_background', 'job_hopper', 'location']::text[])
      with ordinality as code (reason_code, code_position)
  cross join lateral (
    select pg_catalog.jsonb_array_length(p_picks)::integer as rejected_count) as total
  cross join lateral (
    select pg_catalog.count(*)::integer as reject_count
    from pg_catalog.jsonb_array_elements(p_picks) as reject (picks)
    where exists (
      select 1 from pg_catalog.jsonb_array_elements_text(reject.picks) as pick (code)
      where pick.code = code.reason_code)) as counted
  where total.rejected_count >= p_min
    and counted.reject_count > 0
    and counted.reject_count::bigint * 100 >= p_share::bigint * total.rejected_count
  order by counted.reject_count desc, code.code_position;
$function$;

comment on function private.autonomous_sourcing_role_persona_clusters(jsonb, integer, integer) is
  'PRO-786. The persona rewrite codes that repeat among a version''s current non-sample rejects (a jsonb array with one array of quick picks for each reject): at least the minimum of rejects, and at least the share of them carrying the code. The same rule as findAutonomousSourcingRejectClusters. Helper, granted to no runtime.';

-- A map of quick pick to count as a list, most frequent first and the pick's name breaking a tie.
create function private.autonomous_sourcing_reject_reason_count_list(p_counts jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'code', entry.key,
      'count', (entry.value #>> '{}')::integer)
    order by (entry.value #>> '{}')::integer desc, entry.key collate pg_catalog."C"),
    '[]'::pg_catalog.jsonb)
  from pg_catalog.jsonb_each(p_counts) as entry (key, value);
$function$;

comment on function private.autonomous_sourcing_reject_reason_count_list(jsonb) is
  'PRO-786. A map of quick pick to count as a list of code and count, most frequent first. Helper, granted to no runtime.';

-- Retires the active personas the Members' decisions keep turning away, and says what became of
-- every active persona. The caller holds the Role's lock and has locked the active personas, and
-- passes the stats helper's rows of their current versions as p_stats, each with personaId and
-- numbers. A non-held persona below the bar (the cycle's pinned minimum of decisions and maximum
-- approval percent, through the company rule's integer helper) is retired low_approval; a held one
-- is flagged and stays. When every active persona is below the bar and none is held, the best stays
-- as floor_kept so the Role is never left with none: the highest approval rate by cross
-- multiplication, then more decisions, then the newest, then the smallest id. The same rule as
-- decideAutonomousSourcingRolePersonaRetirements.
create function private.retire_low_approval_autonomous_sourcing_role_personas(
  p_cycle_id uuid,
  p_stats jsonb,
  p_correlation_id uuid
)
returns table (persona_id uuid, action text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  actions_value jsonb;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
begin
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = p_cycle_id;
  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  if cycle_record.id is null or policy_record.id is null or p_stats is null then
    raise exception using errcode = '55000',
      message = 'The persona retirement needs a cycle, its policy and the personas'' numbers.';
  end if;

  with active as (
    select persona_row.id, persona_row.created_at,
      persona_row.held_by_member_id is not null as held,
      coalesce((stat.numbers ->> 'approved')::integer, 0) as approved,
      coalesce((stat.numbers ->> 'rejected')::integer, 0) as rejected
    from app.autonomous_sourcing_role_personas as persona_row
    left join pg_catalog.jsonb_to_recordset(p_stats) as stat ("personaId" uuid, numbers jsonb)
      on stat."personaId" = persona_row.id
    where persona_row.role_id = cycle_record.role_id and persona_row.status = 'active'
  ),
  rated_rows as (
    select active.*,
      private.autonomous_sourcing_company_low_approval(
        active.approved + active.rejected, active.approved,
        policy_record.persona_retire_min_decisions::integer,
        policy_record.persona_retire_max_approval_percent::integer) as below
    from active
  )
  select coalesce(pg_catalog.jsonb_object_agg(decided.id::text, case
      when decided.is_floor then 'floor_kept'
      when not decided.below then 'kept'
      when decided.held then 'flagged'
      else 'retired' end), '{}'::pg_catalog.jsonb)
  into actions_value
  from (
    select rated.id, rated.held, rated.below,
      (rated.below and not rated.held
        and not exists (
          select 1 from rated_rows as other where not other.below or other.held)
        and not exists (
          select 1 from rated_rows as other
          where other.id <> rated.id
            and (other.approved::bigint * (rated.approved + rated.rejected)
                > rated.approved::bigint * (other.approved + other.rejected)
              or (other.approved::bigint * (rated.approved + rated.rejected)
                  = rated.approved::bigint * (other.approved + other.rejected)
                and (other.approved + other.rejected > rated.approved + rated.rejected
                  or (other.approved + other.rejected = rated.approved + rated.rejected
                    and (other.created_at > rated.created_at
                      or (other.created_at = rated.created_at and other.id < rated.id)))))))
      ) as is_floor
    from rated_rows as rated
  ) as decided;

  with retired as (
    update app.autonomous_sourcing_role_personas as persona_row
    set status = 'retired',
      retired_reason = 'low_approval',
      retired_at = changed_time,
      lock_version = persona_row.lock_version + 1,
      updated_at = changed_time
    where persona_row.role_id = cycle_record.role_id
      and persona_row.status = 'active'
      and persona_row.held_by_member_id is null
      and actions_value ->> persona_row.id::text = 'retired'
    returning persona_row.id, persona_row.current_version_id, persona_row.lock_version
  )
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, before_json, after_json,
    occurred_at
  )
  select 'autonomous_sourcing.role_persona_retired', 'autonomous_sourcing_role_persona',
    retired.id, 'system'::app.actor_kind, p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', cycle_record.role_id,
      'personaId', retired.id,
      'versionId', retired.current_version_id,
      'cycleId', cycle_record.id,
      'reason', 'low_approval',
      'approved', coalesce((stat.numbers ->> 'approved')::integer, 0),
      'rejected', coalesce((stat.numbers ->> 'rejected')::integer, 0),
      'policyVersionId', policy_record.id,
      'lockVersion', retired.lock_version),
    changed_time
  from retired
  left join pg_catalog.jsonb_to_recordset(p_stats) as stat ("personaId" uuid, numbers jsonb)
    on stat."personaId" = retired.id;

  return query
  select entry.key::uuid, entry.value #>> '{}'
  from pg_catalog.jsonb_each(actions_value) as entry (key, value);
end
$function$;

comment on function private.retire_low_approval_autonomous_sourcing_role_personas(uuid, jsonb, uuid) is
  'PRO-786. Retires the active personas of a cycle''s Role whose current version is below the cycle''s pinned approval bar, flags a held one instead, and keeps the best when every persona would go, returning what became of each active persona (kept, retired, flagged or floor_kept). The caller holds the Role''s lock and the personas for update. Audit rows hold ids, the reason and counts only. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 6. The backstop of an exhausted persona
-- ---------------------------------------------------------------------------

-- The planner is given no search for an exhausted persona, and the plan door re-checks its rules
-- under the cycle's lock; this is the last line if either lets a planned search through. A refused
-- query stored as not_sent holds no text and is not a send, so it is allowed.
create function private.refuse_exhausted_autonomous_sourcing_persona_search()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.status = 'planned' and exists (
    select 1 from app.autonomous_sourcing_role_personas as persona_row
    where persona_row.id = new.persona_id
      and persona_row.exhausted_version_id = new.persona_version_id)
  then
    raise exception using errcode = '55000',
      message = 'An exhausted persona version is given no planned search.';
  end if;
  return new;
end
$function$;

comment on function private.refuse_exhausted_autonomous_sourcing_persona_search() is
  'PRO-786. Trigger function of app.autonomous_sourcing_persona_searches: refuses a planned search for a persona version the upkeep marked exhausted, with SQLSTATE 55000. A search stored as not_sent is allowed. Granted to no runtime.';

create trigger autonomous_sourcing_persona_searches_exhausted_persona
  before insert on app.autonomous_sourcing_persona_searches
  for each row execute function private.refuse_exhausted_autonomous_sourcing_persona_search();

-- ---------------------------------------------------------------------------
-- 7. The persona search plan's load door, with the exhausted flag
-- ---------------------------------------------------------------------------

create or replace function private.load_autonomous_sourcing_persona_search_plan_inputs(p_cycle_id uuid)
returns table (outcome text, inputs_json jsonb, summary_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  headroom_record record;
  num_results integer;
  reserve bigint;
  loaded_inputs jsonb;
begin
  if p_cycle_id is null then
    return query select 'invalid_request'::text, null::jsonb, null::jsonb;
    return;
  end if;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;
  if cycle_record.id is null then
    return query select 'not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if cycle_record.persona_mode <> 'role_personas' then
    return query select 'not_role_personas'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if cycle_record.persona_searches_planned_at is not null then
    return query select 'already_planned'::text, null::jsonb,
      private.autonomous_sourcing_persona_search_plan_summary(p_cycle_id);
    return;
  end if;
  if cycle_record.status <> 'planning' then
    return query select 'stale'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  num_results := least(policy_record.profiles_per_search::integer, 100);
  reserve := private.autonomous_sourcing_search_reserve_micro_usd(num_results);
  select headroom_row.cycle_micro_usd, headroom_row.month_micro_usd into headroom_record
  from private.autonomous_sourcing_persona_search_headroom(p_cycle_id) as headroom_row;

  select pg_catalog.jsonb_build_object(
    'cycleId', cycle_record.id,
    'roleId', cycle_record.role_id,
    'limits', pg_catalog.jsonb_build_object(
      'searchesMax', policy_record.searches_per_cycle_max,
      'marketSearchesPerPersona', policy_record.market_searches_per_persona,
      'marketSpendShareMaxPercent', policy_record.market_spend_share_max_percent),
    'numResults', num_results,
    'reserveMicroUsd', reserve,
    'headroom', pg_catalog.jsonb_build_object(
      'cycleMicroUsd', headroom_record.cycle_micro_usd,
      'monthMicroUsd', headroom_record.month_micro_usd),
    'exhaustedFingerprints', coalesce((
      select pg_catalog.jsonb_agg(exhausted_row.fingerprint order by exhausted_row.fingerprint)
      from private.autonomous_sourcing_exhausted_search_fingerprints(
        cycle_record.role_id, policy_record.search_min_new_percent::integer,
        policy_record.search_cooldown_days::integer) as exhausted_row), '[]'::pg_catalog.jsonb),
    'personas', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'personaId', persona_row.id,
        'versionId', version_row.id,
        'exhausted', (persona_row.exhausted_version_id is not null
          and persona_row.exhausted_version_id = persona_row.current_version_id),
        'approvedCount', persona_row.approved_count,
        'rejectedCount', persona_row.rejected_count,
        'createdAt', pg_catalog.to_char(
          pg_catalog.timezone('UTC', persona_row.created_at), 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'titles', version_row.spec_json -> 'titles',
        'employment', version_row.spec_json -> 'employment',
        'locations', version_row.spec_json -> 'locations',
        'sourceCompanies', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'targetCompanyId', company_row.target_company_id,
            'name', target_row.name,
            'domain', target_row.domain,
            'listPosition', coalesce(order_row.list_position, 2147483647),
            'skipReason', private.autonomous_sourcing_persona_search_company_skip(
              cycle_record.role_id, company_row.target_company_id))
            order by company_row.ordinal)
          from app.autonomous_sourcing_role_persona_companies as company_row
          join app.autonomous_sourcing_target_companies as target_row
            on target_row.id = company_row.target_company_id
            and target_row.role_id = company_row.role_id
          left join private.autonomous_sourcing_target_order(cycle_record.role_id) as order_row
            on order_row.target_company_id = company_row.target_company_id
          where company_row.persona_version_id = version_row.id
            and company_row.kind = 'source'), '[]'::pg_catalog.jsonb))
        order by persona_row.created_at, persona_row.id)
      from app.autonomous_sourcing_role_personas as persona_row
      join app.autonomous_sourcing_role_persona_versions as version_row
        on version_row.id = persona_row.current_version_id
        and version_row.persona_id = persona_row.id
      where persona_row.role_id = cycle_record.role_id
        and persona_row.status = 'active'), '[]'::pg_catalog.jsonb))
  into loaded_inputs;

  return query select 'loaded'::text, loaded_inputs, null::jsonb;
end
$function$;

comment on function private.load_autonomous_sourcing_persona_search_plan_inputs(uuid) is
  'PRO-787, PRO-786. Worker only. Everything the persona search planner reads for a role_personas cycle in planning: the pinned policy''s limits, the reserve of a search and the room the caps leave, the fingerprints to skip, and every active persona at its current version with its source companies in target order and each one''s skip reason, and whether the persona upkeep marked it exhausted at that version, which the planner gives no search. Locks nothing and writes nothing. Closed outcomes: loaded, already_planned (with the saved plan''s summary), not_found, invalid_request, not_role_personas, stale.';

-- ---------------------------------------------------------------------------
-- 8. The upkeep door
-- ---------------------------------------------------------------------------

-- Decides, once for a role_personas cycle and before its searches are planned, what the Role's
-- personas need: it retires, flags and marks exhausted from the numbers of the stored results,
-- judgements and current decisions, then names every reason the writer must run again. When one
-- holds it asks for the run in the same transaction and records the reasons and the feedback it
-- froze for that run, so a retirement never lands without the run it forces. A repeat returns the
-- stored row and writes nothing; a refusal writes nothing.
create function private.apply_autonomous_sourcing_role_persona_upkeep(
  p_cycle_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  upkeep_id uuid,
  decision text,
  reasons text[],
  persona_run_id uuid,
  run_outcome text,
  retired_count integer,
  flagged_count integer,
  exhausted_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  cycle_role_id uuid;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  existing_upkeep app.autonomous_sourcing_persona_upkeeps%rowtype;
  latest_run app.autonomous_sourcing_persona_runs%rowtype;
  setting_mode text;
  stats_value jsonb;
  actions_value jsonb;
  clusters_value jsonb := '{}'::pg_catalog.jsonb;
  persona_item record;
  cluster_codes_value text[];
  cluster_total integer;
  answered_total integer;
  cluster_triggered_value boolean;
  round_cycle_id uuid;
  round_plan_status text;
  round_sent integer;
  round_persisted integer;
  round_new integer;
  round_unsettled integer;
  active_before_value integer;
  active_after_value integer;
  active_exhausted integer;
  retired_value integer;
  flagged_value integer;
  exhausted_value integer := 0;
  new_cluster_count integer := 0;
  new_uncovered_value integer := 0;
  retire_floor_value boolean;
  all_exhausted_value boolean;
  reasons_value text[] := array[]::text[];
  decision_value text;
  trigger_value text;
  new_upkeep_id uuid := pg_catalog.gen_random_uuid();
  requested record;
  linked_run_id uuid;
  run_outcome_value text;
  applied_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_cycle_id is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text[],
      null::uuid, null::text, null::integer, null::integer, null::integer;
    return;
  end if;
  select cycle_row.role_id into cycle_role_id
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = p_cycle_id;
  if cycle_role_id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text[],
      null::uuid, null::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = (select role_row.company_id from app.roles as role_row
    where role_row.id = cycle_role_id)
  for share;
  select role_row.* into role_record
  from app.roles as role_row where role_row.id = cycle_role_id for no key update;
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = p_cycle_id for share;

  select upkeep_row.* into existing_upkeep
  from app.autonomous_sourcing_persona_upkeeps as upkeep_row
  where upkeep_row.cycle_id = p_cycle_id;
  if existing_upkeep.id is not null then
    return query select 'replayed'::text, existing_upkeep.id, existing_upkeep.decision,
      existing_upkeep.reasons, existing_upkeep.persona_run_id, existing_upkeep.run_outcome,
      existing_upkeep.retired_count::integer, existing_upkeep.flagged_count::integer,
      existing_upkeep.exhausted_count::integer;
    return;
  end if;

  select setting_row.persona_mode into setting_mode
  from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = cycle_role_id;
  if cycle_record.persona_mode <> 'role_personas' or setting_mode is distinct from 'role_personas'
  then
    return query select 'not_role_personas'::text, null::uuid, null::text, null::text[],
      null::uuid, null::text, null::integer, null::integer, null::integer;
    return;
  end if;
  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.id is null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null
  then
    return query select 'role_inactive'::text, null::uuid, null::text, null::text[],
      null::uuid, null::text, null::integer, null::integer, null::integer;
    return;
  end if;
  if cycle_record.status in ('completed', 'failed') then
    return query select 'cycle_ended'::text, null::uuid, null::text, null::text[],
      null::uuid, null::text, null::integer, null::integer, null::integer;
    return;
  end if;
  if cycle_record.persona_searches_planned_at is not null then
    return query select 'already_planned'::text, null::uuid, null::text, null::text[],
      null::uuid, null::text, null::integer, null::integer, null::integer;
    return;
  end if;

  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;

  -- The personas are locked before anything is read or written, so a Member's edit that got the
  -- Role first has finished and one that comes after waits for this transaction.
  perform 1
  from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.role_id = cycle_role_id and persona_row.status = 'active'
    and persona_row.current_version_id is not null
  order by persona_row.id
  for update;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'personaId', stat_row.persona_id,
      'versionId', stat_row.persona_version_id,
      'held', persona_row.held_by_member_id is not null,
      'numbers', pg_catalog.jsonb_build_object(
        'found', stat_row.found,
        'codePassed', stat_row.code_passed,
        'strong', stat_row.strong,
        'maybe', stat_row.maybe,
        'no', stat_row.no,
        'approved', stat_row.approved,
        'rejected', stat_row.rejected,
        'sampleApproved', stat_row.sample_approved,
        'sampleRejected', stat_row.sample_rejected),
      'rejectReasonCounts', stat_row.reject_reason_counts,
      'rejectPicks', stat_row.reject_picks)
    order by stat_row.persona_id), '[]'::pg_catalog.jsonb)
  into stats_value
  from private.autonomous_sourcing_role_persona_version_stats(cycle_role_id) as stat_row
  join app.autonomous_sourcing_role_personas as persona_row
    on persona_row.id = stat_row.persona_id
    and persona_row.current_version_id = stat_row.persona_version_id
  where persona_row.role_id = cycle_role_id and persona_row.status = 'active';
  active_before_value := pg_catalog.jsonb_array_length(stats_value);

  select coalesce(pg_catalog.jsonb_object_agg(
    retirement.persona_id::text, retirement.action), '{}'::pg_catalog.jsonb)
  into actions_value
  from private.retire_low_approval_autonomous_sourcing_role_personas(
    p_cycle_id, stats_value, p_correlation_id) as retirement;
  retired_value := (select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_each_text(actions_value) as entry (key, value)
    where entry.value = 'retired');
  flagged_value := (select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_each_text(actions_value) as entry (key, value)
    where entry.value = 'flagged');
  retire_floor_value := exists (
    select 1 from pg_catalog.jsonb_each_text(actions_value) as entry (key, value)
    where entry.value = 'floor_kept');

  select run_row.* into latest_run
  from app.autonomous_sourcing_persona_runs as run_row
  where run_row.role_id = cycle_role_id and run_row.status = 'completed'
  order by run_row.completed_at desc, run_row.id desc
  limit 1;

  -- Per persona that stayed active: has its last round at this version left it with nothing new,
  -- and do its rejects make a cluster the writer has not answered yet.
  for persona_item in
    select (stat.value ->> 'personaId')::uuid as persona_id,
      (stat.value ->> 'versionId')::uuid as version_id,
      (stat.value ->> 'held')::boolean as held,
      actions_value ->> (stat.value ->> 'personaId') as action,
      stat.value -> 'rejectPicks' as reject_picks
    from pg_catalog.jsonb_array_elements(stats_value) as stat (value)
    order by (stat.value ->> 'personaId')::uuid
  loop
    if persona_item.action <> 'retired' and not exists (
      select 1 from app.autonomous_sourcing_role_personas as persona_row
      where persona_row.id = persona_item.persona_id
        and persona_row.exhausted_version_id = persona_item.version_id)
    then
      select cycle_persona.cycle_id, cycle_persona.plan_status
      into round_cycle_id, round_plan_status
      from app.autonomous_sourcing_cycle_role_personas as cycle_persona
      where cycle_persona.role_id = cycle_role_id
        and cycle_persona.persona_version_id = persona_item.version_id
        and cycle_persona.cycle_id <> p_cycle_id
      order by cycle_persona.created_at desc, cycle_persona.cycle_id desc
      limit 1;
      if round_cycle_id is not null then
        select (pg_catalog.count(*) filter (where search_row.dispatched_at is not null))::integer,
          (pg_catalog.count(*) filter (where search_row.status = 'persisted'))::integer,
          coalesce(pg_catalog.sum(search_row.profiles_found), 0)::integer,
          (pg_catalog.count(*) filter (
            where search_row.status in ('planned', 'dispatched')))::integer
        into round_sent, round_persisted, round_new, round_unsettled
        from app.autonomous_sourcing_persona_searches as search_row
        where search_row.cycle_id = round_cycle_id
          and search_row.persona_version_id = persona_item.version_id;
        if private.autonomous_sourcing_role_persona_round_exhausted(
          round_plan_status, round_sent, round_persisted, round_new, round_unsettled)
        then
          update app.autonomous_sourcing_role_personas as persona_row
          set exhausted_version_id = persona_item.version_id,
            exhausted_at = applied_time,
            exhausted_cycle_id = p_cycle_id,
            lock_version = persona_row.lock_version + 1,
            updated_at = applied_time
          where persona_row.id = persona_item.persona_id;
          insert into app.audit_events (
            action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at
          ) values (
            'autonomous_sourcing.role_persona_exhausted', 'autonomous_sourcing_role_persona',
            persona_item.persona_id, 'system'::app.actor_kind, p_correlation_id,
            pg_catalog.jsonb_build_object(
              'roleId', cycle_role_id,
              'personaId', persona_item.persona_id,
              'versionId', persona_item.version_id,
              'cycleId', p_cycle_id,
              'roundCycleId', round_cycle_id,
              'planStatus', round_plan_status,
              'sent', round_sent,
              'persisted', round_persisted,
              'newPeople', round_new),
            applied_time);
          exhausted_value := exhausted_value + 1;
          if persona_item.action = 'kept' then
            actions_value := pg_catalog.jsonb_set(
              actions_value, array[persona_item.persona_id::text],
              '"exhausted"'::pg_catalog.jsonb);
          end if;
        end if;
      end if;
    end if;

    select pg_catalog.array_agg(cluster_row.reason_code
        order by cluster_row.reject_count desc, cluster_row.code_position),
      pg_catalog.max(cluster_row.total_rejects)
    into cluster_codes_value, cluster_total
    from private.autonomous_sourcing_role_persona_clusters(
      persona_item.reject_picks, policy_record.persona_rewrite_min_rejects::integer,
      policy_record.persona_rewrite_share_percent::integer) as cluster_row;
    cluster_total := pg_catalog.jsonb_array_length(persona_item.reject_picks);
    cluster_codes_value := coalesce(cluster_codes_value, array[]::text[]);

    -- What the last completed run that answered a cluster of this very version counted it over.
    select upkeep_persona.cluster_total_rejects into answered_total
    from app.autonomous_sourcing_persona_upkeep_personas as upkeep_persona
    join app.autonomous_sourcing_persona_upkeeps as upkeep_row
      on upkeep_row.id = upkeep_persona.upkeep_id and upkeep_row.role_id = upkeep_persona.role_id
    join app.autonomous_sourcing_persona_runs as run_row
      on run_row.id = upkeep_row.persona_run_id and run_row.role_id = upkeep_row.role_id
      and run_row.status = 'completed'
    where upkeep_persona.persona_version_id = persona_item.version_id
      and upkeep_persona.cluster_triggered
    order by upkeep_row.created_at desc, upkeep_row.id desc
    limit 1;

    cluster_triggered_value := persona_item.action <> 'retired' and not persona_item.held
      and private.autonomous_sourcing_role_persona_cluster_is_new(
        pg_catalog.cardinality(cluster_codes_value) > 0, cluster_total, answered_total,
        policy_record.persona_rewrite_min_rejects::integer);
    if cluster_triggered_value then
      new_cluster_count := new_cluster_count + 1;
    end if;
    clusters_value := clusters_value || pg_catalog.jsonb_build_object(
      persona_item.persona_id::text,
      pg_catalog.jsonb_build_object(
        'codes', pg_catalog.to_jsonb(cluster_codes_value),
        'total', cluster_total,
        'triggered', cluster_triggered_value));
  end loop;

  select pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (
      where persona_row.exhausted_version_id = persona_row.current_version_id))::integer
  into active_after_value, active_exhausted
  from app.autonomous_sourcing_role_personas as persona_row
  where persona_row.role_id = cycle_role_id and persona_row.status = 'active'
    and persona_row.current_version_id is not null;
  all_exhausted_value := active_after_value > 0 and active_exhausted = active_after_value;

  -- Top companies of the target list no active persona names as a source and the last completed
  -- run did not already report uncovered. With no persona, or no completed run, every company is
  -- uncovered by definition and the first run is the reason, so none is counted.
  if active_before_value > 0 and latest_run.id is not null then
    select pg_catalog.count(*)::integer into new_uncovered_value
    from (
      select offered.target_company_id
      from private.autonomous_sourcing_role_persona_offerable_companies(cycle_role_id) as offered
      order by offered.list_position
      limit policy_record.persona_company_pool
    ) as pool
    where not exists (
        select 1
        from app.autonomous_sourcing_role_persona_companies as company_row
        join app.autonomous_sourcing_role_personas as persona_row
          on persona_row.current_version_id = company_row.persona_version_id
          and persona_row.role_id = company_row.role_id
        where persona_row.role_id = cycle_role_id and persona_row.status = 'active'
          and company_row.kind = 'source'
          and company_row.target_company_id = pool.target_company_id)
      and not exists (
        select 1 from app.autonomous_sourcing_persona_run_uncovered_companies as uncovered_row
        where uncovered_row.run_id = latest_run.id and uncovered_row.role_id = cycle_role_id
          and uncovered_row.target_company_id = pool.target_company_id);
  end if;

  if active_before_value = 0 or latest_run.id is null then
    reasons_value := pg_catalog.array_append(reasons_value, 'first');
  end if;
  if latest_run.id is not null and latest_run.brief_id is distinct from cycle_record.brief_id then
    reasons_value := pg_catalog.array_append(reasons_value, 'brief_changed');
  end if;
  if retire_floor_value then
    reasons_value := pg_catalog.array_append(reasons_value, 'retire_floor');
  end if;
  if all_exhausted_value then
    reasons_value := pg_catalog.array_append(reasons_value, 'all_exhausted');
  end if;
  if new_cluster_count > 0 then
    reasons_value := pg_catalog.array_append(reasons_value, 'feedback');
  end if;
  if latest_run.id is not null
    and latest_run.learnings_version_id is distinct from cycle_record.learnings_version_id
  then
    reasons_value := pg_catalog.array_append(reasons_value, 'lessons');
  end if;
  if new_uncovered_value > 0 then
    reasons_value := pg_catalog.array_append(reasons_value, 'uncovered_companies');
  end if;
  decision_value := case when pg_catalog.cardinality(reasons_value) > 0 then 'write' else 'reuse' end;
  trigger_value := private.autonomous_sourcing_role_persona_upkeep_trigger(reasons_value);

  if decision_value = 'write' then
    select request_row.outcome, request_row.run_id into requested
    from private.request_autonomous_sourcing_persona_writing(
      cycle_role_id, new_upkeep_id, trigger_value, p_cycle_id, cycle_record.brief_id, null,
      p_correlation_id) as request_row;
    if requested.outcome in ('queued', 'replayed') then
      linked_run_id := requested.run_id;
      run_outcome_value := requested.outcome;
    elsif requested.outcome = 'run_open' then
      run_outcome_value := 'run_open';
    else
      raise exception using errcode = '55000',
        message = 'The persona writer refused a request the upkeep had checked.';
    end if;
  end if;

  insert into app.autonomous_sourcing_persona_upkeeps (
    id, role_id, cycle_id, brief_id, learnings_version_id, policy_version_id, decision, reasons,
    run_trigger, persona_run_id, run_outcome, active_before, active_after, retired_count,
    flagged_count, exhausted_count, new_uncovered_count, created_at
  ) values (
    new_upkeep_id, cycle_role_id, p_cycle_id, cycle_record.brief_id,
    cycle_record.learnings_version_id, cycle_record.policy_version_id, decision_value,
    reasons_value, trigger_value, linked_run_id, run_outcome_value, active_before_value,
    active_after_value, retired_value, flagged_value, exhausted_value, new_uncovered_value,
    applied_time);

  insert into app.autonomous_sourcing_persona_upkeep_personas (
    upkeep_id, role_id, persona_id, persona_version_id, action, held, found, code_passed, strong,
    maybe, no, approved, rejected, sample_approved, sample_rejected, reject_reason_counts,
    cluster_codes, cluster_total_rejects, cluster_triggered, created_at
  )
  select new_upkeep_id, cycle_role_id, (stat.value ->> 'personaId')::uuid,
    (stat.value ->> 'versionId')::uuid,
    actions_value ->> (stat.value ->> 'personaId'),
    (stat.value ->> 'held')::boolean,
    (stat.value -> 'numbers' ->> 'found')::integer,
    (stat.value -> 'numbers' ->> 'codePassed')::integer,
    (stat.value -> 'numbers' ->> 'strong')::integer,
    (stat.value -> 'numbers' ->> 'maybe')::integer,
    (stat.value -> 'numbers' ->> 'no')::integer,
    (stat.value -> 'numbers' ->> 'approved')::integer,
    (stat.value -> 'numbers' ->> 'rejected')::integer,
    (stat.value -> 'numbers' ->> 'sampleApproved')::integer,
    (stat.value -> 'numbers' ->> 'sampleRejected')::integer,
    stat.value -> 'rejectReasonCounts',
    array(select pg_catalog.jsonb_array_elements_text(
      clusters_value -> (stat.value ->> 'personaId') -> 'codes')),
    (clusters_value -> (stat.value ->> 'personaId') ->> 'total')::integer,
    (clusters_value -> (stat.value ->> 'personaId') ->> 'triggered')::boolean,
    applied_time
  from pg_catalog.jsonb_array_elements(stats_value) as stat (value);

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.persona_upkeep_applied', 'autonomous_sourcing_persona_upkeep',
    new_upkeep_id, 'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', cycle_role_id,
      'cycleId', p_cycle_id,
      'upkeepId', new_upkeep_id,
      'decision', decision_value,
      'reasons', pg_catalog.to_jsonb(reasons_value),
      'personaRunId', linked_run_id,
      'runOutcome', run_outcome_value,
      'activeBefore', active_before_value,
      'activeAfter', active_after_value,
      'retired', retired_value,
      'flagged', flagged_value,
      'exhausted', exhausted_value,
      'newUncovered', new_uncovered_value),
    applied_time);

  return query select 'applied'::text, new_upkeep_id, decision_value, reasons_value,
    linked_run_id, run_outcome_value, retired_value, flagged_value, exhausted_value;
end
$function$;

comment on function private.apply_autonomous_sourcing_role_persona_upkeep(uuid, uuid) is
  'PRO-786. Worker only. Once for a role_personas cycle and before its searches are planned: retires the personas the Members'' decisions keep turning away (flagging a held one, keeping the best when every one would go), marks a persona whose last round found nobody new as exhausted at its version, and decides whether the persona writer must run again. When it must, it asks for the run in the same transaction and stores every reason and the feedback frozen for that run. Takes the Company for share, the Role for no key update and the cycle for share, then the active personas for update. A repeat returns the stored row and writes nothing. Closed outcomes: applied, replayed, invalid_request, not_found, not_role_personas, role_inactive, cycle_ended, already_planned. A refusal writes nothing.';

-- ---------------------------------------------------------------------------
-- 9. The feedback door
-- ---------------------------------------------------------------------------

-- What the writer reads about the personas, frozen when the upkeep asked for its run: the reasons
-- and, for each persona that was active then, what became of it, its numbers, how its rejects were
-- spread and its clusters. A run no upkeep asked for, such as a Member's request, has none.
create function private.load_autonomous_sourcing_persona_run_feedback(p_run_id uuid)
returns table (outcome text, feedback_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  upkeep_record app.autonomous_sourcing_persona_upkeeps%rowtype;
begin
  if p_run_id is null then
    return query select 'invalid_request'::text, null::pg_catalog.jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.autonomous_sourcing_persona_runs as run_row where run_row.id = p_run_id)
  then
    return query select 'not_found'::text, null::pg_catalog.jsonb;
    return;
  end if;
  select upkeep_row.* into upkeep_record
  from app.autonomous_sourcing_persona_upkeeps as upkeep_row
  where upkeep_row.persona_run_id = p_run_id;
  if upkeep_record.id is null then
    return query select 'none'::text, null::pg_catalog.jsonb;
    return;
  end if;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'upkeepId', upkeep_record.id,
    'reasons', pg_catalog.to_jsonb(upkeep_record.reasons),
    'personas', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'personaId', upkeep_persona.persona_id,
        'versionId', upkeep_persona.persona_version_id,
        'action', upkeep_persona.action,
        'held', upkeep_persona.held,
        'numbers', pg_catalog.jsonb_build_object(
          'found', upkeep_persona.found,
          'codePassed', upkeep_persona.code_passed,
          'strong', upkeep_persona.strong,
          'maybe', upkeep_persona.maybe,
          'no', upkeep_persona.no,
          'approved', upkeep_persona.approved,
          'rejected', upkeep_persona.rejected,
          'sampleApproved', upkeep_persona.sample_approved,
          'sampleRejected', upkeep_persona.sample_rejected),
        'rejectReasons',
          private.autonomous_sourcing_reject_reason_count_list(upkeep_persona.reject_reason_counts),
        'clusters', (
          select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'code', cluster_code.code,
              'rejects', coalesce(
                (upkeep_persona.reject_reason_counts ->> cluster_code.code)::integer, 0),
              'ofRejects', upkeep_persona.cluster_total_rejects)
            order by cluster_code.code_position), '[]'::pg_catalog.jsonb)
          from pg_catalog.unnest(upkeep_persona.cluster_codes)
            with ordinality as cluster_code (code, code_position)))
        order by upkeep_persona.persona_id)
      from app.autonomous_sourcing_persona_upkeep_personas as upkeep_persona
      where upkeep_persona.upkeep_id = upkeep_record.id), '[]'::pg_catalog.jsonb));
end
$function$;

comment on function private.load_autonomous_sourcing_persona_run_feedback(uuid) is
  'PRO-786. Worker only. The persona upkeep''s reasons and, for each persona that was active when it ran, its action, whether a Member holds it, the nine numbers of its current version, its reject reasons as counts of quick picks and its clusters, as frozen when the upkeep asked for the run. Codes and counts only. Writes nothing. Closed outcomes: loaded, none (no upkeep asked for the run), not_found, invalid_request.';

-- ---------------------------------------------------------------------------
-- 10. The stats door
-- ---------------------------------------------------------------------------

-- The numbers of every persona of a Role, each person counted once, for the Personas view: for each
-- persona (active and retired) the totals over its versions and each version's own numbers, with
-- the retirement rule read on the current version under the current policy. The stats helper
-- computes them; this door only shapes them.
create function private.load_autonomous_sourcing_role_persona_stats(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, stats_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  setting_mode text;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  stats_value jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status)
  then
    return query select 'actor_forbidden'::text, null::pg_catalog.jsonb;
    return;
  end if;
  if p_role_id is null or not exists (
    select 1 from app.roles as role_row where role_row.id = p_role_id)
  then
    return query select 'role_not_found'::text, null::pg_catalog.jsonb;
    return;
  end if;
  select setting_row.persona_mode into setting_mode
  from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = p_role_id;
  if setting_mode is distinct from 'role_personas' then
    return query select 'not_role_personas'::text, null::pg_catalog.jsonb;
    return;
  end if;
  select * into policy_record from private.current_autonomous_sourcing_policy();

  with stats as materialized (
    select stat_row.*
    from private.autonomous_sourcing_role_persona_version_stats(p_role_id) as stat_row
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'personaId', persona_row.id,
      'status', persona_row.status,
      'retiredReason', persona_row.retired_reason,
      'held', persona_row.held_by_member_id is not null,
      'exhausted', persona_row.exhausted_version_id is not null
        and persona_row.exhausted_version_id = persona_row.current_version_id,
      'lowApproval', coalesce(private.autonomous_sourcing_company_low_approval(
        current_stat.approved + current_stat.rejected, current_stat.approved,
        policy_record.persona_retire_min_decisions::integer,
        policy_record.persona_retire_max_approval_percent::integer), false),
      'flagged', persona_row.held_by_member_id is not null
        and coalesce(private.autonomous_sourcing_company_low_approval(
          current_stat.approved + current_stat.rejected, current_stat.approved,
          policy_record.persona_retire_min_decisions::integer,
          policy_record.persona_retire_max_approval_percent::integer), false),
      'totals', (
        select pg_catalog.jsonb_build_object(
          'found', coalesce(pg_catalog.sum(total_stat.found), 0)::integer,
          'codePassed', coalesce(pg_catalog.sum(total_stat.code_passed), 0)::integer,
          'strong', coalesce(pg_catalog.sum(total_stat.strong), 0)::integer,
          'maybe', coalesce(pg_catalog.sum(total_stat.maybe), 0)::integer,
          'no', coalesce(pg_catalog.sum(total_stat.no), 0)::integer,
          'approved', coalesce(pg_catalog.sum(total_stat.approved), 0)::integer,
          'rejected', coalesce(pg_catalog.sum(total_stat.rejected), 0)::integer,
          'sampleApproved',
            coalesce(pg_catalog.sum(total_stat.sample_approved), 0)::integer,
          'sampleRejected',
            coalesce(pg_catalog.sum(total_stat.sample_rejected), 0)::integer)
        from stats as total_stat where total_stat.persona_id = persona_row.id),
      'versions', (
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'versionId', version_row.id,
            'versionNumber', version_row.version_number,
            'origin', version_row.origin,
            'createdAt', version_row.created_at,
            'numbers', pg_catalog.jsonb_build_object(
              'found', version_stat.found,
              'codePassed', version_stat.code_passed,
              'strong', version_stat.strong,
              'maybe', version_stat.maybe,
              'no', version_stat.no,
              'approved', version_stat.approved,
              'rejected', version_stat.rejected,
              'sampleApproved', version_stat.sample_approved,
              'sampleRejected', version_stat.sample_rejected),
            'rejectReasons',
              private.autonomous_sourcing_reject_reason_count_list(version_stat.reject_reason_counts),
            'clusters', (
              select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                  'code', cluster_row.reason_code,
                  'rejects', cluster_row.reject_count,
                  'ofRejects', cluster_row.total_rejects)
                order by cluster_row.reject_count desc, cluster_row.code_position),
                '[]'::pg_catalog.jsonb)
              from private.autonomous_sourcing_role_persona_clusters(
                version_stat.reject_picks,
                policy_record.persona_rewrite_min_rejects::integer,
                policy_record.persona_rewrite_share_percent::integer) as cluster_row))
          order by version_row.version_number), '[]'::pg_catalog.jsonb)
        from app.autonomous_sourcing_role_persona_versions as version_row
        join stats as version_stat on version_stat.persona_version_id = version_row.id
        where version_row.persona_id = persona_row.id and version_row.role_id = p_role_id))
    order by persona_row.created_at, persona_row.id), '[]'::pg_catalog.jsonb)
  into stats_value
  from app.autonomous_sourcing_role_personas as persona_row
  left join stats as current_stat on current_stat.persona_version_id = persona_row.current_version_id
  where persona_row.role_id = p_role_id;

  return query select 'loaded'::text, stats_value;
end
$function$;

comment on function private.load_autonomous_sourcing_role_persona_stats(uuid, uuid, uuid) is
  'PRO-786. Web only. For an active Member: every persona of a role_personas Role, active and retired, with its status, whether it is held and whether it is exhausted at its current version, whether its current version is below the approval bar under the current policy (and so flagged when a Member holds it), the nine numbers summed over its versions and each version''s own numbers, reject reasons and clusters. Each person counts once. Reads no note. Writes nothing. Closed outcomes: loaded, actor_forbidden, role_not_found, not_role_personas.';

-- ---------------------------------------------------------------------------
-- 11. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.guard_autonomous_sourcing_role_persona_exhaustion(),
  private.refuse_exhausted_autonomous_sourcing_persona_search(),
  private.autonomous_sourcing_reject_reason_counts_are_valid(jsonb),
  private.autonomous_sourcing_role_persona_version_stats(uuid),
  private.autonomous_sourcing_role_persona_round_exhausted(text, integer, integer, integer, integer),
  private.autonomous_sourcing_role_persona_cluster_is_new(boolean, integer, integer, integer),
  private.autonomous_sourcing_role_persona_upkeep_trigger(text[]),
  private.autonomous_sourcing_role_persona_clusters(jsonb, integer, integer),
  private.autonomous_sourcing_reject_reason_count_list(jsonb),
  private.retire_low_approval_autonomous_sourcing_role_personas(uuid, jsonb, uuid),
  private.apply_autonomous_sourcing_role_persona_upkeep(uuid, uuid),
  private.load_autonomous_sourcing_persona_run_feedback(uuid),
  private.load_autonomous_sourcing_role_persona_stats(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.apply_autonomous_sourcing_role_persona_upkeep(uuid, uuid),
  private.load_autonomous_sourcing_persona_run_feedback(uuid)
to provena_worker;
grant execute on function
  private.load_autonomous_sourcing_role_persona_stats(uuid, uuid, uuid)
to provena_web;

-- ---------------------------------------------------------------------------
-- 12. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  table_name text;
  door_signature text;
  helper_signature text;
  runtime_role text;
  load_definition text;
  door_signatures constant text[] := array[
    'private.apply_autonomous_sourcing_role_persona_upkeep(uuid, uuid)',
    'private.load_autonomous_sourcing_persona_run_feedback(uuid)',
    'private.load_autonomous_sourcing_role_persona_stats(uuid, uuid, uuid)',
    'private.load_autonomous_sourcing_persona_search_plan_inputs(uuid)'];
  helper_signatures constant text[] := array[
    'private.guard_autonomous_sourcing_role_persona_exhaustion()',
    'private.refuse_exhausted_autonomous_sourcing_persona_search()',
    'private.autonomous_sourcing_reject_reason_counts_are_valid(jsonb)',
    'private.autonomous_sourcing_role_persona_version_stats(uuid)',
    'private.autonomous_sourcing_role_persona_round_exhausted(text, integer, integer, integer, integer)',
    'private.autonomous_sourcing_role_persona_cluster_is_new(boolean, integer, integer, integer)',
    'private.autonomous_sourcing_role_persona_upkeep_trigger(text[])',
    'private.autonomous_sourcing_role_persona_clusters(jsonb, integer, integer)',
    'private.autonomous_sourcing_reject_reason_count_list(jsonb)',
    'private.retire_low_approval_autonomous_sourcing_role_personas(uuid, jsonb, uuid)'];
begin
  foreach table_name in array array[
    'autonomous_sourcing_persona_upkeeps', 'autonomous_sourcing_persona_upkeep_personas'
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_class as relation
      where relation.oid = pg_catalog.to_regclass('app.' || table_name)
        and relation.relrowsecurity)
      or not exists (
        select 1 from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select')
      or pg_catalog.has_table_privilege('provena_web', 'app.' || table_name, 'select')
      or pg_catalog.has_table_privilege('provena_worker', 'app.' || table_name, 'select')
      or not pg_catalog.has_table_privilege('provena_backup', 'app.' || table_name, 'select')
      or not exists (
        select 1 from pg_catalog.pg_trigger as trigger_row
        where trigger_row.tgrelid = pg_catalog.to_regclass('app.' || table_name)
          and trigger_row.tgname = table_name || '_immutable'
          and not trigger_row.tgisinternal)
    then
      raise exception 'The persona upkeep table % lacks its row-level security, grants or trigger.',
        table_name;
    end if;
  end loop;
  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
        'app.autonomous_sourcing_persona_upkeeps'::pg_catalog.regclass,
        'app.autonomous_sourcing_persona_upkeep_personas'::pg_catalog.regclass,
        'app.autonomous_sourcing_role_personas'::pg_catalog.regclass)
      and pg_catalog.char_length(constraint_row.conname) >= 63)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
        'autonomous_sourcing_role_personas_exhausted_version_fkey',
        'autonomous_sourcing_role_personas_exhausted_cycle_fkey',
        'autonomous_sourcing_role_personas_exhausted_check',
        'autonomous_sourcing_persona_upkeeps_cycle_key',
        'autonomous_sourcing_persona_upkeeps_run_key',
        'autonomous_sourcing_persona_upkeeps_link_check',
        'autonomous_sourcing_persona_upkeep_personas_reasons_check',
        'autonomous_sourcing_persona_upkeep_personas_held_check')) <> 8
  then
    raise exception 'The persona upkeep constraints are missing or their names were truncated.';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgname in (
        'autonomous_sourcing_role_personas_exhaustion_guard',
        'autonomous_sourcing_persona_searches_exhausted_persona')
        and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O') <> 2
  then
    raise exception 'The persona upkeep triggers are not bound.';
  end if;
  load_definition := pg_catalog.pg_get_functiondef(
    'private.load_autonomous_sourcing_persona_search_plan_inputs(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(load_definition, 'exhausted_version_id') = 0
    or pg_catalog.strpos(load_definition, '''exhausted''') = 0
    or pg_catalog.strpos(load_definition, '''personas''') = 0
  then
    raise exception 'The persona search plan load door lacks the exhausted key.';
  end if;
  foreach door_signature in array door_signatures loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, door_signature, 'EXECUTE')
        is distinct from (runtime_role = case
          when door_signature like 'private.load_autonomous_sourcing_role_persona_stats%'
            then 'provena_web' else 'provena_worker' end)
      then
        raise exception 'The persona upkeep door % has the wrong grant for %.',
          door_signature, runtime_role;
      end if;
    end loop;
  end loop;
  foreach helper_signature in array helper_signatures loop
    foreach runtime_role in array array[
      'provena_web', 'provena_worker', 'provena_backup', 'provena_release_operator',
      'anon', 'authenticated', 'service_role']::text[] loop
      if pg_catalog.has_function_privilege(runtime_role, helper_signature, 'EXECUTE') then
        raise exception 'The persona upkeep helper % is granted to %.',
          helper_signature, runtime_role;
      end if;
    end loop;
  end loop;
end
$check$;

-- Additive: nullable columns on a persona, two tables, helpers, a trigger, a replaced function with
-- the same signature and one more key, and doors that nothing calls yet. The persona writer's step
-- reads the feedback door, so the worker's own minimum moves to this revision in the build; the
-- ledger floor stays where the previous head left it, because an older build does not call
-- anything that exists only here.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129200342', '20261127081500', null);

reset search_path;
reset role;

commit;
