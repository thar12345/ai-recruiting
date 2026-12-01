-- PRO-647. The migration that activates the reviewed autonomous sourcing learning prompt: the
-- row it activates, what it leaves alone, its refusals and its no-op rerun, and the cron's enqueue
-- door queueing learning runs from the database as migrated, with no test-side activation.
begin;
select plan(48);

-- Migration 20261130133856 retires version 1 of the market news research prompt and activates version
-- 2 (suite 397). The story below starts from the lifecycle before it, so version 2 is removed and version
-- 1 is active again, inside this suite's own rolled-back transaction, as the earlier rewinds do.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
delete from app.ai_prompt_versions where id = 'aa000000-0000-4000-8000-000000000002';
update app.ai_prompt_versions set retired_at = null
where id = 'aa000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
reset role;

-- The migration's activation block, byte for byte (scripts/local/ai-prompts.test.ts
-- compares it with the migration), so its refusals run against this database.
create temporary table activation_block (sql text) on commit drop;
insert into activation_block values ($block$do $activate_autonomous_sourcing_learning_prompt_v1$
declare
  prompt_id constant uuid := 'a9000000-0000-4000-8000-000000000001';
  expected_template_hash constant text :=
    '234f9e8e68390e6fc11015a6f4b6c63af11b731e31bcac13539817f9f82fd786';
  expected_schema_hash constant text :=
    'f058fa1fc7eed0e4837347816ffccb9df21a1df0da6ab609d1d3a926fc7c28ed';
  prompt_record app.ai_prompt_versions%rowtype;
begin
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = prompt_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability is distinct from 'autonomous_sourcing_learning'
    or prompt_record.version_number is distinct from 1
    or prompt_record.provider is distinct from 'openai'
    or prompt_record.model_default is distinct from 'gpt-6-sol'
    or prompt_record.reasoning_effort is distinct from 'medium'
    or prompt_record.schema_hash is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.output_schema_json::text, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_schema_hash
    or pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(prompt_record.prompt_template, 'UTF8'),
      'sha256'), 'hex') is distinct from expected_template_hash
  then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing learning V1 prompt conflicts.';
  end if;

  if prompt_record.retired_at is not null then
    raise exception using errcode = '23514',
      message = 'The reviewed autonomous sourcing learning V1 prompt is retired.';
  end if;

  if exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'autonomous_sourcing_learning'
      and prompt_row.id <> prompt_id
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null
  ) then
    raise exception using errcode = '23514',
      message = 'Another autonomous sourcing learning prompt is already active.';
  end if;

  if prompt_record.activated_at is null then
    update app.ai_prompt_versions as prompt_row
    set activated_at = pg_catalog.transaction_timestamp()
    where prompt_row.id = prompt_id;
  end if;
end
$activate_autonomous_sourcing_learning_prompt_v1$;$block$);
grant select on activation_block to public;
create temporary table prompt_original on commit drop as
  select prompt_template, activated_at from app.ai_prompt_versions
  where id = 'a9000000-0000-4000-8000-000000000001';
grant select on prompt_original to public;
create function pg_temp.run_activation() returns void language plpgsql
as $function$
begin
  execute (select block.sql from activation_block as block);
end
$function$;
grant execute on function pg_temp.run_activation() to public;

-- ---------------------------------------------------------------------------
-- The row as migrated
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.count(*)::integer from app.schema_revisions as revision
   where revision.revision = '20261123161238' and revision.minimum_runtime_revision = '20261117030958'
     and revision.release_sha is null),
  1,
  'the activation keeps the previous runtime floor: no function, table or grant changed');

select is(
  (select pg_catalog.count(*)::integer from app.schema_revisions as revision
   where revision.revision > '20261123113000' and revision.revision <= '20261123161238'),
  2,
  'and it follows the feedback prompts activation as the only other revision after the news activation');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'a9000000-0000-4000-8000-000000000001'
     and capability = 'autonomous_sourcing_learning' and version_number = 1
     and provider = 'openai' and model_default = 'gpt-6-sol'
     and reasoning_effort = 'medium'
     and activated_at is not null and retired_at is null),
  1,
  'autonomous_sourcing_learning v1 is active and not retired');

select is(
  (select pg_catalog.array_agg(prompt_row.id order by prompt_row.id)
   from app.ai_prompt_versions as prompt_row
   where prompt_row.capability = 'autonomous_sourcing_learning'
     and prompt_row.activated_at is not null
     and prompt_row.retired_at is null),
  array['a9000000-0000-4000-8000-000000000001'::uuid],
  'exactly the reviewed version is what the enqueue door and the begin door find');

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability = 'autonomous_sourcing_learning' and version_number = 1),
  1,
  'and it is the capability''s only version 1 row');

select ok(
  (select prompt_row.schema_hash = 'f058fa1fc7eed0e4837347816ffccb9df21a1df0da6ab609d1d3a926fc7c28ed'
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.output_schema_json::text, 'UTF8'), 'sha256'), 'hex')
       = prompt_row.schema_hash
     and pg_catalog.encode(extensions.digest(
       pg_catalog.convert_to(prompt_row.prompt_template, 'UTF8'), 'sha256'), 'hex')
       = '234f9e8e68390e6fc11015a6f4b6c63af11b731e31bcac13539817f9f82fd786'
   from app.ai_prompt_versions as prompt_row
   where prompt_row.id = 'a9000000-0000-4000-8000-000000000001'),
  'the activated template and schema are byte for byte the reviewed seed');

select ok(
  (select prompt_row.activated_at = revision_row.applied_at
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.id = 'a9000000-0000-4000-8000-000000000001'
     and revision_row.revision = '20261123161238'),
  'the activation is stamped by this migration''s transaction');

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20261123161238'
     and (prompt_row.activated_at = revision_row.applied_at
       or prompt_row.retired_at = revision_row.applied_at)),
  1,
  'no other prompt''s lifecycle moved in the same transaction');

select is(
  (select pg_catalog.array_agg(prompt_row.capability || ':' || prompt_row.version_number::text
     order by prompt_row.capability)
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.capability in ('autonomous_sourcing_persona', 'autonomous_sourcing_judgement',
       'autonomous_sourcing_target_companies', 'market_news_research')
     and prompt_row.activated_at is not null and prompt_row.retired_at is null
     and prompt_row.activated_at <> revision_row.applied_at
     and revision_row.revision = '20261123161238'),
  array['autonomous_sourcing_judgement:1', 'autonomous_sourcing_persona:2',
        'autonomous_sourcing_target_companies:2', 'market_news_research:1'],
  'the prompts the cycle and the news read stay as their own migrations left them');

select is(
  (select pg_catalog.count(*)::integer
   from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where revision_row.revision = '20261123161238'
     and prompt_row.capability in ('autonomous_sourcing_persona', 'autonomous_sourcing_target_companies')
     and prompt_row.version_number = 1
     and prompt_row.retired_at is not null
     and prompt_row.retired_at <> revision_row.applied_at),
  2,
  'and the two retired versions of the persona and target company prompts stay retired as they were');

set local role provena_migrator;
select throws_ok(
  $$update app.ai_prompt_versions set activated_at = null
    where id = 'a9000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'the activation cannot be rewound');

-- A second run of the migration's activation changes nothing.
select lives_ok($q$select pg_temp.run_activation()$q$,
  'running the activation again is a no-op');
select is(
  (select activated_at from app.ai_prompt_versions where id = 'a9000000-0000-4000-8000-000000000001'),
  (select activated_at from prompt_original),
  'and leaves the activation time alone');
reset role;


-- ---------------------------------------------------------------------------
-- Fixtures: three Roles with an approved Role Brain, and the helpers that make decisions
-- through the review doors and call the worker doors, as suite 334 does.
-- ---------------------------------------------------------------------------

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000034801'),
  ('00000000-0000-4000-8000-000000034802'),
  ('00000000-0000-4000-8000-000000034803');

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-00000348' || pg_catalog.lpad(p_n::text, 4, '0'))::uuid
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
  (pg_temp.tid(11), '00000000-0000-4000-8000-000000034801',
   'run-active@example.test', 'Active Member', 'active', null),
  (pg_temp.tid(12), '00000000-0000-4000-8000-000000034802',
   'run-revoked@example.test', 'Revoked Member', 'revoked', pg_catalog.now()),
  (pg_temp.tid(13), '00000000-0000-4000-8000-000000034803',
   'run-second@example.test', null, 'active', null);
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
select pg_temp.mk_role(n) from pg_catalog.generate_series(1, 3) as role_number(n);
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
    pg_temp.tid(11), '00000000-0000-4000-8000-000000034801', pg_temp.tid(p_role * 100),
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

create function pg_temp.auth(p_member integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-0000000348' || pg_catalog.lpad((p_member - 10)::text, 2, '0'))::uuid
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


create function pg_temp.wcall(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_worker;
  execute pg_catalog.format('select to_jsonb(call_row) from (%s) as call_row', p_sql) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
create function pg_temp.wrows(p_sql text) returns jsonb language plpgsql as $function$
declare caller text := current_user; r jsonb;
begin
  set local role provena_worker;
  execute pg_catalog.format('select coalesce(jsonb_agg(to_jsonb(call_row)), ''[]''::jsonb) from (%s) as call_row', p_sql) into r;
  execute pg_catalog.format('set local role %I', caller);
  return r;
end
$function$;
grant execute on function pg_temp.wcall(text), pg_temp.wrows(text) to public;

create function pg_temp.w_enqueue(p_batch integer default 25) returns jsonb language sql as $function$
  select pg_temp.wrows(pg_catalog.format(
    'select * from private.enqueue_due_autonomous_sourcing_learning_runs(%s, %L)', p_batch,
    '00000000-0000-4000-8000-000000348999'))
$function$;
create function pg_temp.w_claim(p_run uuid) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.claim_autonomous_sourcing_learning_run(%L)', p_run))
$function$;
create function pg_temp.w_begin(p_run uuid, p_token uuid) returns jsonb language sql as $function$
  select pg_temp.wcall(pg_catalog.format('select * from private.begin_autonomous_sourcing_learning_attempt(%L, %L)', p_run, p_token))
$function$;

-- Decisions, in the order Members made them. A decision is made on a fresh result the
-- judge gave p_verdict; a judge no is drawn into the reject sample so it can be approved.
-- decided_at is then rewritten (the immutability trigger lifted for one statement) so
-- the order of a test does not depend on a transaction's single timestamp.
create function pg_temp.set_decided(p_decision uuid, p_minutes integer) returns void
language plpgsql as $function$
declare caller text := current_user;
begin
  set local role provena_migrator;
  alter table app.autonomous_sourcing_review_decisions disable trigger autonomous_sourcing_review_decisions_immutable;
  update app.autonomous_sourcing_review_decisions set decided_at = pg_catalog.now() - pg_catalog.make_interval(mins => p_minutes)
  where id = p_decision;
  alter table app.autonomous_sourcing_review_decisions enable trigger autonomous_sourcing_review_decisions_immutable;
  execute pg_catalog.format('set local role %I', caller);
end
$function$;
create function pg_temp.decide(p_role integer, p_label text, p_decision text, p_verdict text,
  p_minutes integer, p_note text default null) returns uuid language plpgsql as $function$
declare result_ref uuid; decision_ref uuid;
begin
  result_ref := pg_temp.judged(p_role, p_label, p_verdict);
  if p_verdict = 'no' then
    perform pg_temp.x(pg_catalog.format(
      'update app.autonomous_sourcing_results set reject_sample = true where id = %L', result_ref));
  end if;
  if p_decision = 'approved' then
    perform pg_temp.approve(p_role, result_ref, null, '{}', p_note);
  else
    perform pg_temp.reject(p_role, result_ref, array['wrong_level'], p_note);
  end if;
  decision_ref := pg_temp.last_decision();
  perform pg_temp.set_decided(decision_ref, p_minutes);
  return decision_ref;
end
$function$;
grant execute on function pg_temp.set_decided(uuid, integer),
  pg_temp.decide(integer, text, text, text, integer, text) to public;

-- The latest run of a Role, as a row of columns read as the owner.
create function pg_temp.run_of(p_role integer) returns uuid language sql as $function$
  select pg_temp.q(pg_catalog.format('select id::text from app.autonomous_sourcing_learning_runs where role_id = %L order by created_at desc, id desc limit 1',
    pg_temp.tid(p_role * 100)))::uuid
$function$;
create function pg_temp.run_col(p_run uuid, p_column text) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select %I::text from app.autonomous_sourcing_learning_runs where id = %L', p_column, p_run))
$function$;
create function pg_temp.job_of(p_run uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select job_row.status::text || '':'' || coalesce(job_row.error_code, ''-'') || '':'' || (job_row.claim_token is not null)::text from app.job_runs as job_row join app.autonomous_sourcing_learning_runs as run_row on run_row.job_run_id = job_row.id where run_row.id = %L', p_run))
$function$;
create function pg_temp.ai_of(p_ai uuid) returns text language sql as $function$
  select pg_temp.q(pg_catalog.format('select status::text || '':'' || coalesce(error_code, ''-'') || '':'' || coalesce(cost_calculation_status, ''-'') || '':'' || coalesce(cost_micro_usd::text, ''-'') from app.ai_runs where id = %L', p_ai))
$function$;
create function pg_temp.set_cap(p_role integer, p_cap bigint) returns void language sql as $function$
  select pg_temp.x(pg_catalog.format('update app.autonomous_sourcing_settings set monthly_cap_micro_usd = %L where role_id = %L', p_cap, pg_temp.tid(p_role * 100)))
$function$;
grant execute on function pg_temp.run_of(integer), pg_temp.run_col(uuid, text), pg_temp.job_of(uuid),
  pg_temp.ai_of(uuid), pg_temp.set_cap(integer, bigint) to public;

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
-- The cron's enqueue door on the database as migrated: the prompt is active and nothing here
-- activates it. Role 1 makes nine decisions and Role 2 makes ten.
-- ---------------------------------------------------------------------------

select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions as prompt_row
   cross join app.schema_revisions as revision_row
   where prompt_row.capability = 'autonomous_sourcing_learning'
     and prompt_row.activated_at = revision_row.applied_at
     and revision_row.revision = '20261123161238'),
  1,
  'the learning prompt is active from the migration alone: nothing in this suite activated it');

select pg_temp.decide(1, 'r1-' || n::text, 'rejected', 'maybe', 100 - n)
from pg_catalog.generate_series(1, 9) as decision_number(n);
select pg_temp.decide(2, 'r2-' || n::text, 'rejected', 'maybe', 100 - n)
from pg_catalog.generate_series(1, 10) as decision_number(n);
select is(pg_temp.q(pg_catalog.format('select pg_catalog.count(*)::text from app.autonomous_sourcing_review_decisions where role_id = %L', pg_temp.tid(100))),
  '9', 'Role 1 made nine decisions');
select is(pg_temp.q(pg_catalog.format('select pg_catalog.count(*)::text from app.autonomous_sourcing_review_decisions where role_id = %L', pg_temp.tid(200))),
  '10', 'and Role 2 made ten');

select pg_temp.keep('enq1', pg_temp.w_enqueue()::text);
select is(pg_catalog.jsonb_array_length(pg_temp.kept('enq1')::jsonb), 1,
  'the cron''s door queues one run: the nine decisions are not a batch');
select is((pg_temp.kept('enq1')::jsonb -> 0 ->> 'role_id') || ':' || (pg_temp.kept('enq1')::jsonb -> 0 ->> 'trigger_kind'),
  pg_temp.tid(200)::text || ':decision_batch', 'it is Role 2''s, for its decision batch');
select is(pg_temp.q('select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_runs'), '1',
  'and one run was written');
select is(pg_temp.run_col(pg_temp.run_of(2), 'status') || ':' || pg_temp.run_col(pg_temp.run_of(2), 'new_decision_count'),
  'queued:10', 'queued with the ten decisions it was queued for');
select is(pg_temp.job_of(pg_temp.run_of(2)), 'pending:-:false', 'its job run is pending and unclaimed');
select is(pg_temp.q(pg_catalog.format($q$select event_row.event_type from app.outbox_events as event_row where event_row.aggregate_id = %L$q$, pg_temp.run_of(2))),
  'provena/autonomous-sourcing-learnings.update.requested.v1', 'and its event is the learning update request');
select is(pg_temp.q(pg_catalog.format($q$select pg_catalog.count(*)::text from app.audit_events as audit_row where audit_row.action = 'autonomous_sourcing.learning_run_requested' and audit_row.resource_id = %L$q$, pg_temp.run_of(2))),
  '1', 'with one audit row');
select is(pg_temp.q('select pg_catalog.count(*)::text from app.ai_runs where capability = ''autonomous_sourcing_learning'''), '0',
  'queueing writes no AI run and reserves nothing: the call is reserved when the run begins');
select is(pg_temp.w_enqueue(), '[]'::jsonb, 'a second call queues nothing more');

-- The worker's claim and begin on the migrated database: the run pins the migrated row.
select pg_temp.keep('c2', pg_temp.w_claim(pg_temp.run_of(2))::text);
select is(pg_temp.kept('c2')::jsonb ->> 'outcome', 'claimed', 'the queued run is claimed');
select pg_temp.keep('b2', pg_temp.w_begin(pg_temp.run_of(2), (pg_temp.kept('c2')::jsonb ->> 'claim_token')::uuid)::text);
select is(pg_temp.kept('b2')::jsonb ->> 'outcome', 'admitted',
  'and the begin door admits it: the prompt it reads is the migrated row');
select is(pg_temp.kept('b2')::jsonb ->> 'model' || ':' || (pg_temp.kept('b2')::jsonb ->> 'reasoning_effort'), 'gpt-6-sol:medium',
  'on the reviewed model and effort');
select is(pg_temp.run_col(pg_temp.run_of(2), 'prompt_version_id'), 'a9000000-0000-4000-8000-000000000001',
  'with the run pinned to the migrated prompt version');
select is(pg_temp.run_col(pg_temp.run_of(2), 'decisions_sent'), '10', 'and its snapshot holds the ten decisions');
select is(
  pg_temp.q(pg_catalog.format($q$select ai_row.status::text || ':' || ai_row.capability || ':'
      || (ai_row.prompt_version_id = 'a9000000-0000-4000-8000-000000000001')::text
    from app.ai_runs as ai_row where ai_row.id = %L$q$, pg_temp.kept('b2')::jsonb ->> 'ai_run_id')),
  'processing:autonomous_sourcing_learning:true',
  'the AI run is written as processing against the migrated prompt before any call');

-- The tenth decision makes Role 1 due.
select pg_temp.decide(1, 'r1-10', 'rejected', 'maybe', 90);
select pg_temp.keep('enq2', pg_temp.w_enqueue()::text);
select is(pg_catalog.jsonb_array_length(pg_temp.kept('enq2')::jsonb), 1, 'the tenth decision makes one more run');
select is((pg_temp.kept('enq2')::jsonb -> 0 ->> 'role_id') || ':' || (pg_temp.kept('enq2')::jsonb -> 0 ->> 'trigger_kind'),
  pg_temp.tid(100)::text || ':decision_batch', 'it is Role 1''s, for its decision batch');

-- ---------------------------------------------------------------------------
-- Refusals of the activation block
-- ---------------------------------------------------------------------------

-- Content that differs from the reviewed seed is refused. The immutability
-- trigger is off only to put different text in place, and everything is put back.
set local role provena_migrator;
alter table app.ai_prompt_versions disable trigger ai_prompt_versions_immutable;
update app.ai_prompt_versions set prompt_template = prompt_template || ' tampered'
where id = 'a9000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed autonomous sourcing learning V1 prompt conflicts.',
  'tampered template text is refused');
update app.ai_prompt_versions
set prompt_template = (select prompt_template from prompt_original)
where id = 'a9000000-0000-4000-8000-000000000001';

update app.ai_prompt_versions set model_default = 'gpt-5.6-luna'
where id = 'a9000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed autonomous sourcing learning V1 prompt conflicts.',
  'a different model is refused');
update app.ai_prompt_versions set model_default = 'gpt-6-sol'
where id = 'a9000000-0000-4000-8000-000000000001';

update app.ai_prompt_versions set reasoning_effort = 'low'
where id = 'a9000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed autonomous sourcing learning V1 prompt conflicts.',
  'a different reasoning effort is refused');
update app.ai_prompt_versions set reasoning_effort = 'medium'
where id = 'a9000000-0000-4000-8000-000000000001';

update app.ai_prompt_versions set schema_hash = pg_catalog.repeat('0', 64)
where id = 'a9000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed autonomous sourcing learning V1 prompt conflicts.',
  'a stored schema digest that is not the reviewed one is refused');
update app.ai_prompt_versions
set schema_hash = 'f058fa1fc7eed0e4837347816ffccb9df21a1df0da6ab609d1d3a926fc7c28ed'
where id = 'a9000000-0000-4000-8000-000000000001';

update app.ai_prompt_versions set output_schema_json = output_schema_json || '{"x-tampered": true}'::jsonb
where id = 'a9000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed autonomous sourcing learning V1 prompt conflicts.',
  'a schema whose recomputed digest differs from the stored one is refused');
update app.ai_prompt_versions
set output_schema_json = output_schema_json - 'x-tampered'
where id = 'a9000000-0000-4000-8000-000000000001';

-- Another active version of the capability is refused.
update app.ai_prompt_versions set activated_at = null where id = 'a9000000-0000-4000-8000-000000000001';
insert into app.ai_prompt_versions (id, capability, version_number, provider,
  model_default, prompt_template, output_schema_json, schema_hash,
  reasoning_effort, activated_at)
select 'a9000000-0000-4000-8000-000000000f03', capability, 3, provider, model_default, prompt_template,
  output_schema_json, schema_hash, reasoning_effort,
  pg_catalog.transaction_timestamp()
from app.ai_prompt_versions where id = 'a9000000-0000-4000-8000-000000000001';
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'Another autonomous sourcing learning prompt is already active.',
  'a second active version is refused');
delete from app.ai_prompt_versions where id = 'a9000000-0000-4000-8000-000000000f03';
update app.ai_prompt_versions
set activated_at = (select activated_at from prompt_original)
where id = 'a9000000-0000-4000-8000-000000000001';
alter table app.ai_prompt_versions enable trigger ai_prompt_versions_immutable;
select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability = 'autonomous_sourcing_learning' and activated_at is not null and retired_at is null),
  1, 'the tampering and the second version are gone again');
select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where id = 'a9000000-0000-4000-8000-000000000001'
     and prompt_template = (select prompt_template from prompt_original)
     and model_default = 'gpt-6-sol' and reasoning_effort = 'medium'
     and schema_hash = 'f058fa1fc7eed0e4837347816ffccb9df21a1df0da6ab609d1d3a926fc7c28ed'
     and pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
       output_schema_json::text, 'UTF8'), 'sha256'), 'hex') = schema_hash
     and activated_at = (select activated_at from prompt_original)),
  1, 'and the reviewed row is back as it was');
reset role;

-- ---------------------------------------------------------------------------
-- The rollback shape: v1 is retired and nothing replaces it, so no row is active. This runs
-- inside the rolled-back test transaction, after the Roles above queued their runs.
-- ---------------------------------------------------------------------------

select pg_temp.decide(3, 'r3-' || n::text, 'rejected', 'maybe', 100 - n)
from pg_catalog.generate_series(1, 10) as decision_number(n);
select is(pg_temp.q(pg_catalog.format('select private.autonomous_sourcing_learning_new_decision_count(%L)::text', pg_temp.tid(300))),
  '10', 'Role 3 has ten new decisions and is due');

set local role provena_migrator;
select lives_ok(
  $$update app.ai_prompt_versions set retired_at = pg_catalog.transaction_timestamp()
    where id = 'a9000000-0000-4000-8000-000000000001'$$,
  'v1 can be retired');
select is(
  (select pg_catalog.count(*)::integer from app.ai_prompt_versions
   where capability = 'autonomous_sourcing_learning'
     and activated_at is not null and retired_at is null),
  0,
  'a retired v1 leaves no active learning prompt');
select throws_ok($q$select pg_temp.run_activation()$q$,
  '23514', 'The reviewed autonomous sourcing learning V1 prompt is retired.',
  'the activation refuses a retired v1: an operator''s stop is not turned back on');
select throws_ok(
  $$update app.ai_prompt_versions set retired_at = null
    where id = 'a9000000-0000-4000-8000-000000000001'$$,
  '55000', 'AI prompt lifecycle timestamps are one-way',
  'a retired v1 can never be activated again');
reset role;

select is(pg_temp.w_enqueue(), '[]'::jsonb,
  'with the prompt retired the cron queues nothing for the due Role');
select is(pg_temp.q('select pg_catalog.count(*)::text from app.autonomous_sourcing_learning_runs'), '2',
  'and the run count is still the two queued before');

select * from finish();
rollback;
