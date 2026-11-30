begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-759. A person's stored work history becomes rows that can be queried: one summary per person
-- (app.person_career_facts) and one stint per job (app.person_employment_stints), each stint linked to a
-- tracked market company when the provider's company id or the employer's domain says so exactly. Everything
-- is derived from app.person_profile_snapshots that are already held, so no provider is called and nothing
-- is spent. Both tables are personal data: they describe a named person's employment, although neither
-- holds the name. A name, a school and its years, a location, profile text, a link and a contact detail
-- never leave the claim door's projection.
--
-- A person has facts only while their current snapshot is an unredacted Crustdata profile of schema 3 or 4
-- or an Exa profile of schema 5. The facts name the snapshot they were built from, and a trigger deletes them
-- in the same transaction that any redaction door blanks that snapshot, or the person's current one. A person
-- who is merged, or whose current snapshot is no longer usable, loses their facts at the next derive run.
-- Nothing writes people.merged_into_person_id yet; a merged person's facts are deleted, and the survivor's
-- facts come only from the survivor's own current snapshot.
--
-- Doors, all worker only, none of which raises for a business refusal:
--   private.claim_people_for_career_facts      names, in id order after a cursor, the people whose facts are missing or stale
--   private.write_person_career_facts          replaces a person's facts and stints from one built payload
--   private.delete_person_career_facts         deletes the facts of a person who is merged or has no usable snapshot
--   private.relink_person_employment_stints    re-reads the exact identifiers of the next stints after a cursor
--   private.read_unlinked_employer_counts      the employers most people list that no tracked company holds
--   private.read_career_facts_walk             where a walk of the people or the stints last stopped
--   private.advance_career_facts_walk          moves that cursor forward, or resets it when the walk ended
--
-- The claim and the relink read a bounded window after a cursor, so one run of a cron covers a bounded number of
-- rows. Each walk's cursor is kept in app.career_facts_walks, so the next run resumes where the last stopped
-- and the whole table is covered over successive runs instead of its first rows being read again each time.
--
-- Lock order. write: the snapshot row for share, then the person's facts row, then its stints; the people row
-- is read without a lock. Redaction (the existing doors): the snapshot row for update, skipping a locked one,
-- then the trigger deletes the facts row and its stints. Delete: the facts row for update. Relink: the stint
-- rows for update, skipping a locked one, and nothing else. Advance: the one row of its walk. A stint takes a key share of its market company
-- when its link is set; no market door waits on a career row, so the order has no cycle. A write that holds
-- the snapshot share makes a concurrent redaction skip that snapshot until its next run, and a redaction
-- that holds the snapshot makes the write wait and then answer snapshot_redacted.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.people') is null
    or pg_catalog.to_regclass('app.person_profile_snapshots') is null
    or pg_catalog.to_regclass('app.market_companies') is null
    or pg_catalog.to_regclass('app.market_company_identifiers') is null
    or pg_catalog.to_regprocedure('private.market_company_identifier_value_is_valid(text,text)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_domain_key(text)') is null
    or pg_catalog.to_regprocedure('private.talent_role_function_is_known(text)') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
        and constraint_row.conname = 'person_profile_snapshots_id_person_key')
    or not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
        and trigger_row.tgname = 'person_profile_snapshots_immutable'
        and not trigger_row.tgisinternal)
    or (select pg_catalog.count(*) from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
        and attribute_row.attname in ('provider', 'profile_redacted_at')
        and not attribute_row.attisdropped) <> 2
  then
    raise exception 'The career facts prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.person_career_facts') is not null
    or pg_catalog.to_regclass('app.person_employment_stints') is not null
    or pg_catalog.to_regclass('app.career_facts_walks') is not null
    or exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgname = 'person_profile_snapshots_career_facts_redaction')
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and (proc_row.proname like '%person\_career%'
          or proc_row.proname like '%person\_employment%'
          or proc_row.proname like 'career\_facts\_%'
          or proc_row.proname like 'career\_history\_%'
          or proc_row.proname like '%career\_facts\_walk%'
          or proc_row.proname in (
            'claim_people_for_career_facts', 'read_unlinked_employer_counts',
            'delete_redacted_person_career_facts')))
  then
    raise exception 'A career facts object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers the table checks read
-- ---------------------------------------------------------------------------

-- The levels a stint's seniority holds: the Role Brain ladder, or unknown when the title states none.
-- packages/domain/src/talent-intelligence/career-facts.ts holds the same list as careerSeniorityValues and
-- scripts/database/talent-intelligence-career-facts-catalogue.test.ts fails when the two differ.
create function private.person_employment_seniority_is_known(p_seniority text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    p_seniority in (
      'junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive', 'unknown'), false);
$function$;

-- A month and its precision as the stint columns hold them: both null, or the first day of a month from
-- year 1000 to 2100 with the precision month, or a January first with the precision year.
create function private.person_career_month_is_valid(p_month date, p_precision text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_month is null and p_precision is null then true
    when p_month is null or p_precision is null then false
    else p_month between date '1000-01-01' and date '2100-12-01'
      and pg_catalog.date_part('day', p_month) = 1
      and p_precision in ('month', 'year')
      and (p_precision = 'month' or pg_catalog.date_part('month', p_month) = 1)
  end;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table app.person_career_facts (
  person_id uuid not null,
  profile_snapshot_id uuid not null,
  provider text not null,
  profile_schema_version smallint not null,
  rule_version integer not null,
  figures_as_of date not null,
  build_status text not null,
  history_truncated boolean,
  stint_count smallint not null,
  employer_count smallint not null,
  current_stint_ordinal smallint,
  months_at_current_employer integer,
  months_in_current_title integer,
  months_since_last_title_change integer,
  title_changes_at_current_employer smallint,
  promotions_at_current_employer_heuristic smallint,
  promoted_into_current_title_heuristic boolean,
  built_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint person_career_facts_pkey primary key (person_id),
  constraint person_career_facts_person_fkey
    foreign key (person_id) references app.people (id) on delete restrict,
  constraint person_career_facts_snapshot_fkey
    foreign key (profile_snapshot_id, person_id)
    references app.person_profile_snapshots (id, person_id) on delete restrict,
  constraint person_career_facts_provider_check check (provider in ('crust', 'exa')),
  constraint person_career_facts_schema_check check (
    (provider = 'crust' and profile_schema_version in (3, 4))
    or (provider = 'exa' and profile_schema_version = 5)),
  constraint person_career_facts_rule_version_check check (rule_version between 1 and 32767),
  constraint person_career_facts_figures_check check (
    figures_as_of >= date '2026-01-01' and pg_catalog.date_part('day', figures_as_of) = 1),
  constraint person_career_facts_status_check check (build_status in ('built', 'unreadable')),
  constraint person_career_facts_counts_check check (
    stint_count between 0 and 40
    and employer_count between 0 and 40
    and employer_count <= stint_count),
  constraint person_career_facts_current_check check (
    current_stint_ordinal is null or current_stint_ordinal between 1 and stint_count),
  constraint person_career_facts_months_check check (
    (months_at_current_employer is null or months_at_current_employer between 0 and 1200)
    and (months_in_current_title is null or months_in_current_title between 0 and 1200)
    and (months_since_last_title_change is null
      or months_since_last_title_change between 0 and 1200)),
  constraint person_career_facts_title_changes_check check (
    (title_changes_at_current_employer is null or title_changes_at_current_employer between 0 and 39)
    and (promotions_at_current_employer_heuristic is null
      or promotions_at_current_employer_heuristic between 0 and 39)),
  constraint person_career_facts_unreadable_check check (
    build_status = 'built'
    or (stint_count = 0 and employer_count = 0 and current_stint_ordinal is null
      and months_at_current_employer is null and months_in_current_title is null
      and months_since_last_title_change is null
      and title_changes_at_current_employer is null
      and promotions_at_current_employer_heuristic is null
      and promoted_into_current_title_heuristic is null)),
  constraint person_career_facts_no_current_check check (
    current_stint_ordinal is not null
    or (months_at_current_employer is null and months_in_current_title is null
      and months_since_last_title_change is null
      and title_changes_at_current_employer is null
      and promotions_at_current_employer_heuristic is null
      and promoted_into_current_title_heuristic is null)),
  constraint person_career_facts_last_change_check check (
    months_since_last_title_change is null or title_changes_at_current_employer > 0)
);

comment on table app.person_career_facts is
  'PRO-759. One row per person: the summary of their current job and employers, built from the unredacted current profile snapshot it names. Personal data: a named person''s employment history, without the name. Written only by private.write_person_career_facts, deleted by private.delete_person_career_facts and by the trigger that follows a snapshot''s redaction. Not part of the training dataset.';
comment on column app.person_career_facts.profile_snapshot_id is
  'The snapshot the facts were built from. It is the person''s current snapshot until the next derive run replaces the row, and it is never a redacted one.';
comment on column app.person_career_facts.rule_version is
  'The version of the rules that built the row (personCareerFactsRuleVersion). A write never lowers it, and a higher version in code makes every older row due for a rebuild.';
comment on column app.person_career_facts.figures_as_of is
  'The first day of the UTC month the month figures are counted to. Every person is rebuilt once a month.';
comment on column app.person_career_facts.build_status is
  'built, or unreadable when the snapshot could not be read: no stint and no figure.';
comment on column app.person_career_facts.history_truncated is
  'True when the provider cut the history short (profiles keep at most 20 jobs per list), false when it fit, null when the profile does not say.';
comment on column app.person_career_facts.current_stint_ordinal is
  'The ordinal of the current stint: the latest-started job of the profile''s current employment, else its first current job. No foreign key, because the stints reference this row; the write door checks it.';
comment on column app.person_career_facts.months_at_current_employer is
  'Whole months, a floor, from the earliest start at the current employer to figures_as_of. Null when no start is known, the start is after figures_as_of, or the figure is above 1200.';
comment on column app.person_career_facts.months_in_current_title is
  'Whole months, a floor, from the start of the run of jobs at the current employer that share the current title (normalised) to figures_as_of.';
comment on column app.person_career_facts.months_since_last_title_change is
  'months_in_current_title when the current employer has had a title change, otherwise null.';
comment on column app.person_career_facts.title_changes_at_current_employer is
  'Neighbouring dated jobs at the current employer whose normalised titles differ.';
comment on column app.person_career_facts.promotions_at_current_employer_heuristic is
  'A title-pattern heuristic, not a fact the provider states: neighbouring dated jobs at the current employer where the title''s rank on the PRO-300 ladder rises.';
comment on column app.person_career_facts.promoted_into_current_title_heuristic is
  'A title-pattern heuristic, not a fact the provider states: whether the job before the current one at the same employer ranks lower on the PRO-300 ladder.';

create table app.person_employment_stints (
  id uuid not null default pg_catalog.gen_random_uuid(),
  person_id uuid not null,
  ordinal smallint not null,
  source text not null,
  source_index smallint not null,
  provider text not null,
  employer_name text,
  provider_company_id text,
  employer_domain text,
  market_company_id uuid,
  link_status text not null,
  link_kind text,
  title text,
  function_key text not null,
  seniority_min text not null,
  seniority_max text not null,
  start_month date,
  start_precision text,
  end_month date,
  end_precision text,
  is_current boolean not null,
  employer_span_ordinal smallint not null,
  title_ordinal smallint not null,
  span_start_month date,
  span_start_precision text,
  span_end_month date,
  span_end_precision text,
  span_is_current boolean not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint person_employment_stints_pkey primary key (id),
  constraint person_employment_stints_person_fkey
    foreign key (person_id) references app.person_career_facts (person_id) on delete cascade,
  constraint person_employment_stints_company_fkey
    foreign key (market_company_id) references app.market_companies (id) on delete restrict,
  constraint person_employment_stints_ordinal_key unique (person_id, ordinal),
  constraint person_employment_stints_source_key unique (person_id, source, source_index),
  constraint person_employment_stints_span_key
    unique (person_id, employer_span_ordinal, title_ordinal),
  constraint person_employment_stints_ordinal_check check (ordinal between 1 and 40),
  constraint person_employment_stints_source_check check (
    source in ('current', 'past') and source_index between 0 and 19),
  constraint person_employment_stints_provider_check check (provider in ('crust', 'exa')),
  constraint person_employment_stints_employer_name_check check (
    employer_name is null
    or (employer_name = pg_catalog.btrim(employer_name)
      and pg_catalog.char_length(employer_name) between 1 and 300)),
  constraint person_employment_stints_company_id_check check (
    provider_company_id is null
    or (provider = 'crust' and provider_company_id ~ '^[1-9][0-9]{0,18}$')
    or (provider = 'exa' and provider_company_id = pg_catalog.btrim(provider_company_id)
      and pg_catalog.char_length(provider_company_id) between 1 and 200)),
  constraint person_employment_stints_domain_check check (
    employer_domain is null
    or (provider = 'crust'
      and employer_domain = private.autonomous_sourcing_company_domain_key(employer_domain))),
  constraint person_employment_stints_link_check check (
    link_status in ('linked', 'unlinked', 'conflict')
    and (link_kind is null or link_kind in ('crust_id', 'exa_id', 'domain'))
    and ((link_status = 'linked') = (market_company_id is not null))
    and ((link_status = 'linked') = (link_kind is not null))
    and (link_kind is distinct from 'crust_id' or (provider = 'crust' and provider_company_id is not null))
    and (link_kind is distinct from 'exa_id' or (provider = 'exa' and provider_company_id is not null))
    and (link_kind is distinct from 'domain' or employer_domain is not null)),
  constraint person_employment_stints_title_check check (
    title is null
    or (title = pg_catalog.btrim(title) and pg_catalog.char_length(title) between 1 and 300)),
  constraint person_employment_stints_function_check check (
    private.talent_role_function_is_known(function_key)),
  constraint person_employment_stints_seniority_check check (
    private.person_employment_seniority_is_known(seniority_min)
    and private.person_employment_seniority_is_known(seniority_max)
    and ((seniority_min = 'unknown') = (seniority_max = 'unknown'))),
  constraint person_employment_stints_start_check check (
    private.person_career_month_is_valid(start_month, start_precision)),
  constraint person_employment_stints_end_check check (
    private.person_career_month_is_valid(end_month, end_precision)),
  constraint person_employment_stints_span_start_check check (
    private.person_career_month_is_valid(span_start_month, span_start_precision)),
  constraint person_employment_stints_span_end_check check (
    private.person_career_month_is_valid(span_end_month, span_end_precision)),
  constraint person_employment_stints_current_check check (
    not is_current or (source = 'current' and span_is_current)),
  constraint person_employment_stints_span_current_check check (
    not span_is_current or span_end_month is null),
  constraint person_employment_stints_span_ordinal_check check (
    employer_span_ordinal between 1 and 40 and title_ordinal between 1 and 40)
);

comment on table app.person_employment_stints is
  'PRO-759. One row per job in a person''s stored work history, in order, with the employer span it belongs to. Personal data: a named person''s employment history, without the name, education, location, profile text or links. Rows exist only with their person''s app.person_career_facts row and are replaced as a set by private.write_person_career_facts.';
comment on column app.person_employment_stints.source is
  'current when the job is an entry of the profile''s current employment, past when of its past employment. source_index is its position in that list.';
comment on column app.person_employment_stints.provider_company_id is
  'The provider''s own id for the employer: a Crustdata company id as digits, or an Exa company id as text.';
comment on column app.person_employment_stints.employer_domain is
  'The employer''s bare domain as a Crustdata v4 profile carries it, in the canonical form private.autonomous_sourcing_company_domain_key writes. Null for Exa and older profiles.';
comment on column app.person_employment_stints.market_company_id is
  'The tracked company the stint links to, set only by private.person_employment_stint_link: an exact Crustdata id, Exa id or domain, never a name.';
comment on column app.person_employment_stints.link_status is
  'linked, unlinked (no identifier matches) or conflict (the identifiers name two companies, so nothing links).';
comment on column app.person_employment_stints.link_kind is
  'The identifier that linked the stint: crust_id, exa_id or domain. The provider id is preferred over the domain when both name the one company.';
comment on column app.person_employment_stints.function_key is
  'The function the title rules of the talent role function give, or other when none matches or the title is missing.';
comment on column app.person_employment_stints.seniority_min is
  'The lowest Role Brain level the title states, or unknown when it states none. Equal to seniority_max for most titles.';
comment on column app.person_employment_stints.start_month is
  'The first day of the month the job started. A day the profile gave is reduced to its month, a year becomes January with start_precision year. Null when the profile has no start; nothing is estimated.';
comment on column app.person_employment_stints.end_month is
  'The month the job ended, as start_month. A past job without an end date has none and is not treated as ongoing.';
comment on column app.person_employment_stints.is_current is
  'True only for a job in the profile''s current employment.';
comment on column app.person_employment_stints.employer_span_ordinal is
  'The order of the employer span among the person''s spans, by earliest start, undated last. Jobs at one employer (the provider company id, else the lower-cased name) share a span; a job with no employer is its own.';
comment on column app.person_employment_stints.title_ordinal is
  'The order of the job inside its span: dated jobs by start, then undated jobs by their place in the profile.';
comment on column app.person_employment_stints.span_start_month is
  'The earliest start among the jobs of the span, null when none is dated. Equal on every stint of the span, as the other span columns are.';
comment on column app.person_employment_stints.span_end_month is
  'The latest end among the jobs of the span, null when the span is current or any of its jobs has no end.';

create index person_employment_stints_company_idx
  on app.person_employment_stints (market_company_id)
  where market_company_id is not null;

create table app.career_facts_walks (
  walk text not null,
  after_id uuid,
  updated_at timestamptz not null default transaction_timestamp(),
  constraint career_facts_walks_pkey primary key (walk),
  constraint career_facts_walks_walk_check check (walk in ('career_facts_derive', 'stint_relink'))
);

comment on table app.career_facts_walks is
  'PRO-759. One row per walk over a table the career facts crons read in id order, holding where the last run stopped, so the next run resumes there instead of reading the first rows again. A cursor only: it names no person and no stint is read through it. Written only by private.advance_career_facts_walk. A missing row is the start of the walk. Not part of the training dataset.';
comment on column app.career_facts_walks.walk is
  'career_facts_derive walks app.people for the derive cron, stint_relink walks app.person_employment_stints for the sweep.';
comment on column app.career_facts_walks.after_id is
  'The id the next window starts after, a person for career_facts_derive and a stint for stint_relink. Null at the start of a walk. It only moves forward, and returns to null when a window found no row after it. No foreign key: the row it names may be deleted and the walk simply continues past it.';
comment on column app.career_facts_walks.updated_at is
  'When the cursor last moved, or was reset.';

-- ---------------------------------------------------------------------------
-- 3. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array['person_career_facts', 'person_employment_stints', 'career_facts_walks'] loop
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
-- 4. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Whether a snapshot may carry facts: unredacted, and a Crustdata profile of schema 3 or 4 or an Exa profile
-- of schema 5. Imports and the oldest Crustdata schemas are closed out.
create function private.person_career_facts_snapshot_is_usable(
  p_provider text,
  p_schema integer,
  p_redacted_at timestamptz
)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select p_redacted_at is null
    and ((p_provider = 'crust' and p_schema in (3, 4)) or (p_provider = 'exa' and p_schema = 5));
$function$;

-- Whether a date is the first day of the current UTC month or the one before, the months a figure may be
-- counted to.
create function private.person_career_facts_figures_month_is_valid(p_month date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.date_part('day', p_month) = 1
    and p_month in (
      pg_catalog.date_trunc('month', pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
      (pg_catalog.date_trunc('month', pg_catalog.transaction_timestamp() at time zone 'UTC')
        - interval '1 month')::date), false);
$function$;

-- The tracked company a stint's provider id and domain name, and by which identifier. A provider id is read
-- as the kind of the stint's provider (a Crustdata id for crust, an Exa id for exa). One company, however
-- many identifiers named it, is linked, preferring the provider id; two or more companies are a conflict and
-- nothing links; none is unlinked. No name is read, so a name can never link.
create function private.person_employment_stint_link(
  p_provider text,
  p_provider_company_id text,
  p_employer_domain text
)
returns table (link_status text, market_company_id uuid, link_kind text)
language sql
stable
security definer
set search_path = ''
as $function$
  with matches as (
    select identifier_row.market_company_id as company_id, identifier_row.kind as kind
    from app.market_company_identifiers as identifier_row
    where (p_provider_company_id is not null
        and identifier_row.kind = case p_provider
          when 'crust' then 'crust_id' when 'exa' then 'exa_id' end
        and identifier_row.value = p_provider_company_id)
      or (p_employer_domain is not null
        and identifier_row.kind = 'domain'
        and identifier_row.value = p_employer_domain)
  ),
  companies as (select distinct match_row.company_id from matches as match_row)
  select
    case (select pg_catalog.count(*) from companies)
      when 0 then 'unlinked' when 1 then 'linked' else 'conflict' end,
    case when (select pg_catalog.count(*) from companies) = 1
      then (select company_row.company_id from companies as company_row) end,
    case when (select pg_catalog.count(*) from companies) = 1
      then (select match_row.kind from matches as match_row
        order by (match_row.kind = 'domain') limit 1) end;
$function$;

-- A JSON value when it has the given JSON type, else JSON null. The claim projection reads each allowed key
-- through it, so a value of the wrong type never reaches the worker.
create function private.career_history_scalar(p_value jsonb, p_type text)
returns jsonb
language sql
immutable
security definer
set search_path = ''
as $function$
  select case when pg_catalog.jsonb_typeof(p_value) = p_type then p_value else 'null'::jsonb end;
$function$;

-- The jobs of one employment list as the worker reads them: the provider company id as text, the v4 domain
-- when it is canonical, the employer name, the title and the two dates rebuilt from their own two keys. Only
-- these keys are ever read from an entry, so its location (Exa) and anything else stay in SQL. A list that is
-- not an array reads as empty, a non-object entry is skipped, and at most 21 entries are read so a malformed
-- list is seen as too long rather than sent whole.
create function private.career_history_entries(p_provider text, p_schema integer, p_list jsonb)
returns jsonb
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(entry_row.entry order by entry_row.position), '[]'::jsonb)
  from (
    select element.position,
      pg_catalog.jsonb_build_object(
        'providerCompanyId', case p_provider
          when 'crust' then case
            when pg_catalog.jsonb_typeof(element.value -> 'companyId') = 'number'
            then pg_catalog.to_jsonb(element.value ->> 'companyId')
            else 'null'::jsonb end
          else private.career_history_scalar(element.value -> 'providerCompanyId', 'string') end,
        'employerDomain', case
          when p_provider = 'crust' and p_schema = 4
            and pg_catalog.jsonb_typeof(element.value -> 'employerDomain') = 'string'
            and (element.value ->> 'employerDomain')
              = private.autonomous_sourcing_company_domain_key(element.value ->> 'employerDomain')
          then element.value -> 'employerDomain'
          else 'null'::jsonb end,
        'employerName', private.career_history_scalar(element.value -> 'employerName', 'string'),
        'title', private.career_history_scalar(element.value -> 'title', 'string'),
        'startDate', case when pg_catalog.jsonb_typeof(element.value -> 'startDate') = 'object'
          then pg_catalog.jsonb_build_object(
            'precision', private.career_history_scalar(element.value -> 'startDate' -> 'precision', 'string'),
            'value', private.career_history_scalar(element.value -> 'startDate' -> 'value', 'string'))
          else 'null'::jsonb end,
        'endDate', case when pg_catalog.jsonb_typeof(element.value -> 'endDate') = 'object'
          then pg_catalog.jsonb_build_object(
            'precision', private.career_history_scalar(element.value -> 'endDate' -> 'precision', 'string'),
            'value', private.career_history_scalar(element.value -> 'endDate' -> 'value', 'string'))
          else 'null'::jsonb end) as entry
    from pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(p_list) = 'array' then p_list else '[]'::jsonb end
    ) with ordinality as element(value, position)
    where pg_catalog.jsonb_typeof(element.value) = 'object'
    order by element.position
    limit 21
  ) as entry_row;
$function$;

-- The history of one snapshot as the worker reads it: the provider, the schema version, the collection
-- evidence a Crustdata profile carries (null for Exa) and the two lists of jobs. fullName, firstName,
-- headline, location, linkedinUrl, photoUrl, schools, profileText, exaPersonId and observedAt are never
-- read. A count that is not a number reads as null.
create function private.career_history_of_snapshot(p_provider text, p_schema integer, p_profile jsonb)
returns jsonb
language sql
immutable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'provider', p_provider,
    'schemaVersion', p_schema,
    'evidence', case when p_provider = 'crust' then pg_catalog.jsonb_build_object(
        'employmentTruncated', private.career_history_scalar(
          p_profile #> '{collectionEvidence,employmentTruncated}', 'boolean'),
        'currentOmittedByLimitCount', private.career_history_scalar(
          p_profile #> '{collectionEvidence,currentEmployment,omittedByLimitCount}', 'number'),
        'pastOmittedByLimitCount', private.career_history_scalar(
          p_profile #> '{collectionEvidence,pastEmployment,omittedByLimitCount}', 'number'),
        'currentReceivedCount', private.career_history_scalar(
          p_profile #> '{collectionEvidence,currentEmployment,receivedCount}', 'number'),
        'pastReceivedCount', private.career_history_scalar(
          p_profile #> '{collectionEvidence,pastEmployment,receivedCount}', 'number'))
      else 'null'::jsonb end,
    'currentEmployment', private.career_history_entries(
      p_provider, p_schema, p_profile -> 'currentEmployment'),
    'pastEmployment', private.career_history_entries(
      p_provider, p_schema, p_profile -> 'pastEmployment'));
$function$;

-- The exact keys of a JSON object.
create function private.career_facts_json_keys_are(p_value jsonb, p_keys text[])
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when pg_catalog.jsonb_typeof(p_value) = 'object' then
      (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_value))
        = pg_catalog.cardinality(p_keys)
      and p_value ?& p_keys
    else false
  end;
$function$;

-- Whether a JSON value is a whole number from a minimum to a maximum.
create function private.career_facts_json_integer(p_value jsonb, p_minimum numeric, p_maximum numeric)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.jsonb_typeof(p_value) = 'number'
    and (p_value #>> '{}')::numeric = pg_catalog.trunc((p_value #>> '{}')::numeric)
    and (p_value #>> '{}')::numeric between p_minimum and p_maximum, false);
$function$;

-- Whether a JSON value is a string that is trimmed and from 1 to a maximum number of characters.
create function private.career_facts_json_text(p_value jsonb, p_maximum integer)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    pg_catalog.jsonb_typeof(p_value) = 'string'
    and (p_value #>> '{}') = pg_catalog.btrim(p_value #>> '{}')
    and pg_catalog.char_length(p_value #>> '{}') between 1 and p_maximum, false);
$function$;

-- Whether a JSON month and precision are the stint columns' pair: both null, or YYYY-MM-01 with a valid
-- precision. The text pattern comes first so the date cast cannot fail.
create function private.career_facts_json_month(p_month jsonb, p_precision jsonb)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when p_month = 'null'::jsonb and p_precision = 'null'::jsonb then true
    when pg_catalog.jsonb_typeof(p_month) = 'string'
      and pg_catalog.jsonb_typeof(p_precision) = 'string'
      and (p_month #>> '{}') ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-01$'
    then private.person_career_month_is_valid((p_month #>> '{}')::date, p_precision #>> '{}')
    else false
  end;
$function$;

-- Whether a built payload may be stored for a person whose snapshot has this provider: the exact keys at
-- both levels, every value in the range its column allows, ordinals that run 1..n with spans and titles in
-- order, one set of span values per span, a current ordinal that names a current stint, and the figure
-- rules the table checks hold. A payload that fails is refused whole.
create function private.person_career_facts_payload_is_valid(p_provider text, p_facts jsonb)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  stint_keys constant text[] := array[
    'ordinal', 'source', 'sourceIndex', 'employerName', 'providerCompanyId', 'employerDomain', 'title',
    'functionKey', 'seniorityMin', 'seniorityMax', 'startMonth', 'startPrecision', 'endMonth',
    'endPrecision', 'isCurrent', 'spanOrdinal', 'titleOrdinal', 'spanStartMonth', 'spanStartPrecision',
    'spanEndMonth', 'spanEndPrecision', 'spanIsCurrent'];
  stint_value jsonb;
  stint_position integer;
  stint_total integer;
  previous_span integer := 0;
  previous_title integer := 0;
  previous_fingerprint jsonb;
  fingerprint jsonb;
  span_value integer;
  title_value integer;
  seen_sources text[] := '{}';
  source_key text;
  current_ordinal jsonb;
  current_is_current boolean := false;
begin
  if p_provider is null or p_provider not in ('crust', 'exa')
    or not private.career_facts_json_keys_are(p_facts, array[
      'buildStatus', 'historyTruncated', 'employerCount', 'currentStintOrdinal',
      'monthsAtCurrentEmployer', 'monthsInCurrentTitle', 'titleChangesAtCurrentEmployer',
      'monthsSinceLastTitleChange', 'promotionsAtCurrentEmployerHeuristic',
      'promotedIntoCurrentTitleHeuristic', 'stints'])
    or pg_catalog.jsonb_typeof(p_facts -> 'stints') <> 'array'
  then
    return false;
  end if;
  stint_total := pg_catalog.jsonb_array_length(p_facts -> 'stints');
  current_ordinal := p_facts -> 'currentStintOrdinal';

  if stint_total > 40
    or (p_facts -> 'buildStatus') not in ('"built"'::jsonb, '"unreadable"'::jsonb)
    or pg_catalog.jsonb_typeof(p_facts -> 'historyTruncated') not in ('boolean', 'null')
    or not private.career_facts_json_integer(p_facts -> 'employerCount', 0, 40)
    or ((p_facts ->> 'employerCount')::numeric) > stint_total
    or not (current_ordinal = 'null'::jsonb or private.career_facts_json_integer(current_ordinal, 1, 40))
    or not ((p_facts -> 'monthsAtCurrentEmployer') = 'null'::jsonb
      or private.career_facts_json_integer(p_facts -> 'monthsAtCurrentEmployer', 0, 1200))
    or not ((p_facts -> 'monthsInCurrentTitle') = 'null'::jsonb
      or private.career_facts_json_integer(p_facts -> 'monthsInCurrentTitle', 0, 1200))
    or not ((p_facts -> 'monthsSinceLastTitleChange') = 'null'::jsonb
      or private.career_facts_json_integer(p_facts -> 'monthsSinceLastTitleChange', 0, 1200))
    or not ((p_facts -> 'titleChangesAtCurrentEmployer') = 'null'::jsonb
      or private.career_facts_json_integer(p_facts -> 'titleChangesAtCurrentEmployer', 0, 39))
    or not ((p_facts -> 'promotionsAtCurrentEmployerHeuristic') = 'null'::jsonb
      or private.career_facts_json_integer(p_facts -> 'promotionsAtCurrentEmployerHeuristic', 0, 39))
    or pg_catalog.jsonb_typeof(p_facts -> 'promotedIntoCurrentTitleHeuristic') not in ('boolean', 'null')
  then
    return false;
  end if;

  if ((p_facts -> 'buildStatus') = '"unreadable"'::jsonb
      and (stint_total <> 0 or ((p_facts ->> 'employerCount')::numeric) <> 0
        or current_ordinal <> 'null'::jsonb))
    or (current_ordinal = 'null'::jsonb
      and ((p_facts -> 'monthsAtCurrentEmployer') <> 'null'::jsonb
        or (p_facts -> 'monthsInCurrentTitle') <> 'null'::jsonb
        or (p_facts -> 'monthsSinceLastTitleChange') <> 'null'::jsonb
        or (p_facts -> 'titleChangesAtCurrentEmployer') <> 'null'::jsonb
        or (p_facts -> 'promotionsAtCurrentEmployerHeuristic') <> 'null'::jsonb
        or (p_facts -> 'promotedIntoCurrentTitleHeuristic') <> 'null'::jsonb))
    or ((p_facts -> 'buildStatus') = '"unreadable"'::jsonb
      and ((p_facts -> 'monthsAtCurrentEmployer') <> 'null'::jsonb
        or (p_facts -> 'monthsInCurrentTitle') <> 'null'::jsonb
        or (p_facts -> 'monthsSinceLastTitleChange') <> 'null'::jsonb
        or (p_facts -> 'titleChangesAtCurrentEmployer') <> 'null'::jsonb
        or (p_facts -> 'promotionsAtCurrentEmployerHeuristic') <> 'null'::jsonb
        or (p_facts -> 'promotedIntoCurrentTitleHeuristic') <> 'null'::jsonb))
    or ((p_facts -> 'monthsSinceLastTitleChange') <> 'null'::jsonb
      and ((p_facts -> 'titleChangesAtCurrentEmployer') = 'null'::jsonb
        or ((p_facts ->> 'titleChangesAtCurrentEmployer')::numeric) <= 0))
    or (current_ordinal <> 'null'::jsonb and ((current_ordinal #>> '{}')::numeric) > stint_total)
  then
    return false;
  end if;

  for stint_value, stint_position in
    select element.value, element.position::integer
    from pg_catalog.jsonb_array_elements(p_facts -> 'stints') with ordinality as element(value, position)
  loop
    if not private.career_facts_json_keys_are(stint_value, stint_keys)
      or not private.career_facts_json_integer(stint_value -> 'ordinal', 1, 40)
      or ((stint_value #>> '{ordinal}')::numeric) <> stint_position
      or (stint_value -> 'source') not in ('"current"'::jsonb, '"past"'::jsonb)
      or not private.career_facts_json_integer(stint_value -> 'sourceIndex', 0, 19)
      or not ((stint_value -> 'employerName') = 'null'::jsonb
        or private.career_facts_json_text(stint_value -> 'employerName', 300))
      or not ((stint_value -> 'title') = 'null'::jsonb
        or private.career_facts_json_text(stint_value -> 'title', 300))
      or not ((stint_value -> 'providerCompanyId') = 'null'::jsonb
        or (p_provider = 'crust'
          and pg_catalog.jsonb_typeof(stint_value -> 'providerCompanyId') = 'string'
          and (stint_value ->> 'providerCompanyId') ~ '^[1-9][0-9]{0,18}$')
        or (p_provider = 'exa'
          and private.career_facts_json_text(stint_value -> 'providerCompanyId', 200)))
      or not ((stint_value -> 'employerDomain') = 'null'::jsonb
        or (p_provider = 'crust'
          and pg_catalog.jsonb_typeof(stint_value -> 'employerDomain') = 'string'
          and (stint_value ->> 'employerDomain')
            = private.autonomous_sourcing_company_domain_key(stint_value ->> 'employerDomain')))
      or pg_catalog.jsonb_typeof(stint_value -> 'functionKey') <> 'string'
      or not private.talent_role_function_is_known(stint_value ->> 'functionKey')
      or pg_catalog.jsonb_typeof(stint_value -> 'seniorityMin') <> 'string'
      or pg_catalog.jsonb_typeof(stint_value -> 'seniorityMax') <> 'string'
      or not private.person_employment_seniority_is_known(stint_value ->> 'seniorityMin')
      or not private.person_employment_seniority_is_known(stint_value ->> 'seniorityMax')
      or ((stint_value ->> 'seniorityMin') = 'unknown') <> ((stint_value ->> 'seniorityMax') = 'unknown')
      or not private.career_facts_json_month(stint_value -> 'startMonth', stint_value -> 'startPrecision')
      or not private.career_facts_json_month(stint_value -> 'endMonth', stint_value -> 'endPrecision')
      or not private.career_facts_json_month(
        stint_value -> 'spanStartMonth', stint_value -> 'spanStartPrecision')
      or not private.career_facts_json_month(
        stint_value -> 'spanEndMonth', stint_value -> 'spanEndPrecision')
      or pg_catalog.jsonb_typeof(stint_value -> 'isCurrent') <> 'boolean'
      or pg_catalog.jsonb_typeof(stint_value -> 'spanIsCurrent') <> 'boolean'
      or not private.career_facts_json_integer(stint_value -> 'spanOrdinal', 1, 40)
      or not private.career_facts_json_integer(stint_value -> 'titleOrdinal', 1, 40)
    then
      return false;
    end if;

    if ((stint_value ->> 'isCurrent')::boolean
        and ((stint_value ->> 'source') <> 'current' or not (stint_value ->> 'spanIsCurrent')::boolean))
      or ((stint_value ->> 'spanIsCurrent')::boolean and (stint_value -> 'spanEndMonth') <> 'null'::jsonb)
    then
      return false;
    end if;

    source_key := (stint_value ->> 'source') || ':'
      || ((stint_value #>> '{sourceIndex}')::numeric::integer)::text;
    if source_key = any (seen_sources) then
      return false;
    end if;
    seen_sources := seen_sources || source_key;

    span_value := (stint_value #>> '{spanOrdinal}')::numeric::integer;
    title_value := (stint_value #>> '{titleOrdinal}')::numeric::integer;
    fingerprint := pg_catalog.jsonb_build_array(
      stint_value -> 'spanStartMonth', stint_value -> 'spanStartPrecision',
      stint_value -> 'spanEndMonth', stint_value -> 'spanEndPrecision', stint_value -> 'spanIsCurrent');
    if span_value = previous_span and title_value = previous_title + 1 then
      if fingerprint <> previous_fingerprint then
        return false;
      end if;
    elsif not (span_value = previous_span + 1 and title_value = 1) then
      return false;
    end if;
    previous_span := span_value;
    previous_title := title_value;
    previous_fingerprint := fingerprint;

    if current_ordinal <> 'null'::jsonb
      and stint_position = ((current_ordinal #>> '{}')::numeric::integer)
    then
      current_is_current := (stint_value ->> 'isCurrent')::boolean;
    end if;
  end loop;

  if ((p_facts ->> 'employerCount')::numeric) > previous_span then
    return false;
  end if;
  if current_ordinal <> 'null'::jsonb and not current_is_current then
    return false;
  end if;
  return true;
end
$function$;

-- Deletes the facts of a snapshot that has just been redacted, and of its person when it is their current
-- snapshot, in the redaction's own transaction. The cascade removes the stints. It runs for every writer of
-- profile_redacted_at, so a door added later is covered without a change here.
create function private.delete_redacted_person_career_facts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  delete from app.person_career_facts as facts_row
  where facts_row.person_id = new.person_id
    and (facts_row.profile_snapshot_id = new.id
      or exists (
        select 1 from app.people as person_row
        where person_row.id = new.person_id
          and person_row.current_profile_snapshot_id = new.id));
  return null;
end
$function$;

create trigger person_profile_snapshots_career_facts_redaction
  after update of profile_redacted_at on app.person_profile_snapshots
  for each row
  when (old.profile_redacted_at is null and new.profile_redacted_at is not null)
  execute function private.delete_redacted_person_career_facts();

-- ---------------------------------------------------------------------------
-- 5. Worker doors
-- ---------------------------------------------------------------------------

-- Looks at the next p_scan_limit people after p_after, in person id order, and names up to p_limit of them
-- whose facts are missing or disagree with their state. A call reads at most p_scan_limit people however many
-- there are, so a run walks the table in steps that each stay well inside a statement timeout, with the
-- cursor the caller carries from one call to the next. It holds no lock and no lease: one derive run works at
-- a time and every write is a compare-and-set, so a claim is only a suggestion of who is due.
--
-- delete: the person has facts and is merged (reason merged), or has no current snapshot or one that is no
-- longer usable (snapshot_unusable). build: the person is not merged, their current snapshot is usable and
-- their facts are missing (missing), name another snapshot (snapshot_changed), were built by an older rule
-- version (rule_changed) or count figures to an earlier month (month_changed).
--
-- people is [{personId, action, reason, profileSnapshotId, history}]. history is null for a delete, and for
-- a build is private.career_history_of_snapshot: the provider, the schema version, the collection evidence
-- and the jobs, with no name, school, location, text, link or contact detail. last_id is where the next call
-- starts: the last person named when p_limit people were named, else the last person looked at, so nobody
-- due is passed over. The window is the next p_scan_limit people by primary key, taken before anything else is
-- read, so a call looks at that many people however many are already built. A null p_after is read as the
-- smallest uuid, so the condition is a plain range on the key and stays one under a cached generic plan. scanned_count is how many people were looked at. p_limit is 1 to 200, p_scan_limit 1 to
-- 10000, p_rule_version 1 to 32767 and p_figures_as_of the first day of the current UTC month or the one
-- before, else invalid_request. Outcomes: claimed (people were named), none_due (people were looked at and
-- none is due), done (nobody is left after p_after), invalid_request.
create function private.claim_people_for_career_facts(
  p_limit integer,
  p_scan_limit integer,
  p_rule_version integer,
  p_figures_as_of date,
  p_after uuid
)
returns table (outcome text, people jsonb, scanned_count integer, last_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  chosen jsonb;
  scanned integer;
  last_scanned uuid;
  last_picked uuid;
  picked_total integer;
begin
  if p_limit is null or p_limit not between 1 and 200
    or p_scan_limit is null or p_scan_limit not between 1 and 10000
    or p_rule_version is null or p_rule_version not between 1 and 32767
    or not private.person_career_facts_figures_month_is_valid(p_figures_as_of)
  then
    return query select 'invalid_request'::text, null::jsonb, null::integer, null::uuid;
    return;
  end if;

  with scan_window as materialized (
    select person_row.id
    from app.people as person_row
    where person_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
    order by person_row.id
    limit p_scan_limit
  ),
  state as (
    select person_row.id as person_id,
      person_row.merged_into_person_id is not null as is_merged,
      snapshot_row.id as snapshot_id,
      snapshot_row.provider as provider,
      snapshot_row.profile_schema_version as schema_version,
      snapshot_row.profile_json as profile_json,
      facts_row.person_id is not null as has_facts,
      coalesce(snapshot_row.id is not null
        and private.person_career_facts_snapshot_is_usable(
          snapshot_row.provider, snapshot_row.profile_schema_version,
          snapshot_row.profile_redacted_at), false) as is_usable,
      facts_row.profile_snapshot_id as facts_snapshot_id,
      facts_row.rule_version as facts_rule_version,
      facts_row.figures_as_of as facts_figures_as_of
    from scan_window
    join app.people as person_row on person_row.id = scan_window.id
    left join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = person_row.current_profile_snapshot_id
    left join app.person_career_facts as facts_row on facts_row.person_id = person_row.id
  ),
  due as (
    select state_row.*,
      case
        when state_row.has_facts and (state_row.is_merged or not state_row.is_usable) then 'delete'
        else 'build' end as action,
      case
        when state_row.has_facts and state_row.is_merged then 'merged'
        when state_row.has_facts and not state_row.is_usable then 'snapshot_unusable'
        when not state_row.has_facts then 'missing'
        when state_row.facts_snapshot_id <> state_row.snapshot_id then 'snapshot_changed'
        when state_row.facts_rule_version < p_rule_version then 'rule_changed'
        else 'month_changed' end as reason
    from state as state_row
    where (state_row.has_facts and (state_row.is_merged or not state_row.is_usable))
      or (not state_row.is_merged and state_row.is_usable
        and (not state_row.has_facts
          or state_row.facts_snapshot_id <> state_row.snapshot_id
          or state_row.facts_rule_version < p_rule_version
          or state_row.facts_figures_as_of < p_figures_as_of))
  ),
  picked as (
    select due_row.*
    from due as due_row
    order by due_row.person_id
    limit p_limit
  )
  select
    (select pg_catalog.count(*) from scan_window),
    (select last_window.id from scan_window as last_window order by last_window.id desc limit 1),
    (select last_picked_row.person_id from picked as last_picked_row
      order by last_picked_row.person_id desc limit 1),
    (select pg_catalog.count(*) from picked as picked_row),
    coalesce((select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'personId', picked_row.person_id,
        'action', picked_row.action,
        'reason', picked_row.reason,
        'profileSnapshotId', case picked_row.action when 'build' then picked_row.snapshot_id end,
        'history', case picked_row.action
          when 'build' then private.career_history_of_snapshot(
            picked_row.provider, picked_row.schema_version, picked_row.profile_json)
          else 'null'::jsonb end)
      order by picked_row.person_id)
      from picked as picked_row), '[]'::jsonb)
  into scanned, last_scanned, last_picked, picked_total, chosen;

  return query select
    case when scanned = 0 then 'done' when picked_total = 0 then 'none_due' else 'claimed' end,
    chosen, scanned,
    case when picked_total = p_limit then last_picked else last_scanned end;
end
$function$;

-- Replaces one person's facts and stints with a payload the worker built from a claim. The scalars are checked
-- first; then the snapshot is locked for share, and a snapshot that is missing or another person's is
-- not_found, a redacted one snapshot_redacted. The person must not be merged (merged), the snapshot must be
-- their current one (stale_snapshot) and usable, and the payload must be valid for its provider
-- (invalid_request, nothing written). A stored row with a higher rule version is older_rule, and one that
-- already holds this snapshot, rule and a figures month at or after this one is unchanged. Otherwise the
-- facts row is upserted and the stints are replaced, each linked by private.person_employment_stint_link;
-- written answers how many stints and how many of them linked. A value the table checks refuse that the
-- payload check missed answers invalid_request and writes nothing, so one malformed person can never fail a
-- batch. Outcomes: written, unchanged, stale_snapshot, merged, snapshot_redacted, older_rule, not_found,
-- invalid_request.
create function private.write_person_career_facts(
  p_person_id uuid,
  p_profile_snapshot_id uuid,
  p_rule_version integer,
  p_figures_as_of date,
  p_facts jsonb
)
returns table (outcome text, stint_count integer, linked_count integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  snapshot_provider text;
  snapshot_schema integer;
  snapshot_redacted_at timestamptz;
  person_merged_into uuid;
  person_current_snapshot uuid;
  stored app.person_career_facts%rowtype;
  upserted integer;
  written_stints integer;
  linked_stints integer;
begin
  if p_person_id is null or p_profile_snapshot_id is null
    or p_rule_version is null or p_rule_version not between 1 and 32767
    or not private.person_career_facts_figures_month_is_valid(p_figures_as_of)
    or p_facts is null or pg_catalog.jsonb_typeof(p_facts) <> 'object'
  then
    return query select 'invalid_request'::text, null::integer, null::integer;
    return;
  end if;

  select snapshot_row.provider, snapshot_row.profile_schema_version, snapshot_row.profile_redacted_at
  into snapshot_provider, snapshot_schema, snapshot_redacted_at
  from app.person_profile_snapshots as snapshot_row
  where snapshot_row.id = p_profile_snapshot_id and snapshot_row.person_id = p_person_id
  for share;
  if not found then
    return query select 'not_found'::text, null::integer, null::integer;
    return;
  end if;
  if snapshot_redacted_at is not null then
    return query select 'snapshot_redacted'::text, null::integer, null::integer;
    return;
  end if;

  select person_row.merged_into_person_id, person_row.current_profile_snapshot_id
  into person_merged_into, person_current_snapshot
  from app.people as person_row
  where person_row.id = p_person_id;
  if not found then
    return query select 'not_found'::text, null::integer, null::integer;
    return;
  end if;
  if person_merged_into is not null then
    return query select 'merged'::text, null::integer, null::integer;
    return;
  end if;
  if person_current_snapshot is distinct from p_profile_snapshot_id then
    return query select 'stale_snapshot'::text, null::integer, null::integer;
    return;
  end if;
  if not private.person_career_facts_snapshot_is_usable(
      snapshot_provider, snapshot_schema, snapshot_redacted_at)
    or not private.person_career_facts_payload_is_valid(snapshot_provider, p_facts)
  then
    return query select 'invalid_request'::text, null::integer, null::integer;
    return;
  end if;

  select facts_row.* into stored
  from app.person_career_facts as facts_row
  where facts_row.person_id = p_person_id
  for update;
  if found then
    if stored.rule_version > p_rule_version then
      return query select 'older_rule'::text, null::integer, null::integer;
      return;
    end if;
    if stored.profile_snapshot_id = p_profile_snapshot_id
      and stored.rule_version = p_rule_version
      and stored.figures_as_of >= p_figures_as_of
    then
      return query select 'unchanged'::text, null::integer, null::integer;
      return;
    end if;
  end if;

  begin
    insert into app.person_career_facts as facts_row (
      person_id, profile_snapshot_id, provider, profile_schema_version, rule_version, figures_as_of,
      build_status, history_truncated, stint_count, employer_count, current_stint_ordinal,
      months_at_current_employer, months_in_current_title, months_since_last_title_change,
      title_changes_at_current_employer, promotions_at_current_employer_heuristic,
      promoted_into_current_title_heuristic, built_at
    ) values (
      p_person_id, p_profile_snapshot_id, snapshot_provider, snapshot_schema::smallint, p_rule_version,
      p_figures_as_of,
      p_facts ->> 'buildStatus',
      (p_facts ->> 'historyTruncated')::boolean,
      pg_catalog.jsonb_array_length(p_facts -> 'stints'),
      (p_facts ->> 'employerCount')::numeric::smallint,
      (p_facts ->> 'currentStintOrdinal')::numeric::smallint,
      (p_facts ->> 'monthsAtCurrentEmployer')::numeric::integer,
      (p_facts ->> 'monthsInCurrentTitle')::numeric::integer,
      (p_facts ->> 'monthsSinceLastTitleChange')::numeric::integer,
      (p_facts ->> 'titleChangesAtCurrentEmployer')::numeric::smallint,
      (p_facts ->> 'promotionsAtCurrentEmployerHeuristic')::numeric::smallint,
      (p_facts ->> 'promotedIntoCurrentTitleHeuristic')::boolean,
      pg_catalog.transaction_timestamp()
    )
    on conflict (person_id) do update set
      profile_snapshot_id = excluded.profile_snapshot_id,
      provider = excluded.provider,
      profile_schema_version = excluded.profile_schema_version,
      rule_version = excluded.rule_version,
      figures_as_of = excluded.figures_as_of,
      build_status = excluded.build_status,
      history_truncated = excluded.history_truncated,
      stint_count = excluded.stint_count,
      employer_count = excluded.employer_count,
      current_stint_ordinal = excluded.current_stint_ordinal,
      months_at_current_employer = excluded.months_at_current_employer,
      months_in_current_title = excluded.months_in_current_title,
      months_since_last_title_change = excluded.months_since_last_title_change,
      title_changes_at_current_employer = excluded.title_changes_at_current_employer,
      promotions_at_current_employer_heuristic = excluded.promotions_at_current_employer_heuristic,
      promoted_into_current_title_heuristic = excluded.promoted_into_current_title_heuristic,
      built_at = excluded.built_at
    where facts_row.rule_version <= excluded.rule_version;
    get diagnostics upserted = row_count;
    if upserted = 0 then
      return query select 'older_rule'::text, null::integer, null::integer;
      return;
    end if;

    delete from app.person_employment_stints as stint_row where stint_row.person_id = p_person_id;
    insert into app.person_employment_stints (
      person_id, ordinal, source, source_index, provider, employer_name, provider_company_id,
      employer_domain, market_company_id, link_status, link_kind, title, function_key, seniority_min,
      seniority_max, start_month, start_precision, end_month, end_precision, is_current,
      employer_span_ordinal, title_ordinal, span_start_month, span_start_precision, span_end_month,
      span_end_precision, span_is_current
    )
    select p_person_id,
      (stint.value ->> 'ordinal')::numeric::smallint,
      stint.value ->> 'source',
      (stint.value ->> 'sourceIndex')::numeric::smallint,
      snapshot_provider,
      stint.value ->> 'employerName',
      stint.value ->> 'providerCompanyId',
      stint.value ->> 'employerDomain',
      link.market_company_id, link.link_status, link.link_kind,
      stint.value ->> 'title',
      stint.value ->> 'functionKey',
      stint.value ->> 'seniorityMin',
      stint.value ->> 'seniorityMax',
      (stint.value ->> 'startMonth')::date,
      stint.value ->> 'startPrecision',
      (stint.value ->> 'endMonth')::date,
      stint.value ->> 'endPrecision',
      (stint.value ->> 'isCurrent')::boolean,
      (stint.value ->> 'spanOrdinal')::numeric::smallint,
      (stint.value ->> 'titleOrdinal')::numeric::smallint,
      (stint.value ->> 'spanStartMonth')::date,
      stint.value ->> 'spanStartPrecision',
      (stint.value ->> 'spanEndMonth')::date,
      stint.value ->> 'spanEndPrecision',
      (stint.value ->> 'spanIsCurrent')::boolean
    from pg_catalog.jsonb_array_elements(p_facts -> 'stints') as stint(value)
    cross join lateral private.person_employment_stint_link(
      snapshot_provider, stint.value ->> 'providerCompanyId', stint.value ->> 'employerDomain'
    ) as link;
    get diagnostics written_stints = row_count;
  exception
    when check_violation or not_null_violation or string_data_right_truncation
      or numeric_value_out_of_range or invalid_text_representation or datetime_field_overflow
      or invalid_datetime_format or unique_violation
    then
      return query select 'invalid_request'::text, null::integer, null::integer;
      return;
  end;

  select pg_catalog.count(*) into linked_stints
  from app.person_employment_stints as stint_row
  where stint_row.person_id = p_person_id and stint_row.link_status = 'linked';

  return query select 'written'::text, written_stints, linked_stints;
end
$function$;

-- Deletes the facts of a person who can no longer have them: merged, or with no current snapshot or one that
-- is no longer usable. The stints go with them. A person who could still be built keeps their facts (kept),
-- so a delete asked for on stale evidence never removes good rows. Outcomes: deleted, kept, not_found.
create function private.delete_person_career_facts(p_person_id uuid)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  facts_person uuid;
  person_merged_into uuid;
  person_snapshot uuid;
  snapshot_usable boolean := false;
begin
  select facts_row.person_id into facts_person
  from app.person_career_facts as facts_row
  where facts_row.person_id = p_person_id
  for update;
  if not found then
    return query select 'not_found'::text;
    return;
  end if;

  select person_row.merged_into_person_id, person_row.current_profile_snapshot_id
  into person_merged_into, person_snapshot
  from app.people as person_row
  where person_row.id = p_person_id;

  if person_snapshot is not null then
    select private.person_career_facts_snapshot_is_usable(
      snapshot_row.provider, snapshot_row.profile_schema_version, snapshot_row.profile_redacted_at)
    into snapshot_usable
    from app.person_profile_snapshots as snapshot_row
    where snapshot_row.id = person_snapshot;
  end if;

  if person_merged_into is null and coalesce(snapshot_usable, false) then
    return query select 'kept'::text;
    return;
  end if;
  delete from app.person_career_facts as facts_row where facts_row.person_id = p_person_id;
  return query select 'deleted'::text;
end
$function$;

-- Re-reads the exact identifiers of the next p_limit stints after p_after and updates the ones whose
-- private.person_employment_stint_link answer differs from what they store. The window is the next p_limit
-- stints by primary key, taken first and before anything else is read, so a call looks at p_limit stints
-- however many are linked or unlinked. Inside the window a stint is a candidate when it is linked or in
-- conflict, or when an exact identifier of its provider company id or domain now exists; the link function
-- runs for the candidates and no others. The caller carries last_id, the last stint of the window, to the next
-- call, so a walk covers the table in steps that each stay inside a statement timeout. Rows another
-- transaction holds are locked skipping: they are counted in skipped_count, the cursor passes them and the
-- next walk reads them again. It takes no facts or snapshot lock. A null p_after is read as the smallest
-- uuid so the condition is a plain range on the key and stays one under a cached generic plan. p_limit is
-- 1 to 10000, else invalid_request. Outcomes: relinked (relinked_count stints were updated), unchanged (none
-- was updated; skipped_count says how many that needed updating were held), empty (no stint is left after
-- p_after), invalid_request. scanned_count is how many stints the window held.
create function private.relink_person_employment_stints(p_limit integer, p_after uuid)
returns table (
  outcome text,
  scanned_count integer,
  relinked_count integer,
  skipped_count integer,
  last_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  scanned integer;
  last_scanned uuid;
  differing integer;
  updated_count integer;
begin
  if p_limit is null or p_limit not between 1 and 10000 then
    return query select 'invalid_request'::text, null::integer, null::integer, null::integer, null::uuid;
    return;
  end if;

  with stint_window as materialized (
    select window_row.id, window_row.provider, window_row.provider_company_id,
      window_row.employer_domain, window_row.link_status, window_row.market_company_id,
      window_row.link_kind
    from app.person_employment_stints as window_row
    where window_row.id > coalesce(p_after, '00000000-0000-0000-0000-000000000000'::uuid)
    order by window_row.id
    limit p_limit
  ),
  differing_stints as materialized (
    select stint_row.id, link.link_status, link.market_company_id as company_id, link.link_kind
    from stint_window as stint_row
    cross join lateral private.person_employment_stint_link(
      stint_row.provider, stint_row.provider_company_id, stint_row.employer_domain) as link
    where (stint_row.link_status <> 'unlinked'
        or exists (
          select 1 from app.market_company_identifiers as identifier_row
          where identifier_row.kind = case stint_row.provider
              when 'crust' then 'crust_id' else 'exa_id' end
            and identifier_row.value = stint_row.provider_company_id)
        or exists (
          select 1 from app.market_company_identifiers as identifier_row
          where identifier_row.kind = 'domain'
            and identifier_row.value = stint_row.employer_domain))
      and (link.link_status, link.market_company_id, link.link_kind)
        is distinct from (stint_row.link_status, stint_row.market_company_id, stint_row.link_kind)
  ),
  held as materialized (
    select stint_row.id
    from app.person_employment_stints as stint_row
    where stint_row.id in (select differing_row.id from differing_stints as differing_row)
    order by stint_row.id
    for update of stint_row skip locked
  ),
  updated as (
    update app.person_employment_stints as stint_row set
      link_status = differing_row.link_status,
      market_company_id = differing_row.company_id,
      link_kind = differing_row.link_kind
    from differing_stints as differing_row
    join held as held_row on held_row.id = differing_row.id
    where stint_row.id = differing_row.id
    returning stint_row.id
  )
  select
    (select pg_catalog.count(*) from stint_window),
    (select last_window.id from stint_window as last_window order by last_window.id desc limit 1),
    (select pg_catalog.count(*) from differing_stints),
    (select pg_catalog.count(*) from updated)
  into scanned, last_scanned, differing, updated_count;

  if scanned = 0 then
    return query select 'empty'::text, 0, 0, 0, null::uuid;
    return;
  end if;
  return query select case when updated_count = 0 then 'unchanged' else 'relinked' end,
    scanned, updated_count, differing - updated_count, last_scanned;
end
$function$;

-- Where a walk stopped. p_walk is career_facts_derive or stint_relink, else invalid_request. The cursor is
-- null when the walk has not started, has just ended, or has no row yet. Outcomes: read, invalid_request.
create function private.read_career_facts_walk(p_walk text)
returns table (outcome text, after_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
begin
  if p_walk is null or p_walk not in ('career_facts_derive', 'stint_relink') then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;
  return query select 'read'::text,
    (select walk_row.after_id from app.career_facts_walks as walk_row where walk_row.walk = p_walk);
end
$function$;

-- Moves a walk's cursor from p_from, the cursor the caller's step started at, to p_to, the last id the
-- door's answer reported, or resets it to null when p_to is null, because the walk found no row left. It is
-- a compare-and-set: nothing moves unless the stored cursor is still p_from, so a retried step, or a second
-- run, answers stale and changes nothing, and a cursor can only move forward: p_to must sort after p_from.
-- The row is created on the first call. Outcomes: advanced, finished (reset to null), stale (the stored
-- cursor was not p_from, nothing changed), invalid_request (an unknown walk, or p_to not after p_from).
-- after_id is the cursor stored after the call.
create function private.advance_career_facts_walk(p_walk text, p_from uuid, p_to uuid)
returns table (outcome text, after_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  changed integer;
  stored uuid;
begin
  if p_walk is null or p_walk not in ('career_facts_derive', 'stint_relink')
    or (p_to is not null and p_from is not null and p_to <= p_from)
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  insert into app.career_facts_walks (walk) values (p_walk) on conflict (walk) do nothing;
  update app.career_facts_walks as walk_row set
    after_id = p_to,
    updated_at = pg_catalog.transaction_timestamp()
  where walk_row.walk = p_walk and walk_row.after_id is not distinct from p_from;
  get diagnostics changed = row_count;

  select walk_row.after_id into stored
  from app.career_facts_walks as walk_row where walk_row.walk = p_walk;
  return query select
    case when changed = 0 then 'stale' when p_to is null then 'finished' else 'advanced' end,
    stored;
end
$function$;

-- The employers that people list and no tracked company holds: stints that are unlinked or in conflict, of
-- people who are not merged, grouped by the provider and its company id, else the domain, else the lower-cased
-- name, with how many distinct people list each. Only groups of at least p_minimum_people people are returned,
-- the largest first, at most p_limit of them. has_conflict is whether any stint of the group is in conflict.
-- provider is null when the group spans providers. p_limit is 1 to 200 and p_minimum_people 1 to 1000, else no
-- rows. Counts and employer names only: no person is named.
create function private.read_unlinked_employer_counts(p_limit integer, p_minimum_people integer)
returns table (
  employer_key text,
  provider text,
  provider_company_id text,
  employer_domain text,
  employer_name text,
  person_count integer,
  has_conflict boolean
)
language sql
stable
security definer
set search_path = ''
as $function$
  select group_row.employer_key, group_row.provider, group_row.provider_company_id,
    group_row.employer_domain, group_row.employer_name, group_row.person_count, group_row.has_conflict
  from (
    select grouped.employer_key,
      case when pg_catalog.count(distinct grouped.provider) = 1 then pg_catalog.min(grouped.provider) end
        as provider,
      pg_catalog.min(grouped.provider_company_id) as provider_company_id,
      pg_catalog.min(grouped.employer_domain) as employer_domain,
      pg_catalog.min(grouped.employer_name) as employer_name,
      pg_catalog.count(distinct grouped.person_id)::integer as person_count,
      pg_catalog.bool_or(grouped.link_status = 'conflict') as has_conflict
    from (
      select stint_row.person_id, stint_row.provider, stint_row.provider_company_id,
        stint_row.employer_domain, stint_row.employer_name, stint_row.link_status,
        case
          when stint_row.provider_company_id is not null
            then stint_row.provider || ':' || stint_row.provider_company_id
          when stint_row.employer_domain is not null then 'domain:' || stint_row.employer_domain
          else 'name:' || pg_catalog.lower(pg_catalog.btrim(stint_row.employer_name))
        end as employer_key
      from app.person_employment_stints as stint_row
      join app.people as person_row on person_row.id = stint_row.person_id
      where stint_row.link_status <> 'linked'
        and person_row.merged_into_person_id is null
        and (stint_row.provider_company_id is not null
          or stint_row.employer_domain is not null
          or stint_row.employer_name is not null)
    ) as grouped
    group by grouped.employer_key
  ) as group_row
  where p_limit between 1 and 200
    and p_minimum_people between 1 and 1000
    and group_row.person_count >= p_minimum_people
  order by group_row.person_count desc, group_row.employer_key
  limit case when p_limit between 1 and 200 then p_limit else 0 end;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.person_employment_seniority_is_known(text) is
  'PRO-759. Whether a value is a level a stint''s seniority may hold: a Role Brain level or unknown. Read by a table check. Helper, granted to no runtime.';
comment on function private.person_career_month_is_valid(date, text) is
  'PRO-759. Whether a stint month and its precision are both null or a valid pair: the first of a month from year 1000 to 2100 as month, or a January first as year. Read by table checks. Helper, granted to no runtime.';
comment on function private.person_career_facts_snapshot_is_usable(text, integer, timestamptz) is
  'PRO-759. Whether a snapshot may carry career facts: unredacted, and a Crustdata profile of schema 3 or 4 or an Exa profile of schema 5. Helper, granted to no runtime.';
comment on function private.person_career_facts_figures_month_is_valid(date) is
  'PRO-759. Whether a date is the first day of the current UTC month or the one before, the months a figure may be counted to. Helper, granted to no runtime.';
comment on function private.person_employment_stint_link(text, text, text) is
  'PRO-759. The tracked company a stint''s provider company id and domain name: linked (one company, by the provider id before the domain), conflict (two or more companies) or unlinked. Reads identifiers only, never a name. Helper, granted to no runtime.';
comment on function private.career_history_scalar(jsonb, text) is
  'PRO-759. A JSON value when it has the given JSON type, else JSON null. Helper, granted to no runtime.';
comment on function private.career_history_entries(text, integer, jsonb) is
  'PRO-759. The jobs of one employment list of a snapshot as the claim door projects them: company id as text, canonical v4 domain, employer name, title and the two dates. At most 21 entries; nothing else of an entry is read. Helper, granted to no runtime.';
comment on function private.career_history_of_snapshot(text, integer, jsonb) is
  'PRO-759. The history a claim sends for one snapshot: provider, schema version, collection evidence and the two job lists. Never a name, school, location, text, link or contact detail. Helper, granted to no runtime.';
comment on function private.career_facts_json_keys_are(jsonb, text[]) is
  'PRO-759. Whether a JSON value is an object with exactly the given keys. Helper, granted to no runtime.';
comment on function private.career_facts_json_integer(jsonb, numeric, numeric) is
  'PRO-759. Whether a JSON value is a whole number from a minimum to a maximum. Helper, granted to no runtime.';
comment on function private.career_facts_json_text(jsonb, integer) is
  'PRO-759. Whether a JSON value is a trimmed string of 1 to a maximum number of characters. Helper, granted to no runtime.';
comment on function private.career_facts_json_month(jsonb, jsonb) is
  'PRO-759. Whether a JSON month and precision are both null or a valid stint month pair. Helper, granted to no runtime.';
comment on function private.person_career_facts_payload_is_valid(text, jsonb) is
  'PRO-759. Whether a built career facts payload may be stored for a snapshot of the given provider: exact keys, ranges, ordinals, span consistency and figure rules. Helper, granted to no runtime.';
comment on function private.delete_redacted_person_career_facts() is
  'PRO-759. Trigger function: deletes the career facts of a snapshot just redacted, and of its person when it is their current snapshot, in the redaction''s transaction. Granted to no runtime.';
comment on function private.claim_people_for_career_facts(integer, integer, integer, date, uuid) is
  'PRO-759. Looks at the next batch of people after a cursor in id order and names those whose career facts are missing or disagree with their state, with the history of the snapshot to build from (no name, school, location, text, link or contact detail). Reads at most its scan limit of people and takes no lock. Closed outcomes: claimed, none_due, done, invalid_request. Worker only.';
comment on function private.write_person_career_facts(uuid, uuid, integer, date, jsonb) is
  'PRO-759. Replaces a person''s career facts and stints from a built payload, linking each stint by exact identifier. Never raises for a business refusal. Closed outcomes: written, unchanged, stale_snapshot, merged, snapshot_redacted, older_rule, not_found, invalid_request. Worker only.';
comment on function private.delete_person_career_facts(uuid) is
  'PRO-759. Deletes the career facts of a person who is merged or has no usable current snapshot; keeps them otherwise. Closed outcomes: deleted, kept, not_found. Worker only.';
comment on function private.relink_person_employment_stints(integer, uuid) is
  'PRO-759. Re-reads the exact identifiers of the next window of stints after a cursor in id order, taken by primary key and no larger than its limit, and updates the linked, conflicting or now-matching ones that differ, skipping rows another transaction holds and counting them. Closed outcomes: relinked, unchanged, empty, invalid_request. Worker only.';
comment on function private.read_career_facts_walk(text) is
  'PRO-759. Where a walk over the people or the stints last stopped; null at its start. Closed outcomes: read, invalid_request. Worker only.';
comment on function private.advance_career_facts_walk(text, uuid, uuid) is
  'PRO-759. Compare-and-set of a walk cursor: moves it forward from the cursor a step started at, or resets it when the walk ended. A retried step changes nothing. Closed outcomes: advanced, finished, stale, invalid_request. Worker only.';
comment on function private.read_unlinked_employer_counts(integer, integer) is
  'PRO-759. The employers listed by at least a minimum number of people that no tracked company holds, with a person count and whether any stint is in conflict. Counts and employer names only. No rows for a limit outside 1 to 200 or a minimum outside 1 to 1000. Worker only.';

revoke all privileges on function
  private.person_employment_seniority_is_known(text),
  private.person_career_month_is_valid(date, text),
  private.person_career_facts_snapshot_is_usable(text, integer, timestamptz),
  private.person_career_facts_figures_month_is_valid(date),
  private.person_employment_stint_link(text, text, text),
  private.career_history_scalar(jsonb, text),
  private.career_history_entries(text, integer, jsonb),
  private.career_history_of_snapshot(text, integer, jsonb),
  private.career_facts_json_keys_are(jsonb, text[]),
  private.career_facts_json_integer(jsonb, numeric, numeric),
  private.career_facts_json_text(jsonb, integer),
  private.career_facts_json_month(jsonb, jsonb),
  private.person_career_facts_payload_is_valid(text, jsonb),
  private.delete_redacted_person_career_facts(),
  private.claim_people_for_career_facts(integer, integer, integer, date, uuid),
  private.write_person_career_facts(uuid, uuid, integer, date, jsonb),
  private.delete_person_career_facts(uuid),
  private.relink_person_employment_stints(integer, uuid),
  private.read_unlinked_employer_counts(integer, integer),
  private.read_career_facts_walk(text),
  private.advance_career_facts_walk(text, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader;

grant execute on function
  private.claim_people_for_career_facts(integer, integer, integer, date, uuid),
  private.write_person_career_facts(uuid, uuid, integer, date, jsonb),
  private.delete_person_career_facts(uuid),
  private.relink_person_employment_stints(integer, uuid),
  private.read_unlinked_employer_counts(integer, integer),
  private.read_career_facts_walk(text),
  private.advance_career_facts_walk(text, uuid, uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 7. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature record;
  role_name text;
  table_name text;
begin
  foreach table_name in array array['person_career_facts', 'person_employment_stints', 'career_facts_walks'] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
    then
      raise exception 'A career facts table lacks row-level security: %', table_name;
    end if;
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_dataset_reader', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if (role_name = 'public' or exists (
          select 1 from pg_catalog.pg_roles as role_row where role_row.rolname = role_name))
        and pg_catalog.has_table_privilege(
          role_name, 'app.' || table_name,
          'select, insert, update, delete, truncate, references, trigger')
      then
        raise exception 'A career facts table grant is wrong: % for %', table_name, role_name;
      end if;
    end loop;
  end loop;

  if not exists (
      select 1 from pg_catalog.pg_trigger as trigger_row
      where trigger_row.tgrelid = 'app.person_profile_snapshots'::pg_catalog.regclass
        and trigger_row.tgname = 'person_profile_snapshots_career_facts_redaction'
        and not trigger_row.tgisinternal
        and trigger_row.tgenabled = 'O'
        and trigger_row.tgqual is not null)
  then
    raise exception 'The career facts redaction trigger is missing.';
  end if;

  for function_signature in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as function_name
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and (proc_row.proname like '%person\_career%'
        or proc_row.proname like '%person\_employment%'
        or proc_row.proname like 'career\_facts\_%'
        or proc_row.proname like 'career\_history\_%'
        or proc_row.proname like '%career\_facts\_walk%'
        or proc_row.proname in (
          'claim_people_for_career_facts', 'read_unlinked_employer_counts',
          'delete_redacted_person_career_facts'))
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, function_signature.signature, 'EXECUTE') <> (
        role_name = 'provena_worker' and function_signature.function_name in (
          'claim_people_for_career_facts', 'write_person_career_facts',
          'delete_person_career_facts', 'relink_person_employment_stints',
          'read_unlinked_employer_counts', 'read_career_facts_walk',
          'advance_career_facts_walk'))
      then
        raise exception 'A career facts function grant is wrong: % for %',
          function_signature.signature, role_name;
      end if;
    end loop;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'claim_people_for_career_facts', 'write_person_career_facts',
          'delete_person_career_facts', 'relink_person_employment_stints',
          'read_unlinked_employer_counts', 'read_career_facts_walk',
          'advance_career_facts_walk')) <> 7
  then
    raise exception 'A career facts door is missing.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_class as class_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = class_row.relnamespace
    where namespace_row.nspname = 'app'
      and (class_row.relname like 'person\_career\_facts%'
        or class_row.relname like 'person\_employment\_stints%')
      and pg_catalog.char_length(class_row.relname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid in (
      'app.person_career_facts'::pg_catalog.regclass,
      'app.person_employment_stints'::pg_catalog.regclass)
      and pg_catalog.char_length(constraint_row.conname::text) >= 63
  ) or exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where (proc_row.proname like '%person\_career%' or proc_row.proname like 'career\_%'
        or proc_row.proname like '%person\_employment%')
      and pg_catalog.char_length(proc_row.proname::text) >= 63
  ) then
    raise exception 'A career facts identifier is too long.';
  end if;
end
$check$;

-- Purely additive for a deployed build: three new tables, a trigger that acts only when a snapshot is
-- redacted, helpers and seven doors that only this release's worker calls. A deployed worker never calls
-- them, but the worker of this release does and would fail on an older database, so the worker's minimum
-- moves to this revision. The ledger's floor and the web minimum stay where the previous head left them.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129171438', '20261129125525', null);

reset search_path;
reset role;

commit;
