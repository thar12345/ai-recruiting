-- PRO-663. Replaying a learning prompt change on a time split. The request door splits a Role's decided
-- cycles in time, snapshots the decisions made before the test cycle began as the agent's training set,
-- selects the test cycle's decisions made after it, shows what asking would cost and refuses an accepted
-- maximum below it; the worker doors admit one learning attempt at a time, settle a crash once, keep the
-- agent's answer as the replay's own learnings only when the replay's snapshot supports every line, and let
-- PRO-662's batch door judge with them; the report door returns counts; and the learning spend reaches the
-- outcome metrics' replay line without moving any engine figure or the Role's real learnings.
--
-- A statement of this suite is one transaction, so every prompt version, Role, policy and replay it writes
-- is undone with it. The suite is the pgTAP session's non-superuser role, which switches to the table owner
-- for each fixture statement. Every time is relative to the start of the transaction, which is the
-- request's as-of time.
begin;
select plan(269);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
grant provena_release_operator to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000035601'),
  ('00000000-0000-4000-8000-000000035602');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000356' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The time p_hours before the start of the transaction.
create function pg_temp.t(p_hours integer) returns timestamptz language sql stable as $function$
  select pg_catalog.now() - p_hours * interval '1 hour'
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
-- A call as one runtime role, answered as the JSON of the one row it returns.
create function pg_temp.as_role(p_role text, p_sql text) returns jsonb language plpgsql
as $function$
declare result jsonb; caller text := current_user;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute 'select pg_catalog.to_jsonb(door) from (' || p_sql || ') as door' into result;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
create temporary table kept (k text primary key, v text) on commit drop;
grant all on kept to public;
create function pg_temp.keep(p_key text, p_value text) returns void language sql as $function$
  insert into kept (k, v) values (p_key, p_value) on conflict (k) do update set v = excluded.v
$function$;
create function pg_temp.kv(p_key text) returns text language sql as $function$
  select v from kept where k = p_key
$function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.as_role(text, text),
  pg_temp.keep(text, text), pg_temp.kv(text) to public;

-- The learning request door, answered as its row's JSON. The correlation id is always fresh.
create function pg_temp.req(p_prompt uuid, p_role uuid, p_cycle integer, p_max integer, p_cap bigint,
  p_accepted integer, p_key uuid, p_dry boolean, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default '00000000-0000-4000-8000-000000035601') returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_release_operator', pg_catalog.format(
    'select * from private.request_autonomous_sourcing_learning_replay(%L, %L, %L, %L, %L::integer, %L, %L::bigint, %L::integer, %L, %L, %L)',
    p_actor, p_auth, p_prompt, p_role, p_cycle, p_max, p_cap, p_accepted, p_key,
    pg_catalog.gen_random_uuid(), p_dry))
$function$;
-- A dry run of the usual limits for a Role: the answer's outcome and figures as one text.
create function pg_temp.dry(p_role uuid, p_cycle integer default null) returns jsonb language sql as $function$
  select pg_temp.req('a9000000-0000-4000-8000-000000000001', p_role, p_cycle, 100, 5000000, null,
    null, true)
$function$;
create function pg_temp.live(p_role uuid, p_key integer, p_accepted integer, p_cap bigint default 5000000,
  p_prompt uuid default 'a9000000-0000-4000-8000-000000000001', p_cycle integer default null)
returns jsonb language sql as $function$
  select pg_temp.req(p_prompt, p_role, p_cycle, 100, p_cap, p_accepted, pg_temp.tid(p_key), false)
$function$;
grant execute on function pg_temp.req(uuid, uuid, integer, integer, bigint, integer, uuid, boolean, uuid, uuid),
  pg_temp.dry(uuid, integer), pg_temp.live(uuid, integer, integer, bigint, uuid, integer) to public;

-- The worker doors, answered as JSON.
create function pg_temp.claim(p_replay uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.claim_autonomous_sourcing_judge_replay(%L)', p_replay))
$function$;
create function pg_temp.release(p_replay uuid, p_token uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.release_autonomous_sourcing_judge_replay(%L, %L)', p_replay, p_token))
$function$;
create function pg_temp.dead_letter(p_replay uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.dead_letter_autonomous_sourcing_judge_replay(%L)', p_replay))
$function$;
create function pg_temp.finalize(p_replay uuid, p_token uuid, p_stop text) returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.finalize_autonomous_sourcing_judge_replay(%L, %L, %L)', p_replay, p_token, p_stop))
$function$;
create function pg_temp.begin_learning(p_replay uuid, p_token uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.begin_autonomous_sourcing_judge_replay_learning(%L, %L)', p_replay, p_token))
$function$;
create function pg_temp.record_learning(p_replay uuid, p_run uuid, p_outcome text, p_error text,
  p_cost bigint, p_cost_status text) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.record_autonomous_sourcing_judge_replay_learning_attempt(%L, %L, %L, %L, 1000, 200, %L::bigint, %L)',
    p_replay, p_run, p_outcome, p_error, p_cost, p_cost_status))
$function$;
create function pg_temp.zero_counts() returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('droppedDismissed', 0, 'droppedDuplicate', 0,
    'droppedMixedOutcome', 0, 'droppedOverLimit', 0, 'droppedPersonalData', 0, 'droppedProtected', 0,
    'droppedUncited', 0, 'examplesFilled', 0, 'humanLinesScreenedOut', 0)
$function$;
create function pg_temp.complete_learning(p_replay uuid, p_token uuid, p_run uuid, p_answer jsonb,
  p_cost bigint, p_cost_status text, p_counts jsonb default null) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.complete_autonomous_sourcing_judge_replay_learning(%L, %L, %L, %L::jsonb, %L::jsonb, 1000, 200, %L::bigint, %L)',
    p_replay, p_token, p_run, p_answer,
    coalesce(p_counts, pg_temp.zero_counts()), p_cost, p_cost_status))
$function$;
create function pg_temp.begin_batch(p_replay uuid, p_token uuid, p_batch uuid) returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.begin_autonomous_sourcing_judge_replay_batch(%L, %L, %L)',
    p_replay, p_token, p_batch))
$function$;
create function pg_temp.report(p_replay uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_release_operator', pg_catalog.format(
    'select * from private.read_autonomous_sourcing_judge_replay_report(%L)', p_replay))
$function$;
-- An answer: lines as {text, decisions}, examples as numbers.
create function pg_temp.answer(p_lines jsonb, p_examples jsonb) returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('lines', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('basedOnLine', null,
        'decisions', entry -> 'decisions', 'text', entry -> 'text') order by position)
      from pg_catalog.jsonb_array_elements(p_lines) with ordinality as line(entry, position)), '[]'::jsonb),
    'examples', p_examples)
$function$;
create function pg_temp.line(p_text text, p_refs integer[]) returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('text', p_text, 'decisions', pg_catalog.to_jsonb(p_refs))
$function$;
grant execute on function pg_temp.claim(uuid), pg_temp.release(uuid, uuid), pg_temp.dead_letter(uuid),
  pg_temp.finalize(uuid, uuid, text), pg_temp.begin_learning(uuid, uuid),
  pg_temp.record_learning(uuid, uuid, text, text, bigint, text),
  pg_temp.complete_learning(uuid, uuid, uuid, jsonb, bigint, text, jsonb),
  pg_temp.begin_batch(uuid, uuid, uuid), pg_temp.report(uuid), pg_temp.zero_counts(),
  pg_temp.answer(jsonb, jsonb), pg_temp.line(text, integer[]) to public;

-- The outcome door, as the web runtime, for one Role or every Role.
create function pg_temp.m(p_role uuid, p_as_of timestamptz, p_days integer) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_web;
  select door.metrics_json into result
  from private.load_autonomous_sourcing_outcome_metrics(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035601', p_role, p_as_of, p_days) as door;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
grant execute on function pg_temp.m(uuid, timestamptz, integer) to public;

-- A fingerprint of what no replay may touch: the Role's real learnings (all eight tables and the pointer),
-- the engine's judgements, batches, decisions, candidacies, cycles, results and the judge and learning
-- capabilities' AI runs, and the prompt rows byte for byte.
create function pg_temp.learnings_state() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.concat_ws('|',
    (select pg_catalog.count(*)::text || pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(t)::text, ',' order by t.role_id)) from app.autonomous_sourcing_learnings as t),
    (select pg_catalog.count(*)::text || pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(t)::text, ',' order by t.id)) from app.autonomous_sourcing_learning_versions as t),
    (select pg_catalog.count(*)::text || pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(t)::text, ',' order by t.id)) from app.autonomous_sourcing_learning_lines as t),
    (select pg_catalog.count(*)::text || pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(t)::text, ',' order by t.line_id, t.decision_id)) from app.autonomous_sourcing_learning_line_decisions as t),
    (select pg_catalog.count(*)::text || pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(t)::text, ',' order by t.id)) from app.autonomous_sourcing_learning_examples as t),
    (select pg_catalog.count(*)::text || pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(t)::text, ',' order by t.id)) from app.autonomous_sourcing_learning_dismissals as t),
    (select pg_catalog.count(*)::text || pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(t)::text, ',' order by t.id)) from app.autonomous_sourcing_learning_runs as t),
    (select pg_catalog.count(*)::text || pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(t)::text, ',' order by t.run_id, t.ref_number)) from app.autonomous_sourcing_learning_run_decisions as t))$q$)
$function$;
create function pg_temp.product_state() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.concat_ws('|',
    (select pg_catalog.count(*) from app.autonomous_sourcing_judgements),
    (select pg_catalog.count(*) from app.autonomous_sourcing_judgement_batches),
    (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions),
    (select pg_catalog.count(*) from app.candidacies),
    (select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(c)::text, ',' order by c.id)) from app.autonomous_sourcing_cycles as c),
    (select pg_catalog.md5(pg_catalog.string_agg(id::text || status || lock_version::text, ',' order by id))
      from app.autonomous_sourcing_results),
    (select pg_catalog.count(*) from app.ai_runs where capability in ('autonomous_sourcing_judgement', 'autonomous_sourcing_learning')),
    private.autonomous_sourcing_month_spend_micro_usd('00000000-0000-4000-8000-000003563101'))$q$)
$function$;
create function pg_temp.prompt_state() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(prompt_row)::text, ',' order by prompt_row.id))
    from app.ai_prompt_versions as prompt_row$q$)
$function$;
grant execute on function pg_temp.learnings_state(), pg_temp.product_state(), pg_temp.prompt_state() to public;

-- ---------------------------------------------------------------------------
-- Fixture builders
-- ---------------------------------------------------------------------------

-- A Role of a Company with an approved Role Brain holding two must-haves, one target company and the
-- persona its searches need. Role n has the Role id 3100 + n, its Brain 3200 + n and its version 3300 + n.
create function pg_temp.mk_role(p_n integer, p_company integer, p_title text) returns void language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(3100 + p_n), pg_temp.tid(p_company), p_title, 'active', 'America/Toronto',
    pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (pg_temp.tid(3200 + p_n), pg_temp.tid(3100 + p_n));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
  values (pg_temp.tid(3300 + p_n), pg_temp.tid(3200 + p_n), 1, 'human_edit', 1,
    'learning-replay-v1-' || p_n::text, '{}'::jsonb, pg_temp.tid(11));
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind, created_by_member_id) values
    (pg_temp.tid(3300 + p_n), 'must_have:1', 'must_have', 'Runs payment systems', 0,
      'human_authored', pg_temp.tid(11)),
    (pg_temp.tid(3300 + p_n), 'must_have:2', 'must_have', 'Has led engineers', 1,
      'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = pg_temp.tid(3300 + p_n),
    latest_approved_version_id = pg_temp.tid(3300 + p_n) where id = pg_temp.tid(3200 + p_n);
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider, provider_company_id,
    name, domain, source_group, status, rank, source_text, source_key,
    mentioned_in_role_brain_version_id, added_by_member_id)
  values (pg_temp.tid(3400 + p_n), pg_temp.tid(3100 + p_n), 'exa', 'exa-' || p_n::text,
    'Learning Replay Target ' || p_n::text, 'target-' || p_n::text || '.example.test', 'mentioned',
    'queued', p_n, 'Learning Replay Target ' || p_n::text, pg_catalog.repeat('b', 64),
    pg_temp.tid(3300 + p_n), null);
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  values (pg_temp.tid(3500 + p_n), pg_temp.tid(3100 + p_n), pg_temp.tid(3400 + p_n), 1, 'human_edit', 1,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(3400 + p_n),
        'providerCompanyId', 'exa-' || p_n::text),
      'employment', 'current',
      'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
      'minTenureMonths', 12,
      'education', null,
      'sourceGroup', 'mentioned',
      'rationale', 'Senior engineers who run payment systems at scale.'),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11), pg_temp.tid(3300 + p_n));
end
$function$;

-- Cycle k of Role n, created p_created hours before the start of the transaction, under a policy version, a
-- judge prompt and a learnings version, with the search its results come from.
create function pg_temp.mk_cycle(p_n integer, p_k integer, p_created integer,
  p_policy uuid default 'a5000000-0000-4000-8000-000000000001',
  p_judge uuid default 'a7000000-0000-4000-8000-000000000001',
  p_learnings uuid default null) returns void language plpgsql as $function$
declare cycle_ref uuid := pg_temp.tid(5000 + 10 * p_n + p_k);
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (pg_temp.tid(6000 + 10 * p_n + p_k), 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    cycle_ref, 'succeeded', 1, 'learning-replay-cycle-' || p_n::text || '-' || p_k::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_temp.t(p_created));
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, learnings_version_id, job_run_id,
    judgement_prompt_version_id, queued_count, judged_count, created_at, started_at, completed_at,
    reject_sample_drawn_at)
  values (cycle_ref, pg_temp.tid(3100 + p_n), p_k, 'completed', 'manual', p_policy,
    pg_temp.tid(3300 + p_n), p_learnings, pg_temp.tid(6000 + 10 * p_n + p_k), p_judge, 1, 1,
    pg_temp.t(p_created), pg_temp.t(p_created), pg_temp.t(p_created - 1), pg_temp.t(p_created - 1));
  insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id,
    persona_version_id) values (pg_temp.tid(5200 + 10 * p_n + p_k), pg_temp.tid(3100 + p_n), cycle_ref,
    pg_temp.tid(3400 + p_n), pg_temp.tid(3500 + p_n));
end
$function$;

-- A person found by cycle k of Role n and judged p_verdict by that cycle p_judged hours before the start of
-- the transaction. The judgement carries a reason and an evidence quote that no replay row may ever hold.
create function pg_temp.mk_result(p_result integer, p_n integer, p_k integer, p_verdict text,
  p_sample boolean, p_judged integer, p_learnings uuid default null) returns void language plpgsql
as $function$
declare
  readings jsonb;
  cycle_ref uuid := pg_temp.tid(5000 + 10 * p_n + p_k);
begin
  readings := case p_verdict
    when 'strong' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'EVIDENCEMARKER Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'EVIDENCEMARKER Led card payment systems.'))
    when 'maybe' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'EVIDENCEMARKER Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
        'reading', 'not_met', 'evidence', 'EVIDENCEMARKER Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null)) end;
  insert into app.people (id, full_name) values (pg_temp.tid(1000 + p_result), 'Zephyr Quillfeather ' || p_result::text);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum, observed_at)
  values (pg_temp.tid(1500 + p_result), pg_temp.tid(1000 + p_result), 5,
    'Zephyr Quillfeather ' || p_result::text, null, null, null,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'PROFILEMARKER Led card payment systems.'),
    'learning-replay-' || p_result::text, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status, reject_sample, created_at, updated_at)
  values (pg_temp.tid(2000 + p_result), pg_temp.tid(3100 + p_n), pg_temp.tid(1000 + p_result),
    pg_temp.tid(1500 + p_result), cycle_ref, pg_temp.tid(5200 + 10 * p_n + p_k),
    pg_temp.tid(3400 + p_n), case p_verdict when 'no' then 'hidden' else 'queued' end,
    p_sample, pg_temp.t(p_judged), pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, status,
    result_ids, attempt_count, settled_at)
  values (pg_temp.tid(3000 + p_result), pg_temp.tid(3100 + p_n), cycle_ref, p_result, 'persisted',
    array[pg_temp.tid(2000 + p_result)], 1, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id, attempt,
    status, verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason,
    prompt_version_id, role_brain_version_id, learnings_version_id, profile_snapshot_id,
    projection_version, created_at)
  values (pg_temp.tid(4000 + p_result), pg_temp.tid(3100 + p_n), pg_temp.tid(2000 + p_result), cycle_ref,
    pg_temp.tid(3000 + p_result), 1, 'judged', p_verdict, p_verdict, readings, '[]'::jsonb,
    'REASONMARKER the profile fits the role.', 'a7000000-0000-4000-8000-000000000001',
    pg_temp.tid(3300 + p_n), p_learnings, pg_temp.tid(1500 + p_result), 1, pg_temp.t(p_judged));
end
$function$;

-- A Member's decision on a result at p_at hours before the start of the transaction. An approval opens the
-- candidacy the table requires. p_replaces is the number of the decision it supersedes, or null. The
-- decision numbers 1 to 499 are first decisions and 500 and up replace one.
create function pg_temp.decide(p_result integer, p_decision_n integer, p_decision text, p_at integer,
  p_replaces integer default null) returns void language plpgsql as $function$
declare
  candidacy_ref uuid;
  result_row app.autonomous_sourcing_results%rowtype;
  judgement_row app.autonomous_sourcing_judgements%rowtype;
begin
  select * into result_row from app.autonomous_sourcing_results where id = pg_temp.tid(2000 + p_result);
  select * into judgement_row from app.autonomous_sourcing_judgements where id = pg_temp.tid(4000 + p_result);
  if p_decision = 'approved' then
    select opened.candidacy_id into candidacy_ref from private.open_candidacy(
      result_row.role_id, result_row.person_id, 'system', null, null, null, null,
      'learning-replay-fixture', null, pg_temp.t(p_at), null, null) as opened;
  end if;
  insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id, cycle_id,
    decision, quick_picks, note, judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
    decided_by_member_id, decided_at, judgement_id)
  values (pg_temp.tid(7000 + p_decision_n), result_row.role_id, result_row.id, result_row.person_id,
    judgement_row.cycle_id, p_decision,
    case p_decision when 'rejected' then array['wrong_level'] else array['great_fit'] end,
    'NOTEMARKER ' || p_decision || ' ' || p_decision_n::text,
    judgement_row.verdict, result_row.reject_sample,
    case when p_replaces is not null then pg_temp.tid(7000 + p_replaces) end, candidacy_ref,
    pg_temp.tid(11), pg_temp.t(p_at), judgement_row.id);
  update app.autonomous_sourcing_results set status = p_decision where id = result_row.id;
end
$function$;

-- A small world for a Role: a training cycle (number 1, created p_k_created hours ago) and a test cycle
-- (number 2, created p_e_created hours ago), each with one judged result decided p_k_decided and
-- p_e_decided hours ago. Results p_first and p_first + 1; decisions use the same numbers.
create function pg_temp.mk_world(p_n integer, p_company integer, p_first integer, p_k_created integer,
  p_e_created integer, p_k_decided integer, p_e_decided integer,
  p_e_learnings uuid default null, p_e_judge uuid default 'a7000000-0000-4000-8000-000000000001')
returns void language plpgsql as $function$
begin
  perform pg_temp.mk_role(p_n, p_company, 'Learning Replay Role ' || p_n::text);
  perform pg_temp.mk_cycle(p_n, 1, p_k_created);
  perform pg_temp.mk_cycle(p_n, 2, p_e_created, 'a5000000-0000-4000-8000-000000000001', p_e_judge,
    p_e_learnings);
  perform pg_temp.mk_result(p_first, p_n, 1, 'strong', false, p_k_created - 10);
  perform pg_temp.mk_result(p_first + 1, p_n, 2, 'maybe', false, p_e_created - 10, null);
  perform pg_temp.decide(p_first, p_first, 'approved', p_k_decided);
  perform pg_temp.decide(p_first + 1, p_first + 1, 'rejected', p_e_decided);
end
$function$;
grant execute on function pg_temp.mk_role(integer, integer, text),
  pg_temp.mk_cycle(integer, integer, integer, uuid, uuid, uuid),
  pg_temp.mk_result(integer, integer, integer, text, boolean, integer, uuid),
  pg_temp.decide(integer, integer, text, integer, integer),
  pg_temp.mk_world(integer, integer, integer, integer, integer, integer, integer, uuid, uuid) to public;

-- ---------------------------------------------------------------------------
-- Fixture: Roles of Companies with different training-use policies, their cycles, results and decisions
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000035601',
   'learning-replay-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000035602',
   'learning-replay-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Learning Allowed', 'learning-allowed', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Learning No Policy', 'learning-no-policy', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Learning Opt In 700', 'learning-opt-in-700', pg_temp.tid(11)),
  (pg_temp.tid(24), 'Learning Opt In 380', 'learning-opt-in-380', pg_temp.tid(11)),
  (pg_temp.tid(25), 'Learning Withdraws', 'learning-withdraws', pg_temp.tid(11));
-- Company 21 and 25 allowed long ago. Company 22 has no policy. Company 23 allowed training use from 700
-- hours before the request and Company 24 from 380 hours before it.
insert into app.company_data_use_policies (company_id, training_use, basis_code, effective_from,
  recorded_by_member_id, recorded_at) values
  (pg_temp.tid(21), 'allowed', 'onboarding_clause', pg_temp.t(5000), pg_temp.tid(11), pg_temp.t(5000)),
  (pg_temp.tid(25), 'allowed', 'onboarding_clause', pg_temp.t(5000), pg_temp.tid(11), pg_temp.t(5000)),
  (pg_temp.tid(23), 'allowed', 'onboarding_clause', pg_temp.t(700), pg_temp.tid(11), pg_temp.t(700)),
  (pg_temp.tid(24), 'allowed', 'onboarding_clause', pg_temp.t(380), pg_temp.tid(11), pg_temp.t(380));

-- Role A (n = 1): four cycles. Cycle 1 is decided, cycle 2 showed nothing, cycle 3 is decided and pins
-- the Role's learnings version 2 (its base), cycle 4 is decided for half of what it showed.
-- The Role's learnings: version 1 holds a line a Member then dismissed, version 2 two human lines around
-- an agent line, version 3, written 400 hours before the request and so after cycle 3 began, one more human
-- line and a dismissal of the agent line.
select pg_temp.mk_role(1, 21, 'Learning Replay Role A');
insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
  policy_version_id, created_by_member_id, line_count, created_at) values
  (pg_temp.tid(8080), pg_temp.tid(3101), 1, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
    pg_temp.tid(11), 1, pg_temp.t(700)),
  (pg_temp.tid(8081), pg_temp.tid(3101), 2, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
    pg_temp.tid(11), 3, pg_temp.t(600)),
  (pg_temp.tid(8082), pg_temp.tid(3101), 3, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
    pg_temp.tid(11), 3, pg_temp.t(400));
insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id, ordinal,
  stable_key, display_text, origin_kind, created_by_member_id) values
  (pg_temp.tid(8100), pg_temp.tid(3101), pg_temp.tid(8080), 0, 'agent:0', 'Dismissed phrase', 'agent', null),
  (pg_temp.tid(8110), pg_temp.tid(3101), pg_temp.tid(8081), 0, 'human:1',
    'Prefer people who have run payments', 'human', pg_temp.tid(11)),
  (pg_temp.tid(8111), pg_temp.tid(3101), pg_temp.tid(8081), 1, 'agent:1',
    'Old agent lesson about agencies', 'agent', null),
  (pg_temp.tid(8112), pg_temp.tid(3101), pg_temp.tid(8081), 2, 'human:2',
    'Staff level beats years of experience', 'human', pg_temp.tid(11)),
  (pg_temp.tid(8120), pg_temp.tid(3101), pg_temp.tid(8082), 0, 'human:1',
    'Prefer people who have run payments', 'human', pg_temp.tid(11)),
  (pg_temp.tid(8121), pg_temp.tid(3101), pg_temp.tid(8082), 1, 'human:2',
    'Staff level beats years of experience', 'human', pg_temp.tid(11)),
  (pg_temp.tid(8122), pg_temp.tid(3101), pg_temp.tid(8082), 2, 'human:3',
    'Late human line', 'human', pg_temp.tid(11));
insert into app.autonomous_sourcing_learning_dismissals (role_id, learnings_version_id, line_id,
  stable_key, dismissed_by_member_id, created_at) values
  (pg_temp.tid(3101), pg_temp.tid(8081), pg_temp.tid(8100), 'agent:0', pg_temp.tid(11), pg_temp.t(600)),
  (pg_temp.tid(3101), pg_temp.tid(8082), pg_temp.tid(8111), 'agent:1', pg_temp.tid(11), pg_temp.t(400));
insert into app.autonomous_sourcing_learnings (role_id, current_version_id, lock_version)
values (pg_temp.tid(3101), pg_temp.tid(8082), 3);

select pg_temp.mk_cycle(1, 1, 900);
select pg_temp.mk_cycle(1, 2, 700);
select pg_temp.mk_cycle(1, 3, 500, 'a5000000-0000-4000-8000-000000000001',
  'a7000000-0000-4000-8000-000000000001', pg_temp.tid(8081));
select pg_temp.mk_cycle(1, 4, 200);
-- Cycle 1: six results. Result 1 was approved and rejected 450 hours before the request, after cycle 3
-- began; result 2 was approved and rejected 850 hours before, before it; result 6 was first decided after it.
select pg_temp.mk_result(1, 1, 1, 'strong', false, 890);
select pg_temp.mk_result(2, 1, 1, 'maybe', false, 890);
select pg_temp.mk_result(3, 1, 1, 'strong', false, 890);
select pg_temp.mk_result(4, 1, 1, 'no', true, 890);
select pg_temp.mk_result(5, 1, 1, 'maybe', false, 890);
select pg_temp.mk_result(6, 1, 1, 'strong', false, 890);
select pg_temp.decide(1, 1, 'approved', 880);
select pg_temp.decide(1, 501, 'rejected', 450, 1);
select pg_temp.decide(2, 2, 'approved', 878);
select pg_temp.decide(2, 502, 'rejected', 850, 2);
select pg_temp.decide(3, 3, 'rejected', 870);
select pg_temp.decide(4, 4, 'approved', 860);
select pg_temp.decide(5, 5, 'rejected', 865);
select pg_temp.decide(6, 6, 'approved', 450);
-- Cycle 3: ten results judged with version 2. Result 20 was decided 520 hours before the request, before the
-- cycle began, which only a crafted row can be.
select pg_temp.mk_result(11, 1, 3, 'strong', false, 490, pg_temp.tid(8081));
select pg_temp.mk_result(12, 1, 3, 'maybe', false, 490, pg_temp.tid(8081));
select pg_temp.mk_result(13, 1, 3, 'strong', false, 490, pg_temp.tid(8081));
select pg_temp.mk_result(14, 1, 3, 'maybe', false, 490, pg_temp.tid(8081));
select pg_temp.mk_result(15, 1, 3, 'no', true, 490, pg_temp.tid(8081));
select pg_temp.mk_result(16, 1, 3, 'strong', false, 490, pg_temp.tid(8081));
select pg_temp.mk_result(17, 1, 3, 'maybe', false, 490, pg_temp.tid(8081));
select pg_temp.mk_result(18, 1, 3, 'strong', false, 490, pg_temp.tid(8081));
select pg_temp.mk_result(19, 1, 3, 'maybe', false, 490, pg_temp.tid(8081));
select pg_temp.mk_result(20, 1, 3, 'maybe', false, 490, pg_temp.tid(8081));
select pg_temp.decide(11, 11, 'approved', 300);
select pg_temp.decide(12, 12, 'rejected', 299);
select pg_temp.decide(13, 13, 'rejected', 298);
select pg_temp.decide(14, 14, 'approved', 297);
select pg_temp.decide(15, 15, 'rejected', 296);
select pg_temp.decide(16, 16, 'approved', 295);
select pg_temp.decide(17, 17, 'rejected', 294);
select pg_temp.decide(18, 18, 'approved', 293);
select pg_temp.decide(19, 19, 'rejected', 292);
select pg_temp.decide(20, 20, 'rejected', 520);
-- Cycle 4: four shown results, two decided.
select pg_temp.mk_result(21, 1, 4, 'strong', false, 190);
select pg_temp.mk_result(22, 1, 4, 'strong', false, 190);
select pg_temp.mk_result(23, 1, 4, 'strong', false, 190);
select pg_temp.mk_result(24, 1, 4, 'strong', false, 190);
select pg_temp.decide(21, 21, 'approved', 100);
select pg_temp.decide(22, 22, 'rejected', 99);
-- Two rows the real learnings keep for the untouched check: a citation and an example.
insert into app.autonomous_sourcing_learning_line_decisions (line_id, role_id, decision_id)
values (pg_temp.tid(8111), pg_temp.tid(3101), pg_temp.tid(7003));
insert into app.autonomous_sourcing_learning_examples (role_id, learnings_version_id, decision_id, kind,
  ordinal) values (pg_temp.tid(3101), pg_temp.tid(8081), pg_temp.tid(7001), 'approval', 0);

-- Role B (n = 2): one decided cycle and a second at nothing decided. Role C (n = 3): one cycle at nothing
-- decided.
select pg_temp.mk_role(2, 21, 'Learning Replay Role B');
select pg_temp.mk_cycle(2, 1, 900);
select pg_temp.mk_cycle(2, 2, 500);
select pg_temp.mk_result(30, 2, 1, 'strong', false, 890);
select pg_temp.mk_result(31, 2, 2, 'strong', false, 490);
select pg_temp.decide(30, 30, 'approved', 880);
select pg_temp.mk_role(3, 21, 'Learning Replay Role C');
select pg_temp.mk_cycle(3, 1, 900);
select pg_temp.mk_result(32, 3, 1, 'strong', false, 890);

-- Role D (n = 4): a Company with no policy, so nothing is allowed. Role E (n = 5): Company 23 allowed
-- training use from 700 hours before the request; its first decision is older, its second newer.
select pg_temp.mk_world(4, 22, 33, 900, 500, 880, 300);
select pg_temp.mk_role(5, 23, 'Learning Replay Role E');
select pg_temp.mk_cycle(5, 1, 900);
select pg_temp.mk_cycle(5, 2, 600);
select pg_temp.mk_result(72, 5, 1, 'strong', false, 890);
select pg_temp.mk_result(73, 5, 1, 'strong', false, 890);
select pg_temp.mk_result(74, 5, 2, 'maybe', false, 590);
select pg_temp.decide(72, 72, 'approved', 800);
select pg_temp.decide(73, 73, 'rejected', 650);
select pg_temp.decide(74, 74, 'rejected', 300);
-- Role F (n = 6): Company 24 allowed training use from 380 hours before the request, after every
-- training decision and before the scored one.
select pg_temp.mk_world(6, 24, 37, 600, 400, 560, 350);

-- Role G (n = 7): the test cycle pinned no learnings; a version was written 650 hours before the request
-- (before the cut-off) and another 300 hours before (after it). Role H (n = 8): no learnings at all.
select pg_temp.mk_world(7, 21, 39, 900, 500, 880, 300);
insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
  policy_version_id, created_by_member_id, line_count, created_at) values
  (pg_temp.tid(8171), pg_temp.tid(3107), 1, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
    pg_temp.tid(11), 1, pg_temp.t(650)),
  (pg_temp.tid(8172), pg_temp.tid(3107), 2, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
    pg_temp.tid(11), 2, pg_temp.t(300));
insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id, ordinal,
  stable_key, display_text, origin_kind, created_by_member_id) values
  (pg_temp.tid(8180), pg_temp.tid(3107), pg_temp.tid(8171), 0, 'human:1', 'G human line', 'human', pg_temp.tid(11)),
  (pg_temp.tid(8181), pg_temp.tid(3107), pg_temp.tid(8172), 0, 'human:1', 'G human line', 'human', pg_temp.tid(11)),
  (pg_temp.tid(8182), pg_temp.tid(3107), pg_temp.tid(8172), 1, 'human:2', 'G later human line', 'human', pg_temp.tid(11));
insert into app.autonomous_sourcing_learnings (role_id, current_version_id, lock_version)
values (pg_temp.tid(3107), pg_temp.tid(8172), 2);
select pg_temp.mk_world(8, 21, 41, 900, 500, 880, 300);

-- A second judge prompt row that is retired, for Role J (n = 9) whose test cycle pinned it.
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort, created_at, activated_at, retired_at)
select pg_temp.tid(64), prompt_row.capability, 3, prompt_row.provider, prompt_row.model_default,
  'learning replay fixture retired judge template', prompt_row.output_schema_json, prompt_row.schema_hash,
  prompt_row.reasoning_effort, pg_catalog.now() - interval '10 days',
  pg_catalog.now() - interval '3 days', pg_catalog.now() - interval '2 days'
from app.ai_prompt_versions as prompt_row
where prompt_row.id = 'a7000000-0000-4000-8000-000000000001';
select pg_temp.mk_world(9, 21, 43, 900, 500, 880, 300, null, pg_temp.tid(64));

-- Learning prompt rows, numbered above the persona-aware version the migrations seed: an inactive candidate, a
-- retired one, one with another output schema.
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort)
select pg_temp.tid(61), prompt_row.capability, 12, prompt_row.provider, prompt_row.model_default,
  'learning replay fixture candidate template', prompt_row.output_schema_json, prompt_row.schema_hash,
  prompt_row.reasoning_effort
from app.ai_prompt_versions as prompt_row
where prompt_row.id = 'a9000000-0000-4000-8000-000000000001';
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort, created_at, activated_at, retired_at)
select pg_temp.tid(62), prompt_row.capability, 13, prompt_row.provider, prompt_row.model_default,
  'learning replay fixture retired template', prompt_row.output_schema_json, prompt_row.schema_hash,
  prompt_row.reasoning_effort, pg_catalog.now() - interval '10 days',
  pg_catalog.now() - interval '3 days', pg_catalog.now() - interval '2 days'
from app.ai_prompt_versions as prompt_row
where prompt_row.id = 'a9000000-0000-4000-8000-000000000001';
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort)
select pg_temp.tid(63), prompt_row.capability, 14, prompt_row.provider, prompt_row.model_default,
  'learning replay fixture other schema template',
  prompt_row.output_schema_json || '{"x": 1}'::jsonb,
  pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    (prompt_row.output_schema_json || '{"x": 1}'::jsonb)::text, 'UTF8'), 'sha256'), 'hex'),
  prompt_row.reasoning_effort
from app.ai_prompt_versions as prompt_row
where prompt_row.id = 'a9000000-0000-4000-8000-000000000001';

-- Role S (n = 11): the Role the whole worker flow runs on. Four training decisions in cycle 1, three scored
-- ones in cycle 2, and a base version of two human lines. Roles K (n = 13) and L (n = 14) for the consent
-- and cost cap cases.
select pg_temp.mk_role(11, 21, 'Learning Replay Role S');
insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
  policy_version_id, created_by_member_id, line_count, created_at) values
  (pg_temp.tid(8131), pg_temp.tid(3111), 1, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
    pg_temp.tid(11), 2, pg_temp.t(650));
insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id, ordinal,
  stable_key, display_text, origin_kind, created_by_member_id) values
  (pg_temp.tid(8140), pg_temp.tid(3111), pg_temp.tid(8131), 0, 'human:1', 'S first human line', 'human', pg_temp.tid(11)),
  (pg_temp.tid(8141), pg_temp.tid(3111), pg_temp.tid(8131), 1, 'human:2', 'S second human line', 'human', pg_temp.tid(11));
insert into app.autonomous_sourcing_learnings (role_id, current_version_id, lock_version)
values (pg_temp.tid(3111), pg_temp.tid(8131), 1);
select pg_temp.mk_cycle(11, 1, 900);
select pg_temp.mk_cycle(11, 2, 500, 'a5000000-0000-4000-8000-000000000001',
  'a7000000-0000-4000-8000-000000000001', pg_temp.tid(8131));
select pg_temp.mk_result(55, 11, 1, 'strong', false, 890);
select pg_temp.mk_result(56, 11, 1, 'maybe', false, 890);
select pg_temp.mk_result(57, 11, 1, 'maybe', false, 890);
select pg_temp.mk_result(58, 11, 1, 'strong', false, 890);
select pg_temp.decide(55, 55, 'rejected', 870);
select pg_temp.decide(56, 56, 'rejected', 871);
select pg_temp.decide(57, 57, 'rejected', 872);
select pg_temp.decide(58, 58, 'approved', 873);
select pg_temp.mk_result(59, 11, 2, 'strong', false, 490, pg_temp.tid(8131));
select pg_temp.mk_result(60, 11, 2, 'maybe', false, 490, pg_temp.tid(8131));
select pg_temp.mk_result(61, 11, 2, 'no', true, 490, pg_temp.tid(8131));
select pg_temp.decide(59, 59, 'approved', 300);
select pg_temp.decide(60, 60, 'rejected', 299);
select pg_temp.decide(61, 61, 'rejected', 298);
select pg_temp.mk_world(13, 25, 67, 900, 500, 880, 300);
select pg_temp.mk_world(14, 21, 69, 900, 500, 880, 300);

-- Role X (n = 12): the parity Role. Cycle 1 and four decisions now; its test cycle comes after the real
-- learning agent's door has read the Role.
select pg_temp.mk_role(12, 21, 'Learning Replay Role X');
insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
  policy_version_id, created_by_member_id, line_count, created_at) values
  (pg_temp.tid(8150), pg_temp.tid(3112), 1, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
    pg_temp.tid(11), 1, pg_temp.t(960)),
  (pg_temp.tid(8151), pg_temp.tid(3112), 2, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
    pg_temp.tid(11), 2, pg_temp.t(950));
insert into app.autonomous_sourcing_learning_lines (id, role_id, learnings_version_id, ordinal,
  stable_key, display_text, origin_kind, created_by_member_id) values
  (pg_temp.tid(8160), pg_temp.tid(3112), pg_temp.tid(8150), 0, 'agent:0', 'X dismissed phrase', 'agent', null),
  (pg_temp.tid(8161), pg_temp.tid(3112), pg_temp.tid(8151), 0, 'human:1', 'X first human line', 'human', pg_temp.tid(11)),
  (pg_temp.tid(8162), pg_temp.tid(3112), pg_temp.tid(8151), 1, 'human:2', 'X second human line', 'human', pg_temp.tid(11));
insert into app.autonomous_sourcing_learning_dismissals (role_id, learnings_version_id, line_id,
  stable_key, dismissed_by_member_id, created_at)
values (pg_temp.tid(3112), pg_temp.tid(8151), pg_temp.tid(8160), 'agent:0', pg_temp.tid(11), pg_temp.t(950));
insert into app.autonomous_sourcing_learnings (role_id, current_version_id, lock_version)
values (pg_temp.tid(3112), pg_temp.tid(8151), 2);
select pg_temp.mk_cycle(12, 1, 900);
select pg_temp.mk_result(62, 12, 1, 'strong', false, 890);
select pg_temp.mk_result(63, 12, 1, 'maybe', false, 890);
select pg_temp.mk_result(64, 12, 1, 'strong', false, 890);
select pg_temp.mk_result(65, 12, 1, 'no', true, 890);
select pg_temp.decide(62, 62, 'approved', 880);
select pg_temp.decide(63, 63, 'rejected', 879);
select pg_temp.decide(64, 64, 'rejected', 878);
select pg_temp.decide(65, 65, 'approved', 877);
insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
  enabled_changed_at) values (pg_temp.tid(3112), true, pg_temp.tid(11), pg_catalog.now());
reset role;

-- ---------------------------------------------------------------------------
-- The real learning agent's context for Role X, read before the Role has a test cycle
-- ---------------------------------------------------------------------------

-- PRO-647's begin door reads the Role's current decisions, its learnings pointer and its approved Role Brain
-- now. Role X has four decisions, all before the test cycle the replay below will use, so the two doors read
-- the same inputs, and the replay's context must be the door's own context.
set local role provena_migrator;
insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id)
values (pg_temp.tid(9201), 'autonomous_sourcing_learning_run', pg_temp.tid(9202),
  'provena/autonomous-sourcing-learnings.update.requested.v1',
  pg_catalog.jsonb_build_object('schemaVersion', 1, 'recordId', pg_temp.tid(9202)), 1,
  'learning-replay-fixture-run', pg_catalog.gen_random_uuid());
insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
  idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
values (pg_temp.tid(9203), 'update-autonomous-sourcing-learnings-v1', 'bulk',
  'autonomous_sourcing_learning_run', pg_temp.tid(9202), 'pending', 1, 'learning-replay-fixture-run',
  '{}'::jsonb, pg_catalog.gen_random_uuid(), pg_temp.tid(9201));
insert into app.autonomous_sourcing_learning_runs (id, role_id, job_run_id, trigger_kind)
values (pg_temp.tid(9202), pg_temp.tid(3112), pg_temp.tid(9203), 'decision_batch');
reset role;
select pg_temp.keep('real.claim', pg_temp.as_role('provena_worker', pg_catalog.format(
  'select * from private.claim_autonomous_sourcing_learning_run(%L)', pg_temp.tid(9202)))::text);
select pg_temp.keep('real.begin', pg_temp.as_role('provena_worker', pg_catalog.format(
  'select * from private.begin_autonomous_sourcing_learning_attempt(%L, %L)', pg_temp.tid(9202),
  (pg_temp.kv('real.claim')::jsonb ->> 'claim_token')::uuid))::text);
select is(pg_temp.kv('real.begin')::jsonb ->> 'outcome', 'admitted',
  'the real learning agent''s door admits an attempt for Role X');

-- Role X's test cycle, created after the four decisions and before its own, and the policy versions Role P
-- needs. The real door read the policy now in force, version 1, before the others existed.
set local role provena_migrator;
select pg_temp.mk_cycle(12, 2, 500, 'a5000000-0000-4000-8000-000000000001',
  'a7000000-0000-4000-8000-000000000001', pg_temp.tid(8151));
select pg_temp.mk_result(66, 12, 2, 'maybe', false, 490, pg_temp.tid(8151));
select pg_temp.decide(66, 66, 'rejected', 300);

insert into app.autonomous_sourcing_policy_versions (id, version_number, origin, cycle_cap_micro_usd,
  monthly_role_cap_micro_usd, profiles_per_company, companies_per_cycle, cycle_decided_percent,
  learning_lines_max, learning_examples_max, learning_decisions_max) values
  (pg_temp.tid(91), 2, 'migration', 75000000, 500000000, 50, 15, 50, 7, 4, 10),
  (pg_temp.tid(92), 3, 'migration', 75000000, 500000000, 50, 15, 51, 9, 5, 10);
-- Role P (n = 10): cycle 1 under version 1, cycle 2 under version 2 (50 percent), cycle 3 under version 3
-- (51 percent), cycle 4 under version 1 (80 percent). Cycles 2, 3 and 4 each showed two results and
-- decided one: half.
select pg_temp.mk_role(10, 21, 'Learning Replay Role P');
select pg_temp.mk_cycle(10, 1, 900);
select pg_temp.mk_cycle(10, 2, 500, pg_temp.tid(91));
select pg_temp.mk_cycle(10, 3, 400, pg_temp.tid(92));
select pg_temp.mk_cycle(10, 4, 300);
select pg_temp.mk_result(80, 10, 1, 'strong', false, 890);
select pg_temp.mk_result(81, 10, 1, 'maybe', false, 890);
select pg_temp.mk_result(82, 10, 2, 'strong', false, 490);
select pg_temp.mk_result(83, 10, 2, 'strong', false, 490);
select pg_temp.mk_result(84, 10, 3, 'strong', false, 390);
select pg_temp.mk_result(85, 10, 3, 'strong', false, 390);
select pg_temp.mk_result(86, 10, 4, 'strong', false, 290);
select pg_temp.mk_result(87, 10, 4, 'strong', false, 290);
select pg_temp.decide(80, 80, 'approved', 880);
select pg_temp.decide(81, 81, 'rejected', 879);
select pg_temp.decide(82, 82, 'approved', 450);
select pg_temp.decide(84, 84, 'approved', 350);
select pg_temp.decide(86, 86, 'approved', 250);
reset role;

-- The prompt rows and the real learnings, as they are before any replay.
select pg_temp.keep('prompts0', pg_temp.prompt_state());
select pg_temp.keep('learnings0', pg_temp.learnings_state());
select pg_temp.keep('product0', pg_temp.product_state());

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select is(pg_temp.q($q$select string_agg(attribute_row.attname, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_replay_training_decisions'::pg_catalog.regclass
    and attribute_row.attnum > 0 and not attribute_row.attisdropped$q$),
  'replay_id,role_id,ref_number,decision_id,result_id,decision,judge_verdict,kind,decided_at,cutoff_at',
  'the training snapshot has exactly these columns, and no column that could hold a note or a name');
select is(pg_temp.q($q$select string_agg(attribute_row.attname, ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_judge_replays'::pg_catalog.regclass
    and not attribute_row.attisdropped and attribute_row.attnum > (select active_row.attnum
      from pg_catalog.pg_attribute as active_row
      where active_row.attrelid = attribute_row.attrelid and active_row.attname = 'active_key')$q$),
  'learning_prompt_version_id,test_cycle_id,training_cycle_id,learning_cutoff_at,learning_status,learning_stop_reason,learning_attempt_count,learning_current_ai_run_id,learning_cost_micro_usd,learnings_json,examples_json,training_decision_count,training_excluded_consent_count,skipped_before_cutoff_count,human_lines_kept,human_lines_screened_out,agent_lines_written,examples_written,examples_filled,dropped_uncited,dropped_mixed_outcome,dropped_protected,dropped_personal_data,dropped_duplicate,dropped_dismissed,dropped_over_limit,fit_max_model_calls,fit_brief_id',
  'the replay row gains exactly the learning columns, after PRO-662''s, then the two of the fit replay, and its status and generated key are not among them');
select is(pg_temp.q($q$select string_agg(constraint_row.conname, ',' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_replay_training_decisions'::pg_catalog.regclass$q$),
  'autonomous_sourcing_replay_training_decisions_cutoff_check,autonomous_sourcing_replay_training_decisions_cutoff_fkey,autonomous_sourcing_replay_training_decisions_decision_check,autonomous_sourcing_replay_training_decisions_decision_fkey,autonomous_sourcing_replay_training_decisions_decision_key,autonomous_sourcing_replay_training_decisions_kind_check,autonomous_sourcing_replay_training_decisions_pkey,autonomous_sourcing_replay_training_decisions_ref_check,autonomous_sourcing_replay_training_decisions_replay_fkey,autonomous_sourcing_replay_training_decisions_review_fkey,autonomous_sourcing_replay_training_decisions_verdict_check',
  'the snapshot''s constraints: the replay, cut-off, decision and review keys, and the checks');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid in ('app.autonomous_sourcing_replay_training_decisions'::pg_catalog.regclass,
    'app.autonomous_sourcing_judge_replays'::pg_catalog.regclass)
    and (pg_catalog.length(constraint_row.conname) > 62 or not constraint_row.convalidated)$q$),
  '0', 'every constraint name is shorter than the 63 characters PostgreSQL keeps, and every one is validated');
select is(pg_temp.q($q$select string_agg(pg_catalog.pg_get_constraintdef(constraint_row.oid), ' | ' order by constraint_row.conname)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_replay_training_decisions'::pg_catalog.regclass
    and constraint_row.contype = 'f'$q$),
  'FOREIGN KEY (replay_id, cutoff_at) REFERENCES app.autonomous_sourcing_judge_replays(id, learning_cutoff_at) ON DELETE RESTRICT | FOREIGN KEY (decision_id, role_id) REFERENCES app.autonomous_sourcing_review_decisions(id, role_id) ON DELETE RESTRICT | FOREIGN KEY (replay_id, role_id) REFERENCES app.autonomous_sourcing_judge_replays(id, role_id) ON DELETE RESTRICT | FOREIGN KEY (decision_id, result_id) REFERENCES app.autonomous_sourcing_review_decisions(id, result_id) ON DELETE RESTRICT',
  'the snapshot is keyed to the replay, to the replay''s cut-off, and to the Role''s own decision and result');
select is(pg_temp.q($q$select (select relrowsecurity from pg_catalog.pg_class where oid = 'app.autonomous_sourcing_replay_training_decisions'::pg_catalog.regclass)::text
  || ':' || (select pg_catalog.count(*) from pg_catalog.pg_policies where schemaname = 'app'
    and tablename = 'autonomous_sourcing_replay_training_decisions' and policyname = 'backup_select' and roles = '{provena_backup}')::text
  || ':' || (select pg_catalog.count(*) from pg_catalog.pg_policies where schemaname = 'app'
    and tablename = 'autonomous_sourcing_replay_training_decisions')::text$q$),
  'true:1:1', 'row level security is on, with the one backup read policy');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_backup'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public'))
    as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'),
    ('trigger')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_replay_training_decisions', privilege.privilege_name)$q$),
  '1', 'no runtime role holds a table privilege on the snapshot, except the backup role''s read');
select is(pg_temp.q($q$select pg_catalog.has_table_privilege('provena_backup',
  'app.autonomous_sourcing_replay_training_decisions', 'select')::text$q$), 'true',
  'and that one is the backup role''s select');
select is(pg_temp.q($q$select pg_catalog.has_column_privilege('provena_backup',
  'app.autonomous_sourcing_judge_replays', 'learnings_json', 'select')::text$q$), 'true',
  'the backup role can read the replay''s learnings text');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public'))
    as runtime_role(role_name)
  where pg_catalog.has_column_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_judge_replays', 'learnings_json', 'select')
    or pg_catalog.has_column_privilege(runtime_role.role_name,
    'app.autonomous_sourcing_judge_replays', 'examples_json', 'select')$q$), '0',
  'and no other role can read it from the table');

select is(pg_temp.q($q$select string_agg(function_row.signature || ':' || function_row.role_name || ':'
    || pg_catalog.has_function_privilege(function_row.role_name, function_row.signature, 'EXECUTE')::text,
    ',' order by function_row.signature, function_row.role_name)
  from (values
    ('private.request_autonomous_sourcing_learning_replay(uuid,uuid,uuid,uuid,integer,integer,bigint,integer,uuid,uuid,boolean)', 'provena_release_operator'),
    ('private.begin_autonomous_sourcing_judge_replay_learning(uuid,uuid)', 'provena_worker'),
    ('private.record_autonomous_sourcing_judge_replay_learning_attempt(uuid,uuid,text,text,integer,integer,bigint,text)', 'provena_worker'),
    ('private.complete_autonomous_sourcing_judge_replay_learning(uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)', 'provena_worker')
  ) as function_row(signature, role_name)$q$),
  'private.begin_autonomous_sourcing_judge_replay_learning(uuid,uuid):provena_worker:true,private.complete_autonomous_sourcing_judge_replay_learning(uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text):provena_worker:true,private.record_autonomous_sourcing_judge_replay_learning_attempt(uuid,uuid,text,text,integer,integer,bigint,text):provena_worker:true,private.request_autonomous_sourcing_learning_replay(uuid,uuid,uuid,uuid,integer,integer,bigint,integer,uuid,uuid,boolean):provena_release_operator:true',
  'the request door is the release operator''s and each worker door the worker''s');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from (values
    ('private.request_autonomous_sourcing_learning_replay(uuid,uuid,uuid,uuid,integer,integer,bigint,integer,uuid,uuid,boolean)', 'provena_release_operator'),
    ('private.begin_autonomous_sourcing_judge_replay_learning(uuid,uuid)', 'provena_worker'),
    ('private.record_autonomous_sourcing_judge_replay_learning_attempt(uuid,uuid,text,text,integer,integer,bigint,text)', 'provena_worker'),
    ('private.complete_autonomous_sourcing_judge_replay_learning(uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint,text)', 'provena_worker')
  ) as door(signature, owner)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_backup'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public'))
    as runtime_role(role_name)
  where runtime_role.role_name <> door.owner
    and pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')$q$),
  '0', 'and no other role can call any of the four');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from (values
    ('private.autonomous_sourcing_replay_learnings_valid(jsonb,jsonb)'),
    ('private.autonomous_sourcing_replay_learning_counts_valid(jsonb)'),
    ('private.autonomous_sourcing_replay_decided_cycles(uuid)'),
    ('private.sweep_autonomous_sourcing_judge_replays(timestamp with time zone)'),
    ('private.autonomous_sourcing_learning_replay_context_json(uuid)'),
    ('private.interrupt_autonomous_sourcing_judge_replay_learning(uuid)')) as helper(signature)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('provena_backup'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public'))
    as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, helper.signature, 'EXECUTE')$q$),
  '0', 'no helper is callable by any runtime role');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.schema_revisions
  where revision = '20261125120319' and minimum_runtime_revision = '20261117030958' and release_sha is null$q$),
  '1', 'the schema revision row names the ledger floor');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from pg_catalog.pg_proc as proc_row
  join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
  where namespace_row.nspname = 'private' and proc_row.proname ~ 'replay'
    and proc_row.prosrc ~* '(insert into|update|delete from)\s+app\.autonomous_sourcing_learning(s|_versions|_lines|_line_decisions|_examples|_dismissals|_runs|_run_decisions)\y'$q$),
  '0', 'no replay function body writes the Role''s learnings tables');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from pg_catalog.pg_proc as proc_row
  join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
  where namespace_row.nspname = 'private' and proc_row.proname ~ 'replay'
    and proc_row.prosrc ~* '(insert into|update|delete from)\s+app\.ai_prompt_versions\y'$q$),
  '0', 'and none writes a prompt row');
select is(pg_temp.q($q$select (pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.read_autonomous_sourcing_judge_replay_report(uuid)'::pg_catalog.regprocedure), 'learnings_json') = 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.read_autonomous_sourcing_judge_replay_report(uuid)'::pg_catalog.regprocedure), 'examples_json') = 0)::text$q$),
  'true', 'the report door''s body never names the learnings text');
select is(pg_temp.q($q$select (private.autonomous_sourcing_learning_reserve_micro_usd()
  + private.autonomous_sourcing_judgement_reserve_micro_usd())::text$q$), '450000',
  'the reserves the request door and the begin door use are the learning agent''s and the judge''s: 250,000 and 200,000');

-- ---------------------------------------------------------------------------
-- The time split and the estimate, read only
-- ---------------------------------------------------------------------------

-- The figures of a request's answer: outcome, test cycle, training cycle, training decisions, training
-- decisions left out for consent, scope, selected, left out for consent, decisions at or before the cut-off,
-- batches, expected calls, most calls and most cost.
create function pg_temp.fig(p_doc jsonb) returns text language sql immutable as $function$
  select pg_catalog.array_to_string(array[p_doc ->> 'outcome', p_doc ->> 'test_cycle_number',
    p_doc ->> 'training_cycle_number', p_doc ->> 'training_decision_count',
    p_doc ->> 'training_excluded_consent_count', p_doc ->> 'scope_count', p_doc ->> 'selected_count',
    p_doc ->> 'excluded_consent_count', p_doc ->> 'skipped_before_cutoff_count',
    p_doc ->> 'estimated_batch_count', p_doc ->> 'estimated_model_calls', p_doc ->> 'max_model_calls',
    p_doc ->> 'estimated_max_cost_micro_usd'], ',', '-')
$function$;
grant execute on function pg_temp.fig(jsonb) to public;
select pg_temp.keep('writes0', pg_temp.q($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replays)::text
  || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_replay_training_decisions)::text
  || ':' || (select pg_catalog.count(*) from app.outbox_events where aggregate_type = 'autonomous_sourcing_judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.idempotency_records where scope = 'autonomous_sourcing.judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.job_runs where subject_type = 'autonomous_sourcing_judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.ai_runs where capability = 'autonomous_sourcing_learning_replay')::text$q$));

select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3101))), 'estimated,3,1,6,0,9,9,0,1,2,3,6,1300000',
  'Role A: cycle 3 is the test cycle and 1 the training cycle; six training decisions; nine scored, one made before the cut-off left out and counted; two batches make 3 expected and 6 most calls and 1,300,000 most cost');
select is(((pg_temp.dry(pg_temp.tid(3101)) ->> 'cutoff_at')::timestamptz = pg_temp.t(500))::text, 'true',
  'the cut-off is the test cycle''s created_at');
select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3101), 3)), 'estimated,3,1,6,0,9,9,0,1,2,3,6,1300000',
  'naming cycle 3 gives the same answer');
select is(pg_temp.dry(pg_temp.tid(3101), 4) ->> 'outcome', 'test_cycle_not_decided',
  'cycle 4, with half its shown results decided, is not decided');
select is(pg_temp.dry(pg_temp.tid(3101), 2) ->> 'outcome', 'test_cycle_not_decided',
  'cycle 2, which showed nothing, is not decided');
select is(pg_temp.dry(pg_temp.tid(3101), 9) ->> 'outcome', 'test_cycle_not_found', 'a cycle that does not exist');
select is(pg_temp.dry(pg_temp.tid(3101), 1) ->> 'outcome', 'too_few_decided_cycles',
  'cycle 1 is decided but has no decided cycle before it');
select is(pg_temp.dry(pg_temp.tid(3102)) ->> 'outcome', 'too_few_decided_cycles',
  'a Role with one decided cycle has too few');
select is(pg_temp.dry(pg_temp.tid(3103)) ->> 'outcome', 'too_few_decided_cycles',
  'and a Role with none has too few');
select is((pg_temp.dry(pg_temp.tid(3102)) ->> 'replay_id') is null
  and (pg_temp.dry(pg_temp.tid(3103)) ->> 'selected_count') is null, 'true',
  'and a refusal there carries no replay and no selection');
select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3101), 4)), 'test_cycle_not_decided,4,-,-,-,-,-,-,-,-,-,-,-',
  'the door answers a test cycle that is not decided with the test cycle number set and the rest null: the operator command reads this exact row');
select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3101), 1)), 'too_few_decided_cycles,1,-,-,-,-,-,-,-,-,-,-,-',
  'and one that has no decided cycle before it with the test cycle set and the training cycle null');
select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3102))), 'too_few_decided_cycles,1,-,-,-,-,-,-,-,-,-,-,-',
  'which is a Role with one decided cycle''s answer');
select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3103))), 'too_few_decided_cycles,-,-,-,-,-,-,-,-,-,-,-,-',
  'while a Role with none carries no cycle at all');
select is((pg_temp.dry(pg_temp.tid(3102)) ->> 'cutoff_at') is null, true,
  'and the refusal holds no cut-off');
select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3110))), 'estimated,2,1,2,0,1,1,0,0,1,2,4,900000',
  'Role P: cycle 2 is decided at exactly 50 percent under its own policy version 2');
select is(pg_temp.dry(pg_temp.tid(3110), 3) ->> 'outcome', 'test_cycle_not_decided',
  'cycle 3, half decided under version 3''s 51 percent, is not');
select is(pg_temp.dry(pg_temp.tid(3110), 4) ->> 'outcome', 'test_cycle_not_decided',
  'cycle 4, half decided under version 1''s 80 percent, is not');
select is(pg_temp.q($q$select string_agg(cycle_row.cycle_number::text || ':' || cycle_row.shown_count::text
    || ':' || cycle_row.decided_count::text || ':' || cycle_row.decided::text, ',' order by cycle_row.cycle_number)
  from private.autonomous_sourcing_replay_decided_cycles('00000000-0000-4000-8000-000003563101') as cycle_row$q$),
  '1:6:6:true,2:0:0:false,3:10:10:true,4:4:2:false',
  'Role A''s cycles by shown and decided results, from PRO-647''s share, and whether each is decided');
select is(pg_temp.q($q$select (cycle_row.shown_count = share_row.shown_count
    and cycle_row.decided_count = share_row.decided_count)::text
  from private.autonomous_sourcing_replay_decided_cycles('00000000-0000-4000-8000-000003563101') as cycle_row
  cross join lateral private.autonomous_sourcing_cycle_decided_share(cycle_row.cycle_id) as share_row
  where cycle_row.cycle_number = 3$q$), 'true', 'which are PRO-647''s helper''s counts');
select is(pg_temp.q($q$select (decided.shown = metric.shown and decided.decided = metric.decided)::text
  from (select cycle_row.shown_count as shown, cycle_row.decided_count as decided
    from private.autonomous_sourcing_replay_decided_cycles('00000000-0000-4000-8000-000003563101') as cycle_row
    where cycle_row.cycle_number = 3) as decided
  cross join (select pg_catalog.count(*)::integer as shown,
      (pg_catalog.count(*) filter (where metric_row.current_decision is not null))::integer as decided
    from private.autonomous_sourcing_review_metric_rows('00000000-0000-4000-8000-000003563101',
      pg_catalog.now(), null) as metric_row
    where metric_row.cycle_number = 3) as metric$q$),
  'true', 'and, as of the request, equal the shown and decided counts of PRO-660''s metric rows for the cycle');
select is(pg_temp.dry(pg_temp.tid(3104)) ->> 'outcome', 'nothing_to_replay',
  'Role D, whose Company has no training-use policy, has nothing to replay');
select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3104))), 'nothing_to_replay,2,1,-,-,1,0,1,0,-,-,-,-',
  'with its one scored decision counted as left out for consent, and no estimate');
select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3105))), 'estimated,2,1,1,1,1,1,0,0,1,2,4,900000',
  'Role E: the training decision made before the Company allowed training use is left out and counted, the later one kept');
select is(pg_temp.fig(pg_temp.dry(pg_temp.tid(3106))), 'no_training_decisions,2,1,0,1,1,1,0,0,-,-,-,-',
  'Role F: every training decision predates the opt-in, so none is left, and the refusal says how many were left out');
select is(pg_temp.dry(pg_temp.tid(3109)) ->> 'outcome', 'judge_prompt_retired',
  'Role J: the judge prompt the test cycle pinned is retired');
select is(pg_temp.dry(pg_temp.tid(3107)) ->> 'outcome', 'estimated', 'Role G, with no learnings pinned, can be replayed');
select is(pg_temp.dry(pg_temp.tid(3108)) ->> 'outcome', 'estimated', 'and Role H, with no learnings at all');

select is(pg_temp.dry(pg_temp.tid(3101)) ->> 'outcome', 'estimated', 'a dry run again answers the same');
select is(pg_temp.q($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replays)::text
  || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_replay_training_decisions)::text
  || ':' || (select pg_catalog.count(*) from app.outbox_events where aggregate_type = 'autonomous_sourcing_judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.idempotency_records where scope = 'autonomous_sourcing.judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.job_runs where subject_type = 'autonomous_sourcing_judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.ai_runs where capability = 'autonomous_sourcing_learning_replay')::text$q$),
  pg_temp.kv('writes0'), 'no dry run wrote a replay, a snapshot row, an event, an idempotency record, a job run or an AI run');
select is(pg_temp.prompt_state(), pg_temp.kv('prompts0'), 'and no prompt row changed');

-- Refusals of the request itself.
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_temp.tid(3101), null, 100, 5000000, null,
  null, true, pg_temp.tid(12), '00000000-0000-4000-8000-000000035602') ->> 'outcome', 'actor_forbidden',
  'a revoked Member may not ask');
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_temp.tid(3101), null, 100, 5000000, null,
  null, true, pg_temp.tid(11), '00000000-0000-4000-8000-000000035602') ->> 'outcome', 'actor_forbidden',
  'nor may a Member with another Member''s login');
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_temp.tid(3101), null, 0, 5000000, null,
  null, true) ->> 'outcome', 'invalid_request', 'no decisions is invalid');
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_temp.tid(3101), 0, 100, 5000000, null,
  null, true) ->> 'outcome', 'invalid_request', 'cycle 0 is invalid');
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', null, null, 100, 5000000, null,
  null, true) ->> 'outcome', 'invalid_request', 'a request without a Role is invalid: one Role per replay');
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_temp.tid(3101), null, 100, 5000000, null,
  pg_temp.tid(9301), false) ->> 'outcome', 'invalid_request', 'a request without an accepted maximum is invalid');
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_temp.tid(3101), null, 100, 5000000, 6,
  null, false) ->> 'outcome', 'invalid_request', 'and without an idempotency key');
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_temp.tid(3101), null, 100, 449999, null,
  null, true) ->> 'outcome', 'cost_cap_too_low', 'a cap under one learning reserve and one judge reserve is too low');
select is(pg_temp.fig(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_temp.tid(3101), null, 100,
  450000, null, null, true)), 'estimated,3,1,6,0,9,9,0,1,2,3,6,1300000',
  'and exactly that is enough to ask');
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_temp.tid(3101), null, 100, 50000001, null,
  null, true) ->> 'outcome', 'invalid_request', 'a cap over fifty dollars is invalid');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(3101), null, 100, 5000000, null, null, true) ->> 'outcome',
  'estimated', 'an inactive learning prompt row can be replayed');
select is(pg_temp.req(pg_temp.tid(62), pg_temp.tid(3101), null, 100, 5000000, null, null, true) ->> 'outcome',
  'learning_prompt_retired', 'a retired one cannot');
select is(pg_temp.req('a7000000-0000-4000-8000-000000000001', pg_temp.tid(3101), null, 100, 5000000, null,
  null, true) ->> 'outcome', 'learning_prompt_not_found', 'a judge prompt row is not a learning prompt');
select is(pg_temp.req(pg_catalog.gen_random_uuid(), pg_temp.tid(3101), null, 100, 5000000, null,
  null, true) ->> 'outcome', 'learning_prompt_not_found', 'nor is a row that does not exist');
select is(pg_temp.req(pg_temp.tid(63), pg_temp.tid(3101), null, 100, 5000000, null, null, true) ->> 'outcome',
  'learning_prompt_schema_unsupported', 'a learning prompt row with another output schema than version 1''s is unsupported');
select is(pg_temp.req('a9000000-0000-4000-8000-000000000001', pg_catalog.gen_random_uuid(), null, 100,
  5000000, null, null, true) ->> 'outcome', 'role_not_found', 'a Role that does not exist');
select is(pg_temp.prompt_state(), pg_temp.kv('prompts0'), 'none of this changed a prompt row');

-- ---------------------------------------------------------------------------
-- Helpers for the worker flows
-- ---------------------------------------------------------------------------

-- A replay of a Role, requested, claimed and begun. Keeps the replay, the claim token, the claim and the
-- begin answer under a tag.
create function pg_temp.go(p_tag text, p_role integer, p_key integer, p_cap bigint default 5000000,
  p_prompt uuid default 'a9000000-0000-4000-8000-000000000001')
returns void language plpgsql as $function$
declare r jsonb; c jsonb; b jsonb;
begin
  r := pg_temp.live(pg_temp.tid(3100 + p_role), p_key, 100, p_cap, p_prompt);
  if r ->> 'outcome' <> 'requested' then
    raise exception 'the request was refused: %', r ->> 'outcome';
  end if;
  c := pg_temp.claim((r ->> 'replay_id')::uuid);
  b := pg_temp.begin_learning((r ->> 'replay_id')::uuid, (c ->> 'claim_token')::uuid);
  perform pg_temp.keep(p_tag || '.replay', r ->> 'replay_id');
  perform pg_temp.keep(p_tag || '.token', c ->> 'claim_token');
  perform pg_temp.keep(p_tag || '.claim', c::text);
  perform pg_temp.keep(p_tag || '.begin', b::text);
  perform pg_temp.keep(p_tag || '.request', r::text);
end
$function$;
-- A replay's column, as text.
create function pg_temp.rc(p_tag text, p_column text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select %s::text from app.autonomous_sourcing_judge_replays where id = %L',
    p_column, pg_temp.kv(p_tag || '.replay')))
$function$;
-- The AI runs of a replay's learning step, by attempt: status and error code.
create function pg_temp.runs(p_tag text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select coalesce(string_agg(run_row.status::text || ':' || coalesce(run_row.error_code, '-'),
      ',' order by run_row.idempotency_key), '') from app.ai_runs as run_row
    where run_row.capability = 'autonomous_sourcing_learning_replay'
      and run_row.idempotency_key like 'autonomous-sourcing-learning-replay:' || %L || ':%%'$q$, pg_temp.kv(p_tag || '.replay')))
$function$;
-- Ends a replay: finalize under the held claim.
create function pg_temp.end_with(p_tag text) returns jsonb language sql as $function$
  select pg_temp.finalize(pg_temp.kv(p_tag || '.replay')::uuid, pg_temp.kv(p_tag || '.token')::uuid, null)
$function$;
-- A replay that has only been requested, ended: claimed and finalized.
create function pg_temp.end_new(p_replay uuid) returns jsonb language plpgsql as $function$
declare c jsonb;
begin
  c := pg_temp.claim(p_replay);
  return pg_temp.finalize(p_replay, (c ->> 'claim_token')::uuid, null);
end
$function$;
create function pg_temp.settle(p_batch uuid, p_token uuid, p_run uuid, p_rows jsonb, p_cost bigint)
returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.settle_autonomous_sourcing_judge_replay_batch(%L, %L, %L, ''answered'', %L::jsonb, null, 10000, 2000, %L::bigint, ''calculated'')',
    p_batch, p_token, p_run, p_rows, p_cost))
$function$;
create function pg_temp.jrow(p_n integer, p_model text, p_final text, p_r1 text, p_r2 text)
returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('resultId', pg_temp.tid(2000 + p_n), 'status', 'judged',
    'modelVerdict', p_model, 'verdict', p_final, 'invalidReason', null,
    'readings', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'reading', p_r1),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'reading', p_r2)),
    'antiPatternKeys', '[]'::jsonb)
$function$;
grant execute on function pg_temp.go(text, integer, integer, bigint, uuid), pg_temp.rc(text, text),
  pg_temp.runs(text), pg_temp.end_with(text), pg_temp.end_new(uuid),
  pg_temp.settle(uuid, uuid, uuid, jsonb, bigint), pg_temp.jrow(integer, text, text, text, text) to public;
select pg_temp.keep('outcome_s0', (pg_temp.m(pg_temp.tid(3111), pg_temp.t(0), 90) #- '{engine,replay}')::text);
select pg_temp.keep('spend_s0', pg_temp.q($q$select private.autonomous_sourcing_month_spend_micro_usd(
  '00000000-0000-4000-8000-000003563111')::text$q$));

-- ---------------------------------------------------------------------------
-- The request: the estimate must be accepted, and what it writes
-- ---------------------------------------------------------------------------

select pg_temp.keep('w_before', pg_temp.q($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replays)::text
  || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_replay_training_decisions)::text
  || ':' || (select pg_catalog.count(*) from app.outbox_events where aggregate_type = 'autonomous_sourcing_judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.job_runs where subject_type = 'autonomous_sourcing_judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.ai_runs where capability = 'autonomous_sourcing_learning_replay')::text$q$));
select is(pg_temp.fig(pg_temp.live(pg_temp.tid(3101), 9401, 5)),
  'estimate_exceeded,3,1,6,0,9,9,0,1,2,3,6,1300000',
  'an accepted maximum of 5 calls is below the 6 the replay may make: the answer carries the fresh figures');
select is(pg_temp.q($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replays)::text
  || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_replay_training_decisions)::text
  || ':' || (select pg_catalog.count(*) from app.outbox_events where aggregate_type = 'autonomous_sourcing_judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.job_runs where subject_type = 'autonomous_sourcing_judge_replay')::text
  || ':' || (select pg_catalog.count(*) from app.ai_runs where capability = 'autonomous_sourcing_learning_replay')::text$q$),
  pg_temp.kv('w_before'), 'and nothing was written: no replay, no snapshot, no event, no job run, no AI run');
select is(pg_temp.live(pg_temp.tid(3101), 9401, 5) ->> 'outcome', 'estimate_exceeded',
  'the refusal is remembered under its key');
select is(pg_temp.live(pg_temp.tid(3101), 9401, 6) ->> 'outcome', 'idempotency_conflict',
  'and the same key with another accepted maximum is a conflict');
select pg_temp.go('a1', 1, 9402);
select is(pg_temp.kv('a1.request')::jsonb ->> 'outcome', 'requested', 'accepting the 6 calls writes the replay');
select is(pg_temp.fig(pg_temp.kv('a1.request')::jsonb), 'requested,3,1,6,0,9,9,0,1,2,3,6,1300000',
  'with the same figures as the estimate');
select is(pg_temp.live(pg_temp.tid(3101), 9402, 100) ->> 'outcome', 'replayed',
  'the same request again under the same key is answered from the stored one');
select is(pg_temp.live(pg_temp.tid(3101), 9402, 100) ->> 'replay_id', pg_temp.kv('a1.replay'),
  'with the same replay');

-- ---------------------------------------------------------------------------
-- What the request wrote: the replay, the cut-off, the snapshot, the results
-- ---------------------------------------------------------------------------

select is(pg_temp.q(pg_catalog.format($q$select concat_ws(',', kind, status, learning_status,
    (prompt_version_id = 'a7000000-0000-4000-8000-000000000001')::text,
    pg_catalog.right(learnings_version_id::text, 4), pg_catalog.right(test_cycle_id::text, 4),
    pg_catalog.right(training_cycle_id::text, 4), (learning_prompt_version_id = 'a9000000-0000-4000-8000-000000000001')::text,
    training_decision_count::text, training_excluded_consent_count::text, scope_count::text, selected_count::text,
    skipped_before_cutoff_count::text, learning_attempt_count::text, cost_micro_usd::text, max_decisions::text)
  from app.autonomous_sourcing_judge_replays where id = %L$q$, pg_temp.kv('a1.replay'))),
  'learning,judging,pending,true,8081,5013,5011,true,6,0,9,9,1,1,0,100',
  'the replay is a learning replay under the judge prompt of cycle 3, with cycle 3''s learnings version as its base, cycles 3 and 1 as test and training, and one learning attempt begun');
select is(pg_temp.q(pg_catalog.format($q$select (replay_row.learning_cutoff_at = cycle_row.created_at)::text
  from app.autonomous_sourcing_judge_replays as replay_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = replay_row.test_cycle_id
  where replay_row.id = %L$q$, pg_temp.kv('a1.replay'))), 'true', 'the cut-off is the test cycle''s created_at');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(ref_number::text || ':' || pg_catalog.right(decision_id::text, 4), ',' order by ref_number)
  from app.autonomous_sourcing_replay_training_decisions where replay_id = %L$q$, pg_temp.kv('a1.replay'))),
  '1:7020,2:7502,3:7004,4:7005,5:7003,6:7001',
  'the snapshot is the six decisions current at the cut-off, newest first: the one made before the cut-off on a result of the test cycle, the replacement made before it, and a decision a later one replaced after it');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_replay_training_decisions
  where replay_id = %L and decision_id in (%L, %L, %L)$q$, pg_temp.kv('a1.replay'),
  pg_temp.tid(7006), pg_temp.tid(7501), pg_temp.tid(7002))), '0',
  'a first decision made after the cut-off, the decision that replaced one after it, and the one replaced before it are not in the snapshot');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(decision || ':' || coalesce(judge_verdict, '-') || ':' || kind, ',' order by ref_number)
  from app.autonomous_sourcing_replay_training_decisions where replay_id = %L$q$, pg_temp.kv('a1.replay'))),
  'rejected:maybe:reject,rejected:maybe:reject,approved:no:overrule,rejected:maybe:reject,rejected:strong:overrule,approved:strong:approval',
  'each row has the decision as it stood at the cut-off, the judge''s verdict and the example kind the door derived');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_replay_training_decisions
  where replay_id = %L and decided_at >= cutoff_at$q$, pg_temp.kv('a1.replay'))), '0', 'every snapshot row was decided before the cut-off');
select is(pg_temp.q(pg_catalog.format($q$select (pg_catalog.count(*)::text || ':' || pg_catalog.count(*) filter (where decided_at <= %L::timestamptz)::text
  || ':' || pg_catalog.count(*) filter (where learnings_version_id is not null)::text
  || ':' || pg_catalog.count(*) filter (where original_prompt_version_id <> 'a7000000-0000-4000-8000-000000000001')::text
  || ':' || pg_catalog.count(*) filter (where result_id = %L)::text)
  from app.autonomous_sourcing_judge_replay_results where replay_id = %L$q$, pg_temp.t(500), pg_temp.tid(2020), pg_temp.kv('a1.replay'))),
  '9:0:0:0:0', 'nine results are scored, each decided after the cut-off, none carrying a learnings version, all judged first under the replay''s judge prompt, and the result decided before the cut-off is not one');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.outbox_events where aggregate_id = %1$L and event_type = 'provena/autonomous-sourcing-judge-replay.requested.v1')::text
  || ':' || (select pg_catalog.count(*) from app.job_runs where subject_id = %1$L and job_type = 'replay-autonomous-sourcing-judgement-v1')::text
  || ':' || (select pg_catalog.count(*) from app.audit_events where resource_id = %1$L and action = 'autonomous_sourcing.judge_replay_requested')::text$q$, pg_temp.kv('a1.replay'))),
  '1:1:1', 'one event of the judge replay''s type, one job run of its type and one audit row');
select is(pg_temp.q(pg_catalog.format($q$select (pg_catalog.to_jsonb(audit_row) ->> 'after_json') from app.audit_events as audit_row
  where audit_row.resource_id = %L and audit_row.action = 'autonomous_sourcing.judge_replay_requested'$q$, pg_temp.kv('a1.replay')))::jsonb ->> 'kind',
  'learning', 'the audit row says it is a learning replay');
select is(pg_temp.q(pg_catalog.format($q$select (pg_catalog.to_jsonb(audit_row)::text ~ '(NOTEMARKER|REASONMARKER|EVIDENCEMARKER|PROFILEMARKER|Zephyr|Prefer people|Dismissed phrase)')::text
  from app.audit_events as audit_row where audit_row.resource_id = %L$q$, pg_temp.kv('a1.replay'))), 'false',
  'and neither it nor any other audit row of the replay holds a note, a line, a profile or a name');

-- The context the agent was given.
select pg_temp.keep('a1.ctx', pg_temp.q(pg_catalog.format(
  'select private.autonomous_sourcing_learning_replay_context_json(%L)::text', pg_temp.kv('a1.replay'))));
select is(pg_temp.kv('a1.begin')::jsonb ->> 'outcome', 'admitted', 'the learning step''s first begin admits an attempt');
select is(pg_temp.kv('a1.begin')::jsonb -> 'context_json', pg_temp.kv('a1.ctx')::jsonb, 'with the helper''s context');
select is(pg_temp.kv('a1.ctx')::jsonb -> 'lines', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('number', 1, 'origin', 'human', 'text', 'Prefer people who have run payments'),
    pg_catalog.jsonb_build_object('number', 2, 'origin', 'human', 'text', 'Staff level beats years of experience')),
  'the base version''s human lines only, renumbered from 1: its agent line is not sent, and the human line a Member added after the cut-off is not there');
select is(pg_temp.kv('a1.ctx')::jsonb -> 'dismissedLines', '["Dismissed phrase"]'::jsonb,
  'the lines dismissed up to the base version, and not the dismissal made after the cut-off');
select is(pg_temp.kv('a1.ctx')::jsonb -> 'limits', '{"lines": 15, "examples": 10, "humanLines": 2}'::jsonb,
  'the limits are the test cycle''s policy version''s, with the base version''s human line count');
select is(pg_temp.kv('a1.ctx')::jsonb -> 'roleBrain' -> 'mustHaves', '["Runs payment systems", "Has led engineers"]'::jsonb,
  'the Role Brain is the test cycle''s');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(entry.key, ',' order by entry.key collate "C")
  from (select distinct key from jsonb_object_keys('%s'::jsonb) as key) as entry$q$,
  (pg_temp.kv('a1.ctx')::jsonb -> 'decisions' -> 0)::text)),
  'decision,judgeVerdict,kind,note,number,quickPicks,targetCompany',
  'a decision of the context has exactly the keys of PRO-647''s');
select is(pg_temp.kv('a1.ctx')::jsonb -> 'decisions' -> 5 ->> 'decision', 'approved',
  'the decision a later one replaced after the cut-off is in the context as it stood at the cut-off');
select is(pg_temp.kv('a1.ctx')::jsonb -> 'decisions' -> 1 ->> 'decision', 'rejected',
  'and the one made to replace a decision before the cut-off, as the only one');
select is(pg_temp.q(pg_catalog.format($q$select (run_row.status::text || ':' || run_row.prompt_version_id::text || ':'
    || (run_row.input_manifest_json::text ~ '(NOTEMARKER|PROFILEMARKER|Zephyr|Prefer people)')::text || ':' || run_row.idempotency_key)
  from app.ai_runs as run_row where run_row.capability = 'autonomous_sourcing_learning_replay'
    and run_row.input_manifest_json ->> 'replayId' = %L$q$, pg_temp.kv('a1.replay'))),
  'processing:a9000000-0000-4000-8000-000000000001:false:autonomous-sourcing-learning-replay:' || pg_temp.kv('a1.replay') || ':1',
  'the attempt''s AI run is written before the call, under the learning prompt row, with a key of its own and a manifest of identifiers');
select is(pg_temp.kv('a1.begin')::jsonb ->> 'attempt_number', '1', 'it is attempt 1');
select is(pg_temp.begin_learning(pg_temp.kv('a1.replay')::uuid, pg_temp.kv('a1.token')::uuid) ->> 'outcome', 'stale',
  'a second begin while the first attempt is open under the claim is stale');
select is(pg_temp.begin_learning(pg_temp.kv('a1.replay')::uuid, pg_catalog.gen_random_uuid()) ->> 'outcome', 'stale',
  'and so is a begin under a token that is not the claim''s');
select is(pg_temp.begin_learning(pg_catalog.gen_random_uuid(), pg_temp.kv('a1.token')::uuid) ->> 'outcome', 'not_found',
  'a replay that does not exist');
select is(pg_temp.begin_learning(null, pg_temp.kv('a1.token')::uuid) ->> 'outcome', 'invalid_request', 'and no replay id');

-- A second request while this replay is active.
select is(pg_temp.live(pg_temp.tid(3112), 9404, 100) ->> 'outcome', 'replay_active',
  'a second replay while one is queued or judging is refused, whatever the Role');

-- The refusal of a line that cites a decision outside the snapshot ends the learning step.
select is(pg_temp.complete_learning(pg_temp.kv('a1.replay')::uuid, pg_temp.kv('a1.token')::uuid,
  (pg_temp.kv('a1.begin')::jsonb ->> 'ai_run_id')::uuid,
  pg_temp.answer(pg_catalog.jsonb_build_array(pg_temp.line('Reject agency people', array[1, 2, 9])),
    '[1, 3, 6]'::jsonb), 40000, 'calculated') ->> 'outcome', 'completion_refused',
  'a line that cites a decision outside the replay''s snapshot is refused');
select is(pg_temp.rc('a1', 'learning_status || '':'' || learning_stop_reason || '':'' || (learnings_json is null)::text || '':'' || learning_cost_micro_usd::text || '':'' || cost_micro_usd::text'),
  'stopped:learning_completion_refused:true:40000:40000',
  'which stops the learning step with no learnings, charging the call it was paid for');
select is(pg_temp.runs('a1'), 'failed:completion_refused', 'and fails the attempt''s AI run');
select is(pg_temp.begin_learning(pg_temp.kv('a1.replay')::uuid, pg_temp.kv('a1.token')::uuid) ->> 'stop_reason',
  'learning_completion_refused', 'asking to begin again answers the stop again and writes no AI run');
select is(pg_temp.runs('a1'), 'failed:completion_refused', 'still one AI run');
select is(pg_temp.end_with('a1') ->> 'outcome', 'finalized', 'the replay is finalized');
select is(pg_temp.rc('a1', 'status || '':'' || stop_reason'), 'completed:learning_completion_refused',
  'with the learning step''s own stop reason');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(status || ':' || coalesce(failure_reason, '-'), ',')
  from app.autonomous_sourcing_judge_replay_batches where replay_id = %L$q$, pg_temp.kv('a1.replay'))),
  'failed:not_reached,failed:not_reached', 'and its two batches were never reached');

-- The structure the rows now allow and refuse.
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_replay_training_decisions set kind = ''reject'' where replay_id = %L',
  pg_temp.kv('a1.replay'))), '55000', null, 'a snapshot row cannot be updated');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'delete from app.autonomous_sourcing_replay_training_decisions where replay_id = %L',
  pg_temp.kv('a1.replay'))), '55000', null, 'or deleted');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'insert into app.autonomous_sourcing_replay_training_decisions (replay_id, role_id, ref_number, decision_id, result_id, decision, judge_verdict, kind, decided_at, cutoff_at) select %1$L, role_id, 7, id, result_id, decision, judge_verdict, ''approval'', decided_at, %2$L from app.autonomous_sourcing_review_decisions where id = %3$L',
  pg_temp.kv('a1.replay'), pg_temp.t(500), pg_temp.tid(7006))), '23514', null,
  'a snapshot row decided at or after the cut-off is refused by the table, whatever door wrote it');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'insert into app.autonomous_sourcing_replay_training_decisions (replay_id, role_id, ref_number, decision_id, result_id, decision, judge_verdict, kind, decided_at, cutoff_at) select %1$L, role_id, 7, id, result_id, decision, judge_verdict, ''approval'', %2$L::timestamptz - interval ''1 day'', %2$L::timestamptz - interval ''1 hour'' from app.autonomous_sourcing_review_decisions where id = %3$L',
  pg_temp.kv('a1.replay'), pg_temp.t(500), pg_temp.tid(7006))), '23503', null,
  'and so is one whose cut-off is not the replay''s');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'insert into app.autonomous_sourcing_replay_training_decisions (replay_id, role_id, ref_number, decision_id, result_id, decision, judge_verdict, kind, decided_at, cutoff_at) select %1$L, %4$L, 7, id, result_id, decision, judge_verdict, ''approval'', decided_at - interval ''1 year'', %2$L from app.autonomous_sourcing_review_decisions where id = %3$L',
  pg_temp.kv('a1.replay'), pg_temp.t(500), pg_temp.tid(7006), pg_temp.tid(3102))), '23503', null,
  'and one that names another Role''s decision');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set learning_status = ''completed'', learnings_json = ''[{"origin": "agent", "text": "x", "decisionRefs": [1, 2]}]''::jsonb, examples_json = ''[]''::jsonb, learning_stop_reason = null where id = %L',
  pg_temp.kv('a1.replay'))), '23514', null, 'learnings with an agent line that cites two decisions are refused by the table');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set learning_status = ''completed'', learnings_json = ''[{"origin": "agent", "text": "x", "decisionRefs": [1, 2, 3], "note": "y"}]''::jsonb, examples_json = ''[]''::jsonb, learning_stop_reason = null where id = %L',
  pg_temp.kv('a1.replay'))), '23514', null, 'and so are lines with any other key');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set learning_status = ''completed'', learnings_json = ''[{"origin": "human", "text": " x", "decisionRefs": []}]''::jsonb, examples_json = ''[]''::jsonb, learning_stop_reason = null where id = %L',
  pg_temp.kv('a1.replay'))), '23514', null, 'and a line that is not trimmed');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set learnings_json = ''[]''::jsonb, examples_json = ''[]''::jsonb where id = %L',
  pg_temp.kv('a1.replay'))), '23514', null, 'a learning replay holds its stored learnings only when its learning step completed');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set learning_stop_reason = null where id = %L',
  pg_temp.kv('a1.replay'))), '23514', null, 'and a learning step that stopped must say why');
select is(pg_temp.complete_learning(pg_temp.kv('a1.replay')::uuid, pg_temp.kv('a1.token')::uuid,
  (pg_temp.kv('a1.begin')::jsonb ->> 'ai_run_id')::uuid,
  pg_temp.answer('[]'::jsonb, '[1, 3, 6]'::jsonb), 1, 'calculated') ->> 'outcome', 'replayed',
  'completing an attempt that is already settled changes nothing');
select is(pg_temp.record_learning(pg_temp.kv('a1.replay')::uuid, (pg_temp.kv('a1.begin')::jsonb ->> 'ai_run_id')::uuid,
  'output_invalid', null, null, 'unknown') ->> 'outcome', 'replayed', 'and neither does recording one');
select is(pg_temp.rc('a1', 'cost_micro_usd::text || '':'' || learning_cost_micro_usd::text'), '40000:40000',
  'and the cost is not charged again');


-- ---------------------------------------------------------------------------
-- What the database refuses of an answer, case by case
-- ---------------------------------------------------------------------------

-- A replay of Role A begun, an answer completed, the replay finalized: the answer's outcome, the learning
-- step's state, its stop reason, whether learnings were stored, and the attempt's AI run.
create function pg_temp.refuse(p_tag text, p_key integer, p_answer jsonb) returns text language plpgsql as $function$
declare done jsonb;
begin
  perform pg_temp.go(p_tag, 1, p_key);
  done := pg_temp.complete_learning(pg_temp.kv(p_tag || '.replay')::uuid, pg_temp.kv(p_tag || '.token')::uuid,
    (pg_temp.kv(p_tag || '.begin')::jsonb ->> 'ai_run_id')::uuid, p_answer, 40000, 'calculated');
  perform pg_temp.end_with(p_tag);
  return pg_catalog.concat_ws(':', done ->> 'outcome', pg_temp.rc(p_tag, 'learning_status'),
    pg_temp.rc(p_tag, 'coalesce(learning_stop_reason, ''-'')'), pg_temp.rc(p_tag, '(learnings_json is null)'),
    pg_temp.rc(p_tag, 'stop_reason'), pg_temp.runs(p_tag));
end
$function$;
grant execute on function pg_temp.refuse(text, integer, jsonb) to public;

select is(pg_temp.refuse('b', 9405, pg_temp.answer(pg_catalog.jsonb_build_array(
    pg_temp.line('Reject agency people', array[1, 2])), '[1, 3, 6]'::jsonb)),
  'completion_refused:stopped:learning_completion_refused:true:learning_completion_refused:failed:completion_refused',
  'a line that cites two decisions is refused');
select is(pg_temp.refuse('c', 9406, pg_temp.answer(pg_catalog.jsonb_build_array(
    pg_temp.line('Reject agency people', array[1, 2, 3])), '[1, 3, 6]'::jsonb)),
  'completion_refused:stopped:learning_completion_refused:true:learning_completion_refused:failed:completion_refused',
  'and one whose decisions disagree: two rejected and an approval');
select is(pg_temp.refuse('d', 9407, pg_temp.answer((select pg_catalog.jsonb_agg(
      pg_temp.line('Agent line number ' || n::text, array[1, 2, 4]))
    from pg_catalog.generate_series(1, 14) as n), '[1, 3, 6]'::jsonb)),
  'completion_refused:stopped:learning_completion_refused:true:learning_completion_refused:failed:completion_refused',
  'and fourteen lines beside two human lines, which is over the policy limit of fifteen');
select is(pg_temp.refuse('e', 9408, pg_temp.answer(pg_catalog.jsonb_build_array(
    pg_temp.line('Reject agency people', array[1, 2, 4])), '[1, 2]'::jsonb)),
  'completion_refused:stopped:learning_completion_refused:true:learning_completion_refused:failed:completion_refused',
  'and examples that leave out a kind of decision the snapshot holds');
select is(pg_temp.refuse('f', 9409, pg_temp.answer(pg_catalog.jsonb_build_array(
    pg_temp.line('dismissed phrase', array[1, 2, 4])), '[1, 3, 6]'::jsonb)),
  'completion_refused:stopped:learning_completion_refused:true:learning_completion_refused:failed:completion_refused',
  'and a line a Member dismissed, in any case');
select is(pg_temp.refuse('g', 9410, pg_temp.answer(pg_catalog.jsonb_build_array(
    pg_temp.line('Prefer people who have run payments', array[1, 2, 4])), '[1, 3, 6]'::jsonb)),
  'completion_refused:stopped:learning_completion_refused:true:learning_completion_refused:failed:completion_refused',
  'and a line that repeats a human line of the base version');
select is(pg_temp.refuse('h', 9411, pg_temp.answer(pg_catalog.jsonb_build_array(
    pg_temp.line('Reject agency people', array[1, 2, 4]), pg_temp.line('reject agency people', array[2, 4, 5])),
    '[1, 3, 6]'::jsonb)),
  'completion_refused:stopped:learning_completion_refused:true:learning_completion_refused:failed:completion_refused',
  'and two lines that repeat each other');
select is(pg_temp.refuse('i', 9412, pg_catalog.jsonb_build_object('lines', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('basedOnLine', 1, 'decisions', '[1, 2, 4]'::jsonb, 'text', 'Reject agency people')),
    'examples', '[1, 3, 6]'::jsonb)),
  'completion_refused:stopped:learning_completion_refused:true:learning_completion_refused:failed:completion_refused',
  'and a line that claims to rewrite an agent line the agent was never shown');
select is(pg_temp.refuse('j', 9413, pg_temp.answer(pg_catalog.jsonb_build_array(
    pg_temp.line('Reject agency people', array[1, 2, 4])), '[1, 1, 3, 6]'::jsonb)),
  'completion_refused:stopped:learning_completion_refused:true:learning_completion_refused:failed:completion_refused',
  'and the same example twice');
select is(pg_temp.rc('j', 'cost_micro_usd::text'), '40000', 'each refusal charged the call it was paid for');

-- A valid answer: it keeps the human lines first and byte for byte, and a dismissal made after the cut-off is
-- no reason to refuse the line.
select pg_temp.go('k', 1, 9414, 5000000, pg_temp.tid(61));
select is(pg_temp.kv('k.begin')::jsonb ->> 'prompt_version_id', pg_temp.tid(61)::text,
  'an inactive candidate learning prompt is the one the attempt runs');
select is(pg_temp.kv('k.begin')::jsonb ->> 'prompt_template', 'learning replay fixture candidate template',
  'with its own stored template');
select is(pg_temp.begin_batch(pg_temp.kv('k.replay')::uuid, pg_temp.kv('k.token')::uuid,
  ((pg_temp.kv('k.claim')::jsonb -> 'pending_json' -> 0) ->> 'batchId')::uuid) ->> 'outcome', 'learning_not_ready',
  'a batch is not judged before the replay''s learnings are written');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.ai_runs
  where capability = 'autonomous_sourcing_judgement_replay' and input_manifest_json ->> 'replayId' = %L$q$,
  pg_temp.kv('k.replay'))), '0', 'and no judge AI run was written for it');
select is(pg_temp.complete_learning(pg_temp.kv('k.replay')::uuid, pg_temp.kv('k.token')::uuid,
  (pg_temp.kv('k.begin')::jsonb ->> 'ai_run_id')::uuid,
  pg_catalog.jsonb_build_object('lines', '[]'::jsonb, 'examples', '[0]'::jsonb), 1, 'calculated') ->> 'outcome',
  'invalid_request', 'an answer that is not of the exact shape is an invalid request');
select is(pg_temp.complete_learning(pg_temp.kv('k.replay')::uuid, pg_temp.kv('k.token')::uuid,
  (pg_temp.kv('k.begin')::jsonb ->> 'ai_run_id')::uuid,
  pg_temp.answer('[]'::jsonb, '[1]'::jsonb), 1, 'calculated',
  '{"droppedUncited": 0}'::jsonb) ->> 'outcome', 'invalid_request', 'and so are counts that are not exact');
select is(pg_temp.rc('k', 'learning_status'), 'pending', 'which leave the step pending and the attempt open');
select throws_ok(pg_catalog.format($q$select pg_temp.complete_learning(%L, %L, %L,
  pg_temp.answer('[]'::jsonb, '[1, 3, 6]'::jsonb), -5, 'calculated')$q$, pg_temp.kv('k.replay'),
  pg_temp.kv('k.token'), pg_temp.kv('k.begin')::jsonb ->> 'ai_run_id'), '22023', null, 'an invalid cost is refused');
select is(pg_temp.complete_learning(pg_temp.kv('k.replay')::uuid, pg_catalog.gen_random_uuid(),
  (pg_temp.kv('k.begin')::jsonb ->> 'ai_run_id')::uuid, pg_temp.answer('[]'::jsonb, '[1, 3, 6]'::jsonb), 12000,
  'calculated') ->> 'outcome', 'stale',
  'a completion under a claim that is not the replay''s settles the paid call and keeps nothing');
select is(pg_temp.runs('k') || ':' || pg_temp.rc('k', 'learning_status || '':'' || cost_micro_usd::text'),
  'cancelled:claim_lost:pending:12000', 'the attempt is cancelled and charged and the step is left for the claim that holds it');
select is(pg_temp.begin_learning(pg_temp.kv('k.replay')::uuid, pg_temp.kv('k.token')::uuid) ->> 'attempt_number', '2',
  'the step may begin its second attempt');
select pg_temp.keep('k.run2', pg_temp.begin_learning(pg_temp.kv('k.replay')::uuid, pg_temp.kv('k.token')::uuid)::text);
select is(pg_temp.kv('k.run2')::jsonb ->> 'outcome', 'stale', 'once, while it is open');
select is(pg_temp.rc('k', 'learning_attempt_count::text'), '2', 'two attempts are consumed');
select pg_temp.keep('k.ai2', pg_temp.q(pg_catalog.format($q$select run_row.id::text from app.ai_runs as run_row
  where run_row.capability = 'autonomous_sourcing_learning_replay' and run_row.idempotency_key = %L$q$,
  'autonomous-sourcing-learning-replay:' || pg_temp.kv('k.replay') || ':2')));
select is(pg_temp.complete_learning(pg_temp.kv('k.replay')::uuid, pg_temp.kv('k.token')::uuid,
  pg_temp.kv('k.ai2')::uuid,
  pg_temp.answer(pg_catalog.jsonb_build_array(
    pg_temp.line('Old agent lesson about agencies', array[1, 2, 4]),
    pg_temp.line('Reject people from agencies', array[2, 4, 5])), '[1, 3, 6]'::jsonb), 35000, 'calculated',
  '{"droppedUncited": 2, "droppedMixedOutcome": 1, "droppedProtected": 3, "droppedPersonalData": 4, "droppedDuplicate": 5, "droppedDismissed": 6, "droppedOverLimit": 7, "examplesFilled": 1, "humanLinesScreenedOut": 0}'::jsonb),
  '{"outcome": "completed", "human_lines_kept": 2, "agent_lines_written": 2, "examples_written": 3}'::jsonb,
  'a valid answer completes: the human lines kept, two agent lines, three examples; the line dismissed after the cut-off is not refused');
select is(pg_temp.rc('k', 'learnings_json::text')::jsonb, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('origin', 'human', 'text', 'Prefer people who have run payments', 'decisionRefs', '[]'::jsonb),
    pg_catalog.jsonb_build_object('origin', 'human', 'text', 'Staff level beats years of experience', 'decisionRefs', '[]'::jsonb),
    pg_catalog.jsonb_build_object('origin', 'agent', 'text', 'Old agent lesson about agencies', 'decisionRefs', '[1, 2, 4]'::jsonb),
    pg_catalog.jsonb_build_object('origin', 'agent', 'text', 'Reject people from agencies', 'decisionRefs', '[2, 4, 5]'::jsonb)),
  'the replay''s learnings are the human lines first, in order, then the agent''s, each with its snapshot numbers');
select is(pg_temp.q(pg_catalog.format($q$select (replay_row.learnings_json -> 0 ->> 'text' = line_one.display_text
    and replay_row.learnings_json -> 1 ->> 'text' = line_two.display_text)::text
  from app.autonomous_sourcing_judge_replays as replay_row,
    app.autonomous_sourcing_learning_lines as line_one, app.autonomous_sourcing_learning_lines as line_two
  where replay_row.id = %L and line_one.id = %L and line_two.id = %L$q$, pg_temp.kv('k.replay'),
  pg_temp.tid(8110), pg_temp.tid(8112))), 'true', 'and the human lines are the base version''s, byte for byte');
select is(pg_temp.rc('k', 'examples_json::text')::jsonb, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('decisionRef', 1, 'kind', 'reject'),
    pg_catalog.jsonb_build_object('decisionRef', 3, 'kind', 'overrule'),
    pg_catalog.jsonb_build_object('decisionRef', 6, 'kind', 'approval')),
  'the examples carry the kind the snapshot gives each decision');
select is(pg_temp.rc('k', 'concat_ws('','', learning_status, human_lines_kept, agent_lines_written, examples_written, examples_filled, dropped_uncited, dropped_mixed_outcome, dropped_protected, dropped_personal_data, dropped_duplicate, dropped_dismissed, dropped_over_limit, human_lines_screened_out, cost_micro_usd, learning_cost_micro_usd, learning_attempt_count)'),
  'completed,2,2,3,1,2,1,3,4,5,6,7,0,47000,47000,2', 'its counts are stored, and its cost is the cancelled call and this one');
select is(pg_temp.q(pg_catalog.format($q$select (run_row.prompt_version_id = '00000000-0000-4000-8000-000003560061')::text
  from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.kv('k.ai2'))), 'true', 'the AI run names the candidate row');
select is(pg_temp.runs('k'), 'cancelled:claim_lost,succeeded:-', 'the first attempt''s run was cancelled and the second succeeded');
select is(pg_temp.q(pg_catalog.format($q$select (run_row.output_json is null)::text || ':' || run_row.cost_micro_usd::text || ':' || run_row.cost_calculation_status
  from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.kv('k.ai2'))), 'true:35000:calculated',
  'the run keeps its cost and no answer: the text is on the replay row only');
select is(pg_temp.complete_learning(pg_temp.kv('k.replay')::uuid, pg_temp.kv('k.token')::uuid,
  pg_temp.kv('k.ai2')::uuid, pg_temp.answer('[]'::jsonb, '[1, 3, 6]'::jsonb), 1, 'calculated') ->> 'outcome', 'replayed',
  'completing the closed attempt again is replayed');
select is(pg_temp.begin_learning(pg_temp.kv('k.replay')::uuid, pg_temp.kv('k.token')::uuid) ->> 'outcome', 'already_completed',
  'and a begin after completion answers that the step is complete, with no call');
select is(pg_temp.rc('k', 'cost_micro_usd::text'), '47000', 'and neither charged anything');
select is(pg_temp.end_with('k') ->> 'outcome', 'finalized', 'the replay is finalized');
select is(pg_temp.rc('k', 'status || '':'' || coalesce(stop_reason, ''-'')'), 'completed:-',
  'with no stop reason: the learning step finished and the judge stage never ran');

-- ---------------------------------------------------------------------------
-- Retries, a lapsed lease, the cost cap, consent
-- ---------------------------------------------------------------------------

select pg_temp.go('l', 11, 9415);
select is(pg_temp.kv('l.begin')::jsonb ->> 'outcome', 'admitted', 'Role S: the first attempt is admitted');
select is(pg_temp.record_learning(pg_temp.kv('l.replay')::uuid, (pg_temp.kv('l.begin')::jsonb ->> 'ai_run_id')::uuid,
  'output_invalid', null, null, 'unknown'), '{"outcome": "retry", "stop_reason": null}'::jsonb,
  'an invalid first answer is asked once more');
select is(pg_temp.rc('l', 'cost_micro_usd::text || '':'' || learning_cost_micro_usd::text'), '250000:250000',
  'and charged the learning reserve, the cost being unknown');
select is(pg_temp.q(pg_catalog.format($q$select status::text || ':' || (claim_token is null)::text from app.job_runs
  where subject_id = %L$q$, pg_temp.kv('l.replay'))), 'pending:true', 'the job is handed back for the next step');
select pg_temp.keep('l.claim2', pg_temp.claim(pg_temp.kv('l.replay')::uuid)::text);
select is(pg_temp.kv('l.claim2')::jsonb ->> 'outcome', 'claimed', 'the next step claims it');
select pg_temp.keep('l.begin2', pg_temp.begin_learning(pg_temp.kv('l.replay')::uuid,
  (pg_temp.kv('l.claim2')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.kv('l.begin2')::jsonb ->> 'attempt_number', '2', 'and begins attempt 2');
select is(pg_temp.record_learning(pg_temp.kv('l.replay')::uuid, (pg_temp.kv('l.begin2')::jsonb ->> 'ai_run_id')::uuid,
  'output_invalid', null, null, 'unknown'), '{"outcome": "stopped", "stop_reason": "learning_output_invalid"}'::jsonb,
  'a second invalid answer stops the learning step');
select is(pg_temp.runs('l'), 'failed:learning_output_invalid,failed:learning_output_invalid',
  'with exactly two AI runs');
select is(pg_temp.begin_learning(pg_temp.kv('l.replay')::uuid, (pg_temp.kv('l.claim2')::jsonb ->> 'claim_token')::uuid) ->> 'stop_reason',
  'learning_output_invalid', 'a third begin answers the stop and calls nothing');
select is(pg_temp.runs('l'), 'failed:learning_output_invalid,failed:learning_output_invalid', 'still two');
select is(pg_temp.rc('l', 'cost_micro_usd::text || '':'' || learning_cost_micro_usd::text'), '500000:500000',
  'both calls are charged');
select is(pg_temp.finalize(pg_temp.kv('l.replay')::uuid, (pg_temp.kv('l.claim2')::jsonb ->> 'claim_token')::uuid, null) ->> 'outcome',
  'finalized', 'the replay is finalized with no stop reason passed');
select is(pg_temp.rc('l', 'status || '':'' || stop_reason'), 'completed:learning_output_invalid',
  'and ends with the learning step''s stop reason');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.autonomous_sourcing_judge_replay_results
  where replay_id = %L and status = 'not_reached'$q$, pg_temp.kv('l.replay'))), '3', 'the three results were never judged');

-- The whole sequence of an invalid first answer, in the order the step runs it: the record door hands the job
-- back itself, so a release under the old claim is refused and the next step claims, begins and completes.
select pg_temp.go('l2', 1, 9441);
select is(pg_temp.kv('l2.begin')::jsonb ->> 'outcome', 'admitted', 'a replay is begun for its first attempt');
select is(pg_temp.record_learning(pg_temp.kv('l2.replay')::uuid, (pg_temp.kv('l2.begin')::jsonb ->> 'ai_run_id')::uuid,
  'output_invalid', null, null, 'unknown') ->> 'outcome', 'retry', 'an invalid first answer answers retry');
select is(pg_temp.release(pg_temp.kv('l2.replay')::uuid, pg_temp.kv('l2.token')::uuid) ->> 'outcome', 'stale',
  'the release door refuses the old claim, the job being pending: the step must not release after a retry');
select pg_temp.keep('l2.claim2', pg_temp.claim(pg_temp.kv('l2.replay')::uuid)::text);
select is(pg_temp.kv('l2.claim2')::jsonb ->> 'outcome', 'claimed', 'the next step claims the replay');
select pg_temp.keep('l2.begin2', pg_temp.begin_learning(pg_temp.kv('l2.replay')::uuid,
  (pg_temp.kv('l2.claim2')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.kv('l2.begin2')::jsonb ->> 'attempt_number', '2', 'and begins attempt 2');
select is(pg_temp.complete_learning(pg_temp.kv('l2.replay')::uuid, (pg_temp.kv('l2.claim2')::jsonb ->> 'claim_token')::uuid,
  (pg_temp.kv('l2.begin2')::jsonb ->> 'ai_run_id')::uuid,
  pg_temp.answer(pg_catalog.jsonb_build_array(pg_temp.line('Reject people from agencies', array[2, 4, 5])), '[1, 3, 6]'::jsonb),
  30000, 'calculated') ->> 'outcome', 'completed', 'the second attempt completes the step');
select is(pg_temp.release(pg_temp.kv('l2.replay')::uuid, (pg_temp.kv('l2.claim2')::jsonb ->> 'claim_token')::uuid) ->> 'outcome',
  'released', 'and the new claim is released for the judge stage');
select is(pg_temp.end_new(pg_temp.kv('l2.replay')::uuid) ->> 'outcome', 'finalized', 'the replay is ended so the next one may start');

-- A replay that ends without a stop of its own (retries exhausted, never delivered, lost) does not report its
-- learning step as pending: the step was abandoned with it.
select pg_temp.go('d1', 1, 9442);
select is(pg_temp.rc('d1', 'learning_status'), 'pending', 'a learning replay whose first attempt is open is pending');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
  where subject_id = %L$q$, pg_temp.kv('d1.replay')));
select is(pg_temp.dead_letter(pg_temp.kv('d1.replay')::uuid) ->> 'outcome', 'dead_lettered', 'its retries are exhausted');
select is(pg_temp.rc('d1', 'status || '':'' || error_code || '':'' || learning_status'),
  'failed:workflow_retries_exhausted:abandoned', 'the replay failed and its learning step is abandoned');
select is(pg_temp.report(pg_temp.kv('d1.replay')::uuid) -> 'replay_json' -> 'learning' ->> 'status', 'abandoned',
  'and the report says so');
select is(pg_temp.report(pg_temp.kv('d1.replay')::uuid) -> 'replay_json' ->> 'status', 'failed', 'on a failed replay');
select pg_temp.keep('d2.request', pg_temp.live(pg_temp.tid(3101), 9443, 100)::text);
select pg_temp.keep('d2.replay', pg_temp.kv('d2.request')::jsonb ->> 'replay_id');
select is(pg_temp.kv('d2.request')::jsonb ->> 'outcome', 'requested', 'a replay is requested and its event never delivered');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_judge_replays set created_at = pg_catalog.now() - interval '2 hours'
  where id = %L$q$, pg_temp.kv('d2.replay')));
select pg_temp.go('d3', 1, 9444);
select is(pg_temp.rc('d2', 'status || '':'' || error_code || '':'' || learning_status'), 'failed:dispatch_lost:abandoned',
  'the next request ends it as dispatch_lost, with its learning step abandoned');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '2 hours',
  heartbeat_at = pg_catalog.now() - interval '2 hours' where subject_id = %L$q$, pg_temp.kv('d3.replay')));
select pg_temp.keep('d4.request', pg_temp.live(pg_temp.tid(3101), 9445, 100)::text);
select is(pg_temp.kv('d4.request')::jsonb ->> 'outcome', 'requested', 'a replay whose lease lapsed two hours ago is abandoned by the next request');
select is(pg_temp.rc('d3', 'status || '':'' || error_code || '':'' || learning_status'), 'failed:run_lost:abandoned',
  'it ended as run_lost, with its learning step abandoned');
select is(pg_temp.end_new((pg_temp.kv('d4.request')::jsonb ->> 'replay_id')::uuid) ->> 'outcome', 'finalized',
  'the newest replay is ended so the next one may start');

-- The learning state is tied to the replay's own status by a check, whatever wrote the row.
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set learning_status = ''pending'' where id = %L',
  pg_temp.kv('d1.replay'))), '23514',
  'new row for relation "autonomous_sourcing_judge_replays" violates check constraint "autonomous_sourcing_judge_replays_learning_state_check"',
  'an ended replay is never left with its learning step pending');
select pg_temp.keep('e.request', pg_temp.live(pg_temp.tid(3101), 9446, 100)::text);
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set learning_status = ''stopped'', learning_stop_reason = ''cost_cap_reached'' where id = %L',
  pg_temp.kv('e.request')::jsonb ->> 'replay_id')), '23514',
  'new row for relation "autonomous_sourcing_judge_replays" violates check constraint "autonomous_sourcing_judge_replays_learning_state_check"',
  'a queued replay''s learning step is only pending');
select pg_temp.keep('e.claim', pg_temp.claim((pg_temp.kv('e.request')::jsonb ->> 'replay_id')::uuid)::text);
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set learning_status = ''abandoned'' where id = %L',
  pg_temp.kv('e.request')::jsonb ->> 'replay_id')), '23514',
  'new row for relation "autonomous_sourcing_judge_replays" violates check constraint "autonomous_sourcing_judge_replays_learning_state_check"',
  'and a judging replay''s is never abandoned');
select is(pg_temp.finalize((pg_temp.kv('e.request')::jsonb ->> 'replay_id')::uuid,
  (pg_temp.kv('e.claim')::jsonb ->> 'claim_token')::uuid, null) ->> 'outcome', 'finalized',
  'the replay is ended so the next one may start');

-- A lease that lapses with the attempt open: the claim settles it as interrupted and charges the reserve once.
select pg_temp.go('m', 11, 9416);
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
  where subject_id = %L$q$, pg_temp.kv('m.replay')));
select pg_temp.keep('m.claim2', pg_temp.claim(pg_temp.kv('m.replay')::uuid)::text);
select is(pg_temp.runs('m'), 'failed:workflow_interrupted', 'the next claim fails the open attempt as interrupted');
select is(pg_temp.rc('m', 'cost_micro_usd::text || '':'' || learning_cost_micro_usd::text || '':'' || learning_attempt_count::text'),
  '250000:250000:1', 'charges the reserve once and keeps the attempt consumed');
select is(pg_temp.claim(pg_temp.kv('m.replay')::uuid) ->> 'outcome', 'busy', 'another claim now finds the lease live');
select is(pg_temp.rc('m', 'cost_micro_usd::text'), '250000', 'and charges nothing more');
select is(pg_temp.complete_learning(pg_temp.kv('m.replay')::uuid, (pg_temp.kv('m.claim2')::jsonb ->> 'claim_token')::uuid,
  (pg_temp.kv('m.begin')::jsonb ->> 'ai_run_id')::uuid, pg_temp.answer('[]'::jsonb, '[1, 2, 4]'::jsonb), 1, 'calculated') ->> 'outcome',
  'replayed', 'a late completion of the interrupted attempt changes nothing');
select is(pg_temp.record_learning(pg_temp.kv('m.replay')::uuid, (pg_temp.kv('m.begin')::jsonb ->> 'ai_run_id')::uuid,
  'provider_failed', 'provider_timeout', null, 'unknown') ->> 'outcome', 'replayed', 'nor a late record');
select is(pg_temp.rc('m', 'cost_micro_usd::text'), '250000', 'the reserve was charged once');
select pg_temp.keep('m.begin2', pg_temp.begin_learning(pg_temp.kv('m.replay')::uuid,
  (pg_temp.kv('m.claim2')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.kv('m.begin2')::jsonb ->> 'attempt_number', '2', 'the second attempt is begun');
select is(pg_temp.complete_learning(pg_temp.kv('m.replay')::uuid, (pg_temp.kv('m.claim2')::jsonb ->> 'claim_token')::uuid,
  (pg_temp.kv('m.begin2')::jsonb ->> 'ai_run_id')::uuid,
  pg_temp.answer(pg_catalog.jsonb_build_array(pg_temp.line('Reject agency backgrounds', array[1, 2, 3])), '[1, 2, 4]'::jsonb),
  30000, 'calculated') ->> 'outcome', 'completed', 'and completes the step');
select is(pg_temp.rc('m', 'cost_micro_usd::text || '':'' || learning_cost_micro_usd::text'), '280000:280000',
  'with the interrupted call and this one charged');

-- The judge stage reads the replay's own learnings and examples.
select pg_temp.keep('m.batch', pg_temp.begin_batch(pg_temp.kv('m.replay')::uuid,
  (pg_temp.kv('m.claim2')::jsonb ->> 'claim_token')::uuid,
  ((pg_temp.kv('m.claim2')::jsonb -> 'pending_json' -> 0) ->> 'batchId')::uuid)::text);
select is(pg_temp.kv('m.batch')::jsonb ->> 'outcome', 'admitted', 'the judge batch is admitted once the learnings are written');
select is(pg_temp.kv('m.batch')::jsonb -> 'learnings_json', '["S first human line", "S second human line", "Reject agency backgrounds"]'::jsonb,
  'it is given the replay''s lines in order, the human lines first');
select is(pg_temp.kv('m.batch')::jsonb -> 'examples_json', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('kind', 'overrule', 'outcome', 'rejected', 'judgeVerdict', 'strong', 'quickPicks', '["wrong_level"]'::jsonb),
    pg_catalog.jsonb_build_object('kind', 'reject', 'outcome', 'rejected', 'judgeVerdict', 'maybe', 'quickPicks', '["wrong_level"]'::jsonb),
    pg_catalog.jsonb_build_object('kind', 'approval', 'outcome', 'approved', 'judgeVerdict', 'strong', 'quickPicks', '["great_fit"]'::jsonb)),
  'and the examples as decision, what the judge had said and the Member''s quick picks: exactly four keys each, and no note');
select is(pg_temp.kv('m.batch')::jsonb ->> 'learnings_version_id', null, 'no learnings version is claimed for the judgement');
select is((pg_temp.kv('m.batch')::jsonb -> 'learnings_json' || (pg_temp.kv('m.batch')::jsonb -> 'examples_json'))::text ~ 'NOTEMARKER',
  false, 'nothing of the learnings or examples holds a note');
select is(pg_temp.q(pg_catalog.format($q$select (run_row.input_manifest_json ->> 'learningsReplayId' = %1$L)::text || ':'
    || coalesce(run_row.input_manifest_json ->> 'learningsVersionId', '-')
  from app.ai_runs as run_row where run_row.id = %2$L$q$, pg_temp.kv('m.replay'), pg_temp.kv('m.batch')::jsonb ->> 'ai_run_id')),
  'true:-', 'the judge AI run names the replay as the source of its learnings and no learnings version');
select is(pg_temp.settle((pg_temp.kv('m.claim2')::jsonb -> 'pending_json' -> 0 ->> 'batchId')::uuid,
  (pg_temp.kv('m.batch')::jsonb ->> 'batch_claim_token')::uuid, (pg_temp.kv('m.batch')::jsonb ->> 'ai_run_id')::uuid,
  pg_catalog.jsonb_build_array(pg_temp.jrow(59, 'strong', 'strong', 'met', 'met'),
    pg_temp.jrow(60, 'maybe', 'maybe', 'met', 'cant_tell'), pg_temp.jrow(61, 'no', 'no', 'not_met', 'cant_tell')), 50000) ->> 'outcome',
  'settled', 'the batch is settled, three results judged');
select is(pg_temp.finalize(pg_temp.kv('m.replay')::uuid, (pg_temp.kv('m.claim2')::jsonb ->> 'claim_token')::uuid, null) ->> 'outcome',
  'finalized', 'and the replay ends');
select is(pg_temp.rc('m', 'status || '':'' || coalesce(stop_reason, ''-'') || '':'' || cost_micro_usd::text'), 'completed:-:330000',
  'with no stop reason, its cost the learning calls and the batch');

-- The report: counts, no text.
select pg_temp.keep('m.report', pg_temp.report(pg_temp.kv('m.replay')::uuid)::text);
select is(pg_temp.kv('m.report')::jsonb ->> 'outcome', 'loaded', 'the report loads');
select is((pg_temp.kv('m.report')::jsonb -> 'replay_json' -> 'learning') - 'cutoffAt'::text, pg_catalog.jsonb_build_object(
    'testCycleNumber', 2, 'trainingCycleNumber', 1, 'learningPromptVersionId', 'a9000000-0000-4000-8000-000000000001',
    'baseLearningsVersionNumber', 1, 'originalLearningsVersionNumber', 1, 'status', 'completed', 'stopReason', null,
    'attempts', 2, 'costMicroUsd', 280000,
    'counts', pg_catalog.jsonb_build_object('trainingDecisions', 4, 'trainingExcludedConsent', 0, 'skippedBeforeCutoff', 0,
      'humanLinesKept', 2, 'humanLinesScreenedOut', 0, 'agentLinesWritten', 1, 'examplesWritten', 3, 'examplesFilled', 0),
    'dropped', pg_catalog.jsonb_build_object('uncited', 0, 'mixedOutcome', 0, 'protected', 0, 'personalData', 0,
      'duplicate', 0, 'dismissed', 0, 'overLimit', 0)),
  'the learning block is cycle numbers, version numbers, counts and cost');
select is(((pg_temp.kv('m.report')::jsonb -> 'replay_json' -> 'learning' ->> 'cutoffAt')::timestamptz = pg_temp.t(500))::text, 'true',
  'and the cut-off');
select is((pg_temp.kv('m.report')::jsonb -> 'replay_json' ->> 'kind') || ':' || (pg_temp.kv('m.report')::jsonb -> 'replay_json' ->> 'promptVersionId'),
  'learning:a7000000-0000-4000-8000-000000000001', 'the report says which kind and the judge prompt');
select is(pg_temp.kv('m.report')::jsonb -> 'cube_json', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('population', 'queue', 'samePrompt', true, 'original', 'maybe', 'replay', 'maybe', 'human', 'rejected', 'count', 1),
    pg_catalog.jsonb_build_object('population', 'queue', 'samePrompt', true, 'original', 'strong', 'replay', 'strong', 'human', 'approved', 'count', 1),
    pg_catalog.jsonb_build_object('population', 'sample', 'samePrompt', true, 'original', 'no', 'replay', 'no', 'human', 'rejected', 'count', 1)),
  'the cube scores every result as one the judge prompt had judged, so the difference isolates the learnings');
select is((pg_temp.kv('m.report')::text ~ '(S first human line|S second human line|Reject agency backgrounds|NOTEMARKER|REASONMARKER|EVIDENCEMARKER|PROFILEMARKER|Zephyr)')::text,
  'false', 'and no line, note, reason, evidence, profile or name is anywhere in the report');
select is((pg_temp.kv('m.report')::text ~ '00000356(10[0-9]{2}|15[0-9]{2}|20[0-9]{2}|40[0-9]{2}|70[0-9]{2})')::text,
  'false', 'nor a person, snapshot, result, judgement or decision identifier');
select is(pg_temp.q(pg_catalog.format($q$select (learnings_json::text like '%%Reject agency backgrounds%%')::text
  from app.autonomous_sourcing_judge_replays where id = %L$q$, pg_temp.kv('m.replay'))), 'true',
  'while the replay row itself holds its learnings text');
select is((select pg_catalog.count(*)::text from pg_catalog.jsonb_object_keys(pg_temp.kv('m.report')::jsonb)), '4',
  'the report door returns its four values and nothing else');

-- The cost cap: the learning step is admitted only with room for one judge batch.
select pg_temp.go('n', 14, 9417, 450000);
select is(pg_temp.kv('n.begin')::jsonb ->> 'outcome', 'admitted', 'a cap of exactly one learning reserve and one judge reserve admits the first attempt');
select is(pg_temp.record_learning(pg_temp.kv('n.replay')::uuid, (pg_temp.kv('n.begin')::jsonb ->> 'ai_run_id')::uuid,
  'output_invalid', null, null, 'unknown') ->> 'outcome', 'retry', 'whose invalid answer is charged');
select pg_temp.keep('n.claim2', pg_temp.claim(pg_temp.kv('n.replay')::uuid)::text);
select is(pg_temp.begin_learning(pg_temp.kv('n.replay')::uuid, (pg_temp.kv('n.claim2')::jsonb ->> 'claim_token')::uuid) ->> 'stop_reason',
  'cost_cap_reached', 'the second attempt would leave no room for a batch, so the step stops');
select is(pg_temp.runs('n') || ':' || pg_temp.rc('n', 'learning_attempt_count::text'), 'failed:learning_output_invalid:1',
  'with no second AI run');
select is(pg_temp.finalize(pg_temp.kv('n.replay')::uuid, (pg_temp.kv('n.claim2')::jsonb ->> 'claim_token')::uuid, null) ->> 'outcome', 'finalized',
  'the replay is finalized');
select is(pg_temp.rc('n', 'stop_reason'), 'cost_cap_reached', 'with the cap''s own stop reason');

-- Consent withdrawn between the request and the learning step.
select pg_temp.live(pg_temp.tid(3113), 9418, 100);
select pg_temp.keep('o.replay', pg_temp.q($q$select id::text from app.autonomous_sourcing_judge_replays
  where role_id = '00000000-0000-4000-8000-000003563113' and status = 'queued'$q$));
select pg_temp.keep('o.claim', pg_temp.claim(pg_temp.kv('o.replay')::uuid)::text);
select pg_sleep(0.05);
select pg_temp.x($q$insert into app.company_data_use_policies (company_id, training_use, basis_code, effective_from,
  recorded_by_member_id, recorded_at) values ('00000000-0000-4000-8000-000003560025', 'denied', 'client_instruction',
  pg_catalog.clock_timestamp(), '00000000-0000-4000-8000-000003560011', pg_catalog.clock_timestamp())$q$);
select pg_temp.keep('o.begin', pg_temp.begin_learning(pg_temp.kv('o.replay')::uuid,
  (pg_temp.kv('o.claim')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.kv('o.begin')::jsonb ->> 'stop_reason', 'consent_withdrawn',
  'a Company that withdrew its consent after the request stops the step');
select is(pg_temp.q(pg_catalog.format($q$select count(*)::text from app.ai_runs where capability = 'autonomous_sourcing_learning_replay'
  and input_manifest_json ->> 'replayId' = %L$q$, pg_temp.kv('o.replay'))), '0', 'before any AI run is written');
select is(pg_temp.finalize(pg_temp.kv('o.replay')::uuid, (pg_temp.kv('o.claim')::jsonb ->> 'claim_token')::uuid, null) ->> 'outcome', 'finalized',
  'the replay is finalized');
select is(pg_temp.q(pg_catalog.format($q$select stop_reason || ':' || cost_micro_usd::text || ':' || learning_status
  from app.autonomous_sourcing_judge_replays where id = %L$q$, pg_temp.kv('o.replay'))), 'consent_withdrawn:0:stopped',
  'with the stop reason and no cost');


-- ---------------------------------------------------------------------------
-- The base learnings, and the same context as the real learning agent's
-- ---------------------------------------------------------------------------

-- Role G pinned no learnings: the newest version created before the cut-off is the base, and the later one
-- is ignored. Role H has none.
select pg_temp.keep('g.replay', pg_temp.live(pg_temp.tid(3107), 9419, 100) ->> 'replay_id');
select is(pg_temp.rc('g', 'right(learnings_version_id::text, 4)'), '8171',
  'Role G: the base is the version written before the cut-off');
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_learning_replay_context_json(%L) -> ''lines'' ->> 0',
  pg_temp.kv('g.replay'))) || ':' || pg_temp.q(pg_catalog.format(
  'select jsonb_array_length(private.autonomous_sourcing_learning_replay_context_json(%L) -> ''lines'')::text', pg_temp.kv('g.replay'))),
  '{"text": "G human line", "number": 1, "origin": "human"}:1', 'whose one human line is the context''s only line');
select is(pg_temp.end_new(pg_temp.kv('g.replay')::uuid) ->> 'outcome', 'finalized', 'the replay of Role G is ended');
select pg_temp.keep('h.replay', pg_temp.live(pg_temp.tid(3108), 9420, 100) ->> 'replay_id');
select is(pg_temp.rc('h', 'coalesce(learnings_version_id::text, ''none'')'), 'none', 'Role H: there is no base');
select is(pg_temp.q(pg_catalog.format($q$select (c -> 'lines')::text || (c -> 'dismissedLines')::text || (c -> 'limits')::text
  from (select private.autonomous_sourcing_learning_replay_context_json(%L) as c) as context_row$q$, pg_temp.kv('h.replay'))),
  '[][]{"lines": 15, "examples": 10, "humanLines": 0}', 'and the context holds no lines and no dismissals');
select is(pg_temp.end_new(pg_temp.kv('h.replay')::uuid) ->> 'outcome', 'finalized', 'the replay of Role H is ended');

-- Role X: the real learning agent read the Role before its test cycle existed. The replay's context is the
-- same JSON: the same keys and the same values.
select pg_temp.keep('x.replay', pg_temp.live(pg_temp.tid(3112), 9421, 100) ->> 'replay_id');
select is(pg_temp.q(pg_catalog.format($q$select string_agg(distinct entry.key, ',' order by entry.key)
  from (select jsonb_object_keys(private.autonomous_sourcing_learning_replay_context_json(%L)) as key) as entry$q$,
  pg_temp.kv('x.replay'))), 'decisions,dismissedLines,limits,lines,roleBrain',
  'the replay''s context has the keys of PRO-647''s begin door''s');
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_learning_replay_context_json(%L)::text$q$, pg_temp.kv('x.replay'))),
  (pg_temp.kv('real.begin')::jsonb -> 'context_json')::text,
  'and the same values, for a Role whose run and replay read the same decisions, base version, dismissals, Role Brain and limits');
select is(pg_temp.kv('real.begin')::jsonb -> 'context_json' -> 'decisions' -> 0 ->> 'number', '1',
  'the real door''s context is not empty');
select is(pg_temp.end_new(pg_temp.kv('x.replay')::uuid) ->> 'outcome', 'finalized', 'the replay of Role X is ended');

-- ---------------------------------------------------------------------------
-- A prompt replay beside a learning replay
-- ---------------------------------------------------------------------------

select pg_temp.keep('p.request', pg_temp.as_role('provena_release_operator', pg_catalog.format(
  'select * from private.request_autonomous_sourcing_judge_replay(%L, %L, %L, %L, 100, 5000000::bigint, %L, %L, false)',
  pg_temp.tid(11), '00000000-0000-4000-8000-000000035601', 'a7000000-0000-4000-8000-000000000001', pg_temp.tid(3101),
  pg_temp.tid(9422), pg_catalog.gen_random_uuid()))::text);
select is(pg_temp.kv('p.request')::jsonb ->> 'outcome', 'requested', 'a prompt replay is requested as before');
select is(pg_temp.live(pg_temp.tid(3101), 9423, 100) ->> 'outcome', 'replay_active',
  'and a learning request beside it is refused');
select pg_temp.keep('p.claim', pg_temp.claim((pg_temp.kv('p.request')::jsonb ->> 'replay_id')::uuid)::text);
select is(pg_temp.begin_learning((pg_temp.kv('p.request')::jsonb ->> 'replay_id')::uuid,
  (pg_temp.kv('p.claim')::jsonb ->> 'claim_token')::uuid) ->> 'outcome', 'not_applicable',
  'a prompt replay''s learning step is not applicable');
select is(pg_temp.finalize((pg_temp.kv('p.request')::jsonb ->> 'replay_id')::uuid,
  (pg_temp.kv('p.claim')::jsonb ->> 'claim_token')::uuid, 'learning_output_invalid') ->> 'outcome', 'invalid_request',
  'and it cannot end with a learning stop reason');
select is(pg_temp.finalize((pg_temp.kv('p.request')::jsonb ->> 'replay_id')::uuid,
  (pg_temp.kv('p.claim')::jsonb ->> 'claim_token')::uuid, 'cost_cap_reached') ->> 'outcome', 'finalized',
  'while the stop reasons of the judge stage still end it');
select is(pg_temp.q(pg_catalog.format($q$select kind || ':' || coalesce(learning_status, '-') || ':' || stop_reason || ':'
    || (learnings_version_id is null)::text || ':' || learning_attempt_count::text
  from app.autonomous_sourcing_judge_replays where id = %L$q$, pg_temp.kv('p.request')::jsonb ->> 'replay_id')),
  'prompt:-:cost_cap_reached:true:0', 'a prompt replay''s row has none of the learning state');
select is(pg_temp.report((pg_temp.kv('p.request')::jsonb ->> 'replay_id')::uuid) -> 'replay_json' -> 'learning', 'null'::jsonb,
  'and its report has no learning block');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set learning_status = ''pending'' where id = %L',
  pg_temp.kv('p.request')::jsonb ->> 'replay_id')), '23514', null, 'a prompt replay cannot hold learning state');
select throws_ok(pg_catalog.format('select pg_temp.x(%L)', pg_catalog.format(
  'update app.autonomous_sourcing_judge_replays set stop_reason = ''consent_withdrawn'' where id = %L',
  pg_temp.kv('p.request')::jsonb ->> 'replay_id')), '23514', null, 'nor end with a learning stop reason');

-- ---------------------------------------------------------------------------
-- The replay line of the outcome metrics, and what no replay moves
-- ---------------------------------------------------------------------------

select is(pg_temp.m(pg_temp.tid(3111), pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 2, "ai": {"chargedMicroUsd": 830000, "knownMicroUsd": 80000, "unknownCount": 3}}'::jsonb,
  'Role S''s replay line counts its two replays and includes the learning calls: 500,000 and 280,000 charged for the learning steps, 50,000 for the batch');
select is(pg_temp.q($q$select (spend_row.replay_count::text || ':' || spend_row.ai_charged::text || ':' || spend_row.ai_known::text || ':' || spend_row.ai_unknown::text)
  from private.autonomous_sourcing_replay_spend_between('00000000-0000-4000-8000-000003563111', null, pg_catalog.now()) as spend_row$q$),
  '2:830000:80000:3', 'which is the helper''s one row');
select is((pg_temp.m(pg_temp.tid(3111), pg_temp.t(0), 90) #- '{engine,replay}')::text, pg_temp.kv('outcome_s0'),
  'and with that line removed, everything else of Role S''s outcome figures is what it was before any replay');
select is(pg_temp.q($q$select private.autonomous_sourcing_month_spend_micro_usd('00000000-0000-4000-8000-000003563111')::text$q$),
  pg_temp.kv('spend_s0'), 'the Role''s month spend is unchanged: the replay''s learning calls are not part of it');
select is(pg_temp.m(pg_temp.tid(3114), pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 1, "ai": {"chargedMicroUsd": 250000, "knownMicroUsd": 0, "unknownCount": 1}}'::jsonb,
  'Role L''s line holds the one learning attempt that was paid for and stopped at the cap');
select is(pg_temp.m(pg_temp.tid(3113), pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 1, "ai": {"chargedMicroUsd": 0, "knownMicroUsd": 0, "unknownCount": 0}}'::jsonb,
  'and Role K''s, whose step stopped before any call, shows the replay with no cost');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.ai_runs
  where capability = 'autonomous_sourcing_learning_replay' and idempotency_key like 'autonomous-sourcing-learning:%'$q$), '0',
  'no learning replay run carries the key of a real learning run');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.ai_runs
  where capability = 'autonomous_sourcing_learning' and idempotency_key like 'autonomous-sourcing-learning-replay:%'$q$), '0',
  'and no real learning run carries the key of a replay');

select is(pg_temp.learnings_state(), pg_temp.kv('learnings0'),
  'across every replay above, the Role''s learnings pointer, versions, lines, citations, examples, dismissals, runs and run decisions are byte for byte what they were');
select is(pg_temp.product_state(), pg_temp.kv('product0'),
  'and so are the judgements, batches, decisions, candidacies, cycles, results, the engine''s AI runs and the Role''s month spend');
select is(pg_temp.prompt_state(), pg_temp.kv('prompts0'),
  'and so is every prompt row, the inactive candidate''s activation included');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.ai_prompt_versions
  where capability = 'autonomous_sourcing_learning' and activated_at is not null and retired_at is null$q$), '1',
  'and version 1 is still the only active learning prompt');
select is(pg_temp.q($q$select (activated_at is null)::text from app.ai_prompt_versions where id = '00000000-0000-4000-8000-000003560061'$q$),
  'true', 'while the candidate that was replayed is still inactive');
select is(pg_temp.q($q$select string_agg(proc_row.proname || ':' || proc_row.provolatile::text, ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
  where namespace_row.nspname = 'private' and proc_row.proname in (
    'read_autonomous_sourcing_judge_replay_report', 'autonomous_sourcing_learning_replay_context_json',
    'autonomous_sourcing_replay_decided_cycles', 'request_autonomous_sourcing_learning_replay',
    'begin_autonomous_sourcing_judge_replay_learning')$q$),
  'autonomous_sourcing_learning_replay_context_json:s,autonomous_sourcing_replay_decided_cycles:s,begin_autonomous_sourcing_judge_replay_learning:v,read_autonomous_sourcing_judge_replay_report:s,request_autonomous_sourcing_learning_replay:v',
  'the report door and the helpers a dry run reads are stable, so they take no lock and wait for none; the request door and the worker doors write');
select is(pg_temp.q($q$select lock_version::text from app.autonomous_sourcing_learnings where role_id = '00000000-0000-4000-8000-000003563101'$q$), '3',
  'Role A''s learnings pointer was never locked or moved by any replay: its lock version is still 3');

-- A learning prompt retired between the request and the learning step is unavailable at the step. The row is
-- retired here, in this rolled back suite, as the activation migration's counterpart would.
select pg_temp.keep('u.replay', pg_temp.live(pg_temp.tid(3108), 9424, 100) ->> 'replay_id');
select pg_temp.keep('u.claim', pg_temp.claim(pg_temp.kv('u.replay')::uuid)::text);
select pg_temp.x($q$update app.ai_prompt_versions set retired_at = pg_catalog.now()
  where id = 'a9000000-0000-4000-8000-000000000001'$q$);
select is(pg_temp.begin_learning(pg_temp.kv('u.replay')::uuid, (pg_temp.kv('u.claim')::jsonb ->> 'claim_token')::uuid) ->> 'stop_reason',
  'learning_prompt_unavailable', 'the step stops and writes no AI run');
select is(pg_temp.finalize(pg_temp.kv('u.replay')::uuid, (pg_temp.kv('u.claim')::jsonb ->> 'claim_token')::uuid, null) ->> 'outcome',
  'finalized', 'the replay is finalized');
select is(pg_temp.q(pg_catalog.format($q$select stop_reason || ':' || cost_micro_usd::text from app.autonomous_sourcing_judge_replays where id = %L$q$,
  pg_temp.kv('u.replay'))), 'learning_prompt_unavailable:0', 'with the step''s own reason and no cost');

select * from finish();
rollback;
