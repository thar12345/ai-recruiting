-- PRO-575: the chat pilot enrollment table, its operator switch, the web read of
-- the actor's own enrollment and the side-effect-free conversation head.
begin;

select plan(61);

-- Fixture ids: 278xx. Auth users 01-03, Members 11-13 (A and B are active, R is
-- revoked), Company 21, Role 31, conversations 51 (A, private) and 52 (B, link).

create function pg_temp.denied(statement text) returns boolean
language plpgsql as $$
begin
  execute statement;
  return false;
exception when insufficient_privilege then
  return true;
end
$$;

-- 1. The revision row. Nothing older reads the table, so the floor holds.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261113230400'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the chat pilot revision keeps the previous runtime floor');

-- 2. The table: key, foreign key, RLS, no runtime privilege, backup read only.
select ok(pg_catalog.to_regclass('app.chat_pilot_members') is not null,
  'the pilot table exists');
select ok(exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.chat_pilot_members'::pg_catalog.regclass
    and constraint_row.conname = 'chat_pilot_members_pkey'
    and constraint_row.contype = 'p'),
  'the Member id is the primary key');
select ok(exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.chat_pilot_members'::pg_catalog.regclass
    and constraint_row.conname = 'chat_pilot_members_member_fkey'
    and constraint_row.contype = 'f'
    and constraint_row.confrelid = 'app.members'::pg_catalog.regclass
    and constraint_row.confdeltype = 'r'),
  'the Member foreign key restricts deletes');
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.chat_pilot_members'::pg_catalog.regclass),
  'row-level security is enabled on the pilot table');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('service_role'), ('provena_release_operator')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.chat_pilot_members'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'no runtime or browser role holds a privilege on the pilot table');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.chat_pilot_members', 'select')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.chat_pilot_members', 'insert'),
  'the backup role can only read the pilot table');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.chat_pilot_members'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the pilot table');

-- 3. The doors exist with exactly the signatures callers use.
select has_function('private', 'load_chat_pilot_enrollment',
  array['uuid', 'uuid'], 'the enrollment read door exists');
select ok(pg_catalog.to_regprocedure(
    'private.set_chat_pilot_enrollment(extensions.citext,boolean)') is not null,
  'the operator switch exists');
select has_function('private', 'load_agent_conversation_head',
  array['uuid', 'uuid', 'uuid'], 'the conversation head door exists');

-- 4. EXECUTE: the web runtime on the two read doors, nobody on the switch.
select function_privs_are('private', 'load_chat_pilot_enrollment',
  array['uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read its own enrollment');
select function_privs_are('private', 'load_chat_pilot_enrollment',
  array['uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot read an enrollment');
select function_privs_are('private', 'load_chat_pilot_enrollment',
  array['uuid', 'uuid'], 'authenticated', array[]::text[],
  'the browser role cannot read an enrollment');
select function_privs_are('private', 'load_chat_pilot_enrollment',
  array['uuid', 'uuid'], 'anon', array[]::text[],
  'the anonymous role cannot read an enrollment');
select function_privs_are('private', 'load_agent_conversation_head',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read a conversation head');
select function_privs_are('private', 'load_agent_conversation_head',
  array['uuid', 'uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot read a conversation head');
select function_privs_are('private', 'load_agent_conversation_head',
  array['uuid', 'uuid', 'uuid'], 'authenticated', array[]::text[],
  'the browser role cannot read a conversation head');
select function_privs_are('private', 'load_agent_conversation_head',
  array['uuid', 'uuid', 'uuid'], 'anon', array[]::text[],
  'the anonymous role cannot read a conversation head');
select ok(not pg_catalog.has_function_privilege('provena_web',
    'private.set_chat_pilot_enrollment(extensions.citext,boolean)', 'EXECUTE'),
  'the web runtime cannot switch enrollment');
select ok(not pg_catalog.has_function_privilege('provena_worker',
    'private.set_chat_pilot_enrollment(extensions.citext,boolean)', 'EXECUTE'),
  'the worker runtime cannot switch enrollment');
select ok(not pg_catalog.has_function_privilege('authenticated',
    'private.set_chat_pilot_enrollment(extensions.citext,boolean)', 'EXECUTE'),
  'the browser role cannot switch enrollment');
select ok(not pg_catalog.has_function_privilege('anon',
    'private.set_chat_pilot_enrollment(extensions.citext,boolean)', 'EXECUTE'),
  'the anonymous role cannot switch enrollment');
select ok(not pg_catalog.has_function_privilege('provena_backup',
    'private.set_chat_pilot_enrollment(extensions.citext,boolean)', 'EXECUTE'),
  'the backup role cannot switch enrollment');
select ok(not pg_catalog.has_function_privilege('provena_release_operator',
    'private.set_chat_pilot_enrollment(extensions.citext,boolean)', 'EXECUTE'),
  'the release operator cannot switch enrollment');

-- 5. Fixtures. Auth users first, then app rows as the owner role.
grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000027801'),
  ('00000000-0000-4000-8000-000000027802'),
  ('00000000-0000-4000-8000-000000027803');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027801',
   'pilot-a@example.test', 'Pilot A'),
  ('00000000-0000-4000-8000-000000027812', '00000000-0000-4000-8000-000000027802',
   'pilot-b@example.test', 'Pilot B');
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000027813', '00000000-0000-4000-8000-000000027803',
   'pilot-r@example.test', 'Pilot R', 'revoked', '2026-10-01 00:00:00+00');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027821', 'Pilot Co', 'pilot-co', 'UTC',
   '00000000-0000-4000-8000-000000027811');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000027831', '00000000-0000-4000-8000-000000027821',
   'Pilot Role', 'active', 'UTC', '00000000-0000-4000-8000-000000027811');
insert into app.agent_conversations (id, owner_member_id, title, title_source,
  company_id, role_id, focus_source, last_viewed_at, lock_version) values
  ('00000000-0000-4000-8000-000000027851', '00000000-0000-4000-8000-000000027811',
   'Pilot chat', 'member', '00000000-0000-4000-8000-000000027821',
   '00000000-0000-4000-8000-000000027831', 'agent', '2026-01-01 00:00:00+00', 7);
insert into app.agent_conversations (id, owner_member_id, visibility) values
  ('00000000-0000-4000-8000-000000027852', '00000000-0000-4000-8000-000000027812', 'link');

-- 6. The operator switch, run as the table owner like the script does.
select is((select to_jsonb(result)->>'outcome' from private.set_chat_pilot_enrollment(
    'pilot-a@example.test', true) as result),
  'enrolled', 'enrolling an active Member answers enrolled');
select is((select pg_catalog.count(*)::integer from app.chat_pilot_members
  where member_id = '00000000-0000-4000-8000-000000027811'),
  1, 'the enrollment row exists');
select is((select result.member_id from private.set_chat_pilot_enrollment(
    'PILOT-A@Example.Test', true) as result)::text,
  '00000000-0000-4000-8000-000000027811',
  'a second enrollment resolves the Member by its normalized email');
select is((select result.outcome from private.set_chat_pilot_enrollment(
    '  Pilot-A@example.test ', true) as result),
  'already_enrolled', 'enrolling again is a no-op');
select is((select result.outcome from private.set_chat_pilot_enrollment(
    'pilot-a@example.test', false) as result),
  'withdrawn', 'withdrawing an enrolled Member answers withdrawn');
select is((select pg_catalog.count(*)::integer from app.chat_pilot_members),
  0, 'withdrawing deletes the row');
select is((select result.outcome from private.set_chat_pilot_enrollment(
    'pilot-a@example.test', false) as result),
  'not_enrolled', 'withdrawing a Member who is not enrolled is a no-op');
select is((select result.outcome from private.set_chat_pilot_enrollment(
    'nobody@example.test', true) as result),
  'member_not_found', 'an unknown email is not found');
select is((select result.member_id from private.set_chat_pilot_enrollment(
    'nobody@example.test', false) as result),
  null::uuid, 'an unknown email returns no Member id');
select is((select result.outcome from private.set_chat_pilot_enrollment(
    'pilot-r@example.test', true) as result),
  'member_inactive', 'a revoked Member cannot be enrolled');
select is((select pg_catalog.count(*)::integer from app.chat_pilot_members),
  0, 'a refused enrollment writes nothing');
select is((select result.outcome from private.set_chat_pilot_enrollment(
    'not an email', true) as result),
  'invalid_request', 'a malformed email is an invalid request');
select is((select result.outcome from private.set_chat_pilot_enrollment(
    'pilot-a@example.test', null) as result),
  'invalid_request', 'a missing switch value is an invalid request');
select is((select pg_catalog.count(*)::integer from app.chat_pilot_members),
  0, 'invalid requests write nothing');
insert into app.chat_pilot_members (member_id)
values ('00000000-0000-4000-8000-000000027813');
select is((select result.outcome from private.set_chat_pilot_enrollment(
    'pilot-r@example.test', false) as result),
  'withdrawn', 'a revoked Member can still be withdrawn');

-- The audit trail records the two changes made to Member A and the withdrawal
-- of R, as system actions, and never carries an email address.
select is((select pg_catalog.jsonb_agg(audit.action order by audit.action)
  from app.audit_events as audit
  where audit.resource_id = '00000000-0000-4000-8000-000000027811'
    and audit.action like 'member.chat_pilot_%'),
  '["member.chat_pilot_enrolled", "member.chat_pilot_withdrawn"]'::jsonb,
  'only real changes are audited, once each');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action like 'member.chat_pilot_%'
    and audit.resource_type = 'member'
    and audit.actor_kind = 'system'::app.actor_kind
    and audit.member_id is null
    and audit.after_json in ('{"chatPilot": true}'::jsonb, '{"chatPilot": false}'::jsonb)
    and audit.after_json::text not like '%example.test%'
    and coalesce(audit.before_json::text, '') not like '%example.test%'),
  3, 'the audit rows are system actions that hold no email');

set local role provena_web;
select ok(pg_temp.denied(
    $$select * from private.set_chat_pilot_enrollment('pilot-b@example.test', true)$$),
  'the web runtime cannot call the operator switch');
select ok(pg_temp.denied($$select 1 from app.chat_pilot_members$$),
  'the web runtime cannot read the table directly');

-- 7. The web read of the actor's own enrollment.
set local role provena_migrator;
insert into app.chat_pilot_members (member_id)
values ('00000000-0000-4000-8000-000000027811');
set local role provena_web;
select is((select to_jsonb(loaded) from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027801') as loaded),
  '{"outcome": "loaded", "enrolled": true}'::jsonb,
  'an enrolled Member reads enrolled');
select is((select to_jsonb(loaded) from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000027812', '00000000-0000-4000-8000-000000027802') as loaded),
  '{"outcome": "loaded", "enrolled": false}'::jsonb,
  'a Member who is not enrolled reads not enrolled');
select is((select loaded.outcome from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000027813', '00000000-0000-4000-8000-000000027803') as loaded),
  'actor_forbidden', 'a revoked Member is forbidden');
select is((select loaded.outcome from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027802') as loaded),
  'actor_forbidden', 'a mismatched auth user is forbidden');
select is((select loaded.enrolled from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027802') as loaded),
  null::boolean, 'a forbidden read says nothing about enrollment');
select is((select loaded.outcome from private.load_chat_pilot_enrollment(
    null, null) as loaded),
  'actor_forbidden', 'a missing actor is forbidden');

-- 8. The conversation head: owner only, no write.
select is((select head.conversation_json from private.load_agent_conversation_head(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027801',
    '00000000-0000-4000-8000-000000027851') as head),
  '{"id": "00000000-0000-4000-8000-000000027851", "lockVersion": "7",
    "companyId": "00000000-0000-4000-8000-000000027821",
    "roleId": "00000000-0000-4000-8000-000000027831", "focusSource": "agent",
    "title": "Pilot chat", "titleSource": "member", "archivedAt": null,
    "visibility": "private"}'::jsonb,
  'the owner reads the head with the lock version as text');
select is((select head.outcome from private.load_agent_conversation_head(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027801',
    '00000000-0000-4000-8000-000000027851') as head),
  'loaded', 'the owner head outcome is loaded');
select is((select head.outcome from private.load_agent_conversation_head(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027801',
    '00000000-0000-4000-8000-000000027852') as head),
  'not_found', 'a non-owner gets not_found even for a link conversation');
select is((select head.conversation_json from private.load_agent_conversation_head(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027801',
    '00000000-0000-4000-8000-000000027852') as head),
  null::jsonb, 'a refused head carries no data');
select is((select head.outcome from private.load_agent_conversation_head(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027801',
    '00000000-0000-4000-8000-000000027899') as head),
  'not_found', 'an unknown conversation is not found');
select is((select head.outcome from private.load_agent_conversation_head(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027801',
    null) as head),
  'invalid_request', 'a missing conversation id is an invalid request');
select is((select head.outcome from private.load_agent_conversation_head(
    '00000000-0000-4000-8000-000000027813', '00000000-0000-4000-8000-000000027803',
    '00000000-0000-4000-8000-000000027851') as head),
  'actor_forbidden', 'a revoked Member is forbidden');
select is((select head.outcome from private.load_agent_conversation_head(
    '00000000-0000-4000-8000-000000027811', '00000000-0000-4000-8000-000000027802',
    '00000000-0000-4000-8000-000000027851') as head),
  'actor_forbidden', 'a mismatched auth user is forbidden');
select is((select head.outcome from private.load_agent_conversation_head(
    '00000000-0000-4000-8000-000000027812', '00000000-0000-4000-8000-000000027802',
    '00000000-0000-4000-8000-000000027851') as head),
  'not_found', 'another active Member cannot read a private conversation');

set local role provena_migrator;
select is((select conversation_row.last_viewed_at
    from app.agent_conversations as conversation_row
    where conversation_row.id = '00000000-0000-4000-8000-000000027851'),
  '2026-01-01 00:00:00+00'::timestamptz,
  'reading the head never advances last_viewed_at');
select is((select conversation_row.lock_version
    from app.agent_conversations as conversation_row
    where conversation_row.id = '00000000-0000-4000-8000-000000027851'),
  7::bigint, 'reading the head never moves the lock version');

select * from finish();
rollback;
