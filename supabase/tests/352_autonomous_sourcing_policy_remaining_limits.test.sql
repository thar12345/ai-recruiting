-- PRO-659. The remaining limits of the autonomous sourcing settings: low_approval_cycle_count, the number of
-- newest ended cycles that must all be low approval before the sweep pauses a Role, and the lower operator
-- limit of the learning examples, which the active learning prompt's output schema holds to 10 (the lines
-- setting caps a Role's whole list and keeps 50). The sweep's own scenarios (a policy that counts one cycle and one that counts three) are in suite 337,
-- beside the helpers that build a Role's cycles. This suite proves the column, the limits and their refusal
-- codes, the door, and that a change row written before the column existed still restores.
--
-- A statement of this suite is one transaction, so every policy version and change it writes is undone with it.
begin;
select plan(67);

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000035201');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000352' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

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
create function pg_temp.callj(p_role text, p_sql text) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute 'select pg_catalog.to_jsonb(answer) from (' || p_sql || ') as answer' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text),
  pg_temp.callj(text, text) to public;

create function pg_temp.door(p_expected integer, p_changes text, p_reason text,
  p_actor uuid default pg_temp.tid(11)) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select door.outcome || '|' || coalesce(door.version_number::text, '-')
      || '|' || coalesce(door.changed_keys::text, '-') || '|' || coalesce(door.roles_over_monthly_cap::text, '-')
      || '|' || coalesce(door.problems::text, '-')
    from private.set_autonomous_sourcing_policy(%L, %L, %L::jsonb, %L) as door$q$,
    p_actor, p_expected, p_changes, p_reason))
$function$;
create function pg_temp.problems(p_settings text, p_complete boolean default true) returns text
language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(problem.setting_key || ':' || problem.problem
      || ':' || coalesce(problem.minimum::text, '-') || ':' || coalesce(problem.maximum::text, '-'), ',')
    from private.autonomous_sourcing_policy_setting_problems(%L::jsonb, %L) with ordinality
      as problem(setting_key, problem, minimum, maximum, item_order)$q$, p_settings, p_complete)), 'none')
$function$;
create function pg_temp.over(p_changes text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select (private.autonomous_sourcing_policy_settings(policy_row)
      || %L::jsonb)::text from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1$q$, p_changes))
$function$;
create function pg_temp.changes_now() returns integer language sql as $function$
  select pg_temp.q('select count(*)::text from app.autonomous_sourcing_policy_changes')::integer
$function$;
create function pg_temp.versions_now() returns integer language sql as $function$
  select pg_temp.q('select count(*)::text from app.autonomous_sourcing_policy_versions')::integer
$function$;
create function pg_temp.audits_now() returns integer language sql as $function$
  select pg_temp.q($q$select count(*)::text from app.audit_events
    where action = 'autonomous_sourcing.policy_changed'
      and recorded_at = pg_catalog.transaction_timestamp()$q$)::integer
$function$;
create function pg_temp.current_text() returns text language sql as $function$
  select pg_temp.q($q$select current_policy.version_number || ':' || current_policy.origin
    from private.current_autonomous_sourcing_policy() as current_policy$q$)
$function$;
grant execute on function pg_temp.door(integer, text, text, uuid), pg_temp.problems(text, boolean),
  pg_temp.over(text), pg_temp.changes_now(), pg_temp.versions_now(), pg_temp.audits_now(),
  pg_temp.current_text() to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000035201',
   'remaining-active@example.test', 'Active Member', 'active', null);
reset role;

-- ---------------------------------------------------------------------------
-- The column, the ledger and the objects
-- ---------------------------------------------------------------------------

select is((select attribute_row.attname || ':' || type_row.typname || ':' || attribute_row.attnotnull::text
    || ':' || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_type as type_row on type_row.oid = attribute_row.atttypid
  left join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname = 'low_approval_cycle_count'),
  'low_approval_cycle_count:int2:true:2',
  'the policy has a not null smallint column that defaults to two cycles, so an insert that lists its own columns still works');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  61, 'the policy table has 61 columns, six that say which version it is and 55 settings');
select is((select constraint_row.conname || ':' || constraint_row.convalidated::text || ':'
    || pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and constraint_row.conname = 'autonomous_sourcing_policy_versions_low_approval_count_check'),
  'autonomous_sourcing_policy_versions_low_approval_count_check:true:'
  || 'CHECK (((low_approval_cycle_count >= 1) AND (low_approval_cycle_count <= 10)))',
  'a validated check holds it from 1 to 10');
select is((select pg_catalog.col_description(
    'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass, attribute_row.attnum) like 'PRO-659.%'
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname = 'low_approval_cycle_count'),
  true, 'the column carries a comment that names this ticket');
select is((select policy_row.version_number || ':' || policy_row.low_approval_cycle_count
  from app.autonomous_sourcing_policy_versions as policy_row), '1:2',
  'the seeded version reads two, as the sweep always counted, without a row being updated');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261124072003'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261124031110' and revision.revision <= '20261124072003'), 1,
  'and it is the only revision after the policy changes up to its own');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_changes), 0,
  'a fresh database holds no change row and the migration wrote none');

select is(pg_temp.q($q$select pg_catalog.string_agg(limits.setting_key || ':' || coalesce(limits.minimum::text, '-')
    || ':' || coalesce(limits.maximum::text, '-'), ',' order by limits.ordinal)
  from private.autonomous_sourcing_policy_limits() as limits where limits.ordinal <= 37$q$),
  'cycle_cap_micro_usd:1000000:1000000000,monthly_role_cap_micro_usd:1000000:10000000000,'
  || 'profiles_per_company:1:100,companies_per_cycle:1:50,reject_sample_percent:0:100,'
  || 'reject_sample_max:0:50,learning_lines_max:1:50,learning_examples_max:0:10,'
  || 'decision_batch_min:1:100,cycle_decided_percent:1:100,learning_decisions_max:10:500,'
  || 'company_drop_min_decisions:1:1000,company_drop_max_approval_percent:0:100,'
  || 'persona_rewrite_min_rejects:1:1000,persona_rewrite_share_percent:1:100,'
  || 'pause_queue_undecided_max:1:10000,pause_low_approval_max_percent:0:100,'
  || 'pause_low_approval_min_decisions:1:1000,role_brain_suggestion_min_disagreements:2:100,'
  || 'market_daily_cap_micro_usd:1000000:500000000,market_lookup_reserve_micro_usd:1000:1000000,'
  || 'market_news_reserve_micro_usd:10000:10000000,market_credit_price_micro_usd:10000:10000000,'
  || 'market_backfill_reserve_credits:1:100,market_top_companies:1:500,'
  || 'market_dormant_after_days:1:3650,market_backfill_daily_limit_micro_usd:1:500000000,'
  || 'market_signal_rules_json:-:-,market_news_industry_limit:0:100,'
  || 'market_news_lookback_days:1:730,market_news_dedupe_days:0:90,'
  || 'market_news_confirmations_per_task:0:20,market_targets_per_cycle:0:50,market_targets_max:0:500,'
  || 'market_fit_min_headcount:1:10000000,market_fit_headcount_max_age_days:1:365,'
  || 'low_approval_cycle_count:1:10',
  'the 37 limits are the 36 there were, with the learning examples lowered to 10, the learning lines left at 50, and the cycle count from 1 to 10');
select is(pg_temp.q($q$select pg_catalog.string_agg(limits.ordinal::text, ',' order by limits.ordinal)
  from private.autonomous_sourcing_policy_limits() as limits where limits.setting_key = 'low_approval_cycle_count'$q$),
  '37', 'the new setting is the last, in the table''s column order');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
    ('public')) as runtime_role(role_name)
  where proc_row.oid in (
      'private.autonomous_sourcing_policy_limits()'::pg_catalog.regprocedure,
      'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure)
    and pg_catalog.has_function_privilege(runtime_role.role_name, proc_row.oid, 'EXECUTE')),
  0, 'no role can run the limits or the advance state, as before');
select is((select proc_row.provolatile::text || ':' || proc_row.prosecdef::text || ':'
    || (proc_row.proconfig = array['search_path=""'])::text
  from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure),
  's:true:true', 'the advance state is still a stable security definer function with an empty search path');
select is((select pg_catalog.strpos(definition_text, 'limit 2') || ':' || pg_catalog.strpos(definition_text, 'low_total = 2')
    || ':' || pg_catalog.strpos(definition_text, 'low_count = 2')
  from (select pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure) as definition_text) as def),
  '0:0:0', 'the advance state holds no literal two');
select is((select (pg_catalog.length(def.definition_text) - pg_catalog.length(pg_catalog.replace(
      def.definition_text, 'policy_record.low_approval_cycle_count', '')))
    / pg_catalog.length('policy_record.low_approval_cycle_count')
  from (select pg_catalog.pg_get_functiondef(
    'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure) as definition_text) as def),
  3, 'it reads the count of the policy in force in its limit and in the two places it compares');
select is((select pg_catalog.obj_description(
    'private.autonomous_sourcing_advance_state(uuid)'::pg_catalog.regprocedure, 'pg_proc') like 'PRO-649, PRO-659, PRO-672, PRO-671.%'),
  true, 'its comment keeps its own tickets, and PRO-671 adds the band wait');
select is((select pg_catalog.obj_description(
    'private.autonomous_sourcing_policy_limits()'::pg_catalog.regprocedure, 'pg_proc') like 'PRO-659.%'),
  true, 'and the limits'' comment names this ticket');
select is((select pg_catalog.obj_description(
    'private.complete_autonomous_sourcing_learning_run(uuid, uuid, uuid, jsonb, jsonb, integer, integer, bigint, text)'::pg_catalog.regprocedure,
    'pg_proc') like 'PRO-647, PRO-659.%at least 3 decisions%active learning prompt%'),
  true, 'the learning completion door''s comment says why its minimum of 3 citations is not a setting');

-- ---------------------------------------------------------------------------
-- The limits and what they refuse
-- ---------------------------------------------------------------------------

select is(pg_temp.problems(pg_temp.over('{}')), 'none', 'the seeded settings have no problem');
select is(pg_temp.problems(pg_temp.over('{"learning_lines_max": 51}')),
  'learning_lines_max:above_maximum:1:50', 'fifty-one learning lines are above the 50 a Role''s whole list may hold');
select is(pg_temp.problems(pg_temp.over('{"learning_lines_max": 50}')), 'none',
  'fifty are accepted, the Members'' lines and the agent''s together');
select is(pg_temp.problems(pg_temp.over('{"learning_lines_max": 30}')), 'none',
  'so is 30, above the 15 lines the schema accepts from the agent in one run');
select is(pg_temp.problems(pg_temp.over('{"learning_lines_max": 1}')), 'none', 'and so is one');
select is(pg_temp.problems(pg_temp.over('{"learning_lines_max": 0}')),
  'learning_lines_max:below_minimum:1:50', 'none is below the minimum');
select is(pg_temp.problems(pg_temp.over('{"learning_examples_max": 11}')),
  'learning_examples_max:above_maximum:0:10', 'eleven examples are above the 10 the schema accepts');
select is(pg_temp.problems(pg_temp.over('{"learning_examples_max": 10}')), 'none', 'ten are accepted');
select is(pg_temp.problems(pg_temp.over('{"learning_examples_max": 0}')), 'none', 'and so is none');
select is(pg_temp.problems(pg_temp.over('{"learning_examples_max": -1}')),
  'learning_examples_max:below_minimum:0:10', 'a negative number is below the minimum');
select is(pg_temp.problems(pg_temp.over('{"learning_decisions_max": 500}')), 'none',
  'the decisions a run reads stay at 500, because the schema''s ref pattern reaches d999');
select is(pg_temp.problems(pg_temp.over('{"low_approval_cycle_count": 11}')),
  'low_approval_cycle_count:above_maximum:1:10', 'eleven cycles are above the maximum');
select is(pg_temp.problems(pg_temp.over('{"low_approval_cycle_count": 10}')), 'none', 'ten are accepted');
select is(pg_temp.problems(pg_temp.over('{"low_approval_cycle_count": 1}')), 'none', 'and so is one');
select is(pg_temp.problems(pg_temp.over('{"low_approval_cycle_count": 0}')),
  'low_approval_cycle_count:below_minimum:1:10', 'none would pause every Role at once, and is refused');
select is((select pg_catalog.string_agg(pg_temp.problems(pg_temp.over(pg_catalog.format(
      '{"low_approval_cycle_count": %s}', bad.bad_value))), '|' order by bad.item_order)
  from (values (1, '2.5'), (2, '"2"'), (3, 'null'), (4, 'true'), (5, '[2]')) as bad(item_order, bad_value)),
  'low_approval_cycle_count:not_an_integer:1:10|low_approval_cycle_count:not_an_integer:1:10|'
  || 'low_approval_cycle_count:not_an_integer:1:10|low_approval_cycle_count:not_an_integer:1:10|'
  || 'low_approval_cycle_count:not_an_integer:1:10',
  'a fraction, a string, a null, a boolean and an array are not a number of cycles');
select is(pg_temp.problems(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings(policy_row)
    - 'low_approval_cycle_count')::text from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1$q$)), 'low_approval_cycle_count:missing_setting:-:-',
  'a complete document that lacks the count is named');
select is(pg_temp.problems(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings(policy_row)
    - 'low_approval_cycle_count')::text from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1$q$), false), 'none',
  'and a snapshot written before the column existed, which lacks it, is valid');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions
    select version_row.* from app.autonomous_sourcing_policy_versions as base_row
    cross join lateral pg_catalog.jsonb_populate_record(base_row, pg_catalog.to_jsonb(base_row)
      || pg_catalog.jsonb_build_object('learning_examples_max', 50, 'id', %L::uuid, 'version_number', 99))
      as version_row where base_row.version_number = 1$q$, pg_temp.tid(801))), 'ok',
  'the column''s own check still allows 50 learning examples, so no stored row is narrowed');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions
    select version_row.* from app.autonomous_sourcing_policy_versions as base_row
    cross join lateral pg_catalog.jsonb_populate_record(base_row, pg_catalog.to_jsonb(base_row)
      || pg_catalog.jsonb_build_object('low_approval_cycle_count', 11, 'id', %L::uuid, 'version_number', 99))
      as version_row where base_row.version_number = 1$q$, pg_temp.tid(802))),
  'autonomous_sourcing_policy_versions_low_approval_count_check',
  'but the new column''s check refuses 11 cycles in a version row');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_versions
    select version_row.* from app.autonomous_sourcing_policy_versions as base_row
    cross join lateral pg_catalog.jsonb_populate_record(base_row, pg_catalog.to_jsonb(base_row)
      || pg_catalog.jsonb_build_object('low_approval_cycle_count', 0, 'id', %L::uuid, 'version_number', 99))
      as version_row where base_row.version_number = 1$q$, pg_temp.tid(803))),
  'autonomous_sourcing_policy_versions_low_approval_count_check', 'and 0');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
    values (%L, 2, 1, %L::jsonb, '{learning_examples_max}', 'Too many examples.', %L)$q$,
    pg_temp.tid(804), pg_temp.over('{"learning_examples_max": 11}'), pg_temp.tid(11))),
  'autonomous_sourcing_policy_changes_settings_check',
  'a change row with 11 learning examples is refused by the change table, which a restore checks again');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
    values (%L, 2, 1, %L::jsonb, '{low_approval_cycle_count}', 'Too many cycles.', %L)$q$,
    pg_temp.tid(805), pg_temp.over('{"low_approval_cycle_count": 11}'), pg_temp.tid(11))),
  'autonomous_sourcing_policy_changes_settings_check', 'and so is one with 11 cycles');

-- ---------------------------------------------------------------------------
-- A change row written before the column existed
-- ---------------------------------------------------------------------------

-- The snapshot of a change the previous migration's door wrote has 36 keys and no count.
create function pg_temp.older_snapshot(p_changes text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select ((private.autonomous_sourcing_policy_settings(policy_row)
      - 'low_approval_cycle_count') || %L::jsonb)::text
    from app.autonomous_sourcing_policy_versions as policy_row where policy_row.version_number = 1$q$, p_changes))
$function$;
grant execute on function pg_temp.older_snapshot(text) to public;
create function pg_temp.peek(p_write text, p_read text) returns text language plpgsql
as $function$
declare caller text := current_user; seen text;
begin
  set local role provena_migrator;
  begin
    execute p_write;
    execute p_read into seen;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return seen;
end
$function$;
grant execute on function pg_temp.peek(text, text) to public;

select is(pg_temp.older_snapshot('{"profiles_per_company": 20}')::jsonb ? 'low_approval_cycle_count', false,
  'the older snapshot has no key for the count');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_object_keys(pg_temp.older_snapshot('{}')::jsonb)), 54, 'it has the 36 keys the previous migration wrote and the 18 of the persona mode');
select is(pg_temp.peek(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
    values (%L, 2, 1, %L::jsonb, '{profiles_per_company}', 'Written by the previous door.', %L)$q$,
    pg_temp.tid(901), pg_temp.older_snapshot('{"profiles_per_company": 20}'), pg_temp.tid(11)),
  pg_catalog.format($q$select version_row.version_number || ':' || version_row.origin || ':'
      || version_row.low_approval_cycle_count || ':' || version_row.profiles_per_company
    from app.autonomous_sourcing_policy_versions as version_row where version_row.id = %L$q$, pg_temp.tid(901))),
  '2:operator:2:20',
  'an older change row is accepted by the table check and mirrored with the seeded count of two, whatever else it holds');
select is(pg_temp.peek(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
    values (%L, 2, 1, %L::jsonb, '{learning_lines_max}', 'Written by the previous door.', %L)$q$,
    pg_temp.tid(902), pg_temp.older_snapshot('{"learning_lines_max": 12}'), pg_temp.tid(11)),
  pg_catalog.format($q$select version_row.learning_lines_max || ':' || version_row.learning_examples_max || ':'
      || version_row.low_approval_cycle_count
    from app.autonomous_sourcing_policy_versions as version_row where version_row.id = %L$q$, pg_temp.tid(902))),
  '12:10:2', 'and one that holds a lowered learning limit keeps it');

-- A restore loads change rows with the foreign keys deferred: the trigger writes the version before the
-- commit-time check, also for a row that predates the column.
create function pg_temp.restore_state() returns text language plpgsql as $function$
declare caller text := current_user; outcome text;
begin
  set local role provena_migrator;
  alter table app.market_refresh_runs alter constraint market_refresh_runs_policy_fkey
    deferrable initially deferred;
  begin
    insert into app.market_refresh_runs (id, run_date, policy_version_id, daily_cap_micro_usd)
    values (pg_temp.tid(904), date '2000-01-01', pg_temp.tid(905), 50000000);
    insert into app.autonomous_sourcing_policy_changes (
      id, version_number, base_version_number, settings_json, changed_keys, change_reason,
      actor_member_id)
    values (pg_temp.tid(905), 2, 1, pg_temp.older_snapshot('{"profiles_per_company": 20}')::jsonb,
      '{profiles_per_company}', 'Restored.', pg_temp.tid(11));
    begin
      set constraints all immediate;
      outcome := 'committed';
    exception when others then
      outcome := sqlstate;
    end;
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
  end;
  alter table app.market_refresh_runs alter constraint market_refresh_runs_policy_fkey
    not deferrable initially immediate;
  execute pg_catalog.format('set local role %I', caller);
  return outcome;
end
$function$;
grant execute on function pg_temp.restore_state() to public;
select is(pg_temp.restore_state(), 'committed',
  'a market run that points at an older change row passes the commit-time check, because the trigger wrote the version');
select is(pg_temp.q($q$select (condeferrable::text || ':' || condeferred::text) from pg_catalog.pg_constraint
  where conname = 'market_refresh_runs_policy_fkey'$q$), 'false:false', 'and the key is as it was');
select is(pg_temp.current_text(), '1:migration', 'none of this left a version behind');

-- ---------------------------------------------------------------------------
-- The door
-- ---------------------------------------------------------------------------

select is(pg_temp.door(1, '{"low_approval_cycle_count": 3}', 'Count three low cycles before a pause.'),
  'changed|2|{low_approval_cycle_count}|0|-', 'a change of the cycle count inside its limits is made as version 2');
select is(pg_temp.changes_now() || ':' || pg_temp.versions_now() || ':' || pg_temp.audits_now(), '1:2:1',
  'it wrote one change row, one version row and one audit row');
select is(pg_temp.current_text(), '2:operator', 'the current policy is the new version');
select is(pg_temp.q($q$select version_row.low_approval_cycle_count || ':' || version_row.profiles_per_company
    || ':' || version_row.learning_lines_max
  from private.current_autonomous_sourcing_policy() as version_row$q$), '3:50:15',
  'it counts three cycles and keeps every other value');
select is(pg_temp.q($q$select version_row.low_approval_cycle_count::text
  from app.autonomous_sourcing_policy_versions as version_row where version_row.version_number = 1$q$), '2',
  'version 1 still counts two');
select is(pg_temp.q($q$select (private.autonomous_sourcing_policy_settings(version_row) = change_row.settings_json)::text
  from app.autonomous_sourcing_policy_changes as change_row
  join app.autonomous_sourcing_policy_versions as version_row on version_row.id = change_row.id$q$),
  'true', 'the change row''s snapshot, which holds all 55 settings, is the version''s settings');
select is(pg_temp.q($q$select (audit_row.before_json #>> '{settings,low_approval_cycle_count}') || ':'
    || (audit_row.after_json #>> '{settings,low_approval_cycle_count}') || ':'
    || (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(audit_row.after_json -> 'settings'))
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.policy_changed'
    and audit_row.recorded_at = pg_catalog.transaction_timestamp()$q$), '2:3:1',
  'the audit row holds the count before and after, and no other setting');
select is(pg_temp.door(1, '{"low_approval_cycle_count": 3}', 'Again.'), 'unchanged|2|{}|0|-',
  'the same count again is unchanged');
select is(pg_temp.door(2, '{"learning_lines_max": 51}', 'Too many lines.'),
  'invalid_request|-|-|-|[{"code": "above_maximum", "maximum": 50, "minimum": 1, "setting": "learning_lines_max"}]',
  'the door refuses 51 learning lines and names the limit of 50');
select is(pg_temp.door(2, '{"learning_examples_max": 11}', 'Too many examples.'),
  'invalid_request|-|-|-|[{"code": "above_maximum", "maximum": 10, "minimum": 0, "setting": "learning_examples_max"}]',
  'and 11 examples');
select is(pg_temp.door(2, '{"low_approval_cycle_count": 11}', 'Too many cycles.'),
  'invalid_request|-|-|-|[{"code": "above_maximum", "maximum": 10, "minimum": 1, "setting": "low_approval_cycle_count"}]',
  'and 11 cycles');
select is(pg_temp.door(2, '{"low_approval_cycle_count": 0}', 'No cycles.'),
  'invalid_request|-|-|-|[{"code": "below_minimum", "maximum": 10, "minimum": 1, "setting": "low_approval_cycle_count"}]',
  'and none');
select is(pg_temp.changes_now() || ':' || pg_temp.versions_now() || ':' || pg_temp.audits_now(), '1:2:1',
  'and nothing was written for any of them');
select is(pg_temp.door(1, '{"learning_lines_max": 14}', 'A stale version.'),
  'version_conflict|2|-|-|-', 'a stale expected version still conflicts');
select is(pg_temp.door(2, '{"learning_lines_max": 14, "learning_examples_max": 0, "low_approval_cycle_count": 10}',
    'The edge values.'),
  'changed|3|{learning_lines_max,learning_examples_max,low_approval_cycle_count}|0|-',
  'the edge values of all three are accepted together, as version 3');
select is(pg_temp.q($q$select version_row.learning_lines_max || ':' || version_row.learning_examples_max || ':'
    || version_row.low_approval_cycle_count
  from private.current_autonomous_sourcing_policy() as version_row$q$), '14:0:10', 'and are what the policy now says');
select is(pg_temp.q($q$select history.history_json -> 0 ->> 'changedKeys' || '|' || (history.history_json -> 0 -> 'before')::text
    || '|' || (history.history_json -> 0 -> 'after')::text
  from private.describe_autonomous_sourcing_policy(5) as history$q$),
  '["learning_lines_max", "learning_examples_max", "low_approval_cycle_count"]|'
  || '{"learning_lines_max": 15, "learning_examples_max": 10, "low_approval_cycle_count": 3}|'
  || '{"learning_lines_max": 14, "learning_examples_max": 0, "low_approval_cycle_count": 10}',
  'the history reads the three settings before and after');
select is((pg_temp.callj('provena_web', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_policy(%L, %L)', pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035201')) -> 'policy_json') #>> '{settings,low_approval_cycle_count}',
  '10', 'the web read of the settings carries the count');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_object_keys(pg_temp.callj('provena_web', pg_catalog.format(
    'select * from private.load_autonomous_sourcing_policy(%L, %L)', pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035201')) #> '{policy_json,settings}')), 55,
  'and holds all 55 settings');
select is((select pg_catalog.count(*)::integer
  from app.autonomous_sourcing_policy_versions as version_row
  where version_row.origin = 'operator' and not exists (
    select 1 from app.autonomous_sourcing_policy_changes as change_row
    where change_row.id = version_row.id)), 0, 'every operator version has its change row');

select * from finish();
rollback;
