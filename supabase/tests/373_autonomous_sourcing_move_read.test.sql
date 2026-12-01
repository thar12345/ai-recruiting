-- PRO-793. Willingness to move: a second model step after the fit verdict, for the Client Placement
-- Lead alone. Five worker doors read the stage, read the employer's market facts, admit one call,
-- settle one call and close the stage; a redaction door wraps the fit judge's; one web door returns
-- the reads. A read lives in its own table, tied to a saved fit judgement that a trigger then holds,
-- and two spend helpers count its calls. Every scenario below runs in a subtransaction that is undone
-- unless it says it commits, so a few fixtures serve many attempts.
begin;
select plan(150);

create temporary table move_objects (signature text primary key, runtime_role text) on commit drop;
insert into move_objects (signature, runtime_role) values
  ('private.load_autonomous_sourcing_move_read_stage(uuid, uuid, integer)', 'provena_worker'),
  ('private.read_autonomous_sourcing_move_signals(uuid, uuid, text)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_move_read(uuid, uuid, uuid, jsonb, date)', 'provena_worker'),
  ('private.settle_autonomous_sourcing_move_read(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text)', 'provena_worker'),
  ('private.close_autonomous_sourcing_move_read_stage(uuid, uuid, text)', 'provena_worker'),
  ('private.redact_expired_autonomous_reject_profiles_v3(integer, timestamp with time zone)', 'provena_worker'),
  ('private.load_autonomous_sourcing_move_reads(uuid, uuid, uuid, uuid[])', 'provena_web'),
  ('private.autonomous_sourcing_move_read_reserve_micro_usd()', null),
  ('private.autonomous_sourcing_move_band(integer)', null),
  ('private.autonomous_sourcing_move_whole_number(jsonb, integer, integer)', null),
  ('private.autonomous_sourcing_move_iso_date(jsonb)', null),
  ('private.autonomous_sourcing_move_facts_are_valid(jsonb)', null),
  ('private.autonomous_sourcing_move_facts_have_signal(jsonb)', null),
  ('private.autonomous_sourcing_move_factors_are_valid(jsonb, jsonb)', null),
  ('private.autonomous_sourcing_move_partial_date(jsonb)', null),
  ('private.autonomous_sourcing_move_profile_employment(jsonb)', null),
  ('private.autonomous_sourcing_reject_sample_preview(uuid)', null),
  ('private.autonomous_sourcing_move_read_eligible(uuid)', null),
  ('private.finish_autonomous_sourcing_move_reads(uuid, uuid)', null),
  ('private.guard_autonomous_sourcing_move_read()', null),
  ('private.guard_autonomous_sourcing_judgement_after_move_read()', null);
grant select on move_objects to public;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000037301'), ('00000000-0000-4000-8000-000000037302');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000373' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
create function pg_temp.pid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2000 + p_n) $function$;
create function pg_temp.vid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2100 + p_n) $function$;
create function pg_temp.sid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(8000 + p_n) $function$;
create function pg_temp.fp(p_n integer) returns text language sql immutable as $function$
  select pg_catalog.md5('fp' || p_n::text) || pg_catalog.md5('fq' || p_n::text) $function$;
create function pg_temp.rk(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(900 + p_n) $function$;
create function pg_temp.corr() returns uuid language sql immutable as $function$
  select pg_temp.tid(999) $function$;
-- The id of result n, its person, its snapshot, its batch and its judgement.
create function pg_temp.rid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(5200 + p_n) $function$;
create function pg_temp.pe(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(5000 + p_n) $function$;
create function pg_temp.sn(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(5100 + p_n) $function$;
create function pg_temp.bt(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(5300 + p_n) $function$;
create function pg_temp.jid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(5400 + p_n) $function$;
create function pg_temp.today() returns date language sql as $function$
  select pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.pid(integer), pg_temp.vid(integer),
  pg_temp.sid(integer), pg_temp.fp(integer), pg_temp.rk(integer), pg_temp.corr(),
  pg_temp.rid(integer), pg_temp.pe(integer), pg_temp.sn(integer), pg_temp.bt(integer),
  pg_temp.jid(integer), pg_temp.today() to public;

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
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000037301', 'move-active@example.test', 'Active Member', 'active');
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000037302', 'move-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'Move Client', 'move-client', 'https://www.moveclient.example.test/about', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'move-fixture', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);

-- Role p_n of Company 21 with an approved, banded Role Brain, a switch that is on and, in the
-- role_personas mode, a brief of the sources as they stand. Its weekly approval target is the
-- maximum, so no round the suite opens can be held by a week's approvals, whatever the day.
create function pg_temp.mk_role(p_n integer, p_mode text) returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id,
    weekly_approval_target)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'Move Role ' || p_n::text,
    'active', 'America/Toronto', pg_catalog.now(), pg_temp.tid(11), 50);
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'move-v1-' || p_n::text, '{}'::jsonb,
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
          'title', 'Payments Engineer'),
        'mustHaves', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('id', 'm1', 'sourceKey', 'must_have:1',
            'text', 'Five years running payment systems'),
          pg_catalog.jsonb_build_object('id', 'm2', 'sourceKey', 'must_have:2',
            'text', 'Has owned an on-call rotation')),
        'niceToHaves', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('id', 'n1', 'sourceKey', 'nice_to_have:1',
            'text', 'Maintains an open-source library')),
        'antiPatterns', pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('id', 'a1', 'sourceKey', 'anti_pattern:1',
            'text', 'Only agency work')),
        'targetBackgrounds', '[]'::jsonb,
        'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
        'seniority', pg_catalog.jsonb_build_object(
          'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
          'texts', '[]'::jsonb),
        'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
          'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
          'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
            'fundingTotalUsd', null, 'growthBasisPoints', null))),
      pg_catalog.md5('move-brief-' || p_n::text) || pg_catalog.md5('move-brief-x-' || p_n::text));
  end if;
end
$function$;
-- Role 1 is the Role under test, Role 2 stays per_company.
select pg_temp.mk_role(1, 'role_personas');
select pg_temp.mk_role(2, 'per_company');

insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group, status,
  status_reason, provider_company_id) values
  (pg_temp.tid(1101), pg_temp.tid(100), 'Aurora Pay Exa', 'aurora.example.test', 'recommended', 'queued', null, 'prov-1101'),
  (pg_temp.tid(1102), pg_temp.tid(100), 'Brightwell Exa', 'brightwell.example.test', 'recommended', 'queued', null, 'prov-1102');

create function pg_temp.mk_persona(p_n integer, p_source integer, p_titles text) returns void
language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_role_personas (id, role_id)
  values (pg_temp.pid(p_n), pg_temp.tid(100));
  insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
    schema_version, spec_json, label, rationale, created_by_member_id)
  values (pg_temp.vid(p_n), pg_temp.tid(100), pg_temp.pid(p_n), 1, 'human_edit', 2,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 2,
      'titles', pg_catalog.jsonb_build_array(p_titles),
      'currentEmployers', pg_catalog.jsonb_build_array(pg_temp.tid(p_source)),
      'employment', 'current',
      'pastEmployers', pg_catalog.jsonb_build_array(pg_temp.tid(1102)),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
      'minTenureMonths', 12,
      'educationLevel', 'bachelor'),
    'Persona label ' || p_n::text, 'Persona rationale ' || p_n::text, pg_temp.tid(11));
  insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal, target_company_id)
  values (pg_temp.vid(p_n), pg_temp.tid(100), 'source', 0, pg_temp.tid(p_source)),
    (pg_temp.vid(p_n), pg_temp.tid(100), 'past', 0, pg_temp.tid(1102));
  update app.autonomous_sourcing_role_personas
  set current_version_id = pg_temp.vid(p_n), lock_version = 1 where id = pg_temp.pid(p_n);
end
$function$;
select pg_temp.mk_persona(1, 1101, 'Payments Engineer');
reset role;

-- ---------------------------------------------------------------------------
-- Helpers of the round
-- ---------------------------------------------------------------------------

create function pg_temp.op(p_role integer, p_trigger text default 'switch_on', p_key integer default 1)
returns text language sql as $function$
  select opened.outcome from private.open_autonomous_sourcing_persona_cycle(
    pg_temp.tid(p_role * 100), pg_temp.tid(p_role * 100 + 71), p_trigger, null, pg_temp.rk(p_key),
    pg_temp.corr()) as opened
$function$;
-- The newest cycle of Role n, and its first.
create function pg_temp.cy(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = %L order by cycle_row.cycle_number desc limit 1$q$,
    pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.cy0(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select cycle_row.id::text from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = %L order by cycle_row.cycle_number limit 1$q$,
    pg_temp.tid(p_role * 100)))::uuid
$function$;
-- The claim token the cycle's job run holds.
create function pg_temp.tok(p_cycle uuid) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select job_row.claim_token::text from app.job_runs as job_row
    join app.autonomous_sourcing_cycles as cycle_row on cycle_row.job_run_id = job_row.id
    where cycle_row.id = %L$q$, p_cycle))::uuid
$function$;
create function pg_temp.clm(p_cycle uuid) returns text language sql as $function$
  select claimed.outcome from private.claim_autonomous_sourcing_persona_cycle(p_cycle, false) as claimed
$function$;
create function pg_temp.lapse(p_cycle uuid) returns text language sql as $function$
  select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
    where id = (select cycle_row.job_run_id from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.id = %L)$q$, p_cycle))
$function$;
create function pg_temp.plan_it(p_cycle uuid, p_status text) returns text
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id, persona_version_id,
    plan_rank, plan_status, company_searches_planned, market_searches_planned,
    variants_skipped_low_yield, duplicates_skipped) values
    (p_cycle, pg_temp.tid(100), pg_temp.pid(1), pg_temp.vid(1), 0, 'planned', 1, 0, 0, 0);
  insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
    plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text,
    num_results, reserve_micro_usd)
  values (pg_temp.sid(0), pg_temp.tid(100), p_cycle, pg_temp.pid(1), pg_temp.vid(1), 0, 'company',
    pg_temp.tid(1101), 'title', 0, pg_temp.fp(0), 'query 0', 20,
    private.autonomous_sourcing_search_reserve_micro_usd(20));
  update app.autonomous_sourcing_cycles set persona_searches_planned_at = pg_catalog.now(),
    status = p_status where id = p_cycle;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
-- Result n: a person, a profile snapshot with its current employer (a provider company id and a
-- start month) and a result waiting for a judge, found by the persona search.
create function pg_temp.mk_res(p_n integer, p_employer text, p_start text, p_cycle uuid default null)
returns text language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  insert into app.people (id, full_name) values (pg_temp.pe(p_n), 'Synthetic Person ' || p_n::text);
  insert into app.person_profile_snapshots (id, person_id, provider_connection_id, external_profile_id,
    profile_schema_version, full_name, evidence_scope, profile_json, content_checksum, observed_at, provider)
  values (pg_temp.sn(p_n), pg_temp.pe(p_n), private.ensure_global_provider_connection_id('exa'),
    'exa-move-person-' || p_n::text, 5, 'Synthetic Person ' || p_n::text, 'exa_search',
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'fullName', 'Synthetic Person ' || p_n::text,
      'currentTitle', 'Payments Engineer', 'currentCompanyName', 'Employer ' || p_n::text,
      'profileText', 'Ran the payment ledger for six years. Owned the on-call rotation. Maintainer of a Kafka client library.',
      'currentEmployment', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'providerCompanyId', p_employer, 'employerName', 'Employer ' || p_n::text,
        'title', 'Payments Engineer', 'location', 'London',
        'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', p_start),
        'endDate', null)),
      'pastEmployment', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'providerCompanyId', 'exa-past-' || p_n::text, 'employerName', 'Past Employer ' || p_n::text,
        'title', 'Engineer',
        'startDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', '2015-01'),
        'endDate', pg_catalog.jsonb_build_object('precision', 'month', 'value', '2017-06')))),
    pg_catalog.md5('move-snapshot-' || p_n::text) || pg_catalog.md5('move-snapshot-x-' || p_n::text),
    pg_catalog.now(), 'exa');
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id, first_cycle_id,
    persona_search_id, role_persona_version_id, target_company_id, status)
  values (pg_temp.rid(p_n), pg_temp.tid(100), pg_temp.pe(p_n), pg_temp.sn(p_n),
    coalesce(p_cycle, pg_temp.cy(1)), pg_temp.sid(0), pg_temp.vid(1), pg_temp.tid(1101),
    'awaiting_judgement');
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
-- A judged fit judgement of result n in a cycle, with its batch, and the result moved as the fit
-- judge's settle door moves it: strong and maybe are queued, no is hidden. Strong has both
-- must-haves met and the nice-to-have met (rank 1), maybe has one must-have it cannot tell, and no
-- has one not met.
create function pg_temp.mk_jud(p_n integer, p_verdict text, p_cycle uuid default null)
returns text language plpgsql as $function$
declare
  caller text := current_user;
  in_cycle uuid := coalesce(p_cycle, pg_temp.cy(1));
  must_haves jsonb;
begin
  set local role provena_migrator;
  must_haves := case p_verdict
    when 'strong' then '[{"key": "must_have:1", "modelReading": "met", "reading": "met", "basis": "stated", "quotes": ["Ran the payment ledger for six years"], "inference": null}, {"key": "must_have:2", "modelReading": "met", "reading": "met", "basis": "stated", "quotes": ["Owned the on-call rotation"], "inference": null}]'::jsonb
    when 'maybe' then '[{"key": "must_have:1", "modelReading": "met", "reading": "met", "basis": "stated", "quotes": ["Ran the payment ledger for six years"], "inference": null}, {"key": "must_have:2", "modelReading": "cant_tell", "reading": "cant_tell", "basis": "stated", "quotes": [], "inference": null}]'::jsonb
    else '[{"key": "must_have:1", "modelReading": "not_met", "reading": "not_met", "basis": "stated", "quotes": ["Gardener at a nursery"], "inference": null}, {"key": "must_have:2", "modelReading": "met", "reading": "met", "basis": "stated", "quotes": ["Owned the on-call rotation"], "inference": null}]'::jsonb end;
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, result_ids,
    status, attempt_count, settled_at)
  values (pg_temp.bt(p_n), pg_temp.tid(100), in_cycle, p_n, array[pg_temp.rid(p_n)], 'persisted', 1,
    pg_catalog.now());
  insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id, attempt,
    status, verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason,
    prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
    seniority_fit, fit_schema_version, brief_id, fit_must_haves_json, fit_nice_to_haves_json,
    fit_anti_patterns_json, still_to_check, confidence, fit_rank, fit_turns, fit_repair_json)
  values (pg_temp.jid(p_n), pg_temp.tid(100), pg_temp.rid(p_n), in_cycle, pg_temp.bt(p_n), 1,
    'judged', p_verdict, p_verdict, '[]'::jsonb, '[]'::jsonb, 'The profile shows payment systems work.',
    'ad000000-0000-4000-8000-000000000001', pg_temp.tid(101), pg_temp.sn(p_n), 2, 'within', 1,
    pg_temp.tid(171), must_haves,
    case p_verdict when 'strong'
      then '[{"key": "nice_to_have:1", "modelReading": "met", "reading": "met", "quotes": ["Maintainer of a Kafka client library"]}]'::jsonb
      else '[{"key": "nice_to_have:1", "modelReading": "cant_tell", "reading": "cant_tell", "quotes": []}]'::jsonb end,
    '[]'::jsonb, 'Confirm the notice period.', 'high',
    case p_verdict when 'strong' then 1 else 0 end, 1, null);
  update app.autonomous_sourcing_results set
    status = case when p_verdict = 'no' then 'hidden' else 'queued' end
  where id = pg_temp.rid(p_n);
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
-- The move prompt, activated.
create function pg_temp.activate() returns text language sql as $function$
  select pg_temp.x($q$update app.ai_prompt_versions set activated_at = pg_catalog.now()
    where id = 'ae000000-0000-4000-8000-000000000001' and activated_at is null$q$)
$function$;
grant execute on function pg_temp.op(integer, text, integer), pg_temp.cy(integer), pg_temp.cy0(integer),
  pg_temp.tok(uuid), pg_temp.clm(uuid), pg_temp.lapse(uuid), pg_temp.plan_it(uuid, text),
  pg_temp.mk_res(integer, text, text, uuid), pg_temp.mk_jud(integer, text, uuid),
  pg_temp.activate() to public;

-- Market fixtures: a company with a score, a signal, a snapshot and points, written directly.
create function pg_temp.mc(p_n integer, p_exa text, p_status text default 'tracked',
  p_score integer default null, p_scored_on date default null) returns void
language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_companies (id, exa_company_id, name,
      entry_reason, tracking_status, quiet_since, openness_score, openness_scored_on,
      openness_policy_version_id, openness_rule_version)
    values (%L, %L, %L, 'role_target', %L, %L, %L, %L,
      case when %L::integer is not null then 'a5000000-0000-4000-8000-000000000001'::uuid end,
      case when %L::integer is not null then 'market-signal-rules-v1' end)$q$,
    pg_temp.tid(6000 + p_n), p_exa, 'Synthetic market company ' || p_n::text, p_status,
    case when p_status = 'dormant' then pg_temp.today() - 50 end,
    p_score, p_scored_on, p_score, p_score));
end
$function$;
create function pg_temp.sg(p_n integer, p_company integer, p_kind text, p_strength text,
  p_occurred date, p_live boolean default true) returns void
language plpgsql as $function$
declare
  is_data boolean := p_kind in ('stalled_funding', 'headcount_shrinking', 'vesting_cohort');
begin
  perform pg_temp.x(pg_catalog.format($q$insert into app.market_signals (id, market_company_id,
      kind, origin, strength, occurred_on, last_confirmed_on, is_live, source_url,
      rule_version, policy_version_id, dedupe_key)
    values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)$q$,
    pg_temp.tid(6500 + p_n), pg_temp.tid(6000 + p_company), p_kind,
    case when is_data then 'data_rule' else 'news_research' end, p_strength, p_occurred,
    case when is_data then p_occurred end, p_live,
    case when is_data then null else 'https://news.example/' || p_n::text end,
    case when is_data then 'market-signal-rules-v1' end,
    case when is_data then 'a5000000-0000-4000-8000-000000000001' end,
    p_kind || ':' || p_occurred::text));
end
$function$;
-- A snapshot of a company on a day with its Exa headcount point, with the rows it needs.
create function pg_temp.snap(p_company integer, p_day date, p_headcount integer,
  p_token text default null, p_round_on date default null) returns void
language plpgsql as $function$
declare
  job_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
  reservation_id uuid := pg_catalog.gen_random_uuid();
  snapshot_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_temp.x(pg_catalog.format($q$
    insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id)
    values (%L, 'market_company', %L, 'provena/market-company.refresh.requested.v1', '{}'::jsonb,
      1, 'fixture:' || %L::text, pg_catalog.gen_random_uuid());
    insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
      attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id,
      refresh_bucket)
    values (%L, 'refresh-market-company-v1', 'bulk', 'market_company', %L, 'pending', 1,
      'fixture:' || %L::text, '{}'::jsonb, pg_catalog.gen_random_uuid(), %L, %L);
    update app.job_runs set status = 'succeeded', completed_at = pg_catalog.now()
      where id = %L;
    insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
    values (%L, 'a5000000-0000-4000-8000-000000000001', 50000000)
    on conflict (run_date) do nothing;
    insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
      market_company_id, reserved_micro_usd, status, cost_micro_usd, cost_reported, settled_at)
    values (%L, (select id from app.market_refresh_runs where run_date = %L),
      'exa_company_lookup', %L, %L, 7000, 'settled', 7000, false, pg_catalog.now());
    insert into app.market_company_snapshots (id, market_company_id, snapshot_on, job_run_id,
      reservation_id, status, matched, headcount, funding_total_usd, last_round_token,
      last_round_on, settled_at)
    values (%L, %L, %L, %L, %L, 'observed', true, %L, null, %L, %L, pg_catalog.now());
    insert into app.market_company_headcount_points (market_company_id, snapshot_id, provider,
      observed_on, headcount)
    values (%L, %L, 'exa', %L, %L)$q$,
    outbox_id, pg_temp.tid(6000 + p_company), job_id, job_id, pg_temp.tid(6000 + p_company), job_id,
    outbox_id, p_day, job_id, p_day, reservation_id, p_day, 'fixture:' || reservation_id::text,
    pg_temp.tid(6000 + p_company), snapshot_id, pg_temp.tid(6000 + p_company), p_day, job_id,
    reservation_id, p_headcount, p_token, p_round_on,
    pg_temp.tid(6000 + p_company), snapshot_id, p_day, p_headcount));
end
$function$;
-- Crust headcount points of a company, with the backfill request and fetch they need.
create function pg_temp.crust(p_company integer, p_points text) returns void
language plpgsql as $function$
begin
  perform pg_temp.x(pg_catalog.format($q$do $d$
    declare
      request_id uuid := pg_catalog.gen_random_uuid();
      job_id uuid := pg_catalog.gen_random_uuid();
      outbox_id uuid := pg_catalog.gen_random_uuid();
      fetch_id uuid := pg_catalog.gen_random_uuid();
      run_id uuid;
      reservation_id uuid := pg_catalog.gen_random_uuid();
    begin
      insert into app.market_headcount_backfill_requests (id, kind, requested_by_member_id,
        expected_company_count, credit_ceiling, status)
      values (request_id, 'bulk', %L, 1, 10, 'running');
      insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id)
      values (outbox_id, 'market_headcount_backfill_request', request_id,
        'provena/market-headcount.backfill.requested.v1', '{}'::jsonb, 1,
        'move:' || outbox_id::text, pg_catalog.gen_random_uuid());
      insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
        attempt_number, idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
      values (job_id, 'backfill-market-headcount-v1', 'bulk', 'market_headcount_backfill_request',
        request_id, 'pending', 1, request_id::text, '{}'::jsonb, pg_catalog.gen_random_uuid(),
        outbox_id);
      insert into app.market_refresh_runs (run_date, policy_version_id, daily_cap_micro_usd)
      values (date '2020-01-01', 'a5000000-0000-4000-8000-000000000001', 50000000)
      on conflict (run_date) do nothing;
      select run_row.id into run_id from app.market_refresh_runs as run_row
        where run_row.run_date = date '2020-01-01';
      insert into app.market_refresh_spend_reservations (id, run_id, purpose, reserve_key,
        market_company_id, reserved_micro_usd)
      values (reservation_id, run_id, 'crustdata_backfill', 'move-' || reservation_id::text, %L, 600000);
      insert into app.market_headcount_backfill_fetches (id, request_id, job_run_id,
        market_company_id, reservation_id, crust_company_id, reserved_credits_milli, status)
      values (fetch_id, request_id, job_id, %L, reservation_id, '77', 2000, 'dispatching');
      insert into app.market_company_headcount_points (fetch_id, market_company_id, provider,
        observed_on, headcount)
      select fetch_id, %L, 'crust', point.observed_on::date, point.headcount::integer
      from (values %s) as point(observed_on, headcount);
    end
    $d$$q$, pg_temp.tid(11), pg_temp.tid(6000 + p_company), pg_temp.tid(6000 + p_company),
    pg_temp.tid(6000 + p_company), p_points));
end
$function$;
create function pg_temp.months_ago(p_months integer, p_extra integer default 0) returns date
language sql as $function$
  select (pg_temp.today() - pg_catalog.make_interval(months => p_months))::pg_catalog.date + p_extra
$function$;
grant execute on function pg_temp.mc(integer, text, text, integer, date),
  pg_temp.sg(integer, integer, text, text, date, boolean),
  pg_temp.snap(integer, date, integer, text, date), pg_temp.crust(integer, text),
  pg_temp.months_ago(integer, integer) to public;


-- One round of Role 1 in judging, claimed by the worker, after an earlier round that ended, and
-- these results, all of Role 1:
--   1  strong, employer exa-co-1 (tracked, fresh score, signals, crust and exa points, a round)
--   2  strong, employer exa-co-2 (not tracked)
--   3  maybe, employer exa-co-3 (a score three days old)
--   4-9  no, employer exa-co-4 (dormant); the reject sample draws one of the six
--   10 strong with a redacted profile
--   11 strong, judged by the earlier round
--   12 waiting for a judge
create function pg_temp.round() returns text
language plpgsql as $function$
declare
  caller text := current_user;
  first_cycle uuid;
  round_cycle uuid;
  crust_latest_on date := pg_temp.today() - 20;
begin
  set local role provena_migrator;
  perform pg_temp.op(1, 'switch_on', 1);
  first_cycle := pg_temp.cy(1);
  update app.autonomous_sourcing_cycles set status = 'judging' where id = first_cycle;
  perform pg_temp.clm(first_cycle);
  perform private.finalize_autonomous_sourcing_persona_cycle(
    first_cycle, pg_temp.tok(first_cycle), null);
  perform pg_temp.op(1, 'switch_on', 2);
  round_cycle := pg_temp.cy(1);
  perform pg_temp.plan_it(round_cycle, 'judging');

  perform pg_temp.mc(1, 'exa-co-1', 'tracked', 40, pg_temp.today());
  perform pg_temp.mc(3, 'exa-co-3', 'tracked', 7, pg_temp.today() - 3);
  perform pg_temp.mc(4, 'exa-co-4', 'dormant', 0, pg_temp.today());
  perform pg_temp.sg(1, 1, 'layoffs', 'high', pg_temp.today() - 60);
  perform pg_temp.sg(2, 1, 'hiring_freeze', 'medium', pg_temp.today() - 30);
  perform pg_temp.sg(3, 1, 'down_round', 'low', pg_temp.today() - 90, false);
  perform pg_temp.sg(4, 3, 'stalled_funding', 'medium', pg_temp.today() - 20);
  perform pg_temp.snap(1, pg_temp.today() - 3, 90, 'series_b', date '2024-06-15');
  perform pg_temp.snap(1, pg_temp.months_ago(12, -3), 200);
  perform pg_temp.snap(3, pg_temp.today() - 4, 50);
  perform pg_temp.crust(1, pg_catalog.format('(%L, 80), (%L, 100), (%L, 120)',
    crust_latest_on::text, (crust_latest_on - interval '6 months')::date::text,
    (crust_latest_on - interval '12 months')::date::text));

  perform pg_temp.mk_res(1, 'exa-co-1', '2023-01');
  perform pg_temp.mk_res(2, 'exa-co-2', '2024-06');
  perform pg_temp.mk_res(3, 'exa-co-3', '2025-05');
  perform pg_temp.mk_res(4, 'exa-co-4', '2020-01');
  perform pg_temp.mk_res(5, 'exa-co-4', '2020-02');
  perform pg_temp.mk_res(6, 'exa-co-4', '2020-03');
  perform pg_temp.mk_res(7, 'exa-co-4', '2020-04');
  perform pg_temp.mk_res(8, 'exa-co-4', '2020-05');
  perform pg_temp.mk_res(9, 'exa-co-4', '2020-06');
  perform pg_temp.mk_res(10, 'exa-co-1', '2023-01');
  perform pg_temp.mk_res(11, 'exa-co-1', '2023-01', first_cycle);
  perform pg_temp.mk_res(12, 'exa-co-1', '2023-01');
  perform pg_temp.mk_jud(1, 'strong');
  perform pg_temp.mk_jud(2, 'strong');
  perform pg_temp.mk_jud(3, 'maybe');
  perform pg_temp.mk_jud(4, 'no');
  perform pg_temp.mk_jud(5, 'no');
  perform pg_temp.mk_jud(6, 'no');
  perform pg_temp.mk_jud(7, 'no');
  perform pg_temp.mk_jud(8, 'no');
  perform pg_temp.mk_jud(9, 'no');
  perform pg_temp.mk_jud(10, 'strong');
  update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
    profile_redacted_at = pg_catalog.now() where id = pg_temp.sn(10);
  perform pg_temp.mk_jud(11, 'strong', first_cycle);

  perform pg_temp.clm(round_cycle);
  perform pg_temp.activate();
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
grant execute on function pg_temp.round() to public;
select pg_temp.round();

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from move_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  21, 'the seven doors and the fourteen helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130055611'
    and revision.minimum_runtime_revision = '20261127081500'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor of the revision before it');
select is((select pg_catalog.count(*)::integer
  from move_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'six doors run only as the worker, one only as the web, and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join move_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proconfig is distinct from array['search_path=""']::text[]),
  0, 'every door, helper and trigger function has an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join move_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_move_band:i,autonomous_sourcing_move_factors_are_valid:i,'
  || 'autonomous_sourcing_move_facts_are_valid:i,autonomous_sourcing_move_facts_have_signal:i,'
  || 'autonomous_sourcing_move_iso_date:i,autonomous_sourcing_move_partial_date:i,'
  || 'autonomous_sourcing_move_profile_employment:i,autonomous_sourcing_move_read_eligible:s,'
  || 'autonomous_sourcing_move_read_reserve_micro_usd:i,autonomous_sourcing_move_whole_number:i,'
  || 'autonomous_sourcing_reject_sample_preview:s,begin_autonomous_sourcing_move_read:v,'
  || 'close_autonomous_sourcing_move_read_stage:v,finish_autonomous_sourcing_move_reads:v,'
  || 'guard_autonomous_sourcing_judgement_after_move_read:v,guard_autonomous_sourcing_move_read:v,'
  || 'load_autonomous_sourcing_move_read_stage:v,load_autonomous_sourcing_move_reads:s,'
  || 'read_autonomous_sourcing_move_signals:s,'
  || 'redact_expired_autonomous_reject_profiles_v3:v,settle_autonomous_sourcing_move_read:v',
  'the reads are stable, the pure helpers immutable and every door that writes volatile');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('load_autonomous_sourcing_move_read_stage',
      'begin_autonomous_sourcing_move_read', 'settle_autonomous_sourcing_move_read',
      'close_autonomous_sourcing_move_read_stage')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'for no key update') >
      pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid), 'app.companies')),
  4, 'every door that writes takes the Company for share before the Role for no key update');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('load_autonomous_sourcing_move_read_stage',
      'begin_autonomous_sourcing_move_read', 'close_autonomous_sourcing_move_read_stage',
      'read_autonomous_sourcing_move_signals')
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid),
      'run-autonomous-sourcing-persona-cycle-v1') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid),
      'persona_mode') > 0
    and pg_catalog.strpos(pg_catalog.pg_get_functiondef(proc_row.oid),
      'run-autonomous-sourcing-cycle-v1') = 0),
  4, 'the doors that read the round''s job run filter on the persona round job type and the persona mode');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid in (
      select pg_catalog.to_regprocedure(object_row.signature) from move_objects as object_row)
    and description_row.description like '%PRO-793%'), 21,
  'every door and helper names this change in its comment');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_move_reads', privilege.privilege_name)),
  0, 'the runtime roles hold no privilege on the table of reads');
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.autonomous_sourcing_move_reads'::pg_catalog.regclass),
  'row-level security is enabled on the table of reads');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.autonomous_sourcing_move_reads'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the table of reads');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.autonomous_sourcing_move_reads', 'select'),
  'the backup role can read the table of reads');
select is((select pg_catalog.string_agg(attribute_row.attname, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_move_reads'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped),
  'id,role_id,cycle_id,result_id,judgement_id,status,score,band,factors_json,summary,facts_json,'
  || 'signals_as_of,invalid_reason,skip_reason,prompt_version_id,ai_run_id,attempt_count,claim_token,'
  || 'cost_micro_usd,created_at,settled_at,redacted_at,lock_version',
  'the table has the columns the projection repeats, in order');
select is((select pg_catalog.string_agg(constraint_row.conname, ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_move_reads'::pg_catalog.regclass
    and constraint_row.convalidated and constraint_row.contype in ('c', 'f', 'u', 'p')),
  'autonomous_sourcing_move_reads_ai_run_fkey,autonomous_sourcing_move_reads_attempts_check,'
  || 'autonomous_sourcing_move_reads_cost_check,autonomous_sourcing_move_reads_cycle_fkey,'
  || 'autonomous_sourcing_move_reads_facts_check,autonomous_sourcing_move_reads_id_judgement_key,'
  || 'autonomous_sourcing_move_reads_invalid_check,'
  || 'autonomous_sourcing_move_reads_judgement_fkey,autonomous_sourcing_move_reads_lock_version_check,'
  || 'autonomous_sourcing_move_reads_not_enough_check,autonomous_sourcing_move_reads_pkey,'
  || 'autonomous_sourcing_move_reads_prompt_fkey,autonomous_sourcing_move_reads_reading_check,'
  || 'autonomous_sourcing_move_reads_reasons_check,autonomous_sourcing_move_reads_redacted_check,'
  || 'autonomous_sourcing_move_reads_result_fkey,autonomous_sourcing_move_reads_result_key,'
  || 'autonomous_sourcing_move_reads_scored_check,autonomous_sourcing_move_reads_settled_check,'
  || 'autonomous_sourcing_move_reads_skipped_check,autonomous_sourcing_move_reads_status_check',
  'the table has its constraints, all validated');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_move_reads'::pg_catalog.regclass
    and constraint_row.contype = 'f' and constraint_row.confdeltype = 'r'), 5,
  'every foreign key of the table restricts deletion');
select is((select pg_catalog.string_agg(index_row.indexname, ',' order by index_row.indexname collate pg_catalog."C")
  from pg_catalog.pg_indexes as index_row
  where index_row.schemaname = 'app' and index_row.tablename = 'autonomous_sourcing_move_reads'),
  'autonomous_sourcing_move_reads_cycle_idx,autonomous_sourcing_move_reads_id_judgement_key,'
  || 'autonomous_sourcing_move_reads_judgement_idx,'
  || 'autonomous_sourcing_move_reads_pkey,autonomous_sourcing_move_reads_result_key,'
  || 'autonomous_sourcing_move_reads_role_idx', 'the table has its indexes');
select is((select pg_catalog.string_agg(trigger_row.tgname || ':' || trigger_row.tgtype::text, ',' order by trigger_row.tgname collate pg_catalog."C")
  from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgname in ('autonomous_sourcing_move_reads_guard',
    'autonomous_sourcing_judgements_move_read_lock') and not trigger_row.tgisinternal),
  'autonomous_sourcing_judgements_move_read_lock:19,autonomous_sourcing_move_reads_guard:31',
  'both triggers are row triggers before the events they guard');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
    and attribute_row.attname in ('move_read_prompt_version_id', 'move_reads_closed_at')
    and not attribute_row.attisdropped and not attribute_row.attnotnull), 2,
  'the cycle has its two nullable columns');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
    and constraint_row.conname in ('autonomous_sourcing_cycles_move_read_prompt_fkey',
      'autonomous_sourcing_cycles_move_reads_closed_check')
    and constraint_row.convalidated), 2,
  'and their foreign key and check, validated');

-- ---------------------------------------------------------------------------
-- The prompt
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_move_read'), 1,
  'one move read prompt row exists');
select is((select prompt_row.id::text || ':' || prompt_row.version_number::text || ':'
    || prompt_row.provider || ':' || prompt_row.model_default || ':' || prompt_row.reasoning_effort
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_move_read'),
  'ae000000-0000-4000-8000-000000000001:1:openai:gpt-6-sol:medium',
  'it is version 1 of the reviewed id, on the engine''s judge model at medium effort');
select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions as prompt_row
  where prompt_row.id = 'ae000000-0000-4000-8000-000000000001'
    and prompt_row.schema_hash = pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
    and prompt_row.output_schema_json -> 'additionalProperties' = 'false'::jsonb
    and prompt_row.output_schema_json -> 'required' = '["score", "factors", "summary"]'::jsonb),
  1, 'its schema hash is the digest of the stored schema, which is strict');
select is((select pg_catalog.count(*)::integer from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'autonomous_sourcing_move_read'
    and prompt_row.retired_at is null and prompt_row.activated_at is not null), 1,
  'the fixture activated it, which is the only way a row of it becomes active');
select is(pg_temp.trap($q$insert into app.ai_prompt_versions (capability, version_number, provider,
    model_default, prompt_template, output_schema_json, schema_hash, reasoning_effort)
  values ('autonomous_sourcing_move_read', 1, 'openai', 'gpt-6-sol', 'again', '{}'::jsonb,
    'again', 'medium')$q$), 'ai_prompt_versions_capability_version_key',
  'a second version 1 is refused by the unique key of capability and version');

-- ---------------------------------------------------------------------------
-- The shared vectors
-- ---------------------------------------------------------------------------

-- The vector file of packages/domain, as a literal: SQL cannot read a file, so
-- scripts/database/autonomous-sourcing-move-read-catalogue.test.ts fails when this differs from it,
-- and the domain test runs the same cases through the TypeScript rules.
create temporary table move_vectors (doc jsonb) on commit drop;
insert into move_vectors (doc) values ($move_vectors$
{"vesting":[{"months":null,"stage":null},{"months":0,"stage":"before_cliff"},{"months":11,"stage":"before_cliff"},{"months":12,"stage":"cliff_passed"},{"months":47,"stage":"cliff_passed"},{"months":48,"stage":"likely_fully_vested"},{"months":600,"stage":"likely_fully_vested"}],"band":[{"score":0,"band":"low"},{"score":1,"band":"low"},{"score":33,"band":"low"},{"score":34,"band":"medium"},{"score":50,"band":"medium"},{"score":66,"band":"medium"},{"score":67,"band":"high"},{"score":99,"band":"high"},{"score":100,"band":"high"}],"headcountChange":[{"now":80,"then":120,"basisPoints":-3334},{"now":80,"then":100,"basisPoints":-2000},{"now":150,"then":100,"basisPoints":5000},{"now":100,"then":100,"basisPoints":0},{"now":40,"then":20,"basisPoints":10000},{"now":10,"then":19,"basisPoints":null},{"now":5,"then":0,"basisPoints":null},{"now":101,"then":150,"basisPoints":-3267}],"facts":[{"name":"tenure only, cliff passed","input":{"asOf":"2026-11-30","employerTenureMonths":30,"roleTenureMonths":14,"pastJobMonths":[20,10],"company":null,"talent":null},"facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"t2","kind":"role_tenure_months","months":14},{"id":"p1","kind":"past_job_months","months":20,"order":1},{"id":"p2","kind":"past_job_months","months":10,"order":2},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true}],"hasSignal":false},{"name":"likely fully vested at 48 months","input":{"asOf":"2026-11-30","employerTenureMonths":48,"roleTenureMonths":null,"pastJobMonths":[],"company":null,"talent":null},"facts":[{"id":"t1","kind":"employer_tenure_months","months":48},{"id":"v1","kind":"vesting_estimate","stage":"likely_fully_vested","estimate":true}],"hasSignal":false},{"name":"before the cliff at 11 months","input":{"asOf":"2026-11-30","employerTenureMonths":11,"roleTenureMonths":11,"pastJobMonths":[],"company":null,"talent":null},"facts":[{"id":"t1","kind":"employer_tenure_months","months":11},{"id":"t2","kind":"role_tenure_months","months":11},{"id":"v1","kind":"vesting_estimate","stage":"before_cliff","estimate":true}],"hasSignal":false},{"name":"nothing known gives no fact","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[],"company":null,"talent":null},"facts":[],"hasSignal":false},{"name":"only three past jobs, newest first","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[10,20,30,40],"company":null,"talent":null},"facts":[{"id":"p1","kind":"past_job_months","months":10,"order":1},{"id":"p2","kind":"past_job_months","months":20,"order":2},{"id":"p3","kind":"past_job_months","months":30,"order":3}],"hasSignal":false},{"name":"a tracked employer with every company fact","input":{"asOf":"2026-11-30","employerTenureMonths":30,"roleTenureMonths":14,"pastJobMonths":[20,10],"company":{"headcount":{"latest":{"observedOn":"2026-11-20","headcount":80},"sixMonthsBefore":{"observedOn":"2026-05-20","headcount":100},"twelveMonthsBefore":{"observedOn":"2025-11-20","headcount":120}},"lastRound":{"token":"series_b","on":"2024-06-15"},"events":[{"event":"layoffs","strength":"high","occurredOn":"2026-09-01"},{"event":"hiring_freeze","strength":"medium","occurredOn":"2026-10-20"},{"event":"stalled_funding","strength":"low","occurredOn":"2026-07-04"}],"openness":{"score":40,"scoredOn":"2026-11-29"}},"talent":null},"facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"t2","kind":"role_tenure_months","months":14},{"id":"p1","kind":"past_job_months","months":20,"order":1},{"id":"p2","kind":"past_job_months","months":10,"order":2},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"h1","kind":"headcount_change","windowMonths":12,"changeBasisPoints":-3334,"observedOn":"2026-11-20"},{"id":"h2","kind":"headcount_change","windowMonths":6,"changeBasisPoints":-2000,"observedOn":"2026-11-20"},{"id":"f1","kind":"months_since_funding","months":29,"round":"series_b","observedOn":"2024-06-15"},{"id":"e1","kind":"company_event","event":"hiring_freeze","strength":"medium","occurredOn":"2026-10-20"},{"id":"e2","kind":"company_event","event":"layoffs","strength":"high","occurredOn":"2026-09-01"},{"id":"e3","kind":"company_event","event":"stalled_funding","strength":"low","occurredOn":"2026-07-04"},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"hasSignal":true},{"name":"a stale headcount point drops both changes","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[],"company":{"headcount":{"latest":{"observedOn":"2026-08-31","headcount":80},"sixMonthsBefore":{"observedOn":"2026-05-20","headcount":100},"twelveMonthsBefore":{"observedOn":"2025-11-20","headcount":120}},"lastRound":null,"events":[],"openness":null},"talent":null},"facts":[],"hasSignal":false},{"name":"a headcount point on the ninetieth day still counts","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[],"company":{"headcount":{"latest":{"observedOn":"2026-09-01","headcount":150},"sixMonthsBefore":{"observedOn":"2026-03-01","headcount":100},"twelveMonthsBefore":null},"lastRound":null,"events":[],"openness":null},"talent":null},"facts":[{"id":"h2","kind":"headcount_change","windowMonths":6,"changeBasisPoints":5000,"observedOn":"2026-09-01"}],"hasSignal":true},{"name":"a base under twenty people gives no change","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[],"company":{"headcount":{"latest":{"observedOn":"2026-11-20","headcount":40},"sixMonthsBefore":{"observedOn":"2026-05-20","headcount":19},"twelveMonthsBefore":{"observedOn":"2025-11-20","headcount":20}},"lastRound":null,"events":[],"openness":null},"talent":null},"facts":[{"id":"h1","kind":"headcount_change","windowMonths":12,"changeBasisPoints":10000,"observedOn":"2026-11-20"}],"hasSignal":true},{"name":"a score three days old drops the events and the score","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[],"company":{"headcount":null,"lastRound":null,"events":[{"event":"layoffs","strength":"high","occurredOn":"2026-09-01"},{"event":"hiring_freeze","strength":"medium","occurredOn":"2026-10-20"},{"event":"stalled_funding","strength":"low","occurredOn":"2026-07-04"}],"openness":{"score":40,"scoredOn":"2026-11-27"}},"talent":null},"facts":[],"hasSignal":false},{"name":"a score two days old counts","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[],"company":{"headcount":null,"lastRound":null,"events":[],"openness":{"score":0,"scoredOn":"2026-11-28"}},"talent":null},"facts":[{"id":"o1","kind":"openness_score","score":0,"scoredOn":"2026-11-28"}],"hasSignal":true},{"name":"six events keep the five newest","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[],"company":{"headcount":null,"lastRound":null,"openness":{"score":70,"scoredOn":"2026-11-30"},"events":[{"event":"layoffs","strength":"high","occurredOn":"2026-01-01"},{"event":"acquired","strength":"high","occurredOn":"2026-06-01"},{"event":"down_round","strength":"medium","occurredOn":"2026-05-01"},{"event":"rto_mandate","strength":"low","occurredOn":"2026-04-01"},{"event":"strategy_change","strength":"low","occurredOn":"2026-03-01"},{"event":"vesting_cohort","strength":"medium","occurredOn":"2026-02-01"}]},"talent":null},"facts":[{"id":"e1","kind":"company_event","event":"acquired","strength":"high","occurredOn":"2026-06-01"},{"id":"e2","kind":"company_event","event":"down_round","strength":"medium","occurredOn":"2026-05-01"},{"id":"e3","kind":"company_event","event":"rto_mandate","strength":"low","occurredOn":"2026-04-01"},{"id":"e4","kind":"company_event","event":"strategy_change","strength":"low","occurredOn":"2026-03-01"},{"id":"e5","kind":"company_event","event":"vesting_cohort","strength":"medium","occurredOn":"2026-02-01"},{"id":"o1","kind":"openness_score","score":70,"scoredOn":"2026-11-30"}],"hasSignal":true},{"name":"a round with no token and the month before the day of the month","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[],"company":{"headcount":null,"events":[],"openness":null,"lastRound":{"token":null,"on":"2026-06-30"}},"talent":null},"facts":[{"id":"f1","kind":"months_since_funding","months":5,"round":null,"observedOn":"2026-06-30"}],"hasSignal":true},{"name":"talent facts when plugged in","input":{"asOf":"2026-11-30","employerTenureMonths":null,"roleTenureMonths":null,"pastJobMonths":[],"company":null,"talent":{"readinessScore":62,"readinessFactors":[{"code":"long_tenure","weight":30},{"code":"recent_layoffs","weight":-10}],"typicalTitleTenureMonths":24}},"facts":[{"id":"r1","kind":"readiness_score","score":62},{"id":"r2","kind":"readiness_factor","code":"long_tenure","weight":30},{"id":"r3","kind":"readiness_factor","code":"recent_layoffs","weight":-10},{"id":"u1","kind":"typical_title_tenure_months","months":24}],"hasSignal":true}],"invalidFacts":[{"name":"an id of another kind","facts":[{"id":"t2","kind":"employer_tenure_months","months":5}]},{"name":"an unknown kind","facts":[{"id":"t1","kind":"age_in_years","months":5}]},{"name":"an extra key","facts":[{"id":"t1","kind":"employer_tenure_months","months":5,"name":"x"}]},{"name":"a missing key","facts":[{"id":"t1","kind":"employer_tenure_months"}]},{"name":"a repeated id","facts":[{"id":"t1","kind":"employer_tenure_months","months":5},{"id":"t1","kind":"employer_tenure_months","months":6}]},{"name":"months out of range","facts":[{"id":"t1","kind":"employer_tenure_months","months":1201}]},{"name":"negative months","facts":[{"id":"t1","kind":"employer_tenure_months","months":-1}]},{"name":"fractional months","facts":[{"id":"t1","kind":"employer_tenure_months","months":1.5}]},{"name":"a vesting estimate not labelled an estimate","facts":[{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":false}]},{"name":"an unknown vesting stage","facts":[{"id":"v1","kind":"vesting_estimate","stage":"vested","estimate":true}]},{"name":"a past job whose order differs from its id","facts":[{"id":"p2","kind":"past_job_months","months":4,"order":1}]},{"name":"a window that differs from its id","facts":[{"id":"h1","kind":"headcount_change","windowMonths":6,"changeBasisPoints":0,"observedOn":"2026-11-20"}]},{"name":"a change out of range","facts":[{"id":"h1","kind":"headcount_change","windowMonths":12,"changeBasisPoints":100001,"observedOn":"2026-11-20"}]},{"name":"a date that is not a date","facts":[{"id":"f1","kind":"months_since_funding","months":3,"round":null,"observedOn":"last spring"}]},{"name":"a round token with a capital","facts":[{"id":"f1","kind":"months_since_funding","months":3,"round":"Series_B","observedOn":"2026-01-01"}]},{"name":"an unknown event","facts":[{"id":"e1","kind":"company_event","event":"ipo","strength":"low","occurredOn":"2026-01-01"}]},{"name":"an event id past five","facts":[{"id":"e6","kind":"company_event","event":"layoffs","strength":"low","occurredOn":"2026-01-01"}]},{"name":"an unknown strength","facts":[{"id":"e1","kind":"company_event","event":"layoffs","strength":"severe","occurredOn":"2026-01-01"}]},{"name":"a readiness score over a hundred","facts":[{"id":"r1","kind":"readiness_score","score":101}]},{"name":"a readiness code with a capital","facts":[{"id":"r2","kind":"readiness_factor","code":"Long","weight":5}]},{"name":"a readiness weight out of range","facts":[{"id":"r2","kind":"readiness_factor","code":"long","weight":101}]},{"name":"facts that are not a list","facts":{"id":"t1"}}],"factors":[{"name":"every factor cites a supplied fact","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":"A reason."},{"factId":"v1","direction":"less_likely","note":"A reason."},{"factId":"o1","direction":"more_likely","note":"A reason."}],"keptIds":["t1","v1","o1"],"droppedCount":0},{"name":"an unsupplied id is dropped","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":"A reason."},{"factId":"h1","direction":"more_likely","note":"A reason."},{"factId":"o1","direction":"more_likely","note":"A reason."}],"keptIds":["t1","o1"],"droppedCount":1},{"name":"a repeated citation is dropped","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":"A reason."},{"factId":"t1","direction":"less_likely","note":"A reason."},{"factId":"v1","direction":"more_likely","note":"A reason."}],"keptIds":["t1","v1"],"droppedCount":1},{"name":"an empty id is dropped","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"","direction":"more_likely","note":"A reason."},{"factId":"v1","direction":"more_likely","note":"A reason."}],"keptIds":["v1"],"droppedCount":1},{"name":"nothing valid is kept","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"x9","direction":"more_likely","note":"A reason."},{"factId":"h1","direction":"more_likely","note":"A reason."}],"keptIds":[],"droppedCount":2},{"name":"six factors keep five","facts":[{"id":"t1","kind":"employer_tenure_months","months":1},{"id":"t2","kind":"role_tenure_months","months":1},{"id":"p1","kind":"past_job_months","months":1,"order":1},{"id":"p2","kind":"past_job_months","months":1,"order":2},{"id":"p3","kind":"past_job_months","months":1,"order":3},{"id":"v1","kind":"vesting_estimate","stage":"before_cliff","estimate":true}],"factors":[{"factId":"t1","direction":"more_likely","note":"A reason."},{"factId":"t2","direction":"more_likely","note":"A reason."},{"factId":"p1","direction":"more_likely","note":"A reason."},{"factId":"p2","direction":"more_likely","note":"A reason."},{"factId":"p3","direction":"more_likely","note":"A reason."},{"factId":"v1","direction":"more_likely","note":"A reason."}],"keptIds":["t1","t2","p1","p2","p3"],"droppedCount":1}],"factorLists":[{"name":"one factor","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":"A reason."}],"valid":true},{"name":"five factors","facts":[{"id":"t1","kind":"employer_tenure_months","months":1},{"id":"t2","kind":"role_tenure_months","months":1},{"id":"p1","kind":"past_job_months","months":1,"order":1},{"id":"p2","kind":"past_job_months","months":1,"order":2},{"id":"p3","kind":"past_job_months","months":1,"order":3},{"id":"v1","kind":"vesting_estimate","stage":"before_cliff","estimate":true}],"factors":[{"factId":"t1","direction":"more_likely","note":"A reason."},{"factId":"t2","direction":"more_likely","note":"A reason."},{"factId":"p1","direction":"more_likely","note":"A reason."},{"factId":"p2","direction":"more_likely","note":"A reason."},{"factId":"p3","direction":"more_likely","note":"A reason."}],"valid":true},{"name":"no factor","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[],"valid":false},{"name":"six factors","facts":[{"id":"t1","kind":"employer_tenure_months","months":1},{"id":"t2","kind":"role_tenure_months","months":1},{"id":"p1","kind":"past_job_months","months":1,"order":1},{"id":"p2","kind":"past_job_months","months":1,"order":2},{"id":"p3","kind":"past_job_months","months":1,"order":3},{"id":"v1","kind":"vesting_estimate","stage":"before_cliff","estimate":true}],"factors":[{"factId":"t1","direction":"more_likely","note":"A reason."},{"factId":"t2","direction":"more_likely","note":"A reason."},{"factId":"p1","direction":"more_likely","note":"A reason."},{"factId":"p2","direction":"more_likely","note":"A reason."},{"factId":"p3","direction":"more_likely","note":"A reason."},{"factId":"v1","direction":"more_likely","note":"A reason."}],"valid":false},{"name":"a fact that was not supplied","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"h1","direction":"more_likely","note":"A reason."}],"valid":false},{"name":"a repeated fact","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":"A reason."},{"factId":"t1","direction":"more_likely","note":"A reason."}],"valid":false},{"name":"an unknown direction","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"sideways","note":"A reason."}],"valid":false},{"name":"an empty note","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":""}],"valid":false},{"name":"a note over 160 characters","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}],"valid":false},{"name":"a note of exactly 160 characters","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}],"valid":true},{"name":"a note with a line break","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":"one\ntwo"}],"valid":false},{"name":"an extra key","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely","note":"A reason.","weight":3}],"valid":false},{"name":"a missing key","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":[{"factId":"t1","direction":"more_likely"}],"valid":false},{"name":"not a list","facts":[{"id":"t1","kind":"employer_tenure_months","months":30},{"id":"v1","kind":"vesting_estimate","stage":"cliff_passed","estimate":true},{"id":"o1","kind":"openness_score","score":40,"scoredOn":"2026-11-29"}],"factors":{"factId":"t1"},"valid":false}]}
$move_vectors$::jsonb);
grant select on move_vectors to public;

select is(pg_temp.q($q$select pg_catalog.count(*)::text from move_vectors as vector_row
  cross join pg_catalog.jsonb_array_elements(vector_row.doc -> 'band') as band_case(value)
  where private.autonomous_sourcing_move_band((band_case.value ->> 'score')::integer)
    is distinct from band_case.value ->> 'band'$q$), '0',
  'the SQL band answers every shared band vector as the domain does');
select is(pg_temp.q($q$select (private.autonomous_sourcing_move_band(-1) is null
  and private.autonomous_sourcing_move_band(101) is null)::text$q$), 'true',
  'and has no band outside 0 to 100');
select is(pg_temp.q($q$select pg_catalog.jsonb_array_length(doc -> 'band')::text from move_vectors$q$), '9',
  'there are 9 shared band vectors');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from move_vectors as vector_row
  cross join pg_catalog.jsonb_array_elements(vector_row.doc -> 'facts') as fact_case(value)
  where not private.autonomous_sourcing_move_facts_are_valid(fact_case.value -> 'facts')
    or private.autonomous_sourcing_move_facts_have_signal(fact_case.value -> 'facts')
      is distinct from (fact_case.value ->> 'hasSignal')::boolean$q$), '0',
  'every list the domain builds is valid in SQL, with the signal the vector announces');
select is(pg_temp.q($q$select pg_catalog.jsonb_array_length(doc -> 'facts')::text from move_vectors$q$), '14',
  'there are 14 shared fact list vectors');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from move_vectors as vector_row
  cross join pg_catalog.jsonb_array_elements(vector_row.doc -> 'invalidFacts') as fact_case(value)
  where private.autonomous_sourcing_move_facts_are_valid(fact_case.value -> 'facts')$q$), '0',
  'SQL refuses every shared invalid list');
select is(pg_temp.q($q$select pg_catalog.jsonb_array_length(doc -> 'invalidFacts')::text from move_vectors$q$), '22',
  'there are 22 shared invalid list vectors');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from move_vectors as vector_row
  cross join pg_catalog.jsonb_array_elements(vector_row.doc -> 'factorLists') as factor_case(value)
  where private.autonomous_sourcing_move_factors_are_valid(
      factor_case.value -> 'factors', factor_case.value -> 'facts')
    is distinct from (factor_case.value ->> 'valid')::boolean$q$), '0',
  'SQL answers every shared stored-factor vector as the domain does');
select is(pg_temp.q($q$select pg_catalog.jsonb_array_length(doc -> 'factorLists')::text from move_vectors$q$), '14',
  'there are 14 shared stored-factor vectors');
select is(pg_temp.q($q$select (private.autonomous_sourcing_move_facts_are_valid('[]'::jsonb)
  and not private.autonomous_sourcing_move_facts_are_valid(null)
  and not private.autonomous_sourcing_move_facts_have_signal('[]'::jsonb)
  and not private.autonomous_sourcing_move_facts_have_signal(null))::text$q$), 'true',
  'an empty list is valid and has no signal, and null is neither');

-- ---------------------------------------------------------------------------
-- Helpers of the rows
-- ---------------------------------------------------------------------------

create function pg_temp.facts_sig() returns jsonb language sql immutable as $function$
  select '[{"id": "t1", "kind": "employer_tenure_months", "months": 47}, {"id": "v1", "kind": "vesting_estimate", "stage": "cliff_passed", "estimate": true}, {"id": "o1", "kind": "openness_score", "score": 40, "scoredOn": "2026-11-30"}]'::jsonb $function$;
create function pg_temp.facts_ten() returns jsonb language sql immutable as $function$
  select '[{"id": "t1", "kind": "employer_tenure_months", "months": 47}, {"id": "v1", "kind": "vesting_estimate", "stage": "cliff_passed", "estimate": true}]'::jsonb $function$;
-- A not_enough_data row of result n naming judgement j (n when null), as an insert.
create function pg_temp.nrow_sql(p_n integer, p_jud integer default null, p_cycle uuid default null)
returns text language sql as $function$
  select pg_catalog.format($q$insert into app.autonomous_sourcing_move_reads (role_id, cycle_id, result_id,
      judgement_id, status, facts_json, signals_as_of, settled_at)
    values (%L, %L, %L, %L, 'not_enough_data', %L, pg_catalog.date(pg_catalog.now()), pg_catalog.now())$q$,
    pg_temp.tid(100), coalesce(p_cycle, pg_temp.cy(1)), pg_temp.rid(p_n),
    pg_temp.jid(coalesce(p_jud, p_n)), pg_temp.facts_ten()::text)
$function$;
-- An open AI run and a reading row of result n, as inserts: the round's, or another cycle's.
create function pg_temp.reading_sql(p_n integer, p_cycle uuid default null, p_attempts integer default 1)
returns text
language sql as $function$
  select pg_catalog.format($q$insert into app.ai_runs (id, capability, prompt_version_id, provider, model,
      status, idempotency_key, input_manifest_json, started_at)
    values (%L, 'autonomous_sourcing_move_read', 'ae000000-0000-4000-8000-000000000001', 'openai',
      'gpt-6-sol', 'processing', 'autonomous-sourcing-move-read:' || %L || ':' || %s,
      pg_catalog.jsonb_build_object('moveReadId', %L::text), pg_catalog.now());
    insert into app.autonomous_sourcing_move_reads (id, role_id, cycle_id, result_id, judgement_id,
      status, facts_json, signals_as_of, prompt_version_id, ai_run_id, attempt_count, claim_token)
    values (%L, %L, %L, %L, %L, 'reading', %L, pg_catalog.date(pg_catalog.now()),
      'ae000000-0000-4000-8000-000000000001', %L, %s, %L)$q$,
    pg_temp.tid(7000 + p_n), pg_temp.tid(7100 + p_n), p_attempts, pg_temp.tid(7100 + p_n),
    pg_temp.tid(7100 + p_n), pg_temp.tid(100), coalesce(p_cycle, pg_temp.cy(1)), pg_temp.rid(p_n),
    pg_temp.jid(p_n), pg_temp.facts_sig()::text, pg_temp.tid(7000 + p_n), p_attempts,
    case when p_cycle is null then pg_temp.tok(pg_temp.cy(1)) else pg_temp.tid(9998) end)
$function$;
-- The settle update of a reading row of result n to scored, with these overrides.
create function pg_temp.scored_sql(p_n integer, p_band text default 'high',
  p_factors text default '[{"factId": "t1", "direction": "more_likely", "note": "Long tenure."}]',
  p_summary text default 'Long tenure makes a move more likely.') returns text
language sql as $function$
  select pg_catalog.format($q$update app.autonomous_sourcing_move_reads set status = 'scored', score = 70,
      band = %L, factors_json = %L::jsonb, summary = %L, claim_token = null,
      settled_at = pg_catalog.now() where id = %L$q$,
    p_band, p_factors, p_summary, pg_temp.tid(7100 + p_n))
$function$;
grant execute on function pg_temp.facts_sig(), pg_temp.facts_ten(),
  pg_temp.nrow_sql(integer, integer, uuid), pg_temp.reading_sql(integer, uuid, integer),
  pg_temp.scored_sql(integer, text, text, text) to public;

-- ---------------------------------------------------------------------------
-- Judgement first
-- ---------------------------------------------------------------------------

select is(pg_temp.trap(pg_temp.nrow_sql(1)), 'ok',
  'a read of a result with a saved fit judgement of its round is accepted');
select is(pg_temp.trap(pg_temp.nrow_sql(12)), '23514',
  'a read of a result with no judgement is refused');
select is(pg_temp.trap(pg_temp.nrow_sql(1, 2)), '23514',
  'a read naming another result''s judgement is refused');
select is(pg_temp.trap(pg_temp.nrow_sql(11, 11)), '23514',
  'a read naming another round''s judgement is refused');
select is(pg_temp.trap(pg_catalog.format($q$insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id,
      batch_index, result_ids, status, attempt_count, settled_at)
    values (%L, %L, %L, 12, array[%L::uuid], 'persisted', 1, pg_catalog.now());
    insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id, attempt,
      status, invalid_reason, prompt_version_id, role_brain_version_id, profile_snapshot_id,
      projection_version, fit_schema_version, brief_id, fit_turns)
    values (%L, %L, %L, %L, %L, 1, 'invalid', 'output_invalid',
      'ad000000-0000-4000-8000-000000000001', %L, %L, 2, 1, %L, 1);
    %s$q$, pg_temp.bt(12), pg_temp.tid(100), pg_temp.cy(1), pg_temp.rid(12), pg_temp.jid(12),
    pg_temp.tid(100), pg_temp.rid(12), pg_temp.cy(1), pg_temp.bt(12), pg_temp.tid(101), pg_temp.sn(12),
    pg_temp.tid(171), pg_temp.nrow_sql(12))), '23514',
  'a read of a result whose judgement is invalid is refused');
select is(pg_temp.trap(pg_catalog.replace(pg_temp.nrow_sql(1), '''not_enough_data''', '''scored''')),
  '23514', 'a read is never inserted already scored');
select is(pg_temp.scene_as('provena_worker', null, array[
  $q$select pg_catalog.count(*)::text from app.autonomous_sourcing_move_reads$q$]),
  ' | raised 42501', 'the worker cannot read the table directly');

-- ---------------------------------------------------------------------------
-- Immutability
-- ---------------------------------------------------------------------------

select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1)), 'ok',
  'a reading row settles to scored once');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1)
  || ';update app.autonomous_sourcing_move_reads set score = 10, band = ''low'''), '55000',
  'a scored row''s score cannot change');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1)
  || ';update app.autonomous_sourcing_move_reads set status = ''invalid'''), '55000',
  'nor its status');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1)
  || ';update app.autonomous_sourcing_move_reads set summary = ''Another summary.'''), '55000',
  'nor its summary, nor its factors');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1)
  || ';delete from app.autonomous_sourcing_move_reads'), '55000',
  'a read is never deleted');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';delete from app.autonomous_sourcing_move_reads'),
  '55000', 'not even a reading one');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1)
  || ';update app.autonomous_sourcing_move_reads set score = null, band = null, factors_json = null,
    summary = null, facts_json = null, redacted_at = pg_catalog.now()'), 'ok',
  'the redaction alone changes a scored row, blanking its content');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1)
  || ';update app.autonomous_sourcing_move_reads set score = null, band = null, factors_json = null,
    summary = null, facts_json = null, redacted_at = pg_catalog.now();
    update app.autonomous_sourcing_move_reads set redacted_at = pg_catalog.now() + interval ''1 day'''),
  '55000', 'and only once');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1)
  || ';update app.autonomous_sourcing_move_reads set redacted_at = pg_catalog.now()'),
  '55000', 'a redaction that leaves content is refused');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1, 'low')),
  'autonomous_sourcing_move_reads_scored_check', 'a band that differs from the score''s is refused');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1, 'high',
  '[{"factId": "h1", "direction": "more_likely", "note": "Not supplied."}]')),
  'autonomous_sourcing_move_reads_scored_check', 'a factor citing a fact the row does not hold is refused');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1, 'high',
  '[{"factId": "t1", "direction": "more_likely", "note": "One."}]', E'Two\nlines')),
  'autonomous_sourcing_move_reads_scored_check', 'a summary of two lines is refused');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';update app.autonomous_sourcing_move_reads set facts_json = ''[]'''),
  '55000', 'a reading row keeps its facts');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';update app.autonomous_sourcing_move_reads
    set attempt_count = 2'), '55000', 'a second attempt needs a new run');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';update app.autonomous_sourcing_move_reads
    set status = ''not_enough_data'', settled_at = pg_catalog.now(), claim_token = null'),
  '55000', 'a reading row never becomes not_enough_data');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';update app.autonomous_sourcing_move_reads
    set status = ''skipped'', skip_reason = ''interrupted'', settled_at = pg_catalog.now(),
      claim_token = null'), 'ok', 'a reading row can be skipped');
select is(pg_temp.trap(pg_temp.reading_sql(1) || ';update app.autonomous_sourcing_move_reads
    set cost_micro_usd = 10;update app.autonomous_sourcing_move_reads set cost_micro_usd = 5'),
  '55000', 'the cost of a read never falls');
select is(pg_temp.trap(pg_temp.nrow_sql(1) || ';update app.autonomous_sourcing_move_reads
    set score = 5'), '55000', 'a settled not_enough_data row changes only by redaction');
select is(pg_temp.trap(pg_catalog.replace(pg_temp.nrow_sql(1), pg_temp.facts_ten()::text,
  pg_temp.facts_sig()::text)), 'autonomous_sourcing_move_reads_not_enough_check',
  'not_enough_data with facts beyond tenure is refused');

-- ---------------------------------------------------------------------------
-- The judgement lock
-- ---------------------------------------------------------------------------

select is(pg_temp.trap(pg_temp.nrow_sql(1) || ';update app.autonomous_sourcing_judgements
    set verdict = ''maybe'' where id = ''' || pg_temp.jid(1)::text || '''::uuid'), '55000',
  'once a read follows a judgement its verdict cannot change');
select is(pg_temp.trap(pg_temp.nrow_sql(1) || ';update app.autonomous_sourcing_judgements
    set status = ''invalid'' where id = ''' || pg_temp.jid(1)::text || '''::uuid'), '55000',
  'nor its status');
select is(pg_temp.trap(pg_temp.nrow_sql(1) || ';update app.autonomous_sourcing_judgements
    set fit_rank = 0 where id = ''' || pg_temp.jid(1)::text || '''::uuid'), '55000',
  'nor its rank');
select is(pg_temp.trap(pg_temp.nrow_sql(1) || ';update app.autonomous_sourcing_judgements
    set reason = ''[redacted]'', still_to_check = ''[redacted]''
    where id = ''' || pg_temp.jid(1)::text || '''::uuid'), 'ok',
  'but the redaction of its text still passes');
select is(pg_temp.trap('update app.autonomous_sourcing_judgements set confidence = ''medium''
    where id = ''' || pg_temp.jid(2)::text || '''::uuid'), 'ok',
  'a judgement with no read updates as before');
-- ---------------------------------------------------------------------------
-- Helpers of the doors
-- ---------------------------------------------------------------------------

-- Pins another policy version on the newest cycle of Role 1: the switch, the caps and the share of
-- rejections the reject sample draws.
create function pg_temp.policy(p_cycle_cap bigint default 5000000, p_monthly_cap bigint default 50000000,
  p_enabled boolean default true, p_percent integer default 10) returns text
language plpgsql as $function$
declare caller text := current_user; version_id uuid := pg_catalog.gen_random_uuid();
begin
  set local role provena_migrator;
  insert into app.autonomous_sourcing_policy_versions (id, version_number, origin, cycle_cap_micro_usd,
    monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle, judged_per_cycle_max,
    move_read_enabled, reject_sample_percent)
  values (version_id, 91, 'migration', p_cycle_cap, p_monthly_cap, 5, 5, 200, p_enabled, p_percent);
  update app.autonomous_sourcing_cycles set policy_version_id = version_id where id = pg_temp.cy(1);
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
grant execute on function pg_temp.policy(bigint, bigint, boolean, integer) to public;

-- The stage door as outcome:enabled:prompt:pending:remaining, with the round's own cycle and token
-- unless given.
create function pg_temp.stg(p_limit integer default 50, p_cycle uuid default null, p_token uuid default null)
returns text language sql as $function$
  select loaded.outcome || ':' || coalesce(loaded.enabled::text, '-') || ':'
    || coalesce((loaded.prompt_version_id is not null)::text, '-') || ':'
    || coalesce(pg_catalog.jsonb_array_length(loaded.pending_json)::text, '-') || ':'
    || coalesce(loaded.remaining_count::text, '-')
  from private.load_autonomous_sourcing_move_read_stage(coalesce(p_cycle, pg_temp.cy(1)),
    coalesce(p_token, pg_temp.tok(pg_temp.cy(1))), p_limit) as loaded
$function$;
-- The number of a result id.
create function pg_temp.num(p_id text) returns integer language sql immutable as $function$
  select (pg_catalog.substr(p_id, 33, 4))::integer - 5200 $function$;
-- The results of the stage's pending list, in its order, as numbers of the fixture's results.
create function pg_temp.stg_order() returns text language sql as $function$
  select pg_catalog.string_agg(pg_temp.num(entry.value ->> 'resultId')::text, ',' order by entry.position)
  from private.load_autonomous_sourcing_move_read_stage(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), 50) as loaded
  cross join pg_catalog.jsonb_array_elements(loaded.pending_json) with ordinality as entry(value, position)
$function$;
-- The numbers of the results the round's reject sample preview picks.
create function pg_temp.sampled() returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
    (pg_catalog.substr(sampled.result_id::text, 33, 4)::integer - 5200)::text, ','
    order by sampled.result_id) from private.autonomous_sourcing_reject_sample_preview(%L) as sampled$q$, pg_temp.cy(1)))
$function$;
grant execute on function pg_temp.stg(integer, uuid, uuid), pg_temp.num(text), pg_temp.stg_order(),
  pg_temp.sampled() to public;

-- ---------------------------------------------------------------------------
-- The reject sample preview
-- ---------------------------------------------------------------------------

-- Finalizes the round in a subtransaction, with the share of rejections given, and compares the set
-- the draw marked with the preview taken before, as outcome:equal:size.
create function pg_temp.preview_vs_draw(p_percent integer default null) returns text
language plpgsql as $function$
declare
  caller text := current_user;
  cyc uuid := pg_temp.cy(1);
  before_set text;
  after_set text;
  finalized text;
  answer text;
begin
  set local role provena_migrator;
  begin
    if p_percent is not null then
      perform pg_temp.policy(5000000, 50000000, true, p_percent);
    end if;
    select pg_catalog.string_agg(sampled.result_id::text, ',' order by sampled.result_id) into before_set
    from private.autonomous_sourcing_reject_sample_preview(cyc) as sampled;
    select done.outcome into finalized
    from private.finalize_autonomous_sourcing_persona_cycle(cyc, pg_temp.tok(cyc), null) as done;
    select pg_catalog.string_agg(result_row.id::text, ',' order by result_row.id) into after_set
    from app.autonomous_sourcing_results as result_row
    where result_row.reject_sample and result_row.role_id = pg_temp.tid(100);
    raise exception using errcode = 'PT999', message = finalized || ':'
      || (before_set is not distinct from after_set)::text || ':'
      || coalesce(pg_catalog.cardinality(pg_catalog.string_to_array(after_set, ',')), 0)::text;
  exception when sqlstate 'PT999' then
    get stacked diagnostics answer = message_text;
  end;
  execute pg_catalog.format('set local role %I', caller);
  return answer;
end
$function$;
grant execute on function pg_temp.preview_vs_draw(integer) to public;
select is(pg_temp.preview_vs_draw(), 'completed:true:1',
  'the preview of the sample is the set the draw marks when the round ends, one of six rejections');
select is(pg_temp.preview_vs_draw(50), 'completed:true:3',
  'and equal to it when the share is half, three of six');
select is(pg_temp.sampled() ~ '^[4-9]$', true, 'the preview names one of the rejections');

-- ---------------------------------------------------------------------------
-- The stage
-- ---------------------------------------------------------------------------

select is(pg_temp.scene(null, array[$q$select pg_temp.stg(50, null, null)$q$,
  $q$select outcome from private.load_autonomous_sourcing_move_read_stage(null, null, 5)$q$,
  $q$select outcome from private.load_autonomous_sourcing_move_read_stage(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), 0)$q$,
  $q$select outcome from private.load_autonomous_sourcing_move_read_stage(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), 51)$q$]),
  'loaded:true:true:4:4 | invalid_request | invalid_request | invalid_request',
  'the stage refuses nulls and limits outside 1 to 50, and reads strong, maybe and the sampled rejection');
select is(pg_temp.scene(null, array[$q$select pg_temp.stg(2)$q$]), 'loaded:true:true:2:4',
  'a limit returns that many and counts every result still to read');
select is(pg_temp.scene(null, array[$q$select pg_temp.stg(5, pg_temp.tid(9990), pg_temp.tid(9991))$q$,
  $q$select pg_temp.stg(5, null, pg_temp.tid(9991))$q$]),
  'not_found:-:false:-:- | stale:-:false:-:-', 'an unknown round is not found and a wrong claim token is stale');
select is(pg_temp.scene($q$select pg_temp.lapse(pg_temp.cy(1))$q$, array[$q$select pg_temp.stg(5)$q$]),
  'stale:-:false:-:-', 'a lapsed lease is stale');
select is(pg_temp.scene($q$update app.autonomous_sourcing_cycles set status = 'planning' where id = pg_temp.cy(1)$q$,
  array[$q$select pg_temp.stg(5)$q$]), 'stale:-:false:-:-', 'a round that is not judging is stale');
select is(pg_temp.scene(null, array[$q$select pg_temp.stg_order()$q$]),
  '1,2,3,' || pg_temp.sampled(),
  'results come strong first, then maybe, then the sampled rejection, and never a rejection that was not sampled, a redacted profile, another round''s result or one with no judgement');
select is(pg_temp.scene(null, array[$q$select pg_temp.stg(50)$q$, $q$select pg_temp.stg(50)$q$],
  $q$select (cycle_row.move_read_prompt_version_id = 'ae000000-0000-4000-8000-000000000001')::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = pg_temp.cy(1)$q$),
  'loaded:true:true:4:4 | loaded:true:true:4:4 | true', 'the stage pins the prompt on the round');
select is(pg_temp.scene(null, array[
  $q$select pg_catalog.string_agg(entry.key, ',' order by entry.key)
    from private.load_autonomous_sourcing_move_read_stage(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), 1) as loaded
    cross join pg_catalog.jsonb_object_keys(loaded.pending_json -> 0) as entry(key)$q$,
  $q$select pg_catalog.string_agg(entry.key, ',' order by entry.key)
    from private.load_autonomous_sourcing_move_read_stage(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), 1) as loaded
    cross join pg_catalog.jsonb_object_keys(loaded.pending_json -> 0 -> 'profile') as entry(key)$q$,
  $q$select pg_catalog.string_agg(entry.key, ',' order by entry.key)
    from private.load_autonomous_sourcing_move_read_stage(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), 1) as loaded
    cross join pg_catalog.jsonb_object_keys(loaded.pending_json -> 0 -> 'profile' -> 'currentEmployment' -> 0) as entry(key)$q$,
  $q$select (loaded.pending_json::text !~ '(Synthetic|Employer|London|Ran the payment|employerName|fullName|linkedin)')::text
    from private.load_autonomous_sourcing_move_read_stage(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), 50) as loaded$q$]),
  'personId,profile,resultId | currentEmployment,pastEmployment,schemaVersion | companyId,endDate,providerCompanyId,startDate,title | true',
  'a pending result carries the employment of the profile with the ids, dates and title, and no name, link, location or text');
select is(pg_temp.scene($q$select pg_temp.policy(5000000, 50000000, false, 10)$q$, array[$q$select pg_temp.stg(50)$q$],
  $q$select (cycle_row.move_read_prompt_version_id is null)::text || ':' || (select pg_catalog.count(*)::text
    from app.autonomous_sourcing_move_reads) from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.id = pg_temp.cy(1)$q$),
  'disabled:false:false:-:- | true:0', 'the disabled round pins no prompt and writes no row');
select is(pg_temp.scene($q$update app.ai_prompt_versions set retired_at = pg_catalog.now()
    where id = 'ae000000-0000-4000-8000-000000000001'$q$, array[$q$select pg_temp.stg(50)$q$]),
  'prompt_unavailable:true:false:-:-', 'with no active prompt the stage says so');
select is(pg_temp.scene($q$update app.autonomous_sourcing_cycles set
      move_read_prompt_version_id = 'ae000000-0000-4000-8000-000000000001' where id = pg_temp.cy(1);
    update app.ai_prompt_versions set retired_at = pg_catalog.now()
    where id = 'ae000000-0000-4000-8000-000000000001'$q$, array[$q$select pg_temp.stg(50)$q$]),
  'prompt_unavailable:true:false:-:-', 'and so when the prompt the round pinned was retired');
select is(pg_temp.scene(pg_temp.reading_sql(11, pg_temp.cy0(1)), array[$q$select pg_temp.stg(50)$q$],
  $q$select (select read_row.status || ':' || read_row.skip_reason || ':' || read_row.cost_micro_usd::text
      from app.autonomous_sourcing_move_reads as read_row where read_row.id = pg_temp.tid(7111))
    || ' ' || (select run_row.status::text || ':' || run_row.error_code from app.ai_runs as run_row
      where run_row.id = pg_temp.tid(7011))
    || ' ' || (select cycle_row.cost_micro_usd::text from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.id = pg_temp.cy0(1))$q$),
  'loaded:true:true:4:4 | skipped:interrupted:50000 failed:workflow_interrupted 50000',
  'the stage ends the open call an earlier round left, failing its run as interrupted and charging the reserve to the read and its round');
select is(pg_temp.scene(pg_temp.nrow_sql(1), array[$q$select pg_temp.stg(50)$q$]), 'loaded:true:true:3:3',
  'a result with a settled read is not read again');
select is(pg_temp.scene(pg_temp.reading_sql(1), array[$q$select pg_temp.stg(50)$q$]), 'loaded:true:true:4:4',
  'a result whose read is still waiting for an attempt is listed');
-- ---------------------------------------------------------------------------
-- The employer's market facts
-- ---------------------------------------------------------------------------

-- The signals door for result n and an employer id, as outcome:day:company, with the round's cycle
-- unless given.
create function pg_temp.sig(p_n integer, p_exa text, p_cycle uuid default null) returns text
language sql as $function$
  select read_row.outcome || ':' || coalesce((read_row.as_of = pg_temp.today())::text, '-') || ':'
    || coalesce(read_row.company_json::text, '-')
  from private.read_autonomous_sourcing_move_signals(coalesce(p_cycle, pg_temp.cy(1)),
    pg_temp.rid(p_n), p_exa) as read_row
$function$;
-- One part of the company json the door answers for result n.
create function pg_temp.sigp(p_n integer, p_exa text, p_path text[]) returns text language sql as $function$
  select (read_row.company_json #>> p_path)
  from private.read_autonomous_sourcing_move_signals(pg_temp.cy(1), pg_temp.rid(p_n), p_exa) as read_row
$function$;
grant execute on function pg_temp.sig(integer, text, uuid), pg_temp.sigp(integer, text, text[]) to public;

select is(pg_temp.scene(null, array[
  $q$select pg_temp.sig(1, null)$q$,
  $q$select pg_temp.sig(1, pg_catalog.repeat('x', 65))$q$,
  $q$select pg_temp.sig(1, 'exa-co-2')$q$,
  $q$select pg_temp.sig(12, 'exa-co-1')$q$,
  $q$select pg_temp.sig(11, 'exa-co-1')$q$,
  $q$select pg_temp.sig(10, 'exa-co-1')$q$,
  $q$select pg_temp.sig(1, 'exa-co-1', pg_temp.tid(9990))$q$]),
  'invalid_request:-:- | invalid_request:-:- | invalid_request:-:- | not_found:-:- | not_found:-:- | not_found:-:- | not_found:-:-',
  'the signals door refuses nulls, an id that is not the profile''s employer, a result that is not read this round and an unknown round');
select is(pg_temp.scene($q$update app.autonomous_sourcing_cycles set status = 'planning' where id = pg_temp.cy(1)$q$,
  array[$q$select pg_temp.sig(1, 'exa-co-1')$q$]), 'stale:-:-', 'a round that is not judging is stale');
select is(pg_temp.scene(null, array[$q$select pg_temp.sig(2, 'exa-co-2')$q$]), 'untracked:true:-',
  'an employer the market does not track is untracked, with the day');
select is(pg_temp.scene(null, array[
  $q$select pg_temp.sigp(1, 'exa-co-1', array['headcount', 'latest', 'headcount'])$q$,
  $q$select pg_temp.sigp(1, 'exa-co-1', array['headcount', 'sixMonthsBefore', 'headcount'])$q$,
  $q$select pg_temp.sigp(1, 'exa-co-1', array['headcount', 'twelveMonthsBefore', 'headcount'])$q$,
  $q$select pg_temp.sigp(1, 'exa-co-1', array['lastRound', 'token'])$q$,
  $q$select pg_temp.sigp(1, 'exa-co-1', array['lastRound', 'on'])$q$,
  $q$select pg_temp.sigp(1, 'exa-co-1', array['openness', 'score'])$q$]),
  '80 | 100 | 120 | series_b | 2024-06-15 | 40',
  'an employer with both providers is read from Crustdata: the latest point, the points about 6 and 12 months before it, the last round and the score');
select is(pg_temp.scene(null, array[
  $q$select (select pg_catalog.string_agg(entry.value ->> 'event' || ':' || (entry.value ->> 'strength'), ',' order by entry.position)
    from private.read_autonomous_sourcing_move_signals(pg_temp.cy(1), pg_temp.rid(1), 'exa-co-1') as read_row
    cross join pg_catalog.jsonb_array_elements(read_row.company_json -> 'events') with ordinality as entry(value, position))$q$,
  $q$select (select pg_catalog.string_agg(entry.key, ',' order by entry.key)
    from private.read_autonomous_sourcing_move_signals(pg_temp.cy(1), pg_temp.rid(1), 'exa-co-1') as read_row
    cross join pg_catalog.jsonb_object_keys(read_row.company_json) as entry(key))$q$,
  $q$select (read_row.company_json::text !~ '(source|evidence|https|Synthetic|domain|exa-co|name)')::text
    from private.read_autonomous_sourcing_move_signals(pg_temp.cy(1), pg_temp.rid(1), 'exa-co-1') as read_row$q$]),
  'hiring_freeze:medium,layoffs:high | events,headcount,lastRound,openness | true',
  'live events come newest first and a signal that is not live is left out; no source, evidence, name or id is returned');
select is(pg_temp.scene(null, array[
  $q$select pg_temp.sigp(3, 'exa-co-3', array['headcount', 'latest', 'headcount'])$q$,
  $q$select coalesce(pg_temp.sigp(3, 'exa-co-3', array['headcount', 'twelveMonthsBefore']), 'none')$q$,
  $q$select coalesce(pg_temp.sigp(3, 'exa-co-3', array['openness']), 'none')$q$,
  $q$select coalesce(pg_temp.sigp(3, 'exa-co-3', array['events']), 'none')$q$,
  $q$select coalesce(pg_temp.sigp(3, 'exa-co-3', array['lastRound']), 'none')$q$]),
  '50 | none | none | [] | none',
  'an employer with only Exa points is read from them, and a score three days old gives no events and no score');
select is(pg_temp.scene(null, array[
  $q$select coalesce(pg_temp.sigp(pg_temp.sampled()::integer, 'exa-co-4', array['events']), 'none')$q$,
  $q$select coalesce(pg_temp.sigp(pg_temp.sampled()::integer, 'exa-co-4', array['openness', 'score']), 'none')$q$,
  $q$select coalesce(pg_temp.sigp(pg_temp.sampled()::integer, 'exa-co-4', array['headcount']), 'none')$q$]),
  '[] | 0 | none',
  'a dormant company is read with the zero score it ended on and no figures it never had');

-- ---------------------------------------------------------------------------
-- Admitting a call
-- ---------------------------------------------------------------------------

-- The prompt pinned on the round, as the stage does.
create function pg_temp.pin_sql() returns text language sql as $function$
  select pg_catalog.format($q$update app.autonomous_sourcing_cycles set
    move_read_prompt_version_id = 'ae000000-0000-4000-8000-000000000001' where id = %L$q$, pg_temp.cy(1))
$function$;
-- The begin door for result n as outcome:attempt, with these facts, token and day.
create function pg_temp.bgn(p_n integer, p_facts jsonb default null, p_token uuid default null,
  p_day date default null) returns text language sql as $function$
  select begun.outcome || ':' || coalesce(begun.attempt_number::text, '-')
  from private.begin_autonomous_sourcing_move_read(pg_temp.cy(1), coalesce(p_token, pg_temp.tok(pg_temp.cy(1))),
    pg_temp.rid(p_n), coalesce(p_facts, pg_temp.facts_sig()), coalesce(p_day, pg_temp.today())) as begun
$function$;
-- The state of result n's read as status:attempts:cost:run status:cycle cost.
create function pg_temp.mr(p_n integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce((select read_row.status || ':' || read_row.attempt_count::text
      || ':' || read_row.cost_micro_usd::text || ':' || coalesce(run_row.status::text, '-')
      || ':' || coalesce(read_row.skip_reason, read_row.invalid_reason, '-')
    from app.autonomous_sourcing_move_reads as read_row
    left join app.ai_runs as run_row on run_row.id = read_row.ai_run_id
    where read_row.result_id = %L), 'none') || ' ' || (select cycle_row.cost_micro_usd::text
      from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L)$q$, pg_temp.rid(p_n), pg_temp.cy(1)))
$function$;
create function pg_temp.lapse_sql() returns text language sql as $function$
  select pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
    where id = (select cycle_row.job_run_id from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.id = %L)$q$, pg_temp.cy(1))
$function$;
grant execute on function pg_temp.lapse_sql(), pg_temp.pin_sql(), pg_temp.bgn(integer, jsonb, uuid, date), pg_temp.mr(integer) to public;

select is(pg_temp.scene(pg_temp.pin_sql(), array[
  $q$select outcome from private.begin_autonomous_sourcing_move_read(null, null, null, null, null)$q$,
  $q$select pg_temp.bgn(1, '[{"id": "t1", "kind": "age", "months": 3}]')$q$,
  $q$select outcome from private.begin_autonomous_sourcing_move_read(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), pg_temp.rid(1), pg_temp.facts_sig(), null)$q$,
  $q$select pg_temp.bgn(1, null, pg_temp.tid(9999))$q$,
  $q$select outcome from private.begin_autonomous_sourcing_move_read(pg_temp.tid(9990), pg_temp.tid(9991), pg_temp.rid(1), pg_temp.facts_sig(), pg_temp.today())$q$]),
  'invalid_request | invalid_request:- | invalid_request | stale:- | not_found',
  'the begin door refuses nulls, a list that is not valid and a stale claim, and does not find an unknown round');
select is(pg_temp.scene(pg_temp.pin_sql() || ';' || pg_temp.lapse_sql(), array[$q$select pg_temp.bgn(1)$q$]),
  'stale:-', 'a lapsed lease is stale');
select is(pg_temp.scene(pg_temp.pin_sql(), array[
  $q$select pg_temp.bgn(12)$q$, $q$select pg_temp.bgn(11)$q$, $q$select pg_temp.bgn(10)$q$,
  $q$select pg_temp.bgn(((select x from pg_catalog.generate_series(4, 9) as x
    where x <> pg_temp.sampled()::integer limit 1)))$q$]),
  'ineligible:- | ineligible:- | ineligible:- | ineligible:-',
  'a result with no judgement, another round''s result, a redacted profile and a rejection nobody sampled are ineligible');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$, $q$select pg_temp.bgn(1)$q$],
  $q$select pg_temp.mr(1)$q$),
  'admitted:1 | busy:- | reading:1:0:processing:- 0',
  'a first attempt writes the run and the reading row, and a second begin under the same claim is busy');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$], $q$select pg_temp.q(pg_catalog.format(
  $s$select (select pg_catalog.string_agg(entry.key, ',' order by entry.key)
      from app.autonomous_sourcing_move_reads as read_row
      join app.ai_runs as run_row on run_row.id = read_row.ai_run_id
      cross join pg_catalog.jsonb_object_keys(run_row.input_manifest_json) as entry(key)
      where read_row.result_id = %L)
    || ' ' || (select run_row.idempotency_key = 'autonomous-sourcing-move-read:' || read_row.id::text || ':1'
        and run_row.capability = 'autonomous_sourcing_move_read' and run_row.model = 'gpt-6-sol'
      from app.autonomous_sourcing_move_reads as read_row
      join app.ai_runs as run_row on run_row.id = read_row.ai_run_id where read_row.result_id = %L)::text
    || ' ' || (select pg_catalog.count(*)::text from app.ai_run_sources as source_row
      join app.autonomous_sourcing_move_reads as read_row on read_row.ai_run_id = source_row.ai_run_id
      where read_row.result_id = %L and source_row.source_id = %L
        and source_row.source_type = 'person_profile_snapshot')$s$,
  pg_temp.rid(1), pg_temp.rid(1), pg_temp.rid(1), pg_temp.sn(1)))$q$),
  'admitted:1 | attemptNumber,cycleId,factIds,judgementId,moveReadId,promptVersionId,resultId,schemaVersion true 1',
  'the AI run has the deterministic key, a manifest of ids only and the profile snapshot as its one source');
select is(pg_temp.scene(pg_temp.pin_sql(), array[
  $q$select (begun.model || ':' || begun.reasoning_effort || ':' || (begun.prompt_template like 'Estimate how likely%')::text
    || ':' || (begun.output_schema_json -> 'required')::text || ':' || (begun.facts_json = pg_temp.facts_sig())::text
    || ':' || (begun.prompt_version_id = 'ae000000-0000-4000-8000-000000000001')::text)
    from private.begin_autonomous_sourcing_move_read(pg_temp.cy(1), pg_temp.tok(pg_temp.cy(1)), pg_temp.rid(1),
      pg_temp.facts_sig(), pg_temp.today()) as begun$q$]),
  'gpt-6-sol:medium:true:["score", "factors", "summary"]:true:true',
  'the begin door returns the stored prompt, schema and effort and the facts the model reads, and no verdict, reading or brief');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(2, pg_temp.facts_ten())$q$],
  $q$select pg_temp.mr(2) || ' ' || (select pg_catalog.count(*)::text from app.ai_runs as run_row
    where run_row.capability = 'autonomous_sourcing_move_read')$q$),
  'not_enough_data:- | not_enough_data:0:0:-:- 0 0',
  'facts with nothing beyond tenure end the result with a final row, no run and no cost');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(2, pg_temp.facts_ten())$q$,
  $q$select pg_temp.bgn(2, pg_temp.facts_ten())$q$, $q$select pg_temp.bgn(2)$q$]),
  'not_enough_data:- | already_read:- | already_read:-',
  'a result with a final read is read once: asking again, with more facts or not, is already read');
select is(pg_temp.scene(pg_temp.pin_sql() || ';' || pg_temp.nrow_sql(1), array[$q$select pg_temp.bgn(1)$q$]),
  'already_read:-', 'and a result read in an earlier step is already read');
select is(pg_temp.scene(null, array[$q$select pg_temp.bgn(1)$q$]), 'prompt_unavailable:-',
  'a round that pinned no prompt is prompt_unavailable');
select is(pg_temp.scene(pg_temp.pin_sql() || ';update app.ai_prompt_versions set retired_at = pg_catalog.now()
    where id = ''ae000000-0000-4000-8000-000000000001''', array[$q$select pg_temp.bgn(1)$q$]),
  'prompt_unavailable:-', 'and a pinned prompt that was retired is too');
select is(pg_temp.scene(pg_temp.pin_sql() || ';' || 'select pg_temp.policy(5000000, 50000000, false, 10)',
  array[$q$select pg_temp.bgn(1)$q$]), 'disabled:-', 'a round whose policy switched the read off admits nothing');
select is(pg_temp.scene(pg_temp.pin_sql() || ';update app.roles set status = ''paused''
    where id = ''' || pg_temp.tid(100)::text || '''::uuid', array[$q$select pg_temp.bgn(1)$q$]),
  'role_inactive:-', 'a Role that is not active admits nothing');
select is(pg_temp.scene(pg_temp.pin_sql() || ';select pg_temp.policy(99999, 50000000, true, 10)',
  array[$q$select pg_temp.bgn(1)$q$, $q$select pg_temp.bgn(3)$q$]),
  'admitted:1 | cycle_cap_reached:-',
  'the cycle cap refuses a call one reserve over it, counting the call already in flight');
select is(pg_temp.scene(pg_temp.pin_sql() || ';select pg_temp.policy(100000, 50000000, true, 10)',
  array[$q$select pg_temp.bgn(1)$q$, $q$select pg_temp.bgn(3)$q$, $q$select pg_temp.bgn(pg_temp.sampled()::integer)$q$]),
  'admitted:1 | admitted:1 | cycle_cap_reached:-', 'and allows a call that reaches the cap exactly');
select is(pg_temp.scene(pg_temp.pin_sql() || ';select pg_temp.policy(5000000, 49999, true, 10)',
  array[$q$select pg_temp.bgn(1)$q$]), 'monthly_cap_reached:-',
  'the Role''s monthly cap refuses a call that one reserve would cross');
select is(pg_temp.scene(pg_temp.pin_sql() || ';select pg_temp.policy(5000000, 99999, true, 10)',
  array[$q$select pg_temp.bgn(1)$q$, $q$select pg_temp.bgn(3)$q$]),
  'admitted:1 | monthly_cap_reached:-',
  'it counts a read still in flight through the Role''s in-flight reserve');
select is(pg_temp.scene(pg_temp.pin_sql() || ';select pg_temp.policy(5000000, 100000, true, 10)',
  array[$q$select pg_temp.bgn(1)$q$, $q$select pg_temp.bgn(3)$q$]), 'admitted:1 | admitted:1',
  'and allows a call that reaches the monthly cap exactly');
select is(pg_temp.scene(pg_temp.pin_sql() || ';' || pg_temp.reading_sql(1, pg_temp.cy(1)),
  array[$q$select pg_temp.bgn(1)$q$],
  $q$select pg_temp.mr(1) || ' ' || (select pg_temp.q('select run_row.status::text || '':'' || run_row.error_code
    from app.ai_runs as run_row where run_row.id = ''' || pg_temp.tid(7001)::text || '''::uuid'))$q$),
  'admitted:2 | reading:2:50000:processing:- 50000 failed:workflow_interrupted',
  'a call left open under another claim is failed as interrupted and charged the reserve, and the result is admitted again as attempt 2');
select is(pg_temp.scene(pg_temp.pin_sql() || ';' || pg_temp.reading_sql(1, pg_temp.cy(1), 2),
  array[$q$select pg_temp.bgn(1)$q$], $q$select pg_temp.mr(1)$q$),
  'attempts_exhausted:- | skipped:2:50000:failed:provider_failed 50000',
  'a result that used both attempts ends skipped as a provider failure, its open call charged');

-- ---------------------------------------------------------------------------
-- Settling a call
-- ---------------------------------------------------------------------------

create function pg_temp.ok_ans() returns jsonb language sql immutable as $function$
  select '{"status": "scored", "score": 70, "band": "high", "factors": [{"factId": "t1", "direction": "more_likely", "note": "Long tenure."}], "summary": "Long tenure makes a move more likely."}'::jsonb $function$;
-- The settle door for the read of result n as outcome:status, for its latest call unless a run is given.
create function pg_temp.stl(p_n integer, p_kind text, p_answer jsonb default null, p_error text default null,
  p_cost bigint default 30000, p_status text default 'calculated', p_token uuid default null,
  p_run uuid default null) returns text language sql as $function$
  select settled.outcome || ':' || coalesce(settled.status, '-')
  from private.settle_autonomous_sourcing_move_read(
    pg_temp.q(pg_catalog.format($q$select read_row.id::text from app.autonomous_sourcing_move_reads as read_row
      where read_row.result_id = %L$q$, pg_temp.rid(p_n)))::uuid,
    coalesce(p_token, pg_temp.tok(pg_temp.cy(1))),
    coalesce(p_run, pg_temp.q(pg_catalog.format($q$select read_row.ai_run_id::text from app.autonomous_sourcing_move_reads as read_row
      where read_row.result_id = %L$q$, pg_temp.rid(p_n)))::uuid),
    p_kind, p_answer, p_error, 1200, 400, p_cost, p_status) as settled
$function$;
-- A fingerprint of what a move door must never write: the results, the judgements and the cycles'
-- counters of Role 1.
create function pg_temp.finger() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.md5(
    (select coalesce(pg_catalog.string_agg(pg_catalog.to_jsonb(result_row)::text, ',' order by result_row.id), '')
      from app.autonomous_sourcing_results as result_row where result_row.role_id = pg_temp.tid(100))
    || (select coalesce(pg_catalog.string_agg(pg_catalog.to_jsonb(judgement_row)::text, ',' order by judgement_row.id), '')
      from app.autonomous_sourcing_judgements as judgement_row where judgement_row.role_id = pg_temp.tid(100))
    || (select coalesce(pg_catalog.string_agg(cycle_row.judged_count::text || '/' || cycle_row.queued_count::text,
        ',' order by cycle_row.id), '')
      from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = pg_temp.tid(100)))$q$)
$function$;
grant execute on function pg_temp.ok_ans(), pg_temp.stl(integer, text, jsonb, text, bigint, text, uuid, uuid),
  pg_temp.finger() to public;

select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'answered', pg_temp.ok_ans())$q$],
  $q$select pg_temp.mr(1)$q$),
  'admitted:1 | settled:scored | scored:1:30000:succeeded:- 30000',
  'an answered call settles the read scored, charging its cost to the read and the round');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'answered', '{"status": "invalid", "invalidReason": "protected_attribute"}'::jsonb)$q$],
  $q$select pg_temp.mr(1)$q$),
  'admitted:1 | settled:invalid | invalid:1:30000:succeeded:protected_attribute 30000',
  'an answer code refused settles the read invalid with the reason');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'answered', jsonb_set(pg_temp.ok_ans(), '{band}', '"low"'))$q$,
  $q$select pg_temp.stl(1, 'answered', jsonb_set(pg_temp.ok_ans(), '{factors,0,factId}', '"h1"'))$q$,
  $q$select pg_temp.stl(1, 'answered', jsonb_set(pg_temp.ok_ans(), '{summary}', to_jsonb(E'two\nlines'::text)))$q$,
  $q$select pg_temp.stl(1, 'answered', pg_temp.ok_ans() || '{"extra": 1}')$q$,
  $q$select pg_temp.stl(1, 'answered', jsonb_set(pg_temp.ok_ans(), '{score}', '101'))$q$,
  $q$select pg_temp.stl(1, 'answered', '{"status": "invalid", "invalidReason": "because"}'::jsonb)$q$,
  $q$select pg_temp.stl(1, 'answered', '{"status": "maybe"}'::jsonb)$q$],
  $q$select pg_temp.mr(1)$q$),
  'admitted:1 | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | reading:1:0:processing:- 0',
  'an answer with a band that is not the code''s, an uncited factor, two lines, an extra key, a score over 100 or an unknown reason is refused and nothing is written');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'provider_failed', null, 'provider_timeout')$q$, $q$select pg_temp.mr(1)$q$,
  $q$select pg_temp.bgn(1)$q$, $q$select pg_temp.stl(1, 'provider_failed', null, 'provider_unavailable')$q$],
  $q$select pg_temp.mr(1)$q$),
  'admitted:1 | settled:reading | reading:1:30000:failed:- 30000 | admitted:2 | settled:skipped | skipped:2:60000:failed:provider_failed 60000',
  'a provider failure leaves the read waiting for a second attempt, which the same claim may admit, and after the second it is skipped');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'provider_failed', null, 'provider_timeout', null, 'unknown')$q$],
  $q$select pg_temp.mr(1)$q$),
  'admitted:1 | settled:reading | reading:1:50000:failed:- 50000',
  'a call whose cost is not known is charged the reserve');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'reader_unavailable', null, 'provider_credits_exhausted', null, 'unknown')$q$],
  $q$select pg_temp.mr(1)$q$),
  'admitted:1 | settled:skipped | skipped:1:0:failed:reader_unavailable 0',
  'a reader that cannot be asked at all skips the read and charges nothing');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'answered', pg_temp.ok_ans())$q$, $q$select pg_temp.stl(1, 'answered', pg_temp.ok_ans())$q$,
  $q$select pg_temp.stl(1, 'provider_failed', null, 'provider_timeout')$q$], $q$select pg_temp.mr(1)$q$),
  'admitted:1 | settled:scored | replayed:scored | replayed:scored | scored:1:30000:succeeded:- 30000',
  'settling a call twice is a replay that writes and charges nothing');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'answered', pg_temp.ok_ans(), null, 30000, 'calculated', pg_temp.tid(9999))$q$],
  $q$select pg_temp.mr(1)$q$),
  'admitted:1 | stale:- | reading:1:0:processing:- 0', 'a call settled with the wrong claim token is stale and writes nothing');
select is(pg_temp.scene(pg_temp.pin_sql() || ';' || pg_temp.reading_sql(1, pg_temp.cy(1)), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'answered', pg_temp.ok_ans(), null, 30000, 'calculated', pg_temp.tid(9998), pg_temp.tid(7001))$q$],
  $q$select pg_temp.mr(1)$q$),
  'admitted:2 | stale:- | reading:2:50000:processing:- 50000',
  'a call the next claim interrupted can no longer be settled');
select is(pg_temp.finger(), pg_temp.finger(), 'the fingerprint is stable');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.finger()$q$, $q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'answered', pg_temp.ok_ans())$q$, $q$select pg_temp.bgn(2, pg_temp.facts_ten())$q$,
  $q$select pg_temp.finger()$q$]),
  pg_temp.finger() || ' | admitted:1 | settled:scored | not_enough_data:- | ' || pg_temp.finger(),
  'no door of the willingness read writes a result, a judgement or a cycle counter');
select is(pg_temp.scene(null, array[
  $q$select outcome || ':' || coalesce(status, '-') from private.settle_autonomous_sourcing_move_read(pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), 'answered', null, null, 1, 1, 1, 'calculated')$q$,
  $q$select outcome || ':' || coalesce(status, '-') from private.settle_autonomous_sourcing_move_read(pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), 'provider_failed', pg_temp.ok_ans(), 'provider_timeout', 1, 1, 1, 'calculated')$q$,
  $q$select outcome || ':' || coalesce(status, '-') from private.settle_autonomous_sourcing_move_read(pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), 'provider_failed', null, 'nope', 1, 1, 1, 'calculated')$q$,
  $q$select outcome || ':' || coalesce(status, '-') from private.settle_autonomous_sourcing_move_read(pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), 'reader_unavailable', null, 'provider_rate_limited', 1, 1, 1, 'calculated')$q$,
  $q$select outcome || ':' || coalesce(status, '-') from private.settle_autonomous_sourcing_move_read(pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), 'other', null, null, 1, 1, 1, 'calculated')$q$,
  $q$select outcome || ':' || coalesce(status, '-') from private.settle_autonomous_sourcing_move_read(pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), 'provider_failed', null, 'provider_timeout', -1, 1, 1, 'calculated')$q$,
  $q$select outcome || ':' || coalesce(status, '-') from private.settle_autonomous_sourcing_move_read(pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), 'provider_failed', null, 'provider_timeout', 1, 1, 1, 'calculated')$q$]),
  'invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | invalid_request:- | not_found:-',
  'the settle door refuses a malformed call before looking anything up and does not find an unknown read');
select is(pg_temp.scene(null, array[
  $q$select outcome from private.settle_autonomous_sourcing_move_read(pg_temp.tid(1), pg_temp.tid(2), pg_temp.tid(3), 'provider_failed', null, 'provider_timeout', 1, 1, null, 'calculated')$q$]),
  ' | raised 22023', 'a cost that is not valid raises');

-- ---------------------------------------------------------------------------
-- Closing the stage
-- ---------------------------------------------------------------------------

-- The close door as outcome:count, with the reason given.
create function pg_temp.cls(p_reason text default null, p_token uuid default null, p_cycle uuid default null)
returns text language sql as $function$
  select closed.outcome || ':' || coalesce(closed.skipped_count::text, '-')
  from private.close_autonomous_sourcing_move_read_stage(coalesce(p_cycle, pg_temp.cy(1)),
    coalesce(p_token, pg_temp.tok(pg_temp.cy(1))), p_reason) as closed
$function$;
-- The reads of the round as count:reasons, and whether the stage was closed.
create function pg_temp.reads() returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*)::text from app.autonomous_sourcing_move_reads as read_row
      where read_row.cycle_id = %L) || ':' || coalesce((select pg_catalog.string_agg(distinct read_row.status || '/' || coalesce(read_row.skip_reason, '-'), ',')
      from app.autonomous_sourcing_move_reads as read_row where read_row.cycle_id = %L), '-')
    || ':' || (select (cycle_row.move_reads_closed_at is not null)::text
      from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = %L)$q$,
    pg_temp.cy(1), pg_temp.cy(1), pg_temp.cy(1)))
$function$;
grant execute on function pg_temp.cls(text, uuid, uuid), pg_temp.reads() to public;

select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.cls('nonsense')$q$,
  $q$select outcome || ':' || coalesce(skipped_count::text, '-') from private.close_autonomous_sourcing_move_read_stage(null, null, null)$q$,
  $q$select pg_temp.cls(null, pg_temp.tid(9999))$q$,
  $q$select pg_temp.cls(null, null, pg_temp.tid(9990))$q$]),
  'invalid_request:- | invalid_request:- | stale:- | not_found:-',
  'the close door refuses a reason that is not in the list and a null call, and does not find an unknown round or accept a wrong claim');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.cls()$q$, $q$select pg_temp.reads()$q$, $q$select pg_temp.cls()$q$],
  $q$select pg_temp.reads()$q$),
  'closed:4 | 4:skipped/budget_exhausted:true | replayed:0 | 4:skipped/budget_exhausted:true',
  'closing writes a skipped row for each result no call reached, with budget_exhausted when no reason is given, once');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.cls('cycle_cap_reached')$q$],
  $q$select pg_temp.reads()$q$), 'closed:4 | 4:skipped/cycle_cap_reached:true',
  'with the reason the stage stopped for');
select is(pg_temp.scene(pg_temp.pin_sql() || ';' || pg_temp.reading_sql(1), array[$q$select pg_temp.cls('monthly_cap_reached')$q$],
  $q$select pg_temp.mr(1) || ' ' || pg_temp.reads()$q$),
  'closed:4 | skipped:1:50000:failed:interrupted 50000 4:skipped/interrupted,skipped/monthly_cap_reached:true',
  'closing interrupts a call still open, failing its run and charging the reserve, and skips the rest');
select is(pg_temp.scene(pg_temp.pin_sql() || ';' || pg_temp.reading_sql(1) || ';update app.ai_runs set status = ''failed'',
    error_code = ''provider_timeout'', completed_at = pg_catalog.now() where id = '''
    || pg_temp.tid(7001)::text || '''::uuid', array[$q$select pg_temp.cls('budget_exhausted')$q$],
  $q$select pg_temp.mr(1)$q$), 'closed:4 | skipped:1:0:failed:provider_failed 0',
  'a read waiting for an attempt that never came is skipped as a provider failure at no charge');
select is(pg_temp.scene(pg_temp.pin_sql() || ';select pg_temp.policy(5000000, 50000000, false, 10)',
  array[$q$select pg_temp.cls('budget_exhausted')$q$], $q$select pg_temp.reads()$q$),
  'closed:0 | 0:-:true', 'a round whose policy switched the read off writes no row');
select is(pg_temp.scene(pg_temp.pin_sql() || ';' || pg_temp.nrow_sql(1), array[$q$select pg_temp.cls()$q$],
  $q$select pg_temp.mr(1) || ' ' || pg_temp.reads()$q$),
  'closed:3 | not_enough_data:0:0:-:- 0 4:not_enough_data/-,skipped/budget_exhausted:true',
  'a result that has a read keeps it');

-- ---------------------------------------------------------------------------
-- The redaction
-- ---------------------------------------------------------------------------

-- The redaction door under test, 31 days on, as the number of snapshots it blanked.
create function pg_temp.red(p_door text default 'v3') returns text language sql as $function$
  select case p_door
    when 'v3' then (select redacted.redacted_count::text
      from private.redact_expired_autonomous_reject_profiles_v3(250, pg_catalog.now() + interval '31 days') as redacted)
    else (select redacted.redacted_count::text
      from private.redact_expired_autonomous_reject_profiles_v2(250, pg_catalog.now() + interval '31 days') as redacted)
    end
$function$;
grant execute on function pg_temp.red(text) to public;
-- Whether result n's read is redacted, has no content, and what its judgement's reason reads.
create function pg_temp.rd(p_n integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select (read_row.redacted_at is not null)::text || ':' || (read_row.facts_json is null)::text
      || ':' || (read_row.score is null)::text || ':' || read_row.status || ':' || judgement_row.reason
    from app.autonomous_sourcing_move_reads as read_row
    join app.autonomous_sourcing_judgements as judgement_row on judgement_row.id = read_row.judgement_id
    where read_row.result_id = %L$q$, pg_temp.rid(p_n)))
$function$;
grant execute on function pg_temp.rd(integer) to public;

select is(pg_temp.scene(pg_temp.nrow_sql(4) || ';' || pg_temp.nrow_sql(1), array[$q$select pg_temp.red('v3')$q$],
  $q$select pg_temp.rd(4) || ' ' || pg_temp.rd(1)$q$),
  '6 | true:true:true:not_enough_data:[redacted] false:false:true:not_enough_data:The profile shows payment systems work.',
  'thirty days after a rejection nobody reviewed the door blanks the snapshot, the judgement''s text and the read, and leaves the read of a queued result alone');
select is(pg_temp.scene(pg_temp.nrow_sql(4), array[$q$select pg_temp.red('v2')$q$], $q$select pg_temp.rd(4)$q$),
  '6 | false:false:true:not_enough_data:[redacted]',
  'the earlier door alone leaves the read until this door catches up');
select is(pg_temp.scene(pg_temp.reading_sql(4) || ';' || pg_temp.scored_sql(4), array[$q$select pg_temp.red('v3')$q$],
  $q$select pg_temp.rd(4)$q$), '6 | true:true:true:scored:[redacted]',
  'a scored read is blanked and stays a valid row');
select is(pg_temp.scene(pg_temp.reading_sql(4) || ';' || pg_temp.scored_sql(4), array[$q$select pg_temp.red('v3')$q$,
  $q$select pg_temp.red('v3')$q$]), '6 | 0', 'and the door blanks a read once');
select is(pg_temp.scene(null, array[$q$select count(*)::text from private.redact_expired_autonomous_reject_profiles_v3(0, pg_catalog.now())$q$]),
  ' | raised 22023', 'the redaction door refuses a batch size of zero');
select is(pg_temp.scene(pg_temp.reading_sql(4), array[$q$select pg_temp.red('v3')$q$],
  $q$select pg_temp.rd(4)$q$), '6 | false:false:true:reading:[redacted]',
  'a read still open is left alone');

-- ---------------------------------------------------------------------------
-- The web read
-- ---------------------------------------------------------------------------

-- A skipped row of result n, as an insert.
create function pg_temp.skip_sql(p_n integer, p_reason text) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.autonomous_sourcing_move_reads (role_id, cycle_id, result_id,
      judgement_id, status, skip_reason, settled_at)
    values (%L, %L, %L, %L, 'skipped', %L, pg_catalog.now())$q$, pg_temp.tid(100), pg_temp.cy(1),
    pg_temp.rid(p_n), pg_temp.jid(p_n), p_reason)
$function$;
-- The auth user of the fixture's Member n.
create function pg_temp.auth(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000373' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid $function$;
grant execute on function pg_temp.auth(integer) to public;
-- The web door as outcome:enabled:count for these results of Role n, as the Member.
create function pg_temp.wr(p_ids integer[], p_role integer default 1, p_member integer default 11,
  p_auth integer default 1) returns text language sql as $function$
  select loaded.outcome || ':' || coalesce(loaded.enabled::text, '-') || ':'
    || coalesce(pg_catalog.jsonb_array_length(loaded.reads_json)::text, '-')
  from private.load_autonomous_sourcing_move_reads(pg_temp.tid(p_member),
    pg_temp.auth(p_auth),
    pg_temp.tid(p_role * 100), (select pg_catalog.array_agg(pg_temp.rid(n)) from pg_catalog.unnest(p_ids) as n)) as loaded
$function$;
grant execute on function pg_temp.skip_sql(integer, text), pg_temp.wr(integer[], integer, integer, integer) to public;
-- The setup of the web scenes: a scored read on 1, not enough data on 2, a cap on 3, and not enough
-- data on rejection 5 (undrawn) and on rejection 4 (drawn into the sample).
create function pg_temp.web_sql() returns text language sql as $function$
  select pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1) || ';' || pg_temp.nrow_sql(2) || ';'
    || pg_temp.skip_sql(3, 'cycle_cap_reached') || ';' || pg_temp.nrow_sql(4) || ';' || pg_temp.nrow_sql(5)
    || ';update app.autonomous_sourcing_results set reject_sample = true where id = '''
    || pg_temp.rid(4)::text || '''::uuid'
$function$;
grant execute on function pg_temp.web_sql() to public;

select is(pg_temp.scene_as('provena_web', pg_temp.web_sql(), array[
  $q$select pg_temp.wr(array[1, 2], 1, 12, 2)$q$, $q$select pg_temp.wr(array[1], 1, 11, 2)$q$]),
  'actor_forbidden:-:- | actor_forbidden:-:-', 'a Member who is not active, or whose pair is wrong, is refused');
select is(pg_temp.scene_as('provena_web', null, array[
  $q$select outcome from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), null, array[pg_temp.rid(1)])$q$,
  $q$select outcome from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(100), null)$q$,
  $q$select outcome from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(100), array[null::uuid])$q$,
  $q$select outcome from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(100),
    (select array_agg(pg_temp.tid(i)) from generate_series(1, 201) as i))$q$,
  $q$select outcome from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(9990), array[pg_temp.rid(1)])$q$]),
  'invalid_request | invalid_request | invalid_request | invalid_request | role_not_found',
  'the web door refuses a null Role, a null or oversized list and a null element, and does not find an unknown Role');
select is(pg_temp.scene_as('provena_web', pg_temp.web_sql(), array[
  $q$select pg_temp.wr(array[1, 2, 3, 4, 5, 12])$q$, $q$select pg_temp.wr(array[1, 2, 3], 2)$q$]),
  'loaded:true:4 | loaded:true:0',
  'the web door returns the settled reads of the Role''s reviewable results only: not a rejection nobody drew, a result with no read or another Role''s');
select is(pg_temp.scene_as('provena_web', pg_temp.web_sql(), array[
  $q$select (select pg_catalog.string_agg(entry.value ->> 'resultId', ',' order by entry.position)
    from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(100),
      array[pg_temp.rid(1), pg_temp.rid(2), pg_temp.rid(3)]) as loaded
    cross join pg_catalog.jsonb_array_elements(loaded.reads_json) with ordinality as entry(value, position))
    = pg_temp.rid(1)::text || ',' || pg_temp.rid(2)::text || ',' || pg_temp.rid(3)::text$q$,
  $q$select (select pg_catalog.string_agg(entry.key, ',' order by entry.key)
    from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(100), array[pg_temp.rid(1)]) as loaded
    cross join pg_catalog.jsonb_object_keys(loaded.reads_json -> 0) as entry(key))$q$,
  $q$select (loaded.reads_json -> 0 ->> 'status') || ':' || (loaded.reads_json -> 0 ->> 'score') || ':'
      || (loaded.reads_json -> 0 ->> 'band') || ':' || (loaded.reads_json -> 0 -> 'factors' -> 0 ->> 'factId') || ':'
      || (loaded.reads_json -> 0 -> 'factors' -> 0 -> 'fact' ->> 'months') || ':'
      || (loaded.reads_json -> 0 -> 'factors' -> 0 -> 'fact' ->> 'kind') || ':'
      || coalesce(loaded.reads_json -> 0 ->> 'notAvailableReason', 'none')
    from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(100), array[pg_temp.rid(1)]) as loaded$q$,
  $q$select (loaded.reads_json::text !~ '(cost|prompt|ai_run|claim|attempt|"o1"|facts_json)')::text
    from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(100), array[pg_temp.rid(1)]) as loaded$q$,
  $q$select (loaded.reads_json -> 1 ->> 'notAvailableReason') || ',' || (loaded.reads_json -> 2 ->> 'notAvailableReason')
    from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(100),
      array[pg_temp.rid(1), pg_temp.rid(2), pg_temp.rid(3)]) as loaded$q$]),
  'true | band,factors,notAvailableReason,resultId,score,signalsAsOf,status,summary | scored:70:high:t1:47:employer_tenure_months:none | true | not_enough_data,cycle_cap_reached',
  'a read comes in order with the fact each factor cites and the reason a score is not available, and never the facts it did not cite, a prompt, a cost or a run');
select is(pg_temp.scene_as('provena_web', pg_temp.web_sql() || ';select pg_temp.policy(5000000, 50000000, false, 10)',
  array[$q$select pg_temp.wr(array[1, 2, 3, 4])$q$],
  $q$select (select pg_catalog.count(*)::text from app.autonomous_sourcing_move_reads)$q$),
  'loaded:false:0 | 5', 'with the switch off in the current policy the section is hidden and the stored reads are kept');
select is(pg_temp.scene_as('provena_web', pg_temp.reading_sql(1) || ';' || pg_temp.scored_sql(1) || ';update app.autonomous_sourcing_move_reads
    set score = null, band = null, factors_json = null, summary = null, facts_json = null, redacted_at = pg_catalog.now()',
  array[$q$select pg_temp.wr(array[1])$q$,
  $q$select (loaded.reads_json -> 0 ->> 'notAvailableReason') || ':' || (loaded.reads_json -> 0 -> 'factors')::text
    from private.load_autonomous_sourcing_move_reads(pg_temp.tid(11), pg_temp.auth(1), pg_temp.tid(100), array[pg_temp.rid(1)]) as loaded$q$]),
  'loaded:true:1 | redacted:[]', 'a redacted read says so and shows no factor');
select is(pg_temp.scene_as('provena_web', pg_temp.reading_sql(1), array[$q$select pg_temp.wr(array[1])$q$]),
  'loaded:true:0', 'a read still open is not shown');

-- ---------------------------------------------------------------------------
-- Spend
-- ---------------------------------------------------------------------------

-- The cycle's spend as ai charged:ai known:ai unknown:calls in flight, with whether the charged
-- amounts add up to the cycle's cost, and the Role's in-flight reserve and month spend.
create function pg_temp.spend() returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select spend.ai_charged::text || ':' || spend.ai_known::text || ':'
      || spend.ai_unknown::text || ':' || spend.calls_in_flight::text || ':'
      || ((spend.exa_charged + spend.ai_charged) = cycle_row.cost_micro_usd)::text || ':'
      || private.autonomous_sourcing_role_inflight_micro_usd(cycle_row.role_id)::text || ':'
      || private.autonomous_sourcing_month_spend_micro_usd(cycle_row.role_id)::text
    from app.autonomous_sourcing_cycles as cycle_row,
      lateral private.autonomous_sourcing_cycle_spend(cycle_row.id) as spend
    where cycle_row.id = %L$q$, pg_temp.cy(1)))
$function$;
grant execute on function pg_temp.spend() to public;

select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$], $q$select pg_temp.spend()$q$),
  'admitted:1 | 0:0:0:1:true:50000:0',
  'a read with its run open is a call in flight, holds the reserve against the Role''s month and costs nothing yet');
select is(pg_temp.scene(pg_temp.pin_sql(), array[$q$select pg_temp.bgn(1)$q$,
  $q$select pg_temp.stl(1, 'provider_failed', null, 'provider_timeout', null, 'unknown')$q$], $q$select pg_temp.spend()$q$),
  'admitted:1 | settled:reading | 50000:0:1:0:true:0:50000',
  'a call whose cost is not known is charged the reserve and counted as unknown');
select is(pg_temp.scene(pg_temp.reading_sql(11, pg_temp.cy0(1)), array[$q$select pg_temp.spend()$q$,
  $q$select pg_temp.q('select private.autonomous_sourcing_role_inflight_micro_usd(''' || pg_temp.tid(100)::text || '''::uuid)::text')$q$]),
  '0:0:0:0:true:0:0 | 0', 'a read of a round that ended holds no reserve');
select is(pg_temp.scene(pg_temp.nrow_sql(2), array[$q$select pg_temp.spend()$q$]), '0:0:0:0:true:0:0',
  'a result with no call costs nothing');

-- The last scenes run at the top level, not in a subtransaction, because the door that records a
-- call's calculated cost only does so for a run written by its own transaction, and nothing after
-- them depends on the state they leave.
select pg_temp.x(pg_temp.pin_sql());
set local role provena_worker;
select is(pg_temp.bgn(1) || ' | ' || pg_temp.stl(1, 'answered', pg_temp.ok_ans()), 'admitted:1 | settled:scored',
  'a call is admitted and settled');
reset role;
select is(pg_temp.spend(), '30000:30000:0:0:true:0:30000',
  'a settled call is charged and known, the month counts it, and the parts add up to the cycle''s cost');
select pg_temp.x(pg_temp.reading_sql(3, pg_temp.cy(1)));
set local role provena_worker;
select is(pg_temp.bgn(3) || ' | ' || pg_temp.stl(3, 'answered', pg_temp.ok_ans()), 'admitted:2 | settled:scored',
  'a result whose first call a crash left open is admitted again and settled');
reset role;
select is(pg_temp.spend(), '110000:60000:1:0:true:0:110000',
  'the interrupted call is charged the reserve once and counted as unknown beside the two that answered');
select * from finish();
rollback;
