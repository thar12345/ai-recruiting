begin;

select plan(29);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260903000000'
      and minimum_runtime_revision = '20260827114317'
  ),
  'Company Brain edits record an additive schema revision'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_proc
    where oid = 'private.edit_company_brain(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,uuid)'::regprocedure
      and proowner = 'provena_migrator'::regrole
      and prosecdef and provolatile = 'v'
      and proconfig = array['search_path=""']::text[]
  ),
  'the edit command is a volatile empty-path migrator definer'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.edit_company_brain(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,uuid)',
    'EXECUTE'
  ),
  'the web runtime may execute the protected edit command'
);

select ok(
  not exists (
    select 1 from pg_catalog.unnest(array[
      'public', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'provena_backup', 'provena_worker'
    ]) as roles(name)
    where pg_catalog.has_function_privilege(
      roles.name,
      'private.edit_company_brain(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,uuid)',
      'EXECUTE'
    )
  ),
  'no API, Auth, backup, or worker identity reaches the web edit command'
);

select ok(
  not pg_catalog.has_table_privilege(
    'provena_web', 'app.company_brain_versions', 'INSERT,UPDATE,DELETE'
  ) and not pg_catalog.has_table_privilege(
    'provena_web', 'app.company_brain_items', 'INSERT,UPDATE,DELETE'
  ) and not pg_catalog.has_table_privilege(
    'provena_web', 'app.company_brain_sources', 'INSERT,UPDATE,DELETE'
  ),
  'the web runtime receives no direct Brain history writes'
);

insert into auth.users (id)
values
  ('00000000-0000-4000-8000-000000004001'),
  ('00000000-0000-4000-8000-000000004002');

set local role provena_migrator;

insert into app.members (
  id, auth_user_id, email, display_name, status, revoked_at
) values
  (
    '00000000-0000-4000-8000-000000004011',
    '00000000-0000-4000-8000-000000004001',
    'a3-editor@example.com', 'A3 Editor', 'active', null
  ),
  (
    '00000000-0000-4000-8000-000000004012',
    '00000000-0000-4000-8000-000000004002',
    'a3-revoked-editor@example.com', null, 'revoked',
    pg_catalog.transaction_timestamp()
  );

insert into app.companies (
  id, name, slug, status, time_zone, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000004021', 'Editable Company',
  'editable-company', 'active', 'UTC',
  '00000000-0000-4000-8000-000000004011'
);

insert into app.company_brains (id, company_id)
values (
  '00000000-0000-4000-8000-000000004031',
  '00000000-0000-4000-8000-000000004021'
);

insert into app.company_brain_versions (
  id, company_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000004041',
  '00000000-0000-4000-8000-000000004031', 1, 'human_edit', 2,
  pg_catalog.repeat('a', 64),
  '{
    "what_they_do":{"coverage":"supported","provenance":"ai_researched","researched_at":"2026-09-01T00:00:00Z","human_edit_reason":null},
    "stage_and_funding":{"coverage":"unknown","provenance":"ai_researched","researched_at":"2026-09-01T00:00:00Z","human_edit_reason":null},
    "competitor":{"coverage":"unknown","provenance":"ai_researched","researched_at":"2026-09-01T00:00:00Z","human_edit_reason":null},
    "talent_source":{"coverage":"supported","provenance":"ai_researched","researched_at":"2026-09-01T00:00:00Z","human_edit_reason":null},
    "selling_point":{"coverage":"unknown","provenance":"ai_researched","researched_at":"2026-09-01T00:00:00Z","human_edit_reason":null}
  }'::jsonb,
  '00000000-0000-4000-8000-000000004011'
);

insert into app.company_brain_items (
  id, company_brain_version_id, section, display_text, ordinal,
  stable_key, origin_kind
) values
  (
    '00000000-0000-4000-8000-000000004051',
    '00000000-0000-4000-8000-000000004041', 'what_they_do',
    'Original company description.', 0, 'what_they_do:original',
    'web_researched'
  ),
  (
    '00000000-0000-4000-8000-000000004052',
    '00000000-0000-4000-8000-000000004041', 'talent_source',
    'Original talent source.', 0, 'talent_source:original',
    'web_researched'
  );

insert into app.company_brain_sources (
  id, company_brain_version_id, company_brain_item_id, url, title,
  publisher, retrieved_at, content_checksum
) values
  (
    '00000000-0000-4000-8000-000000004061',
    '00000000-0000-4000-8000-000000004041',
    '00000000-0000-4000-8000-000000004051',
    'https://example.com/description', 'Description', 'example.com',
    '2026-09-01T00:00:00Z', pg_catalog.repeat('b', 64)
  ),
  (
    '00000000-0000-4000-8000-000000004062',
    '00000000-0000-4000-8000-000000004041',
    '00000000-0000-4000-8000-000000004052',
    'https://example.com/talent', 'Talent', 'example.com',
    '2026-09-01T00:00:00Z', pg_catalog.repeat('c', 64)
  );

update app.company_brains set
  current_version_id = '00000000-0000-4000-8000-000000004041',
  lock_version = 1
where id = '00000000-0000-4000-8000-000000004031';

create temporary table snapshots (name text primary key, value jsonb)
on commit drop;

insert into snapshots values (
  'changed',
  '[
    {"section":"what_they_do","coverage":"supported","editReason":"Clarified product scope","items":[{"itemId":"00000000-0000-4000-8000-000000004051","text":"Updated company description."}]},
    {"section":"stage_and_funding","coverage":"unknown","editReason":null,"items":[]},
    {"section":"competitor","coverage":"unknown","editReason":null,"items":[]},
    {"section":"talent_source","coverage":"supported","editReason":"Added a complementary talent source","items":[{"itemId":"00000000-0000-4000-8000-000000004052","text":"Original talent source."},{"itemId":null,"text":"New human talent source."}]},
    {"section":"selling_point","coverage":"unknown","editReason":null,"items":[]}
  ]'::jsonb
);

select is(
  (select outcome from private.edit_company_brain(
    '00000000-0000-4000-8000-000000004012',
    '00000000-0000-4000-8000-000000004002',
    '00000000-0000-4000-8000-000000004021', 1,
    '00000000-0000-4000-8000-000000004041',
    (select value from snapshots where name = 'changed'),
    '00000000-0000-4000-8000-000000004071',
    '00000000-0000-4000-8000-000000004081'
  )),
  'actor_forbidden',
  'a revoked Member cannot edit a Company Brain'
);

select is(
  (select outcome from private.edit_company_brain(
    '00000000-0000-4000-8000-000000004011',
    '00000000-0000-4000-8000-000000004002',
    '00000000-0000-4000-8000-000000004021', 1,
    '00000000-0000-4000-8000-000000004041',
    (select value from snapshots where name = 'changed'),
    '00000000-0000-4000-8000-000000004072',
    '00000000-0000-4000-8000-000000004082'
  )),
  'actor_forbidden',
  'a mismatched active-Member pair cannot edit'
);

select is(
  (select outcome from private.edit_company_brain(
    '00000000-0000-4000-8000-000000004011',
    '00000000-0000-4000-8000-000000004001',
    '00000000-0000-4000-8000-000000004099', 1,
    '00000000-0000-4000-8000-000000004041',
    (select value from snapshots where name = 'changed'),
    '00000000-0000-4000-8000-000000004073',
    '00000000-0000-4000-8000-000000004083'
  )),
  'not_found',
  'a cross-Company identifier fails closed'
);

select is(
  (select outcome from private.edit_company_brain(
    '00000000-0000-4000-8000-000000004011',
    '00000000-0000-4000-8000-000000004001',
    '00000000-0000-4000-8000-000000004021', 1,
    '00000000-0000-4000-8000-000000004041',
    pg_catalog.jsonb_set(
      (select value from snapshots where name = 'changed'),
      '{0,items,0,sourceIds}', '["00000000-0000-4000-8000-000000004061"]'
    ),
    '00000000-0000-4000-8000-000000004074',
    '00000000-0000-4000-8000-000000004084'
  )),
  'invalid_request',
  'a client cannot submit source identifiers'
);

select is(
  (select outcome from private.edit_company_brain(
    '00000000-0000-4000-8000-000000004011',
    '00000000-0000-4000-8000-000000004001',
    '00000000-0000-4000-8000-000000004021', 1,
    '00000000-0000-4000-8000-000000004041',
    pg_catalog.jsonb_set(
      (select value from snapshots where name = 'changed'),
      '{0,editReason}', 'null'::jsonb
    ),
    '00000000-0000-4000-8000-000000004075',
    '00000000-0000-4000-8000-000000004085'
  )),
  'invalid_request',
  'every changed section requires a durable reason'
);

select is(
  (select outcome from private.edit_company_brain(
    '00000000-0000-4000-8000-000000004011',
    '00000000-0000-4000-8000-000000004001',
    '00000000-0000-4000-8000-000000004021', 1,
    '00000000-0000-4000-8000-000000004041',
    pg_catalog.jsonb_set(
      (select value from snapshots where name = 'changed'),
      '{0,items,0,itemId}', '"00000000-0000-4000-8000-000000004052"'::jsonb
    ),
    '00000000-0000-4000-8000-000000004076',
    '00000000-0000-4000-8000-000000004086'
  )),
  'invalid_request',
  'a parent item from another section fails closed'
);

select is(
  (select outcome from private.edit_company_brain(
    '00000000-0000-4000-8000-000000004011',
    '00000000-0000-4000-8000-000000004001',
    '00000000-0000-4000-8000-000000004021', 1,
    '00000000-0000-4000-8000-000000004041',
    pg_catalog.jsonb_set(pg_catalog.jsonb_set(pg_catalog.jsonb_set(
      pg_catalog.jsonb_set(
        (select value from snapshots where name = 'changed'),
        '{0,items,0,text}', '"Original company description."'::jsonb
      ), '{0,editReason}', 'null'::jsonb
    ), '{3,items}', '[{"itemId":"00000000-0000-4000-8000-000000004052","text":"Original talent source."}]'::jsonb
    ), '{3,editReason}', 'null'::jsonb),
    '00000000-0000-4000-8000-000000004077',
    '00000000-0000-4000-8000-000000004087'
  )),
  'no_op',
  'a no-op snapshot creates no version'
);

create temporary table edit_result on commit drop as
select * from private.edit_company_brain(
  '00000000-0000-4000-8000-000000004011',
  '00000000-0000-4000-8000-000000004001',
  '00000000-0000-4000-8000-000000004021', 1,
  '00000000-0000-4000-8000-000000004041',
  (select value from snapshots where name = 'changed'),
  '00000000-0000-4000-8000-000000004078',
  '00000000-0000-4000-8000-000000004088'
);

select is((select outcome from edit_result), 'created',
  'a valid changed snapshot creates one version');
select is((select version_number from edit_result), 2,
  'the edit appends the next version number');
select is((select pg_catalog.count(*)::integer from app.company_brain_versions
  where company_brain_id = '00000000-0000-4000-8000-000000004031'), 2,
  'the prior immutable version remains stored');
select is((select lock_version from app.company_brains
  where id = '00000000-0000-4000-8000-000000004031'), 2::bigint,
  'the current pointer advances with its lock');
select is((select parent_version_id from app.company_brain_versions
  where id = (select version_id from edit_result)),
  '00000000-0000-4000-8000-000000004041'::uuid,
  'the new version links its exact parent');
select is((select source::text || ':' || schema_version::text
  from app.company_brain_versions where id = (select version_id from edit_result)),
  'human_edit:2', 'the appended version records human authorship and schema');
select is((select origin_kind || ':' || created_by_member_id::text
  from app.company_brain_items where company_brain_version_id =
    (select version_id from edit_result) and section = 'what_they_do'),
  'human_authored:00000000-0000-4000-8000-000000004011',
  'changed prose becomes CPL-authored');
select is((select pg_catalog.count(*)::integer from app.company_brain_sources
  where company_brain_version_id = (select version_id from edit_result)
    and company_brain_item_id = (select id from app.company_brain_items
      where company_brain_version_id = (select version_id from edit_result)
        and section = 'what_they_do')), 0,
  'changed prose inherits no citation');
select is((select pg_catalog.string_agg(origin_kind, ',' order by ordinal)
  from app.company_brain_items
  where company_brain_version_id = (select version_id from edit_result)
    and section = 'talent_source'), 'web_researched,human_authored',
  'a changed list retains exact machine ownership and marks new prose human');
select is((select pg_catalog.count(*)::integer from app.company_brain_sources
  where company_brain_version_id = (select version_id from edit_result)
    and url = 'https://example.com/talent'), 1,
  'an unchanged machine fact retains its exact source metadata');
select is((select section_coverage_json -> 'what_they_do' ->> 'provenance'
  from app.company_brain_versions where id = (select version_id from edit_result)),
  'cpl_edited', 'changed section provenance is CPL owned');
select is((select section_coverage_json -> 'talent_source' ->> 'provenance'
  from app.company_brain_versions where id = (select version_id from edit_result)),
  'mixed', 'a changed list with machine and human facts is mixed');
select ok(not exists (
  select 1 from app.audit_events
  where action = 'company_brain.edited'
    and (before_json::text like '%Updated company%'
      or after_json::text like '%Updated company%'
      or before_json::text like '%Clarified product%'
      or after_json::text like '%Clarified product%')
), 'the audit contains neither edited content nor edit reasons');
select is((select outcome from private.edit_company_brain(
  '00000000-0000-4000-8000-000000004011',
  '00000000-0000-4000-8000-000000004001',
  '00000000-0000-4000-8000-000000004021', 1,
  '00000000-0000-4000-8000-000000004041',
  (select value from snapshots where name = 'changed'),
  '00000000-0000-4000-8000-000000004078',
  '00000000-0000-4000-8000-000000004089'
)), 'replayed', 'an idempotent replay returns the original edit');
select is((select outcome from private.edit_company_brain(
  '00000000-0000-4000-8000-000000004011',
  '00000000-0000-4000-8000-000000004001',
  '00000000-0000-4000-8000-000000004021', 1,
  '00000000-0000-4000-8000-000000004041',
  pg_catalog.jsonb_set((select value from snapshots where name = 'changed'),
    '{0,items,0,text}', '"Different request"'::jsonb),
  '00000000-0000-4000-8000-000000004078',
  '00000000-0000-4000-8000-000000004089'
)), 'idempotency_conflict', 'one idempotency key cannot identify new content');
select is((select outcome from private.edit_company_brain(
  '00000000-0000-4000-8000-000000004011',
  '00000000-0000-4000-8000-000000004001',
  '00000000-0000-4000-8000-000000004021', 1,
  '00000000-0000-4000-8000-000000004041',
  (select value from snapshots where name = 'changed'),
  '00000000-0000-4000-8000-000000004079',
  '00000000-0000-4000-8000-000000004089'
)), 'stale', 'a stale version and lock create nothing');
select is((select pg_catalog.count(*)::integer from app.company_brain_versions
  where company_brain_id = '00000000-0000-4000-8000-000000004031'), 2,
  'conflicts preserve the immutable version count');

select * from finish();

rollback;
