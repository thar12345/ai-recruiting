-- PRO-766. Outcome record: one event for every decision or result of a search, copied from nine source tables
-- into one shape. The objects and grants, the table checks (each refused with the constraint that holds it),
-- the guard on what may change after insert, every source's mapping (stage, outcome, reason list and codes,
-- supersede link, how the person was found, the employer and the training-use flag at the time), the count of
-- events per stage against the source rows, the windows and cursors of a walk and a lap, that a second pass
-- changes nothing, that projecting the successor of a correction before its predecessor gives the same links,
-- the late eligibility of a reply, the employer and training-use restamps, the erasure detach, the scope of
-- the grants, and that no free text reaches an event. The suite makes no provider call and carries no real
-- person: every note, reply body, label, reason and correction note holds the PRIVATE sentinel.
--
-- The source rows are history the doors never write here, so they are stored directly with the foreign keys
-- and triggers of their tables off, as suite 214 stores its rows, and every constraint of a table still holds.
-- The whole suite is one transaction, so every row it writes is undone with it. The doors walk whole tables,
-- so each assertion about events names the fixture Roles or the fixture rows.
begin;
select plan(173);

create temporary table ot_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into ot_objects (signature, runtime_role, volatility) values
  ('private.outcome_event_shape_is_known(text, text, text, text)', null, 'i'),
  ('private.outcome_event_reason_codes_are_valid(text[])', null, 'i'),
  ('private.outcome_event_json_codes(jsonb)', null, 'i'),
  ('private.outcome_event_rejection_codes(jsonb, text)', null, 'i'),
  ('private.outcome_event_valid_codes(text[])', null, 'i'),
  ('private.protect_outcome_event()', null, 'v'),
  ('private.company_training_use_at(uuid, timestamp with time zone)', null, 's'),
  ('private.outcome_event_employer_at(uuid, timestamp with time zone)', null, 's'),
  ('private.outcome_event_found_via(text, uuid)', null, 's'),
  ('private.outcome_event_scan_window(text, uuid, integer)', null, 's'),
  ('private.outcome_event_rows_autonomous_judgement(uuid[])', null, 's'),
  ('private.outcome_event_rows_chat_run_result(uuid[])', null, 's'),
  ('private.outcome_event_rows_autonomous_review_decision(uuid[])', null, 's'),
  ('private.outcome_event_rows_chat_review_action(uuid[])', null, 's'),
  ('private.outcome_event_rows_candidate_state_event(uuid[])', null, 's'),
  ('private.outcome_event_rows_reply_label_event(uuid[])', null, 's'),
  ('private.outcome_event_rows_triage_close_feedback(uuid[])', null, 's'),
  ('private.outcome_event_rows_submission_decision(uuid[])', null, 's'),
  ('private.outcome_event_rows_submission_decision_correction(uuid[])', null, 's'),
  ('private.outcome_event_rows(text, uuid[])', null, 's'),
  ('private.project_outcome_events(text, integer)', 'provena_worker', 'v'),
  ('private.restamp_outcome_events(text, integer)', 'provena_worker', 'v'),
  ('private.detach_person_from_outcome_events(uuid)', null, 'v');
grant select on ot_objects to public;

-- ---------------------------------------------------------------------------
-- Helpers of this suite
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
grant provena_backup to postgres with inherit false, set true;

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000372' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
-- One walk door call as the worker, as the row it answers in json.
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
-- Walks one table through a whole lap in windows of p_limit, as the worker, and answers the totals.
create function pg_temp.walk(p_kind text, p_limit integer) returns jsonb language plpgsql
as $function$
declare
  caller text := current_user;
  answer record;
  scanned integer := 0; projected integer := 0; linked integer := 0; dropped integer := 0;
  windows integer := 0;
begin
  set local role provena_worker;
  loop
    select * into answer from private.project_outcome_events(p_kind, p_limit);
    exit when answer.outcome <> 'projected';
    windows := windows + 1;
    scanned := scanned + answer.scanned_count;
    projected := projected + answer.projected_count;
    linked := linked + answer.superseded_count;
    dropped := dropped + answer.dropped_code_count;
    exit when answer.lap_done or windows > 5000;
  end loop;
  execute pg_catalog.format('set local role %I', caller);
  return pg_catalog.jsonb_build_object('windows', windows, 'scanned', scanned, 'projected', projected,
    'superseded', linked, 'dropped', dropped);
end
$function$;
-- The same for a restamp walk.
create function pg_temp.stamp(p_kind text, p_limit integer) returns jsonb language plpgsql
as $function$
declare
  caller text := current_user;
  answer record;
  scanned integer := 0; restamped integer := 0; skipped integer := 0; windows integer := 0;
begin
  set local role provena_worker;
  loop
    select * into answer from private.restamp_outcome_events(p_kind, p_limit);
    exit when answer.outcome <> 'restamped';
    windows := windows + 1;
    scanned := scanned + answer.scanned_count;
    restamped := restamped + answer.restamped_count;
    skipped := skipped + answer.skipped_count;
    exit when answer.lap_done or windows > 5000;
  end loop;
  execute pg_catalog.format('set local role %I', caller);
  return pg_catalog.jsonb_build_object('windows', windows, 'scanned', scanned, 'restamped', restamped,
    'skipped', skipped);
end
$function$;
-- The one met requirement a strong judgement needs, in the shape the judgement table checks hold it to.
create function pg_temp.reading() returns jsonb language sql immutable as $function$
  select '[{"stableKey": "must-have", "modelReading": "met", "reading": "met", "evidence": "PRIVATE_EVIDENCE"}]'::pg_catalog.jsonb
$function$;
grant execute on function pg_temp.reading() to public;
-- A fixture event: a chat approval of a person with a known employer, which every check below changes by one
-- value. Every column is given, so the row is what jsonb_populate_record makes of it.
create function pg_temp.base_event() returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'id', pg_temp.tid(9000), 'source_kind', 'chat_review_action', 'source_id', pg_temp.tid(9001),
    'projection_version', 1, 'person_id', pg_temp.tid(21), 'person_detached_at', null,
    'role_id', pg_temp.tid(12), 'company_id', pg_temp.tid(2), 'candidacy_id', pg_temp.tid(85),
    'occurred_at', '2026-03-23T10:00:00Z', 'stage', 'cpl_reviewed', 'outcome', 'approved',
    'reason_list', 'candidate_review_approval', 'reason_codes', '["strong_trajectory"]'::jsonb,
    'employer_status', 'known', 'employer_market_company_id', null, 'employer_provider', 'crust',
    'employer_provider_company_id', '1001', 'employer_function', 'engineering',
    'employer_seniority_min', 'mid', 'employer_seniority_max', 'mid', 'found_path', 'chat_search',
    'found_autonomous_result_id', null, 'found_search_id', null, 'found_target_company_id', null,
    'found_source_group', null, 'found_persona_version_id', null, 'found_market_signal_kinds', null,
    'found_sourcing_run_result_id', pg_temp.tid(111), 'found_sourcing_run_id', pg_temp.tid(101),
    'found_strategy_version_id', pg_temp.tid(9100), 'shown_as_reject_sample', null,
    'training_use', 'unknown', 'supersedes_source_kind', null, 'supersedes_source_id', null,
    'superseded_by_event_id', null, 'superseded_at', null,
    'projected_at', '2026-03-23T10:00:05Z')
$function$;
grant execute on function pg_temp.base_event() to public;
-- Inserts the base event with some values changed, as the owner, and answers what stopped it.
create function pg_temp.ev(p_changes jsonb default '{}') returns text language sql as $function$
  select pg_temp.trap(pg_catalog.format(
    $q$insert into app.outcome_events select (pg_catalog.jsonb_populate_record(null::app.outcome_events,
      pg_temp.base_event() || %L::pg_catalog.jsonb)).*$q$, p_changes))
$function$;
-- The links of the events: each event and the event that supersedes it, in a stable order.
create function pg_temp.links() returns text language sql as $function$
  select pg_temp.q($q$select coalesce(pg_catalog.string_agg(
    old_event.source_kind || ':' || old_event.outcome || '>' || new_event.source_kind || ':' || new_event.outcome,
    ' ' order by old_event.source_kind, old_event.occurred_at), '')
    from app.outcome_events as old_event
    join app.outcome_events as new_event on new_event.id = old_event.superseded_by_event_id
    where old_event.role_id in (pg_temp.tid(11), pg_temp.tid(12), pg_temp.tid(13))$q$)
$function$;
create function pg_temp.hash_events() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.md5(coalesce(pg_catalog.string_agg(event_row::text, '|'
    order by event_row.id), '')) from app.outcome_events as event_row$q$)
$function$;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130041821'
    and revision.minimum_runtime_revision = '20261129184629'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from ot_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null), 23,
  'the helpers, the guard and the three doors exist');
select is((select pg_catalog.count(*)::integer from ot_objects as object_row
  join pg_catalog.pg_proc as proc_row on proc_row.oid = pg_catalog.to_regprocedure(object_row.signature)
  where proc_row.provolatile::text = object_row.volatility and proc_row.prosecdef
    and proc_row.proconfig = array['search_path=""']), 23,
  'each is security definer with an empty search path and the volatility it needs');
select is((select pg_catalog.count(*)::integer
  from ot_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name,
      pg_catalog.to_regprocedure(object_row.signature)::pg_catalog.oid, 'EXECUTE')
    is distinct from coalesce(runtime_role.role_name = object_row.runtime_role, false)), 0,
  'the two walk doors run only for the worker and no helper, guard or erasure door runs for any role');
select has_function('private', 'project_outcome_events', array['text', 'integer'],
  'the projection door exists');
select has_function('private', 'restamp_outcome_events', array['text', 'integer'],
  'the restamp door exists');
select has_function('private', 'detach_person_from_outcome_events', array['uuid'],
  'the erasure door exists');
select function_privs_are('private', 'project_outcome_events', array['text', 'integer'],
  'provena_worker', array['EXECUTE'], 'the worker can project');
select function_privs_are('private', 'project_outcome_events', array['text', 'integer'],
  'provena_web', array[]::text[], 'the web runtime cannot project');
select function_privs_are('private', 'project_outcome_events', array['text', 'integer'],
  'provena_backup', array[]::text[], 'the backup role cannot project');
select function_privs_are('private', 'restamp_outcome_events', array['text', 'integer'],
  'provena_web', array[]::text[], 'the web runtime cannot restamp');
select function_privs_are('private', 'detach_person_from_outcome_events', array['uuid'],
  'provena_worker', array[]::text[], 'the worker cannot detach a person: the erasure door does');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-766.%'), 23,
  'twenty-three functions carry a comment of this ticket');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace in ('private'::pg_catalog.regnamespace, 'app'::pg_catalog.regnamespace,
      'public'::pg_catalog.regnamespace)
    and proc_row.prosrc like '%outcome\_events%'
    and proc_row.proname not in ('project_outcome_events', 'restamp_outcome_events',
      'detach_person_from_outcome_events', 'protect_outcome_event', 'outcome_stats_units',
      'refresh_talent_pool_entries', 'role_pool_matches_json', 'talent_pool_entry_is_live',
      'talent_pool_origin_opted_in', 'talent_pool_person_barred_reason', 'talent_pool_unit_facts',
      'role_target_watch_json')
    and proc_row.proname not like 'outcome\_event\_rows%'), 0,
  'no function that existed before the stats, and no helper, reads the new table but the doors, the row helpers, the stats helper, the six readers of the talent pool and the watch read of the target ranking');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proname like 'outcome\_event\_%' or proc_row.proname in ('project_outcome_events',
      'restamp_outcome_events', 'detach_person_from_outcome_events', 'protect_outcome_event',
      'company_training_use_at'))
    and (proc_row.prorettype::pg_catalog.regtype::text like 'app.%'
      or proc_row.proargtypes::pg_catalog.oid[] && (select pg_catalog.array_agg(type_row.oid)
        from pg_catalog.pg_type as type_row where type_row.typtype = 'e'))), 0,
  'no function names an enum type, so a later enum swap is not blocked');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('project_outcome_events', 'restamp_outcome_events')
    and proc_row.prosrc like '%for update skip locked%'), 2,
  'each walk door takes its cursor row with skip locked and answers busy when it is held');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.proname = 'restamp_outcome_events'
    and pg_catalog.pg_get_function_result(proc_row.oid) like '%skipped_count%'
    and proc_row.prosrc like '%skip locked%' and proc_row.prosrc like '%cardinality(locked_ids)%'), 1,
  'the restamp door reports the rows it skipped');

-- ---------------------------------------------------------------------------
-- Tables, privileges, constraints and the guard
-- ---------------------------------------------------------------------------

select has_table('app', 'outcome_events', 'the events table exists');
select has_table('app', 'outcome_projection_cursors', 'the cursors table exists');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.outcome_events'::pg_catalog.regclass,
    'app.outcome_projection_cursors'::pg_catalog.regclass) and class_row.relrowsecurity), 2,
  'row level security is enabled on both tables');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as class_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'),
    ('trigger')) as privilege (privilege_name)
  where class_row.oid in ('app.outcome_events'::pg_catalog.regclass,
      'app.outcome_projection_cursors'::pg_catalog.regclass)
    and pg_catalog.has_table_privilege(runtime_role.role_name, class_row.oid,
      privilege.privilege_name)), 0,
  'no runtime role and not the dataset reader holds a privilege on either table');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.outcome_events'::pg_catalog.regclass), array['backup_select'],
  'only the backup read policy exists on the events');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.outcome_projection_cursors'::pg_catalog.regclass), array['backup_select'],
  'only the backup read policy exists on the cursors');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.outcome_events', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.outcome_projection_cursors', 'select'),
  'the backup role reads both tables');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.outcome_events_supersedes_idx'::pg_catalog.regclass,
    'app.outcome_events_person_idx'::pg_catalog.regclass,
    'app.outcome_events_employer_pending_idx'::pg_catalog.regclass,
    'app.outcome_events_source_key'::pg_catalog.regclass, 'app.outcome_events_pkey'::pg_catalog.regclass)),
  5, 'the unique key, the primary key and the three indexes exist');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.outcome_events'::pg_catalog.regclass
    and trigger_row.tgname = 'outcome_events_protect' and not trigger_row.tgisinternal), 1,
  'the guard trigger is on the events');
select is(pg_temp.q($q$select pg_catalog.string_agg(cursor_row.source_kind, ',' order by cursor_row.source_kind
  collate pg_catalog."C") from app.outcome_projection_cursors as cursor_row$q$),
  'autonomous_judgement,autonomous_review_decision,candidate_state_event,chat_review_action,chat_run_result,employer_restamp,reply_label_event,submission_decision,submission_decision_correction,training_use_restamp,triage_close_feedback',
  'the cursors hold one row for each of the eleven walks');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_projection_cursors as cursor_row
  where cursor_row.after_id is null and cursor_row.laps_completed = 0
    and cursor_row.last_lap_completed_at is null and cursor_row.scanned_total = 0
    and cursor_row.projected_total = 0$q$), '11', 'every walk starts at the beginning of its table');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events$q$), '0',
  'the table holds nothing before the suite');

-- ---------------------------------------------------------------------------
-- Fixtures: three Companies (a policy allowed from a past date, none, one denied), their Roles, six
-- people, career facts, and the rows of every source
-- ---------------------------------------------------------------------------

reset role;
set local session_replication_role = replica;
set local role provena_migrator;

insert into app.companies (id, name, slug, time_zone, status, archived_at, created_by_member_id) values
  (pg_temp.tid(1), 'Outcome Co A', 'ot-co-a', 'America/Toronto', 'active', null, pg_temp.tid(9200)),
  (pg_temp.tid(2), 'Outcome Co B', 'ot-co-b', 'America/Toronto', 'active', null, pg_temp.tid(9200)),
  (pg_temp.tid(3), 'Outcome Co C', 'ot-co-c', 'America/Toronto', 'active', null, pg_temp.tid(9200));
insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at,
  created_by_member_id) values
  (pg_temp.tid(11), pg_temp.tid(1), 'Outcome Role 1', 'active', 'America/Toronto',
   pg_catalog.now(), null, pg_temp.tid(9200)),
  (pg_temp.tid(12), pg_temp.tid(2), 'Outcome Role 2', 'active', 'America/Toronto',
   pg_catalog.now(), null, pg_temp.tid(9200)),
  (pg_temp.tid(13), pg_temp.tid(3), 'Outcome Role 3', 'active', 'America/Toronto',
   pg_catalog.now(), null, pg_temp.tid(9200));
insert into app.people (id, full_name) values
  (pg_temp.tid(21), 'Outcome Person 1'), (pg_temp.tid(22), 'Outcome Person 2'),
  (pg_temp.tid(23), 'Outcome Person 3'), (pg_temp.tid(24), 'Outcome Person 4'),
  (pg_temp.tid(25), 'Outcome Person 5'), (pg_temp.tid(26), 'Outcome Person 6');
insert into app.company_data_use_policies (id, company_id, training_use, basis_code, effective_from,
  recorded_by_member_id, recorded_at) values
  (pg_temp.tid(5001), pg_temp.tid(1), 'allowed', 'onboarding_clause', '2026-01-01T00:00:00Z', pg_temp.tid(9200),
   '2026-01-02T00:00:00Z'),
  (pg_temp.tid(5002), pg_temp.tid(3), 'denied', 'onboarding_clause', '2026-02-01T00:00:00Z', pg_temp.tid(9200),
   '2026-02-02T00:00:00Z');

-- Person 1: a past job that ended in January 2026 and the current one from February 2026. Person 2: a current
-- job known only to its year, 2025. Person 3 has no facts until the restamp below.
insert into app.person_career_facts (person_id, profile_snapshot_id, provider, profile_schema_version,
  rule_version, figures_as_of, build_status, stint_count, employer_count) values
  (pg_temp.tid(21), pg_temp.tid(9300), 'crust', 4, 1, '2026-03-01', 'built', 2, 2),
  (pg_temp.tid(22), pg_temp.tid(9301), 'crust', 4, 1, '2026-03-01', 'built', 1, 1);
insert into app.person_employment_stints (id, person_id, ordinal, source, source_index, provider,
  provider_company_id, market_company_id, link_status, link_kind, function_key, seniority_min,
  seniority_max, start_month, start_precision, end_month, end_precision, is_current,
  employer_span_ordinal, title_ordinal, span_is_current) values
  (pg_temp.tid(5101), pg_temp.tid(21), 1, 'past', 0, 'crust', '1001', pg_temp.tid(5900), 'linked', 'crust_id',
   'engineering', 'mid', 'mid', '2024-03-01', 'month', '2026-01-01', 'month', false, 1, 1, false),
  (pg_temp.tid(5102), pg_temp.tid(21), 2, 'current', 0, 'exa', 'exa-acme', null, 'unlinked', null,
   'sales', 'senior', 'senior', '2026-02-01', 'month', null, null, true, 2, 1, true),
  (pg_temp.tid(5103), pg_temp.tid(22), 1, 'current', 0, 'crust', '2002', null, 'unlinked', null,
   'product', 'lead', 'lead', '2025-01-01', 'year', null, null, true, 1, 1, true);

-- Autonomous path, Role 1: two targets, two searches, three results, five judgements, four decisions.
insert into app.autonomous_sourcing_target_companies (id, role_id, name, source_group, source_text,
  source_key, mentioned_in_role_brain_version_id) values
  (pg_temp.tid(31), pg_temp.tid(11), 'Outcome Target One', 'mentioned', 'Outcome Target One',
   pg_catalog.repeat('a', 64), pg_temp.tid(9400)),
  (pg_temp.tid(32), pg_temp.tid(11), 'Outcome Target Two', 'recommended', null, null, null);
insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id, persona_version_id,
  market_signal_kinds) values
  (pg_temp.tid(41), pg_temp.tid(11), pg_temp.tid(9500), pg_temp.tid(31), pg_temp.tid(9501),
   array['layoffs', 'rto_mandate']),
  (pg_temp.tid(42), pg_temp.tid(11), pg_temp.tid(9500), pg_temp.tid(32), pg_temp.tid(9502), null);
insert into app.autonomous_sourcing_results (id, role_id, person_id, first_cycle_id, search_id,
  target_company_id, reject_sample, status) values
  (pg_temp.tid(51), pg_temp.tid(11), pg_temp.tid(21), pg_temp.tid(9500), pg_temp.tid(41), pg_temp.tid(31), false, 'approved'),
  (pg_temp.tid(52), pg_temp.tid(11), pg_temp.tid(22), pg_temp.tid(9500), pg_temp.tid(42), pg_temp.tid(32), true, 'rejected'),
  (pg_temp.tid(53), pg_temp.tid(11), pg_temp.tid(23), pg_temp.tid(9500), pg_temp.tid(42), pg_temp.tid(32), false, 'approved');
insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id, attempt, status,
  verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason, invalid_reason,
  prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version, created_at) values
  (pg_temp.tid(61), pg_temp.tid(11), pg_temp.tid(51), pg_temp.tid(9601), pg_temp.tid(9700), 1, 'judged',
   'maybe', 'maybe', '[]', '[]', 'PRIVATE_REASON', null, pg_temp.tid(9800), pg_temp.tid(9400),
   pg_temp.tid(9300), 1, '2025-06-10T10:00:00Z'),
  (pg_temp.tid(62), pg_temp.tid(11), pg_temp.tid(51), pg_temp.tid(9602), pg_temp.tid(9701), 1, 'judged',
   'strong', 'strong', pg_temp.reading(), '[]', 'PRIVATE_REASON', null, pg_temp.tid(9800), pg_temp.tid(9400),
   pg_temp.tid(9300), 1, '2026-03-15T10:00:00Z'),
  (pg_temp.tid(63), pg_temp.tid(11), pg_temp.tid(51), pg_temp.tid(9603), pg_temp.tid(9702), 1, 'invalid',
   null, null, null, null, 'PRIVATE_REASON', 'output_invalid', pg_temp.tid(9800), pg_temp.tid(9400),
   pg_temp.tid(9300), 1, '2026-03-16T10:00:00Z'),
  (pg_temp.tid(64), pg_temp.tid(11), pg_temp.tid(52), pg_temp.tid(9601), pg_temp.tid(9700), 1, 'judged',
   'no', 'no', '[]', '[]', 'PRIVATE_REASON', null, pg_temp.tid(9800), pg_temp.tid(9400),
   pg_temp.tid(9301), 1, '2025-11-20T10:00:00Z'),
  (pg_temp.tid(65), pg_temp.tid(11), pg_temp.tid(53), pg_temp.tid(9601), pg_temp.tid(9700), 1, 'judged',
   'strong', 'strong', pg_temp.reading(), '[]', 'PRIVATE_REASON', null, pg_temp.tid(9800), pg_temp.tid(9400),
   pg_temp.tid(9302), 1, '2026-02-01T10:00:00Z');
insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id, cycle_id, decision,
  quick_picks, note, judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
  decided_by_member_id, decided_at, judgement_id) values
  (pg_temp.tid(71), pg_temp.tid(11), pg_temp.tid(51), pg_temp.tid(21), pg_temp.tid(9500), 'rejected',
   array['wrong_level', 'other'], 'PRIVATE_NOTE', 'maybe', false, null, null, pg_temp.tid(9200),
   '2026-03-01T10:00:00Z', pg_temp.tid(62)),
  (pg_temp.tid(72), pg_temp.tid(11), pg_temp.tid(51), pg_temp.tid(21), pg_temp.tid(9500), 'approved',
   array['great_fit'], 'PRIVATE_NOTE', 'maybe', false, pg_temp.tid(71), pg_temp.tid(81), pg_temp.tid(9200),
   '2026-03-02T10:00:00Z', pg_temp.tid(62)),
  (pg_temp.tid(73), pg_temp.tid(11), pg_temp.tid(53), pg_temp.tid(23), pg_temp.tid(9500), 'approved',
   array[]::text[], null, 'strong', false, null, pg_temp.tid(82), pg_temp.tid(9200),
   '2026-03-03T10:00:00Z', pg_temp.tid(65)),
  (pg_temp.tid(74), pg_temp.tid(11), pg_temp.tid(52), pg_temp.tid(22), pg_temp.tid(9500), 'rejected',
   array['job_hopper'], 'PRIVATE_NOTE', 'no', true, null, null, pg_temp.tid(9200),
   '2026-03-04T10:00:00Z', pg_temp.tid(64));

-- Candidacies of both origins and the states they walk through.
insert into app.candidacies (id, role_id, person_id, current_pipeline_state, current_state_event_id,
  surfaced_at, origin) values
  (pg_temp.tid(81), pg_temp.tid(11), pg_temp.tid(21), 'hired', pg_temp.tid(9900), '2026-03-02T10:00:00Z',
   'autonomous_sourcing'),
  (pg_temp.tid(82), pg_temp.tid(11), pg_temp.tid(23), 'cpl_approved', pg_temp.tid(9900),
   '2026-03-03T10:00:00Z', 'autonomous_sourcing'),
  (pg_temp.tid(83), pg_temp.tid(11), pg_temp.tid(24), 'offer_declined', pg_temp.tid(9900),
   '2026-03-18T10:00:00Z', 'sourcing'),
  (pg_temp.tid(84), pg_temp.tid(11), pg_temp.tid(25), 'rejected_by_client', pg_temp.tid(9900),
   '2026-03-18T10:00:00Z', 'sourcing'),
  (pg_temp.tid(85), pg_temp.tid(12), pg_temp.tid(24), 'replied', pg_temp.tid(9900),
   '2026-03-20T10:00:00Z', 'sourcing'),
  (pg_temp.tid(86), pg_temp.tid(12), pg_temp.tid(25), 'replied', pg_temp.tid(9900),
   '2026-03-20T10:00:00Z', 'sourcing'),
  (pg_temp.tid(87), pg_temp.tid(12), pg_temp.tid(23), 'published', pg_temp.tid(9900),
   '2026-03-21T10:00:00Z', 'sourcing'),
  (pg_temp.tid(88), pg_temp.tid(13), pg_temp.tid(21), 'surfaced', pg_temp.tid(9900),
   '2026-03-22T10:00:00Z', 'sourcing');
insert into app.candidate_state_events (id, candidacy_id, sequence_number, role_id, company_id, from_state,
  to_state, actor_kind, source_type, reason, occurred_at)
select pg_temp.tid(200 + state_row.n), pg_temp.tid(81), state_row.n, pg_temp.tid(11), pg_temp.tid(1),
  case when state_row.n = 1 then null else 'surfaced'::app.candidate_pipeline_state end,
  state_row.to_state::app.candidate_pipeline_state, 'system', 'pgtap-372', 'PRIVATE_REASON',
  '2026-03-02T10:00:00Z'::timestamptz + state_row.n * interval '1 day'
from (values (1, 'surfaced'), (2, 'cpl_approved'), (3, 'published'), (4, 'in_sequence'), (5, 'replied'),
  (6, 'submitted'), (7, 'client_approved'), (8, 'introduced'), (9, 'scheduled'), (10, 'interviewing'),
  (11, 'offer'), (12, 'hired')) as state_row (n, to_state);
insert into app.candidate_state_events (id, candidacy_id, sequence_number, role_id, company_id, from_state,
  to_state, actor_kind, source_type, reason, occurred_at) values
  (pg_temp.tid(231), pg_temp.tid(83), 1, pg_temp.tid(11), pg_temp.tid(1), null, 'surfaced', 'system',
   'pgtap-372', null, '2026-03-18T10:00:00Z'),
  (pg_temp.tid(232), pg_temp.tid(83), 2, pg_temp.tid(11), pg_temp.tid(1), 'surfaced', 'offer_declined', 'system',
   'pgtap-372', 'PRIVATE_REASON', '2026-03-20T10:00:00Z'),
  (pg_temp.tid(233), pg_temp.tid(84), 1, pg_temp.tid(11), pg_temp.tid(1), null, 'surfaced', 'system',
   'pgtap-372', null, '2026-03-18T10:00:00Z'),
  (pg_temp.tid(234), pg_temp.tid(84), 2, pg_temp.tid(11), pg_temp.tid(1), 'surfaced', 'rejected_by_client', 'system',
   'pgtap-372', 'PRIVATE_REASON', '2026-03-21T10:00:00Z'),
  (pg_temp.tid(236), pg_temp.tid(87), 1, pg_temp.tid(12), pg_temp.tid(2), null, 'surfaced', 'system',
   'pgtap-372', null, '2026-03-21T11:00:00Z'),
  (pg_temp.tid(235), pg_temp.tid(87), 2, pg_temp.tid(12), pg_temp.tid(2), 'surfaced', 'published', 'system',
   'pgtap-372', null, '2026-03-24T10:00:00Z');

-- Chat path, Role 2 (and one result of Role 3): a provider run, an import run, a run still running.
insert into app.sourcing_runs (id, role_id, run_number, source, source_import_id, strategy_version_id,
  strategy_id, role_brain_version_id, requested_by_member_id, status, started_at, completed_at, job_run_id,
  correlation_id, cost_cap_micro_usd, query_variant_cap) values
  (pg_temp.tid(101), pg_temp.tid(12), 1, 'exa_search', null, pg_temp.tid(9100), pg_temp.tid(9101),
   pg_temp.tid(9102), pg_temp.tid(9200), 'completed', '2026-03-20T09:00:00Z', '2026-03-20T10:00:00Z',
   pg_temp.tid(9103), pg_temp.tid(9104), 1000000, 5),
  (pg_temp.tid(102), pg_temp.tid(12), 2, 'candidate_csv', pg_temp.tid(9105), pg_temp.tid(9100),
   pg_temp.tid(9101), pg_temp.tid(9102), pg_temp.tid(9200), 'completed', '2026-03-21T09:00:00Z',
   '2026-03-21T10:00:00Z', pg_temp.tid(9106), pg_temp.tid(9107), null, null),
  (pg_temp.tid(103), pg_temp.tid(12), 3, 'crust_search', null, pg_temp.tid(9100), pg_temp.tid(9101),
   pg_temp.tid(9102), pg_temp.tid(9200), 'running', '2026-03-22T09:00:00Z', null, pg_temp.tid(9108),
   pg_temp.tid(9109), null, null),
  (pg_temp.tid(104), pg_temp.tid(13), 1, 'exa_search', null, pg_temp.tid(9110), pg_temp.tid(9111),
   pg_temp.tid(9112), pg_temp.tid(9200), 'completed', '2026-03-22T09:00:00Z', '2026-03-22T10:00:00Z',
   pg_temp.tid(9113), pg_temp.tid(9114), 1000000, 5);
insert into app.sourcing_run_results (id, sourcing_run_id, role_id, strategy_version_id, person_id,
  candidacy_id, profile_snapshot_id, provider_rank, is_net_new, eligibility, exclusion_reason,
  review_disposition, match_rank, signal_scores_json, band, code_checklist_evidence_json) values
  (pg_temp.tid(111), pg_temp.tid(101), pg_temp.tid(12), pg_temp.tid(9100), pg_temp.tid(24), pg_temp.tid(85),
   pg_temp.tid(9303), 1, true, 'eligible', null, 'pending', 1, '{}', 'match', null),
  (pg_temp.tid(112), pg_temp.tid(101), pg_temp.tid(12), pg_temp.tid(9100), pg_temp.tid(25), pg_temp.tid(86),
   pg_temp.tid(9304), 2, true, 'eligible', null, 'pending', 2, '{}', 'near_miss', null),
  (pg_temp.tid(113), pg_temp.tid(101), pg_temp.tid(12), pg_temp.tid(9100), pg_temp.tid(26), null,
   pg_temp.tid(9305), 3, false, 'filtered', 'checklist_hidden', 'not_reviewable', null, '{}', 'hidden',
   null),
  (pg_temp.tid(114), pg_temp.tid(101), pg_temp.tid(12), pg_temp.tid(9100), pg_temp.tid(23), null,
   pg_temp.tid(9306), 4, true, 'awaiting_judgement', null, 'not_reviewable', 3, '{}', 'match', '{}'),
  (pg_temp.tid(115), pg_temp.tid(102), pg_temp.tid(12), pg_temp.tid(9100), pg_temp.tid(24), pg_temp.tid(85),
   pg_temp.tid(9303), 1, true, 'eligible', null, 'pending', 1, '{}', 'match', null),
  (pg_temp.tid(116), pg_temp.tid(102), pg_temp.tid(12), pg_temp.tid(9100), pg_temp.tid(23), pg_temp.tid(87),
   pg_temp.tid(9306), 2, true, 'eligible', null, 'pending', 2, '{}', 'near_miss', null),
  (pg_temp.tid(117), pg_temp.tid(103), pg_temp.tid(12), pg_temp.tid(9100), pg_temp.tid(24), pg_temp.tid(85),
   pg_temp.tid(9303), 1, true, 'eligible', null, 'pending', 1, '{}', 'match', null),
  (pg_temp.tid(118), pg_temp.tid(102), pg_temp.tid(12), pg_temp.tid(9100), pg_temp.tid(26), pg_temp.tid(85),
   pg_temp.tid(9305), 3, true, 'eligible', null, 'pending', 3, '{}', null, null),
  (pg_temp.tid(119), pg_temp.tid(104), pg_temp.tid(13), pg_temp.tid(9110), pg_temp.tid(21), pg_temp.tid(88),
   pg_temp.tid(9300), 1, true, 'eligible', null, 'pending', 1, '{}', 'match', null);

-- Feedback and the review actions that point at it. Every free text holds the sentinel.
insert into app.feedback_events (id, company_id, role_id, candidacy_id, kind, reason_code, reason_text,
  structured_feedback_json, actor_kind, actor_member_id, actor_person_id, occurred_at, source_type, source_id)
values
  (pg_temp.tid(121), pg_temp.tid(2), pg_temp.tid(12), pg_temp.tid(85), 'cpl_rejection', 'too_senior',
   'PRIVATE_TEXT', pg_catalog.jsonb_build_object('schemaVersion', 2, 'sourceKind', 'standard',
     'sourceCode', 'too_senior', 'sourceCatalogVersion', 1, 'sourceItemId', null, 'sourceVersionId', null,
     'sourceStableKey', null, 'sourceText', 'PRIVATE_TEXT', 'note', 'PRIVATE_NOTE',
     'reasons', pg_catalog.jsonb_build_array(
       pg_catalog.jsonb_build_object('kind', 'standard', 'code', 'too_senior', 'catalogVersion', 1,
         'itemId', null, 'versionId', null, 'stableKey', null, 'text', 'PRIVATE_LABEL'),
       pg_catalog.jsonb_build_object('kind', 'brain', 'code', null, 'catalogVersion', null,
         'itemId', pg_temp.tid(9201)::text, 'versionId', pg_temp.tid(9202)::text, 'stableKey', 'k',
         'text', 'PRIVATE_LABEL'))),
   'member', pg_temp.tid(9200), null, '2026-03-22T10:00:00Z', 'review_action', pg_temp.tid(171)),
  (pg_temp.tid(122), pg_temp.tid(2), pg_temp.tid(12), pg_temp.tid(85), 'cpl_approval', 'strong_trajectory',
   'PRIVATE_TEXT', pg_catalog.jsonb_build_object('schemaVersion', 2, 'sourceKind', 'approval',
     'sourceCatalogVersion', 2, 'tags', pg_catalog.jsonb_build_array('strong_trajectory', 'great_company'),
     'sourceText', 'PRIVATE_TEXT', 'note', null),
   'member', pg_temp.tid(9200), null, '2026-03-23T10:00:00Z', 'review_action', pg_temp.tid(172)),
  (pg_temp.tid(123), pg_temp.tid(2), pg_temp.tid(12), pg_temp.tid(86), 'cpl_rejection', 'too_junior',
   'PRIVATE_TEXT', pg_catalog.jsonb_build_object('schemaVersion', 1, 'sourceKind', 'standard',
     'sourceCode', 'too_junior', 'sourceText', 'PRIVATE_TEXT', 'note', 'PRIVATE_NOTE'),
   'member', pg_temp.tid(9200), null, '2026-03-24T10:00:00Z', 'review_action', pg_temp.tid(173)),
  (pg_temp.tid(124), pg_temp.tid(2), pg_temp.tid(12), pg_temp.tid(87), 'cpl_rejection', null,
   'PRIVATE_CUSTOM', pg_catalog.jsonb_build_object('schemaVersion', 2, 'sourceKind', 'custom',
     'sourceCode', null, 'sourceCatalogVersion', null, 'sourceItemId', null, 'sourceVersionId', null,
     'sourceStableKey', null, 'sourceText', 'PRIVATE_CUSTOM', 'note', null, 'reasons', '[]'::jsonb),
   'member', pg_temp.tid(9200), null, '2026-03-25T10:00:00Z', 'review_action', pg_temp.tid(174)),
  (pg_temp.tid(125), pg_temp.tid(2), pg_temp.tid(12), pg_temp.tid(85), 'triage_decline', 'too_senior',
   'PRIVATE_TEXT', pg_catalog.jsonb_build_object('schemaVersion', 1,
     'chips', pg_catalog.jsonb_build_array('too_senior', pg_temp.tid(9203)::text, 'has a space', 5),
     'standardChips', '["too_senior"]'::jsonb, 'antiPatternItemIds', '[]'::jsonb),
   'member', pg_temp.tid(9200), null, '2026-03-29T10:00:00Z', 'reply', pg_temp.tid(131)),
  (pg_temp.tid(126), pg_temp.tid(2), pg_temp.tid(12), pg_temp.tid(85), 'candidate_not_interested', null,
   'PRIVATE_TEXT', pg_catalog.jsonb_build_object('schemaVersion', 1,
     'chips', pg_catalog.jsonb_build_array('not_looking')),
   'person', null, pg_temp.tid(24), '2026-03-30T10:00:00Z', 'reply', pg_temp.tid(131)),
  (pg_temp.tid(127), pg_temp.tid(2), pg_temp.tid(12), pg_temp.tid(86), 'triage_decline', null,
   'PRIVATE_TEXT', pg_catalog.jsonb_build_object('schemaVersion', 1),
   'member', pg_temp.tid(9200), null, '2026-03-31T10:00:00Z', 'reply', pg_temp.tid(132)),
  (pg_temp.tid(128), pg_temp.tid(2), pg_temp.tid(12), pg_temp.tid(85), 'client_pass', null,
   'PRIVATE_TEXT', pg_catalog.jsonb_build_object('schemaVersion', 1,
     'reasonCodes', pg_catalog.jsonb_build_array('already_known', 'brain:' || pg_temp.tid(9204)::text,
       'not a code'),
     'reasonLabels', pg_catalog.jsonb_build_array('PRIVATE_LABEL')),
   'system', null, null, '2026-04-01T10:00:00Z', 'submission', pg_temp.tid(151));
insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action, actor_member_id,
  feedback_event_id, occurred_at, recorded_at, supersedes_review_action_id) values
  (pg_temp.tid(171), pg_temp.tid(111), pg_temp.tid(85), 'reject', pg_temp.tid(9200), pg_temp.tid(121),
   '2026-03-22T10:00:00Z', '2026-03-22T10:00:00Z', null),
  (pg_temp.tid(172), pg_temp.tid(111), pg_temp.tid(85), 'approve', pg_temp.tid(9200), pg_temp.tid(122),
   '2026-03-23T10:00:00Z', '2026-03-23T10:00:00Z', pg_temp.tid(171)),
  (pg_temp.tid(173), pg_temp.tid(112), pg_temp.tid(86), 'reject', pg_temp.tid(9200), pg_temp.tid(123),
   '2026-03-24T10:00:00Z', '2026-03-24T10:00:00Z', null),
  (pg_temp.tid(174), pg_temp.tid(116), pg_temp.tid(87), 'reject', pg_temp.tid(9200), pg_temp.tid(124),
   '2026-03-25T10:00:00Z', '2026-03-25T10:00:00Z', null),
  (pg_temp.tid(175), pg_temp.tid(115), pg_temp.tid(85), 'approve', pg_temp.tid(9200), null,
   '2026-03-26T10:00:00Z', '2026-03-26T10:00:00Z', null),
  (pg_temp.tid(176), pg_temp.tid(111), pg_temp.tid(85), 'skip', pg_temp.tid(9200), null,
   '2026-03-19T10:00:00Z', '2026-03-19T10:00:00Z', null);

-- Replies: the first is linked to a candidacy and labelled twice, the second has no candidacy yet.
insert into app.messages (id, conversation_id, company_id, role_id, candidacy_id, person_id, channel,
  direction, sender_actor_kind, sender_person_id, subject, body_text, provider_connection_id,
  delivery_status, occurred_at) values
  (pg_temp.tid(131), pg_temp.tid(9400), pg_temp.tid(2), pg_temp.tid(12), pg_temp.tid(85), pg_temp.tid(24),
   'email', 'inbound', 'person', pg_temp.tid(24), 'PRIVATE_SUBJECT', 'PRIVATE_BODY', pg_temp.tid(9401),
   'received', '2026-03-27T09:00:00Z'),
  (pg_temp.tid(132), pg_temp.tid(9402), null, null, null, null,
   'email', 'inbound', 'person', pg_temp.tid(25), 'PRIVATE_SUBJECT', 'PRIVATE_BODY', pg_temp.tid(9401),
   'received', '2026-03-27T09:00:00Z');
insert into app.reply_label_events (id, reply_message_id, from_label, to_label, source, ai_run_id, member_id,
  reason, occurred_at) values
  (pg_temp.tid(141), pg_temp.tid(131), null, 'interested', 'member', null, pg_temp.tid(9200),
   'PRIVATE_REASON', '2026-03-27T10:00:00Z'),
  (pg_temp.tid(142), pg_temp.tid(131), 'interested', 'other', 'member', null, pg_temp.tid(9200),
   'PRIVATE_REASON', '2026-03-28T10:00:00Z'),
  (pg_temp.tid(143), pg_temp.tid(132), null, 'interested', 'member', null, pg_temp.tid(9200), null,
   '2026-03-28T10:00:00Z');

-- Client decisions: a pass with its reasons, an approval, a bypass, and two corrections of the pass.
insert into app.submissions (id, candidacy_id, attempt_number, role_id, company_id, review_mode,
  role_brain_version_id, note_text, submitted_by_member_id, post_requested_at) values
  (pg_temp.tid(151), pg_temp.tid(85), 1, pg_temp.tid(12), pg_temp.tid(2), 'required', pg_temp.tid(9102),
   'PRIVATE_NOTE', pg_temp.tid(9200), '2026-03-31T10:00:00Z'),
  (pg_temp.tid(152), pg_temp.tid(86), 1, pg_temp.tid(12), pg_temp.tid(2), 'required', pg_temp.tid(9102),
   'PRIVATE_NOTE', pg_temp.tid(9200), '2026-03-31T10:00:00Z'),
  (pg_temp.tid(153), pg_temp.tid(87), 1, pg_temp.tid(12), pg_temp.tid(2), 'bypassed', pg_temp.tid(9102),
   'PRIVATE_NOTE', pg_temp.tid(9200), '2026-03-31T10:00:00Z');
insert into app.submission_decisions (id, submission_id, decision, decision_source, note_text,
  feedback_event_id, actor_kind, external_actor_id, occurred_at) values
  (pg_temp.tid(161), pg_temp.tid(151), 'pass', 'client', 'PRIVATE_NOTE', pg_temp.tid(128), 'external_user',
   pg_temp.tid(9205), '2026-04-01T10:00:00Z'),
  (pg_temp.tid(162), pg_temp.tid(152), 'approve', 'client', 'PRIVATE_NOTE', null, 'external_user',
   pg_temp.tid(9205), '2026-04-02T10:00:00Z');
insert into app.submission_decisions (id, submission_id, decision, decision_source, note_text,
  feedback_event_id, actor_kind, occurred_at) values
  (pg_temp.tid(163), pg_temp.tid(153), 'bypass', 'system_bypass', 'PRIVATE_NOTE', null, 'system',
   '2026-04-02T10:00:00Z');
insert into app.submission_decision_corrections (id, submission_id, original_decision_id, role_id,
  company_id, decision, note_text, actor_member_id, submission_lock_version, occurred_at, idempotency_key,
  request_hash, correlation_id) values
  (pg_temp.tid(171 + 100), pg_temp.tid(151), pg_temp.tid(161), pg_temp.tid(12), pg_temp.tid(2), 'approve',
   'PRIVATE_NOTE', pg_temp.tid(9200), 3, '2026-04-03T10:00:00Z', pg_temp.tid(9206),
   pg_catalog.repeat('a', 64), pg_temp.tid(9207)),
  (pg_temp.tid(172 + 100), pg_temp.tid(151), pg_temp.tid(161), pg_temp.tid(12), pg_temp.tid(2), 'pass',
   'PRIVATE_NOTE', pg_temp.tid(9200), 5, '2026-04-04T10:00:00Z', pg_temp.tid(9208),
   pg_catalog.repeat('b', 64), pg_temp.tid(9209));

reset role;
set local session_replication_role = origin;
set local role postgres;

-- ---------------------------------------------------------------------------
-- The table checks, each refused with the constraint that holds it
-- ---------------------------------------------------------------------------

select is(pg_temp.ev(), 'ok', 'the base event is a valid event');
select is(pg_temp.ev('{"source_kind": "nope"}'), 'outcome_events_shape_check',
  'an unknown source kind has no shape');
select is(pg_temp.ev('{"projection_version": 2}'), 'outcome_events_projection_version_check',
  'only projection version 1 exists');
select is(pg_temp.ev('{"person_id": null}'), 'outcome_events_person_detached_check',
  'no person without a detach time is refused');
select is(pg_temp.ev('{"person_detached_at": "2026-03-23T10:00:00Z"}'),
  'outcome_events_person_detached_check', 'a person with a detach time is refused');
select is(pg_temp.ev('{"person_id": null, "person_detached_at": "2026-03-23T10:00:00Z"}'), 'ok',
  'a detached person is a valid event');
select is(pg_temp.ev('{"source_kind": "autonomous_judgement", "outcome": "approved", "reason_list": null,
  "reason_codes": []}'), 'outcome_events_shape_check', 'a stage and outcome a source cannot produce is refused');
select is(pg_temp.ev('{"reason_list": "nope"}'), 'outcome_events_reason_list_check',
  'an unknown reason list is refused');
select is(pg_temp.ev('{"reason_list": "candidate_review_rejection"}'), 'outcome_events_shape_check',
  'a list another outcome owns is refused');
select is(pg_temp.ev('{"reason_codes": ["has space"]}'), 'outcome_events_reason_codes_check',
  'a code with a space is refused');
select is(pg_temp.ev('{"reason_codes": [""]}'), 'outcome_events_reason_codes_check',
  'an empty code is refused');
select is(pg_temp.ev(pg_catalog.jsonb_build_object('reason_codes',
  (select pg_catalog.jsonb_agg('c' || n) from pg_catalog.generate_series(1, 51) as n))),
  'outcome_events_reason_codes_check', 'more than fifty codes are refused');
select is(pg_temp.ev('{"reason_list": null}'), 'outcome_events_reason_codes_check',
  'codes without a list are refused');
select is(pg_temp.ev('{"employer_function": null}'), 'outcome_events_employer_shape_check',
  'a known employer without a function is refused');
select is(pg_temp.ev('{"employer_function": "nope"}'), 'outcome_events_employer_function_check',
  'an unknown function is refused');
select is(pg_temp.ev('{"employer_provider": "other"}'), 'outcome_events_employer_provider_check',
  'an unknown provider is refused');
select is(pg_temp.ev('{"employer_provider_company_id": ""}'), 'outcome_events_employer_provider_company_check',
  'an empty provider company id is refused');
select is(pg_temp.ev('{"employer_seniority_max": null}'), 'outcome_events_employer_seniority_check',
  'a seniority range with one end is refused');
select is(pg_temp.ev('{"employer_status": "no_covering_stint"}'), 'outcome_events_employer_shape_check',
  'an unknown employer carrying a stint is refused');
select is(pg_temp.ev('{"employer_status": "no_career_facts", "employer_provider": null,
  "employer_provider_company_id": null, "employer_function": null, "employer_seniority_min": null,
  "employer_seniority_max": null}'), 'ok', 'an unknown employer with no stint is valid');
select is(pg_temp.ev('{"found_path": "elsewhere"}'), 'outcome_events_found_path_check',
  'an unknown found path is refused');
select is(pg_temp.ev('{"found_path": "unknown"}'), 'outcome_events_found_shape_check',
  'an unknown path carrying a chat result is refused');
select is(pg_temp.ev('{"found_autonomous_result_id": "00000000-0000-4000-8000-000003729999"}'),
  'outcome_events_found_shape_check', 'a chat path carrying an autonomous result is refused');
select is(pg_temp.ev('{"found_path": "autonomous_search"}'), 'outcome_events_found_shape_check',
  'an autonomous path with no result and search is refused');
select is(pg_temp.ev('{"found_path": "unknown", "found_sourcing_run_result_id": null,
  "found_sourcing_run_id": null, "found_strategy_version_id": null}'), 'ok',
  'an unknown path with no link is valid');
select is(pg_temp.ev(pg_catalog.jsonb_build_object('found_path', 'autonomous_search',
  'found_autonomous_result_id', pg_temp.tid(51), 'found_search_id', pg_temp.tid(41),
  'found_sourcing_run_result_id', null, 'found_sourcing_run_id', null, 'found_strategy_version_id', null,
  'found_source_group', 'nope')), 'outcome_events_found_source_group_check',
  'an unknown source group is refused');
select is(pg_temp.ev(pg_catalog.jsonb_build_object('found_market_signal_kinds',
  (select pg_catalog.jsonb_agg('layoffs'::text) from pg_catalog.generate_series(1, 51)))),
  'outcome_events_found_market_kinds_check', 'more than fifty market signal kinds are refused');
select is(pg_temp.ev('{"shown_as_reject_sample": true}'), 'outcome_events_reject_sample_check',
  'a reject sample flag on a chat event is refused');
select is(pg_temp.ev('{"training_use": "maybe"}'), 'outcome_events_training_use_check',
  'an unknown training use is refused');
select is(pg_temp.ev('{"supersedes_source_kind": "chat_review_action"}'), 'outcome_events_supersedes_pair_check',
  'a supersede kind without an id is refused');
select is(pg_temp.ev('{"supersedes_source_kind": "nope", "supersedes_source_id":
  "00000000-0000-4000-8000-000003729999"}'), 'outcome_events_supersedes_kind_check',
  'an unknown supersede kind is refused');
select is(pg_temp.ev('{"supersedes_source_kind": "chat_review_action", "supersedes_source_id":
  "00000000-0000-4000-8000-000003729001"}'), 'outcome_events_supersedes_self_check',
  'an event cannot supersede its own source row');
select is(pg_temp.ev('{"superseded_at": "2026-03-23T10:00:00Z"}'), 'outcome_events_superseded_pair_check',
  'a supersede time without a successor is refused');
select is(pg_temp.ev('{"superseded_by_event_id": "00000000-0000-4000-8000-000003729000",
  "superseded_at": "2026-03-23T10:00:00Z"}'), 'outcome_events_superseded_self_check',
  'an event cannot be superseded by itself');
select is(pg_temp.ev('{"role_id": "00000000-0000-4000-8000-000003729999"}'), 'ok',
  'a Role whose row is gone is still a valid event, because no foreign key locks it');
select is(pg_temp.ev('{"company_id": "00000000-0000-4000-8000-000003729999"}'), 'ok',
  'and so is a Company whose row is gone');
select is(pg_temp.ev('{"person_id": "00000000-0000-4000-8000-000003729999"}'), 'ok',
  'and a person whose row is gone');
select is(pg_temp.ev('{"superseded_by_event_id": "00000000-0000-4000-8000-000003729999",
  "superseded_at": "2026-03-23T10:00:00Z"}'), 'outcome_events_superseded_by_fkey',
  'a successor must exist');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events$q$), '0',
  'every refused or undone insert left nothing behind');
select is(pg_temp.q($q$select private.outcome_event_rejection_codes(
  '{"schemaVersion": 2, "sourceKind": "custom", "reasons": []}', null)::text$q$), '{custom}',
  'a version 2 custom rejection is the one code custom');
select is(pg_temp.q($q$select private.outcome_event_rejection_codes(
  '{"schemaVersion": 1, "sourceKind": "custom", "sourceText": "PRIVATE_TEXT"}', null)::text$q$), '{custom}',
  'a version 1 custom rejection is the same code');
select is(pg_temp.q($q$select private.outcome_event_rejection_codes(
  '{"schemaVersion": 1, "sourceText": "PRIVATE_TEXT"}', 'custom')::text$q$), '{custom}',
  'and so is a version 1 snapshot whose reason code says custom');
select is(pg_temp.q($q$select private.outcome_event_rejection_codes(
  '{"schemaVersion": 1, "sourceKind": "standard"}', 'too_junior')::text$q$), '{too_junior}',
  'a version 1 standard rejection is still its code');
select is(pg_temp.q($q$select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
  where proc_row.proname = 'detach_person_from_outcome_events'
    and proc_row.prosrc ~ 'outcome_projection_cursors[^;]*for update'$q$), '1',
  'the erasure door takes the source cursor rows before it detaches');
select is(pg_temp.q($q$select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
  where proc_row.proname = 'project_outcome_events'
    and proc_row.prosrc like '%pg_advisory_xact_lock%'$q$), '1',
  'the projection door serializes the insert and the links of every walk');
select is(pg_temp.trap($q$insert into app.outcome_projection_cursors (source_kind) values ('nope')$q$),
  'outcome_projection_cursors_kind_check', 'an unknown walk has no cursor');
select is(pg_temp.trap($q$update app.outcome_projection_cursors set laps_completed = 1
  where source_kind = 'chat_run_result'$q$), 'outcome_projection_cursors_lap_check',
  'a completed lap needs its time');

-- ---------------------------------------------------------------------------
-- The doors refuse what they cannot serve
-- ---------------------------------------------------------------------------

select is(pg_temp.wj($q$select * from private.project_outcome_events('employer_restamp', 10)$q$) ->> 'outcome',
  'invalid_request', 'a restamp walk is not a source');
select is(pg_temp.wj($q$select * from private.project_outcome_events('nope', 10)$q$) ->> 'outcome',
  'invalid_request', 'an unknown source is refused');
select is(pg_temp.wj($q$select * from private.project_outcome_events(null, 10)$q$) ->> 'outcome',
  'invalid_request', 'no source is refused');
select is(pg_temp.wj($q$select * from private.project_outcome_events('chat_run_result', 0)$q$) ->> 'outcome',
  'invalid_request', 'a window of none is refused');
select is(pg_temp.wj($q$select * from private.project_outcome_events('chat_run_result', 2001)$q$) ->> 'outcome',
  'invalid_request', 'a window above the largest is refused');
select is(pg_temp.wj($q$select * from private.restamp_outcome_events('chat_run_result', 10)$q$) ->> 'outcome',
  'invalid_request', 'a source is not a restamp walk');
select is(pg_temp.wj($q$select * from private.restamp_outcome_events('employer_restamp', 5001)$q$) ->> 'outcome',
  'invalid_request', 'a restamp window above the largest is refused');

set local role provena_web;
select throws_ok($$select * from private.project_outcome_events('chat_run_result', 10)$$, '42501', null,
  'the web runtime cannot project');
select throws_ok($$select * from app.outcome_events$$, '42501', null,
  'the web runtime cannot read the events');
set local role provena_backup;
select throws_ok($$select * from private.restamp_outcome_events('employer_restamp', 10)$$, '42501', null,
  'the backup role cannot restamp');
set local role provena_worker;
select throws_ok($$select * from app.outcome_projection_cursors$$, '42501', null,
  'the worker cannot read the cursors');
select throws_ok($$select private.detach_person_from_outcome_events(null)$$, '42501', null,
  'the worker cannot detach a person');
set local role postgres;

-- ---------------------------------------------------------------------------
-- Every source projected: the rows, the stages and the count of each
-- ---------------------------------------------------------------------------

create temporary table ot_walks (kind text primary key, result jsonb) on commit drop;
grant select on ot_walks to public;
insert into ot_walks (kind, result) values
  ('autonomous_judgement', pg_temp.walk('autonomous_judgement', 2)),
  ('chat_run_result', pg_temp.walk('chat_run_result', 3)),
  ('autonomous_review_decision', pg_temp.walk('autonomous_review_decision', 2)),
  ('chat_review_action', pg_temp.walk('chat_review_action', 4)),
  ('candidate_state_event', pg_temp.walk('candidate_state_event', 5)),
  ('reply_label_event', pg_temp.walk('reply_label_event', 2)),
  ('triage_close_feedback', pg_temp.walk('triage_close_feedback', 10)),
  ('submission_decision', pg_temp.walk('submission_decision', 1)),
  ('submission_decision_correction', pg_temp.walk('submission_decision_correction', 100));

select is((select (result ->> 'projected')::integer from ot_walks where kind = 'autonomous_judgement'), 4,
  'the judged judgements are projected: three judged for two results and one more, not the invalid one');
select is((select (result ->> 'projected')::integer from ot_walks where kind = 'chat_run_result'), 6,
  'the settled results of finished runs are projected, hidden included, not the awaiting, legacy or running ones');
select is((select (result ->> 'projected')::integer from ot_walks where kind = 'autonomous_review_decision'), 4,
  'every autonomous review decision is projected');
select is((select (result ->> 'projected')::integer from ot_walks where kind = 'chat_review_action'), 5,
  'the approvals and rejections of the chat review are projected, not the skip');
select is((select (result ->> 'projected')::integer from ot_walks where kind = 'candidate_state_event'), 11,
  'the ten states the record keeps are projected, not the six that have a better source');
select is((select (result ->> 'projected')::integer from ot_walks where kind = 'reply_label_event'), 2,
  'the labels of a reply linked to a candidacy are projected, not the unlinked one');
select is((select (result ->> 'projected')::integer from ot_walks where kind = 'triage_close_feedback'), 3,
  'the triage declines and not-interested closes are projected');
select is((select (result ->> 'projected')::integer from ot_walks where kind = 'submission_decision'), 2,
  'the client approval and pass are projected, not the bypass');
select is((select (result ->> 'projected')::integer from ot_walks where kind = 'submission_decision_correction'), 2,
  'every correction is projected');
select is((select pg_catalog.count(*)::integer from ot_walks
  where (result ->> 'windows')::integer >= 1 and (result ->> 'scanned')::integer >= (result ->> 'projected')::integer), 9,
  'each source was walked in windows that read at least what they projected');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_projection_cursors
  where source_kind in (select kind from ot_walks) and after_id is null and laps_completed = 1
    and last_lap_completed_at is not null$q$), '9',
  'each walk completed one lap and its cursor is back at the start');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_projection_cursors as cursor_row
  join ot_walks as walk_row on walk_row.kind = cursor_row.source_kind
  where cursor_row.projected_total = (walk_row.result ->> 'projected')::bigint
    and cursor_row.scanned_total = (walk_row.result ->> 'scanned')::bigint$q$), '9',
  'the cursor counts what the walk read and projected');

select is(pg_temp.q($q$select pg_catalog.string_agg(stage_row.stage || ':' || stage_row.n, ',' order by stage_row.stage)
  from (select event_row.stage, pg_catalog.count(*) as n from app.outcome_events as event_row
    where event_row.role_id in (pg_temp.tid(11), pg_temp.tid(12), pg_temp.tid(13))
    group by event_row.stage) as stage_row$q$),
  'client_decided:4,contacted:3,cpl_reviewed:9,hired:1,interviewing:1,introduced:1,judged:10,offer:1,offer_declined:1,rejected_by_client:1,replied:2,scheduled:1,submitted:1,triage_closed:3',
  'the events per stage equal the eligible source rows, and all fourteen stages are there');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.role_id in (pg_temp.tid(11), pg_temp.tid(12), pg_temp.tid(13))$q$), '39',
  'there is one event for each eligible source row');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.source_id in (pg_temp.tid(63), pg_temp.tid(114), pg_temp.tid(117), pg_temp.tid(118),
    pg_temp.tid(176), pg_temp.tid(143), pg_temp.tid(163), pg_temp.tid(201), pg_temp.tid(202), pg_temp.tid(205),
    pg_temp.tid(207), pg_temp.tid(231), pg_temp.tid(233), pg_temp.tid(236))$q$), '0',
  'an invalid judgement, an awaiting, running and legacy result, a skip, an unlinked reply, a bypass and the six states with a better source have no event');

select is(pg_temp.q($q$select pg_catalog.string_agg(event_row.source_kind || ':' || event_row.stage || '/'
    || event_row.outcome, ' ' order by event_row.source_kind, event_row.occurred_at, event_row.outcome)
  from app.outcome_events as event_row where event_row.source_kind in ('autonomous_judgement', 'chat_run_result')$q$),
  'autonomous_judgement:judged/maybe autonomous_judgement:judged/no autonomous_judgement:judged/strong autonomous_judgement:judged/strong chat_run_result:judged/hidden chat_run_result:judged/match chat_run_result:judged/near_miss chat_run_result:judged/match chat_run_result:judged/near_miss chat_run_result:judged/match',
  'judgements and results are judged with the verdict or band as stored');
select is(pg_temp.q($q$select pg_catalog.string_agg(event_row.source_kind || ':' || event_row.stage || '/'
    || event_row.outcome || ':' || coalesce(event_row.reason_list, '-') || ':'
    || pg_catalog.array_to_string(event_row.reason_codes, '|'), ' ' order by event_row.source_kind, event_row.occurred_at)
  from app.outcome_events as event_row
  where event_row.source_kind in ('autonomous_review_decision', 'chat_review_action')$q$),
  'autonomous_review_decision:cpl_reviewed/rejected:autonomous_review_quick_picks:wrong_level|other autonomous_review_decision:cpl_reviewed/approved:autonomous_review_quick_picks:great_fit autonomous_review_decision:cpl_reviewed/approved:autonomous_review_quick_picks: autonomous_review_decision:cpl_reviewed/rejected:autonomous_review_quick_picks:job_hopper chat_review_action:cpl_reviewed/rejected:candidate_review_rejection:too_senior|role_brain_anti_pattern chat_review_action:cpl_reviewed/approved:candidate_review_approval:strong_trajectory|great_company chat_review_action:cpl_reviewed/rejected:candidate_review_rejection:too_junior chat_review_action:cpl_reviewed/rejected:candidate_review_rejection:custom chat_review_action:cpl_reviewed/approved:-:',
  'both review paths land as cpl_reviewed approved or rejected, each with its own list and its codes in order: a standard pick and a Brain pick, tags, a version 1 code, a custom reason as the one code custom, an approval with no feedback with no list');
select is(pg_temp.q($q$select pg_catalog.string_agg(event_row.source_kind || ':' || event_row.stage || '/'
    || event_row.outcome || ':' || coalesce(event_row.reason_list, '-') || ':'
    || pg_catalog.array_to_string(event_row.reason_codes, '|'), ' ' order by event_row.source_kind, event_row.occurred_at)
  from app.outcome_events as event_row
  where event_row.source_kind in ('triage_close_feedback', 'submission_decision', 'submission_decision_correction',
    'reply_label_event')$q$),
  format('reply_label_event:replied/interested:-: reply_label_event:replied/other:-: submission_decision:client_decided/passed:slack_client_pass_reasons:already_known|brain:%s submission_decision:client_decided/approved:-: submission_decision_correction:client_decided/approved:-: submission_decision_correction:client_decided/passed:-: triage_close_feedback:triage_closed/declined:triage_decline_chips:too_senior|%s triage_close_feedback:triage_closed/not_interested:triage_not_interested_chips:not_looking triage_close_feedback:triage_closed/declined:triage_decline_chips:',
    pg_temp.tid(9204), pg_temp.tid(9203)),
  'replies, triage closes and client decisions carry their codes as stored and a correction carries none');
select is(pg_temp.q($q$select pg_catalog.string_agg(walk_row.kind || ':' || (walk_row.result ->> 'dropped'), ' '
    order by walk_row.kind) from ot_walks as walk_row where (walk_row.result ->> 'dropped')::integer > 0$q$),
  'submission_decision:1 triage_close_feedback:2', 'a value that is not a code is dropped and counted');

-- ---------------------------------------------------------------------------
-- How the person was found, the employer and the consent at the time
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.concat_ws(' ', event_row.found_path, event_row.found_search_id::text,
    event_row.found_target_company_id::text, event_row.found_source_group,
    event_row.found_persona_version_id::text, event_row.found_market_signal_kinds::text,
    event_row.shown_as_reject_sample::text)
  from app.outcome_events as event_row where event_row.source_id = pg_temp.tid(61)$q$),
  format('autonomous_search %s %s mentioned %s {layoffs,rto_mandate} false', pg_temp.tid(41), pg_temp.tid(31),
    pg_temp.tid(9501)),
  'an autonomous event names the search, the target company, its source group, the persona and the market signals');
select is(pg_temp.q($q$select pg_catalog.concat_ws(' ', event_row.found_path, event_row.found_source_group,
    coalesce(event_row.found_market_signal_kinds::text, 'untracked'), event_row.shown_as_reject_sample::text)
  from app.outcome_events as event_row where event_row.source_id = pg_temp.tid(65)$q$),
  'autonomous_search recommended untracked false',
  'a search with no tracked company is recorded as untracked, and the group is the target''s');
select is(pg_temp.q($q$select event_row.shown_as_reject_sample::text from app.outcome_events as event_row
  where event_row.source_id = pg_temp.tid(64)$q$), 'true',
  'a judgement of a result drawn into the reject sample says so');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.shown_as_reject_sample is not null
    and event_row.source_kind not in ('autonomous_judgement', 'autonomous_review_decision')$q$), '0',
  'only the two autonomous sources carry the reject sample flag');
select is(pg_temp.q($q$select pg_catalog.concat_ws(' ', event_row.found_path, event_row.found_autonomous_result_id::text)
  from app.outcome_events as event_row where event_row.source_id = pg_temp.tid(212)$q$),
  format('autonomous_search %s', pg_temp.tid(51)),
  'a later stage of an autonomous candidacy finds its result through the approval that opened it');
select is(pg_temp.q($q$select pg_catalog.concat_ws(' ', event_row.found_path, event_row.found_sourcing_run_result_id::text,
    event_row.found_sourcing_run_id::text)
  from app.outcome_events as event_row where event_row.source_id = pg_temp.tid(172)$q$),
  format('chat_search %s %s', pg_temp.tid(111), pg_temp.tid(101)),
  'a chat review names the result, the run and, through the run, a search');
select is(pg_temp.q($q$select pg_catalog.concat_ws(' ', event_row.found_path, event_row.found_sourcing_run_result_id::text,
    event_row.found_sourcing_run_id::text)
  from app.outcome_events as event_row where event_row.source_id = pg_temp.tid(175)$q$),
  format('chat_import %s %s', pg_temp.tid(115), pg_temp.tid(102)),
  'a result of an import run is found by import');
select is(pg_temp.q($q$select event_row.found_path || ' ' || event_row.found_sourcing_run_result_id::text
  from app.outcome_events as event_row where event_row.source_id = pg_temp.tid(141)$q$),
  format('chat_search %s', pg_temp.tid(111)),
  'a reply finds its result through the approval of its candidacy');
select is(pg_temp.q($q$select event_row.found_path || ' ' || event_row.found_sourcing_run_result_id::text
  from app.outcome_events as event_row where event_row.source_id = pg_temp.tid(127)$q$),
  format('chat_search %s', pg_temp.tid(112)),
  'a candidacy with no approval is found through its earliest result');
select is(pg_temp.q($q$select event_row.found_path || ' ' || event_row.found_sourcing_run_result_id::text
  from app.outcome_events as event_row where event_row.source_id = pg_temp.tid(235)$q$),
  format('chat_import %s', pg_temp.tid(116)),
  'a state event of a candidacy that came from an import is found by import');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.source_id in (pg_temp.tid(232), pg_temp.tid(234))
    and event_row.found_path = 'unknown' and event_row.found_autonomous_result_id is null
    and event_row.found_search_id is null and event_row.found_sourcing_run_result_id is null
    and event_row.found_sourcing_run_id is null and event_row.found_strategy_version_id is null$q$), '2',
  'a candidacy no search reaches is recorded as unknown with every link missing');

select is(pg_temp.q($q$select pg_catalog.string_agg(event_row.employer_status || ':' || coalesce(event_row.employer_provider, '-')
    || ':' || coalesce(event_row.employer_provider_company_id, '-') || ':' || coalesce(event_row.employer_function, '-')
    || ':' || coalesce(event_row.employer_seniority_min, '-') || ':' || coalesce(event_row.employer_market_company_id::text, '-'),
    ' ' order by event_row.occurred_at)
  from app.outcome_events as event_row where event_row.source_id in (pg_temp.tid(61), pg_temp.tid(62),
    pg_temp.tid(64), pg_temp.tid(65), pg_temp.tid(74))$q$),
  format('known:crust:1001:engineering:mid:%s no_covering_stint:-:-:-:-:- no_career_facts:-:-:-:-:- known:crust:2002:product:lead:- known:exa:exa-acme:sales:senior:-',
    pg_temp.tid(5900)),
  'the employer is the job that covers the month of the event, with its linked company, and unknown stays unknown: a year-precision start does not cover the months before its December, and a person with no facts has none');
select is(pg_temp.q($q$select event_row.employer_status from app.outcome_events as event_row
  where event_row.source_id = pg_temp.tid(63)$q$), null,
  'the invalid judgement was never projected');

select is(pg_temp.q($q$select pg_catalog.string_agg(event_row.source_id::text || ':' || event_row.training_use, ' '
    order by event_row.source_id) from app.outcome_events as event_row
  where event_row.source_id in (pg_temp.tid(61), pg_temp.tid(62), pg_temp.tid(119), pg_temp.tid(172))$q$),
  format('%s:unknown %s:allowed %s:denied %s:unknown', pg_temp.tid(61), pg_temp.tid(62), pg_temp.tid(119),
    pg_temp.tid(172)),
  'the flag is the policy in force then: unknown before the first policy and with none, allowed after, denied for the denied Company');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where (event_row.training_use = 'allowed') is distinct from
    private.company_training_use_allowed_at(event_row.company_id, event_row.occurred_at)$q$), '0',
  'allowed is exactly what the existing consent helper answers for every event');

-- ---------------------------------------------------------------------------
-- Corrections link the older event to the newer, in either projection order
-- ---------------------------------------------------------------------------

select is(pg_temp.links(),
  'autonomous_judgement:maybe>autonomous_judgement:strong autonomous_review_decision:rejected>autonomous_review_decision:approved chat_review_action:rejected>chat_review_action:approved reply_label_event:interested>reply_label_event:other submission_decision:passed>submission_decision_correction:approved submission_decision_correction:approved>submission_decision_correction:passed triage_close_feedback:declined>triage_close_feedback:not_interested',
  'a re-judged result, a switched review, a changed label, a second triage close and the chain of a client decision and its two corrections each point at their successor');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.superseded_by_event_id is not null and event_row.superseded_at is not null
    and event_row.role_id in (pg_temp.tid(11), pg_temp.tid(12), pg_temp.tid(13))$q$), '7',
  'seven events are superseded and each has the time it was');
select is((select (result ->> 'superseded')::integer from ot_walks where kind = 'submission_decision_correction'), 2,
  'the corrections walk linked the decision and the first correction');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.superseded_by_event_id is null and event_row.source_id in (pg_temp.tid(161), pg_temp.tid(273),
    pg_temp.tid(272))$q$), '1', 'exactly one event of a chain is current');

-- ---------------------------------------------------------------------------
-- A second pass changes nothing, and the order of projection does not matter
-- ---------------------------------------------------------------------------

create temporary table ot_state (label text primary key, value text) on commit drop;
grant select on ot_state to public;
insert into ot_state values ('hash', pg_temp.hash_events()), ('links', pg_temp.links());
select is((select pg_catalog.sum((pg_temp.walk(kind.kind, 4) ->> 'projected')::integer)::integer
  from (select unnest(array['autonomous_judgement', 'chat_run_result', 'autonomous_review_decision',
    'chat_review_action', 'candidate_state_event', 'reply_label_event', 'triage_close_feedback',
    'submission_decision', 'submission_decision_correction']) as kind) as kind), 0,
  'a second pass of every source projects nothing');
select is(pg_temp.hash_events(), (select value from ot_state where label = 'hash'),
  'a second pass changes no row');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_projection_cursors
  where laps_completed = 2 and source_kind in (select kind from ot_walks)$q$), '9',
  'each second pass was one more lap');

select pg_temp.x($q$alter table app.outcome_events disable trigger outcome_events_protect$q$);
select pg_temp.x($q$delete from app.outcome_events$q$);
select pg_temp.x($q$alter table app.outcome_events enable trigger outcome_events_protect$q$);
select pg_temp.x($q$update app.outcome_projection_cursors set after_id = null, laps_completed = 0,
  last_lap_completed_at = null, scanned_total = 0, projected_total = 0$q$);
select is((select pg_catalog.sum((pg_temp.walk(kind.kind, 7) ->> 'projected')::integer)::integer
  from (select unnest(array['submission_decision_correction', 'triage_close_feedback', 'reply_label_event',
    'chat_review_action', 'autonomous_review_decision', 'autonomous_judgement', 'candidate_state_event',
    'chat_run_result', 'submission_decision']) as kind) as kind), 39,
  'every row is projected again with the successors first');
select is(pg_temp.links(), (select value from ot_state where label = 'links'),
  'projecting the successor before its predecessor gives the same links');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.superseded_by_event_id is not null$q$), '7', 'and the same number of superseded events');

-- ---------------------------------------------------------------------------
-- The windows and cursors of a walk
-- ---------------------------------------------------------------------------

select pg_temp.x($q$update app.outcome_projection_cursors set after_id = null
  where source_kind = 'candidate_state_event'$q$);
select is(pg_temp.wj($q$select scanned_count, projected_count, lap_done from
  private.project_outcome_events('candidate_state_event', 2)$q$), '{"lap_done": false, "scanned_count": 2, "projected_count": 0}'::jsonb,
  'a full window reads what it was asked for and leaves the lap open');
select isnt(pg_temp.q($q$select after_id::text from app.outcome_projection_cursors
  where source_kind = 'candidate_state_event'$q$), null,
  'the cursor keeps the last key read');
select is(pg_temp.q($q$select laps_completed from app.outcome_projection_cursors
  where source_kind = 'candidate_state_event'$q$), '1',
  'an open lap is not counted');
select is((pg_temp.walk('candidate_state_event', 2) ->> 'scanned')::integer, 16,
  'the next windows read on from the cursor to the end of the table: eighteen rows less the two read');
select is(pg_temp.q($q$select laps_completed from app.outcome_projection_cursors
  where source_kind = 'candidate_state_event'$q$), '2',
  'and the lap is counted when it ends');
select is(pg_temp.q($q$select after_id::text from app.outcome_projection_cursors
  where source_kind = 'candidate_state_event'$q$), null,
  'a short window returns the cursor to the start and completes the lap');

-- ---------------------------------------------------------------------------
-- A reply that becomes eligible late is found by the next lap
-- ---------------------------------------------------------------------------

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
update app.messages set company_id = pg_temp.tid(2), role_id = pg_temp.tid(12),
  candidacy_id = pg_temp.tid(86), person_id = pg_temp.tid(25) where id = pg_temp.tid(132);
reset role;
set local session_replication_role = origin;
set local role postgres;
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.source_id = pg_temp.tid(143)$q$), '0', 'the label of an unlinked reply has no event');
select is((pg_temp.walk('reply_label_event', 2) ->> 'projected')::integer, 1,
  'the next lap projects the label once its reply is linked');
select is(pg_temp.q($q$select event_row.stage || '/' || event_row.outcome || ' ' || event_row.found_path
  from app.outcome_events as event_row where event_row.source_id = pg_temp.tid(143)$q$), 'replied/interested chat_search',
  'and it is the label as stored, found through its candidacy');

-- ---------------------------------------------------------------------------
-- What may change after insert
-- ---------------------------------------------------------------------------

select is(pg_temp.trap($q$delete from app.outcome_events$q$), '55000', 'an event cannot be deleted');
select is(pg_temp.trap($q$update app.outcome_events set stage = 'judged'$q$), '55000',
  'what happened cannot be rewritten');
select is(pg_temp.trap($q$update app.outcome_events set reason_codes = '{x}'$q$), '55000',
  'the codes cannot be rewritten');
select is(pg_temp.trap($q$update app.outcome_events set employer_function = 'sales'
  where employer_status = 'known'$q$), '55000', 'a known employer is not stamped again');
select is(pg_temp.trap($q$update app.outcome_events set superseded_by_event_id = (select other.id
  from app.outcome_events as other where other.superseded_by_event_id is null limit 1)
  where superseded_by_event_id is not null$q$), '55000', 'an event is superseded once');
select is(pg_temp.trap($q$update app.outcome_events set person_id = null where person_id is not null$q$),
  'outcome_events_person_detached_check', 'a person cannot be dropped without the detach time');
select is(pg_temp.trap($q$update app.outcome_events set training_use = 'denied' where training_use <> 'denied'$q$), 'ok',
  'the flag can be restamped');
select is(pg_temp.trap($q$update app.outcome_events as target set superseded_by_event_id = other.id,
  superseded_at = pg_catalog.now() from app.outcome_events as other
  where target.superseded_by_event_id is null and other.id <> target.id
    and target.source_kind = 'chat_run_result' and other.source_kind = 'chat_run_result'$q$), 'ok',
  'an event without a successor can be given one');

-- ---------------------------------------------------------------------------
-- The restamps
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.person_id = pg_temp.tid(23) and event_row.employer_status = 'no_career_facts'$q$), '5',
  'the events of a person with no career facts wait');
reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.person_career_facts (person_id, profile_snapshot_id, provider, profile_schema_version,
  rule_version, figures_as_of, build_status, stint_count, employer_count) values
  (pg_temp.tid(23), pg_temp.tid(9302), 'exa', 5, 1, '2026-03-01', 'built', 1, 1);
insert into app.person_employment_stints (id, person_id, ordinal, source, source_index, provider,
  provider_company_id, market_company_id, link_status, link_kind, function_key, seniority_min,
  seniority_max, start_month, start_precision, end_month, end_precision, is_current,
  employer_span_ordinal, title_ordinal, span_is_current) values
  (pg_temp.tid(5104), pg_temp.tid(23), 1, 'current', 0, 'exa', 'exa-late', null, 'unlinked', null,
   'design', 'mid', 'mid', '2026-03-01', 'month', null, null, true, 1, 1, true);
update app.person_employment_stints set function_key = 'legal' where id = pg_temp.tid(5101);
reset role;
set local session_replication_role = origin;
set local role postgres;
create temporary table ot_known (id uuid primary key, function text) on commit drop;
grant all on ot_known to public;
select pg_temp.x($q$insert into ot_known select event_row.id, event_row.employer_function
  from app.outcome_events as event_row where event_row.employer_status = 'known'$q$);
select is(pg_temp.stamp('employer_restamp', 3) ->> 'restamped', '5',
  'a restamp walk gives the waiting events of a person their employer once facts exist');
select is(pg_temp.q($q$select pg_catalog.string_agg(event_row.employer_status || ':' || coalesce(event_row.employer_function, '-'),
    ' ' order by event_row.occurred_at) from app.outcome_events as event_row
  where event_row.person_id = pg_temp.tid(23)$q$),
  'no_covering_stint:- known:design known:design known:design known:design',
  'an event before the job began is stamped as covered by no stint and the ones after by the job');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  join ot_known on ot_known.id = event_row.id
  where event_row.employer_function is distinct from ot_known.function$q$), '0',
  'a stamp that was known is not rewritten when the facts change');
select is((pg_temp.stamp('employer_restamp', 100) ->> 'restamped')::integer, 0,
  'a second restamp lap changes nothing');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.employer_status = 'no_career_facts' and event_row.person_id = pg_temp.tid(26)$q$), '1',
  'a person who still has no facts keeps waiting');

reset role;
set local session_replication_role = replica;
set local role provena_migrator;
insert into app.company_data_use_policies (id, company_id, training_use, basis_code, effective_from,
  recorded_by_member_id, recorded_at) values
  (pg_temp.tid(5003), pg_temp.tid(2), 'allowed', 'correction', '2026-03-22T12:00:00Z', pg_temp.tid(9200),
   pg_catalog.now());
reset role;
set local session_replication_role = origin;
set local role postgres;
select cmp_ok((pg_temp.stamp('training_use_restamp', 6) ->> 'restamped')::integer, '>', 0,
  'a policy recorded now with an earlier effective date restamps the events it covers');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.company_id = pg_temp.tid(2) and event_row.occurred_at < '2026-03-22T12:00:00Z'
    and event_row.training_use <> 'unknown'$q$), '0', 'an event before the effective date is left as it was');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.company_id = pg_temp.tid(2) and event_row.occurred_at >= '2026-03-22T12:00:00Z'
    and event_row.training_use <> 'allowed'$q$), '0', 'and every event from that date is allowed');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.company_id <> pg_temp.tid(2) and event_row.source_id in (pg_temp.tid(61), pg_temp.tid(62), pg_temp.tid(119))
    and event_row.training_use is distinct from coalesce(
      (select policy_row.training_use from app.company_data_use_policies as policy_row
       where policy_row.company_id = event_row.company_id and policy_row.effective_from <= event_row.occurred_at
       order by policy_row.effective_from desc limit 1), 'unknown')$q$), '0',
  'the other Companies'' events were not touched');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.training_use is distinct from
    private.company_training_use_at(event_row.company_id, event_row.occurred_at)$q$), '0',
  'every event carries the flag in force at its time');
select is((pg_temp.stamp('training_use_restamp', 100) ->> 'restamped')::integer, 0,
  'a second restamp lap changes nothing');

-- ---------------------------------------------------------------------------
-- Erasure
-- ---------------------------------------------------------------------------

insert into ot_state values ('stages_before', pg_temp.q($q$select pg_catalog.string_agg(stage_row.stage || ':' || stage_row.n, ','
  order by stage_row.stage) from (select event_row.stage, pg_catalog.count(*) as n from app.outcome_events as event_row
  group by event_row.stage) as stage_row$q$));
insert into ot_state values ('p1_events', pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events
  where person_id = pg_temp.tid(21)$q$));
select is(pg_temp.q($q$select private.detach_person_from_outcome_events(pg_temp.tid(21))$q$),
  (select value from ot_state where label = 'p1_events'),
  'the erasure door answers how many events it detached');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.person_id = pg_temp.tid(21)$q$), '0', 'no event names the person any more');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.person_id is null and event_row.person_detached_at is not null$q$),
  pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.person_detached_at is not null$q$), 'each detached event says when');
select is(pg_temp.q($q$select pg_catalog.string_agg(stage_row.stage || ':' || stage_row.n, ',' order by stage_row.stage)
  from (select event_row.stage, pg_catalog.count(*) as n from app.outcome_events as event_row
  group by event_row.stage) as stage_row$q$), (select value from ot_state where label = 'stages_before'),
  'the counts stay');
select is(pg_temp.q($q$select private.detach_person_from_outcome_events(pg_temp.tid(21))$q$), '0',
  'detaching again changes nothing');
select is(pg_temp.q($q$select private.detach_person_from_outcome_events(null)$q$), '0', 'no person detaches nothing');
select is((select pg_catalog.sum((pg_temp.walk(kind.kind, 50) ->> 'projected')::integer)::integer
  from (select unnest(array['autonomous_judgement', 'chat_run_result', 'autonomous_review_decision',
    'chat_review_action', 'candidate_state_event', 'reply_label_event', 'triage_close_feedback',
    'submission_decision', 'submission_decision_correction']) as kind) as kind), 0,
  'projecting the source rows again links the person to nothing, and adds nothing');
select is(pg_temp.stamp('employer_restamp', 100) ->> 'restamped', '0', 'a detached event is not restamped');

-- ---------------------------------------------------------------------------
-- No free text, and the doors answer counts
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where pg_catalog.to_jsonb(event_row)::text like '%PRIVATE%'$q$), '0',
  'no event holds a note, a reply body, a label, a model reason or a correction note');
select is((select pg_catalog.count(*)::integer from ot_walks where result::text like '%PRIVATE%'), 0,
  'no walk answer holds one');
select is((select pg_catalog.count(*)::integer from ot_walks
  where (select pg_catalog.array_agg(key order by key) from pg_catalog.jsonb_object_keys(result) as key)
    <> array['dropped', 'projected', 'scanned', 'superseded', 'windows']), 0,
  'a walk answer is counts only');
select is(pg_temp.q($q$select pg_catalog.count(*) from app.outcome_events as event_row
  where event_row.reason_codes::text ~ '[[:space:]]'$q$), '0', 'no code holds a space');

select * from finish();
rollback;
