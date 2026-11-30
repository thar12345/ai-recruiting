-- PRO-769. The talent pool: people Provena sourced who were good enough for one Role and did not get the job,
-- and people who said "not now". The objects and grants, the two tables and every check refused with the
-- constraint that holds it, the three policy settings and their limits, the vectors shared with the domain,
-- then the refresh door and the match doors on fixtures of four clients (one opted in from the start, one with
-- no policy, one opted out, one whose stamps say allowed but whose policy was corrected to denied): who enters
-- and who never does, every closing reason and the reopening, the second pass that changes nothing and a pass
-- split across pages, the policy settings read by the next pass and the next match, every match rule and
-- exclusion (suppression at one client and not at the other, the opt-in rule both ways, contact for any Role,
-- the revisit date, working at the client, the Role already holding the person, a profile found by no refresh),
-- freshness, one match per person with the Role's own client first, that no match names another client, a
-- person, a Role title or another client's Role, that a barred or erased person is hidden before the pass has
-- closed the entry, the list doors, the Member doors, and the two redaction holds. Last, that an entry holds
-- no foreign key and every reader tolerates an id whose row is gone, and that a match read scans at most 1000
-- people and reports the rest as truncated, while the barring checks still drop a person with two entries.
--
-- The events, candidacies, snapshots and career facts are stored directly with the foreign keys and triggers of
-- their tables off, as suites 372 and 375 store theirs, because their writers are other tickets' and are tested
-- there; the doors under test run with them on. The whole suite is one transaction, so every row it writes is
-- undone with it.
begin;
select plan(199);

create temporary table tp_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into tp_objects (signature, runtime_role, volatility) values
  ('private.talent_pool_furthest_stage(boolean, boolean, boolean, boolean)', null, 'i'),
  ('private.decide_talent_pool_entry(text, boolean, boolean, text, boolean, text, text[])', null, 'i'),
  ('private.talent_pool_revisit_after(date, integer)', null, 'i'),
  ('private.talent_pool_seniority_fits(text, text, text, text)', null, 'i'),
  ('private.talent_pool_grouped_codes(text[])', null, 'i'),
  ('private.talent_pool_person_barred_reason(uuid)', null, 's'),
  ('private.talent_pool_last_known_job(uuid)', null, 's'),
  ('private.talent_pool_works_at_company(uuid, uuid)', null, 's'),
  ('private.talent_pool_origin_opted_in(uuid, uuid)', null, 's'),
  ('private.talent_pool_entry_is_live(uuid, uuid)', null, 's'),
  ('private.talent_pool_unit_facts(uuid)', null, 's'),
  ('private.talent_pool_entry_json(app.talent_pool_entries)', null, 's'),
  ('private.role_pool_matches_json(uuid, integer)', null, 's'),
  ('private.talent_pool_page_json(text, text, uuid, uuid, integer)', null, 's'),
  ('private.refresh_talent_pool_entries(integer)', 'provena_worker', 'v'),
  ('private.load_role_pool_matches(uuid, integer)', 'provena_worker', 's'),
  ('private.load_talent_pool(text, text, uuid, uuid, integer)', 'provena_worker', 's'),
  ('private.load_role_pool_matches_for_member(uuid, uuid, uuid, integer)', 'provena_web', 's'),
  ('private.load_talent_pool_for_member(uuid, uuid, text, text, uuid, uuid, integer)', 'provena_web', 's');
grant select on tp_objects to public;

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000037601'), ('00000000-0000-4000-8000-000000037602');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000376' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
-- A statement as the owner with the foreign keys and triggers of the tables off, for rows whose writers are
-- other tickets'. The caller's role and the checks of the doors are restored afterwards.
create function pg_temp.xr(p_sql text) returns void language plpgsql
as $function$
declare caller text := current_user;
begin
  reset role;
  set local session_replication_role = replica;
  set local role provena_migrator;
  execute p_sql;
  reset role;
  set local session_replication_role = origin;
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
create function pg_temp.w(p_sql text) returns jsonb language sql as $function$
  select pg_temp.asr('provena_worker', p_sql)
$function$;
-- The matches a worker door answers for a Role, as the door's own answer.
create function pg_temp.matches(p_role integer, p_limit integer) returns jsonb language sql as $function$
  select pg_temp.w(pg_catalog.format('select outcome, matches_json from private.load_role_pool_matches(%L, %s)',
    pg_temp.tid(p_role), p_limit))
$function$;
-- The people of a matches answer by number, in the order of the answer.
create function pg_temp.ids(p_answer jsonb) returns text language sql immutable as $function$
  select pg_catalog.string_agg(pg_catalog.right(match_row.value ->> 'personId', 4)::integer::text, ','
    order by match_row.n)
  from pg_catalog.jsonb_array_elements(p_answer -> 'matches_json' -> 'matches') with ordinality
    as match_row (value, n)
$function$;
-- One person's match in an answer.
create function pg_temp.m(p_answer jsonb, p_person integer) returns jsonb language sql immutable as $function$
  select match_row.value
  from pg_catalog.jsonb_array_elements(p_answer -> 'matches_json' -> 'matches') as match_row (value)
  where match_row.value ->> 'personId' = pg_temp.tid(p_person)::text
$function$;
-- One entry as a line: kind, furthest stage, ended by, list, codes, Role filled, stamp, status, closing reason.
create function pg_temp.es(p_person integer, p_role integer) returns text language sql as $function$
  select pg_catalog.concat_ws(':', entry_row.kind, entry_row.furthest_stage, entry_row.ended_by,
    coalesce(entry_row.ended_reason_list, '-'), pg_catalog.array_to_string(entry_row.ended_reason_codes, '|'),
    entry_row.origin_role_filled::text, entry_row.origin_training_use, entry_row.status,
    coalesce(entry_row.closed_reason, '-'))
  from app.talent_pool_entries as entry_row
  where entry_row.person_id = pg_temp.tid(p_person) and entry_row.origin_role_id = pg_temp.tid(p_role)
$function$;
-- The content of every entry without its id and times, so two passes over the same data can be compared.
create function pg_temp.signature() returns text language sql as $function$
  select pg_catalog.md5(coalesce(pg_catalog.string_agg(
    pg_catalog.concat_ws('|', entry_row.person_id::text, entry_row.origin_role_id::text,
      entry_row.origin_company_id::text, entry_row.kind, entry_row.furthest_stage, entry_row.ended_by,
      entry_row.ended_at::text, coalesce(entry_row.ended_reason_list, '-'),
      pg_catalog.array_to_string(entry_row.ended_reason_codes, ','), entry_row.origin_role_filled::text,
      entry_row.origin_training_use, coalesce(entry_row.last_job_function_key, '-'),
      coalesce(entry_row.last_job_seniority_min, '-'), coalesce(entry_row.last_job_seniority_max, '-'),
      coalesce(entry_row.last_job_facts_snapshot_id::text, '-'), coalesce(entry_row.revisit_after::text, '-'),
      entry_row.status, coalesce(entry_row.closed_reason, '-')),
    ';' order by entry_row.person_id, entry_row.origin_role_id), ''))
  from app.talent_pool_entries as entry_row
$function$;
-- Runs the pass until it completes, a page of p_limit people at a time, and sums what each page counted.
create function pg_temp.run_pass(p_limit integer) returns jsonb language plpgsql as $function$
declare
  page jsonb;
  pages integer := 0;
  read_total integer := 0;
  opened_total integer := 0;
  updated_total integer := 0;
  closed_total integer := 0;
  unchanged_total integer := 0;
  awaiting_total integer := 0;
begin
  loop
    page := pg_temp.w(pg_catalog.format('select * from private.refresh_talent_pool_entries(%s)', p_limit));
    exit when page ->> 'outcome' <> 'refreshed';
    pages := pages + 1;
    read_total := read_total + (page ->> 'read_count')::integer;
    opened_total := opened_total + (page ->> 'opened_count')::integer;
    updated_total := updated_total + (page ->> 'updated_count')::integer;
    closed_total := closed_total + (page ->> 'closed_count')::integer;
    unchanged_total := unchanged_total + (page ->> 'unchanged_count')::integer;
    awaiting_total := awaiting_total + (page ->> 'awaiting_record_count')::integer;
    exit when (page ->> 'pass_complete')::boolean or pages >= 200;
  end loop;
  return pg_catalog.jsonb_build_object('pages', pages, 'read', read_total, 'opened', opened_total,
    'updated', updated_total, 'closed', closed_total, 'unchanged', unchanged_total, 'awaiting', awaiting_total);
end
$function$;

-- ---------------------------------------------------------------------------
-- Objects, grants and tables
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from tp_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is null), 0,
  'every function of this ticket exists');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-769.%'), 19,
  'nineteen functions carry a comment of this ticket');
select is((select pg_catalog.string_agg(object_row.signature || ' for ' || runtime_role.role_name, '; ')
  from tp_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_backup'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'execute')
    is distinct from coalesce(object_row.runtime_role = runtime_role.role_name, false)), null,
  'only the named runtime can execute each door and no one can execute a helper, the dataset reader included');
select is((select pg_catalog.string_agg(object_row.signature, '; ')
  from tp_objects as object_row
  join pg_catalog.pg_proc as proc_row on proc_row.oid = pg_catalog.to_regprocedure(object_row.signature)
  where proc_row.provolatile <> object_row.volatility::pg_catalog."char"
    or not proc_row.prosecdef or proc_row.proconfig is distinct from array['search_path=""']), null,
  'each is as volatile as it should be, a security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname, '; ')
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-769.%'
    and (pg_catalog.has_function_privilege('provena_web', proc_row.oid, 'execute')
      or pg_catalog.has_function_privilege('provena_worker', proc_row.oid, 'execute'))
    and exists (select 1
      from pg_catalog.generate_series(1, pg_catalog.cardinality(proc_row.proargnames)) as argument_row(position)
      where proc_row.proargnames[argument_row.position] like '%company%'
        and coalesce(proc_row.proargmodes[argument_row.position], 'i') in ('i', 'b', 'v'))), null,
  'no door of the pool takes a client: a caller cannot widen the scope');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-769.%'
    and proc_row.proargtypes::pg_catalog.oid[] && (select pg_catalog.array_agg(type_row.oid)
      from pg_catalog.pg_type as type_row where type_row.typtype = 'e')), 0,
  'no function names an enum type, so a later enum swap is not blocked');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-769.%'
    and (proc_row.prosrc ~* '\m(insert|update|delete)\s+(into|from)?\s*app\.(candidacies|outbox_events|autonomous_sourcing_results|messages)'
      or proc_row.prosrc like '%app.outbox\_events%' or proc_row.prosrc like '%app.messages%')), 0,
  'nothing here writes a candidacy, a result, an outbox row or a message, so nothing is contacted');
select is((select pg_catalog.string_agg(proc_row.proname, '; ' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-769.%'
    and proc_row.prosrc ~* '\m(insert into|update|delete from)\s+app\.talent_pool'),
  'refresh_talent_pool_entries', 'the refresh door is the only function that writes the pool''s tables');
select ok((select proc_row.prosrc like '%for update skip locked%'
  from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.refresh_talent_pool_entries(integer)'::pg_catalog.regprocedure),
  'the refresh door takes its state row for update skip locked, so a second run answers busy');

select has_table('app', 'talent_pool_entries', 'the pool entries table exists');
select has_table('app', 'talent_pool_refresh_state', 'the refresh state table exists');
select is((select pg_catalog.string_agg(attribute_row.attname::text || ':' || attribute_row.atttypid::pg_catalog.regtype::text
    || ':' || attribute_row.attnotnull::text, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.talent_pool_entries'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id:uuid:true,person_id:uuid:true,origin_role_id:uuid:true,origin_company_id:uuid:true,origin_candidacy_id:uuid:true,'
  || 'rule_version:smallint:true,kind:text:true,furthest_stage:text:true,ended_by:text:true,'
  || 'ended_at:timestamp with time zone:true,ended_reason_list:text:false,ended_reason_codes:text[]:true,'
  || 'origin_role_filled:boolean:true,origin_training_use:text:true,origin_function_key:text:false,'
  || 'origin_seniority_min:text:false,origin_seniority_max:text:false,last_job_function_key:text:false,'
  || 'last_job_seniority_min:text:false,last_job_seniority_max:text:false,last_job_facts_snapshot_id:uuid:false,'
  || 'revisit_after:date:false,status:text:true,closed_reason:text:false,closed_at:timestamp with time zone:false,'
  || 'entered_at:timestamp with time zone:true,updated_at:timestamp with time zone:true',
  'an entry holds ids, words, codes, dates and a snapshot id, and no name, no text and no profile');
select is((select pg_catalog.bool_and(class_row.relrowsecurity) from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.talent_pool_entries'::pg_catalog.regclass,
    'app.talent_pool_refresh_state'::pg_catalog.regclass)), true, 'row level security is enabled on both');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_dataset_reader'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public'))
    as runtime_role (role_name)
  cross join (values ('app.talent_pool_entries'), ('app.talent_pool_refresh_state')) as table_row (table_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger'))
    as privilege (privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, table_row.table_name, privilege.privilege_name)), 0,
  'no runtime role and not the dataset reader holds a privilege on either table');
select is((select pg_catalog.string_agg(policy.polname::text || ' on ' || policy.polrelid::pg_catalog.regclass::text,
    ',' order by policy.polrelid::pg_catalog.regclass::text) from pg_catalog.pg_policy as policy
  where policy.polrelid in ('app.talent_pool_entries'::pg_catalog.regclass,
    'app.talent_pool_refresh_state'::pg_catalog.regclass)),
  'backup_select on app.talent_pool_entries,backup_select on app.talent_pool_refresh_state',
  'only the backup read policy exists on each');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.talent_pool_entries', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.talent_pool_refresh_state', 'select'),
  'the backup role reads both tables');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.contype = 'f'
    and (constraint_row.conrelid = 'app.talent_pool_entries'::pg_catalog.regclass
      or constraint_row.confrelid = 'app.talent_pool_entries'::pg_catalog.regclass)), 0,
  'no foreign key joins an entry to a person, a Role, a Company or a candidacy, so a refresh page takes no key share lock on them');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname)
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'talent_pool_entries'),
  'talent_pool_entries_match_idx,talent_pool_entries_person_role_key,talent_pool_entries_pkey',
  'the table has its key, the one entry per person and origin Role and the match index');
select is((select pg_catalog.pg_get_indexdef('app.talent_pool_entries_match_idx'::pg_catalog.regclass)),
  'CREATE INDEX talent_pool_entries_match_idx ON app.talent_pool_entries USING btree (last_job_function_key) WHERE (status = ''open''::text)',
  'the match index is partial on the open entries');
select is((select pg_catalog.pg_get_indexdef('app.company_suppressions_complaint_idx'::pg_catalog.regclass)),
  'CREATE INDEX company_suppressions_complaint_idx ON app.company_suppressions USING btree (company_id) WHERE (is_active AND (reason = ''complaint''::text))',
  'the complaint index is partial on the active complaints');
select is((select pg_catalog.count(*)::integer from app.talent_pool_refresh_state), 1,
  'the state table holds its one row');
select is((select state_row.after_person_id is null and state_row.pass_started_at is null
    and state_row.last_pass_completed_at is null and state_row.passes_completed = 0
  from app.talent_pool_refresh_state as state_row), true, 'it starts at the beginning of a pass');
select is(pg_temp.trap($q$insert into app.talent_pool_refresh_state (singleton) values (false)$q$),
  'talent_pool_refresh_state_singleton_check', 'the state table refuses a second row that is not the one');
select is(pg_temp.trap($q$insert into app.talent_pool_refresh_state (singleton) values (true)$q$),
  'talent_pool_refresh_state_pkey', 'and a second row that is');
select is(pg_temp.trap($q$update app.talent_pool_refresh_state set passes_completed = -1$q$),
  'talent_pool_refresh_state_passes_check', 'a pass count cannot be negative');

-- the policy settings
select is((select pg_catalog.string_agg(attribute_row.attname::text || ':' || attribute_row.atttypid::pg_catalog.regtype::text
    || ':' || attribute_row.attnotnull::text || ':' || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid),
    ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and attribute_row.attname like 'talent\_pool\_%'),
  'talent_pool_not_now_revisit_months:smallint:true:6,talent_pool_recent_contact_days:smallint:true:90,'
  || 'talent_pool_unusable_profile_days:smallint:true:730',
  'the three columns are typed, not null and default to 6 months, 90 days and 730 days');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into app.talent_intelligence_policy_versions (version_number, origin, %I)
        values (900, 'migration', %s)$q$, attempt.column_name, attempt.value)),
    ',' order by attempt.label)
  from (values
    ('a_revisit_0', 'talent_pool_not_now_revisit_months', '0'),
    ('b_revisit_121', 'talent_pool_not_now_revisit_months', '121'),
    ('c_revisit_1', 'talent_pool_not_now_revisit_months', '1'),
    ('d_revisit_120', 'talent_pool_not_now_revisit_months', '120'),
    ('e_contact_0', 'talent_pool_recent_contact_days', '0'),
    ('f_contact_3651', 'talent_pool_recent_contact_days', '3651'),
    ('g_contact_1', 'talent_pool_recent_contact_days', '1'),
    ('h_contact_3650', 'talent_pool_recent_contact_days', '3650'),
    ('i_unusable_29', 'talent_pool_unusable_profile_days', '29'),
    ('j_unusable_3651', 'talent_pool_unusable_profile_days', '3651'),
    ('k_unusable_30', 'talent_pool_unusable_profile_days', '30'),
    ('l_unusable_3650', 'talent_pool_unusable_profile_days', '3650')) as attempt (label, column_name, value)),
  'a_revisit_0=talent_intelligence_policy_versions_pool_revisit_check,'
  || 'b_revisit_121=talent_intelligence_policy_versions_pool_revisit_check,'
  || 'c_revisit_1=ok,d_revisit_120=ok,'
  || 'e_contact_0=talent_intelligence_policy_versions_pool_contact_check,'
  || 'f_contact_3651=talent_intelligence_policy_versions_pool_contact_check,'
  || 'g_contact_1=ok,h_contact_3650=ok,'
  || 'i_unusable_29=talent_intelligence_policy_versions_pool_unusable_check,'
  || 'j_unusable_3651=talent_intelligence_policy_versions_pool_unusable_check,'
  || 'k_unusable_30=ok,l_unusable_3650=ok',
  'each column is checked at both edges');
select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal::text || ':' || limit_row.setting_key || ':'
    || limit_row.kind || ':' || limit_row.minimum::text || ':' || limit_row.maximum::text, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal between 54 and 56$q$),
  '54:talent_pool_not_now_revisit_months:integer:1:36,55:talent_pool_recent_contact_days:integer:30:365,'
  || '56:talent_pool_unusable_profile_days:integer:180:1825',
  'the limits end with the three settings of this ticket');
select is(pg_temp.q('select pg_catalog.count(*) from private.talent_intelligence_policy_limits() as limit_row where limit_row.ordinal <= 56'), '56',
  'the limits hold fifty-six settings up to this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and constraint_row.conname like 'talent\_intelligence\_policy\_versions\_pool\_%'), 3,
  'each column has one named check');
select is(pg_temp.q($q$select (private.talent_intelligence_policy_settings(policy_row) ->> 'talent_pool_not_now_revisit_months')
    || ':' || (private.talent_intelligence_policy_settings(policy_row) ->> 'talent_pool_recent_contact_days')
    || ':' || (private.talent_intelligence_policy_settings(policy_row) ->> 'talent_pool_unusable_profile_days')
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1$q$),
  '6:90:730', 'the settings document of version 1 carries the three keys');
select is(pg_temp.q($q$select pg_catalog.count(*) from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.minimum > limit_row.maximum$q$), '0', 'no limit has a minimum above its maximum');

-- the revision
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261130130428' and revision.minimum_runtime_revision = '20261129184629'
    and revision.release_sha is null),
  'the revision row records the previous head''s floor, because the change is additive');

-- ---------------------------------------------------------------------------
-- Vectors shared with the domain's talent-pool.test.ts (the literal equals talent-pool.vectors.json, which
-- scripts/database/talent-intelligence-talent-pool-vectors.test.ts checks)
-- ---------------------------------------------------------------------------

create temporary table tp_vectors (document jsonb not null) on commit drop;
grant select on tp_vectors to public;
insert into tp_vectors (document) values ($vectors$
{
  "entryDecisions": [
    {
      "name": "no candidacy",
      "facts": {
        "candidacyState": null,
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "no_candidacy"
      }
    },
    {
      "name": "hired",
      "facts": {
        "candidacyState": "hired",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "hired"
      }
    },
    {
      "name": "not approved by the CPL",
      "facts": {
        "candidacyState": "published",
        "cplApproved": false,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "not_cpl_approved"
      }
    },
    {
      "name": "rejected by the CPL for this Role",
      "facts": {
        "candidacyState": "client_passed",
        "cplApproved": true,
        "cplRejected": true,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "not_cpl_approved"
      }
    },
    {
      "name": "still surfaced",
      "facts": {
        "candidacyState": "surfaced",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "not_cpl_approved"
      }
    },
    {
      "name": "candidacy rejected by the CPL",
      "facts": {
        "candidacyState": "cpl_rejected",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "not_cpl_approved"
      }
    },
    {
      "name": "imported person",
      "facts": {
        "candidacyState": "client_passed",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "chat_import",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "not_sourced_by_provena"
      }
    },
    {
      "name": "unknown found path",
      "facts": {
        "candidacyState": "client_passed",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "unknown",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "not_sourced_by_provena"
      }
    },
    {
      "name": "not now with bad timing",
      "facts": {
        "candidacyState": "replied",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": "not_interested",
        "triageCodes": [
          "bad_timing"
        ]
      },
      "expected": {
        "kind": "not_now",
        "endedBy": "not_now_reply",
        "notEnteredCode": null
      }
    },
    {
      "name": "not now with every timing chip",
      "facts": {
        "candidacyState": "replied",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": "not_interested",
        "triageCodes": [
          "bad_timing",
          "happy_where_they_are",
          "not_looking"
        ]
      },
      "expected": {
        "kind": "not_now",
        "endedBy": "not_now_reply",
        "notEnteredCode": null
      }
    },
    {
      "name": "not now from a chat search",
      "facts": {
        "candidacyState": "replied",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "chat_search",
        "roleArchived": false,
        "triageOutcome": "not_interested",
        "triageCodes": [
          "not_looking"
        ]
      },
      "expected": {
        "kind": "not_now",
        "endedBy": "not_now_reply",
        "notEnteredCode": null
      }
    },
    {
      "name": "timing chip mixed with comp too low",
      "facts": {
        "candidacyState": "replied",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": "not_interested",
        "triageCodes": [
          "bad_timing",
          "comp_too_low"
        ]
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "closed_by_reply"
      }
    },
    {
      "name": "not interested with no chip",
      "facts": {
        "candidacyState": "replied",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": "not_interested",
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "closed_by_reply"
      }
    },
    {
      "name": "not interested for location",
      "facts": {
        "candidacyState": "replied",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": "not_interested",
        "triageCodes": [
          "wrong_location"
        ]
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "closed_by_reply"
      }
    },
    {
      "name": "declined after replying",
      "facts": {
        "candidacyState": "replied",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": "declined",
        "triageCodes": [
          "too_senior"
        ]
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "closed_by_reply"
      }
    },
    {
      "name": "a reply close wins over a client pass",
      "facts": {
        "candidacyState": "client_passed",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": "declined",
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "closed_by_reply"
      }
    },
    {
      "name": "client passed",
      "facts": {
        "candidacyState": "client_passed",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": "second_in_line",
        "endedBy": "client_passed",
        "notEnteredCode": null
      }
    },
    {
      "name": "rejected by the client",
      "facts": {
        "candidacyState": "rejected_by_client",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": "second_in_line",
        "endedBy": "rejected_by_client",
        "notEnteredCode": null
      }
    },
    {
      "name": "offer declined",
      "facts": {
        "candidacyState": "offer_declined",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": "second_in_line",
        "endedBy": "offer_declined",
        "notEnteredCode": null
      }
    },
    {
      "name": "client pass corrected to approved on an active Role",
      "facts": {
        "candidacyState": "client_approved",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "in_progress"
      }
    },
    {
      "name": "role closed while published",
      "facts": {
        "candidacyState": "published",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": true,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": "second_in_line",
        "endedBy": "role_closed",
        "notEnteredCode": null
      }
    },
    {
      "name": "role closed from cpl approved",
      "facts": {
        "candidacyState": "cpl_approved",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": true,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": "second_in_line",
        "endedBy": "role_closed",
        "notEnteredCode": null
      }
    },
    {
      "name": "role closed at the offer",
      "facts": {
        "candidacyState": "offer",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": true,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": "second_in_line",
        "endedBy": "role_closed",
        "notEnteredCode": null
      }
    },
    {
      "name": "role closed while the client had approved",
      "facts": {
        "candidacyState": "client_approved",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": true,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": "second_in_line",
        "endedBy": "role_closed",
        "notEnteredCode": null
      }
    },
    {
      "name": "client pass on an archived Role is still a client pass",
      "facts": {
        "candidacyState": "client_passed",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": true,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": "second_in_line",
        "endedBy": "client_passed",
        "notEnteredCode": null
      }
    },
    {
      "name": "in sequence on an active Role",
      "facts": {
        "candidacyState": "in_sequence",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "in_progress"
      }
    },
    {
      "name": "interviewing on an active Role",
      "facts": {
        "candidacyState": "interviewing",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": false,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "in_progress"
      }
    },
    {
      "name": "hired wins over an archived Role",
      "facts": {
        "candidacyState": "hired",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": true,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": null,
        "endedBy": null,
        "notEnteredCode": "hired"
      }
    },
    {
      "name": "role closed from an autonomous find",
      "facts": {
        "candidacyState": "replied",
        "cplApproved": true,
        "cplRejected": false,
        "foundPath": "autonomous_search",
        "roleArchived": true,
        "triageOutcome": null,
        "triageCodes": []
      },
      "expected": {
        "kind": "second_in_line",
        "endedBy": "role_closed",
        "notEnteredCode": null
      }
    }
  ],
  "furthestStages": [
    {
      "sentToClient": false,
      "clientApproved": false,
      "interviewed": false,
      "reachedOffer": false,
      "expected": "cpl_approved"
    },
    {
      "sentToClient": true,
      "clientApproved": false,
      "interviewed": false,
      "reachedOffer": false,
      "expected": "sent_to_client"
    },
    {
      "sentToClient": true,
      "clientApproved": true,
      "interviewed": false,
      "reachedOffer": false,
      "expected": "client_approved"
    },
    {
      "sentToClient": true,
      "clientApproved": true,
      "interviewed": true,
      "reachedOffer": false,
      "expected": "interviewed"
    },
    {
      "sentToClient": true,
      "clientApproved": true,
      "interviewed": true,
      "reachedOffer": true,
      "expected": "reached_offer"
    },
    {
      "sentToClient": false,
      "clientApproved": false,
      "interviewed": false,
      "reachedOffer": true,
      "expected": "reached_offer"
    },
    {
      "sentToClient": false,
      "clientApproved": false,
      "interviewed": true,
      "reachedOffer": false,
      "expected": "interviewed"
    },
    {
      "sentToClient": false,
      "clientApproved": true,
      "interviewed": false,
      "reachedOffer": false,
      "expected": "client_approved"
    },
    {
      "sentToClient": true,
      "clientApproved": false,
      "interviewed": true,
      "reachedOffer": false,
      "expected": "interviewed"
    }
  ],
  "revisitDates": [
    {
      "endedOn": "2026-03-15",
      "months": 6,
      "expected": "2026-09-15"
    },
    {
      "endedOn": "2026-08-31",
      "months": 6,
      "expected": "2027-02-28"
    },
    {
      "endedOn": "2027-08-31",
      "months": 6,
      "expected": "2028-02-29"
    },
    {
      "endedOn": "2026-12-31",
      "months": 2,
      "expected": "2027-02-28"
    },
    {
      "endedOn": "2026-01-31",
      "months": 1,
      "expected": "2026-02-28"
    },
    {
      "endedOn": "2028-01-31",
      "months": 1,
      "expected": "2028-02-29"
    },
    {
      "endedOn": "2026-11-30",
      "months": 3,
      "expected": "2027-02-28"
    },
    {
      "endedOn": "2026-05-31",
      "months": 36,
      "expected": "2029-05-31"
    },
    {
      "endedOn": "2026-02-28",
      "months": 12,
      "expected": "2027-02-28"
    }
  ],
  "seniorityFits": [
    {
      "role": {
        "min": "senior",
        "max": "lead"
      },
      "person": {
        "min": "mid",
        "max": "mid"
      },
      "expected": true
    },
    {
      "role": {
        "min": "senior",
        "max": "lead"
      },
      "person": {
        "min": "junior",
        "max": "junior"
      },
      "expected": false
    },
    {
      "role": {
        "min": "senior",
        "max": "lead"
      },
      "person": {
        "min": "manager",
        "max": "director"
      },
      "expected": true
    },
    {
      "role": {
        "min": "senior",
        "max": "lead"
      },
      "person": {
        "min": "director",
        "max": "director"
      },
      "expected": false
    },
    {
      "role": {
        "min": "senior",
        "max": "lead"
      },
      "person": {
        "min": "unknown",
        "max": "unknown"
      },
      "expected": false
    },
    {
      "role": {
        "min": "executive",
        "max": "executive"
      },
      "person": {
        "min": "director",
        "max": "director"
      },
      "expected": true
    },
    {
      "role": {
        "min": "executive",
        "max": "executive"
      },
      "person": {
        "min": "manager",
        "max": "manager"
      },
      "expected": false
    },
    {
      "role": {
        "min": "junior",
        "max": "junior"
      },
      "person": {
        "min": "mid",
        "max": "mid"
      },
      "expected": true
    },
    {
      "role": {
        "min": "junior",
        "max": "junior"
      },
      "person": {
        "min": "senior",
        "max": "senior"
      },
      "expected": false
    },
    {
      "role": {
        "min": "senior",
        "max": "senior"
      },
      "person": {
        "min": "mid",
        "max": "lead"
      },
      "expected": true
    },
    {
      "role": {
        "min": "mid",
        "max": "senior"
      },
      "person": {
        "min": "executive",
        "max": "executive"
      },
      "expected": false
    }
  ]
}
$vectors$::pg_catalog.jsonb);
select is(pg_temp.q($q$select pg_catalog.string_agg(vector.value ->> 'name', '; ')
  from tp_vectors as v
  cross join lateral pg_catalog.jsonb_array_elements(v.document -> 'entryDecisions') as vector (value)
  where (select decided.kind is not distinct from (vector.value -> 'expected' ->> 'kind')
        and decided.ended_by is not distinct from (vector.value -> 'expected' ->> 'endedBy')
        and decided.not_entered_code is not distinct from (vector.value -> 'expected' ->> 'notEnteredCode')
      from private.decide_talent_pool_entry(
        vector.value -> 'facts' ->> 'candidacyState',
        (vector.value -> 'facts' ->> 'cplApproved')::boolean,
        (vector.value -> 'facts' ->> 'cplRejected')::boolean,
        vector.value -> 'facts' ->> 'foundPath',
        (vector.value -> 'facts' ->> 'roleArchived')::boolean,
        vector.value -> 'facts' ->> 'triageOutcome',
        coalesce(array(select pg_catalog.jsonb_array_elements_text(vector.value -> 'facts' -> 'triageCodes')),
          '{}'::pg_catalog.text[])) as decided) is not true$q$), null,
  'every entry decision vector gives the same answer in SQL as in TypeScript');
select is(pg_temp.q($q$select pg_catalog.string_agg(vector.n::text, ',')
  from tp_vectors as v
  cross join lateral pg_catalog.jsonb_array_elements(v.document -> 'furthestStages') with ordinality as vector (value, n)
  where private.talent_pool_furthest_stage(
      (vector.value ->> 'sentToClient')::boolean, (vector.value ->> 'clientApproved')::boolean,
      (vector.value ->> 'interviewed')::boolean, (vector.value ->> 'reachedOffer')::boolean)
    is distinct from (vector.value ->> 'expected')$q$), null,
  'every furthest stage vector gives the same answer in SQL as in TypeScript');
select is(pg_temp.q($q$select pg_catalog.string_agg(vector.n::text, ',')
  from tp_vectors as v
  cross join lateral pg_catalog.jsonb_array_elements(v.document -> 'revisitDates') with ordinality as vector (value, n)
  where private.talent_pool_revisit_after((vector.value ->> 'endedOn')::date, (vector.value ->> 'months')::integer)::text
    is distinct from (vector.value ->> 'expected')$q$), null,
  'every revisit date vector, month-end clamps included, gives the same answer in SQL as in TypeScript');
select is(pg_temp.q($q$select pg_catalog.string_agg(vector.n::text, ',')
  from tp_vectors as v
  cross join lateral pg_catalog.jsonb_array_elements(v.document -> 'seniorityFits') with ordinality as vector (value, n)
  where private.talent_pool_seniority_fits(
      vector.value -> 'role' ->> 'min', vector.value -> 'role' ->> 'max',
      vector.value -> 'person' ->> 'min', vector.value -> 'person' ->> 'max')
    is distinct from (vector.value ->> 'expected')::boolean$q$), null,
  'every seniority vector gives the same answer in SQL as in TypeScript');
select is(pg_temp.q($q$select private.talent_pool_seniority_fits('senior', 'lead', null, 'mid')::text$q$), 'false',
  'a missing level never fits, and the answer is false, not null');
select is(pg_temp.q($q$select private.talent_pool_grouped_codes(array['too_senior', 'brain:3f1e2d4c-0000-4000-8000-000000000001',
    'too_senior', '3f1e2d4c-0000-4000-8000-000000000002', 'wrong_location'])::text$q$),
  '["too_senior", "role_brain_item", "wrong_location"]',
  'reason codes are grouped, each word once, in the order it first appears');
select is(pg_temp.q($q$select private.talent_pool_grouped_codes(null)::text$q$), '[]', 'no codes is an empty list');

-- ---------------------------------------------------------------------------
-- Fixtures: one Member, four Companies and their policies, Roles with their kinds, and people with a profile,
-- career facts, a candidacy and the events of their search
-- ---------------------------------------------------------------------------

reset role;
set local session_replication_role = replica;
set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(9200), '00000000-0000-4000-8000-000000037601', 'tp-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(9201), '00000000-0000-4000-8000-000000037602', 'tp-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, primary_domain, status, archived_at, created_by_member_id) values
  (pg_temp.tid(1), 'CLIENT_NAME_SENTINEL_A', 'tp-co-a', 'client-a.example', 'active', null, pg_temp.tid(9200)),
  (pg_temp.tid(2), 'CLIENT_NAME_SENTINEL_B', 'tp-co-b', 'client-b.example', 'active', null, pg_temp.tid(9200)),
  (pg_temp.tid(3), 'CLIENT_NAME_SENTINEL_C', 'tp-co-c', 'client-c.example', 'active', null, pg_temp.tid(9200)),
  (pg_temp.tid(4), 'CLIENT_NAME_SENTINEL_D', 'tp-co-d', 'client-d.example', 'active', null, pg_temp.tid(9200));
insert into app.company_data_use_policies (id, company_id, training_use, basis_code, effective_from, recorded_by_member_id, recorded_at) values
  (pg_temp.tid(5001), pg_temp.tid(1), 'allowed', 'onboarding_clause', pg_catalog.now() - interval '1100 days', pg_temp.tid(9200), pg_catalog.now() - interval '1100 days'),
  (pg_temp.tid(5003), pg_temp.tid(3), 'denied', 'onboarding_clause', pg_catalog.now() - interval '1100 days', pg_temp.tid(9200), pg_catalog.now() - interval '1100 days'),
  (pg_temp.tid(5004), pg_temp.tid(4), 'allowed', 'onboarding_clause', pg_catalog.now() - interval '1100 days', pg_temp.tid(9200), pg_catalog.now() - interval '1100 days'),
  (pg_temp.tid(5005), pg_temp.tid(4), 'denied', 'onboarding_clause', pg_catalog.now() - interval '100 days', pg_temp.tid(9200), pg_catalog.now());
insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at, created_by_member_id) values
  (pg_temp.tid(11), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_11', 'archived', 'America/Toronto', pg_catalog.now() - interval '300 days', pg_catalog.now() - interval '20 days', pg_temp.tid(9200)),
  (pg_temp.tid(12), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_12', 'active', 'America/Toronto', pg_catalog.now(), null, pg_temp.tid(9200)),
  (pg_temp.tid(13), pg_temp.tid(2), 'ROLE_TITLE_SENTINEL_13', 'active', 'America/Toronto', pg_catalog.now(), null, pg_temp.tid(9200)),
  (pg_temp.tid(14), pg_temp.tid(3), 'ROLE_TITLE_SENTINEL_14', 'active', 'America/Toronto', pg_catalog.now(), null, pg_temp.tid(9200)),
  (pg_temp.tid(15), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_15', 'active', 'America/Toronto', pg_catalog.now(), null, pg_temp.tid(9200)),
  (pg_temp.tid(16), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_16', 'active', 'America/Toronto', pg_catalog.now(), null, pg_temp.tid(9200)),
  (pg_temp.tid(17), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_17', 'active', 'America/Toronto', pg_catalog.now(), null, pg_temp.tid(9200)),
  (pg_temp.tid(18), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_18', 'archived', 'America/Toronto', pg_catalog.now() - interval '300 days', pg_catalog.now() - interval '5 days', pg_temp.tid(9200)),
  (pg_temp.tid(21), pg_temp.tid(1), 'ROLE_TITLE_SENTINEL_21', 'active', 'America/Toronto', pg_catalog.now() - interval '300 days', null, pg_temp.tid(9200)),
  (pg_temp.tid(22), pg_temp.tid(2), 'ROLE_TITLE_SENTINEL_22', 'active', 'America/Toronto', pg_catalog.now() - interval '300 days', null, pg_temp.tid(9200)),
  (pg_temp.tid(23), pg_temp.tid(3), 'ROLE_TITLE_SENTINEL_23', 'active', 'America/Toronto', pg_catalog.now() - interval '300 days', null, pg_temp.tid(9200)),
  (pg_temp.tid(25), pg_temp.tid(4), 'ROLE_TITLE_SENTINEL_25', 'active', 'America/Toronto', pg_catalog.now() - interval '300 days', null, pg_temp.tid(9200));
insert into app.talent_role_kinds (role_id, function_key, seniority_min, seniority_max) values
  (pg_temp.tid(11), 'sales', 'senior', 'lead'),
  (pg_temp.tid(12), 'sales', 'senior', 'senior'),
  (pg_temp.tid(13), 'sales', 'mid', 'senior'),
  (pg_temp.tid(14), 'sales', 'senior', 'senior'),
  (pg_temp.tid(15), 'engineering', 'senior', 'senior'),
  (pg_temp.tid(17), 'other', 'junior', 'executive'),
  (pg_temp.tid(18), 'sales', 'senior', 'senior'),
  (pg_temp.tid(21), 'sales', 'senior', 'lead'),
  (pg_temp.tid(22), 'sales', 'senior', 'senior'),
  (pg_temp.tid(23), 'sales', 'senior', 'senior'),
  (pg_temp.tid(25), 'sales', 'senior', 'senior');
insert into app.market_companies (id, exa_company_id, name, domain, crust_company_id, crust_match_confidence, entry_reason) values
  (pg_temp.tid(9001), 'exa-tp-a', 'Market Company A', 'client-a.example', '2002', 0.9, 'role_target');
insert into app.market_company_identifiers (market_company_id, kind, value, source) values
  (pg_temp.tid(9001), 'domain', 'client-a.example', 'market_row');

-- A person with a current profile snapshot and, unless told not to, built career facts with one current stint.
create function pg_temp.mkp(p_n integer, p_function text, p_min text, p_max text,
  p_opts jsonb default '{}'::pg_catalog.jsonb) returns void
language plpgsql as $function$
declare
  facts boolean := coalesce((p_opts ->> 'facts')::boolean, true);
  observed numeric := coalesce((p_opts ->> 'obs')::numeric, 10);
  market boolean := coalesce((p_opts ->> 'market')::boolean, false);
begin
  insert into app.people (id, full_name) values (pg_temp.tid(p_n), 'PERSON_NAME_SENTINEL_' || p_n::text);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, provider, full_name,
    profile_json, content_checksum, observed_at)
  values (pg_temp.tid(1000 + p_n), pg_temp.tid(p_n), 4, 'crust', 'PERSON_NAME_SENTINEL_' || p_n::text,
    pg_catalog.jsonb_build_object('schemaVersion', 4, 'fullName', 'PERSON_NAME_SENTINEL_' || p_n::text,
      'location', p_opts ->> 'loc'),
    'checksum-' || p_n::text, pg_catalog.transaction_timestamp() - observed * interval '1 day');
  update app.people set current_profile_snapshot_id = pg_temp.tid(1000 + p_n) where id = pg_temp.tid(p_n);
  if facts then
    insert into app.person_career_facts (person_id, profile_snapshot_id, provider, profile_schema_version,
      rule_version, figures_as_of, build_status, stint_count, employer_count, current_stint_ordinal)
    values (pg_temp.tid(p_n), pg_temp.tid(1000 + p_n), 'crust', 4, 1, '2026-11-01', 'built', 1, 1, 1);
    insert into app.person_employment_stints (id, person_id, ordinal, source, source_index, provider,
      provider_company_id, employer_name, employer_domain, market_company_id, link_status, link_kind,
      function_key, seniority_min, seniority_max, start_month, start_precision, end_month, end_precision,
      is_current, employer_span_ordinal, title_ordinal, span_is_current)
    values (pg_temp.tid(5000 + p_n), pg_temp.tid(p_n), 1, 'current', 0, 'crust',
      case when market then '2002' end, p_opts ->> 'ename', p_opts ->> 'domain',
      case when market then pg_temp.tid(9001) end,
      case when market then 'linked' else 'unlinked' end, case when market then 'crust_id' end,
      p_function, p_min, p_max, '2024-01-01', 'month', null, null, true, 1, 1, true);
  end if;
end
$function$;
-- A candidacy in a state.
create function pg_temp.cand(p_person integer, p_role integer, p_state text) returns void
language plpgsql as $function$
begin
  insert into app.candidacies (id, role_id, person_id, current_pipeline_state, current_state_event_id,
    surfaced_at, origin)
  values (pg_catalog.gen_random_uuid(), pg_temp.tid(p_role), pg_temp.tid(p_person),
    p_state::app.candidate_pipeline_state, pg_catalog.gen_random_uuid(),
    pg_catalog.transaction_timestamp() - interval '210 days', 'autonomous_sourcing');
end
$function$;
-- One current event of a person for a Role, p_days days ago. The source follows the stage; the client is the
-- Role's own; the stamp is the client's flag then, allowed unless told otherwise.
create function pg_temp.ev(p_role integer, p_person integer, p_days numeric, p_stage text, p_outcome text,
  p_opts jsonb default '{}'::pg_catalog.jsonb, p_key integer default null, p_superseded_by integer default null)
returns void language plpgsql as $function$
declare
  source text;
  list text := p_opts ->> 'list';
  codes text[] := coalesce(array(select pg_catalog.jsonb_array_elements_text(p_opts -> 'codes')),
    '{}'::pg_catalog.text[]);
  path text := coalesce(p_opts ->> 'path', 'autonomous_search');
  happened timestamptz := pg_catalog.transaction_timestamp() - p_days * interval '1 day';
begin
  source := case p_stage
    when 'cpl_reviewed' then 'autonomous_review_decision'
    when 'replied' then 'reply_label_event'
    when 'triage_closed' then 'triage_close_feedback'
    when 'client_decided' then 'submission_decision'
    else 'candidate_state_event' end;
  if p_stage = 'cpl_reviewed' then list := 'autonomous_review_quick_picks'; end if;
  insert into app.outcome_events (id, source_kind, source_id, projection_version, person_id, role_id,
    company_id, occurred_at, stage, outcome, reason_list, reason_codes, employer_status, found_path,
    found_autonomous_result_id, found_search_id, found_sourcing_run_result_id, found_sourcing_run_id,
    found_strategy_version_id, training_use, superseded_by_event_id, superseded_at)
  select coalesce(pg_temp.tid(p_key), pg_catalog.gen_random_uuid()), source,
    coalesce(pg_temp.tid(p_key), pg_catalog.gen_random_uuid()), 1, pg_temp.tid(p_person),
    pg_temp.tid(p_role), role_row.company_id, happened, p_stage, p_outcome, list, codes,
    'no_career_facts', path,
    case when path = 'autonomous_search' then pg_catalog.gen_random_uuid() end,
    case when path = 'autonomous_search' then pg_catalog.gen_random_uuid() end,
    case when path in ('chat_search', 'chat_import') then pg_catalog.gen_random_uuid() end,
    case when path in ('chat_search', 'chat_import') then pg_catalog.gen_random_uuid() end,
    case when path in ('chat_search', 'chat_import') then pg_catalog.gen_random_uuid() end,
    coalesce(p_opts ->> 'stamp', 'allowed'), pg_temp.tid(p_superseded_by),
    case when p_superseded_by is not null then happened end
  from app.roles as role_row where role_row.id = pg_temp.tid(p_role);
end
$function$;
-- The search of a person the client passed on: approved by the CPL, contacted, replied, sent, passed.
create function pg_temp.sil(p_person integer, p_role integer, p_ended numeric, p_stamp text default 'allowed',
  p_codes jsonb default null, p_path text default 'autonomous_search') returns void
language plpgsql as $function$
declare opts jsonb := pg_catalog.jsonb_build_object('stamp', p_stamp, 'path', p_path);
begin
  perform pg_temp.ev(p_role, p_person, 200, 'cpl_reviewed', 'approved', opts);
  perform pg_temp.ev(p_role, p_person, 190, 'contacted', 'published', opts);
  perform pg_temp.ev(p_role, p_person, 180, 'replied', 'interested', opts);
  perform pg_temp.ev(p_role, p_person, 150, 'submitted', 'submitted', opts);
  perform pg_temp.ev(p_role, p_person, p_ended, 'client_decided', 'passed',
    case when p_codes is null then opts
      else opts || pg_catalog.jsonb_build_object('list', 'slack_client_pass_reasons', 'codes', p_codes) end);
  perform pg_temp.cand(p_person, p_role, 'client_passed');
end
$function$;

-- Second in line, one way or another, for a client that opted in (Companies A and D), one with no policy (B)
-- and one that opted out (C). The number after the person is the days since the client passed.
select pg_temp.mkp(1, 'sales', 'senior', 'senior', '{"loc": "PERSON_LOCATION_SENTINEL, Germany"}');
select pg_temp.sil(1, 21, 61, 'allowed', '["too_senior", "brain:3f1e2d4c-0000-4000-8000-000000000001"]');
select pg_temp.mkp(2, 'sales', 'director', 'director');
select pg_temp.ev(21, 2, 200, 'cpl_reviewed', 'approved');
select pg_temp.ev(21, 2, 150, 'submitted', 'submitted');
select pg_temp.ev(21, 2, 140, 'client_decided', 'approved');
select pg_temp.ev(21, 2, 135, 'introduced', 'introduced');
select pg_temp.ev(21, 2, 130, 'interviewing', 'interviewing');
select pg_temp.ev(21, 2, 70, 'rejected_by_client', 'rejected_by_client');
select pg_temp.cand(2, 21, 'rejected_by_client');
select pg_temp.mkp(3, 'sales', 'mid', 'mid');
select pg_temp.ev(21, 3, 200, 'cpl_reviewed', 'approved');
select pg_temp.ev(21, 3, 150, 'submitted', 'submitted');
select pg_temp.ev(21, 3, 140, 'client_decided', 'approved');
select pg_temp.ev(21, 3, 130, 'interviewing', 'interviewing');
select pg_temp.ev(21, 3, 120, 'offer', 'offer');
select pg_temp.ev(21, 3, 63, 'offer_declined', 'offer_declined');
select pg_temp.cand(3, 21, 'offer_declined');
select pg_temp.mkp(4, 'engineering', 'senior', 'senior');
select pg_temp.ev(11, 4, 200, 'cpl_reviewed', 'approved');
select pg_temp.ev(11, 4, 190, 'contacted', 'published');
select pg_temp.cand(4, 11, 'published');
select pg_temp.mkp(5, 'sales', 'junior', 'junior');
select pg_temp.ev(21, 5, 200, 'cpl_reviewed', 'approved');
select pg_temp.ev(21, 5, 150, 'submitted', 'submitted');
select pg_temp.ev(21, 5, 140, 'client_decided', 'approved');
select pg_temp.ev(21, 5, 65, 'rejected_by_client', 'rejected_by_client');
select pg_temp.cand(5, 21, 'rejected_by_client');

-- Hired for the Role the others lost, and passed on at the opted-out client.
select pg_temp.mkp(6, 'sales', 'senior', 'senior');
select pg_temp.ev(21, 6, 200, 'cpl_reviewed', 'approved');
select pg_temp.ev(21, 6, 150, 'submitted', 'submitted');
select pg_temp.ev(21, 6, 130, 'interviewing', 'interviewing');
select pg_temp.ev(21, 6, 120, 'offer', 'offer');
select pg_temp.ev(21, 6, 30, 'hired', 'hired');
select pg_temp.cand(6, 21, 'hired');
select pg_temp.sil(6, 23, 66, 'denied');
select pg_temp.mkp(7, 'sales', 'senior', 'senior');
select pg_temp.sil(7, 22, 67, 'unknown');

-- Not now: replied not interested and closed for timing; closed for a timing and a pay reason; declined
select pg_temp.mkp(8, 'sales', 'senior', 'senior');
select pg_temp.ev(21, 8, 200, 'cpl_reviewed', 'approved');
select pg_temp.ev(21, 8, 190, 'contacted', 'in_sequence');
select pg_temp.ev(21, 8, 55, 'replied', 'not_interested');
select pg_temp.ev(21, 8, 50, 'triage_closed', 'not_interested', '{"list": "triage_not_interested_chips", "codes": ["bad_timing"]}');
select pg_temp.cand(8, 21, 'replied');
select pg_temp.sil(8, 22, 68, 'unknown');
select pg_temp.mkp(9, 'sales', 'senior', 'senior');
select pg_temp.ev(21, 9, 200, 'cpl_reviewed', 'approved');
select pg_temp.ev(21, 9, 190, 'contacted', 'in_sequence');
select pg_temp.ev(21, 9, 100, 'replied', 'not_interested');
select pg_temp.ev(21, 9, 90, 'triage_closed', 'not_interested', '{"list": "triage_not_interested_chips", "codes": ["bad_timing", "comp_too_low"]}');
select pg_temp.cand(9, 21, 'replied');
select pg_temp.mkp(10, 'sales', 'senior', 'senior');
select pg_temp.ev(21, 10, 200, 'cpl_reviewed', 'approved');
select pg_temp.ev(21, 10, 190, 'contacted', 'in_sequence');
select pg_temp.ev(21, 10, 100, 'replied', 'interested');
select pg_temp.ev(21, 10, 90, 'triage_closed', 'declined', '{"list": "triage_decline_chips", "codes": ["too_senior"]}');
select pg_temp.cand(10, 21, 'replied');

-- Never: not found by a search, found by an import, rejected by the CPL, approved and then rejected
select pg_temp.mkp(11, 'sales', 'senior', 'senior');
select pg_temp.sil(11, 21, 71, 'allowed', null, 'chat_import');
select pg_temp.mkp(12, 'sales', 'senior', 'senior');
select pg_temp.sil(12, 21, 72, 'allowed', null, 'unknown');
select pg_temp.mkp(13, 'sales', 'senior', 'senior');
select pg_temp.ev(21, 13, 200, 'cpl_reviewed', 'rejected');
select pg_temp.cand(13, 21, 'cpl_rejected');
select pg_temp.mkp(14, 'sales', 'senior', 'senior');
select pg_temp.ev(21, 14, 3, 'cpl_reviewed', 'rejected', '{}', 9014);
select pg_temp.ev(21, 14, 4, 'cpl_reviewed', 'approved', '{}', null, 9014);
select pg_temp.cand(14, 21, 'cpl_rejected');

-- People the pool keeps open, with what each match rule needs
select pg_temp.mkp(15, 'sales', 'senior', 'senior');
select pg_temp.sil(15, 21, 75);
select pg_temp.mkp(16, 'sales', 'senior', 'senior');
select pg_temp.sil(16, 21, 76);
update app.people set merged_into_person_id = pg_temp.tid(2) where id = pg_temp.tid(16);
select pg_temp.mkp(17, 'sales', 'senior', 'senior');
select pg_temp.sil(17, 21, 77);
update app.person_profile_snapshots set profile_json = '{"redacted": true}'::pg_catalog.jsonb,
  profile_redacted_at = pg_catalog.transaction_timestamp() where id = pg_temp.tid(1017);
select pg_temp.mkp(18, 'sales', 'senior', 'senior', '{"obs": 800}');
select pg_temp.sil(18, 21, 78);
select pg_temp.mkp(19, 'sales', 'senior', 'senior');
select pg_temp.sil(19, 21, 79);
select pg_temp.mkp(20, 'sales', 'senior', 'senior');
select pg_temp.ev(21, 20, 200, 'cpl_reviewed', 'approved');
select pg_temp.cand(20, 21, 'client_passed');
select pg_temp.mkp(21, 'sales', 'senior', 'senior');
select pg_temp.sil(21, 22, 81, 'unknown');
select pg_temp.mkp(22, 'sales', 'senior', 'senior');
select pg_temp.sil(22, 23, 82, 'denied');
select pg_temp.mkp(23, 'sales', 'senior', 'senior');
select pg_temp.sil(23, 25, 83, 'allowed');
select pg_temp.mkp(24, 'sales', 'senior', 'senior');
select pg_temp.sil(24, 21, 84);
select pg_temp.mkp(25, 'sales', 'senior', 'senior');
select pg_temp.sil(25, 21, 85);
select pg_temp.ev(14, 25, 40, 'contacted', 'in_sequence');
select pg_temp.mkp(26, 'sales', 'senior', 'senior');
select pg_temp.sil(26, 21, 86);
select pg_temp.ev(14, 26, 100, 'contacted', 'in_sequence');
select pg_temp.mkp(27, 'sales', 'senior', 'senior');
select pg_temp.sil(27, 21, 87);
select pg_temp.cand(27, 12, 'cpl_approved');
select pg_temp.mkp(28, 'sales', 'senior', 'senior');
select pg_temp.sil(28, 21, 88);
insert into app.autonomous_sourcing_results (id, role_id, person_id, first_cycle_id, search_id, target_company_id) values
  (pg_temp.tid(8028), pg_temp.tid(13), pg_temp.tid(28), pg_temp.tid(9500), pg_temp.tid(9501), pg_temp.tid(9502));
select pg_temp.mkp(29, 'sales', 'senior', 'senior', '{"domain": "client-a.example"}');
select pg_temp.sil(29, 21, 89);
select pg_temp.mkp(30, 'sales', 'senior', 'senior', '{"ename": "Client Name Sentinel A"}');
select pg_temp.sil(30, 21, 90);
select pg_temp.mkp(31, 'sales', 'senior', 'senior', '{"market": true}');
select pg_temp.sil(31, 21, 91);
select pg_temp.mkp(32, 'sales', 'senior', 'senior');
select pg_temp.sil(32, 21, 92);
insert into app.person_profile_refreshes (id, person_id, requested_for, role_id, idempotency_key, correlation_id,
  status, outcome, reservation_id, dispatched_at, dispatched_on, checked_at, cost_micro_usd, cost_reported)
select pg_temp.tid(8032), pg_temp.tid(32), 'pool_match', pg_temp.tid(12), 'pool-match:tp-32', pg_catalog.gen_random_uuid(),
  'completed', 'not_found', pg_catalog.gen_random_uuid(), moment.at, pg_catalog.date(pg_catalog.timezone('UTC', moment.at)),
  moment.at, 0, false
from (select pg_catalog.transaction_timestamp() - interval '1 day' as at) as moment;
select pg_temp.mkp(33, 'sales', 'senior', 'senior', '{"obs": 130}');
select pg_temp.sil(33, 21, 93);
select pg_temp.mkp(34, 'sales', 'senior', 'senior');
select pg_temp.sil(34, 21, 94);
insert into app.person_profile_refreshes (id, person_id, requested_for, role_id, idempotency_key, correlation_id, status) values
  (pg_temp.tid(8034), pg_temp.tid(34), 'pool_match', pg_temp.tid(12), 'pool-match:tp-34', pg_catalog.gen_random_uuid(), 'pending');
select pg_temp.mkp(35, 'sales', 'senior', 'senior');
select pg_temp.sil(35, 21, 95);
insert into app.person_profile_snapshots (id, person_id, profile_schema_version, provider, full_name, profile_json,
  content_checksum, observed_at) values
  (pg_temp.tid(2035), pg_temp.tid(35), 4, 'crust', 'PERSON_NAME_SENTINEL_35',
   '{"schemaVersion": 4, "location": null}'::pg_catalog.jsonb, 'checksum-35-newer', pg_catalog.transaction_timestamp() - interval '5 days');
update app.people set current_profile_snapshot_id = pg_temp.tid(2035) where id = pg_temp.tid(35);

-- Passed on by two clients: the Role's own client comes first for each
select pg_temp.mkp(36, 'sales', 'senior', 'senior');
select pg_temp.sil(36, 21, 96);
select pg_temp.ev(22, 36, 200, 'cpl_reviewed', 'approved', '{"stamp": "unknown"}');
select pg_temp.ev(22, 36, 150, 'submitted', 'submitted', '{"stamp": "unknown"}');
select pg_temp.ev(22, 36, 140, 'client_decided', 'approved', '{"stamp": "unknown"}');
select pg_temp.ev(22, 36, 130, 'interviewing', 'interviewing', '{"stamp": "unknown"}');
select pg_temp.ev(22, 36, 90, 'rejected_by_client', 'rejected_by_client', '{"stamp": "unknown"}');
select pg_temp.cand(36, 22, 'rejected_by_client');

-- Suppressed at one client, at another, and by a complaint found through a contact identifier
select pg_temp.mkp(39, 'sales', 'senior', 'senior');
select pg_temp.sil(39, 21, 99);
select pg_temp.mkp(40, 'sales', 'senior', 'senior');
select pg_temp.sil(40, 21, 100);
insert into app.company_suppressions (id, company_id, person_id, reason, source_type, is_active, created_by_actor_kind,
  created_by_member_id) values
  (pg_temp.tid(3001), pg_temp.tid(2), pg_temp.tid(24), 'client_dnc', 'cpl_manual', true, 'member', pg_temp.tid(9200)),
  (pg_temp.tid(3002), pg_temp.tid(1), pg_temp.tid(39), 'client_dnc', 'cpl_manual', true, 'member', pg_temp.tid(9200)),
  (pg_temp.tid(3003), pg_temp.tid(3), null, 'complaint', 'cpl_manual', true, 'member', pg_temp.tid(9200));
insert into app.company_suppression_identifiers (suppression_id, company_id, kind, raw_value, normalized_value) values
  (pg_temp.tid(3003), pg_temp.tid(3), 'linkedin_url', 'https://www.linkedin.com/in/tp-forty-sentinel',
   'linkedin.com/in/tp-forty-sentinel');
insert into app.person_identifiers (person_id, kind, raw_value, normalized_value, is_primary, first_seen_at, last_seen_at) values
  (pg_temp.tid(40), 'linkedin_url', 'https://www.linkedin.com/in/tp-forty-sentinel', 'linkedin.com/in/tp-forty-sentinel',
   true, pg_catalog.now(), pg_catalog.now());

-- Engineers, one of whom has a profile only a filtered result holds and one only a hidden result
select pg_temp.mkp(41, 'engineering', 'senior', 'senior');
select pg_temp.sil(41, 21, 101);
select pg_temp.mkp(42, 'engineering', 'senior', 'senior');
select pg_temp.sil(42, 21, 102);

reset role;
set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- The table checks, each refused with the constraint that holds it
-- ---------------------------------------------------------------------------

-- A valid entry for a person and Role that have none, with the keys of the columns given replaced.
create function pg_temp.entry_with(p_overrides jsonb) returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format(
    $q$insert into app.talent_pool_entries select * from pg_catalog.jsonb_populate_record(null::app.talent_pool_entries, %L::pg_catalog.jsonb)$q$,
    ((select pg_catalog.jsonb_build_object('id', pg_temp.tid(9900), 'person_id', pg_temp.tid(9),
        'origin_role_id', pg_temp.tid(21), 'origin_company_id', pg_temp.tid(1),
        'origin_candidacy_id', (select candidacy_row.id from app.candidacies as candidacy_row
          where candidacy_row.person_id = pg_temp.tid(9) and candidacy_row.role_id = pg_temp.tid(21)),
        'rule_version', 1, 'kind', 'second_in_line', 'furthest_stage', 'cpl_approved',
        'ended_by', 'client_passed', 'ended_at', '2026-01-01T00:00:00Z', 'ended_reason_list', null,
        'ended_reason_codes', '[]'::pg_catalog.jsonb, 'origin_role_filled', false,
        'origin_training_use', 'allowed', 'status', 'open', 'entered_at', '2026-01-01T00:00:00Z',
        'updated_at', '2026-01-01T00:00:00Z')) || p_overrides)::text))
$function$;
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.entry_with(attempt.overrides::pg_catalog.jsonb),
    ',' order by attempt.label)
  from (values
    ('a_valid', '{}'),
    ('b_rule_version', '{"rule_version": 2}'),
    ('c_kind', '{"kind": "bogus"}'),
    ('d_stage', '{"furthest_stage": "bogus"}'),
    ('e_ended_by', '{"ended_by": "bogus"}'),
    ('f_kind_not_now_without_reply', '{"kind": "not_now", "revisit_after": "2026-06-01"}'),
    ('g_reason_list', '{"ended_reason_list": "bogus"}'),
    ('h_code_is_text', '{"ended_reason_list": "slack_client_pass_reasons", "ended_reason_codes": ["bad code!"]}'),
    ('i_codes_without_list', '{"ended_reason_codes": ["too_senior"]}'),
    ('j_list_for_another_ending', '{"ended_by": "role_closed", "ended_reason_list": "slack_client_pass_reasons"}'),
    ('k_not_now_without_chips', '{"kind": "not_now", "ended_by": "not_now_reply", "revisit_after": "2026-06-01"}'),
    ('l_training_use', '{"origin_training_use": "maybe"}'),
    ('m_origin_partial', '{"origin_function_key": "sales"}'),
    ('n_origin_reversed', '{"origin_function_key": "sales", "origin_seniority_min": "lead", "origin_seniority_max": "senior"}'),
    ('o_origin_valid', '{"origin_function_key": "sales", "origin_seniority_min": "senior", "origin_seniority_max": "lead"}'),
    ('p_last_job_partial', '{"last_job_function_key": "sales"}'),
    ('q_last_job_unknown_pair', '{"last_job_function_key": "sales", "last_job_seniority_min": "unknown", "last_job_seniority_max": "senior", "last_job_facts_snapshot_id": "00000000-0000-4000-8000-000003761009"}'),
    ('r_last_job_valid', '{"last_job_function_key": "sales", "last_job_seniority_min": "unknown", "last_job_seniority_max": "unknown", "last_job_facts_snapshot_id": "00000000-0000-4000-8000-000003761009"}'),
    ('s_revisit_for_second_in_line', '{"revisit_after": "2026-06-01"}'),
    ('t_status', '{"status": "weird"}'),
    ('u_closed_without_reason', '{"status": "closed"}'),
    ('v_open_with_reason', '{"closed_reason": "hired", "closed_at": "2026-01-01T00:00:00Z"}'),
    ('w_closed_unknown_reason', '{"status": "closed", "closed_reason": "bogus", "closed_at": "2026-01-01T00:00:00Z"}'),
    ('x_closed_valid', '{"status": "closed", "closed_reason": "complaint", "closed_at": "2026-01-01T00:00:00Z"}'),
    ('y_no_end_time', '{"ended_at": null}'),
    ('za_person', '{"person_id": "00000000-0000-4000-8000-000003769999"}'),
    ('zb_role', '{"origin_role_id": "00000000-0000-4000-8000-000003769999"}'),
    ('zc_company', '{"origin_company_id": "00000000-0000-4000-8000-000003769999"}'),
    ('zd_candidacy', '{"origin_candidacy_id": "00000000-0000-4000-8000-000003769999"}'))
    as attempt (label, overrides)),
  'a_valid=ok,b_rule_version=talent_pool_entries_rule_version_check,c_kind=talent_pool_entries_kind_check,'
  || 'd_stage=talent_pool_entries_stage_check,e_ended_by=talent_pool_entries_ended_by_check,'
  || 'f_kind_not_now_without_reply=talent_pool_entries_kind_ended_by_check,'
  || 'g_reason_list=talent_pool_entries_reason_list_check,h_code_is_text=talent_pool_entries_reason_codes_check,'
  || 'i_codes_without_list=talent_pool_entries_reason_codes_check,'
  || 'j_list_for_another_ending=talent_pool_entries_reason_source_check,'
  || 'k_not_now_without_chips=talent_pool_entries_reason_source_check,l_training_use=talent_pool_entries_training_use_check,'
  || 'm_origin_partial=talent_pool_entries_origin_kind_check,n_origin_reversed=talent_pool_entries_origin_kind_check,'
  || 'o_origin_valid=ok,p_last_job_partial=talent_pool_entries_last_job_check,'
  || 'q_last_job_unknown_pair=talent_pool_entries_last_job_check,r_last_job_valid=ok,'
  || 's_revisit_for_second_in_line=talent_pool_entries_revisit_check,t_status=talent_pool_entries_status_check,'
  || 'u_closed_without_reason=talent_pool_entries_closed_check,v_open_with_reason=talent_pool_entries_closed_check,'
  || 'w_closed_unknown_reason=talent_pool_entries_closed_check,x_closed_valid=ok,y_no_end_time=23502,'
  || 'za_person=ok,zb_role=ok,zc_company=ok,zd_candidacy=ok',
  'every check refuses what it should, the valid shapes pass, and an id whose row is gone is stored because no key holds it');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.talent_pool_entries select * from pg_catalog.jsonb_populate_record(
    null::app.talent_pool_entries, %L::pg_catalog.jsonb) union all select * from pg_catalog.jsonb_populate_record(
    null::app.talent_pool_entries, %L::pg_catalog.jsonb)$q$,
  pg_catalog.jsonb_build_object('id', pg_temp.tid(9901), 'person_id', pg_temp.tid(9), 'origin_role_id', pg_temp.tid(21),
    'origin_company_id', pg_temp.tid(1), 'origin_candidacy_id', (select candidacy_row.id from app.candidacies as candidacy_row
      where candidacy_row.person_id = pg_temp.tid(9) and candidacy_row.role_id = pg_temp.tid(21)),
    'rule_version', 1, 'kind', 'second_in_line', 'furthest_stage', 'cpl_approved', 'ended_by', 'client_passed',
    'ended_at', '2026-01-01T00:00:00Z', 'ended_reason_codes', '[]'::pg_catalog.jsonb, 'origin_role_filled', false,
    'origin_training_use', 'allowed', 'status', 'open', 'entered_at', '2026-01-01T00:00:00Z',
    'updated_at', '2026-01-01T00:00:00Z'),
  pg_catalog.jsonb_build_object('id', pg_temp.tid(9902), 'person_id', pg_temp.tid(9), 'origin_role_id', pg_temp.tid(21),
    'origin_company_id', pg_temp.tid(1), 'origin_candidacy_id', (select candidacy_row.id from app.candidacies as candidacy_row
      where candidacy_row.person_id = pg_temp.tid(9) and candidacy_row.role_id = pg_temp.tid(21)),
    'rule_version', 1, 'kind', 'second_in_line', 'furthest_stage', 'cpl_approved', 'ended_by', 'client_passed',
    'ended_at', '2026-01-01T00:00:00Z', 'ended_reason_codes', '[]'::pg_catalog.jsonb, 'origin_role_filled', false,
    'origin_training_use', 'allowed', 'status', 'open', 'entered_at', '2026-01-01T00:00:00Z',
    'updated_at', '2026-01-01T00:00:00Z'))),
  'talent_pool_entries_person_role_key', 'a person has one entry for an origin Role');

-- ---------------------------------------------------------------------------
-- The first pass: who enters and who never does
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.talent_pool_entries), 0, 'the pool starts empty');
select is(pg_temp.w('select outcome from private.refresh_talent_pool_entries(0)'),
  '{"outcome":"invalid_request"}'::pg_catalog.jsonb, 'a page of no people is refused');
select is(pg_temp.w('select outcome from private.refresh_talent_pool_entries(1001)'),
  '{"outcome":"invalid_request"}'::pg_catalog.jsonb, 'a page above a thousand is refused');
select is(pg_temp.w('select outcome from private.refresh_talent_pool_entries(null)'),
  '{"outcome":"invalid_request"}'::pg_catalog.jsonb, 'and a page of no size');
select is(pg_temp.q('select (state_row.after_person_id is null and state_row.pass_started_at is null
    and state_row.passes_completed = 0)::text from app.talent_pool_refresh_state as state_row'), 'true',
  'a refused call leaves the state where it was');
select is(pg_temp.w('select * from private.refresh_talent_pool_entries(1000)'),
  '{"outcome":"refreshed","read_count":40,"opened_count":30,"updated_count":0,"closed_count":5,"unchanged_count":0,"awaiting_record_count":1,"page_full":false,"pass_complete":true}'::pg_catalog.jsonb,
  'one pass reads the forty people who have a CPL review or a triage close, opens thirty entries, writes five closed and skips one unit whose ending the record has not projected');
select is(pg_temp.q('select (state_row.after_person_id is null and state_row.pass_started_at is not null
    and state_row.last_pass_completed_at is not null and state_row.passes_completed = 1)::text
  from app.talent_pool_refresh_state as state_row'), 'true',
  'the pass completed, so the cursor is back at the start and one pass is counted');
select is(pg_temp.es(1, 21),
  'second_in_line:sent_to_client:client_passed:slack_client_pass_reasons:too_senior|brain:3f1e2d4c-0000-4000-8000-000000000001:true:allowed:open:-',
  'a client pass keeps how far the person got, the list and the codes it came with, and that another person was hired');
select is(pg_temp.es(2, 21), 'second_in_line:interviewed:rejected_by_client:-::true:allowed:open:-',
  'rejected by the client after interviewing: interviewed, no reasons');
select is(pg_temp.es(3, 21), 'second_in_line:reached_offer:offer_declined:-::true:allowed:open:-',
  'an offer the person declined: reached the offer');
select is(pg_temp.es(4, 11), 'second_in_line:cpl_approved:role_closed:-::false:allowed:open:-',
  'a Role archived while the person was in play, and nobody was hired for it');
select is(pg_temp.es(5, 21), 'second_in_line:client_approved:rejected_by_client:-::true:allowed:open:-',
  'approved by the client and then rejected: client approved');
select is(pg_temp.es(8, 21),
  'not_now:cpl_approved:not_now_reply:triage_not_interested_chips:bad_timing:true:allowed:open:-',
  'a not-interested reply with a timing chip is a not-now entry that keeps the chip');
select is((select entry_row.revisit_after from app.talent_pool_entries as entry_row
    where entry_row.person_id = pg_temp.tid(8) and entry_row.origin_role_id = pg_temp.tid(21)),
  pg_temp.q($q$select private.talent_pool_revisit_after(((pg_catalog.transaction_timestamp() - interval '50 days') at time zone 'UTC')::date, 6)::text$q$)::date,
  'its revisit date is the reply''s UTC date and six months');
select is((select pg_catalog.count(*)::integer from app.talent_pool_entries as entry_row
    where entry_row.kind = 'second_in_line' and entry_row.revisit_after is not null), 0,
  'only a not-now entry has a revisit date');
select is(pg_temp.es(9, 21), null::text, 'a timing chip with a pay chip is no entry');
select is(pg_temp.es(10, 21), null::text, 'a decline is no entry');
select is(pg_temp.es(11, 21), null::text, 'a person found by an import is no entry');
select is(pg_temp.es(12, 21), null::text, 'a person whose way of being found is unknown is no entry');
select is(pg_temp.es(13, 21), null::text, 'a person the CPL rejected for the Role is no entry');
select is(pg_temp.es(14, 21), null::text, 'a person the CPL approved and then rejected is no entry: the approval is superseded');
select is(pg_temp.es(6, 21), null::text, 'the person who was hired has no entry for the Role they were hired for');
select is(pg_temp.es(6, 23), 'second_in_line:sent_to_client:client_passed:-::false:denied:closed:hired',
  'and their entry for another Role is written closed, because they were hired');
select is(pg_temp.es(16, 21), 'second_in_line:sent_to_client:client_passed:-::true:allowed:closed:merged',
  'a merged person is written closed');
select is(pg_temp.es(17, 21), 'second_in_line:sent_to_client:client_passed:-::true:allowed:closed:no_usable_profile',
  'a person whose current profile was redacted is written closed');
select is(pg_temp.es(18, 21), 'second_in_line:sent_to_client:client_passed:-::true:allowed:closed:no_usable_profile',
  'and one whose profile is older than 730 days');
select is(pg_temp.es(40, 21), 'second_in_line:sent_to_client:client_passed:-::true:allowed:closed:complaint',
  'a person with an active complaint at any client, found through a contact identifier, is written closed');
select is(pg_temp.es(20, 21), null::text, 'a client pass the outcome record has not projected yet is skipped');
select is(pg_temp.es(21, 22), 'second_in_line:sent_to_client:client_passed:-::false:unknown:open:-',
  'a client with no policy yields an entry stamped unknown');
select is(pg_temp.es(22, 23), 'second_in_line:sent_to_client:client_passed:-::false:denied:open:-',
  'a client that opted out yields an entry stamped denied');
select is(pg_temp.es(36, 22), 'second_in_line:interviewed:rejected_by_client:-::false:unknown:open:-',
  'one person can have an entry for each Role they were passed over for');
select is((select pg_catalog.count(*)::integer from app.talent_pool_entries as entry_row
  where entry_row.person_id = pg_temp.tid(36)), 2, 'and has two');
select is((select entry_row.ended_at = pg_catalog.transaction_timestamp() - interval '61 days'
    and entry_row.last_job_function_key = 'sales' and entry_row.last_job_seniority_min = 'senior'
    and entry_row.last_job_seniority_max = 'senior' and entry_row.last_job_facts_snapshot_id = pg_temp.tid(1001)
    and entry_row.origin_function_key = 'sales' and entry_row.origin_seniority_min = 'senior'
    and entry_row.origin_seniority_max = 'lead' and entry_row.origin_company_id = pg_temp.tid(1)
  from app.talent_pool_entries as entry_row
  where entry_row.person_id = pg_temp.tid(1) and entry_row.origin_role_id = pg_temp.tid(21)), true,
  'an entry keeps when it ended, the person''s last job and the snapshot of its facts, and the origin Role''s kind');
select is((select entry_row.ended_at = (select role_row.archived_at from app.roles as role_row where role_row.id = pg_temp.tid(11))
  from app.talent_pool_entries as entry_row
  where entry_row.person_id = pg_temp.tid(4) and entry_row.origin_role_id = pg_temp.tid(11)), true,
  'a Role closed ends the entry when the Role was archived');
select is((select pg_catalog.count(*)::integer from app.talent_pool_entries as entry_row
  where entry_row.status = 'open'), 30, 'thirty entries are open');
select is((select pg_catalog.count(*)::integer from app.talent_pool_entries as entry_row
  where entry_row.status = 'closed'), 5, 'and five are closed');
select is((select pg_catalog.string_agg(distinct entry_row.closed_reason, ',')
  from app.talent_pool_entries as entry_row where entry_row.status = 'closed'),
  'complaint,hired,merged,no_usable_profile', 'with the reasons the people were barred or unusable');

-- A second pass over unchanged data writes nothing
create temporary table tp_signature (label text primary key, value text not null) on commit drop;
insert into tp_signature (label, value) select 'first', pg_temp.signature();
insert into tp_signature (label, value)
select 'rows_first', pg_catalog.md5(pg_catalog.string_agg(entry_row::text, '|' order by entry_row.id))
from app.talent_pool_entries as entry_row;
select is(pg_temp.run_pass(1000),
  '{"pages":1,"read":40,"opened":0,"updated":0,"closed":0,"unchanged":35,"awaiting":1}'::pg_catalog.jsonb,
  'a second pass changes no entry: thirty-five are unchanged');
select is((select pg_catalog.md5(pg_catalog.string_agg(entry_row::text, '|' order by entry_row.id))
  from app.talent_pool_entries as entry_row), (select value from tp_signature where label = 'rows_first'),
  'not one column of any row moved, the times included');
select is(pg_temp.q('select state_row.passes_completed::text from app.talent_pool_refresh_state as state_row'), '2',
  'and the passes completed are two');

-- A pass split across pages, resumed from the stored cursor, gives the same entries
select pg_temp.x('delete from app.talent_pool_entries');
select is(pg_temp.w('select * from private.refresh_talent_pool_entries(5)'),
  '{"outcome":"refreshed","read_count":5,"opened_count":5,"updated_count":0,"closed_count":0,"unchanged_count":0,"awaiting_record_count":0,"page_full":true,"pass_complete":false}'::pg_catalog.jsonb,
  'a page of five people opens their five entries and leaves the pass open');
select is(pg_temp.q('select (state_row.after_person_id = ' || pg_catalog.quote_literal(pg_temp.tid(5)::text)
    || '::uuid and state_row.passes_completed = 2)::text from app.talent_pool_refresh_state as state_row'), 'true',
  'the cursor is at the fifth person and no pass is counted yet');
select is(pg_temp.run_pass(2),
  '{"pages":18,"read":35,"opened":25,"updated":0,"closed":5,"unchanged":0,"awaiting":1}'::pg_catalog.jsonb,
  'the rest of the pass, two people at a time, completes it');
select is(pg_temp.signature(), (select value from tp_signature where label = 'first'),
  'the entries are the same ones the single pass wrote');
select is(pg_temp.q('select (state_row.after_person_id is null and state_row.passes_completed = 3)::text
  from app.talent_pool_refresh_state as state_row'), 'true', 'the cursor reset and the third pass is counted');

-- ---------------------------------------------------------------------------
-- Matches for a Role
-- ---------------------------------------------------------------------------

create temporary table tp_answers (label text primary key, answer jsonb not null) on commit drop;
insert into tp_answers (label, answer) values
  ('ra2', pg_temp.matches(12, 200)),
  ('rb1', pg_temp.matches(13, 200)),
  ('ra3', pg_temp.matches(15, 200)),
  ('ra2_three', pg_temp.matches(12, 3));
grant select on tp_answers to public;

-- the Role must be ready
select is(pg_temp.matches(99, 10), '{"outcome":"role_not_found","matches_json":null}'::pg_catalog.jsonb,
  'a Role that does not exist is not found');
select is(pg_temp.matches(16, 10), '{"outcome":"role_not_ready","matches_json":null}'::pg_catalog.jsonb,
  'a Role with no recorded kind is not ready');
select is(pg_temp.matches(17, 10), '{"outcome":"role_not_ready","matches_json":null}'::pg_catalog.jsonb,
  'and so is one whose kind is other');
select is(pg_temp.matches(18, 10), '{"outcome":"role_not_ready","matches_json":null}'::pg_catalog.jsonb,
  'and an archived Role');
select is(pg_temp.w('select outcome, matches_json from private.load_role_pool_matches(null, 10)'),
  '{"outcome":"invalid_request","matches_json":null}'::pg_catalog.jsonb, 'no Role is refused');
select is(pg_temp.matches(12, 0), '{"outcome":"invalid_request","matches_json":null}'::pg_catalog.jsonb,
  'a limit of none is refused');
select is(pg_temp.matches(12, 201), '{"outcome":"invalid_request","matches_json":null}'::pg_catalog.jsonb,
  'and a limit above two hundred');

-- the Role's own client (A, a senior sales Role): function, seniority within one level, and every exclusion
select is((select answer ->> 'outcome' from tp_answers where label = 'ra2'), 'loaded', 'the Role of client A is loaded');
select is((select pg_temp.ids(answer) from tp_answers where label = 'ra2'), '3,1,15,19,24,26,28,33,34,35,36',
  'eleven people: the offer first, then the latest ends; no engineer, no director, no junior');
select is((select (answer -> 'matches_json') - 'matches' - 'excluded' from tp_answers where label = 'ra2'),
  pg_catalog.jsonb_build_object('roleId', pg_temp.tid(12), 'policyVersion', 1, 'recentContactDays', 90,
    'staleAfterDays', 120, 'candidateCount', 19, 'truncatedCount', 0,
    'roleKind', '{"functionKey": "sales", "seniorityMin": "senior", "seniorityMax": "senior"}'::pg_catalog.jsonb),
  'the answer names the Role, the policy it was read under, how many people were candidates and that none lay beyond the scan ceiling');
select is((select answer -> 'matches_json' -> 'excluded' from tp_answers where label = 'ra2'),
  '{"suppressed": 1, "alreadyInRole": 1, "worksAtClient": 3, "recentlyContacted": 1, "beforeRevisit": 1, "notFound": 1}'::pg_catalog.jsonb,
  'each person left out is counted once, under the first rule that holds');
select is((select pg_catalog.jsonb_array_length(answer -> 'matches_json' -> 'matches')
    = (select pg_catalog.count(distinct match_row ->> 'personId')
      from pg_catalog.jsonb_array_elements(answer -> 'matches_json' -> 'matches') as match_row)
  from tp_answers where label = 'ra2'), true, 'there is one match for each person');
select is((select pg_temp.ids(answer) || ' of ' || (answer -> 'matches_json' ->> 'candidateCount') || ' and '
    || (answer -> 'matches_json' -> 'excluded' ->> 'suppressed')
  from tp_answers where label = 'ra2_three'), '3,1,15 of 19 and 1',
  'a limit cuts the matches and not the counts');
select is((select pg_catalog.string_agg(match_row ->> 'freshness', ',' order by match_row ->> 'personId')
  from tp_answers, pg_catalog.jsonb_array_elements(answer -> 'matches_json' -> 'matches') as match_row
  where label = 'ra2' and match_row ->> 'personId' in (pg_temp.tid(1)::text, pg_temp.tid(33)::text,
    pg_temp.tid(34)::text, pg_temp.tid(35)::text)),
  'fresh,stale,refresh_pending,refresh_pending',
  'a profile checked recently is fresh, one 130 days old is stale, and a pending refresh or facts built from an older snapshot make it refresh_pending');
select is((select pg_temp.m(answer, 1) - 'entryId' - 'profileFreshAt' - 'endedOn' from tp_answers where label = 'ra2'),
  pg_catalog.jsonb_build_object('personId', pg_temp.tid(1), 'kind', 'second_in_line', 'furthestStage', 'sent_to_client',
    'endedBy', 'client_passed', 'endedReasonList', 'slack_client_pass_reasons',
    'endedReasonCodes', '["too_senior", "role_brain_item"]'::pg_catalog.jsonb, 'originRoleFilled', true,
    'ownClient', true, 'originRoleId', pg_temp.tid(21),
    'originKind', '{"functionKey": "sales", "seniorityMin": "senior", "seniorityMax": "lead"}'::pg_catalog.jsonb,
    'lastJob', '{"functionKey": "sales", "seniorityMin": "senior", "seniorityMax": "senior"}'::pg_catalog.jsonb,
    'freshness', 'fresh', 'locationText', 'PERSON_LOCATION_SENTINEL, Germany'),
  'a match for the client''s own earlier Role carries that Role''s id, the reasons with a Brain item grouped, the last job and the location text');
select is((select (select pg_catalog.count(*)::integer from pg_catalog.jsonb_object_keys(pg_temp.m(answer, 1)))
    || ':' || (select pg_catalog.count(*)::integer from pg_catalog.jsonb_object_keys(answer -> 'matches_json'))
  from tp_answers where label = 'ra2'), '16:9', 'a match has sixteen keys and the answer nine, and no key is a name or a client');
select is((select pg_temp.m(answer, 1) ->> 'endedOn' from tp_answers where label = 'ra2'),
  pg_catalog.to_char((pg_catalog.transaction_timestamp() - interval '61 days') at time zone 'UTC', 'YYYY-MM'),
  'the end is a year and a month');
select is((select pg_temp.m(answer, 36) ->> 'originRoleId' from tp_answers where label = 'ra2'), pg_temp.tid(21)::text,
  'a person passed over by two clients is matched through the Role''s own client''s entry for client A');

-- suppression: a person suppressed at client B is hidden from B's Role and still offered for A's
select is((select pg_temp.m(answer, 24) is not null from tp_answers where label = 'ra2'), true,
  'a person suppressed at client B is offered for client A''s Role');
select is((select pg_temp.m(answer, 24) is null from tp_answers where label = 'rb1'), true,
  'and hidden from client B''s Role');
select is((select pg_temp.m(answer, 39) is null from tp_answers where label = 'ra2'), true,
  'a person suppressed at client A is hidden from client A''s Role');
select is((select pg_temp.m(answer, 39) is not null from tp_answers where label = 'rb1'), true,
  'and offered for client B''s');

-- a Role of another client (B, a mid to senior sales Role)
select is((select pg_temp.ids(answer) from tp_answers where label = 'rb1'), '3,36,5,1,7,15,19,21,26,27,29,30,31,33,34,35,39',
  'seventeen people for client B: the offer, then the furthest stage, then the latest end; a junior fits a mid band, a director does not');
select is((select answer -> 'matches_json' ->> 'candidateCount' from tp_answers where label = 'rb1'), '22',
  'twenty-two people were candidates');
select is((select answer -> 'matches_json' -> 'excluded' from tp_answers where label = 'rb1'),
  '{"suppressed": 1, "alreadyInRole": 1, "worksAtClient": 0, "recentlyContacted": 1, "beforeRevisit": 1, "notFound": 1}'::pg_catalog.jsonb,
  'five were left out for client B: one suppressed there, one found already, one contacted, one before the revisit date, one not found');
select is((select pg_temp.m(answer, 1) - 'entryId' - 'profileFreshAt' - 'endedOn' from tp_answers where label = 'rb1'),
  pg_catalog.jsonb_build_object('personId', pg_temp.tid(1), 'kind', 'second_in_line', 'furthestStage', 'sent_to_client',
    'endedBy', 'client_passed', 'endedReasonList', 'slack_client_pass_reasons',
    'endedReasonCodes', '["too_senior", "role_brain_item"]'::pg_catalog.jsonb, 'originRoleFilled', true,
    'ownClient', false, 'originRoleId', null,
    'originKind', '{"functionKey": "sales", "seniorityMin": "senior", "seniorityMax": "lead"}'::pg_catalog.jsonb,
    'lastJob', '{"functionKey": "sales", "seniorityMin": "senior", "seniorityMax": "senior"}'::pg_catalog.jsonb,
    'freshness', 'fresh', 'locationText', 'PERSON_LOCATION_SENTINEL, Germany'),
  'a person client A passed over is offered to client B with no Role id, because client A opted in');
select is((select pg_temp.m(answer, 36) ->> 'originRoleId' || ':' || (pg_temp.m(answer, 36) ->> 'furthestStage')
  from tp_answers where label = 'rb1'), pg_temp.tid(22)::text || ':interviewed',
  'a person passed over by two clients is matched through client B''s own entry, which also reached further');

-- the opt-in rule, both ways
select is((select pg_temp.m(answer, 7) is not null and pg_temp.m(answer, 21) is not null
  from tp_answers where label = 'rb1'), true, 'entries client B made itself, with no policy, are offered for its own Roles');
select is((select pg_temp.m(answer, 7) is null and pg_temp.m(answer, 21) is null
  from tp_answers where label = 'ra2'), true, 'and not for another client''s, because its policy says nothing');
select is((select pg_temp.m(answer, 22) is null from tp_answers where label = 'ra2')
  and (select pg_temp.m(answer, 22) is null from tp_answers where label = 'rb1'), true,
  'an entry made by a client that opted out is offered to no other client');
select is((select pg_temp.m(answer, 23) is null from tp_answers where label = 'ra2')
  and (select pg_temp.m(answer, 23) is null from tp_answers where label = 'rb1'), true,
  'an entry stamped allowed whose client''s policy was later corrected to denied is not offered, though the stored stamp still says allowed');
select is(pg_temp.es(23, 25), 'second_in_line:sent_to_client:client_passed:-::false:allowed:open:-',
  'the stored stamp of that entry is still allowed, so it is the live check that refuses it');
select is(pg_temp.q($q$select (private.talent_pool_origin_opted_in(pg_temp.tid(23), pg_temp.tid(25))
    or private.talent_pool_origin_opted_in(pg_temp.tid(22), pg_temp.tid(23))
    or private.talent_pool_origin_opted_in(pg_temp.tid(21), pg_temp.tid(22))
    or private.talent_pool_origin_opted_in(pg_temp.tid(9), pg_temp.tid(22)))::text$q$), 'false',
  'the live rule refuses a corrected policy, an opt out, no policy and a unit with no events');
select is(pg_temp.q($q$select private.talent_pool_origin_opted_in(pg_temp.tid(1), pg_temp.tid(21))::text$q$), 'true',
  'and accepts a client that opted in before every event');

-- who is in the Role already, who works at the client, who was contacted, who must wait, who was not found
select is((select pg_temp.m(answer, 27) is null from tp_answers where label = 'ra2')
  and (select pg_temp.m(answer, 27) is not null from tp_answers where label = 'rb1'), true,
  'a person who already has a candidacy for the Role is left out of that Role only');
select is((select pg_temp.m(answer, 28) is null from tp_answers where label = 'rb1')
  and (select pg_temp.m(answer, 28) is not null from tp_answers where label = 'ra2'), true,
  'and so is a person an autonomous search already found for it');
select is((select pg_catalog.count(*)::integer from tp_answers, pg_catalog.jsonb_array_elements(answer -> 'matches_json' -> 'matches') as match_row
    where label = 'ra2' and match_row ->> 'personId' in (pg_temp.tid(29)::text, pg_temp.tid(30)::text, pg_temp.tid(31)::text)), 0,
  'a person who works at the client by its domain, by its name or by a tracked company''s domain is left out of its Roles');
select is((select pg_catalog.count(*)::integer from tp_answers, pg_catalog.jsonb_array_elements(answer -> 'matches_json' -> 'matches') as match_row
    where label = 'rb1' and match_row ->> 'personId' in (pg_temp.tid(29)::text, pg_temp.tid(30)::text, pg_temp.tid(31)::text)), 3,
  'and offered to another client');
select is((select pg_temp.m(answer, 25) is null from tp_answers where label = 'ra2')
  and (select pg_temp.m(answer, 25) is null from tp_answers where label = 'rb1'), true,
  'a person contacted for any other Role 40 days ago is left out of both');
select is((select pg_temp.m(answer, 26) is not null from tp_answers where label = 'ra2')
  and (select pg_temp.m(answer, 26) is not null from tp_answers where label = 'rb1'), true,
  'and one contacted 100 days ago is not');
select is((select pg_temp.m(answer, 8) is null from tp_answers where label = 'ra2')
  and (select pg_temp.m(answer, 8) is null from tp_answers where label = 'rb1'), true,
  'a person before their revisit date is left out, and so is their other entry, because the date is the person''s');
select is((select pg_temp.m(answer, 32) is null from tp_answers where label = 'ra2')
  and (select pg_temp.m(answer, 32) is null from tp_answers where label = 'rb1'), true,
  'a person the latest profile refresh did not find is left out');

-- functions
select is((select pg_temp.ids(answer) || ' of ' || (answer -> 'matches_json' ->> 'candidateCount') || ' and '
    || (answer -> 'matches_json' -> 'excluded')::text
  from tp_answers where label = 'ra3'),
  '41,42,4 of 3 and {"notFound": 0, "suppressed": 0, "alreadyInRole": 0, "beforeRevisit": 0, "worksAtClient": 0, "recentlyContacted": 0}',
  'an engineering Role is offered the engineers only, the stage first and the Role closed last');
select is((select pg_temp.m(answer, 4) ->> 'endedBy' || ':' || (pg_temp.m(answer, 4) ->> 'ownClient')
    || ':' || (pg_temp.m(answer, 4) ->> 'originRoleId') || ':' || (pg_temp.m(answer, 4) ->> 'originRoleFilled')
  from tp_answers where label = 'ra3'), 'role_closed:true:' || pg_temp.tid(11)::text || ':false',
  'a Role closed under nobody who was hired is a match that says so');

-- nothing names another client
select is((select pg_catalog.count(*)::integer from tp_answers
  where replace(answer::text, 'PERSON_LOCATION_SENTINEL', '') like '%SENTINEL%'), 0,
  'no answer holds a client name, a Role title or a person''s name; only the location text carries its marker');
select is((select pg_catalog.count(*)::integer from tp_answers
  where pg_catalog.replace(pg_catalog.replace(answer::text, '"ownClient"', ''), '"worksAtClient"', '')
    ~* '"[a-z]*(company|client)[a-z]*"'), 0,
  'no answer carries a field that names a client but the own-client flag and the works-at-client count, the Role''s own client included; the numbers of people, Roles and clients share one id range here, so the fields are read, not the ids');
select is((select pg_catalog.count(*)::integer from tp_answers as asked
  cross join lateral pg_catalog.jsonb_array_elements(asked.answer -> 'matches_json' -> 'matches') as match_row (value)
  where asked.label = 'rb1'
    and (match_row.value ->> 'originRoleId')::uuid in (pg_temp.tid(21), pg_temp.tid(23), pg_temp.tid(25), pg_temp.tid(11))), 0,
  'an answer for client B names no origin Role of client A, C or D');
select is((select pg_catalog.count(*)::integer from tp_answers where answer::text like '%originCompanyId%'), 0,
  'and no key that would carry a client');

-- the list doors
create function pg_temp.pages(p_status text, p_kind text, p_person uuid, p_limit integer) returns jsonb
language plpgsql as $function$
declare
  cursor_id uuid := null;
  answer jsonb;
  total integer := 0;
  pages integer := 0;
  ids uuid[] := '{}';
begin
  loop
    answer := pg_temp.w(pg_catalog.format(
      'select outcome, entries_json from private.load_talent_pool(%L, %L, %L, %L, %s)',
      p_status, p_kind, p_person, cursor_id, p_limit));
    exit when answer ->> 'outcome' <> 'loaded' or pages >= 50;
    pages := pages + 1;
    total := total + pg_catalog.jsonb_array_length(answer -> 'entries_json' -> 'entries');
    ids := ids || array(select (entry_row ->> 'entryId')::uuid
      from pg_catalog.jsonb_array_elements(answer -> 'entries_json' -> 'entries') as entry_row);
    cursor_id := (answer -> 'entries_json' ->> 'nextAfterEntryId')::uuid;
    exit when cursor_id is null;
  end loop;
  return pg_catalog.jsonb_build_object('pages', pages, 'total', total,
    'distinct', (select pg_catalog.count(distinct entry_id) from pg_catalog.unnest(ids) as entry_id));
end
$function$;
select is(pg_temp.pages('all', null, null, 10), '{"pages": 4, "total": 35, "distinct": 35}'::pg_catalog.jsonb,
  'the list reads thirty-five entries in four pages of ten, each once');
select is(pg_temp.pages('open', null, null, 200), '{"pages": 1, "total": 30, "distinct": 30}'::pg_catalog.jsonb,
  'thirty are open');
select is(pg_temp.pages('closed', null, null, 200), '{"pages": 1, "total": 5, "distinct": 5}'::pg_catalog.jsonb,
  'five are closed');
select is(pg_temp.pages('all', 'not_now', null, 200), '{"pages": 1, "total": 1, "distinct": 1}'::pg_catalog.jsonb,
  'one is a not-now entry');
select is(pg_temp.pages('all', null, pg_temp.tid(36), 200), '{"pages": 1, "total": 2, "distinct": 2}'::pg_catalog.jsonb,
  'one person has two');
select is((select pg_catalog.count(*)::integer from (values ('x', null, 10), ('open', 'x', 10), ('open', null, 0), ('open', null, 201), (null, null, 10))
    as bad (status, kind, lim)
  where pg_temp.w(pg_catalog.format('select outcome from private.load_talent_pool(%L, %L, null, null, %s)',
    bad.status, bad.kind, bad.lim)) is distinct from '{"outcome":"invalid_request"}'::pg_catalog.jsonb), 0,
  'a status, a kind or a limit that is not allowed is refused');
select is((select entry_row - 'entryId' - 'enteredAt' - 'updatedAt' - 'endedOn'
  from pg_catalog.jsonb_array_elements(pg_temp.w(pg_catalog.format(
    'select outcome, entries_json from private.load_talent_pool(%L, %L, %L, null, 10)', 'open', null,
    pg_temp.tid(1))) -> 'entries_json' -> 'entries') as entry_row),
  pg_catalog.jsonb_build_object('personId', pg_temp.tid(1), 'kind', 'second_in_line', 'status', 'open',
    'closedReason', null, 'furthestStage', 'sent_to_client', 'endedBy', 'client_passed',
    'endedReasonList', 'slack_client_pass_reasons', 'endedReasonCodes', '["too_senior", "role_brain_item"]'::pg_catalog.jsonb,
    'originRoleId', pg_temp.tid(21), 'originCompanyId', pg_temp.tid(1), 'originRoleFilled', true,
    'originTrainingUse', 'allowed',
    'originKind', '{"functionKey": "sales", "seniorityMin": "senior", "seniorityMax": "lead"}'::pg_catalog.jsonb,
    'lastJob', '{"functionKey": "sales", "seniorityMin": "senior", "seniorityMax": "senior"}'::pg_catalog.jsonb,
    'revisitAfter', null, 'closedAt', null),
  'the list shows the origin Company and Role, which only a Member or the worker reads');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_object_keys(
  pg_temp.w(pg_catalog.format('select outcome, entries_json from private.load_talent_pool(%L, %L, %L, null, 10)',
    'open', null, pg_temp.tid(1))) -> 'entries_json' -> 'entries' -> 0)), 20, 'an entry has twenty keys');

-- the Member doors
select is(pg_temp.asr('provena_web', pg_catalog.format(
    'select outcome, matches_json from private.load_role_pool_matches_for_member(%L, %L, %L, 200)',
    pg_temp.tid(9200), '00000000-0000-4000-8000-000000037601', pg_temp.tid(12))),
  (select answer from tp_answers where label = 'ra2'),
  'an active Member is answered exactly what the worker is');
select is(pg_temp.asr('provena_web', pg_catalog.format(
    'select outcome, entries_json from private.load_talent_pool_for_member(%L, %L, %L, null, null, null, 10)',
    pg_temp.tid(9200), '00000000-0000-4000-8000-000000037601', 'open')),
  pg_temp.w('select outcome, entries_json from private.load_talent_pool(''open'', null, null, null, 10)'),
  'and the same list');
select is((select pg_catalog.count(*)::integer from (values (9201, '00000000-0000-4000-8000-000000037602'),
    (9200, '00000000-0000-4000-8000-000000037602'), (9200, '00000000-0000-4000-8000-000000037699')) as actor (member_n, auth_user)
  where pg_temp.asr('provena_web', pg_catalog.format(
      'select outcome, matches_json from private.load_role_pool_matches_for_member(%L, %L, %L, 0)',
      pg_temp.tid(actor.member_n), actor.auth_user, pg_temp.tid(12)))
    is distinct from '{"outcome":"actor_forbidden","matches_json":null}'::pg_catalog.jsonb), 0,
  'a revoked Member, and a Member with another user''s id, are forbidden before the request is read');
select is(pg_temp.asr('provena_web', pg_catalog.format(
    'select outcome, entries_json from private.load_talent_pool_for_member(%L, %L, %L, null, null, null, 10)',
    pg_temp.tid(9201), '00000000-0000-4000-8000-000000037602', 'bogus')),
  '{"outcome":"actor_forbidden","entries_json":null}'::pg_catalog.jsonb, 'the list door checks the Member first as well');
select is(pg_temp.asr('provena_web', pg_catalog.format(
    'select outcome, matches_json from private.load_role_pool_matches_for_member(%L, %L, %L, 10)',
    pg_temp.tid(9200), '00000000-0000-4000-8000-000000037601', pg_temp.tid(16))),
  '{"outcome":"role_not_ready","matches_json":null}'::pg_catalog.jsonb, 'an active Member is told a Role is not ready');
select is(pg_temp.refused('provena_web', 'select * from private.refresh_talent_pool_entries(10)')
  and pg_temp.refused('provena_web', 'select * from private.load_role_pool_matches(null, 10)')
  and pg_temp.refused('provena_worker', 'select * from private.load_talent_pool_for_member(null, null, ''open'', null, null, null, 10)'),
  true, 'the web runtime cannot call a worker door and the worker cannot call a Member door');

-- ---------------------------------------------------------------------------
-- The pool follows the record: a hire, a complaint, a correction, a late projection, an erasure
-- ---------------------------------------------------------------------------

create temporary table tp_keep (label text primary key, value text not null) on commit drop;

-- hired through Provena: hidden at once, closed by the next pass
select pg_temp.xr($q$select pg_temp.ev(12, 7, 30, 'hired', 'hired')$q$);
select pg_temp.xr($q$select pg_temp.cand(7, 12, 'hired')$q$);
select is(pg_temp.q($q$select private.talent_pool_person_barred_reason(pg_temp.tid(7))$q$), 'hired', 'a person hired for any Role is barred');
select is(pg_temp.m(pg_temp.matches(13, 200), 7) is null, true,
  'a person hired since the last pass is not offered, before the pass has closed their entry');
select is(pg_temp.pages('all', null, pg_temp.tid(7), 200), '{"pages": 1, "total": 0, "distinct": 0}'::pg_catalog.jsonb,
  'nor listed as open');
select is(pg_temp.run_pass(1000), '{"pages":1,"read":40,"opened":0,"updated":0,"closed":1,"unchanged":34,"awaiting":1}'::pg_catalog.jsonb,
  'the next pass closes the one entry');
select is(pg_temp.es(7, 22), 'second_in_line:sent_to_client:client_passed:-::false:unknown:closed:hired',
  'closed because the person was hired');

-- a complaint at any client closes the entry, and lifting it reopens the same row
insert into tp_keep (label, value)
select 'p15', entry_row.id::text || '|' || entry_row.entered_at::text from app.talent_pool_entries as entry_row
where entry_row.person_id = pg_temp.tid(15);
select pg_temp.xr(pg_catalog.format($q$insert into app.company_suppressions (id, company_id, person_id, reason,
    source_type, is_active, created_by_actor_kind, created_by_member_id)
  values (%L, %L, %L, 'complaint', 'cpl_manual', true, 'member', %L)$q$,
  pg_temp.tid(3004), pg_temp.tid(3), pg_temp.tid(15), pg_temp.tid(9200)));
select is(pg_temp.q($q$select private.talent_pool_person_barred_reason(pg_temp.tid(15))$q$), 'complaint',
  'an active complaint suppression at a client the person was never offered to bars them');
select is(pg_temp.m(pg_temp.matches(12, 200), 15) is null, true,
  'a person with a complaint is hidden from every match before the pass has closed their entry');
select is(pg_temp.pages('all', null, pg_temp.tid(15), 200), '{"pages": 1, "total": 0, "distinct": 0}'::pg_catalog.jsonb,
  'and from the list');
select pg_temp.run_pass(1000);
select is(pg_temp.es(15, 21), 'second_in_line:sent_to_client:client_passed:-::true:allowed:closed:complaint',
  'the pass closes the entry for the complaint');
select pg_temp.xr(pg_catalog.format($q$update app.company_suppressions set is_active = false,
  revoked_at = pg_catalog.transaction_timestamp(), revoked_by_member_id = %L where id = %L$q$,
  pg_temp.tid(9200), pg_temp.tid(3004)));
select pg_temp.run_pass(1000);
select is(pg_temp.es(15, 21), 'second_in_line:sent_to_client:client_passed:-::true:allowed:open:-',
  'revoking the complaint reopens the entry');
select is((select entry_row.id::text || '|' || entry_row.entered_at::text from app.talent_pool_entries as entry_row
  where entry_row.person_id = pg_temp.tid(15)), (select value from tp_keep where label = 'p15'),
  'as the same row, with the day it first entered');

-- a client pass corrected to an approval leaves the pool, and a later rejection brings the person back
insert into tp_keep (label, value)
select 'p19', entry_row.id::text || '|' || entry_row.entered_at::text from app.talent_pool_entries as entry_row
where entry_row.person_id = pg_temp.tid(19);
select pg_temp.xr(pg_catalog.format($q$update app.candidacies set current_pipeline_state = 'client_approved'
  where person_id = %L and role_id = %L$q$, pg_temp.tid(19), pg_temp.tid(21)));
select pg_temp.run_pass(1000);
select is(pg_temp.es(19, 21), 'second_in_line:sent_to_client:client_passed:-::true:allowed:closed:no_longer_eligible',
  'a pass the client took back, with the Role still active, is no longer a reason to keep the person');
select pg_temp.xr(pg_catalog.format($q$update app.candidacies set current_pipeline_state = 'rejected_by_client'
  where person_id = %L and role_id = %L$q$, pg_temp.tid(19), pg_temp.tid(21)));
select pg_temp.xr($q$select pg_temp.ev(21, 19, 5, 'rejected_by_client', 'rejected_by_client')$q$);
select pg_temp.run_pass(1000);
select is(pg_temp.es(19, 21), 'second_in_line:sent_to_client:rejected_by_client:-::true:allowed:open:-',
  'a later rejection by the client reopens the entry with the new ending');
select is((select entry_row.id::text || '|' || entry_row.entered_at::text from app.talent_pool_entries as entry_row
  where entry_row.person_id = pg_temp.tid(19)), (select value from tp_keep where label = 'p19'),
  'as the same row');

-- a client pass the record had not projected is picked up when it is
select pg_temp.xr($q$select pg_temp.ev(21, 20, 80, 'client_decided', 'passed')$q$);
select is(pg_temp.run_pass(1000), '{"pages":1,"read":40,"opened":1,"updated":0,"closed":0,"unchanged":35,"awaiting":0}'::pg_catalog.jsonb,
  'the pass opens the entry once the ending is projected, and nothing awaits the record any more');
select is(pg_temp.es(20, 21), 'second_in_line:sent_to_client:client_passed:-::true:allowed:open:-', 'it is the client''s pass');

-- an erasure takes the person's events from the record: they are hidden at once and closed by the pass
select pg_temp.xr(pg_catalog.format($q$update app.outcome_events set person_id = null,
  person_detached_at = pg_catalog.transaction_timestamp() where person_id = %L$q$, pg_temp.tid(21)));
select is(pg_temp.m(pg_temp.matches(13, 200), 21) is null, true,
  'a person whose events were erased is not offered, though their entry is still open');
select is(pg_temp.pages('all', null, pg_temp.tid(21), 200), '{"pages": 1, "total": 0, "distinct": 0}'::pg_catalog.jsonb,
  'nor listed');
select pg_temp.run_pass(1000);
select is(pg_temp.es(21, 22), 'second_in_line:sent_to_client:client_passed:-::false:unknown:closed:no_longer_eligible',
  'the pass closes the entry, though the person is no longer in the record at all');

-- the policy settings are read by the next pass and the next match
select is(pg_temp.asr('provena_web', pg_catalog.format(
    'select outcome, problems from private.save_talent_intelligence_policy(%L, %L, 1, %L::pg_catalog.jsonb, %L, %L)',
    pg_temp.tid(9200), '00000000-0000-4000-8000-000000037601', '{"talent_pool_not_now_revisit_months": 37}',
    'too long', pg_catalog.gen_random_uuid())),
  '{"outcome":"invalid_request","problems":[{"code":"above_maximum","maximum":36,"minimum":1,"setting":"talent_pool_not_now_revisit_months"}]}'::pg_catalog.jsonb,
  'a Member cannot ask for a wait of more than 36 months, though a version can hold 120');
select is(pg_temp.asr('provena_web', pg_catalog.format(
    'select outcome, problems from private.save_talent_intelligence_policy(%L, %L, 1, %L::pg_catalog.jsonb, %L, %L)',
    pg_temp.tid(9200), '00000000-0000-4000-8000-000000037601', '{"talent_pool_unusable_profile_days": 179}',
    'too short', pg_catalog.gen_random_uuid())),
  '{"outcome":"invalid_request","problems":[{"code":"below_minimum","maximum":1825,"minimum":180,"setting":"talent_pool_unusable_profile_days"}]}'::pg_catalog.jsonb,
  'nor an unusable profile period under 180 days');
select is(pg_temp.asr('provena_web', pg_catalog.format(
    'select outcome, version_number from private.save_talent_intelligence_policy(%L, %L, 1, %L::pg_catalog.jsonb, %L, %L)',
    pg_temp.tid(9200), '00000000-0000-4000-8000-000000037601',
    '{"talent_pool_not_now_revisit_months": 1, "talent_pool_recent_contact_days": 30}',
    'shorter waits', pg_catalog.gen_random_uuid())),
  '{"outcome":"changed","version_number":2}'::pg_catalog.jsonb,
  'a Member sets the wait after a not-now reply to one month and the contact window to 30 days');
select is((select pg_temp.m(answer, 25) is not null
    and (answer -> 'matches_json' ->> 'recentContactDays') = '30'
    and (answer -> 'matches_json' -> 'excluded' ->> 'recentlyContacted') = '0'
  from (select pg_temp.matches(12, 200) as answer) as asked), true,
  'a person contacted 40 days ago is offered at the very next match');
select is((select pg_temp.m(answer, 8) is null from (select pg_temp.matches(12, 200) as answer) as asked), true,
  'but a not-now date is moved only by the next pass');
select is((pg_temp.run_pass(1000) - 'pages' - 'unchanged' - 'read'),
  '{"opened":0,"updated":1,"closed":0,"awaiting":0}'::pg_catalog.jsonb,
  'which updates the one not-now entry');
select is((select entry_row.revisit_after from app.talent_pool_entries as entry_row
    where entry_row.person_id = pg_temp.tid(8) and entry_row.origin_role_id = pg_temp.tid(21)),
  pg_temp.q($q$select private.talent_pool_revisit_after(((pg_catalog.transaction_timestamp() - interval '50 days') at time zone 'UTC')::date, 1)::text$q$)::date,
  'the revisit date is the reply''s date and one month');
select is((select pg_temp.ids(answer) from (select pg_temp.matches(12, 200) as answer) as asked),
  '3,19,1,15,20,24,25,26,28,33,34,35,36,8',
  'and the person whose wait is over is offered again, after the stages that went further');
select is((select (answer -> 'matches_json' ->> 'candidateCount') || ':' || (answer -> 'matches_json' -> 'excluded')::text
  from (select pg_temp.matches(12, 200) as answer) as asked),
  '20:{"notFound": 1, "suppressed": 1, "alreadyInRole": 1, "beforeRevisit": 0, "worksAtClient": 3, "recentlyContacted": 0}',
  'with the counts of everyone left out');
select is((select (pg_temp.m(answer, 8) ->> 'kind') || ':' || (pg_temp.m(answer, 8) ->> 'endedBy') || ':'
    || (pg_temp.m(answer, 8) ->> 'endedReasonList') || ':' || (pg_temp.m(answer, 8) -> 'endedReasonCodes')::text
  from (select pg_temp.matches(12, 200) as answer) as asked),
  'not_now:not_now_reply:triage_not_interested_chips:["bad_timing"]',
  'a not-now match carries the chip the person gave');

-- the pool holds a person's current profile while an entry is open
select pg_temp.xr(pg_catalog.format($q$insert into app.sourcing_run_results (id, sourcing_run_id, role_id,
    strategy_version_id, person_id, candidacy_id, profile_snapshot_id, provider_rank, match_rank, match_score,
    signal_scores_json, band, is_net_new, eligibility, exclusion_reason, review_disposition, created_at)
  values (%L, %L, %L, %L, %L, null, %L, 1, null, 0, '{"schemaVersion":1,"criteria":[]}'::jsonb, 'hidden', false,
    'filtered', 'checklist_hidden', 'not_reviewable', pg_catalog.transaction_timestamp())$q$,
  pg_temp.tid(8041), pg_temp.tid(9600), pg_temp.tid(21), pg_temp.tid(9601), pg_temp.tid(41), pg_temp.tid(1041)));
select is(pg_temp.w('select redacted_count from private.redact_expired_filtered_profile_snapshots(100, pg_catalog.now() + interval ''31 days'')'),
  '{"redacted_count":0}'::pg_catalog.jsonb,
  'a filtered profile 31 days old that is the current snapshot of a person with an open entry is not redacted');
select is(pg_temp.q($q$select (snapshot_row.profile_redacted_at is null)::text from app.person_profile_snapshots as snapshot_row
  where snapshot_row.id = $q$ || pg_catalog.quote_literal(pg_temp.tid(1041)::text) || '::uuid'), 'true', 'it is still whole');
select pg_temp.x(pg_catalog.format($q$update app.talent_pool_entries set status = 'closed', closed_reason = 'no_longer_eligible',
  closed_at = pg_catalog.transaction_timestamp(), updated_at = pg_catalog.transaction_timestamp() where person_id = %L$q$,
  pg_temp.tid(41)));
select is(pg_temp.w('select redacted_count from private.redact_expired_filtered_profile_snapshots(100, pg_catalog.now() + interval ''31 days'')'),
  '{"redacted_count":1}'::pg_catalog.jsonb, 'once the entry is closed the profile is redacted like any other');
select is(pg_temp.q($q$select (snapshot_row.profile_redacted_at is not null)::text from app.person_profile_snapshots as snapshot_row
  where snapshot_row.id = $q$ || pg_catalog.quote_literal(pg_temp.tid(1041)::text) || '::uuid'), 'true', 'and it was');
select pg_temp.xr(pg_catalog.format($q$insert into app.autonomous_sourcing_results (id, role_id, person_id,
    profile_snapshot_id, first_cycle_id, search_id, target_company_id, status)
  values (%L, %L, %L, %L, %L, %L, %L, 'hidden')$q$,
  pg_temp.tid(8042), pg_temp.tid(21), pg_temp.tid(42), pg_temp.tid(1042), pg_temp.tid(9500), pg_temp.tid(9501),
  pg_temp.tid(9502)));
select pg_temp.xr(pg_catalog.format($q$insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id,
    batch_id, attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason,
    invalid_reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version, created_at)
  values (%L, %L, %L, %L, %L, 1, 'judged', 'no', 'no', '[]', '[]', 'PRIVATE_REASON', null, %L, %L, %L, 1,
    pg_catalog.transaction_timestamp() - interval '40 days')$q$,
  pg_temp.tid(8043), pg_temp.tid(21), pg_temp.tid(8042), pg_temp.tid(9500), pg_temp.tid(9700), pg_temp.tid(9800),
  pg_temp.tid(9400), pg_temp.tid(1042)));
select is(pg_temp.q($q$select pg_catalog.count(*) from private.autonomous_sourcing_expired_reject_snapshots(pg_catalog.now())$q$), '0',
  'a profile an unreviewed judge rejection could blank is held while its person has an open entry');
select pg_temp.x(pg_catalog.format($q$update app.talent_pool_entries set status = 'closed', closed_reason = 'no_longer_eligible',
  closed_at = pg_catalog.transaction_timestamp(), updated_at = pg_catalog.transaction_timestamp() where person_id = %L$q$,
  pg_temp.tid(42)));
select is(pg_temp.q($q$select pg_catalog.string_agg(due.snapshot_id::text, ',')
  from private.autonomous_sourcing_expired_reject_snapshots(pg_catalog.now()) as due$q$), pg_temp.tid(1042)::text,
  'and offered for blanking once the entry is closed');

-- ---------------------------------------------------------------------------
-- An entry holds no foreign key: every reader tolerates an id whose row is gone
-- ---------------------------------------------------------------------------

create temporary table tp_gone (label text primary key, answer jsonb not null) on commit drop;
grant select on tp_gone to public;
insert into tp_gone (label, answer) values
  ('matches', pg_temp.matches(12, 200)),
  ('list', pg_temp.w($q$select outcome, entries_json from private.load_talent_pool('open', null, null, null, 200)$q$));
insert into tp_keep (label, value)
select 'p3_open', pg_catalog.count(*)::text from app.talent_pool_entries as entry_row
where entry_row.person_id = pg_temp.tid(3) and entry_row.status = 'open';
-- One open entry of a person, a Role, a Company and a candidacy that do not exist, and one of a person who
-- does (offered for Role 12 through a real entry) whose origin Role and candidacy are gone.
select pg_temp.x(pg_catalog.format($q$insert into app.talent_pool_entries (person_id, origin_role_id,
    origin_company_id, origin_candidacy_id, rule_version, kind, furthest_stage, ended_by, ended_at,
    ended_reason_codes, origin_role_filled, origin_training_use, last_job_function_key, last_job_seniority_min,
    last_job_seniority_max, last_job_facts_snapshot_id, status)
  values (%L, %L, %L, %L, 1, 'second_in_line', 'reached_offer', 'client_passed', pg_catalog.transaction_timestamp(),
      '{}', false, 'allowed', 'sales', 'senior', 'senior', %L, 'open'),
    (%L, %L, %L, %L, 1, 'second_in_line', 'reached_offer', 'client_passed', pg_catalog.transaction_timestamp(),
      '{}', false, 'allowed', 'sales', 'senior', 'senior', %L, 'open')$q$,
  pg_temp.tid(9801), pg_temp.tid(9802), pg_temp.tid(1), pg_temp.tid(9803), pg_temp.tid(9804),
  pg_temp.tid(3), pg_temp.tid(9805), pg_temp.tid(1), pg_temp.tid(9806), pg_temp.tid(9807)));
select is(pg_temp.matches(12, 200), (select answer from tp_gone where label = 'matches'),
  'entries whose person, Role or candidacy is gone are not offered, and change no match and no count');
select is(pg_temp.w($q$select outcome, entries_json from private.load_talent_pool('open', null, null, null, 200)$q$),
  (select answer from tp_gone where label = 'list'), 'nor listed as open');
select is((select pg_catalog.count(*)::integer from app.talent_pool_entries as entry_row
  where entry_row.person_id = pg_temp.tid(3) and entry_row.status = 'open'),
  (select value::integer + 1 from tp_keep where label = 'p3_open'),
  'the second is open before the pass has read it');
select pg_temp.run_pass(1000);
select is((select entry_row.status || ':' || coalesce(entry_row.closed_reason, '-')
  from app.talent_pool_entries as entry_row where entry_row.person_id = pg_temp.tid(9801)),
  'closed:no_longer_eligible', 'the pass closes the entry of a person who is gone, without an error');
select is((select entry_row.status || ':' || coalesce(entry_row.closed_reason, '-')
  from app.talent_pool_entries as entry_row
  where entry_row.person_id = pg_temp.tid(3) and entry_row.origin_role_id = pg_temp.tid(9805)),
  'closed:no_longer_eligible', 'and the entry whose origin Role is gone');
select is((select pg_catalog.count(*)::integer from app.talent_pool_entries as entry_row
  where entry_row.person_id = pg_temp.tid(3) and entry_row.status = 'open'),
  (select value::integer from tp_keep where label = 'p3_open'),
  'while the person''s real entries stay open');

-- ---------------------------------------------------------------------------
-- The match read is bounded: it scans at most 1000 people and checks each of them once
-- ---------------------------------------------------------------------------

-- The answers for Role 12 (client A) and Role 13 (client B) after a statement run as the owner, and how many
-- people of each Role's function and band have an open entry. Everything the statement wrote is undone with
-- the subtransaction; the answers leave it in the message of the exception that undoes it.
create function pg_temp.probe(p_setup text) returns jsonb language plpgsql as $function$
declare caller text := current_user; seen jsonb; shape12 bigint; shape13 bigint;
begin
  begin
    reset role;
    set local session_replication_role = replica;
    set local role provena_migrator;
    execute p_setup;
    shape12 := (select pg_catalog.count(distinct entry_row.person_id) from app.talent_pool_entries as entry_row
      where entry_row.status = 'open' and entry_row.last_job_function_key = 'sales'
        and private.talent_pool_seniority_fits('senior', 'senior', entry_row.last_job_seniority_min,
          entry_row.last_job_seniority_max));
    shape13 := (select pg_catalog.count(distinct entry_row.person_id) from app.talent_pool_entries as entry_row
      where entry_row.status = 'open' and entry_row.last_job_function_key = 'sales'
        and private.talent_pool_seniority_fits('mid', 'senior', entry_row.last_job_seniority_min,
          entry_row.last_job_seniority_max));
    reset role;
    set local session_replication_role = origin;
    execute pg_catalog.format('set local role %I', caller);
    seen := pg_catalog.jsonb_build_object(
      'r12', pg_temp.matches(12, 200), 'r13', pg_temp.matches(13, 200),
      'shape12', shape12, 'shape13', shape13);
    raise exception using errcode = 'PT998', message = seen::text;
  exception when sqlstate 'PT998' then
    seen := sqlerrm::pg_catalog.jsonb;
  end;
  return seen;
end
$function$;
-- A statement that adds open entries of people who do not exist: the weakest the read could rank (not now,
-- the first stage, the oldest end, not the Role's client) or the strongest (second in line, the furthest
-- stage, the newest end, the client of Role 12).
create function pg_temp.fakes(p_count integer, p_strongest boolean) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.talent_pool_entries (person_id, origin_role_id, origin_company_id,
      origin_candidacy_id, rule_version, kind, furthest_stage, ended_by, ended_at, ended_reason_list,
      ended_reason_codes, origin_role_filled, origin_training_use, last_job_function_key, last_job_seniority_min,
      last_job_seniority_max, last_job_facts_snapshot_id, revisit_after, status)
    select pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(), %L, pg_catalog.gen_random_uuid(), 1,
      %L, %L, %L, %L, %L, %L::pg_catalog.text[], false, 'allowed', 'sales', 'senior', 'senior',
      pg_catalog.gen_random_uuid(), %L, 'open'
    from pg_catalog.generate_series(1, %s)$q$,
    case when p_strongest then pg_temp.tid(1) else pg_temp.tid(2) end,
    case when p_strongest then 'second_in_line' else 'not_now' end,
    case when p_strongest then 'reached_offer' else 'cpl_approved' end,
    case when p_strongest then 'client_passed' else 'not_now_reply' end,
    case when p_strongest then pg_catalog.transaction_timestamp() + interval '1 day'
      else timestamptz '2000-01-01' end,
    case when p_strongest then null else 'triage_not_interested_chips' end,
    case when p_strongest then '{}' else '{bad_timing}' end,
    case when p_strongest then null else date '2100-01-01' end,
    p_count)
$function$;
create temporary table tp_probes (label text primary key, answer jsonb not null) on commit drop;
grant select on tp_probes to public;
insert into tp_probes (label, answer) values
  ('base', pg_temp.probe('select 1')),
  ('weak', pg_temp.probe(pg_temp.fakes(1004, false))),
  ('strong', pg_temp.probe(pg_temp.fakes(1000, true))),
  ('complaint', pg_temp.probe(pg_catalog.format($q$insert into app.company_suppressions (id, company_id, person_id,
      reason, source_type, is_active, created_by_actor_kind, created_by_member_id)
    values (%L, %L, %L, 'complaint', 'cpl_manual', true, 'member', %L)$q$,
    pg_temp.tid(3010), pg_temp.tid(3), pg_temp.tid(36), pg_temp.tid(9200)))),
  ('merged', pg_temp.probe(pg_catalog.format($q$update app.people set merged_into_person_id = %L where id = %L$q$,
    pg_temp.tid(2), pg_temp.tid(33))));

select is((select (answer -> 'r12' -> 'matches_json' ->> 'truncatedCount') || ':'
    || (answer -> 'r13' -> 'matches_json' ->> 'truncatedCount')
  from tp_probes where label = 'base'), '0:0', 'a function and band under the ceiling is scanned whole and truncates nothing');
select is((select (answer -> 'r12' -> 'matches_json' ->> 'truncatedCount') || ':'
    || (answer -> 'r13' -> 'matches_json' ->> 'truncatedCount')
  from tp_probes where label = 'weak'),
  (select ((answer ->> 'shape12')::integer + 4)::text || ':' || ((answer ->> 'shape13')::integer + 4)::text
    from tp_probes where label = 'base'),
  'with 1004 weaker people than the real ones the read reports every person beyond the first 1000 it ranked as truncated');
select is((select (answer #- '{r12,matches_json,truncatedCount}' #- '{r13,matches_json,truncatedCount}')
  from tp_probes where label = 'weak'),
  (select (answer #- '{r12,matches_json,truncatedCount}' #- '{r13,matches_json,truncatedCount}')
  from tp_probes where label = 'base') || (select pg_catalog.jsonb_build_object(
    'shape12', (answer ->> 'shape12')::integer + 1004, 'shape13', (answer ->> 'shape13')::integer + 1004)
    from tp_probes where label = 'base'),
  'the people the read ranks first are scanned and answered exactly as before, and a person who does not exist is never a candidate or an error');
select is((select pg_catalog.jsonb_array_length(answer -> 'r12' -> 'matches_json' -> 'matches')
    || ':' || (answer -> 'r12' -> 'matches_json' ->> 'candidateCount')
    || ':' || (answer -> 'r12' -> 'matches_json' ->> 'truncatedCount')
    || '|' || pg_catalog.jsonb_array_length(answer -> 'r13' -> 'matches_json' -> 'matches')
    || ':' || (answer -> 'r13' -> 'matches_json' ->> 'candidateCount')
    || ':' || (answer -> 'r13' -> 'matches_json' ->> 'truncatedCount')
  from tp_probes where label = 'strong'),
  (select '0:0:' || (answer ->> 'shape12') || '|0:0:' || (answer ->> 'shape13') from tp_probes where label = 'base'),
  'when 1000 people rank above every real one the ceiling is spent on them: no real person is scanned, matched or counted, and all of them are reported as truncated');
select is((select pg_temp.m(answer -> 'r12', 36) is null and pg_temp.m(answer -> 'r13', 36) is null
    and (answer -> 'r12' -> 'matches_json' ->> 'candidateCount')::integer
      = (select (answer -> 'r12' -> 'matches_json' ->> 'candidateCount')::integer - 1 from tp_probes where label = 'base')
    and (answer -> 'r13' -> 'matches_json' ->> 'candidateCount')::integer
      = (select (answer -> 'r13' -> 'matches_json' ->> 'candidateCount')::integer - 1 from tp_probes where label = 'base')
    and pg_catalog.string_to_array(pg_temp.ids(answer -> 'r12'), ',')
      = pg_catalog.array_remove(pg_catalog.string_to_array(pg_temp.ids((select answer -> 'r12' from tp_probes where label = 'base')), ','), '36')
    and pg_catalog.string_to_array(pg_temp.ids(answer -> 'r13'), ',')
      = pg_catalog.array_remove(pg_catalog.string_to_array(pg_temp.ids((select answer -> 'r13' from tp_probes where label = 'base')), ','), '36')
    and (answer -> 'r12' -> 'matches_json' -> 'excluded') = (select answer -> 'r12' -> 'matches_json' -> 'excluded' from tp_probes where label = 'base')
  from tp_probes where label = 'complaint'), true,
  'a complaint at a third client bars a person with an entry at two clients from both Roles at once, once, and leaves every other count as it was');
select is((select pg_temp.m(answer -> 'r12', 33) is null and pg_temp.m(answer -> 'r13', 33) is null
    and (answer -> 'r12' -> 'matches_json' ->> 'candidateCount')::integer
      = (select (answer -> 'r12' -> 'matches_json' ->> 'candidateCount')::integer - 1 from tp_probes where label = 'base')
    and (answer -> 'r13' -> 'matches_json' ->> 'candidateCount')::integer
      = (select (answer -> 'r13' -> 'matches_json' ->> 'candidateCount')::integer - 1 from tp_probes where label = 'base')
    and pg_catalog.string_to_array(pg_temp.ids(answer -> 'r12'), ',')
      = pg_catalog.array_remove(pg_catalog.string_to_array(pg_temp.ids((select answer -> 'r12' from tp_probes where label = 'base')), ','), '33')
    and pg_catalog.string_to_array(pg_temp.ids(answer -> 'r13'), ',')
      = pg_catalog.array_remove(pg_catalog.string_to_array(pg_temp.ids((select answer -> 'r13' from tp_probes where label = 'base')), ','), '33')
  from tp_probes where label = 'merged'), true,
  'a merged person is dropped from the scan of both Roles before the pass has closed their entries');

-- ---------------------------------------------------------------------------
-- A hire whose person was erased from the record still fills the Role
-- ---------------------------------------------------------------------------

-- Whether the unit person 1 has for Role 21 says the Role was filled, after a statement run as the owner. The
-- statement is undone with the subtransaction; the answer leaves it in the message of the exception.
create function pg_temp.filled_after(p_setup text) returns text language plpgsql as $function$
declare caller text := current_user; seen text;
begin
  begin
    reset role;
    set local session_replication_role = replica;
    set local role provena_migrator;
    execute p_setup;
    select facts_row.origin_role_filled::text into seen
    from private.talent_pool_unit_facts(pg_temp.tid(1)) as facts_row
    where facts_row.origin_role_id = pg_temp.tid(21);
    reset role;
    set local session_replication_role = origin;
    execute pg_catalog.format('set local role %I', caller);
    raise exception using errcode = 'PT998', message = coalesce(seen, 'none');
  exception when sqlstate 'PT998' then
    seen := sqlerrm;
  end;
  return seen;
end
$function$;
select is(pg_temp.filled_after('select 1'), 'true', 'a Role someone was hired for is filled');
select is(pg_temp.filled_after(pg_catalog.format($q$update app.outcome_events set person_id = null,
    person_detached_at = pg_catalog.transaction_timestamp() where person_id = %L;
  delete from app.candidacies where person_id = %L and role_id = %L$q$,
  pg_temp.tid(6), pg_temp.tid(6), pg_temp.tid(21))), 'true',
  'and stays filled when the person hired was erased, because the record keeps the hire without the person');
select is(pg_temp.filled_after(pg_catalog.format($q$delete from app.outcome_events where role_id = %L
    and stage = 'hired';
  delete from app.candidacies where role_id = %L and current_pipeline_state::text = 'hired'$q$,
  pg_temp.tid(21), pg_temp.tid(21))), 'false',
  'and is not filled when there is no hire in the record at all');

select * from finish();
rollback;
