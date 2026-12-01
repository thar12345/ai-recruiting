begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-781. The brief snapshot: what a round reads of a Role, frozen.
--
-- A brief is the Role Brain's must-haves, nice-to-haves, anti-patterns, target backgrounds,
-- seniority, location rule and named companies, the Company Brain's description of the client, and
-- the client's stage, screened and shaped once by the application. This migration stores it:
--
-- 1. private.autonomous_sourcing_brief_json_is_valid and its key counter, the SQL twin of the domain's structural
--    validator, so a stored brief always has the shape the readers expect.
-- 2. app.autonomous_sourcing_briefs, an immutable table of fingerprinted briefs that point at the
--    Brain versions and the stage they came from.
-- 3. autonomous_sourcing_cycles.brief_id: a role_personas cycle has a brief and a per_company cycle
--    has none, and the brief of a cycle never changes. The persona mode pin of PRO-780 is not
--    replaced.
-- 4. Three worker doors: one reads a Role's raw inputs (read-only), one saves a brief, one reads a
--    saved brief.
--
-- The fingerprint is computed by the application over a canonical JSON; SQL stores it and compares
-- it and does not recompute it, because jsonb text order is not the canonical order. The worker is
-- a trusted runtime that screens text before it calls the save door, as for every other worker door.
--
-- Locks. The save door takes the Company, the Role, the Role Brain and the Company Brain for share
-- and then the client stage row for share, the order of the doors that open a cycle, so an approval
-- or a stage change and a save cannot both pass: the one that comes second waits and then sees the
-- other. The inputs and read doors take no lock.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.role_brains') is null
    or pg_catalog.to_regclass('app.role_brain_versions') is null
    or pg_catalog.to_regclass('app.role_brain_items') is null
    or pg_catalog.to_regclass('app.company_brains') is null
    or pg_catalog.to_regclass('app.company_brain_versions') is null
    or pg_catalog.to_regclass('app.company_brain_items') is null
    or pg_catalog.to_regclass('app.client_company_stages') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or pg_catalog.to_regprocedure('private.role_brain_seniority_band_is_valid(jsonb)') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and attribute_row.attname = 'persona_mode' and not attribute_row.attisdropped)
  then
    raise exception 'The brief snapshot prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.autonomous_sourcing_briefs') is not null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_brief_json_is_valid(jsonb)') is not null
    or pg_catalog.to_regprocedure('private.load_autonomous_sourcing_brief_inputs(uuid)') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and attribute_row.attname = 'brief_id' and not attribute_row.attisdropped)
  then
    raise exception 'The brief snapshot objects already exist.';
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.persona_mode = 'role_personas')
  then
    raise exception 'A role_personas cycle exists, and it has no brief to point at.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The shape of a brief, in helpers granted to no runtime
-- ---------------------------------------------------------------------------

-- Schema version 1. Mirrors isAutonomousSourcingBrief in the domain package: exactly the keys
-- below at every level, at most 20 items in a list, an item text of 1 to 1,000 characters, a source
-- key of 1 to 200, ids m1, n1 and a1 in position, a valid seniority band and a stage of typed
-- values or nulls.
-- Keys of an object, or -1 for anything else, so a comparison of key counts never reads an array
-- or a scalar as an object and never depends on the order a condition is evaluated in.
create function private.autonomous_sourcing_brief_key_count(p_value jsonb)
returns integer
language sql
immutable
set search_path = ''
as $function$
  select case when pg_catalog.jsonb_typeof(p_value) = 'object'
    then (select pg_catalog.count(*)::integer from pg_catalog.jsonb_object_keys(p_value))
    else -1 end
$function$;

create function private.autonomous_sourcing_brief_json_is_valid(p_brief jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  list_row record;
  entry_row record;
  list_value jsonb;
  key_name text;
  stage_value jsonb;
  number_value numeric;
  expected_keys integer;
begin
  if p_brief is null or pg_catalog.jsonb_typeof(p_brief) <> 'object'
    or private.autonomous_sourcing_brief_key_count(p_brief) <> 10
  then
    return false;
  end if;
  foreach key_name in array array[
    'antiPatterns', 'company', 'locationRule', 'mustHaves', 'namedCompanies', 'niceToHaves',
    'role', 'schemaVersion', 'seniority', 'targetBackgrounds']::text[] loop
    if not (p_brief ? key_name) then
      return false;
    end if;
  end loop;
  if pg_catalog.jsonb_typeof(p_brief -> 'schemaVersion') <> 'number'
    or (p_brief -> 'schemaVersion') <> '1'::jsonb
  then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_brief -> 'role') <> 'object'
    or private.autonomous_sourcing_brief_key_count(p_brief -> 'role') <> 3
    or not ((p_brief -> 'role') ? 'id' and (p_brief -> 'role') ? 'companyId'
      and (p_brief -> 'role') ? 'title')
    or pg_catalog.jsonb_typeof(p_brief #> '{role,id}') <> 'string'
    or pg_catalog.jsonb_typeof(p_brief #> '{role,companyId}') <> 'string'
    or pg_catalog.jsonb_typeof(p_brief #> '{role,title}') <> 'string'
    or (p_brief #>> '{role,id}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or (p_brief #>> '{role,companyId}') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or pg_catalog.char_length(p_brief #>> '{role,title}') not between 1 and 200
  then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_brief -> 'seniority') <> 'object'
    or private.autonomous_sourcing_brief_key_count(p_brief -> 'seniority') <> 2
    or not ((p_brief -> 'seniority') ? 'band' and (p_brief -> 'seniority') ? 'texts')
    or not private.role_brain_seniority_band_is_valid(p_brief #> '{seniority,band}')
  then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_brief -> 'company') <> 'object'
    or private.autonomous_sourcing_brief_key_count(p_brief -> 'company') <> 5
    or not ((p_brief -> 'company') ? 'growth' and (p_brief -> 'company') ? 'sellsTo'
      and (p_brief -> 'company') ? 'stage' and (p_brief -> 'company') ? 'stageAndFunding'
      and (p_brief -> 'company') ? 'whatTheyDo')
  then
    return false;
  end if;

  stage_value := p_brief #> '{company,stage}';
  if pg_catalog.jsonb_typeof(stage_value) <> 'object'
    or private.autonomous_sourcing_brief_key_count(stage_value) <> 4
    or not (stage_value ? 'fundingTotalUsd' and stage_value ? 'growthBasisPoints'
      and stage_value ? 'headcount' and stage_value ? 'latestRound')
  then
    return false;
  end if;
  foreach key_name in array array['fundingTotalUsd', 'headcount', 'growthBasisPoints']::text[] loop
    if pg_catalog.jsonb_typeof(stage_value -> key_name) = 'null' then
      continue;
    end if;
    if pg_catalog.jsonb_typeof(stage_value -> key_name) <> 'number' then
      return false;
    end if;
    number_value := (stage_value ->> key_name)::numeric;
    if number_value % 1 <> 0 or pg_catalog.abs(number_value) > 9007199254740991
      or (key_name <> 'growthBasisPoints' and number_value < 0)
    then
      return false;
    end if;
  end loop;
  if pg_catalog.jsonb_typeof(stage_value -> 'latestRound') <> 'null'
    and (pg_catalog.jsonb_typeof(stage_value -> 'latestRound') <> 'string'
      or (stage_value ->> 'latestRound') !~ '^[a-z0-9][a-z0-9_]{0,79}$')
  then
    return false;
  end if;

  for list_row in
    select lists.list_path, lists.entry_kind, lists.id_prefix
    from (values
      (array['mustHaves']::text[], 'identified', 'm'),
      (array['niceToHaves']::text[], 'identified', 'n'),
      (array['antiPatterns']::text[], 'identified', 'a'),
      (array['targetBackgrounds']::text[], 'keyed', null),
      (array['locationRule']::text[], 'keyed', null),
      (array['namedCompanies']::text[], 'keyed', null),
      (array['seniority', 'texts']::text[], 'keyed', null),
      (array['company', 'whatTheyDo']::text[], 'plain', null),
      (array['company', 'sellsTo']::text[], 'plain', null),
      (array['company', 'stageAndFunding']::text[], 'plain', null),
      (array['company', 'growth']::text[], 'plain', null)
    ) as lists (list_path, entry_kind, id_prefix)
  loop
    list_value := p_brief #> list_row.list_path;
    expected_keys := case list_row.entry_kind when 'identified' then 3 when 'keyed' then 2 else 1 end;
    if pg_catalog.jsonb_typeof(list_value) <> 'array'
      or pg_catalog.jsonb_array_length(list_value) > 20
    then
      return false;
    end if;
    for entry_row in
      select entry.value as entry_value, entry.ordinality as entry_position
      from pg_catalog.jsonb_array_elements(list_value) with ordinality as entry (value, ordinality)
    loop
      if pg_catalog.jsonb_typeof(entry_row.entry_value) <> 'object'
        or private.autonomous_sourcing_brief_key_count(entry_row.entry_value)
          <> expected_keys
        or not (entry_row.entry_value ? 'text')
        or pg_catalog.jsonb_typeof(entry_row.entry_value -> 'text') <> 'string'
        or pg_catalog.char_length(entry_row.entry_value ->> 'text') not between 1 and 1000
      then
        return false;
      end if;
      if list_row.entry_kind in ('identified', 'keyed') and (
        not (entry_row.entry_value ? 'sourceKey')
        or pg_catalog.jsonb_typeof(entry_row.entry_value -> 'sourceKey') <> 'string'
        or pg_catalog.char_length(entry_row.entry_value ->> 'sourceKey') not between 1 and 200)
      then
        return false;
      end if;
      if list_row.entry_kind = 'identified' and (
        not (entry_row.entry_value ? 'id')
        or pg_catalog.jsonb_typeof(entry_row.entry_value -> 'id') <> 'string'
        or (entry_row.entry_value ->> 'id') <> list_row.id_prefix || entry_row.entry_position::text)
      then
        return false;
      end if;
    end loop;
  end loop;
  return true;
end
$function$;

-- ---------------------------------------------------------------------------
-- 2. The snapshot table
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_briefs (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  source_kind text not null,
  role_brain_version_id uuid,
  company_brain_version_id uuid,
  client_stage_lock_version bigint,
  schema_version smallint not null,
  brief_json jsonb not null,
  fingerprint text not null,
  protected_items_dropped smallint not null default 0,
  career_stage_phrases_replaced smallint not null default 0,
  items_over_limit smallint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_briefs_pkey primary key (id),
  constraint autonomous_sourcing_briefs_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_briefs_role_fingerprint_key unique (role_id, fingerprint),
  constraint autonomous_sourcing_briefs_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_briefs_role_brain_version_fkey
    foreign key (role_brain_version_id) references app.role_brain_versions (id) on delete restrict,
  constraint autonomous_sourcing_briefs_company_brain_version_fkey
    foreign key (company_brain_version_id) references app.company_brain_versions (id)
    on delete restrict,
  constraint autonomous_sourcing_briefs_source_kind_check check (source_kind in ('role_brain')),
  constraint autonomous_sourcing_briefs_source_check check (
    source_kind <> 'role_brain' or (
      role_brain_version_id is not null
      and company_brain_version_id is not null
      and client_stage_lock_version is not null
      and client_stage_lock_version >= 1)),
  constraint autonomous_sourcing_briefs_fingerprint_check check (fingerprint ~ '^[0-9a-f]{64}$'),
  constraint autonomous_sourcing_briefs_schema_version_check check (schema_version = 1),
  constraint autonomous_sourcing_briefs_counts_check check (
    protected_items_dropped >= 0 and career_stage_phrases_replaced >= 0 and items_over_limit >= 0),
  constraint autonomous_sourcing_briefs_size_check check (
    pg_catalog.octet_length(brief_json::text) <= 1048576),
  constraint autonomous_sourcing_briefs_role_match_check check (
    (brief_json #>> '{role,id}') = role_id::text),
  constraint autonomous_sourcing_briefs_shape_check check (
    private.autonomous_sourcing_brief_json_is_valid(brief_json))
);

comment on table app.autonomous_sourcing_briefs is
  'PRO-781. An immutable, fingerprinted brief of a Role: the Role Brain, Company Brain and client stage as one screened value a round reads instead of the Brains. Written only by private.save_autonomous_sourcing_brief and read through private.load_autonomous_sourcing_brief, both worker doors. brief_json can hold Role Brain text, which may name people the way role_brain_items does. Never updated or deleted.';
comment on column app.autonomous_sourcing_briefs.source_kind is
  'Where the brief was read from. role_brain is the approved current Role Brain, the Company Brain and the client stage.';
comment on column app.autonomous_sourcing_briefs.role_brain_version_id is
  'The Role Brain version the brief was read from: the Role''s current and latest approved version at the moment of saving.';
comment on column app.autonomous_sourcing_briefs.company_brain_version_id is
  'The Company Brain version of the Role''s Company that the brief was read from.';
comment on column app.autonomous_sourcing_briefs.client_stage_lock_version is
  'The lock_version of the client company stage row the brief was read from; the stage has no version table, so this is its pointer.';
comment on column app.autonomous_sourcing_briefs.brief_json is
  'The brief, schema version 1, valid by private.autonomous_sourcing_brief_json_is_valid. Screened for age and gender and shaped by the application before it is saved.';
comment on column app.autonomous_sourcing_briefs.fingerprint is
  'Lowercase hex SHA-256 of the canonical JSON of brief_json, computed by the application. Unique for a Role: the same content saved twice is one row. SQL compares it and does not recompute it.';
comment on column app.autonomous_sourcing_briefs.protected_items_dropped is
  'How many Brain items the age and gender screen dropped when the brief was built. Not part of the fingerprint.';
comment on column app.autonomous_sourcing_briefs.career_stage_phrases_replaced is
  'How many career-stage phrases were replaced by an experience range when the brief was built. Not part of the fingerprint.';
comment on column app.autonomous_sourcing_briefs.items_over_limit is
  'How many items beyond the 20 of a section the builder dropped. Not part of the fingerprint.';

create index autonomous_sourcing_briefs_role_created_idx
  on app.autonomous_sourcing_briefs (role_id, created_at desc);

create trigger autonomous_sourcing_briefs_immutable
  before update or delete on app.autonomous_sourcing_briefs
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare table_name text;
begin
  foreach table_name in array array['autonomous_sourcing_briefs'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 3. The brief of a cycle
-- ---------------------------------------------------------------------------

-- Every existing cycle is per_company with no brief, which the check accepts. The foreign key names the
-- brief only: a composite key on (brief_id, role_id) would name role_id, which carries the partial
-- unique index of the one open cycle, and Prisma reads a unique index as total and infers the relation
-- one-to-one, which is false (PRO-92). The trigger below keeps a cycle to a brief of its own Role.
alter table app.autonomous_sourcing_cycles
  add column brief_id uuid,
  add constraint autonomous_sourcing_cycles_brief_fkey
    foreign key (brief_id) references app.autonomous_sourcing_briefs (id)
    on delete restrict,
  add constraint autonomous_sourcing_cycles_brief_mode_check check (
    (persona_mode = 'per_company' and brief_id is null)
    or (persona_mode = 'role_personas' and brief_id is not null));

comment on column app.autonomous_sourcing_cycles.brief_id is
  'PRO-781. The brief snapshot a role_personas cycle reads, pinned when the cycle opens and never changed (a trigger raises 55000). Null exactly for a per_company cycle. The brief is of the cycle''s own Role, which the same trigger checks.';

create index autonomous_sourcing_cycles_brief_idx
  on app.autonomous_sourcing_cycles (brief_id) where brief_id is not null;

create function private.pin_autonomous_sourcing_cycle_brief()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' and new.brief_id is distinct from old.brief_id then
    raise exception using errcode = '55000',
      message = 'An autonomous sourcing cycle keeps the brief it opened with.';
  end if;
  -- A brief is never updated or deleted, so a brief of this Role stays one.
  if new.brief_id is not null and not exists (
    select 1 from app.autonomous_sourcing_briefs as brief_row
    where brief_row.id = new.brief_id and brief_row.role_id = new.role_id)
  then
    raise exception using errcode = '23514',
      constraint = 'autonomous_sourcing_cycles_brief_role_check',
      message = 'An autonomous sourcing cycle reads a brief of its own Role.';
  end if;
  return new;
end
$function$;

create trigger autonomous_sourcing_cycles_brief_pin
  before insert or update of brief_id on app.autonomous_sourcing_cycles
  for each row execute function private.pin_autonomous_sourcing_cycle_brief();

-- ---------------------------------------------------------------------------
-- 4. The inputs door: read-only
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_brief_inputs(p_role_id uuid)
returns table (outcome text, inputs_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  stage_record app.client_company_stages%rowtype;
  brain_state text;
  band_value jsonb;
  role_items jsonb := '[]'::jsonb;
  company_value jsonb := null;
  stage_value jsonb := null;
begin
  if p_role_id is null then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  select role_row.* into role_record from app.roles as role_row where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.role_id = p_role_id;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_record.company_id;
  select stage_row.* into stage_record from app.client_company_stages as stage_row
  where stage_row.company_id = role_record.company_id;

  brain_state := case
    when brain_record.id is null or brain_record.current_version_id is null then 'missing'
    when brain_record.latest_approved_version_id is distinct from brain_record.current_version_id
      then 'not_approved'
    else 'approved' end;

  -- Items only from an approved version, non-blank, the first 50 of a section by ordinal, each cut
  -- at 5,000 characters. The builder screens and then applies the limits of 20 and 1,000.
  if brain_state = 'approved' then
    select version_row.seniority_band_json into band_value
    from app.role_brain_versions as version_row
    where version_row.id = brain_record.current_version_id;
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'section', picked.section, 'sourceKey', picked.stable_key,
        'ordinal', picked.ordinal, 'text', picked.item_text)
      order by picked.section, picked.ordinal), '[]'::jsonb)
    into role_items
    from (
      select item_row.section, item_row.stable_key, item_row.ordinal,
        pg_catalog.left(item_row.display_text, 5000) as item_text,
        pg_catalog.row_number() over (
          partition by item_row.section order by item_row.ordinal) as item_position
      from app.role_brain_items as item_row
      where item_row.role_brain_version_id = brain_record.current_version_id
        and item_row.section in (
          'must_have', 'nice_to_have', 'anti_pattern', 'target_background',
          'seniority', 'location_rule', 'target_company')
        and pg_catalog.btrim(item_row.display_text) <> ''
    ) as picked
    where picked.item_position <= 50;
  end if;

  if company_brain_record.id is not null and company_brain_record.current_version_id is not null then
    select pg_catalog.jsonb_build_object(
      'versionId', company_brain_record.current_version_id,
      'items', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'section', picked.section, 'ordinal', picked.ordinal, 'text', picked.item_text)
        order by picked.section, picked.ordinal), '[]'::jsonb))
    into company_value
    from (
      select item_row.section, item_row.ordinal,
        pg_catalog.left(item_row.display_text, 5000) as item_text,
        pg_catalog.row_number() over (
          partition by item_row.section order by item_row.ordinal) as item_position
      from app.company_brain_items as item_row
      where item_row.company_brain_version_id = company_brain_record.current_version_id
        and item_row.section in (
          'what_they_do', 'customers_and_business_model', 'stage_and_funding',
          'growth_and_momentum')
        and pg_catalog.btrim(item_row.display_text) <> ''
    ) as picked
    where picked.item_position <= 20;
  end if;

  if stage_record.company_id is not null then
    stage_value := pg_catalog.jsonb_build_object(
      'headcount', stage_record.headcount,
      'latestRound', stage_record.latest_round,
      'fundingTotalUsd', stage_record.funding_total_usd,
      'growthBasisPoints', stage_record.growth_basis_points,
      'lockVersion', stage_record.lock_version);
  end if;

  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'role', pg_catalog.jsonb_build_object(
      'id', role_record.id, 'companyId', role_record.company_id, 'title', role_record.title),
    'roleBrain', pg_catalog.jsonb_build_object(
      'state', brain_state,
      'versionId', case when brain_state = 'approved' then brain_record.current_version_id end,
      'seniorityBand', band_value,
      'items', role_items),
    'companyBrain', company_value,
    'clientStage', stage_value);
end
$function$;

-- ---------------------------------------------------------------------------
-- 5. The save door
-- ---------------------------------------------------------------------------

create function private.save_autonomous_sourcing_brief(
  p_role_id uuid,
  p_source_kind text,
  p_role_brain_version_id uuid,
  p_company_brain_version_id uuid,
  p_client_stage_lock_version bigint,
  p_brief_json jsonb,
  p_fingerprint text,
  p_protected_items_dropped integer,
  p_career_stage_phrases_replaced integer,
  p_items_over_limit integer)
returns table (outcome text, brief_id uuid, fingerprint text, was_created boolean)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_company_id uuid;
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  stage_record app.client_company_stages%rowtype;
  existing_record app.autonomous_sourcing_briefs%rowtype;
  new_brief_id uuid;
begin
  if p_role_id is null or p_source_kind is null or p_role_brain_version_id is null
    or p_company_brain_version_id is null or p_client_stage_lock_version is null
    or p_brief_json is null or p_fingerprint is null or p_protected_items_dropped is null
    or p_career_stage_phrases_replaced is null or p_items_over_limit is null
    or p_source_kind <> 'role_brain'
    or p_fingerprint !~ '^[0-9a-f]{64}$'
    or p_client_stage_lock_version < 1
    or p_protected_items_dropped not between 0 and 32767
    or p_career_stage_phrases_replaced not between 0 and 32767
    or p_items_over_limit not between 0 and 32767
    or not private.autonomous_sourcing_brief_json_is_valid(p_brief_json)
    or (p_brief_json #>> '{role,id}') <> p_role_id::text
  then
    return query select 'invalid_request'::text, null::uuid, null::text, null::boolean;
    return;
  end if;
  select role_row.company_id into role_company_id from app.roles as role_row
  where role_row.id = p_role_id;
  if role_company_id is null then
    return query select 'role_not_found'::text, null::uuid, null::text, null::boolean;
    return;
  end if;
  if (p_brief_json #>> '{role,companyId}') <> role_company_id::text then
    return query select 'invalid_request'::text, null::uuid, null::text, null::boolean;
    return;
  end if;

  perform 1 from app.companies as company_row where company_row.id = role_company_id for share;
  select role_row.* into role_record from app.roles as role_row
  where role_row.id = p_role_id for share;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::text, null::boolean;
    return;
  end if;
  select brain_row.* into brain_record from app.role_brains as brain_row
  where brain_row.role_id = p_role_id for share;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = role_company_id for share;
  select stage_row.* into stage_record from app.client_company_stages as stage_row
  where stage_row.company_id = role_company_id for share;

  if brain_record.id is null
    or brain_record.current_version_id is distinct from p_role_brain_version_id
    or brain_record.latest_approved_version_id is distinct from p_role_brain_version_id
    or company_brain_record.id is null
    or company_brain_record.current_version_id is distinct from p_company_brain_version_id
    or stage_record.company_id is null
    or stage_record.lock_version <> p_client_stage_lock_version
  then
    return query select 'sources_changed'::text, null::uuid, null::text, null::boolean;
    return;
  end if;

  insert into app.autonomous_sourcing_briefs (
    role_id, source_kind, role_brain_version_id, company_brain_version_id,
    client_stage_lock_version, schema_version, brief_json, fingerprint,
    protected_items_dropped, career_stage_phrases_replaced, items_over_limit
  ) values (
    p_role_id, p_source_kind, p_role_brain_version_id, p_company_brain_version_id,
    p_client_stage_lock_version, 1, p_brief_json, p_fingerprint,
    p_protected_items_dropped, p_career_stage_phrases_replaced, p_items_over_limit)
  on conflict on constraint autonomous_sourcing_briefs_role_fingerprint_key do nothing
  returning app.autonomous_sourcing_briefs.id into new_brief_id;
  if new_brief_id is not null then
    return query select 'saved'::text, new_brief_id, p_fingerprint, true;
    return;
  end if;

  select brief_row.* into existing_record from app.autonomous_sourcing_briefs as brief_row
  where brief_row.role_id = p_role_id and brief_row.fingerprint = p_fingerprint;
  if existing_record.id is null or existing_record.brief_json <> p_brief_json then
    return query select 'fingerprint_conflict'::text, null::uuid, null::text, null::boolean;
    return;
  end if;
  return query select 'existing'::text, existing_record.id, existing_record.fingerprint, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. The read door
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_brief(p_role_id uuid, p_brief_id uuid)
returns table (
  outcome text, brief_json jsonb, fingerprint text, source_json jsonb, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  brief_record app.autonomous_sourcing_briefs%rowtype;
begin
  if p_role_id is null or p_brief_id is null then
    return query select 'invalid_request'::text, null::jsonb, null::text, null::jsonb,
      null::timestamptz;
    return;
  end if;
  select brief_row.* into brief_record from app.autonomous_sourcing_briefs as brief_row
  where brief_row.id = p_brief_id and brief_row.role_id = p_role_id;
  if brief_record.id is null then
    return query select 'not_found'::text, null::jsonb, null::text, null::jsonb,
      null::timestamptz;
    return;
  end if;
  return query select 'loaded'::text, brief_record.brief_json, brief_record.fingerprint,
    pg_catalog.jsonb_build_object(
      'kind', brief_record.source_kind,
      'roleBrainVersionId', brief_record.role_brain_version_id,
      'companyBrainVersionId', brief_record.company_brain_version_id,
      'clientStageLockVersion', brief_record.client_stage_lock_version),
    brief_record.created_at;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments, grants and the self-check
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_brief_key_count(jsonb) is
  'PRO-781. The number of keys of a JSON object, or -1 for anything that is not an object. Immutable helper of private.autonomous_sourcing_brief_json_is_valid, granted to no runtime.';
comment on function private.autonomous_sourcing_brief_json_is_valid(jsonb) is
  'PRO-781. Whether a document is a brief of schema version 1: exactly the keys of the domain''s isAutonomousSourcingBrief at every level, at most 20 items in a list, item text of 1 to 1,000 characters, source keys of 1 to 200, ids m1, n1 and a1 equal to their position, a valid seniority band, and a stage of typed values or nulls. Immutable helper, granted to no runtime.';
comment on function private.pin_autonomous_sourcing_cycle_brief() is
  'PRO-781. Trigger of app.autonomous_sourcing_cycles.brief_id, before an insert or an update of the column: raises 55000 when the brief changes, so a cycle keeps the brief it opened with, and 23514 when the brief is not of the cycle''s own Role. The persona mode pin of PRO-780 is separate and unchanged. Trigger function, granted to no runtime.';
comment on function private.load_autonomous_sourcing_brief_inputs(uuid) is
  'PRO-781. Worker only. The raw inputs of a Role''s brief, for the application builder: the Role, the Role Brain state (missing, not_approved or approved; the items and the seniority band only when approved: must_have, nice_to_have, anti_pattern, target_background, seniority, location_rule and target_company, non-blank, the first 50 of a section by ordinal, cut at 5,000 characters), the Company Brain of the Role''s Company (the first 20 non-blank items of what_they_do, customers_and_business_model, stage_and_funding and growth_and_momentum) or null, and the client stage or null. Salary, selling points, competitors, technology, founders and talent sources are never read. Takes no lock and writes nothing. Outcomes: loaded, role_not_found, invalid_request.';
comment on function private.save_autonomous_sourcing_brief(
  uuid, text, uuid, uuid, bigint, jsonb, text, integer, integer, integer) is
  'PRO-781. Worker only. Saves a screened brief once: invalid_request for a null argument, an unknown source kind, a fingerprint that is not 64 lowercase hex characters, a count outside 0 to 32767, a document the helper refuses, or a brief of another Role or Company; role_not_found; then the Company, Role, Role Brain, Company Brain and client stage rows are taken for share and sources_changed answers unless the Role Brain''s current and latest approved version is the one named, the Company Brain''s current version is the one named and the stage lock version is the one named. An insert on conflict of (role_id, fingerprint) do nothing, then existing when the stored brief equals the given one and fingerprint_conflict when it does not. Writes no audit or outbox row: a worker snapshot, no Member action. Closed outcomes: saved, existing, sources_changed, role_not_found, fingerprint_conflict, invalid_request.';
comment on function private.load_autonomous_sourcing_brief(uuid, uuid) is
  'PRO-781. Worker only. Reads a saved brief of a Role with its fingerprint, source pointers and creation time; another Role''s brief id is not_found. Takes no lock and writes nothing. Outcomes: loaded, not_found, invalid_request.';

revoke all privileges on function
  private.autonomous_sourcing_brief_key_count(jsonb),
  private.autonomous_sourcing_brief_json_is_valid(jsonb),
  private.pin_autonomous_sourcing_cycle_brief(),
  private.load_autonomous_sourcing_brief_inputs(uuid),
  private.save_autonomous_sourcing_brief(
    uuid, text, uuid, uuid, bigint, jsonb, text, integer, integer, integer),
  private.load_autonomous_sourcing_brief(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_autonomous_sourcing_brief_inputs(uuid),
  private.save_autonomous_sourcing_brief(
    uuid, text, uuid, uuid, bigint, jsonb, text, integer, integer, integer),
  private.load_autonomous_sourcing_brief(uuid, uuid)
to provena_worker;

do $check$
declare
  function_signature text;
  role_name text;
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_briefs') is null
    or not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
      where class_row.oid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass
        and constraint_row.conname in (
          'autonomous_sourcing_briefs_pkey', 'autonomous_sourcing_briefs_id_role_key',
          'autonomous_sourcing_briefs_role_fingerprint_key', 'autonomous_sourcing_briefs_role_fkey',
          'autonomous_sourcing_briefs_role_brain_version_fkey',
          'autonomous_sourcing_briefs_company_brain_version_fkey',
          'autonomous_sourcing_briefs_source_kind_check', 'autonomous_sourcing_briefs_source_check',
          'autonomous_sourcing_briefs_fingerprint_check',
          'autonomous_sourcing_briefs_schema_version_check',
          'autonomous_sourcing_briefs_counts_check', 'autonomous_sourcing_briefs_size_check',
          'autonomous_sourcing_briefs_role_match_check', 'autonomous_sourcing_briefs_shape_check')
        and constraint_row.convalidated
        and pg_catalog.char_length(constraint_row.conname) <= 63) <> 14
    or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
      where policy_row.polrelid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass
        and policy_row.polname = 'backup_select') <> 1
    or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
      where policy_row.polrelid = 'app.autonomous_sourcing_briefs'::pg_catalog.regclass) <> 1
    or pg_catalog.has_table_privilege('provena_web', 'app.autonomous_sourcing_briefs',
      'select, insert, update, delete')
    or pg_catalog.has_table_privilege('provena_worker', 'app.autonomous_sourcing_briefs',
      'select, insert, update, delete')
    or not pg_catalog.has_table_privilege('provena_backup', 'app.autonomous_sourcing_briefs', 'select')
  then
    raise exception 'The brief table, its constraints, its policy or its privileges are incomplete.';
  end if;
  if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and attribute_row.attname = 'brief_id' and not attribute_row.attisdropped)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
        and constraint_row.conname in (
          'autonomous_sourcing_cycles_brief_fkey', 'autonomous_sourcing_cycles_brief_mode_check')
        and constraint_row.convalidated
        and pg_catalog.char_length(constraint_row.conname) <= 63) <> 2
    or (select pg_catalog.count(*) from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgname in (
          'autonomous_sourcing_briefs_immutable', 'autonomous_sourcing_cycles_brief_pin')
        and not trigger_row.tgisinternal and trigger_row.tgenabled = 'O') <> 2
    or exists (
      select 1 from app.autonomous_sourcing_cycles as cycle_row
      where cycle_row.brief_id is not null)
  then
    raise exception 'The cycle brief column, its constraints or its triggers are incomplete.';
  end if;
  foreach function_signature in array array[
    'private.autonomous_sourcing_brief_key_count(jsonb)',
    'private.autonomous_sourcing_brief_json_is_valid(jsonb)',
    'private.pin_autonomous_sourcing_cycle_brief()',
    'private.load_autonomous_sourcing_brief_inputs(uuid)',
    'private.save_autonomous_sourcing_brief(uuid,text,uuid,uuid,bigint,jsonb,text,integer,integer,integer)',
    'private.load_autonomous_sourcing_brief(uuid,uuid)'
  ] loop
    foreach role_name in array array[
      'provena_web', 'provena_release_operator', 'provena_backup', 'anon', 'authenticated',
      'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name,
        function_signature::pg_catalog.regprocedure, 'EXECUTE')
      then
        raise exception 'A role can execute % : %', function_signature, role_name;
      end if;
    end loop;
    if pg_catalog.has_function_privilege('provena_worker',
      function_signature::pg_catalog.regprocedure, 'EXECUTE')
      is distinct from (function_signature like 'private.%brief_inputs(%'
        or function_signature like 'private.save_%'
        or function_signature like 'private.load_autonomous_sourcing_brief(%')
    then
      raise exception 'The worker grant is wrong for %', function_signature;
    end if;
  end loop;
  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.oid in (
        'private.load_autonomous_sourcing_brief_inputs(uuid)'::pg_catalog.regprocedure,
        'private.load_autonomous_sourcing_brief(uuid,uuid)'::pg_catalog.regprocedure)
      and proc_row.provolatile <> 's')
  then
    raise exception 'A brief read door is not stable.';
  end if;
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.save_autonomous_sourcing_brief(uuid,text,uuid,uuid,bigint,jsonb,text,integer,integer,integer)'::pg_catalog.regprocedure),
    'for share') = 0
  then
    raise exception 'The brief save door does not lock the rows it checks.';
  end if;
end
$check$;

-- Purely additive: a new table, a nullable column on the cycles with a check every existing cycle
-- meets, and three worker doors nothing calls yet, so only the head moves. The ledger floor stays
-- where the revision before it left it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129121209', '20261127081500', null);

reset search_path;
reset role;

commit;
