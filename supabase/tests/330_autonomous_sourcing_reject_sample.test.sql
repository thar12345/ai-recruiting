-- PRO-645. The reject sample: when a cycle ends the database draws the sample of
-- the results the judge turned away, as many as the cycle's policy version says,
-- in a fixed order and once. A drawn result stays hidden and is marked, the review
-- doors admit it through one predicate, and the second queue read lists it after
-- the strong and maybe cards. A result the draw did not pick stays unreviewable
-- everywhere.
begin;
select plan(135);

create temporary table sample_objects (signature text primary key, runtime_role text) on commit drop;
insert into sample_objects (signature, runtime_role) values
  ('private.load_autonomous_sourcing_review_queue_v2(uuid, uuid, uuid)', 'provena_web'),
  ('private.draw_autonomous_sourcing_reject_sample(uuid, timestamp with time zone)', null),
  ('private.autonomous_sourcing_result_reviewable(text, boolean)', null);
grant select on sample_objects to public;

select has_function('private', 'load_autonomous_sourcing_review_queue_v2',
  array['uuid', 'uuid', 'uuid'], 'the second queue read exists');
select has_function('private', 'draw_autonomous_sourcing_reject_sample',
  array['uuid', 'timestamp with time zone'], 'the draw helper exists');
select has_function('private', 'autonomous_sourcing_result_reviewable',
  array['text', 'boolean'], 'the two-argument reviewable predicate exists');
select hasnt_function('private', 'autonomous_sourcing_result_reviewable', array['text'],
  'the one-argument reviewable predicate is gone');
select is((select pg_catalog.count(*)::integer
  from sample_objects as object
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object.signature, 'EXECUTE')
    is distinct from (object.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the second queue read runs only as the web runtime, and the helper and predicate as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('draw_autonomous_sourcing_reject_sample',
      'autonomous_sourcing_result_reviewable', 'load_autonomous_sourcing_review_queue_v2')
    and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'no function name was cut at 63 characters');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_policy_versions_reject_sample_check',
      'autonomous_sourcing_cycles_reject_sample_drawn_check',
      'autonomous_sourcing_results_reject_sample_check')
    and constraint_row.convalidated),
  3, 'the three checks exist and are validated');
select is((select pg_catalog.max(pg_catalog.char_length(constraint_row.conname))::integer
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_policy_versions_reject_sample_check',
      'autonomous_sourcing_cycles_reject_sample_drawn_check',
      'autonomous_sourcing_results_reject_sample_check')) < 63, true,
  'no check name was cut at 63 characters');

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000033001'),
  ('00000000-0000-4000-8000-000000033002'),
  ('00000000-0000-4000-8000-000000033003');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000330' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text) to public;-- ---------------------------------------------------------------------------
-- Fixtures: Companies, Members, Roles with an approved Role Brain.
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000033001',
   'review-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000033002',
   'review-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000033003',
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
    pg_temp.tid(11), '00000000-0000-4000-8000-000000033001', pg_temp.tid(p_role * 100),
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
  select ('00000000-0000-4000-8000-0000000330' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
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
select ok(pg_temp.q($q$select (exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261121174920'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null))::text$q$)::boolean,
  'the revision row keeps the ledger floor');

-- ---------------------------------------------------------------------------
-- Columns, defaults and checks
-- ---------------------------------------------------------------------------

select col_default_is('app', 'autonomous_sourcing_policy_versions', 'reject_sample_percent', '10',
  'the share defaults to 10 percent');
select col_default_is('app', 'autonomous_sourcing_policy_versions', 'reject_sample_max', '10',
  'the cap defaults to 10');
select has_column('app', 'autonomous_sourcing_cycles', 'reject_sample_drawn_at',
  'a cycle records when its sample was drawn');
select is(pg_temp.q($q$select (policy_row.reject_sample_percent::text || ':' || policy_row.reject_sample_max::text)
  from app.autonomous_sourcing_policy_versions as policy_row where policy_row.version_number = 1$q$),
  '10:10', 'policy version 1 reads 10 percent and a cap of 10 without an update');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    reject_sample_percent) values (90, 'migration', 1, 1, 1, 1, 101)$$),
  'autonomous_sourcing_policy_versions_reject_sample_check', 'a share over 100 percent is refused');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    reject_sample_max) values (90, 'migration', 1, 1, 1, 1, 51)$$),
  'autonomous_sourcing_policy_versions_reject_sample_check', 'a cap over 50 is refused');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
    reject_sample_percent, reject_sample_max) values (90, 'migration', 1, 1, 1, 1, 0, 0)$$),
  'ok', 'a share and a cap of zero are valid: no sample');
select is(pg_temp.trap($$insert into app.autonomous_sourcing_policy_versions (version_number, origin,
    cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle)
    values (90, 'migration', 1, 1, 1, 1)$$),
  'ok', 'an insert that names no sample columns takes the defaults');

select is(pg_temp.q($q$select pg_catalog.concat_ws(',',
    private.autonomous_sourcing_result_reviewable('queued', false)::text,
    private.autonomous_sourcing_result_reviewable('hidden', false)::text,
    private.autonomous_sourcing_result_reviewable('hidden', true)::text,
    private.autonomous_sourcing_result_reviewable('approved', true)::text,
    private.autonomous_sourcing_result_reviewable('rejected', true)::text,
    private.autonomous_sourcing_result_reviewable('hidden', null)::text,
    private.autonomous_sourcing_result_reviewable('queued', null)::text,
    private.autonomous_sourcing_result_reviewable(null, true)::text)$q$),
  'true,false,true,false,false,false,true,false',
  'a queued result and a drawn hidden one are reviewable and nothing else is');

-- ---------------------------------------------------------------------------
-- The draw at the end of a cycle
-- ---------------------------------------------------------------------------

-- What a cycle's marker and sample look like to the owner: how many of the Role's
-- results are drawn, whether the cycle's marker is set, and how many audit rows say so.
create temporary table cycle_tokens (cycle_id uuid primary key, claim_token uuid not null) on commit drop;
grant all on cycle_tokens to public;
create function pg_temp.cyc(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
    order by cycle_row.cycle_number desc limit 1$q$, pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.drawn(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_results
      where role_id = %L and reject_sample)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_cycles
      where role_id = %L and reject_sample_drawn_at is not null)::text
    || ':' || (select pg_catalog.count(*) from app.audit_events as event_row
      where event_row.action = 'autonomous_sourcing.reject_sample_drawn'
        and event_row.after_json ->> 'roleId' = %L)::text$q$,
    pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100)::text))
$function$;
-- The worker claims the cycle and ends it. A stale claim from an earlier call is replaced.
create function pg_temp.fin(p_role integer, p_stop text default null) returns text language plpgsql
as $function$
declare caller text := current_user; claimed record; ended record; cycle_ref uuid := pg_temp.cyc(p_role);
begin
  set local role provena_worker;
  select * into claimed from private.claim_autonomous_sourcing_cycle(cycle_ref);
  if claimed.claim_token is not null then
    insert into cycle_tokens (cycle_id, claim_token) values (cycle_ref, claimed.claim_token)
    on conflict (cycle_id) do update set claim_token = excluded.claim_token;
  end if;
  select * into ended from private.finalize_autonomous_sourcing_cycle(cycle_ref,
    coalesce((select entry.claim_token from cycle_tokens as entry where entry.cycle_id = cycle_ref),
      pg_catalog.gen_random_uuid()), p_stop);
  execute pg_catalog.format('set local role %I', caller);
  return ended.outcome;
end
$function$;
create function pg_temp.dead(p_role integer) returns text language plpgsql as $function$
declare caller text := current_user; ended record;
begin
  set local role provena_worker;
  select * into ended from private.dead_letter_autonomous_sourcing_cycle(pg_temp.cyc(p_role));
  execute pg_catalog.format('set local role %I', caller);
  return ended.outcome;
end
$function$;
create function pg_temp.sample(p_result uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format(
    'update app.autonomous_sourcing_results set reject_sample = true where id = %L', p_result))
$function$;
-- The ids of the Role's drawn results, in the order the draw takes them.
create function pg_temp.md5_first(p_role integer, p_cycle uuid, p_count integer) returns text
language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(pg_catalog.string_agg(picked.id::text, ',' order by picked.id), '')
    from (select result_row.id from app.autonomous_sourcing_results as result_row
      where result_row.role_id = %L and result_row.status = 'hidden'
      order by pg_catalog.md5(%L || ':' || result_row.id::text), result_row.id limit %s) as picked$q$,
    pg_temp.tid(p_role * 100), p_cycle::text, p_count))
$function$;
create function pg_temp.drawn_ids(p_role integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(pg_catalog.string_agg(id::text, ',' order by id), '')
    from app.autonomous_sourcing_results where role_id = %L and reject_sample$q$, pg_temp.tid(p_role * 100)))
$function$;
create function pg_temp.status_count(p_role integer, p_status text) returns integer language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_results
    where role_id = %L and status = %L and reject_sample$q$, pg_temp.tid(p_role * 100), p_status))::integer
$function$;
grant execute on function pg_temp.cyc(integer), pg_temp.drawn(integer), pg_temp.fin(integer, text),
  pg_temp.dead(integer), pg_temp.sample(uuid), pg_temp.md5_first(integer, uuid, integer),
  pg_temp.drawn_ids(integer), pg_temp.status_count(integer, text) to public;

-- Every cycle is opened now, so each is pinned to policy version 1.
select pg_temp.mk_cycle(n) from pg_catalog.generate_series(1, 12) as role_number(n);

select pg_temp.q($q$select pg_catalog.count(*)::text from app.sourcing_label_samples$q$) as label_samples_before \gset

-- Sizing: 100, 5, 1, 0 and 101 results judged no give 10, 1, 1, 0 and 10 drawn.
select pg_temp.judged(1, 'a' || n, 'no', n) from pg_catalog.generate_series(1, 100) as series(n);
select pg_temp.judged(2, 'b' || n, 'no', n) from pg_catalog.generate_series(1, 5) as series(n);
select pg_temp.judged(3, 'c1', 'no');
select pg_temp.judged(4, 'd1', 'strong');
select pg_temp.judged(5, 'e' || n, 'no', n) from pg_catalog.generate_series(1, 101) as series(n);
-- Role 1 also holds results the draw must never take.
select pg_temp.judged(1, 'a-strong', 'strong') as a_strong \gset
select pg_temp.judged(1, 'a-maybe', 'maybe') as a_maybe \gset
select pg_temp.judged(1, 'a-notjudged', 'no', 0, 'not_judged') as a_not_judged \gset
select pg_temp.judged(1, 'a-awaiting', 'no', 0, 'awaiting_judgement') as a_awaiting \gset
select pg_temp.cyc(1) as cycle_1 \gset
select pg_temp.cyc(2) as cycle_2 \gset
select pg_temp.cyc(5) as cycle_5 \gset

select is(pg_temp.drawn(1), '0:0:0', 'nothing is drawn while the cycle is open');
select is(pg_temp.fin(1), 'completed', 'a cycle with 100 results judged no ends');
select is(pg_temp.drawn(1), '10:1:1', 'ten of the hundred are drawn, the marker is set and one audit row says so');
select is(pg_temp.drawn_ids(1), pg_temp.md5_first(1, :'cycle_1'::uuid, 10),
  'the ones drawn are the first ten in the md5 order of the cycle and result ids');
select is(pg_temp.status_count(1, 'hidden'), 10, 'a drawn result keeps its hidden status');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_results
  where id in (%L, %L, %L, %L) and reject_sample$q$, :'a_strong'::uuid, :'a_maybe'::uuid,
  :'a_not_judged'::uuid, :'a_awaiting'::uuid)), '0',
  'a strong, maybe, not judged or waiting result is never drawn');
select is(pg_temp.q(pg_catalog.format($q$select (event_row.after_json - 'roleId')::text
  from app.audit_events as event_row where event_row.action = 'autonomous_sourcing.reject_sample_drawn'
    and event_row.resource_id = %L$q$, :'cycle_1'::uuid)),
  '{"poolCount": 100, "cycleNumber": 1, "sampleCount": 10}',
  'the audit row holds the pool and sample sizes');
select is(pg_temp.q(pg_catalog.format($q$select (pg_catalog.strpos(event_row.after_json::text, 'Quillfeather') > 0)::text
  from app.audit_events as event_row where event_row.action = 'autonomous_sourcing.reject_sample_drawn'
    and event_row.resource_id = %L$q$, :'cycle_1'::uuid)), 'false', 'it names no person');

select is(pg_temp.fin(2), 'completed', 'a cycle with 5 results judged no ends');
select is(pg_temp.drawn(2), '1:1:1', 'one is drawn: the share is rounded up');
select is(pg_temp.drawn_ids(2), pg_temp.md5_first(2, :'cycle_2'::uuid, 1), 'the first in md5 order');
select is(pg_temp.fin(3), 'completed', 'a cycle with 1 result judged no ends');
select is(pg_temp.drawn(3), '1:1:1', 'its one result is drawn');
select is(pg_temp.fin(4), 'completed', 'a cycle with no result judged no ends');
select is(pg_temp.drawn(4), '0:1:1', 'nothing is drawn, the marker is set and the empty draw is on record');
select is(pg_temp.fin(5), 'completed', 'a cycle with 101 results judged no ends');
select is(pg_temp.drawn(5), '10:1:1', 'the sample is capped at ten');
select is(pg_temp.drawn_ids(5), pg_temp.md5_first(5, :'cycle_5'::uuid, 10), 'and it is the first ten in md5 order');
select is(pg_temp.q(pg_catalog.format($q$select (event_row.after_json - 'roleId')::text
  from app.audit_events as event_row where event_row.action = 'autonomous_sourcing.reject_sample_drawn'
    and event_row.resource_id = %L$q$, :'cycle_5'::uuid)),
  '{"poolCount": 101, "cycleNumber": 1, "sampleCount": 10}', 'the pool is the 101 the judge turned away');

-- Once only: a second call of the helper, a replayed finalize and a dead-letter after finalize.
select pg_temp.q(pg_catalog.format($q$select private.draw_autonomous_sourcing_reject_sample(%L, pg_catalog.now())::text$q$,
  :'cycle_1'::uuid)) as second_draw \gset
select is(:'second_draw'::text, '0', 'a second call of the helper draws nothing');
select is(pg_temp.drawn(1), '10:1:1', 'and changes nothing');
select is(pg_temp.fin(1), 'replayed', 'finalizing the ended cycle again is a replay');
select is(pg_temp.drawn(1), '10:1:1', 'which draws nothing more');
select is(pg_temp.dead(1), 'replayed', 'dead-lettering a finalized cycle is a replay');
select is(pg_temp.drawn(1), '10:1:1', 'which draws nothing either');
select is(pg_temp.q($q$select private.draw_autonomous_sourcing_reject_sample(pg_catalog.gen_random_uuid(), pg_catalog.now())::text$q$),
  '0', 'an unknown cycle draws nothing');
select is(pg_temp.q(pg_catalog.format($q$select private.draw_autonomous_sourcing_reject_sample(%L, pg_catalog.now())::text$q$,
  pg_temp.cyc(9))), '0', 'a cycle that is still open draws nothing');
select is(pg_temp.drawn(9), '0:0:0', 'and its marker stays empty');
select is(pg_temp.trap(pg_catalog.format($$update app.autonomous_sourcing_cycles
  set reject_sample_drawn_at = pg_catalog.now() where id = %L$$, pg_temp.cyc(9))),
  'autonomous_sourcing_cycles_reject_sample_drawn_check', 'an open cycle cannot carry the marker');
select is(pg_temp.trap(pg_catalog.format($$update app.autonomous_sourcing_results
  set reject_sample = true where id = %L$$, :'a_maybe'::uuid)),
  'autonomous_sourcing_results_reject_sample_check', 'a queued result cannot carry the sample marker');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.sourcing_label_samples$q$), :'label_samples_before',
  'the draw wrote nothing to the label sample table, so it holds no retention');

-- The policy version of the cycle decides, and a result belongs to the cycle that judged it.
-- Role 7 dead-letters with 12 results judged no, so two are drawn and the cycle stays failed.
select pg_temp.judged(7, 'g' || n, 'no', n) from pg_catalog.generate_series(1, 12) as series(n);
select pg_temp.judged(7, 'g-maybe', 'maybe') as g_maybe \gset
select pg_temp.cyc(7) as cycle_7 \gset
select is(pg_temp.dead(7), 'dead_lettered', 'a cycle that ran out of retries is dead-lettered');
select is(pg_temp.drawn(7), '2:1:1', 'its sample is drawn once: the share of twelve, rounded up');
select is(pg_temp.drawn_ids(7), pg_temp.md5_first(7, :'cycle_7'::uuid, 2), 'in the same order');
select is(pg_temp.q(pg_catalog.format($q$select status from app.autonomous_sourcing_cycles where id = %L$q$,
  :'cycle_7'::uuid)), 'failed', 'and the cycle stays failed');
select is(pg_temp.dead(7), 'replayed', 'a second dead-letter is a replay');
select is(pg_temp.drawn(7), '2:1:1', 'which draws nothing');
select is(pg_temp.fin(7), 'stale', 'a failed cycle cannot be finalized');
select is(pg_temp.drawn(7), '2:1:1', 'and is not drawn again');

-- Role 8: a cycle drawn after the draw of another cycle of the same Role.
select pg_temp.judged(8, 'h' || n, 'no', n) from pg_catalog.generate_series(1, 15) as series(n);
select pg_temp.cyc(8) as cycle_8a \gset
select is(pg_temp.fin(8), 'completed', 'the first cycle of Role 8 ends with 15 results judged no');
select is(pg_temp.drawn(8), '2:1:1', 'two are drawn');
select pg_temp.drawn_ids(8) as drawn_8a \gset
select pg_temp.mk_cycle(8) as cycle_8b \gset
select pg_temp.judged(8, 'i' || n, 'no', n) from pg_catalog.generate_series(1, 3) as series(n);
select is(pg_temp.fin(8), 'completed', 'the second cycle ends with 3 more results judged no');
select is(pg_temp.drawn(8), '3:2:2', 'one more is drawn, from the second cycle''s three');
select is(pg_temp.q(pg_catalog.format($q$select (event_row.after_json - 'roleId')::text
  from app.audit_events as event_row where event_row.action = 'autonomous_sourcing.reject_sample_drawn'
    and event_row.resource_id = %L$q$, :'cycle_8b'::uuid)),
  '{"poolCount": 3, "cycleNumber": 2, "sampleCount": 1}',
  'the pool of the second cycle is its own three: the thirteen left from the first are not in it');
select is(pg_temp.q(pg_catalog.format($q$select (pg_catalog.count(*) filter (where reject_sample))::text
  from app.autonomous_sourcing_results where id in (
    select result_id from app.autonomous_sourcing_judgements where cycle_id = %L)$q$, :'cycle_8a'::uuid)),
  '2', 'and the first cycle''s sample is still its two');

-- Cycles that ended before the migration are drawn by it: an ended cycle with no
-- marker is what the backfill finds, and the same helper draws it.
select pg_temp.judged(10, 'j' || n, 'no', n) from pg_catalog.generate_series(1, 30) as series(n);
select is(pg_temp.fin(10), 'completed', 'a cycle ends');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_results set reject_sample = false
  where role_id = %L;
  update app.autonomous_sourcing_cycles set reject_sample_drawn_at = null where role_id = %L$q$,
  pg_temp.tid(1000), pg_temp.tid(1000)));
select is(pg_temp.drawn(10), '0:0:1', 'put back as the migration found it: ended and never drawn');
select pg_temp.x(pg_catalog.format($q$select private.draw_autonomous_sourcing_reject_sample(id, pg_catalog.transaction_timestamp())
  from app.autonomous_sourcing_cycles where role_id = %L and status in ('completed', 'failed')
    and reject_sample_drawn_at is null order by completed_at, id$q$, pg_temp.tid(1000)));
select is(pg_temp.drawn(10), '3:1:2', 'the backfill loop draws its three of thirty');

-- ---------------------------------------------------------------------------
-- The second queue read
-- ---------------------------------------------------------------------------

-- Role 11 holds strong, maybe and drawn results, with the ways a person can be left out.
select pg_temp.judged(11, 'qs1', 'strong', 30) as qs1 \gset
select pg_temp.judged(11, 'qs2', 'strong', 10) as qs2 \gset
select pg_temp.judged(11, 'qm1', 'maybe', 50) as qm1 \gset
select pg_temp.judged(11, 'qn1', 'no', 40) as qn1 \gset
select pg_temp.judged(11, 'qn7', 'no', 20) as qn7 \gset
select pg_temp.judged(11, 'qn2', 'no', 45) as qn2 \gset
select pg_temp.judged(11, 'qn3', 'no', 46) as qn3 \gset
select pg_temp.judged(11, 'qn4', 'no', 47) as qn4 \gset
select pg_temp.judged(11, 'qn5', 'no', 48) as qn5 \gset
select pg_temp.sample(:'qn1'::uuid);
select pg_temp.sample(:'qn7'::uuid);
select pg_temp.sample(:'qn2'::uuid);
select pg_temp.sample(:'qn3'::uuid);
select pg_temp.sample(:'qn4'::uuid);
select pg_temp.x(pg_catalog.format($q$
  insert into app.company_suppressions (company_id, person_id, reason, source_type,
    created_by_actor_kind, created_by_member_id)
  values (%L, %L, 'client_dnc', 'review_fixture', 'member', %L);
  update app.person_profile_snapshots set profile_redacted_at = pg_catalog.now(),
    profile_json = '{"redacted":true}'::jsonb where person_id = %L$q$,
  pg_temp.tid(21), pg_temp.person_of(:'qn2'::uuid), pg_temp.tid(11), pg_temp.person_of(:'qn4'::uuid)));
select pg_temp.x(pg_catalog.format($q$select 1 from private.open_candidacy(%L, %L, 'system', null,
  null, null, null, 'review_fixture', null, pg_catalog.now(), null, null)$q$,
  pg_temp.tid(1100), pg_temp.person_of(:'qn3'::uuid)));

create temporary table qres2 (outcome text, summary jsonb, cards jsonb, decided jsonb) on commit drop;
grant all on qres2 to public;
create function pg_temp.q2load(p_role integer, p_member integer default 11, p_auth integer default null)
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_web;
  select * into r from private.load_autonomous_sourcing_review_queue_v2(pg_temp.tid(p_member),
    pg_temp.auth(coalesce(p_auth, p_member)), pg_temp.tid(p_role * 100));
  execute pg_catalog.format('set local role %I', caller);
  delete from qres2;
  insert into qres2 values (r.outcome, r.summary_json, r.cards_json, r.decided_json);
  return r.outcome;
end
$function$;
create function pg_temp.q2order() returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(card.entry ->> 'resultId', ',' order by card.position), '')
  from qres2, pg_catalog.jsonb_array_elements(qres2.cards) with ordinality as card(entry, position)
$function$;
create function pg_temp.q2flags() returns text language sql as $function$
  select coalesce(pg_catalog.string_agg((card.entry ->> 'rejectSample') || '/' || (card.entry ->> 'verdict'), ','
    order by card.position), '')
  from qres2, pg_catalog.jsonb_array_elements(qres2.cards) with ordinality as card(entry, position)
$function$;
grant execute on function pg_temp.q2load(integer, integer, integer), pg_temp.q2order(), pg_temp.q2flags() to public;

select is(pg_temp.q2load(11), 'loaded', 'the second queue read loads');
select is(pg_temp.q2order(), :'qs1' || ',' || :'qs2' || ',' || :'qm1' || ',' || :'qn1' || ',' || :'qn7',
  'it lists strong, then maybe, then the drawn results, each group oldest judgement first');
select is(pg_temp.q2flags(), 'false/strong,false/strong,false/maybe,true/no,true/no',
  'rejectSample is true on the drawn results and only on them, and their verdict is no');
select is((select qres2.summary::text from qres2),
  pg_catalog.jsonb_build_object('waitingCount', 5, 'strongCount', 2, 'maybeCount', 1,
    'rejectSampleCount', 2, 'suppressedCount', 1, 'inPipelineCount', 1, 'truncated', false)::text,
  'the summary counts the waiting cards and the drawn ones, and counts the drawn person who is left out');
select is((select pg_catalog.array_agg(summary_key order by summary_key)
  from qres2, pg_catalog.jsonb_object_keys(qres2.summary) as summary(summary_key)),
  array['inPipelineCount', 'maybeCount', 'rejectSampleCount', 'strongCount', 'suppressedCount',
    'truncated', 'waitingCount'],
  'the summary has exactly the closed set of keys');
select is((select pg_catalog.array_agg(card_key order by card_key)
  from qres2, pg_catalog.jsonb_object_keys(qres2.cards -> 0) as card(card_key)),
  array['antiPatterns', 'company', 'cycleNumber', 'judgedAt', 'mustHaves', 'person', 'reason',
    'rejectSample', 'resultId', 'search', 'shownAt', 'verdict'],
  'a card has exactly the closed set of keys');
select is(((select qres2.summary ->> 'strongCount' from qres2)::integer
    + (select qres2.summary ->> 'maybeCount' from qres2)::integer
    + (select qres2.summary ->> 'rejectSampleCount' from qres2)::integer),
  (select (qres2.summary ->> 'waitingCount')::integer from qres2),
  'the strong, maybe and drawn cards add up to the waiting ones');
select ok(pg_temp.q2order() not like '%' || :'qn2' || '%', 'a drawn person on the do-not-contact list is left out');
select ok(pg_temp.q2order() not like '%' || :'qn3' || '%', 'a drawn person already in the pipeline is left out');
select ok(pg_temp.q2order() not like '%' || :'qn4' || '%', 'a drawn person whose profile is redacted is left out');
select ok(pg_temp.q2order() not like '%' || :'qn5' || '%', 'a hidden result that was not drawn is never listed');
select is((select qres2.cards -> 3 -> 'mustHaves' -> 0 ->> 'reading' from qres2), 'not_met',
  'a drawn card carries the judge''s readings like any other');
select is(pg_temp.q2load(99), 'role_not_found', 'a Role that does not exist is not found');
select is(pg_temp.q2load(11, 12), 'actor_forbidden', 'a revoked Member is refused');
select is(pg_temp.q2load(11, 11, 13), 'actor_forbidden', 'a Member id with another Member''s sign-in is refused');

-- The first queue read lists no drawn result and keeps its keys.
select is(pg_temp.qload(11), 'loaded', 'the first queue read loads');
select is(pg_temp.queue_order(), :'qs1' || ',' || :'qs2' || ',' || :'qm1',
  'it lists the strong and maybe results and no drawn one');
select is((select qres.summary::text from qres),
  pg_catalog.jsonb_build_object('waitingCount', 3, 'strongCount', 2, 'maybeCount', 1,
    'suppressedCount', 0, 'inPipelineCount', 0, 'truncated', false)::text,
  'its summary keeps its keys and counts no drawn person');
select is((select pg_catalog.array_agg(card_key order by card_key)
  from qres, pg_catalog.jsonb_object_keys(qres.cards -> 0) as card(card_key)),
  array['antiPatterns', 'company', 'cycleNumber', 'judgedAt', 'mustHaves', 'person', 'reason',
    'resultId', 'search', 'shownAt', 'verdict'],
  'and a card keeps its keys');

-- The profile and the shown door admit a drawn result and refuse a hidden one that was not drawn.
select is(pg_temp.pload(11, :'qn1'::uuid), 'loaded', 'the profile of a drawn result loads');
select is(pg_temp.pload(11, :'qn5'::uuid), 'not_found', 'the profile of a hidden result that was not drawn is not read');
select is(pg_temp.pload(11, :'qn2'::uuid), 'suppressed', 'a suppressed drawn person''s profile is not read');
select is(pg_temp.pload(11, :'qn4'::uuid), 'profile_redacted', 'a redacted drawn profile is not read');
select is(split_part(pg_temp.shown(11, :'qn1'::uuid), ':', 1), 'recorded', 'a drawn card is recorded as shown');
select is(pg_temp.rstate(:'qn1'::uuid), 'hidden:true', 'its status stays hidden');
select is(split_part(pg_temp.shown(11, :'qn1'::uuid), ':', 1), 'already_recorded', 'a second sight is already recorded');
select is(pg_temp.shown(11, :'qn5'::uuid), 'not_reviewable:-', 'a hidden result that was not drawn is not recorded');
select is(pg_temp.rstate(:'qn5'::uuid), 'hidden:false', 'and is untouched');

-- ---------------------------------------------------------------------------
-- Deciding a drawn result
-- ---------------------------------------------------------------------------

select pg_temp.judged(12, 'ds1', 'no') as ds1 \gset
select pg_temp.judged(12, 'ds2', 'no') as ds2 \gset
select pg_temp.judged(12, 'ds3', 'no') as ds3 \gset
select pg_temp.judged(12, 'ds4', 'no') as ds4 \gset
select pg_temp.judged(12, 'ds5', 'no') as ds5 \gset
select pg_temp.sample(:'ds1'::uuid);
select pg_temp.sample(:'ds2'::uuid);
select pg_temp.sample(:'ds3'::uuid);
select pg_temp.sample(:'ds4'::uuid);
select pg_temp.x(pg_catalog.format($q$
  insert into app.company_suppressions (company_id, person_id, reason, source_type,
    created_by_actor_kind, created_by_member_id)
  values (%L, %L, 'client_dnc', 'review_fixture', 'member', %L)$q$,
  pg_temp.tid(21), pg_temp.person_of(:'ds2'::uuid), pg_temp.tid(11)));
select pg_temp.x(pg_catalog.format($q$select 1 from private.open_candidacy(%L, %L, 'system', null,
  null, null, null, 'review_fixture', null, pg_catalog.now(), null, null)$q$,
  pg_temp.tid(1200), pg_temp.person_of(:'ds3'::uuid)));

-- A hidden result that was not drawn can be neither approved nor rejected.
select pg_temp.safety() as safety_before \gset
select is(pg_temp.approve(12, :'ds5'::uuid), 'not_reviewable', 'an undrawn hidden result cannot be approved');
select is(pg_temp.reject(12, :'ds5'::uuid, array['location']), 'not_reviewable',
  'nor rejected');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.candidacies where role_id = %L)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions where result_id = %L)::text$q$,
  pg_temp.tid(1200), :'ds5'::uuid)), '1:0', 'neither wrote a decision or a candidacy');
select is(pg_temp.safety(), :'safety_before', 'and no safety subject or idempotency record is left behind');

-- A drawn person on the do-not-contact list is refused with nothing written, and a drawn
-- person already in the pipeline is refused as such.
select is(pg_temp.approve(12, :'ds2'::uuid), 'suppressed', 'a suppressed drawn person cannot be approved');
select is(pg_temp.approve(12, :'ds3'::uuid), 'already_in_pipeline', 'a drawn person in the pipeline cannot be approved again');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.candidacies where role_id = %L)::text
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions where role_id = %L)::text$q$,
  pg_temp.tid(1200), pg_temp.tid(1200))), '1:0', 'neither opened a candidacy or stored a decision');
select is(pg_temp.safety(), :'safety_before', 'and neither left a safety subject behind');

-- Approving a drawn result opens a normal autonomous candidacy.
select is(pg_temp.approve(12, :'ds1'::uuid, null, array['great_fit']), 'approved', 'a drawn result is approved');
select is(pg_temp.rstate(:'ds1'::uuid), 'approved:false', 'the result is approved');
select is(pg_temp.q(pg_catalog.format($q$select candidacy_row.origin || ':' || candidacy_row.current_pipeline_state::text
  from app.candidacies as candidacy_row where candidacy_row.id = %L$q$, pg_temp.last_candidacy())),
  'autonomous_sourcing:cpl_approved', 'its candidacy is an autonomous one in the Ready pool');
select is(pg_temp.q(pg_catalog.format($q$select decision_row.decision || ':' || decision_row.reject_sample::text || ':'
    || decision_row.judge_verdict from app.autonomous_sourcing_review_decisions as decision_row
  where decision_row.id = %L$q$, pg_temp.last_decision())),
  'approved:true:no', 'the decision says it was a drawn judge rejection');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.review_actions as action_row
  join app.candidacies as candidacy_row on candidacy_row.id = action_row.candidacy_id
  where candidacy_row.role_id = %L$q$, pg_temp.tid(1200))), '0', 'it wrote no review action');
select is(pg_temp.approve(12, :'ds1'::uuid), 'already_approved', 'a second approval says it is done');
set local role provena_web;
select is((select pg_catalog.count(*)::integer from private.load_ready_pool_v2(pg_temp.tid(11),
    pg_temp.auth(11), pg_temp.tid(1200)) as pool
  where pool.row_json ->> 'origin' = 'autonomous_sourcing'), 1,
  'the Ready pool lists the approved person with the autonomous origin');
reset role;

-- Rejecting a drawn result, and a changed mind.
select is(pg_temp.reject(12, :'ds4'::uuid, array['location']), 'rejected', 'a drawn result is rejected');
select is(pg_temp.q(pg_catalog.format($q$select decision_row.decision || ':' || decision_row.reject_sample::text
  from app.autonomous_sourcing_review_decisions as decision_row where decision_row.id = %L$q$,
  pg_temp.last_decision())), 'rejected:true', 'the decision keeps the drawn marker');
select is(pg_temp.rstate(:'ds4'::uuid), 'rejected:false', 'the result is rejected');
select pg_temp.last_decision() as ds4_decision \gset
select is(pg_temp.q2load(12), 'loaded', 'the second queue read loads the decided Role');
select is((select (entry.value ->> 'rejectSample') || ':' || (entry.value ->> 'canApprove')
  from qres2, pg_catalog.jsonb_array_elements(qres2.decided) as entry(value)
  where entry.value ->> 'resultId' = :'ds4'), 'true:true',
  'the decided list says the decision was on a drawn result and that it can be approved');
select is((select pg_catalog.array_agg(decided_key order by decided_key)
  from qres2, pg_catalog.jsonb_object_keys(qres2.decided -> 0) as decided(decided_key)),
  array['canApprove', 'candidacyId', 'decidedAt', 'decidedByName', 'decision', 'decisionId',
    'fullName', 'note', 'quickPicks', 'rejectSample', 'resultId'],
  'a decided entry has exactly the closed set of keys');
select is(pg_temp.approve(12, :'ds4'::uuid, :'ds4_decision'::uuid), 'approved',
  'approving the rejection instead succeeds');
select is(pg_temp.q(pg_catalog.format($q$select decision_row.reject_sample::text || ':' || decision_row.judge_verdict
  from app.autonomous_sourcing_review_decisions as decision_row where decision_row.id = %L$q$,
  pg_temp.last_decision())), 'true:no', 'and the new decision keeps the marker');
select is(pg_temp.q(pg_catalog.format($q$select origin from app.candidacies where id = %L$q$, pg_temp.last_candidacy())),
  'autonomous_sourcing', 'with the autonomous origin');

-- ---------------------------------------------------------------------------
-- A company an exclusion covers
-- ---------------------------------------------------------------------------

select pg_temp.judged(6, 'xs1', 'no') as xs1 \gset
select pg_temp.judged(6, 'xs2', 'no') as xs2 \gset
select pg_temp.sample(:'xs1'::uuid);
select pg_temp.sample(:'xs2'::uuid);
select is(pg_temp.reject(6, :'xs1'::uuid, array['location']), 'rejected', 'a drawn result of the company is rejected first');
select pg_temp.last_decision() as xs1_decision \gset
select is(pg_temp.q2load(6), 'loaded', 'the queue is read before the company is excluded');
select is((select (qres2.summary ->> 'rejectSampleCount') || ':' || (qres2.decided -> 0 ->> 'canApprove') from qres2),
  '1:true', 'one drawn card waits and the rejection can be approved');
set local role provena_web;
select is((select added.outcome from private.add_autonomous_sourcing_exclusion(pg_temp.tid(11), pg_temp.auth(11),
    pg_temp.tid(600), null, 'Aurora Pay', null, null, pg_catalog.gen_random_uuid(),
    pg_catalog.gen_random_uuid()) as added), 'excluded', 'the Member excludes the company');
reset role;
select is(pg_temp.q2load(6), 'loaded', 'the queue is read again');
select is((select (qres2.summary ->> 'waitingCount') || ':' || (qres2.summary ->> 'rejectSampleCount')
  || ':' || (qres2.decided -> 0 ->> 'canApprove') from qres2), '0:0:false',
  'the drawn card of the excluded company is left out and its rejection can no longer be approved');
select is(pg_temp.approve(6, :'xs2'::uuid), 'not_reviewable', 'a drawn result of the excluded company cannot be approved');
select is(pg_temp.approve(6, :'xs1'::uuid, :'xs1_decision'::uuid), 'not_reviewable', 'nor can its rejection');
select is(pg_temp.shown(6, :'xs2'::uuid), 'not_reviewable:-', 'it is not recorded as shown');
select is(pg_temp.pload(6, :'xs2'::uuid), 'not_found', 'and its profile is not read');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.candidacies where role_id = %L$q$,
  pg_temp.tid(600))), '0', 'no candidacy was opened');

-- ---------------------------------------------------------------------------
-- A policy version other than the first
-- ---------------------------------------------------------------------------

-- A test-only version 2 of 50 percent and a cap of 3, current from here on, so only the
-- cycle opened after it pins it. Role 3 opens a new cycle under it.
select pg_temp.x($q$insert into app.autonomous_sourcing_policy_versions (id, version_number, origin,
  cycle_cap_micro_usd, monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle,
  reject_sample_percent, reject_sample_max) values ('a5000000-0000-4000-8000-000000000002', 2, 'migration',
  75000000, 500000000, 50, 15, 50, 3)$q$);
select pg_temp.mk_cycle(3) as cycle_3b \gset
select is(pg_temp.q(pg_catalog.format($q$select policy_row.version_number::text from app.autonomous_sourcing_cycles as cycle_row
  join app.autonomous_sourcing_policy_versions as policy_row on policy_row.id = cycle_row.policy_version_id
  where cycle_row.id = %L$q$, :'cycle_3b'::uuid)), '2', 'the new cycle pins the second version');
select pg_temp.judged(3, 'k' || n, 'no', n) from pg_catalog.generate_series(1, 20) as series(n);
select is(pg_temp.fin(3), 'completed', 'it ends with 20 results judged no');
select is(pg_temp.drawn(3), '4:2:2', 'three are drawn, from its own version''s cap of three, beside the one of the first cycle');
select is(pg_temp.q(pg_catalog.format($q$select (event_row.after_json - 'roleId')::text
  from app.audit_events as event_row where event_row.action = 'autonomous_sourcing.reject_sample_drawn'
    and event_row.resource_id = %L$q$, :'cycle_3b'::uuid)),
  '{"poolCount": 20, "cycleNumber": 2, "sampleCount": 3}', 'the audit row holds the pool and the sample');
select pg_temp.mk_cycle(2) as cycle_2b \gset
select pg_temp.judged(2, 'l' || n, 'no', n) from pg_catalog.generate_series(1, 20) as series(n);
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_cycles set policy_version_id = %L
  where id = %L$q$, 'a5000000-0000-4000-8000-000000000001'::uuid, :'cycle_2b'::uuid));
select is(pg_temp.fin(2), 'completed', 'a cycle that pins the first version while the second is current ends');
select is(pg_temp.drawn(2), '3:2:2', 'it draws the first version''s ten percent: two of twenty');

select * from finish();
rollback;
