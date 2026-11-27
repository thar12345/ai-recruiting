-- PRO-651. A Role's Activity page: what each cycle did and cost, what the Role spent this UTC
-- month by source, and the web door that sets the Role's monthly cap. The cost the cap counts
-- is the stored cost, an estimate wherever the real cost is not known, so every figure is read
-- as charged, known and unknown, and a cycle's two kinds add up to its stored cost while a
-- month's four sources add up to the number the paid doors read. The cap door applies the
-- sweep's own pause decision, so a cap below the month's spend pauses the Role and a raised
-- cap clears the pause, and the sweep that follows writes nothing.
begin;
select plan(152);

create temporary table activity_doors (signature text primary key, runtime_role text) on commit drop;
insert into activity_doors (signature, runtime_role) values
  ('private.load_autonomous_sourcing_activity(uuid, uuid, uuid)', 'provena_web'),
  ('private.set_autonomous_sourcing_monthly_cap(uuid, uuid, uuid, bigint, bigint, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_ai_attempt_costs(text, text, integer)', null),
  ('private.autonomous_sourcing_cycle_spend(uuid)', null),
  ('private.autonomous_sourcing_month_spend_parts(uuid)', null),
  ('private.autonomous_sourcing_cycle_decision_counts(uuid)', null);
grant select on activity_doors to public;

-- Objects, ledger and grants.
select is((select pg_catalog.count(*)::integer
  from activity_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null),
  6, 'the two doors and four helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261122125555'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer
  from activity_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the two doors run only as the web runtime and the four helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join activity_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']),
  6, 'all six are security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join activity_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'no function name reaches the 63 character limit and risks truncation');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join activity_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_ai_attempt_costs:s,autonomous_sourcing_cycle_decision_counts:s,autonomous_sourcing_cycle_spend:s,autonomous_sourcing_month_spend_parts:s,load_autonomous_sourcing_activity:s,set_autonomous_sourcing_monthly_cap:v',
  'the read and its helpers are stable, so one snapshot serves a whole read, and the cap door is volatile');


grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000033901'),
  ('00000000-0000-4000-8000-000000033902'),
  ('00000000-0000-4000-8000-000000033903');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000339' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.auth(p_member integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000339' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.auth(integer) to public;

-- Helpers read and write as the table owner role and hand the caller's role back.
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
-- Runs a statement as the owner, always undoes it, and reports what stopped it: ok
-- when it would have succeeded, else the violated constraint or the SQLSTATE.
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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;

create temporary table st (k text primary key, v text) on commit drop;
grant all on st to public;
create function pg_temp.keep(p_key text, p_value text) returns void language sql as $function$
  insert into st values (p_key, p_value) on conflict (k) do update set v = excluded.v
$function$;
create function pg_temp.kept(p_key text) returns text language sql as $function$
  select v from st where k = p_key
$function$;
grant execute on function pg_temp.keep(text, text), pg_temp.kept(text) to public;

-- ---------------------------------------------------------------------------
-- Fixtures: Members, Companies, and Roles with an approved Role Brain, a switch that
-- is on and a Company Brain.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000033901',
   'activity-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000033902',
   'activity-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000033903',
   'activity-second@example.test', null, 'active', null);
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Activity Alpha', 'activity-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Activity Other', 'activity-other', pg_temp.tid(11));
-- A cycle needs the client's own stage, so each Company has one.
insert into app.client_company_stages (company_id, headcount, source) values
  (pg_temp.tid(21), 50, 'provider'), (pg_temp.tid(22), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)),
  (pg_temp.tid(42), pg_temp.tid(22));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'advance-fixture', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'advance-fixture-22', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);

-- A Role whose approved Role Brain (version 1) holds two must-haves, an anti-pattern and a
-- target company, beside a newer draft (version 2) with the same company. Its switch is on
-- and no cycle has run.
create function pg_temp.mk_role(p_n integer, p_company integer default 21)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_catalog.gen_random_uuid();
  draft_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Activity Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'advance-v1-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb),
    (draft_id, new_brain_id, 2, 'human_edit', 1, 'advance-v2-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section,
    display_text, ordinal, origin_kind, created_by_member_id)
  values
    (approved_id, 'must_have:1', 'must_have', 'Five years running payment systems', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'must_have:2', 'must_have', 'Has led a team of engineers', 1, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'anti_pattern:1', 'anti_pattern', 'Hops jobs every year', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'target:1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'must_have:1', 'must_have', 'NEWERDRAFT one', 0, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'must_have:2', 'must_have', 'NEWERDRAFT two', 1, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'anti_pattern:1', 'anti_pattern', 'NEWERDRAFT hop', 0, 'human_authored', pg_temp.tid(11)),
    (draft_id, 'target:1', 'target_company', 'Aurora Pay', 0, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id,
    latest_approved_version_id = approved_id where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled,
    enabled_changed_by_member_id, enabled_changed_at)
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now());
end
$function$;
grant execute on function pg_temp.mk_role(integer, integer) to public;
create function pg_temp.new_role(p_n integer) returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  perform pg_temp.mk_role(p_n);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.new_role(integer) to public;
reset role;

-- A valid persona for a target, the way the persona stage stores one.
create function pg_temp.pj(p_target uuid) returns jsonb language sql as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'company', pg_catalog.jsonb_build_object('targetCompanyId', p_target,
      'providerCompanyId', pg_temp.q(pg_catalog.format(
        'select provider_company_id from app.autonomous_sourcing_target_companies where id = %L',
        p_target))),
    'employment', 'current',
    'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
    'minTenureMonths', 12,
    'education', null,
    'sourceGroup', 'mentioned',
    'rationale', 'Senior engineers who run payment systems at scale.')
$function$;
grant execute on function pg_temp.pj(uuid) to public;

-- A cycle a door opened, taken up to its judge stage: the worker's target stage claims
-- it, the first company is identified and has a persona and a planned search, and the
-- claim is released.
create function pg_temp.prep_cycle(p_role integer, p_cycle uuid) returns void
language plpgsql as $function$
declare
  caller text := current_user;
  claimed record;
  target_id uuid;
  version_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(p_cycle);
  if claimed.outcome <> 'claimed' then
    raise exception 'cycle not claimed: %', claimed.outcome;
  end if;
  perform 1 from private.release_autonomous_sourcing_cycle(p_cycle, claimed.claim_token);
  set local role provena_migrator;
  update app.autonomous_sourcing_target_companies as target_update set
    status = 'queued',
    provider_company_id = 'exa-' || p_role::text || '-' || target_update.rank::text,
    domain = 'company-' || p_role::text || '-' || target_update.rank::text || '.example.test'
  where target_update.role_id = pg_temp.tid(p_role * 100)
    and target_update.status = 'pending_lookup';
  select target_select.id into target_id
  from app.autonomous_sourcing_target_companies as target_select
  where target_select.role_id = pg_temp.tid(p_role * 100) and target_select.rank = 1;
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  select version_id, brain_row.role_id, target_id,
    coalesce((select pg_catalog.max(existing.version_number)
      from app.autonomous_sourcing_persona_versions as existing
      where existing.target_company_id = target_id), 0) + 1,
    'human_edit', 1, pg_temp.pj(target_id),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  insert into app.autonomous_sourcing_searches (role_id, cycle_id, target_company_id,
    persona_version_id)
  values (pg_temp.tid(p_role * 100), p_cycle, target_id, version_id);
  update app.autonomous_sourcing_cycles set personas_planned_at = pg_catalog.now(),
    searches_planned_at = pg_catalog.now(), status = 'searching'
  where id = p_cycle;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.prep_cycle(integer, uuid) to public;

-- The cycle's claim queues a target list build when the Role's inputs are newer than the
-- last build. A test that is not about the build ends it, the way the worker would.
create function pg_temp.end_builds(p_role integer) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds set status = 'completed',
    completed_at = pg_catalog.now() where role_id = %L and status in ('queued', 'researching', 'confirming')$q$,
    pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.open_builds(p_role integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_target_list_builds
    where role_id = %L and status in ('queued', 'researching', 'confirming')$q$, pg_temp.tid(p_role * 100)))::integer
$function$;
grant execute on function pg_temp.end_builds(integer), pg_temp.open_builds(integer) to public;

-- The Role's newest cycle, and how many cycles it has.
create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.ncyc(p_role integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format('select count(*)::text from app.autonomous_sourcing_cycles where role_id = %L',
    pg_temp.tid(p_role * 100)))::integer
$function$;
grant execute on function pg_temp.cyc(integer), pg_temp.ncyc(integer) to public;

-- Ends the Role's open cycle with its sample drawn and p_queued results queued.
create function pg_temp.end_cycle(p_role integer, p_queued integer, p_drawn boolean default true)
returns void language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set status = 'completed',
    completed_at = pg_catalog.now(), queued_count = %s, judged_count = %s,
    reject_sample_drawn_at = case when %L then pg_catalog.now() end
    where role_id = %L and status not in ('completed', 'failed')$q$, p_queued, p_queued, p_drawn,
    pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.end_cycle(integer, integer, boolean) to public;

-- p_total results the Role's newest cycle judged maybe, set-based, the first p_decided of
-- them already rejected by the Member. With p_sample they are judge rejections drawn into
-- the reject sample instead.
create function pg_temp.bulk(p_role integer, p_label text, p_total integer,
  p_decided integer default 0, p_sample boolean default false) returns void
language plpgsql as $function$
declare
  caller text := current_user;
  cycle_ref uuid := pg_temp.cyc(p_role);
  search_row app.autonomous_sourcing_searches%rowtype;
  prompt_ref uuid;
  brain_ref uuid;
  base_index integer;
  readings jsonb;
begin
  set local role provena_migrator;
  select * into search_row from app.autonomous_sourcing_searches
  where autonomous_sourcing_searches.cycle_id = cycle_ref limit 1;
  select prompt_row.id into prompt_ref from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_judgement';
  select brain_row.latest_approved_version_id into brain_ref from app.role_brains as brain_row
  where brain_row.role_id = search_row.role_id;
  select coalesce(pg_catalog.max(batch_row.batch_index), -1) into base_index
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = cycle_ref;
  readings := case when p_sample then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
        'reading', 'not_met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null)) end;
  with nums as (
    select n, pg_catalog.gen_random_uuid() as person_id, pg_catalog.gen_random_uuid() as snapshot_id,
      pg_catalog.gen_random_uuid() as result_id, pg_catalog.gen_random_uuid() as batch_id,
      pg_catalog.gen_random_uuid() as judgement_id
    from pg_catalog.generate_series(1, p_total) as series(n)),
  people_in as (
    insert into app.people (id, full_name)
    select nums.person_id, 'Bulk Quillfeather ' || p_label || ' ' || nums.n::text from nums returning id),
  snapshots_in as (
    insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
      current_headline, current_title, current_company_name, profile_json, content_checksum, observed_at)
    select nums.snapshot_id, nums.person_id, 5, 'Bulk Quillfeather ' || p_label || ' ' || nums.n::text,
      null, null, null,
      pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
      'bulk-' || p_label || '-' || nums.n::text, pg_catalog.now()
    from nums returning id),
  results_in as (
    insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
      first_cycle_id, search_id, target_company_id, status, reject_sample)
    select nums.result_id, search_row.role_id, nums.person_id, nums.snapshot_id, cycle_ref,
      search_row.id, search_row.target_company_id,
      case when nums.n <= p_decided then 'rejected' when p_sample then 'hidden' else 'queued' end,
      p_sample
    from nums returning id),
  batches_in as (
    insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
      status, result_ids, attempt_count, settled_at)
    select nums.batch_id, search_row.role_id, cycle_ref, base_index + nums.n, 'persisted',
      array[nums.result_id], 1, pg_catalog.now()
    from nums returning id),
  judgements_in as (
    insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version)
    select nums.judgement_id, search_row.role_id, nums.result_id, cycle_ref, nums.batch_id, 1,
      'judged', case when p_sample then 'no' else 'maybe' end,
      case when p_sample then 'no' else 'maybe' end, readings, '[]'::jsonb,
      'The profile fits the role as the Role Brain describes it.', prompt_ref, brain_ref,
      nums.snapshot_id, 1
    from nums returning id)
  insert into app.autonomous_sourcing_review_decisions (role_id, result_id, person_id, cycle_id,
    decision, quick_picks, judge_verdict, reject_sample, decided_by_member_id, judgement_id)
  select search_row.role_id, nums.result_id, nums.person_id, cycle_ref, 'rejected',
    array['wrong_level'], case when p_sample then 'no' else 'maybe' end, p_sample,
    pg_temp.tid(11), nums.judgement_id
  from nums where nums.n <= p_decided;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.bulk(integer, text, integer, integer, boolean) to public;

-- The Member rejects p_count more of the results still waiting in the Role's newest cycle.
create function pg_temp.reject_waiting(p_role integer, p_count integer) returns void
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  with picked as (
    select result_row.id as result_id, result_row.person_id, judgement_row.id as judgement_id,
      judgement_row.cycle_id, result_row.reject_sample, judgement_row.verdict
    from app.autonomous_sourcing_results as result_row
    join app.autonomous_sourcing_judgements as judgement_row
      on judgement_row.result_id = result_row.id and judgement_row.status = 'judged'
    where result_row.role_id = pg_temp.tid(p_role * 100)
      and judgement_row.cycle_id = pg_temp.cyc(p_role)
      and result_row.status in ('queued', 'hidden')
    order by result_row.id limit p_count),
  decided as (
    insert into app.autonomous_sourcing_review_decisions (role_id, result_id, person_id,
      cycle_id, decision, quick_picks, judge_verdict, reject_sample, decided_by_member_id,
      judgement_id)
    select pg_temp.tid(p_role * 100), picked.result_id, picked.person_id, picked.cycle_id,
      'rejected', array['wrong_level'], picked.verdict, picked.reject_sample,
      pg_temp.tid(11), picked.judgement_id
    from picked returning result_id)
  update app.autonomous_sourcing_results set status = 'rejected'
  where id in (select result_id from decided);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.reject_waiting(integer, integer) to public;

-- A person with a profile snapshot, a result a search found, and the judgement that queued
-- it, for the fixtures that need one by name.
create function pg_temp.judged(p_role integer, p_label text, p_verdict text default 'maybe')
returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  cycle_ref uuid := pg_temp.cyc(p_role);
  person_ref uuid := pg_catalog.gen_random_uuid();
  snapshot_ref uuid := pg_catalog.gen_random_uuid();
  result_ref uuid := pg_catalog.gen_random_uuid();
  batch_ref uuid := pg_catalog.gen_random_uuid();
  search_row app.autonomous_sourcing_searches%rowtype;
  readings jsonb := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
      'reading', 'met', 'evidence', 'Led card payment systems.'),
    pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
      'reading', 'cant_tell', 'evidence', null));
begin
  set local role provena_migrator;
  select * into search_row from app.autonomous_sourcing_searches
  where autonomous_sourcing_searches.cycle_id = cycle_ref limit 1;
  insert into app.people (id, full_name) values (person_ref, 'Zed Quillfeather ' || p_label);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    profile_json, content_checksum, observed_at)
  values (snapshot_ref, person_ref, 5, 'Zed Quillfeather ' || p_label,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
    'checksum-' || p_label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status)
  values (result_ref, search_row.role_id, person_ref, snapshot_ref, cycle_ref, search_row.id,
    search_row.target_company_id, 'awaiting_judgement');
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
    status, result_ids, attempt_count, settled_at)
  select batch_ref, search_row.role_id, cycle_ref,
    coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1, 'persisted', array[result_ref], 1,
    pg_catalog.now()
  from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id = cycle_ref;
  insert into app.autonomous_sourcing_judgements (role_id, result_id, cycle_id, batch_id,
    attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
    reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version)
  select search_row.role_id, result_ref, cycle_ref, batch_ref, 1, 'judged', p_verdict, p_verdict,
    readings, '[]'::jsonb, 'The profile fits the role as the Role Brain describes it.',
    (select prompt_row.id from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_judgement'),
    brain_row.latest_approved_version_id, snapshot_ref, 1
  from app.role_brains as brain_row where brain_row.role_id = search_row.role_id;
  update app.autonomous_sourcing_results as result_update set
    status = case p_verdict when 'no' then 'hidden' else 'queued' end
  where result_update.id = result_ref;
  execute pg_catalog.format('set local role %I', caller);
  return result_ref;
end
$function$;
grant execute on function pg_temp.judged(integer, text, text) to public;

-- The worker's door calls, kept as json so a test reads any column.
create function pg_temp.wcall(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_worker;
  execute pg_catalog.format('select to_jsonb(call_row) from (%s) as call_row', p_sql) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
create function pg_temp.wrows(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_worker;
  execute pg_catalog.format('select coalesce(jsonb_agg(to_jsonb(call_row)), ''[]''::jsonb) from (%s) as call_row', p_sql) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
grant execute on function pg_temp.wcall(text), pg_temp.wrows(text) to public;

-- One visit of the cron to one Role, as the worker runtime, and what it answered.
create function pg_temp.visit(p_role integer) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.advance_autonomous_sourcing_role(%L, %L)',
    pg_temp.tid(p_role * 100), pg_catalog.gen_random_uuid()))
$function$;
create function pg_temp.visit_text(p_visit jsonb) returns text language sql as $function$
  select (p_visit ->> 'outcome') || ':' || coalesce(p_visit ->> 'state', '-') || ':'
    || coalesce(p_visit ->> 'cleared_reason', '-')
$function$;
create function pg_temp.sw(p_role integer) returns text language sql as $function$
  select pg_temp.visit_text(pg_temp.visit(p_role))
$function$;
grant execute on function pg_temp.visit(integer), pg_temp.sw(integer), pg_temp.visit_text(jsonb) to public;

-- What the engine would do now: state, the pause condition, the stored pause whose cause is
-- gone, and the trigger a start would carry.
create function pg_temp.adv(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select state_row.state || ':' || coalesce(state_row.pause_condition, '-')
    || ':' || coalesce(state_row.cleared_reason, '-') || ':' || coalesce(state_row.start_trigger, '-')
    from private.autonomous_sourcing_advance_state(%L) as state_row$q$, pg_temp.tid(p_role * 100)))
$function$;
-- The newest ended cycle's waiting and decided counts, then the Role's total waiting.
create function pg_temp.shares(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select state_row.waiting_count::text || ':' || state_row.decided_count::text
    || ':' || state_row.undecided_total::text from private.autonomous_sourcing_advance_state(%L) as state_row$q$,
    pg_temp.tid(p_role * 100)))
$function$;
-- The stored pause and the lock version.
create function pg_temp.pause_of(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(setting_row.pause_reason, '-') || ':' || setting_row.lock_version::text
    from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = %L$q$, pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.audits(p_role integer, p_action text) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select count(*)::text from app.audit_events as audit_row
    where audit_row.action = %L and (audit_row.resource_id = %L or audit_row.after_json ->> 'roleId' = %L)$q$,
    p_action, pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100)::text))::integer
$function$;
grant execute on function pg_temp.adv(integer), pg_temp.shares(integer), pg_temp.pause_of(integer),
  pg_temp.audits(integer, text) to public;


-- Helpers for the review side: the approve door as a Member calls it, a changed mind, and
-- the review queue read the waiting count must equal.
create temporary table calls (n serial primary key, door text, outcome text, decision_id uuid,
  candidacy_id uuid, was_replayed boolean) on commit drop;
grant all on calls to public;
grant usage on sequence calls_n_seq to public;
create function pg_temp.approve(p_role integer, p_result uuid, p_expected uuid default null)
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.approve_autonomous_sourcing_result(pg_temp.tid(11),
    pg_temp.auth(11), pg_temp.tid(p_role * 100), p_result, p_expected, '{}'::text[], null, 4200,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  insert into calls (door, outcome, decision_id, candidacy_id, was_replayed)
  values ('approve', r.outcome, r.decision_id, r.candidacy_id, r.was_replayed);
  return r.outcome;
end
$function$;
-- A Member who rejected a result changes their mind about it.
create function pg_temp.flip(p_role integer, p_result uuid) returns text language sql as $function$
  select pg_temp.approve(p_role, p_result, pg_temp.q(pg_catalog.format($q$select decision_row.id::text
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = %L and not exists (select 1
      from app.autonomous_sourcing_review_decisions as later_row where later_row.supersedes_decision_id = decision_row.id)$q$,
    p_result))::uuid)
$function$;
-- The id of the n-th result of the Role's newest cycle by id, among those with the status.
create function pg_temp.result_at(p_role integer, p_status text, p_offset integer) returns uuid
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result_row.id::text from app.autonomous_sourcing_results as result_row
    where result_row.role_id = %L and result_row.status = %L and result_row.first_cycle_id = %L
    order by result_row.id offset %s limit 1$q$,
    pg_temp.tid(p_role * 100), p_status, pg_temp.cyc(p_role), p_offset))::uuid
$function$;
create function pg_temp.person_of(p_result uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format('select person_id::text from app.autonomous_sourcing_results where id = %L',
    p_result))::uuid
$function$;
create function pg_temp.queue_waiting(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_review_queue_v2(pg_temp.tid(11),
    pg_temp.auth(11), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  return r.summary_json ->> 'waitingCount';
end
$function$;
create function pg_temp.waiting_rows(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select count(*)::text from private.autonomous_sourcing_waiting_results(%L, null)',
    pg_temp.tid(p_role * 100)))
$function$;
-- The counts of one cycle: queued, waiting, decided, decided without the sample, approved without it.
create function pg_temp.review_counts(p_cycle uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select counts.queued_count::text || ':' || counts.waiting_count::text || ':'
    || counts.decided_count::text || ':' || counts.decided_non_sample::text || ':' || counts.approved_non_sample::text
    from private.autonomous_sourcing_cycle_review_counts(%L) as counts$q$, p_cycle))
$function$;
grant execute on function pg_temp.approve(integer, uuid, uuid), pg_temp.flip(integer, uuid),
  pg_temp.result_at(integer, text, integer), pg_temp.person_of(uuid), pg_temp.queue_waiting(integer),
  pg_temp.waiting_rows(integer), pg_temp.review_counts(uuid) to public;


-- ---------------------------------------------------------------------------
-- Helpers for the spend fixtures
-- ---------------------------------------------------------------------------

-- An AI run as the doors store one: processing, calculated, unpriced or unknown.
create function pg_temp.ai(p_capability text, p_key text, p_status text, p_cost bigint default null,
  p_cycle uuid default null)
returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  new_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json, started_at, completed_at, cost_calculation_status,
    cost_micro_usd, cost_minor)
  select new_id, p_capability, prompt_row.id, 'openai', 'fixture-model',
    case p_status when 'processing' then 'processing'::app.work_status
      when 'unknown' then 'failed'::app.work_status else 'succeeded'::app.work_status end,
    p_key, pg_catalog.jsonb_build_object('schemaVersion', 1, 'cycleId', p_cycle), pg_catalog.now(),
    case p_status when 'processing' then null else pg_catalog.now() end,
    case p_status when 'processing' then null else p_status end,
    case p_status when 'calculated' then p_cost end,
    case p_status when 'calculated' then pg_catalog.ceil(p_cost::numeric / 10000)::bigint else 0 end
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = p_capability
  order by prompt_row.created_at limit 1;
  execute pg_catalog.format('set local role %I', caller);
  return new_id;
end
$function$;
grant execute on function pg_temp.ai(text, text, text, bigint, uuid) to public;

-- The id of a Role's fixture target company.
create function pg_temp.targ(p_role integer, p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.autonomous_sourcing_target_companies
    where role_id = %L and name = %L$q$, pg_temp.tid(p_role * 100), 'Spend Co ' || p_n::text))::uuid
$function$;
grant execute on function pg_temp.targ(integer, integer) to public;

-- The persona version of a Role's fixture target company, which its searches point at.
create function pg_temp.pver(p_role integer, p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select version_row.id::text
    from app.autonomous_sourcing_persona_versions as version_row
    where version_row.target_company_id = %L$q$, pg_temp.targ(p_role, p_n)))::uuid
$function$;
grant execute on function pg_temp.pver(integer, integer) to public;

-- p_count target companies named Spend Co n for the Role, each with a persona version.
create function pg_temp.spend_targets(p_role integer, p_count integer) returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.autonomous_sourcing_target_companies (role_id, provider, provider_company_id,
      name, domain, source_group, status)
    select %1$L, 'exa', 'exa-%3$s-x' || n::text, 'Spend Co ' || n::text,
      'spend-%3$s-' || n::text || '.example.test', 'recommended', 'queued'
    from pg_catalog.generate_series(1, %2$s) as series(n)$q$, pg_temp.tid(p_role * 100), p_count, p_role));
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.autonomous_sourcing_persona_versions (role_id, target_company_id,
      version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
      role_brain_version_id)
    select target_row.role_id, target_row.id, 1, 'human_edit', 1, pg_temp.pj(target_row.id),
      'Senior engineers who run payment systems at scale.', %2$L,
      brain_row.latest_approved_version_id
    from app.autonomous_sourcing_target_companies as target_row
    join app.role_brains as brain_row on brain_row.role_id = target_row.role_id
    where target_row.role_id = %1$L and target_row.name like 'Spend Co %%'$q$,
    pg_temp.tid(p_role * 100), pg_temp.tid(11)));
end
$function$;
grant execute on function pg_temp.spend_targets(integer, integer) to public;

-- A judgement batch of the Role's newest cycle in the status, with an AI run per attempt.
create function pg_temp.mk_batch(p_role integer, p_status text, p_runs text[]) returns void
language plpgsql as $function$
declare
  batch_ref uuid := pg_catalog.gen_random_uuid();
  attempt_index integer := 0;
  run_spec text;
  last_run uuid;
begin
  foreach run_spec in array p_runs loop
    attempt_index := attempt_index + 1;
    last_run := pg_temp.ai('autonomous_sourcing_judgement',
      'autonomous-sourcing-judgement:' || batch_ref::text || ':' || attempt_index::text,
      split_part(run_spec, ':', 1), nullif(split_part(run_spec, ':', 2), '')::bigint,
      pg_temp.cyc(p_role));
  end loop;
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_judgement_batches
    (id, role_id, cycle_id, batch_index, status, result_ids, attempt_count, current_ai_run_id,
     claim_token, lease_expires_at)
    select %1$L, %2$L, %3$L, coalesce(pg_catalog.max(existing.batch_index), -1) + 1, %4$L,
      array[pg_catalog.gen_random_uuid()], %5$s, %6$L,
      case when %4$L = 'claimed' then pg_catalog.gen_random_uuid() end,
      case when %4$L = 'claimed' then pg_catalog.now() + interval '1 hour' end
    from app.autonomous_sourcing_judgement_batches as existing where existing.cycle_id = %3$L$q$,
    batch_ref, pg_temp.tid(p_role * 100), pg_temp.cyc(p_role), p_status,
    pg_catalog.cardinality(p_runs), last_run));
end
$function$;
grant execute on function pg_temp.mk_batch(integer, text, text[]) to public;

-- Searches for the Role's newest cycle: (target n, status, cost, cost_reported, failure reason).
create function pg_temp.mk_searches(p_role integer, p_rows jsonb) returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.autonomous_sourcing_searches (role_id, cycle_id, target_company_id,
      persona_version_id, status, cost_micro_usd, cost_reported, failure_reason, query_text,
      num_results, dispatched_at, settled_at, returned_count, drop_counts_json)
    select %1$L, %2$L, target_row.id, version_row.id, spec.status, spec.cost, spec.reported, spec.reason,
      case when spec.status in ('persisted', 'failed', 'ambiguous', 'dispatched') then 'Staff Engineer London' end,
      case when spec.status in ('persisted', 'failed', 'ambiguous', 'dispatched') then 5 end,
      case when spec.status in ('persisted', 'failed', 'ambiguous', 'dispatched') then pg_catalog.now() end,
      case when spec.status in ('persisted', 'failed', 'ambiguous', 'not_sent') then pg_catalog.now() end,
      case when spec.status = 'persisted' then 3 end,
      case when spec.status = 'persisted' then '{"quarantined": 0, "employer": 0, "title": 0, "location": 0, "experience": 0, "tenure": 0, "suppressed": 0, "pipeline": 0, "duplicate": 0, "identityConflict": 0, "redactedProfile": 0}'::jsonb end
    from pg_catalog.jsonb_to_recordset(%3$L::jsonb) as spec(n integer, status text, cost bigint,
      reported boolean, reason text)
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.role_id = %1$L and target_row.name = 'Spend Co ' || spec.n::text
    join app.autonomous_sourcing_persona_versions as version_row
      on version_row.target_company_id = target_row.id$q$,
    pg_temp.tid(p_role * 100), pg_temp.cyc(p_role), p_rows::text));
end
$function$;
-- Lookups for the Role's newest cycle: (target n, status, cost, cost_reported, error code).
create function pg_temp.mk_lookups(p_role integer, p_rows jsonb) returns void language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id, target_company_id,
      query_text, status, error_code, cost_micro_usd, cost_reported, settled_at)
    select %1$L, %2$L, target_row.id, 'Spend Co ' || spec.n::text, spec.status, spec.code,
      spec.cost, spec.reported,
      case when spec.status <> 'dispatching' then pg_catalog.now() end
    from pg_catalog.jsonb_to_recordset(%3$L::jsonb) as spec(n integer, status text, cost bigint,
      reported boolean, code text)
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.role_id = %1$L and target_row.name = 'Spend Co ' || spec.n::text$q$,
    pg_temp.tid(p_role * 100), pg_temp.cyc(p_role), p_rows::text));
end
$function$;
-- A persona row for the Role's newest cycle and the AI runs of its attempts, which are the
-- statuses in order: processing, calculated:<cost>, unpriced or unknown.
create function pg_temp.mk_persona(p_role integer, p_id integer, p_target integer, p_status text,
  p_cost bigint, p_runs text[]) returns void language plpgsql as $function$
declare
  attempt_index integer := 0;
  run_spec text;
  last_run uuid;
begin
  foreach run_spec in array p_runs loop
    attempt_index := attempt_index + 1;
    last_run := pg_temp.ai('autonomous_sourcing_persona',
      'autonomous-sourcing-persona:' || pg_temp.tid(p_id)::text || ':' || attempt_index::text,
      split_part(run_spec, ':', 1),
      nullif(split_part(run_spec, ':', 2), '')::bigint, pg_temp.cyc(p_role));
  end loop;
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.autonomous_sourcing_cycle_personas (id, role_id, cycle_id, target_company_id,
      rank, status, persona_version_id, attempt_count, last_ai_run_id, skip_reason,
      cost_micro_usd, settled_at)
    values (%1$L, %2$L, %3$L, %4$L, %5$s, %6$L, case when %6$L = 'ready' then %7$L::uuid end,
      %8$s, %9$L, case when %6$L = 'skipped' then 'provider_failed' end, %10$s,
      case when %6$L in ('pending', 'drafting') then null else pg_catalog.now() end)$q$,
    pg_temp.tid(p_id), pg_temp.tid(p_role * 100), pg_temp.cyc(p_role),
    pg_temp.targ(p_role, p_target), p_target, p_status, pg_temp.pver(p_role, p_target),
    pg_catalog.cardinality(p_runs), last_run, p_cost));
end
$function$;
grant execute on function pg_temp.mk_searches(integer, jsonb), pg_temp.mk_lookups(integer, jsonb),
  pg_temp.mk_persona(integer, integer, integer, text, bigint, text[]) to public;

-- The nth judgement batch of the Role's newest cycle, by batch index.
create function pg_temp.batch_at(p_role integer, p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select id::text from app.autonomous_sourcing_judgement_batches
    where cycle_id = %L order by batch_index offset %s limit 1$q$, pg_temp.cyc(p_role), p_n))::uuid
$function$;
-- Sets one batch's cost and attempt count, and stores the AI run of each attempt.
create function pg_temp.set_batch(p_role integer, p_n integer, p_cost bigint, p_runs text[])
returns void language plpgsql as $function$
declare
  batch_ref uuid := pg_temp.batch_at(p_role, p_n);
  attempt_index integer := 0;
  run_spec text;
  last_run uuid;
begin
  foreach run_spec in array p_runs loop
    attempt_index := attempt_index + 1;
    last_run := pg_temp.ai('autonomous_sourcing_judgement',
      'autonomous-sourcing-judgement:' || batch_ref::text || ':' || attempt_index::text,
      split_part(run_spec, ':', 1), nullif(split_part(run_spec, ':', 2), '')::bigint,
      pg_temp.cyc(p_role));
  end loop;
  perform pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_judgement_batches set
    cost_micro_usd = %L, attempt_count = %s, current_ai_run_id = %L where id = %L$q$,
    p_cost, pg_catalog.cardinality(p_runs), last_run, batch_ref));
end
$function$;
grant execute on function pg_temp.batch_at(integer, integer),
  pg_temp.set_batch(integer, integer, bigint, text[]) to public;


-- The Activity read as the web runtime calls it, as one json document.
create function pg_temp.act(p_role integer, p_member integer default 11, p_auth integer default null)
returns jsonb language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_activity(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  return pg_catalog.jsonb_build_object('outcome', r.outcome, 'settings', r.settings_json,
    'month', r.month_json, 'cycles', r.cycles_json, 'cyclesTruncated', r.cycles_truncated,
    'other', r.other_json, 'otherTruncated', r.other_truncated);
end
$function$;
grant execute on function pg_temp.act(integer, integer, integer) to public;

-- A finished job run no door owns, for the fixture rows that need one.
create function pg_temp.mk_job() returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  new_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (new_id, 'activity-fixture-v1', 'bulk', 'activity_fixture', pg_catalog.gen_random_uuid(),
    'succeeded'::app.work_status, 1, new_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid(),
    pg_catalog.now());
  execute pg_catalog.format('set local role %I', caller);
  return new_id;
end
$function$;
-- The first instant of this UTC month, and a moment in the month before.
create function pg_temp.this_month() returns timestamptz language sql as $function$
  select pg_catalog.timezone('UTC', pg_catalog.date_trunc('month',
    pg_catalog.timezone('UTC', pg_catalog.now())))
$function$;
-- A finished cycle for the Role created at the given time with the given cost.
create function pg_temp.mk_cycle(p_role integer, p_number integer, p_created timestamptz, p_cost bigint)
returns uuid language plpgsql as $function$
declare
  new_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_cycles (id, role_id,
      cycle_number, status, trigger, policy_version_id, cost_micro_usd, role_brain_version_id,
      job_run_id, completed_at, started_at, created_at)
    select %1$L, %2$L, %3$s, 'completed', 'threshold',
      (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
        where policy_row.version_number = 1),
      %4$s, brain_row.latest_approved_version_id, %5$L, %6$L, %6$L, %6$L
    from app.role_brains as brain_row where brain_row.role_id = %2$L$q$,
    new_id, pg_temp.tid(p_role * 100), p_number, p_cost, pg_temp.mk_job(), p_created));
  return new_id;
end
$function$;
grant execute on function pg_temp.mk_job(), pg_temp.this_month(),
  pg_temp.mk_cycle(integer, integer, timestamptz, bigint) to public;


-- ---------------------------------------------------------------------------
-- Role 1: a cycle with every kind of stored cost and review decision
-- ---------------------------------------------------------------------------

select pg_temp.new_role(1);
select is(pg_temp.sw(1), 'started:waiting_for_cycle:-', 'Role 1 starts its first cycle');
select pg_temp.prep_cycle(1, pg_temp.cyc(1));
select pg_temp.end_builds(1);
select pg_temp.spend_targets(1, 8);

select pg_temp.mk_searches(1, '[
  {"n": 1, "status": "persisted", "cost": 20000, "reported": true},
  {"n": 2, "status": "persisted", "cost": 12000, "reported": false},
  {"n": 3, "status": "failed", "cost": 0, "reported": false, "reason": "provider_unavailable"},
  {"n": 4, "status": "ambiguous", "cost": 30000, "reported": false, "reason": "search_outcome_unknown"},
  {"n": 5, "status": "not_sent", "cost": 0, "reported": null, "reason": "monthly_cap_reached"},
  {"n": 6, "status": "planned", "cost": 0, "reported": null},
  {"n": 7, "status": "dispatched", "cost": 0, "reported": null}
]'::jsonb);
select pg_temp.mk_lookups(1, '[
  {"n": 1, "status": "resolved", "cost": 5000, "reported": true},
  {"n": 2, "status": "unresolved", "cost": 5000, "reported": false},
  {"n": 3, "status": "interrupted", "cost": 7000, "reported": false, "code": "lookup_interrupted"},
  {"n": 4, "status": "not_sent", "cost": null, "reported": null},
  {"n": 5, "status": "dispatching", "cost": null, "reported": null}
]'::jsonb);
select pg_temp.mk_persona(1, 1101, 1, 'ready', 40000, array['calculated:40000']);
select pg_temp.mk_persona(1, 1102, 2, 'ready', 90000, array['unknown', 'calculated:40000']);
select pg_temp.mk_persona(1, 1103, 3, 'pending', 0, array['unknown']);
select pg_temp.mk_persona(1, 1104, 4, 'drafting', 0, array['processing']);
select pg_temp.mk_persona(1, 1105, 5, 'skipped', 60000, array['unpriced']);

select pg_temp.bulk(1, 'a', 20, 6);
select pg_temp.bulk(1, 's', 3, 1, true);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_judgement_batches
  set attempt_count = 0 where cycle_id = %L$q$, pg_temp.cyc(1)));
select pg_temp.set_batch(1, 0, 25000, array['calculated:25000']);
select pg_temp.set_batch(1, 1, 30000, array['unknown']);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set
  cost_micro_usd = 324000, companies_planned = 7, searches_count = 4, profiles_found = 60,
  judged_count = 23, queued_count = 20, status = 'reviewing' where id = %L$q$, pg_temp.cyc(1)));
select pg_temp.approve(1, pg_temp.result_at(1, 'queued', 0));
select pg_temp.approve(1, pg_temp.result_at(1, 'queued', 1));
select pg_temp.flip(1, pg_temp.q(pg_catalog.format($q$select id::text from app.autonomous_sourcing_results
  where role_id = %L and status = 'rejected' and not reject_sample order by id limit 1$q$, pg_temp.tid(100)))::uuid);


-- The keys of a json object, sorted bytewise.
create function pg_temp.keys(p_json jsonb) returns text language sql as $function$
  select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name collate pg_catalog."C")
  from pg_catalog.jsonb_object_keys(p_json) as key_row(key_name)
$function$;
grant execute on function pg_temp.keys(jsonb) to public;

-- The read: who may call it, and its shape.
select is(pg_temp.act(1) ->> 'outcome', 'loaded', 'an active Member reads a Role''s activity');
select is(pg_temp.act(1, 12) ->> 'outcome', 'actor_forbidden', 'a revoked Member cannot');
select is(pg_temp.act(1, 11, 13) ->> 'outcome', 'actor_forbidden', 'nor can a mismatched pair');
select is(pg_temp.act(99) ->> 'outcome', 'role_not_found', 'a Role that does not exist is not found');
select is((pg_temp.act(1, 12) - 'outcome'), pg_catalog.jsonb_build_object('settings', null, 'month', null,
    'cycles', null, 'cyclesTruncated', null, 'other', null, 'otherTruncated', null),
  'and a refusal carries no data');
select is(pg_catalog.pg_get_function_result(
    'private.load_autonomous_sourcing_activity(uuid, uuid, uuid)'::pg_catalog.regprocedure),
  'TABLE(outcome text, settings_json jsonb, month_json jsonb, cycles_json jsonb, cycles_truncated boolean, other_json jsonb, other_truncated boolean)',
  'the read answers exactly these columns');
select is(pg_temp.keys(pg_temp.act(1) -> 'settings'),
  'effectiveCapMicroUsd,enabled,hasSettings,lockVersion,monthlyCapMicroUsd,pauseReason,policyMonthlyCapMicroUsd',
  'the settings have exactly these keys');
select is(pg_temp.act(1) -> 'settings', pg_catalog.jsonb_build_object('hasSettings', true, 'enabled', true,
    'lockVersion', 0, 'pauseReason', null, 'monthlyCapMicroUsd', null,
    'policyMonthlyCapMicroUsd', 500000000, 'effectiveCapMicroUsd', 500000000),
  'a Role with no cap of its own reads the policy cap as its effective cap');
select is(pg_temp.keys(pg_temp.act(1) -> 'month'),
  'capReached,inFlightMicroUsd,monthResetsAt,monthStartsAt,parts,spentMicroUsd',
  'the month has exactly these keys');
select is(pg_temp.keys(pg_temp.act(1) -> 'month' -> 'parts'),
  'companyChecks,cycles,learningRuns,targetListBuilds', 'the four sources are named');
select is((select pg_catalog.string_agg(pg_temp.keys(part.value), '|' order by part.key collate pg_catalog."C")
    from pg_catalog.jsonb_each(pg_temp.act(1) -> 'month' -> 'parts') as part(key, value)),
  'ai,count,exa|ai,count,exa|ai,count,exa|ai,count,exa', 'and each carries a count, its search cost and its agent cost');
select is(pg_temp.act(1) -> 'month' -> 'monthStartsAt',
  pg_catalog.to_jsonb(pg_temp.this_month()), 'the month starts at the first instant of the UTC month');
select is(pg_temp.act(1) -> 'month' -> 'monthResetsAt',
  pg_catalog.to_jsonb(pg_temp.this_month() + interval '1 month'), 'and resets at the first instant of the next');

-- Role 1's cycle, as the page reads it.
select is(pg_temp.keys(pg_temp.act(1) -> 'cycles' -> 0),
  'completedAt,counts,createdAt,cycleId,cycleNumber,failureReason,spend,startedAt,status,stopReason,trigger',
  'a cycle has exactly these keys');
select is(pg_temp.keys(pg_temp.act(1) -> 'cycles' -> 0 -> 'counts'),
  'approved,companiesPlanned,judged,profilesFound,queued,rejectSamples,rejected,searched,waiting',
  'its counts have exactly these keys');
select is(pg_temp.keys(pg_temp.act(1) -> 'cycles' -> 0 -> 'spend'), 'ai,callsInFlight,chargedMicroUsd,exa',
  'and its spend has exactly these');
select is(pg_catalog.jsonb_array_length(pg_temp.act(1) -> 'cycles'), 1, 'Role 1 has one cycle');
select is(pg_temp.act(1) -> 'cycles' -> 0 -> 'counts', pg_catalog.jsonb_build_object(
    'companiesPlanned', 7, 'searched', 4, 'profilesFound', 60, 'judged', 23, 'queued', 20,
    'rejectSamples', 3, 'waiting', 14, 'approved', 3, 'rejected', 6),
  'its counts are the stored columns, the three drawn samples, and the current decisions');
select is(pg_temp.q(pg_catalog.format($q$select companies_planned || ':' || searches_count || ':' || profiles_found
    || ':' || judged_count || ':' || queued_count from app.autonomous_sourcing_cycles where id = %L$q$, pg_temp.cyc(1))),
  '7:4:60:23:20', 'which are what the cycle row stores');
select is(pg_temp.q(pg_catalog.format($q$select count(distinct result_row.id)::text from app.autonomous_sourcing_results as result_row
  join app.autonomous_sourcing_judgements as judgement_row on judgement_row.result_id = result_row.id
  where result_row.role_id = %L and result_row.reject_sample and judgement_row.status = 'judged'
    and judgement_row.verdict = 'no' and judgement_row.cycle_id = %L$q$, pg_temp.tid(100), pg_temp.cyc(1))),
  '3', 'the three reject samples are the cycle''s drawn results the judge turned away');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_review_decisions
  where role_id = %L$q$, pg_temp.tid(100))), '10',
  'ten decisions are stored: seven rejections, two approvals and the approval that replaced a rejection');
select is(pg_temp.review_counts(pg_temp.cyc(1)), '20:14:9:8:3',
  'nine of them are current, a changed mind counting once');
select is((pg_temp.act(1) -> 'cycles' -> 0 -> 'counts' ->> 'approved')::integer
    + (pg_temp.act(1) -> 'cycles' -> 0 -> 'counts' ->> 'rejected')::integer, 9,
  'so approved and rejected add up to the engine''s decided count');
select is(pg_temp.act(1) -> 'cycles' -> 0 -> 'counts' ->> 'waiting', pg_temp.waiting_rows(1),
  'the waiting count is the sweep''s count of results a Member can still decide');
select is(pg_temp.waiting_rows(1), pg_temp.queue_waiting(1),
  'which is the review queue''s own waiting count');
select is(pg_temp.act(1) -> 'cycles' -> 0 ->> 'status', 'reviewing', 'the cycle''s stored status is passed through');
select is(pg_temp.act(1) -> 'cycles' -> 0 ->> 'trigger', 'switch_on', 'and its trigger');

-- Role 1's spend.
select is(pg_temp.act(1) -> 'cycles' -> 0 -> 'spend', pg_catalog.jsonb_build_object(
    'chargedMicroUsd', 324000,
    'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 79000, 'knownMicroUsd', 25000, 'unknownCount', 5),
    'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 245000, 'knownMicroUsd', 105000, 'unknownCount', 4),
    'callsInFlight', 3),
  'the cycle''s spend adds up from its searches, lookups, personas and batches');
select is((pg_temp.act(1) -> 'cycles' -> 0 -> 'spend' ->> 'chargedMicroUsd')::bigint,
  (pg_temp.act(1) -> 'cycles' -> 0 -> 'spend' -> 'exa' ->> 'chargedMicroUsd')::bigint
    + (pg_temp.act(1) -> 'cycles' -> 0 -> 'spend' -> 'ai' ->> 'chargedMicroUsd')::bigint,
  'the charged amount is the search cost plus the agent cost');
select is(pg_temp.q(pg_catalog.format('select cost_micro_usd::text from app.autonomous_sourcing_cycles where id = %L',
    pg_temp.cyc(1))), '324000', 'and is what the cycle row stores');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.sum(search_row.cost_micro_usd)::text
    from app.autonomous_sourcing_searches as search_row where search_row.cycle_id = %L$q$, pg_temp.cyc(1))),
  '62000', 'a persisted search with an unreported cost, a failed one that cost nothing and an ambiguous one are in it');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_searches
    where cycle_id = %L and cost_reported is false$q$, pg_temp.cyc(1))),
  '3', 'three searches have no known cost');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_company_lookups
    where cycle_id = %L and cost_reported is false$q$, pg_temp.cyc(1))),
  '2', 'and two lookups have none');
create function pg_temp.probe_persona(p_persona integer, p_attempts integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select costs.unknown_count::text || ':' || costs.known_micro_usd::text
    from private.autonomous_sourcing_ai_attempt_costs('autonomous_sourcing_persona',
      'autonomous-sourcing-persona:' || %L || ':', %s) as costs$q$, pg_temp.tid(p_persona), p_attempts))
$function$;
grant execute on function pg_temp.probe_persona(integer, integer) to public;
select is(pg_temp.probe_persona(1102, 2), '1:40000',
  'a persona that made two attempts finds both runs: its first attempt is unknown and its second cost 40000');
select is(pg_temp.probe_persona(1102, 1), '1:0', 'and its first attempt alone is found');
select is(pg_temp.probe_persona(1103, 1), '1:0', 'an attempt refused before it was billed is unknown');
select is(pg_temp.probe_persona(1104, 1), '0:0', 'an attempt still processing is neither known nor unknown');
select is(pg_temp.probe_persona(1105, 1), '1:0', 'and an unpriced attempt is unknown');
select is(pg_temp.probe_persona(1101, 0), '0:0', 'a row with no attempt has no run');
select is(pg_temp.q(pg_catalog.format($q$select cost_micro_usd::text from app.autonomous_sourcing_cycle_personas
    where id = %L$q$, pg_temp.tid(1103))), '0', 'its persona row was charged zero');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.ai_runs
  where input_manifest_json ->> 'cycleId' = %L and capability in
    ('autonomous_sourcing_persona', 'autonomous_sourcing_judgement')$q$, pg_temp.cyc(1))),
  '8', 'eight agent runs belong to the cycle: six persona attempts and two judgement attempts');
select is(pg_temp.q(pg_catalog.format($q$select (pg_catalog.sum(run_row.cost_micro_usd) filter (
      where run_row.cost_calculation_status = 'calculated'))::text || ':' || (pg_catalog.count(*) filter (
      where run_row.cost_calculation_status in ('unpriced', 'unknown')))::text
    from app.ai_runs as run_row where run_row.input_manifest_json ->> 'cycleId' = %L$q$, pg_temp.cyc(1))),
  '105000:4', 'and their known cost and unknown count are exactly the cycle''s: the enumerated runs equal the cycle''s runs');
select is(pg_temp.act(1) -> 'month' ->> 'inFlightMicroUsd',
  pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text', pg_temp.tid(100))),
  'the in-flight amount is the paid doors'' own');
select is(pg_temp.act(1) -> 'month' ->> 'spentMicroUsd',
  pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(100))),
  'and the month''s spend is the number every paid door reads');
select is(pg_temp.act(1) -> 'month' ->> 'capReached',
  pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_monthly_cap_reached(%L)::text', pg_temp.tid(100))),
  'and cap reached is the sweep''s own predicate');
select is(pg_temp.act(1) -> 'month' -> 'parts' -> 'cycles', pg_catalog.jsonb_build_object('count', 1,
    'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 79000, 'knownMicroUsd', 25000, 'unknownCount', 5),
    'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 245000, 'knownMicroUsd', 105000, 'unknownCount', 4)),
  'the month''s cycles part is the one cycle');
select is(pg_temp.act(1) -> 'month' -> 'parts' -> 'learningRuns' -> 'exa', 'null'::jsonb,
  'a source with one kind of cost carries null for the other');
select is(pg_temp.act(1) -> 'month' -> 'parts' -> 'companyChecks' -> 'ai', 'null'::jsonb,
  'in both directions');


-- ---------------------------------------------------------------------------
-- Role 2: calls in flight settled by the doors that interrupt them
-- ---------------------------------------------------------------------------

select pg_temp.new_role(2);
select pg_temp.sw(2);
select pg_temp.prep_cycle(2, pg_temp.cyc(2));
select pg_temp.end_builds(2);
select pg_temp.spend_targets(2, 4);
select pg_temp.mk_lookups(2, '[{"n": 1, "status": "dispatching", "cost": null, "reported": null}]'::jsonb);
select pg_temp.mk_searches(2, '[{"n": 2, "status": "dispatched", "cost": 0, "reported": null}]'::jsonb);
select pg_temp.mk_persona(2, 2101, 3, 'drafting', 0, array['processing']);
select pg_temp.mk_batch(2, 'claimed', array['processing']);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set status = 'searching' where id = %L$q$, pg_temp.cyc(2)));
select is(pg_temp.act(2) -> 'cycles' -> 0 -> 'spend', pg_catalog.jsonb_build_object('chargedMicroUsd', 0,
    'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 0, 'knownMicroUsd', 0, 'unknownCount', 0),
    'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 0, 'knownMicroUsd', 0, 'unknownCount', 0),
    'callsInFlight', 4),
  'four calls paid for and not yet settled cost nothing yet and are not unknown');
select is(pg_temp.act(2) -> 'month' ->> 'inFlightMicroUsd',
  pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_role_inflight_micro_usd(%L)::text', pg_temp.tid(200))),
  'and they hold the reserve the paid doors hold');
select pg_temp.x(pg_catalog.format($q$select private.interrupt_autonomous_sourcing_lookups(%1$L),
  private.interrupt_autonomous_sourcing_searches(%1$L),
  private.interrupt_autonomous_sourcing_personas(%1$L),
  private.interrupt_autonomous_sourcing_judgement_batches(%1$L)$q$, pg_temp.cyc(2)));
select is(pg_temp.act(2) -> 'cycles' -> 0 -> 'spend', pg_catalog.jsonb_build_object('chargedMicroUsd', 264000,
    'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 14000, 'knownMicroUsd', 0, 'unknownCount', 2),
    'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 250000, 'knownMicroUsd', 0, 'unknownCount', 2),
    'callsInFlight', 0),
  'a crash''s four calls are charged an estimate each and all four are unknown');
select is(pg_temp.q(pg_catalog.format('select cost_micro_usd::text from app.autonomous_sourcing_cycles where id = %L',
    pg_temp.cyc(2))), '264000', 'the cycle row holds the same total, which the doors added in the same transactions');
select is(pg_temp.act(2) -> 'month' ->> 'spentMicroUsd', '264000', 'and the month''s spend is that total');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.ai_runs
    where input_manifest_json ->> 'cycleId' = %1$L and status = 'failed' and cost_calculation_status = 'unknown')::text$q$,
    pg_temp.cyc(2))), '2', 'the interrupted agent runs settled as unknown, which the cycle counts');

-- A cost the provider reports afterwards replaces the estimate and the call is no longer unknown.
select is(pg_temp.wcall(pg_catalog.format($q$select * from private.record_autonomous_sourcing_target_lookup(
    %L, 'ambiguous', null, null, null, 4000, true, 'provider_timeout')$q$,
  pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_company_lookups where cycle_id = %L',
    pg_temp.cyc(2))))) ->> 'outcome', 'late_cost_recorded', 'a late cost replaces the interrupted lookup''s estimate');
select is(pg_temp.wcall(pg_catalog.format($q$select * from private.settle_autonomous_sourcing_search(
    %L, 'ambiguous', 5000, true, 'search_outcome_unknown')$q$,
  pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_searches where cycle_id = %L and status = ''ambiguous''',
    pg_temp.cyc(2))))) ->> 'outcome', 'late_cost_recorded', 'and so does the interrupted search''s');
select is(pg_temp.act(2) -> 'cycles' -> 0 -> 'spend', pg_catalog.jsonb_build_object('chargedMicroUsd', 259000,
    'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 9000, 'knownMicroUsd', 9000, 'unknownCount', 0),
    'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 250000, 'knownMicroUsd', 0, 'unknownCount', 2),
    'callsInFlight', 0),
  'the two reported costs are known and no longer unknown, and the total still adds up');
select is(pg_temp.q(pg_catalog.format('select cost_micro_usd::text from app.autonomous_sourcing_cycles where id = %L',
    pg_temp.cyc(2))), '259000', 'to the cycle row''s stored cost');

-- ---------------------------------------------------------------------------
-- Role 3: a month's spend by source, across a month boundary
-- ---------------------------------------------------------------------------

select pg_temp.new_role(3);
select pg_temp.sw(3);
select pg_temp.prep_cycle(3, pg_temp.cyc(3));
select pg_temp.end_builds(3);
select pg_temp.spend_targets(3, 6);
-- Cycle 1 ended last month, so none of it counts this month.
select pg_temp.mk_searches(3, '[{"n": 6, "status": "persisted", "cost": 123456, "reported": false}]'::jsonb);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set status = 'completed',
  completed_at = %2$L, cost_micro_usd = 123456, created_at = %2$L where id = %1$L$q$,
  pg_temp.cyc(3), pg_temp.this_month() - interval '3 days'));
-- Cycle 2 is this month's.
select pg_temp.mk_cycle(3, 2, pg_catalog.now(), 49000);
select pg_temp.mk_searches(3, '[
  {"n": 1, "status": "persisted", "cost": 15000, "reported": true},
  {"n": 2, "status": "persisted", "cost": 4000, "reported": false}
]'::jsonb);
select pg_temp.mk_persona(3, 3101, 3, 'ready', 30000, array['calculated:30000']);

-- The build the first cycle's claim queued is this month's, with a calculated agent cost.
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds as build_row set
  ai_cost_micro_usd = 25000,
  prompt_version_id = (select prompt_row.id from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_target_companies'
    order by prompt_row.created_at limit 1),
  ai_run_id = %2$L
  where build_row.role_id = %1$L$q$, pg_temp.tid(300),
  pg_temp.ai('autonomous_sourcing_target_companies',
    'autonomous-sourcing-target-list:' || pg_temp.q(pg_catalog.format(
      'select id::text from app.autonomous_sourcing_target_list_builds where role_id = %L',
      pg_temp.tid(300))), 'calculated', 25000)));
-- A second build of the month whose agent cost is unknown, and one from last month.
create function pg_temp.mk_build(p_role integer, p_created timestamptz, p_cost bigint, p_run text)
returns uuid language plpgsql as $function$
declare
  new_id uuid := pg_catalog.gen_random_uuid();
  run_ref uuid := case when p_run is null then null
    else pg_temp.ai('autonomous_sourcing_target_companies',
      'autonomous-sourcing-target-list:' || new_id::text, p_run) end;
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_list_builds
    (id, role_id, trigger_kind, role_brain_version_id, company_brain_version_id, job_run_id,
     status, ai_cost_micro_usd, prompt_version_id, ai_run_id, completed_at, created_at)
    select %1$L, %2$L, 'inputs_changed', brain_row.latest_approved_version_id, %3$L, %4$L,
      'completed', %5$s,
      case when %6$L::uuid is not null then (select prompt_row.id from app.ai_prompt_versions as prompt_row
        where prompt_row.capability = 'autonomous_sourcing_target_companies'
        order by prompt_row.created_at limit 1) end,
      %6$L, %7$L, %7$L
    from app.role_brains as brain_row where brain_row.role_id = %2$L$q$,
    new_id, pg_temp.tid(p_role * 100), pg_temp.tid(51), pg_temp.mk_job(), p_cost, run_ref, p_created));
  return new_id;
end
$function$;
grant execute on function pg_temp.mk_build(integer, timestamptz, bigint, text) to public;
select pg_temp.mk_build(3, pg_catalog.now(), 30000, 'unknown');
select pg_temp.mk_build(3, pg_temp.this_month() - interval '2 days', 77777, null);

-- Two recommended proposals of the first build, each with the lookup that confirmed or missed it.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_proposals
    (role_id, build_id, kind, ordinal, name, reason, confirmation_status, drop_code)
  select build_row.role_id, build_row.id, 'recommended', series.n, 'Proposed Co ' || series.n::text,
    'Fixture reason.', 'not_confirmed', 'no_match'
  from app.autonomous_sourcing_target_list_builds as build_row
  cross join pg_catalog.generate_series(1, 2) as series(n)
  where build_row.role_id = %L and build_row.ai_cost_micro_usd = 25000$q$, pg_temp.tid(300)));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_company_lookups (role_id,
    cycle_id, proposal_id, query_text, status, cost_micro_usd, cost_reported, settled_at)
  select proposal_row.role_id, null, proposal_row.id, proposal_row.name, 'unresolved',
    case proposal_row.ordinal when 1 then 7000 else 6000 end,
    proposal_row.ordinal = 1, pg_catalog.now()
  from app.autonomous_sourcing_target_proposals as proposal_row where proposal_row.role_id = %L$q$,
  pg_temp.tid(300)));
-- Member company checks: two this month, one last month.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_company_lookups (role_id,
    cycle_id, target_company_id, query_text, status, cost_micro_usd, cost_reported, settled_at, created_at)
  select target_row.role_id, null, target_row.id, target_row.name, spec.status, spec.cost,
    spec.reported, spec.at, spec.at
  from (values (4, 'resolved', 9000, true, pg_catalog.now()),
      (5, 'unresolved', 8000, false, pg_catalog.now()),
      (6, 'unresolved', 5555, false, %2$L::timestamptz)) as spec(n, status, cost, reported, at)
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.role_id = %1$L and target_row.name = 'Spend Co ' || spec.n::text$q$,
  pg_temp.tid(300), pg_temp.this_month() - interval '1 day'));
-- Learning runs: one this month that made two attempts, one last month.
create function pg_temp.mk_learning(p_role integer, p_created timestamptz, p_cost bigint, p_runs text[])
returns void language plpgsql as $function$
declare
  new_id uuid := pg_catalog.gen_random_uuid();
  attempt_index integer := 0;
  run_spec text;
begin
  foreach run_spec in array p_runs loop
    attempt_index := attempt_index + 1;
    perform pg_temp.ai('autonomous_sourcing_learning',
      'autonomous-sourcing-learning:' || new_id::text || ':' || attempt_index::text,
      split_part(run_spec, ':', 1), nullif(split_part(run_spec, ':', 2), '')::bigint);
  end loop;
  perform pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_learning_runs (id, role_id,
      job_run_id, trigger_kind, status, error_code, attempt_count, ai_cost_micro_usd, completed_at,
      created_at)
    values (%1$L, %2$L, %3$L, 'decision_batch', 'failed', 'no_decisions', %4$s, %5$s, %6$L, %6$L)$q$,
    new_id, pg_temp.tid(p_role * 100), pg_temp.mk_job(), pg_catalog.cardinality(p_runs), p_cost, p_created));
end
$function$;
grant execute on function pg_temp.mk_learning(integer, timestamptz, bigint, text[]) to public;
select pg_temp.mk_learning(3, pg_catalog.now(), 90000, array['unknown', 'calculated:40000']);
select pg_temp.mk_learning(3, pg_temp.this_month() - interval '1 day', 3333, array['unknown']);

select is(pg_temp.act(3) -> 'month' -> 'parts', pg_catalog.jsonb_build_object(
    'cycles', pg_catalog.jsonb_build_object('count', 1,
      'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 19000, 'knownMicroUsd', 15000, 'unknownCount', 1),
      'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 30000, 'knownMicroUsd', 30000, 'unknownCount', 0)),
    'targetListBuilds', pg_catalog.jsonb_build_object('count', 2,
      'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 13000, 'knownMicroUsd', 7000, 'unknownCount', 1),
      'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 55000, 'knownMicroUsd', 25000, 'unknownCount', 1)),
    'companyChecks', pg_catalog.jsonb_build_object('count', 2,
      'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 17000, 'knownMicroUsd', 9000, 'unknownCount', 1),
      'ai', null),
    'learningRuns', pg_catalog.jsonb_build_object('count', 1, 'exa', null,
      'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 90000, 'knownMicroUsd', 40000, 'unknownCount', 1))),
  'a month''s spend by source: this month''s cycle, two builds with the lookups of their proposals, two Member company checks and a learning run of two attempts');
select is(pg_temp.act(3) -> 'month' ->> 'spentMicroUsd', '224000',
  'and the number the paid doors read is 224000');
select is((select pg_catalog.sum(
      coalesce((part.value -> 'exa' ->> 'chargedMicroUsd')::bigint, 0) + coalesce((part.value -> 'ai' ->> 'chargedMicroUsd')::bigint, 0))::text
    from pg_catalog.jsonb_each(pg_temp.act(3) -> 'month' -> 'parts') as part(key, value)),
  pg_temp.act(3) -> 'month' ->> 'spentMicroUsd',
  'the charged amounts of the four sources add up to exactly that number');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.sum(parts.exa_charged + parts.ai_charged)
    from private.autonomous_sourcing_month_spend_parts(%1$L) as parts)::text$q$, pg_temp.tid(300))),
  pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_month_spend_micro_usd(%L)::text', pg_temp.tid(300))),
  'and the helper''s rows add up to it too');
select is(pg_temp.q(pg_catalog.format($q$select (
    (select pg_catalog.sum(cycle_row.cost_micro_usd) from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %1$L)
    + (select pg_catalog.sum(lookup_row.cost_micro_usd) from app.autonomous_sourcing_company_lookups as lookup_row
      where lookup_row.role_id = %1$L and lookup_row.cycle_id is null)
    + (select pg_catalog.sum(build_row.ai_cost_micro_usd) from app.autonomous_sourcing_target_list_builds as build_row where build_row.role_id = %1$L)
    + (select pg_catalog.sum(run_row.ai_cost_micro_usd) from app.autonomous_sourcing_learning_runs as run_row where run_row.role_id = %1$L))::text$q$,
    pg_temp.tid(300))), '434121',
  'everything the Role stored over all time is 434121, and 210121 of it, last month''s cycle, build, company check and learning run, is not in the month');
select is(pg_catalog.jsonb_array_length(pg_temp.act(3) -> 'cycles'), 2,
  'both cycles are listed, whatever month they began in');
select is((select pg_catalog.string_agg(cycle.value ->> 'cycleNumber' || ':' || (cycle.value -> 'spend' ->> 'chargedMicroUsd'),
    ',' order by (cycle.value ->> 'cycleNumber')::integer desc)
  from pg_catalog.jsonb_array_elements(pg_temp.act(3) -> 'cycles') as cycle(value)),
  '2:49000,1:123456', 'newest first, each with its own cost');
select is((select pg_catalog.string_agg(row_item.value ->> 'kind', ',' order by row_item.value ->> 'kind')
  from pg_catalog.jsonb_array_elements(pg_temp.act(3) -> 'other') as row_item(value)),
  'company_check,company_check,learning_run,target_list_build,target_list_build',
  'spend outside cycles lists this month''s two builds, two company checks and learning run');
select is((select row_item.value -> 'ai'
  from pg_catalog.jsonb_array_elements(pg_temp.act(3) -> 'other') as row_item(value)
  where row_item.value ->> 'kind' = 'learning_run'),
  pg_catalog.jsonb_build_object('chargedMicroUsd', 90000, 'knownMicroUsd', 40000, 'unknownCount', 1),
  'its agent cost is 90000 of which 40000 is known and one attempt is unknown');
select is((select row_item.value -> 'exa'
  from pg_catalog.jsonb_array_elements(pg_temp.act(3) -> 'other') as row_item(value)
  where row_item.value ->> 'kind' = 'target_list_build' and (row_item.value -> 'ai' ->> 'chargedMicroUsd') = '25000'),
  pg_catalog.jsonb_build_object('chargedMicroUsd', 13000, 'knownMicroUsd', 7000, 'unknownCount', 1),
  'a build''s row carries the cost of its proposals'' lookups');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.jsonb_array_elements(pg_temp.act(3) -> 'other') as row_item(value)
  where row_item.value ->> 'kind' = 'company_check' and row_item.value -> 'ai' <> 'null'::jsonb), 0,
  'and a company check has no agent cost');
select is(pg_temp.act(3) -> 'otherTruncated', 'false'::jsonb, 'five rows are not a truncated list');


-- ---------------------------------------------------------------------------
-- Roles 4 and 5: a Role never switched on, and one with more than a page of rows
-- ---------------------------------------------------------------------------

select pg_temp.new_role(4);
select pg_temp.x(pg_catalog.format('delete from app.autonomous_sourcing_settings where role_id = %L', pg_temp.tid(400)));
select is(pg_temp.act(4) -> 'settings', pg_catalog.jsonb_build_object('hasSettings', false, 'enabled', false,
    'lockVersion', 0, 'pauseReason', null, 'monthlyCapMicroUsd', null,
    'policyMonthlyCapMicroUsd', 500000000, 'effectiveCapMicroUsd', 500000000),
  'a Role that was never switched on has no settings row, lock version 0 and the policy cap');
select is(pg_temp.act(4) - 'settings' - 'month', pg_catalog.jsonb_build_object('outcome', 'loaded',
    'cycles', '[]'::jsonb, 'cyclesTruncated', false, 'other', '[]'::jsonb, 'otherTruncated', false),
  'with no cycles and nothing outside them');
select is(pg_temp.act(4) -> 'month', pg_catalog.jsonb_build_object(
    'monthStartsAt', pg_temp.this_month(), 'monthResetsAt', pg_temp.this_month() + interval '1 month',
    'spentMicroUsd', 0, 'inFlightMicroUsd', 0, 'capReached', false,
    'parts', pg_catalog.jsonb_build_object(
      'cycles', pg_catalog.jsonb_build_object('count', 0,
        'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 0, 'knownMicroUsd', 0, 'unknownCount', 0),
        'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 0, 'knownMicroUsd', 0, 'unknownCount', 0)),
      'targetListBuilds', pg_catalog.jsonb_build_object('count', 0,
        'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 0, 'knownMicroUsd', 0, 'unknownCount', 0),
        'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 0, 'knownMicroUsd', 0, 'unknownCount', 0)),
      'companyChecks', pg_catalog.jsonb_build_object('count', 0,
        'exa', pg_catalog.jsonb_build_object('chargedMicroUsd', 0, 'knownMicroUsd', 0, 'unknownCount', 0),
        'ai', null),
      'learningRuns', pg_catalog.jsonb_build_object('count', 0, 'exa', null,
        'ai', pg_catalog.jsonb_build_object('chargedMicroUsd', 0, 'knownMicroUsd', 0, 'unknownCount', 0)))),
  'its month is all zeros, the real spend of nothing, with the counts of nothing');

select pg_temp.new_role(5);
select pg_temp.spend_targets(5, 101);
select pg_temp.x(pg_catalog.format($q$select pg_temp.mk_cycle(5, series.n, pg_catalog.now() - (series.n * interval '1 microsecond'), series.n * 10)
  from pg_catalog.generate_series(1, 101) as series(n)$q$));
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id,
    target_company_id, query_text, status, cost_micro_usd, cost_reported, settled_at, created_at)
  select target_row.role_id, null, target_row.id, target_row.name, 'resolved',
    (substring(target_row.name from 10))::integer, true, pg_catalog.now(),
    pg_catalog.now() - ((substring(target_row.name from 10))::integer * interval '1 microsecond')
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = %L and target_row.name like 'Spend Co %%'$q$, pg_temp.tid(500)));
select is(pg_catalog.jsonb_array_length(pg_temp.act(5) -> 'cycles'), 100, 'a Role with 101 cycles lists 100');
select is(pg_temp.act(5) -> 'cyclesTruncated', 'true'::jsonb, 'and says there are more');
select is((select pg_catalog.string_agg(cycle.value ->> 'cycleNumber', ',' order by cycle.ordinality)
    from pg_catalog.jsonb_array_elements(pg_temp.act(5) -> 'cycles') with ordinality as cycle(value, ordinality)
    where cycle.ordinality in (1, 2, 99, 100)),
  '101,100,3,2', 'newest first, the oldest cycle left off');
select is(pg_catalog.jsonb_array_length(pg_temp.act(5) -> 'other'), 100, 'a Role with 101 company checks this month lists 100');
select is(pg_temp.act(5) -> 'otherTruncated', 'true'::jsonb, 'and says there are more');
select is((select pg_catalog.string_agg(row_item.value -> 'exa' ->> 'chargedMicroUsd', ',' order by row_item.ordinality)
    from pg_catalog.jsonb_array_elements(pg_temp.act(5) -> 'other') with ordinality as row_item(value, ordinality)
    where row_item.ordinality in (1, 2, 100)),
  '1,2,100', 'newest first by creation, the oldest left off');
select is(pg_temp.act(5) -> 'month' -> 'parts' -> 'companyChecks' ->> 'count', '101',
  'while the month''s count and cost still cover every check');
select is(pg_temp.act(5) -> 'month' -> 'parts' -> 'companyChecks' -> 'exa' ->> 'chargedMicroUsd', '5151',
  'which is the sum of 1 to 101');


-- ---------------------------------------------------------------------------
-- The cap door
-- ---------------------------------------------------------------------------

-- The cap door as the web runtime calls it, as a row.
create function pg_temp.cap(p_role integer, p_cap bigint, p_lock bigint,
  p_key uuid default pg_catalog.gen_random_uuid(), p_member integer default 11,
  p_auth integer default null) returns jsonb language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.set_autonomous_sourcing_monthly_cap(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100), p_cap, p_lock, p_key,
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return pg_catalog.to_jsonb(r);
end
$function$;
-- outcome:cap:effective cap:pause:deferred:lock:replayed
create function pg_temp.cap_text(p_row jsonb) returns text language sql as $function$
  select (p_row ->> 'outcome') || ':' || coalesce(p_row ->> 'monthly_cap_micro_usd', '-') || ':'
    || coalesce(p_row ->> 'effective_cap_micro_usd', '-') || ':' || coalesce(p_row ->> 'pause_reason', '-')
    || ':' || (p_row ->> 'pause_deferred') || ':' || coalesce(p_row ->> 'lock_version', '-')
    || ':' || (p_row ->> 'was_replayed')
$function$;
create function pg_temp.cap_of(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(setting_row.monthly_cap_micro_usd::text, '-')
    from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = %L$q$, pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.override_of(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(setting_row.pause_override_reason, '-') || ':'
    || coalesce(setting_row.pause_override_cycle_number::text, '-')
    from app.autonomous_sourcing_settings as setting_row where setting_row.role_id = %L$q$, pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.cap(integer, bigint, bigint, uuid, integer, integer),
  pg_temp.cap_text(jsonb), pg_temp.cap_of(integer), pg_temp.override_of(integer) to public;
-- The one audit row of an action for the Role, as its actor, request and the keys of its two documents.
create function pg_temp.audit_shape(p_role integer, p_action text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || ':' || coalesce(audit_row.member_id::text, '-')
    || ':' || coalesce((select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name collate pg_catalog."C")
        from pg_catalog.jsonb_object_keys(audit_row.before_json) as key_row(key_name)), '-')
    || ':' || coalesce((select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name collate pg_catalog."C")
        from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_row(key_name)), '-')
    from app.audit_events as audit_row where audit_row.action = %L
      and (audit_row.resource_id = %L or audit_row.after_json ->> 'roleId' = %L)
    order by audit_row.occurred_at desc, audit_row.id desc limit 1$q$,
    p_action, pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100)::text))
$function$;
grant execute on function pg_temp.audit_shape(integer, text) to public;

-- Role 10: no cycle open, so a cap below the month's spend pauses the Role.
select pg_temp.new_role(10);
select pg_temp.spend_targets(10, 1);
select pg_temp.mk_cycle(10, 1, pg_catalog.now(), 5000000);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set judged_count = 5, queued_count = 5
  where role_id = %L$q$, pg_temp.tid(1000)));
select is(pg_temp.adv(10), 'waiting_for_decisions:-:-:-', 'Role 10 has spent 5 dollars this month and waits for decisions');
select pg_temp.keep('outbox', pg_temp.q('select count(*)::text from app.outbox_events'));
select is(pg_temp.cap_text(pg_temp.cap(10, 1000000, 0)), 'paused:1000000:1000000:monthly_cap_reached:false:2:false',
  'a cap of 1 dollar below the 5 spent pauses the Role and answers paused, never an error');
select is(pg_temp.pause_of(10), 'monthly_cap_reached:2', 'the pause is stored, the lock version moved once for the cap and once for the pause');
select is(pg_temp.cap_of(10), '1000000', 'and so is the cap');
select is(pg_temp.audits(10, 'autonomous_sourcing.monthly_cap_changed'), 1, 'one cap change is audited');
select is(pg_temp.audits(10, 'autonomous_sourcing.paused'), 1, 'and one pause');
select is(pg_temp.audit_shape(10, 'autonomous_sourcing.monthly_cap_changed'),
  'member:' || pg_temp.tid(11)::text || ':effectiveCapMicroUsd,lockVersion,monthlyCapMicroUsd:effectiveCapMicroUsd,lockVersion,monthSpentMicroUsd,monthlyCapMicroUsd',
  'the cap row names the Member and holds amounts and a lock version only');
select is(pg_temp.q(pg_catalog.format($q$select (before_json ->> 'monthlyCapMicroUsd' is null)::text || ':' || (before_json ->> 'effectiveCapMicroUsd')
    || ':' || (before_json ->> 'lockVersion') || '|' || (after_json ->> 'monthlyCapMicroUsd') || ':'
    || (after_json ->> 'effectiveCapMicroUsd') || ':' || (after_json ->> 'lockVersion') || ':' || (after_json ->> 'monthSpentMicroUsd')
    from app.audit_events where action = 'autonomous_sourcing.monthly_cap_changed' and resource_id = %L$q$, pg_temp.tid(1000))),
  'true:500000000:0|1000000:1000000:1:5000000', 'before it the policy cap, after it 1 dollar, with the 5 dollars spent');
select is(pg_temp.audit_shape(10, 'autonomous_sourcing.paused'),
  'member:' || pg_temp.tid(11)::text || ':-:latestCycleNumber,previousReason,reason,roleId,undecidedTotal',
  'the pause row has the sweep''s shape with the Member as its actor');
select is(pg_temp.q(pg_catalog.format($q$select (after_json ->> 'reason') || ':' || (after_json ->> 'latestCycleNumber') || ':'
    || (after_json ->> 'undecidedTotal') || ':' || coalesce(after_json ->> 'previousReason', 'none')
    from app.audit_events where action = 'autonomous_sourcing.paused' and resource_id = %L$q$, pg_temp.tid(1000))),
  'monthly_cap_reached:1:0:none', 'which holds the code, the cycle and the counts');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_cycle_blocker(%L)', pg_temp.tid(1000))), 'paused',
  'the start gate now answers paused');
select is(pg_temp.act(10) -> 'settings' ->> 'pauseReason', 'monthly_cap_reached', 'the page reads the pause');
select is(pg_temp.act(10) -> 'month' ->> 'capReached', 'true', 'and that the cap is reached');
select is(pg_temp.sw(10), 'paused:paused:-', 'the cron''s visit finds the same pause');
select is(pg_temp.pause_of(10) || ':' || pg_temp.audits(10, 'autonomous_sourcing.paused')::text || ':'
    || pg_temp.ncyc(10)::text, 'monthly_cap_reached:2:1:1',
  'and writes nothing: the lock version and the audit rows stay and no cycle opens');
select is(pg_temp.cap_text(pg_temp.cap(10, 100000000, 2)), 'unpaused:100000000:100000000:-:false:4:false',
  'raising the cap to 100 dollars clears the pause');
select is(pg_temp.pause_of(10), '-:4', 'nothing is stored as paused');
select is(pg_temp.audits(10, 'autonomous_sourcing.unpaused'), 1, 'and one clearing is audited');
select is(pg_temp.audit_shape(10, 'autonomous_sourcing.unpaused'),
  'member:' || pg_temp.tid(11)::text || ':-:reason,roleId', 'with a Member actor, the code and the Role');
select is(pg_temp.sw(10), 'waiting:waiting_for_decisions:-',
  'the cron''s visit now finds nothing to clear: the Role waits for decisions');
select is(pg_temp.pause_of(10) || ':' || pg_temp.audits(10, 'autonomous_sourcing.paused')::text || ':'
    || pg_temp.audits(10, 'autonomous_sourcing.unpaused')::text || ':' || pg_temp.ncyc(10)::text, '-:4:1:1:1',
  'and writes nothing');
select is(pg_temp.cap_text(pg_temp.cap(10, null, 4)), 'saved:-:500000000:-:false:5:false',
  'a null cap goes back to the policy''s and is saved');
select is(pg_temp.cap_of(10), '-', 'stored as null');
select is(pg_temp.cap_text(pg_temp.cap(10, null, 99)), 'unchanged:-:500000000:-:false:5:false',
  'the same cap is unchanged even with a stale lock version');
select is(pg_temp.cap_text(pg_temp.cap(10, 2000000, 3)), 'state_conflict:-:500000000:-:false:5:false',
  'a different cap with a stale lock version is a conflict');
select is(pg_temp.cap_of(10), '-', 'which writes nothing');
select is(pg_temp.audits(10, 'autonomous_sourcing.monthly_cap_changed'), 3, 'three changes are audited so far');

-- What a bad cap is.
select is((select pg_catalog.string_agg(pg_temp.cap_text(pg_temp.cap(10, bad.cap, 5)), ',' order by bad.cap)
    from (values (0::bigint), (-1000000::bigint), (500000::bigint), (1500000::bigint), (10001000000::bigint),
      (10000000001::bigint)) as bad(cap)),
  'invalid_request:-:-:-:false:-:false,invalid_request:-:-:-:false:-:false,invalid_request:-:-:-:false:-:false,invalid_request:-:-:-:false:-:false,invalid_request:-:-:-:false:-:false,invalid_request:-:-:-:false:-:false',
  'zero, a negative cap, less than a dollar, a part of a dollar and more than 10,000 dollars are invalid');
select is(pg_temp.cap_text(pg_temp.cap(10, 1000000, -1)), 'invalid_request:-:-:-:false:-:false', 'a negative lock version is invalid');
select is(pg_temp.cap_text(pg_temp.cap(10, 1000000, null)), 'invalid_request:-:-:-:false:-:false', 'and so is a missing one');
select is(pg_temp.cap_of(10) || ':' || pg_temp.pause_of(10), '-:-:5', 'no invalid request wrote anything');
select is(pg_temp.cap_text(pg_temp.cap(10, 1000000, 5, null)), 'invalid_request:-:-:-:false:-:false', 'a missing idempotency key is invalid');

-- A repeat of a finished request.
select pg_temp.keep('key', pg_catalog.gen_random_uuid()::text);
select is(pg_temp.cap_text(pg_temp.cap(10, 7000000, 5, pg_temp.kept('key')::uuid)), 'saved:7000000:7000000:-:false:6:false',
  'a cap of 7 dollars over the 5 spent is saved without a pause');
select is(pg_temp.cap_text(pg_temp.cap(10, 7000000, 5, pg_temp.kept('key')::uuid)), 'replayed:7000000:7000000:-:false:6:true',
  'the same request again answers what the first did');
select is(pg_temp.cap_text(pg_temp.cap(10, 8000000, 5, pg_temp.kept('key')::uuid)), 'idempotency_conflict:7000000:7000000:-:false:6:false',
  'the same key for another cap is a conflict');
select is(pg_temp.audits(10, 'autonomous_sourcing.monthly_cap_changed'), 4, 'and only the first change was audited');

-- Who may and who may not.
select is(pg_temp.cap_text(pg_temp.cap(10, 9000000, 6, pg_catalog.gen_random_uuid(), 12)), 'actor_forbidden:-:-:-:false:-:false',
  'a revoked Member cannot set a cap');
select is(pg_temp.cap_text(pg_temp.cap(10, 9000000, 6, pg_catalog.gen_random_uuid(), 11, 13)), 'actor_forbidden:-:-:-:false:-:false',
  'nor can a mismatched pair');
select is(pg_temp.cap_text(pg_temp.cap(99, 9000000, 0)), 'role_not_found:-:-:-:false:-:false', 'a Role that does not exist is not found');
select is(pg_temp.cap_text(pg_temp.cap(10, 9000000, 6, pg_catalog.gen_random_uuid(), 13)), 'saved:9000000:9000000:-:false:7:false',
  'any other active Member may set it');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.audit_events where action = 'autonomous_sourcing.monthly_cap_changed'
    and resource_id = %L and member_id = %L$q$, pg_temp.tid(1000), pg_temp.tid(13))), '1',
  'and that Member is the one audited');

select is(pg_temp.q('select count(*)::text from app.outbox_events'), pg_temp.kept('outbox'),
  'nothing the cap door did wrote an outbox event, and none of it opened a cycle');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.idempotency_records
  where scope = 'autonomous_sourcing.monthly_cap:' || %L$q$, pg_temp.tid(1000)::text)), '5',
  'each change that wrote left one idempotency record, a repeat and a refusal leaving none');

-- Role 11: a cycle is open, so the pause waits for it to end.
select pg_temp.new_role(11);
select is(pg_temp.sw(11), 'started:waiting_for_cycle:-', 'Role 11 starts a cycle');
select pg_temp.keep('claim', pg_temp.wcall(pg_catalog.format('select * from private.claim_autonomous_sourcing_cycle(%L)', pg_temp.cyc(11))) ->> 'claim_token');
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_cycles set cost_micro_usd = 5000000 where id = %L', pg_temp.cyc(11)));
select is(pg_temp.cap_text(pg_temp.cap(11, 1000000, 0)), 'saved:1000000:1000000:-:true:1:false',
  'a cap below the spend while a cycle is open is saved and says the pause is deferred');
select is(pg_temp.pause_of(11) || ':' || pg_temp.audits(11, 'autonomous_sourcing.paused')::text, '-:1:0',
  'nothing is paused and no pause is audited');
select is(pg_temp.act(11) -> 'month' ->> 'capReached', 'true', 'the page reads the cap as reached');
select is(pg_temp.wcall(pg_catalog.format('select * from private.begin_autonomous_sourcing_target_lookup(%L, %L, %L, null)',
    pg_temp.cyc(11), pg_temp.kept('claim')::uuid,
    pg_temp.q(pg_catalog.format($q$select id::text from app.autonomous_sourcing_target_companies where role_id = %L and status = 'pending_lookup'$q$,
      pg_temp.tid(1100))))) ->> 'outcome', 'monthly_cap_reached',
  'the cycle''s next paid call is refused with monthly_cap_reached');
select is(pg_temp.adv(11), 'waiting_for_cycle:-:-:-', 'the engine still waits for the cycle');
select pg_temp.end_builds(11);
select pg_temp.end_cycle(11, 0);
select is(pg_temp.sw(11), 'paused:paused:-', 'when the cycle ends the cron pauses the Role');
select is(pg_temp.pause_of(11) || ':' || pg_temp.audits(11, 'autonomous_sourcing.paused')::text, 'monthly_cap_reached:2:1',
  'with one audit row');

-- Role 12: a target list build is open.
select pg_temp.new_role(12);
select pg_temp.sw(12);
select pg_temp.prep_cycle(12, pg_temp.cyc(12));
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_cycles set cost_micro_usd = 5000000 where id = %L', pg_temp.cyc(12)));
select pg_temp.end_cycle(12, 0);
select is(pg_temp.adv(12), 'waiting_for_target_list_build:-:-:-', 'Role 12 has a build open and no cycle');
select is(pg_temp.cap_text(pg_temp.cap(12, 1000000, 0)), 'saved:1000000:1000000:-:true:1:false',
  'a cap below the spend while a build is open is saved and deferred');
select pg_temp.end_builds(12);
select is(pg_temp.sw(12), 'paused:paused:-', 'and the pause follows when the build ends');

-- Role 13 is switched off, Role 14 never was.
select pg_temp.new_role(13);
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_settings set enabled = false where role_id = %L', pg_temp.tid(1300)));
select pg_temp.mk_cycle(13, 1, pg_catalog.now(), 5000000);
select is(pg_temp.cap_text(pg_temp.cap(13, 1000000, 0)), 'saved:1000000:1000000:-:false:1:false',
  'a Role that is switched off saves its cap and is not paused');
select is(pg_temp.pause_of(13) || ':' || pg_temp.audits(13, 'autonomous_sourcing.paused')::text, '-:1:0', 'nothing is audited as paused');
select pg_temp.new_role(14);
select pg_temp.x(pg_catalog.format('delete from app.autonomous_sourcing_settings where role_id = %L', pg_temp.tid(1400)));
select is(pg_temp.cap_text(pg_temp.cap(14, 1000000, 0)), 'not_switched_on:-:500000000:-:false:0:false',
  'a Role never switched on has no row to hold a cap: not_switched_on');
select is(pg_temp.q(pg_catalog.format('select count(*)::text from app.autonomous_sourcing_settings where role_id = %L', pg_temp.tid(1400))),
  '0', 'and none is invented');

-- Role 16: the stored Resume mark is the sweep's and the cap door never touches it.
select pg_temp.new_role(16);
select pg_temp.spend_targets(16, 1);
select pg_temp.mk_cycle(16, 1, pg_catalog.now(), 5000000);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set judged_count = 5, queued_count = 5
  where role_id = %L$q$, pg_temp.tid(1600)));
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set pause_reason = 'queue_full',
  paused_at = pg_catalog.now(), pause_override_reason = 'queue_full', pause_override_cycle_number = 1
  where role_id = %L$q$, pg_temp.tid(1600)));
select is(pg_temp.cap_text(pg_temp.cap(16, 1000000, 0)), 'paused:1000000:1000000:monthly_cap_reached:false:2:false',
  'a cap below the spend replaces another stored pause with the cap pause');
select is(pg_temp.q(pg_catalog.format($q$select after_json ->> 'previousReason' from app.audit_events
  where action = 'autonomous_sourcing.paused' and resource_id = %L$q$, pg_temp.tid(1600))), 'queue_full',
  'and the audit row names the pause it replaced');
select is(pg_temp.override_of(16), 'queue_full:1', 'the Resume mark is untouched');
select is(pg_temp.cap_text(pg_temp.cap(16, 100000000, 2)), 'unpaused:100000000:100000000:-:false:4:false',
  'a raised cap clears the pause');
select is(pg_temp.override_of(16), 'queue_full:1', 'and the Resume mark is untouched again');
select is(pg_temp.sw(16), 'waiting:waiting_for_decisions:-', 'and the sweep that follows has nothing to change');

select * from finish();
rollback;
