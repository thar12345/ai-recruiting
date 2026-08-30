begin;

select plan(44);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260830115000'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'Member allowlist management records an additive schema revision'
);

create temporary table expected_member_management_functions (
  signature text primary key
) on commit drop;

insert into expected_member_management_functions (signature)
values
  ('private.list_active_members(uuid,uuid)'),
  ('private.manage_member_add(uuid,uuid,extensions.citext)'),
  ('private.manage_member_revoke(uuid,uuid,uuid,bigint)');

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_member_management_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  3,
  'every Member management function is an empty-path definer owned by the non-login migrator'
);

select ok(
  pg_catalog.lower(
    pg_catalog.pg_get_functiondef(
      'private.manage_member_add(uuid,uuid,extensions.citext)'::pg_catalog.regprocedure
    )
  ) like '%lock table app.members in share row exclusive mode%'
    and pg_catalog.lower(
      pg_catalog.pg_get_functiondef(
        'private.manage_member_add(uuid,uuid,extensions.citext)'::pg_catalog.regprocedure
      )
    ) like '%actor_member.auth_user_id = p_actor_auth_user_id%'
    and pg_catalog.lower(
      pg_catalog.pg_get_functiondef(
        'private.manage_member_revoke(uuid,uuid,uuid,bigint)'::pg_catalog.regprocedure
      )
    ) like '%lock table app.members in share row exclusive mode%'
    and pg_catalog.lower(
      pg_catalog.pg_get_functiondef(
        'private.manage_member_revoke(uuid,uuid,uuid,bigint)'::pg_catalog.regprocedure
      )
    ) like '%actor_member.auth_user_id = p_actor_auth_user_id%',
  'add and revoke serialize status-and-Auth-bound actor checks and final-active-Member decisions'
);

select ok(
  pg_catalog.lower(
    pg_catalog.pg_get_functiondef(
      'private.list_active_members(uuid,uuid)'::pg_catalog.regprocedure
    )
  ) like '%collate pg_catalog."c"%'
    and pg_catalog.lower(
      pg_catalog.pg_get_functiondef(
        'private.list_active_members(uuid,uuid)'::pg_catalog.regprocedure
      )
    ) like '%actor_member.auth_user_id = p_actor_auth_user_id%',
  'Member listing uses deterministic ordering and an Auth-bound actor check'
);

select is(
  (
    select pg_catalog.jsonb_object_agg(
      function_row.proname,
      pg_catalog.pg_get_function_result(function_row.oid)
      order by function_row.proname
    )
    from expected_member_management_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
  ),
  '{
    "list_active_members": "TABLE(member_id uuid, email text, display_name text, avatar_url text, status app.member_status, lock_version bigint)",
    "manage_member_add": "TABLE(outcome text, member_id uuid, email text, display_name text, avatar_url text, status app.member_status, lock_version bigint)",
    "manage_member_revoke": "TABLE(outcome text, member_id uuid, email text, display_name text, avatar_url text, status app.member_status, lock_version bigint)"
  }'::jsonb,
  'the protected functions expose only the reviewed Member projections and outcomes'
);

select ok(
  not exists (
    select 1
    from expected_member_management_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    cross join lateral pg_catalog.aclexplode(
      coalesce(
        function_row.proacl,
        pg_catalog.acldefault('f', function_row.proowner)
      )
    ) as privilege
    where privilege.grantee = 0
      and privilege.privilege_type = 'EXECUTE'
  ),
  'PUBLIC receives no Member management function execution privilege'
);

select ok(
  not exists (
    select 1
    from expected_member_management_functions as expected
    where not pg_catalog.has_function_privilege(
      'provena_web',
      expected.signature,
      'EXECUTE'
    )
  ),
  'the web runtime can execute every reviewed Member management function'
);

select ok(
  not exists (
    select 1
    from unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'supabase_auth_admin',
        'provena_worker',
        'provena_backup'
      ]
    ) as role_names(role_name)
    cross join expected_member_management_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      expected.signature,
      'EXECUTE'
    )
  ),
  'no API, Auth, worker, or backup identity receives Member management execution'
);

select ok(
  (
    select pg_catalog.bool_and(
      not pg_catalog.has_table_privilege(
        'provena_web',
        table_name,
        privilege_name
      )
    )
    from unnest(array['app.members', 'app.audit_events'])
      as table_names(table_name)
    cross join unnest(
      array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'REFERENCES',
        'TRIGGER'
      ]
    ) as privilege_names(privilege_name)
  ),
  'the web runtime cannot bypass the protected Member and Audit commands'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000000501'),
  ('00000000-0000-4000-8000-000000000502'),
  ('00000000-0000-4000-8000-000000000503'),
  ('00000000-0000-4000-8000-000000000504');

set local role provena_migrator;

insert into app.members (
  id,
  auth_user_id,
  email,
  display_name,
  avatar_url,
  lock_version
)
values (
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  'actor@example.com',
  'Primary Operator',
  'https://example.com/actor.png',
  4
);

insert into app.members (
  id,
  auth_user_id,
  email,
  display_name,
  avatar_url,
  status,
  added_by_member_id,
  revoked_by_member_id,
  revoked_at,
  last_authenticated_at,
  lock_version
)
values
  (
    '00000000-0000-4000-8000-000000000602',
    '00000000-0000-4000-8000-000000000504',
    'second@example.com',
    'Second Operator',
    null,
    'active',
    '00000000-0000-4000-8000-000000000601',
    null,
    null,
    null,
    2
  ),
  (
    '00000000-0000-4000-8000-000000000603',
    '00000000-0000-4000-8000-000000000502',
    'target@example.com',
    'Target Operator',
    'https://example.com/target.png',
    'active',
    '00000000-0000-4000-8000-000000000601',
    null,
    null,
    pg_catalog.transaction_timestamp(),
    7
  ),
  (
    '00000000-0000-4000-8000-000000000604',
    '00000000-0000-4000-8000-000000000503',
    'revoked@example.com',
    'Departed Operator',
    'https://example.com/departed.png',
    'revoked',
    '00000000-0000-4000-8000-000000000601',
    '00000000-0000-4000-8000-000000000601',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp(),
    5
  );

reset role;

grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select pg_catalog.jsonb_build_object(
  'count', pg_catalog.count(*),
  'ids', coalesce(
    pg_catalog.jsonb_agg(
      listed_member.member_id order by listed_member.email, listed_member.member_id
    ),
    '[]'::jsonb
  )
) as active_list
from private.list_active_members(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501'
) as listed_member
\gset

select pg_catalog.count(*) as revoked_actor_list_count
from private.list_active_members(
  '00000000-0000-4000-8000-000000000604',
  '00000000-0000-4000-8000-000000000503'
)
\gset

select pg_catalog.count(*) as missing_actor_list_count
from private.list_active_members(
  '00000000-0000-4000-8000-000000000699',
  '00000000-0000-4000-8000-000000000503'
)
\gset

reset role;

select is(
  :'active_list'::jsonb,
  '{
    "count": 3,
    "ids": [
      "00000000-0000-4000-8000-000000000601",
      "00000000-0000-4000-8000-000000000602",
      "00000000-0000-4000-8000-000000000603"
    ]
  }'::jsonb,
  'an active actor lists only active Members in canonical email order'
);

select is(
  :'revoked_actor_list_count'::bigint,
  0::bigint,
  'a revoked actor cannot list Members'
);

select is(
  :'missing_actor_list_count'::bigint,
  0::bigint,
  'an unknown actor cannot list Members'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as forbidden_invalid_add
from private.manage_member_add(
  '00000000-0000-4000-8000-000000000604',
  '00000000-0000-4000-8000-000000000503',
  'invalid member email'::extensions.citext
) as command_result
\gset

select pg_catalog.to_jsonb(command_result) as invalid_add
from private.manage_member_add(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  'invalid member email'::extensions.citext
) as command_result
\gset

reset role;

select ok(
  :'forbidden_invalid_add'::jsonb @> '{
    "outcome": "actor_forbidden",
    "member_id": null,
    "email": null
  }'::jsonb,
  'add rechecks the actor before exposing input validation outcomes'
);

select ok(
  :'invalid_add'::jsonb @> '{
    "outcome": "invalid_email",
    "member_id": null,
    "email": null
  }'::jsonb,
  'an active actor receives a stable invalid-email outcome without a projection'
);

select ok(
  not exists (
    select 1
    from app.members as member_row
    where member_row.email = 'invalid member email'::extensions.citext
  )
    and not exists (
      select 1
      from app.audit_events as audit_event
      where audit_event.action like 'member.allowlist_%'
    ),
  'forbidden and invalid add attempts change no Member or Audit state'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as created_add
from private.manage_member_add(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  E'\tNew.Operator@Example.COM\r\n'::extensions.citext
) as command_result
\gset

reset role;

select ok(
  :'created_add'::jsonb @> '{
    "outcome": "created",
    "email": "new.operator@example.com",
    "display_name": null,
    "avatar_url": null,
    "status": "active",
    "lock_version": 0
  }'::jsonb
    and (:'created_add'::jsonb ->> 'member_id') is not null,
  'add creates and returns a canonical active Member projection'
);

select ok(
  exists (
    select 1
    from app.members as member_row
    where member_row.id = (
      :'created_add'::jsonb ->> 'member_id'
    )::uuid
      and member_row.email = 'new.operator@example.com'::extensions.citext
      and member_row.added_by_member_id =
        '00000000-0000-4000-8000-000000000601'::uuid
      and member_row.status = 'active'::app.member_status
      and member_row.lock_version = 0
  ),
  'created Member state records the active actor and canonical email'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_event
    where audit_event.action = 'member.allowlist_created'
      and audit_event.resource_type = 'member'
      and audit_event.resource_id = (
        :'created_add'::jsonb ->> 'member_id'
      )::uuid
      and audit_event.actor_kind = 'member'::app.actor_kind
      and audit_event.member_id =
        '00000000-0000-4000-8000-000000000601'::uuid
      and audit_event.before_json is null
      and audit_event.after_json = '{"status": "active"}'::jsonb
  ),
  'creation records the exact Member actor, target, and status-only transition'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as repeated_add
from private.manage_member_add(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  'NEW.OPERATOR@example.com'::extensions.citext
) as command_result
\gset

reset role;

select ok(
  :'repeated_add'::jsonb @> '{
    "outcome": "already_active",
    "email": "new.operator@example.com",
    "status": "active",
    "lock_version": 0
  }'::jsonb
    and :'repeated_add'::jsonb ->> 'member_id' =
      :'created_add'::jsonb ->> 'member_id',
  'repeating an add is identity-idempotent and returns the existing projection'
);

select is(
  (
    select pg_catalog.count(*)
    from app.audit_events as audit_event
    where audit_event.resource_id = (
      :'created_add'::jsonb ->> 'member_id'
    )::uuid
  ),
  1::bigint,
  'an already-active add writes no duplicate audit event'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as reactivated_add
from private.manage_member_add(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  'REVOKED@EXAMPLE.COM'::extensions.citext
) as command_result
\gset

reset role;

select ok(
  :'reactivated_add'::jsonb @> '{
    "outcome": "reactivated",
    "member_id": "00000000-0000-4000-8000-000000000604",
    "email": "revoked@example.com",
    "display_name": null,
    "avatar_url": null,
    "status": "active",
    "lock_version": 6
  }'::jsonb,
  'add reactivates the existing canonical Member identity'
);

select ok(
  exists (
    select 1
    from app.members as member_row
    where member_row.id = '00000000-0000-4000-8000-000000000604'
      and member_row.auth_user_id is null
      and member_row.display_name is null
      and member_row.avatar_url is null
      and member_row.last_authenticated_at is null
      and member_row.status = 'active'::app.member_status
      and member_row.added_by_member_id =
        '00000000-0000-4000-8000-000000000601'::uuid
      and member_row.revoked_by_member_id is null
      and member_row.revoked_at is null
      and member_row.lock_version = 6
  ),
  'reactivation clears only the departed Auth/profile binding and revocation projection'
);

select is(
  (
    select pg_catalog.count(*)
    from auth.users as auth_user
    where auth_user.id = '00000000-0000-4000-8000-000000000503'
  ),
  1::bigint,
  'reactivation does not delete or mutate the historical Supabase Auth user'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_event
    where audit_event.action = 'member.allowlist_reactivated'
      and audit_event.resource_id =
        '00000000-0000-4000-8000-000000000604'::uuid
      and audit_event.actor_kind = 'member'::app.actor_kind
      and audit_event.member_id =
        '00000000-0000-4000-8000-000000000601'::uuid
      and audit_event.before_json = '{"status": "revoked"}'::jsonb
      and audit_event.after_json = '{"status": "active"}'::jsonb
  ),
  'reactivation records the exact actor and status-only transition'
);

set local role provena_web;

select pg_catalog.count(*) as stale_binding_list_count
from private.list_active_members(
  '00000000-0000-4000-8000-000000000604',
  '00000000-0000-4000-8000-000000000503'
)
\gset

select pg_catalog.to_jsonb(command_result) as stale_binding_add
from private.manage_member_add(
  '00000000-0000-4000-8000-000000000604',
  '00000000-0000-4000-8000-000000000503',
  'stale-binding@example.com'::extensions.citext
) as command_result
\gset

select pg_catalog.to_jsonb(command_result) as stale_binding_revoke
from private.manage_member_revoke(
  '00000000-0000-4000-8000-000000000604',
  '00000000-0000-4000-8000-000000000503',
  '00000000-0000-4000-8000-000000000603',
  7
) as command_result
\gset

reset role;

select is(
  :'stale_binding_list_count'::bigint,
  0::bigint,
  'an old Auth binding cannot list after reactivation clears the binding'
);

select is(
  :'stale_binding_add'::jsonb ->> 'outcome',
  'actor_forbidden',
  'an old Auth binding cannot add after reactivation clears the binding'
);

select ok(
  :'stale_binding_revoke'::jsonb @> '{
    "outcome": "actor_forbidden",
    "member_id": null,
    "email": null
  }'::jsonb
    and not exists (
      select 1
      from app.members as member_row
      where member_row.email = 'stale-binding@example.com'::extensions.citext
    ),
  'an old Auth binding cannot revoke or mutate after reactivation clears the binding'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as forbidden_revoke
from private.manage_member_revoke(
  '00000000-0000-4000-8000-000000000699',
  '00000000-0000-4000-8000-000000000503',
  '00000000-0000-4000-8000-000000000603',
  7
) as command_result
\gset

select pg_catalog.to_jsonb(command_result) as missing_revoke
from private.manage_member_revoke(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000699',
  0
) as command_result
\gset

reset role;

select ok(
  :'forbidden_revoke'::jsonb @> '{
    "outcome": "actor_forbidden",
    "member_id": null,
    "email": null
  }'::jsonb,
  'revoke fails closed when the actor is not active'
);

select ok(
  :'missing_revoke'::jsonb @> '{
    "outcome": "conflict",
    "member_id": null,
    "email": null
  }'::jsonb,
  'revoke returns a non-disclosing conflict for an unknown target'
);

set local role provena_migrator;

update app.members as member_row
set
  status = 'revoked'::app.member_status,
  revoked_by_member_id = '00000000-0000-4000-8000-000000000601',
  revoked_at = pg_catalog.transaction_timestamp()
where member_row.id = '00000000-0000-4000-8000-000000000604';

reset role;
set local role provena_web;

select pg_catalog.to_jsonb(command_result) as already_revoked
from private.manage_member_revoke(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000604',
  6
) as command_result
\gset

reset role;

select ok(
  :'already_revoked'::jsonb @> '{
    "outcome": "conflict",
    "member_id": null,
    "email": null
  }'::jsonb
    and exists (
      select 1
      from auth.users as auth_user
      where auth_user.id = '00000000-0000-4000-8000-000000000503'
    ),
  'revoke treats a revoked target as a conflict and preserves its Auth history'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as stale_revoke
from private.manage_member_revoke(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000603',
  6
) as command_result
\gset

reset role;

select ok(
  :'stale_revoke'::jsonb @> '{
    "outcome": "conflict",
    "member_id": null,
    "email": null
  }'::jsonb,
  'revoke rejects a stale optimistic lock version without current-row disclosure'
);

select ok(
  exists (
    select 1
    from app.members as member_row
    where member_row.id = '00000000-0000-4000-8000-000000000603'
      and member_row.status = 'active'::app.member_status
      and member_row.lock_version = 7
  )
    and not exists (
      select 1
      from app.audit_events as audit_event
      where audit_event.resource_id =
        '00000000-0000-4000-8000-000000000603'::uuid
    ),
  'a stale revoke changes no Member or Audit state'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as successful_revoke
from private.manage_member_revoke(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000603',
  7
) as command_result
\gset

reset role;

select ok(
  :'successful_revoke'::jsonb @> '{
    "outcome": "revoked",
    "member_id": "00000000-0000-4000-8000-000000000603",
    "email": "target@example.com",
    "display_name": "Target Operator",
    "avatar_url": "https://example.com/target.png",
    "status": "revoked",
    "lock_version": 8
  }'::jsonb,
  'revoke returns the transitioned Member projection'
);

select ok(
  exists (
    select 1
    from app.members as member_row
    where member_row.id = '00000000-0000-4000-8000-000000000603'
      and member_row.auth_user_id =
        '00000000-0000-4000-8000-000000000502'::uuid
      and member_row.display_name = 'Target Operator'
      and member_row.avatar_url = 'https://example.com/target.png'
      and member_row.last_authenticated_at is not null
      and member_row.status = 'revoked'::app.member_status
      and member_row.revoked_by_member_id =
        '00000000-0000-4000-8000-000000000601'::uuid
      and member_row.revoked_at is not null
      and member_row.lock_version = 8
  ),
  'revocation preserves the historical Auth/profile binding and records its actor'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_event
    where audit_event.action = 'member.allowlist_revoked'
      and audit_event.resource_id =
        '00000000-0000-4000-8000-000000000603'::uuid
      and audit_event.actor_kind = 'member'::app.actor_kind
      and audit_event.member_id =
        '00000000-0000-4000-8000-000000000601'::uuid
      and audit_event.before_json = '{"status": "active"}'::jsonb
      and audit_event.after_json = '{"status": "revoked"}'::jsonb
  ),
  'revocation writes the exact Member actor, target, and status-only transition'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as repeated_revoke
from private.manage_member_revoke(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000603',
  8
) as command_result
\gset

reset role;

select ok(
  :'repeated_revoke'::jsonb @> '{
    "outcome": "conflict",
    "member_id": null,
    "email": null
  }'::jsonb
    and (
      select pg_catalog.count(*)
      from app.audit_events as audit_event
      where audit_event.resource_id =
        '00000000-0000-4000-8000-000000000603'::uuid
    ) = 1,
  'repeating revoke conflicts without a duplicate Audit Event'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as self_revoke
from private.manage_member_revoke(
  '00000000-0000-4000-8000-000000000602',
  '00000000-0000-4000-8000-000000000504',
  '00000000-0000-4000-8000-000000000602',
  2
) as command_result
\gset

reset role;

select ok(
  :'self_revoke'::jsonb @> '{
    "outcome": "revoked",
    "member_id": "00000000-0000-4000-8000-000000000602",
    "status": "revoked",
    "lock_version": 3
  }'::jsonb,
  'an active Member may revoke itself while another active Member remains'
);

select ok(
  exists (
    select 1
    from app.members as member_row
    where member_row.id = '00000000-0000-4000-8000-000000000602'
      and member_row.status = 'revoked'::app.member_status
      and member_row.revoked_by_member_id = member_row.id
      and member_row.lock_version = 3
  )
    and exists (
      select 1
      from app.audit_events as audit_event
      where audit_event.action = 'member.allowlist_revoked'
        and audit_event.resource_id =
          '00000000-0000-4000-8000-000000000602'::uuid
        and audit_event.member_id = audit_event.resource_id
    ),
  'self-revocation persists its self actor and Audit Event'
);

set local role provena_web;

select pg_catalog.to_jsonb(command_result) as revoked_actor_add
from private.manage_member_add(
  '00000000-0000-4000-8000-000000000602',
  '00000000-0000-4000-8000-000000000504',
  'forbidden@example.com'::extensions.citext
) as command_result
\gset

reset role;

select is(
  :'revoked_actor_add'::jsonb ->> 'outcome',
  'actor_forbidden',
  'a self-revoked actor loses command authority immediately'
);

select ok(
  not exists (
    select 1
    from app.members as member_row
    where member_row.email = 'forbidden@example.com'::extensions.citext
  ),
  'a revoked actor cannot add a Member after its status transition'
);

set local role provena_migrator;

update app.members as member_row
set
  status = 'revoked'::app.member_status,
  revoked_by_member_id = '00000000-0000-4000-8000-000000000601',
  revoked_at = pg_catalog.transaction_timestamp()
where member_row.status = 'active'::app.member_status
  and member_row.id <> '00000000-0000-4000-8000-000000000601';

reset role;
set local role provena_web;

select pg_catalog.to_jsonb(command_result) as last_active_revoke
from private.manage_member_revoke(
  '00000000-0000-4000-8000-000000000601',
  '00000000-0000-4000-8000-000000000501',
  '00000000-0000-4000-8000-000000000601',
  4
) as command_result
\gset

reset role;

select ok(
  :'last_active_revoke'::jsonb @> '{
    "outcome": "last_active",
    "member_id": null,
    "email": null
  }'::jsonb,
  'the final active Member receives a stable non-disclosing refusal'
);

select ok(
  (
    select pg_catalog.count(*)
    from app.members as member_row
    where member_row.status = 'active'::app.member_status
  ) = 1
    and exists (
      select 1
      from app.members as member_row
      where member_row.id = '00000000-0000-4000-8000-000000000601'
        and member_row.status = 'active'::app.member_status
        and member_row.lock_version = 4
    ),
  'serialized revoke cannot remove the final active Member'
);

select is(
  (
    select pg_catalog.count(*)
    from app.audit_events as audit_event
    where audit_event.action in (
      'member.allowlist_created',
      'member.allowlist_reactivated',
      'member.allowlist_revoked'
    )
  ),
  4::bigint,
  'only the four actual allowlist changes emit Audit Events'
);

select ok(
  not exists (
    select 1
    from app.audit_events as audit_event
    where audit_event.action in (
      'member.allowlist_created',
      'member.allowlist_reactivated',
      'member.allowlist_revoked'
    )
      and (
        audit_event.resource_type <> 'member'
        or audit_event.resource_id is null
        or audit_event.actor_kind <> 'member'::app.actor_kind
        or audit_event.member_id is null
        or (
          audit_event.before_json is not null
          and audit_event.before_json not in (
            '{"status": "active"}'::jsonb,
            '{"status": "revoked"}'::jsonb
          )
        )
        or audit_event.after_json not in (
          '{"status": "active"}'::jsonb,
          '{"status": "revoked"}'::jsonb
        )
        or coalesce(audit_event.before_json::text, '') like '%@%'
        or audit_event.after_json::text like '%@%'
        or coalesce(audit_event.before_json::text, '') like '%email%'
        or audit_event.after_json::text like '%email%'
      )
  ),
  'all allowlist Audit Events contain only actor/target identifiers and status JSON'
);

select * from finish();

rollback;
