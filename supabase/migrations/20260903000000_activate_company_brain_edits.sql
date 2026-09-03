begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

create function private.edit_company_brain(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_snapshot jsonb,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  version_id uuid,
  version_number integer,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  brain_record app.company_brains%rowtype;
  current_version app.company_brain_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  section_entry jsonb;
  item_entry jsonb;
  section_name text;
  requested_coverage text;
  current_coverage text;
  reason text;
  section_changed boolean;
  item_unchanged boolean;
  has_machine_items boolean;
  has_human_items boolean;
  any_changed boolean := false;
  changed_sections text[] := array[]::text[];
  requested_count integer;
  next_version integer;
  created_version_id uuid := pg_catalog.gen_random_uuid();
  created_item_id uuid;
  parent_item app.company_brain_items%rowtype;
  item_origin text;
  item_stable_key text;
  item_creator uuid;
  manifest jsonb := '{}'::jsonb;
  request_hash text;
  prior_outcome text;
  section_names constant text[] := array[
    'what_they_do', 'stage_and_funding', 'competitor',
    'talent_source', 'selling_point'
  ]::text[];
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_company_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_expected_current_version_id is null
    or p_snapshot is null or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      false;
    return;
  end if;

  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::integer,
      false;
    return;
  end if;

  if not exists (
    select 1 from app.companies as company_row
    where company_row.id = p_company_id
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'not_found'::text, null::uuid, null::integer, false;
    return;
  end if;

  if pg_catalog.jsonb_typeof(p_snapshot) <> 'array'
    or pg_catalog.jsonb_array_length(p_snapshot) <> 5
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot)
        with ordinality as submitted(value, ordinal)
      where pg_catalog.jsonb_typeof(submitted.value) <> 'object'
        or (select pg_catalog.count(*)
          from pg_catalog.jsonb_object_keys(submitted.value)) <> 4
        or not (submitted.value ?& array[
          'coverage', 'editReason', 'items', 'section'
        ])
        or submitted.value ->> 'section' is distinct from
          section_names[submitted.ordinal]
        or submitted.value ->> 'coverage' not in ('supported', 'unknown')
        or pg_catalog.jsonb_typeof(submitted.value -> 'items') <> 'array'
        or pg_catalog.jsonb_array_length(submitted.value -> 'items') >
          case when submitted.value ->> 'section' in (
            'what_they_do', 'stage_and_funding'
          ) then 1 else 10 end
        or ((submitted.value ->> 'coverage') = 'supported') is distinct from
          (pg_catalog.jsonb_array_length(submitted.value -> 'items') > 0)
        or pg_catalog.jsonb_typeof(submitted.value -> 'editReason')
          not in ('null', 'string')
    )
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot) as section_row(value)
      cross join lateral pg_catalog.jsonb_array_elements(
        section_row.value -> 'items'
      ) as submitted(value)
      where pg_catalog.jsonb_typeof(submitted.value) <> 'object'
        or (select pg_catalog.count(*)
          from pg_catalog.jsonb_object_keys(submitted.value)) <> 2
        or not (submitted.value ?& array['itemId', 'text'])
        or pg_catalog.jsonb_typeof(submitted.value -> 'itemId')
          not in ('null', 'string')
        or (
          pg_catalog.jsonb_typeof(submitted.value -> 'itemId') = 'string'
          and submitted.value ->> 'itemId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        )
        or pg_catalog.jsonb_typeof(submitted.value -> 'text') <> 'string'
        or pg_catalog.btrim(submitted.value ->> 'text') = ''
        or pg_catalog.length(submitted.value ->> 'text') > 1500
        or submitted.value ->> 'text' is distinct from pg_catalog.btrim(
          pg_catalog.regexp_replace(
            submitted.value ->> 'text', '[[:space:]]+', ' ', 'g'
          )
        )
    )
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot) as section_row(value)
      cross join lateral pg_catalog.jsonb_array_elements(
        section_row.value -> 'items'
      ) as submitted(value)
      group by section_row.value ->> 'section',
        pg_catalog.lower(submitted.value ->> 'text')
      having pg_catalog.count(*) > 1
    )
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot) as section_row(value)
      cross join lateral pg_catalog.jsonb_array_elements(
        section_row.value -> 'items'
      ) as submitted(value)
      where pg_catalog.jsonb_typeof(submitted.value -> 'itemId') = 'string'
      group by submitted.value ->> 'itemId'
      having pg_catalog.count(*) > 1
    ) then
    return query select 'invalid_request'::text, null::uuid, null::integer,
      false;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
      'companyId', p_company_id,
      'expectedCurrentVersionId', p_expected_current_version_id,
      'expectedLockVersion', p_expected_lock_version,
      'snapshot', p_snapshot
    )::text, 'UTF8'), 'sha256'), 'hex'
  );
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'company_brain_edit:' || p_company_id::text,
    p_idempotency_key::text, request_hash, 'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  ) on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'company_brain_edit:' || p_company_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid,
      null::integer, false;
    return;
  end if;
  prior_outcome := idempotency_record.response_json ->> 'outcome';
  if idempotency_record.status = 'completed' and prior_outcome = 'created' then
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'versionId')::uuid,
      (idempotency_record.response_json ->> 'versionNumber')::integer, true;
    return;
  elsif idempotency_record.status = 'failed' and prior_outcome in (
    'no_op', 'not_found', 'stale'
  ) then
    return query select prior_outcome, null::uuid, null::integer, false;
    return;
  end if;

  select brain_row.* into brain_record
  from app.company_brains as brain_row
  where brain_row.company_id = p_company_id
  for update;
  if brain_record.id is null or brain_record.current_version_id is null then
    update app.idempotency_records set status = 'failed',
      response_json = '{"outcome":"not_found"}'::jsonb,
      completed_at = pg_catalog.transaction_timestamp()
    where id = idempotency_record.id;
    return query select 'not_found'::text, null::uuid, null::integer, false;
    return;
  end if;
  if brain_record.lock_version <> p_expected_lock_version
    or brain_record.current_version_id <> p_expected_current_version_id then
    update app.idempotency_records set status = 'failed',
      response_json = '{"outcome":"stale"}'::jsonb,
      completed_at = pg_catalog.transaction_timestamp()
    where id = idempotency_record.id;
    return query select 'stale'::text, null::uuid, null::integer, false;
    return;
  end if;

  select version_row.* into current_version
  from app.company_brain_versions as version_row
  where version_row.id = brain_record.current_version_id
    and version_row.company_brain_id = brain_record.id
  for share;
  if current_version.id is null then
    return query select 'stale'::text, null::uuid, null::integer, false;
    return;
  end if;

  for section_entry in
    select value from pg_catalog.jsonb_array_elements(p_snapshot)
  loop
    section_name := section_entry ->> 'section';
    requested_coverage := section_entry ->> 'coverage';
    requested_count := pg_catalog.jsonb_array_length(section_entry -> 'items');
    current_coverage := case when current_version.schema_version = 1 then
      case when (current_version.section_coverage_json ->> section_name)::boolean
        then 'supported' else 'unknown' end
      else current_version.section_coverage_json -> section_name ->> 'coverage'
    end;
    section_changed := requested_coverage is distinct from current_coverage
      or requested_count <> (
        select pg_catalog.count(*)::integer
        from app.company_brain_items as existing
        where existing.company_brain_version_id = current_version.id
          and existing.section = section_name
      )
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(section_entry -> 'items')
          with ordinality as submitted(value, ordinal)
        left join app.company_brain_items as existing
          on existing.company_brain_version_id = current_version.id
          and existing.section = section_name
          and existing.ordinal = submitted.ordinal - 1
        where existing.id is null
          or submitted.value ->> 'itemId' is distinct from existing.id::text
          or submitted.value ->> 'text' is distinct from existing.display_text
      );
    reason := section_entry ->> 'editReason';
    if (section_changed and (
        pg_catalog.jsonb_typeof(section_entry -> 'editReason') <> 'string'
        or reason is distinct from pg_catalog.btrim(reason)
        or pg_catalog.length(reason) not between 1 and 500
      )) or (not section_changed and
        pg_catalog.jsonb_typeof(section_entry -> 'editReason') <> 'null') then
      return query select 'invalid_request'::text, null::uuid, null::integer,
        false;
      return;
    end if;
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(section_entry -> 'items')
        as submitted(value)
      where pg_catalog.jsonb_typeof(submitted.value -> 'itemId') = 'string'
        and not exists (
          select 1 from app.company_brain_items as existing
          where existing.id = (submitted.value ->> 'itemId')::uuid
            and existing.company_brain_version_id = current_version.id
            and existing.section = section_name
        )
    ) then
      return query select 'invalid_request'::text, null::uuid, null::integer,
        false;
      return;
    end if;
    any_changed := any_changed or section_changed;
    if section_changed then
      changed_sections := pg_catalog.array_append(changed_sections, section_name);
      select coalesce(pg_catalog.bool_or(
        existing.origin_kind = 'web_researched'
      ), false), coalesce(pg_catalog.bool_or(
        existing.id is null
          or existing.display_text is distinct from submitted.value ->> 'text'
          or existing.origin_kind = 'human_authored'
      ), false)
      into has_machine_items, has_human_items
      from pg_catalog.jsonb_array_elements(section_entry -> 'items')
        as submitted(value)
      left join app.company_brain_items as existing
        on existing.id = (submitted.value ->> 'itemId')::uuid
        and existing.company_brain_version_id = current_version.id
        and existing.section = section_name
        and existing.display_text = submitted.value ->> 'text';
      manifest := pg_catalog.jsonb_set(manifest, array[section_name],
        pg_catalog.jsonb_build_object(
          'coverage', requested_coverage,
          'provenance', case when has_machine_items and has_human_items
            then 'mixed' else 'cpl_edited' end,
          'researched_at', case when has_machine_items and has_human_items
            then current_version.section_coverage_json
              -> section_name -> 'researched_at'
            else 'null'::jsonb end,
          'human_edit_reason', reason
        ));
    elsif current_version.schema_version = 1 then
      manifest := pg_catalog.jsonb_set(manifest, array[section_name],
        pg_catalog.jsonb_build_object(
          'coverage', current_coverage,
          'provenance', 'legacy_unverified',
          'researched_at', null,
          'human_edit_reason', null
        ));
    else
      manifest := pg_catalog.jsonb_set(manifest, array[section_name],
        current_version.section_coverage_json -> section_name);
    end if;
  end loop;

  if not any_changed then
    update app.idempotency_records set status = 'failed',
      response_json = '{"outcome":"no_op"}'::jsonb,
      completed_at = pg_catalog.transaction_timestamp()
    where id = idempotency_record.id;
    return query select 'no_op'::text, null::uuid, null::integer, false;
    return;
  end if;

  next_version := current_version.version_number + 1;
  insert into app.company_brain_versions (
    id, company_brain_id, version_number, parent_version_id, source,
    schema_version, content_checksum, section_coverage_json,
    created_by_member_id
  ) values (
    created_version_id, brain_record.id, next_version, current_version.id,
    'human_edit', 2,
    pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(p_snapshot::text, 'UTF8'), 'sha256'
    ), 'hex'),
    manifest, actor_record.id
  );

  for section_entry in
    select value from pg_catalog.jsonb_array_elements(p_snapshot)
  loop
    section_name := section_entry ->> 'section';
    section_changed := section_name = any (changed_sections);
    for item_entry in
      select value from pg_catalog.jsonb_array_elements(section_entry -> 'items')
        with ordinality order by ordinality
    loop
      parent_item := null;
      if pg_catalog.jsonb_typeof(item_entry -> 'itemId') = 'string' then
        select existing.* into parent_item
        from app.company_brain_items as existing
        where existing.id = (item_entry ->> 'itemId')::uuid
          and existing.company_brain_version_id = current_version.id
          and existing.section = section_name;
      end if;
      item_unchanged := parent_item.id is not null
        and parent_item.display_text = item_entry ->> 'text';
      if section_changed and not item_unchanged then
        item_origin := 'human_authored';
        item_creator := actor_record.id;
        item_stable_key := coalesce(
          parent_item.stable_key,
          case when parent_item.id is not null then
            section_name || ':legacy:' || parent_item.ordinal::text
          else section_name || ':human:' || pg_catalog.substr(
            pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
              pg_catalog.lower(item_entry ->> 'text'), 'UTF8'
            ), 'sha256'), 'hex'), 1, 32)
          end
        );
      else
        item_origin := coalesce(parent_item.origin_kind, 'legacy_unverified');
        item_creator := parent_item.created_by_member_id;
        item_stable_key := coalesce(parent_item.stable_key,
          section_name || ':legacy:' || parent_item.ordinal::text);
      end if;
      created_item_id := pg_catalog.gen_random_uuid();
      insert into app.company_brain_items (
        id, company_brain_version_id, section, display_text,
        structured_value_json, ordinal, stable_key, origin_kind,
        parent_item_id, created_by_member_id
      ) values (
        created_item_id, created_version_id, section_name,
        item_entry ->> 'text', null,
        (select pg_catalog.count(*)::integer
          from app.company_brain_items as inserted
          where inserted.company_brain_version_id = created_version_id
            and inserted.section = section_name),
        item_stable_key, item_origin, parent_item.id, item_creator
      );
      if item_unchanged and item_origin = 'web_researched' then
        insert into app.company_brain_sources (
          company_brain_version_id, company_brain_item_id, url, title,
          supporting_excerpt, publisher, published_at, retrieved_at,
          content_checksum
        ) select created_version_id, created_item_id, source_row.url,
          source_row.title, source_row.supporting_excerpt,
          source_row.publisher, source_row.published_at,
          source_row.retrieved_at, source_row.content_checksum
        from app.company_brain_sources as source_row
        where source_row.company_brain_version_id = current_version.id
          and source_row.company_brain_item_id = parent_item.id;
      end if;
    end loop;
  end loop;

  update app.company_brains as brain_row
  set current_version_id = created_version_id,
    lock_version = brain_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where brain_row.id = brain_record.id
    and brain_row.current_version_id = current_version.id
    and brain_row.lock_version = p_expected_lock_version;
  if not found then
    raise exception using errcode = '40001',
      message = 'Company Brain edit lost its current-version lock.';
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'company_brain.edited', 'company_brain_version', created_version_id,
    'member'::app.actor_kind, actor_record.id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'companyBrainId', brain_record.id,
      'versionId', current_version.id,
      'versionNumber', current_version.version_number
    ),
    pg_catalog.jsonb_build_object(
      'companyBrainId', brain_record.id,
      'versionId', created_version_id,
      'versionNumber', next_version,
      'changedSectionCount', pg_catalog.cardinality(changed_sections)
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records set status = 'completed',
    resource_type = 'company_brain_version', resource_id = created_version_id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'versionId', created_version_id,
      'versionNumber', next_version
    ), completed_at = pg_catalog.transaction_timestamp()
  where id = idempotency_record.id;

  return query select 'created'::text, created_version_id, next_version, false;
end
$function$;

revoke all privileges on function private.edit_company_brain(
  uuid, uuid, uuid, bigint, uuid, jsonb, uuid, uuid
) from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function private.edit_company_brain(
  uuid, uuid, uuid, bigint, uuid, jsonb, uuid, uuid
) to provena_web;

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260903000000', '20260827114317', null);

reset search_path;
reset role;

commit;
