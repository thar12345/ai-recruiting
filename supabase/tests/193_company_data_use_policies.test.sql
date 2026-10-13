-- PRO-348: per-Company data-use (training) policy. Append-only history, the
-- newest-row pointer, the record and read doors, the creation door that
-- records the required opt-in with the Company, and the helper later export
-- work calls. No policy row means not allowed.
begin;

select plan(62);

-- 1. The revision row. Purely additive for an older build, so the floor holds.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012150600'
    and revision.minimum_runtime_revision = '20261012150000'
    and revision.release_sha is null),
  'the data-use policy revision keeps the previous runtime floor');

-- 2. Functions and privileges.
select has_function('private', 'company_training_use_allowed_at',
  array['uuid', 'timestamp with time zone'], 'the helper exists');
select has_function('private', 'load_company_data_use_policies',
  array['uuid', 'uuid', 'uuid'], 'the read door exists');
select has_function('private', 'record_company_data_use_policy',
  array['uuid', 'uuid', 'uuid', 'bigint', 'text', 'text', 'text', 'timestamp with time zone', 'text', 'uuid', 'uuid'],
  'the record door exists');
select has_function('private', 'create_role_draft_with_company_policy_and_job_description',
  array['uuid', 'uuid', 'text', 'uuid', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'smallint', 'uuid', 'uuid'],
  'the creation door with the opt-in exists');
select has_function('private', 'create_role_draft_with_company_and_job_description',
  array['uuid', 'uuid', 'text', 'uuid', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'smallint', 'uuid', 'uuid'],
  'the pre-opt-in creation door stays as the owner-run inner door');

select function_privs_are('private', 'load_company_data_use_policies',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read policies');
select function_privs_are('private', 'record_company_data_use_policy',
  array['uuid', 'uuid', 'uuid', 'bigint', 'text', 'text', 'text', 'timestamp with time zone', 'text', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can record a policy');
select function_privs_are('private', 'create_role_draft_with_company_policy_and_job_description',
  array['uuid', 'uuid', 'text', 'uuid', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'smallint', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can create with the opt-in');
select ok(not exists (
  select 1
  from pg_catalog.unnest(array['provena_worker', 'authenticated', 'anon', 'provena_backup']) as role_names(role_name)
  cross join pg_catalog.unnest(array[
    'private.load_company_data_use_policies(uuid,uuid,uuid)',
    'private.record_company_data_use_policy(uuid,uuid,uuid,bigint,text,text,text,timestamp with time zone,text,uuid,uuid)',
    'private.create_role_draft_with_company_policy_and_job_description(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid)'
  ]) as function_names(function_name)
  where pg_catalog.has_function_privilege(role_names.role_name, function_names.function_name, 'EXECUTE')),
  'no other runtime role can call the three web doors');
select ok(not exists (
  select 1
  from pg_catalog.unnest(array['provena_web', 'provena_worker', 'authenticated', 'anon', 'provena_backup', 'public']) as role_names(role_name)
  where pg_catalog.has_function_privilege(role_names.role_name,
    'private.company_training_use_allowed_at(uuid,timestamp with time zone)', 'EXECUTE')),
  'the helper has no runtime grant');

-- 3. The new table and column.
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.company_data_use_policies'::pg_catalog.regclass),
  'row-level security is enabled on the policy table');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.company_data_use_policies'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'runtime roles hold no privilege on the policy table');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.company_data_use_policies'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the policy table');
select col_type_is('app', 'companies', 'current_data_use_policy_id', 'uuid',
  'a Company points at its newest policy');
select col_is_null('app', 'companies', 'current_data_use_policy_id',
  'the pointer is nullable so an existing Company starts unknown');
select has_trigger('app', 'company_data_use_policies', 'company_data_use_policies_immutable',
  'the history is guarded as immutable');
select has_index('app', 'company_data_use_policies', 'company_data_use_policies_company_effective_idx',
  'the helper lookup is indexed');
select is((
  select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.company_data_use_policies'::pg_catalog.regclass
    and constraint_row.contype = 'c'),
  array[
    'company_data_use_policies_basis_code_check',
    'company_data_use_policies_document_reference_check',
    'company_data_use_policies_effective_check',
    'company_data_use_policies_note_check',
    'company_data_use_policies_training_use_check'],
  'the closed vocabularies and bounds are check constraints');

-- 4. Fixtures.
grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000019301'),
  ('00000000-0000-4000-8000-000000019302');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
   'data-use-active@example.test', 'Data Use Recorder', 'active', null),
  ('00000000-0000-4000-8000-000000019312', '00000000-0000-4000-8000-000000019302',
   'data-use-revoked@example.test', 'Data Use Revoked', 'revoked', '2026-10-01 00:00:00+00');
insert into app.companies (id, name, slug, status, created_by_member_id, archived_at) values
  ('00000000-0000-4000-8000-000000019321', 'Data Use No Policy Co', 'data-use-no-policy-co', 'active',
   '00000000-0000-4000-8000-000000019311', null),
  ('00000000-0000-4000-8000-000000019322', 'Data Use Archived Co', 'data-use-archived-co', 'archived',
   '00000000-0000-4000-8000-000000019311', '2026-10-01 00:00:00+00'),
  ('00000000-0000-4000-8000-000000019323', 'Data Use Record Co', 'data-use-record-co', 'active',
   '00000000-0000-4000-8000-000000019311', null),
  ('00000000-0000-4000-8000-000000019325', 'Data Use Helper Co', 'data-use-helper-co', 'active',
   '00000000-0000-4000-8000-000000019311', null),
  ('00000000-0000-4000-8000-000000019326', 'Data Use Existing Co', 'data-use-existing-co', 'active',
   '00000000-0000-4000-8000-000000019311', null);

-- 5. The helper. Fail closed with no row, then follow the policy in force.
select is(private.company_training_use_allowed_at(
    '00000000-0000-4000-8000-000000019325', '2026-10-01 12:00:00+00'),
  false, 'a Company with no policy row is not allowed');

insert into app.company_data_use_policies (
  id, company_id, training_use, basis_code, effective_from, recorded_by_member_id, recorded_at) values
  ('00000000-0000-4000-8000-000000019331', '00000000-0000-4000-8000-000000019325', 'allowed',
   'onboarding_clause', '2026-09-01 00:00:00+00', '00000000-0000-4000-8000-000000019311', '2026-09-02 00:00:00+00');
select is(array[
    private.company_training_use_allowed_at('00000000-0000-4000-8000-000000019325', '2026-10-01 12:00:00+00'),
    private.company_training_use_allowed_at('00000000-0000-4000-8000-000000019325', '2026-09-01 00:00:00+00'),
    private.company_training_use_allowed_at('00000000-0000-4000-8000-000000019325', '2026-08-31 23:59:59+00')],
  array[true, true, false], 'allowed applies from its effective instant and not before');

insert into app.company_data_use_policies (
  id, company_id, training_use, basis_code, effective_from, recorded_by_member_id, recorded_at) values
  ('00000000-0000-4000-8000-000000019332', '00000000-0000-4000-8000-000000019325', 'denied',
   'client_instruction', '2026-09-20 00:00:00+00', '00000000-0000-4000-8000-000000019311', '2026-09-21 00:00:00+00');
select is(array[
    private.company_training_use_allowed_at('00000000-0000-4000-8000-000000019325', '2026-09-25 00:00:00+00'),
    private.company_training_use_allowed_at('00000000-0000-4000-8000-000000019325', '2026-09-10 00:00:00+00')],
  array[false, true], 'a later denial excludes what follows it and leaves the earlier window allowed');

insert into app.company_data_use_policies (
  id, company_id, training_use, basis_code, effective_from, recorded_by_member_id, recorded_at) values
  ('00000000-0000-4000-8000-000000019333', '00000000-0000-4000-8000-000000019325', 'unknown',
   'correction', '2026-09-30 00:00:00+00', '00000000-0000-4000-8000-000000019311', '2026-09-30 01:00:00+00');
select is(private.company_training_use_allowed_at(
    '00000000-0000-4000-8000-000000019325', '2026-10-01 00:00:00+00'),
  false, 'an explicit unknown is not allowed');

insert into app.company_data_use_policies (
  id, company_id, training_use, basis_code, effective_from, recorded_by_member_id, recorded_at) values
  ('00000000-0000-4000-8000-000000019334', '00000000-0000-4000-8000-000000019325', 'allowed',
   'contract_amendment', '2026-09-30 00:00:00+00', '00000000-0000-4000-8000-000000019311', '2026-09-30 02:00:00+00');
select is(private.company_training_use_allowed_at(
    '00000000-0000-4000-8000-000000019325', '2026-10-01 00:00:00+00'),
  true, 'the newer recording wins a tie on the effective instant');

select is(array[
    private.company_training_use_allowed_at(null, '2026-10-01 00:00:00+00'),
    private.company_training_use_allowed_at('00000000-0000-4000-8000-000000019325', null),
    private.company_training_use_allowed_at(null, null),
    private.company_training_use_allowed_at('00000000-0000-4000-8000-000000019999', '2026-10-01 00:00:00+00')],
  array[false, false, false, false],
  'null arguments and a Company that does not exist return false, never null');

select throws_ok(
  $$update app.company_data_use_policies set note = 'edited' where id = '00000000-0000-4000-8000-000000019331'$$,
  '55000', 'immutable product history rows cannot be updated or deleted',
  'a recorded policy cannot be updated');
select throws_ok(
  $$delete from app.company_data_use_policies where id = '00000000-0000-4000-8000-000000019331'$$,
  '55000', 'immutable product history rows cannot be updated or deleted',
  'a recorded policy cannot be deleted');
select throws_ok(
  $$insert into app.company_data_use_policies (company_id, training_use, basis_code, effective_from, recorded_by_member_id, recorded_at)
    values ('00000000-0000-4000-8000-000000019325', 'allowed', 'onboarding_clause', '2026-10-02 00:00:00+00',
      '00000000-0000-4000-8000-000000019311', '2026-10-01 00:00:00+00')$$,
  '23514', null, 'a policy cannot be dated after it was recorded');

-- 6. The record door.
reset role;
set local role provena_web;

select is((select record.outcome from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  '00000000-0000-4000-8000-000000019323', 0, 'allowed', 'contract_amendment', '  MSA section 9  ',
  pg_catalog.transaction_timestamp() - interval '1 day', 'Signed by the client lead',
  '00000000-0000-4000-8000-000000019341', '00000000-0000-4000-8000-000000019351') as record),
  'recorded', 'a Member records the first policy');

select is((select array[record.outcome, record.lock_version::text, record.was_replayed::text]
  from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  '00000000-0000-4000-8000-000000019323', 0, 'allowed', 'contract_amendment', '  MSA section 9  ',
  pg_catalog.transaction_timestamp() - interval '1 day', 'Signed by the client lead',
  '00000000-0000-4000-8000-000000019341', '00000000-0000-4000-8000-000000019351') as record),
  array['recorded', '1', 'true'], 'the same key and request replays the stored result');

select is((select record.outcome from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  '00000000-0000-4000-8000-000000019323', 0, 'denied', 'contract_amendment', '  MSA section 9  ',
  pg_catalog.transaction_timestamp() - interval '1 day', 'Signed by the client lead',
  '00000000-0000-4000-8000-000000019341', '00000000-0000-4000-8000-000000019351') as record),
  'idempotency_conflict', 'the same key with a different request conflicts');

select is((select array[record.outcome, record.lock_version::text]
  from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  '00000000-0000-4000-8000-000000019323', 0, 'denied', 'client_instruction', null,
  pg_catalog.transaction_timestamp() - interval '1 hour', null,
  '00000000-0000-4000-8000-000000019342', '00000000-0000-4000-8000-000000019352') as record),
  array['lock_conflict', '1'], 'a stale Company lock_version is refused with the current one');

select is((select array[record.outcome, record.lock_version::text, record.was_replayed::text]
  from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  '00000000-0000-4000-8000-000000019323', 1, 'denied', 'client_instruction', null,
  pg_catalog.transaction_timestamp() - interval '1 hour', null,
  '00000000-0000-4000-8000-000000019343', '00000000-0000-4000-8000-000000019353') as record),
  array['recorded', '2', 'false'], 'a second policy records against the new lock_version');

select is((select array[record.outcome, record.lock_version::text]
  from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  '00000000-0000-4000-8000-000000019323', 2, 'allowed', 'correction', 'Earlier clause found',
  pg_catalog.transaction_timestamp() - interval '3 days', null,
  '00000000-0000-4000-8000-000000019348', '00000000-0000-4000-8000-000000019359') as record),
  array['recorded', '3'], 'a policy for an earlier effective date records as history');

select is((select record.outcome from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019312', '00000000-0000-4000-8000-000000019302',
  '00000000-0000-4000-8000-000000019323', 3, 'allowed', 'correction', null,
  pg_catalog.transaction_timestamp(), null,
  '00000000-0000-4000-8000-000000019344', '00000000-0000-4000-8000-000000019354') as record),
  'actor_forbidden', 'a revoked Member is refused');

select is((select record.outcome from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019302',
  '00000000-0000-4000-8000-000000019323', 2, 'allowed', 'correction', null,
  pg_catalog.transaction_timestamp(), null,
  '00000000-0000-4000-8000-000000019345', '00000000-0000-4000-8000-000000019355') as record),
  'actor_forbidden', 'a Member id paired with another identity is refused');

select is((select record.outcome from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  '00000000-0000-4000-8000-000000019322', 0, 'allowed', 'correction', null,
  pg_catalog.transaction_timestamp(), null,
  '00000000-0000-4000-8000-000000019346', '00000000-0000-4000-8000-000000019356') as record),
  'company_inactive', 'an archived Company is refused');

select is((select record.outcome from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  '00000000-0000-4000-8000-000000019998', 0, 'allowed', 'correction', null,
  pg_catalog.transaction_timestamp(), null,
  '00000000-0000-4000-8000-000000019347', '00000000-0000-4000-8000-000000019357') as record),
  'not_found', 'a Company that does not exist is not found');

select is((
  select pg_catalog.array_agg(record.outcome order by attempt.ordinal)
  from (values
    (1, 'maybe', 'correction', pg_catalog.transaction_timestamp(), 'x', 0::bigint),
    (2, 'allowed', 'other', pg_catalog.transaction_timestamp(), 'x', 0::bigint),
    (3, 'allowed', 'correction', pg_catalog.transaction_timestamp() + interval '1 day', 'x', 0::bigint),
    (4, 'allowed', 'correction', '1999-12-31 00:00:00+00'::timestamptz, 'x', 0::bigint),
    (5, 'allowed', 'correction', pg_catalog.transaction_timestamp(), pg_catalog.repeat('n', 2001), 0::bigint),
    (6, 'allowed', 'correction', pg_catalog.transaction_timestamp(), 'x', -1::bigint)
  ) as attempt(ordinal, training_use, basis_code, effective_from, note, expected_lock)
  cross join lateral private.record_company_data_use_policy(
    '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
    '00000000-0000-4000-8000-000000019323', attempt.expected_lock, attempt.training_use,
    attempt.basis_code, null, attempt.effective_from, attempt.note,
    pg_catalog.gen_random_uuid(), pg_catalog.gen_random_uuid()) as record),
  array['invalid_request', 'invalid_request', 'invalid_request', 'invalid_request', 'invalid_request', 'invalid_request'],
  'an unknown value, a future or ancient date, an over-long note and a negative lock are invalid');

select is((select record.outcome from private.record_company_data_use_policy(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  '00000000-0000-4000-8000-000000019323', 2, 'allowed', 'correction', null,
  pg_catalog.transaction_timestamp(), null, null,
  '00000000-0000-4000-8000-000000019358') as record),
  'invalid_request', 'a missing idempotency key is invalid');

-- What the record door stored.
reset role;
set local role provena_migrator;

select is((
  select pg_catalog.jsonb_build_object(
    'rows', pg_catalog.count(*),
    'recorder', pg_catalog.min(policy_row.recorded_by_member_id::text),
    'documented', pg_catalog.count(*) filter (where policy_row.document_reference = 'MSA section 9'
      and policy_row.training_use = 'allowed' and policy_row.basis_code = 'contract_amendment'))
  from app.company_data_use_policies as policy_row
  where policy_row.company_id = '00000000-0000-4000-8000-000000019323'),
  '{"rows": 3, "recorder": "00000000-0000-4000-8000-000000019311", "documented": 1}'::jsonb,
  'three policies are stored with the recorder and the trimmed document reference');

select is((
  select array[
    (company_row.current_data_use_policy_id = (
      select in_force.id from app.company_data_use_policies as in_force
      where in_force.company_id = company_row.id and in_force.training_use = 'denied'))::text,
    company_row.lock_version::text]
  from app.companies as company_row
  where company_row.id = '00000000-0000-4000-8000-000000019323'),
  array['true', '3'],
  'the Company points at the policy in force, not at a later-recorded earlier one, and its lock_version advanced three times');

select is(array[
    private.company_training_use_allowed_at('00000000-0000-4000-8000-000000019323', pg_catalog.transaction_timestamp()),
    private.company_training_use_allowed_at('00000000-0000-4000-8000-000000019323', pg_catalog.transaction_timestamp() - interval '12 hours')],
  array[false, true], 'the helper follows the recorded history');

select is((
  select pg_catalog.count(*)::integer
  from app.audit_events as audit_row
  where audit_row.action = 'company.data_use_policy.recorded'
    and audit_row.resource_id = '00000000-0000-4000-8000-000000019323'
    and audit_row.actor_kind = 'member'
    and audit_row.member_id = '00000000-0000-4000-8000-000000019311'
    and audit_row.correlation_id in (
      '00000000-0000-4000-8000-000000019351', '00000000-0000-4000-8000-000000019353',
      '00000000-0000-4000-8000-000000019359')
    and audit_row.after_json ->> 'policyId' is not null
    and audit_row.after_json::text not like '%MSA%'
    and audit_row.after_json::text not like '%Signed by%'
    and (audit_row.after_json ->> 'hasDocumentReference')::boolean is not null),
  3, 'each recording writes one audit row that carries no free text');

select is((
  select pg_catalog.count(*)::integer
  from app.idempotency_records as record_row
  where record_row.scope = 'company.data_use_policy:00000000-0000-4000-8000-000000019323'
    and record_row.status = 'completed'),
  3, 'each recording stores a completed idempotency record');

-- 7. The read door.
reset role;
set local role provena_web;

select is((select array[read.outcome, read.company_lock_version::text,
    pg_catalog.jsonb_array_length(read.policies_json)::text,
    read.policies_json -> 0 ->> 'trainingUse',
    read.policies_json -> 1 ->> 'trainingUse',
    read.policies_json -> 1 ->> 'documentReference',
    read.policies_json -> 0 ->> 'recordedByDisplayName',
    (read.current_policy_id::text = read.policies_json -> 0 ->> 'policyId')::text]
  from private.load_company_data_use_policies(
    '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
    '00000000-0000-4000-8000-000000019323') as read),
  array['loaded', '3', '3', 'denied', 'allowed', 'MSA section 9', 'Data Use Recorder', 'true'],
  'the read door lists the history by effective date, newest first, led by the current policy');

select is((select array[read.outcome, read.company_lock_version::text, read.current_policy_id::text,
    read.policies_json::text]
  from private.load_company_data_use_policies(
    '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
    '00000000-0000-4000-8000-000000019321') as read),
  array['loaded', '0', null, '[]'], 'a Company with no policy loads an empty history');

select is((select read.outcome from private.load_company_data_use_policies(
    '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
    '00000000-0000-4000-8000-000000019322') as read),
  'not_found', 'an archived Company is not found');

select is((select read.outcome from private.load_company_data_use_policies(
    '00000000-0000-4000-8000-000000019312', '00000000-0000-4000-8000-000000019302',
    '00000000-0000-4000-8000-000000019323') as read),
  'actor_forbidden', 'a revoked Member cannot read the history');

-- 8. The creation door.
select is((select created.outcome from private.create_role_draft_with_company_policy_and_job_description(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  'new', null, 'Data Use Allowed Opt In Co', null, 'allowed', 'Allowed Opt In Role', null, null, 'none', null, null, null, null,
  3::smallint, '00000000-0000-4000-8000-000000019361', '00000000-0000-4000-8000-000000019371') as created),
  'created', 'a new Company with the opt-in checked is created');

select is((select created.outcome from private.create_role_draft_with_company_policy_and_job_description(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  'new', null, 'Data Use Allowed Opt In Co', null, 'allowed', 'Allowed Opt In Role', null, null, 'none', null, null, null, null,
  3::smallint, '00000000-0000-4000-8000-000000019361', '00000000-0000-4000-8000-000000019372') as created),
  'replayed', 'the same creation replays');

select is((select created.outcome from private.create_role_draft_with_company_policy_and_job_description(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  'new', null, 'Data Use Allowed Opt In Co', null, 'denied', 'Allowed Opt In Role', null, null, 'none', null, null, null, null,
  3::smallint, '00000000-0000-4000-8000-000000019361', '00000000-0000-4000-8000-000000019373') as created),
  'idempotency_conflict', 'a replay with a different opt-in conflicts');

select is((select created.outcome from private.create_role_draft_with_company_policy_and_job_description(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  'new', null, 'Data Use Denied Opt Out Co', null, 'denied', 'Denied Opt Out Role', null, null, 'none', null, null, null, null,
  3::smallint, '00000000-0000-4000-8000-000000019362', '00000000-0000-4000-8000-000000019374') as created),
  'created', 'a new Company with the opt-in unchecked is created as denied');

select is((
  select pg_catalog.array_agg(created.outcome order by attempt.ordinal)
  from (values
    (1, 'new', null::text, 'Data Use Missing Co', '00000000-0000-4000-8000-000000019363'::uuid),
    (2, 'new', 'unknown', 'Data Use Unknown Co', '00000000-0000-4000-8000-000000019364'::uuid),
    (3, 'new', 'maybe', 'Data Use Maybe Co', '00000000-0000-4000-8000-000000019365'::uuid),
    (4, 'existing', 'allowed', null, '00000000-0000-4000-8000-000000019366'::uuid)
  ) as attempt(ordinal, company_mode, training_use, company_name, idempotency_key)
  cross join lateral private.create_role_draft_with_company_policy_and_job_description(
    '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
    attempt.company_mode,
    case when attempt.company_mode = 'existing' then '00000000-0000-4000-8000-000000019326'::uuid end,
    attempt.company_name, null, attempt.training_use, 'Refused Role', null, null, 'none', null, null, null, null,
    3::smallint, attempt.idempotency_key, pg_catalog.gen_random_uuid()) as created),
  array['invalid_request', 'invalid_request', 'invalid_request', 'invalid_request'],
  'a missing, unknown or misplaced opt-in is invalid and creates nothing');

select is((select created.outcome from private.create_role_draft_with_company_policy_and_job_description(
  '00000000-0000-4000-8000-000000019312', '00000000-0000-4000-8000-000000019302',
  'new', null, 'Data Use Revoked Creator Co', null, 'allowed', 'Revoked Role', null, null, 'none', null, null, null, null,
  3::smallint, '00000000-0000-4000-8000-000000019367', '00000000-0000-4000-8000-000000019375') as created),
  'actor_forbidden', 'a revoked Member cannot create a Company with an opt-in');

select is((select created.outcome from private.create_role_draft_with_company_policy_and_job_description(
  '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
  'existing', '00000000-0000-4000-8000-000000019326', null, null, null, 'Existing Company Role', null, null, 'none', null, null, null, null,
  3::smallint, '00000000-0000-4000-8000-000000019368', '00000000-0000-4000-8000-000000019376') as created),
  'created', 'an existing Company needs and records no opt-in');

-- The pre-opt-in door is owner-only: a web session cannot create a Company
-- without recording its opt-in.
select throws_ok(
  $legacy$
    select * from private.create_role_draft_with_company_and_job_description(
      '00000000-0000-4000-8000-000000019311', '00000000-0000-4000-8000-000000019301',
      'new', null, 'Data Use Legacy Door Co', null, 'Legacy Door Role', null, null, 'none', null, null, null, null,
      3::smallint, '00000000-0000-4000-8000-000000019369', '00000000-0000-4000-8000-000000019377')
  $legacy$,
  '42501', null, 'the web runtime can no longer create a Company through the pre-opt-in door');

reset role;
set local role provena_migrator;

select is((
  select pg_catalog.jsonb_build_object(
    'rows', pg_catalog.count(policy_row.id),
    'training', pg_catalog.min(policy_row.training_use),
    'basis', pg_catalog.min(policy_row.basis_code),
    'recorder', pg_catalog.min(policy_row.recorded_by_member_id::text),
    'document', pg_catalog.min(policy_row.document_reference),
    'note', pg_catalog.min(policy_row.note),
    'pointer', pg_catalog.bool_and(company_row.current_data_use_policy_id = policy_row.id),
    'lock', pg_catalog.min(company_row.lock_version),
    'effective', pg_catalog.bool_and(policy_row.effective_from = policy_row.recorded_at))
  from app.companies as company_row
  join app.company_data_use_policies as policy_row on policy_row.company_id = company_row.id
  where company_row.name = 'Data Use Allowed Opt In Co'),
  '{"rows": 1, "training": "allowed", "basis": "onboarding_clause", "recorder": "00000000-0000-4000-8000-000000019311",
    "document": null, "note": null, "pointer": true, "lock": 1, "effective": true}'::jsonb,
  'creation recorded one onboarding policy for the Member, pointed the Company at it and advanced the lock');

select is((
  select array[
    private.company_training_use_allowed_at(company_row.id, pg_catalog.transaction_timestamp())::text,
    (select policy_row.training_use from app.company_data_use_policies as policy_row
      where policy_row.company_id = company_row.id)]
  from app.companies as company_row
  where company_row.name = 'Data Use Denied Opt Out Co'),
  array['false', 'denied'], 'an unchecked opt-in records denied, which the helper excludes');

select is((
  select pg_catalog.count(*)::integer
  from app.audit_events as audit_row
  join app.companies as company_row on company_row.id = audit_row.resource_id
  where company_row.name = 'Data Use Allowed Opt In Co'
    and audit_row.action in ('company.created', 'company.data_use_policy.recorded')
    and audit_row.correlation_id = '00000000-0000-4000-8000-000000019371'),
  2, 'creation and the policy share one correlation id');

select is((
  select pg_catalog.count(*)::integer
  from app.companies as company_row
  join app.company_data_use_policies as policy_row on policy_row.company_id = company_row.id
  where company_row.name in ('Data Use Existing Co', 'Data Use Legacy Door Co', 'Data Use Revoked Creator Co',
    'Data Use Missing Co', 'Data Use Unknown Co', 'Data Use Maybe Co')),
  0, 'an existing Company, the refused pre-opt-in door and every refusal leave no policy row');

select is((
  select pg_catalog.count(*)::integer from app.companies
  where name in ('Data Use Legacy Door Co', 'Data Use Revoked Creator Co', 'Data Use Missing Co',
    'Data Use Unknown Co', 'Data Use Maybe Co')),
  0, 'a refused creation leaves no Company behind');

select * from finish();
rollback;
