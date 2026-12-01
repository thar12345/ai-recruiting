-- PRO-794. The fit kind of the operator judge replay: the request door selects the decisions of a Role that
-- allowed training use with the batch judge replay's own rules (except the projection, which the fit judge
-- rebuilds from the snapshot) and refuses a request whose accepted maximum is below four calls a decision;
-- the worker doors pin the Role's brief once, admit each call of one profile against the replay's own
-- cost cap, settle a repair turn, a judged or an invalid answer storing only readings, their basis, hit keys,
-- verdicts, turns, rank and confidence, charge a crash once and never resend it; the report door returns
-- counts; and the replay spend line counts a fit replay's calls without changing the batch judge's.
--
-- A statement of this suite is one transaction, so every Role, brief, policy and replay it writes is undone
-- with it. The suite is the pgTAP session's non-superuser role, which switches to the table owner for each
-- fixture statement. Every time is relative to the start of the transaction, which is the request's as-of
-- time. Every Role that approves results sets the weekly approval target to its ceiling, so the weekly
-- hold never depends on the clock.
begin;
select plan(174);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
grant provena_release_operator to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000037501'),
  ('00000000-0000-4000-8000-000000037502');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000375' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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

create function pg_temp.trap(p_sql text) returns text language plpgsql as $function$
declare caller text := current_user;
begin
  execute pg_catalog.format('set local role %I', 'provena_migrator');
  begin
    execute p_sql;
    execute pg_catalog.format('set local role %I', caller);
    return 'accepted';
  exception when others then
    execute pg_catalog.format('set local role %I', caller);
    return sqlstate;
  end;
end
$function$;
grant execute on function pg_temp.trap(text) to public;

-- The operator door, answered as its row's JSON. The correlation id is always fresh.
create function pg_temp.req(p_prompt uuid, p_role uuid, p_max integer, p_cap bigint, p_accepted integer,
  p_key uuid, p_dry boolean, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default '00000000-0000-4000-8000-000000037501') returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_release_operator', pg_catalog.format(
    'select * from private.request_autonomous_sourcing_fit_judge_replay(%L, %L, %L, %L, %L, %L::bigint, %L, %L, %L, %L)',
    p_actor, p_auth, p_prompt, p_role, p_max, p_cap, p_accepted, p_key, pg_catalog.gen_random_uuid(), p_dry))
$function$;
-- The counts of a request's answer.
create function pg_temp.counts(p_doc jsonb) returns text language sql immutable as $function$
  select pg_catalog.concat_ws(',', p_doc ->> 'outcome', p_doc ->> 'scope_count', p_doc ->> 'selected_count',
    p_doc ->> 'excluded_consent_count', p_doc ->> 'skipped_redacted_count',
    p_doc ->> 'skipped_suppressed_count', p_doc ->> 'estimated_batch_count',
    p_doc ->> 'estimated_max_model_calls', p_doc ->> 'estimated_max_cost_micro_usd')
$function$;
grant execute on function pg_temp.req(uuid, uuid, integer, bigint, integer, uuid, boolean, uuid, uuid),
  pg_temp.counts(jsonb) to public;

-- The worker doors, answered as JSON.
create function pg_temp.claim(p_replay uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.claim_autonomous_sourcing_fit_judge_replay(%L)', p_replay))
$function$;
create function pg_temp.pin(p_replay uuid, p_token uuid, p_brief uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.pin_autonomous_sourcing_fit_judge_replay_brief(%L, %L, %L)',
    p_replay, p_token, p_brief))
$function$;
create function pg_temp.begin_call(p_replay uuid, p_token uuid, p_batch uuid, p_repair uuid default null)
returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.begin_autonomous_sourcing_fit_judge_replay_batch(%L, %L, %L, %L)',
    p_replay, p_token, p_batch, p_repair))
$function$;
create function pg_temp.settle(p_batch uuid, p_token uuid, p_run uuid, p_kind text, p_row jsonb,
  p_rejections jsonb, p_error text, p_cost bigint, p_cost_status text) returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.settle_autonomous_sourcing_fit_judge_replay_batch(%L, %L, %L, %L, %L::jsonb, %L::jsonb, %L, 10000, 2000, %L::bigint, %L)',
    p_batch, p_token, p_run, p_kind, p_row, p_rejections, p_error, p_cost, p_cost_status))
$function$;
create function pg_temp.release(p_replay uuid, p_token uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.release_autonomous_sourcing_judge_replay(%L, %L)', p_replay, p_token))
$function$;
create function pg_temp.finalize(p_replay uuid, p_token uuid, p_stop text) returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.finalize_autonomous_sourcing_fit_judge_replay(%L, %L, %L)', p_replay, p_token, p_stop))
$function$;
create function pg_temp.dead_letter(p_replay uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.dead_letter_autonomous_sourcing_judge_replay(%L)', p_replay))
$function$;
create function pg_temp.report(p_replay uuid, p_compare uuid default null) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_release_operator', pg_catalog.format(
    'select * from private.read_autonomous_sourcing_fit_judge_replay_report(%L, %L)', p_replay, p_compare))
$function$;
create function pg_temp.base_report(p_replay uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_release_operator', pg_catalog.format(
    'select * from private.read_autonomous_sourcing_judge_replay_report(%L)', p_replay))
$function$;
grant execute on function pg_temp.claim(uuid), pg_temp.pin(uuid, uuid, uuid),
  pg_temp.begin_call(uuid, uuid, uuid, uuid),
  pg_temp.settle(uuid, uuid, uuid, text, jsonb, jsonb, text, bigint, text), pg_temp.release(uuid, uuid),
  pg_temp.finalize(uuid, uuid, text), pg_temp.dead_letter(uuid), pg_temp.report(uuid, uuid),
  pg_temp.base_report(uuid) to public;

-- The batch of a result in a replay, as an id, and the state of a result's row.
create function pg_temp.batch_of(p_replay uuid, p_n integer) returns uuid language sql as $function$
  select batch_id from app.autonomous_sourcing_judge_replay_results
  where replay_id = p_replay and result_id = pg_temp.tid(2000 + p_n)
$function$;
create function pg_temp.rs(p_replay uuid, p_n integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', result_row.status,
    result_row.invalid_reason, result_row.skip_reason, result_row.replay_model_verdict,
    result_row.replay_verdict, result_row.attempt::text, result_row.fit_turns::text,
    result_row.fit_inferred_count::text, result_row.fit_inferred_met_count::text,
    result_row.fit_rank::text, result_row.fit_confidence)
    from app.autonomous_sourcing_judge_replay_results as result_row
    where result_row.replay_id = %L and result_row.result_id = %L$q$, p_replay, pg_temp.tid(2000 + p_n)))
$function$;
create function pg_temp.bs(p_batch uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', batch_row.status,
    batch_row.attempt_count::text, batch_row.cost_micro_usd::text)
    from app.autonomous_sourcing_judge_replay_batches as batch_row where batch_row.id = %L$q$, p_batch))
$function$;
create function pg_temp.rps(p_replay uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', replay_row.status,
    replay_row.stop_reason, replay_row.error_code, replay_row.cost_micro_usd::text,
    coalesce(replay_row.fit_brief_id::text, 'nobrief'))
    from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, p_replay))
$function$;
create function pg_temp.run_state(p_run uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', run_row.status::text,
    run_row.error_code, run_row.cost_calculation_status, run_row.idempotency_key)
    from app.ai_runs as run_row where run_row.id = %L$q$, p_run))
$function$;
grant execute on function pg_temp.batch_of(uuid, integer), pg_temp.rs(uuid, integer),
  pg_temp.bs(uuid), pg_temp.rps(uuid), pg_temp.run_state(uuid) to public;

-- A fingerprint of what a replay must never touch: the engine's judgements, batches, decisions,
-- candidacies, learnings, cycles, the status and lock of each result, the briefs, and the prompt rows.
create function pg_temp.product_state() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.concat_ws('|',
    (select pg_catalog.count(*) from app.autonomous_sourcing_judgements),
    (select pg_catalog.count(*) from app.autonomous_sourcing_judgement_batches),
    (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions),
    (select pg_catalog.count(*) from app.candidacies),
    (select pg_catalog.count(*) from app.autonomous_sourcing_learning_versions),
    (select pg_catalog.count(*) from app.autonomous_sourcing_cycles),
    (select pg_catalog.md5(pg_catalog.string_agg(id::text || status || lock_version::text, ',' order by id))
      from app.autonomous_sourcing_results),
    (select pg_catalog.count(*) from app.autonomous_sourcing_briefs),
    (select pg_catalog.count(*) from app.ai_runs where capability in
      ('autonomous_sourcing_judgement', 'autonomous_sourcing_fit_judge')),
    private.autonomous_sourcing_month_spend_micro_usd('00000000-0000-4000-8000-000003750031'),
    (select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(prompt_row)::text, ',' order by prompt_row.id))
      from app.ai_prompt_versions as prompt_row))$q$)
$function$;
grant execute on function pg_temp.product_state() to public;

-- ---------------------------------------------------------------------------
-- Fixture builders
-- ---------------------------------------------------------------------------

create function pg_temp.mk_role(p_role integer, p_brain integer, p_version integer, p_company integer,
  p_title text) returns void language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_role), pg_temp.tid(p_company), p_title, 'active', 'America/Toronto',
    pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (pg_temp.tid(p_brain), pg_temp.tid(p_role));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (pg_temp.tid(p_version), pg_temp.tid(p_brain), 1, 'human_edit', 1,
    'fitreplay-v1-' || p_role::text, '{}'::jsonb, pg_temp.tid(11),
    case when p_role = 36 then null
      else '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb end);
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

create function pg_temp.mk_target(p_target integer, p_role integer, p_version integer, p_name text)
returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider, provider_company_id,
    name, domain, source_group, status, rank, source_text, source_key,
    mentioned_in_role_brain_version_id, added_by_member_id)
  values (pg_temp.tid(p_target), pg_temp.tid(p_role), 'exa', 'exa-' || p_target::text, p_name,
    'target-' || p_target::text || '.example.test', 'mentioned', 'queued', p_target, p_name,
    pg_catalog.md5(p_target::text) || pg_catalog.md5(p_target::text || 'x'), pg_temp.tid(p_version), null);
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
      'sourceGroup', 'mentioned',
      'rationale', 'Senior engineers who run payment systems at scale.'),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11), pg_temp.tid(p_version));
end
$function$;

-- A completed cycle, created p_created hours before the start of the transaction.
create function pg_temp.mk_cycle(p_cycle integer, p_role integer, p_version integer, p_number integer,
  p_created integer, p_drawn integer)
returns void language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (pg_temp.tid(p_cycle + 100), 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    pg_temp.tid(p_cycle), 'succeeded', 1, 'replay-cycle-' || p_cycle::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_temp.t(p_created));
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, judgement_prompt_version_id,
    queued_count, judged_count, created_at, started_at, completed_at, reject_sample_drawn_at)
  values (pg_temp.tid(p_cycle), pg_temp.tid(p_role), p_number, 'completed', 'manual',
    'a5000000-0000-4000-8000-000000000001', pg_temp.tid(p_version), pg_temp.tid(p_cycle + 100),
    'a7000000-0000-4000-8000-000000000001', 1, 1,
    pg_temp.t(p_created), pg_temp.t(p_created), pg_temp.t(p_created - 1),
    case when p_drawn is not null then pg_temp.t(p_drawn) end);
end
$function$;

create function pg_temp.mk_search(p_search integer, p_role integer, p_cycle integer, p_target integer)
returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id,
    persona_version_id) values (pg_temp.tid(p_search), pg_temp.tid(p_role), pg_temp.tid(p_cycle),
    pg_temp.tid(p_target), pg_temp.tid(p_target + 100));
end
$function$;

-- A person found by a search and judged p_verdict by the cycle at p_judged hours before the start of the
-- transaction. The judgement carries the readings the verdict implies, a reason and an evidence quote
-- that no replay row may ever hold, and the learnings version and projection version it was given.
create function pg_temp.mk_result(p_n integer, p_role integer, p_version integer, p_cycle integer,
  p_search integer, p_target integer, p_verdict text, p_sample boolean, p_judged integer,
  p_learnings uuid default null, p_projection integer default 1) returns void language plpgsql
as $function$
declare
  readings jsonb;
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
  insert into app.people (id, full_name) values (pg_temp.tid(1000 + p_n), 'Zephyr Quillfeather ' || p_n::text);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum, observed_at)
  values (pg_temp.tid(1500 + p_n), pg_temp.tid(1000 + p_n), 5, 'Zephyr Quillfeather ' || p_n::text,
    null, null, null,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'PROFILEMARKER Led card payment systems.'),
    'replay-' || p_n::text, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status, reject_sample, created_at, updated_at)
  values (pg_temp.tid(2000 + p_n), pg_temp.tid(p_role), pg_temp.tid(1000 + p_n),
    pg_temp.tid(1500 + p_n), pg_temp.tid(p_cycle), pg_temp.tid(p_search), pg_temp.tid(p_target),
    case p_verdict when 'no' then 'hidden' else 'queued' end,
    p_sample, pg_temp.t(p_judged), pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, status,
    result_ids, attempt_count, settled_at)
  values (pg_temp.tid(3000 + p_n), pg_temp.tid(p_role), pg_temp.tid(p_cycle), p_n, 'persisted',
    array[pg_temp.tid(2000 + p_n)], 1, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id, attempt,
    status, verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason,
    prompt_version_id, role_brain_version_id, learnings_version_id, profile_snapshot_id,
    projection_version, created_at)
  values (pg_temp.tid(4000 + p_n), pg_temp.tid(p_role), pg_temp.tid(2000 + p_n), pg_temp.tid(p_cycle),
    pg_temp.tid(3000 + p_n), 1, 'judged', p_verdict, p_verdict, readings, '[]'::jsonb,
    'REASONMARKER the profile fits the role.', 'a7000000-0000-4000-8000-000000000001',
    pg_temp.tid(p_version), p_learnings, pg_temp.tid(1500 + p_n), p_projection, pg_temp.t(p_judged));
end
$function$;

-- A Member's decision on a result at p_at hours before the start of the transaction. An approval opens the
-- candidacy the table requires. p_replaces is the number of the decision it supersedes, or null.
create function pg_temp.decide(p_n integer, p_decision_n integer, p_decision text, p_at integer,
  p_replaces integer default null) returns void language plpgsql as $function$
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
      'replay-fixture', null, pg_temp.t(p_at), null, null) as opened;
  end if;
  insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id, cycle_id,
    decision, quick_picks, note, judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
    decided_by_member_id, decided_at, judgement_id)
  values (pg_temp.tid(5000 + p_decision_n), result_row.role_id, result_row.id, result_row.person_id,
    judgement_row.cycle_id, p_decision,
    case p_decision when 'rejected' then array['wrong_level'] else array['great_fit'] end,
    'NOTEMARKER ' || p_decision, judgement_row.verdict, result_row.reject_sample,
    case when p_replaces is not null then pg_temp.tid(5000 + p_replaces) end, candidacy_ref,
    pg_temp.tid(11), pg_temp.t(p_at), judgement_row.id);
  update app.autonomous_sourcing_results set status = p_decision where id = result_row.id;
end
$function$;
grant execute on function pg_temp.mk_role(integer, integer, integer, integer, text),
  pg_temp.mk_target(integer, integer, integer, text),
  pg_temp.mk_cycle(integer, integer, integer, integer, integer, integer),
  pg_temp.mk_search(integer, integer, integer, integer),
  pg_temp.mk_result(integer, integer, integer, integer, integer, integer, text, boolean, integer, uuid, integer),
  pg_temp.decide(integer, integer, text, integer, integer) to public;

-- A brief snapshot of Role p_role of Company p_company over the Role Brain version p_version, with the
-- Company Brain version and the stage the Company has. Must-haves and anti-patterns carry the stable keys of
-- the Role Brain fixture, and p_nice gives the number of nice-to-haves.
create function pg_temp.mk_brief(p_id integer, p_role integer, p_company integer, p_version integer,
  p_company_version integer, p_fingerprint text) returns void language plpgsql as $function$
begin
  insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
    company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
  values (pg_temp.tid(p_id), pg_temp.tid(p_role), 'role_brain', pg_temp.tid(p_version),
    pg_temp.tid(p_company_version),
    (select stage_row.lock_version from app.client_company_stages as stage_row
      where stage_row.company_id = pg_temp.tid(p_company)), 1,
    pg_catalog.jsonb_build_object('schemaVersion', 1,
      'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_role), 'companyId', pg_temp.tid(p_company),
        'title', 'Payments Engineer'),
      'mustHaves', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('id', 'm1', 'sourceKey', 'must_have:1',
          'text', 'Runs payment systems'),
        pg_catalog.jsonb_build_object('id', 'm2', 'sourceKey', 'must_have:2',
          'text', 'Has led engineers')),
      'niceToHaves', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('id', 'n1', 'sourceKey', 'nice_to_have:1',
          'text', 'Maintains an open-source library'),
        pg_catalog.jsonb_build_object('id', 'n2', 'sourceKey', 'nice_to_have:2',
          'text', 'Has mentored engineers')),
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
    p_fingerprint);
end
$function$;
-- A Company with a Company Brain and a client stage, as either may be left out.
create function pg_temp.mk_company_parts(p_company integer, p_brain integer, p_brain_version integer,
  p_with_brain boolean, p_with_stage boolean) returns void language plpgsql as $function$
begin
  if p_with_stage then
    insert into app.client_company_stages (company_id, headcount, source)
    values (pg_temp.tid(p_company), 50, 'provider');
  end if;
  if p_with_brain then
    insert into app.company_brains (id, company_id) values (pg_temp.tid(p_brain), pg_temp.tid(p_company));
    insert into app.company_brain_versions (id, company_brain_id, version_number, source, schema_version,
      content_checksum, section_coverage_json, created_by_member_id)
    values (pg_temp.tid(p_brain_version), pg_temp.tid(p_brain), 1, 'human_edit', 1,
      'fitreplay-company-' || p_company::text, '{}'::jsonb, pg_temp.tid(11));
    update app.company_brains set current_version_id = pg_temp.tid(p_brain_version)
    where id = pg_temp.tid(p_brain);
  end if;
end
$function$;
grant execute on function pg_temp.mk_brief(integer, integer, integer, integer, integer, text),
  pg_temp.mk_company_parts(integer, integer, integer, boolean, boolean) to public;

-- ---------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000037501',
   'fitreplay-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000037502',
   'fitreplay-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Fit Replay Allowed', 'fitreplay-allowed', pg_temp.tid(11)),
  (pg_temp.tid(26), 'Fit Replay Other', 'fitreplay-other', pg_temp.tid(11)),
  (pg_temp.tid(27), 'Fit Replay Denied Later', 'fitreplay-denied-later', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Fit Replay No Brain', 'fitreplay-no-brain', pg_temp.tid(11)),
  (pg_temp.tid(24), 'Fit Replay No Stage', 'fitreplay-no-stage', pg_temp.tid(11)),
  (pg_temp.tid(25), 'Fit Replay No Band', 'fitreplay-no-band', pg_temp.tid(11)),
  (pg_temp.tid(28), 'Fit Replay Unapproved', 'fitreplay-unapproved', pg_temp.tid(11));
insert into app.company_data_use_policies (company_id, training_use, basis_code, effective_from,
  recorded_by_member_id, recorded_at) values
  (pg_temp.tid(21), 'allowed', 'onboarding_clause', pg_temp.t(2000), pg_temp.tid(11), pg_temp.t(2000)),
  (pg_temp.tid(26), 'allowed', 'onboarding_clause', pg_temp.t(2000), pg_temp.tid(11), pg_temp.t(2000)),
  (pg_temp.tid(27), 'allowed', 'onboarding_clause', pg_temp.t(2000), pg_temp.tid(11), pg_temp.t(2000)),
  (pg_temp.tid(27), 'denied', 'client_instruction', pg_temp.t(200), pg_temp.tid(11), pg_temp.t(200));

select pg_temp.mk_company_parts(21, 61, 71, true, true);
select pg_temp.mk_company_parts(26, 62, 72, true, true);
select pg_temp.mk_company_parts(27, 63, 73, true, true);
select pg_temp.mk_company_parts(23, 64, 74, false, true);
select pg_temp.mk_company_parts(24, 65, 75, true, false);
select pg_temp.mk_company_parts(25, 66, 76, true, true);
select pg_temp.mk_company_parts(28, 67, 77, true, true);

select pg_temp.mk_role(31, 41, 51, 21, 'Fit Replay Role One');
select pg_temp.mk_role(32, 42, 52, 26, 'Fit Replay Role Two');
select pg_temp.mk_role(34, 44, 54, 23, 'Fit Replay Role Four');
select pg_temp.mk_role(35, 45, 55, 24, 'Fit Replay Role Five');
select pg_temp.mk_role(36, 46, 56, 25, 'Fit Replay Role Six');
select pg_temp.mk_role(37, 47, 57, 27, 'Fit Replay Role Seven');
select pg_temp.mk_role(38, 48, 58, 28, 'Fit Replay Role Eight');
update app.roles set weekly_approval_target = 50;
-- Role Eight's Role Brain is no longer the approved version.
update app.role_brains set latest_approved_version_id = null where id = pg_temp.tid(48);

-- Role One's learnings, read by the judgement of result 4.
insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
  policy_version_id, created_by_member_id, line_count)
values (pg_temp.tid(81), pg_temp.tid(31), 1, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
  pg_temp.tid(11), 2);
insert into app.autonomous_sourcing_learning_lines (role_id, learnings_version_id, ordinal, stable_key,
  display_text, origin_kind, created_by_member_id) values
  (pg_temp.tid(31), pg_temp.tid(81), 0, 'line:1', 'Prefer people who have run payments', 'human', pg_temp.tid(11)),
  (pg_temp.tid(31), pg_temp.tid(81), 1, 'line:2', 'Staff level beats years of experience', 'human', pg_temp.tid(11));

select pg_temp.mk_target(101, 31, 51, 'Fit Replay Alpha One');
select pg_temp.mk_target(108, 31, 51, 'Fit Replay Alpha Two');
select pg_temp.mk_target(102, 32, 52, 'Fit Replay Beta One');
select pg_temp.mk_target(107, 37, 57, 'Fit Replay Eta One');
select pg_temp.mk_cycle(301, 31, 51, 1, 600, 590);
select pg_temp.mk_cycle(302, 32, 52, 1, 600, null);
select pg_temp.mk_cycle(309, 37, 57, 1, 600, null);
select pg_temp.mk_search(501, 31, 301, 101);
select pg_temp.mk_search(502, 32, 302, 102);
select pg_temp.mk_search(507, 37, 309, 107);

-- Role One's results. Result 7's profile is cleaned up and result 9's person is suppressed. Result 8 was
-- judged under another projection version, which the batch judge's replay excludes and this one does not.
-- Result 16 was approved and the approval undone, so its current decision is not an answer. Result 17 was
-- found by a persona.
select pg_temp.mk_result(1, 31, 51, 301, 501, 101, 'strong', false, 500);
select pg_temp.mk_result(2, 31, 51, 301, 501, 101, 'maybe', false, 500);
select pg_temp.mk_result(3, 31, 51, 301, 501, 101, 'strong', false, 500);
select pg_temp.mk_result(4, 31, 51, 301, 501, 101, 'maybe', false, 500, pg_temp.tid(81));
select pg_temp.mk_result(5, 31, 51, 301, 501, 101, 'no', true, 500);
select pg_temp.mk_result(6, 31, 51, 301, 501, 101, 'no', true, 500);
select pg_temp.mk_result(7, 31, 51, 301, 501, 101, 'strong', false, 500);
select pg_temp.mk_result(8, 31, 51, 301, 501, 101, 'strong', false, 500, null, 2);
select pg_temp.mk_result(9, 31, 51, 301, 501, 101, 'maybe', false, 500);
select pg_temp.mk_result(16, 31, 51, 301, 501, 101, 'strong', false, 500);
select pg_temp.mk_result(17, 31, 51, 301, 501, 101, 'strong', false, 500);
select pg_temp.mk_result(10, 32, 52, 302, 502, 102, 'strong', false, 500);
select pg_temp.mk_result(15, 37, 57, 309, 507, 107, 'strong', false, 500);

select pg_temp.decide(1, 1, 'approved', 400);
select pg_temp.decide(2, 2, 'rejected', 399);
select pg_temp.decide(3, 3, 'approved', 398);
select pg_temp.decide(3, 503, 'rejected', 300, 3);
select pg_temp.decide(4, 4, 'approved', 397);
select pg_temp.decide(5, 5, 'approved', 396);
select pg_temp.decide(6, 6, 'rejected', 395);
select pg_temp.decide(7, 7, 'approved', 394);
select pg_temp.decide(8, 8, 'approved', 393);
select pg_temp.decide(9, 9, 'rejected', 392);
select pg_temp.decide(10, 10, 'approved', 391);
select pg_temp.decide(15, 15, 'approved', 386);
select pg_temp.decide(16, 16, 'approved', 380);
select pg_temp.decide(17, 17, 'approved', 385);
-- The undo of result 16's approval, which supersedes it and is the head of its chain.
insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id, cycle_id,
  decision, quick_picks, note, judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
  decided_by_member_id, decided_at, judgement_id)
select pg_temp.tid(5516), decision_row.role_id, decision_row.result_id, decision_row.person_id,
  decision_row.cycle_id, 'approval_undone', '{}', null, decision_row.judge_verdict,
  decision_row.reject_sample, decision_row.id, decision_row.candidacy_id, pg_temp.tid(11),
  pg_temp.t(370), decision_row.judgement_id
from app.autonomous_sourcing_review_decisions as decision_row
where decision_row.id = pg_temp.tid(5016);
update app.autonomous_sourcing_results set status = 'queued' where id = pg_temp.tid(2016);

update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
  profile_redacted_at = pg_temp.t(450) where id = pg_temp.tid(1507);
insert into app.company_suppressions (id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id)
values (pg_temp.tid(91), pg_temp.tid(21), pg_temp.tid(1009), 'client_dnc', 'cpl_manual', true,
  'member', pg_temp.tid(11));

-- Result 17 was found by a persona of Role One: two target companies, a source and a past employer.
insert into app.autonomous_sourcing_role_personas (id, role_id) values (pg_temp.tid(201), pg_temp.tid(31));
insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number, origin,
  schema_version, spec_json, label, rationale, created_by_member_id)
values (pg_temp.tid(211), pg_temp.tid(31), pg_temp.tid(201), 1, 'human_edit', 2,
  pg_catalog.jsonb_build_object('schemaVersion', 2,
    'titles', pg_catalog.jsonb_build_array('Payments Engineer'),
    'currentEmployers', pg_catalog.jsonb_build_array(pg_temp.tid(101)),
    'employment', 'current',
    'pastEmployers', pg_catalog.jsonb_build_array(pg_temp.tid(108)),
    'locations', pg_catalog.jsonb_build_array('London'),
    'experienceYears', pg_catalog.jsonb_build_object('min', 3, 'max', 8),
    'minTenureMonths', 12, 'educationLevel', 'bachelor'),
  'PERSONALABEL', 'PERSONARATIONALE', pg_temp.tid(11));
insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind, ordinal,
  target_company_id) values
  (pg_temp.tid(211), pg_temp.tid(31), 'source', 0, pg_temp.tid(101)),
  (pg_temp.tid(211), pg_temp.tid(31), 'past', 0, pg_temp.tid(108));
update app.autonomous_sourcing_role_personas set current_version_id = pg_temp.tid(211), lock_version = 1
where id = pg_temp.tid(201);
insert into app.autonomous_sourcing_cycle_role_personas (cycle_id, role_id, persona_id,
  persona_version_id, plan_rank, plan_status, company_searches_planned, market_searches_planned,
  variants_skipped_low_yield, duplicates_skipped)
values (pg_temp.tid(301), pg_temp.tid(31), pg_temp.tid(201), pg_temp.tid(211), 0, 'planned', 0, 1, 0, 0);
insert into app.autonomous_sourcing_persona_searches (id, role_id, cycle_id, persona_id, persona_version_id,
  plan_ordinal, scope, target_company_id, variant_kind, variant_index, fingerprint, query_text,
  num_results, reserve_micro_usd)
values (pg_temp.tid(601), pg_temp.tid(31), pg_temp.tid(301), pg_temp.tid(201), pg_temp.tid(211), 0,
  'market', null, 'title', 0, pg_catalog.md5('fit-replay-s1') || pg_catalog.md5('fit-replay-s2'),
  'payments engineer london', 20, 1000);
update app.autonomous_sourcing_results set role_persona_version_id = pg_temp.tid(211),
  persona_search_id = pg_temp.tid(601), search_id = null
where id = pg_temp.tid(2017);

-- Briefs: two of Role One (one to pin, one that is another), one of Role Two.
select pg_temp.mk_brief(471, 31, 21, 51, 71, pg_catalog.md5('fit-replay-a') || pg_catalog.md5('fit-replay-b'));
select pg_temp.mk_brief(473, 31, 21, 51, 71, pg_catalog.md5('fit-replay-c') || pg_catalog.md5('fit-replay-d'));
select pg_temp.mk_brief(472, 32, 26, 52, 72, pg_catalog.md5('fit-replay-e') || pg_catalog.md5('fit-replay-f'));

-- A prompt row of the fit judge that is not retired, one that is, a copy with another schema, and a
-- prompt row of the batch judge, which is not a fit prompt.
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort)
select pg_temp.tid(65), prompt_row.capability, 2, prompt_row.provider, prompt_row.model_default,
  'fit replay fixture template', prompt_row.output_schema_json, prompt_row.schema_hash,
  prompt_row.reasoning_effort
from app.ai_prompt_versions as prompt_row
where prompt_row.id = 'ad000000-0000-4000-8000-000000000001';
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort, created_at, activated_at, retired_at)
select pg_temp.tid(66), prompt_row.capability, 3, prompt_row.provider, prompt_row.model_default,
  'fit replay retired template', prompt_row.output_schema_json, prompt_row.schema_hash,
  prompt_row.reasoning_effort, pg_temp.t(900), pg_temp.t(800), pg_temp.t(700)
from app.ai_prompt_versions as prompt_row
where prompt_row.id = 'ad000000-0000-4000-8000-000000000001';
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort)
select pg_temp.tid(67), prompt_row.capability, 4, prompt_row.provider, prompt_row.model_default,
  'fit replay other schema template', '{"type": "object"}'::jsonb, pg_catalog.repeat('c', 64),
  prompt_row.reasoning_effort
from app.ai_prompt_versions as prompt_row
where prompt_row.id = 'ad000000-0000-4000-8000-000000000001';
reset role;

-- Rows of the fit replay that are written directly, as the owner: a job run and a replay row.
create function pg_temp.job(p_n integer, p_status text default 'succeeded') returns void language plpgsql as $function$
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
    idempotency_key, input_json, correlation_id, completed_at)
  values (pg_temp.tid(900 + p_n), 'fixture-replay-job', 'bulk', 'autonomous_sourcing_judge_replay',
    pg_temp.tid(910 + p_n), p_status::app.work_status, 1, 'fit-replay-fixture-' || p_n::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_temp.t(1));
end
$function$;
-- The text of an insert of a replay row: its kind, Role, status, stop reason, selected count, accepted
-- calls and brief.
create function pg_temp.replay_sql(p_n integer, p_kind text, p_role integer, p_status text, p_stop text,
  p_selected integer, p_calls integer, p_brief integer, p_error text default null) returns text
language sql as $function$
  select pg_catalog.format($q$insert into app.autonomous_sourcing_judge_replays (id, kind, role_id,
      prompt_version_id, max_decisions, cost_cap_micro_usd, status, stop_reason, error_code, scope_count,
      selected_count, job_run_id, requested_by_member_id, correlation_id, started_at, completed_at,
      fit_max_model_calls, fit_brief_id, created_at)
    values (%L, %L, %L, %L, 10, 1000000, %L, %L, %L, %s, %s, %L, %L, %L, %L, %L, %s, %L, %L)$q$,
    pg_temp.tid(910 + p_n), p_kind, pg_temp.tid(p_role),
    case p_kind when 'fit' then 'ad000000-0000-4000-8000-000000000001'
      else 'a7000000-0000-4000-8000-000000000001' end,
    p_status, p_stop, p_error, p_selected, p_selected, pg_temp.tid(900 + p_n), pg_temp.tid(11),
    pg_catalog.gen_random_uuid(), pg_temp.t(2), pg_temp.t(1), coalesce(p_calls::text, 'null'),
    case when p_brief is not null then pg_temp.tid(p_brief) end, pg_temp.t(2))
$function$;
-- The roles of a list that may execute a function, as text.
create function pg_temp.callable(p_signature text) returns text language sql as $function$
  select coalesce(pg_catalog.string_agg(runtime_role.role_name, ',' order by runtime_role.role_name), '')
  from (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
    ('anon'), ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'),
    ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, p_signature, 'EXECUTE')
$function$;
-- A judged and an invalid row of the settle door for the result numbered p_n.
create function pg_temp.jrow(p_n integer, p_model text, p_final text, p_r1 text, p_r2 text,
  p_basis2 text default 'stated', p_hits text[] default array[]::text[], p_rank integer default 0,
  p_turns integer default 1, p_confidence text default 'high') returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('resultId', pg_temp.tid(2000 + p_n), 'status', 'judged',
    'modelVerdict', p_model, 'verdict', p_final,
    'mustHaves', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('key', 'must_have:1', 'reading', p_r1, 'basis', 'stated'),
      pg_catalog.jsonb_build_object('key', 'must_have:2', 'reading', p_r2, 'basis', p_basis2)),
    'antiPatternHitKeys', pg_catalog.to_jsonb(p_hits), 'fitRank', p_rank, 'confidence', p_confidence,
    'turns', p_turns)
$function$;
create function pg_temp.irow(p_n integer, p_reason text, p_turns integer default 1) returns jsonb
language sql immutable as $function$
  select pg_catalog.jsonb_build_object('resultId', pg_temp.tid(2000 + p_n), 'status', 'invalid',
    'invalidReason', p_reason, 'turns', p_turns)
$function$;
grant execute on function pg_temp.job(integer, text),
  pg_temp.replay_sql(integer, text, integer, text, text, integer, integer, integer, text),
  pg_temp.callable(text),
  pg_temp.jrow(integer, text, text, text, text, text, text[], integer, integer, text),
  pg_temp.irow(integer, text, integer) to public;

select pg_temp.x('select pg_temp.job(1); select pg_temp.job(2); select pg_temp.job(3); select pg_temp.job(4); select pg_temp.job(5); select pg_temp.job(6)');

-- ---------------------------------------------------------------------------
-- 1. Structure
-- ---------------------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261130105750'
    and revision.minimum_runtime_revision = '20261130074140' and revision.release_sha is null),
  'the revision row records the floor the previous head had: no web build calls anything new');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid in ('app.autonomous_sourcing_judge_replays'::pg_catalog.regclass,
      'app.autonomous_sourcing_judge_replay_results'::pg_catalog.regclass)
    and attribute_row.attname in ('fit_max_model_calls', 'fit_brief_id', 'fit_turns',
      'fit_inferred_count', 'fit_inferred_met_count', 'fit_rank', 'fit_confidence')
    and not attribute_row.attisdropped), 7, 'the two replay columns and the five result columns exist');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname in ('autonomous_sourcing_judge_replays_kind_check',
      'autonomous_sourcing_judge_replays_kind_shape_check',
      'autonomous_sourcing_judge_replays_stop_reason_check',
      'autonomous_sourcing_judge_replays_fit_brief_check',
      'autonomous_sourcing_judge_replays_fit_brief_fkey',
      'autonomous_sourcing_judge_replay_results_fit_check',
      'autonomous_sourcing_judge_replay_results_invalid_reason_check',
      'job_runs_autonomous_sourcing_fit_judge_replay_shape_check')
    and constraint_row.convalidated), 8, 'every widened or new check is validated under its name');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_indexes as index_row
  where index_row.indexname = 'autonomous_sourcing_judge_replays_fit_brief_idx'), 1,
  'the pinned brief has its index');

select has_function('private', 'autonomous_sourcing_fit_judge_replay_eligible', array['uuid', 'timestamp with time zone'], 'the selection helper exists');
select has_function('private', 'autonomous_sourcing_fit_judge_replay_persona_json', array['uuid'], 'the persona helper exists');
select has_function('private', 'request_autonomous_sourcing_fit_judge_replay',
  array['uuid', 'uuid', 'uuid', 'uuid', 'integer', 'bigint', 'integer', 'uuid', 'uuid', 'boolean'], 'the request door exists');
select has_function('private', 'read_autonomous_sourcing_fit_judge_replay_report', array['uuid', 'uuid'], 'the report door exists');
select has_function('private', 'claim_autonomous_sourcing_fit_judge_replay', array['uuid'], 'the claim door exists');
select has_function('private', 'pin_autonomous_sourcing_fit_judge_replay_brief', array['uuid', 'uuid', 'uuid'], 'the pin door exists');
select has_function('private', 'begin_autonomous_sourcing_fit_judge_replay_batch', array['uuid', 'uuid', 'uuid', 'uuid'], 'the begin door exists');
select has_function('private', 'settle_autonomous_sourcing_fit_judge_replay_batch',
  array['uuid', 'uuid', 'uuid', 'text', 'jsonb', 'jsonb', 'text', 'integer', 'integer', 'bigint', 'text'], 'the settle door exists');
select has_function('private', 'finalize_autonomous_sourcing_fit_judge_replay', array['uuid', 'uuid', 'text'], 'the finalize door exists');

select is(pg_temp.callable('private.request_autonomous_sourcing_fit_judge_replay(uuid,uuid,uuid,uuid,integer,bigint,integer,uuid,uuid,boolean)'),
  'provena_release_operator', 'only the release operator can request');
select is(pg_temp.callable('private.read_autonomous_sourcing_fit_judge_replay_report(uuid,uuid)'),
  'provena_release_operator', 'only the release operator can read the report');
select is(concat_ws('|',
  pg_temp.callable('private.claim_autonomous_sourcing_fit_judge_replay(uuid)'),
  pg_temp.callable('private.pin_autonomous_sourcing_fit_judge_replay_brief(uuid,uuid,uuid)'),
  pg_temp.callable('private.begin_autonomous_sourcing_fit_judge_replay_batch(uuid,uuid,uuid,uuid)'),
  pg_temp.callable('private.settle_autonomous_sourcing_fit_judge_replay_batch(uuid,uuid,uuid,text,jsonb,jsonb,text,integer,integer,bigint,text)'),
  pg_temp.callable('private.finalize_autonomous_sourcing_fit_judge_replay(uuid,uuid,text)')),
  'provena_worker|provena_worker|provena_worker|provena_worker|provena_worker',
  'only the worker runtime can claim, pin, begin, settle and finalize');
select is(concat_ws('|',
  pg_temp.callable('private.autonomous_sourcing_fit_judge_replay_eligible(uuid,timestamp with time zone)'),
  pg_temp.callable('private.autonomous_sourcing_fit_judge_replay_persona_json(uuid)'),
  pg_temp.callable('private.autonomous_sourcing_replay_spend_between(uuid,timestamp with time zone,timestamp with time zone)')),
  '||', 'the helpers, and the replaced spend helper, are granted to no role');

-- The widened checks: the batch judge's kinds keep their shape, and a fit replay has its own.
select is(pg_temp.trap(pg_temp.replay_sql(5, 'prompt', 32, 'completed', null, 0, 4, null)), '23514',
  'a batch judge replay cannot carry fit columns');
select is(pg_temp.trap(pg_temp.replay_sql(5, 'fit', null, 'completed', 'brief_not_ready', 2, 8, null)), '23514',
  'a fit replay is of one Role');
select is(pg_temp.trap(pg_temp.replay_sql(5, 'fit', 32, 'completed', 'brief_not_ready', 2, 7, null)), '23514',
  'a fit replay holds four calls for each selected decision');
select is(pg_temp.trap(pg_temp.replay_sql(5, 'fit', 32, 'completed', 'rounds_exhausted', 2, 8, null)), '23514',
  'a finished fit replay has a brief unless it stopped for want of one');
select is(pg_temp.trap(pg_temp.replay_sql(5, 'prompt', 32, 'completed', 'brief_not_ready', 2, null, null)), '23514',
  'the brief_not_ready stop reason belongs to a fit replay only');
select is(pg_temp.trap(pg_temp.replay_sql(5, 'fit', 32, 'completed', 'brief_not_ready', 2, 8, null)), 'accepted',
  'a finished fit replay that stopped for want of a brief is accepted');
select is(pg_temp.trap(pg_temp.replay_sql(6, 'prompt', 32, 'completed', 'rounds_exhausted', 2, null, null)), 'accepted',
  'a batch judge replay of the same shape is accepted by the widened checks');
-- ---------------------------------------------------------------------------
-- 2. The request door
-- ---------------------------------------------------------------------------

select is(pg_temp.product_state() is not null, true, 'the product state can be read');
select pg_temp.keep('state0', pg_temp.product_state());
select pg_temp.keep('prompts0', pg_temp.q($q$select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(prompt_row)::text, ',' order by prompt_row.id))
  from app.ai_prompt_versions as prompt_row$q$));

select is(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7001), false,
  pg_temp.tid(12), '00000000-0000-4000-8000-000000037502') ->> 'outcome', 'actor_forbidden',
  'a revoked Member cannot request');
select is(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7001), false,
  pg_temp.tid(11), '00000000-0000-4000-8000-000000037502') ->> 'outcome', 'actor_forbidden',
  'a Member paired with another login cannot request');
select is(pg_catalog.array_agg(pg_temp.req('ad000000-0000-4000-8000-000000000001', args.role_id, args.max_decisions,
    args.cap, args.accepted, args.key, args.dry) ->> 'outcome' order by args.n),
  array_fill('invalid_request'::text, array[8]),
  'every malformed request is invalid')
from (values
  (1, null::uuid, 3, 2000000::bigint, 12, pg_temp.tid(7001), true),
  (2, pg_temp.tid(31), 0, 2000000::bigint, 12, pg_temp.tid(7001), true),
  (3, pg_temp.tid(31), 1001, 2000000::bigint, 12, pg_temp.tid(7001), true),
  (4, pg_temp.tid(31), 3, 0::bigint, 12, pg_temp.tid(7001), true),
  (5, pg_temp.tid(31), 3, 50000001::bigint, 12, pg_temp.tid(7001), true),
  (6, pg_temp.tid(31), 3, 2000000::bigint, -1, pg_temp.tid(7001), true),
  (7, pg_temp.tid(31), 3, 2000000::bigint, 12, null::uuid, false),
  (8, pg_temp.tid(31), null::integer, 2000000::bigint, 12, pg_temp.tid(7001), true)
) as args(n, role_id, max_decisions, cap, accepted, key, dry);
select is(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 199999, 12, pg_temp.tid(7001), true) ->> 'outcome',
  'cost_cap_too_low', 'a cap below the judge''s reserve cannot admit one call');
select is(pg_temp.req('a7000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7001), true) ->> 'outcome',
  'prompt_not_found', 'the batch judge''s prompt is not a fit prompt');
select is(pg_temp.req(pg_temp.tid(4242), pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7001), true) ->> 'outcome',
  'prompt_not_found', 'an unknown prompt is not found');
select is(pg_temp.req(pg_temp.tid(66), pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7001), true) ->> 'outcome',
  'prompt_retired', 'a retired fit prompt cannot be replayed');
select is(pg_temp.req(pg_temp.tid(67), pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7001), true) ->> 'outcome',
  'prompt_schema_unsupported', 'a fit prompt with another schema cannot be replayed');
select is(pg_temp.req(pg_temp.tid(65), pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7001), true) ->> 'outcome',
  'estimated', 'an inactive, unretired fit prompt can be replayed');
select is(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(4243), 3, 2000000, 12, pg_temp.tid(7001), true) ->> 'outcome',
  'role_not_found', 'an unknown Role is not found');
select is(pg_catalog.array_agg(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(role_n), 3, 2000000, 12,
    pg_temp.tid(7001), true) ->> 'outcome' order by role_n),
  array_fill('brief_not_ready'::text, array[4]),
  'a Role with no Company Brain, no client stage, no seniority band or no approved Role Brain has no brief to build')
from (values (34), (35), (36), (38)) as roles(role_n);
select is(pg_temp.counts(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(37), 3, 2000000, 12,
    pg_temp.tid(7001), true)), 'nothing_to_replay,1,0,1,0,0,0',
  'a Company that withdrew training use leaves nothing to replay, and the decision is counted as excluded');

-- The estimate: ten current decisions, the redacted and the suppressed one excluded, the other eight selected,
-- four calls each at the judge's reserve. The projection exclusion of the batch judge's replay does not apply, and
-- the undone approval and the superseded approval are not decisions of the chain's head.
select is(pg_temp.counts(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 1000, 50000000, null,
    pg_temp.tid(7001), true)), 'estimated,10,8,0,1,1,8,32,6400000',
  'an estimate counts every decision, what is excluded and what four calls each would cost');
select is(pg_temp.counts(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 1,
    pg_temp.tid(7001), true)), 'estimated,10,3,0,1,1,3,12,2400000',
  'an estimate answers estimated whatever maximum was named');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.array_agg(pg_catalog.right(eligible_row.result_id::text, 4)
    order by eligible_row.decided_at desc)::text
    from private.autonomous_sourcing_fit_judge_replay_eligible(%L, pg_catalog.now()) as eligible_row
    where eligible_row.exclusion is null$q$, pg_temp.tid(31))), '{2003,2017,2008,2006,2005,2004,2002,2001}',
  'the selection is newest first, keeps the head of each chain, and holds the result judged under another projection');
select is(pg_temp.product_state(), pg_temp.kv('state0'), 'an estimate writes nothing');

-- A real request needs the accepted maximum: it is refused, and the refusal is remembered under its key.
select is(pg_temp.counts(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, null,
    pg_temp.tid(7002), false)), 'estimate_exceeded,10,3,0,1,1,3,12,2400000',
  'a request with no accepted maximum is refused with the fresh figures');
select is(pg_temp.counts(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 11,
    pg_temp.tid(7003), false)), 'estimate_exceeded,10,3,0,1,1,3,12,2400000',
  'a maximum of eleven calls does not cover twelve');
select is(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 11, pg_temp.tid(7003), false) ->> 'outcome',
  'estimate_exceeded', 'the same refusal is answered again under the same key');
select is(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7003), false) ->> 'outcome',
  'idempotency_conflict', 'a key is not reused for another maximum');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_judge_replays
  where kind = 'fit' and role_id = '$q$ || pg_temp.tid(31)::text || $q$'$q$), '0', 'a refused request wrote no replay');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.outbox_events
  where event_type = 'provena/autonomous-sourcing-fit-judge-replay.requested.v1'$q$), '0',
  'a refused request wrote no event');

-- The request: the replay, its results, one event, the job run and an audit row.
select pg_temp.keep('r1', (pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12,
  pg_temp.tid(7004), false) ->> 'replay_id'));
select is(pg_temp.kv('r1') is not null, true, 'a request with the accepted maximum is requested');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', replay_row.kind, replay_row.status,
    replay_row.selected_count::text, replay_row.scope_count::text, replay_row.excluded_consent_count::text,
    replay_row.skipped_redacted_count::text, replay_row.skipped_projection_count::text,
    replay_row.skipped_suppressed_count::text, replay_row.fit_max_model_calls::text,
    replay_row.cost_cap_micro_usd::text, coalesce(replay_row.fit_brief_id::text, 'nobrief'))
    from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('r1'))),
  'fit|queued|3|10|0|1|0|1|12|2000000|nobrief', 'the replay row holds the counts, the accepted calls and no brief yet');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.array_agg(pg_catalog.right(result_row.result_id::text, 4)
    order by result_row.decided_at desc)::text from app.autonomous_sourcing_judge_replay_results as result_row
    where result_row.replay_id = %L$q$, pg_temp.kv('r1'))), '{2003,2017,2008}',
  'the three newest decisions of the chain heads are stored for replay');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', job_row.job_type, job_row.workload_lane,
    job_row.subject_type, job_row.status::text, outbox_row.event_type)
    from app.autonomous_sourcing_judge_replays as replay_row
    join app.job_runs as job_row on job_row.id = replay_row.job_run_id
    join app.outbox_events as outbox_row on outbox_row.id = job_row.workflow_outbox_event_id
    where replay_row.id = %L$q$, pg_temp.kv('r1'))),
  'replay-autonomous-sourcing-fit-judgement-v1|bulk|autonomous_sourcing_judge_replay|pending|provena/autonomous-sourcing-fit-judge-replay.requested.v1',
  'the job run and the event are the fit replay''s');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.array_agg(entry_key.key order by entry_key.key collate pg_catalog."C")
    from pg_catalog.jsonb_object_keys(outbox_row.payload_json) as entry_key(key))::text
    from app.outbox_events as outbox_row where outbox_row.aggregate_id = %L$q$, pg_temp.kv('r1'))),
  '{candidacyId,causationId,companyId,correlationId,outboxEventId,recordId,roleId,schemaVersion}',
  'the event carries the envelope''s identifiers and nothing else');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', audit_row.action,
    audit_row.after_json ->> 'selectedCount', audit_row.after_json ->> 'acceptedMaxModelCalls',
    (audit_row.after_json ? 'briefId')::text)
    from app.audit_events as audit_row where audit_row.resource_id = %L$q$, pg_temp.kv('r1'))),
  'autonomous_sourcing.fit_judge_replay_requested|3|12|false',
  'an audit row records ids and counts');
select is(pg_temp.counts(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12,
    pg_temp.tid(7004), false)), 'replayed,10,3,0,1,1,3,12,2400000',
  'the same request under the same key answers the first one');
select is(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12,
    pg_temp.tid(7004), false) ->> 'replay_id', pg_temp.kv('r1'), 'and names the same replay');
select is(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7005), false) ->> 'outcome',
  'replay_active', 'a second fit request meets the one active replay');
select is(pg_temp.as_role('provena_release_operator', pg_catalog.format(
    'select * from private.request_autonomous_sourcing_judge_replay(%L, %L, %L, %L, 3, 2000000::bigint, %L, %L, false)',
    pg_temp.tid(11), '00000000-0000-4000-8000-000000037501', 'a7000000-0000-4000-8000-000000000001',
    pg_temp.tid(31), pg_temp.tid(7006), pg_catalog.gen_random_uuid())) ->> 'outcome',
  'replay_active', 'a batch judge request meets it too, on the one active key');

-- The batch judge's doors do not know the fit replay.
select is(pg_temp.as_role('provena_worker', pg_catalog.format(
  'select * from private.claim_autonomous_sourcing_judge_replay(%L)', pg_temp.kv('r1'))) ->> 'outcome',
  'not_found', 'the batch judge''s claim does not claim a fit replay');
select is(pg_temp.base_report(pg_temp.kv('r1')::uuid) -> 'replay_json' ->> 'kind', 'fit',
  'the batch judge''s report door still loads a fit replay');
select is(pg_temp.base_report(pg_temp.kv('r1')::uuid) -> 'replay_json' -> 'learning', 'null'::jsonb,
  'and holds no learning block for it');

-- ---------------------------------------------------------------------------
-- 3. A fit replay, call by call
-- ---------------------------------------------------------------------------

select pg_temp.keep('t1', pg_temp.claim(pg_temp.kv('r1')::uuid) ->> 'claim_token');
select is(pg_temp.claim(pg_temp.kv('r1')::uuid) ->> 'outcome', 'busy', 'a second claim meets the first one''s lease');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', replay_row.status,
    (select pg_catalog.count(*)::text from app.autonomous_sourcing_judge_replay_batches as batch_row
      where batch_row.replay_id = replay_row.id),
    (select pg_catalog.count(*)::text from app.autonomous_sourcing_judge_replay_results as result_row
      where result_row.replay_id = replay_row.id and result_row.batch_id is not null))
    from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('r1'))),
  'judging|3|3', 'the first claim plans one batch for each decided profile');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.array_agg(pg_catalog.right(result_row.result_id::text, 4)
    order by batch_row.batch_index)::text
    from app.autonomous_sourcing_judge_replay_batches as batch_row
    join app.autonomous_sourcing_judge_replay_results as result_row on result_row.batch_id = batch_row.id
    where batch_row.replay_id = %L$q$, pg_temp.kv('r1'))), '{2003,2017,2008}',
  'in the order of the decisions, newest first');

select is(pg_temp.begin_call(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.batch_of(pg_temp.kv('r1')::uuid, 3)) ->> 'outcome',
  'brief_not_pinned', 'no call is admitted before the brief is pinned');
select is(pg_temp.pin(pg_temp.kv('r1')::uuid, pg_temp.tid(4244), pg_temp.tid(471)) ->> 'outcome', 'stale',
  'a pin under another claim is stale');
select is(pg_temp.pin(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.tid(472)) ->> 'outcome', 'invalid_request',
  'the brief of another Role cannot be pinned');
select is(pg_temp.pin(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.tid(4245)) ->> 'outcome', 'invalid_request',
  'an unknown brief cannot be pinned');
select is(pg_temp.pin(pg_temp.tid(4246), pg_temp.kv('t1')::uuid, pg_temp.tid(471)) ->> 'outcome', 'not_found',
  'a pin of an unknown replay is not found');
select is(pg_temp.pin(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.tid(471)) ->> 'outcome', 'pinned',
  'the Role''s brief is pinned');
select is(pg_temp.pin(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.tid(471)) ->> 'outcome', 'replayed',
  'the same brief again is a replay of the answer');
select is(pg_temp.pin(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.tid(473)) ->> 'outcome', 'invalid_request',
  'another brief of the Role cannot replace it');
select is(pg_temp.rps(pg_temp.kv('r1')::uuid), 'judging|0|' || pg_temp.tid(471)::text, 'the replay names its brief');

-- Result 3: the answer asks for a repair, then the repair is judged.
select pg_temp.keep('b3', pg_temp.batch_of(pg_temp.kv('r1')::uuid, 3)::text);
select pg_temp.keep('b3begin', pg_temp.begin_call(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b3')::uuid)::text);
select is(pg_temp.kv('b3begin')::jsonb ->> 'outcome', 'admitted', 'a call is admitted');
select is(concat_ws('|', pg_temp.kv('b3begin')::jsonb ->> 'attempt_number', pg_temp.kv('b3begin')::jsonb ->> 'turn',
    pg_temp.kv('b3begin')::jsonb ->> 'projection_version', pg_temp.kv('b3begin')::jsonb ->> 'brief_id',
    pg_temp.kv('b3begin')::jsonb ->> 'prompt_version_id', pg_temp.kv('b3begin')::jsonb ->> 'learnings_json',
    pg_temp.kv('b3begin')::jsonb ->> 'examples_json', (pg_temp.kv('b3begin')::jsonb ->> 'persona_json' is null)::text,
    pg_temp.kv('b3begin')::jsonb ->> 'result_id'),
  concat_ws('|', '1', '1', '2', pg_temp.tid(471)::text, 'ad000000-0000-4000-8000-000000000001', '[]', '[]', 'true',
    pg_temp.tid(2003)::text),
  'the first turn of the first attempt reads the pinned brief, no learnings, no examples and no persona');
select is(pg_temp.kv('b3begin')::jsonb -> 'seniority_band_json',
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
  'the band is the pinned brief''s');
select is(pg_temp.kv('b3begin')::jsonb -> 'brief_json' -> 'mustHaves' -> 0 ->> 'sourceKey', 'must_have:1',
  'the brief is the snapshot''s');
select is(pg_temp.kv('b3begin')::jsonb -> 'profile_json' ->> 'profileText', 'PROFILEMARKER Led card payment systems.',
  'the profile is the decided snapshot''s');
select is(pg_temp.run_state((pg_temp.kv('b3begin')::jsonb ->> 'ai_run_id')::uuid),
  'processing|autonomous-sourcing-fit-judge-replay:' || pg_temp.kv('r1') || ':' || pg_temp.kv('b3') || ':1',
  'the call''s AI run is written first, under its own key');
select is(pg_temp.begin_call(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b3')::uuid) ->> 'outcome', 'busy',
  'a batch with a call in flight is busy');
select is(pg_temp.begin_call(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.batch_of(pg_temp.kv('r1')::uuid, 17),
    (pg_temp.kv('b3begin')::jsonb ->> 'ai_run_id')::uuid) ->> 'outcome', 'repair_unavailable',
  'a repair cannot name another profile''s call');
select is(pg_temp.settle(pg_temp.kv('b3')::uuid, (pg_temp.kv('b3begin')::jsonb ->> 'batch_claim_token')::uuid, (pg_temp.kv('b3begin')::jsonb ->> 'ai_run_id')::uuid,
    'repair_requested', null, '[{"code": "nonsense", "id": "m1", "quote": 1, "section": "must_have"}]', null, 30000, 'calculated') ->> 'outcome',
  'invalid_request', 'a repair request holds the engine''s rejection codes only');
select is(pg_temp.settle(pg_temp.kv('b3')::uuid, (pg_temp.kv('b3begin')::jsonb ->> 'batch_claim_token')::uuid, (pg_temp.kv('b3begin')::jsonb ->> 'ai_run_id')::uuid,
    'repair_requested', null, '[{"code": "quote_not_on_profile", "id": "m1", "quote": 1, "section": "must_have"}]', null, 30000, 'calculated') ->> 'outcome',
  'settled', 'a first turn that code could partly use asks for a repair');
select is(pg_temp.bs(pg_temp.kv('b3')::uuid), 'pending|1|30000', 'the batch waits for its second turn and is charged');
select is(pg_temp.rs(pg_temp.kv('r1')::uuid, 3), 'pending', 'the profile is untouched');
select is(pg_temp.run_state((pg_temp.kv('b3begin')::jsonb ->> 'ai_run_id')::uuid),
  'succeeded|calculated|autonomous-sourcing-fit-judge-replay:' || pg_temp.kv('r1') || ':' || pg_temp.kv('b3') || ':1',
  'the first call succeeded at its calculated cost');
select is(pg_temp.settle(pg_temp.kv('b3')::uuid, (pg_temp.kv('b3begin')::jsonb ->> 'batch_claim_token')::uuid, (pg_temp.kv('b3begin')::jsonb ->> 'ai_run_id')::uuid,
    'repair_requested', null, '[{"code": "quote_not_on_profile", "id": "m1", "quote": 1, "section": "must_have"}]', null, 30000, 'calculated') ->> 'outcome',
  'replayed', 'a call settled once is not charged again');
select is(pg_temp.q(pg_catalog.format($q$select (run_row.output_json -> 'repairRejections' -> 0 ->> 'code')
    from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.kv('b3begin')::jsonb ->> 'ai_run_id')),
  'quote_not_on_profile', 'the run keeps the rejection by code and id');
select pg_temp.keep('b3turn2', pg_temp.begin_call(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b3')::uuid,
  (pg_temp.kv('b3begin')::jsonb ->> 'ai_run_id')::uuid)::text);
select is(concat_ws('|', pg_temp.kv('b3turn2')::jsonb ->> 'outcome', pg_temp.kv('b3turn2')::jsonb ->> 'attempt_number',
    pg_temp.kv('b3turn2')::jsonb ->> 'turn'), 'admitted|1|2', 'the repair turn is the second turn of the same attempt');
select is(pg_temp.run_state((pg_temp.kv('b3turn2')::jsonb ->> 'ai_run_id')::uuid),
  'processing|autonomous-sourcing-fit-judge-replay:' || pg_temp.kv('r1') || ':' || pg_temp.kv('b3') || ':2',
  'under the next call number');
select is(pg_temp.settle(pg_temp.kv('b3')::uuid, (pg_temp.kv('b3turn2')::jsonb ->> 'batch_claim_token')::uuid, (pg_temp.kv('b3turn2')::jsonb ->> 'ai_run_id')::uuid,
    'repair_requested', null, '[{"code": "quote_not_on_profile", "id": "m1", "quote": 1, "section": "must_have"}]', null, 1, 'calculated') ->> 'outcome',
  'invalid_request', 'only the first turn can ask for a repair');
select is(pg_temp.settle(pg_temp.kv('b3')::uuid, (pg_temp.kv('b3turn2')::jsonb ->> 'batch_claim_token')::uuid, (pg_temp.kv('b3turn2')::jsonb ->> 'ai_run_id')::uuid,
    'answered', pg_temp.jrow(3, 'maybe', 'no', 'not_met', 'cant_tell', 'stated', array[]::text[], 0, 1), null, null, 40000, 'calculated') ->> 'outcome',
  'invalid_request', 'an answer names the turn the call was admitted as');
select is(pg_temp.as_role('provena_worker', pg_catalog.format(
    'select outcome, judged_count, batch_status from private.settle_autonomous_sourcing_fit_judge_replay_batch(%L, %L, %L, %L, %L::jsonb, null, null, 10000, 2000, 40000::bigint, %L)',
    pg_temp.kv('b3'), pg_temp.kv('b3turn2')::jsonb ->> 'batch_claim_token', pg_temp.kv('b3turn2')::jsonb ->> 'ai_run_id', 'answered',
    pg_temp.jrow(3, 'maybe', 'no', 'not_met', 'cant_tell', 'stated', array[]::text[], 0, 2), 'calculated')),
  '{"outcome": "settled", "judged_count": 1, "batch_status": "persisted"}'::jsonb,
  'the repair turn is judged and the batch persisted');
select is(pg_temp.rs(pg_temp.kv('r1')::uuid, 3), 'judged|maybe|no|1|2|0|0|0|high',
  'the stored answer holds the verdicts, the attempt, the turns, the counts, the rank and the confidence');
select is(pg_temp.bs(pg_temp.kv('b3')::uuid), 'persisted|1|70000', 'both calls were charged');
select is(pg_temp.q(pg_catalog.format($q$select result_row.readings_json::text || '|' || result_row.anti_pattern_keys::text
    from app.autonomous_sourcing_judge_replay_results as result_row
    where result_row.replay_id = %L and result_row.result_id = %L$q$, pg_temp.kv('r1'), pg_temp.tid(2003))),
  '[{"reading": "not_met", "stableKey": "must_have:1"}, {"reading": "cant_tell", "stableKey": "must_have:2"}]|{}',
  'the readings are the batch judge''s shape: a reading and a stable key');
-- Result 17: found by a persona, so the call carries its objective fields. Every answer the rules or the brief
-- would refuse writes nothing.
select pg_temp.keep('b17', pg_temp.batch_of(pg_temp.kv('r1')::uuid, 17)::text);
select pg_temp.keep('b17begin', pg_temp.begin_call(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b17')::uuid)::text);
select is(pg_temp.kv('b17begin')::jsonb -> 'persona_json',
  '{"titles": ["Payments Engineer"], "locations": ["London"], "employment": "current", "pastEmployers": ["Fit Replay Alpha Two"],
    "sourceCompanies": ["Fit Replay Alpha One"], "educationLevel": "bachelor", "minTenureMonths": 12,
    "experienceYears": {"max": 8, "min": 3}}'::jsonb,
  'a persona result carries the persona''s objective fields: no label and no rationale');
select is(pg_temp.kv('b17begin')::jsonb ->> 'persona_version_id', pg_temp.tid(211)::text, 'and the persona version');
select is(pg_temp.kv('b17begin')::jsonb ->> 'attempt_number', '1', 'on its first attempt');
select is(pg_temp.q($q$select pg_catalog.md5(pg_catalog.regexp_replace(pg_catalog.substring(
      (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
       where proc_row.oid = 'private.begin_autonomous_sourcing_fit_judgement(uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure),
      '''titles''.*''educationLevel'', version_row\.spec_json -> ''educationLevel''\)'), '\s+', ' ', 'g'))$q$),
  pg_temp.q($q$select pg_catalog.md5(pg_catalog.regexp_replace(pg_catalog.substring(
      (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
       where proc_row.oid = 'private.autonomous_sourcing_fit_judge_replay_persona_json(uuid)'::pg_catalog.regprocedure),
      '''titles''.*''educationLevel'', version_row\.spec_json -> ''educationLevel''\)'), '\s+', ' ', 'g'))$q$),
  'the persona helper builds the same JSON as the fit judge''s begin door, expression for expression');
create function pg_temp.settle17(p_row jsonb, p_kind text default 'answered') returns text language sql as $function$
  select pg_temp.settle(pg_temp.kv('b17')::uuid, (pg_temp.kv('b17begin')::jsonb ->> 'batch_claim_token')::uuid, (pg_temp.kv('b17begin')::jsonb ->> 'ai_run_id')::uuid,
    p_kind, p_row, null, null, 10000, 'calculated') ->> 'outcome'
$function$;
grant execute on function pg_temp.settle17(jsonb, text) to public;
select is(pg_catalog.array_agg(pg_temp.settle17(attempt.answer) order by attempt.n), array_fill('invalid_request'::text, array[10]),
  'an answer that is not the brief''s, the call''s or the rules'' is refused whole')
from (values
  (1, pg_temp.jrow(17, 'strong', 'strong', 'met', 'met') #- '{mustHaves,1}'),
  (2, jsonb_set(pg_temp.jrow(17, 'strong', 'strong', 'met', 'met'), '{mustHaves,1,key}', '"must_have:9"')),
  (3, pg_temp.jrow(17, 'maybe', 'maybe', 'met', 'cant_tell', 'stated', array['anti_pattern:9'])),
  (4, jsonb_set(pg_temp.jrow(17, 'strong', 'strong', 'met', 'met'), '{mustHaves,0,basis}', '"guessed"')),
  (5, pg_temp.jrow(17, 'strong', 'strong', 'met', 'met', 'stated', array[]::text[], 3)),
  (6, pg_temp.jrow(17, 'strong', 'strong', 'met', 'met', 'stated', array[]::text[], 0, 2)),
  (7, pg_temp.jrow(17, 'strong', 'strong', 'met', 'not_met')),
  (8, pg_temp.jrow(17, 'maybe', 'strong', 'met', 'met')),
  (9, pg_temp.jrow(17, 'strong', 'strong', 'met', 'met') || '{"reason": "a free text reason"}'::jsonb),
  (10, jsonb_set(pg_temp.jrow(17, 'strong', 'strong', 'met', 'met'), '{resultId}', to_jsonb(pg_temp.tid(2003)::text)))
) as attempt(n, answer);
select is(pg_temp.settle17(pg_temp.jrow(17, 'strong', 'strong', 'met', 'met'), 'surprise'), 'invalid_request',
  'an unknown kind is refused');
select is(pg_temp.rs(pg_temp.kv('r1')::uuid, 17) || '|' || pg_temp.bs(pg_temp.kv('b17')::uuid), 'pending|claimed|1|0',
  'every refusal left the profile pending and the call open');
select is(pg_temp.as_role('provena_worker', pg_catalog.format(
    'select outcome, judged_count from private.settle_autonomous_sourcing_fit_judge_replay_batch(%L, %L, %L, %L, %L::jsonb, null, null, 10000, 2000, null::bigint, %L)',
    pg_temp.kv('b17'), pg_temp.kv('b17begin')::jsonb ->> 'batch_claim_token', pg_temp.kv('b17begin')::jsonb ->> 'ai_run_id', 'answered',
    jsonb_set(pg_temp.jrow(17, 'strong', 'strong', 'met', 'met', 'inferred', array[]::text[], 1),
      '{mustHaves,0,basis}', '"stated"'), 'unknown')),
  '{"outcome": "settled", "judged_count": 1}'::jsonb,
  'a strong answer with one inferred reading is judged, and its cost, which is unknown, is charged at the reserve');
select is(pg_temp.rs(pg_temp.kv('r1')::uuid, 17), 'judged|strong|strong|1|1|1|1|1|high',
  'the inferred readings are counted, with how many of them are met');
select is(pg_temp.bs(pg_temp.kv('b17')::uuid), 'persisted|1|200000', 'an unknown cost is charged at the reserve');

-- Result 8: an invalid answer keeps the profile pending for a fresh attempt, and a second one ends it.
select pg_temp.keep('b8', pg_temp.batch_of(pg_temp.kv('r1')::uuid, 8)::text);
select pg_temp.keep('b8begin', pg_temp.begin_call(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b8')::uuid)::text);
select is(pg_temp.settle(pg_temp.kv('b8')::uuid, (pg_temp.kv('b8begin')::jsonb ->> 'batch_claim_token')::uuid, (pg_temp.kv('b8begin')::jsonb ->> 'ai_run_id')::uuid,
    'answered', pg_temp.irow(8, 'output_invalid', 1), null, null, 10000, 'calculated') ->> 'invalid_count', '0',
  'a first invalid answer does not end the profile');
select is(pg_temp.rs(pg_temp.kv('r1')::uuid, 8) || '|' || pg_temp.bs(pg_temp.kv('b8')::uuid),
  'pending|output_invalid|1|1|pending|1|10000', 'it keeps the reason and waits');
select pg_temp.keep('b8again', pg_temp.begin_call(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b8')::uuid)::text);
select is(concat_ws('|', pg_temp.kv('b8again')::jsonb ->> 'outcome', pg_temp.kv('b8again')::jsonb ->> 'attempt_number',
    pg_temp.kv('b8again')::jsonb ->> 'turn'), 'admitted|2|1', 'a fresh attempt starts from the first turn');
select is(pg_temp.run_state((pg_temp.kv('b8again')::jsonb ->> 'ai_run_id')::uuid),
  'processing|autonomous-sourcing-fit-judge-replay:' || pg_temp.kv('r1') || ':' || pg_temp.kv('b8') || ':3',
  'under the third call number');
select is(pg_temp.settle(pg_temp.kv('b8')::uuid, (pg_temp.kv('b8again')::jsonb ->> 'batch_claim_token')::uuid, (pg_temp.kv('b8again')::jsonb ->> 'ai_run_id')::uuid,
    'answered', pg_temp.irow(8, 'must_have_coverage', 1), null, null, 20000, 'calculated') ->> 'invalid_count', '1',
  'a second invalid answer ends the profile as invalid');
select is(pg_temp.rs(pg_temp.kv('r1')::uuid, 8) || '|' || pg_temp.bs(pg_temp.kv('b8')::uuid),
  'invalid|must_have_coverage|2|1|persisted|2|30000', 'with its last reason');
select is(pg_temp.begin_call(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b8')::uuid) ->> 'outcome', 'already_settled',
  'a settled batch is not begun again');

-- The end of the replay.
select is(pg_temp.finalize(pg_temp.kv('r1')::uuid, pg_temp.tid(4247), null) ->> 'outcome', 'stale',
  'a finalize under another claim is stale');
select is(pg_temp.finalize(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, 'learning_prompt_unavailable') ->> 'outcome',
  'invalid_request', 'a learning stop reason is not a fit replay''s');
select is(pg_temp.finalize(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, null),
  '{"outcome": "finalized", "judged_count": 2, "invalid_count": 1, "skipped_count": 0, "not_reached_count": 0}'::jsonb,
  'the replay ends with what was judged, invalid, skipped and not reached');
select is(pg_temp.finalize(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, null) ->> 'outcome', 'replayed',
  'a finalize repeated is answered with the same counts');
select is(pg_temp.rps(pg_temp.kv('r1')::uuid), 'completed|300000|' || pg_temp.tid(471)::text,
  'the replay is completed with every call charged once and its brief named');
select is(pg_temp.claim(pg_temp.kv('r1')::uuid) ->> 'outcome', 'stale', 'a finished replay cannot be claimed');

-- ---------------------------------------------------------------------------
-- 4. The report and the spend line
-- ---------------------------------------------------------------------------

select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.to_jsonb(spend)::text
    from private.autonomous_sourcing_replay_spend_between(%L, null, pg_catalog.now() + interval '1 hour') as spend$q$,
    pg_temp.tid(31)))::jsonb,
  '{"replay_count": 1, "ai_charged": 300000, "ai_known": 100000, "ai_unknown": 1}'::jsonb,
  'the replay spend line counts the fit replay''s calls: charged as the batches were, known by the calculated runs and one call unknown');

select is(pg_temp.report(pg_temp.kv('r1')::uuid) ->> 'outcome', 'loaded', 'the report loads');
select is(pg_temp.report(pg_temp.kv('r1')::uuid) -> 'fit_json' ->> 'briefId', pg_temp.tid(471)::text, 'it names the pinned brief');
select is(pg_temp.report(pg_temp.kv('r1')::uuid) -> 'fit_json' ->> 'briefRoleBrainVersionId', pg_temp.tid(51)::text,
  'and the Role Brain version it was built from');
select is(pg_temp.report(pg_temp.kv('r1')::uuid) -> 'fit_json' ->> 'brainChanged', '0',
  'no judged result was decided under another Role Brain version');
select is(pg_temp.report(pg_temp.kv('r1')::uuid) -> 'fit_json' -> 'turns', '{"one": 2, "two": 1}'::jsonb,
  'two answers took one turn and one needed its repair');
select is(pg_temp.report(pg_temp.kv('r1')::uuid) -> 'fit_json' -> 'inferred',
  '[{"count": 1, "human": "rejected", "replay": "no", "withInferred": 0, "inferredReadings": 0, "mustHaveReadings": 2, "withInferredMet": false},
    {"count": 1, "human": "approved", "replay": "strong", "withInferred": 1, "inferredReadings": 1, "mustHaveReadings": 2, "withInferredMet": true}]'::jsonb,
  'inferred readings are counted by verdict, decision and whether a met reading is inferred');
select is(pg_temp.report(pg_temp.kv('r1')::uuid) -> 'fit_json' -> 'invalid',
  '{"approved": 1, "rejected": 0, "byReason": [{"count": 1, "reason": "must_have_coverage"}]}'::jsonb,
  'invalid answers are counted by reason and by the decision they would have faced');
select is((pg_temp.report(pg_temp.kv('r1')::uuid) -> 'fit_json' -> 'cost') - array['judgedPerCycleMax', 'cycleCapMicroUsd'],
  '{"calls": 5, "profiles": 3, "maxMicroUsd": 200000, "p90MicroUsd": 200000, "totalMicroUsd": 300000, "averageMicroUsd": 100000, "unpricedCalls": 1}'::jsonb,
  'the cost of a profile: its average, 90th percentile and maximum over the profiles that were called');
select is(pg_temp.report(pg_temp.kv('r1')::uuid) -> 'fit_json' -> 'cost' ->> 'judgedPerCycleMax',
  pg_temp.q('select (private.current_autonomous_sourcing_policy()).judged_per_cycle_max::text'),
  'and the policy''s limit a round judges, which a round''s cost is read at');
select is(pg_temp.report(pg_temp.kv('r1')::uuid) -> 'fit_json' -> 'cost' ->> 'cycleCapMicroUsd',
  pg_temp.q('select (private.current_autonomous_sourcing_policy()).cycle_cap_micro_usd::text'),
  'with the cycle''s cost cap');
select is(pg_temp.report(pg_temp.kv('r1')::uuid) -> 'comparison_json', 'null'::jsonb, 'without a second replay there is no cross cube');
select is(pg_temp.base_report(pg_temp.kv('r1')::uuid) -> 'cube_json',
  '[{"human": "rejected", "count": 1, "replay": "no", "original": "strong", "samePrompt": false, "population": "queue"},
    {"human": "approved", "count": 1, "replay": "strong", "original": "strong", "samePrompt": false, "population": "queue"}]'::jsonb,
  'the batch judge''s report door reads the same cube: the original verdict beside the fit verdict and the decision');

-- A completed batch judge replay of the same Role, decided on the same results, and one of another Role.
select pg_temp.x(pg_catalog.format($x$
  select pg_temp.job(7); select pg_temp.job(8);
  %s;
  %s;
  insert into app.autonomous_sourcing_judge_replay_results (replay_id, role_id, result_id, decision_id,
    judgement_id, human_decision, reject_sample, decided_at, original_verdict, original_prompt_version_id,
    role_brain_version_id, learnings_version_id, projection_version, profile_snapshot_id, status,
    replay_model_verdict, replay_verdict, readings_json, anti_pattern_keys, attempt, ai_run_id, settled_at)
  select %L, source.role_id, source.result_id, source.decision_id, source.judgement_id, source.human_decision,
    source.reject_sample, source.decided_at, source.original_verdict, source.original_prompt_version_id,
    source.role_brain_version_id, source.learnings_version_id, source.projection_version,
    source.profile_snapshot_id, 'judged', verdict.model, verdict.final, verdict.readings::jsonb,
    array[]::text[], 1,
    (select judged_row.ai_run_id from app.autonomous_sourcing_judge_replay_results as judged_row
      where judged_row.replay_id = %L and judged_row.status = 'judged' limit 1),
    pg_catalog.now()
  from app.autonomous_sourcing_judge_replay_results as source
  join (values (%L::uuid, 'maybe', 'maybe', '[]'),
    (%L::uuid, 'strong', 'strong',
      '[{"reading": "met", "stableKey": "must_have:1"}, {"reading": "met", "stableKey": "must_have:2"}]'),
    (%L::uuid, 'no', 'no', '[]')) as verdict(result_id, model, final, readings)
    on verdict.result_id = source.result_id
  where source.replay_id = %L$x$,
  pg_temp.replay_sql(7, 'prompt', 31, 'completed', null, 3, null, null),
  pg_temp.replay_sql(8, 'prompt', 32, 'completed', null, 0, null, null),
  pg_temp.tid(917), pg_temp.kv('r1'), pg_temp.tid(2003), pg_temp.tid(2017), pg_temp.tid(2008), pg_temp.kv('r1')));
select is(pg_temp.report(pg_temp.kv('r1')::uuid, pg_temp.tid(917)) -> 'comparison_json',
  '[{"fit": "no", "human": "rejected", "count": 1, "prompt": "maybe", "population": "queue"},
    {"fit": "strong", "human": "approved", "count": 1, "prompt": "strong", "population": "queue"}]'::jsonb,
  'with a completed batch judge replay the report states the decisions both judged: its verdict, the fit verdict, the decision');
select is(pg_temp.report(pg_temp.kv('r1')::uuid, pg_temp.tid(917)) ->> 'outcome', 'loaded', 'and is loaded');
select is(pg_catalog.array_agg(pg_temp.report(pg_temp.kv('r1')::uuid, compare.id) ->> 'outcome' order by compare.n),
  array_fill('compare_not_found'::text, array[3]),
  'a fit replay, a replay of another Role and an unknown replay cannot be compared with')
from (values (1, pg_temp.kv('r1')::uuid), (2, pg_temp.tid(918)), (3, pg_temp.tid(4248))) as compare(n, id);
select is(pg_temp.report(pg_temp.tid(917)) ->> 'outcome', 'not_found', 'a batch judge replay has no fit report');
select is(pg_temp.report(null) ->> 'outcome', 'not_found', 'neither does a null id');
select is(pg_temp.report(pg_temp.tid(4249)) ->> 'outcome', 'not_found', 'nor an unknown one');

-- The batch judge's arm of the spend line is unchanged, and the fit arm adds to it.
select pg_temp.x(pg_catalog.format($x$
  insert into app.autonomous_sourcing_judge_replay_batches (id, replay_id, role_id, batch_index, role_brain_version_id,
    status, attempt_count, cost_micro_usd, settled_at)
  values (%L, %L, %L, 0, %L, 'persisted', 1, 50000, pg_catalog.now());
  insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, started_at, completed_at)
  values (%L, 'autonomous_sourcing_judgement_replay', 'a7000000-0000-4000-8000-000000000001', 'openai', 'gpt-6-sol',
    'succeeded', %L, '{}'::jsonb, pg_catalog.now(), pg_catalog.now())$x$,
  pg_temp.tid(951), pg_temp.tid(917), pg_temp.tid(31), pg_temp.tid(51), pg_temp.tid(952),
  'autonomous-sourcing-judge-replay:' || pg_temp.tid(917)::text || ':' || pg_temp.tid(951)::text || ':1'));
select pg_temp.x(pg_catalog.format($x$update app.ai_runs set cost_micro_usd = 40000, cost_minor = 4,
  cost_calculation_status = 'calculated' where id = %L$x$, pg_temp.tid(952)));
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.to_jsonb(spend)::text
    from private.autonomous_sourcing_replay_spend_between(%L, null, pg_catalog.now() + interval '1 hour') as spend$q$,
    pg_temp.tid(31)))::jsonb,
  '{"replay_count": 2, "ai_charged": 350000, "ai_known": 140000, "ai_unknown": 1}'::jsonb,
  'the batch judge replay''s own attempt is charged and known as before, beside the fit replay''s calls');

-- ---------------------------------------------------------------------------
-- 5. The cost cap, a lapsed lease and a crash
-- ---------------------------------------------------------------------------

select pg_temp.keep('r2', (pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 400000, 12,
  pg_temp.tid(7007), false) ->> 'replay_id'));
select pg_temp.keep('t2', pg_temp.claim(pg_temp.kv('r2')::uuid) ->> 'claim_token');
select is(pg_temp.pin(pg_temp.kv('r2')::uuid, pg_temp.kv('t2')::uuid, pg_temp.tid(471)) ->> 'outcome', 'pinned', 'the second replay pins the brief');
select pg_temp.keep('c3', pg_temp.begin_call(pg_temp.kv('r2')::uuid, pg_temp.kv('t2')::uuid, pg_temp.batch_of(pg_temp.kv('r2')::uuid, 3))::text);
select pg_temp.keep('c17', pg_temp.begin_call(pg_temp.kv('r2')::uuid, pg_temp.kv('t2')::uuid, pg_temp.batch_of(pg_temp.kv('r2')::uuid, 17))::text);
select is(concat_ws('|', pg_temp.kv('c3')::jsonb ->> 'outcome', pg_temp.kv('c17')::jsonb ->> 'outcome'), 'admitted|admitted',
  'two calls fit under a cap of two reserves');
select is(pg_temp.begin_call(pg_temp.kv('r2')::uuid, pg_temp.kv('t2')::uuid, pg_temp.batch_of(pg_temp.kv('r2')::uuid, 8)) ->> 'outcome',
  'cost_cap_reached', 'a third call is refused: each claimed batch holds the reserve against the cap');
select is(pg_temp.rs(pg_temp.kv('r2')::uuid, 8) || '|' || pg_temp.bs(pg_temp.batch_of(pg_temp.kv('r2')::uuid, 8)),
  'pending|pending|0|0', 'and writes nothing');
select pg_temp.x(pg_catalog.format($x$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
  where id = (select replay_row.job_run_id from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L)$x$,
  pg_temp.kv('r2')));
select is(pg_temp.begin_call(pg_temp.kv('r2')::uuid, pg_temp.kv('t2')::uuid, pg_temp.batch_of(pg_temp.kv('r2')::uuid, 8)) ->> 'outcome',
  'stale', 'a call under a lapsed lease is stale');
select pg_temp.keep('t2b', pg_temp.claim(pg_temp.kv('r2')::uuid) ->> 'claim_token');
select is(pg_temp.kv('t2b') is not null and pg_temp.kv('t2b') <> pg_temp.kv('t2'), true, 'a later claim takes the lapsed one''s place');
select is(pg_temp.run_state((pg_temp.kv('c3')::jsonb ->> 'ai_run_id')::uuid) like 'failed|workflow_interrupted|%', true,
  'what the lapsed claim left in flight is settled as interrupted');
select is(pg_temp.bs(pg_temp.batch_of(pg_temp.kv('r2')::uuid, 3)) || '|' || pg_temp.bs(pg_temp.batch_of(pg_temp.kv('r2')::uuid, 17)),
  'pending|1|200000|pending|1|200000', 'and charged once at the reserve, with its attempt used and no call resent');
select is(pg_temp.rps(pg_temp.kv('r2')::uuid), 'judging|400000|' || pg_temp.tid(471)::text, 'the replay was charged both');
select is(pg_temp.settle(pg_temp.batch_of(pg_temp.kv('r2')::uuid, 3), (pg_temp.kv('c3')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('c3')::jsonb ->> 'ai_run_id')::uuid, 'answered', pg_temp.jrow(3, 'maybe', 'no', 'not_met', 'cant_tell'), null, null,
    40000, 'calculated') ->> 'outcome', 'stale', 'a late answer to an interrupted call writes nothing');
select is(pg_temp.rs(pg_temp.kv('r2')::uuid, 3), 'pending', 'and leaves the profile pending');
select is(pg_temp.finalize(pg_temp.kv('r2')::uuid, pg_temp.kv('t2b')::uuid, 'cost_cap_reached'),
  '{"outcome": "finalized", "judged_count": 0, "invalid_count": 0, "skipped_count": 0, "not_reached_count": 3}'::jsonb,
  'the replay stops at the cap and the profiles it did not reach are counted as such');
select is(pg_temp.rps(pg_temp.kv('r2')::uuid), 'completed|cost_cap_reached|400000|' || pg_temp.tid(471)::text, 'completed with its stop reason');

-- ---------------------------------------------------------------------------
-- 6. A brief that cannot be built
-- ---------------------------------------------------------------------------

select pg_temp.keep('r5', (pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12,
  pg_temp.tid(7008), false) ->> 'replay_id'));
select pg_temp.keep('t5', pg_temp.claim(pg_temp.kv('r5')::uuid) ->> 'claim_token');
select is(pg_temp.finalize(pg_temp.kv('r5')::uuid, pg_temp.kv('t5')::uuid, 'brief_not_ready'),
  '{"outcome": "finalized", "judged_count": 0, "invalid_count": 0, "skipped_count": 0, "not_reached_count": 3}'::jsonb,
  'a replay whose brief cannot be built ends with no call and every profile not reached');
select is(pg_temp.rps(pg_temp.kv('r5')::uuid), 'completed|brief_not_ready|0|nobrief', 'with its own stop reason and no brief');

-- ---------------------------------------------------------------------------
-- 7. A profile that may no longer be judged is skipped and never sent
-- ---------------------------------------------------------------------------

select pg_temp.keep('r3', (pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12,
  pg_temp.tid(7009), false) ->> 'replay_id'));
select pg_temp.x(pg_catalog.format($x$
  update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
    profile_redacted_at = pg_catalog.now() where id = %L;
  insert into app.company_suppressions (id, company_id, person_id, reason, source_type, is_active,
    created_by_actor_kind, created_by_member_id)
  values (%L, %L, %L, 'client_dnc', 'cpl_manual', true, 'member', %L)$x$,
  pg_temp.tid(1517), pg_temp.tid(92), pg_temp.tid(21), pg_temp.tid(1008), pg_temp.tid(11)));
select pg_temp.keep('t3', pg_temp.claim(pg_temp.kv('r3')::uuid) ->> 'claim_token');
select is(pg_temp.pin(pg_temp.kv('r3')::uuid, pg_temp.kv('t3')::uuid, pg_temp.tid(471)) ->> 'outcome', 'pinned', 'the third replay pins the brief');
select is(pg_temp.begin_call(pg_temp.kv('r3')::uuid, pg_temp.kv('t3')::uuid, pg_temp.batch_of(pg_temp.kv('r3')::uuid, 17)) ->> 'outcome',
  'skipped', 'a profile cleaned up since the request is skipped');
select is(pg_temp.begin_call(pg_temp.kv('r3')::uuid, pg_temp.kv('t3')::uuid, pg_temp.batch_of(pg_temp.kv('r3')::uuid, 8)) ->> 'outcome',
  'skipped', 'and so is a person suppressed since');
select is(pg_temp.rs(pg_temp.kv('r3')::uuid, 17) || '|' || pg_temp.rs(pg_temp.kv('r3')::uuid, 8), 'skipped|profile_redacted|skipped|suppressed',
  'each with its reason');
select is(pg_temp.bs(pg_temp.batch_of(pg_temp.kv('r3')::uuid, 17)) || '|' || pg_temp.bs(pg_temp.batch_of(pg_temp.kv('r3')::uuid, 8)),
  'persisted|0|0|persisted|0|0', 'the batches are persisted and nothing was sent or charged');
select is((select pg_catalog.count(*)::integer from app.ai_runs as run_row
  where run_row.capability = 'autonomous_sourcing_fit_judge_replay'
    and run_row.idempotency_key like 'autonomous-sourcing-fit-judge-replay:' || pg_temp.kv('r3') || ':%'), 0,
  'no AI run exists for a skipped profile');
select pg_temp.keep('c3b', pg_temp.begin_call(pg_temp.kv('r3')::uuid, pg_temp.kv('t3')::uuid, pg_temp.batch_of(pg_temp.kv('r3')::uuid, 3))::text);
select is(pg_temp.as_role('provena_worker', pg_catalog.format(
    'select outcome, batch_status from private.settle_autonomous_sourcing_fit_judge_replay_batch(%L, %L, %L, %L, null, null, %L, 10000, 0, null::bigint, %L)',
    pg_temp.batch_of(pg_temp.kv('r3')::uuid, 3), pg_temp.kv('c3b')::jsonb ->> 'batch_claim_token', pg_temp.kv('c3b')::jsonb ->> 'ai_run_id',
    'judge_unavailable', 'provider_authentication_failed', 'unknown')),
  '{"outcome": "settled", "batch_status": "pending"}'::jsonb,
  'a judge that cannot be asked leaves the profile waiting');
select is(pg_temp.bs(pg_temp.batch_of(pg_temp.kv('r3')::uuid, 3)) || '|' || pg_temp.run_state((pg_temp.kv('c3b')::jsonb ->> 'ai_run_id')::uuid) like 'pending|1|0|failed|provider_authentication_failed|%', true,
  'it is charged nothing');
select is(pg_temp.finalize(pg_temp.kv('r3')::uuid, pg_temp.kv('t3')::uuid, 'judge_unavailable'),
  '{"outcome": "finalized", "judged_count": 0, "invalid_count": 0, "skipped_count": 2, "not_reached_count": 1}'::jsonb,
  'the replay stops with the judge unavailable, the skipped and the unreached counted apart');

-- ---------------------------------------------------------------------------
-- 8. Consent withdrawn since the request, and a replay that exhausted its retries
-- ---------------------------------------------------------------------------

select pg_temp.keep('r4', (pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 1, 2000000, 4,
  pg_temp.tid(7010), false) ->> 'replay_id'));
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', replay_row.selected_count::text,
    replay_row.fit_max_model_calls::text, (select pg_catalog.right(result_row.result_id::text, 4)
      from app.autonomous_sourcing_judge_replay_results as result_row where result_row.replay_id = replay_row.id))
    from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('r4'))), '1|4|2003',
  'a request for one decision stores four calls for it');
select pg_temp.x(pg_catalog.format($x$insert into app.company_data_use_policies (company_id, training_use, basis_code,
  effective_from, recorded_by_member_id, recorded_at)
  values (%L, 'denied', 'client_instruction', pg_catalog.now() - interval '1 minute', %L, pg_catalog.now())$x$,
  pg_temp.tid(21), pg_temp.tid(11)));
select pg_temp.keep('t4', pg_temp.claim(pg_temp.kv('r4')::uuid) ->> 'claim_token');
select is(pg_temp.pin(pg_temp.kv('r4')::uuid, pg_temp.kv('t4')::uuid, pg_temp.tid(471)) ->> 'outcome', 'pinned', 'the fourth replay pins the brief');
select is(pg_temp.begin_call(pg_temp.kv('r4')::uuid, pg_temp.kv('t4')::uuid, pg_temp.batch_of(pg_temp.kv('r4')::uuid, 3)) ->> 'outcome',
  'skipped', 'a Company that withdrew training use since the request is not replayed');
select is(pg_temp.rs(pg_temp.kv('r4')::uuid, 3), 'skipped|consent_withdrawn', 'with the reason');
select is(pg_temp.dead_letter(pg_temp.kv('r4')::uuid) ->> 'outcome', 'busy',
  'a replay whose claim is still leased is not dead-lettered yet');
select is(pg_temp.release(pg_temp.kv('r4')::uuid, pg_temp.kv('t4')::uuid) ->> 'outcome', 'released',
  'the claim is released through the batch judge''s own door');
select is(pg_temp.dead_letter(pg_temp.kv('r4')::uuid) ->> 'outcome', 'dead_lettered',
  'a replay whose retries ran out is dead-lettered through the batch judge''s own door');
select is(pg_temp.rps(pg_temp.kv('r4')::uuid), 'failed|workflow_retries_exhausted|0|' || pg_temp.tid(471)::text,
  'and fails with its brief named');
select is(pg_temp.req('ad000000-0000-4000-8000-000000000001', pg_temp.tid(31), 3, 2000000, 12, pg_temp.tid(7011), true) ->> 'outcome',
  'nothing_to_replay', 'with consent withdrawn nothing is left to replay');

-- ---------------------------------------------------------------------------
-- 9. What a fit replay never touches, and what it never stores
-- ---------------------------------------------------------------------------

select is(pg_temp.product_state(), pg_temp.kv('state0'),
  'no judgement, decision, result, cycle, brief, AI run of the engine, month spend or prompt row changed');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from (
    select pg_catalog.to_jsonb(row_value)::text as text_value
    from app.autonomous_sourcing_judge_replay_results as row_value
    where row_value.replay_id in (select id from app.autonomous_sourcing_judge_replays where kind = 'fit')
    union all
    select pg_catalog.to_jsonb(row_value)::text
    from app.autonomous_sourcing_judge_replays as row_value where row_value.kind = 'fit'
    union all
    select pg_catalog.to_jsonb(row_value)::text
    from app.autonomous_sourcing_judge_replay_batches as row_value
    where row_value.replay_id in (select id from app.autonomous_sourcing_judge_replays where kind = 'fit')
    union all
    select pg_catalog.to_jsonb(row_value)::text from app.ai_runs as row_value
    where row_value.capability = 'autonomous_sourcing_fit_judge_replay'
    union all
    select pg_catalog.to_jsonb(row_value)::text from app.outbox_events as row_value
    where row_value.event_type = 'provena/autonomous-sourcing-fit-judge-replay.requested.v1'
    union all
    select pg_catalog.to_jsonb(row_value)::text from app.audit_events as row_value
    where row_value.action like 'autonomous_sourcing.fit_judge_replay%'
    union all
    select pg_catalog.to_jsonb(row_value)::text from app.job_runs as row_value
    where row_value.job_type = 'replay-autonomous-sourcing-fit-judgement-v1') as stored
  where stored.text_value ~ 'EVIDENCEMARKER|REASONMARKER|PROFILEMARKER|NOTEMARKER|PERSONALABEL|PERSONARATIONALE|Zephyr'$q$),
  '0', 'no quote, reason, note, profile, name or persona prose is stored on a replay, a call, an event or a job');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_judge_replays
  where kind = 'fit' and status in ('queued', 'judging')$q$), '0', 'no fit replay is left active');

select * from finish();
rollback;
