-- PRO-789. A role_personas Role gets its rounds from a second function, so the database tells the
-- two round functions apart by the job type of the cycle's job run and by the cycle's persona mode,
-- and exactly one of them can claim a given cycle. One door opens the round and pins the brief, the
-- policy, the Role Brain version and the lessons version; two doors claim it for a step (the first
-- refreshes the target list as the per-company claim does); one moves it to searching and judging,
-- one closes it with its counts and pins, one dead-letters it; one reads where the persona writer
-- stands for it, and a web door reads the cycle panel for either mode. Every scenario below runs in a
-- subtransaction that is undone unless it says it commits, so a few fixtures serve many attempts.
begin;
select plan(80);

create temporary table round_objects (signature text primary key, runtime_role text) on commit drop;
insert into round_objects (signature, runtime_role) values
  ('private.open_autonomous_sourcing_persona_cycle(uuid, uuid, text, uuid, uuid, uuid)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_persona_cycle(uuid, boolean)', 'provena_worker'),
  ('private.claim_autonomous_sourcing_persona_cycle_stage_lookups(uuid, text)', 'provena_worker'),
  ('private.move_autonomous_sourcing_persona_cycle_stage(uuid, uuid, text)', 'provena_worker'),
  ('private.finalize_autonomous_sourcing_persona_cycle(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_persona_cycle(uuid)', 'provena_worker'),
  ('private.load_autonomous_sourcing_persona_cycle_writer(uuid)', 'provena_worker'),
  ('private.load_autonomous_sourcing_cycle_panel(uuid, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_persona_cycle_counts(uuid)', null),
  ('private.not_reach_autonomous_sourcing_persona_searches(uuid)', null);
grant select on round_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from round_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  10, 'the eight doors and the two helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261129214437'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from round_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'seven doors run only as the worker, the panel only as the web and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join round_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and (proc_row.proconfig is distinct from array['search_path=""']::text[] or not proc_row.prosecdef)),
  0, 'every object is security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join round_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_persona_cycle_counts:s,claim_autonomous_sourcing_persona_cycle:v,'
  || 'claim_autonomous_sourcing_persona_cycle_stage_lookups:v,dead_letter_autonomous_sourcing_persona_cycle:v,'
  || 'finalize_autonomous_sourcing_persona_cycle:v,load_autonomous_sourcing_cycle_panel:s,'
  || 'load_autonomous_sourcing_persona_cycle_writer:s,move_autonomous_sourcing_persona_cycle_stage:v,'
  || 'not_reach_autonomous_sourcing_persona_searches:v,open_autonomous_sourcing_persona_cycle:v',
  'the two reads and the counts helper are stable and every door that writes is volatile');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('open_autonomous_sourcing_persona_cycle',
      'claim_autonomous_sourcing_persona_cycle',
      'claim_autonomous_sourcing_persona_cycle_stage_lookups',
      'move_autonomous_sourcing_persona_cycle_stage',
      'finalize_autonomous_sourcing_persona_cycle',
      'dead_letter_autonomous_sourcing_persona_cycle')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies')),
  6, 'every door that writes takes the Company for share before the Role for no key update');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('claim_autonomous_sourcing_persona_cycle',
      'claim_autonomous_sourcing_persona_cycle_stage_lookups')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid),
      'run-autonomous-sourcing-persona-cycle-v1') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid),
      'persona_mode <> ''role_personas''') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid),
      'run-autonomous-sourcing-cycle-v1') = 0),
  2, 'both claim doors filter on the persona round job type and the persona mode, and name no other job type');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.job_runs'::pg_catalog.regclass
    and constraint_row.conname = 'job_runs_autonomous_sourcing_persona_cycle_shape_check'
    and constraint_row.convalidated), 1,
  'the persona round job run check exists and is validated');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid in (
      select pg_catalog.to_regprocedure(object_row.signature) from round_objects as object_row)
    and description_row.description like '%PRO-789%'), 10,
  'every door and helper names this change in its comment');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  cross join (values ('app.autonomous_sourcing_cycles'), ('app.job_runs')) as table_row(table_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, table_row.table_name, privilege.privilege_name)),
  0, 'the runtime roles still hold no privilege on the cycle and job run tables');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values ('00000000-0000-4000-8000-000000036901');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000369' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.pid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2000 + p_n) $function$;
create function pg_temp.vid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2100 + p_n) $function$;
create function pg_temp.sid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(8000 + p_n) $function$;
create function pg_temp.fp(p_n integer) returns text language sql immutable as $function$
  select pg_catalog.md5('fp' || p_n::text) || pg_catalog.md5('fq' || p_n::text) $function$;
-- The request key and the correlation id of attempt n.
create function pg_temp.rk(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(900 + p_n) $function$;
create function pg_temp.corr() returns uuid language sql immutable as $function$
  select pg_temp.tid(999) $function$;
grant execute on function pg_temp.tid(integer), pg_temp.pid(integer), pg_temp.vid(integer),
  pg_temp.sid(integer), pg_temp.fp(integer), pg_temp.rk(integer), pg_temp.corr() to public;

-- Runs a statement as the owner and returns its first column.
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
-- One scenario: the setup runs as the owner, each call (a select returning text) as the given role,
-- the last statement as the owner; the answers are joined with a bar. Nothing is kept. A call that
-- raises ends the scenario with its SQLSTATE.
create function pg_temp.scene_as(p_role text, p_setup text, p_calls text[], p_after text default null)
returns text language plpgsql
as $function$
declare
  caller text := current_user;
  answers text[] := array[]::text[];
  call_sql text;
  one_answer text;
  joined text;
begin
  begin
    set local role provena_migrator;
    if p_setup is not null then execute p_setup; end if;
    execute pg_catalog.format('set local role %I', p_role);
    foreach call_sql in array p_calls loop
      execute call_sql into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end loop;
    set local role provena_migrator;
    if p_after is not null then
      execute p_after into one_answer;
      answers := answers || coalesce(one_answer, 'null');
    end if;
    joined := pg_catalog.array_to_string(answers, ' | ');
    raise exception using errcode = 'PT999', message = 'undo';
  exception
    when sqlstate 'PT999' then null;
    when others then
      joined := pg_catalog.array_to_string(answers, ' | ') || ' | raised ' || sqlstate;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return joined;
end
$function$;
create function pg_temp.scene(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_worker', p_setup, p_calls, p_after) $function$;
-- Runs a statement as the owner, which returns no data.
create function pg_temp.x(p_sql text) returns text language plpgsql
as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  execute p_sql;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text),
  pg_temp.scene_as(text, text, text[], text), pg_temp.scene(text, text[], text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000036901', 'round-active@example.test', 'Active Member', 'active');
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Round Client', 'round-client', 'https://www.roundclient.example.test/about', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'round-fixture', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

-- Role p_n of Company 21 with an approved Role Brain naming two target companies, a switch that is on
-- and, in the role_personas mode, a brief of the sources as they stand.
create function pg_temp.mk_role(p_n integer, p_mode text) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Round Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'round-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
    origin_kind, created_by_member_id)
  values (approved_id, 'target-1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'target-2', 'target_company', 'Brightwell', 1, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at, persona_mode) values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now(), p_mode);
  if p_mode = 'role_personas' then
    insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
      company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
    values (pg_temp.tid(p_n * 100 + 71), pg_temp.tid(p_n * 100), 'role_brain', approved_id, pg_temp.tid(51),
      (select stage_row.lock_version from app.client_company_stages as stage_row
        where stage_row.company_id = pg_temp.tid(21)), 1,
      pg_catalog.jsonb_build_object('schemaVersion', 1,
        'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_n * 100), 'companyId', pg_temp.tid(21),
          'title', 'Round Role ' || p_n::text),
        'mustHaves', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'id', 'm1', 'sourceKey', 'must_have:1', 'text', 'Five years running payment systems')),
        'niceToHaves', '[]'::jsonb, 'antiPatterns', '[]'::jsonb, 'targetBackgrounds', '[]'::jsonb,
        'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
        'seniority', pg_catalog.jsonb_build_object(
          'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
          'texts', '[]'::jsonb),
        'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
          'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
          'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
            'fundingTotalUsd', null, 'growthBasisPoints', null))),
      pg_catalog.md5('round-brief-' || p_n::text) || pg_catalog.md5('round-brief-x-' || p_n::text));
  end if;
end
$function$;
-- Role 1 is the Role under test, Role 2 stays per_company, Role 3 is a second role_personas Role.
select pg_temp.mk_role(1, 'role_personas');
select pg_temp.mk_role(2, 'per_company');
select pg_temp.mk_role(3, 'role_personas');

-- Target companies: 1101 and 1102 of Role 1 can be searched.
insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
  status_reason, provider_company_id) values
  (pg_temp.tid(1101), pg_temp.tid(100), 'Aurora Pay Exa', 'aurora.example.test', 'recommended', 'queued', null, 'prov-1101'),
  (pg_temp.tid(1102), pg_temp.tid(100), 'Brightwell Exa', 'brightwell.example.test', 'recommended', 'queued', null, 'prov-1102');

-- Persona p_n of Role 1, with one source company, and its pointer.
create function pg_temp.mk_persona(p_n integer, p_source integer) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_role_personas (id, role_id)
  values (pg_temp.pid(p_n), pg_temp.tid(100));
  insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
    schema_version, spec_json, label, rationale, created_by_member_id)
  values (pg_temp.vid(p_n), pg_temp.tid(100), pg_temp.pid(p_n), 1, 'human_edit', 2,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 2,
      'titles', pg_catalog.jsonb_build_array('Payments Engineer'),
      'currentEmployers', pg_catalog.jsonb_build_array(pg_temp.tid(p_source)),
      'employment', 'current',
      'pastEmployers', '[]'::jsonb,
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
      'minTenureMonths', 12,
      'educationLevel', 'bachelor'),
    'Persona ' || p_n::text, 'Engineers at payment companies.', pg_temp.tid(11));
  insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
  values (pg_temp.vid(p_n), pg_temp.tid(100), 'source', 0, pg_temp.tid(p_source));
  update app.autonomous_sourcing_role_personas
  set current_version_id = pg_temp.vid(p_n), lock_version = 1 where id = pg_temp.pid(p_n);
end
$function$;
select pg_temp.mk_persona(1, 1101);
select pg_temp.mk_persona(2, 1102);
select pg_temp.mk_persona(3, 1102);
update app.autonomous_sourcing_role_personas set status = 'retired', retired_reason = 'member_retired',
  retired_at = pg_catalog.now(), retired_by_member_id = pg_temp.tid(11), lock_version = 2
  where id = pg_temp.pid(3);
reset role;

-- ---------------------------------------------------------------------------
-- Helpers of the test
-- ---------------------------------------------------------------------------

-- The open door as outcome, for a Role n (its brief is the one the Role's fixture holds).
create function pg_temp.op(p_role integer, p_trigger text default 'switch_on', p_key integer default 1,
  p_member integer default null, p_brief integer default null) returns text language sql as $function$
  select opened.outcome from private.open_autonomous_sourcing_persona_cycle(
    pg_temp.tid(p_role * 100), pg_temp.tid(coalesce(p_brief, p_role) * 100 + 71), p_trigger,
    case when p_member is null then null else pg_temp.tid(p_member) end, pg_temp.rk(p_key),
    pg_temp.corr()) as opened
$function$;
-- The newest cycle of Role n.
create function pg_temp.cy(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = %L order by cycle_row.cycle_number desc limit 1$q$,
    pg_temp.tid(p_role * 100)))::uuid
$function$;
-- The claim token the cycle's job run holds.
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.claim_token::text from app.job_runs as job_row
    join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
    where cycle_row.id = %L$q$, p_cycle))::uuid
$function$;
-- The persona claim as outcome:pending lookups.
create function pg_temp.clm(p_cycle uuid, p_refresh boolean default true) returns text language sql as $function$
  select claimed.outcome || ':' || coalesce(pg_catalog.jsonb_array_length(claimed.pending_lookups_json)::text, '-')
  from private.claim_autonomous_sourcing_persona_cycle(p_cycle, p_refresh) as claimed
$function$;
-- The stage claim as outcome:pending.
create function pg_temp.stg(p_cycle uuid, p_scope text) returns text language sql as $function$
  select claimed.outcome || ':' || coalesce(pg_catalog.jsonb_array_length(claimed.pending_json)::text, '-')
  from private.claim_autonomous_sourcing_persona_cycle_stage_lookups(p_cycle, p_scope) as claimed
$function$;
-- The move door as outcome:status:not reached, under the claim the job run holds.
create function pg_temp.mv(p_cycle uuid, p_to text) returns text language sql as $function$
  select moved.outcome || ':' || coalesce(moved.status, '-') || ':' || coalesce(moved.not_reached_count::text, '-')
  from private.move_autonomous_sourcing_persona_cycle_stage(p_cycle, pg_temp.tok(p_cycle), p_to) as moved
$function$;
-- The finalize door as outcome and the counts' searches planned.
create function pg_temp.fin(p_cycle uuid, p_stop text default null) returns text language sql as $function$
  select finalized.outcome || ':' || coalesce(finalized.counts_json ->> 'searchesPlanned', '-')
  from private.finalize_autonomous_sourcing_persona_cycle(p_cycle, pg_temp.tok(p_cycle), p_stop) as finalized
$function$;
-- The dead letter door as outcome.
create function pg_temp.dl(p_cycle uuid) returns text language sql as $function$
  select dead.outcome from private.dead_letter_autonomous_sourcing_persona_cycle(p_cycle) as dead
$function$;
-- The writer door as outcome:state:failure reason:active personas, with a run id marker.
create function pg_temp.wr(p_cycle uuid) returns text language sql as $function$
  select loaded.outcome || ':' || coalesce(loaded.state, '-') || ':' || coalesce(loaded.failure_reason, '-')
    || ':' || coalesce(loaded.active_persona_count::text, '-') || ':' || (loaded.run_id is not null)::text
  from private.load_autonomous_sourcing_persona_cycle_writer(p_cycle) as loaded
$function$;
-- Lets the lease of the cycle's job run lapse.
create function pg_temp.lapse(p_cycle uuid) returns text language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
    where id = (select cycle_row.job_run_id from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.id = %L)$q$, p_cycle))
$function$;
-- The state of a cycle as status:stop:failure:cost:searches.
create function pg_temp.cs(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.status || ':' || coalesce(cycle_row.stop_reason, '-')
    || ':' || coalesce(cycle_row.failure_reason, '-') || ':' || cycle_row.cost_micro_usd::text
    || ':' || cycle_row.searches_count::text from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.id = %L$q$, p_cycle))
$function$;
-- The state of the cycle's job run as status:claim held:error code.
create function pg_temp.js(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':' || (job_row.claim_token is not null)::text
    || ':' || coalesce(job_row.error_code, '-') from app.job_runs as job_row
    join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
    where cycle_row.id = %L$q$, p_cycle))
$function$;
-- What a search's state is: status:reason:cost.
create function pg_temp.ss(p_ord integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select search_row.status || ':' || coalesce(search_row.failure_reason, '-')
    || ':' || search_row.cost_micro_usd::text
    from app.autonomous_sourcing_persona_searches as search_row where search_row.id = %L$q$, pg_temp.sid(p_ord)))
$function$;
-- A plan of the cycle: two persona rows (one planned, one not reached) and five searches of persona 1
-- in plan order (two for source companies, three market searches), and the plan's stamp. The cycle is put in the given status.
create function pg_temp.plan_it(p_cycle uuid, p_status text default 'planning') returns text
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
    plan_rank, plan_status, company_searches_planned, market_searches_planned,
    variants_skipped_low_yield, duplicates_skipped) values
    (p_cycle, pg_temp.tid(100), pg_temp.pid(1), pg_temp.vid(1), 0, 'planned', 4, 1, 1, 2),
    (p_cycle, pg_temp.tid(100), pg_temp.pid(2), pg_temp.vid(2), 1, 'not_reached', 0, 0, 0, 0);
  insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text,
    num_results, reserve_micro_usd)
  select pg_temp.sid(listed.ord), pg_temp.tid(100), p_cycle, pg_temp.pid(1), pg_temp.vid(1), listed.ord,
    case when listed.ord < 2 then 'company' else 'market' end,
    case when listed.ord = 0 then pg_temp.tid(1101) when listed.ord = 1 then pg_temp.tid(1102) end,
    'title', listed.ord, pg_temp.fp(listed.ord), 'query ' || listed.ord::text, 20,
    private.autonomous_sourcing_search_reserve_micro_usd(20)
  from pg_catalog.generate_series(0, 4) as listed(ord);
  update app.autonomous_sourcing_cycles set persona_searches_planned_at = pg_catalog.now(),
    status = p_status where id = p_cycle;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
-- The nth mentioned target company of Role 1 by rank.
create function pg_temp.mentioned(p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select target_row.id::text from app.autonomous_sourcing_target_companies as target_row
    where target_row.role_id = %L and target_row.source_group = 'mentioned'
    order by target_row.rank offset %s limit 1$q$, pg_temp.tid(100), p_n))::uuid
$function$;
grant execute on function pg_temp.mentioned(integer) to public;
grant execute on function pg_temp.op(integer, text, integer, integer, integer), pg_temp.cy(integer),
  pg_temp.tok(uuid), pg_temp.clm(uuid, boolean), pg_temp.stg(uuid, text), pg_temp.mv(uuid, text),
  pg_temp.fin(uuid, text), pg_temp.dl(uuid), pg_temp.wr(uuid), pg_temp.lapse(uuid), pg_temp.cs(uuid),
  pg_temp.js(uuid), pg_temp.ss(integer), pg_temp.plan_it(uuid, text) to public;

-- A normal sourcing search queued on Role 1.
create function pg_temp.mk_run() returns void language plpgsql as $function$
begin
  insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
  values (pg_temp.tid(3001), pg_temp.tid(100), 'Search strategy', pg_temp.tid(3002), pg_temp.tid(3002));
  insert into app.strategy_versions (id, strategy_id, version_number, source,
    role_brain_version_id, filters_json, filters_display_text, criteria_display_text,
    change_reason, created_by_member_id) values (pg_temp.tid(3002),
    pg_temp.tid(3001), 1, 'human_edit', pg_temp.tid(101),
    '{"filters":[],"ranking":[],"sort":"stable"}', 'No filters', 'No ranking criteria',
    'PRO-789 synthetic', pg_temp.tid(11));
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id) values
    (pg_temp.tid(3003), 'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
     pg_temp.tid(3004), 'pending', 1, 'round-wait-job', '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source,
    strategy_version_id, role_brain_version_id, requested_batch_size, status,
    requested_by_member_id, job_run_id, correlation_id, cost_cap_micro_usd,
    query_variant_cap) values (pg_temp.tid(3004), pg_temp.tid(100),
    pg_temp.tid(3001), 1, 'exa_search', pg_temp.tid(3002), pg_temp.tid(101),
    100, 'queued', pg_temp.tid(11), pg_temp.tid(3003), pg_catalog.gen_random_uuid(),
    1000000, 5);
end
$function$;
grant execute on function pg_temp.mk_run() to public;

-- ---------------------------------------------------------------------------
-- The writer's state
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('select pg_temp.op(1)', array['select pg_temp.wr(pg_temp.cy(1))']),
  'loaded:none:-:2:false', 'a round with no writer run reads none and the Role''s two active personas');

create function pg_temp.mk_writer_run(p_n integer, p_cycle uuid, p_status text, p_reason text) returns text
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  if p_status = 'completed' then
    insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
      input_manifest_json, completed_at)
    values (pg_temp.tid(600 + p_n), 'autonomous_sourcing_role_personas',
      'ac000000-0000-4000-8000-000000000001', 'openai', 'fixture-model', 'succeeded',
      'round-ai-' || p_n::text, '{}'::jsonb, pg_catalog.now());
  end if;
  insert into app.autonomous_sourcing_persona_runs (id, role_id, request_key, trigger, status, cycle_id,
    brief_id, policy_version_id, result_ai_run_id, failure_reason, personas_written, completed_at, created_at)
  values (pg_temp.tid(650 + p_n), pg_temp.tid(100), pg_temp.tid(700 + p_n), 'first', p_status, p_cycle,
    pg_temp.tid(171), 'a5000000-0000-4000-8000-000000000001',
    case when p_status = 'completed' then pg_temp.tid(600 + p_n) end, p_reason,
    case when p_status = 'completed' then 3 else 0 end,
    case when p_status = 'writing' then null else pg_catalog.now() end,
    pg_catalog.now() - pg_catalog.make_interval(mins => 10 - p_n));
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
grant execute on function pg_temp.mk_writer_run(integer, uuid, text, text) to public;

select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.mk_writer_run(1, pg_temp.cy(1), ''writing'', null)',
  array['select pg_temp.wr(pg_temp.cy(1))']),
  'loaded:writing:-:2:true', 'a run of the round that is writing reads writing');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.mk_writer_run(1, null, ''writing'', null)',
  array['select pg_temp.wr(pg_temp.cy(1))']),
  'loaded:writing:-:2:true', 'a run that another round asked for and that is still writing is the one the round waits for');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.mk_writer_run(1, pg_temp.cy(1), ''completed'', null)',
  array['select pg_temp.wr(pg_temp.cy(1))']),
  'loaded:completed:-:2:true', 'the round''s completed run reads completed');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.mk_writer_run(1, pg_temp.cy(1), ''failed'', ''prompt_unavailable'')',
  array['select pg_temp.wr(pg_temp.cy(1))']),
  'loaded:failed:prompt_unavailable:2:true', 'the round''s failed run reads failed with its failure reason');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.mk_writer_run(1, pg_temp.cy(1), ''failed'', ''output_invalid''); select pg_temp.mk_writer_run(2, pg_temp.cy(1), ''completed'', null)',
  array['select pg_temp.wr(pg_temp.cy(1))']),
  'loaded:completed:-:2:true', 'the newest run of the round decides');
select is(pg_temp.scene('select pg_temp.op(1)',
  array[pg_catalog.format('select loaded.outcome from private.load_autonomous_sourcing_persona_cycle_writer(%L) as loaded', pg_temp.tid(9001)),
    'select loaded.outcome from private.load_autonomous_sourcing_persona_cycle_writer(null) as loaded']),
  'not_found | invalid_request', 'an unknown cycle is not found and a null id is invalid');

-- ---------------------------------------------------------------------------
-- Opening a round
-- ---------------------------------------------------------------------------

select is(pg_temp.scene(null,
  array[$q$select pg_temp.op(1, 'manual', 1, 11)$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = pg_temp.tid(100))::text
    || ':' || (select cycle_row.status || ':' || cycle_row.persona_mode || ':' || cycle_row.trigger
      || ':' || (cycle_row.brief_id = pg_temp.tid(171))::text
      || ':' || (cycle_row.policy_version_id = (select policy.id from private.current_autonomous_sourcing_policy() as policy))::text
      || ':' || (cycle_row.role_brain_version_id = pg_temp.tid(101))::text
      || ':' || (cycle_row.learnings_version_id is not distinct from private.autonomous_sourcing_current_learnings_version(pg_temp.tid(100)))::text
      || ':' || (cycle_row.requested_by_member_id = pg_temp.tid(11))::text || ':' || cycle_row.cycle_number::text
      from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = pg_temp.tid(100))$q$),
  'opened | 1:queued:role_personas:manual:true:true:true:true:true:1', 'an opened round is one queued role_personas cycle with every pin');
select is(pg_temp.scene(null, array[$q$select pg_temp.op(1, 'manual', 1, 11)$q$],
  $q$select (select pg_catalog.count(*) from app.job_runs as job_row
      where job_row.job_type = 'run-autonomous-sourcing-persona-cycle-v1' and job_row.idempotency_key = pg_temp.rk(1)::text
        and job_row.status = 'pending' and job_row.workload_lane = 'bulk' and job_row.attempt_number = 1
        and job_row.subject_id = pg_temp.cy(1)
        and job_row.input_json ->> 'briefId' = pg_temp.tid(171)::text
        and job_row.input_json ->> 'roleId' = pg_temp.tid(100)::text
        and job_row.input_json ->> 'trigger' = 'manual'
        and (select pg_catalog.array_agg(input_key order by input_key)
          from pg_catalog.jsonb_object_keys(job_row.input_json) as input_key)
          = array['briefId', 'companyId', 'cycleId', 'learningsVersionId', 'policyVersionId',
            'roleBrainVersionId', 'roleId', 'trigger']::text[])::text
    || ':' || (select pg_catalog.count(*) from app.outbox_events as event_row
      where event_row.event_type = 'provena/autonomous-sourcing-persona-cycle.requested.v1'
        and event_row.aggregate_id = pg_temp.cy(1)
        and event_row.idempotency_key = 'autonomous-sourcing-persona-cycle.requested.v1:' || pg_temp.cy(1)::text
        and (select pg_catalog.array_agg(payload_key order by payload_key)
          from pg_catalog.jsonb_object_keys(event_row.payload_json) as payload_key)
          = array['candidacyId', 'causationId', 'companyId', 'correlationId', 'outboxEventId', 'recordId',
            'roleId', 'schemaVersion']::text[]
        and event_row.payload_json ->> 'recordId' = pg_temp.cy(1)::text)::text
    || ':' || (select pg_catalog.count(*) from app.audit_events as audit_row
      where audit_row.action = 'autonomous_sourcing.cycle_requested' and audit_row.resource_id = pg_temp.cy(1)
        and audit_row.after_json ->> 'personaMode' = 'role_personas'
        and audit_row.after_json ->> 'briefId' = pg_temp.tid(171)::text)::text$q$),
  'opened | 1:1:1', 'an opened round writes one job run keyed by the request key, one outbox event and one audit row, with identifiers only');
select is(pg_temp.scene('select pg_temp.op(1, ''manual'', 1, 11)',
  array[$q$select pg_temp.op(1, 'manual', 1, 11)$q$,
    $q$select pg_temp.q('select count(*)::text from app.autonomous_sourcing_cycles')$q$],
  null), 'replayed | 1', 'the same request key replays and writes nothing');
select is(pg_temp.scene('select pg_temp.op(1, ''manual'', 1, 11)',
  array[$q$select opened.outcome || ':' || (opened.cycle_id = pg_temp.cy(1))::text
    from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(100), pg_temp.tid(171), 'manual',
      pg_temp.tid(11), pg_temp.rk(1), pg_temp.corr()) as opened$q$]),
  'replayed:true', 'a replay answers the cycle the first request opened');
select is(pg_temp.scene('select pg_temp.op(1, ''manual'', 1, 11)',
  array[$q$select pg_temp.op(1, 'switch_on', 1)$q$, $q$select pg_temp.op(3, 'switch_on', 1)$q$]),
  'idempotency_conflict | idempotency_conflict', 'the same key with another trigger or another Role is an idempotency conflict');
select is(pg_temp.scene('select pg_temp.op(1, ''manual'', 1, 11)',
  array[$q$select pg_temp.op(1, 'manual', 2, 11)$q$, $q$select pg_temp.op(1, 'switch_on', 3)$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = pg_temp.tid(100))::text$q$),
  'cycle_active | cycle_active | 1', 'a second key while a round is open is refused as cycle_active and writes nothing');
select is(pg_temp.scene(null, array[$q$select pg_temp.op(1, 'switch_on', 1, null, 3)$q$,
    $q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(100), pg_temp.tid(9171), 'switch_on', null, pg_temp.rk(1), pg_temp.corr()) as opened$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_cycles)::text$q$),
  'brief_stale | brief_stale | 0', 'a brief of another Role and a brief that does not exist are stale and write nothing');
select is(pg_temp.scene(null,
  array[$q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(200), pg_temp.tid(171), 'switch_on', null, pg_temp.rk(1), pg_temp.corr()) as opened$q$,
    $q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(9100), pg_temp.tid(171), 'switch_on', null, pg_temp.rk(1), pg_temp.corr()) as opened$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_cycles)::text$q$),
  'not_role_personas | role_not_found | 0', 'a per_company Role is not opened and an unknown Role is not found, with nothing written');
select is(pg_temp.scene(null,
  array[$q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(null, pg_temp.tid(171), 'switch_on', null, pg_temp.rk(1), pg_temp.corr()) as opened$q$,
    $q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(100), null, 'switch_on', null, pg_temp.rk(1), pg_temp.corr()) as opened$q$,
    $q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(100), pg_temp.tid(171), 'nightly', null, pg_temp.rk(1), pg_temp.corr()) as opened$q$,
    $q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(100), pg_temp.tid(171), 'manual', null, pg_temp.rk(1), pg_temp.corr()) as opened$q$,
    $q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(100), pg_temp.tid(171), 'switch_on', pg_temp.tid(11), pg_temp.rk(1), pg_temp.corr()) as opened$q$,
    $q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(100), pg_temp.tid(171), 'manual', pg_temp.tid(98), pg_temp.rk(1), pg_temp.corr()) as opened$q$,
    $q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(100), pg_temp.tid(171), 'switch_on', null, null, pg_temp.corr()) as opened$q$,
    $q$select opened.outcome from private.open_autonomous_sourcing_persona_cycle(pg_temp.tid(100), pg_temp.tid(171), 'switch_on', null, pg_temp.rk(1), null) as opened$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_cycles)::text$q$),
  'invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | invalid_request | 0',
  'a null argument, an unknown trigger, a manual trigger with no member, another trigger with one and a member who is not active are invalid and write nothing');
select is(pg_temp.scene(null, array[$q$select pg_temp.op(1, 'auto_start', 1)$q$, $q$select pg_temp.op(3, 'threshold', 2)$q$]),
  'opened | opened', 'the automatic and threshold triggers are accepted without a member');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set enabled = false where role_id = pg_temp.tid(100)$q$,
  array[$q$select pg_temp.op(1)$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_cycles)::text$q$),
  'not_enabled | 0', 'a switch that is off refuses the round and writes nothing');
select is(pg_temp.scene($q$update app.autonomous_sourcing_settings set pause_reason = 'member_paused', paused_at = pg_catalog.now() where role_id = pg_temp.tid(100)$q$,
  array[$q$select pg_temp.op(1)$q$]),
  'paused', 'a paused Role is refused');
select is(pg_temp.scene($q$update app.roles set status = 'paused' where id = pg_temp.tid(100)$q$,
  array[$q$select pg_temp.op(1)$q$]),
  'role_inactive', 'a Role that is not active is refused');
select is(pg_temp.scene($q$select pg_temp.mk_run()$q$, array[$q$select pg_temp.op(1)$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_cycles)::text$q$),
  'sourcing_search_active | 0', 'a normal sourcing search active on the Role refuses the round');

-- A brief that no longer matches its sources is stale: the Role Brain approved again, the Company
-- Brain on a new version, or the client's stage moved on.
select is(pg_temp.scene($q$
    update app.autonomous_sourcing_briefs set role_brain_version_id = role_brain_version_id where false;
    insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
      content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
    select pg_temp.tid(102), brain_row.id, 2, 'human_edit', 1, 'round-v2', '{}'::jsonb, pg_temp.tid(11),
      '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb
    from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(100);
    insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
      origin_kind, created_by_member_id)
    values (pg_temp.tid(102), 'target-1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11));
    update app.role_brains set current_version_id = pg_temp.tid(102), latest_approved_version_id = pg_temp.tid(102)
    where role_id = pg_temp.tid(100)$q$,
  array[$q$select pg_temp.op(1)$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_cycles)::text$q$),
  'brief_stale | 0', 'a Role Brain approved again after the brief was read makes the brief stale');
select is(pg_temp.scene($q$
    insert into app.company_brain_versions (id, company_brain_id, version_number, source,
      schema_version, content_checksum, section_coverage_json, created_by_member_id)
    values (pg_temp.tid(52), pg_temp.tid(41), 2, 'human_edit', 1, 'round-fixture-2', '{}'::jsonb, pg_temp.tid(11));
    update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(41)$q$,
  array[$q$select pg_temp.op(1)$q$]),
  'brief_stale', 'a Company Brain on a new version makes the brief stale');
select is(pg_temp.scene($q$update app.client_company_stages set headcount = 60, lock_version = lock_version + 1
    where company_id = pg_temp.tid(21)$q$,
  array[$q$select pg_temp.op(1)$q$]),
  'brief_stale', 'a client stage that moved on makes the brief stale');
-- ---------------------------------------------------------------------------
-- Which function owns a cycle: the job type and the mode, in both directions
-- ---------------------------------------------------------------------------

-- Role 2's cycle is a per-company round opened by the per-company door, with its own job type.
create function pg_temp.old_cycle() returns text language plpgsql as $function$
declare caller text := current_user; answer text;
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_target_companies (id, role_id, name, source_group, status, provider_company_id)
  values (pg_temp.tid(2101), pg_temp.tid(200), 'Per Company Target', 'recommended', 'queued', 'prov-2101');
  select opened.outcome into answer
  from private.open_autonomous_sourcing_cycle(pg_temp.tid(200), pg_temp.corr(), 'manual') as opened;
  execute pg_catalog.format('set local role %I', caller);
  return answer;
end
$function$;
-- The per-company claim and stage claim, as outcomes.
create function pg_temp.old_claim(p_cycle uuid) returns text language sql as $function$
  select claimed.outcome from private.claim_autonomous_sourcing_cycle(p_cycle) as claimed
$function$;
create function pg_temp.old_stage(p_cycle uuid) returns text language sql as $function$
  select claimed.outcome from private.claim_autonomous_sourcing_stage_lookups(p_cycle, 'targets') as claimed
$function$;
grant execute on function pg_temp.old_cycle(), pg_temp.old_claim(uuid), pg_temp.old_stage(uuid) to public;

select is(pg_temp.scene('select pg_temp.old_cycle()', array[
    $q$select pg_temp.old_claim(pg_temp.cy(2))$q$,
    $q$select pg_temp.clm(pg_temp.cy(2))$q$,
    $q$select pg_temp.stg(pg_temp.cy(2), 'targets')$q$,
    $q$select pg_temp.mv(pg_temp.cy(2), 'searching')$q$,
    $q$select pg_temp.fin(pg_temp.cy(2))$q$,
    $q$select pg_temp.dl(pg_temp.cy(2))$q$,
    $q$select pg_temp.wr(pg_temp.cy(2))$q$],
  $q$select pg_temp.js(pg_temp.cy(2))$q$),
  'claimed | not_found:- | not_found:- | not_found:-:- | stale:- | not_found | not_found:-:-:-:false | processing:true:-',
  'every persona round door refuses a per-company cycle and leaves its job run to the per-company claim');
select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.old_claim(pg_temp.cy(1))$q$,
    $q$select pg_temp.old_stage(pg_temp.cy(1))$q$,
    $q$select pg_temp.clm(pg_temp.cy(1))$q$],
  $q$select pg_temp.js(pg_temp.cy(1)) || ' ' || pg_temp.cs(pg_temp.cy(1))$q$),
  'not_found | not_found | claimed:2 | processing:true:- planning:-:-:0:0',
  'the per-company claim and stage claim refuse a persona cycle and the persona claim takes it');
select is(pg_temp.scene('select pg_temp.op(1)', array[$q$select pg_temp.clm(null)$q$,
    $q$select pg_temp.clm(pg_temp.tid(9001))$q$, $q$select pg_temp.clm(pg_temp.cy(1), null)$q$]),
  'not_found:- | not_found:- | not_found:-', 'a null or unknown cycle and a null refresh flag are not found');

-- ---------------------------------------------------------------------------
-- The first claim: the target list is refreshed as the per-company claim does
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.q('select private.autonomous_sourcing_target_list_build_inputs_stale(pg_temp.tid(100), pg_temp.tid(101))::text')$q$,
    $q$select pg_temp.clm(pg_temp.cy(1))$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = pg_temp.tid(100) and target_row.source_group = 'mentioned'
        and target_row.status = 'pending_lookup'
        and target_row.mentioned_in_role_brain_version_id = pg_temp.tid(101))::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_target_company_sources as source_row
      where source_row.role_id = pg_temp.tid(100) and source_row.source_group = 'mentioned')::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_target_list_builds as build_row
      where build_row.role_id = pg_temp.tid(100))::text
    || ':' || (select cycle_row.status || ':' || (cycle_row.started_at is not null)::text
      from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cy(1))
    || ':' || (select pg_catalog.round(extract(epoch from job_row.lease_expires_at - pg_catalog.now()) / 60)::text
        || ':' || job_row.execution_attempt_count::text
      from app.job_runs as job_row where job_row.id = (select cycle_row.job_run_id
        from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cy(1)))$q$),
  'true | claimed:2 | 2:2:1:planning:true:11:1',
  'the first claim upserts the Role Brain''s target companies, records their sources, queues a build when the inputs are stale, moves the round to planning and lists the lookups');
select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1), false)$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = pg_temp.tid(100) and target_row.source_group = 'mentioned')::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_target_list_builds as build_row
      where build_row.role_id = pg_temp.tid(100))::text
    || ':' || (select cycle_row.status || ':' || (cycle_row.started_at is not null)::text
      from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cy(1))
    || ':' || pg_temp.js(pg_temp.cy(1))$q$),
  'claimed:0 | 0:0:queued:false:processing:true:-',
  'a claim that asks for no refresh holds the lease and writes no target, no build and no stage move');
select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.clm(pg_temp.cy(1))$q$,
    $q$select claimed.outcome || ':' || (claimed.lease_expires_at > pg_catalog.now())::text
      from private.claim_autonomous_sourcing_persona_cycle(pg_temp.cy(1), true) as claimed$q$]),
  'claimed:2 | busy:- | busy:true', 'a second claim under a live lease is busy with the lease end');
select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.lapse(pg_temp.cy(1))$q$,
    $q$select pg_temp.clm(pg_temp.cy(1))$q$],
  $q$select (select pg_catalog.count(*) from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = pg_temp.tid(100) and target_row.source_group = 'mentioned')::text
    || ':' || pg_temp.cs(pg_temp.cy(1))$q$),
  'claimed:2 | done | claimed:2 | 2:planning:-:-:0:0',
  'a claim after a lapsed lease goes on, refreshes the list once and lists the lookups still owed');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching'')', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$],
  $q$select pg_temp.cs(pg_temp.cy(1))$q$),
  'claimed:0 | searching:-:-:0:0', 'a round past its target list lists no lookup');
select is(pg_temp.scene($q$select pg_temp.op(1);
    update app.autonomous_sourcing_cycles set status = 'failed', failure_reason = 'workflow_retries_exhausted',
      completed_at = pg_catalog.now() where id = pg_temp.cy(1);
    update app.job_runs set status = 'dead_lettered', error_code = 'workflow_retries_exhausted',
      completed_at = pg_catalog.now() where id = (select cycle_row.job_run_id from app.autonomous_sourcing_cycles as cycle_row
        where cycle_row.id = pg_temp.cy(1))$q$,
  array[$q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.stg(pg_temp.cy(1), 'targets')$q$,
    $q$select pg_temp.dl(pg_temp.cy(1))$q$]),
  'stale:- | stale:- | replayed', 'an ended round is stale for both claims and replayed by the dead letter');

-- A lapsed holder's dispatched work is never sent again: the claim settles a dispatched search as
-- ambiguous and charges its reserve to the round.
create function pg_temp.dispatch(p_ord integer) returns text language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_persona_searches set status = 'dispatched',
    dispatched_at = pg_catalog.now() - interval '1 minute', claim_token = %L,
    lease_expires_at = pg_catalog.now() + interval '10 minutes' where id = %L$q$, pg_temp.tid(7777), pg_temp.sid(p_ord)))
$function$;
grant execute on function pg_temp.dispatch(integer) to public;
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching''); select pg_temp.dispatch(0)',
  array[$q$select pg_temp.clm(pg_temp.cy(1))$q$],
  $q$select pg_temp.ss(0) || ' ' || pg_temp.cs(pg_temp.cy(1))$q$),
  'claimed:0 | ambiguous:search_interrupted:17000 searching:-:-:17000:1',
  'a claim settles a persona search the lapsed holder left dispatched as ambiguous, charged and counted');
select is(pg_temp.scene($q$select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), 'planning');
    insert into app.autonomous_sourcing_company_lookups (id, role_id, cycle_id, target_company_id, status, query_text)
    select pg_temp.tid(5001), pg_temp.tid(100), pg_temp.cy(1), target_row.id, 'dispatching', 'Aurora Pay'
    from app.autonomous_sourcing_target_companies as target_row where target_row.id = pg_temp.tid(1101)$q$,
  array[$q$select pg_temp.clm(pg_temp.cy(1))$q$],
  $q$select (select lookup_row.status from app.autonomous_sourcing_company_lookups as lookup_row
      where lookup_row.id = pg_temp.tid(5001))$q$),
  'claimed:0 | interrupted', 'a claim settles a lookup the lapsed holder left dispatching as interrupted');

-- The old fenced doors accept the claim a persona round holds.
select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$,
    $q$select released.outcome from private.release_autonomous_sourcing_cycle(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1))) as released$q$,
    $q$select begun.outcome from private.begin_autonomous_sourcing_target_lookup(pg_temp.cy(1), pg_temp.tid(7778),
      pg_temp.mentioned(0), null) as begun$q$],
  $q$select pg_temp.js(pg_temp.cy(1))$q$),
  'claimed:2 | released | stale | pending:false:-',
  'the release door takes the persona claim''s token and a begin with another token is stale');
select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$,
    $q$select begun.outcome from private.begin_autonomous_sourcing_target_lookup(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)),
      pg_temp.mentioned(0), null) as begun$q$,
    $q$select failed.outcome from private.fail_autonomous_sourcing_cycle(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), 'provider_credits_exhausted') as failed$q$],
  $q$select pg_temp.cs(pg_temp.cy(1)) || ' ' || pg_temp.js(pg_temp.cy(1))$q$),
  'claimed:2 | admitted | failed | failed:-:provider_credits_exhausted:7000:0 failed:false:provider_credits_exhausted',
  'the begin and fail doors of the target lookups accept the persona claim and a refusal fails the round');

-- ---------------------------------------------------------------------------
-- The stage lookups claim
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.stg(pg_temp.cy(1), 'targets')$q$,
    $q$select pg_temp.clm(pg_temp.cy(1))$q$,
    $q$select pg_temp.stg(pg_temp.cy(1), 'targets')$q$,
    $q$select released.outcome from private.release_autonomous_sourcing_cycle(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1))) as released$q$,
    $q$select pg_temp.stg(pg_temp.cy(1), 'targets')$q$,
    $q$select pg_temp.stg(pg_temp.cy(1), 'bogus')$q$,
    $q$select pg_temp.stg(null, 'targets')$q$]),
  'stale:- | claimed:2 | busy:- | released | claimed:2 | not_found:- | not_found:-',
  'the stage claim waits for a round that is planning, is busy under a live lease and refuses an unknown scope');
-- A person a market search found, with no target company, whose employer nothing is known about:
-- the employer lookup is owed whatever search found them.
create function pg_temp.mk_result() returns text language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  insert into app.people (id, full_name) values (pg_temp.tid(4001), 'Market Person');
  insert into app.person_profile_snapshots (id, person_id, provider_connection_id, external_profile_id,
    profile_schema_version, full_name, evidence_scope, profile_json, content_checksum, observed_at, provider)
  values (pg_temp.tid(4002), pg_temp.tid(4001), private.ensure_global_provider_connection_id('exa'),
    'exa-market-person', 5, 'Market Person', 'exa_search',
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'fullName', 'Market Person',
      'currentEmployment', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'providerCompanyId', 'prov-employer-1', 'employerName', 'Employer One',
        'title', 'Payments Engineer',
        'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', '2022-01'),
        'endDate', null))),
    pg_catalog.repeat('b', 64), pg_catalog.now(), 'exa');
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id, first_cycle_id,
    persona_search_id, role_persona_version_id, status)
  values (pg_temp.tid(4003), pg_temp.tid(100), pg_temp.tid(4001), pg_temp.tid(4002), pg_temp.cy(1),
    pg_temp.sid(4), pg_temp.vid(1), 'awaiting_judgement');
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
grant execute on function pg_temp.mk_result() to public;
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching''); select pg_temp.mk_result()',
  array[$q$select pg_temp.stg(pg_temp.cy(1), 'employers')$q$, $q$select pg_temp.stg(pg_temp.cy(1), 'employers')$q$],
  $q$select pg_temp.q('select private.autonomous_sourcing_result_employer_state(pg_temp.tid(100), pg_temp.tid(4003))')$q$),
  'claimed:1 | busy:- | wait',
  'the employer stage rule reads a market find with no target company and owes its employer''s lookup');

-- ---------------------------------------------------------------------------
-- Moving the round to searching and judging
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.mv(pg_temp.cy(1), 'searching')$q$,
    $q$select pg_temp.mv(pg_temp.cy(1), 'bogus')$q$, $q$select pg_temp.mv(pg_temp.cy(1), 'planning')$q$],
  $q$select pg_temp.cs(pg_temp.cy(1))$q$),
  'claimed:2 | not_planned:planning:- | invalid_request:-:- | invalid_request:-:- | planning:-:-:0:0',
  'a round cannot move to searching before its plan was saved, and only searching and judging are targets');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''planning'')', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.mv(pg_temp.cy(1), 'searching')$q$,
    $q$select pg_temp.mv(pg_temp.cy(1), 'searching')$q$],
  $q$select pg_temp.cs(pg_temp.cy(1)) || ' ' || pg_temp.ss(0)$q$),
  'claimed:0 | moved:searching:0 | unchanged:searching:0 | searching:-:-:0:0 planned:-:0',
  'a planned round moves to searching once and a repeat changes nothing');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching'')', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.mv(pg_temp.cy(1), 'judging')$q$,
    $q$select pg_temp.mv(pg_temp.cy(1), 'judging')$q$, $q$select pg_temp.mv(pg_temp.cy(1), 'searching')$q$],
  $q$select pg_temp.cs(pg_temp.cy(1)) || ' ' || pg_temp.ss(0) || ' ' || pg_temp.ss(4)$q$),
  'claimed:0 | moved:judging:5 | unchanged:judging:0 | unchanged:judging:0 | judging:-:-:0:0 not_sent:not_reached:0 not_sent:not_reached:0',
  'moving to judging settles every planned search as not sent and not reached at no cost, and a round never moves back');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching''); select pg_temp.dispatch(2)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.dispatch(3)$q$,
    $q$select pg_temp.mv(pg_temp.cy(1), 'judging')$q$],
  $q$select pg_temp.cs(pg_temp.cy(1)) || ' ' || pg_temp.ss(3) || ' ' || pg_temp.ss(1)$q$),
  'claimed:0 | done | invalid_state:searching:- | searching:-:-:17000:1 dispatched:-:0 planned:-:0',
  'a search in the air refuses the move to judging and settles nothing');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching'')', array[
    $q$select claimed.outcome from private.claim_autonomous_sourcing_persona_cycle(pg_temp.cy(1), true) as claimed$q$,
    $q$select moved.outcome from private.move_autonomous_sourcing_persona_cycle_stage(pg_temp.cy(1), pg_temp.tid(7779), 'judging') as moved$q$,
    $q$select moved.outcome from private.move_autonomous_sourcing_persona_cycle_stage(pg_temp.tid(9001), pg_temp.tid(7779), 'judging') as moved$q$,
    $q$select moved.outcome from private.move_autonomous_sourcing_persona_cycle_stage(null, pg_temp.tid(7779), 'judging') as moved$q$,
    $q$select moved.outcome from private.move_autonomous_sourcing_persona_cycle_stage(pg_temp.cy(1), null, 'judging') as moved$q$],
  $q$select pg_temp.cs(pg_temp.cy(1))$q$),
  'claimed | stale | not_found | invalid_request | invalid_request | searching:-:-:0:0',
  'another claim token is stale, an unknown cycle is not found and a null argument is invalid, and nothing moves');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching'')', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.lapse(pg_temp.cy(1))$q$,
    $q$select moved.outcome from private.move_autonomous_sourcing_persona_cycle_stage(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), 'judging') as moved$q$],
  $q$select pg_temp.cs(pg_temp.cy(1))$q$),
  'claimed:0 | done | stale | searching:-:-:0:0', 'a lapsed claim cannot move the round');
select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1), false)$q$, $q$select pg_temp.mv(pg_temp.cy(1), 'judging')$q$],
  $q$select pg_temp.cs(pg_temp.cy(1))$q$),
  'claimed:0 | invalid_state:queued:- | queued:-:-:0:0', 'a round that was never moved to planning cannot move on');
select is(pg_temp.scene('select pg_temp.old_cycle()', array[
    $q$select moved.outcome from private.move_autonomous_sourcing_persona_cycle_stage(pg_temp.cy(2), pg_temp.tid(7779), 'judging') as moved$q$]),
  'not_found', 'the move door does not know a per-company cycle');

-- ---------------------------------------------------------------------------
-- Closing the round
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.fin(pg_temp.cy(1), 'made_up')$q$,
    $q$select pg_temp.fin(null)$q$, $q$select finalized.outcome from private.finalize_autonomous_sourcing_persona_cycle(pg_temp.cy(1), null, null) as finalized$q$],
  $q$select pg_temp.cs(pg_temp.cy(1))$q$),
  'claimed:2 | invalid_request:- | invalid_request:- | invalid_request | planning:-:-:0:0',
  'a stop reason that is not in the list and a null argument are invalid and close nothing');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''judging'')', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.fin(pg_temp.cy(1), 'cycle_cap_reached')$q$,
    $q$select pg_temp.fin(pg_temp.cy(1), 'cycle_cap_reached')$q$],
  $q$select pg_temp.cs(pg_temp.cy(1)) || ' ' || pg_temp.js(pg_temp.cy(1)) || ' ' || pg_temp.ss(0)$q$),
  'claimed:0 | completed:5 | invalid_request:- | completed:cycle_cap_reached:-:0:0 succeeded:false:- not_sent:not_reached:0',
  'closing completes the round with its stop reason, settles the planned searches and releases the job run');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''judging'')', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.fin(pg_temp.cy(1))$q$,
    $q$select finalized.outcome || ':' || coalesce(finalized.counts_json ->> 'searchesPlanned', '-')
      from private.finalize_autonomous_sourcing_persona_cycle(pg_temp.cy(1), pg_temp.tid(7779), null) as finalized$q$]),
  'claimed:0 | completed:5 | replayed:5', 'a completed round replays with its counts whatever token asks');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''judging'')', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.fin(pg_temp.cy(1))$q$],
  $q$select (select job_row.output_summary_json
      from app.job_runs as job_row
      where job_row.id = (select cycle_row.job_run_id from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cy(1)))
    @> pg_catalog.jsonb_build_object('stopReason', null, 'costMicroUsd', 0,
      'pins', pg_catalog.jsonb_build_object('briefId', pg_temp.tid(171), 'roleBrainVersionId', pg_temp.tid(101),
        'policyVersionId', 'a5000000-0000-4000-8000-000000000001'::uuid, 'learningsVersionId', null),
      'personasUsed', 1, 'searchesPlanned', 5, 'searchesNotSent', 5, 'searchesSent', 0)
    and (select pg_catalog.count(*) from app.audit_events as audit_row
      where audit_row.action = 'autonomous_sourcing.cycle_completed' and audit_row.resource_id = pg_temp.cy(1)
        and audit_row.after_json ->> 'personaMode' = 'role_personas'
        and audit_row.after_json @> pg_catalog.jsonb_build_object('searchesPlanned', 5, 'stopReason', null)) = 1$q$),
  'claimed:0 | completed:5 | true',
  'the job run and the audit row freeze the counts, the cost, the stop reason and the pins');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching''); select pg_temp.dispatch(2)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.dispatch(1)$q$,
    $q$select pg_temp.fin(pg_temp.cy(1))$q$],
  $q$select pg_temp.cs(pg_temp.cy(1)) || ' ' || pg_temp.js(pg_temp.cy(1))$q$),
  'claimed:0 | done | invalid_state:- | searching:-:-:17000:1 processing:true:-',
  'a search in the air keeps the round from closing');
select is(pg_temp.scene('select pg_temp.old_cycle(); select pg_temp.op(1)', array[
    $q$select pg_temp.old_claim(pg_temp.cy(2))$q$, $q$select pg_temp.fin(pg_temp.cy(2))$q$,
    $q$select finalized.outcome from private.finalize_autonomous_sourcing_persona_cycle(pg_temp.tid(9001), pg_temp.tid(7779), null) as finalized$q$,
    $q$select pg_temp.clm(pg_temp.cy(1))$q$,
    $q$select finalized.outcome from private.finalize_autonomous_sourcing_persona_cycle(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(2)), null) as finalized$q$]),
  'claimed | stale:- | stale | claimed:2 | stale', 'a per-company cycle, an unknown cycle and another cycle''s token are stale');
-- Every stop reason the cycles' check allows closes a round.
select is((select pg_catalog.string_agg(reason.stop_reason || '=' ||
    pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''judging'')', array[
      $q$select pg_temp.clm(pg_temp.cy(1))$q$,
      pg_catalog.format($q$select pg_temp.fin(pg_temp.cy(1), %L)$q$, reason.stop_reason)]),
    ';' order by reason.stop_reason collate pg_catalog."C")
  from (values ('not_enabled'), ('role_inactive'), ('cycle_cap_reached'), ('monthly_cap_reached'),
    ('provider_rate_limited'), ('provider_unavailable'), ('lookup_budget_exhausted'),
    ('persona_prompt_unavailable'), ('persona_agent_unavailable'), ('persona_budget_exhausted'),
    ('sourcing_search_active'), ('search_budget_exhausted'), ('judge_prompt_unavailable'),
    ('judge_unavailable'), ('judge_budget_exhausted')) as reason(stop_reason)),
  'cycle_cap_reached=claimed:0 | completed:5;judge_budget_exhausted=claimed:0 | completed:5;judge_prompt_unavailable=claimed:0 | completed:5;judge_unavailable=claimed:0 | completed:5;lookup_budget_exhausted=claimed:0 | completed:5;monthly_cap_reached=claimed:0 | completed:5;not_enabled=claimed:0 | completed:5;persona_agent_unavailable=claimed:0 | completed:5;persona_budget_exhausted=claimed:0 | completed:5;persona_prompt_unavailable=claimed:0 | completed:5;provider_rate_limited=claimed:0 | completed:5;provider_unavailable=claimed:0 | completed:5;role_inactive=claimed:0 | completed:5;search_budget_exhausted=claimed:0 | completed:5;sourcing_search_active=claimed:0 | completed:5',
  'every stop reason of the cycles'' check closes the round');
select is(pg_temp.q($q$select (select pg_catalog.count(*) from pg_catalog.regexp_matches(
      pg_catalog.pg_get_constraintdef(constraint_row.oid), '''[a-z_]+''::text', 'g'))::text
    || ':' || (select pg_catalog.count(*) from (values ('not_enabled'), ('role_inactive'), ('cycle_cap_reached'),
      ('monthly_cap_reached'), ('provider_rate_limited'), ('provider_unavailable'), ('lookup_budget_exhausted'),
      ('persona_prompt_unavailable'), ('persona_agent_unavailable'), ('persona_budget_exhausted'),
      ('sourcing_search_active'), ('search_budget_exhausted'), ('judge_prompt_unavailable'),
      ('judge_unavailable'), ('judge_budget_exhausted')) as reason(stop_reason)
      where pg_catalog.strpos(pg_catalog.pg_get_constraintdef(constraint_row.oid), '''' || reason.stop_reason || '''::text') > 0)::text
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname = 'autonomous_sourcing_cycles_stop_reason_check'$q$),
  '15:15', 'the stop reasons the finalize door accepts are exactly the ones the cycles'' check allows');

-- A gate that is off closes a round that was never moved to planning without writing anything else.
select is(pg_temp.scene('select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1), false)$q$, $q$select pg_temp.fin(pg_temp.cy(1), 'not_enabled')$q$],
  $q$select pg_temp.cs(pg_temp.cy(1)) || ' ' || pg_temp.js(pg_temp.cy(1)) || ' '
    || (select pg_catalog.count(*) from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id = pg_temp.tid(100) and target_row.source_group = 'mentioned')::text$q$),
  'claimed:0 | completed:0 | completed:not_enabled:-:0:0 succeeded:false:- 0',
  'a round whose gate is off closes straight from queued and writes no target');

-- ---------------------------------------------------------------------------
-- The dead letter
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching'')', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.dl(pg_temp.cy(1))$q$,
    $q$select dead.outcome || ':' || (dead.retry_at > pg_catalog.now())::text
      from private.dead_letter_autonomous_sourcing_persona_cycle(pg_temp.cy(1)) as dead$q$],
  $q$select pg_temp.cs(pg_temp.cy(1)) || ' ' || pg_temp.js(pg_temp.cy(1))$q$),
  'claimed:0 | busy | busy:true | searching:-:-:0:0 processing:true:-',
  'a live lease makes the dead letter wait and ends nothing');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''searching''); select pg_temp.dispatch(0)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$, $q$select pg_temp.lapse(pg_temp.cy(1))$q$,
    $q$select pg_temp.dispatch(1)$q$, $q$select pg_temp.dl(pg_temp.cy(1))$q$, $q$select pg_temp.dl(pg_temp.cy(1))$q$],
  $q$select pg_temp.cs(pg_temp.cy(1)) || ' ' || pg_temp.js(pg_temp.cy(1)) || ' ' || pg_temp.ss(1) || ' ' || pg_temp.ss(2)
    || ' ' || (select pg_catalog.count(*) from app.audit_events as audit_row
      where audit_row.action = 'autonomous_sourcing.cycle_dead_lettered' and audit_row.resource_id = pg_temp.cy(1))::text$q$),
  'claimed:0 | done | done | dead_lettered | replayed | failed:-:workflow_retries_exhausted:34000:2 dead_lettered:false:workflow_retries_exhausted ambiguous:search_interrupted:17000 not_sent:not_reached:0 1',
  'the dead letter settles what a dead holder left in the air, settles the planned searches as not reached, fails the round and replays');
select is(pg_temp.scene('select pg_temp.old_cycle()', array[$q$select pg_temp.dl(pg_temp.cy(2))$q$, $q$select pg_temp.dl(pg_temp.tid(9001))$q$, $q$select pg_temp.dl(null)$q$]),
  'not_found | not_found | not_found', 'the dead letter does not know a per-company cycle, an unknown id or a null id');

-- ---------------------------------------------------------------------------
-- The counts helper
-- ---------------------------------------------------------------------------

select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''judging'')', array[
    $q$select pg_temp.dispatch(0)$q$, $q$select pg_temp.dispatch(1)$q$,
    $q$select pg_temp.x(pg_catalog.format($c$
      update app.autonomous_sourcing_persona_searches set status = 'persisted',
        settled_at = pg_catalog.now(), cost_micro_usd = 9000, cost_reported = true, claim_token = null,
        lease_expires_at = null, returned_count = 10, profiles_found = 4,
        drop_counts_json = '{"quarantined":1,"employer":2,"excludedEmployer":0,"title":1,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0,"suppressed":1,"pipeline":0,"duplicate":1,"identityConflict":0,"redactedProfile":0}'::jsonb
      where id = %L;
      update app.autonomous_sourcing_persona_searches set status = 'failed',
        settled_at = pg_catalog.now(), cost_micro_usd = 0, cost_reported = false, claim_token = null,
        lease_expires_at = null, failure_reason = 'provider_unavailable' where id = %L;
      update app.autonomous_sourcing_persona_searches set status = 'not_sent', failure_reason = 'not_reached',
        settled_at = pg_catalog.now() where id = %L;
      insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
        plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text,
        num_results, reserve_micro_usd, status, failure_reason, settled_at)
      values (%L, %L, pg_temp.cy(1), %L, %L, 5, 'market', null, 'title', 5, %L, null, 20, 0,
        'not_sent', 'query_refused', pg_catalog.now())$c$,
      pg_temp.sid(0), pg_temp.sid(1), pg_temp.sid(2), pg_temp.sid(5), pg_temp.tid(100), pg_temp.pid(1),
      pg_temp.vid(1), pg_temp.fp(5)))$q$],
  $q$select private.autonomous_sourcing_persona_cycle_counts(pg_temp.cy(1))::text$q$)::text,
  'done | done | done | {"stored": 4, "dropped": {"title": 1, "tenure": 0, "employer": 2, "location": 0, "pipeline": 0, "duplicate": 1, "education": 0, "experience": 0, "suppressed": 1, "quarantined": 1, "pastEmployer": 0, "redactedProfile": 0, "excludedEmployer": 0, "identityConflict": 0}, "personaRun": null, "personasUsed": 1, "searchesSent": 2, "profilesFound": 10, "searchesNotSent": 1, "searchesPlanned": 5, "searchesSkipped": 3}',
  'the counts helper counts personas, planned, sent, not sent and skipped searches, people returned, every drop key and people stored from rows, and a refused text is none of them');
select is(pg_temp.scene('select pg_temp.op(1); select pg_temp.mk_writer_run(1, pg_temp.cy(1), ''failed'', ''output_invalid'')',
  array[]::text[], $q$select private.autonomous_sourcing_persona_cycle_counts(pg_temp.cy(1)) -> 'personaRun'$q$)::text,
  '{"status": "failed", "failureReason": "output_invalid"}', 'the counts name the newest writer run of the round and its failure reason');
select is(pg_temp.scene('select pg_temp.op(1)', array[]::text[], $q$select (select pg_catalog.array_agg(count_key order by count_key collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(private.autonomous_sourcing_persona_cycle_counts(pg_temp.cy(1))) as count_key)::text$q$),
  '{dropped,personaRun,personasUsed,profilesFound,searchesNotSent,searchesPlanned,searchesSent,searchesSkipped,stored}',
  'a round with nothing found still has every key');

-- ---------------------------------------------------------------------------
-- The cycle panel, for both modes
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_as('provena_web', null, array[
    pg_catalog.format($q$select panel.outcome from private.load_autonomous_sourcing_cycle_panel(%L, %L, %L) as panel$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000036901'::uuid, pg_temp.tid(100)),
    pg_catalog.format($q$select panel.outcome from private.load_autonomous_sourcing_cycle_panel(%L, %L, %L) as panel$q$,
      pg_temp.tid(11), pg_temp.tid(9002), pg_temp.tid(100)),
    pg_catalog.format($q$select panel.outcome from private.load_autonomous_sourcing_cycle_panel(null, %L, %L) as panel$q$,
      '00000000-0000-4000-8000-000000036901'::uuid, pg_temp.tid(100)),
    pg_catalog.format($q$select panel.outcome from private.load_autonomous_sourcing_cycle_panel(%L, %L, %L) as panel$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000036901'::uuid, pg_temp.tid(9100)),
    pg_catalog.format($q$select panel.outcome from private.load_autonomous_sourcing_cycle_panel(%L, %L, null) as panel$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000036901'::uuid)]),
  'loaded | actor_forbidden | actor_forbidden | role_not_found | invalid_request',
  'the panel answers an active Member only and refuses an unknown or null Role');
select is(pg_temp.scene_as('provena_web', null, array[
    pg_catalog.format($q$select (panel.panel_json is null)::text from private.load_autonomous_sourcing_cycle_panel(%L, %L, %L) as panel$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000036901'::uuid, pg_temp.tid(100))]),
  'true', 'a Role with no cycle has a null panel');
select is(pg_temp.scene_as('provena_web', 'select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''judging'')', array[
    pg_catalog.format($q$select panel.panel_json::text from private.load_autonomous_sourcing_cycle_panel(%L, %L, %L) as panel$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000036901'::uuid, pg_temp.tid(100))])::jsonb
  - 'cycleId' - 'createdAt',
  pg_catalog.jsonb_build_object(
    'cycleNumber', 1, 'personaMode', 'role_personas', 'status', 'judging', 'trigger', 'switch_on',
    'stopReason', null, 'failureReason', null, 'costMicroUsd', 0, 'startedAt', null, 'completedAt', null,
    'pins', pg_catalog.jsonb_build_object('policyVersionId', 'a5000000-0000-4000-8000-000000000001'::uuid,
      'roleBrainVersionId', pg_temp.tid(101), 'learningsVersionId', null, 'briefId', pg_temp.tid(171)),
    'counts', pg_catalog.jsonb_build_object('mode', 'role_personas', 'personasUsed', 1, 'searchesPlanned', 5,
      'searchesSent', 0, 'searchesNotSent', 0, 'searchesSkipped', 3, 'profilesFound', 0, 'stored', 0,
      'personaRun', null,
      'dropped', pg_catalog.jsonb_build_object('quarantined', 0, 'employer', 0, 'excludedEmployer', 0, 'title', 0,
        'location', 0, 'experience', 0, 'tenure', 0, 'pastEmployer', 0, 'education', 0, 'suppressed', 0,
        'pipeline', 0, 'duplicate', 0, 'identityConflict', 0, 'redactedProfile', 0))),
  'a persona Role''s panel holds its mode, status, stop reason, cost, pins and the counts of the round');
select is(pg_temp.scene_as('provena_web', 'select pg_temp.old_cycle()', array[
    pg_catalog.format($q$select panel.panel_json::text from private.load_autonomous_sourcing_cycle_panel(%L, %L, %L) as panel$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000036901'::uuid, pg_temp.tid(200))])::jsonb
  - 'cycleId' - 'createdAt' - 'pins',
  pg_catalog.jsonb_build_object(
    'cycleNumber', 1, 'personaMode', 'per_company', 'status', 'queued', 'trigger', 'manual',
    'stopReason', null, 'failureReason', null, 'costMicroUsd', 0, 'startedAt', null, 'completedAt', null,
    'counts', pg_catalog.jsonb_build_object('mode', 'per_company', 'companiesPlanned', 0, 'searchesCount', 0,
      'profilesFound', 0, 'judgedCount', 0, 'queuedCount', 0)),
  'a per-company Role''s panel has the same keys and the counts of its own mode');
select is(pg_temp.scene_as('provena_web', 'select pg_temp.op(1); select pg_temp.plan_it(pg_temp.cy(1), ''judging'')', array[
    pg_catalog.format($q$select (panel.panel_json -> 'pins' ->> 'briefId') || ':' || (panel.panel_json ->> 'cycleId' = pg_temp.cy(1)::text)::text
      from private.load_autonomous_sourcing_cycle_panel(%L, %L, %L) as panel$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000036901'::uuid, pg_temp.tid(100))]),
  pg_temp.tid(171)::text || ':true', 'the panel names the newest cycle and its pinned brief');

-- The runtime guard is the grant: each runtime can call only its own doors.
select is(pg_temp.scene_as('provena_web', null, array[
    $q$select pg_temp.op(1)$q$]), ' | raised 42501'::text,
  'the web cannot call the door that opens a round');
select is(pg_temp.scene_as('provena_web', 'select pg_temp.op(1)', array[
    $q$select pg_temp.clm(pg_temp.cy(1))$q$]), ' | raised 42501'::text,
  'the web cannot claim a round');
select is(pg_temp.scene_as('provena_worker', null, array[
    pg_catalog.format($q$select panel.outcome from private.load_autonomous_sourcing_cycle_panel(%L, %L, %L) as panel$q$,
      pg_temp.tid(11), '00000000-0000-4000-8000-000000036901'::uuid, pg_temp.tid(100))]), ' | raised 42501'::text,
  'the worker cannot read the panel');

select * from finish();
rollback;
