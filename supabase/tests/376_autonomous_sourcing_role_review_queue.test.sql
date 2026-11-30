-- PRO-795. The review queue of a Role in the persona mode for the Client Placement Lead: one web
-- door and two helpers, no table. Every scenario that changes data runs in a subtransaction that is
-- undone unless it says it commits, so the fixtures serve many attempts.
begin;
select plan(95);

create temporary table rq_objects (signature text primary key, runtime_role text) on commit drop;
insert into rq_objects (signature, runtime_role) values
  ('private.load_autonomous_sourcing_role_review_queue(uuid, uuid, uuid, text, integer, integer, timestamp with time zone)', 'provena_web'),
  ('private.autonomous_sourcing_review_queue_employer_excluded(uuid, uuid, jsonb)', null),
  ('private.autonomous_sourcing_role_review_queue_entries(uuid)', null);
grant select on rq_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from rq_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  3, 'the web door and its two helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130123050'
    and revision.minimum_runtime_revision = '20261130074140'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor, because nothing calls the door yet');
select is((select pg_catalog.count(*)::integer
  from rq_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the door runs only as the web runtime and the helpers as no role');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text || ':' || proc_row.prosecdef::text
    || ':' || (proc_row.proconfig = array['search_path=""']::text[])::text,
    ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join rq_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_review_queue_employer_excluded:s:true:true,autonomous_sourcing_role_review_queue_entries:s:true:true,'
  || 'load_autonomous_sourcing_role_review_queue:s:true:true',
  'all three are stable, security definer and have an empty search path');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid in (
      select pg_catalog.to_regprocedure(object_row.signature) from rq_objects as object_row)
    and description_row.description like '%PRO-795%'), 3, 'every new function names this change in its comment');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  join rq_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosrc ~* '\m(insert|update|delete|truncate|nextval|set_config)\M'), 0,
  'none of them writes: the door, the exclusion helper and the entry helper hold no insert, update, delete or sequence call');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.load_autonomous_sourcing_role_review_queue(uuid, uuid, uuid, text, integer, integer, timestamp with time zone)'::pg_catalog.regprocedure
    and pg_catalog.strpos(proc_row.prosrc, 'private.load_autonomous_sourcing_move_reads(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_review_decision_undo_refusal(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_review_decision_is_answer(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.market_company_live_signals_json(') > 0), 1,
  'the door reads the willingness through its own door and the undo window through the undo door''s test');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.autonomous_sourcing_role_review_queue_entries(uuid)'::pg_catalog.regprocedure
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_undone_candidacy(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.find_person_suppression(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_result_reviewable(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_review_queue_employer_excluded(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_review_decision_is_answer(') > 0), 1,
  'the entries hold every recheck the waiting results hold, with the undone candidacy exempt, and the answer of a chain');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.autonomous_sourcing_review_queue_employer_excluded(uuid, uuid, jsonb)'::pg_catalog.regprocedure
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_target_is_excluded(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_role_blocked_employers(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_exclusion_matches(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_employer_state(') > 0), 1,
  'the exclusion helper holds the target rule, the blocked employers and the client''s stage');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_class as relation
  where relation.relnamespace in ('app'::pg_catalog.regnamespace, 'private'::pg_catalog.regnamespace)
    and relation.relkind in ('r', 'p') and relation.relname like '%review_queue%'), 0,
  'the change adds no table');


-- ---------------------------------------------------------------------------
-- Helpers of the test
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
grant provena_release_operator to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000037601'), ('00000000-0000-4000-8000-000000037602'),
  ('00000000-0000-4000-8000-000000037603');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000376' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The id of result n, its person, its snapshot, its judgement, its batch and its willingness read.
create function pg_temp.rid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(1000 + p_n) $function$;
create function pg_temp.pe(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2000 + p_n) $function$;
create function pg_temp.sn(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(3000 + p_n) $function$;
create function pg_temp.jid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(4000 + p_n) $function$;
create function pg_temp.bt(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(5000 + p_n) $function$;
create function pg_temp.mid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(6000 + p_n) $function$;
-- The request key and the correlation id of attempt n.
create function pg_temp.rk(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(900 + p_n) $function$;
create function pg_temp.corr() returns uuid language sql immutable as $function$
  select pg_temp.tid(999) $function$;
-- The auth user of Member 11, 12 or 13.
create function pg_temp.auth(p_member integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000376' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.rid(integer), pg_temp.pe(integer), pg_temp.sn(integer),
  pg_temp.jid(integer), pg_temp.bt(integer), pg_temp.mid(integer), pg_temp.rk(integer), pg_temp.corr(),
  pg_temp.auth(integer) to public;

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
-- A scenario: the setup runs as the owner, each call as the role (and its answer is kept), and the
-- last statement reads the owner's view. Everything the scenario did is then undone.
create function pg_temp.scene_as(p_role text, p_setup text, p_calls text[], p_after text default null)
returns text language plpgsql
as $function$
declare
  caller text := current_user;
  answers text[] := array[]::text[];
  call_sql text;
  one_answer text;
  joined text;
  violated text;
  detail_text text;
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
      get stacked diagnostics violated = constraint_name, detail_text = message_text;
      joined := pg_catalog.array_to_string(answers, ' | ') || ' | raised ' || sqlstate
        || ' ' || coalesce(nullif(violated, ''), detail_text);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return joined;
end
$function$;
create function pg_temp.scene_web(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_web', p_setup, p_calls, p_after) $function$;
create function pg_temp.scene_owner(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_migrator', p_setup, p_calls, p_after) $function$;
create function pg_temp.scene_worker(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_worker', p_setup, p_calls, p_after) $function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text),
  pg_temp.scene_as(text, text, text[], text), pg_temp.scene_web(text, text[], text),
  pg_temp.scene_owner(text, text[], text), pg_temp.scene_worker(text, text[], text) to public;


-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

create function pg_temp.today() returns date language sql as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
-- The fixture's own clock: judgements are older than the file by this many days.
create function pg_temp.day(p_days integer) returns timestamptz language sql as $function$
  select pg_catalog.transaction_timestamp() - pg_catalog.make_interval(days => 30 - p_days)
$function$;
-- The number of a result id, as the fixture numbers it.
create function pg_temp.num(p_id text) returns integer language sql immutable as $function$
  select (pg_catalog.substr(p_id, 33, 4))::integer - 1000 $function$;
grant execute on function pg_temp.today(), pg_temp.day(integer), pg_temp.num(text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.auth(11), 'rq-active-a@example.test', 'Active Member A', 'active', null),
  (pg_temp.tid(12), pg_temp.auth(12), 'rq-active-b@example.test', 'Active Member B', 'active', null),
  (pg_temp.tid(13), pg_temp.auth(13), 'rq-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Queue Client', 'queue-client', 'https://www.queueclient.example.test/about', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Other Client', 'other-client', 'https://www.otherclient.example.test/about', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'rq-fixture-21', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
-- A company far above the client's stage, so a person employed there is above it.
insert into app.autonomous_sourcing_company_stages (provider_company_id, lookup_status, headcount,
  growth_status, growth_basis_points, crust_company_id, growth_observed_at, facts_observed_at)
values ('exa-rq-big', 'found', 4000, 'found', 20000, 1, pg_catalog.now(), pg_catalog.now());

-- Role n of Company 21 with an approved, banded Role Brain and, unless the mode is null, a settings
-- row. The weekly approval target is the largest the Role may have, so the approvals of the day
-- cannot hold a round in any time zone.
create function pg_temp.mk_role(p_n integer, p_mode text) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id, weekly_approval_target)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Queue Role ' || p_n::text, 'active',
    'America/Toronto', pg_catalog.now(), pg_temp.tid(11), 50);
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'rq-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
    origin_kind, created_by_member_id)
  values (approved_id, 'must_have:1', 'must_have', 'Runs payment systems', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'must_have:2', 'must_have', 'Has led engineers', 1, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'anti_pattern:1', 'anti_pattern', 'Only agency work', 2, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  if p_mode is not null then
    insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
      enabled_changed_at, persona_mode, lock_version)
    values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now(), p_mode, 1);
  end if;
end
$function$;
-- Brief k of Role n: the text of each item by its source key. Brief 2 words the first must-have
-- differently, so a card shows the text of the brief its judgement read.
create function pg_temp.mk_brief(p_n integer, p_k integer) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
    company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
  values (pg_temp.tid(p_n * 100 + 70 + p_k), pg_temp.tid(p_n * 100), 'role_brain', pg_temp.tid(p_n * 100 + 1),
    pg_temp.tid(51),
    (select stage_row.lock_version from app.client_company_stages as stage_row
      where stage_row.company_id = pg_temp.tid(21)), 1,
    pg_catalog.jsonb_build_object('schemaVersion', 1,
      'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_n * 100), 'companyId', pg_temp.tid(21),
        'title', 'Payments Engineer'),
      'mustHaves', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('id', 'm1', 'sourceKey', 'must_have:1',
          'text', case p_k when 1 then 'Five years running payment systems'
            else 'Six years running payment systems' end),
        pg_catalog.jsonb_build_object('id', 'm2', 'sourceKey', 'must_have:2',
          'text', 'Has owned an on-call rotation')),
      'niceToHaves', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('id', 'n1', 'sourceKey', 'nice_to_have:1',
          'text', 'Maintains an open-source library'),
        pg_catalog.jsonb_build_object('id', 'n2', 'sourceKey', 'nice_to_have:2',
          'text', 'Speaks at payments conferences')),
      'antiPatterns', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('id', 'a1', 'sourceKey', 'anti_pattern:1',
          'text', 'Only agency work')),
      'targetBackgrounds', '[]'::jsonb, 'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
      'seniority', pg_catalog.jsonb_build_object(
        'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
        'texts', '[]'::jsonb),
      'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
        'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
        'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
          'fundingTotalUsd', null, 'growthBasisPoints', null))),
    pg_catalog.md5('rq-brief-' || p_n::text || p_k::text) || pg_catalog.md5('rq-brief-x-' || p_n::text || p_k::text));
end
$function$;
-- A completed cycle of Role n with this id and number, in this mode, pinning this brief.
create function pg_temp.mk_cycle(p_id integer, p_n integer, p_number integer, p_mode text, p_brief uuid)
returns void language plpgsql as $function$
declare
  new_job_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (new_job_id, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    pg_temp.tid(p_id), 'succeeded', 1, new_job_id::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, completed_at, reject_sample_drawn_at,
    persona_mode, brief_id)
  select pg_temp.tid(p_id), pg_temp.tid(p_n * 100), p_number, 'completed', 'manual',
    (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      order by policy_row.version_number desc limit 1),
    brain_row.latest_approved_version_id, new_job_id, pg_catalog.now(), pg_catalog.now(),
    p_mode, p_brief
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_n * 100);
end
$function$;
-- A persona with one version of Role 1 (company searches look at the target company 1101).
create function pg_temp.mk_persona(p_n integer, p_label text) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_role_personas (id, role_id) values (pg_temp.tid(8100 + p_n), pg_temp.tid(100));
  insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
    schema_version, spec_json, label, rationale, created_by_member_id)
  values (pg_temp.tid(8200 + p_n), pg_temp.tid(100), pg_temp.tid(8100 + p_n), 1, 'human_edit', 2,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 2,
      'titles', pg_catalog.jsonb_build_array('Payments Engineer'),
      'currentEmployers', pg_catalog.jsonb_build_array(pg_temp.tid(1101)),
      'employment', 'current',
      'pastEmployers', pg_catalog.jsonb_build_array(pg_temp.tid(1102)),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
      'minTenureMonths', 12,
      'educationLevel', 'bachelor'),
    p_label, 'Persona rationale ' || p_n::text, pg_temp.tid(11));
  insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
  values (pg_temp.tid(8200 + p_n), pg_temp.tid(100), 'source', 0, pg_temp.tid(1101)),
    (pg_temp.tid(8200 + p_n), pg_temp.tid(100), 'past', 0, pg_temp.tid(1102));
  update app.autonomous_sourcing_role_personas
  set current_version_id = pg_temp.tid(8200 + p_n), lock_version = 1 where id = pg_temp.tid(8100 + p_n);
end
$function$;
-- The persona search of a cycle: scope company at target 1101, or the market.
create function pg_temp.mk_psearch(p_n integer, p_cycle integer, p_persona integer, p_scope text)
returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
    plan_rank, plan_status, company_searches_planned, market_searches_planned,
    variants_skipped_low_yield, duplicates_skipped)
  values (pg_temp.tid(p_cycle), pg_temp.tid(100), pg_temp.tid(8100 + p_persona),
    pg_temp.tid(8200 + p_persona), 0, 'planned',
    case when p_scope = 'company' then 1 else 0 end, case when p_scope = 'market' then 1 else 0 end, 0, 0);
  insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text,
    num_results, reserve_micro_usd)
  values (pg_temp.tid(8300 + p_n), pg_temp.tid(100), pg_temp.tid(p_cycle), pg_temp.tid(8100 + p_persona),
    pg_temp.tid(8200 + p_persona), 0, p_scope,
    case when p_scope = 'company' then pg_temp.tid(1101) end, 'title', 0,
    pg_catalog.md5('rq-search-' || p_n::text) || pg_catalog.md5('rq-search-x-' || p_n::text),
    'query ' || p_n::text, 20, private.autonomous_sourcing_search_reserve_micro_usd(20));
end
$function$;
-- A per-company search of the earlier engine for Role n in this cycle, at the target company t.
create function pg_temp.mk_osearch(p_n integer, p_cycle integer, p_target integer, p_search integer)
returns void language plpgsql as $function$
declare
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider_company_id, name, domain,
    source_group, rank, status)
  values (pg_temp.tid(p_target), pg_temp.tid(p_n * 100), 'rq-old-' || p_target::text,
    'Old Search Company ' || p_target::text, 'old-' || p_target::text || '.example.test', 'recommended', 90, 'queued');
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  values (new_version_id, pg_temp.tid(p_n * 100), pg_temp.tid(p_target), 1, 'human_edit', 1,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(p_target),
        'providerCompanyId', 'rq-old-' || p_target::text),
      'employment', 'current',
      'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
      'minTenureMonths', 12,
      'education', null,
      'sourceGroup', 'recommended',
      'rationale', 'Senior engineers who run payment systems at scale.'),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11), pg_temp.tid(p_n * 100 + 1));
  insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id, persona_version_id)
  values (pg_temp.tid(8400 + p_search), pg_temp.tid(p_n * 100), pg_temp.tid(p_cycle), pg_temp.tid(p_target),
    new_version_id);
end
$function$;
-- One judged result n of Role 1, found by this kind of search ('old', 'company' or 'market'), with
-- the judgement of its kind: a fit judgement (cycle and brief as given) or an older one. The verdict
-- and the number of nice-to-haves met, and when it was judged. A drawn rejection is hidden and
-- marked; every other result is queued. p_employer is the provider id of the current employer.
create function pg_temp.mk_result(p_n integer, p_kind text, p_verdict text, p_sample boolean,
  p_rank integer, p_day integer, p_cycle integer, p_brief integer default null,
  p_employer text default null, p_hit boolean default false, p_role integer default 1,
  p_osearch integer default 1)
returns void language plpgsql as $function$
declare
  must_haves jsonb;
  nice_haves jsonb;
  hits jsonb;
  judged_cycle uuid := pg_temp.tid(p_cycle);
begin
  insert into app.people (id, full_name) values (pg_temp.pe(p_n), 'Zed Quillfeather ' || p_n::text);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name, current_headline,
    profile_json, content_checksum, observed_at)
  values (pg_temp.sn(p_n), pg_temp.pe(p_n), 5, 'Zed Quillfeather ' || p_n::text,
    'Payments lead number ' || p_n::text,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'fullName', 'Zed Quillfeather ' || p_n::text,
      'headline', 'Payments lead number ' || p_n::text, 'currentTitle', 'Payments Lead',
      'currentCompanyName', 'Employer ' || p_n::text, 'location', 'London, UK',
      'photoUrl', 'https://photos.example.test/p' || p_n::text, 'exaPersonId', 'exa-person-' || p_n::text,
      'firstName', 'Zed', 'lastName', 'Quillfeather',
      'linkedinUrl', 'https://www.linkedin.com/in/zed-' || p_n::text,
      'profileText', 'PROFILE TEXT FOR ' || p_n::text || ' Ran the payment ledger for six years.',
      'currentEmployment', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'providerCompanyId', coalesce(p_employer, 'exa-rq-emp-' || p_n::text),
        'employerName', 'Employer ' || p_n::text, 'employerDomain', null, 'title', 'Payments Lead',
        'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', '2020-03'), 'endDate', null)),
      'pastEmployment', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'providerCompanyId', 'exa-rq-past-' || p_n::text, 'employerName', 'Past Employer ' || p_n::text,
        'employerDomain', null, 'title', 'Engineer',
        'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', '2015-01'),
        'endDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', '2017-06'))),
      'schools', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'name', 'Example University', 'degree', 'BSc Computing', 'startYear', 2008, 'endYear', 2012))),
    'rq-checksum-' || p_n::text, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id, first_cycle_id,
    search_id, target_company_id, persona_search_id, role_persona_version_id, status)
  values (pg_temp.rid(p_n), pg_temp.tid(p_role * 100), pg_temp.pe(p_n), pg_temp.sn(p_n), judged_cycle,
    case when p_kind = 'old' then pg_temp.tid(8400 + p_osearch) end,
    case p_kind when 'old' then (select search_row.target_company_id from app.autonomous_sourcing_searches as search_row
        where search_row.id = pg_temp.tid(8400 + p_osearch)) when 'company' then pg_temp.tid(1101) end,
    case p_kind when 'company' then pg_temp.tid(8301) when 'market' then pg_temp.tid(8302) end,
    case p_kind when 'company' then pg_temp.tid(8201) when 'market' then pg_temp.tid(8202) end,
    'awaiting_judgement');
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
    status, result_ids, attempt_count, settled_at)
  values (pg_temp.bt(p_n), pg_temp.tid(p_role * 100), judged_cycle, p_n, 'persisted',
    array[pg_temp.rid(p_n)], 1, pg_catalog.now());
  if p_brief is not null then
    must_haves := case p_verdict
      when 'strong' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('key', 'must_have:1', 'modelReading', 'met', 'reading', 'met',
          'basis', 'stated', 'quotes', pg_catalog.jsonb_build_array('Ran the payment ledger for six years'),
          'inference', null),
        pg_catalog.jsonb_build_object('key', 'must_have:2', 'modelReading', 'met', 'reading', 'met',
          'basis', 'inferred', 'quotes', pg_catalog.jsonb_build_array('Ran the ledger on-call'),
          'inference', 'Ran the ledger, so owned its pager.'))
      when 'maybe' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('key', 'must_have:1', 'modelReading', 'met', 'reading', 'met',
          'basis', 'stated', 'quotes', pg_catalog.jsonb_build_array('Ran the payment ledger for six years'),
          'inference', null),
        pg_catalog.jsonb_build_object('key', 'must_have:2', 'modelReading', 'cant_tell',
          'reading', 'cant_tell', 'basis', 'stated', 'quotes', '[]'::jsonb, 'inference', null))
      else pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('key', 'must_have:1', 'modelReading', 'not_met', 'reading', 'not_met',
          'basis', 'stated', 'quotes', pg_catalog.jsonb_build_array('Gardener at a nursery'),
          'inference', null),
        pg_catalog.jsonb_build_object('key', 'must_have:2', 'modelReading', 'met', 'reading', 'met',
          'basis', 'stated', 'quotes', pg_catalog.jsonb_build_array('Owned the on-call rotation'),
          'inference', null)) end;
    nice_haves := pg_catalog.jsonb_build_array(
      case when p_rank >= 1 then pg_catalog.jsonb_build_object('key', 'nice_to_have:1',
        'modelReading', 'met', 'reading', 'met', 'quotes', pg_catalog.jsonb_build_array('Maintainer of a Kafka client library'))
      else pg_catalog.jsonb_build_object('key', 'nice_to_have:1', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'quotes', '[]'::jsonb) end,
      case when p_rank >= 2 then pg_catalog.jsonb_build_object('key', 'nice_to_have:2',
        'modelReading', 'met', 'reading', 'met', 'quotes', pg_catalog.jsonb_build_array('Spoke at a payments summit'))
      else pg_catalog.jsonb_build_object('key', 'nice_to_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'quotes', '[]'::jsonb) end);
    hits := case when p_hit then pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'key', 'anti_pattern:1', 'quotes', pg_catalog.jsonb_build_array('Contract work for agencies only')))
      else '[]'::jsonb end;
    insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
      seniority_level, seniority_fit, fit_schema_version, brief_id, fit_must_haves_json,
      fit_nice_to_haves_json, fit_anti_patterns_json, still_to_check, confidence, fit_rank, fit_turns,
      fit_repair_json, created_at)
    values (pg_temp.jid(p_n), pg_temp.tid(p_role * 100), pg_temp.rid(p_n), judged_cycle, pg_temp.bt(p_n), 1,
      'judged', p_verdict, p_verdict, '[]'::jsonb, '[]'::jsonb,
      'Judgement reason ' || p_n::text || ' on the profile.',
      'ad000000-0000-4000-8000-000000000001', pg_temp.tid(p_role * 100 + 1), pg_temp.sn(p_n), 2,
      'senior', 'within', 1, pg_temp.tid(p_role * 100 + 70 + p_brief), must_haves, nice_haves, hits,
      'Confirm the notice period of ' || p_n::text || '.',
      case when p_verdict = 'strong' then 'high' else 'medium' end, p_rank, 1, null, pg_temp.day(p_day));
  else
    insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
      seniority_level, seniority_fit, created_at)
    values (pg_temp.jid(p_n), pg_temp.tid(p_role * 100), pg_temp.rid(p_n), judged_cycle, pg_temp.bt(p_n), 1,
      'judged', p_verdict, p_verdict,
      case when p_verdict = 'no' then pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
          'reading', 'not_met', 'evidence', 'Gardener at a nursery'),
        pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
          'reading', 'cant_tell', 'evidence', null))
      else pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
          'reading', 'met', 'evidence', 'Led card payment systems.'),
        pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
          'reading', 'cant_tell', 'evidence', null)) end,
      case when p_hit then pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'stableKey', 'anti_pattern:1', 'evidence', 'Contract work for agencies only')) else '[]'::jsonb end,
      'The profile fits the role as the Role Brain describes it.',
      (select prompt_row.id from app.ai_prompt_versions as prompt_row
        where prompt_row.capability = 'autonomous_sourcing_judgement'),
      pg_temp.tid(p_role * 100 + 1), pg_temp.sn(p_n), 1, 'senior', 'within', pg_temp.day(p_day));
  end if;
  update app.autonomous_sourcing_results set
    status = case when p_sample then 'hidden' when p_verdict = 'no' then 'hidden' else 'queued' end,
    reject_sample = p_sample
  where id = pg_temp.rid(p_n);
end
$function$;
-- A willingness read of result n, which follows its judgement: scored with this score, or not
-- enough data, or skipped.
create function pg_temp.mk_read(p_n integer, p_status text, p_score integer default null)
returns void language plpgsql as $function$
begin
  if p_status = 'scored' then
    insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
      input_manifest_json, started_at)
    values (pg_temp.tid(7000 + p_n), 'autonomous_sourcing_move_read', 'ae000000-0000-4000-8000-000000000001',
      'openai', 'gpt-6-sol', 'processing', 'autonomous-sourcing-move-read:' || pg_temp.mid(p_n)::text || ':1',
      pg_catalog.jsonb_build_object('moveReadId', pg_temp.mid(p_n)::text), pg_catalog.now());
    insert into app.autonomous_sourcing_move_reads (id, role_id, cycle_id, result_id, judgement_id,
      status, facts_json, signals_as_of, prompt_version_id, ai_run_id, attempt_count, claim_token)
    select pg_temp.mid(p_n), result_row.role_id, result_row.first_cycle_id, result_row.id, pg_temp.jid(p_n),
      'reading', '[{"id": "t1", "kind": "employer_tenure_months", "months": 47}, {"id": "v1", "kind": "vesting_estimate", "stage": "cliff_passed", "estimate": true}, {"id": "o1", "kind": "openness_score", "score": 40, "scoredOn": "2026-11-30"}]'::jsonb,
      pg_catalog.date(pg_catalog.now()), 'ae000000-0000-4000-8000-000000000001', pg_temp.tid(7000 + p_n), 1,
      pg_temp.tid(7500 + p_n)
    from app.autonomous_sourcing_results as result_row where result_row.id = pg_temp.rid(p_n);
    update app.autonomous_sourcing_move_reads set status = 'scored', score = p_score,
      band = private.autonomous_sourcing_move_band(p_score),
      factors_json = '[{"factId": "t1", "direction": "more_likely", "note": "Long tenure."}]'::jsonb,
      summary = 'Long tenure makes a move more likely.', claim_token = null, settled_at = pg_catalog.now()
    where id = pg_temp.mid(p_n);
  elsif p_status = 'not_enough_data' then
    insert into app.autonomous_sourcing_move_reads (id, role_id, cycle_id, result_id, judgement_id,
      status, facts_json, signals_as_of, settled_at)
    select pg_temp.mid(p_n), result_row.role_id, result_row.first_cycle_id, result_row.id, pg_temp.jid(p_n),
      'not_enough_data',
      '[{"id": "t1", "kind": "employer_tenure_months", "months": 47}, {"id": "v1", "kind": "vesting_estimate", "stage": "cliff_passed", "estimate": true}]'::jsonb,
      pg_catalog.date(pg_catalog.now()), pg_catalog.now()
    from app.autonomous_sourcing_results as result_row where result_row.id = pg_temp.rid(p_n);
  else
    insert into app.autonomous_sourcing_move_reads (id, role_id, cycle_id, result_id, judgement_id,
      status, skip_reason, settled_at)
    select pg_temp.mid(p_n), result_row.role_id, result_row.first_cycle_id, result_row.id, pg_temp.jid(p_n),
      'skipped', 'budget_exhausted', pg_catalog.now()
    from app.autonomous_sourcing_results as result_row where result_row.id = pg_temp.rid(p_n);
  end if;
end
$function$;
-- A tracked market company with a score and live news signals, written directly.
create function pg_temp.mk_market(p_n integer, p_exa text, p_score integer, p_signals integer)
returns void language plpgsql as $function$
begin
  insert into app.market_companies (id, exa_company_id, name, entry_reason, tracking_status, quiet_since,
    openness_score, openness_scored_on, openness_policy_version_id, openness_rule_version)
  values (pg_temp.tid(9000 + p_n), p_exa, 'Synthetic market company ' || p_n::text, 'role_target', 'tracked',
    null, p_score, pg_temp.today(), 'a5000000-0000-4000-8000-000000000001'::uuid, 'market-signal-rules-v1');
  for signal_index in 1..p_signals loop
    insert into app.market_signals (id, market_company_id, kind, origin, strength, occurred_on,
      last_confirmed_on, is_live, source_url, evidence_json, rule_version, policy_version_id, dedupe_key)
    values (pg_temp.tid(9100 + p_n * 10 + signal_index), pg_temp.tid(9000 + p_n), 'layoffs', 'news_research',
      case when signal_index = 1 then 'high' else 'medium' end, pg_temp.today() - signal_index * 10, null, true,
      'https://news.example/' || p_n::text || '/' || signal_index::text,
      pg_catalog.jsonb_build_object('publisher', 'news.example'), null, null,
      'layoffs:' || p_n::text || ':' || signal_index::text);
  end loop;
end
$function$;
-- A suppression of the person of result n for the company, created this many minutes before the
-- file began; and one that names a profile link the person has, and a candidacy for the person.
create function pg_temp.suppress(p_n integer, p_minutes integer default 0, p_company integer default 21)
returns void language sql as $function$
  insert into app.company_suppressions (company_id, person_id, reason, source_type,
    created_by_actor_kind, created_by_member_id, created_at)
  values (pg_temp.tid(p_company), pg_temp.pe(p_n), 'client_dnc', 'review_fixture', 'member', pg_temp.tid(11),
    pg_catalog.transaction_timestamp() - pg_catalog.make_interval(mins => p_minutes))
$function$;
create function pg_temp.suppress_by_link(p_n integer, p_minutes integer default 0) returns void
language plpgsql as $function$
declare suppression_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.person_identifiers (person_id, kind, raw_value, normalized_value, is_primary,
    first_seen_at, last_seen_at)
  values (pg_temp.pe(p_n), 'linkedin_url', 'https://www.linkedin.com/in/zed-' || p_n::text,
    'linkedin.com/in/zed-' || p_n::text, true, pg_catalog.now(), pg_catalog.now());
  insert into app.company_suppressions (id, company_id, person_id, reason, source_type,
    created_by_actor_kind, created_by_member_id, created_at)
  values (suppression_id, pg_temp.tid(21), null, 'client_dnc', 'review_fixture', 'member', pg_temp.tid(11),
    pg_catalog.transaction_timestamp() - pg_catalog.make_interval(mins => p_minutes));
  insert into app.company_suppression_identifiers (suppression_id, company_id, kind, raw_value, normalized_value)
  values (suppression_id, pg_temp.tid(21), 'linkedin_url', 'https://www.linkedin.com/in/zed-' || p_n::text,
    'linkedin.com/in/zed-' || p_n::text);
end
$function$;
create function pg_temp.pipeline(p_n integer) returns void language plpgsql as $function$
declare opened record;
begin
  select * into opened from private.open_candidacy(pg_temp.tid(100), pg_temp.pe(p_n), 'system',
    null, null, null, null, 'rq-fixture', null, pg_catalog.now(), null, null);
end
$function$;
grant execute on function pg_temp.mk_role(integer, text), pg_temp.mk_brief(integer, integer),
  pg_temp.mk_cycle(integer, integer, integer, text, uuid), pg_temp.mk_persona(integer, text),
  pg_temp.mk_psearch(integer, integer, integer, text), pg_temp.mk_osearch(integer, integer, integer, integer),
  pg_temp.mk_result(integer, text, text, boolean, integer, integer, integer, integer, text, boolean, integer, integer),
  pg_temp.mk_read(integer, text, integer), pg_temp.mk_market(integer, text, integer, integer),
  pg_temp.suppress(integer, integer, integer), pg_temp.suppress_by_link(integer, integer),
  pg_temp.pipeline(integer) to public;
-- Roles: 1 is the Role under test, which was per company until the fixture moves it to personas, 2
-- stays per company, 3 has no settings row.
select pg_temp.mk_role(1, 'per_company');
select pg_temp.mk_role(2, 'per_company');
select pg_temp.mk_role(3, null);
insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
  status_reason, provider_company_id) values
  (pg_temp.tid(1101), pg_temp.tid(100), 'Aurora Pay Exa', 'aurora.example.test', 'recommended', 'queued', null, 'prov-1101'),
  (pg_temp.tid(1102), pg_temp.tid(100), 'Brightwell Exa', 'brightwell.example.test', 'recommended', 'queued', null, 'prov-1102');
-- The earlier engine's round of Role 1 and of Role 2, with the searches of two companies each.
select pg_temp.mk_cycle(8001, 1, 1, 'per_company', null);
select pg_temp.mk_osearch(1, 8001, 1100, 1);
select pg_temp.mk_osearch(1, 8001, 1103, 3);
select pg_temp.mk_cycle(8011, 2, 1, 'per_company', null);
select pg_temp.mk_osearch(2, 8011, 1200, 2);
-- Results 11 and 12 of Role 1 are old judgements: a maybe, and a drawn rejection that hit an anti-pattern.
select pg_temp.mk_result(11, 'old', 'maybe', false, 0, 9, 8001);
select pg_temp.mk_result(12, 'old', 'no', true, 0, 10, 8001, null, null, true);
select pg_temp.mk_result(21, 'old', 'maybe', false, 0, 5, 8011, null, null, false, 2, 2);
select pg_temp.mk_result(22, 'old', 'maybe', false, 0, 6, 8011, null, null, false, 2, 2);
-- Role 1 moves to personas: two briefs, two persona rounds and the personas that searched.
update app.autonomous_sourcing_settings set persona_mode = 'role_personas',
  lock_version = lock_version + 1 where role_id = pg_temp.tid(100);
select pg_temp.mk_brief(1, 1);
select pg_temp.mk_brief(1, 2);
select pg_temp.mk_cycle(8002, 1, 2, 'role_personas', pg_temp.tid(171));
select pg_temp.mk_cycle(8003, 1, 3, 'role_personas', pg_temp.tid(172));
select pg_temp.mk_persona(1, 'Payments engineers at Aurora Pay');
select pg_temp.mk_persona(2, 'Payments leads in the wider market');
select pg_temp.mk_psearch(1, 8002, 1, 'company');
select pg_temp.mk_psearch(2, 8003, 2, 'market');
-- Results of the persona rounds. 8003 read brief 2, the Role's newest, and 8002 brief 1.
select pg_temp.mk_result(1, 'company', 'strong', false, 2, 3, 8003, 2, 'exa-rq-market-1');
select pg_temp.mk_result(2, 'company', 'strong', false, 2, 2, 8003, 2);
select pg_temp.mk_result(3, 'company', 'strong', false, 1, 1, 8002, 1);
select pg_temp.mk_result(4, 'market', 'strong', false, 0, 0, 8003, 2);
select pg_temp.mk_result(5, 'company', 'maybe', false, 1, 5, 8003, 2);
select pg_temp.mk_result(6, 'company', 'maybe', false, 0, 4, 8002, 1);
select pg_temp.mk_result(7, 'market', 'maybe', false, 0, 6, 8003, 2);
select pg_temp.mk_result(8, 'market', 'no', true, 0, 7, 8003, 2, null, true);
select pg_temp.mk_result(9, 'company', 'no', true, 0, 8, 8003, 2);
select pg_temp.mk_result(10, 'company', 'no', false, 0, 8, 8003, 2);
-- People who are held back now: 13 is suppressed by person, 14 by a profile link, 15 is in the
-- pipeline and 17 works for a company far above the client.
select pg_temp.mk_result(13, 'company', 'strong', false, 0, 11, 8003, 2);
select pg_temp.mk_result(14, 'company', 'maybe', false, 0, 12, 8003, 2);
select pg_temp.mk_result(15, 'company', 'strong', false, 0, 13, 8003, 2);
select pg_temp.mk_result(17, 'company', 'strong', false, 0, 14, 8003, 2, 'exa-rq-big');
select pg_temp.suppress(13, 10);
select pg_temp.suppress_by_link(14, 1);
select pg_temp.pipeline(15);
-- Willingness reads: scores 90, 20, 40, 100 and 99, a settled read with too little to score, a
-- skipped read, and no read for results 3, 5, 10 and the old judgements.
select pg_temp.mk_read(1, 'scored', 90);
select pg_temp.mk_read(2, 'scored', 20);
select pg_temp.mk_read(4, 'not_enough_data');
select pg_temp.mk_read(6, 'scored', 40);
select pg_temp.mk_read(7, 'scored', 100);
select pg_temp.mk_read(8, 'skipped');
select pg_temp.mk_read(9, 'scored', 99);
-- A tracked market company the employer of result 1 matches, with two live signals; and the profile
-- link of result 1.
select pg_temp.mk_market(1, 'exa-rq-market-1', 70, 2);
insert into app.person_identifiers (person_id, kind, raw_value, normalized_value, is_primary,
  first_seen_at, last_seen_at)
values (pg_temp.pe(1), 'linkedin_url', 'https://www.linkedin.com/in/zed-1', 'linkedin.com/in/zed-1', true,
  pg_catalog.now(), pg_catalog.now());
reset role;

-- ---------------------------------------------------------------------------
-- Wrappers of the door and of the decision doors
-- ---------------------------------------------------------------------------

-- The queue door as Member m on Role r, run as the web runtime: outcome, summary, cards and decided.
-- The auth user is the Member's own unless another is given.
create function pg_temp.door(p_member integer, p_role integer, p_sort text default 'fit',
  p_size integer default 50, p_offset integer default 0, p_since timestamptz default null,
  p_auth integer default null) returns jsonb language plpgsql as $function$
declare
  caller text := current_user;
  answer jsonb;
begin
  set local role provena_web;
  select pg_catalog.jsonb_build_object('outcome', door.outcome, 'summary', door.summary_json,
    'cards', door.cards_json, 'decided', door.decided_json)
  into answer
  from private.load_autonomous_sourcing_role_review_queue(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100), p_sort, p_size, p_offset,
    p_since) as door;
  execute pg_catalog.format('set local role %I', caller);
  return answer;
end
$function$;
-- The numbers of the fixture's results in the order the cards are in.
create function pg_temp.ids(p_door jsonb) returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(pg_temp.num(card.value ->> 'resultId')::text, ',' order by card.position), '')
  from pg_catalog.jsonb_array_elements(p_door -> 'cards') with ordinality as card(value, position)
$function$;
create function pg_temp.groups(p_door jsonb) returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(card.value ->> 'group', ',' order by card.position), '')
  from pg_catalog.jsonb_array_elements(p_door -> 'cards') with ordinality as card(value, position)
$function$;
create function pg_temp.positions(p_door jsonb) returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(card.value ->> 'position', ',' order by card.position), '')
  from pg_catalog.jsonb_array_elements(p_door -> 'cards') with ordinality as card(value, position)
$function$;
-- The card of result n on a read.
create function pg_temp.card(p_door jsonb, p_n integer) returns jsonb language sql as $function$
  select card.value from pg_catalog.jsonb_array_elements(p_door -> 'cards') as card(value)
  where pg_temp.num(card.value ->> 'resultId') = p_n
$function$;
-- The first read of Member 11 on Role 1 under a sort, whole.
create function pg_temp.all_cards(p_sort text default 'fit') returns jsonb language sql as $function$
  select pg_temp.door(11, 1, p_sort) $function$;
-- The counts of a read, as total:strong:maybe:second:suppressed:in pipeline.
create function pg_temp.counts(p_door jsonb) returns text language sql as $function$
  select (p_door -> 'summary' ->> 'totalCount') || ':' || (p_door -> 'summary' ->> 'strongCount') || ':'
    || (p_door -> 'summary' ->> 'maybeCount') || ':' || (p_door -> 'summary' ->> 'secondLookCount') || ':'
    || (p_door -> 'summary' ->> 'suppressedCount') || ':' || (p_door -> 'summary' ->> 'inPipelineCount')
$function$;
-- Decides result n of Role 1 as Member m, posting exactly what the card gave: its judgement, its
-- willingness read and the sort the queue was in. The outcome, whether it carries a decision, and
-- the id of the decision it stored.
create function pg_temp.dec(p_n integer, p_decision text, p_picks text[] default '{}'::text[],
  p_key integer default 1, p_member integer default 11, p_sort text default 'fit')
returns text language plpgsql as $function$
declare
  listed jsonb := pg_temp.door(p_member, 1, p_sort);
  shown jsonb := pg_temp.card(listed, p_n);
  answer text;
begin
  select door.outcome || ':' || (door.decision_id is not null)::text into answer
  from private.decide_autonomous_sourcing_result(pg_temp.tid(p_member), pg_temp.auth(p_member),
    pg_temp.tid(100), pg_temp.rid(p_n), p_decision, (shown ->> 'judgementId')::uuid,
    (shown ->> 'willingnessReadId')::uuid, listed -> 'summary' ->> 'appliedSort', p_picks, null, 4200,
    pg_temp.rk(p_key), pg_temp.corr()) as door;
  return answer;
end
$function$;
-- The undo door for a decision as Member m on Role 1.
create function pg_temp.und(p_decision uuid, p_key integer default 1, p_member integer default 11)
returns text language sql as $function$
  select door.outcome
  from private.undo_autonomous_sourcing_review_decision(pg_temp.tid(p_member), pg_temp.auth(p_member),
    pg_temp.tid(100), p_decision, pg_temp.rk(p_key), pg_temp.corr()) as door
$function$;
-- The id of the head decision of result n.
create function pg_temp.hd(p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select decision_row.id::text
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = %L and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id)$q$, pg_temp.rid(p_n)))::uuid
$function$;
-- The candidacy of result n's person on Role 1.
create function pg_temp.cand(p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select candidacy_row.id::text from app.candidacies as candidacy_row
    where candidacy_row.role_id = %L and candidacy_row.person_id = %L$q$, pg_temp.tid(100), pg_temp.pe(p_n)))::uuid
$function$;
-- Moves the decisions of result n back in time by this many seconds, with the immutability trigger
-- lifted for one statement, so the undo window can be tried at its edge.
create function pg_temp.age(p_n integer, p_seconds integer) returns text language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.autonomous_sourcing_review_decisions disable trigger autonomous_sourcing_review_decisions_immutable;
  update app.autonomous_sourcing_review_decisions
  set decided_at = decided_at - pg_catalog.make_interval(secs => p_seconds)
  where result_id = pg_temp.rid(p_n);
  alter table app.autonomous_sourcing_review_decisions enable trigger autonomous_sourcing_review_decisions_immutable;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
-- What nothing may change by a read: the rows a read could touch, and the lock versions.
create function pg_temp.world() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_results)::text
    || ':' || (select pg_catalog.sum(lock_version) from app.autonomous_sourcing_results)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_judgements)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_move_reads)::text
    || ':' || (select pg_catalog.sum(lock_version) from app.autonomous_sourcing_move_reads)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions)::text
    || ':' || (select pg_catalog.count(*) from app.candidacies)::text
    || ':' || (select pg_catalog.count(*) from app.audit_events)::text
    || ':' || (select pg_catalog.count(*) from app.outbox_events)::text
    || ':' || (select pg_catalog.count(*) from app.idempotency_records)::text$q$)
$function$;
grant execute on function pg_temp.door(integer, integer, text, integer, integer, timestamptz, integer),
  pg_temp.ids(jsonb), pg_temp.groups(jsonb), pg_temp.positions(jsonb), pg_temp.card(jsonb, integer),
  pg_temp.all_cards(text), pg_temp.counts(jsonb),
  pg_temp.dec(integer, text, text[], integer, integer, text), pg_temp.und(uuid, integer, integer),
  pg_temp.hd(integer), pg_temp.cand(integer), pg_temp.age(integer, integer), pg_temp.world() to public;

-- The numbers of a read's cards in order of number, so two reads can be compared as sets.
create function pg_temp.sorted_ids(p_door jsonb) returns text language sql as $function$
  select pg_catalog.string_agg(pg_temp.num(card.value ->> 'resultId')::text, ','
    order by pg_temp.num(card.value ->> 'resultId'))
  from pg_catalog.jsonb_array_elements(p_door -> 'cards') as card(value)
$function$;
-- The results the waiting-results helper of the one-click review holds for Role 1, by number.
create function pg_temp.waiting() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.string_agg((pg_catalog.substr(waiting.result_id::text, 33, 4)::integer - 1000)::text,
      ',' order by pg_catalog.substr(waiting.result_id::text, 33, 4)::integer)
    from private.autonomous_sourcing_waiting_results('00000000-0000-4000-8000-000003760100', null) as waiting$q$)
$function$;
-- Whether result n is among a read's cards.
create function pg_temp.listed(p_door jsonb, p_n integer) returns boolean language sql as $function$
  select pg_temp.card(p_door, p_n) is not null $function$;
-- The Member's current decisions of a read as number:decision:canUndo:hasUndoUntil, by number.
create function pg_temp.dl(p_door jsonb) returns text language sql as $function$
  select pg_catalog.string_agg(pg_temp.num(item.value ->> 'resultId')::text || ':' || (item.value ->> 'decision') || ':'
    || (item.value ->> 'canUndo') || ':' || ((item.value -> 'undoUntil') <> 'null'::jsonb)::text, ',' 
    order by pg_temp.num(item.value ->> 'resultId'))
  from pg_catalog.jsonb_array_elements(p_door -> 'decided') as item(value)
$function$;
-- A policy version newer than every other, with this switch and this undo window.
create function pg_temp.policy(p_enabled boolean default true, p_undo_hours integer default 24)
returns text language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_policy_versions (id, version_number, origin, cycle_cap_micro_usd,
    monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle, judged_per_cycle_max,
    move_read_enabled, review_undo_hours, reject_sample_percent)
  values (pg_catalog.gen_random_uuid(), 91 + p_undo_hours, 'migration', 5000000, 50000000, 5, 5, 200,
    p_enabled, p_undo_hours, 10);
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
-- Reads under both sorts, a page, a Member of another login and a Role of the other engine, and
-- whether the state a read could touch is the same afterwards.
create function pg_temp.reads_write_nothing() returns text language plpgsql as $function$
declare
  before_state text := pg_temp.world();
  read_count integer;
begin
  select pg_catalog.count(*) into read_count from (
    select pg_temp.door(11, 1, 'fit') union all select pg_temp.door(11, 1, 'willingness')
    union all select pg_temp.door(12, 1, 'fit', 3, 3, pg_catalog.transaction_timestamp() - interval '1 hour')
    union all select pg_temp.door(11, 2)) as reads;
  return (read_count = 4 and before_state = pg_temp.world())::text;
end
$function$;
grant execute on function pg_temp.sorted_ids(jsonb), pg_temp.waiting(), pg_temp.listed(jsonb, integer),
  pg_temp.dl(jsonb), pg_temp.policy(boolean, integer), pg_temp.reads_write_nothing() to public;

-- ---------------------------------------------------------------------------
-- Outcomes and scope
-- ---------------------------------------------------------------------------

select is(pg_temp.door(11, 1) ->> 'outcome', 'loaded', 'an active Member reads the queue of a Role in the persona mode');
select is(pg_temp.door(11, 1, 'fit', 50, 0, null, 12) ->> 'outcome', 'actor_forbidden',
  'an auth user that is not the Member''s own is refused');
select is(pg_temp.door(13, 1) ->> 'outcome', 'actor_forbidden', 'a Member whose access was revoked is refused');
select is(pg_temp.door(14, 1) ->> 'outcome', 'actor_forbidden', 'a Member the database does not know is refused');
select is((select pg_catalog.count(*)::integer
  from (values (pg_temp.door(13, 1)), (pg_temp.door(11, 1, 'fit', 50, 0, null, 12))) as refused(door)
  where refused.door -> 'summary' <> 'null'::jsonb or refused.door -> 'cards' <> 'null'::jsonb
    or refused.door -> 'decided' <> 'null'::jsonb), 0,
  'a refused actor gets no summary, no card and no decision');
select is((select pg_catalog.string_agg(answer.door ->> 'outcome', ',' order by answer.position)
  from (values
    (1, pg_temp.door(11, null)), (2, pg_temp.door(11, 1, 'newest')), (3, pg_temp.door(11, 1, null)),
    (4, pg_temp.door(11, 1, 'fit', 0)), (5, pg_temp.door(11, 1, 'fit', 51)), (6, pg_temp.door(11, 1, 'fit', null)),
    (7, pg_temp.door(11, 1, 'fit', 25, -1)), (8, pg_temp.door(11, 1, 'fit', 25, 10001)),
    (9, pg_temp.door(11, 1, 'fit', 25, null)),
    (10, pg_temp.door(11, 1, 'fit', 25, 0, pg_catalog.transaction_timestamp() + interval '1 minute'))
  ) as answer(position, door)),
  'invalid_request,invalid_request,invalid_request,invalid_request,invalid_request,invalid_request,invalid_request,invalid_request,invalid_request,invalid_request',
  'a null Role, an unknown sort, a page of none or over fifty, an offset below zero or over ten thousand, and a time after now are invalid requests');
select is((select pg_catalog.count(*)::integer
  from (values (pg_temp.door(11, 1, 'newest')), (pg_temp.door(11, 1, 'fit', 51))) as refused(door)
  where refused.door -> 'summary' <> 'null'::jsonb or refused.door -> 'cards' <> 'null'::jsonb
    or refused.door -> 'decided' <> 'null'::jsonb), 0, 'an invalid request gets no JSON');
select is(pg_temp.door(11, 99) ->> 'outcome', 'role_not_found', 'a Role that does not exist is not found');
select is(pg_temp.door(11, 2) ->> 'outcome' || ',' || (pg_temp.door(11, 3) ->> 'outcome'), 'not_role_personas,not_role_personas',
  'a Role of the per-company engine and a Role with no settings row are not served here');
select is((select pg_catalog.count(*)::integer
  from (values (pg_temp.door(11, 2)), (pg_temp.door(11, 3)), (pg_temp.door(11, 99))) as refused(door)
  where refused.door -> 'summary' <> 'null'::jsonb or refused.door -> 'cards' <> 'null'::jsonb
    or refused.door -> 'decided' <> 'null'::jsonb), 0, 'a Role that is not served here gets no JSON');
select is(pg_temp.ids(pg_temp.door(11, 1, 'fit', 1, 0)) || ';' || pg_temp.ids(pg_temp.door(11, 1, 'willingness', 50, 10000)) || ';'
  || (pg_temp.door(11, 1, 'fit', 50, 10000) ->> 'outcome'), '2;;loaded',
  'a page of one at offset zero and an offset at the limit are served, the second with no card');
select ok(pg_temp.scene_worker(null, array[
    $q$select door.outcome from private.load_autonomous_sourcing_role_review_queue(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), 'fit', 25, 0, null) as door$q$]) like '%raised 42501%',
  'the worker runtime cannot call the door');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.ids(pg_temp.door(11, 1, 'fit'))$q$,
    $q$select pg_temp.ids(pg_temp.door(11, 1, 'fit'))$q$]), '2,1,3,4,5,6,7,11,8,9,12 | 2,1,3,4,5,6,7,11,8,9,12',
  'the web runtime reads the queue, and twice the same');

-- ---------------------------------------------------------------------------
-- Order, groups and the willingness sort
-- ---------------------------------------------------------------------------

select is(pg_temp.ids(pg_temp.door(11, 1, 'fit')), '2,1,3,4,5,6,7,11,8,9,12',
  'by fit: strong, then maybe, then second looks, each by nice-to-haves met and then oldest; an unsampled no, a suppressed person, one in the pipeline and one above the client are not listed');
select is(pg_temp.groups(pg_temp.door(11, 1, 'fit')),
  'strong,strong,strong,strong,maybe,maybe,maybe,maybe,second_look,second_look,second_look',
  'the groups come in the fixed order');
select is(pg_temp.positions(pg_temp.door(11, 1, 'fit')), '1,2,3,4,5,6,7,8,9,10,11', 'positions count from one in the whole list');
select is(pg_temp.ids(pg_temp.door(11, 1, 'willingness')), '1,2,3,4,7,6,5,11,9,8,12',
  'by willingness: the score orders inside each group, unscored cards last, and fit and age still order those');
select is(pg_temp.groups(pg_temp.door(11, 1, 'willingness')), pg_temp.groups(pg_temp.door(11, 1, 'fit')),
  'no card changes group under the willingness sort');
select is(pg_temp.card(pg_temp.door(11, 1, 'willingness'), 7) ->> 'position' || ',' ||
  (pg_temp.card(pg_temp.door(11, 1, 'willingness'), 9) ->> 'position'), '5,9',
  'a maybe that scores 100 is after every strong card and a second look that scores 99 after every maybe');
select is(pg_temp.sorted_ids(pg_temp.door(11, 1, 'willingness')), pg_temp.sorted_ids(pg_temp.door(11, 1, 'fit')),
  'the same cards are listed under both sorts');
select is(pg_temp.counts(pg_temp.door(11, 1, 'willingness')), pg_temp.counts(pg_temp.door(11, 1, 'fit')),
  'every count is the same under both sorts');
select is((pg_temp.door(11, 1, 'willingness') -> 'summary' ->> 'appliedSort') || ',' || (pg_temp.door(11, 1, 'fit') -> 'summary' ->> 'appliedSort')
  || ',' || (pg_temp.door(11, 1) -> 'summary' ->> 'willingnessEnabled'), 'willingness,fit,true',
  'the summary says which sort was applied and that the willingness read is on');
select is(pg_temp.sorted_ids(pg_temp.door(11, 1, 'fit')), pg_temp.waiting(),
  'the cards are the waiting results of the one-click review');
select is(pg_temp.ids(pg_temp.door(11, 1, 'willingness', 3, 6)) || ' ' || pg_temp.groups(pg_temp.door(11, 1, 'willingness', 3, 6)),
  '5,11,9 maybe,maybe,second_look', 'a page of the willingness sort across a group boundary keeps the groups in order');
select is(pg_temp.scene_web($q$select pg_temp.policy(false)$q$, array[
    $q$select pg_temp.ids(pg_temp.door(11, 1, 'willingness'))$q$,
    $q$select (pg_temp.door(11, 1, 'willingness') -> 'summary' ->> 'appliedSort') || ',' || (pg_temp.door(11, 1, 'willingness') -> 'summary' ->> 'willingnessEnabled')$q$,
    $q$select (select pg_catalog.count(*) from pg_catalog.jsonb_array_elements(pg_temp.door(11, 1, 'willingness') -> 'cards') as card(value)
        where card.value -> 'willingness' <> 'null'::jsonb or card.value -> 'willingnessReadId' <> 'null'::jsonb)::text$q$]),
  '2,1,3,4,5,6,7,11,8,9,12 | fit,false | 0',
  'with the willingness read switched off the sort falls back to fit and no card carries a willingness or its read');

-- ---------------------------------------------------------------------------
-- Counts and what was dropped
-- ---------------------------------------------------------------------------

select is(pg_temp.counts(pg_temp.door(11, 1)), '11:4:4:3:2:1',
  'the counts: listed, strong, maybe, second looks, suppressed by person or by link, in the pipeline');
select is((pg_temp.door(11, 1) -> 'summary' ->> 'strongCount')::integer + (pg_temp.door(11, 1) -> 'summary' ->> 'maybeCount')::integer
  + (pg_temp.door(11, 1) -> 'summary' ->> 'secondLookCount')::integer, (pg_temp.door(11, 1) -> 'summary' ->> 'totalCount')::integer,
  'the three groups add up to the total');
select is((pg_temp.door(11, 1) -> 'summary' -> 'droppedSince')::text, 'null', 'no dropped count without an earlier read time');
select is(pg_temp.door(11, 1, 'fit', 25, 0, pg_catalog.transaction_timestamp() - interval '5 minutes') -> 'summary' -> 'droppedSince' ->> 'suppressedCount'
  || ',' || (pg_temp.door(11, 1, 'fit', 25, 0, pg_catalog.transaction_timestamp() - interval '5 minutes') -> 'summary' -> 'droppedSince' ->> 'inPipelineCount'),
  '1,1', 'of the people held back, one suppression and one candidacy began after the time given');
select is(pg_temp.door(11, 1, 'fit', 25, 0, pg_catalog.transaction_timestamp()) -> 'summary' -> 'droppedSince' ->> 'suppressedCount'
  || ',' || (pg_temp.door(11, 1, 'fit', 25, 0, pg_catalog.transaction_timestamp()) -> 'summary' -> 'droppedSince' ->> 'inPipelineCount'),
  '0,0', 'a hold that began at that very time was already there when the read was made');
select is(((pg_temp.door(11, 1, 'fit', 25, 0, pg_catalog.transaction_timestamp() - interval '5 minutes') -> 'summary' -> 'droppedSince' ->> 'since')::timestamptz
  = pg_catalog.transaction_timestamp() - interval '5 minutes')::text || ',' ||
  ((pg_temp.door(11, 1) -> 'summary' ->> 'readAt')::timestamptz = pg_catalog.transaction_timestamp())::text, 'true,true',
  'the time given is given back and readAt is the time of the read, to pass on the next time');
select is(pg_temp.counts(pg_temp.door(11, 1, 'fit', 25, 0, pg_catalog.transaction_timestamp() - interval '5 minutes')), '11:4:4:3:2:1',
  'asking what was dropped does not change what is listed');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.x('select pg_temp.pipeline(2)')$q$,
    $q$select pg_temp.x('select pg_temp.suppress(1, 0)')$q$,
    $q$select pg_temp.ids(pg_temp.door(11, 1))$q$,
    $q$select pg_temp.counts(pg_temp.door(11, 1))$q$,
    $q$select (pg_temp.door(11, 1, 'fit', 25, 0, pg_catalog.transaction_timestamp() - interval '5 minutes') -> 'summary' -> 'droppedSince' ->> 'suppressedCount')
        || ',' || (pg_temp.door(11, 1, 'fit', 25, 0, pg_catalog.transaction_timestamp() - interval '5 minutes') -> 'summary' -> 'droppedSince' ->> 'inPipelineCount')$q$]),
  'done | done | 3,4,5,6,7,11,8,9,12 | 9:2:4:3:3:2 | 2,2',
  'a person who becomes do-not-contact or enters the pipeline after the read is not listed, is counted, and is counted as dropped since');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.x('select pg_temp.suppress(1, 0, 22)')$q$,
    $q$select pg_temp.ids(pg_temp.door(11, 1))$q$,
    $q$select pg_temp.counts(pg_temp.door(11, 1))$q$]),
  'done | 2,1,3,4,5,6,7,11,8,9,12 | 11:4:4:3:2:1',
  'a suppression of another company does not hold back the people of this Role');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.x($c$update app.company_suppressions set is_active = false, revoked_at = pg_catalog.now(),
        revoked_by_member_id = pg_temp.tid(11) where person_id = pg_temp.pe(13)$c$)$q$,
    $q$select pg_temp.x($c$update app.company_suppressions set is_active = false, revoked_at = pg_catalog.now(),
        revoked_by_member_id = pg_temp.tid(11) where person_id is null and company_id = pg_temp.tid(21)$c$)$q$,
    $q$select pg_temp.ids(pg_temp.door(11, 1))$q$,
    $q$select pg_temp.counts(pg_temp.door(11, 1))$q$]),
  'done | done | 2,1,3,4,13,5,6,7,14,11,8,9,12 | 13:5:5:3:0:1',
  'a lifted suppression brings the person back in their place');

-- ---------------------------------------------------------------------------
-- The recheck on read
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web($q$select pg_temp.mk_result(16, 'old', 'maybe', false, 0, 15, 8001, null, null, false, 1, 3)$q$, array[
    $q$select (pg_temp.listed(pg_temp.door(11, 1), 16))::text$q$,
    $q$select pg_temp.x($c$insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name,
        name_key, domain, created_by_member_id) values (pg_temp.tid(100), 'member_added', 'member',
        'Old Search Company 1103', 'old search company 1103', 'old-1103.example.test', pg_temp.tid(11))$c$)$q$,
    $q$select (pg_temp.listed(pg_temp.door(11, 1), 16))::text$q$,
    $q$select pg_temp.counts(pg_temp.door(11, 1))$q$]),
  'true | done | false | 11:4:4:3:2:1',
  'a person found at a company an exclusion covers now is not listed and not counted');
select is(pg_temp.scene_web($q$select pg_temp.mk_result(19, 'market', 'strong', false, 0, 16, 8003, 2, 'exa-rq-blocked')$q$, array[
    $q$select (pg_temp.listed(pg_temp.door(11, 1), 19))::text$q$,
    $q$select pg_temp.x($c$insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name,
        name_key, provider, provider_company_id, created_by_member_id) values (pg_temp.tid(100), 'member_added', 'member',
        'Blocked Corp', private.autonomous_sourcing_company_name_key('Blocked Corp'), 'exa', 'exa-rq-blocked', pg_temp.tid(11))$c$)$q$,
    $q$select (pg_temp.listed(pg_temp.door(11, 1), 19))::text$q$,
    $q$select pg_temp.counts(pg_temp.door(11, 1))$q$]),
  'true | done | false | 11:4:4:3:2:1',
  'a market find whose current employer the Role now blocks is not listed and not counted');
select is(pg_temp.scene_web($q$select pg_temp.mk_result(18, 'company', 'strong', false, 0, 17, 8003, 2)$q$, array[
    $q$select (pg_temp.listed(pg_temp.door(11, 1), 18))::text$q$,
    $q$select pg_temp.x($c$update app.person_profile_snapshots set profile_redacted_at = pg_catalog.now(),
        profile_json = '{"redacted": true}'::jsonb where id = pg_temp.sn(18)$c$)$q$,
    $q$select (pg_temp.listed(pg_temp.door(11, 1), 18))::text$q$,
    $q$select pg_temp.counts(pg_temp.door(11, 1))$q$]),
  'true | done | false | 11:4:4:3:2:1',
  'a person whose profile was redacted is not listed and not counted');
select is(pg_temp.scene_web($q$select pg_temp.mk_result(18, 'company', 'strong', false, 0, 17, 8003, 2, 'exa-rq-big')$q$, array[
    $q$select (pg_temp.listed(pg_temp.door(11, 1), 18))::text$q$,
    $q$select pg_temp.counts(pg_temp.door(11, 1))$q$]),
  'false | 11:4:4:3:2:1',
  'a person who works for a company above the client''s stage is not listed and not counted');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.x($c$update app.autonomous_sourcing_results set status = 'queued' where id = pg_temp.rid(10)$c$)$q$,
    $q$select pg_temp.ids(pg_temp.door(11, 1))$q$,
    $q$select pg_temp.x($c$update app.autonomous_sourcing_results set status = 'awaiting_judgement' where id = pg_temp.rid(2)$c$)$q$,
    $q$select pg_temp.ids(pg_temp.door(11, 1))$q$]),
  'done | 2,1,3,4,5,6,7,11,8,9,12 | done | 1,3,4,5,6,7,11,8,9,12',
  'a rejection that was not drawn is never listed, even when its status says queued, and a result that is not reviewable is not listed');

-- ---------------------------------------------------------------------------
-- Paging
-- ---------------------------------------------------------------------------

select is(pg_temp.ids(pg_temp.door(11, 1, 'fit', 4, 0)) || '/' || pg_temp.ids(pg_temp.door(11, 1, 'fit', 4, 4)) || '/'
  || pg_temp.ids(pg_temp.door(11, 1, 'fit', 4, 8)), '2,1,3,4/5,6,7,11/8,9,12',
  'pages of four are disjoint and together are the whole list');
select is(pg_temp.positions(pg_temp.door(11, 1, 'fit', 4, 4)) || '/' || pg_temp.positions(pg_temp.door(11, 1, 'fit', 4, 8)),
  '5,6,7,8/9,10,11', 'positions run on from the offset');
select is((pg_temp.door(11, 1, 'fit', 4, 0) -> 'summary' ->> 'totalCount') || ',' || (pg_temp.door(11, 1, 'fit', 4, 4) -> 'summary' ->> 'totalCount')
  || ',' || (pg_temp.door(11, 1, 'fit', 4, 8) -> 'summary' ->> 'totalCount'), '11,11,11', 'every page reports the whole total');
select is(pg_temp.ids(pg_temp.door(11, 1, 'fit', 4, 12)) || '|' || (pg_temp.door(11, 1, 'fit', 4, 12) -> 'summary' ->> 'totalCount')
  || '|' || (pg_temp.door(11, 1, 'fit', 4, 12) ->> 'outcome'), '|11|loaded', 'an offset beyond the total is an empty page with the true total');
select is((pg_temp.door(11, 1, 'fit', 4, 4) -> 'summary' ->> 'pageSize') || ',' || (pg_temp.door(11, 1, 'fit', 4, 4) -> 'summary' ->> 'pageOffset'),
  '4,4', 'the summary says which page it is');

-- ---------------------------------------------------------------------------
-- What a card holds
-- ---------------------------------------------------------------------------

select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(pg_temp.card(pg_temp.door(11, 1), 1)) as key_row(key)),
  'antiPatterns,confidence,cycleNumber,earlierBrief,employer,fitRank,foundBy,group,judgedAt,judgementId,mustHaves,niceToHaves,position,profile,reason,rejectSample,resultId,seniority,shownAt,stillToCheck,verdict,willingness,willingnessReadId',
  'a card has exactly the documented keys');
select is((select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile') as key_row(key)) || ';' ||
  (select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile' -> 'profileJson') as key_row(key)),
  'fullName,headline,linkedinUrl,location,profileJson,profileSchemaVersion;collectionEvidence,currentCompanyName,currentEmployment,currentTitle,fullName,headline,location,pastEmployment,schemaVersion,schools',
  'the profile carries its face and the history keys the decoder reads, and nothing else');
select is((select pg_catalog.count(*)::integer from (
  select pg_catalog.jsonb_path_query(pg_temp.door(11, 1, 'willingness'), 'strict $.**') as value) as walked
  where pg_catalog.jsonb_typeof(walked.value) = 'object' and (walked.value ? 'photoUrl' or walked.value ? 'profileText'
    or walked.value ? 'exaPersonId' or walked.value ? 'firstName' or walked.value ? 'lastName')), 0,
  'no photo, profile text, provider id or split name appears at any depth');
select is((position('PROFILE TEXT' in pg_temp.door(11, 1)::text) + position('photos.example.test' in pg_temp.door(11, 1)::text)
  + position('exa-person-' in pg_temp.door(11, 1)::text)), 0, 'none of their values appears anywhere in the read');
select is(pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile' ->> 'fullName' || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile' ->> 'headline')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile' ->> 'location') || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile' ->> 'linkedinUrl')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile' ->> 'profileSchemaVersion') || '|'
  || coalesce(pg_temp.card(pg_temp.door(11, 1), 2) -> 'profile' ->> 'linkedinUrl', 'none'),
  'Zed Quillfeather 1|Payments lead number 1|London, UK|https://www.linkedin.com/in/zed-1|5|none',
  'the face of the profile: name, headline, place and the public profile link the person has');
select is((pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile' -> 'profileJson' -> 'currentEmployment' -> 0 ->> 'employerName') || ','
  || pg_catalog.jsonb_array_length(pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile' -> 'profileJson' -> 'pastEmployment') || ','
  || pg_catalog.jsonb_array_length(pg_temp.card(pg_temp.door(11, 1), 1) -> 'profile' -> 'profileJson' -> 'schools'),
  'Employer 1,1,1', 'the experience and the education are on the card');
select is(pg_temp.card(pg_temp.door(11, 1), 1) -> 'mustHaves', '[
  {"key": "must_have:1", "text": "Six years running payment systems", "reading": "met", "basis": "stated", "quotes": ["Ran the payment ledger for six years"], "inference": null},
  {"key": "must_have:2", "text": "Has owned an on-call rotation", "reading": "met", "basis": "inferred", "quotes": ["Ran the ledger on-call"], "inference": "Ran the ledger, so owned its pager."}]'::jsonb,
  'each must-have has its reading, its quotes, its basis and, when inferred, what was inferred');
select is((pg_temp.card(pg_temp.door(11, 1), 3) -> 'mustHaves' -> 0 ->> 'text') || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'mustHaves' -> 0 ->> 'text'),
  'Five years running payment systems|Six years running payment systems',
  'the text of a must-have is the text of the brief the judgement read');
select is(pg_temp.card(pg_temp.door(11, 1), 1) -> 'niceToHaves', '[
  {"key": "nice_to_have:1", "text": "Maintains an open-source library", "reading": "met", "quotes": ["Maintainer of a Kafka client library"]},
  {"key": "nice_to_have:2", "text": "Speaks at payments conferences", "reading": "met", "quotes": ["Spoke at a payments summit"]}]'::jsonb,
  'each nice-to-have has its reading and quotes');
select is(pg_temp.card(pg_temp.door(11, 1), 4) -> 'niceToHaves' -> 0 ->> 'reading' || ',' || (pg_temp.card(pg_temp.door(11, 1), 4) -> 'niceToHaves' -> 1 ->> 'reading')
  || ',' || (pg_temp.card(pg_temp.door(11, 1), 4) -> 'niceToHaves' -> 0 ->> 'quotes'), 'cant_tell,cant_tell,[]',
  'a nice-to-have the judge could not tell has no quote');
select is(pg_temp.card(pg_temp.door(11, 1), 8) -> 'antiPatterns', '[
  {"key": "anti_pattern:1", "text": "Only agency work", "quotes": ["Contract work for agencies only"]}]'::jsonb,
  'an anti-pattern hit has the brief''s text and its quotes');
select is((pg_temp.card(pg_temp.door(11, 1), 1) ->> 'stillToCheck') || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) ->> 'confidence') || '|'
  || (pg_temp.card(pg_temp.door(11, 1), 1) ->> 'fitRank') || '|' || (pg_temp.card(pg_temp.door(11, 1), 5) ->> 'confidence') || '|'
  || (pg_temp.card(pg_temp.door(11, 1), 1) ->> 'reason'),
  'Confirm the notice period of 1.|high|2|medium|Judgement reason 1 on the profile.',
  'what is still to check, the confidence, the fit rank and the reason in one sentence');
select is(pg_temp.card(pg_temp.door(11, 1), 1) -> 'seniority', '{"fit": "within", "band": {"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}, "level": "senior"}'::jsonb,
  'the seniority of the person and the band the judge read');
select is(pg_temp.card(pg_temp.door(11, 1), 1) -> 'foundBy', pg_catalog.jsonb_build_object(
  'kind', 'role_persona', 'personaId', pg_temp.tid(8101), 'personaVersionId', pg_temp.tid(8201),
  'personaLabel', 'Payments engineers at Aurora Pay', 'scope', 'company',
  'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(1101), 'name', 'Aurora Pay Exa', 'domain', 'aurora.example.test')),
  'a company search is found by the persona, by its label, and names the company it looked at');
select is(pg_temp.card(pg_temp.door(11, 1), 4) -> 'foundBy', pg_catalog.jsonb_build_object(
  'kind', 'role_persona', 'personaId', pg_temp.tid(8102), 'personaVersionId', pg_temp.tid(8202),
  'personaLabel', 'Payments leads in the wider market', 'scope', 'market', 'company', null),
  'a market search is found by the persona, by its label, and names no company');
select is((pg_temp.card(pg_temp.door(11, 1), 11) -> 'foundBy' ->> 'kind') || '|' || (pg_temp.card(pg_temp.door(11, 1), 11) -> 'foundBy' -> 'company' ->> 'name')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 11) -> 'foundBy' -> 'company' ->> 'sourceGroup') || '|'
  || ((pg_temp.card(pg_temp.door(11, 1), 11) -> 'foundBy' ->> 'searchId') = pg_temp.tid(8401)::text)::text,
  'company_search|Old Search Company 1100|recommended|true', 'a result of the earlier engine is found by its company search');
select is(pg_temp.card(pg_temp.door(11, 1), 11) -> 'mustHaves', '[
  {"key": "must_have:1", "text": "Runs payment systems", "reading": "met", "basis": "stated", "quotes": ["Led card payment systems."], "inference": null},
  {"key": "must_have:2", "text": "Has led engineers", "reading": "cant_tell", "basis": "stated", "quotes": [], "inference": null}]'::jsonb,
  'an older judgement shows its readings in the same shape, stated, with the evidence as the one quote');
select is((pg_temp.card(pg_temp.door(11, 1), 11) -> 'niceToHaves')::text || '|' || coalesce(pg_temp.card(pg_temp.door(11, 1), 11) ->> 'stillToCheck', 'null')
  || '|' || coalesce(pg_temp.card(pg_temp.door(11, 1), 11) ->> 'confidence', 'null') || '|' || coalesce(pg_temp.card(pg_temp.door(11, 1), 11) ->> 'fitRank', 'null'),
  '[]|null|null|null', 'an older judgement has no nice-to-haves, nothing still to check, no confidence and no fit rank');
select is(pg_temp.card(pg_temp.door(11, 1), 12) -> 'antiPatterns', '[
  {"key": "anti_pattern:1", "text": "Only agency work", "quotes": ["Contract work for agencies only"]}]'::jsonb,
  'an older judgement shows its anti-pattern hit with the Role Brain''s text');
select is((select pg_catalog.count(*)::integer from pg_catalog.jsonb_array_elements(pg_temp.door(11, 1) -> 'cards') as card(value)
  where (card.value ->> 'group' = 'second_look') is distinct from (card.value ->> 'rejectSample')::boolean
    or (card.value ->> 'group' = 'second_look') is distinct from (card.value ->> 'verdict' = 'no')), 0,
  'a second look is a drawn rejection with the verdict no, and only a second look is');
select is((pg_temp.card(pg_temp.door(11, 1), 1) -> 'employer' ->> 'name') || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'employer' -> 'market' ->> 'liveSignalCount')
  || '|' || pg_catalog.jsonb_array_length(pg_temp.card(pg_temp.door(11, 1), 1) -> 'employer' -> 'market' -> 'signals')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'employer' -> 'market' -> 'score' ->> 'state')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'employer' -> 'market' -> 'score' ->> 'opennessScore')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'employer' -> 'market' -> 'signals' -> 0 ->> 'strength'),
  'Employer 1|2|2|current|70|high', 'the employer the market tracks has its openness and its live signals, strongest first');
select is(pg_temp.card(pg_temp.door(11, 1), 1) -> 'employer' -> 'market' -> 'signals' -> 0 ->> 'publisher'
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'employer' -> 'market' -> 'signals' -> 0 ->> 'sourceUrl'),
  'news.example|https://news.example/1/1', 'a news signal names its publisher and its page');
select is((pg_temp.card(pg_temp.door(11, 1), 2) -> 'employer' ->> 'name') || '|' || (pg_temp.card(pg_temp.door(11, 1), 2) -> 'employer' -> 'market')::text,
  'Employer 2|null', 'an employer the market does not track has a name and no market part');
select is(pg_temp.card(pg_temp.door(11, 1), 1) -> 'willingness' ->> 'score' || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'willingness' ->> 'band')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'willingness' -> 'factors' -> 0 -> 'fact' ->> 'kind')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'willingness' ->> 'signalsAsOf') || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) -> 'willingness' ->> 'summary'),
  '90|high|employer_tenure_months|' || pg_catalog.to_char(pg_catalog.transaction_timestamp() at time zone 'UTC', 'YYYY-MM-DD') || '|Long tenure makes a move more likely.',
  'a willingness read has its score, band, factors with the fact each cites, summary and the day of its signals');
select is((pg_temp.card(pg_temp.door(11, 1), 3) -> 'willingness' ->> 'notAvailableReason') || '|' || coalesce(pg_temp.card(pg_temp.door(11, 1), 3) -> 'willingness' ->> 'status', 'null')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 4) -> 'willingness' ->> 'notAvailableReason') || '|' || (pg_temp.card(pg_temp.door(11, 1), 8) -> 'willingness' ->> 'notAvailableReason')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 11) -> 'willingness' ->> 'notAvailableReason'),
  'not_read|null|not_enough_data|budget_exhausted|not_read',
  'a result with no read says it was not read, a thin one says not enough data and a skipped one says why');
select is((pg_temp.card(pg_temp.door(11, 1), 1) ->> 'willingnessReadId') || '|' || coalesce(pg_temp.card(pg_temp.door(11, 1), 3) ->> 'willingnessReadId', 'none')
  || '|' || (pg_temp.card(pg_temp.door(11, 1), 4) ->> 'willingnessReadId') || '|' || (pg_temp.card(pg_temp.door(11, 1), 1) ->> 'judgementId'),
  pg_temp.mid(1)::text || '|none|' || pg_temp.mid(4)::text || '|' || pg_temp.jid(1)::text,
  'a card names the judgement and the settled willingness read a decision must post back, and none when there is no read');
select is((pg_temp.card(pg_temp.door(11, 1), 1) ->> 'earlierBrief') || ',' || (pg_temp.card(pg_temp.door(11, 1), 3) ->> 'earlierBrief') || ','
  || (pg_temp.card(pg_temp.door(11, 1), 6) ->> 'earlierBrief') || ',' || (pg_temp.card(pg_temp.door(11, 1), 11) ->> 'earlierBrief') || ','
  || (pg_temp.card(pg_temp.door(11, 1), 12) ->> 'earlierBrief'), 'false,true,true,true,true',
  'a judgement on the Role''s newest brief is current, one on an earlier brief or on none is an earlier one');
select is((pg_temp.card(pg_temp.door(11, 1), 1) ->> 'cycleNumber') || ',' || (pg_temp.card(pg_temp.door(11, 1), 3) ->> 'cycleNumber') || ','
  || (pg_temp.card(pg_temp.door(11, 1), 11) ->> 'cycleNumber') || ',' || coalesce(pg_temp.card(pg_temp.door(11, 1), 1) ->> 'shownAt', 'never'),
  '3,2,1,never', 'the round that judged the card and that nobody has had it in front of them yet');

-- ---------------------------------------------------------------------------
-- What the Member decided, and whether each decision can still be taken back
-- ---------------------------------------------------------------------------

-- One scene runs the decisions of two Members through the real decide and undo doors, posting what
-- the card gave, and reads the queue and the decisions after each step the assertions name.
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(2, 'approved', '{}', 1)$q$,
    $q$select pg_temp.dec(3, 'rejected', array['location'], 2)$q$,
    $q$select pg_temp.dec(1, 'approved', '{}', 3, 12)$q$,
    $q$select pg_temp.dec(4, 'rejected', array['wrong_level'], 4)$q$,
    $q$select pg_temp.und(pg_temp.hd(4), 5)$q$,
    $q$select pg_temp.dec(5, 'approved', '{}', 6)$q$,
    $q$select pg_temp.und(pg_temp.hd(5), 7)$q$,
    $q$select pg_temp.dec(6, 'approved', '{}', 8)$q$,
    $q$select pg_temp.dec(7, 'approved', '{}', 9)$q$,
    $q$select pg_temp.dec(8, 'rejected', array['wrong_background'], 10)$q$,
    $q$select pg_temp.dec(9, 'rejected', array['location'], 11, 11, 'willingness')$q$],
  $q$select pg_temp.ids(pg_temp.door(11, 1)) || ' ' || pg_temp.counts(pg_temp.door(11, 1))$q$),
  'approved:true | rejected:true | approved:true | rejected:true | undone | approved:true | undone | approved:true | approved:true | rejected:true | rejected:true | 4,5,11,12 4:1:2:1:2:1',
  'the decide door takes what the card gave, and a card whose decision was undone is back in the queue while the person''s closed candidacy does not hold it back');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(2, 'approved', '{}', 1)$q$,
    $q$select pg_temp.dec(4, 'rejected', array['wrong_level'], 4)$q$,
    $q$select pg_temp.und(pg_temp.hd(4), 5)$q$,
    $q$select pg_temp.dec(5, 'approved', '{}', 6)$q$,
    $q$select pg_temp.und(pg_temp.hd(5), 7)$q$],
  $q$select pg_temp.sorted_ids(pg_temp.door(11, 1)) || ' ' || pg_temp.waiting() $q$),
  'approved:true | rejected:true | undone | approved:true | undone | 1,3,4,5,6,7,8,9,11,12 1,3,4,5,6,7,8,9,11,12',
  'after undone decisions the cards are still the waiting results of the one-click review');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(2, 'approved', '{}', 1)$q$,
    $q$select pg_temp.dec(3, 'rejected', array['location'], 2)$q$,
    $q$select pg_temp.dec(1, 'approved', '{}', 3, 12)$q$,
    $q$select pg_temp.dec(4, 'rejected', array['wrong_level'], 4)$q$,
    $q$select pg_temp.und(pg_temp.hd(4), 5)$q$,
    $q$select pg_temp.dec(5, 'approved', '{}', 6)$q$,
    $q$select pg_temp.und(pg_temp.hd(5), 7)$q$,
    $q$select pg_temp.dec(6, 'approved', '{}', 8)$q$,
    $q$select pg_temp.dec(7, 'approved', '{}', 9)$q$,
    $q$select pg_temp.dec(8, 'rejected', array['wrong_background'], 10)$q$,
    $q$select pg_temp.age(6, 86399)$q$,
    $q$select pg_temp.age(3, 86400)$q$,
    $q$select pg_temp.x(pg_catalog.format($c$insert into app.message_drafts (kind, company_id, role_id, candidacy_id,
        channel, body_text, created_by_actor_kind, created_by_member_id)
      values ('client_chase', %L, %L, %L, 'email', 'A synthetic draft.', 'member', %L)$c$,
      pg_temp.tid(21), pg_temp.tid(100), pg_temp.cand(7), pg_temp.tid(11)))$q$],
  $q$select pg_temp.dl(pg_temp.door(11, 1)) || ' ' || pg_temp.dl(pg_temp.door(12, 1))$q$),
  'approved:true | rejected:true | approved:true | rejected:true | undone | approved:true | undone | approved:true | approved:true | rejected:true | done | done | done | '
    || '2:approved:true:true,3:rejected:false:false,6:approved:true:true,7:approved:false:false,8:rejected:true:true 1:approved:true:true',
  'each Member sees only their own current decisions: an undone one is no decision, an answer after the window or after outreach started cannot be undone, and the others can');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(2, 'approved', '{}', 1)$q$,
    $q$select pg_temp.dec(3, 'rejected', array['location'], 2)$q$,
    $q$select pg_temp.dec(6, 'approved', '{}', 8)$q$,
    $q$select pg_temp.dec(7, 'approved', '{}', 9)$q$,
    $q$select pg_temp.dec(8, 'rejected', array['wrong_background'], 10)$q$,
    $q$select pg_temp.age(6, 86399)$q$,
    $q$select pg_temp.age(3, 86400)$q$,
    $q$select pg_temp.x(pg_catalog.format($c$insert into app.message_drafts (kind, company_id, role_id, candidacy_id,
        channel, body_text, created_by_actor_kind, created_by_member_id)
      values ('client_chase', %L, %L, %L, 'email', 'A synthetic draft.', 'member', %L)$c$,
      pg_temp.tid(21), pg_temp.tid(100), pg_temp.cand(7), pg_temp.tid(11)))$q$,
    $q$select pg_temp.und(pg_temp.hd(2), 20) || ',' || pg_temp.und(pg_temp.hd(3), 21) || ',' || pg_temp.und(pg_temp.hd(6), 22)
      || ',' || pg_temp.und(pg_temp.hd(7), 23) || ',' || pg_temp.und(pg_temp.hd(8), 24)$q$],
  null),
  'approved:true | rejected:true | approved:true | approved:true | rejected:true | done | done | done | undone,undo_window_closed,undone,outreach_started,undone',
  'the undo door answers as the queue said: it takes back what canUndo was true for and refuses the rest for the reasons');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(6, 'approved', '{}', 8)$q$,
    $q$select pg_temp.age(6, 86399)$q$,
    $q$select (pg_temp.door(11, 1) -> 'decided' -> 0 ->> 'undoUntil')::timestamptz - (pg_temp.door(11, 1) -> 'summary' ->> 'readAt')::timestamptz$q$,
    $q$select pg_temp.age(6, 1)$q$,
    $q$select (pg_temp.door(11, 1) -> 'decided' -> 0 ->> 'canUndo') || ',' || ((pg_temp.door(11, 1) -> 'decided' -> 0 -> 'undoUntil') = 'null'::jsonb)::text$q$],
  null),
  'approved:true | done | 00:00:01 | done | false,true',
  'the window closes at exactly the hours of the policy after the decision, and a closed window has no undoUntil');
select is(pg_temp.scene_web($q$select pg_temp.policy(true, 1)$q$, array[
    $q$select pg_temp.dec(2, 'approved', '{}', 1)$q$,
    $q$select pg_temp.age(2, 1800)$q$,
    $q$select (pg_temp.door(11, 1) -> 'decided' -> 0 ->> 'canUndo') || ',' || ((pg_temp.door(11, 1) -> 'decided' -> 0 ->> 'undoUntil')::timestamptz
      - (pg_temp.door(11, 1) -> 'summary' ->> 'readAt')::timestamptz)::text$q$,
    $q$select pg_temp.age(2, 1800)$q$,
    $q$select (pg_temp.door(11, 1) -> 'decided' -> 0 ->> 'canUndo')$q$,
    $q$select pg_temp.und(pg_temp.hd(2), 2)$q$],
  null),
  'approved:true | done | true,00:30:00 | done | false | undo_window_closed',
  'the undo window is the hours of the current policy');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(1, 'approved', '{}', 1)$q$,
    $q$select pg_temp.dec(9, 'rejected', array['location'], 2, 11, 'willingness')$q$],
  $q$select pg_temp.q(pg_catalog.format($c$select pg_catalog.string_agg(coalesce(decision_row.move_read_id::text, 'none') || '/' || coalesce(decision_row.queue_sort, 'none')
      || '/' || (decision_row.judgement_id = pg_temp.jid(pg_temp.num(decision_row.result_id::text)))::text, ',' order by decision_row.queue_sort)
    from app.autonomous_sourcing_review_decisions as decision_row where decision_row.role_id = %L$c$, pg_temp.tid(100)))$q$),
  'approved:true | rejected:true | ' || pg_temp.mid(1)::text || '/fit/true,' || pg_temp.mid(9)::text || '/willingness/true',
  'a decision stores the judgement, the willingness read and the sort the card gave');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(2, 'approved', '{}', 1)$q$,
    $q$select pg_temp.dec(3, 'rejected', array['location'], 2, 12)$q$],
  $q$select pg_temp.dl(pg_temp.door(11, 1)) || ' ' || pg_temp.dl(pg_temp.door(12, 1)) || ' ' || coalesce(pg_temp.dl(pg_temp.door(11, 1, 'fit', 25, 0, null, null)), 'none')$q$),
  'approved:true | rejected:true | 2:approved:true:true 3:rejected:true:true 2:approved:true:true',
  'a Member sees their own decisions and not another Member''s');

select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(2, 'approved', '{}', 1)$q$,
    $q$select pg_temp.x($c$update app.autonomous_sourcing_results set status = 'queued' where id = pg_temp.rid(2)$c$)$q$,
    $q$select pg_temp.ids(pg_temp.door(11, 1))$q$,
    $q$select door.outcome from private.decide_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.rid(2), 'rejected', pg_temp.jid(2), null, 'fit', array['location'], null, 4200,
        pg_temp.rk(2), pg_temp.corr()) as door$q$],
  null),
  'approved:true | done | 1,3,4,5,6,7,11,8,9,12 | already_decided',
  'a result whose chain ends in an answer is not listed even if its status still says queued, as the decide door answers it already decided');

-- ---------------------------------------------------------------------------
-- The queue of the earlier engine and writes
-- ---------------------------------------------------------------------------

select is(pg_temp.scene_web(null, array[
    $q$select door.outcome || ':' || pg_catalog.jsonb_array_length(door.cards_json)::text || ':' || (door.summary_json ->> 'waitingCount')
        from private.load_autonomous_sourcing_review_queue_v4(pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(200)) as door$q$]),
  'loaded:2:2', 'the queue door of the per-company engine still reads a per-company Role as it did');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('load_autonomous_sourcing_review_queue', 'load_autonomous_sourcing_review_queue_v2',
      'load_autonomous_sourcing_review_queue_v3', 'load_autonomous_sourcing_review_queue_v4',
      'autonomous_sourcing_waiting_results', 'load_autonomous_sourcing_move_reads')
    and (pg_catalog.strpos(proc_row.prosrc, 'role_review_queue') > 0
      or pg_catalog.strpos(proc_row.prosrc, 'review_queue_employer_excluded') > 0)), 0,
  'no earlier queue door, no waiting-results helper and no willingness door knows the new objects');
select is(pg_temp.reads_write_nothing(), 'true',
  'reads write nothing: results, judgements, willingness reads, decisions, candidacies, audit, outbox and idempotency are as they were');

select * from finish();
rollback;
