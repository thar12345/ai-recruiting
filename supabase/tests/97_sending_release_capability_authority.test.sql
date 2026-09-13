-- SND-20A ordinary sending release authority. Synthetic evidence only; no provider calls.
begin;
select plan(32);

grant provena_worker, provena_backup to postgres with inherit false, set true;

create function pg_temp.s20a_id(n integer) returns uuid language sql immutable as $fn$
  select ('97000000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;

create function pg_temp.s20a_capabilities() returns text[] language sql immutable as $fn$
  select array[
    'all_step_and_carry_over_counting',
    'counter_reset_time_zone',
    'reopen_unfinished_positions',
    'same_day_counter_preservation',
    'seven_zero_day_restart',
    'stale_control_fencing',
    'unattended_window_expiry'
  ]::text[];
$fn$;

create temporary table s20a_results(name text primary key, value jsonb) on commit drop;
grant select, insert on s20a_results to provena_migrator, provena_worker,
  provena_release_operator;

select ok(
  exists(select 1 from app.schema_revisions where revision = '20260913160000'),
  'SND-20A records its additive schema revision'
);

select is(
  (select pg_catalog.count(*)::integer
   from (values
     ('app.sending_release_capability_evidence'),
     ('app.sending_release_authorizations'),
     ('app.sending_release_authorization_revocations')
   ) target(name)
   cross join (values
     ('public'), ('anon'), ('authenticated'), ('service_role'),
     ('authenticator'), ('supabase_auth_admin'), ('provena_web'), ('provena_worker')
   ) caller(name)
   where pg_catalog.has_table_privilege(caller.name, target.name, 'SELECT')
      or pg_catalog.has_table_privilege(caller.name, target.name, 'INSERT')
      or pg_catalog.has_table_privilege(caller.name, target.name, 'UPDATE')
      or pg_catalog.has_table_privilege(caller.name, target.name, 'DELETE')),
  0,
  'authority ledgers are inaccessible to public, API, web, and worker roles'
);

select is(
  (select pg_catalog.count(*)::integer
   from (values
     ('app.sending_release_capability_evidence'),
     ('app.sending_release_authorizations'),
     ('app.sending_release_authorization_revocations')
   ) target(name)
   where pg_catalog.has_table_privilege('provena_backup', target.name, 'SELECT')
     and not pg_catalog.has_table_privilege('provena_backup', target.name, 'INSERT,UPDATE,DELETE')),
  3,
  'backup receives read-only access to all three authority ledgers'
);

select is(
  (select pg_catalog.count(*)::integer
   from (values
     ('private.record_sending_release_capability_evidence(uuid,text,text,text[],timestamp with time zone,timestamp with time zone,text,uuid,uuid)'),
     ('private.authorize_sending_release(uuid,uuid,text,timestamp with time zone,timestamp with time zone,uuid,uuid)'),
     ('private.revoke_sending_release_authorization(uuid,uuid,text,uuid,uuid)')
   ) command(signature)
   where pg_catalog.has_function_privilege('provena_release_operator', command.signature, 'EXECUTE')
     and not exists (
       select 1 from (values
         ('public'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
         ('supabase_auth_admin'), ('provena_migrator'), ('provena_web'),
         ('provena_worker'), ('provena_backup')
       ) caller(name)
       where pg_catalog.has_function_privilege(caller.name, command.signature, 'EXECUTE'))),
  3,
  'only the operator role can execute the three authority write commands'
);

select ok(
  exists(select 1 from pg_catalog.pg_roles role_row
    where role_row.rolname = 'provena_release_operator'
      and not role_row.rolcanlogin and not role_row.rolsuper
      and not role_row.rolcreatedb and not role_row.rolcreaterole
      and not role_row.rolinherit and not role_row.rolreplication
      and not role_row.rolbypassrls and role_row.rolconnlimit = -1
      and role_row.rolconfig is null)
  and (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
       where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
         and membership.member = 'postgres'::pg_catalog.regrole
         and not membership.admin_option and not membership.inherit_option
         and membership.set_option) = 1
  and (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
       where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
         and membership.admin_option and not membership.inherit_option
         and not membership.set_option) <= 1
  and not exists (
    select 1 from pg_catalog.pg_auth_members membership
    where membership.roleid = 'provena_release_operator'::pg_catalog.regrole
      and (membership.member <> 'postgres'::pg_catalog.regrole
        or membership.inherit_option
        or not ((not membership.admin_option and membership.set_option)
          or (membership.admin_option and not membership.set_option))))
  and not exists (
    select 1 from pg_catalog.pg_auth_members membership
    where membership.member = 'provena_release_operator'::pg_catalog.regrole)
  and not exists (
    select 1 from (values
      ('app.sending_release_capability_evidence'),
      ('app.sending_release_authorizations'),
      ('app.sending_release_authorization_revocations')
    ) target(name)
    where pg_catalog.has_table_privilege('provena_release_operator',target.name,
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),
  'the non-login operator has only reviewed owner edges, command access, and no direct ledger access'
);

select ok(
  pg_catalog.has_function_privilege('provena_worker',
    'private.current_sending_release_authority(uuid,text)', 'EXECUTE')
  and not exists (
    select 1 from (values
      ('public'), ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('provena_web'), ('provena_backup')
    ) caller(name)
    where pg_catalog.has_function_privilege(caller.name,
      'private.current_sending_release_authority(uuid,text)', 'EXECUTE')),
  'the content-free authority read is worker-only'
);

set local role provena_worker;
insert into s20a_results values(
  'empty',
  private.current_sending_release_authority(
    pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('b',64))
);

select is(
  (select value from s20a_results where name = 'empty'),
  pg_catalog.jsonb_build_object(
    'schemaVersion', 1, 'outcome', 'unavailable',
    'providerConnectionId', pg_temp.s20a_id(41),
    'verifiedCapabilities', '[]'::jsonb),
  'an empty authority ledger denies release without inventing capabilities'
);

reset role;
insert into auth.users(id) values(pg_temp.s20a_id(1)), (pg_temp.s20a_id(2));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.s20a_id(11), pg_temp.s20a_id(1), 'snd20a@example.test', 'SND-20A Operator'),
  (pg_temp.s20a_id(12), pg_temp.s20a_id(2), 'snd20a-two@example.test', 'SND-20A Operator Two');
insert into app.provider_connections(
  id, provider, scope_type, scope_key, display_name, status, config_json,
  capabilities_json, connected_at, last_health_check_at, created_by_member_id
) values
  (pg_temp.s20a_id(41), 'instantly', 'global', 'global', 'Synthetic Instantly A',
    'connected', '{"workspace_id":"workspace-a"}', '{}', clock_timestamp(), clock_timestamp(), pg_temp.s20a_id(11)),
  (pg_temp.s20a_id(42), 'instantly', 'workspace', 'workspace-b', 'Synthetic Instantly B',
    'connected', '{"workspace_id":"workspace-b"}', '{}', clock_timestamp(), clock_timestamp(), pg_temp.s20a_id(11)),
  (pg_temp.s20a_id(43), 'crust', 'global', 'global', 'Synthetic Crust',
    'connected', '{}', '{}', clock_timestamp(), clock_timestamp(), pg_temp.s20a_id(11));

select clock_timestamp() as evidence_observed,
  clock_timestamp() + interval '10 days' as evidence_valid,
  clock_timestamp() - interval '1 minute' as authorization_from,
  clock_timestamp() + interval '2 days' as authorization_until
\gset

set local role provena_release_operator;
select is(
  private.record_sending_release_capability_evidence(
    pg_temp.s20a_id(41), 'workspace-a', 'sha256:' || pg_catalog.repeat('b',64),
    (pg_temp.s20a_capabilities())[1:6], clock_timestamp(),
    clock_timestamp() + interval '10 days', 'sha256:' || pg_catalog.repeat('1', 64),
    pg_temp.s20a_id(11), pg_temp.s20a_id(101))->>'outcome',
  'refused',
  'capability evidence refuses an incomplete capability set'
);

select is(
  private.record_sending_release_capability_evidence(
    pg_temp.s20a_id(43), 'workspace-crust', 'sha256:' || pg_catalog.repeat('b',64),
    pg_temp.s20a_capabilities(),
    :'evidence_observed'::timestamptz, :'evidence_valid'::timestamptz,
    'sha256:' || pg_catalog.repeat('2', 64), pg_temp.s20a_id(11), pg_temp.s20a_id(102))->>'outcome',
  'refused',
  'capability evidence refuses the wrong provider account'
);

insert into s20a_results values(
  'evidence',
  private.record_sending_release_capability_evidence(
    pg_temp.s20a_id(41), 'workspace-a', 'sha256:' || pg_catalog.repeat('b',64),
    pg_temp.s20a_capabilities(),
    :'evidence_observed'::timestamptz, :'evidence_valid'::timestamptz,
    'sha256:' || pg_catalog.repeat('a', 64), pg_temp.s20a_id(11), pg_temp.s20a_id(103))
);
set local role provena_migrator;

select is((select value->>'outcome' from s20a_results where name = 'evidence'),
  'recorded', 'the exact reviewed capability set records evidence');
select ok(
  (select capabilities = pg_temp.s20a_capabilities()
      and provider_workspace_key = 'workspace-a'
   from app.sending_release_capability_evidence
   where id = (select (value->>'evidenceId')::uuid from s20a_results where name = 'evidence')),
  'recorded evidence preserves the exact capability order and workspace scope'
);
set local role provena_release_operator;
select is(
  private.record_sending_release_capability_evidence(
    pg_temp.s20a_id(41), 'workspace-a', 'sha256:' || pg_catalog.repeat('b',64),
    pg_temp.s20a_capabilities(),
    :'evidence_observed'::timestamptz, :'evidence_valid'::timestamptz,
    'sha256:' || pg_catalog.repeat('a', 64), pg_temp.s20a_id(11), pg_temp.s20a_id(104))->>'outcome',
  'replayed',
  'the exact evidence digest and immutable fields replay the original row'
);
select is(
  private.record_sending_release_capability_evidence(
    pg_temp.s20a_id(41), 'workspace-a', 'sha256:' || pg_catalog.repeat('b',64),
    pg_temp.s20a_capabilities(),
    :'evidence_observed'::timestamptz, :'evidence_valid'::timestamptz - interval '1 day',
    'sha256:' || pg_catalog.repeat('a', 64), pg_temp.s20a_id(11), pg_temp.s20a_id(105))->>'outcome',
  'conflict',
  'the evidence digest conflicts when immutable evidence fields change'
);
set local role provena_migrator;
select ok(
  (select pg_catalog.count(*) = 1 from app.sending_release_capability_evidence)
  and (select pg_catalog.count(*) = 1 from app.audit_events
       where action = 'sending.release_capability_recorded'),
  'evidence replay appends neither a duplicate row nor a duplicate audit event'
);

set local role provena_release_operator;
insert into s20a_results values(
  'authorization',
  private.authorize_sending_release(
    (select (value->>'evidenceId')::uuid from s20a_results where name = 'evidence'),
    pg_temp.s20a_id(11), 'Approved after synthetic review.',
    :'authorization_from'::timestamptz, :'authorization_until'::timestamptz,
    pg_temp.s20a_id(201), pg_temp.s20a_id(202))
);
set local role provena_migrator;
select is((select value->>'outcome' from s20a_results where name = 'authorization'),
  'authorized', 'an active Member can authorize release against current exact evidence');
set local role provena_release_operator;
select is(
  private.authorize_sending_release(
    (select (value->>'evidenceId')::uuid from s20a_results where name = 'evidence'),
    pg_temp.s20a_id(11), 'Approved after synthetic review.',
    :'authorization_from'::timestamptz, :'authorization_until'::timestamptz,
    pg_temp.s20a_id(201), pg_temp.s20a_id(203))->>'outcome',
  'replayed',
  'an exact authorization idempotency replay returns the original authorization'
);
select is(
  private.authorize_sending_release(
    (select (value->>'evidenceId')::uuid from s20a_results where name = 'evidence'),
    pg_temp.s20a_id(11), 'A conflicting reason.',
    :'authorization_from'::timestamptz, :'authorization_until'::timestamptz,
    pg_temp.s20a_id(201), pg_temp.s20a_id(204))->>'outcome',
  'conflict',
  'reuse of an authorization idempotency key with different intent conflicts'
);
set local role provena_migrator;

set local role provena_worker;
insert into s20a_results values(
  'authorized', private.current_sending_release_authority(
    pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('b',64))),
  ('wrong-account', private.current_sending_release_authority(
    pg_temp.s20a_id(42),'sha256:' || pg_catalog.repeat('b',64))),
  ('wrong-credential', private.current_sending_release_authority(
    pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('c',64)));
set local role provena_migrator;

select ok(
  (select value->>'outcome' = 'authorized'
      and value->>'providerConnectionId' = pg_temp.s20a_id(41)::text
      and value->>'providerWorkspaceKey' = 'workspace-a'
      and value->'verifiedCapabilities' = pg_catalog.to_jsonb(pg_temp.s20a_capabilities())
   from s20a_results where name = 'authorized'),
  'the worker reads current authority for the exact provider connection and workspace'
);
select ok(
  (select not (value ?| array[
    'evidenceSha256', 'normalizedReason', 'authorizedByMemberId',
    'recordedByMemberId', 'correlationId'
  ]) from s20a_results where name = 'authorized'),
  'the worker projection contains no evidence payload, reason, actor, or correlation data'
);
select is((select value->>'outcome' from s20a_results where name = 'wrong-account'),
  'unavailable', 'authority for one provider account cannot authorize another account');
select is((select value->>'outcome' from s20a_results where name = 'wrong-credential'),
  'unavailable', 'rotating the provider credential closes the prior authority');
set local role provena_release_operator;
insert into s20a_results values(
  'revocation',
  private.revoke_sending_release_authorization(
    (select (value->>'authorizationId')::uuid from s20a_results where name = 'authorization'),
    pg_temp.s20a_id(12), 'Operator revoked release.',
    pg_temp.s20a_id(301), pg_temp.s20a_id(302))
);
set local role provena_migrator;
select is((select value->>'outcome' from s20a_results where name = 'revocation'),
  'revoked', 'an active Member can revoke an existing authorization');
set local role provena_release_operator;
select is(
  private.revoke_sending_release_authorization(
    (select (value->>'authorizationId')::uuid from s20a_results where name = 'authorization'),
    pg_temp.s20a_id(12), 'Operator revoked release.',
    pg_temp.s20a_id(301), pg_temp.s20a_id(303))->>'outcome',
  'replayed',
  'an exact revocation replay returns the original revocation'
);
select is(
  private.revoke_sending_release_authorization(
    (select (value->>'authorizationId')::uuid from s20a_results where name = 'authorization'),
    pg_temp.s20a_id(12), 'A conflicting revocation reason.',
    pg_temp.s20a_id(304), pg_temp.s20a_id(305))->>'outcome',
  'conflict',
  'a second revocation with different intent conflicts'
);
set local role provena_migrator;

set local role provena_worker;
insert into s20a_results values(
  'revoked', private.current_sending_release_authority(
    pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('b',64)));
set local role provena_migrator;

select is((select value->>'outcome' from s20a_results where name = 'revoked'),
  'unavailable', 'revocation immediately removes ordinary release authority');
select ok(
  (select pg_catalog.count(*) = 1 from app.sending_release_authorization_revocations)
  and (select pg_catalog.count(*) = 1 from app.audit_events
       where action = 'sending.release_authorization_revoked'),
  'revocation replay and conflict append neither rows nor audit events'
);

select throws_ok(
  $$update app.sending_release_capability_evidence set valid_until = valid_until + interval '1 hour'$$,
  '23514', 'Sending release authority ledgers are append-only.',
  'capability evidence cannot be updated'
);
select throws_ok(
  $$delete from app.sending_release_capability_evidence$$,
  '23514', 'Sending release authority ledgers are append-only.',
  'capability evidence cannot be deleted'
);
select throws_ok(
  $$update app.sending_release_authorizations set normalized_reason = 'Changed'$$,
  '23514', 'Sending release authority ledgers are append-only.',
  'release authorizations cannot be updated'
);
select throws_ok(
  $$delete from app.sending_release_authorizations$$,
  '23514', 'Sending release authority ledgers are append-only.',
  'release authorizations cannot be deleted'
);
select throws_ok(
  $$update app.sending_release_authorization_revocations set normalized_reason = 'Changed'$$,
  '23514', 'Sending release authority ledgers are append-only.',
  'authorization revocations cannot be updated'
);
select throws_ok(
  $$delete from app.sending_release_authorization_revocations$$,
  '23514', 'Sending release authority ledgers are append-only.',
  'authorization revocations cannot be deleted'
);

select * from finish();
rollback;
