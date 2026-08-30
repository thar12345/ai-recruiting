begin;

select plan(53);

create function pg_temp.google_auth_event(
  p_user_id text,
  p_email text,
  p_metadata_email text,
  p_verified boolean
)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'user',
    pg_catalog.jsonb_build_object(
      'id',
      p_user_id,
      'email',
      p_email,
      'app_metadata',
      pg_catalog.jsonb_build_object(
        'provider',
        'google',
        'providers',
        pg_catalog.jsonb_build_array('google')
      ),
      'user_metadata',
      pg_catalog.jsonb_build_object(
        'email',
        p_metadata_email,
        'email_verified',
        p_verified
      )
    )
  )
$function$;

create function pg_temp.auth_denial()
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'error',
    pg_catalog.jsonb_build_object(
      'http_code',
      403,
      'message',
      'Not authorized.'
    )
  )
$function$;

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260830094041'
      and minimum_runtime_revision = '20260827114317'
      and release_sha is null
  ),
  'the Auth admission migration records its additive schema revision'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.members'::pg_catalog.regclass
      and constraint_row.conname = 'members_email_normalized_check'
      and constraint_row.contype = 'c'
      and constraint_row.convalidated
  ),
  'Member emails have a validated canonical-value constraint'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.members'::pg_catalog.regclass
      and constraint_row.conname = 'members_auth_user_id_key'
      and constraint_row.contype = 'u'
      and constraint_row.convalidated
  ),
  'the Auth-user binding retains its database uniqueness invariant'
);

create temporary table expected_auth_functions (
  signature text primary key,
  security_definer boolean not null
) on commit drop;

insert into expected_auth_functions (signature, security_definer)
values
  ('private.before_user_created(jsonb)', true),
  (
    'private.bind_authenticated_member(uuid,extensions.citext,text,text)',
    true
  ),
  ('private.bootstrap_member(extensions.citext)', true),
  ('private.find_active_member(uuid,extensions.citext)', true),
  ('private.normalize_member_email(text)', false);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_auth_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef = expected.security_definer
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  5,
  'every Auth function has the non-login owner and an empty search path'
);

select ok(
  pg_catalog.lower(
    pg_catalog.pg_get_functiondef(
      'private.bootstrap_member(extensions.citext)'::pg_catalog.regprocedure
    )
  ) like '%lock table app.members in share row exclusive mode%',
  'bootstrap serializes its database-wide first-active-Member decision'
);

select ok(
  not exists (
    select 1
    from expected_auth_functions as expected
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
  'PUBLIC receives no Auth-function execution privilege'
);

select is(
  (
    select pg_catalog.jsonb_build_object(
      'bind',
      pg_catalog.pg_get_function_result(
        'private.bind_authenticated_member(uuid,extensions.citext,text,text)'::pg_catalog.regprocedure
      ),
      'find',
      pg_catalog.pg_get_function_result(
        'private.find_active_member(uuid,extensions.citext)'::pg_catalog.regprocedure
      )
    )
  ),
  pg_catalog.jsonb_build_object(
    'bind',
    'TABLE(member_id uuid, auth_user_id uuid, email text, display_name text, avatar_url text, lock_version bigint)',
    'find',
    'TABLE(member_id uuid, auth_user_id uuid, email text, display_name text, avatar_url text, lock_version bigint)'
  ),
  'the runtime functions expose only the reviewed Member projection'
);

select ok(
  pg_catalog.has_function_privilege(
    'supabase_auth_admin',
    'private.before_user_created(jsonb)',
    'EXECUTE'
  )
    and not exists (
      select 1
      from unnest(
        array[
          'anon',
          'authenticated',
          'service_role',
          'authenticator',
          'provena_web',
          'provena_worker',
          'provena_backup'
        ]
      ) as role_names(role_name)
      where pg_catalog.has_function_privilege(
        role_names.role_name,
        'private.before_user_created(jsonb)',
        'EXECUTE'
      )
    ),
  'only the Supabase Auth administrator executes the creation hook'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.find_active_member(uuid,extensions.citext)',
    'EXECUTE'
  )
    and pg_catalog.has_function_privilege(
      'provena_web',
      'private.bind_authenticated_member(uuid,extensions.citext,text,text)',
      'EXECUTE'
    ),
  'the web runtime can execute only the current-Member read and bind functions'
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
    cross join unnest(
      array[
        'private.find_active_member(uuid,extensions.citext)',
        'private.bind_authenticated_member(uuid,extensions.citext,text,text)'
      ]
    ) as function_names(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      function_names.signature,
      'EXECUTE'
    )
  ),
  'no API, Auth, worker, or backup identity receives the web Auth functions'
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
        'provena_web',
        'provena_worker',
        'provena_backup'
      ]
    ) as role_names(role_name)
    cross join unnest(
      array[
        'private.normalize_member_email(text)',
        'private.bootstrap_member(extensions.citext)'
      ]
    ) as function_names(signature)
    where pg_catalog.has_function_privilege(
      role_names.role_name,
      function_names.signature,
      'EXECUTE'
    )
  ),
  'normalization and bootstrap remain owner-only functions'
);

select ok(
  pg_catalog.has_schema_privilege(
    'supabase_auth_admin',
    'private',
    'USAGE'
  )
    and not pg_catalog.has_schema_privilege(
      'supabase_auth_admin',
      'app',
      'USAGE'
    ),
  'the Auth administrator resolves only the protected hook schema'
);

select ok(
  (
    select pg_catalog.bool_and(
      not pg_catalog.has_table_privilege(
        'supabase_auth_admin',
        'app.members',
        privilege_name
      )
    )
    from unnest(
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
  'the Auth administrator has no direct Member-table privilege'
);

select ok(
  (
    select pg_catalog.bool_and(
      not pg_catalog.has_table_privilege(
        'provena_web',
        'app.members',
        privilege_name
      )
    )
    from unnest(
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
  'the web runtime cannot bypass the protected Member functions'
);

set local role provena_migrator;

select is(
  private.normalize_member_email(E'\t Operator+Auth@Example.COM \r\n'),
  'operator+auth@example.com',
  'email normalization trims only reviewed ASCII boundary whitespace and lowercases'
);

select is(
  pg_catalog.char_length(
    private.normalize_member_email(
      pg_catalog.repeat('a', 308) || '@example.com'
    )
  ),
  320,
  'email normalization accepts the 320-character boundary'
);

select is(
  private.normalize_member_email(
    pg_catalog.repeat('a', 309) || '@example.com'
  ),
  null,
  'email normalization rejects values beyond 320 characters'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from unnest(
      array[
        'operator example.com',
        'operator@example',
        'operator@.example.com',
        'operator@example..com',
        'operator@@example.com',
        pg_catalog.chr(160) || 'operator@example.com',
        U&'\212A@example.com'
      ]
    ) as invalid_emails(email)
    where private.normalize_member_email(invalid_emails.email) is not null
  ),
  0,
  'email normalization rejects whitespace, Unicode, and malformed domains'
);

select throws_ok(
  $noncanonical_member$
    insert into app.members (email)
    values ('Operator@Example.com'::extensions.citext)
  $noncanonical_member$,
  '23514',
  'new row for relation "members" violates check constraint "members_email_normalized_check"',
  'the Member table rejects a noncanonical stored email'
);

select throws_ok(
  $unicode_member$
    insert into app.members (email)
    values (U&'\212A@example.com'::extensions.citext)
  $unicode_member$,
  '23514',
  'new row for relation "members" violates check constraint "members_email_normalized_check"',
  'the Member table rejects Unicode before any case mapping'
);

reset role;

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000000101'),
  ('00000000-0000-4000-8000-000000000102'),
  ('00000000-0000-4000-8000-000000000103'),
  ('00000000-0000-4000-8000-000000000104');

set local role provena_migrator;

insert into app.members (
  id,
  auth_user_id,
  email,
  display_name,
  avatar_url,
  status,
  revoked_at,
  last_authenticated_at
)
values
  (
    '00000000-0000-4000-8000-000000000201',
    null,
    'allowed@example.com',
    null,
    null,
    'active',
    null,
    null
  ),
  (
    '00000000-0000-4000-8000-000000000202',
    null,
    'revoked@example.com',
    null,
    null,
    'revoked',
    pg_catalog.transaction_timestamp(),
    null
  ),
  (
    '00000000-0000-4000-8000-000000000203',
    '00000000-0000-4000-8000-000000000101',
    'bound@example.com',
    'Bound Operator',
    'https://example.com/bound.png',
    'active',
    null,
    pg_catalog.transaction_timestamp()
  ),
  (
    '00000000-0000-4000-8000-000000000204',
    null,
    'bind-target@example.com',
    null,
    null,
    'active',
    null,
    null
  ),
  (
    '00000000-0000-4000-8000-000000000205',
    null,
    'second-target@example.com',
    null,
    null,
    'active',
    null,
    null
  ),
  (
    '00000000-0000-4000-8000-000000000206',
    '00000000-0000-4000-8000-000000000104',
    'reactivate@example.com',
    'Departed Operator',
    'https://example.com/departed.png',
    'revoked',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp()
  );

reset role;

create table public.members (
  email extensions.citext primary key,
  status text not null
);
insert into public.members (email, status)
values ('injected@example.com', 'active');

grant execute on function
  pg_temp.google_auth_event(text, text, text, boolean),
  pg_temp.auth_denial()
to provena_migrator;

set local search_path = public, app, extensions, pg_catalog;
set local role provena_migrator;

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      '00000000-0000-4000-8000-000000000999',
      E'\tAllowed@Example.COM ',
      E' Allowed@Example.COM\r\n',
      true
    )
  ),
  '{}'::jsonb,
  'the hook admits a verified Google identity for an active normalized email'
);

select is(
  private.before_user_created('{}'::jsonb),
  pg_temp.auth_denial(),
  'the hook generically denies a malformed event'
);

select is(
  private.before_user_created(
    pg_catalog.jsonb_set(
      pg_temp.google_auth_event(
        '00000000-0000-4000-8000-000000000999',
        'allowed@example.com',
        'allowed@example.com',
        true
      ),
      '{user,app_metadata,provider}',
      '"github"'::jsonb
    )
  ),
  pg_temp.auth_denial(),
  'the hook generically denies a non-Google provider'
);

select is(
  private.before_user_created(
    pg_catalog.jsonb_set(
      pg_temp.google_auth_event(
        '00000000-0000-4000-8000-000000000999',
        'allowed@example.com',
        'allowed@example.com',
        true
      ),
      '{user,app_metadata,providers}',
      '["google", "email"]'::jsonb
    )
  ),
  pg_temp.auth_denial(),
  'the hook generically denies a mixed provider set'
);

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      '00000000-0000-4000-8000-000000000999',
      'allowed@example.com',
      'allowed@example.com',
      false
    )
  ),
  pg_temp.auth_denial(),
  'the hook generically denies an unverified provider email'
);

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      'not-a-uuid',
      'allowed@example.com',
      'allowed@example.com',
      true
    )
  ),
  pg_temp.auth_denial(),
  'the hook generically denies an invalid Auth user identifier'
);

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      '00000000-0000-4000-8000-000000000999',
      null,
      'allowed@example.com',
      true
    )
  ),
  pg_temp.auth_denial(),
  'the hook generically denies an absent top-level email'
);

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      '00000000-0000-4000-8000-000000000999',
      'allowed@example.com',
      'different@example.com',
      true
    )
  ),
  pg_temp.auth_denial(),
  'the hook generically denies mismatched provider metadata'
);

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      '00000000-0000-4000-8000-000000000999',
      'absent@example.com',
      'absent@example.com',
      true
    )
  ),
  pg_temp.auth_denial(),
  'the hook generically denies an email absent from the allowlist'
);

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      '00000000-0000-4000-8000-000000000999',
      'revoked@example.com',
      'revoked@example.com',
      true
    )
  ),
  pg_temp.auth_denial(),
  'the hook generically denies a revoked Member'
);

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      '00000000-0000-4000-8000-000000000102',
      'bound@example.com',
      'bound@example.com',
      true
    )
  ),
  pg_temp.auth_denial(),
  'the hook denies a new Auth identity for an already-bound email'
);

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      '00000000-0000-4000-8000-000000000101',
      'bound@example.com',
      'bound@example.com',
      true
    )
  ),
  '{}'::jsonb,
  'the hook permits an idempotent event for the exact existing binding'
);

select is(
  private.before_user_created(
    pg_temp.google_auth_event(
      '00000000-0000-4000-8000-000000000999',
      'injected@example.com',
      'injected@example.com',
      true
    )
  ),
  pg_temp.auth_denial(),
  'the hook ignores a search-path allowlist injection'
);

reset role;
reset search_path;

set local role provena_migrator;

update app.members as member_row
set
  status = 'revoked'::app.member_status,
  revoked_at = pg_catalog.transaction_timestamp()
where member_row.status = 'active'::app.member_status;

select private.bootstrap_member(
  E'\tBootstrap@Example.COM\r\n'::extensions.citext
) as bootstrap_member_id
\gset
reset role;

select ok(
  exists (
    select 1
    from app.members as member_row
    where member_row.id = :'bootstrap_member_id'::uuid
      and member_row.email = 'bootstrap@example.com'::extensions.citext
      and member_row.email::text = 'bootstrap@example.com'
      and member_row.status = 'active'::app.member_status
  )
    and (
      select pg_catalog.count(*)
      from app.members as member_row
      where member_row.status = 'active'::app.member_status
    ) = 1,
  'bootstrap creates exactly one active canonical Member'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_event
    where audit_event.resource_id = :'bootstrap_member_id'::uuid
      and audit_event.action = 'member.bootstrap_created'
      and audit_event.resource_type = 'member'
      and audit_event.actor_kind = 'system'::app.actor_kind
      and audit_event.before_json is null
      and audit_event.after_json = '{"status": "active"}'::jsonb
      and audit_event.after_json::text not like '%bootstrap@example.com%'
  ),
  'bootstrap creation writes a system audit without the email address'
);

set local role provena_migrator;
select private.bootstrap_member(
  'bootstrap@example.com'::extensions.citext
) as repeated_bootstrap_member_id
\gset
reset role;

select ok(
  :'repeated_bootstrap_member_id'::uuid = :'bootstrap_member_id'::uuid
    and (
      select pg_catalog.count(*) = 2
      from app.audit_events as audit_event
      where audit_event.resource_id = :'bootstrap_member_id'::uuid
        and audit_event.action in (
          'member.bootstrap_created',
          'member.bootstrap_confirmed'
        )
    ),
  'bootstrap is identity-idempotent and audits a repeated confirmation'
);

set local role provena_migrator;

select throws_ok(
  $occupied_bootstrap$
    select private.bootstrap_member(
      'different@example.com'::extensions.citext
    )
  $occupied_bootstrap$,
  '55000',
  'member bootstrap is not permitted',
  'bootstrap rejects a different email while one active Member exists'
);

select throws_ok(
  $invalid_bootstrap$
    select private.bootstrap_member(
      'invalid member email'::extensions.citext
    )
  $invalid_bootstrap$,
  '22023',
  'member email is invalid',
  'bootstrap rejects an invalid email without adding a Member'
);

update app.members as member_row
set
  status = 'revoked'::app.member_status,
  revoked_at = pg_catalog.transaction_timestamp()
where member_row.id = :'bootstrap_member_id'::uuid;

select private.bootstrap_member(
  'reactivate@example.com'::extensions.citext
) as reactivated_member_id
\gset

reset role;

select ok(
  :'reactivated_member_id'::uuid =
    '00000000-0000-4000-8000-000000000206'::uuid
    and exists (
      select 1
      from app.members as member_row
      where member_row.id = :'reactivated_member_id'::uuid
        and member_row.status = 'active'::app.member_status
        and member_row.auth_user_id is null
        and member_row.display_name is null
        and member_row.avatar_url is null
        and member_row.last_authenticated_at is null
        and member_row.revoked_at is null
        and member_row.revoked_by_member_id is null
        and member_row.lock_version = 1
    ),
  'reactivation clears the departed identity and profile before a new bind'
);

select ok(
  exists (
    select 1
    from app.audit_events as audit_event
    where audit_event.resource_id = :'reactivated_member_id'::uuid
      and audit_event.action = 'member.bootstrap_reactivated'
      and audit_event.before_json = '{"status": "revoked"}'::jsonb
      and audit_event.after_json = '{"status": "active"}'::jsonb
      and audit_event.before_json::text not like '%reactivate@example.com%'
      and audit_event.after_json::text not like '%reactivate@example.com%'
  ),
  'bootstrap reactivation writes only sanitized status audit data'
);

select ok(
  exists (
    select 1
    from auth.users as auth_user
    where auth_user.id = '00000000-0000-4000-8000-000000000104'
  )
    and (
      select pg_catalog.count(*)
      from auth.users as auth_user
      where auth_user.id in (
        '00000000-0000-4000-8000-000000000101',
        '00000000-0000-4000-8000-000000000102',
        '00000000-0000-4000-8000-000000000103',
        '00000000-0000-4000-8000-000000000104'
      )
    ) = 4
    and (
      select pg_catalog.count(*)
      from auth.identities as identity_row
      where identity_row.user_id in (
        '00000000-0000-4000-8000-000000000101',
        '00000000-0000-4000-8000-000000000102',
        '00000000-0000-4000-8000-000000000103',
        '00000000-0000-4000-8000-000000000104'
      )
    ) = 0,
  'bootstrap changes no Supabase Auth user or identity'
);

set local role provena_migrator;

update app.members as member_row
set
  status = 'active'::app.member_status,
  revoked_at = null
where member_row.id in (
  '00000000-0000-4000-8000-000000000201',
  '00000000-0000-4000-8000-000000000203',
  '00000000-0000-4000-8000-000000000204',
  '00000000-0000-4000-8000-000000000205'
);

select throws_ok(
  $ambiguous_bootstrap$
    select private.bootstrap_member(
      'reactivate@example.com'::extensions.citext
    )
  $ambiguous_bootstrap$,
  '55000',
  'member bootstrap is not permitted',
  'bootstrap rejects confirmation while multiple active Members exist'
);

reset role;

grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select *
from private.bind_authenticated_member(
  '00000000-0000-4000-8000-000000000102',
  E' Bind-Target@Example.COM\r\n'::extensions.citext,
  'Current Operator',
  'https://example.com/current.png'
)
\gset bound_

reset role;

select ok(
  :'bound_member_id'::uuid =
    '00000000-0000-4000-8000-000000000204'::uuid
    and :'bound_auth_user_id'::uuid =
      '00000000-0000-4000-8000-000000000102'::uuid
    and :'bound_email'::text = 'bind-target@example.com'
    and :'bound_display_name'::text = 'Current Operator'
    and :'bound_avatar_url'::text = 'https://example.com/current.png'
    and :'bound_lock_version'::bigint = 1,
  'first login atomically binds the active canonical Member and profile snapshot'
);

set local role provena_web;

select
  (
    select pg_catalog.count(*)
    from private.find_active_member(
      '00000000-0000-4000-8000-000000000102',
      'bind-target@example.com'::extensions.citext
    )
  ) as correct_lookup_count,
  (
    select pg_catalog.count(*)
    from private.find_active_member(
      '00000000-0000-4000-8000-000000000102',
      'different@example.com'::extensions.citext
    )
  ) as mismatched_lookup_count,
  (
    select pg_catalog.count(*)
    from private.bind_authenticated_member(
      '00000000-0000-4000-8000-000000000103',
      'bind-target@example.com'::extensions.citext,
      null,
      null
    )
  ) as competing_identity_count,
  (
    select pg_catalog.count(*)
    from private.bind_authenticated_member(
      '00000000-0000-4000-8000-000000000102',
      'second-target@example.com'::extensions.citext,
      null,
      null
    )
  ) as reused_identity_count,
  (
    select pg_catalog.count(*)
    from private.bind_authenticated_member(
      '00000000-0000-4000-8000-000000000103',
      'missing@example.com'::extensions.citext,
      null,
      null
    )
  ) as mismatched_email_count,
  (
    select pg_catalog.count(*)
    from private.bind_authenticated_member(
      '00000000-0000-4000-8000-000000000103',
      'second-target@example.com'::extensions.citext,
      pg_catalog.repeat('x', 201),
      null
    )
  ) as invalid_profile_count,
  (
    select pg_catalog.count(*)
    from private.bind_authenticated_member(
      '00000000-0000-4000-8000-000000000103',
      'invalid email'::extensions.citext,
      null,
      null
    )
  ) as invalid_email_count
\gset bind_checks_

reset role;

select is(
  :'bind_checks_correct_lookup_count'::bigint,
  1::bigint,
  'continuing authorization finds the exact active Auth-user and email pair'
);

select is(
  :'bind_checks_mismatched_lookup_count'::bigint,
  0::bigint,
  'continuing authorization rejects an email mismatch'
);

select is(
  :'bind_checks_competing_identity_count'::bigint,
  0::bigint,
  'binding rejects a second Auth identity for the same Member'
);

select is(
  :'bind_checks_reused_identity_count'::bigint,
  0::bigint,
  'binding rejects reuse of one Auth identity for another Member'
);

select is(
  :'bind_checks_mismatched_email_count'::bigint,
  0::bigint,
  'binding rejects an Auth identity whose email is not allowlisted'
);

select is(
  :'bind_checks_invalid_profile_count'::bigint,
  0::bigint,
  'binding rejects an oversized provider profile snapshot'
);

select is(
  :'bind_checks_invalid_email_count'::bigint,
  0::bigint,
  'binding rejects a malformed email'
);

set local role provena_migrator;
update app.members as member_row
set
  status = 'revoked'::app.member_status,
  revoked_at = pg_catalog.transaction_timestamp(),
  lock_version = member_row.lock_version + 1,
  updated_at = pg_catalog.transaction_timestamp()
where member_row.id = '00000000-0000-4000-8000-000000000204';
reset role;

set local role provena_web;

select
  (
    select pg_catalog.count(*)
    from private.find_active_member(
      '00000000-0000-4000-8000-000000000102',
      'bind-target@example.com'::extensions.citext
    )
  ) as lookup_count,
  (
    select pg_catalog.count(*)
    from private.bind_authenticated_member(
      '00000000-0000-4000-8000-000000000102',
      'bind-target@example.com'::extensions.citext,
      'Changed Operator',
      null
    )
  ) as bind_count
\gset revoked_

reset role;

select is(
  :'revoked_lookup_count'::bigint,
  0::bigint,
  'continuing authorization denies a Member immediately after revocation'
);

select is(
  :'revoked_bind_count'::bigint,
  0::bigint,
  'binding cannot reactivate or mutate a revoked Member'
);

select ok(
  exists (
    select 1
    from app.members as member_row
    where member_row.id = '00000000-0000-4000-8000-000000000204'
      and member_row.status = 'revoked'::app.member_status
      and member_row.auth_user_id =
        '00000000-0000-4000-8000-000000000102'
      and member_row.display_name = 'Current Operator'
      and member_row.lock_version = 2
  ),
  'failed revoked access leaves the durable Member state unchanged'
);

select * from finish();

rollback;
