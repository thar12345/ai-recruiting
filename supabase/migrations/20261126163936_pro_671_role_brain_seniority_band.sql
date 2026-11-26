begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-671. A Role Brain version carries a seniority band: the level range and the range of
-- years of experience the Role is aiming at. Autonomous sourcing cannot be switched on for a
-- Role whose current version has none, the same way the switch already refuses a Role with
-- no Company Brain.
--
-- The band is a column of the immutable version, not a Role Brain section: a section is free
-- text with evidence, and the Seniority section stays that. A band is four closed values
-- (levelMin, levelMax on the ladder junior, mid, senior, lead, manager, director, executive,
-- and yearsMin, yearsMax as whole years from 0 to 50), all or none. It is written by the
-- Member edit door and carried forward unchanged by the weekly diff; a version the Role Brain
-- generation writes has none, so a regenerated draft needs its band entered again before the
-- Role can be switched on once it is approved.
--
-- The doors a deployed build already calls keep their shapes. The Member edit door becomes a
-- wrapper over a new door that takes the band and carries the band of the version it is
-- editing, so an older build edits sections without touching the band. The Role Brain
-- approval read and the autonomous sourcing home read gain a version-2 door, because a
-- deployed decoder checks exact keys and a closed readiness set. The switch keeps its
-- signature and refuses to switch a Role on while it has no band: a deployed build that
-- reaches that refusal does not know its outcome and fails closed.

do $check$
declare
  function_signature text;
begin
  foreach function_signature in array array[
    'private.edit_role_brain(uuid,uuid,uuid,bigint,uuid,jsonb,uuid,uuid)',
    'private.load_role_brain_approval(uuid,uuid,uuid)',
    'private.apply_role_brain_diff(uuid,uuid,uuid,uuid,bigint,uuid)',
    'private.load_autonomous_sourcing_home(uuid,uuid)',
    'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the Role Brain seniority band relies on is missing: %',
        function_signature;
    end if;
  end loop;
  if pg_catalog.to_regclass('app.role_brain_versions') is null then
    raise exception 'The Role Brain versions table is missing.';
  end if;
  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.role_brain_versions'::pg_catalog.regclass
        and attribute_row.attname = 'seniority_band_json'
        and not attribute_row.attisdropped)
    or pg_catalog.to_regprocedure(
      'private.role_brain_seniority_band_is_valid(jsonb)') is not null
    or pg_catalog.to_regprocedure(
      'private.edit_role_brain_v2(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb,uuid,uuid)')
      is not null
    or pg_catalog.to_regprocedure(
      'private.load_role_brain_approval_v2(uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_home_v2(uuid,uuid)') is not null then
    raise exception 'The Role Brain seniority band objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The band's shape, in a helper granted to no runtime
-- ---------------------------------------------------------------------------

-- The writing code validates the same shape before it calls a door; this is the last line,
-- so a bug or a hand edit cannot store a band the card would refuse to read. Staff and
-- principal are read as lead by the code that compares levels and are not levels here.
create function private.role_brain_seniority_band_is_valid(p_band jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  levels text[] := array[
    'junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive'
  ]::text[];
  minimum_level integer;
  maximum_level integer;
  key_name text;
begin
  if p_band is null or pg_catalog.jsonb_typeof(p_band) <> 'object' then
    return false;
  end if;
  if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_band)) <> 4 then
    return false;
  end if;
  foreach key_name in array array[
    'levelMin', 'levelMax', 'yearsMin', 'yearsMax']::text[] loop
    if not (p_band ? key_name) then
      return false;
    end if;
  end loop;
  if pg_catalog.jsonb_typeof(p_band -> 'levelMin') <> 'string'
    or pg_catalog.jsonb_typeof(p_band -> 'levelMax') <> 'string'
    or pg_catalog.jsonb_typeof(p_band -> 'yearsMin') <> 'number'
    or pg_catalog.jsonb_typeof(p_band -> 'yearsMax') <> 'number' then
    return false;
  end if;
  minimum_level := pg_catalog.array_position(levels, p_band ->> 'levelMin');
  maximum_level := pg_catalog.array_position(levels, p_band ->> 'levelMax');
  if minimum_level is null or maximum_level is null or minimum_level > maximum_level then
    return false;
  end if;
  if (p_band ->> 'yearsMin')::numeric % 1 <> 0
    or (p_band ->> 'yearsMax')::numeric % 1 <> 0
    or (p_band ->> 'yearsMin')::numeric < 0
    or (p_band ->> 'yearsMax')::numeric > 50
    or (p_band ->> 'yearsMin')::numeric > (p_band ->> 'yearsMax')::numeric then
    return false;
  end if;
  return true;
end
$function$;

-- ---------------------------------------------------------------------------
-- 2. The band, on the immutable version
-- ---------------------------------------------------------------------------

-- A nullable column adds no row rewrite and fires no immutability trigger. A version written
-- before this has no band and is read as such; none is backfilled, because a level and a
-- range of years are a decision the Member makes for the Role.
alter table app.role_brain_versions
  add column seniority_band_json jsonb,
  add constraint role_brain_versions_seniority_band_check check (
    seniority_band_json is null
    or private.role_brain_seniority_band_is_valid(seniority_band_json));

comment on column app.role_brain_versions.seniority_band_json is
  'PRO-671. The seniority band the Role aims at, or null when the version has none: exactly the keys levelMin and levelMax (junior, mid, senior, lead, manager, director or executive, levelMin not above levelMax) and yearsMin and yearsMax (whole years from 0 to 50, yearsMin not above yearsMax). Written by private.edit_role_brain_v2 and carried forward by private.apply_role_brain_diff; a version the generation writes has none. Autonomous sourcing cannot be switched on for a Role whose current version has none. The years are a range of experience and are never shown as an age.';

-- ---------------------------------------------------------------------------
-- 3. The Member edit door with the band, and the old door over it
-- ---------------------------------------------------------------------------

-- A change of the band alone is a change: the door answers invalid_request only when neither
-- a section nor the band differs from the version being edited. The request hash and the
-- version's checksum cover the band; a version without one keeps the checksum it would have
-- had before.
create function private.edit_role_brain_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_snapshot jsonb,
  p_seniority_band jsonb,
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
  seniority_band jsonb := nullif(p_seniority_band, 'null'::jsonb);
  source_band jsonb;
  band_changed boolean;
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
    or (
      seniority_band is not null
      and not private.role_brain_seniority_band_is_valid(seniority_band)
    )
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
          'seniorityBand', seniority_band,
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

  select version_row.seniority_band_json into source_band
  from app.role_brain_versions as version_row
  where version_row.id = p_expected_current_version_id
    and version_row.role_brain_id = brain_record.id;
  band_changed := source_band is distinct from seniority_band;

  if pg_catalog.cardinality(changed_sections) = 0 and not band_changed then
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
    transcript_id, created_by_member_id, seniority_band_json
  )
  select
    created_version_id, brain_record.id, next_version,
    p_expected_current_version_id, 'human_edit'::app.brain_version_source,
    source_version.schema_version,
    pg_catalog.encode(
      extensions.digest(
        pg_catalog.convert_to(
          case when seniority_band is null then p_snapshot::text
            else pg_catalog.jsonb_build_object(
              'seniorityBand', seniority_band, 'snapshot', p_snapshot
            )::text end,
          'UTF8'
        ),
        'sha256'
      ),
      'hex'
    ),
    created_coverage, source_version.transcript_id, actor_record.id,
    seniority_band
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
      'changedSections', pg_catalog.to_jsonb(changed_sections),
      'seniorityBandChanged', band_changed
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

-- The door a deployed build calls. It carries the band of the version being edited, which is
-- immutable, so a retry of the same request hashes the same and an older build never changes
-- the band by editing a section.
create or replace function private.edit_role_brain(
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
  carried_band jsonb;
begin
  select version_row.seniority_band_json into carried_band
  from app.role_brain_versions as version_row
  join app.role_brains as brain_row on brain_row.id = version_row.role_brain_id
  where version_row.id = p_expected_current_version_id
    and brain_row.role_id = p_role_id;

  return query
  select edited.outcome, edited.version_id, edited.version_number, edited.was_replayed
  from private.edit_role_brain_v2(
    p_actor_member_id, p_actor_auth_user_id, p_role_id, p_expected_lock_version,
    p_expected_current_version_id, p_snapshot, carried_band, p_idempotency_key,
    p_correlation_id
  ) as edited;
end
$function$;

-- ---------------------------------------------------------------------------
-- 4. The approval read with the band
-- ---------------------------------------------------------------------------

create function private.load_role_brain_approval_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  current_version_id uuid,
  latest_approved_version_id uuid,
  lock_version bigint,
  seniority_band_json jsonb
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
      null::uuid, null::bigint, null::jsonb;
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
      null::uuid, null::bigint, null::jsonb;
    return;
  end if;

  return query
  select 'loaded'::text, p_role_id, brain_row.current_version_id,
    brain_row.latest_approved_version_id,
    coalesce(brain_row.lock_version, 0::bigint),
    version_row.seniority_band_json
  from (values (true)) as guaranteed_row(value)
  left join app.role_brains as brain_row on brain_row.role_id = p_role_id
  left join app.role_brain_versions as version_row
    on version_row.id = brain_row.current_version_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. The weekly diff carries the band forward
-- ---------------------------------------------------------------------------

do $patch$
declare
  patches text[][] := array[
    array[
      'private.apply_role_brain_diff(uuid,uuid,uuid,uuid,bigint,uuid)',
      $old$    transcript_id, created_by_member_id
  ) values (
    created_version_id, brain_record.id, next_version, base_record.id,$old$,
      $new$    transcript_id, created_by_member_id, seniority_band_json
  ) values (
    created_version_id, brain_record.id, next_version, base_record.id,$new$
    ],
    array[
      'private.apply_role_brain_diff(uuid,uuid,uuid,uuid,bigint,uuid)',
      $old$    pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(final_items::text, 'UTF8'), 'sha256'
    ), 'hex'), final_coverage, change_set_record.transcript_id, actor_record.id
  );$old$,
      $new$    pg_catalog.encode(extensions.digest(
      pg_catalog.convert_to(
        case when base_record.seniority_band_json is null then final_items::text
          else pg_catalog.jsonb_build_object(
            'seniorityBand', base_record.seniority_band_json, 'snapshot', final_items
          )::text end,
        'UTF8'
      ), 'sha256'
    ), 'hex'), final_coverage, change_set_record.transcript_id, actor_record.id,
    base_record.seniority_band_json
  );$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    marker := patches[patch_index][2];
    select pg_catalog.pg_get_functiondef(
      patches[patch_index][1]::pg_catalog.regprocedure
    ) into strict definition;
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    execute pg_catalog.replace(definition, marker, patches[patch_index][3]);
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 6. Autonomous sourcing: the home read and the switch
-- ---------------------------------------------------------------------------

-- Version 2 of the home read answers seniority_band_missing for a Role that is otherwise
-- ready. The deployed read keeps its closed readiness set and its answers.
create function private.load_autonomous_sourcing_home_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (
  outcome text,
  policy_json jsonb,
  roles_json jsonb,
  truncated boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  listed_roles jsonb;
  listed_total bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb, null::boolean;
    return;
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();

  select
    coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'roleId', eligible.role_id,
        'roleTitle', eligible.role_title,
        'companyId', eligible.company_id,
        'companyName', eligible.company_name,
        'enabled', eligible.is_enabled,
        'lockVersion', eligible.setting_lock_version,
        'readiness', eligible.readiness,
        'pauseReason', eligible.pause_reason,
        'enabledChangedAt', eligible.enabled_changed_at)
      order by eligible.list_position) filter (where eligible.list_position <= 500),
      '[]'::jsonb),
    pg_catalog.count(*)
  into listed_roles, listed_total
  from (
    select
      role_row.id as role_id,
      role_row.title as role_title,
      company_row.id as company_id,
      company_row.name as company_name,
      coalesce(setting_row.enabled, false) as is_enabled,
      coalesce(setting_row.lock_version, 0) as setting_lock_version,
      case
        when brain_row.current_version_id is null
          or brain_row.latest_approved_version_id
            is distinct from brain_row.current_version_id
          then 'role_brain_not_approved'
        when company_brain_row.current_version_id is null
          then 'company_brain_missing'
        when not exists (
          select 1 from app.role_brain_versions as band_version
          where band_version.id = brain_row.current_version_id
            and band_version.seniority_band_json is not null)
          then 'seniority_band_missing'
        else 'ready'
      end as readiness,
      setting_row.pause_reason as pause_reason,
      setting_row.enabled_changed_at as enabled_changed_at,
      pg_catalog.row_number() over (
        order by company_row.name, role_row.title, role_row.id) as list_position
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    left join app.autonomous_sourcing_settings as setting_row
      on setting_row.role_id = role_row.id
    left join app.role_brains as brain_row on brain_row.role_id = role_row.id
    left join app.company_brains as company_brain_row
      on company_brain_row.company_id = company_row.id
    where role_row.status = 'active'::app.role_status
      and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) as eligible;

  return query select
    'loaded'::text,
    pg_catalog.jsonb_build_object(
      'policyVersionId', policy_record.id,
      'versionNumber', policy_record.version_number,
      'cycleCapMicroUsd', policy_record.cycle_cap_micro_usd,
      'monthlyRoleCapMicroUsd', policy_record.monthly_role_cap_micro_usd,
      'profilesPerCompany', policy_record.profiles_per_company,
      'companiesPerCycle', policy_record.companies_per_cycle),
    listed_roles,
    listed_total > 500;
end
$function$;

-- The switch refuses, after company_brain_missing, a Role whose current Role Brain version has
-- no band. It is the same gate for a first switch-on and for a switch-on after a pause.
do $patch$
declare
  patches text[][] := array[
    array[
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$  company_brain_record app.company_brains%rowtype;
$old$,
      $new$  company_brain_record app.company_brains%rowtype;
  current_band jsonb;
$new$
    ],
    array[
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$  current_enabled := coalesce(settings_record.enabled, false);$old$,
      $new$  select version_row.seniority_band_json into current_band
  from app.role_brain_versions as version_row
  where version_row.id = brain_record.current_version_id;

  current_enabled := coalesce(settings_record.enabled, false);$new$
    ],
    array[
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$      when company_brain_record.current_version_id is null
        then 'company_brain_missing'
      else null$old$,
      $new$      when company_brain_record.current_version_id is null
        then 'company_brain_missing'
      when current_band is null
        then 'seniority_band_missing'
      else null$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    marker := patches[patch_index][2];
    select pg_catalog.pg_get_functiondef(
      patches[patch_index][1]::pg_catalog.regprocedure
    ) into strict definition;
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    execute pg_catalog.replace(definition, marker, patches[patch_index][3]);
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 7. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.role_brain_seniority_band_is_valid(jsonb) is
  'PRO-671. True when the value is a seniority band: exactly the keys levelMin and levelMax (junior, mid, senior, lead, manager, director or executive, levelMin not above levelMax) and yearsMin and yearsMax (whole numbers from 0 to 50, yearsMin not above yearsMax). False for null. Backs the version column''s check. Helper, granted to no runtime.';
comment on function private.edit_role_brain_v2(uuid, uuid, uuid, bigint, uuid, jsonb, jsonb, uuid, uuid) is
  'PRO-671. Active-Member command that writes a Role Brain version from a complete nine-section snapshot and a seniority band, or no band when null. Everything private.edit_role_brain checks still applies, and the band must be valid. A change of the band alone creates a version; a request that changes neither a section nor the band is invalid_request. The request hash covers the band, and the version''s checksum covers it when there is one. The audit row records whether the band changed. Closed outcomes: created, replayed, actor_forbidden, invalid_request, role_not_found, stale, idempotency_conflict. Web only.';
comment on function private.edit_role_brain(uuid, uuid, uuid, bigint, uuid, jsonb, uuid, uuid) is
  'PRO-671. Compatibility door over private.edit_role_brain_v2 for a build that does not send a band: the new version keeps the band of the version being edited. Same outcomes as the version-2 door. Web only.';
comment on function private.load_role_brain_approval_v2(uuid, uuid, uuid) is
  'PRO-671. Active-Member read of a Role''s Role Brain approval state: the current and latest approved version ids, the lock version and the seniority band of the current version (null when it has none or there is no version). Outcomes: loaded, actor_forbidden, role_not_found. Writes nothing. Web only.';
comment on function private.apply_role_brain_diff(uuid, uuid, uuid, uuid, bigint, uuid) is
  'PRO-671. Applies a reviewed weekly Role Brain diff by writing a new human_edit version from the base version''s items and the accepted proposals; the new version carries the base version''s seniority band. Closed outcomes: applied, replayed, actor_forbidden, not_found, stale, conflict, pending_decisions. Web only.';
comment on function private.load_autonomous_sourcing_home_v2(uuid, uuid) is
  'PRO-631, PRO-671. Active-Member read for the Beta autonomous sourcing page: the current policy numbers and up to 500 active, unarchived Roles of active Companies, ordered by Company name, Role title and id, each with its switch, lock version (0 when it has no settings row), readiness (ready, role_brain_not_approved, company_brain_missing or seniority_band_missing, in that order), pause reason and the time of the last switch. truncated is true when more than 500 Roles qualify. Writes nothing. Outcomes: loaded, actor_forbidden. Web only.';
comment on function private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid) is
  'PRO-631, PRO-644, PRO-649, PRO-652, PRO-671. Active-Member command that switches autonomous sourcing on or off for a Role. Switching on is refused unless the Role is active and unarchived in an active Company, its Role Brain is approved and current, the Company has a current Company Brain and the current Role Brain version has a seniority band; switching off is always allowed. A request that asks for the state the Role already has returns unchanged with no write, before the lock-version compare-and-set. A change writes the settings row (clearing any pause and its override), one autonomous_sourcing.enabled or autonomous_sourcing.disabled audit row and a 24 hour idempotency record; a repeat of a finished request returns replayed. Switching on also records the client company''s exclusion, asks for a target list build and tracks the companies the Role already lists as market companies. It opens no cycle and writes no outbox row of its own. Closed outcomes: enabled, disabled, unchanged, replayed, actor_forbidden, invalid_request, role_not_found, role_inactive, role_brain_not_approved, company_brain_missing, seniority_band_missing, state_conflict, idempotency_conflict. Web only.';

revoke all privileges on function
  private.role_brain_seniority_band_is_valid(jsonb),
  private.edit_role_brain_v2(uuid, uuid, uuid, bigint, uuid, jsonb, jsonb, uuid, uuid),
  private.load_role_brain_approval_v2(uuid, uuid, uuid),
  private.load_autonomous_sourcing_home_v2(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.edit_role_brain_v2(uuid, uuid, uuid, bigint, uuid, jsonb, jsonb, uuid, uuid),
  private.load_role_brain_approval_v2(uuid, uuid, uuid),
  private.load_autonomous_sourcing_home_v2(uuid, uuid)
to provena_web;

do $check$
declare
  door text;
  helper text;
begin
  foreach door in array array[
    'private.edit_role_brain_v2(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb,uuid,uuid)',
    'private.load_role_brain_approval_v2(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_home_v2(uuid,uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
      raise exception 'The web runtime cannot call a seniority band door: %', door;
    end if;
    if exists (
      select 1
      from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) then
      raise exception 'A seniority band door is callable by a role other than web: %', door;
    end if;
  end loop;

  helper := 'private.role_brain_seniority_band_is_valid(jsonb)';
  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
  ) then
    raise exception 'The seniority band helper is callable by a runtime role.';
  end if;

  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'edit_role_brain_v2', 'edit_role_brain', 'load_role_brain_approval_v2',
        'load_autonomous_sourcing_home_v2')
      and proc_row.prosecdef
      and proc_row.proconfig = array['search_path=""']) <> 4 then
    raise exception 'A seniority band door is not security definer with an empty search path.';
  end if;

  if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)'::pg_catalog.regprocedure),
      'seniority_band_missing') = 0
    or pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.apply_role_brain_diff(uuid,uuid,uuid,uuid,bigint,uuid)'::pg_catalog.regprocedure),
      'seniority_band_json') = 0 then
    raise exception 'A patched function does not carry the seniority band.';
  end if;

  if private.role_brain_seniority_band_is_valid(null)
    or private.role_brain_seniority_band_is_valid('{}'::jsonb)
    or private.role_brain_seniority_band_is_valid(
      '{"levelMin":"senior","levelMax":"mid","yearsMin":3,"yearsMax":10}'::jsonb)
    or private.role_brain_seniority_band_is_valid(
      '{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":51}'::jsonb)
    or not private.role_brain_seniority_band_is_valid(
      '{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":10}'::jsonb) then
    raise exception 'The seniority band helper does not judge a band as designed.';
  end if;
end
$check$;

-- Not purely additive for a deployed web build, which is why the web minimum moves and the
-- ledger floor does not. A nullable column and four new functions touch nothing a deployed
-- writer uses; the edit door keeps its signature, shape and outcomes, and the diff door keeps
-- all three with the band carried. The switch gains one refusal that a deployed build
-- decodes as an unknown outcome and shows as unavailable, which fails closed. The new web
-- build calls the version-2 doors, so it needs this revision; no worker calls any of it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261126163936', '20261117030958', null);

reset search_path;
reset role;

commit;
