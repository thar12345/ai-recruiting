begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-641. Each Role keeps a list of companies the engine never searches: its own
-- Company, written when the engine is switched on, and any company a Member
-- excludes, from a listed row or by typing a name and a website. A company that
-- matches an active exclusion is never looked up, planned, searched or judged, and
-- its undecided candidates leave the review queue. The rule is read where money is
-- first spent and never stored on a target row, so lifting an exclusion needs no
-- undo and this list never writes PRO-640's `excluded` flag, which is a Member's
-- removal of one listed company.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_target_companies') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_searches') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycle_personas') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_results') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_settings') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regprocedure(
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.claim_autonomous_sourcing_cycle(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_target_lookup(uuid,uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.claim_autonomous_sourcing_persona_stage(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.claim_autonomous_sourcing_search_stage(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.plan_autonomous_sourcing_judgement_batches(uuid,integer,integer)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)')
      is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.not_send_autonomous_sourcing_search(uuid,text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_target_order(uuid)') is null
    or (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_searches_failure_reason_check')
      not like '%target_removed%' then
    raise exception 'An object the autonomous sourcing exclusions rely on is missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. How two companies are compared
-- ---------------------------------------------------------------------------

-- Both sides of every comparison go through these functions, so the rule agrees
-- with itself. `packages/domain/src/autonomous-sourcing/exclusion.ts` is the same
-- rule in TypeScript for the form, and the vectors in the pgTAP suite fail when
-- either differs.

-- `&` read as "and", NFKD with the combining marks of the five blocks dropped,
-- lower case, and every run of characters that are not letters or digits as one
-- space. The collation makes the character class Unicode aware whatever the
-- database locale is.
create function private.autonomous_sourcing_company_text_words(p_text text)
returns text[]
language sql
immutable
set search_path = ''
as $function$
  select coalesce(pg_catalog.string_to_array(pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.lower(
        pg_catalog.regexp_replace(
          pg_catalog.normalize(
            pg_catalog.replace(coalesce(p_text, ''), '&', ' and '), 'NFKD'),
          '[̀-ͯ᪰-᫿᷀-᷿⃐-⃿︠-︯]',
          '', 'g')
        collate pg_catalog."unicode"),
      '[^[:alnum:]]+', ' ', 'g')), ' '), array[]::text[]);
$function$;

-- The words of a company name: one leading "the" and the trailing legal words
-- dropped while a word remains. The legal words are the domain's list, kept equal
-- by scripts/database/autonomous-sourcing-exclusion-catalogue.test.ts.
create function private.autonomous_sourcing_company_name_key(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  legal_suffixes constant text[] := pg_catalog.string_to_array(
    $legal_suffixes$ag,co,company,corp,corporation,gmbh,group,holding,holdings,inc,incorporated,limited,llc,ltd,nv,plc,sa$legal_suffixes$,
    ',');
  words text[] := private.autonomous_sourcing_company_text_words(p_text);
begin
  if pg_catalog.cardinality(words) > 1 and words[1] = 'the' then
    words := words[2:pg_catalog.cardinality(words)];
  end if;
  while pg_catalog.cardinality(words) > 1
    and words[pg_catalog.cardinality(words)] = any (legal_suffixes) loop
    words := words[1:pg_catalog.cardinality(words) - 1];
  end loop;
  return pg_catalog.array_to_string(words, ' ');
end
$function$;

-- A website or hostname reduced to the bare host: no scheme, `www.`, port, path
-- or trailing dot. Null unless it is a dotted ASCII hostname (the rule of a
-- Company's primary domain). A value that is not one never fails a caller.
create function private.autonomous_sourcing_company_domain_key(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  host text;
begin
  if p_value is null or pg_catalog.char_length(p_value) > 2048 then
    return null;
  end if;
  host := pg_catalog.lower(pg_catalog.btrim(
    pg_catalog.normalize(p_value, 'NFKC'), E' \t\n\r\f\x0B'));
  host := pg_catalog.regexp_replace(host, '^https?://', '');
  host := pg_catalog.regexp_replace(host, '[/?#:].*$', '');
  host := pg_catalog.regexp_replace(host, '[.]$', '');
  host := pg_catalog.regexp_replace(host, '^www[.]', '');
  if host = '' or host like 'www.%' or host = 'localhost' or host like '%.localhost'
    or pg_catalog.char_length(host) > 253
    or host ~ '^[0-9]+([.][0-9]+){3}$'
    or host !~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:[.][a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$' then
    return null;
  end if;
  return host;
end
$function$;

-- Whether one exclusion covers one company. Any one of these holds:
-- 1. the exclusion was made from that listed row;
-- 2. both name the same provider company;
-- 3. the company's website is the excluded host or a subdomain of it ("acme.com"
--    covers "eu.acme.com", never the reverse);
-- 4. the excluded host is written in the text the company was read from;
-- 5. the name key has two characters or more and either the company's name equals
--    it or extends it by whole words ("Acme" covers "Acme Labs", never "Acmeco",
--    and "Acme Labs" does not cover "Acme"), or it is written as a run of whole
--    words in the text the company was read from.
-- The rule is broad and runs one way so that it refuses a company when unsure.
create function private.autonomous_sourcing_exclusion_matches(
  p_rule_target_company_id uuid,
  p_rule_provider_company_id text,
  p_rule_domain text,
  p_rule_name_key text,
  p_company_id uuid,
  p_company_provider_company_id text,
  p_company_domain text,
  p_company_name text,
  p_company_source_text text
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  company_domain text;
  company_key text;
begin
  if p_rule_target_company_id is not null and p_rule_target_company_id = p_company_id then
    return true;
  end if;
  if p_rule_provider_company_id is not null
    and p_rule_provider_company_id = p_company_provider_company_id then
    return true;
  end if;
  if p_rule_domain is not null then
    company_domain := private.autonomous_sourcing_company_domain_key(p_company_domain);
    if company_domain is not null and (company_domain = p_rule_domain
      or pg_catalog.right(company_domain, pg_catalog.char_length(p_rule_domain) + 1)
        = '.' || p_rule_domain) then
      return true;
    end if;
    if p_company_source_text is not null
      and pg_catalog.lower(
        pg_catalog.normalize(p_company_source_text, 'NFKC') collate pg_catalog."unicode")
        ~ ('(^|[^a-z0-9-])' || pg_catalog.replace(p_rule_domain, '.', '\.')
          || '($|[^a-z0-9.-]|\.($|[^a-z0-9]))') then
      return true;
    end if;
  end if;
  if pg_catalog.char_length(p_rule_name_key) < 2 then
    return false;
  end if;
  company_key := private.autonomous_sourcing_company_name_key(p_company_name);
  if company_key = p_rule_name_key
    or pg_catalog.left(company_key, pg_catalog.char_length(p_rule_name_key) + 1)
      = p_rule_name_key || ' ' then
    return true;
  end if;
  return p_company_source_text is not null
    and pg_catalog.strpos(
      ' ' || pg_catalog.array_to_string(
        private.autonomous_sourcing_company_text_words(p_company_source_text), ' ') || ' ',
      ' ' || p_rule_name_key || ' ') > 0;
end
$function$;

comment on function private.autonomous_sourcing_company_text_words(text) is
  'PRO-641. The words of a text: & as and, NFKD with combining marks dropped, lower case, runs of other characters as one space. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_company_name_key(text) is
  'PRO-641. The words of a company name with one leading the and the trailing legal words dropped while a word remains, joined by spaces; may be empty. The same key as companyNameKey in the domain package. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_company_domain_key(text) is
  'PRO-641. A website or hostname reduced to the bare dotted ASCII host (no scheme, www., port, path or trailing dot), or null. Never raises. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_exclusion_matches(
  uuid, text, text, text, uuid, text, text, text, text) is
  'PRO-641. Whether one exclusion covers one company: the row it was made from, the same provider company, the excluded host or a subdomain of it, the host written in the company''s source text, or a name key of two characters or more that the company''s name equals or extends by whole words, or that is written as whole words in the source text. One-directional and broad on purpose. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 2. The exclusions
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_exclusions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  kind text not null,
  origin text not null,
  display_name text not null,
  name_key text not null,
  domain text,
  provider text,
  provider_company_id text,
  target_company_id uuid,
  note text,
  created_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lifted_at timestamptz,
  lifted_by_member_id uuid,
  lock_version bigint not null default 0,
  constraint autonomous_sourcing_exclusions_pkey primary key (id),
  constraint autonomous_sourcing_exclusions_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_exclusions_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict,
  constraint autonomous_sourcing_exclusions_created_by_fkey
    foreign key (created_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_exclusions_lifted_by_fkey
    foreign key (lifted_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_exclusions_kind_check check (
    kind in (
      'client_self', 'client_affiliate', 'member_added', 'role_brain_anti_pattern')),
  constraint autonomous_sourcing_exclusions_origin_check check (
    origin in ('system', 'agent', 'member')),
  constraint autonomous_sourcing_exclusions_name_check check (
    pg_catalog.char_length(pg_catalog.btrim(display_name)) between 1 and 300
    and pg_catalog.char_length(display_name) <= 300),
  constraint autonomous_sourcing_exclusions_name_key_check check (
    name_key = private.autonomous_sourcing_company_name_key(display_name)),
  constraint autonomous_sourcing_exclusions_domain_check check (
    domain is null or domain = private.autonomous_sourcing_company_domain_key(domain)),
  constraint autonomous_sourcing_exclusions_provider_check check (
    (provider is null) = (provider_company_id is null)
    and (provider is null or provider = 'exa')
    and (provider_company_id is null
      or pg_catalog.char_length(provider_company_id) between 1 and 64)),
  constraint autonomous_sourcing_exclusions_note_check check (
    note is null or (note = pg_catalog.btrim(note)
      and pg_catalog.char_length(note) between 1 and 500)),
  constraint autonomous_sourcing_exclusions_member_check check (
    (origin = 'member') = (created_by_member_id is not null)),
  constraint autonomous_sourcing_exclusions_client_self_check check (
    kind <> 'client_self' or origin = 'system'),
  constraint autonomous_sourcing_exclusions_member_added_check check (
    kind <> 'member_added' or origin = 'member'),
  constraint autonomous_sourcing_exclusions_affiliate_check check (
    kind <> 'client_affiliate' or origin = 'agent'),
  constraint autonomous_sourcing_exclusions_lifted_check check (
    (lifted_at is null) = (lifted_by_member_id is null)),
  constraint autonomous_sourcing_exclusions_client_kept_check check (
    kind <> 'client_self' or lifted_at is null),
  constraint autonomous_sourcing_exclusions_lock_version_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_exclusions is
  'PRO-641. A company the engine never searches for one Role. client_self is the Role''s own Company, written when the engine is switched on and never lifted; member_added is one a Member excluded; client_affiliate and role_brain_anti_pattern are reserved for later writers. The rule is read where money is first spent (cycle claim, begin-lookup, persona plan, search plan, judgement plan, review queue) and is never stored on a target row, so a lifted exclusion needs no undo. Separate from the target flag `excluded`, which is a Member removing one listed company. Company text only, no personal data. Written through security definer doors only.';
comment on column app.autonomous_sourcing_exclusions.name_key is
  'PRO-641. private.autonomous_sourcing_company_name_key of display_name, kept equal by a check. May be empty when the name has no letter or digit; a key under two characters never matches by name.';
comment on column app.autonomous_sourcing_exclusions.domain is
  'PRO-641. The excluded host as private.autonomous_sourcing_company_domain_key writes it, or null. It covers the host and its subdomains.';
comment on column app.autonomous_sourcing_exclusions.target_company_id is
  'PRO-641. The listed row the exclusion was made from, when it was. A typed exclusion has none.';
comment on column app.autonomous_sourcing_exclusions.lifted_at is
  'PRO-641. When a Member stopped excluding the company; set exactly when lifted_by_member_id is. A lifted exclusion stays as history and is never enforced.';

create unique index autonomous_sourcing_exclusions_client_self_key
  on app.autonomous_sourcing_exclusions (role_id) where kind = 'client_self';
create unique index autonomous_sourcing_exclusions_active_name_key
  on app.autonomous_sourcing_exclusions (role_id, name_key)
  where lifted_at is null and kind <> 'client_self' and name_key <> '';
create unique index autonomous_sourcing_exclusions_active_domain_key
  on app.autonomous_sourcing_exclusions (role_id, domain)
  where lifted_at is null and kind <> 'client_self' and domain is not null;
create index autonomous_sourcing_exclusions_role_active_idx
  on app.autonomous_sourcing_exclusions (role_id) where lifted_at is null;

do $tables$
declare
  table_name text;
begin
  foreach table_name in array array['autonomous_sourcing_exclusions'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name);
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name);
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name);
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name);
  end loop;
end
$tables$;

-- ---------------------------------------------------------------------------
-- 3. Which companies an exclusion covers
-- ---------------------------------------------------------------------------

-- The first active exclusion that covers each of a Role's target companies, the
-- client's own first, then the oldest. The screen, the order and the planners read
-- this, so they cannot disagree.
create function private.autonomous_sourcing_target_exclusions(p_role_id uuid)
returns table (target_company_id uuid, exclusion_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select distinct on (target_row.id) target_row.id, exclusion_row.id
  from app.autonomous_sourcing_target_companies as target_row
  join app.autonomous_sourcing_exclusions as exclusion_row
    on exclusion_row.role_id = target_row.role_id and exclusion_row.lifted_at is null
  where target_row.role_id = p_role_id
    and private.autonomous_sourcing_exclusion_matches(
      exclusion_row.target_company_id, exclusion_row.provider_company_id,
      exclusion_row.domain, exclusion_row.name_key, target_row.id,
      target_row.provider_company_id, target_row.domain, target_row.name,
      target_row.source_text)
  order by target_row.id, (exclusion_row.kind = 'client_self') desc,
    exclusion_row.created_at, exclusion_row.id;
$function$;

-- One company's answer, for a door that decides about it alone.
create function private.autonomous_sourcing_target_is_excluded(
  p_role_id uuid, p_target_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from app.autonomous_sourcing_target_companies as target_row
    join app.autonomous_sourcing_exclusions as exclusion_row
      on exclusion_row.role_id = target_row.role_id and exclusion_row.lifted_at is null
    where target_row.id = p_target_company_id and target_row.role_id = p_role_id
      and private.autonomous_sourcing_exclusion_matches(
        exclusion_row.target_company_id, exclusion_row.provider_company_id,
        exclusion_row.domain, exclusion_row.name_key, target_row.id,
        target_row.provider_company_id, target_row.domain, target_row.name,
        target_row.source_text));
$function$;

-- The companies the Companies screen lists: the same scope as the target list
-- read, a Role Brain item only for the cycle that read it.
create function private.autonomous_sourcing_listed_target_ids(p_role_id uuid)
returns table (target_company_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select target_row.id
  from app.autonomous_sourcing_target_companies as target_row
  join lateral (
    select cycle_row.role_brain_version_id
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.role_id = p_role_id
    order by cycle_row.cycle_number desc
    limit 1
  ) as latest on true
  where target_row.role_id = p_role_id
    and (target_row.source_group <> 'mentioned'
      or target_row.mentioned_in_role_brain_version_id = latest.role_brain_version_id);
$function$;

comment on function private.autonomous_sourcing_target_exclusions(uuid) is
  'PRO-641. The first active exclusion that covers each of a Role''s target companies, the client''s own first, then the oldest. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_target_is_excluded(uuid, uuid) is
  'PRO-641. Whether an active exclusion of the Role covers one target company. False for a company that is not the Role''s. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_listed_target_ids(uuid) is
  'PRO-641. The ids of the target companies the Companies screen lists for a Role: every non-mentioned company and the mentioned ones of the latest cycle''s Role Brain version. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 4. The client company is excluded when the engine is switched on
-- ---------------------------------------------------------------------------

-- Writes the Role's own Company as the client_self exclusion from its name and
-- primary domain, with no provider call. It inserts the row, or updates it when
-- the Company's name or domain changed since, and writes one audit row only then.
-- A primary domain that is not a hostname gives no domain and never fails the
-- caller. The caller holds the Role and the Company.
create function private.record_autonomous_sourcing_client_exclusion(
  p_role_id uuid,
  p_company_id uuid,
  p_actor_member_id uuid,
  p_request_id uuid,
  p_correlation_id uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  company_record app.companies%rowtype;
  exclusion_record app.autonomous_sourcing_exclusions%rowtype;
  next_name text;
  next_domain text;
  written_time timestamptz := pg_catalog.transaction_timestamp();
  written_id uuid;
  written_lock bigint;
begin
  select company_row.* into strict company_record
  from app.companies as company_row
  where company_row.id = p_company_id;
  next_name := pg_catalog.left(pg_catalog.btrim(company_record.name), 300);
  next_domain := private.autonomous_sourcing_company_domain_key(
    company_record.primary_domain::text);

  select exclusion_row.* into exclusion_record
  from app.autonomous_sourcing_exclusions as exclusion_row
  where exclusion_row.role_id = p_role_id and exclusion_row.kind = 'client_self'
  for update;

  if exclusion_record.id is null then
    insert into app.autonomous_sourcing_exclusions (
      role_id, kind, origin, display_name, name_key, domain, created_at, updated_at
    ) values (
      p_role_id, 'client_self', 'system', next_name,
      private.autonomous_sourcing_company_name_key(next_name), next_domain,
      written_time, written_time
    )
    returning id, lock_version into written_id, written_lock;
  elsif exclusion_record.display_name is distinct from next_name
    or exclusion_record.domain is distinct from next_domain then
    update app.autonomous_sourcing_exclusions as exclusion_row set
      display_name = next_name,
      name_key = private.autonomous_sourcing_company_name_key(next_name),
      domain = next_domain,
      lock_version = exclusion_row.lock_version + 1,
      updated_at = written_time
    where exclusion_row.id = exclusion_record.id
    returning exclusion_row.id, exclusion_row.lock_version into written_id, written_lock;
  else
    return exclusion_record.id;
  end if;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.exclusion_added', 'autonomous_sourcing_exclusion', written_id,
    case when p_actor_member_id is null
      then 'system'::app.actor_kind else 'member'::app.actor_kind end,
    p_actor_member_id, p_request_id, p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'exclusionId', written_id,
      'kind', 'client_self',
      'lockVersion', written_lock),
    written_time
  );
  return written_id;
end
$function$;

comment on function private.record_autonomous_sourcing_client_exclusion(
  uuid, uuid, uuid, uuid, uuid) is
  'PRO-641. Writes the Role''s own Company as its client_self exclusion from the Company''s name and primary domain, or refreshes it when either changed, with one audit row of identifiers only. Makes no provider call. The caller holds the Role and the Company. Helper, granted to no runtime.';

-- Every Role that already has a settings row gets its client row.
do $backfill$
declare
  settings_role record;
begin
  for settings_role in
    select setting_row.role_id, role_row.company_id
    from app.autonomous_sourcing_settings as setting_row
    join app.roles as role_row on role_row.id = setting_row.role_id
    order by setting_row.role_id
  loop
    perform private.record_autonomous_sourcing_client_exclusion(
      settings_role.role_id, settings_role.company_id, null, null, null);
  end loop;
  if exists (
    select 1 from app.autonomous_sourcing_settings as setting_row
    where not exists (
      select 1 from app.autonomous_sourcing_exclusions as exclusion_row
      where exclusion_row.role_id = setting_row.role_id
        and exclusion_row.kind = 'client_self')
  ) then
    raise exception 'A Role with autonomous sourcing settings has no client exclusion.';
  end if;
end
$backfill$;

-- ---------------------------------------------------------------------------
-- 5. A search an exclusion settled
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_searches
  drop constraint autonomous_sourcing_searches_failure_reason_check,
  add constraint autonomous_sourcing_searches_failure_reason_check check (
    failure_reason is null or failure_reason in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'search_interrupted', 'search_outcome_unknown', 'results_not_stored',
      'query_refused', 'cycle_cap_reached', 'monthly_cap_reached', 'not_enabled',
      'role_inactive', 'not_reached', 'configuration_unavailable',
      'target_removed', 'company_excluded'));

comment on column app.autonomous_sourcing_searches.failure_reason is
  'PRO-634, PRO-640, PRO-641. A closed reason code: the provider error that failed or refused the search, search_interrupted or search_outcome_unknown for an ambiguous one, results_not_stored or configuration_unavailable for a failed one, query_refused, cycle_cap_reached, monthly_cap_reached, not_enabled or role_inactive for one refused before any call, not_reached for one the cycle ended before, target_removed for a planned one a Member''s removal of its company settled before any call, and company_excluded for a planned one a Member''s exclusion of its company settled before any call. Null for planned, dispatched and persisted searches.';

-- ---------------------------------------------------------------------------
-- 6. The order: excluded companies last
-- ---------------------------------------------------------------------------

-- Same signature and result shape as before. A company the Member removed and a
-- company an exclusion covers sort after every other; the rest is as PRO-640 left
-- it. The planner filters this order and the screen shows all of it.
create or replace function private.autonomous_sourcing_target_order(p_role_id uuid)
returns table (target_company_id uuid, list_position bigint)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    ranked.target_id,
    pg_catalog.row_number() over (
      order by (ranked.excluded or ranked.ruled), ranked.pinned_at nulls last,
        ranked.group_rank nulls last, ranked.source_ordinal nulls last,
        ranked.target_id)
  from (
    select
      target_row.id as target_id,
      target_row.excluded as excluded,
      (ruled.exclusion_id is not null) as ruled,
      target_row.pinned_at as pinned_at,
      best.group_rank as group_rank,
      best.source_ordinal as source_ordinal
    from app.autonomous_sourcing_target_companies as target_row
    left join lateral (
      select
        private.autonomous_sourcing_target_group_rank(source_row.source_group) as group_rank,
        source_row.ordinal as source_ordinal
      from app.autonomous_sourcing_target_company_sources as source_row
      where source_row.target_company_id = target_row.id
      order by group_rank, source_ordinal
      limit 1
    ) as best on true
    left join private.autonomous_sourcing_target_exclusions(p_role_id) as ruled
      on ruled.target_company_id = target_row.id
    where target_row.role_id = p_role_id
  ) as ranked;
$function$;

comment on function private.autonomous_sourcing_target_order(uuid) is
  'PRO-639, PRO-640, PRO-641. The one order of a Role''s target companies: pinned ones first by when they were pinned, then by best group, position in the group and id, with removed companies and companies an exclusion covers last. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 7. Where an exclusion is enforced
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a
-- replaced body that differs refuses the migration instead of silently skipping
-- an enforcement point. The signatures, result shapes and outcome sets stay as
-- they were, so a deployed worker or web build reads them the same way.
do $patch$
declare
  patches text[][] := array[
    -- Switching on writes the client company's exclusion, before the audit row.
    array[
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$  returning setting_row.lock_version into next_lock;
$old$,
      $new$  returning setting_row.lock_version into next_lock;

  -- The Role's own Company is never searched. This reads the Company already
  -- held above and calls no provider.
  if p_enabled then
    perform private.record_autonomous_sourcing_client_exclusion(
      p_role_id, company_record.id, p_actor_member_id, p_idempotency_key,
      p_correlation_id);
  end if;
$new$
    ],
    -- A company an exclusion covers is not looked up.
    array[
      'private.claim_autonomous_sourcing_cycle(uuid)',
      $old$    and target_row.status = 'pending_lookup'
    and not target_row.excluded
    and not exists ($old$,
      $new$    and target_row.status = 'pending_lookup'
    and not target_row.excluded
    and not private.autonomous_sourcing_target_is_excluded(
      cycle_record.role_id, target_row.id)
    and not exists ($new$
    ],
    -- The same refusal where a lookup is paid for: the claim only hands a queue
    -- to the worker, and a company can be excluded between the two.
    array[
      'private.begin_autonomous_sourcing_target_lookup(uuid,uuid,uuid,text)',
      $old$  if target_record.status <> 'pending_lookup' or exists ($old$,
      $new$  if private.autonomous_sourcing_target_is_excluded(
    cycle_record.role_id, target_record.id) then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;

  if target_record.status <> 'pending_lookup' or exists ($new$
    ],
    -- A company an exclusion covers uses no persona slot.
    array[
      'private.claim_autonomous_sourcing_persona_stage(uuid)',
      $old$        and target_row.status = 'queued'
        and not target_row.excluded
$old$,
      $new$        and target_row.status = 'queued'
        and not target_row.excluded
        and not private.autonomous_sourcing_target_is_excluded(
          cycle_record.role_id, target_row.id)
$new$
    ],
    -- A ready persona of a company excluded since gets no search.
    array[
      'private.claim_autonomous_sourcing_search_stage(uuid)',
      $old$      and target_row.status = 'queued'
      and not target_row.excluded
    order by persona_row.rank, persona_row.id$old$,
      $new$      and target_row.status = 'queued'
      and not target_row.excluded
      and not private.autonomous_sourcing_target_is_excluded(
        cycle_record.role_id, target_row.id)
    order by persona_row.rank, persona_row.id$new$
    ],
    -- Results of an excluded company wait unjudged: a batch is made once per
    -- cycle, and a cycle's completion counts only the results in its batches.
    array[
      'private.plan_autonomous_sourcing_judgement_batches(uuid,integer,integer)',
      $old$        and result_row.status in ('awaiting_judgement', 'not_judged')
$old$,
      $new$        and result_row.status in ('awaiting_judgement', 'not_judged')
        and not exists (
          select 1
          from private.autonomous_sourcing_target_exclusions(cycle_record.role_id)
            as ruled
          where ruled.target_company_id = result_row.target_company_id)
$new$
    ],
    -- An undecided candidate of an excluded company leaves the queue.
    array[
      'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)',
      $old$      and private.autonomous_sourcing_result_reviewable(result_row.status)
  ),$old$,
      $new$      and private.autonomous_sourcing_result_reviewable(result_row.status)
      and not exists (
        select 1
        from private.autonomous_sourcing_target_exclusions(p_role_id) as ruled
        where ruled.target_company_id = result_row.target_company_id)
  ),$new$
    ],
    -- A rejected one of an excluded company cannot be approved from its card.
    array[
      'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)',
      $old$        and result_row.status = 'rejected'
$old$,
      $new$        and result_row.status = 'rejected'
        and not private.autonomous_sourcing_target_is_excluded(
          p_role_id, result_row.target_company_id)
$new$
    ],
    -- First approval and re-approval alike, before any candidacy is written.
    array[
      'private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)',
      $old$      else result_record.status = 'rejected' end) then$old$,
      $new$      else result_record.status = 'rejected' end)
    or private.autonomous_sourcing_target_is_excluded(
      p_role_id, result_record.target_company_id) then$new$
    ],
    -- An undecided result of an excluded company is not read; a decided one is.
    array[
      'private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)',
      $old$      or result_row.status in ('approved', 'rejected'));$old$,
      $new$      or result_row.status in ('approved', 'rejected'))
    and (result_row.status in ('approved', 'rejected')
      or not private.autonomous_sourcing_target_is_excluded(
        p_role_id, result_row.target_company_id));$new$
    ],
    array[
      'private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)',
      $old$  if not private.autonomous_sourcing_result_reviewable(result_record.status) then$old$,
      $new$  if not private.autonomous_sourcing_result_reviewable(result_record.status)
    or private.autonomous_sourcing_target_is_excluded(
      p_role_id, result_record.target_company_id) then$new$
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
    definition := pg_catalog.replace(definition, marker, patches[patch_index][3]);
    execute definition;
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 8. The Exclusions section and the three web doors
-- ---------------------------------------------------------------------------

-- A read of the Role's active exclusions and which listed company the first
-- covering one is, so the screen marks each row. It writes nothing.
create function private.load_autonomous_sourcing_exclusions(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  exclusions_json jsonb,
  matches_json jsonb,
  truncated boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  shown_limit constant integer := 200;
  listed_exclusions jsonb := '[]'::jsonb;
  listed_matches jsonb := '[]'::jsonb;
  listed_total bigint := 0;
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

  if not exists (
    select 1 from app.roles as role_row where role_row.id = p_role_id
  ) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb, null::boolean;
    return;
  end if;

  select
    coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'exclusionId', active.id,
        'kind', active.kind,
        'origin', active.origin,
        'displayName', active.display_name,
        'domain', active.domain,
        'note', active.note,
        'createdAt', active.created_at,
        'createdByName', coalesce(member_row.display_name, member_row.email::text),
        'lockVersion', active.lock_version,
        'liftable', active.kind <> 'client_self',
        'matchedCount', (
          select pg_catalog.count(*)
          from app.autonomous_sourcing_target_companies as target_row
          where target_row.role_id = p_role_id
            and target_row.id in (
              select listed.target_company_id
              from private.autonomous_sourcing_listed_target_ids(p_role_id) as listed)
            and private.autonomous_sourcing_exclusion_matches(
              active.target_company_id, active.provider_company_id, active.domain,
              active.name_key, target_row.id, target_row.provider_company_id,
              target_row.domain, target_row.name, target_row.source_text)))
      order by active.list_position) filter (where active.list_position <= shown_limit),
      '[]'::jsonb),
    pg_catalog.count(*)
  into listed_exclusions, listed_total
  from (
    select exclusion_row.*,
      pg_catalog.row_number() over (
        order by (exclusion_row.kind = 'client_self') desc, exclusion_row.created_at desc,
          exclusion_row.id) as list_position
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = p_role_id and exclusion_row.lifted_at is null
  ) as active
  left join app.members as member_row on member_row.id = active.created_by_member_id;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'targetCompanyId', ruled.target_company_id,
      'exclusionId', ruled.exclusion_id)
    order by ruled.target_company_id), '[]'::jsonb)
  into listed_matches
  from private.autonomous_sourcing_target_exclusions(p_role_id) as ruled
  where ruled.target_company_id in (
    select listed.target_company_id
    from private.autonomous_sourcing_listed_target_ids(p_role_id) as listed);

  return query select 'loaded'::text, listed_exclusions, listed_matches,
    listed_total > shown_limit;
end
$function$;

-- Excludes a company, from a listed row or by a typed name and an optional
-- website. Lock order is the worker's: the Role's open cycle, then the cycle's
-- pending personas, then its planned searches. The Role is never locked, because
-- the dispatch door takes the cycle first and the Role later, and the exclusion's
-- foreign key only takes a key-share lock on it. A planned search is settled under
-- its own row lock, so the worker either marked it dispatched first, and it is
-- left alone, or finds it settled and moves on.
create function private.add_autonomous_sourcing_exclusion(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_target_company_id uuid,
  p_display_name text,
  p_domain text,
  p_note text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  exclusion_id uuid,
  lock_version bigint,
  matched_count integer,
  cancelled_search_count integer,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target_record app.autonomous_sourcing_target_companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  name_value text;
  note_value text;
  next_name text;
  next_key text;
  next_domain text;
  next_provider text;
  next_provider_company_id text;
  next_target_id uuid;
  existing_id uuid;
  existing_lock bigint;
  written_time timestamptz := pg_catalog.transaction_timestamp();
  new_id uuid;
  new_lock bigint;
  matched_ids uuid[];
  matched_listed integer;
  persona_ids uuid[] := '{}'::uuid[];
  cancelled_ids uuid[] := '{}'::uuid[];
  planned_search_id uuid;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint,
      null::integer, null::integer, false;
    return;
  end if;

  name_value := pg_catalog.btrim(p_display_name);
  note_value := nullif(pg_catalog.btrim(p_note), '');
  if p_role_id is null or p_idempotency_key is null or p_correlation_id is null
    or (p_target_company_id is null) = (p_display_name is null)
    or (p_display_name is not null
      and pg_catalog.char_length(name_value) not between 1 and 300)
    or (p_domain is not null and (p_target_company_id is not null
      or p_domain is distinct from private.autonomous_sourcing_company_domain_key(p_domain)))
    or pg_catalog.char_length(note_value) > 500 then
    return query select 'invalid_request'::text, null::uuid, null::bigint,
      null::integer, null::integer, false;
    return;
  end if;

  if not exists (
    select 1 from app.roles as role_row where role_row.id = p_role_id
  ) then
    return query select 'role_not_found'::text, null::uuid, null::bigint,
      null::integer, null::integer, false;
    return;
  end if;

  perform 1 from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id
    and cycle_row.status not in ('completed', 'failed')
  order by cycle_row.id
  for update;

  if p_target_company_id is not null then
    select target_row.* into target_record
    from app.autonomous_sourcing_target_companies as target_row
    where target_row.id = p_target_company_id and target_row.role_id = p_role_id;
    if target_record.id is null then
      return query select 'not_found'::text, null::uuid, null::bigint,
        null::integer, null::integer, false;
      return;
    end if;
    next_name := pg_catalog.left(pg_catalog.btrim(target_record.name), 300);
    next_domain := private.autonomous_sourcing_company_domain_key(target_record.domain);
    next_provider := case when target_record.provider_company_id is not null
      then target_record.provider end;
    next_provider_company_id := target_record.provider_company_id;
    next_target_id := target_record.id;
  else
    next_name := name_value;
    next_domain := p_domain;
  end if;
  next_key := private.autonomous_sourcing_company_name_key(next_name);

  request_scope := 'autonomous_sourcing.exclusions:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'add_autonomous_sourcing_exclusion',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'targetCompanyId', p_target_company_id,
      'displayName', name_value,
      'domain', p_domain,
      'note', note_value)::text,
    'UTF8'), 'sha256'), 'hex');

  -- A repeat of a finished request answers before any check of the list as it is
  -- now, so a retry reports what its first attempt did.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_exclusion' then
      return query select 'idempotency_conflict'::text, null::uuid, null::bigint,
        null::integer, null::integer, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      (idempotency_record.response_json ->> 'matchedCount')::integer,
      (idempotency_record.response_json ->> 'cancelledSearchCount')::integer,
      true;
    return;
  end if;

  -- A name with no letter or digit, and no website, row or provider company to go
  -- by, would never match anything.
  if p_target_company_id is null
    and pg_catalog.char_length(next_key) < 2 and next_domain is null then
    return query select 'name_invalid'::text, null::uuid, null::bigint,
      null::integer, null::integer, false;
    return;
  end if;

  -- The company, or its name or website, is already covered. A row that an
  -- exclusion with another name already covers counts as covered too.
  select exclusion_row.id, exclusion_row.lock_version
  into existing_id, existing_lock
  from app.autonomous_sourcing_exclusions as exclusion_row
  where exclusion_row.role_id = p_role_id and exclusion_row.lifted_at is null
    and (
      (exclusion_row.name_key <> '' and exclusion_row.name_key = next_key)
      or (next_domain is not null and exclusion_row.domain = next_domain)
      or exclusion_row.id in (
        select ruled.exclusion_id
        from private.autonomous_sourcing_target_exclusions(p_role_id) as ruled
        where ruled.target_company_id = p_target_company_id))
  order by (exclusion_row.kind = 'client_self') desc, exclusion_row.created_at,
    exclusion_row.id
  limit 1;
  if existing_id is not null then
    return query select 'already_excluded'::text, existing_id, existing_lock,
      0, 0, false;
    return;
  end if;

  begin
    insert into app.autonomous_sourcing_exclusions as exclusion_row (
      role_id, kind, origin, display_name, name_key, domain, provider,
      provider_company_id, target_company_id, note, created_by_member_id,
      created_at, updated_at
    ) values (
      p_role_id, 'member_added', 'member', next_name, next_key, next_domain,
      next_provider, next_provider_company_id, next_target_id, note_value,
      p_actor_member_id, written_time, written_time
    )
    returning exclusion_row.id, exclusion_row.lock_version into new_id, new_lock;
  exception when unique_violation then
    -- Another Member excluded the same name or website at the same moment.
    select exclusion_row.id, exclusion_row.lock_version
    into existing_id, existing_lock
    from app.autonomous_sourcing_exclusions as exclusion_row
    where exclusion_row.role_id = p_role_id and exclusion_row.lifted_at is null
      and ((exclusion_row.name_key <> '' and exclusion_row.name_key = next_key)
        or (next_domain is not null and exclusion_row.domain = next_domain))
    order by exclusion_row.created_at, exclusion_row.id
    limit 1;
    return query select 'already_excluded'::text, existing_id, existing_lock,
      0, 0, false;
    return;
  end;

  select coalesce(pg_catalog.array_agg(target_row.id order by target_row.id),
    '{}'::uuid[])
  into matched_ids
  from app.autonomous_sourcing_target_companies as target_row
  where target_row.role_id = p_role_id
    and private.autonomous_sourcing_exclusion_matches(
      next_target_id, next_provider_company_id, next_domain, next_key,
      target_row.id, target_row.provider_company_id, target_row.domain,
      target_row.name, target_row.source_text);
  select (pg_catalog.count(*))::integer into matched_listed
  from pg_catalog.unnest(matched_ids) as matched(target_id)
  where matched.target_id in (
    select listed.target_company_id
    from private.autonomous_sourcing_listed_target_ids(p_role_id) as listed);

  -- A persona not yet drafted is settled as not reached, a status the web decoders
  -- already read. One being drafted has been paid for and is left alone.
  with locked as (
    select persona_row.id
    from app.autonomous_sourcing_cycle_personas as persona_row
    where persona_row.target_company_id = any (matched_ids)
      and persona_row.status = 'pending'
      and persona_row.cycle_id in (
        select cycle_row.id from app.autonomous_sourcing_cycles as cycle_row
        where cycle_row.role_id = p_role_id
          and cycle_row.status not in ('completed', 'failed'))
    order by persona_row.id
    for update
  ), settled as (
    update app.autonomous_sourcing_cycle_personas as persona_row set
      status = 'not_reached',
      settled_at = written_time,
      updated_at = written_time
    from locked
    where persona_row.id = locked.id
    returning persona_row.id
  )
  select coalesce(pg_catalog.array_agg(settled.id order by settled.id), '{}'::uuid[])
  into persona_ids
  from settled;

  -- Only a search that has not been sent. One that was dispatched, or ended after
  -- a call, has been paid for and stays as it is.
  for planned_search_id in
    select search_row.id
    from app.autonomous_sourcing_searches as search_row
    where search_row.target_company_id = any (matched_ids)
      and search_row.status = 'planned'
    order by search_row.id
    for update
  loop
    perform private.not_send_autonomous_sourcing_search(
      planned_search_id, 'company_excluded');
    cancelled_ids := cancelled_ids || planned_search_id;
  end loop;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.exclusion_added', 'autonomous_sourcing_exclusion', new_id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'exclusionId', new_id,
      'kind', 'member_added',
      'targetCompanyId', next_target_id,
      'matchedTargetIds', pg_catalog.to_jsonb(matched_ids),
      'cancelledSearchIds', pg_catalog.to_jsonb(cancelled_ids),
      'notReachedPersonaIds', pg_catalog.to_jsonb(persona_ids)),
    written_time
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_exclusion', new_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'excluded',
      'lockVersion', new_lock,
      'matchedCount', matched_listed,
      'cancelledSearchCount', pg_catalog.cardinality(cancelled_ids)),
    written_time, written_time, written_time + interval '24 hours'
  );

  return query select 'excluded'::text, new_id, new_lock, matched_listed,
    pg_catalog.cardinality(cancelled_ids), false;
end
$function$;

-- Stops excluding a company: the exclusion stays as history and is never
-- enforced again. It cancels nothing and takes no cycle lock, because a company
-- that comes back is planned by the next cycle, not the one running.
create function private.lift_autonomous_sourcing_exclusion(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_exclusion_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  exclusion_record app.autonomous_sourcing_exclusions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  lifted_time timestamptz := pg_catalog.transaction_timestamp();
  next_lock bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::bigint, false;
    return;
  end if;

  if p_role_id is null or p_exclusion_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text, null::bigint, false;
    return;
  end if;

  if not exists (
    select 1 from app.roles as role_row where role_row.id = p_role_id
  ) then
    return query select 'role_not_found'::text, null::bigint, false;
    return;
  end if;

  select exclusion_row.* into exclusion_record
  from app.autonomous_sourcing_exclusions as exclusion_row
  where exclusion_row.id = p_exclusion_id and exclusion_row.role_id = p_role_id
  for update;
  if exclusion_record.id is null then
    return query select 'not_found'::text, null::bigint, false;
    return;
  end if;

  request_scope := 'autonomous_sourcing.exclusions:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'lift_autonomous_sourcing_exclusion',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'exclusionId', p_exclusion_id,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_exclusion'
      or idempotency_record.resource_id is distinct from p_exclusion_id then
      return query select 'idempotency_conflict'::text, exclusion_record.lock_version,
        false;
      return;
    end if;
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'lockVersion')::bigint, true;
    return;
  end if;

  if exclusion_record.kind = 'client_self' then
    return query select 'exclusion_locked'::text, exclusion_record.lock_version, false;
    return;
  end if;

  -- Already lifted: nothing to write or audit. This comes before the
  -- compare-and-set, so a stale repeat never reports a conflict.
  if exclusion_record.lifted_at is not null then
    return query select 'unchanged'::text, exclusion_record.lock_version, false;
    return;
  end if;

  if exclusion_record.lock_version <> p_expected_lock_version then
    return query select 'state_conflict'::text, exclusion_record.lock_version, false;
    return;
  end if;

  update app.autonomous_sourcing_exclusions as exclusion_row set
    lifted_at = lifted_time,
    lifted_by_member_id = p_actor_member_id,
    lock_version = exclusion_row.lock_version + 1,
    updated_at = lifted_time
  where exclusion_row.id = exclusion_record.id
  returning exclusion_row.lock_version into next_lock;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'autonomous_sourcing.exclusion_lifted', 'autonomous_sourcing_exclusion',
    exclusion_record.id, 'member'::app.actor_kind, p_actor_member_id,
    p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'lifted', false, 'lockVersion', exclusion_record.lock_version),
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'exclusionId', exclusion_record.id,
      'kind', exclusion_record.kind,
      'lifted', true,
      'lockVersion', next_lock),
    lifted_time
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_exclusion', exclusion_record.id,
    pg_catalog.jsonb_build_object('outcome', 'lifted', 'lockVersion', next_lock),
    lifted_time, lifted_time, lifted_time + interval '24 hours'
  );

  return query select 'lifted'::text, next_lock, false;
end
$function$;

comment on function private.load_autonomous_sourcing_exclusions(uuid, uuid, uuid) is
  'PRO-641. Web only. The Role''s active exclusions, the client''s own first and then the newest, at most 200, each with its kind, origin, name, website, reason, who added it, lock version and how many listed companies it covers, and which exclusion first covers each listed company. Writes nothing. Closed outcomes: loaded, actor_forbidden, role_not_found.';
comment on function private.add_autonomous_sourcing_exclusion(
  uuid, uuid, uuid, uuid, text, text, text, uuid, uuid) is
  'PRO-641. Web only. Excludes a company from a Role: a listed row, or a typed name with an optional website. In the Role''s open cycle it settles the company''s pending personas as not_reached and its planned searches as not_sent with company_excluded; paid work is left alone. Locks the open cycle, then its personas, then its searches. Closed outcomes: excluded, replayed, already_excluded, actor_forbidden, invalid_request, role_not_found, not_found, name_invalid, idempotency_conflict.';
comment on function private.lift_autonomous_sourcing_exclusion(
  uuid, uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-641. Web only. Stops excluding a company: the exclusion stays as history and is never enforced. The client company''s own exclusion cannot be lifted. Closed outcomes: lifted, unchanged, replayed, actor_forbidden, invalid_request, role_not_found, not_found, exclusion_locked, state_conflict, idempotency_conflict.';

-- ---------------------------------------------------------------------------
-- 9. Grants and the post-check
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.autonomous_sourcing_company_text_words(text),
  private.autonomous_sourcing_company_name_key(text),
  private.autonomous_sourcing_company_domain_key(text),
  private.autonomous_sourcing_exclusion_matches(
    uuid, text, text, text, uuid, text, text, text, text),
  private.autonomous_sourcing_target_exclusions(uuid),
  private.autonomous_sourcing_target_is_excluded(uuid, uuid),
  private.autonomous_sourcing_listed_target_ids(uuid),
  private.record_autonomous_sourcing_client_exclusion(uuid, uuid, uuid, uuid, uuid),
  private.load_autonomous_sourcing_exclusions(uuid, uuid, uuid),
  private.add_autonomous_sourcing_exclusion(
    uuid, uuid, uuid, uuid, text, text, text, uuid, uuid),
  private.lift_autonomous_sourcing_exclusion(uuid, uuid, uuid, uuid, bigint, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_autonomous_sourcing_exclusions(uuid, uuid, uuid),
  private.add_autonomous_sourcing_exclusion(
    uuid, uuid, uuid, uuid, text, text, text, uuid, uuid),
  private.lift_autonomous_sourcing_exclusion(uuid, uuid, uuid, uuid, bigint, uuid, uuid)
to provena_web;

do $check$
declare
  door text;
  helper text;
  patched record;
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_exclusions') is null
    or not (select class_row.relrowsecurity
      from pg_catalog.pg_class as class_row
      where class_row.oid = 'app.autonomous_sourcing_exclusions'::pg_catalog.regclass)
    or not exists (
      select 1 from pg_catalog.pg_policies as policy_row
      where policy_row.schemaname = 'app'
        and policy_row.tablename = 'autonomous_sourcing_exclusions'
        and policy_row.policyname = 'backup_select')
    or (select pg_catalog.count(*) from pg_catalog.pg_indexes as index_row
      where index_row.schemaname = 'app'
        and index_row.tablename = 'autonomous_sourcing_exclusions'
        and index_row.indexname in (
          'autonomous_sourcing_exclusions_client_self_key',
          'autonomous_sourcing_exclusions_active_name_key',
          'autonomous_sourcing_exclusions_active_domain_key',
          'autonomous_sourcing_exclusions_role_active_idx')) <> 4
    or (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_searches_failure_reason_check')
      not like '%target_removed%'
    or (select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname = 'autonomous_sourcing_searches_failure_reason_check')
      not like '%company_excluded%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)'))
      not like '%record_autonomous_sourcing_client_exclusion%'
    or (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.autonomous_sourcing_target_order(uuid)'))
      not like '%autonomous_sourcing_target_exclusions%' then
    raise exception 'The autonomous sourcing exclusion objects are incomplete.';
  end if;

  -- Every enforcement point reads the rule.
  for patched in
    select * from (values
      ('private.claim_autonomous_sourcing_cycle(uuid)'),
      ('private.begin_autonomous_sourcing_target_lookup(uuid,uuid,uuid,text)'),
      ('private.claim_autonomous_sourcing_persona_stage(uuid)'),
      ('private.claim_autonomous_sourcing_search_stage(uuid)'),
      ('private.plan_autonomous_sourcing_judgement_batches(uuid,integer,integer)'),
      ('private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)'),
      ('private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)'),
      ('private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)'),
      ('private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)')
    ) as enforced(signature)
  loop
    if (select proc_row.prosrc from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(patched.signature))
      not like '%autonomous_sourcing_target_%exclu%' then
      raise exception 'An enforcement point does not read the exclusions: %',
        patched.signature;
    end if;
  end loop;

  -- No helper is callable by a runtime role.
  foreach helper in array array[
    'private.autonomous_sourcing_company_text_words(text)',
    'private.autonomous_sourcing_company_name_key(text)',
    'private.autonomous_sourcing_company_domain_key(text)',
    'private.autonomous_sourcing_exclusion_matches(uuid,text,text,text,uuid,text,text,text,text)',
    'private.autonomous_sourcing_target_exclusions(uuid)',
    'private.autonomous_sourcing_target_is_excluded(uuid,uuid)',
    'private.autonomous_sourcing_listed_target_ids(uuid)',
    'private.record_autonomous_sourcing_client_exclusion(uuid,uuid,uuid,uuid,uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'An exclusion helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  -- Each door is web only.
  foreach door in array array[
    'private.load_autonomous_sourcing_exclusions(uuid,uuid,uuid)',
    'private.add_autonomous_sourcing_exclusion(uuid,uuid,uuid,uuid,text,text,text,uuid,uuid)',
    'private.lift_autonomous_sourcing_exclusion(uuid,uuid,uuid,uuid,bigint,uuid,uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) or not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
      raise exception 'An exclusion door is not web only: %', door;
    end if;
  end loop;
end
$check$;

-- Purely additive for a deployed build: a new table, three new web doors, helpers
-- no runtime calls, a reason added to a closed list, and replaced bodies that keep
-- every signature, result shape and outcome set (the queue keeps its keys and only
-- lists fewer cards, begin-lookup answers not_found, which the worker already
-- treats as handled). Only the web build calls the new doors, so the head and the
-- web minimum move to this revision. The worker behaves the same against the
-- earlier schema, so its minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261120212413', '20261117030958', null);

reset search_path;
reset role;

commit;
