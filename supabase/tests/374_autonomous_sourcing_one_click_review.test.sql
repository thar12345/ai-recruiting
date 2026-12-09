-- PRO-796. One-click review decisions with undo, for Roles of the persona mode. Two web doors
-- (decide and undo), a chain guard and two columns on the decisions, five helpers, one term in the
-- pipeline's switch guard, seven readers that now count answers only, and two reader doors that
-- read answers only for the worker and the operator. Every scenario below runs in a subtransaction
-- that is undone unless it says it commits, so a few fixtures serve many attempts.
begin;
select plan(79);

create temporary table oc_objects (signature text primary key, runtime_role text) on commit drop;
insert into oc_objects (signature, runtime_role) values
  ('private.decide_autonomous_sourcing_result(uuid, uuid, uuid, uuid, text, uuid, uuid, text, text[], text, integer, uuid, uuid)', 'provena_web'),
  ('private.undo_autonomous_sourcing_review_decision(uuid, uuid, uuid, uuid, uuid, uuid)', 'provena_web'),
  ('private.begin_autonomous_sourcing_learning_attempt_v3(uuid, uuid)', 'provena_worker'),
  ('private.request_autonomous_sourcing_learning_replay_v2(uuid, uuid, uuid, uuid, integer, integer, bigint, integer, uuid, uuid, boolean)', 'provena_release_operator'),
  ('private.autonomous_sourcing_review_decision_is_answer(text)', null),
  ('private.autonomous_sourcing_review_undo_open(timestamp with time zone, integer, timestamp with time zone)', null),
  ('private.autonomous_sourcing_undone_candidacy(uuid)', null),
  ('private.autonomous_sourcing_review_decision_undo_refusal(uuid, uuid, timestamp with time zone)', null),
  ('private.autonomous_sourcing_candidacy_switch_source_valid(uuid, app.candidate_pipeline_state, text, uuid)', null),
  ('private.guard_autonomous_sourcing_review_decision_chain()', null);
grant select on oc_objects to public;

-- ---------------------------------------------------------------------------
-- Objects, ledger, grants, shape
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer from oc_objects as object_row
  where pg_catalog.to_regprocedure(object_row.signature) is not null),
  10, 'the four doors, the five helpers and the trigger function exist');
select is((select pg_catalog.count(*)::integer from app.schema_revisions as revision
  where revision.revision = '20261130074140'
    and revision.minimum_runtime_revision = '20261130074140'
    and revision.release_sha is null), 1,
  'the ledger records the revision and raises the floor to it');
select is((select pg_catalog.count(*)::integer
  from oc_objects as object_row
  cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
    ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
    ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name, object_row.signature, 'EXECUTE')
    is distinct from (object_row.runtime_role is not distinct from runtime_role.role_name)),
  0, 'the two Member doors run only as the web, the learning attempt only as the worker, the replay only as the operator and the helpers as no role');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc as proc_row
  join oc_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proconfig is distinct from array['search_path=""']::text[]),
  0, 'every object has an empty search path');
select is((select pg_catalog.string_agg(proc_row.proname || ':' || proc_row.provolatile::text || ':' || proc_row.prosecdef::text,
    ',' order by proc_row.proname collate pg_catalog."C")
  from pg_catalog.pg_proc as proc_row
  join oc_objects as object_row on object_row.signature like 'private.' || proc_row.proname || '(%'
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace),
  'autonomous_sourcing_candidacy_switch_source_valid:s:true,autonomous_sourcing_review_decision_is_answer:i:false,'
  || 'autonomous_sourcing_review_decision_undo_refusal:s:true,autonomous_sourcing_review_undo_open:i:false,'
  || 'autonomous_sourcing_undone_candidacy:s:true,begin_autonomous_sourcing_learning_attempt_v3:v:true,'
  || 'decide_autonomous_sourcing_result:v:true,guard_autonomous_sourcing_review_decision_chain:v:true,'
  || 'request_autonomous_sourcing_learning_replay_v2:v:true,undo_autonomous_sourcing_review_decision:v:true',
  'the readers and the pure helpers are stable or immutable and every function that writes is volatile');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid in (
      select pg_catalog.to_regprocedure(object_row.signature) from oc_objects as object_row)
    and description_row.description like '%PRO-796%'), 10,
  'every new function names this change in its comment');
select is((select pg_catalog.string_agg(attribute_row.attname || ':' || pg_catalog.format_type(attribute_row.atttypid, null),
    ',' order by attribute_row.attnum)
  from pg_catalog.pg_attribute as attribute_row
  where attribute_row.attrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
    and attribute_row.attnum >= (
      select position_row.attnum from pg_catalog.pg_attribute as position_row
      where position_row.attrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
        and position_row.attname = 'dwell_ms')
    and not attribute_row.attisdropped),
  'dwell_ms:integer,move_read_id:uuid,queue_sort:text',
  'the decisions gain the willingness read shown and the queue sort after the time spent');
select is((select pg_catalog.string_agg(constraint_row.conname::text || ':' || constraint_row.convalidated::text,
    ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
    and constraint_row.conname in (
      'autonomous_sourcing_review_decisions_candidacy_check', 'autonomous_sourcing_review_decisions_decision_check',
      'autonomous_sourcing_review_decisions_move_read_fkey', 'autonomous_sourcing_review_decisions_picks_check',
      'autonomous_sourcing_review_decisions_queue_sort_check', 'autonomous_sourcing_review_decisions_undo_shape_check')),
  'autonomous_sourcing_review_decisions_candidacy_check:true,autonomous_sourcing_review_decisions_decision_check:true,'
  || 'autonomous_sourcing_review_decisions_move_read_fkey:true,autonomous_sourcing_review_decisions_picks_check:true,'
  || 'autonomous_sourcing_review_decisions_queue_sort_check:true,autonomous_sourcing_review_decisions_undo_shape_check:true',
  'the widened checks keep their names, the new ones are named, and all are validated');
select is((select pg_catalog.pg_get_constraintdef(constraint_row.oid)
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conname = 'autonomous_sourcing_review_decisions_move_read_fkey'),
  'FOREIGN KEY (move_read_id, judgement_id) REFERENCES app.autonomous_sourcing_move_reads(id, judgement_id) ON DELETE RESTRICT',
  'a decision names a willingness read of its own judgement and neither is ever deleted');
select is((select pg_catalog.string_agg(constraint_row.conname::text, ',' order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.autonomous_sourcing_move_reads'::pg_catalog.regclass
    and constraint_row.conname like '%judgement_key'),
  'autonomous_sourcing_move_reads_id_judgement_key',
  'the willingness read has the key the decision names');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_indexes as index_row
  where index_row.indexname = 'autonomous_sourcing_review_decisions_move_read_idx'
    and index_row.indexdef like '%(move_read_id) WHERE (move_read_id IS NOT NULL)'), 1,
  'the foreign key to the read has a partial index');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as trigger_row
  where trigger_row.tgrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
    and trigger_row.tgname = 'autonomous_sourcing_review_decisions_chain_guard'
    and trigger_row.tgenabled = 'O' and (trigger_row.tgtype & 2) = 2 and (trigger_row.tgtype & 4) = 4
    and (trigger_row.tgtype & 1) = 1),
  1, 'the chain guard is an enabled before-insert row trigger');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
  where description_row.objoid = any (array[
      'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass::oid,
      'app.autonomous_sourcing_review_decisions_move_read_idx'::pg_catalog.regclass::oid])
    and description_row.objsubid = 0 and description_row.description like '%PRO-796%')
  + (select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
    join pg_catalog.pg_constraint as constraint_row on constraint_row.oid = description_row.objoid
    where constraint_row.conname like 'autonomous_sourcing_review_decisions_%'
      and description_row.description like '%PRO-796%')
  + (select pg_catalog.count(*)::integer from pg_catalog.pg_description as description_row
    join pg_catalog.pg_attribute as attribute_row on attribute_row.attrelid = description_row.objoid
      and attribute_row.attnum = description_row.objsubid
    where attribute_row.attrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
      and attribute_row.attname in ('move_read_id', 'queue_sort')
      and description_row.description like '%PRO-796%'),
  10, 'the table, its two columns, six constraints and the index name this change in their comments');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.transition_candidate(uuid, app.candidate_pipeline_state, app.actor_kind, uuid, uuid, uuid, uuid, text, uuid, text, bigint, timestamp with time zone, uuid, uuid, jsonb)'::pg_catalog.regprocedure
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_candidacy_switch_source_valid(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'switch_action.supersedes_review_action_id is not null') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'normalized_source_type <> ''campaign_membership''') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'illegal_transition') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'reason_required') > 0),
  1, 'the pipeline transition asks the autonomous switch source test and keeps the review-action rule, the publication source rule and its other outcomes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid in (
      'private.autonomous_sourcing_week_approvals(uuid, date, text)'::pg_catalog.regprocedure,
      'private.autonomous_sourcing_next_round_hold(uuid)'::pg_catalog.regprocedure)
    and pg_catalog.strpos(proc_row.prosrc, 'decision_row.decision = ''approved''') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'later_row.supersedes_decision_id = decision_row.id') > 0),
  2, 'the weekly approval count and the hold already count only approvals no later decision replaced');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.autonomous_sourcing_cycle_blocker(uuid)'::pg_catalog.regprocedure
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_next_round_hold(') >
      pg_catalog.strpos(proc_row.prosrc, 'settings_record.pause_reason is not null')
    and pg_catalog.strpos(proc_row.prosrc, 'seniority_band_missing') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'no_target_companies') > 0),
  1, 'the cycle gate is left as the weekly target layer made it, the hold after the stored pause');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('autonomous_sourcing_cycle_review_counts', 'autonomous_sourcing_decisions_since_cycle',
      'autonomous_sourcing_learning_new_decision_count', 'autonomous_sourcing_company_approval_stats',
      'autonomous_sourcing_review_metric_rows', 'autonomous_sourcing_judge_replay_eligible',
      'begin_autonomous_sourcing_learning_attempt_v3', 'request_autonomous_sourcing_learning_replay_v2')
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_review_decision_is_answer(') > 0),
  8, 'the six replaced readers and the two new reader doors filter by the answer helper');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.autonomous_sourcing_waiting_results(uuid, uuid)'::pg_catalog.regprocedure
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_undone_candidacy(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.autonomous_sourcing_employer_state(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'private.find_person_suppression(') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'autonomous_sourcing_target_exclusions(') > 0),
  1, 'the waiting results keep every earlier exclusion and exempt the undone candidacy');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.pronamespace = 'private'::pg_catalog.regnamespace
    and proc_row.proname in ('approve_autonomous_sourcing_result', 'reject_autonomous_sourcing_result',
      'load_autonomous_sourcing_review_queue_v4', 'begin_autonomous_sourcing_learning_attempt_v2')
    and pg_catalog.strpos(proc_row.prosrc, 'autonomous_sourcing_review_decision_is_answer') = 0
    and pg_catalog.strpos(proc_row.prosrc, 'undone_candidacy') = 0),
  4, 'the Beta doors, the Beta queue read and the earlier learning door are left as they were');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc as proc_row
  where proc_row.oid = 'private.autonomous_sourcing_role_persona_version_stats(uuid)'::pg_catalog.regprocedure
    and pg_catalog.strpos(proc_row.prosrc, 'decisions.decision = ''approved''') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'decisions.decision = ''rejected''') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'later_row.supersedes_decision_id = decision_row.id') > 0
    and pg_catalog.strpos(proc_row.prosrc, 'autonomous_sourcing_review_decision_is_answer') = 0),
  1, 'the persona version figures already count the approvals and rejections no later decision replaced, so an undo head is in none of them');

-- ---------------------------------------------------------------------------
-- Helpers of the test
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
grant provena_release_operator to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000037401'), ('00000000-0000-4000-8000-000000037402'),
  ('00000000-0000-4000-8000-000000037403');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000374' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
$function$;
-- The id of result n, its person, its snapshot, its judgement, its batch and its willingness read.
create function pg_temp.rid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(1000 + p_n) $function$;
create function pg_temp.pe(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(2000 + p_n) $function$;
create function pg_temp.sn(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(3000 + p_n) $function$;
create function pg_temp.jid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(4000 + p_n) $function$;
create function pg_temp.bt(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(5000 + p_n) $function$;
create function pg_temp.mid(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(6000 + p_n) $function$;
-- The request key and the correlation id of attempt n.
create function pg_temp.rk(p_n integer) returns uuid language sql immutable as $function$
  select pg_temp.tid(900 + p_n) $function$;
create function pg_temp.corr() returns uuid language sql immutable as $function$
  select pg_temp.tid(999) $function$;
-- The auth user of Member 11, 12 or 13.
create function pg_temp.auth(p_member integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000374' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
$function$;
grant execute on function pg_temp.tid(integer), pg_temp.rid(integer), pg_temp.pe(integer), pg_temp.sn(integer),
  pg_temp.jid(integer), pg_temp.bt(integer), pg_temp.mid(integer), pg_temp.rk(integer), pg_temp.corr(),
  pg_temp.auth(integer) to public;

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
-- A scenario: the setup runs as the owner, each call as the role (and its answer is kept), and the
-- last statement reads the owner's view. Everything the scenario did is then undone.
create function pg_temp.scene_as(p_role text, p_setup text, p_calls text[], p_after text default null)
returns text language plpgsql
as $function$
declare
  caller text := current_user;
  answers text[] := array[]::text[];
  call_sql text;
  one_answer text;
  joined text;
  violated text;
  detail_text text;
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
      get stacked diagnostics violated = constraint_name, detail_text = message_text;
      joined := pg_catalog.array_to_string(answers, ' | ') || ' | raised ' || sqlstate
        || ' ' || coalesce(nullif(violated, ''), detail_text);
  end;
  execute pg_catalog.format('set local role %I', caller);
  return joined;
end
$function$;
create function pg_temp.scene_web(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_web', p_setup, p_calls, p_after) $function$;
create function pg_temp.scene_owner(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_migrator', p_setup, p_calls, p_after) $function$;
create function pg_temp.scene_worker(p_setup text, p_calls text[], p_after text default null)
returns text language sql as $function$
  select pg_temp.scene_as('provena_worker', p_setup, p_calls, p_after) $function$;
grant execute on function pg_temp.q(text), pg_temp.x(text), pg_temp.trap(text),
  pg_temp.scene_as(text, text, text[], text), pg_temp.scene_web(text, text[], text),
  pg_temp.scene_owner(text, text[], text), pg_temp.scene_worker(text, text[], text) to public;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.tid(11), pg_temp.auth(11), 'oc-active-a@example.test', 'Active Member A', 'active', null),
  (pg_temp.tid(12), pg_temp.auth(12), 'oc-active-b@example.test', 'Active Member B', 'active', null),
  (pg_temp.tid(13), pg_temp.auth(13), 'oc-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now());
insert into app.companies (id, name, slug, primary_domain, created_by_member_id) values
  (pg_temp.tid(21), 'One Click Client', 'one-click-client', 'https://www.oneclick.example.test/about', pg_temp.tid(11));
insert into app.client_company_stages (company_id, headcount, source) values (pg_temp.tid(21), 50, 'provider');
insert into app.company_brains (id, company_id) values (pg_temp.tid(41), pg_temp.tid(21));
insert into app.company_brain_versions (id, company_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id) values
  (pg_temp.tid(51), pg_temp.tid(41), 1, 'human_edit', 1, 'oc-fixture-21', '{}'::jsonb, pg_temp.tid(11));
update app.company_brains set current_version_id = pg_temp.tid(51) where id = pg_temp.tid(41);
-- A company whose stage is far above the client's, so a person employed there is above.
insert into app.autonomous_sourcing_company_stages (provider_company_id, lookup_status, headcount,
  growth_status, growth_basis_points, crust_company_id, growth_observed_at, facts_observed_at)
values ('exa-oc-big', 'found', 4000, 'found', 20000, 1, pg_catalog.now(), pg_catalog.now());

-- Role n of the company, its approved Brain and its settings row. The weekly approval target is the
-- largest the Role may have, so the approvals of the day cannot hold a round in any time zone.
create function pg_temp.mk_role(p_n integer, p_mode text, p_status text default 'active') returns void
language plpgsql as $function$
declare
  new_brain_id uuid := pg_catalog.gen_random_uuid();
  approved_id uuid := pg_temp.tid(p_n * 100 + 1);
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, archived_at,
    created_by_member_id, weekly_approval_target)
  values (pg_temp.tid(p_n * 100), pg_temp.tid(21), 'One Click Role ' || p_n::text, p_status::app.role_status,
    'America/Toronto', pg_catalog.now(), case when p_status = 'archived' then pg_catalog.now() end,
    pg_temp.tid(11), 50);
  insert into app.role_brains (id, role_id) values (new_brain_id, pg_temp.tid(p_n * 100));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
  values (approved_id, new_brain_id, 1, 'human_edit', 1, 'oc-v1-' || p_n::text, '{}'::jsonb,
    pg_temp.tid(11), '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb);
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
    origin_kind, created_by_member_id)
  values (approved_id, 'must_have:1', 'must_have', 'Runs payment systems', 0, 'human_authored', pg_temp.tid(11)),
    (approved_id, 'must_have:2', 'must_have', 'Has led engineers', 1, 'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = approved_id, latest_approved_version_id = approved_id
  where id = new_brain_id;
  insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
    enabled_changed_at, persona_mode, lock_version)
  values (pg_temp.tid(p_n * 100), true, pg_temp.tid(11), pg_catalog.now(), p_mode, 1);
  -- A persona round pins the brief of the sources as they stand.
  if p_mode = 'role_personas' then
    insert into app.autonomous_sourcing_briefs (id, role_id, source_kind, role_brain_version_id,
      company_brain_version_id, client_stage_lock_version, schema_version, brief_json, fingerprint)
    values (pg_temp.tid(p_n * 100 + 71), pg_temp.tid(p_n * 100), 'role_brain', approved_id, pg_temp.tid(51),
      (select stage_row.lock_version from app.client_company_stages as stage_row
        where stage_row.company_id = pg_temp.tid(21)), 1,
      pg_catalog.jsonb_build_object('schemaVersion', 1,
        'role', pg_catalog.jsonb_build_object('id', pg_temp.tid(p_n * 100), 'companyId', pg_temp.tid(21),
          'title', 'One Click Role ' || p_n::text),
        'mustHaves', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'id', 'm1', 'sourceKey', 'must_have:1', 'text', 'Five years running payment systems')),
        'niceToHaves', '[]'::jsonb, 'antiPatterns', '[]'::jsonb, 'targetBackgrounds', '[]'::jsonb,
        'locationRule', '[]'::jsonb, 'namedCompanies', '[]'::jsonb,
        'seniority', pg_catalog.jsonb_build_object(
          'band', '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
          'texts', '[]'::jsonb),
        'company', pg_catalog.jsonb_build_object('whatTheyDo', '[]'::jsonb, 'sellsTo', '[]'::jsonb,
          'stageAndFunding', '[]'::jsonb, 'growth', '[]'::jsonb,
          'stage', pg_catalog.jsonb_build_object('latestRound', null, 'headcount', 50,
            'fundingTotalUsd', null, 'growthBasisPoints', null))),
      pg_catalog.md5('oc-brief-' || p_n::text) || pg_catalog.md5('oc-brief-x-' || p_n::text));
  end if;
end
$function$;
-- A completed cycle of Role n: the cycle id is 10 + n.
create function pg_temp.mk_cycle(p_n integer) returns void language plpgsql as $function$
declare
  new_job_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (new_job_id, 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    pg_temp.tid(10 + p_n), 'succeeded', 1, new_job_id::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_catalog.now());
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, job_run_id, completed_at, reject_sample_drawn_at,
    persona_mode, brief_id)
  select pg_temp.tid(10 + p_n), pg_temp.tid(p_n * 100), 1, 'completed', 'manual',
    (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
      order by policy_row.version_number desc limit 1),
    brain_row.latest_approved_version_id, new_job_id, pg_catalog.now(), pg_catalog.now(),
    (select setting_row.persona_mode from app.autonomous_sourcing_settings as setting_row
      where setting_row.role_id = brain_row.role_id),
    (select brief_row.id from app.autonomous_sourcing_briefs as brief_row
      where brief_row.role_id = brain_row.role_id)
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_n * 100);
end
$function$;
-- A target company, a persona and a planned search k of Role n's cycle, where results can be found:
-- the target company id is 70 + k and the search id 80 + k.
create function pg_temp.mk_search(p_n integer, p_k integer) returns void language plpgsql as $function$
declare
  new_version_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider_company_id, name, domain,
    source_group, rank, status)
  values (pg_temp.tid(70 + p_k), pg_temp.tid(p_n * 100), 'oc-' || p_k::text, 'Fixture Company ' || p_k::text,
    'fixture-' || p_k::text || '.example.test', 'recommended', 90, 'queued');
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  select new_version_id, brain_row.role_id, pg_temp.tid(70 + p_k), 1, 'human_edit', 1,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.tid(70 + p_k),
        'providerCompanyId', 'oc-' || p_k::text),
      'employment', 'current',
      'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
      'minTenureMonths', 12,
      'education', null,
      'sourceGroup', 'recommended',
      'rationale', 'Senior engineers who run payment systems at scale.'),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11),
    brain_row.latest_approved_version_id
  from app.role_brains as brain_row where brain_row.role_id = pg_temp.tid(p_n * 100);
  insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id,
    persona_version_id)
  values (pg_temp.tid(80 + p_k), pg_temp.tid(p_n * 100), pg_temp.tid(10 + p_n), pg_temp.tid(70 + p_k),
    new_version_id);
end
$function$;
-- One judged result n of Role r: the judge gave p_verdict, a no is drawn into the reject sample
-- (hidden), and p_status overrides the result's status. p_profile is the profile of the person.
create function pg_temp.mk_result(p_r integer, p_n integer, p_verdict text default 'maybe',
  p_sample boolean default false, p_status text default null, p_profile jsonb default null,
  p_search integer default null)
returns void language plpgsql as $function$
declare
  readings jsonb := case when p_verdict = 'no' then pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'not_met',
        'reading', 'not_met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null))
    else pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('stableKey', 'must_have:1', 'modelReading', 'met',
        'reading', 'met', 'evidence', 'Led card payment systems.'),
      pg_catalog.jsonb_build_object('stableKey', 'must_have:2', 'modelReading', 'cant_tell',
        'reading', 'cant_tell', 'evidence', null)) end;
  search_row app.autonomous_sourcing_searches%rowtype;
begin
  select * into search_row from app.autonomous_sourcing_searches
  where id = pg_temp.tid(80 + coalesce(p_search, p_r));
  insert into app.people (id, full_name) values (pg_temp.pe(p_n), 'Zed Quillfeather ' || p_n::text);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    profile_json, content_checksum, observed_at)
  values (pg_temp.sn(p_n), pg_temp.pe(p_n), 5, 'Zed Quillfeather ' || p_n::text,
    coalesce(p_profile, pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'Led card payment systems.')),
    'checksum-' || p_n::text, pg_catalog.now());
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status)
  values (pg_temp.rid(p_n), search_row.role_id, pg_temp.pe(p_n), pg_temp.sn(p_n), search_row.cycle_id,
    search_row.id, search_row.target_company_id, 'awaiting_judgement');
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index,
    status, result_ids, attempt_count, settled_at)
  values (pg_temp.bt(p_n), search_row.role_id, search_row.cycle_id, p_n, 'persisted',
    array[pg_temp.rid(p_n)], 1, pg_catalog.now());
  -- A persona Role's judgement is the saved fit judgement of its round: the willingness read a
  -- Member sees names it. A Beta Role's is the older kind.
  if (select setting_row.persona_mode from app.autonomous_sourcing_settings as setting_row
      where setting_row.role_id = search_row.role_id) = 'role_personas' then
    insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version,
      seniority_fit, fit_schema_version, brief_id, fit_must_haves_json, fit_nice_to_haves_json,
      fit_anti_patterns_json, still_to_check, confidence, fit_rank, fit_turns, fit_repair_json)
    select pg_temp.jid(p_n), search_row.role_id, pg_temp.rid(p_n), search_row.cycle_id, pg_temp.bt(p_n), 1,
      'judged', p_verdict, p_verdict, '[]'::jsonb, '[]'::jsonb,
      'The profile shows payment systems work.', 'ad000000-0000-4000-8000-000000000001',
      brain_row.latest_approved_version_id, pg_temp.sn(p_n), 2, 'within', 1,
      pg_temp.tid(p_r * 100 + 71),
      case when p_verdict = 'no'
        then '[{"key": "must_have:1", "modelReading": "not_met", "reading": "not_met", "basis": "stated", "quotes": ["Gardener at a nursery"], "inference": null}, {"key": "must_have:2", "modelReading": "met", "reading": "met", "basis": "stated", "quotes": ["Owned the on-call rotation"], "inference": null}]'::jsonb
        else '[{"key": "must_have:1", "modelReading": "met", "reading": "met", "basis": "stated", "quotes": ["Ran the payment ledger for six years"], "inference": null}, {"key": "must_have:2", "modelReading": "cant_tell", "reading": "cant_tell", "basis": "stated", "quotes": [], "inference": null}]'::jsonb end,
      '[]'::jsonb, '[]'::jsonb, 'Confirm the notice period.', 'high', 0, 1, null
    from app.role_brains as brain_row where brain_row.role_id = search_row.role_id;
  else
    insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id,
      attempt, status, verdict, model_verdict, must_have_readings_json, anti_patterns_json,
      reason, prompt_version_id, role_brain_version_id, profile_snapshot_id, projection_version)
    select pg_temp.jid(p_n), search_row.role_id, pg_temp.rid(p_n), search_row.cycle_id, pg_temp.bt(p_n), 1,
      'judged', p_verdict, p_verdict, readings, '[]'::jsonb,
      'The profile fits the role as the Role Brain describes it.',
      (select prompt_row.id from app.ai_prompt_versions as prompt_row
        where prompt_row.capability = 'autonomous_sourcing_judgement'),
      brain_row.latest_approved_version_id, pg_temp.sn(p_n), 1
    from app.role_brains as brain_row where brain_row.role_id = search_row.role_id;
  end if;
  update app.autonomous_sourcing_results set
    status = coalesce(p_status, case when p_verdict = 'no' then 'hidden' else 'queued' end),
    reject_sample = p_sample
  where id = pg_temp.rid(p_n);
end
$function$;

-- Roles: 1 and 3 are persona mode, 2 is per company, 4 is persona mode and the learning scene's.
select pg_temp.mk_role(1, 'role_personas');
select pg_temp.mk_role(2, 'per_company');
select pg_temp.mk_role(3, 'role_personas');
select pg_temp.mk_role(4, 'role_personas');
select pg_temp.mk_cycle(1);
select pg_temp.mk_cycle(2);
select pg_temp.mk_cycle(3);
select pg_temp.mk_cycle(4);
select pg_temp.mk_search(1, 1);
select pg_temp.mk_search(1, 5);
select pg_temp.mk_search(2, 2);
select pg_temp.mk_search(3, 3);
select pg_temp.mk_search(4, 4);
-- Role 1's results 1 to 12 are plain cards. 13 is a drawn judge no on the reject sample. 14 was found
-- for a company the Role excludes. 15 works for a company above the client. 16 and 17 are the
-- person who is suppressed and the person already in the pipeline, set up by the scenes. 18 is a
-- judge no nobody can decide.
select pg_temp.mk_result(1, n) from generate_series(1, 12) as series(n);
select pg_temp.mk_result(1, 13, 'no', true);
select pg_temp.mk_result(1, 14, 'maybe', false, null, null, 5);
select pg_temp.mk_result(1, 15, 'maybe', false, null, pg_catalog.jsonb_build_object('schemaVersion', 5,
  'profileText', 'Led card payment systems.', 'currentEmployment', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('providerCompanyId', 'exa-oc-big', 'employerName', 'Big Co'))));
select pg_temp.mk_result(1, 16);
select pg_temp.mk_result(1, 17);
select pg_temp.mk_result(1, 18, 'no');
-- Role 2 is a Beta Role with two old-style cards.
select pg_temp.mk_result(2, 21);
select pg_temp.mk_result(2, 22);
-- Role 3 has three cards and a drawn judge no, for the counts. Role 4 has twelve cards, for the lessons.
select pg_temp.mk_result(3, n) from generate_series(31, 33) as series(n);
select pg_temp.mk_result(3, 34, 'no', true);
select pg_temp.mk_result(4, n) from generate_series(41, 52) as series(n);
reset role;

-- ---------------------------------------------------------------------------
-- Wrappers of the doors and views of the state
-- ---------------------------------------------------------------------------

-- The decide door for result n of Role r, as Member m: outcome, whether it carries a decision and
-- a candidacy, and whether it replayed. The judgement and the read default to the card of the result.
create function pg_temp.dec(p_n integer, p_decision text, p_picks text[] default '{}'::text[],
  p_note text default null, p_key integer default 1, p_member integer default 11, p_role integer default 1,
  p_sort text default null, p_read integer default null, p_dwell integer default 4200,
  p_judgement uuid default null) returns text language sql as $function$
  select door.outcome || ':' || (door.decision_id is not null)::text || ':'
    || (door.candidacy_id is not null)::text || ':' || door.was_replayed::text
  from private.decide_autonomous_sourcing_result(pg_temp.tid(p_member), pg_temp.auth(p_member),
    pg_temp.tid(p_role * 100), pg_temp.rid(p_n), p_decision, coalesce(p_judgement, pg_temp.jid(p_n)),
    case when p_read is not null then pg_temp.mid(p_read) end, p_sort, p_picks, p_note, p_dwell,
    pg_temp.rk(p_key), pg_temp.corr()) as door
$function$;
-- The undo door for a decision, as Member m.
create function pg_temp.und(p_decision uuid, p_key integer default 1, p_member integer default 11,
  p_role integer default 1) returns text language sql as $function$
  select door.outcome || ':' || (door.undo_decision_id is not null)::text || ':' || door.was_replayed::text
  from private.undo_autonomous_sourcing_review_decision(pg_temp.tid(p_member), pg_temp.auth(p_member),
    pg_temp.tid(p_role * 100), p_decision, pg_temp.rk(p_key), pg_temp.corr()) as door
$function$;
-- The id of the original decision, and of the head, of result n.
create function pg_temp.od(p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select decision_row.id::text
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = %L and decision_row.supersedes_decision_id is null$q$, pg_temp.rid(p_n)))::uuid
$function$;
create function pg_temp.hd(p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select decision_row.id::text
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = %L and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id)$q$, pg_temp.rid(p_n)))::uuid
$function$;
-- The state of result n as status:head decision:rows:candidacy state:waiting.
create function pg_temp.view(p_n integer, p_role integer default 1) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select result_row.status
      || ':' || coalesce((select decision_row.decision from app.autonomous_sourcing_review_decisions as decision_row
        where decision_row.result_id = result_row.id and not exists (
          select 1 from app.autonomous_sourcing_review_decisions as later_row
          where later_row.supersedes_decision_id = decision_row.id)), '-')
      || ':' || (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions as decision_row
        where decision_row.result_id = result_row.id)::text
      || ':' || coalesce((select candidacy_row.current_pipeline_state::text from app.candidacies as candidacy_row
        where candidacy_row.role_id = result_row.role_id and candidacy_row.person_id = result_row.person_id), '-')
      || ':' || case when exists (select 1 from private.autonomous_sourcing_waiting_results(result_row.role_id, null) as waiting_row
        where waiting_row.result_id = result_row.id) then 'waiting' else 'gone' end
    from app.autonomous_sourcing_results as result_row where result_row.id = %L$q$, pg_temp.rid(p_n)))
$function$;
-- What nothing but a stored answer may change: decisions, candidacies, contact safety subjects,
-- state events, audit rows, outbox rows and idempotency records. Compensation estimate requests
-- are queued when a card becomes reviewable, never by a decision, so they are left out.
create function pg_temp.world() returns text language sql as $function$
  select pg_temp.q($q$select (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions)::text
    || ':' || (select pg_catalog.count(*) from app.candidacies)::text
    || ':' || (select pg_catalog.count(*) from app.contact_safety_subjects)::text
    || ':' || (select pg_catalog.count(*) from app.candidate_state_events)::text
    || ':' || (select pg_catalog.count(*) from app.audit_events)::text
    || ':' || (select pg_catalog.count(*) from app.outbox_events
      where event_type <> 'provena/candidate-compensation.estimate.requested.v1')::text
    || ':' || (select pg_catalog.count(*) from app.idempotency_records)::text$q$)
$function$;
-- The number of idempotency records the review doors stored.
create function pg_temp.keys() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.count(*)::text from app.idempotency_records
    where scope like 'autonomous_sourcing.review:%'$q$)
$function$;
-- The rows of result n's chain, oldest first, as kind>kind.
create function pg_temp.chain(p_n integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$with recursive chain_row as (
      select decision_row.id, decision_row.decision, 1 as position
      from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.result_id = %L and decision_row.supersedes_decision_id is null
      union all
      select next_row.id, next_row.decision, chain_row.position + 1
      from chain_row join app.autonomous_sourcing_review_decisions as next_row
        on next_row.supersedes_decision_id = chain_row.id)
    select pg_catalog.string_agg(chain_row.decision, '>' order by chain_row.position) from chain_row$q$, pg_temp.rid(p_n)))
$function$;
-- Moves the decisions of result n back in time by this many seconds, with the immutability trigger
-- lifted for one statement, so the window of the undo can be tried at its edge.
create function pg_temp.age(p_n integer, p_seconds integer) returns text language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.autonomous_sourcing_review_decisions disable trigger autonomous_sourcing_review_decisions_immutable;
  update app.autonomous_sourcing_review_decisions
  set decided_at = decided_at - pg_catalog.make_interval(secs => p_seconds)
  where result_id = pg_temp.rid(p_n);
  alter table app.autonomous_sourcing_review_decisions enable trigger autonomous_sourcing_review_decisions_immutable;
  execute pg_catalog.format('set local role %I', caller);
  return 'done';
end
$function$;
-- A willingness read of result n: settled and not enough data, skipped, or still reading.
create function pg_temp.mk_read(p_n integer, p_status text) returns void language plpgsql as $function$
begin
  if p_status = 'reading' then
    insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
      input_manifest_json, started_at)
    values (pg_temp.tid(7000 + p_n), 'autonomous_sourcing_move_read', 'ae000000-0000-4000-8000-000000000001',
      'openai', 'gpt-6-sol', 'processing', 'autonomous-sourcing-move-read:' || pg_temp.mid(p_n)::text || ':1',
      pg_catalog.jsonb_build_object('moveReadId', pg_temp.mid(p_n)::text), pg_catalog.now());
    insert into app.autonomous_sourcing_move_reads (id, role_id, cycle_id, result_id, judgement_id,
      status, facts_json, signals_as_of, prompt_version_id, ai_run_id, attempt_count, claim_token)
    select pg_temp.mid(p_n), result_row.role_id, result_row.first_cycle_id, result_row.id, pg_temp.jid(p_n),
      'reading', '[{"id": "t1", "kind": "employer_tenure_months", "months": 47}, {"id": "v1", "kind": "vesting_estimate", "stage": "cliff_passed", "estimate": true}, {"id": "o1", "kind": "openness_score", "score": 40, "scoredOn": "2026-11-30"}]'::jsonb,
      pg_catalog.date(pg_catalog.now()), 'ae000000-0000-4000-8000-000000000001', pg_temp.tid(7000 + p_n), 1,
      pg_temp.tid(7500 + p_n)
    from app.autonomous_sourcing_results as result_row where result_row.id = pg_temp.rid(p_n);
  elsif p_status = 'not_enough_data' then
    insert into app.autonomous_sourcing_move_reads (id, role_id, cycle_id, result_id, judgement_id,
      status, facts_json, signals_as_of, settled_at)
    select pg_temp.mid(p_n), result_row.role_id, result_row.first_cycle_id, result_row.id, pg_temp.jid(p_n),
      'not_enough_data',
      '[{"id": "t1", "kind": "employer_tenure_months", "months": 47}, {"id": "v1", "kind": "vesting_estimate", "stage": "cliff_passed", "estimate": true}]'::jsonb,
      pg_catalog.date(pg_catalog.now()), pg_catalog.now()
    from app.autonomous_sourcing_results as result_row where result_row.id = pg_temp.rid(p_n);
  else
    insert into app.autonomous_sourcing_move_reads (id, role_id, cycle_id, result_id, judgement_id,
      status, skip_reason, settled_at)
    select pg_temp.mid(p_n), result_row.role_id, result_row.first_cycle_id, result_row.id, pg_temp.jid(p_n),
      'skipped', 'budget_exhausted', pg_catalog.now()
    from app.autonomous_sourcing_results as result_row where result_row.id = pg_temp.rid(p_n);
  end if;
end
$function$;
-- A suppression of the person of result n for the company, and a candidacy for the person.
create function pg_temp.suppress(p_n integer) returns void language sql as $function$
  insert into app.company_suppressions (company_id, person_id, reason, source_type,
    created_by_actor_kind, created_by_member_id)
  values (pg_temp.tid(21), pg_temp.pe(p_n), 'client_dnc', 'review_fixture', 'member', pg_temp.tid(11))
$function$;
create function pg_temp.lift(p_n integer) returns void language sql as $function$
  update app.company_suppressions set is_active = false, revoked_at = pg_catalog.now(),
    revoked_by_member_id = pg_temp.tid(11)
  where person_id = pg_temp.pe(p_n)
$function$;
create function pg_temp.pipeline(p_n integer, p_role integer default 1) returns void language plpgsql as $function$
declare opened record;
begin
  select * into opened from private.open_candidacy(pg_temp.tid(p_role * 100), pg_temp.pe(p_n), 'system',
    null, null, null, null, 'one-click-fixture', null, pg_catalog.now(), null, null);
end
$function$;
grant execute on function pg_temp.dec(integer, text, text[], text, integer, integer, integer, text, integer, integer, uuid),
  pg_temp.und(uuid, integer, integer, integer), pg_temp.od(integer), pg_temp.hd(integer),
  pg_temp.view(integer, integer), pg_temp.world(), pg_temp.keys(), pg_temp.chain(integer),
  pg_temp.age(integer, integer), pg_temp.mk_read(integer, text), pg_temp.suppress(integer),
  pg_temp.lift(integer), pg_temp.pipeline(integer, integer) to public;

-- ---------------------------------------------------------------------------
-- The shared vectors, run through the SQL helpers exactly as the domain tests run them
-- ---------------------------------------------------------------------------

create temporary table vector_input (v jsonb not null) on commit drop;
grant select on vector_input to public;
insert into vector_input (v) values ($review_decision_vectors$
{
  "schemaVersion": 1,
  "undoWindow": [
    {
      "name": "one second inside the 24 hour window",
      "decidedAt": "2026-11-30T12:00:00Z",
      "undoHours": 24,
      "now": "2026-12-01T11:59:59Z",
      "expected": true
    },
    {
      "name": "exactly at the bound the window is closed",
      "decidedAt": "2026-11-30T12:00:00Z",
      "undoHours": 24,
      "now": "2026-12-01T12:00:00Z",
      "expected": false
    },
    {
      "name": "one second past the bound",
      "decidedAt": "2026-11-30T12:00:00Z",
      "undoHours": 24,
      "now": "2026-12-01T12:00:01Z",
      "expected": false
    },
    {
      "name": "the same instant as the decision",
      "decidedAt": "2026-11-30T12:00:00Z",
      "undoHours": 24,
      "now": "2026-11-30T12:00:00Z",
      "expected": true
    },
    {
      "name": "a one hour policy, inside",
      "decidedAt": "2026-11-30T12:00:00Z",
      "undoHours": 1,
      "now": "2026-11-30T12:59:59Z",
      "expected": true
    },
    {
      "name": "a one hour policy, at the bound",
      "decidedAt": "2026-11-30T12:00:00Z",
      "undoHours": 1,
      "now": "2026-11-30T13:00:00Z",
      "expected": false
    },
    {
      "name": "a 168 hour policy, inside the last second",
      "decidedAt": "2026-11-30T12:00:00Z",
      "undoHours": 168,
      "now": "2026-12-07T11:59:59Z",
      "expected": true
    },
    {
      "name": "a 168 hour policy, at the bound",
      "decidedAt": "2026-11-30T12:00:00Z",
      "undoHours": 168,
      "now": "2026-12-07T12:00:00Z",
      "expected": false
    },
    {
      "name": "a decision time in the future is still open",
      "decidedAt": "2026-12-01T12:00:00Z",
      "undoHours": 24,
      "now": "2026-11-30T12:00:00Z",
      "expected": true
    },
    {
      "name": "the window runs across a spring clock change on elapsed hours",
      "decidedAt": "2026-03-07T12:00:00Z",
      "undoHours": 24,
      "now": "2026-03-08T11:59:59Z",
      "expected": true
    }
  ],
  "answers": [
    { "decision": "approved", "expected": true },
    { "decision": "rejected", "expected": true },
    { "decision": "approval_undone", "expected": false },
    { "decision": "rejection_undone", "expected": false },
    { "decision": "approve", "expected": false },
    { "decision": "", "expected": false }
  ]
}
$review_decision_vectors$::jsonb);

select is((select pg_catalog.jsonb_array_length(v -> 'undoWindow') from vector_input), 10,
  'ten undo window vectors are carried');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from vector_input, pg_catalog.jsonb_array_elements(v -> 'undoWindow') as vec(entry)
  where private.autonomous_sourcing_review_undo_open((vec.entry ->> 'decidedAt')::timestamptz,
      (vec.entry ->> 'undoHours')::integer, (vec.entry ->> 'now')::timestamptz)
    is distinct from (vec.entry ->> 'expected')::boolean$q$), '0',
  'every undo window vector gives its answer, a bound that is exactly reached being shut');
select is(pg_temp.q($q$select pg_catalog.set_config('timezone', 'America/Chicago', true) || ':' || pg_catalog.count(*)::text
  from vector_input, pg_catalog.jsonb_array_elements(v -> 'undoWindow') as vec(entry)
  where private.autonomous_sourcing_review_undo_open((vec.entry ->> 'decidedAt')::timestamptz,
      (vec.entry ->> 'undoHours')::integer, (vec.entry ->> 'now')::timestamptz)
    is distinct from (vec.entry ->> 'expected')::boolean$q$), 'America/Chicago:0',
  'the window does not depend on the session time zone, across a clock change');
select is((select pg_catalog.jsonb_array_length(v -> 'answers') from vector_input), 6,
  'six answer vectors are carried');
select is(pg_temp.q($q$select pg_catalog.count(*)::text
  from vector_input, pg_catalog.jsonb_array_elements(v -> 'answers') as vec(entry)
  where private.autonomous_sourcing_review_decision_is_answer(vec.entry ->> 'decision')
    is distinct from (vec.entry ->> 'expected')::boolean$q$), '0',
  'every answer vector is an answer only for an approval or a rejection');
select is(pg_temp.q($q$select private.autonomous_sourcing_review_decision_is_answer(null)::text$q$), 'false',
  'no decision is no answer');

-- ---------------------------------------------------------------------------
-- The table: undo shape, chain guard and the checks the old doors rely on
-- ---------------------------------------------------------------------------

-- An insert of a decision row on result n, with the id and the parts a test varies.
create function pg_temp.raw(p_n integer, p_decision text, p_id integer default null,
  p_supersedes uuid default null, p_candidacy uuid default null, p_picks text[] default '{}'::text[],
  p_note text default null, p_dwell integer default null, p_read uuid default null,
  p_sort text default null) returns text language sql as $function$
  select pg_catalog.format($q$insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id,
      person_id, cycle_id, decision, quick_picks, note, judge_verdict, reject_sample, supersedes_decision_id,
      candidacy_id, decided_by_member_id, judgement_id, dwell_ms, move_read_id, queue_sort)
    values (%L, %L, %L, %L, %L, %L, %L, %L, 'maybe', false, %L, %L, %L, %L, %s, %L, %L)$q$,
    pg_temp.tid(coalesce(p_id, 8500 + p_n)), pg_temp.tid(100), pg_temp.rid(p_n), pg_temp.pe(p_n),
    pg_temp.tid(11), p_decision, p_picks, p_note, p_supersedes, p_candidacy, pg_temp.tid(11),
    pg_temp.jid(p_n), coalesce(p_dwell::text, 'null'), p_read, p_sort)
$function$;
-- The candidacy of the person of result n, as an id.
create function pg_temp.cand(p_n integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select candidacy_row.id::text from app.candidacies as candidacy_row
    where candidacy_row.person_id = %L$q$, pg_temp.pe(p_n)))::uuid
$function$;
-- A base decision on result n, id 8000 + n: an approval with the candidacy it needs, or a rejection.
create function pg_temp.base(p_n integer, p_kind text) returns void language plpgsql as $function$
declare opened record;
begin
  if p_kind = 'approved' then
    select * into opened from private.open_candidacy(pg_temp.tid(100), pg_temp.pe(p_n), 'system',
      null, null, null, null, 'one-click-fixture', null, pg_catalog.now(), null, null);
    execute pg_temp.raw(p_n, 'approved', 8000 + p_n, null, opened.candidacy_id);
  else
    execute pg_temp.raw(p_n, 'rejected', 8000 + p_n, null, null, array['wrong_level']);
  end if;
end
$function$;
grant execute on function pg_temp.raw(integer, text, integer, uuid, uuid, text[], text, integer, uuid, text),
  pg_temp.cand(integer), pg_temp.base(integer, text) to public;

select is(pg_temp.scene_owner($q$select pg_temp.base(1, 'approved'); select pg_temp.base(2, 'rejected')$q$, array[
    $q$select pg_temp.trap(pg_temp.raw(1, 'approval_undone', null, pg_temp.tid(8001), pg_temp.cand(1), array['great_fit']))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'approval_undone', null, pg_temp.tid(8001), pg_temp.cand(1), '{}', 'a note'))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'approval_undone', null, pg_temp.tid(8001), pg_temp.cand(1), '{}', null, 4200))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'rejection_undone', null, pg_temp.tid(8002), null, '{}', null, 4200))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'rejection_undone', null, pg_temp.tid(8002), null, '{}', null, null, null, 'fit'))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'rejection_undone', null, pg_temp.tid(8002), null, '{}', null, null, pg_temp.mid(2)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'rejection_undone', null, null))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'approval_undone', null, null, null))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'rejection_undone', null, pg_temp.tid(8002), pg_temp.cand(1)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'rejection_undone', null, pg_temp.tid(8002)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'approval_undone', null, pg_temp.tid(8001), pg_temp.cand(1)))$q$]),
  'autonomous_sourcing_review_decisions_picks_check | autonomous_sourcing_review_decisions_undo_shape_check | '
  || 'autonomous_sourcing_review_decisions_undo_shape_check | autonomous_sourcing_review_decisions_undo_shape_check | '
  || 'autonomous_sourcing_review_decisions_undo_shape_check | autonomous_sourcing_review_decisions_undo_shape_check | '
  || 'autonomous_sourcing_review_decisions_undo_shape_check | autonomous_sourcing_review_decisions_candidacy_check | '
  || 'autonomous_sourcing_review_decisions_candidacy_check | ok | ok',
  'an undo carries no pick, note, time, read or sort and supersedes a decision; an approval undone carries a candidacy and a rejection undone none; a clean undo is accepted');
select is(pg_temp.scene_owner($q$select pg_temp.base(1, 'approved'); select pg_temp.base(2, 'rejected')$q$, array[
    $q$select pg_temp.trap(pg_temp.raw(2, 'approval_undone', null, pg_temp.tid(8002), pg_temp.cand(1)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'rejection_undone', null, pg_temp.tid(8001)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'approval_undone', null, pg_temp.tid(8001), pg_temp.tid(4242)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'approval_undone', null, pg_temp.tid(8001), pg_temp.cand(1)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'rejection_undone', null, pg_temp.tid(8002)))$q$]),
  'autonomous_sourcing_review_decisions_chain_guard | autonomous_sourcing_review_decisions_chain_guard | '
  || 'autonomous_sourcing_review_decisions_chain_guard | ok | ok',
  'the chain guard refuses an approval undone that replaces a rejection, a rejection undone that replaces an approval and an approval undone with another candidacy');
select is(pg_temp.scene_owner($q$select pg_temp.base(1, 'approved');
    select pg_temp.x(pg_temp.raw(1, 'approval_undone', 8101, pg_temp.tid(8001), pg_temp.cand(1)));
    select pg_temp.base(2, 'rejected'); select pg_temp.pipeline(2);
    select pg_temp.x(pg_temp.raw(2, 'rejection_undone', 8102, pg_temp.tid(8002)))$q$, array[
    $q$select pg_temp.trap(pg_temp.raw(1, 'rejection_undone', 8103, pg_temp.tid(8101)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'approval_undone', 8103, pg_temp.tid(8101), pg_temp.cand(1)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'approved', 8103, pg_temp.tid(8101), pg_temp.tid(4242)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'approved', 8103, pg_temp.tid(8101), pg_temp.cand(1), array['great_fit']))$q$,
    $q$select pg_temp.trap(pg_temp.raw(1, 'rejected', 8103, pg_temp.tid(8101), null, array['location']))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'rejected', 8104, pg_temp.tid(8102), null, array['location']))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'approved', 8104, pg_temp.tid(8102), pg_temp.cand(2)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'approved', 8104, pg_temp.tid(8002), pg_temp.cand(2)))$q$]),
  'autonomous_sourcing_review_decisions_chain_guard | autonomous_sourcing_review_decisions_chain_guard | '
  || 'autonomous_sourcing_review_decisions_chain_guard | ok | ok | ok | ok | autonomous_sourcing_review_decisions_supersedes_key',
  'an undo cannot be undone, an approval after an undone approval names that candidacy, and an answer may follow an undo');
select is(pg_temp.scene_owner($q$select pg_temp.base(1, 'approved'); select pg_temp.base(2, 'rejected'); select pg_temp.pipeline(2)$q$, array[
    $q$select pg_temp.trap(pg_temp.raw(1, 'rejected', 8105, pg_temp.tid(8001), null, array['location']))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'approved', 8105, pg_temp.tid(8002), pg_temp.cand(2)))$q$,
    $q$select pg_temp.trap(pg_temp.raw(2, 'rejected', 8105, pg_temp.tid(8002), null, array['location']))$q$]),
  'ok | ok | ok',
  'a pair of answers is left to the doors, as before, so the fixtures of the earlier suites still insert');
select is(pg_temp.scene_owner($q$select pg_temp.base(1, 'approved'); select pg_temp.base(2, 'rejected')$q$, array[
    $q$select pg_temp.trap(pg_temp.raw(3, 'approved', null, null, null))$q$,
    $q$select pg_temp.trap(pg_temp.raw(3, 'rejected', null, null, null, '{}'))$q$,
    $q$select pg_temp.trap(pg_temp.raw(3, 'rejected', null, null, null, array['great_fit']))$q$,
    $q$select pg_temp.trap(pg_temp.raw(3, 'approved', null, null, pg_temp.cand(1), array['wrong_level']))$q$,
    $q$select pg_temp.trap(pg_temp.raw(3, 'unknown', null, null, null))$q$,
    $q$select pg_temp.trap(pg_temp.raw(3, 'rejected', null, null, null, array['location'], null, null, null, 'newest'))$q$,
    $q$select pg_temp.trap(pg_temp.raw(3, 'rejected', null, null, null, array['location'], null, null, null, 'willingness'))$q$,
    $q$select pg_temp.trap(pg_temp.raw(3, 'rejected', null, null, null, array['location'], null, 3600001))$q$]),
  'autonomous_sourcing_review_decisions_candidacy_check | autonomous_sourcing_review_decisions_reject_reason_check | '
  || 'autonomous_sourcing_review_decisions_picks_check | autonomous_sourcing_review_decisions_picks_check | '
  || 'autonomous_sourcing_review_decisions_decision_check | autonomous_sourcing_review_decisions_queue_sort_check | '
  || 'ok | autonomous_sourcing_review_decisions_dwell_check',
  'the checks the old doors rely on still refuse, and an answer may carry a queue sort');
-- ---------------------------------------------------------------------------
-- Decide: one action, what was on screen, and nothing sent
-- ---------------------------------------------------------------------------

-- The head decision of result n: kind, whether it names the judgement shown, the verdict, the time
-- spent, whether it names the read shown, the queue sort, the number of picks and the origin of its
-- candidacy.
create function pg_temp.detail(p_n integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select decision_row.decision
      || ':' || (decision_row.judgement_id = %L)::text
      || ':' || coalesce(decision_row.judge_verdict, '-')
      || ':' || coalesce(decision_row.dwell_ms::text, '-')
      || ':' || coalesce((decision_row.move_read_id = %L)::text, '-')
      || ':' || coalesce(decision_row.queue_sort, '-')
      || ':' || pg_catalog.cardinality(decision_row.quick_picks)::text
      || ':' || coalesce(candidacy_row.origin, '-')
    from app.autonomous_sourcing_review_decisions as decision_row
    left join app.candidacies as candidacy_row on candidacy_row.id = decision_row.candidacy_id
    where decision_row.id = %L$q$, pg_temp.jid(p_n), pg_temp.mid(p_n), pg_temp.hd(p_n)))
$function$;
-- A fingerprint of every cycle row, of the personas' counters among them.
create function pg_temp.cyc() returns text language sql as $function$
  select pg_temp.q($q$select pg_catalog.md5(pg_catalog.string_agg(pg_catalog.to_jsonb(cycle_row)::text, ','
    order by cycle_row.id)) from app.autonomous_sourcing_cycles as cycle_row$q$)
$function$;
create temporary table fingerprint (v text not null) on commit drop;
grant all on fingerprint to public;
insert into fingerprint select pg_temp.cyc();
grant execute on function pg_temp.detail(integer), pg_temp.cyc() to public;

select is(pg_temp.scene_web($q$select pg_temp.mk_read(1, 'not_enough_data')$q$, array[
    $q$select pg_temp.dec(1, 'approved', '{}', null, 1, 11, 1, 'willingness', 1, 4200)$q$],
  $q$select pg_temp.view(1) || ' ' || pg_temp.detail(1) || ' ' || pg_temp.world()
    || ' ' || (pg_temp.cyc() = (select v from fingerprint))::text$q$),
  'approved:true:true:false | approved:approved:1:cpl_approved:gone approved:true:maybe:4200:true:willingness:0:autonomous_sourcing 1:1:1:2:1:0:1 true',
  'an approval with no reason is one call: it records the judgement, verdict, time, read and sort shown, opens a Ready pool candidacy of origin autonomous_sourcing, writes one audit row and no outbox row, and touches no cycle counter');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(2, 'rejected', array['wrong_level'], null, 1, 11, 1, 'fit', null, null)$q$],
  $q$select pg_temp.view(2) || ' ' || pg_temp.detail(2) || ' ' || pg_temp.world()$q$),
  'rejected:true:false:false | rejected:rejected:1:-:gone rejected:true:maybe:-:-:fit:1:- 1:0:0:0:1:0:1',
  'a rejection with one listed reason is one call and opens no candidacy');
select is(pg_temp.scene_web($q$select pg_temp.mk_read(3, 'skipped')$q$, array[
    $q$select pg_temp.dec(3, 'approved', array['great_fit', 'strong_company'], 'Worked with them', 1, 11, 1, 'fit', 3)$q$],
  $q$select pg_temp.detail(3)$q$),
  'approved:true:true:false | approved:true:maybe:4200:true:fit:2:autonomous_sourcing',
  'an approval may carry its reasons, a note and a read the Member saw that was skipped');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(13, 'approved')$q$],
  $q$select pg_temp.view(13) || ' ' || pg_temp.detail(13)$q$),
  'approved:true:true:false | approved:approved:1:cpl_approved:gone approved:true:no:4200:-:-:0:autonomous_sourcing',
  'a person the judge turned away and a Member drew into the sample can be approved');

-- Reasons: a rejection needs exactly one, a note alone is not enough, other needs a note.
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(4, 'rejected', array['wrong_level', 'location'])$q$,
    $q$select pg_temp.dec(4, 'rejected', '{}')$q$,
    $q$select pg_temp.dec(4, 'rejected', '{}', 'Not for us')$q$,
    $q$select pg_temp.dec(4, 'rejected', array['other'])$q$,
    $q$select pg_temp.dec(4, 'rejected', array['other'], '   ')$q$,
    $q$select pg_temp.dec(4, 'rejected', array['great_fit'])$q$,
    $q$select pg_temp.dec(4, 'approved', array['wrong_level'])$q$,
    $q$select pg_temp.dec(4, 'approved', array['other'])$q$,
    $q$select pg_temp.dec(4, 'approved', array['great_fit', 'great_fit'])$q$,
    $q$select pg_temp.dec(4, 'rejected', array['wrong_level'], pg_catalog.repeat('x', 2001))$q$],
  $q$select pg_temp.world() || ' ' || pg_temp.keys()$q$),
  'reason_invalid:false:false:false | reason_required:false:false:false | reason_required:false:false:false | '
  || 'reason_required:false:false:false | reason_required:false:false:false | reason_invalid:false:false:false | '
  || 'reason_invalid:false:false:false | reason_required:false:false:false | reason_invalid:false:false:false | '
  || 'note_too_long:false:false:false | 0:0:0:0:0:0:0 0',
  'two picks are invalid, no pick or a note alone or other without a note needs a reason, a pick of the other side is invalid, and a refusal of a reason writes and stores nothing');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(4, 'rejected', array['other'], 'Moved to a rival', 1)$q$,
    $q$select pg_temp.dec(5, 'rejected', array['company_too_strong'], null, 2)$q$,
    $q$select pg_temp.dec(6, 'approved', array['other'], 'Spoke to them last year', 3)$q$,
    $q$select pg_temp.dec(7, 'rejected', array['wrong_level'], pg_catalog.repeat('x', 2000), 4)$q$],
  $q$select pg_temp.world()$q$),
  'rejected:true:false:false | rejected:true:false:false | approved:true:true:false | rejected:true:false:false | 4:1:1:2:4:0:4',
  'other with a note, the company too strong, an approval with other and a note and a note of the full length are decisions');

-- Refusals that are answers: the card leaves the queue and the key keeps the answer.
select is(pg_temp.scene_web($q$select pg_temp.suppress(16)$q$, array[
    $q$select pg_temp.dec(16, 'approved')$q$,
    $q$select pg_temp.x('select pg_temp.lift(16)')$q$,
    $q$select pg_temp.dec(16, 'approved')$q$,
    $q$select pg_temp.dec(16, 'approved', '{}', null, 2)$q$],
  $q$select pg_temp.world()$q$),
  'suppressed:false:false:false | done | suppressed:false:false:true | approved:true:true:false | 1:1:1:2:1:0:2',
  'a person who is on the do-not-contact list is refused and nothing is written; a repeat of the key returns that answer even after the suppression is lifted, and a new key decides');
select is(pg_temp.scene_web($q$select pg_temp.suppress(16)$q$, array[
    $q$select pg_temp.dec(16, 'approved')$q$],
  $q$select pg_temp.view(16) || ' ' || pg_temp.world() || ' ' || (select pg_catalog.count(*) from app.contact_safety_subjects where subject_key = pg_temp.pe(16)::text)$q$),
  'suppressed:false:false:false | queued:-:0:-:gone 0:0:0:0:0:0:1 0',
  'a suppressed person leaves the queue, no contact safety subject stays behind and no decision or candidacy exists');
select is(pg_temp.scene_web($q$select pg_temp.pipeline(17)$q$, array[
    $q$select pg_temp.dec(17, 'approved')$q$,
    $q$select pg_temp.dec(17, 'rejected', array['location'], null, 2)$q$],
  $q$select pg_temp.world()$q$),
  'already_in_pipeline:false:false:false | rejected:true:false:false | 1:1:0:1:1:0:2',
  'a person already in the pipeline is refused an approval with nothing written and can still be rejected');
select is(pg_temp.scene_web($q$insert into app.autonomous_sourcing_exclusions (role_id, kind, origin, display_name,
    name_key, domain, created_by_member_id) values (pg_temp.tid(100), 'member_added', 'member',
    'Fixture Company 5', 'fixture company 5', 'fixture-5.example.test', pg_temp.tid(11))$q$, array[
    $q$select pg_temp.dec(14, 'approved')$q$,
    $q$select pg_temp.dec(15, 'approved', '{}', null, 2)$q$,
    $q$select pg_temp.dec(14, 'rejected', array['location'], null, 3)$q$],
  $q$select pg_temp.world()$q$),
  'employer_excluded:false:false:false | employer_excluded:false:false:false | rejected:true:false:false | 1:0:0:0:1:0:3',
  'a company the Role excludes and an employer above the client refuse an approval, and a rejection is not refused');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(4, 'approved')$q$,
    $q$select pg_temp.dec(4, 'rejected', array['location'], null, 2, 12)$q$,
    $q$select pg_temp.dec(4, 'approved', '{}', null, 3, 12)$q$,
    $q$select pg_temp.dec(4, 'rejected', array['location'], null, 2, 12)$q$],
  $q$select pg_temp.chain(4) || ' ' || pg_temp.keys()$q$),
  'approved:true:true:false | already_decided:true:false:false | already_decided:true:false:false | already_decided:true:false:true | approved 3',
  'a card another Member decided is refused with the decision id, whichever way the second Member decides, and the refusal is stored');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(18, 'approved')$q$,
    $q$select pg_temp.dec(18, 'rejected', array['location'], null, 2)$q$],
  $q$select pg_temp.world()$q$),
  'not_reviewable:false:false:false | not_reviewable:false:false:false | 0:0:0:0:0:0:2',
  'a card the judge turned away and nobody drew is not reviewable');
select is(pg_temp.scene_web($q$select pg_temp.mk_read(7, 'reading'); select pg_temp.mk_read(8, 'skipped');
    select pg_temp.mk_read(9, 'skipped')$q$, array[
    $q$select pg_temp.dec(5, 'approved', '{}', null, 1, 11, 1, null, null, 4200, pg_temp.tid(4242))$q$,
    $q$select pg_temp.dec(7, 'approved', '{}', null, 2, 11, 1, 'fit', 7)$q$,
    $q$select pg_temp.dec(6, 'approved', '{}', null, 3, 11, 1, 'fit', 8)$q$,
    $q$select pg_temp.dec(9, 'approved', '{}', null, 4, 11, 1, 'willingness', 9)$q$],
  $q$select pg_temp.world()$q$),
  'stale_card:false:false:false | stale_card:false:false:false | stale_card:false:false:false | approved:true:true:false | 1:1:1:2:1:0:4',
  'a judgement that is not the newest, a read that is still being made and a read of another result make the card stale, and a settled read of the card is accepted');
select is(pg_temp.scene_web(null, array[
    $q$select door.outcome || ':' || (door.decision_id is not null)::text
      from private.approve_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(100),
        pg_temp.rid(4), null, '{}', null, 4200, pg_temp.rk(1), pg_temp.corr()) as door$q$,
    $q$select pg_temp.dec(4, 'approved', '{}', null, 1)$q$,
    $q$select door.outcome from private.reject_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.rid(5), array['location'], null, 4200, pg_temp.rk(2), pg_temp.corr()) as door$q$,
    $q$select pg_temp.dec(5, 'rejected', array['location'], null, 2)$q$,
    $q$select pg_temp.dec(6, 'rejected', array['location'], null, 3)$q$,
    $q$select door.outcome from private.reject_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.rid(6), array['location'], null, 4200, pg_temp.rk(3), pg_temp.corr()) as door$q$],
  null),
  'approved:true | idempotency_conflict:false:false:false | rejected | idempotency_conflict:false:false:false | rejected:true:false:false | idempotency_conflict',
  'a key used by a Beta door cannot serve this door and the reverse');

-- Modes, errors and the Beta Role.
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(21, 'approved', '{}', null, 1, 11, 2)$q$,
    $q$select pg_temp.dec(21, 'rejected', array['location'], null, 2, 11, 2)$q$,
    $q$select pg_temp.dec(1, 'approved', '{}', null, 3, 13)$q$,
    $q$select pg_temp.dec(1, 'approved', '{}', null, 4, 11, 9)$q$,
    $q$select pg_temp.dec(99, 'approved', '{}', null, 5)$q$,
    $q$select pg_temp.dec(21, 'approved', '{}', null, 6)$q$,
    $q$select door.outcome from private.decide_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(12),
        pg_temp.tid(100), pg_temp.rid(1), 'approved', pg_temp.jid(1), null, null, '{}', null, 4200,
        pg_temp.rk(7), pg_temp.corr()) as door$q$],
  $q$select pg_temp.world()$q$),
  'mode_mismatch:false:false:false | mode_mismatch:false:false:false | actor_forbidden:false:false:false | '
  || 'not_found:false:false:false | not_found:false:false:false | not_found:false:false:false | actor_forbidden | 0:0:0:0:0:0:0',
  'a Beta Role is a mode mismatch, a revoked or mismatched actor is forbidden, an unknown Role, result or a result of another Role is not found, and none of it writes');
select is(pg_temp.scene_web($q$update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = pg_temp.tid(100)$q$, array[
    $q$select pg_temp.dec(1, 'approved')$q$],
  $q$select pg_temp.world()$q$),
  'role_inactive:false:false:false | 0:0:0:0:0:0:0',
  'an archived Role is inactive');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(1, 'approved', '{}', null, 1, 11, 1, 'newest')$q$,
    $q$select pg_temp.dec(1, 'approved', '{}', null, 1, 11, 1, null, null, 3600001)$q$,
    $q$select pg_temp.dec(1, 'approved', '{}', null, 1, 11, 1, null, null, -1)$q$,
    $q$select pg_temp.dec(1, 'approval_undone')$q$,
    $q$select pg_temp.dec(1, 'approve')$q$,
    $q$select door.outcome from private.decide_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.rid(1), 'approved', pg_temp.jid(1), null, null, '{}', null, 4200,
        null, pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.decide_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.rid(1), 'approved', pg_temp.jid(1), null, null, null, null, 4200,
        pg_temp.rk(1), pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.decide_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.rid(1), 'approved', null, null, null, '{}', null, 4200,
        pg_temp.rk(1), pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.decide_autonomous_sourcing_result(null, null, null, null, null, null,
        null, null, null, null, null, null, null) as door$q$],
  $q$select pg_temp.world()$q$),
  'invalid_request:false:false:false | invalid_request:false:false:false | invalid_request:false:false:false | '
  || 'invalid_request:false:false:false | invalid_request:false:false:false | invalid_request | invalid_request | '
  || 'invalid_request | actor_forbidden | 0:0:0:0:0:0:0',
  'a sort, a time, a decision kind, a key or a judgement the door cannot read is an invalid request that writes nothing');

-- Idempotency: the first outcome returns, a changed request conflicts.
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(1, 'approved')$q$,
    $q$select pg_temp.dec(1, 'approved')$q$,
    $q$select pg_temp.dec(1, 'approved', array['great_fit'])$q$,
    $q$select pg_temp.dec(2, 'approved', '{}', null, 2)$q$,
    $q$select pg_temp.dec(2, 'rejected', array['location'], null, 3, 12)$q$,
    $q$select pg_temp.dec(2, 'rejected', array['location'], null, 3, 12)$q$,
    $q$select pg_temp.dec(2, 'rejected', array['wrong_level'], null, 3, 12)$q$],
  $q$select pg_temp.world()$q$),
  'approved:true:true:false | approved:true:true:true | idempotency_conflict:false:false:false | '
  || 'approved:true:true:false | already_decided:true:false:false | already_decided:true:false:true | '
  || 'idempotency_conflict:false:false:false | 2:2:2:4:2:0:3',
  'a repeat of a request returns its first outcome, a refusal included, and a changed request under the same key conflicts');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(1, 'approved', '{}', null, 1)$q$,
    $q$select pg_temp.dec(1, 'approved', '{}', null, 1, 12)$q$],
  $q$select pg_temp.keys()$q$),
  'approved:true:true:false | already_decided:true:false:false | 2',
  'the key is scoped to the Member, so Member B''s same key is a request of its own');
-- ---------------------------------------------------------------------------
-- Undo: a new row that supersedes, the card back in the queue, and the candidacy closed legally
-- ---------------------------------------------------------------------------

-- The newest state event of the candidacy of result n: its source, its reason and whether the source
-- is the head decision of the result.
create function pg_temp.last_event(p_n integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select event_row.from_state::text || '>' || event_row.to_state::text
      || ':' || event_row.source_type || ':' || coalesce(event_row.reason, '-')
      || ':' || (event_row.source_id = %L)::text || ':' || event_row.sequence_number::text
    from app.candidacies as candidacy_row
    join app.candidate_state_events as event_row on event_row.id = candidacy_row.current_state_event_id
    where candidacy_row.person_id = %L$q$, pg_temp.hd(p_n), pg_temp.pe(p_n)))
$function$;
-- The distinct candidacies the chain of result n names.
create function pg_temp.cands(p_n integer) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format($q$select pg_catalog.count(distinct decision_row.candidacy_id)::text
    || '/' || (select pg_catalog.count(*) from app.candidacies as candidacy_row where candidacy_row.person_id = %L)::text
    from app.autonomous_sourcing_review_decisions as decision_row where decision_row.result_id = %L$q$,
    pg_temp.pe(p_n), pg_temp.rid(p_n)))
$function$;
grant execute on function pg_temp.last_event(integer), pg_temp.cands(integer) to public;

select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(2, 'rejected', array['wrong_level'])$q$,
    $q$select pg_temp.und(pg_temp.od(2), 2)$q$],
  $q$select pg_temp.view(2) || ' ' || pg_temp.chain(2) || ' ' || pg_temp.world()$q$),
  'rejected:true:false:false | undone:true:false | queued:rejection_undone:2:-:waiting rejected>rejection_undone 2:0:0:0:2:0:2',
  'undoing a rejection writes a rejection_undone row that supersedes it and the card waits again');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(13, 'rejected', array['wrong_level'])$q$,
    $q$select pg_temp.und(pg_temp.od(13), 2)$q$],
  $q$select pg_temp.view(13)$q$),
  'rejected:true:false:false | undone:true:false | hidden:rejection_undone:2:-:waiting',
  'a drawn judge no that was rejected and undone is hidden and waits again');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(3, 'approved')$q$,
    $q$select pg_temp.und(pg_temp.od(3), 2)$q$],
  $q$select pg_temp.view(3) || ' ' || pg_temp.chain(3) || ' ' || pg_temp.last_event(3) || ' ' || pg_temp.cands(3)
    || ' ' || pg_temp.world()$q$),
  'approved:true:true:false | undone:true:false | queued:approval_undone:2:cpl_rejected:waiting approved>approval_undone '
  || 'cpl_approved>cpl_rejected:autonomous_sourcing_review_decision:autonomous_sourcing_review_undone:true:3 1/1 2:1:1:3:2:0:2',
  'undoing an approval closes the candidacy through a legal state change that names the undo row and the reason, nothing else is written and the card waits again despite the closed candidacy');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(3, 'approved', '{}', null, 1, 11, 1, 'fit')$q$,
    $q$select pg_temp.und(pg_temp.od(3), 2)$q$,
    $q$select pg_temp.dec(3, 'approved', '{}', null, 3, 11, 1, 'willingness')$q$],
  $q$select pg_temp.view(3) || ' ' || pg_temp.chain(3) || ' ' || pg_temp.last_event(3) || ' ' || pg_temp.cands(3)
    || ' ' || pg_temp.detail(3)$q$),
  'approved:true:true:false | undone:true:false | approved:true:true:false | approved:approved:3:cpl_approved:gone '
  || 'approved>approval_undone>approved cpl_rejected>cpl_approved:autonomous_sourcing_review_decision:-:true:4 1/1 '
  || 'approved:true:maybe:4200:-:willingness:0:autonomous_sourcing',
  'a second approval after an undone approval reopens the same candidacy and records its own screen');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(3, 'approved')$q$,
    $q$select pg_temp.und(pg_temp.od(3), 2)$q$,
    $q$select pg_temp.dec(3, 'approved', '{}', null, 3)$q$,
    $q$select pg_temp.und(pg_temp.hd(3), 4)$q$],
  $q$select pg_temp.view(3) || ' ' || pg_temp.chain(3) || ' ' || pg_temp.last_event(3) || ' ' || pg_temp.cands(3)$q$),
  'approved:true:true:false | undone:true:false | approved:true:true:false | undone:true:false | queued:approval_undone:4:cpl_rejected:waiting '
  || 'approved>approval_undone>approved>approval_undone cpl_approved>cpl_rejected:autonomous_sourcing_review_decision:autonomous_sourcing_review_undone:true:5 1/1',
  'an approval can be undone again after it was reopened');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(3, 'approved')$q$,
    $q$select pg_temp.und(pg_temp.od(3), 2)$q$,
    $q$select pg_temp.dec(3, 'rejected', array['location'], null, 3)$q$],
  $q$select pg_temp.view(3) || ' ' || pg_temp.chain(3) || ' ' || pg_temp.cands(3)$q$),
  'approved:true:true:false | undone:true:false | rejected:true:false:false | rejected:rejected:3:cpl_rejected:gone '
  || 'approved>approval_undone>rejected 1/1',
  'a rejection may follow an undone approval and the candidacy stays closed');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(2, 'rejected', array['wrong_level'])$q$,
    $q$select pg_temp.und(pg_temp.od(2), 2)$q$,
    $q$select pg_temp.dec(2, 'approved', '{}', null, 3)$q$],
  $q$select pg_temp.view(2) || ' ' || pg_temp.chain(2) || ' ' || pg_temp.cands(2)$q$),
  'rejected:true:false:false | undone:true:false | approved:true:true:false | approved:approved:3:cpl_approved:gone '
  || 'rejected>rejection_undone>approved 1/1',
  'a rejection that was undone can be approved and opens a candidacy');

-- Refusals of an undo.
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(4, 'approved')$q$,
    $q$select pg_temp.und(pg_temp.od(4), 2, 12)$q$,
    $q$select pg_temp.und(pg_temp.od(4), 2, 12)$q$,
    $q$select pg_temp.und(pg_temp.od(4), 3, 13)$q$],
  $q$select pg_temp.view(4) || ' ' || pg_temp.world()$q$),
  'approved:true:true:false | not_decider:false:false | not_decider:false:true | actor_forbidden:false:false | '
  || 'approved:approved:1:cpl_approved:gone 1:1:1:2:1:0:2',
  'only the Member who decided can take a decision back, the refusal is kept under the key and a revoked Member is forbidden');
select is(pg_temp.scene_web($q$select 1$q$, array[
    $q$select pg_temp.dec(5, 'approved')$q$,
    $q$select pg_temp.age(5, 86400)$q$,
    $q$select pg_temp.und(pg_temp.od(5), 2)$q$,
    $q$select pg_temp.dec(6, 'rejected', array['location'], null, 3)$q$,
    $q$select pg_temp.age(6, 86399)$q$,
    $q$select pg_temp.und(pg_temp.od(6), 4)$q$],
  $q$select pg_temp.view(5) || ' ' || pg_temp.view(6)$q$),
  'approved:true:true:false | done | undo_window_closed:false:false | rejected:true:false:false | done | undone:true:false | '
  || 'approved:approved:1:cpl_approved:gone queued:rejection_undone:2:-:waiting',
  'a decision can be undone up to the second before the policy window of 24 hours closes and not at the bound');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(7, 'approved')$q$,
    $q$select pg_temp.und(pg_temp.od(7), 2)$q$,
    $q$select pg_temp.und(pg_temp.od(7), 3)$q$,
    $q$select pg_temp.und(pg_temp.od(7), 2)$q$,
    $q$select pg_temp.und(pg_temp.hd(7), 4)$q$,
    $q$select pg_temp.und(pg_temp.od(7), 2, 12)$q$],
  $q$select pg_temp.chain(7) || ' ' || pg_temp.world()$q$),
  'approved:true:true:false | undone:true:false | superseded:false:false | undone:true:true | not_undoable:false:false | '
  || 'superseded:false:false | approved>approval_undone 2:1:1:3:2:0:5',
  'a decision already undone is superseded, the undo of an undo is not undoable, the first outcome of a key returns and a key is a request of its own for each Member');
select is(pg_temp.scene_web($q$insert into app.campaigns (id, company_id, role_id, created_by_member_id)
      values (pg_temp.tid(9001), pg_temp.tid(21), pg_temp.tid(100), pg_temp.tid(11));
    insert into app.campaign_versions (id, campaign_id, company_id, version_number, schema_version,
      created_by_member_id, origin, content_hash)
      values (pg_temp.tid(9002), pg_temp.tid(9001), pg_temp.tid(21), 1, 1, pg_temp.tid(11), 'cpl_edited',
        pg_catalog.repeat('a', 64));
    insert into app.campaign_steps (campaign_version_id, position, day_offset, subject_template,
      body_template, template_variables_json)
      values (pg_temp.tid(9002), 1, 0, 'Synthetic subject', '<p>Synthetic copy.</p>', '[]'),
        (pg_temp.tid(9002), 2, 3, null, '<p>Synthetic copy.</p>', '[]');
    update app.campaigns set current_version_id = pg_temp.tid(9002), client_reviewed_version_id = pg_temp.tid(9002),
      client_reviewed_by_member_id = pg_temp.tid(11), client_reviewed_at = pg_catalog.now()
      where id = pg_temp.tid(9001)$q$, array[
    $q$select pg_temp.dec(8, 'approved')$q$,
    $q$select door.outcome || ':' || door.published_count::text
      from private.publish_campaign_members(pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(100),
        array[pg_temp.cand(8)], 'oc-publish-1', pg_temp.corr()) as door$q$,
    $q$select pg_temp.und(pg_temp.od(8), 2)$q$],
  $q$select pg_temp.view(8) || ' ' || pg_temp.chain(8)$q$),
  'approved:true:true:false | published:1 | candidate_published:false:false | approved:approved:1:published:gone approved',
  'an approval that was published cannot be undone and nothing about it changes');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(9, 'approved')$q$,
    $q$select pg_temp.x(pg_catalog.format($c$insert into app.message_drafts (kind, company_id, role_id, candidacy_id,
        channel, body_text, created_by_actor_kind, created_by_member_id)
      values ('client_chase', %L, %L, %L, 'email', 'A synthetic draft.', 'member', %L)$c$,
      pg_temp.tid(21), pg_temp.tid(100), pg_temp.cand(9), pg_temp.tid(11)))$q$,
    $q$select pg_temp.und(pg_temp.od(9), 2)$q$],
  $q$select pg_temp.view(9) || ' ' || pg_temp.chain(9)$q$),
  'approved:true:true:false | done | outreach_started:false:false | approved:approved:1:cpl_approved:gone approved',
  'an approval with a draft on its candidacy cannot be undone');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(10, 'approved')$q$,
    $q$select pg_temp.x(pg_catalog.format($c$update app.candidacies set current_state_event_id = (
        select event_row.id from app.candidate_state_events as event_row
        where event_row.candidacy_id = %L and event_row.sequence_number = 1) where id = %L$c$,
      pg_temp.cand(10), pg_temp.cand(10)))$q$,
    $q$select pg_temp.und(pg_temp.od(10), 2)$q$],
  $q$select pg_temp.chain(10)$q$),
  'approved:true:true:false | done | state_conflict:false:false | approved',
  'an approval whose candidacy newest state event is not its own is refused as a state conflict');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.und(pg_temp.tid(4242), 1, 11, 2)$q$,
    $q$select pg_temp.und(pg_temp.tid(4242), 2)$q$,
    $q$select pg_temp.und(null, 3)$q$,
    $q$select pg_temp.und(pg_temp.tid(4242), 4, 13)$q$,
    $q$select pg_temp.und(pg_temp.tid(4242), 5, 11, 9)$q$,
    $q$select door.outcome from private.undo_autonomous_sourcing_review_decision(pg_temp.tid(11), pg_temp.auth(12),
        pg_temp.tid(100), pg_temp.tid(4242), pg_temp.rk(6), pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.undo_autonomous_sourcing_review_decision(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.tid(4242), null, pg_temp.corr()) as door$q$],
  $q$select pg_temp.world()$q$),
  'mode_mismatch:false:false | not_found:false:false | invalid_request:false:false | actor_forbidden:false:false | '
  || 'not_found:false:false | actor_forbidden | invalid_request | 0:0:0:0:0:0:0',
  'an undo on a Beta Role is a mode mismatch, an unknown decision or Role is not found, and errors write nothing');
select is(pg_temp.scene_web($q$update app.roles set status = 'archived', archived_at = pg_catalog.now() where id = pg_temp.tid(100)$q$, array[
    $q$select pg_temp.und(pg_temp.tid(4242))$q$],
  null),
  'role_inactive:false:false', 'an undo on an archived Role is refused');
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(11, 'approved')$q$,
    $q$select pg_temp.dec(12, 'rejected', array['location'], null, 2)$q$,
    $q$select pg_temp.und(pg_temp.od(12), 3)$q$,
    $q$select pg_temp.und(pg_temp.od(11), 3)$q$],
  $q$select pg_temp.world()$q$),
  'approved:true:true:false | rejected:true:false:false | undone:true:false | idempotency_conflict:false:false | 3:1:1:2:3:0:3',
  'the key of an undo is scoped like the key of a decision, so a key that undid one decision conflicts for another');

-- The pipeline's switch guard.
select is(pg_temp.scene_owner(null, array[
    $q$select pg_temp.dec(1, 'approved')$q$,
    $q$select outcome from private.transition_candidate(pg_temp.cand(1), 'cpl_rejected', 'member', pg_temp.tid(11),
        null, null, null, 'autonomous_sourcing_review_decision', pg_temp.od(1), 'a reason', null, pg_catalog.now(),
        null, null, '{}'::jsonb)$q$,
    $q$select outcome from private.transition_candidate(pg_temp.cand(1), 'cpl_rejected', 'member', pg_temp.tid(11),
        null, null, null, 'autonomous_sourcing_review_decision', pg_temp.tid(4242), 'a reason', null, pg_catalog.now(),
        null, null, '{}'::jsonb)$q$,
    $q$select outcome from private.transition_candidate(pg_temp.cand(1), 'cpl_rejected', 'member', pg_temp.tid(11),
        null, null, null, 'review_action', pg_temp.tid(4242), 'a reason', null, pg_catalog.now(),
        null, null, '{}'::jsonb)$q$,
    $q$select outcome from private.transition_candidate(pg_temp.cand(1), 'cpl_rejected', 'member', pg_temp.tid(11),
        null, null, null, 'a-free-form-source', null, 'a reason', null, pg_catalog.now(),
        null, null, '{}'::jsonb)$q$,
    $q$select outcome from private.transition_candidate(pg_temp.cand(1), 'cpl_rejected', 'member', pg_temp.tid(11),
        null, null, null, 'review_action', null, 'a reason', null, pg_catalog.now(),
        null, null, '{}'::jsonb)$q$],
  $q$select pg_temp.view(1)$q$),
  'approved:true:true:false | source_conflict | source_conflict | source_conflict | source_conflict | source_conflict | '
  || 'approved:approved:1:cpl_approved:gone',
  'the pipeline refuses a switch to rejected that names an approval that replaces nothing, an unknown decision, an unknown review action or a free-form source');
select is(pg_temp.scene_owner(null, array[
    $q$select pg_temp.dec(1, 'approved')$q$,
    $q$select pg_temp.und(pg_temp.od(1), 2)$q$,
    $q$select outcome from private.transition_candidate(pg_temp.cand(1), 'cpl_approved', 'member', pg_temp.tid(11),
        null, null, null, 'autonomous_sourcing_review_decision', pg_temp.hd(1), null, null, pg_catalog.now(),
        null, null, '{}'::jsonb)$q$,
    $q$select private.autonomous_sourcing_candidacy_switch_source_valid(pg_temp.cand(1), 'cpl_approved',
        'autonomous_sourcing_review_decision', pg_temp.hd(1))::text$q$,
    $q$select private.autonomous_sourcing_candidacy_switch_source_valid(pg_temp.cand(1), 'cpl_rejected',
        'autonomous_sourcing_review_decision', pg_temp.hd(1))::text$q$,
    $q$select private.autonomous_sourcing_candidacy_switch_source_valid(pg_temp.cand(1), 'cpl_rejected',
        'autonomous_sourcing_review_decision', null)::text$q$],
  null),
  'approved:true:true:false | undone:true:false | source_conflict | false | true | false',
  'the undo row opens the way to cpl_rejected and only to it: an approval with no decision after it is not the source of a reopening');

-- The Beta doors on a card that was decided and undone, and on a Beta Role.
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(3, 'approved')$q$,
    $q$select pg_temp.und(pg_temp.od(3), 2)$q$,
    $q$select door.outcome from private.approve_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.rid(3), null, '{}', null, 4200, pg_temp.rk(8), pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.approve_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.rid(3), pg_temp.hd(3), '{}', null, 4200, pg_temp.rk(9), pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.reject_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(100), pg_temp.rid(3), array['location'], null, 4200, pg_temp.rk(10), pg_temp.corr()) as door$q$],
  $q$select pg_temp.chain(3)$q$),
  'approved:true:true:false | undone:true:false | state_conflict | not_reviewable | already_decided | approved>approval_undone',
  'the Beta doors refuse a card whose chain ends in an undo, and write nothing');
select is(pg_temp.scene_web(null, array[
    $q$select door.outcome from private.approve_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(200), pg_temp.rid(21), null, array['great_fit'], null, 4200, pg_temp.rk(1), pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.reject_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(200), pg_temp.rid(22), array['location'], null, 4200, pg_temp.rk(2), pg_temp.corr()) as door$q$,
    $q$select door.outcome from private.approve_autonomous_sourcing_result(pg_temp.tid(11), pg_temp.auth(11),
        pg_temp.tid(200), pg_temp.rid(22), pg_temp.hd(22), array['great_fit'], null, 4200, pg_temp.rk(3), pg_temp.corr()) as door$q$],
  $q$select pg_temp.chain(21) || ' ' || pg_temp.chain(22)$q$),
  'approved | rejected | approved | approved rejected>approved',
  'the Beta doors approve, reject and change a mind on a Beta Role exactly as before');

-- The Beta queue read still lists the undo, which the Beta parser drops; the web door's own read of
-- a persona Role is not asked here.
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.dec(3, 'approved')$q$,
    $q$select pg_temp.und(pg_temp.od(3), 2)$q$,
    $q$select pg_temp.dec(4, 'rejected', array['location'], null, 3)$q$,
    $q$select (select pg_catalog.string_agg(decided.entry ->> 'decision' || '/' || (decided.entry ->> 'canApprove'),
        ',' order by decided.entry ->> 'decision')
      from private.load_autonomous_sourcing_review_queue_v4(pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(100)) as loaded,
        pg_catalog.jsonb_array_elements(loaded.decided_json) as decided(entry))$q$],
  null),
  'approved:true:true:false | undone:true:false | rejected:true:false:false | approval_undone/false,rejected/true',
  'the Beta queue read lists the undo as a decision of its own, which the Beta parser leaves out');

-- A reopened approval publishes like any other, and an undone one does not.
select is(pg_temp.scene_web($q$insert into app.campaigns (id, company_id, role_id, created_by_member_id)
      values (pg_temp.tid(9001), pg_temp.tid(21), pg_temp.tid(100), pg_temp.tid(11));
    insert into app.campaign_versions (id, campaign_id, company_id, version_number, schema_version,
      created_by_member_id, origin, content_hash)
      values (pg_temp.tid(9002), pg_temp.tid(9001), pg_temp.tid(21), 1, 1, pg_temp.tid(11), 'cpl_edited',
        pg_catalog.repeat('a', 64));
    insert into app.campaign_steps (campaign_version_id, position, day_offset, subject_template,
      body_template, template_variables_json)
      values (pg_temp.tid(9002), 1, 0, 'Synthetic subject', '<p>Synthetic copy.</p>', '[]'),
        (pg_temp.tid(9002), 2, 3, null, '<p>Synthetic copy.</p>', '[]');
    update app.campaigns set current_version_id = pg_temp.tid(9002), client_reviewed_version_id = pg_temp.tid(9002),
      client_reviewed_by_member_id = pg_temp.tid(11), client_reviewed_at = pg_catalog.now()
      where id = pg_temp.tid(9001)$q$, array[
    $q$select pg_temp.dec(8, 'approved')$q$,
    $q$select pg_temp.und(pg_temp.od(8), 2)$q$,
    $q$select door.outcome || ':' || door.published_count::text || ':' || (door.excluded_json -> 'excluded' -> 0 ->> 'reason')
      from private.publish_campaign_members(pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(100),
        array[pg_temp.cand(8)], 'oc-publish-1', pg_temp.corr()) as door$q$,
    $q$select pg_temp.dec(8, 'approved', '{}', null, 3)$q$,
    $q$select door.outcome || ':' || door.published_count::text
      from private.publish_campaign_members(pg_temp.tid(11), pg_temp.auth(11), pg_temp.tid(100),
        array[pg_temp.cand(8)], 'oc-publish-2', pg_temp.corr()) as door$q$],
  $q$select pg_temp.view(8) || ' ' || pg_temp.chain(8)$q$),
  'approved:true:true:false | undone:true:false | nothing_published:0:not_in_ready_pool | approved:true:true:false | published:1 | '
  || 'approved:approved:3:published:gone approved>approval_undone>approved',
  'the publish door leaves an undone approval out of the Ready pool and publishes the reopened one');
-- ---------------------------------------------------------------------------
-- Readers: an undo head is no decision, and an answer counts once
-- ---------------------------------------------------------------------------

-- Everything that counts the decisions of Role 3 and its cycle, as one text: the review counts
-- (queued, waiting, decided, decided without the sample, approved without it), the answers since the
-- cycle, the answers newer than the lessons, the company stats, the metric rows (with a decision,
-- approved, with an original decision), the replay's eligible answers and the decided share.
create function pg_temp.rd() returns text language sql as $function$
  select pg_temp.q($q$select
    (select counts_row.queued_count::text || '.' || counts_row.waiting_count::text || '.' || counts_row.decided_count::text
      || '.' || counts_row.decided_non_sample::text || '.' || counts_row.approved_non_sample::text
      from private.autonomous_sourcing_cycle_review_counts('00000000-0000-4000-8000-000003740013') as counts_row)
    || ' since=' || coalesce(private.autonomous_sourcing_decisions_since_cycle('00000000-0000-4000-8000-000003740300')::text, '-')
    || ' new=' || private.autonomous_sourcing_learning_new_decision_count('00000000-0000-4000-8000-000003740300')::text
    || ' stats=' || coalesce((select pg_catalog.string_agg(stats_row.decided_count::text || '/' || stats_row.approved_count::text, ',')
      from private.autonomous_sourcing_company_approval_stats('00000000-0000-4000-8000-000003740300') as stats_row), '-')
    || ' metric=' || (select (pg_catalog.count(*) filter (where metric_row.current_decision is not null))::text
      || '/' || (pg_catalog.count(*) filter (where metric_row.current_decision = 'approved'))::text
      || '/' || (pg_catalog.count(*) filter (where metric_row.has_original))::text
      from private.autonomous_sourcing_review_metric_rows('00000000-0000-4000-8000-000003740300',
        pg_catalog.now() + interval '1 hour', null) as metric_row)
    || ' replay=' || (select pg_catalog.count(*)::text || '/' || coalesce(pg_catalog.string_agg(eligible_row.human_decision, ',' order by eligible_row.human_decision), '-')
      from private.autonomous_sourcing_judge_replay_eligible('00000000-0000-4000-8000-000003740300',
        pg_catalog.now() + interval '1 hour') as eligible_row)
    || ' share=' || (select share_row.shown_count::text || '/' || share_row.decided_count::text
      from private.autonomous_sourcing_cycle_decided_share('00000000-0000-4000-8000-000003740013') as share_row)$q$)
$function$;
grant execute on function pg_temp.rd() to public;

-- Role 3 has cards 31, 32, 33 and the drawn judge no 34, so four wait. Each state is read as it stands.
select is(pg_temp.scene_web(null, array[
    $q$select pg_temp.rd()$q$,
    $q$select pg_temp.dec(31, 'approved', '{}', null, 1, 11, 3)$q$,
    $q$select pg_temp.rd()$q$,
    $q$select pg_temp.und(pg_temp.od(31), 2, 11, 3)$q$,
    $q$select pg_temp.rd()$q$,
    $q$select pg_temp.dec(31, 'approved', '{}', null, 3, 11, 3)$q$,
    $q$select pg_temp.rd()$q$,
    $q$select pg_temp.dec(32, 'rejected', array['location'], null, 4, 11, 3)$q$,
    $q$select pg_temp.dec(34, 'approved', '{}', null, 5, 11, 3)$q$,
    $q$select pg_temp.rd()$q$,
    $q$select pg_temp.und(pg_temp.od(32), 6, 11, 3)$q$,
    $q$select pg_temp.und(pg_temp.od(34), 7, 11, 3)$q$,
    $q$select pg_temp.rd()$q$],
  null),
  '0.4.0.0.0 since=0 new=0 stats=- metric=0/0/0 replay=0/- share=4/0 | approved:true:true:false | '
  || '0.3.1.1.1 since=1 new=1 stats=1/1 metric=1/1/1 replay=1/approved share=4/1 | undone:true:false | '
  || '0.4.0.0.0 since=0 new=0 stats=- metric=0/0/1 replay=0/- share=4/0 | approved:true:true:false | '
  || '0.3.1.1.1 since=1 new=1 stats=1/1 metric=1/1/1 replay=1/approved share=4/1 | rejected:true:false:false | '
  || 'approved:true:true:false | 0.1.3.2.1 since=3 new=3 stats=2/1 metric=3/2/3 replay=3/approved,approved,rejected share=4/3 | '
  || 'undone:true:false | undone:true:false | 0.3.1.1.1 since=1 new=1 stats=1/1 metric=1/1/3 replay=1/approved share=4/1',
  'an answer counts once, an undone answer counts not at all, a decision again counts once more, the sample stays out of the company figures, and the 80 percent share, the trigger counts, the company stats, the metrics and the replay read the same latest answers');

-- The weekly target counts latest approvals, and an undone approval lifts the hold.
create function pg_temp.hold() returns text language sql as $function$
  select pg_temp.q($q$select coalesce((select coalesce(held.hold, '-') || ':' || held.approved::text || ':' || held.target::text
    from private.autonomous_sourcing_next_round_hold('00000000-0000-4000-8000-000003740100') as held), 'none')
    || ':' || coalesce(private.autonomous_sourcing_cycle_blocker('00000000-0000-4000-8000-000003740100'), 'open')
    || ':' || private.autonomous_sourcing_week_approvals('00000000-0000-4000-8000-000003740100',
      private.autonomous_sourcing_week_start(pg_catalog.transaction_timestamp(), private.autonomous_sourcing_week_time_zone()),
      private.autonomous_sourcing_week_time_zone())::text$q$)
$function$;
grant execute on function pg_temp.hold() to public;
select is(pg_temp.scene_web($q$update app.roles set weekly_approval_target = 2 where id = pg_temp.tid(100)$q$, array[
    $q$select pg_temp.dec(1, 'approved')$q$,
    $q$select pg_temp.dec(2, 'approved', '{}', null, 2)$q$,
    $q$select pg_temp.hold()$q$,
    $q$select pg_temp.und(pg_temp.od(1), 3)$q$,
    $q$select pg_temp.hold()$q$,
    $q$select pg_temp.dec(1, 'approved', '{}', null, 4)$q$,
    $q$select pg_temp.hold()$q$,
    $q$select pg_temp.dec(3, 'rejected', array['location'], null, 5)$q$,
    $q$select pg_temp.und(pg_temp.od(3), 6)$q$,
    $q$select pg_temp.hold()$q$],
  null),
  'approved:true:true:false | approved:true:true:false | weekly_target_met:2:2:paused:2 | undone:true:false | '
  || '-:1:2:open:1 | approved:true:true:false | weekly_target_met:2:2:paused:2 | rejected:true:false:false | '
  || 'undone:true:false | weekly_target_met:2:2:paused:2',
  'the weekly target counts the latest approvals: an undone approval lifts the hold, a decision again restores it, and a rejection and its undo never count');

-- Lessons: the learning trigger and the attempt read answers only.
create function pg_temp.prompt_active() returns void language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
  update app.ai_prompt_versions set activated_at = pg_catalog.now()
  where capability = 'autonomous_sourcing_learning' and version_number = 1;
  alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
create function pg_temp.as_role(p_role text, p_sql text) returns text language plpgsql as $function$
declare caller text := current_user; found_value text;
begin
  execute pg_catalog.format('set local role %I', p_role);
  execute p_sql into found_value;
  execute pg_catalog.format('set local role %I', caller);
  return found_value;
end
$function$;
create temporary table kept (k text primary key, v text) on commit drop;
grant all on kept to public;
create function pg_temp.keep(p_key text, p_value text) returns text language sql as $function$
  insert into kept (k, v) values (p_key, p_value) on conflict (k) do update set v = excluded.v returning v
$function$;
create function pg_temp.kv(p_key text) returns text language sql as $function$
  select v from kept where k = p_key $function$;
-- Role 4's run: its decisions as kind:count, the number sent and the state of the run.
create function pg_temp.run_state() returns text language sql as $function$
  select pg_temp.q($q$select run_row.status || ':' || run_row.decisions_sent::text || ':' || coalesce((
      select pg_catalog.string_agg(grouped.decision || '=' || grouped.n::text, ',' order by grouped.decision)
      from (select snapshot_row.decision, pg_catalog.count(*) as n
        from app.autonomous_sourcing_learning_run_decisions as snapshot_row
        where snapshot_row.run_id = run_row.id group by snapshot_row.decision) as grouped), '-')
    from app.autonomous_sourcing_learning_runs as run_row
    where run_row.role_id = '00000000-0000-4000-8000-000003740400'
    order by run_row.created_at desc limit 1$q$)
$function$;
grant execute on function pg_temp.prompt_active(), pg_temp.as_role(text, text), pg_temp.keep(text, text),
  pg_temp.kv(text), pg_temp.run_state() to public;

select is(pg_temp.scene_web($q$select pg_temp.prompt_active()$q$, array[
    $q$select string_agg(pg_temp.dec(n, 'approved', '{}', null, n - 40, 11, 4), ',') from generate_series(41, 49) as series(n)$q$,
    $q$select pg_temp.as_role('provena_worker', 'select count(*)::text from private.enqueue_due_autonomous_sourcing_learning_runs(25, ''00000000-0000-4000-8000-000003740999'')')$q$,
    $q$select pg_temp.dec(50, 'rejected', array['location'], null, 20, 11, 4)$q$,
    $q$select pg_temp.und(pg_temp.od(49), 21, 11, 4)$q$,
    $q$select pg_temp.as_role('provena_migrator', 'select private.autonomous_sourcing_learning_new_decision_count(''00000000-0000-4000-8000-000003740400'')::text || ''/'' || (select count(*) from app.autonomous_sourcing_review_decisions where role_id = ''00000000-0000-4000-8000-000003740400'')::text')$q$,
    $q$select pg_temp.as_role('provena_worker', 'select count(*)::text from private.enqueue_due_autonomous_sourcing_learning_runs(25, ''00000000-0000-4000-8000-000003740999'')')$q$,
    $q$select pg_temp.dec(49, 'approved', '{}', null, 22, 11, 4)$q$,
    $q$select pg_temp.as_role('provena_migrator', 'select private.autonomous_sourcing_learning_new_decision_count(''00000000-0000-4000-8000-000003740400'')::text')$q$,
    $q$select pg_temp.as_role('provena_worker', 'select count(*)::text from private.enqueue_due_autonomous_sourcing_learning_runs(25, ''00000000-0000-4000-8000-000003740999'')')$q$],
  $q$select pg_temp.run_state()$q$),
  'approved:true:true:false,approved:true:true:false,approved:true:true:false,approved:true:true:false,approved:true:true:false,'
  || 'approved:true:true:false,approved:true:true:false,approved:true:true:false,approved:true:true:false | 0 | '
  || 'rejected:true:false:false | undone:true:false | 9/11 | 0 | approved:true:true:false | 10 | 1 | queued:0:-',
  'the learning trigger counts latest answers: ten decisions with one undone are nine answers and start no run, and a decision made again makes ten and starts one');
select is(pg_temp.scene_web($q$select pg_temp.prompt_active()$q$, array[
    $q$select string_agg(pg_temp.dec(n, 'approved', '{}', null, n - 40, 11, 4), ',') from generate_series(41, 51) as series(n)$q$,
    $q$select pg_temp.und(pg_temp.od(41), 20, 11, 4)$q$,
    $q$select pg_temp.as_role('provena_worker', 'select count(*)::text from private.enqueue_due_autonomous_sourcing_learning_runs(25, ''00000000-0000-4000-8000-000003740999'')')$q$,
    $q$select pg_temp.keep('run', pg_temp.as_role('provena_migrator', 'select id::text from app.autonomous_sourcing_learning_runs where role_id = ''00000000-0000-4000-8000-000003740400'''))  is not null$q$,
    $q$select (pg_temp.keep('token', pg_temp.as_role('provena_worker', 'select claimed.claim_token::text from private.claim_autonomous_sourcing_learning_run(''' || pg_temp.kv('run') || ''') as claimed')) is not null)::text$q$,
    $q$select pg_temp.trap('select * from private.begin_autonomous_sourcing_learning_attempt_v2(''' || pg_temp.kv('run') || ''', ''' || pg_temp.kv('token') || ''')')$q$,
    $q$select pg_temp.as_role('provena_worker', 'select begun.outcome from private.begin_autonomous_sourcing_learning_attempt_v3(''' || pg_temp.kv('run') || ''', ''' || pg_temp.kv('token') || ''') as begun')$q$],
  $q$select pg_temp.run_state()$q$),
  'approved:true:true:false,approved:true:true:false,approved:true:true:false,approved:true:true:false,approved:true:true:false,'
  || 'approved:true:true:false,approved:true:true:false,approved:true:true:false,approved:true:true:false,approved:true:true:false,'
  || 'approved:true:true:false | undone:true:false | 1 | true | true | 23502 | admitted | drafting:10:approved=10',
  'a Role whose newest decisions include an undo still starts its learning attempt, and the attempt reads the ten answers only, where the earlier attempt door cannot');
-- ---------------------------------------------------------------------------
-- Learning replay: the training set is the answers current at the cut-off
-- ---------------------------------------------------------------------------

-- A small world of the learning replay's own suite: a Role with a training cycle and a test cycle, each
-- with a decided result. Its ids live in a namespace of their own.
create function pg_temp.rpid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-9000-0000037' || pg_catalog.lpad(p_n::text, 5, '0'))::uuid
$function$;
-- The time p_hours before the start of the transaction.
create function pg_temp.t(p_hours integer) returns timestamptz language sql stable as $function$
  select pg_catalog.now() - p_hours * interval '1 hour'
$function$;
grant execute on function pg_temp.rpid(integer), pg_temp.t(integer) to public;

-- A Role of a Company with an approved Role Brain holding two must-haves, one target company and the
-- persona its searches need. Role n has the Role id 3100 + n, its Brain 3200 + n and its version 3300 + n.
create function pg_temp.rp_mk_role(p_n integer, p_company integer, p_title text) returns void language plpgsql as $function$
begin
  insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
  values (pg_temp.rpid(3100 + p_n), pg_temp.tid(p_company), p_title, 'active', 'America/Toronto',
    pg_catalog.now(), pg_temp.tid(11));
  insert into app.role_brains (id, role_id) values (pg_temp.rpid(3200 + p_n), pg_temp.rpid(3100 + p_n));
  insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
    content_checksum, section_coverage_json, created_by_member_id)
  values (pg_temp.rpid(3300 + p_n), pg_temp.rpid(3200 + p_n), 1, 'human_edit', 1,
    'learning-replay-v1-' || p_n::text, '{}'::jsonb, pg_temp.tid(11));
  insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text,
    ordinal, origin_kind, created_by_member_id) values
    (pg_temp.rpid(3300 + p_n), 'must_have:1', 'must_have', 'Runs payment systems', 0,
      'human_authored', pg_temp.tid(11)),
    (pg_temp.rpid(3300 + p_n), 'must_have:2', 'must_have', 'Has led engineers', 1,
      'human_authored', pg_temp.tid(11));
  update app.role_brains set current_version_id = pg_temp.rpid(3300 + p_n),
    latest_approved_version_id = pg_temp.rpid(3300 + p_n) where id = pg_temp.rpid(3200 + p_n);
  insert into app.autonomous_sourcing_target_companies (id, role_id, provider, provider_company_id,
    name, domain, source_group, status, rank, source_text, source_key,
    mentioned_in_role_brain_version_id, added_by_member_id)
  values (pg_temp.rpid(3400 + p_n), pg_temp.rpid(3100 + p_n), 'exa', 'exa-' || p_n::text,
    'Learning Replay Target ' || p_n::text, 'target-' || p_n::text || '.example.test', 'mentioned',
    'queued', p_n, 'Learning Replay Target ' || p_n::text, pg_catalog.repeat('b', 64),
    pg_temp.rpid(3300 + p_n), null);
  insert into app.autonomous_sourcing_persona_versions (id, role_id, target_company_id,
    version_number, origin, schema_version, persona_json, rationale, created_by_member_id,
    role_brain_version_id)
  values (pg_temp.rpid(3500 + p_n), pg_temp.rpid(3100 + p_n), pg_temp.rpid(3400 + p_n), 1, 'human_edit', 1,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'company', pg_catalog.jsonb_build_object('targetCompanyId', pg_temp.rpid(3400 + p_n),
        'providerCompanyId', 'exa-' || p_n::text),
      'employment', 'current',
      'titles', pg_catalog.jsonb_build_array('Staff Engineer'),
      'locations', pg_catalog.jsonb_build_array('London'),
      'experienceYears', pg_catalog.jsonb_build_object('min', 5, 'max', 12),
      'minTenureMonths', 12,
      'education', null,
      'sourceGroup', 'mentioned',
      'rationale', 'Senior engineers who run payment systems at scale.'),
    'Senior engineers who run payment systems at scale.', pg_temp.tid(11), pg_temp.rpid(3300 + p_n));
end
$function$;

-- Cycle k of Role n, created p_created hours before the start of the transaction, under a policy version, a
-- judge prompt and a learnings version, with the search its results come from.
create function pg_temp.rp_mk_cycle(p_n integer, p_k integer, p_created integer,
  p_policy uuid default 'a5000000-0000-4000-8000-000000000001',
  p_judge uuid default 'a7000000-0000-4000-8000-000000000001',
  p_learnings uuid default null) returns void language plpgsql as $function$
declare cycle_ref uuid := pg_temp.rpid(5000 + 10 * p_n + p_k);
begin
  insert into app.job_runs (id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id, completed_at)
  values (pg_temp.rpid(6000 + 10 * p_n + p_k), 'fixture-cycle-job', 'bulk', 'autonomous_sourcing_cycle',
    cycle_ref, 'succeeded', 1, 'learning-replay-cycle-' || p_n::text || '-' || p_k::text, '{}'::jsonb,
    pg_catalog.gen_random_uuid(), pg_temp.t(p_created));
  insert into app.autonomous_sourcing_cycles (id, role_id, cycle_number, status, trigger,
    policy_version_id, role_brain_version_id, learnings_version_id, job_run_id,
    judgement_prompt_version_id, queued_count, judged_count, created_at, started_at, completed_at,
    reject_sample_drawn_at)
  values (cycle_ref, pg_temp.rpid(3100 + p_n), p_k, 'completed', 'manual', p_policy,
    pg_temp.rpid(3300 + p_n), p_learnings, pg_temp.rpid(6000 + 10 * p_n + p_k), p_judge, 1, 1,
    pg_temp.t(p_created), pg_temp.t(p_created), pg_temp.t(p_created - 1), pg_temp.t(p_created - 1));
  insert into app.autonomous_sourcing_searches (id, role_id, cycle_id, target_company_id,
    persona_version_id) values (pg_temp.rpid(5200 + 10 * p_n + p_k), pg_temp.rpid(3100 + p_n), cycle_ref,
    pg_temp.rpid(3400 + p_n), pg_temp.rpid(3500 + p_n));
end
$function$;

-- A person found by cycle k of Role n and judged p_verdict by that cycle p_judged hours before the start of
-- the transaction. The judgement carries a reason and an evidence quote that no replay row may ever hold.
create function pg_temp.rp_mk_result(p_result integer, p_n integer, p_k integer, p_verdict text,
  p_sample boolean, p_judged integer, p_learnings uuid default null) returns void language plpgsql
as $function$
declare
  readings jsonb;
  cycle_ref uuid := pg_temp.rpid(5000 + 10 * p_n + p_k);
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
  insert into app.people (id, full_name) values (pg_temp.rpid(1000 + p_result), 'Zephyr Quillfeather ' || p_result::text);
  insert into app.person_profile_snapshots (id, person_id, profile_schema_version, full_name,
    current_headline, current_title, current_company_name, profile_json, content_checksum, observed_at)
  values (pg_temp.rpid(1500 + p_result), pg_temp.rpid(1000 + p_result), 5,
    'Zephyr Quillfeather ' || p_result::text, null, null, null,
    pg_catalog.jsonb_build_object('schemaVersion', 5, 'profileText', 'PROFILEMARKER Led card payment systems.'),
    'learning-replay-' || p_result::text, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_results (id, role_id, person_id, profile_snapshot_id,
    first_cycle_id, search_id, target_company_id, status, reject_sample, created_at, updated_at)
  values (pg_temp.rpid(2000 + p_result), pg_temp.rpid(3100 + p_n), pg_temp.rpid(1000 + p_result),
    pg_temp.rpid(1500 + p_result), cycle_ref, pg_temp.rpid(5200 + 10 * p_n + p_k),
    pg_temp.rpid(3400 + p_n), case p_verdict when 'no' then 'hidden' else 'queued' end,
    p_sample, pg_temp.t(p_judged), pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgement_batches (id, role_id, cycle_id, batch_index, status,
    result_ids, attempt_count, settled_at)
  values (pg_temp.rpid(3000 + p_result), pg_temp.rpid(3100 + p_n), cycle_ref, p_result, 'persisted',
    array[pg_temp.rpid(2000 + p_result)], 1, pg_temp.t(p_judged));
  insert into app.autonomous_sourcing_judgements (id, role_id, result_id, cycle_id, batch_id, attempt,
    status, verdict, model_verdict, must_have_readings_json, anti_patterns_json, reason,
    prompt_version_id, role_brain_version_id, learnings_version_id, profile_snapshot_id,
    projection_version, created_at)
  values (pg_temp.rpid(4000 + p_result), pg_temp.rpid(3100 + p_n), pg_temp.rpid(2000 + p_result), cycle_ref,
    pg_temp.rpid(3000 + p_result), 1, 'judged', p_verdict, p_verdict, readings, '[]'::jsonb,
    'REASONMARKER the profile fits the role.', 'a7000000-0000-4000-8000-000000000001',
    pg_temp.rpid(3300 + p_n), p_learnings, pg_temp.rpid(1500 + p_result), 1, pg_temp.t(p_judged));
end
$function$;

-- A Member's decision on a result at p_at hours before the start of the transaction. An approval opens the
-- candidacy the table requires. p_replaces is the number of the decision it supersedes, or null. The
-- decision numbers 1 to 499 are first decisions and 500 and up replace one.
create function pg_temp.rp_decide(p_result integer, p_decision_n integer, p_decision text, p_at integer,
  p_replaces integer default null) returns void language plpgsql as $function$
declare
  candidacy_ref uuid;
  result_row app.autonomous_sourcing_results%rowtype;
  judgement_row app.autonomous_sourcing_judgements%rowtype;
begin
  select * into result_row from app.autonomous_sourcing_results where id = pg_temp.rpid(2000 + p_result);
  select * into judgement_row from app.autonomous_sourcing_judgements where id = pg_temp.rpid(4000 + p_result);
  if p_decision = 'approved' then
    select opened.candidacy_id into candidacy_ref from private.open_candidacy(
      result_row.role_id, result_row.person_id, 'system', null, null, null, null,
      'learning-replay-fixture', null, pg_temp.t(p_at), null, null) as opened;
  end if;
  insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id, cycle_id,
    decision, quick_picks, note, judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
    decided_by_member_id, decided_at, judgement_id)
  values (pg_temp.rpid(7000 + p_decision_n), result_row.role_id, result_row.id, result_row.person_id,
    judgement_row.cycle_id, p_decision,
    case p_decision when 'rejected' then array['wrong_level'] else array['great_fit'] end,
    'NOTEMARKER ' || p_decision || ' ' || p_decision_n::text,
    judgement_row.verdict, result_row.reject_sample,
    case when p_replaces is not null then pg_temp.rpid(7000 + p_replaces) end, candidacy_ref,
    pg_temp.tid(11), pg_temp.t(p_at), judgement_row.id);
  update app.autonomous_sourcing_results set status = p_decision where id = result_row.id;
end
$function$;

-- A small world for a Role: a training cycle (number 1, created p_k_created hours ago) and a test cycle
-- (number 2, created p_e_created hours ago), each with one judged result decided p_k_decided and
-- p_e_decided hours ago. Results p_first and p_first + 1; decisions use the same numbers.
create function pg_temp.rp_mk_world(p_n integer, p_company integer, p_first integer, p_k_created integer,
  p_e_created integer, p_k_decided integer, p_e_decided integer,
  p_e_learnings uuid default null, p_e_judge uuid default 'a7000000-0000-4000-8000-000000000001')
returns void language plpgsql as $function$
begin
  perform pg_temp.rp_mk_role(p_n, p_company, 'Learning Replay Role ' || p_n::text);
  perform pg_temp.rp_mk_cycle(p_n, 1, p_k_created);
  perform pg_temp.rp_mk_cycle(p_n, 2, p_e_created, 'a5000000-0000-4000-8000-000000000001', p_e_judge,
    p_e_learnings);
  perform pg_temp.rp_mk_result(p_first, p_n, 1, 'strong', false, p_k_created - 10);
  perform pg_temp.rp_mk_result(p_first + 1, p_n, 2, 'maybe', false, p_e_created - 10, null);
  perform pg_temp.rp_decide(p_first, p_first, 'approved', p_k_decided);
  perform pg_temp.rp_decide(p_first + 1, p_first + 1, 'rejected', p_e_decided);
end
$function$;
grant execute on function pg_temp.rp_mk_role(integer, integer, text),
  pg_temp.rp_mk_cycle(integer, integer, integer, uuid, uuid, uuid),
  pg_temp.rp_mk_result(integer, integer, integer, text, boolean, integer, uuid),
  pg_temp.rp_decide(integer, integer, text, integer, integer),
  pg_temp.rp_mk_world(integer, integer, integer, integer, integer, integer, integer, uuid, uuid) to public;

-- The request door of the learning replay (the first door or the second), as a dry run of Role 1 of
-- this world, answered as training decisions, scope and what the estimate counts.
create function pg_temp.rp_dry(p_second boolean) returns text language plpgsql as $function$
declare caller text := current_user; answered record;
begin
  set local role provena_release_operator;
  if p_second then
    select * into answered from private.request_autonomous_sourcing_learning_replay_v2(pg_temp.tid(11),
      pg_temp.auth(11), 'a9000000-0000-4000-8000-000000000001', pg_temp.rpid(3101), null, 100, 5000000,
      null, null, pg_catalog.gen_random_uuid(), true);
  else
    select * into answered from private.request_autonomous_sourcing_learning_replay(pg_temp.tid(11),
      pg_temp.auth(11), 'a9000000-0000-4000-8000-000000000001', pg_temp.rpid(3101), null, 100, 5000000,
      null, null, pg_catalog.gen_random_uuid(), true);
  end if;
  execute pg_catalog.format('set local role %I', caller);
  return answered.outcome || ':training=' || answered.training_decision_count::text
    || ':scope=' || answered.scope_count::text || ':selected=' || answered.selected_count::text;
end
$function$;
grant execute on function pg_temp.rp_dry(boolean) to public;

set local role provena_migrator;
insert into app.company_data_use_policies (company_id, training_use, basis_code, effective_from,
  recorded_by_member_id, recorded_at)
values (pg_temp.tid(21), 'allowed', 'onboarding_clause', pg_temp.t(5000), pg_temp.tid(11), pg_temp.t(5000));
-- Cycle 1 is the training cycle (900 hours ago) and cycle 2 the test cycle (500 hours ago); result 1
-- was approved in the first and result 2 rejected in the second after the cut-off. Result 3 of the
-- training cycle was approved 870 hours ago and that approval was undone 860 hours ago.
select pg_temp.rp_mk_world(1, 21, 1, 900, 500, 880, 450);
select pg_temp.rp_mk_result(3, 1, 1, 'maybe', false, 890);
select pg_temp.rp_decide(3, 3, 'approved', 870);
insert into app.autonomous_sourcing_review_decisions (id, role_id, result_id, person_id, cycle_id, decision,
  quick_picks, judge_verdict, reject_sample, supersedes_decision_id, candidacy_id, decided_by_member_id,
  decided_at, judgement_id)
select pg_temp.rpid(7503), decision_row.role_id, decision_row.result_id, decision_row.person_id,
  decision_row.cycle_id, 'approval_undone', '{}', decision_row.judge_verdict, decision_row.reject_sample,
  decision_row.id, decision_row.candidacy_id, pg_temp.tid(11), pg_temp.t(860), decision_row.judgement_id
from app.autonomous_sourcing_review_decisions as decision_row where decision_row.id = pg_temp.rpid(7003);
reset role;

select is(pg_temp.rp_dry(false), 'estimated:training=2:scope=1:selected=1',
  'the first replay door counts the undo head of an undone result among the decisions it trains on');
select is(pg_temp.rp_dry(true), 'estimated:training=1:scope=1:selected=1',
  'the second door trains on the answers current at the cut-off, so an undone decision is not one');
select is(pg_temp.scene_as('provena_release_operator', null, array[
    $q$select (pg_temp.as_role('provena_release_operator', 'select to_jsonb(door) ->> ''outcome'' from private.request_autonomous_sourcing_learning_replay_v2(null, null, null, null, null, null, null, null, null, null, null) as door'))$q$,
    $q$select pg_temp.rp_dry(true)$q$],
  null),
  'actor_forbidden | estimated:training=1:scope=1:selected=1',
  'the second door refuses a request without an actor like the first');

select * from finish();
rollback;
