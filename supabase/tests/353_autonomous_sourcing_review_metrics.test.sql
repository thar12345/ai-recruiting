-- PRO-660. How well the autonomous review queue works: the share of the results Members were shown that
-- they approved, by cycle, verdict, company group and market signal, the reject sample on its own, the time
-- Members take, and every figure split by the judge prompt version or the settings version. The door reads
-- stored rows as of a time and over a window and keeps nothing, so each figure is proved against rows this
-- suite writes: three Roles, seven cycles under two judge prompts and two settings versions (the second
-- written as an operator change), decisions that were replaced, samples, dwell times of 1 to 11 seconds,
-- and per-cycle parity with the cycle rows of PRO-651 and the low approval counters of PRO-649.
--
-- A statement of this suite is one transaction, so every prompt version, policy version and Role it writes is
-- undone with it. The suite is the pgTAP session's non-superuser role, which switches to the table owner for
-- each fixture statement.
begin;
select plan(126);

grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000035301'),
  ('00000000-0000-4000-8000-000000035302');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000353' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The as-of time of the suite and the times before it, in whole hours.
create function pg_temp.t(p_hours integer) returns timestamptz language sql immutable as $function$
  select '2026-11-20 12:00:00+00'::timestamptz - p_hours * interval '1 hour'
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.t(integer) to public;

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
grant execute on function pg_temp.q(text), pg_temp.x(text) to public;

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000035301',
   'metrics-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000035302',
   'metrics-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Metrics Alpha', 'metrics-alpha', pg_temp.tid(11));
reset role;

-- A Role with an approved Role Brain holding two must-haves.
create function pg_temp.mk_role(p_role integer, p_brain integer, p_version integer, p_title text)
returns void language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_role), pg_temp.tid(21), p_title, 'active', 'America/Toronto',
    pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (pg_temp.tid(p_brain), pg_temp.tid(p_role));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
  values (pg_temp.tid(p_version), pg_temp.tid(p_brain), 1, 'human_edit', 1,
    'metrics-v1-' || p_role::text, '{}'::jsonb, pg_temp.tid(11));
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind, created_by_member_id) values
    (pg_temp.tid(p_version), 'must_have:1', 'must_have', 'Runs payment systems', 0,
      'human_authored', pg_temp.tid(11)),
    (pg_temp.tid(p_version), 'must_have:2', 'must_have', 'Has led engineers', 1,
      'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = pg_temp.tid(p_version),
    latest_approved_version_id = pg_temp.tid(p_version) where id = pg_temp.tid(p_brain);
end
$function$;

-- A target company of a Role in one source group, identified and queued, with a first persona.
create function pg_temp.mk_target(p_target integer, p_role integer, p_version integer,
  p_group text, p_name text) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider, provider_company_id,
    name, domain, source_group, status, rank, source_text, source_key,
    mentioned_in_role_brain_version_id, added_by_member_id)
  values (pg_temp.tid(p_target), pg_temp.tid(p_role), 'exa', 'exa-' || p_target::text, p_name,
    'target-' || p_target::text || '.example.test', p_group, 'queued', p_target,
    case when p_group = 'mentioned' then p_name end,
    case when p_group = 'mentioned' then pg_catalog.repeat('b', 64) end,
    case when p_group = 'mentioned' then pg_temp.tid(p_version) end,
    case when p_group = 'member' then pg_temp.tid(11) end);
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  values (pg_temp.tid(p_target + 100), pg_temp.tid(p_role), pg_temp.tid(p_target), 1, 'human_edit', 1,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(p_target),
        'providerCompanyId', 'exa-' || p_target::text),
      'employment', 'current',
      'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
      'minTenureMonths', 12,
      'education', null,
      'sourceGroup', p_group,
      'rationale', 'Senior engineers who run payment systems at scale.'),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11), pg_temp.tid(p_version));
end
$function$;

-- A completed cycle, created p_created hours before the as-of time. The sample was drawn p_drawn hours
-- before it, or never.
create function pg_temp.mk_cycle(p_cycle integer, p_role integer, p_version integer, p_number integer,
  p_created integer, p_prompt uuid, p_policy uuid, p_drawn integer, p_queued integer)
returns void language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (pg_temp.tid(p_cycle + 100), 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    pg_temp.tid(p_cycle), 'succeeded', 1, 'metrics-cycle-' || p_cycle::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_temp.t(p_created));
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, judgement_prompt_version_id,
    queued_count, judged_count, created_at, started_at, completed_at, reject_sample_drawn_at)
  values (pg_temp.tid(p_cycle), pg_temp.tid(p_role), p_number, 'completed', 'manual', p_policy,
    pg_temp.tid(p_version), pg_temp.tid(p_cycle + 100), p_prompt, p_queued, p_queued,
    pg_temp.t(p_created), pg_temp.t(p_created), pg_temp.t(p_created - 1),
    case when p_drawn is not null then pg_temp.t(p_drawn) end);
end
$function$;

-- A search of a target in a cycle, dispatched with the given market signal kinds (null for none known).
create function pg_temp.mk_search(p_search integer, p_role integer, p_cycle integer, p_target integer,
  p_kinds text[]) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id,
    persona_version_id, market_signal_kinds)
  values (pg_temp.tid(p_search), pg_temp.tid(p_role), pg_temp.tid(p_cycle), pg_temp.tid(p_target),
    pg_temp.tid(p_target + 100), p_kinds);
end
$function$;

-- A person found by a search and judged p_verdict by the cycle at p_judged hours before the as-of time:
-- strong, maybe or no, or invalid for a judgement that said nothing. A no that is a sample is hidden.
create function pg_temp.mk_result(p_n integer, p_role integer, p_version integer, p_cycle integer,
  p_search integer, p_target integer, p_verdict text, p_sample boolean, p_judged integer,
  p_prompt uuid) returns void language plpgsql as $function$
declare
  readings jsonb;
begin
  readings := case p_verdict
    when 'strong' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'))
    when 'maybe' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
        'reading', 'not_met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null)) end;
  insert into app.people (id, full_name) values (pg_temp.tid(1000 + p_n), 'Zephyr Quillfeather ' || p_n::text);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum, observed_at)
  values (pg_temp.tid(1500 + p_n), pg_temp.tid(1000 + p_n), 5, 'Zephyr Quillfeather ' || p_n::text,
    null, null, null,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
    'metrics-' || p_n::text, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status, reject_sample, created_at, updated_at)
  values (pg_temp.tid(2000 + p_n), pg_temp.tid(p_role), pg_temp.tid(1000 + p_n),
    pg_temp.tid(1500 + p_n), pg_temp.tid(p_cycle), pg_temp.tid(p_search), pg_temp.tid(p_target),
    case p_verdict when 'strong' then 'queued' when 'maybe' then 'queued'
      when 'no' then 'hidden' else 'not_judged' end,
    p_sample, pg_temp.t(p_judged), pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, status,
    result_ids, attempt_count, settled_at)
  values (pg_temp.tid(3000 + p_n), pg_temp.tid(p_role), pg_temp.tid(p_cycle), p_n, 'persisted',
    array[pg_temp.tid(2000 + p_n)], 1, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id, attempt,
    status, verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason,
    prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version, invalid_reason,
    created_at)
  values (pg_temp.tid(4000 + p_n), pg_temp.tid(p_role), pg_temp.tid(2000 + p_n), pg_temp.tid(p_cycle),
    pg_temp.tid(3000 + p_n), 1,
    case when p_verdict = 'invalid' then 'invalid' else 'judged' end,
    case when p_verdict = 'invalid' then null else p_verdict end,
    case when p_verdict = 'invalid' then null else p_verdict end,
    case when p_verdict = 'invalid' then null else readings end,
    case when p_verdict = 'invalid' then null else '[]'::jsonb end,
    case when p_verdict = 'invalid' then null else 'REASONMARKER the profile fits the role.' end,
    p_prompt, pg_temp.tid(p_version), pg_temp.tid(1500 + p_n), 1,
    case when p_verdict = 'invalid' then 'output_invalid' end, pg_temp.t(p_judged));
end
$function$;

-- A Member's decision on a result at p_at hours before the as-of time. An approval opens the candidacy
-- the table requires. p_replaces is the number of the decision it supersedes, or null for an original.
create function pg_temp.decide(p_n integer, p_decision_n integer, p_decision text, p_at integer,
  p_dwell integer, p_replaces integer default null) returns void language plpgsql as $function$
declare
  candidacy_ref uuid;
  result_row app.autonomous_sourcing_results%rowtype;
  judgement_row app.autonomous_sourcing_judgements%rowtype;
begin
  select * into result_row from app.autonomous_sourcing_results where id = pg_temp.tid(2000 + p_n);
  select * into judgement_row from app.autonomous_sourcing_judgements where id = pg_temp.tid(4000 + p_n);
  if p_decision = 'approved' then
    select opened.candidacy_id into candidacy_ref from private.open_candidacy(
      result_row.role_id, result_row.person_id, 'system', null, null, null, null,
      'metrics-fixture', null, pg_temp.t(p_at), null, null) as opened;
  end if;
  insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id, cycle_id,
    decision, quick_picks, note, judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
    decided_by_member_id, decided_at, judgement_id, dwell_ms)
  values (pg_temp.tid(5000 + p_decision_n), result_row.role_id, result_row.id, result_row.person_id,
    judgement_row.cycle_id, p_decision,
    case p_decision when 'rejected' then array['wrong_level'] else array['great_fit'] end,
    'NOTEMARKER ' || p_decision, judgement_row.verdict, result_row.reject_sample,
    case when p_replaces is not null then pg_temp.tid(5000 + p_replaces) end, candidacy_ref,
    pg_temp.tid(11), pg_temp.t(p_at), judgement_row.id, p_dwell);
  update app.autonomous_sourcing_results set status = p_decision where id = result_row.id;
end
$function$;

-- A later judgement of a result in the same cycle: another attempt of the judge, at p_judged hours
-- before the as-of time. It carries the cycle's own judge prompt, as the engine writes it.
create function pg_temp.mk_attempt(p_n integer, p_role integer, p_version integer, p_cycle integer,
  p_attempt integer, p_verdict text, p_judged integer, p_prompt uuid) returns void language plpgsql
as $function$
begin
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, status,
    result_ids, attempt_count, settled_at)
  values (pg_temp.tid(3200 + p_n * 10 + p_attempt), pg_temp.tid(p_role), pg_temp.tid(p_cycle),
    200 + p_n * 10 + p_attempt, 'persisted', array[pg_temp.tid(2000 + p_n)], p_attempt,
    pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id, attempt,
    status, verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason,
    prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version, created_at)
  values (pg_temp.tid(4200 + p_n * 10 + p_attempt), pg_temp.tid(p_role), pg_temp.tid(2000 + p_n),
    pg_temp.tid(p_cycle), pg_temp.tid(3200 + p_n * 10 + p_attempt), p_attempt, 'judged', p_verdict,
    p_verdict,
    case p_verdict when 'strong' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'))
    when 'maybe' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
        'reading', 'not_met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null)) end,
    '[]'::jsonb, 'REASONMARKER the profile fits the role.', p_prompt, pg_temp.tid(p_version),
    pg_temp.tid(1500 + p_n), 1, pg_temp.t(p_judged));
end
$function$;
grant execute on function pg_temp.mk_role(integer, integer, integer, text),
  pg_temp.mk_target(integer, integer, integer, text, text),
  pg_temp.mk_cycle(integer, integer, integer, integer, integer, uuid, uuid, integer, integer),
  pg_temp.mk_search(integer, integer, integer, integer, text[]),
  pg_temp.mk_result(integer, integer, integer, integer, integer, integer, text, boolean, integer, uuid),
  pg_temp.decide(integer, integer, text, integer, integer, integer) to public;
grant execute on function pg_temp.mk_attempt(integer, integer, integer, integer, integer, text,
  integer, uuid) to public;

-- ---------------------------------------------------------------------------
-- Fixture: three Roles, seven cycles under two judge prompts and two settings versions
-- ---------------------------------------------------------------------------

set local role provena_migrator;

-- A second judge prompt version, not active, and a second settings version written as an operator change.
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort)
select pg_temp.tid(61), prompt_row.capability, 2, prompt_row.provider, prompt_row.model_default,
  'metrics fixture template', prompt_row.output_schema_json, prompt_row.schema_hash,
  prompt_row.reasoning_effort
from app.ai_prompt_versions as prompt_row
where prompt_row.capability = 'autonomous_sourcing_judgement' and prompt_row.version_number = 1;
insert into app.autonomous_sourcing_policy_changes (id, version_number, base_version_number,
  settings_json, changed_keys, change_reason, actor_member_id)
select pg_temp.tid(71), 2, 1,
  private.autonomous_sourcing_policy_settings(seed_row) || '{"cycle_decided_percent": 50}'::jsonb,
  array['cycle_decided_percent'], 'PRO-660 synthetic', pg_temp.tid(11)
from app.autonomous_sourcing_policy_versions as seed_row where seed_row.version_number = 1;

select pg_temp.mk_role(31, 41, 51, 'Metrics Role One');
select pg_temp.mk_role(32, 42, 52, 'Metrics Role Two');
select pg_temp.mk_role(33, 43, 53, 'Metrics Role Three');

select pg_temp.mk_target(101, 31, 51, 'mentioned', 'Metrics Alpha One');
select pg_temp.mk_target(102, 31, 51, 'member', 'Metrics Alpha Two');
select pg_temp.mk_target(103, 31, 51, 'recommended', 'Metrics Alpha Three');
select pg_temp.mk_target(104, 31, 51, 'market', 'Metrics Alpha Four');
select pg_temp.mk_target(111, 32, 52, 'mentioned', 'Metrics Beta One');
select pg_temp.mk_target(121, 33, 53, 'mentioned', 'Metrics Gamma One');

-- Role One ran three cycles, Role Two three and Role Three one. The first has the first judge prompt and
-- settings and ended 100 days before the as-of time; Role Two's second cycle has the second prompt under
-- the first settings; Role Two's third judged nothing, so it pinned no prompt.
select pg_temp.mk_cycle(301, 31, 51, 1, 2400, 'a7000000-0000-4000-8000-000000000001',
  'a5000000-0000-4000-8000-000000000001', 2376, 2);
select pg_temp.mk_cycle(302, 31, 51, 2, 1440, 'a7000000-0000-4000-8000-000000000001',
  'a5000000-0000-4000-8000-000000000001', 1416, 7);
select pg_temp.mk_cycle(303, 31, 51, 3, 240, pg_temp.tid(61), pg_temp.tid(71), 216, 3);
select pg_temp.mk_cycle(311, 32, 52, 1, 1200, 'a7000000-0000-4000-8000-000000000001',
  'a5000000-0000-4000-8000-000000000001', 1176, 2);
select pg_temp.mk_cycle(312, 32, 52, 2, 120, pg_temp.tid(61),
  'a5000000-0000-4000-8000-000000000001', 96, 2);
select pg_temp.mk_cycle(313, 32, 52, 3, 24, null, 'a5000000-0000-4000-8000-000000000001', null, 0);
select pg_temp.mk_cycle(321, 33, 53, 1, 72, 'a7000000-0000-4000-8000-000000000001',
  'a5000000-0000-4000-8000-000000000001', 48, 11);

-- Searches, with the market signal kinds of each: two kinds, scored with nothing live, and not known.
select pg_temp.mk_search(501, 31, 302, 101, array['acquired', 'layoffs']);
select pg_temp.mk_search(502, 31, 302, 102, array[]::text[]);
select pg_temp.mk_search(503, 31, 302, 103, null);
select pg_temp.mk_search(504, 31, 302, 104, array['layoffs']);
select pg_temp.mk_search(505, 31, 303, 101, array['layoffs']);
select pg_temp.mk_search(506, 31, 301, 101, null);
select pg_temp.mk_search(507, 32, 311, 111, null);
select pg_temp.mk_search(508, 32, 312, 111, null);
select pg_temp.mk_search(509, 33, 321, 121, null);

-- Role One, cycle two: seven shown (3 strong, 4 maybe), a no that is not a sample, a judgement that said
-- nothing and three samples.
select pg_temp.mk_result(1, 31, 51, 302, 501, 101, 'strong', false, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(2, 31, 51, 302, 501, 101, 'strong', false, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(3, 31, 51, 302, 502, 102, 'maybe', false, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(4, 31, 51, 302, 502, 102, 'maybe', false, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(5, 31, 51, 302, 503, 103, 'maybe', false, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(6, 31, 51, 302, 504, 104, 'strong', false, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(7, 31, 51, 302, 503, 103, 'maybe', false, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(8, 31, 51, 302, 503, 103, 'no', false, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(9, 31, 51, 302, 503, 103, 'invalid', false, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(10, 31, 51, 302, 503, 103, 'no', true, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(11, 31, 51, 302, 503, 103, 'no', true, 1430, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(12, 31, 51, 302, 503, 103, 'no', true, 1430, 'a7000000-0000-4000-8000-000000000001');
-- Role One, cycle one: two maybes and a sample.
select pg_temp.mk_result(13, 31, 51, 301, 506, 101, 'maybe', false, 2390, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(14, 31, 51, 301, 506, 101, 'maybe', false, 2390, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(15, 31, 51, 301, 506, 101, 'no', true, 2390, 'a7000000-0000-4000-8000-000000000001');
-- Role One, cycle three, under the second prompt and settings: three shown and two samples.
select pg_temp.mk_result(21, 31, 51, 303, 505, 101, 'strong', false, 238, pg_temp.tid(61));
select pg_temp.mk_result(22, 31, 51, 303, 505, 101, 'maybe', false, 238, pg_temp.tid(61));
select pg_temp.mk_result(23, 31, 51, 303, 505, 101, 'maybe', false, 238, pg_temp.tid(61));
select pg_temp.mk_result(24, 31, 51, 303, 505, 101, 'no', true, 238, pg_temp.tid(61));
select pg_temp.mk_result(25, 31, 51, 303, 505, 101, 'no', true, 238, pg_temp.tid(61));
-- Role Two.
select pg_temp.mk_result(31, 32, 52, 311, 507, 111, 'maybe', false, 1190, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(32, 32, 52, 311, 507, 111, 'strong', false, 1190, 'a7000000-0000-4000-8000-000000000001');
select pg_temp.mk_result(41, 32, 52, 312, 508, 111, 'maybe', false, 118, pg_temp.tid(61));
select pg_temp.mk_result(42, 32, 52, 312, 508, 111, 'maybe', false, 118, pg_temp.tid(61));
select pg_temp.mk_result(43, 32, 52, 312, 508, 111, 'no', true, 118, pg_temp.tid(61));
-- Role Three: eleven maybes, whose dwell times are 1 to 11 seconds.
select pg_temp.mk_result(50 + k, 33, 53, 321, 509, 121, 'maybe', false, 70, 'a7000000-0000-4000-8000-000000000001')
from pg_catalog.generate_series(1, 11) as series(k);

-- Decisions. An approval of result 3 is replaced by a rejection 20 days before the as-of time, with no
-- dwell; the approval of result 57 is replaced by a rejection with no dwell too.
select pg_temp.decide(1, 1, 'approved', 1416, 1000);
select pg_temp.decide(2, 2, 'rejected', 1416, 2000);
select pg_temp.decide(3, 3, 'approved', 1392, 3000);
select pg_temp.decide(3, 503, 'rejected', 480, null, 3);
select pg_temp.decide(5, 5, 'rejected', 1380, null);
select pg_temp.decide(6, 6, 'approved', 1368, 3600000);
select pg_temp.decide(10, 10, 'approved', 1320, 900000);
select pg_temp.decide(12, 12, 'rejected', 1300, 800000);
select pg_temp.decide(13, 13, 'approved', 2376, 1500);
select pg_temp.decide(14, 14, 'rejected', 2376, 1600);
select pg_temp.decide(21, 21, 'approved', 230, 4000);
select pg_temp.decide(22, 22, 'approved', 230, 5000);
select pg_temp.decide(23, 23, 'rejected', 230, 6000);
select pg_temp.decide(24, 24, 'approved', 200, 100);
select pg_temp.decide(31, 31, 'approved', 1180, 7000);
select pg_temp.decide(32, 32, 'rejected', 1180, 8000);
select pg_temp.decide(41, 41, 'approved', 100, 9000);
select pg_temp.decide(43, 43, 'rejected', 90, 100);
select pg_temp.decide(50 + k, 50 + k, case when k % 2 = 1 then 'approved' else 'rejected' end, 60, k * 1000)
from pg_catalog.generate_series(1, 11) as series(k);
select pg_temp.decide(57, 557, 'rejected', 30, null, 57);

reset role;

-- ---------------------------------------------------------------------------
-- Readers and expected documents
-- ---------------------------------------------------------------------------

-- The door as the web runtime, answered as one document: the outcome and the metrics.
create function pg_temp.m(p_role uuid, p_as_of timestamptz, p_days integer, p_split text,
  p_actor uuid default pg_temp.tid(11),
  p_auth uuid default '00000000-0000-4000-8000-000000035301') returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_web;
  select pg_catalog.jsonb_build_object('outcome', door.outcome, 'metrics', door.metrics_json)
  into result
  from private.load_autonomous_sourcing_review_metrics(p_actor, p_auth, p_role, p_as_of, p_days, p_split)
    as door;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
-- A named part of the first group of a document.
create function pg_temp.g(p_doc jsonb, p_path text[]) returns jsonb language sql immutable as $function$
  select p_doc #> ('{metrics,groups,0}'::text[] || p_path)
$function$;
-- The keys of an object, sorted.
create function pg_temp.keys(p_doc jsonb) returns text language sql immutable as $function$
  select pg_catalog.string_agg(key_name, ',' order by key_name) from pg_catalog.jsonb_object_keys(p_doc) as keys(key_name)
$function$;
grant execute on function pg_temp.m(uuid, timestamptz, integer, text, uuid, uuid),
  pg_temp.g(jsonb, text[]), pg_temp.keys(jsonb) to public;

create function pg_temp.c(p_shown integer, p_decided integer, p_approved integer) returns jsonb
language sql immutable as $function$
  select pg_catalog.jsonb_build_object('shown', p_shown, 'decided', p_decided, 'approved', p_approved)
$function$;
-- The company group rows from 'name=shown:decided:approved,...'; a group not named is all zero.
create function pg_temp.grp(p_counts text) returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('group', wanted.name,
    'shown', coalesce(given.shown, 0), 'decided', coalesce(given.decided, 0),
    'approved', coalesce(given.approved, 0)) order by wanted.ordinal)
  from pg_catalog.unnest(array['mentioned', 'member', 'recommended', 'market'])
    with ordinality as wanted(name, ordinal)
  left join (
    select pg_catalog.split_part(item.entry, '=', 1) as name,
      pg_catalog.split_part(pg_catalog.split_part(item.entry, '=', 2), ':', 1)::integer as shown,
      pg_catalog.split_part(pg_catalog.split_part(item.entry, '=', 2), ':', 2)::integer as decided,
      pg_catalog.split_part(pg_catalog.split_part(item.entry, '=', 2), ':', 3)::integer as approved
    from pg_catalog.unnest(pg_catalog.string_to_array(p_counts, ',')) as item(entry)
  ) as given on given.name = wanted.name
$function$;
-- The sixteen signal rows, the same way.
create function pg_temp.sig(p_counts text) returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('bucket', wanted.name,
    'shown', coalesce(given.shown, 0), 'decided', coalesce(given.decided, 0),
    'approved', coalesce(given.approved, 0)) order by wanted.ordinal)
  from pg_catalog.unnest(array['layoffs', 'stalled_funding', 'headcount_shrinking', 'hiring_freeze',
    'down_round', 'leadership_exits', 'acquired', 'rto_mandate', 'vesting_cohort', 'strategy_change',
    'leadership_arrival', 'tender_offer', 'recent_raise', 'hiring_slowdown', 'none',
    'untracked']) with ordinality as wanted(name, ordinal)
  left join (
    select pg_catalog.split_part(item.entry, '=', 1) as name,
      pg_catalog.split_part(pg_catalog.split_part(item.entry, '=', 2), ':', 1)::integer as shown,
      pg_catalog.split_part(pg_catalog.split_part(item.entry, '=', 2), ':', 2)::integer as decided,
      pg_catalog.split_part(pg_catalog.split_part(item.entry, '=', 2), ':', 3)::integer as approved
    from pg_catalog.unnest(pg_catalog.string_to_array(p_counts, ',')) as item(entry)
  ) as given on given.name = wanted.name
$function$;
-- A cycle row of the by-cycle table; a null cycle is a row across Roles.
create function pg_temp.cyc(p_cycle integer, p_number integer, p_status text, p_roles integer,
  p_shown integer, p_decided integer, p_approved integer) returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object(
    'cycleId', case when p_cycle is null then null else pg_temp.tid(p_cycle) end,
    'cycleNumber', p_number, 'status', p_status, 'roleCount', p_roles, 'shown', p_shown,
    'decided', p_decided, 'approved', p_approved)
$function$;
create function pg_temp.dt(p_count integer, p_missing integer, p_clamped integer, p_median integer,
  p_p90 integer) returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('count', p_count, 'missingCount', p_missing,
    'clampedCount', p_clamped, 'medianMs', p_median, 'p90Ms', p_p90)
$function$;
-- What a split's groups add up to at one place of the document, as shown:decided:approved.
create function pg_temp.summed(p_split text, p_path text[]) returns text language sql as $function$
  select pg_catalog.sum((group_row.entry #>> (p_path || array['shown']))::integer)::text || ':'
    || pg_catalog.sum((group_row.entry #>> (p_path || array['decided']))::integer)::text || ':'
    || pg_catalog.sum((group_row.entry #>> (p_path || array['approved']))::integer)::text
  from pg_catalog.jsonb_array_elements(pg_temp.m(null, pg_temp.t(0), 90, p_split) #> '{metrics,groups}')
    as group_row(entry)
$function$;
create function pg_temp.whole(p_path text[]) returns text language sql as $function$
  select (pg_temp.m(null, pg_temp.t(0), 90, 'none') #>> ('{metrics,groups,0}'::text[] || p_path || array['shown']))
    || ':' || (pg_temp.m(null, pg_temp.t(0), 90, 'none') #>> ('{metrics,groups,0}'::text[] || p_path || array['decided']))
    || ':' || (pg_temp.m(null, pg_temp.t(0), 90, 'none') #>> ('{metrics,groups,0}'::text[] || p_path || array['approved']))
$function$;
grant execute on function pg_temp.c(integer, integer, integer), pg_temp.grp(text), pg_temp.sig(text),
  pg_temp.cyc(integer, integer, text, integer, integer, integer, integer),
  pg_temp.dt(integer, integer, integer, integer, integer), pg_temp.summed(text, text[]),
  pg_temp.whole(text[]) to public;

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
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

select has_function('private', 'load_autonomous_sourcing_review_metrics',
  array['uuid', 'uuid', 'uuid', 'timestamp with time zone', 'integer', 'text'],
  'the web door exists');
select has_function('private', 'autonomous_sourcing_review_metric_rows',
  array['uuid', 'timestamp with time zone', 'timestamp with time zone'], 'and so does its helper');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261124163534'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1, 'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision > '20261124072003' and revision.revision <= '20261124163534'), 1,
  'and it is the only revision after the remaining limits up to its own');
select is((select pg_catalog.count(*)::integer
  from (values
    ('private.load_autonomous_sourcing_review_metrics(uuid,uuid,uuid,timestamp with time zone,integer,text)', 'provena_web'),
    ('private.autonomous_sourcing_review_metric_rows(uuid,timestamp with time zone,timestamp with time zone)', null))
    as listed(signature, runtime_role)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as other_role(role_name)
  where pg_catalog.has_function_privilege(other_role.role_name, listed.signature, 'EXECUTE')
    is distinct from (listed.runtime_role is not distinct from other_role.role_name)),
  0, 'the door runs only as the web runtime and the helper as no role');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text || ':'
    || proc_row.prosecdef::text || ':' || (proc_row.proconfig = array['search_path=""'])::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('autonomous_sourcing_review_metric_rows',
      'load_autonomous_sourcing_review_metrics')),
  'autonomous_sourcing_review_metric_rows:s:true:true,load_autonomous_sourcing_review_metrics:s:true:true',
  'both are stable security definer functions with an empty search path, so one snapshot serves a read');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('autonomous_sourcing_review_metric_rows',
      'load_autonomous_sourcing_review_metrics')
    and (pg_catalog.char_length(proc_row.proname) >= 63
      or proc_row.prosrc ~* '(for (no key )?(update|share))|pg_advisory|lock table|insert into|delete from|update app\.')),
  0, 'neither name reaches 63 characters, and neither takes a lock or writes, so the door waits for nothing');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('autonomous_sourcing_review_metric_rows',
      'load_autonomous_sourcing_review_metrics')
    and pg_catalog.obj_description(proc_row.oid, 'pg_proc') like 'PRO-660.%'),
  2, 'both carry a comment that names this ticket');

-- ---------------------------------------------------------------------------
-- Gates
-- ---------------------------------------------------------------------------

select is(pg_temp.m(null, pg_temp.t(0), 90, 'none', pg_temp.tid(12), '00000000-0000-4000-8000-000000035302'),
  '{"outcome": "actor_forbidden", "metrics": null}'::jsonb, 'a revoked Member is forbidden');
select is(pg_temp.m(null, pg_temp.t(0), 90, 'none', pg_temp.tid(11), '00000000-0000-4000-8000-000000035302'),
  '{"outcome": "actor_forbidden", "metrics": null}'::jsonb,
  'an active Member with another Member''s auth user is forbidden');
select is(pg_temp.m(null, pg_temp.t(0), 90, 'none', pg_temp.tid(999), '00000000-0000-4000-8000-000000035301'),
  '{"outcome": "actor_forbidden", "metrics": null}'::jsonb, 'and so is a Member that does not exist');
select is(pg_temp.m(null, null, 90, 'bogus', pg_temp.tid(12), '00000000-0000-4000-8000-000000035302'),
  '{"outcome": "actor_forbidden", "metrics": null}'::jsonb,
  'the actor is refused before the request is read');
select is(pg_temp.m(null, null, 90, 'none'), '{"outcome": "invalid_request", "metrics": null}'::jsonb,
  'a null as-of time is an invalid request');
select is(pg_temp.m(null, pg_temp.t(0), 7, 'none'), '{"outcome": "invalid_request", "metrics": null}'::jsonb,
  'a window of 7 days is an invalid request');
select is(pg_temp.m(null, pg_temp.t(0), 0, 'none'), '{"outcome": "invalid_request", "metrics": null}'::jsonb,
  'and so is a window of no days');
select is(pg_temp.m(null, pg_temp.t(0), 90, 'bogus'), '{"outcome": "invalid_request", "metrics": null}'::jsonb,
  'an unknown split is an invalid request');
select is(pg_temp.m(null, pg_temp.t(0), 90, null), '{"outcome": "invalid_request", "metrics": null}'::jsonb,
  'and so is a null split');
select is(pg_temp.m(pg_temp.tid(998), pg_temp.t(0), 90, 'none'),
  '{"outcome": "role_not_found", "metrics": null}'::jsonb, 'a Role that does not exist is not found');
select is(pg_temp.m(null, pg_temp.t(0), null, 'none') ->> 'outcome', 'loaded', 'no window loads');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 365, 'policy') ->> 'outcome', 'loaded',
  'so does the longest window with the settings split');

-- ---------------------------------------------------------------------------
-- The shape: exact keys, four company groups, sixteen signal buckets, two verdicts
-- ---------------------------------------------------------------------------

select is(pg_temp.keys(pg_temp.m(null, pg_temp.t(0), 90, 'none') -> 'metrics'),
  'groups,perRole,perRoleTruncated,scope', 'across Roles the document has four keys');
select is(pg_temp.keys(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none') -> 'metrics'),
  'groups,perRole,perRoleTruncated,scope', 'and so does a Role''s');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none') #> '{metrics,perRole}', 'null'::jsonb,
  'which has no per-Role list');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none') #> '{metrics,perRoleTruncated}', 'null'::jsonb,
  'and no truncation flag for it');
select is(pg_temp.keys(pg_temp.m(null, pg_temp.t(0), 90, 'none') #> '{metrics,scope}'),
  'asOf,cyclesIncluded,roleId,rolesIncluded,split,windowStartsAt', 'the scope has six keys');
select is((pg_temp.m(null, pg_temp.t(0), 90, 'none') #> '{metrics,scope}') - 'asOf' - 'windowStartsAt',
  '{"roleId": null, "split": "none", "rolesIncluded": 3, "cyclesIncluded": 6}'::jsonb,
  'which names no Role, the split, three Roles and six cycles in the default window');
select is(((pg_temp.m(null, pg_temp.t(0), 90, 'none') #>> '{metrics,scope,asOf}')::timestamptz
    || ' ' || (pg_temp.m(null, pg_temp.t(0), 90, 'none') #>> '{metrics,scope,windowStartsAt}')::timestamptz)::text,
  pg_temp.t(0)::text || ' ' || pg_temp.t(2160)::text,
  'and holds the as-of time and a window start 2160 hours before it');
select is(pg_temp.keys(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{}')),
  'byCycle,byCycleTruncated,byGroup,bySignal,byVerdict,decisionTime,key,queue,rejectSample',
  'a group has nine keys');
select is(pg_temp.keys(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{key}')),
  'judgePromptVersionId,judgePromptVersionNumber,policyVersionId,policyVersionNumber',
  'its key has four keys');
select is(pg_temp.keys(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{byVerdict}')), 'maybe,strong',
  'two verdicts');
select is((select pg_catalog.string_agg(row_entry ->> 'group', ',' order by position)
  from pg_catalog.jsonb_array_elements(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{byGroup}'))
    with ordinality as listed(row_entry, position)),
  'mentioned,member,recommended,market', 'four company groups in the domain''s order');
select is((select pg_catalog.string_agg(row_entry ->> 'bucket', ',' order by position)
  from pg_catalog.jsonb_array_elements(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{bySignal}'))
    with ordinality as listed(row_entry, position)),
  'layoffs,stalled_funding,headcount_shrinking,hiring_freeze,down_round,leadership_exits,acquired,rto_mandate,vesting_cohort,strategy_change,leadership_arrival,tender_offer,recent_raise,hiring_slowdown,none,untracked',
  'sixteen signal buckets, the fourteen company-wide kinds and then none and untracked');
select is(pg_temp.keys(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{decisionTime}')),
  'clampedCount,count,medianMs,missingCount,p90Ms', 'a decision time has five keys');
select is(pg_temp.keys(pg_temp.m(null, pg_temp.t(0), 90, 'none') #> '{metrics,perRole,0}'),
  'queue,rejectSample,roleId', 'a per-Role row has three keys');
select is((select pg_catalog.string_agg(pg_temp.keys(row_entry), '|')
  from pg_catalog.jsonb_array_elements(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{byCycle}'))
    as listed(row_entry)),
  'approved,cycleId,cycleNumber,decided,roleCount,shown,status|approved,cycleId,cycleNumber,decided,roleCount,shown,status',
  'and a cycle row has seven');

-- ---------------------------------------------------------------------------
-- One Role: the queue, the sample on its own, and every grouping
-- ---------------------------------------------------------------------------

select is((pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none') #> '{metrics,scope}') - 'asOf' - 'windowStartsAt',
  pg_catalog.jsonb_build_object('roleId', pg_temp.tid(31), 'split', 'none', 'rolesIncluded', 1,
    'cyclesIncluded', 2), 'Role One has two cycles in the window');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{key}'),
  '{"judgePromptVersionId": null, "judgePromptVersionNumber": null, "policyVersionId": null, "policyVersionNumber": null}'::jsonb,
  'an unsplit group has no version in its key');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{queue}'), pg_temp.c(10, 8, 4),
  'the queue shows 10 results, 8 decided and 4 approved: a no that is no sample and a judgement that said nothing are not shown');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{rejectSample}'), pg_temp.c(5, 3, 2),
  'the sample is reported on its own: 5 drawn, 3 decided and 2 approved');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{byCycle}'),
  pg_catalog.jsonb_build_array(pg_temp.cyc(303, 3, 'completed', 1, 3, 3, 2),
    pg_temp.cyc(302, 2, 'completed', 1, 7, 5, 2)),
  'the cycles are newest first, and the sample decisions of cycle two change none of its figures');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{byCycleTruncated}'), 'false'::jsonb,
  'two cycles are not truncated');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{byVerdict}'),
  pg_catalog.jsonb_build_object('strong', pg_temp.c(4, 4, 3), 'maybe', pg_temp.c(6, 4, 1)),
  'the verdicts add up to the queue: 4 strong and 6 maybe');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{byGroup}'),
  pg_temp.grp('mentioned=5:5:3,member=2:1:0,recommended=2:1:0,market=1:1:1'),
  'the company groups add up to the queue');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{bySignal}'),
  pg_temp.sig('layoffs=6:6:4,acquired=2:2:1,none=2:1:0,untracked=2:1:0'),
  'a search with two kinds counts in both, a search scored with nothing live counts as none and one not known as untracked');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{decisionTime}'),
  pg_temp.dt(7, 1, 1, 4000, 3600000),
  'the decision time reads the original decisions: seven dwell times, one missing, one at the hour, the median and the slowest tenth');

-- A person the Role named later does not change the group their search ran under.
select pg_temp.x(pg_catalog.format($q$
  insert into app.role_brain_items (id, role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind, created_by_member_id)
  values (%L, %L, 'target:1', 'target_company', 'Metrics Alpha Three', 2, 'human_authored', %L);
  insert into app.autonomous_sourcing_target_company_sources (role_id, target_company_id, source_group,
    reason, ordinal, role_brain_item_id)
  values (%L, %L, 'mentioned', 'Named in the Role Brain later.', 1, %L)$q$,
  pg_temp.tid(8001), pg_temp.tid(51), pg_temp.tid(11), pg_temp.tid(31), pg_temp.tid(103), pg_temp.tid(8001)));
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{byGroup}'),
  pg_temp.grp('mentioned=5:5:3,member=2:1:0,recommended=2:1:0,market=1:1:1'),
  'a recommended company that later gains a mentioned source still counts as recommended');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_target_companies as target_row
    join app.autonomous_sourcing_persona_versions as persona_row on persona_row.target_company_id = target_row.id
    where persona_row.persona_json ->> 'sourceGroup' is distinct from target_row.source_group$q$),
  '0', 'which is the group the persona of every search recorded');

-- ---------------------------------------------------------------------------
-- Across Roles
-- ---------------------------------------------------------------------------

select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{queue}'), pg_temp.c(25, 22, 11),
  'across Roles the queue shows 25 results, 22 decided and 11 approved');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{rejectSample}'), pg_temp.c(6, 4, 2),
  'and the sample 6 drawn, 4 decided and 2 approved');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{byCycle}'),
  pg_catalog.jsonb_build_array(pg_temp.cyc(null, 1, null, 2, 13, 13, 6),
    pg_temp.cyc(null, 2, null, 2, 9, 6, 3), pg_temp.cyc(null, 3, null, 2, 3, 3, 2)),
  'cycles group by their number, oldest first, with the number of Roles that ran one: Role Two''s third cycle judged nothing and adds none');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{byVerdict}'),
  pg_catalog.jsonb_build_object('strong', pg_temp.c(5, 5, 3), 'maybe', pg_temp.c(20, 17, 8)),
  'the verdicts add up to the queue');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{byGroup}'),
  pg_temp.grp('mentioned=20:19:10,member=2:1:0,recommended=2:1:0,market=1:1:1'),
  'and so do the company groups');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{bySignal}'),
  pg_temp.sig('layoffs=6:6:4,acquired=2:2:1,none=2:1:0,untracked=17:15:7'),
  'the signal rows overlap, and the untracked row holds every search that has no kinds');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{decisionTime}'),
  pg_temp.dt(21, 1, 1, 6000, 10000), 'the decision time is over 21 dwell times');
select is(pg_temp.m(null, pg_temp.t(0), 90, 'none') #> '{metrics,perRole}',
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('roleId', pg_temp.tid(33), 'queue', pg_temp.c(11, 11, 5),
      'rejectSample', pg_temp.c(0, 0, 0)),
    pg_catalog.jsonb_build_object('roleId', pg_temp.tid(31), 'queue', pg_temp.c(10, 8, 4),
      'rejectSample', pg_temp.c(5, 3, 2)),
    pg_catalog.jsonb_build_object('roleId', pg_temp.tid(32), 'queue', pg_temp.c(4, 3, 2),
      'rejectSample', pg_temp.c(1, 1, 0))),
  'every Role is listed with its queue and its sample, the most decided first');
select is(pg_temp.m(null, pg_temp.t(0), 90, 'none') #> '{metrics,perRoleTruncated}', 'false'::jsonb,
  'three Roles are not truncated');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(32), pg_temp.t(0), 90, 'none'), '{decisionTime}'),
  pg_temp.dt(3, 0, 0, 8000, 9000), 'Role Two''s decision time is over three dwell times');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(33), pg_temp.t(0), 90, 'none'), '{decisionTime}'),
  pg_temp.dt(11, 0, 0, 6000, 10000),
  'Role Three''s dwell times of 1 to 11 seconds have the median 6000 and the slowest tenth 10000, and a rejection that replaced an approval adds no time');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(33), pg_temp.t(0), 90, 'none'), '{queue}'), pg_temp.c(11, 11, 5),
  'its 11 results are all decided and 5 approved, one approval having been replaced');

-- ---------------------------------------------------------------------------
-- Windows and as-of times
-- ---------------------------------------------------------------------------

select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 30, 'none'), '{queue}'), pg_temp.c(3, 3, 2),
  'a window of 30 days holds only the cycle made 10 days ago');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 30, 'none') #> '{metrics,scope,cyclesIncluded}', '1'::jsonb,
  'and counts one cycle');
select is((pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 30, 'none') #>> '{metrics,scope,windowStartsAt}')::timestamptz,
  pg_temp.t(720), 'starting 720 hours back');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'none'), '{byCycle}') -> 1 ->> 'cycleNumber', '2',
  'the cycle made 100 days ago is outside 90 days');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 365, 'none'), '{queue}'), pg_temp.c(12, 10, 5),
  'and inside 365 days, which adds its two results');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 365, 'none'), '{byCycle}') -> 2,
  pg_temp.cyc(301, 1, 'completed', 1, 2, 2, 1), 'as the oldest row');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 365, 'none'), '{rejectSample}'), pg_temp.c(6, 3, 2),
  'with its sample');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), null, 'none') #> '{metrics,scope,windowStartsAt}', 'null'::jsonb,
  'no window has no start');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), null, 'none'), '{queue}'), pg_temp.c(12, 10, 5),
  'and holds every cycle');
select is((pg_temp.m(null, pg_temp.t(0), null, 'none') #> '{metrics,scope}') - 'asOf' - 'windowStartsAt',
  '{"roleId": null, "split": "none", "rolesIncluded": 3, "cyclesIncluded": 7}'::jsonb,
  'across Roles with no window the scope has seven cycles');

-- The rejection that replaced the approval of a result was made 20 days before the as-of time.
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(600), null, 'none'), '{byCycle}'),
  pg_catalog.jsonb_build_array(pg_temp.cyc(302, 2, 'completed', 1, 7, 5, 3),
    pg_temp.cyc(301, 1, 'completed', 1, 2, 2, 1)),
  'before the rejection that replaced an approval the approval is the current decision, and cycle three does not exist yet');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), null, 'none'), '{byCycle}') -> 1,
  pg_temp.cyc(302, 2, 'completed', 1, 7, 5, 2),
  'and after it the same result counts once, as rejected');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(220), null, 'none'), '{queue}'), pg_temp.c(14, 12, 6),
  'at 220 hours before the as-of time the queue holds the cycles made by then');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(220), null, 'none'), '{rejectSample}'), pg_temp.c(4, 2, 1),
  'and a sample is not shown until its cycle has drawn it: cycle three draws at 216 hours');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(210), null, 'none'), '{rejectSample}'), pg_temp.c(6, 2, 1),
  'which shows its two drawn results at 210 hours');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(210), null, 'none'), '{queue}'), pg_temp.c(14, 12, 6),
  'and leaves the queue as it was');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(1300), null, 'none'), '{rejectSample}'), pg_temp.c(4, 2, 1),
  'a decision made at exactly the as-of time is counted');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(1301), null, 'none'), '{rejectSample}'), pg_temp.c(4, 1, 1),
  'and one made a hour later is not');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(31), pg_temp.t(1435), null, 'none'), '{byCycle}'),
  pg_catalog.jsonb_build_array(pg_temp.cyc(302, 2, 'completed', 1, 0, 0, 0),
    pg_temp.cyc(301, 1, 'completed', 1, 2, 2, 1)),
  'a cycle that existed before it judged anything shows no result, and a judgement made after the as-of time is not counted');
select is((pg_temp.m(null, pg_temp.t(5000), 90, 'none') #> '{metrics,scope}') - 'asOf' - 'windowStartsAt',
  '{"roleId": null, "split": "none", "rolesIncluded": 0, "cyclesIncluded": 0}'::jsonb,
  'before any cycle the scope is empty');
select is((pg_temp.m(null, pg_temp.t(5000), 90, 'none') #> '{metrics,groups,0}') - 'key',
  pg_catalog.jsonb_build_object('queue', pg_temp.c(0, 0, 0), 'rejectSample', pg_temp.c(0, 0, 0),
    'byCycle', '[]'::jsonb, 'byCycleTruncated', false,
    'byVerdict', pg_catalog.jsonb_build_object('strong', pg_temp.c(0, 0, 0), 'maybe', pg_temp.c(0, 0, 0)),
    'byGroup', pg_temp.grp(''), 'bySignal', pg_temp.sig(''),
    'decisionTime', pg_temp.dt(0, 0, 0, null, null)),
  'and the one group is all zeros, with every row present and no time');
select is(pg_temp.m(null, pg_temp.t(5000), 90, 'judge_prompt') #> '{metrics,groups}', '[]'::jsonb,
  'a split of an empty scope has no group');

-- ---------------------------------------------------------------------------
-- Splits: each group holds its own cycles and the groups add up to the whole
-- ---------------------------------------------------------------------------

select is(pg_temp.m(null, pg_temp.t(0), 90, 'judge_prompt') #> '{metrics,scope,split}', '"judge_prompt"'::jsonb,
  'the scope names the split');
select is(pg_catalog.jsonb_array_length(pg_temp.m(null, pg_temp.t(0), 90, 'judge_prompt') #> '{metrics,groups}'), 2,
  'two judge prompt versions make two groups: the cycle that pinned none is in neither');
select is(pg_temp.m(null, pg_temp.t(0), 90, 'judge_prompt') #> '{metrics,groups,0,key}',
  pg_catalog.jsonb_build_object('judgePromptVersionId', pg_temp.tid(61), 'judgePromptVersionNumber', 2,
    'policyVersionId', null, 'policyVersionNumber', null),
  'the newest version is first');
select is(pg_temp.m(null, pg_temp.t(0), 90, 'judge_prompt') #> '{metrics,groups,1,key}',
  '{"judgePromptVersionId": "a7000000-0000-4000-8000-000000000001", "judgePromptVersionNumber": 1, "policyVersionId": null, "policyVersionNumber": null}'::jsonb,
  'and the seeded one second');
select is((pg_temp.m(null, pg_temp.t(0), 90, 'judge_prompt') #> '{metrics,groups,0}') - 'key',
  pg_catalog.jsonb_build_object('queue', pg_temp.c(5, 4, 3), 'rejectSample', pg_temp.c(3, 2, 1),
    'byCycle', pg_catalog.jsonb_build_array(pg_temp.cyc(null, 2, null, 1, 2, 1, 1),
      pg_temp.cyc(null, 3, null, 1, 3, 3, 2)),
    'byCycleTruncated', false,
    'byVerdict', pg_catalog.jsonb_build_object('strong', pg_temp.c(1, 1, 1), 'maybe', pg_temp.c(4, 3, 2)),
    'byGroup', pg_temp.grp('mentioned=5:4:3'),
    'bySignal', pg_temp.sig('layoffs=3:3:2,untracked=2:1:1'),
    'decisionTime', pg_temp.dt(4, 0, 0, 5000, 9000)),
  'the second prompt''s group holds Role One''s third cycle and Role Two''s second');
select is((pg_temp.m(null, pg_temp.t(0), 90, 'judge_prompt') #> '{metrics,groups,1}') - 'key',
  pg_catalog.jsonb_build_object('queue', pg_temp.c(20, 18, 8), 'rejectSample', pg_temp.c(3, 2, 1),
    'byCycle', pg_catalog.jsonb_build_array(pg_temp.cyc(null, 1, null, 2, 13, 13, 6),
      pg_temp.cyc(null, 2, null, 1, 7, 5, 2)),
    'byCycleTruncated', false,
    'byVerdict', pg_catalog.jsonb_build_object('strong', pg_temp.c(4, 4, 2), 'maybe', pg_temp.c(16, 14, 6)),
    'byGroup', pg_temp.grp('mentioned=15:15:7,member=2:1:0,recommended=2:1:0,market=1:1:1'),
    'bySignal', pg_temp.sig('layoffs=3:3:2,acquired=2:2:1,none=2:1:0,untracked=15:14:6'),
    'decisionTime', pg_temp.dt(17, 1, 1, 6000, 11000)),
  'and the first one''s holds the rest');
select is(pg_temp.summed('judge_prompt', '{queue}'), pg_temp.whole('{queue}'),
  'the queues of the groups add up to the unsplit queue');
select is(pg_temp.summed('judge_prompt', '{rejectSample}'), pg_temp.whole('{rejectSample}'),
  'and the samples');
select is(pg_temp.summed('judge_prompt', '{byVerdict,strong}'), pg_temp.whole('{byVerdict,strong}'),
  'and a verdict');
select is(pg_temp.summed('judge_prompt', '{byGroup,0}'), pg_temp.whole('{byGroup,0}'), 'and a company group');
select is(pg_temp.summed('judge_prompt', '{bySignal,0}'), pg_temp.whole('{bySignal,0}'), 'and a signal bucket');

select is(pg_catalog.jsonb_array_length(pg_temp.m(null, pg_temp.t(0), 90, 'policy') #> '{metrics,groups}'), 2,
  'two settings versions make two groups');
select is(pg_temp.m(null, pg_temp.t(0), 90, 'policy') #> '{metrics,groups,0,key}',
  pg_catalog.jsonb_build_object('judgePromptVersionId', null, 'judgePromptVersionNumber', null,
    'policyVersionId', pg_temp.tid(71), 'policyVersionNumber', 2),
  'the operator''s version 2 is first, and its key names no override');
select is(pg_temp.m(null, pg_temp.t(0), 90, 'policy') #> '{metrics,groups,1,key}',
  '{"judgePromptVersionId": null, "judgePromptVersionNumber": null, "policyVersionId": "a5000000-0000-4000-8000-000000000001", "policyVersionNumber": 1}'::jsonb,
  'and the seeded version 1 second');
select is((pg_temp.m(null, pg_temp.t(0), 90, 'policy') #> '{metrics,groups,0}') - 'key',
  pg_catalog.jsonb_build_object('queue', pg_temp.c(3, 3, 2), 'rejectSample', pg_temp.c(2, 1, 1),
    'byCycle', pg_catalog.jsonb_build_array(pg_temp.cyc(null, 3, null, 1, 3, 3, 2)),
    'byCycleTruncated', false,
    'byVerdict', pg_catalog.jsonb_build_object('strong', pg_temp.c(1, 1, 1), 'maybe', pg_temp.c(2, 2, 1)),
    'byGroup', pg_temp.grp('mentioned=3:3:2'),
    'bySignal', pg_temp.sig('layoffs=3:3:2'),
    'decisionTime', pg_temp.dt(3, 0, 0, 5000, 6000)),
  'version 2 holds only Role One''s third cycle');
select is((pg_temp.m(null, pg_temp.t(0), 90, 'policy') #> '{metrics,groups,1}') - 'key',
  pg_catalog.jsonb_build_object('queue', pg_temp.c(22, 19, 9), 'rejectSample', pg_temp.c(4, 3, 1),
    'byCycle', pg_catalog.jsonb_build_array(pg_temp.cyc(null, 1, null, 2, 13, 13, 6),
      pg_temp.cyc(null, 2, null, 2, 9, 6, 3), pg_temp.cyc(null, 3, null, 1, 0, 0, 0)),
    'byCycleTruncated', false,
    'byVerdict', pg_catalog.jsonb_build_object('strong', pg_temp.c(4, 4, 2), 'maybe', pg_temp.c(18, 15, 7)),
    'byGroup', pg_temp.grp('mentioned=17:16:8,member=2:1:0,recommended=2:1:0,market=1:1:1'),
    'bySignal', pg_temp.sig('layoffs=3:3:2,acquired=2:2:1,none=2:1:0,untracked=17:15:7'),
    'decisionTime', pg_temp.dt(18, 1, 1, 6000, 11000)),
  'and version 1 holds every other cycle, Role Two''s third included');
select is(pg_temp.summed('policy', '{queue}'), pg_temp.whole('{queue}'), 'the queues of the groups add up to the unsplit queue');
select is(pg_temp.summed('policy', '{rejectSample}'), pg_temp.whole('{rejectSample}'), 'and the samples');
select is(pg_temp.summed('policy', '{byVerdict,maybe}'), pg_temp.whole('{byVerdict,maybe}'), 'and a verdict');
select is(pg_temp.summed('policy', '{byGroup,0}'), pg_temp.whole('{byGroup,0}'), 'and a company group');
select is(pg_temp.summed('policy', '{bySignal,15}'), pg_temp.whole('{bySignal,15}'), 'and a signal bucket');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, 'policy') #> '{metrics,groups,0,byCycle}',
  pg_catalog.jsonb_build_array(pg_temp.cyc(303, 3, 'completed', 1, 3, 3, 2)),
  'one Role''s split lists that Role''s cycles of the group by id');

-- ---------------------------------------------------------------------------
-- Parity with the cycle rows of PRO-651 and the low approval counters of PRO-649
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_cycles$q$), '7',
  'seven cycles are compared');
select is(pg_temp.q($q$
  select pg_catalog.count(*)::text
  from app.autonomous_sourcing_cycles as cycle_row
  cross join lateral (
    select
      (pg_catalog.count(*) filter (where shown_row.population = 'queue'))::integer as queue_shown,
      (pg_catalog.count(*) filter (where shown_row.population = 'queue'
        and shown_row.current_decision is not null))::integer as queue_decided,
      (pg_catalog.count(*) filter (where shown_row.population = 'queue'
        and shown_row.current_decision = 'approved'))::integer as queue_approved,
      (pg_catalog.count(*) filter (where shown_row.population = 'sample'))::integer as sample_shown,
      (pg_catalog.count(*) filter (where shown_row.current_decision is not null))::integer as all_decided,
      (pg_catalog.count(*) filter (where shown_row.current_decision = 'approved'))::integer as all_approved
    from private.autonomous_sourcing_review_metric_rows(null, pg_temp.t(0), null) as shown_row
    where shown_row.cycle_id = cycle_row.id) as mine
  cross join lateral private.autonomous_sourcing_cycle_decision_counts(cycle_row.id) as cycle_651
  cross join lateral private.autonomous_sourcing_cycle_review_counts(cycle_row.id) as cycle_649
  where mine.queue_shown <> cycle_row.queued_count
    or mine.queue_shown + mine.sample_shown <> cycle_row.queued_count + cycle_651.reject_samples
    or mine.sample_shown <> cycle_651.reject_samples
    or mine.all_approved <> cycle_651.approved
    or mine.all_decided <> cycle_651.approved + cycle_651.rejected
    or mine.queue_decided <> cycle_649.decided_non_sample
    or mine.queue_approved <> cycle_649.approved_non_sample$q$),
  '0', 'in every cycle the queue is its queued count, the queue and the sample are what PRO-651 shows, and the queue''s decisions are what PRO-649 counts without the sample');
select is(pg_temp.q($q$select pg_catalog.string_agg(cycle_651.approved::text || ':' || cycle_651.rejected::text
      || ':' || cycle_651.reject_samples::text || ':' || cycle_649.decided_non_sample::text
      || ':' || cycle_649.approved_non_sample::text, ',' order by cycle_row.id)
  from app.autonomous_sourcing_cycles as cycle_row
  cross join lateral private.autonomous_sourcing_cycle_decision_counts(cycle_row.id) as cycle_651
  cross join lateral private.autonomous_sourcing_cycle_review_counts(cycle_row.id) as cycle_649$q$),
  '1:1:1:2:1,3:4:3:5:2,3:1:2:3:2,1:1:0:2:1,1:1:1:1:1,0:0:0:0:0,5:6:0:11:5',
  'each cycle''s approvals, rejections, samples, decisions without the sample and approvals without the sample are the ones counted by hand: a replaced decision counts once');
select is(pg_temp.q($q$select pg_catalog.count(*)::text || ':' || (pg_catalog.count(*) filter (
    where judgement_row.cycle_id <> decision_row.cycle_id))::text
  from app.autonomous_sourcing_review_decisions as decision_row
  join app.autonomous_sourcing_judgements as judgement_row on judgement_row.id = decision_row.judgement_id$q$),
  '30:0', 'every one of the 30 decisions is attributed to the cycle of its judgement');

-- ---------------------------------------------------------------------------
-- Privacy and writes
-- ---------------------------------------------------------------------------

select pg_temp.keep('document', (
  select pg_catalog.string_agg(pg_temp.m(scope.role_id, pg_temp.t(0), scope.window_days, scope.split)::text, ' ')
  from (values (null::uuid, 90, 'none'), (null::uuid, null, 'judge_prompt'), (null::uuid, 365, 'policy'),
    (pg_temp.tid(31), null, 'none'), (pg_temp.tid(31), 90, 'judge_prompt'), (pg_temp.tid(31), 90, 'policy'))
    as scope(role_id, window_days, split)));
select is((select pg_catalog.count(*)::integer
  from (values ('Zephyr'), ('Quillfeather'), ('NOTEMARKER'), ('REASONMARKER'), ('wrong_level'),
    ('great_fit'), ('Metrics Alpha'), ('Metrics Role'), ('Metrics Beta'), ('Metrics Gamma'),
    ('example.test'), ('Staff Engineer'), ('Led card payment')) as marker(text_value)
  where pg_catalog.strpos(pg_temp.kept('document'), marker.text_value) > 0),
  0, 'no name, note, reason, quick pick, company, title or profile text is in any document');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from (
    select person_row.id from app.people as person_row where person_row.full_name like 'Zephyr%'
    union all select snapshot_row.id from app.person_profile_snapshots as snapshot_row
      where snapshot_row.full_name like 'Zephyr%'
    union all select result_row.id from app.autonomous_sourcing_results as result_row
    union all select judgement_row.id from app.autonomous_sourcing_judgements as judgement_row
    union all select batch_row.id from app.autonomous_sourcing_judgement_batches as batch_row
    union all select decision_row.id from app.autonomous_sourcing_review_decisions as decision_row
    union all select decision_row.candidacy_id from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.candidacy_id is not null
    union all select search_row.id from app.autonomous_sourcing_searches as search_row
    union all select target_row.id from app.autonomous_sourcing_target_companies as target_row
  ) as seeded(id)
  where pg_catalog.strpos(pg_temp.kept('document'), seeded.id::text) > 0$q$),
  '0', 'no person, snapshot, result, judgement, batch, decision, candidacy, search or company id is in any document');
select is((pg_catalog.strpos(pg_temp.kept('document'), pg_temp.tid(302)::text) > 0)
    and (pg_catalog.strpos(pg_temp.kept('document'), pg_temp.tid(31)::text) > 0)
    and (pg_catalog.strpos(pg_temp.kept('document'), pg_temp.tid(61)::text) > 0),
  true, 'while the cycle, Role and prompt version ids that the page needs are');

select pg_temp.keep('writes', pg_temp.q($q$select (select pg_catalog.count(*) from app.audit_events)::text || ':'
  || (select pg_catalog.count(*) from app.outbox_events)::text || ':'
  || (select pg_catalog.count(*) from app.idempotency_records)::text || ':'
  || (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions)::text$q$));
select pg_temp.m(null, pg_temp.t(0), null, 'policy');
select pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 30, 'judge_prompt');
select is(pg_temp.q($q$select (select pg_catalog.count(*) from app.audit_events)::text || ':'
  || (select pg_catalog.count(*) from app.outbox_events)::text || ':'
  || (select pg_catalog.count(*) from app.idempotency_records)::text || ':'
  || (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions)::text$q$),
  pg_temp.kept('writes'), 'reading writes no audit, outbox, idempotency or decision row');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_review_decisions
  where decided_at > pg_temp.t(0)$q$), '0', 'and no decision is later than the as-of time of this suite');

-- ---------------------------------------------------------------------------
-- More than 100 cycles
-- ---------------------------------------------------------------------------

select pg_temp.x($q$select pg_temp.mk_role(34, 44, 54, 'Metrics Role Four')$q$);
select pg_temp.x($q$select pg_temp.mk_cycle(600 + k, 34, 54, k, k + 1, 'a7000000-0000-4000-8000-000000000001',
    'a5000000-0000-4000-8000-000000000001', null, 0)
  from pg_catalog.generate_series(1, 101) as series(k)$q$);
select is(pg_catalog.jsonb_array_length(pg_temp.g(pg_temp.m(pg_temp.tid(34), pg_temp.t(0), 90, 'none'), '{byCycle}')), 100,
  'a Role with 101 cycles lists 100');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(34), pg_temp.t(0), 90, 'none'), '{byCycleTruncated}'), 'true'::jsonb,
  'and says there are more');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(34), pg_temp.t(0), 90, 'none'), '{byCycle}') #>> '{0,cycleNumber}', '101',
  'newest first');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{byCycleTruncated}'), 'true'::jsonb,
  'across Roles 101 cycle numbers also list 100 and say there are more');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{byCycle}') #>> '{99,cycleNumber}', '100',
  'oldest first, up to the hundredth number');
select is(pg_temp.g(pg_temp.m(null, pg_temp.t(0), 90, 'none'), '{byCycle}') #> '{0}',
  pg_temp.cyc(null, 1, null, 3, 13, 13, 6), 'where the first number now counts Role Four''s cycle too');

-- ---------------------------------------------------------------------------
-- The start of the window
-- ---------------------------------------------------------------------------

select pg_temp.x($q$select pg_temp.mk_cycle(702, 34, 54, 102, 2160, 'a7000000-0000-4000-8000-000000000001',
  'a5000000-0000-4000-8000-000000000001', null, 0)$q$);
select pg_temp.x($q$select pg_temp.mk_cycle(703, 34, 54, 103, 2159, 'a7000000-0000-4000-8000-000000000001',
  'a5000000-0000-4000-8000-000000000001', null, 0)$q$);
select is(pg_temp.m(pg_temp.tid(34), pg_temp.t(0), 90, 'none') #> '{metrics,scope,cyclesIncluded}', '102'::jsonb,
  'a cycle made exactly at the window start is outside the window, and one made an hour later is inside');
select is(pg_temp.m(pg_temp.tid(34), pg_temp.t(0), 365, 'none') #> '{metrics,scope,cyclesIncluded}', '103'::jsonb,
  'and a longer window holds both');

-- ---------------------------------------------------------------------------
-- A result judged more than once: the latest judged judgement is the one that counts
-- ---------------------------------------------------------------------------

-- Role Five has one cycle. Result 71: an invalid judgement and then a judged maybe. Result 72: judged no
-- on attempt 1 and strong on attempt 2. Result 73: judged strong on attempt 1 and no on attempt 2, and
-- drawn into the sample. Result 74: judged maybe on attempt 1 and no on attempt 2, not drawn.
select pg_temp.x($q$
  select pg_temp.mk_role(35, 45, 55, 'Metrics Role Five');
  select pg_temp.mk_target(131, 35, 55, 'mentioned', 'Metrics Delta One');
  select pg_temp.mk_cycle(331, 35, 55, 1, 100, 'a7000000-0000-4000-8000-000000000001',
    'a5000000-0000-4000-8000-000000000001', 55, 2);
  select pg_temp.mk_search(531, 35, 331, 131, null);
  select pg_temp.mk_result(71, 35, 55, 331, 531, 131, 'invalid', false, 60, 'a7000000-0000-4000-8000-000000000001');
  select pg_temp.mk_attempt(71, 35, 55, 331, 2, 'maybe', 40, 'a7000000-0000-4000-8000-000000000001');
  update app.autonomous_sourcing_results set status = 'queued' where id = pg_temp.tid(2071);
  select pg_temp.mk_result(72, 35, 55, 331, 531, 131, 'no', false, 60, 'a7000000-0000-4000-8000-000000000001');
  select pg_temp.mk_attempt(72, 35, 55, 331, 2, 'strong', 40, 'a7000000-0000-4000-8000-000000000001');
  update app.autonomous_sourcing_results set status = 'queued' where id = pg_temp.tid(2072);
  select pg_temp.mk_result(73, 35, 55, 331, 531, 131, 'strong', false, 60, 'a7000000-0000-4000-8000-000000000001');
  select pg_temp.mk_attempt(73, 35, 55, 331, 2, 'no', 40, 'a7000000-0000-4000-8000-000000000001');
  update app.autonomous_sourcing_results set status = 'hidden', reject_sample = true
    where id = pg_temp.tid(2073);
  select pg_temp.mk_result(74, 35, 55, 331, 531, 131, 'maybe', false, 60, 'a7000000-0000-4000-8000-000000000001');
  select pg_temp.mk_attempt(74, 35, 55, 331, 2, 'no', 40, 'a7000000-0000-4000-8000-000000000001');
  update app.autonomous_sourcing_results set status = 'hidden' where id = pg_temp.tid(2074)$q$);
select is(pg_temp.g(pg_temp.m(pg_temp.tid(35), pg_temp.t(0), 90, 'none'), '{queue}'), pg_temp.c(2, 0, 0),
  'a result counts by its latest judged judgement: an invalid one before a judged maybe, and a judged no before a strong, are shown, and a strong and a maybe before a no are not');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(35), pg_temp.t(0), 90, 'none'), '{byVerdict}'),
  pg_catalog.jsonb_build_object('strong', pg_temp.c(1, 0, 0), 'maybe', pg_temp.c(1, 0, 0)),
  'one is a strong and one is a maybe');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(35), pg_temp.t(0), 90, 'none'), '{rejectSample}'), pg_temp.c(1, 0, 0),
  'the drawn result whose latest judgement is no is the one sample result, and the undrawn no is not shown');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(35), pg_temp.t(50), 90, 'none'), '{byVerdict}'),
  pg_catalog.jsonb_build_object('strong', pg_temp.c(1, 0, 0), 'maybe', pg_temp.c(1, 0, 0)),
  'before the second attempts the first judgements count: the strong of result 73 and the maybe of 74, and the invalid and the no are not shown');
select is(pg_temp.g(pg_temp.m(pg_temp.tid(35), pg_temp.t(50), 90, 'none'), '{rejectSample}'), pg_temp.c(0, 0, 0),
  'and the sample is empty, because the sample was drawn but the latest judgement of its result was a strong then');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_judgements as judgement_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = judgement_row.cycle_id
  where judgement_row.status = 'judged'
    and judgement_row.prompt_version_id is distinct from cycle_row.judgement_prompt_version_id$q$),
  '0', 'every judged judgement carries the judge prompt its cycle pinned, so a split by the cycle''s prompt holds every shown result');

select * from finish();
rollback;
