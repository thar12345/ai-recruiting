-- A Member invites a client contact to connect through a seven-day private link.
begin;
select no_plan();

create function pg_temp.c(n integer) returns uuid language sql immutable as $fn$
  select ('36100000-0000-4000-8000-' || pg_catalog.lpad(n::text, 12, '0'))::uuid;
$fn$;
create function pg_temp.hash(value text) returns text language sql immutable as $fn$
  select pg_catalog.encode(extensions.digest(value, 'sha256'), 'hex');
$fn$;
create function pg_temp.violated(statement text) returns text language plpgsql as $fn$
declare violated_name text;
begin
  execute statement;
  return 'none';
exception when others then
  get stacked diagnostics violated_name = constraint_name;
  return coalesce(violated_name, sqlstate);
end
$fn$;

select ok(exists(select 1 from app.schema_revisions where revision = '20261130133837'
  and minimum_runtime_revision = '20261130074140' and release_sha is null),
  'the client connect revision is additive and keeps the runtime floor');

select has_function('private', 'create_client_connect_invitation',
  array['uuid','uuid','uuid','text','text','text','text','text','uuid','uuid'],
  'the create door exists');
select has_function('private', 'revoke_client_connect_invitation',
  array['uuid','uuid','uuid','uuid'], 'the revoke door exists');
select has_function('private', 'open_client_connect_invitation', array['text'],
  'the open door exists');

select ok(not exists(
  select 1 from (values
    ('private.create_client_connect_invitation(uuid,uuid,uuid,text,text,text,text,text,uuid,uuid)'),
    ('private.revoke_client_connect_invitation(uuid,uuid,uuid,uuid)'),
    ('private.open_client_connect_invitation(text)')) door(signature)
  cross join (values ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
    ('supabase_auth_admin'), ('provena_worker'), ('provena_release_operator'), ('provena_backup')) caller(name)
  where pg_catalog.has_function_privilege(caller.name, door.signature, 'EXECUTE')),
  'no role but the web runtime can call a client connect door');
select ok(
  pg_catalog.has_function_privilege('provena_web',
    'private.create_client_connect_invitation(uuid,uuid,uuid,text,text,text,text,text,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
    'private.revoke_client_connect_invitation(uuid,uuid,uuid,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
    'private.open_client_connect_invitation(text)', 'EXECUTE'),
  'the web runtime can call all three client connect doors');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'app.client_connect_invitations'::regclass),
  'row-level security is on for the invitations table');
select is((
  select pg_catalog.count(*)::integer from pg_catalog.pg_class relation
  cross join (values ('provena_web'), ('provena_worker')) runtime(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) privilege(name)
  where relation.oid = 'app.client_connect_invitations'::regclass
    and pg_catalog.has_table_privilege(runtime.role_name, relation.oid, privilege.name)),
  0, 'runtime roles hold no table privilege on the invitations table');
select is((select pg_catalog.array_agg(polname::text order by polname) from pg_catalog.pg_policy
  where polrelid = 'app.client_connect_invitations'::regclass), array['backup_select'],
  'only the backup read policy exists on the invitations table');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.client_connect_invitations', 'select'),
  'the backup role can read the invitations table');

grant provena_web, provena_worker to postgres with inherit false, set true;
insert into auth.users(id) values (pg_temp.c(1)), (pg_temp.c(2)), (pg_temp.c(3));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name) values
  (pg_temp.c(11), pg_temp.c(1), 'inviter@example.test', 'Ivy Inviter'),
  (pg_temp.c(12), pg_temp.c(2), 'revoked-inviter@example.test', 'Revoked Inviter'),
  (pg_temp.c(13), pg_temp.c(3), 'nameless-inviter@example.test', null);
update app.members set status = 'revoked', revoked_at = pg_catalog.now() where id = pg_temp.c(12);
insert into app.companies(id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.c(21), 'Acme Client', 'acme-client', 'UTC', pg_temp.c(11)),
  (pg_temp.c(23), 'Third Client', 'third-client', 'UTC', pg_temp.c(11));
insert into app.companies(id, name, slug, time_zone, status, archived_at, created_by_member_id) values
  (pg_temp.c(22), 'Archived Client', 'archived-client', 'UTC', 'archived', pg_catalog.now(), pg_temp.c(11));

-- Table constraints, by direct insert as the owner.
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'ok@example.test',
    '$sql$ || pg_temp.hash('direct-ok') || $sql$', '36100000-0000-4000-8000-000000000011',
    '36100000-0000-4000-8000-000000000099')$sql$), 'none',
  'a well-formed row for an existing Company is accepted');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (contact_email, token_hash, created_by_member_id, correlation_id)
  values ('neither@example.test', '$sql$ || pg_temp.hash('direct-neither') || $sql$',
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_company_choice', 'neither a Company nor a proposed name is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, proposed_company_name, proposed_training_use, contact_email, token_hash,
   created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'Both Inc', 'denied', 'both@example.test',
    '$sql$ || pg_temp.hash('direct-both') || $sql$', '36100000-0000-4000-8000-000000000011',
    '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_company_choice', 'both a Company and a proposed name are refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (proposed_company_name, contact_email, token_hash, created_by_member_id, correlation_id)
  values ('No Choice Inc', 'nochoice@example.test', '$sql$ || pg_temp.hash('direct-nochoice') || $sql$',
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_company_choice', 'a proposed name without a data-use choice is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, proposed_training_use, contact_email, token_hash, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'allowed', 'stray@example.test',
    '$sql$ || pg_temp.hash('direct-stray') || $sql$', '36100000-0000-4000-8000-000000000011',
    '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_company_choice', 'a data-use choice without a proposed name is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (proposed_company_name, proposed_training_use, contact_email, token_hash,
   created_by_member_id, correlation_id)
  values ('Maybe Inc', 'maybe', 'maybe@example.test', '$sql$ || pg_temp.hash('direct-maybe') || $sql$',
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_training_use_check', 'a data-use choice other than allowed or denied is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'badhash@example.test', 'ABC',
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_token_check', 'a token hash that is not 64 lowercase hex characters is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'not-an-email', '$sql$ || pg_temp.hash('direct-email') || $sql$',
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_email_check', 'a malformed contact email is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, contact_name, token_hash, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'name@example.test', E'Line\nBreak',
    '$sql$ || pg_temp.hash('direct-name') || $sql$', '36100000-0000-4000-8000-000000000011',
    '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_name_check', 'a contact name with a control character is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, status, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'status@example.test',
    '$sql$ || pg_temp.hash('direct-status') || $sql$', 'lost',
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_status_check', 'an unknown status is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, created_at, expires_at, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'expiry@example.test',
    '$sql$ || pg_temp.hash('direct-expiry') || $sql$', pg_catalog.now(), pg_catalog.now() + interval '8 days',
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_expiry_check', 'an expiry other than seven days after creation is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, status, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'revoked@example.test',
    '$sql$ || pg_temp.hash('direct-revoked') || $sql$', 'revoked',
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_revoked', 'a revoked row needs revoked_at');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, revoked_at, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'stray-revoked@example.test',
    '$sql$ || pg_temp.hash('direct-stray-revoked') || $sql$', pg_catalog.now(),
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_revoked', 'revoked_at needs the revoked status');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, status, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'opened@example.test',
    '$sql$ || pg_temp.hash('direct-opened') || $sql$', 'opened',
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_opened', 'an opened row needs opened_at');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, status, opened_at, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'accepted@example.test',
    '$sql$ || pg_temp.hash('direct-accepted') || $sql$', 'accepted', pg_catalog.now(),
    '36100000-0000-4000-8000-000000000011', '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_accepted', 'an accepted row needs accepted_at');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'ok@example.test',
    '$sql$ || pg_temp.hash('direct-second') || $sql$', '36100000-0000-4000-8000-000000000011',
    '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_live_key', 'a second live row for the same contact and Company is refused');
select is(pg_temp.violated($sql$insert into app.client_connect_invitations
  (company_id, contact_email, token_hash, created_by_member_id, correlation_id)
  values ('36100000-0000-4000-8000-000000000021', 'other-ok@example.test',
    '$sql$ || pg_temp.hash('direct-ok') || $sql$', '36100000-0000-4000-8000-000000000011',
    '36100000-0000-4000-8000-000000000099')$sql$),
  'client_connect_invitations_token_key', 'a token hash is unique');
delete from app.client_connect_invitations;

-- Create, as the web runtime.
set local role provena_web;
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(2), pg_temp.c(21), null, null,
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'actor_forbidden', 'a mismatched auth user is forbidden');
select is(private.create_client_connect_invitation(pg_temp.c(12), pg_temp.c(2), pg_temp.c(21), null, null,
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'actor_forbidden', 'a revoked Member is forbidden');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null,
  'not-an-email', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'a malformed email is refused');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null,
  'a@example.test', pg_catalog.repeat('n', 201), pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'a contact name over 200 characters is refused');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null,
  'a@example.test', null, 'not-a-hash', pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'a malformed token hash is refused');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), null, null, null,
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'neither a Company nor a proposed name is refused');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), 'Both Inc', 'denied',
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'both a Company and a proposed name are refused');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), null, 'Newco Labs', null,
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'a proposed name without a data-use choice is refused');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), null, 'Newco Labs', 'maybe',
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'a data-use choice other than allowed or denied is refused');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, 'allowed',
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'a data-use choice for an existing Company is refused');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), null, '   ', 'allowed',
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'invalid_request', 'a blank proposed name is refused');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(99), null, null,
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'not_found', 'an unknown Company is not found');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(22), null, null,
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'not_found', 'an archived Company is not found');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), null, ' acme   client ', 'denied',
  'a@example.test', null, pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'company_exists', 'a proposed name matching an active Company by identity is refused');

set local role provena_migrator;
create temp table receipts (name text primary key, receipt jsonb not null);
grant all on receipts to provena_web;
set local role provena_web;
insert into receipts values ('first', private.create_client_connect_invitation(
  pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null,
  ' A@Example.test ', '  Cam   Client ', pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42)));
select is((select receipt->>'outcome' from receipts where name = 'first'),
  'accepted', 'a Member creates a link for an existing Company');
insert into receipts values ('replay', private.create_client_connect_invitation(
  pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null,
  'a@example.test', 'Cam Client', pg_temp.hash('t1'), pg_temp.c(41), pg_temp.c(42)));
select is((select receipt from receipts where name = 'replay'),
  (select receipt from receipts where name = 'first'),
  'the same request replays the stored receipt');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null,
  'a@example.test', 'Cam Client', pg_temp.hash('t1-other'), pg_temp.c(41), pg_temp.c(42))->>'outcome',
  'idempotency_conflict', 'a different request under the same key conflicts');

set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', status, 'email', contact_email::text,
    'name', contact_name, 'hash', token_hash, 'lock', lock_version,
    'sevenDays', expires_at = created_at + interval '7 days',
    'createdNow', created_at = pg_catalog.transaction_timestamp(),
    'member', created_by_member_id, 'company', company_id, 'proposed', proposed_company_name)
  from app.client_connect_invitations),
  pg_catalog.jsonb_build_object('status', 'pending', 'email', 'a@example.test', 'name', 'Cam Client',
    'hash', pg_temp.hash('t1'), 'lock', 0, 'sevenDays', true, 'createdNow', true,
    'member', pg_temp.c(11), 'company', pg_temp.c(21), 'proposed', null::text),
  'the stored row is pending with a hash, a normalized email and name, and a seven-day expiry');
select is((select pg_catalog.count(*)::integer from app.client_connect_invitations), 1,
  'a replay and a conflict write no second row');

set local role provena_web;
select is((private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null,
  'b@example.test', null, pg_temp.hash('t2'), pg_temp.c(43), pg_temp.c(44))
  ->> 'expiresAt')::timestamptz, pg_catalog.transaction_timestamp() + interval '7 days',
  'the receipt expiry is seven days from now');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.client_connect_invitations
  where company_id = pg_temp.c(21) and status = 'pending'), 2,
  'a second contact on the same Company leaves both links live');

set local role provena_web;
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(21), null, null,
  'a@example.test', null, pg_temp.hash('t3'), pg_temp.c(45), pg_temp.c(46))->>'outcome',
  'accepted', 'a new link for the same contact and Company is accepted');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', status, 'revoked', revoked_at is not null, 'lock', lock_version)
  from app.client_connect_invitations where token_hash = pg_temp.hash('t1')),
  pg_catalog.jsonb_build_object('status', 'revoked', 'revoked', true, 'lock', 1),
  'the earlier link for that contact and Company is revoked');
select is((select status from app.client_connect_invitations where token_hash = pg_temp.hash('t2')), 'pending',
  'another contact''s link is untouched');
select is((select status from app.client_connect_invitations where token_hash = pg_temp.hash('t3')), 'pending',
  'the new link is live');

set local role provena_web;
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(23), null, null,
  'a@example.test', null, pg_temp.hash('t4'), pg_temp.c(47), pg_temp.c(48))->>'outcome',
  'accepted', 'the same contact can be invited for a different Company');
set local role provena_migrator;
select is((select status from app.client_connect_invitations where token_hash = pg_temp.hash('t3')), 'pending',
  'a link for a different Company is untouched');

-- A proposed company.
set local role provena_web;
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), null, 'Newco  Labs', 'denied',
  'p@example.test', null, pg_temp.hash('p1'), pg_temp.c(51), pg_temp.c(52))->>'outcome',
  'accepted', 'a Member creates a link for a proposed company');
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), null, 'newco labs', 'allowed',
  'p@example.test', null, pg_temp.hash('p2'), pg_temp.c(53), pg_temp.c(54))->>'outcome',
  'accepted', 'a re-typed proposed name is accepted');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', status, 'name', proposed_company_name,
    'use', proposed_training_use)
  from app.client_connect_invitations where token_hash = pg_temp.hash('p1')),
  pg_catalog.jsonb_build_object('status', 'revoked', 'name', 'Newco Labs', 'use', 'denied'),
  'a proposed-name supersede matches by identity and the name is stored normalized');
select is((select pg_catalog.jsonb_build_object('status', status, 'name', proposed_company_name,
    'use', proposed_training_use)
  from app.client_connect_invitations where token_hash = pg_temp.hash('p2')),
  pg_catalog.jsonb_build_object('status', 'pending', 'name', 'newco labs', 'use', 'allowed'),
  'the new proposed-name link carries its own data-use choice');

-- An elapsed earlier link is recorded as expired, not revoked.
update app.client_connect_invitations
set created_at = pg_catalog.transaction_timestamp() - interval '8 days',
  expires_at = pg_catalog.transaction_timestamp() - interval '1 day'
where token_hash = pg_temp.hash('t4');
set local role provena_web;
select is(private.create_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(23), null, null,
  'a@example.test', null, pg_temp.hash('t5'), pg_temp.c(55), pg_temp.c(56))->>'outcome',
  'accepted', 'a new link supersedes an elapsed one');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', status, 'revoked', revoked_at is not null)
  from app.client_connect_invitations where token_hash = pg_temp.hash('t4')),
  pg_catalog.jsonb_build_object('status', 'expired', 'revoked', false),
  'an elapsed earlier link becomes expired');

-- Open, as the web runtime with no actor.
set local role provena_web;
select is(private.open_client_connect_invitation(pg_temp.hash('unknown')), '{"outcome":"unavailable"}'::jsonb,
  'an unknown link is exactly unavailable');
select is(private.open_client_connect_invitation('not-a-hash'), '{"outcome":"unavailable"}'::jsonb,
  'a malformed hash is exactly unavailable');
select is(private.open_client_connect_invitation(null), '{"outcome":"unavailable"}'::jsonb,
  'a null hash is exactly unavailable');
select is(private.open_client_connect_invitation(pg_temp.hash('t1')), '{"outcome":"unavailable"}'::jsonb,
  'a revoked link is exactly unavailable');
select is(private.open_client_connect_invitation(pg_temp.hash('t4')), '{"outcome":"unavailable"}'::jsonb,
  'an expired link is exactly unavailable');

select is((select pg_catalog.array_agg(k order by k)
  from pg_catalog.jsonb_object_keys(private.open_client_connect_invitation(pg_temp.hash('t3'))) k),
  array['companyName', 'contactName', 'expiresAt', 'invitationId', 'invitedByName', 'outcome'],
  'a live link loads with exactly the public key set');
select is(private.open_client_connect_invitation(pg_temp.hash('t3')) - 'invitationId' - 'expiresAt',
  pg_catalog.jsonb_build_object('outcome', 'loaded', 'invitedByName', 'Ivy Inviter',
    'companyName', 'Acme Client', 'contactName', null::text),
  'a link names the inviter and the Company and no contact name when none was given');
select is(private.open_client_connect_invitation(pg_temp.hash('p2')) - 'invitationId' - 'expiresAt',
  pg_catalog.jsonb_build_object('outcome', 'loaded', 'invitedByName', 'Ivy Inviter',
    'companyName', 'newco labs', 'contactName', null::text),
  'a proposed-company link names the proposed company');

set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', status, 'opened', opened_at is not null, 'lock', lock_version)
  from app.client_connect_invitations where token_hash = pg_temp.hash('t3')),
  pg_catalog.jsonb_build_object('status', 'opened', 'opened', true, 'lock', 1),
  'the first open records opened_at and moves the link to opened');
create temp table before_second_open on commit drop as
  select opened_at, lock_version, status from app.client_connect_invitations
  where token_hash = pg_temp.hash('t3');
set local role provena_web;
select is(private.open_client_connect_invitation(pg_temp.hash('t3'))->>'outcome', 'loaded',
  'an opened link still loads');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', cur.status, 'sameOpened', cur.opened_at = prior.opened_at,
    'lock', cur.lock_version)
  from app.client_connect_invitations as cur, before_second_open as prior
  where cur.token_hash = pg_temp.hash('t3')),
  pg_catalog.jsonb_build_object('status', 'opened', 'sameOpened', true, 'lock', 1),
  'a second open leaves opened_at and lock_version unchanged');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action = 'client_connect.invitation_opened'
    and resource_id = (select id from app.client_connect_invitations where token_hash = pg_temp.hash('t3'))), 1,
  'only the first open writes an audit row');

-- Backdated expiry, a revoked link and an archived Company write nothing.
update app.client_connect_invitations
set created_at = pg_catalog.transaction_timestamp() - interval '8 days',
  expires_at = pg_catalog.transaction_timestamp() - interval '1 day'
where token_hash = pg_temp.hash('p2');
create temp table before_dead_open on commit drop as
  select token_hash, status, opened_at, lock_version from app.client_connect_invitations;
set local role provena_web;
select is(private.open_client_connect_invitation(pg_temp.hash('p2')), '{"outcome":"unavailable"}'::jsonb,
  'a link past its expiry is unavailable');
set local role provena_migrator;
select is((select pg_catalog.count(*)::integer
  from app.client_connect_invitations as cur join before_dead_open as prior using (token_hash)
  where cur.status is distinct from prior.status or cur.opened_at is distinct from prior.opened_at
    or cur.lock_version is distinct from prior.lock_version), 0,
  'opening an expired link changes no row');

update app.companies set status = 'archived', archived_at = pg_catalog.now() where id = pg_temp.c(23);
set local role provena_web;
select is(private.open_client_connect_invitation(pg_temp.hash('t5')), '{"outcome":"unavailable"}'::jsonb,
  'a link for an archived Company is unavailable');
set local role provena_migrator;
select is((select pg_catalog.jsonb_build_object('status', status, 'opened', opened_at is not null, 'lock', lock_version)
  from app.client_connect_invitations where token_hash = pg_temp.hash('t5')),
  pg_catalog.jsonb_build_object('status', 'pending', 'opened', false, 'lock', 0),
  'opening a link for an archived Company changes nothing');
update app.companies set status = 'active', archived_at = null where id = pg_temp.c(23);

-- The inviter falls back to the work email when the Member has no display name.
set local role provena_web;
select is(private.create_client_connect_invitation(pg_temp.c(13), pg_temp.c(3), pg_temp.c(21), null, null,
  'fallback@example.test', 'Fal Back', pg_temp.hash('f1'), pg_temp.c(57), pg_temp.c(58))->>'outcome',
  'accepted', 'a Member without a display name creates a link');
select is(private.open_client_connect_invitation(pg_temp.hash('f1')) - 'invitationId' - 'expiresAt',
  pg_catalog.jsonb_build_object('outcome', 'loaded', 'invitedByName', 'nameless-inviter@example.test',
    'companyName', 'Acme Client', 'contactName', 'Fal Back'),
  'the inviter falls back to the Member work email');

-- Revoke.
set local role provena_migrator;
create temp table ids as select token_hash, id from app.client_connect_invitations;
grant select on ids to provena_web;
set local role provena_web;
select is(private.revoke_client_connect_invitation(pg_temp.c(11), pg_temp.c(2),
  (select id from ids where token_hash = pg_temp.hash('t3')), pg_temp.c(61))->>'outcome',
  'actor_forbidden', 'a mismatched auth user cannot revoke');
select is(private.revoke_client_connect_invitation(pg_temp.c(12), pg_temp.c(2),
  (select id from ids where token_hash = pg_temp.hash('t3')), pg_temp.c(61))->>'outcome',
  'actor_forbidden', 'a revoked Member cannot revoke');
select is(private.revoke_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), null, pg_temp.c(61))->>'outcome',
  'invalid_request', 'a missing invitation id is refused');
select is(private.revoke_client_connect_invitation(pg_temp.c(11), pg_temp.c(1), pg_temp.c(98), pg_temp.c(61))->>'outcome',
  'not_found', 'an unknown invitation is not found');
select is(private.open_client_connect_invitation(pg_temp.hash('t3'))->>'outcome', 'loaded',
  'a refused revoke leaves the link open');
select is(private.revoke_client_connect_invitation(pg_temp.c(11), pg_temp.c(1),
  (select id from ids where token_hash = pg_temp.hash('t3')), pg_temp.c(61))->>'outcome',
  'accepted', 'a Member revokes an opened link');
select is(private.revoke_client_connect_invitation(pg_temp.c(11), pg_temp.c(1),
  (select id from ids where token_hash = pg_temp.hash('t3')), pg_temp.c(62))->>'outcome',
  'already_closed', 'a second revoke reports the link already closed');
select is(private.open_client_connect_invitation(pg_temp.hash('t3')), '{"outcome":"unavailable"}'::jsonb,
  'a revoked link opens as unavailable');
select is(private.revoke_client_connect_invitation(pg_temp.c(11), pg_temp.c(1),
  (select id from ids where token_hash = pg_temp.hash('p2')), pg_temp.c(63))->>'outcome',
  'already_closed', 'revoking a link past its expiry reports it closed');
set local role provena_migrator;
select is((select status from app.client_connect_invitations where token_hash = pg_temp.hash('p2')), 'expired',
  'revoking a link past its expiry records it as expired');
select is((select pg_catalog.jsonb_build_object('status', status, 'revoked', revoked_at is not null, 'lock', lock_version)
  from app.client_connect_invitations where token_hash = pg_temp.hash('t3')),
  pg_catalog.jsonb_build_object('status', 'revoked', 'revoked', true, 'lock', 2),
  'revoke records revoked_at and bumps the lock version once');

-- Audit and idempotency rows carry identifiers only.
select is((select pg_catalog.array_agg(distinct action order by action) from app.audit_events
  where action like 'client_connect.%'),
  array['client_connect.invitation_created', 'client_connect.invitation_opened',
    'client_connect.invitation_revoked'],
  'each door writes its audit action');
select is((select actor_kind::text from app.audit_events where action = 'client_connect.invitation_opened' limit 1),
  'system', 'the open audit row is a system action');
select is((select pg_catalog.count(*)::integer from app.audit_events
  where action like 'client_connect.%'
    and (coalesce(after_json::text, '') ~ '@' or coalesce(before_json::text, '') ~ '@'
      or coalesce(after_json::text, '') ~* 'example\.test|Cam Client|newco')), 0,
  'audit rows hold no email, name or proposed company name');
select is((select pg_catalog.count(*)::integer from app.idempotency_records
  where scope like 'client-connect-invitation:%'
    and (scope ~ '@' or response_json::text ~ '@' or response_json::text ~* 'example\.test')), 0,
  'idempotency records hold no email');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where event_type like '%client_connect%'), 0, 'no door writes an outbox event');

select * from finish();
rollback;
