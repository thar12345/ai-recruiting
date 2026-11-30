-- PRO-760. A role study keeps counts of who holds a Role's kind of job at companies like the client's and never
-- the people. Every story the database can see is below: the objects and grants, the exact columns of the four
-- tables (no column can hold a person), every check the tables enforce, the request rule and its replay, the
-- Member door's actor and scope, the sweep's window and its stored cursor, the claim and its order, the
-- interrupt of a call a crash left behind, the companies read, the begin door's refusals and its fence, the end
-- door, the complete door's spend and storage for every answer, the reads (a failed study never replaces the
-- study) and the peers. The suite makes no provider call: the answer of a call is what the test hands the
-- complete door.
--
-- The whole suite is one transaction, so every row it writes has one creation time and is undone with it.
-- Every Role, company and study the stories name is written here and named by id, so nothing another test
-- left in the local database changes an answer except where a story says it reads the whole table.
begin;
select plan(397);

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000037401'),
  ('00000000-0000-4000-8000-000000037402');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000374' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.fp(p_n integer) returns text language sql immutable as $function$
  select pg_catalog.repeat(pg_catalog.to_hex(p_n), 64)
$function$;
create function pg_temp.today() returns date language sql as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
create function pg_temp.q(p_sql text) returns text language plpgsql as $function$
declare found_value text; caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create function pg_temp.x(p_sql text) returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
create function pg_temp.n(p_sql text) returns integer language sql as $function$
  select pg_temp.q(p_sql)::integer
$function$;
-- One statement under a runtime role, as the row it answers in json.
create function pg_temp.callj(p_role text, p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; result jsonb;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute 'select pg_catalog.to_jsonb(answer) from (' || p_sql || ') as answer' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
create function pg_temp.wj(p_sql text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_worker', p_sql)
$function$;
create function pg_temp.jj(p_sql text) returns jsonb language sql as $function$
  select pg_temp.callj('provena_web', p_sql)
$function$;
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok when it would have
-- succeeded, else the violated constraint or the SQLSTATE.
create function pg_temp.trap(p_sql text) returns text language plpgsql as $function$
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
grant execute on function pg_temp.tid(integer), pg_temp.fp(integer), pg_temp.today(), pg_temp.q(text),
  pg_temp.x(text), pg_temp.n(text), pg_temp.callj(text, text), pg_temp.wj(text), pg_temp.jj(text),
  pg_temp.trap(text) to public;

-- Market companies by number: the id is the number, so an order by id is an order by number.
create function pg_temp.mid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000374' || pg_catalog.lpad((5000 + p_n)::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.mid(integer) to public;

-- The whole account's Crustdata pacing, opened.
create function pg_temp.gate() returns void language sql as $function$
  select pg_temp.x($q$insert into app.crust_token_rate_gate (singleton) values (true)
    on conflict (singleton) do nothing$q$);
  select pg_temp.x($q$update app.crust_token_rate_gate set next_allowed_at = '-infinity',
    cooldown_until = null where singleton$q$);
$function$;
grant execute on function pg_temp.gate() to public;

-- The policy save door as the web runtime: its outcome.
create function pg_temp.pv() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.max(version_number)::text
    from app.talent_intelligence_policy_versions$q$)::integer
$function$;
create function pg_temp.save(p_changes text) returns text language sql as $function$
  select pg_temp.jj(pg_catalog.format(
    $q$select * from private.save_talent_intelligence_policy(%L, %L, %L, %L::jsonb, 'fixture', %L)$q$,
    pg_temp.tid(11), '00000000-0000-4000-8000-000000037401', pg_temp.pv(), p_changes,
    pg_temp.tid(9001))) ->> 'outcome'
$function$;
grant execute on function pg_temp.pv(), pg_temp.save(text) to public;

-- The doors as the worker, each as the row it answers in json.
create function pg_temp.req(p_role integer, p_fp integer, p_key text default null) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.request_role_talent_study(%L, %L, %L, %L)$q$,
    pg_temp.tid(p_role), pg_temp.fp(p_fp),
    coalesce(p_key, 'r' || p_role::text || ':' || p_fp::text || ':' || pg_temp.today()::text),
    pg_temp.tid(9100 + p_role)))
$function$;
create function pg_temp.mreq(p_role integer, p_fp integer, p_key text, p_actor integer default 11,
  p_auth text default '00000000-0000-4000-8000-000000037401') returns jsonb language sql as $function$
  select pg_temp.jj(pg_catalog.format(
    $q$select * from private.request_role_talent_study_for_member(%L, %L, %L, %L, %L, %L)$q$,
    pg_temp.tid(p_actor), p_auth, pg_temp.tid(p_role), pg_temp.fp(p_fp), p_key,
    pg_temp.tid(9100 + p_role)))
$function$;
create function pg_temp.claim(p_study uuid default null, p_excluded uuid[] default '{}'::uuid[])
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.claim_role_talent_study(%L, %L::uuid[])$q$, p_study, p_excluded))
$function$;
create function pg_temp.comparison(p_ids integer[], p_widened boolean default false,
  p_basis text default 'client_stage', p_source text default 'client', p_headcount text default '100',
  p_truncated boolean default false)
returns text language sql as $function$
  select pg_catalog.jsonb_build_object(
    'marketCompanyIds', (select pg_catalog.jsonb_agg(pg_temp.mid(item.id) order by item.position)
      from pg_catalog.unnest(p_ids) with ordinality as item (id, position)),
    'widened', p_widened, 'candidatesTruncated', p_truncated, 'sizeBasis', p_basis, 'industrySource', p_source,
    'clientHeadcount', p_headcount::jsonb)::text
$function$;
create function pg_temp.begin_study(p_study uuid, p_fp integer, p_comparison text default null,
  p_function text default 'sales', p_min text default 'senior', p_max text default 'director',
  p_open boolean default true) returns jsonb language plpgsql as $function$
begin
  if p_open then
    perform pg_temp.gate();
  end if;
  return pg_temp.wj(pg_catalog.format(
    $q$select * from private.begin_role_talent_study(%L, %L, %L::jsonb, %L, %L, %L)$q$,
    p_study, pg_temp.fp(p_fp), coalesce(p_comparison, pg_temp.comparison(array[2, 3, 4])),
    p_function, p_min, p_max));
end
$function$;
create function pg_temp.complete(p_study uuid, p_answer text, p_credits text default 'null',
  p_retry text default 'null', p_code text default null, p_result text default 'null')
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.complete_role_talent_study(%L, %L, %L::bigint, %L::bigint, %L, %L::jsonb)$q$,
    p_study, p_answer, nullif(p_credits, 'null'), nullif(p_retry, 'null'), p_code,
    nullif(p_result, 'null')))
$function$;
create function pg_temp.sid(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.role_talent_studies
    where role_id = %L and status in ('queued', 'sampling')$q$, pg_temp.tid(p_role)))::uuid
$function$;
create function pg_temp.st(p_study uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select status || '|' || coalesce(result_code, '-')
    from app.role_talent_studies where id = %L$q$, p_study))
$function$;
grant execute on function pg_temp.req(integer, integer, text),
  pg_temp.mreq(integer, integer, text, integer, text), pg_temp.claim(uuid, uuid[]),
  pg_temp.comparison(integer[], boolean, text, text, text, boolean),
  pg_temp.begin_study(uuid, integer, text, text, text, text, boolean),
  pg_temp.complete(uuid, text, text, text, text, text), pg_temp.sid(integer),
  pg_temp.st(uuid) to public;

-- A result the complete door reads: 30 people by default, of whom the feeders are 9, 6, 4 and 3 people,
-- two employers of fewer than three people that were not stored, two title families, and two rows the
-- provider returned that did not count.
create function pg_temp.result(p_sample integer default 30, p_extra text default null)
returns text language sql as $function$
  select (pg_catalog.jsonb_build_object(
    'providerRowCount', p_sample + 2, 'droppedCount', 2, 'sampleSize', p_sample,
    'poolEstimate', 4200,
    'medianRoleTenureMonths', case when p_sample > 4 then 14 end,
    'roleTenureSampleSize', greatest(p_sample - 4, 0),
    'feeders', case when p_sample = 0 then '[]'::jsonb else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('rank', 1, 'employerKey', 'crust:6002', 'providerCompanyId', '6002',
        'companyName', 'Peer Two', 'peopleCount', 9, 'shareBp', (9 * 10000) / p_sample,
        'medianTenureMonths', 20, 'tenureSampleSize', 8, 'earlyJoinerCount', 2,
        'earlyJoinerKnownCount', 5),
      pg_catalog.jsonb_build_object('rank', 2, 'employerKey', 'crust:6003', 'providerCompanyId', '6003',
        'companyName', 'Peer Three', 'peopleCount', 6, 'shareBp', (6 * 10000) / p_sample,
        'medianTenureMonths', 11, 'tenureSampleSize', 6, 'earlyJoinerCount', 0,
        'earlyJoinerKnownCount', 0),
      pg_catalog.jsonb_build_object('rank', 3, 'employerKey', 'crust:6900', 'providerCompanyId', '6900',
        'companyName', 'Unknown Co', 'peopleCount', 4, 'shareBp', (4 * 10000) / p_sample,
        'medianTenureMonths', 9, 'tenureSampleSize', 4, 'earlyJoinerCount', 1,
        'earlyJoinerKnownCount', 3),
      pg_catalog.jsonb_build_object('rank', 4, 'employerKey', 'name:old startup',
        'providerCompanyId', null, 'companyName', 'Old Startup', 'peopleCount', 3,
        'shareBp', (3 * 10000) / p_sample, 'medianTenureMonths', null, 'tenureSampleSize', 0,
        'earlyJoinerCount', 1, 'earlyJoinerKnownCount', 2)) end,
    'feedersOmitted', case when p_sample = 0 then 0 else 2 end,
    'titles', case when p_sample = 0 then '[]'::jsonb else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('normalizedTitle', 'Account Executive', 'title', 'Account Executive',
        'peopleCount', 12),
      pg_catalog.jsonb_build_object('normalizedTitle', null, 'title', 'AE', 'peopleCount', 5)) end,
    'titlesOmitted', 0)
    || coalesce(p_extra::jsonb, '{}'::jsonb))::text
$function$;
create function pg_temp.res_without(p_key text) returns text language sql as $function$
  select (pg_temp.result()::jsonb - p_key)::text
$function$;
grant execute on function pg_temp.result(integer, text), pg_temp.res_without(text) to public;

-- A study of Role p_role for fingerprint p_fp, taken to sampling.
create function pg_temp.sampling(p_role integer, p_fp integer default 1) returns uuid
language plpgsql as $function$
declare study_id uuid;
begin
  perform pg_temp.req(p_role, p_fp);
  study_id := pg_temp.sid(p_role);
  perform pg_temp.begin_study(study_id, p_fp);
  return study_id;
end
$function$;
grant execute on function pg_temp.sampling(integer, integer) to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

create temporary table rs_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into rs_objects (signature, runtime_role, volatility) values
  ('private.role_talent_study_role_in_scope(uuid, boolean)', null, 's'),
  ('private.role_talent_study_keys_are(jsonb, text[])', null, 'i'),
  ('private.role_talent_study_int_in(jsonb, numeric, numeric, boolean)', null, 'i'),
  ('private.role_talent_study_text_in(jsonb, integer, boolean)', null, 'i'),
  ('private.role_talent_study_result_is_valid(jsonb, integer)', null, 's'),
  ('private.role_talent_study_company_json(app.market_companies)', null, 's'),
  ('private.role_talent_study_settings_json(app.talent_intelligence_policy_versions)', null, 's'),
  ('private.role_talent_study_json(app.role_talent_studies, integer)', null, 's'),
  ('private.queue_role_talent_study(uuid, text, uuid, text, uuid, boolean)', null, 'v'),
  ('private.role_talent_study_settle_interrupted(timestamp with time zone)', null, 'v'),
  ('private.request_role_talent_study_for_member(uuid, uuid, uuid, text, text, uuid)', 'provena_web', 'v'),
  ('private.load_role_talent_study_for_member(uuid, uuid, uuid)', 'provena_web', 's'),
  ('private.request_role_talent_study(uuid, text, text, uuid)', 'provena_worker', 'v'),
  ('private.walk_role_talent_study_roles(integer)', 'provena_worker', 'v'),
  ('private.claim_role_talent_study(uuid, uuid[])', 'provena_worker', 'v'),
  ('private.read_role_talent_study_companies(uuid, text, text[])', 'provena_worker', 's'),
  ('private.begin_role_talent_study(uuid, text, jsonb, text, text, text)', 'provena_worker', 'v'),
  ('private.end_role_talent_study(uuid, text)', 'provena_worker', 'v'),
  ('private.complete_role_talent_study(uuid, text, bigint, bigint, text, jsonb)', 'provena_worker', 'v'),
  ('private.read_role_talent_study_feeder_peers(uuid, integer)', 'provena_worker', 's'),
  ('private.load_role_talent_study(uuid)', 'provena_worker', 's');
grant select on rs_objects to public;

create temporary table rs_tables (name text primary key) on commit drop;
insert into rs_tables (name) values ('role_talent_studies'), ('role_talent_study_feeders'),
  ('role_title_families'), ('role_talent_study_cursors');
grant select on rs_tables to public;

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130082334'
    and revision.minimum_runtime_revision = '20261129184629'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from rs_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  21, 'the ten helpers and the eleven doors exist');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname like '%role\_talent\_stud%'), 21, 'and no other function carries the name');
select has_function('private', 'request_role_talent_study', array['uuid', 'text', 'text', 'uuid'],
  'the worker request door exists');
select has_function('private', 'request_role_talent_study_for_member',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid'], 'the Member request door exists');
select has_function('private', 'begin_role_talent_study',
  array['uuid', 'text', 'jsonb', 'text', 'text', 'text'], 'the begin door exists');
select has_function('private', 'complete_role_talent_study',
  array['uuid', 'text', 'bigint', 'bigint', 'text', 'jsonb'], 'the complete door exists');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  join rs_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
  where proc_row.prosecdef and proc_row.proconfig = array['search_path=""']
    and proc_row.provolatile::text = object_row.volatility), 21,
  'each is a security definer with an empty search path, the reads stable or immutable and the writes volatile');
select is((select pg_catalog.count(*)::integer
  from rs_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('provena_dataset_reader'), ('anon'), ('authenticated'),
    ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the web runtime runs two doors, the worker nine, and no role runs a helper');
select function_privs_are('private', 'begin_role_talent_study',
  array['uuid', 'text', 'jsonb', 'text', 'text', 'text'], 'provena_worker', array['EXECUTE'],
  'the worker runtime can begin a study');
select function_privs_are('private', 'begin_role_talent_study',
  array['uuid', 'text', 'jsonb', 'text', 'text', 'text'], 'provena_web', array[]::text[],
  'the web runtime cannot');
select function_privs_are('private', 'request_role_talent_study_for_member',
  array['uuid', 'uuid', 'uuid', 'text', 'text', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot run the Member door');
select function_privs_are('private', 'complete_role_talent_study',
  array['uuid', 'text', 'bigint', 'bigint', 'text', 'jsonb'], 'authenticated', array[]::text[],
  'the browser role cannot settle a study');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-760.%'),
  21, 'twenty-one functions carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.proname = 'talent_intelligence_policy_limits'
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%PRO-760 added%'),
  1, 'the replaced limit body says what this ticket added');

-- ---------------------------------------------------------------------------
-- The tables, their columns and their policies
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from rs_tables as table_row
  join pg_catalog.pg_class as class_row
    on class_row.oid = ('app.' || table_row.name)::pg_catalog.regclass
  where class_row.relrowsecurity), 4, 'the four tables exist and each has row-level security');
select is((select pg_catalog.count(*)::integer
  from rs_tables as table_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('public')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || table_row.name,
    privilege.privilege_name)),
  0, 'no runtime role and not the training dataset reader holds a privilege on any of them');
select is((select pg_catalog.string_agg(table_row.name || '=' || policy_row.polname, ','
    order by table_row.name collate "C")
  from rs_tables as table_row
  join pg_catalog.pg_policy as policy_row
    on policy_row.polrelid = ('app.' || table_row.name)::pg_catalog.regclass),
  'role_talent_studies=backup_select,role_talent_study_cursors=backup_select,'
  || 'role_talent_study_feeders=backup_select,role_title_families=backup_select',
  'the backup role reads each through one policy');
select is((select pg_catalog.count(*)::integer from rs_tables as table_row
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || table_row.name, 'select')), 4,
  'and can select from each');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.role_talent_studies'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id,role_id,brief_fingerprint,request_reason,requested_by_member_id,idempotency_key,correlation_id,'
  || 'status,result_code,attempts,not_before,policy_version_id,comparison_market_company_ids,'
  || 'comparison_widened,comparison_candidates_truncated,size_basis,industry_source,client_headcount,function_key,seniority_min,'
  || 'seniority_max,sample_limit,reservation_id,reserved_micro_usd,credit_price_micro_usd,'
  || 'credits_used_milli,cost_micro_usd,provider_row_count,dropped_count,sample_size,pool_estimate,'
  || 'median_role_tenure_months,role_tenure_sample_size,feeders_omitted,titles_omitted,requested_at,'
  || 'dispatched_at,settled_at,updated_at,lock_version',
  'the study table holds exactly these columns and none that names a person');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.role_talent_study_feeders'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'study_id,rank,employer_key,provider_company_id,market_company_id,company_name,people_count,share_bp,'
  || 'median_tenure_months,tenure_sample_size,early_joiner_count,early_joiner_known_count',
  'the feeder table holds exactly these columns, counts of an employer');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.role_title_families'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'study_id,ordinal,normalized_title,title,people_count',
  'the title table holds exactly these columns, counts of a title');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.role_talent_study_cursors'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'walk,after_role_id,laps_completed,last_lap_completed_at,scanned_total,updated_at',
  'the cursor table holds exactly these columns');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid in ('app.role_talent_studies'::pg_catalog.regclass,
      'app.role_talent_study_feeders'::pg_catalog.regclass, 'app.role_title_families'::pg_catalog.regclass,
      'app.role_talent_study_cursors'::pg_catalog.regclass)
    and attribute_row.attnum > 0 and not attribute_row.attisdropped
    and (attribute_row.attname::text ~ '(person|linkedin|profile|email|url|phone|photo|headline)'
      or attribute_row.attname::text in ('full_name', 'first_name', 'last_name'))), 0,
  'no column of any of them is named like a person, a profile, a link or a name');
select is((select pg_catalog.count(*)::integer from app.role_talent_study_cursors
  where walk = 'role_sweep' and after_role_id is null and laps_completed = 0), 1,
  'the sweep has its one cursor row, at the start');

-- policy columns, defaults and limits
select is((select pg_catalog.to_jsonb(policy_row) - 'id' - 'version_number'
      - (select pg_catalog.array_agg(attribute_row.attname::text)
        from pg_catalog.pg_attribute as attribute_row
        where attribute_row.attrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
          and attribute_row.attnum > 0 and not attribute_row.attisdropped
          and attribute_row.attname::text not like 'role\_study\_%')
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1),
  '{"role_study_max_age_days": 60, "role_study_sample_limit": 300, "role_study_minimum_sample": 30,
    "role_study_feeder_minimum_people": 3, "role_study_title_minimum_people": 3,
    "role_study_minimum_companies": 10, "role_study_size_range_percent": 300,
    "role_study_reserve_micro_usd_per_result": 9000, "role_study_daily_limit_micro_usd": 15000000,
    "role_study_peer_tracking_count": 5}'::pg_catalog.jsonb,
  'version 1 of the policy carries the ten settings at their defaults');
select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal::text || ':' || limit_row.setting_key || ':'
    || limit_row.minimum::text || ':' || limit_row.maximum::text, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row where limit_row.ordinal between 42 and 51$q$),
  '42:role_study_max_age_days:7:365,43:role_study_sample_limit:30:500,44:role_study_minimum_sample:10:500,'
  || '45:role_study_feeder_minimum_people:3:50,46:role_study_title_minimum_people:2:50,'
  || '47:role_study_minimum_companies:1:50,48:role_study_size_range_percent:110:2000,'
  || '49:role_study_reserve_micro_usd_per_result:1000:100000,50:role_study_daily_limit_micro_usd:0:500000000,'
  || '51:role_study_peer_tracking_count:0:25',
  'the limits end with the ten settings of this ticket');
select is(pg_temp.n('select pg_catalog.count(*) from private.talent_intelligence_policy_limits() as limit_row where limit_row.ordinal <= 51'), 51,
  'the limits hold fifty-one settings up to this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and constraint_row.conname like 'talent\_intelligence\_policy\_versions\_role\_study\_%'), 10,
  'ten checks hold the ten settings');

-- ---------------------------------------------------------------------------
-- Fixtures: Members, Companies, Roles and market companies
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000037401', 'rs-active@example.test', 'Active Member',
   'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000037402', 'rs-revoked@example.test', 'Revoked Member',
   'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, primary_domain, status, archived_at, created_by_member_id) values
  (pg_temp.tid(901), 'Client A', 'rs-client-a', 'client-a.example', 'active', null, pg_temp.tid(11)),
  (pg_temp.tid(902), 'Archived Co', 'rs-archived-co', null, 'archived', pg_catalog.now(), pg_temp.tid(11));
create function pg_temp.mk_role(p_n integer, p_company integer, p_title text, p_status text)
returns void language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at,
    created_by_member_id)
  values (pg_temp.tid(p_n), pg_temp.tid(p_company), p_title, p_status::app.role_status,
    'America/Toronto', pg_catalog.now(),
    case when p_status = 'archived' then pg_catalog.now() end, pg_temp.tid(11));
end
$function$;
-- Role 1 is active, 2 a draft, 3 archived, 4 active at an archived Company, 5 to 40 active scenario Roles.
select pg_temp.mk_role(1, 901, 'Account Executive', 'active');
select pg_temp.mk_role(2, 901, 'Draft Role', 'draft');
select pg_temp.mk_role(3, 901, 'Archived Role', 'archived');
select pg_temp.mk_role(4, 902, 'Orphan Role', 'active');
select pg_temp.mk_role(n, 901, 'Scenario Role ' || n::text, 'active') from generate_series(5, 40) as n;

create function pg_temp.mk_market(p_n integer, p_name text, p_domain text, p_crust text,
  p_industries text[], p_headcount integer, p_status text default 'tracked') returns void
language plpgsql as $function$
begin
  insert into app.market_companies (id, exa_company_id, name, domain, crust_company_id,
    crust_match_confidence, industries, latest_headcount, entry_reason, tracking_status, quiet_since)
  values (pg_temp.mid(p_n), 'exa-374-' || p_n::text, p_name, p_domain, p_crust,
    case when p_crust is null then null else 0.9 end, p_industries, p_headcount, 'role_target', p_status,
    case when p_status = 'dormant' then pg_temp.today() end);
end
$function$;
select pg_temp.mk_market(1, 'Client A Inc', 'client-a.example', '6001', array['Software '], 100);
select pg_temp.mk_market(2, 'Peer Two', 'peer-two.example', '6002', array['software'], 40);
select pg_temp.mk_market(3, 'Peer Three', 'peer-three.example', '6003', array['Software'], 60);
select pg_temp.mk_market(4, 'Peer Four', 'peer-four.example', '6004', array['SOFTWARE', ' fintech'], 80);
select pg_temp.mk_market(n, 'Peer ' || n::text, 'peer-' || n::text || '.example', (6000 + n)::text,
  array['software'], 100 + n) from generate_series(5, 13) as n;
select pg_temp.mk_market(14, 'Dormant Peer', 'dormant-peer.example', '6014', array['software'], 100,
  'dormant');
select pg_temp.mk_market(15, 'No Crust Peer', 'no-crust-peer.example', null, array['software'], 100);
select pg_temp.mk_market(16, 'Named Corp', 'named-corp.example', '6016', array['fintech'], 90);
select pg_temp.mk_market(17, 'Dup Name', 'dup-one.example', '6017', array['software'], 50);
select pg_temp.mk_market(18, 'Dup Name', 'dup-two.example', '6018', array['software'], 50);
select pg_temp.mk_market(19, 'Named Dormant', 'named-dormant.example', '6019', array['fintech'], 70,
  'dormant');
select pg_temp.mk_market(20, 'Other Industry', 'other-industry.example', '6020', array['fintech'], 100);
select pg_temp.mk_market(21, 'No Headcount', 'no-headcount.example', '6021', array['software'], null);
select pg_temp.mk_market(22, 'Empty Label', 'empty-label.example', '6022', array['  ', 'Software'], 70);
reset role;

-- ---------------------------------------------------------------------------
-- The tables' own checks
-- ---------------------------------------------------------------------------

select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_studies
    (role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id)
  values (%L, 'abc', 'first', 'check-1', %L)$q$, pg_temp.tid(5), pg_temp.tid(9200))),
  'role_talent_studies_fingerprint_check', 'a fingerprint is 64 hex digits');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_studies
    (role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id)
  values (%L, %L, 'member', 'check-2', %L)$q$, pg_temp.tid(5), pg_temp.fp(1), pg_temp.tid(9200))),
  'role_talent_studies_requester_check', 'a Member request names the Member and no other does');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_studies
    (role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id, status)
  values (%L, %L, 'first', 'check-3', %L, 'failed')$q$, pg_temp.tid(5), pg_temp.fp(1), pg_temp.tid(9200))),
  'role_talent_studies_state_check', 'a failed study has a result code and a time');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_studies
    (role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id, status)
  values (%L, %L, 'first', 'check-4', %L, 'sampling')$q$, pg_temp.tid(5), pg_temp.fp(1), pg_temp.tid(9200))),
  'role_talent_studies_state_check', 'a sampling study holds a reservation');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_studies
    (role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id, status, result_code,
     settled_at, cost_micro_usd)
  values (%L, %L, 'first', 'check-5', %L, 'failed', 'interrupted', pg_catalog.now(), 5)$q$,
  pg_temp.tid(5), pg_temp.fp(1), pg_temp.tid(9200))),
  'role_talent_studies_state_check', 'a cost without a reservation is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_studies
    (role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id, status, result_code,
     settled_at)
  values (%L, %L, 'first', 'check-6', %L, 'failed', 'made_up', pg_catalog.now())$q$,
  pg_temp.tid(5), pg_temp.fp(1), pg_temp.tid(9200))),
  'role_talent_studies_result_code_check', 'a result code is one of the closed list');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_studies
    (role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id, attempts)
  values (%L, %L, 'first', 'check-7', %L, 4)$q$, pg_temp.tid(5), pg_temp.fp(1), pg_temp.tid(9200))),
  'role_talent_studies_attempts_check', 'a study is attempted at most three times');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_studies
    (role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id)
  values (%L, %L, 'first', 'check-8', %L), (%L, %L, 'first', 'check-9', %L)$q$,
  pg_temp.tid(5), pg_temp.fp(1), pg_temp.tid(9200), pg_temp.tid(5), pg_temp.fp(2), pg_temp.tid(9200))),
  'role_talent_studies_active_key', 'a Role cannot have two queued studies');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_studies
    (role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id)
  values (%L, %L, 'first', 'check-10', %L)$q$, pg_temp.tid(5), pg_temp.fp(1), pg_temp.tid(9200))),
  'ok', 'a plain queued study is accepted');

-- A settled study for the feeder and title checks.
select pg_temp.x(pg_catalog.format($q$insert into app.role_talent_studies
    (id, role_id, brief_fingerprint, request_reason, idempotency_key, correlation_id)
  values (%L, %L, %L, 'first', 'check-study', %L)$q$, pg_temp.tid(6001), pg_temp.tid(6), pg_temp.fp(1),
  pg_temp.tid(9200)));
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_study_feeders
    (study_id, rank, employer_key, provider_company_id, company_name, people_count, share_bp,
     tenure_sample_size, early_joiner_count, early_joiner_known_count)
  values (%L, 1, 'crust:7001', '7001', 'A', 3, 10001, 0, 0, 0)$q$, pg_temp.tid(6001))),
  'role_talent_study_feeders_share_check', 'a share is at most 10000 basis points');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_study_feeders
    (study_id, rank, employer_key, provider_company_id, company_name, people_count, share_bp,
     tenure_sample_size, early_joiner_count, early_joiner_known_count)
  values (%L, 1, 'crust:7001', '7001', 'A', 3, 1000, 0, 2, 1)$q$, pg_temp.tid(6001))),
  'role_talent_study_feeders_early_check', 'early joiners are at most the known answers');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_study_feeders
    (study_id, rank, employer_key, provider_company_id, company_name, people_count, share_bp,
     tenure_sample_size, early_joiner_count, early_joiner_known_count)
  values (%L, 1, 'crust:7001', '7002', 'A', 3, 1000, 0, 0, 0)$q$, pg_temp.tid(6001))),
  'role_talent_study_feeders_provider_id_check', 'a provider id is the one in the employer key');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_study_feeders
    (study_id, rank, employer_key, provider_company_id, company_name, people_count, share_bp,
     tenure_sample_size, early_joiner_count, early_joiner_known_count)
  values (%L, 1, 'name:acme', '7001', 'A', 3, 1000, 0, 0, 0)$q$, pg_temp.tid(6001))),
  'role_talent_study_feeders_provider_id_check', 'a name-only employer has no provider id');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_study_feeders
    (study_id, rank, employer_key, provider_company_id, company_name, people_count, share_bp,
     tenure_sample_size, early_joiner_count, early_joiner_known_count, median_tenure_months)
  values (%L, 1, 'name:acme', null, 'A', 3, 1000, 0, 0, 0, 5)$q$, pg_temp.tid(6001))),
  'role_talent_study_feeders_tenure_check', 'a median needs the people it is over');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_study_feeders
    (study_id, rank, employer_key, company_name, people_count, share_bp, tenure_sample_size,
     early_joiner_count, early_joiner_known_count)
  values (%L, 1, 'name:acme', ' padded ', 3, 1000, 0, 0, 0)$q$, pg_temp.tid(6001))),
  'role_talent_study_feeders_name_check', 'a company name is trimmed');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_title_families
    (study_id, ordinal, normalized_title, title, people_count) values (%L, 1, null, 'AE', 1)$q$,
  pg_temp.tid(6001))), 'role_title_families_people_check', 'a title family has at least two people');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_title_families
    (study_id, ordinal, normalized_title, title, people_count)
  values (%L, 1, null, 'AE', 3), (%L, 2, null, 'AE', 3)$q$, pg_temp.tid(6001), pg_temp.tid(6001))),
  'role_title_families_key', 'a title is stored once under a normalised title');
select is(pg_temp.trap($q$insert into app.role_talent_study_cursors (walk) values ('other')$q$),
  'role_talent_study_cursors_walk_check', 'the cursor table knows one walk');
select pg_temp.x($q$delete from app.role_talent_studies where idempotency_key like 'check-%'$q$);


-- ---------------------------------------------------------------------------
-- The request rule
-- ---------------------------------------------------------------------------

create function pg_temp.endit(p_study uuid, p_code text) returns text language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.end_role_talent_study(%L, %L)$q$,
    p_study, p_code)) ->> 'outcome'
$function$;
grant execute on function pg_temp.endit(uuid, text) to public;
select is(pg_temp.req(1, 1) ->> 'outcome', 'requested', 'a Role with no study is requested');
select is(pg_temp.req(1, 1) ->> 'reason', 'first', 'as first');
select pg_temp.x($q$create temporary table rs_ids (name text primary key, id uuid not null)
  on commit drop$q$);
select pg_temp.x($q$grant select, insert on rs_ids to public$q$);
create function pg_temp.keep(p_name text, p_id uuid) returns uuid language plpgsql as $function$
begin
  insert into rs_ids (name, id) values (p_name, p_id);
  return p_id;
end
$function$;
create function pg_temp.k(p_name text) returns uuid language sql as $function$
  select id from rs_ids where name = p_name
$function$;
grant execute on function pg_temp.keep(text, uuid), pg_temp.k(text) to public;
select is(pg_temp.keep('A', pg_temp.sid(1)) is not null, true, 'the study is kept by name');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_type = 'role_talent_study'), 0, 'the worker request writes no event');
select is(pg_temp.req(1, 1, 'another-key') ->> 'outcome', 'already_active',
  'a second request meets the active study');
select is(pg_temp.req(1, 1, 'another-key') ->> 'study_id', pg_temp.k('A')::text, 'and names it');
select is(pg_temp.req(1, 1) ->> 'outcome', 'requested',
  'the same key again is the same study, the stored answer');
select is(pg_temp.req(1, 2, 'r1:1:' || pg_temp.today()::text) ->> 'outcome', 'idempotency_conflict',
  'the same key for another fingerprint is refused');
select is(pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text from app.role_talent_studies
  where role_id = %L$q$, pg_temp.tid(1))), 1, 'only one study was written');
select is(pg_temp.st(pg_temp.k('A')), 'queued|-', 'and it is queued');

-- it fails, then the worker is blocked and a Member is not
select is(pg_temp.endit(pg_temp.k('A'), 'brief_not_ready'), 'ended', 'the study fails before its call');
select is(pg_temp.req(1, 1, 'recent-failure') ->> 'outcome', 'recently_failed',
  'a failed study of the fingerprint within the age blocks the worker');
select is(pg_temp.req(1, 1, 'recent-failure') ->> 'study_id', pg_temp.k('A')::text, 'and names it');
select is(pg_temp.mreq(1, 1, 'member-retry') ->> 'outcome', 'requested', 'but not a Member');
select is(pg_temp.mreq(1, 1, 'member-retry') ->> 'reason', 'member', 'whose request is recorded as member');
select is(pg_temp.keep('B', pg_temp.sid(1)) is not null, true, 'the Member''s study is kept by name');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_type = 'role_talent_study' and aggregate_id = pg_temp.k('B')), 1,
  'and writes one event');
select is((select event_row.event_type = 'provena/role-talent-study.requested.v1'
    and event_row.payload_schema_version = 1
    and event_row.idempotency_key = 'role-talent-study.requested.v1:' || pg_temp.k('B')::text
  from app.outbox_events as event_row where event_row.aggregate_id = pg_temp.k('B')), true,
  'the event is the registered one, version 1, one for the study');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from app.outbox_events as event_row
  cross join lateral pg_catalog.jsonb_object_keys(event_row.payload_json) as key_row (key)
  where event_row.aggregate_id = pg_temp.k('B')),
  'candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion',
  'its payload has exactly the envelope keys');
select is((select event_row.payload_json ->> 'recordId' = pg_temp.k('B')::text
    and event_row.payload_json ->> 'roleId' = pg_temp.tid(1)::text
    and event_row.payload_json ->> 'companyId' = pg_temp.tid(901)::text
    and event_row.payload_json -> 'candidacyId' = 'null'::jsonb
    and event_row.payload_json -> 'causationId' = 'null'::jsonb
    and event_row.payload_json ->> 'outboxEventId' = event_row.id::text
  from app.outbox_events as event_row where event_row.aggregate_id = pg_temp.k('B')), true,
  'and carries ids only: the study, the Role, the Company and nulls');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_type = 'role_talent_study'), 1, 'no other event was written');

-- it completes, and is current
select is(pg_temp.begin_study(pg_temp.k('B'), 1) ->> 'outcome', 'admitted', 'the study is begun');
select is(pg_temp.complete(pg_temp.k('B'), 'sampled', '1000', 'null', null, pg_temp.result(30)) ->> 'status',
  'completed', 'and completes');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set
  settled_at = pg_catalog.now() - interval '10 days' where id = %L$q$, pg_temp.k('B')));
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set
  settled_at = pg_catalog.now() - interval '20 days' where id = %L$q$, pg_temp.k('A')));
select is(pg_temp.req(1, 1, 'current-1') ->> 'outcome', 'already_current',
  'a completed study of the fingerprint within the age is current');
select is(pg_temp.req(1, 1, 'current-1') ->> 'study_id', pg_temp.k('B')::text, 'and is named');
select is(pg_temp.mreq(1, 1, 'member-current') ->> 'outcome', 'already_current', 'for a Member as well');
select is(pg_temp.req(1, 2, 'new-brief') ->> 'outcome', 'requested', 'another fingerprint is requested');
select is(pg_temp.req(1, 2, 'new-brief') ->> 'reason', 'brief_changed', 'as brief_changed');
select is(pg_temp.keep('C', pg_temp.sid(1)) is not null, true, 'kept');
select is(pg_temp.endit(pg_temp.k('C'), 'brief_changed'), 'ended', 'the new study ends');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set settled_at = pg_catalog.now()
  - interval '61 days' where role_id = %L$q$, pg_temp.tid(1)));
select is(pg_temp.req(1, 1, 'aged-1') ->> 'outcome', 'requested', 'a study older than 60 days is asked again');
select is(pg_temp.req(1, 1, 'aged-1') ->> 'reason', 'aged', 'as aged');
select is(pg_temp.endit(pg_temp.sid(1), 'brief_not_ready'), 'ended', 'it ends');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set settled_at = pg_catalog.now()
  - interval '61 days' where role_id = %L$q$, pg_temp.tid(1)));
select is(pg_temp.req(1, 1, 'aged-2') ->> 'reason', 'aged', 'a failed study older than the age is asked again too');
select is(pg_temp.endit(pg_temp.sid(1), 'brief_not_ready'), 'ended', 'and ends');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set settled_at = pg_catalog.now()
  - interval '61 days' + case when status = 'failed' then interval '1 minute' else interval '0' end
  where role_id = %L$q$, pg_temp.tid(1)));
select is(pg_temp.save('{"role_study_max_age_days": 365}'), 'changed', 'the age is raised to a year');
select is(pg_temp.req(1, 1, 'aged-3') ->> 'outcome', 'recently_failed',
  'so a failure 61 days old is recent again for the worker');
select is(pg_temp.save('{"role_study_max_age_days": 60}'), 'changed', 'and set back');

-- scope, shape and actors
select is(pg_temp.req(2, 1) ->> 'outcome', 'role_not_found', 'the worker does not study a draft Role');
select is(pg_temp.mreq(2, 1, 'member-draft') ->> 'outcome', 'requested', 'but a Member may ask about one');
select is(pg_temp.req(3, 1) ->> 'outcome', 'role_not_found', 'an archived Role is not found');
select is(pg_temp.mreq(3, 1, 'member-archived') ->> 'outcome', 'role_not_found', 'for a Member too');
select is(pg_temp.req(4, 1) ->> 'outcome', 'role_not_found', 'a Role at an archived Company is not found');
select is(pg_temp.mreq(4, 1, 'member-orphan') ->> 'outcome', 'role_not_found', 'for a Member too');
select is(pg_temp.wj(pg_catalog.format(
  $q$select * from private.request_role_talent_study(%L, 'NOT-HEX', 'k', %L)$q$, pg_temp.tid(7),
  pg_temp.tid(9300))) ->> 'outcome', 'invalid_request', 'a fingerprint that is not 64 hex digits is invalid');
select is(pg_temp.wj(pg_catalog.format(
  $q$select * from private.request_role_talent_study(%L, %L, %L, %L)$q$, pg_temp.tid(7), pg_temp.fp(1),
  pg_catalog.repeat('k', 161), pg_temp.tid(9300))) ->> 'outcome', 'invalid_request',
  'a key over 160 characters is invalid');
select is(pg_temp.wj(pg_catalog.format(
  $q$select * from private.request_role_talent_study(%L, %L, 'k', null)$q$, pg_temp.tid(7),
  pg_temp.fp(1))) ->> 'outcome', 'invalid_request', 'a missing correlation id is invalid');
select is(pg_temp.mreq(5, 1, 'm', 12, '00000000-0000-4000-8000-000000037402') ->> 'outcome',
  'actor_forbidden', 'a revoked Member is forbidden');
select is(pg_temp.mreq(5, 1, 'm', 11, '00000000-0000-4000-8000-000000037499') ->> 'outcome',
  'actor_forbidden', 'a wrong auth user is forbidden');
select is(pg_temp.mreq(3, 1, pg_catalog.repeat('k', 129), 12, '00000000-0000-4000-8000-000000037402')
  ->> 'outcome', 'actor_forbidden', 'the actor is checked before the shape and the scope');
select is(pg_temp.mreq(5, 1, pg_catalog.repeat('k', 129)) ->> 'outcome', 'invalid_request',
  'a Member key over 128 characters is invalid');
select is(pg_temp.mreq(5, 1, 'member-key') ->> 'outcome', 'requested', 'a Member request is written');
select is(pg_temp.mreq(5, 1, 'member-key') ->> 'outcome', 'requested', 'and replays by its key');
select is(pg_temp.mreq(5, 2, 'member-key') ->> 'outcome', 'idempotency_conflict',
  'a key for another fingerprint is refused');
select is((select pg_catalog.count(*)::integer from app.outbox_events
    where aggregate_type = 'role_talent_study' and aggregate_id = pg_temp.sid(5)), 1,
  'a replay writes no second event');
select is(pg_temp.mreq(5, 1, 'member-key-two') ->> 'outcome', 'already_active',
  'a second Member request meets the active study');
select is((select study_row.requested_by_member_id = pg_temp.tid(11)
  from app.role_talent_studies as study_row where study_row.id = pg_temp.sid(5)), true,
  'the Member is on the study');
select pg_temp.x(pg_catalog.format($q$delete from app.role_talent_studies where id = %L$q$,
  pg_temp.sid(2)));

-- ---------------------------------------------------------------------------
-- The sweep's window and cursor
-- ---------------------------------------------------------------------------

create function pg_temp.walk(p_limit integer) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.walk_role_talent_study_roles(%L)$q$, p_limit))
$function$;
create function pg_temp.cursor_after() returns uuid language sql as $function$
  select pg_temp.q($q$select after_role_id::text from app.role_talent_study_cursors
    where walk = 'role_sweep'$q$)::uuid
$function$;
create function pg_temp.nth_role(p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.roles order by id offset %s limit 1$q$,
    p_n - 1))::uuid
$function$;
-- A whole lap from where the cursor is, as the set of Roles listed and how many calls it took.
create function pg_temp.lap() returns jsonb language plpgsql as $function$
declare answer jsonb; listed jsonb := '[]'::jsonb; calls integer := 0;
begin
  loop
    answer := pg_temp.walk(200);
    calls := calls + 1;
    listed := listed || (answer -> 'role_ids');
    exit when (answer ->> 'finished')::boolean or calls >= 100;
  end loop;
  return pg_catalog.jsonb_build_object('listed', listed, 'calls', calls);
end
$function$;
grant execute on function pg_temp.walk(integer), pg_temp.cursor_after(), pg_temp.nth_role(integer),
  pg_temp.lap() to public;

select is(pg_temp.walk(0) ->> 'outcome', 'invalid_request', 'a window of zero is invalid');
select is(pg_temp.walk(201) ->> 'outcome', 'invalid_request', 'a window over 200 is invalid');
select is(pg_temp.cursor_after() is null and (select scanned_total from app.role_talent_study_cursors) = 0,
  true, 'and moved nothing');
select is(pg_temp.walk(2) ->> 'scanned_count', '2', 'a window of two reads two Roles by key');
select is(pg_temp.walk(1) ->> 'finished', 'false', 'and a window that is full does not end the lap');
select is(pg_temp.cursor_after(), pg_temp.nth_role(3), 'the cursor is at the last key read, the third');
select is(pg_temp.walk(3) ->> 'scanned_count', '3', 'the next window starts after the cursor');
select is(pg_temp.cursor_after(), pg_temp.nth_role(6), 'and moves it to the sixth');
select is((select pg_catalog.count(*)::integer from app.role_talent_study_cursors
  where scanned_total = 6 and laps_completed = 0), 1, 'the cursor counts what it read');
select is((pg_temp.lap() -> 'calls')::text::integer >= 1, true, 'a lap resumes from the cursor and ends');
select is(pg_temp.cursor_after() is null and
  (select laps_completed from app.role_talent_study_cursors) = 1, true,
  'at its end the cursor is back at the start and the lap is counted');
select is((select last_lap_completed_at is not null from app.role_talent_study_cursors), true,
  'with its time');
select is(pg_temp.walk(1) ->> 'scanned_count', '1', 'the next lap starts at the first Role');
select is(pg_temp.cursor_after(), pg_temp.nth_role(1), 'at its key');
select pg_temp.x($q$update app.role_talent_study_cursors set after_role_id = null$q$);
select is(
  (select pg_catalog.jsonb_agg(role_id order by role_id) from (
    select pg_catalog.jsonb_array_elements_text(pg_temp.lap() -> 'listed')::uuid as role_id) as listed_row
   where role_id in (pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), pg_temp.tid(4), pg_temp.tid(5),
     pg_temp.tid(6), pg_temp.tid(40))),
  pg_catalog.jsonb_build_array(pg_temp.tid(1), pg_temp.tid(6), pg_temp.tid(40)),
  'the Roles listed are the active ones with no queued or sampling study: not a draft, an archived Role, one at an archived Company or one with an active study');
select pg_temp.x($q$update app.role_talent_study_cursors set after_role_id = null, laps_completed = 0,
  last_lap_completed_at = null, scanned_total = 0$q$);

-- ---------------------------------------------------------------------------
-- The claim and its order
-- ---------------------------------------------------------------------------

select is(pg_temp.req(7, 1) ->> 'outcome', 'requested', 'three Roles are queued for the claim');
select is(pg_temp.req(8, 1) ->> 'outcome', 'requested', 'in order');
select is(pg_temp.req(9, 1) ->> 'outcome', 'requested', 'of their age');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set requested_at =
  pg_catalog.now() - interval '3 hours' where id = %L$q$, pg_temp.sid(7)));
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set requested_at =
  pg_catalog.now() - interval '2 hours' where id = %L$q$, pg_temp.sid(8)));
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set requested_at =
  pg_catalog.now() - interval '1 hour' where id = %L$q$, pg_temp.sid(9)));
select is(pg_temp.claim() ->> 'outcome', 'claimed', 'a claim names a study');
select is(pg_temp.claim() ->> 'study_id', pg_temp.sid(5)::text,
  'a Member''s request first, though it is the newest');
select is(pg_temp.claim(null, array[pg_temp.sid(5)]) ->> 'study_id', pg_temp.sid(7)::text,
  'then the oldest');
select is(pg_temp.claim(null, array[pg_temp.sid(5), pg_temp.sid(7)]) ->> 'study_id', pg_temp.sid(8)::text,
  'skipping what it is told to');
select is(pg_temp.claim() ->> 'role_id', pg_temp.tid(5)::text, 'it names the Role');
select is(pg_temp.claim() ->> 'brief_fingerprint', pg_temp.fp(1), 'and the fingerprint');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.claim() -> 'settings_json') as key_row (key)),
  'policyVersion,role_study_daily_limit_micro_usd,role_study_feeder_minimum_people,'
  || 'role_study_max_age_days,role_study_minimum_companies,role_study_minimum_sample,'
  || 'role_study_peer_tracking_count,role_study_reserve_micro_usd_per_result,'
  || 'role_study_sample_limit,role_study_size_range_percent,role_study_title_minimum_people',
  'the settings are the ten and the version number');
select is((pg_temp.claim() -> 'settings_json') ->> 'role_study_sample_limit', '300',
  'at the policy''s values');
select is(pg_temp.claim() ->> 'interrupted_count', '0', 'a claim with nothing left behind ends nothing');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set not_before =
  pg_catalog.now() + interval '1 hour' where id = %L$q$, pg_temp.sid(8)));
select is(pg_temp.claim(pg_temp.sid(8)) ->> 'outcome', 'not_due', 'a study held back is not due');
select is(pg_temp.claim(null, array[pg_temp.sid(5), pg_temp.sid(7)]) ->> 'study_id', pg_temp.sid(9)::text,
  'and is passed over');
select is(pg_temp.claim(pg_temp.sid(9)) ->> 'outcome', 'claimed', 'a study named is claimed when due');
select is(pg_temp.claim(pg_temp.sid(9)) ->> 'role_id', pg_temp.tid(9)::text, 'with its Role');
select is(pg_temp.claim(pg_temp.tid(9999)) ->> 'outcome', 'not_found', 'a study that does not exist is not found');
select is(pg_temp.claim(pg_temp.k('A')) ->> 'outcome', 'not_found', 'nor is one that has settled');
select is(pg_temp.claim(null, (select pg_catalog.array_agg(id) from app.role_talent_studies
    where status = 'queued')) ->> 'outcome', 'empty', 'with every study excluded the claim is empty');
select is(pg_temp.wj($q$select * from private.claim_role_talent_study(null, null)$q$) ->> 'outcome',
  'invalid_request', 'an excluded list that is null is invalid');
select is(pg_temp.wj($q$select * from private.claim_role_talent_study(null,
    array[null::uuid])$q$) ->> 'outcome', 'invalid_request', 'and one with a null in it');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.claim_role_talent_study(null,
    array(select pg_catalog.gen_random_uuid() from generate_series(1, 501)))$q$)) ->> 'outcome',
  'invalid_request', 'and one over 500');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set not_before = null where id = %L$q$,
  pg_temp.sid(8)));

-- ---------------------------------------------------------------------------
-- The companies read
-- ---------------------------------------------------------------------------

create function pg_temp.companies(p_study uuid, p_domain text, p_texts text[]) returns jsonb
language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.read_role_talent_study_companies(%L, %L, %L::text[])$q$,
    p_study, p_domain, p_texts))
$function$;
grant execute on function pg_temp.companies(uuid, text, text[]) to public;

select is(pg_temp.companies(pg_temp.sid(9), 'client-a.example', array[]::text[]) ->> 'outcome', 'read',
  'the read answers for a queued study');
select is((pg_temp.companies(pg_temp.sid(9), 'client-a.example', array[]::text[])
    -> 'companies_json' -> 'client') ->> 'marketCompanyId', pg_temp.mid(1)::text,
  'the client is found by its domain');
select is(pg_temp.companies(pg_temp.sid(9), 'client-a.example', array[]::text[])
    -> 'companies_json' -> 'client',
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.mid(1), 'crustCompanyId', '6001',
    'headcount', 100, 'industryKeys', pg_catalog.jsonb_build_array('software'),
    'trackingStatus', 'tracked'),
  'as its key, Crustdata id, headcount, trimmed lower-case industries and status, and nothing else');
select is(pg_temp.companies(pg_temp.sid(9), 'https://WWW.Client-A.example/about', array[]::text[])
    -> 'companies_json' -> 'client' ->> 'marketCompanyId', pg_temp.mid(1)::text,
  'a client domain is read as a host');
select is(pg_temp.companies(pg_temp.sid(9), null, array[]::text[]) -> 'companies_json' -> 'client',
  'null'::jsonb, 'a client with no domain has no row');
select is(pg_temp.companies(pg_temp.sid(9), 'nobody.example', array[]::text[])
    -> 'companies_json' -> 'client', 'null'::jsonb, 'nor does a domain nobody holds');
select is(pg_temp.companies(pg_temp.sid(9), 'client-a.example', array[
    'named-corp.example', 'Dup Name', 'NAMED   dormant', 'named dormant', 'Unknown Co'])
    -> 'companies_json' -> 'unresolvedNamedCount', '3'::jsonb,
  'a name that matches two companies or none is counted and never guessed');
select is((select pg_catalog.jsonb_agg(named_row ->> 'marketCompanyId')
  from pg_catalog.jsonb_array_elements(pg_temp.companies(pg_temp.sid(9), 'client-a.example',
    array['https://Named-Corp.example/jobs', 'Dup Name', 'named dormant', 'Named Corp'])
    -> 'companies_json' -> 'named') as named_row),
  pg_catalog.jsonb_build_array(pg_temp.mid(16)::text, pg_temp.mid(19)::text),
  'the named companies are found by domain and by exact name, a dormant one too, in the brief''s order, each once');
select is((select pg_catalog.jsonb_agg(candidate_row ->> 'marketCompanyId' order by candidate_row ->> 'marketCompanyId')
  from pg_catalog.jsonb_array_elements(pg_temp.companies(pg_temp.sid(9), 'client-a.example',
    array[]::text[]) -> 'companies_json' -> 'candidates') as candidate_row),
  (select pg_catalog.jsonb_agg(pg_temp.mid(item.n)::text order by pg_temp.mid(item.n)::text)
   from (select unnest(array[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 17, 18, 22]) as n) as item),
  'the candidates share the client''s industry: tracked, with a Crustdata id and a headcount, not the client, not a dormant company');
select is(pg_temp.companies(pg_temp.sid(9), 'client-a.example', array[]::text[])
    -> 'companies_json' -> 'candidatesTruncated', 'false'::jsonb, 'and are not cut');
select is((select candidate_row -> 'industryKeys'
  from pg_catalog.jsonb_array_elements(pg_temp.companies(pg_temp.sid(9), 'client-a.example',
    array[]::text[]) -> 'companies_json' -> 'candidates') as candidate_row
  where candidate_row ->> 'marketCompanyId' = pg_temp.mid(4)::text),
  pg_catalog.jsonb_build_array('fintech', 'software'), 'labels are trimmed, lower-cased and sorted');
select is((select candidate_row -> 'industryKeys'
  from pg_catalog.jsonb_array_elements(pg_temp.companies(pg_temp.sid(9), 'client-a.example',
    array[]::text[]) -> 'companies_json' -> 'candidates') as candidate_row
  where candidate_row ->> 'marketCompanyId' = pg_temp.mid(22)::text),
  pg_catalog.jsonb_build_array('software'), 'and an empty label is dropped');
select is((select pg_catalog.jsonb_agg(candidate_row ->> 'marketCompanyId' order by candidate_row ->> 'marketCompanyId')
  from pg_catalog.jsonb_array_elements(pg_temp.companies(pg_temp.sid(9), 'nobody.example',
    array['named-corp.example']) -> 'companies_json' -> 'candidates') as candidate_row),
  pg_catalog.jsonb_build_array(pg_temp.mid(4)::text, pg_temp.mid(16)::text, pg_temp.mid(20)::text),
  'with no client row the candidates share the named companies'' industries');
select is(pg_catalog.strpos(pg_temp.companies(pg_temp.sid(9), 'client-a.example', array['Dup Name',
    'named-corp.example'])::text, 'example'), 0, 'no domain leaves the database');
select is(pg_catalog.strpos(pg_temp.companies(pg_temp.sid(9), 'client-a.example', array['Dup Name',
    'named-corp.example'])::text, 'Peer'), 0, 'and no name');
select is(pg_temp.companies(pg_temp.k('A'), 'client-a.example', array[]::text[]) ->> 'outcome', 'not_found',
  'a study that is not queued is not found');
select is(pg_temp.companies(pg_temp.tid(9999), 'client-a.example', array[]::text[]) ->> 'outcome',
  'not_found', 'and one that does not exist');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_role_talent_study_companies(
    %L, 'client-a.example', null)$q$, pg_temp.sid(9))) ->> 'outcome', 'invalid_request',
  'a null list of names is invalid');
select is(pg_temp.companies(pg_temp.sid(9), 'client-a.example',
    array(select 'Name ' || n::text from generate_series(1, 51) as n)) ->> 'outcome', 'invalid_request',
  'so are 51 names');
select is(pg_temp.companies(pg_temp.sid(9), 'client-a.example', array['  ']) ->> 'outcome',
  'invalid_request', 'an empty name');
select is(pg_temp.companies(pg_temp.sid(9), 'client-a.example', array[pg_catalog.repeat('x', 301)])
    ->> 'outcome', 'invalid_request', 'and one over 300 characters');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.read_role_talent_study_companies(
    %L, 'client-a.example', array[null]::text[])$q$, pg_temp.sid(9))) ->> 'outcome', 'invalid_request',
  'and a null name');
select pg_temp.x($q$insert into app.market_companies (id, exa_company_id, name, domain, crust_company_id,
    crust_match_confidence, industries, latest_headcount, entry_reason)
  select ('00000000-0000-4000-8000-00000374' || pg_catalog.lpad((5100 + n)::text, 4, '0'))::uuid,
    'exa-374-bulk-' || n::text, 'Bulk ' || n::text, 'bulk-' || n::text || '.example',
    (70000 + n)::text, 0.9, array['software'], 10, 'role_target'
  from generate_series(1, 2001) as n$q$);
select is(pg_temp.companies(pg_temp.sid(9), 'client-a.example', array[]::text[])
    -> 'companies_json' -> 'candidatesTruncated', 'true'::jsonb,
  'more than 2000 candidates are cut, and the answer says so');
select is(pg_catalog.jsonb_array_length(pg_temp.companies(pg_temp.sid(9), 'client-a.example',
    array[]::text[]) -> 'companies_json' -> 'candidates'), 2000, 'at 2000, by key');
select pg_temp.x($q$delete from app.market_companies where exa_company_id like 'exa-374-bulk-%'$q$);

-- ---------------------------------------------------------------------------
-- The begin door
-- ---------------------------------------------------------------------------

select is(pg_temp.begin_study(pg_temp.tid(9999), 1) ->> 'outcome', 'not_found', 'begin: no such study');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.begin_role_talent_study(%L, 'zz', %L::jsonb,
    'sales', 'senior', 'director')$q$, pg_temp.sid(7), pg_temp.comparison(array[2, 3]))) ->> 'outcome',
  'invalid_request', 'a fingerprint that is not hex is invalid');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, null, 'other') ->> 'outcome', 'invalid_request',
  'a function with no provider label is invalid');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, null, 'astrology') ->> 'outcome', 'invalid_request',
  'and so is one that is not a function');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, null, 'sales', 'director', 'senior') ->> 'outcome',
  'invalid_request', 'a seniority band whose minimum is above its maximum');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, null, 'sales', 'staff', 'senior') ->> 'outcome',
  'invalid_request', 'or whose level is not on the ladder');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, '{"marketCompanyIds": []}') ->> 'outcome',
  'invalid_request', 'a comparison with keys missing');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, (pg_temp.comparison(array[2])::jsonb
    || '{"extra": 1}')::text) ->> 'outcome', 'invalid_request', 'or one more');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, pg_temp.comparison(array[]::integer[])) ->> 'outcome',
  'invalid_request', 'with no company');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, pg_temp.comparison(array[2, 2])) ->> 'outcome',
  'invalid_request', 'with a company twice');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, (pg_temp.comparison(array[2])::jsonb
    || pg_catalog.jsonb_build_object('marketCompanyIds',
      (select pg_catalog.jsonb_agg(pg_catalog.gen_random_uuid()) from generate_series(1, 51))))::text)
    ->> 'outcome', 'invalid_request', 'with 51 companies');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, (pg_temp.comparison(array[2])::jsonb
    || '{"marketCompanyIds": ["not-a-uuid"]}')::text) ->> 'outcome', 'invalid_request',
  'with an id that is not a uuid');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, pg_temp.comparison(array[2], false, 'made_up'))
    ->> 'outcome', 'invalid_request', 'with a size basis that is not one');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, pg_temp.comparison(array[2], false, 'unknown', 'none',
    '"x"')) ->> 'outcome', 'invalid_request', 'with a headcount that is not a number');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, (pg_temp.comparison(array[2])::jsonb
    || '{"widened": "yes"}')::text) ->> 'outcome', 'invalid_request', 'with widened not a boolean');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, pg_temp.comparison(array[15])) ->> 'outcome',
  'invalid_request', 'a company with no Crustdata id is invalid');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, pg_temp.comparison(array[9999])) ->> 'outcome',
  'invalid_request', 'and one that is not a market company');
select is(pg_temp.st(pg_temp.sid(7)), 'queued|-', 'the study is untouched by the refusals');
select is((select pg_catalog.count(*)::integer from app.talent_intelligence_spend_reservations
  where idempotency_key like 'role-talent-study:' || pg_temp.sid(7)::text || '%'), 0,
  'and no money was held');
select is(pg_temp.begin_study(pg_temp.sid(7), 2) ->> 'outcome', 'brief_changed',
  'a fingerprint that is not the study''s is brief_changed');
select is(pg_temp.st(pg_temp.sid(7)), 'queued|-', 'and nothing is written');

-- the pacing
select pg_temp.gate();
select pg_temp.x($q$update app.crust_token_rate_gate set cooldown_until = pg_catalog.now() + interval '1 hour'
  where singleton$q$);
select is(pg_temp.begin_study(pg_temp.sid(7), 1, null, 'sales', 'senior', 'director', false) ->> 'outcome',
  'waiting', 'a study is not begun while the account''s pacing is in a cooldown');
select is(pg_temp.begin_study(pg_temp.sid(7), 1, null, 'sales', 'senior', 'director', false)
    ->> 'next_eligible_at' is not null, true, 'and the answer says when');
select is(pg_temp.st(pg_temp.sid(7)), 'queued|-', 'the study stays queued');
select is((select pg_catalog.count(*)::integer from app.talent_intelligence_spend_reservations
  where idempotency_key like 'role-talent-study:' || pg_temp.sid(7)::text || '%'), 0, 'with no reservation');

-- admitted
select is(pg_temp.begin_study(pg_temp.sid(7), 1, pg_temp.comparison(array[4, 2, 3], false, 'client_market',
    'named', '120')) ->> 'outcome', 'admitted', 'with the pacing open the study is admitted');
select is((select pg_catalog.to_jsonb(study_row) ->> 'status'
  from app.role_talent_studies as study_row where study_row.id = pg_temp.sid(7)), 'sampling',
  'and is sampling');
select is(pg_temp.begin_study(pg_temp.sid(8), 1, pg_temp.comparison(array[4, 2, 3])) ->> 'outcome',
  'admitted', 'another');
select is(pg_temp.req(10, 1) ->> 'outcome', 'requested', 'a study is queued for the next begin');
select is((select pg_catalog.string_agg(crust_id.value, ',' order by crust_id.position)
  from pg_catalog.jsonb_array_elements_text(pg_temp.begin_study(pg_temp.sid(9), 1,
    pg_temp.comparison(array[4, 2, 3])) -> 'crust_company_ids') with ordinality as crust_id (value, position)),
  '6004,6002,6003', 'the answer returns the Crustdata ids in the comparison''s order');
select is((select pg_catalog.jsonb_build_array(study_row.attempts, study_row.sample_limit,
    study_row.reserved_micro_usd, study_row.credit_price_micro_usd, study_row.function_key,
    study_row.seniority_min, study_row.seniority_max, study_row.size_basis, study_row.industry_source,
    study_row.client_headcount, study_row.comparison_widened, study_row.dispatched_at is not null,
    study_row.not_before is null)
  from app.role_talent_studies as study_row where study_row.id = pg_temp.sid(7)),
  pg_catalog.jsonb_build_array(1, 300, 2700000, 300000, 'sales', 'senior', 'director', 'client_market',
    'named', 120, false, true, true),
  'the study fixes the attempt, the sample limit, the reserve (300 people at $0.009), the credit price and its inputs');
select is((select study_row.comparison_market_company_ids from app.role_talent_studies as study_row
  where study_row.id = pg_temp.sid(7)), array[pg_temp.mid(4), pg_temp.mid(2), pg_temp.mid(3)],
  'and the comparison companies in order');
select is((select pg_catalog.jsonb_build_array(reservation_row.purpose, reservation_row.status,
    reservation_row.reserved_micro_usd)
  from app.talent_intelligence_spend_reservations as reservation_row
  join app.role_talent_studies as study_row on study_row.reservation_id = reservation_row.id
  where study_row.id = pg_temp.sid(7)),
  pg_catalog.jsonb_build_array('role_study', 'reserved', 2700000), 'the reservation is held for role_study');
select is((select reservation_row.idempotency_key from app.talent_intelligence_spend_reservations
    as reservation_row join app.role_talent_studies as study_row
    on study_row.reservation_id = reservation_row.id where study_row.id = pg_temp.sid(7)),
  'role-talent-study:' || pg_temp.sid(7)::text || ':1', 'under the key of the study and the attempt');
select is((select (study_row.policy_version_id = (select id from app.talent_intelligence_policy_versions
    order by version_number desc limit 1))
  from app.role_talent_studies as study_row where study_row.id = pg_temp.sid(7)), true,
  'the study is pinned to the policy version it began under');
select is(pg_temp.begin_study(pg_temp.sid(7), 1) ->> 'outcome', 'not_eligible',
  'a study that is sampling is never begun again');
select is((select pg_catalog.count(*)::integer from app.talent_intelligence_spend_reservations
  where idempotency_key like 'role-talent-study:' || pg_temp.sid(7)::text || '%'), 1,
  'and holds one reservation');
select is((pg_temp.begin_study(pg_temp.sid(10), 1, null) -> 'settings_json') ->> 'role_study_title_minimum_people',
  '3', 'begin answers the settings of the version the study runs under');

-- the daily share
select is(pg_temp.req(11, 1) ->> 'outcome', 'requested', 'a study waits for the share');
select pg_temp.x($q$select private.ensure_talent_intelligence_spend_day(
  pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))$q$);
create function pg_temp.share() returns bigint language sql as $function$
  select pg_temp.q($q$select coalesce(pg_catalog.sum(case reservation_row.status
      when 'reserved' then reservation_row.reserved_micro_usd
      when 'settled' then reservation_row.settled_micro_usd else 0 end), 0)::text
    from app.talent_intelligence_spend_reservations as reservation_row
    join app.talent_intelligence_spend_days as day_row on day_row.id = reservation_row.spend_day_id
    where reservation_row.purpose = 'role_study'
      and day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC',
        pg_catalog.transaction_timestamp()))$q$)::bigint
$function$;
grant execute on function pg_temp.share() to public;
select is(pg_temp.share(), 4 * 2700000::bigint + 300000, 'the share counts what four studies hold and the one settled');
select is(pg_temp.save(pg_catalog.format('{"role_study_daily_limit_micro_usd": %s}',
    pg_temp.share() + 2699999)), 'changed', 'the limit is set to a cent short of one more study');
select is(pg_temp.begin_study(pg_temp.sid(11), 1) ->> 'outcome', 'daily_limit_reached',
  'the next study would pass it');
select is((select pg_catalog.jsonb_build_array(study_row.status,
    study_row.not_before = pg_catalog.timezone('UTC', (pg_temp.today() + 1)::timestamp),
    study_row.reservation_id is null, study_row.attempts)
  from app.role_talent_studies as study_row where study_row.id = pg_temp.sid(11)),
  pg_catalog.jsonb_build_array('queued', true, true, 0),
  'it waits until the next UTC midnight and holds nothing');
select is(pg_temp.share(), 4 * 2700000::bigint + 300000, 'and the share has not moved');
select is(pg_temp.claim(pg_temp.sid(11)) ->> 'outcome', 'not_due', 'it is not due today');
select is(pg_temp.begin_study(pg_temp.sid(11), 1) ->> 'outcome', 'not_eligible', 'nor can it be begun');
select is(pg_temp.save(pg_catalog.format('{"role_study_daily_limit_micro_usd": %s}',
    pg_temp.share() + 2700000)), 'changed', 'the limit is set to exactly one more study');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set not_before = null where id = %L$q$,
  pg_temp.sid(11)));
select is(pg_temp.begin_study(pg_temp.sid(11), 1) ->> 'outcome', 'admitted', 'which then fits to the last cent');
select is(pg_temp.save('{"role_study_daily_limit_micro_usd": 0}'), 'changed', 'a limit of zero pauses studies');
select is(pg_temp.req(12, 1) ->> 'outcome', 'requested', 'a study is queued');
select is(pg_temp.begin_study(pg_temp.sid(12), 1) ->> 'outcome', 'daily_limit_reached', 'and waits');
select is(pg_temp.save('{"role_study_daily_limit_micro_usd": 500000000}'), 'changed', 'the limit is set to its top');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set not_before = null where id = %L$q$,
  pg_temp.sid(12)));

-- the cap
select pg_temp.x($q$update app.talent_intelligence_spend_days as day_row
  set spent_micro_usd = day_row.daily_cap_micro_usd - day_row.held_micro_usd - 2699999
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select is(pg_temp.begin_study(pg_temp.sid(12), 1) ->> 'outcome', 'cap_reached',
  'a study that does not fit under the day''s cap answers cap_reached');
select is((select pg_catalog.jsonb_build_array(study_row.status, study_row.not_before is not null,
    study_row.reservation_id is null)
  from app.role_talent_studies as study_row where study_row.id = pg_temp.sid(12)),
  pg_catalog.jsonb_build_array('queued', true, true), 'it waits for the next day and holds nothing');
select is((select pg_catalog.count(*)::integer from app.talent_intelligence_spend_reservations
  where idempotency_key = 'role-talent-study:' || pg_temp.sid(12)::text || ':1'), 0,
  'there is no reservation for it');
select pg_temp.x($q$update app.talent_intelligence_spend_days as day_row
  set spent_micro_usd = day_row.daily_cap_micro_usd - day_row.held_micro_usd - 2700000
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set not_before = null where id = %L$q$,
  pg_temp.sid(12)));
select is(pg_temp.begin_study(pg_temp.sid(12), 1) ->> 'outcome', 'admitted', 'one that fits to the last cent is admitted');
select pg_temp.x($q$update app.talent_intelligence_spend_days as day_row set spent_micro_usd = 0
  where day_row.spend_date = pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))$q$);

-- ---------------------------------------------------------------------------
-- The end door
-- ---------------------------------------------------------------------------

select is(pg_temp.req(13, 1) ->> 'outcome', 'requested', 'a study is queued to be ended');
select is(pg_temp.keep('E13', pg_temp.sid(13)) is not null, true, 'kept');
select is(pg_temp.endit(pg_temp.k('E13'), 'no_comparison_companies'), 'ended', 'a queued study ends');
select is(pg_temp.st(pg_temp.k('E13')), 'failed|no_comparison_companies', 'failed with the code');
select is((select pg_catalog.jsonb_build_array(study_row.settled_at is not null,
    study_row.reservation_id is null, study_row.cost_micro_usd is null, study_row.dispatched_at is null)
  from app.role_talent_studies as study_row where study_row.id = pg_temp.k('E13')),
  pg_catalog.jsonb_build_array(true, true, true, true), 'settled at once, with no spend');
select is(pg_temp.endit(pg_temp.k('E13'), 'brief_changed'), 'unchanged', 'ending it again changes nothing');
select is(pg_temp.st(pg_temp.k('E13')), 'failed|no_comparison_companies', 'and keeps the first code');
select is(pg_temp.endit(pg_temp.sid(7), 'brief_not_ready'), 'unchanged', 'a sampling study does not end');
select is(pg_temp.endit(pg_temp.sid(7), 'provider_failed'), 'invalid_request', 'a code of the call is not an end code');
select is(pg_temp.endit(pg_temp.sid(7), null), 'invalid_request', 'nor is none');
select is(pg_temp.endit(pg_temp.tid(9999), 'brief_not_ready'), 'not_found', 'no such study');
select is(pg_temp.n(pg_catalog.format($q$select count(*)::text from app.role_talent_studies
  where role_id = %L and status in ('queued', 'sampling')$q$, pg_temp.tid(13))), 0,
  'the Role is free for another study');

-- ---------------------------------------------------------------------------
-- The interrupt of a call a crash left behind
-- ---------------------------------------------------------------------------

select is(pg_temp.keep('S7', pg_temp.sid(7)) is not null, true, 'the study that will be left behind is kept');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set
  dispatched_at = pg_catalog.now() - interval '16 minutes' where id = %L$q$, pg_temp.sid(7)));
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set
  dispatched_at = pg_catalog.now() - interval '14 minutes' where id = %L$q$, pg_temp.sid(8)));
select is(pg_temp.claim(null, (select pg_catalog.array_agg(id) from app.role_talent_studies
    where status = 'queued')) ->> 'interrupted_count', '1', 'a claim settles the call sampling for 16 minutes');
select is(pg_temp.claim(pg_temp.sid(8)) ->> 'outcome', 'busy', 'a study sampling for 14 minutes is busy');
select is(pg_temp.st(pg_temp.sid(8)), 'sampling|-', 'and untouched');
select is(pg_temp.st(pg_temp.k('S7')), 'failed|interrupted', 'as failed and interrupted');
select is((select pg_catalog.jsonb_build_array(study_row.cost_micro_usd, study_row.credits_used_milli is null,
    study_row.settled_at is not null)
  from app.role_talent_studies as study_row where study_row.id = pg_temp.k('S7')),
  pg_catalog.jsonb_build_array(2700000, true, true), 'charged its reserve, with no credits reported');
select is(pg_temp.complete(pg_temp.k('S7'), 'failed', '0', 'null', 'provider_unavailable') ->> 'outcome',
  'unchanged', 'a study the claim already settled is unchanged when the worker comes back to it');
select is((select reservation_row.settled_micro_usd from app.talent_intelligence_spend_reservations
    as reservation_row where reservation_row.idempotency_key = 'role-talent-study:' || pg_temp.k('S7')::text
      || ':1'), 2700000::bigint, 'and the spend is not settled twice');
select is(pg_temp.st(pg_temp.k('S7')), 'failed|interrupted', 'nor the study changed');

-- ---------------------------------------------------------------------------
-- The complete door
-- ---------------------------------------------------------------------------

select is(pg_temp.keep('S8', pg_temp.sid(8)) is not null, true, 'the studies sampling are kept by name');
select is(pg_temp.keep('S9', pg_temp.sid(9)) is not null, true, 'in turn');
select is(pg_temp.keep('S10', pg_temp.sid(10)) is not null, true, 'in turn');
select is(pg_temp.keep('S11', pg_temp.sid(11)) is not null, true, 'in turn');
select is(pg_temp.keep('S12', pg_temp.sid(12)) is not null, true, 'in turn');
create function pg_temp.reservation(p_study uuid, p_attempt integer default 1) returns jsonb
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_array(reservation_row.status,
      reservation_row.settled_micro_usd, reservation_row.cost_reported)::text
    from app.talent_intelligence_spend_reservations as reservation_row
    where reservation_row.idempotency_key = 'role-talent-study:' || %L || ':' || %L$q$,
    p_study, p_attempt))::jsonb
$function$;
create function pg_temp.fields(p_study uuid, p_columns text) returns jsonb language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_array(%s)::text
    from app.role_talent_studies where id = %L$q$, p_columns, p_study))::jsonb
$function$;
create function pg_temp.child_count(p_table text, p_study uuid) returns integer language sql as $function$
  select pg_temp.n(pg_catalog.format($q$select pg_catalog.count(*)::text from app.%I where study_id = %L$q$,
    p_table, p_study))
$function$;
grant execute on function pg_temp.reservation(uuid, integer), pg_temp.fields(uuid, text),
  pg_temp.child_count(text, uuid) to public;

-- a sample of 30, settled at the credits reported
select is(pg_temp.complete(pg_temp.k('S8'), 'sampled', '5000', 'null', null, pg_temp.result(30)),
  pg_catalog.jsonb_build_object('outcome', 'recorded', 'status', 'completed', 'result_code', null),
  'a sample of 30 is completed');
select is(pg_temp.fields(pg_temp.k('S8'), 'status, result_code, sample_size, provider_row_count, dropped_count,
    pool_estimate, median_role_tenure_months, role_tenure_sample_size, feeders_omitted, titles_omitted,
    credits_used_milli, cost_micro_usd, settled_at is not null, reservation_id is not null'),
  pg_catalog.jsonb_build_array('completed', null, 30, 32, 2, 4200, 14, 26, 2, 0, 5000, 1500000, true, true),
  'with its counts, the two employers under the floor omitted, the cost at 5 credits and $0.30 a credit, and the reservation kept');
select is(pg_temp.reservation(pg_temp.k('S8')), pg_catalog.jsonb_build_array('settled', 1500000, true),
  'the reservation is settled at that cost, reported');
select is(pg_temp.child_count('role_talent_study_feeders', pg_temp.k('S8')), 4, 'four feeders are stored, none of fewer than three people');
select is(pg_temp.child_count('role_title_families', pg_temp.k('S8')), 2, 'and two title families');
select is((select pg_catalog.string_agg(feeder_row.rank::text || ':' || coalesce(feeder_row.market_company_id::text, '-'),
    ',' order by feeder_row.rank)
  from app.role_talent_study_feeders as feeder_row where feeder_row.study_id = pg_temp.k('S8')),
  '1:' || pg_temp.mid(2)::text || ',2:' || pg_temp.mid(3)::text || ',3:-,4:-',
  'each provider id is mapped to the market company that holds it, and a company Provena does not know and a name-only employer to none');
select is((select pg_catalog.jsonb_build_array(feeder_row.employer_key, feeder_row.provider_company_id,
    feeder_row.company_name, feeder_row.people_count, feeder_row.share_bp, feeder_row.median_tenure_months,
    feeder_row.tenure_sample_size, feeder_row.early_joiner_count, feeder_row.early_joiner_known_count)
  from app.role_talent_study_feeders as feeder_row
  where feeder_row.study_id = pg_temp.k('S8') and feeder_row.rank = 1),
  pg_catalog.jsonb_build_array('crust:6002', '6002', 'Peer Two', 9, 3000, 20, 8, 2, 5),
  'a feeder keeps its count, share, median with its size and early joiner counts');
select is((select pg_catalog.jsonb_build_array(title_row.normalized_title, title_row.title, title_row.people_count)
  from app.role_title_families as title_row where title_row.study_id = pg_temp.k('S8') and title_row.ordinal = 2),
  pg_catalog.jsonb_build_array(null, 'AE', 5), 'and a title its family and count');
select is(pg_temp.complete(pg_temp.k('S8'), 'sampled', '5000', 'null', null, pg_temp.result(30)) ->> 'outcome',
  'unchanged', 'a second complete changes nothing');
select is(pg_temp.child_count('role_talent_study_feeders', pg_temp.k('S8')), 4, 'and stores nothing twice');
select is(pg_temp.reservation(pg_temp.k('S8')), pg_catalog.jsonb_build_array('settled', 1500000, true),
  'nor settles twice');

-- thin, empty and unreported
select is(pg_temp.complete(pg_temp.k('S9'), 'sampled', '4000', 'null', null, pg_temp.result(29)) ->> 'status',
  'thin', 'a sample of 29 is thin');
select is(pg_temp.fields(pg_temp.k('S9'), 'status, sample_size, cost_micro_usd'),
  pg_catalog.jsonb_build_array('thin', 29, 1200000), 'its counts are stored, at 4 credits');
select is(pg_temp.child_count('role_talent_study_feeders', pg_temp.k('S9')), 4, 'with its feeders');
select is(pg_temp.complete(pg_temp.k('S10'), 'sampled', '1000', 'null', null, pg_temp.result(0)) ->> 'status',
  'thin', 'an empty answer is thin');
select is(pg_temp.fields(pg_temp.k('S10'), 'status, sample_size, provider_row_count, dropped_count,
    median_role_tenure_months, role_tenure_sample_size, cost_micro_usd'),
  pg_catalog.jsonb_build_array('thin', 0, 2, 2, null, 0, 300000), 'with no sample, no median and the cost of its call');
select is(pg_temp.child_count('role_talent_study_feeders', pg_temp.k('S10')) +
  pg_temp.child_count('role_title_families', pg_temp.k('S10')), 0, 'and no feeder or title');
select is(pg_temp.complete(pg_temp.k('S11'), 'sampled', 'null', 'null', null, pg_temp.result(30)) ->> 'status',
  'completed', 'a sample the provider reported no credits for is completed');
select is(pg_temp.fields(pg_temp.k('S11'), 'cost_micro_usd, credits_used_milli'),
  pg_catalog.jsonb_build_array(2700000, null), 'at the reserve');
select is(pg_temp.reservation(pg_temp.k('S11')), pg_catalog.jsonb_build_array('settled', 2700000, false),
  'which is settled as an estimate, not reported');

-- a call the provider refused is sent back
select is(pg_temp.complete(pg_temp.k('S12'), 'refused', 'null', '3600000', 'provider_rate_limited'),
  pg_catalog.jsonb_build_object('outcome', 'released', 'status', 'queued', 'result_code', null),
  'a refused call releases the study');
select is(pg_temp.reservation(pg_temp.k('S12')), pg_catalog.jsonb_build_array('not_sent', 0, false),
  'and settles its reservation without a cost');
select is(pg_temp.fields(pg_temp.k('S12'), 'status, attempts, reservation_id is null, dispatched_at is null,
    policy_version_id is null, comparison_market_company_ids is null, function_key is null,
    sample_limit is null, cost_micro_usd is null, not_before > pg_catalog.now() + interval ''59 minutes'''),
  pg_catalog.jsonb_build_array('queued', 1, true, true, true, true, true, true, true, true),
  'it is queued again with the attempt counted, every field of the call cleared and a time to wait');
select is((select cooldown_until > pg_catalog.clock_timestamp() + interval '59 minutes'
  from app.crust_token_rate_gate where singleton), true, 'and the account''s pacing waits as long');
select pg_temp.x($q$update app.crust_token_rate_gate set cooldown_until = null where singleton$q$);
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set not_before = null where id = %L$q$,
  pg_temp.k('S12')));
select is(pg_temp.begin_study(pg_temp.k('S12'), 1) ->> 'outcome', 'admitted', 'the study is begun again');
select is(pg_temp.reservation(pg_temp.k('S12'), 2), pg_catalog.jsonb_build_array('reserved', null, null),
  'under a key of the second attempt');
select is(pg_temp.complete(pg_temp.k('S12'), 'not_sent', 'null', 'null', 'provider_credits_exhausted')
  ->> 'outcome', 'released', 'a call that was never sent is released the same way');
select is(pg_temp.fields(pg_temp.k('S12'), 'status, attempts, not_before > pg_catalog.clock_timestamp() + interval ''14 minutes'''),
  pg_catalog.jsonb_build_array('queued', 2, true), 'for at least 15 minutes');
select pg_temp.x(pg_catalog.format($q$update app.role_talent_studies set not_before = null where id = %L$q$,
  pg_temp.k('S12')));
select is(pg_temp.begin_study(pg_temp.k('S12'), 1) ->> 'outcome', 'admitted', 'a third attempt');
select is(pg_temp.complete(pg_temp.k('S12'), 'refused', 'null', 'null', 'provider_rate_limited'),
  pg_catalog.jsonb_build_object('outcome', 'recorded', 'status', 'failed', 'result_code', 'retries_exhausted'),
  'a third refusal ends the study');
select is(pg_temp.fields(pg_temp.k('S12'), 'attempts, reservation_id is null, cost_micro_usd is null,
    settled_at is not null, dispatched_at is null'),
  pg_catalog.jsonb_build_array(3, true, true, true, true), 'with no spend');

-- a call that failed or may have been charged
create function pg_temp.fail_case(p_role integer, p_answer text, p_credits text, p_code text) returns jsonb
language plpgsql as $function$
declare study_id uuid;
begin
  study_id := pg_temp.sampling(p_role);
  perform pg_temp.complete(study_id, p_answer, p_credits, 'null', p_code);
  return pg_catalog.jsonb_build_array(pg_temp.st(study_id),
    pg_temp.fields(study_id, 'cost_micro_usd, credits_used_milli'), pg_temp.reservation(study_id));
end
$function$;
grant execute on function pg_temp.fail_case(integer, text, text, text) to public;
select is(pg_temp.fail_case(14, 'failed', '3000', 'provider_response_malformed'),
  pg_catalog.jsonb_build_array('failed|payload_refused', pg_catalog.jsonb_build_array(900000, 3000),
    pg_catalog.jsonb_build_array('settled', 900000, true)),
  'an answer the provider charged for and the adapter could not read is payload_refused and settled at the credits');
select is(pg_temp.fail_case(15, 'failed', '0', 'provider_unavailable'),
  pg_catalog.jsonb_build_array('failed|provider_failed', pg_catalog.jsonb_build_array(0, 0),
    pg_catalog.jsonb_build_array('settled', 0, true)),
  'a failure that reported no charge is provider_failed at no cost');
select is(pg_temp.fail_case(16, 'failed', 'null', 'provider_response_oversized'),
  pg_catalog.jsonb_build_array('failed|payload_refused', pg_catalog.jsonb_build_array(2700000, null),
    pg_catalog.jsonb_build_array('settled', 2700000, false)),
  'an oversized answer with no credits is settled at the reserve');
select is(pg_temp.fail_case(17, 'ambiguous', 'null', 'provider_timeout'),
  pg_catalog.jsonb_build_array('failed|provider_ambiguous', pg_catalog.jsonb_build_array(2700000, null),
    pg_catalog.jsonb_build_array('settled', 2700000, false)),
  'a call that may have been charged is provider_ambiguous at the reserve');
select is(pg_temp.fail_case(18, 'failed', '500', 'provider_response_over_cardinality') -> 0, '"failed|payload_refused"'::jsonb,
  'an answer with more rows than asked for is payload_refused');

-- an answer that was paid for and cannot be read still settles the spend
create function pg_temp.bad_case(p_role integer, p_result text) returns jsonb language plpgsql as $function$
declare study_id uuid;
begin
  study_id := pg_temp.sampling(p_role);
  perform pg_temp.complete(study_id, 'sampled', '1000', 'null', null, p_result);
  return pg_catalog.jsonb_build_array(pg_temp.st(study_id), pg_temp.reservation(study_id),
    pg_temp.child_count('role_talent_study_feeders', study_id)
    + pg_temp.child_count('role_title_families', study_id));
end
$function$;
grant execute on function pg_temp.bad_case(integer, text) to public;
create function pg_temp.bad_expect() returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_array('failed|payload_refused',
    pg_catalog.jsonb_build_array('settled', 300000, true), 0)
$function$;
grant execute on function pg_temp.bad_expect() to public;
select is(pg_temp.bad_case(19, pg_temp.result(30, '{"personName": "x"}')), pg_temp.bad_expect(),
  'an answer with one key more is payload_refused, its spend settled');
select is(pg_temp.bad_case(20, pg_temp.res_without('titles')), pg_temp.bad_expect(), 'one key fewer');
select is(pg_temp.bad_case(21, (pg_catalog.jsonb_set(pg_temp.result()::jsonb, '{feeders,0,shareBp}', '1'))::text),
  pg_temp.bad_expect(), 'a share that is not the floor of the count over the sample');
select is(pg_temp.bad_case(22, (pg_catalog.jsonb_set(pg_temp.result()::jsonb, '{feeders,1,peopleCount}', '10'))::text), pg_temp.bad_expect(), 'feeders that are not in order of their people');
select is(pg_temp.bad_case(23, (pg_catalog.jsonb_set(pg_temp.result()::jsonb, '{titles,1,peopleCount}', '2'))::text),
  pg_temp.bad_expect(), 'a title below the minimum of the policy version the study ran under');
select is(pg_temp.bad_case(24, (pg_catalog.jsonb_set(pg_temp.result()::jsonb, '{providerRowCount}', '99'))::text),
  pg_temp.bad_expect(), 'a sample and dropped rows that do not add up to the rows returned');
select is(pg_temp.bad_case(25, (pg_catalog.jsonb_set(pg_temp.result()::jsonb, '{feeders,0,providerCompanyId}', '"6003"'))::text),
  pg_temp.bad_expect(), 'a provider id that is not the one in the employer key');
select is(pg_temp.bad_case(26, 'null'), pg_temp.bad_expect(), 'a sampled answer with no counts');
select is(pg_temp.bad_case(27, (pg_catalog.jsonb_set(pg_catalog.jsonb_set(pg_temp.result()::jsonb,
    '{feeders,1,employerKey}', '"crust:6002"'), '{feeders,1,providerCompanyId}', '"6002"'))::text),
  pg_temp.bad_expect(), 'an employer twice');
select is(pg_temp.bad_case(28, (pg_catalog.jsonb_set(pg_temp.result()::jsonb, '{feeders,1,rank}', '3'))::text),
  pg_temp.bad_expect(), 'ranks that are not numbered from one');
select is(pg_temp.bad_case(29, (pg_catalog.jsonb_set(pg_temp.result()::jsonb, '{titles,1}',
    '{"normalizedTitle": "Account Executive", "title": "Account Executive", "peopleCount": 5}'::jsonb))::text),
  pg_temp.bad_expect(), 'a title family twice');
select is(pg_temp.bad_case(30, (pg_catalog.jsonb_set(pg_temp.result()::jsonb, '{feeders,0,companyName}', '" padded "'))::text),
  pg_temp.bad_expect(), 'a name that is not trimmed');
select is(pg_temp.bad_case(31, (pg_catalog.jsonb_set(pg_temp.result()::jsonb, '{medianRoleTenureMonths}', 'null'))::text),
  pg_temp.bad_expect(), 'a median left out of a sample that has one');

-- arguments
select is(pg_temp.keep('S32', pg_temp.sampling(32)) is not null, true, 'a study is sampling for the refusals');
select is(pg_temp.complete(pg_temp.k('S32'), 'made_up') ->> 'outcome', 'invalid_request', 'an answer that is not one');
select is(pg_temp.complete(pg_temp.k('S32'), 'failed', '-1', 'null', 'provider_unavailable') ->> 'outcome',
  'invalid_request', 'credits below zero');
select is(pg_temp.complete(pg_temp.k('S32'), 'failed', '1000001', 'null', 'provider_unavailable') ->> 'outcome',
  'invalid_request', 'above a thousand');
select is(pg_temp.complete(pg_temp.k('S32'), 'refused', '5', 'null', 'provider_rate_limited') ->> 'outcome',
  'invalid_request', 'credits for a call that was refused');
select is(pg_temp.complete(pg_temp.k('S32'), 'failed', '0', '5', 'provider_unavailable') ->> 'outcome',
  'invalid_request', 'a retry-after for a call that was not refused');
select is(pg_temp.complete(pg_temp.k('S32'), 'refused', 'null', '86400251', 'provider_rate_limited') ->> 'outcome',
  'invalid_request', 'a retry-after over a day');
select is(pg_temp.complete(pg_temp.k('S32'), 'sampled', '1000', 'null', 'provider_unavailable',
  pg_temp.result()) ->> 'outcome', 'invalid_request', 'an error code with a sampled answer');
select is(pg_temp.complete(pg_temp.k('S32'), 'failed', '0', 'null', 'made_up') ->> 'outcome',
  'invalid_request', 'an error code that is not the adapter''s');
select is(pg_temp.complete(pg_temp.k('S32'), 'failed', '0') ->> 'outcome', 'invalid_request',
  'a failed answer with no code');
select is(pg_temp.complete(pg_temp.k('S32'), 'failed', '0', 'null', 'provider_unavailable', pg_temp.result())
  ->> 'outcome', 'invalid_request', 'counts with an answer that has none');
select is(pg_temp.complete(null, 'failed') ->> 'outcome', 'invalid_request', 'no study');
select is(pg_temp.complete(pg_temp.tid(9999), 'failed', '0', 'null', 'provider_unavailable') ->> 'outcome',
  'not_found', 'a study that does not exist');
select is(pg_temp.st(pg_temp.k('S32')), 'sampling|-', 'the refusals changed nothing');
select is(pg_temp.complete(pg_temp.k('S32'), 'failed', '0', 'null', 'provider_timeout') ->> 'result_code',
  'provider_failed', 'and a failed answer ends it');
select is(pg_temp.complete(pg_temp.k('S8'), 'failed', '0', 'null', 'provider_unavailable') ->> 'outcome',
  'unchanged', 'a settled study is unchanged');

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

create function pg_temp.load(p_role integer) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.load_role_talent_study(%L)$q$, pg_temp.tid(p_role)))
$function$;
create function pg_temp.mload(p_role integer, p_actor integer default 11,
  p_auth text default '00000000-0000-4000-8000-000000037401') returns jsonb language sql as $function$
  select pg_temp.jj(pg_catalog.format(
    $q$select * from private.load_role_talent_study_for_member(%L, %L, %L)$q$,
    pg_temp.tid(p_actor), p_auth, pg_temp.tid(p_role)))
$function$;
create function pg_temp.keys(p_object jsonb) returns text language sql as $function$
  select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(p_object) as key_row (key)
$function$;
grant execute on function pg_temp.load(integer), pg_temp.mload(integer, integer, text),
  pg_temp.keys(jsonb) to public;

select is(pg_temp.load(8) ->> 'outcome', 'loaded', 'the worker reads a Role''s study');
select is(pg_temp.keys(pg_temp.load(8) -> 'study_json'),
  'briefFingerprint,comparisonCompanyCount,feeders,hiddenFeederCount,industrySource,medianRoleTenureMonths,'
  || 'poolEstimate,quality,ranAt,roleId,roleTenureSampleSize,sampleSize,sizeBasis,studyId,titles,widened',
  'with exactly these keys');
select is(pg_temp.load(8) -> 'study_json' ->> 'studyId', pg_temp.k('S8')::text, 'it is the study that completed');
select is((pg_temp.load(8) -> 'study_json') - 'ranAt' - 'feeders' - 'titles',
  pg_catalog.jsonb_build_object('studyId', pg_temp.k('S8'), 'roleId', pg_temp.tid(8), 'quality', 'usable',
    'briefFingerprint', pg_temp.fp(1), 'widened', false, 'sizeBasis', 'client_stage',
    'industrySource', 'client', 'comparisonCompanyCount', 3, 'sampleSize', 30, 'poolEstimate', 4200,
    'medianRoleTenureMonths', 14, 'roleTenureSampleSize', 26, 'hiddenFeederCount', 2),
  'its figures, with the sizes the medians are over');
select is(pg_temp.load(8) -> 'study_json' ->> 'ranAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$', 'true',
  'and when it ran');
select is((select pg_catalog.jsonb_agg((feeder_row ->> 'rank')::integer order by (feeder_row ->> 'rank')::integer)
  from pg_catalog.jsonb_array_elements(pg_temp.load(8) -> 'study_json' -> 'feeders') as feeder_row),
  '[1, 2, 3, 4]'::jsonb, 'a feeder of fewer than three people is stored and not returned');
select is(pg_temp.keys(pg_temp.load(8) -> 'study_json' -> 'feeders' -> 0),
  'companyName,earlyJoinerCount,earlyJoinerKnownCount,marketCompanyId,medianTenureMonths,peopleCount,'
  || 'providerCompanyId,rank,shareBp,tenureSampleSize',
  'a feeder has exactly these keys');
select is(pg_temp.load(8) -> 'study_json' -> 'feeders' -> 0 ->> 'marketCompanyId', pg_temp.mid(2)::text,
  'and the market company it is');
select is(pg_temp.load(8) -> 'study_json' -> 'titles',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('normalizedTitle', 'Account Executive', 'title', 'Account Executive',
      'peopleCount', 12),
    pg_catalog.jsonb_build_object('normalizedTitle', null, 'title', 'AE', 'peopleCount', 5)),
  'the titles are in their order');
select is(pg_temp.load(8) -> 'active_json', 'null'::jsonb, 'no study is active');
select is((select pg_catalog.count(*)::integer from pg_catalog.unnest(array['reservation', 'cost',
    'idempotency', 'requested_by', 'credit', 'correlation']) as word (value)
  where pg_catalog.strpos(pg_temp.load(8)::text, word.value) > 0), 0,
  'no reservation, cost, key, Member or credit leaves the database');
select is(pg_temp.load(9) -> 'study_json' ->> 'quality', 'thin', 'a thin study says so');
select is(pg_temp.load(10) -> 'study_json' -> 'feeders', '[]'::jsonb, 'an empty study has no feeders');
select is(pg_temp.load(10) -> 'study_json' -> 'titles', '[]'::jsonb, 'or titles');
select is(pg_temp.load(7) -> 'study_json', 'null'::jsonb, 'a Role whose only study failed has none to read');
select is(pg_temp.load(14) -> 'study_json', 'null'::jsonb, 'nor does a Role whose study failed');
select is(pg_temp.load(9999) ->> 'outcome', 'role_not_found', 'a Role that does not exist');
select is(pg_temp.load(3) ->> 'outcome', 'loaded', 'an archived Role is read like another');
select is(pg_temp.save('{"role_study_feeder_minimum_people": 5}'), 'changed', 'the feeder minimum is raised to five');
select is((select pg_catalog.jsonb_agg((feeder_row ->> 'rank')::integer order by (feeder_row ->> 'rank')::integer)
  from pg_catalog.jsonb_array_elements(pg_temp.load(8) -> 'study_json' -> 'feeders') as feeder_row),
  '[1, 2]'::jsonb, 'and a read hides what is now small');
select is(pg_temp.load(8) -> 'study_json' ->> 'hiddenFeederCount', '4', 'counting it');
select is(pg_temp.save('{"role_study_feeder_minimum_people": 2}'), 'invalid_request',
  'the minimum cannot be set under three, so no figure points at one or two people');
select is(pg_temp.save('{"role_study_feeder_minimum_people": 3}'), 'changed', 'it is set back to three');

-- a failure leaves the study in place
select is(pg_temp.req(8, 2, 'role8-new') ->> 'outcome', 'requested', 'a new fingerprint is queued for Role 8');
select is(pg_temp.load(8) -> 'active_json' ->> 'status', 'queued', 'the reader sees it');
select is(pg_temp.keys(pg_temp.load(8) -> 'active_json'), 'requestedAt,status,studyId', 'with these keys only');
select is(pg_temp.load(8) -> 'study_json' ->> 'studyId', pg_temp.k('S8')::text, 'and still the study that completed');
select is(pg_temp.endit(pg_temp.sid(8), 'brief_not_ready'), 'ended', 'it ends failed');
select is(pg_temp.load(8) -> 'study_json' ->> 'studyId', pg_temp.k('S8')::text,
  'a failed study never replaces the one before it');
select is(pg_temp.load(8) -> 'active_json', 'null'::jsonb, 'and nothing is active');
select is(pg_temp.req(8, 3, 'role8-newer') ->> 'outcome', 'requested', 'another is queued');
select is(pg_temp.keep('S8b', pg_temp.sid(8)) is not null, true, 'kept');
select pg_temp.gate();
select is(pg_temp.begin_study(pg_temp.k('S8b'), 3) ->> 'outcome', 'admitted', 'begun');
select is(pg_temp.complete(pg_temp.k('S8b'), 'failed', '0', 'null', 'provider_unavailable') ->> 'status', 'failed',
  'and fails after its call');
select is(pg_temp.load(8) -> 'study_json' ->> 'studyId', pg_temp.k('S8')::text, 'the earlier study is still the one read');

-- the latest of two usable studies is the newer
select is(pg_temp.req(11, 2, 'role11-new') ->> 'outcome', 'requested', 'Role 11 has a new fingerprint');
select is(pg_temp.keep('S11b', pg_temp.sampling(11, 2)) is not null, true, 'whose study is sampling');
select is(pg_temp.complete(pg_temp.k('S11b'), 'sampled', '1000', 'null', null, pg_temp.result(29)) ->> 'status',
  'thin', 'and completes thin');
select is(pg_temp.load(11) -> 'study_json' ->> 'briefFingerprint', pg_temp.fp(2),
  'the read returns the study that settled last');
select is(pg_temp.load(11) -> 'study_json' ->> 'quality', 'thin', 'with its quality');

-- the Member door
select is(pg_temp.mload(8) ->> 'outcome', 'loaded', 'an active Member reads a Role''s study');
select is(pg_temp.mload(8) -> 'study_json', pg_temp.load(8) -> 'study_json', 'the same as the worker does');
select is(pg_temp.keys(pg_temp.mload(8)), 'active_json,outcome,study_json', 'with exactly these keys');
select is(pg_temp.mload(8, 12, '00000000-0000-4000-8000-000000037402') ->> 'outcome', 'actor_forbidden',
  'a revoked Member is forbidden');
select is(pg_temp.mload(8, 11, '00000000-0000-4000-8000-000000037499') ->> 'outcome', 'actor_forbidden',
  'and a wrong auth user');
select is(pg_temp.mload(3, 12, '00000000-0000-4000-8000-000000037402') ->> 'outcome', 'actor_forbidden',
  'the actor is checked before the Role');
select is(pg_temp.mload(3) ->> 'outcome', 'role_not_found', 'an archived Role is not found');
select is(pg_temp.mload(4) ->> 'outcome', 'role_not_found', 'nor one at an archived Company');
select is(pg_temp.mload(9999) ->> 'outcome', 'role_not_found', 'nor one that does not exist');
select is(pg_temp.mload(2) ->> 'outcome', 'loaded', 'a draft Role is read');

-- ---------------------------------------------------------------------------
-- The peers
-- ---------------------------------------------------------------------------

create function pg_temp.peers(p_study uuid, p_limit integer) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.read_role_talent_study_feeder_peers(%L, %L)$q$,
    p_study, p_limit))
$function$;
grant execute on function pg_temp.peers(uuid, integer) to public;
select is(pg_temp.peers(pg_temp.k('S8'), 5) -> 'peers_json',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('providerCompanyId', '6900', 'companyName', 'Unknown Co')),
  'the peers are the visible feeders with a Crustdata id that nobody tracks: not a tracked company, not a name-only employer');
select pg_temp.x($q$update app.market_companies set tracking_status = 'dormant', quiet_since = pg_catalog.now()::date
  where id = '00000000-0000-4000-8000-000003745003'$q$);
select is((select pg_catalog.jsonb_agg(peer_row ->> 'providerCompanyId')
  from pg_catalog.jsonb_array_elements(pg_temp.peers(pg_temp.k('S8'), 5) -> 'peers_json') as peer_row),
  '["6003", "6900"]'::jsonb, 'a dormant company is asked for again, in the order of rank');
select is(pg_catalog.jsonb_array_length(pg_temp.peers(pg_temp.k('S8'), 1) -> 'peers_json'), 1, 'at most the limit');
select is(pg_temp.peers(pg_temp.k('S8'), 0) -> 'peers_json', '[]'::jsonb, 'a limit of zero asks for none');
select is(pg_temp.keys(pg_temp.peers(pg_temp.k('S8'), 5) -> 'peers_json' -> 0), 'companyName,providerCompanyId',
  'a peer is its provider id and its name');
select is(pg_temp.peers(pg_temp.k('S8'), 26) ->> 'outcome', 'invalid_request', 'a limit over 25 is invalid');
select is(pg_temp.peers(pg_temp.k('S8'), -1) ->> 'outcome', 'invalid_request', 'or under zero');
select is(pg_temp.peers(pg_temp.k('S12'), 5) ->> 'outcome', 'not_ready', 'a study that did not complete has none');
select is(pg_temp.peers(pg_temp.tid(9999), 5) ->> 'outcome', 'not_found', 'a study that does not exist');
select is(pg_temp.peers(pg_temp.k('S9'), 5) ->> 'outcome', 'read', 'a thin study has peers too');
select is(pg_temp.save('{"role_study_feeder_minimum_people": 5}'), 'changed', 'with the feeder minimum at five');
select is((select pg_catalog.jsonb_agg(peer_row ->> 'providerCompanyId')
  from pg_catalog.jsonb_array_elements(pg_temp.peers(pg_temp.k('S8'), 5) -> 'peers_json') as peer_row),
  '["6003"]'::jsonb, 'a feeder under it is not a peer');
select is(pg_temp.save('{"role_study_feeder_minimum_people": 3}'), 'changed', 'and set back');

-- ---------------------------------------------------------------------------
-- A feeder of fewer than three people is never stored
-- ---------------------------------------------------------------------------

create function pg_temp.one_feeder(p_people integer, p_key text, p_id text, p_name text) returns text
language sql as $function$
  select pg_temp.result(30, pg_catalog.jsonb_build_object('feeders', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('rank', 1, 'employerKey', p_key, 'providerCompanyId', p_id,
      'companyName', p_name, 'peopleCount', p_people, 'shareBp', (p_people * 10000) / 30,
      'medianTenureMonths', null, 'tenureSampleSize', 0, 'earlyJoinerCount', 0,
      'earlyJoinerKnownCount', 0)), 'feedersOmitted', 1)::text)
$function$;
grant execute on function pg_temp.one_feeder(integer, text, text, text) to public;
select is(pg_temp.trap(pg_catalog.format($q$insert into app.role_talent_study_feeders
    (study_id, rank, employer_key, provider_company_id, company_name, people_count, share_bp,
     tenure_sample_size, early_joiner_count, early_joiner_known_count)
  values (%L, 90, 'name:two people', null, 'Two People', 2, 0, 0, 0, 0)$q$, pg_temp.k('S8'))),
  'role_talent_study_feeders_people_check', 'a feeder row of two people is refused by the table');
select is(pg_temp.bad_case(33, pg_temp.one_feeder(2, 'name:two people', null, 'Two People')),
  pg_temp.bad_expect(), 'an answer that carries an employer of two people is payload_refused, nothing stored');
select is(pg_temp.bad_case(34, pg_temp.one_feeder(1, 'name:one person', null, 'One Person')),
  pg_temp.bad_expect(), 'and one of a single person');
select is(pg_temp.complete(pg_temp.sampling(35), 'sampled', '1000', 'null', null,
    pg_temp.one_feeder(3, 'name:three people', null, 'Three People')) ->> 'status', 'completed',
  'an employer of three people is the least that is stored');

-- ---------------------------------------------------------------------------
-- A study that cannot read its companies ends with no spend
-- ---------------------------------------------------------------------------

select is(pg_temp.req(36, 1) ->> 'outcome', 'requested', 'a study is requested');
select is(pg_temp.endit(pg_temp.sid(36), 'companies_unreadable'), 'ended', 'it ends for companies the worker cannot read');
select is(pg_temp.st(pg_catalog.format('%s', (select study_row.id from app.role_talent_studies as study_row
    where study_row.role_id = pg_temp.tid(36)))::uuid), 'failed|companies_unreadable',
  'failed, with that code');
select is((select pg_catalog.count(*)::integer from app.role_talent_studies as study_row
  where study_row.role_id = pg_temp.tid(36) and study_row.reservation_id is not null), 0, 'and no reservation');

-- ---------------------------------------------------------------------------
-- The truncation of the candidates is recorded on the study
-- ---------------------------------------------------------------------------

select is(pg_temp.req(37, 1) ->> 'outcome', 'requested', 'a study is requested for a truncated read');
select is(pg_temp.begin_study(pg_temp.sid(37), 1, pg_temp.comparison(array[2, 3, 4], false, 'client_stage',
    'client', '100', true)) ->> 'outcome', 'admitted', 'it begins');
select is(pg_temp.fields(pg_temp.sid(37), 'comparison_candidates_truncated'), pg_catalog.jsonb_build_array(true),
  'and the study keeps that the candidates were cut');
select is(pg_temp.complete(pg_temp.sid(37), 'refused', 'null', '1000', 'provider_rate_limited') ->> 'outcome',
  'released', 'a refusal returns it to the queue');
select is(pg_temp.fields(pg_temp.sid(37), 'comparison_candidates_truncated'), pg_catalog.jsonb_build_array(null),
  'with no comparison kept');
select is(pg_temp.begin_study(pg_temp.sid(37), 1, (pg_temp.comparison(array[2, 3, 4])::jsonb
    - 'candidatesTruncated')::text, 'sales', 'senior', 'director', false) ->> 'outcome', 'invalid_request',
  'a comparison without the flag is refused');
select is(pg_temp.begin_study(pg_temp.sid(37), 1, (pg_temp.comparison(array[2, 3, 4])::jsonb
    || '{"candidatesTruncated": "yes"}'::jsonb)::text, 'sales', 'senior', 'director', false) ->> 'outcome',
  'invalid_request', 'and one whose flag is not a boolean');

-- ---------------------------------------------------------------------------
-- The candidates are cut at 2000, and the flag says whether more were there
-- ---------------------------------------------------------------------------

select pg_temp.x($q$select pg_temp.mk_market(91, 'Bulk Client', 'bulk-client.example', '7000001', array['bulk374'], 100)$q$);
select pg_temp.x($q$insert into app.market_companies (id, exa_company_id, name, domain, crust_company_id,
  crust_match_confidence, industries, latest_headcount, entry_reason, tracking_status)
select pg_catalog.gen_random_uuid(), 'exa-374-bulk-' || bulk.n::text, 'Bulk ' || bulk.n::text,
  'bulk-' || bulk.n::text || '.example', (7100000 + bulk.n)::text, 0.9, array['bulk374'], 100,
  'role_target', 'tracked'
from pg_catalog.generate_series(1, 2000) as bulk (n)$q$);
create function pg_temp.bulk(p_study uuid) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_array_length(pg_temp.companies(p_study, 'bulk-client.example', array[]::text[])
      -> 'companies_json' -> 'candidates'),
    pg_temp.companies(p_study, 'bulk-client.example', array[]::text[])
      -> 'companies_json' -> 'candidatesTruncated')
$function$;
grant execute on function pg_temp.bulk(uuid) to public;
select is(pg_temp.req(38, 1) ->> 'outcome', 'requested', 'a study is requested for the bulk read');
select is(pg_temp.bulk(pg_temp.sid(38)), pg_catalog.jsonb_build_array(2000, false),
  'exactly 2000 candidates are all returned and the read is not truncated');
select pg_temp.x($q$insert into app.market_companies (id, exa_company_id, name, domain, crust_company_id,
  crust_match_confidence, industries, latest_headcount, entry_reason, tracking_status)
values (pg_catalog.gen_random_uuid(), 'exa-374-bulk-2001', 'Bulk 2001', 'bulk-2001.example', '7102001',
  0.9, array['bulk374'], 100, 'role_target', 'tracked')$q$);
select is(pg_temp.bulk(pg_temp.sid(38)), pg_catalog.jsonb_build_array(2000, true),
  'one more company gives the first 2000 by key and a truncated read');

-- ---------------------------------------------------------------------------
-- A company's industry keys are bounded, and the door gives what the tracker compares
-- ---------------------------------------------------------------------------

select pg_temp.x($q$select pg_temp.mk_market(92, 'Many Industries', 'many-industries.example', '7000002',
  (select pg_catalog.array_agg('Ind' || pg_catalog.lpad(label.n::text, 3, '0'))
    || array[pg_catalog.repeat('x', 250), E'\tTabbed ']
   from pg_catalog.generate_series(1, 150) as label (n)), 100)$q$);
create function pg_temp.keys_of(p_domain text) returns jsonb language sql as $function$
  select pg_temp.companies(pg_temp.sid(38), p_domain, array[]::text[]) -> 'companies_json' -> 'client' -> 'industryKeys'
$function$;
grant execute on function pg_temp.keys_of(text) to public;
select is(pg_catalog.jsonb_array_length(pg_temp.keys_of('many-industries.example')), 100,
  'a company with more than a hundred labels gives the first hundred in key order');
select is((select pg_catalog.max(pg_catalog.char_length(key_text))::integer
  from pg_catalog.jsonb_array_elements_text(pg_temp.keys_of('many-industries.example')) as key_row (key_text)),
  7, 'and none longer than 200 characters (the tab key is the longest at 7), the 250-character label left out');
select is(pg_temp.keys_of('many-industries.example') -> 0, '"\ttabbed"'::jsonb,
  'a label is trimmed of spaces only, so a tab stays and the first key in code point order is the tab');

-- ---------------------------------------------------------------------------
-- A peer is a feeder with a name of its own
-- ---------------------------------------------------------------------------

create function pg_temp.two_feeders() returns text language sql as $function$
  select pg_temp.result(30, pg_catalog.jsonb_build_object('feeders', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('rank', 1, 'employerKey', 'crust:6991', 'providerCompanyId', '6991',
      'companyName', 'crust:6991', 'peopleCount', 5, 'shareBp', 1666, 'medianTenureMonths', null,
      'tenureSampleSize', 0, 'earlyJoinerCount', 0, 'earlyJoinerKnownCount', 0),
    pg_catalog.jsonb_build_object('rank', 2, 'employerKey', 'crust:6992', 'providerCompanyId', '6992',
      'companyName', 'Named Unknown', 'peopleCount', 4, 'shareBp', 1333, 'medianTenureMonths', null,
      'tenureSampleSize', 0, 'earlyJoinerCount', 0, 'earlyJoinerKnownCount', 0)), 'feedersOmitted', 2)::text)
$function$;
grant execute on function pg_temp.two_feeders() to public;
select pg_temp.complete(pg_temp.sampling(39), 'sampled', '1000', 'null', null, pg_temp.two_feeders());
select is((select pg_catalog.jsonb_agg(peer_row ->> 'providerCompanyId')
  from pg_catalog.jsonb_array_elements(pg_temp.peers((select study_row.id from app.role_talent_studies as study_row
    where study_row.role_id = pg_temp.tid(39)), 5) -> 'peers_json') as peer_row), '["6992"]'::jsonb,
  'a feeder whose only name is its key is not offered as a peer');

select * from finish();
rollback;
