begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-752. Direct and peer company tracking, and the identifiers that link a company across providers.
-- Nothing deployed calls the new doors yet.
--
-- A company entered the market tracker only through a Role's target list. Now a Member can ask for a
-- company by name or domain (entry reason member) and a job can ask for a peer company with a daily
-- limit (entry reason peer). A request is matched against the identifiers already stored before
-- anything is paid for: a Member's domain, and a peer's Crustdata id or domain. Otherwise Exa confirms
-- the company through the existing confirmation rule, one lookup per request, paid from the talent
-- intelligence cap under the purpose company_lookup. The paid call is fenced as every market job is:
-- the begin door writes the dispatching state and the reservation in one transaction before the call,
-- and a lookup a crash left behind is settled as interrupted and never sent again.
--
-- Identifiers: app.market_company_identifiers holds a company's Exa id, Crustdata id and domains, and
-- each (kind, value) belongs to one company. Two records are the same company only on an exact
-- identifier or an exact normalised host. When two companies claim one identifier a row of
-- app.market_company_identifier_conflicts records it for a Member to resolve and nothing is linked. An
-- ordinary trigger on app.market_companies keeps the rows in step, and the daily dormancy pass repairs
-- what it skipped. The attach helper takes a try-advisory lock on the identifier and a skip-locked key
-- share on the company rows it writes against, so it never waits on another transaction and cannot
-- close a cycle with the doors that lock market rows.
--
-- Member tracking: tracked_by_member_id on a market company keeps it from going dormant while a Member
-- tracks it, the way a Role pointing at it does. Any active Member may stop it.
--
-- Doors:
--   worker: private.request_market_company_peer_tracking, private.find_market_company_by_identifier,
--     private.claim_market_tracking_request, private.begin_market_tracking_lookup,
--     private.record_market_tracking_lookup, private.fail_market_tracking_request,
--     private.dead_letter_market_tracking_request
--   web (active Member): private.request_market_company_tracking,
--     private.untrack_market_company_by_member, private.load_market_tracking_request,
--     private.load_market_company_identifier_conflicts,
--     private.resolve_market_company_identifier_conflict
--   replaced bodies: private.track_market_company (accepts member), private.settle_market_company_tracking
--     (a Member-tracked company stays tracked, and the pass repairs identifiers)

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.market_companies') is null
    or pg_catalog.to_regclass('app.market_refresh_runs') is null
    or pg_catalog.to_regclass('app.job_runs') is null
    or pg_catalog.to_regclass('app.outbox_events') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.talent_intelligence_policy_versions') is null
    or pg_catalog.to_regclass('app.talent_intelligence_spend_reservations') is null
    or pg_catalog.to_regprocedure('private.track_market_company(text,text,text,text)') is null
    or pg_catalog.to_regprocedure('private.settle_market_company_tracking(date)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_market_targets(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_company_domain_key(text)') is null
    or pg_catalog.to_regprocedure('private.is_employer_identity_domain(text)') is null
    or pg_catalog.to_regprocedure('private.reserve_talent_intelligence_spend(text,text,bigint)') is null
    or pg_catalog.to_regprocedure('private.settle_talent_intelligence_spend(uuid,text,bigint,boolean)') is null
    or pg_catalog.to_regprocedure('private.current_talent_intelligence_policy()') is null
  then
    raise exception 'The company tracking prerequisites are missing.';
  end if;
  if pg_catalog.to_regclass('app.market_company_identifiers') is not null
    or pg_catalog.to_regclass('app.market_company_identifier_conflicts') is not null
    or pg_catalog.to_regclass('app.market_tracking_requests') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname in ('tracked_by_member_id', 'tracked_by_member_at')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.talent_intelligence_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in ('company_lookup_reserve_micro_usd', 'peer_tracking_daily_limit')
        and not attribute_row.attisdropped)
  then
    raise exception 'A company tracking object already exists.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Talent intelligence policy and spend purpose
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so version
-- 1 and every later version read these values without an update.
alter table app.talent_intelligence_policy_versions
  add column company_lookup_reserve_micro_usd bigint not null default 7000,
  add column peer_tracking_daily_limit smallint not null default 25,
  add constraint talent_intelligence_policy_versions_lookup_reserve_check check (
    company_lookup_reserve_micro_usd between 1 and 1000000),
  add constraint talent_intelligence_policy_versions_peer_limit_check check (
    peer_tracking_daily_limit between 0 and 1000);

comment on column app.talent_intelligence_policy_versions.company_lookup_reserve_micro_usd is
  'PRO-752. What one Exa company lookup holds against the talent intelligence cap until its cost is reported, in millionths of a US dollar. 7000 is the price of a five-result lookup.';
comment on column app.talent_intelligence_policy_versions.peer_tracking_daily_limit is
  'PRO-752. How many peer tracking requests may be queued for a lookup in one UTC day; 0 stops peer tracking. Identifier matches and requests that ended unsent do not count. Read when a request is made.';

create or replace function private.talent_intelligence_spend_purpose_is_known(p_purpose text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(
    p_purpose in ('company_enrichment', 'role_study', 'profile_refresh', 'company_lookup'), false);
$function$;

create or replace function private.talent_intelligence_policy_limits()
returns table (ordinal integer, setting_key text, kind text, minimum numeric, maximum numeric)
language sql
immutable
security definer
set search_path = ''
as $function$
  select limit_row.ordinal, limit_row.setting_key, limit_row.kind, limit_row.minimum, limit_row.maximum
  from (values
    (1, 'daily_cap_micro_usd', 'integer', 1000000, 500000000),
    (2, 'reservation_timeout_minutes', 'integer', 5, 1440),
    (3, 'company_lookup_reserve_micro_usd', 'integer', 1000, 100000),
    (4, 'peer_tracking_daily_limit', 'integer', 0, 200)
  ) as limit_row (ordinal, setting_key, kind, minimum, maximum)
  order by limit_row.ordinal;
$function$;

comment on function private.talent_intelligence_spend_purpose_is_known(text) is
  'PRO-750. Whether a purpose is on the closed list of what a paid talent intelligence call may be reserved for: company_enrichment, role_study, profile_refresh. The reservation table''s check and the reserve door read it. A later ticket replaces the body to widen the list and never narrows it. Helper, granted to no runtime. PRO-752 widened the list with company_lookup.';
comment on function private.talent_intelligence_policy_limits() is
  'PRO-750. The inclusive limits of every setting a Member may change, in the column order of app.talent_intelligence_policy_versions: the setting, its kind (integer) and its minimum and maximum. The domain''s talentIntelligencePolicySettings holds the same table. The table check of app.talent_intelligence_policy_changes reads it, and a restore checks every row again, so raising a minimum or lowering a maximum needs a migration that first deals with the change rows already written, or an older backup would no longer restore. Widening a limit is safe. Helper, granted to no runtime. PRO-752 added the company lookup reserve and the peer tracking daily limit.';

-- ---------------------------------------------------------------------------
-- 2. Entry reason and Member tracking on a market company
-- ---------------------------------------------------------------------------

alter table app.market_companies
  drop constraint market_companies_entry_reason_check,
  add constraint market_companies_entry_reason_check check (
    entry_reason in ('role_target', 'peer', 'news_event', 'member')),
  add column tracked_by_member_id uuid,
  add column tracked_by_member_at timestamptz,
  add constraint market_companies_tracked_by_member_fkey
    foreign key (tracked_by_member_id) references app.members (id) on delete restrict,
  add constraint market_companies_member_tracking_check check (
    (tracked_by_member_id is null) = (tracked_by_member_at is null));

comment on table app.market_companies is
  'PRO-652, PRO-752. One row per Exa company id that a switched-on Role lists, a Member tracks directly, a job names as a peer or a later signal names, kept once however many ask. Written only by private.track_market_company, the dormancy pass and the talent intelligence tracking doors. Whether a Role points at a company is derived by joining the target list (private.autonomous_sourcing_market_targets) and is never stored here. This table neither reads nor is read by company_facts, company_headcount_history or company_funding_rounds: those are a 30-day evaluator cache and a miss overwrites a row with nulls. Its identifiers live in app.market_company_identifiers. Holds company names and domains, no personal data.';
comment on column app.market_companies.entry_reason is
  'Why the row was first written: role_target for a company a Role lists, news_event for one the news research named, member for one a Member asked to track and peer for one a job asked for. Set on insert and never changed.';
comment on column app.market_companies.tracked_by_member_id is
  'PRO-752. The Member whose direct tracking keeps the company tracked. Cleared when a Member stops it. The dormancy pass treats a non-null value like a Role pointing at the company. The first Member to track a company is kept when a second asks.';
comment on column app.market_companies.tracked_by_member_at is
  'PRO-752. When tracked_by_member_id was set. Null exactly when it is null.';

-- Copied from the migration that created it, with one change: a company may enter as member.
create or replace function private.track_market_company(
  p_exa_company_id text,
  p_name text,
  p_domain text,
  p_entry_reason text
)
returns table (outcome text, market_company_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  tracked_time timestamptz := pg_catalog.transaction_timestamp();
  new_id uuid;
  changed_id uuid;
  previous_status text;
begin
  if p_exa_company_id is null
    or pg_catalog.btrim(p_exa_company_id) = ''
    or pg_catalog.char_length(p_exa_company_id) > 64
    or p_name is null
    or pg_catalog.char_length(pg_catalog.btrim(p_name)) not between 1 and 300
    or (p_domain is not null and (
      pg_catalog.btrim(p_domain) = '' or pg_catalog.char_length(p_domain) > 253))
    or p_entry_reason is null
    or p_entry_reason not in ('role_target', 'peer', 'news_event', 'member')
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  insert into app.market_companies as company_row (
    exa_company_id, name, domain, entry_reason, tracking_status, tracking_changed_at,
    created_at, updated_at
  ) values (
    p_exa_company_id, p_name, p_domain, p_entry_reason, 'tracked', tracked_time,
    tracked_time, tracked_time
  )
  on conflict (exa_company_id) do nothing
  returning company_row.id into new_id;
  if new_id is not null then
    return query select 'tracked'::text, new_id;
    return;
  end if;

  update app.market_companies as company_row set
    tracking_status = 'tracked',
    tracking_changed_at = case when locked.tracking_status = 'dormant'
      then tracked_time else company_row.tracking_changed_at end,
    quiet_since = null,
    lock_version = company_row.lock_version + 1,
    updated_at = tracked_time
  from (
    select market_row.id, market_row.tracking_status
    from app.market_companies as market_row
    where market_row.exa_company_id = p_exa_company_id
    for update
  ) as locked
  where company_row.id = locked.id
    and (company_row.tracking_status = 'dormant' or company_row.quiet_since is not null)
  returning company_row.id, locked.tracking_status into changed_id, previous_status;
  if changed_id is not null then
    return query select
      case when previous_status = 'dormant' then 'revived' else 'already_tracked' end::text,
      changed_id;
    return;
  end if;

  return query select 'already_tracked'::text, market_row.id
  from app.market_companies as market_row
  where market_row.exa_company_id = p_exa_company_id;
end
$function$;

comment on function private.track_market_company(text, text, text, text) is
  'PRO-652, PRO-752. Tracks one company by its Exa id: inserted as tracked, brought back from dormant (revived), or left as it is with any quiet day cleared (already_tracked). The entry reason is one of role_target, peer, news_event and member. Never raises: an input that fails the table''s own checks answers invalid_request and writes nothing. Closed outcomes: tracked, revived, already_tracked, invalid_request. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 3. Tables
-- ---------------------------------------------------------------------------

-- Whether a value is a well-formed identifier of its kind. An Exa or Crustdata id is trimmed, 1 to 64
-- characters, as the market company's own columns allow, so a fixture id passes. A domain is the exact
-- normalised host of an employer, the form private.autonomous_sourcing_company_domain_key returns and
-- private.is_employer_identity_domain accepts, and never a registrable reduction of it.
create function private.market_company_identifier_value_is_valid(p_kind text, p_value text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(case p_kind
    when 'domain' then
      p_value = private.autonomous_sourcing_company_domain_key(p_value)
      and private.is_employer_identity_domain(p_value)
    when 'exa_id' then
      pg_catalog.btrim(p_value) = p_value
      and pg_catalog.char_length(p_value) between 1 and 64
    when 'crust_id' then
      pg_catalog.btrim(p_value) = p_value
      and pg_catalog.char_length(p_value) between 1 and 64
    else false
  end, false);
$function$;

create table app.market_company_identifiers (
  id uuid not null default pg_catalog.gen_random_uuid(),
  market_company_id uuid not null,
  kind text not null,
  value text not null,
  source text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint market_company_identifiers_pkey primary key (id),
  constraint market_company_identifiers_company_fkey
    foreign key (market_company_id) references app.market_companies (id) on delete cascade,
  constraint market_company_identifiers_kind_value_key unique (kind, value),
  constraint market_company_identifiers_kind_check check (
    kind in ('exa_id', 'crust_id', 'domain')),
  constraint market_company_identifiers_source_check check (
    source in ('backfill', 'market_row', 'request', 'repair', 'member')),
  constraint market_company_identifiers_value_check check (
    private.market_company_identifier_value_is_valid(kind, value)),
  constraint market_company_identifiers_lock_version_check check (lock_version >= 0)
);

comment on table app.market_company_identifiers is
  'PRO-752. The identifiers that link one tracked market company across providers: its Exa company id, its Crustdata company id and its domains. Each (kind, value) belongs to one company, so a lookup by any identifier finds at most one company, and a company has exactly one Exa id. Written only by private.attach_market_company_identifier and the conflict resolve door, with the rows deleted along with their company. Holds company ids and hosts, no personal data.';
comment on column app.market_company_identifiers.kind is
  'exa_id, crust_id or domain.';
comment on column app.market_company_identifiers.value is
  'The identifier. An id is trimmed, 1 to 64 characters. A domain is the exact normalised host (no scheme, www, port or path), never reduced to its registrable domain, so eu.acme.com and acme.com are two identifiers.';
comment on column app.market_company_identifiers.source is
  'Who wrote the row: backfill (the migration), market_row (the trigger on the company row), request (a tracking request), repair (the daily dormancy pass) or member (a Member moved it by resolving a conflict).';

create index market_company_identifiers_company_idx
  on app.market_company_identifiers (market_company_id);
create unique index market_company_identifiers_one_exa_key
  on app.market_company_identifiers (market_company_id)
  where kind = 'exa_id';

create table app.market_tracking_requests (
  id uuid not null default pg_catalog.gen_random_uuid(),
  entry_reason text not null,
  idempotency_key text not null,
  requested_by_member_id uuid,
  name text,
  domain text,
  crust_company_id text,
  status text not null default 'pending',
  result_code text,
  lookup_queued boolean not null,
  lookup_attempts smallint not null default 0,
  job_run_id uuid,
  reservation_id uuid,
  market_company_id uuid,
  exa_company_id text,
  crust_linked boolean,
  cost_micro_usd bigint,
  cost_reported boolean,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  lock_version bigint not null default 0,
  constraint market_tracking_requests_pkey primary key (id),
  constraint market_tracking_requests_key_key unique (idempotency_key),
  constraint market_tracking_requests_job_key unique (job_run_id),
  constraint market_tracking_requests_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint market_tracking_requests_job_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint market_tracking_requests_reservation_fkey
    foreign key (reservation_id) references app.talent_intelligence_spend_reservations (id)
    on delete restrict,
  constraint market_tracking_requests_company_fkey
    foreign key (market_company_id) references app.market_companies (id) on delete cascade,
  constraint market_tracking_requests_entry_reason_check check (
    entry_reason in ('member', 'peer')),
  constraint market_tracking_requests_key_check check (
    pg_catalog.char_length(idempotency_key) between 1 and 200),
  constraint market_tracking_requests_requester_check check (
    (entry_reason = 'member') = (requested_by_member_id is not null)),
  constraint market_tracking_requests_name_check check (
    name is null
    or (pg_catalog.btrim(name) = name and pg_catalog.char_length(name) between 1 and 300)),
  constraint market_tracking_requests_domain_check check (
    domain is null or private.market_company_identifier_value_is_valid('domain', domain)),
  constraint market_tracking_requests_crust_check check (
    crust_company_id is null or crust_company_id ~ '^[1-9][0-9]{0,18}$'),
  constraint market_tracking_requests_subject_check check (
    (entry_reason <> 'peer' or name is not null)
    and (entry_reason = 'peer' or crust_company_id is null)
    and (name is not null or domain is not null)),
  constraint market_tracking_requests_status_check check (
    status in ('pending', 'dispatching', 'tracked', 'not_confirmed', 'conflict', 'failed',
      'not_sent')),
  constraint market_tracking_requests_result_check check (
    (status in ('pending', 'dispatching') and result_code is null and settled_at is null)
    or (status = 'tracked' and result_code in ('identifier_match', 'confirmed')
      and settled_at is not null)
    or (status = 'not_confirmed' and result_code in ('not_matched', 'ambiguous')
      and settled_at is not null)
    or (status = 'conflict' and result_code = 'identifier_conflict' and settled_at is not null)
    or (status = 'failed' and result_code in ('provider_failed', 'lookup_interrupted')
      and settled_at is not null)
    or (status = 'not_sent' and result_code in (
      'retries_exhausted', 'configuration_unavailable', 'query_refused', 'gate_unavailable',
      'gate_busy', 'cap_reached', 'provider_rate_limited', 'provider_unavailable',
      'provider_not_configured', 'provider_authentication_failed',
      'provider_credits_exhausted', 'provider_not_entitled')
      and settled_at is not null)),
  constraint market_tracking_requests_tracked_check check (
    status <> 'tracked' or market_company_id is not null),
  constraint market_tracking_requests_dispatching_check check (
    status <> 'dispatching' or reservation_id is not null),
  constraint market_tracking_requests_queue_check check (
    lookup_queued = (job_run_id is not null)),
  constraint market_tracking_requests_attempts_check check (
    lookup_attempts between 0 and 3),
  constraint market_tracking_requests_exa_check check (
    exa_company_id is null or pg_catalog.char_length(exa_company_id) between 1 and 64),
  constraint market_tracking_requests_cost_check check (
    cost_micro_usd is null or cost_micro_usd between 0 and 1000000000),
  constraint market_tracking_requests_lock_version_check check (lock_version >= 0)
);

comment on table app.market_tracking_requests is
  'PRO-752. One row per request to track a company directly: a Member asked by name or domain (member) or a job asked for a peer company (peer). The request is either answered from stored identifiers when it is made (tracked, identifier_match, or conflict) or queued as a job that asks Exa once, fenced as every market job is: dispatching holds the reservation before the paid call, and a lookup a crash left behind ends failed with lookup_interrupted and is never sent again. idempotency_key is the caller''s own key, prefixed with the Member id for a Member, and unique for all time. Written only by the tracking doors. The name and domain are company text a Member typed or a job named, kept after the request settles, and never enter an event, a log or an audit row. No personal data.';
comment on column app.market_tracking_requests.entry_reason is
  'member or peer: the entry reason the company takes if the request tracks a new one.';
comment on column app.market_tracking_requests.requested_by_member_id is
  'The Member who asked. Set exactly for a member request.';
comment on column app.market_tracking_requests.crust_company_id is
  'The Crustdata company id a peer request carries, digits with no leading zero. Attached to the confirmed company only when the request''s domain equals the company''s domain. Never returned by a web door.';
comment on column app.market_tracking_requests.status is
  'pending until its job begins, dispatching while a reservation holds a lookup that may have been sent, then tracked, not_confirmed (Exa found no company the rule accepts), conflict (the identifiers named two companies), failed (the answer is unknown, or a crash interrupted the lookup) or not_sent (the lookup never reached Exa).';
comment on column app.market_tracking_requests.result_code is
  'The closed reason a request ended, paired with its status by a check. Null while pending or dispatching.';
comment on column app.market_tracking_requests.lookup_queued is
  'Whether the request queued an Exa lookup job. False for a request answered from identifiers. Equals job_run_id is not null.';
comment on column app.market_tracking_requests.lookup_attempts is
  'How many times the begin door reserved a lookup for the request, at most 3. Each attempt has its own reservation key.';
comment on column app.market_tracking_requests.exa_company_id is
  'The Exa id Exa confirmed. Null unless a lookup resolved a company.';
comment on column app.market_tracking_requests.crust_linked is
  'For a peer request that carried a Crustdata id and was confirmed by a lookup: whether the id was attached to the confirmed company. Null otherwise.';
comment on column app.market_tracking_requests.cost_micro_usd is
  'What the lookup cost, in millionths of a US dollar. Null before a lookup settles.';
comment on column app.market_tracking_requests.cost_reported is
  'Whether the provider reported the cost. False for the reserve charged to an interrupted lookup. Null before a lookup settles.';

create index market_tracking_requests_queued_idx
  on app.market_tracking_requests (entry_reason, created_at)
  where lookup_queued;
create index market_tracking_requests_open_idx
  on app.market_tracking_requests (status)
  where status in ('pending', 'dispatching');

create table app.market_company_identifier_conflicts (
  id uuid not null default pg_catalog.gen_random_uuid(),
  kind text not null,
  value text not null,
  holder_market_company_id uuid not null,
  claimant_market_company_id uuid not null,
  source text not null,
  request_id uuid,
  status text not null default 'open',
  resolution text,
  resolved_by_member_id uuid,
  resolved_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint market_company_identifier_conflicts_pkey primary key (id),
  constraint market_company_identifier_conflicts_holder_fkey
    foreign key (holder_market_company_id) references app.market_companies (id)
    on delete cascade,
  constraint market_company_identifier_conflicts_claimant_fkey
    foreign key (claimant_market_company_id) references app.market_companies (id)
    on delete cascade,
  constraint market_company_identifier_conflicts_request_fkey
    foreign key (request_id) references app.market_tracking_requests (id) on delete cascade,
  constraint market_company_identifier_conflicts_resolver_fkey
    foreign key (resolved_by_member_id) references app.members (id) on delete restrict,
  constraint market_company_identifier_conflicts_kind_check check (
    kind in ('exa_id', 'crust_id', 'domain')),
  constraint market_company_identifier_conflicts_value_check check (
    private.market_company_identifier_value_is_valid(kind, value)),
  constraint market_company_identifier_conflicts_parties_check check (
    holder_market_company_id <> claimant_market_company_id),
  constraint market_company_identifier_conflicts_source_check check (
    source in ('backfill', 'market_row', 'request', 'repair')),
  constraint market_company_identifier_conflicts_status_check check (
    status in ('open', 'resolved')),
  constraint market_company_identifier_conflicts_resolution_check check (
    (status = 'open' and resolution is null and resolved_by_member_id is null
      and resolved_at is null)
    or (status = 'resolved' and resolution in ('kept_holder', 'moved_to_claimant')
      and resolved_by_member_id is not null and resolved_at is not null)),
  constraint market_company_identifier_conflicts_move_check check (
    resolution is distinct from 'moved_to_claimant' or kind in ('crust_id', 'domain')),
  constraint market_company_identifier_conflicts_lock_version_check check (lock_version >= 0)
);

comment on table app.market_company_identifier_conflicts is
  'PRO-752. One row each time a company claimed an identifier another company already holds. Nothing is linked while a conflict is open: the holder keeps the identifier and a Member decides, from the list and resolve doors, to keep it there or move it to the claimant (never an Exa id). A resolved conflict is final for that pair of companies and value, so the repair does not reopen it in either direction. Deleted along with either company. Holds company ids and hosts, no personal data.';
comment on column app.market_company_identifier_conflicts.holder_market_company_id is
  'The company that held the identifier when the claim was made.';
comment on column app.market_company_identifier_conflicts.claimant_market_company_id is
  'The company that claimed it.';
comment on column app.market_company_identifier_conflicts.source is
  'Where the conflict was first seen: backfill, market_row (the trigger), request (a peer request that named two companies) or repair (the daily dormancy pass).';
comment on column app.market_company_identifier_conflicts.request_id is
  'The tracking request that found the conflict, when one did.';
comment on column app.market_company_identifier_conflicts.resolution is
  'kept_holder or moved_to_claimant, set exactly when the conflict is resolved. A move is allowed for a Crustdata id or a domain only.';

create unique index market_company_identifier_conflicts_open_key
  on app.market_company_identifier_conflicts (kind, value, claimant_market_company_id)
  where status = 'open';
create index market_company_identifier_conflicts_status_idx
  on app.market_company_identifier_conflicts (status, created_at);

-- The shape of a tracking request's job run: the claim token is set exactly while it is processing, so
-- a leased job is never observed half-claimed.
alter table app.job_runs
  add constraint job_runs_market_tracking_request_shape_check check (
    job_type <> 'track-market-company-v1' or (
      workload_lane = 'interactive'
      and subject_type = 'market_tracking_request'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and refresh_bucket is null
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_market_tracking_request_shape_check;

-- ---------------------------------------------------------------------------
-- 4. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'market_company_identifier_conflicts', 'market_company_identifiers',
    'market_tracking_requests'
  ] loop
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
-- 5. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Attaches one identifier to a company and never raises on data: a value that is no identifier of its
-- kind answers skipped_invalid, and so does a second Exa id for a company that has one. The try
-- advisory lock on the identifier is taken without waiting, and so are the key-share locks on the
-- company rows the write is checked against, because the caller already holds the company's market
-- row (the trigger on a company row, the record door, the repair loop) and a wait here could close a
-- cycle with a door that locks market rows in another order. A busy identifier answers skipped_busy
-- and writes nothing: the daily repair attaches it. No holder inserts the row (attached). The company
-- itself as holder is already_attached. Another company as holder records one conflict, unless an
-- open conflict of this claimant exists or a resolved one exists for these two companies and this
-- value in either direction, because a resolved pair is final. Nothing moves and no existing row is
-- changed. A request id is stored on a conflict it finds.
create function private.attach_market_company_identifier(
  p_market_company_id uuid,
  p_kind text,
  p_value text,
  p_source text,
  p_request_id uuid
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  identifier_value text;
  holder_record app.market_company_identifiers%rowtype;
begin
  if p_market_company_id is null
    or p_kind is null or p_kind not in ('exa_id', 'crust_id', 'domain')
    or p_source is null
    or p_source not in ('backfill', 'market_row', 'request', 'repair', 'member')
  then
    return 'skipped_invalid';
  end if;

  identifier_value := case p_kind
    when 'domain' then private.autonomous_sourcing_company_domain_key(p_value)
    else pg_catalog.btrim(p_value)
  end;
  if identifier_value is null
    or not private.market_company_identifier_value_is_valid(p_kind, identifier_value)
  then
    return 'skipped_invalid';
  end if;

  if not exists (
    select 1 from app.market_companies as company_row
    where company_row.id = p_market_company_id)
  then
    return 'skipped_invalid';
  end if;
  if p_kind = 'exa_id' and exists (
    select 1 from app.market_company_identifiers as identifier_row
    where identifier_row.market_company_id = p_market_company_id
      and identifier_row.kind = 'exa_id'
      and identifier_row.value <> identifier_value)
  then
    return 'skipped_invalid';
  end if;

  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
    'market-company-identifier:' || p_kind || ':' || identifier_value, 0))
  then
    return 'skipped_busy';
  end if;
  perform 1 from app.market_companies as company_row
  where company_row.id = p_market_company_id
  for key share skip locked;
  if not found then
    return 'skipped_busy';
  end if;

  select identifier_row.* into holder_record
  from app.market_company_identifiers as identifier_row
  where identifier_row.kind = p_kind and identifier_row.value = identifier_value;

  if holder_record.id is null then
    begin
      insert into app.market_company_identifiers (market_company_id, kind, value, source)
      values (p_market_company_id, p_kind, identifier_value, p_source);
    exception when unique_violation then
      return 'skipped_busy';
    end;
    return 'attached';
  end if;
  if holder_record.market_company_id = p_market_company_id then
    return 'already_attached';
  end if;

  if exists (
    select 1 from app.market_company_identifier_conflicts as conflict_row
    where conflict_row.kind = p_kind and conflict_row.value = identifier_value
      and ((conflict_row.status = 'open'
          and conflict_row.claimant_market_company_id = p_market_company_id)
        or (conflict_row.status = 'resolved'
          and ((conflict_row.holder_market_company_id = holder_record.market_company_id
              and conflict_row.claimant_market_company_id = p_market_company_id)
            or (conflict_row.holder_market_company_id = p_market_company_id
              and conflict_row.claimant_market_company_id
                = holder_record.market_company_id)))))
  then
    return 'conflict';
  end if;

  perform 1 from app.market_companies as company_row
  where company_row.id = holder_record.market_company_id
  for key share skip locked;
  if not found then
    return 'skipped_busy';
  end if;
  begin
    insert into app.market_company_identifier_conflicts (
      kind, value, holder_market_company_id, claimant_market_company_id, source, request_id
    ) values (
      p_kind, identifier_value, holder_record.market_company_id, p_market_company_id,
      case p_source when 'member' then 'request' else p_source end, p_request_id
    );
  exception when unique_violation then
    return 'conflict';
  end;
  return 'conflict';
end
$function$;

-- Keeps a company's identifier rows in step with its columns. After an insert it attaches the Exa id,
-- the Crustdata id and the domain the row carries. After an update of one of those columns it attaches
-- only a value that changed, and never the Exa id, which is the key of the row. Attaching never waits
-- and never raises on data, so the statement that wrote the company is never refused or slowed by it.
create function private.sync_market_company_identifiers()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    perform private.attach_market_company_identifier(
      new.id, 'exa_id', new.exa_company_id, 'market_row', null);
    if new.crust_company_id is not null then
      perform private.attach_market_company_identifier(
        new.id, 'crust_id', new.crust_company_id, 'market_row', null);
    end if;
    if new.domain is not null then
      perform private.attach_market_company_identifier(
        new.id, 'domain', new.domain, 'market_row', null);
    end if;
  else
    if new.crust_company_id is not null
      and new.crust_company_id is distinct from old.crust_company_id
    then
      perform private.attach_market_company_identifier(
        new.id, 'crust_id', new.crust_company_id, 'market_row', null);
    end if;
    if new.domain is not null and new.domain is distinct from old.domain then
      perform private.attach_market_company_identifier(
        new.id, 'domain', new.domain, 'market_row', null);
    end if;
  end if;
  return null;
end
$function$;

-- Attaches the identifiers every company already holds, oldest company first, so the oldest holder of
-- a shared domain keeps it and each later company is recorded as a conflict. Idempotent. Returns how
-- many rows it attached. The migration calls it once before it creates the trigger, and it is written
-- as two set-based statements that take no advisory lock: it runs on its own, with no concurrent writer
-- to wait for or to skip, and a company count in the thousands must not hold a lock for each identifier.
create function private.backfill_market_company_identifiers()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  attached_total integer;
begin
  insert into app.market_company_identifiers (market_company_id, kind, value, source)
  select first_row.id, first_row.kind, first_row.value, 'backfill'
  from (
    select distinct on (wanted.kind, wanted.value)
      wanted.id, wanted.kind, wanted.value
    from (
      select company_row.id, company_row.created_at, candidate.kind, candidate.value
      from app.market_companies as company_row
      cross join lateral (values
        ('exa_id', pg_catalog.btrim(company_row.exa_company_id)),
        ('crust_id', pg_catalog.btrim(company_row.crust_company_id)),
        ('domain', private.autonomous_sourcing_company_domain_key(company_row.domain))
      ) as candidate (kind, value)
      where candidate.value is not null
        and private.market_company_identifier_value_is_valid(candidate.kind, candidate.value)
    ) as wanted
    order by wanted.kind, wanted.value, wanted.created_at, wanted.id
  ) as first_row
  where not exists (
    select 1 from app.market_company_identifiers as held_row
    where held_row.kind = first_row.kind and held_row.value = first_row.value)
    and not (first_row.kind = 'exa_id' and exists (
      select 1 from app.market_company_identifiers as own_row
      where own_row.market_company_id = first_row.id and own_row.kind = 'exa_id'));
  get diagnostics attached_total = row_count;

  with wanted as materialized (
    select company_row.id, candidate.kind, candidate.value
    from app.market_companies as company_row
    cross join lateral (values
      ('exa_id', pg_catalog.btrim(company_row.exa_company_id)),
      ('crust_id', pg_catalog.btrim(company_row.crust_company_id)),
      ('domain', private.autonomous_sourcing_company_domain_key(company_row.domain))
    ) as candidate (kind, value)
    where candidate.value is not null
      and private.market_company_identifier_value_is_valid(candidate.kind, candidate.value)
  )
  insert into app.market_company_identifier_conflicts (
    kind, value, holder_market_company_id, claimant_market_company_id, source
  )
  select wanted.kind, wanted.value, held_row.market_company_id, wanted.id, 'backfill'
  from wanted
  join app.market_company_identifiers as held_row
    on held_row.kind = wanted.kind and held_row.value = wanted.value
    and held_row.market_company_id <> wanted.id
  where not exists (
      select 1 from app.market_company_identifiers as own_row
      where own_row.market_company_id = wanted.id
        and own_row.kind = wanted.kind and own_row.value = wanted.value)
    and not exists (
      select 1 from app.market_company_identifier_conflicts as conflict_row
      where conflict_row.kind = wanted.kind and conflict_row.value = wanted.value
        and ((conflict_row.status = 'open' and conflict_row.claimant_market_company_id = wanted.id)
          or (conflict_row.status = 'resolved'
            and ((conflict_row.holder_market_company_id = held_row.market_company_id
                and conflict_row.claimant_market_company_id = wanted.id)
              or (conflict_row.holder_market_company_id = wanted.id
                and conflict_row.claimant_market_company_id = held_row.market_company_id)))));
  return attached_total;
end
$function$;

select private.backfill_market_company_identifiers();

-- An ordinary trigger, so a snapshot restore suspends it (scripts/backup/recovery-snapshot-triggers.ts)
-- and loads the exported identifier rows instead of writing them twice.
create trigger market_companies_identifiers_sync
  after insert or update of exa_company_id, crust_company_id, domain on app.market_companies
  for each row execute function private.sync_market_company_identifiers();

-- Ends what a lapsed claimant left in flight. A request still dispatching may have been sent and
-- charged, so it is never sent again: its reservation is settled at the reserve with the cost not
-- reported, and it ends failed with lookup_interrupted. The caller holds the job run. The request is
-- locked first and then, inside the settle, the day row and the reservation. Returns how many
-- requests it ended, 0 or 1.
create function private.interrupt_market_tracking_request(p_job_run_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  request_record app.market_tracking_requests%rowtype;
  reservation_record app.talent_intelligence_spend_reservations%rowtype;
  interrupted_time timestamptz := pg_catalog.transaction_timestamp();
begin
  select request_row.* into request_record
  from app.market_tracking_requests as request_row
  where request_row.job_run_id = p_job_run_id
    and request_row.status = 'dispatching'
  for update;
  if request_record.id is null then
    return 0;
  end if;

  select reservation_row.* into reservation_record
  from app.talent_intelligence_spend_reservations as reservation_row
  where reservation_row.id = request_record.reservation_id;
  perform private.settle_talent_intelligence_spend(
    reservation_record.id, 'settled', reservation_record.reserved_micro_usd, false);
  update app.market_tracking_requests as request_row set
    status = 'failed',
    result_code = 'lookup_interrupted',
    cost_micro_usd = reservation_record.reserved_micro_usd,
    cost_reported = false,
    settled_at = interrupted_time,
    updated_at = interrupted_time,
    lock_version = request_row.lock_version + 1
  where request_row.id = request_record.id;
  return 1;
end
$function$;

-- Ends a tracking job run with one result code and clears its claim: the answers that settle a request
-- succeed, retries exhausted dead-letters it, and every other code fails it with the code as its
-- error. The caller holds the job run.
create function private.end_market_tracking_job(p_job_run_id uuid, p_result_code text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  ended_time timestamptz := pg_catalog.transaction_timestamp();
begin
  update app.job_runs as job_row set
    status = (case
      when p_result_code in (
        'identifier_match', 'confirmed', 'not_matched', 'ambiguous', 'identifier_conflict')
        then 'succeeded'
      when p_result_code = 'retries_exhausted' then 'dead_lettered'
      else 'failed'
    end)::app.work_status,
    error_code = case when p_result_code in (
        'identifier_match', 'confirmed', 'not_matched', 'ambiguous', 'identifier_conflict')
      then null else p_result_code end,
    output_summary_json = pg_catalog.jsonb_build_object('resultCode', p_result_code),
    completed_at = ended_time,
    heartbeat_at = ended_time,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = p_job_run_id;
end
$function$;

-- Queues the lookup job of a request: the job run and its ids-only outbox event, written together.
-- Called before the request row is inserted, because the request names its job and the two rows
-- must agree. Returns the job run id. The event payload carries the job id as recordId and no company
-- text.
create function private.queue_market_tracking_request(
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
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    created_outbox_id, 'market_tracking_request', p_request_id,
    'provena/market-company.track.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', created_outbox_id,
      'companyId', null,
      'roleId', null,
      'candidacyId', null,
      'recordId', created_job_id),
    1, 'market-company.track.requested.v1:' || created_job_id::text,
    p_correlation_id
  );
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
    idempotency_key, input_json, correlation_id, workflow_outbox_event_id
  ) values (
    created_job_id, 'track-market-company-v1', 'interactive', 'market_tracking_request',
    p_request_id, 'pending'::app.work_status, 1,
    'market-company.track:' || p_request_id::text,
    pg_catalog.jsonb_build_object('marketTrackingRequestId', p_request_id),
    p_correlation_id, created_outbox_id
  );
  return created_job_id;
end
$function$;

-- What the web doors may show of a request: ids, codes, the company text and the days. Never the
-- Crustdata id, the cost, the reservation or the Member.
create function private.market_tracking_request_json(p_request app.market_tracking_requests)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'requestId', p_request.id,
    'entryReason', p_request.entry_reason,
    'status', p_request.status,
    'resultCode', p_request.result_code,
    'name', p_request.name,
    'domain', p_request.domain,
    'marketCompanyId', p_request.market_company_id,
    'createdAt', p_request.created_at,
    'settledAt', p_request.settled_at);
$function$;

-- ---------------------------------------------------------------------------
-- 6. The dormancy pass keeps a Member-tracked company and repairs identifiers
-- ---------------------------------------------------------------------------

-- Copied from the migration that created it, with two changes. A company with a Member tracking it is
-- kept as a company with a Role pointing at it is: its quiet day is cleared, it is revived if dormant,
-- and it is never quieted or made dormant. And after the judging, a repair loop attaches the
-- identifiers a market row carries that the company holds no row or conflict for, in ascending Exa id
-- order over rows the pass already holds, and records a conflict the trigger skipped. It stops at 500
-- identifiers a pass, because each attach holds an advisory lock to the end of the transaction and
-- the lock table is shared; what is left is repaired by the next pass. The counts of the repair are not
-- stored. Outcomes and the result shape are unchanged.
create or replace function private.settle_market_company_tracking(p_run_date date)
returns table (outcome text, revived integer, quieted integer, dormanted integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  run_record app.market_refresh_runs%rowtype;
  dormant_after_days integer;
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  sweep record;
  repair record;
  revived_total integer;
  cleared_total integer;
  dormanted_total integer;
  quieted_total integer;
  tracked_total integer;
  dormant_total integer;
begin
  if p_run_date is null then
    raise exception using errcode = '22023',
      message = 'The dormancy pass needs the UTC day it settles.';
  end if;
  run_record := private.ensure_market_refresh_run(p_run_date);
  if run_record.tracking_settled_at is not null then
    return query select 'already_settled'::text, 0, 0, 0;
    return;
  end if;
  select policy_row.market_dormant_after_days into strict dormant_after_days
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = run_record.policy_version_id;

  for sweep in
    with pointed as materialized (
      select distinct on (target.exa_company_id)
        target.exa_company_id, target.name, target.domain
      from private.autonomous_sourcing_market_targets(null) as target
      order by target.exa_company_id, target.target_company_id
    )
    select keys.exa_company_id, pointed.name, pointed.domain
    from (
      select market_row.exa_company_id from app.market_companies as market_row
      union
      select pointed_row.exa_company_id from pointed as pointed_row
    ) as keys
    left join pointed on pointed.exa_company_id = keys.exa_company_id
    order by keys.exa_company_id
  loop
    perform 1 from app.market_companies as market_row
    where market_row.exa_company_id = sweep.exa_company_id
    for update;
    if not found and sweep.name is not null then
      perform private.track_market_company(
        sweep.exa_company_id, sweep.name, sweep.domain, 'role_target');
    end if;
  end loop;

  update app.market_companies as company_row set
    tracking_status = 'tracked',
    tracking_changed_at = settled_time,
    quiet_since = null,
    lock_version = company_row.lock_version + 1,
    updated_at = settled_time
  where company_row.tracking_status = 'dormant'
    and (coalesce(company_row.openness_score, 0) > 0
      or company_row.tracked_by_member_id is not null
      or company_row.exa_company_id in (
        select target.exa_company_id
        from private.autonomous_sourcing_market_targets(null) as target));
  get diagnostics revived_total = row_count;

  update app.market_companies as company_row set
    quiet_since = null,
    lock_version = company_row.lock_version + 1,
    updated_at = settled_time
  where company_row.tracking_status = 'tracked'
    and company_row.quiet_since is not null
    and (coalesce(company_row.openness_score, 0) > 0
      or company_row.tracked_by_member_id is not null
      or company_row.exa_company_id in (
        select target.exa_company_id
        from private.autonomous_sourcing_market_targets(null) as target));
  get diagnostics cleared_total = row_count;

  update app.market_companies as company_row set
    tracking_status = 'dormant',
    tracking_changed_at = settled_time,
    lock_version = company_row.lock_version + 1,
    updated_at = settled_time
  where company_row.tracking_status = 'tracked'
    and company_row.quiet_since is not null
    and company_row.quiet_since <= p_run_date - dormant_after_days
    and coalesce(company_row.openness_score, 0) = 0
    and company_row.tracked_by_member_id is null
    and company_row.exa_company_id not in (
      select target.exa_company_id
      from private.autonomous_sourcing_market_targets(null) as target);
  get diagnostics dormanted_total = row_count;

  update app.market_companies as company_row set
    quiet_since = p_run_date,
    lock_version = company_row.lock_version + 1,
    updated_at = settled_time
  where company_row.tracking_status = 'tracked'
    and company_row.quiet_since is null
    and coalesce(company_row.openness_score, 0) = 0
    and company_row.tracked_by_member_id is null
    and company_row.exa_company_id not in (
      select target.exa_company_id
      from private.autonomous_sourcing_market_targets(null) as target);
  get diagnostics quieted_total = row_count;

  for repair in
    select market_row.id as market_company_id, wanted.kind, wanted.value
    from app.market_companies as market_row
    cross join lateral (values
      ('exa_id', pg_catalog.btrim(market_row.exa_company_id)),
      ('crust_id', pg_catalog.btrim(market_row.crust_company_id)),
      ('domain', private.autonomous_sourcing_company_domain_key(market_row.domain))
    ) as wanted (kind, value)
    where wanted.value is not null
      and private.market_company_identifier_value_is_valid(wanted.kind, wanted.value)
      and not exists (
        select 1 from app.market_company_identifiers as identifier_row
        where identifier_row.market_company_id = market_row.id
          and identifier_row.kind = wanted.kind
          and identifier_row.value = wanted.value)
      and not exists (
        select 1
        from app.market_company_identifiers as held_row
        join app.market_company_identifier_conflicts as conflict_row
          on conflict_row.kind = held_row.kind and conflict_row.value = held_row.value
        where held_row.kind = wanted.kind and held_row.value = wanted.value
          and held_row.market_company_id <> market_row.id
          and ((conflict_row.status = 'open'
              and conflict_row.claimant_market_company_id = market_row.id)
            or (conflict_row.status = 'resolved'
              and ((conflict_row.holder_market_company_id = held_row.market_company_id
                  and conflict_row.claimant_market_company_id = market_row.id)
                or (conflict_row.holder_market_company_id = market_row.id
                  and conflict_row.claimant_market_company_id = held_row.market_company_id)))))
    order by market_row.exa_company_id, wanted.kind
    limit 500
  loop
    perform private.attach_market_company_identifier(
      repair.market_company_id, repair.kind, repair.value, 'repair', null);
  end loop;

  select pg_catalog.count(*) filter (where market_row.tracking_status = 'tracked'),
    pg_catalog.count(*) filter (where market_row.tracking_status = 'dormant')
  into tracked_total, dormant_total
  from app.market_companies as market_row;

  update app.market_refresh_runs as run_row set
    tracking_settled_at = settled_time,
    tracked_count = tracked_total,
    dormant_count = dormant_total,
    revived_count = revived_total,
    dormanted_count = dormanted_total,
    lock_version = run_row.lock_version + 1,
    updated_at = settled_time
  where run_row.id = run_record.id;

  return query select 'settled'::text, revived_total, quieted_total, dormanted_total;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Web doors
-- ---------------------------------------------------------------------------

-- A Member asks to track a company by name or domain. The order is the Member door template's: the
-- active pair (the Member row for share), the input, the advisory lock on the request key, a stored
-- request with the same key (the same company text replays it, other text is an idempotency
-- conflict), then the identifiers. A domain that an identifier already holds for company A tracks A
-- with no lookup: A is revived if dormant, and the Member becomes its tracker unless a Member already
-- is, in which case the first tracker is kept and the answer is already_tracked. Anything else queues
-- one request and one lookup job (the job and its event first, because the request names its job).
-- A name alone never matches an identifier. Member requests are never limited. The audit row holds
-- ids, the entry reason, the status and the code, and no company text. A replay answers from the
-- stored request: queued while it carries a lookup, else tracked when the Member is the company's
-- tracker and already_tracked otherwise.
-- Closed outcomes: queued, tracked, already_tracked, idempotency_conflict, invalid_request,
-- actor_forbidden.
create function private.request_market_company_tracking(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_name text,
  p_domain text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  request_id uuid,
  market_company_id uuid,
  request_status text,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  request_time timestamptz := pg_catalog.transaction_timestamp();
  stored_key text;
  existing_record app.market_tracking_requests%rowtype;
  holder_record app.market_companies%rowtype;
  company_record app.market_companies%rowtype;
  tracked record;
  new_request_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid;
  became_tracker boolean := false;
begin
  perform 1 from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if not found then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, null::text, false;
    return;
  end if;

  if p_idempotency_key is null or p_correlation_id is null
    or (p_name is null and p_domain is null)
    or (p_name is not null and (
      pg_catalog.btrim(p_name) <> p_name
      or pg_catalog.char_length(p_name) not between 1 and 300))
    or (p_domain is not null
      and not private.market_company_identifier_value_is_valid('domain', p_domain))
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::text, false;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'market-tracking-request:member:' || p_actor_member_id::text || ':'
      || p_idempotency_key::text, 0));
  stored_key := 'member:' || p_actor_member_id::text || ':' || p_idempotency_key::text;

  select request_row.* into existing_record
  from app.market_tracking_requests as request_row
  where request_row.idempotency_key = stored_key;
  if existing_record.id is not null then
    if existing_record.name is distinct from p_name
      or existing_record.domain is distinct from p_domain
    then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::text, false;
      return;
    end if;
    select company_row.* into company_record
    from app.market_companies as company_row
    where company_row.id = existing_record.market_company_id;
    return query select
      (case when existing_record.lookup_queued then 'queued'
        when company_record.tracked_by_member_id is not distinct from p_actor_member_id
          then 'tracked'
        else 'already_tracked' end)::text,
      existing_record.id, existing_record.market_company_id, existing_record.status, true;
    return;
  end if;

  if p_domain is not null then
    select company_row.* into holder_record
    from app.market_company_identifiers as identifier_row
    join app.market_companies as company_row on company_row.id = identifier_row.market_company_id
    where identifier_row.kind = 'domain' and identifier_row.value = p_domain;
  end if;

  if holder_record.id is not null then
    select result.* into tracked
    from private.track_market_company(
      holder_record.exa_company_id, holder_record.name, holder_record.domain, 'member') as result;
    if tracked.outcome = 'invalid_request' then
      return query select 'invalid_request'::text, null::uuid, null::uuid, null::text, false;
      return;
    end if;
    select company_row.* into company_record
    from app.market_companies as company_row
    where company_row.id = holder_record.id
    for update;
    if company_record.tracked_by_member_id is null then
      update app.market_companies as company_row set
        tracked_by_member_id = p_actor_member_id,
        tracked_by_member_at = request_time,
        lock_version = company_row.lock_version + 1,
        updated_at = request_time
      where company_row.id = company_record.id;
      became_tracker := true;
    end if;
    insert into app.market_tracking_requests (
      id, entry_reason, idempotency_key, requested_by_member_id, name, domain, status,
      result_code, lookup_queued, market_company_id, correlation_id, created_at, updated_at,
      settled_at
    ) values (
      new_request_id, 'member', stored_key, p_actor_member_id, p_name, p_domain, 'tracked',
      'identifier_match', false, company_record.id, p_correlation_id, request_time, request_time,
      request_time
    );
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, request_id, correlation_id,
      before_json, after_json, occurred_at
    ) values (
      'market_signals.company_tracking_requested', 'market_tracking_request', new_request_id,
      'member'::app.actor_kind, p_actor_member_id, p_idempotency_key, p_correlation_id, null,
      pg_catalog.jsonb_build_object(
        'entryReason', 'member', 'status', 'tracked', 'resultCode', 'identifier_match',
        'marketCompanyId', company_record.id),
      request_time
    );
    if became_tracker then
      return query select 'tracked'::text, new_request_id, company_record.id, 'tracked'::text,
        false;
    else
      return query select 'already_tracked'::text, new_request_id, company_record.id,
        'tracked'::text, false;
    end if;
    return;
  end if;

  new_job_id := private.queue_market_tracking_request(new_request_id, p_correlation_id);
  insert into app.market_tracking_requests (
    id, entry_reason, idempotency_key, requested_by_member_id, name, domain, status,
    lookup_queued, job_run_id, correlation_id, created_at, updated_at
  ) values (
    new_request_id, 'member', stored_key, p_actor_member_id, p_name, p_domain, 'pending',
    true, new_job_id, p_correlation_id, request_time, request_time
  );
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id, correlation_id,
    before_json, after_json, occurred_at
  ) values (
    'market_signals.company_tracking_requested', 'market_tracking_request', new_request_id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key, p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'entryReason', 'member', 'status', 'pending', 'resultCode', null, 'marketCompanyId', null),
    request_time
  );
  return query select 'queued'::text, new_request_id, null::uuid, 'pending'::text, false;
end
$function$;

-- A Member stops a company's direct tracking, whoever started it. It follows the listing day door's
-- order exactly: the active pair, the input, the company row for update, the idempotency record, the
-- compare and set on the row's lock version, the write with its audit row, the stored record. A
-- company no Member tracks is unchanged, after the lock version compare. Stopping clears the tracker and
-- its day and leaves tracking_status alone: the next dormancy pass sets the quiet day and the existing
-- rule applies from there. The audit row holds ids and the tracker before, no company text.
-- Closed outcomes: untracked, unchanged, conflict, idempotency_conflict, not_found,
-- invalid_request, actor_forbidden.
create function private.untrack_market_company_by_member(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_market_company_id uuid,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (outcome text, lock_version bigint, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  decided_time timestamptz := pg_catalog.transaction_timestamp();
  company_record app.market_companies%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  command_hash text;
  request_scope text;
  next_lock bigint;
  done_outcome text;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::bigint, false;
    return;
  end if;

  if p_market_company_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::bigint, false;
    return;
  end if;

  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id
  for update;
  if company_record.id is null then
    return query select 'not_found'::text, null::bigint, false;
    return;
  end if;

  request_scope := 'market_company.member_tracking:' || company_record.id::text;
  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'untrack_market_company_by_member',
      'actorMemberId', p_actor_member_id,
      'marketCompanyId', p_market_company_id,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, company_record.lock_version, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'lockVersion')::pg_catalog.int8, true;
      return;
    end if;
  end if;

  if company_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, company_record.lock_version, false;
    return;
  end if;

  if company_record.tracked_by_member_id is null then
    done_outcome := 'unchanged';
    next_lock := company_record.lock_version;
  else
    done_outcome := 'untracked';
    update app.market_companies as company_row set
      tracked_by_member_id = null,
      tracked_by_member_at = null,
      lock_version = company_row.lock_version + 1,
      updated_at = decided_time
    where company_row.id = company_record.id
    returning company_row.lock_version into next_lock;

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, request_id,
      correlation_id, before_json, after_json, occurred_at
    ) values (
      'market_signals.company_tracking_stopped', 'market_company', company_record.id,
      'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
      p_correlation_id,
      pg_catalog.jsonb_build_object('trackedByMemberId', company_record.tracked_by_member_id),
      pg_catalog.jsonb_build_object('marketCompanyId', company_record.id,
        'trackedByMemberId', null),
      decided_time
    );
  end if;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, command_hash, 'completed',
    'market_company', company_record.id,
    pg_catalog.jsonb_build_object('outcome', done_outcome, 'lockVersion', next_lock),
    decided_time, decided_time, decided_time + interval '24 hours'
  );

  return query select done_outcome, next_lock, false;
end
$function$;

-- A Member reads one tracking request: ids, codes and the company text, never the Crustdata id, the
-- cost or the Member. Stable, takes no lock and writes nothing.
-- Closed outcomes: loaded, not_found, actor_forbidden.
create function private.load_market_tracking_request(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_request_id uuid
)
returns table (outcome text, request_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  request_record app.market_tracking_requests%rowtype;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  select request_row.* into request_record
  from app.market_tracking_requests as request_row
  where request_row.id = p_request_id;
  if request_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;
  return query select 'loaded'::text, private.market_tracking_request_json(request_record);
end
$function$;

-- A Member lists the open identifier conflicts, oldest first, at most 200, each with both companies
-- and the identifier they dispute. truncated says whether more are open. Stable, takes no lock and
-- writes nothing.
-- Closed outcomes: loaded, actor_forbidden.
create function private.load_market_company_identifier_conflicts(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (outcome text, conflicts_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  listed jsonb;
  open_total bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;

  select pg_catalog.count(*) into open_total
  from app.market_company_identifier_conflicts as conflict_row
  where conflict_row.status = 'open';

  select coalesce(pg_catalog.jsonb_agg(entry.conflict order by entry.created_at, entry.id),
    '[]'::jsonb)
  into listed
  from (
    select conflict_row.id, conflict_row.created_at,
      pg_catalog.jsonb_build_object(
        'conflictId', conflict_row.id,
        'kind', conflict_row.kind,
        'value', conflict_row.value,
        'holder', pg_catalog.jsonb_build_object(
          'marketCompanyId', holder_row.id, 'name', holder_row.name,
          'domain', holder_row.domain, 'exaCompanyId', holder_row.exa_company_id),
        'claimant', pg_catalog.jsonb_build_object(
          'marketCompanyId', claimant_row.id, 'name', claimant_row.name,
          'domain', claimant_row.domain, 'exaCompanyId', claimant_row.exa_company_id),
        'source', conflict_row.source,
        'createdAt', conflict_row.created_at,
        'lockVersion', conflict_row.lock_version) as conflict
    from app.market_company_identifier_conflicts as conflict_row
    join app.market_companies as holder_row
      on holder_row.id = conflict_row.holder_market_company_id
    join app.market_companies as claimant_row
      on claimant_row.id = conflict_row.claimant_market_company_id
    where conflict_row.status = 'open'
    order by conflict_row.created_at, conflict_row.id
    limit 200
  ) as entry;

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object('conflicts', listed, 'truncated', open_total > 200);
end
$function$;

-- A Member decides an open identifier conflict: kept_holder leaves the identifier where it is, and
-- moved_to_claimant gives it to the claimant (never an Exa id, which is the key of its company). The
-- locks are the identifier's advisory lock, which waits (no door that holds it waits in turn), then
-- the conflict row, then the identifier row, after the active pair. Already resolved is unchanged
-- whatever the expected version. A conflict version other than the Member read is a conflict. An
-- identifier whose holder is no longer the recorded one is stale and the conflict stays open. A move
-- sets the identifier's company and its source member, and points every other open conflict on the
-- same identifier at the new holder, so none is left naming a holder that no longer holds it. The
-- audit row holds ids and the kind, not the identifier.
-- Closed outcomes: resolved, unchanged, stale, conflict, not_found, invalid_request, actor_forbidden.
create function private.resolve_market_company_identifier_conflict(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_conflict_id uuid,
  p_resolution text,
  p_expected_lock_version bigint,
  p_correlation_id uuid
)
returns table (outcome text, lock_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  decided_time timestamptz := pg_catalog.transaction_timestamp();
  conflict_record app.market_company_identifier_conflicts%rowtype;
  identifier_record app.market_company_identifiers%rowtype;
  next_lock bigint;
begin
  perform 1 from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if not found then
    return query select 'actor_forbidden'::text, null::bigint;
    return;
  end if;

  if p_conflict_id is null
    or p_resolution is null or p_resolution not in ('kept_holder', 'moved_to_claimant')
    or p_expected_lock_version is null or p_expected_lock_version < 0
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::bigint;
    return;
  end if;

  select conflict_row.* into conflict_record
  from app.market_company_identifier_conflicts as conflict_row
  where conflict_row.id = p_conflict_id;
  if conflict_record.id is null then
    return query select 'not_found'::text, null::bigint;
    return;
  end if;
  if p_resolution = 'moved_to_claimant' and conflict_record.kind = 'exa_id' then
    return query select 'invalid_request'::text, null::bigint;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'market-company-identifier:' || conflict_record.kind || ':' || conflict_record.value, 0));
  select conflict_row.* into conflict_record
  from app.market_company_identifier_conflicts as conflict_row
  where conflict_row.id = p_conflict_id
  for update;
  if conflict_record.id is null then
    return query select 'not_found'::text, null::bigint;
    return;
  end if;
  if conflict_record.status = 'resolved' then
    return query select 'unchanged'::text, conflict_record.lock_version;
    return;
  end if;
  if conflict_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, conflict_record.lock_version;
    return;
  end if;

  select identifier_row.* into identifier_record
  from app.market_company_identifiers as identifier_row
  where identifier_row.kind = conflict_record.kind
    and identifier_row.value = conflict_record.value
  for update;
  if identifier_record.id is null
    or identifier_record.market_company_id <> conflict_record.holder_market_company_id
  then
    return query select 'stale'::text, conflict_record.lock_version;
    return;
  end if;

  if p_resolution = 'moved_to_claimant' then
    update app.market_company_identifiers as identifier_row set
      market_company_id = conflict_record.claimant_market_company_id,
      source = 'member',
      lock_version = identifier_row.lock_version + 1,
      updated_at = decided_time
    where identifier_row.id = identifier_record.id;
    update app.market_company_identifier_conflicts as other_row set
      holder_market_company_id = conflict_record.claimant_market_company_id,
      lock_version = other_row.lock_version + 1,
      updated_at = decided_time
    where other_row.kind = conflict_record.kind
      and other_row.value = conflict_record.value
      and other_row.status = 'open'
      and other_row.id <> conflict_record.id
      and other_row.holder_market_company_id = conflict_record.holder_market_company_id;
  end if;

  update app.market_company_identifier_conflicts as conflict_row set
    status = 'resolved',
    resolution = p_resolution,
    resolved_by_member_id = p_actor_member_id,
    resolved_at = decided_time,
    lock_version = conflict_row.lock_version + 1,
    updated_at = decided_time
  where conflict_row.id = conflict_record.id
  returning conflict_row.lock_version into next_lock;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, before_json,
    after_json, occurred_at
  ) values (
    'market_signals.identifier_conflict_resolved', 'market_company_identifier_conflict',
    conflict_record.id, 'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'kind', conflict_record.kind,
      'holderMarketCompanyId', conflict_record.holder_market_company_id,
      'claimantMarketCompanyId', conflict_record.claimant_market_company_id),
    pg_catalog.jsonb_build_object(
      'resolution', p_resolution,
      'holderMarketCompanyId', case p_resolution
        when 'moved_to_claimant' then conflict_record.claimant_market_company_id
        else conflict_record.holder_market_company_id end),
    decided_time
  );

  return query select 'resolved'::text, next_lock;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Worker doors
-- ---------------------------------------------------------------------------

-- A job asks for a peer company. The request key is taken as a lock first, and a stored request with
-- the same key replays (the same company text and Crustdata id) or is an idempotency conflict. Then
-- the lock of the UTC day's peer tracking, so two doors at the limit queue behind each other and the
-- second counts the first. The request's Crustdata id and domain are matched against the stored
-- identifiers, by exact value only and never by name. One company, whichever identifier found it, is
-- tracked with no lookup and does not count toward the limit. Two companies (the Crustdata id names A
-- and the domain names B) record a conflict, link nothing and track nothing. With no match the daily
-- limit decides: at least that many requests with a queued lookup that did not end unsent today
-- (UTC) is limit_reached and writes nothing, otherwise one request and one lookup job are queued. A
-- limit of 0 refuses every lookup and still answers identifier matches. The conflict row is written
-- directly under a blocking lock on the domain's identifier, with both matches read again under it,
-- so a request never ends in conflict without its row. The insert may wait for a market row the
-- dormancy pass holds; nothing that holds that row or the identifier waits on this door. The key is
-- at most 195 characters because the stored key has a prefix.
-- Closed outcomes: queued, tracked, conflict, limit_reached, idempotency_conflict, invalid_request.
create function private.request_market_company_peer_tracking(
  p_idempotency_key text,
  p_name text,
  p_domain text,
  p_crust_company_id text,
  p_correlation_id uuid
)
returns table (outcome text, request_id uuid, market_company_id uuid, was_replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  request_time timestamptz := pg_catalog.transaction_timestamp();
  today date := pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  stored_key text;
  existing_record app.market_tracking_requests%rowtype;
  crust_company_id_found uuid;
  domain_company_id_found uuid;
  linked_company_id uuid;
  linked_record app.market_companies%rowtype;
  tracked record;
  attached text;
  queued_today bigint;
  daily_limit smallint;
  new_request_id uuid := pg_catalog.gen_random_uuid();
  new_job_id uuid;
begin
  if p_idempotency_key is null
    or pg_catalog.char_length(p_idempotency_key) not between 1 and 195
    or p_name is null
    or pg_catalog.btrim(p_name) <> p_name
    or pg_catalog.char_length(p_name) not between 1 and 300
    or (p_domain is not null
      and not private.market_company_identifier_value_is_valid('domain', p_domain))
    or (p_crust_company_id is not null and p_crust_company_id !~ '^[1-9][0-9]{0,18}$')
    or p_correlation_id is null
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid, false;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'market-tracking-request:peer:' || p_idempotency_key, 0));
  stored_key := 'peer:' || p_idempotency_key;
  select request_row.* into existing_record
  from app.market_tracking_requests as request_row
  where request_row.idempotency_key = stored_key;
  if existing_record.id is not null then
    if existing_record.name is distinct from p_name
      or existing_record.domain is distinct from p_domain
      or existing_record.crust_company_id is distinct from p_crust_company_id
    then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, false;
      return;
    end if;
    return query select
      (case when existing_record.lookup_queued then 'queued'
        when existing_record.status = 'conflict' then 'conflict'
        else 'tracked' end)::text,
      existing_record.id, existing_record.market_company_id, true;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'market-peer-tracking:' || pg_catalog.to_char(today, 'YYYY-MM-DD'), 0));

  if p_crust_company_id is not null then
    select identifier_row.market_company_id into crust_company_id_found
    from app.market_company_identifiers as identifier_row
    where identifier_row.kind = 'crust_id' and identifier_row.value = p_crust_company_id;
  end if;
  if p_domain is not null then
    select identifier_row.market_company_id into domain_company_id_found
    from app.market_company_identifiers as identifier_row
    where identifier_row.kind = 'domain' and identifier_row.value = p_domain;
  end if;

  if crust_company_id_found is not null and domain_company_id_found is not null
    and crust_company_id_found <> domain_company_id_found
  then
    -- Two companies are named. The conflict is written under a blocking lock on the domain's
    -- identifier, then both matches are read again, because a resolve may have moved the identifier
    -- while this door waited. It is written directly, not through the attach helper, which skips a
    -- busy company row: a request must not end in conflict without its conflict row.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'market-company-identifier:domain:' || p_domain, 0));
    select identifier_row.market_company_id into crust_company_id_found
    from app.market_company_identifiers as identifier_row
    where identifier_row.kind = 'crust_id' and identifier_row.value = p_crust_company_id;
    select identifier_row.market_company_id into domain_company_id_found
    from app.market_company_identifiers as identifier_row
    where identifier_row.kind = 'domain' and identifier_row.value = p_domain;
  end if;

  if crust_company_id_found is not null and domain_company_id_found is not null
    and crust_company_id_found <> domain_company_id_found
  then
    insert into app.market_tracking_requests (
      id, entry_reason, idempotency_key, name, domain, crust_company_id, status, result_code,
      lookup_queued, correlation_id, created_at, updated_at, settled_at
    ) values (
      new_request_id, 'peer', stored_key, p_name, p_domain, p_crust_company_id, 'conflict',
      'identifier_conflict', false, p_correlation_id, request_time, request_time, request_time
    );
    insert into app.market_company_identifier_conflicts (
      kind, value, holder_market_company_id, claimant_market_company_id, source, request_id
    )
    select 'domain', p_domain, domain_company_id_found, crust_company_id_found, 'request',
      new_request_id
    where not exists (
      select 1 from app.market_company_identifier_conflicts as conflict_row
      where conflict_row.kind = 'domain' and conflict_row.value = p_domain
        and ((conflict_row.status = 'open'
            and conflict_row.claimant_market_company_id = crust_company_id_found)
          or (conflict_row.status = 'resolved'
            and ((conflict_row.holder_market_company_id = domain_company_id_found
                and conflict_row.claimant_market_company_id = crust_company_id_found)
              or (conflict_row.holder_market_company_id = crust_company_id_found
                and conflict_row.claimant_market_company_id = domain_company_id_found)))));
    return query select 'conflict'::text, new_request_id, null::uuid, false;
    return;
  end if;

  linked_company_id := coalesce(crust_company_id_found, domain_company_id_found);
  if linked_company_id is not null then
    select company_row.* into linked_record
    from app.market_companies as company_row
    where company_row.id = linked_company_id;
    select result.* into tracked
    from private.track_market_company(
      linked_record.exa_company_id, linked_record.name, linked_record.domain, 'peer') as result;
    if tracked.outcome = 'invalid_request' then
      return query select 'invalid_request'::text, null::uuid, null::uuid, false;
      return;
    end if;
    insert into app.market_tracking_requests (
      id, entry_reason, idempotency_key, name, domain, crust_company_id, status, result_code,
      lookup_queued, market_company_id, correlation_id, created_at, updated_at, settled_at
    ) values (
      new_request_id, 'peer', stored_key, p_name, p_domain, p_crust_company_id, 'tracked',
      'identifier_match', false, linked_company_id, p_correlation_id, request_time,
      request_time, request_time
    );
    return query select 'tracked'::text, new_request_id, linked_company_id, false;
    return;
  end if;

  select policy_row.peer_tracking_daily_limit into daily_limit
  from private.current_talent_intelligence_policy() as policy_row;
  select pg_catalog.count(*) into queued_today
  from app.market_tracking_requests as request_row
  where request_row.entry_reason = 'peer'
    and request_row.lookup_queued
    and request_row.status <> 'not_sent'
    and pg_catalog.date(pg_catalog.timezone('UTC', request_row.created_at)) = today;
  if queued_today >= daily_limit then
    return query select 'limit_reached'::text, null::uuid, null::uuid, false;
    return;
  end if;

  new_job_id := private.queue_market_tracking_request(new_request_id, p_correlation_id);
  insert into app.market_tracking_requests (
    id, entry_reason, idempotency_key, name, domain, crust_company_id, status, lookup_queued,
    job_run_id, correlation_id, created_at, updated_at
  ) values (
    new_request_id, 'peer', stored_key, p_name, p_domain, p_crust_company_id, 'pending', true,
    new_job_id, p_correlation_id, request_time, request_time
  );
  return query select 'queued'::text, new_request_id, null::uuid, false;
end
$function$;

-- The company an identifier belongs to, or none. A domain is normalised with the domain key first, so
-- a website and a host find the same company. The kinds are exa_id, crust_id and domain: a name is
-- never a kind. Stable.
-- Closed outcomes: found, not_found, invalid_request.
create function private.find_market_company_by_identifier(p_kind text, p_value text)
returns table (
  outcome text,
  market_company_id uuid,
  exa_company_id text,
  tracking_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  identifier_value text;
  found_record record;
begin
  if p_kind is null or p_kind not in ('exa_id', 'crust_id', 'domain') or p_value is null then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text;
    return;
  end if;
  identifier_value := case p_kind
    when 'domain' then private.autonomous_sourcing_company_domain_key(p_value)
    else pg_catalog.btrim(p_value)
  end;
  if identifier_value is null
    or not private.market_company_identifier_value_is_valid(p_kind, identifier_value)
  then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text;
    return;
  end if;
  select company_row.id, company_row.exa_company_id, company_row.tracking_status
  into found_record
  from app.market_company_identifiers as identifier_row
  join app.market_companies as company_row on company_row.id = identifier_row.market_company_id
  where identifier_row.kind = p_kind and identifier_row.value = identifier_value;
  if found_record.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text;
    return;
  end if;
  return query select 'found'::text, found_record.id, found_record.exa_company_id,
    found_record.tracking_status;
end
$function$;

-- Claims a request's job for a lease of 660 seconds. A claim whose lease lapsed leaves the job
-- claimable, but a lookup it left dispatching is settled first and is never sent again: the job then
-- ends lookup_interrupted and the answer is interrupted. The company text and the text sent to Exa
-- are read here and never leave the worker's step: name is the request's name, or its domain when it
-- has none, and query_text is the name and the domain cut at 200 characters. final_attempt is true
-- when the request has been reserved twice already.
-- Closed outcomes: claimed, busy, stale, not_found, interrupted.
create function private.claim_market_tracking_request(p_job_run_id uuid)
returns table (
  outcome text,
  claim_token uuid,
  lease_expires_at timestamptz,
  request_id uuid,
  entry_reason text,
  name text,
  domain text,
  query_text text,
  final_attempt boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  job_run_record app.job_runs%rowtype;
  request_record app.market_tracking_requests%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
begin
  if p_job_run_id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text, null::boolean;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'track-market-company-v1'
    and job_run_row.subject_type = 'market_tracking_request'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text, null::boolean;
    return;
  end if;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text, null::boolean;
    return;
  end if;

  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, null::uuid, job_run_record.lease_expires_at, null::uuid,
      null::text, null::text, null::text, null::text, null::boolean;
    return;
  end if;

  if private.interrupt_market_tracking_request(job_run_record.id) > 0 then
    perform private.end_market_tracking_job(job_run_record.id, 'lookup_interrupted');
    return query select 'interrupted'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text, null::boolean;
    return;
  end if;

  select request_row.* into request_record
  from app.market_tracking_requests as request_row
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id;
  if request_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text, null::boolean;
    return;
  end if;
  if request_record.status <> 'pending' then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::text, null::text, null::boolean;
    return;
  end if;

  update app.job_runs as job_run_row set
    status = 'processing'::app.work_status,
    claim_token = new_claim_token,
    lease_expires_at = new_lease_expires_at,
    execution_attempt_count = job_run_row.execution_attempt_count + 1,
    started_at = coalesce(job_run_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at,
    request_record.id, request_record.entry_reason,
    coalesce(request_record.name, request_record.domain), request_record.domain,
    pg_catalog.btrim(pg_catalog.left(
      coalesce(request_record.name, '') || coalesce(' ' || request_record.domain, ''), 200)),
    request_record.lookup_attempts >= 2;
end
$function$;

-- Begin: the one door between the shared Exa gate and the provider. A text that mentions a protected
-- attribute is skipped by the caller (p_skip_reason query_refused): the request ends not_sent with no
-- reservation. Otherwise it counts the attempt and reserves the lookup's price from the talent
-- intelligence cap under the purpose company_lookup, with a key that carries the attempt number,
-- because a settled or released key is never admitted again. A cap that is reached ends the request
-- not_sent with cap_reached and no reservation. An admitted reservation and the dispatching state are
-- written in this one transaction, so the paid call is fenced. Every refusal that ends the job clears
-- its claim. The job run is locked first, then the request, then the ledger's day row and the
-- reservation inside the reserve.
-- Closed outcomes: admitted, query_refused, cap_reached, stale, invalid_request.
create function private.begin_market_tracking_lookup(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_skip_reason text
)
returns table (outcome text, request_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  begun_time timestamptz := pg_catalog.transaction_timestamp();
  job_run_record app.job_runs%rowtype;
  request_record app.market_tracking_requests%rowtype;
  reserve_amount bigint;
  next_attempt smallint;
  reservation record;
begin
  if p_job_run_id is null or p_claim_token is null
    or (p_skip_reason is not null and p_skip_reason <> 'query_refused')
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'track-market-company-v1'
    and job_run_row.subject_type = 'market_tracking_request'
  for update;
  if job_run_record.id is null
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  select request_row.* into request_record
  from app.market_tracking_requests as request_row
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id
  for update;
  if request_record.id is null or request_record.status <> 'pending' then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  if p_skip_reason = 'query_refused' then
    update app.market_tracking_requests as request_row set
      status = 'not_sent',
      result_code = 'query_refused',
      settled_at = begun_time,
      updated_at = begun_time,
      lock_version = request_row.lock_version + 1
    where request_row.id = request_record.id;
    perform private.end_market_tracking_job(job_run_record.id, 'query_refused');
    return query select 'query_refused'::text, request_record.id;
    return;
  end if;

  select policy_row.company_lookup_reserve_micro_usd into reserve_amount
  from private.current_talent_intelligence_policy() as policy_row;
  next_attempt := request_record.lookup_attempts + 1;
  if next_attempt > 3 then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  select result.* into reservation
  from private.reserve_talent_intelligence_spend(
    'market-tracking-lookup:' || request_record.id::text || ':' || next_attempt::text,
    'company_lookup', reserve_amount) as result;
  if reservation.outcome = 'cap_reached' then
    update app.market_tracking_requests as request_row set
      status = 'not_sent',
      result_code = 'cap_reached',
      lookup_attempts = next_attempt,
      settled_at = begun_time,
      updated_at = begun_time,
      lock_version = request_row.lock_version + 1
    where request_row.id = request_record.id;
    perform private.end_market_tracking_job(job_run_record.id, 'cap_reached');
    return query select 'cap_reached'::text, request_record.id;
    return;
  end if;
  if reservation.outcome <> 'admitted' then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  update app.market_tracking_requests as request_row set
    status = 'dispatching',
    reservation_id = reservation.reservation_id,
    lookup_attempts = next_attempt,
    updated_at = begun_time,
    lock_version = request_row.lock_version + 1
  where request_row.id = request_record.id;
  return query select 'admitted'::text, request_record.id;
end
$function$;

-- Record: keeps what the paid call answered, then ends or releases the attempt. The record is not
-- fenced by the claim, because the provider was paid whatever the answer was: a request that is no
-- longer dispatching (an interrupting claim settled it) is unchanged and charges nothing again. The
-- input rules are the news lookup's. The reservation is settled first, at the cost given (which may
-- exceed the reserve), or not_sent for nothing. A resolved company is tracked with the request's
-- entry reason (an existing company keeps its own), the Member who asked becomes its tracker when it
-- has none, and a peer's Crustdata id is attached only when the request's domain is the company's
-- domain, as an exact normalised host: crust_linked says whether it was. The request ends tracked with
-- confirmed. An unresolved answer ends not_confirmed with not_matched, an ambiguous one with
-- ambiguous, and a failure ends failed with provider_failed. A lookup that never reached Exa because
-- the provider was rate-limited or unavailable goes back to pending with no reservation and its job is
-- released, unless this is the final round, when it ends not_sent with that code (a timeout reads as
-- unavailable, and a code that names no refusal reads as unavailable too). The job ends with the code
-- the request implies. A job whose claim is no longer this one is left alone.
-- Closed outcomes: recorded, released, unchanged, not_found, invalid_request.
create function private.record_market_tracking_lookup(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_exa_company_id text,
  p_name text,
  p_domain text,
  p_cost_micro_usd bigint,
  p_cost_reported boolean,
  p_error_code text,
  p_final_round boolean
)
returns table (outcome text, request_status text, market_company_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  job_run_record app.job_runs%rowtype;
  request_record app.market_tracking_requests%rowtype;
  tracked record;
  company_record app.market_companies%rowtype;
  claim_held boolean;
  new_status text;
  new_result_code text;
  linked boolean := null;
  attached text;
  confirmed_company_id uuid;
begin
  if p_job_run_id is null or p_claim_token is null or p_final_round is null
    or p_outcome is null
    or p_outcome not in ('resolved', 'unresolved', 'failed', 'ambiguous', 'not_sent')
    or p_cost_micro_usd is null or p_cost_micro_usd not between 0 and 1000000000
    or p_cost_reported is null
    or (p_outcome = 'resolved' and (
      p_exa_company_id is null or pg_catalog.btrim(p_exa_company_id) = ''
      or pg_catalog.char_length(p_exa_company_id) > 64
      or p_name is null
      or pg_catalog.char_length(pg_catalog.btrim(p_name)) not between 1 and 300
      or (p_domain is not null and (
        pg_catalog.btrim(p_domain) = '' or pg_catalog.char_length(p_domain) > 253))
      or p_error_code is not null))
    or (p_outcome <> 'resolved'
      and (p_exa_company_id is not null or p_name is not null or p_domain is not null))
    or (p_outcome = 'unresolved' and p_error_code is not null)
    or (p_outcome in ('failed', 'ambiguous', 'not_sent') and (
      p_error_code is null
      or p_error_code not in (
        'provider_not_configured', 'provider_invalid_request',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
        'provider_timeout', 'provider_response_malformed',
        'provider_response_oversized', 'provider_response_over_cardinality')))
    or (p_outcome = 'not_sent' and (p_cost_micro_usd <> 0 or p_cost_reported))
  then
    return query select 'invalid_request'::text, null::text, null::uuid;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'track-market-company-v1'
    and job_run_row.subject_type = 'market_tracking_request'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::text, null::uuid;
    return;
  end if;

  select request_row.* into request_record
  from app.market_tracking_requests as request_row
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id
  for update;
  if request_record.id is null then
    return query select 'not_found'::text, null::text, null::uuid;
    return;
  end if;
  if request_record.status <> 'dispatching' then
    return query select 'unchanged'::text, request_record.status,
      request_record.market_company_id;
    return;
  end if;

  perform private.settle_talent_intelligence_spend(
    request_record.reservation_id,
    case when p_outcome = 'not_sent' then 'not_sent' else 'settled' end,
    p_cost_micro_usd, p_cost_reported);

  claim_held := job_run_record.status = 'processing'
    and job_run_record.claim_token is not distinct from p_claim_token;

  if p_outcome = 'not_sent'
    and p_error_code in ('provider_rate_limited', 'provider_unavailable', 'provider_timeout')
    and not p_final_round
  then
    update app.market_tracking_requests as request_row set
      status = 'pending',
      reservation_id = null,
      updated_at = settled_time,
      lock_version = request_row.lock_version + 1
    where request_row.id = request_record.id;
    if claim_held then
      update app.job_runs as job_run_row set
        status = 'pending'::app.work_status,
        claim_token = null,
        lease_expires_at = null,
        heartbeat_at = settled_time
      where job_run_row.id = job_run_record.id;
    end if;
    return query select 'released'::text, 'pending'::text, null::uuid;
    return;
  end if;

  if p_outcome = 'resolved' then
    select result.* into tracked
    from private.track_market_company(
      p_exa_company_id, pg_catalog.btrim(p_name), p_domain, request_record.entry_reason) as result;
    if tracked.outcome not in ('tracked', 'revived', 'already_tracked') then
      raise exception using errcode = '55000',
        message = 'A confirmed company could not be tracked.';
    end if;
    select company_row.* into company_record
    from app.market_companies as company_row
    where company_row.id = tracked.market_company_id
    for update;
    confirmed_company_id := company_record.id;
    if request_record.entry_reason = 'member' and company_record.tracked_by_member_id is null
    then
      update app.market_companies as company_row set
        tracked_by_member_id = request_record.requested_by_member_id,
        tracked_by_member_at = settled_time,
        lock_version = company_row.lock_version + 1,
        updated_at = settled_time
      where company_row.id = company_record.id;
    end if;
    if request_record.entry_reason = 'peer' and request_record.crust_company_id is not null then
      linked := request_record.domain is not null
        and company_record.domain is not null
        and request_record.domain
          = private.autonomous_sourcing_company_domain_key(company_record.domain);
      if linked then
        attached := private.attach_market_company_identifier(
          company_record.id, 'crust_id', request_record.crust_company_id, 'request',
          request_record.id);
        linked := attached in ('attached', 'already_attached');
      end if;
    end if;
    new_status := 'tracked';
    new_result_code := 'confirmed';
  elsif p_outcome = 'unresolved' then
    new_status := 'not_confirmed';
    new_result_code := 'not_matched';
  elsif p_outcome = 'ambiguous' then
    new_status := 'not_confirmed';
    new_result_code := 'ambiguous';
  elsif p_outcome = 'failed' then
    new_status := 'failed';
    new_result_code := 'provider_failed';
  else
    new_status := 'not_sent';
    new_result_code := case
      when p_error_code in ('provider_rate_limited', 'provider_not_configured',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_not_entitled') then p_error_code
      else 'provider_unavailable' end;
  end if;

  update app.market_tracking_requests as request_row set
    status = new_status,
    result_code = new_result_code,
    market_company_id = confirmed_company_id,
    exa_company_id = case when p_outcome = 'resolved' then p_exa_company_id end,
    crust_linked = linked,
    cost_micro_usd = p_cost_micro_usd,
    cost_reported = p_cost_reported,
    settled_at = settled_time,
    updated_at = settled_time,
    lock_version = request_row.lock_version + 1
  where request_row.id = request_record.id;
  if claim_held then
    perform private.end_market_tracking_job(job_run_record.id, new_result_code);
  end if;
  return query select 'recorded'::text, new_status, confirmed_company_id;
end
$function$;

-- Fail: ends or releases a job that sent no lookup, fenced by the claim and its lease. The worker
-- names why: tracking is not configured, the text mentions a protected attribute, the shared gate is
-- unavailable, or it stayed busy or rate-limited through the last round. A release hands the job back
-- for another round with no code and leaves the request pending. Ending sets the request not_sent with
-- the code. A request that is dispatching cannot be ended here, because its lookup may have been sent:
-- only record or the next claim settles it.
-- Closed outcomes: ended, released, stale, not_found, invalid_request.
create function private.fail_market_tracking_request(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_result_code text,
  p_release boolean
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  failed_time timestamptz := pg_catalog.transaction_timestamp();
  job_run_record app.job_runs%rowtype;
  request_record app.market_tracking_requests%rowtype;
begin
  if p_job_run_id is null or p_claim_token is null or p_release is null
    or (p_release and p_result_code is not null)
    or (not p_release and (p_result_code is null or p_result_code not in (
      'configuration_unavailable', 'query_refused', 'gate_unavailable', 'gate_busy',
      'provider_rate_limited')))
  then
    return query select 'invalid_request'::text;
    return;
  end if;

  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'track-market-company-v1'
    and job_run_row.subject_type = 'market_tracking_request'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  if job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;

  select request_row.* into request_record
  from app.market_tracking_requests as request_row
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id
  for update;
  if request_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  if request_record.status <> 'pending' then
    return query select 'invalid_request'::text;
    return;
  end if;

  if p_release then
    update app.job_runs as job_run_row set
      status = 'pending'::app.work_status,
      claim_token = null,
      lease_expires_at = null,
      heartbeat_at = failed_time
    where job_run_row.id = job_run_record.id;
    return query select 'released'::text;
    return;
  end if;

  update app.market_tracking_requests as request_row set
    status = 'not_sent',
    result_code = p_result_code,
    settled_at = failed_time,
    updated_at = failed_time,
    lock_version = request_row.lock_version + 1
  where request_row.id = request_record.id;
  perform private.end_market_tracking_job(job_run_record.id, p_result_code);
  return query select 'ended'::text;
end
$function$;

-- The retries-exhausted state. A live lease is waited out, so a claimant that finishes wins and an
-- abandoned final claim becomes visible as retries exhausted. A lookup the abandoned claim left
-- dispatching is settled first and is never sent again. A request still pending ends not_sent with
-- retries_exhausted and its job is dead-lettered; a request that already ended keeps its answer.
-- Closed outcomes: dead_lettered, replayed, busy, not_found.
create function private.dead_letter_market_tracking_request(p_job_run_id uuid)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  dead_time timestamptz := pg_catalog.transaction_timestamp();
  job_run_record app.job_runs%rowtype;
begin
  if p_job_run_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'track-market-company-v1'
    and job_run_row.subject_type = 'market_tracking_request'
  for update;
  if job_run_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'replayed'::text, null::timestamptz;
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, job_run_record.lease_expires_at;
    return;
  end if;

  perform private.interrupt_market_tracking_request(job_run_record.id);
  update app.market_tracking_requests as request_row set
    status = 'not_sent',
    result_code = 'retries_exhausted',
    settled_at = dead_time,
    updated_at = dead_time,
    lock_version = request_row.lock_version + 1
  where request_row.id = job_run_record.subject_id
    and request_row.job_run_id = job_run_record.id
    and request_row.status = 'pending';
  perform private.end_market_tracking_job(job_run_record.id, 'retries_exhausted');
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.market_company_identifier_value_is_valid(text, text) is
  'PRO-752. True when a value is a well-formed identifier of its kind: an exa_id or crust_id trimmed with 1 to 64 characters, or a domain that is the exact normalised host of an employer (private.autonomous_sourcing_company_domain_key and private.is_employer_identity_domain). False for an unknown kind or a null. The identifier, conflict and request tables'' checks read it. Helper, granted to no runtime.';
comment on function private.attach_market_company_identifier(uuid, text, text, text, uuid) is
  'PRO-752. Attaches one identifier to a market company and never raises on data. Takes a try advisory lock on the identifier and skip-locked key shares on the company rows it writes against, so it never waits. Answers attached, already_attached, conflict (another company holds it: one conflict row is recorded unless an open one exists or a resolved one exists for the pair in either direction, and nothing moves), skipped_busy (a lock was held: the daily repair attaches it) or skipped_invalid (not an identifier of its kind, or a second Exa id). Helper, granted to no runtime.';
comment on function private.sync_market_company_identifiers() is
  'PRO-752. Trigger function of an ordinary trigger on app.market_companies: attaches the Exa id, Crustdata id and domain of an inserted row, and a Crustdata id or domain that an update changed, as source market_row. Never waits and never raises on data. Granted to no runtime.';
comment on function private.backfill_market_company_identifiers() is
  'PRO-752. Attaches the identifiers every market company holds, oldest company first, so the oldest holder of a shared domain keeps it and each later one is an open conflict. Idempotent. Returns how many rows it attached. Helper, granted to no runtime.';
comment on function private.interrupt_market_tracking_request(uuid) is
  'PRO-752. Settles the request a lapsed claimant left dispatching as failed with lookup_interrupted, charging the reservation''s own price with the cost not reported, so the lookup is never sent again. The caller holds the job run. Returns 0 or 1. Helper, granted to no runtime.';
comment on function private.end_market_tracking_job(uuid, text) is
  'PRO-752. Ends a tracking job run with a result code and clears its claim: identifier_match, confirmed, not_matched, ambiguous and identifier_conflict succeed, retries_exhausted dead-letters it, every other code fails it with the code as its error. The caller holds the job run. Helper, granted to no runtime.';
comment on function private.queue_market_tracking_request(uuid, uuid) is
  'PRO-752. Writes the job run and the ids-only outbox event of a tracking request, and returns the job run id. The event payload carries the job id as recordId and no company text. Helper, granted to no runtime.';
comment on function private.market_tracking_request_json(app.market_tracking_requests) is
  'PRO-752. What a web door may show of a request: id, entry reason, status, result code, name, domain, company id and the two days. Never the Crustdata id, the cost, the reservation or the Member. Helper, granted to no runtime.';
comment on function private.settle_market_company_tracking(date) is
  'PRO-652, PRO-752. The daily dormancy pass for a UTC day, called from inside the refresh''s own door. Locks the run row and then every market row in ascending Exa id order, inserts pointed companies that have no row, then clears the quiet day of companies a Role points at, a Member tracks or that are live (reviving dormant ones), makes a tracked company with none of those dormant once its quiet day is the policy''s number of days old, and sets the quiet day the first time it sees none. Then it repairs identifiers, at most 500 a pass in Exa id order so a pass never holds more advisory locks than that: every Exa id, Crustdata id and domain a row carries that the company holds no row or conflict for is attached, and a conflict the trigger skipped is recorded. The day is settled once: a repeat answers already_settled. Writes the counts on the run row. Helper, granted to no runtime.';

comment on function private.request_market_company_tracking(uuid, uuid, text, text, uuid, uuid) is
  'PRO-752. Web only. Active-Member command that asks to track a company by name or domain. A domain an identifier holds for a company tracks it with no lookup (revived if dormant; the Member becomes its tracker unless another Member already is); otherwise one request and one lookup job and ids-only event are queued. A name alone never matches. Member requests are never limited. Takes the Member row for share and the advisory lock of the request key; the same key and company text replays, other text is an idempotency conflict. Writes one market_signals.company_tracking_requested audit row with ids, the entry reason, status and code, and no company text. Closed outcomes: queued, tracked, already_tracked, idempotency_conflict, invalid_request, actor_forbidden.';
comment on function private.untrack_market_company_by_member(uuid, uuid, uuid, bigint, uuid, uuid) is
  'PRO-752. Web only. Active-Member command that stops a company''s direct tracking, whoever started it, against the lock version the Member read. Locks the company row, then the idempotency record (scope market_company.member_tracking:<id>, 24 hours). Clears the tracker and its day, leaves tracking_status alone, and writes one market_signals.company_tracking_stopped audit row. A company no Member tracks is unchanged. Closed outcomes: untracked, unchanged, conflict, idempotency_conflict, not_found, invalid_request, actor_forbidden.';
comment on function private.load_market_tracking_request(uuid, uuid, uuid) is
  'PRO-752. Web only. Active-Member read of one tracking request through private.market_tracking_request_json. Stable, takes no lock and writes nothing. Closed outcomes: loaded, not_found, actor_forbidden.';
comment on function private.load_market_company_identifier_conflicts(uuid, uuid) is
  'PRO-752. Web only. Active-Member read of the open identifier conflicts, oldest first, at most 200, with both companies, the kind, the value and the lock version, and whether more are open. Stable, takes no lock and writes nothing. Closed outcomes: loaded, actor_forbidden.';
comment on function private.resolve_market_company_identifier_conflict(uuid, uuid, uuid, text, bigint, uuid) is
  'PRO-752. Web only. Active-Member command that resolves an open identifier conflict as kept_holder or moved_to_claimant (never an Exa id). Takes the Member row for share, the identifier''s advisory lock, the conflict row and the identifier row. A resolved conflict is final for its pair of companies. A move points every other open conflict on the identifier at the new holder. Writes one market_signals.identifier_conflict_resolved audit row with ids and the kind. Closed outcomes: resolved, unchanged, stale, conflict, not_found, invalid_request, actor_forbidden.';

comment on function private.request_market_company_peer_tracking(text, text, text, text, uuid) is
  'PRO-752. Worker only. Asks for a peer company on behalf of a job. Takes the advisory lock of the request key, then the lock of the UTC day''s peer tracking. An exact Crustdata id or domain match tracks the company with no lookup and no count toward the daily limit; a Crustdata id and a domain that name two companies record a conflict and track nothing; otherwise the daily limit (the policy''s peer_tracking_daily_limit, counted over today''s queued lookups that did not end unsent) decides between one queued lookup job and limit_reached. A replay of the same key and company text answers from the stored request. Closed outcomes: queued, tracked, conflict, limit_reached, idempotency_conflict, invalid_request.';
comment on function private.find_market_company_by_identifier(text, text) is
  'PRO-752. Worker only. The market company an exa_id, crust_id or domain belongs to, or none; a domain is normalised first. Stable, takes no lock and writes nothing. Closed outcomes: found, not_found, invalid_request.';
comment on function private.claim_market_tracking_request(uuid) is
  'PRO-752. Worker only. Claims a tracking request''s job for 660 seconds. A lookup a lapsed claim left dispatching is settled as interrupted first and the job ends lookup_interrupted. Returns the company text and the text to send, which never leave the worker''s step. Closed outcomes: claimed, busy, stale, not_found, interrupted.';
comment on function private.begin_market_tracking_lookup(uuid, uuid, text) is
  'PRO-752. Worker only. Fenced by the claim. Skips a text the caller refused (query_refused), or reserves the lookup''s price from the talent intelligence cap under company_lookup with a key that carries the attempt number, and writes the dispatching state in the same transaction. A cap that is reached ends the request with no reservation. Closed outcomes: admitted, query_refused, cap_reached, stale, invalid_request.';
comment on function private.record_market_tracking_lookup(uuid, uuid, text, text, text, text, bigint, boolean, text, boolean) is
  'PRO-752. Worker only. Records what the paid lookup answered and ends or releases the attempt. Not fenced by the claim, because the provider was paid either way. Settles the reservation, tracks a resolved company with the request''s entry reason, makes the asking Member its tracker when it has none, attaches a peer''s Crustdata id only when the request''s domain is the company''s domain, and ends the request and its job with the code the answer implies. A request that is no longer dispatching is unchanged. Closed outcomes: recorded, released, unchanged, not_found, invalid_request.';
comment on function private.fail_market_tracking_request(uuid, uuid, text, boolean) is
  'PRO-752. Worker only. Ends or releases a job that sent no lookup, fenced by the claim and its lease. A request that is dispatching cannot be ended here. Closed outcomes: ended, released, stale, not_found, invalid_request.';
comment on function private.dead_letter_market_tracking_request(uuid) is
  'PRO-752. Worker only. The retries-exhausted state: waits out a live lease, settles a lookup the abandoned claim left dispatching as interrupted, ends a pending request not_sent with retries_exhausted and dead-letters its job. Closed outcomes: dead_lettered, replayed, busy, not_found.';

revoke all privileges on function
  private.market_company_identifier_value_is_valid(text, text),
  private.attach_market_company_identifier(uuid, text, text, text, uuid),
  private.sync_market_company_identifiers(),
  private.backfill_market_company_identifiers(),
  private.interrupt_market_tracking_request(uuid),
  private.end_market_tracking_job(uuid, text),
  private.queue_market_tracking_request(uuid, uuid),
  private.market_tracking_request_json(app.market_tracking_requests),
  private.request_market_company_tracking(uuid, uuid, text, text, uuid, uuid),
  private.untrack_market_company_by_member(uuid, uuid, uuid, bigint, uuid, uuid),
  private.load_market_tracking_request(uuid, uuid, uuid),
  private.load_market_company_identifier_conflicts(uuid, uuid),
  private.resolve_market_company_identifier_conflict(uuid, uuid, uuid, text, bigint, uuid),
  private.request_market_company_peer_tracking(text, text, text, text, uuid),
  private.find_market_company_by_identifier(text, text),
  private.claim_market_tracking_request(uuid),
  private.begin_market_tracking_lookup(uuid, uuid, text),
  private.record_market_tracking_lookup(uuid, uuid, text, text, text, text, bigint, boolean, text, boolean),
  private.fail_market_tracking_request(uuid, uuid, text, boolean),
  private.dead_letter_market_tracking_request(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.request_market_company_tracking(uuid, uuid, text, text, uuid, uuid),
  private.untrack_market_company_by_member(uuid, uuid, uuid, bigint, uuid, uuid),
  private.load_market_tracking_request(uuid, uuid, uuid),
  private.load_market_company_identifier_conflicts(uuid, uuid),
  private.resolve_market_company_identifier_conflict(uuid, uuid, uuid, text, bigint, uuid)
to provena_web;

grant execute on function
  private.request_market_company_peer_tracking(text, text, text, text, uuid),
  private.find_market_company_by_identifier(text, text),
  private.claim_market_tracking_request(uuid),
  private.begin_market_tracking_lookup(uuid, uuid, text),
  private.record_market_tracking_lookup(uuid, uuid, text, text, text, text, bigint, boolean, text, boolean),
  private.fail_market_tracking_request(uuid, uuid, text, boolean),
  private.dead_letter_market_tracking_request(uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 10. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door record;
  role_name text;
  table_name text;
begin
  foreach table_name in array array[
    'market_company_identifier_conflicts', 'market_company_identifiers',
    'market_tracking_requests'
  ] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
        where class_row.oid = pg_catalog.to_regclass('app.' || table_name))
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)
          and policy_row.polname = 'backup_select') <> 1
      or (select pg_catalog.count(*) from pg_catalog.pg_policy as policy_row
        where policy_row.polrelid = pg_catalog.to_regclass('app.' || table_name)) <> 1
    then
      raise exception 'A company tracking table lacks row-level security: %', table_name;
    end if;
  end loop;

  for door in
    select proc_row.oid::pg_catalog.regprocedure as signature,
      proc_row.proname::text as door_name
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'market_company_identifier_value_is_valid', 'attach_market_company_identifier',
        'sync_market_company_identifiers', 'backfill_market_company_identifiers',
        'interrupt_market_tracking_request', 'end_market_tracking_job',
        'queue_market_tracking_request', 'market_tracking_request_json',
        'request_market_company_tracking', 'untrack_market_company_by_member',
        'load_market_tracking_request', 'load_market_company_identifier_conflicts',
        'resolve_market_company_identifier_conflict', 'request_market_company_peer_tracking',
        'find_market_company_by_identifier', 'claim_market_tracking_request',
        'begin_market_tracking_lookup', 'record_market_tracking_lookup',
        'fail_market_tracking_request', 'dead_letter_market_tracking_request')
  loop
    foreach role_name in array array[
      'provena_web', 'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(role_name, door.signature, 'EXECUTE') <> (
        (role_name = 'provena_web' and door.door_name in (
          'request_market_company_tracking', 'untrack_market_company_by_member',
          'load_market_tracking_request', 'load_market_company_identifier_conflicts',
          'resolve_market_company_identifier_conflict'))
        or (role_name = 'provena_worker' and door.door_name in (
          'request_market_company_peer_tracking', 'find_market_company_by_identifier',
          'claim_market_tracking_request', 'begin_market_tracking_lookup',
          'record_market_tracking_lookup', 'fail_market_tracking_request',
          'dead_letter_market_tracking_request')))
      then
        raise exception 'A company tracking function grant is wrong: % for %',
          door.signature, role_name;
      end if;
    end loop;
  end loop;

  if (select pg_catalog.count(*) from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'market_company_identifier_value_is_valid', 'attach_market_company_identifier',
          'sync_market_company_identifiers', 'backfill_market_company_identifiers',
          'interrupt_market_tracking_request', 'end_market_tracking_job',
          'queue_market_tracking_request', 'market_tracking_request_json',
          'request_market_company_tracking', 'untrack_market_company_by_member',
          'load_market_tracking_request', 'load_market_company_identifier_conflicts',
          'resolve_market_company_identifier_conflict', 'request_market_company_peer_tracking',
          'find_market_company_by_identifier', 'claim_market_tracking_request',
          'begin_market_tracking_lookup', 'record_market_tracking_lookup',
          'fail_market_tracking_request', 'dead_letter_market_tracking_request')) <> 20
  then
    raise exception 'The company tracking functions are incomplete.';
  end if;

  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.prosrc like '%company\_facts%'
      and (proc_row.proname like '%market\_company\_identifier%'
        or proc_row.proname like '%market\_tracking%'
        or proc_row.proname like '%market\_company\_tracking%'
        or proc_row.proname like '%market\_company\_by\_member%')
  ) then
    raise exception 'A company tracking function reads company_facts.';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgrelid = 'app.market_companies'::pg_catalog.regclass
      and trigger_row.tgname = 'market_companies_identifiers_sync'
      and not trigger_row.tgisinternal and trigger_row.tgconstraint = 0)
  then
    raise exception 'The market company identifier trigger is missing.';
  end if;

  if exists (
    select 1 from app.market_companies as company_row
    where (select pg_catalog.count(*) from app.market_company_identifiers as identifier_row
        where identifier_row.market_company_id = company_row.id
          and identifier_row.kind = 'exa_id') <> 1)
  then
    raise exception 'The identifier backfill left a market company without exactly one Exa id.';
  end if;
end
$check$;

-- Purely additive for a deployed build: three tables, four columns and a trigger that no deployed
-- runtime reads or writes, twelve doors nothing deployed calls, and two replaced bodies that keep their
-- signatures and outcomes. No runtime floor moves, so the floor stays where the ledger's previous head
-- left it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261129071357', '20261127081500', null);

reset search_path;
reset role;

commit;
