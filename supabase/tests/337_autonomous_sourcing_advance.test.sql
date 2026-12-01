-- PRO-649. The engine starts the next cycle by itself and stops with a reason. A cron
-- visits every switched-on Role through one door, under the Role's locks: it pauses the
-- Role for the first of six reasons that holds, clears a pause whose cause is gone, waits
-- while a cycle, build, search, the decisions or a learning run are pending, or opens the
-- next cycle. A cycle starts when 80 percent of the last one is decided; a Member may
-- start one sooner after a batch of decisions. A full queue and low approval can be lifted
-- with Resume, which covers the cycles already seen and never the next ones.
begin;
select plan(280);

create temporary table advance_doors (signature text primary key, runtime_role text) on commit drop;
insert into advance_doors (signature, runtime_role) values
  ('private.list_autonomous_sourcing_roles_to_advance(integer)', 'provena_worker'),
  ('private.advance_autonomous_sourcing_role(uuid, uuid)', 'provena_worker'),
  ('private.load_autonomous_sourcing_advance(uuid, uuid, uuid)', 'provena_web'),
  ('private.request_autonomous_sourcing_cycle_v2(uuid, uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.resume_autonomous_sourcing(uuid, uuid, uuid, bigint, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_cycle_is_decided_enough(integer, integer, integer)', null),
  ('private.autonomous_sourcing_cycle_is_low_approval(integer, integer, integer, integer, integer)', null),
  ('private.autonomous_sourcing_waiting_results(uuid, uuid)', null),
  ('private.autonomous_sourcing_cycle_review_counts(uuid)', null),
  ('private.autonomous_sourcing_cycle_decided_share(uuid)', null),
  ('private.autonomous_sourcing_targets_exhausted(uuid)', null),
  ('private.autonomous_sourcing_monthly_cap_reached(uuid)', null),
  ('private.autonomous_sourcing_decisions_since_cycle(uuid)', null),
  ('private.autonomous_sourcing_advance_state(uuid)', null),
  ('private.pause_autonomous_sourcing_role(uuid, text, integer, integer, uuid)', null);
grant select on advance_doors to public;

-- Objects, ledger and grants.
select is((select pg_catalog.count(*)::integer
  from advance_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null),
  15, 'the five doors and ten helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261122060829'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer
  from advance_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the two cron doors run only as the worker runtime, the three Member doors only as the web runtime, and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join advance_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'no function name reaches the 63 character limit and risks truncation');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_policy_versions_pause_rules_check',
      'autonomous_sourcing_settings_override_reason_check',
      'autonomous_sourcing_settings_override_cycle_check',
      'autonomous_sourcing_settings_override_pair_check')
    and constraint_row.convalidated and pg_catalog.char_length(constraint_row.conname) < 63),
  4, 'the four new checks exist, are validated and keep their names under the limit');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attname)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_settings'::pg_catalog.regclass
    and attribute_row.attname like 'pause_override%' and not attribute_row.attisdropped),
  'pause_override_cycle_number,pause_override_reason', 'the settings row gained the two override columns');
select is((select pg_catalog.string_agg(attribute_row.attname::text, ',' order by attribute_row.attname)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname like 'pause_%' and not attribute_row.attisdropped),
  'pause_low_approval_max_percent,pause_low_approval_min_decisions,pause_queue_undecided_max',
  'and the policy row gained the three cycle-level thresholds, named apart from the per-company drop');

-- Policy.
select is((select pause_queue_undecided_max || ':' || pause_low_approval_max_percent || ':'
    || pause_low_approval_min_decisions
  from app.autonomous_sourcing_policy_versions where version_number = 1),
  '150:5:10', 'policy version 1 reads 150 waiting, 5 percent and 10 decisions');
select is((select pg_catalog.count(*)::integer from app.autonomous_sourcing_policy_versions),
  1, 'and no policy row was added');
select is((select pg_catalog.pg_get_expr(default_row.adbin, default_row.adrelid)
  from pg_catalog.pg_attrdef as default_row
  join pg_catalog.pg_attribute as attribute_row on attribute_row.attrelid = default_row.adrelid
    and attribute_row.attnum = default_row.adnum
  where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
    and attribute_row.attname = 'pause_queue_undecided_max'), '150',
  'the policy columns are defaulted, so an older insert that lists its own columns still works');
select is((select pg_catalog.count(*)::integer
  from (select pg_catalog.regexp_matches(
      pg_catalog.pg_get_functiondef('private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)'::pg_catalog.regprocedure),
      'pause_override_reason = null,\s+pause_override_cycle_number = null', 'g')) as hits),
  1, 'the switch clears a Resume in the one place it clears the pause, once');
select is((select pg_catalog.strpos(
      pg_catalog.pg_get_functiondef('private.autonomous_sourcing_cycle_decided_share(uuid)'::pg_catalog.regprocedure),
      'private.autonomous_sourcing_cycle_review_counts(p_cycle_id)') > 0),
  true, 'the learning trigger''s share helper reads the one counting helper');

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000033701'),
  ('00000000-0000-4000-8000-000000033702'),
  ('00000000-0000-4000-8000-000000033703');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000337' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.auth(p_member integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000337' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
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
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000033701',
   'advance-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000033702',
   'advance-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000033703',
   'advance-second@example.test', null, 'active', null);
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Advance Alpha', 'advance-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Advance Other', 'advance-other', pg_temp.tid(11));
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
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Advance Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'advance-v1-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb),
    (draft_id, new_brain_id, 2, 'human_edit', 1, 'advance-v2-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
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

-- ---------------------------------------------------------------------------
-- The shared vectors, run through the SQL helpers exactly as the domain tests run
-- them through the TypeScript functions.
-- ---------------------------------------------------------------------------

create temporary table advance_vectors (v jsonb not null) on commit drop;
grant select on advance_vectors to public;
insert into advance_vectors (v) values ($advance_vectors$
{
  "schemaVersion": 1,
  "decidedEnough": [
    {
      "name": "79 of 100 is below 80 percent",
      "waiting": 21,
      "decided": 79,
      "percent": 80,
      "expected": false
    },
    {
      "name": "80 of 100 is exactly 80 percent",
      "waiting": 20,
      "decided": 80,
      "percent": 80,
      "expected": true
    },
    {
      "name": "81 of 100 is above",
      "waiting": 19,
      "decided": 81,
      "percent": 80,
      "expected": true
    },
    {
      "name": "an empty cycle is decided",
      "waiting": 0,
      "decided": 0,
      "percent": 80,
      "expected": true
    },
    {
      "name": "everything still waiting is not decided",
      "waiting": 5,
      "decided": 0,
      "percent": 80,
      "expected": false
    },
    {
      "name": "everything decided is decided",
      "waiting": 0,
      "decided": 7,
      "percent": 80,
      "expected": true
    },
    {
      "name": "3 of 4 is 75 percent",
      "waiting": 1,
      "decided": 3,
      "percent": 80,
      "expected": false
    },
    {
      "name": "4 of 5 is exactly 80 percent",
      "waiting": 1,
      "decided": 4,
      "percent": 80,
      "expected": true
    },
    {
      "name": "159 of 200 is just under 80 percent",
      "waiting": 41,
      "decided": 159,
      "percent": 80,
      "expected": false
    },
    {
      "name": "160 of 200 is exactly 80 percent",
      "waiting": 40,
      "decided": 160,
      "percent": 80,
      "expected": true
    },
    {
      "name": "1 of 3 clears a policy of 33 percent",
      "waiting": 2,
      "decided": 1,
      "percent": 33,
      "expected": true
    },
    {
      "name": "1 of 4 misses a policy of 33 percent",
      "waiting": 3,
      "decided": 1,
      "percent": 33,
      "expected": false
    },
    {
      "name": "a policy of 100 needs all of them",
      "waiting": 1,
      "decided": 9,
      "percent": 100,
      "expected": false
    },
    {
      "name": "a policy of 100 passes when none waits",
      "waiting": 0,
      "decided": 9,
      "percent": 100,
      "expected": true
    },
    {
      "name": "a policy of 1 passes on one decision in a hundred",
      "waiting": 99,
      "decided": 1,
      "percent": 1,
      "expected": true
    }
  ],
  "lowApproval": [
    {
      "name": "0 of 10 is low",
      "queuedCount": 20,
      "decided": 10,
      "approved": 0,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "0 of 9 is too few decisions",
      "queuedCount": 20,
      "decided": 9,
      "approved": 0,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "1 of 10 is 10 percent and kept",
      "queuedCount": 20,
      "decided": 10,
      "approved": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "1 of 20 is exactly 5 percent and kept",
      "queuedCount": 20,
      "decided": 20,
      "approved": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "1 of 21 is just under 5 percent",
      "queuedCount": 20,
      "decided": 21,
      "approved": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "2 of 40 is exactly 5 percent and kept",
      "queuedCount": 40,
      "decided": 40,
      "approved": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "2 of 41 is just under 5 percent",
      "queuedCount": 41,
      "decided": 41,
      "approved": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "a cycle that queued nothing is low",
      "queuedCount": 0,
      "decided": 0,
      "approved": 0,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "a cycle that queued nothing is low whatever was decided",
      "queuedCount": 0,
      "decided": 12,
      "approved": 12,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "a policy of 0 percent never counts a cycle with results",
      "queuedCount": 20,
      "decided": 100,
      "approved": 0,
      "minDecisions": 10,
      "maxApprovalPercent": 0,
      "expected": false
    },
    {
      "name": "a policy of 100 percent counts any cycle with enough decisions short of all approved",
      "queuedCount": 20,
      "decided": 10,
      "approved": 9,
      "minDecisions": 10,
      "maxApprovalPercent": 100,
      "expected": true
    },
    {
      "name": "a policy of 100 percent keeps an all approved cycle",
      "queuedCount": 20,
      "decided": 10,
      "approved": 10,
      "minDecisions": 10,
      "maxApprovalPercent": 100,
      "expected": false
    },
    {
      "name": "a minimum of 1 counts one rejection",
      "queuedCount": 20,
      "decided": 1,
      "approved": 0,
      "minDecisions": 1,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "a minimum of 1 keeps one approval",
      "queuedCount": 20,
      "decided": 1,
      "approved": 1,
      "minDecisions": 1,
      "maxApprovalPercent": 5,
      "expected": false
    }
  ],
  "lowApprovalPause": [
    {
      "name": "two low cycles pause",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "one low cycle does not",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "no cycle does not",
      "cycles": [],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "a low newest cycle after a kept one does not",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 3
        }
      ],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "a kept newest cycle after a low one does not",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 3
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "two cycles of 0 of 9 do not",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 9,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 9,
          "approved": 0
        }
      ],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "an empty cycle then a 0 of 10 cycle pauses",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 0,
          "decided": 0,
          "approved": 0
        }
      ],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "two empty cycles pause",
      "cycles": [
        {
          "queuedCount": 0,
          "decided": 0,
          "approved": 0
        },
        {
          "queuedCount": 0,
          "decided": 0,
          "approved": 0
        }
      ],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "only the two newest are read",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 9
        }
      ],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "a third low cycle behind a kept one does not matter",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 5
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 2,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "one low cycle pauses at a count of 1",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "no cycle does not pause at a count of 1",
      "cycles": [],
      "cycleCount": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "a kept newest cycle does not pause at a count of 1",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 3
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "only the newest cycle is read at a count of 1",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 3
        }
      ],
      "cycleCount": 1,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "two low cycles do not pause at a count of 3",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 3,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "three low cycles pause at a count of 3",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 3,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "a kept cycle among the three does not pause at a count of 3",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 3
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 3,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    },
    {
      "name": "only the three newest are read at a count of 3",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 3
        }
      ],
      "cycleCount": 3,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "ten low cycles pause at a count of 10",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 10,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": true
    },
    {
      "name": "nine low cycles do not pause at a count of 10",
      "cycles": [
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        },
        {
          "queuedCount": 20,
          "decided": 10,
          "approved": 0
        }
      ],
      "cycleCount": 10,
      "minDecisions": 10,
      "maxApprovalPercent": 5,
      "expected": false
    }
  ]
}
$advance_vectors$::jsonb);

set local role provena_migrator;
select is((select pg_catalog.jsonb_array_length(v -> 'decidedEnough') from advance_vectors), 15,
  'fifteen decided share vectors are carried');
select is((select pg_catalog.count(*)::integer
  from advance_vectors, pg_catalog.jsonb_array_elements(v -> 'decidedEnough') as vec(entry)
  where private.autonomous_sourcing_cycle_is_decided_enough(
      (vec.entry ->> 'waiting')::integer, (vec.entry ->> 'decided')::integer,
      (vec.entry ->> 'percent')::integer)
    is distinct from (vec.entry ->> 'expected')::boolean),
  0, 'the SQL decided share reads every vector as the domain function does');
select is((select pg_catalog.jsonb_array_length(v -> 'lowApproval') from advance_vectors), 14,
  'fourteen low approval vectors are carried');
select is((select pg_catalog.count(*)::integer
  from advance_vectors, pg_catalog.jsonb_array_elements(v -> 'lowApproval') as vec(entry)
  where private.autonomous_sourcing_cycle_is_low_approval(
      (vec.entry ->> 'queuedCount')::integer, (vec.entry ->> 'decided')::integer,
      (vec.entry ->> 'approved')::integer, (vec.entry ->> 'minDecisions')::integer,
      (vec.entry ->> 'maxApprovalPercent')::integer)
    is distinct from (vec.entry ->> 'expected')::boolean),
  0, 'the SQL low approval rule reads every vector as the domain function does');
select is((select pg_catalog.jsonb_array_length(v -> 'lowApprovalPause') from advance_vectors), 20,
  'twenty pause vectors are carried, ten at two cycles and ten at one, three and ten');
select is((select pg_catalog.count(*)::integer
  from advance_vectors, pg_catalog.jsonb_array_elements(v -> 'lowApprovalPause') as vec(entry)
  where (select pg_catalog.count(*) = (vec.entry ->> 'cycleCount')::integer
        and pg_catalog.bool_and(private.autonomous_sourcing_cycle_is_low_approval(
          (cycle.entry ->> 'queuedCount')::integer, (cycle.entry ->> 'decided')::integer,
          (cycle.entry ->> 'approved')::integer, (vec.entry ->> 'minDecisions')::integer,
          (vec.entry ->> 'maxApprovalPercent')::integer))
      from (select cycle_entry.entry
        from pg_catalog.jsonb_array_elements(vec.entry -> 'cycles') with ordinality as cycle_entry(entry, position)
        order by cycle_entry.position limit (vec.entry ->> 'cycleCount')::integer) as cycle)
    is distinct from (vec.entry ->> 'expected')::boolean),
  0, 'and the newest cycles, as many as the count says, pause the Role exactly when the domain function says');
reset role;

-- ---------------------------------------------------------------------------
-- Role 1: the first cycle, and the 80 percent rule
-- ---------------------------------------------------------------------------

select pg_temp.new_role(1);
select is(pg_temp.adv(1), 'starting:-:-:switch_on',
  'a switched-on Role with no cycle since the switch would start its first cycle');
select pg_temp.keep('v1', pg_temp.visit(1)::text);
select is(pg_temp.visit_text(pg_temp.kept('v1')::jsonb), 'started:waiting_for_cycle:-',
  'the cron starts it, which retries a first start the switch-on build could not make');
select is(pg_temp.q(pg_catalog.format($q$select cycle_row.trigger || ':' || cycle_row.cycle_number::text || ':' || cycle_row.status
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L$q$, pg_temp.tid(100))),
  'switch_on:1:queued', 'the cycle is queued with the switch_on trigger');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.outbox_events as event_row
  where event_row.event_type = 'provena/autonomous-sourcing-cycle.requested.v1'
    and event_row.aggregate_id = %L$q$, pg_temp.cyc(1))), '1', 'one outbox event asks the worker to run it');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.job_runs as job_row
  where job_row.job_type = 'run-autonomous-sourcing-cycle-v1' and job_row.subject_id = %L$q$, pg_temp.cyc(1))),
  '1', 'one job run carries it');
select is(pg_temp.kept('v1')::jsonb ->> 'outbox_event_id',
  pg_temp.q(pg_catalog.format($q$select job_row.workflow_outbox_event_id::text from app.autonomous_sourcing_cycles as cycle_row
    join app.job_runs as job_row on job_row.id = cycle_row.job_run_id where cycle_row.id = %L$q$, pg_temp.cyc(1))),
  'the visit reports the event the cycle''s job run waits on');
select is(pg_temp.kept('v1')::jsonb ->> 'cycle_id', pg_temp.cyc(1)::text, 'and the cycle');
select is(pg_temp.q(pg_catalog.format($q$select audit_row.actor_kind::text || ':' || (audit_row.after_json ->> 'trigger')
  || ':' || (audit_row.after_json ->> 'cycleNumber') from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.cycle_requested' and audit_row.resource_id = %L$q$, pg_temp.cyc(1))),
  'system:switch_on:1', 'one system audit row records the trigger and the cycle number');
select is(pg_temp.sw(1), 'waiting:waiting_for_cycle:-', 'a second visit finds the open cycle and waits');
select is(pg_temp.ncyc(1), 1, 'and opens nothing');
select is(pg_temp.pause_of(1), '-:0', 'a Role waiting for its cycle is not paused and its lock version did not move');

select pg_temp.prep_cycle(1, pg_temp.cyc(1));
select pg_temp.bulk(1, 'r1', 100, 79);
select pg_temp.end_cycle(1, 100);
select is(pg_temp.open_builds(1), 1, 'the cycle''s claim found the Role''s inputs new and queued a target list build');
select is(pg_temp.adv(1), 'waiting_for_target_list_build:-:-:-', 'which is waited for before any share is read');
select is(pg_temp.sw(1), 'waiting:waiting_for_target_list_build:-', 'and the cron waits for it');
select pg_temp.end_builds(1);
select is(pg_temp.shares(1), '21:79:21', '100 results were shown, 79 are decided and 21 still wait');
select is(pg_temp.adv(1), 'waiting_for_decisions:-:-:-', 'at 79 percent nothing starts');
select is(pg_temp.sw(1), 'waiting:waiting_for_decisions:-', 'the cron waits');
select is(pg_temp.ncyc(1), 1, 'and opens no cycle');
select pg_temp.reject_waiting(1, 1);
select is(pg_temp.shares(1), '20:80:20', 'one more decision makes it 80 of 100');
select is(pg_temp.adv(1), 'starting:-:-:threshold', 'at 80 percent the next cycle would start');
select pg_temp.keep('v1b', pg_temp.visit(1)::text);
select is(pg_temp.visit_text(pg_temp.kept('v1b')::jsonb), 'started:waiting_for_cycle:-', 'and the cron starts it');
select is(pg_temp.q(pg_catalog.format($q$select cycle_row.trigger || ':' || cycle_row.cycle_number::text
  from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L$q$, pg_temp.cyc(1))),
  'threshold:2', 'with the threshold trigger');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.outbox_events as event_row
  where event_row.event_type = 'provena/autonomous-sourcing-cycle.requested.v1'
    and event_row.payload_json ->> 'roleId' = %L$q$, pg_temp.tid(100)::text)), '2', 'one more outbox event');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.job_runs as job_row
  where job_row.job_type = 'run-autonomous-sourcing-cycle-v1' and job_row.input_json ->> 'roleId' = %L$q$, pg_temp.tid(100)::text)),
  '2', 'one more job run');
select is(pg_temp.audits(1, 'autonomous_sourcing.cycle_requested'), 2, 'and one more audit row');
select is(pg_temp.sw(1), 'waiting:waiting_for_cycle:-', 'the next visit waits for it and opens no third cycle');
select is(pg_temp.ncyc(1), 2, 'two cycles exist');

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
-- Role 2: what a Member can no longer decide leaves the denominator, and the sample counts
-- ---------------------------------------------------------------------------

select pg_temp.new_role(2);
select is(pg_temp.sw(2), 'started:waiting_for_cycle:-', 'Role 2 starts its first cycle');
select pg_temp.prep_cycle(2, pg_temp.cyc(2));
select pg_temp.end_builds(2);
select pg_temp.bulk(2, 'r2', 100, 79);
select pg_temp.end_cycle(2, 100);
select is(pg_temp.shares(2), '21:79:21', 'it showed 100 results and 79 are decided');
select pg_temp.x(pg_catalog.format($q$insert into app.company_suppressions (company_id, person_id, reason, source_type,
    created_by_actor_kind, created_by_member_id)
  values (%L, %L, 'client_dnc', 'review_fixture', 'member', %L)$q$, pg_temp.tid(21),
  pg_temp.person_of(pg_temp.result_at(2, 'queued', 0)), pg_temp.tid(11)));
select is(pg_temp.shares(2), '20:79:20', 'a suppressed person leaves the waiting results');
select is(pg_temp.adv(2), 'waiting_for_decisions:-:-:-', 'and 79 of 99 is still below 80 percent');
select pg_temp.x(pg_catalog.format($q$select 1 from private.open_candidacy(%L, %L, 'system', null,
  null, null, null, 'review_fixture', null, pg_catalog.now(), null, null)$q$,
  pg_temp.tid(200), pg_temp.person_of(pg_temp.result_at(2, 'queued', 1))));
select is(pg_temp.shares(2), '19:79:19', 'a person already in the pipeline leaves them too');
select is(pg_temp.adv(2), 'starting:-:-:threshold', 'and 79 of 98 is 80.6 percent: the cycle may start');
select pg_temp.bulk(2, 'r2s', 5, 0, true);
select is(pg_temp.shares(2), '24:79:24', 'five drawn judge rejections still waiting count as waiting');
select is(pg_temp.adv(2), 'waiting_for_decisions:-:-:-', 'which holds the cycle back again');
select pg_temp.bulk(2, 'r2d', 5, 5, true);
select is(pg_temp.review_counts(pg_temp.cyc(2)), '100:24:84:79:0',
  'five decided sample results count as decided, and not in the approval counts');
select is(pg_temp.waiting_rows(2), pg_temp.queue_waiting(2),
  'the waiting results are exactly the review queue''s waiting count');
select is(pg_temp.waiting_rows(2), '24', 'which is 24');
select pg_temp.reject_waiting(2, 500);
select is(pg_temp.shares(2), '0:110:0', 'when every result is decided nothing waits');
select is(pg_temp.adv(2), 'starting:-:-:threshold', 'and the cycle may start');
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_cycles set reject_sample_drawn_at = null where id = %L', pg_temp.cyc(2)));
select is(pg_temp.adv(2), 'waiting_for_decisions:-:-:-', 'a cycle whose reject sample was not drawn waits, however decided it is');
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_cycles set judged_count = 0 where id = %L', pg_temp.cyc(2)));
select is(pg_temp.adv(2), 'starting:-:-:threshold', 'unless it judged nobody and has nothing to draw');
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_cycles set judged_count = 100, reject_sample_drawn_at = pg_catalog.now() where id = %L', pg_temp.cyc(2)));
select is(pg_temp.adv(2), 'starting:-:-:threshold', 'and once drawn it starts');

-- A company an exclusion covers: its results are no longer waiting.
select pg_temp.new_role(9);
select pg_temp.sw(9);
select pg_temp.prep_cycle(9, pg_temp.cyc(9));
select pg_temp.end_builds(9);
select pg_temp.bulk(9, 'r9', 100, 79);
select pg_temp.end_cycle(9, 100);
select is(pg_temp.adv(9), 'waiting_for_decisions:-:-:-', 'Role 9 waits at 79 percent');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_exclusions
  (role_id, kind, origin, display_name, name_key, domain, created_by_member_id)
  values (%L, 'member_added', 'member', 'Held Name', 'held name', 'company-9-1.example.test', %L)$q$,
  pg_temp.tid(900), pg_temp.tid(11)));
select is(pg_temp.shares(9), '0:79:0', 'the excluded company''s waiting results leave the denominator');
select is(pg_temp.adv(9), 'paused:targets_exhausted:-:-', 'an exclusion that covers the Role''s only company leaves nothing to plan');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_target_companies (role_id, provider,
    provider_company_id, name, domain, source_group, status)
  values (%L, 'exa', 'exa-9-other', 'Other Pay', 'otherpay.example.test', 'recommended', 'queued')$q$, pg_temp.tid(900)));
select is(pg_temp.adv(9), 'starting:-:-:threshold', 'and with another company listed the cycle may start on what was decided');
select is(pg_temp.waiting_rows(9), pg_temp.queue_waiting(9), 'exactly as the review queue leaves them out');

-- ---------------------------------------------------------------------------
-- Roles 3: low approval, two cycles in a row
-- ---------------------------------------------------------------------------

select pg_temp.new_role(3);
select pg_temp.sw(3);
select pg_temp.prep_cycle(3, pg_temp.cyc(3));
select pg_temp.end_builds(3);
select pg_temp.bulk(3, 'a', 10, 10);
select pg_temp.end_cycle(3, 10);
select is(pg_temp.adv(3), 'starting:-:-:threshold', 'one cycle with none of 10 approved is not enough to pause');
select is(pg_temp.sw(3), 'started:waiting_for_cycle:-', 'the second cycle starts');
select pg_temp.prep_cycle(3, pg_temp.cyc(3));
select pg_temp.end_builds(3);
select pg_temp.bulk(3, 'b', 10, 10);
select pg_temp.end_cycle(3, 10);
select is(pg_temp.adv(3), 'paused:low_approval:-:-', 'two ended cycles with none of 10 approved pause the Role');
select is(pg_temp.pause_of(3), '-:0', 'nothing is stored before the cron visits');
select is(pg_temp.sw(3), 'paused:paused:-', 'the cron pauses it');
select is(pg_temp.pause_of(3), 'low_approval:1', 'the reason is stored and the lock version moved once');
select is(pg_temp.audits(3, 'autonomous_sourcing.paused'), 1, 'one audit row records it');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name)
    from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_row(key_name))
  || '|' || audit_row.actor_kind::text || '|' || (audit_row.after_json ->> 'reason') || '|'
  || (audit_row.after_json ->> 'latestCycleNumber') || '|' || (audit_row.after_json ->> 'undecidedTotal')
  || '|' || coalesce(audit_row.after_json ->> 'previousReason', 'none')
  from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.paused'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(300)::text)),
  'latestCycleNumber,previousReason,reason,roleId,undecidedTotal|system|low_approval|2|0|none',
  'the audit row holds ids, the code and counts only');
select is(pg_temp.sw(3), 'paused:paused:-', 'a second visit finds the same pause');
select is(pg_temp.pause_of(3) || ':' || pg_temp.audits(3, 'autonomous_sourcing.paused')::text, 'low_approval:1:1',
  'and writes nothing: the lock version and the audit rows stay');
select is(pg_temp.ncyc(3), 2, 'no third cycle opened');
select is(pg_temp.flip(3, pg_temp.result_at(3, 'rejected', 0)), 'approved', 'a Member changes their mind about one result');
select is(pg_temp.review_counts(pg_temp.cyc(3)), '10:0:10:10:1',
  'the cycle has 10 current decisions, and one of them is an approval');
select is(pg_temp.adv(3), 'starting:-:low_approval:threshold',
  '1 of 10 is 10 percent, above the bar, so the cause is gone and the stored pause would clear');
select is(pg_temp.sw(3), 'started:waiting_for_cycle:low_approval', 'the cron clears it and starts the next cycle in the same visit');
select is(pg_temp.pause_of(3), '-:2', 'the reason is gone and the lock version moved again');
select is(pg_temp.audits(3, 'autonomous_sourcing.unpaused'), 1, 'one audit row records the unpause');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name)
    from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_row(key_name)) || '|' || (audit_row.after_json ->> 'reason')
  from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.unpaused'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(300)::text)),
  'reason,roleId|low_approval', 'it holds the Role and the reason it cleared');

-- 0 of 9 is too few decisions to judge a cycle.
select pg_temp.new_role(31);
select pg_temp.sw(31);
select pg_temp.prep_cycle(31, pg_temp.cyc(31));
select pg_temp.end_builds(31);
select pg_temp.bulk(31, 'a', 9, 9);
select pg_temp.end_cycle(31, 9);
select pg_temp.sw(31);
select pg_temp.prep_cycle(31, pg_temp.cyc(31));
select pg_temp.end_builds(31);
select pg_temp.bulk(31, 'b', 9, 9);
select pg_temp.end_cycle(31, 9);
select is(pg_temp.adv(31), 'starting:-:-:threshold', 'two cycles with none of 9 approved are not low approval');

-- Ten rejected sample results are the judge's, not the cycle's.
select pg_temp.new_role(32);
select pg_temp.sw(32);
select pg_temp.prep_cycle(32, pg_temp.cyc(32));
select pg_temp.end_builds(32);
select pg_temp.bulk(32, 'a', 10, 10, true);
select pg_temp.end_cycle(32, 20);
select pg_temp.sw(32);
select pg_temp.prep_cycle(32, pg_temp.cyc(32));
select pg_temp.end_builds(32);
select pg_temp.bulk(32, 'b', 10, 10, true);
select pg_temp.end_cycle(32, 20);
select is(pg_temp.review_counts(pg_temp.cyc(32)), '20:0:10:0:0', 'ten rejected sample decisions are decided but not in the approval counts');
select is(pg_temp.adv(32), 'starting:-:-:threshold', 'so two cycles of them do not pause the Role');

-- A cycle that found nobody counts, then a cycle with none of 10 approved.
select pg_temp.new_role(33);
select pg_temp.sw(33);
select pg_temp.prep_cycle(33, pg_temp.cyc(33));
select pg_temp.end_builds(33);
select pg_temp.end_cycle(33, 0);
select is(pg_temp.adv(33), 'starting:-:-:threshold', 'one empty cycle is not enough');
select pg_temp.sw(33);
select pg_temp.prep_cycle(33, pg_temp.cyc(33));
select pg_temp.end_builds(33);
select pg_temp.bulk(33, 'b', 10, 10);
select pg_temp.end_cycle(33, 10);
select is(pg_temp.adv(33), 'paused:low_approval:-:-', 'an empty cycle followed by one with none of 10 approved pauses the Role');

-- Two empty cycles pause it.
select pg_temp.new_role(34);
select pg_temp.sw(34);
select pg_temp.prep_cycle(34, pg_temp.cyc(34));
select pg_temp.end_builds(34);
select pg_temp.end_cycle(34, 0);
select pg_temp.sw(34);
select pg_temp.prep_cycle(34, pg_temp.cyc(34));
select pg_temp.end_builds(34);
select pg_temp.end_cycle(34, 0);
select is(pg_temp.adv(34), 'paused:low_approval:-:-', 'two empty cycles pause the Role');

-- Cycles from before the switch was last turned on do not count.
select pg_temp.sw(34);
select is(pg_temp.pause_of(34), 'low_approval:1', 'Role 34 is paused');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_settings set enabled_changed_at = pg_catalog.now() + interval '1 hour'
  where role_id = %L$q$, pg_temp.tid(3400)));
select is(pg_temp.adv(34), 'starting:-:low_approval:switch_on',
  'cycles from before the latest switch-on do not count: the pause clears and the first cycle starts again');

-- ---------------------------------------------------------------------------
-- Role 4: a full queue pauses, and the Role resumes when it is back at the limit
-- ---------------------------------------------------------------------------

select pg_temp.new_role(4);
select pg_temp.sw(4);
select pg_temp.prep_cycle(4, pg_temp.cyc(4));
select pg_temp.end_builds(4);
select pg_temp.bulk(4, 'q', 151, 0);
select pg_temp.end_cycle(4, 151);
select is(pg_temp.shares(4), '151:0:151', '151 results wait for a decision, one over the limit of 150');
select is(pg_temp.adv(4), 'paused:queue_full:-:-', 'the Role would pause as queue_full');
select is(pg_temp.sw(4), 'paused:paused:-', 'the cron pauses it');
select is(pg_temp.pause_of(4), 'queue_full:1', 'with the reason and a new lock version');
select is(pg_temp.q(pg_catalog.format($q$select (audit_row.after_json ->> 'undecidedTotal') || ':' || (audit_row.after_json ->> 'latestCycleNumber')
  from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.paused'
    and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(400)::text)), '151:1', 'the audit row counts the waiting results and names the cycle');
select pg_temp.reject_waiting(4, 1);
select is(pg_temp.shares(4), '150:1:150', 'one decision brings the queue back to exactly the limit');
select is(pg_temp.adv(4), 'waiting_for_decisions:-:queue_full:-', 'where it is not over it: the pause''s cause is gone');
select is(pg_temp.sw(4), 'waiting:waiting_for_decisions:queue_full', 'the cron clears the pause and waits for decisions');
select is(pg_temp.pause_of(4), '-:2', 'the lock version moved again');
select is(pg_temp.audits(4, 'autonomous_sourcing.unpaused'), 1, 'and one unpaused audit row says why');

-- ---------------------------------------------------------------------------
-- Role 5: nothing left to plan
-- ---------------------------------------------------------------------------

select pg_temp.new_role(5);
select pg_temp.sw(5);
select pg_temp.prep_cycle(5, pg_temp.cyc(5));
select pg_temp.end_builds(5);
select pg_temp.end_cycle(5, 0);
select is(pg_temp.adv(5), 'starting:-:-:threshold', 'a Role with a queued company is not exhausted');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set status = 'dropped',
  status_reason = 'low_approval' where role_id = %L$q$, pg_temp.tid(500)));
select is(pg_temp.adv(5), 'paused:targets_exhausted:-:-', 'a Role whose every company was dropped is');
select is(pg_temp.sw(5), 'paused:paused:-', 'the cron pauses it');
select is(pg_temp.pause_of(5), 'targets_exhausted:1', 'with the reason');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set status = 'queued',
  status_reason = null where role_id = %L$q$, pg_temp.tid(500)));
select is(pg_temp.adv(5), 'starting:-:targets_exhausted:threshold', 'a pin that requeues a company clears it');
select is(pg_temp.sw(5), 'started:waiting_for_cycle:targets_exhausted', 'and the cron starts the next cycle in the same visit');
select is(pg_temp.audits(5, 'autonomous_sourcing.unpaused'), 1, 'with one unpaused audit row');

select pg_temp.new_role(51);
select pg_temp.sw(51);
select pg_temp.prep_cycle(51, pg_temp.cyc(51));
select pg_temp.end_builds(51);
select pg_temp.end_cycle(51, 0);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set excluded = true,
  removed_at = pg_catalog.now(), removed_by_member_id = %L where role_id = %L$q$, pg_temp.tid(11), pg_temp.tid(5100)));
select is(pg_temp.adv(51), 'paused:targets_exhausted:-:-', 'a company a Member removed is not left to plan');

select pg_temp.new_role(52);
select pg_temp.sw(52);
select pg_temp.prep_cycle(52, pg_temp.cyc(52));
select pg_temp.end_builds(52);
select pg_temp.end_cycle(52, 0);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_companies set status = 'dropped',
  status_reason = 'low_approval' where role_id = %L$q$, pg_temp.tid(5200)));
select is(pg_temp.adv(52), 'paused:targets_exhausted:-:-', 'Role 52 is exhausted');
select pg_temp.x(pg_catalog.format($q$update app.role_brains set current_version_id = (select id from app.role_brain_versions
    where role_brain_id = role_brains.id and version_number = 2),
  latest_approved_version_id = (select id from app.role_brain_versions
    where role_brain_id = role_brains.id and version_number = 2) where role_id = %L$q$, pg_temp.tid(5200)));
select is(pg_temp.adv(52), 'starting:-:-:threshold',
  'a newly approved Role Brain version with a company no cycle has read is not exhausted, whatever was dropped');

-- ---------------------------------------------------------------------------
-- Role 6: the monthly cap
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select private.exa_variant_price_micro_usd('{"numResults": 5}'::pg_catalog.jsonb)::text$q$), '7000',
  'a lookup costs 7000 millionths of a dollar');
select pg_temp.new_role(6);
select pg_temp.sw(6);
select pg_temp.prep_cycle(6, pg_temp.cyc(6));
select pg_temp.end_builds(6);
select pg_temp.end_cycle(6, 0);
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_cycles set cost_micro_usd = 499993000 where id = %L', pg_temp.cyc(6)));
select is(pg_temp.adv(6), 'starting:-:-:threshold', 'a Role with room for exactly one more lookup under the $500 cap is not paused');
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_cycles set cost_micro_usd = 499993001 where id = %L', pg_temp.cyc(6)));
select is(pg_temp.adv(6), 'paused:monthly_cap_reached:-:-', 'a millionth of a dollar less room pauses it');
select is(pg_temp.sw(6), 'paused:paused:-', 'the cron pauses it');
select is(pg_temp.pause_of(6), 'monthly_cap_reached:1', 'with the reason');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set created_at = pg_catalog.now() - interval '40 days'
  where id = %L$q$, pg_temp.cyc(6)));
select is(pg_temp.adv(6), 'starting:-:monthly_cap_reached:switch_on', 'a new UTC month counts none of last month''s spend and clears the pause');

select pg_temp.new_role(61);
select pg_temp.sw(61);
select pg_temp.prep_cycle(61, pg_temp.cyc(61));
select pg_temp.end_builds(61);
select pg_temp.end_cycle(61, 0);
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_settings set monthly_cap_micro_usd = 1000 where role_id = %L', pg_temp.tid(6100)));
select is(pg_temp.sw(61), 'paused:paused:-', 'a cap lowered below what a lookup costs pauses the Role without an error');
select is(pg_temp.pause_of(61), 'monthly_cap_reached:1', 'with the reason');
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_settings set monthly_cap_micro_usd = null where role_id = %L', pg_temp.tid(6100)));
select is(pg_temp.adv(61), 'starting:-:monthly_cap_reached:threshold', 'a cap raised again clears it');

-- ---------------------------------------------------------------------------
-- Roles 7: the Role stops being active, or its Role Brain stops being approved
-- ---------------------------------------------------------------------------

select pg_temp.new_role(7);
select pg_temp.sw(7);
select pg_temp.prep_cycle(7, pg_temp.cyc(7));
select pg_temp.end_builds(7);
select pg_temp.end_cycle(7, 0);
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(700)));
select is(pg_temp.sw(7), 'paused:paused:-', 'an archived Role is paused');
select is(pg_temp.pause_of(7), 'role_inactive:1', 'as role_inactive');
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'active', archived_at = null where id = %L$q$, pg_temp.tid(700)));
select is(pg_temp.sw(7), 'started:waiting_for_cycle:role_inactive', 'an unarchived Role is cleared and starts its next cycle');
select is(pg_temp.pause_of(7), '-:2', 'with the lock version moved twice');

select pg_temp.x($q$select pg_temp.mk_role(71, 22)$q$);
select pg_temp.sw(71);
select pg_temp.prep_cycle(71, pg_temp.cyc(71));
select pg_temp.end_builds(71);
select pg_temp.end_cycle(71, 0);
select pg_temp.x(pg_catalog.format($q$update app.companies set status = 'archived', archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(22)));
select is(pg_temp.adv(71), 'paused:role_inactive:-:-', 'a Role of an archived Company is paused as role_inactive');
select pg_temp.x(pg_catalog.format($q$update app.companies set status = 'active', archived_at = null where id = %L$q$, pg_temp.tid(22)));
select is(pg_temp.adv(71), 'starting:-:-:threshold', 'and not once the Company is active again');

select pg_temp.new_role(72);
select pg_temp.sw(72);
select pg_temp.prep_cycle(72, pg_temp.cyc(72));
select pg_temp.end_builds(72);
select pg_temp.end_cycle(72, 0);
select pg_temp.x(pg_catalog.format($q$update app.role_brains set current_version_id = (select id from app.role_brain_versions
  where role_brain_id = role_brains.id and version_number = 2) where role_id = %L$q$, pg_temp.tid(7200)));
select is(pg_temp.sw(72), 'paused:paused:-', 'a Role whose Role Brain changed since its approval is paused');
select is(pg_temp.pause_of(72), 'role_brain_not_approved:1', 'as role_brain_not_approved');
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(7200)));
select is(pg_temp.adv(72), 'paused:role_inactive:-:-', 'when both hold, the Role being inactive is the reason, as it comes first');
select is(pg_temp.sw(72), 'paused:paused:-', 'the cron rewrites the pause');
select is(pg_temp.pause_of(72) || ':' || pg_temp.audits(72, 'autonomous_sourcing.paused')::text, 'role_inactive:2:2',
  'with a new lock version and a second audit row that names the reason it replaced');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(coalesce(audit_row.after_json ->> 'previousReason', 'none'), ',' order by
    coalesce(audit_row.after_json ->> 'previousReason', 'none'))
  from app.audit_events as audit_row
  where audit_row.action = 'autonomous_sourcing.paused' and audit_row.after_json ->> 'roleId' = %L$q$, pg_temp.tid(7200)::text)),
  'none,role_brain_not_approved', 'the first row has no previous reason and the second records the reason before it');

-- ---------------------------------------------------------------------------
-- Role 8: what the cron waits for, and that it writes no pause while it does
-- ---------------------------------------------------------------------------

select pg_temp.new_role(8);
select is(pg_temp.sw(8), 'started:waiting_for_cycle:-', 'Role 8 starts its first cycle');
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(800)));
select is(pg_temp.sw(8), 'waiting:waiting_for_cycle:-', 'an open cycle is waited for even when the Role is archived');
select is(pg_temp.pause_of(8) || ':' || pg_temp.audits(8, 'autonomous_sourcing.paused')::text, '-:0:0',
  'and no pause is written for it');

select pg_temp.new_role(81);
select pg_temp.sw(81);
select pg_temp.prep_cycle(81, pg_temp.cyc(81));
select pg_temp.end_cycle(81, 0);
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = %L$q$, pg_temp.tid(8100)));
select is(pg_temp.open_builds(81), 1, 'Role 81 holds an active target list build');
select is(pg_temp.sw(81), 'waiting:waiting_for_target_list_build:-', 'an active build is waited for even when the Role is archived');
select is(pg_temp.pause_of(81) || ':' || pg_temp.audits(81, 'autonomous_sourcing.paused')::text, '-:0:0', 'and no pause is written for it');
select pg_temp.end_builds(81);
select is(pg_temp.sw(81), 'paused:paused:-', 'once the build ends the archived Role is paused');

-- A first start the switch-on build could not make is made by the cron.
select pg_temp.new_role(82);
select pg_temp.x(pg_catalog.format($q$select 1 from private.queue_autonomous_sourcing_target_list_build(%L, 'switch_on', %L, pg_catalog.gen_random_uuid(), true)$q$,
  pg_temp.tid(8200), pg_temp.tid(11)));
select is(pg_temp.sw(82), 'waiting:waiting_for_target_list_build:-', 'Role 82''s switch-on build is still running, so the cron waits for it');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_target_list_builds set status = 'completed',
  completed_at = pg_catalog.now(), cycle_start_outcome = 'sourcing_search_active' where role_id = %L$q$, pg_temp.tid(8200)));
select is(pg_temp.adv(82), 'starting:-:-:switch_on', 'it ended and its cycle start was refused: nothing would retry it');
select is(pg_temp.sw(82), 'started:waiting_for_cycle:-', 'the cron starts the Role''s first cycle');
select is(pg_temp.q(pg_catalog.format('select trigger from app.autonomous_sourcing_cycles where role_id = %L', pg_temp.tid(8200))), 'switch_on',
  'with the switch_on trigger');

-- A normal sourcing search on the Role.
create function pg_temp.mk_search(p_role integer, p_status text) returns void language plpgsql as $function$
declare
  caller text := current_user;
  strategy_ref uuid := pg_catalog.gen_random_uuid();
  version_ref uuid := pg_catalog.gen_random_uuid();
  job_ref uuid := pg_catalog.gen_random_uuid();
  run_ref uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.strategies (id, role_id, title, current_version_id, latest_approved_version_id)
  values (strategy_ref, pg_temp.tid(p_role * 100), 'Advance strategy', version_ref, version_ref);
  insert into app.strategy_versions (id, strategy_id, version_number, source,
    role_brain_version_id, filters_json, filters_display_text, criteria_display_text,
    change_reason, created_by_member_id) values (version_ref, strategy_ref, 1,
    'human_edit', (select brain.latest_approved_version_id from app.role_brains as brain
    where brain.role_id = pg_temp.tid(p_role * 100)), '{"filters":[],"ranking":[],"sort":"stable"}',
    'No filters', 'No ranking criteria', 'PRO-649 synthetic', pg_temp.tid(11));
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id) values
    (job_ref, 'execute-sourcing-run-v1', 'bulk', 'sourcing_run', run_ref,
     'pending', 1, 'advance-search-job-' || p_role::text, '{}'::jsonb, pg_catalog.gen_random_uuid());
  insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source,
    strategy_version_id, role_brain_version_id, requested_batch_size, status,
    requested_by_member_id, job_run_id, correlation_id, cost_cap_micro_usd,
    query_variant_cap) values (run_ref, pg_temp.tid(p_role * 100), strategy_ref, 1,
    'exa_search', version_ref, (select brain.latest_approved_version_id
    from app.role_brains as brain where brain.role_id = pg_temp.tid(p_role * 100)), 100,
    p_status::app.run_status, pg_temp.tid(11), job_ref, pg_catalog.gen_random_uuid(), 1000000, 5);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.mk_search(integer, text) to public;
select pg_temp.new_role(83);
select pg_temp.sw(83);
select pg_temp.prep_cycle(83, pg_temp.cyc(83));
select pg_temp.end_builds(83);
select pg_temp.end_cycle(83, 0);
select pg_temp.mk_search(83, 'running');
select is(pg_temp.sw(83), 'waiting:waiting_for_sourcing_run:-', 'a normal search running on the Role is waited for');
select pg_temp.x(pg_catalog.format($q$update app.sourcing_runs set status = 'completed', completed_at = pg_catalog.now() where role_id = %L$q$, pg_temp.tid(8300)));
select is(pg_temp.sw(83), 'started:waiting_for_cycle:-', 'and when it ends the next visit opens the cycle');

-- A Role with no Company Brain version, and Roles that are off.
select pg_temp.x($q$select pg_temp.mk_role(84, 22)$q$);
select pg_temp.x(pg_catalog.format('update app.company_brains set current_version_id = null where id = %L', pg_temp.tid(42)));
select is(pg_temp.sw(84), 'waiting:company_brain_missing:-', 'a Role whose Company has no current Company Brain waits');
select pg_temp.x(pg_catalog.format('update app.company_brains set current_version_id = %L where id = %L', pg_temp.tid(52), pg_temp.tid(42)));
select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_settings set enabled = false where role_id = %L', pg_temp.tid(8400)));
select is(pg_temp.sw(84), 'not_enabled:not_enabled:-', 'a Role whose switch is off is left alone');
select is(pg_temp.adv(84), 'not_enabled:-:-:-', 'and has nothing to do');
select is(pg_temp.visit_text(pg_temp.wcall(pg_catalog.format('select * from private.advance_autonomous_sourcing_role(%L, %L)', pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()))), 'not_found:-:-', 'a Role that does not exist is not found');

-- ---------------------------------------------------------------------------
-- Resume
-- ---------------------------------------------------------------------------

create function pg_temp.resume(p_role integer, p_lock bigint, p_key uuid default pg_catalog.gen_random_uuid(),
  p_member integer default 11, p_auth integer default null) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_web;
  select to_jsonb(call_row) into r from private.resume_autonomous_sourcing(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100), p_lock, p_key,
    pg_catalog.gen_random_uuid()) as call_row;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
create function pg_temp.rtext(p_row jsonb) returns text language sql as $function$
  select (p_row ->> 'outcome') || ':' || coalesce(p_row ->> 'lock_version', '-') || ':' || (p_row ->> 'was_replayed')
$function$;
create function pg_temp.runnow(p_role integer, p_key uuid default pg_catalog.gen_random_uuid(),
  p_member integer default 11) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_web;
  select to_jsonb(call_row) into r from private.request_autonomous_sourcing_cycle_v2(pg_temp.tid(p_member),
    pg_temp.auth(p_member), pg_temp.tid(p_role * 100), p_key, pg_catalog.gen_random_uuid()) as call_row;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
create function pg_temp.rntext(p_row jsonb) returns text language sql as $function$
  select (p_row ->> 'outcome') || ':' || coalesce(p_row ->> 'decisions_since_cycle', '-') || ':'
    || coalesce(p_row ->> 'decision_batch_min', '-') || ':' || (p_row ->> 'was_replayed')
$function$;
create function pg_temp.override_of(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(setting_row.pause_override_reason, '-') || ':'
    || coalesce(setting_row.pause_override_cycle_number::text, '-') from app.autonomous_sourcing_settings as setting_row
    where setting_row.role_id = %L$q$, pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.rows_of(p_table text, p_role integer) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format('select count(*)::text from app.%I where %s', p_table,
    case p_table when 'outbox_events' then pg_catalog.format($c$payload_json ->> 'roleId' = %L$c$, pg_temp.tid(p_role * 100)::text)
      when 'idempotency_records' then pg_catalog.format($c$scope like %L$c$, '%' || pg_temp.tid(p_role * 100)::text)
      else pg_catalog.format('role_id = %L', pg_temp.tid(p_role * 100)) end))::integer
$function$;
grant execute on function pg_temp.resume(integer, bigint, uuid, integer, integer), pg_temp.rtext(jsonb),
  pg_temp.runnow(integer, uuid, integer), pg_temp.rntext(jsonb), pg_temp.override_of(integer),
  pg_temp.rows_of(text, integer) to public;

-- A full queue: Resume lifts it for the cycles already seen, and one more cycle is allowed.
select pg_temp.new_role(10);
select pg_temp.sw(10);
select pg_temp.prep_cycle(10, pg_temp.cyc(10));
select pg_temp.end_builds(10);
select pg_temp.bulk(10, 'q', 170, 0);
select pg_temp.end_cycle(10, 170);
select is(pg_temp.sw(10), 'paused:paused:-', 'Role 10 is paused with 170 results waiting');
select is(pg_temp.pause_of(10), 'queue_full:1', 'as queue_full');
select is(pg_temp.rtext(pg_temp.resume(10, 0)), 'state_conflict:1:false', 'a Resume that read the page before the pause is stale');
select is(pg_temp.override_of(10), '-:-', 'and changes nothing');
select pg_temp.keep('resume10', pg_catalog.gen_random_uuid()::text);
select is(pg_temp.rtext(pg_temp.resume(10, 1, pg_temp.kept('resume10')::uuid)), 'resumed:2:false', 'Resume with the current lock version lifts it');
select is(pg_temp.pause_of(10) || ':' || pg_temp.override_of(10), '-:2:queue_full:1',
  'the pause is gone and the override holds the reason and the cycle it saw');
select is(pg_temp.audits(10, 'autonomous_sourcing.resumed'), 1, 'one audit row records it');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name)
    from pg_catalog.jsonb_object_keys(audit_row.after_json) as key_row(key_name))
  || '|' || audit_row.actor_kind::text || '|' || (audit_row.member_id = %L)::text || '|' || (audit_row.after_json ->> 'overrideCycleNumber')
  from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.resumed' and audit_row.resource_id = %L$q$,
  pg_temp.tid(11), pg_temp.tid(1000))),
  'lockVersion,overrideCycleNumber,reason,roleId|member|true|1', 'it holds the Role, the reason and the cycle number, and names the Member');
select is(pg_temp.sw(10), 'waiting:waiting_for_decisions:-', 'the cron no longer pauses the Role for the cycle it has seen');
select is(pg_temp.sw(10), 'waiting:waiting_for_decisions:-', 'however often it visits');
select is(pg_temp.pause_of(10), '-:2', 'and writes nothing');
select is(pg_temp.rtext(pg_temp.resume(10, 2)), 'not_paused:2:false', 'a Role that is not paused cannot be resumed');
select is(pg_temp.rtext(pg_temp.resume(10, 1, pg_temp.kept('resume10')::uuid)), 'replayed:2:true', 'a repeat of the finished request is replayed');
select is(pg_temp.rtext(pg_temp.resume(10, 7, pg_temp.kept('resume10')::uuid)), 'idempotency_conflict:2:false', 'and the same key for another request is a conflict');
select pg_temp.reject_waiting(10, 10);
select is(pg_temp.rntext(pg_temp.runnow(10)), 'requested:10:10:false', 'ten decisions since the last cycle let a Member start the next one');
select is(pg_temp.q(pg_catalog.format('select trigger from app.autonomous_sourcing_cycles where id = %L', pg_temp.cyc(10))), 'manual',
  'it is a manual cycle');
select pg_temp.prep_cycle(10, pg_temp.cyc(10));
select pg_temp.end_cycle(10, 0);
select is(pg_temp.adv(10), 'paused:queue_full:-:-', 'the override covered one more cycle: once it ended the queue pauses the Role again');
select is(pg_temp.sw(10), 'paused:paused:-', 'the cron pauses it');
select is(pg_temp.pause_of(10), 'queue_full:3', 'with a newer lock version');
select is(pg_temp.rtext(pg_temp.resume(10, 1, pg_temp.kept('resume10')::uuid)), 'replayed:2:true',
  'the first Resume is still replayed after the state changed');

-- Low approval: Resume covers the two cycles it saw, and the pause needs two new ones.
select pg_temp.new_role(35);
select pg_temp.sw(35);
select pg_temp.prep_cycle(35, pg_temp.cyc(35));
select pg_temp.end_builds(35);
select pg_temp.bulk(35, 'a', 10, 10);
select pg_temp.end_cycle(35, 10);
select pg_temp.sw(35);
select pg_temp.prep_cycle(35, pg_temp.cyc(35));
select pg_temp.end_builds(35);
select pg_temp.bulk(35, 'b', 10, 10);
select pg_temp.end_cycle(35, 10);
select is(pg_temp.sw(35), 'paused:paused:-', 'Role 35 is paused for low approval');
select is(pg_temp.rtext(pg_temp.resume(35, 1)), 'resumed:2:false', 'Resume lifts it');
select is(pg_temp.override_of(35), 'low_approval:2', 'covering the two cycles it saw');
select is(pg_temp.sw(35), 'started:waiting_for_cycle:-', 'the cron starts the next cycle without pausing');
select pg_temp.prep_cycle(35, pg_temp.cyc(35));
select pg_temp.end_builds(35);
select pg_temp.bulk(35, 'c', 10, 10);
select pg_temp.end_cycle(35, 10);
select is(pg_temp.adv(35), 'starting:-:-:threshold', 'one new low cycle is not enough to pause it again');
select is(pg_temp.sw(35), 'started:waiting_for_cycle:-', 'the next one starts');
select pg_temp.prep_cycle(35, pg_temp.cyc(35));
select pg_temp.end_builds(35);
select pg_temp.bulk(35, 'd', 10, 10);
select pg_temp.end_cycle(35, 10);
select is(pg_temp.adv(35), 'paused:low_approval:-:-', 'two new low cycles pause it again');
select is(pg_temp.sw(35), 'paused:paused:-', 'the cron pauses it');
select is(pg_temp.pause_of(35), 'low_approval:3', 'with a newer lock version');

-- Turning the engine off lifts a Resume.
select is(pg_temp.override_of(35), 'low_approval:2', 'the override is still held');
select pg_temp.x($q$select 1$q$);
create function pg_temp.switch_off(p_role integer, p_lock bigint) returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.set_autonomous_sourcing(pg_temp.tid(11), pg_temp.auth(11),
    pg_temp.tid(p_role * 100), false, p_lock, pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome;
end
$function$;
grant execute on function pg_temp.switch_off(integer, bigint) to public;
select is(pg_temp.switch_off(35, 3), 'disabled', 'a Member switches the Role off');
select is(pg_temp.pause_of(35) || ':' || pg_temp.override_of(35), '-:4:-:-', 'the pause and the override are both gone');

-- What Resume refuses.
select is(pg_temp.rtext(pg_temp.resume(72, 2)), 'not_overridable:2:false', 'a pause for an inactive Role cannot be resumed');
select pg_temp.new_role(73);
select pg_temp.sw(73);
select pg_temp.prep_cycle(73, pg_temp.cyc(73));
select pg_temp.end_builds(73);
select pg_temp.end_cycle(73, 0);
select pg_temp.x(pg_catalog.format($q$update app.role_brains set current_version_id = (select id from app.role_brain_versions
  where role_brain_id = role_brains.id and version_number = 2) where role_id = %L$q$, pg_temp.tid(7300)));
select pg_temp.sw(73);
select is(pg_temp.pause_of(73), 'role_brain_not_approved:1', 'Role 73 is paused for its Role Brain');
select is(pg_temp.rtext(pg_temp.resume(73, 1)), 'not_overridable:1:false', 'which no Resume can lift');
select is(pg_temp.pause_of(73), 'role_brain_not_approved:1', 'and nothing changed');
select is(pg_temp.rtext(pg_temp.resume(84, 0)), 'not_enabled:0:false', 'a Role that is switched off cannot be resumed');
select is(pg_temp.rtext(pg_temp.resume(10, 3, pg_catalog.gen_random_uuid(), 12)), 'actor_forbidden:-:false', 'a revoked Member cannot resume');
select is(pg_temp.rtext(pg_temp.resume(10, null)), 'invalid_request:-:false', 'a missing lock version is invalid');
select is((pg_temp.resume(10, 3, pg_catalog.gen_random_uuid(), 11, 13) ->> 'outcome'), 'actor_forbidden', 'a Member pair that does not match is forbidden');
select is(pg_temp.rtext(pg_temp.resume(90, 0)), 'role_not_found:-:false', 'a Role that does not exist is not found');

-- ---------------------------------------------------------------------------
-- Run next cycle now
-- ---------------------------------------------------------------------------

select pg_temp.new_role(11);
select is(pg_temp.rntext(pg_temp.runnow(11)), 'requested:-:10:false', 'the first cycle since the switch needs no decisions');
select is(pg_temp.rows_of('autonomous_sourcing_cycles', 11), 1, 'and opens one cycle');

select pg_temp.new_role(12);
select pg_temp.sw(12);
select pg_temp.prep_cycle(12, pg_temp.cyc(12));
select pg_temp.end_builds(12);
select pg_temp.bulk(12, 'a', 9, 9);
select pg_temp.end_cycle(12, 9);
select pg_temp.keep('rows12', pg_temp.rows_of('autonomous_sourcing_cycles', 12)::text || ':' || pg_temp.rows_of('outbox_events', 12)::text
  || ':' || pg_temp.rows_of('idempotency_records', 12)::text);
select is(pg_temp.rntext(pg_temp.runnow(12)), 'too_few_decisions:9:10:false', 'nine decisions since the last cycle are one short of a batch');
select is(pg_temp.rows_of('autonomous_sourcing_cycles', 12)::text || ':' || pg_temp.rows_of('outbox_events', 12)::text
  || ':' || pg_temp.rows_of('idempotency_records', 12)::text, pg_temp.kept('rows12'),
  'and the refusal wrote no cycle, no outbox event and no idempotency record');
select pg_temp.bulk(12, 'b', 1, 1);
select pg_temp.keep('rn12', pg_catalog.gen_random_uuid()::text);
select is(pg_temp.rntext(pg_temp.runnow(12, pg_temp.kept('rn12')::uuid)), 'requested:10:10:false', 'ten are enough');
select is(pg_temp.ncyc(12), 2, 'and a cycle opens');
select is(pg_temp.rntext(pg_temp.runnow(12, pg_temp.kept('rn12')::uuid)), 'replayed:-:10:true',
  'a repeat after the counts changed and a cycle is open is still answered as replayed');
select is(pg_temp.ncyc(12), 2, 'and opens nothing');
select is((pg_temp.runnow(12) ->> 'outcome'), 'cycle_active', 'another request while the cycle runs is refused by the start gate, ahead of the decisions');
select pg_temp.end_cycle(12, 0);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set created_at = pg_catalog.now() + interval '1 hour'
  where id = %L$q$, pg_temp.cyc(12)));
select is(pg_temp.rntext(pg_temp.runnow(12)), 'too_few_decisions:0:10:false', 'decisions made before the newest cycle began do not count');

select is((pg_temp.runnow(10) ->> 'outcome'), 'paused', 'a paused Role is refused as paused');
select is((pg_temp.runnow(35) ->> 'outcome'), 'not_enabled', 'a Role that is switched off is refused as not enabled');
select is((pg_temp.runnow(12, pg_catalog.gen_random_uuid(), 12) ->> 'outcome'), 'actor_forbidden', 'a revoked Member is forbidden');
select is((pg_temp.runnow(90) ->> 'outcome'), 'role_not_found', 'a Role that does not exist is not found');

-- ---------------------------------------------------------------------------
-- The doors' callers, input and the Role page read
-- ---------------------------------------------------------------------------

set local role provena_web;
select throws_ok($q$select * from private.advance_autonomous_sourcing_role('00000000-0000-4000-8000-000000337100'::uuid, '00000000-0000-4000-8000-000000337999'::uuid)$q$,
  '42501', null, 'the web runtime cannot visit a Role');
select throws_ok($q$select * from private.list_autonomous_sourcing_roles_to_advance(10)$q$,
  '42501', null, 'nor list the Roles the cron visits');
select throws_ok($q$select * from private.autonomous_sourcing_advance_state('00000000-0000-4000-8000-000000337100'::uuid)$q$,
  '42501', null, 'nor read the state helper');
reset role;
set local role provena_worker;
select throws_ok($q$select * from private.resume_autonomous_sourcing('00000000-0000-4000-8000-000000337011'::uuid, '00000000-0000-4000-8000-000000033701'::uuid, '00000000-0000-4000-8000-000000337100'::uuid, 0, '00000000-0000-4000-8000-000000337999'::uuid, '00000000-0000-4000-8000-000000337998'::uuid)$q$,
  '42501', null, 'the worker runtime cannot resume a Role');
select throws_ok($q$select * from private.request_autonomous_sourcing_cycle_v2('00000000-0000-4000-8000-000000337011'::uuid, '00000000-0000-4000-8000-000000033701'::uuid, '00000000-0000-4000-8000-000000337100'::uuid, '00000000-0000-4000-8000-000000337999'::uuid, '00000000-0000-4000-8000-000000337998'::uuid)$q$,
  '42501', null, 'nor request a cycle for a Member');
select throws_ok($q$select * from private.load_autonomous_sourcing_advance('00000000-0000-4000-8000-000000337011'::uuid, '00000000-0000-4000-8000-000000033701'::uuid, '00000000-0000-4000-8000-000000337100'::uuid)$q$,
  '42501', null, 'nor read the Role page');
select throws_ok($q$select * from private.advance_autonomous_sourcing_role(null, '00000000-0000-4000-8000-000000337999'::uuid)$q$,
  '22023', null, 'a visit without a Role is invalid input');
select throws_ok($q$select * from private.advance_autonomous_sourcing_role('00000000-0000-4000-8000-000000337100'::uuid, null)$q$,
  '22023', null, 'and so is one without a correlation id');
select throws_ok($q$select * from private.list_autonomous_sourcing_roles_to_advance(0)$q$,
  '22023', null, 'a list of no Roles is invalid input');
select throws_ok($q$select * from private.list_autonomous_sourcing_roles_to_advance(null)$q$,
  '22023', null, 'and so is a list with no limit');
reset role;

select is((select pg_catalog.string_agg(listed.entry ->> 'role_id', ',' order by listed.position)
    from pg_catalog.jsonb_array_elements(pg_temp.wrows('select * from private.list_autonomous_sourcing_roles_to_advance(500)'))
      with ordinality as listed(entry, position)),
  pg_temp.q($q$select pg_catalog.string_agg(setting_row.role_id::text, ',' order by setting_row.role_id)
    from app.autonomous_sourcing_settings as setting_row where setting_row.enabled$q$),
  'the list is the switched-on Roles in id order');
select is(pg_catalog.jsonb_array_length(pg_temp.wrows('select * from private.list_autonomous_sourcing_roles_to_advance(2)')), 2,
  'and a small limit cuts it');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_settings where role_id = %L and enabled$q$, pg_temp.tid(8400))), '0',
  'a Role that is switched off is not on it');

-- The Role page's read.
create function pg_temp.page(p_role integer, p_member integer default 11, p_auth integer default null)
returns jsonb language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_advance(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  return pg_catalog.jsonb_build_object('outcome', r.outcome, 'json', r.advance_json);
end
$function$;
grant execute on function pg_temp.page(integer, integer, integer) to public;
select is((pg_temp.page(10) -> 'json'), pg_catalog.jsonb_build_object(
    'enabled', true, 'lockVersion', 3, 'pauseReason', 'queue_full',
    'pausedAt', pg_catalog.now(), 'overridable', true, 'state', 'paused',
    'undecidedTotal', 160, 'queueLimit', 150,
    'latestCycle', pg_catalog.jsonb_build_object('cycleNumber', 2, 'waiting', 0, 'decided', 0, 'requiredPercent', 80),
    'decisionsSinceCycle', 10, 'decisionBatchMin', 10, 'runNowBlocker', 'paused',
    'monthResetsAt', pg_catalog.timezone('UTC', pg_catalog.date_trunc('month', pg_catalog.timezone('UTC', pg_catalog.now())) + interval '1 month')),
  'the page of a paused Role says why, what Resume can do, how full the queue is and when the month resets');
select is((select pg_catalog.string_agg(key_row.key_name, ',' order by key_row.key_name collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(pg_temp.page(10) -> 'json') as key_row(key_name)),
  'decisionBatchMin,decisionsSinceCycle,enabled,latestCycle,lockVersion,monthResetsAt,overridable,pauseReason,pausedAt,queueLimit,runNowBlocker,state,undecidedTotal',
  'the read has exactly these keys');
select is((pg_temp.page(73) -> 'json' ->> 'overridable'), 'false', 'a pause Resume cannot lift is not overridable');
select is((pg_temp.page(84) -> 'json'), pg_catalog.jsonb_build_object(
    'enabled', false, 'lockVersion', 0, 'pauseReason', null, 'pausedAt', null, 'overridable', false,
    'state', 'not_enabled', 'undecidedTotal', 0, 'queueLimit', 150, 'latestCycle', null,
    'decisionsSinceCycle', null, 'decisionBatchMin', 10, 'runNowBlocker', 'not_enabled',
    'monthResetsAt', pg_catalog.timezone('UTC', pg_catalog.date_trunc('month', pg_catalog.timezone('UTC', pg_catalog.now())) + interval '1 month')),
  'the page of a Role that is switched off has no pause and nothing waiting');
select is((pg_temp.page(1) -> 'json' ->> 'state'), 'waiting_for_cycle', 'a Role with a cycle open reads as waiting for it');
select is((pg_temp.page(12) -> 'json' ->> 'runNowBlocker'), 'too_few_decisions', 'and a Role that has too few decisions says so');
select is(pg_temp.page(10, 12) ->> 'outcome', 'actor_forbidden', 'a revoked Member cannot read it');
select is(pg_temp.page(10, 11, 13) ->> 'outcome', 'actor_forbidden', 'nor can a mismatched pair');
select is(pg_temp.page(90) ->> 'outcome', 'role_not_found', 'a Role that does not exist is not found');

-- ---------------------------------------------------------------------------
-- The seniority band: a Role whose approved Role Brain version has none waits for one
-- ---------------------------------------------------------------------------

-- A new version of the Role's Role Brain with the same items and the given band (none when
-- null), current and approved, as an edit followed by an approval leaves it.
create function pg_temp.set_band(p_role integer, p_band jsonb) returns void
language plpgsql as $function$
declare
  caller text := current_user;
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.role_brain_versions (id, role_brain_id, version_number, parent_version_id,
    source, schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  select new_version_id, brain_row.id,
    (select pg_catalog.max(any_version.version_number) + 1
      from app.role_brain_versions as any_version where any_version.role_brain_id = brain_row.id),
    brain_row.latest_approved_version_id, 'human_edit', 1,
    'band-fixture-' || new_version_id::text, '{}'::jsonb, pg_temp.tid(11), p_band
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind, created_by_member_id)
  select new_version_id, item_row.stable_key, item_row.section, item_row.display_text,
    item_row.ordinal, item_row.origin_kind, item_row.created_by_member_id
  from app.role_brains as brain_row
  join app.role_brain_items as item_row
    on item_row.role_brain_version_id = brain_row.latest_approved_version_id
  where brain_row.role_id = pg_temp.tid(p_role * 100);
  update app.role_brains set current_version_id = new_version_id,
    latest_approved_version_id = new_version_id
  where role_id = pg_temp.tid(p_role * 100);
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
grant execute on function pg_temp.set_band(integer, jsonb) to public;

-- The doors a deployed build calls keep their names and read the band wait as a missing Company Brain; the
-- doors the new build calls answer it as it is.
create function pg_temp.sw2(p_role integer) returns text language sql as $function$
  select pg_temp.visit_text(pg_temp.wcall(pg_catalog.format(
    'select * from private.advance_autonomous_sourcing_role_v2(%L, %L)',
    pg_temp.tid(p_role * 100), pg_catalog.gen_random_uuid())))
$function$;
create function pg_temp.page2(p_role integer) returns jsonb language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_advance_v2(pg_temp.tid(11),
    pg_temp.auth(11), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  return r.advance_json;
end
$function$;
create function pg_temp.runnow3(p_role integer) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_web;
  select to_jsonb(call_row) into r from private.request_autonomous_sourcing_cycle_v3(pg_temp.tid(11),
    pg_temp.auth(11), pg_temp.tid(p_role * 100), pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid()) as call_row;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
grant execute on function pg_temp.sw2(integer), pg_temp.page2(integer), pg_temp.runnow3(integer) to public;

select pg_temp.new_role(93);
select pg_temp.set_band(93, null);
select is(pg_temp.adv(93), 'seniority_band_missing:-:-:-',
  'a Role whose approved Role Brain has no band waits for one instead of starting');
select is(pg_temp.sw2(93), 'waiting:seniority_band_missing:-',
  'the cron visits it, says what it waits for and starts nothing');
select is(pg_temp.sw(93), 'waiting:company_brain_missing:-',
  'and a deployed worker is told the nearest wait it knows');
select is(pg_temp.ncyc(93), 0, 'so no cycle was opened');
select is((pg_temp.page2(93) ->> 'state') || ':' || (pg_temp.page2(93) ->> 'runNowBlocker'),
  'seniority_band_missing:seniority_band_missing',
  'the Role page says what the engine waits for and why Run next cycle now is refused');
select is((pg_temp.page(93) -> 'json' ->> 'state') || ':' || (pg_temp.page(93) -> 'json' ->> 'runNowBlocker'),
  'company_brain_missing:company_brain_missing',
  'and a deployed build reads both as a missing Company Brain');
select is(pg_temp.rntext(pg_temp.runnow3(93)), 'seniority_band_missing:-:10:false',
  'Run next cycle now is refused for it, with nothing written');
select is(pg_temp.rntext(pg_temp.runnow(93)), 'company_brain_missing:-:10:false',
  'and a deployed build reads the refusal as a missing Company Brain');
select is(pg_temp.ncyc(93), 0, 'and still no cycle exists');
select pg_temp.set_band(93, '{"levelMin": "mid", "levelMax": "senior", "yearsMin": 3, "yearsMax": 10}'::jsonb);
select is(pg_temp.adv(93), 'starting:-:-:switch_on', 'once an approved version has a band the first cycle is due');
select is(pg_temp.sw(93), 'started:waiting_for_cycle:-', 'and the next visit opens it');

-- A band cleared after the engine has run stops the next cycle, not the one in flight.
select pg_temp.new_role(94);
select pg_temp.sw(94);
select pg_temp.set_band(94, null);
select is(pg_temp.adv(94), 'waiting_for_cycle:-:-:-',
  'a cycle already in flight is waited for whatever its Role Brain version has');
select pg_temp.prep_cycle(94, pg_temp.cyc(94));
select pg_temp.end_builds(94);
select pg_temp.end_cycle(94, 0);
select is(pg_temp.adv(94), 'seniority_band_missing:-:-:-',
  'once it has ended the next cycle waits for a band, though the last one is decided');
select is(pg_temp.sw2(94), 'waiting:seniority_band_missing:-', 'the cron does not start it');
select is(pg_temp.ncyc(94), 1, 'and no second cycle exists');
select pg_temp.set_band(94, '{"levelMin": "senior", "levelMax": "lead", "yearsMin": 6, "yearsMax": 15}'::jsonb);
select is(pg_temp.adv(94), 'starting:-:-:threshold', 'a new approved version with a band lets it go on');

-- A pause condition still comes before the wait.
select pg_temp.new_role(95);
select pg_temp.set_band(95, null);
select pg_temp.x(pg_catalog.format($q$update app.role_brains set latest_approved_version_id =
  (select version_row.id from app.role_brain_versions as version_row
    where version_row.role_brain_id = role_brains.id and version_row.version_number = 1)
  where role_id = %L$q$, pg_temp.tid(9500)));
select is(pg_temp.adv(95), 'paused:role_brain_not_approved:-:-',
  'a Role Brain that is not approved is a pause, which comes before the wait for a band');

-- ---------------------------------------------------------------------------
-- The learning agent
-- ---------------------------------------------------------------------------

create function pg_temp.prompt_active(p_active boolean) returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
  update app.ai_prompt_versions set activated_at = case when p_active then pg_catalog.now() end
  where capability = 'autonomous_sourcing_learning' and version_number = 1;
  alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
create function pg_temp.w_enqueue() returns jsonb language sql as $function$
  select pg_temp.wrows(pg_catalog.format(
    'select * from private.enqueue_due_autonomous_sourcing_learning_runs(100, %L)',
    '00000000-0000-4000-8000-000000337999'))
$function$;
create function pg_temp.w_claim(p_run uuid) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.claim_autonomous_sourcing_learning_run(%L)', p_run))
$function$;
create function pg_temp.w_begin(p_run uuid, p_token uuid) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.begin_autonomous_sourcing_learning_attempt(%L, %L)', p_run, p_token))
$function$;
create function pg_temp.w_fail(p_run uuid, p_token uuid, p_code text) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.fail_autonomous_sourcing_learning_run(%L, %L, %L)', p_run, p_token, p_code))
$function$;
create function pg_temp.run_status(p_role integer) returns text language sql as $function$
  select coalesce(pg_temp.q(pg_catalog.format($q$select run_row.status || ':' || coalesce(run_row.trigger_kind, '-')
    from app.autonomous_sourcing_learning_runs as run_row where run_row.role_id = %L
    order by run_row.created_at desc, run_row.id desc limit 1$q$, pg_temp.tid(p_role * 100))), 'none')
$function$;
grant execute on function pg_temp.prompt_active(boolean), pg_temp.w_enqueue(), pg_temp.w_claim(uuid),
  pg_temp.w_begin(uuid, uuid), pg_temp.w_fail(uuid, uuid, text), pg_temp.run_status(integer) to public;

-- The learning trigger still reads a cycle that is 80 percent decided, through the replaced share helper.
select pg_temp.new_role(13);
select pg_temp.sw(13);
select pg_temp.prep_cycle(13, pg_temp.cyc(13));
select pg_temp.end_builds(13);
select pg_temp.bulk(13, 'e', 5, 4);
select pg_temp.end_cycle(13, 5);
select pg_temp.new_role(14);
select pg_temp.sw(14);
select pg_temp.prep_cycle(14, pg_temp.cyc(14));
select pg_temp.end_builds(14);
select pg_temp.bulk(14, 'e', 5, 3);
select pg_temp.end_cycle(14, 5);
select is(pg_temp.q(pg_catalog.format($q$select shown_count::text || ':' || decided_count::text
  from private.autonomous_sourcing_cycle_decided_share(%L)$q$, pg_temp.cyc(13))), '5:4', 'the share helper reports 5 shown and 4 decided');
select is(pg_temp.q(pg_catalog.format($q$select shown_count::text || ':' || decided_count::text
  from private.autonomous_sourcing_cycle_decided_share(%L)$q$, pg_catalog.gen_random_uuid())), '0:0', 'and nothing for a cycle that does not exist');
select pg_temp.prompt_active(true);
select pg_temp.keep('queued', pg_temp.w_enqueue()::text);
select is(pg_temp.run_status(13), 'queued:cycle_decided', 'four of five decided queues a learning run with fewer new decisions than a batch');
select is(pg_temp.run_status(14), 'none', 'and three of five does not');

-- A learning run in flight holds the next cycle back, and a failed one does not.
select pg_temp.new_role(15);
select pg_temp.sw(15);
select pg_temp.prep_cycle(15, pg_temp.cyc(15));
select pg_temp.end_builds(15);
select pg_temp.bulk(15, 'l', 100, 80);
select pg_temp.end_cycle(15, 100);
select is(pg_temp.adv(15), 'starting:-:-:threshold', 'Role 15 would start its next cycle');
select pg_temp.keep('queued15', pg_temp.w_enqueue()::text);
select is(pg_temp.run_status(15), 'queued:decision_batch', 'the cron queued a learning run for its decisions');
select is(pg_temp.adv(15), 'waiting_for_learning:-:-:-', 'which the next cycle waits for, so it reads what the run learns');
select is(pg_temp.sw(15), 'waiting:waiting_for_learning:-', 'the cron waits');
select is(pg_temp.ncyc(15), 1, 'and opens nothing');
select is(pg_temp.rntext(pg_temp.runnow(15)), 'waiting_for_learning:80:10:false', 'Run next cycle now is refused while the run is in flight');
select is(pg_temp.rows_of('autonomous_sourcing_cycles', 15), 1, 'and writes nothing');
select pg_temp.keep('run15', (select queued.entry ->> 'run_id' from pg_catalog.jsonb_array_elements(pg_temp.kept('queued15')::jsonb) as queued(entry)
  where queued.entry ->> 'role_id' = pg_temp.tid(1500)::text));
select pg_temp.keep('claim15', pg_temp.w_claim(pg_temp.kept('run15')::uuid)::text);
select is(pg_temp.w_begin(pg_temp.kept('run15')::uuid, (pg_temp.kept('claim15')::jsonb ->> 'claim_token')::uuid) ->> 'outcome', 'admitted',
  'the worker begins the run');
select is(pg_temp.run_status(15), 'drafting:decision_batch', 'it is drafting');
select is(pg_temp.sw(15), 'waiting:waiting_for_learning:-', 'a drafting run is waited for too');
select is(pg_temp.w_fail(pg_temp.kept('run15')::uuid, (pg_temp.kept('claim15')::jsonb ->> 'claim_token')::uuid, 'monthly_cap_reached') ->> 'outcome', 'failed',
  'the run fails');
select is(pg_temp.run_status(15), 'failed:decision_batch', 'and ends failed');
select is(pg_temp.adv(15), 'starting:-:-:threshold', 'a failed run does not hold the next cycle back');
select is(pg_temp.sw(15), 'started:waiting_for_cycle:-', 'the cron opens it on the learnings it has');
select pg_temp.prompt_active(false);

-- A new policy version is read as it is, not from the first one.
select pg_temp.new_role(16);
select pg_temp.sw(16);
select pg_temp.prep_cycle(16, pg_temp.cyc(16));
select pg_temp.end_builds(16);
select pg_temp.bulk(16, 'p', 100, 60);
select pg_temp.end_cycle(16, 100);
select is(pg_temp.adv(16), 'waiting_for_decisions:-:-:-', 'at 60 percent decided the first policy version waits');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (id, version_number,
    base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
  select %L, 2, 1, private.autonomous_sourcing_policy_settings(seed_row) || '{"cycle_decided_percent": 50}'::jsonb,
    array['cycle_decided_percent'], 'PRO-649 synthetic', %L
  from app.autonomous_sourcing_policy_versions as seed_row where seed_row.version_number = 1$q$,
  pg_temp.tid(9001), pg_temp.tid(11)));
select is(pg_temp.adv(16), 'starting:-:-:threshold', 'a second version, written as an operator change, that asks for 50 percent starts it');
select is(pg_temp.q(pg_catalog.format($q$select pause_queue_undecided_max::text || ':' || pause_low_approval_max_percent::text || ':'
  || pause_low_approval_min_decisions::text from app.autonomous_sourcing_policy_versions where id = %L$q$, pg_temp.tid(9001))),
  '150:5:10', 'which carries the seeded value of every column the change did not name');

-- The low approval pause counts as many cycles as the policy in force says, not two. Version 2 above
-- counts two; a third version counts one, and a fourth counts three. Each is an operator change, so its
-- version row is written by the mirror and carries every other value of the one before.
select pg_temp.new_role(90);
select pg_temp.sw(90);
select pg_temp.prep_cycle(90, pg_temp.cyc(90));
select pg_temp.end_builds(90);
select pg_temp.bulk(90, 'a', 10, 10);
select pg_temp.end_cycle(90, 10);
select is(pg_temp.adv(90), 'starting:-:-:threshold',
  'one low cycle does not pause a Role while the policy counts two');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (id, version_number,
    base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
  select %L, 3, 2, private.autonomous_sourcing_policy_settings(base_row) || '{"low_approval_cycle_count": 1}'::jsonb,
    array['low_approval_cycle_count'], 'PRO-659 synthetic', %L
  from app.autonomous_sourcing_policy_versions as base_row where base_row.version_number = 2$q$,
  pg_temp.tid(9002), pg_temp.tid(11)));
select is(pg_temp.adv(90), 'paused:low_approval:-:-',
  'a version that counts one cycle pauses the same Role on that cycle');
select is(pg_temp.sw(90), 'paused:paused:-', 'the cron pauses it');
select is(pg_temp.pause_of(90), 'low_approval:1', 'and stores the reason');
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (id, version_number,
    base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
  select %L, 4, 3, private.autonomous_sourcing_policy_settings(base_row) || '{"low_approval_cycle_count": 3}'::jsonb,
    array['low_approval_cycle_count'], 'PRO-659 synthetic', %L
  from app.autonomous_sourcing_policy_versions as base_row where base_row.version_number = 3$q$,
  pg_temp.tid(9003), pg_temp.tid(11)));
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(policy_row.version_number::text || ':'
    || policy_row.low_approval_cycle_count::text, ',' order by policy_row.version_number)
  from app.autonomous_sourcing_policy_versions as policy_row$q$)), '1:2,2:2,3:1,4:3',
  'the versions count two, two, one and three');
select is(pg_temp.adv(90), 'starting:-:low_approval:threshold',
  'a version that counts three clears the pause of the Role that one low cycle paused');
select pg_temp.new_role(91);
select pg_temp.sw(91);
select pg_temp.prep_cycle(91, pg_temp.cyc(91));
select pg_temp.end_builds(91);
select pg_temp.bulk(91, 'a', 10, 10);
select pg_temp.end_cycle(91, 10);
select pg_temp.sw(91);
select pg_temp.prep_cycle(91, pg_temp.cyc(91));
select pg_temp.end_builds(91);
select pg_temp.bulk(91, 'b', 10, 10);
select pg_temp.end_cycle(91, 10);
select is(pg_temp.adv(91), 'starting:-:-:threshold',
  'two low cycles do not pause a Role while the policy counts three');
select is(pg_temp.sw(91), 'started:waiting_for_cycle:-', 'the next cycle starts');
select pg_temp.prep_cycle(91, pg_temp.cyc(91));
select pg_temp.end_builds(91);
select pg_temp.bulk(91, 'c', 10, 10);
select pg_temp.end_cycle(91, 10);
select is(pg_temp.adv(91), 'paused:low_approval:-:-', 'the third low cycle does');
select is(pg_temp.sw(91), 'paused:paused:-', 'the cron pauses it');
select is(pg_temp.pause_of(91), 'low_approval:1', 'and stores the reason');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_policy_versions
    where low_approval_cycle_count not between 1 and 10$q$), '0',
  'every version holds a count the column''s check allows');

-- The largest count, through the real advance state: a fifth version counts ten, and a Role that has ended
-- nine low cycles in a row is not paused, and one that has ended ten is.
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_policy_changes (id, version_number,
    base_version_number, settings_json, changed_keys, change_reason, actor_member_id)
  select %L, 5, 4, private.autonomous_sourcing_policy_settings(base_row) || '{"low_approval_cycle_count": 10}'::jsonb,
    array['low_approval_cycle_count'], 'PRO-659 synthetic', %L
  from app.autonomous_sourcing_policy_versions as base_row where base_row.version_number = 4$q$,
  pg_temp.tid(9004), pg_temp.tid(11)));
create function pg_temp.low_cycle(p_role integer, p_label text) returns void language plpgsql as $function$
begin
  perform pg_temp.sw(p_role);
  perform pg_temp.prep_cycle(p_role, pg_temp.cyc(p_role));
  perform pg_temp.end_builds(p_role);
  perform pg_temp.bulk(p_role, p_label, 10, 10);
  perform pg_temp.end_cycle(p_role, 10);
end
$function$;
grant execute on function pg_temp.low_cycle(integer, text) to public;
select pg_temp.new_role(92);
select pg_temp.low_cycle(92, 'c' || n::text) from pg_catalog.generate_series(1, 9) as series(n);
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles
    where role_id = '00000000-0000-4000-8000-000003379200' and status = 'completed'$q$), '9',
  'the Role has ended nine low cycles');
select is(pg_temp.adv(92), 'starting:-:-:threshold', 'nine low cycles do not pause a Role while the policy counts ten');
select pg_temp.low_cycle(92, 'c10');
select is(pg_temp.adv(92), 'paused:low_approval:-:-', 'the tenth does');

select * from finish();
rollback;
