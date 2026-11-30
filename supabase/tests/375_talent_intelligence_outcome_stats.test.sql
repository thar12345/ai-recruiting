-- PRO-768. What worked: the funnel of people through a search for one Role's kind of job, read from the outcome
-- record under the client's data-use rule. The objects and grants, app.talent_role_kinds and the two indexes,
-- the two policy settings and their limits, the vectors shared with the domain, then the doors on fixtures of
-- five clients (one opted in from the start, one opted out, one with no policy, one opted in six months ago,
-- one whose stamps say allowed but whose policy was corrected to denied) and the Roles of several kinds:
-- exactly which people count in each scope (both directions), the consent rule against
-- private.company_training_use_allowed_at, the nine steps and every grouping, the minimum sample, the window,
-- the reasons, said versus did, the kind doors, the Member doors, that no door takes a client or names a client,
-- a person or another client's Role, that the policy settings change the next read, and the time each door takes
-- over a generated volume of 150,000 events across 300 Roles of one kind.
--
-- Figures in the expectations were worked out from the fixture rows below by a calculation that shares no code
-- with the doors, and not read from them. The events are stored directly with the foreign keys and triggers of their tables off, as
-- suite 372 stores its rows, because the projection is PRO-766's and is tested there. The whole suite is one
-- transaction, so every row it writes is undone with it.
begin;
select plan(220);

create temporary table ot_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into ot_objects (signature, runtime_role, volatility) values
  ('private.talent_role_seniority_rank(text)', null, 'i'),
  ('private.talent_role_bands_overlap(text, text, text, text)', null, 'i'),
  ('private.outcome_step_rate_bp(integer, integer, integer)', null, 'i'),
  ('private.outcome_reason_code_group(text)', null, 'i'),
  ('private.outcome_stats_window_start(timestamp with time zone, integer)', null, 'i'),
  ('private.outcome_stats_role_scope(uuid)', null, 's'),
  ('private.outcome_stats_units(uuid, text, timestamp with time zone)', null, 's'),
  ('private.outcome_stats_header(uuid, text, timestamp with time zone)', null, 's'),
  ('private.outcome_stats_steps_json(integer[], integer)', null, 's'),
  ('private.outcome_funnel_json(uuid, text, text, timestamp with time zone)', null, 's'),
  ('private.company_outcomes_json(uuid, text, uuid[], timestamp with time zone)', null, 's'),
  ('private.reject_reasons_json(uuid, text, timestamp with time zone)', null, 's'),
  ('private.said_versus_did_json(uuid, timestamp with time zone)', null, 's'),
  ('private.load_outcome_funnel_for_role(uuid, text, text)', 'provena_worker', 's'),
  ('private.load_company_outcomes_for_role(uuid, text, uuid[])', 'provena_worker', 's'),
  ('private.load_reject_reasons_for_role(uuid, text)', 'provena_worker', 's'),
  ('private.load_client_said_versus_did(uuid)', 'provena_worker', 's'),
  ('private.load_talent_role_kind_inputs(integer)', 'provena_worker', 'v'),
  ('private.record_talent_role_kinds(jsonb)', 'provena_worker', 'v'),
  ('private.load_outcome_funnel_for_role_for_member(uuid, uuid, uuid, text, text)', 'provena_web', 's'),
  ('private.load_company_outcomes_for_role_for_member(uuid, uuid, uuid, text, uuid[])', 'provena_web', 's'),
  ('private.load_reject_reasons_for_role_for_member(uuid, uuid, uuid, text)', 'provena_web', 's'),
  ('private.load_client_said_versus_did_for_member(uuid, uuid, uuid)', 'provena_web', 's');
grant select on ot_objects to public;

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000037501'), ('00000000-0000-4000-8000-000000037502');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000375' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- A statement as the owner, as one text.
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
-- A statement as the owner that is always undone: ok when it would have succeeded, else the constraint or state.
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
-- A query as a runtime role, its one row as json.
create function pg_temp.asr(p_role text, p_sql text) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute 'select pg_catalog.to_jsonb(answer) from (' || p_sql || ') as answer' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
-- A query as a runtime role and whether it was refused.
create function pg_temp.refused(p_role text, p_sql text) returns boolean language plpgsql
as $function$
declare caller text := current_user; done boolean := false;
begin
  execute pg_catalog.format('set local role %I', p_role);
  begin
    execute p_sql;
  exception when insufficient_privilege then
    done := true;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return done;
end
$function$;
-- The answer of a worker door: outcome, and its json without the header's moving parts.
create function pg_temp.w(p_sql text) returns jsonb language sql as $function$
  select pg_temp.asr('provena_worker', p_sql)
$function$;
create function pg_temp.body(p_answer jsonb) returns jsonb language sql immutable as $function$
  select (p_answer -> 'stats_json') - 'header'
$function$;
create function pg_temp.head(p_answer jsonb) returns jsonb language sql immutable as $function$
  select ((p_answer -> 'stats_json' -> 'header') - 'asOf') - 'windowStart'
$function$;


-- ---------------------------------------------------------------------------
-- Objects, grants and tables
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from ot_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is null), 0,
  'every function of this ticket exists');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-768.%'), 23,
  'twenty-three functions carry a comment of this ticket');
select is((select pg_catalog.string_agg(object_row.signature || ' for ' || runtime_role.role_name, '; ')
  from ot_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_backup'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'execute')
    is distinct from coalesce(object_row.runtime_role = runtime_role.role_name, false)), null,
  'only the named runtime can execute each door and no one can execute a helper, the dataset reader included');
select is((select pg_catalog.string_agg(object_row.signature, '; ')
  from ot_objects as object_row
  join pg_catalog.pg_proc as proc_row on proc_row.oid = pg_catalog.to_regprocedure(object_row.signature)
  where proc_row.provolatile <> object_row.volatility::pg_catalog."char"
    or not proc_row.prosecdef or proc_row.proconfig is distinct from array['search_path=""']), null,
  'each is as volatile as it should be, a security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname, '; ')
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname like 'load\_%'
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-768.%'
    and exists (select 1 from pg_catalog.unnest(proc_row.proargnames) as argument_row(name)
      where argument_row.name like '%company%' and argument_row.name <> 'p_market_company_ids')), null,
  'no door takes a client: a caller cannot widen the scope');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-768.%'
    and (proc_row.prorettype::pg_catalog.regtype::text like 'app.%'
      or proc_row.proargtypes::pg_catalog.oid[] && (select pg_catalog.array_agg(type_row.oid)
        from pg_catalog.pg_type as type_row where type_row.typtype = 'e'))), 0,
  'no function names an enum type, so a later enum swap is not blocked');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosrc like '%app.outcome\_events%'
    and proc_row.proname not in ('outcome_stats_units', 'outcome_stats_header')
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-768.%'), 0,
  'only the one helper reads the outcome record, so the opt-in rule lives in one place');

select has_table('app', 'talent_role_kinds', 'the role kinds table exists');
select is((select pg_catalog.string_agg(attribute_row.attname::text || ':' || attribute_row.atttypid::pg_catalog.regtype::text
    || ':' || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.talent_role_kinds'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'role_id:uuid:true,function_key:text:true,seniority_min:text:true,seniority_max:text:true,recorded_at:timestamp with time zone:true,updated_at:timestamp with time zone:true',
  'the table holds a Role, a function, a seniority range and two times, and nothing that could hold a person');
select is((select class_row.relrowsecurity from pg_catalog.pg_class as class_row
  where class_row.oid = 'app.talent_role_kinds'::pg_catalog.regclass), true, 'row level security is enabled');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_dataset_reader'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public'))
    as runtime_role (role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger'))
    as privilege (privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.talent_role_kinds', privilege.privilege_name)), 0,
  'no runtime role and not the dataset reader holds a privilege on the table');
select is((select pg_catalog.array_agg(policy.polname::text) from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.talent_role_kinds'::pg_catalog.regclass), array['backup_select'],
  'only the backup read policy exists');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.talent_role_kinds', 'select'),
  'the backup role reads the table');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.contype = 'f'
    and 'app.talent_role_kinds'::pg_catalog.regclass in (constraint_row.conrelid, constraint_row.confrelid)), 0,
  'a page of kinds takes no key share lock on a Role, because the table has no foreign key');
-- the cursor the kind sweep keeps
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.talent_role_kind_cursors'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'walk,after_role_id,laps_completed,last_lap_completed_at,scanned_total,updated_at',
  'the cursor table holds a walk, a Role key, counts and times, and nothing that could hold a person');
select is((select pg_catalog.count(*)::integer from app.talent_role_kind_cursors
  where walk = 'kind_sweep' and after_role_id is null and laps_completed = 0 and scanned_total = 0), 1,
  'the migration seeds the one cursor row, at the start');
select is(pg_temp.trap($q$insert into app.talent_role_kind_cursors (walk) values ('other')$q$),
  'talent_role_kind_cursors_walk_check', 'the cursor table knows one walk');
select is((select pg_catalog.string_agg(class_row.relname::text || '=' || class_row.relrowsecurity::text || '=' || policy.polname::text, ',')
  from pg_catalog.pg_class as class_row
  join pg_catalog.pg_policy as policy on policy.polrelid = class_row.oid
  where class_row.oid = 'app.talent_role_kind_cursors'::pg_catalog.regclass),
  'talent_role_kind_cursors=true=backup_select', 'the cursor table has row level security and only the backup read policy');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_dataset_reader'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public'))
    as runtime_role (role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger'))
    as privilege (privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.talent_role_kind_cursors', privilege.privilege_name))
  + (case when pg_catalog.has_table_privilege('provena_backup', 'app.talent_role_kind_cursors', 'select') then 0 else 1 end), 0,
  'no runtime role and not the dataset reader holds a privilege on the cursor table, and the backup role reads it');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname)
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'talent_role_kinds'),
  'talent_role_kinds_function_idx,talent_role_kinds_pkey', 'the table has its key and the function index');
select is((select pg_catalog.pg_get_indexdef('app.outcome_events_role_unit_idx'::pg_catalog.regclass)),
  'CREATE INDEX outcome_events_role_unit_idx ON app.outcome_events USING btree (role_id, person_id, occurred_at) WHERE ((superseded_by_event_id IS NULL) AND (person_id IS NOT NULL))',
  'the Role index is partial on the current, attached events');
select is((select pg_catalog.pg_get_indexdef('app.outcome_events_company_policy_idx'::pg_catalog.regclass)),
  'CREATE INDEX outcome_events_company_policy_idx ON app.outcome_events USING btree (company_id, occurred_at) WHERE ((superseded_by_event_id IS NULL) AND (training_use = ''allowed''::text))',
  'the client index is partial on the current events stamped allowed');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.relnamespace = 'app'::pg_catalog.regnamespace and class_row.relkind = 'i'
    and class_row.relname like 'outcome\_events\_%'
    and class_row.relname <> 'outcome_events_role_projected_idx'), 7,
  'the outcome record has the three indexes of PRO-766, its unique key and primary key, and no more than these two, not counting the one a later ticket adds');

-- the policy settings
select is((select pg_catalog.string_agg(attribute_row.attname::text || ':' || attribute_row.atttypid::pg_catalog.regtype::text
    || ':' || attribute_row.attnotnull::text || ':' || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid),
    ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and attribute_row.attname like 'outcome\_stats\_%'),
  'outcome_stats_window_months:smallint:true:18,outcome_stats_minimum_sample:smallint:true:10',
  'the two columns are typed, not null and default to 18 months and 10 people');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into app.talent_intelligence_policy_versions (version_number, origin, %I)
        values (900, 'migration', %s)$q$, attempt.column_name, attempt.value)),
    ',' order by attempt.label)
  from (values
    ('a_window_0', 'outcome_stats_window_months', '0'),
    ('b_window_121', 'outcome_stats_window_months', '121'),
    ('c_window_1', 'outcome_stats_window_months', '1'),
    ('d_window_120', 'outcome_stats_window_months', '120'),
    ('e_sample_9', 'outcome_stats_minimum_sample', '9'),
    ('f_sample_10001', 'outcome_stats_minimum_sample', '10001'),
    ('g_sample_10', 'outcome_stats_minimum_sample', '10'),
    ('h_sample_10000', 'outcome_stats_minimum_sample', '10000')) as attempt (label, column_name, value)),
  'a_window_0=talent_intelligence_policy_versions_outcome_window_check,'
  || 'b_window_121=talent_intelligence_policy_versions_outcome_window_check,'
  || 'c_window_1=ok,d_window_120=ok,'
  || 'e_sample_9=talent_intelligence_policy_versions_outcome_sample_check,'
  || 'f_sample_10001=talent_intelligence_policy_versions_outcome_sample_check,'
  || 'g_sample_10=ok,h_sample_10000=ok',
  'the window is checked at both edges and no version can hold a minimum sample below 10');
select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal::text || ':' || limit_row.setting_key || ':'
    || limit_row.kind || ':' || limit_row.minimum::text || ':' || limit_row.maximum::text, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal between 52 and 53$q$),
  '52:outcome_stats_window_months:integer:3:60,53:outcome_stats_minimum_sample:integer:10:1000',
  'the limits end with the two settings of this ticket');
select is(pg_temp.q('select pg_catalog.count(*) from private.talent_intelligence_policy_limits() as limit_row where limit_row.ordinal <= 53'), '53',
  'the limits hold fifty-three settings up to this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and constraint_row.conname like 'talent\_intelligence\_policy\_versions\_outcome\_%'), 2,
  'two checks hold the two settings');
select is(pg_temp.q($q$select private.talent_intelligence_policy_settings(policy_row) ->> 'outcome_stats_window_months'
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1$q$), '18',
  'the seeded version reads 18 months');
select is(pg_temp.q($q$select private.talent_intelligence_policy_settings(policy_row) ->> 'outcome_stats_minimum_sample'
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1$q$), '10',
  'the seeded version reads a minimum sample of 10');


-- ---------------------------------------------------------------------------
-- Vectors shared with the domain's outcome-stats.test.ts (the literal equals outcome-stats.vectors.json,
-- which scripts/database/talent-intelligence-outcome-stats-vectors.test.ts checks)
-- ---------------------------------------------------------------------------

create temporary table ot_vectors (document jsonb not null) on commit drop;
grant select on ot_vectors to public;
insert into ot_vectors (document) values ($vectors$
{
  "rates": [
    {
      "continued": 0,
      "previousReached": 0,
      "minimumSample": 10,
      "expected": null
    },
    {
      "continued": 9,
      "previousReached": 9,
      "minimumSample": 10,
      "expected": null
    },
    {
      "continued": 10,
      "previousReached": 10,
      "minimumSample": 10,
      "expected": 10000
    },
    {
      "continued": 3,
      "previousReached": 10,
      "minimumSample": 10,
      "expected": 3000
    },
    {
      "continued": 0,
      "previousReached": 10,
      "minimumSample": 10,
      "expected": 0
    },
    {
      "continued": 1,
      "previousReached": 3,
      "minimumSample": 1,
      "expected": 3333
    },
    {
      "continued": 2,
      "previousReached": 3,
      "minimumSample": 1,
      "expected": 6666
    },
    {
      "continued": 7,
      "previousReached": 11,
      "minimumSample": 10,
      "expected": 6363
    },
    {
      "continued": 6,
      "previousReached": 6,
      "minimumSample": 10,
      "expected": null
    },
    {
      "continued": 0,
      "previousReached": 0,
      "minimumSample": 0,
      "expected": null
    }
  ],
  "overlaps": [
    {
      "a": {
        "min": "senior",
        "max": "lead"
      },
      "b": {
        "min": "lead",
        "max": "manager"
      },
      "expected": true
    },
    {
      "a": {
        "min": "junior",
        "max": "mid"
      },
      "b": {
        "min": "senior",
        "max": "lead"
      },
      "expected": false
    },
    {
      "a": {
        "min": "senior",
        "max": "senior"
      },
      "b": {
        "min": "senior",
        "max": "senior"
      },
      "expected": true
    },
    {
      "a": {
        "min": "junior",
        "max": "executive"
      },
      "b": {
        "min": "manager",
        "max": "manager"
      },
      "expected": true
    },
    {
      "a": {
        "min": "director",
        "max": "executive"
      },
      "b": {
        "min": "junior",
        "max": "manager"
      },
      "expected": false
    },
    {
      "a": {
        "min": "mid",
        "max": "senior"
      },
      "b": {
        "min": "senior",
        "max": "lead"
      },
      "expected": true
    }
  ],
  "reasonCodes": [
    {
      "code": "too_senior",
      "expected": "too_senior"
    },
    {
      "code": "brain:3f1e2d4c-0000-4000-8000-000000000001",
      "expected": "role_brain_item"
    },
    {
      "code": "brain:anything",
      "expected": "role_brain_item"
    },
    {
      "code": "3f1e2d4c-0000-4000-8000-000000000001",
      "expected": "role_brain_item"
    },
    {
      "code": "role_brain_anti_pattern",
      "expected": "role_brain_anti_pattern"
    },
    {
      "code": "already_known",
      "expected": "already_known"
    }
  ]
}
$vectors$::pg_catalog.jsonb);
select is(pg_temp.q($q$select pg_catalog.string_agg(vector.n::text, ',' order by vector.n)
  from ot_vectors as v
  cross join lateral pg_catalog.jsonb_array_elements(v.document -> 'rates') with ordinality as vector(value, n)
  where private.outcome_step_rate_bp((vector.value ->> 'continued')::integer,
      (vector.value ->> 'previousReached')::integer, (vector.value ->> 'minimumSample')::integer)
    is distinct from (vector.value ->> 'expected')::integer
    and (vector.value ->> 'continued')::integer <= (vector.value ->> 'previousReached')::integer$q$), null,
  'every rate vector gives the same answer in SQL as in TypeScript');
select is(pg_temp.q($q$select pg_catalog.string_agg(vector.n::text, ',' order by vector.n)
  from ot_vectors as v
  cross join lateral pg_catalog.jsonb_array_elements(v.document -> 'overlaps') with ordinality as vector(value, n)
  where private.talent_role_bands_overlap(vector.value -> 'a' ->> 'min', vector.value -> 'a' ->> 'max',
      vector.value -> 'b' ->> 'min', vector.value -> 'b' ->> 'max')
    is distinct from (vector.value ->> 'expected')::boolean$q$), null,
  'every overlap vector gives the same answer in SQL as in TypeScript');
select is(pg_temp.q($q$select pg_catalog.string_agg(vector.n::text, ',' order by vector.n)
  from ot_vectors as v
  cross join lateral pg_catalog.jsonb_array_elements(v.document -> 'reasonCodes') with ordinality as vector(value, n)
  where private.outcome_reason_code_group(vector.value ->> 'code')
    is distinct from (vector.value ->> 'expected')$q$), null,
  'every reason code vector gives the same answer in SQL as in TypeScript');
select is(pg_temp.q($q$select private.talent_role_bands_overlap('senior', 'unknown', 'senior', 'lead')::text$q$), 'false',
  'a level off the ladder never overlaps, and the answer is false, not null');
select is(pg_temp.q($q$select private.outcome_step_rate_bp(null, 10, 10)::text$q$), null, 'a missing count has no rate');


-- ---------------------------------------------------------------------------
-- Fixtures: two Members, seven Companies and their policies, Roles with their kinds, people, target companies
-- and the events
-- ---------------------------------------------------------------------------

reset role;
set local session_replication_role = replica;
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000003759200', '00000000-0000-4000-8000-000000037501', 'os-active@example.test', 'Active Member', 'active', null),
  ('00000000-0000-4000-8000-000003759201', '00000000-0000-4000-8000-000000037502', 'os-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());

insert into app.companies (id, name, slug, status, archived_at, created_by_member_id) values
  (pg_temp.tid(1), 'CLIENT_NAME_SENTINEL_A', 'os-co-a', 'active', null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(2), 'CLIENT_NAME_SENTINEL_B', 'os-co-b', 'active', null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(3), 'CLIENT_NAME_SENTINEL_C', 'os-co-c', 'active', null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(4), 'CLIENT_NAME_SENTINEL_D', 'os-co-d', 'active', null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(5), 'CLIENT_NAME_SENTINEL_F', 'os-co-f', 'active', null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(6), 'CLIENT_NAME_SENTINEL_E', 'os-co-e', 'active', null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(7), 'CLIENT_NAME_SENTINEL_S', 'os-co-s', 'active', null, '00000000-0000-4000-8000-000003759200');
insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at, created_by_member_id) values
  (pg_temp.tid(11), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_11', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(12), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_12', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(13), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_13', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(14), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_14', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(15), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_15', 'archived', 'America/Toronto', pg_catalog.now(), pg_catalog.now(), '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(16), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_16', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(17), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_17', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(18), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_18', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(21), pg_temp.tid(2), 'ROLE_TITLE_SENTINEL_21', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(22), pg_temp.tid(3), 'ROLE_TITLE_SENTINEL_22', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(23), pg_temp.tid(4), 'ROLE_TITLE_SENTINEL_23', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(24), pg_temp.tid(5), 'ROLE_TITLE_SENTINEL_24', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(25), pg_temp.tid(6), 'ROLE_TITLE_SENTINEL_25', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(31), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_31', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(32), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_32', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200');
insert into app.talent_role_kinds (role_id, function_key, seniority_min, seniority_max) values
  (pg_temp.tid(11), 'sales', 'senior', 'lead'),
  (pg_temp.tid(12), 'sales', 'mid', 'senior'),
  (pg_temp.tid(13), 'engineering', 'senior', 'senior'),
  (pg_temp.tid(14), 'sales', 'junior', 'junior'),
  (pg_temp.tid(15), 'sales', 'senior', 'senior'),
  (pg_temp.tid(16), 'sales', 'mid', 'mid'),
  (pg_temp.tid(18), 'other', 'junior', 'executive'),
  (pg_temp.tid(21), 'sales', 'senior', 'senior'),
  (pg_temp.tid(22), 'sales', 'lead', 'lead'),
  (pg_temp.tid(23), 'sales', 'senior', 'senior'),
  (pg_temp.tid(24), 'sales', 'senior', 'senior'),
  (pg_temp.tid(25), 'sales', 'junior', 'junior'),
  (pg_temp.tid(31), 'legal', 'lead', 'lead'),
  (pg_temp.tid(32), 'finance', 'lead', 'lead');
insert into app.people (id, full_name) values
  (pg_temp.tid(101), 'PERSON_NAME_SENTINEL_101'),
  (pg_temp.tid(102), 'PERSON_NAME_SENTINEL_102'),
  (pg_temp.tid(103), 'PERSON_NAME_SENTINEL_103'),
  (pg_temp.tid(104), 'PERSON_NAME_SENTINEL_104'),
  (pg_temp.tid(105), 'PERSON_NAME_SENTINEL_105'),
  (pg_temp.tid(106), 'PERSON_NAME_SENTINEL_106'),
  (pg_temp.tid(107), 'PERSON_NAME_SENTINEL_107'),
  (pg_temp.tid(108), 'PERSON_NAME_SENTINEL_108'),
  (pg_temp.tid(109), 'PERSON_NAME_SENTINEL_109'),
  (pg_temp.tid(110), 'PERSON_NAME_SENTINEL_110'),
  (pg_temp.tid(111), 'PERSON_NAME_SENTINEL_111'),
  (pg_temp.tid(112), 'PERSON_NAME_SENTINEL_112'),
  (pg_temp.tid(113), 'PERSON_NAME_SENTINEL_113'),
  (pg_temp.tid(115), 'PERSON_NAME_SENTINEL_115'),
  (pg_temp.tid(116), 'PERSON_NAME_SENTINEL_116'),
  (pg_temp.tid(117), 'PERSON_NAME_SENTINEL_117'),
  (pg_temp.tid(121), 'PERSON_NAME_SENTINEL_121'),
  (pg_temp.tid(122), 'PERSON_NAME_SENTINEL_122'),
  (pg_temp.tid(123), 'PERSON_NAME_SENTINEL_123'),
  (pg_temp.tid(125), 'PERSON_NAME_SENTINEL_125'),
  (pg_temp.tid(126), 'PERSON_NAME_SENTINEL_126'),
  (pg_temp.tid(131), 'PERSON_NAME_SENTINEL_131'),
  (pg_temp.tid(132), 'PERSON_NAME_SENTINEL_132'),
  (pg_temp.tid(133), 'PERSON_NAME_SENTINEL_133'),
  (pg_temp.tid(134), 'PERSON_NAME_SENTINEL_134'),
  (pg_temp.tid(140), 'PERSON_NAME_SENTINEL_140'),
  (pg_temp.tid(141), 'PERSON_NAME_SENTINEL_141'),
  (pg_temp.tid(142), 'PERSON_NAME_SENTINEL_142'),
  (pg_temp.tid(143), 'PERSON_NAME_SENTINEL_143'),
  (pg_temp.tid(144), 'PERSON_NAME_SENTINEL_144'),
  (pg_temp.tid(145), 'PERSON_NAME_SENTINEL_145'),
  (pg_temp.tid(146), 'PERSON_NAME_SENTINEL_146'),
  (pg_temp.tid(147), 'PERSON_NAME_SENTINEL_147'),
  (pg_temp.tid(201), 'PERSON_NAME_SENTINEL_201'),
  (pg_temp.tid(202), 'PERSON_NAME_SENTINEL_202'),
  (pg_temp.tid(203), 'PERSON_NAME_SENTINEL_203'),
  (pg_temp.tid(204), 'PERSON_NAME_SENTINEL_204'),
  (pg_temp.tid(205), 'PERSON_NAME_SENTINEL_205'),
  (pg_temp.tid(206), 'PERSON_NAME_SENTINEL_206'),
  (pg_temp.tid(207), 'PERSON_NAME_SENTINEL_207'),
  (pg_temp.tid(208), 'PERSON_NAME_SENTINEL_208'),
  (pg_temp.tid(209), 'PERSON_NAME_SENTINEL_209'),
  (pg_temp.tid(210), 'PERSON_NAME_SENTINEL_210'),
  (pg_temp.tid(211), 'PERSON_NAME_SENTINEL_211'),
  (pg_temp.tid(212), 'PERSON_NAME_SENTINEL_212'),
  (pg_temp.tid(1000), 'PERSON_NAME_SENTINEL_1000'),
  (pg_temp.tid(1001), 'PERSON_NAME_SENTINEL_1001'),
  (pg_temp.tid(1002), 'PERSON_NAME_SENTINEL_1002'),
  (pg_temp.tid(1003), 'PERSON_NAME_SENTINEL_1003'),
  (pg_temp.tid(1004), 'PERSON_NAME_SENTINEL_1004'),
  (pg_temp.tid(1005), 'PERSON_NAME_SENTINEL_1005'),
  (pg_temp.tid(1006), 'PERSON_NAME_SENTINEL_1006'),
  (pg_temp.tid(1007), 'PERSON_NAME_SENTINEL_1007'),
  (pg_temp.tid(1008), 'PERSON_NAME_SENTINEL_1008'),
  (pg_temp.tid(1009), 'PERSON_NAME_SENTINEL_1009'),
  (pg_temp.tid(1010), 'PERSON_NAME_SENTINEL_1010'),
  (pg_temp.tid(1011), 'PERSON_NAME_SENTINEL_1011'),
  (pg_temp.tid(1012), 'PERSON_NAME_SENTINEL_1012'),
  (pg_temp.tid(1013), 'PERSON_NAME_SENTINEL_1013'),
  (pg_temp.tid(1014), 'PERSON_NAME_SENTINEL_1014'),
  (pg_temp.tid(1015), 'PERSON_NAME_SENTINEL_1015'),
  (pg_temp.tid(1016), 'PERSON_NAME_SENTINEL_1016'),
  (pg_temp.tid(1017), 'PERSON_NAME_SENTINEL_1017'),
  (pg_temp.tid(1018), 'PERSON_NAME_SENTINEL_1018'),
  (pg_temp.tid(1019), 'PERSON_NAME_SENTINEL_1019'),
  (pg_temp.tid(1020), 'PERSON_NAME_SENTINEL_1020'),
  (pg_temp.tid(1021), 'PERSON_NAME_SENTINEL_1021'),
  (pg_temp.tid(1022), 'PERSON_NAME_SENTINEL_1022'),
  (pg_temp.tid(1023), 'PERSON_NAME_SENTINEL_1023'),
  (pg_temp.tid(1024), 'PERSON_NAME_SENTINEL_1024'),
  (pg_temp.tid(1200), 'PERSON_NAME_SENTINEL_1200'),
  (pg_temp.tid(1201), 'PERSON_NAME_SENTINEL_1201'),
  (pg_temp.tid(1202), 'PERSON_NAME_SENTINEL_1202'),
  (pg_temp.tid(1203), 'PERSON_NAME_SENTINEL_1203'),
  (pg_temp.tid(1204), 'PERSON_NAME_SENTINEL_1204'),
  (pg_temp.tid(1205), 'PERSON_NAME_SENTINEL_1205'),
  (pg_temp.tid(1206), 'PERSON_NAME_SENTINEL_1206'),
  (pg_temp.tid(1207), 'PERSON_NAME_SENTINEL_1207'),
  (pg_temp.tid(1208), 'PERSON_NAME_SENTINEL_1208'),
  (pg_temp.tid(1209), 'PERSON_NAME_SENTINEL_1209'),
  (pg_temp.tid(1210), 'PERSON_NAME_SENTINEL_1210'),
  (pg_temp.tid(1211), 'PERSON_NAME_SENTINEL_1211'),
  (pg_temp.tid(1212), 'PERSON_NAME_SENTINEL_1212'),
  (pg_temp.tid(1213), 'PERSON_NAME_SENTINEL_1213'),
  (pg_temp.tid(1214), 'PERSON_NAME_SENTINEL_1214'),
  (pg_temp.tid(1215), 'PERSON_NAME_SENTINEL_1215'),
  (pg_temp.tid(1216), 'PERSON_NAME_SENTINEL_1216'),
  (pg_temp.tid(1217), 'PERSON_NAME_SENTINEL_1217'),
  (pg_temp.tid(1218), 'PERSON_NAME_SENTINEL_1218'),
  (pg_temp.tid(1219), 'PERSON_NAME_SENTINEL_1219'),
  (pg_temp.tid(1220), 'PERSON_NAME_SENTINEL_1220'),
  (pg_temp.tid(1221), 'PERSON_NAME_SENTINEL_1221'),
  (pg_temp.tid(1222), 'PERSON_NAME_SENTINEL_1222'),
  (pg_temp.tid(1223), 'PERSON_NAME_SENTINEL_1223'),
  (pg_temp.tid(1224), 'PERSON_NAME_SENTINEL_1224'),
  (pg_temp.tid(1225), 'PERSON_NAME_SENTINEL_1225'),
  (pg_temp.tid(1226), 'PERSON_NAME_SENTINEL_1226'),
  (pg_temp.tid(1227), 'PERSON_NAME_SENTINEL_1227'),
  (pg_temp.tid(1228), 'PERSON_NAME_SENTINEL_1228'),
  (pg_temp.tid(1229), 'PERSON_NAME_SENTINEL_1229'),
  (pg_temp.tid(1230), 'PERSON_NAME_SENTINEL_1230'),
  (pg_temp.tid(1231), 'PERSON_NAME_SENTINEL_1231'),
  (pg_temp.tid(1232), 'PERSON_NAME_SENTINEL_1232'),
  (pg_temp.tid(1233), 'PERSON_NAME_SENTINEL_1233'),
  (pg_temp.tid(1234), 'PERSON_NAME_SENTINEL_1234'),
  (pg_temp.tid(1235), 'PERSON_NAME_SENTINEL_1235'),
  (pg_temp.tid(1236), 'PERSON_NAME_SENTINEL_1236'),
  (pg_temp.tid(1237), 'PERSON_NAME_SENTINEL_1237'),
  (pg_temp.tid(1238), 'PERSON_NAME_SENTINEL_1238'),
  (pg_temp.tid(1239), 'PERSON_NAME_SENTINEL_1239'),
  (pg_temp.tid(1240), 'PERSON_NAME_SENTINEL_1240'),
  (pg_temp.tid(1241), 'PERSON_NAME_SENTINEL_1241'),
  (pg_temp.tid(1242), 'PERSON_NAME_SENTINEL_1242'),
  (pg_temp.tid(1243), 'PERSON_NAME_SENTINEL_1243'),
  (pg_temp.tid(1244), 'PERSON_NAME_SENTINEL_1244'),
  (pg_temp.tid(1245), 'PERSON_NAME_SENTINEL_1245'),
  (pg_temp.tid(1246), 'PERSON_NAME_SENTINEL_1246'),
  (pg_temp.tid(1247), 'PERSON_NAME_SENTINEL_1247'),
  (pg_temp.tid(1248), 'PERSON_NAME_SENTINEL_1248'),
  (pg_temp.tid(1249), 'PERSON_NAME_SENTINEL_1249'),
  (pg_temp.tid(1250), 'PERSON_NAME_SENTINEL_1250'),
  (pg_temp.tid(1251), 'PERSON_NAME_SENTINEL_1251'),
  (pg_temp.tid(1252), 'PERSON_NAME_SENTINEL_1252'),
  (pg_temp.tid(1253), 'PERSON_NAME_SENTINEL_1253'),
  (pg_temp.tid(1254), 'PERSON_NAME_SENTINEL_1254'),
  (pg_temp.tid(1255), 'PERSON_NAME_SENTINEL_1255'),
  (pg_temp.tid(1256), 'PERSON_NAME_SENTINEL_1256'),
  (pg_temp.tid(1257), 'PERSON_NAME_SENTINEL_1257'),
  (pg_temp.tid(1258), 'PERSON_NAME_SENTINEL_1258'),
  (pg_temp.tid(1259), 'PERSON_NAME_SENTINEL_1259'),
  (pg_temp.tid(1260), 'PERSON_NAME_SENTINEL_1260'),
  (pg_temp.tid(1261), 'PERSON_NAME_SENTINEL_1261'),
  (pg_temp.tid(1262), 'PERSON_NAME_SENTINEL_1262'),
  (pg_temp.tid(1263), 'PERSON_NAME_SENTINEL_1263'),
  (pg_temp.tid(1264), 'PERSON_NAME_SENTINEL_1264'),
  (pg_temp.tid(1265), 'PERSON_NAME_SENTINEL_1265'),
  (pg_temp.tid(1266), 'PERSON_NAME_SENTINEL_1266'),
  (pg_temp.tid(1267), 'PERSON_NAME_SENTINEL_1267'),
  (pg_temp.tid(1268), 'PERSON_NAME_SENTINEL_1268'),
  (pg_temp.tid(1269), 'PERSON_NAME_SENTINEL_1269'),
  (pg_temp.tid(1270), 'PERSON_NAME_SENTINEL_1270'),
  (pg_temp.tid(1271), 'PERSON_NAME_SENTINEL_1271'),
  (pg_temp.tid(1272), 'PERSON_NAME_SENTINEL_1272'),
  (pg_temp.tid(1273), 'PERSON_NAME_SENTINEL_1273'),
  (pg_temp.tid(1274), 'PERSON_NAME_SENTINEL_1274'),
  (pg_temp.tid(1275), 'PERSON_NAME_SENTINEL_1275'),
  (pg_temp.tid(1276), 'PERSON_NAME_SENTINEL_1276'),
  (pg_temp.tid(1277), 'PERSON_NAME_SENTINEL_1277'),
  (pg_temp.tid(1278), 'PERSON_NAME_SENTINEL_1278'),
  (pg_temp.tid(1279), 'PERSON_NAME_SENTINEL_1279'),
  (pg_temp.tid(1280), 'PERSON_NAME_SENTINEL_1280'),
  (pg_temp.tid(1281), 'PERSON_NAME_SENTINEL_1281'),
  (pg_temp.tid(1282), 'PERSON_NAME_SENTINEL_1282'),
  (pg_temp.tid(1283), 'PERSON_NAME_SENTINEL_1283'),
  (pg_temp.tid(1284), 'PERSON_NAME_SENTINEL_1284'),
  (pg_temp.tid(1285), 'PERSON_NAME_SENTINEL_1285'),
  (pg_temp.tid(1286), 'PERSON_NAME_SENTINEL_1286'),
  (pg_temp.tid(1287), 'PERSON_NAME_SENTINEL_1287'),
  (pg_temp.tid(1288), 'PERSON_NAME_SENTINEL_1288'),
  (pg_temp.tid(1289), 'PERSON_NAME_SENTINEL_1289'),
  (pg_temp.tid(1290), 'PERSON_NAME_SENTINEL_1290'),
  (pg_temp.tid(1291), 'PERSON_NAME_SENTINEL_1291'),
  (pg_temp.tid(1292), 'PERSON_NAME_SENTINEL_1292'),
  (pg_temp.tid(1293), 'PERSON_NAME_SENTINEL_1293'),
  (pg_temp.tid(1294), 'PERSON_NAME_SENTINEL_1294'),
  (pg_temp.tid(1295), 'PERSON_NAME_SENTINEL_1295'),
  (pg_temp.tid(1296), 'PERSON_NAME_SENTINEL_1296'),
  (pg_temp.tid(1297), 'PERSON_NAME_SENTINEL_1297'),
  (pg_temp.tid(1298), 'PERSON_NAME_SENTINEL_1298'),
  (pg_temp.tid(1299), 'PERSON_NAME_SENTINEL_1299'),
  (pg_temp.tid(1300), 'PERSON_NAME_SENTINEL_1300');
insert into app.company_data_use_policies (id, company_id, training_use, basis_code, effective_from, recorded_by_member_id, recorded_at) values
  (pg_temp.tid(5001), pg_temp.tid(1), 'allowed', 'onboarding_clause', pg_catalog.now() - interval '1100 days', '00000000-0000-4000-8000-000003759200', pg_catalog.now() - interval '1100 days'),
  (pg_temp.tid(5002), pg_temp.tid(2), 'denied', 'onboarding_clause', pg_catalog.now() - interval '1100 days', '00000000-0000-4000-8000-000003759200', pg_catalog.now() - interval '1100 days'),
  (pg_temp.tid(5003), pg_temp.tid(4), 'allowed', 'onboarding_clause', pg_catalog.now() - interval '180 days', '00000000-0000-4000-8000-000003759200', pg_catalog.now() - interval '180 days'),
  (pg_temp.tid(5004), pg_temp.tid(5), 'allowed', 'onboarding_clause', pg_catalog.now() - interval '1100 days', '00000000-0000-4000-8000-000003759200', pg_catalog.now() - interval '1100 days'),
  (pg_temp.tid(5005), pg_temp.tid(5), 'denied', 'onboarding_clause', pg_catalog.now() - interval '1100 days', '00000000-0000-4000-8000-000003759200', pg_catalog.now() - interval '10 days'),
  (pg_temp.tid(5006), pg_temp.tid(6), 'allowed', 'onboarding_clause', pg_catalog.now() - interval '1100 days', '00000000-0000-4000-8000-000003759200', pg_catalog.now() - interval '1100 days');
insert into app.autonomous_sourcing_target_companies (id, role_id, name, source_group, created_at) values
  (pg_temp.tid(301), pg_temp.tid(11), 'Acme Robotics', 'recommended', pg_catalog.now() - interval '100 days'),
  (pg_temp.tid(302), pg_temp.tid(12), 'ACME ROBOTICS INC', 'recommended', pg_catalog.now() - interval '50 days'),
  (pg_temp.tid(303), pg_temp.tid(11), 'Globex', 'recommended', pg_catalog.now() - interval '100 days'),
  (pg_temp.tid(304), pg_temp.tid(11), 'Initech', 'recommended', pg_catalog.now() - interval '100 days');

-- A client of its own for said versus did: no policy, a Role with no recorded kind (so only its own people count
-- and nothing pools), and 15 people. 601-612 are approved by the CPL after being found through a company the
-- brief named; 601-610 and 613 are sent to the client and 601-605 approved by it, none with a reply label; 613
-- was never reviewed; 614 and 615 were found through a recommended company, 614 sent to the client.
insert into app.companies (id, name, slug, status, archived_at, created_by_member_id) values
  (pg_temp.tid(10), 'CLIENT_NAME_SENTINEL_V', 'os-co-v', 'active', null, '00000000-0000-4000-8000-000003759200');
insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at, created_by_member_id) values
  (pg_temp.tid(33), pg_temp.tid(10), 'ROLE_TITLE_SENTINEL_33', 'active', 'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200');
insert into app.people (id, full_name)
select pg_temp.tid(600 + n), 'PERSON_NAME_SENTINEL_' || (600 + n) from pg_catalog.generate_series(1, 15) as n;

-- One event of the fixtures. The source follows the stage; a Role's client is the Role's own.
create function pg_temp.ev(p_role integer, p_person integer, p_days numeric, p_stage text, p_outcome text,
  p_opts jsonb default '{}'::pg_catalog.jsonb, p_key integer default null) returns void
language plpgsql as $function$
declare
  chat boolean := coalesce((p_opts ->> 'chat')::boolean, false);
  source text;
  list text := p_opts ->> 'list';
  codes text[] := coalesce(array(select pg_catalog.jsonb_array_elements_text(p_opts -> 'codes')), '{}'::text[]);
  employer jsonb := p_opts -> 'emp';
  found jsonb := p_opts -> 'found';
  path text := coalesce(found ->> 'path', 'unknown');
  signals text[] := case when pg_catalog.jsonb_typeof(found -> 'signals') = 'array'
    then array(select pg_catalog.jsonb_array_elements_text(found -> 'signals')) end;
begin
  source := case p_stage
    when 'cpl_reviewed' then case when chat then 'chat_review_action' else 'autonomous_review_decision' end
    when 'replied' then 'reply_label_event'
    when 'client_decided' then 'submission_decision'
    else 'candidate_state_event' end;
  if p_stage = 'cpl_reviewed' and not chat then list := 'autonomous_review_quick_picks'; end if;
  insert into app.outcome_events (id, source_kind, source_id, projection_version, person_id, person_detached_at,
    role_id, company_id, occurred_at, stage, outcome, reason_list, reason_codes, employer_status,
    employer_market_company_id, employer_provider, employer_provider_company_id, employer_function,
    employer_seniority_min, employer_seniority_max, found_path, found_autonomous_result_id, found_search_id,
    found_target_company_id, found_source_group, found_market_signal_kinds, found_sourcing_run_result_id,
    found_sourcing_run_id, found_strategy_version_id, shown_as_reject_sample, training_use)
  select coalesce(pg_temp.tid(p_key), pg_catalog.gen_random_uuid()), source,
    coalesce(pg_temp.tid(p_key), pg_catalog.gen_random_uuid()), 1,
    case when (p_opts ->> 'detached')::boolean then null else pg_temp.tid(p_person) end,
    case when (p_opts ->> 'detached')::boolean then pg_catalog.now() end,
    pg_temp.tid(p_role), role_row.company_id, pg_catalog.transaction_timestamp() - p_days * interval '1 day',
    p_stage, p_outcome, list, codes,
    case when employer is null then 'no_career_facts' else 'known' end,
    pg_temp.tid((employer ->> 'market')::integer),
    case when employer is not null then 'crust' end, case when employer is not null then 'c1' end,
    employer ->> 'fn', employer ->> 'min', employer ->> 'max',
    path,
    case when path = 'autonomous_search' then pg_catalog.gen_random_uuid() end,
    case when path = 'autonomous_search' then pg_catalog.gen_random_uuid() end,
    pg_temp.tid((found ->> 'target')::integer), found ->> 'group', signals,
    case when path in ('chat_search', 'chat_import') then pg_catalog.gen_random_uuid() end,
    case when path in ('chat_search', 'chat_import') then pg_catalog.gen_random_uuid() end,
    case when path in ('chat_search', 'chat_import') then pg_catalog.gen_random_uuid() end,
    case when source = 'autonomous_review_decision' then coalesce((p_opts ->> 'sample')::boolean, false) end,
    coalesce(p_opts ->> 'stamp', 'allowed')
  from app.roles as role_row where role_row.id = pg_temp.tid(p_role);
end
$function$;

select pg_temp.ev(11, 101, 120, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(11, 101, 115, 'contacted', 'in_sequence', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":["recent_raise","hiring_slowdown"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 101, 110, 'replied', 'interested', '{"emp":{"market":7003,"fn":"sales","min":"senior","max":"senior"},"found":{"path":"autonomous_search","group":"recommended","target":303,"signals":["layoffs"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 101, 100, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(11, 101, 90, 'client_decided', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(11, 101, 80, 'interviewing', 'interviewing', '{}'::pg_catalog.jsonb);
select pg_temp.ev(11, 101, 60, 'hired', 'hired', '{}'::pg_catalog.jsonb);
select pg_temp.ev(11, 102, 120, 'cpl_reviewed', 'approved', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 102, 115, 'contacted', 'published', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 102, 110, 'replied', 'interested', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 102, 100, 'submitted', 'submitted', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 102, 90, 'client_decided', 'approved', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 102, 70, 'offer', 'offer', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 103, 120, 'cpl_reviewed', 'approved', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":[]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 103, 115, 'contacted', 'in_sequence', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":[]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 103, 110, 'replied', 'interested', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":[]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 103, 100, 'submitted', 'submitted', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":[]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 103, 90, 'client_decided', 'approved', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":[]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 104, 120, 'cpl_reviewed', 'approved', '{"emp":{"market":7002,"fn":"engineering","min":"mid","max":"senior"},"found":{"path":"autonomous_search","group":"recommended","target":303}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 104, 115, 'contacted', 'in_sequence', '{"emp":{"market":7002,"fn":"engineering","min":"mid","max":"senior"},"found":{"path":"autonomous_search","group":"recommended","target":303}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 104, 110, 'replied', 'interested', '{"emp":{"market":7002,"fn":"engineering","min":"mid","max":"senior"},"found":{"path":"autonomous_search","group":"recommended","target":303}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 104, 100, 'submitted', 'submitted', '{"emp":{"market":7002,"fn":"engineering","min":"mid","max":"senior"},"found":{"path":"autonomous_search","group":"recommended","target":303}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 104, 90, 'client_decided', 'passed', '{"list":"slack_client_pass_reasons","codes":["too_senior","brain:3f1e2d4c-0000-4000-8000-000000000001"],"emp":{"market":7002,"fn":"engineering","min":"mid","max":"senior"},"found":{"path":"autonomous_search","group":"recommended","target":303}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 105, 120, 'cpl_reviewed', 'approved', '{"emp":{"market":7002,"fn":"engineering","min":"mid","max":"senior"},"found":{"path":"autonomous_search","group":"member","target":304,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 105, 115, 'contacted', 'in_sequence', '{"emp":{"market":7002,"fn":"engineering","min":"mid","max":"senior"},"found":{"path":"autonomous_search","group":"member","target":304,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 105, 110, 'replied', 'interested', '{"emp":{"market":7002,"fn":"engineering","min":"mid","max":"senior"},"found":{"path":"autonomous_search","group":"member","target":304,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 105, 100, 'introduced', 'introduced', '{"emp":{"market":7002,"fn":"engineering","min":"mid","max":"senior"},"found":{"path":"autonomous_search","group":"member","target":304,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 106, 120, 'cpl_reviewed', 'approved', '{"emp":{"market":null,"fn":"sales","min":"junior","max":"mid"},"found":{"path":"autonomous_search","group":"market","target":null,"signals":["hiring_slowdown"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 106, 115, 'contacted', 'in_sequence', '{"emp":{"market":null,"fn":"sales","min":"junior","max":"mid"},"found":{"path":"autonomous_search","group":"market","target":null,"signals":["hiring_slowdown"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 106, 110, 'replied', 'interested', '{"emp":{"market":null,"fn":"sales","min":"junior","max":"mid"},"found":{"path":"autonomous_search","group":"market","target":null,"signals":["hiring_slowdown"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 106, 100, 'submitted', 'submitted', '{"emp":{"market":null,"fn":"sales","min":"junior","max":"mid"},"found":{"path":"autonomous_search","group":"market","target":null,"signals":["hiring_slowdown"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 107, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":null,"fn":"sales","min":"junior","max":"mid"},"found":{"path":"autonomous_search","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 107, 55, 'contacted', 'in_sequence', '{"emp":{"market":null,"fn":"sales","min":"junior","max":"mid"},"found":{"path":"autonomous_search","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 107, 50, 'replied', 'other', '{"emp":{"market":null,"fn":"sales","min":"junior","max":"mid"},"found":{"path":"autonomous_search","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 108, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"chat_search","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 108, 55, 'contacted', 'in_sequence', '{"found":{"path":"chat_search","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 108, 50, 'replied', 'not_interested', '{"found":{"path":"chat_search","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 109, 60, 'cpl_reviewed', 'approved', '{"stamp":"denied","found":{"path":"chat_import","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 109, 55, 'contacted', 'in_sequence', '{"stamp":"denied","found":{"path":"chat_import","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 110, 60, 'cpl_reviewed', 'approved', '{"stamp":"unknown"}'::pg_catalog.jsonb);
select pg_temp.ev(11, 111, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior","wrong_industry"],"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":301,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 112, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior","brain:3f1e2d4c-0000-4000-8000-000000000002"],"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"recommended","target":303,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(11, 113, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"member","target":304}}'::pg_catalog.jsonb, 9101);
select pg_temp.ev(11, 113, 55, 'cpl_reviewed', 'rejected', '{"codes":["not_a_fit"],"found":{"path":"autonomous_search","group":"member","target":304}}'::pg_catalog.jsonb, 9102);
select pg_temp.ev(11, 114, 60, 'cpl_reviewed', 'approved', '{"detached":true}'::pg_catalog.jsonb);
select pg_temp.ev(11, 115, 60, 'cpl_reviewed', 'approved', '{"sample":true}'::pg_catalog.jsonb);
select pg_temp.ev(11, 116, 580, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(11, 116, 520, 'contacted', 'in_sequence', '{}'::pg_catalog.jsonb);
select pg_temp.ev(11, 117, 517, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(11, 140, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior"]}'::pg_catalog.jsonb);
select pg_temp.ev(11, 141, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior"]}'::pg_catalog.jsonb);
select pg_temp.ev(11, 142, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior"]}'::pg_catalog.jsonb);
select pg_temp.ev(11, 143, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior"]}'::pg_catalog.jsonb);
select pg_temp.ev(11, 144, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior"]}'::pg_catalog.jsonb);
select pg_temp.ev(11, 145, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior"]}'::pg_catalog.jsonb);
select pg_temp.ev(11, 146, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior"]}'::pg_catalog.jsonb);
select pg_temp.ev(11, 147, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior"]}'::pg_catalog.jsonb);
select pg_temp.ev(12, 121, 120, 'cpl_reviewed', 'approved', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":302,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(12, 121, 115, 'contacted', 'in_sequence', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":302,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(12, 121, 110, 'replied', 'interested', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":302,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(12, 122, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"chat_search","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(12, 122, 55, 'contacted', 'in_sequence', '{"found":{"path":"chat_search","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(12, 122, 50, 'replied', 'other', '{"found":{"path":"chat_search","group":null,"target":null}}'::pg_catalog.jsonb);
select pg_temp.ev(12, 123, 60, 'cpl_reviewed', 'rejected', '{"list":"candidate_review_rejection","codes":["too_senior","role_brain_anti_pattern","3f1e2d4c-0000-4000-8000-000000000003"],"chat":true}'::pg_catalog.jsonb);
select pg_temp.ev(15, 125, 60, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(15, 125, 55, 'contacted', 'in_sequence', '{}'::pg_catalog.jsonb);
select pg_temp.ev(16, 126, 60, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(13, 131, 60, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(13, 131, 55, 'contacted', 'in_sequence', '{}'::pg_catalog.jsonb);
select pg_temp.ev(14, 132, 60, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(14, 132, 55, 'contacted', 'in_sequence', '{}'::pg_catalog.jsonb);
select pg_temp.ev(17, 133, 60, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(17, 133, 55, 'contacted', 'in_sequence', '{}'::pg_catalog.jsonb);
select pg_temp.ev(18, 134, 60, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(18, 134, 55, 'contacted', 'in_sequence', '{}'::pg_catalog.jsonb);
select pg_temp.ev(21, 201, 60, 'cpl_reviewed', 'approved', '{"stamp":"denied"}'::pg_catalog.jsonb);
select pg_temp.ev(21, 201, 55, 'contacted', 'in_sequence', '{"stamp":"denied"}'::pg_catalog.jsonb);
select pg_temp.ev(21, 202, 60, 'cpl_reviewed', 'approved', '{"stamp":"denied"}'::pg_catalog.jsonb);
select pg_temp.ev(21, 203, 60, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(22, 204, 60, 'cpl_reviewed', 'approved', '{"stamp":"unknown"}'::pg_catalog.jsonb);
select pg_temp.ev(23, 205, 100, 'cpl_reviewed', 'approved', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":null,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(23, 205, 95, 'contacted', 'in_sequence', '{"emp":{"market":7001,"fn":"sales","min":"senior","max":"lead"},"found":{"path":"autonomous_search","group":"mentioned","target":null,"signals":["recent_raise"]}}'::pg_catalog.jsonb);
select pg_temp.ev(23, 206, 250, 'cpl_reviewed', 'approved', '{"stamp":"unknown"}'::pg_catalog.jsonb);
select pg_temp.ev(23, 207, 250, 'cpl_reviewed', 'approved', '{"stamp":"unknown"}'::pg_catalog.jsonb);
select pg_temp.ev(23, 207, 100, 'contacted', 'in_sequence', '{}'::pg_catalog.jsonb);
select pg_temp.ev(23, 207, 95, 'replied', 'interested', '{}'::pg_catalog.jsonb);
select pg_temp.ev(23, 208, 60, 'cpl_reviewed', 'rejected', '{"codes":["too_senior","d_only_code"]}'::pg_catalog.jsonb);
select pg_temp.ev(23, 209, 200, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(23, 210, 100, 'cpl_reviewed', 'approved', '{"sample":true}'::pg_catalog.jsonb);
select pg_temp.ev(24, 211, 60, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(25, 212, 60, 'cpl_reviewed', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1000, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_00","code_00"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1001, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_01"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1002, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_02"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1003, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_03","code_00"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1004, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_04"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1005, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_05"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1006, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_06","code_00"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1007, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_07"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1008, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_08"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1009, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_09","code_00"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1010, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_10"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1011, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_11"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1012, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_12","code_00"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1013, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_13"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1014, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_14"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1015, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_15","code_00"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1016, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_16"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1017, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_17"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1018, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_18","code_00"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1019, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_19"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1020, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_20"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1021, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_21","code_00"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1022, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_22"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1023, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_23"]}'::pg_catalog.jsonb);
select pg_temp.ev(31, 1024, 60, 'cpl_reviewed', 'rejected', '{"codes":["code_24","code_00"]}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1200, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7100,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1201, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7101,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1202, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7102,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1203, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7103,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1204, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7104,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1205, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7105,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1206, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7106,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1207, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7107,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1208, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7108,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1209, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7109,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1210, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7110,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1211, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7111,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1212, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7112,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1213, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7113,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1214, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7114,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1215, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7115,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1216, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7116,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1217, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7117,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1218, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7118,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1219, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7119,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1220, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7120,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1221, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7121,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1222, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7122,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1223, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7123,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1224, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7124,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1225, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7125,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1226, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7126,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1227, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7127,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1228, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7128,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1229, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7129,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1230, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7130,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1231, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7131,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1232, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7132,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1233, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7133,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1234, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7134,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1235, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7135,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1236, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7136,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1237, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7137,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1238, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7138,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1239, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7139,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1240, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7140,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1241, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7141,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1242, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7142,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1243, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7143,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1244, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7144,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1245, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7145,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1246, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7146,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1247, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7147,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1248, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7148,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1249, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7149,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1250, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7150,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1251, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7151,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1252, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7152,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1253, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7153,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1254, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7154,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1255, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7155,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1256, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7156,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1257, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7157,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1258, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7158,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1259, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7159,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1260, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7160,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1261, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7161,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1262, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7162,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1263, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7163,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1264, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7164,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1265, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7165,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1266, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7166,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1267, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7167,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1268, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7168,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1269, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7169,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1270, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7170,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1271, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7171,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1272, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7172,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1273, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7173,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1274, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7174,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1275, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7175,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1276, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7176,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1277, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7177,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1278, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7178,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1279, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7179,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1280, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7180,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1281, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7181,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1282, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7182,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1283, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7183,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1284, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7184,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1285, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7185,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1286, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7186,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1287, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7187,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1288, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7188,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1289, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7189,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1290, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7190,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1291, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7191,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1292, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7192,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1293, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7193,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1294, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7194,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1295, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7195,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1296, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7196,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1297, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7197,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1298, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7198,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1299, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7199,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(32, 1300, 60, 'cpl_reviewed', 'approved', '{"emp":{"market":7200,"fn":"finance","min":"lead","max":"lead"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 601, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 602, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 603, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 604, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 605, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 606, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 607, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 608, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 609, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 610, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 611, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 612, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 601, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 602, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 603, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 604, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 605, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 606, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 607, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 608, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 609, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 610, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 601, 40, 'client_decided', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 602, 40, 'client_decided', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 603, 40, 'client_decided', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 604, 40, 'client_decided', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 605, 40, 'client_decided', 'approved', '{}'::pg_catalog.jsonb);
select pg_temp.ev(33, 613, 50, 'submitted', 'submitted', '{"found":{"path":"autonomous_search","group":"mentioned"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 614, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"market"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 615, 60, 'cpl_reviewed', 'approved', '{"found":{"path":"autonomous_search","group":"market"}}'::pg_catalog.jsonb);
select pg_temp.ev(33, 614, 50, 'submitted', 'submitted', '{}'::pg_catalog.jsonb);
update app.outcome_events as predecessor
set superseded_by_event_id = successor.id, superseded_at = pg_catalog.transaction_timestamp()
from app.outcome_events as successor
where predecessor.id = pg_temp.tid(9101) and successor.id = pg_temp.tid(9102);

analyze app.outcome_events;
reset role;
set local session_replication_role = origin;


-- ---------------------------------------------------------------------------
-- Which people count: the Role's kind, the client, the opt-in rule, the window, the attached and the current
-- ---------------------------------------------------------------------------

select is(pg_temp.q('select pg_catalog.string_agg(unit_row.role_id::text || '':'' || unit_row.person_id::text, '','' order by unit_row.role_id, unit_row.person_id) from private.outcome_stats_units(''00000000-0000-4000-8000-000003750011'', ''this_client'', pg_catalog.transaction_timestamp()) as unit_row'), '00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750101,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750102,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750103,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750104,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750105,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750106,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750107,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750108,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750109,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750110,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750111,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750112,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750113,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750117,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750140,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750141,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750142,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750143,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750144,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750145,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750146,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750147,00000000-0000-4000-8000-000003750012:00000000-0000-4000-8000-000003750121,00000000-0000-4000-8000-000003750012:00000000-0000-4000-8000-000003750122,00000000-0000-4000-8000-000003750012:00000000-0000-4000-8000-000003750123,00000000-0000-4000-8000-000003750015:00000000-0000-4000-8000-000003750125',
  'for Role 11, this client counts the client''s own units of the kind: Roles 11, 12 and the archived Role 15, not the engineering, junior, no kind or other Roles, not a mid-only Role, and not the detached person, the reject sample, the 19-month entry or an event another Role holds, while an old unit that still counts and events stamped denied or unknown of the client itself do');
select is(pg_temp.q('select pg_catalog.string_agg(unit_row.role_id::text || '':'' || unit_row.person_id::text, '','' order by unit_row.role_id, unit_row.person_id) from private.outcome_stats_units(''00000000-0000-4000-8000-000003750011'', ''pooled'', pg_catalog.transaction_timestamp()) as unit_row'), '00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750101,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750102,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750103,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750104,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750105,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750106,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750107,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750108,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750109,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750110,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750111,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750112,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750113,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750117,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750140,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750141,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750142,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750143,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750144,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750145,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750146,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750147,00000000-0000-4000-8000-000003750012:00000000-0000-4000-8000-000003750121,00000000-0000-4000-8000-000003750012:00000000-0000-4000-8000-000003750122,00000000-0000-4000-8000-000003750012:00000000-0000-4000-8000-000003750123,00000000-0000-4000-8000-000003750015:00000000-0000-4000-8000-000003750125,00000000-0000-4000-8000-000003750023:00000000-0000-4000-8000-000003750205,00000000-0000-4000-8000-000003750023:00000000-0000-4000-8000-000003750207,00000000-0000-4000-8000-000003750023:00000000-0000-4000-8000-000003750208',
  'for Role 11, pooled adds only the units of the client opted in six months ago, counted from the day its policy began: not denied, unknown, a stamp that says allowed against a policy corrected to denied, a stamp that says allowed before any policy, a reject sample, or a Role whose seniority does not overlap');
select is(pg_temp.q('select pg_catalog.string_agg(unit_row.role_id::text || '':'' || unit_row.person_id::text, '','' order by unit_row.role_id, unit_row.person_id) from private.outcome_stats_units(''00000000-0000-4000-8000-000003750012'', ''this_client'', pg_catalog.transaction_timestamp()) as unit_row'), '00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750101,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750102,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750103,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750104,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750105,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750106,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750107,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750108,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750109,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750110,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750111,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750112,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750113,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750117,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750140,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750141,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750142,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750143,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750144,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750145,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750146,00000000-0000-4000-8000-000003750011:00000000-0000-4000-8000-000003750147,00000000-0000-4000-8000-000003750012:00000000-0000-4000-8000-000003750121,00000000-0000-4000-8000-000003750012:00000000-0000-4000-8000-000003750122,00000000-0000-4000-8000-000003750012:00000000-0000-4000-8000-000003750123,00000000-0000-4000-8000-000003750015:00000000-0000-4000-8000-000003750125,00000000-0000-4000-8000-000003750016:00000000-0000-4000-8000-000003750126',
  'for Role 12 the mid-only Role of the client counts too, though it does not overlap Role 11: a kind is a relation, not a class');
select is(pg_temp.q('select pg_catalog.string_agg(unit_row.role_id::text || '':'' || unit_row.person_id::text, '','' order by unit_row.role_id, unit_row.person_id) from private.outcome_stats_units(''00000000-0000-4000-8000-000003750013'', ''this_client'', pg_catalog.transaction_timestamp()) as unit_row'), '00000000-0000-4000-8000-000003750013:00000000-0000-4000-8000-000003750131',
  'for the engineering Role, only the engineering units count');
select is(pg_temp.q('select pg_catalog.string_agg(unit_row.role_id::text || '':'' || unit_row.person_id::text, '','' order by unit_row.role_id, unit_row.person_id) from private.outcome_stats_units(''00000000-0000-4000-8000-000003750017'', ''this_client'', pg_catalog.transaction_timestamp()) as unit_row'), '00000000-0000-4000-8000-000003750017:00000000-0000-4000-8000-000003750133',
  'a Role with no kind counts its own units only');
select is(pg_temp.q('select pg_catalog.string_agg(unit_row.role_id::text || '':'' || unit_row.person_id::text, '','' order by unit_row.role_id, unit_row.person_id) from private.outcome_stats_units(''00000000-0000-4000-8000-000003750018'', ''this_client'', pg_catalog.transaction_timestamp()) as unit_row'), '00000000-0000-4000-8000-000003750018:00000000-0000-4000-8000-000003750134',
  'a Role whose function is other counts its own units only');
select is(pg_temp.q('select pg_catalog.string_agg(unit_row.role_id::text || '':'' || unit_row.person_id::text, '','' order by unit_row.role_id, unit_row.person_id) from private.outcome_stats_units(''00000000-0000-4000-8000-000003750017'', ''pooled'', pg_catalog.transaction_timestamp()) as unit_row'), null,
  'a Role with no kind has no pooled units');
select is(pg_temp.q('select pg_catalog.string_agg(unit_row.role_id::text || '':'' || unit_row.person_id::text, '','' order by unit_row.role_id, unit_row.person_id) from private.outcome_stats_units(''00000000-0000-4000-8000-000003750018'', ''pooled'', pg_catalog.transaction_timestamp()) as unit_row'), null,
  'a Role whose function is other has no pooled units');
select is(pg_temp.q($q$select pg_catalog.count(*) from private.outcome_stats_units('00000000-0000-4000-8000-000003750011', 'sideways',
  pg_catalog.transaction_timestamp())$q$), '0', 'a scope that is not one of the two returns no units');
select is(pg_temp.q($q$select pg_catalog.count(*) from private.outcome_stats_units('00000000-0000-4000-8000-000003750999', 'this_client',
  pg_catalog.transaction_timestamp())$q$), '0', 'a Role that does not exist has no units');
select is(pg_temp.q($q$select pg_catalog.count(*) from private.outcome_stats_units('00000000-0000-4000-8000-000003750011', 'this_client',
  pg_catalog.transaction_timestamp() - interval '1000 days')$q$), '0',
  'asked about a day before every fixture there are no units');
-- Consent: every unit of another client that the reference function allows at the time of one of its events
-- stamped allowed, with the window and reject sample rules, is exactly a pooled unit of another client.
select is(pg_temp.q($q$select pg_catalog.string_agg(reference.role_id::text || ':' || reference.person_id::text, ',' order by reference.role_id, reference.person_id)
  from (
    select event_row.role_id, event_row.person_id
    from app.outcome_events as event_row
    join app.talent_role_kinds as kind_row on kind_row.role_id = event_row.role_id
    where event_row.company_id <> '00000000-0000-4000-8000-000003750001' and event_row.superseded_by_event_id is null
      and event_row.person_id is not null
      and kind_row.function_key = 'sales'
      and private.talent_role_bands_overlap(kind_row.seniority_min, kind_row.seniority_max, 'senior', 'lead')
      and event_row.training_use = 'allowed'
      and private.company_training_use_allowed_at(event_row.company_id, event_row.occurred_at)
    group by event_row.role_id, event_row.person_id
    having pg_catalog.min(event_row.occurred_at) >= pg_catalog.transaction_timestamp() - interval '18 months'
      and not pg_catalog.bool_or(coalesce(event_row.shown_as_reject_sample, false))) as reference$q$),
  pg_temp.q($q$select pg_catalog.string_agg(unit_row.role_id::text || ':' || unit_row.person_id::text, ',' order by unit_row.role_id, unit_row.person_id)
    from private.outcome_stats_units('00000000-0000-4000-8000-000003750011', 'pooled', pg_catalog.transaction_timestamp()) as unit_row
    where not unit_row.own_client$q$),
  'the pooled units of other clients are exactly those private.company_training_use_allowed_at allows at the time of an event stamped allowed');


-- ---------------------------------------------------------------------------
-- The funnel: nine steps with their counts and rates, in total and by every grouping
-- ---------------------------------------------------------------------------

select is(pg_temp.head(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''none'')')), '{"roleId":"00000000-0000-4000-8000-000003750011","scope":"this_client","kindBasis":"role_kind","functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead","windowMonths":18,"minimumSample":10,"policyVersion":1}'::pg_catalog.jsonb,
  'the header names the Role, the scope, the kind, the window and the minimum sample, and no client');
select is(pg_temp.head(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''none'')')), '{"roleId":"00000000-0000-4000-8000-000003750011","scope":"pooled","kindBasis":"role_kind","functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead","windowMonths":18,"minimumSample":10,"policyVersion":1}'::pg_catalog.jsonb,
  'the pooled header says pooled and holds nothing more');
select is((select (answer.stats_json -> 'header' ->> 'asOf')::timestamptz = pg_catalog.transaction_timestamp()
    and (answer.stats_json -> 'header' ->> 'windowStart')::timestamptz
      = ((pg_catalog.transaction_timestamp() at time zone 'UTC') - interval '18 months') at time zone 'UTC'
  from pg_catalog.jsonb_to_record(pg_temp.w($q$select stats_json from private.load_outcome_funnel_for_role(
    '00000000-0000-4000-8000-000003750011', 'this_client', 'none')$q$)) as answer (stats_json jsonb)), true,
  'the window starts eighteen calendar months before now, worked out in UTC');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''none'')')), '{"unitCount":26,"totals":[{"step":"reviewed","reached":26,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":14,"continued":14,"rateBasisPoints":5384},{"step":"contacted","reached":12,"continued":12,"rateBasisPoints":8571},{"step":"replied","reached":10,"continued":10,"rateBasisPoints":8333},{"step":"replied_interested","reached":7,"continued":7,"rateBasisPoints":7000},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"none","groups":[],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'this client: the nine steps of the Role''s kind, with a rate only where ten people reached the step before (replied and the steps after it have ten or fewer, so the later rates are withheld and their counts are not)');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''none'')')), '{"unitCount":29,"totals":[{"step":"reviewed","reached":28,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":15,"continued":15,"rateBasisPoints":5357},{"step":"contacted","reached":14,"continued":13,"rateBasisPoints":8666},{"step":"replied","reached":11,"continued":11,"rateBasisPoints":7857},{"step":"replied_interested","reached":8,"continued":8,"rateBasisPoints":7272},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"none","groups":[],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'pooled adds the units of the client opted in six months ago, and the same rule withholds the rates under ten');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750012'', ''this_client'', ''none'')')), '{"unitCount":27,"totals":[{"step":"reviewed","reached":27,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":15,"continued":15,"rateBasisPoints":5555},{"step":"contacted","reached":12,"continued":12,"rateBasisPoints":8000},{"step":"replied","reached":10,"continued":10,"rateBasisPoints":8333},{"step":"replied_interested","reached":7,"continued":7,"rateBasisPoints":7000},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"none","groups":[],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'the mid-only Role adds a unit to Role 12''s own kind and the figures follow');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750013'', ''this_client'', ''none'')')), '{"unitCount":1,"totals":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}],"grouping":"none","groups":[],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'the engineering Role is its own kind');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''employer'')')), '{"unitCount":26,"totals":[{"step":"reviewed","reached":26,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":14,"continued":14,"rateBasisPoints":5384},{"step":"contacted","reached":12,"continued":12,"rateBasisPoints":8571},{"step":"replied","reached":10,"continued":10,"rateBasisPoints":8333},{"step":"replied_interested","reached":7,"continued":7,"rateBasisPoints":7000},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"employer","groups":[{"key":{"employer":"unknown","marketCompanyId":null},"steps":[{"step":"reviewed","reached":16,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":6,"continued":6,"rateBasisPoints":3750},{"step":"contacted","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"employer":"tracked","marketCompanyId":"00000000-0000-4000-8000-000003757001"},"steps":[{"step":"reviewed","reached":6,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"contacted","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"employer":"tracked","marketCompanyId":"00000000-0000-4000-8000-000003757002"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":2,"continued":2,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"employer":"untracked","marketCompanyId":null},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'this client grouped by employer: each group''s key and nine steps, most people reviewed first');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''employer_background'')')), '{"unitCount":26,"totals":[{"step":"reviewed","reached":26,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":14,"continued":14,"rateBasisPoints":5384},{"step":"contacted","reached":12,"continued":12,"rateBasisPoints":8571},{"step":"replied","reached":10,"continued":10,"rateBasisPoints":8333},{"step":"replied_interested","reached":7,"continued":7,"rateBasisPoints":7000},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"employer_background","groups":[{"key":{"functionKey":null,"seniorityMin":null,"seniorityMax":null},"steps":[{"step":"reviewed","reached":16,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":6,"continued":6,"rateBasisPoints":3750},{"step":"contacted","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead"},"steps":[{"step":"reviewed","reached":6,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"contacted","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"functionKey":"engineering","seniorityMin":"mid","seniorityMax":"senior"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":2,"continued":2,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"functionKey":"sales","seniorityMin":"junior","seniorityMax":"mid"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'this client grouped by employer background: each group''s key and nine steps, most people reviewed first');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''source_group'')')), '{"unitCount":26,"totals":[{"step":"reviewed","reached":26,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":14,"continued":14,"rateBasisPoints":5384},{"step":"contacted","reached":12,"continued":12,"rateBasisPoints":8571},{"step":"replied","reached":10,"continued":10,"rateBasisPoints":8333},{"step":"replied_interested","reached":7,"continued":7,"rateBasisPoints":7000},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"source_group","groups":[{"key":{"sourceGroup":"unknown"},"steps":[{"step":"reviewed","reached":12,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":3,"continued":3,"rateBasisPoints":2500},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"mentioned"},"steps":[{"step":"reviewed","reached":5,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"contacted","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"sourceGroup":"chat_search"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"member"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"recommended"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"autonomous_untargeted"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"chat_import"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"market"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'this client grouped by source group: each group''s key and nine steps, most people reviewed first');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''market_signal'')')), '{"unitCount":26,"totals":[{"step":"reviewed","reached":26,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":14,"continued":14,"rateBasisPoints":5384},{"step":"contacted","reached":12,"continued":12,"rateBasisPoints":8571},{"step":"replied","reached":10,"continued":10,"rateBasisPoints":8333},{"step":"replied_interested","reached":7,"continued":7,"rateBasisPoints":7000},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"market_signal","groups":[{"key":{"signalKind":"untracked"},"steps":[{"step":"reviewed","reached":18,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":8,"continued":8,"rateBasisPoints":4444},{"step":"contacted","reached":6,"continued":6,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"signalKind":"recent_raise"},"steps":[{"step":"reviewed","reached":6,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"contacted","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"signalKind":"hiring_slowdown"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":2,"continued":2,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":1,"continued":1,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"signalKind":"none"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'this client grouped by market signal: each group''s key and nine steps, most people reviewed first');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''target_company'')')), '{"unitCount":26,"totals":[{"step":"reviewed","reached":26,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":14,"continued":14,"rateBasisPoints":5384},{"step":"contacted","reached":12,"continued":12,"rateBasisPoints":8571},{"step":"replied","reached":10,"continued":10,"rateBasisPoints":8333},{"step":"replied_interested","reached":7,"continued":7,"rateBasisPoints":7000},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"target_company","groups":[{"key":{"targetName":null},"steps":[{"step":"reviewed","reached":17,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":8,"continued":8,"rateBasisPoints":4705},{"step":"contacted","reached":6,"continued":6,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"targetName":"ACME ROBOTICS INC"},"steps":[{"step":"reviewed","reached":5,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"contacted","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"targetName":"Globex"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"targetName":"Initech"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'this client grouped by target company: each group''s key and nine steps, most people reviewed first');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''role'')')), '{"unitCount":26,"totals":[{"step":"reviewed","reached":26,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":14,"continued":14,"rateBasisPoints":5384},{"step":"contacted","reached":12,"continued":12,"rateBasisPoints":8571},{"step":"replied","reached":10,"continued":10,"rateBasisPoints":8333},{"step":"replied_interested","reached":7,"continued":7,"rateBasisPoints":7000},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"role","groups":[{"key":{"roleId":"00000000-0000-4000-8000-000003750011"},"steps":[{"step":"reviewed","reached":22,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":11,"continued":11,"rateBasisPoints":5000},{"step":"contacted","reached":9,"continued":9,"rateBasisPoints":8181},{"step":"replied","reached":8,"continued":8,"rateBasisPoints":null},{"step":"replied_interested","reached":6,"continued":6,"rateBasisPoints":null},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"roleId":"00000000-0000-4000-8000-000003750012"},"steps":[{"step":"reviewed","reached":3,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"roleId":"00000000-0000-4000-8000-000003750015"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'this client grouped by role: each group''s key and nine steps, most people reviewed first');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer'')')), '{"unitCount":29,"totals":[{"step":"reviewed","reached":28,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":15,"continued":15,"rateBasisPoints":5357},{"step":"contacted","reached":14,"continued":13,"rateBasisPoints":8666},{"step":"replied","reached":11,"continued":11,"rateBasisPoints":7857},{"step":"replied_interested","reached":8,"continued":8,"rateBasisPoints":7272},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"employer","groups":[{"key":{"employer":"unknown","marketCompanyId":null},"steps":[{"step":"reviewed","reached":17,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":6,"continued":6,"rateBasisPoints":3529},{"step":"contacted","reached":5,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":3,"continued":3,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"employer":"tracked","marketCompanyId":"00000000-0000-4000-8000-000003757001"},"steps":[{"step":"reviewed","reached":7,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":5,"continued":5,"rateBasisPoints":null},{"step":"contacted","reached":5,"continued":5,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"employer":"tracked","marketCompanyId":"00000000-0000-4000-8000-000003757002"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":2,"continued":2,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"employer":"untracked","marketCompanyId":null},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'pooled grouped by employer');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer_background'')')), '{"unitCount":29,"totals":[{"step":"reviewed","reached":28,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":15,"continued":15,"rateBasisPoints":5357},{"step":"contacted","reached":14,"continued":13,"rateBasisPoints":8666},{"step":"replied","reached":11,"continued":11,"rateBasisPoints":7857},{"step":"replied_interested","reached":8,"continued":8,"rateBasisPoints":7272},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"employer_background","groups":[{"key":{"functionKey":null,"seniorityMin":null,"seniorityMax":null},"steps":[{"step":"reviewed","reached":17,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":6,"continued":6,"rateBasisPoints":3529},{"step":"contacted","reached":5,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":3,"continued":3,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead"},"steps":[{"step":"reviewed","reached":7,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":5,"continued":5,"rateBasisPoints":null},{"step":"contacted","reached":5,"continued":5,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"functionKey":"engineering","seniorityMin":"mid","seniorityMax":"senior"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":2,"continued":2,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"functionKey":"sales","seniorityMin":"junior","seniorityMax":"mid"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'pooled grouped by employer background');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''source_group'')')), '{"unitCount":29,"totals":[{"step":"reviewed","reached":28,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":15,"continued":15,"rateBasisPoints":5357},{"step":"contacted","reached":14,"continued":13,"rateBasisPoints":8666},{"step":"replied","reached":11,"continued":11,"rateBasisPoints":7857},{"step":"replied_interested","reached":8,"continued":8,"rateBasisPoints":7272},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"source_group","groups":[{"key":{"sourceGroup":"unknown"},"steps":[{"step":"reviewed","reached":13,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":3,"continued":3,"rateBasisPoints":2307},{"step":"contacted","reached":2,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"mentioned"},"steps":[{"step":"reviewed","reached":6,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":5,"continued":5,"rateBasisPoints":null},{"step":"contacted","reached":5,"continued":5,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"sourceGroup":"chat_search"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"member"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"recommended"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"autonomous_untargeted"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"chat_import"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"sourceGroup":"market"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'pooled grouped by source group');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''market_signal'')')), '{"unitCount":29,"totals":[{"step":"reviewed","reached":28,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":15,"continued":15,"rateBasisPoints":5357},{"step":"contacted","reached":14,"continued":13,"rateBasisPoints":8666},{"step":"replied","reached":11,"continued":11,"rateBasisPoints":7857},{"step":"replied_interested","reached":8,"continued":8,"rateBasisPoints":7272},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"market_signal","groups":[{"key":{"signalKind":"untracked"},"steps":[{"step":"reviewed","reached":19,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":8,"continued":8,"rateBasisPoints":4210},{"step":"contacted","reached":7,"continued":6,"rateBasisPoints":null},{"step":"replied","reached":5,"continued":5,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"key":{"signalKind":"recent_raise"},"steps":[{"step":"reviewed","reached":7,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":5,"continued":5,"rateBasisPoints":null},{"step":"contacted","reached":5,"continued":5,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"signalKind":"hiring_slowdown"},"steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":2,"continued":2,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":1,"continued":1,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"key":{"signalKind":"none"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied_interested","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'pooled grouped by market signal');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750017'', ''pooled'', ''none'')') ->> 'outcome', 'pooled_unavailable', 'a Role with no kind has no pooled funnel');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750018'', ''pooled'', ''none'')') ->> 'outcome', 'pooled_unavailable', 'nor does a Role whose function is other');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750017'', ''this_client'', ''none'')') ->> 'outcome', 'loaded', 'but its own client''s funnel is there');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750017'', ''this_client'', ''none'')') -> 'stats_json' -> 'header' ->> 'kindBasis', 'role_only', 'and says it is only the Role');
select is(pg_catalog.jsonb_array_length(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750032'', ''this_client'', ''employer'')')) -> 'groups'), 100, 'a hundred and one employers answer as one hundred groups');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750032'', ''this_client'', ''employer'')')) -> 'hiddenGroupCount', '1'::pg_catalog.jsonb, 'and one hidden');
select is((pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750032'', ''this_client'', ''employer'')')) -> 'groups') -> 0, '{"key":{"employer":"tracked","marketCompanyId":"00000000-0000-4000-8000-000003757100"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}'::pg_catalog.jsonb, 'the groups are the first hundred by key, the first of them');
select is((pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750032'', ''this_client'', ''employer'')')) -> 'groups') -> 99, '{"key":{"employer":"tracked","marketCompanyId":"00000000-0000-4000-8000-000003757199"},"steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}'::pg_catalog.jsonb, 'and the last of them');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750017'', ''this_client'', ''none'')')), '{"unitCount":1,"totals":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}],"grouping":"none","groups":[],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'a Role with no kind: its own units only');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750018'', ''this_client'', ''none'')')), '{"unitCount":1,"totals":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"contacted","reached":1,"continued":1,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}],"grouping":"none","groups":[],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'a Role whose function is other: its own units only');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''target_company'')') ->> 'outcome', 'invalid_request', 'a funnel asked for scope pooled and grouping target_company is invalid');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''role'')') ->> 'outcome', 'invalid_request', 'a funnel asked for scope pooled and grouping role is invalid');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''sideways'', ''none'')') ->> 'outcome', 'invalid_request', 'a funnel asked for scope sideways and grouping none is invalid');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', null::text, ''none'')') ->> 'outcome', 'invalid_request', 'a funnel asked for scope None and grouping none is invalid');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''by_colour'')') ->> 'outcome', 'invalid_request', 'a funnel asked for scope this_client and grouping by_colour is invalid');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', null::text)') ->> 'outcome', 'invalid_request', 'a funnel asked for scope this_client and grouping None is invalid');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(null::uuid, ''this_client'', ''none'')') ->> 'outcome', 'invalid_request', 'a missing Role id is an invalid request');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750998'', ''this_client'', ''none'')') ->> 'outcome', 'role_not_found', 'a Role that does not exist is not found');
select is(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750998'', ''this_client'', ''none'')') -> 'stats_json', 'null'::pg_catalog.jsonb, 'and a refusal carries no figures');

-- ---------------------------------------------------------------------------
-- Companies, in the order asked
-- ---------------------------------------------------------------------------

select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])')), '{"companies":[{"marketCompanyId":"00000000-0000-4000-8000-000003757001","steps":[{"step":"reviewed","reached":6,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"contacted","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"marketCompanyId":"00000000-0000-4000-8000-000003757002","steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":2,"continued":2,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"marketCompanyId":"00000000-0000-4000-8000-000003757003","steps":[{"step":"reviewed","reached":0,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"contacted","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"marketCompanyId":"00000000-0000-4000-8000-000003757004","steps":[{"step":"reviewed","reached":0,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"contacted","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}]}'::pg_catalog.jsonb,
  'this_client: the nine steps for each tracked company in the order asked, zeros and no rates for a company nobody came from, and nothing for a company asked about twice or unseen in the middle');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])')), '{"companies":[{"marketCompanyId":"00000000-0000-4000-8000-000003757001","steps":[{"step":"reviewed","reached":7,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":5,"continued":5,"rateBasisPoints":null},{"step":"contacted","reached":5,"continued":5,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]},{"marketCompanyId":"00000000-0000-4000-8000-000003757002","steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":2,"continued":2,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"marketCompanyId":"00000000-0000-4000-8000-000003757003","steps":[{"step":"reviewed","reached":0,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"contacted","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"marketCompanyId":"00000000-0000-4000-8000-000003757004","steps":[{"step":"reviewed","reached":0,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"contacted","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]}]}'::pg_catalog.jsonb,
  'pooled: the nine steps for each tracked company in the order asked, zeros and no rates for a company nobody came from, and nothing for a company asked about twice or unseen in the middle');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', array[''00000000-0000-4000-8000-000003757004'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757001'']::uuid[])')), '{"companies":[{"marketCompanyId":"00000000-0000-4000-8000-000003757004","steps":[{"step":"reviewed","reached":0,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"contacted","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"marketCompanyId":"00000000-0000-4000-8000-000003757003","steps":[{"step":"reviewed","reached":0,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"contacted","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied","reached":0,"continued":0,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"marketCompanyId":"00000000-0000-4000-8000-000003757002","steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"contacted","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied","reached":2,"continued":2,"rateBasisPoints":null},{"step":"replied_interested","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":2,"continued":2,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}]},{"marketCompanyId":"00000000-0000-4000-8000-000003757001","steps":[{"step":"reviewed","reached":6,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"contacted","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied","reached":4,"continued":4,"rateBasisPoints":null},{"step":"replied_interested","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}]}]}'::pg_catalog.jsonb, 'the order asked is the order answered');
select is(pg_temp.head(pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])')), '{"roleId":"00000000-0000-4000-8000-000003750011","scope":"pooled","kindBasis":"role_kind","functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead","windowMonths":18,"minimumSample":10,"policyVersion":1}'::pg_catalog.jsonb, 'the header of a companies answer is the same header');
select is(pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750017'', ''pooled'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])') ->> 'outcome', 'pooled_unavailable', 'a Role with no kind has no pooled companies');
select is(pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750017'', ''this_client'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])') ->> 'outcome', 'loaded', 'but has its own');
select is(pg_temp.w($q$select outcome from private.load_company_outcomes_for_role('00000000-0000-4000-8000-000003750011', 'this_client', array[]::uuid[])$q$) ->> 'outcome', 'invalid_request', 'an empty list: an invalid request');
select is(pg_temp.w($q$select outcome from private.load_company_outcomes_for_role('00000000-0000-4000-8000-000003750011', 'this_client', (select pg_catalog.array_agg(pg_temp.tid(7200 + n)) from pg_catalog.generate_series(1, 501) as n))$q$) ->> 'outcome', 'invalid_request', '501 companies: an invalid request');
select is(pg_temp.w($q$select outcome from private.load_company_outcomes_for_role('00000000-0000-4000-8000-000003750011', 'this_client', (select pg_catalog.array_agg(pg_temp.tid(7200 + n)) from pg_catalog.generate_series(1, 500) as n))$q$) ->> 'outcome', 'loaded', '500 companies: accepted');
select is(pg_temp.w($q$select outcome from private.load_company_outcomes_for_role('00000000-0000-4000-8000-000003750011', 'this_client', array[pg_temp.tid(7001), null]::uuid[])$q$) ->> 'outcome', 'invalid_request', 'a missing element: an invalid request');
select is(pg_temp.w($q$select outcome from private.load_company_outcomes_for_role('00000000-0000-4000-8000-000003750011', 'this_client', array[pg_temp.tid(7001), pg_temp.tid(7001)]::uuid[])$q$) ->> 'outcome', 'invalid_request', 'a repeat: an invalid request');
select is(pg_temp.w($q$select outcome from private.load_company_outcomes_for_role('00000000-0000-4000-8000-000003750011', 'this_client', array[[pg_temp.tid(7001)], [pg_temp.tid(7002)]]::uuid[])$q$) ->> 'outcome', 'invalid_request', 'two dimensions: an invalid request');
select is(pg_temp.w($q$select outcome from private.load_company_outcomes_for_role('00000000-0000-4000-8000-000003750011', 'this_client', null::uuid[])$q$) ->> 'outcome', 'invalid_request', 'no list: an invalid request');
select is(pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''wide'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])') ->> 'outcome', 'invalid_request', 'a scope that is not one of the two is invalid');
select is(pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750998'', ''this_client'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])') ->> 'outcome', 'role_not_found', 'a missing Role is not found');

-- ---------------------------------------------------------------------------
-- Reasons
-- ---------------------------------------------------------------------------

select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'')')), '{"cplRejections":{"rejectedCount":12,"reasons":[{"reasonList":"autonomous_review_quick_picks","code":"too_senior","count":10,"shareBasisPoints":8333},{"reasonList":"autonomous_review_quick_picks","code":"not_a_fit","count":1,"shareBasisPoints":833},{"reasonList":"autonomous_review_quick_picks","code":"role_brain_item","count":1,"shareBasisPoints":833},{"reasonList":"autonomous_review_quick_picks","code":"wrong_industry","count":1,"shareBasisPoints":833},{"reasonList":"candidate_review_rejection","code":"role_brain_anti_pattern","count":1,"shareBasisPoints":833},{"reasonList":"candidate_review_rejection","code":"role_brain_item","count":1,"shareBasisPoints":833},{"reasonList":"candidate_review_rejection","code":"too_senior","count":1,"shareBasisPoints":833}],"hiddenReasonCount":0},"clientPasses":{"passedCount":1,"reasons":[{"reasonList":"slack_client_pass_reasons","code":"role_brain_item","count":1,"shareBasisPoints":null},{"reasonList":"slack_client_pass_reasons","code":"too_senior","count":1,"shareBasisPoints":null}],"hiddenReasonCount":0}}'::pg_catalog.jsonb,
  'this_client: the reasons of the people rejected and passed, once for each person, the Role Brain item codes under one word, counts and shares with the share withheld below ten people');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'')')), '{"cplRejections":{"rejectedCount":13,"reasons":[{"reasonList":"autonomous_review_quick_picks","code":"too_senior","count":11,"shareBasisPoints":8461},{"reasonList":"autonomous_review_quick_picks","code":"d_only_code","count":1,"shareBasisPoints":769},{"reasonList":"autonomous_review_quick_picks","code":"not_a_fit","count":1,"shareBasisPoints":769},{"reasonList":"autonomous_review_quick_picks","code":"role_brain_item","count":1,"shareBasisPoints":769},{"reasonList":"autonomous_review_quick_picks","code":"wrong_industry","count":1,"shareBasisPoints":769},{"reasonList":"candidate_review_rejection","code":"role_brain_anti_pattern","count":1,"shareBasisPoints":769},{"reasonList":"candidate_review_rejection","code":"role_brain_item","count":1,"shareBasisPoints":769},{"reasonList":"candidate_review_rejection","code":"too_senior","count":1,"shareBasisPoints":769}],"hiddenReasonCount":0},"clientPasses":{"passedCount":1,"reasons":[{"reasonList":"slack_client_pass_reasons","code":"role_brain_item","count":1,"shareBasisPoints":null},{"reasonList":"slack_client_pass_reasons","code":"too_senior","count":1,"shareBasisPoints":null}],"hiddenReasonCount":0}}'::pg_catalog.jsonb,
  'pooled: the reasons of the people rejected and passed, once for each person, the Role Brain item codes under one word, counts and shares with the share withheld below ten people');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750031'', ''this_client'')')), '{"cplRejections":{"rejectedCount":25,"reasons":[{"reasonList":"autonomous_review_quick_picks","code":"code_00","count":9,"shareBasisPoints":3600},{"reasonList":"autonomous_review_quick_picks","code":"code_01","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_02","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_03","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_04","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_05","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_06","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_07","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_08","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_09","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_10","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_11","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_12","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_13","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_14","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_15","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_16","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_17","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_18","count":1,"shareBasisPoints":400},{"reasonList":"autonomous_review_quick_picks","code":"code_19","count":1,"shareBasisPoints":400}],"hiddenReasonCount":5},"clientPasses":{"passedCount":0,"reasons":[],"hiddenReasonCount":0}}'::pg_catalog.jsonb, 'reasons of a Role with fifty codes cut at twenty, the rest counted');
select is(pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750017'', ''pooled'')') ->> 'outcome', 'pooled_unavailable', 'a Role with no kind has no pooled reasons');
select is(pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''all'')') ->> 'outcome', 'invalid_request', 'an unknown scope is invalid');
select is(pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750998'', ''pooled'')') ->> 'outcome', 'role_not_found', 'a missing Role is not found');

-- ---------------------------------------------------------------------------
-- Said versus did
-- ---------------------------------------------------------------------------

select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750011'')')), '{"groups":[{"group":"named","steps":[{"step":"reviewed","reached":5,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":3,"continued":3,"rateBasisPoints":null}]},{"group":"not_named","steps":[{"step":"reviewed","reached":6,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"sent_to_client","reached":3,"continued":3,"rateBasisPoints":null},{"step":"client_approved","reached":1,"continued":1,"rateBasisPoints":null}]},{"group":"unknown","steps":[{"step":"reviewed","reached":15,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":6,"continued":6,"rateBasisPoints":4000},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null}]}],"namedShareOfCplApproved":{"named":4,"total":8,"shareBasisPoints":null},"namedShareOfClientApproved":{"named":3,"total":4,"shareBasisPoints":null}}'::pg_catalog.jsonb,
  'named, not named and unknown groups with four steps each and the named share of the people approved');
select is(pg_temp.head(pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750011'')')), '{"roleId":"00000000-0000-4000-8000-000003750011","scope":"this_client","kindBasis":"role_kind","functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead","windowMonths":18,"minimumSample":10,"policyVersion":1}'::pg_catalog.jsonb, 'it always says this client');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750017'')')), '{"groups":[{"group":"named","steps":[{"step":"reviewed","reached":0,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null}]},{"group":"not_named","steps":[{"step":"reviewed","reached":0,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null}]},{"group":"unknown","steps":[{"step":"reviewed","reached":1,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":1,"continued":1,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null}]}],"namedShareOfCplApproved":{"named":0,"total":0,"shareBasisPoints":null},"namedShareOfClientApproved":{"named":0,"total":0,"shareBasisPoints":null}}'::pg_catalog.jsonb, 'a Role with no kind still has its own client''s answer');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750033'')')), '{"groups":[{"group":"named","steps":[{"step":"reviewed","reached":12,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":12,"continued":12,"rateBasisPoints":10000},{"step":"sent_to_client","reached":11,"continued":10,"rateBasisPoints":8333},{"step":"client_approved","reached":5,"continued":5,"rateBasisPoints":4545}]},{"group":"not_named","steps":[{"step":"reviewed","reached":2,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":2,"continued":2,"rateBasisPoints":null},{"step":"sent_to_client","reached":1,"continued":1,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null}]},{"group":"unknown","steps":[{"step":"reviewed","reached":0,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null}]}],"namedShareOfCplApproved":{"named":12,"total":14,"shareBasisPoints":8571},"namedShareOfClientApproved":{"named":5,"total":5,"shareBasisPoints":null}}'::pg_catalog.jsonb,
  'each shown step continues from the step shown before it: of twelve people approved by the CPL, eleven sent to the client (one never reviewed) with no reply label among them, ten of those approved, so 10 of 12 and not a rate against the replies that were never labelled');
-- Every rate on the page divides into the counts beside it, whatever the data: the people who reached a step
-- and the step shown before it, over those who reached that one, by the same rule as the funnel's.
select is(pg_temp.q($q$select pg_catalog.count(*) from (
    select step_row.place, (step_row.step ->> 'continued')::integer as continued,
      (step_row.step ->> 'reached')::integer as reached,
      (step_row.step ->> 'rateBasisPoints')::integer as rate_basis_points,
      pg_catalog.lag((step_row.step ->> 'reached')::integer) over (
        partition by door_role.role_id, group_row.value ->> 'group' order by step_row.place) as previous_reached
    from (values (pg_temp.tid(11)), (pg_temp.tid(12)), (pg_temp.tid(17)), (pg_temp.tid(33))) as door_role (role_id)
    cross join lateral private.load_client_said_versus_did(door_role.role_id) as door
    cross join lateral pg_catalog.jsonb_array_elements(door.stats_json -> 'groups') as group_row (value)
    cross join lateral pg_catalog.jsonb_array_elements(group_row.value -> 'steps')
      with ordinality as step_row (step, place)
  ) as steps
  where steps.place > 1
    and (steps.continued > least(steps.reached, steps.previous_reached)
      or steps.rate_basis_points is distinct from private.outcome_step_rate_bp(steps.continued, steps.previous_reached, 10))$q$),
  '0', 'in every answer of every said-versus-did fixture, each rate is the rate of its counts and the step shown before it');
select is(pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750998'')') ->> 'outcome', 'role_not_found', 'a missing Role is not found');
select is(pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(null::uuid)') ->> 'outcome', 'invalid_request', 'a missing id is an invalid request');

-- ---------------------------------------------------------------------------
-- The Member doors: the active pair first, then the same answer as the worker door
-- ---------------------------------------------------------------------------

select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_outcome_funnel_for_role_for_member(''00000000-0000-4000-8000-000003759201'', ''00000000-0000-4000-8000-000000037502'', ''00000000-0000-4000-8000-000003750011'', ''wrong'', ''wrong'')') ->> 'outcome', 'actor_forbidden', 'load_outcome_funnel_for_role_for_member: a revoked Member is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_outcome_funnel_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037502'', ''00000000-0000-4000-8000-000003750011'', ''wrong'', ''wrong'')') ->> 'outcome', 'actor_forbidden', 'load_outcome_funnel_for_role_for_member: an active Member with another Member''s auth user is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_outcome_funnel_for_role_for_member(''00000000-0000-4000-8000-000003759999'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750011'', ''wrong'', ''wrong'')') ->> 'outcome', 'actor_forbidden', 'load_outcome_funnel_for_role_for_member: a Member that does not exist is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_company_outcomes_for_role_for_member(''00000000-0000-4000-8000-000003759201'', ''00000000-0000-4000-8000-000000037502'', ''00000000-0000-4000-8000-000003750011'', ''wrong'', array[]::uuid[])') ->> 'outcome', 'actor_forbidden', 'load_company_outcomes_for_role_for_member: a revoked Member is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_company_outcomes_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037502'', ''00000000-0000-4000-8000-000003750011'', ''wrong'', array[]::uuid[])') ->> 'outcome', 'actor_forbidden', 'load_company_outcomes_for_role_for_member: an active Member with another Member''s auth user is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_company_outcomes_for_role_for_member(''00000000-0000-4000-8000-000003759999'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750011'', ''wrong'', array[]::uuid[])') ->> 'outcome', 'actor_forbidden', 'load_company_outcomes_for_role_for_member: a Member that does not exist is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_reject_reasons_for_role_for_member(''00000000-0000-4000-8000-000003759201'', ''00000000-0000-4000-8000-000000037502'', ''00000000-0000-4000-8000-000003750011'', ''wrong'')') ->> 'outcome', 'actor_forbidden', 'load_reject_reasons_for_role_for_member: a revoked Member is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_reject_reasons_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037502'', ''00000000-0000-4000-8000-000003750011'', ''wrong'')') ->> 'outcome', 'actor_forbidden', 'load_reject_reasons_for_role_for_member: an active Member with another Member''s auth user is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_reject_reasons_for_role_for_member(''00000000-0000-4000-8000-000003759999'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750011'', ''wrong'')') ->> 'outcome', 'actor_forbidden', 'load_reject_reasons_for_role_for_member: a Member that does not exist is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_client_said_versus_did_for_member(''00000000-0000-4000-8000-000003759201'', ''00000000-0000-4000-8000-000000037502'', null::uuid)') ->> 'outcome', 'actor_forbidden', 'load_client_said_versus_did_for_member: a revoked Member is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_client_said_versus_did_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037502'', null::uuid)') ->> 'outcome', 'actor_forbidden', 'load_client_said_versus_did_for_member: an active Member with another Member''s auth user is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_client_said_versus_did_for_member(''00000000-0000-4000-8000-000003759999'', ''00000000-0000-4000-8000-000000037501'', null::uuid)') ->> 'outcome', 'actor_forbidden', 'load_client_said_versus_did_for_member: a Member that does not exist is forbidden before the request is read');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_outcome_funnel_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer'')'), pg_temp.asr('provena_worker', 'select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer'')'),
  'an active Member gets exactly the worker door''s answer, outcome and figures');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_outcome_funnel_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750011'', ''this_client'', ''source_group'')'), pg_temp.asr('provena_worker', 'select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''source_group'')'),
  'an active Member gets exactly the worker door''s answer, outcome and figures');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_company_outcomes_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750011'', ''pooled'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])'), pg_temp.asr('provena_worker', 'select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])'),
  'an active Member gets exactly the worker door''s answer, outcome and figures');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_reject_reasons_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750011'', ''pooled'')'), pg_temp.asr('provena_worker', 'select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'')'),
  'an active Member gets exactly the worker door''s answer, outcome and figures');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_client_said_versus_did_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750011'')'), pg_temp.asr('provena_worker', 'select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750011'')'),
  'an active Member gets exactly the worker door''s answer, outcome and figures');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_outcome_funnel_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750017'', ''pooled'', ''none'')'), pg_temp.asr('provena_worker', 'select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750017'', ''pooled'', ''none'')'),
  'an active Member gets exactly the worker door''s answer, outcome and figures');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_outcome_funnel_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750998'', ''pooled'', ''none'')'), pg_temp.asr('provena_worker', 'select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750998'', ''pooled'', ''none'')'),
  'an active Member gets exactly the worker door''s answer, outcome and figures');
select is(pg_temp.asr('provena_web', 'select outcome, stats_json from private.load_outcome_funnel_for_role_for_member(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', ''00000000-0000-4000-8000-000003750011'', ''pooled'', ''role'')'), pg_temp.asr('provena_worker', 'select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''role'')'),
  'an active Member gets exactly the worker door''s answer, outcome and figures');
select is(pg_temp.refused('provena_web', $q$select * from private.load_outcome_funnel_for_role('00000000-0000-4000-8000-000003750011', 'pooled', 'none')$q$), true,
  'the web runtime cannot call the worker door');
select is(pg_temp.refused('provena_worker', $q$select * from private.load_outcome_funnel_for_role_for_member('00000000-0000-4000-8000-000003759200', '00000000-0000-4000-8000-000000037501', '00000000-0000-4000-8000-000003750011', 'pooled', 'none')$q$), true,
  'the worker cannot call the Member door');
select is(pg_temp.refused('provena_worker', $q$select * from private.outcome_stats_units('00000000-0000-4000-8000-000003750011', 'pooled', pg_catalog.now())$q$), true,
  'the worker cannot read the units helper, whose rows are people');
select is(pg_temp.refused('provena_web', $q$select * from private.outcome_stats_units('00000000-0000-4000-8000-000003750011', 'pooled', pg_catalog.now())$q$), true,
  'nor can the web runtime');
select is(pg_temp.refused('provena_worker', $q$select * from app.outcome_events$q$), true,
  'the worker cannot read the outcome record itself');
select is(pg_temp.refused('provena_worker', $q$select * from app.talent_role_kinds$q$), true,
  'nor the table of kinds');


-- ---------------------------------------------------------------------------
-- No names: no client, person, title or other client's Role in any answer
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from (
    select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''none'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''employer'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''employer_background'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''source_group'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''market_signal'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''target_company'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''role'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''none'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer_background'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''source_group'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''market_signal'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750011'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750012'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750017'', ''this_client'', ''none'')')::text as answer) as answers
  where answers.answer ~ 'SENTINEL' or answers.answer ~ '00000000-0000-4000-8000-000003750101|00000000-0000-4000-8000-000003750102|00000000-0000-4000-8000-000003750103|00000000-0000-4000-8000-000003750104|00000000-0000-4000-8000-000003750105|00000000-0000-4000-8000-000003750106|00000000-0000-4000-8000-000003750107|00000000-0000-4000-8000-000003750108|00000000-0000-4000-8000-000003750109|00000000-0000-4000-8000-000003750110|00000000-0000-4000-8000-000003750111|00000000-0000-4000-8000-000003750112|00000000-0000-4000-8000-000003750113|00000000-0000-4000-8000-000003750115|00000000-0000-4000-8000-000003750116|00000000-0000-4000-8000-000003750117|00000000-0000-4000-8000-000003750121|00000000-0000-4000-8000-000003750122|00000000-0000-4000-8000-000003750123|00000000-0000-4000-8000-000003750125|00000000-0000-4000-8000-000003750126|00000000-0000-4000-8000-000003750131|00000000-0000-4000-8000-000003750132|00000000-0000-4000-8000-000003750133|00000000-0000-4000-8000-000003750134|00000000-0000-4000-8000-000003750140|00000000-0000-4000-8000-000003750141|00000000-0000-4000-8000-000003750142|00000000-0000-4000-8000-000003750143|00000000-0000-4000-8000-000003750144|00000000-0000-4000-8000-000003750145|00000000-0000-4000-8000-000003750146|00000000-0000-4000-8000-000003750147|00000000-0000-4000-8000-000003750201|00000000-0000-4000-8000-000003750202|00000000-0000-4000-8000-000003750203|00000000-0000-4000-8000-000003750204|00000000-0000-4000-8000-000003750205|00000000-0000-4000-8000-000003750206|00000000-0000-4000-8000-000003750207|00000000-0000-4000-8000-000003750208|00000000-0000-4000-8000-000003750209|00000000-0000-4000-8000-000003750210|00000000-0000-4000-8000-000003750211|00000000-0000-4000-8000-000003750212|00000000-0000-4000-8000-000003751000|00000000-0000-4000-8000-000003751001|00000000-0000-4000-8000-000003751002|00000000-0000-4000-8000-000003751003|00000000-0000-4000-8000-000003751004|00000000-0000-4000-8000-000003751005|00000000-0000-4000-8000-000003751006|00000000-0000-4000-8000-000003751007|00000000-0000-4000-8000-000003751008|00000000-0000-4000-8000-000003751009|00000000-0000-4000-8000-000003751010|00000000-0000-4000-8000-000003751011|00000000-0000-4000-8000-000003751012|00000000-0000-4000-8000-000003751013|00000000-0000-4000-8000-000003751014|00000000-0000-4000-8000-000003751015|00000000-0000-4000-8000-000003751016|00000000-0000-4000-8000-000003751017|00000000-0000-4000-8000-000003751018|00000000-0000-4000-8000-000003751019|00000000-0000-4000-8000-000003751020|00000000-0000-4000-8000-000003751021|00000000-0000-4000-8000-000003751022|00000000-0000-4000-8000-000003751023|00000000-0000-4000-8000-000003751024|00000000-0000-4000-8000-000003751200|00000000-0000-4000-8000-000003751201|00000000-0000-4000-8000-000003751202|00000000-0000-4000-8000-000003751203|00000000-0000-4000-8000-000003751204|00000000-0000-4000-8000-000003751205|00000000-0000-4000-8000-000003751206|00000000-0000-4000-8000-000003751207|00000000-0000-4000-8000-000003751208|00000000-0000-4000-8000-000003751209|00000000-0000-4000-8000-000003751210|00000000-0000-4000-8000-000003751211|00000000-0000-4000-8000-000003751212|00000000-0000-4000-8000-000003751213|00000000-0000-4000-8000-000003751214|00000000-0000-4000-8000-000003751215|00000000-0000-4000-8000-000003751216|00000000-0000-4000-8000-000003751217|00000000-0000-4000-8000-000003751218|00000000-0000-4000-8000-000003751219|00000000-0000-4000-8000-000003751220|00000000-0000-4000-8000-000003751221|00000000-0000-4000-8000-000003751222|00000000-0000-4000-8000-000003751223|00000000-0000-4000-8000-000003751224|00000000-0000-4000-8000-000003751225|00000000-0000-4000-8000-000003751226|00000000-0000-4000-8000-000003751227|00000000-0000-4000-8000-000003751228|00000000-0000-4000-8000-000003751229|00000000-0000-4000-8000-000003751230|00000000-0000-4000-8000-000003751231|00000000-0000-4000-8000-000003751232|00000000-0000-4000-8000-000003751233|00000000-0000-4000-8000-000003751234|00000000-0000-4000-8000-000003751235|00000000-0000-4000-8000-000003751236|00000000-0000-4000-8000-000003751237|00000000-0000-4000-8000-000003751238|00000000-0000-4000-8000-000003751239|00000000-0000-4000-8000-000003751240|00000000-0000-4000-8000-000003751241|00000000-0000-4000-8000-000003751242|00000000-0000-4000-8000-000003751243|00000000-0000-4000-8000-000003751244|00000000-0000-4000-8000-000003751245|00000000-0000-4000-8000-000003751246|00000000-0000-4000-8000-000003751247|00000000-0000-4000-8000-000003751248|00000000-0000-4000-8000-000003751249|00000000-0000-4000-8000-000003751250|00000000-0000-4000-8000-000003751251|00000000-0000-4000-8000-000003751252|00000000-0000-4000-8000-000003751253|00000000-0000-4000-8000-000003751254|00000000-0000-4000-8000-000003751255|00000000-0000-4000-8000-000003751256|00000000-0000-4000-8000-000003751257|00000000-0000-4000-8000-000003751258|00000000-0000-4000-8000-000003751259|00000000-0000-4000-8000-000003751260|00000000-0000-4000-8000-000003751261|00000000-0000-4000-8000-000003751262|00000000-0000-4000-8000-000003751263|00000000-0000-4000-8000-000003751264|00000000-0000-4000-8000-000003751265|00000000-0000-4000-8000-000003751266|00000000-0000-4000-8000-000003751267|00000000-0000-4000-8000-000003751268|00000000-0000-4000-8000-000003751269|00000000-0000-4000-8000-000003751270|00000000-0000-4000-8000-000003751271|00000000-0000-4000-8000-000003751272|00000000-0000-4000-8000-000003751273|00000000-0000-4000-8000-000003751274|00000000-0000-4000-8000-000003751275|00000000-0000-4000-8000-000003751276|00000000-0000-4000-8000-000003751277|00000000-0000-4000-8000-000003751278|00000000-0000-4000-8000-000003751279|00000000-0000-4000-8000-000003751280|00000000-0000-4000-8000-000003751281|00000000-0000-4000-8000-000003751282|00000000-0000-4000-8000-000003751283|00000000-0000-4000-8000-000003751284|00000000-0000-4000-8000-000003751285|00000000-0000-4000-8000-000003751286|00000000-0000-4000-8000-000003751287|00000000-0000-4000-8000-000003751288|00000000-0000-4000-8000-000003751289|00000000-0000-4000-8000-000003751290|00000000-0000-4000-8000-000003751291|00000000-0000-4000-8000-000003751292|00000000-0000-4000-8000-000003751293|00000000-0000-4000-8000-000003751294|00000000-0000-4000-8000-000003751295|00000000-0000-4000-8000-000003751296|00000000-0000-4000-8000-000003751297|00000000-0000-4000-8000-000003751298|00000000-0000-4000-8000-000003751299|00000000-0000-4000-8000-000003751300' or answers.answer ~ '00000000-0000-4000-8000-000003750001|00000000-0000-4000-8000-000003750002|00000000-0000-4000-8000-000003750003|00000000-0000-4000-8000-000003750004|00000000-0000-4000-8000-000003750005|00000000-0000-4000-8000-000003750006|00000000-0000-4000-8000-000003750007' or answers.answer ~ '00000000-0000-4000-8000-000003750021|00000000-0000-4000-8000-000003750022|00000000-0000-4000-8000-000003750023|00000000-0000-4000-8000-000003750024|00000000-0000-4000-8000-000003750025'), 0,
  'no answer of any door holds a client, person or Role title, a person id, a client id or the id of another client''s Role');
select is((select pg_catalog.count(*)::integer from (
    select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''none'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''employer'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''employer_background'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''source_group'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''market_signal'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''role'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''none'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer_background'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''source_group'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''market_signal'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_company_outcomes_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', array[''00000000-0000-4000-8000-000003757001'', ''00000000-0000-4000-8000-000003757002'', ''00000000-0000-4000-8000-000003757003'', ''00000000-0000-4000-8000-000003757004'']::uuid[])')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750011'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750012'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750017'', ''this_client'', ''none'')')::text as answer) as answers
  where answers.answer ~* 'acme|globex|initech'), 0,
  'a target company name appears only when the answer is grouped by target company, for this client');
select ok(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''target_company'')')::text ~* 'acme robotics', 'and it does appear then');
select is((select pg_catalog.count(*)::integer from (
    select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''none'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''employer'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''employer_background'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''source_group'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''market_signal'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''target_company'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''role'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''none'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''employer_background'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''source_group'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''market_signal'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750011'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_client_said_versus_did(''00000000-0000-4000-8000-000003750012'')')::text as answer
    union all select pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750017'', ''this_client'', ''none'')')::text as answer) as answers
  where answers.answer ~ '"company'), 0, 'no answer carries a company key of its own, in a header or anywhere');


-- ---------------------------------------------------------------------------
-- The kind doors: a page of Roles with what their kind needs, and the write
-- ---------------------------------------------------------------------------

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.companies (id, name, slug, status, archived_at, created_by_member_id) values
  (pg_temp.tid(8), 'Kind Co', 'os-kind-co', 'active', null, '00000000-0000-4000-8000-000003759200'),
  (pg_temp.tid(9), 'Archived Kind Co', 'os-kind-archived', 'archived', pg_catalog.now(), '00000000-0000-4000-8000-000003759200');
create function pg_temp.mk_role(p_n integer, p_company integer, p_title text, p_status text)
returns void language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at, created_by_member_id)
  values (pg_temp.tid(p_n), pg_temp.tid(p_company), p_title, p_status::app.role_status, 'America/Toronto',
    pg_catalog.now(), case when p_status = 'archived' then pg_catalog.now() end, '00000000-0000-4000-8000-000003759200');
end
$function$;
create function pg_temp.mk_version(p_r integer, p_version integer, p_band jsonb, p_approved boolean)
returns void language plpgsql as $function$
begin
  insert into app.role_brains (id, role_id)
  select pg_temp.tid(p_r + 1000), pg_temp.tid(p_r)
  where not exists (select 1 from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_r));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (pg_temp.tid(p_r * 10 + p_version), pg_temp.tid(p_r + 1000), p_version, 'human_edit', 1,
    'os-fixture-' || p_r::text || '-' || p_version::text, '{}'::jsonb, '00000000-0000-4000-8000-000003759200', p_band);
  if p_approved then
    insert into app.role_brain_approvals (role_brain_version_id, approved_by_member_id, approved_at)
    values (pg_temp.tid(p_r * 10 + p_version), '00000000-0000-4000-8000-000003759200', '2026-11-01 10:00:00+00');
    update app.role_brains set latest_approved_version_id = pg_temp.tid(p_r * 10 + p_version)
    where id = pg_temp.tid(p_r + 1000);
  end if;
  update app.role_brains set current_version_id = pg_temp.tid(p_r * 10 + p_version)
  where id = pg_temp.tid(p_r + 1000);
end
$function$;
select pg_temp.mk_role(41, 8, 'Account Executive', 'active');
select pg_temp.mk_role(42, 8, 'Staff Engineer', 'active');
select pg_temp.mk_role(43, 8, 'Archived Engineer', 'archived');
select pg_temp.mk_role(44, 9, 'Engineer At Archived Co', 'active');
select pg_temp.mk_role(45, 8, 'Head of Quasar Wrangling', 'active');
select pg_temp.mk_role(46, 8, 'Designer', 'draft');
-- 41: version 1 approved with a band, version 2 a later draft with another band, which must not be read
select pg_temp.mk_version(41, 1, '{"levelMin": "senior", "levelMax": "lead", "yearsMin": 5, "yearsMax": 12}'::jsonb, true);
select pg_temp.mk_version(41, 2, '{"levelMin": "junior", "levelMax": "mid", "yearsMin": 0, "yearsMax": 3}'::jsonb, false);
-- 42: no Role Brain
-- 43: an archived Role, 44: a Role of an archived Company, both approved with a band
select pg_temp.mk_version(43, 1, '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 2, "yearsMax": 8}'::jsonb, true);
select pg_temp.mk_version(44, 1, '{"levelMin": "lead", "levelMax": "manager", "yearsMin": 8, "yearsMax": 20}'::jsonb, true);
-- 45: the title gives no function, a Member's correction does
select pg_temp.mk_version(45, 1, '{"levelMin": "senior", "levelMax": "senior", "yearsMin": 4, "yearsMax": 9}'::jsonb, true);
insert into app.talent_role_function_assignments (role_id, function_key, assigned_by_member_id, lock_version)
values (pg_temp.tid(45), 'design', '00000000-0000-4000-8000-000003759200', 1);
-- 46: a draft with a band and no approval
select pg_temp.mk_version(46, 1, '{"levelMin": "mid", "levelMax": "mid", "yearsMin": 1, "yearsMax": 4}'::jsonb, false);
reset role;
set local session_replication_role = origin;

-- The walk keeps its place in app.talent_role_kind_cursors: each call reads the next page after it and moves it.
create function pg_temp.kinds_walk(p_limit integer) returns jsonb language sql as $function$
  select pg_temp.w(pg_catalog.format($q$select outcome, roles_json, lap_finished
    from private.load_talent_role_kind_inputs(%L)$q$, p_limit))
$function$;
create function pg_temp.kinds_cursor() returns text language sql as $function$
  select pg_temp.q($q$select after_role_id::text from app.talent_role_kind_cursors where walk = 'kind_sweep'$q$)
$function$;
create function pg_temp.kinds_cursor_at(p_after integer) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.talent_role_kind_cursors set after_role_id = %L::uuid
    where walk = 'kind_sweep'$q$, case when p_after is null then null else pg_temp.tid(p_after)::text end))
$function$;
grant execute on function pg_temp.kinds_walk(integer), pg_temp.kinds_cursor(), pg_temp.kinds_cursor_at(integer)
  to public;
select pg_temp.x($q$update app.talent_role_kind_cursors set after_role_id = null, laps_completed = 0,
  last_lap_completed_at = null, scanned_total = 0$q$);
select pg_temp.kinds_cursor_at(40);

select is(pg_temp.kinds_walk(7), '{"outcome":"loaded","roles_json":[{"roleId":"00000000-0000-4000-8000-000003750041","roleTitle":"Account Executive","functionCorrection":null,"seniorityBand":{"levelMin":"senior","levelMax":"lead","yearsMin":5,"yearsMax":12}},{"roleId":"00000000-0000-4000-8000-000003750042","roleTitle":"Staff Engineer","functionCorrection":null,"seniorityBand":null},{"roleId":"00000000-0000-4000-8000-000003750043","roleTitle":"Archived Engineer","functionCorrection":null,"seniorityBand":{"levelMin":"mid","levelMax":"senior","yearsMin":2,"yearsMax":8}},{"roleId":"00000000-0000-4000-8000-000003750044","roleTitle":"Engineer At Archived Co","functionCorrection":null,"seniorityBand":{"levelMin":"lead","levelMax":"manager","yearsMin":8,"yearsMax":20}},{"roleId":"00000000-0000-4000-8000-000003750045","roleTitle":"Head of Quasar Wrangling","functionCorrection":"design","seniorityBand":{"levelMin":"senior","levelMax":"senior","yearsMin":4,"yearsMax":9}},{"roleId":"00000000-0000-4000-8000-000003750046","roleTitle":"Designer","functionCorrection":null,"seniorityBand":null}],"lap_finished":true}'::pg_catalog.jsonb,
  'a page lists every Role after the cursor in key order, archived or in an archived Company, with the title, the Member''s correction and the band of the latest approved version, never a draft''s, and null without an approved version, and says the lap ended because the page was short');
select is(pg_temp.kinds_cursor(), null, 'a short page puts the cursor back at the first Role');
select is((select pg_catalog.count(*)::integer from app.talent_role_kind_cursors where laps_completed = 1 and last_lap_completed_at is not null), 1, 'and counts the lap with its time');
select pg_temp.kinds_cursor_at(40);
select is(pg_temp.kinds_walk(2), '{"outcome":"loaded","roles_json":[{"roleId":"00000000-0000-4000-8000-000003750041","roleTitle":"Account Executive","functionCorrection":null,"seniorityBand":{"levelMin":"senior","levelMax":"lead","yearsMin":5,"yearsMax":12}},{"roleId":"00000000-0000-4000-8000-000003750042","roleTitle":"Staff Engineer","functionCorrection":null,"seniorityBand":null}],"lap_finished":false}'::pg_catalog.jsonb, 'the first page of two');
select is(pg_temp.kinds_cursor(), pg_temp.tid(42)::text, 'moves the cursor to the last Role it read');
select is(pg_temp.kinds_walk(2), '{"outcome":"loaded","roles_json":[{"roleId":"00000000-0000-4000-8000-000003750043","roleTitle":"Archived Engineer","functionCorrection":null,"seniorityBand":{"levelMin":"mid","levelMax":"senior","yearsMin":2,"yearsMax":8}},{"roleId":"00000000-0000-4000-8000-000003750044","roleTitle":"Engineer At Archived Co","functionCorrection":null,"seniorityBand":{"levelMin":"lead","levelMax":"manager","yearsMin":8,"yearsMax":20}}],"lap_finished":false}'::pg_catalog.jsonb, 'the next call resumes after the cursor, with nothing said by the caller about where');
select is(pg_temp.kinds_cursor(), pg_temp.tid(44)::text, 'and moves it again');
select is(pg_temp.kinds_walk(2), '{"outcome":"loaded","roles_json":[{"roleId":"00000000-0000-4000-8000-000003750045","roleTitle":"Head of Quasar Wrangling","functionCorrection":"design","seniorityBand":{"levelMin":"senior","levelMax":"senior","yearsMin":4,"yearsMax":9}},{"roleId":"00000000-0000-4000-8000-000003750046","roleTitle":"Designer","functionCorrection":null,"seniorityBand":null}],"lap_finished":false}'::pg_catalog.jsonb, 'a page exactly as long as asked leaves the lap open');
select is(pg_temp.kinds_cursor(), pg_temp.tid(46)::text, 'with the cursor on the last Role');
select is(pg_temp.kinds_walk(5), '{"outcome":"loaded","roles_json":[],"lap_finished":true}'::pg_catalog.jsonb, 'a cursor past the last Role gives an empty page that ends the lap');
select is(pg_temp.kinds_cursor() is null and (select laps_completed from app.talent_role_kind_cursors) = 2, true, 'and wraps the cursor to the first Role, counting a second lap');
select is((select pg_catalog.string_agg(role_row.value ->> 'roleId', ',' order by role_row.ordinality)
  from pg_catalog.jsonb_array_elements(pg_temp.kinds_walk(3) -> 'roles_json') with ordinality as role_row(value, ordinality)),
  '00000000-0000-4000-8000-000003750011,00000000-0000-4000-8000-000003750012,00000000-0000-4000-8000-000003750013', 'the next lap starts at the first Role');
select is(pg_temp.kinds_cursor(), pg_temp.tid(13)::text, 'and the cursor follows it');
select is((select scanned_total from app.talent_role_kind_cursors), 15::bigint, 'the cursor counts the Roles it has read: six, two, two, two, none and three');
select pg_temp.kinds_cursor_at(40);
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.kinds_walk(7) -> 'roles_json') as role_row(value) where (select pg_catalog.array_agg(key_row.key order by key_row.key) from pg_catalog.jsonb_object_keys(role_row.value) as key_row(key)) is distinct from array['functionCorrection', 'roleId', 'roleTitle', 'seniorityBand']), 0, 'every Role is exactly four keys: no Member, no draft, no Company');
select pg_temp.kinds_cursor_at(40);
select is(pg_temp.kinds_walk(0) ->> 'outcome', 'invalid_request', 'a page of 0 is an invalid request');
select is(pg_temp.kinds_walk(1001) ->> 'outcome', 'invalid_request', 'a page of 1001 is an invalid request');
select is(pg_temp.w('select outcome, roles_json, lap_finished from private.load_talent_role_kind_inputs(null::integer)') ->> 'outcome', 'invalid_request', 'no page size is an invalid request');
select is(pg_temp.kinds_cursor(), pg_temp.tid(40)::text, 'and a refused request does not move the cursor');
select is(pg_temp.kinds_walk(1000) ->> 'outcome', 'loaded', 'a page of 1000 is the largest');
select pg_temp.x($q$delete from app.talent_role_kind_cursors$q$);
select is(pg_temp.kinds_walk(3), '{"outcome":"busy","roles_json":null,"lap_finished":null}'::pg_catalog.jsonb, 'with the cursor row held by another run (or missing) the door reports busy and reads nothing');
select pg_temp.x($q$insert into app.talent_role_kind_cursors (walk) values ('kind_sweep')$q$);
select is(pg_temp.q('select pg_catalog.string_agg(kind_row.role_id::text || '':'' || kind_row.function_key || '':'' || kind_row.seniority_min || '':'' || kind_row.seniority_max, '','' order by kind_row.role_id) from app.talent_role_kinds as kind_row where kind_row.role_id between pg_temp.tid(40) and pg_temp.tid(49)'), null, 'no kind is recorded for the Roles of the kind doors yet');
select is(pg_temp.w('select outcome, recorded_count, removed_count, unchanged_count, missing_count from private.record_talent_role_kinds(''[{"roleId":"00000000-0000-4000-8000-000003750041","kind":{"functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead"}},{"roleId":"00000000-0000-4000-8000-000003750042","kind":{"functionKey":"engineering","seniorityMin":"mid","seniorityMax":"mid"}},{"roleId":"00000000-0000-4000-8000-000003750997","kind":{"functionKey":"sales","seniorityMin":"mid","seniorityMax":"mid"}},{"roleId":"00000000-0000-4000-8000-000003750043","kind":null}]''::pg_catalog.jsonb)'), '{"outcome":"recorded","recorded_count":2,"removed_count":0,"unchanged_count":1,"missing_count":1}'::pg_catalog.jsonb,
  'a first page records two kinds, counts a Role that does not exist as missing and a Role with no kind and no row as unchanged');
select is(pg_temp.q('select pg_catalog.string_agg(kind_row.role_id::text || '':'' || kind_row.function_key || '':'' || kind_row.seniority_min || '':'' || kind_row.seniority_max, '','' order by kind_row.role_id) from app.talent_role_kinds as kind_row where kind_row.role_id between pg_temp.tid(40) and pg_temp.tid(49)'), '00000000-0000-4000-8000-000003750041:sales:senior:lead,00000000-0000-4000-8000-000003750042:engineering:mid:mid', 'and the rows are those');

create temporary table os_xmin (role_n integer primary key, value text) on commit drop;
grant all on os_xmin to public;
insert into os_xmin select 41, pg_temp.q('select kind_row.ctid::text from app.talent_role_kinds as kind_row where kind_row.role_id = pg_temp.tid(41)'); insert into os_xmin select 42, pg_temp.q('select kind_row.ctid::text from app.talent_role_kinds as kind_row where kind_row.role_id = pg_temp.tid(42)');
select is(pg_temp.w('select outcome, recorded_count, removed_count, unchanged_count, missing_count from private.record_talent_role_kinds(''[{"roleId":"00000000-0000-4000-8000-000003750041","kind":{"functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead"}},{"roleId":"00000000-0000-4000-8000-000003750042","kind":{"functionKey":"engineering","seniorityMin":"mid","seniorityMax":"mid"}}]''::pg_catalog.jsonb)'), '{"outcome":"recorded","recorded_count":0,"removed_count":0,"unchanged_count":2,"missing_count":0}'::pg_catalog.jsonb, 'the same page again changes nothing');
select is((select pg_temp.q('select kind_row.ctid::text from app.talent_role_kinds as kind_row where kind_row.role_id = pg_temp.tid(41)') = (select value from os_xmin where role_n = 41) and pg_temp.q('select kind_row.ctid::text from app.talent_role_kinds as kind_row where kind_row.role_id = pg_temp.tid(42)') = (select value from os_xmin where role_n = 42)), true, 'and does not rewrite a row that did not change, its updated_at with it');
select is(pg_temp.w('select outcome, recorded_count, removed_count, unchanged_count, missing_count from private.record_talent_role_kinds(''[{"roleId":"00000000-0000-4000-8000-000003750041","kind":{"functionKey":"marketing","seniorityMin":"lead","seniorityMax":"lead"}},{"roleId":"00000000-0000-4000-8000-000003750042","kind":null},{"roleId":"00000000-0000-4000-8000-000003750045","kind":{"functionKey":"other","seniorityMin":"junior","seniorityMax":"executive"}}]''::pg_catalog.jsonb)'), '{"outcome":"recorded","recorded_count":2,"removed_count":1,"unchanged_count":0,"missing_count":0}'::pg_catalog.jsonb, 'a changed kind is recorded and a null kind removes the row');
select is(pg_temp.q('select pg_catalog.string_agg(kind_row.role_id::text || '':'' || kind_row.function_key || '':'' || kind_row.seniority_min || '':'' || kind_row.seniority_max, '','' order by kind_row.role_id) from app.talent_role_kinds as kind_row where kind_row.role_id between pg_temp.tid(40) and pg_temp.tid(49)'), '00000000-0000-4000-8000-000003750041:marketing:lead:lead,00000000-0000-4000-8000-000003750045:other:junior:executive', 'and the rows are those, other being a kind a Member may give');
select is((select pg_temp.q('select kind_row.ctid::text from app.talent_role_kinds as kind_row where kind_row.role_id = pg_temp.tid(41)') <> (select value from os_xmin where role_n = 41)), true, 'the changed row was rewritten');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds('{}'::pg_catalog.jsonb)$q$) ->> 'outcome', 'invalid_request', 'not an array: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds('[]'::pg_catalog.jsonb)$q$) ->> 'outcome', 'invalid_request', 'an empty array: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(null::pg_catalog.jsonb)$q$) ->> 'outcome', 'invalid_request', 'null: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(n), 'kind', null)) from pg_catalog.generate_series(1, 1001) as n))$q$) ->> 'outcome', 'invalid_request', '1001 elements: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds('[1]'::pg_catalog.jsonb)$q$) ->> 'outcome', 'invalid_request', 'an element that is not an object: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44), 'kind', null, 'extra', 1)))$q$) ->> 'outcome', 'invalid_request', 'an element with an extra key: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44))))$q$) ->> 'outcome', 'invalid_request', 'an element with no kind key: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', 'x', 'kind', null)))$q$) ->> 'outcome', 'invalid_request', 'a Role id that is not a uuid: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', 5, 'kind', null)))$q$) ->> 'outcome', 'invalid_request', 'a Role id that is a number: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44), 'kind', 'sales')))$q$) ->> 'outcome', 'invalid_request', 'a kind that is a string: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44), 'kind', pg_catalog.jsonb_build_object('functionKey', 'sales', 'seniorityMin', 'mid', 'seniorityMax', 'mid', 'x', 1))))$q$) ->> 'outcome', 'invalid_request', 'a kind with an extra key: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44), 'kind', pg_catalog.jsonb_build_object('functionKey', 'astronomy', 'seniorityMin', 'mid', 'seniorityMax', 'mid'))))$q$) ->> 'outcome', 'invalid_request', 'a function that is not known: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44), 'kind', pg_catalog.jsonb_build_object('functionKey', 'sales', 'seniorityMin', 'staff', 'seniorityMax', 'mid'))))$q$) ->> 'outcome', 'invalid_request', 'a level that is not on the ladder: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44), 'kind', pg_catalog.jsonb_build_object('functionKey', 'sales', 'seniorityMin', 'lead', 'seniorityMax', 'mid'))))$q$) ->> 'outcome', 'invalid_request', 'a minimum above the maximum: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44), 'kind', pg_catalog.jsonb_build_object('functionKey', 'sales', 'seniorityMin', 1, 'seniorityMax', 'mid'))))$q$) ->> 'outcome', 'invalid_request', 'a level that is not a string: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44), 'kind', null), pg_catalog.jsonb_build_object('roleId', pg_catalog.upper(pg_temp.tid(44)::text), 'kind', null)))$q$) ->> 'outcome', 'invalid_request', 'the same Role twice: an invalid request');
select is(pg_temp.w($q$select outcome from private.record_talent_role_kinds(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('roleId', pg_temp.tid(44), 'kind', pg_catalog.jsonb_build_object('functionKey', 'sales', 'seniorityMin', 'mid', 'seniorityMax', 'mid')), pg_catalog.jsonb_build_object('roleId', 'nope', 'kind', null)))$q$) ->> 'outcome', 'invalid_request', 'a good element and a bad one: an invalid request');
select is(pg_temp.q('select pg_catalog.string_agg(kind_row.role_id::text || '':'' || kind_row.function_key || '':'' || kind_row.seniority_min || '':'' || kind_row.seniority_max, '','' order by kind_row.role_id) from app.talent_role_kinds as kind_row where kind_row.role_id between pg_temp.tid(40) and pg_temp.tid(49)'), '00000000-0000-4000-8000-000003750041:marketing:lead:lead,00000000-0000-4000-8000-000003750045:other:junior:executive', 'no refused page wrote anything');
select is(pg_temp.w('select outcome, recorded_count, removed_count, unchanged_count, missing_count from private.record_talent_role_kinds(''[{"roleId":"00000000-0000-4000-8000-000003750041","kind":null},{"roleId":"00000000-0000-4000-8000-000003750045","kind":null}]''::pg_catalog.jsonb)'), '{"outcome":"recorded","recorded_count":0,"removed_count":2,"unchanged_count":0,"missing_count":0}'::pg_catalog.jsonb, 'the Role ids are compared as uuids, so the same Role in capitals is a repeat only when it is, and a page of nothing but removals is fine');
select is(pg_temp.q('select pg_catalog.string_agg(kind_row.role_id::text || '':'' || kind_row.function_key || '':'' || kind_row.seniority_min || '':'' || kind_row.seniority_max, '','' order by kind_row.role_id) from app.talent_role_kinds as kind_row where kind_row.role_id between pg_temp.tid(40) and pg_temp.tid(49)'), null, 'and the Roles of the kind doors hold no kind again');

-- ---------------------------------------------------------------------------
-- The two settings are read at the time of the read
-- ---------------------------------------------------------------------------

select is(pg_temp.asr('provena_web', 'select outcome, version_number from private.save_talent_intelligence_policy(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', 1, ''{"outcome_stats_window_months": 3, "outcome_stats_minimum_sample": 12}''::pg_catalog.jsonb, ''fewer months and a larger sample'', ''00000000-0000-4000-8000-000003759301'')'), '{"outcome":"changed","version_number":2}'::pg_catalog.jsonb, 'a Member sets the window to three months and the minimum sample to twelve');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''none'')')), '{"unitCount":18,"totals":[{"step":"reviewed","reached":18,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":6,"continued":6,"rateBasisPoints":3333},{"step":"contacted","reached":5,"continued":5,"rateBasisPoints":null},{"step":"replied","reached":3,"continued":3,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}],"grouping":"none","groups":[],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'the next read uses three months, so the units that entered four months ago fall out, and a minimum of twelve, so a rate over eleven people is withheld');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''pooled'', ''none'')')), '{"unitCount":19,"totals":[{"step":"reviewed","reached":19,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":6,"continued":6,"rateBasisPoints":3157},{"step":"contacted","reached":5,"continued":5,"rateBasisPoints":null},{"step":"replied","reached":3,"continued":3,"rateBasisPoints":null},{"step":"replied_interested","reached":0,"continued":0,"rateBasisPoints":null},{"step":"sent_to_client","reached":0,"continued":0,"rateBasisPoints":null},{"step":"client_approved","reached":0,"continued":0,"rateBasisPoints":null},{"step":"interviewed","reached":0,"continued":0,"rateBasisPoints":null},{"step":"hired","reached":0,"continued":0,"rateBasisPoints":null}],"grouping":"none","groups":[],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'and so does the pooled read');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_reject_reasons_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'')')), '{"cplRejections":{"rejectedCount":12,"reasons":[{"reasonList":"autonomous_review_quick_picks","code":"too_senior","count":10,"shareBasisPoints":8333},{"reasonList":"autonomous_review_quick_picks","code":"not_a_fit","count":1,"shareBasisPoints":833},{"reasonList":"autonomous_review_quick_picks","code":"role_brain_item","count":1,"shareBasisPoints":833},{"reasonList":"autonomous_review_quick_picks","code":"wrong_industry","count":1,"shareBasisPoints":833},{"reasonList":"candidate_review_rejection","code":"role_brain_anti_pattern","count":1,"shareBasisPoints":833},{"reasonList":"candidate_review_rejection","code":"role_brain_item","count":1,"shareBasisPoints":833},{"reasonList":"candidate_review_rejection","code":"too_senior","count":1,"shareBasisPoints":833}],"hiddenReasonCount":0},"clientPasses":{"passedCount":0,"reasons":[],"hiddenReasonCount":0}}'::pg_catalog.jsonb, 'and the reasons');
select is(pg_temp.head(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''none'')')), '{"roleId":"00000000-0000-4000-8000-000003750011","scope":"this_client","kindBasis":"role_kind","functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead","windowMonths":3,"minimumSample":12,"policyVersion":2}'::pg_catalog.jsonb, 'the header says the new window, the new minimum and the new version');
select is(pg_temp.asr('provena_web', 'select outcome, version_number from private.save_talent_intelligence_policy(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', 2, ''{"outcome_stats_window_months": 18, "outcome_stats_minimum_sample": 10}''::pg_catalog.jsonb, ''back to the defaults'', ''00000000-0000-4000-8000-000003759302'')'), '{"outcome":"changed","version_number":3}'::pg_catalog.jsonb, 'the Member sets them back');
select is(pg_temp.body(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''none'')')), '{"unitCount":26,"totals":[{"step":"reviewed","reached":26,"continued":null,"rateBasisPoints":null},{"step":"cpl_approved","reached":14,"continued":14,"rateBasisPoints":5384},{"step":"contacted","reached":12,"continued":12,"rateBasisPoints":8571},{"step":"replied","reached":10,"continued":10,"rateBasisPoints":8333},{"step":"replied_interested","reached":7,"continued":7,"rateBasisPoints":7000},{"step":"sent_to_client","reached":6,"continued":6,"rateBasisPoints":null},{"step":"client_approved","reached":4,"continued":4,"rateBasisPoints":null},{"step":"interviewed","reached":2,"continued":2,"rateBasisPoints":null},{"step":"hired","reached":1,"continued":1,"rateBasisPoints":null}],"grouping":"none","groups":[],"hiddenGroupCount":0}'::pg_catalog.jsonb,
  'and the next read is the first read again');
select is(pg_temp.head(pg_temp.w('select outcome, stats_json from private.load_outcome_funnel_for_role(''00000000-0000-4000-8000-000003750011'', ''this_client'', ''none'')')), '{"roleId":"00000000-0000-4000-8000-000003750011","scope":"this_client","kindBasis":"role_kind","functionKey":"sales","seniorityMin":"senior","seniorityMax":"lead","windowMonths":18,"minimumSample":10,"policyVersion":3}'::pg_catalog.jsonb, 'under version 3');
select is(pg_temp.asr('provena_web', 'select outcome, problems from private.save_talent_intelligence_policy(''00000000-0000-4000-8000-000003759200'', ''00000000-0000-4000-8000-000000037501'', 3, ''{"outcome_stats_minimum_sample": 9}''::pg_catalog.jsonb, ''too few'', ''00000000-0000-4000-8000-000003759303'')'), '{"outcome":"invalid_request","problems":[{"code":"below_minimum","maximum":1000,"minimum":10,"setting":"outcome_stats_minimum_sample"}]}'::pg_catalog.jsonb, 'a minimum sample below ten is refused by the Member limits as well, naming the limits');

-- ---------------------------------------------------------------------------
-- Volume: 150,000 events of 40,000 people across 300 Roles of one kind in 25 clients (8 opted in, 8 opted
-- out, 9 with no policy), the worst case for pooled, and the time each door takes for one Role
-- ---------------------------------------------------------------------------

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
create function pg_temp.vid(p_n bigint) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8001-' || pg_catalog.lpad(p_n::text, 12, '0'))::uuid
$function$;
grant execute on function pg_temp.vid(bigint) to public;
insert into app.companies (id, name, slug, status, archived_at, created_by_member_id)
select pg_temp.vid(2000000 + n), 'VOLUME_CLIENT_SENTINEL_' || n, 'os-vol-' || n, 'active', null, '00000000-0000-4000-8000-000003759200'
from pg_catalog.generate_series(1, 25) as n;
insert into app.company_data_use_policies (id, company_id, training_use, basis_code, effective_from, recorded_by_member_id, recorded_at)
select pg_temp.vid(2100000 + n), pg_temp.vid(2000000 + n), case when n <= 8 then 'allowed' else 'denied' end,
  'onboarding_clause', pg_catalog.now() - interval '1100 days', '00000000-0000-4000-8000-000003759200', pg_catalog.now() - interval '1100 days'
from pg_catalog.generate_series(1, 16) as n;
insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at, created_by_member_id)
select pg_temp.vid(1000000 + n), pg_temp.vid(2000000 + 1 + (n % 25)), 'VOLUME_ROLE_SENTINEL_' || n, 'active',
  'America/Toronto', pg_catalog.now(), null, '00000000-0000-4000-8000-000003759200'
from pg_catalog.generate_series(1, 300) as n;
insert into app.talent_role_kinds (role_id, function_key, seniority_min, seniority_max)
select pg_temp.vid(1000000 + n), 'sales', (array['junior', 'mid', 'senior'])[1 + n % 3],
  (array['senior', 'lead', 'manager'])[1 + (n / 3) % 3]
from pg_catalog.generate_series(1, 300) as n;
-- every person has two judgements and a CPL decision; a quarter are contacted, 8% reply, 2% are submitted,
-- 1% decided, and 39% have a triage close: 150,000 events
insert into app.outcome_events (id, source_kind, source_id, projection_version, person_id, role_id, company_id,
  occurred_at, stage, outcome, reason_list, reason_codes, employer_status, employer_market_company_id,
  employer_provider, employer_provider_company_id, employer_function, employer_seniority_min,
  employer_seniority_max, found_path, found_autonomous_result_id, found_search_id, found_source_group,
  found_market_signal_kinds, training_use)
select pg_catalog.gen_random_uuid(), event.source_kind, pg_catalog.gen_random_uuid(), 1,
  pg_temp.vid(3000000 + person.n), pg_temp.vid(1000000 + person.role_n), pg_temp.vid(2000000 + person.company_n),
  pg_catalog.transaction_timestamp() - ((person.n * 7 + event.k * 13) % 700) * interval '1 day' - interval '1 hour',
  event.stage, event.outcome, event.reason_list, event.reason_codes,
  case when person.n % 10 < 7 then 'known' else 'no_career_facts' end,
  case when person.n % 10 < 7 then pg_temp.vid(5000000 + person.n % 500) end,
  case when person.n % 10 < 7 then 'crust' end, case when person.n % 10 < 7 then 'c1' end,
  case when person.n % 10 < 7 then 'sales' end, case when person.n % 10 < 7 then 'senior' end,
  case when person.n % 10 < 7 then 'senior' end,
  'autonomous_search', pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
  (array['mentioned', 'recommended', 'market'])[1 + person.n % 3],
  case when person.n % 2 = 0 then array['recent_raise'] end,
  case when person.company_n <= 8 then 'allowed' when person.company_n <= 16 then 'denied' else 'unknown' end
from (
  select n, 1 + n % 300 as role_n, 1 + (1 + n % 300) % 25 as company_n
  from pg_catalog.generate_series(1, 40000) as n) as person
cross join lateral (
  select * from (values
    (1, 'autonomous_judgement', 'judged', 'strong', null::text, '{}'::text[], true),
    (2, 'autonomous_judgement', 'judged', 'maybe', null, '{}', true),
    (3, 'autonomous_review_decision', 'cpl_reviewed',
      case when person.n % 100 < 40 then 'approved' else 'rejected' end, 'autonomous_review_quick_picks',
      case when person.n % 100 < 40 then '{}'::text[] else array['too_senior'] end, true),
    (4, 'candidate_state_event', 'contacted', 'in_sequence', null, '{}', person.n % 100 < 25),
    (5, 'reply_label_event', 'replied', case when person.n % 100 < 3 then 'interested' else 'other' end, null, '{}',
      person.n % 100 < 8),
    (6, 'candidate_state_event', 'submitted', 'submitted', null, '{}', person.n % 100 < 2),
    (7, 'submission_decision', 'client_decided', 'approved', null, '{}', person.n % 100 < 1),
    (8, 'triage_close_feedback', 'triage_closed', 'declined', 'triage_decline_chips', '{}', person.n % 100 < 39)
  ) as listed (k, source_kind, stage, outcome, reason_list, reason_codes, present) where listed.present
) as event;
reset role;
set local session_replication_role = origin;
analyze app.outcome_events;
analyze app.talent_role_kinds;
analyze app.company_data_use_policies;
analyze app.roles;

select is((select pg_catalog.count(*)::integer from app.outcome_events as event_row
  where event_row.role_id >= pg_temp.vid(1000001) and event_row.role_id <= pg_temp.vid(1000300)), 150000,
  'the generated volume is 150,000 events');
create temporary table os_times (label text primary key, took interval not null) on commit drop;
grant all on os_times to public;
create function pg_temp.timed(p_label text, p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user; started timestamptz;
begin
  set local role provena_worker;
  started := pg_catalog.clock_timestamp();
  execute p_sql;
  insert into os_times (label, took) values (p_label, pg_catalog.clock_timestamp() - started);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
select pg_temp.timed('funnel this_client none', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''this_client'', ''none'')');
select pg_temp.timed('funnel this_client employer', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''this_client'', ''employer'')');
select pg_temp.timed('funnel this_client employer_background', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''this_client'', ''employer_background'')');
select pg_temp.timed('funnel this_client source_group', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''this_client'', ''source_group'')');
select pg_temp.timed('funnel this_client market_signal', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''this_client'', ''market_signal'')');
select pg_temp.timed('funnel this_client target_company', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''this_client'', ''target_company'')');
select pg_temp.timed('funnel this_client role', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''this_client'', ''role'')');
select pg_temp.timed('companies this_client', 'select * from private.load_company_outcomes_for_role(''00000000-0000-4000-8001-000001000001'', ''this_client'', (select pg_catalog.array_agg(pg_temp.vid(5000000 + n)) from pg_catalog.generate_series(0, 499) as n))');
select pg_temp.timed('reasons this_client', 'select * from private.load_reject_reasons_for_role(''00000000-0000-4000-8001-000001000001'', ''this_client'')');
select pg_temp.timed('funnel pooled none', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''pooled'', ''none'')');
select pg_temp.timed('funnel pooled employer', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''pooled'', ''employer'')');
select pg_temp.timed('funnel pooled employer_background', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''pooled'', ''employer_background'')');
select pg_temp.timed('funnel pooled source_group', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''pooled'', ''source_group'')');
select pg_temp.timed('funnel pooled market_signal', 'select * from private.load_outcome_funnel_for_role(''00000000-0000-4000-8001-000001000001'', ''pooled'', ''market_signal'')');
select pg_temp.timed('companies pooled', 'select * from private.load_company_outcomes_for_role(''00000000-0000-4000-8001-000001000001'', ''pooled'', (select pg_catalog.array_agg(pg_temp.vid(5000000 + n)) from pg_catalog.generate_series(0, 499) as n))');
select pg_temp.timed('reasons pooled', 'select * from private.load_reject_reasons_for_role(''00000000-0000-4000-8001-000001000001'', ''pooled'')');
select pg_temp.timed('said versus did', 'select * from private.load_client_said_versus_did(''00000000-0000-4000-8001-000001000001'')');

select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel this_client none'), 'funnel this_client none takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel this_client employer'), 'funnel this_client employer takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel this_client employer_background'), 'funnel this_client employer_background takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel this_client source_group'), 'funnel this_client source_group takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel this_client market_signal'), 'funnel this_client market_signal takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel this_client target_company'), 'funnel this_client target_company takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel this_client role'), 'funnel this_client role takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'companies this_client'), 'companies this_client takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'reasons this_client'), 'reasons this_client takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel pooled none'), 'funnel pooled none takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel pooled employer'), 'funnel pooled employer takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel pooled employer_background'), 'funnel pooled employer_background takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel pooled source_group'), 'funnel pooled source_group takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'funnel pooled market_signal'), 'funnel pooled market_signal takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'companies pooled'), 'companies pooled takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'reasons pooled'), 'reasons pooled takes under a second on 150,000 events');
select ok((select os_times.took < interval '1 second' from os_times where os_times.label = 'said versus did'), 'said versus did takes under a second on 150,000 events');
select diag('outcome stats volume timings: ' || (select pg_catalog.string_agg(os_times.label || '=' || pg_catalog.round(pg_catalog.date_part('epoch', os_times.took)::numeric, 3)::text || 's', ', ' order by os_times.label) from os_times));
select ok((pg_temp.w($q$select stats_json from private.load_outcome_funnel_for_role('00000000-0000-4000-8001-000001000001', 'pooled', 'none')$q$) -> 'stats_json' ->> 'unitCount')::integer
  > (pg_temp.w($q$select stats_json from private.load_outcome_funnel_for_role('00000000-0000-4000-8001-000001000001', 'this_client', 'none')$q$) -> 'stats_json' ->> 'unitCount')::integer,
  'pooled counts more people than this client alone, from the clients opted in');
select ok(pg_temp.w($q$select stats_json from private.load_outcome_funnel_for_role('00000000-0000-4000-8001-000001000001', 'this_client', 'role')$q$) -> 'stats_json' -> 'groups' <> '[]'::pg_catalog.jsonb,
  'the Role grouping answers at volume');


-- ---------------------------------------------------------------------------
-- The revision
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130111654'
    and revision.minimum_runtime_revision = '20261129184629'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');

select * from finish();
rollback;
