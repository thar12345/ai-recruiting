-- PRO-451: a Member-uploaded Company logo. The table, the upload and read
-- doors, and the logo version on the two read doors that draw an avatar.
begin;

select plan(43);

-- 1. The revision row. Older web builds keep working, so the floor holds.
select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261015231424'
    and revision.minimum_runtime_revision = '20261014222656'
    and revision.release_sha is null),
  'the company logo revision keeps the previous runtime floor');

-- 2. Functions and privileges.
select has_function('private', 'upload_company_logo',
  array['uuid', 'uuid', 'uuid', 'bigint', 'text', 'bytea', 'uuid', 'uuid'],
  'the upload door exists');
select has_function('private', 'load_company_logo',
  array['uuid', 'uuid', 'uuid'], 'the logo read door exists');
select function_privs_are('private', 'upload_company_logo',
  array['uuid', 'uuid', 'uuid', 'bigint', 'text', 'bytea', 'uuid', 'uuid'],
  'provena_web', array['EXECUTE'], 'the web runtime can upload a logo');
select function_privs_are('private', 'load_company_logo',
  array['uuid', 'uuid', 'uuid'], 'provena_web', array['EXECUTE'],
  'the web runtime can read a logo');
select function_privs_are('private', 'load_company_identity',
  array['uuid', 'uuid', 'text'], 'provena_web', array['EXECUTE'],
  'the web runtime can still read a Company identity');
select function_privs_are('private', 'search_active_role_companies',
  array['uuid', 'uuid', 'text', 'integer'], 'provena_web', array['EXECUTE'],
  'the web runtime can still search Companies');
select ok(not exists (
  select 1
  from pg_catalog.unnest(array['provena_worker', 'authenticated', 'anon', 'provena_backup', 'public']) as role_names(role_name)
  cross join pg_catalog.unnest(array[
    'private.upload_company_logo(uuid,uuid,uuid,bigint,text,bytea,uuid,uuid)',
    'private.load_company_logo(uuid,uuid,uuid)',
    'private.load_company_identity(uuid,uuid,text)',
    'private.search_active_role_companies(uuid,uuid,text,integer)'
  ]) as function_names(function_name)
  where pg_catalog.has_function_privilege(role_names.role_name, function_names.function_name, 'EXECUTE')),
  'no other role can call the four web doors');

-- 3. The new table.
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.company_logos'::pg_catalog.regclass),
  'row-level security is enabled on the logo table');
select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  cross join lateral (values ('provena_web'), ('provena_worker')) as runtime_role(role_name)
  cross join lateral (values ('select'), ('insert'), ('update'), ('delete')) as privilege(privilege_name)
  where relation.oid = 'app.company_logos'::pg_catalog.regclass
    and pg_catalog.has_table_privilege(runtime_role.role_name, relation.oid, privilege.privilege_name)),
  0, 'runtime roles hold no privilege on the logo table');
select is((
  select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.company_logos'::pg_catalog.regclass),
  array['backup_select'], 'only the backup read policy exists on the logo table');
select is((
  select pg_catalog.array_agg(constraint_row.conname::text order by constraint_row.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as constraint_row
  where constraint_row.conrelid = 'app.company_logos'::pg_catalog.regclass
    and constraint_row.contype = 'c'),
  array[
    'company_logos_byte_size_check',
    'company_logos_lock_version_check',
    'company_logos_media_type_check',
    'company_logos_sha256_check',
    'company_logos_signature_check'],
  'the media types, size, signature, hash and version are check constraints');

-- 4. Fixtures.
grant provena_web to postgres with inherit false, set true;
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000021201'),
  ('00000000-0000-4000-8000-000000021202');
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name, status, revoked_at) values
  ('00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
   'logo-active@example.test', 'Logo Uploader', 'active', null),
  ('00000000-0000-4000-8000-000000021212', '00000000-0000-4000-8000-000000021202',
   'logo-revoked@example.test', 'Logo Revoked', 'revoked', '2026-10-01 00:00:00+00');
insert into app.companies (id, name, slug, status, created_by_member_id, archived_at) values
  ('00000000-0000-4000-8000-000000021221', 'Logo Upload Co', 'logo-upload-co', 'active',
   '00000000-0000-4000-8000-000000021211', null),
  ('00000000-0000-4000-8000-000000021222', 'Logo Archived Co', 'logo-archived-co', 'archived',
   '00000000-0000-4000-8000-000000021211', '2026-10-01 00:00:00+00');

-- The table refuses bytes whose signature does not match the media type.
select throws_ok($sql$
  insert into app.company_logos (company_id, media_type, content, byte_size, sha256, uploaded_by_member_id)
  values ('00000000-0000-4000-8000-000000021221', 'image/png', '\x3c737667'::bytea, 4,
    pg_catalog.repeat('a', 64), '00000000-0000-4000-8000-000000021211')
$sql$, '23514', null, 'an SVG stored as PNG violates the signature check');
select throws_ok($sql$
  insert into app.company_logos (company_id, media_type, content, byte_size, sha256, uploaded_by_member_id)
  values ('00000000-0000-4000-8000-000000021221', 'image/svg+xml', '\x3c737667'::bytea, 4,
    pg_catalog.repeat('a', 64), '00000000-0000-4000-8000-000000021211')
$sql$, '23514', null, 'SVG is not a stored media type');

-- 5. The read doors report no logo before an upload.
set local role provena_web;
select is((select identity.logo_version from private.load_company_identity(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    'logo-upload-co') as identity),
  null::bigint, 'the identity read has no logo version before an upload');
select is((select logo.outcome from private.load_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221') as logo),
  'not_found', 'reading a Company with no logo is not_found');

-- 6. Refusals.
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021212', '00000000-0000-4000-8000-000000021202',
    '00000000-0000-4000-8000-000000021221', null, 'image/png',
    '\x89504e470d0a1a0a0000000d49484452'::bytea,
    '00000000-0000-4000-8000-000000021241', pg_catalog.gen_random_uuid()) as upload),
  'actor_forbidden', 'a revoked Member cannot upload');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021202',
    '00000000-0000-4000-8000-000000021221', null, 'image/png',
    '\x89504e470d0a1a0a0000000d49484452'::bytea,
    '00000000-0000-4000-8000-000000021241', pg_catalog.gen_random_uuid()) as upload),
  'actor_forbidden', 'a mismatched auth user cannot upload');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', null, 'image/png',
    '\x3c7376672f3e'::bytea,
    '00000000-0000-4000-8000-000000021241', pg_catalog.gen_random_uuid()) as upload),
  'invalid_request', 'bytes that do not match the media type are refused');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', null, 'image/svg+xml',
    '\x3c7376672f3e'::bytea,
    '00000000-0000-4000-8000-000000021241', pg_catalog.gen_random_uuid()) as upload),
  'invalid_request', 'an SVG media type is refused');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', null, 'image/png',
    '\x89504e470d0a1a0a'::bytea || pg_catalog.decode(pg_catalog.repeat('00', 262137), 'hex'),
    '00000000-0000-4000-8000-000000021241', pg_catalog.gen_random_uuid()) as upload),
  'invalid_request', 'a file over 256 KiB is refused');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', null, 'image/png',
    '\x89504e470d0a1a0a0000000d49484452'::bytea,
    null, pg_catalog.gen_random_uuid()) as upload),
  'invalid_request', 'a missing idempotency key is refused');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021229', null, 'image/png',
    '\x89504e470d0a1a0a0000000d49484452'::bytea,
    '00000000-0000-4000-8000-000000021241', pg_catalog.gen_random_uuid()) as upload),
  'not_found', 'a missing Company is not_found');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021222', null, 'image/png',
    '\x89504e470d0a1a0a0000000d49484452'::bytea,
    '00000000-0000-4000-8000-000000021241', pg_catalog.gen_random_uuid()) as upload),
  'company_inactive', 'an archived Company is refused');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', 0, 'image/png',
    '\x89504e470d0a1a0a0000000d49484452'::bytea,
    '00000000-0000-4000-8000-000000021241', pg_catalog.gen_random_uuid()) as upload),
  'lock_conflict', 'expecting a logo version when there is no logo is a conflict');

-- 7. The first upload, its replay, and a reused key with different bytes.
select is((select array[upload.outcome, upload.lock_version::text, upload.was_replayed::text]
    from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', null, 'image/png',
    '\x89504e470d0a1a0a0000000d49484452'::bytea,
    '00000000-0000-4000-8000-000000021242', pg_catalog.gen_random_uuid()) as upload),
  array['uploaded', '0', 'false'], 'the first upload stores version 0');
select is((select array[upload.outcome, upload.lock_version::text, upload.was_replayed::text]
    from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', null, 'image/png',
    '\x89504e470d0a1a0a0000000d49484452'::bytea,
    '00000000-0000-4000-8000-000000021242', pg_catalog.gen_random_uuid()) as upload),
  array['uploaded', '0', 'true'], 'the same request replays its stored outcome');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', null, 'image/jpeg',
    '\xffd8ffe000104a464946'::bytea,
    '00000000-0000-4000-8000-000000021242', pg_catalog.gen_random_uuid()) as upload),
  'idempotency_conflict', 'a reused key with different bytes conflicts');
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', null, 'image/jpeg',
    '\xffd8ffe000104a464946'::bytea,
    '00000000-0000-4000-8000-000000021243', pg_catalog.gen_random_uuid()) as upload),
  'lock_conflict', 'a second first upload conflicts with the stored logo');

select is((select array[logo.outcome, logo.media_type, pg_catalog.encode(logo.content, 'hex'),
      logo.byte_size::text, logo.lock_version::text]
    from private.load_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221') as logo),
  array['loaded', 'image/png', '89504e470d0a1a0a0000000d49484452', '16', '0'],
  'the read door returns the stored bytes and version');
select is((select logo.sha256 from private.load_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221') as logo),
  pg_catalog.encode(pg_catalog.sha256('\x89504e470d0a1a0a0000000d49484452'::bytea), 'hex'),
  'the door computes the hash');
select is((select logo.outcome from private.load_company_logo(
    '00000000-0000-4000-8000-000000021211', pg_catalog.gen_random_uuid(),
    '00000000-0000-4000-8000-000000021221') as logo),
  'actor_forbidden', 'a mismatched auth user cannot read a logo');

-- 8. Replacement under the version compare-and-set.
select is((select upload.outcome from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', 4, 'image/jpeg',
    '\xffd8ffe000104a464946'::bytea,
    '00000000-0000-4000-8000-000000021244', pg_catalog.gen_random_uuid()) as upload),
  'lock_conflict', 'a stale version cannot replace the logo');
select is((select array[upload.outcome, upload.lock_version::text]
    from private.upload_company_logo(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    '00000000-0000-4000-8000-000000021221', 0, 'image/webp',
    '\x5249464624000000574542505650384c'::bytea,
    '00000000-0000-4000-8000-000000021245', pg_catalog.gen_random_uuid()) as upload),
  array['uploaded', '1'], 'the current version replaces the logo');

select is((select identity.logo_version from private.load_company_identity(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    'logo-upload-co') as identity),
  1::bigint, 'the identity read reports the new logo version');
select is((select search.logo_version from private.search_active_role_companies(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    'Logo Upload', 10) as search
    where search.company_id = '00000000-0000-4000-8000-000000021221'),
  1::bigint, 'the Company search reports the new logo version');
select is((select search.outcome from private.search_active_role_companies(
    '00000000-0000-4000-8000-000000021212', '00000000-0000-4000-8000-000000021202',
    '', 10) as search),
  'actor_forbidden', 'the Company search still refuses a revoked Member');
select is((select identity.outcome from private.load_company_identity(
    '00000000-0000-4000-8000-000000021211', '00000000-0000-4000-8000-000000021201',
    'logo-archived-co') as identity),
  'not_found', 'the identity read still hides an archived Company');

-- 9. The written rows.
set local role provena_migrator;
select is((select array[logo_row.media_type, logo_row.byte_size::text, logo_row.lock_version::text]
    from app.company_logos as logo_row
    where logo_row.company_id = '00000000-0000-4000-8000-000000021221'),
  array['image/webp', '16', '1'], 'one row holds the replacement');
select is((select pg_catalog.array_agg(
      (audit.after_json ->> 'lockVersion') || ':' || (audit.after_json ->> 'replaced')
      order by audit.after_json ->> 'lockVersion')
    from app.audit_events as audit
    where audit.action = 'company.logo.uploaded'
      and audit.resource_id = '00000000-0000-4000-8000-000000021221'),
  array['0:false', '1:true'], 'each stored upload writes one audit row');
select ok(not exists (
    select 1 from app.audit_events as audit
    where audit.action = 'company.logo.uploaded'
      and (audit.after_json ? 'content' or audit.before_json is not null)),
  'audit rows never carry the image bytes');
select is((select pg_catalog.count(*)::integer from app.idempotency_records as record
    where record.scope = 'company.logo:00000000-0000-4000-8000-000000021221'),
  2, 'each stored upload keeps one idempotency record');
select is((select pg_catalog.count(*)::integer from app.company_logos as logo_row
    where logo_row.company_id = '00000000-0000-4000-8000-000000021222'),
  0, 'nothing is stored for a refused Company');

select * from finish();
rollback;
