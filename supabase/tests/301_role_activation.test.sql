-- PRO-600. A draft Role is activated on its own, with no sourcing strategy, by
-- an active Member through a web-only door, and every refusal writes nothing.
begin;
select plan(39);

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261116101400'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the revision row keeps the shared runtime floor because the doors are additive');
select has_function('private', 'load_role_activation',
  array['uuid', 'uuid', 'uuid'], 'the read door exists');
select has_function('private', 'activate_role',
  array['uuid', 'uuid', 'uuid', 'bigint', 'text', 'uuid', 'uuid', 'uuid'],
  'the command door exists');
select function_privs_are('private', 'load_role_activation',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read activation readiness');
select function_privs_are('private', 'activate_role',
  array['uuid', 'uuid', 'uuid', 'bigint', 'text', 'uuid', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can activate a Role');
select ok(not exists (
  select 1
  from (values ('provena_worker'), ('authenticated'), ('anon'), ('service_role'),
    ('provena_backup')) as runtime_role(role_name)
  cross join (values
    ('private.load_role_activation(uuid, uuid, uuid)'),
    ('private.activate_role(uuid, uuid, uuid, bigint, text, uuid, uuid, uuid)')
  ) as door(signature)
  where pg_catalog.has_function_privilege(
    runtime_role.role_name, door.signature, 'EXECUTE')),
  'no other role can call either door');

grant provena_web to postgres with inherit false, set true;

insert into auth.users (id) values ('00000000-0000-4000-8000-000000030101');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status) values
  ('00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
   'role-activation-active@example.test', 'Active Member', 'active');
insert into app.companies (id, name, slug, created_by_member_id) values
  ('00000000-0000-4000-8000-000000030121', 'Activation Test Company',
   'role-activation-company', '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030122', 'Inactive Activation Company',
   'role-activation-inactive-company', '00000000-0000-4000-8000-000000030111');
-- 31 zoneless draft, 32 draft with a stored zone, 33 draft with an unapproved
-- Role Brain, 34 active, 35 paused, 36 archived, 37 draft in an archived
-- Company, 38 draft with no Role Brain, 39 draft for a stale lock, 40 draft whose
-- Role Brain moves, 41 draft for a replay that outlives the Role's state.
insert into app.roles (id, company_id, title, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000030131', '00000000-0000-4000-8000-000000030121',
   'Zoneless Draft', null, '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030132', '00000000-0000-4000-8000-000000030121',
   'Zoned Draft', 'America/Toronto', '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030133', '00000000-0000-4000-8000-000000030121',
   'Unapproved Brain Draft', 'America/Toronto', '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030137', '00000000-0000-4000-8000-000000030122',
   'Inactive Company Draft', 'America/Toronto', '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030138', '00000000-0000-4000-8000-000000030121',
   'No Brain Draft', 'America/Toronto', '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030139', '00000000-0000-4000-8000-000000030121',
   'Stale Lock Draft', 'America/Toronto', '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030140', '00000000-0000-4000-8000-000000030121',
   'Moving Brain Draft', 'America/Toronto', '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030141', '00000000-0000-4000-8000-000000030121',
   'Replay Draft', 'America/Toronto', '00000000-0000-4000-8000-000000030111');
insert into app.roles (id, company_id, title, status, time_zone, activated_at,
  paused_at, archived_at, created_by_member_id) values
  ('00000000-0000-4000-8000-000000030134', '00000000-0000-4000-8000-000000030121',
   'Active Role', 'active', 'America/Toronto', pg_catalog.now(), null, null,
   '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030135', '00000000-0000-4000-8000-000000030121',
   'Paused Role', 'paused', 'America/Toronto', pg_catalog.now(), pg_catalog.now(), null,
   '00000000-0000-4000-8000-000000030111'),
  ('00000000-0000-4000-8000-000000030136', '00000000-0000-4000-8000-000000030121',
   'Archived Role', 'archived', 'America/Toronto', pg_catalog.now(), null, pg_catalog.now(),
   '00000000-0000-4000-8000-000000030111');
update app.companies set status = 'archived', archived_at = pg_catalog.now()
where id = '00000000-0000-4000-8000-000000030122';

insert into app.role_brains (id, role_id) values
  ('00000000-0000-4000-8000-000000030151', '00000000-0000-4000-8000-000000030131'),
  ('00000000-0000-4000-8000-000000030152', '00000000-0000-4000-8000-000000030132'),
  ('00000000-0000-4000-8000-000000030153', '00000000-0000-4000-8000-000000030133'),
  ('00000000-0000-4000-8000-000000030154', '00000000-0000-4000-8000-000000030134'),
  ('00000000-0000-4000-8000-000000030155', '00000000-0000-4000-8000-000000030135'),
  ('00000000-0000-4000-8000-000000030156', '00000000-0000-4000-8000-000000030136'),
  ('00000000-0000-4000-8000-000000030157', '00000000-0000-4000-8000-000000030137'),
  ('00000000-0000-4000-8000-000000030159', '00000000-0000-4000-8000-000000030139'),
  ('00000000-0000-4000-8000-000000030160', '00000000-0000-4000-8000-000000030140'),
  ('00000000-0000-4000-8000-000000030161', '00000000-0000-4000-8000-000000030141');
-- Each Role Brain's first version has its own id plus 100: 030151 holds 030251.
insert into app.role_brain_versions (id, role_brain_id, version_number, source,
  schema_version, content_checksum, section_coverage_json, created_by_member_id)
select ('00000000-0000-4000-8000-' || pg_catalog.lpad(
    (pg_catalog.substr(brain.id::text, 25)::bigint + 100)::text, 12, '0'))::uuid, brain.id, 1, 'human_edit', 1,
  'role-activation-fixture', '{}'::jsonb, '00000000-0000-4000-8000-000000030111'
from app.role_brains as brain
where brain.id::text like '00000000-0000-4000-8000-0000000301%';
-- Every Role Brain is approved except 33, whose current version was never approved.
update app.role_brains as brain
set current_version_id = ('00000000-0000-4000-8000-' || pg_catalog.lpad(
    (pg_catalog.substr(brain.id::text, 25)::bigint + 100)::text, 12, '0'))::uuid,
    latest_approved_version_id = case
      when brain.id = '00000000-0000-4000-8000-000000030153' then null
      else ('00000000-0000-4000-8000-' || pg_catalog.lpad(
    (pg_catalog.substr(brain.id::text, 25)::bigint + 100)::text, 12, '0'))::uuid end
where brain.id::text like '00000000-0000-4000-8000-0000000301%';
reset role;

-- Counts of what an activation must never write.
create temporary table baseline on commit drop as
select
  (select pg_catalog.count(*) from app.outbox_events) as outbox_count,
  (select pg_catalog.count(*) from app.strategy_versions) as strategy_version_count,
  (select pg_catalog.count(*) from app.sourcing_runs) as run_count,
  (select pg_catalog.count(*) from app.campaigns) as campaign_count;
grant select on baseline to provena_migrator;

set local role provena_web;

select is((select outcome || ':' || readiness || ':' || coalesce(time_zone, 'none')
  from private.load_role_activation('00000000-0000-4000-8000-000000030111',
    '00000000-0000-4000-8000-000000030101', '00000000-0000-4000-8000-000000030131')),
  'loaded:time_zone_missing:none',
  'a Role with no stored zone reads as missing a time zone');
select is((select readiness from private.load_role_activation(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030132')),
  'ready', 'a draft with an approved Role Brain and a zone is ready');
select is((select readiness from private.load_role_activation(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030133')),
  'role_brain_not_approved', 'an unapproved current Role Brain is not ready');
select is((select readiness from private.load_role_activation(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030138')),
  'role_brain_not_approved', 'a Role with no Role Brain is not ready');
select is((select pg_catalog.string_agg(activation.readiness, ',' order by role_ids.n)
  from (values (1, '00000000-0000-4000-8000-000000030134'::uuid),
    (2, '00000000-0000-4000-8000-000000030135'::uuid),
    (3, '00000000-0000-4000-8000-000000030136'::uuid)) as role_ids(n, id)
  cross join lateral private.load_role_activation(
    '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
    role_ids.id) as activation),
  'not_draft,not_draft,not_draft', 'an active, paused or archived Role is not a draft');
select is((select readiness from private.load_role_activation(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030137')),
  'company_inactive', 'a Role of an archived Company is not ready');
select is((select outcome from private.load_role_activation(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030199')),
  'role_not_found', 'an unknown Role is not found');
select is((select outcome from private.load_role_activation(
  '00000000-0000-4000-8000-000000030111', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000030132')),
  'actor_forbidden', 'the read refuses a mismatched Member pair');

-- Refusals, none of which writes.
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', pg_catalog.gen_random_uuid(),
  '00000000-0000-4000-8000-000000030132', 0, 'America/Toronto',
  '00000000-0000-4000-8000-000000030252', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'actor_forbidden', 'a mismatched Member pair is forbidden');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030132', -1, 'America/Toronto',
  '00000000-0000-4000-8000-000000030252', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'invalid_request', 'a negative lock version is an invalid request');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030132', 0, null,
  '00000000-0000-4000-8000-000000030252', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'invalid_request', 'a missing time zone is an invalid request');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030199', 0, 'America/Toronto',
  '00000000-0000-4000-8000-000000030252', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'role_not_found', 'an unknown Role is not found');
select is((select pg_catalog.string_agg(refused.outcome, ',' order by refused.n)
  from (values (1, '00000000-0000-4000-8000-000000030134'::uuid),
    (2, '00000000-0000-4000-8000-000000030135'::uuid),
    (3, '00000000-0000-4000-8000-000000030136'::uuid)) as role_ids(n, id)
  cross join lateral (select role_ids.n, door.outcome
    from private.activate_role('00000000-0000-4000-8000-000000030111',
      '00000000-0000-4000-8000-000000030101', role_ids.id, 0, 'America/Toronto',
      pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
      pg_catalog.gen_random_uuid()) as door) as refused),
  'role_inactive,role_inactive,role_inactive',
  'an active, paused or archived Role is refused as inactive');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030137', 0, 'America/Toronto',
  '00000000-0000-4000-8000-000000030257', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'company_inactive', 'a Role of an archived Company is refused');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030132', 0, 'Mars/Olympus_Mons',
  '00000000-0000-4000-8000-000000030252', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'time_zone_missing', 'a time zone Postgres does not know is refused');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030133', 0, 'America/Toronto',
  '00000000-0000-4000-8000-000000030253', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'role_brain_not_approved', 'an unapproved Role Brain is refused');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030138', 0, 'America/Toronto',
  pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'role_brain_not_approved', 'a Role with no Role Brain is refused');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030139', 5, 'America/Toronto',
  '00000000-0000-4000-8000-000000030259', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'conflict', 'a stale Role lock version is a conflict');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030140', 0, 'America/Toronto',
  '00000000-0000-4000-8000-000000030270', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'conflict', 'a Role Brain version the card did not show is a conflict');

reset role;
select is((select pg_catalog.count(*)::integer from app.roles
  where id in ('00000000-0000-4000-8000-000000030132', '00000000-0000-4000-8000-000000030133',
    '00000000-0000-4000-8000-000000030137', '00000000-0000-4000-8000-000000030138',
    '00000000-0000-4000-8000-000000030139', '00000000-0000-4000-8000-000000030140')
    and status = 'draft' and lock_version = 0 and activated_at is null),
  6, 'every refused draft is still a draft at its first lock version');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'role.activated'
    and resource_id::text like '00000000-0000-4000-8000-0000000301%'),
  0, 'a refusal writes no audit row');
select is((select pg_catalog.count(*)::integer from app.idempotency_records
  where scope like 'role.activate:%'), 0, 'a refusal records no idempotency row');
set local role provena_web;

-- The happy path stores the reviewed zone, so a zoneless Role activates.
select is((select outcome || ':' || role_lock_version::text from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030131', 0, 'America/Chicago',
  '00000000-0000-4000-8000-000000030251', '00000000-0000-4000-8000-000000030801',
  '00000000-0000-4000-8000-000000030802')),
  'activated:1', 'a draft Role with an approved Role Brain activates');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030131', 0, 'America/Chicago',
  '00000000-0000-4000-8000-000000030251', '00000000-0000-4000-8000-000000030801',
  '00000000-0000-4000-8000-000000030803')),
  'replayed', 'the same key and request replays the activation');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030131', 0, 'Asia/Tokyo',
  '00000000-0000-4000-8000-000000030251', '00000000-0000-4000-8000-000000030801',
  '00000000-0000-4000-8000-000000030804')),
  'conflict', 'the same key with another time zone is a conflict');
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030131', 0, 'America/Chicago',
  '00000000-0000-4000-8000-000000030251', pg_catalog.gen_random_uuid(),
  pg_catalog.gen_random_uuid())),
  'role_inactive', 'a fresh key on the now active Role is refused as inactive');

-- A replay answers for what the first attempt did even after the Role moved on.
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030141', 0, 'Europe/London',
  '00000000-0000-4000-8000-000000030261', '00000000-0000-4000-8000-000000030805',
  '00000000-0000-4000-8000-000000030806')),
  'activated', 'a draft Role with a stored zone activates with the reviewed one');
set local role provena_migrator;
update app.roles set status = 'archived', archived_at = pg_catalog.now()
where id = '00000000-0000-4000-8000-000000030141';
set local role provena_web;
select is((select outcome from private.activate_role(
  '00000000-0000-4000-8000-000000030111', '00000000-0000-4000-8000-000000030101',
  '00000000-0000-4000-8000-000000030141', 0, 'Europe/London',
  '00000000-0000-4000-8000-000000030261', '00000000-0000-4000-8000-000000030805',
  '00000000-0000-4000-8000-000000030807')),
  'replayed', 'a retry after a crash still reports the activation its first attempt made');

reset role;
select is((select status::text || ':' || time_zone || ':' || lock_version::text
    || ':' || (activated_at is not null)::text
  from app.roles where id = '00000000-0000-4000-8000-000000030131'),
  'active:America/Chicago:1:true',
  'activation stores the status, the reviewed zone, the activation time and the next lock version');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'role.activated'
    and resource_id = '00000000-0000-4000-8000-000000030131'
    and actor_kind = 'member'
    and member_id = '00000000-0000-4000-8000-000000030111'
    and request_id = '00000000-0000-4000-8000-000000030801'
    and correlation_id = '00000000-0000-4000-8000-000000030802'
    and before_json = '{"status":"draft","lockVersion":0,"timeZone":null}'::jsonb
    and after_json = '{"status":"active","lockVersion":1,"timeZone":"America/Chicago"}'::jsonb),
  1, 'exactly one audit row records the change, attributed to the key and the correlation');
select is((select pg_catalog.count(*)::integer from app.idempotency_records
  where scope = 'role.activate:00000000-0000-4000-8000-000000030111:00000000-0000-4000-8000-000000030131'
    and status = 'completed' and resource_type = 'role'),
  1, 'the activation is recorded once under its key');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'role.activated' and resource_id = '00000000-0000-4000-8000-000000030131'),
  1, 'a replay and a conflict write no second audit row');
select is((select
    (select pg_catalog.count(*) from app.outbox_events) = baseline.outbox_count
    and (select pg_catalog.count(*) from app.strategy_versions) = baseline.strategy_version_count
    and (select pg_catalog.count(*) from app.sourcing_runs) = baseline.run_count
    and (select pg_catalog.count(*) from app.campaigns) = baseline.campaign_count
  from baseline),
  true, 'activation writes no outbox row, strategy version, run or campaign');

select * from finish();
rollback;
