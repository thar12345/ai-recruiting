-- PRO-662. Replaying one judge prompt against the decisions Members already made. The request door
-- selects the current decisions of Companies that allowed training use, skips and counts what cannot be
-- sent, and never touches a prompt row; the worker doors replay each selected result with the inputs its
-- judgement was given, stop before a batch that would pass the cost cap, charge a crash once and keep no
-- evidence and no reason; the report door returns counts; and the replay spend reaches the outcome
-- metrics' own replay line without moving any engine figure.
--
-- A statement of this suite is one transaction, so every prompt version, Role, policy and replay it writes
-- is undone with it. The suite is the pgTAP session's non-superuser role, which switches to the table owner
-- for each fixture statement. Every time is relative to the start of the transaction, which is the
-- request's as-of time.
begin;
select plan(257);

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
grant provena_release_operator to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000035501'),
  ('00000000-0000-4000-8000-000000035502');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000355' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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

-- The operator door, answered as its row's JSON. The correlation id is always fresh.
create function pg_temp.req(p_prompt uuid, p_role uuid, p_max integer, p_cap bigint, p_key uuid,
  p_dry boolean, p_actor uuid default pg_temp.tid(11),
  p_auth uuid default '00000000-0000-4000-8000-000000035501') returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_release_operator', pg_catalog.format(
    'select * from private.request_autonomous_sourcing_judge_replay(%L, %L, %L, %L, %L, %L::bigint, %L, %L, %L)',
    p_actor, p_auth, p_prompt, p_role, p_max, p_cap, p_key, pg_catalog.gen_random_uuid(), p_dry))
$function$;
-- The counts of a request's answer.
create function pg_temp.counts(p_doc jsonb) returns text language sql immutable as $function$
  select pg_catalog.concat_ws(',', p_doc ->> 'outcome', p_doc ->> 'scope_count', p_doc ->> 'selected_count',
    p_doc ->> 'excluded_consent_count', p_doc ->> 'skipped_redacted_count',
    p_doc ->> 'skipped_projection_count', p_doc ->> 'skipped_suppressed_count',
    p_doc ->> 'estimated_batch_count', p_doc ->> 'estimated_max_cost_micro_usd')
$function$;
grant execute on function pg_temp.req(uuid, uuid, integer, bigint, uuid, boolean, uuid, uuid),
  pg_temp.counts(jsonb) to public;

-- The worker doors, answered as JSON.
create function pg_temp.claim(p_replay uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.claim_autonomous_sourcing_judge_replay(%L)', p_replay))
$function$;
create function pg_temp.begin_batch(p_replay uuid, p_token uuid, p_batch uuid) returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.begin_autonomous_sourcing_judge_replay_batch(%L, %L, %L)',
    p_replay, p_token, p_batch))
$function$;
create function pg_temp.begin_batch2(p_replay uuid, p_token uuid, p_batch uuid) returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.begin_autonomous_sourcing_judge_replay_batch_v2(%L, %L, %L)',
    p_replay, p_token, p_batch))
$function$;
create function pg_temp.settle(p_batch uuid, p_token uuid, p_run uuid, p_outcome text, p_rows jsonb,
  p_error text, p_cost bigint, p_cost_status text) returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.settle_autonomous_sourcing_judge_replay_batch(%L, %L, %L, %L, %L::jsonb, %L, 10000, 2000, %L::bigint, %L)',
    p_batch, p_token, p_run, p_outcome, p_rows, p_error, p_cost, p_cost_status))
$function$;
create function pg_temp.release(p_replay uuid, p_token uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.release_autonomous_sourcing_judge_replay(%L, %L)', p_replay, p_token))
$function$;
create function pg_temp.finalize(p_replay uuid, p_token uuid, p_stop text) returns jsonb language sql
as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.finalize_autonomous_sourcing_judge_replay(%L, %L, %L)', p_replay, p_token, p_stop))
$function$;
create function pg_temp.dead_letter(p_replay uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_worker', pg_catalog.format(
    'select * from private.dead_letter_autonomous_sourcing_judge_replay(%L)', p_replay))
$function$;
create function pg_temp.report(p_replay uuid) returns jsonb language sql as $function$
  select pg_temp.as_role('provena_release_operator', pg_catalog.format(
    'select * from private.read_autonomous_sourcing_judge_replay_report(%L)', p_replay))
$function$;
grant execute on function pg_temp.claim(uuid), pg_temp.begin_batch(uuid, uuid, uuid),
  pg_temp.begin_batch2(uuid, uuid, uuid),
  pg_temp.settle(uuid, uuid, uuid, text, jsonb, text, bigint, text), pg_temp.release(uuid, uuid),
  pg_temp.finalize(uuid, uuid, text), pg_temp.dead_letter(uuid), pg_temp.report(uuid) to public;

-- The batch of a result in a replay, and the numbers of the results in a batch, newest decision first.
create function pg_temp.batch_of(p_replay uuid, p_n integer) returns uuid language sql as $function$
  select batch_id from app.autonomous_sourcing_judge_replay_results
  where replay_id = p_replay and result_id = pg_temp.tid(2000 + p_n)
$function$;
create function pg_temp.sent(p_begin jsonb) returns text language sql immutable as $function$
  select pg_catalog.string_agg(pg_catalog.right(entry ->> 'resultId', 4), ',' order by ordinality)
  from pg_catalog.jsonb_array_elements(p_begin -> 'rows_json') with ordinality as sent(entry, ordinality)
$function$;
-- A judged row and an invalid row of the settle door, for the result numbered p_n.
create function pg_temp.jrow(p_n integer, p_model text, p_final text, p_r1 text, p_r2 text,
  p_hits text[] default array[]::text[]) returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('resultId', pg_temp.tid(2000 + p_n), 'status', 'judged',
    'modelVerdict', p_model, 'verdict', p_final, 'invalidReason', null,
    'readings', pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'reading', p_r1),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'reading', p_r2)),
    'antiPatternKeys', pg_catalog.to_jsonb(p_hits))
$function$;
create function pg_temp.irow(p_n integer, p_reason text) returns jsonb language sql immutable as $function$
  select pg_catalog.jsonb_build_object('resultId', pg_temp.tid(2000 + p_n), 'status', 'invalid',
    'modelVerdict', null, 'verdict', null, 'invalidReason', p_reason, 'readings', null,
    'antiPatternKeys', null)
$function$;
grant execute on function pg_temp.batch_of(uuid, integer), pg_temp.sent(jsonb),
  pg_temp.jrow(integer, text, text, text, text, text[]), pg_temp.irow(integer, text) to public;

-- The outcome door, as the web runtime, for one Role or every Role.
create function pg_temp.m(p_role uuid, p_as_of timestamptz, p_days integer) returns jsonb language plpgsql
as $function$
declare caller text := current_user; result jsonb;
begin
  set local role provena_web;
  select door.metrics_json into result
  from private.load_autonomous_sourcing_outcome_metrics(pg_temp.tid(11),
    '00000000-0000-4000-8000-000000035501', p_role, p_as_of, p_days) as door;
  execute pg_catalog.format('set local role %I', caller);
  return result;
end
$function$;
grant execute on function pg_temp.m(uuid, timestamptz, integer) to public;

-- A fingerprint of what a replay must never touch: the engine's judgements, batches, decisions,
-- candidacies, learnings, cycles, the status and lock of each result, the judge capability's AI runs and
-- the Role's month spend.
create function pg_temp.product_state() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.concat_ws('|',
    (select pg_catalog.count(*) from app.autonomous_sourcing_judgements),
    (select pg_catalog.count(*) from app.autonomous_sourcing_judgement_batches),
    (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions),
    (select pg_catalog.count(*) from app.candidacies),
    (select pg_catalog.count(*) from app.autonomous_sourcing_learning_versions),
    (select pg_catalog.count(*) from app.autonomous_sourcing_learning_runs),
    (select pg_catalog.count(*) from app.autonomous_sourcing_cycles),
    (select pg_catalog.md5(pg_catalog.string_agg(id::text || status || lock_version::text, ',' order by id))
      from app.autonomous_sourcing_results),
    (select pg_catalog.count(*) from app.ai_runs where capability = 'autonomous_sourcing_judgement'),
    private.autonomous_sourcing_month_spend_micro_usd('00000000-0000-4000-8000-000003550031'))$q$)
$function$;
-- The prompt rows, byte for byte.
create function pg_temp.prompt_state() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(prompt_row)::text, ',' order by prompt_row.id))
    from app.ai_prompt_versions as prompt_row$q$)
$function$;
grant execute on function pg_temp.product_state(), pg_temp.prompt_state() to public;

-- ---------------------------------------------------------------------------
-- Fixture builders
-- ---------------------------------------------------------------------------

-- A Role of a Company with an approved Role Brain holding two must-haves.
create function pg_temp.mk_role(p_role integer, p_brain integer, p_version integer, p_company integer,
  p_title text) returns void language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.tid(p_role), pg_temp.tid(p_company), p_title, 'active', 'America/Toronto',
    pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (pg_temp.tid(p_brain), pg_temp.tid(p_role));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
  values (pg_temp.tid(p_version), pg_temp.tid(p_brain), 1, 'human_edit', 1,
    'replay-v1-' || p_role::text, '{}'::jsonb, pg_temp.tid(11));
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
    pg_catalog.repeat('b', 64), pg_temp.tid(p_version), null);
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

-- ---------------------------------------------------------------------------
-- Fixture: seven Roles of seven Companies with different training-use policies
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000035501',
   'replay-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000035502',
   'replay-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, created_by_member_id) values
  (pg_temp.tid(21), 'Replay Allowed', 'replay-allowed', pg_temp.tid(11)),
  (pg_temp.tid(22), 'Replay Denied', 'replay-denied', pg_temp.tid(11)),
  (pg_temp.tid(23), 'Replay Unknown', 'replay-unknown', pg_temp.tid(11)),
  (pg_temp.tid(24), 'Replay No Policy', 'replay-no-policy', pg_temp.tid(11)),
  (pg_temp.tid(25), 'Replay Allowed Later', 'replay-allowed-later', pg_temp.tid(11)),
  (pg_temp.tid(26), 'Replay Allowed Second', 'replay-allowed-second', pg_temp.tid(11)),
  (pg_temp.tid(27), 'Replay Denied Later', 'replay-denied-later', pg_temp.tid(11));
-- Company 21 and 26 allowed long ago. Company 22 allowed and then denied. Company 23 unknown. Company 24
-- has no policy at all. Company 25 allowed only 100 hours ago, after every decision below. Company 27
-- allowed when its decision was made and denied 200 hours ago, before the requests.
insert into app.company_data_use_policies (company_id, training_use, basis_code, effective_from,
  recorded_by_member_id, recorded_at) values
  (pg_temp.tid(21), 'allowed', 'onboarding_clause', pg_temp.t(2000), pg_temp.tid(11), pg_temp.t(2000)),
  (pg_temp.tid(26), 'allowed', 'onboarding_clause', pg_temp.t(2000), pg_temp.tid(11), pg_temp.t(2000)),
  (pg_temp.tid(22), 'allowed', 'onboarding_clause', pg_temp.t(3000), pg_temp.tid(11), pg_temp.t(3000)),
  (pg_temp.tid(22), 'denied', 'client_instruction', pg_temp.t(2000), pg_temp.tid(11), pg_temp.t(2000)),
  (pg_temp.tid(23), 'unknown', 'onboarding_clause', pg_temp.t(2000), pg_temp.tid(11), pg_temp.t(2000)),
  (pg_temp.tid(25), 'allowed', 'onboarding_clause', pg_temp.t(100), pg_temp.tid(11), pg_temp.t(100)),
  (pg_temp.tid(27), 'allowed', 'onboarding_clause', pg_temp.t(2000), pg_temp.tid(11), pg_temp.t(2000)),
  (pg_temp.tid(27), 'denied', 'client_instruction', pg_temp.t(200), pg_temp.tid(11), pg_temp.t(200));

select pg_temp.mk_role(31, 41, 51, 21, 'Replay Role One');
select pg_temp.mk_role(32, 42, 52, 26, 'Replay Role Two');
select pg_temp.mk_role(33, 43, 53, 22, 'Replay Role Three');
select pg_temp.mk_role(34, 44, 54, 23, 'Replay Role Four');
select pg_temp.mk_role(35, 45, 55, 24, 'Replay Role Five');
select pg_temp.mk_role(36, 46, 56, 25, 'Replay Role Six');
select pg_temp.mk_role(37, 47, 57, 27, 'Replay Role Seven');
-- Role One's Role Brain holds every section the judge reads: an anti-pattern, twenty-two nice-to-haves
-- (the judge gets twenty) one of them over the 1,000 character cut, a background, a level and a rule.
insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind, created_by_member_id)
select pg_temp.tid(51), 'nice_to_have:' || series.k::text, 'nice_to_have',
  case when series.k = 0 then pg_catalog.repeat('Wide text ', 130) else 'Nice thing ' || series.k::text end,
  series.k, 'human_authored', pg_temp.tid(11)
from pg_catalog.generate_series(0, 21) as series(k);
insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
  origin_kind, created_by_member_id) values
  (pg_temp.tid(51), 'anti_pattern:1', 'anti_pattern', 'Changes jobs every year', 0, 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'target_background:1', 'target_background', 'Card processors', 0, 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'seniority:1', 'seniority', 'Staff level', 0, 'human_authored', pg_temp.tid(11)),
  (pg_temp.tid(51), 'location_rule:1', 'location_rule', 'London or remote', 0, 'human_authored', pg_temp.tid(11));

-- Role One's learnings: two lines from a Member, to be read by the judgements below.
insert into app.autonomous_sourcing_learning_versions (id, role_id, version_number, source,
  policy_version_id, created_by_member_id, line_count)
values (pg_temp.tid(81), pg_temp.tid(31), 1, 'human_edit', 'a5000000-0000-4000-8000-000000000001',
  pg_temp.tid(11), 2);
insert into app.autonomous_sourcing_learning_lines (role_id, learnings_version_id, ordinal, stable_key,
  display_text, origin_kind, created_by_member_id) values
  (pg_temp.tid(31), pg_temp.tid(81), 0, 'line:1', 'Prefer people who have run payments', 'human', pg_temp.tid(11)),
  (pg_temp.tid(31), pg_temp.tid(81), 1, 'line:2', 'Staff level beats years of experience', 'human', pg_temp.tid(11));

select pg_temp.mk_target(101, 31, 51, 'Replay Alpha One');
select pg_temp.mk_target(102, 32, 52, 'Replay Beta One');
select pg_temp.mk_target(103, 33, 53, 'Replay Gamma One');
select pg_temp.mk_target(104, 34, 54, 'Replay Delta One');
select pg_temp.mk_target(105, 35, 55, 'Replay Epsilon One');
select pg_temp.mk_target(106, 36, 56, 'Replay Zeta One');
select pg_temp.mk_target(107, 37, 57, 'Replay Eta One');
select pg_temp.mk_cycle(301, 31, 51, 1, 600, 590);
select pg_temp.mk_cycle(302, 32, 52, 1, 600, null);
select pg_temp.mk_cycle(303, 33, 53, 1, 600, null);
select pg_temp.mk_cycle(304, 34, 54, 1, 600, null);
select pg_temp.mk_cycle(305, 35, 55, 1, 600, null);
select pg_temp.mk_cycle(306, 36, 56, 1, 600, null);
select pg_temp.mk_cycle(309, 37, 57, 1, 600, null);
select pg_temp.mk_search(501, 31, 301, 101);
select pg_temp.mk_search(502, 32, 302, 102);
select pg_temp.mk_search(503, 33, 303, 103);
select pg_temp.mk_search(504, 34, 304, 104);
select pg_temp.mk_search(505, 35, 305, 105);
select pg_temp.mk_search(506, 36, 306, 106);
select pg_temp.mk_search(507, 37, 309, 107);

-- Role One: nine current decisions. Results 5 and 6 are drawn judge rejections (the sample). Result 4 was
-- judged with the learnings. Result 7's profile is cleaned up, result 8 was judged under another
-- projection version and result 9's person is suppressed. Result 3 was approved and then rejected, so its
-- current decision is the rejection.
select pg_temp.mk_result(1, 31, 51, 301, 501, 101, 'strong', false, 500);
select pg_temp.mk_result(2, 31, 51, 301, 501, 101, 'maybe', false, 500);
select pg_temp.mk_result(3, 31, 51, 301, 501, 101, 'strong', false, 500);
select pg_temp.mk_result(4, 31, 51, 301, 501, 101, 'maybe', false, 500, pg_temp.tid(81));
select pg_temp.mk_result(5, 31, 51, 301, 501, 101, 'no', true, 500);
select pg_temp.mk_result(6, 31, 51, 301, 501, 101, 'no', true, 500);
select pg_temp.mk_result(7, 31, 51, 301, 501, 101, 'strong', false, 500);
select pg_temp.mk_result(8, 31, 51, 301, 501, 101, 'strong', false, 500, null, 2);
select pg_temp.mk_result(9, 31, 51, 301, 501, 101, 'maybe', false, 500);
select pg_temp.mk_result(10, 32, 52, 302, 502, 102, 'strong', false, 500);
select pg_temp.mk_result(11, 33, 53, 303, 503, 103, 'strong', false, 500);
select pg_temp.mk_result(12, 34, 54, 304, 504, 104, 'maybe', false, 500);
select pg_temp.mk_result(13, 35, 55, 305, 505, 105, 'maybe', false, 500);
select pg_temp.mk_result(14, 36, 56, 306, 506, 106, 'strong', false, 500);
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
select pg_temp.decide(11, 11, 'approved', 390);
select pg_temp.decide(12, 12, 'rejected', 389);
select pg_temp.decide(13, 13, 'rejected', 388);
select pg_temp.decide(14, 14, 'approved', 387);
select pg_temp.decide(15, 15, 'approved', 386);

-- The learnings keep two decisions as examples. Result 7's profile is blanked directly: the redaction
-- step never blanks the snapshot of a decided result, so this forces the state the guard exists for. Result
-- 9's person is suppressed for Company 21.
insert into app.autonomous_sourcing_learning_examples (role_id, learnings_version_id, decision_id, kind,
  ordinal) values
  (pg_temp.tid(31), pg_temp.tid(81), pg_temp.tid(5001), 'approval', 0),
  (pg_temp.tid(31), pg_temp.tid(81), pg_temp.tid(5002), 'reject', 1);
update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
  profile_redacted_at = pg_temp.t(450) where id = pg_temp.tid(1507);
insert into app.company_suppressions (id, company_id, person_id, reason, source_type, is_active,
  created_by_actor_kind, created_by_member_id)
values (pg_temp.tid(91), pg_temp.tid(21), pg_temp.tid(1009), 'client_dnc', 'cpl_manual', true,
  'member', pg_temp.tid(11));

-- An open cycle of Role One that is judging a batch with its learnings version pinned: the engine's own
-- begin door reads it, so the replay's helpers can be held equal to that door.
insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id)
values (pg_temp.tid(9100), 'autonomous_sourcing_cycle', pg_temp.tid(307),
  'provena/autonomous-sourcing-cycle.requested.v1',
  pg_catalog.jsonb_build_object('schemaVersion', 1, 'recordId', pg_temp.tid(307)), 1,
  'replay-fixture-cycle-307', pg_catalog.gen_random_uuid());
insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
  idempotency_key, input_json, correlation_id, claim_token, lease_expires_at, started_at, heartbeat_at,
  workflow_outbox_event_id)
values (pg_temp.tid(407), 'run-autonomous-sourcing-cycle-v1', 'bulk', 'autonomous_sourcing_cycle',
  pg_temp.tid(307), 'processing', 1, 'replay-cycle-307', '{}'::jsonb, pg_catalog.gen_random_uuid(),
  pg_temp.tid(9001), pg_catalog.now() + interval '10 minutes', pg_catalog.now(), pg_catalog.now(),
  pg_temp.tid(9100));
insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger, policy_version_id,
  role_brain_version_id, learnings_version_id, job_run_id, judgement_prompt_version_id,
  judgements_planned_at, started_at)
values (pg_temp.tid(307), pg_temp.tid(31), 2, 'judging', 'manual',
  'a5000000-0000-4000-8000-000000000001', pg_temp.tid(51), pg_temp.tid(81), pg_temp.tid(407),
  'a7000000-0000-4000-8000-000000000001', pg_catalog.now(), pg_catalog.now());
insert into app.people (id, full_name) values (pg_temp.tid(1020), 'Zephyr Quillfeather 20');
insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name, profile_json,
  content_checksum, observed_at)
values (pg_temp.tid(1520), pg_temp.tid(1020), 5, 'Zephyr Quillfeather 20',
  pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.'),
  'replay-20', pg_catalog.now());
insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id, first_cycle_id,
  search_id, target_company_id, status)
values (pg_temp.tid(2020), pg_temp.tid(31), pg_temp.tid(1020), pg_temp.tid(1520), pg_temp.tid(307),
  pg_temp.tid(501), pg_temp.tid(101), 'awaiting_judgement');
insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, status,
  result_ids) values (pg_temp.tid(3020), pg_temp.tid(31), pg_temp.tid(307), 0, 'queued',
  array[pg_temp.tid(2020)]);

-- A second judge prompt row, not active, and a retired one.
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort)
select pg_temp.tid(61), prompt_row.capability, 2, prompt_row.provider, prompt_row.model_default,
  'replay fixture template', prompt_row.output_schema_json, prompt_row.schema_hash,
  prompt_row.reasoning_effort
from app.ai_prompt_versions as prompt_row
where prompt_row.id = 'a7000000-0000-4000-8000-000000000001';
insert into app.ai_prompt_versions (id, capability, version_number, provider, model_default,
  prompt_template, output_schema_json, schema_hash, reasoning_effort, created_at, activated_at, retired_at)
select pg_temp.tid(62), prompt_row.capability, 3, prompt_row.provider, prompt_row.model_default,
  'replay fixture retired template', prompt_row.output_schema_json, prompt_row.schema_hash,
  prompt_row.reasoning_effort, pg_catalog.now() - interval '10 days',
  pg_catalog.now() - interval '3 days', pg_catalog.now() - interval '2 days'
from app.ai_prompt_versions as prompt_row
where prompt_row.id = 'a7000000-0000-4000-8000-000000000001';
reset role;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants and lock-down
-- ---------------------------------------------------------------------------

create temporary table replay_doors (signature text primary key, runtime_role text) on commit drop;
insert into replay_doors (signature, runtime_role) values
  ('private.request_autonomous_sourcing_judge_replay(uuid, uuid, uuid, uuid, integer, bigint, uuid, uuid, boolean)', 'provena_release_operator'),
  ('private.read_autonomous_sourcing_judge_replay_report(uuid)', 'provena_release_operator'),
  ('private.claim_autonomous_sourcing_judge_replay(uuid)', 'provena_worker'),
  ('private.begin_autonomous_sourcing_judge_replay_batch(uuid, uuid, uuid)', 'provena_worker'),
  ('private.settle_autonomous_sourcing_judge_replay_batch(uuid, uuid, uuid, text, jsonb, text, integer, integer, bigint, text)', 'provena_worker'),
  ('private.release_autonomous_sourcing_judge_replay(uuid, uuid)', 'provena_worker'),
  ('private.finalize_autonomous_sourcing_judge_replay(uuid, uuid, text)', 'provena_worker'),
  ('private.dead_letter_autonomous_sourcing_judge_replay(uuid)', 'provena_worker'),
  ('private.autonomous_sourcing_judge_projection_version()', null),
  ('private.autonomous_sourcing_replay_verdict_is_bounded(jsonb, text[], text, text)', null),
  ('private.autonomous_sourcing_judge_brain_json(uuid)', null),
  ('private.autonomous_sourcing_judge_learnings(uuid, uuid)', null),
  ('private.autonomous_sourcing_judge_replay_eligible(uuid, timestamp with time zone)', null),
  ('private.autonomous_sourcing_judge_replay_plan(jsonb, integer, integer)', null),
  ('private.close_autonomous_sourcing_judge_replay_rows(uuid, uuid)', null),
  ('private.interrupt_autonomous_sourcing_judge_replay_batches(uuid)', null),
  ('private.finish_autonomous_sourcing_judge_replay(uuid, text, text, text, text)', null),
  ('private.autonomous_sourcing_replay_spend_between(uuid, timestamp with time zone, timestamp with time zone)', null),
  ('private.autonomous_sourcing_replay_count_between(uuid[], timestamp with time zone, timestamp with time zone)', null);
grant select on replay_doors to public;

select is((select pg_catalog.count(*)::integer from replay_doors as door
  where pg_catalog.to_regprocedure(door.signature) is not null),
  19, 'the eight doors and the eleven helpers exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261125070945'
    and revision.minimum_runtime_revision = '20261117030958'
    and revision.release_sha is null), 1,
  'the ledger records the revision and keeps the floor');
select is((select pg_catalog.count(*)::integer
  from replay_doors as door
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
    is distinct from (door.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the operator doors run only as the release operator, the worker doors only as the worker and the eleven helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join replay_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosecdef and proc_row.proconfig = array['search_path=""']
    and proc_row.proname <> 'autonomous_sourcing_judge_replay_plan'
    and proc_row.proname <> 'autonomous_sourcing_replay_verdict_is_bounded'
    and proc_row.proname <> 'autonomous_sourcing_judge_projection_version'),
  16, 'every function that reads or writes a table is security definer with an empty search path');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join replay_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proconfig is distinct from array['search_path=""']),
  0, 'and none has a search path other than the empty one');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text,
    ',' order by proc_row.proname)
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('read_autonomous_sourcing_judge_replay_report',
      'autonomous_sourcing_judge_replay_eligible', 'autonomous_sourcing_judge_brain_json',
      'autonomous_sourcing_judge_learnings', 'autonomous_sourcing_replay_spend_between',
      'autonomous_sourcing_replay_count_between')),
  'autonomous_sourcing_judge_brain_json:s,autonomous_sourcing_judge_learnings:s,autonomous_sourcing_judge_replay_eligible:s,autonomous_sourcing_replay_count_between:s,autonomous_sourcing_replay_spend_between:s,read_autonomous_sourcing_judge_replay_report:s',
  'the report door and the readers it and the request share, and the two replay spend readers, are stable, so they take no lock and read one snapshot');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join replay_doors as door on door.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.prosrc ~* '(insert into|update|delete from)\s+app\.(ai_prompt_versions|autonomous_sourcing_judgement|autonomous_sourcing_results|autonomous_sourcing_review_decisions|autonomous_sourcing_learning|autonomous_sourcing_cycles|candidacies|role_brain|autonomous_sourcing_settings)'),
  0, 'no replay door or helper writes a prompt row, judgement, judgement batch, result, decision, candidacy, learning, cycle, Role Brain or setting');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname = 'read_autonomous_sourcing_judge_replay_report'
    and proc_row.prosrc ~* '(for update|for share|lock table|insert into|update app|delete from)'),
  0, 'the report door holds no lock statement and writes nothing');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname like '%judge\_replay%' and pg_catalog.char_length(proc_row.proname) >= 63),
  0, 'no function name reaches the 63 character limit and risks truncation');
select is((select pg_catalog.count(*)::integer
  from (select conname as name from pg_catalog.pg_constraint
      where conrelid in ('app.autonomous_sourcing_judge_replays'::pg_catalog.regclass,
        'app.autonomous_sourcing_judge_replay_batches'::pg_catalog.regclass,
        'app.autonomous_sourcing_judge_replay_results'::pg_catalog.regclass)
    union all select relname from pg_catalog.pg_class
      where relnamespace = 'app'::pg_catalog.regnamespace
        and relname like 'autonomous\_sourcing\_judge\_replay%') as names
  where pg_catalog.char_length(names.name) >= 63),
  0, 'no table, index or constraint name of the replay tables was cut at 63 characters');
select is((select pg_catalog.count(*)::integer
  from (values ('app.autonomous_sourcing_judge_replays'), ('app.autonomous_sourcing_judge_replay_batches'),
    ('app.autonomous_sourcing_judge_replay_results')) as replay_table(name)
  where (select relation.relrowsecurity from pg_catalog.pg_class as relation
      where relation.oid = replay_table.name::pg_catalog.regclass)
    and (select pg_catalog.array_agg(policy.polname::text)
      from pg_catalog.pg_policy as policy
      where policy.polrelid = replay_table.name::pg_catalog.regclass) = array['backup_select']),
  3, 'the three tables have row-level security and only the backup read policy');
select is((select pg_catalog.count(*)::integer
  from (values ('app.autonomous_sourcing_judge_replays'), ('app.autonomous_sourcing_judge_replay_batches'),
    ('app.autonomous_sourcing_judge_replay_results')) as replay_table(name)
  cross join (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('anon'),
    ('authenticated'), ('service_role'), ('authenticator'), ('supabase_auth_admin'), ('public'))
    as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'),
    ('trigger')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, replay_table.name, privilege.privilege_name)),
  0, 'no runtime role holds any privilege on the three tables');
select is((select pg_catalog.count(*)::integer
  from (values ('app.autonomous_sourcing_judge_replays'), ('app.autonomous_sourcing_judge_replay_batches'),
    ('app.autonomous_sourcing_judge_replay_results')) as replay_table(name)
  where pg_catalog.has_table_privilege('provena_backup', replay_table.name, 'select')),
  3, 'the backup role reads all three');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'job_runs_autonomous_sourcing_judge_replay_shape_check'
    and constraint_row.convalidated), 1, 'the job run shape check is validated');
select is((select pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.load_autonomous_sourcing_outcome_metrics(uuid,uuid,uuid,timestamp with time zone,integer)'::pg_catalog.regprocedure),
    'private.autonomous_sourcing_replay_count_between(') > 0), true,
  'the outcome door counts the replays of the Roles in scope through the count helper');
select is((select pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.load_autonomous_sourcing_outcome_metrics(uuid,uuid,uuid,timestamp with time zone,integer)'::pg_catalog.regprocedure),
    'sum(figure.replay_count)')), 0, 'and no longer adds the per-Role counts');
select is((select pg_catalog.pg_get_expr(index_row.indpred, index_row.indrelid)
    is null and index_row.indisunique
  from pg_catalog.pg_index as index_row
  where index_row.indexrelid = 'app.autonomous_sourcing_judge_replays_one_active_key'::pg_catalog.regclass),
  true, 'one active replay is a unique index over the generated active key');
select is((select attribute_row.attgenerated::text from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_judge_replays'::pg_catalog.regclass
    and attribute_row.attname = 'active_key'), 's', 'and the active key is a stored generated column');
select throws_ok($q$select pg_temp.x($sql$insert into app.autonomous_sourcing_judge_replays (kind, prompt_version_id,
    max_decisions, cost_cap_micro_usd, job_run_id, requested_by_member_id, correlation_id)
  values ('learning', 'a7000000-0000-4000-8000-000000000001', 10, 200000,
    '00000000-0000-4000-8000-000003559901', '00000000-0000-4000-8000-000003550011',
    pg_catalog.gen_random_uuid())$sql$)$q$, '23514', null,
  'the shape of a prompt replay is the only one a replay row may have');


-- ---------------------------------------------------------------------------
-- Learnings and Role Brain parity with the engine's own begin door
-- ---------------------------------------------------------------------------

-- The engine's begin door v2 for the cycle that pinned Role One's learnings, as the worker.
select pg_temp.keep('engine_begin', pg_temp.as_role('provena_worker', pg_catalog.format(
  'select * from private.begin_autonomous_sourcing_judgement_batch_v2(%L, %L, %L)',
  pg_temp.tid(307), pg_temp.tid(9001), pg_temp.tid(3020)))::text);
select is(pg_temp.kv('engine_begin')::jsonb ->> 'outcome', 'admitted', 'the engine''s begin door admits the parity batch');
select is(pg_temp.q($q$select private.autonomous_sourcing_judge_brain_json(
    '00000000-0000-4000-8000-000003550051')::text$q$)::jsonb,
  pg_temp.kv('engine_begin')::jsonb -> 'role_brain_json',
  'the replay''s Role Brain JSON is the engine''s for the same version');
select is(pg_temp.q($q$select pg_catalog.jsonb_array_length(
    private.autonomous_sourcing_judge_brain_json('00000000-0000-4000-8000-000003550051') -> 'niceToHaves')::text$q$),
  '20', 'which cuts a section at twenty items');
select is(pg_temp.q($q$select pg_catalog.length(
    private.autonomous_sourcing_judge_brain_json('00000000-0000-4000-8000-000003550051') -> 'niceToHaves' -> 0 ->> 'text')::text$q$),
  '1000', 'and each item at 1,000 characters');
select is(pg_temp.q($q$select learned.lines_json::text
    from private.autonomous_sourcing_judge_learnings(
      '00000000-0000-4000-8000-000003550031', '00000000-0000-4000-8000-000003550081') as learned$q$)::jsonb,
  pg_temp.kv('engine_begin')::jsonb -> 'learnings_json',
  'the replay''s learnings lines are the engine''s for the same version');
select is(pg_temp.q($q$select learned.examples_json::text
    from private.autonomous_sourcing_judge_learnings(
      '00000000-0000-4000-8000-000003550031', '00000000-0000-4000-8000-000003550081') as learned$q$)::jsonb,
  pg_temp.kv('engine_begin')::jsonb -> 'examples_json',
  'and its examples are the engine''s, a decision with what the judge said and the picks and no note');
select is(pg_temp.kv('engine_begin')::jsonb -> 'examples_json',
  '[{"kind": "approval", "outcome": "approved", "judgeVerdict": "strong", "quickPicks": ["great_fit"]},
    {"kind": "reject", "outcome": "rejected", "judgeVerdict": "maybe", "quickPicks": ["wrong_level"]}]'::jsonb,
  'those examples are the two seeded decisions in order');
select is(pg_temp.q($q$select learned.lines_json::text || learned.examples_json::text
    from private.autonomous_sourcing_judge_learnings(
      '00000000-0000-4000-8000-000003550031', null) as learned$q$), '[][]',
  'a Role with no learnings version has no lines and no examples');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from private.autonomous_sourcing_judge_learnings(
    '00000000-0000-4000-8000-000003550032', '00000000-0000-4000-8000-000003550081')$q$), '1',
  'and a version asked under another Role reads nothing of the Role''s own');
select is(pg_temp.q($q$select (select learned.lines_json::text from private.autonomous_sourcing_judge_learnings(
    '00000000-0000-4000-8000-000003550032', '00000000-0000-4000-8000-000003550081') as learned)$q$), '[]',
  'because the version''s rows are keyed to its own Role');

-- What the engine looks like before any replay, taken after the engine's own door wrote its AI run.
select pg_temp.keep('state_before', pg_temp.product_state());
select pg_temp.keep('prompts_before', pg_temp.prompt_state());
select pg_temp.keep('outcome_before', (pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90) #- '{engine,replay}')::text);
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 0, "ai": {"chargedMicroUsd": 0, "knownMicroUsd": 0, "unknownCount": 0}}'::jsonb,
  'before any replay the outcome door shows an empty replay line for Role One');

-- ---------------------------------------------------------------------------
-- The request: gates, prompt rules and selection, as a dry run first
-- ---------------------------------------------------------------------------

select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 2000000, null, true,
    pg_temp.tid(12), '00000000-0000-4000-8000-000000035502') ->> 'outcome',
  'actor_forbidden', 'a revoked Member is refused');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 2000000, null, true,
    pg_temp.tid(11), '00000000-0000-4000-8000-000000035502') ->> 'outcome',
  'actor_forbidden', 'a Member paired with another auth user is refused');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 2000000, null, true,
    pg_catalog.gen_random_uuid(), '00000000-0000-4000-8000-000000035501') ->> 'outcome',
  'actor_forbidden', 'an unknown Member is refused');
select is(pg_temp.req(null, pg_temp.tid(31), 100, 2000000, null, true) ->> 'outcome',
  'invalid_request', 'a request with no prompt is invalid');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 0, 2000000, null, true) ->> 'outcome',
  'invalid_request', 'no decisions is invalid');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 1001, 2000000, null, true) ->> 'outcome',
  'invalid_request', 'more than 1,000 decisions is invalid');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 50000001, null, true) ->> 'outcome',
  'invalid_request', 'a cost cap over fifty dollars is invalid');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 0, null, true) ->> 'outcome',
  'invalid_request', 'a cost cap of nothing is invalid');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 199999, null, true) ->> 'outcome',
  'cost_cap_too_low', 'a cost cap under one batch reserve is too low');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 2000000, null, false) ->> 'outcome',
  'invalid_request', 'a real request with no idempotency key is invalid');
select is(pg_temp.req(pg_catalog.gen_random_uuid(), pg_temp.tid(31), 100, 2000000, null, true) ->> 'outcome',
  'prompt_not_found', 'an absent prompt is not found');
select is(pg_temp.req('a6000000-0000-4000-8000-000000000001', pg_temp.tid(31), 100, 2000000, null, true) ->> 'outcome',
  'prompt_not_found', 'a prompt of another capability is not found');
select is(pg_temp.req(pg_temp.tid(62), pg_temp.tid(31), 100, 2000000, null, true) ->> 'outcome',
  'prompt_retired', 'a retired judge prompt is refused');
select is(pg_temp.req(pg_temp.tid(61), pg_catalog.gen_random_uuid(), 100, 2000000, null, true) ->> 'outcome',
  'role_not_found', 'a Role that does not exist is not found');

select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 2000000, null, true)),
  'estimated,9,6,0,1,1,1,2,800000',
  'an inactive prompt over Role One is estimated: nine current decisions, one cleaned up, one under another projection, one suppressed, six selected in two batches');
select is(pg_temp.counts(pg_temp.req('a7000000-0000-4000-8000-000000000001', pg_temp.tid(31), 100, 2000000, null, true)),
  'estimated,9,6,0,1,1,1,2,800000', 'and the active prompt is accepted too');
select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), pg_temp.tid(32), 100, 2000000, null, true)),
  'estimated,1,1,0,0,0,0,1,400000', 'the Role filter reaches Role Two alone');
select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), null, 100, 2000000, null, true)),
  'estimated,15,7,5,1,1,1,3,1200000',
  'every Role is fifteen decisions: five left out for consent, three skipped and seven selected in three batches');
select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 3, 2000000, null, true)),
  'estimated,9,3,0,1,1,1,1,400000', 'the most-decisions limit cuts only what would be sent');
select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), pg_temp.tid(33), 100, 2000000, null, true)),
  'nothing_to_replay,1,0,1,0,0,0',
  'a Company that denied training use after allowing it is left out and counted, and nothing is left to replay');
select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), pg_temp.tid(34), 100, 2000000, null, true)),
  'nothing_to_replay,1,0,1,0,0,0', 'a Company whose policy is unknown is left out and counted');
select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), pg_temp.tid(35), 100, 2000000, null, true)),
  'nothing_to_replay,1,0,1,0,0,0', 'a Company with no policy is left out and counted');
select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), pg_temp.tid(36), 100, 2000000, null, true)),
  'nothing_to_replay,1,0,1,0,0,0',
  'a Company that allowed training use only after the decision was made is left out and counted');
select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), pg_temp.tid(37), 100, 2000000, null, true)),
  'nothing_to_replay,1,0,1,0,0,0',
  'a Company that allowed training use when the decision was made and denied it before the request is left out and counted');
select is((select pg_temp.q($q$select (
    (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replays)
    + (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results)
    + (select pg_catalog.count(*) from app.idempotency_records where scope = 'autonomous_sourcing.judge_replay')
    + (select pg_catalog.count(*) from app.outbox_events where event_type like '%judge-replay%')
    + (select pg_catalog.count(*) from app.job_runs where job_type = 'replay-autonomous-sourcing-judgement-v1')
    + (select pg_catalog.count(*) from app.audit_events where action like 'autonomous_sourcing.judge_replay%'))::text$q$)),
  '0', 'all those dry runs wrote nothing: no replay, result, idempotency record, event, job run or audit row');

-- ---------------------------------------------------------------------------
-- The helpers the doors share
-- ---------------------------------------------------------------------------

create function pg_temp.plan(p_rows integer, p_characters integer, p_budget integer default 32000,
  p_cap integer default 8) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(planned.batch_index::text || ':' || planned.members::text, ',' order by planned.batch_index)
    from (select plan_row.batch_index, pg_catalog.count(*) as members
      from private.autonomous_sourcing_judge_replay_plan((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'resultId', pg_catalog.gen_random_uuid(), 'roleId', '00000000-0000-4000-8000-000003550031',
          'brainId', '00000000-0000-4000-8000-000003550051', 'learningsId', null, 'characters', %s, 'position', series.k))
        from pg_catalog.generate_series(1, %s) as series(k)), %s, %s) as plan_row
      group by plan_row.batch_index) as planned$q$, p_characters, p_rows, p_budget, p_cap))
$function$;
grant execute on function pg_temp.plan(integer, integer, integer, integer) to public;
select is(pg_temp.plan(10, 600), '0:8,1:2', 'the planner closes a batch at eight results');
select is(pg_temp.plan(3, 20000), '0:1,1:1,2:1', 'and when the next result would pass the character budget');
select is(pg_temp.plan(1, 40000), '0:1', 'a single result over the budget gets a batch of its own');
select is(pg_temp.q($q$select pg_catalog.string_agg(planned.batch_index::text || ':' || planned.members::text, ',' order by planned.batch_index)
  from (select plan_row.batch_index, pg_catalog.count(*) as members
    from private.autonomous_sourcing_judge_replay_plan((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'resultId', pg_catalog.gen_random_uuid(), 'roleId', role_ref.role_id, 'brainId', role_ref.brain_id,
        'learningsId', role_ref.learnings_id, 'characters', 600, 'position', series.k))
      from pg_catalog.generate_series(1, 2) as series(k)
      cross join (values ('00000000-0000-4000-8000-000003550031'::uuid, '00000000-0000-4000-8000-000003550051'::uuid, null::uuid),
        ('00000000-0000-4000-8000-000003550031'::uuid, '00000000-0000-4000-8000-000003550051'::uuid, '00000000-0000-4000-8000-000003550081'::uuid),
        ('00000000-0000-4000-8000-000003550032'::uuid, '00000000-0000-4000-8000-000003550052'::uuid, null::uuid))
        as role_ref(role_id, brain_id, learnings_id)), 32000, 8) as plan_row
    group by plan_row.batch_index) as planned$q$), '0:2,1:2,2:2',
  'a batch never mixes Roles, Role Brain versions or learnings versions');
select throws_ok($q$select pg_temp.q($sql$select * from private.autonomous_sourcing_judge_replay_plan('[]'::jsonb, 0, 8)$sql$)$q$,
  '22023', 'invalid_judge_replay_batch_plan', 'a plan with no budget is refused');
select is(pg_temp.q($q$select private.autonomous_sourcing_replay_verdict_is_bounded(
    '[{"stableKey": "must_have:1", "reading": "met"}]'::jsonb, array[]::text[], 'strong', 'strong')::text$q$),
  'true', 'a strong verdict with every reading met is bounded');
select is(pg_temp.q($q$select private.autonomous_sourcing_replay_verdict_is_bounded(
    '[{"stableKey": "must_have:1", "reading": "met", "evidence": "x"}]'::jsonb, array[]::text[], 'strong', 'strong')::text$q$),
  'false', 'a reading with an evidence key is not');
select is(pg_temp.q($q$select private.autonomous_sourcing_replay_verdict_is_bounded(
    '[{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:1", "reading": "met"}]'::jsonb,
    array[]::text[], 'strong', 'strong')::text$q$), 'false', 'nor is a repeated key');
select is(pg_temp.q($q$select private.autonomous_sourcing_replay_verdict_is_bounded('[]'::jsonb, array[]::text[], 'strong', 'strong')::text$q$),
  'false', 'nor strong with no reading at all');
select is(pg_temp.q($q$select private.autonomous_sourcing_replay_verdict_is_bounded(
    '[{"stableKey": "must_have:1", "reading": "met"}]'::jsonb, array['anti_pattern:1'], 'maybe', 'maybe')::text$q$),
  'false', 'nor a verdict above no with an anti-pattern hit');
select is(pg_temp.q($q$select private.autonomous_sourcing_replay_verdict_is_bounded(
    '[{"stableKey": "must_have:1", "reading": "met"}]'::jsonb, array['anti_pattern:1'], 'maybe', 'no')::text$q$),
  'true', 'but no with one is');
select is(pg_temp.q($q$select pg_catalog.string_agg(pg_catalog.right(eligible.result_id::text, 4) || ':' || eligible.human_decision || ':' || coalesce(eligible.exclusion, 'none'),
    ',' order by eligible.decided_at, eligible.decision_id)
  from private.autonomous_sourcing_judge_replay_eligible('00000000-0000-4000-8000-000003550031',
    pg_catalog.now() - interval '350 hours') as eligible where right(eligible.result_id::text, 4) in ('2003', '2008')$q$),
  '2003:approved:none,2008:approved:projection',
  'as of a time between the approval and the rejection that replaced it a result counts once, as the approval, and a judgement under another projection version is left out');

-- ---------------------------------------------------------------------------
-- Replay 1: an inactive prompt over Role One, from the request to the report
-- ---------------------------------------------------------------------------

select pg_temp.keep('q1', pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 2000000, pg_temp.tid(9201), false)::text);
select pg_temp.keep('r1', pg_temp.kv('q1')::jsonb ->> 'replay_id');
select is(pg_temp.counts(pg_temp.kv('q1')::jsonb), 'requested,9,6,0,1,1,1,2,800000',
  'the request for an inactive prompt is accepted with the counts the dry run gave');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws(',', replay_row.kind, replay_row.status,
    (replay_row.role_id = %L)::text, (replay_row.prompt_version_id = %L)::text,
    (replay_row.learnings_version_id is null)::text, replay_row.max_decisions::text,
    replay_row.cost_cap_micro_usd::text, replay_row.scope_count::text, replay_row.selected_count::text,
    replay_row.excluded_consent_count::text, replay_row.skipped_redacted_count::text,
    replay_row.skipped_projection_count::text, replay_row.skipped_suppressed_count::text,
    replay_row.cost_micro_usd::text, replay_row.active_key, (replay_row.requested_by_member_id = %L)::text,
    replay_row.lock_version::text)
  from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$,
  pg_temp.tid(31), pg_temp.tid(61), pg_temp.tid(11), pg_temp.kv('r1'))),
  'prompt,queued,true,true,true,100,2000000,9,6,0,1,1,1,0,global,true,0',
  'the replay row pins the prompt, the limits and the counts, and is the one active replay');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(
    pg_catalog.right(result_row.result_id::text, 4) || ':' || result_row.human_decision || ':'
    || result_row.reject_sample::text || ':' || result_row.original_verdict || ':' || result_row.status,
    ',' order by result_row.decided_at desc, result_row.decision_id desc)
  from app.autonomous_sourcing_judge_replay_results as result_row where result_row.replay_id = %L$q$,
  pg_temp.kv('r1'))),
  '2003:rejected:false:strong:pending,2006:rejected:true:no:pending,2005:approved:true:no:pending,2004:approved:false:maybe:pending,2002:rejected:false:maybe:pending,2001:approved:false:strong:pending',
  'six results are pending, newest current decision first: result 3 is the rejection that replaced its approval, and the original verdict is the judgement the Member saw');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text
  from app.autonomous_sourcing_judge_replay_results as result_row
  join app.autonomous_sourcing_judgements as judgement_row on judgement_row.id = result_row.judgement_id
  where result_row.replay_id = %L and result_row.original_verdict = judgement_row.verdict
    and result_row.original_prompt_version_id = judgement_row.prompt_version_id
    and result_row.role_brain_version_id = judgement_row.role_brain_version_id
    and result_row.learnings_version_id is not distinct from judgement_row.learnings_version_id
    and result_row.projection_version = judgement_row.projection_version
    and result_row.profile_snapshot_id = judgement_row.profile_snapshot_id$q$, pg_temp.kv('r1'))),
  '6', 'each result carries the inputs of the judgement the Member saw');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws(',', job_row.job_type, job_row.workload_lane,
    job_row.status::text, job_row.subject_type, (job_row.subject_id = %L)::text,
    job_row.attempt_number::text, (job_row.workflow_outbox_event_id = %L)::text,
    (job_row.claim_token is null)::text)
  from app.job_runs as job_row where job_row.id = (
    select replay_row.job_run_id from app.autonomous_sourcing_judge_replays as replay_row
    where replay_row.id = %L)$q$, pg_temp.kv('r1'), pg_temp.kv('q1')::jsonb ->> 'outbox_event_id', pg_temp.kv('r1'))),
  'replay-autonomous-sourcing-judgement-v1,bulk,pending,autonomous_sourcing_judge_replay,true,1,true,true',
  'the job run is pending on the bulk lane and points at the event');
select is(pg_temp.q(pg_catalog.format($q$select (event_row.payload_json - 'correlationId' - 'outboxEventId' - 'recordId')::text
    || '|' || event_row.event_type || '|' || event_row.aggregate_type || '|'
    || (event_row.payload_json ->> 'recordId' = %L)::text || '|'
    || (event_row.payload_json ->> 'outboxEventId' = event_row.id::text)::text
  from app.outbox_events as event_row where event_row.id = %L$q$, pg_temp.kv('r1'),
  pg_temp.kv('q1')::jsonb ->> 'outbox_event_id')),
  '{"roleId": null, "companyId": null, "candidacyId": null, "causationId": null, "schemaVersion": 1}|provena/autonomous-sourcing-judge-replay.requested.v1|autonomous_sourcing_judge_replay|true|true',
  'the event carries the replay''s id and nothing else: no Company, Role, decision, profile or prompt');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text || ':' || pg_catalog.min(audit_row.action)
    || ':' || (pg_catalog.min(audit_row.member_id::text) = %L)::text || ':'
    || (select pg_catalog.string_agg(key_row.key, ',' order by key_row.key collate "C")
      from pg_catalog.jsonb_object_keys(pg_catalog.min(audit_row.after_json::text)::jsonb) as key_row(key))
  from app.audit_events as audit_row where audit_row.resource_id = %L$q$, pg_temp.tid(11), pg_temp.kv('r1'))),
  '1:autonomous_sourcing.judge_replay_requested:true:costCapMicroUsd,excludedConsentCount,jobRunId,maxDecisions,outboxEventId,promptVersionId,replayId,roleId,scopeCount,selectedCount,skippedProjectionCount,skippedRedactedCount,skippedSuppressedCount',
  'one audit row names the Member and holds identifiers and counts only');
select is(pg_temp.counts(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 2000000, pg_temp.tid(9201), false)),
  'replayed,9,6,0,1,1,1', 'the same request key and body replays the answer');
select is((pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 2000000, pg_temp.tid(9201), false)
    ->> 'replay_id') = pg_temp.kv('r1'), true, 'and names the same replay');
select is(pg_temp.q($q$select ((select pg_catalog.count(*) from app.autonomous_sourcing_judge_replays)
    || ':' || (select pg_catalog.count(*) from app.outbox_events where event_type like '%judge-replay%')
    || ':' || (select pg_catalog.count(*) from app.audit_events where action like 'autonomous_sourcing.judge_replay%'))$q$),
  '1:1:1', 'with no second replay, event or audit row');
select is(pg_temp.req(pg_temp.tid(61), null, 100, 2000000, pg_temp.tid(9201), false) ->> 'outcome',
  'idempotency_conflict', 'the same key with another body is a conflict');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(32), 100, 2000000, pg_temp.tid(9202), false) ->> 'outcome',
  'replay_active', 'a second replay while one is queued is refused');
select is(pg_temp.q($q$select record_row.status || ':' || (record_row.response_json ->> 'outcome')
  from app.idempotency_records as record_row
  where record_row.scope = 'autonomous_sourcing.judge_replay' and record_row.idempotency_key
    = '00000000-0000-4000-8000-000003559202'$q$), 'failed:replay_active',
  'and the refusal is recorded against its key');
select is(pg_temp.prompt_state(), pg_temp.kv('prompts_before'),
  'no prompt row changed: the whole table is byte for byte what it was');
select is(pg_temp.q($q$select pg_catalog.count(*)::text || ':' || pg_catalog.min(prompt_row.id::text)
  from app.ai_prompt_versions as prompt_row where prompt_row.capability = 'autonomous_sourcing_judgement'
    and prompt_row.activated_at is not null and prompt_row.retired_at is null$q$),
  '1:a7000000-0000-4000-8000-000000000001', 'and version 1 is still the only active judge prompt');
select is(pg_temp.q($q$select (activated_at is null)::text from app.ai_prompt_versions
  where id = '00000000-0000-4000-8000-000003550061'$q$), 'true', 'while the replayed version was never activated');

-- The first claim plans two batches: Role One's learnings-free results, and the one judged with learnings.
select pg_temp.keep('c1', pg_temp.claim(pg_temp.kv('r1')::uuid)::text);
select is(pg_temp.kv('c1')::jsonb ->> 'outcome', 'claimed', 'the worker claims the replay');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(batch_row.batch_index::text || ':'
    || (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results as member_row
      where member_row.batch_id = batch_row.id)::text || ':' || (batch_row.role_id = %L)::text || ':'
    || (batch_row.role_brain_version_id = %L)::text || ':'
    || coalesce((batch_row.learnings_version_id = %L)::text, 'none') || ':' || batch_row.status
    || ':' || batch_row.attempt_count::text, ',' order by batch_row.batch_index)
  from app.autonomous_sourcing_judge_replay_batches as batch_row where batch_row.replay_id = %L$q$,
  pg_temp.tid(31), pg_temp.tid(51), pg_temp.tid(81), pg_temp.kv('r1'))),
  '0:5:true:true:none:pending:0,1:1:true:true:true:pending:0',
  'one batch of five holds the results judged without learnings and one of one the result judged with them');
select is((pg_temp.kv('c1')::jsonb -> 'pending_json') #- '{0,batchId}' #- '{1,batchId}',
  '[{"batchIndex": 0, "attemptCount": 0}, {"batchIndex": 1, "attemptCount": 0}]'::jsonb,
  'the claim lists both batches as pending with no attempt made');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.status || ':' || (replay_row.started_at is not null)::text
  from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('r1'))),
  'judging:true', 'and the replay is judging');
select is(pg_temp.claim(pg_temp.kv('r1')::uuid) ->> 'outcome', 'busy', 'a second claim while the lease is live is busy');
select is(pg_temp.claim(null) ->> 'outcome', 'not_found', 'no replay id is not found');
select is(pg_temp.claim(pg_catalog.gen_random_uuid()) ->> 'outcome', 'not_found', 'an unknown replay is not found');

select pg_temp.keep('t1', pg_temp.kv('c1')::jsonb ->> 'claim_token');
select pg_temp.keep('b1a', pg_temp.batch_of(pg_temp.kv('r1')::uuid, 3)::text);
select pg_temp.keep('b1b', pg_temp.batch_of(pg_temp.kv('r1')::uuid, 4)::text);
select is(pg_temp.begin_batch(pg_temp.kv('r1')::uuid, pg_catalog.gen_random_uuid(), pg_temp.kv('b1a')::uuid) ->> 'outcome',
  'stale', 'a batch cannot begin under a claim token the job does not hold');
select is(pg_temp.begin_batch(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_catalog.gen_random_uuid()) ->> 'outcome',
  'not_found', 'a batch the replay does not have is not found');
select is(pg_temp.begin_batch(null, pg_temp.kv('t1')::uuid, pg_temp.kv('b1a')::uuid) ->> 'outcome',
  'invalid_request', 'a begin with no replay is invalid');

-- PRO-671. The band begin door answers a refusal as the first door does, with a null band.
select is(pg_temp.begin_batch2(pg_temp.kv('r1')::uuid, pg_catalog.gen_random_uuid(), pg_temp.kv('b1a')::uuid) ->> 'outcome'
    || ':' || pg_catalog.jsonb_typeof(pg_temp.begin_batch2(pg_temp.kv('r1')::uuid, pg_catalog.gen_random_uuid(),
      pg_temp.kv('b1a')::uuid) -> 'seniority_band_json'),
  'stale:null', 'the band door answers a batch under another claim token as stale, with no band');
select is(pg_temp.begin_batch2(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_catalog.gen_random_uuid()) ->> 'outcome'
    || ':' || pg_catalog.jsonb_typeof(pg_temp.begin_batch2(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid,
      pg_catalog.gen_random_uuid()) -> 'seniority_band_json'),
  'not_found:null', 'a batch the replay does not have is not found, with no band');
select is(pg_temp.begin_batch2(null, pg_temp.kv('t1')::uuid, pg_temp.kv('b1a')::uuid) ->> 'outcome',
  'invalid_request', 'a begin with no replay is invalid');

select pg_temp.keep('n1a', pg_temp.begin_batch(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b1a')::uuid)::text);
select is(pg_temp.kv('n1a')::jsonb ->> 'outcome', 'admitted', 'the first batch is admitted');
select is(pg_temp.sent(pg_temp.kv('n1a')::jsonb), '2003,2006,2005,2002,2001',
  'its five results are sent newest decision first');
select is(pg_temp.kv('n1a')::jsonb -> 'rows_json' -> 0 -> 'profileJson' ->> 'profileText',
  'PROFILEMARKER Led card payment systems.', 'with the profile the judgement read');
select is(((pg_temp.kv('n1a')::jsonb ->> 'attempt_number') || ':' || (pg_temp.kv('n1a')::jsonb ->> 'prompt_version_id')
    || ':' || (pg_temp.kv('n1a')::jsonb ->> 'projection_version') || ':'
    || (pg_temp.kv('n1a')::jsonb ->> 'model') || ':' || (pg_temp.kv('n1a')::jsonb ->> 'prompt_template')),
  '1:00000000-0000-4000-8000-000003550061:1:gpt-6-sol:replay fixture template',
  'the prompt row, model and template are the replayed row''s, an inactive one, and the projection version is 1');
select is(pg_temp.kv('n1a')::jsonb -> 'role_brain_json',
  pg_temp.kv('engine_begin')::jsonb -> 'role_brain_json', 'the Role Brain is the original judgement''s version');
select is(pg_temp.kv('n1a')::jsonb ->> 'learnings_json', '[]', 'a result judged without learnings is sent none');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.concat_ws('|', run_row.capability, run_row.status::text,
    run_row.idempotency_key, run_row.provider, run_row.model, (run_row.prompt_version_id = %L)::text,
    (run_row.input_manifest_json -> 'resultIds')::text)
  from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.tid(61), pg_temp.kv('n1a')::jsonb ->> 'ai_run_id')),
  'autonomous_sourcing_judgement_replay|processing|autonomous-sourcing-judge-replay:'
    || pg_temp.kv('r1') || ':' || pg_temp.kv('b1a') || ':1|openai|gpt-6-sol|true|["'
    || pg_temp.tid(2003) || '", "' || pg_temp.tid(2006) || '", "' || pg_temp.tid(2005) || '", "'
    || pg_temp.tid(2002) || '", "' || pg_temp.tid(2001) || '"]',
  'the AI run is written before the call under the replay capability and its own key, and names what it sent');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.ai_run_sources where ai_run_id = %L)::text
    || ':' || (select batch_row.status || batch_row.attempt_count::text from app.autonomous_sourcing_judge_replay_batches as batch_row
      where batch_row.id = %L)$q$, pg_temp.kv('n1a')::jsonb ->> 'ai_run_id', pg_temp.kv('b1a'))),
  '5:claimed1', 'five profile sources are recorded and the batch is claimed with its first attempt');
select is(pg_temp.begin_batch(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b1a')::uuid) ->> 'outcome',
  'busy', 'a batch in flight cannot begin again');
-- Role One's Role Brain version carries a band from here on, and the second batch is begun with the band door.
select pg_temp.x(pg_catalog.format($q$alter table app.role_brain_versions disable trigger role_brain_versions_immutable;
  update app.role_brain_versions set seniority_band_json
    = '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb where id = %L;
  alter table app.role_brain_versions enable trigger role_brain_versions_immutable$q$, pg_temp.tid(51)));
select pg_temp.keep('n1b', pg_temp.begin_batch2(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b1b')::uuid)::text);
select is(pg_temp.kv('n1b')::jsonb ->> 'outcome', 'admitted', 'the second batch is admitted');
select is(pg_temp.kv('n1b')::jsonb -> 'seniority_band_json',
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
  'the band door returns the band of the batch''s Role Brain version');
select is((select pg_catalog.jsonb_agg(entry.key order by entry.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.kv('n1b')::jsonb) as entry(key)),
  (select pg_catalog.jsonb_agg(entry.key order by entry.key collate "C")
  from pg_catalog.jsonb_object_keys(pg_temp.kv('n1a')::jsonb || '{"seniority_band_json": null}'::jsonb) as entry(key)),
  'and has the first door''s columns and the band, so the profiles, the brain and the learnings are the first door''s');
select is(pg_temp.kv('n1b')::jsonb ->> 'learnings_version_id', pg_temp.tid(81)::text,
  'with the learnings version its judgement was given');
select is(pg_temp.kv('n1b')::jsonb -> 'learnings_json', pg_temp.kv('engine_begin')::jsonb -> 'learnings_json',
  'its lines');
select is(pg_temp.kv('n1b')::jsonb -> 'examples_json', pg_temp.kv('engine_begin')::jsonb -> 'examples_json',
  'and its examples');

-- A settle the door refuses writes nothing and leaves the batch claimed.
select pg_temp.keep('s1a_run', pg_temp.kv('n1a')::jsonb ->> 'ai_run_id');
select pg_temp.keep('s1a_tok', pg_temp.kv('n1a')::jsonb ->> 'batch_claim_token');
create function pg_temp.refuse(p_rows jsonb) returns text language sql as $function$
  select pg_temp.settle(pg_temp.kv('b1a')::uuid, pg_temp.kv('s1a_tok')::uuid, pg_temp.kv('s1a_run')::uuid,
    'answered', p_rows, null, 40000, 'calculated') ->> 'outcome'
$function$;
grant execute on function pg_temp.refuse(jsonb) to public;
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_temp.jrow(3, 'maybe', 'maybe', 'met', 'cant_tell')
    || '{"evidence": "EVIDENCEMARKER"}'::jsonb)), 'invalid_request',
  'a row with an evidence key is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_temp.jrow(3, 'maybe', 'maybe', 'met', 'cant_tell')
    || '{"reason": "REASONMARKER"}'::jsonb)), 'invalid_request', 'a row with a reason key is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_catalog.jsonb_set(
    pg_temp.jrow(3, 'maybe', 'maybe', 'met', 'cant_tell'), '{readings}',
    '[{"stableKey": "must_have:1", "reading": "met"}]'))), 'invalid_request',
  'a row that misses a must-have of the Role Brain version is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_catalog.jsonb_set(
    pg_temp.jrow(3, 'maybe', 'maybe', 'met', 'cant_tell'), '{readings}',
    '[{"stableKey": "must_have:1", "reading": "met"}, {"stableKey": "must_have:9", "reading": "met"}]'))),
  'invalid_request', 'a row that answers a must-have the version does not have is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_temp.jrow(3, 'no', 'maybe', 'met', 'cant_tell'))),
  'invalid_request', 'a final verdict above the model''s is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_temp.jrow(3, 'maybe', 'maybe', 'not_met', 'cant_tell'))),
  'invalid_request', 'a not_met reading with a verdict above no is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_temp.jrow(3, 'strong', 'strong', 'met', 'cant_tell'))),
  'invalid_request', 'strong without every reading met is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_temp.jrow(3, 'no', 'no', 'met', 'met', array['anti_pattern:9']))),
  'invalid_request', 'an anti-pattern the version does not have is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_temp.jrow(4, 'maybe', 'maybe', 'met', 'cant_tell'))),
  'invalid_request', 'a result the attempt did not send is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_temp.jrow(3, 'maybe', 'maybe', 'met', 'cant_tell'),
    pg_temp.jrow(3, 'maybe', 'maybe', 'met', 'cant_tell'))), 'invalid_request', 'a result answered twice is refused');
select is(pg_temp.refuse(pg_catalog.jsonb_build_array(pg_temp.irow(3, 'made_up_reason'))), 'invalid_request',
  'an invalid row with a reason the judge does not have is refused');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results
      where replay_id = %L and status <> 'pending')::text || ':' || (select status::text from app.ai_runs where id = %L)
    || ':' || (select replay_row.cost_micro_usd from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L)::text
    || ':' || (select batch_row.status from app.autonomous_sourcing_judge_replay_batches as batch_row where batch_row.id = %L)$q$,
  pg_temp.kv('r1'), pg_temp.kv('s1a_run'), pg_temp.kv('r1'), pg_temp.kv('b1a'))),
  '0:processing:0:claimed', 'after every refusal nothing was written: the run is open, no cost is charged and the batch is claimed');
set local role provena_worker;
select throws_ok(pg_catalog.format($q$select * from private.settle_autonomous_sourcing_judge_replay_batch(%L, %L, %L,
    'answered', '[]'::jsonb, null, 10, 10, -1, 'calculated')$q$, pg_temp.kv('b1a'), pg_temp.kv('s1a_tok'), pg_temp.kv('s1a_run')),
  '22023', 'AI run cost is invalid.', 'an invalid cost raises');
reset role;

-- The valid settle of the first batch: five answers, a calculated cost.
select pg_temp.keep('st1a', pg_temp.settle(pg_temp.kv('b1a')::uuid, pg_temp.kv('s1a_tok')::uuid,
  pg_temp.kv('s1a_run')::uuid, 'answered', pg_catalog.jsonb_build_array(
    pg_temp.jrow(3, 'maybe', 'maybe', 'met', 'cant_tell'),
    pg_temp.jrow(6, 'no', 'no', 'not_met', 'cant_tell'),
    pg_temp.jrow(5, 'strong', 'strong', 'met', 'met'),
    pg_temp.jrow(2, 'maybe', 'maybe', 'met', 'cant_tell'),
    pg_temp.jrow(1, 'strong', 'strong', 'met', 'met')), null, 40000, 'calculated')::text);
select is(pg_temp.kv('st1a')::jsonb,
  '{"outcome": "settled", "judged_count": 5, "invalid_count": 0, "not_reached_count": 0, "batch_status": "persisted"}'::jsonb,
  'the answers are stored, all five judged, and the batch is persisted');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.cost_micro_usd::text || ':'
    || run_row.cost_calculation_status || ':' || (select replay_row.cost_micro_usd from app.autonomous_sourcing_judge_replays as replay_row
      where replay_row.id = %L)::text || ':' || (select batch_row.cost_micro_usd from app.autonomous_sourcing_judge_replay_batches as batch_row
      where batch_row.id = %L)::text
  from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.kv('r1'), pg_temp.kv('b1a'), pg_temp.kv('s1a_run'))),
  'succeeded:40000:calculated:40000:40000', 'the run is closed with its cost, and the batch and the replay are charged it');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(pg_catalog.right(result_row.result_id::text, 4) || ':'
    || result_row.status || ':' || result_row.replay_verdict || ':' || result_row.replay_model_verdict || ':'
    || result_row.attempt::text || ':' || (select pg_catalog.string_agg(reading.entry ->> 'reading', '/' order by reading.entry ->> 'stableKey')
      from pg_catalog.jsonb_array_elements(result_row.readings_json) as reading(entry)),
    ',' order by result_row.result_id)
  from app.autonomous_sourcing_judge_replay_results as result_row
  where result_row.replay_id = %L and result_row.status = 'judged'$q$, pg_temp.kv('r1'))),
  '2001:judged:strong:strong:1:met/met,2002:judged:maybe:maybe:1:met/cant_tell,2003:judged:maybe:maybe:1:met/cant_tell,2005:judged:strong:strong:1:met/met,2006:judged:no:no:1:not_met/cant_tell',
  'each result keeps its verdicts and the reading for each must-have');
select is(pg_temp.settle(pg_temp.kv('b1a')::uuid, pg_temp.kv('s1a_tok')::uuid, pg_temp.kv('s1a_run')::uuid,
    'answered', '[]'::jsonb, null, 40000, 'calculated') ->> 'outcome', 'replayed',
  'settling a run that is already closed answers replayed');
select is(pg_temp.q(pg_catalog.format($q$select (select replay_row.cost_micro_usd from app.autonomous_sourcing_judge_replays as replay_row
    where replay_row.id = %L)::text || ':' || (select pg_catalog.count(*) from app.ai_runs where capability = 'autonomous_sourcing_judgement_replay')::text$q$,
  pg_temp.kv('r1'))), '40000:2', 'and charges nothing a second time');
select is(pg_temp.settle(pg_catalog.gen_random_uuid(), pg_temp.kv('s1a_tok')::uuid, pg_temp.kv('s1a_run')::uuid,
    'answered', '[]'::jsonb, null, 40000, 'calculated') ->> 'outcome', 'not_found', 'a batch that does not exist is not found');
select is(pg_temp.settle(pg_temp.kv('b1b')::uuid, pg_temp.kv('s1a_tok')::uuid,
    (pg_temp.kv('n1b')::jsonb ->> 'ai_run_id')::uuid,
    'answered', '[]'::jsonb, null, 10, 'calculated') ->> 'outcome', 'stale',
  'a settle under another batch''s claim token is stale');
select is(pg_temp.settle(pg_temp.kv('b1b')::uuid, (pg_temp.kv('n1b')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n1b')::jsonb ->> 'ai_run_id')::uuid, 'answered', null, null, 10, 'calculated') ->> 'outcome',
  'invalid_request', 'an answered settle with no rows is invalid');

-- The second batch: an invalid answer, charged, asked once more.
select pg_temp.keep('st1b', pg_temp.settle(pg_temp.kv('b1b')::uuid, (pg_temp.kv('n1b')::jsonb ->> 'batch_claim_token')::uuid,
  (pg_temp.kv('n1b')::jsonb ->> 'ai_run_id')::uuid, 'answered',
  pg_catalog.jsonb_build_array(pg_temp.irow(4, 'output_invalid')), null, 30000, 'calculated')::text);
select is(pg_temp.kv('st1b')::jsonb,
  '{"outcome": "settled", "judged_count": 0, "invalid_count": 0, "not_reached_count": 0, "batch_status": "pending"}'::jsonb,
  'an invalid first answer leaves the result waiting and the batch pending');
select is(pg_temp.q(pg_catalog.format($q$select result_row.status || ':' || result_row.invalid_reason || ':' || result_row.attempt::text
  from app.autonomous_sourcing_judge_replay_results as result_row
  where result_row.replay_id = %L and result_row.result_id = %L$q$, pg_temp.kv('r1'), pg_temp.tid(2004))),
  'pending:output_invalid:1', 'the result carries the reason of its first attempt');
select pg_temp.keep('n1c', pg_temp.begin_batch(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid, pg_temp.kv('b1b')::uuid)::text);
select is((pg_temp.kv('n1c')::jsonb ->> 'attempt_number') || ':' || pg_temp.sent(pg_temp.kv('n1c')::jsonb), '2:2004',
  'the batch is offered again as its second attempt with only the result that is waiting');
select is(pg_temp.q(pg_catalog.format($q$select run_row.idempotency_key from app.ai_runs as run_row where run_row.id = %L$q$,
  pg_temp.kv('n1c')::jsonb ->> 'ai_run_id')),
  'autonomous-sourcing-judge-replay:' || pg_temp.kv('r1') || ':' || pg_temp.kv('b1b') || ':2',
  'the second attempt has its own AI run key');
select is(pg_temp.settle(pg_temp.kv('b1b')::uuid, (pg_temp.kv('n1c')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n1c')::jsonb ->> 'ai_run_id')::uuid, 'answered',
    pg_catalog.jsonb_build_array(pg_temp.jrow(4, 'maybe', 'no', 'not_met', 'met')), null, 20000, 'calculated'),
  '{"outcome": "settled", "judged_count": 1, "invalid_count": 0, "not_reached_count": 0, "batch_status": "persisted"}'::jsonb,
  'the second attempt is judged and the batch persisted, the model''s maybe lowered to no by the not_met reading');
select is(pg_temp.q(pg_catalog.format($q$select (select replay_row.cost_micro_usd from app.autonomous_sourcing_judge_replays as replay_row
    where replay_row.id = %L)::text || ':' || (select result_row.status || ':' || coalesce(result_row.invalid_reason, 'none') || ':' || result_row.attempt::text
    from app.autonomous_sourcing_judge_replay_results as result_row where result_row.replay_id = %L and result_row.result_id = %L)$q$,
  pg_temp.kv('r1'), pg_temp.kv('r1'), pg_temp.tid(2004))), '90000:judged:none:2',
  'the replay is charged its three calls, and the result no longer carries the invalid reason');
select is(pg_temp.release(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid) ->> 'outcome', 'released',
  'the claim is released once nothing is in flight');
select is(pg_temp.release(pg_temp.kv('r1')::uuid, pg_temp.kv('t1')::uuid) ->> 'outcome', 'stale',
  'and releasing it again is stale');
select pg_temp.keep('c1b', pg_temp.claim(pg_temp.kv('r1')::uuid)::text);
select is(pg_temp.kv('c1b')::jsonb ->> 'outcome' || ':' || (pg_temp.kv('c1b')::jsonb -> 'pending_json')::text, 'claimed:[]',
  'a later claim finds no batch left');
select is(pg_temp.finalize(pg_temp.kv('r1')::uuid, pg_catalog.gen_random_uuid(), null) ->> 'outcome', 'stale',
  'finalizing under a token the job does not hold is stale');
select is(pg_temp.finalize(pg_temp.kv('r1')::uuid, (pg_temp.kv('c1b')::jsonb ->> 'claim_token')::uuid, 'made_up'),
  '{"outcome": "invalid_request", "judged_count": null, "invalid_count": null, "skipped_count": null, "not_reached_count": null}'::jsonb,
  'a stop reason the replay does not have is invalid');
select is(pg_temp.finalize(pg_temp.kv('r1')::uuid, (pg_temp.kv('c1b')::jsonb ->> 'claim_token')::uuid, null),
  '{"outcome": "finalized", "judged_count": 6, "invalid_count": 0, "skipped_count": 0, "not_reached_count": 0}'::jsonb,
  'finalizing ends the replay with six judged results');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.status || ':' || coalesce(replay_row.stop_reason, 'none') || ':'
    || coalesce(replay_row.error_code, 'none') || ':' || (replay_row.completed_at is not null)::text || ':'
    || coalesce(replay_row.active_key, 'inactive') || ':' || job_row.status::text || ':' || (job_row.claim_token is null)::text
    || ':' || (job_row.output_summary_json ->> 'resultsJudged')
  from app.autonomous_sourcing_judge_replays as replay_row join app.job_runs as job_row on job_row.id = replay_row.job_run_id
  where replay_row.id = %L$q$, pg_temp.kv('r1'))), 'completed:none:none:true:inactive:succeeded:true:6',
  'the replay is completed and no longer the active one, and its job run succeeded');
select is(pg_temp.finalize(pg_temp.kv('r1')::uuid, (pg_temp.kv('c1b')::jsonb ->> 'claim_token')::uuid, null) ->> 'outcome',
  'replayed', 'finalizing again answers replayed');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(audit_row.action, ',' order by audit_row.action)
  from app.audit_events as audit_row where audit_row.resource_id = %L$q$, pg_temp.kv('r1'))),
  'autonomous_sourcing.judge_replay_completed,autonomous_sourcing.judge_replay_requested', 'a completed audit row joins the request''s');
select is(pg_temp.dead_letter(pg_temp.kv('r1')::uuid), '{"outcome": "replayed", "retry_at": null}'::jsonb,
  'a replay that already ended cannot be dead-lettered');

-- The report: a cube of counts, every cell one result.
select pg_temp.keep('rep1', pg_temp.report(pg_temp.kv('r1')::uuid)::text);
select is(pg_temp.kv('rep1')::jsonb -> 'cube_json',
  '[{"human": "rejected", "count": 1, "replay": "maybe", "original": "maybe", "population": "queue", "samePrompt": false},
    {"human": "approved", "count": 1, "replay": "no", "original": "maybe", "population": "queue", "samePrompt": false},
    {"human": "rejected", "count": 1, "replay": "maybe", "original": "strong", "population": "queue", "samePrompt": false},
    {"human": "approved", "count": 1, "replay": "strong", "original": "strong", "population": "queue", "samePrompt": false},
    {"human": "rejected", "count": 1, "replay": "no", "original": "no", "population": "sample", "samePrompt": false},
    {"human": "approved", "count": 1, "replay": "strong", "original": "no", "population": "sample", "samePrompt": false}]'::jsonb,
  'the cube is what was seeded: no result had been judged by the replayed prompt, and the sample is apart from the queue');
select is(pg_temp.kv('rep1')::jsonb -> 'readings_json',
  '[{"matching": 5, "compared": 8, "population": "queue", "samePrompt": false},
    {"matching": 2, "compared": 4, "population": "sample", "samePrompt": false}]'::jsonb,
  'and the readings compared with the originals are eight in the queue, five equal, and four in the sample, two equal');
select is(pg_temp.kv('rep1')::jsonb -> 'replay_json' -> 'results',
  '{"pending": 0, "judged": 6, "invalid": 0, "notReached": 0, "skippedProfileRedacted": 0, "skippedConsentWithdrawn": 0, "skippedSuppressed": 0}'::jsonb,
  'six results are judged and none pending, invalid, skipped or unreached');
select is(pg_temp.kv('rep1')::jsonb -> 'replay_json' -> 'counts',
  '{"scope": 9, "selected": 6, "excludedConsent": 0, "skippedRedacted": 1, "skippedProjection": 1, "skippedSuppressed": 1}'::jsonb,
  'the report repeats the counts of the request');
select is((pg_temp.kv('rep1')::jsonb -> 'replay_json') - 'counts' - 'results' - 'createdAt' - 'completedAt',
  pg_catalog.jsonb_build_object('id', pg_temp.kv('r1'), 'kind', 'prompt', 'status', 'completed', 'stopReason', null,
    'errorCode', null, 'promptVersionId', pg_temp.tid(61), 'roleId', pg_temp.tid(31), 'maxDecisions', 100,
    'costCapMicroUsd', 2000000, 'costMicroUsd', 90000, 'learning', null),
  'and the replay''s own row, with what it cost, and no learning block for a prompt replay');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from (select pg_catalog.to_jsonb(r)::text as t
      from app.autonomous_sourcing_judge_replay_results as r where r.replay_id = %L
    union all select pg_catalog.to_jsonb(b)::text from app.autonomous_sourcing_judge_replay_batches as b where b.replay_id = %L
    union all select pg_catalog.to_jsonb(p)::text from app.autonomous_sourcing_judge_replays as p where p.id = %L
    union all select pg_catalog.to_jsonb(a)::text from app.audit_events as a where a.action like 'autonomous_sourcing.judge_replay%%'
    union all select pg_catalog.to_jsonb(e)::text from app.outbox_events as e where e.event_type like '%%judge-replay%%'
    union all select pg_catalog.to_jsonb(j)::text from app.job_runs as j where j.job_type = 'replay-autonomous-sourcing-judgement-v1'
    union all select pg_catalog.to_jsonb(u)::text from app.ai_runs as u where u.capability = 'autonomous_sourcing_judgement_replay'
    union all select %L::text) as stored
  where stored.t ~ '(NOTEMARKER|REASONMARKER|EVIDENCEMARKER|PROFILEMARKER|Zephyr|Quillfeather)'$q$,
  pg_temp.kv('r1'), pg_temp.kv('r1'), pg_temp.kv('r1'), pg_temp.kv('rep1'))),
  '0', 'no replay row, batch, audit row, event, job run, AI run or the report holds a note, a reason, an evidence quote, a profile or a name');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid in ('app.autonomous_sourcing_judge_replays'::pg_catalog.regclass,
      'app.autonomous_sourcing_judge_replay_batches'::pg_catalog.regclass,
      'app.autonomous_sourcing_judge_replay_results'::pg_catalog.regclass)
    and not attribute_row.attisdropped and attribute_row.attnum > 0
    and attribute_row.attname ~ '(evidence|^reason$|^note$|profile_json|full_name|^name$)'),
  0, 'and no column of the three tables could hold an evidence quote, a reason, a note, a profile or a name');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.autonomous_sourcing_judge_replay_results as r
  where r.replay_id = %L and (r::text ~ '%s' or %L::text ~ '%s')$q$, pg_temp.kv('r1'),
  '(' || (select pg_catalog.string_agg(pg_temp.tid(1000 + n)::text, '|') from pg_catalog.generate_series(1, 14) as series(n)) || ')',
  pg_temp.kv('rep1'),
  '(' || (select pg_catalog.string_agg(pg_temp.tid(1000 + n)::text, '|') from pg_catalog.generate_series(1, 14) as series(n)) || ')')),
  '0', 'and neither a result row nor the report names a person');
select is(pg_temp.report(pg_catalog.gen_random_uuid()), '{"outcome": "not_found", "replay_json": null, "cube_json": null, "readings_json": null}'::jsonb,
  'a replay that does not exist has no report');
select is(pg_temp.report(null) ->> 'outcome', 'not_found', 'and neither does no replay id');

-- ---------------------------------------------------------------------------
-- Replay 2: the live prompt over every Role, with consent, a profile and a person changing after the request
-- ---------------------------------------------------------------------------

select pg_temp.keep('q2', pg_temp.req('a7000000-0000-4000-8000-000000000001', null, 100, 5000000, pg_temp.tid(9203), false)::text);
select pg_temp.keep('r2', pg_temp.kv('q2')::jsonb ->> 'replay_id');
select is(pg_temp.counts(pg_temp.kv('q2')::jsonb), 'requested,15,7,5,1,1,1,3,1200000',
  'the active prompt is accepted over every Role, and the replay of it is the baseline');
select is(pg_temp.q(pg_catalog.format($q$select (replay_row.role_id is null)::text || ':' || (replay_row.prompt_version_id = 'a7000000-0000-4000-8000-000000000001')::text
  from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('r2'))), 'true:true',
  'a replay over every Role has no Role of its own');

-- After the request: result 1's profile is cleaned up, result 5's person is suppressed, and Company 26
-- stops allowing training use at this moment.
select pg_temp.x($q$update app.person_profile_snapshots set profile_json = '{"redacted":true}'::jsonb,
  profile_redacted_at = pg_catalog.now() where id = '00000000-0000-4000-8000-000003551501'$q$);
select pg_temp.x($q$insert into app.company_suppressions (company_id, person_id, reason, source_type, is_active,
    created_by_actor_kind, created_by_member_id) values ('00000000-0000-4000-8000-000003550021',
    '00000000-0000-4000-8000-000003551005', 'client_dnc', 'cpl_manual', true, 'member',
    '00000000-0000-4000-8000-000003550011')$q$);
select pg_temp.x($q$with moment as (select pg_catalog.clock_timestamp() as at)
  insert into app.company_data_use_policies (company_id, training_use, basis_code, effective_from,
    recorded_by_member_id, recorded_at)
  select '00000000-0000-4000-8000-000003550026', 'denied', 'client_instruction', moment.at,
    '00000000-0000-4000-8000-000003550011', moment.at from moment$q$);

select pg_temp.keep('c2', pg_temp.claim(pg_temp.kv('r2')::uuid)::text);
select pg_temp.keep('t2', pg_temp.kv('c2')::jsonb ->> 'claim_token');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(batch_row.batch_index::text || ':' || (batch_row.role_id = %L)::text || ':' ||
    (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results as member_row where member_row.batch_id = batch_row.id)::text,
    ',' order by batch_row.batch_index)
  from app.autonomous_sourcing_judge_replay_batches as batch_row where batch_row.replay_id = %L$q$, pg_temp.tid(31), pg_temp.kv('r2'))),
  '0:true:5,1:true:1,2:false:1',
  'three batches, never mixing Roles: Role One''s five, Role One''s one with learnings, and Role Two''s one');
select pg_temp.keep('b2a', pg_temp.batch_of(pg_temp.kv('r2')::uuid, 3)::text);
select pg_temp.keep('b2b', pg_temp.batch_of(pg_temp.kv('r2')::uuid, 4)::text);
select pg_temp.keep('b2c', pg_temp.batch_of(pg_temp.kv('r2')::uuid, 10)::text);
-- A version with no band is a null band, and the batch is still admitted.
select pg_temp.x(pg_catalog.format($q$alter table app.role_brain_versions disable trigger role_brain_versions_immutable;
  update app.role_brain_versions set seniority_band_json = null where id = %L;
  alter table app.role_brain_versions enable trigger role_brain_versions_immutable$q$, pg_temp.tid(51)));
select pg_temp.keep('n2a', pg_temp.begin_batch2(pg_temp.kv('r2')::uuid, pg_temp.kv('t2')::uuid, pg_temp.kv('b2a')::uuid)::text);
select is(pg_catalog.jsonb_typeof(pg_temp.kv('n2a')::jsonb -> 'seniority_band_json'), 'null',
  'a batch whose Role Brain version has no band is admitted with a null band');
select is(pg_temp.kv('n2a')::jsonb ->> 'outcome' || ':' || pg_temp.sent(pg_temp.kv('n2a')::jsonb), 'admitted:2003,2006,2002',
  'the first batch sends three of its five: the profile cleaned up and the person suppressed since the request are left out');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(pg_catalog.right(result_row.result_id::text, 4) || ':' || result_row.status || ':' || result_row.skip_reason
    || ':' || (result_row.ai_run_id is null)::text || ':' || (result_row.settled_at is not null)::text, ',' order by result_row.result_id)
  from app.autonomous_sourcing_judge_replay_results as result_row where result_row.replay_id = %L and result_row.status = 'skipped'$q$,
  pg_temp.kv('r2'))), '2001:skipped:profile_redacted:true:true,2005:skipped:suppressed:true:true',
  'both are skipped with their reason and never sent, with no AI run');
select is(pg_temp.settle(pg_temp.kv('b2a')::uuid, (pg_temp.kv('n2a')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n2a')::jsonb ->> 'ai_run_id')::uuid, 'answered', pg_catalog.jsonb_build_array(
      pg_temp.jrow(3, 'strong', 'strong', 'met', 'met'), pg_temp.jrow(6, 'no', 'no', 'not_met', 'cant_tell'),
      pg_temp.jrow(2, 'maybe', 'maybe', 'met', 'cant_tell')), null, 50000, 'calculated'),
  '{"outcome": "settled", "judged_count": 3, "invalid_count": 0, "not_reached_count": 0, "batch_status": "persisted"}'::jsonb,
  'the three answers are stored and the batch persisted with nothing waiting');
select pg_temp.keep('n2b', pg_temp.begin_batch(pg_temp.kv('r2')::uuid, pg_temp.kv('t2')::uuid, pg_temp.kv('b2b')::uuid)::text);
select is(pg_temp.settle(pg_temp.kv('b2b')::uuid, (pg_temp.kv('n2b')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n2b')::jsonb ->> 'ai_run_id')::uuid, 'answered',
    pg_catalog.jsonb_build_array(pg_temp.jrow(4, 'maybe', 'maybe', 'met', 'cant_tell')), null, null, 'unpriced') ->> 'outcome',
  'settled', 'a call whose cost the provider did not report settles as unpriced');
select is(pg_temp.q(pg_catalog.format($q$select batch_row.cost_micro_usd::text || ':' || run_row.cost_calculation_status || ':' || (run_row.cost_micro_usd is null)::text
  from app.autonomous_sourcing_judge_replay_batches as batch_row join app.ai_runs as run_row on run_row.id = batch_row.current_ai_run_id
  where false union all select batch_row.cost_micro_usd::text || ':' || run_row.cost_calculation_status || ':' || (run_row.cost_micro_usd is null)::text
  from app.autonomous_sourcing_judge_replay_batches as batch_row
  join app.ai_runs as run_row on run_row.id = %L where batch_row.id = %L$q$, pg_temp.kv('n2b')::jsonb ->> 'ai_run_id', pg_temp.kv('b2b'))),
  '200000:unpriced:true', 'and is charged the reserve, its own cost unknown');
-- Role Two's batch: Company 26 withdrew training use after the request.
select is(pg_temp.begin_batch(pg_temp.kv('r2')::uuid, pg_temp.kv('t2')::uuid, pg_temp.kv('b2c')::uuid) ->> 'outcome',
  'already_settled', 'a batch whose only member lost its Company''s consent has nothing left to send');
select is(pg_temp.q(pg_catalog.format($q$select result_row.status || ':' || result_row.skip_reason || ':' || (result_row.ai_run_id is null)::text || ':'
    || (select batch_row.status || batch_row.attempt_count::text from app.autonomous_sourcing_judge_replay_batches as batch_row where batch_row.id = %L)
    || ':' || (select pg_catalog.count(*) from app.ai_runs as run_row where run_row.input_manifest_json ->> 'batchId' = %L)::text
  from app.autonomous_sourcing_judge_replay_results as result_row where result_row.replay_id = %L and result_row.result_id = %L$q$,
  pg_temp.kv('b2c'), pg_temp.kv('b2c'), pg_temp.kv('r2'), pg_temp.tid(2010))),
  'skipped:consent_withdrawn:true:persisted0:0',
  'its result is skipped as consent withdrawn, no AI run was written for the batch and it is persisted');
select is(pg_temp.release(pg_temp.kv('r2')::uuid, pg_temp.kv('t2')::uuid) ->> 'outcome', 'released', 'the claim is released');
select pg_temp.keep('c2b', pg_temp.claim(pg_temp.kv('r2')::uuid)::text);
select is(pg_temp.finalize(pg_temp.kv('r2')::uuid, (pg_temp.kv('c2b')::jsonb ->> 'claim_token')::uuid, null),
  '{"outcome": "finalized", "judged_count": 4, "invalid_count": 0, "skipped_count": 3, "not_reached_count": 0}'::jsonb,
  'the replay ends with four judged and three skipped');
select pg_temp.keep('rep2', pg_temp.report(pg_temp.kv('r2')::uuid)::text);
select is(pg_temp.kv('rep2')::jsonb -> 'cube_json',
  '[{"human": "approved", "count": 1, "replay": "maybe", "original": "maybe", "population": "queue", "samePrompt": true},
    {"human": "rejected", "count": 1, "replay": "maybe", "original": "maybe", "population": "queue", "samePrompt": true},
    {"human": "rejected", "count": 1, "replay": "strong", "original": "strong", "population": "queue", "samePrompt": true},
    {"human": "rejected", "count": 1, "replay": "no", "original": "no", "population": "sample", "samePrompt": true}]'::jsonb,
  'the report marks every judged result as one the replayed prompt had judged: the whole replay is the run-to-run baseline');
select is(pg_temp.kv('rep2')::jsonb -> 'replay_json' -> 'results',
  '{"pending": 0, "judged": 4, "invalid": 0, "notReached": 0, "skippedProfileRedacted": 1, "skippedConsentWithdrawn": 1, "skippedSuppressed": 1}'::jsonb,
  'and counts the three it skipped by reason');
select is(pg_temp.kv('rep2')::jsonb -> 'replay_json' -> 'counts',
  '{"scope": 15, "selected": 7, "excludedConsent": 5, "skippedRedacted": 1, "skippedProjection": 1, "skippedSuppressed": 1}'::jsonb,
  'next to the counts of the request');

-- ---------------------------------------------------------------------------
-- Replay 3: a cap of one batch reserve
-- ---------------------------------------------------------------------------

select pg_temp.keep('q3', pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 100, 200000, pg_temp.tid(9204), false)::text);
select pg_temp.keep('r3', pg_temp.kv('q3')::jsonb ->> 'replay_id');
select is(pg_temp.counts(pg_temp.kv('q3')::jsonb), 'requested,9,4,0,2,1,2,2,800000',
  'a new request sees the profile and the person that changed, and counts them as skipped');
select pg_temp.keep('c3', pg_temp.claim(pg_temp.kv('r3')::uuid)::text);
select pg_temp.keep('t3', pg_temp.kv('c3')::jsonb ->> 'claim_token');
select pg_temp.keep('b3a', pg_temp.batch_of(pg_temp.kv('r3')::uuid, 3)::text);
select pg_temp.keep('b3b', pg_temp.batch_of(pg_temp.kv('r3')::uuid, 4)::text);
select pg_temp.keep('n3a', pg_temp.begin_batch(pg_temp.kv('r3')::uuid, pg_temp.kv('t3')::uuid, pg_temp.kv('b3a')::uuid)::text);
select is(pg_temp.kv('n3a')::jsonb ->> 'outcome' || ':' || pg_temp.sent(pg_temp.kv('n3a')::jsonb), 'admitted:2003,2006,2002',
  'the first batch is admitted: its reserve fits the cap exactly');
select pg_temp.keep('state_cap', pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.ai_runs)::text || ':'
    || (select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(batch_row)::text, ',' order by batch_row.id)) from app.autonomous_sourcing_judge_replay_batches as batch_row)
    || ':' || (select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(result_row)::text, ',' order by result_row.id)) from app.autonomous_sourcing_judge_replay_results as result_row)
    || ':' || (select pg_catalog.md5(pg_catalog.to_jsonb(replay_row)::text) from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L)$q$, pg_temp.kv('r3'))));
select is(pg_temp.begin_batch(pg_temp.kv('r3')::uuid, pg_temp.kv('t3')::uuid, pg_temp.kv('b3b')::uuid) ->> 'outcome',
  'cost_cap_reached', 'the second batch would pass the cap with the first still in flight');
select is(pg_temp.q(pg_catalog.format($q$select (select pg_catalog.count(*) from app.ai_runs)::text || ':'
    || (select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(batch_row)::text, ',' order by batch_row.id)) from app.autonomous_sourcing_judge_replay_batches as batch_row)
    || ':' || (select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(result_row)::text, ',' order by result_row.id)) from app.autonomous_sourcing_judge_replay_results as result_row)
    || ':' || (select pg_catalog.md5(pg_catalog.to_jsonb(replay_row)::text) from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L)$q$, pg_temp.kv('r3'))),
  pg_temp.kv('state_cap'), 'and the refusal wrote nothing: no AI run, batch, result or replay row changed');
select is(pg_temp.settle(pg_temp.kv('b3a')::uuid, (pg_temp.kv('n3a')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n3a')::jsonb ->> 'ai_run_id')::uuid, 'answered', pg_catalog.jsonb_build_array(
      pg_temp.jrow(3, 'maybe', 'maybe', 'met', 'cant_tell'), pg_temp.jrow(6, 'no', 'no', 'not_met', 'cant_tell'),
      pg_temp.jrow(2, 'maybe', 'maybe', 'met', 'cant_tell')), null, 150000, 'calculated') ->> 'outcome',
  'settled', 'the first batch settles at a calculated cost under its reserve');
select is(pg_temp.begin_batch(pg_temp.kv('r3')::uuid, pg_temp.kv('t3')::uuid, pg_temp.kv('b3b')::uuid) ->> 'outcome',
  'cost_cap_reached', 'with its cost known the second batch still would pass the cap');
select is(pg_temp.release(pg_temp.kv('r3')::uuid, pg_temp.kv('t3')::uuid) ->> 'outcome', 'released', 'the claim is released');
select pg_temp.keep('c3b', pg_temp.claim(pg_temp.kv('r3')::uuid)::text);
select is(pg_temp.finalize(pg_temp.kv('r3')::uuid, (pg_temp.kv('c3b')::jsonb ->> 'claim_token')::uuid, 'cost_cap_reached'),
  '{"outcome": "finalized", "judged_count": 3, "invalid_count": 0, "skipped_count": 0, "not_reached_count": 1}'::jsonb,
  'the replay ends with the stop reason: three judged and the unreached batch''s result counted as not reached');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.status || ':' || replay_row.stop_reason || ':' || replay_row.cost_micro_usd::text || ':'
    || (select batch_row.status || ':' || batch_row.failure_reason || ':' || batch_row.attempt_count::text
      from app.autonomous_sourcing_judge_replay_batches as batch_row where batch_row.id = %L)
  from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('b3b'), pg_temp.kv('r3'))),
  'completed:cost_cap_reached:150000:failed:not_reached:0',
  'the batch that never ran failed as not reached, and the replay spent no more than its cap');
select is(pg_temp.settle(pg_temp.kv('b3a')::uuid, (pg_temp.kv('n3a')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n3a')::jsonb ->> 'ai_run_id')::uuid, 'answered', '[]'::jsonb, null, 150000, 'calculated') ->> 'outcome',
  'replayed', 'a second settle of the same run is replayed');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.cost_micro_usd::text from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = %L$q$, pg_temp.kv('r3'))), '150000', 'and the run is not charged twice');

-- ---------------------------------------------------------------------------
-- Replay 4: a crash after the call, a lapsed lease, a second claim and the dead letter
-- ---------------------------------------------------------------------------

select pg_temp.keep('q4', pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 2, 2000000, pg_temp.tid(9205), false)::text);
select pg_temp.keep('r4', pg_temp.kv('q4')::jsonb ->> 'replay_id');
select is(pg_temp.counts(pg_temp.kv('q4')::jsonb), 'requested,9,2,0,2,1,2,1,400000',
  'a request limited to two decisions selects the two newest that can be sent, in one batch');
select pg_temp.keep('c4', pg_temp.claim(pg_temp.kv('r4')::uuid)::text);
select pg_temp.keep('b4', pg_temp.batch_of(pg_temp.kv('r4')::uuid, 3)::text);
select pg_temp.keep('n4a', pg_temp.begin_batch(pg_temp.kv('r4')::uuid, (pg_temp.kv('c4')::jsonb ->> 'claim_token')::uuid, pg_temp.kv('b4')::uuid)::text);
select is(pg_temp.kv('n4a')::jsonb ->> 'outcome' || ':' || pg_temp.sent(pg_temp.kv('n4a')::jsonb), 'admitted:2003,2006',
  'the batch begins and its first attempt is on the wire');
-- The worker crashes after the call and its lease lapses.
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
  where id = (select job_run_id from app.autonomous_sourcing_judge_replays where id = %L)$q$, pg_temp.kv('r4')));
select pg_temp.keep('c4b', pg_temp.claim(pg_temp.kv('r4')::uuid)::text);
select is(pg_temp.kv('c4b')::jsonb ->> 'outcome', 'claimed', 'the next claim takes the lapsed lease');
select is((pg_temp.kv('c4b')::jsonb -> 'pending_json') #- '{0,batchId}', '[{"batchIndex": 0, "attemptCount": 1}]'::jsonb,
  'and offers the batch again with its first attempt consumed');
select is(pg_temp.q(pg_catalog.format($q$select run_row.status::text || ':' || run_row.error_code || ':' || (select replay_row.cost_micro_usd from app.autonomous_sourcing_judge_replays as replay_row
    where replay_row.id = %L)::text || ':' || (select batch_row.status || ':' || batch_row.attempt_count::text || ':' || batch_row.cost_micro_usd::text
    from app.autonomous_sourcing_judge_replay_batches as batch_row where batch_row.id = %L)
  from app.ai_runs as run_row where run_row.id = %L$q$, pg_temp.kv('r4'), pg_temp.kv('b4'), pg_temp.kv('n4a')::jsonb ->> 'ai_run_id')),
  'failed:workflow_interrupted:200000:pending:1:200000',
  'the attempt the crash left behind is settled as interrupted and charged one reserve, never sent again');
select is(pg_temp.settle(pg_temp.kv('b4')::uuid, (pg_temp.kv('n4a')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n4a')::jsonb ->> 'ai_run_id')::uuid, 'answered', pg_catalog.jsonb_build_array(
      pg_temp.jrow(3, 'maybe', 'maybe', 'met', 'cant_tell'), pg_temp.jrow(6, 'no', 'no', 'not_met', 'cant_tell')),
    null, 90000, 'calculated') ->> 'outcome', 'stale',
  'a late settle of that attempt is stale and stores nothing');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.cost_micro_usd::text || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results as result_row
    where result_row.replay_id = %L and result_row.status = 'pending') from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$,
  pg_temp.kv('r4'), pg_temp.kv('r4'))), '200000:2', 'so the cost stays at one reserve and both results still wait');
select pg_temp.keep('n4b', pg_temp.begin_batch(pg_temp.kv('r4')::uuid, (pg_temp.kv('c4b')::jsonb ->> 'claim_token')::uuid, pg_temp.kv('b4')::uuid)::text);
select is(pg_temp.kv('n4b')::jsonb ->> 'attempt_number', '2', 'the next attempt is the second');
select is(pg_temp.q(pg_catalog.format($q$select run_row.idempotency_key from app.ai_runs as run_row where run_row.id = %L$q$,
  pg_temp.kv('n4b')::jsonb ->> 'ai_run_id')),
  'autonomous-sourcing-judge-replay:' || pg_temp.kv('r4') || ':' || pg_temp.kv('b4') || ':2',
  'under a key of its own, so the first attempt''s run is never reused');
select is(pg_temp.dead_letter(pg_temp.kv('r4')::uuid) ->> 'outcome', 'busy', 'a dead letter waits out a lease that is live');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
  where id = (select job_run_id from app.autonomous_sourcing_judge_replays where id = %L)$q$, pg_temp.kv('r4')));
select is(pg_temp.dead_letter(pg_temp.kv('r4')::uuid), '{"outcome": "dead_lettered", "retry_at": null}'::jsonb,
  'once the lease lapses the replay is dead-lettered');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.status || ':' || replay_row.error_code || ':' || replay_row.cost_micro_usd::text || ':'
    || coalesce(replay_row.active_key, 'inactive') || ':' || job_row.status::text || ':' || job_row.error_code || ':' || (job_row.claim_token is null)::text
    || ':' || (select run_row.status::text || ':' || run_row.error_code from app.ai_runs as run_row where run_row.id = %L)
    || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results as result_row where result_row.replay_id = replay_row.id and result_row.status = 'not_reached')::text
    || ':' || (select batch_row.status || batch_row.attempt_count::text from app.autonomous_sourcing_judge_replay_batches as batch_row where batch_row.id = %L)
  from app.autonomous_sourcing_judge_replays as replay_row join app.job_runs as job_row on job_row.id = replay_row.job_run_id
  where replay_row.id = %L$q$, pg_temp.kv('n4b')::jsonb ->> 'ai_run_id', pg_temp.kv('b4'), pg_temp.kv('r4'))),
  'failed:workflow_retries_exhausted:400000:inactive:dead_lettered:workflow_retries_exhausted:true:failed:workflow_interrupted:2:persisted2',
  'the replay failed, the second attempt was charged as interrupted too, both results are not reached and the job run is dead-lettered');
select is(pg_temp.dead_letter(pg_temp.kv('r4')::uuid) ->> 'outcome', 'replayed', 'a second dead letter changes nothing');
select is(pg_temp.dead_letter(null) ->> 'outcome', 'not_found', 'a dead letter for no replay is not found');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(audit_row.action, ',' order by audit_row.action) from app.audit_events as audit_row
  where audit_row.resource_id = %L$q$, pg_temp.kv('r4'))),
  'autonomous_sourcing.judge_replay_failed,autonomous_sourcing.judge_replay_requested', 'a failed audit row joins the request''s');

-- ---------------------------------------------------------------------------
-- Replay 5: a queued replay whose event was never delivered
-- ---------------------------------------------------------------------------

select pg_temp.keep('q5', pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 1, 2000000, pg_temp.tid(9206), false)::text);
select pg_temp.keep('r5', pg_temp.kv('q5')::jsonb ->> 'replay_id');
select is(pg_temp.kv('q5')::jsonb ->> 'outcome', 'requested', 'a replay is requested after the one that was dead-lettered');
select pg_temp.x(pg_catalog.format($q$update app.autonomous_sourcing_judge_replays set created_at = pg_catalog.now() - interval '2 hours'
  where id = %L$q$, pg_temp.kv('r5')));
select pg_temp.keep('q6', pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 1, 2000000, pg_temp.tid(9207), false)::text);
select pg_temp.keep('r6', pg_temp.kv('q6')::jsonb ->> 'replay_id');
select is(pg_temp.kv('q6')::jsonb ->> 'outcome', 'requested',
  'a queued replay older than an hour does not block the next request');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.status || ':' || replay_row.error_code || ':' || (replay_row.started_at is null)::text from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = %L$q$, pg_temp.kv('r5'))), 'failed:dispatch_lost:true', 'it ended as dispatch_lost');
select is(pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':' || job_row.error_code || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results as result_row
    where result_row.replay_id = %L and result_row.status = 'not_reached')::text
  from app.job_runs as job_row where job_row.id = (select replay_row.job_run_id from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L)$q$,
  pg_temp.kv('r5'), pg_temp.kv('r5'))), 'failed:dispatch_lost:1', 'with its job run failed and its result not reached');

-- ---------------------------------------------------------------------------
-- Replay 6: the provider fails twice, the second time because the judge cannot be asked at all
-- ---------------------------------------------------------------------------

select pg_temp.keep('c6', pg_temp.claim(pg_temp.kv('r6')::uuid)::text);
select pg_temp.keep('b6', pg_temp.batch_of(pg_temp.kv('r6')::uuid, 3)::text);
select pg_temp.keep('n6a', pg_temp.begin_batch(pg_temp.kv('r6')::uuid, (pg_temp.kv('c6')::jsonb ->> 'claim_token')::uuid, pg_temp.kv('b6')::uuid)::text);
select is(pg_temp.settle(pg_temp.kv('b6')::uuid, (pg_temp.kv('n6a')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n6a')::jsonb ->> 'ai_run_id')::uuid, 'provider_failed', null, 'provider_rate_limited', null, 'unknown'),
  '{"outcome": "settled", "judged_count": 0, "invalid_count": 0, "not_reached_count": 0, "batch_status": "pending"}'::jsonb,
  'a rate-limited first attempt leaves the result waiting for the second');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.cost_micro_usd::text || ':' || run_row.status::text || ':' || run_row.error_code || ':' || run_row.cost_calculation_status
  from app.autonomous_sourcing_judge_replays as replay_row, app.ai_runs as run_row where replay_row.id = %L and run_row.id = %L$q$,
  pg_temp.kv('r6'), pg_temp.kv('n6a')::jsonb ->> 'ai_run_id')), '200000:failed:provider_rate_limited:unknown',
  'its unknown cost is charged the reserve');
select pg_temp.keep('n6b', pg_temp.begin_batch(pg_temp.kv('r6')::uuid, (pg_temp.kv('c6')::jsonb ->> 'claim_token')::uuid, pg_temp.kv('b6')::uuid)::text);
select is(pg_temp.settle(pg_temp.kv('b6')::uuid, (pg_temp.kv('n6b')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n6b')::jsonb ->> 'ai_run_id')::uuid, 'judge_unavailable', null, 'provider_credits_exhausted', null, 'unknown'),
  '{"outcome": "settled", "judged_count": 0, "invalid_count": 0, "not_reached_count": 0, "batch_status": "pending"}'::jsonb,
  'a judge that cannot be asked used no attempt on the result, so it keeps waiting');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.cost_micro_usd::text from app.autonomous_sourcing_judge_replays as replay_row
  where replay_row.id = %L$q$, pg_temp.kv('r6'))), '200000', 'and costs nothing');
select is(pg_temp.begin_batch(pg_temp.kv('r6')::uuid, (pg_temp.kv('c6')::jsonb ->> 'claim_token')::uuid, pg_temp.kv('b6')::uuid) ->> 'outcome',
  'already_settled', 'a batch with both its attempts made is not offered a third');
select is(pg_temp.release(pg_temp.kv('r6')::uuid, (pg_temp.kv('c6')::jsonb ->> 'claim_token')::uuid) ->> 'outcome', 'released', 'the claim is released');
select pg_temp.keep('c6b', pg_temp.claim(pg_temp.kv('r6')::uuid)::text);
select is(pg_temp.finalize(pg_temp.kv('r6')::uuid, (pg_temp.kv('c6b')::jsonb ->> 'claim_token')::uuid, 'judge_unavailable'),
  '{"outcome": "finalized", "judged_count": 0, "invalid_count": 0, "skipped_count": 0, "not_reached_count": 1}'::jsonb,
  'the replay ends as judge_unavailable with its one result not reached');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.stop_reason || ':' || (select batch_row.status || ':' || batch_row.failure_reason from app.autonomous_sourcing_judge_replay_batches as batch_row
  where batch_row.id = %L) from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('b6'), pg_temp.kv('r6'))),
  'judge_unavailable:failed:not_reached', 'and its batch failed as not reached');

-- ---------------------------------------------------------------------------
-- No prompt, no product row and no engine figure changed
-- ---------------------------------------------------------------------------

select is(pg_temp.prompt_state(), pg_temp.kv('prompts_before'),
  'after six replays and a retired-prompt refusal every prompt row is byte for byte what it was');
select is(pg_temp.product_state(), pg_temp.kv('state_before'),
  'and no judgement, batch, decision, candidacy, learning, cycle or result status changed, nor any engine AI run or the Role''s month spend');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.ai_runs
  where capability = 'autonomous_sourcing_judgement_replay' and prompt_version_id <> '00000000-0000-4000-8000-000003550061'
    and prompt_version_id <> 'a7000000-0000-4000-8000-000000000001'$q$), '0',
  'every replay AI run points at the replayed judge prompt row under the replay capability');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from app.ai_runs as run_row
  where run_row.capability = 'autonomous_sourcing_judgement' and run_row.idempotency_key like 'autonomous-sourcing-judge-replay:%'$q$),
  '0', 'and none carries the engine''s capability');

-- ---------------------------------------------------------------------------
-- The outcome door shows the replay spend on its own line
-- ---------------------------------------------------------------------------

select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 5, "ai": {"chargedMicroUsd": 1090000, "knownMicroUsd": 290000, "unknownCount": 5}}'::jsonb,
  'Role One''s replay line: five replays with batches of the Role, 1,090,000 charged, 290,000 of it known, and five attempts whose cost is unknown');
select is(pg_temp.m(pg_temp.tid(32), pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 1, "ai": {"chargedMicroUsd": 0, "knownMicroUsd": 0, "unknownCount": 0}}'::jsonb,
  'Role Two has the one replay whose batch for it made no call, and spent nothing');
select is(pg_temp.m(pg_temp.tid(33), pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 0, "ai": {"chargedMicroUsd": 0, "knownMicroUsd": 0, "unknownCount": 0}}'::jsonb,
  'a Role no replay had a batch for has none');
select is((pg_temp.m(null, pg_temp.t(0), 90) -> 'engine' -> 'replay' -> 'ai' ->> 'chargedMicroUsd')::bigint, 1090000::bigint,
  'across Roles the replay line adds the Roles'' own');
select is((pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90) #- '{engine,replay}')::text, pg_temp.kv('outcome_before'),
  'and with that line removed everything else of Role One''s outcome figures is exactly what it was before any replay');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from private.autonomous_sourcing_replay_spend_between(
    '00000000-0000-4000-8000-000003550031', null, pg_catalog.now())$q$), '1', 'the helper answers one row');
select is(pg_temp.q($q$select pg_catalog.count(*)::text from private.autonomous_sourcing_replay_spend_between(
    pg_catalog.gen_random_uuid(), pg_catalog.now() - interval '1 hour', pg_catalog.now())$q$), '1',
  'for a Role with nothing too');
select is(pg_temp.q($q$select pg_catalog.max(replay.replay_count)::text || ':' || pg_catalog.max(replay.ai_charged)::text
  from private.autonomous_sourcing_replay_spend_between('00000000-0000-4000-8000-000003550031',
    pg_catalog.now(), pg_catalog.now()) as replay$q$), '0:0',
  'its start is exclusive, so a replay requested at that very time is not in it');
select is(pg_temp.q($q$select pg_catalog.max(replay.replay_count)::text || ':' || pg_catalog.max(replay.ai_charged)::text
  from private.autonomous_sourcing_replay_spend_between('00000000-0000-4000-8000-000003550031',
    pg_catalog.now() - interval '1 second', pg_catalog.now()) as replay$q$), '5:1090000',
  'and its end is inclusive');

-- ---------------------------------------------------------------------------
-- Replay 7: the retries run out before the first claim
-- ---------------------------------------------------------------------------

select pg_temp.keep('q7', pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 1, 2000000, pg_temp.tid(9208), false)::text);
select pg_temp.keep('r7', pg_temp.kv('q7')::jsonb ->> 'replay_id');
select is(pg_temp.kv('q7')::jsonb ->> 'outcome', 'requested', 'a replay is requested');
select is(pg_temp.dead_letter(pg_temp.kv('r7')::uuid) ->> 'outcome', 'dead_lettered',
  'a replay no claim ever reached is dead-lettered when its retries run out');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.status || ':' || replay_row.error_code || ':' || (replay_row.started_at is null)::text
    || ':' || (replay_row.completed_at is not null)::text
  from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('r7'))),
  'failed:workflow_retries_exhausted:true:true', 'it ends as failed, never started');
select is(pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':' || job_row.error_code || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results as result_row
    where result_row.replay_id = %L and result_row.status = 'not_reached')::text
  from app.job_runs as job_row where job_row.id = (select replay_row.job_run_id from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L)$q$,
  pg_temp.kv('r7'), pg_temp.kv('r7'))), 'dead_lettered:workflow_retries_exhausted:1',
  'with its job run dead-lettered and its result not reached');
select is(pg_temp.dead_letter(pg_temp.kv('r7')::uuid) ->> 'outcome', 'replayed', 'a second dead letter changes nothing');

-- ---------------------------------------------------------------------------
-- Replay 8: a judging replay whose run is lost
-- ---------------------------------------------------------------------------

select pg_temp.keep('q8', pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 1, 2000000, pg_temp.tid(9209), false)::text);
select pg_temp.keep('r8', pg_temp.kv('q8')::jsonb ->> 'replay_id');
select is(pg_temp.kv('q8')::jsonb ->> 'outcome', 'requested', 'the dead-lettered replay no longer blocks a request');
select pg_temp.keep('c8', pg_temp.claim(pg_temp.kv('r8')::uuid)::text);
select is(pg_temp.kv('c8')::jsonb ->> 'outcome', 'claimed', 'the replay is claimed and judging');
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 1, 2000000, pg_temp.tid(9210), false) ->> 'outcome', 'replay_active',
  'while its lease is live a request is refused');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '30 minutes',
  heartbeat_at = pg_catalog.now() - interval '30 minutes'
  where id = (select job_run_id from app.autonomous_sourcing_judge_replays where id = %L)$q$, pg_temp.kv('r8')));
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 1, 2000000, pg_temp.tid(9211), false) ->> 'outcome', 'replay_active',
  'a lease lapsed for less than an hour is not abandoned yet');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set lease_expires_at = pg_catalog.now() - interval '2 hours',
  heartbeat_at = pg_catalog.now() - interval '2 hours'
  where id = (select job_run_id from app.autonomous_sourcing_judge_replays where id = %L)$q$, pg_temp.kv('r8')));
select pg_temp.x($q$with moment as (select pg_catalog.clock_timestamp() as at)
  insert into app.company_data_use_policies (company_id, training_use, basis_code, effective_from,
    recorded_by_member_id, recorded_at)
  select '00000000-0000-4000-8000-000003550026', 'allowed', 'onboarding_clause', moment.at,
    '00000000-0000-4000-8000-000003550011', moment.at from moment$q$);
select pg_temp.keep('q9', pg_temp.req('a7000000-0000-4000-8000-000000000001', null, 100, 5000000, pg_temp.tid(9212), false)::text);
select pg_temp.keep('r9', pg_temp.kv('q9')::jsonb ->> 'replay_id');
select is(pg_temp.kv('q9')::jsonb ->> 'outcome', 'requested', 'a lease lapsed for two hours is abandoned, so the next request is accepted');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.status || ':' || replay_row.error_code || ':' || (replay_row.started_at is null)::text
  from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('r8'))),
  'failed:run_lost:false', 'the lost replay ended as run_lost');
select is(pg_temp.q(pg_catalog.format($q$select job_row.status::text || ':' || job_row.error_code || ':' || (job_row.claim_token is null)::text || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results as result_row
    where result_row.replay_id = %L and result_row.status = 'not_reached')::text
  from app.job_runs as job_row where job_row.id = (select replay_row.job_run_id from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L)$q$,
  pg_temp.kv('r8'), pg_temp.kv('r8'))), 'failed:run_lost:true:1', 'with its job run failed and released and its result not reached');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(audit_row.action, ',' order by audit_row.action) from app.audit_events as audit_row
  where audit_row.resource_id = %L$q$, pg_temp.kv('r8'))),
  'autonomous_sourcing.judge_replay_failed,autonomous_sourcing.judge_replay_requested', 'and a failed audit row joined the request''s');
select is(pg_temp.claim(pg_temp.kv('r8')::uuid) ->> 'outcome', 'stale', 'a late claim of the lost replay finds it ended');

-- ---------------------------------------------------------------------------
-- Replay 9: one replay over two Roles is one replay in the all-Roles total
-- ---------------------------------------------------------------------------

select pg_temp.keep('c9', pg_temp.claim(pg_temp.kv('r9')::uuid)::text);
select pg_temp.keep('t9', pg_temp.kv('c9')::jsonb ->> 'claim_token');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.string_agg(batch_row.batch_index::text || ':' || batch_row.role_id::text || ':' ||
    (select pg_catalog.count(*) from app.autonomous_sourcing_judge_replay_results as member_row where member_row.batch_id = batch_row.id)::text,
    ',' order by batch_row.batch_index)
  from app.autonomous_sourcing_judge_replay_batches as batch_row where batch_row.replay_id = %L$q$, pg_temp.kv('r9'))),
  '0:' || pg_temp.tid(31)::text || ':3,1:' || pg_temp.tid(31)::text || ':1,2:' || pg_temp.tid(32)::text || ':1',
  'the replay has batches of Role One and of Role Two');
select pg_temp.keep('b9a', pg_temp.batch_of(pg_temp.kv('r9')::uuid, 3)::text);
select pg_temp.keep('b9c', pg_temp.batch_of(pg_temp.kv('r9')::uuid, 10)::text);
select pg_temp.keep('n9a', pg_temp.begin_batch(pg_temp.kv('r9')::uuid, pg_temp.kv('t9')::uuid, pg_temp.kv('b9a')::uuid)::text);
select is(pg_temp.kv('n9a')::jsonb ->> 'outcome', 'admitted', 'Role One''s batch is admitted');
select is(pg_temp.settle(pg_temp.kv('b9a')::uuid, (pg_temp.kv('n9a')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n9a')::jsonb ->> 'ai_run_id')::uuid, 'answered', pg_catalog.jsonb_build_array(
      pg_temp.jrow(3, 'strong', 'strong', 'met', 'met'), pg_temp.jrow(6, 'no', 'no', 'not_met', 'cant_tell'),
      pg_temp.jrow(2, 'maybe', 'maybe', 'met', 'cant_tell')), null, 100000, 'calculated') ->> 'outcome',
  'settled', 'and settled with a calculated cost of 100,000');
select pg_temp.keep('n9c', pg_temp.begin_batch(pg_temp.kv('r9')::uuid, pg_temp.kv('t9')::uuid, pg_temp.kv('b9c')::uuid)::text);
select is(pg_temp.kv('n9c')::jsonb ->> 'outcome', 'admitted', 'Role Two''s batch is admitted once its Company allows training use again');
select is(pg_temp.settle(pg_temp.kv('b9c')::uuid, (pg_temp.kv('n9c')::jsonb ->> 'batch_claim_token')::uuid,
    (pg_temp.kv('n9c')::jsonb ->> 'ai_run_id')::uuid, 'answered',
    pg_catalog.jsonb_build_array(pg_temp.jrow(10, 'strong', 'strong', 'met', 'met')), null, 70000, 'calculated') ->> 'outcome',
  'settled', 'and settled with a calculated cost of 70,000');
select is(pg_temp.finalize(pg_temp.kv('r9')::uuid, pg_temp.kv('t9')::uuid, null),
  '{"outcome": "finalized", "judged_count": 4, "invalid_count": 0, "skipped_count": 0, "not_reached_count": 1}'::jsonb,
  'the replay ends with four judged and the batch it never ran not reached');
select is(pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 7, "ai": {"chargedMicroUsd": 1190000, "knownMicroUsd": 390000, "unknownCount": 5}}'::jsonb,
  'Role One counts the replay once, with its 100,000');
select is(pg_temp.m(pg_temp.tid(32), pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 2, "ai": {"chargedMicroUsd": 70000, "knownMicroUsd": 70000, "unknownCount": 0}}'::jsonb,
  'Role Two counts it once, with its 70,000');
select is(pg_temp.m(null, pg_temp.t(0), 90) -> 'engine' -> 'replay',
  '{"count": 7, "ai": {"chargedMicroUsd": 1260000, "knownMicroUsd": 460000, "unknownCount": 5}}'::jsonb,
  'across Roles the cost adds the two Roles'' and the count is the distinct replays: seven, not the nine of the two Roles'' counts added');
select is(pg_temp.q($q$select pg_catalog.count(distinct batch_row.replay_id)::text from app.autonomous_sourcing_judge_replay_batches as batch_row$q$),
  '7', 'which is the number of replays that have any batch');
select is(pg_temp.m(null, pg_temp.t(0), 90) #>> '{engine,replay,count}',
  pg_temp.m(pg_temp.tid(31), pg_temp.t(0), 90) #>> '{engine,replay,count}',
  'and, every replay with a Role Two batch also having a Role One batch, equals Role One''s own count');
select is(pg_temp.m(null, pg_temp.t(0), 30) #>> '{engine,replay,count}', '7', 'the window changes nothing here');
select is(pg_temp.q(pg_catalog.format($q$select private.autonomous_sourcing_replay_count_between(
    array['00000000-0000-4000-8000-000003550031', '00000000-0000-4000-8000-000003550032']::uuid[], %L::timestamptz, pg_catalog.now())::text$q$,
  pg_catalog.now())), '0', 'the count helper''s start is exclusive too');
select is(pg_temp.q($q$select private.autonomous_sourcing_replay_count_between(array[]::uuid[], null, pg_catalog.now())::text$q$), '0',
  'and it counts nothing for no Roles');

-- ---------------------------------------------------------------------------
-- Replay 10: a released replay whose run is lost
-- ---------------------------------------------------------------------------

select pg_temp.keep('q10', pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 1, 2000000, pg_temp.tid(9213), false)::text);
select pg_temp.keep('r10', pg_temp.kv('q10')::jsonb ->> 'replay_id');
select pg_temp.keep('c10', pg_temp.claim(pg_temp.kv('r10')::uuid)::text);
select is(pg_temp.release(pg_temp.kv('r10')::uuid, (pg_temp.kv('c10')::jsonb ->> 'claim_token')::uuid) ->> 'outcome', 'released',
  'a claim is released between two rounds, which clears the lease');
select pg_temp.x(pg_catalog.format($q$update app.job_runs set heartbeat_at = pg_catalog.now() - interval '3 hours'
  where id = (select job_run_id from app.autonomous_sourcing_judge_replays where id = %L)$q$, pg_temp.kv('r10')));
select is(pg_temp.req(pg_temp.tid(61), pg_temp.tid(31), 1, 2000000, pg_temp.tid(9214), false) ->> 'outcome', 'requested',
  'a released replay nothing has touched for three hours is abandoned too');
select is(pg_temp.q(pg_catalog.format($q$select replay_row.status || ':' || replay_row.error_code
  from app.autonomous_sourcing_judge_replays as replay_row where replay_row.id = %L$q$, pg_temp.kv('r10'))),
  'failed:run_lost', 'as run_lost');

-- ---------------------------------------------------------------------------
-- The prompt gate still pins the active version
-- ---------------------------------------------------------------------------

select pg_temp.x($q$insert into app.outbox_events (id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values ('00000000-0000-4000-8000-000003559101', 'autonomous_sourcing_cycle', '00000000-0000-4000-8000-000003550308',
    'provena/autonomous-sourcing-cycle.requested.v1', '{"schemaVersion": 1}'::jsonb, 1,
    'replay-fixture-cycle-308', pg_catalog.gen_random_uuid());
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
    idempotency_key, input_json, correlation_id, workflow_outbox_event_id)
  values ('00000000-0000-4000-8000-000003550408', 'run-autonomous-sourcing-cycle-v1', 'bulk', 'autonomous_sourcing_cycle',
    '00000000-0000-4000-8000-000003550308', 'pending', 1, 'replay-cycle-308', '{}'::jsonb, pg_catalog.gen_random_uuid(),
    '00000000-0000-4000-8000-000003559101');
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger, policy_version_id,
    role_brain_version_id, job_run_id) values ('00000000-0000-4000-8000-000003550308',
    '00000000-0000-4000-8000-000003550033', 2, 'planning', 'manual', 'a5000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000003550053', '00000000-0000-4000-8000-000003550408')$q$);
select is(pg_temp.as_role('provena_worker', pg_catalog.format('select * from private.pin_autonomous_sourcing_judgement_prompt(%L)',
    pg_temp.tid(308)))::jsonb,
  '{"outcome": "pinned", "prompt_version_id": "a7000000-0000-4000-8000-000000000001"}'::jsonb,
  'a new cycle still pins version 1, the active judge prompt, after the inactive version was replayed');

select * from finish();
rollback;
