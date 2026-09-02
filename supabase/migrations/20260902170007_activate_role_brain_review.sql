begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

create function private.edit_role_brain(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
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
  brain_record app.role_brains%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  source_item_record app.role_brain_items%rowtype;
  section_entry jsonb;
  item_entry jsonb;
  old_section jsonb;
  source_evidence jsonb;
  created_coverage jsonb;
  created_version_id uuid := pg_catalog.gen_random_uuid();
  created_item_id uuid;
  next_version integer;
  request_hash text;
  section_name text;
  source_item_id uuid;
  changed_sections text[] := array[]::text[];
  item_ordinal integer;
  unchanged_item boolean;
  sections text[] := array[
    'must_have', 'nice_to_have', 'anti_pattern', 'target_company',
    'target_background', 'salary_band', 'location_rule', 'seniority',
    'selling_point'
  ]::text[];
begin
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;

  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, false;
    return;
  end if;

  if p_role_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_expected_current_version_id is null
    or p_idempotency_key is null or p_correlation_id is null
    or pg_catalog.jsonb_typeof(p_snapshot) <> 'array'
    or pg_catalog.jsonb_array_length(p_snapshot) <> 9
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot) with ordinality
        as supplied(value, ordinal)
      where pg_catalog.jsonb_typeof(supplied.value) <> 'object'
        or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(supplied.value)) <> 3
        or not (supplied.value ?& array['coverage', 'items', 'section'])
        or supplied.value ->> 'section' is distinct from sections[supplied.ordinal]
        or supplied.value ->> 'coverage' not in ('covered', 'not_covered')
        or pg_catalog.jsonb_typeof(supplied.value -> 'items') <> 'array'
        or pg_catalog.jsonb_array_length(supplied.value -> 'items') > 50
        or (supplied.value ->> 'coverage' = 'covered') is distinct from
          (pg_catalog.jsonb_array_length(supplied.value -> 'items') > 0)
    ) or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot) as supplied_section(value),
        pg_catalog.jsonb_array_elements(supplied_section.value -> 'items') as supplied_item(value)
      where pg_catalog.jsonb_typeof(supplied_item.value) <> 'object'
        or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(supplied_item.value)) <> 4
        or not (supplied_item.value ?& array[
          'displayText', 'evidenceExemptionReason', 'evidenceLineIds', 'sourceItemId'
        ])
        or pg_catalog.jsonb_typeof(supplied_item.value -> 'displayText') <> 'string'
        or pg_catalog.btrim(supplied_item.value ->> 'displayText') = ''
        or pg_catalog.char_length(supplied_item.value ->> 'displayText') > 5000
        or (
          supplied_item.value -> 'sourceItemId' <> 'null'::jsonb
          and (
            pg_catalog.jsonb_typeof(supplied_item.value -> 'sourceItemId') <> 'string'
            or supplied_item.value ->> 'sourceItemId'
              !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          )
        )
        or pg_catalog.jsonb_typeof(supplied_item.value -> 'evidenceLineIds') <> 'array'
        or pg_catalog.jsonb_array_length(supplied_item.value -> 'evidenceLineIds') > 100
        or (
          supplied_item.value -> 'evidenceExemptionReason' <> 'null'::jsonb
          and (
            pg_catalog.jsonb_typeof(supplied_item.value -> 'evidenceExemptionReason') <> 'string'
            or pg_catalog.btrim(supplied_item.value ->> 'evidenceExemptionReason') = ''
            or pg_catalog.char_length(supplied_item.value ->> 'evidenceExemptionReason') > 500
          )
        )
        or (
          pg_catalog.jsonb_array_length(supplied_item.value -> 'evidenceLineIds') = 0
          and supplied_item.value -> 'evidenceExemptionReason' = 'null'::jsonb
        )
    ) or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot) as supplied_section(value),
        pg_catalog.jsonb_array_elements(supplied_section.value -> 'items') as supplied_item(value),
        pg_catalog.jsonb_array_elements_text(supplied_item.value -> 'evidenceLineIds') as line_id(value)
      where line_id.value !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot) as supplied_section(value),
        pg_catalog.jsonb_array_elements(supplied_section.value -> 'items') as supplied_item(value),
        pg_catalog.jsonb_array_elements_text(supplied_item.value -> 'evidenceLineIds') as line_id(value)
      group by supplied_item.value, line_id.value
      having pg_catalog.count(*) > 1
    ) or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot) as supplied_section(value),
        pg_catalog.jsonb_array_elements(supplied_section.value -> 'items') as supplied_item(value)
      group by supplied_section.value ->> 'section',
        pg_catalog.lower(pg_catalog.btrim(supplied_item.value ->> 'displayText'))
      having pg_catalog.count(*) > 1
    ) or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_snapshot) as supplied_section(value),
        pg_catalog.jsonb_array_elements(supplied_section.value -> 'items') as supplied_item(value)
      where supplied_item.value -> 'sourceItemId' <> 'null'::jsonb
      group by supplied_item.value ->> 'sourceItemId'
      having pg_catalog.count(*) > 1
    ) then
    return query select 'invalid_request'::text, null::uuid, null::integer, false;
    return;
  end if;

  select brain_row.* into brain_record
  from app.role_brains as brain_row
  join app.roles as role_row on role_row.id = brain_row.role_id
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.archived_at is null
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
  for update of brain_row;

  if brain_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer, false;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'expectedCurrentVersionId', p_expected_current_version_id,
          'expectedLockVersion', p_expected_lock_version,
          'snapshot', p_snapshot
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'role_brain_edit:' || brain_record.id::text,
    p_idempotency_key::text,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'role_brain_edit:' || brain_record.id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::integer, false;
    return;
  end if;
  if idempotency_record.status = 'completed' then
    return query select
      'replayed'::text,
      (idempotency_record.response_json ->> 'versionId')::uuid,
      (idempotency_record.response_json ->> 'versionNumber')::integer,
      true;
    return;
  end if;

  if brain_record.current_version_id is distinct from p_expected_current_version_id
    or brain_record.lock_version is distinct from p_expected_lock_version then
    delete from app.idempotency_records as record_row
    where record_row.id = idempotency_record.id;
    return query select 'stale'::text, null::uuid, null::integer, false;
    return;
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_snapshot) as supplied_section(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      supplied_section.value -> 'items'
    ) as supplied_item(value)
    left join app.role_brain_items as source_item
      on source_item.id = (supplied_item.value ->> 'sourceItemId')::uuid
      and source_item.role_brain_version_id = p_expected_current_version_id
      and source_item.section = supplied_section.value ->> 'section'
    where supplied_item.value -> 'sourceItemId' <> 'null'::jsonb
      and source_item.id is null
  ) or exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_snapshot) as supplied_section(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      supplied_section.value -> 'items'
    ) as supplied_item(value)
    cross join lateral pg_catalog.jsonb_array_elements_text(
      supplied_item.value -> 'evidenceLineIds'
    ) as line_id(value)
    left join app.transcript_lines as line_row on line_row.id = line_id.value::uuid
    left join app.intake_transcripts as transcript_row
      on transcript_row.id = line_row.transcript_id
      and transcript_row.role_id = p_role_id
    where transcript_row.id is null
  ) then
    delete from app.idempotency_records as record_row
    where record_row.id = idempotency_record.id;
    return query select 'invalid_request'::text, null::uuid, null::integer, false;
    return;
  end if;

  for section_entry in
    select supplied.value
    from pg_catalog.jsonb_array_elements(p_snapshot) with ordinality
      as supplied(value, ordinal)
    order by supplied.ordinal
  loop
    section_name := section_entry ->> 'section';
    select pg_catalog.jsonb_build_object(
      'section', section_name,
      'coverage', version_row.section_coverage_json ->> section_name,
      'items', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'sourceItemId', item_row.id,
            'displayText', item_row.display_text,
            'evidenceLineIds', coalesce((
              select pg_catalog.jsonb_agg(evidence_row.transcript_line_id::text order by line_row.line_number)
              from app.role_brain_item_evidence as evidence_row
              join app.transcript_lines as line_row
                on line_row.id = evidence_row.transcript_line_id
              where evidence_row.role_brain_item_id = item_row.id
            ), '[]'::jsonb),
            'evidenceExemptionReason', item_row.evidence_exemption_reason
          ) order by item_row.ordinal
        )
        from app.role_brain_items as item_row
        where item_row.role_brain_version_id = p_expected_current_version_id
          and item_row.section = section_name
      ), '[]'::jsonb)
    ) into old_section
    from app.role_brain_versions as version_row
    where version_row.id = p_expected_current_version_id
      and version_row.role_brain_id = brain_record.id;

    if old_section is distinct from section_entry then
      changed_sections := pg_catalog.array_append(changed_sections, section_name);
    end if;
  end loop;

  if pg_catalog.cardinality(changed_sections) = 0 then
    delete from app.idempotency_records as record_row
    where record_row.id = idempotency_record.id;
    return query select 'invalid_request'::text, null::uuid, null::integer, false;
    return;
  end if;

  select pg_catalog.jsonb_object_agg(
    supplied.value ->> 'section', supplied.value ->> 'coverage'
  ) into created_coverage
  from pg_catalog.jsonb_array_elements(p_snapshot) as supplied(value);

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into next_version
  from app.role_brain_versions as version_row
  where version_row.role_brain_id = brain_record.id;

  insert into app.role_brain_versions (
    id, role_brain_id, version_number, parent_version_id, source,
    schema_version, content_checksum, section_coverage_json,
    transcript_id, created_by_member_id
  )
  select
    created_version_id, brain_record.id, next_version,
    p_expected_current_version_id, 'human_edit'::app.brain_version_source,
    source_version.schema_version,
    pg_catalog.encode(
      extensions.digest(pg_catalog.convert_to(p_snapshot::text, 'UTF8'), 'sha256'),
      'hex'
    ),
    created_coverage, source_version.transcript_id, actor_record.id
  from app.role_brain_versions as source_version
  where source_version.id = p_expected_current_version_id
    and source_version.role_brain_id = brain_record.id;

  for section_entry in
    select supplied.value
    from pg_catalog.jsonb_array_elements(p_snapshot) with ordinality
      as supplied(value, ordinal)
    order by supplied.ordinal
  loop
    section_name := section_entry ->> 'section';
    item_ordinal := 0;
    for item_entry in
      select supplied.value
      from pg_catalog.jsonb_array_elements(section_entry -> 'items') with ordinality
        as supplied(value, ordinal)
      order by supplied.ordinal
    loop
      source_item_record := null;
      source_item_id := case
        when item_entry -> 'sourceItemId' = 'null'::jsonb then null
        else (item_entry ->> 'sourceItemId')::uuid
      end;
      source_evidence := '[]'::jsonb;
      if source_item_id is not null then
        select item_row.* into source_item_record
        from app.role_brain_items as item_row
        where item_row.id = source_item_id
          and item_row.role_brain_version_id = p_expected_current_version_id;
        select coalesce(
          pg_catalog.jsonb_agg(evidence_row.transcript_line_id::text order by line_row.line_number),
          '[]'::jsonb
        ) into source_evidence
        from app.role_brain_item_evidence as evidence_row
        join app.transcript_lines as line_row
          on line_row.id = evidence_row.transcript_line_id
        where evidence_row.role_brain_item_id = source_item_id;
      end if;
      unchanged_item := source_item_id is not null
        and source_item_record.display_text = item_entry ->> 'displayText'
        and source_item_record.evidence_exemption_reason is not distinct from
          case when item_entry -> 'evidenceExemptionReason' = 'null'::jsonb
            then null else pg_catalog.btrim(item_entry ->> 'evidenceExemptionReason') end
        and source_evidence = item_entry -> 'evidenceLineIds';

      created_item_id := pg_catalog.gen_random_uuid();
      insert into app.role_brain_items (
        id, role_brain_version_id, stable_key, section, display_text,
        ordinal, origin_kind, parent_item_id, created_by_member_id,
        evidence_exemption_reason
      ) values (
        created_item_id,
        created_version_id,
        case when source_item_id is null
          then section_name || ':human:' || created_item_id::text
          else source_item_record.stable_key end,
        section_name,
        pg_catalog.btrim(item_entry ->> 'displayText'),
        item_ordinal,
        case when unchanged_item then source_item_record.origin_kind
          else 'human_authored' end,
        source_item_id,
        case when unchanged_item then source_item_record.created_by_member_id
          else actor_record.id end,
        case when unchanged_item then source_item_record.evidence_exemption_reason
          when item_entry -> 'evidenceExemptionReason' = 'null'::jsonb then null
          else pg_catalog.btrim(item_entry ->> 'evidenceExemptionReason') end
      );

      insert into app.role_brain_item_evidence (
        role_brain_item_id, transcript_line_id, supporting_excerpt
      )
      select created_item_id, line_row.id, line_row.text
      from pg_catalog.jsonb_array_elements_text(item_entry -> 'evidenceLineIds')
        with ordinality as supplied_line(value, ordinal)
      join app.transcript_lines as line_row on line_row.id = supplied_line.value::uuid
      order by supplied_line.ordinal;
      item_ordinal := item_ordinal + 1;
    end loop;
  end loop;

  update app.role_brains as brain_row
  set current_version_id = created_version_id,
    lock_version = brain_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where brain_row.id = brain_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'role_brain.edited', 'role_brain_version', created_version_id,
    'member'::app.actor_kind, actor_record.id, p_correlation_id,
    pg_catalog.jsonb_build_object('versionId', p_expected_current_version_id),
    pg_catalog.jsonb_build_object(
      'roleBrainId', brain_record.id,
      'versionId', created_version_id,
      'versionNumber', next_version,
      'changedSections', pg_catalog.to_jsonb(changed_sections)
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set status = 'completed', resource_type = 'role_brain_version',
    resource_id = created_version_id,
    response_json = pg_catalog.jsonb_build_object(
      'versionId', created_version_id, 'versionNumber', next_version
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, created_version_id, next_version, false;
end
$function$;

create function private.approve_role_brain(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  approved_version_id uuid,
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
  brain_record app.role_brains%rowtype;
  version_record app.role_brain_versions%rowtype;
  sections text[] := array[
    'must_have', 'nice_to_have', 'anti_pattern', 'target_company',
    'target_background', 'salary_band', 'location_rule', 'seniority',
    'selling_point'
  ]::text[];
begin
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, false;
    return;
  end if;

  select brain_row.* into brain_record
  from app.role_brains as brain_row
  join app.roles as role_row on role_row.id = brain_row.role_id
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.archived_at is null
    and company_row.status = 'active'::app.company_status
    and company_row.archived_at is null
  for update of brain_row;
  if brain_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::integer, false;
    return;
  end if;

  select version_row.* into version_record
  from app.role_brain_versions as version_row
  where version_row.id = p_expected_current_version_id
    and version_row.role_brain_id = brain_record.id;

  if brain_record.current_version_id = p_expected_current_version_id
    and brain_record.latest_approved_version_id = p_expected_current_version_id
    and exists (
      select 1 from app.role_brain_approvals as approval_row
      where approval_row.role_brain_version_id = p_expected_current_version_id
    ) then
    return query select 'replayed'::text, version_record.id,
      version_record.version_number, true;
    return;
  end if;

  if p_expected_lock_version is null or p_expected_lock_version < 0
    or p_expected_current_version_id is null or p_correlation_id is null
    or brain_record.current_version_id is distinct from p_expected_current_version_id
    or brain_record.lock_version is distinct from p_expected_lock_version then
    return query select 'stale'::text, null::uuid, null::integer, false;
    return;
  end if;

  if version_record.id is null
    or pg_catalog.jsonb_typeof(version_record.section_coverage_json) <> 'object'
    or (select pg_catalog.count(*)
      from pg_catalog.jsonb_object_keys(version_record.section_coverage_json)) <> 9
    or exists (
      select 1
      from pg_catalog.jsonb_object_keys(version_record.section_coverage_json) as key(value)
      where not key.value = any (sections)
        or version_record.section_coverage_json ->> key.value
          not in ('covered', 'not_covered')
    ) or exists (
      select 1 from pg_catalog.unnest(sections) as section(value)
      where not (version_record.section_coverage_json ? section.value)
        or (
          version_record.section_coverage_json ->> section.value = 'covered'
          and not exists (
            select 1 from app.role_brain_items as item_row
            where item_row.role_brain_version_id = version_record.id
              and item_row.section = section.value
          )
        ) or (
          version_record.section_coverage_json ->> section.value = 'not_covered'
          and exists (
            select 1 from app.role_brain_items as item_row
            where item_row.role_brain_version_id = version_record.id
              and item_row.section = section.value
          )
        )
    ) or exists (
      select 1 from app.role_brain_items as item_row
      where item_row.role_brain_version_id = version_record.id
        and (
          (item_row.origin_kind = 'ai_extracted' and not exists (
            select 1 from app.role_brain_item_evidence as evidence_row
            where evidence_row.role_brain_item_id = item_row.id
          ))
          or (item_row.origin_kind = 'human_authored' and (
            item_row.created_by_member_id is null
            or (
              not exists (
                select 1 from app.role_brain_item_evidence as evidence_row
                where evidence_row.role_brain_item_id = item_row.id
              )
              and pg_catalog.btrim(coalesce(item_row.evidence_exemption_reason, '')) = ''
            )
          ))
        )
    ) then
    return query select 'invalid_version'::text, null::uuid, null::integer, false;
    return;
  end if;

  insert into app.role_brain_approvals (
    role_brain_version_id, approved_by_member_id, approved_at
  ) values (
    version_record.id, actor_record.id, pg_catalog.transaction_timestamp()
  );

  update app.role_brains as brain_row
  set latest_approved_version_id = version_record.id,
    lock_version = brain_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where brain_row.id = brain_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'role_brain.approved', 'role_brain_version', version_record.id,
    'member'::app.actor_kind, actor_record.id, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'roleBrainId', brain_record.id,
      'versionId', version_record.id,
      'versionNumber', version_record.version_number
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'approved'::text, version_record.id,
    version_record.version_number, false;
end
$function$;

create function private.load_role_brain_approval(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  current_version_id uuid,
  latest_approved_version_id uuid,
  lock_version bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::bigint;
    return;
  end if;

  if not exists (
    select 1 from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::bigint;
    return;
  end if;

  return query
  select 'loaded'::text, p_role_id, brain_row.current_version_id,
    brain_row.latest_approved_version_id,
    coalesce(brain_row.lock_version, 0::bigint)
  from (values (true)) as guaranteed_row(value)
  left join app.role_brains as brain_row on brain_row.role_id = p_role_id;
end
$function$;

revoke all privileges on function
  private.edit_role_brain(uuid, uuid, uuid, bigint, uuid, jsonb, uuid, uuid),
  private.approve_role_brain(uuid, uuid, uuid, bigint, uuid, uuid),
  private.load_role_brain_approval(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.edit_role_brain(uuid, uuid, uuid, bigint, uuid, jsonb, uuid, uuid),
  private.approve_role_brain(uuid, uuid, uuid, bigint, uuid, uuid),
  private.load_role_brain_approval(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260902170007', '20260827114317', null);

reset search_path;
reset role;

commit;
