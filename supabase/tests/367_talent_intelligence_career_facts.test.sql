-- PRO-759. Career facts: a person's stored work history as one summary and one stint per job, each stint linked
-- to a tracked market company by an exact identifier. Every story the database can see is below: the objects
-- and grants, the table checks, the claim and its projection (nothing private can leave it), the write door's
-- every outcome and refusal, the links, the relink, the deletion on redaction, merge and unusable snapshots, and
-- the count of unlinked employers. The suite makes no provider call and builds the payloads the way the worker's
-- builder writes them.
--
-- The whole suite is one transaction, so every row it writes is undone with it. Each claim starts after the
-- lowest id this suite uses, and the answers a claim is read for name this suite's people only.
begin;
select plan(303);

create temporary table cf_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into cf_objects (signature, runtime_role, volatility) values
  ('private.person_employment_seniority_is_known(text)', null, 'i'),
  ('private.person_career_month_is_valid(date, text)', null, 'i'),
  ('private.person_career_facts_snapshot_is_usable(text, integer, timestamp with time zone)', null, 'i'),
  ('private.person_career_facts_figures_month_is_valid(date)', null, 's'),
  ('private.person_employment_stint_link(text, text, text)', null, 's'),
  ('private.career_history_scalar(jsonb, text)', null, 'i'),
  ('private.career_history_entries(text, integer, jsonb)', null, 'i'),
  ('private.career_history_of_snapshot(text, integer, jsonb)', null, 'i'),
  ('private.career_facts_json_keys_are(jsonb, text[])', null, 'i'),
  ('private.career_facts_json_integer(jsonb, numeric, numeric)', null, 'i'),
  ('private.career_facts_json_text(jsonb, integer)', null, 'i'),
  ('private.career_facts_json_month(jsonb, jsonb)', null, 'i'),
  ('private.person_career_facts_payload_is_valid(text, jsonb)', null, 's'),
  ('private.delete_redacted_person_career_facts()', null, 'v'),
  ('private.claim_people_for_career_facts(integer, integer, integer, date, uuid)', 'provena_worker', 's'),
  ('private.write_person_career_facts(uuid, uuid, integer, date, jsonb)', 'provena_worker', 'v'),
  ('private.delete_person_career_facts(uuid)', 'provena_worker', 'v'),
  ('private.relink_person_employment_stints(integer, uuid)', 'provena_worker', 'v'),
  ('private.read_unlinked_employer_counts(integer, integer)', 'provena_worker', 's'),
  ('private.read_career_facts_walk(text)', 'provena_worker', 's'),
  ('private.advance_career_facts_walk(text, uuid, uuid)', 'provena_worker', 'v');
grant select on cf_objects to public;

create temporary table cf_tables (name text primary key) on commit drop;
insert into cf_tables (name) values ('person_career_facts'), ('person_employment_stints'), ('career_facts_walks');
grant select on cf_tables to public;


-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129171438'
    and revision.minimum_runtime_revision = '20261129125525'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from cf_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  21, 'the fourteen helpers and the seven doors exist');
select has_function('private', 'claim_people_for_career_facts',
  array['integer', 'integer', 'integer', 'date', 'uuid'], 'the claim door exists');
select has_function('private', 'write_person_career_facts',
  array['uuid', 'uuid', 'integer', 'date', 'jsonb'], 'the write door exists');
select has_function('private', 'delete_person_career_facts', array['uuid'], 'the delete door exists');
select has_function('private', 'relink_person_employment_stints', array['integer', 'uuid'],
  'the relink door exists');
select has_function('private', 'read_unlinked_employer_counts', array['integer', 'integer'],
  'the unlinked employer read exists');
select has_function('private', 'read_career_facts_walk', array['text'], 'the walk cursor read exists');
select has_function('private', 'advance_career_facts_walk', array['text', 'uuid', 'uuid'],
  'the walk cursor advance exists');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text
    || ':' || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname collate "C")
  from pg_catalog.pg_proc as proc_row
  join cf_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure),
  'advance_career_facts_walk:v:true:true,'
  || 'career_facts_json_integer:i:true:true,career_facts_json_keys_are:i:true:true,'
  || 'career_facts_json_month:i:true:true,career_facts_json_text:i:true:true,'
  || 'career_history_entries:i:true:true,career_history_of_snapshot:i:true:true,'
  || 'career_history_scalar:i:true:true,claim_people_for_career_facts:s:true:true,'
  || 'delete_person_career_facts:v:true:true,delete_redacted_person_career_facts:v:true:true,'
  || 'person_career_facts_figures_month_is_valid:s:true:true,'
  || 'person_career_facts_payload_is_valid:s:true:true,'
  || 'person_career_facts_snapshot_is_usable:i:true:true,person_career_month_is_valid:i:true:true,'
  || 'person_employment_seniority_is_known:i:true:true,person_employment_stint_link:s:true:true,'
  || 'read_career_facts_walk:s:true:true,'
  || 'read_unlinked_employer_counts:s:true:true,relink_person_employment_stints:v:true:true,'
  || 'write_person_career_facts:v:true:true',
  'the claim, the reads and the pure helpers are stable or immutable, the doors that write volatile, each security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from cf_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('provena_dataset_reader'), ('anon'), ('authenticated'),
    ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'only the worker runs each door, and no role runs a helper or the trigger function');
select function_privs_are('private', 'write_person_career_facts',
  array['uuid', 'uuid', 'integer', 'date', 'jsonb'], 'provena_worker', array['EXECUTE'],
  'the worker runtime can write facts');
select function_privs_are('private', 'write_person_career_facts',
  array['uuid', 'uuid', 'integer', 'date', 'jsonb'], 'provena_web', array[]::text[],
  'the web runtime cannot');
select function_privs_are('private', 'claim_people_for_career_facts',
  array['integer', 'integer', 'integer', 'date', 'uuid'], 'provena_dataset_reader', array[]::text[],
  'the dataset reader cannot claim');
select function_privs_are('private', 'person_employment_stint_link', array['text', 'text', 'text'],
  'provena_worker', array[]::text[], 'the worker runtime cannot run the link helper directly');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-759.%'),
  21, 'twenty-one functions carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  join cf_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
  where object_row.runtime_role is not null
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like '%Closed outcomes:%'),
  6, 'each door that answers an outcome states its closed outcomes');

-- ---------------------------------------------------------------------------
-- The tables
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from cf_tables as table_row
  where pg_catalog.to_regclass('app.' || table_row.name) is not null), 3, 'the three tables exist');
select is((select pg_catalog.count(*)::integer from cf_tables as table_row
  join pg_catalog.pg_class as class_row on class_row.oid = ('app.' || table_row.name)::pg_catalog.regclass
  where class_row.relrowsecurity), 3, 'each has row-level security');
select is((select pg_catalog.count(*)::integer
  from cf_tables as table_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('public')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.' || table_row.name,
    privilege.privilege_name)),
  0, 'no runtime role and not the dataset reader holds a privilege on any of them');
select is((select pg_catalog.string_agg(table_row.name || '=' || policy_row.polname, ',' order by table_row.name collate "C")
  from cf_tables as table_row
  join pg_catalog.pg_policy as policy_row
    on policy_row.polrelid = ('app.' || table_row.name)::pg_catalog.regclass),
  'career_facts_walks=backup_select,person_career_facts=backup_select,person_employment_stints=backup_select',
  'the backup role reads each through one policy');
select is((select pg_catalog.count(*)::integer from cf_tables as table_row
  where pg_catalog.has_table_privilege('provena_backup', 'app.' || table_row.name, 'select')), 3,
  'and holds select on each');
select is((select pg_catalog.max(named.length) < 63
  from (select pg_catalog.char_length(conname::text) as length from pg_catalog.pg_constraint
      where conrelid in (select pg_catalog.to_regclass('app.' || name) from cf_tables)
    union all select pg_catalog.char_length(indexname::text) from pg_catalog.pg_indexes
      where schemaname = 'app' and tablename in (select name from cf_tables)
    union all select pg_catalog.char_length(proc_row.proname::text) from pg_catalog.pg_proc as proc_row
      join cf_objects as object_row on proc_row.oid = object_row.signature::pg_catalog.regprocedure
    union all select pg_catalog.char_length(name) from cf_tables) as named), true,
  'every identifier this change adds is under the 63 character cut');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate "C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'person_employment_stints'),
  'person_employment_stints_company_idx,person_employment_stints_ordinal_key,'
  || 'person_employment_stints_pkey,person_employment_stints_source_key,person_employment_stints_span_key',
  'the stints keep the index their company foreign key needs and their keys, and the relink reads them through the primary key');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate "C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'career_facts_walks'),
  'career_facts_walks_pkey', 'a walk cursor is found by its key and needs nothing else');
select is((select pg_catalog.string_agg(trigger_row.tgname, ',' order by trigger_row.tgname collate "C")
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid in (select pg_catalog.to_regclass('app.' || name) from cf_tables)
    and not trigger_row.tgisinternal), null, 'no table has a trigger');
select ok((select pg_catalog.pg_get_triggerdef(trigger_row.oid)
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
    and trigger_row.tgname = 'person_profile_snapshots_career_facts_redaction')
  like '%AFTER UPDATE OF profile_redacted_at ON app.person_profile_snapshots FOR EACH ROW WHEN (((old.profile_redacted_at IS NULL) AND (new.profile_redacted_at IS NOT NULL)))%',
  'a trigger on the snapshots follows a redaction and nothing else');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
    and trigger_row.tgname = 'person_profile_snapshots_immutable' and not trigger_row.tgisinternal), 1,
  'the immutability guard of the snapshots is untouched');

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000367' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.mo() returns date language sql as $function$
  select pg_catalog.date_trunc('month', pg_catalog.transaction_timestamp() at time zone 'UTC')::date
$function$;
create function pg_temp.pmo() returns date language sql as $function$
  select (pg_temp.mo() - interval '1 month')::date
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
create function pg_temp.n(p_sql text) returns integer language sql as $function$
  select pg_temp.q(p_sql)::integer
$function$;
-- One statement under the worker runtime, as the row it answers in json.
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
-- Every row a statement answers under the worker runtime, as a json array.
create function pg_temp.wja(p_sql text) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_worker;
  execute 'select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(answer)), ''[]''::jsonb) from ('
    || p_sql || ') as answer' into result;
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
grant execute on function pg_temp.tid(integer), pg_temp.mo(), pg_temp.pmo(), pg_temp.q(text),
  pg_temp.x(text), pg_temp.n(text), pg_temp.wj(text), pg_temp.wja(text), pg_temp.trap(text) to public;

-- The claim door as the worker, looking at up to p_scan people after p_after, which starts below every id this
-- suite uses.
create function pg_temp.claim(p_limit integer, p_rule integer, p_month date,
  p_after uuid default pg_temp.tid(0), p_scan integer default 10000) returns jsonb language sql
as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.claim_people_for_career_facts(%L, %L, %L, %L, %L::uuid)$q$,
    p_limit, p_scan, p_rule, p_month, p_after))
$function$;
-- A claim answer as "person:action:reason" in order, the person being the fixture number. A person this
-- suite did not make is left out.
create function pg_temp.brief(p_answer jsonb) returns text language sql as $function$
  select pg_catalog.string_agg(
    (pg_catalog.right(element.value ->> 'personId', 4)::integer)::text || ':'
      || (element.value ->> 'action') || ':' || (element.value ->> 'reason'),
    ',' order by element.position)
  from pg_catalog.jsonb_array_elements(p_answer -> 'people') with ordinality as element(value, position)
  where (element.value ->> 'personId') like '00000000-0000-4000-8000-00000367%'
$function$;
create function pg_temp.write(p_person integer, p_snapshot integer, p_rule integer, p_month date,
  p_facts jsonb) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.write_person_career_facts(%L, %L, %L, %L, %L::jsonb)$q$,
    pg_temp.tid(p_person), pg_temp.tid(p_snapshot), p_rule, p_month, p_facts))
$function$;
create function pg_temp.outcome(p_answer jsonb) returns text language sql as $function$
  select p_answer ->> 'outcome'
$function$;
create function pg_temp.ign(p_answer jsonb) returns void language plpgsql as $function$
begin
  null;
end
$function$;
grant execute on function pg_temp.claim(integer, integer, date, uuid, integer) to public;
grant execute on function pg_temp.brief(jsonb), pg_temp.write(integer, integer, integer, date, jsonb),
  pg_temp.outcome(jsonb), pg_temp.ign(jsonb) to public;

-- One stint of a built payload, as the builder writes it, with any key replaced by p_over.
create function pg_temp.stint(p_ordinal integer, p_source text, p_index integer, p_span integer,
  p_title_ordinal integer, p_over jsonb default '{}'::jsonb) returns jsonb language sql
as $function$
  select pg_catalog.jsonb_build_object(
    'ordinal', p_ordinal, 'source', p_source, 'sourceIndex', p_index,
    'employerName', 'Acme Career', 'providerCompanyId', '1001', 'employerDomain', null,
    'title', 'Engineer', 'functionKey', 'engineering', 'seniorityMin', 'unknown',
    'seniorityMax', 'unknown', 'startMonth', '2020-01-01', 'startPrecision', 'month',
    'endMonth', null, 'endPrecision', null, 'isCurrent', p_source = 'current',
    'spanOrdinal', p_span, 'titleOrdinal', p_title_ordinal,
    'spanStartMonth', '2020-01-01', 'spanStartPrecision', 'month',
    'spanEndMonth', null, 'spanEndPrecision', null, 'spanIsCurrent', p_source = 'current')
    || p_over
$function$;
-- A built payload with its figures, with any key replaced by p_over.
create function pg_temp.facts(p_stints jsonb, p_over jsonb default '{}'::jsonb) returns jsonb
language sql as $function$
  select pg_catalog.jsonb_build_object(
    'buildStatus', 'built', 'historyTruncated', false,
    'employerCount', (select pg_catalog.count(distinct stint.value ->> 'spanOrdinal')
      from pg_catalog.jsonb_array_elements(p_stints) as stint(value)),
    'currentStintOrdinal', 1, 'monthsAtCurrentEmployer', 10, 'monthsInCurrentTitle', 10,
    'titleChangesAtCurrentEmployer', 0, 'monthsSinceLastTitleChange', null,
    'promotionsAtCurrentEmployerHeuristic', 0, 'promotedIntoCurrentTitleHeuristic', false,
    'stints', p_stints) || p_over
$function$;
-- The history of the first person: three employers, a title change and a promotion at the current one.
create function pg_temp.history_one() returns jsonb language sql as $function$
  select pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'past', 1, 1, 1, pg_catalog.jsonb_build_object(
      'employerName', 'Unlinked Co', 'providerCompanyId', '424242', 'title', 'Analyst',
      'startMonth', '2015-06-01', 'endMonth', '2017-12-01', 'endPrecision', 'month',
      'spanStartMonth', '2015-06-01', 'spanEndMonth', '2017-12-01', 'spanEndPrecision', 'month')),
    pg_temp.stint(2, 'past', 0, 2, 1, pg_catalog.jsonb_build_object(
      'startMonth', '2018-01-01', 'endMonth', '2023-01-01', 'endPrecision', 'month',
      'spanStartMonth', '2018-01-01', 'spanIsCurrent', true)),
    pg_temp.stint(3, 'current', 0, 2, 2, pg_catalog.jsonb_build_object(
      'title', 'Staff Engineer', 'startMonth', '2023-01-01', 'seniorityMin', 'lead',
      'seniorityMax', 'lead', 'spanStartMonth', '2018-01-01')),
    pg_temp.stint(4, 'past', 2, 3, 1, pg_catalog.jsonb_build_object(
      'employerName', 'Domain Only', 'providerCompanyId', null,
      'employerDomain', 'beta-career.example.test', 'title', 'Analyst', 'startMonth', null,
      'startPrecision', null, 'spanStartMonth', null, 'spanStartPrecision', null))),
    pg_catalog.jsonb_build_object(
      'currentStintOrdinal', 3, 'monthsAtCurrentEmployer', 105, 'monthsInCurrentTitle', 45,
      'titleChangesAtCurrentEmployer', 1, 'monthsSinceLastTitleChange', 45,
      'promotionsAtCurrentEmployerHeuristic', 1, 'promotedIntoCurrentTitleHeuristic', true,
      'historyTruncated', true))
$function$;
-- A one-job payload for an Exa person: the employer is the given Exa company id.
create function pg_temp.exa_history(p_company text, p_name text default 'Exa Employer')
returns jsonb language sql as $function$
  select pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'current', 0, 1, 1, pg_catalog.jsonb_build_object(
      'employerName', p_name, 'providerCompanyId', p_company))))
$function$;
grant execute on function pg_temp.stint(integer, text, integer, integer, integer, jsonb),
  pg_temp.facts(jsonb, jsonb), pg_temp.history_one(), pg_temp.exa_history(text, text) to public;

-- ---------------------------------------------------------------------------
-- Fixtures: market companies, people and their snapshots
-- ---------------------------------------------------------------------------

set local role provena_migrator;

insert into app.market_companies (id, exa_company_id, name, domain, crust_company_id,
  crust_match_confidence, entry_reason) values
  (pg_temp.tid(9001), 'exa-a', 'Acme Career', 'acme-career.example.test', '1001', 0.9, 'role_target'),
  (pg_temp.tid(9002), 'exa-b', 'Beta Career', 'beta-career.example.test', '1002', 0.9, 'role_target'),
  (pg_temp.tid(9003), 'exa-c', 'Gamma Career', null, null, null, 'role_target');
-- Whatever the company rows' own trigger attached, these identifiers exist.
insert into app.market_company_identifiers (market_company_id, kind, value, source) values
  (pg_temp.tid(9001), 'exa_id', 'exa-a', 'market_row'),
  (pg_temp.tid(9001), 'crust_id', '1001', 'market_row'),
  (pg_temp.tid(9001), 'domain', 'acme-career.example.test', 'market_row'),
  (pg_temp.tid(9002), 'exa_id', 'exa-b', 'market_row'),
  (pg_temp.tid(9002), 'crust_id', '1002', 'market_row'),
  (pg_temp.tid(9002), 'domain', 'beta-career.example.test', 'market_row'),
  (pg_temp.tid(9003), 'exa_id', 'exa-c', 'market_row')
on conflict (kind, value) do nothing;

-- A Crustdata v4 profile carrying every kind of personal data and a key the projection does not know.
create function pg_temp.profile_v4() returns jsonb language sql as $function$
  select $json$
  {"schemaVersion": 4, "fullName": "PRIVATE_FULL_NAME", "headline": "PRIVATE_HEADLINE",
   "location": "PRIVATE_LOCATION", "linkedinUrl": "https://www.linkedin.com/in/private-slug",
   "photoUrl": "https://example.test/PRIVATE_PHOTO.png", "currentCompanyName": "Acme Career",
   "currentTitle": "Staff Engineer",
   "schools": [{"name": "PRIVATE_SCHOOL", "degree": "PRIVATE_DEGREE", "location": "PRIVATE_SCHOOL_PLACE",
     "startDate": {"precision": "year", "value": "2008"}, "endDate": {"precision": "year", "value": "2012"}}],
   "collectionEvidence": {"employmentTruncated": true,
     "currentEmployment": {"omittedByLimitCount": 0, "receivedCount": 1, "invalidWithinLimitCount": 0},
     "pastEmployment": {"omittedByLimitCount": 3, "receivedCount": 23, "invalidWithinLimitCount": 0},
     "schools": {"omittedByLimitCount": 0, "receivedCount": 1, "invalidWithinLimitCount": 0}},
   "currentEmployment": [{"companyId": 1001, "employerName": "Acme Career",
     "employerDomain": "acme-career.example.test", "title": "Staff Engineer",
     "startDate": {"precision": "month", "value": "2023-01"}, "endDate": null,
     "extra": "PRIVATE_ENTRY_EXTRA"}],
   "pastEmployment": [
     {"companyId": 1001, "employerName": "Acme Career", "employerDomain": "acme-career.example.test",
      "title": "Engineer", "startDate": {"precision": "month", "value": "2018-01"},
      "endDate": {"precision": "month", "value": "2023-01"}},
     {"companyId": 424242, "employerName": "Unlinked Co", "title": "Analyst",
      "startDate": {"precision": "day", "value": "2015-06-10", "note": "PRIVATE_DATE_NOTE"},
      "endDate": {"precision": "year", "value": "2017"}},
     {"companyId": null, "employerName": "Domain Only", "employerDomain": "beta-career.example.test",
      "title": "Analyst", "startDate": null, "endDate": null},
     "PRIVATE_NOT_AN_OBJECT"]}
  $json$::jsonb
$function$;
create function pg_temp.profile_v3() returns jsonb language sql as $function$
  select $json$
  {"schemaVersion": 3, "fullName": "PRIVATE_FULL_NAME_V3", "location": "PRIVATE_LOCATION",
   "collectionEvidence": {
     "currentEmployment": {"omittedByLimitCount": 0, "receivedCount": 1, "invalidWithinLimitCount": 0},
     "pastEmployment": {"omittedByLimitCount": 0, "receivedCount": 0, "invalidWithinLimitCount": 0},
     "schools": {"omittedByLimitCount": 0, "receivedCount": 0, "invalidWithinLimitCount": 0}},
   "currentEmployment": [{"companyId": 1002, "employerName": "Beta Career", "employerDomain": "beta-career.example.test",
     "title": "Account Executive", "startDate": {"precision": "day", "value": "2022-05-10"}, "endDate": null}],
   "pastEmployment": [], "schools": []}
  $json$::jsonb
$function$;
create function pg_temp.profile_v5() returns jsonb language sql as $function$
  select $json$
  {"schemaVersion": 5, "fullName": "PRIVATE_FULL_NAME_V5", "firstName": "PRIVATE_FIRST",
   "exaPersonId": "PRIVATE_EXA_PERSON", "linkedinUrl": "https://www.linkedin.com/in/private-exa",
   "location": "PRIVATE_LOCATION", "observedAt": "2026-11-01T00:00:00Z",
   "profileText": "PRIVATE_PROFILE_TEXT about a career", "headline": "PRIVATE_HEADLINE",
   "schools": [{"name": "PRIVATE_SCHOOL_V5", "degree": "PRIVATE_DEGREE", "startYear": 2008, "endYear": 2012}],
   "currentEmployment": [{"providerCompanyId": "exa-a", "employerName": "Acme Career",
     "title": "Product Manager", "location": "PRIVATE_JOB_LOCATION",
     "startDate": {"precision": "month", "value": "2021-03"}, "endDate": null}],
   "pastEmployment": [{"providerCompanyId": "exa-unknown", "employerName": "Elsewhere Ltd",
     "title": "Associate", "location": "PRIVATE_JOB_LOCATION",
     "startDate": {"precision": "year", "value": "2018"}, "endDate": {"precision": "year", "value": "2021"}}]}
  $json$::jsonb
$function$;
create function pg_temp.mkp(p_n integer, p_provider text, p_schema integer, p_profile jsonb)
returns void language plpgsql as $function$
begin
  insert into app.people (id, full_name) values (pg_temp.tid(p_n), 'PRIVATE_PERSON_NAME');
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, provider, full_name,
    profile_json, content_checksum, observed_at)
  values (pg_temp.tid(100 + p_n), pg_temp.tid(p_n), p_schema, p_provider, 'PRIVATE_PERSON_NAME',
    p_profile, 'checksum-' || p_n::text, pg_catalog.now());
  update app.people set current_profile_snapshot_id = pg_temp.tid(100 + p_n)
  where id = pg_temp.tid(p_n);
end
$function$;
-- A second snapshot of a person, made their current one when p_current.
create function pg_temp.mks(p_n integer, p_snapshot integer, p_provider text, p_schema integer,
  p_profile jsonb, p_current boolean) returns void language plpgsql as $function$
begin
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, provider, full_name,
    profile_json, content_checksum, observed_at)
  values (pg_temp.tid(p_snapshot), pg_temp.tid(p_n), p_schema, p_provider, 'PRIVATE_PERSON_NAME',
    p_profile, 'checksum-' || p_snapshot::text, pg_catalog.now());
  if p_current then
    update app.people set current_profile_snapshot_id = pg_temp.tid(p_snapshot)
    where id = pg_temp.tid(p_n);
  end if;
end
$function$;

select pg_temp.mkp(1, 'crust', 4, pg_temp.profile_v4());
select pg_temp.mkp(2, 'crust', 3, pg_temp.profile_v3());
select pg_temp.mkp(3, 'exa', 5, pg_temp.profile_v5());
select pg_temp.mkp(4, 'import', 1, '{"schemaVersion": 1, "fullName": "PRIVATE_IMPORT"}'::jsonb);
select pg_temp.mkp(5, 'crust', 4, pg_temp.profile_v4());
update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
  profile_redacted_at = pg_catalog.transaction_timestamp() where id = pg_temp.tid(105);
insert into app.people (id, full_name) values (pg_temp.tid(7), 'PRIVATE_PERSON_NAME');
select pg_temp.mkp(6, 'crust', 4, pg_temp.profile_v4());
select pg_temp.mkp(8, 'exa', 5, pg_temp.profile_v5());
select pg_temp.mkp(9, 'exa', 5, pg_temp.profile_v5());
select pg_temp.mkp(10, 'crust', 4, pg_temp.profile_v4());
select pg_temp.mkp(11, 'crust', 4, pg_temp.profile_v4());
select pg_temp.mkp(12, 'crust', 4, pg_temp.profile_v4());
select pg_temp.mkp(13, 'crust', 4, pg_temp.profile_v4());
select pg_temp.mkp(14, 'crust', 4, pg_temp.profile_v4());
select pg_temp.mkp(15, 'exa', 5, pg_temp.profile_v5());
reset role;

-- ---------------------------------------------------------------------------
-- The table checks
-- ---------------------------------------------------------------------------

-- A facts row as columns, with any column replaced, for the person 15 (no facts yet).
create function pg_temp.facts_row(p_over jsonb default '{}'::jsonb) returns text language sql
as $function$
  select pg_catalog.format($q$insert into app.person_career_facts
    select (jsonb_populate_record(null::app.person_career_facts, %L::jsonb)).*$q$,
    pg_catalog.jsonb_build_object(
      'person_id', pg_temp.tid(15), 'profile_snapshot_id', pg_temp.tid(115), 'provider', 'exa',
      'profile_schema_version', 5, 'rule_version', 1, 'figures_as_of', pg_temp.mo(),
      'build_status', 'built', 'history_truncated', false, 'stint_count', 2, 'employer_count', 1,
      'current_stint_ordinal', 1, 'months_at_current_employer', 5, 'months_in_current_title', 5,
      'months_since_last_title_change', null, 'title_changes_at_current_employer', 0,
      'promotions_at_current_employer_heuristic', 0, 'promoted_into_current_title_heuristic', false,
      'built_at', pg_catalog.transaction_timestamp())
      || p_over)
$function$;
grant execute on function pg_temp.facts_row(jsonb) to public;

select is(pg_temp.trap(pg_temp.facts_row()), 'ok', 'a well-formed facts row is accepted');
select is(pg_temp.trap(pg_temp.facts_row('{"provider": "crust"}')), 'person_career_facts_schema_check',
  'a Crustdata row with an Exa schema version is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"profile_schema_version": 4}')),
  'person_career_facts_schema_check', 'an Exa row with a Crustdata schema version is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"provider": "import"}')), 'person_career_facts_provider_check',
  'an import provider is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"rule_version": 0}')), 'person_career_facts_rule_version_check',
  'a rule version of zero is refused');
select is(pg_temp.trap(pg_temp.facts_row(pg_catalog.jsonb_build_object(
    'figures_as_of', pg_temp.mo() + 1))), 'person_career_facts_figures_check',
  'a figures date that is not a month start is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"figures_as_of": "2025-12-01"}')),
  'person_career_facts_figures_check', 'a figures month before the floor is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"build_status": "pending"}')), 'person_career_facts_status_check',
  'an unknown build status is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"employer_count": 3}')), 'person_career_facts_counts_check',
  'more employers than stints is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"current_stint_ordinal": 3}')), 'person_career_facts_current_check',
  'a current stint beyond the stint count is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"months_in_current_title": 1201}')),
  'person_career_facts_months_check', 'a month figure above 1200 is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"promotions_at_current_employer_heuristic": 40}')),
  'person_career_facts_title_changes_check', 'forty promotions are refused');
select is(pg_temp.trap(pg_temp.facts_row('{"build_status": "unreadable"}')),
  'person_career_facts_unreadable_check', 'an unreadable row with stints and figures is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"current_stint_ordinal": null}')),
  'person_career_facts_no_current_check', 'figures about a current job without one are refused');
select is(pg_temp.trap(pg_temp.facts_row('{"months_since_last_title_change": 3}')),
  'person_career_facts_last_change_check', 'a months-since-change without a change is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"profile_snapshot_id": "00000000-0000-4000-8000-000003670103"}')),
  'person_career_facts_snapshot_fkey', 'a snapshot of another person is refused');
select is(pg_temp.trap(pg_temp.facts_row('{"person_id": "00000000-0000-4000-8000-0000036799ff"}')),
  'person_career_facts_person_fkey', 'a person that does not exist is refused');

-- A stint row on top of a facts row for the person 15, with any column replaced.
select pg_temp.x(pg_temp.facts_row());
create function pg_temp.stint_row(p_over jsonb default '{}'::jsonb) returns text language sql
as $function$
  select pg_catalog.format($q$insert into app.person_employment_stints
    select (jsonb_populate_record(null::app.person_employment_stints, %L::jsonb)).*$q$,
    pg_catalog.jsonb_build_object(
      'id', pg_catalog.gen_random_uuid(), 'person_id', pg_temp.tid(15), 'ordinal', 1, 'source', 'current',
      'source_index', 0, 'provider', 'exa', 'employer_name', 'Exa Employer',
      'provider_company_id', 'exa-a', 'link_status', 'unlinked', 'title', 'Engineer',
      'function_key', 'engineering', 'seniority_min', 'unknown', 'seniority_max', 'unknown',
      'start_month', '2021-03-01', 'start_precision', 'month', 'is_current', true,
      'employer_span_ordinal', 1, 'title_ordinal', 1, 'span_start_month', '2021-03-01',
      'span_start_precision', 'month', 'span_is_current', true,
      'created_at', pg_catalog.transaction_timestamp()) || p_over)
$function$;
grant execute on function pg_temp.stint_row(jsonb) to public;

select is(pg_temp.trap(pg_temp.stint_row()), 'ok', 'a well-formed stint row is accepted');

select is(pg_temp.trap(pg_temp.stint_row('{"ordinal": 41}')), 'person_employment_stints_ordinal_check',
  'an ordinal above 40 is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"source": "later", "is_current": false}')), 'person_employment_stints_source_check',
  'an unknown source is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"source_index": 20}')), 'person_employment_stints_source_check',
  'a source index of 20 is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"employer_name": " Padded "}')),
  'person_employment_stints_employer_name_check', 'an untrimmed employer name is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"provider": "crust", "provider_company_id": "0123"}')),
  'person_employment_stints_company_id_check', 'a Crustdata id with a leading zero is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"employer_domain": "Acme.com"}')),
  'person_employment_stints_domain_check', 'a domain on an Exa stint is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"provider": "crust", "provider_company_id": "12", "employer_domain": "Acme.com"}')),
  'person_employment_stints_domain_check', 'a domain that is not canonical is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"link_status": "linked"}')), 'person_employment_stints_link_check',
  'a linked stint without a company is refused');
select is(pg_temp.trap(pg_temp.stint_row(pg_catalog.jsonb_build_object(
    'market_company_id', pg_temp.tid(9001)))), 'person_employment_stints_link_check',
  'a company on an unlinked stint is refused');
select is(pg_temp.trap(pg_temp.stint_row(pg_catalog.jsonb_build_object(
    'link_status', 'linked', 'link_kind', 'crust_id', 'market_company_id', pg_temp.tid(9001)))),
  'person_employment_stints_link_check', 'a Crustdata id link on an Exa stint is refused');
select is(pg_temp.trap(pg_temp.stint_row(pg_catalog.jsonb_build_object(
    'link_status', 'linked', 'link_kind', 'exa_id', 'market_company_id', pg_temp.tid(9001)))),
  'ok', 'an Exa id link on an Exa stint is accepted');
select is(pg_temp.trap(pg_temp.stint_row('{"function_key": "wizard"}')),
  'person_employment_stints_function_check', 'an unknown function is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"seniority_min": "senior"}')),
  'person_employment_stints_seniority_check', 'one unknown seniority end is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"seniority_min": "chief", "seniority_max": "chief"}')),
  'person_employment_stints_seniority_check', 'a seniority outside the ladder is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"start_month": "2021-03-02"}')),
  'person_employment_stints_start_check', 'a start that is not a month start is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"start_month": "2021-03-01", "start_precision": "year"}')),
  'person_employment_stints_start_check', 'a year precision outside January is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"start_precision": null}')),
  'person_employment_stints_start_check', 'a start month without its precision is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"end_month": "2101-01-01", "end_precision": "month"}')),
  'person_employment_stints_end_check', 'an end after year 2100 is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"source": "past", "source_index": 1, "ordinal": 2, "employer_span_ordinal": 2}')),
  'person_employment_stints_current_check', 'a current stint that is not from the current employment is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"span_end_month": "2022-01-01", "span_end_precision": "month"}')),
  'person_employment_stints_span_current_check', 'a current span with an end is refused');
select pg_temp.x(pg_temp.stint_row());
select is(pg_temp.trap(pg_temp.stint_row('{"source_index": 1}')),
  'person_employment_stints_ordinal_key', 'a second stint with the same ordinal is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"ordinal": 2}')),
  'person_employment_stints_source_key', 'a second stint from the same list place is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"ordinal": 2, "source_index": 1}')),
  'person_employment_stints_span_key', 'a second stint at the same place in a span is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"person_id": "00000000-0000-4000-8000-000003670001"}')),
  'person_employment_stints_person_fkey', 'a stint without its person''s facts row is refused');
select is(pg_temp.trap(pg_temp.stint_row('{"market_company_id": "00000000-0000-4000-8000-0000036799ff", "link_status": "linked", "link_kind": "exa_id", "ordinal": 3, "source_index": 2, "employer_span_ordinal": 3}')),
  'person_employment_stints_company_fkey', 'a company that does not exist is refused');
select is(pg_temp.trap(pg_catalog.format($q$delete from app.market_companies where id = %L$q$,
    pg_temp.tid(9003))), 'ok', 'a company no stint links to can be deleted');
select pg_temp.x($q$delete from app.person_career_facts where person_id = pg_temp.tid(15)$q$);
select is(pg_temp.n($q$select count(*) from app.person_employment_stints
  where person_id = pg_temp.tid(15)$q$), 0, 'deleting the facts removes their stints');
-- Company 9003 is still there: the delete above was undone.

-- ---------------------------------------------------------------------------
-- The link helper
-- ---------------------------------------------------------------------------

create function pg_temp.link(p_provider text, p_id text, p_domain text) returns text language sql
as $function$
  select pg_temp.q(pg_catalog.format($q$select link_status || ':' || coalesce(link_kind, '-') || ':'
    || case when market_company_id is null then '-' when market_company_id = pg_temp.tid(9001) then 'A'
      when market_company_id = pg_temp.tid(9002) then 'B'
      when market_company_id = pg_temp.tid(9003) then 'C' else '?' end
    from private.person_employment_stint_link(%L, %L, %L)$q$, p_provider, p_id, p_domain))
$function$;
grant execute on function pg_temp.link(text, text, text) to public;

select is(pg_temp.link('crust', '1001', null), 'linked:crust_id:A', 'an exact Crustdata id links');
select is(pg_temp.link('exa', 'exa-b', null), 'linked:exa_id:B', 'an exact Exa id links');
select is(pg_temp.link('crust', null, 'beta-career.example.test'), 'linked:domain:B',
  'an exact domain links');
select is(pg_temp.link('crust', '1001', 'acme-career.example.test'), 'linked:crust_id:A',
  'the provider id is the kind when it and the domain name the one company');
select is(pg_temp.link('crust', '1001', 'beta-career.example.test'), 'conflict:-:-',
  'two companies make a conflict and link to neither');
select is(pg_temp.link('crust', '999999', null), 'unlinked:-:-', 'an id nobody holds stays unlinked');
select is(pg_temp.link('exa', '1001', null), 'unlinked:-:-',
  'a Crustdata id is not read as an Exa id');
select is(pg_temp.link('crust', 'exa-a', null), 'unlinked:-:-',
  'an Exa id is not read as a Crustdata id');
select is(pg_temp.link('crust', null, 'Acme Career'), 'unlinked:-:-', 'a name never links');
select is(pg_temp.link('crust', null, null), 'unlinked:-:-', 'nothing to match stays unlinked');

-- ---------------------------------------------------------------------------
-- The claim: the projection and the order
-- ---------------------------------------------------------------------------

select is(pg_temp.brief(pg_temp.claim(50, 1, pg_temp.mo())), '1:build:missing,2:build:missing,3:build:missing,'
  || '6:build:missing,8:build:missing,9:build:missing,10:build:missing,11:build:missing,'
  || '12:build:missing,13:build:missing,14:build:missing,15:build:missing',
  'every person with a usable current snapshot and no facts is due as missing; imports, redacted, merged and snapshotless people are not');
select is(pg_temp.claim(50, 1, pg_temp.mo()) ->> 'outcome', 'claimed', 'a claim with work answers claimed');
select is(pg_temp.brief(pg_temp.claim(3, 1, pg_temp.mo())), '1:build:missing,2:build:missing,3:build:missing',
  'the limit cuts the answer');
select is(pg_temp.brief(pg_temp.claim(50, 1, pg_temp.mo(), pg_temp.tid(3))),
  '6:build:missing,8:build:missing,9:build:missing,10:build:missing,11:build:missing,'
  || '12:build:missing,13:build:missing,14:build:missing,15:build:missing',
  'a claim starts after the cursor and names no one before it');
select is(pg_temp.claim(3, 1, pg_temp.mo()) ->> 'last_id', pg_temp.tid(3)::text,
  'when the limit is reached the cursor is the last person named');
select is(pg_temp.brief(pg_temp.claim(3, 1, pg_temp.mo(), pg_temp.tid(3))),
  '6:build:missing,8:build:missing,9:build:missing',
  'and the next claim from that cursor names the next three, so nobody due is passed over');
select is(pg_temp.claim(50, 1, pg_temp.mo(), pg_temp.tid(0), 5) ->> 'scanned_count', '5',
  'a claim looks at no more people than its scan limit');
select is(pg_temp.brief(pg_temp.claim(50, 1, pg_temp.mo(), pg_temp.tid(0), 5)),
  '1:build:missing,2:build:missing,3:build:missing',
  'and names only those it looked at: the import and the redacted person are not due');
select is(pg_temp.claim(50, 1, pg_temp.mo(), pg_temp.tid(0), 5) ->> 'last_id', pg_temp.tid(5)::text,
  'its cursor is the last person it looked at when fewer than the limit were named');
select is(pg_temp.brief(pg_temp.claim(50, 1, pg_temp.mo(), pg_temp.tid(5), 5)),
  '6:build:missing,8:build:missing,9:build:missing,10:build:missing',
  'and the next claim from it resumes at the sixth person');
select is(pg_temp.claim(50, 1, pg_temp.mo(), pg_temp.tid(3), 1) ->> 'outcome', 'none_due',
  'a window with nobody due answers none_due');
select is(pg_temp.claim(50, 1, pg_temp.mo(), pg_temp.tid(3), 1) ->> 'last_id', pg_temp.tid(4)::text,
  'and its cursor still moves past the person it looked at');
select is(pg_temp.claim(50, 1, pg_temp.mo(), 'ffffffff-ffff-4fff-bfff-ffffffffffff') ->> 'outcome', 'done',
  'a claim after the last person answers done');
select is(pg_temp.claim(50, 1, pg_temp.mo(), 'ffffffff-ffff-4fff-bfff-ffffffffffff') ->> 'scanned_count', '0',
  'having looked at no one');
select is(pg_temp.claim(50, 1, pg_temp.mo(), 'ffffffff-ffff-4fff-bfff-ffffffffffff') -> 'people', '[]'::jsonb,
  'and named no one');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.proname = 'claim_people_for_career_facts'
    and proc_row.prosrc like '%scan_window as materialized%' and proc_row.prosrc like '%limit p_scan_limit%'
    and proc_row.prosrc like '%limit p_limit%'
    and proc_row.prosrc like '%person_row.id > coalesce(p_after, ''00000000-0000-0000-0000-000000000000''::uuid)%'
    and proc_row.prosrc not like '%p_after is null%'), 1,
  'the claim reads its people through a window of at most the scan limit, on a range of the key that holds under a generic plan');
select is(pg_temp.brief(pg_temp.claim(50, 1, pg_temp.mo(), null)),
  pg_temp.brief(pg_temp.claim(50, 1, pg_temp.mo())), 'a claim with no cursor starts at the first person');
select is(pg_temp.claim(50, 1, pg_temp.mo(), null, 5) ->> 'scanned_count', '5',
  'and is bounded like any other');

select is(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 0 ->> 'profileSnapshotId',
  pg_temp.tid(101)::text, 'a build names the snapshot to build from');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 0) as key_row(key)),
  'action,history,personId,profileSnapshotId,reason', 'a claimed person has these keys');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 0 -> 'history')
    as key_row(key)),
  'currentEmployment,evidence,pastEmployment,provider,schemaVersion',
  'the history of a Crustdata profile has exactly these keys');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.claim(50, 1, pg_temp.mo())
    -> 'people' -> 0 -> 'history' -> 'evidence') as key_row(key)),
  'currentOmittedByLimitCount,currentReceivedCount,employmentTruncated,pastOmittedByLimitCount,pastReceivedCount',
  'its evidence has exactly these keys');
select is((select pg_catalog.string_agg(key_name.key, ',' order by key_name.key collate "C")
  from (select distinct key_row.key
    from pg_catalog.jsonb_array_elements(pg_temp.claim(50, 1, pg_temp.mo())
        -> 'people' -> 0 -> 'history' -> 'pastEmployment') as entry_row(value)
    cross join pg_catalog.jsonb_object_keys(entry_row.value) as key_row(key)) as key_name),
  'employerDomain,employerName,endDate,providerCompanyId,startDate,title',
  'every job has exactly these keys');
select is((select pg_catalog.string_agg(key_name.key, ',' order by key_name.key collate "C")
  from (select distinct key_row.key
    from (select entry.value from pg_catalog.jsonb_array_elements(pg_temp.claim(50, 1, pg_temp.mo())
          -> 'people' -> 0 -> 'history' -> 'pastEmployment') as entry(value)
        where pg_catalog.jsonb_typeof(entry.value -> 'startDate') = 'object') as entry_row
    cross join pg_catalog.jsonb_object_keys(entry_row.value -> 'startDate') as key_row(key)) as key_name),
  'precision,value', 'and every date has exactly these keys');
select is(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 0 -> 'history' -> 'currentEmployment' -> 0,
  '{"title": "Staff Engineer", "endDate": null, "startDate": {"value": "2023-01", "precision": "month"},
    "employerName": "Acme Career", "employerDomain": "acme-career.example.test",
    "providerCompanyId": "1001"}'::jsonb,
  'a job reads its company id as text and its domain, name, title and dates');
select is(pg_catalog.jsonb_array_length(pg_temp.claim(50, 1, pg_temp.mo())
    -> 'people' -> 0 -> 'history' -> 'pastEmployment'), 3,
  'an entry that is not an object is skipped');
select is(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 1 -> 'history' -> 'evidence',
  '{"employmentTruncated": null, "pastReceivedCount": 0, "currentReceivedCount": 1,
    "pastOmittedByLimitCount": 0, "currentOmittedByLimitCount": 0}'::jsonb,
  'a version 3 profile carries its counts and no flag');
select is(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 1 -> 'history' -> 'currentEmployment' -> 0
    -> 'employerDomain', 'null'::jsonb, 'a version 3 profile sends no employer domain');
select is(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 2 -> 'history' -> 'evidence', 'null'::jsonb,
  'an Exa profile has no evidence');
select is((select pg_catalog.string_agg(key_name.key, ',' order by key_name.key collate "C")
  from (select distinct key_row.key
    from pg_catalog.jsonb_array_elements(pg_temp.claim(50, 1, pg_temp.mo())
        -> 'people' -> 2 -> 'history' -> 'pastEmployment') as entry_row(value)
    cross join pg_catalog.jsonb_object_keys(entry_row.value) as key_row(key)) as key_name),
  'employerDomain,employerName,endDate,providerCompanyId,startDate,title',
  'an Exa job has the same keys, so its location stays in SQL');
select is(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 2 -> 'history' -> 'currentEmployment' -> 0
    ->> 'providerCompanyId', 'exa-a', 'an Exa job carries its text company id');
select is(pg_temp.claim(50, 1, pg_temp.mo())::text ~ 'PRIVATE_', false,
  'no private sentinel is in what a claim answers');

select is(pg_temp.claim(10, 1, pg_temp.mo(), pg_temp.tid(0), 0) ->> 'outcome', 'invalid_request',
  'a scan limit of zero is refused');
select is(pg_temp.claim(10, 1, pg_temp.mo(), pg_temp.tid(0), 10001) ->> 'outcome', 'invalid_request',
  'a scan limit above 10000 is refused');
select is(pg_temp.claim(0, 1, pg_temp.mo()) ->> 'outcome', 'invalid_request', 'a limit of zero is refused');
select is(pg_temp.claim(201, 1, pg_temp.mo()) ->> 'outcome', 'invalid_request', 'a limit above 200 is refused');
select is(pg_temp.claim(10, 0, pg_temp.mo()) ->> 'outcome', 'invalid_request', 'a rule version of zero is refused');
select is(pg_temp.claim(10, 32768, pg_temp.mo()) ->> 'outcome', 'invalid_request',
  'a rule version above 32767 is refused');
select is(pg_temp.claim(10, 1, pg_temp.mo() + 1) ->> 'outcome', 'invalid_request',
  'a figures date that is not a month start is refused');
select is(pg_temp.claim(10, 1, (pg_temp.mo() - interval '2 months')::date) ->> 'outcome', 'invalid_request',
  'a figures month two months back is refused');
select is(pg_temp.claim(10, 1, (pg_temp.mo() + interval '1 month')::date) ->> 'outcome', 'invalid_request',
  'a figures month in the future is refused');
select is(pg_temp.wj($q$select * from private.claim_people_for_career_facts(10, 5, 1, null,
    null)$q$) ->> 'outcome', 'invalid_request', 'a missing figures date is refused');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.claim_people_for_career_facts(null, 5, 1,
    %L, null)$q$, pg_temp.mo())) ->> 'outcome', 'invalid_request', 'a missing limit is refused');
select is(pg_temp.claim(10, 1, pg_temp.pmo()) ->> 'outcome', 'claimed',
  'the previous month is an allowed figures month');

-- ---------------------------------------------------------------------------
-- The write door: written, replayed, linked
-- ---------------------------------------------------------------------------

select is(pg_temp.write(1, 101, 1, pg_temp.mo(), pg_temp.history_one()),
  '{"outcome": "written", "stint_count": 4, "linked_count": 3}'::jsonb,
  'the first history is written: four stints, three linked');
select is(pg_temp.q($q$select row_to_json(facts_row)::text from (select provider, profile_schema_version,
    rule_version, build_status, history_truncated, stint_count, employer_count, current_stint_ordinal,
    months_at_current_employer, months_in_current_title, title_changes_at_current_employer,
    months_since_last_title_change, promotions_at_current_employer_heuristic,
    promoted_into_current_title_heuristic, figures_as_of = pg_temp.mo() as this_month,
    profile_snapshot_id = pg_temp.tid(101) as names_snapshot
    from app.person_career_facts where person_id = pg_temp.tid(1)) as facts_row$q$)::jsonb,
  '{"provider": "crust", "profile_schema_version": 4, "rule_version": 1, "build_status": "built",
    "history_truncated": true, "stint_count": 4, "employer_count": 3, "current_stint_ordinal": 3,
    "months_at_current_employer": 105, "months_in_current_title": 45,
    "title_changes_at_current_employer": 1, "months_since_last_title_change": 45,
    "promotions_at_current_employer_heuristic": 1, "promoted_into_current_title_heuristic": true,
    "this_month": true, "names_snapshot": true}'::jsonb,
  'the facts row holds the summary, the snapshot it was built from and the rule version');
select is(pg_temp.q($q$select string_agg(ordinal || ':' || link_status || ':' || coalesce(link_kind, '-')
    || ':' || case when market_company_id is null then '-' when market_company_id = pg_temp.tid(9001) then 'A'
      when market_company_id = pg_temp.tid(9002) then 'B' else '?' end, ',' order by ordinal)
  from app.person_employment_stints where person_id = pg_temp.tid(1)$q$),
  '1:unlinked:-:-,2:linked:crust_id:A,3:linked:crust_id:A,4:linked:domain:B',
  'each stint is linked by its own identifier, the provider id before the domain');
select is(pg_temp.q($q$select string_agg(ordinal || ':' || function_key || ':' || seniority_min || ':'
    || title_ordinal || ':' || employer_span_ordinal || ':' || is_current, ',' order by ordinal)
  from app.person_employment_stints where person_id = pg_temp.tid(1)$q$),
  '1:engineering:unknown:1:1:false,2:engineering:unknown:1:2:false,3:engineering:lead:2:2:true,'
  || '4:engineering:unknown:1:3:false',
  'the stints keep their function, seniority and place in their span');
select is(pg_temp.q($q$select string_agg(ordinal || ':' || coalesce(start_month::text, '-') || ':'
    || coalesce(span_start_month::text, '-') || ':' || coalesce(span_end_month::text, '-'), ','
    order by ordinal) from app.person_employment_stints where person_id = pg_temp.tid(1)$q$),
  '1:2015-06-01:2015-06-01:2017-12-01,2:2018-01-01:2018-01-01:-,3:2023-01-01:2018-01-01:-,4:-:-:-',
  'a missing start stays missing, and a span carries its own start and end');
select is(pg_temp.write(1, 101, 1, pg_temp.mo(), pg_temp.history_one()) ->> 'outcome', 'unchanged',
  'the same snapshot, rule and month is unchanged');
select is(pg_temp.write(1, 101, 1, pg_temp.pmo(), pg_temp.history_one()) ->> 'outcome', 'unchanged',
  'an earlier figures month never rewrites a later one');
select is(pg_temp.n($q$select count(*) from app.person_employment_stints where person_id = pg_temp.tid(1)$q$),
  4, 'and no stint was duplicated');

select is(pg_temp.write(2, 102, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'current', 0, 1, 1, pg_catalog.jsonb_build_object(
      'employerName', 'Beta Career', 'providerCompanyId', '1001',
      'employerDomain', 'beta-career.example.test'))))),
  '{"outcome": "written", "stint_count": 1, "linked_count": 0}'::jsonb,
  'a stint whose id and domain name two companies is written as a conflict');
select is(pg_temp.q($q$select link_status || ':' || coalesce(link_kind, '-') || ':'
  || coalesce(market_company_id::text, '-') from app.person_employment_stints
  where person_id = pg_temp.tid(2)$q$), 'conflict:-:-', 'and links to neither');

select is(pg_temp.write(3, 103, 1, pg_temp.pmo(), pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'current', 0, 1, 1, pg_catalog.jsonb_build_object(
      'employerName', 'Acme Career', 'providerCompanyId', 'exa-a', 'title', 'Product Manager',
      'functionKey', 'product'))))) -> 'outcome', '"written"'::jsonb,
  'an Exa history is written for the previous month');
select is(pg_temp.q($q$select link_status || ':' || link_kind from app.person_employment_stints
  where person_id = pg_temp.tid(3)$q$), 'linked:exa_id', 'and an Exa company id links as an Exa id');
select is(pg_temp.brief(pg_temp.claim(50, 1, pg_temp.mo(), pg_temp.tid(2), 1)),
  '3:build:month_changed', 'a person whose figures are of an earlier month is due as month_changed');
select is(pg_temp.write(3, 103, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'current', 0, 1, 1, pg_catalog.jsonb_build_object(
      'employerName', 'Acme Career', 'providerCompanyId', 'exa-a', 'title', 'Product Manager',
      'functionKey', 'product'))))) ->> 'outcome', 'written', 'a new month rewrites the facts');
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(3)
  and figures_as_of = pg_temp.mo()$q$), 1, 'and the facts now count to this month');

select is(pg_temp.write(10, 110, 2, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'current', 0, 1, 1)))) ->> 'outcome', 'written',
  'a facts row can be written under a higher rule version');
select is(pg_temp.write(10, 110, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'current', 0, 1, 1)))) ->> 'outcome', 'older_rule',
  'and a write under a lower rule version is refused');
select is(pg_temp.n($q$select rule_version from app.person_career_facts where person_id = pg_temp.tid(10)$q$),
  2, 'and the stored version did not move');

select is(pg_temp.write(2, 102, 2, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'current', 0, 1, 1, pg_catalog.jsonb_build_object('title', 'Rule Two'))))) ->> 'outcome',
  'written', 'a higher rule version rewrites the facts of an older one');
select is(pg_temp.q($q$select title from app.person_employment_stints where person_id = pg_temp.tid(2)$q$),
  'Rule Two', 'and replaces its stints as a set');

select is(pg_temp.write(8, 108, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'current', 0, 1, 1, pg_catalog.jsonb_build_object(
      'employerName', 'Exa Employer', 'providerCompanyId', 'exa-c'))),
    '{"buildStatus": "unreadable", "currentStintOrdinal": null, "monthsAtCurrentEmployer": null,
      "monthsInCurrentTitle": null, "titleChangesAtCurrentEmployer": null,
      "promotionsAtCurrentEmployerHeuristic": null, "promotedIntoCurrentTitleHeuristic": null}')) ->> 'outcome',
  'invalid_request', 'an unreadable payload that still carries a stint is refused');
select is(pg_temp.write(8, 108, 1, pg_temp.mo(), pg_temp.facts('[]'::jsonb,
    '{"buildStatus": "unreadable", "employerCount": 0, "currentStintOrdinal": null,
      "monthsAtCurrentEmployer": null, "monthsInCurrentTitle": null,
      "titleChangesAtCurrentEmployer": null, "promotionsAtCurrentEmployerHeuristic": null,
      "promotedIntoCurrentTitleHeuristic": null, "historyTruncated": null}')) ->> 'outcome',
  'written', 'an unreadable payload with no stint is written');
select is(pg_temp.q($q$select build_status || ':' || stint_count || ':' || employer_count
  || ':' || (current_stint_ordinal is null) from app.person_career_facts
  where person_id = pg_temp.tid(8)$q$), 'unreadable:0:0:true', 'as an unreadable row');
select is(pg_temp.write(9, 109, 1, pg_temp.mo(), pg_temp.facts('[]'::jsonb,
    '{"currentStintOrdinal": null, "monthsAtCurrentEmployer": null, "monthsInCurrentTitle": null,
      "titleChangesAtCurrentEmployer": null, "promotionsAtCurrentEmployerHeuristic": null,
      "promotedIntoCurrentTitleHeuristic": null, "historyTruncated": null}')) ->> 'outcome',
  'written', 'a history with no job is written as a built row with no stint');

-- Refusals of the write door: nothing is written for the person 11.
create function pg_temp.w11(p_facts jsonb, p_rule integer default 1, p_month date default pg_temp.mo())
returns text language sql as $function$
  select pg_temp.outcome(pg_temp.write(11, 111, p_rule, p_month, p_facts))
$function$;
grant execute on function pg_temp.w11(jsonb, integer, date) to public;
create function pg_temp.one(p_over jsonb default '{}'::jsonb) returns jsonb language sql as $function$
  select pg_temp.stint(1, 'current', 0, 1, 1, p_over)
$function$;
grant execute on function pg_temp.one(jsonb) to public;

select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()), '{"extra": 1}')),
  'invalid_request', 'a payload with an extra key is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one('{"extra": 1}')))),
  'invalid_request', 'a stint with an extra key is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()))
    - 'monthsInCurrentTitle'), 'invalid_request', 'a payload missing a key is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one('{"ordinal": 2}')))),
  'invalid_request', 'ordinals that do not start at one are refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(),
    pg_temp.stint(3, 'past', 0, 2, 1)), '{"employerCount": 2}')),
  'invalid_request', 'a gap in the ordinals is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(),
    pg_temp.stint(2, 'past', 0, 1, 2, '{"spanStartMonth": "2019-01-01"}')))),
  'invalid_request', 'span values that differ inside a span are refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(),
    pg_temp.stint(2, 'past', 0, 3, 1)), '{"employerCount": 2}')),
  'invalid_request', 'a gap in the span ordinals is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(),
    pg_temp.stint(2, 'past', 0, 1, 3)))), 'invalid_request', 'a gap in the title ordinals is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(),
    pg_temp.stint(2, 'current', 0, 2, 1)), '{"employerCount": 2}')),
  'invalid_request', 'two stints from the same list place are refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(),
    pg_temp.stint(2, 'past', 0, 2, 1)), '{"currentStintOrdinal": 2, "employerCount": 2}')),
  'invalid_request', 'a current ordinal that names a past stint is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()),
    '{"currentStintOrdinal": 2}')), 'invalid_request', 'a current ordinal beyond the stints is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()),
    '{"employerCount": 2}')), 'invalid_request', 'more employers than spans is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one('{"functionKey": "wizard"}')))),
  'invalid_request', 'an unknown function is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(
    '{"seniorityMin": "senior"}')))), 'invalid_request', 'one unknown seniority end is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(
    '{"startMonth": "2020-01-15"}')))), 'invalid_request', 'a start that is not a month start is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(
    '{"startMonth": "2020-03-01", "startPrecision": "year"}')))), 'invalid_request',
  'a year precision outside January is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(
    '{"startMonth": "2020-01-01", "startPrecision": null}')))), 'invalid_request',
  'a start without its precision is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(
    '{"isCurrent": false, "spanIsCurrent": true, "spanEndMonth": "2021-01-01", "spanEndPrecision": "month"}')))),
  'invalid_request', 'a current span with an end is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(
    '{"employerName": " Acme "}')))), 'invalid_request', 'an untrimmed employer name is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(
    '{"providerCompanyId": "0123"}')))), 'invalid_request',
  'a Crustdata id that is not digits without a leading zero is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(
    '{"providerCompanyId": 1001}')))), 'invalid_request', 'a company id that is a number is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one(
    '{"employerDomain": "Acme.com"}')))), 'invalid_request', 'a domain that is not canonical is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()),
    '{"monthsAtCurrentEmployer": 1201}')), 'invalid_request', 'a month figure above 1200 is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()),
    '{"monthsAtCurrentEmployer": 1.5}')), 'invalid_request', 'a month figure that is not whole is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()),
    '{"monthsSinceLastTitleChange": 3}')), 'invalid_request',
  'a months-since-change without a title change is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()),
    '{"currentStintOrdinal": null}')), 'invalid_request', 'figures about a current job without one are refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()),
    '{"buildStatus": "pending"}')), 'invalid_request', 'an unknown build status is refused');
select is(pg_temp.w11(pg_temp.facts((select pg_catalog.jsonb_agg(pg_temp.stint(n, 'past', n - 1, n, 1))
      from pg_catalog.generate_series(1, 41) as stint_number(n)),
    '{"currentStintOrdinal": null, "monthsAtCurrentEmployer": null, "monthsInCurrentTitle": null,
      "titleChangesAtCurrentEmployer": null, "promotionsAtCurrentEmployerHeuristic": null,
      "promotedIntoCurrentTitleHeuristic": null, "employerCount": 40}')),
  'invalid_request', 'forty-one stints are refused');
select is(pg_temp.w11('"a string"'::jsonb), 'invalid_request', 'a payload that is not an object is refused');
select is(pg_temp.w11(null), 'invalid_request', 'a missing payload is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one())), 0),
  'invalid_request', 'a rule version of zero is refused');
select is(pg_temp.w11(pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one())), 1,
    (pg_temp.mo() + interval '1 month')::date), 'invalid_request', 'a figures month in the future is refused');
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(11)$q$),
  0, 'nothing was written for the person those refusals were about');
select is(pg_temp.outcome(pg_temp.write(11, 111, 1, pg_temp.mo(),
    pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one())))), 'written',
  'the same person is written when the payload is valid');

select is(pg_temp.outcome(pg_temp.write(15, 115, 1, pg_temp.mo(), pg_temp.facts(
    pg_catalog.jsonb_build_array(pg_temp.one('{"employerDomain": "acme-career.example.test"}'))))),
  'invalid_request', 'a domain on an Exa stint is refused');
select is(pg_temp.outcome(pg_temp.write(15, 115, 1, pg_temp.mo(), pg_temp.facts(
    pg_catalog.jsonb_build_array(pg_temp.one('{"providerCompanyId": "exa-ok"}'))))), 'written',
  'an Exa stint takes a text company id');
select is(pg_temp.outcome(pg_temp.write(12, 112, 1, pg_temp.mo(), pg_temp.facts(
    pg_catalog.jsonb_build_array(pg_temp.one('{"providerCompanyId": "exa-text"}'))))),
  'invalid_request', 'a Crustdata stint refuses an Exa company id');

select is(pg_temp.outcome(pg_temp.write(4, 104, 1, pg_temp.mo(), pg_temp.facts(
    pg_catalog.jsonb_build_array(pg_temp.one())))), 'invalid_request',
  'a snapshot that is not Crustdata 3 or 4 or Exa 5 cannot carry facts');
select is(pg_temp.outcome(pg_temp.write(5, 105, 1, pg_temp.mo(), pg_temp.facts(
    pg_catalog.jsonb_build_array(pg_temp.one())))), 'snapshot_redacted',
  'a redacted snapshot answers snapshot_redacted');
select is(pg_temp.outcome(pg_temp.write(2, 101, 1, pg_temp.mo(), pg_temp.facts(
    pg_catalog.jsonb_build_array(pg_temp.one())))), 'not_found',
  'a snapshot of another person is not found');
select is(pg_temp.outcome(pg_temp.wj(pg_catalog.format($q$select * from private.write_person_career_facts(
    %L, %L, 1, %L, %L::jsonb)$q$, pg_temp.tid(11), pg_catalog.gen_random_uuid(), pg_temp.mo(),
    pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()))))), 'not_found',
  'a snapshot that does not exist is not found');
select is(pg_temp.outcome(pg_temp.wj(pg_catalog.format($q$select * from private.write_person_career_facts(
    null, %L, 1, %L, %L::jsonb)$q$, pg_temp.tid(111), pg_temp.mo(),
    pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()))))), 'invalid_request',
  'a missing person is refused');

select pg_temp.x($q$select pg_temp.mks(13, 213, 'crust', 4, pg_temp.profile_v4(), true)$q$);
select is(pg_temp.outcome(pg_temp.write(13, 113, 1, pg_temp.mo(), pg_temp.facts(
    pg_catalog.jsonb_build_array(pg_temp.one())))), 'stale_snapshot',
  'a snapshot that is no longer the person''s current one is stale');
select is(pg_temp.outcome(pg_temp.write(13, 213, 1, pg_temp.mo(), pg_temp.facts(
    pg_catalog.jsonb_build_array(pg_temp.one())))), 'written', 'their current snapshot is written');

select pg_temp.x($q$update app.people set merged_into_person_id = pg_temp.tid(1) where id = pg_temp.tid(14)$q$);
select is(pg_temp.outcome(pg_temp.write(14, 114, 1, pg_temp.mo(), pg_temp.facts(
    pg_catalog.jsonb_build_array(pg_temp.one())))), 'merged', 'a merged person answers merged');
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(14)$q$),
  0, 'and gets no facts');

-- ---------------------------------------------------------------------------
-- The claim's other reasons, and the order
-- ---------------------------------------------------------------------------

-- Person 6 is merged after facts were written; person 9 gets a snapshot an import wrote.
select pg_temp.ign(pg_temp.write(6, 106, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()))));
select pg_temp.x($q$update app.people set merged_into_person_id = pg_temp.tid(1) where id = pg_temp.tid(6)$q$);
select pg_temp.x($q$select pg_temp.mks(9, 209, 'import', 1, '{"schemaVersion": 1}'::jsonb, true)$q$);
-- Person 1 gets a newer snapshot; person 12 gets facts under rule 1.
select pg_temp.x($q$select pg_temp.mks(1, 201, 'crust', 4, pg_temp.profile_v4(), true)$q$);
select pg_temp.ign(pg_temp.write(12, 112, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()))));
select pg_temp.x($q$update app.person_career_facts set figures_as_of = pg_temp.pmo()
  where person_id = pg_temp.tid(12)$q$);

select is(pg_temp.brief(pg_temp.claim(50, 1, pg_temp.mo())),
  '1:build:snapshot_changed,6:delete:merged,9:delete:snapshot_unusable,12:build:month_changed',
  'a changed snapshot, a merged person, an unusable snapshot and a changed month are named in person order');
select is(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 1 -> 'history', 'null'::jsonb,
  'a delete carries no history');
select is(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 1 -> 'profileSnapshotId', 'null'::jsonb,
  'and no snapshot');
select is(pg_temp.claim(50, 1, pg_temp.mo()) -> 'people' -> 0 ->> 'profileSnapshotId',
  pg_temp.tid(201)::text, 'a changed snapshot names the new one');
select is(pg_temp.brief(pg_temp.claim(50, 2, pg_temp.mo())),
  '1:build:snapshot_changed,3:build:rule_changed,6:delete:merged,8:build:rule_changed,'
  || '9:delete:snapshot_unusable,11:build:rule_changed,12:build:rule_changed,'
  || '13:build:rule_changed,15:build:rule_changed',
  'a higher rule version makes every older row due, and a changed snapshot keeps its own reason');
select is(pg_temp.brief(pg_temp.claim(50, 2, pg_temp.mo())) like '%10:build%', false,
  'and not a row already built under it');

-- ---------------------------------------------------------------------------
-- Delete, merge and the survivor
-- ---------------------------------------------------------------------------

select is(pg_temp.wj(pg_catalog.format($q$select * from private.delete_person_career_facts(%L)$q$,
    pg_temp.tid(6))) ->> 'outcome', 'deleted', 'the facts of a merged person are deleted');
select is(pg_temp.n($q$select count(*) from app.person_employment_stints where person_id = pg_temp.tid(6)$q$),
  0, 'and their stints go with them');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.delete_person_career_facts(%L)$q$,
    pg_temp.tid(6))) ->> 'outcome', 'not_found', 'a second delete finds nothing');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.delete_person_career_facts(%L)$q$,
    pg_temp.tid(9))) ->> 'outcome', 'deleted', 'the facts of a person whose current snapshot is unusable are deleted');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.delete_person_career_facts(%L)$q$,
    pg_temp.tid(3))) ->> 'outcome', 'kept', 'the facts of a person who can still be built are kept');
select is(pg_temp.wj(pg_catalog.format($q$select * from private.delete_person_career_facts(%L)$q$,
    pg_temp.tid(7))) ->> 'outcome', 'not_found', 'a person with no facts is not found');
select is(pg_temp.wj($q$select * from private.delete_person_career_facts(null)$q$) ->> 'outcome',
  'not_found', 'a missing person is not found');
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(1)
  and profile_snapshot_id = pg_temp.tid(101)$q$), 1,
  'the survivor keeps the facts built from its own snapshot until the next run');
select is(pg_temp.outcome(pg_temp.write(1, 201, 1, pg_temp.mo(), pg_temp.history_one())), 'written',
  'and a merged person''s survivor is rebuilt from its own current snapshot');
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(1)
  and profile_snapshot_id = pg_temp.tid(201)$q$), 1, 'which the row now names');
select is(pg_temp.brief(pg_temp.claim(50, 1, pg_temp.mo())),
  '12:build:month_changed', 'after the deletes only the stale month is due');

-- ---------------------------------------------------------------------------
-- Redaction deletes the facts in the same transaction
-- ---------------------------------------------------------------------------

select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(13)$q$),
  1, 'the person 13 has facts built from their current snapshot');
select pg_temp.x($q$update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
  profile_redacted_at = pg_catalog.transaction_timestamp() where id = pg_temp.tid(213)$q$);
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(13)$q$),
  0, 'redacting the snapshot the facts name deletes them');
select is(pg_temp.n($q$select count(*) from app.person_employment_stints where person_id = pg_temp.tid(13)$q$),
  0, 'and their stints');

-- Facts that name an older snapshot are deleted when the current one is redacted.
select pg_temp.ign(pg_temp.write(11, 111, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()))));
select pg_temp.x($q$select pg_temp.mks(11, 211, 'crust', 4, pg_temp.profile_v4(), true)$q$);
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(11)
  and profile_snapshot_id = pg_temp.tid(111)$q$), 1, 'the facts of the person 11 name an older snapshot');
select pg_temp.x($q$update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
  profile_redacted_at = pg_catalog.transaction_timestamp() where id = pg_temp.tid(211)$q$);
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(11)$q$),
  0, 'redacting the current snapshot deletes facts built from an older one');

-- An unrelated old snapshot deletes nothing.
select pg_temp.x($q$select pg_temp.mks(14, 214, 'crust', 4, pg_temp.profile_v4(), false)$q$);
select pg_temp.x($q$update app.people set merged_into_person_id = null where id = pg_temp.tid(14)$q$);
select pg_temp.ign(pg_temp.write(14, 114, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(pg_temp.one()))));
select pg_temp.x($q$update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
  profile_redacted_at = pg_catalog.transaction_timestamp() where id = pg_temp.tid(214)$q$);
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(14)$q$),
  1, 'redacting a snapshot that is neither current nor the one the facts name deletes nothing');
select is(pg_temp.n($q$select count(*) from app.person_career_facts where person_id = pg_temp.tid(1)$q$),
  1, 'and another person''s facts are untouched');

-- ---------------------------------------------------------------------------
-- Relink
-- ---------------------------------------------------------------------------

create function pg_temp.relink(p_limit integer default 5000, p_after uuid default null)
returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.relink_person_employment_stints(%L, %L::uuid)$q$, p_limit, p_after))
$function$;
-- Walks the stints with the cursor, p_limit at a time, until a call finds none; how it went in json.
create function pg_temp.walk(p_limit integer) returns jsonb language plpgsql as $function$
declare
  cursor_id uuid;
  answer jsonb;
  rounds integer := 0;
  scanned integer := 0;
  most integer := 0;
  relinked integer := 0;
begin
  loop
    answer := pg_temp.relink(p_limit, cursor_id);
    exit when answer ->> 'outcome' = 'empty' or rounds >= 200;
    rounds := rounds + 1;
    scanned := scanned + (answer ->> 'scanned_count')::integer;
    if (answer ->> 'scanned_count')::integer > most then
      most := (answer ->> 'scanned_count')::integer;
    end if;
    relinked := relinked + (answer ->> 'relinked_count')::integer;
    cursor_id := (answer ->> 'last_id')::uuid;
  end loop;
  return pg_catalog.jsonb_build_object(
    'rounds', rounds, 'scanned', scanned, 'most', most, 'relinked', relinked);
end
$function$;
grant execute on function pg_temp.relink(integer, uuid), pg_temp.walk(integer) to public;

select is(pg_temp.relink(0) ->> 'outcome', 'invalid_request', 'a relink limit of zero is refused');
select is(pg_temp.relink(10001) ->> 'outcome', 'invalid_request', 'a relink limit above 10000 is refused');
select is(pg_temp.wj($q$select * from private.relink_person_employment_stints(null, null)$q$) ->> 'outcome',
  'invalid_request', 'a missing relink limit is refused');
select is(pg_temp.relink() ->> 'outcome', 'unchanged', 'with no identifier changed nothing is relinked');
select is((pg_temp.relink() ->> 'scanned_count')::integer,
  pg_temp.n($q$select count(*) from app.person_employment_stints$q$),
  'the window holds every stint when the limit is larger than the table');
select is(pg_temp.relink() ->> 'relinked_count', '0', 'and none is updated');
select is(pg_temp.relink() ->> 'skipped_count', '0', 'and none was held by another transaction');
select pg_temp.x($q$insert into app.market_company_identifiers (market_company_id, kind, value, source)
  values (pg_temp.tid(9003), 'crust_id', '424242', 'member')$q$);
select is(pg_temp.relink() - 'last_id' - 'scanned_count',
  '{"outcome": "relinked", "relinked_count": 1, "skipped_count": 0}'::jsonb,
  'an identifier attached after the write links the stint it names');
select is(pg_temp.q($q$select link_status || ':' || link_kind || ':' || (market_company_id = pg_temp.tid(9003))
  from app.person_employment_stints where person_id = pg_temp.tid(1) and ordinal = 1$q$),
  'linked:crust_id:true', 'to that company');
select is(pg_temp.relink() ->> 'outcome', 'unchanged', 'a replay finds nothing to change');
select pg_temp.x($q$delete from app.market_company_identifiers where kind = 'crust_id' and value = '424242'$q$);
select is(pg_temp.relink() ->> 'relinked_count',
  '1', 'an identifier that is gone unlinks the stint');
select is(pg_temp.q($q$select link_status || ':' || coalesce(link_kind, '-') from app.person_employment_stints
  where person_id = pg_temp.tid(1) and ordinal = 1$q$), 'unlinked:-', 'back to unlinked');

select pg_temp.ign(pg_temp.write(12, 112, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(
  pg_temp.one('{"providerCompanyId": "777", "employerDomain": "acme-career.example.test"}')))));
select is(pg_temp.q($q$select link_status || ':' || link_kind || ':' || (market_company_id = pg_temp.tid(9001))
  from app.person_employment_stints where person_id = pg_temp.tid(12)$q$), 'linked:domain:true',
  'a stint whose id nobody holds links by its domain');
select pg_temp.x($q$insert into app.market_company_identifiers (market_company_id, kind, value, source)
  values (pg_temp.tid(9002), 'crust_id', '777', 'member')$q$);
select is(pg_temp.relink() ->> 'relinked_count', '1',
  'a second company taking the id makes the stint a conflict');
select is(pg_temp.q($q$select link_status || ':' || coalesce(link_kind, '-') || ':'
  || coalesce(market_company_id::text, '-') from app.person_employment_stints
  where person_id = pg_temp.tid(12)$q$), 'conflict:-:-', 'which links to neither');
select pg_temp.x($q$delete from app.market_company_identifiers where kind = 'crust_id' and value = '777'$q$);
select is(pg_temp.relink() ->> 'relinked_count',
  '1', 'and the conflict clears when the second holder goes');
select is(pg_temp.q($q$select link_kind from app.person_employment_stints
  where person_id = pg_temp.tid(12)$q$), 'domain', 'to the domain link again');

-- The window is the next stints by key, whatever they are, and the walk resumes from the cursor.
create function pg_temp.nth_stint(p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.person_employment_stints
    order by id offset %s limit 1$q$, p_n - 1))::uuid
$function$;
grant execute on function pg_temp.nth_stint(integer) to public;
select is(pg_temp.relink(2) ->> 'scanned_count', '2', 'a relink looks at no more stints than its limit');
select is(pg_temp.relink(2) ->> 'last_id', pg_temp.nth_stint(2)::text,
  'its cursor is the second stint in id order');
select is(pg_temp.relink(1) ->> 'last_id', pg_temp.nth_stint(1)::text,
  'a window of one holds the first stint by id, a candidate or not');
select is(pg_temp.relink(1) ->> 'outcome', 'unchanged',
  'so a window of stints that no identifier matches changes nothing and still moves on');
select is(pg_temp.relink(2, pg_temp.nth_stint(2)) ->> 'last_id', pg_temp.nth_stint(4)::text,
  'and the next call resumes after it, at the third and fourth');
select is(pg_temp.relink(2, pg_temp.nth_stint(2)) ->> 'scanned_count', '2',
  'looking at two stints more');
select is(pg_temp.relink(5000, (select id from app.person_employment_stints order by id desc limit 1)) ->> 'outcome',
  'empty', 'a window after the last stint is empty');
select is(pg_temp.relink(5000, (select id from app.person_employment_stints order by id desc limit 1)) ->> 'last_id',
  null, 'and has no cursor');
select is(pg_temp.relink(5000, null) ->> 'scanned_count', pg_temp.relink() ->> 'scanned_count',
  'a missing cursor and none given start at the first stint');
select pg_temp.x($q$insert into app.market_company_identifiers (market_company_id, kind, value, source)
  values (pg_temp.tid(9003), 'crust_id', '424242', 'member')$q$);
create temporary table cf_walk (answer jsonb, stints integer) on commit drop;
grant all on cf_walk to public;
insert into cf_walk (answer, stints)
  select pg_temp.walk(2),
    pg_temp.n($q$select count(*) from app.person_employment_stints$q$);
select is((select (answer ->> 'most')::integer from cf_walk), 2,
  'a walk of many calls never looks at more stints in one call than the limit');
select is((select (answer ->> 'scanned')::integer from cf_walk), (select stints from cf_walk),
  'and looks at every stint once, an unlinked one an identifier now matches among them');
select is((select (answer ->> 'relinked')::integer from cf_walk), 1, 'and relinks the one that changed');
select is((select (answer ->> 'rounds')::integer > 2 from cf_walk), true, 'in more than two calls');
select pg_temp.x($q$delete from app.market_company_identifiers where kind = 'crust_id' and value = '424242'$q$);
select is(pg_temp.walk(5000) ->> 'relinked', '1', 'a walk with a large limit puts it back in one call');
select is(pg_temp.n($q$select count(*) from pg_catalog.pg_proc as proc_row
  where proc_row.proname = 'relink_person_employment_stints'
    and proc_row.prosrc like '%stint_window as materialized%'
    and proc_row.prosrc like '%order by window_row.id%limit p_limit%'
    and proc_row.prosrc like '%window_row.id > coalesce(p_after, ''00000000-0000-0000-0000-000000000000''::uuid)%'
    and proc_row.prosrc like '%for update of stint_row skip locked%'
    and proc_row.prosrc not like '%p_after is null%'$q$), 1,
  'the relink takes its window of stints by key before it reads an identifier, and locks the stints it changes, skipping a locked one');

-- The cursor conditions are ranges of the key under a generic plan, which a pooled session reaches after five calls.
create function pg_temp.generic_plan(p_sql text) returns text language plpgsql as $function$
declare plan_line text; plan_text text := '';
begin
  set local plan_cache_mode = force_generic_plan;
  set local enable_seqscan = off;
  execute p_sql;
  for plan_line in execute 'explain execute cf_window(null, 3)' loop
    plan_text := plan_text || plan_line || E'\n';
  end loop;
  deallocate cf_window;
  reset enable_seqscan;
  reset plan_cache_mode;
  return plan_text;
end
$function$;
grant execute on function pg_temp.generic_plan(text) to public;
select ok(pg_temp.generic_plan($q$prepare cf_window(uuid, integer) as
  select person_row.id from app.people as person_row
  where person_row.id > coalesce($1, '00000000-0000-0000-0000-000000000000'::uuid)
  order by person_row.id limit $2$q$)
  like '%Index Cond: (id > COALESCE($1,%', 'the claim''s window is an index range of the people key under a generic plan');
select ok(pg_temp.generic_plan($q$prepare cf_window(uuid, integer) as
  select window_row.id from app.person_employment_stints as window_row
  where window_row.id > coalesce($1, '00000000-0000-0000-0000-000000000000'::uuid)
  order by window_row.id limit $2$q$)
  like '%Index Cond: (id > COALESCE($1,%', 'and the relink''s is an index range of the stints key');
select ok(pg_temp.generic_plan($q$prepare cf_window(uuid, integer) as
  select person_row.id from app.people as person_row
  where $1 is null or person_row.id > $1
  order by person_row.id limit $2$q$)
  not like '%Index Cond: (id > $1)%', 'while an or-null condition is not, the form this replaces');

-- The walk cursors: kept in the database, moved forward from the cursor a step started at, reset when a walk ends.
select pg_temp.x($q$delete from app.career_facts_walks$q$);
create function pg_temp.read_walk(p_walk text) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format($q$select * from private.read_career_facts_walk(%L)$q$, p_walk))
$function$;
create function pg_temp.advance(p_walk text, p_from uuid, p_to uuid) returns jsonb language sql as $function$
  select pg_temp.wj(pg_catalog.format(
    $q$select * from private.advance_career_facts_walk(%L, %L::uuid, %L::uuid)$q$, p_walk, p_from, p_to))
$function$;
grant execute on function pg_temp.read_walk(text), pg_temp.advance(text, uuid, uuid) to public;

select is(pg_temp.read_walk('career_facts_derive'), '{"outcome": "read", "after_id": null}'::jsonb,
  'a walk with no row is at its start');
select is(pg_temp.read_walk('nonsense') ->> 'outcome', 'invalid_request', 'an unknown walk cannot be read');
select is(pg_temp.read_walk(null) ->> 'outcome', 'invalid_request', 'nor a missing one');
select is(pg_temp.advance('nonsense', null, pg_temp.tid(5)) ->> 'outcome', 'invalid_request',
  'or advanced');
select is(pg_temp.n($q$select count(*) from app.career_facts_walks$q$), 0, 'and neither made a row');
select is(pg_temp.advance('career_facts_derive', null, pg_temp.tid(5)),
  pg_catalog.jsonb_build_object('outcome', 'advanced', 'after_id', pg_temp.tid(5)),
  'a walk at its start advances to the last id a door answered');
select is(pg_temp.read_walk('career_facts_derive') ->> 'after_id', pg_temp.tid(5)::text,
  'and the next run reads that cursor');
select is(pg_temp.advance('career_facts_derive', null, pg_temp.tid(7)),
  pg_catalog.jsonb_build_object('outcome', 'stale', 'after_id', pg_temp.tid(5)),
  'a retried step that started from the start finds the cursor moved, and changes nothing');
select is(pg_temp.advance('career_facts_derive', pg_temp.tid(5), pg_temp.tid(5)) ->> 'outcome', 'invalid_request',
  'a cursor does not stay where it is when it is called an advance');
select is(pg_temp.advance('career_facts_derive', pg_temp.tid(5), pg_temp.tid(3)) ->> 'outcome', 'invalid_request',
  'and never moves backward');
select is(pg_temp.read_walk('career_facts_derive') ->> 'after_id', pg_temp.tid(5)::text,
  'so a refused call leaves the cursor where it was');
select is(pg_temp.advance('career_facts_derive', pg_temp.tid(2), pg_temp.tid(9)) ->> 'outcome', 'stale',
  'a step that started from another cursor is stale even when it would move forward');
select is(pg_temp.advance('career_facts_derive', pg_temp.tid(5), pg_temp.tid(9)) ->> 'outcome', 'advanced',
  'a step that started from the cursor moves it on');
select is(pg_temp.advance('stint_relink', null, pg_temp.tid(2)) ->> 'outcome', 'advanced',
  'the other walk moves on its own');
select is(pg_temp.read_walk('career_facts_derive') ->> 'after_id', pg_temp.tid(9)::text,
  'and does not move the first');
select is(pg_temp.advance('career_facts_derive', pg_temp.tid(5), null) ->> 'outcome', 'stale',
  'a walk that ended, reported by a step that started behind the cursor, does not reset it');
select is(pg_temp.advance('career_facts_derive', pg_temp.tid(9), null),
  '{"outcome": "finished", "after_id": null}'::jsonb, 'a walk that ended resets to the start');
select is(pg_temp.read_walk('career_facts_derive') ->> 'after_id', null, 'which the next run reads');
select is(pg_temp.advance('career_facts_derive', pg_temp.tid(9), null) ->> 'outcome', 'stale',
  'a retried reset changes nothing');
select is(pg_temp.advance('career_facts_derive', null, null) ->> 'outcome', 'finished',
  'and a reset at the start is quietly the same');
select is(pg_temp.read_walk('stint_relink') ->> 'after_id', pg_temp.tid(2)::text, 'the other walk is where it was');
select is(pg_temp.n($q$select count(*) from app.career_facts_walks where updated_at is not null$q$), 2,
  'each walk has one row, stamped');

-- A run of rounds over the doors resumes where the last stopped and starts over after the end.
create function pg_temp.derive_round(p_scan integer) returns jsonb language plpgsql as $function$
declare cursor_id uuid; answer jsonb; moved jsonb;
begin
  cursor_id := (pg_temp.read_walk('career_facts_derive') ->> 'after_id')::uuid;
  answer := pg_temp.claim(200, 1, pg_temp.mo(), cursor_id, p_scan);
  moved := pg_temp.advance('career_facts_derive', cursor_id,
    case when answer ->> 'outcome' = 'done' then null else (answer ->> 'last_id')::uuid end);
  return pg_catalog.jsonb_build_object('outcome', answer ->> 'outcome',
    'scanned', (answer ->> 'scanned_count')::integer, 'walk', moved ->> 'outcome', 'from', cursor_id);
end
$function$;
create function pg_temp.relink_round(p_limit integer) returns jsonb language plpgsql as $function$
declare cursor_id uuid; answer jsonb; moved jsonb;
begin
  cursor_id := (pg_temp.read_walk('stint_relink') ->> 'after_id')::uuid;
  answer := pg_temp.relink(p_limit, cursor_id);
  moved := pg_temp.advance('stint_relink', cursor_id,
    case when answer ->> 'outcome' = 'empty' then null else (answer ->> 'last_id')::uuid end);
  return pg_catalog.jsonb_build_object('outcome', answer ->> 'outcome',
    'scanned', (answer ->> 'scanned_count')::integer, 'walk', moved ->> 'outcome', 'from', cursor_id);
end
$function$;
grant execute on function pg_temp.derive_round(integer), pg_temp.relink_round(integer) to public;
select pg_temp.x($q$delete from app.career_facts_walks$q$);
create temporary table cf_rounds (kind text, round integer, answer jsonb) on commit drop;
grant all on cf_rounds to public;
do $rounds$
declare answer jsonb; round integer := 0;
begin
  loop
    round := round + 1;
    answer := pg_temp.derive_round(7);
    insert into cf_rounds values ('derive', round, answer);
    exit when answer ->> 'outcome' = 'done' or round >= 200;
  end loop;
  round := 0;
  loop
    round := round + 1;
    answer := pg_temp.relink_round(3);
    insert into cf_rounds values ('relink', round, answer);
    exit when answer ->> 'outcome' = 'empty' or round >= 200;
  end loop;
end
$rounds$;
select is((select pg_catalog.sum((answer ->> 'scanned')::integer)::integer from cf_rounds where kind = 'derive'),
  pg_temp.n($q$select count(*) from app.people$q$),
  'rounds that each read the cursor, claim and advance look at every person exactly once');
select is((select pg_catalog.max((answer ->> 'scanned')::integer) from cf_rounds where kind = 'derive'), 7,
  'none of them looking at more than the scan limit');
select is((select pg_catalog.count(*)::integer from cf_rounds
  where kind = 'derive' and answer ->> 'walk' not in ('advanced', 'finished')), 0,
  'every step moved the cursor it started from');
select is((select answer ->> 'walk' from cf_rounds where kind = 'derive' order by round desc limit 1), 'finished',
  'and the last, which found nobody left, reset the walk');
select is((select answer -> 'from' from cf_rounds where kind = 'derive' and round = 2),
  (select to_jsonb(pg_temp.q($q$select (select id from (select id from app.people order by id limit 7) as first_window
    order by id desc limit 1)::text$q$))), 'each round after the first started where the one before stopped');
select is(pg_temp.read_walk('career_facts_derive') ->> 'after_id', null, 'so the next run starts at the first person');
select is((select pg_catalog.sum((answer ->> 'scanned')::integer)::integer from cf_rounds where kind = 'relink'),
  pg_temp.n($q$select count(*) from app.person_employment_stints$q$),
  'the stint walk looks at every stint exactly once');
select is((select pg_catalog.count(*)::integer from cf_rounds
  where kind = 'relink' and answer ->> 'walk' not in ('advanced', 'finished')), 0,
  'with every step moving its cursor');
select is(pg_temp.read_walk('stint_relink') ->> 'after_id', null, 'and the walk ending at its start');

select is(pg_temp.trap(pg_catalog.format($q$delete from app.market_companies where id = %L$q$,
    pg_temp.tid(9001))), 'person_employment_stints_company_fkey',
  'a company that a stint links to cannot be deleted');

-- ---------------------------------------------------------------------------
-- Unlinked employers
-- ---------------------------------------------------------------------------

create function pg_temp.ex(p_n integer, p_company text, p_name text) returns void language plpgsql
as $function$
begin
  perform pg_temp.mkp(p_n, 'exa', 5, pg_temp.profile_v5());
  perform pg_temp.write(p_n, 100 + p_n, 1, pg_temp.mo(), pg_temp.facts(pg_catalog.jsonb_build_array(
    pg_temp.stint(1, 'current', 0, 1, 1, pg_catalog.jsonb_build_object(
      'employerName', p_name, 'providerCompanyId', p_company)))));
end
$function$;
grant execute on function pg_temp.ex(integer, text, text) to public;
select pg_temp.x($q$select pg_temp.ex(20, 'popular-co', 'Popular Co')$q$);
select pg_temp.x($q$select pg_temp.ex(21, 'popular-co', 'Popular Co')$q$);
select pg_temp.x($q$select pg_temp.ex(22, 'popular-co', 'Popular Co')$q$);
select pg_temp.x($q$select pg_temp.ex(23, 'popular-co', 'Popular Co')$q$);
select pg_temp.x($q$select pg_temp.ex(24, 'popular-co', 'Popular Co')$q$);
select pg_temp.x($q$select pg_temp.ex(25, null, 'Name Only')$q$);
select pg_temp.x($q$select pg_temp.ex(26, null, 'Name Only')$q$);
select pg_temp.x($q$select pg_temp.ex(27, 'rare-co', 'Rare Co')$q$);
select pg_temp.x($q$select pg_temp.ex(28, 'exa-a', 'Acme Career')$q$);
-- Person 21 lists the same employer twice; person 24 is merged and counts for nothing.
select pg_temp.x($q$update app.people set merged_into_person_id = pg_temp.tid(20) where id = pg_temp.tid(24)$q$);
select pg_temp.x($q$update app.person_career_facts set stint_count = 2 where person_id = pg_temp.tid(21)$q$);
select pg_temp.x($q$insert into app.person_employment_stints (person_id, ordinal, source, source_index,
    provider, employer_name, provider_company_id, link_status, function_key, seniority_min, seniority_max,
    is_current, employer_span_ordinal, title_ordinal, span_is_current)
  values (pg_temp.tid(21), 2, 'past', 0, 'exa', 'Popular Co', 'popular-co', 'unlinked', 'other',
    'unknown', 'unknown', false, 1, 2, false)$q$);

select is(pg_temp.wja($q$select employer_key, provider, provider_company_id, employer_name, person_count
    from private.read_unlinked_employer_counts(10, 2)$q$),
  '[{"provider": "exa", "employer_key": "exa:popular-co", "employer_name": "Popular Co",
     "person_count": 4, "provider_company_id": "popular-co"},
    {"provider": "exa", "employer_key": "name:name only", "employer_name": "Name Only",
     "person_count": 2, "provider_company_id": null}]'::jsonb,
  'employers listed by at least two people, the largest first: a merged person and a twice-listed one count once, a linked employer is left out');
select is(pg_temp.wja($q$select employer_key from private.read_unlinked_employer_counts(10, 3)$q$),
  '[{"employer_key": "exa:popular-co"}]'::jsonb, 'a higher minimum leaves the smaller groups out');
select is(pg_temp.wja($q$select employer_key from private.read_unlinked_employer_counts(1, 1)$q$) ->> 0 is not null,
  true, 'the limit cuts the answer to one row');
select is(pg_catalog.jsonb_array_length(pg_temp.wja($q$select employer_key
    from private.read_unlinked_employer_counts(1, 1)$q$)), 1, 'and returns exactly one');
select is(pg_temp.wja($q$select employer_key from private.read_unlinked_employer_counts(0, 1)$q$), '[]'::jsonb,
  'a limit of zero returns no rows');
select is(pg_temp.wja($q$select employer_key from private.read_unlinked_employer_counts(201, 1)$q$), '[]'::jsonb,
  'a limit above 200 returns no rows');
select is(pg_temp.wja($q$select employer_key from private.read_unlinked_employer_counts(10, 0)$q$), '[]'::jsonb,
  'a minimum of zero returns no rows');
select is(pg_temp.wja($q$select employer_key from private.read_unlinked_employer_counts(10, 1001)$q$), '[]'::jsonb,
  'a minimum above 1000 returns no rows');
select is(pg_temp.wja($q$select employer_key from private.read_unlinked_employer_counts(10, 1)
  where employer_key = 'exa:exa-a'$q$), '[]'::jsonb, 'an employer a tracked company holds is not unlinked');
select pg_temp.x($q$insert into app.market_company_identifiers (market_company_id, kind, value, source)
  values (pg_temp.tid(9002), 'crust_id', '777', 'member')$q$);
select pg_temp.ign(pg_temp.relink());
select is(pg_temp.wja($q$select has_conflict from private.read_unlinked_employer_counts(10, 1)
  where employer_key = 'crust:777'$q$), '[{"has_conflict": true}]'::jsonb,
  'a group with a stint in conflict says so');
select is(pg_temp.wja($q$select has_conflict from private.read_unlinked_employer_counts(10, 1)
  where employer_key = 'exa:popular-co'$q$), '[{"has_conflict": false}]'::jsonb,
  'and a group with none says it has none');

-- ---------------------------------------------------------------------------
-- What the tables and the claim hold: nothing private
-- ---------------------------------------------------------------------------

select is(pg_temp.n($q$select count(*) from app.person_career_facts as facts_row
  where to_jsonb(facts_row)::text like '%PRIVATE%'$q$), 0, 'no facts row holds a private value');
select is(pg_temp.n($q$select count(*) from app.person_employment_stints as stint_row
  where to_jsonb(stint_row)::text like '%PRIVATE%'$q$), 0, 'no stint holds a private value');
select is(pg_temp.n($q$select count(*) from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid in ('app.person_career_facts'::regclass, 'app.person_employment_stints'::regclass)
    and attribute_row.attnum > 0 and not attribute_row.attisdropped
    and attribute_row.attname ~ '(name|school|education|location|text|link|url|email|phone|headline)'
    and attribute_row.attname not in ('employer_name', 'link_status', 'link_kind')$q$), 0,
  'no column is named for a name, a school, a location, text, a link or a contact detail');
select is(pg_temp.claim(50, 2, pg_temp.mo())::text ~ 'PRIVATE', false,
  'and no claim of any band answers one');

select * from finish();
rollback;
