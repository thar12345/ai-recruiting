-- SND-20A ordinary sending release authority. Synthetic evidence only; no provider calls.
begin;
select plan(39);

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
  exists(select 1 from app.schema_revisions where revision = '20260913160100'),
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
insert into app.members(id, email, display_name, status, revoked_at) values
  (pg_temp.s20a_id(13), 'snd20a-inactive@example.test', 'SND-20A Inactive Operator',
    'revoked', clock_timestamp());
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
insert into s20a_results values(
  'incomplete-evidence',
  private.record_sending_release_capability_evidence(
    pg_temp.s20a_id(41), 'workspace-a', 'sha256:' || pg_catalog.repeat('b',64),
    (pg_temp.s20a_capabilities())[1:6], clock_timestamp(),
    clock_timestamp() + interval '10 days', 'sha256:' || pg_catalog.repeat('1', 64),
    pg_temp.s20a_id(11), pg_temp.s20a_id(101))
);
insert into s20a_results values(
  'wrong-provider-evidence',
  private.record_sending_release_capability_evidence(
    pg_temp.s20a_id(43), 'workspace-crust', 'sha256:' || pg_catalog.repeat('b',64),
    pg_temp.s20a_capabilities(),
    :'evidence_observed'::timestamptz, :'evidence_valid'::timestamptz,
    'sha256:' || pg_catalog.repeat('2', 64), pg_temp.s20a_id(11), pg_temp.s20a_id(102))
);
set local role provena_migrator;
select is(
  (select value->>'outcome' from s20a_results where name = 'incomplete-evidence'),
  'refused'::text,
  'capability evidence refuses an incomplete capability set'
);
select is(
  (select value->>'outcome' from s20a_results where name = 'wrong-provider-evidence'),
  'refused'::text,
  'capability evidence refuses the wrong provider account'
);

set local role provena_release_operator;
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
  'recorded'::text, 'the exact reviewed capability set records evidence');
select ok(
  (select capabilities = pg_temp.s20a_capabilities()
      and provider_workspace_key = 'workspace-a'
   from app.sending_release_capability_evidence
   where id = (select (value->>'evidenceId')::uuid from s20a_results where name = 'evidence')),
  'recorded evidence preserves the exact capability order and workspace scope'
);
set local role provena_release_operator;
insert into s20a_results values(
  'evidence-replay',
  private.record_sending_release_capability_evidence(
    pg_temp.s20a_id(41), 'workspace-a', 'sha256:' || pg_catalog.repeat('b',64),
    pg_temp.s20a_capabilities(),
    :'evidence_observed'::timestamptz, :'evidence_valid'::timestamptz,
    'sha256:' || pg_catalog.repeat('a', 64), pg_temp.s20a_id(11), pg_temp.s20a_id(104))
);
insert into s20a_results values(
  'evidence-conflict',
  private.record_sending_release_capability_evidence(
    pg_temp.s20a_id(41), 'workspace-a', 'sha256:' || pg_catalog.repeat('b',64),
    pg_temp.s20a_capabilities(),
    :'evidence_observed'::timestamptz, :'evidence_valid'::timestamptz - interval '1 day',
    'sha256:' || pg_catalog.repeat('a', 64), pg_temp.s20a_id(11), pg_temp.s20a_id(105))
);
set local role provena_migrator;
select is(
  (select value->>'outcome' from s20a_results where name = 'evidence-replay'),
  'replayed'::text,
  'the exact evidence digest and immutable fields replay the original row'
);
select is(
  (select value->>'outcome' from s20a_results where name = 'evidence-conflict'),
  'conflict'::text,
  'the evidence digest conflicts when immutable evidence fields change'
);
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
  'authorized'::text, 'an active Member can authorize release against current exact evidence');
set local role provena_release_operator;
insert into s20a_results values(
  'authorization-replay',
  private.authorize_sending_release(
    (select (value->>'evidenceId')::uuid from s20a_results where name = 'evidence'),
    pg_temp.s20a_id(11), 'Approved after synthetic review.',
    :'authorization_from'::timestamptz, :'authorization_until'::timestamptz,
    pg_temp.s20a_id(201), pg_temp.s20a_id(203))
);
insert into s20a_results values(
  'authorization-conflict',
  private.authorize_sending_release(
    (select (value->>'evidenceId')::uuid from s20a_results where name = 'evidence'),
    pg_temp.s20a_id(11), 'A conflicting reason.',
    :'authorization_from'::timestamptz, :'authorization_until'::timestamptz,
    pg_temp.s20a_id(201), pg_temp.s20a_id(204))
);
insert into s20a_results values(
  'inactive-authorization',
  private.authorize_sending_release(
    (select (value->>'evidenceId')::uuid from s20a_results where name = 'evidence'),
    pg_temp.s20a_id(13), 'An inactive Member cannot approve release.',
    :'authorization_from'::timestamptz, :'authorization_until'::timestamptz,
    pg_temp.s20a_id(205), pg_temp.s20a_id(206))
);
set local role provena_migrator;
select is(
  (select value->>'outcome' from s20a_results where name = 'authorization-replay'),
  'replayed'::text,
  'an exact authorization idempotency replay returns the original authorization'
);
select is(
  (select value->>'outcome' from s20a_results where name = 'authorization-conflict'),
  'conflict'::text,
  'reuse of an authorization idempotency key with different intent conflicts'
);
select is(
  (select value->>'outcome' from s20a_results where name = 'inactive-authorization'),
  'refused'::text,
  'an inactive Member cannot authorize sending release'
);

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
  'unavailable'::text, 'authority for one provider account cannot authorize another account');
select is((select value->>'outcome' from s20a_results where name = 'wrong-credential'),
  'unavailable'::text, 'rotating the provider credential closes the prior authority');

savepoint stale_provider_health;
update app.provider_connections
set last_health_check_at = clock_timestamp() - interval '31 minutes'
where id = pg_temp.s20a_id(41);
set local role provena_worker;
select private.current_sending_release_authority(
  pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('b',64))->>'outcome'
  as stale_provider_outcome \gset
set local role provena_migrator;
rollback to savepoint stale_provider_health;
select is(:'stale_provider_outcome'::text, 'unavailable'::text,
  'a stale provider health observation closes current authority');

savepoint degraded_provider_health;
update app.provider_connections
set status = 'degraded'
where id = pg_temp.s20a_id(41);
set local role provena_worker;
select private.current_sending_release_authority(
  pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('b',64))->>'outcome'
  as degraded_provider_outcome \gset
set local role provena_migrator;
rollback to savepoint degraded_provider_health;
select is(:'degraded_provider_outcome'::text, 'unavailable'::text,
  'a degraded provider connection closes current authority');

savepoint revoked_provider_health;
update app.provider_connections
set status = 'revoked', revoked_at = clock_timestamp()
where id = pg_temp.s20a_id(41);
set local role provena_worker;
select private.current_sending_release_authority(
  pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('b',64))->>'outcome'
  as revoked_provider_outcome \gset
set local role provena_migrator;
rollback to savepoint revoked_provider_health;
select is(:'revoked_provider_outcome'::text, 'unavailable'::text,
  'a revoked provider connection closes current authority');

savepoint changed_provider_workspace;
update app.provider_connections
set config_json = '{"workspace_id":"workspace-changed"}'
where id = pg_temp.s20a_id(41);
set local role provena_worker;
select private.current_sending_release_authority(
  pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('b',64))->>'outcome'
  as changed_workspace_outcome \gset
set local role provena_migrator;
rollback to savepoint changed_provider_workspace;
select is(:'changed_workspace_outcome'::text, 'unavailable'::text,
  'changing the provider workspace closes authority pinned to the old workspace');

savepoint expired_capability_evidence;
insert into app.sending_release_capability_evidence(
  id, provider_connection_id, provider_workspace_key, provider_credential_sha256,
  capabilities, observed_at, valid_until, evidence_sha256,
  recorded_by_member_id, correlation_id, recorded_at
) values(
  pg_temp.s20a_id(501), pg_temp.s20a_id(41), 'workspace-a',
  'sha256:' || pg_catalog.repeat('b',64), pg_temp.s20a_capabilities(),
  clock_timestamp() - interval '2 days', clock_timestamp() - interval '1 day',
  'sha256:' || pg_catalog.repeat('5',64), pg_temp.s20a_id(11),
  pg_temp.s20a_id(502), clock_timestamp() - interval '2 days'
);
set local role provena_release_operator;
select private.authorize_sending_release(
  pg_temp.s20a_id(501), pg_temp.s20a_id(11),
  'Expired evidence cannot authorize release.', clock_timestamp() - interval '1 minute',
  clock_timestamp() + interval '1 day', pg_temp.s20a_id(503),
  pg_temp.s20a_id(504))->>'outcome' as expired_evidence_outcome \gset
set local role provena_migrator;
rollback to savepoint expired_capability_evidence;
select is(:'expired_evidence_outcome'::text, 'refused'::text,
  'expired capability evidence cannot authorize a release');

savepoint expired_newest_authorization;
insert into app.sending_release_capability_evidence(
  id, provider_connection_id, provider_workspace_key, provider_credential_sha256,
  capabilities, observed_at, valid_until, evidence_sha256,
  recorded_by_member_id, correlation_id, recorded_at
) values(
  pg_temp.s20a_id(505), pg_temp.s20a_id(41), 'workspace-a',
  'sha256:' || pg_catalog.repeat('b',64), pg_temp.s20a_capabilities(),
  clock_timestamp() - interval '2 days', clock_timestamp() + interval '5 days',
  'sha256:' || pg_catalog.repeat('6',64), pg_temp.s20a_id(11),
  pg_temp.s20a_id(506), clock_timestamp() - interval '2 days'
);
insert into app.sending_release_authorizations(
  id, provider_connection_id, provider_workspace_key, capability_evidence_id,
  authorized_by_member_id, generation, normalized_reason, idempotency_key,
  correlation_id, valid_from, valid_until, authorized_at
) values(
  pg_temp.s20a_id(507), pg_temp.s20a_id(41), 'workspace-a', pg_temp.s20a_id(505),
  pg_temp.s20a_id(11), 2, 'Historically valid synthetic authorization.',
  pg_temp.s20a_id(508), pg_temp.s20a_id(509), clock_timestamp() - interval '2 days',
  clock_timestamp() - interval '1 day', clock_timestamp() - interval '2 days'
);
set local role provena_worker;
select private.current_sending_release_authority(
  pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('b',64))->>'outcome'
  as expired_newest_outcome \gset
set local role provena_migrator;
rollback to savepoint expired_newest_authorization;
select is(:'expired_newest_outcome'::text, 'unavailable'::text,
  'an expired newest generation suppresses an older still-valid authorization');

-- This transactional pgTAP file has one database session, so it cannot prove
-- that a second session blocks on the evidence, account-generation, or
-- revocation advisory locks. A separate two-session concurrency test must hold
-- each lock in one connection and assert blocking plus the replay/conflict or
-- monotonic-generation result in another connection.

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
  'revoked'::text, 'an active Member can revoke an existing authorization');
set local role provena_release_operator;
insert into s20a_results values(
  'revocation-replay',
  private.revoke_sending_release_authorization(
    (select (value->>'authorizationId')::uuid from s20a_results where name = 'authorization'),
    pg_temp.s20a_id(12), 'Operator revoked release.',
    pg_temp.s20a_id(301), pg_temp.s20a_id(303))
);
insert into s20a_results values(
  'revocation-conflict',
  private.revoke_sending_release_authorization(
    (select (value->>'authorizationId')::uuid from s20a_results where name = 'authorization'),
    pg_temp.s20a_id(12), 'A conflicting revocation reason.',
    pg_temp.s20a_id(304), pg_temp.s20a_id(305))
);
set local role provena_migrator;
select is(
  (select value->>'outcome' from s20a_results where name = 'revocation-replay'),
  'replayed'::text,
  'an exact revocation replay returns the original revocation'
);
select is(
  (select value->>'outcome' from s20a_results where name = 'revocation-conflict'),
  'conflict'::text,
  'a second revocation with different intent conflicts'
);

set local role provena_worker;
insert into s20a_results values(
  'revoked', private.current_sending_release_authority(
    pg_temp.s20a_id(41),'sha256:' || pg_catalog.repeat('b',64)));
set local role provena_migrator;

select is((select value->>'outcome' from s20a_results where name = 'revoked'),
  'unavailable'::text, 'revocation immediately removes ordinary release authority');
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
