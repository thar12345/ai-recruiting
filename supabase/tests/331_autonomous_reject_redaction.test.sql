-- PRO-645. The 30 day redaction of an unreviewed autonomous judge rejection: the
-- second door of the hourly redaction step blanks the profile snapshot, the
-- evidence quotes of the judgement and its reason, once the cycle judged the person
-- no 30 days ago and only while the result is hidden. A drawn judge rejection has
-- no exemption and is released from the sample, so nothing can approve a blanked
-- profile. Queued, approved and rejected results, and any profile something else
-- holds, are left alone.
begin;
select plan(52);

create temporary table redaction_objects (signature text primary key, runtime_role text) on commit drop;
insert into redaction_objects (signature, runtime_role) values
  ('private.redact_expired_autonomous_reject_profiles(integer, timestamp with time zone)', 'provena_worker'),
  ('private.autonomous_sourcing_expired_reject_snapshots(timestamp with time zone)', null);
grant select on redaction_objects to public;

select has_function('private', 'redact_expired_autonomous_reject_profiles',
  array['integer', 'timestamp with time zone'], 'the redaction door exists');
select has_function('private', 'autonomous_sourcing_expired_reject_snapshots',
  array['timestamp with time zone'], 'the due snapshot helper exists');
select is((select pg_catalog.count(*)::integer
  from redaction_objects as object
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object.signature, 'EXECUTE')
    is distinct from (object.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the door runs only as the worker runtime and the helper as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.proname in ('redact_expired_autonomous_reject_profiles',
      'autonomous_sourcing_expired_reject_snapshots')
    and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'no function name was cut at 63 characters');

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000033101'),
  ('00000000-0000-4000-8000-000000033102'),
  ('00000000-0000-4000-8000-000000033103');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000331' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000033101',
   'review-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000033102',
   'review-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000033103',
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
    pg_temp.tid(11), '00000000-0000-4000-8000-000000033101', pg_temp.tid(p_role * 100),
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
  select ('00000000-0000-4000-8000-0000000331' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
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
  where revision.revision = '20261121181806'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null))::text$q$)::boolean,
  'the revision row keeps the ledger floor');

-- The door as the worker, and what the owner reads back.
create function pg_temp.redact(p_batch integer default 250, p_now text default 'pg_catalog.now()')
returns text language plpgsql as $function$
declare caller text := current_user; r record;
begin
  set local role provena_worker;
  execute pg_catalog.format('select * from private.redact_expired_autonomous_reject_profiles(%s, %s)', p_batch, p_now) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r.redacted_count::text;
end
$function$;
create function pg_temp.snap(p_result uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select (snapshot_row.profile_redacted_at is not null)::text || ':'
    || (snapshot_row.profile_json = '{"redacted":true}'::jsonb)::text
    from app.autonomous_sourcing_results as result_row
    join app.person_profile_snapshots as snapshot_row on snapshot_row.id = result_row.profile_snapshot_id
    where result_row.id = %L$q$, p_result))
$function$;
create function pg_temp.flag(p_result uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result_row.status || ':' || result_row.reject_sample::text
    || ':' || result_row.lock_version::text from app.autonomous_sourcing_results as result_row
    where result_row.id = %L$q$, p_result))
$function$;
create function pg_temp.quotes(p_result uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(pg_catalog.string_agg(
      coalesce(entry.value ->> 'evidence', 'null'), '|' order by entry.value ->> 'stableKey'), '-')
    from app.autonomous_sourcing_judgements as judgement_row,
      pg_catalog.jsonb_array_elements(judgement_row.must_have_readings_json || judgement_row.anti_patterns_json)
        as entry(value)
    where judgement_row.result_id = %L$q$, p_result))
$function$;
create function pg_temp.reason(p_result uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(judgement_row.reason, 'null') || ':' || judgement_row.verdict
    from app.autonomous_sourcing_judgements as judgement_row where judgement_row.result_id = %L$q$, p_result))
$function$;
create function pg_temp.audit_count() returns integer language sql as $function$
  select pg_temp.q($q$select pg_catalog.count(*)::text from app.audit_events
    where action = 'autonomous_sourcing.reject_profiles_redacted'$q$)::integer
$function$;
create function pg_temp.sample(p_result uuid) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format(
    'update app.autonomous_sourcing_results set reject_sample = true where id = %L', p_result))
$function$;
create function pg_temp.setstatus(p_result uuid, p_status text) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format(
    'update app.autonomous_sourcing_results set status = %L where id = %L', p_status, p_result))
$function$;
grant execute on function pg_temp.redact(integer, text), pg_temp.snap(uuid), pg_temp.flag(uuid),
  pg_temp.quotes(uuid), pg_temp.reason(uuid), pg_temp.audit_count(), pg_temp.sample(uuid),
  pg_temp.setstatus(uuid, text) to public;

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

select pg_temp.mk_cycle(n) from pg_catalog.generate_series(1, 12) as series(n);

-- Forty-two days ago is past the clock, and ten minutes ago is not.
select pg_temp.judged(1, 'old-plain', 'no', 60480, null, null, null, null, '{}'::jsonb,
  '[{"stableKey": "anti_pattern:1", "evidence": "Hops jobs every year."}]'::jsonb) as old_plain \gset
select pg_temp.judged(1, 'old-sample', 'no', 60480) as old_sample \gset
select pg_temp.judged(1, 'young-plain', 'no', 10) as young_plain \gset
select pg_temp.judged(1, 'young-sample', 'no', 10) as young_sample \gset
select pg_temp.judged(1, 'old-queued', 'strong', 60480) as old_queued \gset
select pg_temp.judged(1, 'old-maybe', 'maybe', 60470) as old_maybe \gset
select pg_temp.judged(1, 'old-rejected', 'no', 60480) as old_rejected \gset
select pg_temp.judged(1, 'old-approved', 'no', 60480) as old_approved \gset
select pg_temp.sample(:'old_sample'::uuid);
select pg_temp.sample(:'young_sample'::uuid);
select pg_temp.sample(:'old_rejected'::uuid);
select pg_temp.sample(:'old_approved'::uuid);
select pg_temp.setstatus(:'old_rejected'::uuid, 'rejected');
select pg_temp.setstatus(:'old_approved'::uuid, 'approved');

select is(pg_temp.trap($$select * from private.redact_expired_autonomous_reject_profiles(0, pg_catalog.now())$$),
  '22023', 'a batch size of zero is refused');
select is(pg_temp.trap($$select * from private.redact_expired_autonomous_reject_profiles(251, pg_catalog.now())$$),
  '22023', 'a batch size over 250 is refused');
select is(pg_temp.trap($$select * from private.redact_expired_autonomous_reject_profiles(null, pg_catalog.now())$$),
  '22023', 'no batch size is refused');
select is(pg_temp.trap($$select * from private.redact_expired_autonomous_reject_profiles(10, null)$$),
  '22023', 'no clock is refused');
select is(pg_temp.snap(:'old_plain'::uuid) || '/' || pg_temp.snap(:'old_sample'::uuid), 'false:false/false:false',
  'nothing is redacted before the door runs');

select is(pg_temp.redact(), '2',
  'the door blanks the two expired hidden results, plain and drawn');
select is(pg_temp.snap(:'old_plain'::uuid), 'true:true', 'the profile of an expired hidden result is blanked');
select is(pg_temp.snap(:'old_sample'::uuid), 'true:true', 'and so is the profile of an expired drawn one: no exemption');
select is(pg_temp.snap(:'young_plain'::uuid) || '/' || pg_temp.snap(:'young_sample'::uuid),
  'false:false/false:false', 'a result judged ten minutes ago keeps its profile, drawn or not');
select is(pg_temp.snap(:'old_queued'::uuid) || '/' || pg_temp.snap(:'old_maybe'::uuid),
  'false:false/false:false', 'a queued result is never blanked, however old');
select is(pg_temp.snap(:'old_rejected'::uuid) || '/' || pg_temp.snap(:'old_approved'::uuid),
  'false:false/false:false', 'nor is a result a Member decided');

select is(pg_temp.quotes(:'old_plain'::uuid), '[redacted]|[redacted]|null',
  'the evidence quotes of its readings and its hit are replaced by the marker');
select is(pg_temp.quotes(:'old_queued'::uuid), 'Led card payment systems.|Managed a team of eight engineers.',
  'the quotes of a result that was not blanked stay');
select is(pg_temp.reason(:'old_plain'::uuid), '[redacted]:no', 'its reason is replaced by the marker and its verdict is kept');
select is(pg_temp.reason(:'old_queued'::uuid), 'The profile fits the role as the Role Brain describes it.:strong',
  'the reason of a result that was not blanked stays');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(entry.value ->> 'reading', ',' order by entry.value ->> 'stableKey')
  from app.autonomous_sourcing_judgements as judgement_row,
    pg_catalog.jsonb_array_elements(judgement_row.must_have_readings_json) as entry(value)
  where judgement_row.result_id = %L$q$, :'old_plain'::uuid)), 'not_met,cant_tell',
  'the readings themselves are kept');
select is(pg_temp.q(pg_catalog.format($q$select (entry.value -> 'evidence')::text
  from app.autonomous_sourcing_judgements as judgement_row,
    pg_catalog.jsonb_array_elements(judgement_row.must_have_readings_json) as entry(value)
  where judgement_row.result_id = %L and entry.value ->> 'reading' = 'cant_tell'$q$, :'old_plain'::uuid)),
  'null', 'a reading with no quote still has none');

select is(pg_temp.flag(:'old_sample'::uuid), 'hidden:false:1',
  'a blanked drawn result stays hidden and is released from the sample');
select is(pg_temp.flag(:'old_plain'::uuid), 'hidden:false:0', 'a result that was never drawn is not touched otherwise');
select is(pg_temp.flag(:'young_sample'::uuid), 'hidden:true:0', 'a drawn result that is not due keeps its mark');
select is(pg_temp.flag(:'old_rejected'::uuid) || '/' || pg_temp.flag(:'old_approved'::uuid),
  'rejected:true:0/approved:true:0', 'a decided result keeps its mark');

select is(pg_temp.audit_count(), 1, 'the call that blanked something wrote one audit row');
select is(pg_temp.q($q$select (event_row.after_json)::text from app.audit_events as event_row
  where event_row.action = 'autonomous_sourcing.reject_profiles_redacted'$q$),
  '{"resultCount": 2, "snapshotCount": 2, "releasedSampleCount": 1}',
  'which holds counts and no person data');
select is(pg_temp.redact(), '0', 'a second call finds nothing due');
select is(pg_temp.audit_count(), 1, 'and writes no audit row');

-- What a Member can do with a result whose profile was blanked.
select is(pg_temp.approve(1, :'old_sample'::uuid), 'not_reviewable', 'a blanked drawn result cannot be approved');
select is(pg_temp.reject(1, :'old_sample'::uuid, array['location']), 'not_reviewable', 'nor rejected');
select is(pg_temp.shown(1, :'old_sample'::uuid), 'not_reviewable:-', 'nor shown');
select is(pg_temp.pload(1, :'old_sample'::uuid), 'not_found', 'its profile is not read');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.candidacies where role_id = %L)::text
  || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions where role_id = %L)::text$q$,
  pg_temp.tid(100), pg_temp.tid(100))), '0:0', 'no candidacy or decision was written');
select is(pg_temp.q2load(1), 'loaded', 'the second queue read loads');
select is(pg_temp.q2order(), :'old_queued' || ',' || :'old_maybe' || ',' || :'young_sample',
  'the queue lists the queued results and the young drawn one, and neither blanked result');
select is((select qres2.summary ->> 'rejectSampleCount' from qres2) || ':' || (select qres2.summary ->> 'waitingCount' from qres2),
  '1:3', 'the young drawn result is the one sample left, after the strong and the maybe one');

-- The clock is 30 days after the judgement, to the instant.
select pg_temp.judged(2, 'edge-due', 'no', 43200) as edge_due \gset
select pg_temp.judged(2, 'edge-early', 'no', 43199) as edge_early \gset
select is(pg_temp.redact(), '1', 'exactly 30 days after the judgement is due');
select is(pg_temp.snap(:'edge_due'::uuid) || '/' || pg_temp.snap(:'edge_early'::uuid),
  'true:true/false:false', 'and a minute short of it is not');
select is(pg_temp.redact(10, $$pg_catalog.now() + interval '1 minute'$$), '1',
  'the clock is the one the caller passes');
select is(pg_temp.snap(:'edge_early'::uuid), 'true:true', 'so the minute that was short is due a minute later');

-- Oldest judgement first, bounded by the batch size.
select pg_temp.judged(3, 'b1', 'no', 70000) as b1 \gset
select pg_temp.judged(3, 'b2', 'no', 80000) as b2 \gset
select pg_temp.judged(3, 'b3', 'no', 90000) as b3 \gset
select is(pg_temp.redact(2), '2', 'a batch of two blanks two');
select is(pg_temp.snap(:'b3'::uuid) || '/' || pg_temp.snap(:'b2'::uuid) || '/' || pg_temp.snap(:'b1'::uuid),
  'true:true/true:true/false:false', 'the two oldest judgements first');
select is(pg_temp.redact(2), '1', 'the next call takes the one left');

-- A profile something else holds is left alone.
select pg_temp.judged(4, 'held', 'no', 60480) as held \gset
select pg_temp.x(pg_catalog.format($q$select 1 from private.open_candidacy(%L, %L, 'system', null,
  null, null, null, 'review_fixture', null, pg_catalog.now(), null, null)$q$,
  pg_temp.tid(1200), pg_temp.person_of(:'held'::uuid)));
select pg_temp.x(pg_catalog.format($q$update app.candidacies set current_profile_snapshot_id = (
    select profile_snapshot_id from app.autonomous_sourcing_results where id = %L)
  where person_id = %L$q$, :'held'::uuid, pg_temp.person_of(:'held'::uuid)));
select is(pg_temp.redact(), '0', 'a profile a candidacy still references is not due');
select is(pg_temp.snap(:'held'::uuid), 'false:false', 'and keeps its content');

-- The same profile found for two Roles is blanked only when both results are due.
select pg_temp.judged(5, 'shared', 'no', 60480) as shared_a \gset
select pg_temp.x(pg_catalog.format($q$insert into app.autonomous_sourcing_results (role_id, person_id,
    profile_snapshot_id, first_cycle_id, search_id, target_company_id, status)
  select %L, result_row.person_id, result_row.profile_snapshot_id, cycle_row.id, search_row.id,
    search_row.target_company_id, 'queued'
  from app.autonomous_sourcing_results as result_row,
    app.autonomous_sourcing_cycles as cycle_row
    join app.autonomous_sourcing_searches as search_row on search_row.cycle_id = cycle_row.id
  where result_row.id = %L and cycle_row.role_id = %L$q$, pg_temp.tid(600), :'shared_a'::uuid, pg_temp.tid(600)));
select is(pg_temp.redact(), '0', 'a profile a queued result of another Role also references is not due');
select is(pg_temp.snap(:'shared_a'::uuid), 'false:false', 'and keeps its content');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_results set status = 'rejected'
  where role_id = %L and person_id = %L$q$, pg_temp.tid(600), pg_temp.person_of(:'shared_a'::uuid)));
select is(pg_temp.redact(), '0', 'nor is it due when the other result was decided');

-- A profile already blanked is not touched again.
select is(pg_temp.redact(), '0', 'nothing is due, so the door blanks nothing');
select is(pg_temp.audit_count(), 5, 'one audit row for each call that blanked something');

select * from finish();
rollback;
