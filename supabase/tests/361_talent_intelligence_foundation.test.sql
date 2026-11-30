-- PRO-750. The talent intelligence module's base: a versioned policy a Member can change, and a daily
-- spend ledger of its own with a cap of its own. Every story the database can see is below; the two
-- sessions that race for the last dollar and for one key are in the talent intelligence spend
-- concurrency lane.
--
-- A statement of this suite is one transaction, so every row it writes has one creation time and every
-- reservation, day and policy version it writes is undone with it. The release stories therefore move
-- a reservation's own times into the past as the table owner instead of waiting.
begin;
select plan(174);

create temporary table ti_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into ti_objects (signature, runtime_role, volatility) values
  ('private.talent_intelligence_spend_purpose_is_known(text)', null, 'i'),
  ('private.talent_intelligence_policy_limits()', null, 'i'),
  ('private.talent_intelligence_policy_settings(app.talent_intelligence_policy_versions)', null, 'i'),
  ('private.talent_intelligence_policy_setting_problems(jsonb, boolean)', null, 'i'),
  ('private.talent_intelligence_policy_settings_are_valid(jsonb)', null, 'i'),
  ('private.materialize_talent_intelligence_policy_change()', null, 'v'),
  ('private.guard_talent_intelligence_policy_version_origin()', null, 'v'),
  ('private.current_talent_intelligence_policy()', null, 's'),
  ('private.ensure_talent_intelligence_spend_day(date)', null, 'v'),
  ('private.release_stale_talent_intelligence_day(uuid, integer)', null, 'v'),
  ('private.reserve_talent_intelligence_spend(text, text, bigint)', 'provena_worker', 'v'),
  ('private.settle_talent_intelligence_spend(uuid, text, bigint, boolean)', 'provena_worker', 'v'),
  ('private.release_stale_talent_intelligence_reservations(integer)', 'provena_worker', 'v'),
  ('private.load_talent_intelligence_policy(uuid, uuid)', 'provena_web', 's'),
  ('private.save_talent_intelligence_policy(uuid, uuid, integer, jsonb, text, uuid)', 'provena_web', 'v'),
  ('private.load_talent_intelligence_spend(uuid, uuid)', 'provena_web', 's');
grant select on ti_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129045138'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from ti_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  16, 'the helpers, the two trigger functions and the six doors exist');
select has_function('private', 'reserve_talent_intelligence_spend',
  array['text', 'text', 'bigint'], 'the reserve door exists');
select has_function('private', 'settle_talent_intelligence_spend',
  array['uuid', 'text', 'bigint', 'boolean'], 'the settle door exists');
select has_function('private', 'release_stale_talent_intelligence_reservations',
  array['integer'], 'the release door exists');
select has_function('private', 'load_talent_intelligence_policy',
  array['uuid', 'uuid'], 'the policy read door exists');
select has_function('private', 'save_talent_intelligence_policy',
  array['uuid', 'uuid', 'integer', 'jsonb', 'text', 'uuid'], 'the policy save door exists');
select has_function('private', 'load_talent_intelligence_spend',
  array['uuid', 'uuid'], 'the spend read door exists');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join ti_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  'current_talent_intelligence_policy:s:true:true,ensure_talent_intelligence_spend_day:v:true:true,'
  || 'guard_talent_intelligence_policy_version_origin:v:true:true,'
  || 'load_talent_intelligence_policy:s:true:true,load_talent_intelligence_spend:s:true:true,'
  || 'materialize_talent_intelligence_policy_change:v:true:true,'
  || 'release_stale_talent_intelligence_day:v:true:true,'
  || 'release_stale_talent_intelligence_reservations:v:true:true,'
  || 'reserve_talent_intelligence_spend:v:true:true,save_talent_intelligence_policy:v:true:true,'
  || 'settle_talent_intelligence_spend:v:true:true,talent_intelligence_policy_limits:i:true:true,'
  || 'talent_intelligence_policy_setting_problems:i:true:true,'
  || 'talent_intelligence_policy_settings:i:true:true,'
  || 'talent_intelligence_policy_settings_are_valid:i:true:true,'
  || 'talent_intelligence_spend_purpose_is_known:i:true:true',
  'the helpers are immutable, the reads stable and the commands volatile, each security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from ti_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'only the named runtime runs each door, and no role runs a helper or a trigger function');
select function_privs_are('private', 'reserve_talent_intelligence_spend',
  array['text', 'text', 'bigint'], 'provena_worker', array['EXECUTE'],
  'the worker runtime can reserve');
select function_privs_are('private', 'reserve_talent_intelligence_spend',
  array['text', 'text', 'bigint'], 'provena_web', array[]::text[],
  'the web runtime cannot reserve');
select function_privs_are('private', 'save_talent_intelligence_policy',
  array['uuid', 'uuid', 'integer', 'jsonb', 'text', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can save the policy');
select function_privs_are('private', 'save_talent_intelligence_policy',
  array['uuid', 'uuid', 'integer', 'jsonb', 'text', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot save the policy');
select function_privs_are('private', 'load_talent_intelligence_spend',
  array['uuid', 'uuid'], 'authenticated', array[]::text[],
  'the browser role cannot read the spend');
select function_privs_are('private', 'settle_talent_intelligence_spend',
  array['uuid', 'text', 'bigint', 'boolean'], 'anon', array[]::text[],
  'the anonymous role cannot settle');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-750.%'),
  16, 'sixteen functions carry a comment of this ticket');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create temporary table ti_tables (table_name text primary key) on commit drop;
insert into ti_tables values ('talent_intelligence_policy_changes'),
  ('talent_intelligence_policy_versions'), ('talent_intelligence_spend_days'),
  ('talent_intelligence_spend_reservations');
grant select on ti_tables to public;

select is((select pg_catalog.count(*)::integer from ti_tables as table_row
  join pg_catalog.pg_class as class_row
    on class_row.oid = pg_catalog.to_regclass('app.' || table_row.table_name)
  where class_row.relrowsecurity), 4, 'row level security is on for all four tables');
select is((select pg_catalog.string_agg(policy_row.polname || ':' || policy_row.polcmd::text
    || ':' || policy_row.polroles::regrole[]::text, ',' order by policy_row.polname)
  from ti_tables as table_row
  join pg_catalog.pg_policy as policy_row
    on policy_row.polrelid = pg_catalog.to_regclass('app.' || table_row.table_name)),
  'backup_select:r:{provena_backup},backup_select:r:{provena_backup},backup_select:r:{provena_backup},backup_select:r:{provena_backup}',
  'each table has one policy and it lets the backup role read');
select is((select pg_catalog.count(*)::integer from ti_tables as table_row
  cross join (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'),
    ('TRIGGER')) as privilege_name(privilege)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.' || table_row.table_name, privilege_name.privilege)),
  0, 'the runtime roles hold no privilege on any table');
select is((select pg_catalog.string_agg(role_name || ':' || privilege, ',' order by role_name, privilege)
  from ti_tables as table_row
  cross join (values ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public'), ('provena_backup')) as runtime_role(role_name)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'),
      ('TRIGGER')) as privilege_name(privilege)
  where table_row.table_name = 'talent_intelligence_spend_days'
    and pg_catalog.has_table_privilege(runtime_role.role_name,
      'app.' || table_row.table_name, privilege_name.privilege)),
  'provena_backup:SELECT', 'only the backup role has a table privilege, and only to read');
select is((select pg_catalog.count(*)::integer from ti_tables as table_row
  where pg_catalog.obj_description(pg_catalog.to_regclass('app.' || table_row.table_name), 'pg_class')
    like 'PRO-750.%'), 4, 'each table carries a comment of this ticket');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgtype::text
    || ':' || trigger_row.tgenabled::text || ':' || (trigger_row.tgconstraint <> 0)::text, ','
    order by trigger_row.tgname)
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.talent_intelligence_policy_changes'::pg_catalog.regclass
    and not trigger_row.tgisinternal),
  'talent_intelligence_policy_changes_immutable:27:O:false,talent_intelligence_policy_changes_materialize:5:O:true',
  'the change table has an immutability trigger and an after-insert constraint trigger a restore keeps');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgtype::text
    || ':' || trigger_row.tgenabled::text || ':' || (trigger_row.tgconstraint <> 0)::text, ','
    order by trigger_row.tgname)
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and not trigger_row.tgisinternal),
  'talent_intelligence_policy_versions_immutable:27:O:false,talent_intelligence_policy_versions_member_guard:5:O:true',
  'the version table has an immutability trigger and an after-insert constraint guard a restore keeps');
select is((select pg_catalog.string_agg(index_row.indexname::text, ',' order by index_row.indexname)
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app'
    and index_row.tablename = 'talent_intelligence_spend_reservations'),
  'talent_intelligence_spend_reservations_day_idx,talent_intelligence_spend_reservations_key_key,'
  || 'talent_intelligence_spend_reservations_pkey,talent_intelligence_spend_reservations_release_idx',
  'the reservations have their key, their day index and their release index');
select is((select pg_catalog.max(pg_catalog.char_length(named.name))::integer from (
    select conname::text as name from pg_catalog.pg_constraint
      where conrelid in (select pg_catalog.to_regclass('app.' || table_name) from ti_tables)
    union all select tgname::text from pg_catalog.pg_trigger
      where tgrelid in (select pg_catalog.to_regclass('app.' || table_name) from ti_tables)
        and not tgisinternal
    union all select proc_row.proname::text from pg_catalog.pg_proc as proc_row
      join ti_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
    union all select table_name from ti_tables) as named) < 63, true,
  'every identifier this change adds is under the 63 character cut');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (
      select pg_catalog.to_regclass('app.' || table_name) from ti_tables)
    and constraint_row.contype = 'f' and constraint_row.confdeltype <> 'r'), 0,
  'every foreign key restricts a delete');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000036101'),
  ('00000000-0000-4000-8000-000000036102'),
  ('00000000-0000-4000-8000-000000036103');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000361' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

-- Read and write as the table owner role and hand the caller's role back.
create function pg_temp.q(p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.x(p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
-- Runs a statement as a runtime role and returns its first value as text.
create function pg_temp.r(p_role text, p_sql text) returns text language plpgsql
as $function$
declare found_value text; caller text := current_user;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it would
-- have succeeded, else the violated constraint or the SQLSTATE.
create function pg_temp.trap(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user; outcome text; violated text;
begin
  set local role provena_migrator;
  begin
    execute p_sql;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then
      outcome := 'ok';
    when others then
      get stacked diagnostics violated = constraint_name;
      outcome := coalesce(nullif(violated, ''), sqlstate);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.r(text, text),
  pg_temp.trap(text) to public;

create function pg_temp.today() returns date language sql stable as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
grant execute on function pg_temp.today() to public;

-- The save door as the web runtime: outcome, version, changed keys and problems, as one line.
create function pg_temp.save(p_expected integer, p_changes text, p_reason text,
  p_actor uuid default pg_temp.tid(11), p_auth uuid default '00000000-0000-4000-8000-000000036101',
  p_correlation uuid default pg_temp.tid(91)) returns text language sql as $function$
  select pg_temp.r('provena_web', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.version_number::text, '-')
      || '|' || coalesce(door.changed_keys::text, '-') || '|' || coalesce(door.problems::text, '-')
    from private.save_talent_intelligence_policy(%L, %L, %L, %L::jsonb, %L, %L) as door$q$,
    p_actor, p_auth, p_expected, p_changes, p_reason, p_correlation))
$function$;
-- The reserve door as the worker runtime: outcome, reserved, remaining, minutes until release_after
-- and whether it was a replay, as one line.
create function pg_temp.reserve(p_key text, p_purpose text, p_amount bigint) returns text
language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.reserved_micro_usd::text, '-')
      || '|' || coalesce(door.remaining_micro_usd::text, '-')
      || '|' || coalesce((pg_catalog.date_part('epoch', door.release_after
        - pg_catalog.transaction_timestamp()) / 60)::bigint::text, '-')
      || '|' || door.was_replayed::text
    from private.reserve_talent_intelligence_spend(%L, %L, %L) as door$q$,
    p_key, p_purpose, p_amount))
$function$;
-- The settle door as the worker runtime, by the key of the reservation.
create function pg_temp.rid(p_key text) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select reservation_row.id::text
    from app.talent_intelligence_spend_reservations as reservation_row
    where reservation_row.idempotency_key = %L$q$, p_key))::uuid
$function$;
create function pg_temp.settle(p_key text, p_outcome text, p_cost bigint,
  p_reported boolean default true) returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome from private.settle_talent_intelligence_spend(%L, %L, %L, %L) as door$q$,
    pg_temp.rid(p_key), p_outcome, p_cost, p_reported))
$function$;
-- Today's day row: cap, held and spent, as one line.
create function pg_temp.day_now() returns text language sql as $function$
  select pg_temp.q($q$select day_row.daily_cap_micro_usd || '|' || day_row.held_micro_usd
      || '|' || day_row.spent_micro_usd
    from app.talent_intelligence_spend_days as day_row
    where day_row.spend_date = pg_temp.today()$q$)
$function$;
create function pg_temp.status_of(p_key text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select reservation_row.status
    from app.talent_intelligence_spend_reservations as reservation_row
    where reservation_row.idempotency_key = %L$q$, p_key))
$function$;
create function pg_temp.rows_of(p_key text) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from app.talent_intelligence_spend_reservations as reservation_row
    where reservation_row.idempotency_key = %L$q$, p_key))::integer
$function$;
create function pg_temp.releases(p_limit integer) returns text language sql as $function$
  select pg_temp.r('provena_worker', pg_catalog.format(
    $q$select door.outcome || '|' || coalesce(door.released_count::text, '-')
    from private.release_stale_talent_intelligence_reservations(%L) as door$q$, p_limit))
$function$;
grant execute on function pg_temp.save(integer, text, text, uuid, uuid, uuid),
  pg_temp.reserve(text, text, bigint), pg_temp.settle(text, text, bigint, boolean),
  pg_temp.day_now(), pg_temp.status_of(text), pg_temp.rows_of(text), pg_temp.rid(text),
  pg_temp.releases(integer) to public;

-- ---------------------------------------------------------------------------
-- Fixtures: three Members
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036101',
   'ti-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000036102',
   'ti-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000036103',
   'ti-second@example.test', null, 'active', null);

-- The counts the tracker holds, taken before any story. Taken as the table owner, because the
-- login this suite starts as cannot run a private function.
create temporary table ti_tracker_before on commit drop as
select (select pg_catalog.count(*) from app.market_refresh_runs) as runs,
  (select pg_catalog.count(*) from app.market_refresh_spend_reservations) as reservations,
  (select policy_row.id from private.current_autonomous_sourcing_policy() as policy_row) as policy_id;
grant select on ti_tracker_before to public;

-- ---------------------------------------------------------------------------
-- The seeded policy
-- ---------------------------------------------------------------------------

select is((select policy_row.id::text || ':' || policy_row.version_number || ':' || policy_row.origin
    || ':' || coalesce(policy_row.created_by_member_id::text, '-')
    || ':' || coalesce(policy_row.change_reason, '-')
    || ':' || policy_row.daily_cap_micro_usd || ':' || policy_row.reservation_timeout_minutes
  from app.talent_intelligence_policy_versions as policy_row),
  '7a1e0000-0000-4000-8000-000000000001:1:migration:-:-:50000000:30',
  'the migration seeded version 1 with a $50 cap and a 30 minute timeout');
select is((select pg_catalog.count(*)::integer from app.talent_intelligence_policy_versions), 1,
  'and nothing else');
select is((select pg_catalog.count(*)::integer from app.talent_intelligence_policy_changes), 0,
  'a fresh database holds no change row');
select is((select current_policy.id::text from private.current_talent_intelligence_policy()
    as current_policy), '7a1e0000-0000-4000-8000-000000000001',
  'the current policy is the seeded version');
select is((select private.talent_intelligence_policy_settings(policy_row)::text
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1),
  '{"daily_cap_micro_usd": 50000000, "role_target_list_limit": 50, "role_study_max_age_days": 60, "role_study_sample_limit": 300, "role_target_move_places": 5, "role_target_named_weight": 3000, "peer_tracking_daily_limit": 25, "role_study_minimum_sample": 30, "manual_refresh_daily_limit": 3, "market_recent_raise_months": 6, "tenure_longer_from_percent": 125, "outcome_stats_window_months": 18, "reservation_timeout_minutes": 30, "role_target_openness_weight": 2000, "role_target_outcomes_weight": 1500, "tenure_typical_from_percent": 75, "manual_refresh_max_companies": 500, "market_enrichment_fresh_days": 62, "outcome_stats_minimum_sample": 10, "role_study_minimum_companies": 10, "role_study_size_range_percent": 300, "role_target_hint_feeder_count": 10, "tenure_baseline_max_age_years": 6, "role_study_peer_tracking_count": 5, "role_target_study_share_weight": 3000, "market_tender_offer_fade_months": 6, "role_study_title_minimum_people": 3, "role_target_early_joiner_weight": 500, "talent_pool_recent_contact_days": 90, "tenure_much_longer_from_percent": 200, "company_lookup_reserve_micro_usd": 7000, "crustdata_credit_price_micro_usd": 300000, "market_function_shrinking_months": 6, "profile_refresh_stale_after_days": 120, "refresh_openness_move_min_points": 10, "role_study_daily_limit_micro_usd": 15000000, "role_study_feeder_minimum_people": 3, "role_target_openness_full_points": 60, "profile_refresh_min_interval_days": 30, "profile_refresh_reserve_micro_usd": 600000, "refresh_headcount_move_min_people": 5, "talent_pool_unusable_profile_days": 730, "market_recent_raise_strength_level": 2, "refresh_headcount_move_min_percent": 10, "role_target_openness_change_points": 10, "talent_pool_not_now_revisit_months": 6, "tenure_baseline_min_company_stints": 10, "company_early_joiner_headcount_under": 50, "company_enrichment_reserve_micro_usd": 600000, "profile_refresh_not_found_retry_days": 90, "role_target_industry_candidate_limit": 100, "tenure_baseline_min_size_band_stints": 30, "market_hiring_slowdown_average_months": 6, "market_hiring_slowdown_strength_level": 1, "market_leadership_arrival_fade_months": 9, "profile_refresh_daily_limit_micro_usd": 10000000, "company_early_joiner_before_stage_rank": 5, "company_enrichment_not_found_retry_days": 90, "market_hiring_slowdown_min_drop_percent": 50, "role_study_reserve_micro_usd_per_result": 9000, "company_as_of_headcount_tolerance_months": 3, "company_enrichment_daily_limit_micro_usd": 40000000, "market_function_shrinking_min_gap_percent": 5, "market_function_shrinking_min_team_headcount": 10, "market_hiring_slowdown_min_average_open_jobs": 10, "market_function_shrinking_min_decline_percent": 15, "market_function_shrinking_high_decline_percent": 30}',
  'a version''s settings are its sixty-seven columns by name');
select is((select pg_catalog.string_agg(limit_row.ordinal || ':' || limit_row.setting_key || ':'
    || limit_row.kind || ':' || limit_row.minimum || ':' || limit_row.maximum, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row),
  '1:daily_cap_micro_usd:integer:1000000:500000000,2:reservation_timeout_minutes:integer:5:1440,3:company_lookup_reserve_micro_usd:integer:1000:100000,4:peer_tracking_daily_limit:integer:0:200,5:manual_refresh_daily_limit:integer:0:10,6:manual_refresh_max_companies:integer:1:2000,7:refresh_headcount_move_min_percent:integer:1:100,8:refresh_headcount_move_min_people:integer:1:10000,9:refresh_openness_move_min_points:integer:1:100,10:market_leadership_arrival_fade_months:integer:1:120,11:market_tender_offer_fade_months:integer:1:120,12:company_enrichment_reserve_micro_usd:integer:100000:5000000,13:crustdata_credit_price_micro_usd:integer:10000:2000000,14:company_enrichment_daily_limit_micro_usd:integer:0:500000000,15:company_enrichment_not_found_retry_days:integer:30:365,16:market_recent_raise_months:integer:1:36,17:market_recent_raise_strength_level:integer:1:3,18:market_function_shrinking_months:integer:3:24,19:market_function_shrinking_min_decline_percent:integer:1:100,20:market_function_shrinking_high_decline_percent:integer:1:100,21:market_function_shrinking_min_team_headcount:integer:1:10000,22:market_function_shrinking_min_gap_percent:integer:1:100,23:market_hiring_slowdown_average_months:integer:3:12,24:market_hiring_slowdown_min_drop_percent:integer:1:100,25:market_hiring_slowdown_min_average_open_jobs:integer:1:100000,26:market_hiring_slowdown_strength_level:integer:1:3,27:market_enrichment_fresh_days:integer:31:365,28:company_as_of_headcount_tolerance_months:integer:1:12,29:company_early_joiner_headcount_under:integer:2:100000,30:company_early_joiner_before_stage_rank:integer:1:11,31:tenure_baseline_min_company_stints:integer:10:1000,32:tenure_baseline_min_size_band_stints:integer:10:10000,33:tenure_baseline_max_age_years:integer:1:30,34:tenure_typical_from_percent:integer:1:99,35:tenure_longer_from_percent:integer:101:199,36:tenure_much_longer_from_percent:integer:200:1000,37:profile_refresh_stale_after_days:integer:30:730,38:profile_refresh_min_interval_days:integer:7:365,39:profile_refresh_not_found_retry_days:integer:30:365,40:profile_refresh_reserve_micro_usd:integer:100000:5000000,41:profile_refresh_daily_limit_micro_usd:integer:0:500000000,42:role_study_max_age_days:integer:7:365,43:role_study_sample_limit:integer:30:500,44:role_study_minimum_sample:integer:10:500,45:role_study_feeder_minimum_people:integer:3:50,46:role_study_title_minimum_people:integer:2:50,47:role_study_minimum_companies:integer:1:50,48:role_study_size_range_percent:integer:110:2000,49:role_study_reserve_micro_usd_per_result:integer:1000:100000,50:role_study_daily_limit_micro_usd:integer:0:500000000,51:role_study_peer_tracking_count:integer:0:25,52:outcome_stats_window_months:integer:3:60,53:outcome_stats_minimum_sample:integer:10:1000,54:talent_pool_not_now_revisit_months:integer:1:36,55:talent_pool_recent_contact_days:integer:30:365,56:talent_pool_unusable_profile_days:integer:180:1825,57:role_target_list_limit:integer:5:200,58:role_target_named_weight:integer:0:10000,59:role_target_study_share_weight:integer:0:10000,60:role_target_openness_weight:integer:0:10000,61:role_target_outcomes_weight:integer:0:10000,62:role_target_early_joiner_weight:integer:0:10000,63:role_target_openness_full_points:integer:10:1000,64:role_target_openness_change_points:integer:1:1000,65:role_target_industry_candidate_limit:integer:0:100,66:role_target_move_places:integer:1:50,67:role_target_hint_feeder_count:integer:0:25',
  'the limits are the domain''s catalogue');
select is((select pg_catalog.string_agg(purpose || ':' || private.talent_intelligence_spend_purpose_is_known(purpose)::text,
    ',' order by purpose collate "C")
  from (values ('company_enrichment'), ('role_study'), ('profile_refresh'), ('company_lookup'), ('market_news'), ('')) as purpose_row(purpose)),
  ':false,company_enrichment:true,company_lookup:true,market_news:false,profile_refresh:true,role_study:true',
  'the purpose list is closed');
select is(private.talent_intelligence_spend_purpose_is_known(null), false,
  'and refuses a null');
select is((select pg_catalog.string_agg(problem.setting_key || ':' || problem.problem || ':'
    || coalesce(problem.minimum::text, '-') || ':' || coalesce(problem.maximum::text, '-'), ',')
  from private.talent_intelligence_policy_setting_problems(
    '{"daily_cap_micro_usd": 999999, "reservation_timeout_minutes": 5.5, "zeta": 1, "alpha": 1}', true)
    as problem),
  'daily_cap_micro_usd:below_minimum:1000000:500000000,reservation_timeout_minutes:not_an_integer:5:1440,company_lookup_reserve_micro_usd:missing_setting:-:-,peer_tracking_daily_limit:missing_setting:-:-,manual_refresh_daily_limit:missing_setting:-:-,manual_refresh_max_companies:missing_setting:-:-,refresh_headcount_move_min_percent:missing_setting:-:-,refresh_headcount_move_min_people:missing_setting:-:-,refresh_openness_move_min_points:missing_setting:-:-,market_leadership_arrival_fade_months:missing_setting:-:-,market_tender_offer_fade_months:missing_setting:-:-,company_enrichment_reserve_micro_usd:missing_setting:-:-,crustdata_credit_price_micro_usd:missing_setting:-:-,company_enrichment_daily_limit_micro_usd:missing_setting:-:-,company_enrichment_not_found_retry_days:missing_setting:-:-,market_recent_raise_months:missing_setting:-:-,market_recent_raise_strength_level:missing_setting:-:-,market_function_shrinking_months:missing_setting:-:-,market_function_shrinking_min_decline_percent:missing_setting:-:-,market_function_shrinking_high_decline_percent:missing_setting:-:-,market_function_shrinking_min_team_headcount:missing_setting:-:-,market_function_shrinking_min_gap_percent:missing_setting:-:-,market_hiring_slowdown_average_months:missing_setting:-:-,market_hiring_slowdown_min_drop_percent:missing_setting:-:-,market_hiring_slowdown_min_average_open_jobs:missing_setting:-:-,market_hiring_slowdown_strength_level:missing_setting:-:-,market_enrichment_fresh_days:missing_setting:-:-,company_as_of_headcount_tolerance_months:missing_setting:-:-,company_early_joiner_headcount_under:missing_setting:-:-,company_early_joiner_before_stage_rank:missing_setting:-:-,tenure_baseline_min_company_stints:missing_setting:-:-,tenure_baseline_min_size_band_stints:missing_setting:-:-,tenure_baseline_max_age_years:missing_setting:-:-,tenure_typical_from_percent:missing_setting:-:-,tenure_longer_from_percent:missing_setting:-:-,tenure_much_longer_from_percent:missing_setting:-:-,profile_refresh_stale_after_days:missing_setting:-:-,profile_refresh_min_interval_days:missing_setting:-:-,profile_refresh_not_found_retry_days:missing_setting:-:-,profile_refresh_reserve_micro_usd:missing_setting:-:-,profile_refresh_daily_limit_micro_usd:missing_setting:-:-,role_study_max_age_days:missing_setting:-:-,role_study_sample_limit:missing_setting:-:-,role_study_minimum_sample:missing_setting:-:-,role_study_feeder_minimum_people:missing_setting:-:-,role_study_title_minimum_people:missing_setting:-:-,role_study_minimum_companies:missing_setting:-:-,role_study_size_range_percent:missing_setting:-:-,role_study_reserve_micro_usd_per_result:missing_setting:-:-,role_study_daily_limit_micro_usd:missing_setting:-:-,role_study_peer_tracking_count:missing_setting:-:-,outcome_stats_window_months:missing_setting:-:-,outcome_stats_minimum_sample:missing_setting:-:-,talent_pool_not_now_revisit_months:missing_setting:-:-,talent_pool_recent_contact_days:missing_setting:-:-,talent_pool_unusable_profile_days:missing_setting:-:-,role_target_list_limit:missing_setting:-:-,role_target_named_weight:missing_setting:-:-,role_target_study_share_weight:missing_setting:-:-,role_target_openness_weight:missing_setting:-:-,role_target_outcomes_weight:missing_setting:-:-,role_target_early_joiner_weight:missing_setting:-:-,role_target_openness_full_points:missing_setting:-:-,role_target_openness_change_points:missing_setting:-:-,role_target_industry_candidate_limit:missing_setting:-:-,role_target_move_places:missing_setting:-:-,role_target_hint_feeder_count:missing_setting:-:-,alpha:unknown_setting:-:-,zeta:unknown_setting:-:-',
  'the checker names a low value, a fraction and unknown keys in the domain''s order');
select is((select pg_catalog.string_agg(problem.setting_key || ':' || problem.problem, ',')
  from private.talent_intelligence_policy_setting_problems('{"daily_cap_micro_usd": 500000001}', true)
    as problem),
  'daily_cap_micro_usd:above_maximum,reservation_timeout_minutes:missing_setting,company_lookup_reserve_micro_usd:missing_setting,peer_tracking_daily_limit:missing_setting,manual_refresh_daily_limit:missing_setting,manual_refresh_max_companies:missing_setting,refresh_headcount_move_min_percent:missing_setting,refresh_headcount_move_min_people:missing_setting,refresh_openness_move_min_points:missing_setting,market_leadership_arrival_fade_months:missing_setting,market_tender_offer_fade_months:missing_setting,company_enrichment_reserve_micro_usd:missing_setting,crustdata_credit_price_micro_usd:missing_setting,company_enrichment_daily_limit_micro_usd:missing_setting,company_enrichment_not_found_retry_days:missing_setting,market_recent_raise_months:missing_setting,market_recent_raise_strength_level:missing_setting,market_function_shrinking_months:missing_setting,market_function_shrinking_min_decline_percent:missing_setting,market_function_shrinking_high_decline_percent:missing_setting,market_function_shrinking_min_team_headcount:missing_setting,market_function_shrinking_min_gap_percent:missing_setting,market_hiring_slowdown_average_months:missing_setting,market_hiring_slowdown_min_drop_percent:missing_setting,market_hiring_slowdown_min_average_open_jobs:missing_setting,market_hiring_slowdown_strength_level:missing_setting,market_enrichment_fresh_days:missing_setting,company_as_of_headcount_tolerance_months:missing_setting,company_early_joiner_headcount_under:missing_setting,company_early_joiner_before_stage_rank:missing_setting,tenure_baseline_min_company_stints:missing_setting,tenure_baseline_min_size_band_stints:missing_setting,tenure_baseline_max_age_years:missing_setting,tenure_typical_from_percent:missing_setting,tenure_longer_from_percent:missing_setting,tenure_much_longer_from_percent:missing_setting,profile_refresh_stale_after_days:missing_setting,profile_refresh_min_interval_days:missing_setting,profile_refresh_not_found_retry_days:missing_setting,profile_refresh_reserve_micro_usd:missing_setting,profile_refresh_daily_limit_micro_usd:missing_setting,role_study_max_age_days:missing_setting,role_study_sample_limit:missing_setting,role_study_minimum_sample:missing_setting,role_study_feeder_minimum_people:missing_setting,role_study_title_minimum_people:missing_setting,role_study_minimum_companies:missing_setting,role_study_size_range_percent:missing_setting,role_study_reserve_micro_usd_per_result:missing_setting,role_study_daily_limit_micro_usd:missing_setting,role_study_peer_tracking_count:missing_setting,outcome_stats_window_months:missing_setting,outcome_stats_minimum_sample:missing_setting,talent_pool_not_now_revisit_months:missing_setting,talent_pool_recent_contact_days:missing_setting,talent_pool_unusable_profile_days:missing_setting,role_target_list_limit:missing_setting,role_target_named_weight:missing_setting,role_target_study_share_weight:missing_setting,role_target_openness_weight:missing_setting,role_target_outcomes_weight:missing_setting,role_target_early_joiner_weight:missing_setting,role_target_openness_full_points:missing_setting,role_target_openness_change_points:missing_setting,role_target_industry_candidate_limit:missing_setting,role_target_move_places:missing_setting,role_target_hint_feeder_count:missing_setting',
  'it names a high value, and a missing setting when the document must be complete');
select is(private.talent_intelligence_policy_settings_are_valid('{"daily_cap_micro_usd": 1000000}'), true,
  'a snapshot that lacks a setting is still valid');

-- ---------------------------------------------------------------------------
-- Saving a version: refusals first, none of them writes
-- ---------------------------------------------------------------------------

select is(pg_temp.save(1, '{"daily_cap_micro_usd": 40000000}', 'tighten',
    p_auth => '00000000-0000-4000-8000-000000036103'),
  'actor_forbidden|-|-|-', 'a wrong auth user is forbidden');
select is(pg_temp.save(1, '{"daily_cap_micro_usd": 40000000}', 'tighten', p_actor => pg_temp.tid(12),
    p_auth => '00000000-0000-4000-8000-000000036102'),
  'actor_forbidden|-|-|-', 'a revoked Member is forbidden');
select is(pg_temp.save(1, '{"daily_cap_micro_usd": 40000000}', 'tighten', p_actor => pg_temp.tid(99)),
  'actor_forbidden|-|-|-', 'an unknown Member is forbidden');
select is(pg_temp.save(0, '{"daily_cap_micro_usd": 40000000}', 'tighten'),
  'invalid_request|-|-|[{"code": "expected_version_invalid", "maximum": null, "minimum": null, "setting": "expected_version"}]',
  'an expected version of 0 is invalid');
select is(pg_temp.save(1, '{"daily_cap_micro_usd": 40000000}', ' tighten'),
  'invalid_request|-|-|[{"code": "reason_invalid", "maximum": null, "minimum": null, "setting": "reason"}]',
  'a padded reason is invalid');
select is(pg_temp.save(1, '{"daily_cap_micro_usd": 40000000}', ''),
  'invalid_request|-|-|[{"code": "reason_invalid", "maximum": null, "minimum": null, "setting": "reason"}]',
  'a blank reason is invalid');
select is(pg_temp.save(1, '{"daily_cap_micro_usd": 40000000}', pg_catalog.repeat('r', 1001)),
  'invalid_request|-|-|[{"code": "reason_invalid", "maximum": null, "minimum": null, "setting": "reason"}]',
  'a reason of 1001 characters is invalid');
select is(pg_temp.save(1, '{"daily_cap_micro_usd": 40000000}', pg_catalog.repeat('r', 1000)
    ) like 'changed|2|%', true,
  'and one of 1000 characters is accepted');
select is(pg_temp.save(2, '{"daily_cap_micro_usd": 50000000, "company_early_joiner_headcount_under": 50, "company_early_joiner_before_stage_rank": 5, "company_as_of_headcount_tolerance_months": 3}', 'restore the first cap',
    p_correlation => null),
  'invalid_request|-|-|[{"code": "correlation_invalid", "maximum": null, "minimum": null, "setting": "correlation_id"}]',
  'a missing correlation id is invalid');
select is(pg_temp.save(2, '{}', 'nothing'),
  'invalid_request|-|-|[{"code": "changes_invalid", "maximum": null, "minimum": null, "setting": "changes"}]',
  'an empty change is invalid');
select is(pg_temp.save(2, '[1]', 'nothing'),
  'invalid_request|-|-|[{"code": "changes_invalid", "maximum": null, "minimum": null, "setting": "changes"}]',
  'a change that is not an object is invalid');
select is(pg_temp.save(2, '{"nothing": 1, "also": 2}', 'unknown'),
  'invalid_request|-|-|[{"code": "unknown_setting", "maximum": null, "minimum": null, "setting": "also"}, {"code": "unknown_setting", "maximum": null, "minimum": null, "setting": "nothing"}]',
  'unknown settings are named in byte order');
select is(pg_temp.save(2, '{"daily_cap_micro_usd": 999999}', 'too low'),
  'invalid_request|-|-|[{"code": "below_minimum", "maximum": 500000000, "minimum": 1000000, "setting": "daily_cap_micro_usd"}]',
  'a cap below $1 is invalid');
select is(pg_temp.save(2, '{"daily_cap_micro_usd": 500000001, "company_early_joiner_headcount_under": 50, "company_early_joiner_before_stage_rank": 5, "company_as_of_headcount_tolerance_months": 3}', 'too high'),
  'invalid_request|-|-|[{"code": "above_maximum", "maximum": 500000000, "minimum": 1000000, "setting": "daily_cap_micro_usd"}]',
  'a cap above $500 is invalid');
select is(pg_temp.save(2, '{"reservation_timeout_minutes": 5.5}', 'fraction'),
  'invalid_request|-|-|[{"code": "not_an_integer", "maximum": 1440, "minimum": 5, "setting": "reservation_timeout_minutes"}]',
  'a fractional timeout is invalid');
select is(pg_temp.save(2, '{"reservation_timeout_minutes": 4}', 'too short'),
  'invalid_request|-|-|[{"code": "below_minimum", "maximum": 1440, "minimum": 5, "setting": "reservation_timeout_minutes"}]',
  'a timeout under 5 minutes is invalid');
select is(pg_temp.save(2, '{"reservation_timeout_minutes": "30"}', 'text'),
  'invalid_request|-|-|[{"code": "not_an_integer", "maximum": 1440, "minimum": 5, "setting": "reservation_timeout_minutes"}]',
  'a timeout written as text is invalid');
select is(pg_temp.q('select count(*)::text from app.talent_intelligence_policy_changes'), '1',
  'only the one accepted save wrote a change');

-- The one accepted save above made version 2. Put the seed's numbers back so the ledger stories start
-- from the $50 cap and the 30 minute timeout, and so the save stories are checked on the way.
select is(pg_temp.save(2, '{"daily_cap_micro_usd": 50000000, "company_early_joiner_headcount_under": 50, "company_early_joiner_before_stage_rank": 5, "company_as_of_headcount_tolerance_months": 3}', 'back to the seeded cap')
    like 'changed|3|{daily_cap_micro_usd}|-', true,
  'a save that names one setting changes one key');
select is(pg_temp.q($q$select change_row.version_number || ':' || change_row.base_version_number
    || ':' || change_row.changed_keys::text || ':' || (change_row.settings_json)::text
    || ':' || change_row.actor_member_id::text || ':' || change_row.change_reason
  from app.talent_intelligence_policy_changes as change_row
  where change_row.version_number = 3$q$),
  '3:2:{daily_cap_micro_usd}:{"daily_cap_micro_usd": 50000000, "role_target_list_limit": 50, "role_study_max_age_days": 60, "role_study_sample_limit": 300, "role_target_move_places": 5, "role_target_named_weight": 3000, "peer_tracking_daily_limit": 25, "role_study_minimum_sample": 30, "manual_refresh_daily_limit": 3, "market_recent_raise_months": 6, "tenure_longer_from_percent": 125, "outcome_stats_window_months": 18, "reservation_timeout_minutes": 30, "role_target_openness_weight": 2000, "role_target_outcomes_weight": 1500, "tenure_typical_from_percent": 75, "manual_refresh_max_companies": 500, "market_enrichment_fresh_days": 62, "outcome_stats_minimum_sample": 10, "role_study_minimum_companies": 10, "role_study_size_range_percent": 300, "role_target_hint_feeder_count": 10, "tenure_baseline_max_age_years": 6, "role_study_peer_tracking_count": 5, "role_target_study_share_weight": 3000, "market_tender_offer_fade_months": 6, "role_study_title_minimum_people": 3, "role_target_early_joiner_weight": 500, "talent_pool_recent_contact_days": 90, "tenure_much_longer_from_percent": 200, "company_lookup_reserve_micro_usd": 7000, "crustdata_credit_price_micro_usd": 300000, "market_function_shrinking_months": 6, "profile_refresh_stale_after_days": 120, "refresh_openness_move_min_points": 10, "role_study_daily_limit_micro_usd": 15000000, "role_study_feeder_minimum_people": 3, "role_target_openness_full_points": 60, "profile_refresh_min_interval_days": 30, "profile_refresh_reserve_micro_usd": 600000, "refresh_headcount_move_min_people": 5, "talent_pool_unusable_profile_days": 730, "market_recent_raise_strength_level": 2, "refresh_headcount_move_min_percent": 10, "role_target_openness_change_points": 10, "talent_pool_not_now_revisit_months": 6, "tenure_baseline_min_company_stints": 10, "company_early_joiner_headcount_under": 50, "company_enrichment_reserve_micro_usd": 600000, "profile_refresh_not_found_retry_days": 90, "role_target_industry_candidate_limit": 100, "tenure_baseline_min_size_band_stints": 30, "market_hiring_slowdown_average_months": 6, "market_hiring_slowdown_strength_level": 1, "market_leadership_arrival_fade_months": 9, "profile_refresh_daily_limit_micro_usd": 10000000, "company_early_joiner_before_stage_rank": 5, "company_enrichment_not_found_retry_days": 90, "market_hiring_slowdown_min_drop_percent": 50, "role_study_reserve_micro_usd_per_result": 9000, "company_as_of_headcount_tolerance_months": 3, "company_enrichment_daily_limit_micro_usd": 40000000, "market_function_shrinking_min_gap_percent": 5, "market_function_shrinking_min_team_headcount": 10, "market_hiring_slowdown_min_average_open_jobs": 10, "market_function_shrinking_min_decline_percent": 15, "market_function_shrinking_high_decline_percent": 30}:'
  || '00000000-0000-4000-8000-000000036111:back to the seeded cap',
  'the change row holds the whole snapshot, the changed keys, the Member and the reason');
select is(pg_temp.q($q$select (version_row.id = change_row.id)::text || ':' || version_row.origin
    || ':' || version_row.created_by_member_id::text || ':' || version_row.change_reason
    || ':' || version_row.daily_cap_micro_usd || ':' || version_row.reservation_timeout_minutes
  from app.talent_intelligence_policy_versions as version_row
  join app.talent_intelligence_policy_changes as change_row
    on change_row.version_number = version_row.version_number
  where version_row.version_number = 3$q$),
  'true:member:00000000-0000-4000-8000-000000036111:back to the seeded cap:50000000:30',
  'the trigger wrote the version row with the same id and the Member as its origin');
select is(pg_temp.q($q$select audit_row.action || ':' || audit_row.resource_type || ':'
    || audit_row.actor_kind || ':' || audit_row.member_id::text || ':' || audit_row.correlation_id::text
    || ':' || audit_row.before_json::text || ':' || (audit_row.after_json - 'policyVersionId')::text
  from app.audit_events as audit_row
  where audit_row.action = 'talent_intelligence.policy_changed'
    and audit_row.resource_id = (select change_row.id
      from app.talent_intelligence_policy_changes as change_row where change_row.version_number = 3)$q$),
  'talent_intelligence.policy_changed:talent_intelligence_policy:member:'
  || '00000000-0000-4000-8000-000000036111:00000000-0000-4000-8000-000000036191:'
  || '{"settings": {"daily_cap_micro_usd": 40000000}, "versionNumber": 2, '
  || '"policyVersionId": "' || pg_temp.q($q$select change_row.id::text
    from app.talent_intelligence_policy_changes as change_row where change_row.version_number = 2$q$)
  || '"}:{"reason": "back to the seeded cap", "settings": {"daily_cap_micro_usd": 50000000}, "versionNumber": 3}',
  'one audit row names the changed settings before and after, the reason, the Member and the correlation id');
select is(pg_temp.save(2, '{"daily_cap_micro_usd": 50000000, "company_early_joiner_headcount_under": 50, "company_early_joiner_before_stage_rank": 5, "company_as_of_headcount_tolerance_months": 3}', 'again'), 'unchanged|3|{}|-',
  'saving the values the current version holds is unchanged, even with a stale expected version');
select is(pg_temp.save(1, '{"daily_cap_micro_usd": 20000000}', 'stale'), 'version_conflict|3|-|-',
  'a stale expected version with a real change is a conflict that names the current version');
select is(pg_temp.q('select count(*)::text from app.talent_intelligence_policy_changes'), '2',
  'neither the unchanged save nor the conflict wrote a change');
select is(pg_temp.q($q$select count(*)::text from app.audit_events
    where action = 'talent_intelligence.policy_changed' and recorded_at = pg_catalog.transaction_timestamp()$q$),
  '2', 'and the audit rows are the two accepted saves');

-- A version a Member wrote any other way would be lost by a restore, so the guard refuses it.
select is(pg_temp.trap($q$insert into app.talent_intelligence_policy_versions (
    version_number, origin, created_by_member_id, change_reason)
  values (9, 'member', '00000000-0000-4000-8000-000000036111', 'by hand')$q$), '55000',
  'a member version with no change row is refused');
select is(pg_temp.trap($q$insert into app.talent_intelligence_policy_versions (version_number, origin)
  values (9, 'member')$q$), 'talent_intelligence_policy_versions_author_check',
  'and one with no Member is refused by the table''s own check');
select is(pg_temp.trap($q$update app.talent_intelligence_policy_versions set daily_cap_micro_usd = 1
  where version_number = 1$q$), '55000', 'a version cannot be updated');
select is(pg_temp.trap('delete from app.talent_intelligence_policy_versions where version_number = 1'),
  '55000', 'or deleted');
select is(pg_temp.trap($q$update app.talent_intelligence_policy_changes set change_reason = 'edited'
  where version_number = 2$q$), '55000', 'a change cannot be updated');
select is(pg_temp.trap('delete from app.talent_intelligence_policy_changes where version_number = 2'),
  '55000', 'or deleted');
select is(pg_temp.trap($q$insert into app.talent_intelligence_policy_changes (
    version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
  values (4, 3, '{"daily_cap_micro_usd": 1}', array['daily_cap_micro_usd'], 'too low',
    '00000000-0000-4000-8000-000000036111')$q$), 'talent_intelligence_policy_changes_settings_check',
  'a change row outside the limits is refused by the table');
select is(pg_temp.trap($q$insert into app.talent_intelligence_policy_changes (
    version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
  values (7, 3, '{"daily_cap_micro_usd": 60000000}', array['daily_cap_micro_usd'], 'wrong base',
    '00000000-0000-4000-8000-000000036111')$q$), 'talent_intelligence_policy_changes_base_check',
  'a change row whose base is not the version before it is refused by the table');

-- The saved versions so far: 2 holds the $40 cap that version 3 replaced. The ledger stories use
-- version 3, which holds the seeded numbers.
select is((select current_policy.version_number || ':' || current_policy.daily_cap_micro_usd
  from private.current_talent_intelligence_policy() as current_policy), '3:50000000',
  'the current policy is version 3, with the seeded numbers');

-- ---------------------------------------------------------------------------
-- Reading the policy
-- ---------------------------------------------------------------------------

select is(pg_temp.r('provena_web', $q$select door.outcome || '|' || door.policy_json::text
  from private.load_talent_intelligence_policy(
    '00000000-0000-4000-8000-000000036111', '00000000-0000-4000-8000-000000036101') as door$q$)
  like 'loaded|%', true, 'an active Member loads the policy');
select is(pg_temp.r('provena_web', $q$select pg_catalog.string_agg(key_name, ',' order by key_name)
  from private.load_talent_intelligence_policy(
    '00000000-0000-4000-8000-000000036111', '00000000-0000-4000-8000-000000036101') as door,
    pg_catalog.jsonb_object_keys(door.policy_json) as key_name$q$),
  'changedAt,origin,policyVersionId,reason,settings,versionNumber',
  'the policy has exactly six keys and never names the Member who made it');
select is(pg_temp.r('provena_web', $q$select (door.policy_json -> 'versionNumber')::text || ':'
    || (door.policy_json ->> 'origin') || ':' || (door.policy_json ->> 'reason') || ':'
    || (door.policy_json -> 'settings')::text
  from private.load_talent_intelligence_policy(
    '00000000-0000-4000-8000-000000036111', '00000000-0000-4000-8000-000000036101') as door$q$),
  '3:member:back to the seeded cap:{"daily_cap_micro_usd": 50000000, "role_target_list_limit": 50, "role_study_max_age_days": 60, "role_study_sample_limit": 300, "role_target_move_places": 5, "role_target_named_weight": 3000, "peer_tracking_daily_limit": 25, "role_study_minimum_sample": 30, "manual_refresh_daily_limit": 3, "market_recent_raise_months": 6, "tenure_longer_from_percent": 125, "outcome_stats_window_months": 18, "reservation_timeout_minutes": 30, "role_target_openness_weight": 2000, "role_target_outcomes_weight": 1500, "tenure_typical_from_percent": 75, "manual_refresh_max_companies": 500, "market_enrichment_fresh_days": 62, "outcome_stats_minimum_sample": 10, "role_study_minimum_companies": 10, "role_study_size_range_percent": 300, "role_target_hint_feeder_count": 10, "tenure_baseline_max_age_years": 6, "role_study_peer_tracking_count": 5, "role_target_study_share_weight": 3000, "market_tender_offer_fade_months": 6, "role_study_title_minimum_people": 3, "role_target_early_joiner_weight": 500, "talent_pool_recent_contact_days": 90, "tenure_much_longer_from_percent": 200, "company_lookup_reserve_micro_usd": 7000, "crustdata_credit_price_micro_usd": 300000, "market_function_shrinking_months": 6, "profile_refresh_stale_after_days": 120, "refresh_openness_move_min_points": 10, "role_study_daily_limit_micro_usd": 15000000, "role_study_feeder_minimum_people": 3, "role_target_openness_full_points": 60, "profile_refresh_min_interval_days": 30, "profile_refresh_reserve_micro_usd": 600000, "refresh_headcount_move_min_people": 5, "talent_pool_unusable_profile_days": 730, "market_recent_raise_strength_level": 2, "refresh_headcount_move_min_percent": 10, "role_target_openness_change_points": 10, "talent_pool_not_now_revisit_months": 6, "tenure_baseline_min_company_stints": 10, "company_early_joiner_headcount_under": 50, "company_enrichment_reserve_micro_usd": 600000, "profile_refresh_not_found_retry_days": 90, "role_target_industry_candidate_limit": 100, "tenure_baseline_min_size_band_stints": 30, "market_hiring_slowdown_average_months": 6, "market_hiring_slowdown_strength_level": 1, "market_leadership_arrival_fade_months": 9, "profile_refresh_daily_limit_micro_usd": 10000000, "company_early_joiner_before_stage_rank": 5, "company_enrichment_not_found_retry_days": 90, "market_hiring_slowdown_min_drop_percent": 50, "role_study_reserve_micro_usd_per_result": 9000, "company_as_of_headcount_tolerance_months": 3, "company_enrichment_daily_limit_micro_usd": 40000000, "market_function_shrinking_min_gap_percent": 5, "market_function_shrinking_min_team_headcount": 10, "market_hiring_slowdown_min_average_open_jobs": 10, "market_function_shrinking_min_decline_percent": 15, "market_function_shrinking_high_decline_percent": 30}',
  'it is version 3 with its reason and settings');
select is(pg_temp.r('provena_web', $q$select door.outcome || '|' || coalesce(door.policy_json::text, '-')
  from private.load_talent_intelligence_policy(
    '00000000-0000-4000-8000-000000036111', '00000000-0000-4000-8000-000000036103') as door$q$),
  'actor_forbidden|-', 'a wrong auth user is forbidden');
select is(pg_temp.r('provena_web', $q$select door.outcome
  from private.load_talent_intelligence_policy(
    '00000000-0000-4000-8000-000000036112', '00000000-0000-4000-8000-000000036102') as door$q$),
  'actor_forbidden', 'a revoked Member is forbidden');

-- ---------------------------------------------------------------------------
-- Reserving
-- ---------------------------------------------------------------------------

-- A concurrency lane that ran before this suite leaves a day row and its reservations behind. Clear the
-- ledger, inside this transaction, so the stories start from a day with no row.
select pg_temp.x('delete from app.talent_intelligence_spend_reservations');
select pg_temp.x('delete from app.talent_intelligence_spend_days');

select is(pg_temp.reserve('', 'role_study', 1000000), 'invalid_request|-|-|-|false',
  'an empty key is invalid');
select is(pg_temp.reserve(pg_catalog.repeat('k', 201), 'role_study', 1000000),
  'invalid_request|-|-|-|false', 'a key of 201 characters is invalid');
select is(pg_temp.reserve('ti-361-bad', 'market_news', 1000000), 'invalid_request|-|-|-|false',
  'a purpose off the list is invalid');
select is(pg_temp.reserve('ti-361-bad', 'role_study', 0), 'invalid_request|-|-|-|false',
  'an amount of 0 is invalid');
select is(pg_temp.reserve('ti-361-bad', 'role_study', 1000000001), 'invalid_request|-|-|-|false',
  'an amount above 1e9 is invalid');
select is(pg_temp.r('provena_worker', $q$select door.outcome
  from private.reserve_talent_intelligence_spend(null, 'role_study', 1) as door$q$),
  'invalid_request', 'a null key is invalid');
select is(pg_temp.q('select count(*)::text from app.talent_intelligence_spend_days'), '0',
  'no invalid request created a day row');

select is(pg_temp.reserve('ti-361-a', 'company_enrichment', 20000000), 'admitted|20000000|30000000|30|false',
  'a first reservation is admitted with what is left and a 30 minute release');
select is(pg_temp.day_now(), '50000000|20000000|0',
  'the day row was created with the $50 cap and holds the reserve');
select is(pg_temp.q($q$select (day_row.policy_version_id = (select version_row.id
      from app.talent_intelligence_policy_versions as version_row
      where version_row.version_number = 3))::text
  from app.talent_intelligence_spend_days as day_row$q$), 'true',
  'the day pins the policy version in force when the day began, which is version 3');
select is(pg_temp.reserve('ti-361-a', 'company_enrichment', 20000000), 'admitted|20000000|30000000|30|true',
  'the same call again is admitted as a replay');
select is(pg_temp.rows_of('ti-361-a'), 1, 'and there is still one row for the key');
select is(pg_temp.day_now(), '50000000|20000000|0', 'and the hold was not taken twice');
select is(pg_temp.reserve('ti-361-a', 'company_enrichment', 20000001), 'idempotency_conflict|-|-|-|false',
  'the key with another amount is a conflict');
select is(pg_temp.reserve('ti-361-a', 'role_study', 20000000), 'idempotency_conflict|-|-|-|false',
  'the key with another purpose is a conflict');
select is(pg_temp.reserve('ti-361-b', 'role_study', 30000000), 'admitted|30000000|0|30|false',
  'a reservation that reaches the cap exactly is admitted');
select is(pg_temp.reserve('ti-361-c', 'profile_refresh', 1), 'cap_reached|-|0|-|false',
  'one micro-dollar more is refused with what is left');
select is(pg_temp.rows_of('ti-361-c'), 0, 'and nothing was written for it');
select is(pg_temp.day_now(), '50000000|50000000|0', 'the day still holds exactly the two reservations');
select is(pg_temp.reserve('ti-361-c', 'profile_refresh', 1), 'cap_reached|-|0|-|false',
  'a refused request is refused again, because the key holds nothing');

-- A direct write the table's own checks refuse.
select is(pg_temp.trap($q$insert into app.talent_intelligence_spend_reservations (
    spend_day_id, purpose, idempotency_key, reserved_micro_usd, release_after)
  select day_row.id, 'market_news', 'ti-361-x', 1, pg_catalog.transaction_timestamp() + interval '1 hour'
  from app.talent_intelligence_spend_days as day_row$q$),
  'talent_intelligence_spend_reservations_purpose_check', 'a purpose off the list is refused by the table');
select is(pg_temp.trap($q$insert into app.talent_intelligence_spend_reservations (
    spend_day_id, purpose, idempotency_key, reserved_micro_usd, release_after)
  select day_row.id, 'role_study', pg_catalog.repeat('k', 201), 1,
    pg_catalog.transaction_timestamp() + interval '1 hour'
  from app.talent_intelligence_spend_days as day_row$q$),
  'talent_intelligence_spend_reservations_key_check', 'a key of 201 characters is refused by the table');
select is(pg_temp.trap($q$insert into app.talent_intelligence_spend_reservations (
    spend_day_id, purpose, idempotency_key, reserved_micro_usd, release_after)
  select day_row.id, 'role_study', 'ti-361-x', 0, pg_catalog.transaction_timestamp() + interval '1 hour'
  from app.talent_intelligence_spend_days as day_row$q$),
  'talent_intelligence_spend_reservations_reserved_check', 'an amount of 0 is refused by the table');
select is(pg_temp.trap($q$insert into app.talent_intelligence_spend_reservations (
    spend_day_id, purpose, idempotency_key, reserved_micro_usd, release_after)
  select day_row.id, 'role_study', 'ti-361-a', 1, pg_catalog.transaction_timestamp() + interval '1 hour'
  from app.talent_intelligence_spend_days as day_row$q$),
  'talent_intelligence_spend_reservations_key_key', 'a second row for a key is refused by the table');
select is(pg_temp.trap($q$insert into app.talent_intelligence_spend_reservations (
    spend_day_id, purpose, idempotency_key, reserved_micro_usd, status, release_after)
  select day_row.id, 'role_study', 'ti-361-x', 1, 'settled',
    pg_catalog.transaction_timestamp() + interval '1 hour'
  from app.talent_intelligence_spend_days as day_row$q$),
  'talent_intelligence_spend_reservations_settlement_check',
  'a settled row with no settlement is refused by the table');
select is(pg_temp.trap($q$insert into app.talent_intelligence_spend_reservations (
    spend_day_id, purpose, idempotency_key, reserved_micro_usd, status, settled_micro_usd,
    cost_reported, settled_at, released_at, release_after)
  select day_row.id, 'role_study', 'ti-361-x', 1, 'not_sent', 5, true,
    pg_catalog.transaction_timestamp(), null, pg_catalog.transaction_timestamp() + interval '1 hour'
  from app.talent_intelligence_spend_days as day_row$q$),
  'talent_intelligence_spend_reservations_settlement_check',
  'a row that was not sent but cost money is refused by the table');
select is(pg_temp.trap($q$insert into app.talent_intelligence_spend_reservations (
    spend_day_id, purpose, idempotency_key, reserved_micro_usd, release_after)
  select day_row.id, 'role_study', 'ti-361-x', 1, pg_catalog.transaction_timestamp()
  from app.talent_intelligence_spend_days as day_row$q$),
  'talent_intelligence_spend_reservations_release_check',
  'a release time that is not after the reservation is refused by the table');

-- ---------------------------------------------------------------------------
-- Settling
-- ---------------------------------------------------------------------------

select is(pg_temp.settle('ti-361-a', 'paid', 1000), 'invalid_request', 'an outcome off the list is invalid');
select is(pg_temp.settle('ti-361-a', 'settled', -1), 'invalid_request', 'a negative cost is invalid');
select is(pg_temp.settle('ti-361-a', 'settled', 1000000001), 'invalid_request', 'a cost above 1e9 is invalid');
select is(pg_temp.settle('ti-361-a', 'not_sent', 5), 'invalid_request', 'a call never sent that cost money is invalid');
select is(pg_temp.r('provena_worker', pg_catalog.format($q$select door.outcome
  from private.settle_talent_intelligence_spend(%L, 'settled', 1, null) as door$q$,
  pg_temp.rid('ti-361-a'))),
  'invalid_request', 'a missing cost report flag is invalid');
select is(pg_temp.r('provena_worker', $q$select door.outcome
  from private.settle_talent_intelligence_spend(null, 'settled', 1, true) as door$q$),
  'invalid_request', 'a missing reservation is invalid');
select is(pg_temp.r('provena_worker', $q$select door.outcome
  from private.settle_talent_intelligence_spend(
    '00000000-0000-4000-8000-000000036177', 'settled', 1, true) as door$q$),
  'not_found', 'a reservation that does not exist is not found');
select is(pg_temp.day_now(), '50000000|50000000|0', 'nothing above changed the day');

select is(pg_temp.settle('ti-361-a', 'settled', 25000000), 'settled',
  'a call settles at its real cost, which may be more than its reserve');
select is(pg_temp.day_now(), '50000000|30000000|25000000',
  'the hold is freed and the cost is spent');
select is(pg_temp.settle('ti-361-a', 'settled', 1), 'unchanged', 'a second settle changes nothing');
select is(pg_temp.settle('ti-361-a', 'not_sent', 0), 'unchanged', 'nor does a not_sent after it');
select is(pg_temp.day_now(), '50000000|30000000|25000000', 'the day is as it was');
select is(pg_temp.reserve('ti-361-a', 'company_enrichment', 20000000), 'already_settled|20000000|0|30|true',
  'the key of a settled call is never admitted again');
select is(pg_temp.q($q$select reservation_row.settled_micro_usd || ':' || reservation_row.cost_reported
    || ':' || (reservation_row.settled_at is not null)::text || ':' || (reservation_row.released_at is null)::text
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.idempotency_key = 'ti-361-a'$q$), '25000000:true:true:true',
  'the reservation holds the cost, that it was reported and when it settled');
select is(pg_temp.settle('ti-361-b', 'not_sent', 0, false), 'not_sent',
  'a call that was never sent gives its hold back');
select is(pg_temp.day_now(), '50000000|0|25000000', 'and costs nothing');
select is(pg_temp.status_of('ti-361-b'), 'not_sent', 'its reservation says so');
select is(pg_temp.reserve('ti-361-b', 'role_study', 30000000), 'already_settled|30000000|25000000|30|true',
  'the key of a call that was never sent is not admitted again either');
select is(pg_temp.settle('ti-361-b', 'settled', 1000), 'unchanged',
  'a settle after not_sent changes nothing');

-- ---------------------------------------------------------------------------
-- A cap saved in the middle of the day starts the next day
-- ---------------------------------------------------------------------------

select is(pg_temp.save(3, '{"daily_cap_micro_usd": 40000000, "reservation_timeout_minutes": 45}',
    'a smaller cap and a longer wait') like 'changed|4|{daily_cap_micro_usd,reservation_timeout_minutes}|-', true,
  'a Member saves a smaller cap and a longer timeout');
select is(pg_temp.day_now(), '50000000|0|25000000', 'today''s row keeps the cap it was created with');
select is(pg_temp.reserve('ti-361-d', 'role_study', 10000000), 'admitted|10000000|15000000|45|false',
  'a reservation today is held against the $50 cap and released after the new 45 minute timeout');
select is(pg_temp.reserve('ti-361-e', 'profile_refresh', 4000000), 'admitted|4000000|11000000|45|false',
  'and a second one fits');

-- ---------------------------------------------------------------------------
-- Reading the spend: a stale hold is not counted
-- ---------------------------------------------------------------------------

-- Move the two holds into the past, as the table owner: d two hours stale, e one hour stale.
select pg_temp.x($q$update app.talent_intelligence_spend_reservations set
    reserved_at = pg_catalog.transaction_timestamp() - interval '3 hours',
    release_after = pg_catalog.transaction_timestamp() - interval '2 hours'
  where idempotency_key = 'ti-361-d'$q$);
select pg_temp.x($q$update app.talent_intelligence_spend_reservations set
    reserved_at = pg_catalog.transaction_timestamp() - interval '2 hours',
    release_after = pg_catalog.transaction_timestamp() - interval '1 hour'
  where idempotency_key = 'ti-361-e'$q$);
select is(pg_temp.day_now(), '50000000|14000000|25000000',
  'the day row still holds both until something releases them');
select is(pg_temp.r('provena_web', $q$select door.outcome from private.load_talent_intelligence_spend(
    '00000000-0000-4000-8000-000000036111', '00000000-0000-4000-8000-000000036103') as door$q$),
  'actor_forbidden', 'a wrong auth user cannot read the spend');
select is(pg_temp.r('provena_web', $q$select door.outcome from private.load_talent_intelligence_spend(
    '00000000-0000-4000-8000-000000036112', '00000000-0000-4000-8000-000000036102') as door$q$),
  'actor_forbidden', 'a revoked Member cannot read the spend');
select is(pg_temp.r('provena_web', $q$select door.spend_json ->> 'today' || '|'
    || (door.spend_json ->> 'capMicroUsd') || '|' || (door.spend_json ->> 'spentMicroUsd') || '|'
    || (door.spend_json ->> 'heldMicroUsd') || '|' || (door.spend_json ->> 'remainingMicroUsd')
  from private.load_talent_intelligence_spend(
    '00000000-0000-4000-8000-000000036111', '00000000-0000-4000-8000-000000036101') as door$q$),
  pg_temp.today()::text || '|50000000|25000000|0|25000000',
  'today''s spend leaves the stale holds out, so what is left is the cap less what was spent');

-- ---------------------------------------------------------------------------
-- Releasing
-- ---------------------------------------------------------------------------

select is(pg_temp.releases(0), 'invalid_request|-', 'a release limit of 0 is invalid');
select is(pg_temp.releases(1001), 'invalid_request|-', 'a release limit of 1001 is invalid');
select is(pg_temp.r('provena_worker', $q$select door.outcome from
  private.release_stale_talent_intelligence_reservations(null) as door$q$),
  'invalid_request', 'a missing release limit is invalid');
select is(pg_temp.day_now(), '50000000|14000000|25000000', 'a refused limit released nothing');
select is(pg_temp.releases(1), 'released|1', 'a limit of 1 releases the oldest stale hold');
select is(pg_temp.status_of('ti-361-d') || ':' || pg_temp.status_of('ti-361-e'), 'released:reserved',
  'it was the hold that went stale first');
select is(pg_temp.day_now(), '50000000|4000000|25000000', 'and its amount is freed');
select is(pg_temp.q($q$select (reservation_row.released_at = pg_catalog.transaction_timestamp())::text
    || ':' || (reservation_row.settled_at is null)::text || ':' || (reservation_row.settled_micro_usd is null)::text
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.idempotency_key = 'ti-361-d'$q$), 'true:true:true',
  'the released reservation says when, and holds no settlement');
select is(pg_temp.reserve('ti-361-d', 'role_study', 10000000), 'released|10000000|21000000|-120|true',
  'the key of a released hold answers released and is never admitted again');
select is(pg_temp.status_of('ti-361-d'), 'released', 'and it stays released');
select is(pg_temp.settle('ti-361-d', 'not_sent', 0), 'unchanged',
  'a not_sent for a released hold changes nothing');
select is(pg_temp.day_now(), '50000000|4000000|25000000', 'the day is as it was');
select is(pg_temp.settle('ti-361-d', 'settled', 9000000), 'late_settled',
  'a settle after the release charges the cost as late_settled');
select is(pg_temp.day_now(), '50000000|4000000|34000000',
  'it adds the cost to what was spent and leaves the held amount alone');
select is(pg_temp.q($q$select reservation_row.status || ':' || reservation_row.settled_micro_usd
    || ':' || (reservation_row.released_at is not null)::text || ':' || (reservation_row.settled_at is not null)::text
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.idempotency_key = 'ti-361-d'$q$), 'settled:9000000:true:true',
  'the reservation is settled and still shows it was released first');
select is(pg_temp.reserve('ti-361-d', 'role_study', 10000000), 'already_settled|10000000|12000000|-120|true',
  'and the key of a late settled call is never admitted again');
select is(pg_temp.settle('ti-361-d', 'settled', 1), 'unchanged', 'a second late settle changes nothing');

-- Lazy release: the next reserve of the day frees a stale hold itself, so a crashed worker's hold does
-- not keep a request out. Spent 34 and held 4 leave 12; a reserve of 16 fits only once e is released.
select is(pg_temp.reserve('ti-361-f', 'company_enrichment', 16000000), 'admitted|16000000|0|45|false',
  'a reserve releases the day''s stale hold first and then fits under the cap');
select is(pg_temp.status_of('ti-361-e'), 'released', 'the stale hold was released');
select is(pg_temp.day_now(), '50000000|16000000|34000000', 'the day holds only the new reservation');
select is(pg_temp.reserve('ti-361-e', 'profile_refresh', 4000000), 'released|4000000|0|-60|true',
  'the lazily released key answers released');
select is(pg_temp.reserve('ti-361-g', 'role_study', 1), 'cap_reached|-|0|-|false',
  'the day is full again');
select is(pg_temp.releases(10), 'released|0', 'the release door finds nothing stale and says so');
select is(pg_temp.day_now(), '50000000|16000000|34000000', 'and changes nothing');

-- ---------------------------------------------------------------------------
-- Reading the spend by day and purpose
-- ---------------------------------------------------------------------------

-- Day rows 29 and 30 days back, written as the table owner, and one settled row on the older.
select pg_temp.x($q$insert into app.talent_intelligence_spend_days (
    spend_date, policy_version_id, daily_cap_micro_usd, spent_micro_usd)
  values (pg_temp.today() - 29, '7a1e0000-0000-4000-8000-000000000001', 50000000, 7),
    (pg_temp.today() - 30, '7a1e0000-0000-4000-8000-000000000001', 50000000, 9)$q$);
select is(pg_temp.r('provena_web', $q$select door.spend_json::text
  from private.load_talent_intelligence_spend(
    '00000000-0000-4000-8000-000000036111', '00000000-0000-4000-8000-000000036101') as door$q$)::jsonb,
  pg_catalog.jsonb_build_object(
    'today', pg_temp.today(),
    'capMicroUsd', 50000000,
    'spentMicroUsd', 34000000,
    'heldMicroUsd', 16000000,
    'remainingMicroUsd', 0,
    'days', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'date', pg_temp.today(),
        'capMicroUsd', 50000000,
        'spentMicroUsd', 34000000,
        'purposes', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'purpose', 'company_enrichment', 'spentMicroUsd', 25000000, 'settledCount', 1),
          pg_catalog.jsonb_build_object(
            'purpose', 'role_study', 'spentMicroUsd', 9000000, 'settledCount', 1))),
      pg_catalog.jsonb_build_object(
        'date', pg_temp.today() - 29,
        'capMicroUsd', 50000000,
        'spentMicroUsd', 7,
        'purposes', '[]'::jsonb))),
  'the spend is today''s figures and the last 30 days newest first, by purpose over settled rows only, with day 30 left out');

-- With no row yet for today, the cap is the current policy's and nothing is spent or held.
select pg_temp.x($q$delete from app.talent_intelligence_spend_reservations$q$);
select pg_temp.x($q$delete from app.talent_intelligence_spend_days where spend_date = pg_temp.today()$q$);
select is(pg_temp.r('provena_web', $q$select (door.spend_json ->> 'capMicroUsd') || '|'
    || (door.spend_json ->> 'spentMicroUsd') || '|' || (door.spend_json ->> 'heldMicroUsd')
    || '|' || (door.spend_json ->> 'remainingMicroUsd')
  from private.load_talent_intelligence_spend(
    '00000000-0000-4000-8000-000000036111', '00000000-0000-4000-8000-000000036101') as door$q$),
  '40000000|0|0|40000000', 'before the day''s first reservation, today''s cap is the current policy''s');
select is(pg_temp.reserve('ti-361-h', 'role_study', 40000000), 'admitted|40000000|0|45|false',
  'and the day''s first reservation then takes that cap');
select is(pg_temp.day_now(), '40000000|40000000|0', 'which is copied onto its row');

-- ---------------------------------------------------------------------------
-- A replay of a key that outlived its hold is never admitted again
-- ---------------------------------------------------------------------------

select pg_temp.x('delete from app.talent_intelligence_spend_reservations');
select pg_temp.x('delete from app.talent_intelligence_spend_days');
select is(pg_temp.reserve('ti-361-s', 'company_enrichment', 5000000), 'admitted|5000000|35000000|45|false',
  'a reservation is admitted under a day that starts from the current policy''s cap');
select is(pg_temp.day_now(), '40000000|5000000|0', 'and holds its amount');
-- Nothing releases it: the caller is slow or crashed, and its release time passes.
select pg_temp.x($q$update app.talent_intelligence_spend_reservations set
    reserved_at = pg_catalog.transaction_timestamp() - interval '3 hours',
    release_after = pg_catalog.transaction_timestamp() - interval '2 hours'
  where idempotency_key = 'ti-361-s'$q$);
select is(pg_temp.status_of('ti-361-s'), 'reserved', 'the row is still reserved past its release time');
select is(pg_temp.reserve('ti-361-s', 'company_enrichment', 5000000), 'released|5000000|40000000|-120|true',
  'a replay releases it and answers released, not admitted');
select is(pg_temp.status_of('ti-361-s'), 'released', 'the row is released');
select is(pg_temp.day_now(), '40000000|0|0', 'and its hold is freed on the day');
select is(pg_temp.reserve('ti-361-s', 'company_enrichment', 5000000), 'released|5000000|40000000|-120|true',
  'a second replay answers released again');
select is(pg_temp.reserve('ti-361-t', 'company_enrichment', 40000000), 'admitted|40000000|0|45|false',
  'the freed room admits another call up to the cap');
select is(pg_temp.settle('ti-361-s', 'settled', 1000), 'late_settled',
  'the first call''s cost, if it was made, is charged as late_settled');
select is(pg_temp.day_now(), '40000000|40000000|1000',
  'which adds to spent and leaves the held figure alone');

-- ---------------------------------------------------------------------------
-- The tracker is untouched
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.market_refresh_runs), (select runs::integer from ti_tracker_before),
  'no market refresh day was written');
select is((select pg_catalog.count(*)::integer from app.market_refresh_spend_reservations),
  (select reservations::integer from ti_tracker_before), 'no market reservation was written');
select is((select policy_row.id from private.current_autonomous_sourcing_policy() as policy_row),
  (select policy_id from ti_tracker_before), 'the autonomous sourcing policy in force is the one it was');

select * from finish();
rollback;
