begin;
select plan(43);
grant provena_web, provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000432' || pg_catalog.lpad(n::text, 5, '0'))::uuid
$$;
grant execute on function pg_temp.id(integer) to public;

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261212201451'
    and revision.minimum_runtime_revision = '20261130133859'
    and revision.release_sha is null),
  'the hiring manager edit records an additive revision at the existing floor');

select has_function('private', 'update_role_hiring_manager',
  array['uuid','uuid','uuid','text','text','text','text','uuid'],
  'the hiring manager edit door exists');
select ok((select function_row.prosecdef
    and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
    and function_row.proconfig = array['search_path=""']::text[]
  from pg_catalog.pg_proc as function_row
  where function_row.oid = pg_catalog.to_regprocedure(
    'private.update_role_hiring_manager(uuid,uuid,uuid,text,text,text,text,uuid)')),
  'the door is an empty-path migrator definer');
select function_privs_are('private', 'update_role_hiring_manager',
  array['uuid','uuid','uuid','text','text','text','text','uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can edit a hiring manager');
select function_privs_are('private', 'update_role_hiring_manager',
  array['uuid','uuid','uuid','text','text','text','text','uuid'],
  'provena_worker', array[]::text[], 'the worker cannot edit a hiring manager');
select function_privs_are('private', 'update_role_hiring_manager',
  array['uuid','uuid','uuid','text','text','text','text','uuid'],
  'provena_backup', array[]::text[], 'the backup role cannot edit a hiring manager');
select function_privs_are('private', 'update_role_hiring_manager',
  array['uuid','uuid','uuid','text','text','text','text','uuid'],
  'authenticated', array[]::text[], 'the browser role cannot edit a hiring manager');
select function_privs_are('private', 'update_role_hiring_manager',
  array['uuid','uuid','uuid','text','text','text','text','uuid'],
  'anon', array[]::text[], 'the anonymous role cannot edit a hiring manager');

insert into auth.users (id) values (pg_temp.id(1)), (pg_temp.id(2)), (pg_temp.id(3));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  (pg_temp.id(11), pg_temp.id(1), 'hiring-manager-edit-a@example.test', 'Edit Member A', 'active', null),
  (pg_temp.id(12), pg_temp.id(2), 'hiring-manager-edit-b@example.test', 'Edit Member B', 'revoked',
    pg_catalog.transaction_timestamp()),
  (pg_temp.id(13), pg_temp.id(3), 'hiring-manager-edit-c@example.test', 'Edit Member C', 'active', null);
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.id(21), 'Hiring Manager Edit', 'hiring-manager-edit-432', 'UTC', pg_temp.id(11));
insert into app.roles (id, company_id, title, status, time_zone, archived_at,
  hiring_manager_name, hiring_manager_email, created_by_member_id)
values
  (pg_temp.id(31), pg_temp.id(21), 'Head of GTM', 'active', 'UTC', null,
    null, null, pg_temp.id(11)),
  (pg_temp.id(32), pg_temp.id(21), 'Archived Role', 'archived', 'UTC',
    pg_catalog.transaction_timestamp(), null, 'archived-hm@example.test', pg_temp.id(11)),
  (pg_temp.id(33), pg_temp.id(21), 'Draft Role', 'draft', null, null,
    'Ari Example', 'ari@example.test', pg_temp.id(11)),
  (pg_temp.id(34), pg_temp.id(21), 'Second Role', 'active', 'UTC', null,
    'Ari Example', 'ari@example.test', pg_temp.id(11));
reset role;

create function pg_temp.edit(
  member_n integer, auth_n integer, role_id uuid,
  expected_name text, expected_email text, name text, email text,
  correlation_id uuid default pg_catalog.gen_random_uuid()
) returns text language sql volatile as $$
  select outcome from private.update_role_hiring_manager(
    pg_temp.id(member_n), pg_temp.id(auth_n), role_id,
    expected_name, expected_email, name, email, correlation_id)
$$;
grant execute on function pg_temp.edit(integer, integer, uuid, text, text, text, text, uuid) to public;

set local role provena_web;
select is(pg_temp.edit(12, 2, pg_temp.id(31), null, null, 'Sam Lee', 'sam@example.test'),
  'actor_forbidden', 'a revoked Member cannot edit a hiring manager');
select is(pg_temp.edit(11, 3, pg_temp.id(31), null, null, 'Sam Lee', 'sam@example.test'),
  'actor_forbidden', 'a mismatched Auth pairing cannot edit a hiring manager');
select is(pg_temp.edit(11, 1, pg_temp.id(31), null, null, 'Sam Lee', 'sam@@example.test'),
  'invalid_request', 'an email intake would refuse is refused');
select is(pg_temp.edit(11, 1, pg_temp.id(31), null, null, 'Sam Lee', 'sam lee@example.test'),
  'invalid_request', 'an email with inner whitespace is refused');
select is(pg_temp.edit(11, 1, pg_temp.id(31), null, null, E'Sam\u0001Lee', null),
  'invalid_request', 'a name with a control character is refused');
select is(pg_temp.edit(11, 1, pg_temp.id(31), null, null, pg_catalog.repeat('a', 201), null),
  'invalid_request', 'a name longer than intake allows is refused');
select is(pg_temp.edit(11, 1, null, null, null, 'Sam Lee', null),
  'invalid_request', 'a missing Role id fails closed');
select is(pg_temp.edit(11, 1, pg_temp.id(31), null, null, 'Sam Lee', null, null),
  'invalid_request', 'a missing correlation id fails closed');
select is(pg_temp.edit(11, 1, pg_temp.id(32), null, null, 'Sam Lee', 'sam@example.test'),
  'not_found', 'an archived Role keeps its hiring manager');
select is(pg_temp.edit(11, 1, pg_temp.id(39), null, null, 'Sam Lee', 'sam@example.test'),
  'not_found', 'an unknown Role is not found');
reset role;

select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'role.hiring_manager_updated'
    and resource_id in (pg_temp.id(31), pg_temp.id(32))),
  0, 'no refusal writes an audit row');

set local role provena_web;
select is(pg_temp.edit(11, 1, pg_temp.id(31), null, null,
    E'  Sam Lee\t', ' Sam.Lee@Example.TEST ', pg_temp.id(61)),
  'updated', 'an active Member adds the hiring manager to a Role created without one');
reset role;

select is((select pg_catalog.jsonb_build_array(
      role_row.hiring_manager_name, role_row.hiring_manager_email::text, role_row.lock_version)
    from app.roles as role_row where role_row.id = pg_temp.id(31)),
  '["Sam Lee", "sam.lee@example.test", 1]'::jsonb,
  'the Role stores the trimmed name and the lower-cased email intake would store');
select is((select pg_catalog.jsonb_build_array(
      audit.member_id, audit.correlation_id, audit.before_json, audit.after_json)
    from app.audit_events as audit
    where audit.action = 'role.hiring_manager_updated'
      and audit.resource_type = 'role' and audit.resource_id = pg_temp.id(31)),
  pg_catalog.jsonb_build_array(pg_temp.id(11), pg_temp.id(61), null,
    '{"changedFields": ["hiringManagerName", "hiringManagerEmail"]}'::jsonb),
  'the audit row names the Member and the changed fields without copying values');

set local role provena_web;
select is(pg_temp.edit(11, 1, pg_temp.id(31), null, null, 'Sam Lee', 'sam.lee@example.test'),
  'updated', 'a repeated save of the stored pair is a replay, not a conflict');
reset role;
select is(((select pg_catalog.count(*) from app.audit_events
    where action = 'role.hiring_manager_updated' and resource_id = pg_temp.id(31))
  + (select role_row.lock_version from app.roles as role_row where role_row.id = pg_temp.id(31)))::integer,
  2, 'a replay writes nothing');

set local role provena_web;
select is(pg_temp.edit(11, 1, pg_temp.id(31), null, null, 'Riley Example', 'riley@example.test'),
  'conflict', 'a stale expected pair cannot overwrite the stored hiring manager');
select is(pg_temp.edit(11, 1, pg_temp.id(31), 'Sam Lee', null, 'Riley Example', 'riley@example.test'),
  'conflict', 'a stale expected email alone is a conflict');
reset role;
select is((select pg_catalog.jsonb_build_array(role_row.hiring_manager_name, role_row.hiring_manager_email::text)
    from app.roles as role_row where role_row.id = pg_temp.id(31)),
  '["Sam Lee", "sam.lee@example.test"]'::jsonb, 'a conflict leaves the stored pair alone');

set local role provena_migrator;
insert into app.provider_connections (id, provider, scope_type, scope_key, company_id,
  display_name, status, config_json, capabilities_json, created_by_member_id)
values (pg_temp.id(75), 'calcom', 'company', pg_temp.id(21)::text || ':sam.lee@example.test',
  pg_temp.id(21), 'cal.com', 'pending', '{}', '{}', pg_temp.id(11));
insert into app.booking_connect_invitations (
  id, company_id, email, token_hash, status, provider_connection_id, created_by_member_id,
  correlation_id)
values
  (pg_temp.id(76), pg_temp.id(21), 'sam.lee@example.test', pg_catalog.repeat('e', 64),
    'connecting', pg_temp.id(75), pg_temp.id(11), pg_temp.id(86));
insert into app.booking_connect_invitations (
  id, company_id, email, token_hash, status, created_by_member_id, correlation_id)
values
  (pg_temp.id(71), pg_temp.id(21), 'sam.lee@example.test', pg_catalog.repeat('a', 64),
    'pending', pg_temp.id(11), pg_temp.id(81)),
  (pg_temp.id(72), pg_temp.id(21), 'sam.lee@example.test', pg_catalog.repeat('b', 64),
    'failed', pg_temp.id(11), pg_temp.id(82)),
  (pg_temp.id(74), pg_temp.id(21), 'ari@example.test', pg_catalog.repeat('d', 64),
    'pending', pg_temp.id(11), pg_temp.id(84)),
  (pg_temp.id(78), pg_temp.id(21), 'archived-hm@example.test', pg_catalog.repeat('9', 64),
    'pending', pg_temp.id(11), pg_temp.id(88));
reset role;

set local role provena_web;
select is(pg_temp.edit(11, 1, pg_temp.id(31), 'Sam Lee', 'sam.lee@example.test',
    'Sam Lee', 'sam@example.test', pg_temp.id(62)),
  'updated', 'a Member corrects the email against the current pair');
reset role;
select is((select audit.after_json from app.audit_events as audit
    where audit.action = 'role.hiring_manager_updated' and audit.correlation_id = pg_temp.id(62)),
  '{"changedFields": ["hiringManagerEmail"]}'::jsonb, 'the audit row names only the changed field');
select is((select pg_catalog.jsonb_agg(invitation.status order by invitation.id)
    from app.booking_connect_invitations as invitation
    where invitation.id in (pg_temp.id(71), pg_temp.id(72), pg_temp.id(76))),
  '["pending", "failed", "connecting"]'::jsonb,
  'the edit writes no connect link; the link doors judge them as they are used');

set local role provena_web;
select is(pg_temp.edit(11, 1, pg_temp.id(33), 'Ari Example', 'ari@example.test', 'Ari Example', ' '),
  'updated', 'a draft Role can drop its email and keep its name');
select is(pg_temp.edit(11, 1, pg_temp.id(31), 'Sam Lee', 'sam@example.test', '', null),
  'updated', 'a blank pair clears the hiring manager');
reset role;
select is((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
      role_row.hiring_manager_name, role_row.hiring_manager_email::text) order by role_row.id)
    from app.roles as role_row where role_row.id in (pg_temp.id(31), pg_temp.id(33))),
  '[[null, null], ["Ari Example", null]]'::jsonb, 'blank values are stored as absent, as at intake');
select is((select invitation.status from app.booking_connect_invitations as invitation
    where invitation.id = pg_temp.id(74)),
  'pending', 'a link stays usable while another live Role still names that hiring manager');

create function pg_temp.page(token_hash text) returns text language sql stable as $$
  select (loaded->>'outcome') || coalesce(':' || (loaded->>'status'), '')
  from private.load_booking_connect_invitation(token_hash) as loaded
$$;
create function pg_temp.begin_sign_in(token_hash text, state_hash text) returns text
language sql volatile as $$
  select private.begin_booking_oauth('calcom', token_hash, state_hash,
    'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad('verifier', 22, 'x'))->>'outcome'
$$;
create function pg_temp.setup(invitation_id uuid) returns text language sql volatile as $$
  select private.request_booking_connection_setup(invitation_id, 'calcom', 'api_key',
    'v1.1.' || pg_catalog.repeat('A', 16) || '.' || pg_catalog.rpad('key', 22, 'x'), null)->>'outcome'
$$;
grant execute on function pg_temp.page(text), pg_temp.begin_sign_in(text, text) to public;

set local role provena_web;
select is(pg_temp.page(pg_catalog.repeat('a', 64)), 'unavailable',
  'an unused link for a replaced address shows as unavailable');
select is(pg_temp.page(pg_catalog.repeat('9', 64)), 'unavailable',
  'an unused link for an archived Role''s hiring manager shows as unavailable');
select is(pg_temp.page(pg_catalog.repeat('e', 64)), 'loaded:connecting',
  'a link already connecting keeps its page so its holder can still disconnect');
select is(pg_temp.page(pg_catalog.repeat('d', 64)), 'loaded:pending',
  'a link a live Role still names keeps its page');
select is(pg_temp.begin_sign_in(pg_catalog.repeat('b', 64), pg_catalog.repeat('1', 64)), 'unavailable',
  'a replaced address cannot start a provider sign-in');
select is(pg_temp.begin_sign_in(pg_catalog.repeat('d', 64), pg_catalog.repeat('2', 64)), 'accepted',
  'a live Role''s hiring manager can start a provider sign-in');
set local role provena_migrator;
select is(pg_temp.setup(pg_temp.id(72)), 'unavailable',
  'a link whose address no live Role names cannot start a connection');
select is(pg_temp.setup(pg_temp.id(74)), 'accepted',
  'a link a live Role still names starts its connection');
reset role;
select is((select pg_catalog.count(*)::integer from app.audit_events as audit
    where audit.action = 'role.hiring_manager_updated'
      and audit.after_json::text ~* 'sam|ari|riley|example'),
  0, 'no audit row copies a name or an email');

select * from finish();
rollback;
