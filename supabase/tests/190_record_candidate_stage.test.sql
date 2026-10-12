-- PRO-349: a Member records scheduled, interviewing and offer for a candidate
-- who has been introduced. private.transition_candidate stays the only writer;
-- the door adds the Member check, the compare-and-set and the replay.
begin;

select plan(69);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261011030000'
    and revision.minimum_runtime_revision = '20261010000000'
    and revision.release_sha is null),
  'the stage doors revision keeps the previous runtime floor');

select has_function('private', 'record_candidate_stage',
  array['uuid','uuid','uuid','text','bigint','timestamptz','text','uuid','uuid'],
  'the stage write door exists');
select has_function('private', 'load_role_candidate_stages',
  array['uuid','uuid','uuid'], 'the stage read door exists');
select ok((select function_row.prosecdef
    and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
    and function_row.proconfig = array['search_path=""']::text[]
    and function_row.provolatile = 'v'
  from pg_catalog.pg_proc as function_row
  where function_row.oid = pg_catalog.to_regprocedure(
    'private.record_candidate_stage(uuid,uuid,uuid,text,bigint,timestamptz,text,uuid,uuid)')),
  'the write door is a volatile empty-path definer owned by the migrator');

select function_privs_are('private', 'record_candidate_stage',
  array['uuid','uuid','uuid','text','bigint','timestamptz','text','uuid','uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can record a stage');
select function_privs_are('private', 'record_candidate_stage',
  array['uuid','uuid','uuid','text','bigint','timestamptz','text','uuid','uuid'],
  'provena_worker', array[]::text[], 'the worker runtime cannot record a stage');
select function_privs_are('private', 'record_candidate_stage',
  array['uuid','uuid','uuid','text','bigint','timestamptz','text','uuid','uuid'],
  'authenticated', array[]::text[], 'the browser role cannot record a stage');
select function_privs_are('private', 'record_candidate_stage',
  array['uuid','uuid','uuid','text','bigint','timestamptz','text','uuid','uuid'],
  'anon', array[]::text[], 'the anonymous role cannot record a stage');
select function_privs_are('private', 'record_candidate_stage',
  array['uuid','uuid','uuid','text','bigint','timestamptz','text','uuid','uuid'],
  'provena_backup', array[]::text[], 'the backup role cannot record a stage');
select function_privs_are('private', 'load_role_candidate_stages',
  array['uuid','uuid','uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read stages');
select function_privs_are('private', 'load_role_candidate_stages',
  array['uuid','uuid','uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot read stages');
select function_privs_are('private', 'load_role_candidate_stages',
  array['uuid','uuid','uuid'], 'authenticated', array[]::text[],
  'the browser role cannot read stages');
select function_privs_are('private', 'load_role_candidate_stages',
  array['uuid','uuid','uuid'], 'anon', array[]::text[],
  'the anonymous role cannot read stages');
select function_privs_are('private', 'load_role_candidate_stages',
  array['uuid','uuid','uuid'], 'provena_backup', array[]::text[],
  'the backup role cannot read stages');

\set member_id 00000000-0000-4000-8000-000000019011
\set auth_id 00000000-0000-4000-8000-000000019001
\set revoked_member_id 00000000-0000-4000-8000-000000019012
\set revoked_auth_id 00000000-0000-4000-8000-000000019002
\set role_id 00000000-0000-4000-8000-000000019031
\set empty_role_id 00000000-0000-4000-8000-000000019035
\set archived_company_role_id 00000000-0000-4000-8000-000000019033
\set main_id 00000000-0000-4000-8000-000000019051
\set approved_id 00000000-0000-4000-8000-000000019052
\set other_id 00000000-0000-4000-8000-000000019053
\set archived_role_candidacy_id 00000000-0000-4000-8000-000000019054
\set archived_company_candidacy_id 00000000-0000-4000-8000-000000019055
\set paused_id 00000000-0000-4000-8000-000000019056

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000019001'),
  ('00000000-0000-4000-8000-000000019002');

set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000019011', '00000000-0000-4000-8000-000000019001',
   'stage-190@example.test', 'Stage Member', 'active', null),
  ('00000000-0000-4000-8000-000000019012', '00000000-0000-4000-8000-000000019002',
   'stage-190-revoked@example.test', 'Revoked Member', 'revoked',
   '2026-08-01 00:00:00+00');
insert into app.companies (id, name, slug, time_zone, status, created_by_member_id, archived_at) values
  ('00000000-0000-4000-8000-000000019021', 'Stage Company', 'stage-company-190', 'UTC',
   'active', '00000000-0000-4000-8000-000000019011', null),
  ('00000000-0000-4000-8000-000000019022', 'Stage Archived Company', 'stage-archived-company-190',
   'UTC', 'archived', '00000000-0000-4000-8000-000000019011', '2026-08-02 00:00:00+00');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id,
  archived_at, paused_at) values
  ('00000000-0000-4000-8000-000000019031', '00000000-0000-4000-8000-000000019021',
   'Stage Role', 'active', 'UTC', '00000000-0000-4000-8000-000000019011', null, null),
  ('00000000-0000-4000-8000-000000019032', '00000000-0000-4000-8000-000000019021',
   'Stage Archived Role', 'archived', 'UTC', '00000000-0000-4000-8000-000000019011',
   '2026-08-03 00:00:00+00', null),
  ('00000000-0000-4000-8000-000000019033', '00000000-0000-4000-8000-000000019022',
   'Stage Role In Archived Company', 'active', 'UTC',
   '00000000-0000-4000-8000-000000019011', null, null),
  ('00000000-0000-4000-8000-000000019034', '00000000-0000-4000-8000-000000019021',
   'Stage Paused Role', 'paused', 'UTC', '00000000-0000-4000-8000-000000019011',
   null, '2026-08-04 00:00:00+00'),
  ('00000000-0000-4000-8000-000000019035', '00000000-0000-4000-8000-000000019021',
   'Stage Empty Role', 'active', 'UTC', '00000000-0000-4000-8000-000000019011', null, null);
insert into app.people (id, full_name) values
  ('00000000-0000-4000-8000-000000019041', 'Ada Stage'),
  ('00000000-0000-4000-8000-000000019042', 'Bea Approved'),
  ('00000000-0000-4000-8000-000000019043', 'Cy Other'),
  ('00000000-0000-4000-8000-000000019044', 'Di Archived Role'),
  ('00000000-0000-4000-8000-000000019045', 'Ed Archived Company'),
  ('00000000-0000-4000-8000-000000019046', 'Flo Paused');

-- Each candidacy is written as its event history, owner side, so the fixture
-- does not depend on the doors that normally produce it.
create function pg_temp.seed_candidacy(
  p_number integer, p_role uuid, p_company uuid, p_person uuid,
  p_states text[], p_base timestamptz)
returns void
language plpgsql
as $function$
declare
  candidacy_id uuid := ('00000000-0000-4000-8000-0000000190'
    || pg_catalog.lpad(p_number::text, 2, '0'))::uuid;
  step integer;
begin
  insert into app.candidacies (id, role_id, person_id, current_pipeline_state,
    current_state_event_id, surfaced_at)
  values (candidacy_id, p_role, p_person,
    p_states[pg_catalog.cardinality(p_states)]::app.candidate_pipeline_state,
    ('00000000-0000-4000-8000-00000190' || pg_catalog.lpad(p_number::text, 2, '0')
      || pg_catalog.lpad(pg_catalog.cardinality(p_states)::text, 2, '0'))::uuid,
    p_base);
  for step in 1..pg_catalog.cardinality(p_states) loop
    insert into app.candidate_state_events (id, candidacy_id, sequence_number,
      role_id, company_id, from_state, to_state, actor_kind, source_type, occurred_at)
    values (
      ('00000000-0000-4000-8000-00000190' || pg_catalog.lpad(p_number::text, 2, '0')
        || pg_catalog.lpad(step::text, 2, '0'))::uuid,
      candidacy_id, step, p_role, p_company,
      case when step = 1 then null
        else p_states[step - 1]::app.candidate_pipeline_state end,
      p_states[step]::app.candidate_pipeline_state,
      'system', 'pgtap-190', p_base + step * interval '1 hour');
  end loop;
end
$function$;

select pg_temp.seed_candidacy(51, '00000000-0000-4000-8000-000000019031',
  '00000000-0000-4000-8000-000000019021', '00000000-0000-4000-8000-000000019041',
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced'],
  '2026-08-31 09:00:00+00');
select pg_temp.seed_candidacy(52, '00000000-0000-4000-8000-000000019031',
  '00000000-0000-4000-8000-000000019021', '00000000-0000-4000-8000-000000019042',
  array['surfaced','cpl_approved'], '2026-08-31 09:00:00+00');
select pg_temp.seed_candidacy(53, '00000000-0000-4000-8000-000000019031',
  '00000000-0000-4000-8000-000000019021', '00000000-0000-4000-8000-000000019043',
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced'],
  '2026-08-10 09:00:00+00');
select pg_temp.seed_candidacy(54, '00000000-0000-4000-8000-000000019032',
  '00000000-0000-4000-8000-000000019021', '00000000-0000-4000-8000-000000019044',
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced'],
  '2026-08-10 09:00:00+00');
select pg_temp.seed_candidacy(55, '00000000-0000-4000-8000-000000019033',
  '00000000-0000-4000-8000-000000019022', '00000000-0000-4000-8000-000000019045',
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced'],
  '2026-08-10 09:00:00+00');
select pg_temp.seed_candidacy(56, '00000000-0000-4000-8000-000000019034',
  '00000000-0000-4000-8000-000000019021', '00000000-0000-4000-8000-000000019046',
  array['surfaced','cpl_approved','published','replied','submitted','client_approved','introduced'],
  '2026-08-10 09:00:00+00');
reset role;

-- The weekly approval figure counts a candidate who was approved and has since
-- moved on, so recording a stage must leave it where it is.
set local role provena_web;
select is((select dashboard.approved_this_week
  from private.load_roles_dashboard(:'member_id'::uuid, :'auth_id'::uuid, 'active',
    '2026-09-02 20:00:00+00') as dashboard
  where dashboard.role_id = :'role_id'::uuid),
  1::bigint, 'one approval counts in the week before any stage is recorded');

select is((select pg_catalog.count(*)::integer
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid)),
  2, 'the read lists the two introduced candidates and not the one still at cpl_approved');
select is((select pg_catalog.array_agg(stage.row_json ->> 'candidacyId' order by stage.ordinal)
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid)
    with ordinality as stage(outcome, row_json, ordinal)),
  array[:'main_id', :'other_id'],
  'the read orders by when the current state began, newest first');
select is((select pg_catalog.array_agg(key order by key)
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid) as stage,
    pg_catalog.jsonb_object_keys(stage.row_json) as key
  where stage.row_json ->> 'candidacyId' = :'main_id'),
  array['candidacyId','currentState','fullName','lockVersion','stateEventId','stateSince'],
  'each row carries exactly the documented keys');
select is((select stage.row_json - 'stateSince'
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid) as stage
  where stage.row_json ->> 'candidacyId' = :'main_id'),
  pg_catalog.jsonb_build_object(
    'candidacyId', :'main_id', 'fullName', 'Ada Stage', 'currentState', 'introduced',
    'lockVersion', '0', 'stateEventId', '00000000-0000-4000-8000-000001905107'),
  'the row names the person, the state, the version as text and the current event');
select is((select (stage.row_json ->> 'stateSince')::timestamptz
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid) as stage
  where stage.row_json ->> 'candidacyId' = :'main_id'),
  '2026-08-31 16:00:00+00'::timestamptz, 'stateSince is when the introduction was recorded');
select is((select stage.outcome || ':' || coalesce(stage.row_json::text, 'null')
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'empty_role_id'::uuid) as stage),
  'loaded:null', 'a Role with no introduced candidates reads as one empty loaded row');
select is((select stage.outcome from private.load_role_candidate_stages(
  :'member_id'::uuid, pg_catalog.gen_random_uuid(), :'role_id'::uuid) as stage),
  'actor_forbidden', 'a wrong auth user cannot read stages');
select is((select stage.outcome from private.load_role_candidate_stages(
  :'revoked_member_id'::uuid, :'revoked_auth_id'::uuid, :'role_id'::uuid) as stage),
  'actor_forbidden', 'a revoked Member cannot read stages');
select is((select stage.outcome from private.load_role_candidate_stages(
  :'member_id'::uuid, :'auth_id'::uuid, pg_catalog.gen_random_uuid()) as stage),
  'role_not_found', 'an unknown Role reads as not found');
select is((select stage.outcome from private.load_role_candidate_stages(
  :'member_id'::uuid, :'auth_id'::uuid, :'archived_company_role_id'::uuid) as stage),
  'role_not_found', 'a Role in an archived Company reads as not found');

-- Scheduled: the first edge, with a padded reason and an explicit time.
select * from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'main_id'::uuid, 'scheduled', 0,
  '2026-09-01 10:00:00+00', '  Phone screen booked  ',
  '00000000-0000-4000-8000-0000000190b1', '00000000-0000-4000-8000-0000000190c1') \gset first_
select is(:'first_outcome'::text, 'recorded', 'a Member records scheduled for an introduced candidate');
select is(:'first_from_state' || '>' || :'first_to_state' || ':' || :'first_lock_version'
  || ':' || :'first_was_replayed',
  'introduced>scheduled:1:f', 'the receipt names the edge, the new version and a first write');

reset role;
select ok(exists (select 1 from app.candidate_state_events as event_row
  where event_row.id = :'first_state_event_id'::uuid
    and event_row.candidacy_id = :'main_id'::uuid
    and event_row.sequence_number = 8
    and event_row.from_state = 'introduced' and event_row.to_state = 'scheduled'
    and event_row.actor_kind = 'member'
    and event_row.actor_member_id = :'member_id'::uuid
    and event_row.source_type = 'stage_update'
    and event_row.source_id = '00000000-0000-4000-8000-0000000190b1'
    and event_row.reason = 'Phone screen booked'
    and event_row.correlation_id = '00000000-0000-4000-8000-0000000190c1'
    and event_row.occurred_at = '2026-09-01 10:00:00+00'
    and event_row.metadata_json = '{"schemaVersion":1}'::jsonb),
  'the transition appears in candidate_state_events with the Member, the key and the trimmed note');
select ok(exists (select 1 from app.candidacies as candidacy_row
  where candidacy_row.id = :'main_id'::uuid
    and candidacy_row.current_pipeline_state = 'scheduled'
    and candidacy_row.current_state_event_id = :'first_state_event_id'::uuid
    and candidacy_row.lock_version = 1),
  'the candidacy moves to scheduled at version 1');

set local role provena_web;
select * from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'main_id'::uuid, 'scheduled', 0,
  '2026-09-01 10:00:00+00', 'Phone screen booked',
  '00000000-0000-4000-8000-0000000190b1', '00000000-0000-4000-8000-0000000190c2') \gset replay_
select is(:'replay_outcome' || ':' || :'replay_was_replayed' || ':' || :'replay_lock_version'
  || ':' || (:'replay_state_event_id' = :'first_state_event_id')::text,
  'replayed:t:1:true', 'the same request replays the stored receipt');
select is((select pg_catalog.count(*)::integer from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'main_id'::uuid, 'scheduled', 0,
  '2026-09-01 10:00:00+00', 'A different note',
  '00000000-0000-4000-8000-0000000190b1', '00000000-0000-4000-8000-0000000190c3')
  as result where result.outcome = 'idempotency_conflict'),
  1, 'the same key with another note is an idempotency conflict');
select is((select result.outcome || ':' || result.lock_version from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'main_id'::uuid, 'interviewing', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b2', '00000000-0000-4000-8000-0000000190c4') as result),
  'state_conflict:1', 'a stale version loses the compare-and-set and learns the current one');
select is((select result.outcome || ':' || result.from_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'main_id'::uuid, 'offer', 1,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b3', '00000000-0000-4000-8000-0000000190c5') as result),
  'illegal_transition:scheduled', 'offer cannot skip interviewing');

select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'approved_id'::uuid, 'scheduled', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b4', '00000000-0000-4000-8000-0000000190c6') as result),
  'illegal_transition', 'a candidate still at cpl_approved cannot be scheduled');

select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_id'::uuid, 'hired', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b5', '00000000-0000-4000-8000-0000000190c7') as result),
  'invalid_request', 'hired is not a stage this door records');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_id'::uuid, 'cpl_approved', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b5', '00000000-0000-4000-8000-0000000190c7') as result),
  'invalid_request', 'a state before the introduction is not a stage this door records');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_id'::uuid, null, 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b5', '00000000-0000-4000-8000-0000000190c7') as result),
  'invalid_request', 'a missing target is invalid');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_id'::uuid, 'scheduled', -1,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b5', '00000000-0000-4000-8000-0000000190c7') as result),
  'invalid_request', 'a negative expected version is invalid');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_id'::uuid, 'scheduled', 0,
  '2026-09-01 11:00:00+00', null, null, '00000000-0000-4000-8000-0000000190c7') as result),
  'invalid_request', 'a missing idempotency key is invalid');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_id'::uuid, 'scheduled', 0,
  '2026-09-01 11:00:00+00', pg_catalog.repeat('x', 1001),
  '00000000-0000-4000-8000-0000000190b5', '00000000-0000-4000-8000-0000000190c7') as result),
  'invalid_request', 'a note over 1000 characters is invalid');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_id'::uuid, 'scheduled', 0,
  pg_catalog.now() + interval '1 hour', null,
  '00000000-0000-4000-8000-0000000190b5', '00000000-0000-4000-8000-0000000190c7') as result),
  'invalid_request', 'a time more than five minutes ahead is invalid');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_id'::uuid, 'scheduled', 0,
  '2026-08-10 10:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b5', '00000000-0000-4000-8000-0000000190c7') as result),
  'invalid_request', 'a time before the introduction is invalid');

select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'other_id'::uuid, 'scheduled', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b1', '00000000-0000-4000-8000-0000000190c8') as result),
  'idempotency_conflict', 'a key already used for scheduled on another candidacy is refused');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, pg_catalog.gen_random_uuid(), 'scheduled', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b6', '00000000-0000-4000-8000-0000000190c9') as result),
  'not_found', 'an unknown candidacy is not found');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, pg_catalog.gen_random_uuid(), :'other_id'::uuid, 'scheduled', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b6', '00000000-0000-4000-8000-0000000190c9') as result),
  'actor_forbidden', 'a wrong auth user is forbidden');
select is((select result.outcome from private.record_candidate_stage(
  :'revoked_member_id'::uuid, :'revoked_auth_id'::uuid, :'other_id'::uuid, 'scheduled', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b6', '00000000-0000-4000-8000-0000000190c9') as result),
  'actor_forbidden', 'a revoked Member is forbidden');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'archived_role_candidacy_id'::uuid, 'scheduled', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b6', '00000000-0000-4000-8000-0000000190c9') as result),
  'role_inactive', 'an archived Role records nothing');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'archived_company_candidacy_id'::uuid, 'scheduled', 0,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b6', '00000000-0000-4000-8000-0000000190c9') as result),
  'not_found', 'a candidacy of an archived Company is not found');

-- A paused Role still records outcomes, and a note of exactly 1000 characters fits.
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'paused_id'::uuid, 'scheduled', 0,
  '2026-09-01 11:00:00+00', pg_catalog.repeat('y', 1000),
  '00000000-0000-4000-8000-0000000190b7', '00000000-0000-4000-8000-0000000190ca') as result),
  'recorded', 'a paused Role records a stage with a note of exactly 1000 characters');

reset role;
select is((select pg_catalog.count(*)::integer from app.candidate_state_events as event_row
  where event_row.candidacy_id in (:'other_id'::uuid, :'approved_id'::uuid,
    :'archived_role_candidacy_id'::uuid, :'archived_company_candidacy_id'::uuid)
    and event_row.source_type = 'stage_update'),
  0, 'no refusal wrote an event');
select is((select pg_catalog.count(*)::integer from app.candidacies as candidacy_row
  where candidacy_row.id in (:'other_id'::uuid, :'approved_id'::uuid,
    :'archived_role_candidacy_id'::uuid, :'archived_company_candidacy_id'::uuid)
    and candidacy_row.lock_version <> 0),
  0, 'no refusal moved a candidacy version');

set local role provena_worker;
select throws_ok($$select * from private.record_candidate_stage(
  '00000000-0000-4000-8000-000000019011', '00000000-0000-4000-8000-000000019001',
  '00000000-0000-4000-8000-000000019051', 'interviewing', 1, null, null,
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid())$$,
  '42501', null, 'the worker runtime is denied the write door');
select throws_ok($$select * from private.load_role_candidate_stages(
  '00000000-0000-4000-8000-000000019011', '00000000-0000-4000-8000-000000019001',
  '00000000-0000-4000-8000-000000019031')$$,
  '42501', null, 'the worker runtime is denied the read door');

set local role provena_web;
select is((select result.outcome || ':' || result.lock_version || ':' || result.from_state
    || '>' || result.to_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'main_id'::uuid, 'interviewing', 1,
  '2026-09-01 11:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b8', '00000000-0000-4000-8000-0000000190cb') as result),
  'recorded:2:scheduled>interviewing', 'scheduled moves to interviewing');
select is((select result.outcome || ':' || result.lock_version || ':' || result.from_state
    || '>' || result.to_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'main_id'::uuid, 'offer', 2,
  '2026-09-01 12:00:00+00', null,
  '00000000-0000-4000-8000-0000000190b9', '00000000-0000-4000-8000-0000000190cc') as result),
  'recorded:3:interviewing>offer', 'interviewing moves to offer');
select is((select result.outcome || ':' || result.from_state from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'main_id'::uuid, 'offer', 3,
  '2026-09-01 13:00:00+00', null,
  '00000000-0000-4000-8000-0000000190ba', '00000000-0000-4000-8000-0000000190cd') as result),
  'illegal_transition:offer', 'offer is terminal: it cannot be recorded again');
select is((select result.outcome from private.record_candidate_stage(
  :'member_id'::uuid, :'auth_id'::uuid, :'main_id'::uuid, 'scheduled', 3,
  '2026-09-01 13:00:00+00', null,
  '00000000-0000-4000-8000-0000000190bb', '00000000-0000-4000-8000-0000000190ce') as result),
  'illegal_transition', 'an offer cannot be walked back to scheduled');

select is((select stage.row_json ->> 'currentState' || ':' || (stage.row_json ->> 'lockVersion')
  from private.load_role_candidate_stages(:'member_id'::uuid, :'auth_id'::uuid, :'role_id'::uuid) as stage
  where stage.row_json ->> 'candidacyId' = :'main_id'),
  'offer:3', 'the read shows the offer at the new version');

select is((select dashboard.approved_this_week
  from private.load_roles_dashboard(:'member_id'::uuid, :'auth_id'::uuid, 'active',
    '2026-09-02 20:00:00+00') as dashboard
  where dashboard.role_id = :'role_id'::uuid),
  1::bigint, 'the weekly approval count is unchanged after scheduled, interviewing and offer');

reset role;
select is((select pg_catalog.array_agg(event_row.to_state::text order by event_row.sequence_number)
  from app.candidate_state_events as event_row
  where event_row.candidacy_id = :'main_id'::uuid and event_row.sequence_number >= 7),
  array['introduced','scheduled','interviewing','offer'],
  'the history is the introduction followed by the three recorded stages');
select is((select pg_catalog.count(*)::integer from app.candidate_state_events as event_row
  where event_row.candidacy_id = :'main_id'::uuid and event_row.to_state = 'scheduled'),
  1, 'the replay wrote no second scheduled event');
select ok((select pg_catalog.bool_and(event_row.from_state = previous.to_state)
  from app.candidate_state_events as event_row
  join app.candidate_state_events as previous
    on previous.candidacy_id = event_row.candidacy_id
    and previous.sequence_number = event_row.sequence_number - 1
  where event_row.candidacy_id = :'main_id'::uuid),
  'every event starts from the state the one before it ended in');
select is((select pg_catalog.count(*)::integer from app.candidate_state_events as event_row
  where event_row.source_type = 'stage_update'),
  4, 'the fixture holds four stage events: three for the walk and one for the paused Role');

select is((select pg_catalog.count(*)::integer from app.audit_events as audit_row
  where audit_row.action = 'candidate.stage_recorded' and audit_row.resource_type = 'candidacy'
    and audit_row.resource_id = :'main_id'::uuid and audit_row.actor_kind = 'member'
    and audit_row.member_id = :'member_id'::uuid),
  3, 'each recorded stage wrote one audit row for the Member');
select is((select pg_catalog.array_agg(key order by key)
  from app.audit_events as audit_row,
    pg_catalog.jsonb_object_keys(audit_row.after_json) as key
  where audit_row.action = 'candidate.stage_recorded'
    and audit_row.request_id = '00000000-0000-4000-8000-0000000190b1'),
  array['candidacyId','companyId','fromState','hasReason','occurredAt','resultingLockVersion',
    'roleId','stateEventId','toState'],
  'the audit row holds identifiers and flags only');
select ok(not exists (select 1 from app.audit_events as audit_row
  where audit_row.action = 'candidate.stage_recorded'
    and audit_row.after_json::text like '%Phone screen%'),
  'the audit row never carries the note text');
select is((select audit_row.after_json -> 'hasReason'
  from app.audit_events as audit_row
  where audit_row.request_id = '00000000-0000-4000-8000-0000000190b1'),
  'true'::jsonb, 'the audit row says a note was recorded');
select is((select pg_catalog.count(*)::integer from app.idempotency_records as record_row
  where record_row.scope = 'candidate_stage:' || :'main_id'
    and record_row.status = 'completed'
    and record_row.expires_at > pg_catalog.transaction_timestamp() + interval '23 hours'),
  3, 'each recorded stage left a completed idempotency record');
select is((select pg_catalog.count(*)::integer from app.outbox_events as outbox_row
  where outbox_row.aggregate_id = :'main_id'::uuid),
  0, 'recording a stage enqueues no outbox event');

select * from finish();
rollback;
