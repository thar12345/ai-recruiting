begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-762. Target companies for a Role, ranked, each with its reasons. A set is one ordered list of at most
-- the policy's limit of market companies for one Role, built from what is stored (the brief, the role study,
-- openness for the team, the outcome record, the company histories) and never from a model. Each rebuild
-- whose inputs changed stores a new numbered set; the latest is current; a set and its entries are never
-- updated or deleted. A rebuild whose inputs fingerprint equals the current set's stores nothing.
--
-- Who can be on a set: the companies the brief names (resolved to one market company), the visible feeders of
-- a study that was made for the brief and was usable, and tracked companies that share an industry with the
-- client (or with the named companies) and are open for the team: a current score and a live signal that
-- counts for the brief's function. Who cannot: the client, a company the Role's exclusion list covers and a
-- company the sourcing stage rule calls stronger than the client. The score is a sum of named parts, each
-- worth its policy weight times a value in basis points; a part that is missing is listed, never stored as
-- zero. The rules, the stage rule and the order run in TypeScript (the domain's target-ranking.ts). This
-- migration validates every figure it stores against the policy version the set was ranked under and refuses
-- a set that is not exactly what the rules produce: the score is the sum of the entries' points, the points
-- are the weight times the value, the unavailable parts are the complement of the present ones, the order is
-- score then name key then id, and no entry is the client or a covered company.
--
-- Requests. A ranking is requested by a job (the study completing, the hourly sweep) or by a Member. At most
-- one request per Role is pending within sixty minutes; a request that finds one answers already_pending with
-- its id and counts the trigger on that request (a retrigger count, with the reason and Member of the latest,
-- a Member's kept) and writes no row. A new request writes its row and one outbox event in one transaction.
-- One run of the worker settles every pending request it read, so several triggers for one Role cost one
-- rebuild, and a run that fails leaves its requests pending for the next. A trigger that found a request
-- pending after the run had read its state would be lost when the run settles on the older inputs, so the
-- state door tells the run how many retriggers it saw (retriggers_seen), the publish door is given that count
-- back, and when the requests it settles now carry more, it writes a follow-up request in the same
-- transaction (with the reason and Member of the retrigger, a Member's first), so the Role is ranked again.
-- A retrigger the run saw was covered by its reads; the counts only grow, so the comparison cannot repeat.
--
-- The sweep walks the Roles from a cursor kept in the database (app.role_target_ranking_cursors), a window of
-- keys at a time, so a walk over more Roles than one run reads resumes where it stopped. Reading a window does
-- not move the cursor: the caller asks for a ranking of each Role in it and then advances the cursor in a
-- second call that names the key it read from, so a step that fails after the read reads the same window again
-- on its retry and a caller that read a window another run has moved past cannot move the cursor.
--
-- Doors, none of which raises for a business refusal:
--   private.request_role_target_ranking                      worker  a job asks for a ranking
--   private.walk_role_target_ranking_roles                   worker  the next window of Roles with what the sweep needs
--   private.advance_role_target_ranking_walk                 worker  moves the cursor past a window, if it is still where it was read
--   private.load_role_target_ranking_state                   worker  pending requests, the current set, the settings
--   private.read_role_target_candidates                      worker  who can be on the set, with exclusions
--   private.publish_role_target_recommendations              worker  stores a set or settles requests without one
--   private.load_role_target_recommendations                 worker  the current set
--   private.load_role_target_recommendation_changes          worker  how the current set differs from the previous
--   private.request_role_target_ranking_for_member           web     an active Member asks
--   private.load_role_target_recommendations_for_member      web     an active Member reads the current set
--   private.load_role_target_recommendation_changes_for_member web   an active Member reads the changes
-- The named-company rule of the role study moves into private.talent_named_market_companies so the study and
-- the ranking resolve a text to a market company the same way.
--
-- Lock order. The request door and the publish door take the Role's advisory key first (hashtextextended of
-- role-target-ranking:<role id>), then insert rows; the publish door reads the current set under it and
-- settles only the request ids it is given that are unsettled. The walk and advance doors take their one cursor
-- row for update skip locked (busy when held), the walk to read it and the advance to compare and set it, and
-- read every other table without a lock. The read doors and the
-- candidates door take no lock. No door locks a market, outcome or sourcing row (the set's own keys take a key
-- share on its one Role, study and policy row, which no writer of those rows blocks): an entry's market company is a
-- plain uuid, not a foreign key, because a publish inserts up to five hundred entries and a key share lock on
-- each market company, taken in the entries' order, could deadlock with private.settle_market_company_tracking,
-- which locks many market companies for update in another order. The publish door checks that the companies
-- exist without locking them, and a reader tolerates a company that is gone. The run's Inngest concurrency is
-- one per Role, so two publishes for one Role never overlap; the advisory key and unique (role_id, set_number)
-- are the backstop. No provider is called. No column holds a person.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regclass('app.market_companies') is null
    or pg_catalog.to_regclass('app.market_company_identifiers') is null
    or pg_catalog.to_regclass('app.market_signals') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_exclusions') is null
    or pg_catalog.to_regclass('app.role_talent_studies') is null
    or pg_catalog.to_regclass('app.role_talent_study_feeders') is null
    or pg_catalog.to_regclass('app.outcome_events') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
        where attribute_row.attrelid = 'app.market_signals'::pg_catalog.regclass
          and not attribute_row.attisdropped
          and attribute_row.attname in ('is_live', 'function_key')) <> 2
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
        where attribute_row.attrelid = 'app.outcome_events'::pg_catalog.regclass
          and not attribute_row.attisdropped
          and attribute_row.attname in ('projected_at', 'role_id')) <> 2
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
        where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
          and not attribute_row.attisdropped
          and attribute_row.attname in (
            'exa_company_id', 'name', 'domain', 'industries', 'tracking_status', 'openness_score',
            'openness_scored_on')) <> 7
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
        where attribute_row.attrelid = 'app.role_talent_study_feeders'::pg_catalog.regclass
          and not attribute_row.attisdropped
          and attribute_row.attname = 'provider_company_id') <> 1
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_exclusion_matches(uuid,text,text,text,uuid,text,text,text,text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_domain_key(text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_name_key(text)') is null
    or pg_catalog.to_regprocedure('private.find_market_company_by_identifier(text,text)') is null
    or pg_catalog.to_regprocedure('private.market_company_identifier_value_is_valid(text,text)') is null
    or pg_catalog.to_regprocedure('private.market_signal_score_state(date,date)') is null
    or pg_catalog.to_regprocedure('private.read_role_talent_study_companies(uuid,text,text[])') is null
    or pg_catalog.to_regprocedure('private.role_talent_study_role_in_scope(uuid,boolean)') is null
    or pg_catalog.to_regprocedure('private.role_talent_study_keys_are(jsonb,text[])') is null
    or pg_catalog.to_regprocedure('private.role_talent_study_int_in(jsonb,numeric,numeric,boolean)') is null
    or pg_catalog.to_regprocedure('private.role_talent_study_text_in(jsonb,integer,boolean)') is null
    or pg_catalog.to_regprocedure('private.enrichment_timestamp(timestamp with time zone)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or pg_catalog.to_regprocedure('private.load_market_openness_for_function(uuid[],text)') is null
    or pg_catalog.to_regprocedure('private.load_market_company_as_of(uuid[],date[],text[])') is null
    or pg_catalog.to_regprocedure('private.load_company_outcomes_for_role(uuid,text,uuid[])') is null
    or pg_catalog.to_regprocedure('private.load_role_talent_study(uuid)') is null
    or (select pg_catalog.max(limit_row.ordinal)
        from private.talent_intelligence_policy_limits() as limit_row) is distinct from 56
  then
    raise exception 'The target ranking prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.role_target_ranking_requests') is not null
    or pg_catalog.to_regclass('app.role_target_recommendation_sets') is not null
    or pg_catalog.to_regclass('app.role_target_recommendations') is not null
    or pg_catalog.to_regclass('app.role_target_ranking_cursors') is not null
    or pg_catalog.to_regclass('app.outcome_events_role_projected_idx') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid =
          'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname like 'role\_target\_%'
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and (proc_row.proname like '%role\_target%'
          or proc_row.proname = 'talent_named_market_companies'))
  then
    raise exception 'A target ranking object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Policy: the eleven settings of the ranking
-- ---------------------------------------------------------------------------

-- The policy version is immutable and adding a defaulted column fires no row trigger, so version 1 and every
-- later version read these values without an update. The constraint names are short so none reaches the
-- identifier limit.
alter table app.talent_intelligence_policy_versions
  add column role_target_list_limit smallint not null default 50,
  add column role_target_named_weight smallint not null default 3000,
  add column role_target_study_share_weight smallint not null default 3000,
  add column role_target_openness_weight smallint not null default 2000,
  add column role_target_outcomes_weight smallint not null default 1500,
  add column role_target_early_joiner_weight smallint not null default 500,
  add column role_target_openness_full_points smallint not null default 60,
  add column role_target_openness_change_points smallint not null default 10,
  add column role_target_industry_candidate_limit smallint not null default 100,
  add column role_target_move_places smallint not null default 5,
  add column role_target_hint_feeder_count smallint not null default 10,
  add constraint talent_intelligence_policy_versions_rt_list_limit_check check (
    role_target_list_limit between 1 and 500),
  add constraint talent_intelligence_policy_versions_rt_named_weight_check check (
    role_target_named_weight between 0 and 10000),
  add constraint talent_intelligence_policy_versions_rt_study_weight_check check (
    role_target_study_share_weight between 0 and 10000),
  add constraint talent_intelligence_policy_versions_rt_open_weight_check check (
    role_target_openness_weight between 0 and 10000),
  add constraint talent_intelligence_policy_versions_rt_outcome_weight_check check (
    role_target_outcomes_weight between 0 and 10000),
  add constraint talent_intelligence_policy_versions_rt_early_weight_check check (
    role_target_early_joiner_weight between 0 and 10000),
  add constraint talent_intelligence_policy_versions_rt_open_full_check check (
    role_target_openness_full_points between 1 and 10000),
  add constraint talent_intelligence_policy_versions_rt_open_change_check check (
    role_target_openness_change_points between 1 and 10000),
  add constraint talent_intelligence_policy_versions_rt_industry_limit_check check (
    role_target_industry_candidate_limit between 0 and 100),
  add constraint talent_intelligence_policy_versions_rt_move_places_check check (
    role_target_move_places between 1 and 500),
  add constraint talent_intelligence_policy_versions_rt_hint_feeders_check check (
    role_target_hint_feeder_count between 0 and 100);

comment on column app.talent_intelligence_policy_versions.role_target_list_limit is
  'PRO-762. The most companies a ranked target set holds for a Role. 50 by default. Read by the next ranking run.';
comment on column app.talent_intelligence_policy_versions.role_target_named_weight is
  'PRO-762. Points a company earns when the brief names it, at the whole part (a part''s value is 0 to 10000 basis points, its points are the weight times the value over 10000, rounded down). 3000 by default. Read by the next ranking run.';
comment on column app.talent_intelligence_policy_versions.role_target_study_share_weight is
  'PRO-762. Points for a feeder''s share of the role study''s sample, at the whole part: the study''s largest visible feeder. 3000 by default. Read by the next ranking run.';
comment on column app.talent_intelligence_policy_versions.role_target_openness_weight is
  'PRO-762. Points for a company''s openness for the team, at the whole part: the score the full-points setting names. 2000 by default. Read by the next ranking run.';
comment on column app.talent_intelligence_policy_versions.role_target_outcomes_weight is
  'PRO-762. Points for how people from a company fared before (the CPL approval rate of the outcome stats, present only above their minimum sample), at the whole part. 1500 by default. Read by the next ranking run.';
comment on column app.talent_intelligence_policy_versions.role_target_early_joiner_weight is
  'PRO-762. Points for the share of a feeder''s sampled people who joined their next company early, at the whole part. 500 by default. Read by the next ranking run.';
comment on column app.talent_intelligence_policy_versions.role_target_openness_full_points is
  'PRO-762. The openness score that is a whole openness part; a higher score counts the same. 60 by default. Read by the next ranking run.';
comment on column app.talent_intelligence_policy_versions.role_target_openness_change_points is
  'PRO-762. How many points a listed company''s openness score must move, or whether it is current, before the hourly sweep asks for a new ranking. 10 by default. Read by the next sweep.';
comment on column app.talent_intelligence_policy_versions.role_target_industry_candidate_limit is
  'PRO-762. The most open companies of the client''s industry a ranking considers, by stored score. 0 turns industry candidates off. 100 by default. Read by the next ranking run.';
comment on column app.talent_intelligence_policy_versions.role_target_move_places is
  'PRO-762. A company that moved more places than this between two sets is reported as moved. 5 by default. Read when the changes are read.';
comment on column app.talent_intelligence_policy_versions.role_target_hint_feeder_count is
  'PRO-762. The most feeders a set''s search hints name. 10 by default. Read by the next ranking run.';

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
    (53, 'outcome_stats_minimum_sample', 'integer', 10, 1000),
    (54, 'talent_pool_not_now_revisit_months', 'integer', 1, 36),
    (55, 'talent_pool_recent_contact_days', 'integer', 30, 365),
    (56, 'talent_pool_unusable_profile_days', 'integer', 180, 1825),
    (57, 'role_target_list_limit', 'integer', 5, 200),
    (58, 'role_target_named_weight', 'integer', 0, 10000),
    (59, 'role_target_study_share_weight', 'integer', 0, 10000),
    (60, 'role_target_openness_weight', 'integer', 0, 10000),
    (61, 'role_target_outcomes_weight', 'integer', 0, 10000),
    (62, 'role_target_early_joiner_weight', 'integer', 0, 10000),
    (63, 'role_target_openness_full_points', 'integer', 10, 1000),
    (64, 'role_target_openness_change_points', 'integer', 1, 1000),
    (65, 'role_target_industry_candidate_limit', 'integer', 0, 100),
    (66, 'role_target_move_places', 'integer', 1, 50),
    (67, 'role_target_hint_feeder_count', 'integer', 0, 25)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit. PRO-753 added the manual refresh daily limit and company maximum and the three change thresholds. PRO-756 added the leadership arrival and tender offer fades. PRO-754 added the company enrichment reserve, the Crustdata credit price, the enrichment daily limit and the not found retry days. PRO-755 added the market data rule settings: the recent raise months and strength, the team shrinking window, declines, minimum team and gap, the hiring slowdown average, drop, minimum average and strength, and the days an enrichment stays fresh. PRO-758 added the as of headcount tolerance and the two early joiner settings. PRO-761 added the tenure baseline minimums, age limit and comparison percentages. PRO-765 added the profile refresh stale age, minimum interval, not found wait, reserve and daily limit. PRO-760 added the role study age, sample limit, minimum sample, feeder and title minimums, minimum companies, size range, reserve per result, daily limit and peer count. PRO-768 added the outcome stats window and minimum sample. PRO-769 added the talent pool revisit months, recent contact days and unusable profile days. PRO-762 added the target ranking list limit, the five part weights, the openness full and change points, the industry candidate limit, the places that make a move and the hint feeder count.';

-- ---------------------------------------------------------------------------
-- 2. Pure helpers the table checks use, granted to no runtime
-- ---------------------------------------------------------------------------

-- Whether a list is made of values from a closed list, each once, with at least p_minimum of them. An empty
-- list has no dimension, so it is allowed only for a minimum of zero.
create function private.role_target_text_set_is_valid(
  p_values text[],
  p_allowed text[],
  p_minimum integer
)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    (pg_catalog.cardinality(p_values) = 0 or pg_catalog.array_ndims(p_values) = 1)
    and pg_catalog.cardinality(p_values) >= p_minimum
    and p_values <@ p_allowed
    and (select pg_catalog.count(distinct value_row.value)
         from pg_catalog.unnest(p_values) as value_row (value))
      = pg_catalog.cardinality(p_values),
    false);
$function$;

-- Whether a JSON value is an object with exactly the ten count keys, each a whole number from zero.
create function private.role_target_counts_are_valid(p_value jsonb)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when pg_catalog.jsonb_typeof(p_value) = 'object' then
      private.role_talent_study_keys_are(p_value, array[
        'client', 'roleExclusion', 'aboveClient', 'unresolvedNamed', 'namedOverflow',
        'untrackedFeeders', 'nameOnlyFeeders', 'withoutReason', 'overLimit', 'industryTruncated'])
      and not exists (
        select 1 from pg_catalog.jsonb_each(p_value) as count_row (key, value)
        where not private.role_talent_study_int_in(count_row.value, 0, 2147483647, false))
    else false
  end;
$function$;

-- Whether a list is up to 500 Crustdata company ids, each written as the provider filter takes it, each once.
create function private.role_target_provider_ids_are_valid(p_ids text[])
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    (pg_catalog.cardinality(p_ids) = 0 or pg_catalog.array_ndims(p_ids) = 1)
    and pg_catalog.cardinality(p_ids) <= 500
    and not exists (
      select 1 from pg_catalog.unnest(p_ids) as id_row (value)
      where id_row.value is null or id_row.value !~ '^[1-9][0-9]{0,18}$')
    and (select pg_catalog.count(distinct id_row.value)
         from pg_catalog.unnest(p_ids) as id_row (value))
      = pg_catalog.cardinality(p_ids),
    false);
$function$;

-- Whether a JSON value is an object whose keys are all among the five parts.
create function private.role_target_parts_json_is_valid(p_value jsonb)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when pg_catalog.jsonb_typeof(p_value) = 'object' then not exists (
      select 1 from pg_catalog.jsonb_object_keys(p_value) as key_row (key)
      where key_row.key <> all (
        array['named', 'study_share', 'openness', 'outcomes', 'early_joiners']))
    else false
  end;
$function$;

-- A JSON array of strings as a text array in the order it was written, or null when it is anything else.
create function private.role_target_json_texts(p_value jsonb)
returns text[]
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when pg_catalog.jsonb_typeof(p_value) = 'array' and not exists (
      select 1 from pg_catalog.jsonb_array_elements(p_value) as element_row (value)
      where pg_catalog.jsonb_typeof(element_row.value) <> 'string')
    then array(
      select text_row.value
      from pg_catalog.jsonb_array_elements_text(p_value) with ordinality as text_row (value, position)
      order by text_row.position)
  end;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------------

create table app.role_target_recommendation_sets (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  set_number integer not null,
  inputs_fingerprint text not null,
  brief_fingerprint text not null,
  function_key text not null,
  study_id uuid,
  study_used boolean not null,
  thin_inputs boolean not null,
  thin_reason text,
  policy_version_id uuid not null,
  outcome_scope text,
  outcome_kind_basis text,
  stage_checked boolean not null,
  unavailable_parts text[] not null,
  exclusions_json jsonb not null,
  untracked_feeder_provider_ids text[] not null,
  hints_json jsonb not null,
  entry_count smallint not null,
  correlation_id uuid not null,
  built_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint role_target_recommendation_sets_pkey primary key (id),
  constraint role_target_recommendation_sets_role_number_key unique (role_id, set_number),
  constraint role_target_recommendation_sets_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint role_target_recommendation_sets_study_fkey
    foreign key (study_id) references app.role_talent_studies (id) on delete restrict,
  constraint role_target_recommendation_sets_policy_fkey
    foreign key (policy_version_id)
    references app.talent_intelligence_policy_versions (id) on delete restrict,
  constraint role_target_recommendation_sets_number_check check (set_number >= 1),
  constraint role_target_recommendation_sets_fingerprint_check check (
    inputs_fingerprint ~ '^[0-9a-f]{64}$' and brief_fingerprint ~ '^[0-9a-f]{64}$'),
  constraint role_target_recommendation_sets_function_check check (
    private.talent_role_function_is_known(function_key)),
  constraint role_target_recommendation_sets_study_used_check check (
    not study_used or study_id is not null),
  constraint role_target_recommendation_sets_thin_reason_check check (
    thin_reason is null or thin_reason in ('no_study', 'thin_study', 'study_outdated')),
  constraint role_target_recommendation_sets_thin_inputs_check check (
    thin_inputs = (thin_reason is not null) and thin_inputs = (not study_used)),
  constraint role_target_recommendation_sets_outcome_scope_check check (
    (outcome_scope is null) = (outcome_kind_basis is null)
    and (outcome_scope is null or outcome_scope in ('this_client', 'pooled'))
    and (outcome_kind_basis is null or outcome_kind_basis in ('role_kind', 'role_only'))),
  constraint role_target_recommendation_sets_unavailable_check check (
    private.role_target_text_set_is_valid(
      unavailable_parts,
      array['named', 'study_share', 'openness', 'outcomes', 'early_joiners'],
      0)),
  constraint role_target_recommendation_sets_exclusions_check check (
    private.role_target_counts_are_valid(exclusions_json)),
  constraint role_target_recommendation_sets_untracked_check check (
    private.role_target_provider_ids_are_valid(untracked_feeder_provider_ids)),
  constraint role_target_recommendation_sets_hints_check check (
    private.role_talent_study_keys_are(hints_json, array[
      'schemaVersion', 'studyId', 'studyQuality', 'earlyJoinRule', 'titleVariants', 'feeders',
      'usualTimeInRole'])
    and hints_json -> 'schemaVersion' = '1'::pg_catalog.jsonb),
  constraint role_target_recommendation_sets_entry_count_check check (
    entry_count between 0 and 500)
);

comment on table app.role_target_recommendation_sets is
  'PRO-762. One ranked list of target companies for a Role: the inputs it was built from (the brief''s fingerprint, the study read and whether it was used, the policy version, the outcome basis), what it left out and counted, the search hints for the persona writer and a fingerprint of every input that made it. Sets are numbered from 1 per Role without a gap; the highest is current; two consecutive sets never share a fingerprint. Never updated or deleted. Written only by private.publish_role_target_recommendations, which refuses a set that is not exactly what the rules produce. Holds company ids, names and counts. No personal data.';
comment on column app.role_target_recommendation_sets.inputs_fingerprint is
  'PRO-762. SHA-256 over the canonical inputs the ranking read, led by its version. A rebuild whose fingerprint equals the current set''s stores nothing.';
comment on column app.role_target_recommendation_sets.study_id is
  'PRO-762. The latest usable study of the Role that was read, whether or not it was used.';
comment on column app.role_target_recommendation_sets.study_used is
  'PRO-762. Whether the study answered for this brief and was usable, so its parts were scored. Otherwise thin_inputs says the list was built from the brief and openness alone.';
comment on column app.role_target_recommendation_sets.thin_reason is
  'PRO-762. no_study, thin_study (the study was flagged thin) or study_outdated (it was made for another brief); null when the study was used.';
comment on column app.role_target_recommendation_sets.outcome_scope is
  'PRO-762. Whether the outcome part counted this client''s people only or the pool''s, with outcome_kind_basis the basis of the rates; null when the outcome stats were unavailable.';
comment on column app.role_target_recommendation_sets.stage_checked is
  'PRO-762. Whether the client''s stage was known, so the stage rule left out companies stronger than the client.';
comment on column app.role_target_recommendation_sets.unavailable_parts is
  'PRO-762. The parts no listed company has.';
comment on column app.role_target_recommendation_sets.exclusions_json is
  'PRO-762. The counts of what the ranking met and did not list: the client, covered companies, companies above the client, texts and feeders that cannot be identified, texts beyond the first fifty, companies without a reason, companies past the limit and whether industry companies were cut.';
comment on column app.role_target_recommendation_sets.untracked_feeder_provider_ids is
  'PRO-762. The Crustdata ids of visible feeders that were not tracked, so the sweep can tell when one becomes tracked.';
comment on column app.role_target_recommendation_sets.hints_json is
  'PRO-762. The search hints the persona writer reads: title variants, top feeders with the day before which joining counts as early, and the usual time in the role. The contract in packages/contracts checks the rest.';

create table app.role_target_recommendations (
  set_id uuid not null,
  rank smallint not null,
  market_company_id uuid not null,
  company_name text not null,
  score integer not null,
  sources text[] not null,
  parts_json jsonb not null,
  reasons_json jsonb not null,
  unavailable_parts text[] not null,
  openness_state text,
  openness_score integer,
  stage_verdict text,
  constraint role_target_recommendations_pkey primary key (set_id, rank),
  constraint role_target_recommendations_company_key unique (set_id, market_company_id),
  constraint role_target_recommendations_set_fkey
    foreign key (set_id) references app.role_target_recommendation_sets (id) on delete restrict,
  constraint role_target_recommendations_rank_check check (rank between 1 and 500),
  constraint role_target_recommendations_name_check check (
    company_name = pg_catalog.btrim(company_name)
    and pg_catalog.char_length(company_name) between 1 and 300),
  constraint role_target_recommendations_score_check check (score between 0 and 50000),
  constraint role_target_recommendations_sources_check check (
    private.role_target_text_set_is_valid(
      sources, array['named', 'feeder', 'industry'], 1)),
  constraint role_target_recommendations_parts_check check (
    private.role_target_parts_json_is_valid(parts_json)),
  constraint role_target_recommendations_reasons_check check (
    case when pg_catalog.jsonb_typeof(reasons_json) = 'array'
      then pg_catalog.jsonb_array_length(reasons_json) between 1 and 8
      else false end),
  constraint role_target_recommendations_unavailable_check check (
    private.role_target_text_set_is_valid(
      unavailable_parts,
      array['named', 'study_share', 'openness', 'outcomes', 'early_joiners'],
      0)),
  constraint role_target_recommendations_openness_state_check check (
    openness_state is null
    or openness_state in ('current', 'stale', 'unscored', 'untracked')),
  constraint role_target_recommendations_openness_score_check check (
    coalesce(openness_state = 'current', false) = (openness_score is not null)
    and (openness_score is null or openness_score between 0 and 10000)),
  constraint role_target_recommendations_stage_verdict_check check (
    stage_verdict is null or stage_verdict in ('below', 'stage_unknown'))
);

comment on table app.role_target_recommendations is
  'PRO-762. One company of a ranked set: its place, score, sources, the parts that made the score with their figures, the reasons as template keys with stored figures (a screen renders them), the parts it lacked, its openness at the time and the verdict of the stage rule. The name is the name at build time. Never updated or deleted. No personal data.';
comment on column app.role_target_recommendations.market_company_id is
  'PRO-762. A plain reference with no foreign key: a publish inserts up to five hundred entries, and a foreign key would take a key share lock on each market company, in an order of its own, against private.settle_market_company_tracking, which locks many market companies for update in another. The publish door checks that every company exists when it stores a set, and a reader answers the id and the name stored at build time whether or not the company is still there.';
comment on column app.role_target_recommendations.parts_json is
  'PRO-762. An object keyed by each present part: value (basis points, 0 to 10000), points (the weight times the value over 10000, rounded down) and the whole-number figures the value came from.';
comment on column app.role_target_recommendations.reasons_json is
  'PRO-762. One to eight objects of part, template and values: named_in_brief, study_share, openness_signal, outcomes_approved, early_joiners.';
comment on column app.role_target_recommendations.stage_verdict is
  'PRO-762. below or stage_unknown, the two verdicts of the sourcing stage rule that let a company through; null when the client''s stage was not known and the rule did not run.';

create table app.role_target_ranking_requests (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  reason text not null,
  requested_by_member_id uuid,
  idempotency_key text not null,
  correlation_id uuid not null,
  requested_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  settled_outcome text,
  settled_set_id uuid,
  retrigger_count integer not null default 0,
  retrigger_reason text,
  retrigger_member_id uuid,
  constraint role_target_ranking_requests_pkey primary key (id),
  constraint role_target_ranking_requests_key_key unique (idempotency_key),
  constraint role_target_ranking_requests_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint role_target_ranking_requests_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint role_target_ranking_requests_set_fkey
    foreign key (settled_set_id)
    references app.role_target_recommendation_sets (id) on delete restrict,
  constraint role_target_ranking_requests_retrigger_member_fkey
    foreign key (retrigger_member_id) references app.members (id) on delete restrict,
  constraint role_target_ranking_requests_reason_check check (
    reason in (
      'first', 'brief_changed', 'study_completed', 'feeders_tracked', 'outcomes_changed',
      'openness_changed', 'member')),
  constraint role_target_ranking_requests_member_check check (
    (reason = 'member') = (requested_by_member_id is not null)),
  constraint role_target_ranking_requests_key_check check (
    pg_catalog.char_length(idempotency_key) between 1 and 200),
  constraint role_target_ranking_requests_outcome_check check (
    settled_outcome is null
    or settled_outcome in ('stored', 'unchanged', 'brief_not_ready', 'role_unavailable')),
  constraint role_target_ranking_requests_settled_check check (
    (settled_at is null) = (settled_outcome is null)),
  constraint role_target_ranking_requests_set_check check (
    coalesce(settled_outcome in ('stored', 'unchanged'), false) = (settled_set_id is not null)),
  constraint role_target_ranking_requests_retrigger_check check (
    retrigger_count >= 0
    and (retrigger_count = 0) = (retrigger_reason is null)
    and (retrigger_reason is null or retrigger_reason in (
      'first', 'brief_changed', 'study_completed', 'feeders_tracked', 'outcomes_changed',
      'openness_changed', 'member'))
    and coalesce(retrigger_reason = 'member', false) = (retrigger_member_id is not null))
);

comment on table app.role_target_ranking_requests is
  'PRO-762. A request for a ranking of one Role and why it was made. At most one per Role is pending within sixty minutes: a request that finds one writes nothing, and one run of the worker settles every request it read, with the set it stored, the current set it found unchanged, or none when the brief was not ready. Written only by the request and publish doors. No personal data.';
comment on column app.role_target_ranking_requests.idempotency_key is
  'PRO-762. The caller''s key, prefixed auto: for a job and member:<member id>: for a Member, so a retry of one call finds its request.';
comment on column app.role_target_ranking_requests.retrigger_count is
  'PRO-762. How many triggers found this request pending and were answered already_pending. It only grows. A run reads the sum over its pending requests with its state and gives it back when it settles them; a larger sum then means a trigger arrived after the run read its state, and the publish door writes a follow-up request so that trigger is not lost.';
comment on column app.role_target_ranking_requests.retrigger_reason is
  'PRO-762. The reason of the latest trigger that found this request pending, or member when any did; null with no retrigger. The follow-up request takes it.';
comment on column app.role_target_ranking_requests.retrigger_member_id is
  'PRO-762. The Member whose refresh was among those that found this request pending; set exactly when retrigger_reason is member.';
comment on column app.role_target_ranking_requests.settled_set_id is
  'PRO-762. The set a stored request created, or the current set an unchanged request was found equal to.';

create index role_target_ranking_requests_pending_idx
  on app.role_target_ranking_requests (role_id, requested_at)
  where settled_at is null;
create index role_target_ranking_requests_settled_idx
  on app.role_target_ranking_requests (role_id, settled_at desc)
  where settled_at is not null;

create table app.role_target_ranking_cursors (
  walk text not null,
  after_role_id uuid,
  laps_completed bigint not null default 0,
  last_lap_completed_at timestamptz,
  scanned_total bigint not null default 0,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint role_target_ranking_cursors_pkey primary key (walk),
  constraint role_target_ranking_cursors_walk_check check (walk in ('role_sweep')),
  constraint role_target_ranking_cursors_counts_check check (
    laps_completed >= 0 and scanned_total >= 0),
  constraint role_target_ranking_cursors_lap_check check (
    (laps_completed = 0) = (last_lap_completed_at is null))
);

comment on table app.role_target_ranking_cursors is
  'PRO-762. Where the sweep that asks which Roles need a ranking has got to, by Role key, so a walk over more Roles than one run reads resumes where it stopped instead of starting again. One row per walk. No personal data.';
comment on column app.role_target_ranking_cursors.after_role_id is
  'PRO-762. The last Role key the walk read; null at the start of a lap. A Role that was deleted since is no problem: the walk reads keys greater than it.';

insert into app.role_target_ranking_cursors (walk) values ('role_sweep');

-- The newest outcome event of a Role, so the sweep can tell a Role has new outcomes without reading them.
create index outcome_events_role_projected_idx
  on app.outcome_events (role_id, projected_at);

comment on index app.outcome_events_role_projected_idx is
  'PRO-762. The sweep asks for the newest projection time of one Role''s outcome events.';

create trigger role_target_recommendation_sets_immutable
  before update or delete on app.role_target_recommendation_sets
  for each row execute function private.reject_immutable_product_row();
create trigger role_target_recommendations_immutable
  before update or delete on app.role_target_recommendations
  for each row execute function private.reject_immutable_product_row();

-- ---------------------------------------------------------------------------
-- 4. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'role_target_recommendation_sets', 'role_target_recommendations',
    'role_target_ranking_requests', 'role_target_ranking_cursors'
  ] loop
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
-- 5. The named-company rule, shared with the role study
-- ---------------------------------------------------------------------------

-- Each text of a brief resolved to a market company, one row per text in the order given. A text that is a
-- host the market tracker knows resolves by that domain; otherwise it resolves by name when exactly one market
-- company (tracked or dormant) has that name once trimmed and lower-cased, is ambiguous when several do, and is
-- unmatched when none does. A row carries a company only for domain and name. One scan of the companies
-- answers every text, so the cost is that of the table, not of the number of texts.
create function private.talent_named_market_companies(p_texts text[])
returns table (ordinal integer, market_company_id uuid, resolution text)
language sql
stable
security definer
set search_path = ''
as $function$
  with texts as (
    select text_row.position as ord,
      pg_catalog.lower(pg_catalog.btrim(text_row.value)) as name_key,
      private.autonomous_sourcing_company_domain_key(text_row.value) as domain_key
    from pg_catalog.unnest(p_texts) with ordinality as text_row (value, position)
  ),
  by_domain as (
    select texts.ord, identifier_row.market_company_id
    from texts
    join app.market_company_identifiers as identifier_row
      on identifier_row.kind = 'domain' and identifier_row.value = texts.domain_key
    where texts.domain_key is not null
      and private.market_company_identifier_value_is_valid('domain', texts.domain_key)
  ),
  name_counts as (
    select pg_catalog.lower(pg_catalog.btrim(company_row.name)) as name_key,
      pg_catalog.count(*) as match_count,
      (pg_catalog.array_agg(company_row.id))[1] as only_id
    from app.market_companies as company_row
    where pg_catalog.lower(pg_catalog.btrim(company_row.name)) = any (
      select texts.name_key from texts)
    group by pg_catalog.lower(pg_catalog.btrim(company_row.name))
  )
  select texts.ord::pg_catalog.int4,
    coalesce(by_domain.market_company_id,
      case when name_counts.match_count = 1 then name_counts.only_id end),
    case
      when by_domain.market_company_id is not null then 'domain'
      when name_counts.match_count = 1 then 'name'
      when name_counts.match_count > 1 then 'ambiguous'
      else 'unmatched'
    end
  from texts
  left join by_domain on by_domain.ord = texts.ord
  left join name_counts on name_counts.name_key = texts.name_key
  order by texts.ord;
$function$;

-- The companies read of a role study, with the brief's texts resolved through
-- private.talent_named_market_companies instead of a copy of the rule. Same signature, outcomes, keys and
-- order as before.
create or replace function private.read_role_talent_study_companies(
  p_study_id uuid,
  p_client_domain text,
  p_named_texts text[]
)
returns table (outcome text, companies_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  client_id uuid;
  client_json jsonb;
  named_ids uuid[];
  unresolved integer;
  industry_keys text[];
  candidate_ids uuid[];
  truncated boolean := false;
begin
  if p_study_id is null or p_named_texts is null
    or (pg_catalog.cardinality(p_named_texts) > 0
      and pg_catalog.array_ndims(p_named_texts) is distinct from 1)
    or pg_catalog.cardinality(p_named_texts) > 50
    or exists (
      select 1 from pg_catalog.unnest(p_named_texts) as text_row (value)
      where text_row.value is null
        or pg_catalog.char_length(pg_catalog.btrim(text_row.value)) not between 1 and 300)
    or (p_client_domain is not null and pg_catalog.char_length(p_client_domain) > 2048)
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  if not exists (
    select 1 from app.role_talent_studies as study_row
    where study_row.id = p_study_id and study_row.status = 'queued'
  ) then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  if p_client_domain is not null then
    select found_row.market_company_id into client_id
    from private.find_market_company_by_identifier('domain', p_client_domain) as found_row
    where found_row.outcome = 'found';
  end if;

  with resolved as (
    select named_row.ordinal as ord, named_row.market_company_id
    from private.talent_named_market_companies(p_named_texts) as named_row
  )
  select coalesce((
      select pg_catalog.array_agg(first_row.market_company_id order by first_row.first_ord)
      from (
        select resolved.market_company_id, pg_catalog.min(resolved.ord) as first_ord
        from resolved
        where resolved.market_company_id is not null
        group by resolved.market_company_id
      ) as first_row), '{}'::uuid[]),
    (select pg_catalog.count(*) from resolved where resolved.market_company_id is null)::integer
  into named_ids, unresolved;

  select pg_catalog.array_agg(distinct key_row.key)
  into industry_keys
  from app.market_companies as company_row
  cross join lateral (
    select nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '') as key
    from pg_catalog.unnest(company_row.industries) as label_row (label)
  ) as key_row
  where company_row.id = client_id and key_row.key is not null;
  if industry_keys is null then
    select pg_catalog.array_agg(distinct key_row.key)
    into industry_keys
    from app.market_companies as company_row
    cross join lateral (
      select nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '') as key
      from pg_catalog.unnest(company_row.industries) as label_row (label)
    ) as key_row
    where company_row.id = any (named_ids) and key_row.key is not null;
  end if;

  if industry_keys is not null then
    candidate_ids := array(
      select company_row.id
      from app.market_companies as company_row
      where company_row.tracking_status = 'tracked'
        and company_row.crust_company_id is not null
        and company_row.latest_headcount is not null
        and (client_id is null or company_row.id <> client_id)
        and exists (
          select 1 from pg_catalog.unnest(company_row.industries) as label_row (label)
          where nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '')
            = any (industry_keys))
      order by company_row.id
      limit 2001);
    truncated := pg_catalog.cardinality(candidate_ids) > 2000;
    candidate_ids := candidate_ids[1:2000];
  end if;

  if client_id is not null then
    select private.role_talent_study_company_json(company_row) into client_json
    from app.market_companies as company_row where company_row.id = client_id;
  end if;

  return query select 'read'::text, pg_catalog.jsonb_build_object(
    'client', client_json,
    'named', coalesce((
      select pg_catalog.jsonb_agg(private.role_talent_study_company_json(company_row)
        order by named_row.position)
      from pg_catalog.unnest(named_ids) with ordinality as named_row (id, position)
      join app.market_companies as company_row on company_row.id = named_row.id),
      '[]'::pg_catalog.jsonb),
    'unresolvedNamedCount', unresolved,
    'candidates', coalesce((
      select pg_catalog.jsonb_agg(private.role_talent_study_company_json(company_row)
        order by company_row.id)
      from app.market_companies as company_row
      where company_row.id = any (coalesce(candidate_ids, '{}'::uuid[]))),
      '[]'::pg_catalog.jsonb),
    'candidatesTruncated', truncated);
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The client a Role hires for as a market company, and the keys its own name and domain match under: the
-- market company on the client's domain (null when the market tracker has none) and the client's domain and
-- name keys as the exclusion rule writes them. A client with no domain has no domain key.
create function private.role_target_client(p_role_id uuid)
returns table (client_market_company_id uuid, client_domain_key text, client_name_key text)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    (select found_row.market_company_id
     from private.find_market_company_by_identifier(
       'domain', company_row.primary_domain::pg_catalog.text) as found_row
     where company_row.primary_domain is not null and found_row.outcome = 'found'),
    private.autonomous_sourcing_company_domain_key(company_row.primary_domain::pg_catalog.text),
    private.autonomous_sourcing_company_name_key(company_row.name)
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id;
$function$;

-- Why a market company cannot be on a Role's set: client when it is the client's market company or the
-- client's own domain or name covers it by the exclusion rule, role_exclusion when an active exclusion of the
-- Role covers it, null otherwise. The sourcing engine's own match rule decides both; nothing is copied.
create function private.role_target_market_company_exclusion(
  p_role_id uuid,
  p_market_company_id uuid,
  p_client_market_company_id uuid,
  p_client_domain_key text,
  p_client_name_key text
)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when market_row.id = p_client_market_company_id then 'client'
    when private.autonomous_sourcing_exclusion_matches(
      null, null, p_client_domain_key, p_client_name_key, null,
      market_row.exa_company_id, market_row.domain, market_row.name, null) then 'client'
    when exists (
      select 1
      from app.autonomous_sourcing_exclusions as exclusion_row
      where exclusion_row.role_id = p_role_id
        and exclusion_row.lifted_at is null
        and private.autonomous_sourcing_exclusion_matches(
          exclusion_row.target_company_id, exclusion_row.provider_company_id,
          exclusion_row.domain, exclusion_row.name_key, null,
          market_row.exa_company_id, market_row.domain, market_row.name, null))
      then 'role_exclusion'
  end
  from app.market_companies as market_row
  where market_row.id = p_market_company_id;
$function$;

-- The eleven settings a ranking reads and the three company-as-of settings its stage and early-join rules
-- read, by column name, with the version they came from.
create function private.role_target_settings_json(p_policy app.talent_intelligence_policy_versions)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'policyVersionId', p_policy.id,
    'policyVersion', p_policy.version_number,
    'role_target_list_limit', p_policy.role_target_list_limit,
    'role_target_named_weight', p_policy.role_target_named_weight,
    'role_target_study_share_weight', p_policy.role_target_study_share_weight,
    'role_target_openness_weight', p_policy.role_target_openness_weight,
    'role_target_outcomes_weight', p_policy.role_target_outcomes_weight,
    'role_target_early_joiner_weight', p_policy.role_target_early_joiner_weight,
    'role_target_openness_full_points', p_policy.role_target_openness_full_points,
    'role_target_openness_change_points', p_policy.role_target_openness_change_points,
    'role_target_industry_candidate_limit', p_policy.role_target_industry_candidate_limit,
    'role_target_move_places', p_policy.role_target_move_places,
    'role_target_hint_feeder_count', p_policy.role_target_hint_feeder_count,
    'company_as_of_headcount_tolerance_months', p_policy.company_as_of_headcount_tolerance_months,
    'company_early_joiner_headcount_under', p_policy.company_early_joiner_headcount_under,
    'company_early_joiner_before_stage_rank', p_policy.company_early_joiner_before_stage_rank);
$function$;

-- The one place a ranking is requested, under the Role's advisory key: the replay of the key, the request
-- that is already pending within sixty minutes (which counts the trigger on itself, so a run that settles it
-- can tell one arrived after it read its state), then the row and the outbox event that wakes the worker, in
-- one transaction. A stale pending request never holds a new one back; the run settles stale ones too.
create function private.queue_role_target_ranking_request(
  p_role_id uuid,
  p_reason text,
  p_member_id uuid,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (outcome text, request_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  existing_record app.role_target_ranking_requests%rowtype;
  pending_record app.role_target_ranking_requests%rowtype;
  company_id_value uuid;
  new_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('role-target-ranking:' || p_role_id::text, 0));

  select request_row.* into existing_record
  from app.role_target_ranking_requests as request_row
  where request_row.idempotency_key = p_idempotency_key;
  if existing_record.id is not null then
    if existing_record.role_id = p_role_id and existing_record.reason = p_reason
      and existing_record.requested_by_member_id is not distinct from p_member_id
    then
      return query select 'requested'::text, existing_record.id;
    else
      return query select 'idempotency_conflict'::text, null::uuid;
    end if;
    return;
  end if;

  select request_row.* into pending_record
  from app.role_target_ranking_requests as request_row
  where request_row.role_id = p_role_id
    and request_row.settled_at is null
    and request_row.requested_at > now_ts - pg_catalog.make_interval(mins => 60)
  order by request_row.requested_at desc, request_row.id desc
  limit 1;
  if pending_record.id is not null then
    update app.role_target_ranking_requests as request_row set
      retrigger_count = request_row.retrigger_count + 1,
      retrigger_reason = case when request_row.retrigger_reason = 'member'
        then request_row.retrigger_reason else p_reason end,
      retrigger_member_id = case when request_row.retrigger_reason = 'member'
        then request_row.retrigger_member_id else p_member_id end
    where request_row.id = pending_record.id;
    return query select 'already_pending'::text, pending_record.id;
    return;
  end if;

  select role_row.company_id into company_id_value
  from app.roles as role_row where role_row.id = p_role_id;
  begin
    insert into app.role_target_ranking_requests (
      id, role_id, reason, requested_by_member_id, idempotency_key, correlation_id
    ) values (
      new_id, p_role_id, p_reason, p_member_id, p_idempotency_key, p_correlation_id);
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id
    ) values (
      outbox_id, 'role_target_ranking_request', new_id,
      'provena/role-target-ranking.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', p_correlation_id,
        'causationId', null,
        'outboxEventId', outbox_id,
        'companyId', company_id_value,
        'roleId', p_role_id,
        'candidacyId', null,
        'recordId', new_id),
      1, 'role-target-ranking.requested.v1:' || new_id::text, p_correlation_id);
  exception when unique_violation then
    select request_row.* into existing_record
    from app.role_target_ranking_requests as request_row
    where request_row.idempotency_key = p_idempotency_key;
    if existing_record.id is not null
      and existing_record.role_id = p_role_id and existing_record.reason = p_reason
      and existing_record.requested_by_member_id is not distinct from p_member_id
    then
      return query select 'requested'::text, existing_record.id;
    else
      return query select 'idempotency_conflict'::text, null::uuid;
    end if;
    return;
  end;
  return query select 'requested'::text, new_id;
end
$function$;

-- Asks for a ranking again when a trigger found a request pending after the run that settled it had read its
-- state: the requests of the Role with the given ids that were settled by this transaction (so a request
-- settled earlier is never looked at again) carry a retrigger count above the one the run was given with its
-- state. The follow-up takes the reason and Member of a retrigger, a Member's first, and is keyed by the request
-- it follows, so one settled request follows up once. It goes through private.queue_role_target_ranking_request,
-- so a request that was made after the run's read and is still pending answers already_pending and no second
-- one is written. The caller holds the Role's advisory key. True when a follow-up request was written.
create function private.role_target_follow_up_request(
  p_role_id uuid,
  p_request_ids uuid[],
  p_retriggers_seen integer,
  p_correlation_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  late_record record;
  retriggers_now bigint;
  queued record;
begin
  select coalesce(pg_catalog.sum(request_row.retrigger_count), 0) into retriggers_now
  from app.role_target_ranking_requests as request_row
  where request_row.id = any (p_request_ids)
    and request_row.role_id = p_role_id
    and request_row.settled_at = pg_catalog.transaction_timestamp();
  if retriggers_now <= p_retriggers_seen then
    return false;
  end if;
  select request_row.id, request_row.retrigger_reason, request_row.retrigger_member_id
  into late_record
  from app.role_target_ranking_requests as request_row
  where request_row.id = any (p_request_ids)
    and request_row.role_id = p_role_id
    and request_row.settled_at = pg_catalog.transaction_timestamp()
    and request_row.retrigger_count > 0
  order by (request_row.retrigger_reason = 'member') desc, request_row.requested_at desc, request_row.id desc
  limit 1;
  if late_record.id is null then
    return false;
  end if;
  select queue_row.* into queued
  from private.queue_role_target_ranking_request(
    p_role_id, late_record.retrigger_reason, late_record.retrigger_member_id,
    'followup:' || late_record.id::text, p_correlation_id
  ) as queue_row;
  return queued.outcome = 'requested';
end
$function$;

-- What the sweep needs to know about one active Role, from rows it reads without a lock: whether a request
-- is pending, the current set with the companies it lists and how open each was, the latest usable study,
-- when the last settled request was made, when the newest outcome event of the Role was projected, and
-- whether a feeder that was untracked when the set was built has been tracked since.
create function private.role_target_watch_json(p_role_id uuid, p_now timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'roleId', p_role_id,
    'pendingRequest', exists (
      select 1 from app.role_target_ranking_requests as request_row
      where request_row.role_id = p_role_id and request_row.settled_at is null
        and request_row.requested_at > p_now - pg_catalog.make_interval(mins => 60)),
    'currentSet', case when set_row.id is null then null else pg_catalog.jsonb_build_object(
      'setId', set_row.id,
      'briefFingerprint', set_row.brief_fingerprint,
      'studyId', set_row.study_id,
      'functionKey', set_row.function_key,
      'listed', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'marketCompanyId', entry_row.market_company_id,
            'opennessState', entry_row.openness_state,
            'opennessScore', entry_row.openness_score)
          order by entry_row.rank)
        from app.role_target_recommendations as entry_row
        where entry_row.set_id = set_row.id), '[]'::pg_catalog.jsonb)) end,
    'latestStudyId', (
      select study_row.id from app.role_talent_studies as study_row
      where study_row.role_id = p_role_id and study_row.status in ('completed', 'thin')
      order by study_row.settled_at desc, study_row.id desc
      limit 1),
    'lastRankRequestedAt', (
      select private.enrichment_timestamp(request_row.requested_at)
      from app.role_target_ranking_requests as request_row
      where request_row.role_id = p_role_id
        and request_row.settled_outcome in ('stored', 'unchanged')
      order by request_row.settled_at desc, request_row.requested_at desc
      limit 1),
    'latestOutcomeProjectedAt', (
      select private.enrichment_timestamp(pg_catalog.max(event_row.projected_at))
      from app.outcome_events as event_row
      where event_row.role_id = p_role_id),
    'feedersTracked', coalesce(set_row.id is not null and exists (
      select 1
      from pg_catalog.unnest(set_row.untracked_feeder_provider_ids) as feeder_row (provider_id)
      join app.market_company_identifiers as identifier_row
        on identifier_row.kind = 'crust_id' and identifier_row.value = feeder_row.provider_id), false))
  from (select 1) as one_row
  left join lateral (
    select current_set.*
    from app.role_target_recommendation_sets as current_set
    where current_set.role_id = p_role_id
    order by current_set.set_number desc
    limit 1
  ) as set_row on true;
$function$;

-- Why a set is not exactly what the rules produce, as a short code, or null when it is. It reads the set the
-- worker computed and checks every figure the tables rely on against the policy version the set was ranked
-- under: the keys and kinds of every field; the thin and study relations; each entry's parts (the value, the
-- points as the weight times the value over 10000 rounded down, nothing above the weight), its score as their
-- sum, its unavailable parts as the complement of the present ones, its reasons (one to eight, each for a
-- present part and with that part's template), its openness fields and its stage verdict; the ranks, the
-- order by score, name key and id; the limit; that every company exists and that none is the client or
-- covered by an exclusion of the Role. What it cannot check is the stage rule, which only TypeScript can read
-- the histories for. Never raises on a malformed set.
create function private.role_target_set_problem(
  p_role_id uuid,
  p_set jsonb,
  p_policy app.talent_intelligence_policy_versions
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  all_parts constant text[] :=
    array['named', 'study_share', 'openness', 'outcomes', 'early_joiners'];
  uuid_pattern constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  study_used boolean;
  thin_inputs boolean;
  stage_checked boolean;
  study_id_value uuid;
  entries jsonb;
  entry_row record;
  part_row record;
  reason_row record;
  entry_number integer;
  entry_count integer;
  entry_score integer;
  points_sum integer;
  weight integer;
  value_number integer;
  points_number integer;
  present_parts text[];
  entry_id uuid;
  entry_key text;
  previous_score integer;
  previous_key text;
  previous_id uuid;
  state_value text;
  client_row record;
begin
  if p_policy.id is null or pg_catalog.jsonb_typeof(p_set) is distinct from 'object' then
    return 'set_shape';
  end if;
  if not private.role_talent_study_keys_are(p_set, array[
    'inputsFingerprint', 'briefFingerprint', 'functionKey', 'studyId', 'studyUsed', 'thinInputs',
    'thinReason', 'outcomeScope', 'outcomeKindBasis', 'stageChecked', 'unavailableParts',
    'exclusions', 'untrackedFeederProviderIds', 'hints', 'entries'])
  then
    return 'set_keys';
  end if;
  if pg_catalog.jsonb_typeof(p_set -> 'studyUsed') is distinct from 'boolean'
    or pg_catalog.jsonb_typeof(p_set -> 'thinInputs') is distinct from 'boolean'
    or pg_catalog.jsonb_typeof(p_set -> 'stageChecked') is distinct from 'boolean'
  then
    return 'flags';
  end if;
  study_used := (p_set ->> 'studyUsed')::pg_catalog.bool;
  thin_inputs := (p_set ->> 'thinInputs')::pg_catalog.bool;
  stage_checked := (p_set ->> 'stageChecked')::pg_catalog.bool;
  if not private.role_talent_study_text_in(p_set -> 'inputsFingerprint', 64, false)
    or not private.role_talent_study_text_in(p_set -> 'briefFingerprint', 64, false)
    or (p_set ->> 'inputsFingerprint') !~ '^[0-9a-f]{64}$'
    or (p_set ->> 'briefFingerprint') !~ '^[0-9a-f]{64}$'
  then
    return 'fingerprint';
  end if;
  if not private.role_talent_study_text_in(p_set -> 'functionKey', 40, false)
    or not private.talent_role_function_is_known(p_set ->> 'functionKey')
  then
    return 'function';
  end if;
  if pg_catalog.jsonb_typeof(p_set -> 'studyId') = 'string'
    and (p_set ->> 'studyId') ~ uuid_pattern
  then
    study_id_value := (p_set ->> 'studyId')::pg_catalog.uuid;
    if not exists (
      select 1 from app.role_talent_studies as study_row
      where study_row.id = study_id_value and study_row.role_id = p_role_id
        and study_row.status in ('completed', 'thin'))
    then
      return 'study';
    end if;
  elsif pg_catalog.jsonb_typeof(p_set -> 'studyId') is distinct from 'null' then
    return 'study';
  end if;
  if (study_used and study_id_value is null)
    or thin_inputs = study_used
    or not (case
      when thin_inputs then private.role_talent_study_text_in(p_set -> 'thinReason', 40, false)
        and (p_set ->> 'thinReason') in ('no_study', 'thin_study', 'study_outdated')
      else pg_catalog.jsonb_typeof(p_set -> 'thinReason') = 'null'
    end)
  then
    return 'thin';
  end if;
  if not (
    (pg_catalog.jsonb_typeof(p_set -> 'outcomeScope') = 'null'
      and pg_catalog.jsonb_typeof(p_set -> 'outcomeKindBasis') = 'null')
    or (private.role_talent_study_text_in(p_set -> 'outcomeScope', 20, false)
      and (p_set ->> 'outcomeScope') in ('this_client', 'pooled')
      and private.role_talent_study_text_in(p_set -> 'outcomeKindBasis', 20, false)
      and (p_set ->> 'outcomeKindBasis') in ('role_kind', 'role_only'))
  ) then
    return 'outcome_basis';
  end if;
  if not private.role_target_text_set_is_valid(
    private.role_target_json_texts(p_set -> 'unavailableParts'), all_parts, 0)
  then
    return 'unavailable_parts';
  end if;
  if not private.role_target_counts_are_valid(p_set -> 'exclusions') then
    return 'exclusions';
  end if;
  if not private.role_target_provider_ids_are_valid(
    private.role_target_json_texts(p_set -> 'untrackedFeederProviderIds'))
  then
    return 'untracked_feeders';
  end if;
  if not private.role_talent_study_keys_are(p_set -> 'hints', array[
      'schemaVersion', 'studyId', 'studyQuality', 'earlyJoinRule', 'titleVariants', 'feeders',
      'usualTimeInRole'])
    or (p_set -> 'hints' -> 'schemaVersion') is distinct from '1'::pg_catalog.jsonb
  then
    return 'hints';
  end if;

  entries := p_set -> 'entries';
  if pg_catalog.jsonb_typeof(entries) is distinct from 'array' then
    return 'entries';
  end if;
  entry_count := pg_catalog.jsonb_array_length(entries);
  if entry_count > p_policy.role_target_list_limit or entry_count > 500 then
    return 'over_limit';
  end if;

  select * into client_row from private.role_target_client(p_role_id);
  entry_number := 0;
  for entry_row in
    select element_row.value as entry, element_row.position as position
    from pg_catalog.jsonb_array_elements(entries) with ordinality as element_row (value, position)
    order by element_row.position
  loop
    entry_number := entry_number + 1;
    if not private.role_talent_study_keys_are(entry_row.entry, array[
      'rank', 'marketCompanyId', 'companyName', 'companyNameKey', 'score', 'sources', 'parts',
      'reasons', 'unavailableParts', 'opennessState', 'opennessScore', 'stageVerdict'])
    then
      return 'entry_keys';
    end if;
    if not private.role_talent_study_int_in(entry_row.entry -> 'rank', 1, 500, false)
      or (entry_row.entry ->> 'rank')::pg_catalog.int4 <> entry_number
    then
      return 'rank';
    end if;
    if pg_catalog.jsonb_typeof(entry_row.entry -> 'marketCompanyId') is distinct from 'string'
      or (entry_row.entry ->> 'marketCompanyId') !~ uuid_pattern
    then
      return 'company';
    end if;
    entry_id := (entry_row.entry ->> 'marketCompanyId')::pg_catalog.uuid;
    if not exists (select 1 from app.market_companies as market_row where market_row.id = entry_id) then
      return 'company';
    end if;
    if private.role_target_market_company_exclusion(
      p_role_id, entry_id, client_row.client_market_company_id, client_row.client_domain_key,
      client_row.client_name_key) is not null
    then
      return 'excluded_company';
    end if;
    if not private.role_talent_study_text_in(entry_row.entry -> 'companyName', 300, false)
      or not private.role_talent_study_text_in(entry_row.entry -> 'companyNameKey', 1200, false)
    then
      return 'name';
    end if;
    entry_key := entry_row.entry ->> 'companyNameKey';
    if not private.role_talent_study_int_in(entry_row.entry -> 'score', 0, 50000, false) then
      return 'score';
    end if;
    entry_score := (entry_row.entry ->> 'score')::pg_catalog.int4;
    if not private.role_target_text_set_is_valid(
      private.role_target_json_texts(entry_row.entry -> 'sources'),
      array['named', 'feeder', 'industry'], 1)
    then
      return 'sources';
    end if;

    if pg_catalog.jsonb_typeof(entry_row.entry -> 'parts') is distinct from 'object'
      or not private.role_target_parts_json_is_valid(entry_row.entry -> 'parts')
      or not (entry_row.entry -> 'parts') ? 'named'
    then
      return 'parts';
    end if;
    points_sum := 0;
    present_parts := '{}'::pg_catalog.text[];
    for part_row in
      select key_row.key as part, key_row.value as figures
      from pg_catalog.jsonb_each(entry_row.entry -> 'parts') as key_row (key, value)
    loop
      if not (case
        when pg_catalog.jsonb_typeof(part_row.figures) = 'object'
          then part_row.figures ?& array['value', 'points']
            and not exists (
              select 1 from pg_catalog.jsonb_each(part_row.figures) as figure_item (key, value)
              where not private.role_talent_study_int_in(
                figure_item.value, 0, 2147483647, false))
        else false
      end) then
        return 'part_figures';
      end if;
      weight := case part_row.part
        when 'named' then p_policy.role_target_named_weight
        when 'study_share' then p_policy.role_target_study_share_weight
        when 'openness' then p_policy.role_target_openness_weight
        when 'outcomes' then p_policy.role_target_outcomes_weight
        else p_policy.role_target_early_joiner_weight
      end;
      value_number := (part_row.figures ->> 'value')::pg_catalog.int4;
      points_number := (part_row.figures ->> 'points')::pg_catalog.int4;
      if value_number > 10000 or points_number > weight
        or points_number <> pg_catalog.floor((weight::pg_catalog.numeric * value_number) / 10000)
      then
        return 'part_points';
      end if;
      points_sum := points_sum + points_number;
      present_parts := present_parts || part_row.part;
    end loop;
    if points_sum <> entry_score then
      return 'score_sum';
    end if;
    if private.role_target_json_texts(entry_row.entry -> 'unavailableParts') is null
      or not private.role_target_text_set_is_valid(
        private.role_target_json_texts(entry_row.entry -> 'unavailableParts'), all_parts, 0)
      or (select pg_catalog.array_agg(part.value order by part.value)
          from pg_catalog.unnest(all_parts) as part (value)
          where part.value <> all (present_parts))
        is distinct from (
          select pg_catalog.array_agg(part.value order by part.value)
          from pg_catalog.unnest(private.role_target_json_texts(entry_row.entry -> 'unavailableParts'))
            as part (value))
    then
      return 'entry_unavailable';
    end if;

    if not (case
      when pg_catalog.jsonb_typeof(entry_row.entry -> 'reasons') = 'array'
        then pg_catalog.jsonb_array_length(entry_row.entry -> 'reasons') between 1 and 8
      else false
    end) then
      return 'reasons';
    end if;
    for reason_row in
      select element_row.value as reason
      from pg_catalog.jsonb_array_elements(entry_row.entry -> 'reasons') as element_row (value)
    loop
      if not private.role_talent_study_keys_are(reason_row.reason, array['part', 'template', 'values'])
        or pg_catalog.jsonb_typeof(reason_row.reason -> 'part') is distinct from 'string'
        or pg_catalog.jsonb_typeof(reason_row.reason -> 'template') is distinct from 'string'
        or pg_catalog.jsonb_typeof(reason_row.reason -> 'values') is distinct from 'object'
        or (reason_row.reason ->> 'part') <> all (present_parts)
        or (reason_row.reason ->> 'template') is distinct from (
          case reason_row.reason ->> 'part'
            when 'named' then 'named_in_brief'
            when 'study_share' then 'study_share'
            when 'openness' then 'openness_signal'
            when 'outcomes' then 'outcomes_approved'
            when 'early_joiners' then 'early_joiners'
          end)
      then
        return 'reason';
      end if;
    end loop;

    if pg_catalog.jsonb_typeof(entry_row.entry -> 'opennessState') = 'null' then
      state_value := null;
    elsif private.role_talent_study_text_in(entry_row.entry -> 'opennessState', 20, false)
      and (entry_row.entry ->> 'opennessState') in ('current', 'stale', 'unscored', 'untracked')
    then
      state_value := entry_row.entry ->> 'opennessState';
    else
      return 'openness';
    end if;
    if coalesce(state_value = 'current', false) <> (present_parts @> array['openness'])
      or not private.role_talent_study_int_in(
        entry_row.entry -> 'opennessScore', 0, 10000, not coalesce(state_value = 'current', false))
      or coalesce(state_value = 'current', false) <>
        (pg_catalog.jsonb_typeof(entry_row.entry -> 'opennessScore') = 'number')
    then
      return 'openness';
    end if;
    if stage_checked then
      if not private.role_talent_study_text_in(entry_row.entry -> 'stageVerdict', 20, false)
        or (entry_row.entry ->> 'stageVerdict') not in ('below', 'stage_unknown')
      then
        return 'stage_verdict';
      end if;
    elsif pg_catalog.jsonb_typeof(entry_row.entry -> 'stageVerdict') is distinct from 'null' then
      return 'stage_verdict';
    end if;

    if previous_id is not null and not (
      entry_score < previous_score
      or (entry_score = previous_score
        and (entry_key collate pg_catalog."C" > previous_key collate pg_catalog."C"
          or (entry_key = previous_key and entry_id > previous_id)))
    ) then
      return 'order';
    end if;
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(entries) with ordinality as other_row (value, position)
      where other_row.position < entry_row.position
        and other_row.value ->> 'marketCompanyId' = entry_row.entry ->> 'marketCompanyId'
    ) then
      return 'duplicate_company';
    end if;
    previous_score := entry_score;
    previous_key := entry_key;
    previous_id := entry_id;
  end loop;
  return null;
end
$function$;

-- A set as a reader sees it: the set's own fields, the policy version's number, its entries by rank and the
-- hints. Never the inputs fingerprint, the correlation id or the untracked ids, which are for the sweep.
create function private.role_target_set_json(p_set app.role_target_recommendation_sets)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'setId', p_set.id,
    'setNumber', p_set.set_number,
    'builtAt', private.enrichment_timestamp(p_set.built_at),
    'briefFingerprint', p_set.brief_fingerprint,
    'functionKey', p_set.function_key,
    'studyId', p_set.study_id,
    'studyUsed', p_set.study_used,
    'thinInputs', p_set.thin_inputs,
    'thinReason', p_set.thin_reason,
    'outcomeScope', p_set.outcome_scope,
    'outcomeKindBasis', p_set.outcome_kind_basis,
    'stageChecked', p_set.stage_checked,
    'unavailableParts', pg_catalog.to_jsonb(p_set.unavailable_parts),
    'exclusions', p_set.exclusions_json,
    'hints', p_set.hints_json,
    'policyVersion', (
      select policy_row.version_number
      from app.talent_intelligence_policy_versions as policy_row
      where policy_row.id = p_set.policy_version_id),
    'entries', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'rank', entry_row.rank,
          'marketCompanyId', entry_row.market_company_id,
          'companyName', entry_row.company_name,
          'score', entry_row.score,
          'sources', pg_catalog.to_jsonb(entry_row.sources),
          'parts', entry_row.parts_json,
          'reasons', entry_row.reasons_json,
          'unavailableParts', pg_catalog.to_jsonb(entry_row.unavailable_parts),
          'opennessState', entry_row.openness_state,
          'opennessScore', entry_row.openness_score,
          'stageVerdict', entry_row.stage_verdict)
        order by entry_row.rank)
      from app.role_target_recommendations as entry_row
      where entry_row.set_id = p_set.id), '[]'::pg_catalog.jsonb));
$function$;

-- The current set of a Role (the highest number) as a reader sees it, or null, and the state of its requests:
-- the pending one within sixty minutes and the last one settled. Takes no lock and writes nothing.
create function private.role_target_recommendations_read(p_role_id uuid)
returns table (set_json jsonb, state_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  set_record app.role_target_recommendation_sets%rowtype;
begin
  select set_row.* into set_record
  from app.role_target_recommendation_sets as set_row
  where set_row.role_id = p_role_id
  order by set_row.set_number desc
  limit 1;
  return query select
    case when set_record.id is not null then private.role_target_set_json(set_record) end,
    pg_catalog.jsonb_build_object(
      'pending', (
        select pg_catalog.jsonb_build_object(
          'reason', request_row.reason,
          'requestedAt', private.enrichment_timestamp(request_row.requested_at))
        from app.role_target_ranking_requests as request_row
        where request_row.role_id = p_role_id and request_row.settled_at is null
          and request_row.requested_at > now_ts - pg_catalog.make_interval(mins => 60)
        order by request_row.requested_at desc, request_row.id desc
        limit 1),
      'lastSettled', (
        select pg_catalog.jsonb_build_object(
          'outcome', request_row.settled_outcome,
          'settledAt', private.enrichment_timestamp(request_row.settled_at))
        from app.role_target_ranking_requests as request_row
        where request_row.role_id = p_role_id and request_row.settled_at is not null
        order by request_row.settled_at desc, request_row.requested_at desc, request_row.id desc
        limit 1));
end
$function$;

-- How the current set differs from the one before it: the companies that entered, the companies that left
-- (with the place they had) and those that moved more places than the policy's setting now says. Sets are
-- numbered without a gap, so the one before is the previous number; the first set has none and says so.
-- Null when the Role has no set.
create function private.role_target_changes_read(p_role_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  current_record app.role_target_recommendation_sets%rowtype;
  previous_record app.role_target_recommendation_sets%rowtype;
  move_places integer;
begin
  select set_row.* into current_record
  from app.role_target_recommendation_sets as set_row
  where set_row.role_id = p_role_id
  order by set_row.set_number desc
  limit 1;
  if current_record.id is null then
    return null;
  end if;
  move_places := (private.current_talent_intelligence_policy()).role_target_move_places;
  select set_row.* into previous_record
  from app.role_target_recommendation_sets as set_row
  where set_row.role_id = p_role_id and set_row.set_number = current_record.set_number - 1;
  if previous_record.id is null then
    return pg_catalog.jsonb_build_object(
      'currentSetId', current_record.id,
      'currentSetNumber', current_record.set_number,
      'previousSetId', null,
      'firstSet', true,
      'movePlaces', move_places,
      'entered', '[]'::pg_catalog.jsonb,
      'left', '[]'::pg_catalog.jsonb,
      'moved', '[]'::pg_catalog.jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    'currentSetId', current_record.id,
    'currentSetNumber', current_record.set_number,
    'previousSetId', previous_record.id,
    'firstSet', false,
    'movePlaces', move_places,
    'entered', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'marketCompanyId', now_row.market_company_id,
          'companyName', now_row.company_name,
          'rank', now_row.rank)
        order by now_row.rank)
      from app.role_target_recommendations as now_row
      where now_row.set_id = current_record.id
        and not exists (
          select 1 from app.role_target_recommendations as before_row
          where before_row.set_id = previous_record.id
            and before_row.market_company_id = now_row.market_company_id)),
      '[]'::pg_catalog.jsonb),
    'left', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'marketCompanyId', before_row.market_company_id,
          'companyName', before_row.company_name,
          'previousRank', before_row.rank)
        order by before_row.rank)
      from app.role_target_recommendations as before_row
      where before_row.set_id = previous_record.id
        and not exists (
          select 1 from app.role_target_recommendations as now_row
          where now_row.set_id = current_record.id
            and now_row.market_company_id = before_row.market_company_id)),
      '[]'::pg_catalog.jsonb),
    'moved', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'marketCompanyId', now_row.market_company_id,
          'companyName', now_row.company_name,
          'from', before_row.rank,
          'to', now_row.rank)
        order by now_row.rank)
      from app.role_target_recommendations as now_row
      join app.role_target_recommendations as before_row
        on before_row.set_id = previous_record.id
        and before_row.market_company_id = now_row.market_company_id
      where now_row.set_id = current_record.id
        and pg_catalog.abs(before_row.rank - now_row.rank) > move_places),
      '[]'::pg_catalog.jsonb));
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Worker doors
-- ---------------------------------------------------------------------------

-- A job asks for a ranking of one Role: the study function after a study, the sweep for each reason it finds.
-- Checks the shape (a Role, one of the six job reasons, a key of 1 to 128 characters and a correlation id),
-- then that the Role is not archived in an active Company (any status), then
-- private.queue_role_target_ranking_request with no Member.
-- Outcomes: requested, already_pending, role_not_found, idempotency_conflict, invalid_request.
create function private.request_role_target_ranking(
  p_role_id uuid,
  p_reason text,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (outcome text, request_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  queued record;
begin
  if p_role_id is null or p_correlation_id is null or p_reason is null
    or p_reason not in (
      'first', 'brief_changed', 'study_completed', 'feeders_tracked', 'outcomes_changed',
      'openness_changed')
    or p_idempotency_key is null
    or pg_catalog.char_length(p_idempotency_key) not between 1 and 128
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;
  if not private.role_talent_study_role_in_scope(p_role_id, false) then
    return query select 'role_not_found'::text, null::uuid;
    return;
  end if;
  select queue_row.* into queued
  from private.queue_role_target_ranking_request(
    p_role_id, p_reason, null, 'auto:' || p_idempotency_key, p_correlation_id
  ) as queue_row;
  return query select queued.outcome, queued.request_id;
end
$function$;

-- The next window of Roles the sweep looks at, from the cursor kept in the database. The window is the next
-- p_limit Roles by key, taken before anything is joined or filtered, so a run costs what it reads and never
-- what the table holds. The active Roles in it that are not archived and have an active Company are returned
-- with what the sweep needs (see private.role_target_watch_json), with the key the window was read from
-- (after_role_id; null at the start of a lap), the key the cursor should move to (next_after_role_id: the last
-- key read, or null when the window was shorter than the limit and the lap ended) and whether the lap ended.
-- It does not move the cursor: the caller moves it with private.advance_role_target_ranking_walk once the
-- window is processed, so a window whose processing failed is read again. A walk another run holds is busy and
-- reads nothing. The caller asks for a ranking of each Role that is due.
-- Outcomes: listed (with the Roles, how many Roles the window read and whether the lap ended), busy,
-- invalid_request.
create function private.walk_role_target_ranking_roles(p_limit integer)
returns table (
  outcome text, roles_json jsonb, scanned_count integer, finished boolean,
  after_role_id uuid, next_after_role_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  cursor_after uuid;
  window_ids uuid[];
  window_size integer;
  last_scanned uuid;
  finished_value boolean;
  listed_json jsonb;
begin
  if p_limit is null or p_limit not between 1 and 200 then
    return query select 'invalid_request'::text, null::jsonb, null::integer, null::boolean,
      null::uuid, null::uuid;
    return;
  end if;
  select cursor_row.after_role_id into cursor_after
  from app.role_target_ranking_cursors as cursor_row
  where cursor_row.walk = 'role_sweep'
  for update skip locked;
  if not found then
    return query select 'busy'::text, null::jsonb, null::integer, null::boolean,
      null::uuid, null::uuid;
    return;
  end if;

  window_ids := array(
    select role_row.id
    from app.roles as role_row
    where role_row.id > coalesce(cursor_after, '00000000-0000-0000-0000-000000000000'::uuid)
    order by role_row.id
    limit p_limit);
  window_size := pg_catalog.cardinality(window_ids);
  last_scanned := window_ids[window_size];
  finished_value := window_size < p_limit;

  select coalesce(
    pg_catalog.jsonb_agg(private.role_target_watch_json(role_row.id, now_ts) order by role_row.id),
    '[]'::pg_catalog.jsonb)
  into listed_json
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = any (window_ids)
    and role_row.archived_at is null
    and role_row.status = 'active'::app.role_status
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null;

  return query select 'listed'::text, listed_json, window_size, finished_value, cursor_after,
    case when finished_value then null else last_scanned end;
end
$function$;

-- Moves the walk's cursor past a window the caller has processed, by compare and set on the key the window
-- was read from: the cursor moves only when it still holds p_expected_after_role_id (null for the start of a
-- lap), so a caller that read a window another run has since advanced past leaves the cursor where it is.
-- p_next_after_role_id is the key the walk returned (null exactly when the lap ended, which returns the
-- cursor to the start and counts the lap); a key that does not lie after the expected one is refused. The
-- scanned count is added to the total. A walk another run holds is busy.
-- Outcomes: advanced, stale (the cursor is not where the window was read from), busy, invalid_request.
create function private.advance_role_target_ranking_walk(
  p_expected_after_role_id uuid,
  p_next_after_role_id uuid,
  p_scanned_count integer,
  p_finished boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  cursor_after uuid;
begin
  if p_finished is null or p_scanned_count is null or p_scanned_count not between 0 and 200
    or (p_finished and p_next_after_role_id is not null)
    or (not p_finished and (
      p_next_after_role_id is null or p_scanned_count < 1
      or (p_expected_after_role_id is not null and p_next_after_role_id <= p_expected_after_role_id)))
  then
    return query select 'invalid_request'::text;
    return;
  end if;
  select cursor_row.after_role_id into cursor_after
  from app.role_target_ranking_cursors as cursor_row
  where cursor_row.walk = 'role_sweep'
  for update skip locked;
  if not found then
    return query select 'busy'::text;
    return;
  end if;
  if cursor_after is distinct from p_expected_after_role_id then
    return query select 'stale'::text;
    return;
  end if;
  update app.role_target_ranking_cursors as cursor_row set
    after_role_id = p_next_after_role_id,
    laps_completed = cursor_row.laps_completed + case when p_finished then 1 else 0 end,
    last_lap_completed_at = case when p_finished then now_ts else cursor_row.last_lap_completed_at end,
    scanned_total = cursor_row.scanned_total + p_scanned_count,
    updated_at = now_ts
  where cursor_row.walk = 'role_sweep';
  return query select 'advanced'::text;
end
$function$;

-- What a run needs to start: the Role's pending requests (every unsettled one, the oldest first, at most a
-- thousand), how many retriggers those requests carry (the count the run gives back to the publish door, so a
-- trigger that arrives after this read is not lost), the current set's number and fingerprint, and the
-- settings of the current policy (the eleven of the ranking and the three of the company as of rules) with
-- its version. A Role that is gone is role_not_found. Takes no lock and writes nothing.
-- Outcomes: loaded, role_not_found.
create function private.load_role_target_ranking_state(p_role_id uuid)
returns table (
  outcome text, pending_request_ids uuid[], retriggers_seen integer, current_json jsonb,
  settings_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  policy_record app.talent_intelligence_policy_versions%rowtype;
  pending_ids uuid[];
  retriggers integer;
begin
  if p_role_id is null
    or not exists (select 1 from app.roles as role_row where role_row.id = p_role_id)
  then
    return query select 'role_not_found'::text, null::uuid[], null::integer, null::jsonb, null::jsonb;
    return;
  end if;
  policy_record := private.current_talent_intelligence_policy();
  select
    coalesce(pg_catalog.array_agg(pending_row.id order by pending_row.requested_at, pending_row.id),
      '{}'::uuid[]),
    coalesce(pg_catalog.sum(pending_row.retrigger_count), 0)::integer
  into pending_ids, retriggers
  from (
    select request_row.id, request_row.requested_at, request_row.retrigger_count
    from app.role_target_ranking_requests as request_row
    where request_row.role_id = p_role_id and request_row.settled_at is null
    order by request_row.requested_at, request_row.id
    limit 1000
  ) as pending_row;
  return query select 'loaded'::text, pending_ids, retriggers,
    (select pg_catalog.jsonb_build_object(
        'setId', set_row.id,
        'setNumber', set_row.set_number,
        'inputsFingerprint', set_row.inputs_fingerprint)
     from app.role_target_recommendation_sets as set_row
     where set_row.role_id = p_role_id
     order by set_row.set_number desc
     limit 1),
    private.role_target_settings_json(policy_record);
end
$function$;

-- Who can be on a Role's set, before any rule is applied. The client's market company (found on the domain
-- of the Role's own Company, so no caller names a client); the brief's texts
-- resolved through private.talent_named_market_companies (domain, name, ambiguous, unmatched); the study's
-- visible feeders resolved by the market company stored at completion or else the Crustdata id's identifier,
-- or unresolved as untracked (an id nobody tracks) or name_only (no id); and the companies of the client's
-- industry (the client's own labels, else the named companies') that are tracked, have a current score and a
-- live signal that counts for the function (company-wide, or naming the team; company-wide only for other),
-- that neither the client nor an exclusion of the Role covers, by stored score then key, at most the policy's
-- industry limit with a flag when more matched. The exclusions apply before the cut, to at most the best
-- thousand companies, so covered companies never take places eligible ones would have had; the flag is set
-- too when those thousand are not enough to fill the limit and more companies were left unread. Every
-- company comes with its name, tracking status and whether the client or an exclusion of the Role covers it
-- (an industry company that is covered is not listed, so it is not among them). No domain is returned. Takes
-- no lock and writes nothing.
-- Outcomes: read, role_not_found, invalid_request.
create function private.read_role_target_candidates(
  p_role_id uuid,
  p_named_texts text[],
  p_feeders jsonb,
  p_function_key text
)
returns table (outcome text, candidates_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  uuid_pattern constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  today date := (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::pg_catalog.date;
  client_row record;
  feeder_item jsonb;
  feeder_ranks integer[] := '{}';
  industry_keys text[] := '{}';
  industry_source text := 'none';
  industry_limit integer;
  industry_ids uuid[] := '{}';
  industry_scan_maximum constant integer := 1000;
  scanned_row record;
  scanned_count integer := 0;
  truncated boolean := false;
  named_json jsonb;
  named_ids uuid[];
  feeders_json jsonb;
  feeder_ids uuid[];
  all_ids uuid[];
  companies_json jsonb;
begin
  if p_role_id is null or p_named_texts is null or p_feeders is null or p_function_key is null
    or not private.talent_role_function_is_known(p_function_key)
    or (pg_catalog.cardinality(p_named_texts) > 0
      and pg_catalog.array_ndims(p_named_texts) is distinct from 1)
    or pg_catalog.cardinality(p_named_texts) > 50
    or exists (
      select 1 from pg_catalog.unnest(p_named_texts) as text_row (value)
      where text_row.value is null
        or pg_catalog.char_length(pg_catalog.btrim(text_row.value)) not between 1 and 300)
    or not (case
      when pg_catalog.jsonb_typeof(p_feeders) = 'array'
        then pg_catalog.jsonb_array_length(p_feeders) <= 100
      else false
    end)
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  for feeder_item in
    select element_row.value from pg_catalog.jsonb_array_elements(p_feeders) as element_row (value)
  loop
    if not private.role_talent_study_keys_are(
        feeder_item, array['rank', 'marketCompanyId', 'providerCompanyId'])
      or not private.role_talent_study_int_in(feeder_item -> 'rank', 1, 500, false)
      or (feeder_item ->> 'rank')::pg_catalog.int4 = any (feeder_ranks)
      or not (
        pg_catalog.jsonb_typeof(feeder_item -> 'marketCompanyId') = 'null'
        or (pg_catalog.jsonb_typeof(feeder_item -> 'marketCompanyId') = 'string'
          and (feeder_item ->> 'marketCompanyId') ~ uuid_pattern))
      or not (
        pg_catalog.jsonb_typeof(feeder_item -> 'providerCompanyId') = 'null'
        or (pg_catalog.jsonb_typeof(feeder_item -> 'providerCompanyId') = 'string'
          and (feeder_item ->> 'providerCompanyId') ~ '^[1-9][0-9]{0,18}$'))
    then
      return query select 'invalid_request'::text, null::jsonb;
      return;
    end if;
    feeder_ranks := feeder_ranks || (feeder_item ->> 'rank')::pg_catalog.int4;
  end loop;
  if not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  select * into client_row from private.role_target_client(p_role_id);

  select
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'ordinal', named_row.ordinal,
        'marketCompanyId', named_row.market_company_id,
        'resolution', named_row.resolution)
      order by named_row.ordinal), '[]'::pg_catalog.jsonb),
    coalesce(
      pg_catalog.array_agg(named_row.market_company_id)
        filter (where named_row.market_company_id is not null),
      '{}'::uuid[])
  into named_json, named_ids
  from private.talent_named_market_companies(p_named_texts) as named_row;

  select
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'rank', feeder_row.rank,
        'marketCompanyId', feeder_row.market_company_id,
        'unresolved', case
          when feeder_row.market_company_id is not null then null
          when feeder_row.provider_id is null then 'name_only'
          else 'untracked' end)
      order by feeder_row.rank), '[]'::pg_catalog.jsonb),
    coalesce(
      pg_catalog.array_agg(feeder_row.market_company_id)
        filter (where feeder_row.market_company_id is not null),
      '{}'::uuid[])
  into feeders_json, feeder_ids
  from (
    select (item_row.value ->> 'rank')::pg_catalog.int4 as rank,
      item_row.value ->> 'providerCompanyId' as provider_id,
      coalesce(
        (select market_row.id from app.market_companies as market_row
         where market_row.id = (item_row.value ->> 'marketCompanyId')::pg_catalog.uuid),
        (select identifier_row.market_company_id
         from app.market_company_identifiers as identifier_row
         where identifier_row.kind = 'crust_id'
           and identifier_row.value = item_row.value ->> 'providerCompanyId')) as market_company_id
    from pg_catalog.jsonb_array_elements(p_feeders) as item_row (value)
  ) as feeder_row;

  if client_row.client_market_company_id is not null then
    industry_keys := array(
      select bounded_row.key
      from (
        select distinct key_row.key
        from app.market_companies as company_row
        cross join lateral (
          select nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '') as key
          from pg_catalog.unnest(company_row.industries) as label_row (label)
        ) as key_row
        where company_row.id = client_row.client_market_company_id
          and key_row.key is not null and pg_catalog.char_length(key_row.key) <= 200
        order by key_row.key
        limit 100
      ) as bounded_row
      order by bounded_row.key);
    if pg_catalog.cardinality(industry_keys) > 0 then
      industry_source := 'client';
    end if;
  end if;
  if industry_source = 'none' then
    industry_keys := array(
      select bounded_row.key
      from (
        select distinct key_row.key
        from app.market_companies as company_row
        cross join lateral (
          select nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '') as key
          from pg_catalog.unnest(company_row.industries) as label_row (label)
        ) as key_row
        where company_row.id = any (named_ids)
          and key_row.key is not null and pg_catalog.char_length(key_row.key) <= 200
        order by key_row.key
        limit 100
      ) as bounded_row
      order by bounded_row.key);
    if pg_catalog.cardinality(industry_keys) > 0 then
      industry_source := 'named';
    end if;
  end if;

  industry_limit := (private.current_talent_intelligence_policy()).role_target_industry_candidate_limit;
  if industry_source <> 'none' and industry_limit > 0 then
    -- The window is the best-scored companies, at most the scan maximum plus one, taken before the exclusion
    -- rule is evaluated for any of them (it is not inlined, so the query must not call it for every row). The
    -- loop reads them in order and stops at the limit plus one companies the client and the Role's exclusions
    -- do not cover, so a covered company never takes a place an eligible one would have had. A window that
    -- is read to its end without that many left says the list was cut.
    for scanned_row in
      select company_row.id as id
      from app.market_companies as company_row
      where company_row.tracking_status = 'tracked'
        and company_row.id is distinct from client_row.client_market_company_id
        and private.market_signal_score_state(company_row.openness_scored_on, today) = 'current'
        and exists (
          select 1 from pg_catalog.unnest(company_row.industries) as label_row (label)
          where nullif(pg_catalog.lower(pg_catalog.btrim(label_row.label)), '')
            = any (industry_keys))
        and exists (
          select 1 from app.market_signals as signal_row
          where signal_row.market_company_id = company_row.id
            and signal_row.is_live
            and (signal_row.function_key is null
              or (p_function_key <> 'other' and signal_row.function_key = p_function_key)))
      order by company_row.openness_score desc, company_row.id
      limit industry_scan_maximum + 1
    loop
      scanned_count := scanned_count + 1;
      if scanned_count > industry_scan_maximum then
        truncated := true;
        exit;
      end if;
      if private.role_target_market_company_exclusion(
        p_role_id, scanned_row.id, client_row.client_market_company_id,
        client_row.client_domain_key, client_row.client_name_key) is null
      then
        industry_ids := industry_ids || scanned_row.id;
        exit when pg_catalog.cardinality(industry_ids) > industry_limit;
      end if;
    end loop;
    truncated := truncated or pg_catalog.cardinality(industry_ids) > industry_limit;
    industry_ids := industry_ids[1:industry_limit];
  end if;

  all_ids := named_ids || feeder_ids || industry_ids;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'marketCompanyId', market_row.id,
      'name', pg_catalog.btrim(market_row.name),
      'trackingStatus', market_row.tracking_status,
      'exclusion', private.role_target_market_company_exclusion(
        p_role_id, market_row.id, client_row.client_market_company_id,
        client_row.client_domain_key, client_row.client_name_key))
    order by market_row.id), '[]'::pg_catalog.jsonb)
  into companies_json
  from app.market_companies as market_row
  where market_row.id = any (all_ids);

  return query select 'read'::text, pg_catalog.jsonb_build_object(
    'client', case when client_row.client_market_company_id is null then null
      else pg_catalog.jsonb_build_object('marketCompanyId', client_row.client_market_company_id) end,
    'industrySource', industry_source,
    'industryKeys', pg_catalog.to_jsonb(industry_keys),
    'industryTruncated', truncated,
    'named', named_json,
    'feeders', feeders_json,
    'industry', pg_catalog.to_jsonb(industry_ids),
    'companies', companies_json);
end
$function$;

-- Stores a ranked set, or settles requests without one. The Role's advisory key first. A request id is
-- settled only when it belongs to the Role and is still unsettled, so a settled request is never settled
-- again and another Role's id is ignored. For `ranked`: a set whose inputs fingerprint equals the current
-- set's stores nothing and settles the given requests as unchanged against the current set; otherwise the set
-- is checked by private.role_target_set_problem against the policy version it was ranked under, and one that
-- is not exactly what the rules produce is refused with nothing written. A valid set is stored under the next
-- number (the Role's highest plus one, under the lock, so numbers never restart) with its entries, and the
-- given requests settle as stored with its id. For `brief_not_ready` and `role_unavailable` no set is given
-- and the requests settle without one. Returns how many requests were settled. The caller gives back the
-- retriggers count its state read returned (p_retriggers_seen): when the requests this call settles carry more
-- (a trigger found one pending after the run read its state), a follow-up request is written in the same
-- transaction, for every outcome but role_unavailable, and follow_up_requested says so.
-- Outcomes: stored, unchanged, settled, role_not_found, invalid_request.
create function private.publish_role_target_recommendations(
  p_role_id uuid,
  p_request_ids uuid[],
  p_outcome text,
  p_policy_version_id uuid,
  p_set jsonb,
  p_correlation_id uuid,
  p_retriggers_seen integer
)
returns table (
  outcome text, set_id uuid, set_number integer, settled_count integer, follow_up_requested boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  now_ts timestamptz := pg_catalog.transaction_timestamp();
  policy_record app.talent_intelligence_policy_versions%rowtype;
  current_record app.role_target_recommendation_sets%rowtype;
  new_id uuid := pg_catalog.gen_random_uuid();
  new_number integer;
  settled integer;
  follow_up boolean;
begin
  if p_role_id is null or p_correlation_id is null or p_outcome is null
    or p_retriggers_seen is null or p_retriggers_seen < 0
    or p_outcome not in ('ranked', 'brief_not_ready', 'role_unavailable')
    or p_request_ids is null
    or (pg_catalog.cardinality(p_request_ids) > 0
      and pg_catalog.array_ndims(p_request_ids) is distinct from 1)
    or pg_catalog.cardinality(p_request_ids) > 1000
    or exists (select 1 from pg_catalog.unnest(p_request_ids) as id_row (value) where id_row.value is null)
    or (select pg_catalog.count(distinct id_row.value)
        from pg_catalog.unnest(p_request_ids) as id_row (value))
      <> pg_catalog.cardinality(p_request_ids)
    or (p_outcome = 'ranked') <> (p_set is not null and pg_catalog.jsonb_typeof(p_set) = 'object')
    or (p_outcome = 'ranked') <> (p_policy_version_id is not null)
  then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::integer,
      null::boolean;
    return;
  end if;
  if not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::uuid, null::integer, null::integer,
      null::boolean;
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('role-target-ranking:' || p_role_id::text, 0));

  if p_outcome <> 'ranked' then
    update app.role_target_ranking_requests as request_row set
      settled_at = now_ts, settled_outcome = p_outcome
    where request_row.id = any (p_request_ids)
      and request_row.role_id = p_role_id and request_row.settled_at is null;
    get diagnostics settled = row_count;
    follow_up := false;
    if p_outcome = 'brief_not_ready' then
      follow_up := private.role_target_follow_up_request(
        p_role_id, p_request_ids, p_retriggers_seen, p_correlation_id);
    end if;
    return query select 'settled'::text, null::uuid, null::integer, settled, follow_up;
    return;
  end if;

  select set_row.* into current_record
  from app.role_target_recommendation_sets as set_row
  where set_row.role_id = p_role_id
  order by set_row.set_number desc
  limit 1;
  if current_record.id is not null
    and current_record.inputs_fingerprint = p_set ->> 'inputsFingerprint'
  then
    update app.role_target_ranking_requests as request_row set
      settled_at = now_ts, settled_outcome = 'unchanged', settled_set_id = current_record.id
    where request_row.id = any (p_request_ids)
      and request_row.role_id = p_role_id and request_row.settled_at is null;
    get diagnostics settled = row_count;
    follow_up := private.role_target_follow_up_request(
      p_role_id, p_request_ids, p_retriggers_seen, p_correlation_id);
    return query select 'unchanged'::text, current_record.id, current_record.set_number, settled,
      follow_up;
    return;
  end if;

  select policy_row.* into policy_record
  from app.talent_intelligence_policy_versions as policy_row
  where policy_row.id = p_policy_version_id;
  if policy_record.id is null
    or private.role_target_set_problem(p_role_id, p_set, policy_record) is not null
  then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::integer,
      null::boolean;
    return;
  end if;

  new_number := coalesce((
    select pg_catalog.max(set_row.set_number)
    from app.role_target_recommendation_sets as set_row
    where set_row.role_id = p_role_id), 0) + 1;
  insert into app.role_target_recommendation_sets (
    id, role_id, set_number, inputs_fingerprint, brief_fingerprint, function_key, study_id, study_used,
    thin_inputs, thin_reason, policy_version_id, outcome_scope, outcome_kind_basis, stage_checked,
    unavailable_parts, exclusions_json, untracked_feeder_provider_ids, hints_json, entry_count,
    correlation_id
  ) values (
    new_id, p_role_id, new_number, p_set ->> 'inputsFingerprint', p_set ->> 'briefFingerprint',
    p_set ->> 'functionKey', (p_set ->> 'studyId')::pg_catalog.uuid,
    (p_set ->> 'studyUsed')::pg_catalog.bool, (p_set ->> 'thinInputs')::pg_catalog.bool,
    p_set ->> 'thinReason', p_policy_version_id, p_set ->> 'outcomeScope',
    p_set ->> 'outcomeKindBasis', (p_set ->> 'stageChecked')::pg_catalog.bool,
    private.role_target_json_texts(p_set -> 'unavailableParts'), p_set -> 'exclusions',
    private.role_target_json_texts(p_set -> 'untrackedFeederProviderIds'), p_set -> 'hints',
    pg_catalog.jsonb_array_length(p_set -> 'entries'), p_correlation_id);
  insert into app.role_target_recommendations (
    set_id, rank, market_company_id, company_name, score, sources, parts_json, reasons_json,
    unavailable_parts, openness_state, openness_score, stage_verdict
  )
  select new_id, (entry_row.value ->> 'rank')::pg_catalog.int2,
    (entry_row.value ->> 'marketCompanyId')::pg_catalog.uuid, entry_row.value ->> 'companyName',
    (entry_row.value ->> 'score')::pg_catalog.int4,
    private.role_target_json_texts(entry_row.value -> 'sources'), entry_row.value -> 'parts',
    entry_row.value -> 'reasons', private.role_target_json_texts(entry_row.value -> 'unavailableParts'),
    entry_row.value ->> 'opennessState', (entry_row.value ->> 'opennessScore')::pg_catalog.int4,
    entry_row.value ->> 'stageVerdict'
  from pg_catalog.jsonb_array_elements(p_set -> 'entries') as entry_row (value);
  update app.role_target_ranking_requests as request_row set
    settled_at = now_ts, settled_outcome = 'stored', settled_set_id = new_id
  where request_row.id = any (p_request_ids)
    and request_row.role_id = p_role_id and request_row.settled_at is null;
  get diagnostics settled = row_count;
  follow_up := private.role_target_follow_up_request(
    p_role_id, p_request_ids, p_retriggers_seen, p_correlation_id);
  return query select 'stored'::text, new_id, new_number, settled, follow_up;
end
$function$;

-- The current set of a Role and the state of its requests, for the worker. A Role that is gone is
-- role_not_found; a Role with no set answers loaded with a null set. Takes no lock and writes nothing.
-- Outcomes: loaded, role_not_found.
create function private.load_role_target_recommendations(p_role_id uuid)
returns table (outcome text, set_json jsonb, state_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
begin
  if p_role_id is null
    or not exists (select 1 from app.roles as role_row where role_row.id = p_role_id)
  then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;
  return query select 'loaded'::text, read_row.set_json, read_row.state_json
  from private.role_target_recommendations_read(p_role_id) as read_row;
end
$function$;

-- How the current set of a Role differs from the previous one, for the worker: what entered, what left and
-- what moved more places than the policy's setting now says; the first set answers firstSet with nothing
-- else; a Role with no set answers loaded with null. Takes no lock and writes nothing.
-- Outcomes: loaded, role_not_found.
create function private.load_role_target_recommendation_changes(p_role_id uuid)
returns table (outcome text, changes_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_role_id is null
    or not exists (select 1 from app.roles as role_row where role_row.id = p_role_id)
  then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  return query select 'loaded'::text, private.role_target_changes_read(p_role_id);
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Web doors
-- ---------------------------------------------------------------------------

-- An active Member asks for a ranking of a Role that is not archived in an active Company (any status).
-- Checks the Member pair first, then the shape (a Role, a key of 1 to 128 characters, a correlation id), then
-- the Role, then private.queue_role_target_ranking_request as a Member.
-- Outcomes: requested, already_pending, role_not_found, idempotency_conflict, invalid_request,
-- actor_forbidden.
create function private.request_role_target_ranking_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (outcome text, request_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  queued record;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid;
    return;
  end if;
  if p_role_id is null or p_correlation_id is null or p_idempotency_key is null
    or pg_catalog.char_length(p_idempotency_key) not between 1 and 128
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;
  if not private.role_talent_study_role_in_scope(p_role_id, false) then
    return query select 'role_not_found'::text, null::uuid;
    return;
  end if;
  select queue_row.* into queued
  from private.queue_role_target_ranking_request(
    p_role_id, 'member', p_actor_member_id,
    'member:' || p_actor_member_id::text || ':' || p_idempotency_key, p_correlation_id
  ) as queue_row;
  return query select queued.outcome, queued.request_id;
end
$function$;

-- What an active Member sees of a Role's ranking: the current set with its entries, reasons and hints, and the
-- state of its requests. Checks the Member pair, then the Role as the request door does. Any active Member
-- may read, as for the brief and the study: a set holds market companies and counts about the Role itself and
-- nothing of another client. Takes no lock and writes nothing.
-- Outcomes: loaded, role_not_found, actor_forbidden.
create function private.load_role_target_recommendations_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, set_json jsonb, state_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb;
    return;
  end if;
  if p_role_id is null or not private.role_talent_study_role_in_scope(p_role_id, false) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;
  return query select 'loaded'::text, read_row.set_json, read_row.state_json
  from private.role_target_recommendations_read(p_role_id) as read_row;
end
$function$;

-- How the current set of a Role differs from the previous one, for an active Member: the Member pair first,
-- then the Role as the request door does, then as the worker door answers.
-- Outcomes: loaded, role_not_found, actor_forbidden.
create function private.load_role_target_recommendation_changes_for_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, changes_json jsonb)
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
  if p_role_id is null or not private.role_talent_study_role_in_scope(p_role_id, false) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  return query select 'loaded'::text, private.role_target_changes_read(p_role_id);
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.role_target_text_set_is_valid(text[], text[], integer) is
  'PRO-762. Whether a list holds only values from a closed list, each once, and at least a minimum of them; an empty list only for a minimum of zero. Never raises. Helper, granted to no runtime.';
comment on function private.role_target_counts_are_valid(jsonb) is
  'PRO-762. Whether a JSON value is an object with exactly the ten count keys of a set''s exclusions, each a whole number from zero. Never raises. Helper, granted to no runtime.';
comment on function private.role_target_provider_ids_are_valid(text[]) is
  'PRO-762. Whether a list is up to 500 Crustdata company ids written as the provider filter takes them, each once. Never raises. Helper, granted to no runtime.';
comment on function private.role_target_parts_json_is_valid(jsonb) is
  'PRO-762. Whether a JSON value is an object whose keys are all among the five parts. Never raises. Helper, granted to no runtime.';
comment on function private.role_target_json_texts(jsonb) is
  'PRO-762. A JSON array of strings as a text array in the order written, or null for anything else. Helper, granted to no runtime.';
comment on function private.talent_named_market_companies(text[]) is
  'PRO-762. Each text of a brief resolved to a market company, one row per text in the order given: by a domain the tracker knows, else by the one market company of that name once trimmed and lower-cased, ambiguous when several share it, unmatched when none does. The one copy of the rule, used by the role study''s companies read and by the target ranking. Helper, granted to no runtime.';
comment on function private.role_target_client(uuid) is
  'PRO-762. The market company on the domain of the Role''s own Company, and the domain and name keys the exclusion rule matches the client by. Helper, granted to no runtime.';
comment on function private.role_target_market_company_exclusion(uuid, uuid, uuid, text, text) is
  'PRO-762. client when a market company is the client''s or the client''s own domain or name covers it, role_exclusion when an active exclusion of the Role covers it, else null, by the sourcing engine''s own match rule. Helper, granted to no runtime.';
comment on function private.role_target_settings_json(app.talent_intelligence_policy_versions) is
  'PRO-762. The eleven target ranking settings and the three company as of settings its stage and early join rules read, by column name, and the id and number of the policy version. Helper, granted to no runtime.';
comment on function private.queue_role_target_ranking_request(uuid, text, uuid, text, uuid) is
  'PRO-762. The one place a ranking is requested, under the Role''s advisory key: the replay of the key, the request already pending within sixty minutes (the trigger is counted on it as a retrigger), then the row and the outbox event in one transaction. Helper, granted to no runtime.';
comment on function private.role_target_follow_up_request(uuid, uuid[], integer, uuid) is
  'PRO-762. Asks for a ranking again when the requests a run has just settled carry more retriggers than the run was told of with its state, with the reason and Member of a retrigger, through the queue helper and keyed by the request it follows. True when a follow-up request was written. The caller holds the Role''s advisory key. Helper, granted to no runtime.';
comment on function private.role_target_watch_json(uuid, timestamp with time zone) is
  'PRO-762. What the sweep needs to know about one Role: a pending request, the current set with its listed companies and their openness, the latest usable study, when the last settled request was made, when the newest outcome event was projected and whether an untracked feeder is now tracked. Helper, granted to no runtime.';
comment on function private.role_target_set_problem(uuid, jsonb, app.talent_intelligence_policy_versions) is
  'PRO-762. Why a set is not exactly what the rules produce, as a short code, or null: keys and kinds, the thin and study relations, every entry''s parts, points, score, unavailable parts, reasons, openness fields, stage verdict, ranks, order and limit, that every company exists and none is the client or covered by an exclusion. Never raises on a malformed set. Helper, granted to no runtime.';
comment on function private.role_target_set_json(app.role_target_recommendation_sets) is
  'PRO-762. A set as a reader sees it, with its entries by rank and its hints; never the inputs fingerprint, correlation id or untracked ids. Helper, granted to no runtime.';
comment on function private.role_target_recommendations_read(uuid) is
  'PRO-762. The current set of a Role and the state of its requests. Helper, granted to no runtime.';
comment on function private.role_target_changes_read(uuid) is
  'PRO-762. How the current set of a Role differs from the previous one: entered, left and moved by more places than the policy says; null with no set. Helper, granted to no runtime.';
comment on function private.request_role_target_ranking(uuid, text, text, uuid) is
  'PRO-762. Worker only. A job asks for a ranking of one Role that is not archived in an active Company; writes the request and its outbox event, or answers with the request already pending. Outcomes: requested, already_pending, role_not_found, idempotency_conflict, invalid_request.';
comment on function private.walk_role_target_ranking_roles(integer) is
  'PRO-762. Worker only. Reads the next window of Roles by key from the stored cursor and returns the active Roles in it with what the sweep needs, the key it read from and the key the cursor should move to; does not move the cursor, so a window whose processing failed is read again. Outcomes: listed, busy, invalid_request.';
comment on function private.advance_role_target_ranking_walk(uuid, uuid, integer, boolean) is
  'PRO-762. Worker only. Moves the walk''s cursor past a window the caller has processed, only when the cursor still holds the key the window was read from, and counts a lap when the window ended it. Outcomes: advanced, stale, busy, invalid_request.';
comment on function private.load_role_target_ranking_state(uuid) is
  'PRO-762. Worker only. A Role''s pending requests, how many retriggers they carry, its current set''s number and fingerprint and the settings of the current policy. Takes no lock and writes nothing. Outcomes: loaded, role_not_found.';
comment on function private.read_role_target_candidates(uuid, text[], jsonb, text) is
  'PRO-762. Worker only. The client''s market company, the brief''s texts resolved, the study''s feeders resolved, and the open companies of the client''s industry for a function, each company with its name, tracking status and whether the client or an exclusion covers it; no domain is returned. Takes no lock and writes nothing. Outcomes: read, role_not_found, invalid_request.';
comment on function private.publish_role_target_recommendations(uuid, uuid[], text, uuid, jsonb, uuid, integer) is
  'PRO-762. Worker only. Stores a ranked set under the next number, or answers unchanged for a fingerprint equal to the current set''s, or settles requests without a set; settles only the given requests of the Role that are unsettled; when those carry more retriggers than the run was told of with its state, writes a follow-up request in the same transaction; refuses a set that is not exactly what the rules produce with nothing written. Outcomes: stored, unchanged, settled, role_not_found, invalid_request.';
comment on function private.load_role_target_recommendations(uuid) is
  'PRO-762. Worker only. The current set of a Role with its entries, reasons and hints, and the state of its requests. Takes no lock and writes nothing. Outcomes: loaded, role_not_found.';
comment on function private.load_role_target_recommendation_changes(uuid) is
  'PRO-762. Worker only. How the current set of a Role differs from the previous one: entered, left and moved. Takes no lock and writes nothing. Outcomes: loaded, role_not_found.';
comment on function private.request_role_target_ranking_for_member(uuid, uuid, uuid, text, uuid) is
  'PRO-762. Web only. An active Member asks for a ranking of a Role that is not archived in an active Company. Writes the request and its outbox event, or answers with the request already pending. Outcomes: requested, already_pending, role_not_found, idempotency_conflict, invalid_request, actor_forbidden.';
comment on function private.load_role_target_recommendations_for_member(uuid, uuid, uuid) is
  'PRO-762. Web only. What load_role_target_recommendations answers, for an active Member. Outcomes: loaded, role_not_found, actor_forbidden.';
comment on function private.load_role_target_recommendation_changes_for_member(uuid, uuid, uuid) is
  'PRO-762. Web only. What load_role_target_recommendation_changes answers, for an active Member. Outcomes: loaded, role_not_found, actor_forbidden.';

revoke all privileges on function
  private.role_target_text_set_is_valid(text[], text[], integer),
  private.role_target_counts_are_valid(jsonb),
  private.role_target_provider_ids_are_valid(text[]),
  private.role_target_parts_json_is_valid(jsonb),
  private.role_target_json_texts(jsonb),
  private.talent_named_market_companies(text[]),
  private.role_target_client(uuid),
  private.role_target_market_company_exclusion(uuid, uuid, uuid, text, text),
  private.role_target_settings_json(app.talent_intelligence_policy_versions),
  private.queue_role_target_ranking_request(uuid, text, uuid, text, uuid),
  private.role_target_follow_up_request(uuid, uuid[], integer, uuid),
  private.role_target_watch_json(uuid, timestamp with time zone),
  private.role_target_set_problem(uuid, jsonb, app.talent_intelligence_policy_versions),
  private.role_target_set_json(app.role_target_recommendation_sets),
  private.role_target_recommendations_read(uuid),
  private.role_target_changes_read(uuid),
  private.request_role_target_ranking(uuid, text, text, uuid),
  private.walk_role_target_ranking_roles(integer),
  private.advance_role_target_ranking_walk(uuid, uuid, integer, boolean),
  private.load_role_target_ranking_state(uuid),
  private.read_role_target_candidates(uuid, text[], jsonb, text),
  private.publish_role_target_recommendations(uuid, uuid[], text, uuid, jsonb, uuid, integer),
  private.load_role_target_recommendations(uuid),
  private.load_role_target_recommendation_changes(uuid),
  private.request_role_target_ranking_for_member(uuid, uuid, uuid, text, uuid),
  private.load_role_target_recommendations_for_member(uuid, uuid, uuid),
  private.load_role_target_recommendation_changes_for_member(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader;

grant execute on function
  private.request_role_target_ranking_for_member(uuid, uuid, uuid, text, uuid),
  private.load_role_target_recommendations_for_member(uuid, uuid, uuid),
  private.load_role_target_recommendation_changes_for_member(uuid, uuid, uuid)
to provena_web;

grant execute on function
  private.request_role_target_ranking(uuid, text, text, uuid),
  private.walk_role_target_ranking_roles(integer),
  private.advance_role_target_ranking_walk(uuid, uuid, integer, boolean),
  private.load_role_target_ranking_state(uuid),
  private.read_role_target_candidates(uuid, text[], jsonb, text),
  private.publish_role_target_recommendations(uuid, uuid[], text, uuid, jsonb, uuid, integer),
  private.load_role_target_recommendations(uuid),
  private.load_role_target_recommendation_changes(uuid)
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
  foreach table_name in array array[
    'role_target_recommendation_sets', 'role_target_recommendations',
    'role_target_ranking_requests', 'role_target_ranking_cursors'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)) <> 1
    then
      raise exception 'A target ranking table lacks row-level security: %', table_name;
    end if;
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_dataset_reader',
      'anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_table_privilege(
        role_name, 'app.' || table_name, 'SELECT,INSERT,UPDATE,DELETE')
      then
        raise exception 'A target ranking table is open to a runtime: % for %', table_name, role_name;
      end if;
    end loop;
  end loop;

  if (select pg_catalog.count(*) from app.role_target_ranking_cursors) <> 1
    or (select pg_catalog.count(*) from private.talent_intelligence_policy_limits()) <> 67
    or not exists (
      select 1 from app.talent_intelligence_policy_versions as policy_row
      where policy_row.version_number = 1
        and policy_row.role_target_list_limit = 50
        and policy_row.role_target_named_weight = 3000
        and policy_row.role_target_study_share_weight = 3000
        and policy_row.role_target_openness_weight = 2000
        and policy_row.role_target_outcomes_weight = 1500
        and policy_row.role_target_early_joiner_weight = 500
        and policy_row.role_target_openness_full_points = 60
        and policy_row.role_target_openness_change_points = 10
        and policy_row.role_target_industry_candidate_limit = 100
        and policy_row.role_target_move_places = 5
        and policy_row.role_target_hint_feeder_count = 10)
    or pg_catalog.to_regclass('app.role_target_ranking_requests_pending_idx') is null
    or pg_catalog.to_regclass('app.role_target_ranking_requests_settled_idx') is null
    or pg_catalog.to_regclass('app.outcome_events_role_projected_idx') is null
  then
    raise exception 'The target ranking objects are incomplete.';
  end if;

  if (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid in (
          'app.role_target_recommendation_sets'::pg_catalog.regclass,
          'app.role_target_recommendations'::pg_catalog.regclass)
        and not trigger_row.tgisinternal
        and trigger_row.tgname in (
          'role_target_recommendation_sets_immutable', 'role_target_recommendations_immutable')) <> 2
  then
    raise exception 'A target set is not immutable.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.role_target_recommendations'::pg_catalog.regclass
      and constraint_row.contype = 'f'
      and constraint_row.confrelid = 'app.market_companies'::pg_catalog.regclass)
  then
    raise exception 'A target entry holds a foreign key to a market company.';
  end if;

  for function_signature in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as function_name,
      proc_row.provolatile as volatility
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like '%role\_target%'
        or proc_row.proname = 'talent_named_market_companies')
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup',
      'provena_dataset_reader', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, function_signature.signature, 'EXECUTE') <> (
        (role_name = 'provena_web' and function_signature.function_name in (
          'request_role_target_ranking_for_member',
          'load_role_target_recommendations_for_member',
          'load_role_target_recommendation_changes_for_member'))
        or (role_name = 'provena_worker' and function_signature.function_name in (
          'request_role_target_ranking', 'walk_role_target_ranking_roles',
          'advance_role_target_ranking_walk',
          'load_role_target_ranking_state', 'read_role_target_candidates',
          'publish_role_target_recommendations', 'load_role_target_recommendations',
          'load_role_target_recommendation_changes')))
      then
        raise exception 'A target ranking function grant is wrong: % for %',
          function_signature.signature, role_name;
      end if;
    end loop;
    if not exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = function_signature.signature::pg_catalog.oid
        and proc_row.prosecdef
        and proc_row.proconfig = array['search_path=""']
    ) then
      raise exception 'A target ranking function is not a security definer: %',
        function_signature.signature;
    end if;
    if (function_signature.function_name like 'load\_%'
        or function_signature.function_name like 'read\_%')
      and function_signature.volatility <> 's'
    then
      raise exception 'A target ranking read door is not stable: %', function_signature.signature;
    end if;
    if function_signature.function_name in (
        'request_role_target_ranking', 'request_role_target_ranking_for_member',
        'walk_role_target_ranking_roles', 'advance_role_target_ranking_walk',
        'publish_role_target_recommendations', 'queue_role_target_ranking_request',
        'role_target_follow_up_request')
      and function_signature.volatility <> 'v'
    then
      raise exception 'A target ranking write door is not volatile: %', function_signature.signature;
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
      raise exception 'A target ranking function takes an enum: %', function_signature.signature;
    end if;
    if pg_catalog.char_length(function_signature.function_name) >= 63 then
      raise exception 'A target ranking function name is too long.';
    end if;
  end loop;

  if pg_catalog.pg_get_functiondef(
      'private.read_role_talent_study_companies(uuid,text,text[])'::pg_catalog.regprocedure)
      not like '%talent_named_market_companies%'
    or pg_catalog.has_function_privilege(
      'provena_worker', 'private.read_role_talent_study_companies(uuid,text,text[])', 'EXECUTE') is not true
    or pg_catalog.has_function_privilege(
      'provena_web', 'private.read_role_talent_study_companies(uuid,text,text[])', 'EXECUTE')
  then
    raise exception 'The role study companies read does not use the shared named-company rule.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid in (
        'app.role_target_recommendation_sets'::pg_catalog.regclass,
        'app.role_target_recommendations'::pg_catalog.regclass,
        'app.role_target_ranking_requests'::pg_catalog.regclass,
        'app.role_target_ranking_cursors'::pg_catalog.regclass)
      and not attribute_row.attisdropped and attribute_row.attnum > 0
      and (attribute_row.attname like '%person%' or attribute_row.attname like '%profile%'
        or attribute_row.attname like '%email%' or attribute_row.attname like '%linkedin%')
  ) then
    raise exception 'A target ranking table names a person field.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
        'app.talent_intelligence_policy_versions'::pg_catalog.regclass,
        'app.role_target_recommendation_sets'::pg_catalog.regclass,
        'app.role_target_recommendations'::pg_catalog.regclass,
        'app.role_target_ranking_requests'::pg_catalog.regclass,
        'app.role_target_ranking_cursors'::pg_catalog.regclass)
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_class as class_row
    where class_row.relname in (
        'role_target_recommendation_sets', 'role_target_recommendations',
        'role_target_ranking_requests', 'role_target_ranking_cursors',
        'role_target_ranking_requests_pending_idx', 'role_target_ranking_requests_settled_idx',
        'outcome_events_role_projected_idx')
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) then
    raise exception 'A target ranking identifier is too long.';
  end if;
end
$check$;

-- Additive: eleven defaulted policy columns, four tables, an index on the outcome record and twenty-seven
-- functions, and the role study's companies read now resolves the brief's texts through the shared helper
-- with the same answer. The worker build of this release is the only caller of the worker doors, and it also
-- calls the openness door for the first time, which an older worker never does, so the worker's minimum moves
-- and the ledger floor and the web minimum stay where the previous head left them. The three Member doors have
-- no caller yet. The settings document of the policy gains eleven keys, so a deployed web build whose
-- exact-key reader does not know them refuses it until the web build of this release is deployed, the window
-- the earlier policy migrations accepted.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130143747', '20261130133859', null);

reset search_path;
reset role;

commit;
