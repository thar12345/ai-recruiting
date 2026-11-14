-- PRO-591: the switch that gives every active Member the chat, the pilot read
-- that now honours it, the operator door that flips it, the owner's find door
-- for a Role's chat, and the proof that none of it removes a row.
begin;

select plan(82);

-- Fixture ids: 298xx. Auth users 01-04, Members 11-13 (A and B are active, R is
-- revoked), 14 (C, active, no chat). Companies 21 (active) and 22 (archived),
-- Roles 31 and 33 on the active Company and 32 on the archived one.
-- Conversations: A owns 51 (older), 52 (newer) and 53 (newest, archived) about
-- Role 31 and 54 with no focus; B owns 55 about Role 31, shared by link.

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
  where revision.revision = '20261114101100'
    and revision.minimum_runtime_revision = '20261101021046'
    and revision.release_sha is null),
  'the chat rollout revision keeps the previous runtime floor');

-- 2. The table: one seeded row, a singleton key, RLS, backup read only.
select ok(pg_catalog.to_regclass('app.chat_rollout_policy') is not null,
  'the policy table exists');
select ok(exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.chat_rollout_policy'::pg_catalog.regclass
    and constraint_row.conname = 'chat_rollout_policy_pkey'
    and constraint_row.contype = 'p'),
  'the singleton column is the primary key');
select ok(exists (select 1 from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.chat_rollout_policy'::pg_catalog.regclass
    and constraint_row.conname = 'chat_rollout_policy_singleton_check'
    and constraint_row.contype = 'c'),
  'the singleton check exists');
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.chat_rollout_policy'::pg_catalog.regclass),
  'row-level security is enabled on the policy table');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker'), ('authenticated'),
    ('anon'), ('service_role'), ('provena_release_operator')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.chat_rollout_policy'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'no runtime or browser role holds a privilege on the policy table');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.chat_rollout_policy', 'select')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.chat_rollout_policy', 'insert')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.chat_rollout_policy', 'update'),
  'the backup role can only read the policy table');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.chat_rollout_policy'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the policy table');
select is((select pg_catalog.count(*)::integer from app.chat_rollout_policy),
  1, 'the policy table holds exactly one row');
select ok((select policy_row.singleton and policy_row.everyone_since is null
  from app.chat_rollout_policy as policy_row),
  'the seeded row is pilot only');

-- 3. The doors exist with the signatures callers use.
select has_function('private', 'load_chat_pilot_enrollment',
  array['uuid', 'uuid'], 'the enrollment read door still exists');
select has_function('private', 'set_chat_rollout',
  array['boolean'], 'the operator switch exists');
select has_function('private', 'find_agent_conversation_for_role',
  array['uuid', 'uuid', 'uuid'], 'the find door exists');

-- 4. EXECUTE: the web runtime on the two reads, nobody on the switch.
select function_privs_are('private', 'load_chat_pilot_enrollment',
  array['uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can still read its own enrollment');
select function_privs_are('private', 'load_chat_pilot_enrollment',
  array['uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot read an enrollment');
select function_privs_are('private', 'find_agent_conversation_for_role',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can find a Role''s chat');
select function_privs_are('private', 'find_agent_conversation_for_role',
  array['uuid', 'uuid', 'uuid'], 'provena_worker', array[]::text[],
  'the worker runtime cannot find a Role''s chat');
select function_privs_are('private', 'find_agent_conversation_for_role',
  array['uuid', 'uuid', 'uuid'], 'authenticated', array[]::text[],
  'the browser role cannot find a Role''s chat');
select function_privs_are('private', 'find_agent_conversation_for_role',
  array['uuid', 'uuid', 'uuid'], 'anon', array[]::text[],
  'the anonymous role cannot find a Role''s chat');
select ok(not pg_catalog.has_function_privilege('provena_web',
    'private.set_chat_rollout(boolean)', 'EXECUTE'),
  'the web runtime cannot switch the rollout');
select ok(not pg_catalog.has_function_privilege('provena_worker',
    'private.set_chat_rollout(boolean)', 'EXECUTE'),
  'the worker runtime cannot switch the rollout');
select ok(not pg_catalog.has_function_privilege('authenticated',
    'private.set_chat_rollout(boolean)', 'EXECUTE'),
  'the browser role cannot switch the rollout');
select ok(not pg_catalog.has_function_privilege('anon',
    'private.set_chat_rollout(boolean)', 'EXECUTE'),
  'the anonymous role cannot switch the rollout');
select ok(not pg_catalog.has_function_privilege('provena_backup',
    'private.set_chat_rollout(boolean)', 'EXECUTE'),
  'the backup role cannot switch the rollout');
select ok(not pg_catalog.has_function_privilege('provena_release_operator',
    'private.set_chat_rollout(boolean)', 'EXECUTE'),
  'the release operator cannot switch the rollout');

-- 5. Fixtures. Auth users first, then app rows as the owner role.
grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000029801'),
  ('00000000-0000-4000-8000-000000029802'),
  ('00000000-0000-4000-8000-000000029803'),
  ('00000000-0000-4000-8000-000000029804');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  ('00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801',
   'rollout-a@example.test', 'Rollout A'),
  ('00000000-0000-4000-8000-000000029812', '00000000-0000-4000-8000-000000029802',
   'rollout-b@example.test', 'Rollout B'),
  ('00000000-0000-4000-8000-000000029814', '00000000-0000-4000-8000-000000029804',
   'rollout-c@example.test', 'Rollout C');
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000029813', '00000000-0000-4000-8000-000000029803',
   'rollout-r@example.test', 'Rollout R', 'revoked', '2026-10-01 00:00:00+00');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029821', 'Rollout Co', 'rollout-co', 'UTC',
   '00000000-0000-4000-8000-000000029811'),
  ('00000000-0000-4000-8000-000000029822', 'Rollout Archived Co', 'rollout-archived-co', 'UTC',
   '00000000-0000-4000-8000-000000029811');
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  ('00000000-0000-4000-8000-000000029831', '00000000-0000-4000-8000-000000029821',
   'Rollout Role', 'active', 'UTC', '00000000-0000-4000-8000-000000029811'),
  ('00000000-0000-4000-8000-000000029832', '00000000-0000-4000-8000-000000029822',
   'Rollout Archived Role', 'active', 'UTC', '00000000-0000-4000-8000-000000029811'),
  ('00000000-0000-4000-8000-000000029833', '00000000-0000-4000-8000-000000029821',
   'Rollout Quiet Role', 'active', 'UTC', '00000000-0000-4000-8000-000000029811');
update app.companies
set status = 'archived'::app.company_status,
  archived_at = pg_catalog.transaction_timestamp()
where id = '00000000-0000-4000-8000-000000029822';
insert into app.agent_conversations (id, owner_member_id, company_id, role_id,
  focus_source, last_activity_at) values
  ('00000000-0000-4000-8000-000000029851', '00000000-0000-4000-8000-000000029811',
   '00000000-0000-4000-8000-000000029821', '00000000-0000-4000-8000-000000029831',
   'member', '2026-01-01 00:00:00+00'),
  ('00000000-0000-4000-8000-000000029852', '00000000-0000-4000-8000-000000029811',
   '00000000-0000-4000-8000-000000029821', '00000000-0000-4000-8000-000000029831',
   'agent', '2026-02-01 00:00:00+00');
insert into app.agent_conversations (id, owner_member_id, company_id, role_id,
  focus_source, last_activity_at, archived_at, archived_by_member_id) values
  ('00000000-0000-4000-8000-000000029853', '00000000-0000-4000-8000-000000029811',
   '00000000-0000-4000-8000-000000029821', '00000000-0000-4000-8000-000000029831',
   'member', '2026-03-01 00:00:00+00', '2026-03-02 00:00:00+00',
   '00000000-0000-4000-8000-000000029811');
insert into app.agent_conversations (id, owner_member_id, last_activity_at) values
  ('00000000-0000-4000-8000-000000029854', '00000000-0000-4000-8000-000000029811',
   '2026-04-01 00:00:00+00');
insert into app.agent_conversations (id, owner_member_id, company_id, role_id,
  focus_source, visibility, last_activity_at) values
  ('00000000-0000-4000-8000-000000029855', '00000000-0000-4000-8000-000000029812',
   '00000000-0000-4000-8000-000000029821', '00000000-0000-4000-8000-000000029831',
   'member', 'link', '2026-05-01 00:00:00+00');

select throws_ok(
  $$insert into app.chat_rollout_policy (singleton) values (false)$$,
  '23514', null, 'a second row cannot be added with another key');
select throws_ok(
  $$insert into app.chat_rollout_policy (singleton) values (true)$$,
  '23505', null, 'a second row cannot be added with the same key');

-- 6. The row-count snapshot every later step must leave intact. Counted as the
-- owner, so a table the web runtime cannot see still counts.
create function pg_temp.strict_tables() returns text[]
language sql as $$
  select array[
    'strategies', 'strategy_versions', 'strategy_criteria', 'strategy_approvals',
    'sourcing_chat_turns', 'sourcing_strategy_analysis_suggestions',
    'sourcing_runs', 'sourcing_run_pages', 'sourcing_run_results',
    'candidate_evaluations', 'criterion_evaluations', 'imports', 'import_rows',
    'review_actions', 'criterion_verdict_corrections', 'review_bulk_operations',
    'candidacies', 'candidate_state_events', 'people', 'person_profile_snapshots',
    'messages', 'message_drafts', 'replies',
    'sourcing_label_samples', 'sourcing_sample_labels', 'training_dataset_releases',
    'agent_conversations', 'agent_turns', 'agent_messages', 'agent_sourcing_briefs',
    'agent_tool_calls', 'agent_proposed_actions', 'agent_job_watches',
    'chat_pilot_members', 'audit_events']
$$;
create function pg_temp.count_rows(table_name text) returns bigint
language plpgsql as $$
declare row_total bigint;
begin
  execute pg_catalog.format('select pg_catalog.count(*) from app.%I', table_name)
    into row_total;
  return row_total;
end
$$;
create temp table row_counts_before as
  select strict_name as table_name, pg_temp.count_rows(strict_name) as row_total
  from pg_catalog.unnest(pg_temp.strict_tables()) as strict_name;
select is((select pg_catalog.count(*)::integer from row_counts_before),
  35, 'the snapshot covers every strict table');
select ok((select row_total >= 5 from row_counts_before
    where table_name = 'agent_conversations'),
  'the snapshot is not empty where the fixtures wrote rows');

-- 7. The operator switch, run as the table owner like the script does.
select is((select result.outcome from private.set_chat_rollout(null) as result),
  'invalid_request', 'a missing switch value is an invalid request');
select is((select result.outcome from private.set_chat_rollout(false) as result),
  'already_pilot_only', 'turning off a switch that is off is a no-op');
select ok((select policy_row.everyone_since is null from app.chat_rollout_policy as policy_row),
  'a refused or unchanged switch leaves pilot only');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action like 'chat.rollout_%'
    and audit.occurred_at = pg_catalog.transaction_timestamp()),
  0, 'a refused or unchanged switch writes no audit row');
select is((select result.outcome from private.set_chat_rollout(true) as result),
  'everyone_enabled', 'turning on the switch answers everyone_enabled');
select ok((select policy_row.everyone_since is not null from app.chat_rollout_policy as policy_row),
  'the switch records when everyone started');
select is((select pg_catalog.count(*)::integer from app.chat_rollout_policy),
  1, 'turning the switch on keeps one row');
select is((select result.outcome from private.set_chat_rollout(true) as result),
  'already_everyone', 'turning on a switch that is on is a no-op');
select is((select result.outcome from private.set_chat_rollout(false) as result),
  'pilot_only', 'turning the switch off answers pilot_only');
select ok((select policy_row.everyone_since is null from app.chat_rollout_policy as policy_row),
  'turning the switch off clears the start time');
select is((select pg_catalog.jsonb_agg(audit.action order by audit.action)
  from app.audit_events as audit
  where audit.action like 'chat.rollout_%'
    and audit.occurred_at = pg_catalog.transaction_timestamp()),
  '["chat.rollout_everyone_disabled", "chat.rollout_everyone_enabled"]'::jsonb,
  'only real changes are audited, once each');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action like 'chat.rollout_%'
    and audit.occurred_at = pg_catalog.transaction_timestamp()
    and audit.resource_type = 'chat_rollout'
    and audit.resource_id is null
    and audit.actor_kind = 'system'::app.actor_kind
    and audit.member_id is null
    and audit.after_json in ('{"everyone": true}'::jsonb, '{"everyone": false}'::jsonb)),
  2, 'the audit rows are system actions that hold only the switch value');

set local role provena_web;
select ok(pg_temp.denied($$select * from private.set_chat_rollout(true)$$),
  'the web runtime cannot call the operator switch');
select ok(pg_temp.denied($$select 1 from app.chat_rollout_policy$$),
  'the web runtime cannot read the policy table directly');
set local role provena_worker;
select ok(pg_temp.denied($$select * from private.set_chat_rollout(true)$$),
  'the worker runtime cannot call the operator switch');
set local role provena_migrator;
select ok((select policy_row.everyone_since is null from app.chat_rollout_policy as policy_row),
  'a denied call leaves the switch off');

-- 8. The enrollment read: pilot row, everyone, both, neither.
insert into app.chat_pilot_members (member_id)
values ('00000000-0000-4000-8000-000000029811');
set local role provena_web;
select is((select to_jsonb(loaded) from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801') as loaded),
  '{"outcome": "loaded", "enrolled": true}'::jsonb,
  'a Member with a pilot row is enrolled while the switch is off');
select is((select to_jsonb(loaded) from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029812', '00000000-0000-4000-8000-000000029802') as loaded),
  '{"outcome": "loaded", "enrolled": false}'::jsonb,
  'a Member with no pilot row is not enrolled while the switch is off');

set local role provena_migrator;
select is((select result.outcome from private.set_chat_rollout(true) as result),
  'everyone_enabled', 'the switch goes on');
set local role provena_web;
select is((select to_jsonb(loaded) from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029812', '00000000-0000-4000-8000-000000029802') as loaded),
  '{"outcome": "loaded", "enrolled": true}'::jsonb,
  'a Member with no pilot row is enrolled once the switch is on');
select is((select to_jsonb(loaded) from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801') as loaded),
  '{"outcome": "loaded", "enrolled": true}'::jsonb,
  'a Member with both a pilot row and the switch is enrolled');
select is((select loaded.outcome from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029813', '00000000-0000-4000-8000-000000029803') as loaded),
  'actor_forbidden', 'a revoked Member is forbidden even with everyone on');
select is((select loaded.enrolled from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029813', '00000000-0000-4000-8000-000000029803') as loaded),
  null::boolean, 'a forbidden read says nothing about enrollment');
select is((select loaded.outcome from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029812', '00000000-0000-4000-8000-000000029801') as loaded),
  'actor_forbidden', 'a mismatched auth user is forbidden even with everyone on');
select is((select loaded.outcome from private.load_chat_pilot_enrollment(
    null, null) as loaded),
  'actor_forbidden', 'a missing actor is forbidden even with everyone on');

set local role provena_migrator;
select is((select result.outcome from private.set_chat_rollout(false) as result),
  'pilot_only', 'the switch goes back to pilot only');
set local role provena_web;
select is((select loaded.enrolled from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029812', '00000000-0000-4000-8000-000000029802') as loaded),
  false, 'turning the switch off takes the chat away from a Member with no pilot row');
select is((select loaded.enrolled from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801') as loaded),
  true, 'turning the switch off keeps a Member with a pilot row');

-- A missing policy row means pilot only, never everyone.
set local role provena_migrator;
delete from app.chat_rollout_policy;
set local role provena_web;
select is((select loaded.enrolled from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029812', '00000000-0000-4000-8000-000000029802') as loaded),
  false, 'a missing policy row means pilot only');
select is((select loaded.enrolled from private.load_chat_pilot_enrollment(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801') as loaded),
  true, 'a missing policy row keeps the pilot Members');
set local role provena_migrator;
select throws_ok($$select * from private.set_chat_rollout(true)$$, '55000', null,
  'the operator switch refuses to guess when the policy row is missing');
insert into app.chat_rollout_policy (singleton, everyone_since) values (true, null);

-- 9. The find door: the actor's own newest chat about the Role.
set local role provena_web;
select is((select to_jsonb(found) from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801',
    '00000000-0000-4000-8000-000000029831') as found),
  '{"outcome": "loaded", "conversation_id": "00000000-0000-4000-8000-000000029852"}'::jsonb,
  'the owner gets the newest chat that is not archived');
select is((select found.conversation_id from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029812', '00000000-0000-4000-8000-000000029802',
    '00000000-0000-4000-8000-000000029831') as found)::text,
  '00000000-0000-4000-8000-000000029855',
  'another Member gets only their own chat about the Role');
select is((select found.conversation_id from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029814', '00000000-0000-4000-8000-000000029804',
    '00000000-0000-4000-8000-000000029831') as found),
  null::uuid, 'a Member with no chat about the Role gets none, not another Member''s chat');
select is((select found.outcome from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029814', '00000000-0000-4000-8000-000000029804',
    '00000000-0000-4000-8000-000000029831') as found),
  'loaded', 'no chat is still a loaded answer');
select is((select found.conversation_id from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801',
    '00000000-0000-4000-8000-000000029833') as found),
  null::uuid, 'a Role with no chat gets none');
select is((select found.outcome from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801',
    '00000000-0000-4000-8000-000000029832') as found),
  'role_not_found', 'a Role of an archived Company is not found');
select is((select found.conversation_id from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801',
    '00000000-0000-4000-8000-000000029832') as found),
  null::uuid, 'a refused find carries no conversation');
select is((select found.outcome from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801',
    '00000000-0000-4000-8000-000000029899') as found),
  'role_not_found', 'an unknown Role is not found');
select is((select found.outcome from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801',
    null) as found),
  'invalid_request', 'a missing Role id is an invalid request');
select is((select found.outcome from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029813', '00000000-0000-4000-8000-000000029803',
    '00000000-0000-4000-8000-000000029831') as found),
  'actor_forbidden', 'a revoked Member is forbidden');
select is((select found.outcome from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029802',
    '00000000-0000-4000-8000-000000029831') as found),
  'actor_forbidden', 'a mismatched auth user is forbidden');
select is((select found.outcome from private.find_agent_conversation_for_role(
    null, null, '00000000-0000-4000-8000-000000029831') as found),
  'actor_forbidden', 'a missing actor is forbidden');

-- Archiving the newest chat moves the answer to the one before it.
set local role provena_migrator;
update app.agent_conversations
set archived_at = '2026-05-02 00:00:00+00',
  archived_by_member_id = '00000000-0000-4000-8000-000000029811'
where id = '00000000-0000-4000-8000-000000029852';
set local role provena_web;
select is((select found.conversation_id from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801',
    '00000000-0000-4000-8000-000000029831') as found)::text,
  '00000000-0000-4000-8000-000000029851',
  'an archived chat is skipped for the next newest');

-- A newer activity time wins over an older one, whatever the creation order.
set local role provena_migrator;
update app.agent_conversations
set last_activity_at = '2026-06-01 00:00:00+00'
where id = '00000000-0000-4000-8000-000000029851';
insert into app.agent_conversations (id, owner_member_id, company_id, role_id,
  focus_source, last_activity_at) values
  ('00000000-0000-4000-8000-000000029856', '00000000-0000-4000-8000-000000029811',
   '00000000-0000-4000-8000-000000029821', '00000000-0000-4000-8000-000000029831',
   'member', '2026-05-15 00:00:00+00');
set local role provena_web;
select is((select found.conversation_id from private.find_agent_conversation_for_role(
    '00000000-0000-4000-8000-000000029811', '00000000-0000-4000-8000-000000029801',
    '00000000-0000-4000-8000-000000029831') as found)::text,
  '00000000-0000-4000-8000-000000029851',
  'the newest by last activity wins');

-- 10. No row was removed by any step above.
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer
  from row_counts_before as before_row
  where pg_temp.count_rows(before_row.table_name) < before_row.row_total),
  0, 'no strict table has fewer rows after enrolling, switching and finding');
select is((select pg_catalog.count(*)::integer
  from row_counts_before as before_row
  where before_row.table_name not in ('audit_events', 'chat_pilot_members', 'agent_conversations')
    and pg_temp.count_rows(before_row.table_name) <> before_row.row_total),
  0, 'every strict table but the audit trail, the pilot rows and the fixtures keeps its exact count');
select ok(pg_temp.count_rows('audit_events') >=
    (select row_total + 4 from row_counts_before where table_name = 'audit_events'),
  'the audit trail only grew, by the rollout changes');

-- Withdrawing a Member and flipping the switch back remove no chat either.
select is((select result.outcome from private.set_chat_pilot_enrollment(
    'rollout-a@example.test', false) as result),
  'withdrawn', 'a pilot Member can be withdrawn');
select is((select result.outcome from private.set_chat_rollout(true) as result),
  'everyone_enabled', 'the switch goes on again');
select is((select result.outcome from private.set_chat_rollout(false) as result),
  'pilot_only', 'the switch goes off again');
select is((select pg_catalog.count(*)::integer from app.agent_conversations
  where id::text like '00000000-0000-4000-8000-0000000298%'),
  6, 'withdrawing and switching keep every chat');
select is((select pg_catalog.count(*)::integer from app.chat_rollout_policy),
  1, 'the policy table still holds exactly one row');

select * from finish();
rollback;
