begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $prerequisites$
begin
  if pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.ai_runs') is null
    or pg_catalog.to_regclass('app.context_items') is null
    or pg_catalog.to_regclass('app.context_item_segments') is null
    or pg_catalog.to_regprocedure('private.role_brain_seniority_band_is_valid(jsonb)') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.context_items'::pg_catalog.regclass
        and constraint_row.conname = 'context_items_id_company_key')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.context_item_segments'::pg_catalog.regclass
        and constraint_row.conname = 'context_item_segments_pkey')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.roles'::pg_catalog.regclass
        and constraint_row.conname = 'roles_company_id_id_key') then
    raise exception 'context brain prerequisites are missing';
  end if;
end
$prerequisites$;

create function private.context_brain_section_keys(p_scope text)
returns text[] language sql immutable security definer set search_path = '' as $function$
  select case p_scope
    when 'company' then array[
      'what_they_do', 'customers_and_business_model', 'competitors', 'technology_and_engineering',
      'stage_and_funding', 'growth_and_momentum', 'founders_and_team', 'selling_points']
    when 'role' then array[
      'must_have', 'nice_to_have', 'anti_pattern', 'target_company', 'target_background',
      'salary_band', 'location_rule', 'seniority', 'selling_point']
  end
$function$;
comment on function private.context_brain_section_keys(text) is
  'Internal, granted to no role. The closed section list of a Brain scope, in the order a version lists them: eight for company, nine for role, null for any other scope. The one SQL definition; the section check, the version document and the writer all read it, and a test pins it to the domain lists.';

create function private.normalize_context_quote_text(p_text text)
returns text language sql immutable security definer set search_path = '' as $function$
  select pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.translate(
        p_text,
        U&'\2018\2019\201A\201B\2032\201C\201D\201E\201F\2033',
        $quotes$'''''"""""$quotes$),
      U&'[\0009\000A\000B\000C\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+',
      ' ',
      'g'),
    ' ')
$function$;
comment on function private.normalize_context_quote_text(text) is
  'Internal, granted to no role. A quote or a segment as it is compared: the typographic single quotes U+2018, U+2019, U+201A, U+201B and U+2032 become an apostrophe, the double quotes U+201C, U+201D, U+201E, U+201F and U+2033 a straight double quote, every run of white space (tab, line feed, vertical tab, form feed, carriage return, space, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF) one space, and the ends are trimmed. Case and every other character are kept. Mirrors normalizeContextQuoteText in the domain package; a test pins the character lists.';

create table app.context_brains (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid,
  scope text not null,
  current_version_id uuid,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.statement_timestamp(),
  updated_at timestamptz not null default pg_catalog.statement_timestamp(),
  constraint context_brains_pkey primary key (id),
  constraint context_brains_scope_key unique nulls not distinct (company_id, role_id),
  constraint context_brains_id_company_scope_key unique (id, company_id, scope),
  constraint context_brains_id_role_key unique (id, role_id),
  constraint context_brains_company_fkey foreign key (company_id)
    references app.companies (id) on delete restrict,
  constraint context_brains_role_fkey foreign key (company_id, role_id)
    references app.roles (company_id, id) on delete restrict,
  constraint context_brains_scope_value_check check (scope in ('company', 'role')),
  constraint context_brains_scope_check check ((scope = 'company') = (role_id is null)),
  constraint context_brains_lock_version_check check (lock_version >= 0)
);

comment on table app.context_brains is
  'The connector-fed Brain of a Company (role_id null) or of one of its Roles: one row each, holding a pointer to the current version. Written only by private.store_context_brain_version and private.withdraw_context_brain_versions, which move the pointer and lock_version together. Separate from app.company_brains and app.role_brains, which are neither read, changed nor referenced. Ids and counters only.';
comment on column app.context_brains.scope is
  'company for the Company Brain (no Role), role for a Role Brain. Never changes.';
comment on column app.context_brains.current_version_id is
  'The version that is live, or null before the first version and after every version was withdrawn. Never names a withdrawn version. A version goes live in the transaction that writes it; there is no approval.';
comment on column app.context_brains.lock_version is
  'Counts pointer moves. A publish names the value it read and is answered stale when it changed, so two builds cannot both replace the version they saw.';

create table app.context_brain_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  brain_id uuid not null,
  company_id uuid not null,
  role_id uuid,
  scope text not null,
  version_number integer not null,
  source text not null,
  ai_run_id uuid,
  build_id uuid,
  replaces_version_id uuid,
  restored_from_version_id uuid,
  created_by_member_id uuid,
  seniority_band_json jsonb,
  content_checksum text not null,
  item_count integer not null,
  withdrawn_at timestamptz,
  created_at timestamptz not null default pg_catalog.statement_timestamp(),
  correlation_id uuid not null,
  constraint context_brain_versions_pkey primary key (id),
  constraint context_brain_versions_number_key unique (brain_id, version_number),
  constraint context_brain_versions_id_brain_key unique (id, brain_id),
  constraint context_brain_versions_id_company_key unique (id, company_id),
  constraint context_brain_versions_id_company_scope_key unique (id, company_id, scope),
  constraint context_brain_versions_brain_fkey foreign key (brain_id, company_id, scope)
    references app.context_brains (id, company_id, scope) on delete restrict,
  constraint context_brain_versions_brain_role_fkey foreign key (brain_id, role_id)
    references app.context_brains (id, role_id) on delete restrict,
  constraint context_brain_versions_replaces_fkey foreign key (replaces_version_id, brain_id)
    references app.context_brain_versions (id, brain_id) on delete restrict,
  constraint context_brain_versions_restored_fkey foreign key (restored_from_version_id, brain_id)
    references app.context_brain_versions (id, brain_id) on delete restrict,
  constraint context_brain_versions_ai_run_fkey foreign key (ai_run_id)
    references app.ai_runs (id) on delete restrict,
  constraint context_brain_versions_member_fkey foreign key (created_by_member_id)
    references app.members (id) on delete restrict,
  constraint context_brain_versions_scope_check check (scope in ('company', 'role')),
  constraint context_brain_versions_scope_role_check check ((scope = 'company') = (role_id is null)),
  constraint context_brain_versions_number_check check (version_number > 0),
  constraint context_brain_versions_source_check check (source in ('composed', 'member_edit', 'rollback')),
  constraint context_brain_versions_source_pairing_check check (
    (source = 'composed' and build_id is not null and created_by_member_id is null
      and restored_from_version_id is null)
    or (source in ('member_edit', 'rollback') and created_by_member_id is not null
      and ai_run_id is null and build_id is null)),
  constraint context_brain_versions_rollback_check check (
    (source = 'rollback') = (restored_from_version_id is not null)),
  constraint context_brain_versions_replaces_check check (replaces_version_id is distinct from id),
  constraint context_brain_versions_seniority_band_check check (
    seniority_band_json is null
    or (scope = 'role' and private.role_brain_seniority_band_is_valid(seniority_band_json))),
  constraint context_brain_versions_checksum_check check (content_checksum ~ '^[a-f0-9]{64}$'),
  constraint context_brain_versions_item_count_check check (item_count between 1 and 225)
);

create unique index context_brain_versions_build_key
  on app.context_brain_versions (build_id) where build_id is not null;
create index context_brain_versions_live_idx
  on app.context_brain_versions (brain_id, version_number desc) where withdrawn_at is null;

alter table app.context_brains add constraint context_brains_current_version_fkey
  foreign key (current_version_id, id)
  references app.context_brain_versions (id, brain_id) on delete restrict;

comment on table app.context_brain_versions is
  'One immutable version of a Brain: how it was made, the build and AI run behind it, the version it replaced, and a checksum of its content. Only withdrawn_at may change, once, from null to a time, and never on the version the Brain points at. Written only by private.store_context_brain_version. Ids, counts and a seniority band; the text is in the item rows.';
comment on column app.context_brain_versions.source is
  'composed for a build from context, member_edit for a Member change, rollback for a copy of an earlier version. A rollback names restored_from_version_id; a Member change or rollback names the Member and has no AI run or build.';
comment on column app.context_brain_versions.build_id is
  'The build that made a composed version. Unique, so a retried build is recognised and answered replayed. No foreign key: the build record arrives with the build job that writes it.';
comment on column app.context_brain_versions.replaces_version_id is
  'The version that was current when this one was written, or null for the first and after every earlier version was withdrawn.';
comment on column app.context_brain_versions.restored_from_version_id is
  'The version a rollback copies. Never a withdrawn version when it is written.';
comment on column app.context_brain_versions.content_checksum is
  'SHA-256 of the canonical content: scope, seniority band, the sections and the items with their evidence, in catalogue order. It leaves out the source, run, build and Member, so a publish with unchanged content writes nothing and answers unchanged.';
comment on column app.context_brain_versions.seniority_band_json is
  'The structured seniority band of a Role Brain, in the shape of the current Role Brain, or null. Only on a version whose seniority section is covered.';
comment on column app.context_brain_versions.withdrawn_at is
  'Set once when the version must no longer be shown or used as a source, as for a deleted item it cites. A withdrawn version is never current.';

create table app.context_brain_sections (
  version_id uuid not null,
  company_id uuid not null,
  scope text not null,
  section_key text not null,
  coverage text not null,
  constraint context_brain_sections_pkey primary key (version_id, section_key),
  constraint context_brain_sections_version_fkey foreign key (version_id, company_id, scope)
    references app.context_brain_versions (id, company_id, scope) on delete restrict,
  constraint context_brain_sections_key_check check (
    coalesce(section_key = any (private.context_brain_section_keys(scope)), false)),
  constraint context_brain_sections_coverage_check check (coverage in ('covered', 'not_covered'))
);

comment on table app.context_brain_sections is
  'Every section of its scope in a version, covered or not_covered, so a section with nothing to say is still recorded. Immutable. Ids and a state only.';
comment on column app.context_brain_sections.coverage is
  'covered when the version holds at least one item of the section, not_covered when it holds none.';

create table app.context_brain_items (
  id uuid not null default pg_catalog.gen_random_uuid(),
  version_id uuid not null,
  company_id uuid not null,
  section_key text not null,
  position smallint not null,
  text text not null,
  origin text not null,
  stable_key text not null,
  pinned boolean not null default false,
  constraint context_brain_items_pkey primary key (id),
  constraint context_brain_items_id_company_key unique (id, company_id),
  constraint context_brain_items_position_key unique (version_id, section_key, position),
  constraint context_brain_items_stable_key_key unique (version_id, stable_key),
  constraint context_brain_items_version_fkey foreign key (version_id, company_id)
    references app.context_brain_versions (id, company_id) on delete restrict,
  constraint context_brain_items_section_fkey foreign key (version_id, section_key)
    references app.context_brain_sections (version_id, section_key) on delete restrict,
  constraint context_brain_items_position_check check (position between 1 and 25),
  constraint context_brain_items_text_check check (
    text = pg_catalog.normalize(text, 'NFC')
    and text = pg_catalog.btrim(text)
    and pg_catalog.char_length(text) between 1 and 1500
    and text !~ '[[:cntrl:]]'),
  constraint context_brain_items_origin_check check (origin in ('composed', 'member')),
  constraint context_brain_items_stable_key_check check (stable_key ~ '^[a-f0-9]{32}$')
);

comment on table app.context_brain_items is
  'The items of a version, numbered from 1 in each section. Immutable. The text is client or public text: personal data, kept only with the version and never sent in an event or log.';
comment on column app.context_brain_items.stable_key is
  'Same fact, same key across versions, so a screen can mark the items that are new. Derived from the section and the normalized text, and carried over by a build or a Member change.';
comment on column app.context_brain_items.origin is
  'composed for an item a build wrote from evidence, member for an item a Member wrote or changed.';
comment on column app.context_brain_items.pinned is
  'A Member asked that the item survive later builds.';

create table app.context_brain_item_evidence (
  id uuid not null default pg_catalog.gen_random_uuid(),
  item_id uuid not null,
  company_id uuid not null,
  position smallint not null,
  kind text not null,
  context_item_id uuid,
  segment_position integer,
  quote text,
  web_url text,
  web_title text,
  web_publisher text,
  member_id uuid,
  constraint context_brain_item_evidence_pkey primary key (id),
  constraint context_brain_item_evidence_position_key unique (item_id, position),
  constraint context_brain_item_evidence_item_fkey foreign key (item_id, company_id)
    references app.context_brain_items (id, company_id) on delete restrict,
  constraint context_brain_item_evidence_context_item_fkey foreign key (context_item_id, company_id)
    references app.context_items (id, company_id) on delete restrict,
  constraint context_brain_item_evidence_segment_fkey foreign key (context_item_id, segment_position)
    references app.context_item_segments (item_id, position) on delete restrict,
  constraint context_brain_item_evidence_member_fkey foreign key (member_id)
    references app.members (id) on delete restrict,
  constraint context_brain_item_evidence_position_check check (position between 1 and 10),
  constraint context_brain_item_evidence_kind_check check (
    kind in ('context_segment', 'web_source', 'member_statement')),
  constraint context_brain_item_evidence_pairing_check check (
    (kind = 'context_segment' and context_item_id is not null and segment_position is not null
      and quote is not null and web_url is null and web_title is null and web_publisher is null
      and member_id is null)
    or (kind = 'web_source' and web_url is not null and web_title is not null
      and web_publisher is not null and context_item_id is null and segment_position is null
      and quote is null and member_id is null)
    or (kind = 'member_statement' and member_id is not null and context_item_id is null
      and segment_position is null and quote is null and web_url is null and web_title is null
      and web_publisher is null)),
  constraint context_brain_item_evidence_quote_check check (
    quote is null or pg_catalog.char_length(quote) between 1 and 2000),
  constraint context_brain_item_evidence_segment_position_check check (
    segment_position is null or segment_position > 0),
  constraint context_brain_item_evidence_web_url_check check (
    web_url is null
    or (web_url ~ '^https://[^[:space:][:cntrl:]]+$' and pg_catalog.char_length(web_url) <= 2048)),
  constraint context_brain_item_evidence_web_title_check check (
    web_title is null
    or (pg_catalog.char_length(web_title) between 1 and 300 and web_title !~ '[[:cntrl:]]')),
  constraint context_brain_item_evidence_web_publisher_check check (
    web_publisher is null
    or (pg_catalog.char_length(web_publisher) between 1 and 253 and web_publisher ~ '^[a-z0-9.-]+$'))
);

create index context_brain_item_evidence_segment_idx
  on app.context_brain_item_evidence (context_item_id, segment_position)
  where context_item_id is not null;

comment on table app.context_brain_item_evidence is
  'What an item rests on, one row per piece: a quote from a context item segment, a public web source, or a Member statement. Immutable. A composed item has at least one segment or web row and no Member statement; a Member item has exactly one Member statement and nothing else. Quotes and web titles are client or public text: personal data.';
comment on column app.context_brain_item_evidence.quote is
  'The normalized quote, found word for word in the segment text when the row was written. The segment may later be redacted; the quote stays with the version until MC-11 removes it.';
comment on column app.context_brain_item_evidence.segment_position is
  'The segment of the context item the quote comes from. The foreign key to the segment means a segment is never deleted, only emptied.';
comment on column app.context_brain_item_evidence.web_url is
  'A public https address as the Company Brain research recorded it. Only on a Company Brain.';

create function private.guard_context_brain()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'context brains cannot be deleted';
  end if;
  if new.id is distinct from old.id or new.company_id is distinct from old.company_id
    or new.role_id is distinct from old.role_id or new.scope is distinct from old.scope
    or new.created_at is distinct from old.created_at then
    raise exception using errcode = '55000', message = 'context brain identity cannot change';
  end if;
  if new.current_version_id is not null and exists (
    select 1 from app.context_brain_versions as version_row
    where version_row.id = new.current_version_id and version_row.withdrawn_at is not null) then
    raise exception using errcode = '55000',
      message = 'a context brain cannot point at a withdrawn version';
  end if;
  return new;
end
$function$;
comment on function private.guard_context_brain() is
  'Trigger function, granted to no role. A Brain is never deleted, its id, Company, Role, scope and creation time never change, and its pointer never names a withdrawn version.';

create trigger context_brains_guard
  before update or delete on app.context_brains
  for each row execute function private.guard_context_brain();

create function private.guard_context_brain_version()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'context brain versions cannot be deleted';
  end if;
  if (pg_catalog.to_jsonb(new) - 'withdrawn_at') is distinct from (pg_catalog.to_jsonb(old) - 'withdrawn_at') then
    raise exception using errcode = '55000', message = 'context brain version content is immutable';
  end if;
  if new.withdrawn_at is distinct from old.withdrawn_at then
    if old.withdrawn_at is not null or new.withdrawn_at is null then
      raise exception using errcode = '55000', message = 'context brain withdrawal is one-way';
    end if;
    if exists (
      select 1 from app.context_brains as brain_row
      where brain_row.id = old.brain_id and brain_row.current_version_id = old.id) then
      raise exception using errcode = '55000',
        message = 'the current context brain version cannot be withdrawn';
    end if;
  end if;
  return new;
end
$function$;
comment on function private.guard_context_brain_version() is
  'Trigger function, granted to no role. A version is never deleted and no column but withdrawn_at changes. withdrawn_at goes from null to a time once, and only for a version its Brain does not point at.';

create trigger context_brain_versions_guard
  before update or delete on app.context_brain_versions
  for each row execute function private.guard_context_brain_version();

create trigger context_brain_sections_immutable
  before update or delete on app.context_brain_sections
  for each row execute function private.reject_immutable_product_row();
create trigger context_brain_items_immutable
  before update or delete on app.context_brain_items
  for each row execute function private.reject_immutable_product_row();
create trigger context_brain_item_evidence_immutable
  before update or delete on app.context_brain_item_evidence
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare t text;
begin
  foreach t in array array[
    'context_brains', 'context_brain_versions', 'context_brain_sections', 'context_brain_items',
    'context_brain_item_evidence'
  ] loop
    execute pg_catalog.format('alter table app.%I enable row level security', t);
    execute pg_catalog.format('revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', t);
    execute pg_catalog.format('grant select on app.%I to provena_backup', t);
    execute pg_catalog.format('create policy backup_select on app.%I for select to provena_backup using (true)', t);
  end loop;
end
$tables$;

create function private.context_brain_version_document(p_version_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'id', version_row.id,
    'versionNumber', version_row.version_number,
    'source', version_row.source,
    'aiRunId', version_row.ai_run_id,
    'buildId', version_row.build_id,
    'replacesVersionId', version_row.replaces_version_id,
    'restoredFromVersionId', version_row.restored_from_version_id,
    'createdByMemberId', version_row.created_by_member_id,
    'createdAt', version_row.created_at,
    'withdrawn', version_row.withdrawn_at is not null,
    'seniorityBand', version_row.seniority_band_json,
    'sections', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'sectionKey', section_row.section_key, 'coverage', section_row.coverage)
        order by pg_catalog.array_position(
          private.context_brain_section_keys(version_row.scope), section_row.section_key))
      from app.context_brain_sections as section_row
      where section_row.version_id = version_row.id), '[]'::jsonb),
    'items', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', item_row.id,
          'sectionKey', item_row.section_key,
          'position', item_row.position,
          'text', item_row.text,
          'origin', item_row.origin,
          'stableKey', item_row.stable_key,
          'pinned', item_row.pinned,
          'evidence', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'position', evidence_row.position,
                'kind', evidence_row.kind,
                'contextItemId', evidence_row.context_item_id,
                'segmentPosition', evidence_row.segment_position,
                'quote', evidence_row.quote,
                'webUrl', evidence_row.web_url,
                'webTitle', evidence_row.web_title,
                'webPublisher', evidence_row.web_publisher,
                'memberId', evidence_row.member_id)
              order by evidence_row.position)
            from app.context_brain_item_evidence as evidence_row
            where evidence_row.item_id = item_row.id), '[]'::jsonb))
        order by pg_catalog.array_position(
          private.context_brain_section_keys(version_row.scope), item_row.section_key),
          item_row.position)
      from app.context_brain_items as item_row
      where item_row.version_id = version_row.id), '[]'::jsonb))
  from app.context_brain_versions as version_row
  where version_row.id = p_version_id
$function$;
comment on function private.context_brain_version_document(uuid) is
  'Internal read, granted to no role and called only by the Brain read doors. One version as a document: its provenance, withdrawal flag and seniority band, its sections in catalogue order, and its items by section and position, each with its evidence by position. Every evidence object carries all nine keys, null where its kind has no such field. Null when the version does not exist. Text and quotes in the document are personal data: the doors return it to the caller and write it nowhere.';

create function private.store_context_brain_version(
  p_company_id uuid, p_role_id uuid, p_expected_lock_version bigint, p_source text,
  p_ai_run_id uuid, p_build_id uuid, p_restored_from_version_id uuid,
  p_created_by_member_id uuid, p_seniority_band jsonb, p_sections jsonb, p_items jsonb,
  p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  item_limit constant integer := 25;
  evidence_limit constant integer := 10;
  -- The domain's pattern with ASCII-only word boundaries: a letter outside A to Z does not hide a
  -- boundary, so the backstop refuses what textContainsContactDetails refuses.
  contact_email_pattern constant text :=
    '(?:(?<![A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])(?![A-Za-z0-9_]))[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}(?:(?<![A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])(?![A-Za-z0-9_]))';
  uuid_pattern constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  scope_name constant text := case when p_role_id is null then 'company' else 'role' end;
  section_keys constant text[] := private.context_brain_section_keys(
    case when p_role_id is null then 'company' else 'role' end);
  section_total constant integer := pg_catalog.cardinality(
    private.context_brain_section_keys(case when p_role_id is null then 'company' else 'role' end));
  band jsonb := p_seniority_band;
  company_state app.company_status;
  company_archived_at timestamptz;
  role_state app.role_status;
  role_archived_at timestamptz;
  replay_version app.context_brain_versions%rowtype;
  brain_row app.context_brains%rowtype;
  current_version app.context_brain_versions%rowtype;
  restored_version app.context_brain_versions%rowtype;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_item_id uuid;
  new_version_number integer;
  new_lock_version bigint;
  checksum_text text;
  section_record record;
  item_record record;
  evidence_record record;
  seen_sections text[] := array[]::text[];
  section_covered boolean[] := pg_catalog.array_fill(false, array[section_total]);
  section_counts integer[] := pg_catalog.array_fill(0, array[section_total]);
  section_maximums integer[] := pg_catalog.array_fill(0, array[section_total]);
  seen_positions text[] := array[]::text[];
  seen_keys text[] := array[]::text[];
  item_total integer;
  section_slot integer;
  item_section text;
  item_origin text;
  item_text text;
  item_position integer;
  evidence_total integer;
  sourced_total integer;
  member_total integer;
  evidence_kind text;
  invalid_item jsonb;
  unresolved_item jsonb;
  context_item_company uuid;
  context_item_role uuid;
  context_item_status text;
  segment_found boolean;
  segment_text text;
  quote_text text;
  seniority_covered boolean;
begin
  if p_company_id is null or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_source is null or p_source <> all (array['composed', 'member_edit', 'rollback'])
    or p_sections is null or pg_catalog.jsonb_typeof(p_sections) <> 'array'
    or p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array'
    or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if band is not null and pg_catalog.jsonb_typeof(band) = 'null' then
    band := null;
  end if;
  if (p_source = 'composed' and (p_build_id is null or p_created_by_member_id is not null
        or p_restored_from_version_id is not null))
    or (p_source = 'member_edit' and (p_created_by_member_id is null or p_ai_run_id is not null
        or p_build_id is not null or p_restored_from_version_id is not null))
    or (p_source = 'rollback' and (p_created_by_member_id is null or p_ai_run_id is not null
        or p_build_id is not null or p_restored_from_version_id is null))
    or (p_ai_run_id is not null and not exists (
      select 1 from app.ai_runs as run_row where run_row.id = p_ai_run_id))
    or (p_created_by_member_id is not null and not exists (
      select 1 from app.members as member_row where member_row.id = p_created_by_member_id)) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;

  if p_build_id is not null then
    select version_row.* into replay_version
    from app.context_brain_versions as version_row
    where version_row.build_id = p_build_id;
    if replay_version.id is not null then
      if replay_version.company_id = p_company_id
        and replay_version.role_id is not distinct from p_role_id then
        return pg_catalog.jsonb_build_object('outcome', 'replayed',
          'versionId', replay_version.id, 'versionNumber', replay_version.version_number);
      end if;
      return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
    end if;
  end if;

  -- The scope row is locked for share, so an archive of it waits until this door commits.
  if p_role_id is null then
    select company_row.status, company_row.archived_at into company_state, company_archived_at
    from app.companies as company_row
    where company_row.id = p_company_id
    for share;
  else
    select company_row.status, company_row.archived_at into company_state, company_archived_at
    from app.companies as company_row
    where company_row.id = p_company_id;
  end if;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if company_state <> 'active'::app.company_status or company_archived_at is not null then
    return pg_catalog.jsonb_build_object('outcome', 'company_archived');
  end if;
  if p_role_id is not null then
    select role_row.status, role_row.archived_at into role_state, role_archived_at
    from app.roles as role_row
    where role_row.id = p_role_id and role_row.company_id = p_company_id
    for share;
    if not found then
      return pg_catalog.jsonb_build_object('outcome', 'not_found');
    end if;
    if role_state = 'archived'::app.role_status or role_archived_at is not null then
      return pg_catalog.jsonb_build_object('outcome', 'role_archived');
    end if;
  end if;

  -- Sections: exactly the scope's list, each once, with exact keys.
  for section_record in
    select section_element.value as element
    from pg_catalog.jsonb_array_elements(p_sections) as section_element(value)
  loop
    if pg_catalog.jsonb_typeof(section_record.element) <> 'object' then
      return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'sections_incomplete');
    end if;
    if not (section_record.element ?& array['sectionKey', 'coverage'])
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(section_record.element)) <> 2 then
      return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'sections_incomplete');
    end if;
    if pg_catalog.jsonb_typeof(section_record.element -> 'sectionKey') <> 'string'
      or pg_catalog.jsonb_typeof(section_record.element -> 'coverage') <> 'string'
      or (section_record.element ->> 'sectionKey') <> all (section_keys)
      or (section_record.element ->> 'coverage') <> all (array['covered', 'not_covered'])
      or (section_record.element ->> 'sectionKey') = any (seen_sections) then
      return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'sections_incomplete');
    end if;
    seen_sections := seen_sections || (section_record.element ->> 'sectionKey');
    section_covered[pg_catalog.array_position(section_keys, section_record.element ->> 'sectionKey')] :=
      (section_record.element ->> 'coverage') = 'covered';
  end loop;
  if pg_catalog.cardinality(seen_sections) <> section_total then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'sections_incomplete');
  end if;

  item_total := pg_catalog.jsonb_array_length(p_items);
  if item_total = 0 or item_total > section_total * item_limit then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'item_invalid');
  end if;

  -- Items, in order. For each: its shape, refused content, its evidence rows' shape, the
  -- evidence it needs, and whether every row resolves. The first failure is the answer.
  for item_record in
    select item_element.value as element, (item_element.ordinality - 1)::integer as item_index
    from pg_catalog.jsonb_array_elements(p_items) with ordinality as item_element(value, ordinality)
  loop
    invalid_item := pg_catalog.jsonb_build_object('outcome', 'invalid_version',
      'reason', 'item_invalid', 'itemIndex', item_record.item_index);
    unresolved_item := pg_catalog.jsonb_build_object('outcome', 'invalid_version',
      'reason', 'evidence_unresolved', 'itemIndex', item_record.item_index);

    if pg_catalog.jsonb_typeof(item_record.element) <> 'object' then
      return invalid_item;
    end if;
    if not (item_record.element ?& array[
        'sectionKey', 'position', 'text', 'origin', 'stableKey', 'pinned', 'evidence'])
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(item_record.element)) <> 7 then
      return invalid_item;
    end if;
    if pg_catalog.jsonb_typeof(item_record.element -> 'sectionKey') <> 'string'
      or pg_catalog.jsonb_typeof(item_record.element -> 'position') <> 'number'
      or pg_catalog.jsonb_typeof(item_record.element -> 'text') <> 'string'
      or pg_catalog.jsonb_typeof(item_record.element -> 'origin') <> 'string'
      or pg_catalog.jsonb_typeof(item_record.element -> 'stableKey') <> 'string'
      or pg_catalog.jsonb_typeof(item_record.element -> 'pinned') <> 'boolean'
      or pg_catalog.jsonb_typeof(item_record.element -> 'evidence') <> 'array' then
      return invalid_item;
    end if;
    item_section := item_record.element ->> 'sectionKey';
    item_origin := item_record.element ->> 'origin';
    item_text := item_record.element ->> 'text';
    if item_section <> all (section_keys)
      or item_origin <> all (array['composed', 'member'])
      or (item_record.element ->> 'position') !~ '^[0-9]{1,2}$'
      or (item_record.element ->> 'stableKey') !~ '^[a-f0-9]{32}$'
      or item_text <> pg_catalog.normalize(item_text, 'NFC')
      or item_text <> pg_catalog.btrim(item_text)
      or pg_catalog.char_length(item_text) not between 1 and 1500
      or item_text ~ '[[:cntrl:]]' then
      return invalid_item;
    end if;
    item_position := (item_record.element ->> 'position')::integer;
    section_slot := pg_catalog.array_position(section_keys, item_section);
    if item_position not between 1 and item_limit
      or (item_section || ':' || item_position::text) = any (seen_positions)
      or (item_record.element ->> 'stableKey') = any (seen_keys) then
      return invalid_item;
    end if;
    seen_positions := seen_positions || (item_section || ':' || item_position::text);
    seen_keys := seen_keys || (item_record.element ->> 'stableKey');
    section_counts[section_slot] := section_counts[section_slot] + 1;
    section_maximums[section_slot] := greatest(section_maximums[section_slot], item_position);

    if item_text ~* contact_email_pattern
      or item_text ~ '\+?[0-9][0-9 ().-]{7,}[0-9]'
      or item_text ~* 'https?://(?:[a-z0-9-]+\.)?linkedin\.com/in/' then
      return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'refused_content',
        'itemIndex', item_record.item_index);
    end if;

    evidence_total := pg_catalog.jsonb_array_length(item_record.element -> 'evidence');
    if evidence_total > evidence_limit then
      return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'evidence_missing',
        'itemIndex', item_record.item_index);
    end if;
    sourced_total := 0;
    member_total := 0;
    for evidence_record in
      select evidence_element.value as element, evidence_element.ordinality::integer as evidence_position
      from pg_catalog.jsonb_array_elements(item_record.element -> 'evidence')
        with ordinality as evidence_element(value, ordinality)
    loop
      if pg_catalog.jsonb_typeof(evidence_record.element) <> 'object' then
        return invalid_item;
      end if;
      if not (evidence_record.element ?& array[
          'position', 'kind', 'contextItemId', 'segmentPosition', 'quote', 'webUrl', 'webTitle',
          'webPublisher', 'memberId'])
        or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(evidence_record.element)) <> 9 then
        return invalid_item;
      end if;
      if pg_catalog.jsonb_typeof(evidence_record.element -> 'position') <> 'number'
        or pg_catalog.jsonb_typeof(evidence_record.element -> 'kind') <> 'string'
        or (evidence_record.element ->> 'position') !~ '^[0-9]{1,2}$' then
        return invalid_item;
      end if;
      if (evidence_record.element ->> 'position')::integer <> evidence_record.evidence_position then
        return invalid_item;
      end if;
      evidence_kind := evidence_record.element ->> 'kind';
      if evidence_kind = 'context_segment' then
        if pg_catalog.jsonb_typeof(evidence_record.element -> 'contextItemId') <> 'string'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'segmentPosition') <> 'number'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'quote') <> 'string'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'webUrl') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'webTitle') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'webPublisher') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'memberId') <> 'null'
          or (evidence_record.element ->> 'contextItemId') !~ uuid_pattern
          or (evidence_record.element ->> 'segmentPosition') !~ '^[0-9]{1,9}$' then
          return invalid_item;
        end if;
        if (evidence_record.element ->> 'segmentPosition')::integer < 1 then
          return invalid_item;
        end if;
        sourced_total := sourced_total + 1;
      elsif evidence_kind = 'web_source' then
        if pg_catalog.jsonb_typeof(evidence_record.element -> 'webUrl') <> 'string'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'webTitle') <> 'string'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'webPublisher') <> 'string'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'contextItemId') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'segmentPosition') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'quote') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'memberId') <> 'null' then
          return invalid_item;
        end if;
        sourced_total := sourced_total + 1;
      elsif evidence_kind = 'member_statement' then
        if pg_catalog.jsonb_typeof(evidence_record.element -> 'memberId') <> 'string'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'contextItemId') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'segmentPosition') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'quote') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'webUrl') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'webTitle') <> 'null'
          or pg_catalog.jsonb_typeof(evidence_record.element -> 'webPublisher') <> 'null'
          or (evidence_record.element ->> 'memberId') !~ uuid_pattern then
          return invalid_item;
        end if;
        member_total := member_total + 1;
      else
        return invalid_item;
      end if;
    end loop;

    if (item_origin = 'composed' and (sourced_total = 0 or member_total > 0))
      or (item_origin = 'member' and (member_total <> 1 or sourced_total > 0)) then
      return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'evidence_missing',
        'itemIndex', item_record.item_index);
    end if;

    for evidence_record in
      select evidence_element.value as element
      from pg_catalog.jsonb_array_elements(item_record.element -> 'evidence') as evidence_element(value)
    loop
      evidence_kind := evidence_record.element ->> 'kind';
      if evidence_kind = 'context_segment' then
        -- Locked for share, so removing the item waits until this door commits and the quote
        -- cannot lose its segment between the check and the write.
        select context_item.company_id, context_item.role_id, context_item.status
        into context_item_company, context_item_role, context_item_status
        from app.context_items as context_item
        where context_item.id = (evidence_record.element ->> 'contextItemId')::uuid
        for share;
        if not found
          or context_item_company <> p_company_id
          or context_item_status <> 'complete'
          or (p_role_id is null and context_item_role is not null)
          or (p_role_id is not null and context_item_role is not null
            and context_item_role <> p_role_id) then
          return unresolved_item;
        end if;
        select true, segment_row.text into segment_found, segment_text
        from app.context_item_segments as segment_row
        where segment_row.item_id = (evidence_record.element ->> 'contextItemId')::uuid
          and segment_row.position = (evidence_record.element ->> 'segmentPosition')::integer;
        quote_text := evidence_record.element ->> 'quote';
        if segment_found is null or segment_text is null
          or quote_text <> private.normalize_context_quote_text(quote_text)
          or pg_catalog.char_length(quote_text) not between 1 and 2000
          or pg_catalog.strpos(private.normalize_context_quote_text(segment_text), quote_text) = 0 then
          return unresolved_item;
        end if;
      elsif evidence_kind = 'web_source' then
        if p_role_id is not null
          or (evidence_record.element ->> 'webUrl') !~ '^https://[^[:space:][:cntrl:]]+$'
          or pg_catalog.char_length(evidence_record.element ->> 'webUrl') > 2048
          or pg_catalog.char_length(evidence_record.element ->> 'webTitle') not between 1 and 300
          or (evidence_record.element ->> 'webTitle') ~ '[[:cntrl:]]'
          or pg_catalog.char_length(evidence_record.element ->> 'webPublisher') not between 1 and 253
          or (evidence_record.element ->> 'webPublisher') !~ '^[a-z0-9.-]+$' then
          return unresolved_item;
        end if;
        if (evidence_record.element ->> 'webTitle') ~* contact_email_pattern
          or (evidence_record.element ->> 'webTitle') ~ '\+?[0-9][0-9 ().-]{7,}[0-9]'
          or (evidence_record.element ->> 'webTitle') ~* 'https?://(?:[a-z0-9-]+\.)?linkedin\.com/in/' then
          return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'refused_content',
            'itemIndex', item_record.item_index);
        end if;
      elsif not exists (
        select 1 from app.members as member_row
        where member_row.id = (evidence_record.element ->> 'memberId')::uuid) then
        return unresolved_item;
      end if;
    end loop;
  end loop;

  for section_slot in 1 .. section_total loop
    if section_counts[section_slot] <> section_maximums[section_slot] then
      return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'item_invalid');
    end if;
    if section_covered[section_slot] <> (section_counts[section_slot] > 0) then
      return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'coverage_mismatch');
    end if;
  end loop;

  seniority_covered := scope_name = 'role'
    and section_covered[pg_catalog.array_position(section_keys, 'seniority')];
  if band is not null and (
    scope_name <> 'role'
    or not coalesce(seniority_covered, false)
    or not private.role_brain_seniority_band_is_valid(band)) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'band_invalid');
  end if;

  -- The Brain is locked after the context items the payload cites, the order the removal of an
  -- item and the withdrawal of versions follow too.
  select existing_brain.* into brain_row
  from app.context_brains as existing_brain
  where existing_brain.company_id = p_company_id
    and existing_brain.role_id is not distinct from p_role_id
  for update;
  if p_restored_from_version_id is not null then
    select version_row.* into restored_version
    from app.context_brain_versions as version_row
    where version_row.id = p_restored_from_version_id and version_row.brain_id = brain_row.id;
    if brain_row.id is null or restored_version.id is null
      or restored_version.withdrawn_at is not null then
      return pg_catalog.jsonb_build_object('outcome', 'invalid_version', 'reason', 'restored_from_invalid');
    end if;
  end if;

  -- A composed build cannot author a Member item: it may only carry one over unchanged from the
  -- current version. The statement of a Member item has been checked to be exactly one row.
  if p_source = 'composed' then
    for item_record in
      select item_element.value as element, (item_element.ordinality - 1)::integer as item_index
      from pg_catalog.jsonb_array_elements(p_items) with ordinality as item_element(value, ordinality)
      where item_element.value ->> 'origin' = 'member'
    loop
      if not exists (
        select 1
        from app.context_brain_items as carried_item
        join app.context_brain_item_evidence as carried_evidence
          on carried_evidence.item_id = carried_item.id
        where carried_item.version_id = brain_row.current_version_id
          and carried_item.origin = 'member'
          and carried_item.section_key = item_record.element ->> 'sectionKey'
          and carried_item.stable_key = item_record.element ->> 'stableKey'
          and carried_item.text = item_record.element ->> 'text'
          and carried_item.pinned = (item_record.element ->> 'pinned')::boolean
          and carried_evidence.kind = 'member_statement'
          and carried_evidence.member_id = (item_record.element #>> '{evidence,0,memberId}')::uuid) then
        return pg_catalog.jsonb_build_object('outcome', 'invalid_version',
          'reason', 'evidence_unresolved', 'itemIndex', item_record.item_index);
      end if;
    end loop;
  end if;

  checksum_text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'scope', scope_name,
      'seniorityBand', band,
      'sections', (
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'sectionKey', section_element.value ->> 'sectionKey',
            'coverage', section_element.value ->> 'coverage')
          order by pg_catalog.array_position(section_keys, section_element.value ->> 'sectionKey'))
        from pg_catalog.jsonb_array_elements(p_sections) as section_element(value)),
      'items', (
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'sectionKey', item_element.value ->> 'sectionKey',
            'position', (item_element.value ->> 'position')::integer,
            'text', item_element.value ->> 'text',
            'origin', item_element.value ->> 'origin',
            'stableKey', item_element.value ->> 'stableKey',
            'pinned', (item_element.value ->> 'pinned')::boolean,
            'evidence', (
              select pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object(
                  'position', (evidence_element.value ->> 'position')::integer,
                  'kind', evidence_element.value ->> 'kind',
                  'contextItemId', evidence_element.value ->> 'contextItemId',
                  'segmentPosition', (evidence_element.value ->> 'segmentPosition')::integer,
                  'quote', evidence_element.value ->> 'quote',
                  'webUrl', evidence_element.value ->> 'webUrl',
                  'webTitle', evidence_element.value ->> 'webTitle',
                  'webPublisher', evidence_element.value ->> 'webPublisher',
                  'memberId', evidence_element.value ->> 'memberId')
                order by (evidence_element.value ->> 'position')::integer)
              from pg_catalog.jsonb_array_elements(item_element.value -> 'evidence')
                as evidence_element(value)))
          order by pg_catalog.array_position(section_keys, item_element.value ->> 'sectionKey'),
            (item_element.value ->> 'position')::integer)
        from pg_catalog.jsonb_array_elements(p_items) as item_element(value)))::text,
    'UTF8')), 'hex');

  if brain_row.id is null then
    -- A first publish names lock version 0. Any other value is stale, and creates no Brain.
    if p_expected_lock_version <> 0 then
      return pg_catalog.jsonb_build_object('outcome', 'stale', 'lockVersion', 0);
    end if;
    insert into app.context_brains (company_id, role_id, scope, created_at, updated_at)
    values (p_company_id, p_role_id, scope_name, now_at, now_at)
    on conflict on constraint context_brains_scope_key do nothing;
    select existing_brain.* into brain_row
    from app.context_brains as existing_brain
    where existing_brain.company_id = p_company_id
      and existing_brain.role_id is not distinct from p_role_id
    for update;
  end if;

  if brain_row.current_version_id is not null then
    select version_row.* into current_version
    from app.context_brain_versions as version_row
    where version_row.id = brain_row.current_version_id;
    -- Before the lock check, so a publish retried after its own commit finds nothing to do.
    if current_version.content_checksum = checksum_text then
      return pg_catalog.jsonb_build_object('outcome', 'unchanged', 'versionId', current_version.id,
        'versionNumber', current_version.version_number, 'lockVersion', brain_row.lock_version);
    end if;
  end if;
  if brain_row.lock_version <> p_expected_lock_version then
    return pg_catalog.jsonb_build_object('outcome', 'stale', 'lockVersion', brain_row.lock_version);
  end if;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1 into new_version_number
  from app.context_brain_versions as version_row
  where version_row.brain_id = brain_row.id;
  insert into app.context_brain_versions (
    id, brain_id, company_id, role_id, scope, version_number, source, ai_run_id, build_id,
    replaces_version_id, restored_from_version_id, created_by_member_id, seniority_band_json,
    content_checksum, item_count, created_at, correlation_id)
  values (
    new_version_id, brain_row.id, p_company_id, p_role_id, scope_name, new_version_number, p_source,
    p_ai_run_id, p_build_id, brain_row.current_version_id, p_restored_from_version_id,
    p_created_by_member_id, band, checksum_text, item_total, now_at, p_correlation_id);
  insert into app.context_brain_sections (version_id, company_id, scope, section_key, coverage)
  select new_version_id, p_company_id, scope_name, section_element.value ->> 'sectionKey',
    section_element.value ->> 'coverage'
  from pg_catalog.jsonb_array_elements(p_sections) as section_element(value);
  for item_record in
    select item_element.value as element
    from pg_catalog.jsonb_array_elements(p_items) as item_element(value)
  loop
    new_item_id := pg_catalog.gen_random_uuid();
    insert into app.context_brain_items (
      id, version_id, company_id, section_key, position, text, origin, stable_key, pinned)
    values (
      new_item_id, new_version_id, p_company_id, item_record.element ->> 'sectionKey',
      (item_record.element ->> 'position')::integer, item_record.element ->> 'text',
      item_record.element ->> 'origin', item_record.element ->> 'stableKey',
      (item_record.element ->> 'pinned')::boolean);
    insert into app.context_brain_item_evidence (
      item_id, company_id, position, kind, context_item_id, segment_position, quote, web_url,
      web_title, web_publisher, member_id)
    select new_item_id, p_company_id, (evidence_element.value ->> 'position')::integer,
      evidence_element.value ->> 'kind', (evidence_element.value ->> 'contextItemId')::uuid,
      (evidence_element.value ->> 'segmentPosition')::integer, evidence_element.value ->> 'quote',
      evidence_element.value ->> 'webUrl', evidence_element.value ->> 'webTitle',
      evidence_element.value ->> 'webPublisher', (evidence_element.value ->> 'memberId')::uuid
    from pg_catalog.jsonb_array_elements(item_record.element -> 'evidence')
      as evidence_element(value);
  end loop;

  new_lock_version := brain_row.lock_version + 1;
  update app.context_brains
  set current_version_id = new_version_id, lock_version = new_lock_version, updated_at = now_at
  where id = brain_row.id;
  return pg_catalog.jsonb_build_object('outcome', 'published', 'brainId', brain_row.id,
    'versionId', new_version_id, 'versionNumber', new_version_number, 'lockVersion', new_lock_version);
end
$function$;
comment on function private.store_context_brain_version(uuid, uuid, bigint, text, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb, uuid) is
  'Internal writer of every Brain version, granted to no role and called only by private.publish_context_brain_version and, later, the Member edit and rollback doors, which have already checked their actor. The scope is the Company, or the Role of that Company when p_role_id is set. Order: shape (invalid_request, nothing locked), a known build id (replayed), the scope (not_found, company_archived, role_archived; the scope row is locked for share), then the whole payload, then the Brain, then the checksum and the lock. The payload must list exactly the scope''s sections and its items as objects with exactly the keys sectionKey, position, text, origin, stableKey, pinned and evidence, positions 1 to n in each section, unique stable keys, and each evidence object with exactly the keys position, kind, contextItemId, segmentPosition, quote, webUrl, webTitle, webPublisher and memberId. Refusals are invalid_version with a reason and, for an item, itemIndex counted from 0: sections_incomplete, coverage_mismatch (covered exactly when the section has an item), item_invalid, refused_content (an email address, phone number or personal profile link in the text or a web title), evidence_missing (a composed item needs a context segment or web source and no Member statement, a Member item exactly one Member statement and nothing else, at most 10 rows), evidence_unresolved (the context item is not complete, of another Company, a Role item in a Company Brain or another Role''s item in a Role Brain, the segment is missing or redacted, the quote is not in normalized form or is not found in the normalized segment text, a web source on a Role Brain or with an unusable address, title or publisher, an unknown Member, a Member item in a composed version that the current version does not hold unchanged), band_invalid (a band on a Company Brain, of the wrong shape, or with seniority not covered) and restored_from_invalid (a rollback of a version that is not this Brain''s or is withdrawn). Cited context items are locked for share before the Brain is locked for update. A content checksum equal to the current version''s answers unchanged before the lock check, a different lock version answers stale, and a first publish names lock version 0. A refusal writes nothing, not even the Brain. Otherwise one version with the next number, its sections, items and evidence are written and the Brain''s pointer and lock_version move in the same transaction. Never raises for a refusal. Outcomes: published, unchanged, replayed, stale, not_found, company_archived, role_archived, invalid_version, invalid_request.';

create function private.publish_context_brain_version(
  p_company_id uuid, p_role_id uuid, p_expected_lock_version bigint, p_ai_run_id uuid,
  p_build_id uuid, p_seniority_band jsonb, p_sections jsonb, p_items jsonb, p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  if p_build_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  return private.store_context_brain_version(
    p_company_id, p_role_id, p_expected_lock_version, 'composed', p_ai_run_id, p_build_id, null,
    null, p_seniority_band, p_sections, p_items, p_correlation_id);
end
$function$;
comment on function private.publish_context_brain_version(uuid, uuid, bigint, uuid, uuid, jsonb, jsonb, jsonb, uuid) is
  'Worker door that publishes one composed Brain version of a Company, or of one of its Roles when p_role_id is set, and moves the Brain''s pointer to it in the same transaction: there is no approval. p_expected_lock_version is the Brain''s lock_version as the build read it (0 before the first version). p_build_id is required and recognised on a retry. The rules, the payload shape and the answers are those of private.store_context_brain_version, which this calls with source composed. A composed item with no valid evidence is refused, never written. Writes no audit row: the version is the record. Returns identifiers, numbers and a reason, never text. Outcomes: published, unchanged, replayed, stale, not_found, company_archived, role_archived, invalid_version, invalid_request. Worker only.';

create function private.load_context_brain(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  brain_row app.context_brains%rowtype;
  current_version app.context_brain_versions%rowtype;
  base_version_id uuid;
  new_keys jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.companies as company_row where company_row.id = p_company_id)
    or (p_role_id is not null and not exists (
      select 1 from app.roles as role_row
      where role_row.id = p_role_id and role_row.company_id = p_company_id)) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  select existing_brain.* into brain_row
  from app.context_brains as existing_brain
  where existing_brain.company_id = p_company_id
    and existing_brain.role_id is not distinct from p_role_id;
  if brain_row.id is null or brain_row.current_version_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_built');
  end if;
  select version_row.* into current_version
  from app.context_brain_versions as version_row
  where version_row.id = brain_row.current_version_id;

  select base_row.id into base_version_id
  from app.context_brain_versions as base_row
  where base_row.brain_id = brain_row.id
    and base_row.version_number < current_version.version_number
    and base_row.withdrawn_at is null
  order by base_row.version_number desc
  limit 1;
  if base_version_id is not null then
    select coalesce(pg_catalog.jsonb_agg(item_row.stable_key order by
      pg_catalog.array_position(private.context_brain_section_keys(brain_row.scope), item_row.section_key),
      item_row.position), '[]'::jsonb) into new_keys
    from app.context_brain_items as item_row
    where item_row.version_id = current_version.id
      and not exists (
        select 1 from app.context_brain_items as base_item
        where base_item.version_id = base_version_id and base_item.stable_key = item_row.stable_key);
  end if;

  return pg_catalog.jsonb_build_object(
    'outcome', 'found',
    'brain', pg_catalog.jsonb_build_object('id', brain_row.id, 'scope', brain_row.scope,
      'companyId', brain_row.company_id, 'roleId', brain_row.role_id,
      'lockVersion', brain_row.lock_version),
    'version', private.context_brain_version_document(current_version.id),
    'comparedWithVersionId', base_version_id,
    'newStableKeys', new_keys);
end
$function$;
comment on function private.load_context_brain(uuid, uuid, uuid, uuid) is
  'Active-Member door that reads the current Brain version of a Company, or of one of its Roles when p_role_id is set, for the screens. Any active Member may read any Company; an archived Company or Role is readable. Checks: the Member pair (actor_forbidden), a Company id (invalid_request), the Company and the Role of that Company (not_found). Answers not_built when there is no Brain or no current version, otherwise found with the Brain (id, scope, Company, Role, lockVersion), the version as private.context_brain_version_document returns it, comparedWithVersionId, and newStableKeys: the stable keys of the current version''s items that the newest earlier version that is not withdrawn does not hold, in section and position order. With no such version comparedWithVersionId is null and newStableKeys empty. Reads without locking, writes nothing, and the document carries item text, quotes and web titles for the caller only. Outcomes: found, not_built, not_found, invalid_request, actor_forbidden. Web only.';

create function private.list_context_brain_versions(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_role_id uuid,
  p_limit integer, p_before_version_number integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  brain_row app.context_brains%rowtype;
  listed jsonb;
  fetched_total integer;
begin
  if not exists (select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status) then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or p_limit is null or p_limit not between 1 and 50
    or (p_before_version_number is not null and p_before_version_number < 1) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.companies as company_row where company_row.id = p_company_id)
    or (p_role_id is not null and not exists (
      select 1 from app.roles as role_row
      where role_row.id = p_role_id and role_row.company_id = p_company_id)) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  select existing_brain.* into brain_row
  from app.context_brains as existing_brain
  where existing_brain.company_id = p_company_id
    and existing_brain.role_id is not distinct from p_role_id;
  if brain_row.id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_built');
  end if;

  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.jsonb_agg(page.version_json order by page.version_number desc)
      filter (where page.page_rank <= p_limit), '[]'::jsonb)
  into fetched_total, listed
  from (
    select version_row.version_number,
      pg_catalog.row_number() over (order by version_row.version_number desc) as page_rank,
      pg_catalog.jsonb_build_object(
        'id', version_row.id,
        'versionNumber', version_row.version_number,
        'source', version_row.source,
        'createdAt', version_row.created_at,
        'createdByMemberId', version_row.created_by_member_id,
        'aiRunId', version_row.ai_run_id,
        'buildId', version_row.build_id,
        'replacesVersionId', version_row.replaces_version_id,
        'restoredFromVersionId', version_row.restored_from_version_id,
        'withdrawn', version_row.withdrawn_at is not null,
        'current', version_row.id = brain_row.current_version_id,
        'itemCount', version_row.item_count,
        'coveredSectionCount', (
          select pg_catalog.count(*)::integer from app.context_brain_sections as section_row
          where section_row.version_id = version_row.id and section_row.coverage = 'covered')
      ) as version_json
    from app.context_brain_versions as version_row
    where version_row.brain_id = brain_row.id
      and (p_before_version_number is null or version_row.version_number < p_before_version_number)
    order by version_row.version_number desc
    limit p_limit + 1
  ) as page;

  return pg_catalog.jsonb_build_object('outcome', 'listed', 'versions', listed,
    'hasMore', fetched_total > p_limit);
end
$function$;
comment on function private.list_context_brain_versions(uuid, uuid, uuid, uuid, integer, integer) is
  'Active-Member door that lists the versions of a Company''s Brain, or of one of its Roles when p_role_id is set, newest first, including withdrawn ones. p_limit is 1 to 50 and p_before_version_number, when set, lists only older versions, so a caller pages by the last number it saw. Same checks as private.load_context_brain, and not_built when there is no Brain. Each entry holds the id, number, source, creation time, the Member, AI run and build ids, the replaced and restored-from versions, whether it is withdrawn or current, its item count and the number of covered sections, and hasMore says an older page exists. No text. Reads without locking and writes nothing. Outcomes: listed, not_built, not_found, invalid_request, actor_forbidden. Web only.';

create function private.load_context_brain_for_build(p_company_id uuid, p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  brain_row app.context_brains%rowtype;
begin
  if p_company_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.companies as company_row where company_row.id = p_company_id)
    or (p_role_id is not null and not exists (
      select 1 from app.roles as role_row
      where role_row.id = p_role_id and role_row.company_id = p_company_id)) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;

  select existing_brain.* into brain_row
  from app.context_brains as existing_brain
  where existing_brain.company_id = p_company_id
    and existing_brain.role_id is not distinct from p_role_id;
  if brain_row.id is null or brain_row.current_version_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_built',
      'lockVersion', coalesce(brain_row.lock_version, 0));
  end if;
  return pg_catalog.jsonb_build_object(
    'outcome', 'found',
    'brain', pg_catalog.jsonb_build_object('id', brain_row.id, 'scope', brain_row.scope,
      'companyId', brain_row.company_id, 'roleId', brain_row.role_id,
      'lockVersion', brain_row.lock_version),
    'version', private.context_brain_version_document(brain_row.current_version_id));
end
$function$;
comment on function private.load_context_brain_for_build(uuid, uuid) is
  'Worker door that reads the current Brain version of a Company, or of one of its Roles when p_role_id is set, for a build that composes the next one: the stable keys to carry over, the pinned and Member items, and the lock version to publish against. Answers invalid_request for no Company, not_found for an unknown Company or a Role of another Company, not_built with the lockVersion to publish against (0 when there is no Brain) when nothing is current, otherwise found with the Brain and the version document. Archived scopes are readable; the publish refuses them. Reads without locking and writes nothing; the document carries item text for the build only. Outcomes: found, not_built, not_found, invalid_request. Worker only.';

create function private.withdraw_context_brain_versions(p_version_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  now_at constant timestamptz := pg_catalog.statement_timestamp();
  brain_record record;
  fallback_version_id uuid;
  moved_total integer := 0;
  withdrawn_total integer := 0;
begin
  if p_version_ids is null or pg_catalog.cardinality(p_version_ids) = 0 then
    return pg_catalog.jsonb_build_object('withdrawnCount', 0, 'pointerMovedCount', 0);
  end if;
  for brain_record in
    select brain_row.id, brain_row.current_version_id
    from app.context_brains as brain_row
    where brain_row.id in (
      select version_row.brain_id from app.context_brain_versions as version_row
      where version_row.id = any (p_version_ids))
    order by brain_row.id
    for update
  loop
    if brain_record.current_version_id = any (p_version_ids) then
      select candidate.id into fallback_version_id
      from app.context_brain_versions as candidate
      where candidate.brain_id = brain_record.id
        and candidate.withdrawn_at is null
        and candidate.id <> all (p_version_ids)
      order by candidate.version_number desc
      limit 1;
      update app.context_brains
      set current_version_id = fallback_version_id, lock_version = lock_version + 1,
        updated_at = now_at
      where id = brain_record.id;
      moved_total := moved_total + 1;
    end if;
  end loop;
  update app.context_brain_versions
  set withdrawn_at = now_at
  where id = any (p_version_ids) and withdrawn_at is null;
  get diagnostics withdrawn_total = row_count;
  return pg_catalog.jsonb_build_object('withdrawnCount', withdrawn_total,
    'pointerMovedCount', moved_total);
end
$function$;
comment on function private.withdraw_context_brain_versions(uuid[]) is
  'Internal helper, granted to no role and called by the deletion door that removes quotes (MC-11). Locks the affected Brains for update in id order. A Brain whose current version is in the set first points at its newest version that is not in the set and not withdrawn, or at none, and its lock_version rises by one; then every version in the set that is not yet withdrawn gets withdrawn_at. Ids that name no version are ignored, and a null or empty set changes nothing. Returns withdrawnCount and pointerMovedCount, no text. Callers lock the context items they remove before calling it.';

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.context_brain_section_keys(text)',
    'private.normalize_context_quote_text(text)',
    'private.guard_context_brain()',
    'private.guard_context_brain_version()',
    'private.context_brain_version_document(uuid)',
    'private.store_context_brain_version(uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb,uuid)',
    'private.publish_context_brain_version(uuid,uuid,bigint,uuid,uuid,jsonb,jsonb,jsonb,uuid)',
    'private.load_context_brain(uuid,uuid,uuid,uuid)',
    'private.list_context_brain_versions(uuid,uuid,uuid,uuid,integer,integer)',
    'private.load_context_brain_for_build(uuid,uuid)',
    'private.withdraw_context_brain_versions(uuid[])'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.load_context_brain(uuid, uuid, uuid, uuid),
  private.list_context_brain_versions(uuid, uuid, uuid, uuid, integer, integer)
to provena_web;
grant execute on function
  private.publish_context_brain_version(uuid, uuid, bigint, uuid, uuid, jsonb, jsonb, jsonb, uuid),
  private.load_context_brain_for_build(uuid, uuid)
to provena_worker;

do $check$
begin
  if pg_catalog.to_regclass('app.context_brains') is null
    or pg_catalog.to_regclass('app.context_brain_versions') is null
    or pg_catalog.to_regclass('app.context_brain_sections') is null
    or pg_catalog.to_regclass('app.context_brain_items') is null
    or pg_catalog.to_regclass('app.context_brain_item_evidence') is null
    or pg_catalog.to_regprocedure('private.context_brain_section_keys(text)') is null
    or pg_catalog.to_regprocedure('private.normalize_context_quote_text(text)') is null
    or pg_catalog.to_regprocedure('private.guard_context_brain()') is null
    or pg_catalog.to_regprocedure('private.guard_context_brain_version()') is null
    or pg_catalog.to_regprocedure('private.context_brain_version_document(uuid)') is null
    or pg_catalog.to_regprocedure('private.store_context_brain_version(uuid,uuid,bigint,text,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb,uuid)') is null
    or pg_catalog.to_regprocedure('private.publish_context_brain_version(uuid,uuid,bigint,uuid,uuid,jsonb,jsonb,jsonb,uuid)') is null
    or pg_catalog.to_regprocedure('private.load_context_brain(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.list_context_brain_versions(uuid,uuid,uuid,uuid,integer,integer)') is null
    or pg_catalog.to_regprocedure('private.load_context_brain_for_build(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.withdraw_context_brain_versions(uuid[])') is null then
    raise exception 'context brain objects are missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130133846', '20261130074140', null);

reset search_path;
reset role;

commit;
