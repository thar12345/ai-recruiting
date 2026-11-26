-- PRO-661. What an approved candidate cost and what came of the approved candidates, for one Role or every
-- Role. The door reads stored rows as of a time and over a window and keeps nothing, so each figure is
-- proved against rows this suite writes: Roles whose engine cycles carry every kind of stored cost, chat
-- search runs of both providers with their judge attempts, legacy chat turns and agent turns whose Role
-- is rebuilt from focus audits, approvals that were switched, and candidacies at each step from approval
-- to a labelled reply. Parity is proved with the cycle spend and the approval counts of the earlier
-- tickets, and with the month spend parts over the current month.
--
-- A statement of this suite is one transaction, so every Role and row it writes is undone with it. The
-- suite is the pgTAP session's non-superuser role, which switches to the table owner for each fixture
-- statement.
begin;
select plan(130);

grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000035401'),
  ('00000000-0000-4000-8000-000000035402');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000354' || pg_catalog.lpad(p_n::text, 5, '0'))::uuid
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
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000035401',
   'outcome-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000035402',
   'outcome-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Outcome Alpha', 'outcome-alpha', pg_temp.tid(11));
insert into app.company_brains (id, company_id) values (pg_temp.tid(61), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(62), pg_temp.tid(61), 1, 'human_edit', 1, 'outcome-company-brain', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(62) where id = pg_temp.tid(61);
insert into app.provider_connections (id, provider, scope_type, scope_key, display_name, status,
  connected_at, config_json, capabilities_json, company_id, created_by_member_id)
values (pg_temp.tid(22), 'instantly', 'global', 'global', 'Outcome sending', 'connected',
  pg_catalog.now(), '{}', '{}', null, pg_temp.tid(11));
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
    'outcome-v1-' || p_role::text, '{}'::jsonb, pg_temp.tid(11));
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

-- A target company of a Role, identified and queued, with a first persona version.
create function pg_temp.mk_target(p_target integer, p_role integer, p_version integer, p_name text)
returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider, provider_company_id,
    name, domain, source_group, status, rank, added_by_member_id)
  values (pg_temp.tid(p_target), pg_temp.tid(p_role), 'exa', 'exa-' || p_target::text, p_name,
    'target-' || p_target::text || '.example.test', 'member', 'queued', p_target, pg_temp.tid(11));
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  values (pg_temp.tid(p_target + 1000), pg_temp.tid(p_role), pg_temp.tid(p_target), 1, 'human_edit', 1,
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
      'sourceGroup', 'member',
      'rationale', 'Senior engineers who run payment systems at scale.'),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11), pg_temp.tid(p_version));
end
$function$;

-- A finished job run no door owns.
create function pg_temp.mk_job(p_n integer) returns uuid language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (pg_temp.tid(p_n), 'outcome-fixture-v1', 'bulk', 'outcome_fixture', pg_catalog.gen_random_uuid(),
    'succeeded'::app.work_status, 1, 'outcome-job-' || p_n::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now());
  return pg_temp.tid(p_n);
end
$function$;

-- A completed cycle, created p_created hours before the as-of time.
create function pg_temp.mk_cycle(p_cycle integer, p_role integer, p_version integer, p_number integer,
  p_created integer, p_cost bigint) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, judgement_prompt_version_id, cost_micro_usd,
    created_at, started_at, completed_at, reject_sample_drawn_at)
  values (pg_temp.tid(p_cycle), pg_temp.tid(p_role), p_number, 'completed', 'manual',
    'a5000000-0000-4000-8000-000000000001', pg_temp.tid(p_version),
    pg_temp.mk_job(p_cycle + 5000), 'a7000000-0000-4000-8000-000000000001', p_cost,
    pg_temp.t(p_created), pg_temp.t(p_created), pg_temp.t(p_created - 1), pg_temp.t(p_created - 1));
end
$function$;

-- An AI run as the doors store one: processing, calculated, unpriced, unknown, or a settled run from
-- before costs were recorded (legacy), which has no cost status.
create function pg_temp.ai(p_capability text, p_key text, p_status text, p_cost bigint default null)
returns uuid language plpgsql as $function$
declare
  new_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json, started_at, completed_at, cost_calculation_status,
    cost_micro_usd, cost_minor)
  select new_id, p_capability, prompt_row.id, 'openai', 'fixture-model',
    case p_status when 'processing' then 'processing'::app.work_status
      when 'unknown' then 'failed'::app.work_status else 'succeeded'::app.work_status end,
    p_key, pg_catalog.jsonb_build_object('schemaVersion', 1), pg_catalog.now(),
    case p_status when 'processing' then null else pg_catalog.now() end,
    case when p_status in ('processing', 'legacy') then null else p_status end,
    case p_status when 'calculated' then p_cost end,
    case p_status when 'calculated' then pg_catalog.ceil(p_cost::numeric / 10000)::bigint else 0 end
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = p_capability
  order by prompt_row.created_at limit 1;
  return new_id;
end
$function$;

-- A search of a cycle with a stored cost.
create function pg_temp.mk_search(p_search integer, p_role integer, p_cycle integer, p_target integer,
  p_status text, p_cost bigint, p_reported boolean) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id,
    persona_version_id, status, cost_micro_usd, cost_reported, query_text, num_results,
    dispatched_at, settled_at, returned_count, drop_counts_json)
  values (pg_temp.tid(p_search), pg_temp.tid(p_role), pg_temp.tid(p_cycle), pg_temp.tid(p_target),
    pg_temp.tid(p_target + 1000), p_status, p_cost, p_reported,
    case when p_status <> 'planned' then 'Staff Engineer London' end,
    case when p_status <> 'planned' then 5 end,
    case when p_status <> 'planned' then pg_catalog.now() end,
    case when p_status = 'persisted' then pg_catalog.now() end,
    case when p_status = 'persisted' then 3 end,
    case when p_status = 'persisted' then '{"quarantined": 0, "employer": 0, "title": 0, "location": 0, "experience": 0, "tenure": 0, "suppressed": 0, "pipeline": 0, "duplicate": 0, "identityConflict": 0, "redactedProfile": 0}'::jsonb end);
end
$function$;

-- A lookup of a cycle (or, with no cycle and a proposal or not, of the Role outside any cycle).
create function pg_temp.mk_lookup(p_role integer, p_cycle integer, p_target integer, p_status text,
  p_cost bigint, p_reported boolean, p_at integer default null, p_proposal uuid default null)
returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id, target_company_id, proposal_id,
    query_text, status, cost_micro_usd, cost_reported, settled_at, created_at)
  values (pg_temp.tid(p_role), case when p_cycle is not null then pg_temp.tid(p_cycle) end,
    case when p_proposal is null then pg_temp.tid(p_target) end, p_proposal, 'Outcome lookup',
    p_status, p_cost, p_reported,
    case when p_status <> 'dispatching' then pg_catalog.now() end,
    case when p_at is not null then pg_temp.t(p_at) else pg_catalog.now() end);
end
$function$;

-- A persona row of a cycle and the AI runs of its attempts: the statuses in order, processing,
-- calculated:<cost>, unpriced, unknown or legacy.
create function pg_temp.mk_persona(p_id integer, p_role integer, p_cycle integer, p_target integer,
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
      split_part(run_spec, ':', 1), nullif(split_part(run_spec, ':', 2), '')::bigint);
  end loop;
  insert into app.autonomous_sourcing_cycle_personas (id, role_id, cycle_id, target_company_id, rank,
    status, persona_version_id, attempt_count, last_ai_run_id, cost_micro_usd, settled_at)
  values (pg_temp.tid(p_id), pg_temp.tid(p_role), pg_temp.tid(p_cycle), pg_temp.tid(p_target),
    p_target, 'ready', pg_temp.tid(p_target + 1000), pg_catalog.cardinality(p_runs), last_run, p_cost,
    pg_catalog.now());
end
$function$;

-- A person found by a search and judged by the cycle, with a batch of its own, for the review decisions.
create function pg_temp.mk_result(p_n integer, p_role integer, p_version integer, p_cycle integer,
  p_search integer, p_target integer, p_verdict text, p_sample boolean, p_judged integer)
returns void language plpgsql as $function$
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
  insert into app.people (id, full_name) values (pg_temp.tid(2000 + p_n), 'Zephyr Quillfeather ' || p_n::text);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum, observed_at)
  values (pg_temp.tid(2500 + p_n), pg_temp.tid(2000 + p_n), 5, 'Zephyr Quillfeather ' || p_n::text,
    null, null, null,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
    'outcome-' || p_n::text, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status, reject_sample, created_at, updated_at)
  values (pg_temp.tid(3000 + p_n), pg_temp.tid(p_role), pg_temp.tid(2000 + p_n),
    pg_temp.tid(2500 + p_n), pg_temp.tid(p_cycle), pg_temp.tid(p_search), pg_temp.tid(p_target),
    case p_verdict when 'no' then 'hidden' else 'queued' end,
    p_sample, pg_temp.t(p_judged), pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, status,
    result_ids, attempt_count, settled_at)
  values (pg_temp.tid(3500 + p_n), pg_temp.tid(p_role), pg_temp.tid(p_cycle), p_n, 'persisted',
    array[pg_temp.tid(3000 + p_n)], 1, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id, attempt,
    status, verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason,
    prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version, created_at)
  values (pg_temp.tid(4000 + p_n), pg_temp.tid(p_role), pg_temp.tid(3000 + p_n), pg_temp.tid(p_cycle),
    pg_temp.tid(3500 + p_n), 1, 'judged', p_verdict, p_verdict, readings, '[]'::jsonb,
    'REASONMARKER the profile fits the role.', 'a7000000-0000-4000-8000-000000000001',
    pg_temp.tid(p_version), pg_temp.tid(2500 + p_n), 1, pg_temp.t(p_judged));
end
$function$;

-- A Member's decision on a result at p_at hours before the as-of time. An approval opens the candidacy the
-- table requires. p_replaces is the number of the decision it supersedes, or null for an original.
create function pg_temp.decide(p_n integer, p_decision_n integer, p_decision text, p_at integer,
  p_replaces integer default null) returns void language plpgsql as $function$
declare
  candidacy_ref uuid;
  result_row app.autonomous_sourcing_results%rowtype;
  judgement_row app.autonomous_sourcing_judgements%rowtype;
begin
  select * into result_row from app.autonomous_sourcing_results where id = pg_temp.tid(3000 + p_n);
  select * into judgement_row from app.autonomous_sourcing_judgements where id = pg_temp.tid(4000 + p_n);
  if p_decision = 'approved' then
    select opened.candidacy_id into candidacy_ref from private.open_candidacy(
      result_row.role_id, result_row.person_id, 'system', null, null, null, null,
      'outcome-fixture', null, pg_temp.t(p_at), null, null) as opened;
  end if;
  insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id, cycle_id,
    decision, quick_picks, note, judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
    decided_by_member_id, decided_at, judgement_id, dwell_ms)
  values (pg_temp.tid(5000 + p_decision_n), result_row.role_id, result_row.id, result_row.person_id,
    judgement_row.cycle_id, p_decision,
    case p_decision when 'rejected' then array['wrong_level'] else array['great_fit'] end,
    'NOTEMARKER ' || p_decision, judgement_row.verdict, result_row.reject_sample,
    case when p_replaces is not null then pg_temp.tid(5000 + p_replaces) end, candidacy_ref,
    pg_temp.tid(11), pg_temp.t(p_at), judgement_row.id, 1000);
  update app.autonomous_sourcing_results set status = p_decision where id = result_row.id;
end
$function$;
grant execute on function pg_temp.mk_role(integer, integer, integer, text),
  pg_temp.mk_target(integer, integer, integer, text),
  pg_temp.mk_job(integer),
  pg_temp.mk_cycle(integer, integer, integer, integer, integer, bigint),
  pg_temp.ai(text, text, text, bigint),
  pg_temp.mk_search(integer, integer, integer, integer, text, bigint, boolean),
  pg_temp.mk_lookup(integer, integer, integer, text, bigint, boolean, integer, uuid),
  pg_temp.mk_persona(integer, integer, integer, integer, bigint, text[]),
  pg_temp.mk_result(integer, integer, integer, integer, integer, integer, text, boolean, integer),
  pg_temp.decide(integer, integer, text, integer, integer) to public;

-- ---------------------------------------------------------------------------
-- Fixture: engine cycles and review decisions
-- ---------------------------------------------------------------------------

set local role provena_migrator;

select pg_temp.mk_role(31, 41, 51, 'Outcome Role One');
select pg_temp.mk_role(32, 42, 52, 'Outcome Role Two');
select pg_temp.mk_role(33, 43, 53, 'Outcome Role Three');
select pg_temp.mk_role(34, 44, 54, 'Outcome Role Four');

select pg_temp.mk_target(101, 31, 51, 'Outcome Alpha One');
select pg_temp.mk_target(102, 31, 51, 'Outcome Alpha Two');
select pg_temp.mk_target(103, 31, 51, 'Outcome Alpha Three');
select pg_temp.mk_target(104, 31, 51, 'Outcome Alpha Four');
select pg_temp.mk_target(105, 31, 51, 'Outcome Alpha Five');
select pg_temp.mk_target(106, 31, 51, 'Outcome Alpha Six');
select pg_temp.mk_target(107, 31, 51, 'Outcome Alpha Seven');
select pg_temp.mk_target(108, 31, 51, 'Outcome Alpha Eight');
select pg_temp.mk_target(109, 31, 51, 'Outcome Alpha Nine');
select pg_temp.mk_target(110, 31, 51, 'Outcome Alpha Ten');
select pg_temp.mk_target(111, 32, 52, 'Outcome Beta One');
select pg_temp.mk_target(121, 33, 53, 'Outcome Gamma One');

-- Role One: cycle 301 and 302 inside a 90 day window and 303 100 days before the as-of time. Role Two and Role
-- Three ran one cycle each. Role Four's only cycle is 125 days before the as-of time.
select pg_temp.mk_cycle(301, 31, 51, 1, 48, 195000);
select pg_temp.mk_cycle(302, 31, 51, 2, 24, 40000);
select pg_temp.mk_cycle(303, 31, 51, 3, 2400, 777000);
select pg_temp.mk_cycle(311, 32, 52, 1, 30, 0);
select pg_temp.mk_cycle(321, 33, 53, 1, 20, 0);
select pg_temp.mk_cycle(341, 34, 54, 1, 3000, 0);

-- Cycle 301 spend. Searches: 20000 reported, 12000 not reported, one still dispatched. Lookups: 5000
-- reported, 3000 not reported, one still dispatching. Personas: one calculated, one that made an unknown
-- attempt then a calculated one. A judgement batch of two attempts, a calculated one and an unpriced one.
select pg_temp.mk_search(501, 31, 301, 101, 'planned', 0, null);
select pg_temp.mk_search(511, 31, 301, 104, 'persisted', 20000, true);
select pg_temp.mk_search(512, 31, 301, 105, 'persisted', 12000, false);
select pg_temp.mk_search(513, 31, 301, 106, 'dispatched', 0, null);
select pg_temp.mk_lookup(31, 301, 101, 'resolved', 5000, true);
select pg_temp.mk_lookup(31, 301, 102, 'dispatching', null, null);
select pg_temp.mk_lookup(31, 301, 103, 'unresolved', 3000, false);
select pg_temp.mk_persona(1101, 31, 301, 101, 40000, array['calculated:40000']);
select pg_temp.mk_persona(1102, 31, 301, 102, 90000, array['unknown', 'calculated:40000']);
-- Cycle 302 spend: a search of 30000 reported and a judgement batch of 10000 calculated.
select pg_temp.mk_search(502, 31, 302, 107, 'persisted', 30000, true);
-- Cycle 303 spend, outside the window: a search of 777000 reported.
select pg_temp.mk_search(503, 31, 303, 108, 'persisted', 777000, true);

-- Review decisions of Role One. Cycle 301: results 1, 2, 3 and the sample 4. Cycle 302: results 5 and 6.
-- Cycle 303: result 7. Approval 103 of result 3 is replaced by a rejection 10 hours before the as-of time.
select pg_temp.mk_result(1, 31, 51, 301, 501, 101, 'strong', false, 46);
select pg_temp.mk_result(2, 31, 51, 301, 501, 101, 'maybe', false, 46);
select pg_temp.mk_result(3, 31, 51, 301, 501, 101, 'maybe', false, 46);
select pg_temp.mk_result(4, 31, 51, 301, 501, 101, 'no', true, 46);
select pg_temp.mk_result(5, 31, 51, 302, 502, 107, 'strong', false, 22);
select pg_temp.mk_result(6, 31, 51, 302, 502, 107, 'maybe', false, 22);
select pg_temp.mk_result(7, 31, 51, 303, 503, 108, 'strong', false, 2390);
select pg_temp.decide(1, 1, 'approved', 44);
select pg_temp.decide(2, 2, 'approved', 44);
select pg_temp.decide(3, 3, 'approved', 43);
select pg_temp.decide(3, 103, 'rejected', 10, 3);
select pg_temp.decide(4, 4, 'approved', 40);
select pg_temp.decide(5, 5, 'approved', 20);
select pg_temp.decide(6, 6, 'rejected', 20);
select pg_temp.decide(7, 7, 'approved', 2380);
-- Role Two: two approvals in cycle 311. Role Three: one approval in cycle 321.
select pg_temp.mk_search(507, 32, 311, 111, 'persisted', 0, true);
select pg_temp.mk_search(509, 33, 321, 121, 'persisted', 0, true);
select pg_temp.mk_result(31, 32, 52, 311, 507, 111, 'strong', false, 28);
select pg_temp.mk_result(32, 32, 52, 311, 507, 111, 'maybe', false, 28);
select pg_temp.mk_result(51, 33, 53, 321, 509, 121, 'maybe', false, 18);
select pg_temp.decide(31, 31, 'approved', 26);
select pg_temp.decide(32, 32, 'approved', 26);
select pg_temp.decide(51, 51, 'approved', 16);

-- Batches of the judgements carry the stored cost and the attempts the AI runs below belong to.
update app.autonomous_sourcing_judgement_batches set cost_micro_usd = 25000, attempt_count = 2
  where id = pg_temp.tid(3501);
update app.autonomous_sourcing_judgement_batches set cost_micro_usd = 10000
  where id = pg_temp.tid(3505);
select pg_temp.ai('autonomous_sourcing_judgement', 'autonomous-sourcing-judgement:' || pg_temp.tid(3501)::text || ':1',
  'calculated', 25000);
select pg_temp.ai('autonomous_sourcing_judgement', 'autonomous-sourcing-judgement:' || pg_temp.tid(3501)::text || ':2',
  'unpriced');
select pg_temp.ai('autonomous_sourcing_judgement', 'autonomous-sourcing-judgement:' || pg_temp.tid(3505)::text || ':1',
  'calculated', 10000);

-- Spend outside cycles of Role One: a build 30 hours before the as-of time with one proposal whose lookup was
-- not reported, a Member company check 29 hours before it and a learning run of two attempts 28 hours before
-- it; each of them again 125 days before it, outside a window of 90 days.
create function pg_temp.mk_build(p_role integer, p_created timestamptz, p_cost bigint, p_run text,
  p_job integer)
returns uuid language plpgsql as $function$
declare
  new_id uuid := pg_catalog.gen_random_uuid();
  run_ref uuid := case when p_run is null then null
    else pg_temp.ai('autonomous_sourcing_target_companies',
      'autonomous-sourcing-target-list:' || new_id::text, split_part(p_run, ':', 1),
      nullif(split_part(p_run, ':', 2), '')::bigint) end;
begin
  insert into app.autonomous_sourcing_target_list_builds
    (id, role_id, trigger_kind, role_brain_version_id, company_brain_version_id, job_run_id,
     status, ai_cost_micro_usd, prompt_version_id, ai_run_id, completed_at, created_at)
  select new_id, pg_temp.tid(p_role), 'inputs_changed', brain_row.latest_approved_version_id,
    pg_temp.tid(62), pg_temp.mk_job(p_job), 'completed', p_cost,
    case when run_ref is not null then (select prompt_row.id from app.ai_prompt_versions as prompt_row
      where prompt_row.capability = 'autonomous_sourcing_target_companies'
      order by prompt_row.created_at limit 1) end,
    run_ref, p_created, p_created
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role);
  return new_id;
end
$function$;
create function pg_temp.mk_learning(p_role integer, p_created timestamptz, p_cost bigint, p_runs text[],
  p_job integer)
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
  insert into app.autonomous_sourcing_learning_runs (id, role_id, job_run_id, trigger_kind, status,
    error_code, attempt_count, ai_cost_micro_usd, completed_at, created_at)
  values (new_id, pg_temp.tid(p_role), pg_temp.mk_job(p_job), 'decision_batch',
    'failed', 'no_decisions', pg_catalog.cardinality(p_runs), p_cost, p_created, p_created);
end
$function$;
grant execute on function pg_temp.mk_build(integer, timestamptz, bigint, text, integer),
  pg_temp.mk_learning(integer, timestamptz, bigint, text[], integer) to public;

-- (The helpers above are created as the pgTAP session's role; the statements below switch to the owner.)
select pg_temp.mk_build(31, pg_temp.t(30), 25000, 'calculated:25000', 6001);
select pg_temp.mk_build(31, pg_temp.t(3000), 5555, null, 6002);
insert into app.autonomous_sourcing_target_proposals (id, role_id, build_id, kind, ordinal, name, reason,
  confirmation_status, drop_code)
select pg_temp.tid(8001), build_row.role_id, build_row.id, 'recommended', 1, 'Proposed Co One',
  'Fixture reason.', 'not_confirmed', 'no_match'
from app.autonomous_sourcing_target_list_builds as build_row
where build_row.role_id = pg_temp.tid(31) and build_row.ai_cost_micro_usd = 25000;
select pg_temp.mk_lookup(31, null, null, 'unresolved', 7000, false, 30, pg_temp.tid(8001));
select pg_temp.mk_lookup(31, null, 109, 'resolved', 9000, true, 29);
select pg_temp.mk_lookup(31, null, 110, 'unresolved', 4444, false, 3000);
select pg_temp.mk_learning(31, pg_temp.t(28), 90000, array['unknown', 'calculated:40000'], 7001);
select pg_temp.mk_learning(31, pg_temp.t(3000), 3333, array['unknown'], 7002);

-- ---------------------------------------------------------------------------
-- Fixture: chat-driven search runs, their judge, their approvals and the conversations
-- ---------------------------------------------------------------------------

create function pg_temp.mk_strategy(p_n integer, p_role integer, p_version integer)
returns void language plpgsql as $function$
begin
  insert into app.strategies (id, role_id, thread_number, title)
  values (pg_temp.tid(13000 + p_n), pg_temp.tid(p_role), 1, 'Outcome chat');
  insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
    filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id)
  values (pg_temp.tid(13500 + p_n), pg_temp.tid(13000 + p_n), 1, 'human_edit'::app.strategy_version_source,
    pg_temp.tid(p_version), '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb, 'No filters',
    'No ranking criteria', 'Synthetic outcome fixture.', pg_temp.tid(11));
end
$function$;

-- A run of a Role created p_created hours before the as-of time. Exa runs carry their cap and the stored cost.
create function pg_temp.mk_run(p_run integer, p_role integer, p_strategy integer, p_number integer,
  p_source text, p_created integer, p_cost bigint, p_import uuid default null)
returns void language plpgsql as $function$
begin
  insert into app.sourcing_runs (id, role_id, strategy_id, run_number, source, source_import_id,
    strategy_version_id, role_brain_version_id, requested_batch_size, status, requested_by_member_id,
    job_run_id, correlation_id, completed_at, created_at, cost_micro_usd, cost_cap_micro_usd,
    query_variant_cap)
  select pg_temp.tid(p_run), pg_temp.tid(p_role), pg_temp.tid(13000 + p_strategy), p_number,
    p_source::app.run_source, p_import, pg_temp.tid(13500 + p_strategy),
    brain_row.latest_approved_version_id, 100, 'completed'::app.run_status, pg_temp.tid(11),
    pg_temp.mk_job(p_run + 9000), pg_catalog.gen_random_uuid(), pg_temp.t(p_created - 1),
    pg_temp.t(p_created), p_cost,
    case when p_source = 'exa_search' then 1000000 end,
    case when p_source = 'exa_search' then 5 end
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_role);
end
$function$;

-- A result of a run holding a candidacy of the person, opened if the Role has none, with the origin it is
-- given. Person n and result n are separate, so a person can be a result of two runs.
create function pg_temp.mk_chat_result(p_result integer, p_role integer, p_run integer, p_strategy integer,
  p_person integer, p_rank integer, p_origin text default 'sourcing') returns void
language plpgsql as $function$
declare
  candidacy_ref uuid;
begin
  insert into app.people (id, full_name) values (pg_temp.tid(9000 + p_person), 'Zephyr Chat ' || p_person::text)
  on conflict (id) do nothing;
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum, observed_at)
  values (pg_temp.tid(9500 + p_person), pg_temp.tid(9000 + p_person), 5, 'Zephyr Chat ' || p_person::text,
    null, null, null, pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Chat profile.'),
    'chat-' || p_person::text, pg_temp.t(60))
  on conflict (id) do nothing;
  select existing.id into candidacy_ref from app.candidacies as existing
  where existing.role_id = pg_temp.tid(p_role) and existing.person_id = pg_temp.tid(9000 + p_person);
  if candidacy_ref is null then
    select opened.candidacy_id into candidacy_ref from private.open_candidacy(
      pg_temp.tid(p_role), pg_temp.tid(9000 + p_person), 'system', null, null, null, null,
      'outcome-fixture', null, pg_temp.t(60), null, null) as opened;
  end if;
  update app.candidacies set origin = p_origin where id = candidacy_ref;
  insert into app.sourcing_run_results (id, sourcing_run_id, role_id, strategy_version_id, person_id,
    candidacy_id, profile_snapshot_id, provider_rank, is_net_new, eligibility, signal_scores_json,
    match_rank, created_at)
  values (pg_temp.tid(10000 + p_result), pg_temp.tid(p_run), pg_temp.tid(p_role),
    pg_temp.tid(13500 + p_strategy), pg_temp.tid(9000 + p_person), candidacy_ref,
    pg_temp.tid(9500 + p_person), p_rank, true, 'eligible', '{}'::jsonb, p_rank, pg_temp.t(60));
end
$function$;

-- An approval of a result by a Member p_at hours before the as-of time, and a rejection that replaces it.
create function pg_temp.mk_approve(p_action integer, p_result integer, p_at integer)
returns void language plpgsql as $function$
begin
  insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action, actor_member_id,
    occurred_at)
  select pg_temp.tid(11000 + p_action), result_row.id, result_row.candidacy_id, 'approve', pg_temp.tid(11),
    pg_temp.t(p_at)
  from app.sourcing_run_results as result_row where result_row.id = pg_temp.tid(10000 + p_result);
end
$function$;
create function pg_temp.mk_reject_replacing(p_action integer, p_result integer, p_at integer,
  p_replaces integer) returns void language plpgsql as $function$
begin
  insert into app.feedback_events (id, company_id, role_id, candidacy_id, kind, reason_code, actor_kind,
    actor_member_id, occurred_at, source_type, source_id)
  select pg_temp.tid(12000 + p_action), pg_temp.tid(21), result_row.role_id, result_row.candidacy_id,
    'cpl_rejection', 'wrong_level', 'member', pg_temp.tid(11), pg_temp.t(p_at), 'review_action',
    pg_temp.tid(11000 + p_action)
  from app.sourcing_run_results as result_row where result_row.id = pg_temp.tid(10000 + p_result);
  insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action, actor_member_id,
    feedback_event_id, occurred_at, supersedes_review_action_id)
  select pg_temp.tid(11000 + p_action), result_row.id, result_row.candidacy_id, 'reject', pg_temp.tid(11),
    pg_temp.tid(12000 + p_action), pg_temp.t(p_at), pg_temp.tid(11000 + p_replaces)
  from app.sourcing_run_results as result_row where result_row.id = pg_temp.tid(10000 + p_result);
end
$function$;

-- A judgement batch of a run with the attempts its AI runs belong to (the statuses in order, as for personas;
-- an empty status stores no AI run for the attempt).
create function pg_temp.mk_judge(p_job integer, p_index integer, p_run integer, p_runs text[])
returns void language plpgsql as $function$
declare
  attempt_index integer := 0;
  run_spec text;
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (pg_temp.tid(p_job), 'outcome-evaluation-v1', 'bulk', 'outcome_fixture', pg_catalog.gen_random_uuid(),
    'succeeded'::app.work_status, 1, 'outcome-evaluation-' || p_job::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now())
  on conflict (id) do nothing;
  foreach run_spec in array p_runs loop
    attempt_index := attempt_index + 1;
    if run_spec <> '' then
      perform pg_temp.ai('sourcing_profile_judgement',
        pg_temp.tid(p_job)::text || ':' || p_index::text || ':' || attempt_index::text,
        split_part(run_spec, ':', 1), nullif(split_part(run_spec, ':', 2), '')::bigint);
    end if;
  end loop;
  insert into app.sourcing_judgement_batches (evaluation_job_id, batch_index, run_id, original_result_ids,
    status, attempt_count)
  values (pg_temp.tid(p_job), p_index, pg_temp.tid(p_run), array[pg_catalog.gen_random_uuid()],
    'settled', pg_catalog.cardinality(p_runs));
end
$function$;

-- A legacy sourcing chat turn of a Role created p_created hours before the as-of time.
create function pg_temp.mk_legacy_turn(p_turn integer, p_role integer, p_strategy integer, p_version integer,
  p_created integer, p_ai text, p_ai_cost bigint, p_cost bigint) returns void language plpgsql as $function$
begin
  insert into app.sourcing_chat_turns (id, role_id, company_id, strategy_id, member_message, agent_reply,
    status, progress_label, ai_run_id, job_run_id, role_brain_version_id, correlation_id,
    created_by_member_id, created_at, updated_at, completed_at, cost_micro_usd)
  values (pg_temp.tid(14000 + p_turn), pg_temp.tid(p_role), pg_temp.tid(21), pg_temp.tid(13000 + p_strategy),
    'Find senior engineers.', 'Done.', 'succeeded', 'answering',
    pg_temp.ai('sourcing_chat_turn', 'legacy-turn-' || p_turn::text, split_part(p_ai, ':', 1), p_ai_cost),
    pg_temp.mk_job(p_turn + 9500), pg_temp.tid(p_version), pg_catalog.gen_random_uuid(), pg_temp.tid(11),
    pg_temp.t(p_created), pg_temp.t(p_created), pg_temp.t(p_created), p_cost);
end
$function$;

-- An agent conversation of a Member, created with a focus Role (or none).
create function pg_temp.mk_conversation(p_conversation integer, p_role integer) returns void
language plpgsql as $function$
begin
  insert into app.agent_conversations (id, owner_member_id, company_id, role_id, focus_source,
    created_at, last_activity_at, last_viewed_at)
  values (pg_temp.tid(15000 + p_conversation), pg_temp.tid(11), pg_temp.tid(21),
    case when p_role is not null then pg_temp.tid(p_role) end, 'member', pg_temp.t(60), pg_temp.t(60),
    pg_temp.t(60));
end
$function$;
-- A change of an agent conversation's focus Role p_at hours before the as-of time, with its audit.
create function pg_temp.mk_focus(p_conversation integer, p_role integer, p_at integer) returns void
language plpgsql as $function$
begin
  update app.agent_conversations set role_id = pg_temp.tid(p_role) where id = pg_temp.tid(15000 + p_conversation);
  insert into app.audit_events (action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at)
  values ('agent.conversation_focus_set', 'agent_conversation', pg_temp.tid(15000 + p_conversation),
    'member'::app.actor_kind, pg_temp.tid(11), pg_catalog.gen_random_uuid(),
    pg_catalog.jsonb_build_object('companyId', pg_temp.tid(21), 'roleId', pg_temp.tid(p_role),
      'focusSource', 'member'), pg_temp.t(p_at));
end
$function$;
-- An agent turn started p_started hours before the as-of time, with its AI run.
create function pg_temp.mk_agent_turn(p_turn integer, p_conversation integer, p_sequence integer,
  p_started integer, p_ai text, p_ai_cost bigint) returns void language plpgsql as $function$
begin
  insert into app.agent_turns (id, conversation_id, sequence, requested_by_member_id, idempotency_key,
    request_hash, status, prompt_version_id, provider, model, ai_run_id, correlation_id, started_at,
    completed_at)
  select pg_temp.tid(16000 + p_turn), pg_temp.tid(15000 + p_conversation), p_sequence, pg_temp.tid(11),
    pg_catalog.gen_random_uuid(), pg_catalog.repeat('a', 64), 'succeeded', prompt_row.id, 'openai',
    'fixture-model', pg_temp.ai('agent_chat_turn', pg_temp.tid(16000 + p_turn)::text,
      split_part(p_ai, ':', 1), p_ai_cost),
    pg_catalog.gen_random_uuid(), pg_temp.t(p_started), pg_temp.t(p_started)
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'agent_chat_turn' order by prompt_row.created_at limit 1;
end
$function$;
-- A tool call of a turn: a company lookup that was dispatched (with the provider's cost, or none) or another tool.
create function pg_temp.mk_tool_call(p_call integer, p_turn integer, p_conversation integer, p_ordinal integer,
  p_tool text, p_dispatched boolean, p_cost bigint) returns void language plpgsql as $function$
begin
  insert into app.agent_tool_calls (id, conversation_id, turn_id, ordinal, provider_call_id, tool_name,
    tool_version, tier, input_json, result_kind, result_json, model_result_json, status, started_at,
    completed_at, provider_dispatched_at, provider_cost_micro_usd)
  values (pg_temp.tid(17000 + p_call), pg_temp.tid(15000 + p_conversation), pg_temp.tid(16000 + p_turn),
    p_ordinal, 'call-' || p_call::text, p_tool, 1, 'read', '{}'::jsonb, 'outcome_fixture', '{}'::jsonb,
    '{}'::jsonb, 'ok', pg_temp.t(60), pg_temp.t(60),
    case when p_dispatched then pg_temp.t(60) end, p_cost);
end
$function$;
grant execute on function pg_temp.mk_strategy(integer, integer, integer),
  pg_temp.mk_run(integer, integer, integer, integer, text, integer, bigint, uuid),
  pg_temp.mk_chat_result(integer, integer, integer, integer, integer, integer, text),
  pg_temp.mk_approve(integer, integer, integer),
  pg_temp.mk_reject_replacing(integer, integer, integer, integer),
  pg_temp.mk_judge(integer, integer, integer, text[]),
  pg_temp.mk_legacy_turn(integer, integer, integer, integer, integer, text, bigint, bigint),
  pg_temp.mk_conversation(integer, integer),
  pg_temp.mk_focus(integer, integer, integer),
  pg_temp.mk_agent_turn(integer, integer, integer, integer, text, bigint),
  pg_temp.mk_tool_call(integer, integer, integer, integer, text, boolean, bigint) to public;

-- Role One chats on Exa only. Role Two ran Crustdata only, Role Three both, Role Four Exa only.
select pg_temp.mk_strategy(1, 31, 51);
select pg_temp.mk_strategy(2, 32, 52);
select pg_temp.mk_strategy(3, 33, 53);
select pg_temp.mk_strategy(4, 34, 54);
insert into app.imports (id, type, company_id, role_id, status, row_count, created_by_member_id, completed_at)
values (pg_temp.tid(18001), 'candidate_csv', pg_temp.tid(21), pg_temp.tid(31), 'succeeded', 0, pg_temp.tid(11),
  pg_catalog.now());

select pg_temp.mk_run(201, 31, 1, 1, 'exa_search', 30, 70000);
select pg_temp.mk_run(202, 31, 1, 2, 'exa_search', 20, 30000);
select pg_temp.mk_run(203, 31, 1, 3, 'exa_search', 2400, 999999);
select pg_temp.mk_run(204, 31, 1, 4, 'candidate_csv', 10, 0, pg_temp.tid(18001));
select pg_temp.mk_run(211, 32, 2, 1, 'crust_search', 30, 0);
select pg_temp.mk_run(221, 33, 3, 1, 'exa_search', 20, 50000);
select pg_temp.mk_run(222, 33, 3, 2, 'crust_search', 25, 0);
select pg_temp.mk_run(241, 34, 4, 1, 'exa_search', 10, 11000);

-- The judge of run 201: a batch of three attempts (two calculated, one settled before costs were recorded)
-- and a batch of two (one unpriced, one with no AI run). Run 202: one attempt still processing.
select pg_temp.mk_judge(19001, 0, 201, array['calculated:10000', 'calculated:20000', 'legacy']);
select pg_temp.mk_judge(19001, 1, 201, array['unpriced', '']);
select pg_temp.mk_judge(19002, 0, 202, array['processing']);

-- Results and approvals. c1 is approved on run 201 and again on run 202 (one candidacy); c2's approval is
-- switched to a rejection 5 hours before the as-of time; c3 is approved on run 202; c4 on run 203, outside
-- the window; c5 is an autonomously sourced candidacy; c6 is a result of the import run.
select pg_temp.mk_chat_result(1, 31, 201, 1, 1, 1);
select pg_temp.mk_chat_result(2, 31, 201, 1, 2, 2);
select pg_temp.mk_chat_result(3, 31, 202, 1, 3, 1);
select pg_temp.mk_chat_result(4, 31, 203, 1, 4, 1);
select pg_temp.mk_chat_result(5, 31, 201, 1, 5, 3, 'autonomous_sourcing');
select pg_temp.mk_chat_result(6, 31, 204, 1, 6, 1);
select pg_temp.mk_chat_result(7, 31, 202, 1, 1, 2);
select pg_temp.mk_approve(1, 1, 10);
select pg_temp.mk_approve(2, 2, 12);
select pg_temp.mk_reject_replacing(22, 2, 5, 2);
select pg_temp.mk_approve(3, 3, 6);
select pg_temp.mk_approve(4, 4, 8);
select pg_temp.mk_approve(5, 5, 9);
select pg_temp.mk_approve(6, 6, 9);
select pg_temp.mk_approve(7, 7, 3);
-- Role Three: one approval on its Exa run and one on its Crustdata run.
select pg_temp.mk_chat_result(21, 33, 221, 3, 21, 1);
select pg_temp.mk_chat_result(22, 33, 222, 3, 22, 1);
select pg_temp.mk_approve(21, 21, 8);
select pg_temp.mk_approve(22 + 100, 22, 8);
-- Role Two: an approval on its Crustdata run. Role Four: an approval on its Exa run.
select pg_temp.mk_chat_result(31, 32, 211, 2, 31, 1);
select pg_temp.mk_approve(31, 31, 8);
select pg_temp.mk_chat_result(41, 34, 241, 4, 41, 1);
select pg_temp.mk_approve(41, 41, 8);

-- Legacy chat turns of Role One: 8000 calculated with 2000 of lookups, one whose AI cost is unknown, one
-- outside the window.
select pg_temp.mk_legacy_turn(1, 31, 1, 51, 30, 'calculated', 8000, 2000);
select pg_temp.mk_legacy_turn(2, 31, 1, 51, 29, 'unknown', null, 0);
select pg_temp.mk_legacy_turn(3, 31, 1, 51, 2400, 'calculated', 123456, 654321);
-- A legacy turn of Role Three, which is not Exa only, so its conversation is never counted.
select pg_temp.mk_legacy_turn(4, 33, 3, 53, 22, 'calculated', 4000, 1000);

-- Agent conversations. A1 began on Role One and never changed focus. A2 began on Role Two and moved to Role
-- One 20 hours before the as-of time. A3 began on Role One and moved to Role Two 10 hours before it.
select pg_temp.mk_conversation(1, 31);
select pg_temp.mk_conversation(2, 32);
select pg_temp.mk_conversation(3, 31);
select pg_temp.mk_focus(2, 31, 20);
select pg_temp.mk_focus(3, 32, 10);
select pg_temp.mk_agent_turn(1, 1, 1, 26, 'calculated', 5000);
select pg_temp.mk_agent_turn(2, 2, 1, 25, 'calculated', 6000);
select pg_temp.mk_agent_turn(3, 2, 2, 19, 'unpriced', null);
select pg_temp.mk_agent_turn(4, 3, 1, 15, 'calculated', 7000);
select pg_temp.mk_agent_turn(5, 3, 2, 5, 'calculated', 8000);
select pg_temp.mk_agent_turn(6, 1, 2, 2400, 'calculated', 9000);
-- Lookups of turn 1: one reported 3000, one dispatched with no cost, one never sent; another tool's call.
select pg_temp.mk_tool_call(1, 1, 1, 1, 'company_lookup', true, 3000);
select pg_temp.mk_tool_call(2, 1, 1, 2, 'company_lookup', true, null);
select pg_temp.mk_tool_call(3, 1, 1, 3, 'company_lookup', false, null);
select pg_temp.mk_tool_call(4, 1, 1, 4, 'role_read', false, null);
-- A lookup of turn 5, which belongs to Role Two, and one of turn 6, outside the window.
select pg_temp.mk_tool_call(5, 5, 3, 1, 'company_lookup', true, 11111);
select pg_temp.mk_tool_call(6, 6, 1, 5, 'company_lookup', true, 22222);

reset role;

-- ---------------------------------------------------------------------------
-- Fixture: candidacies at each step from approval to a labelled reply
-- ---------------------------------------------------------------------------

-- A campaign of a Role with the one publication batch its memberships belong to.
create function pg_temp.mk_campaign(p_role integer) returns void language plpgsql as $function$
begin
  insert into app.campaigns (id, company_id, role_id, created_by_member_id)
  values (pg_temp.tid(21000 + p_role), pg_temp.tid(21), pg_temp.tid(p_role), pg_temp.tid(11));
  insert into app.campaign_versions (id, campaign_id, company_id, version_number, schema_version,
    created_by_member_id, origin, content_hash)
  values (pg_temp.tid(21100 + p_role), pg_temp.tid(21000 + p_role), pg_temp.tid(21), 1, 1,
    pg_temp.tid(11), 'cpl_edited', pg_catalog.repeat('c', 64));
  update app.campaigns set current_version_id = pg_temp.tid(21100 + p_role)
    where id = pg_temp.tid(21000 + p_role);
  insert into app.campaign_publication_batches (id, campaign_id, campaign_version_id, published_by_member_id,
    idempotency_key, confirmed_at, request_hash)
  values (pg_temp.tid(21200 + p_role), pg_temp.tid(21000 + p_role), pg_temp.tid(21100 + p_role),
    pg_temp.tid(11), 'outcome-batch-' || p_role::text, pg_temp.t(100), pg_catalog.repeat('b', 64));
end
$function$;

-- A candidacy of a person in a Role with the origin it is given: approved p_approved hours before the as-of
-- time (negative hours are after it), rejected p_rejected hours before it, first sent p_sent hours before it
-- (with a membership, or without when p_member is false) and replied p_replied hours before it. A null hour
-- leaves the step out.
create function pg_temp.mk_outcome(p_n integer, p_role integer, p_origin text, p_approved integer,
  p_rejected integer, p_sent integer, p_replied integer, p_member boolean default true)
returns void language plpgsql as $function$
declare
  candidacy_ref uuid;
begin
  insert into app.people (id, full_name) values (pg_temp.tid(9200 + p_n), 'Zephyr Outcome ' || p_n::text);
  select opened.candidacy_id into candidacy_ref from private.open_candidacy(
    pg_temp.tid(p_role), pg_temp.tid(9200 + p_n), 'system', null, null, null, null,
    'outcome-fixture', null, pg_temp.t(p_approved + 1), null, null) as opened;
  update app.candidacies set origin = p_origin where id = candidacy_ref;
  perform private.transition_candidate(candidacy_ref, 'cpl_approved', 'member', pg_temp.tid(11), null, null,
    null, 'review_action', null, null, null, pg_temp.t(p_approved), null, null, null);
  if p_sent is not null then
    if p_member then
      insert into app.campaign_memberships (id, campaign_id, campaign_version_id, publication_batch_id,
        candidacy_id, role_id, person_id, status, published_at, first_sent_at)
      values (pg_temp.tid(22000 + p_n), pg_temp.tid(21000 + p_role), pg_temp.tid(21100 + p_role),
        pg_temp.tid(21200 + p_role), candidacy_ref, pg_temp.tid(p_role), pg_temp.tid(9200 + p_n),
        'enrolled', pg_temp.t(p_sent + 1), pg_temp.t(p_sent));
    end if;
    perform private.transition_candidate(candidacy_ref, 'published', 'member', pg_temp.tid(11), null, null,
      null, 'campaign_membership', pg_temp.tid(22000 + p_n), null, null, pg_temp.t(p_sent), null, null, null);
  end if;
  if p_replied is not null then
    perform private.transition_candidate(candidacy_ref, 'replied', 'member', pg_temp.tid(11), null, null,
      null, 'reply', pg_temp.tid(22500 + p_n), null, null, pg_temp.t(p_replied), null, null, null);
  end if;
  if p_rejected is not null then
    perform private.transition_candidate(candidacy_ref, 'cpl_rejected', 'member', pg_temp.tid(11), null, null,
      null, 'review_action', null, null, null, pg_temp.t(p_rejected), null, null, null);
  end if;
end
$function$;

-- A reply of a candidacy's person p_hours before the as-of time in a conversation of its own, labelled
-- p_label by p_source (neither when the reply has no label).
create function pg_temp.mk_reply(p_conversation integer, p_role integer, p_n integer, p_hours integer,
  p_label text, p_source text, p_status text default 'open') returns void language plpgsql as $function$
declare
  candidacy_ref uuid;
begin
  select candidacy_row.id into candidacy_ref from app.candidacies as candidacy_row
  where candidacy_row.role_id = pg_temp.tid(p_role) and candidacy_row.person_id = pg_temp.tid(9200 + p_n);
  insert into app.conversations (id, company_id, role_id, candidacy_id, channel, provider_connection_id, status)
  values (pg_temp.tid(23000 + p_conversation), pg_temp.tid(21), pg_temp.tid(p_role), candidacy_ref, 'email',
    pg_temp.tid(22), p_status);
  insert into app.messages (id, conversation_id, company_id, role_id, candidacy_id, person_id, channel,
    direction, sender_actor_kind, sender_person_id, subject, body_text, provider_connection_id,
    delivery_status, occurred_at)
  values (pg_temp.tid(23500 + p_conversation), pg_temp.tid(23000 + p_conversation), pg_temp.tid(21),
    pg_temp.tid(p_role), candidacy_ref, pg_temp.tid(9200 + p_n), 'email', 'inbound', 'person',
    pg_temp.tid(9200 + p_n), 'REPLYSUBJECTMARKER', 'REPLYBODYMARKER I am interested.',
    pg_temp.tid(22), 'received', pg_temp.t(p_hours));
  insert into app.replies (message_id, match_status, predicted_label, current_label, current_label_source,
    triage_status, received_at, last_activity_at, address_differs, classification_state,
    classification_rationale)
  values (pg_temp.tid(23500 + p_conversation), 'matched', p_label::app.reply_label, p_label::app.reply_label,
    p_source, 'unread', pg_temp.t(p_hours), pg_temp.t(p_hours), false,
    case when p_label is null then 'not_requested' else 'labelled' end,
    case when p_label is not null then 'RATIONALEMARKER the reply is warm.' end);
  update app.conversations set current_label = p_label::app.reply_label
    where id = pg_temp.tid(23000 + p_conversation);
end
$function$;
grant execute on function pg_temp.mk_campaign(integer),
  pg_temp.mk_outcome(integer, integer, text, integer, integer, integer, integer, boolean),
  pg_temp.mk_reply(integer, integer, integer, integer, text, text, text) to public;

set local role provena_migrator;
select pg_temp.mk_campaign(31);
select pg_temp.mk_campaign(32);
select pg_temp.mk_campaign(33);
-- Role One, origin sourcing. o1 is interested by the classifier (an older not interested conversation is
-- ignored); o2 is not interested by a Member (an older interested one is ignored); o3 replied with no label;
-- o4 was only contacted; o5's first send is after the as-of time; o7 was approved 125 days before the
-- as-of time; o8 is interested by a Member; o9 replied with no contact. The chat candidacy c2 is approved
-- and then rejected through its switch, so it is no outcome at all.
select pg_temp.mk_outcome(1, 31, 'sourcing', 40, null, 30, 20);
select pg_temp.mk_outcome(2, 31, 'sourcing', 40, null, 30, 20);
select pg_temp.mk_outcome(3, 31, 'sourcing', 40, null, 30, 20);
select pg_temp.mk_outcome(4, 31, 'sourcing', 40, null, 30, null);
select pg_temp.mk_outcome(5, 31, 'sourcing', 40, null, -5, null);
select pg_temp.mk_outcome(7, 31, 'sourcing', 3000, null, 2990, 2980);
select private.transition_candidate(result_row.candidacy_id, 'cpl_approved', 'member', pg_temp.tid(11), null,
  null, null, 'review_action', pg_temp.tid(11002), null, null, pg_temp.t(12), null, null, null)
from app.sourcing_run_results as result_row where result_row.id = pg_temp.tid(10002);
select private.transition_candidate(result_row.candidacy_id, 'cpl_rejected', 'member', pg_temp.tid(11), null,
  null, null, 'review_action', pg_temp.tid(11022), 'Zephyr switch reason', null, pg_temp.t(5), null, null, null)
from app.sourcing_run_results as result_row where result_row.id = pg_temp.tid(10002);
select pg_temp.mk_outcome(8, 31, 'sourcing', 40, null, 30, 20);
select pg_temp.mk_outcome(9, 31, 'sourcing', 40, null, 30, 20, false);
-- Role One, origin autonomous_sourcing: a1 interested by the classifier, a2 only approved.
select pg_temp.mk_outcome(11, 31, 'autonomous_sourcing', 40, null, 30, 20);
select pg_temp.mk_outcome(12, 31, 'autonomous_sourcing', 40, null, null, null);
-- Role Two: p1 interested by a Member. Role Three: p2 only approved.
select pg_temp.mk_outcome(21, 32, 'sourcing', 40, null, 30, 20);
select pg_temp.mk_outcome(31, 33, 'sourcing', 40, null, null, null);
select pg_temp.mk_reply(1, 31, 1, 25, 'not_interested', 'ai');
select pg_temp.mk_reply(2, 31, 1, 20, 'interested', 'ai');
select pg_temp.mk_reply(3, 31, 2, 26, 'interested', 'ai');
select pg_temp.mk_reply(4, 31, 2, 20, 'not_interested', 'member');
select pg_temp.mk_reply(5, 31, 3, 20, null, null);
select pg_temp.mk_reply(6, 31, 8, 20, 'interested', 'member');
select pg_temp.mk_reply(7, 31, 11, 20, 'interested', 'ai');
select pg_temp.mk_reply(8, 32, 21, 20, 'interested', 'member');
reset role;

-- ---------------------------------------------------------------------------
-- Fixture: spend outside cycles around the current UTC month, for parity with the month parts
-- ---------------------------------------------------------------------------

create function pg_temp.month_start() returns timestamptz language sql as $function$
  select pg_catalog.timezone('UTC', pg_catalog.date_trunc('month',
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())))
$function$;
create function pg_temp.mk_lookup_at(p_role integer, p_target integer, p_status text, p_cost bigint,
  p_reported boolean, p_at timestamptz, p_proposal uuid default null) returns void language plpgsql
as $function$
begin
  insert into app.autonomous_sourcing_company_lookups (role_id, cycle_id, target_company_id, proposal_id,
    query_text, status, cost_micro_usd, cost_reported, settled_at, created_at)
  values (pg_temp.tid(p_role), null, case when p_proposal is null then pg_temp.tid(p_target) end, p_proposal,
    'Outcome lookup', p_status, p_cost, p_reported, p_at, p_at);
end
$function$;
grant execute on function pg_temp.month_start(),
  pg_temp.mk_lookup_at(integer, integer, text, bigint, boolean, timestamptz, uuid) to public;

set local role provena_migrator;
select pg_temp.mk_role(35, 45, 55, 'Outcome Role Five');
select pg_temp.mk_target(151, 35, 55, 'Outcome Epsilon One');
select pg_temp.mk_target(152, 35, 55, 'Outcome Epsilon Two');
select pg_temp.mk_target(153, 35, 55, 'Outcome Epsilon Three');
select pg_temp.mk_build(35, pg_catalog.now(), 30000, 'unknown', 6011);
select pg_temp.mk_build(35, pg_catalog.now() - interval '1 second', 25000, 'calculated:25000', 6012);
select pg_temp.mk_build(35, pg_temp.month_start() - interval '2 days', 77777, null, 6013);
insert into app.autonomous_sourcing_target_proposals (id, role_id, build_id, kind, ordinal, name, reason,
  confirmation_status, drop_code)
select pg_temp.tid(8100 + series.n), build_row.role_id, build_row.id, 'recommended', series.n,
  'Proposed Epsilon ' || series.n::text, 'Fixture reason.', 'not_confirmed', 'no_match'
from app.autonomous_sourcing_target_list_builds as build_row
cross join pg_catalog.generate_series(1, 2) as series(n)
where build_row.role_id = pg_temp.tid(35) and build_row.ai_cost_micro_usd = 25000;
select pg_temp.mk_lookup_at(35, null, 'unresolved', 7000, true, pg_catalog.now(), pg_temp.tid(8101));
select pg_temp.mk_lookup_at(35, null, 'unresolved', 6000, false, pg_catalog.now(), pg_temp.tid(8102));
select pg_temp.mk_lookup_at(35, 151, 'resolved', 9000, true, pg_catalog.now());
select pg_temp.mk_lookup_at(35, 152, 'unresolved', 8000, false, pg_catalog.now());
select pg_temp.mk_lookup_at(35, 153, 'unresolved', 5555, false, pg_temp.month_start() - interval '1 day');
select pg_temp.mk_learning(35, pg_catalog.now(), 90000, array['unknown', 'calculated:40000'], 7011);
select pg_temp.mk_learning(35, pg_temp.month_start() - interval '1 day', 3333, array['unknown'], 7012);
reset role;

-- ---------------------------------------------------------------------------
-- Readers
-- ---------------------------------------------------------------------------

-- The door as the web runtime, answered as one document: the outcome and the metrics.
create function pg_temp.m(p_role uuid, p_as_of timestamptz, p_days integer,
  p_actor uuid default pg_temp.tid(11),
  p_auth uuid default '00000000-0000-4000-8000-000000035401') returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_web;
  select pg_catalog.jsonb_build_object('outcome', door.outcome, 'metrics', door.metrics_json)
  into result
  from private.load_autonomous_sourcing_outcome_metrics(p_actor, p_auth, p_role, p_as_of, p_days)
    as door;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
grant execute on function pg_temp.m(uuid, timestamptz, integer, uuid, uuid) to public;
-- The metrics of a call, or the engine, chat or outcomes part of them.
create function pg_temp.mm(p_role integer, p_days integer default 90, p_hours integer default 0)
returns jsonb language sql as $function$
  select pg_temp.m(case when p_role is null then null else pg_temp.tid(p_role) end,
    pg_temp.t(p_hours), p_days) -> 'metrics'
$function$;
grant execute on function pg_temp.mm(integer, integer, integer) to public;

-- A cost part as the document spells it.
create function pg_temp.part(p_charged bigint, p_known bigint, p_unknown integer) returns jsonb
language sql immutable as $function$
  select pg_catalog.jsonb_build_object('chargedMicroUsd', p_charged, 'knownMicroUsd', p_known,
    'unknownCount', p_unknown)
$function$;
create function pg_temp.known_part(p_known bigint, p_unknown integer) returns jsonb
language sql immutable as $function$
  select pg_catalog.jsonb_build_object('knownMicroUsd', p_known, 'unknownCount', p_unknown)
$function$;
-- The sorted keys of a json object.
create function pg_temp.keys(p_json jsonb) returns text language sql as $function$
  select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
  from pg_catalog.jsonb_object_keys(p_json) as key_row(key)
$function$;
grant execute on function pg_temp.part(bigint, bigint, integer), pg_temp.known_part(bigint, integer),
  pg_temp.keys(jsonb) to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger and grants
-- ---------------------------------------------------------------------------

create temporary table outcome_doors (signature text primary key, runtime_role text) on commit drop;
insert into outcome_doors (signature, runtime_role) values
  ('private.load_autonomous_sourcing_outcome_metrics(uuid, uuid, uuid, timestamp with time zone, integer)', 'provena_web'),
  ('private.autonomous_sourcing_replay_spend_between(uuid, timestamp with time zone, timestamp with time zone)', null),
  ('private.agent_turn_focus_role(uuid, timestamp with time zone)', null),
  ('private.autonomous_sourcing_spend_parts_between(uuid, timestamp with time zone, timestamp with time zone)', null),
  ('private.sourcing_run_metric_spend(uuid)', null),
  ('private.sourcing_chat_conversation_spend_between(uuid, timestamp with time zone, timestamp with time zone)', null),
  ('private.candidacy_outcome_metric_rows(uuid[], timestamp with time zone, timestamp with time zone)', null);
grant select on outcome_doors to public;

select is((select pg_catalog.count(*)::integer from outcome_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null),
  7, 'the door and the six helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261125001916'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer
  from outcome_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the door runs only as the web runtime and the six helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join outcome_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']),
  7, 'all seven are security definer with an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  join outcome_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'agent_turn_focus_role:s,autonomous_sourcing_replay_spend_between:s,autonomous_sourcing_spend_parts_between:s,candidacy_outcome_metric_rows:s,load_autonomous_sourcing_outcome_metrics:s,sourcing_chat_conversation_spend_between:s,sourcing_run_metric_spend:s',
  'every function is stable, so the door takes no lock and reads one snapshot');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join outcome_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'no function name reaches the 63 character limit and risks truncation');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('load_autonomous_sourcing_outcome_metrics')
    and proc_row.prosrc ~* '(for update|for share|lock table|insert into|update app|delete from)'),
  0, 'the door holds no lock statement and writes nothing');

-- ---------------------------------------------------------------------------
-- The door's gates and the document's keys
-- ---------------------------------------------------------------------------

select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, pg_temp.tid(12),
    '00000000-0000-4000-8000-000000035402'), '{"outcome": "actor_forbidden", "metrics": null}'::jsonb,
  'a revoked Member is refused');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035402'), '{"outcome": "actor_forbidden", "metrics": null}'::jsonb,
  'a Member paired with another auth user is refused');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90, pg_catalog.gen_random_uuid(),
    '00000000-0000-4000-8000-000000035401'), '{"outcome": "actor_forbidden", "metrics": null}'::jsonb,
  'an unknown Member is refused');
select is(pg_temp.m(pg_temp.tid(31), null, 90), '{"outcome": "invalid_request", "metrics": null}'::jsonb,
  'no as-of time is an invalid request');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 7), '{"outcome": "invalid_request", "metrics": null}'::jsonb,
  'a window of 7 days is an invalid request');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 0), '{"outcome": "invalid_request", "metrics": null}'::jsonb,
  'a window of no days is an invalid request');
select is(pg_temp.m(pg_catalog.gen_random_uuid(), pg_temp.t(0), 90),
  '{"outcome": "role_not_found", "metrics": null}'::jsonb, 'a Role that does not exist is not found');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90) ->> 'outcome', 'loaded', 'an active Member reads a Role');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 30) ->> 'outcome', 'loaded', 'a window of 30 days is valid');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 365) ->> 'outcome', 'loaded', 'a window of 365 days is valid');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), null) ->> 'outcome', 'loaded', 'all of time is valid');
select is(pg_temp.m(null, pg_temp.t(0), 90) ->> 'outcome', 'loaded', 'every Role is valid');

select is(pg_temp.keys(pg_temp.mm(31)), 'chat,engine,outcomes,perRole,perRoleTruncated,scope',
  'the document has exactly these keys');
select is(pg_temp.keys(pg_temp.mm(31) -> 'scope'), 'asOf,roleId,rolesIncluded,windowStartsAt',
  'the scope has exactly these keys');
select is(pg_temp.keys(pg_temp.mm(31) -> 'engine'), 'cycles,outsideCycles,replay',
  'the engine has exactly these keys');
select is(pg_temp.keys(pg_temp.mm(31) -> 'engine' -> 'cycles'), 'ai,approved,callsInFlight,count,exa',
  'the cycles have exactly these keys');
select is(pg_temp.keys(pg_temp.mm(31) -> 'engine' -> 'outsideCycles'), 'companyChecks,learningRuns,targetListBuilds',
  'the spend outside cycles has exactly these keys');
select is(pg_temp.keys(pg_temp.mm(31) -> 'chat'),
  'approved,approvedOnCrustdataRuns,comparability,conversation,crustRuns,exaRuns,judge,roleCounts,search',
  'the chat has exactly these keys');
select is(pg_temp.keys(pg_temp.mm(31) -> 'chat' -> 'conversation'),
  'agentTurns,ai,approved,includedRoles,judge,legacyTurns,providerLookups,search,unattributedAgentTurns',
  'the conversation has exactly these keys');
select is(pg_temp.keys(pg_temp.mm(31) -> 'outcomes'), 'autonomous_sourcing,sourcing',
  'the outcomes are one set for each origin');
select is(pg_temp.keys(pg_temp.mm(31) -> 'outcomes' -> 'sourcing'),
  'approved,contacted,interested,interestedByAi,interestedByMember,labelledByAi,labelledByMember,replied,unlabelled',
  'an origin has exactly these counts');
select is(pg_temp.keys(pg_temp.mm(null) -> 'perRole' -> 0),
  'chat,engine,outcomes,roleId', 'a Role of the cross-Role page has exactly these keys');
select is(pg_temp.mm(31) -> 'perRole', 'null'::jsonb, 'one Role has no per-Role rows');
select is(pg_temp.mm(31) -> 'perRoleTruncated', 'null'::jsonb, 'and no truncation flag');
select is(pg_temp.mm(null) -> 'perRoleTruncated', 'false'::jsonb, 'across Roles nothing is truncated');
select is(pg_temp.mm(31) -> 'scope', pg_catalog.jsonb_build_object('roleId', pg_temp.tid(31),
    'asOf', '2026-11-20T12:00:00+00:00', 'windowStartsAt', '2026-08-22T12:00:00+00:00', 'rolesIncluded', 1),
  'the window starts 90 times 24 hours before the as-of time and one Role is one Role');
select is(pg_temp.mm(31, null) -> 'scope' -> 'windowStartsAt', 'null'::jsonb,
  'all of time has no start');
select is(pg_temp.mm(null) -> 'scope' -> 'roleId', 'null'::jsonb, 'across Roles there is no Role');
select is(pg_temp.mm(null) -> 'scope' -> 'rolesIncluded', '3'::jsonb,
  'across Roles the Roles are those with a cycle in the window: three, and not Role Four');

-- ---------------------------------------------------------------------------
-- The engine
-- ---------------------------------------------------------------------------

select is(pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'count', '2'::jsonb,
  'two cycles of Role One are in the window, and the one 100 days back is not');
select is(pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'exa', pg_temp.part(70000, 55000, 2),
  'the searches and lookups of the cycles: 70000 stored, 55000 known, and two not reported');
select is(pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'ai', pg_temp.part(165000, 115000, 2),
  'the personas and judgements: 165000 stored, 115000 known, an unknown persona attempt and an unpriced judgement');
select is(pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'callsInFlight', '2'::jsonb,
  'a search that is dispatched and a lookup that is dispatching are in flight');
select is(pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'approved', '4'::jsonb,
  'four approvals count: a replaced approval does not, and the approved sample does');
select is(pg_temp.q(pg_catalog.format($q$select (
    select pg_catalog.jsonb_build_object('exa', pg_temp.part(pg_catalog.sum(spend.exa_charged)::bigint,
        pg_catalog.sum(spend.exa_known)::bigint, pg_catalog.sum(spend.exa_unknown)::integer),
      'ai', pg_temp.part(pg_catalog.sum(spend.ai_charged)::bigint, pg_catalog.sum(spend.ai_known)::bigint,
        pg_catalog.sum(spend.ai_unknown)::integer),
      'flight', pg_catalog.sum(spend.calls_in_flight))
    from app.autonomous_sourcing_cycles as cycle_row
    cross join lateral private.autonomous_sourcing_cycle_spend(cycle_row.id) as spend
    where cycle_row.role_id = %L and cycle_row.created_at > %L::timestamptz - interval '90 days'
      and cycle_row.created_at <= %L)::text$q$, pg_temp.tid(31), pg_temp.t(0), pg_temp.t(0)))::jsonb,
  pg_catalog.jsonb_build_object('exa', pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'exa',
    'ai', pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'ai',
    'flight', pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'callsInFlight'),
  'the cycle figures are the sums of PRO-651''s cycle spend over the cycles in the window');
select is((pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'exa' ->> 'chargedMicroUsd')::bigint
    + (pg_temp.mm(31) -> 'engine' -> 'cycles' -> 'ai' ->> 'chargedMicroUsd')::bigint,
  pg_temp.q(pg_catalog.format($q$select pg_catalog.sum(cycle_row.cost_micro_usd)::text
    from app.autonomous_sourcing_cycles as cycle_row where cycle_row.role_id = %L
      and cycle_row.created_at > %L::timestamptz - interval '90 days'$q$, pg_temp.tid(31), pg_temp.t(0)))::bigint,
  'what the cap counted for the cycles is the sum of their stored costs');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.sum(decisions.approved)::text
    from app.autonomous_sourcing_cycles as cycle_row
    cross join lateral private.autonomous_sourcing_cycle_decision_counts(cycle_row.id) as decisions
    where cycle_row.role_id = %L
      and cycle_row.created_at > %L::timestamptz - interval '90 days'$q$, pg_temp.tid(31), pg_temp.t(0)))::integer,
  (pg_temp.mm(31) -> 'engine' -> 'cycles' ->> 'approved')::integer,
  'the approvals are the approved counts PRO-651''s cycle rows show');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from private.autonomous_sourcing_review_metric_rows(%L, %L, %L::timestamptz - interval '90 days') as shown
    where shown.current_decision = 'approved'$q$, pg_temp.tid(31), pg_temp.t(0), pg_temp.t(0)))::integer,
  (pg_temp.mm(31) -> 'engine' -> 'cycles' ->> 'approved')::integer,
  'and the approved results PRO-660''s helper lists, samples included');
select is(pg_temp.mm(31, 90, 15) -> 'engine' -> 'cycles' -> 'approved', '5'::jsonb,
  'as of a time between an approval and its replacement, the approval counts: five');
select is(pg_temp.mm(31, null) -> 'engine' -> 'cycles' -> 'count', '3'::jsonb,
  'all of time holds the old cycle too');
select is(pg_temp.mm(31, null) -> 'engine' -> 'cycles' -> 'exa', pg_temp.part(847000, 832000, 2),
  'and its search of 777000');
select is(pg_temp.mm(31, null) -> 'engine' -> 'cycles' -> 'approved', '5'::jsonb,
  'and its approval');
select is(pg_temp.mm(31) -> 'engine' -> 'outsideCycles' -> 'targetListBuilds',
  pg_catalog.jsonb_build_object('count', 1, 'exa', pg_temp.part(7000, 0, 1), 'ai', pg_temp.part(25000, 25000, 0)),
  'one build in the window with the unreported lookup of its proposal, and the build from 125 days back left out');
select is(pg_temp.mm(31) -> 'engine' -> 'outsideCycles' -> 'companyChecks',
  pg_catalog.jsonb_build_object('count', 1, 'exa', pg_temp.part(9000, 9000, 0)),
  'one Member company check in the window, and the one from 125 days back left out');
select is(pg_temp.mm(31) -> 'engine' -> 'outsideCycles' -> 'learningRuns',
  pg_catalog.jsonb_build_object('count', 1, 'ai', pg_temp.part(90000, 40000, 1)),
  'one learning run in the window with an unknown attempt, and the one from 125 days back left out');
select is(pg_temp.mm(31) -> 'engine' -> 'replay',
  pg_catalog.jsonb_build_object('count', 0, 'ai', pg_temp.part(0, 0, 0)),
  'replay is a line of its own, and a Role with no replay has none');
select is(pg_temp.mm(33) -> 'engine' -> 'cycles',
  pg_catalog.jsonb_build_object('count', 1, 'approved', 1, 'callsInFlight', 0,
    'exa', pg_temp.part(0, 0, 0), 'ai', pg_temp.part(0, 0, 0)),
  'a Role with a cycle and no cost has zeros, and an approval');
select is(pg_temp.mm(34) -> 'engine' -> 'cycles',
  pg_catalog.jsonb_build_object('count', 0, 'approved', 0, 'callsInFlight', 0,
    'exa', pg_temp.part(0, 0, 0), 'ai', pg_temp.part(0, 0, 0)),
  'a Role with no cycle in the window has no engine figures on its own page');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.jsonb_build_object(
      'ai', pg_catalog.sum(part.ai_unknown)::integer, 'exa', pg_catalog.sum(part.exa_unknown)::integer)
    from private.autonomous_sourcing_spend_parts_between(%L, null, %L) as part)::text$q$,
    pg_temp.tid(31), pg_temp.t(0)))::jsonb,
  '{"ai": 2, "exa": 2}'::jsonb,
  'with no start the helper reaches every row of the Role up to the end: both learning runs'' unknown attempts, and the unreported lookups of the proposal and of the check 125 days back');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from private.autonomous_sourcing_spend_parts_between(%L, %L, %L) as part$q$,
    pg_temp.tid(31), pg_temp.t(0), pg_temp.t(0)))::integer,
  3, 'the helper returns the three sources outside cycles, always');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(part.source || ':' || part.item_count::text,
    ',' order by part.source) from private.autonomous_sourcing_spend_parts_between(%L, %L::timestamptz - interval '1 hour', %L) as part$q$,
    pg_temp.tid(31), pg_temp.t(0), pg_temp.t(0))),
  'company_checks:0,learning_runs:0,target_list_builds:0',
  'a window of one hour holds none of Role One''s outside spend');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(part.source || ':' || part.item_count::text,
    ',' order by part.source) from private.autonomous_sourcing_spend_parts_between(%L, %L::timestamptz - interval '28 hours 30 minutes', %L) as part$q$,
    pg_temp.tid(31), pg_temp.t(0), pg_temp.t(0))),
  'company_checks:0,learning_runs:1,target_list_builds:0',
  'the start is exclusive and the end inclusive: a learning run 28 hours back is in a window of 28 and a half hours, a check at 29 hours is not');

-- Parity with the month parts of PRO-651 over the current UTC month, for the sources outside cycles.
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
      part.source, part.item_count, part.exa_charged, part.exa_known, part.exa_unknown,
      part.ai_charged, part.ai_known, part.ai_unknown) order by part.source)::text
    from private.autonomous_sourcing_spend_parts_between(%L, %L::timestamptz - interval '1 microsecond', 'infinity') as part$q$,
    pg_temp.tid(35), pg_temp.month_start()))::jsonb,
  pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
      part.source, part.item_count, part.exa_charged, part.exa_known, part.exa_unknown,
      part.ai_charged, part.ai_known, part.ai_unknown) order by part.source)::text
    from private.autonomous_sourcing_month_spend_parts(%L) as part
    where part.source in ('target_list_builds', 'company_checks', 'learning_runs')$q$, pg_temp.tid(35)))::jsonb,
  'over the current month the ranged helper equals the month parts of the builds, the company checks and the learning runs');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
      part.source, part.item_count, part.exa_charged, part.exa_known, part.exa_unknown,
      part.ai_charged, part.ai_known, part.ai_unknown) order by part.source)::text
    from private.autonomous_sourcing_spend_parts_between(%L, %L::timestamptz - interval '1 microsecond', 'infinity') as part$q$,
    pg_temp.tid(35), pg_temp.month_start()))::jsonb,
  '[["company_checks", 2, 17000, 9000, 1, 0, 0, 0], ["learning_runs", 1, 0, 0, 0, 90000, 40000, 1], ["target_list_builds", 2, 13000, 7000, 1, 55000, 25000, 1]]'::jsonb,
  'and those rows are the exact figures: last month''s build, company check and learning run are left out');

-- ---------------------------------------------------------------------------
-- Chat-driven sourcing
-- ---------------------------------------------------------------------------

select is(pg_temp.mm(31) -> 'chat' ->> 'comparability', 'exa_only', 'Role One chats on Exa only');
select is(pg_temp.mm(31) -> 'chat' -> 'exaRuns', '2'::jsonb,
  'two Exa runs are in the window, and the one 100 days back and the CSV import are not');
select is(pg_temp.mm(31) -> 'chat' -> 'crustRuns', '0'::jsonb, 'and no Crustdata run');
select is(pg_temp.mm(31) -> 'chat' -> 'search', '{"storedMicroUsd": 100000}'::jsonb,
  'the search figure is the stored cost of the two runs');
select is(pg_temp.mm(31) -> 'chat' -> 'judge', pg_temp.known_part(30000, 4),
  'the judge: attempt 1 of a batch of three is found, and a run before costs were recorded, an unpriced run, a missing run and a run still processing are unknown');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.jsonb_build_object('known', spend.judge_known_micro_usd,
      'unknown', spend.judge_unknown, 'runs', spend.judge_runs, 'search', spend.search_stored_micro_usd)
    from private.sourcing_run_metric_spend(%L) as spend)::text$q$, pg_temp.tid(201)))::jsonb,
  '{"known": 30000, "unknown": 3, "runs": 5, "search": 70000}'::jsonb,
  'run 201 made five judge attempts, two of them calculated');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.jsonb_build_object('known', spend.judge_known_micro_usd,
      'unknown', spend.judge_unknown, 'runs', spend.judge_runs, 'search', spend.search_stored_micro_usd)
    from private.sourcing_run_metric_spend(%L) as spend)::text$q$, pg_temp.tid(202)))::jsonb,
  '{"known": 0, "unknown": 1, "runs": 1, "search": 30000}'::jsonb,
  'run 202''s one attempt is still processing, so it is unknown');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.jsonb_build_object('known', spend.judge_known_micro_usd,
      'unknown', spend.judge_unknown, 'runs', spend.judge_runs, 'search', spend.search_stored_micro_usd)
    from private.sourcing_run_metric_spend(%L) as spend)::text$q$, pg_temp.tid(204)))::jsonb,
  '{"known": 0, "unknown": 0, "runs": 0, "search": 0}'::jsonb,
  'a run with no judgement batch has no judge');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from private.sourcing_run_metric_spend(%L) as spend)::text$q$,
    pg_catalog.gen_random_uuid()))::integer, 0, 'and a run that does not exist has no row');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.jsonb_build_object(
      'known', coalesce(pg_catalog.sum(attempt.known_micro_usd), 0))::text
    from app.sourcing_judgement_batches as batch_row
    cross join lateral private.autonomous_sourcing_ai_attempt_costs('sourcing_profile_judgement',
      batch_row.evaluation_job_id::text || ':' || batch_row.batch_index::text || ':', batch_row.attempt_count::integer) as attempt
    where batch_row.run_id = %L$q$, pg_temp.tid(201)))::jsonb,
  '{"known": 30000}'::jsonb,
  'the calculated cost found is what PRO-651''s attempt helper finds by the same keys');
select is(pg_temp.mm(31) -> 'chat' -> 'approved', '2'::jsonb,
  'two candidacies are approved: a switched approval, a run outside the window, an autonomous candidacy and an import run are not, and a candidacy approved on two runs counts once');
select is(pg_temp.mm(31, 90, 8) -> 'chat' -> 'approved', '2'::jsonb,
  'as of 8 hours before the as-of time the approval that was switched 5 hours before counts, and the later approvals do not');
select is(pg_temp.mm(31, 90, 15) -> 'chat' -> 'approved', '0'::jsonb,
  'and 15 hours before it nothing was approved yet');
select is(pg_temp.mm(31) -> 'chat' -> 'approvedOnCrustdataRuns', '0'::jsonb, 'Role One has no Crustdata approvals');
select is(pg_temp.mm(31) -> 'chat' -> 'conversation',
  pg_catalog.jsonb_build_object('includedRoles', 1, 'approved', 2,
    'search', '{"storedMicroUsd": 100000}'::jsonb, 'judge', pg_temp.known_part(30000, 4),
    'legacyTurns', 2, 'agentTurns', 2, 'unattributedAgentTurns', 1,
    'ai', pg_temp.known_part(13000, 2), 'providerLookups', pg_temp.known_part(5000, 1)),
  'the conversation: two legacy turns and two agent turns whose focus was Role One, one agent turn with no known focus, 13000 of AI cost known and two unknown, 5000 of lookups known and one dispatched with none');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.jsonb_build_object('legacy', spend.legacy_turns,
      'legacyKnown', spend.legacy_ai_known, 'legacyUnknown', spend.legacy_ai_unknown,
      'legacyProvider', spend.legacy_provider_micro_usd, 'agent', spend.agent_turns,
      'agentKnown', spend.agent_ai_known, 'agentUnknown', spend.agent_ai_unknown,
      'unattributed', spend.agent_unattributed_turns, 'lookupKnown', spend.lookup_known_micro_usd,
      'lookupUnknown', spend.lookup_unknown)
    from private.sourcing_chat_conversation_spend_between(%L, %L::timestamptz - interval '90 days', %L) as spend)::text$q$,
    pg_temp.tid(31), pg_temp.t(0), pg_temp.t(0)))::jsonb,
  '{"legacy": 2, "legacyKnown": 8000, "legacyUnknown": 1, "legacyProvider": 2000, "agent": 2, "agentKnown": 5000, "agentUnknown": 1, "unattributed": 1, "lookupKnown": 3000, "lookupUnknown": 1}'::jsonb,
  'the helper''s own columns: a legacy turn outside the window, a lookup never sent and another tool''s call are not counted');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.jsonb_build_object('agent', spend.agent_turns,
      'unattributed', spend.agent_unattributed_turns, 'lookupKnown', spend.lookup_known_micro_usd)
    from private.sourcing_chat_conversation_spend_between(%L, %L::timestamptz - interval '90 days', %L) as spend)::text$q$,
    pg_temp.tid(32), pg_temp.t(0), pg_temp.t(0)))::jsonb,
  '{"agent": 1, "unattributed": 1, "lookupKnown": 11111}'::jsonb,
  'Role Two: the turn after A3 moved there is its own with its lookup, and the turn of A3 before it moved is unattributed there');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.jsonb_build_object('role', focus.role_id, 'known', focus.known)
    from private.agent_turn_focus_role(%L, %L) as focus)::text$q$, pg_temp.tid(15001), pg_temp.t(26)))::jsonb,
  pg_catalog.jsonb_build_object('role', pg_temp.tid(31), 'known', true),
  'a conversation that never changed focus has the Role it began with');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.jsonb_build_object('role', focus.role_id, 'known', focus.known)
    from private.agent_turn_focus_role(%L, %L) as focus)::text$q$, pg_temp.tid(15002), pg_temp.t(19)))::jsonb,
  pg_catalog.jsonb_build_object('role', pg_temp.tid(31), 'known', true),
  'a turn after a focus change has the Role it changed to');
select is(pg_temp.q(pg_catalog.format($q$select (select focus.known from private.agent_turn_focus_role(%L, %L) as focus)::text$q$,
    pg_temp.tid(15002), pg_temp.t(25)))::boolean, false,
  'a turn before the first change of a conversation that changed later has no known focus');
select is(pg_temp.q(pg_catalog.format($q$select (select focus.role_id::text from private.agent_turn_focus_role(%L, %L) as focus)$q$,
    pg_temp.tid(15003), pg_temp.t(5)))::uuid, pg_temp.tid(32),
  'a turn after a conversation moved away has the Role it moved to');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from private.agent_turn_focus_role(%L, %L) as focus$q$,
    pg_catalog.gen_random_uuid(), pg_temp.t(5)))::integer, 0, 'a conversation that does not exist has no focus');
select is(pg_temp.mm(32) -> 'chat' ->> 'comparability', 'crustdata_only', 'Role Two ran Crustdata only');
select is(pg_temp.mm(32) -> 'chat' -> 'approved', '0'::jsonb, 'whose Crustdata approval is not an approval to compare');
select is(pg_temp.mm(32) -> 'chat' -> 'approvedOnCrustdataRuns', '1'::jsonb, 'and is reported for context');
select is(pg_temp.mm(32) -> 'chat' -> 'search', '{"storedMicroUsd": 0}'::jsonb, 'and has no search cost to show');
select is(pg_temp.mm(32) -> 'chat' -> 'conversation' -> 'includedRoles', '0'::jsonb,
  'nor a conversation counted');
select is(pg_temp.mm(33) -> 'chat' ->> 'comparability', 'partly_crustdata', 'Role Three ran both');
select is(pg_temp.mm(33) -> 'chat' -> 'approved', '1'::jsonb, 'its Exa approval is compared');
select is(pg_temp.mm(33) -> 'chat' -> 'approvedOnCrustdataRuns', '1'::jsonb, 'and its Crustdata approval is only reported');
select is(pg_temp.mm(33) -> 'chat' -> 'search', '{"storedMicroUsd": 50000}'::jsonb, 'its Exa run''s stored cost is shown');
select is(pg_temp.mm(33) -> 'chat' -> 'conversation',
  pg_catalog.jsonb_build_object('includedRoles', 0, 'approved', 0, 'search', '{"storedMicroUsd": 0}'::jsonb,
    'judge', pg_temp.known_part(0, 0), 'legacyTurns', 0, 'agentTurns', 0, 'unattributedAgentTurns', 0,
    'ai', pg_temp.known_part(0, 0), 'providerLookups', pg_temp.known_part(0, 0)),
  'and its conversation is never counted, though it has a legacy turn');
select is(pg_temp.mm(34) -> 'chat' ->> 'comparability', 'exa_only', 'Role Four, with no cycle in the window, still has its chat on its own page');
select is(pg_temp.q(pg_catalog.format($q$select (pg_temp.m(%L, %L, 90) -> 'metrics' -> 'chat' ->> 'comparability')$q$,
    pg_temp.tid(34), pg_temp.t(2500))), 'no_chat_runs',
  'a Role with no search run in the window has no chat runs');

-- ---------------------------------------------------------------------------
-- After approval
-- ---------------------------------------------------------------------------

select is(pg_temp.mm(31) -> 'outcomes' -> 'sourcing',
  '{"approved": 7, "contacted": 5, "replied": 4, "interested": 2, "labelledByAi": 1, "labelledByMember": 2, "unlabelled": 1, "interestedByAi": 1, "interestedByMember": 1}'::jsonb,
  'sourcing: seven approved in the window and not rejected since; five sent before the as-of time; four replied after contact; two interested by the latest conversation, one labelled by the classifier and one by a Member');
select is(pg_temp.mm(31) -> 'outcomes' -> 'autonomous_sourcing',
  '{"approved": 2, "contacted": 1, "replied": 1, "interested": 1, "labelledByAi": 1, "labelledByMember": 0, "unlabelled": 0, "interestedByAi": 1, "interestedByMember": 0}'::jsonb,
  'autonomous sourcing is counted on its own');
select is(pg_temp.mm(31, null) -> 'outcomes' -> 'sourcing' ->> 'approved', '8',
  'all of time holds the candidacy approved 125 days back');
select is(pg_temp.mm(31, null) -> 'outcomes' -> 'sourcing' ->> 'replied', '5',
  'and its reply');
select is(pg_temp.mm(31, 90, 31) -> 'outcomes' -> 'sourcing' ->> 'contacted', '0',
  'as of 31 hours before the as-of time nothing was sent yet, and the first send after the as-of time is not contacted');
select is(pg_temp.mm(31, 90, 41) -> 'outcomes' -> 'sourcing' ->> 'approved', '0',
  'as of 41 hours before it nothing was approved yet');
select is(pg_temp.mm(31, 90, 29) -> 'outcomes' -> 'sourcing' ->> 'contacted', '5',
  'as of 29 hours before it the five first sends had happened');
select is(pg_temp.mm(31, 90, 29) -> 'outcomes' -> 'sourcing' ->> 'replied', '0',
  'and no reply yet');
select is(pg_temp.mm(31, 90, 11) -> 'outcomes' -> 'sourcing' ->> 'approved', '8',
  'as of 11 hours before it the switched candidacy, approved 12 hours back and rejected 5 hours back, still counted');
select is(pg_temp.mm(31, 90, 13) -> 'outcomes' -> 'sourcing' ->> 'approved', '7',
  'and as of 13 hours before it, before its approval, it did not');
select is(pg_temp.mm(32) -> 'outcomes' -> 'sourcing',
  '{"approved": 1, "contacted": 1, "replied": 1, "interested": 1, "labelledByAi": 0, "labelledByMember": 1, "unlabelled": 0, "interestedByAi": 0, "interestedByMember": 1}'::jsonb,
  'Role Two''s candidate was interested by a Member');
select is(pg_temp.mm(33) -> 'outcomes' -> 'sourcing',
  '{"approved": 1, "contacted": 0, "replied": 0, "interested": 0, "labelledByAi": 0, "labelledByMember": 0, "unlabelled": 0, "interestedByAi": 0, "interestedByMember": 0}'::jsonb,
  'Role Three''s was only approved');
select is(pg_temp.mm(34) -> 'outcomes' -> 'sourcing' ->> 'approved', '0', 'Role Four has no approved candidate');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from private.candidacy_outcome_metric_rows(array[%L::uuid], %L, null) as outcome_row
    where outcome_row.replied and outcome_row.label_source is null$q$, pg_temp.tid(31), pg_temp.t(0)))::integer, 2,
  'two replied candidacies have no label source: the reply with no label and the one approved 125 days back');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from private.candidacy_outcome_metric_rows(array[%L::uuid], %L, null) as outcome_row
    where not outcome_row.replied and outcome_row.label_source is not null$q$, pg_temp.tid(31), pg_temp.t(0)))::integer, 0,
  'and no label source belongs to a candidacy that has not replied');

-- The replay helper answers one row, always, with a count and an AI cost part. Suite 355 holds its figures.
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.jsonb_build_object('rows', pg_catalog.count(*),
      'count', pg_catalog.max(replay.replay_count), 'charged', pg_catalog.max(replay.ai_charged),
      'known', pg_catalog.max(replay.ai_known), 'unknown', pg_catalog.max(replay.ai_unknown))
    from private.autonomous_sourcing_replay_spend_between(%L, null, %L) as replay)::text$q$,
    pg_temp.tid(31), pg_temp.t(0)))::jsonb,
  '{"rows": 1, "count": 0, "charged": 0, "known": 0, "unknown": 0}'::jsonb,
  'a Role with no replay gets one row of zeros');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
    from private.autonomous_sourcing_replay_spend_between(%L, %L, %L) as replay$q$,
    pg_catalog.gen_random_uuid(), pg_temp.t(100), pg_temp.t(0)))::integer,
  1, 'and answers it for a Role with nothing and for any range');

-- ---------------------------------------------------------------------------
-- Across Roles
-- ---------------------------------------------------------------------------

select is(pg_temp.mm(null) -> 'engine' -> 'cycles',
  pg_catalog.jsonb_build_object('count', 4, 'approved', 7, 'callsInFlight', 2,
    'exa', pg_temp.part(70000, 55000, 2), 'ai', pg_temp.part(165000, 115000, 2)),
  'across Roles the engine adds up the Roles with a cycle in the window: four cycles, seven approvals');
select is(pg_temp.mm(null) -> 'chat' -> 'comparability', 'null'::jsonb, 'across Roles there is no one comparability');
select is(pg_temp.mm(null) -> 'chat' -> 'roleCounts',
  '{"exa_only": 1, "partly_crustdata": 1, "crustdata_only": 1, "no_chat_runs": 0}'::jsonb,
  'the Roles are counted by comparability, and Role Four is not one of them');
select is(pg_temp.mm(null) -> 'chat' -> 'approved', '3'::jsonb,
  'the compared approvals are those on Exa runs: Role One''s two and Role Three''s one');
select is(pg_temp.mm(null) -> 'chat' -> 'search', '{"storedMicroUsd": 150000}'::jsonb,
  'and the search figure is the stored cost of the Exa runs of those Roles');
select is(pg_temp.mm(null) -> 'chat' -> 'conversation' -> 'includedRoles', '1'::jsonb,
  'the conversation is counted for the one Exa-only Role');
select is(pg_temp.mm(null) -> 'chat' -> 'conversation' -> 'approved', '2'::jsonb,
  'with that Role''s own approvals');
select is(pg_temp.mm(null) -> 'chat' -> 'approvedOnCrustdataRuns', '2'::jsonb,
  'and the Crustdata approvals of the two Roles that ran Crustdata are reported');
select is(pg_temp.mm(null) -> 'outcomes' -> 'sourcing',
  '{"approved": 9, "contacted": 6, "replied": 5, "interested": 3, "labelledByAi": 1, "labelledByMember": 3, "unlabelled": 1, "interestedByAi": 1, "interestedByMember": 2}'::jsonb,
  'the outcomes add up over the Roles');
select is((select pg_catalog.string_agg(role_row.value ->> 'roleId', ',' order by role_row.ordinality)
    from pg_catalog.jsonb_array_elements(pg_temp.mm(null) -> 'perRole') with ordinality as role_row(value, ordinality)),
  pg_temp.tid(31)::text || ',' || pg_temp.tid(32)::text || ',' || pg_temp.tid(33)::text,
  'the Roles are listed most approved first, then by identifier, and Role Four is not listed');
select is((select pg_catalog.jsonb_build_object(
      'cycles', pg_catalog.sum((role_row.value -> 'engine' -> 'cycles' ->> 'count')::integer),
      'approved', pg_catalog.sum((role_row.value -> 'engine' -> 'cycles' ->> 'approved')::integer),
      'exaCharged', pg_catalog.sum((role_row.value -> 'engine' -> 'cycles' -> 'exa' ->> 'chargedMicroUsd')::bigint),
      'search', pg_catalog.sum((role_row.value -> 'chat' -> 'search' ->> 'storedMicroUsd')::bigint),
      'chatApproved', pg_catalog.sum((role_row.value -> 'chat' ->> 'approved')::integer),
      'sourcingApproved', pg_catalog.sum((role_row.value -> 'outcomes' -> 'sourcing' ->> 'approved')::integer),
      'replied', pg_catalog.sum((role_row.value -> 'outcomes' -> 'sourcing' ->> 'replied')::integer))
    from pg_catalog.jsonb_array_elements(pg_temp.mm(null) -> 'perRole') as role_row(value)),
  pg_catalog.jsonb_build_object(
    'cycles', (pg_temp.mm(null) -> 'engine' -> 'cycles' ->> 'count')::integer,
    'approved', (pg_temp.mm(null) -> 'engine' -> 'cycles' ->> 'approved')::integer,
    'exaCharged', (pg_temp.mm(null) -> 'engine' -> 'cycles' -> 'exa' ->> 'chargedMicroUsd')::bigint,
    'search', (pg_temp.mm(null) -> 'chat' -> 'search' ->> 'storedMicroUsd')::bigint,
    'chatApproved', (pg_temp.mm(null) -> 'chat' ->> 'approved')::integer,
    'sourcingApproved', (pg_temp.mm(null) -> 'outcomes' -> 'sourcing' ->> 'approved')::integer,
    'replied', (pg_temp.mm(null) -> 'outcomes' -> 'sourcing' ->> 'replied')::integer),
  'the Roles'' rows add up to the totals');
select is(pg_temp.mm(null) -> 'perRole' -> 0 -> 'chat' ->> 'comparability', 'exa_only',
  'a Role''s own row carries its comparability');
select is(pg_temp.mm(null) -> 'perRole' -> 1 -> 'chat' -> 'roleCounts',
  '{"exa_only": 0, "partly_crustdata": 0, "crustdata_only": 1, "no_chat_runs": 0}'::jsonb,
  'and counts itself in one of the four');

-- ---------------------------------------------------------------------------
-- Privacy: counts, amounts, Role identifiers and codes only
-- ---------------------------------------------------------------------------

create function pg_temp.scrubbed(p_json jsonb) returns text language sql as $function$
  select pg_catalog.regexp_replace(p_json::text,
    pg_temp.tid(31)::text || '|' || pg_temp.tid(32)::text || '|' || pg_temp.tid(33)::text, '', 'g')
$function$;
grant execute on function pg_temp.scrubbed(jsonb) to public;
select is(pg_temp.scrubbed(pg_temp.mm(null)) ~
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', false,
  'the document across Roles holds no identifier but those of the three Roles');
select is(pg_temp.scrubbed(pg_temp.mm(31)) ~
    '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', false,
  'the document of one Role holds no identifier but the Role''s own');
select is(pg_temp.mm(null)::text ~* '(REPLYBODYMARKER|REPLYSUBJECTMARKER|RATIONALEMARKER|REASONMARKER|NOTEMARKER|Zephyr|example\.test|Outcome (Role|Alpha|Beta|Gamma|Epsilon)|Staff Engineer)',
  false, 'it holds no reply text, rationale, note, reason, name or title');
select is(pg_temp.mm(31)::text ~* '(REPLYBODYMARKER|REPLYSUBJECTMARKER|RATIONALEMARKER|REASONMARKER|NOTEMARKER|Zephyr|example\.test|Outcome (Role|Alpha|Beta|Gamma|Epsilon)|Staff Engineer)',
  false, 'nor does the document of one Role');
select is((select pg_catalog.count(*)::integer
    from pg_catalog.jsonb_path_query(pg_temp.mm(null), '$.** ? (@.type() == "string")') as leaf(value)
    where leaf.value #>> '{}' !~ '^(exa_only|partly_crustdata|crustdata_only|no_chat_runs)$'
      and leaf.value #>> '{}' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and leaf.value #>> '{}' !~ '^2026-'),
  0, 'every string in the document is a comparability code, a Role identifier or a timestamp');
select * from finish();
rollback;
