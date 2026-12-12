-- PRO-762. Target companies for a Role, ranked, each with its reasons. The objects and grants, the four
-- tables and every check refused with the constraint that holds it, a set and its entries never updated or
-- deleted, the eleven policy settings and their limits, then the doors on fixtures of one client with active,
-- paused and archived Roles, an archived Company, a client's own market company, companies the brief names by
-- domain, by name and ambiguously, feeders that resolve by a stored id, by a Crustdata id and not at all,
-- industry companies that are open for one team, for none and not at all, and a company the Role excludes:
-- the request door and its coalescing, the walk with its stored cursor, the state, the candidates, the publish
-- door with every refusal of a set that is not exactly what the rules produce, the unchanged rule, the reads
-- and the changes, the Member doors, and the named-company rule the role study now shares.
--
-- Roles, companies, studies, exclusions, signals and market companies are written as the owner, as suites 373
-- and 374 write theirs, because their writers are other tickets' and are tested there; the doors under test
-- run as the runtime roles. The whole suite is one transaction, so every row it writes is undone with it.
begin;
select plan(136);

create temporary table rt_objects (signature text primary key, runtime_role text, volatility text)
  on commit drop;
insert into rt_objects (signature, runtime_role, volatility) values
  ('private.role_target_text_set_is_valid(text[], text[], integer)', null, 'i'),
  ('private.role_target_counts_are_valid(jsonb)', null, 'i'),
  ('private.role_target_provider_ids_are_valid(text[])', null, 'i'),
  ('private.role_target_parts_json_is_valid(jsonb)', null, 'i'),
  ('private.role_target_json_texts(jsonb)', null, 'i'),
  ('private.talent_named_market_companies(text[])', null, 's'),
  ('private.role_target_client(uuid)', null, 's'),
  ('private.role_target_market_company_exclusion(uuid, uuid, uuid, text, text)', null, 's'),
  ('private.role_target_settings_json(app.talent_intelligence_policy_versions)', null, 's'),
  ('private.queue_role_target_ranking_request(uuid, text, uuid, text, uuid)', null, 'v'),
  ('private.role_target_follow_up_request(uuid, uuid[], integer, uuid)', null, 'v'),
  ('private.role_target_watch_json(uuid, timestamp with time zone)', null, 's'),
  ('private.role_target_set_problem(uuid, jsonb, app.talent_intelligence_policy_versions)', null, 's'),
  ('private.role_target_set_json(app.role_target_recommendation_sets)', null, 's'),
  ('private.role_target_recommendations_read(uuid)', null, 's'),
  ('private.role_target_changes_read(uuid)', null, 's'),
  ('private.request_role_target_ranking(uuid, text, text, uuid)', 'provena_worker', 'v'),
  ('private.walk_role_target_ranking_roles(integer)', 'provena_worker', 'v'),
  ('private.advance_role_target_ranking_walk(uuid, uuid, integer, boolean)', 'provena_worker', 'v'),
  ('private.load_role_target_ranking_state(uuid)', 'provena_worker', 's'),
  ('private.read_role_target_candidates(uuid, text[], jsonb, text)', 'provena_worker', 's'),
  ('private.publish_role_target_recommendations(uuid, uuid[], text, uuid, jsonb, uuid, integer)', 'provena_worker', 'v'),
  ('private.load_role_target_recommendations(uuid)', 'provena_worker', 's'),
  ('private.load_role_target_recommendation_changes(uuid)', 'provena_worker', 's'),
  ('private.request_role_target_ranking_for_member(uuid, uuid, uuid, text, uuid)', 'provena_web', 'v'),
  ('private.load_role_target_recommendations_for_member(uuid, uuid, uuid)', 'provena_web', 's'),
  ('private.load_role_target_recommendation_changes_for_member(uuid, uuid, uuid)', 'provena_web', 's');
grant select on rt_objects to public;

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000037701'), ('00000000-0000-4000-8000-000000037702');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000377' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.mid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000377' || pg_catalog.lpad((5000 + p_n)::text, 4, '0'))::uuid
$function$;
create function pg_temp.fp(p_n integer) returns text language sql immutable as $function$
  select pg_catalog.lpad(pg_catalog.to_hex(p_n), 64, '0')
$function$;
create function pg_temp.today() returns date language sql as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.mid(integer), pg_temp.fp(integer),
  pg_temp.today() to public;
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
create function pg_temp.w(p_sql text) returns jsonb language sql as $function$
  select pg_temp.asr('provena_worker', p_sql)
$function$;
create function pg_temp.m(p_sql text) returns jsonb language sql as $function$
  select pg_temp.asr('provena_web', p_sql)
$function$;
-- A query as a runtime role and whether it was refused for lack of privilege.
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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text), pg_temp.asr(text, text),
  pg_temp.w(text), pg_temp.m(text), pg_temp.refused(text, text) to public;

-- The worker's request door as one answer.
create function pg_temp.req(p_role integer, p_reason text, p_key text) returns jsonb language sql as $function$
  select pg_temp.w(pg_catalog.format(
    'select outcome, request_id from private.request_role_target_ranking(%L, %L, %L, %L)',
    pg_temp.tid(p_role), p_reason, p_key, pg_temp.tid(9100)))
$function$;
-- A set's JSON for the publish door: p_entries is an array of entries, everything else is valid.
create function pg_temp.entry(p_rank integer, p_company integer, p_name text, p_score integer,
  p_sources text[], p_parts jsonb, p_reasons jsonb, p_unavailable text[], p_state text, p_open integer,
  p_verdict text) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('rank', p_rank, 'marketCompanyId', pg_temp.mid(p_company),
    'companyName', p_name, 'companyNameKey', pg_catalog.lower(p_name), 'score', p_score,
    'sources', pg_catalog.to_jsonb(p_sources), 'parts', p_parts, 'reasons', p_reasons,
    'unavailableParts', pg_catalog.to_jsonb(p_unavailable), 'opennessState', p_state,
    'opennessScore', p_open, 'stageVerdict', p_verdict)
$function$;
create function pg_temp.entries() returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_array(
    pg_temp.entry(1, 31, 'Alpha Co', 4000, array['named', 'industry'],
      '{"named": {"value": 10000, "points": 3000, "ordinal": 1},
        "openness": {"value": 5000, "points": 1000, "full": 60, "score": 30}}',
      '[{"part": "named", "template": "named_in_brief", "values": {}},
        {"part": "openness", "template": "openness_signal", "values": {"kind": "layoffs"}}]',
      array['study_share', 'outcomes', 'early_joiners'], 'current', 30, 'below'),
    pg_temp.entry(2, 32, 'Bravo Co', 3000, array['named'],
      '{"named": {"value": 10000, "points": 3000, "ordinal": 2}}',
      '[{"part": "named", "template": "named_in_brief", "values": {}}]',
      array['study_share', 'openness', 'outcomes', 'early_joiners'], null, null, 'stage_unknown'),
    pg_temp.entry(3, 33, 'Charlie Co', 2000, array['industry'],
      '{"named": {"value": 0, "points": 0, "ordinal": 0},
        "openness": {"value": 10000, "points": 2000, "full": 60, "score": 70}}',
      '[{"part": "openness", "template": "openness_signal", "values": {"kind": "layoffs"}}]',
      array['study_share', 'outcomes', 'early_joiners'], 'current', 70, 'below'))
$function$;
create function pg_temp.mkset(p_fingerprint integer) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'inputsFingerprint', pg_temp.fp(p_fingerprint), 'briefFingerprint', pg_temp.fp(2),
    'functionKey', 'sales', 'studyId', null, 'studyUsed', false, 'thinInputs', true,
    'thinReason', 'no_study', 'outcomeScope', null, 'outcomeKindBasis', null, 'stageChecked', true,
    'unavailableParts', '["study_share", "outcomes", "early_joiners"]'::pg_catalog.jsonb,
    'exclusions', '{"client": 1, "roleExclusion": 1, "aboveClient": 0, "unresolvedNamed": 2,
      "namedOverflow": 0, "untrackedFeeders": 1, "nameOnlyFeeders": 1, "withoutReason": 0,
      "overLimit": 0, "industryTruncated": 0}'::pg_catalog.jsonb,
    'untrackedFeederProviderIds', '["9001"]'::pg_catalog.jsonb,
    'hints', '{"schemaVersion": 1, "studyId": null, "studyQuality": null,
      "earlyJoinRule": {"beforeStage": "series_c", "headcountUnder": 50},
      "titleVariants": [], "feeders": [], "usualTimeInRole": null}'::pg_catalog.jsonb,
    'entries', pg_temp.entries())
$function$;
grant execute on function pg_temp.req(integer, text, text),
  pg_temp.entry(integer, integer, text, integer, text[], jsonb, jsonb, text[], text, integer, text),
  pg_temp.entries(), pg_temp.mkset(integer) to public;
-- The publish door as one answer. The policy is the seeded version. The retriggers the run saw are given, or
-- else the count the given requests carry now, as a run that read its state after every trigger would give.
create function pg_temp.pub(p_role integer, p_ids uuid[], p_outcome text, p_set jsonb, p_seen integer default null)
returns jsonb language sql as $function$
  select pg_temp.w(pg_catalog.format(
    'select outcome, set_id, set_number, settled_count, follow_up_requested from private.publish_role_target_recommendations(%L, %L::pg_catalog.uuid[], %L, %L, %L::pg_catalog.jsonb, %L, %L::pg_catalog.int4)',
    pg_temp.tid(p_role), p_ids, p_outcome,
    case when p_outcome = 'ranked' then (select policy_row.id from app.talent_intelligence_policy_versions as policy_row
      order by policy_row.version_number desc limit 1)::text end,
    p_set, pg_temp.tid(9100),
    coalesce(p_seen, (select coalesce(pg_catalog.sum(request_row.retrigger_count), 0)::integer
      from app.role_target_ranking_requests as request_row where request_row.id = any (p_ids)))))
$function$;
grant execute on function pg_temp.pub(integer, uuid[], text, jsonb, integer) to public;
-- The ids of a Role's requests in the order they were made.
create function pg_temp.request_id(p_key text) returns uuid language sql as $function$
  select request_row.id from app.role_target_ranking_requests as request_row
  where request_row.idempotency_key = p_key
$function$;
grant execute on function pg_temp.request_id(text) to public;

-- ---------------------------------------------------------------------------
-- Objects, grants and tables
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from rt_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is null), 0,
  'every function of this ticket exists');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-762.%'), 27,
  'twenty-seven functions carry a comment of this ticket');
select is((select pg_catalog.string_agg(object_row.signature || ' for ' || runtime_role.role_name, '; ')
  from rt_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_backup'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'execute')
    is distinct from coalesce(object_row.runtime_role = runtime_role.role_name, false)), null,
  'only the named runtime can execute each door and no one can execute a helper, the dataset reader included');
select is((select pg_catalog.string_agg(object_row.signature, '; ')
  from rt_objects as object_row
  join pg_catalog.pg_proc as proc_row on proc_row.oid = pg_catalog.to_regprocedure(object_row.signature)
  where proc_row.provolatile <> object_row.volatility::pg_catalog."char"
    or not proc_row.prosecdef or proc_row.proconfig is distinct from array['search_path=""']), null,
  'each is as volatile as it should be, a security definer with an empty search path');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-762.%'
    and proc_row.proargtypes::pg_catalog.oid[] && (select pg_catalog.array_agg(type_row.oid)
      from pg_catalog.pg_type as type_row where type_row.typtype = 'e')), 0,
  'no function names an enum type, so a later enum swap is not blocked');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-762.%'
    and proc_row.prosrc ~* '\m(insert\s+into|update|delete\s+from)\s+app\.autonomous_sourcing'), 0,
  'nothing here writes a sourcing table: the list is not fed into sourcing by this ticket');
select is((select pg_catalog.string_agg(proc_row.proname, '; ' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-762.%'
    and proc_row.prosrc ~* '\m(insert\s+into|update|delete\s+from)\s+app\.role_target_(recommendation|ranking)'),
  'advance_role_target_ranking_walk; publish_role_target_recommendations; queue_role_target_ranking_request',
  'only the advance, publish and queue functions write the ranking tables');
select is((select pg_catalog.string_agg(proc_row.proname, '; ' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-762.%'
    and proc_row.prosrc ~* 'personId|person_id|full_name|profile_url|app\.people'), null,
  'no function of this ticket reads or names a person');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as class_row
  where class_row.oid in ('app.role_target_recommendation_sets'::pg_catalog.regclass,
      'app.role_target_recommendations'::pg_catalog.regclass,
      'app.role_target_ranking_requests'::pg_catalog.regclass,
      'app.role_target_ranking_cursors'::pg_catalog.regclass) and class_row.relrowsecurity), 4,
  'row level security is on for all four tables');
select is((select pg_catalog.string_agg(table_row.relname || ': ' || policy_names.names, '; ' order by table_row.relname)
  from pg_catalog.pg_class as table_row
  cross join lateral (select pg_catalog.string_agg(policy_row.polname::text, ',' order by policy_row.polname) as names
    from pg_catalog.pg_policy as policy_row where policy_row.polrelid = table_row.oid) as policy_names
  where table_row.oid in ('app.role_target_recommendation_sets'::pg_catalog.regclass,
      'app.role_target_recommendations'::pg_catalog.regclass,
      'app.role_target_ranking_requests'::pg_catalog.regclass,
      'app.role_target_ranking_cursors'::pg_catalog.regclass)),
  'role_target_ranking_cursors: backup_select; role_target_ranking_requests: backup_select; role_target_recommendation_sets: backup_select; role_target_recommendations: backup_select',
  'each table has exactly the backup read policy');
select is((select pg_catalog.string_agg(table_row.relname || ' for ' || runtime_role.role_name, '; ')
  from pg_catalog.pg_class as table_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('provena_dataset_reader'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('public')) as runtime_role (role_name)
  where table_row.oid in ('app.role_target_recommendation_sets'::pg_catalog.regclass,
      'app.role_target_recommendations'::pg_catalog.regclass,
      'app.role_target_ranking_requests'::pg_catalog.regclass,
      'app.role_target_ranking_cursors'::pg_catalog.regclass)
    and pg_catalog.has_table_privilege(runtime_role.role_name, table_row.oid, 'select,insert,update,delete')),
  null, 'no runtime, and not the dataset reader, holds a privilege on any of the four tables');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.role_target_recommendation_sets', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.role_target_recommendations', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.role_target_ranking_requests', 'select')
  and pg_catalog.has_table_privilege('provena_backup', 'app.role_target_ranking_cursors', 'select'),
  'the backup role reads all four');
select is((select pg_catalog.string_agg(attribute_row.attname, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.role_target_recommendations'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'set_id,rank,market_company_id,company_name,score,sources,parts_json,reasons_json,unavailable_parts,openness_state,openness_score,stage_verdict',
  'an entry holds the company, the score and the figures, and no person field');
select is((select pg_catalog.count(*) filter (where constraint_row.confrelid = 'app.market_companies'::pg_catalog.regclass)::text
    || '/' || pg_catalog.count(*)::text
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.role_target_recommendations'::pg_catalog.regclass
    and constraint_row.contype = 'f'), '0/1',
  'an entry''s company is a plain uuid: its only foreign key is its set, so a publish takes no lock on a market company');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid in ('app.role_target_recommendation_sets'::pg_catalog.regclass,
      'app.role_target_recommendations'::pg_catalog.regclass,
      'app.role_target_ranking_requests'::pg_catalog.regclass,
      'app.role_target_ranking_cursors'::pg_catalog.regclass)
    and attribute_row.attnum > 0 and not attribute_row.attisdropped
    and (attribute_row.attname like '%person%' or attribute_row.attname like '%profile%'
      or attribute_row.attname like '%email%' or attribute_row.attname like '%linkedin%')), 0,
  'no column of the four tables is named like a person field');
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261130143747' and revision.minimum_runtime_revision = '20261130133859'
    and revision.release_sha is null),
  'the ledger records the revision and keeps the floor of the head before it');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261130133907' and revision.revision <= '20261130143747'), 1,
  'and it is the only revision after the talent pool up to its own');
select is((select pg_catalog.pg_get_indexdef('app.outcome_events_role_projected_idx'::pg_catalog.regclass)),
  'CREATE INDEX outcome_events_role_projected_idx ON app.outcome_events USING btree (role_id, projected_at)',
  'the outcome record has the index of a Role''s newest projection time that the sweep asks for');

-- ---------------------------------------------------------------------------
-- The policy settings
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(attribute_row.attname || ':' || attribute_row.attnotnull::text || ':'
    || pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid), ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  join pg_catalog.pg_attrdef as default_row
    on default_row.adrelid = attribute_row.attrelid and default_row.adnum = attribute_row.attnum
  where attribute_row.attrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and attribute_row.attname like 'role\_target\_%'),
  'role_target_list_limit:true:50,role_target_named_weight:true:3000,role_target_study_share_weight:true:3000,'
  || 'role_target_openness_weight:true:2000,role_target_outcomes_weight:true:1500,'
  || 'role_target_early_joiner_weight:true:500,role_target_openness_full_points:true:60,'
  || 'role_target_openness_change_points:true:10,role_target_industry_candidate_limit:true:100,'
  || 'role_target_move_places:true:5,role_target_hint_feeder_count:true:10',
  'the eleven columns are not null and default to the values of the plan');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_catalog.format(
      $q$insert into app.talent_intelligence_policy_versions (version_number, origin, %I)
        values (900, 'migration', %s)$q$, attempt.column_name, attempt.value)),
    ',' order by attempt.label)
  from (values
    ('a_limit_0', 'role_target_list_limit', '0'),
    ('b_limit_501', 'role_target_list_limit', '501'),
    ('c_limit_1', 'role_target_list_limit', '1'),
    ('d_weight_neg', 'role_target_named_weight', '-1'),
    ('e_weight_10001', 'role_target_early_joiner_weight', '10001'),
    ('f_weight_0', 'role_target_outcomes_weight', '0'),
    ('g_full_0', 'role_target_openness_full_points', '0'),
    ('h_full_10000', 'role_target_openness_full_points', '10000'),
    ('i_change_0', 'role_target_openness_change_points', '0'),
    ('j_industry_101', 'role_target_industry_candidate_limit', '101'),
    ('k_industry_0', 'role_target_industry_candidate_limit', '0'),
    ('l_move_0', 'role_target_move_places', '0'),
    ('m_move_500', 'role_target_move_places', '500'),
    ('n_hints_101', 'role_target_hint_feeder_count', '101'),
    ('o_hints_0', 'role_target_hint_feeder_count', '0')) as attempt (label, column_name, value)),
  'a_limit_0=talent_intelligence_policy_versions_rt_list_limit_check,'
  || 'b_limit_501=talent_intelligence_policy_versions_rt_list_limit_check,c_limit_1=ok,'
  || 'd_weight_neg=talent_intelligence_policy_versions_rt_named_weight_check,'
  || 'e_weight_10001=talent_intelligence_policy_versions_rt_early_weight_check,f_weight_0=ok,'
  || 'g_full_0=talent_intelligence_policy_versions_rt_open_full_check,h_full_10000=ok,'
  || 'i_change_0=talent_intelligence_policy_versions_rt_open_change_check,'
  || 'j_industry_101=talent_intelligence_policy_versions_rt_industry_limit_check,k_industry_0=ok,'
  || 'l_move_0=talent_intelligence_policy_versions_rt_move_places_check,m_move_500=ok,'
  || 'n_hints_101=talent_intelligence_policy_versions_rt_hint_feeders_check,o_hints_0=ok',
  'each column is checked at both edges');
select is(pg_temp.q($q$select pg_catalog.string_agg(limit_row.ordinal::text || ':' || limit_row.setting_key || ':'
    || limit_row.kind || ':' || limit_row.minimum::text || ':' || limit_row.maximum::text, ',' order by limit_row.ordinal)
  from private.talent_intelligence_policy_limits() as limit_row
  where limit_row.ordinal between 57 and 67$q$),
  '57:role_target_list_limit:integer:5:200,58:role_target_named_weight:integer:0:10000,'
  || '59:role_target_study_share_weight:integer:0:10000,60:role_target_openness_weight:integer:0:10000,'
  || '61:role_target_outcomes_weight:integer:0:10000,62:role_target_early_joiner_weight:integer:0:10000,'
  || '63:role_target_openness_full_points:integer:10:1000,64:role_target_openness_change_points:integer:1:1000,'
  || '65:role_target_industry_candidate_limit:integer:0:100,66:role_target_move_places:integer:1:50,'
  || '67:role_target_hint_feeder_count:integer:0:25',
  'the limits end with the eleven settings of this ticket');
select is(pg_temp.q('select pg_catalog.count(*) from private.talent_intelligence_policy_limits() as limit_row where limit_row.ordinal <= 67'), '67',
  'sixty-seven settings can be changed');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
    and constraint_row.conname like 'talent\_intelligence\_policy\_versions\_rt\_%'), 11,
  'each column has one named check');
select is(pg_temp.q('select pg_catalog.count(*) from private.talent_intelligence_policy_limits() as limit_row where limit_row.minimum > limit_row.maximum'), '0',
  'no limit has a minimum above its maximum');

-- ---------------------------------------------------------------------------
-- Fixtures: Members, Companies, Roles, market companies, signals, a study and an exclusion
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', 'rt-active@example.test', 'Active Member',
   'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000037702', 'rt-revoked@example.test', 'Revoked Member',
   'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, primary_domain, status, archived_at, created_by_member_id) values
  (pg_temp.tid(901), 'Client A', 'rt-client-a', 'client-a.example', 'active', null, pg_temp.tid(11)),
  (pg_temp.tid(902), 'Archived Co', 'rt-archived-co', null, 'archived', pg_catalog.now(), pg_temp.tid(11));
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
-- Role 1 is active, 2 paused, 3 archived, 4 active at an archived Company, 5 to 8 active scenario Roles.
select pg_temp.mk_role(1, 901, 'Account Executive', 'active');
select pg_temp.mk_role(2, 901, 'Paused Role', 'paused');
select pg_temp.mk_role(3, 901, 'Archived Role', 'archived');
select pg_temp.mk_role(4, 902, 'Orphan Role', 'active');
select pg_temp.mk_role(n, 901, 'Scenario Role ' || n::text, 'active') from generate_series(5, 8) as n;

-- A market company written directly. A score is given with the days since it was scored.
create function pg_temp.mk(p_n integer, p_name text, p_domain text, p_crust text, p_industries text[],
  p_status text, p_score integer, p_scored_days integer) returns void language plpgsql as $function$
begin
  insert into app.market_companies (id, exa_company_id, name, domain, crust_company_id,
    crust_match_confidence, industries, latest_headcount, entry_reason, tracking_status, quiet_since,
    openness_score, openness_scored_on, openness_policy_version_id, openness_rule_version)
  values (pg_temp.mid(p_n), 'exa-377-' || p_n::text, p_name, p_domain, p_crust,
    case when p_crust is null then null else 0.9 end, p_industries, 100, 'role_target', p_status,
    case when p_status = 'dormant' then pg_temp.today() - 50 end,
    p_score, case when p_score is not null then pg_temp.today() - p_scored_days end,
    case when p_score is not null then 'a5000000-0000-4000-8000-000000000001'::uuid end,
    case when p_score is not null then 'market-signal-rules-v1' end);
end
$function$;
create function pg_temp.sg(p_n integer, p_company integer, p_kind text, p_strength text, p_days integer,
  p_live boolean, p_function text, p_evidence jsonb) returns void language plpgsql as $function$
declare
  is_data boolean := p_kind in ('stalled_funding', 'headcount_shrinking', 'vesting_cohort',
    'recent_raise', 'function_shrinking', 'hiring_slowdown');
begin
  insert into app.market_signals (id, market_company_id, kind, function_key, origin, strength, occurred_on,
    last_confirmed_on, is_live, source_url, evidence_json, rule_version, policy_version_id, dedupe_key)
  values (pg_temp.tid(p_n), pg_temp.mid(p_company), p_kind, p_function,
    case when is_data then 'data_rule' else 'news_research' end, p_strength,
    pg_temp.today() - p_days, case when is_data then pg_temp.today() - p_days end, p_live,
    case when is_data then null else 'https://news.example.test/story-' || p_n::text end,
    p_evidence, case when is_data then 'market-signal-rules-v1' end,
    case when is_data then 'a5000000-0000-4000-8000-000000000001'::uuid end,
    p_kind || ':' || coalesce(p_function, '') || ':' || p_n::text);
end
$function$;
-- 1 is the client's own market company, 2 and 3 the companies the brief names (by domain and by name), 4 and
-- 5 share a name, 6 is a company the client's name covers, 7 one the Role excludes, 11 to 13 are feeders
-- with a Crustdata id, 21 to 26 are the industry companies, 31 to 33 the companies of the sets.
select pg_temp.mk(1, 'Client A Inc', 'client-a.example', '6001', array['Software '], 'tracked', null, 0);
select pg_temp.mk(2, 'Named One', 'named-one.example', null, array['software'], 'tracked', null, 0);
select pg_temp.mk(3, 'Named Two', 'named-two.example', null, array['software'], 'tracked', null, 0);
select pg_temp.mk(4, 'Twin Co', 'twin-one.example', null, array['software'], 'tracked', null, 0);
select pg_temp.mk(5, 'Twin Co', 'twin-two.example', null, array['software'], 'tracked', null, 0);
select pg_temp.mk(6, 'Client A Holdings', 'holdings-a.example', null, array['software'], 'tracked', null, 0);
select pg_temp.mk(7, 'Excluded Works Ltd', 'excluded-works.example', null, array['software'], 'tracked', null, 0);
select pg_temp.mk(n, 'Feeder ' || n::text, 'feeder-' || n::text || '.example', (7000 + n)::text,
  array['software'], 'tracked', null, 0) from generate_series(11, 13) as n;
select pg_temp.mk(21, 'Industry Open', 'industry-open.example', null, array['SOFTWARE'], 'tracked', 50, 0);
select pg_temp.mk(22, 'Industry Sales', 'industry-sales.example', null, array['software'], 'tracked', 30, 0);
select pg_temp.mk(23, 'Industry Engineering', 'industry-engineering.example', null, array['software'], 'tracked', 20, 0);
select pg_temp.mk(24, 'Industry Stale', 'industry-stale.example', null, array['software'], 'tracked', 60, 3);
select pg_temp.mk(25, 'Other Industry', 'other-industry.example', null, array['fintech'], 'tracked', 40, 0);
select pg_temp.mk(26, 'Industry Dormant', 'industry-dormant.example', null, array['software'], 'dormant', 10, 0);
select pg_temp.mk(n, case n when 31 then 'Alpha Co' when 32 then 'Bravo Co' else 'Charlie Co' end,
  'set-' || n::text || '.example', null, array['software'], 'tracked', null, 0) from generate_series(31, 33) as n;
-- 50 to 54 are robotics companies for Role 4, which has no client market company: 50 gives the label, 51 and 52
-- score highest and are covered by an exclusion of Role 4, 53 and 54 are open and not covered.
select pg_temp.mk(50, 'Robo Seed', 'robo-seed.example', null, array['robotics'], 'tracked', null, 0);
select pg_temp.mk(51, 'Robo Excluded One', 'robo-excluded-one.example', null, array['robotics'], 'tracked', 90, 0);
select pg_temp.mk(52, 'Robo Excluded Two', 'robo-excluded-two.example', null, array['robotics'], 'tracked', 85, 0);
select pg_temp.mk(53, 'Robo Open One', 'robo-open-one.example', null, array['robotics'], 'tracked', 40, 0);
select pg_temp.mk(54, 'Robo Open Two', 'robo-open-two.example', null, array['robotics'], 'tracked', 30, 0);
select pg_temp.sg(n + 100, n, 'layoffs', 'low', 4, true, null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "scale_small",
    "leaderRole": null, "publisher": "news.example.test"}') from generate_series(51, 54) as n;
select pg_temp.sg(101, 21, 'layoffs', 'low', 4, true,  null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "scale_small",
    "leaderRole": null, "publisher": "news.example.test"}');
select pg_temp.sg(102, 22, 'function_shrinking', 'medium', 3, true, 'sales',
  '{"anchorMonth": "2026-05-01", "companyBase": 400, "companyDeclineBp": 100, "companyNow": 396,
    "declineBp": 1786, "periodMonth": "2026-11-01", "teamBase": 84, "teamNow": 69}');
select pg_temp.sg(103, 23, 'function_shrinking', 'medium', 3, true, 'engineering',
  '{"anchorMonth": "2026-05-01", "companyBase": 400, "companyDeclineBp": 100, "companyNow": 396,
    "declineBp": 2000, "periodMonth": "2026-11-01", "teamBase": 50, "teamNow": 40}');
select pg_temp.sg(104, 24, 'layoffs', 'low', 4, true, null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "scale_small",
    "leaderRole": null, "publisher": "news.example.test"}');
select pg_temp.sg(105, 25, 'layoffs', 'low', 4, true, null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "scale_small",
    "leaderRole": null, "publisher": "news.example.test"}');
select pg_temp.sg(106, 22, 'layoffs', 'low', 5, false, null,
  '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "scale_small",
    "leaderRole": null, "publisher": "news.example.test"}');
insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name, name_key,
  created_by_member_id)
values (pg_temp.tid(1), 'member_added', 'member', 'Excluded Works', 'excluded works', pg_temp.tid(11)),
  (pg_temp.tid(4), 'member_added', 'member', 'Robo Excluded', 'robo excluded', pg_temp.tid(11));
-- A usable study of Role 1 for the brief fingerprint 2, as a settled study the sweep reads: written directly,
-- foreign keys and triggers off, as the study's own writers are tested in suite 374.
reset role;
select pg_temp.xr($q$
  insert into app.role_talent_studies (id, role_id, brief_fingerprint, request_reason, idempotency_key,
    correlation_id, status, policy_version_id, comparison_market_company_ids, comparison_widened,
    comparison_candidates_truncated, size_basis, industry_source, function_key, seniority_min,
    seniority_max, sample_limit, reservation_id, reserved_micro_usd, credit_price_micro_usd,
    cost_micro_usd, dispatched_at, settled_at, provider_row_count, dropped_count, sample_size,
    role_tenure_sample_size, median_role_tenure_months, feeders_omitted, titles_omitted)
  select '00000000-0000-4000-8000-000003776001', '00000000-0000-4000-8000-000003770001',
    repeat('2', 64), 'first', 'rt-study-1', '00000000-0000-4000-8000-000003779100', 'completed',
    policy_row.id, array['00000000-0000-4000-8000-000003775001']::uuid[], false, false, 'unknown', 'none',
    'sales', 'junior', 'senior', 100, gen_random_uuid(), 1000, 1000, 900, now(), now(), 60, 0, 60,
    24, 30, 0, 0
  from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1$q$);

-- Role 6 is the Role whose sets show how a list changes: market companies 41 to 49 are the companies of its
-- sets. A set of them has one part, so equal scores, and is ordered by the names the entries carry.
set local role provena_migrator;
select pg_temp.mk(n, 'Seq ' || n::text, 'seq-' || n::text || '.example', null, array['software'],
  'tracked', null, 0) from generate_series(41, 49) as n;
reset role;
create function pg_temp.seqset(p_fingerprint integer, p_companies integer[]) returns jsonb
language sql as $function$
  select pg_catalog.jsonb_set(pg_temp.mkset(p_fingerprint), '{entries}', (
    select pg_catalog.jsonb_agg(pg_temp.entry(company_row.position::integer, company_row.company,
      'n' || pg_catalog.lpad(company_row.position::text, 2, '0'), 3000, array['named'],
      '{"named": {"value": 10000, "points": 3000, "ordinal": 1}}',
      '[{"part": "named", "template": "named_in_brief", "values": {}}]',
      array['study_share', 'openness', 'outcomes', 'early_joiners'], null, null, 'below')
      order by company_row.position)
    from pg_catalog.unnest(p_companies) with ordinality as company_row (company, position)))
$function$;
grant execute on function pg_temp.seqset(integer, integer[]) to public;
-- A new policy version, current until another is written: the highest number wins.
create function pg_temp.policy(p_number integer, p_column text, p_value integer) returns void
language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.talent_intelligence_policy_versions
    (version_number, origin, %I) values (%s, 'migration', %s)$q$, p_column, p_number, p_value));
end
$function$;
grant execute on function pg_temp.policy(integer, text, integer) to public;
-- The candidates door as one answer.
create function pg_temp.cand(p_role integer, p_texts text[], p_feeders jsonb, p_function text)
returns jsonb language sql as $function$
  select pg_temp.w(pg_catalog.format(
    'select outcome, candidates_json from private.read_role_target_candidates(%L, %L::pg_catalog.text[], %L::pg_catalog.jsonb, %L)',
    pg_temp.tid(p_role), p_texts, p_feeders, p_function))
$function$;
grant execute on function pg_temp.cand(integer, text[], jsonb, text) to public;
create function pg_temp.company_line(p_answer jsonb) returns text language sql immutable as $function$
  select pg_catalog.string_agg((pg_catalog.right(company_row.value ->> 'marketCompanyId', 4)::integer - 5000)::text
    || ':' || coalesce(company_row.value ->> 'exclusion', '-'), ',' order by company_row.value ->> 'marketCompanyId')
  from pg_catalog.jsonb_array_elements(p_answer -> 'candidates_json' -> 'companies') as company_row (value)
$function$;
grant execute on function pg_temp.company_line(jsonb) to public;

-- ---------------------------------------------------------------------------
-- Requests: one pending request per Role, the replay of a key, the Member door
-- ---------------------------------------------------------------------------

select is(pg_temp.req(1, 'first', 'k1') ->> 'outcome', 'requested', 'a job asks for a ranking of an active Role');
select is(pg_temp.q('select count(*)::text || ''/'' || (select pg_catalog.count(*)::text from app.outbox_events
    where aggregate_type = ''role_target_ranking_request'') from app.role_target_ranking_requests
  where role_id = ''' || pg_temp.tid(1)::text || ''''), '1/1', 'it wrote one request and one outbox event');
select is(pg_temp.q($q$select (pg_catalog.count(*) filter (where (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(event_row.payload_json)) = 8
      and event_row.payload_json ?& array['schemaVersion', 'correlationId', 'causationId', 'outboxEventId',
        'companyId', 'roleId', 'candidacyId', 'recordId']
      and event_row.event_type = 'provena/role-target-ranking.requested.v1'
      and event_row.payload_schema_version = 1
      and event_row.payload_json ->> 'recordId' = event_row.aggregate_id::text
      and event_row.payload_json ->> 'roleId' = '00000000-0000-4000-8000-000003770001'
      and event_row.payload_json ->> 'companyId' = '00000000-0000-4000-8000-000003770901'
      and event_row.payload_json -> 'candidacyId' = 'null'::pg_catalog.jsonb
      and event_row.payload_json -> 'causationId' = 'null'::pg_catalog.jsonb
      and event_row.idempotency_key = 'role-target-ranking.requested.v1:' || event_row.aggregate_id::text))::text
  from app.outbox_events as event_row where event_row.aggregate_type = 'role_target_ranking_request'$q$), '1',
  'the event carries exactly the envelope: identifiers, no brief, study or figure');
select is((select pg_catalog.concat_ws(':', answer ->> 'outcome', (answer ->> 'request_id' = pg_temp.request_id('auto:k1')::text)::text)
  from (select pg_temp.req(1, 'study_completed', 'k2') as answer) as asked), 'already_pending:true',
  'a second trigger within the hour finds the pending request and returns its id');
select is((select pg_catalog.concat_ws(':', answer ->> 'outcome', (answer ->> 'request_id' = pg_temp.request_id('auto:k1')::text)::text)
  from (select pg_temp.req(1, 'outcomes_changed', 'k3') as answer) as asked), 'already_pending:true',
  'and so does a third');
select is(pg_temp.q('select count(*)::text || ''/'' || (select pg_catalog.count(*)::text from app.outbox_events
    where aggregate_type = ''role_target_ranking_request'') from app.role_target_ranking_requests
  where role_id = ''' || pg_temp.tid(1)::text || ''''), '1/1', 'neither wrote a row or an event');
select pg_temp.x($q$update app.role_target_ranking_requests set requested_at = pg_catalog.now() - interval '61 minutes'
  where idempotency_key = 'auto:k1'$q$);
select is((select pg_catalog.concat_ws(':', answer ->> 'outcome', (answer ->> 'request_id' <> pg_temp.request_id('auto:k1')::text)::text)
  from (select pg_temp.req(1, 'brief_changed', 'k4') as answer) as asked), 'requested:true',
  'a pending request older than sixty minutes does not hold a new one back');
select is((select pg_catalog.concat_ws(':', answer ->> 'outcome', (answer ->> 'request_id' = pg_temp.request_id('auto:k4')::text)::text)
  from (select pg_temp.req(1, 'brief_changed', 'k4') as answer) as asked), 'requested:true',
  'the same call again finds its request by its key');
select is(pg_temp.req(1, 'first', 'k4') ->> 'outcome', 'idempotency_conflict',
  'the same key for another reason is a conflict');
select is(pg_temp.req(2, 'brief_changed', 'k4') ->> 'outcome', 'idempotency_conflict',
  'and for another Role');
select is(pg_temp.req(3, 'first', 'k7') ->> 'outcome' || '/' || (pg_temp.req(4, 'first', 'k8') ->> 'outcome'),
  'role_not_found/role_not_found', 'an archived Role and a Role of an archived Company have no ranking');
select is(pg_temp.req(2, 'first', 'k9') ->> 'outcome', 'requested', 'a paused Role may be ranked');
select is((select pg_catalog.string_agg(attempt.label || '=' || (pg_temp.req(attempt.role, attempt.reason, attempt.key) ->> 'outcome'),
    ',' order by attempt.label)
  from (values ('a_member_reason', 5, 'member', 'k10'), ('b_unknown_reason', 5, 'sometimes', 'k11'),
    ('c_empty_key', 5, 'first', ''), ('d_long_key', 5, 'first', pg_catalog.repeat('k', 129))) as attempt (label, role, reason, key)),
  'a_member_reason=invalid_request,b_unknown_reason=invalid_request,c_empty_key=invalid_request,d_long_key=invalid_request',
  'a job cannot give a Member reason, an unknown reason, or a key that is empty or over 128 characters');
select is(pg_temp.m(pg_catalog.format('select outcome, request_id from private.request_role_target_ranking_for_member(%L, %L, %L, NULL, %L)',
  pg_temp.tid(12), '00000000-0000-4000-8000-000000037702', pg_temp.tid(5), pg_temp.tid(9100))) ->> 'outcome',
  'actor_forbidden', 'a revoked Member is refused before the shape is read');
select is(pg_temp.m(pg_catalog.format('select outcome, request_id from private.request_role_target_ranking_for_member(%L, %L, %L, %L, %L)',
  pg_temp.tid(11), '00000000-0000-4000-8000-000000037702', pg_temp.tid(5), 'mk1', pg_temp.tid(9100))) ->> 'outcome',
  'actor_forbidden', 'a Member with another Member''s login is refused');
select is(pg_temp.m(pg_catalog.format('select outcome, request_id from private.request_role_target_ranking_for_member(%L, %L, %L, %L, %L)',
  pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(5), 'mk1', pg_temp.tid(9100))) ->> 'outcome',
  'requested', 'an active Member asks for a ranking');
select is(pg_temp.q($q$select request_row.reason || ':' || (request_row.requested_by_member_id = '00000000-0000-4000-8000-000003770011')::text
    || ':' || request_row.idempotency_key from app.role_target_ranking_requests as request_row
  where request_row.role_id = '00000000-0000-4000-8000-000003770005'$q$),
  'member:true:member:00000000-0000-4000-8000-000003770011:mk1',
  'the request is recorded as a Member''s with the Member and a key of its own');
select is(pg_temp.m(pg_catalog.format('select outcome, request_id from private.request_role_target_ranking_for_member(%L, %L, %L, %L, %L)',
  pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(1), 'mk2', pg_temp.tid(9100))) ->> 'outcome',
  'already_pending', 'a Member finds the request a job made');
select is((select pg_catalog.string_agg(attempt.label || '=' || (pg_temp.m(pg_catalog.format(
    'select outcome, request_id from private.request_role_target_ranking_for_member(%L, %L, %L, %L, %L)',
    pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(attempt.role), attempt.key,
    pg_temp.tid(9100))) ->> 'outcome'), ',' order by attempt.label)
  from (values ('a_archived', 3, 'mk3'), ('b_orphan', 4, 'mk4'), ('c_empty_key', 6, '')) as attempt (label, role, key)),
  'a_archived=role_not_found,b_orphan=role_not_found,c_empty_key=invalid_request',
  'a Member cannot ask for an archived Role or a Role of an archived Company, nor with an empty key');
select ok(pg_temp.refused('provena_worker', pg_catalog.format(
    'select * from private.request_role_target_ranking_for_member(%L, %L, %L, %L, %L)',
    pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(5), 'mk5', pg_temp.tid(9100)))
  and pg_temp.refused('provena_web', pg_catalog.format(
    'select * from private.request_role_target_ranking(%L, %L, %L, %L)', pg_temp.tid(5), 'first', 'k12', pg_temp.tid(9100)))
  and pg_temp.refused('provena_web', 'select * from private.walk_role_target_ranking_roles(10)')
  and pg_temp.refused('provena_web', pg_catalog.format(
    'select * from private.advance_role_target_ranking_walk(NULL, %L, 3, false)', pg_temp.tid(3)))
  and pg_temp.refused('provena_web', pg_catalog.format('select * from private.load_role_target_ranking_state(%L)', pg_temp.tid(1)))
  and pg_temp.refused('provena_web', pg_catalog.format(
    'select * from private.publish_role_target_recommendations(%L, %L::pg_catalog.uuid[], ''settled'', NULL, NULL, %L, 0)',
    pg_temp.tid(1), '{}', pg_temp.tid(9100))),
  'each runtime is refused the other runtime''s doors');

-- ---------------------------------------------------------------------------
-- The state a run starts from
-- ---------------------------------------------------------------------------

select is((select pg_catalog.concat_ws('|', answer ->> 'outcome',
    (answer -> 'pending_request_ids' ->> 0 = pg_temp.request_id('auto:k1')::text)::text,
    (answer -> 'pending_request_ids' ->> 1 = pg_temp.request_id('auto:k4')::text)::text,
    pg_catalog.jsonb_array_length(answer -> 'pending_request_ids')::text,
    coalesce(answer ->> 'current_json', '-'))
  from (select pg_temp.w(pg_catalog.format('select outcome, pending_request_ids, current_json, settings_json from private.load_role_target_ranking_state(%L)',
    pg_temp.tid(1))) as answer) as asked),
  'loaded|true|true|2|-', 'a run sees every unsettled request, the oldest first, and no current set yet');
select is((select pg_catalog.concat_ws('|', (answer -> 'settings_json' ->> 'policyVersion'),
    (select pg_catalog.count(*)::text from pg_catalog.jsonb_object_keys(answer -> 'settings_json')),
    answer -> 'settings_json' ->> 'role_target_list_limit', answer -> 'settings_json' ->> 'role_target_named_weight',
    answer -> 'settings_json' ->> 'role_target_move_places',
    (answer -> 'settings_json' ->> 'policyVersionId' = (select policy_row.id::text
      from app.talent_intelligence_policy_versions as policy_row where policy_row.version_number = 1))::text)
  from (select pg_temp.w(pg_catalog.format('select outcome, pending_request_ids, current_json, settings_json from private.load_role_target_ranking_state(%L)',
    pg_temp.tid(1))) as answer) as asked),
  '1|16|50|3000|5|true', 'the settings are the eleven of the ranking and the three of the company as of rules, with the version''s id and number');
select is(pg_temp.w(pg_catalog.format('select outcome from private.load_role_target_ranking_state(%L)',
  pg_temp.tid(3))) ->> 'outcome', 'loaded', 'an archived Role is read too, so its requests can be settled');
select is(pg_temp.w('select outcome from private.load_role_target_ranking_state(''00000000-0000-4000-8000-000003770999'')') ->> 'outcome',
  'role_not_found', 'a Role that does not exist is not found');

-- ---------------------------------------------------------------------------
-- The walk, its stored cursor and the advance that moves it
-- ---------------------------------------------------------------------------

-- A window as one answer, the cursor as text (the key it holds or start, the laps and the Roles scanned) and an
-- advance as its outcome. The Roles of the fixtures are the only Roles, so a window of three is Roles 1 to 3.
create function pg_temp.walk(p_limit integer) returns jsonb language sql as $function$
  select pg_temp.w(pg_catalog.format(
    'select outcome, roles_json, scanned_count, finished, after_role_id, next_after_role_id from private.walk_role_target_ranking_roles(%L::pg_catalog.int4)',
    p_limit))
$function$;
create function pg_temp.cursor_text() returns text language sql as $function$
  select pg_temp.q('select coalesce(after_role_id::text, ''start'') || ''/'' || laps_completed::text || ''/'' || scanned_total::text from app.role_target_ranking_cursors where walk = ''role_sweep''')
$function$;
create function pg_temp.advance(p_expected integer, p_next integer, p_scanned integer, p_finished boolean)
returns text language sql as $function$
  select pg_temp.w(pg_catalog.format(
    'select outcome from private.advance_role_target_ranking_walk(%L, %L, %L::pg_catalog.int4, %L::pg_catalog.bool)',
    pg_temp.tid(p_expected), pg_temp.tid(p_next), p_scanned, p_finished)) ->> 'outcome'
$function$;
create function pg_temp.listed(p_answer jsonb) returns text language sql immutable as $function$
  select coalesce(pg_catalog.string_agg(pg_catalog.right(role_row.value ->> 'roleId', 4), ',' order by role_row.value ->> 'roleId'), '-')
  from pg_catalog.jsonb_array_elements(p_answer -> 'roles_json') as role_row (value)
$function$;
grant execute on function pg_temp.walk(integer), pg_temp.cursor_text(),
  pg_temp.advance(integer, integer, integer, boolean), pg_temp.listed(jsonb) to public;

select is((select pg_catalog.string_agg(attempt.label || '=' || (pg_temp.w(pg_catalog.format(
    'select outcome from private.walk_role_target_ranking_roles(%L::pg_catalog.int4)', attempt.size)) ->> 'outcome'),
    ',' order by attempt.label)
  from (values ('a_zero', 0), ('b_over', 201), ('c_null', null::integer)) as attempt (label, size)),
  'a_zero=invalid_request,b_over=invalid_request,c_null=invalid_request', 'a window is 1 to 200 Roles');
select is((select pg_catalog.string_agg(attempt.label || '=' || (pg_temp.w(pg_catalog.format(
    'select outcome from private.advance_role_target_ranking_walk(%L, %L, %L::pg_catalog.int4, %L::pg_catalog.bool)',
    attempt.expected, attempt.next, attempt.scanned, attempt.finished)) ->> 'outcome'),
    ',' order by attempt.label)
  from (values
    ('a_no_next_before_the_end', null::uuid, null::uuid, 3, false),
    ('b_next_with_the_end', null::uuid, pg_temp.tid(3), 3, true),
    ('c_empty_window_not_the_end', null::uuid, pg_temp.tid(3), 0, false),
    ('d_next_not_after_expected', pg_temp.tid(3), pg_temp.tid(3), 3, false),
    ('e_next_before_expected', pg_temp.tid(3), pg_temp.tid(2), 3, false),
    ('f_too_many_scanned', null::uuid, null::uuid, 201, true),
    ('g_negative_scanned', null::uuid, null::uuid, -1, true),
    ('h_no_scanned', null::uuid, null::uuid, null::integer, true),
    ('i_no_end_flag', null::uuid, pg_temp.tid(3), 3, null::boolean)) as attempt (label, expected, next, scanned, finished)),
  'a_no_next_before_the_end=invalid_request,b_next_with_the_end=invalid_request,c_empty_window_not_the_end=invalid_request,d_next_not_after_expected=invalid_request,e_next_before_expected=invalid_request,f_too_many_scanned=invalid_request,g_negative_scanned=invalid_request,h_no_scanned=invalid_request,i_no_end_flag=invalid_request',
  'an advance is refused when its key does not follow the one it was read from, when it ends a lap with a key or does not end one without, or when the count is not 0 to 200');
select is(pg_temp.cursor_text(), 'start/0/0', 'the walk starts at the beginning of a first lap');
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'scanned_count', answer ->> 'finished',
    coalesce(answer ->> 'after_role_id', 'start'),
    (answer ->> 'next_after_role_id' = pg_temp.tid(3)::text)::text, pg_temp.listed(answer), pg_temp.cursor_text())
  from (select pg_temp.walk(3) as answer) as asked),
  'listed|3|false|start|true|0001|start/0/0',
  'a window of three reads the first three Roles by key, names the key it read from and the key to move to, lists the one that is active, and leaves the cursor where it was');
select is((select pg_temp.walk(3) = pg_temp.walk(3)), true,
  'so a retry after a failure reads the same window again');
select is(pg_temp.advance(null, 3, 3, false) || '|' || pg_temp.cursor_text(), 'advanced|' || pg_temp.tid(3)::text || '/0/3',
  'the cursor moves past a window once it was processed, and counts the Roles it read');
select is(pg_temp.advance(null, 6, 3, false) || '|' || pg_temp.cursor_text(), 'stale|' || pg_temp.tid(3)::text || '/0/3',
  'a caller that read the window the cursor has since moved past cannot move it again');
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'scanned_count', answer ->> 'finished',
    (answer ->> 'after_role_id' = pg_temp.tid(3)::text)::text, (answer ->> 'next_after_role_id' = pg_temp.tid(6)::text)::text,
    pg_temp.listed(answer), pg_temp.advance(3, 6, 3, false), pg_temp.cursor_text())
  from (select pg_temp.walk(3) as answer) as asked),
  'listed|3|false|true|true|0005,0006|advanced|' || pg_temp.tid(6)::text || '/0/6',
  'the next window resumes from the stored cursor, not from the start');
select is((select pg_catalog.concat_ws('|', answer ->> 'finished', coalesce(answer ->> 'next_after_role_id', 'none'),
    pg_temp.listed(answer), pg_temp.cursor_text(), pg_temp.advance(6, null, 2, true), pg_temp.cursor_text())
  from (select pg_temp.walk(200) as answer) as asked),
  'true|none|0007,0008|' || pg_temp.tid(6)::text || '/0/6|advanced|start/1/8',
  'the rest of the table ends the lap, only when it is advanced: the cursor returns to the start and the lap is counted');
select is((select pg_catalog.concat_ws('|', answer ->> 'finished', answer ->> 'scanned_count', pg_temp.listed(answer),
    pg_temp.advance(null, null, 8, true), pg_temp.cursor_text())
  from (select pg_temp.walk(200) as answer) as asked),
  'true|8|0001,0005,0006,0007,0008|advanced|start/2/16',
  'a whole lap lists the active Role, not the paused, archived or orphaned ones, and counts every Role it read');
select is((select answer -> 'roles_json' -> 0 from (select pg_temp.walk(200) as answer) as asked),
  pg_catalog.jsonb_build_object('roleId', pg_temp.tid(1), 'pendingRequest', true, 'currentSet', null,
    'latestStudyId', pg_temp.tid(6001), 'lastRankRequestedAt', null, 'latestOutcomeProjectedAt', null,
    'feedersTracked', false),
  'each Role comes with what the sweep needs: the pending request, no set, its latest study, no ranking and no outcome');

-- ---------------------------------------------------------------------------
-- Candidates
-- ---------------------------------------------------------------------------

create function pg_temp.texts() returns text[] language sql immutable as $function$
  select array['https://www.named-one.example/', 'Named Two', 'Twin Co', 'No Such Company',
    'excluded-works.example', 'holdings-a.example']
$function$;
create function pg_temp.feeders() returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('rank', 1, 'marketCompanyId', pg_temp.mid(11), 'providerCompanyId', '7011'),
    pg_catalog.jsonb_build_object('rank', 2, 'marketCompanyId', null, 'providerCompanyId', '7012'),
    pg_catalog.jsonb_build_object('rank', 3, 'marketCompanyId', null, 'providerCompanyId', '7013'),
    pg_catalog.jsonb_build_object('rank', 4, 'marketCompanyId', null, 'providerCompanyId', '9999'),
    pg_catalog.jsonb_build_object('rank', 5, 'marketCompanyId', null, 'providerCompanyId', null))
$function$;
grant execute on function pg_temp.texts(), pg_temp.feeders() to public;
select is(pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'sales') -> 'candidates_json' -> 'client',
  pg_catalog.jsonb_build_object('marketCompanyId', pg_temp.mid(1)),
  'the client is the market company on the domain of the Role''s own Company');
select is(pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'sales') -> 'candidates_json' -> 'named',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('ordinal', 1, 'marketCompanyId', pg_temp.mid(2), 'resolution', 'domain'),
    pg_catalog.jsonb_build_object('ordinal', 2, 'marketCompanyId', pg_temp.mid(3), 'resolution', 'name'),
    pg_catalog.jsonb_build_object('ordinal', 3, 'marketCompanyId', null, 'resolution', 'ambiguous'),
    pg_catalog.jsonb_build_object('ordinal', 4, 'marketCompanyId', null, 'resolution', 'unmatched'),
    pg_catalog.jsonb_build_object('ordinal', 5, 'marketCompanyId', pg_temp.mid(7), 'resolution', 'domain'),
    pg_catalog.jsonb_build_object('ordinal', 6, 'marketCompanyId', pg_temp.mid(6), 'resolution', 'domain')),
  'texts resolve by a known domain or by exactly one name; two companies of one name are ambiguous and an unknown text is unmatched');
select is(pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'sales') -> 'candidates_json' -> 'feeders',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('rank', 1, 'marketCompanyId', pg_temp.mid(11), 'unresolved', null),
    pg_catalog.jsonb_build_object('rank', 2, 'marketCompanyId', pg_temp.mid(12), 'unresolved', null),
    pg_catalog.jsonb_build_object('rank', 3, 'marketCompanyId', pg_temp.mid(13), 'unresolved', null),
    pg_catalog.jsonb_build_object('rank', 4, 'marketCompanyId', null, 'unresolved', 'untracked'),
    pg_catalog.jsonb_build_object('rank', 5, 'marketCompanyId', null, 'unresolved', 'name_only')),
  'a feeder resolves by its stored company, else by its Crustdata id; an id nobody tracks is untracked and no id is name only');
select is((select pg_catalog.concat_ws('|', answer #>> '{candidates_json,industrySource}', answer #>> '{candidates_json,industryKeys}',
    answer #>> '{candidates_json,industry}', answer #>> '{candidates_json,industryTruncated}')
  from (select pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'sales') as answer) as asked),
  'client|["software"]|["' || pg_temp.mid(21)::text || '", "' || pg_temp.mid(22)::text || '"]|false',
  'industry companies share a label with the client, are current and have a live signal for the team, by stored score');
select is(pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'other') #>> '{candidates_json,industry}',
  '["' || pg_temp.mid(21)::text || '"]',
  'for no team only a company-wide signal counts');
select is(pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'engineering') #>> '{candidates_json,industry}',
  '["' || pg_temp.mid(21)::text || '", "' || pg_temp.mid(23)::text || '"]',
  'and for engineering the engineering team''s signal counts instead of sales''');
select is(pg_temp.company_line(pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'sales')),
  '2:-,3:-,6:client,7:role_exclusion,11:-,12:-,13:-,21:-,22:-',
  'every company is named with whether the client or an exclusion of the Role covers it; the client''s own row is not a candidate');
select is(pg_temp.company_line(pg_temp.cand(5, pg_temp.texts(), pg_temp.feeders(), 'sales')),
  '2:-,3:-,6:client,7:-,11:-,12:-,13:-,21:-,22:-',
  'an exclusion belongs to its Role: another Role of the client still has the client''s own name covered');
select is((select pg_catalog.concat_ws('|', (strpos(answer::text, '"domain":') = 0)::text, (strpos(answer::text, 'example') = 0)::text,
    (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(answer -> 'candidates_json'))::text)
  from (select pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'sales') as answer) as asked),
  'true|true|8', 'no domain is returned: the answer has eight keys and no host');
select is((select pg_catalog.concat_ws('|', answer #>> '{candidates_json,industrySource}', coalesce(answer #>> '{candidates_json,client}', '-'),
    answer #>> '{candidates_json,industry}')
  from (select pg_temp.cand(4, array['named-one.example'], '[]'::pg_catalog.jsonb, 'sales') as answer) as asked),
  'named|-|["' || pg_temp.mid(21)::text || '", "' || pg_temp.mid(22)::text || '"]',
  'with no market company for the client the named companies'' labels decide the industry');
select is((select pg_catalog.concat_ws('|', answer #>> '{candidates_json,industrySource}', answer #>> '{candidates_json,industry}')
  from (select pg_temp.cand(4, '{}'::text[], '[]'::pg_catalog.jsonb, 'sales') as answer) as asked),
  'none|[]', 'with neither there is no industry and no industry company');
select is((select pg_catalog.string_agg(attempt.label || '=' || (pg_temp.cand(attempt.role, attempt.texts, attempt.feeders, attempt.function) ->> 'outcome'),
    ',' order by attempt.label)
  from (values
    ('a_fifty_one_texts', 1, (select pg_catalog.array_agg('Name ' || n::text) from generate_series(1, 51) as n), '[]'::pg_catalog.jsonb, 'sales'),
    ('b_blank_text', 1, array['  '], '[]'::pg_catalog.jsonb, 'sales'),
    ('c_feeders_not_array', 1, '{}'::text[], '{}'::pg_catalog.jsonb, 'sales'),
    ('d_duplicate_rank', 1, '{}'::text[], '[{"rank": 1, "marketCompanyId": null, "providerCompanyId": null}, {"rank": 1, "marketCompanyId": null, "providerCompanyId": "5"}]'::pg_catalog.jsonb, 'sales'),
    ('e_extra_key', 1, '{}'::text[], '[{"rank": 1, "marketCompanyId": null, "providerCompanyId": null, "name": "x"}]'::pg_catalog.jsonb, 'sales'),
    ('f_rank_zero', 1, '{}'::text[], '[{"rank": 0, "marketCompanyId": null, "providerCompanyId": null}]'::pg_catalog.jsonb, 'sales'),
    ('g_leading_zero_id', 1, '{}'::text[], '[{"rank": 1, "marketCompanyId": null, "providerCompanyId": "012"}]'::pg_catalog.jsonb, 'sales'),
    ('h_bad_company_id', 1, '{}'::text[], '[{"rank": 1, "marketCompanyId": "nope", "providerCompanyId": null}]'::pg_catalog.jsonb, 'sales'),
    ('i_unknown_function', 1, '{}'::text[], '[]'::pg_catalog.jsonb, 'nonsense'),
    ('j_no_role', 999, '{}'::text[], '[]'::pg_catalog.jsonb, 'sales'),
    ('k_valid', 1, '{}'::text[], '[]'::pg_catalog.jsonb, 'sales')) as attempt (label, role, texts, feeders, function)),
  'a_fifty_one_texts=invalid_request,b_blank_text=invalid_request,c_feeders_not_array=invalid_request,d_duplicate_rank=invalid_request,e_extra_key=invalid_request,f_rank_zero=invalid_request,g_leading_zero_id=invalid_request,h_bad_company_id=invalid_request,i_unknown_function=invalid_request,j_no_role=role_not_found,k_valid=read',
  'the candidates door refuses a text, a feeder or a function it cannot read, then a Role that is not there');
select pg_temp.policy(900, 'role_target_industry_candidate_limit', 1);
select is((select pg_catalog.concat_ws('|', answer #>> '{candidates_json,industry}', answer #>> '{candidates_json,industryTruncated}')
  from (select pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'sales') as answer) as asked),
  '["' || pg_temp.mid(21)::text || '"]|true',
  'the industry list stops at the policy''s limit and says it was cut');
select pg_temp.policy(901, 'role_target_industry_candidate_limit', 0);
select is((select pg_catalog.concat_ws('|', answer #>> '{candidates_json,industry}', answer #>> '{candidates_json,industryTruncated}')
  from (select pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'sales') as answer) as asked),
  '[]|false', 'a limit of none turns industry companies off');
select pg_temp.policy(902, 'role_target_hint_feeder_count', 10);
select is(pg_temp.cand(1, pg_temp.texts(), pg_temp.feeders(), 'sales') #>> '{candidates_json,industry}',
  '["' || pg_temp.mid(21)::text || '", "' || pg_temp.mid(22)::text || '"]',
  'a newer version with the defaults brings them back');

-- ---------------------------------------------------------------------------
-- Publish: a set, the unchanged rule, every refusal
-- ---------------------------------------------------------------------------

-- The door's answer is kept before it is compared with the row it wrote: a statement does not see what a function
-- it calls inserts.
create temporary table first_set_answer on commit drop as
  select pg_temp.pub(1, array[pg_temp.request_id('auto:k1'), pg_temp.request_id('auto:k4')], 'ranked', pg_temp.mkset(11)) as answer;
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'set_number', answer ->> 'settled_count',
    (exists (select 1 from app.role_target_recommendation_sets as set_row
      where set_row.id::text = answer ->> 'set_id' and set_row.role_id = pg_temp.tid(1) and set_row.set_number = 1))::text)
  from first_set_answer),
  'stored|1|2|true', 'a valid set is stored as the Role''s first and settles the requests it was given');
select is(pg_temp.q($q$select (select pg_catalog.string_agg(entry_row.rank::text || ':' || (pg_catalog.right(entry_row.market_company_id::text, 4)::integer - 5000)::text
      || ':' || entry_row.score::text, ',' order by entry_row.rank) from app.role_target_recommendations as entry_row
      where entry_row.set_id = set_row.id) || '|' || set_row.entry_count::text || '|' || set_row.thin_reason
  from app.role_target_recommendation_sets as set_row where set_row.role_id = '00000000-0000-4000-8000-000003770001'$q$),
  '1:31:4000,2:32:3000,3:33:2000|3|no_study', 'its entries are stored by rank with their scores');
select is(pg_temp.q($q$select pg_catalog.string_agg(request_row.settled_outcome || ':' || (request_row.settled_set_id = set_row.id)::text, ','
    order by request_row.idempotency_key)
  from app.role_target_ranking_requests as request_row
  join app.role_target_recommendation_sets as set_row on set_row.role_id = request_row.role_id and set_row.set_number = 1
  where request_row.role_id = '00000000-0000-4000-8000-000003770001' and request_row.settled_at is not null$q$),
  'stored:true,stored:true', 'both requests are settled as stored with the set''s id, and no other request of the Role was');
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'set_number', answer ->> 'settled_count',
    pg_temp.q($q$select count(*)::text from app.role_target_recommendation_sets where role_id = '00000000-0000-4000-8000-000003770001'$q$))
  from (select pg_temp.pub(1, '{}'::uuid[], 'ranked', pg_temp.mkset(11)) as answer) as asked),
  'unchanged|1|0|1', 'the same inputs fingerprint stores nothing and answers with the current set');
select is(pg_temp.req(1, 'first', 'k5') ->> 'outcome', 'requested', 'a request is made when none is pending');
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'set_number', answer ->> 'settled_count',
    pg_temp.q($q$select request_row.settled_outcome || ':' || (request_row.settled_set_id = set_row.id)::text
      from app.role_target_ranking_requests as request_row
      join app.role_target_recommendation_sets as set_row on set_row.role_id = request_row.role_id and set_row.set_number = 1
      where request_row.idempotency_key = 'auto:k5'$q$))
  from (select pg_temp.pub(1, array[pg_temp.request_id('auto:k5')], 'ranked', pg_temp.mkset(11)) as answer) as asked),
  'unchanged|1|1|unchanged:true', 'a request an unchanged run finds is settled against the current set');
select is(pg_temp.req(1, 'first', 'k6') ->> 'outcome', 'requested', 'and another is made once that one is settled');
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'set_number',
    pg_temp.q($q$select count(*)::text from app.role_target_recommendation_sets where role_id = '00000000-0000-4000-8000-000003770001'$q$))
  from (select pg_temp.pub(1, array[pg_temp.request_id('auto:k6')], 'ranked', pg_temp.mkset(12)) as answer) as asked),
  'stored|2|2', 'a new fingerprint stores the next set');
select is((select pg_catalog.string_agg(attempt.label || '=' || (pg_temp.pub(1, '{}'::uuid[], 'ranked', attempt.candidate) ->> 'outcome'),
    ',' order by attempt.label)
  from (values
    ('a_extra_key', pg_temp.mkset(30) || '{"extra": 1}'::pg_catalog.jsonb),
    ('b_missing_key', pg_temp.mkset(30) - 'hints'),
    ('c_score_sum', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,0,score}', '4001')),
    ('d_points_above_weight', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,0,parts,named,points}', '3001')),
    ('e_value_above_whole', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,0,parts,named,value}', '10001')),
    ('f_rank_gap', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,rank}', '3')),
    ('g_wrong_order', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries}', pg_catalog.jsonb_build_array(
        pg_temp.entry(1, 32, 'Bravo Co', 3000, array['named'], '{"named": {"value": 10000, "points": 3000, "ordinal": 2}}',
          '[{"part": "named", "template": "named_in_brief", "values": {}}]', array['study_share', 'openness', 'outcomes', 'early_joiners'], null, null, 'below'),
        pg_temp.entry(2, 31, 'Alpha Co', 4000, array['named'], '{"named": {"value": 10000, "points": 3000, "ordinal": 1}, "openness": {"value": 5000, "points": 1000, "full": 60, "score": 30}}',
          '[{"part": "named", "template": "named_in_brief", "values": {}}]', array['study_share', 'outcomes', 'early_joiners'], 'current', 30, 'below')))),
    ('h_ties_out_of_name_order', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries}', pg_catalog.jsonb_build_array(
        pg_temp.entry(1, 32, 'Bravo Co', 3000, array['named'], '{"named": {"value": 10000, "points": 3000, "ordinal": 2}}',
          '[{"part": "named", "template": "named_in_brief", "values": {}}]', array['study_share', 'openness', 'outcomes', 'early_joiners'], null, null, 'below'),
        pg_temp.entry(2, 31, 'Alpha Co', 3000, array['named'], '{"named": {"value": 10000, "points": 3000, "ordinal": 1}}',
          '[{"part": "named", "template": "named_in_brief", "values": {}}]', array['study_share', 'openness', 'outcomes', 'early_joiners'], null, null, 'below')))),
    ('i_no_reason', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,reasons}', '[]')),
    ('j_reason_for_absent_part', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,reasons}',
        '[{"part": "openness", "template": "openness_signal", "values": {}}]')),
    ('k_reason_wrong_template', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,reasons}',
        '[{"part": "named", "template": "study_share", "values": {}}]')),
    ('l_unavailable_not_complement', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,unavailableParts}',
        '["study_share", "openness", "outcomes"]')),
    ('m_unknown_company', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,marketCompanyId}', to_jsonb(pg_temp.mid(999)))),
    ('n_hints_without_version', pg_catalog.jsonb_set(pg_temp.mkset(30), '{hints}', (pg_temp.mkset(30) -> 'hints') - 'schemaVersion')),
    ('o_the_client', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,marketCompanyId}', to_jsonb(pg_temp.mid(1)))),
    ('p_the_client_by_name', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,marketCompanyId}', to_jsonb(pg_temp.mid(6)))),
    ('q_excluded_company', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,marketCompanyId}', to_jsonb(pg_temp.mid(7)))),
    ('r_duplicate_company', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,1,marketCompanyId}', to_jsonb(pg_temp.mid(31)))),
    ('s_unknown_study', pg_catalog.jsonb_set(pg_temp.mkset(30), '{studyId}', to_jsonb(pg_temp.tid(6999)))),
    ('t_study_used_without_study', pg_temp.mkset(30) || '{"studyUsed": true, "thinInputs": false, "thinReason": null}'::pg_catalog.jsonb),
    ('u_thin_without_reason', pg_temp.mkset(30) || '{"thinReason": null}'::pg_catalog.jsonb),
    ('v_bad_fingerprint', pg_temp.mkset(30) || '{"inputsFingerprint": "ABC"}'::pg_catalog.jsonb),
    ('w_basis_half_given', pg_temp.mkset(30) || '{"outcomeScope": "pooled"}'::pg_catalog.jsonb),
    ('x_unknown_part', pg_catalog.jsonb_set(pg_temp.mkset(30), '{entries,0,parts,clairvoyance}', '{"value": 1, "points": 0}')),
    ('y_stage_verdict_unchecked', pg_temp.mkset(30) || '{"stageChecked": false}'::pg_catalog.jsonb),
    ('z_bad_exclusion_counts', pg_catalog.jsonb_set(pg_temp.mkset(30), '{exclusions,client}', '-1'))) as attempt (label, candidate)),
  'a_extra_key=invalid_request,b_missing_key=invalid_request,c_score_sum=invalid_request,d_points_above_weight=invalid_request,e_value_above_whole=invalid_request,f_rank_gap=invalid_request,g_wrong_order=invalid_request,h_ties_out_of_name_order=invalid_request,i_no_reason=invalid_request,j_reason_for_absent_part=invalid_request,k_reason_wrong_template=invalid_request,l_unavailable_not_complement=invalid_request,m_unknown_company=invalid_request,n_hints_without_version=invalid_request,o_the_client=invalid_request,p_the_client_by_name=invalid_request,q_excluded_company=invalid_request,r_duplicate_company=invalid_request,s_unknown_study=invalid_request,t_study_used_without_study=invalid_request,u_thin_without_reason=invalid_request,v_bad_fingerprint=invalid_request,w_basis_half_given=invalid_request,x_unknown_part=invalid_request,y_stage_verdict_unchecked=invalid_request,z_bad_exclusion_counts=invalid_request',
  'a set that is not exactly what the rules produce is refused, whichever figure, key, order or company is wrong');
select is(pg_temp.q($q$select (select count(*) from app.role_target_recommendation_sets where role_id = '00000000-0000-4000-8000-000003770001')::text
  || '/' || (select count(*) from app.role_target_recommendations)::text$q$), '2/6',
  'and every refusal left nothing behind: two sets of three entries');
select pg_temp.policy(903, 'role_target_list_limit', 2);
select is(pg_temp.pub(1, '{}'::uuid[], 'ranked', pg_temp.mkset(31)) ->> 'outcome', 'invalid_request',
  'a set longer than the policy''s limit is refused');
select pg_temp.policy(904, 'role_target_list_limit', 50);
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'set_number')
  from (select pg_temp.pub(1, '{}'::uuid[], 'ranked', pg_temp.mkset(31)) as answer) as asked), 'stored|3',
  'and the same set is stored once the limit allows it');
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'set_id', answer ->> 'set_number', answer ->> 'settled_count',
    pg_temp.q($q$select request_row.settled_outcome || ':' || coalesce(request_row.settled_set_id::text, 'none')
      from app.role_target_ranking_requests as request_row where request_row.idempotency_key = 'member:00000000-0000-4000-8000-000003770011:mk1'$q$))
  from (select pg_temp.pub(5, array[pg_temp.request_id('member:00000000-0000-4000-8000-000003770011:mk1')], 'brief_not_ready', null) as answer) as asked),
  'settled|1|brief_not_ready:none',
  'a Role whose brief is not ready settles its request without a set');
select is(pg_temp.pub(5, array[pg_temp.request_id('member:00000000-0000-4000-8000-000003770011:mk1')], 'role_unavailable', null) ->> 'settled_count',
  '0', 'a settled request is not settled again');
select is(pg_temp.pub(5, array[pg_temp.request_id('auto:k9')], 'role_unavailable', null) ->> 'settled_count',
  '0', 'nor is another Role''s request settled by this Role''s run');
select is((select pg_catalog.string_agg(attempt.label || '=' || (pg_temp.w(pg_catalog.format(
    'select outcome from private.publish_role_target_recommendations(%L, %L::pg_catalog.uuid[], %L, %L, %L::pg_catalog.jsonb, %L, 0)',
    pg_temp.tid(attempt.role), attempt.ids, attempt.outcome, attempt.policy, attempt.candidate, pg_temp.tid(9100))) ->> 'outcome'),
    ',' order by attempt.label)
  from (values
    ('a_ranked_without_set', 1, '{}'::uuid[], 'ranked', (select policy_row.id::text from app.talent_intelligence_policy_versions as policy_row
      where policy_row.version_number = 1), null::pg_catalog.jsonb),
    ('b_settle_with_set', 1, '{}'::uuid[], 'brief_not_ready', null::text, pg_temp.mkset(40)),
    ('c_unknown_outcome', 1, '{}'::uuid[], 'bogus', null::text, null::pg_catalog.jsonb),
    ('d_ranked_without_policy', 1, '{}'::uuid[], 'ranked', null::text, pg_temp.mkset(40)),
    ('e_duplicate_ids', 1, array[pg_temp.tid(1), pg_temp.tid(1)], 'brief_not_ready', null::text, null::pg_catalog.jsonb),
    ('f_unknown_policy', 1, '{}'::uuid[], 'ranked', pg_temp.tid(8888)::text, pg_temp.mkset(40)),
    ('g_no_role', 999, '{}'::uuid[], 'brief_not_ready', null::text, null::pg_catalog.jsonb)) as attempt (label, role, ids, outcome, policy, candidate)),
  'a_ranked_without_set=invalid_request,b_settle_with_set=invalid_request,c_unknown_outcome=invalid_request,d_ranked_without_policy=invalid_request,e_duplicate_ids=invalid_request,f_unknown_policy=invalid_request,g_no_role=role_not_found',
  'the publish door refuses a set that does not belong to its outcome, a policy that is not there and a Role that is not');

-- Role 6: two sets of one part each, to show entered, left and moved.
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'set_number')
  from (select pg_temp.pub(6, '{}'::uuid[], 'ranked', pg_temp.seqset(51, array[41, 42, 43, 44, 45, 46, 47, 48])) as answer) as asked),
  'stored|1', 'a Role''s first set is stored');
select is(pg_temp.w(pg_catalog.format('select outcome, changes_json from private.load_role_target_recommendation_changes(%L)', pg_temp.tid(6))) -> 'changes_json',
  pg_catalog.jsonb_build_object('currentSetId', (select set_row.id from app.role_target_recommendation_sets as set_row
      where set_row.role_id = pg_temp.tid(6) and set_row.set_number = 1),
    'currentSetNumber', 1, 'previousSetId', null, 'firstSet', true, 'movePlaces', 5,
    'entered', '[]'::pg_catalog.jsonb, 'left', '[]'::pg_catalog.jsonb, 'moved', '[]'::pg_catalog.jsonb),
  'the first set has no previous one and says so');
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'set_number')
  from (select pg_temp.pub(6, '{}'::uuid[], 'ranked', pg_temp.seqset(52, array[47, 41, 43, 44, 45, 46, 42, 49])) as answer) as asked),
  'stored|2', 'the next set is stored under the next number');
select is((select pg_catalog.concat_ws('|', change #>> '{firstSet}', change #>> '{movePlaces}',
    (select pg_catalog.string_agg((entry_value ->> 'rank') || ':' || (pg_catalog.right(entry_value ->> 'marketCompanyId', 4)::integer - 5000)::text, ',')
      from pg_catalog.jsonb_array_elements(change -> 'entered') as entry_row (entry_value)),
    (select pg_catalog.string_agg((entry_value ->> 'previousRank') || ':' || (pg_catalog.right(entry_value ->> 'marketCompanyId', 4)::integer - 5000)::text, ',')
      from pg_catalog.jsonb_array_elements(change -> 'left') as entry_row (entry_value)),
    (select pg_catalog.string_agg((entry_value ->> 'from') || '>' || (entry_value ->> 'to') || ':' || (pg_catalog.right(entry_value ->> 'marketCompanyId', 4)::integer - 5000)::text, ',')
      from pg_catalog.jsonb_array_elements(change -> 'moved') as entry_row (entry_value)))
  from (select pg_temp.w(pg_catalog.format('select changes_json from private.load_role_target_recommendation_changes(%L)', pg_temp.tid(6))) -> 'changes_json' as change) as asked),
  'false|5|8:49|8:48|7>1:47',
  'one company entered, one left, and only the one that moved 6 places counts as moved, not the one that moved 5');
select pg_temp.policy(905, 'role_target_move_places', 4);
select is((select pg_catalog.string_agg((entry_value ->> 'from') || '>' || (entry_value ->> 'to'), ',' order by (entry_value ->> 'to')::integer)
  from pg_catalog.jsonb_array_elements(pg_temp.w(pg_catalog.format('select changes_json from private.load_role_target_recommendation_changes(%L)',
    pg_temp.tid(6))) -> 'changes_json' -> 'moved') as entry_row (entry_value)),
  '7>1,2>7', 'a lower setting reports both: the places are read when the changes are read');
select pg_temp.policy(906, 'role_target_move_places', 5);

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer #>> '{set_json,setNumber}',
    (select pg_catalog.count(*)::text from pg_catalog.jsonb_object_keys(answer -> 'set_json')),
    (answer -> 'set_json' ? 'inputsFingerprint')::text, (answer::text like '%correlation%')::text,
    (answer -> 'set_json' ->> 'policyVersion'))
  from (select pg_temp.w(pg_catalog.format('select outcome, set_json, state_json from private.load_role_target_recommendations(%L)', pg_temp.tid(1))) as answer) as asked),
  'loaded|3|17|false|false|904', 'the current set is the highest number, with seventeen keys and neither the inputs fingerprint nor a correlation id');
select is((select pg_catalog.concat_ws('|', (select pg_catalog.count(*)::text from pg_catalog.jsonb_object_keys(entry_value)),
    entry_value ->> 'rank', entry_value ->> 'companyName', entry_value ->> 'score', entry_value ->> 'stageVerdict',
    entry_value #>> '{parts,openness,points}', entry_value #>> '{reasons,1,template}')
  from (select pg_temp.w(pg_catalog.format('select set_json from private.load_role_target_recommendations(%L)', pg_temp.tid(1))) -> 'set_json' -> 'entries' -> 0 as entry_value) as asked),
  '11|1|Alpha Co|4000|below|1000|openness_signal',
  'an entry carries eleven keys: the figures and the reasons as stored');
select pg_temp.x($q$update app.role_target_ranking_requests set settled_at = pg_catalog.now() - interval '1 hour'
  where role_id = '00000000-0000-4000-8000-000003770001' and idempotency_key <> 'auto:k6'$q$);
select is((select answer #>> '{state_json,lastSettled,outcome}' || '|' || coalesce(answer #>> '{state_json,pending}', '-')
  from (select pg_temp.w(pg_catalog.format('select outcome, set_json, state_json from private.load_role_target_recommendations(%L)', pg_temp.tid(1))) as answer) as asked),
  'stored|-', 'the state names the last settled request and no pending one');
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', coalesce(answer ->> 'set_json', '-'),
    answer #>> '{state_json,pending,reason}', coalesce(answer #>> '{state_json,lastSettled}', '-'))
  from (select pg_temp.w(pg_catalog.format('select outcome, set_json, state_json from private.load_role_target_recommendations(%L)', pg_temp.tid(2))) as answer) as asked),
  'loaded|-|first|-', 'a Role with no set answers loaded with none and says a request is pending');
select is((select pg_catalog.concat_ws('|', pg_temp.w(pg_catalog.format('select outcome from private.load_role_target_recommendations(%L)', pg_temp.tid(999))) ->> 'outcome',
    pg_temp.w(pg_catalog.format('select outcome from private.load_role_target_recommendation_changes(%L)', pg_temp.tid(999))) ->> 'outcome',
    coalesce(pg_temp.w(pg_catalog.format('select outcome, changes_json from private.load_role_target_recommendation_changes(%L)', pg_temp.tid(7))) ->> 'changes_json', '-'),
    pg_temp.w(pg_catalog.format('select outcome, changes_json from private.load_role_target_recommendation_changes(%L)', pg_temp.tid(7))) ->> 'outcome')),
  'role_not_found|role_not_found|-|loaded', 'a Role that is gone is not found, and a Role with no set has no changes');
select is((select pg_catalog.concat_ws('|',
    pg_temp.m(pg_catalog.format('select outcome from private.load_role_target_recommendations_for_member(%L, %L, %L)',
      pg_temp.tid(12), '00000000-0000-4000-8000-000000037702', pg_temp.tid(1))) ->> 'outcome',
    pg_temp.m(pg_catalog.format('select outcome from private.load_role_target_recommendations_for_member(%L, %L, %L)',
      pg_temp.tid(11), '00000000-0000-4000-8000-000000037702', pg_temp.tid(1))) ->> 'outcome',
    pg_temp.m(pg_catalog.format('select outcome from private.load_role_target_recommendations_for_member(%L, %L, %L)',
      pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(3))) ->> 'outcome',
    pg_temp.m(pg_catalog.format('select outcome from private.load_role_target_recommendations_for_member(%L, %L, %L)',
      pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(4))) ->> 'outcome',
    pg_temp.m(pg_catalog.format('select outcome from private.load_role_target_recommendation_changes_for_member(%L, %L, %L)',
      pg_temp.tid(12), '00000000-0000-4000-8000-000000037702', pg_temp.tid(1))) ->> 'outcome',
    pg_temp.m(pg_catalog.format('select outcome from private.load_role_target_recommendation_changes_for_member(%L, %L, %L)',
      pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(3))) ->> 'outcome')),
  'actor_forbidden|actor_forbidden|role_not_found|role_not_found|actor_forbidden|role_not_found',
  'the Member doors check the actor first and then the Role''s scope: no revoked Member, no archived Role or Role of an archived Company');
select is((select (member_answer -> 'set_json') = (worker_answer -> 'set_json')
    and (member_answer -> 'state_json') = (worker_answer -> 'state_json')
  from (select pg_temp.m(pg_catalog.format('select outcome, set_json, state_json from private.load_role_target_recommendations_for_member(%L, %L, %L)',
      pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(1))) as member_answer,
    pg_temp.w(pg_catalog.format('select outcome, set_json, state_json from private.load_role_target_recommendations(%L)', pg_temp.tid(1))) as worker_answer) as asked),
  true, 'an active Member reads the same set as the worker');
select is(pg_temp.m(pg_catalog.format('select outcome, changes_json from private.load_role_target_recommendation_changes_for_member(%L, %L, %L)',
    pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(6))) -> 'changes_json',
  pg_temp.w(pg_catalog.format('select outcome, changes_json from private.load_role_target_recommendation_changes(%L)', pg_temp.tid(6))) -> 'changes_json',
  'and the same changes');
-- The worker's reads of a set and of the changes between two sets while the market companies in them are gone:
-- the delete is undone, as the foreign keys and triggers are off so the company's own rows need not go too.
create function pg_temp.reads_without_companies() returns text language plpgsql as $function$
declare found_text text;
begin
  begin
    perform pg_temp.xr(pg_catalog.format('delete from app.market_companies where id in (%L, %L, %L)',
      pg_temp.mid(33), pg_temp.mid(48), pg_temp.mid(49)));
    found_text := pg_catalog.concat_ws('|',
      pg_temp.q(pg_catalog.format('select count(*)::text from app.market_companies where id in (%L, %L, %L)',
        pg_temp.mid(33), pg_temp.mid(48), pg_temp.mid(49))),
      (select pg_catalog.jsonb_array_length(read_row.set_json -> 'entries')::text || '|'
        || (pg_catalog.right(read_row.set_json #>> '{entries,2,marketCompanyId}', 4)::integer - 5000)::text || ':'
        || (read_row.set_json #>> '{entries,2,companyName}')
        from (select pg_temp.w(pg_catalog.format('select set_json from private.load_role_target_recommendations(%L)',
          pg_temp.tid(1))) -> 'set_json' as set_json) as read_row),
      (select (pg_catalog.right(change -> 'entered' -> 0 ->> 'marketCompanyId', 4)::integer - 5000)::text || ':'
          || (change -> 'entered' -> 0 ->> 'companyName') || '|'
          || (pg_catalog.right(change -> 'left' -> 0 ->> 'marketCompanyId', 4)::integer - 5000)::text || ':'
          || (change -> 'left' -> 0 ->> 'companyName')
        from (select pg_temp.w(pg_catalog.format('select changes_json from private.load_role_target_recommendation_changes(%L)',
          pg_temp.tid(6))) -> 'changes_json' as change) as read_row));
    raise exception using errcode = 'PT999', message = 'undo';
  exception when sqlstate 'PT999' then
    null;
  end;
  return found_text;
end
$function$;
grant execute on function pg_temp.reads_without_companies() to public;
select is(pg_temp.reads_without_companies(), '0|3|33:Charlie Co|49:n08|48:n08',
  'a set and its changes are read whole when a company in them is gone: its id and the name stored with it are answered');
select is((select pg_catalog.concat_ws('|', change ->> 'firstSet', change ->> 'currentSetNumber',
    pg_catalog.jsonb_array_length(change -> 'entered')::text, pg_catalog.jsonb_array_length(change -> 'left')::text,
    pg_catalog.jsonb_array_length(change -> 'moved')::text)
  from (select pg_temp.w(pg_catalog.format('select changes_json from private.load_role_target_recommendation_changes(%L)', pg_temp.tid(1))) -> 'changes_json' as change) as asked),
  'false|3|0|0|0', 'a set built from the same figures as the one before changes nothing');
select ok(pg_temp.refused('provena_web', pg_catalog.format('select * from private.load_role_target_recommendations(%L)', pg_temp.tid(1)))
  and pg_temp.refused('provena_worker', pg_catalog.format('select * from private.load_role_target_recommendations_for_member(%L, %L, %L)',
    pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(1)))
  and pg_temp.refused('provena_worker', pg_catalog.format('select * from private.role_target_set_json(NULL)'))
  and pg_temp.refused('provena_web', 'select * from private.read_role_target_candidates(NULL, NULL, NULL, NULL)'),
  'the read doors answer only their own runtime, and a helper answers no one');

-- ---------------------------------------------------------------------------
-- Companies a Role excludes do not fill the industry limit
-- ---------------------------------------------------------------------------

-- Role 4 has no market company of its own, so the labels of the company it names decide the industry: robotics.
-- The two best-scored robotics companies are covered by an exclusion of Role 4, and two lower ones are not.
create function pg_temp.robotics(p_role integer) returns text language sql as $function$
  select pg_catalog.concat_ws('|', answer #>> '{candidates_json,industry}', answer #>> '{candidates_json,industryTruncated}',
    pg_temp.company_line(answer))
  from (select pg_temp.cand(p_role, array['robo-seed.example'], '[]'::pg_catalog.jsonb, 'sales') as answer) as asked
$function$;
grant execute on function pg_temp.robotics(integer) to public;
select pg_temp.policy(907, 'role_target_industry_candidate_limit', 2);
select is(pg_temp.robotics(4),
  '["' || pg_temp.mid(53)::text || '", "' || pg_temp.mid(54)::text || '"]|false|50:-,53:-,54:-',
  'with a limit of two the covered companies that score highest are skipped before the cut, so the two eligible ones are listed and nothing is cut');
select pg_temp.policy(908, 'role_target_industry_candidate_limit', 1);
select is(pg_temp.robotics(4), '["' || pg_temp.mid(53)::text || '"]|true|50:-,53:-',
  'with a limit of one the best eligible company is listed and the list says it was cut');
select pg_temp.policy(909, 'role_target_industry_candidate_limit', 100);
select is(pg_temp.robotics(4),
  '["' || pg_temp.mid(53)::text || '", "' || pg_temp.mid(54)::text || '"]|false|50:-,53:-,54:-',
  'and with the default limit the covered companies are not listed either');
-- More covered companies than the door reads: it reads the best thousand, lists none of them and says it cut.
create function pg_temp.robotics_beyond_the_scan() returns text language plpgsql as $function$
declare found_text text;
begin
  begin
    perform pg_temp.x($q$insert into app.market_companies (id, exa_company_id, name, domain, industries,
        latest_headcount, entry_reason, tracking_status, openness_score, openness_scored_on,
        openness_policy_version_id, openness_rule_version)
      select pg_catalog.gen_random_uuid(), 'exa-377-bulk-' || n::text, 'Robo Excluded Bulk ' || n::text,
        'robo-bulk-' || n::text || '.example', array['robotics'], 100, 'role_target', 'tracked', 95,
        pg_temp.today(), 'a5000000-0000-4000-8000-000000000001'::uuid, 'market-signal-rules-v1'
      from generate_series(1, 1001) as n$q$);
    perform pg_temp.x($q$insert into app.market_signals (id, market_company_id, kind, function_key, origin,
        strength, occurred_on, is_live, source_url, evidence_json, dedupe_key)
      select pg_catalog.gen_random_uuid(), company_row.id, 'layoffs', null, 'news_research', 'low',
        pg_temp.today() - 4, true, 'https://news.example.test/bulk-' || company_row.exa_company_id,
        '{"schemaVersion": 1, "taskId": "PRIVATE_TASK_ID", "scope": "company", "detail": "scale_small",
          "leaderRole": null, "publisher": "news.example.test"}'::pg_catalog.jsonb,
        'layoffs::' || company_row.exa_company_id
      from app.market_companies as company_row where company_row.exa_company_id like 'exa-377-bulk-%'$q$);
    found_text := pg_temp.robotics(4);
    raise exception using errcode = 'PT999', message = 'undo';
  exception when sqlstate 'PT999' then
    null;
  end;
  return found_text;
end
$function$;
grant execute on function pg_temp.robotics_beyond_the_scan() to public;
select is(pg_temp.robotics_beyond_the_scan(), '[]|true|50:-',
  'when a thousand and one covered companies outscore the rest the door reads the first thousand, lists none and says it cut');

-- ---------------------------------------------------------------------------
-- The tables' own checks and the immutability of a set
-- ---------------------------------------------------------------------------

create function pg_temp.set_row(p_overrides jsonb) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(), 'role_id', pg_temp.tid(2),
    'set_number', 1, 'inputs_fingerprint', pg_temp.fp(60), 'brief_fingerprint', pg_temp.fp(61),
    'function_key', 'sales', 'study_id', null, 'study_used', false, 'thin_inputs', true,
    'thin_reason', 'no_study', 'policy_version_id', (select policy_row.id from app.talent_intelligence_policy_versions as policy_row
      where policy_row.version_number = 1), 'outcome_scope', null, 'outcome_kind_basis', null,
    'stage_checked', true, 'unavailable_parts', '[]'::pg_catalog.jsonb,
    'exclusions_json', '{"client": 0, "roleExclusion": 0, "aboveClient": 0, "unresolvedNamed": 0, "namedOverflow": 0,
      "untrackedFeeders": 0, "nameOnlyFeeders": 0, "withoutReason": 0, "overLimit": 0, "industryTruncated": 0}'::pg_catalog.jsonb,
    'untracked_feeder_provider_ids', '[]'::pg_catalog.jsonb,
    'hints_json', '{"schemaVersion": 1, "studyId": null, "studyQuality": null, "earlyJoinRule": {}, "titleVariants": [],
      "feeders": [], "usualTimeInRole": null}'::pg_catalog.jsonb,
    'entry_count', 0, 'correlation_id', pg_temp.tid(9100), 'built_at', pg_catalog.now()) || p_overrides
$function$;
create function pg_temp.set_sql(p_overrides jsonb) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.role_target_recommendation_sets
    select * from pg_catalog.jsonb_populate_record(null::app.role_target_recommendation_sets, %L::pg_catalog.jsonb)$q$,
    pg_temp.set_row(p_overrides))
$function$;
create function pg_temp.entry_row(p_overrides jsonb) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object('set_id', (select set_row.id from app.role_target_recommendation_sets as set_row
      where set_row.role_id = pg_temp.tid(1) and set_row.set_number = 1), 'rank', 90,
    'market_company_id', pg_temp.mid(41), 'company_name', 'Valid Name', 'score', 100,
    'sources', '["named"]'::pg_catalog.jsonb, 'parts_json', '{"named": {"value": 1, "points": 1}}'::pg_catalog.jsonb,
    'reasons_json', '[{"part": "named", "template": "named_in_brief", "values": {}}]'::pg_catalog.jsonb,
    'unavailable_parts', '[]'::pg_catalog.jsonb, 'openness_state', null, 'openness_score', null,
    'stage_verdict', null) || p_overrides
$function$;
create function pg_temp.entry_sql(p_overrides jsonb) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.role_target_recommendations
    select * from pg_catalog.jsonb_populate_record(null::app.role_target_recommendations, %L::pg_catalog.jsonb)$q$,
    pg_temp.entry_row(p_overrides))
$function$;
create function pg_temp.request_sql(p_overrides jsonb) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.role_target_ranking_requests
    select * from pg_catalog.jsonb_populate_record(null::app.role_target_ranking_requests, %L::pg_catalog.jsonb)$q$,
    pg_catalog.jsonb_build_object('id', pg_catalog.gen_random_uuid(), 'role_id', pg_temp.tid(2), 'reason', 'first',
      'requested_by_member_id', null, 'idempotency_key', 'check-' || pg_catalog.gen_random_uuid()::text,
      'correlation_id', pg_temp.tid(9100), 'requested_at', pg_catalog.now(), 'settled_at', null,
      'settled_outcome', null, 'settled_set_id', null, 'retrigger_count', 0, 'retrigger_reason', null,
      'retrigger_member_id', null) || p_overrides)
$function$;
grant execute on function pg_temp.set_row(jsonb), pg_temp.set_sql(jsonb), pg_temp.entry_row(jsonb),
  pg_temp.entry_sql(jsonb), pg_temp.request_sql(jsonb) to public;
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_temp.set_sql(attempt.overrides)), ',' order by attempt.label)
  from (values
    ('a_valid', '{}'::pg_catalog.jsonb),
    ('b_number_zero', '{"set_number": 0}'::pg_catalog.jsonb),
    ('c_fingerprint', '{"inputs_fingerprint": "abc"}'::pg_catalog.jsonb),
    ('d_unknown_function', '{"function_key": "wizardry"}'::pg_catalog.jsonb),
    ('e_study_used_without_study', '{"study_used": true, "thin_inputs": false, "thin_reason": null}'::pg_catalog.jsonb),
    ('f_thin_without_reason', '{"thin_reason": null}'::pg_catalog.jsonb),
    ('g_thin_but_study_used', '{"study_used": true, "study_id": "00000000-0000-4000-8000-000003776001"}'::pg_catalog.jsonb),
    ('h_unknown_thin_reason', '{"thin_reason": "tired"}'::pg_catalog.jsonb),
    ('i_scope_without_basis', '{"outcome_scope": "pooled"}'::pg_catalog.jsonb),
    ('j_unknown_scope', '{"outcome_scope": "world", "outcome_kind_basis": "role_kind"}'::pg_catalog.jsonb),
    ('k_unknown_part', '{"unavailable_parts": ["telepathy"]}'::pg_catalog.jsonb),
    ('l_part_twice', '{"unavailable_parts": ["named", "named"]}'::pg_catalog.jsonb),
    ('m_counts_missing_key', '{"exclusions_json": {"client": 0}}'::pg_catalog.jsonb),
    ('n_untracked_id', '{"untracked_feeder_provider_ids": ["012"]}'::pg_catalog.jsonb),
    ('o_hints_without_version', '{"hints_json": {"studyId": null}}'::pg_catalog.jsonb),
    ('p_entry_count', '{"entry_count": 501}'::pg_catalog.jsonb),
    ('q_duplicate_number', '{"role_id": "00000000-0000-4000-8000-000003770001", "set_number": 1}'::pg_catalog.jsonb)) as attempt (label, overrides)),
  'a_valid=ok,b_number_zero=role_target_recommendation_sets_number_check,c_fingerprint=role_target_recommendation_sets_fingerprint_check,d_unknown_function=role_target_recommendation_sets_function_check,e_study_used_without_study=role_target_recommendation_sets_study_used_check,f_thin_without_reason=role_target_recommendation_sets_thin_inputs_check,g_thin_but_study_used=role_target_recommendation_sets_thin_inputs_check,h_unknown_thin_reason=role_target_recommendation_sets_thin_reason_check,i_scope_without_basis=role_target_recommendation_sets_outcome_scope_check,j_unknown_scope=role_target_recommendation_sets_outcome_scope_check,k_unknown_part=role_target_recommendation_sets_unavailable_check,l_part_twice=role_target_recommendation_sets_unavailable_check,m_counts_missing_key=role_target_recommendation_sets_exclusions_check,n_untracked_id=role_target_recommendation_sets_untracked_check,o_hints_without_version=role_target_recommendation_sets_hints_check,p_entry_count=role_target_recommendation_sets_entry_count_check,q_duplicate_number=role_target_recommendation_sets_role_number_key',
  'a set row is refused with the constraint that holds each rule');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_temp.entry_sql(attempt.overrides)), ',' order by attempt.label)
  from (values
    ('a_valid', '{}'::pg_catalog.jsonb),
    ('b_rank_zero', '{"rank": 0}'::pg_catalog.jsonb),
    ('c_name_untrimmed', '{"company_name": " Padded"}'::pg_catalog.jsonb),
    ('d_score_over', '{"score": 50001}'::pg_catalog.jsonb),
    ('e_no_sources', '{"sources": []}'::pg_catalog.jsonb),
    ('f_unknown_source', '{"sources": ["rumour"]}'::pg_catalog.jsonb),
    ('g_parts_not_object', '{"parts_json": []}'::pg_catalog.jsonb),
    ('h_unknown_part_key', '{"parts_json": {"luck": {}}}'::pg_catalog.jsonb),
    ('i_no_reasons', '{"reasons_json": []}'::pg_catalog.jsonb),
    ('j_nine_reasons', pg_catalog.jsonb_build_object('reasons_json', (select pg_catalog.jsonb_agg('{}'::pg_catalog.jsonb) from generate_series(1, 9)))),
    ('k_unknown_state', '{"openness_state": "warm"}'::pg_catalog.jsonb),
    ('l_state_without_score', '{"openness_state": "current"}'::pg_catalog.jsonb),
    ('m_score_without_state', '{"openness_score": 5}'::pg_catalog.jsonb),
    ('n_unknown_verdict', '{"stage_verdict": "above_client"}'::pg_catalog.jsonb),
    ('o_same_company_twice', '{"rank": 91, "market_company_id": "00000000-0000-4000-8000-000003775031"}'::pg_catalog.jsonb),
    ('p_same_rank_twice', '{"rank": 1}'::pg_catalog.jsonb)) as attempt (label, overrides)),
  'a_valid=ok,b_rank_zero=role_target_recommendations_rank_check,c_name_untrimmed=role_target_recommendations_name_check,d_score_over=role_target_recommendations_score_check,e_no_sources=role_target_recommendations_sources_check,f_unknown_source=role_target_recommendations_sources_check,g_parts_not_object=role_target_recommendations_parts_check,h_unknown_part_key=role_target_recommendations_parts_check,i_no_reasons=role_target_recommendations_reasons_check,j_nine_reasons=role_target_recommendations_reasons_check,k_unknown_state=role_target_recommendations_openness_state_check,l_state_without_score=role_target_recommendations_openness_score_check,m_score_without_state=role_target_recommendations_openness_score_check,n_unknown_verdict=role_target_recommendations_stage_verdict_check,o_same_company_twice=role_target_recommendations_company_key,p_same_rank_twice=role_target_recommendations_pkey',
  'an entry row is refused with the constraint that holds each rule');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(pg_temp.request_sql(attempt.overrides)), ',' order by attempt.label)
  from (values
    ('a_valid', '{}'::pg_catalog.jsonb),
    ('b_unknown_reason', '{"reason": "boredom"}'::pg_catalog.jsonb),
    ('c_member_reason_without_member', '{"reason": "member"}'::pg_catalog.jsonb),
    ('d_member_without_member_reason', '{"requested_by_member_id": "00000000-0000-4000-8000-000003770011"}'::pg_catalog.jsonb),
    ('e_empty_key', '{"idempotency_key": ""}'::pg_catalog.jsonb),
    ('f_settled_without_time', '{"settled_outcome": "brief_not_ready"}'::pg_catalog.jsonb),
    ('g_time_without_outcome', '{"settled_at": "2026-01-01T00:00:00Z"}'::pg_catalog.jsonb),
    ('h_unknown_outcome', '{"settled_at": "2026-01-01T00:00:00Z", "settled_outcome": "shrugged"}'::pg_catalog.jsonb),
    ('i_stored_without_set', '{"settled_at": "2026-01-01T00:00:00Z", "settled_outcome": "stored"}'::pg_catalog.jsonb),
    ('j_unchanged_without_set', '{"settled_at": "2026-01-01T00:00:00Z", "settled_outcome": "unchanged"}'::pg_catalog.jsonb),
    ('k_set_without_store', '{"settled_at": "2026-01-01T00:00:00Z", "settled_outcome": "brief_not_ready", "settled_set_id": "00000000-0000-4000-8000-000003770001"}'::pg_catalog.jsonb),
    ('l_key_twice', pg_catalog.jsonb_build_object('idempotency_key', 'auto:k1')),
    ('m_retrigger_count_negative', '{"retrigger_count": -1}'::pg_catalog.jsonb),
    ('n_retrigger_without_reason', '{"retrigger_count": 1}'::pg_catalog.jsonb),
    ('o_retrigger_reason_without_count', '{"retrigger_reason": "first"}'::pg_catalog.jsonb),
    ('p_unknown_retrigger_reason', '{"retrigger_count": 1, "retrigger_reason": "boredom"}'::pg_catalog.jsonb),
    ('q_member_retrigger_without_member', '{"retrigger_count": 1, "retrigger_reason": "member"}'::pg_catalog.jsonb),
    ('r_retrigger_member_without_member_reason', '{"retrigger_count": 1, "retrigger_reason": "first", "retrigger_member_id": "00000000-0000-4000-8000-000003770011"}'::pg_catalog.jsonb),
    ('s_valid_member_retrigger', '{"retrigger_count": 2, "retrigger_reason": "member", "retrigger_member_id": "00000000-0000-4000-8000-000003770011"}'::pg_catalog.jsonb)) as attempt (label, overrides)),
  'a_valid=ok,b_unknown_reason=role_target_ranking_requests_reason_check,c_member_reason_without_member=role_target_ranking_requests_member_check,d_member_without_member_reason=role_target_ranking_requests_member_check,e_empty_key=role_target_ranking_requests_key_check,f_settled_without_time=role_target_ranking_requests_settled_check,g_time_without_outcome=role_target_ranking_requests_settled_check,h_unknown_outcome=role_target_ranking_requests_outcome_check,i_stored_without_set=role_target_ranking_requests_set_check,j_unchanged_without_set=role_target_ranking_requests_set_check,k_set_without_store=role_target_ranking_requests_set_check,l_key_twice=role_target_ranking_requests_key_key,m_retrigger_count_negative=role_target_ranking_requests_retrigger_check,n_retrigger_without_reason=role_target_ranking_requests_retrigger_check,o_retrigger_reason_without_count=role_target_ranking_requests_retrigger_check,p_unknown_retrigger_reason=role_target_ranking_requests_retrigger_check,q_member_retrigger_without_member=role_target_ranking_requests_retrigger_check,r_retrigger_member_without_member_reason=role_target_ranking_requests_retrigger_check,s_valid_member_retrigger=ok',
  'a request row is refused with the constraint that holds each rule');
select is((select pg_catalog.string_agg(attempt.label || '=' || pg_temp.trap(attempt.statement), ',' order by attempt.label)
  from (values
    ('a_set_update', 'update app.role_target_recommendation_sets set function_key = ''sales'''),
    ('b_set_delete', 'delete from app.role_target_recommendation_sets'),
    ('c_entry_update', 'update app.role_target_recommendations set score = score'),
    ('d_entry_delete', 'delete from app.role_target_recommendations'),
    ('e_cursor_second_walk', 'insert into app.role_target_ranking_cursors (walk) values (''other'')'),
    ('f_cursor_negative', 'update app.role_target_ranking_cursors set scanned_total = -1'),
    ('g_cursor_lap_without_time', 'update app.role_target_ranking_cursors set laps_completed = 1, last_lap_completed_at = null')) as attempt (label, statement)),
  'a_set_update=55000,b_set_delete=55000,c_entry_update=55000,d_entry_delete=55000,e_cursor_second_walk=role_target_ranking_cursors_walk_check,f_cursor_negative=role_target_ranking_cursors_counts_check,g_cursor_lap_without_time=role_target_ranking_cursors_lap_check',
  'a set and its entries can never be updated or deleted, and the cursor refuses a second walk, a negative count and a lap without a time');
select is(pg_temp.q($q$select (select count(*) from app.role_target_recommendation_sets)::text || '/'
  || (select count(*) from app.role_target_recommendations)::text$q$), '5/25',
  'and none of those attempts changed a row: five sets (three of one Role, two of another) and twenty-five entries');

-- ---------------------------------------------------------------------------
-- The named-company rule the role study shares
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.string_agg(named_row.ordinal::text || ':' || named_row.resolution || ':'
    || coalesce((pg_catalog.right(named_row.market_company_id::text, 4)::integer - 5000)::text, '-'), ',' order by named_row.ordinal)
  from private.talent_named_market_companies(array['https://www.named-one.example/', 'NAMED TWO ', 'Twin Co',
    'No Such Company', '  ']) as named_row$q$),
  '1:domain:2,2:name:3,3:ambiguous:-,4:unmatched:-,5:unmatched:-',
  'a text resolves by a known host, else by exactly one name once trimmed and lower-cased, and the rule answers every text it is given');
select pg_temp.x($q$insert into app.role_talent_studies (id, role_id, brief_fingerprint, request_reason, idempotency_key,
    correlation_id)
  values ('00000000-0000-4000-8000-000003776002', '00000000-0000-4000-8000-000003770007', repeat('3', 64), 'first',
    'rt-study-2', '00000000-0000-4000-8000-000003779100')$q$);
select is((select pg_catalog.concat_ws('|', answer ->> 'outcome', answer #>> '{companies_json,client,marketCompanyId}',
    pg_catalog.jsonb_array_length(answer #> '{companies_json,named}')::text, answer #>> '{companies_json,unresolvedNamedCount}',
    (select pg_catalog.string_agg(right(named_value ->> 'marketCompanyId', 4), ',' order by named_value ->> 'marketCompanyId')
      from pg_catalog.jsonb_array_elements(answer #> '{companies_json,named}') as named_row (named_value)))
  from (select pg_temp.w(pg_catalog.format('select outcome, companies_json from private.read_role_talent_study_companies(%L, %L, %L::pg_catalog.text[])',
    pg_temp.tid(6002), 'client-a.example', array['named-one.example', 'Named Two', 'Twin Co', 'Missing Co'])) as answer) as asked),
  'read|' || pg_temp.mid(1)::text || '|2|2|5002,5003',
  'the role study''s companies read still answers as before: the two companies the texts name, two it could not resolve, and the client');

-- ---------------------------------------------------------------------------
-- A trigger that finds a request pending is not lost when the run settles it on older inputs
-- ---------------------------------------------------------------------------

-- Role 8 has no request yet. A Member's request, the pending ones of a Role in one text (their count, then each
-- one's reason, whether the Member asked and the first nine characters of its key), the retriggers the newest
-- pending request carries, and the events written for the Role.
create function pg_temp.mreq(p_role integer, p_key text) returns jsonb language sql as $function$
  select pg_temp.m(pg_catalog.format(
    'select outcome, request_id from private.request_role_target_ranking_for_member(%L, %L, %L, %L, %L)',
    pg_temp.tid(11), '00000000-0000-4000-8000-000000037701', pg_temp.tid(p_role), p_key, pg_temp.tid(9100)))
$function$;
create function pg_temp.pending(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || '|' || coalesce(pg_catalog.string_agg(
      request_row.reason || ':' || coalesce((request_row.requested_by_member_id = %L)::text, '-') || ':'
      || pg_catalog.left(request_row.idempotency_key, 9), ',' order by request_row.requested_at, request_row.id), '-')
    from app.role_target_ranking_requests as request_row
    where request_row.role_id = %L and request_row.settled_at is null$q$, pg_temp.tid(11), pg_temp.tid(p_role)))
$function$;
create function pg_temp.pending_id(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.id::text from app.role_target_ranking_requests as request_row
    where request_row.role_id = %L and request_row.settled_at is null
    order by request_row.requested_at desc, request_row.id desc limit 1$q$, pg_temp.tid(p_role)))::uuid
$function$;
create function pg_temp.retriggers(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select request_row.retrigger_count::text || '|'
      || coalesce(request_row.retrigger_reason, '-') || '|'
      || coalesce((request_row.retrigger_member_id = %L)::text, '-')
    from app.role_target_ranking_requests as request_row
    where request_row.role_id = %L and request_row.settled_at is null
    order by request_row.requested_at desc, request_row.id desc limit 1$q$, pg_temp.tid(11), pg_temp.tid(p_role)))
$function$;
create function pg_temp.events(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.outbox_events
    where aggregate_type = 'role_target_ranking_request' and payload_json ->> 'roleId' = %L$q$, pg_temp.tid(p_role)::text))
$function$;
-- The publish door, then the Role's pending requests: the answer is outcome, set number, requests settled and
-- whether a follow-up was written, then what is pending.
create function pg_temp.pubs(p_role integer, p_ids uuid[], p_outcome text, p_set jsonb, p_seen integer)
returns text language plpgsql as $function$
declare answer jsonb;
begin
  answer := pg_temp.pub(p_role, p_ids, p_outcome, p_set, p_seen);
  return pg_catalog.concat_ws('|', answer ->> 'outcome', answer ->> 'set_number', answer ->> 'settled_count',
    answer ->> 'follow_up_requested') || '/' || pg_temp.pending(p_role);
end
$function$;
grant execute on function pg_temp.mreq(integer, text), pg_temp.pending(integer), pg_temp.pending_id(integer),
  pg_temp.retriggers(integer), pg_temp.events(integer), pg_temp.pubs(integer, uuid[], text, jsonb, integer) to public;

select is(pg_temp.req(8, 'first', 'r8a') ->> 'outcome', 'requested', 'a ranking is requested for Role 8');
select is(pg_temp.req(8, 'outcomes_changed', 'r8b') ->> 'outcome', 'already_pending', 'a trigger finds it pending');
select is(pg_temp.req(8, 'openness_changed', 'r8c') ->> 'outcome', 'already_pending', 'and so does another');
select is(pg_temp.retriggers(8), '2|openness_changed|-',
  'each is counted on the pending request, with the reason of the latest and no Member');
select is(pg_temp.mreq(8, 'mk8') ->> 'outcome', 'already_pending', 'a Member''s refresh finds it pending too');
select is(pg_temp.req(8, 'brief_changed', 'r8d') ->> 'outcome', 'already_pending', 'and so does a later trigger of a job');
select is(pg_temp.retriggers(8), '4|member|true',
  'a Member''s refresh stays the reason of the retriggers, with the Member, whatever comes after it');
select is(pg_temp.w(pg_catalog.format('select outcome, pending_request_ids, retriggers_seen from private.load_role_target_ranking_state(%L)',
  pg_temp.tid(8))) ->> 'retriggers_seen', '4', 'the state door gives a run the retriggers it saw');
select is(pg_temp.pubs(8, array[pg_temp.request_id('auto:r8a')], 'ranked', pg_temp.mkset(70), 4), 'stored|1|1|false/0|-',
  'a run that read its state after the triggers settles on them and asks for nothing more');
select is(pg_temp.req(8, 'study_completed', 'r8e') ->> 'outcome', 'requested', 'a new request is made once that one is settled');
select is(pg_temp.req(8, 'outcomes_changed', 'r8f') ->> 'outcome', 'already_pending',
  'a trigger finds it pending after the run that will settle it read its state, having seen no retrigger');
select is(pg_temp.pubs(8, array[pg_temp.request_id('auto:r8e')], 'ranked', pg_temp.mkset(71), 0),
  'stored|2|1|true/1|outcomes_changed:-:followup:',
  'the run settles on the older inputs and, because the request carries a retrigger it did not see, writes a follow-up with its reason');
select is(pg_temp.events(8), '3', 'and the follow-up has its event, so the Role is ranked again');
select pg_temp.mreq(8, 'mk8b');
select is(pg_temp.pubs(8, array[pg_temp.pending_id(8)], 'ranked', pg_temp.mkset(72), 0),
  'stored|3|1|true/1|member:true:followup:',
  'a Member''s refresh that found the follow-up pending is recovered the same way, as a Member''s request');
select pg_temp.req(8, 'first', 'r8h');
select is(pg_temp.pubs(8, array[pg_temp.pending_id(8)], 'ranked', pg_temp.mkset(72), 0),
  'unchanged|3|1|true/1|first:-:followup:',
  'a run that finds nothing changed still follows up a trigger it did not see');
select pg_temp.req(8, 'brief_changed', 'r8i');
select is(pg_temp.pubs(8, array[pg_temp.pending_id(8)], 'brief_not_ready', null, 0),
  'settled|1|true/1|brief_changed:-:followup:',
  'so does a run that settles a request because the brief is not ready');
select pg_temp.req(8, 'first', 'r8j');
select is(pg_temp.pubs(8, array[pg_temp.pending_id(8)], 'role_unavailable', null, 0), 'settled|1|false/0|-',
  'but not one that settles because the Role is unavailable');
select pg_temp.req(8, 'first', 'r8k');
select pg_temp.x($q$update app.role_target_ranking_requests set requested_at = pg_catalog.now() - interval '61 minutes'
  where idempotency_key = 'auto:r8k'$q$);
select pg_temp.req(8, 'brief_changed', 'r8l');
select is(pg_temp.pubs(8, array[pg_temp.request_id('auto:r8k')], 'brief_not_ready', null, 0),
  'settled|1|false/1|brief_changed:-:auto:r8l',
  'a request made after the run read its state stays pending and no second one is written');
select is((select pg_catalog.concat_ws('|', pg_temp.w(pg_catalog.format(
      'select outcome from private.publish_role_target_recommendations(%L, ''{}''::pg_catalog.uuid[], ''brief_not_ready'', NULL, NULL, %L, NULL::pg_catalog.int4)',
      pg_temp.tid(8), pg_temp.tid(9100))) ->> 'outcome',
    pg_temp.w(pg_catalog.format(
      'select outcome from private.publish_role_target_recommendations(%L, ''{}''::pg_catalog.uuid[], ''brief_not_ready'', NULL, NULL, %L, -1)',
      pg_temp.tid(8), pg_temp.tid(9100))) ->> 'outcome')),
  'invalid_request|invalid_request', 'a run must say how many retriggers it saw, and not fewer than none');

select * from finish();
rollback;
