-- PRO-636. The review of the autonomous sourcing queue: a Member sees the Role's
-- judged results strong first, approves one into the Ready pool in a single
-- transaction that rechecks the do-not-contact list and the pipeline, or rejects
-- it with a reason. A decision is never edited, an approval sends nothing, and an
-- autonomously approved candidate publishes like any other.
begin;
select plan(243);

create temporary table review_doors (signature text primary key, runtime_role text) on commit drop;
insert into review_doors (signature, runtime_role) values
  ('private.load_autonomous_sourcing_review_queue(uuid, uuid, uuid)', 'provena_web'),
  ('private.load_autonomous_sourcing_result_profile(uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.record_autonomous_sourcing_result_shown(uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.approve_autonomous_sourcing_result(uuid, uuid, uuid, uuid, uuid, text[], text, integer, uuid, uuid)', 'provena_web'),
  ('private.reject_autonomous_sourcing_result(uuid, uuid, uuid, uuid, text[], text, integer, uuid, uuid)', 'provena_web'),
  ('private.autonomous_sourcing_review_picks_valid(text, text[])', null),
  ('private.autonomous_sourcing_result_reviewable(text, boolean)', null);
grant select on review_doors to public;

select has_function('private', 'load_autonomous_sourcing_review_queue',
  array['uuid', 'uuid', 'uuid'], 'the queue read exists');
select has_function('private', 'load_autonomous_sourcing_result_profile',
  array['uuid', 'uuid', 'uuid', 'uuid'], 'the profile read exists');
select has_function('private', 'record_autonomous_sourcing_result_shown',
  array['uuid', 'uuid', 'uuid', 'uuid'], 'the shown door exists');
select has_function('private', 'approve_autonomous_sourcing_result',
  array['uuid', 'uuid', 'uuid', 'uuid', 'uuid', 'text[]', 'text', 'integer', 'uuid', 'uuid'],
  'the approve door exists');
select has_function('private', 'reject_autonomous_sourcing_result',
  array['uuid', 'uuid', 'uuid', 'uuid', 'text[]', 'text', 'integer', 'uuid', 'uuid'],
  'the reject door exists');
select has_function('private', 'autonomous_sourcing_review_picks_valid',
  array['text', 'text[]'], 'the quick pick helper exists');
select has_function('private', 'autonomous_sourcing_result_reviewable',
  array['text', 'boolean'], 'the reviewable helper exists');

select is((select pg_catalog.count(*)::integer
  from review_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the five doors run only as the web runtime and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  cross join (values ('app.autonomous_sourcing_review_decisions'),
    ('app.autonomous_sourcing_results'), ('app.autonomous_sourcing_judgements'),
    ('app.candidacies')) as relation(name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, relation.name, privilege.privilege_name)),
  0, 'the runtimes hold no privilege on the decision, result, judgement and candidacy tables');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in (
      'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass,
      'app.autonomous_sourcing_results'::pg_catalog.regclass,
      'app.candidacies'::pg_catalog.regclass)
    and pg_catalog.char_length(constraint_row.conname) >= 63),
  0, 'no constraint name of the three tables was cut at 63 characters');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  where relation.relnamespace = 'app'::pg_catalog.regnamespace
    and relation.relname like 'autonomous\_sourcing\_review%'
    and pg_catalog.char_length(relation.relname) >= 63),
  0, 'no relation name of the review decisions was cut at 63 characters');

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000031801'),
  ('00000000-0000-4000-8000-000000031802'),
  ('00000000-0000-4000-8000-000000031803');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000318' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer) to public;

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

select ok(pg_temp.q($q$select (exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261120060438'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null))::text$q$)::boolean,
  'the revision row keeps the ledger floor because the change is additive');

-- The candidacy origin: a defaulted, checked column.
select has_column('app', 'candidacies', 'origin', 'a candidacy records how it entered the pipeline');
select col_not_null('app', 'candidacies', 'origin', 'the origin is never null');
select col_default_is('app', 'candidacies', 'origin', 'sourcing'::text,
  'the origin defaults to sourcing');
select is(pg_temp.q($q$select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'candidacies_origin_check'$q$),
  'CHECK ((origin = ANY (ARRAY[''sourcing''::text, ''autonomous_sourcing''::text])))',
  'the origin is sourcing or autonomous_sourcing');

-- ---------------------------------------------------------------------------
-- Fixtures: Companies, Members, Roles with an approved Role Brain.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000031801',
   'review-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000031802',
   'review-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000031803',
   'review-second@example.test', null, 'active', null);
-- A cycle needs the client's own stage and the stage rule reads the size of every company it plans, so each
-- Company gets a stage and each target company a smaller one, whichever way it is inserted.
create function pg_temp.seed_client_stage() returns trigger language plpgsql
as $function$
begin
  insert into app.client_company_stages (company_id, headcount, source)
  values (new.id, 50, 'provider')
  on conflict do nothing;
  return new;
end
$function$;
create trigger seed_client_stage after insert on app.companies
  for each row execute function pg_temp.seed_client_stage();
create function pg_temp.seed_target_stage() returns trigger language plpgsql
as $function$
begin
  if new.provider_company_id is not null then
    insert into app.autonomous_sourcing_company_stages (
      provider_company_id, lookup_status, headcount, facts_observed_at)
    values (new.provider_company_id, 'found', 10, pg_catalog.now())
    on conflict do nothing;
  end if;
  return new;
end
$function$;
create trigger seed_target_stage
  after insert or update of provider_company_id on app.autonomous_sourcing_target_companies
  for each row execute function pg_temp.seed_target_stage();
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Review Alpha', 'review-alpha', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Review Other', 'review-other', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21)),
  (pg_temp.tid(42), pg_temp.tid(22));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'review-fixture', '{}'::jsonb,
   pg_temp.tid(11)),
  (pg_temp.tid(52), pg_temp.tid(42), 1, 'human_edit', 1, 'review-fixture-22', '{}'::jsonb,
   pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
update app.company_brains set current_version_id = pg_temp.tid(52) where id = pg_temp.tid(42);

-- A Role whose approved Role Brain (version 1) holds two must-haves and an
-- anti-pattern, beside a newer draft (version 2) with other text.
create function pg_temp.mk_role(p_n integer, p_company integer default 21)
returns void language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_catalog.gen_random_uuid();
  draft_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at,
    created_by_member_id)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(p_company), 'Review Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source,
    schema_version, content_checksum, section_coverage_json, created_by_member_id,
    seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'review-v1-' || p_n::text,
    '{}'::jsonb, pg_temp.tid(11),
    '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb),
    (draft_id, new_brain_id, 2, 'human_edit', 1, 'review-v2-' || p_n::text,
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
select pg_temp.mk_role(n) from pg_catalog.generate_series(1, 12) as role_number(n);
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

-- A cycle the way production gets one up to its judge stage: the Member requests it,
-- the worker's target stage claims it, the first company is identified and has a
-- persona and a planned search, and the claim is released.
create function pg_temp.mk_cycle(p_role integer) returns uuid language plpgsql as $function$
declare
  caller text := current_user;
  requested record;
  claimed record;
  target_id uuid;
  version_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_web;
  select * into requested from private.request_autonomous_sourcing_cycle(
    pg_temp.tid(11), '00000000-0000-4000-8000-000000031801', pg_temp.tid(p_role * 100),
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid());
  if requested.outcome <> 'requested' then
    raise exception 'cycle not requested: %', requested.outcome;
  end if;
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(requested.cycle_id);
  perform 1 from private.release_autonomous_sourcing_cycle(requested.cycle_id,
    claimed.claim_token);
  set local role provena_migrator;
  update app.autonomous_sourcing_target_companies as target_update set
    status = 'queued',
    provider_company_id = 'exa-' || p_role::text || '-' || target_update.rank::text,
    domain = 'company-' || target_update.rank::text || '.example.test'
  where target_update.role_id = pg_temp.tid(p_role * 100)
    and target_update.status = 'pending_lookup';
  select target_select.id into target_id
  from app.autonomous_sourcing_target_companies as target_select
  where target_select.role_id = pg_temp.tid(p_role * 100) and target_select.rank = 1;
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  select version_id, brain_row.role_id, target_id, 1,
    'human_edit', 1, pg_temp.pj(target_id),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role * 100);
  insert into app.autonomous_sourcing_searches (role_id, cycle_id, target_company_id,
    persona_version_id)
  values (pg_temp.tid(p_role * 100), requested.cycle_id, target_id, version_id);
  update app.autonomous_sourcing_cycles set personas_planned_at = pg_catalog.now(),
    searches_planned_at = pg_catalog.now(), status = 'searching'
  where id = requested.cycle_id;
  execute pg_catalog.format('set local role %I', caller);
  return requested.cycle_id;
end
$function$;
grant execute on function pg_temp.mk_cycle(integer) to public;

-- A person with a profile snapshot, a result a search found, and the judgement that
-- queued it. The verdict decides the readings the judge stored; the result ends in the
-- status the judge's verdict gives it unless p_status says otherwise. Each result is
-- judged p_age_minutes ago, so a test can order the queue.
create function pg_temp.judged(p_role integer, p_label text, p_verdict text default 'strong',
  p_age_minutes integer default 0, p_status text default null,
  p_title text default null, p_company text default null, p_headline text default null,
  p_profile jsonb default '{}'::jsonb, p_hits jsonb default '[]'::jsonb) returns uuid
language plpgsql as $function$
declare
  caller text := current_user;
  cycle_ref uuid;
  person_ref uuid := pg_catalog.gen_random_uuid();
  snapshot_ref uuid := pg_catalog.gen_random_uuid();
  result_ref uuid := pg_catalog.gen_random_uuid();
  batch_ref uuid := pg_catalog.gen_random_uuid();
  readings jsonb;
  search_row app.autonomous_sourcing_searches%rowtype;
begin
  cycle_ref := pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))::uuid;
  if cycle_ref is null then
    cycle_ref := pg_temp.mk_cycle(p_role);
  end if;
  readings := case p_verdict
    when 'strong' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Managed a team of eight engineers.'))
    when 'maybe' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
        'reading', 'not_met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
  end;
  set local role provena_migrator;
  select * into search_row from app.autonomous_sourcing_searches
  where autonomous_sourcing_searches.cycle_id = cycle_ref;
  insert into app.people (id, full_name) values (person_ref, 'Zed Quillfeather ' || p_label);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum,
    observed_at)
  values (snapshot_ref, person_ref, 5, 'Zed Quillfeather ' || p_label, p_headline, p_title,
    p_company,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.')
      || p_profile,
    'checksum-' || p_label, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status)
  values (result_ref, search_row.role_id, person_ref, snapshot_ref, cycle_ref, search_row.id,
    search_row.target_company_id, 'awaiting_judgement');
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
    status, result_ids, attempt_count, settled_at)
  select batch_ref, search_row.role_id, cycle_ref,
    coalesce(pg_catalog.max(batch_row.batch_index), -1) + 1, 'persisted',
    array[result_ref], 1, pg_catalog.now()
  from app.autonomous_sourcing_judgement_batches as batch_row
  where batch_row.cycle_id = cycle_ref;
  insert into app.autonomous_sourcing_judgements (role_id, result_id, cycle_id, batch_id,
    attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
    reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
    created_at)
  select search_row.role_id, result_ref, cycle_ref, batch_ref, 1, 'judged', p_verdict, p_verdict,
    readings, p_hits, 'The profile fits the role as the Role Brain describes it.',
    (select prompt_row.id from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_judgement'),
    brain_row.latest_approved_version_id, snapshot_ref, 1,
    pg_catalog.now() - pg_catalog.make_interval(mins => p_age_minutes)
  from app.role_brains as brain_row where brain_row.role_id = search_row.role_id;
  update app.autonomous_sourcing_results as result_update set
    status = coalesce(p_status, case p_verdict when 'no' then 'hidden' else 'queued' end)
  where result_update.id = result_ref;
  execute pg_catalog.format('set local role %I', caller);
  return result_ref;
end
$function$;
grant execute on function pg_temp.judged(integer, text, text, integer, text, text, text, text, jsonb, jsonb) to public;

-- What a result was found for, read back as the owner.
create function pg_temp.person_of(p_result uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format('select person_id::text from app.autonomous_sourcing_results where id = %L',
    p_result))::uuid
$function$;
create function pg_temp.rstate(p_result uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result_row.status || ':' || (result_row.shown_at is not null)::text
    from app.autonomous_sourcing_results as result_row where result_row.id = %L$q$, p_result))
$function$;
grant execute on function pg_temp.person_of(uuid), pg_temp.rstate(uuid) to public;

create function pg_temp.auth(p_member integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000318' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.auth(integer) to public;

-- Every call of a door is kept, so a test can read the ids it returned.
create temporary table calls (n serial primary key, door text, outcome text, decision_id uuid,
  candidacy_id uuid, was_replayed boolean) on commit drop;
grant all on calls to public;
grant usage on sequence calls_n_seq to public;

create function pg_temp.approve(p_role integer, p_result uuid, p_expected uuid default null,
  p_picks text[] default '{}', p_note text default null, p_dwell integer default 4200,
  p_key uuid default pg_catalog.gen_random_uuid(), p_member integer default 11,
  p_correlation uuid default pg_catalog.gen_random_uuid(), p_auth integer default null)
returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.approve_autonomous_sourcing_result(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100), p_result, p_expected, p_picks, p_note, p_dwell,
    p_key, p_correlation);
  execute pg_catalog.format('set local role %I', caller);
  insert into calls (door, outcome, decision_id, candidacy_id, was_replayed)
  values ('approve', r.outcome, r.decision_id, r.candidacy_id, r.was_replayed);
  return r.outcome;
end
$function$;
create function pg_temp.reject(p_role integer, p_result uuid, p_picks text[] default '{}',
  p_note text default null, p_dwell integer default 4200,
  p_key uuid default pg_catalog.gen_random_uuid(), p_member integer default 11,
  p_auth integer default null)
returns text language plpgsql
as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.reject_autonomous_sourcing_result(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100), p_result, p_picks, p_note, p_dwell, p_key,
    pg_catalog.gen_random_uuid());
  execute pg_catalog.format('set local role %I', caller);
  insert into calls (door, outcome, decision_id, candidacy_id, was_replayed)
  values ('reject', r.outcome, r.decision_id, null, r.was_replayed);
  return r.outcome;
end
$function$;
create function pg_temp.last_decision() returns uuid language sql as $function$
  select decision_id from calls order by n desc limit 1
$function$;
create function pg_temp.last_candidacy() returns uuid language sql as $function$
  select candidacy_id from calls order by n desc limit 1
$function$;
grant execute on function pg_temp.approve(integer, uuid, uuid, text[], text, integer, uuid, integer, uuid, integer),
  pg_temp.reject(integer, uuid, text[], text, integer, uuid, integer, integer),
  pg_temp.last_decision(), pg_temp.last_candidacy() to public;

-- Reads of the review doors as the web runtime, kept in temporary tables.
create temporary table qres (outcome text, summary jsonb, cards jsonb, decided jsonb) on commit drop;
create temporary table pres (outcome text, schema_version integer, profile jsonb) on commit drop;
grant all on qres, pres to public;
create function pg_temp.qload(p_role integer, p_member integer default 11, p_auth integer default null)
returns text
language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_review_queue(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  delete from qres;
  insert into qres values (r.outcome, r.summary_json, r.cards_json, r.decided_json);
  return r.outcome;
end
$function$;
create function pg_temp.pload(p_role integer, p_result uuid, p_member integer default 11) returns text
language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_result_profile(pg_temp.tid(p_member),
    pg_temp.auth(p_member), pg_temp.tid(p_role * 100), p_result);
  execute pg_catalog.format('set local role %I', caller);
  delete from pres;
  insert into pres values (r.outcome, r.profile_schema_version, r.profile_json);
  return r.outcome;
end
$function$;
create function pg_temp.shown(p_role integer, p_result uuid, p_member integer default 11) returns text
language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.record_autonomous_sourcing_result_shown(pg_temp.tid(p_member),
    pg_temp.auth(p_member), pg_temp.tid(p_role * 100), p_result);
  execute pg_catalog.format('set local role %I', caller);
  return r.outcome || ':' || coalesce(r.shown_at::text, '-');
end
$function$;
-- The result ids of the queue, in the order the Member sees them.
create function pg_temp.queue_order() returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(card.entry ->> 'resultId', ',' order by card.position), '')
  from qres, pg_catalog.jsonb_array_elements(qres.cards) with ordinality as card(entry, position)
$function$;
grant execute on function pg_temp.qload(integer, integer, integer), pg_temp.pload(integer, uuid, integer),
  pg_temp.shown(integer, uuid, integer), pg_temp.queue_order() to public;

-- Rows of the tables an approval must not write, counted as the owner.
create function pg_temp.untouched() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.outbox_events)::text
    || ':' || (select pg_catalog.count(*) from app.campaign_memberships)::text
    || ':' || (select pg_catalog.count(*) from app.campaigns)::text
    || ':' || (select pg_catalog.count(*) from app.feedback_events)::text
    || ':' || (select pg_catalog.count(*) from app.review_actions)::text
    || ':' || (select pg_catalog.count(*) from app.job_runs)::text$q$)
$function$;
create function pg_temp.safety() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.contact_safety_subjects)::text
    || ':' || (select pg_catalog.count(*) from app.idempotency_records
      where scope like 'autonomous_sourcing.review:%')::text$q$)
$function$;
grant execute on function pg_temp.untouched(), pg_temp.safety() to public;

-- ---------------------------------------------------------------------------
-- The quick pick helper
-- ---------------------------------------------------------------------------

create function pg_temp.picks(p_decision text, p_picks text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format(
    'select private.autonomous_sourcing_review_picks_valid(%L, %s)::text', p_decision, p_picks))
$function$;
grant execute on function pg_temp.picks(text, text) to public;
select is(pg_temp.picks('approved', 'array[]::text[]'), 'true', 'an approval needs no pick');
select is(pg_temp.picks('approved', $$array['great_fit', 'other']$$), 'true',
  'an approval takes the approval picks');
select is(pg_temp.picks('approved', $$array['wrong_level']$$), 'false',
  'an approval refuses a rejection pick');
select is(pg_temp.picks('rejected', $$array['wrong_level', 'job_hopper', 'location']$$), 'true',
  'a rejection takes the rejection picks');
select is(pg_temp.picks('rejected', $$array['great_fit']$$), 'false',
  'a rejection refuses an approval pick');
select is(pg_temp.picks('rejected', $$array['other']$$), 'true', 'other is a pick on both sides');
select is(pg_temp.picks('rejected', $$array['location', 'location']$$), 'false',
  'a pick is named once');
select is(pg_temp.picks('rejected', $$array['location', null]$$), 'false', 'a null pick is refused');
select is(pg_temp.picks('rejected', $$array[['location'], ['other']]$$), 'false',
  'a two-dimensional list is refused');
select is(pg_temp.picks('rejected', 'null::text[]'), 'false', 'no list at all is refused');
select is(pg_temp.picks('skipped', 'array[]::text[]'), 'false', 'a decision other than the two is refused');
select is(pg_temp.q($q$select private.autonomous_sourcing_result_reviewable('queued', false)::text
  || private.autonomous_sourcing_result_reviewable('hidden', false)::text
  || private.autonomous_sourcing_result_reviewable('approved', false)::text$q$), 'truefalsefalse',
  'only a queued result is reviewable when it was not drawn into the reject sample');

-- ---------------------------------------------------------------------------
-- The tables: each new rule holds in the table itself
-- ---------------------------------------------------------------------------

-- Role 8 holds the results the constraint tests use.
select pg_temp.judged(8, 'k1') as k1 \gset
select pg_temp.judged(8, 'k2') as k2 \gset
select pg_temp.judged(8, 'k3', 'maybe', 0, 'awaiting_judgement') as k3 \gset
select pg_temp.person_of(:'k1'::uuid) as k1_person \gset
select pg_temp.person_of(:'k2'::uuid) as k2_person \gset
select pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_judgements where result_id = %L',
  :'k1'::uuid)) as k1_judgement \gset
select pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_judgements where result_id = %L',
  :'k2'::uuid)) as k2_judgement \gset

-- A decision row as the owner writes it, with each field a test can bend.
create function pg_temp.ins(p_result uuid, p_decision text, p_picks text default '{}',
  p_candidacy text default 'null', p_dwell text default 'null', p_supersedes text default 'null',
  p_judgement text default 'null') returns text language sql as $function$
  select pg_catalog.format($sql$insert into app.autonomous_sourcing_review_decisions (
      role_id, result_id, person_id, cycle_id, decision, quick_picks, decided_by_member_id,
      judgement_id, candidacy_id, dwell_ms, supersedes_decision_id)
    select result_row.role_id, result_row.id, result_row.person_id, judgement_row.cycle_id,
      %L, %L::text[], %L, coalesce(%s::uuid, judgement_row.id), %s::uuid, %s::integer, %s::uuid
    from app.autonomous_sourcing_results as result_row
    join app.autonomous_sourcing_judgements as judgement_row on judgement_row.result_id = result_row.id
    where result_row.id = %L$sql$, p_decision, p_picks, pg_temp.tid(11), p_judgement,
    p_candidacy, p_dwell, p_supersedes, p_result)
$function$;
grant execute on function pg_temp.ins(uuid, text, text, text, text, text, text) to public;

select pg_temp.q(pg_catalog.format($q$select candidacy_id::text from private.open_candidacy(
  %L, %L, 'system', null, null, null, null, 'review_fixture', null, pg_catalog.now(), null, null)$q$,
  pg_temp.tid(800), :'k1_person'::uuid)) as k1_candidacy \gset
select pg_temp.q(pg_catalog.format($q$select candidacy_id::text from private.open_candidacy(
  %L, %L, 'system', null, null, null, null, 'review_fixture', null, pg_catalog.now(), null, null)$q$,
  pg_temp.tid(800), :'k2_person'::uuid)) as k2_candidacy \gset

select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'approved')),
  'autonomous_sourcing_review_decisions_candidacy_check',
  'an approved decision with no candidacy is refused');
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'rejected', '{wrong_level}',
    pg_catalog.quote_literal(:'k1_candidacy'))),
  'autonomous_sourcing_review_decisions_candidacy_check',
  'a rejected decision with a candidacy is refused');
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'rejected', '{wrong_level}', 'null', '-1')),
  'autonomous_sourcing_review_decisions_dwell_check', 'a negative dwell time is refused');
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'rejected', '{wrong_level}', 'null', '3600001')),
  'autonomous_sourcing_review_decisions_dwell_check', 'a dwell time over an hour is refused');
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'rejected', '{wrong_level}', 'null', '3600000')), 'ok',
  'a dwell time of exactly an hour is stored');
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'approved', '{wrong_level}',
    pg_catalog.quote_literal(:'k1_candidacy'))),
  'autonomous_sourcing_review_decisions_picks_check',
  'an approval with a rejection pick is refused by the table');
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'rejected', '{great_fit}')),
  'autonomous_sourcing_review_decisions_picks_check',
  'a rejection with an approval pick is refused by the table');
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'approved', '{}',
    pg_catalog.quote_literal(:'k2_candidacy'))),
  'autonomous_sourcing_review_decisions_candidacy_fkey',
  'an approval cannot name another person''s candidacy');
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'approved', '{}',
    pg_catalog.quote_literal(:'k1_candidacy'), 'null', 'null', pg_catalog.quote_literal(:'k2_judgement'))),
  'autonomous_sourcing_review_decisions_judgement_fkey',
  'a decision cannot name another result''s judgement');
select pg_temp.x(pg_temp.ins(:'k1'::uuid, 'rejected', '{wrong_level}'));
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'rejected', '{location}')),
  'autonomous_sourcing_review_decisions_one_original_key',
  'a result has one original decision');
select pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_review_decisions where result_id = %L',
  :'k1'::uuid)) as k1_decision \gset
select is(pg_temp.trap(pg_temp.ins(:'k1'::uuid, 'approved', '{}',
    pg_catalog.quote_literal(:'k1_candidacy'), 'null', pg_catalog.quote_literal(:'k1_decision'))), 'ok',
  'a decision can supersede the earlier decision of its own result');
select is(pg_temp.trap(pg_temp.ins(:'k2'::uuid, 'approved', '{}',
    pg_catalog.quote_literal(:'k2_candidacy'), 'null', pg_catalog.quote_literal(:'k1_decision'))),
  'autonomous_sourcing_review_decisions_supersedes_fkey',
  'a decision cannot supersede another result''s decision');
select is(pg_temp.trap(pg_catalog.format(
    $$update app.autonomous_sourcing_results set shown_at = pg_catalog.now() where id = %L$$, :'k3'::uuid)),
  'autonomous_sourcing_results_shown_check', 'a result that waits for the judge has not been shown');
select is(pg_temp.trap(pg_catalog.format(
    $$update app.autonomous_sourcing_results set status = 'skipped' where id = %L$$, :'k3'::uuid)),
  'autonomous_sourcing_results_status_check', 'a result status outside the closed set is refused');
select is(pg_temp.trap(pg_catalog.format(
    $$update app.autonomous_sourcing_results set status = 'approved', shown_at = pg_catalog.now() where id = %L$$,
    :'k3'::uuid)), 'ok', 'a result can be approved and shown');
select is(pg_temp.trap(pg_catalog.format(
    $$update app.candidacies set origin = 'other' where id = %L$$, :'k1_candidacy'::uuid)),
  'candidacies_origin_check', 'the origin is refused outside its closed set');
select is(pg_temp.q(pg_catalog.format('select origin from app.candidacies where id = %L', :'k1_candidacy'::uuid)),
  'sourcing', 'a candidacy opened any other way has the default origin');
select is(pg_temp.trap(pg_catalog.format(
    $$update app.autonomous_sourcing_review_decisions set note = 'x' where id = %L$$, :'k1_decision'::uuid)),
  '55000', 'a decision cannot be updated');
select is(pg_temp.trap(pg_catalog.format(
    $$delete from app.autonomous_sourcing_review_decisions where id = %L$$, :'k1_decision'::uuid)),
  '55000', 'a decision cannot be deleted');

-- ---------------------------------------------------------------------------
-- The queue
-- ---------------------------------------------------------------------------

select pg_temp.judged(1, 'qa', 'strong', 30, null, 'Staff Engineer', 'Acme Payments',
  'Builds payment platforms', '{"location": "London, UK", "photoUrl": "https://images.example.test/qa.jpg"}'::jsonb) as qa \gset
select pg_temp.judged(1, 'qb', 'strong', 10) as qb \gset
select pg_temp.judged(1, 'qc', 'maybe', 50) as qc \gset
select pg_temp.judged(1, 'qd', 'maybe', 5) as qd \gset
select pg_temp.judged(1, 'qe', 'no') as qe \gset
select pg_temp.judged(1, 'qf', 'maybe', 0, 'not_judged') as qf \gset
select pg_temp.judged(1, 'qg', 'strong', 0, 'awaiting_judgement') as qg \gset
select pg_temp.judged(1, 'qh', 'strong', 20) as qh \gset
select pg_temp.judged(1, 'qi', 'strong', 21) as qi \gset
select pg_temp.judged(1, 'qj', 'strong', 22) as qj \gset
select pg_temp.judged(1, 'qk', 'strong', 23) as qk \gset
select pg_temp.judged(1, 'ql', 'strong', 24, 'rejected') as ql \gset

select pg_temp.x(pg_catalog.format($q$
  insert into app.person_identifiers (person_id, kind, raw_value, normalized_value, is_primary,
    first_seen_at, last_seen_at)
  values (%L, 'linkedin_url', 'https://www.linkedin.com/in/qa-person', 'linkedin.com/in/qa-person',
    true, pg_catalog.now(), pg_catalog.now());
  insert into app.company_suppressions (company_id, person_id, reason, source_type,
    created_by_actor_kind, created_by_member_id)
  values (%L, %L, 'client_dnc', 'review_fixture', 'member', %L);
  insert into app.contact_methods (person_id, kind, classification, value, normalized_value,
    first_seen_at, last_seen_at)
  values (%L, 'email', 'work', 'qj.person@example.test', 'qj.person@example.test',
    pg_catalog.now(), pg_catalog.now());
  with dnc as (
    insert into app.company_suppressions (company_id, reason, source_type, created_by_actor_kind,
      created_by_member_id)
    values (%L, 'client_dnc', 'review_fixture', 'member', %L)
    returning id)
  insert into app.company_suppression_identifiers (suppression_id, company_id, kind, raw_value,
    normalized_value)
  select dnc.id, %L, 'email', 'QJ.Person@Example.Test', 'qj.person@example.test' from dnc;
  update app.person_profile_snapshots set profile_redacted_at = pg_catalog.now(),
    profile_json = '{"redacted":true}'::jsonb where person_id = %L$q$,
  pg_temp.person_of(:'qa'::uuid), pg_temp.tid(21), pg_temp.person_of(:'qh'::uuid), pg_temp.tid(11),
  pg_temp.person_of(:'qj'::uuid), pg_temp.tid(21), pg_temp.tid(11), pg_temp.tid(21),
  pg_temp.person_of(:'qk'::uuid)));
select pg_temp.x(pg_catalog.format($q$select 1 from private.open_candidacy(%L, %L, 'system', null,
  null, null, null, 'review_fixture', null, pg_catalog.now(), null, null)$q$,
  pg_temp.tid(100), pg_temp.person_of(:'qi'::uuid)));

select is(pg_temp.qload(1), 'loaded', 'the queue loads');
select is(pg_temp.queue_order(), :'qa' || ',' || :'qb' || ',' || :'qc' || ',' || :'qd',
  'strong results come first, then maybes, and the oldest judgement leads each group');
select is((select qres.summary::text from qres),
  pg_catalog.jsonb_build_object('waitingCount', 4, 'strongCount', 2, 'maybeCount', 2,
    'suppressedCount', 2, 'inPipelineCount', 1, 'truncated', false)::text,
  'the summary counts what waits, and the people left out because they are suppressed or in the pipeline');
select ok(pg_temp.queue_order() not like '%' || :'qe' || '%'
    and pg_temp.queue_order() not like '%' || :'qf' || '%'
    and pg_temp.queue_order() not like '%' || :'qg' || '%'
    and pg_temp.queue_order() not like '%' || :'ql' || '%',
  'a hidden, not judged, waiting or decided result is not in the queue');
select ok(pg_temp.queue_order() not like '%' || :'qh' || '%'
    and pg_temp.queue_order() not like '%' || :'qi' || '%'
    and pg_temp.queue_order() not like '%' || :'qj' || '%'
    and pg_temp.queue_order() not like '%' || :'qk' || '%',
  'a person who is suppressed by id or by email, in the pipeline, or redacted is left out');
select is((select pg_catalog.array_agg(card_key order by card_key)
  from qres, pg_catalog.jsonb_object_keys(qres.cards -> 0) as card(card_key)),
  array['antiPatterns', 'company', 'cycleNumber', 'judgedAt', 'mustHaves', 'person', 'reason',
    'resultId', 'search', 'shownAt', 'verdict'],
  'a card has exactly the closed set of keys');
select is((select pg_catalog.array_agg(person_key order by person_key)
  from qres, pg_catalog.jsonb_object_keys(qres.cards -> 0 -> 'person') as person(person_key)),
  array['currentCompanyName', 'currentTitle', 'fullName', 'headline', 'linkedinUrl', 'location',
    'photoUrl'],
  'a person has exactly the closed set of keys');
select is((select qres.cards -> 0 -> 'person' from qres),
  pg_catalog.jsonb_build_object('fullName', 'Zed Quillfeather qa', 'headline', 'Builds payment platforms',
    'currentTitle', 'Staff Engineer', 'currentCompanyName', 'Acme Payments',
    'location', 'London, UK', 'photoUrl', 'https://images.example.test/qa.jpg',
    'linkedinUrl', 'https://www.linkedin.com/in/qa-person'),
  'the face is the profile the judge read, with the link from the person''s identifiers');
select is((select qres.cards -> 0 -> 'mustHaves' from qres),
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('stableKey', 'must_have:1',
      'text', 'Five years running payment systems', 'reading', 'met',
      'evidence', 'Led card payment systems.'),
    pg_catalog.jsonb_build_object('stableKey', 'must_have:2',
      'text', 'Has led a team of engineers', 'reading', 'met',
      'evidence', 'Managed a team of eight engineers.')),
  'every must-have of the judgement''s pinned version is read with its evidence');
select ok((select qres.cards::text not like '%NEWERDRAFT%' from qres),
  'the readings carry the pinned Role Brain text, not a newer draft');
select is((select qres.cards -> 2 -> 'mustHaves' -> 1 from qres),
  pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'text', 'Has led a team of engineers',
    'reading', 'cant_tell', 'evidence', null),
  'a must-have the judge could not tell has no evidence');
select is((select qres.cards -> 0 ->> 'verdict' || ':' || (qres.cards -> 0 ->> 'cycleNumber') || ':'
    || (qres.cards -> 0 -> 'shownAt')::text from qres),
  'strong:1:null', 'a card says its verdict, the cycle that judged it and that nobody has seen it');
select is((select (qres.cards -> 0 -> 'company') - 'targetCompanyId' from qres),
  pg_catalog.jsonb_build_object('name', 'Aurora Pay', 'domain', 'company-1.example.test',
    'sourceGroup', 'mentioned'),
  'a card says which company search found the person and that company''s group');
select is((select pg_catalog.count(*)::integer from qres,
    pg_catalog.jsonb_array_elements(qres.cards) as card(entry)
  where (card.entry -> 'search' ->> 'searchId') = pg_temp.q(pg_catalog.format(
      'select id::text from app.autonomous_sourcing_searches where role_id = %L', pg_temp.tid(100)))
    and (card.entry -> 'search' ->> 'personaVersionId') is not null), 4,
  'every card names its search and the persona behind it');

select is(pg_temp.qload(99), 'role_not_found', 'a Role that does not exist is not found');
select is(pg_temp.qload(1, 12), 'actor_forbidden', 'a revoked Member is refused');
select is(pg_temp.qload(1, 11, 13), 'actor_forbidden',
  'a Member id with another Member''s sign-in is refused');

-- ---------------------------------------------------------------------------
-- The profile behind a card
-- ---------------------------------------------------------------------------

select is(pg_temp.pload(1, :'qa'::uuid), 'loaded', 'the profile of a queued result loads');
select is((select pres.schema_version::text || ':' || (pres.profile ->> 'profileText') from pres),
  '5:Led card payment systems.', 'it is the saved snapshot of the result');
select is(pg_temp.pload(1, :'qe'::uuid), 'not_found', 'a hidden result is never read');
select is(pg_temp.pload(1, :'qf'::uuid), 'not_found', 'a result the judge could not judge is never read');
select is(pg_temp.pload(1, :'qg'::uuid), 'not_found', 'a result still waiting for the judge is never read');
select is(pg_temp.pload(2, :'qa'::uuid), 'not_found', 'a result of another Role is not found');
select is(pg_temp.pload(1, pg_catalog.gen_random_uuid()), 'not_found', 'a result that does not exist is not found');
select is(pg_temp.pload(99, :'qa'::uuid), 'not_found', 'a Role that does not exist is not found');
select is(pg_temp.pload(1, :'qh'::uuid), 'suppressed', 'a suppressed person''s profile is not read');
select is(pg_temp.pload(1, :'qj'::uuid), 'suppressed', 'nor one suppressed by an identifier');
select is(pg_temp.pload(1, :'qk'::uuid), 'profile_redacted', 'a redacted profile is not read');
select is(pg_temp.pload(1, :'ql'::uuid), 'loaded', 'the profile of a decided result still loads');
select is(pg_temp.pload(1, :'qa'::uuid, 12), 'actor_forbidden', 'a revoked Member is refused');
select ok((select pres.profile is null and pres.schema_version is null from pres),
  'a refusal returns no profile');

-- ---------------------------------------------------------------------------
-- The card is in front of a Member
-- ---------------------------------------------------------------------------

select pg_temp.shown(1, :'qb'::uuid) as first_shown \gset
select is(split_part(:'first_shown', ':', 1), 'recorded', 'the first sight is recorded');
select is(pg_temp.rstate(:'qb'::uuid), 'queued:true', 'and marks the result shown');
select is(pg_temp.shown(1, :'qb'::uuid), regexp_replace(:'first_shown', '^recorded', 'already_recorded'),
  'a second sight is already recorded, with the first time');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_results
  set shown_at = '2026-11-01 10:00:00+00' where id = %L$q$, :'qc'::uuid));
select is(split_part(pg_temp.shown(1, :'qc'::uuid), ':', 1), 'already_recorded',
  'an earlier sight is never moved');
select is(pg_temp.q(pg_catalog.format($q$select (shown_at = '2026-11-01 10:00:00+00'::timestamptz)::text
  from app.autonomous_sourcing_results where id = %L$q$, :'qc'::uuid)), 'true',
  'the stored time stays the first one');
select is(pg_temp.shown(1, :'qe'::uuid), 'not_reviewable:-', 'a hidden result is not reviewable');
select is(pg_temp.shown(1, pg_catalog.gen_random_uuid()), 'not_found:-', 'a result that does not exist is not found');
select is(pg_temp.shown(2, :'qd'::uuid), 'not_found:-', 'a result of another Role is not found');
select is(pg_temp.shown(1, :'qd'::uuid, 12), 'actor_forbidden:-', 'a revoked Member is refused');
select is(pg_temp.rstate(:'qd'::uuid), 'queued:false', 'a refused sight records nothing');

-- ---------------------------------------------------------------------------
-- Approve
-- ---------------------------------------------------------------------------

select pg_temp.judged(2, 'ra', 'strong', 0, null, 'Staff Engineer', 'Acme Payments') as ra \gset
select pg_temp.judged(2, 'rb', 'maybe') as rb \gset
select pg_temp.judged(2, 'rc', 'strong') as rc \gset
select pg_temp.judged(2, 'rd', 'strong') as rd \gset
select pg_temp.judged(2, 're', 'strong') as re \gset
select pg_temp.judged(2, 'rf', 'strong') as rf \gset
select pg_temp.judged(2, 'rg', 'no') as rg \gset
select pg_temp.judged(2, 'rh', 'strong') as rh \gset
select pg_temp.judged(2, 'ri', 'strong') as ri \gset
select pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_judgements where result_id = %L', :'ra'::uuid)) as ra_judgement \gset
select pg_temp.untouched() as before_untouched \gset
select pg_temp.safety() as before_safety \gset
select pg_catalog.gen_random_uuid() as ra_correlation \gset

select is(pg_temp.approve(2, :'ra'::uuid, p_correlation => :'ra_correlation'::uuid), 'approved',
  'approving with no pick and no note is accepted');
select pg_temp.last_decision() as ra_decision, pg_temp.last_candidacy() as ra_candidacy \gset

select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.candidacies
  where role_id = %L and person_id = %L$q$, pg_temp.tid(200), pg_temp.person_of(:'ra'::uuid))),
  '1', 'exactly one candidacy opens');
select is(pg_temp.q(pg_catalog.format($q$select candidacy_row.origin || ':' || candidacy_row.current_pipeline_state::text
    || ':' || candidacy_row.lock_version::text || ':'
    || (candidacy_row.current_profile_snapshot_id = result_row.profile_snapshot_id)::text
  from app.candidacies as candidacy_row, app.autonomous_sourcing_results as result_row
  where candidacy_row.id = %L and result_row.id = %L$q$, :'ra_candidacy'::uuid, :'ra'::uuid)),
  'autonomous_sourcing:cpl_approved:1:true',
  'it is approved at once, its origin says it was sourced autonomously and it holds the profile that was reviewed');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
      event_row.sequence_number::text || ':' || coalesce(event_row.from_state::text, '-') || '>'
      || event_row.to_state::text || ':' || event_row.source_type || ':'
      || (event_row.source_id = case event_row.sequence_number when 1 then %L::uuid else %L::uuid end)::text
      || ':' || (event_row.correlation_id = %L::uuid)::text || ':' || event_row.actor_kind::text,
      ',' order by event_row.sequence_number)
  from app.candidate_state_events as event_row where event_row.candidacy_id = %L$q$,
  :'ra'::uuid, :'ra_decision'::uuid, :'ra_correlation'::uuid, :'ra_candidacy'::uuid)),
  '1:->surfaced:autonomous_sourcing_result:true:true:member,2:surfaced>cpl_approved:autonomous_sourcing_review_decision:true:true:member',
  'two state events record the open and the approval, each from its own source');
select is(pg_temp.q(pg_catalog.format($q$select decision_row.decision || ':' || decision_row.quick_picks::text
    || ':' || coalesce(decision_row.note, '-') || ':' || decision_row.judge_verdict || ':'
    || decision_row.dwell_ms::text || ':'
    || (decision_row.judgement_id = %L::uuid)::text || ':'
    || (decision_row.cycle_id = (select judgement_row.cycle_id
        from app.autonomous_sourcing_judgements as judgement_row where judgement_row.id = %L::uuid))::text
    || ':' || (decision_row.candidacy_id = %L::uuid)::text || ':'
    || coalesce(decision_row.supersedes_decision_id::text, '-') || ':'
    || (decision_row.decided_by_member_id = %L::uuid)::text || ':'
    || (decision_row.decided_at is not null)::text || ':' || decision_row.reject_sample::text
  from app.autonomous_sourcing_review_decisions as decision_row where decision_row.id = %L$q$,
  :'ra_judgement'::uuid, :'ra_judgement'::uuid, :'ra_candidacy'::uuid, pg_temp.tid(11),
  :'ra_decision'::uuid)),
  'approved:{}:-:strong:4200:true:true:true:-:true:true:false',
  'one decision records the judgement shown, the verdict, the dwell time and who decided');
select is(pg_temp.q(pg_catalog.format($q$select result_row.status || ':' || result_row.lock_version::text
  from app.autonomous_sourcing_results as result_row where result_row.id = %L$q$, :'ra'::uuid)),
  'approved:1', 'the result is approved');
select is(pg_temp.untouched(), :'before_untouched',
  'approving wrote no outbox event, campaign, membership, feedback event, review action or job run');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':'
    || pg_catalog.count(*) filter (where after_json ? 'note')::text || ':'
    || pg_catalog.min(after_json ->> 'decisionId')
  from app.audit_events where action = 'autonomous_sourcing.result_approved'
    and resource_id = %L$q$, :'ra'::uuid)),
  '1:0:' || :'ra_decision', 'one audit row names the decision and carries no note');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':' || min(status) || ':' || min(resource_id::text)
  from app.idempotency_records where scope like 'autonomous_sourcing.review:%%'
    and resource_id = %L$q$, :'ra_decision'::uuid)),
  '1:completed:' || :'ra_decision', 'one completed idempotency record is kept');
select is(pg_temp.qload(2), 'loaded', 'the queue reloads');
select ok(pg_temp.queue_order() not like '%' || :'ra' || '%', 'an approved result leaves the queue');
select is((select (decided.entry ->> 'decision') || ':' || (decided.entry ->> 'candidacyId') || ':'
    || (decided.entry ->> 'canApprove') || ':' || (decided.entry ->> 'fullName') || ':'
    || (decided.entry ->> 'decidedByName')
  from qres, pg_catalog.jsonb_array_elements(qres.decided) as decided(entry)
  where decided.entry ->> 'resultId' = :'ra'),
  'approved:' || :'ra_candidacy' || ':false:Zed Quillfeather ra:Active Member',
  'the decided list shows the approval and who made it');

-- A reason and a note are optional on an approval, kept with the decision, and the
-- note never reaches the audit row.
select is(pg_temp.approve(2, :'rb'::uuid, p_picks => array['great_fit', 'strong_company'],
    p_note => 'Great trajectory SECRETNOTE'), 'approved', 'an approval can carry picks and a note');
select pg_temp.last_decision() as rb_decision \gset
select is(pg_temp.q(pg_catalog.format($q$select quick_picks::text || ':' || note || ':' || judge_verdict
  from app.autonomous_sourcing_review_decisions where id = %L$q$, :'rb_decision'::uuid)),
  '{great_fit,strong_company}:Great trajectory SECRETNOTE:maybe', 'both are stored');
select is(pg_temp.q(pg_catalog.format($q$select (after_json::text not like '%%SECRETNOTE%%')::text || ':'
    || (after_json -> 'quickPicks')::text
  from app.audit_events where action = 'autonomous_sourcing.result_approved'
    and resource_id = %L$q$, :'rb'::uuid)),
  'true:["great_fit", "strong_company"]', 'the audit row has the picks and never the note');

-- A repeat of a finished request replays it and writes nothing more.
select pg_catalog.gen_random_uuid() as rc_key \gset
select is(pg_temp.approve(2, :'rc'::uuid, p_key => :'rc_key'::uuid), 'approved', 'a keyed approval is accepted');
select pg_temp.last_decision() as rc_decision, pg_temp.last_candidacy() as rc_candidacy \gset
select is(pg_temp.approve(2, :'rc'::uuid, p_key => :'rc_key'::uuid), 'replayed', 'the same request again replays');
select is((select (calls.decision_id = :'rc_decision'::uuid and calls.candidacy_id = :'rc_candidacy'::uuid
    and calls.was_replayed)::text from calls order by n desc limit 1), 'true',
  'a replay returns the first decision and candidacy');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.candidacies where role_id = %L
    and person_id = %L)::text || ':' || (select pg_catalog.count(*)
    from app.autonomous_sourcing_review_decisions where result_id = %L)::text$q$,
  pg_temp.tid(200), pg_temp.person_of(:'rc'::uuid), :'rc'::uuid)), '1:1', 'a replay opens nothing and decides nothing');
select is(pg_temp.approve(2, :'rc'::uuid, p_picks => array['great_fit'], p_key => :'rc_key'::uuid),
  'idempotency_conflict', 'the same key for another request conflicts');

-- Suppression and the pipeline are checked at the moment of the decision.
select pg_temp.x(pg_catalog.format($q$insert into app.company_suppressions (company_id, person_id, reason,
    source_type, created_by_actor_kind, created_by_member_id)
  values (%L, %L, 'client_dnc', 'review_fixture', 'member', %L)$q$,
  pg_temp.tid(21), pg_temp.person_of(:'rd'::uuid), pg_temp.tid(11)));
select pg_temp.safety() as rd_before_safety \gset
select pg_temp.untouched() as rd_before_untouched \gset
select is(pg_temp.approve(2, :'rd'::uuid), 'suppressed',
  'a person put on the do-not-contact list after the search is refused');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.candidacies where person_id = %L)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions where result_id = %L)::text
    || ':' || (select status from app.autonomous_sourcing_results where id = %L)$q$,
  pg_temp.person_of(:'rd'::uuid), :'rd'::uuid, :'rd'::uuid)), '0:0:queued',
  'the refusal opened no candidacy, stored no decision and left the result queued');
select is(pg_temp.safety(), :'rd_before_safety',
  'it left no contact safety subject and no idempotency record behind');
select is(pg_temp.untouched(), :'rd_before_untouched', 'and wrote nothing else');

select pg_temp.x(pg_catalog.format($q$
  insert into app.contact_methods (person_id, kind, classification, value, normalized_value,
    first_seen_at, last_seen_at)
  values (%L, 'email', 'work', 're.person@example.test', 're.person@example.test',
    pg_catalog.now(), pg_catalog.now());
  with dnc as (
    insert into app.company_suppressions (company_id, reason, source_type, created_by_actor_kind,
      created_by_member_id)
    values (%L, 'client_dnc', 'review_fixture', 'member', %L)
    returning id)
  insert into app.company_suppression_identifiers (suppression_id, company_id, kind, raw_value,
    normalized_value)
  select dnc.id, %L, 'email', 'RE.Person@Example.Test', 're.person@example.test' from dnc$q$,
  pg_temp.person_of(:'re'::uuid), pg_temp.tid(21), pg_temp.tid(11), pg_temp.tid(21)));
select pg_temp.safety() as re_before_safety \gset
select is(pg_temp.approve(2, :'re'::uuid), 'suppressed',
  'a person whose email is on the do-not-contact list is refused');
select is(pg_temp.safety(), :'re_before_safety', 'and nothing is left behind');

select pg_temp.x(pg_catalog.format($q$select 1 from private.open_candidacy(%L, %L, 'system', null,
  null, null, null, 'review_fixture', null, pg_catalog.now(), null, null)$q$,
  pg_temp.tid(200), pg_temp.person_of(:'rf'::uuid)));
select pg_temp.safety() as rf_before_safety \gset
select is(pg_temp.approve(2, :'rf'::uuid), 'already_in_pipeline',
  'a person who entered the pipeline another way is refused');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.candidacies where person_id = %L)::text
    || ':' || (select origin from app.candidacies where person_id = %L)
    || ':' || (select status from app.autonomous_sourcing_results where id = %L)$q$,
  pg_temp.person_of(:'rf'::uuid), pg_temp.person_of(:'rf'::uuid), :'rf'::uuid)),
  '1:sourcing:queued', 'the existing candidacy is untouched and the result stays queued');
select is(pg_temp.safety(), :'rf_before_safety', 'and nothing is left behind');

-- Refusals that are about the request.
select is(pg_temp.approve(2, :'rh'::uuid, p_picks => array['wrong_level']), 'reason_invalid',
  'an approval refuses a rejection pick');
select is(pg_temp.approve(2, :'rh'::uuid, p_picks => array['bogus']), 'reason_invalid',
  'and a pick outside the list');
select is(pg_temp.approve(2, :'rh'::uuid, p_picks => array['great_fit', 'great_fit']), 'reason_invalid',
  'and a pick named twice');
select is(pg_temp.approve(2, :'rh'::uuid, p_picks => array['other']), 'reason_required',
  'other needs a note');
select is(pg_temp.approve(2, :'rh'::uuid, p_picks => array['other'], p_note => '   '), 'reason_required',
  'and a blank note is no note');
select is(pg_temp.approve(2, :'rh'::uuid, p_picks => array['other'],
    p_note => pg_catalog.chr(160) || pg_catalog.chr(8195) || pg_catalog.chr(12288)), 'reason_required',
  'whatever kind of space the note is made of');
select is(pg_temp.approve(2, :'rh'::uuid, p_note => pg_catalog.repeat('x', 2001)), 'note_too_long',
  'a note over 2000 characters is refused');
select is(pg_temp.approve(2, :'rh'::uuid, p_dwell => 3600001), 'invalid_request',
  'a dwell time over an hour is refused');
select is(pg_temp.approve(2, :'rh'::uuid, p_dwell => -1), 'invalid_request', 'and a negative one');
select is(pg_temp.approve(2, :'rh'::uuid, p_picks => null), 'invalid_request', 'and no list of picks');
select is(pg_temp.approve(2, :'rh'::uuid, p_key => null), 'invalid_request', 'and no idempotency key');
select is(pg_temp.rstate(:'rh'::uuid) || ':' || pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_review_decisions where result_id = %L$q$, :'rh'::uuid)), 'queued:false:0',
  'none of those refusals decided the result');
select is(pg_temp.approve(2, :'ri'::uuid, p_expected => pg_catalog.gen_random_uuid()), 'state_conflict',
  'a page that expects a decision that is not there is stale');
select is(pg_temp.approve(2, :'ra'::uuid), 'already_approved', 'an approved result cannot be approved again');
select is(pg_temp.approve(2, :'rg'::uuid), 'not_reviewable', 'a hidden result cannot be approved');
select is(pg_temp.approve(2, pg_catalog.gen_random_uuid()), 'not_found', 'a result that does not exist is not found');
select is(pg_temp.approve(2, :'qd'::uuid), 'not_found', 'a result of another Role is not found');
select is(pg_temp.approve(99, :'ri'::uuid), 'not_found', 'a Role that does not exist is not found');
select is(pg_temp.approve(2, :'ri'::uuid, p_member => 12), 'actor_forbidden', 'a revoked Member is refused');
select is(pg_temp.approve(2, :'ri'::uuid, p_member => 11, p_auth => 13), 'actor_forbidden',
  'a Member id with another Member''s sign-in is refused');
select is(pg_temp.rstate(:'ri'::uuid), 'queued:false', 'no refusal changed the result');

select is(pg_temp.approve(2, :'rh'::uuid, p_picks => array['other'], p_note => 'Spoke at a conference'),
  'approved', 'other with a note is accepted');
select pg_temp.last_decision() as rh_decision \gset
select is(pg_temp.q(pg_catalog.format($q$select quick_picks::text || ':' || note
  from app.autonomous_sourcing_review_decisions where id = %L$q$, :'rh_decision'::uuid)),
  '{other}:Spoke at a conference', 'and kept');
select is(pg_temp.approve(2, :'ri'::uuid, p_note => pg_catalog.repeat('x', 2000)), 'approved',
  'a note of exactly 2000 characters is accepted');

-- A Role that stopped being active takes no decision.
select pg_temp.judged(5, 'sa', 'strong') as sa \gset
select pg_temp.judged(5, 'sb', 'strong') as sb \gset
select pg_temp.x(pg_catalog.format($q$update app.roles set status = 'archived', archived_at = pg_catalog.now()
  where id = %L$q$, pg_temp.tid(500)));
select is(pg_temp.approve(5, :'sa'::uuid), 'role_inactive', 'an archived Role takes no approval');
select is(pg_temp.reject(5, :'sb'::uuid, array['location']), 'role_inactive', 'and no rejection');
select is(pg_temp.rstate(:'sa'::uuid) || ':' || pg_temp.rstate(:'sb'::uuid), 'queued:false:queued:false',
  'and neither result moved');

-- ---------------------------------------------------------------------------
-- Reject
-- ---------------------------------------------------------------------------

select pg_temp.judged(3, 'ta', 'strong') as ta \gset
select pg_temp.judged(3, 'tb', 'maybe') as tb \gset
select pg_temp.judged(3, 'tc', 'strong') as tc \gset
select pg_temp.judged(3, 'td', 'no') as td \gset
select pg_temp.q('select pg_catalog.count(*)::text from app.contact_safety_subjects') as subjects_before \gset
select pg_temp.untouched() as reject_before_untouched \gset

select is(pg_temp.reject(3, :'ta'::uuid, array['wrong_level'], null, 1500), 'rejected',
  'a rejection with a pick is accepted');
select pg_temp.last_decision() as ta_decision \gset
select is(pg_temp.q(pg_catalog.format($q$select decision_row.decision || ':' || decision_row.quick_picks::text || ':'
    || coalesce(decision_row.note, '-') || ':' || coalesce(decision_row.candidacy_id::text, '-') || ':'
    || decision_row.judge_verdict || ':' || decision_row.dwell_ms::text
  from app.autonomous_sourcing_review_decisions as decision_row where decision_row.id = %L$q$,
  :'ta_decision'::uuid)), 'rejected:{wrong_level}:-:-:strong:1500',
  'the decision has the pick, no candidacy and the dwell time');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.candidacies where person_id = %L)::text
    || ':' || (select status from app.autonomous_sourcing_results where id = %L)
    || ':' || (select pg_catalog.count(*) from app.contact_safety_subjects)$q$,
  pg_temp.person_of(:'ta'::uuid), :'ta'::uuid)), '0:rejected:' || :'subjects_before',
  'a rejection opens no candidacy and takes no contact safety subject');
select is(pg_temp.untouched(), :'reject_before_untouched',
  'it wrote no outbox event, campaign, membership, feedback event, review action or job run');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':' || (min(after_json ->> 'decisionId'))
  from app.audit_events where action = 'autonomous_sourcing.result_rejected' and resource_id = %L$q$,
  :'ta'::uuid)), '1:' || :'ta_decision', 'one audit row names the decision');
select is(pg_temp.reject(3, :'tb'::uuid, '{}', 'Not a fit for this team SECRETREJECT'), 'rejected',
  'a note alone is a reason');
select is(pg_temp.q(pg_catalog.format($q$select (after_json::text not like '%%SECRETREJECT%%')::text
  from app.audit_events where action = 'autonomous_sourcing.result_rejected' and resource_id = %L$q$,
  :'tb'::uuid)), 'true', 'and never reaches the audit row');
select is(pg_temp.qload(3), 'loaded', 'the queue reloads');
select ok(pg_temp.queue_order() not like '%' || :'ta' || '%' and pg_temp.queue_order() not like '%' || :'tb' || '%',
  'rejected results leave the queue');
select is((select (decided.entry ->> 'decision') || ':' || (decided.entry ->> 'canApprove') || ':'
    || coalesce(decided.entry ->> 'candidacyId', '-') || ':' || (decided.entry ->> 'quickPicks')
  from qres, pg_catalog.jsonb_array_elements(qres.decided) as decided(entry)
  where decided.entry ->> 'resultId' = :'ta'),
  'rejected:true:-:["wrong_level"]', 'the decided list offers to approve a rejection');
select is(pg_temp.pload(3, :'ta'::uuid), 'loaded', 'a rejected result''s profile can still be read');

-- A rejection with no pick and no note is refused, and nothing is written.
select pg_temp.safety() as tc_before_safety \gset
select is(pg_temp.reject(3, :'tc'::uuid, '{}', null), 'reason_required', 'no pick and no note is refused');
select is(pg_temp.reject(3, :'tc'::uuid, '{}', '   '), 'reason_required', 'a blank note is no note');
select is(pg_temp.reject(3, :'tc'::uuid, '{}', pg_catalog.chr(160) || pg_catalog.chr(8195)),
  'reason_required', 'whatever kind of space it is made of');
select is(pg_temp.reject(3, :'tc'::uuid, array['other']), 'reason_required', 'other needs a note');
select is(pg_temp.reject(3, :'tc'::uuid, array['great_fit']), 'reason_invalid', 'an approval pick is refused');
select is(pg_temp.reject(3, :'tc'::uuid, array['location', 'location']), 'reason_invalid', 'a pick named twice is refused');
select is(pg_temp.reject(3, :'tc'::uuid, array['location'], pg_catalog.repeat('x', 2001)), 'note_too_long',
  'a note over 2000 characters is refused');
select is(pg_temp.reject(3, :'tc'::uuid, array['location'], null, 3600001), 'invalid_request',
  'a dwell time over an hour is refused');
select is(pg_temp.reject(3, :'tc'::uuid, null), 'invalid_request', 'no list of picks is refused');
select is(pg_temp.reject(3, :'tc'::uuid, array['location'], null, 4200, null), 'invalid_request',
  'no idempotency key is refused');
select is(pg_temp.rstate(:'tc'::uuid) || ':' || pg_temp.safety(), 'queued:false:' || :'tc_before_safety',
  'none of those refusals decided the result or kept a record');
select is(pg_temp.reject(3, :'tc'::uuid, array['location'], pg_catalog.repeat('x', 2000)), 'rejected',
  'a note of exactly 2000 characters is accepted');
select pg_temp.last_decision() as tc_decision \gset

select is(pg_temp.reject(3, :'tc'::uuid, array['location']), 'already_decided', 'a rejection is not made twice');
select is(pg_temp.reject(2, :'ra'::uuid, array['location']), 'already_decided', 'an approved result cannot be rejected');
select is(pg_temp.reject(3, :'td'::uuid, array['location']), 'not_reviewable', 'a hidden result cannot be rejected');
select is(pg_temp.reject(3, pg_catalog.gen_random_uuid(), array['location']), 'not_found', 'a result that does not exist is not found');
select is(pg_temp.reject(3, :'qd'::uuid, array['location']), 'not_found', 'a result of another Role is not found');
select is(pg_temp.reject(3, :'tb'::uuid, array['location'], null, 4200, pg_catalog.gen_random_uuid(), 12),
  'actor_forbidden', 'a revoked Member is refused');
select is(pg_temp.reject(3, :'tb'::uuid, array['location'], null, 4200, pg_catalog.gen_random_uuid(), 11, 13),
  'actor_forbidden', 'a Member id with another Member''s sign-in is refused');
select pg_catalog.gen_random_uuid() as td_key \gset
select pg_temp.judged(3, 'te', 'strong') as te \gset
select is(pg_temp.reject(3, :'te'::uuid, array['job_hopper'], null, 4200, :'td_key'::uuid), 'rejected',
  'a keyed rejection is accepted');
select pg_temp.last_decision() as te_decision \gset
select is(pg_temp.reject(3, :'te'::uuid, array['job_hopper'], null, 4200, :'td_key'::uuid), 'replayed',
  'the same request again replays');
select is((select (calls.decision_id = :'te_decision'::uuid and calls.was_replayed)::text
  from calls order by n desc limit 1), 'true', 'with the first decision');
select is(pg_temp.reject(3, :'te'::uuid, array['location'], null, 4200, :'td_key'::uuid), 'idempotency_conflict',
  'the same key for another request conflicts');
select is(pg_temp.approve(3, :'te'::uuid, p_key => :'td_key'::uuid), 'idempotency_conflict',
  'and so does the same key for an approval');

-- ---------------------------------------------------------------------------
-- A changed mind is a new decision
-- ---------------------------------------------------------------------------

select pg_temp.judged(3, 'ua', 'strong') as ua \gset
select pg_temp.reject(3, :'ua'::uuid, array['job_hopper'], 'Moves a lot') as ignored \gset
select pg_temp.last_decision() as ua_rejection \gset
select pg_temp.q(pg_catalog.format('select pg_catalog.to_jsonb(decision_row)::text from app.autonomous_sourcing_review_decisions as decision_row where id = %L',
  :'ua_rejection'::uuid)) as ua_rejection_row \gset
select is(pg_temp.approve(3, :'ua'::uuid), 'state_conflict',
  'approving a rejected result without naming the rejection is stale');
select is(pg_temp.approve(3, :'ua'::uuid, p_expected => pg_catalog.gen_random_uuid()), 'state_conflict',
  'and so is naming another decision');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.candidacies where person_id = %L)::text$q$,
  pg_temp.person_of(:'ua'::uuid))), '0', 'a stale attempt opens nothing');
select is(pg_temp.approve(3, :'ua'::uuid, :'ua_rejection'::uuid, array['great_fit']), 'approved',
  'a rejected result is approved by a new decision that names the rejection');
select pg_temp.last_decision() as ua_approval, pg_temp.last_candidacy() as ua_candidacy \gset
select is(pg_temp.q(pg_catalog.format($q$select decision_row.decision || ':' || decision_row.supersedes_decision_id::text
    || ':' || (decision_row.candidacy_id = %L::uuid)::text
  from app.autonomous_sourcing_review_decisions as decision_row where decision_row.id = %L$q$,
  :'ua_candidacy'::uuid, :'ua_approval'::uuid)), 'approved:' || :'ua_rejection' || ':true',
  'the approval supersedes the rejection and carries the candidacy');
select is(pg_temp.q(pg_catalog.format('select pg_catalog.to_jsonb(decision_row)::text from app.autonomous_sourcing_review_decisions as decision_row where id = %L',
  :'ua_rejection'::uuid)), :'ua_rejection_row', 'the rejection row is unchanged');
select is(pg_temp.q(pg_catalog.format($q$select candidacy_row.origin || ':' || candidacy_row.current_pipeline_state::text
  from app.candidacies as candidacy_row where candidacy_row.id = %L$q$, :'ua_candidacy'::uuid)),
  'autonomous_sourcing:cpl_approved', 'the candidacy opens with the autonomous origin and is approved');
select is(pg_temp.rstate(:'ua'::uuid), 'approved:false', 'the result is approved');
select is(pg_temp.qload(3), 'loaded', 'the queue reloads');
select is((select pg_catalog.count(*)::integer from qres, pg_catalog.jsonb_array_elements(qres.decided) as decided(entry)
    where decided.entry ->> 'resultId' = :'ua')
  || ':' || (select decided.entry ->> 'decision' from qres, pg_catalog.jsonb_array_elements(qres.decided) as decided(entry)
    where decided.entry ->> 'resultId' = :'ua'), '1:approved',
  'the decided list shows the current decision only');
select is(pg_temp.approve(3, :'ua'::uuid, :'ua_rejection'::uuid), 'already_approved',
  'a second approval is already approved');
select is(pg_temp.reject(3, :'ua'::uuid, array['location']), 'already_decided', 'and the approval cannot be rejected');

-- A rejected person who is suppressed or in the pipeline by now cannot be approved.
select pg_temp.judged(3, 'va', 'strong') as va \gset
select pg_temp.judged(3, 'vb', 'strong') as vb \gset
select pg_temp.reject(3, :'va'::uuid, array['location']) as ignored \gset
select pg_temp.last_decision() as va_rejection \gset
select pg_temp.reject(3, :'vb'::uuid, array['location']) as ignored \gset
select pg_temp.last_decision() as vb_rejection \gset
select pg_temp.x(pg_catalog.format($q$insert into app.company_suppressions (company_id, person_id, reason,
    source_type, created_by_actor_kind, created_by_member_id)
  values (%L, %L, 'client_dnc', 'review_fixture', 'member', %L)$q$,
  pg_temp.tid(21), pg_temp.person_of(:'va'::uuid), pg_temp.tid(11)));
select pg_temp.x(pg_catalog.format($q$select 1 from private.open_candidacy(%L, %L, 'system', null,
  null, null, null, 'review_fixture', null, pg_catalog.now(), null, null)$q$,
  pg_temp.tid(300), pg_temp.person_of(:'vb'::uuid)));
select pg_temp.safety() as v_before_safety \gset
select is(pg_temp.approve(3, :'va'::uuid, :'va_rejection'::uuid), 'suppressed',
  'a rejected person put on the do-not-contact list is refused');
select is(pg_temp.approve(3, :'vb'::uuid, :'vb_rejection'::uuid), 'already_in_pipeline',
  'a rejected person who entered the pipeline is refused');
select is(pg_temp.safety(), :'v_before_safety', 'neither leaves anything behind');
select is(pg_temp.qload(3), 'loaded', 'the queue reloads again');
select is((select pg_catalog.string_agg(decided.entry ->> 'canApprove', ',' order by decided.entry ->> 'fullName')
  from qres, pg_catalog.jsonb_array_elements(qres.decided) as decided(entry)
  where decided.entry ->> 'resultId' in (:'va', :'vb')), 'false,false',
  'the decided list stops offering to approve them');

-- ---------------------------------------------------------------------------
-- A long queue is cut at fifty cards and says so
-- ---------------------------------------------------------------------------

select pg_temp.judged(6, 'long' || n::text, case when n <= 3 then 'strong' else 'maybe' end, 100 - n)
from pg_catalog.generate_series(1, 52) as long_result(n);
select is(pg_temp.qload(6), 'loaded', 'a Role with fifty-two waiting people loads');
select is((select qres.summary::text from qres),
  pg_catalog.jsonb_build_object('waitingCount', 52, 'strongCount', 3, 'maybeCount', 49,
    'suppressedCount', 0, 'inPipelineCount', 0, 'truncated', true)::text,
  'the summary counts every waiting person and says the list was cut');
select is((select pg_catalog.jsonb_array_length(qres.cards) from qres), 50,
  'the list holds fifty cards');
select is((select pg_catalog.count(*)::integer from qres,
    pg_catalog.jsonb_array_elements(qres.cards) with ordinality as card(entry, position)
  where card.position <= 3 and card.entry ->> 'verdict' = 'strong'), 3,
  'the strong ones lead the cut list');

-- ---------------------------------------------------------------------------
-- An autonomously approved candidate publishes like any other
-- ---------------------------------------------------------------------------

select pg_temp.judged(4, 'pa', 'strong') as pa \gset
select pg_temp.x(pg_catalog.format($q$
  insert into app.campaigns (id, company_id, role_id, created_by_member_id)
  values (%L, %L, %L, %L);
  insert into app.campaign_versions (id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
  values (%L, %L, %L, 1, 1, %L, 'cpl_edited', pg_catalog.repeat('a', 64));
  insert into app.campaign_steps (campaign_version_id, position, day_offset, subject_template,
    body_template, template_variables_json)
  values (%L, 1, 0, 'Synthetic subject', '<p>Synthetic copy.</p>', '[]'),
    (%L, 2, 3, null, '<p>Synthetic copy.</p>', '[]');
  update app.campaigns set current_version_id = %L, client_reviewed_version_id = %L,
    client_reviewed_by_member_id = %L, client_reviewed_at = pg_catalog.now() where id = %L$q$,
  pg_temp.tid(9001), pg_temp.tid(21), pg_temp.tid(400), pg_temp.tid(11),
  pg_temp.tid(9002), pg_temp.tid(9001), pg_temp.tid(21), pg_temp.tid(11),
  pg_temp.tid(9002), pg_temp.tid(9002), pg_temp.tid(9002), pg_temp.tid(9002), pg_temp.tid(11),
  pg_temp.tid(9001)));
select is(pg_temp.approve(4, :'pa'::uuid, p_picks => array['great_fit']), 'approved',
  'a result is approved for a Role that has a reviewed campaign');
select pg_temp.last_candidacy() as pa_candidacy \gset
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.campaign_memberships)::text
    || ':' || (select pg_catalog.count(*) from app.campaigns where role_id = %L)::text$q$, pg_temp.tid(400))),
  '0:1', 'approving made no membership and no new campaign');
select is(pg_temp.q(pg_catalog.format('select private.sourcing_approval_origin_complete(%L)::text', :'pa_candidacy'::uuid)),
  'true', 'the publish gate accepts an approval that is not a review action');

set local role provena_web;
select is((select ready.row_json ->> 'scoringComplete'
  from private.load_ready_pool(pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(400)) as ready(outcome, row_json)
  where ready.row_json ->> 'candidacyId' = :'pa_candidacy'), 'true',
  'the Ready pool lists the candidate as complete');
select outcome as publish_outcome, published_count as publish_count
from private.publish_campaign_members(pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(400),
  array[:'pa_candidacy'::uuid], 'review-publish-1', pg_catalog.gen_random_uuid()) \gset
reset role;
select is(:'publish_outcome'::text, 'published'::text, 'publishing accepts the autonomous approval');
select is(:'publish_count'::integer, 1, 'and publishes it');
select is(pg_temp.q(pg_catalog.format($q$select candidacy_row.current_pipeline_state::text || ':' || candidacy_row.origin || ':'
    || (select pg_catalog.count(*) from app.campaign_memberships where candidacy_id = candidacy_row.id)::text
  from app.candidacies as candidacy_row where candidacy_row.id = %L$q$, :'pa_candidacy'::uuid)),
  'published:autonomous_sourcing:1', 'the candidate is published, has one membership and keeps its origin');

-- ---------------------------------------------------------------------------
-- PRO-671. The version-4 queue read: each card's level, fit and the band it was judged against
-- ---------------------------------------------------------------------------

create function pg_temp.qload4(p_role integer, p_member integer default 11) returns text
language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_review_queue_v4(pg_temp.tid(p_member),
    pg_temp.auth(p_member), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  delete from qres;
  insert into qres values (r.outcome, r.summary_json, r.cards_json, r.decided_json);
  return r.outcome;
end
$function$;
create function pg_temp.seniority_of(p_result uuid, p_level text, p_fit text) returns void
language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_judgements
    set seniority_level = %L, seniority_fit = %L where result_id = %L$q$, p_level, p_fit, p_result))
$function$;
create function pg_temp.v3_part(p_role integer, p_column text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select r.%I::text
    from private.load_autonomous_sourcing_review_queue_v3(%L, %L, %L) as r$q$,
    p_column, pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.seniority_card(p_result uuid) returns jsonb language sql as $function$
  select card.entry -> 'seniority'
  from qres, pg_catalog.jsonb_array_elements(qres.cards) as card(entry)
  where card.entry ->> 'resultId' = p_result::text
$function$;
grant execute on function pg_temp.qload4(integer, integer),
  pg_temp.seniority_of(uuid, text, text), pg_temp.v3_part(integer, text),
  pg_temp.seniority_card(uuid) to public;

select pg_temp.judged(9, 'band-old', 'strong', 50) as band_old \gset
select pg_temp.judged(9, 'band-within', 'strong', 40) as band_within \gset
select pg_temp.judged(9, 'band-unknown', 'maybe', 30) as band_unknown \gset
select pg_temp.judged(9, 'band-above', 'no', 20, 'queued') as band_above \gset
select pg_temp.judged(9, 'band-below', 'no', 10, 'queued') as band_below \gset
select pg_temp.seniority_of(:'band_within'::uuid, 'senior', 'within');
select pg_temp.seniority_of(:'band_unknown'::uuid, null, 'unknown');
select pg_temp.seniority_of(:'band_above'::uuid, 'lead', 'above');
select pg_temp.seniority_of(:'band_below'::uuid, null, 'below');

select is(pg_temp.qload4(9), 'loaded', 'the version-4 read loads a Role with five waiting cards');
select is((select qres.summary::text from qres), pg_temp.v3_part(9, 'summary_json'),
  'the summary is the version-3 summary');
select is((select pg_catalog.count(*)::integer from qres,
    pg_catalog.jsonb_array_elements(qres.cards) as card(entry)
  where (select pg_catalog.array_agg(card_key.key order by card_key.key collate "C")
    from pg_catalog.jsonb_object_keys(card.entry) as card_key(key))
    @> array['seniority']::text[]), 5,
  'every card has the seniority key');
select is(pg_temp.seniority_card(:'band_old'::uuid),
  '{"band": null, "fit": null, "level": null}'::jsonb,
  'a judgement made before the band existed has a null level, fit and band');
select is(pg_temp.seniority_card(:'band_within'::uuid),
  '{"band": {"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3},
    "fit": "within", "level": "senior"}'::jsonb,
  'a person inside the band has the level, the fit and the band of the judgement''s version');
select is(pg_temp.seniority_card(:'band_unknown'::uuid),
  '{"band": {"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3},
    "fit": "unknown", "level": null}'::jsonb,
  'an unknown fit has no level and still names the band');
select is(pg_temp.seniority_card(:'band_above'::uuid) ->> 'fit' || ':'
    || (pg_temp.seniority_card(:'band_above'::uuid) ->> 'level'),
  'above:lead', 'a person above the band has a level and the fit above');
select is(pg_temp.seniority_card(:'band_below'::uuid) ->> 'fit' || ':'
    || coalesce(pg_temp.seniority_card(:'band_below'::uuid) ->> 'level', '-'),
  'below:-', 'a person below the band decided by the work dates has no level');
select is((select pg_catalog.jsonb_agg(card.entry - 'seniority' order by card.position)::text
  from qres, pg_catalog.jsonb_array_elements(qres.cards) with ordinality as card(entry, position)),
  pg_temp.v3_part(9, 'cards_json'),
  'apart from the new key every card, in its order, is the version-3 card');
select is((select qres.decided::text from qres), pg_temp.v3_part(9, 'decided_json'),
  'and the decided list is the version-3 list');

-- The band is the judgement's own, whatever the Role's newer version says.
select pg_temp.x(pg_catalog.format($q$alter table app.role_brain_versions
  disable trigger role_brain_versions_immutable;
  update app.role_brain_versions set seniority_band_json
    = '{"levelMax": "executive", "levelMin": "director", "yearsMax": 30, "yearsMin": 12}'::jsonb
  where role_brain_id = (select brain_row.id from app.role_brains as brain_row
    where brain_row.role_id = %L) and version_number = 2;
  alter table app.role_brain_versions enable trigger role_brain_versions_immutable$q$,
  pg_temp.tid(900)));
select is(pg_temp.qload4(9), 'loaded', 'the read still loads after the Role''s newer version took another band');
select is(pg_temp.seniority_card(:'band_within'::uuid) -> 'band' ->> 'levelMin', 'mid',
  'the card still shows the band its judgement read');

-- Refusals and actors answer as the version-3 read does.
select is(pg_temp.qload4(9, 12), 'actor_forbidden', 'a revoked Member is forbidden');
select is((select (qres.cards is null and qres.summary is null and qres.decided is null)::text
  from qres), 'true', 'and carries no cards, summary or decisions');
set local role provena_web;
select is((select outcome from private.load_autonomous_sourcing_review_queue_v4(
    pg_temp.tid(11), pg_temp.auth(11), pg_catalog.gen_random_uuid())),
  'role_not_found', 'an unknown Role is not found');
reset role;


select has_function('private','load_autonomous_sourcing_review_queue_v5',array['uuid','uuid','uuid','boolean'],
  'the budget-aware queue has an explicit reveal parameter');
set local role provena_migrator;
select pg_temp.mk_role(99);
reset role;
create temporary table compensation_review_result on commit drop as select pg_temp.judged(99, 'Compensation fixture') as id;
grant select on compensation_review_result to public;

create temporary table compensation_claim(estimate_id uuid,payload jsonb) on commit drop;
grant all on compensation_claim to public;
set local role provena_migrator;
insert into compensation_claim(estimate_id) select e.id from app.candidate_compensation_estimates e join app.autonomous_sourcing_results r on r.profile_snapshot_id=e.profile_snapshot_id where r.id=(select id from compensation_review_result);
reset role;
set local role provena_worker;
update compensation_claim set payload=private.claim_candidate_compensation(estimate_id);
select is((select payload->>'outcome' from compensation_claim),'busy','an active cycle keeps compensation queued');
select ok((select (payload->>'retryAt')::timestamptz>pg_catalog.transaction_timestamp() and (payload->>'retryAt')::timestamptz<=pg_catalog.transaction_timestamp()+interval '30 seconds' from compensation_claim),'source admission gives a bounded future recheck');
select is((select private.dead_letter_candidate_compensation(estimate_id)->>'outcome' from compensation_claim),'busy','source waiting cannot exhaust a queued estimate');
reset role;
select is(pg_temp.q('select status || ' || pg_catalog.quote_literal(':') || ' || charged_micro_usd::text || ' || pg_catalog.quote_literal(':') || ' || (ai_run_id is null)::text from app.candidate_compensation_estimates where id=' || pg_catalog.quote_literal((select estimate_id from compensation_claim))),'queued:0:true','an active source reserves nothing and creates no AI attempt');
set local role provena_migrator;
update app.autonomous_sourcing_cycles set status='completed',completed_at=pg_catalog.transaction_timestamp() where role_id=pg_temp.tid(9900);
select is((select cost_micro_usd from app.autonomous_sourcing_cycles where role_id=pg_temp.tid(9900)),0::bigint,'waiting leaves the cycle discovery budget unchanged');
reset role;
set local role provena_worker;
update compensation_claim set payload=private.claim_candidate_compensation(estimate_id);
select is((select payload->>'outcome' from compensation_claim),'claimed','the prospective estimate is admitted once after its cycle finishes');
select is((select private.claim_candidate_compensation(estimate_id)->>'outcome' from compensation_claim),'busy','a duplicate worker cannot dispatch another paid call');
select is((select private.settle_candidate_compensation(estimate_id,pg_catalog.gen_random_uuid(),null,null,0,0,0,'calculated') from compensation_claim),'stale','a forged worker claim cannot settle the estimate');
select is((select private.settle_candidate_compensation(estimate_id,(payload->>'claimToken')::uuid,null,null,0,0,0,'calculated') from compensation_claim),'settled','a known no-call result can release its reserved charge');
select is((select private.claim_candidate_compensation(estimate_id)->>'outcome' from compensation_claim),'settled','a settled estimate cannot be inferred a second time');
reset role;
select is(pg_temp.q('select charged_micro_usd::text from app.candidate_compensation_estimates where id=' || pg_catalog.quote_literal((select estimate_id from compensation_claim))),'0','a known no-call result has zero charge');
select is(pg_temp.q('select cost_calculation_status || ' || pg_catalog.quote_literal(':') || ' || cost_micro_usd::text from app.ai_runs where id=(select ai_run_id from app.candidate_compensation_estimates where id=' || pg_catalog.quote_literal((select estimate_id from compensation_claim)) || ')'),'calculated:0','the AI cost ledger records the known zero cost');

set local role provena_migrator;
update app.autonomous_sourcing_cycles set compensation_policy_json =
  '{"budgets":[{"basis":"total","currency":"CAD","period":"annual","min":200000,"max":250000}],"source":"search_override","roleBrainVersionId":null}'::jsonb
where role_id=pg_temp.tid(9900);
update app.candidate_compensation_estimates set status='completed',completed_at=pg_catalog.transaction_timestamp(),
  estimate_json='{"schemaVersion":1,"currency":"CAD","currentRole":{"employer":"Example Software","title":"Software Engineer"},"base":{"status":"estimated","range":{"min":310000,"max":370000},"confidence":4,"confidenceReason":"role_and_market_clear"},"bonus":{"status":"estimated","range":{"min":0,"max":0},"confidence":4,"confidenceReason":"role_and_market_clear"},"equity":{"status":"estimated","range":{"min":0,"max":0},"confidence":4,"confidenceReason":"role_and_market_clear"},"total":{"status":"estimated","range":{"min":310000,"max":370000},"confidence":4,"confidenceReason":"role_and_market_clear"}}'::jsonb
where profile_snapshot_id=(select profile_snapshot_id from app.autonomous_sourcing_results where id=(select id from compensation_review_result));
reset role;
set local role provena_web;
select is((select (summary_json->>'waitingCount')::integer from private.load_autonomous_sourcing_review_queue_v5(pg_temp.tid(11),pg_temp.auth(11),pg_temp.tid(9900),false)),0,
  'a confident full-range breach is omitted from the waiting count');
select is((select (summary_json->>'aboveBudgetCount')::integer from private.load_autonomous_sourcing_review_queue_v5(pg_temp.tid(11),pg_temp.auth(11),pg_temp.tid(9900),false)),1,
  'the omitted person has a separate reveal count');
select is((select pg_catalog.jsonb_array_length(cards_json) from private.load_autonomous_sourcing_review_queue_v5(pg_temp.tid(11),pg_temp.auth(11),pg_temp.tid(9900),false)),0,
  'the default queue hides the above-budget card');
select is((select pg_catalog.jsonb_array_length(cards_json) from private.load_autonomous_sourcing_review_queue_v5(pg_temp.tid(11),pg_temp.auth(11),pg_temp.tid(9900),true)),1,
  'the explicit reveal restores the card without a decision');
select is((select outcome from private.load_autonomous_sourcing_review_queue_v5(pg_temp.tid(11),pg_temp.auth(12),pg_temp.tid(9900),true)),'actor_forbidden',
  'revealing above-budget candidates preserves actor authorization');
reset role;
set local role provena_migrator;
update app.candidate_compensation_estimates set estimate_json=pg_catalog.jsonb_set(estimate_json,'{total,confidence}','3'::jsonb)
where profile_snapshot_id=(select profile_snapshot_id from app.autonomous_sourcing_results where id=(select id from compensation_review_result));
reset role;
set local role provena_web;
select is((select (summary_json->>'waitingCount')::integer from private.load_autonomous_sourcing_review_queue_v5(pg_temp.tid(11),pg_temp.auth(11),pg_temp.tid(9900),false)),1,
  'a low-confidence breach stays visible');
reset role;


set local role provena_migrator;
update app.person_profile_snapshots set profile_json='{"redacted":true}'::jsonb,profile_redacted_at=pg_catalog.transaction_timestamp()
where id=(select profile_snapshot_id from app.autonomous_sourcing_results where id=(select id from compensation_review_result));
reset role;
select is(pg_temp.q('select status || ' || pg_catalog.quote_literal(':') || ' || (estimate_json is null)::text from app.candidate_compensation_estimates where id=' || pg_catalog.quote_literal((select estimate_id from compensation_claim))),'redacted:true','source redaction erases the derived compensation');
set local role provena_worker;
select is((select private.settle_candidate_compensation(estimate_id,(payload->>'claimToken')::uuid,null,null,0,0,0,'calculated') from compensation_claim),'stale','a late worker cannot restore a redacted estimate');
reset role;

select * from finish();
rollback;
