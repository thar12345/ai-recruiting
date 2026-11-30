begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-768. What worked: the funnel of people through a search, for one Role's kind of job, read from the
-- outcome record (PRO-766) under the client's data-use rule. Four questions, each answered by a door:
--   the funnel      how many people were reviewed, approved by the CPL, contacted, replied, replied with
--                   interest, sent to the client, approved by the client, interviewed and hired, and the rate
--                   at each step, in total or by the employer, the employer's job, the way the person was
--                   found, the market signals live then, the target company or the Role
--   companies       the same nine steps for each of a list of tracked companies the people came from
--   reasons         the most common CPL reject reasons and client pass reasons
--   said versus did how people from companies the brief named fared against the others, for one client
--
-- The client is always the Role's: no door takes a client, so no caller can widen what it reads. Two scopes:
-- this client (its own events, always) and pooled (those and other clients' events whose training-use flag
-- allowed it when the event happened). The opt-in rule lives in one helper, private.outcome_stats_units,
-- which every door reads: an event of another client counts only when both its stamp and the policy in force
-- at its time, read now from app.company_data_use_policies, say allowed, so a policy recorded later with an
-- earlier date takes the event out before the restamp walk has caught up. Unknown is no.
--
-- A figure is always inside one kind of role. app.talent_role_kinds holds each Role's function and
-- seniority range, as the role brief reads them; only TypeScript's title rules know a Role's function, so the
-- hourly talent intelligence sweep records them through the two kind doors. A Role with no recorded kind, or
-- with function other, has only its own client's events and answers pooled as unavailable.
--
-- A unit is one person for one Role, counted by the step they reached, not by event; it is in the window when
-- its earliest counted event is inside outcome_stats_window_months, and then all its counted events are used.
-- A person erased from the record and a person shown only as a reject sample are left out. A rate is withheld
-- unless outcome_stats_minimum_sample people reached the step before; the counts are always returned.
-- Results carry counts, rates, codes, words, tracked company ids, and the client's own Role ids and target
-- company names only under this client; never a person, a client or a count of contributing clients.
--
-- It reads the outcome record and changes no table except two indexes on app.outcome_events. Doors, none of
-- which raises for a business refusal:
--   private.load_outcome_funnel_for_role             worker   the funnel
--   private.load_company_outcomes_for_role           worker   the steps for a list of tracked companies
--   private.load_reject_reasons_for_role             worker   CPL reject and client pass reasons
--   private.load_client_said_versus_did              worker   named against not named companies
--   private.load_talent_role_kind_inputs             worker   the next page of Roles with what their kind needs
--   private.record_talent_role_kinds                 worker   writes a page of kinds
--   the same four reads with _for_member appended    web      an active Member
--
-- The sweep walks every Role in key order across runs: app.talent_role_kind_cursors keeps the place, so a run
-- that stops at its round limit is continued by the next one rather than started again, and a Role past the
-- first pages is still reached, corrected or removed. The page of Roles a sweep run reads and the cursor that
-- moves past it are one call of load_talent_role_kind_inputs; a page whose write then fails is read
-- again one lap later, which only delays that Role's kind.
--
-- Lock order. The read doors take no lock and write nothing. load_talent_role_kind_inputs takes the one row of
-- app.talent_role_kind_cursors, skipping it when another run holds it, and reads app.roles without a lock.
-- record_talent_role_kinds locks the rows of app.talent_role_kinds it will change, in role_id order. Each
-- insert into app.talent_role_kinds takes FOR KEY SHARE on its app.roles row through talent_role_kinds_role_fkey;
-- that conflicts only with a delete of the Role or a change of its key, and neither happens. No door waits on
-- app.talent_role_kinds while holding a lock on app.roles, so there is no cycle. The foreign key stays because
-- Roles are never deleted.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.company_data_use_policies') is null
    or pg_catalog.to_regclass('app.outcome_events') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regclass('app.role_brains') is null
    or pg_catalog.to_regclass('app.role_brain_versions') is null
    or pg_catalog.to_regclass('app.role_brain_approvals') is null
    or pg_catalog.to_regclass('app.talent_role_function_assignments') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_companies') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
        where attribute_row.attrelid = 'app.outcome_events'::pg_catalog.regclass
          and not attribute_row.attisdropped
          and attribute_row.attname in (
            'id', 'person_id', 'person_detached_at', 'role_id', 'company_id', 'occurred_at', 'stage',
            'outcome', 'reason_list', 'reason_codes', 'employer_status', 'employer_market_company_id',
            'employer_function', 'employer_seniority_min', 'employer_seniority_max', 'found_path',
            'found_target_company_id', 'found_source_group', 'found_market_signal_kinds',
            'shown_as_reject_sample', 'training_use', 'superseded_by_event_id')) <> 22
    or pg_catalog.to_regprocedure(
      'private.company_training_use_allowed_at(uuid,timestamp with time zone)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or pg_catalog.to_regprocedure('private.talent_intelligence_policy_limits()') is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or pg_catalog.to_regprocedure('private.role_brain_seniority_band_is_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_name_key(text)') is null
    or (select pg_catalog.max(limit_row.ordinal)
        from private.talent_intelligence_policy_limits() as limit_row) is distinct from 51
  then
    raise exception 'The outcome stats prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.talent_role_kinds') is not null
    or pg_catalog.to_regclass('app.talent_role_kind_cursors') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in ('outcome_stats_window_months', 'outcome_stats_minimum_sample')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and (proc_row.proname like 'outcome\_stat%'
          or proc_row.proname like 'load\_outcome\_%'
          or proc_row.proname like 'load\_company\_outcomes%'
          or proc_row.proname like 'load\_reject\_reasons%'
          or proc_row.proname like 'load\_client\_said\_versus\_did%'
          or proc_row.proname like '%talent\_role\_kind%'
          or proc_row.proname in (
            'talent_role_seniority_rank', 'talent_role_bands_overlap', 'outcome_reason_code_group',
            'outcome_step_rate_bp', 'outcome_funnel_json', 'company_outcomes_json',
            'reject_reasons_json', 'said_versus_did_json')))
  then
    raise exception 'An outcome stats object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy: the window and the minimum sample
-- ---------------------------------------------------------------------------

-- The policy version is immutable and adding a defaulted column fires no row trigger, so version 1 and every
-- later version read these values without an update. The minimum sample check is the floor of D12 itself: no
-- version can ever hold fewer than 10, whatever limit a Member is given. A rate is withheld below it.
alter table app.talent_intelligence_policy_versions
  add column outcome_stats_window_months smallint not null default 18,
  add column outcome_stats_minimum_sample smallint not null default 10,
  add constraint talent_intelligence_policy_versions_outcome_window_check check (
    outcome_stats_window_months between 1 and 120),
  add constraint talent_intelligence_policy_versions_outcome_sample_check check (
    outcome_stats_minimum_sample between 10 and 10000);

comment on column app.talent_intelligence_policy_versions.outcome_stats_window_months is
  'PRO-768. Whole months the outcome stats doors look back: a person counts when their earliest counted event is this recent. 18 by default. Read by every outcome stats door at the time of the read.';
comment on column app.talent_intelligence_policy_versions.outcome_stats_minimum_sample is
  'PRO-768. A rate or a share is returned only when at least this many people reached the step before it; below that the counts are returned and the rate is withheld. 10 by default and never below 10 in any version. Read by every outcome stats door at the time of the read.';

create or replace function private.talent_intelligence_policy_limits()
returns table (ordinal integer, setting_key text, kind text, minimum numeric, maximum numeric)
language sql
immutable
security definer
set search_path = ''
as $function$
  select limit_row.ordinal, limit_row.setting_key, limit_row.kind, limit_row.minimum, limit_row.maximum
  from (values
    (1, 'daily_cap_micro_usd', 'integer', 1000000, 500000000),
    (2, 'reservation_timeout_minutes', 'integer', 5, 1440),
    (3, 'company_lookup_reserve_micro_usd', 'integer', 1000, 100000),
    (4, 'peer_tracking_daily_limit', 'integer', 0, 200),
    (5, 'manual_refresh_daily_limit', 'integer', 0, 10),
    (6, 'manual_refresh_max_companies', 'integer', 1, 2000),
    (7, 'refresh_headcount_move_min_percent', 'integer', 1, 100),
    (8, 'refresh_headcount_move_min_people', 'integer', 1, 10000),
    (9, 'refresh_openness_move_min_points', 'integer', 1, 100),
    (10, 'market_leadership_arrival_fade_months', 'integer', 1, 120),
    (11, 'market_tender_offer_fade_months', 'integer', 1, 120),
    (12, 'company_enrichment_reserve_micro_usd', 'integer', 100000, 5000000),
    (13, 'crustdata_credit_price_micro_usd', 'integer', 10000, 2000000),
    (14, 'company_enrichment_daily_limit_micro_usd', 'integer', 0, 500000000),
    (15, 'company_enrichment_not_found_retry_days', 'integer', 30, 365),
    (16, 'market_recent_raise_months', 'integer', 1, 36),
    (17, 'market_recent_raise_strength_level', 'integer', 1, 3),
    (18, 'market_function_shrinking_months', 'integer', 3, 24),
    (19, 'market_function_shrinking_min_decline_percent', 'integer', 1, 100),
    (20, 'market_function_shrinking_high_decline_percent', 'integer', 1, 100),
    (21, 'market_function_shrinking_min_team_headcount', 'integer', 1, 10000),
    (22, 'market_function_shrinking_min_gap_percent', 'integer', 1, 100),
    (23, 'market_hiring_slowdown_average_months', 'integer', 3, 12),
    (24, 'market_hiring_slowdown_min_drop_percent', 'integer', 1, 100),
    (25, 'market_hiring_slowdown_min_average_open_jobs', 'integer', 1, 100000),
    (26, 'market_hiring_slowdown_strength_level', 'integer', 1, 3),
    (27, 'market_enrichment_fresh_days', 'integer', 31, 365),
    (28, 'company_as_of_headcount_tolerance_months', 'integer', 1, 12),
    (29, 'company_early_joiner_headcount_under', 'integer', 2, 100000),
    (30, 'company_early_joiner_before_stage_rank', 'integer', 1, 11),
    (31, 'tenure_baseline_min_company_stints', 'integer', 10, 1000),
    (32, 'tenure_baseline_min_size_band_stints', 'integer', 10, 10000),
    (33, 'tenure_baseline_max_age_years', 'integer', 1, 30),
    (34, 'tenure_typical_from_percent', 'integer', 1, 99),
    (35, 'tenure_longer_from_percent', 'integer', 101, 199),
    (36, 'tenure_much_longer_from_percent', 'integer', 200, 1000),
    (37, 'profile_refresh_stale_after_days', 'integer', 30, 730),
    (38, 'profile_refresh_min_interval_days', 'integer', 7, 365),
    (39, 'profile_refresh_not_found_retry_days', 'integer', 30, 365),
    (40, 'profile_refresh_reserve_micro_usd', 'integer', 100000, 5000000),
    (41, 'profile_refresh_daily_limit_micro_usd', 'integer', 0, 500000000),
    (42, 'role_study_max_age_days', 'integer', 7, 365),
    (43, 'role_study_sample_limit', 'integer', 30, 500),
    (44, 'role_study_minimum_sample', 'integer', 10, 500),
    (45, 'role_study_feeder_minimum_people', 'integer', 3, 50),
    (46, 'role_study_title_minimum_people', 'integer', 2, 50),
    (47, 'role_study_minimum_companies', 'integer', 1, 50),
    (48, 'role_study_size_range_percent', 'integer', 110, 2000),
    (49, 'role_study_reserve_micro_usd_per_result', 'integer', 1000, 100000),
    (50, 'role_study_daily_limit_micro_usd', 'integer', 0, 500000000),
    (51, 'role_study_peer_tracking_count', 'integer', 0, 25),
    (52, 'outcome_stats_window_months', 'integer', 3, 60),
    (53, 'outcome_stats_minimum_sample', 'integer', 10, 1000)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds. PRO-756 added the leadership arrival and tender offer fades. PRO-754 added the company enrichment reserve, the Crustdata credit price, the enrichment daily limit and the not found retry days. PRO-755 added the market data rule settings: the recent raise months and strength, the team shrinking window, declines, minimum team and gap, the hiring slowdown average, drop, minimum average and strength, and the days an enrichment stays fresh. PRO-758 added the as of headcount tolerance and the two early joiner settings. PRO-761 added the tenure baseline minimums, age limit and comparison percentages. PRO-765 added the profile refresh stale age, minimum interval, not found wait, reserve and daily limit. PRO-760 added the role study age, sample limit, minimum sample, feeder and title minimums, minimum companies, size range, reserve per result, daily limit and peer count. PRO-768 added the outcome stats window and minimum sample.';

-- ---------------------------------------------------------------------------
-- 2. Pure helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The Role Brain's seniority ladder, lowest first. The domain's roleBrainSeniorityLevels is the same list.
create function private.talent_role_seniority_rank(p_level text)
returns integer
language sql
immutable
security definer
set search_path = ''
as $function$
  select pg_catalog.array_position(
    array['junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive'], p_level) - 1
$function$;

-- Whether two seniority ranges share at least one level. False, never null, when a level is not on the ladder.
create function private.talent_role_bands_overlap(
  p_min_a text,
  p_max_a text,
  p_min_b text,
  p_max_b text
)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    private.talent_role_seniority_rank(p_min_a) <= private.talent_role_seniority_rank(p_max_b)
    and private.talent_role_seniority_rank(p_max_a) >= private.talent_role_seniority_rank(p_min_b),
    false)
$function$;

-- Of the people who reached the step before, the share who also reached this one, in basis points rounded
-- down; null when fewer than the minimum reached the step before, or nobody did.
create function private.outcome_step_rate_bp(
  p_continued integer,
  p_previous integer,
  p_minimum integer
)
returns integer
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_continued is null or p_previous is null or p_minimum is null then null
    when p_previous = 0 or p_previous < p_minimum then null
    else ((p_continued::bigint * 10000) / p_previous)::integer
  end
$function$;

-- The word a reason code is counted under: a code naming one Role's Brain item means something only for that
-- Role, so all of them are counted as role_brain_item.
create function private.outcome_reason_code_group(p_code text)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_code ~ '^(brain:.+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
      then 'role_brain_item'
    else p_code
  end
$function$;

-- The start of the window: whole calendar months before the instant, in UTC so the answer does not depend on
-- the session's time zone.
create function private.outcome_stats_window_start(p_as_of timestamptz, p_months integer)
returns timestamptz
language sql
immutable
security definer
set search_path = ''
as $function$
  select ((p_as_of at time zone 'UTC') - pg_catalog.make_interval(months => p_months)) at time zone 'UTC'
$function$;

-- ---------------------------------------------------------------------------
-- 3. app.talent_role_kinds
-- ---------------------------------------------------------------------------

create table app.talent_role_kinds (
  role_id uuid not null,
  function_key text not null,
  seniority_min text not null,
  seniority_max text not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint talent_role_kinds_pkey primary key (role_id),
  constraint talent_role_kinds_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint talent_role_kinds_function_check check (
    private.talent_role_function_is_known(function_key)),
  constraint talent_role_kinds_seniority_check check (
    private.talent_role_seniority_rank(seniority_min) is not null
    and private.talent_role_seniority_rank(seniority_max) is not null
    and private.talent_role_seniority_rank(seniority_min)
      <= private.talent_role_seniority_rank(seniority_max))
);

comment on table app.talent_role_kinds is
  'PRO-768. The kind of job each Role is hired for, as the role brief reads it: the function (a Member''s correction, else the title rule) and the seniority range of the approved Role Brain''s band. Recorded by the talent intelligence sweep so SQL can keep the outcome stats inside one kind of role, since only TypeScript knows the title rules. A Role with no row has no known kind; an archived Role keeps its kind. Holds no personal data. Written only by private.record_talent_role_kinds and rebuilt by the sweep.';
comment on column app.talent_role_kinds.function_key is
  'One of the closed list in private.talent_role_function_is_known. other is a kind the stats treat as no kind, because every Role of function other would otherwise be compared with every other.';
comment on column app.talent_role_kinds.seniority_min is
  'The lowest level of the Role''s band on the Role Brain ladder: junior, mid, senior, lead, manager, director or executive.';
comment on column app.talent_role_kinds.seniority_max is
  'The highest level of the Role''s band, not below seniority_min.';

create index talent_role_kinds_function_idx
  on app.talent_role_kinds (function_key);

create table app.talent_role_kind_cursors (
  walk text not null,
  after_role_id uuid,
  laps_completed bigint not null default 0,
  last_lap_completed_at timestamptz,
  scanned_total bigint not null default 0,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint talent_role_kind_cursors_pkey primary key (walk),
  constraint talent_role_kind_cursors_walk_check check (walk in ('kind_sweep')),
  constraint talent_role_kind_cursors_counts_check check (
    laps_completed >= 0 and scanned_total >= 0),
  constraint talent_role_kind_cursors_lap_check check (
    (laps_completed = 0) = (last_lap_completed_at is null))
);

comment on table app.talent_role_kind_cursors is
  'PRO-768. Where the sweep that records each Role''s kind has got to, by Role key, so a walk over more Roles than one run reads resumes where it stopped instead of starting again. One row, seeded here. No personal data.';
comment on column app.talent_role_kind_cursors.after_role_id is
  'PRO-768. The last Role key the walk read; null at the start of a lap. A Role that was deleted since is no problem: the walk reads keys greater than it.';

insert into app.talent_role_kind_cursors (walk) values ('kind_sweep');

do $tables$
declare table_name text;
begin
  foreach table_name in array array['talent_role_kinds', 'talent_role_kind_cursors'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader',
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
-- 4. Read indexes on app.outcome_events
-- ---------------------------------------------------------------------------

-- Every scope reads the current, attached events of the Roles of one kind, a few hundred Roles, so the
-- events come by Role. The older indexes name a person or a source, not a Role.
create index outcome_events_role_unit_idx
  on app.outcome_events (role_id, person_id, occurred_at)
  where superseded_by_event_id is null and person_id is not null;

-- The pooled scope reads other clients' events, and only those stamped allowed can count.
create index outcome_events_company_policy_idx
  on app.outcome_events (company_id, occurred_at)
  where superseded_by_event_id is null and training_use = 'allowed';

comment on index app.outcome_events_role_unit_idx is
  'PRO-768. The outcome stats doors read the current events of the Roles of one kind by Role and person.';
comment on index app.outcome_events_company_policy_idx is
  'PRO-768. The pooled outcome stats read the current events of other clients that were stamped allowed.';

-- ---------------------------------------------------------------------------
-- 5. The one place the rules live
-- ---------------------------------------------------------------------------

-- The Role a door was asked about: its client and its kind. No row when the Role does not exist. The kind is
-- the Role's own row of app.talent_role_kinds; with none, or with function other, the basis is role_only and
-- the kind columns are null.
create function private.outcome_stats_role_scope(p_role_id uuid)
returns table (
  role_id uuid,
  company_id uuid,
  kind_basis text,
  function_key text,
  seniority_min text,
  seniority_max text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select role_row.id, role_row.company_id,
    case when kind_row.role_id is not null and kind_row.function_key <> 'other'
      then 'role_kind' else 'role_only' end,
    case when kind_row.role_id is not null and kind_row.function_key <> 'other'
      then kind_row.function_key end,
    case when kind_row.role_id is not null and kind_row.function_key <> 'other'
      then kind_row.seniority_min end,
    case when kind_row.role_id is not null and kind_row.function_key <> 'other'
      then kind_row.seniority_max end
  from app.roles as role_row
  left join app.talent_role_kinds as kind_row on kind_row.role_id = role_row.id
  where role_row.id = p_role_id
$function$;

-- One row for each person and Role (a unit) that counts for the asked Role, with the steps the unit reached
-- and what is known about it. This is where every rule of the outcome stats lives, so every door applies it:
--   * current: an event nothing supersedes, whose person is still attached
--   * of the kind: the asked Role's own kind (function and a shared seniority level), or only the asked Role
--     when it has no kind; under this_client only the asked Role's client's Roles
--   * opt-in: an event of the asked Role's client always counts; an event of another client counts only under
--     pooled, and only when its stamp is allowed and the policy in force at its time, read now, is allowed too.
--     Both must say yes, so a policy recorded later with an earlier date takes the event out before the
--     restamp walk has run, and unknown is no. A client's policy is read as the spans between its effective
--     dates, which gives the same answer as private.company_training_use_allowed_at at every instant, and each
--     event is read once, inside the span that allows it, by the client's index of events stamped allowed
--   * unit: a person for a Role, kept when its earliest counted event is inside the window and none of its
--     counted events was shown as a reject sample
-- An invalid scope, or pooled for a Role with no kind, returns no rows; the doors refuse those first. Takes
-- no lock and writes nothing. p_as_of moves only the upper bound of the events read and the start of the
-- window. Everything else is read as it stands now: whether an event is superseded, its training-use stamp,
-- the client's data-use policy rows, the Roles' recorded kinds and the policy's window and minimum sample.
create function private.outcome_stats_units(
  p_role_id uuid,
  p_scope text,
  p_as_of timestamptz
)
returns table (
  role_id uuid,
  person_id uuid,
  own_client boolean,
  first_at timestamptz,
  reviewed boolean,
  cpl_approved boolean,
  contacted boolean,
  replied boolean,
  replied_interested boolean,
  sent_to_client boolean,
  client_approved boolean,
  interviewed boolean,
  hired boolean,
  step_mask integer,
  cpl_rejected boolean,
  client_passed boolean,
  employer_key text,
  employer_market_company_id uuid,
  employer_function text,
  employer_seniority_min text,
  employer_seniority_max text,
  source_group_key text,
  signal_kinds text[],
  target_name_key text,
  target_name text,
  target_id uuid,
  target_created_at timestamptz,
  cpl_reject_codes jsonb,
  client_pass_codes jsonb
)
language sql
stable
security definer
set search_path = ''
as $function$
  with scope_row as (
    select scope_source.*
    from private.outcome_stats_role_scope(p_role_id) as scope_source
  ),
  window_row as (
    select private.outcome_stats_window_start(
      p_as_of, policy_source.outcome_stats_window_months::integer) as window_start
    from private.current_talent_intelligence_policy() as policy_source
  ),
  roles_in_kind as materialized (
    select role_row.id as role_id, role_row.company_id
    from scope_row as s
    join app.talent_role_kinds as kind_row
      on s.kind_basis = 'role_kind'
      and kind_row.function_key = s.function_key
      and private.talent_role_bands_overlap(
        kind_row.seniority_min, kind_row.seniority_max, s.seniority_min, s.seniority_max)
    join app.roles as role_row on role_row.id = kind_row.role_id
    where p_scope = 'pooled' or (p_scope = 'this_client' and role_row.company_id = s.company_id)
    union all
    select role_row.id, role_row.company_id
    from scope_row as s
    join app.roles as role_row on role_row.id = s.role_id
    where s.kind_basis = 'role_only' and p_scope = 'this_client'
  ),
  own_roles as materialized (
    select kind_role.role_id
    from roles_in_kind as kind_role
    where kind_role.company_id = (select s.company_id from scope_row as s)
  ),
  policy_spans as materialized (
    select span.company_id, span.effective_from, span.next_from
    from (
      select dedup.company_id, dedup.effective_from, dedup.training_use,
        pg_catalog.lead(dedup.effective_from) over (
          partition by dedup.company_id order by dedup.effective_from) as next_from
      from (
        select distinct on (policy_row.company_id, policy_row.effective_from)
          policy_row.company_id, policy_row.effective_from, policy_row.training_use
        from app.company_data_use_policies as policy_row
        where p_scope = 'pooled'
          and policy_row.company_id in (
            select other.company_id from roles_in_kind as other
            where other.company_id <> (select s.company_id from scope_row as s))
        order by policy_row.company_id, policy_row.effective_from,
          policy_row.recorded_at desc, policy_row.id desc
      ) as dedup
    ) as span
    where span.training_use = 'allowed'
  ),
  counted as (
    select event_row.id, event_row.role_id, event_row.person_id, event_row.occurred_at,
      event_row.stage, event_row.outcome, event_row.reason_list, event_row.reason_codes,
      event_row.employer_status, event_row.found_path,
      coalesce(event_row.shown_as_reject_sample, false) as reject_sample,
      true as own
    from scope_row as s
    cross join own_roles as own_role
    join app.outcome_events as event_row
      on event_row.role_id = own_role.role_id and event_row.company_id = s.company_id
    where event_row.superseded_by_event_id is null
      and event_row.person_id is not null
      and event_row.occurred_at <= p_as_of
    union all
    select event_row.id, event_row.role_id, event_row.person_id, event_row.occurred_at,
      event_row.stage, event_row.outcome, event_row.reason_list, event_row.reason_codes,
      event_row.employer_status, event_row.found_path,
      coalesce(event_row.shown_as_reject_sample, false),
      false
    from policy_spans as span
    join app.outcome_events as event_row
      on event_row.company_id = span.company_id
      and event_row.training_use = 'allowed'
      and event_row.occurred_at >= span.effective_from
      and (span.next_from is null or event_row.occurred_at < span.next_from)
    join roles_in_kind as other_role
      on other_role.role_id = event_row.role_id and other_role.company_id = event_row.company_id
    where event_row.superseded_by_event_id is null
      and event_row.person_id is not null
      and event_row.occurred_at <= p_as_of
  ),
  units as (
    select counted.role_id, counted.person_id,
      pg_catalog.bool_and(counted.own) as own_client,
      pg_catalog.min(counted.occurred_at) as first_at,
      pg_catalog.bool_or(counted.stage = 'cpl_reviewed') as reviewed,
      pg_catalog.bool_or(counted.stage = 'cpl_reviewed' and counted.outcome = 'approved') as cpl_approved,
      pg_catalog.bool_or(counted.stage = 'contacted') as contacted,
      pg_catalog.bool_or(counted.stage = 'replied') as replied,
      pg_catalog.bool_or(counted.stage = 'replied' and counted.outcome = 'interested') as replied_interested,
      pg_catalog.bool_or(counted.stage in ('submitted', 'client_decided', 'introduced')) as sent_to_client,
      pg_catalog.bool_or((counted.stage = 'client_decided' and counted.outcome = 'approved') or counted.stage = 'introduced') as client_approved,
      pg_catalog.bool_or(counted.stage in ('interviewing', 'offer', 'offer_declined', 'hired')) as interviewed,
      pg_catalog.bool_or(counted.stage = 'hired') as hired,
      pg_catalog.bool_or(counted.stage = 'cpl_reviewed' and counted.outcome = 'rejected') as cpl_rejected,
      pg_catalog.bool_or(counted.stage = 'client_decided' and counted.outcome = 'passed') as client_passed,
      (pg_catalog.array_agg(counted.id order by counted.occurred_at, counted.id)
        filter (where counted.employer_status = 'known'))[1] as employer_event_id,
      (pg_catalog.array_agg(counted.id order by counted.occurred_at, counted.id)
        filter (where counted.found_path <> 'unknown'))[1] as found_event_id
    from counted
    group by counted.role_id, counted.person_id
    having pg_catalog.min(counted.occurred_at) >= (select w.window_start from window_row as w)
      and not pg_catalog.bool_or(counted.reject_sample)
  ),
  reasons as (
    select counted.role_id, counted.person_id,
      coalesce(pg_catalog.jsonb_agg(distinct pg_catalog.jsonb_build_object(
        'list', counted.reason_list,
        'code', private.outcome_reason_code_group(code_row.code)))
        filter (where counted.stage = 'cpl_reviewed'), '[]'::jsonb) as cpl_reject_codes,
      coalesce(pg_catalog.jsonb_agg(distinct pg_catalog.jsonb_build_object(
        'list', counted.reason_list,
        'code', private.outcome_reason_code_group(code_row.code)))
        filter (where counted.stage = 'client_decided'), '[]'::jsonb) as client_pass_codes
    from counted
    cross join lateral pg_catalog.unnest(counted.reason_codes) as code_row(code)
    where (counted.stage = 'cpl_reviewed' and counted.outcome = 'rejected')
      or (counted.stage = 'client_decided' and counted.outcome = 'passed')
    group by counted.role_id, counted.person_id
  )
  select units.role_id, units.person_id, units.own_client, units.first_at,
    units.reviewed, units.cpl_approved, units.contacted, units.replied, units.replied_interested,
    units.sent_to_client, units.client_approved, units.interviewed, units.hired,
    (units.reviewed::integer
      | (units.cpl_approved::integer << 1)
      | (units.contacted::integer << 2)
      | (units.replied::integer << 3)
      | (units.replied_interested::integer << 4)
      | (units.sent_to_client::integer << 5)
      | (units.client_approved::integer << 6)
      | (units.interviewed::integer << 7)
      | (units.hired::integer << 8)) as step_mask,
    units.cpl_rejected, units.client_passed,
    case when employer_event.id is null then 'unknown'
      when employer_event.employer_market_company_id is null then 'untracked'
      else 'tracked' end as employer_key,
    employer_event.employer_market_company_id,
    employer_event.employer_function,
    employer_event.employer_seniority_min,
    employer_event.employer_seniority_max,
    case found_event.found_path
      when 'autonomous_search' then coalesce(found_event.found_source_group, 'autonomous_untargeted')
      when 'chat_search' then 'chat_search'
      when 'chat_import' then 'chat_import'
      else 'unknown' end as source_group_key,
    case when found_event.found_path = 'autonomous_search'
      then found_event.found_market_signal_kinds end as signal_kinds,
    case when units.own_client
      then private.autonomous_sourcing_company_name_key(target_row.name) end as target_name_key,
    case when units.own_client then target_row.name end as target_name,
    case when units.own_client then target_row.id end as target_id,
    case when units.own_client then target_row.created_at end as target_created_at,
    coalesce(reasons.cpl_reject_codes, '[]'::jsonb) as cpl_reject_codes,
    coalesce(reasons.client_pass_codes, '[]'::jsonb) as client_pass_codes
  from units
  left join app.outcome_events as employer_event on employer_event.id = units.employer_event_id
  left join app.outcome_events as found_event on found_event.id = units.found_event_id
  left join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = found_event.found_target_company_id
  left join reasons on reasons.role_id = units.role_id and reasons.person_id = units.person_id
$function$;

-- ---------------------------------------------------------------------------
-- 6. The answers, built from the units
-- ---------------------------------------------------------------------------

-- What every answer says about itself: the Role, the scope, the kind it was held to, the window and the
-- minimum sample as read now, and the policy version they came from. Never a client.
create function private.outcome_stats_header(
  p_role_id uuid,
  p_scope text,
  p_as_of timestamptz
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'roleId', scope_row.role_id,
    'scope', p_scope,
    'kindBasis', scope_row.kind_basis,
    'functionKey', scope_row.function_key,
    'seniorityMin', scope_row.seniority_min,
    'seniorityMax', scope_row.seniority_max,
    'windowMonths', policy_row.outcome_stats_window_months,
    'windowStart', private.outcome_stats_window_start(
      p_as_of, policy_row.outcome_stats_window_months::integer),
    'asOf', p_as_of,
    'minimumSample', policy_row.outcome_stats_minimum_sample,
    'policyVersion', policy_row.version_number)
  from private.outcome_stats_role_scope(p_role_id) as scope_row
  cross join private.current_talent_intelligence_policy() as policy_row
$function$;

-- The nine steps of a set of units, from their step masks (bit n is step n + 1): how many reached the step,
-- how many of those also reached the step before, and the rate. The step names in order are the domain's
-- outcomeFunnelSteps.
create function private.outcome_stats_steps_json(p_masks integer[], p_minimum integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with steps as (
    select step_row.step, step_row.ordinal::integer as ordinal
    from pg_catalog.unnest(array[
      'reviewed', 'cpl_approved', 'contacted', 'replied', 'replied_interested',
      'sent_to_client', 'client_approved', 'interviewed', 'hired'])
      with ordinality as step_row(step, ordinal)
  ),
  counts as (
    select step_row.step, step_row.ordinal,
      (select pg_catalog.count(*) from pg_catalog.unnest(coalesce(p_masks, '{}'::integer[])) as mask_row(mask)
        where (mask_row.mask & (1 << (step_row.ordinal - 1))) <> 0)::integer as reached,
      (select pg_catalog.count(*) from pg_catalog.unnest(coalesce(p_masks, '{}'::integer[])) as mask_row(mask)
        where step_row.ordinal > 1
          and (mask_row.mask & (1 << (step_row.ordinal - 1))) <> 0
          and (mask_row.mask & (1 << (step_row.ordinal - 2))) <> 0)::integer as continued
    from steps as step_row
  )
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'step', count_row.step,
    'reached', count_row.reached,
    'continued', case when count_row.ordinal = 1 then null else count_row.continued end,
    'rateBasisPoints', case when count_row.ordinal = 1 then null
      else private.outcome_step_rate_bp(count_row.continued, previous_row.reached, p_minimum) end)
    order by count_row.ordinal)
  from counts as count_row
  left join counts as previous_row on previous_row.ordinal = count_row.ordinal - 1
$function$;

-- The funnel of a Role, in total and by a grouping. Validation comes first, then the Role, then the scope.
-- A group is a key and its nine steps; at most 100 groups, those with most people reviewed first and then by
-- the key's text, the rest counted as hidden. The market signal grouping counts a person once under each
-- signal that was live; target_company merges Roles' rows with the same name key under the newest name.
create function private.outcome_funnel_json(
  p_role_id uuid,
  p_scope text,
  p_grouping text,
  p_as_of timestamptz
)
returns table (outcome text, stats_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  scope_record record;
  minimum_sample integer;
  header_json jsonb;
begin
  if p_role_id is null or p_scope is null or p_scope not in ('this_client', 'pooled')
    or p_grouping is null
    or p_grouping not in (
      'none', 'employer', 'employer_background', 'source_group', 'market_signal',
      'target_company', 'role')
    or (p_scope = 'pooled' and p_grouping in ('target_company', 'role'))
    or p_as_of is null
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select scope_source.* into scope_record from private.outcome_stats_role_scope(p_role_id) as scope_source;
  if scope_record.role_id is null then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  if p_scope = 'pooled' and scope_record.kind_basis = 'role_only' then
    return query select 'pooled_unavailable'::text, null::jsonb;
    return;
  end if;
  header_json := private.outcome_stats_header(p_role_id, p_scope, p_as_of);
  minimum_sample := (header_json ->> 'minimumSample')::integer;
  return query
  with unit_rows as materialized (
    select unit_source.* from private.outcome_stats_units(p_role_id, p_scope, p_as_of) as unit_source
  ),
  keyed as (
    select unit_row.step_mask, group_row.group_id, group_row.group_key,
      unit_row.target_created_at, unit_row.target_id
    from unit_rows as unit_row
    cross join lateral (
      select unit_row.employer_key || ':' || coalesce(unit_row.employer_market_company_id::text, '') as group_id,
        pg_catalog.jsonb_build_object('employer', unit_row.employer_key,
          'marketCompanyId', unit_row.employer_market_company_id) as group_key
      where p_grouping = 'employer'
      union all
      select coalesce(unit_row.employer_function, '') || ':' || coalesce(unit_row.employer_seniority_min, '')
          || ':' || coalesce(unit_row.employer_seniority_max, ''),
        pg_catalog.jsonb_build_object('functionKey', unit_row.employer_function,
          'seniorityMin', unit_row.employer_seniority_min,
          'seniorityMax', unit_row.employer_seniority_max)
      where p_grouping = 'employer_background'
      union all
      select unit_row.source_group_key,
        pg_catalog.jsonb_build_object('sourceGroup', unit_row.source_group_key)
      where p_grouping = 'source_group'
      union all
      select signal_row.signal_kind,
        pg_catalog.jsonb_build_object('signalKind', signal_row.signal_kind)
      from (
        select 'untracked'::text as signal_kind where unit_row.signal_kinds is null
        union all
        select 'none'::text
        where unit_row.signal_kinds is not null and pg_catalog.cardinality(unit_row.signal_kinds) = 0
        union all
        select distinct kind_row.kind from pg_catalog.unnest(unit_row.signal_kinds) as kind_row(kind)
      ) as signal_row
      where p_grouping = 'market_signal'
      union all
      select coalesce('n:' || unit_row.target_name_key, 'none'),
        pg_catalog.jsonb_build_object('targetName', unit_row.target_name)
      where p_grouping = 'target_company'
      union all
      select unit_row.role_id::text,
        pg_catalog.jsonb_build_object('roleId', unit_row.role_id)
      where p_grouping = 'role'
    ) as group_row
  ),
  grouped as (
    select keyed.group_id,
      (pg_catalog.array_agg(keyed.group_key
        order by keyed.target_created_at desc nulls last, keyed.target_id desc nulls last))[1] as group_key,
      pg_catalog.array_agg(keyed.step_mask) as masks,
      pg_catalog.count(*) filter (where (keyed.step_mask & 1) <> 0) as reviewed_count
    from keyed
    group by keyed.group_id
  ),
  ranked as (
    select grouped.*,
      pg_catalog.row_number() over (
        order by grouped.reviewed_count desc, grouped.group_key::text collate pg_catalog."C",
          grouped.group_id collate pg_catalog."C") as place
    from grouped
  )
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'header', header_json,
      'unitCount', (select pg_catalog.count(*) from unit_rows),
      'totals', private.outcome_stats_steps_json(
        (select pg_catalog.array_agg(unit_row.step_mask) from unit_rows as unit_row), minimum_sample),
      'grouping', p_grouping,
      'groups', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'key', ranked.group_key,
          'steps', private.outcome_stats_steps_json(ranked.masks, minimum_sample))
          order by ranked.place)
        from ranked where ranked.place <= 100), '[]'::jsonb),
      'hiddenGroupCount', (select pg_catalog.count(*) from ranked where ranked.place > 100));
end
$function$;

-- The nine steps for each tracked company in the list, in the order asked, over the people whose employer at
-- the time was that company. A company nobody came from has zeros and no rates.
create function private.company_outcomes_json(
  p_role_id uuid,
  p_scope text,
  p_market_company_ids uuid[],
  p_as_of timestamptz
)
returns table (outcome text, stats_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  scope_record record;
  minimum_sample integer;
  header_json jsonb;
begin
  if p_role_id is null or p_scope is null or p_scope not in ('this_client', 'pooled')
    or p_market_company_ids is null or p_as_of is null
    or pg_catalog.array_ndims(p_market_company_ids) is distinct from 1
    or pg_catalog.cardinality(p_market_company_ids) not between 1 and 500
    or pg_catalog.array_position(p_market_company_ids, null) is not null
    or (select pg_catalog.count(distinct id_row.id)
        from pg_catalog.unnest(p_market_company_ids) as id_row(id))
      <> pg_catalog.cardinality(p_market_company_ids)
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select scope_source.* into scope_record from private.outcome_stats_role_scope(p_role_id) as scope_source;
  if scope_record.role_id is null then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  if p_scope = 'pooled' and scope_record.kind_basis = 'role_only' then
    return query select 'pooled_unavailable'::text, null::jsonb;
    return;
  end if;
  header_json := private.outcome_stats_header(p_role_id, p_scope, p_as_of);
  minimum_sample := (header_json ->> 'minimumSample')::integer;
  return query
  with by_company as (
    select unit_row.employer_market_company_id as market_company_id,
      pg_catalog.array_agg(unit_row.step_mask) as masks
    from private.outcome_stats_units(p_role_id, p_scope, p_as_of) as unit_row
    where unit_row.employer_key = 'tracked'
      and unit_row.employer_market_company_id = any (p_market_company_ids)
    group by unit_row.employer_market_company_id
  )
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'header', header_json,
      'companies', (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'marketCompanyId', id_row.id,
          'steps', private.outcome_stats_steps_json(by_company.masks, minimum_sample))
          order by id_row.place)
        from pg_catalog.unnest(p_market_company_ids) with ordinality as id_row(id, place)
        left join by_company on by_company.market_company_id = id_row.id));
end
$function$;

-- The most common CPL reject reasons and client pass reasons: how many people each (list, code) was recorded
-- for, once for each person, and its share of the people rejected or passed. A code naming one Role's Brain
-- item is counted as role_brain_item. At most 20 of each, the rest counted as hidden.
create function private.reject_reasons_json(
  p_role_id uuid,
  p_scope text,
  p_as_of timestamptz
)
returns table (outcome text, stats_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  scope_record record;
  minimum_sample integer;
  header_json jsonb;
begin
  if p_role_id is null or p_scope is null or p_scope not in ('this_client', 'pooled') or p_as_of is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select scope_source.* into scope_record from private.outcome_stats_role_scope(p_role_id) as scope_source;
  if scope_record.role_id is null then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  if p_scope = 'pooled' and scope_record.kind_basis = 'role_only' then
    return query select 'pooled_unavailable'::text, null::jsonb;
    return;
  end if;
  header_json := private.outcome_stats_header(p_role_id, p_scope, p_as_of);
  minimum_sample := (header_json ->> 'minimumSample')::integer;
  return query
  with unit_rows as materialized (
    select unit_source.cpl_rejected, unit_source.client_passed,
      unit_source.cpl_reject_codes, unit_source.client_pass_codes
    from private.outcome_stats_units(p_role_id, p_scope, p_as_of) as unit_source
    where unit_source.cpl_rejected or unit_source.client_passed
  ),
  totals as (
    select pg_catalog.count(*) filter (where unit_row.cpl_rejected)::integer as rejected_count,
      pg_catalog.count(*) filter (where unit_row.client_passed)::integer as passed_count
    from unit_rows as unit_row
  ),
  expanded as (
    select 'cpl'::text as kind, code_row.value ->> 'list' as reason_list, code_row.value ->> 'code' as code
    from unit_rows as unit_row
    cross join lateral pg_catalog.jsonb_array_elements(unit_row.cpl_reject_codes) as code_row(value)
    union all
    select 'client'::text, code_row.value ->> 'list', code_row.value ->> 'code'
    from unit_rows as unit_row
    cross join lateral pg_catalog.jsonb_array_elements(unit_row.client_pass_codes) as code_row(value)
  ),
  reason_counts as (
    select expanded.kind, expanded.reason_list, expanded.code, pg_catalog.count(*)::integer as people
    from expanded
    group by expanded.kind, expanded.reason_list, expanded.code
  ),
  ranked as (
    select reason_counts.*,
      pg_catalog.row_number() over (
        partition by reason_counts.kind
        order by reason_counts.people desc, reason_counts.reason_list collate pg_catalog."C",
          reason_counts.code collate pg_catalog."C") as place,
      pg_catalog.count(*) over (partition by reason_counts.kind) as reason_total
    from reason_counts
  )
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'header', header_json,
      'cplRejections', pg_catalog.jsonb_build_object(
        'rejectedCount', (select totals.rejected_count from totals),
        'reasons', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'reasonList', ranked.reason_list,
            'code', ranked.code,
            'count', ranked.people,
            'shareBasisPoints', private.outcome_step_rate_bp(
              ranked.people, (select totals.rejected_count from totals), minimum_sample))
            order by ranked.place)
          from ranked where ranked.kind = 'cpl' and ranked.place <= 20), '[]'::jsonb),
        'hiddenReasonCount', coalesce((
          select pg_catalog.max(ranked.reason_total) - 20
          from ranked where ranked.kind = 'cpl' and ranked.reason_total > 20), 0)),
      'clientPasses', pg_catalog.jsonb_build_object(
        'passedCount', (select totals.passed_count from totals),
        'reasons', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'reasonList', ranked.reason_list,
            'code', ranked.code,
            'count', ranked.people,
            'shareBasisPoints', private.outcome_step_rate_bp(
              ranked.people, (select totals.passed_count from totals), minimum_sample))
            order by ranked.place)
          from ranked where ranked.kind = 'client' and ranked.place <= 20), '[]'::jsonb),
        'hiddenReasonCount', coalesce((
          select pg_catalog.max(ranked.reason_total) - 20
          from ranked where ranked.kind = 'client' and ranked.reason_total > 20), 0)));
end
$function$;

-- Said versus did, for the Role's own client only: how people found through a company the brief named (the
-- mentioned source group) fared against people found through any other company the search chose, in the four
-- steps the question needs, and the named share of the people approved by the CPL and by the client. People
-- found through chat and people with no known path are reported as unknown and left out of the shares.
-- Each shown step continues from the step shown before it (cpl_approved from reviewed, sent_to_client from
-- cpl_approved, client_approved from sent_to_client), not from the funnel's own previous step, which is
-- replied_interested and is not shown: a rate is always the people who reached the step and the step beside
-- it over the people who reached the one beside it, so the numbers on the page divide into each other.
create function private.said_versus_did_json(p_role_id uuid, p_as_of timestamptz)
returns table (outcome text, stats_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  scope_record record;
  minimum_sample integer;
  header_json jsonb;
begin
  if p_role_id is null or p_as_of is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select scope_source.* into scope_record from private.outcome_stats_role_scope(p_role_id) as scope_source;
  if scope_record.role_id is null then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  header_json := private.outcome_stats_header(p_role_id, 'this_client', p_as_of);
  minimum_sample := (header_json ->> 'minimumSample')::integer;
  return query
  with unit_rows as materialized (
    select unit_source.step_mask, unit_source.cpl_approved, unit_source.client_approved,
      case when unit_source.source_group_key = 'mentioned' then 'named'
        when unit_source.source_group_key in ('member', 'recommended', 'market', 'autonomous_untargeted')
          then 'not_named'
        else 'unknown' end as said_group
    from private.outcome_stats_units(p_role_id, 'this_client', p_as_of) as unit_source
  ),
  step_defs as (
    select step_def.step, step_def.place, step_def.step_bit, step_def.previous_bit
    from (values
      ('reviewed', 1, 0, null::integer),
      ('cpl_approved', 2, 1, 0),
      ('sent_to_client', 3, 5, 1),
      ('client_approved', 4, 6, 5)) as step_def (step, place, step_bit, previous_bit)
  ),
  group_steps as (
    select group_row.said_group, group_row.place as group_place, step_def.place as step_place,
      pg_catalog.jsonb_build_object(
        'step', step_def.step,
        'reached', pg_catalog.count(*) filter (
          where (unit_row.step_mask & (1 << step_def.step_bit)) <> 0)::integer,
        'continued', case when step_def.previous_bit is null then null
          else pg_catalog.count(*) filter (
            where (unit_row.step_mask & (1 << step_def.step_bit)) <> 0
              and (unit_row.step_mask & (1 << step_def.previous_bit)) <> 0)::integer end,
        'rateBasisPoints', case when step_def.previous_bit is null then null
          else private.outcome_step_rate_bp(
            (pg_catalog.count(*) filter (
              where (unit_row.step_mask & (1 << step_def.step_bit)) <> 0
                and (unit_row.step_mask & (1 << step_def.previous_bit)) <> 0))::integer,
            (pg_catalog.count(*) filter (
              where (unit_row.step_mask & (1 << step_def.previous_bit)) <> 0))::integer,
            minimum_sample) end) as step_json
    from (values ('named', 1), ('not_named', 2), ('unknown', 3)) as group_row (said_group, place)
    cross join step_defs as step_def
    left join unit_rows as unit_row on unit_row.said_group = group_row.said_group
    group by group_row.said_group, group_row.place, step_def.step, step_def.place,
      step_def.step_bit, step_def.previous_bit
  ),
  groups as (
    select group_step.said_group, group_step.group_place as place,
      pg_catalog.jsonb_agg(group_step.step_json order by group_step.step_place) as steps
    from group_steps as group_step
    group by group_step.said_group, group_step.group_place
  ),
  shares as (
    select
      pg_catalog.count(*) filter (where unit_row.said_group = 'named' and unit_row.cpl_approved)::integer as named_cpl,
      pg_catalog.count(*) filter (where unit_row.said_group in ('named', 'not_named') and unit_row.cpl_approved)::integer as total_cpl,
      pg_catalog.count(*) filter (where unit_row.said_group = 'named' and unit_row.client_approved)::integer as named_client,
      pg_catalog.count(*) filter (where unit_row.said_group in ('named', 'not_named') and unit_row.client_approved)::integer as total_client
    from unit_rows as unit_row
  )
  select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'header', header_json,
      'groups', (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'group', groups.said_group, 'steps', groups.steps) order by groups.place)
        from groups),
      'namedShareOfCplApproved', (
        select pg_catalog.jsonb_build_object('named', shares.named_cpl, 'total', shares.total_cpl,
          'shareBasisPoints', private.outcome_step_rate_bp(shares.named_cpl, shares.total_cpl, minimum_sample))
        from shares),
      'namedShareOfClientApproved', (
        select pg_catalog.jsonb_build_object('named', shares.named_client, 'total', shares.total_client,
          'shareBasisPoints', private.outcome_step_rate_bp(shares.named_client, shares.total_client, minimum_sample))
        from shares));
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Worker doors
-- ---------------------------------------------------------------------------

create function private.load_outcome_funnel_for_role(
  p_role_id uuid,
  p_scope text,
  p_grouping text
)
returns table (outcome text, stats_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select funnel.outcome, funnel.stats_json
  from private.outcome_funnel_json(
    p_role_id, p_scope, p_grouping, pg_catalog.transaction_timestamp()) as funnel
$function$;

create function private.load_company_outcomes_for_role(
  p_role_id uuid,
  p_scope text,
  p_market_company_ids uuid[]
)
returns table (outcome text, stats_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select companies.outcome, companies.stats_json
  from private.company_outcomes_json(
    p_role_id, p_scope, p_market_company_ids, pg_catalog.transaction_timestamp()) as companies
$function$;

create function private.load_reject_reasons_for_role(p_role_id uuid, p_scope text)
returns table (outcome text, stats_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select reasons.outcome, reasons.stats_json
  from private.reject_reasons_json(
    p_role_id, p_scope, pg_catalog.transaction_timestamp()) as reasons
$function$;

create function private.load_client_said_versus_did(p_role_id uuid)
returns table (outcome text, stats_json jsonb)
language sql
stable
security definer
set search_path = ''
as $function$
  select said.outcome, said.stats_json
  from private.said_versus_did_json(p_role_id, pg_catalog.transaction_timestamp()) as said
$function$;

-- The next page of Roles by key, from the cursor the database keeps, every Role whatever its or its
-- Company's status (an archived Role's history is what the stats are most about), with what its kind needs:
-- the title the function rule reads, the Member's function correction and the seniority band of the latest
-- approved Role Brain version, null when it has none. The page is the next p_limit Roles by key, taken before
-- anything is joined, so a run costs what it reads and never what the table holds. The cursor moves to the
-- last key read in the same statement, or back to the start once a page is shorter than the limit (a lap). A
-- walk another run holds is busy and reads nothing. No Member id, no draft.
-- Outcomes: loaded (with the page and whether the lap ended), busy, invalid_request.
create function private.load_talent_role_kind_inputs(p_limit integer)
returns table (outcome text, roles_json jsonb, lap_finished boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  cursor_after uuid;
  page_ids uuid[];
  page_size integer;
  last_read uuid;
  finished_value boolean;
  page_json jsonb;
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    return query select 'invalid_request'::text, null::jsonb, null::boolean;
    return;
  end if;
  select cursor_row.after_role_id into cursor_after
  from app.talent_role_kind_cursors as cursor_row
  where cursor_row.walk = 'kind_sweep'
  for update skip locked;
  if not found then
    return query select 'busy'::text, null::jsonb, null::boolean;
    return;
  end if;

  page_ids := array(
    select role_row.id
    from app.roles as role_row
    where role_row.id > coalesce(cursor_after, '00000000-0000-0000-0000-000000000000'::uuid)
    order by role_row.id
    limit p_limit);
  page_size := pg_catalog.cardinality(page_ids);
  last_read := page_ids[page_size];
  finished_value := page_size < p_limit;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'roleId', role_row.id,
      'roleTitle', role_row.title,
      'functionCorrection', assignment_row.function_key,
      'seniorityBand', band_row.seniority_band_json) order by role_row.id), '[]'::jsonb)
  into page_json
  from app.roles as role_row
  left join app.talent_role_function_assignments as assignment_row
    on assignment_row.role_id = role_row.id
  left join lateral (
    select version_row.seniority_band_json
    from app.role_brains as brain_row
    join app.role_brain_versions as version_row
      on version_row.id = brain_row.latest_approved_version_id
      and version_row.role_brain_id = brain_row.id
    join app.role_brain_approvals as approval_row
      on approval_row.role_brain_version_id = version_row.id
    where brain_row.role_id = role_row.id
  ) as band_row on true
  where role_row.id = any (page_ids);

  update app.talent_role_kind_cursors as cursor_row set
    after_role_id = case when finished_value then null else last_read end,
    laps_completed = cursor_row.laps_completed + case when finished_value then 1 else 0 end,
    last_lap_completed_at = case when finished_value then now_ts
      else cursor_row.last_lap_completed_at end,
    scanned_total = cursor_row.scanned_total + page_size,
    updated_at = now_ts
  where cursor_row.walk = 'kind_sweep';

  return query select 'loaded'::text, page_json, finished_value;
end
$function$;

-- Writes a page of kinds. An element is a Role id and its kind, or null for a Role that has none (its row is
-- removed). A Role that does not exist is counted as missing. The page is validated whole before anything is
-- written; the rows are locked in Role order, a row whose kind did not change is left alone, and its
-- updated_at with it.
create function private.record_talent_role_kinds(p_kinds jsonb)
returns table (
  outcome text,
  recorded_count integer,
  removed_count integer,
  unchanged_count integer,
  missing_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  element_total integer;
  existing_total integer;
  recorded_total integer;
  removed_total integer;
  missing_total integer;
begin
  if p_kinds is null or pg_catalog.jsonb_typeof(p_kinds) <> 'array'
    or pg_catalog.jsonb_array_length(p_kinds) not between 1 and 1000
  then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_kinds) as element_row(value)
    where case
      when pg_catalog.jsonb_typeof(element_row.value) <> 'object' then true
      when (select pg_catalog.array_agg(key_row.key order by key_row.key)
            from pg_catalog.jsonb_object_keys(element_row.value) as key_row(key))
        is distinct from array['kind', 'roleId'] then true
      when pg_catalog.jsonb_typeof(element_row.value -> 'roleId') <> 'string'
        or (element_row.value ->> 'roleId')
          !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then true
      when pg_catalog.jsonb_typeof(element_row.value -> 'kind') = 'null' then false
      when pg_catalog.jsonb_typeof(element_row.value -> 'kind') <> 'object' then true
      when (select pg_catalog.array_agg(key_row.key order by key_row.key)
            from pg_catalog.jsonb_object_keys(element_row.value -> 'kind') as key_row(key))
        is distinct from array['functionKey', 'seniorityMax', 'seniorityMin'] then true
      when pg_catalog.jsonb_typeof(element_row.value -> 'kind' -> 'functionKey') <> 'string'
        or pg_catalog.jsonb_typeof(element_row.value -> 'kind' -> 'seniorityMin') <> 'string'
        or pg_catalog.jsonb_typeof(element_row.value -> 'kind' -> 'seniorityMax') <> 'string' then true
      else not (
        private.talent_role_function_is_known(element_row.value -> 'kind' ->> 'functionKey')
        and private.talent_role_seniority_rank(element_row.value -> 'kind' ->> 'seniorityMin') is not null
        and private.talent_role_seniority_rank(element_row.value -> 'kind' ->> 'seniorityMax') is not null
        and private.talent_role_seniority_rank(element_row.value -> 'kind' ->> 'seniorityMin')
          <= private.talent_role_seniority_rank(element_row.value -> 'kind' ->> 'seniorityMax'))
    end
  ) then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;
  select pg_catalog.count(*), pg_catalog.count(distinct (element_row.value ->> 'roleId')::uuid)
  into element_total, existing_total
  from pg_catalog.jsonb_array_elements(p_kinds) as element_row(value);
  if element_total <> existing_total then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;

  perform 1
  from app.talent_role_kinds as kind_row
  where kind_row.role_id in (
    select (element_row.value ->> 'roleId')::uuid
    from pg_catalog.jsonb_array_elements(p_kinds) as element_row(value))
  order by kind_row.role_id
  for update;

  select pg_catalog.count(*) into existing_total
  from pg_catalog.jsonb_array_elements(p_kinds) as element_row(value)
  join app.roles as role_row on role_row.id = (element_row.value ->> 'roleId')::uuid;
  missing_total := element_total - existing_total;

  with removed as (
    delete from app.talent_role_kinds as kind_row
    where kind_row.role_id in (
      select (element_row.value ->> 'roleId')::uuid
      from pg_catalog.jsonb_array_elements(p_kinds) as element_row(value)
      where pg_catalog.jsonb_typeof(element_row.value -> 'kind') = 'null')
    returning kind_row.role_id
  )
  select pg_catalog.count(*) into removed_total from removed;

  with upserted as (
    insert into app.talent_role_kinds as kind_row (role_id, function_key, seniority_min, seniority_max)
    select (element_row.value ->> 'roleId')::uuid,
      element_row.value -> 'kind' ->> 'functionKey',
      element_row.value -> 'kind' ->> 'seniorityMin',
      element_row.value -> 'kind' ->> 'seniorityMax'
    from pg_catalog.jsonb_array_elements(p_kinds) as element_row(value)
    join app.roles as role_row on role_row.id = (element_row.value ->> 'roleId')::uuid
    where pg_catalog.jsonb_typeof(element_row.value -> 'kind') = 'object'
    order by (element_row.value ->> 'roleId')::uuid
    on conflict (role_id) do update
    set function_key = excluded.function_key,
      seniority_min = excluded.seniority_min,
      seniority_max = excluded.seniority_max,
      updated_at = pg_catalog.transaction_timestamp()
    where (kind_row.function_key, kind_row.seniority_min, kind_row.seniority_max)
      is distinct from (excluded.function_key, excluded.seniority_min, excluded.seniority_max)
    returning kind_row.role_id
  )
  select pg_catalog.count(*) into recorded_total from upserted;

  return query select 'recorded'::text, recorded_total, removed_total,
    existing_total - recorded_total - removed_total, missing_total;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Web doors
-- ---------------------------------------------------------------------------

create function private.load_outcome_funnel_for_role_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_scope text,
  p_grouping text
)
returns table (outcome text, stats_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  return query
  select funnel.outcome, funnel.stats_json
  from private.outcome_funnel_json(
    p_role_id, p_scope, p_grouping, pg_catalog.transaction_timestamp()) as funnel;
end
$function$;

create function private.load_company_outcomes_for_role_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_scope text,
  p_market_company_ids uuid[]
)
returns table (outcome text, stats_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  return query
  select companies.outcome, companies.stats_json
  from private.company_outcomes_json(
    p_role_id, p_scope, p_market_company_ids, pg_catalog.transaction_timestamp()) as companies;
end
$function$;

create function private.load_reject_reasons_for_role_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_scope text
)
returns table (outcome text, stats_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  return query
  select reasons.outcome, reasons.stats_json
  from private.reject_reasons_json(
    p_role_id, p_scope, pg_catalog.transaction_timestamp()) as reasons;
end
$function$;

create function private.load_client_said_versus_did_for_member(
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
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  return query
  select said.outcome, said.stats_json
  from private.said_versus_did_json(p_role_id, pg_catalog.transaction_timestamp()) as said;
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.talent_role_seniority_rank(text) is
  'PRO-768. The position of a level on the Role Brain ladder, 0 for junior to 6 for executive, null for anything else. Helper, granted to no runtime.';
comment on function private.talent_role_bands_overlap(text, text, text, text) is
  'PRO-768. Whether two seniority ranges share at least one level; false, never null, when a level is not on the ladder. Helper, granted to no runtime.';
comment on function private.outcome_step_rate_bp(integer, integer, integer) is
  'PRO-768. The share of the people who reached the step before that also reached this one, in basis points rounded down; null when fewer than the minimum reached the step before or nobody did. Helper, granted to no runtime.';
comment on function private.outcome_reason_code_group(text) is
  'PRO-768. The word a reason code is counted under: role_brain_item for a code that names a Role Brain item (brain:<id> or a bare uuid), else the code. Helper, granted to no runtime.';
comment on function private.outcome_stats_window_start(timestamp with time zone, integer) is
  'PRO-768. The instant whole months before the given one, worked out in UTC. Helper, granted to no runtime.';
comment on function private.outcome_stats_role_scope(uuid) is
  'PRO-768. The Role''s client and kind: role_kind with the function and seniority range when the Role has a recorded kind whose function is not other, else role_only. No row for a Role that does not exist. Helper, granted to no runtime.';
comment on function private.outcome_stats_units(uuid, text, timestamp with time zone) is
  'PRO-768. The one place the outcome stats rules live: one row for each person and Role that counts for the asked Role, with the steps reached and what is known about how the person was found and where they worked. Only current events of people still attached, only Roles of the asked Role''s kind (only the Role itself with no kind), and under pooled only events of other clients whose stamp is allowed and whose policy in force at the time, read now, is allowed. A unit is kept when its earliest counted event is inside the window and none was shown as a reject sample. Takes no lock and writes nothing. Helper, granted to no runtime.';
comment on function private.outcome_stats_header(uuid, text, timestamp with time zone) is
  'PRO-768. The Role, scope, kind, window, minimum sample and policy version an answer was worked out under; never a client. Helper, granted to no runtime.';
comment on function private.outcome_stats_steps_json(integer[], integer) is
  'PRO-768. The nine funnel steps of a set of units from their step masks: who reached each, who also reached the step before, and the rate, withheld below the minimum sample. Helper, granted to no runtime.';
comment on function private.outcome_funnel_json(uuid, text, text, timestamp with time zone) is
  'PRO-768. The funnel of a Role in total and by a grouping, at most 100 groups. Outcomes: loaded, pooled_unavailable, invalid_request, role_not_found. Helper, granted to no runtime.';
comment on function private.company_outcomes_json(uuid, text, uuid[], timestamp with time zone) is
  'PRO-768. The nine steps for each of 1 to 500 tracked companies, in the order asked. Outcomes: loaded, pooled_unavailable, invalid_request, role_not_found. Helper, granted to no runtime.';
comment on function private.reject_reasons_json(uuid, text, timestamp with time zone) is
  'PRO-768. The most common CPL reject reasons and client pass reasons with counts and shares, 20 of each at most. Outcomes: loaded, pooled_unavailable, invalid_request, role_not_found. Helper, granted to no runtime.';
comment on function private.said_versus_did_json(uuid, timestamp with time zone) is
  'PRO-768. For the Role''s own client only: named against not named companies in four steps and the named share of the people approved. Outcomes: loaded, invalid_request, role_not_found. Helper, granted to no runtime.';
comment on function private.load_outcome_funnel_for_role(uuid, text, text) is
  'PRO-768. Worker only. The funnel of a Role for this client or pooled, in total or by employer, employer background, source group, market signal, target company or Role. The client is the Role''s; pooled counts other clients'' events only when their training-use flag was allowed when the event happened, and names no person or client. Takes no lock and writes nothing. Outcomes: loaded, pooled_unavailable, invalid_request, role_not_found.';
comment on function private.load_company_outcomes_for_role(uuid, text, uuid[]) is
  'PRO-768. Worker only. How people from each of 1 to 500 tracked companies fared for the Role''s kind of job. The client is the Role''s; pooled counts other clients'' events only when their training-use flag was allowed when the event happened. Takes no lock and writes nothing. Outcomes: loaded, pooled_unavailable, invalid_request, role_not_found.';
comment on function private.load_reject_reasons_for_role(uuid, text) is
  'PRO-768. Worker only. The most common CPL reject reasons and client pass reasons for the Role''s kind of job. The client is the Role''s; pooled counts other clients'' events only when their training-use flag was allowed when the event happened. Takes no lock and writes nothing. Outcomes: loaded, pooled_unavailable, invalid_request, role_not_found.';
comment on function private.load_client_said_versus_did(uuid) is
  'PRO-768. Worker only. For the Role''s client alone, how people from companies the brief named fared against people from the others. Uses only the client''s own events. Takes no lock and writes nothing. Outcomes: loaded, invalid_request, role_not_found.';
comment on function private.load_talent_role_kind_inputs(integer) is
  'PRO-768. Worker only. The next 1 to 1000 Roles by key after the cursor the database keeps, archived or not, with the title, the Member''s function correction and the approved Role Brain''s seniority band that decide each Role''s kind; never a Member or a draft. Moves the cursor past the page, back to the start when the page is short (lap_finished), and counts the lap; a cursor another run holds is busy and reads nothing. Outcomes: loaded, busy, invalid_request.';
comment on function private.record_talent_role_kinds(jsonb) is
  'PRO-768. Worker only. Writes 1 to 1000 Roles'' kinds, or removes a Role''s kind when given null, leaving a row whose kind did not change as it is; counts the rows recorded, removed, unchanged and the Roles that do not exist. Outcomes: recorded, invalid_request.';
comment on function private.load_outcome_funnel_for_role_for_member(uuid, uuid, uuid, text, text) is
  'PRO-768. Web only. What load_outcome_funnel_for_role answers, for an active Member. Outcomes: loaded, pooled_unavailable, invalid_request, role_not_found, actor_forbidden.';
comment on function private.load_company_outcomes_for_role_for_member(uuid, uuid, uuid, text, uuid[]) is
  'PRO-768. Web only. What load_company_outcomes_for_role answers, for an active Member. Outcomes: loaded, pooled_unavailable, invalid_request, role_not_found, actor_forbidden.';
comment on function private.load_reject_reasons_for_role_for_member(uuid, uuid, uuid, text) is
  'PRO-768. Web only. What load_reject_reasons_for_role answers, for an active Member. Outcomes: loaded, pooled_unavailable, invalid_request, role_not_found, actor_forbidden.';
comment on function private.load_client_said_versus_did_for_member(uuid, uuid, uuid) is
  'PRO-768. Web only. What load_client_said_versus_did answers, for an active Member. Outcomes: loaded, invalid_request, role_not_found, actor_forbidden.';

revoke all privileges on function
  private.talent_role_seniority_rank(text),
  private.talent_role_bands_overlap(text, text, text, text),
  private.outcome_step_rate_bp(integer, integer, integer),
  private.outcome_reason_code_group(text),
  private.outcome_stats_window_start(timestamp with time zone, integer),
  private.outcome_stats_role_scope(uuid),
  private.outcome_stats_units(uuid, text, timestamp with time zone),
  private.outcome_stats_header(uuid, text, timestamp with time zone),
  private.outcome_stats_steps_json(integer[], integer),
  private.outcome_funnel_json(uuid, text, text, timestamp with time zone),
  private.company_outcomes_json(uuid, text, uuid[], timestamp with time zone),
  private.reject_reasons_json(uuid, text, timestamp with time zone),
  private.said_versus_did_json(uuid, timestamp with time zone),
  private.load_outcome_funnel_for_role(uuid, text, text),
  private.load_company_outcomes_for_role(uuid, text, uuid[]),
  private.load_reject_reasons_for_role(uuid, text),
  private.load_client_said_versus_did(uuid),
  private.load_talent_role_kind_inputs(integer),
  private.record_talent_role_kinds(jsonb),
  private.load_outcome_funnel_for_role_for_member(uuid, uuid, uuid, text, text),
  private.load_company_outcomes_for_role_for_member(uuid, uuid, uuid, text, uuid[]),
  private.load_reject_reasons_for_role_for_member(uuid, uuid, uuid, text),
  private.load_client_said_versus_did_for_member(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader;

grant execute on function
  private.load_outcome_funnel_for_role_for_member(uuid, uuid, uuid, text, text),
  private.load_company_outcomes_for_role_for_member(uuid, uuid, uuid, text, uuid[]),
  private.load_reject_reasons_for_role_for_member(uuid, uuid, uuid, text),
  private.load_client_said_versus_did_for_member(uuid, uuid, uuid)
to provena_web;

grant execute on function
  private.load_outcome_funnel_for_role(uuid, text, text),
  private.load_company_outcomes_for_role(uuid, text, uuid[]),
  private.load_reject_reasons_for_role(uuid, text),
  private.load_client_said_versus_did(uuid),
  private.load_talent_role_kind_inputs(integer),
  private.record_talent_role_kinds(jsonb)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 10. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature record;
  role_name text;
  table_name text;
begin
  foreach table_name in array array['talent_role_kinds', 'talent_role_kind_cursors'] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)) <> 1
    then
      raise exception 'A role kind table lacks row-level security: %', table_name;
    end if;
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_dataset_reader',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_table_privilege(
        role_name, 'app.' || table_name, 'SELECT,INSERT,UPDATE,DELETE')
      then
        raise exception 'A role kind table is open to a runtime: % for %', table_name, role_name;
      end if;
    end loop;
  end loop;

  if (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 53
    or not exists (
      select 1 from app.talent_intelligence_policy_versions as policy_row
      where policy_row.version_number = 1
        and policy_row.outcome_stats_window_months = 18
        and policy_row.outcome_stats_minimum_sample = 10)
    or pg_catalog.to_regclass('app.outcome_events_role_unit_idx') is null
    or pg_catalog.to_regclass('app.outcome_events_company_policy_idx') is null
    or pg_catalog.to_regclass('app.talent_role_kinds_function_idx') is null
    or (select pg_catalog.count(*) from app.talent_role_kind_cursors) <> 1
    or not exists (
      select 1 from app.talent_role_kind_cursors as cursor_row
      where cursor_row.walk = 'kind_sweep' and cursor_row.after_role_id is null
        and cursor_row.laps_completed = 0)
  then
    raise exception 'The outcome stats objects are incomplete.';
  end if;

  for function_signature in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as function_name,
      proc_row.proargnames as argument_names,
      proc_row.provolatile as volatility
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like 'outcome\_stat%' or proc_row.proname like 'load\_outcome\_%'
        or proc_row.proname like 'load\_company\_outcomes%' or proc_row.proname like 'load\_reject\_reasons%'
        or proc_row.proname like 'load\_client\_said\_versus\_did%' or proc_row.proname like '%talent\_role\_kind%'
        or proc_row.proname in (
          'talent_role_seniority_rank', 'talent_role_bands_overlap', 'outcome_reason_code_group',
          'outcome_step_rate_bp', 'outcome_funnel_json', 'company_outcomes_json',
          'reject_reasons_json', 'said_versus_did_json'))
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'provena_dataset_reader', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, function_signature.signature, 'EXECUTE') <> (
        (role_name = 'provena_web' and function_signature.function_name in (
          'load_outcome_funnel_for_role_for_member', 'load_company_outcomes_for_role_for_member',
          'load_reject_reasons_for_role_for_member', 'load_client_said_versus_did_for_member'))
        or (role_name = 'provena_worker' and function_signature.function_name in (
          'load_outcome_funnel_for_role', 'load_company_outcomes_for_role',
          'load_reject_reasons_for_role', 'load_client_said_versus_did',
          'load_talent_role_kind_inputs', 'record_talent_role_kinds')))
      then
        raise exception 'An outcome stats function grant is wrong: % for %',
          function_signature.signature, role_name;
      end if;
    end loop;
    if not exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = function_signature.signature::pg_catalog.oid
        and proc_row.prosecdef
        and proc_row.proconfig = array['search_path=""']
    ) then
      raise exception 'An outcome stats function is not a security definer: %',
        function_signature.signature;
    end if;
    if function_signature.function_name like 'load\_%'
      and function_signature.function_name not in ('record_talent_role_kinds', 'load_talent_role_kind_inputs')
      and function_signature.volatility <> 's'
    then
      raise exception 'An outcome stats read door is not stable: %', function_signature.signature;
    end if;
    if function_signature.function_name in ('record_talent_role_kinds', 'load_talent_role_kind_inputs')
      and function_signature.volatility <> 'v'
    then
      raise exception 'An outcome stats write door is not volatile: %', function_signature.signature;
    end if;
    if function_signature.function_name like 'load\_%'
      and exists (
        select 1 from pg_catalog.unnest(function_signature.argument_names) as argument_row(name)
        where argument_row.name like '%company\_id%' and argument_row.name <> 'p_market_company_ids')
    then
      raise exception 'An outcome stats door takes a client: %', function_signature.signature;
    end if;
    if exists (
      select 1
      from pg_catalog.pg_proc as proc_row
      cross join lateral pg_catalog.unnest(
        proc_row.proargtypes::pg_catalog.oid[]) as argument_type(type_oid)
      join pg_catalog.pg_type as type_row on type_row.oid = argument_type.type_oid
      where proc_row.oid = function_signature.signature::pg_catalog.oid
        and type_row.typtype = 'e'
    ) then
      raise exception 'An outcome stats function takes an enum: %', function_signature.signature;
    end if;
    if pg_catalog.char_length(function_signature.function_name) >= 63 then
      raise exception 'An outcome stats function name is too long.';
    end if;
  end loop;

  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
        'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
        'app.talent_role_kinds'::pg_catalog.regclass,
        'app.talent_role_kind_cursors'::pg_catalog.regclass)
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_class as class_row
    where class_row.relname in (
        'talent_role_kinds', 'talent_role_kind_cursors', 'talent_role_kinds_function_idx',
        'outcome_events_role_unit_idx',
        'outcome_events_company_policy_idx')
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) then
    raise exception 'An outcome stats identifier is too long.';
  end if;
end
$check$;

-- Additive: two defaulted policy columns, two tables (one seeded with its cursor row), two indexes on the outcome record and twenty-three
-- functions. The four web doors have no caller yet and the six worker doors are called only by the worker
-- build of this release, which the sweep step needs, an older worker never calling them, so the ledger floor
-- and the web minimum stay where the previous head left them and the worker's minimum moves. The settings
-- document of the policy gains two keys, so a deployed web build whose exact-key reader does not know them
-- refuses it until the web build of this release is deployed, the window the earlier policy migrations
-- accepted.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130111654', '20261129184629', null);

reset search_path;
reset role;

commit;
