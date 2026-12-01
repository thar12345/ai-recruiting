-- PRO-761. Tenure baselines: how long people usually stay at a tracked company in one team and in the
-- companies of one size band, as the median of completed employer stays with the number of stays behind it.
-- The median, the minimum and the fallback are TypeScript's; this suite proves what the database selects,
-- detects and stores: the objects and grants, the six policy columns and limits, the table checks, the span
-- rule held equal to the domain's by shared vectors, the size bands, the claim (who is due and why, the
-- histogram and its fingerprint, the exclusions), the write (every outcome and refusal, the compare-and-set
-- on the rule version), the read (company, size band, none, untracked), and that claim and read write
-- nothing. The suite makes no provider call and carries no person: the claim's answers name none.
--
-- The whole suite is one transaction, so every row it writes is undone with it.
begin;
select plan(208);

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130133901'
    and revision.minimum_runtime_revision = '20261130133859'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');

create temporary table tb_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into tb_objects (signature, runtime_role, volatility) values
  ('private.talent_company_size_band(integer)', null, 'i'),
  ('private.talent_company_size_band_is_known(text)', null, 'i'),
  ('private.tenure_baseline_span_months(date, text, date, text, boolean, date)', null, 'i'),
  ('private.claim_tenure_baseline_groups(date, integer, integer, text[])', 'provena_worker', 's'),
  ('private.write_tenure_baselines(integer, integer, jsonb)', 'provena_worker', 'v'),
  ('private.load_tenure_baselines(uuid[], text[])', 'provena_worker', 's');
grant select on tb_objects to public;

select is((select pg_catalog.count(*)::integer from tb_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null), 6,
  'the three helpers and the three doors exist');
select is((select pg_catalog.count(*)::integer from tb_objects as object_row
  join pg_catalog.pg_proc as proc_row on proc_row.oid = pg_catalog.to_regprocedure(object_row.signature)
  where proc_row.provolatile::text = object_row.volatility and proc_row.prosecdef
    and proc_row.proconfig = array['search_path=""']), 6,
  'each is security definer with an empty search path and the volatility it needs');
select is((select pg_catalog.count(*)::integer
  from tb_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name,
      pg_catalog.to_regprocedure(object_row.signature)::pg_catalog.oid, 'EXECUTE')
    is distinct from coalesce(runtime_role.role_name = object_row.runtime_role, false)), 0,
  'only the worker can run the doors and nothing else can run a helper');
select function_privs_are('private', 'claim_tenure_baseline_groups',
  array['date', 'integer', 'integer', 'text[]'], 'provena_worker', array['EXECUTE'],
  'the worker runtime can claim');
select function_privs_are('private', 'write_tenure_baselines', array['integer', 'integer', 'jsonb'],
  'provena_worker', array['EXECUTE'], 'the worker runtime can write');
select function_privs_are('private', 'load_tenure_baselines', array['uuid[]', 'text[]'],
  'provena_worker', array['EXECUTE'], 'the worker runtime can read');
select function_privs_are('private', 'load_tenure_baselines', array['uuid[]', 'text[]'],
  'provena_web', array[]::text[], 'the web runtime cannot read');
select function_privs_are('private', 'write_tenure_baselines', array['integer', 'integer', 'jsonb'],
  'provena_dataset_reader', array[]::text[], 'the dataset reader cannot write');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-761.%'), 6,
  'six functions carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'talent_intelligence_policy_limits'
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%PRO-761 added%'),
  1, 'the replaced limit body says what this ticket added');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proname like '%tenure%' or proc_row.proname like 'talent\_company\_size%')
    and (proc_row.prosrc like '%full\_name%' or proc_row.prosrc like '%employer\_name%')), 0,
  'no function of this ticket reads a person''s name or an employer''s');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000370' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.mo() returns date language sql as $function$
  select pg_catalog.date_trunc('month', pg_catalog.transaction_timestamp() at time zone 'UTC')::date
$function$;
create function pg_temp.cut() returns date language sql as $function$
  select (pg_temp.mo() - interval '6 years')::date
$function$;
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
create function pg_temp.wj(p_sql text) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_worker;
  execute 'select pg_catalog.to_jsonb(answer) from (' || p_sql || ') as answer' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
create function pg_temp.jj(p_sql text) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_web;
  execute 'select pg_catalog.to_jsonb(answer) from (' || p_sql || ') as answer' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it would have
-- succeeded, else the violated constraint or the SQLSTATE.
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
grant execute on function pg_temp.tid(integer), pg_temp.mo(), pg_temp.cut(), pg_temp.q(text),
  pg_temp.x(text), pg_temp.wj(text), pg_temp.jj(text), pg_temp.trap(text) to public;

-- The claim door as the worker: its answer as one row of json. The excluded keys are an array literal.
create function pg_temp.claim(p_limit integer default 500, p_rule integer default 1,
  p_excluded text default '{}', p_month date default pg_temp.mo()) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    'select * from private.claim_tenure_baseline_groups(%L::pg_catalog.date, %L::integer, %L::integer, %L::text[])',
    p_month, p_rule, p_limit, p_excluded))
$function$;
-- The keys of a claim with their reasons, in the order the claim gave them.
create function pg_temp.keys(p_answer jsonb) returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(
    pg_catalog.replace(group_row.value ->> 'key', pg_temp.tid(9001)::text, 'A') || '=' || (group_row.value ->> 'reason'),
    ',' order by group_row.position), '-')
  from pg_catalog.jsonb_array_elements(p_answer -> 'groups_json') with ordinality as group_row (value, position)
$function$;
create function pg_temp.group_of(p_answer jsonb, p_key text) returns jsonb language sql as $function$
  select group_row.value from pg_catalog.jsonb_array_elements(p_answer -> 'groups_json') as group_row (value)
  where group_row.value ->> 'key' = p_key
$function$;
-- The median of a histogram [[months, count], ...], the domain's rule, for building what the worker writes.
create function pg_temp.median(p_histogram jsonb) returns integer language sql as $function$
  with expanded as (
    select (entry.value ->> 0)::integer as months
    from pg_catalog.jsonb_array_elements(p_histogram) as entry (value),
      pg_catalog.generate_series(1, (entry.value ->> 1)::integer)),
  ordered as (
    select expanded_row.months, pg_catalog.row_number() over (order by expanded_row.months) as position,
      pg_catalog.count(*) over () as total
    from expanded as expanded_row)
  select pg_catalog.floor(pg_catalog.avg(ordered_row.months))::integer from ordered as ordered_row
  where ordered_row.position in ((ordered_row.total + 1) / 2, (ordered_row.total + 2) / 2)
$function$;
create function pg_temp.total(p_histogram jsonb) returns integer language sql as $function$
  select pg_catalog.sum((entry.value ->> 1)::integer)::integer
  from pg_catalog.jsonb_array_elements(p_histogram) as entry (value)
$function$;
-- What the worker writes for a claim: a delete for an empty group, else the status and median the domain
-- gives against the two minimums.
create function pg_temp.payload(p_claim jsonb, p_min_company integer default 10,
  p_min_band integer default 30) returns jsonb language sql as $function$
  select pg_catalog.jsonb_agg(
    case when group_row.value ->> 'reason' = 'empty' then
      pg_catalog.jsonb_build_object('key', group_row.value -> 'key', 'level', group_row.value -> 'level',
        'marketCompanyId', group_row.value -> 'marketCompanyId', 'sizeBand', group_row.value -> 'sizeBand',
        'functionKey', group_row.value -> 'functionKey', 'action', 'delete', 'status', null,
        'medianMonths', null, 'stintCount', null, 'fingerprint', null)
    else
      pg_catalog.jsonb_build_object('key', group_row.value -> 'key', 'level', group_row.value -> 'level',
        'marketCompanyId', group_row.value -> 'marketCompanyId', 'sizeBand', group_row.value -> 'sizeBand',
        'functionKey', group_row.value -> 'functionKey', 'action', 'upsert',
        'status', case when pg_temp.total(group_row.value -> 'histogram') >=
          case group_row.value ->> 'level' when 'company' then p_min_company else p_min_band end
          then 'usable' else 'insufficient' end,
        'medianMonths', case when pg_temp.total(group_row.value -> 'histogram') >=
          case group_row.value ->> 'level' when 'company' then p_min_company else p_min_band end
          then pg_temp.median(group_row.value -> 'histogram') end,
        'stintCount', pg_temp.total(group_row.value -> 'histogram'),
        'fingerprint', group_row.value -> 'fingerprint') end
    order by group_row.position)
  from pg_catalog.jsonb_array_elements(p_claim -> 'groups_json') with ordinality as group_row (value, position)
$function$;
create function pg_temp.write(p_rule integer, p_policy integer, p_payload jsonb) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    'select * from private.write_tenure_baselines(%L::integer, %L::integer, %L::jsonb)',
    p_rule, p_policy, p_payload))
$function$;
create function pg_temp.brief(p_answer jsonb) returns text language sql as $function$
  select (p_answer ->> 'outcome') || ':' || coalesce(p_answer ->> 'written', '-') || ':'
    || coalesce(p_answer ->> 'deleted', '-') || ':' || coalesce(p_answer ->> 'skipped_json', '-')
$function$;
create function pg_temp.pv() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.max(version_number)::text
    from app.talent_intelligence_policy_versions$q$)::integer
$function$;
-- A valid company element, for building refusals by overriding one key.
create function pg_temp.el(p_over jsonb default '{}'::jsonb) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'key', 'company:' || pg_temp.tid(9001)::text || ':engineering', 'level', 'company',
    'marketCompanyId', pg_temp.tid(9001), 'sizeBand', null, 'functionKey', 'engineering',
    'action', 'upsert', 'status', 'usable', 'medianMonths', 12, 'stintCount', 12,
    'fingerprint', pg_catalog.repeat('a', 32)) || p_over
$function$;
-- The table as one text, to prove a call changed nothing.
create function pg_temp.snap() returns text language sql as $function$
  select pg_temp.q($q$select coalesce(pg_catalog.md5(pg_catalog.string_agg(row_text, '|' order by row_text)), '-')
    from (select pg_catalog.concat_ws(',', level, market_company_id, size_band, function_key, status,
      median_months, stint_count, input_fingerprint, settings_digest, rule_version, policy_version,
      computed_on) as row_text
      from app.tenure_baselines) as snapshot_row$q$)
$function$;
create function pg_temp.rows() returns integer language sql as $function$
  select pg_temp.q('select pg_catalog.count(*)::text from app.tenure_baselines')::integer
$function$;
-- One baseline row as status/median/count/rule/policy, by key.
create function pg_temp.row_of(p_level text, p_company integer, p_band text, p_function text) returns text
language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select status || '/' || coalesce(median_months::text, '-')
    || '/' || stint_count || '/' || rule_version || '/' || policy_version
    from app.tenure_baselines where level = %L and market_company_id is not distinct from %L::uuid
      and size_band is not distinct from %L and function_key = %L$q$,
    p_level, case when p_company is null then null else pg_temp.tid(p_company)::text end,
    p_band, p_function)), '-')
$function$;
grant execute on function pg_temp.claim(integer, integer, text, date), pg_temp.keys(jsonb),
  pg_temp.group_of(jsonb, text), pg_temp.median(jsonb), pg_temp.total(jsonb),
  pg_temp.payload(jsonb, integer, integer), pg_temp.write(integer, integer, jsonb),
  pg_temp.brief(jsonb), pg_temp.pv(), pg_temp.el(jsonb), pg_temp.snap(), pg_temp.rows(),
  pg_temp.row_of(text, integer, text, text) to public;

-- ---------------------------------------------------------------------------
-- The policy columns and limits
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(attribute_row.attname::text || ':' || attribute_row.atttypid::pg_catalog.regtype::text
    || ':' || attribute_row.attnotnull::text || ':' || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid),
    ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and attribute_row.attname like 'tenure\_%'),
  'tenure_baseline_min_company_stints:smallint:true:10,'
  || 'tenure_baseline_min_size_band_stints:smallint:true:30,'
  || 'tenure_baseline_max_age_years:smallint:true:6,'
  || 'tenure_typical_from_percent:smallint:true:75,'
  || 'tenure_longer_from_percent:smallint:true:125,'
  || 'tenure_much_longer_from_percent:smallint:true:200',
  'the six columns are typed, not null and default to 10 and 30 stays, 6 years, and 75, 125 and 200 percent');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into app.talent_intelligence_policy_versions (version_number, origin, %I)
        values (900, 'migration', %s)$q$, attempt.column_name, attempt.value)),
    ',' order by attempt.label)
  from (values
    ('a_company_9', 'tenure_baseline_min_company_stints', '9'),
    ('b_company_1001', 'tenure_baseline_min_company_stints', '1001'),
    ('c_company_10', 'tenure_baseline_min_company_stints', '10'),
    ('d_company_1000', 'tenure_baseline_min_company_stints', '1000'),
    ('e_band_9', 'tenure_baseline_min_size_band_stints', '9'),
    ('f_band_10001', 'tenure_baseline_min_size_band_stints', '10001'),
    ('g_band_10', 'tenure_baseline_min_size_band_stints', '10'),
    ('h_band_10000', 'tenure_baseline_min_size_band_stints', '10000'),
    ('i_age_0', 'tenure_baseline_max_age_years', '0'),
    ('j_age_31', 'tenure_baseline_max_age_years', '31'),
    ('k_age_1', 'tenure_baseline_max_age_years', '1'),
    ('l_age_30', 'tenure_baseline_max_age_years', '30'),
    ('m_typical_0', 'tenure_typical_from_percent', '0'),
    ('n_typical_100', 'tenure_typical_from_percent', '100'),
    ('o_typical_1', 'tenure_typical_from_percent', '1'),
    ('p_typical_99', 'tenure_typical_from_percent', '99'),
    ('q_longer_100', 'tenure_longer_from_percent', '100'),
    ('r_longer_200', 'tenure_longer_from_percent', '200'),
    ('s_longer_101', 'tenure_longer_from_percent', '101'),
    ('t_longer_199', 'tenure_longer_from_percent', '199'),
    ('u_much_199', 'tenure_much_longer_from_percent', '199'),
    ('v_much_1001', 'tenure_much_longer_from_percent', '1001'),
    ('w_much_200', 'tenure_much_longer_from_percent', '200'),
    ('x_much_1000', 'tenure_much_longer_from_percent', '1000')) as attempt (label, column_name, value)),
  'a_company_9=talent_intelligence_policy_versions_tenure_min_company_check,'
  || 'b_company_1001=talent_intelligence_policy_versions_tenure_min_company_check,'
  || 'c_company_10=ok,d_company_1000=ok,'
  || 'e_band_9=talent_intelligence_policy_versions_tenure_min_band_check,'
  || 'f_band_10001=talent_intelligence_policy_versions_tenure_min_band_check,'
  || 'g_band_10=ok,h_band_10000=ok,'
  || 'i_age_0=talent_intelligence_policy_versions_tenure_max_age_check,'
  || 'j_age_31=talent_intelligence_policy_versions_tenure_max_age_check,'
  || 'k_age_1=ok,l_age_30=ok,'
  || 'm_typical_0=talent_intelligence_policy_versions_tenure_typical_check,'
  || 'n_typical_100=talent_intelligence_policy_versions_tenure_typical_check,'
  || 'o_typical_1=ok,p_typical_99=ok,'
  || 'q_longer_100=talent_intelligence_policy_versions_tenure_longer_check,'
  || 'r_longer_200=talent_intelligence_policy_versions_tenure_longer_check,'
  || 's_longer_101=ok,t_longer_199=ok,'
  || 'u_much_199=talent_intelligence_policy_versions_tenure_much_longer_check,'
  || 'v_much_1001=talent_intelligence_policy_versions_tenure_much_longer_check,'
  || 'w_much_200=ok,x_much_1000=ok',
  'each column is checked at both of its edges, so a Member can never set a minimum below 10 or cross the bands');
select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal || ':' || limit_row.setting_key || ':'
    || limit_row.minimum || ':' || limit_row.maximum, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal between 31 and 36$q$),
  '31:tenure_baseline_min_company_stints:10:1000,32:tenure_baseline_min_size_band_stints:10:10000,'
  || '33:tenure_baseline_max_age_years:1:30,34:tenure_typical_from_percent:1:99,'
  || '35:tenure_longer_from_percent:101:199,36:tenure_much_longer_from_percent:200:1000',
  'the six limits are rows 31 to 36, each equal to its column''s check');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal <= 36$q$), '36', 'thirty-six settings can be changed');
select is(pg_temp.q($q$select private.talent_intelligence_policy_settings(policy_row)::pg_catalog.jsonb
    ->> 'tenure_much_longer_from_percent'
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1$q$),
  '200', 'the settings document of a version carries the new keys');

-- ---------------------------------------------------------------------------
-- The span rule and the size bands, as the domain reads them
-- ---------------------------------------------------------------------------

create temporary table tb_vectors on commit drop as
select $vectors$
{
  "schemaVersion": 1,
  "spanMonths": [
    {
      "name": "a year from January to December",
      "span": {
        "startMonth": "2020-01-01",
        "startPrecision": "month",
        "endMonth": "2020-12-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2020-01-01",
      "expected": 12
    },
    {
      "name": "start and end in the same month",
      "span": {
        "startMonth": "2022-05-01",
        "startPrecision": "month",
        "endMonth": "2022-05-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2020-11-01",
      "expected": 1
    },
    {
      "name": "a current span never counts",
      "span": {
        "startMonth": "2022-05-01",
        "startPrecision": "month",
        "endMonth": null,
        "endPrecision": null,
        "isCurrent": true
      },
      "cutoffMonth": "2020-11-01",
      "expected": null
    },
    {
      "name": "a span with no end",
      "span": {
        "startMonth": "2022-05-01",
        "startPrecision": "month",
        "endMonth": null,
        "endPrecision": null,
        "isCurrent": false
      },
      "cutoffMonth": "2020-11-01",
      "expected": null
    },
    {
      "name": "a span with no start",
      "span": {
        "startMonth": null,
        "startPrecision": null,
        "endMonth": "2023-05-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2020-11-01",
      "expected": null
    },
    {
      "name": "a start known only to the year",
      "span": {
        "startMonth": "2021-01-01",
        "startPrecision": "year",
        "endMonth": "2022-06-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2020-11-01",
      "expected": null
    },
    {
      "name": "an end known only to the year",
      "span": {
        "startMonth": "2021-03-01",
        "startPrecision": "month",
        "endMonth": "2022-01-01",
        "endPrecision": "year",
        "isCurrent": false
      },
      "cutoffMonth": "2020-11-01",
      "expected": null
    },
    {
      "name": "an end before the start",
      "span": {
        "startMonth": "2022-06-01",
        "startPrecision": "month",
        "endMonth": "2022-05-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2020-11-01",
      "expected": null
    },
    {
      "name": "an end exactly at the cut-off month",
      "span": {
        "startMonth": "2019-11-01",
        "startPrecision": "month",
        "endMonth": "2020-11-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2020-11-01",
      "expected": 13
    },
    {
      "name": "an end one month before the cut-off month",
      "span": {
        "startMonth": "2019-10-01",
        "startPrecision": "month",
        "endMonth": "2020-10-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2020-11-01",
      "expected": null
    },
    {
      "name": "the longest stay of 1200 months",
      "span": {
        "startMonth": "2000-01-01",
        "startPrecision": "month",
        "endMonth": "2099-12-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2000-01-01",
      "expected": 1200
    },
    {
      "name": "one month over the longest stay",
      "span": {
        "startMonth": "2000-01-01",
        "startPrecision": "month",
        "endMonth": "2100-01-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2000-01-01",
      "expected": null
    },
    {
      "name": "across a year boundary",
      "span": {
        "startMonth": "2019-12-01",
        "startPrecision": "month",
        "endMonth": "2020-01-01",
        "endPrecision": "month",
        "isCurrent": false
      },
      "cutoffMonth": "2019-01-01",
      "expected": 2
    },
    {
      "name": "a current flag with an end still never counts",
      "span": {
        "startMonth": "2020-01-01",
        "startPrecision": "month",
        "endMonth": "2021-01-01",
        "endPrecision": "month",
        "isCurrent": true
      },
      "cutoffMonth": "2019-01-01",
      "expected": null
    }
  ]
}
$vectors$::jsonb as doc;
grant select on tb_vectors to public;

select is(pg_temp.q($q$select (pg_catalog.count(*) = 14
    and pg_catalog.count(*) filter (where private.tenure_baseline_span_months(
      (case_row.value #>> '{span,startMonth}')::date, case_row.value #>> '{span,startPrecision}',
      (case_row.value #>> '{span,endMonth}')::date, case_row.value #>> '{span,endPrecision}',
      (case_row.value #>> '{span,isCurrent}')::boolean, (case_row.value ->> 'cutoffMonth')::date)
      is not distinct from (case_row.value ->> 'expected')::integer) = pg_catalog.count(*))::text
  from tb_vectors, pg_catalog.jsonb_array_elements(tb_vectors.doc -> 'spanMonths') as case_row (value)$q$),
  'true', 'every shared span vector gives the same months in SQL as in TypeScript');
select is(pg_temp.q($q$select pg_catalog.string_agg(coalesce(private.talent_company_size_band(headcount), '-'),
    ',' order by position)
  from pg_catalog.unnest(array[0, 10, 11, 50, 51, 200, 201, 500, 501, 1000, 1001, 5000, 5001, 10000, 10001,
    null, -1]::integer[]) with ordinality as sample (headcount, position)$q$),
  'up_to_10,up_to_10,11_to_50,11_to_50,51_to_200,51_to_200,201_to_500,201_to_500,501_to_1000,501_to_1000,'
  || '1001_to_5000,1001_to_5000,5001_to_10000,5001_to_10000,over_10000,-,-',
  'a headcount falls in its band at both edges, and none or a negative one in no band');
select is(pg_temp.q($q$select pg_catalog.string_agg(private.talent_company_size_band_is_known(band)::text, ','
    order by position)
  from pg_catalog.unnest(array['up_to_10', '11_to_50', '51_to_200', '201_to_500', '501_to_1000',
    '1001_to_5000', '5001_to_10000', 'over_10000', 'huge', null]::text[]) with ordinality as sample (band, position)$q$),
  'true,true,true,true,true,true,true,true,false,false', 'exactly the eight bands are known');

-- ---------------------------------------------------------------------------
-- Fixtures: four tracked companies, and the people whose stays they hold
-- ---------------------------------------------------------------------------

select pg_temp.x($q$insert into app.market_companies (id, exa_company_id, name, entry_reason, latest_headcount)
  values (pg_temp.tid(9001), 'exa-370-a', 'Tenure Co A', 'role_target', 120),
    (pg_temp.tid(9002), 'exa-370-b', 'Tenure Co B', 'role_target', 80),
    (pg_temp.tid(9003), 'exa-370-c', 'Tenure Co C', 'role_target', null),
    (pg_temp.tid(9004), 'exa-370-d', 'Tenure Co D', 'role_target', 10)$q$);

create function pg_temp.profile() returns jsonb language sql as $function$
  select $json$
  {"schemaVersion": 4, "fullName": "PRIVATE_FULL_NAME", "headline": "PRIVATE_HEADLINE",
   "location": "PRIVATE_LOCATION", "currentCompanyName": "Acme Career", "currentTitle": "Staff Engineer",
   "schools": [], "collectionEvidence": {"employmentTruncated": false,
     "currentEmployment": {"omittedByLimitCount": 0, "receivedCount": 0, "invalidWithinLimitCount": 0},
     "pastEmployment": {"omittedByLimitCount": 0, "receivedCount": 0, "invalidWithinLimitCount": 0},
     "schools": {"omittedByLimitCount": 0, "receivedCount": 0, "invalidWithinLimitCount": 0}},
   "currentEmployment": [], "pastEmployment": []}
  $json$::jsonb
$function$;
-- A person with a current snapshot and a facts row of the given status and stint count.
create function pg_temp.person(p_n integer, p_status text default 'built', p_stints integer default 1)
returns void language plpgsql as $function$
begin
  insert into app.people (id, full_name) values (pg_temp.tid(p_n), 'PRIVATE_PERSON_NAME');
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, provider, full_name,
    profile_json, content_checksum, observed_at)
  values (pg_temp.tid(4000 + p_n), pg_temp.tid(p_n), 4, 'crust', 'PRIVATE_PERSON_NAME', pg_temp.profile(),
    'checksum-' || p_n::text, pg_catalog.now());
  update app.people set current_profile_snapshot_id = pg_temp.tid(4000 + p_n)
  where id = pg_temp.tid(p_n);
  insert into app.person_career_facts (person_id, profile_snapshot_id, provider, profile_schema_version,
    rule_version, figures_as_of, build_status, history_truncated, stint_count, employer_count)
  values (pg_temp.tid(p_n), pg_temp.tid(4000 + p_n), 'crust', 4, 1, pg_temp.mo(), p_status,
    case p_status when 'built' then false end,
    case p_status when 'built' then p_stints else 0 end,
    case p_status when 'built' then 1 else 0 end);
end
$function$;
-- One job of a person's span. The span columns default to the job's own dates.
create function pg_temp.job(p_person integer, p_ordinal integer, p_span integer, p_title_ordinal integer,
  p_company integer,
  p_function text, p_start date, p_end date, p_current boolean default false,
  p_start_precision text default 'month', p_end_precision text default 'month',
  p_span_start date default null, p_span_end date default null) returns void
language plpgsql as $function$
begin
  insert into app.person_employment_stints (person_id, ordinal, source, source_index, provider,
    employer_name, provider_company_id, market_company_id, link_status, link_kind, title, function_key,
    seniority_min, seniority_max, start_month, start_precision, end_month, end_precision, is_current,
    employer_span_ordinal, title_ordinal, span_start_month, span_start_precision, span_end_month,
    span_end_precision, span_is_current)
  values (pg_temp.tid(p_person), p_ordinal, case when p_current then 'current' else 'past' end,
    p_ordinal - 1, 'exa', 'PRIVATE_EMPLOYER', 'exa-370-' || coalesce(p_company::text, 'x'),
    case when p_company is null then null else pg_temp.tid(9000 + p_company) end,
    case when p_company is null then 'unlinked' else 'linked' end,
    case when p_company is null then null else 'exa_id' end, 'PRIVATE_TITLE', p_function,
    'unknown', 'unknown', p_start, p_start_precision, p_end,
    case when p_end is null then null else p_end_precision end, p_current,
    p_span, p_title_ordinal, coalesce(p_span_start, p_start), p_start_precision,
    case when p_current then null else coalesce(p_span_end, p_end) end,
    case when p_current or coalesce(p_span_end, p_end) is null then null else p_end_precision end, p_current);
end
$function$;
-- One person for each stay length: a completed span of that many months that began five years ago.
create function pg_temp.stays(p_first integer, p_company integer, p_function text, p_months integer[])
returns void language plpgsql as $function$
declare
  idx integer;
  begins date := (pg_temp.mo() - interval '5 years')::date;
begin
  for idx in 1 .. pg_catalog.cardinality(p_months) loop
    perform pg_temp.person(p_first + idx - 1);
    perform pg_temp.job(p_first + idx - 1, 1, 1, 1, p_company, p_function, begins,
      (begins + pg_catalog.make_interval(months => p_months[idx] - 1))::date);
  end loop;
end
$function$;
grant execute on function pg_temp.profile(), pg_temp.person(integer, text, integer),
  pg_temp.job(integer, integer, integer, integer, integer, text, date, date, boolean, text, text, date, date),
  pg_temp.stays(integer, integer, text, integer[]) to public;

set local role provena_migrator;

-- Company A engineering: twelve completed stays. The median of 12 and 14 is 13.
select pg_temp.stays(101, 1, 'engineering', array[6, 8, 8, 10, 12, 12, 14, 14, 16, 18, 20, 24]);
-- Company A sales: three one-job stays and a two-job stay (engineering, then sales) that counts as sales.
select pg_temp.stays(121, 1, 'sales', array[5, 9, 9]);
select pg_temp.person(131, 'built', 2);
select pg_temp.job(131, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '5 years')::date,
  (pg_temp.mo() - interval '5 years' + interval '6 months')::date, false, 'month', 'month',
  (pg_temp.mo() - interval '5 years')::date, (pg_temp.mo() - interval '5 years' + interval '14 months')::date);
select pg_temp.job(131, 2, 1, 2, 1, 'sales', (pg_temp.mo() - interval '5 years' + interval '7 months')::date,
  (pg_temp.mo() - interval '5 years' + interval '14 months')::date, false, 'month', 'month',
  (pg_temp.mo() - interval '5 years')::date, (pg_temp.mo() - interval '5 years' + interval '14 months')::date);
-- A two-job stay whose last job is unlinked: the first job's link does not count.
select pg_temp.person(132, 'built', 2);
select pg_temp.job(132, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '5 years')::date,
  (pg_temp.mo() - interval '5 years' + interval '4 months')::date, false, 'month', 'month',
  (pg_temp.mo() - interval '5 years')::date, (pg_temp.mo() - interval '5 years' + interval '10 months')::date);
select pg_temp.job(132, 2, 1, 2, null, 'engineering', (pg_temp.mo() - interval '5 years' + interval '5 months')::date,
  (pg_temp.mo() - interval '5 years' + interval '10 months')::date, false, 'month', 'month',
  (pg_temp.mo() - interval '5 years')::date, (pg_temp.mo() - interval '5 years' + interval '10 months')::date);
-- Company B engineering: twenty-five stays of a year. Company C (no headcount): fifteen of 20 months.
select pg_temp.stays(141, 2, 'engineering', pg_catalog.array_fill(12, array[25]));
select pg_temp.stays(171, 3, 'engineering', pg_catalog.array_fill(20, array[15]));
-- Stays that must not count, all at company A engineering.
select pg_temp.person(191); select pg_temp.job(191, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '2 years')::date, null, true);
select pg_temp.person(192); select pg_temp.job(192, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '3 years')::date, null, true);
select pg_temp.person(193); select pg_temp.job(193, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '4 years')::date, null, false);
select pg_temp.person(194);
select pg_temp.job(194, 1, 1, 1, 1, 'engineering', date_trunc('year', pg_temp.mo() - interval '5 years')::date,
  date_trunc('year', pg_temp.mo() - interval '3 years')::date, false, 'year', 'year');
select pg_temp.person(195);
select pg_temp.job(195, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '5 years')::date,
  date_trunc('year', pg_temp.mo() - interval '3 years')::date, false, 'month', 'year');
select pg_temp.person(196);
select pg_temp.job(196, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '9 years')::date,
  (pg_temp.mo() - interval '7 years')::date);
select pg_temp.person(197);
select pg_temp.job(197, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '9 years')::date,
  (pg_temp.mo() - interval '7 years 1 month')::date);
select pg_temp.person(198); select pg_temp.job(198, 1, 1, 1, null, 'engineering', (pg_temp.mo() - interval '4 years')::date, (pg_temp.mo() - interval '3 years')::date);
select pg_temp.person(199); select pg_temp.job(199, 1, 1, 1, 1, 'other', (pg_temp.mo() - interval '4 years')::date, (pg_temp.mo() - interval '3 years')::date);
select pg_temp.person(200); select pg_temp.job(200, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '4 years')::date, (pg_temp.mo() - interval '3 years')::date);
update app.people set merged_into_person_id = pg_temp.tid(101) where id = pg_temp.tid(200);
select pg_temp.person(201, 'unreadable');
select pg_temp.job(201, 1, 1, 1, 1, 'engineering', (pg_temp.mo() - interval '4 years')::date, (pg_temp.mo() - interval '3 years')::date);
-- Company D (a headcount of 10) design: a stay that ended exactly at the cut-off month counts, one that ended
-- a month before it does not.
select pg_temp.person(211);
select pg_temp.job(211, 1, 1, 1, 4, 'design', (pg_temp.cut() - interval '12 months')::date, pg_temp.cut());
select pg_temp.person(212);
select pg_temp.job(212, 1, 1, 1, 4, 'design', (pg_temp.cut() - interval '14 months')::date,
  (pg_temp.cut() - interval '1 month')::date);
reset role;

-- ---------------------------------------------------------------------------
-- The table checks
-- ---------------------------------------------------------------------------

create function pg_temp.row_sql(p_over jsonb default '{}'::jsonb) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.tenure_baselines
    select (jsonb_populate_record(null::app.tenure_baselines, %L::jsonb)).*$q$,
    pg_catalog.jsonb_build_object(
      'id', pg_catalog.gen_random_uuid(), 'level', 'company', 'market_company_id', pg_temp.tid(9001),
      'function_key', 'engineering', 'status', 'usable', 'median_months', 12, 'stint_count', 12,
      'input_fingerprint', pg_catalog.repeat('a', 32), 'settings_digest', pg_catalog.repeat('b', 32),
      'rule_version', 1, 'policy_version', 1,
      'computed_on', pg_temp.mo(), 'computed_at', pg_catalog.transaction_timestamp()) || p_over)
$function$;
grant execute on function pg_temp.row_sql(jsonb) to public;

select is(pg_temp.trap(pg_temp.row_sql()), 'ok', 'a well-formed company row is accepted');
select is(pg_temp.trap(pg_temp.row_sql('{"level": "size_band", "market_company_id": null,
  "size_band": "51_to_200"}')), 'ok', 'and a well-formed size band row');
select is(pg_temp.trap(pg_temp.row_sql('{"level": "team", "market_company_id": null}')), 'tenure_baselines_level_check',
  'an unknown level is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"market_company_id": null}')), 'tenure_baselines_company_level_check',
  'a company row without a company is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"level": "size_band", "size_band": "51_to_200"}')),
  'tenure_baselines_company_level_check', 'a size band row with a company is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"level": "size_band", "market_company_id": null}')),
  'tenure_baselines_band_level_check', 'a size band row without a band is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"size_band": "51_to_200"}')), 'tenure_baselines_band_level_check',
  'a company row with a band is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"level": "size_band", "market_company_id": null,
  "size_band": "huge"}')), 'tenure_baselines_band_check', 'an unknown size band is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"function_key": "other"}')), 'tenure_baselines_function_check',
  'the team other has no baseline');
select is(pg_temp.trap(pg_temp.row_sql('{"function_key": "data"}')), 'tenure_baselines_function_check',
  'and neither has a team outside the list');
select is(pg_temp.trap(pg_temp.row_sql('{"median_months": null}')), 'tenure_baselines_median_check',
  'a usable row without a median is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"status": "insufficient"}')), 'tenure_baselines_median_check',
  'an insufficient row with a median is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"status": "insufficient", "median_months": null, "stint_count": 3}')),
  'ok', 'an insufficient row holds no figure');
select is(pg_temp.trap(pg_temp.row_sql('{"status": "waiting", "median_months": null}')), 'tenure_baselines_status_check',
  'an unknown status is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"median_months": 0}')), 'tenure_baselines_median_range_check',
  'a median of 0 months is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"median_months": 1201}')), 'tenure_baselines_median_range_check',
  'and one above 1200');
select is(pg_temp.trap(pg_temp.row_sql('{"median_months": 1200}')), 'ok', 'the widest median is accepted');
select is(pg_temp.trap(pg_temp.row_sql('{"stint_count": 0}')), 'tenure_baselines_count_check',
  'a row with no stays is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"stint_count": 10000001}')), 'tenure_baselines_count_check',
  'and one above ten million');
select is(pg_temp.trap(pg_temp.row_sql('{"input_fingerprint": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}')),
  'tenure_baselines_fingerprint_check', 'a fingerprint that is not 32 lower-case hex digits is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"settings_digest": "XYZ"}')), 'tenure_baselines_digest_check',
  'a settings digest that is not 32 lower-case hex digits is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"rule_version": 0}')), 'tenure_baselines_rule_check',
  'a rule version of 0 is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"policy_version": 0}')), 'tenure_baselines_policy_check',
  'a policy version of 0 is refused');
select is(pg_temp.trap(pg_temp.row_sql('{"computed_on": "2026-10-31"}')), 'tenure_baselines_computed_on_check',
  'a day before the feature is refused');
select is(pg_temp.trap(pg_temp.row_sql() || ';' || pg_temp.row_sql()), 'tenure_baselines_company_key',
  'one row for a company and team');
select is(pg_temp.trap(pg_temp.row_sql('{"level": "size_band", "market_company_id": null,
  "size_band": "51_to_200"}') || ';' || pg_temp.row_sql('{"level": "size_band", "market_company_id": null,
  "size_band": "51_to_200"}')), 'tenure_baselines_size_band_key', 'and one for a size band and team');
create function pg_temp.cascade() returns text language plpgsql as $function$
declare caller text := current_user; remaining integer;
begin
  set local role provena_migrator;
  insert into app.market_companies (id, exa_company_id, name, entry_reason, latest_headcount)
  values (pg_temp.tid(9005), 'exa-370-e', 'Tenure Co E', 'role_target', 5);
  execute pg_temp.row_sql('{"market_company_id": "00000000-0000-4000-8000-000003709005"}');
  delete from app.market_companies where id = pg_temp.tid(9005);
  select pg_catalog.count(*)::integer into remaining from app.tenure_baselines
  where market_company_id = pg_temp.tid(9005);
  execute pg_catalog.format('set local role %I', caller);
  raise exception using errcode = 'PT998', message = remaining::text;
exception when sqlstate 'PT998' then
  return sqlerrm;
end
$function$;
grant execute on function pg_temp.cascade() to public;
select is(pg_temp.cascade(), '0', 'deleting a company deletes its baselines');
select is((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.tenure_baselines'::pg_catalog.regclass), true,
  'row-level security is enabled on the table');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy where policy.polrelid = 'app.tenure_baselines'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_dataset_reader'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
    ('public')) as runtime_role (role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege (privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.tenure_baselines',
    privilege.privilege_name)), 0, 'no runtime role and no dataset reader holds a table privilege');
select is(pg_catalog.has_table_privilege('provena_backup', 'app.tenure_baselines', 'select'), true,
  'the backup role can read the table');

-- ---------------------------------------------------------------------------
-- The claim: refusals
-- ---------------------------------------------------------------------------

select is(pg_temp.claim(0) ->> 'outcome', 'invalid_request', 'a limit of 0 is refused');
select is(pg_temp.claim(501) ->> 'outcome', 'invalid_request', 'a limit of 501 is refused');
select is(pg_temp.claim(500, 0) ->> 'outcome', 'invalid_request', 'a rule version of 0 is refused');
select is(pg_temp.claim(500, 32768) ->> 'outcome', 'invalid_request', 'and one above 32767');
select is(pg_temp.claim(500, 1, '{}', (pg_temp.mo() - interval '2 months')::date) ->> 'outcome',
  'invalid_request', 'a figures month two months back is refused');
select is(pg_temp.claim(500, 1, '{}', (pg_temp.mo() + interval '1 month')::date) ->> 'outcome',
  'invalid_request', 'and a month ahead');
select is(pg_temp.claim(500, 1, '{}', (pg_temp.mo() + 1)) ->> 'outcome', 'invalid_request',
  'and a day that is not the first of a month');
select is(pg_temp.claim(500, 1, '{}', (pg_temp.mo() - interval '1 month')::date) ->> 'outcome', 'claimed',
  'the previous month is accepted');
select is(pg_temp.wj('select * from private.claim_tenure_baseline_groups(null, 1, 10, array[]::text[])') ->> 'outcome',
  'invalid_request', 'a missing month is refused');
select is(pg_temp.wj(pg_catalog.format('select * from private.claim_tenure_baseline_groups(%L::date, 1, 10, null)',
  pg_temp.mo())) ->> 'outcome', 'invalid_request', 'a missing exclusion list is refused');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.claim_tenure_baseline_groups(%L::date, 1, 10,
  (select pg_catalog.array_agg('k' || n) from pg_catalog.generate_series(1, 5001) as n))$q$,
  pg_temp.mo())) ->> 'outcome', 'invalid_request', '5001 excluded keys are refused');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.claim_tenure_baseline_groups(%L::date, 1, 10,
  (select pg_catalog.array_agg('k' || n) from pg_catalog.generate_series(1, 5000) as n))$q$,
  pg_temp.mo())) ->> 'outcome', 'claimed', 'and 5000 are accepted');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.claim_tenure_baseline_groups(%L::date, 1, 10,
  array[array['a'], array['b']])$q$, pg_temp.mo())) ->> 'outcome', 'invalid_request',
  'a two dimensional exclusion list is refused');
select is(pg_temp.claim(500, 1, '{a,NULL}') ->> 'outcome', 'invalid_request',
  'and one with a null key');
select is((pg_temp.claim(0)) - 'outcome', '{"policy_version": null, "settings_json": null, "cutoff_month": null, "groups_json": null}'::jsonb,
  'a refused claim answers nothing else');

-- ---------------------------------------------------------------------------
-- The claim: what is due
-- ---------------------------------------------------------------------------

select is(pg_temp.rows(), 0, 'no baseline exists yet');
select is(pg_temp.keys(pg_temp.claim()),
  'company:A:engineering=missing,company:A:sales=missing,'
  || 'company:' || pg_temp.tid(9002)::text || ':engineering=missing,'
  || 'company:' || pg_temp.tid(9003)::text || ':engineering=missing,'
  || 'company:' || pg_temp.tid(9004)::text || ':design=missing,'
  || 'size_band:51_to_200:engineering=missing,size_band:51_to_200:sales=missing,'
  || 'size_band:up_to_10:design=missing',
  'the first claim lists exactly the groups of completed, recent, month-precise, linked, built, unmerged stays, none for other or for a company with no headcount in a band');
select is(pg_temp.claim() ->> 'outcome', 'claimed', 'and answers claimed');
select is(pg_temp.claim() -> 'settings_json',
  '{"maxAgeYears": 6, "minCompanyStints": 10, "minSizeBandStints": 30}'::jsonb, 'it carries the three run settings');
select is((pg_temp.claim() ->> 'policy_version')::integer, 1, 'and the policy version');
select is((pg_temp.claim() ->> 'cutoff_month')::date, pg_temp.cut(),
  'the cut-off month is the figures month less six years');
select is(pg_temp.group_of(pg_temp.claim(), 'company:' || pg_temp.tid(9001)::text || ':engineering') -> 'histogram',
  '[[6, 1], [8, 2], [10, 1], [12, 2], [14, 2], [16, 1], [18, 1], [20, 1], [24, 1]]'::jsonb,
  'company A engineering holds its twelve stays by length: no current, year-precise, old, unlinked, other, merged or unreadable stay, and not the two-job stay with an unlinked last job');
select is(pg_temp.group_of(pg_temp.claim(), 'company:' || pg_temp.tid(9001)::text || ':engineering') ->> 'fingerprint',
  pg_catalog.md5('[[6, 1], [8, 2], [10, 1], [12, 2], [14, 2], [16, 1], [18, 1], [20, 1], [24, 1]]'),
  'its fingerprint is the md5 of that histogram');
select is(pg_temp.group_of(pg_temp.claim(), 'company:' || pg_temp.tid(9001)::text || ':sales') -> 'histogram',
  '[[5, 1], [9, 2], [15, 1]]'::jsonb,
  'the two-job stay counts once, under the team and company of its last job');
select is(pg_temp.group_of(pg_temp.claim(), 'size_band:51_to_200:engineering') -> 'histogram',
  '[[6, 1], [8, 2], [10, 1], [12, 27], [14, 2], [16, 1], [18, 1], [20, 1], [24, 1]]'::jsonb,
  'a size band holds the stays of every company in it');
select is(pg_temp.group_of(pg_temp.claim(), 'company:' || pg_temp.tid(9004)::text || ':design') -> 'histogram',
  '[[13, 1]]'::jsonb, 'a stay that ended exactly at the cut-off month counts and one a month before does not');
select is(pg_temp.group_of(pg_temp.claim(), 'size_band:up_to_10:design') -> 'histogram',
  '[[13, 1]]'::jsonb, 'a company of ten people is in the first band');
select is(pg_temp.group_of(pg_temp.claim(), 'company:' || pg_temp.tid(9003)::text || ':engineering') ->> 'sizeBand',
  null::text, 'a company group names no band');
select is((select pg_catalog.string_agg(distinct key_row.key, ',' order by key_row.key)
  from pg_catalog.jsonb_array_elements(pg_temp.claim() -> 'groups_json') as group_row (value),
    pg_catalog.jsonb_object_keys(group_row.value) as key_row (key)),
  'fingerprint,functionKey,histogram,key,level,marketCompanyId,reason,sizeBand',
  'a group has exactly these eight keys');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.claim() -> 'groups_json') as group_row (value)
  where (group_row.value ->> 'level' = 'company') <> (group_row.value ->> 'marketCompanyId' is not null)
    or (group_row.value ->> 'level' = 'size_band') <> (group_row.value ->> 'sizeBand' is not null)), 0,
  'a company group names a company and no band, a band group a band and no company');
select is((select pg_catalog.count(*)::integer from app.people as person_row
  cross join (select pg_temp.claim()::text as answer) as claim_row
  where claim_row.answer like '%' || person_row.id::text || '%' or claim_row.answer like '%PRIVATE%'), 0,
  'the claim names no person, no profile text, no title and no employer');
select is(pg_temp.keys(pg_temp.claim(3)), 'company:A:engineering=missing,company:A:sales=missing,company:'
  || pg_temp.tid(9002)::text || ':engineering=missing', 'the limit cuts the list in key order');
select is(pg_temp.keys(pg_temp.claim(500, 1, '{company:' || pg_temp.tid(9001)::text || ':engineering}')),
  'company:A:sales=missing,company:' || pg_temp.tid(9002)::text || ':engineering=missing,company:'
  || pg_temp.tid(9003)::text || ':engineering=missing,company:' || pg_temp.tid(9004)::text
  || ':design=missing,size_band:51_to_200:engineering=missing,size_band:51_to_200:sales=missing,'
  || 'size_band:up_to_10:design=missing',
  'an excluded key is skipped');

-- ---------------------------------------------------------------------------
-- The write: each outcome
-- ---------------------------------------------------------------------------

create temporary table tb_first on commit drop as select pg_temp.claim() as answer;
grant select on tb_first to public;

select is(pg_temp.brief(pg_temp.write(1, 1, (select pg_temp.payload(answer) from tb_first))), 'written:8:0:[]',
  'writing the whole claim stores eight rows');
select is(pg_temp.row_of('company', 9001, null, 'engineering'), 'usable/13/12/1/1',
  'company A engineering is usable at 13 months from 12 stays');
select is(pg_temp.row_of('company', 9001, null, 'sales'), 'insufficient/-/4/1/1',
  'company A sales has four stays, so no median');
select is(pg_temp.row_of('company', 9002, null, 'engineering'), 'usable/12/25/1/1',
  'company B engineering is usable at a year from 25 stays');
select is(pg_temp.row_of('company', 9003, null, 'engineering'), 'usable/20/15/1/1',
  'company C engineering is usable at 20 months from 15 stays');
select is(pg_temp.row_of('company', 9004, null, 'design'), 'insufficient/-/1/1/1', 'company D design has one stay');
select is(pg_temp.row_of('size_band', null, '51_to_200', 'engineering'), 'usable/12/37/1/1',
  'the size band engineering is usable at a year from 37 stays');
select is(pg_temp.row_of('size_band', null, '51_to_200', 'sales'), 'insufficient/-/4/1/1',
  'the size band sales has four stays');
select is(pg_temp.row_of('size_band', null, 'up_to_10', 'design'), 'insufficient/-/1/1/1',
  'and the first band design one');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.tenure_baselines
  where computed_on = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$),
  '8', 'every row carries the day it was computed');
select is(pg_temp.claim() ->> 'outcome', 'empty', 'a second claim finds nothing due');
select is(pg_temp.keys(pg_temp.claim()), '-', 'and lists no group');
select is((pg_temp.claim() ->> 'cutoff_month')::date, pg_temp.cut(), 'an empty claim still carries the cut-off');
select is((pg_temp.claim() ->> 'policy_version')::integer, 1, 'and the policy version');

-- ---------------------------------------------------------------------------
-- The read
-- ---------------------------------------------------------------------------

create function pg_temp.load(p_ids uuid[], p_functions text[]) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format('select * from private.load_tenure_baselines(%L::uuid[], %L::text[])',
    p_ids, p_functions))
$function$;
create function pg_temp.item(p_answer jsonb, p_n integer, p_function text) returns jsonb language sql as $function$
  select item_row.value from pg_catalog.jsonb_array_elements(p_answer -> 'baselines_json') as item_row (value)
  where item_row.value ->> 'marketCompanyId' = pg_temp.tid(p_n)::text and item_row.value ->> 'functionKey' = p_function
$function$;
grant execute on function pg_temp.load(uuid[], text[]), pg_temp.item(jsonb, integer, text) to public;

create temporary table tb_before_reads on commit drop as select pg_temp.snap() as snapshot;
grant select on tb_before_reads to public;

select is(pg_temp.load(null, array['sales']) ->> 'outcome', 'invalid_request', 'a missing company list is refused');
select is(pg_temp.load(array[pg_temp.tid(9001)], null) ->> 'outcome', 'invalid_request',
  'and a missing team list');
select is(pg_temp.load(array[pg_temp.tid(9001), pg_temp.tid(9002)], array['sales']) ->> 'outcome',
  'invalid_request', 'lists of different lengths are refused');
select is(pg_temp.load('{}'::uuid[], '{}'::text[]) ->> 'outcome', 'invalid_request', 'no pairs are refused');
select is(pg_temp.load((select pg_catalog.array_agg(pg_temp.tid(9001)) from pg_catalog.generate_series(1, 1001)),
  (select pg_catalog.array_agg('sales'::text) from pg_catalog.generate_series(1, 1001))) ->> 'outcome',
  'invalid_request', '1001 pairs are refused');
select is(pg_temp.load((select pg_catalog.array_agg(pg_temp.tid(9001)) from pg_catalog.generate_series(1, 1000)),
  (select pg_catalog.array_agg('sales'::text) from pg_catalog.generate_series(1, 1000))) ->> 'outcome',
  'loaded', 'and 1000 are accepted');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.load_tenure_baselines(%L::uuid[],
  array[array['sales'], array['sales']])$q$, array[pg_temp.tid(9001), pg_temp.tid(9001)])) ->> 'outcome',
  'invalid_request', 'a two dimensional list is refused');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.load_tenure_baselines(
  array[%L::uuid, null::uuid], array['sales', 'sales'])$q$, pg_temp.tid(9001))) ->> 'outcome',
  'invalid_request', 'a null company is refused');
select is(pg_temp.load(array[pg_temp.tid(9001)], array['data']) ->> 'outcome', 'invalid_request',
  'a team outside the list is refused');
select is(pg_temp.load(array[pg_temp.tid(9001)], array[null]) ->> 'outcome', 'invalid_request',
  'and a null team');
select is((pg_temp.load(array[pg_temp.tid(9001)], array[null]) - 'outcome'),
  '{"policy_version": null, "settings_json": null, "baselines_json": null}'::jsonb, 'a refusal answers nothing else');

select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9001)], array['engineering']), 9001, 'engineering'),
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(9001), 'functionKey', 'engineering',
    'tracked', true, 'sizeBand', '51_to_200',
    'company', pg_catalog.jsonb_build_object('status', 'usable', 'medianMonths', 13, 'stintCount', 12,
      'computedOn', pg_temp.q($q$select pg_catalog.to_char(computed_on, 'YYYY-MM-DD')
        from app.tenure_baselines where level = 'company' and function_key = 'engineering'
          and market_company_id = pg_temp.tid(9001)$q$)),
    'sizeBandBaseline', pg_catalog.jsonb_build_object('status', 'usable', 'medianMonths', 12, 'stintCount', 37,
      'computedOn', pg_temp.q($q$select pg_catalog.to_char(computed_on, 'YYYY-MM-DD')
        from app.tenure_baselines where level = 'size_band' and function_key = 'engineering'
          and size_band = '51_to_200'$q$))),
  'company A engineering answers its own row and its band''s row, with exactly these keys');
select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9001)], array['sales']), 9001, 'sales') -> 'company',
  ('{"status": "insufficient", "medianMonths": null, "stintCount": 4, "computedOn": "'
  || pg_temp.q($q$select pg_catalog.to_char(computed_on, 'YYYY-MM-DD') from app.tenure_baselines
    where level = 'company' and function_key = 'sales'$q$) || '"}')::jsonb,
  'an insufficient row answers its count and no median');
select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9003)], array['engineering']), 9003, 'engineering')
    -> 'sizeBand', 'null'::jsonb, 'a company with no headcount has no band');
select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9003)], array['engineering']), 9003, 'engineering')
    -> 'sizeBandBaseline', 'null'::jsonb, 'and no band row');
select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9003)], array['engineering']), 9003, 'engineering')
    #>> '{company,medianMonths}', '20', 'but its own row');
select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9004)], array['engineering']), 9004, 'engineering')
    #>> '{company}', null::text, 'a team with no row at a company answers null');
select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9004)], array['engineering']), 9004, 'engineering')
    ->> 'sizeBand', 'up_to_10', 'and still names the company''s band');
select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9999)], array['engineering']), 9999, 'engineering'),
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(9999), 'functionKey', 'engineering',
    'tracked', false, 'sizeBand', null, 'company', null, 'sizeBandBaseline', null),
  'a company that is not tracked is untracked, with nothing');
select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9001)], array['other']), 9001, 'other'),
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.tid(9001), 'functionKey', 'other',
    'tracked', true, 'sizeBand', '51_to_200', 'company', null, 'sizeBandBaseline', null),
  'the team other is accepted and answers no row');
select is(pg_catalog.jsonb_array_length(pg_temp.load(
    array[pg_temp.tid(9001), pg_temp.tid(9001), pg_temp.tid(9002)], array['sales', 'sales', 'sales'])
  -> 'baselines_json'), 2, 'a repeated pair is answered once');
select is((select pg_catalog.string_agg(item_row.value ->> 'marketCompanyId' || '/' || (item_row.value ->> 'functionKey'),
    ',' order by item_row.position)
  from pg_catalog.jsonb_array_elements(pg_temp.load(
    array[pg_temp.tid(9002), pg_temp.tid(9001), pg_temp.tid(9001)], array['sales', 'sales', 'engineering'])
    -> 'baselines_json') with ordinality as item_row (value, position)),
  pg_temp.tid(9001)::text || '/engineering,' || pg_temp.tid(9001)::text || '/sales,'
  || pg_temp.tid(9002)::text || '/sales', 'the answers are ordered by company and team');
select is(pg_temp.load(array[pg_temp.tid(9001)], array['sales']) -> 'settings_json',
  '{"maxAgeYears": 6, "minCompanyStints": 10, "minSizeBandStints": 30, "typicalFromPercent": 75,
    "longerFromPercent": 125, "muchLongerFromPercent": 200}'::jsonb, 'the settings are the six defaults');
select is((pg_temp.load(array[pg_temp.tid(9001)], array['sales']) ->> 'policy_version')::integer, 1,
  'and the policy version');
select is(pg_temp.snap(), (select snapshot from tb_before_reads), 'claims and reads wrote nothing');

-- ---------------------------------------------------------------------------
-- Only changed pairs are due
-- ---------------------------------------------------------------------------

-- One more completed year at company B engineering.
select pg_temp.x($q$select pg_temp.stays(301, 2, 'engineering', array[12])$q$);
select is(pg_temp.keys(pg_temp.claim()),
  'company:' || pg_temp.tid(9002)::text || ':engineering=inputs_changed,size_band:51_to_200:engineering=inputs_changed',
  'one added stay makes exactly its company group and its size band group due');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_temp.payload(pg_temp.claim()))), 'written:2:0:[]',
  'they are written');
select is(pg_temp.row_of('company', 9002, null, 'engineering'), 'usable/12/26/1/1', 'company B now holds 26 stays');
select is(pg_temp.row_of('size_band', null, '51_to_200', 'engineering'), 'usable/12/38/1/1', 'and its band 38');
select is(pg_temp.claim() ->> 'outcome', 'empty', 'and nothing is due again');

-- Company A grows past 500 people: its team groups stay, but both bands change.
select pg_temp.x($q$update app.market_companies set latest_headcount = 600 where id = pg_temp.tid(9001)$q$);
select is(pg_temp.keys(pg_temp.claim()),
  'size_band:51_to_200:sales=empty,size_band:501_to_1000:engineering=missing,size_band:501_to_1000:sales=missing,'
  || 'size_band:51_to_200:engineering=inputs_changed',
  'a company that moves bands makes its company groups not due and both bands due: one band empties');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_temp.payload(pg_temp.claim()))), 'written:3:1:[]',
  'writing them stores three rows and deletes the emptied one');
select is(pg_temp.row_of('size_band', null, '51_to_200', 'sales'), '-', 'the emptied band has no row');
select is(pg_temp.row_of('size_band', null, '51_to_200', 'engineering'), 'insufficient/-/26/1/1',
  'the band A left holds only company B, below the thirty a band needs');
select is(pg_temp.row_of('size_band', null, '501_to_1000', 'engineering'), 'insufficient/-/12/1/1',
  'the band A joined holds its twelve stays, below the thirty a band needs');
select is(pg_temp.brief(pg_temp.write(1, 1, (
    select pg_catalog.jsonb_agg(pg_temp.el('{"key": "size_band:51_to_200:sales", "level": "size_band",
      "marketCompanyId": null, "sizeBand": "51_to_200", "functionKey": "sales", "action": "delete",
      "status": null, "medianMonths": null, "stintCount": null, "fingerprint": null}'::jsonb))))),
  'written:0:0:[]', 'replaying a delete counts nothing');
select pg_temp.x($q$update app.market_companies set latest_headcount = 120 where id = pg_temp.tid(9001)$q$);
select is(pg_temp.keys(pg_temp.claim()),
  'size_band:501_to_1000:engineering=empty,size_band:501_to_1000:sales=empty,'
  || 'size_band:51_to_200:sales=missing,size_band:51_to_200:engineering=inputs_changed',
  'moving back makes both bands due again');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_temp.payload(pg_temp.claim()))), 'written:2:2:[]',
  'and the rows return');

-- A redaction deletes a person's facts and stints.
select pg_temp.x($q$delete from app.person_career_facts where person_id = pg_temp.tid(101)$q$);
select is(pg_temp.keys(pg_temp.claim()),
  'company:A:engineering=inputs_changed,size_band:51_to_200:engineering=inputs_changed',
  'a redacted person changes exactly their company group and size band group');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_temp.payload(pg_temp.claim()))), 'written:2:0:[]', 'they are written');
select is(pg_temp.row_of('company', 9001, null, 'engineering'), 'usable/14/11/1/1',
  'company A engineering holds eleven stays and its median moved to 14');

-- ---------------------------------------------------------------------------
-- The write: refusals and the guards
-- ---------------------------------------------------------------------------

create temporary table tb_before_refusals on commit drop as select pg_temp.snap() as snapshot;
grant select on tb_before_refusals to public;

select is(pg_temp.brief(pg_temp.write(0, 1, pg_catalog.jsonb_build_array(pg_temp.el()))), 'invalid_request:-:-:-',
  'a rule version of 0 is refused');
select is(pg_temp.brief(pg_temp.write(1, 0, pg_catalog.jsonb_build_array(pg_temp.el()))), 'invalid_request:-:-:-',
  'a policy version of 0 is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, '[]'::jsonb)), 'invalid_request:-:-:-', 'an empty list is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, '{}'::jsonb)), 'invalid_request:-:-:-', 'an object is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, (select pg_catalog.jsonb_agg(pg_temp.el(pg_catalog.jsonb_build_object(
    'key', 'company:' || pg_temp.tid(9001)::text || ':engineering' || n))) from pg_catalog.generate_series(1, 501) as n))),
  'invalid_request:-:-:-', '501 elements are refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(), pg_temp.el()))),
  'invalid_request:-:-:-', 'a repeated key is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"extra": 1}')))),
  'invalid_request:-:-:-', 'an extra key is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el() - 'status'))),
  'invalid_request:-:-:-', 'and a missing key');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array('"company"'::jsonb))),
  'invalid_request:-:-:-', 'and an element that is not an object');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"key": "company:00000000-0000-4000-8000-000000000000:engineering"}')))), 'invalid_request:-:-:-',
  'a key that is not the one its company and team compose is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"level": "team"}')))),
  'invalid_request:-:-:-', 'an unknown level is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"marketCompanyId": "not-a-uuid"}')))),
  'invalid_request:-:-:-', 'a company id that is not an id is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"sizeBand": "51_to_200"}')))),
  'invalid_request:-:-:-', 'a company row that names a band is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"key": "size_band:huge:engineering", "level": "size_band", "marketCompanyId": null, "sizeBand": "huge"}')))),
  'invalid_request:-:-:-', 'an unknown band is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"key": "size_band:51_to_200:engineering", "level": "size_band", "sizeBand": "51_to_200"}')))),
  'invalid_request:-:-:-', 'a band row that names a company is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    pg_catalog.jsonb_build_object('key', 'company:' || pg_temp.tid(9001)::text || ':other', 'functionKey', 'other'))))),
  'invalid_request:-:-:-', 'the team other is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"action": "replace"}')))),
  'invalid_request:-:-:-', 'an unknown action is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"status": "waiting"}')))),
  'invalid_request:-:-:-', 'an unknown status is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"medianMonths": 0}')))),
  'invalid_request:-:-:-', 'a median of 0 is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"medianMonths": 12.5}')))),
  'invalid_request:-:-:-', 'and one that is not whole');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"medianMonths": 1201}')))),
  'invalid_request:-:-:-', 'and one above 1200');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"medianMonths": null}')))),
  'invalid_request:-:-:-', 'a usable row without a median is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"status": "insufficient", "stintCount": 4}')))), 'invalid_request:-:-:-',
  'an insufficient row with a median is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"stintCount": 0}')))),
  'invalid_request:-:-:-', 'a stint count of 0 is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"stintCount": "12"}')))),
  'invalid_request:-:-:-', 'and one written as text');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"fingerprint": "xyz"}')))),
  'invalid_request:-:-:-', 'a fingerprint that is not hex is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"action": "delete"}')))),
  'invalid_request:-:-:-', 'a delete that carries values is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"status": "usable", "medianMonths": 12, "stintCount": 9}')))), 'invalid_request:-:-:-',
  'a usable company row from 9 stays disagrees with the minimum of 10 and is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"status": "insufficient", "medianMonths": null, "stintCount": 10}')))), 'invalid_request:-:-:-',
  'an insufficient company row from 10 stays is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"key": "size_band:51_to_200:engineering", "level": "size_band", "marketCompanyId": null,
      "sizeBand": "51_to_200", "status": "usable", "medianMonths": 12, "stintCount": 29}')))),
  'invalid_request:-:-:-', 'a usable band row from 29 stays disagrees with the minimum of 30 and is refused');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(), pg_temp.el(
    '{"key": "company:00000000-0000-4000-8000-000000000000:engineering"}')))), 'invalid_request:-:-:-',
  'one bad element refuses the whole request');
select is(pg_temp.brief(pg_temp.write(1, 2, pg_catalog.jsonb_build_array(pg_temp.el()))), 'policy_changed:-:-:-',
  'a policy version that is not the current one writes nothing');
select is(pg_temp.snap(), (select snapshot from tb_before_refusals), 'no refusal changed a row');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    pg_catalog.jsonb_build_object('key', 'company:' || pg_temp.tid(9999)::text || ':engineering',
      'marketCompanyId', pg_temp.tid(9999), 'status', 'insufficient', 'medianMonths', null, 'stintCount', 3))))),
  'written:0:0:[{"key": "company:' || pg_temp.tid(9999)::text || ':engineering", "reason": "company_missing"}]',
  'a company that no longer exists is skipped and named');
select is(pg_temp.snap(), (select snapshot from tb_before_refusals), 'and nothing was stored for it');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"key": "size_band:over_10000:engineering", "level": "size_band", "marketCompanyId": null,
      "sizeBand": "over_10000", "status": "usable", "medianMonths": 20.0, "stintCount": 31.0}')))),
  'written:1:0:[]', 'a whole number written with a decimal point is stored, not a failure');
select is(pg_temp.row_of('size_band', null, 'over_10000', 'engineering'), 'usable/20/31/1/1',
  'as the whole number it is');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"key": "size_band:over_10000:engineering", "level": "size_band", "marketCompanyId": null,
      "sizeBand": "over_10000", "action": "delete", "status": null, "medianMonths": null,
      "stintCount": null, "fingerprint": null}')))),
  'written:0:1:[]', 'and a delete of a band row removes it');
select is(pg_temp.snap(), (select snapshot from tb_before_refusals), 'leaving the table as it was');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el('{"stintCount": 12.5}')))),
  'invalid_request:-:-:-', 'a count with a fraction is refused, not raised');

-- ---------------------------------------------------------------------------
-- A newer rule is never overwritten
-- ---------------------------------------------------------------------------

select is(pg_temp.keys(pg_temp.claim(500, 2)) like 'company:A:engineering=rule_changed,%', true,
  'a higher rule version makes the stored rows due');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.claim(500, 2) -> 'groups_json') as group_row (value)
  where group_row.value ->> 'reason' = 'rule_changed'), pg_temp.rows(), 'every stored row of them');
select is(pg_temp.brief(pg_temp.write(2, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"status": "insufficient", "medianMonths": null, "stintCount": 4}')))), 'written:1:0:[]',
  'a write under rule 2 replaces a row of rule 1');
select is(pg_temp.row_of('company', 9001, null, 'engineering'), 'insufficient/-/4/2/1', 'and stores its rule');
select is(pg_temp.keys(pg_temp.claim(500, 1)) like '%company:A:engineering%', false,
  'a row under a higher rule version is never due for a lower one');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el()))),
  'written:0:0:[{"key": "company:' || pg_temp.tid(9001)::text || ':engineering", "reason": "older_rule"}]',
  'a write under rule 1 skips it and names it');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"action": "delete", "status": null, "medianMonths": null, "stintCount": null, "fingerprint": null}')))),
  'written:0:0:[{"key": "company:' || pg_temp.tid(9001)::text || ':engineering", "reason": "older_rule"}]',
  'and so does a delete under rule 1');
select is(pg_temp.row_of('company', 9001, null, 'engineering'), 'insufficient/-/4/2/1', 'the row is unchanged');
select is(pg_temp.brief(pg_temp.write(2, 1, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"action": "delete", "status": null, "medianMonths": null, "stintCount": null, "fingerprint": null}')))),
  'written:0:1:[]', 'a delete under the same rule removes it');

-- ---------------------------------------------------------------------------
-- A new policy version makes every row due
-- ---------------------------------------------------------------------------

grant execute on function pg_temp.pv() to public;
create function pg_temp.save(p_changes text) returns text language sql as $function$
  select pg_temp.jj(pg_catalog.format(
    $q$select * from private.save_talent_intelligence_policy(%L, %L, %L, %L::jsonb, 'fixture', %L)$q$,
    pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', pg_temp.pv(), p_changes,
    pg_temp.tid(91))) ->> 'outcome'
$function$;
grant execute on function pg_temp.save(text) to public;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000037001');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000037001', 'tenure-active@example.test',
    'Active Member', 'active');
reset role;

select is(pg_temp.write(1, 1, (select pg_temp.payload(pg_temp.claim()))) ->> 'outcome', 'written',
  'the rows of the first story are restored under rule 1');
select is(pg_temp.claim() ->> 'outcome', 'empty', 'so nothing is due');
select is(pg_temp.save('{"tenure_baseline_min_company_stints": 5, "tenure_baseline_max_age_years": 1}'), 'invalid_request',
  'a minimum below 10 is refused by the save door');
select is(pg_temp.save('{"tenure_typical_from_percent": 100}'), 'invalid_request',
  'a typical percentage of 100 is refused');
select is(pg_temp.save('{"daily_cap_micro_usd": 40000000}'), 'changed', 'a Member changes an unrelated setting');
select is(pg_temp.claim() ->> 'outcome', 'empty', 'which makes no baseline due, whatever the new policy version');
select is(pg_temp.save('{"tenure_baseline_min_company_stints": 12}'), 'changed', 'a Member raises the company minimum');
select is(pg_temp.pv(), 3, 'it is version 3');
select is(pg_temp.claim() ->> 'policy_version', '3', 'the claim carries it');
select is((pg_temp.claim() -> 'settings_json' ->> 'minCompanyStints')::integer, 12, 'and the new minimum');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.claim() -> 'groups_json') as group_row (value)
  where group_row.value ->> 'reason' = 'policy_changed'), pg_temp.rows(),
  'every stored row is due for the new policy');
select is(pg_temp.brief(pg_temp.write(1, 1, pg_temp.payload(pg_temp.claim()))), 'policy_changed:-:-:-',
  'a write that names the old policy version stores nothing');
select is(pg_temp.brief(pg_temp.write(1, 3, pg_catalog.jsonb_build_array(pg_temp.el(
    '{"status": "usable", "medianMonths": 14, "stintCount": 11}')))), 'invalid_request:-:-:-',
  'and a usable status from 11 stays disagrees with the new minimum of 12');
select is(pg_temp.brief(pg_temp.write(1, 3, pg_temp.payload(pg_temp.claim(), 12, 30))),
  'written:' || pg_temp.rows() || ':0:[]', 'writing under the new version stores every row again');
select is(pg_temp.row_of('company', 9001, null, 'engineering'), 'insufficient/-/11/1/3',
  'company A engineering, at 11 stays, is now insufficient');
select is(pg_temp.row_of('company', 9002, null, 'engineering'), 'usable/12/26/1/3', 'and the others keep their figure');
select is(pg_temp.claim() ->> 'outcome', 'empty', 'and nothing is due');
select is(pg_temp.item(pg_temp.load(array[pg_temp.tid(9001)], array['engineering']), 9001, 'engineering') #>> '{company,status}',
  'insufficient', 'the read shows the new status');
select is((pg_temp.load(array[pg_temp.tid(9001)], array['engineering']) -> 'settings_json' ->> 'minCompanyStints')::integer,
  12, 'the new minimum');
select is((pg_temp.load(array[pg_temp.tid(9001)], array['engineering']) ->> 'policy_version')::integer, 3,
  'and the new policy version');

select * from finish();
rollback;
