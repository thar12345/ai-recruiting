begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-656. Once a UTC day the market refresh asks a research model, with the web search it
-- must use, what happened lately to the industries the switched-on Roles recruit from and to
-- the companies the market scores highest, and keeps each event that code can ground as a
-- sourced, dated market signal. A task is one subject on one day: one industry or one tracked
-- company. The daily door picks at most the policy's industry limit plus its top-company count
-- of them, so the day's tasks never scale with the number of tracked companies, and queues one
-- job and one ids-only event for each.
--
-- The model's answer is untrusted and is read event by event in TypeScript (the domain's
-- grounding), which kept or dropped each event under a closed reason before any door here sees
-- it. The record door checks what it is given against the same rules, stores each kept event
-- as a signal with no name, title or free text, and queues a strong event for a company the
-- market does not track as a candidate: an Exa lookup, paid from the same daily cap, tracks the
-- company only when Exa returns it. The model's name and domain for a candidate exist only
-- until its lookup settles. Liveness and the openness score are never evaluated here: a news
-- signal is inserted not live, and the TypeScript evaluation the worker runs afterwards sets it.
--
-- Both paid calls are fenced in PostgreSQL. The begin door reserves the research call under the
-- day's cap and writes its AI run before the call, so a re-run step never sends a task twice,
-- and a call a crash left behind is charged its reserve by the next claim and never repeated.
-- A candidate's lookup is written, with its reservation, before it is sent, the same way.
-- Every worker door locks the task and then the job run, as the 644 build doors do, and then
-- takes the AI run, the day's run row and the reservation and, last, market rows in ascending
-- Exa id order, which is the order the dormancy pass, the reserve and settle doors and the
-- daily refresh already follow. A candidate row is locked only by a door that holds its task.
-- Nothing in this migration calls a provider.

do $check$
declare
  table_name text;
  function_signature text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'ai_prompt_versions',
    'ai_runs',
    'job_runs',
    'outbox_events',
    'market_companies',
    'market_refresh_runs',
    'market_refresh_spend_reservations',
    'market_signals'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the market news research relies on is missing: %', table_name;
    end if;
  end loop;
  foreach function_signature in array array[
    'private.current_autonomous_sourcing_policy()',
    'private.autonomous_sourcing_market_targets(uuid)',
    'private.ensure_market_refresh_run(date)',
    'private.reserve_market_refresh_spend(text,text,uuid)',
    'private.settle_market_refresh_spend(uuid,text,bigint,boolean)',
    'private.track_market_company(text,text,text,text)',
    'private.ai_run_cost_is_valid(bigint,text)',
    'private.ai_run_is_open(uuid)',
    'private.record_ai_run_cost(uuid,boolean,bigint,text)',
    'private.market_signal_json_keys_match(jsonb,text[])',
    'private.market_signal_json_integer_in(jsonb,numeric,numeric)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the market news research relies on is missing: %',
        function_signature;
    end if;
  end loop;
  if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname = 'listed_on'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.job_runs'::pg_catalog.regclass
        and attribute_row.attname = 'refresh_bucket'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_signals'::pg_catalog.regclass
        and attribute_row.attname = 'ai_run_id'
        and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_refresh_runs'::pg_catalog.regclass
        and attribute_row.attname = 'snapshot_enqueued_at'
        and not attribute_row.attisdropped)
  then
    raise exception 'A column the market news research relies on is missing.';
  end if;
  if not exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.id = 'aa000000-0000-4000-8000-000000000001'
      and prompt_row.capability = 'market_news_research')
  then
    raise exception 'The market news research prompt is not seeded.';
  end if;
  foreach table_name in array array['market_news_tasks', 'market_news_company_candidates'] loop
    if pg_catalog.to_regclass('app.' || table_name) is not null then
      raise exception 'The market news research tables already exist: %', table_name;
    end if;
  end loop;
  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'market_news_industry_limit', 'market_news_lookback_days',
          'market_news_dedupe_days', 'market_news_confirmations_per_task')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_refresh_runs'::pg_catalog.regclass
        and attribute_row.attname in (
          'news_enqueued_at', 'news_enqueue_outcome', 'news_industry_tasks',
          'news_company_tasks')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname in ('listed_on_source_url', 'listed_on_ai_run_id')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'market_news_detail_strength', 'market_news_leader_role',
          'market_news_dedupe_key', 'market_news_drop_counts_are_valid',
          'market_news_drop_counts_total', 'market_news_bump_drop_counts',
          'market_news_payload_item_is_valid', 'insert_market_news_signal',
          'end_market_news_job', 'end_market_news_task', 'interrupt_market_news_research',
          'enqueue_market_news_research', 'claim_market_news_research',
          'begin_market_news_research', 'record_market_news_research',
          'begin_market_news_company_lookup', 'settle_market_news_company_lookup',
          'release_market_news_research', 'complete_market_news_research',
          'fail_market_news_research', 'dead_letter_market_news_research'))
  then
    raise exception 'The market news research objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The research numbers, in the policy row
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no row trigger, so
-- version 1 reads these values without an update, a lane or a test never inserts a version, and
-- every insert that lists its own columns keeps working. A limit of 0 turns industry research
-- off, and 0 confirmations makes every strong event for an untracked company a dropped one.
alter table app.autonomous_sourcing_policy_versions
  add column market_news_industry_limit smallint not null default 10,
  add column market_news_lookback_days smallint not null default 90,
  add column market_news_dedupe_days smallint not null default 14,
  add column market_news_confirmations_per_task smallint not null default 5,
  add constraint autonomous_sourcing_policy_versions_market_news_industry_check check (
    market_news_industry_limit between 0 and 100),
  add constraint autonomous_sourcing_policy_versions_market_news_lookback_check check (
    market_news_lookback_days between 1 and 730),
  add constraint autonomous_sourcing_policy_versions_market_news_dedupe_check check (
    market_news_dedupe_days between 0 and 90),
  add constraint autonomous_sourcing_policy_versions_market_news_confirm_check check (
    market_news_confirmations_per_task between 0 and 20);

comment on column app.autonomous_sourcing_policy_versions.market_news_industry_limit is
  'PRO-656. How many industries the daily news research covers, from 0 to 100: the industries of the tracked companies that switched-on Roles point at, most Roles first. 0 turns industry research off. The top companies it also covers are market_top_companies.';
comment on column app.autonomous_sourcing_policy_versions.market_news_lookback_days is
  'PRO-656. How many days back from the research day an event may be dated, from 1 to 730. An older event is dropped.';
comment on column app.autonomous_sourcing_policy_versions.market_news_dedupe_days is
  'PRO-656. Within how many days, either side and inclusive, two news signals of the same kind for one company are the same event, from 0 to 90. The first stored is kept and its strength is not changed.';
comment on column app.autonomous_sourcing_policy_versions.market_news_confirmations_per_task is
  'PRO-656. The most strong events for an untracked company one research task may queue an Exa lookup for, from 0 to 20. A strong event past the limit is dropped.';

-- ---------------------------------------------------------------------------
-- 2. The day's run row, and the market company's listing
-- ---------------------------------------------------------------------------

-- Every column is nullable or defaulted, and the doors that insert a run row list their own
-- columns, so the reserve, settle, backfill and refresh doors keep working as they are.
alter table app.market_refresh_runs
  add column news_enqueued_at timestamptz,
  add column news_enqueue_outcome text,
  add column news_industry_tasks integer not null default 0,
  add column news_company_tasks integer not null default 0,
  add constraint market_refresh_runs_news_outcome_check check (
    news_enqueue_outcome is null
    or news_enqueue_outcome in ('queued', 'prompt_unavailable', 'nothing_to_research')),
  add constraint market_refresh_runs_news_enqueued_check check (
    (news_enqueued_at is null) = (news_enqueue_outcome is null)
    and news_industry_tasks >= 0 and news_company_tasks >= 0
    and (coalesce(news_enqueue_outcome = 'queued', false)
      or (news_industry_tasks = 0 and news_company_tasks = 0)));

comment on column app.market_refresh_runs.news_enqueued_at is
  'PRO-656. When the daily news door finished queuing the day''s research tasks, or found it could queue none. The door runs once a day: a later call answers already_enqueued. Null until it has.';
comment on column app.market_refresh_runs.news_enqueue_outcome is
  'PRO-656. How the daily news door ended: queued, prompt_unavailable (no prompt version is active, so nothing was queued and nothing was spent) or nothing_to_research (no industry and no company to cover). Null with news_enqueued_at.';
comment on column app.market_refresh_runs.news_industry_tasks is
  'PRO-656. How many industry tasks the daily news door queued for the day.';
comment on column app.market_refresh_runs.news_company_tasks is
  'PRO-656. How many company tasks the daily news door queued for the day.';

-- A news source can say the day a company was listed. The day is written once, with the page
-- that said it and the AI run that read it, and never overwritten, so a later Member edit wins
-- over it. The two new columns are null together and only when listed_on is set, which no
-- deployed writer can violate: nothing deployed writes listed_on or either column.
alter table app.market_companies
  add column listed_on_source_url text,
  add column listed_on_ai_run_id uuid,
  add constraint market_companies_listed_on_ai_run_fkey
    foreign key (listed_on_ai_run_id) references app.ai_runs (id) on delete restrict,
  add constraint market_companies_listed_on_source_check check (
    (listed_on_source_url is null) = (listed_on_ai_run_id is null)
    and (listed_on_source_url is null or listed_on is not null)
    and (listed_on_source_url is null
      or (listed_on_source_url ~ '^https://'
        and pg_catalog.char_length(listed_on_source_url) <= 2048)));

comment on column app.market_companies.listed_on_source_url is
  'PRO-656. The https page a news source reported the listing at. Null with listed_on_ai_run_id, and only when listed_on is set. Written once with listed_on and never overwritten.';
comment on column app.market_companies.listed_on_ai_run_id is
  'PRO-656. The AI run that read the news that gave listed_on. Null with listed_on_source_url.';

-- ---------------------------------------------------------------------------
-- 3. Helpers whose literals the catalogue test ties to the domain, granted to no runtime
-- ---------------------------------------------------------------------------

-- The strength the code maps a pair of kind and detail to, null for a pair not in the table.
-- The model never sets a strength. The domain's marketNewsDetailStrengths holds the same table.
create function private.market_news_detail_strength(p_kind text, p_detail text)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case p_kind || ':' || p_detail
    when 'layoffs:scale_major' then 'high'
    when 'layoffs:scale_notable' then 'medium'
    when 'layoffs:scale_small' then 'low'
    when 'hiring_freeze:freeze_company_wide' then 'medium'
    when 'hiring_freeze:freeze_partial' then 'low'
    when 'down_round:share_price_fall' then 'medium'
    when 'down_round:valuation_cut' then 'high'
    when 'leadership_exits:exit_ceo' then 'high'
    when 'leadership_exits:exit_founder' then 'high'
    when 'leadership_exits:exit_function_head' then 'medium'
    when 'acquired:deal_announced' then 'medium'
    when 'acquired:deal_completed' then 'high'
    when 'rto_mandate:mandate_full_office' then 'medium'
    when 'rto_mandate:mandate_hybrid_increase' then 'low'
    when 'rto_mandate:mandate_relocation' then 'medium'
    when 'strategy_change:strategy_pivot' then 'medium'
    when 'strategy_change:strategy_restructuring' then 'low'
    when 'strategy_change:strategy_scandal' then 'medium'
  end;
$function$;

-- The role an exit detail names, null for every other detail. A leadership exit is stored as a
-- role and never as a person.
create function private.market_news_leader_role(p_detail text)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select case p_detail
    when 'exit_ceo' then 'ceo'
    when 'exit_founder' then 'founder'
    when 'exit_function_head' then 'function_head'
  end;
$function$;

-- The key one stored news signal carries, so the same kind on the same day is one row. A
-- data-rule signal's key has no news prefix, so the two cannot meet.
create function private.market_news_dedupe_key(p_kind text, p_occurred_on date)
returns text
language sql
immutable
security definer
set search_path = ''
as $function$
  select 'news:' || p_kind || ':' || pg_catalog.to_char(p_occurred_on, 'YYYY-MM-DD');
$function$;

-- A task's drop counts: exactly the fourteen reasons, each a whole number from 0 to 20.
create function private.market_news_drop_counts_are_valid(p_value jsonb)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $function$
  select case
    when private.market_signal_json_keys_match(p_value, array[
      'company_not_tracked', 'company_unconfirmed', 'company_unidentified',
      'confirmation_limit', 'date_future', 'date_invalid', 'date_missing',
      'date_too_old', 'detail_mismatch', 'duplicate', 'kind_unknown',
      'personal_data', 'source_invalid', 'source_not_returned'])
    then not exists (
      select 1 from pg_catalog.jsonb_each(p_value) as entry(key, value)
      where not private.market_signal_json_integer_in(entry.value, 0, 20))
    else false
  end;
$function$;

create function private.market_news_drop_counts_total(p_value jsonb)
returns integer
language sql
immutable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.sum((entry.value)::pg_catalog.int4), 0)::pg_catalog.int4
  from pg_catalog.jsonb_each_text(p_value) as entry(key, value);
$function$;

create function private.market_news_bump_drop_counts(
  p_value jsonb,
  p_reason text,
  p_by integer
)
returns jsonb
language sql
immutable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_set(
    p_value, array[p_reason],
    pg_catalog.to_jsonb((p_value ->> p_reason)::pg_catalog.int4 + p_by));
$function$;

-- ---------------------------------------------------------------------------
-- 4. Tables
-- ---------------------------------------------------------------------------

create table app.market_news_tasks (
  id uuid not null default pg_catalog.gen_random_uuid(),
  run_id uuid not null,
  research_on date not null,
  scope text not null,
  subject_key text not null,
  industry_label text,
  market_company_id uuid,
  selection_rank integer not null,
  job_run_id uuid not null,
  prompt_version_id uuid,
  ai_run_id uuid,
  reservation_id uuid,
  status text not null default 'queued',
  result_code text,
  events_returned integer not null default 0,
  signals_inserted integer not null default 0,
  duplicates integer not null default 0,
  candidates_queued integer not null default 0,
  listed_recorded integer not null default 0,
  drop_counts_json jsonb not null default '{"company_not_tracked":0,"company_unconfirmed":0,"company_unidentified":0,"confirmation_limit":0,"date_future":0,"date_invalid":0,"date_missing":0,"date_too_old":0,"detail_mismatch":0,"duplicate":0,"kind_unknown":0,"personal_data":0,"source_invalid":0,"source_not_returned":0}'::jsonb,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint market_news_tasks_pkey primary key (id),
  constraint market_news_tasks_subject_day_key unique (research_on, subject_key),
  constraint market_news_tasks_job_run_key unique (job_run_id),
  constraint market_news_tasks_ai_run_key unique (ai_run_id),
  constraint market_news_tasks_reservation_key unique (reservation_id),
  constraint market_news_tasks_run_fkey
    foreign key (run_id) references app.market_refresh_runs (id) on delete restrict,
  constraint market_news_tasks_company_fkey
    foreign key (market_company_id) references app.market_companies (id) on delete restrict,
  constraint market_news_tasks_job_run_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint market_news_tasks_prompt_fkey
    foreign key (prompt_version_id) references app.ai_prompt_versions (id) on delete restrict,
  constraint market_news_tasks_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint market_news_tasks_reservation_fkey
    foreign key (reservation_id)
    references app.market_refresh_spend_reservations (id) on delete restrict,
  constraint market_news_tasks_scope_check check (scope in ('industry', 'company')),
  constraint market_news_tasks_subject_check check (
    pg_catalog.char_length(subject_key) between 1 and 220
    and case scope
      when 'industry' then subject_key like 'industry:%'
        and industry_label is not null and market_company_id is null
        and pg_catalog.char_length(pg_catalog.btrim(industry_label)) between 1 and 200
      else subject_key = 'company:' || market_company_id::pg_catalog.text
        and market_company_id is not null and industry_label is null
    end),
  constraint market_news_tasks_rank_check check (selection_rank between 1 and 600),
  constraint market_news_tasks_links_check check (
    (ai_run_id is null) = (prompt_version_id is null)
    and (ai_run_id is null) = (reservation_id is null)),
  constraint market_news_tasks_status_check check (
    status in (
      'queued', 'researching', 'confirming', 'recorded', 'failed', 'cap_reached',
      'expired', 'interrupted', 'dead_lettered')),
  constraint market_news_tasks_result_check check (
    coalesce(case status
      when 'queued' then result_code is null and ai_run_id is null
      when 'researching' then result_code is null and ai_run_id is not null
      when 'confirming' then result_code is null and ai_run_id is not null
      when 'recorded' then result_code = 'recorded' and ai_run_id is not null
      when 'failed' then result_code in (
        'prompt_unavailable', 'configuration_unavailable', 'market_news_output_invalid',
        'market_news_search_missing', 'market_news_sources_invalid',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_incomplete', 'provider_permission_denied', 'provider_rate_limited',
        'provider_refused', 'provider_timeout', 'provider_unavailable',
        'provider_unknown_failure')
      when 'cap_reached' then result_code = 'cap_reached' and ai_run_id is null
      when 'expired' then result_code = 'expired' and ai_run_id is null
      when 'interrupted' then result_code = 'research_interrupted' and ai_run_id is not null
      when 'dead_lettered' then result_code = 'retries_exhausted'
      else false
    end, false)),
  constraint market_news_tasks_counts_check check (
    events_returned between 0 and 20
    and signals_inserted between 0 and 20
    and duplicates between 0 and 20
    and candidates_queued between 0 and 20
    and listed_recorded between 0 and 20),
  constraint market_news_tasks_drop_counts_check check (
    private.market_news_drop_counts_are_valid(drop_counts_json)
    and private.market_news_drop_counts_total(drop_counts_json) <= events_returned),
  constraint market_news_tasks_lock_version_check check (lock_version >= 0)
);

comment on table app.market_news_tasks is
  'PRO-656. One row per subject the daily news research covers on one UTC day: an industry (the label comes from Crustdata''s identity of a tracked company) or one tracked market company. At most one a subject a day, and at most the policy''s industry limit plus top-company count a day. Written only by the market news doors. status says where it stands, result_code how it ended, and the counts and drop_counts_json what became of the answer''s events, by closed reason. It stores no company name, no article title, no person and no text the model wrote: the industry label is the project''s own data, and the model''s text lives only in a candidate until its lookup settles.';
comment on column app.market_news_tasks.subject_key is
  'industry: and the lower-cased industry label, or company: and the market company id. Unique with the day.';
comment on column app.market_news_tasks.industry_label is
  'The industry as Crustdata named it for a tracked company, trimmed, from 1 to 200 characters. Set exactly for an industry task.';
comment on column app.market_news_tasks.selection_rank is
  'The task''s place in the day''s order of choice, from 1: industries first by the Roles that point at them, then companies by fresh score, Roles and how long since they were researched.';
comment on column app.market_news_tasks.ai_run_id is
  'The AI run of the research call, written by the begin door with the prompt version and the spend reservation before the call is made. Null while queued and for a task that ended without a call.';
comment on column app.market_news_tasks.status is
  'queued until begun, researching while the call may be in flight, confirming once the answer is stored and candidates await a lookup, recorded when the answer is stored and nothing awaits, then failed, cap_reached, expired, interrupted (a crash left the call in flight, which is charged the reserve and never repeated) or dead_lettered.';
comment on column app.market_news_tasks.events_returned is
  'How many events the answer held, kept or not, from 0 to 20. Each is exactly one of: a stored or repeated signal, a stored or repeated listing, a candidate, or a dropped event.';
comment on column app.market_news_tasks.duplicates is
  'How many events the record or a lookup found were already stored: a news signal of the same company and kind within the dedupe days, or a listing already set.';
comment on column app.market_news_tasks.drop_counts_json is
  'How many events were dropped, under each of fourteen closed reasons: the thirteen the grounding gives, company_not_tracked also when the company stopped being tracked before the answer was stored, duplicate also when the database found the event already stored, and company_unconfirmed for a candidate Exa did not confirm.';

create index market_news_tasks_company_idx
  on app.market_news_tasks (market_company_id, research_on desc);

create table app.market_news_company_candidates (
  id uuid not null default pg_catalog.gen_random_uuid(),
  task_id uuid not null,
  ordinal integer not null,
  name text,
  domain text,
  kind text not null,
  detail text not null,
  strength text not null,
  occurred_on date not null,
  source_url text not null,
  publisher text not null,
  status text not null default 'pending',
  reservation_id uuid,
  exa_company_id text,
  market_company_id uuid,
  market_signal_id uuid,
  error_code text,
  cost_micro_usd bigint,
  cost_reported boolean,
  dispatched_at timestamptz,
  settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint market_news_company_candidates_pkey primary key (id),
  constraint market_news_company_candidates_ordinal_key unique (task_id, ordinal),
  constraint market_news_company_candidates_reservation_key unique (reservation_id),
  constraint market_news_company_candidates_task_fkey
    foreign key (task_id) references app.market_news_tasks (id) on delete restrict,
  constraint market_news_company_candidates_reservation_fkey
    foreign key (reservation_id)
    references app.market_refresh_spend_reservations (id) on delete restrict,
  constraint market_news_company_candidates_company_fkey
    foreign key (market_company_id) references app.market_companies (id) on delete restrict,
  constraint market_news_company_candidates_signal_fkey
    foreign key (market_signal_id, market_company_id)
    references app.market_signals (id, market_company_id) on delete restrict,
  constraint market_news_company_candidates_ordinal_check check (ordinal between 1 and 20),
  constraint market_news_company_candidates_status_check check (
    status in (
      'pending', 'dispatching', 'confirmed', 'unconfirmed', 'uncertain', 'not_sent',
      'refused', 'cap_reached', 'expired')),
  constraint market_news_company_candidates_text_check check (
    (status in ('pending', 'dispatching')) = (name is not null)
    and (name is null
      or (pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 200
        and name !~ '[[:cntrl:]]'))
    and (domain is null
      or (status in ('pending', 'dispatching')
        and pg_catalog.char_length(pg_catalog.btrim(domain)) between 1 and 253))),
  constraint market_news_company_candidates_event_check check (
    kind in (
      'layoffs', 'hiring_freeze', 'down_round', 'leadership_exits', 'acquired',
      'rto_mandate', 'strategy_change')
    and strength = 'high'
    and coalesce(strength = private.market_news_detail_strength(kind, detail), false)
    and occurred_on >= date '1990-01-01'
    and occurred_on <= pg_catalog.date(pg_catalog.timezone('UTC', created_at))
    and source_url ~ '^https://'
    and pg_catalog.char_length(source_url) <= 2048
    and pg_catalog.char_length(publisher) between 1 and 253),
  constraint market_news_company_candidates_result_check check (
    case status
      when 'confirmed' then exa_company_id is not null and market_company_id is not null
        and error_code is null
      else exa_company_id is null and market_company_id is null and market_signal_id is null
    end
    and (exa_company_id is null
      or (pg_catalog.btrim(exa_company_id) <> ''
        and pg_catalog.char_length(exa_company_id) <= 64))),
  constraint market_news_company_candidates_error_check check (
    (error_code is null or error_code in (
      'provider_not_configured', 'provider_invalid_request',
      'provider_authentication_failed', 'provider_credits_exhausted',
      'provider_not_entitled', 'provider_rate_limited', 'provider_unavailable',
      'provider_timeout', 'provider_response_malformed',
      'provider_response_oversized', 'provider_response_over_cardinality',
      'lookup_interrupted'))
    and (status <> 'uncertain' or error_code is not null)
    and (status in ('unconfirmed', 'uncertain', 'not_sent') or error_code is null)),
  constraint market_news_company_candidates_cost_check check (
    (cost_micro_usd is null) = (cost_reported is null)
    and (cost_micro_usd is null or cost_micro_usd between 0 and 1000000000)
    and (status not in ('pending', 'dispatching', 'refused', 'cap_reached', 'expired')
      or cost_micro_usd is null)),
  constraint market_news_company_candidates_dispatch_check check (
    (reservation_id is null) = (dispatched_at is null)
    and case status
      when 'dispatching' then dispatched_at is not null
      when 'confirmed' then dispatched_at is not null
      when 'unconfirmed' then dispatched_at is not null
      when 'uncertain' then dispatched_at is not null
      else true
    end
    and (status not in ('pending', 'refused', 'cap_reached', 'expired')
      or dispatched_at is null)),
  constraint market_news_company_candidates_settled_check check (
    (status in ('pending', 'dispatching')) = (settled_at is null))
);

comment on table app.market_news_company_candidates is
  'PRO-656. A strong (high) event for a company the market does not track, held until one Exa lookup says whether the company exists. The model''s name and domain are kept only while the candidate is pending or dispatching and are cleared the moment it settles, so a settled row holds the event (kind, closed detail, strength, day, source page) and what became of it. The company that is tracked is the one Exa returned, never the model''s text. The lookup is paid from the market''s daily cap through its own reservation, written with the dispatching state before the call. Written only by the market news doors.';
comment on column app.market_news_company_candidates.name is
  'The company name the model wrote, from 1 to 200 characters. Untrusted text, held only while the candidate is pending or dispatching and null once it settles.';
comment on column app.market_news_company_candidates.domain is
  'The bare domain the model wrote, when it wrote one. Untrusted text, held only while the candidate is pending or dispatching and null once it settles.';
comment on column app.market_news_company_candidates.status is
  'pending until its lookup begins, dispatching while the lookup may be in flight, then confirmed (Exa returned the company, which is tracked, and the event is a signal), unconfirmed (Exa answered with no match, or failed after the call was sent), uncertain (the answer is unknown, or a crash left the lookup in flight and it was charged the reserve), not_sent (no lookup reached Exa, including a candidate the task ended without), refused (the text mentions a protected attribute and was never sent), cap_reached or expired (the begin refused it).';
comment on column app.market_news_company_candidates.exa_company_id is
  'Exa''s id for the company, at most 64 characters, set only when the candidate is confirmed.';
comment on column app.market_news_company_candidates.market_signal_id is
  'The signal the confirmed event became. Null when the company was confirmed and the event was already stored.';
comment on column app.market_news_company_candidates.error_code is
  'A closed provider error code, or lookup_interrupted for a lookup a crash left in flight. Never provider text.';
comment on column app.market_news_company_candidates.cost_micro_usd is
  'What the lookup cost in millionths of a US dollar: what Exa reported, or the standard price or the reserve when cost_reported is false, and 0 for a lookup that never reached Exa. Null until a lookup settles.';

create index market_news_company_candidates_status_idx
  on app.market_news_company_candidates (task_id, status);

-- ---------------------------------------------------------------------------
-- 5. The job run of a research task
-- ---------------------------------------------------------------------------

-- The claim sets the token with processing and every exit clears it in the same update, so a
-- leased job can never be observed half-claimed. The subject is the task and the bucket is the
-- UTC day it is for. The idempotency key is market-news.research: and the task id, so a task
-- has one job. The check is added not valid and then validated, and it constrains only the new
-- job type, which no deployed writer can write.
alter table app.job_runs
  add constraint job_runs_market_news_research_shape_check check (
    job_type <> 'research-market-news-v1' or (
      workload_lane = 'bulk'
      and subject_type = 'market_news_task'
      and trigger_kind is null and workflow_outbox_event_id is not null
      and attempt_number = 1
      and refresh_bucket is not null
      and ((status = 'processing') = (claim_token is not null)))) not valid;
alter table app.job_runs
  validate constraint job_runs_market_news_research_shape_check;

comment on column app.job_runs.refresh_bucket is
  'The UTC period a refresh job is for: the first day of the month for a Company Brain refresh, the UTC day for a market company lookup and for a market news research task. Null for every other job.';

-- ---------------------------------------------------------------------------
-- 6. Row level security: the backup role reads, no runtime holds a table privilege
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array['market_news_tasks', 'market_news_company_candidates'] loop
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
-- 7. Helpers that write, granted to no runtime
-- ---------------------------------------------------------------------------

-- Whether one element of a record door's payload is what the grounding could have produced: its
-- keys are exactly the shape's, every value is of its type and in its range, the strength and
-- the leader role are the ones the code maps the detail to, the day is a real day inside the
-- research window, and the publisher is the host of the source page. A shape is event (a signal
-- of a tracked company), candidate (a strong event for an untracked company) or listing.
create function private.market_news_payload_item_is_valid(
  p_item jsonb,
  p_shape text,
  p_window_from date,
  p_today date
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  occurred date;
  expected_keys text[];
begin
  expected_keys := case p_shape
    when 'event' then array[
      'marketCompanyId', 'kind', 'detail', 'strength', 'leaderRole', 'occurredOn',
      'publisher', 'sourceUrl']
    when 'candidate' then array[
      'name', 'domain', 'kind', 'detail', 'strength', 'leaderRole', 'occurredOn',
      'publisher', 'sourceUrl']
    when 'listing' then array['marketCompanyId', 'occurredOn', 'publisher', 'sourceUrl']
  end;
  if expected_keys is null
    or p_window_from is null or p_today is null
    or not private.market_signal_json_keys_match(p_item, expected_keys)
  then
    return false;
  end if;

  if p_shape in ('event', 'listing') and (
    pg_catalog.jsonb_typeof(p_item -> 'marketCompanyId') <> 'string'
    or (p_item ->> 'marketCompanyId')
      !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_item -> 'occurredOn') <> 'string'
    or (p_item ->> 'occurredOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  then
    return false;
  end if;
  begin
    occurred := (p_item ->> 'occurredOn')::pg_catalog.date;
  exception when others then
    return false;
  end;
  if pg_catalog.to_char(occurred, 'YYYY-MM-DD') <> (p_item ->> 'occurredOn')
    or occurred < p_window_from or occurred > p_today
  then
    return false;
  end if;

  if pg_catalog.jsonb_typeof(p_item -> 'publisher') <> 'string'
    or (p_item ->> 'publisher') !~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$'
    or pg_catalog.jsonb_typeof(p_item -> 'sourceUrl') <> 'string'
    or (p_item ->> 'sourceUrl') !~ '^https://[^[:space:]]+$'
    or pg_catalog.char_length(p_item ->> 'sourceUrl') > 2048
    or pg_catalog.substring(p_item ->> 'sourceUrl', '^https://([^/:?#]+)')
      is distinct from (p_item ->> 'publisher')
  then
    return false;
  end if;

  if p_shape = 'listing' then
    return true;
  end if;

  if pg_catalog.jsonb_typeof(p_item -> 'kind') <> 'string'
    or pg_catalog.jsonb_typeof(p_item -> 'detail') <> 'string'
    or pg_catalog.jsonb_typeof(p_item -> 'strength') <> 'string'
    or pg_catalog.jsonb_typeof(p_item -> 'leaderRole') not in ('string', 'null')
    or private.market_news_detail_strength(p_item ->> 'kind', p_item ->> 'detail')
      is distinct from (p_item ->> 'strength')
    or private.market_news_leader_role(p_item ->> 'detail')
      is distinct from (p_item ->> 'leaderRole')
  then
    return false;
  end if;

  if p_shape = 'candidate' and (
    p_item ->> 'strength' <> 'high'
    or pg_catalog.jsonb_typeof(p_item -> 'name') <> 'string'
    or pg_catalog.char_length(pg_catalog.btrim(p_item ->> 'name')) not between 1 and 200
    or (p_item ->> 'name') ~ '[[:cntrl:]]'
    or pg_catalog.jsonb_typeof(p_item -> 'domain') not in ('string', 'null')
    or (pg_catalog.jsonb_typeof(p_item -> 'domain') = 'string'
      and pg_catalog.char_length(pg_catalog.btrim(p_item ->> 'domain')) not between 1 and 253))
  then
    return false;
  end if;
  return true;
end
$function$;

-- Stores one news signal for a company and says whether it did. The caller holds the company's
-- row lock, so the window below cannot race another writer of the company: a news signal of the
-- same kind whose day is within the dedupe days of this one, either side and inclusive, is the
-- same event, and the first stored is kept with its strength untouched. The signal is inserted
-- not live, with exactly the closed evidence keys and no name, title or text, and the dedupe key
-- of the kind and the day is the backstop for the same day.
create function private.insert_market_news_signal(
  p_market_company_id uuid,
  p_kind text,
  p_strength text,
  p_occurred_on date,
  p_source_url text,
  p_evidence jsonb,
  p_ai_run_id uuid,
  p_dedupe_days integer
)
returns table (outcome text, signal_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  new_id uuid;
begin
  if exists (
    select 1 from app.market_signals as signal_row
    where signal_row.market_company_id = p_market_company_id
      and signal_row.origin = 'news_research'
      and signal_row.kind = p_kind
      and signal_row.occurred_on between p_occurred_on - p_dedupe_days
        and p_occurred_on + p_dedupe_days)
  then
    return query select 'duplicate'::text, null::uuid;
    return;
  end if;
  insert into app.market_signals (
    market_company_id, kind, origin, strength, occurred_on, source_url, evidence_json,
    ai_run_id, dedupe_key
  ) values (
    p_market_company_id, p_kind, 'news_research', p_strength, p_occurred_on, p_source_url,
    p_evidence, p_ai_run_id, private.market_news_dedupe_key(p_kind, p_occurred_on)
  )
  on conflict (market_company_id, dedupe_key) do nothing
  returning id into new_id;
  if new_id is null then
    return query select 'duplicate'::text, null::uuid;
    return;
  end if;
  return query select 'inserted'::text, new_id;
end
$function$;

-- Ends a research task's job run with one result code and clears its claim: recorded succeeds,
-- retries_exhausted dead-letters it and every other code fails it with the code as its error.
-- The caller holds the job run.
create function private.end_market_news_job(
  p_job_run_id uuid,
  p_result_code text
)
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
      when p_result_code = 'recorded' then 'succeeded'
      when p_result_code = 'retries_exhausted' then 'dead_lettered'
      else 'failed'
    end)::app.work_status,
    error_code = case when p_result_code = 'recorded' then null else p_result_code end,
    output_summary_json = pg_catalog.jsonb_build_object('resultCode', p_result_code),
    completed_at = ended_time,
    heartbeat_at = ended_time,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = p_job_run_id;
end
$function$;

-- Ends a task with a status and its result code. A candidate still pending goes unsent and
-- loses the model's text, and each counts as an event no company was confirmed for. The caller
-- holds the task.
create function private.end_market_news_task(
  p_task_id uuid,
  p_status text,
  p_result_code text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  ended_time timestamptz := pg_catalog.transaction_timestamp();
  unsent integer;
begin
  update app.market_news_company_candidates as candidate_row set
    status = 'not_sent',
    name = null,
    domain = null,
    settled_at = ended_time,
    updated_at = ended_time
  where candidate_row.task_id = p_task_id
    and candidate_row.status = 'pending';
  get diagnostics unsent = row_count;
  update app.market_news_tasks as task_row set
    status = p_status,
    result_code = p_result_code,
    drop_counts_json = case when unsent > 0
      then private.market_news_bump_drop_counts(
        task_row.drop_counts_json, 'company_unconfirmed', unsent)
      else task_row.drop_counts_json end,
    lock_version = task_row.lock_version + 1,
    updated_at = ended_time
  where task_row.id = p_task_id;
end
$function$;

-- Ends what a lapsed claimant left in flight. A research call still open was sent and may have
-- been charged, so it is never sent again: its AI run fails research_interrupted, its
-- reservation settles at the reserve's own price with the cost not reported, and the task ends
-- interrupted. A candidate still dispatching becomes uncertain with lookup_interrupted at the
-- lookup reserve's price, unreported, and loses the model's text. The caller holds the task and
-- its job run. The AI run is locked before the day's run row and the reservation, as the record
-- door does. Returns research when it ended the call, lookups when it ended only lookups, and
-- none otherwise.
create function private.interrupt_market_news_research(p_task_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  task_record app.market_news_tasks%rowtype;
  run_record app.ai_runs%rowtype;
  reservation_record app.market_refresh_spend_reservations%rowtype;
  candidate_record app.market_news_company_candidates%rowtype;
  interrupted_time timestamptz := pg_catalog.transaction_timestamp();
  ended_research boolean := false;
  ended_lookups integer := 0;
begin
  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = p_task_id;

  if task_record.status = 'researching' then
    select ai_run_row.* into run_record
    from app.ai_runs as ai_run_row
    where ai_run_row.id = task_record.ai_run_id
    for update;
    if private.ai_run_is_open(run_record.id) then
      select reservation_row.* into reservation_record
      from app.market_refresh_spend_reservations as reservation_row
      where reservation_row.id = task_record.reservation_id;
      perform 1 from app.market_refresh_runs as refresh_run_row
      where refresh_run_row.id = reservation_record.run_id
      for update;
      perform private.settle_market_refresh_spend(
        reservation_record.id, 'settled', reservation_record.reserved_micro_usd, false);
      update app.ai_runs as ai_run_row set
        status = 'failed'::app.work_status,
        error_code = 'research_interrupted',
        completed_at = interrupted_time
      where ai_run_row.id = run_record.id;
      perform private.record_ai_run_cost(run_record.id, true, null, 'unknown');
      update app.market_news_tasks as task_row set
        status = 'interrupted',
        result_code = 'research_interrupted',
        lock_version = task_row.lock_version + 1,
        updated_at = interrupted_time
      where task_row.id = task_record.id;
      ended_research := true;
    end if;
  end if;

  for candidate_record in
    select candidate_row.*
    from app.market_news_company_candidates as candidate_row
    where candidate_row.task_id = p_task_id
      and candidate_row.status = 'dispatching'
    order by candidate_row.ordinal
    for update
  loop
    select reservation_row.* into reservation_record
    from app.market_refresh_spend_reservations as reservation_row
    where reservation_row.id = candidate_record.reservation_id;
    perform 1 from app.market_refresh_runs as refresh_run_row
    where refresh_run_row.id = reservation_record.run_id
    for update;
    perform private.settle_market_refresh_spend(
      reservation_record.id, 'settled', reservation_record.reserved_micro_usd, false);
    update app.market_news_company_candidates as candidate_row set
      status = 'uncertain',
      error_code = 'lookup_interrupted',
      name = null,
      domain = null,
      cost_micro_usd = reservation_record.reserved_micro_usd,
      cost_reported = false,
      settled_at = interrupted_time,
      updated_at = interrupted_time
    where candidate_row.id = candidate_record.id;
    ended_lookups := ended_lookups + 1;
  end loop;
  if ended_lookups > 0 then
    update app.market_news_tasks as task_row set
      drop_counts_json = private.market_news_bump_drop_counts(
        task_row.drop_counts_json, 'company_unconfirmed', ended_lookups),
      lock_version = task_row.lock_version + 1,
      updated_at = interrupted_time
    where task_row.id = task_record.id;
  end if;

  return case
    when ended_research then 'research'
    when ended_lookups > 0 then 'lookups'
    else 'none'
  end;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Worker doors
-- ---------------------------------------------------------------------------

-- The daily door. It locks the day's run row and, once, picks the day's subjects from the run
-- row's own policy version and queues one job and one ids-only event for each.
--
-- Industries come from the tracked companies a switched-on Role points at: each industry label
-- of such a company, trimmed and lower-cased as its key, ranked by how many Roles point at a
-- company of it, then by how many such companies, then by key, and cut at the policy's industry
-- limit. Companies are the tracked ones ranked by their fresh openness score (a score older than
-- two days counts as zero, as the signal evaluation's own staleness guard does), then by how many
-- Roles point at them, then by how long ago a call researched them (never first), then by Exa id,
-- and cut at the policy's top-company count. A day's tasks are at most those two limits, however
-- many companies are tracked, and the unique subject-day key backs the once-a-day stamp. With no
-- active prompt nothing is queued and the day is stamped, so nothing is spent.
create function private.enqueue_market_news_research(p_correlation_id uuid)
returns table (
  outcome text,
  run_date date,
  industry_tasks integer,
  company_tasks integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  queued_time timestamptz := pg_catalog.transaction_timestamp();
  run_record app.market_refresh_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  subject record;
  rank_position integer := 0;
  industries integer := 0;
  companies integer := 0;
  created_task_id uuid;
  created_job_id uuid;
  created_outbox_id uuid;
begin
  if p_correlation_id is null then
    return query select 'invalid_request'::text, null::date, 0, 0;
    return;
  end if;

  run_record := private.ensure_market_refresh_run(today);
  if run_record.news_enqueued_at is not null then
    return query select 'already_enqueued'::text, today, 0, 0;
    return;
  end if;

  if not exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'market_news_research'
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null)
  then
    update app.market_refresh_runs as run_row set
      news_enqueued_at = queued_time,
      news_enqueue_outcome = 'prompt_unavailable',
      lock_version = run_row.lock_version + 1,
      updated_at = queued_time
    where run_row.id = run_record.id;
    return query select 'prompt_unavailable'::text, today, 0, 0;
    return;
  end if;

  select policy_row.* into strict policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = run_record.policy_version_id;

  for subject in
    with pointed as materialized (
      select target.role_id, target.exa_company_id
      from private.autonomous_sourcing_market_targets(null) as target
    ),
    industry_pairs as (
      select pointed.role_id, company_row.id as company_id,
        pg_catalog.lower(pg_catalog.btrim(label.value)) as industry_key,
        pg_catalog.btrim(label.value) as industry_label
      from pointed
      join app.market_companies as company_row
        on company_row.exa_company_id = pointed.exa_company_id
        and company_row.tracking_status = 'tracked'
      cross join lateral pg_catalog.unnest(company_row.industries) as label(value)
      where pg_catalog.char_length(pg_catalog.btrim(label.value)) between 1 and 200
        and pg_catalog.char_length(pg_catalog.lower(pg_catalog.btrim(label.value)))
          between 1 and 200
        and label.value !~ '[[:cntrl:]]'
    ),
    industry_ranked as (
      select pairs.industry_key,
        pg_catalog.min(pairs.industry_label) as industry_label,
        pg_catalog.row_number() over (
          order by pg_catalog.count(distinct pairs.role_id) desc,
            pg_catalog.count(distinct pairs.company_id) desc, pairs.industry_key
        ) as position
      from industry_pairs as pairs
      group by pairs.industry_key
    ),
    company_ranked as (
      select company_row.id as company_id,
        pg_catalog.row_number() over (
          order by (case when company_row.openness_scored_on >= today - 2
              then company_row.openness_score else 0 end) desc,
            (select pg_catalog.count(distinct pointed_row.role_id)
              from pointed as pointed_row
              where pointed_row.exa_company_id = company_row.exa_company_id) desc,
            (select pg_catalog.max(task_row.research_on)
              from app.market_news_tasks as task_row
              where task_row.market_company_id = company_row.id
                and task_row.ai_run_id is not null) nulls first,
            company_row.exa_company_id
        ) as position
      from app.market_companies as company_row
      where company_row.tracking_status = 'tracked'
    )
    select 1 as scope_order, ranked.position, 'industry'::text as scope,
      'industry:' || ranked.industry_key as subject_key,
      ranked.industry_label, null::uuid as market_company_id
    from industry_ranked as ranked
    where ranked.position <= policy_record.market_news_industry_limit
    union all
    select 2, ranked.position, 'company'::text,
      'company:' || ranked.company_id::pg_catalog.text,
      null::text, ranked.company_id
    from company_ranked as ranked
    where ranked.position <= policy_record.market_top_companies
    order by 1, 2
  loop
    created_task_id := pg_catalog.gen_random_uuid();
    created_job_id := pg_catalog.gen_random_uuid();
    created_outbox_id := pg_catalog.gen_random_uuid();
    rank_position := rank_position + 1;
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id
    ) values (
      created_outbox_id, 'market_news_task', created_task_id,
      'provena/market-news.research.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'correlationId', p_correlation_id,
        'causationId', null,
        'outboxEventId', created_outbox_id,
        'companyId', null,
        'roleId', null,
        'candidacyId', null,
        'recordId', created_job_id),
      1, 'market-news.research.requested.v1:' || created_job_id::pg_catalog.text,
      p_correlation_id
    );
    insert into app.job_runs (
      id, job_type, workload_lane, subject_type, subject_id, status, attempt_number,
      idempotency_key, input_json, correlation_id, workflow_outbox_event_id, refresh_bucket
    ) values (
      created_job_id, 'research-market-news-v1', 'bulk', 'market_news_task', created_task_id,
      'pending'::app.work_status, 1,
      'market-news.research:' || created_task_id::pg_catalog.text,
      pg_catalog.jsonb_build_object('marketNewsTaskId', created_task_id),
      p_correlation_id, created_outbox_id, today
    );
    insert into app.market_news_tasks (
      id, run_id, research_on, scope, subject_key, industry_label, market_company_id,
      selection_rank, job_run_id
    ) values (
      created_task_id, run_record.id, today, subject.scope, subject.subject_key,
      subject.industry_label, subject.market_company_id, rank_position, created_job_id
    );
    if subject.scope = 'industry' then
      industries := industries + 1;
    else
      companies := companies + 1;
    end if;
  end loop;

  update app.market_refresh_runs as run_row set
    news_enqueued_at = queued_time,
    news_enqueue_outcome = case when industries + companies > 0
      then 'queued' else 'nothing_to_research' end,
    news_industry_tasks = industries,
    news_company_tasks = companies,
    lock_version = run_row.lock_version + 1,
    updated_at = queued_time
  where run_row.id = run_record.id;

  return query select
    case when industries + companies > 0 then 'queued' else 'nothing_to_research' end::text,
    today, industries, companies;
end
$function$;

-- Claims a task's job for a lease of 660 seconds. A claim whose lease lapsed leaves the job
-- claimable, but what it left in flight is settled first and never sent again: a research call
-- ends the task interrupted and the job research_interrupted, and a lookup becomes uncertain
-- while the task goes on. The answer says whether the research call is still to be made or is
-- stored, lists the candidates still pending with the text to send Exa (the only place the
-- model's company text leaves the database, and never beyond the step that calls the lookup),
-- and lists up to twenty companies whose signals the task changed, so the evaluation after it
-- reads them from PostgreSQL and not from a step.
create function private.claim_market_news_research(p_job_run_id uuid)
returns table (
  outcome text,
  claim_token uuid,
  lease_expires_at timestamptz,
  task_id uuid,
  task_status text,
  research_state text,
  research_on date,
  pending_candidates jsonb,
  recompute_company_ids uuid[]
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  task_id_value uuid;
  task_record app.market_news_tasks%rowtype;
  job_run_record app.job_runs%rowtype;
  new_claim_token uuid := pg_catalog.gen_random_uuid();
  new_lease_expires_at timestamptz :=
    pg_catalog.transaction_timestamp() + interval '660 seconds';
  interrupted text;
  pending jsonb;
  recompute_ids uuid[];
begin
  if p_job_run_id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date, null::jsonb, null::uuid[];
    return;
  end if;

  select job_run_row.subject_id into task_id_value
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'research-market-news-v1'
    and job_run_row.subject_type = 'market_news_task';
  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = task_id_value
    and task_row.job_run_id = p_job_run_id
  for update;
  if task_record.id is null then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date, null::jsonb, null::uuid[];
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
  for update;

  if job_run_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled') then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date, null::jsonb, null::uuid[];
    return;
  end if;
  if job_run_record.status = 'processing'
    and job_run_record.lease_expires_at > pg_catalog.transaction_timestamp()
  then
    return query select 'busy'::text, null::uuid, job_run_record.lease_expires_at, null::uuid,
      null::text, null::text, null::date, null::jsonb, null::uuid[];
    return;
  end if;

  interrupted := private.interrupt_market_news_research(task_record.id);
  if interrupted = 'research' then
    perform private.end_market_news_job(job_run_record.id, 'research_interrupted');
    return query select 'interrupted'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date, null::jsonb, null::uuid[];
    return;
  end if;

  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = task_record.id;
  if task_record.status not in ('queued', 'confirming', 'recorded') then
    return query select 'stale'::text, null::uuid, null::timestamptz, null::uuid,
      null::text, null::text, null::date, null::jsonb, null::uuid[];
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

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'candidateId', candidate_row.id,
      'name', candidate_row.name,
      'domain', candidate_row.domain,
      'queryText', pg_catalog.left(
        candidate_row.name || coalesce(' ' || candidate_row.domain, ''), 200))
    order by candidate_row.ordinal), '[]'::jsonb)
  into pending
  from app.market_news_company_candidates as candidate_row
  where candidate_row.task_id = task_record.id
    and candidate_row.status = 'pending';

  recompute_ids := array(
    select changed.company_id
    from (
      select signal_row.market_company_id as company_id
      from app.market_signals as signal_row
      where signal_row.ai_run_id = task_record.ai_run_id
      union
      select company_row.id
      from app.market_companies as company_row
      where company_row.listed_on_ai_run_id = task_record.ai_run_id
      union
      select candidate_row.market_company_id
      from app.market_news_company_candidates as candidate_row
      where candidate_row.task_id = task_record.id
        and candidate_row.market_company_id is not null
    ) as changed
    order by changed.company_id
    limit 20);

  return query select 'claimed'::text, new_claim_token, new_lease_expires_at, task_record.id,
    task_record.status,
    case when task_record.status = 'queued' then 'not_begun' else 'settled' end::text,
    task_record.research_on, pending, recompute_ids;
end
$function$;

-- Begin: the one door between the claim and the paid research call. It refuses a task that is
-- not queued, a task begun on a day other than the one it was queued for (so spend lands on the
-- right day's run row) and a day with no active prompt, and it holds the call's price under the
-- day's cap: a cap that is reached ends the task with no AI run. Otherwise it writes the AI run
-- as processing, with the reservation and the prompt version on the task, in one transaction
-- before the call, so a re-run step never sends a task twice, and returns the stored prompt and
-- what grounding needs: the research window, the pinned rules and limits, and, for an industry
-- task, every market company, tracked or dormant, with its name and domain, or, for a company
-- task, the company itself. That text reaches no step output, event or log.
create function private.begin_market_news_research(
  p_job_run_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
  ai_run_id uuid,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  context_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  task_id_value uuid;
  task_record app.market_news_tasks%rowtype;
  job_run_record app.job_runs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  run_record app.market_refresh_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  company_record app.market_companies%rowtype;
  reservation record;
  created_run_id uuid := pg_catalog.gen_random_uuid();
  known_companies jsonb := '[]'::jsonb;
  subject_company jsonb := null;
begin
  if p_job_run_id is null or p_claim_token is null then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select job_run_row.subject_id into task_id_value
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'research-market-news-v1'
    and job_run_row.subject_type = 'market_news_task';
  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = task_id_value
    and task_row.job_run_id = p_job_run_id
  for update;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
  for update;
  if task_record.id is null
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  if task_record.status <> 'queued' then
    return query select 'already_begun'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  if task_record.research_on <> today then
    perform private.end_market_news_task(task_record.id, 'expired', 'expired');
    perform private.end_market_news_job(job_run_record.id, 'expired');
    return query select 'expired'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'market_news_research'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null;
  if prompt_record.id is null then
    perform private.end_market_news_task(task_record.id, 'failed', 'prompt_unavailable');
    perform private.end_market_news_job(job_run_record.id, 'prompt_unavailable');
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select result.* into reservation
  from private.reserve_market_refresh_spend(
    'market-news:' || task_record.id::pg_catalog.text,
    'news_research', task_record.market_company_id) as result;
  if reservation.outcome = 'cap_reached' then
    perform private.end_market_news_task(task_record.id, 'cap_reached', 'cap_reached');
    perform private.end_market_news_job(job_run_record.id, 'cap_reached');
    return query select 'cap_reached'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;
  if reservation.outcome <> 'admitted' then
    return query select 'invalid_request'::text, null::uuid, null::uuid, null::text,
      null::text, null::jsonb, null::text, null::jsonb;
    return;
  end if;

  select run_row.* into strict run_record
  from app.market_refresh_runs as run_row
  where run_row.id = task_record.run_id;
  select policy_row.* into strict policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = run_record.policy_version_id;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status, idempotency_key,
    input_manifest_json, started_at
  ) values (
    created_run_id, 'market_news_research', prompt_record.id, prompt_record.provider,
    prompt_record.model_default, 'processing'::app.work_status,
    'market-news-research:' || task_record.id::pg_catalog.text,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'taskId', task_record.id,
      'scope', task_record.scope,
      'researchOn', pg_catalog.to_char(task_record.research_on, 'YYYY-MM-DD'),
      'promptVersionId', prompt_record.id),
    pg_catalog.transaction_timestamp()
  );
  update app.market_news_tasks as task_row set
    status = 'researching',
    prompt_version_id = prompt_record.id,
    ai_run_id = created_run_id,
    reservation_id = reservation.reservation_id,
    lock_version = task_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where task_row.id = task_record.id;

  if task_record.scope = 'company' then
    select company_row.* into strict company_record
    from app.market_companies as company_row
    where company_row.id = task_record.market_company_id;
    subject_company := pg_catalog.jsonb_build_object(
      'id', company_record.id,
      'name', company_record.name,
      'domain', company_record.domain);
  else
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', company_row.id,
        'name', company_row.name,
        'domain', company_row.domain,
        'state', company_row.tracking_status)
      order by company_row.exa_company_id), '[]'::jsonb)
    into known_companies
    from app.market_companies as company_row;
  end if;

  return query select 'admitted'::text, created_run_id, prompt_record.id,
    prompt_record.model_default, prompt_record.prompt_template,
    prompt_record.output_schema_json, prompt_record.reasoning_effort,
    pg_catalog.jsonb_build_object(
      'scope', task_record.scope,
      'industryLabel', task_record.industry_label,
      'company', subject_company,
      'researchFrom', pg_catalog.to_char(
        today - policy_record.market_news_lookback_days, 'YYYY-MM-DD'),
      'researchTo', pg_catalog.to_char(today, 'YYYY-MM-DD'),
      'rules', policy_record.market_signal_rules_json,
      'lookbackDays', policy_record.market_news_lookback_days,
      'dedupeDays', policy_record.market_news_dedupe_days,
      'confirmationsPerTask', policy_record.market_news_confirmations_per_task,
      'knownCompanies', known_companies);
end
$function$;

-- Record: settles the one research call and its cost, and keeps what grounding kept of its
-- answer. The provider was paid whatever the answer was, so no claim is checked, and a call that
-- already settled, here or by an interrupt, is not charged or written again. A call is charged
-- the cost its measured usage priced to; with none, the reserve, unreported; and a call the
-- provider never accepted (no key, bad key, no credits, no permission) is charged nothing and
-- gives its reservation back. A failed call writes no signal, candidate or listing, and a refusal
-- to take one is invalid_request. A succeeded call is checked against the rules the grounding
-- applied, event by event, before anything is written: the keys, the closed kind and detail and
-- the strength they map to, a real day inside the window, the source page's host as publisher,
-- the leader role the detail implies, no more candidates than the policy allows, and every event
-- of the answer accounted for exactly once (a kept event, a candidate, a listing or a drop).
-- Every company the answer touches is then locked, in ascending Exa id order and after the run
-- row, before any signal is inserted, so the window of the same kind and company is read under
-- the company's lock: a company that stopped being tracked is counted company_not_tracked, a
-- repeat inside the dedupe days is counted duplicate, and a listing is written only where none is.
create function private.record_market_news_research(
  p_task_id uuid,
  p_ai_run_id uuid,
  p_outcome text,
  p_events jsonb,
  p_candidates jsonb,
  p_listings jsonb,
  p_drop_counts jsonb,
  p_events_returned integer,
  p_error_code text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_usage_measurement_status text,
  p_tool_call_count integer,
  p_provider_response_id text,
  p_cost_micro_usd bigint,
  p_cost_calculation_status text
)
returns table (
  outcome text,
  signals_inserted integer,
  duplicates integer,
  candidates_queued integer,
  listed_recorded integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  task_record app.market_news_tasks%rowtype;
  job_run_record app.job_runs%rowtype;
  ai_run_record app.ai_runs%rowtype;
  run_record app.market_refresh_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  reservation_record app.market_refresh_spend_reservations%rowtype;
  window_from date;
  events_length integer := 0;
  candidates_length integer := 0;
  listings_length integer := 0;
  was_open boolean;
  spend_outcome text;
  charged bigint;
  charged_reported boolean;
  locked record;
  entry record;
  company_status text;
  stored record;
  drops jsonb := p_drop_counts;
  inserted_total integer := 0;
  duplicate_total integer := 0;
  listed_total integer := 0;
begin
  if p_task_id is null or p_ai_run_id is null
    or p_outcome is null or p_outcome not in ('succeeded', 'failed')
    or p_events_returned is null or p_events_returned not between 0 and 20
    or p_input_token_count is null or p_input_token_count < 0
    or p_output_token_count is null or p_output_token_count < 0
    or p_usage_measurement_status is null
    or p_usage_measurement_status not in ('unknown', 'reported')
    or (p_usage_measurement_status = 'unknown'
      and (p_input_token_count <> 0 or p_output_token_count <> 0))
    or p_tool_call_count is null or p_tool_call_count not between 0 and 4
    or (p_provider_response_id is not null and (
      pg_catalog.btrim(p_provider_response_id) <> p_provider_response_id
      or pg_catalog.char_length(p_provider_response_id) not between 1 and 255))
    or not private.ai_run_cost_is_valid(p_cost_micro_usd, p_cost_calculation_status)
    or (p_outcome = 'failed' and (
      p_error_code is null
      or p_error_code not in (
        'configuration_unavailable', 'market_news_output_invalid',
        'market_news_search_missing', 'market_news_sources_invalid',
        'provider_authentication_failed', 'provider_credits_exhausted',
        'provider_incomplete', 'provider_permission_denied', 'provider_rate_limited',
        'provider_refused', 'provider_timeout', 'provider_unavailable',
        'provider_unknown_failure')
      or p_events is not null or p_candidates is not null or p_listings is not null
      or p_drop_counts is not null or p_events_returned <> 0))
    or (p_outcome = 'succeeded' and (
      p_error_code is not null
      or coalesce(pg_catalog.jsonb_typeof(p_events), '') <> 'array'
      or coalesce(pg_catalog.jsonb_typeof(p_candidates), '') <> 'array'
      or coalesce(pg_catalog.jsonb_typeof(p_listings), '') <> 'array'
      or not private.market_news_drop_counts_are_valid(p_drop_counts)
      or (p_drop_counts ->> 'company_unconfirmed') <> '0'
      or pg_catalog.jsonb_array_length(p_events) > 20
      or pg_catalog.jsonb_array_length(p_candidates) > 20
      or pg_catalog.jsonb_array_length(p_listings) > 20
      or pg_catalog.jsonb_array_length(p_events)
        + pg_catalog.jsonb_array_length(p_candidates)
        + pg_catalog.jsonb_array_length(p_listings)
        + private.market_news_drop_counts_total(p_drop_counts) <> p_events_returned))
  then
    return query select 'invalid_request'::text, 0, 0, 0, 0;
    return;
  end if;

  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = p_task_id;
  if task_record.id is null or task_record.ai_run_id is distinct from p_ai_run_id then
    return query select 'not_found'::text, 0, 0, 0, 0;
    return;
  end if;

  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = p_task_id
  for update;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = task_record.job_run_id
  for update;
  select ai_run_row.* into ai_run_record
  from app.ai_runs as ai_run_row
  where ai_run_row.id = p_ai_run_id
    and ai_run_row.capability = 'market_news_research'
  for update;
  if ai_run_record.id is null then
    return query select 'not_found'::text, 0, 0, 0, 0;
    return;
  end if;

  if not private.ai_run_is_open(p_ai_run_id) then
    return query select 'replayed'::text, 0, 0, 0, 0;
    return;
  end if;
  if task_record.status <> 'researching' then
    return query select 'stale'::text, 0, 0, 0, 0;
    return;
  end if;

  select run_row.* into strict run_record
  from app.market_refresh_runs as run_row
  where run_row.id = task_record.run_id;
  select policy_row.* into strict policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = run_record.policy_version_id;

  if p_outcome = 'succeeded' then
    window_from := task_record.research_on - policy_record.market_news_lookback_days;
    events_length := pg_catalog.jsonb_array_length(p_events);
    candidates_length := pg_catalog.jsonb_array_length(p_candidates);
    listings_length := pg_catalog.jsonb_array_length(p_listings);
    if candidates_length > policy_record.market_news_confirmations_per_task
      or (task_record.scope = 'company' and (
        candidates_length > 0
        or exists (
          select 1 from pg_catalog.jsonb_array_elements(p_events) as item(value)
          where (item.value ->> 'marketCompanyId')
            is distinct from task_record.market_company_id::pg_catalog.text)
        or exists (
          select 1 from pg_catalog.jsonb_array_elements(p_listings) as item(value)
          where (item.value ->> 'marketCompanyId')
            is distinct from task_record.market_company_id::pg_catalog.text)))
      or exists (
        select 1 from pg_catalog.jsonb_array_elements(p_events) as item(value)
        where not private.market_news_payload_item_is_valid(
          item.value, 'event', window_from, today))
      or exists (
        select 1 from pg_catalog.jsonb_array_elements(p_candidates) as item(value)
        where not private.market_news_payload_item_is_valid(
          item.value, 'candidate', window_from, today))
      or exists (
        select 1 from pg_catalog.jsonb_array_elements(p_listings) as item(value)
        where not private.market_news_payload_item_is_valid(
          item.value, 'listing', window_from, today))
    then
      return query select 'invalid_request'::text, 0, 0, 0, 0;
      return;
    end if;
  end if;

  was_open := private.ai_run_is_open(p_ai_run_id);
  update app.ai_runs as ai_run_row set
    status = case when p_outcome = 'succeeded'
      then 'succeeded'::app.work_status else 'failed'::app.work_status end,
    output_schema_version = case when p_outcome = 'succeeded' then 1 else null end,
    error_code = p_error_code,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    usage_measurement_status = p_usage_measurement_status,
    provider_response_id = p_provider_response_id,
    tool_call_count = p_tool_call_count,
    completed_at = settled_time
  where ai_run_row.id = p_ai_run_id;
  perform private.record_ai_run_cost(
    p_ai_run_id, was_open, p_cost_micro_usd, p_cost_calculation_status);

  select reservation_row.* into reservation_record
  from app.market_refresh_spend_reservations as reservation_row
  where reservation_row.id = task_record.reservation_id;
  if p_cost_calculation_status = 'calculated' then
    spend_outcome := 'settled';
    charged := least(p_cost_micro_usd, 1000000000);
    charged_reported := true;
  elsif p_outcome = 'failed' and p_error_code in (
    'configuration_unavailable', 'provider_authentication_failed',
    'provider_credits_exhausted', 'provider_permission_denied')
  then
    spend_outcome := 'not_sent';
    charged := 0;
    charged_reported := false;
  else
    spend_outcome := 'settled';
    charged := reservation_record.reserved_micro_usd;
    charged_reported := false;
  end if;
  perform private.settle_market_refresh_spend(
    reservation_record.id, spend_outcome, charged, charged_reported);

  if p_outcome = 'failed' then
    update app.market_news_tasks as task_row set
      status = 'failed',
      result_code = p_error_code,
      lock_version = task_row.lock_version + 1,
      updated_at = settled_time
    where task_row.id = task_record.id;
    if job_run_record.status in ('pending', 'processing') then
      perform private.end_market_news_job(job_run_record.id, p_error_code);
    end if;
    return query select 'recorded'::text, 0, 0, 0, 0;
    return;
  end if;

  for locked in
    select company_row.id
    from app.market_companies as company_row
    where company_row.id in (
      select (item.value ->> 'marketCompanyId')::pg_catalog.uuid
      from pg_catalog.jsonb_array_elements(p_events) as item(value)
      union
      select (item.value ->> 'marketCompanyId')::pg_catalog.uuid
      from pg_catalog.jsonb_array_elements(p_listings) as item(value))
    order by company_row.exa_company_id
  loop
    perform 1 from app.market_companies as company_row
    where company_row.id = locked.id
    for update;
  end loop;

  for entry in
    select item.value as event_json
    from pg_catalog.jsonb_array_elements(p_events) with ordinality as item(value, position)
    order by item.position
  loop
    select company_row.tracking_status into company_status
    from app.market_companies as company_row
    where company_row.id = (entry.event_json ->> 'marketCompanyId')::pg_catalog.uuid;
    if company_status is distinct from 'tracked' then
      drops := private.market_news_bump_drop_counts(drops, 'company_not_tracked', 1);
      continue;
    end if;
    select result.* into stored
    from private.insert_market_news_signal(
      (entry.event_json ->> 'marketCompanyId')::pg_catalog.uuid,
      entry.event_json ->> 'kind',
      entry.event_json ->> 'strength',
      (entry.event_json ->> 'occurredOn')::pg_catalog.date,
      entry.event_json ->> 'sourceUrl',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'taskId', task_record.id,
        'scope', task_record.scope,
        'detail', entry.event_json ->> 'detail',
        'leaderRole', entry.event_json -> 'leaderRole',
        'publisher', entry.event_json ->> 'publisher'),
      p_ai_run_id, policy_record.market_news_dedupe_days) as result;
    if stored.outcome = 'inserted' then
      inserted_total := inserted_total + 1;
    else
      duplicate_total := duplicate_total + 1;
      drops := private.market_news_bump_drop_counts(drops, 'duplicate', 1);
    end if;
  end loop;

  for entry in
    select item.value as listing_json
    from pg_catalog.jsonb_array_elements(p_listings) with ordinality as item(value, position)
    order by item.position
  loop
    select company_row.tracking_status into company_status
    from app.market_companies as company_row
    where company_row.id = (entry.listing_json ->> 'marketCompanyId')::pg_catalog.uuid;
    if company_status is distinct from 'tracked' then
      drops := private.market_news_bump_drop_counts(drops, 'company_not_tracked', 1);
      continue;
    end if;
    update app.market_companies as company_row set
      listed_on = (entry.listing_json ->> 'occurredOn')::pg_catalog.date,
      listed_on_source_url = entry.listing_json ->> 'sourceUrl',
      listed_on_ai_run_id = p_ai_run_id,
      lock_version = company_row.lock_version + 1,
      updated_at = settled_time
    where company_row.id = (entry.listing_json ->> 'marketCompanyId')::pg_catalog.uuid
      and company_row.listed_on is null;
    if found then
      listed_total := listed_total + 1;
    else
      duplicate_total := duplicate_total + 1;
      drops := private.market_news_bump_drop_counts(drops, 'duplicate', 1);
    end if;
  end loop;

  for entry in
    select item.value as candidate_json, item.position as ordinal
    from pg_catalog.jsonb_array_elements(p_candidates) with ordinality as item(value, position)
    order by item.position
  loop
    insert into app.market_news_company_candidates (
      task_id, ordinal, name, domain, kind, detail, strength, occurred_on, source_url,
      publisher
    ) values (
      task_record.id, entry.ordinal::pg_catalog.int4,
      pg_catalog.btrim(entry.candidate_json ->> 'name'),
      entry.candidate_json ->> 'domain',
      entry.candidate_json ->> 'kind',
      entry.candidate_json ->> 'detail',
      entry.candidate_json ->> 'strength',
      (entry.candidate_json ->> 'occurredOn')::pg_catalog.date,
      entry.candidate_json ->> 'sourceUrl',
      entry.candidate_json ->> 'publisher');
  end loop;

  update app.market_news_tasks as task_row set
    status = case when candidates_length > 0 then 'confirming' else 'recorded' end,
    result_code = case when candidates_length > 0 then null else 'recorded' end,
    events_returned = p_events_returned,
    signals_inserted = inserted_total,
    duplicates = duplicate_total,
    candidates_queued = candidates_length,
    listed_recorded = listed_total,
    drop_counts_json = drops,
    lock_version = task_row.lock_version + 1,
    updated_at = settled_time
  where task_row.id = task_record.id;

  return query select 'recorded'::text, inserted_total, duplicate_total, candidates_length,
    listed_total;
end
$function$;

-- Begin a candidate's lookup: the one door between the shared Exa gate and the provider. Fenced
-- by the claim. A candidate that is not pending is already settled. The company text is checked
-- for a protected attribute in code and a candidate that mentions one is refused here without
-- a call; a task begun on a day other than its own expires its candidate, so the lookup's spend
-- lands on the right day; and the reservation under the day's cap is taken in the same
-- transaction as the dispatching state, so a candidate is never sent twice. Every refusal clears
-- the model's text. The candidate id is the lookup's id.
create function private.begin_market_news_company_lookup(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_candidate_id uuid,
  p_skip_reason text
)
returns table (outcome text, candidate_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  today date := pg_catalog.date(
    pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()));
  changed_time timestamptz := pg_catalog.transaction_timestamp();
  task_id_value uuid;
  task_record app.market_news_tasks%rowtype;
  job_run_record app.job_runs%rowtype;
  candidate_record app.market_news_company_candidates%rowtype;
  reservation record;
  refused_status text;
begin
  if p_job_run_id is null or p_claim_token is null or p_candidate_id is null
    or (p_skip_reason is not null and p_skip_reason <> 'query_refused')
  then
    return query select 'invalid_request'::text, null::uuid;
    return;
  end if;

  select job_run_row.subject_id into task_id_value
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'research-market-news-v1'
    and job_run_row.subject_type = 'market_news_task';
  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = task_id_value
    and task_row.job_run_id = p_job_run_id
  for update;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
  for update;
  if task_record.id is null
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  select candidate_row.* into candidate_record
  from app.market_news_company_candidates as candidate_row
  where candidate_row.id = p_candidate_id
    and candidate_row.task_id = task_record.id
  for update;
  if candidate_record.id is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if candidate_record.status <> 'pending' then
    return query select 'already_settled'::text, null::uuid;
    return;
  end if;
  if task_record.status <> 'confirming' then
    return query select 'stale'::text, null::uuid;
    return;
  end if;

  refused_status := case
    when p_skip_reason is not null then 'refused'
    when task_record.research_on <> today then 'expired'
  end;
  if refused_status is null then
    select result.* into reservation
    from private.reserve_market_refresh_spend(
      'market-news-lookup:' || candidate_record.id::pg_catalog.text,
      'exa_company_lookup', null) as result;
    if reservation.outcome = 'cap_reached' then
      refused_status := 'cap_reached';
    elsif reservation.outcome <> 'admitted' then
      return query select 'invalid_request'::text, null::uuid;
      return;
    end if;
  end if;

  if refused_status is not null then
    update app.market_news_company_candidates as candidate_row set
      status = refused_status,
      name = null,
      domain = null,
      settled_at = changed_time,
      updated_at = changed_time
    where candidate_row.id = candidate_record.id;
    update app.market_news_tasks as task_row set
      drop_counts_json = private.market_news_bump_drop_counts(
        task_row.drop_counts_json, 'company_unconfirmed', 1),
      lock_version = task_row.lock_version + 1,
      updated_at = changed_time
    where task_row.id = task_record.id;
    return query select
      case refused_status when 'refused' then 'query_refused' else refused_status end::text,
      null::uuid;
    return;
  end if;

  update app.market_news_company_candidates as candidate_row set
    status = 'dispatching',
    reservation_id = reservation.reservation_id,
    dispatched_at = changed_time,
    updated_at = changed_time
  where candidate_row.id = candidate_record.id;
  return query select 'admitted'::text, candidate_record.id;
end
$function$;

-- Settle a candidate's lookup: records what the one paid lookup answered, whatever the claim,
-- because the provider was paid either way. A candidate that is no longer dispatching (an
-- interrupting claim settled it) is unchanged and charges nothing again. The reservation is
-- settled first, at the cost given, which may exceed the reserve, or given back for a lookup
-- that never reached Exa. Only a resolved lookup tracks a company, and it tracks the company Exa
-- returned, never the model's text, which revives a dormant company too. The signal is then
-- stored through the same window as the record door's, with the company's lock held: a repeat
-- inside the dedupe days is counted duplicate and the company stays tracked. Every other answer
-- drops the event as company_unconfirmed. The model's name and domain are cleared either way.
create function private.settle_market_news_company_lookup(
  p_candidate_id uuid,
  p_outcome text,
  p_exa_company_id text,
  p_name text,
  p_domain text,
  p_cost_micro_usd bigint,
  p_cost_reported boolean,
  p_error_code text
)
returns table (outcome text, signal_outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  settled_time timestamptz := pg_catalog.transaction_timestamp();
  task_id_value uuid;
  task_record app.market_news_tasks%rowtype;
  candidate_record app.market_news_company_candidates%rowtype;
  run_record app.market_refresh_runs%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  tracked record;
  stored record;
  new_status text;
  signal_result text;
  confirmed_company_id uuid;
  stored_signal_id uuid;
begin
  if p_candidate_id is null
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
    return query select 'invalid_request'::text, null::text;
    return;
  end if;

  select candidate_row.task_id into task_id_value
  from app.market_news_company_candidates as candidate_row
  where candidate_row.id = p_candidate_id;
  if task_id_value is null then
    return query select 'not_found'::text, null::text;
    return;
  end if;
  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = task_id_value
  for update;
  select candidate_row.* into candidate_record
  from app.market_news_company_candidates as candidate_row
  where candidate_row.id = p_candidate_id
  for update;
  if candidate_record.status <> 'dispatching' then
    return query select 'unchanged'::text, null::text;
    return;
  end if;

  perform private.settle_market_refresh_spend(
    candidate_record.reservation_id,
    case when p_outcome = 'not_sent' then 'not_sent' else 'settled' end,
    p_cost_micro_usd, p_cost_reported);

  new_status := case p_outcome
    when 'resolved' then 'confirmed'
    when 'ambiguous' then 'uncertain'
    when 'not_sent' then 'not_sent'
    else 'unconfirmed'
  end;

  if p_outcome = 'resolved' then
    select result.* into tracked
    from private.track_market_company(
      p_exa_company_id, pg_catalog.btrim(p_name), p_domain, 'news_event') as result;
    if tracked.outcome in ('tracked', 'revived', 'already_tracked') then
      perform 1 from app.market_companies as company_row
      where company_row.id = tracked.market_company_id
      for update;
      select run_row.* into strict run_record
      from app.market_refresh_runs as run_row
      where run_row.id = task_record.run_id;
      select policy_row.* into strict policy_record
      from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.id = run_record.policy_version_id;
      select result.* into stored
      from private.insert_market_news_signal(
        tracked.market_company_id, candidate_record.kind, candidate_record.strength,
        candidate_record.occurred_on, candidate_record.source_url,
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'taskId', task_record.id,
          'scope', task_record.scope,
          'detail', candidate_record.detail,
          'leaderRole', private.market_news_leader_role(candidate_record.detail),
          'publisher', candidate_record.publisher),
        task_record.ai_run_id, policy_record.market_news_dedupe_days) as result;
      signal_result := stored.outcome;
      confirmed_company_id := tracked.market_company_id;
      stored_signal_id := stored.signal_id;
    else
      new_status := 'unconfirmed';
    end if;
  end if;

  update app.market_news_company_candidates as candidate_row set
    status = new_status,
    name = null,
    domain = null,
    exa_company_id = case when new_status = 'confirmed' then p_exa_company_id end,
    market_company_id = case when new_status = 'confirmed' then confirmed_company_id end,
    market_signal_id = case when signal_result = 'inserted' then stored_signal_id end,
    error_code = p_error_code,
    cost_micro_usd = p_cost_micro_usd,
    cost_reported = p_cost_reported,
    settled_at = settled_time,
    updated_at = settled_time
  where candidate_row.id = candidate_record.id;

  update app.market_news_tasks as task_row set
    signals_inserted = task_row.signals_inserted
      + case when signal_result = 'inserted' then 1 else 0 end,
    duplicates = task_row.duplicates
      + case when signal_result = 'duplicate' then 1 else 0 end,
    drop_counts_json = case
      when new_status <> 'confirmed'
        then private.market_news_bump_drop_counts(
          task_row.drop_counts_json, 'company_unconfirmed', 1)
      when signal_result = 'duplicate'
        then private.market_news_bump_drop_counts(
          task_row.drop_counts_json, 'duplicate', 1)
      else task_row.drop_counts_json end,
    lock_version = task_row.lock_version + 1,
    updated_at = settled_time
  where task_row.id = task_record.id;

  return query select 'recorded'::text, signal_result;
end
$function$;

-- Release: gives the claim back so the next step claims cleanly. Fenced by the claim.
create function private.release_market_news_research(
  p_job_run_id uuid,
  p_claim_token uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  task_id_value uuid;
  job_run_record app.job_runs%rowtype;
begin
  if p_job_run_id is null or p_claim_token is null then
    return query select 'stale'::text;
    return;
  end if;
  select job_run_row.subject_id into task_id_value
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'research-market-news-v1'
    and job_run_row.subject_type = 'market_news_task';
  perform 1 from app.market_news_tasks as task_row
  where task_row.id = task_id_value
    and task_row.job_run_id = p_job_run_id
  for update;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'research-market-news-v1'
  for update;
  if job_run_record.id is null
    or job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;
  update app.job_runs as job_run_row set
    status = 'pending'::app.work_status,
    claim_token = null,
    lease_expires_at = null,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where job_run_row.id = job_run_record.id;
  return query select 'released'::text;
end
$function$;

-- Complete: ends the task and its job once the answer is stored and every candidate is settled
-- or left unsent. Fenced by the claim. A candidate still pending when the task ends goes unsent,
-- and a lookup still dispatching cannot be ended here, because it may have been sent: only the
-- lookup's settle or the next claim ends it. A job already ended with the task recorded answers
-- replayed.
create function private.complete_market_news_research(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_result_code text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  task_id_value uuid;
  task_record app.market_news_tasks%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_job_run_id is null or p_claim_token is null
    or p_result_code is null or p_result_code <> 'recorded'
  then
    return query select 'invalid_request'::text;
    return;
  end if;
  select job_run_row.subject_id into task_id_value
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'research-market-news-v1'
    and job_run_row.subject_type = 'market_news_task';
  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = task_id_value
    and task_row.job_run_id = p_job_run_id
  for update;
  if task_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
  for update;

  if job_run_record.status = 'succeeded' and task_record.status = 'recorded' then
    return query select 'replayed'::text;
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
  if task_record.status not in ('confirming', 'recorded')
    or exists (
      select 1 from app.market_news_company_candidates as candidate_row
      where candidate_row.task_id = task_record.id
        and candidate_row.status = 'dispatching')
  then
    return query select 'invalid_state'::text;
    return;
  end if;

  perform private.end_market_news_task(task_record.id, 'recorded', 'recorded');
  perform private.end_market_news_job(job_run_record.id, 'recorded');
  return query select 'completed'::text;
end
$function$;

-- Fail: ends a task that sent no call, fenced by the claim. The worker names why: the research is
-- not configured. A task that has begun cannot be ended here, because its call may have been sent:
-- only the record door or the next claim settles it.
create function private.fail_market_news_research(
  p_job_run_id uuid,
  p_claim_token uuid,
  p_result_code text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  task_id_value uuid;
  task_record app.market_news_tasks%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_job_run_id is null or p_claim_token is null
    or p_result_code is null or p_result_code <> 'configuration_unavailable'
  then
    return query select 'invalid_request'::text;
    return;
  end if;
  select job_run_row.subject_id into task_id_value
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'research-market-news-v1'
    and job_run_row.subject_type = 'market_news_task';
  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = task_id_value
    and task_row.job_run_id = p_job_run_id
  for update;
  if task_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
  for update;
  if job_run_record.status <> 'processing'
    or job_run_record.claim_token is distinct from p_claim_token
    or job_run_record.lease_expires_at is null
    or job_run_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'stale'::text;
    return;
  end if;
  if task_record.status <> 'queued' then
    return query select 'invalid_request'::text;
    return;
  end if;

  perform private.end_market_news_task(task_record.id, 'failed', p_result_code);
  perform private.end_market_news_job(job_run_record.id, p_result_code);
  return query select 'ended'::text;
end
$function$;

-- The retries-exhausted state. A live lease is waited out, so a claimant that finishes wins and an
-- abandoned final claim becomes visible as retries exhausted. A call or a lookup the abandoned
-- claim left in flight is settled first and is never sent again. A task that has not ended is
-- ended dead_lettered, with the candidates it did not look up unsent.
create function private.dead_letter_market_news_research(p_job_run_id uuid)
returns table (outcome text, retry_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  task_id_value uuid;
  task_record app.market_news_tasks%rowtype;
  job_run_record app.job_runs%rowtype;
begin
  if p_job_run_id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_run_row.subject_id into task_id_value
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
    and job_run_row.job_type = 'research-market-news-v1'
    and job_run_row.subject_type = 'market_news_task';
  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = task_id_value
    and task_row.job_run_id = p_job_run_id
  for update;
  if task_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  select job_run_row.* into job_run_record
  from app.job_runs as job_run_row
  where job_run_row.id = p_job_run_id
  for update;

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

  perform private.interrupt_market_news_research(task_record.id);
  select task_row.* into task_record
  from app.market_news_tasks as task_row
  where task_row.id = task_record.id;
  if task_record.status in ('queued', 'researching', 'confirming') then
    perform private.end_market_news_task(task_record.id, 'dead_lettered', 'retries_exhausted');
  end if;
  perform private.end_market_news_job(job_run_record.id, 'retries_exhausted');
  return query select 'dead_lettered'::text, null::timestamptz;
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Comments, revokes and grants
-- ---------------------------------------------------------------------------

comment on function private.market_news_detail_strength(text, text) is
  'PRO-656. The strength the code maps a pair of research kind and closed detail to (low, medium or high), and null for a pair that is not in the table. The model never sets a strength. Helper, granted to no runtime.';
comment on function private.market_news_leader_role(text) is
  'PRO-656. The role an exit detail names (ceo, founder or function_head) and null for every other detail. A leadership exit is stored as a role and never as a person. Helper, granted to no runtime.';
comment on function private.market_news_dedupe_key(text, date) is
  'PRO-656. The dedupe key of one stored news signal: news, the kind and the day. A data-rule signal''s key has no news prefix, so the two cannot meet. Helper, granted to no runtime.';
comment on function private.market_news_drop_counts_are_valid(jsonb) is
  'PRO-656. Whether a task''s drop counts hold exactly the fourteen closed reasons, each a whole number from 0 to 20. Helper, granted to no runtime.';
comment on function private.market_news_drop_counts_total(jsonb) is
  'PRO-656. The sum of a task''s drop counts. Helper, granted to no runtime.';
comment on function private.market_news_bump_drop_counts(jsonb, text, integer) is
  'PRO-656. A task''s drop counts with one reason raised by the given number. Helper, granted to no runtime.';
comment on function private.market_news_payload_item_is_valid(jsonb, text, date, date) is
  'PRO-656. Whether one element of the record door''s events, candidates or listings is what the grounding could have produced: exactly the shape''s keys, a real day inside the research window, the source page''s host as publisher, the strength and leader role the code maps the detail to, and a bounded name and domain for a candidate. Helper, granted to no runtime.';
comment on function private.insert_market_news_signal(
  uuid, text, text, date, text, jsonb, uuid, integer) is
  'PRO-656. Stores one news signal, not live, with closed evidence and the dedupe key of its kind and day, unless a news signal of the same company and kind is already stored within the dedupe days either side of its day, in which case it stores nothing and answers duplicate. The caller holds the company''s row lock. Answers inserted or duplicate with the signal''s id. Helper, granted to no runtime.';
comment on function private.end_market_news_job(uuid, text) is
  'PRO-656. Ends a market news research job run with a result code and clears its claim: recorded succeeds, retries_exhausted dead-letters it and every other code fails it with the code as its error. The caller holds the job run. Helper, granted to no runtime.';
comment on function private.end_market_news_task(uuid, text, text) is
  'PRO-656. Ends a market news research task with a status and result code. A candidate still pending goes unsent, loses the model''s text and counts as an event no company was confirmed for. The caller holds the task. Helper, granted to no runtime.';
comment on function private.interrupt_market_news_research(uuid) is
  'PRO-656. Settles what a lapsed claimant left in flight, so it is never sent again: an open research call fails research_interrupted, its reservation settles at the reserve with the cost not reported and the task ends interrupted; a dispatching candidate becomes uncertain with lookup_interrupted at the lookup reserve, unreported, and loses the model''s text. The caller holds the task and its job run. Returns research, lookups or none. Helper, granted to no runtime.';

comment on function private.enqueue_market_news_research(uuid) is
  'PRO-656. Worker only. The daily door: locks the UTC day''s run row and, once, queues one bulk job and one ids-only event for each subject the day covers, from the run row''s policy version: the industries of the tracked companies that switched-on Roles point at (most Roles first, at most the industry limit) and the top tracked companies (fresh score, then Roles, then least recently researched, at most the top-company count). With no active prompt it stamps the day and queues nothing. Closed outcomes: queued, already_enqueued, prompt_unavailable, nothing_to_research, invalid_request.';
comment on function private.claim_market_news_research(uuid) is
  'PRO-656. Worker only. Claims a task''s job for a 660 second lease and says whether its research call is still to be made or is stored, which candidates are pending with the text to send Exa, and up to twenty companies whose signals the task changed. A lapsed claim that left a research call open has it settled as interrupted and the job ends research_interrupted; a lookup it left dispatching becomes uncertain and the task goes on. Closed outcomes: claimed, busy, stale, not_found, interrupted.';
comment on function private.begin_market_news_research(uuid, uuid) is
  'PRO-656. Worker only. The one door between the claim and the paid research call: reserves the call under the UTC day''s cap and writes the processing AI run, with the prompt version and the reservation on the task, in one transaction, fenced by the claim, and returns the stored prompt, the research window, the pinned rules and limits and the companies grounding matches against. A task not queued, begun on another day, with no active prompt or past the cap ends or refuses with no AI run. Closed outcomes: admitted, already_begun, expired, prompt_unavailable, cap_reached, stale, invalid_request.';
comment on function private.record_market_news_research(
  uuid, uuid, text, jsonb, jsonb, jsonb, jsonb, integer, text, integer, integer, text, integer,
  text, bigint, text) is
  'PRO-656. Worker only. Settles the one research call and its cost whatever the claim, because the provider was paid either way, and stores what grounding kept: each event as a not live signal with closed evidence under its company''s lock, each strong event for an untracked company as a candidate, and a listing day where none is set. Checks every event against the grounding''s rules first and refuses what it could not have produced, including an event, a listing or a candidate under a company task that names another company; a failed call writes none of them. A call that already settled is replayed. Closed outcomes: recorded, replayed, stale, invalid_request, not_found.';
comment on function private.begin_market_news_company_lookup(uuid, uuid, uuid, text) is
  'PRO-656. Worker only. The one door between the shared Exa gate and the provider for a candidate: reserves the lookup under the UTC day''s cap and writes the dispatching state in one transaction, fenced by the claim, or refuses it (a protected attribute, the cap, a task begun on another day) and clears the model''s text. Closed outcomes: admitted, query_refused, cap_reached, expired, already_settled, stale, invalid_request, not_found.';
comment on function private.settle_market_news_company_lookup(
  uuid, text, text, text, text, bigint, boolean, text) is
  'PRO-656. Worker only. Records what a candidate''s paid lookup answered whatever the claim: settles the reservation, and for a resolved company tracks the company Exa returned as a news_event company and stores the event as a signal under its lock, then clears the model''s text. Every other answer drops the event as company_unconfirmed. A candidate no longer dispatching is unchanged. Closed outcomes: recorded, unchanged, invalid_request, not_found.';
comment on function private.release_market_news_research(uuid, uuid) is
  'PRO-656. Worker only. Gives the claim back so the next step claims cleanly, fenced by the claim. Closed outcomes: released, stale.';
comment on function private.complete_market_news_research(uuid, uuid, text) is
  'PRO-656. Worker only. Ends the task recorded and its job succeeded once the answer is stored, fenced by the claim; a candidate still pending goes unsent. Refused while a lookup is dispatching. Closed outcomes: completed, replayed, stale, invalid_state, invalid_request, not_found.';
comment on function private.fail_market_news_research(uuid, uuid, text) is
  'PRO-656. Worker only. Ends a task that sent no call (the research is not configured), fenced by the claim. Refused once the task has begun. Closed outcomes: ended, stale, invalid_request, not_found.';
comment on function private.dead_letter_market_news_research(uuid) is
  'PRO-656. Worker only. The retries-exhausted state: waits out a live lease, settles a call or lookup the last claim left in flight as interrupted, ends a task that has not ended dead_lettered and dead-letters the job with retries_exhausted. Closed outcomes: dead_lettered, replayed, busy (with the lease end), not_found.';

revoke all privileges on function
  private.market_news_detail_strength(text, text),
  private.market_news_leader_role(text),
  private.market_news_dedupe_key(text, date),
  private.market_news_drop_counts_are_valid(jsonb),
  private.market_news_drop_counts_total(jsonb),
  private.market_news_bump_drop_counts(jsonb, text, integer),
  private.market_news_payload_item_is_valid(jsonb, text, date, date),
  private.insert_market_news_signal(uuid, text, text, date, text, jsonb, uuid, integer),
  private.end_market_news_job(uuid, text),
  private.end_market_news_task(uuid, text, text),
  private.interrupt_market_news_research(uuid),
  private.enqueue_market_news_research(uuid),
  private.claim_market_news_research(uuid),
  private.begin_market_news_research(uuid, uuid),
  private.record_market_news_research(
    uuid, uuid, text, jsonb, jsonb, jsonb, jsonb, integer, text, integer, integer, text,
    integer, text, bigint, text),
  private.begin_market_news_company_lookup(uuid, uuid, uuid, text),
  private.settle_market_news_company_lookup(
    uuid, text, text, text, text, bigint, boolean, text),
  private.release_market_news_research(uuid, uuid),
  private.complete_market_news_research(uuid, uuid, text),
  private.fail_market_news_research(uuid, uuid, text),
  private.dead_letter_market_news_research(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.enqueue_market_news_research(uuid),
  private.claim_market_news_research(uuid),
  private.begin_market_news_research(uuid, uuid),
  private.record_market_news_research(
    uuid, uuid, text, jsonb, jsonb, jsonb, jsonb, integer, text, integer, integer, text,
    integer, text, bigint, text),
  private.begin_market_news_company_lookup(uuid, uuid, uuid, text),
  private.settle_market_news_company_lookup(
    uuid, text, text, text, text, bigint, boolean, text),
  private.release_market_news_research(uuid, uuid),
  private.complete_market_news_research(uuid, uuid, text),
  private.fail_market_news_research(uuid, uuid, text),
  private.dead_letter_market_news_research(uuid)
to provena_worker;

do $check$
declare
  table_name text;
  door text;
  helper text;
begin
  foreach table_name in array array['market_news_tasks', 'market_news_company_candidates'] loop
    if not (select class_row.relrowsecurity from pg_catalog.pg_class as class_row
      where class_row.oid = pg_catalog.to_regclass('app.' || table_name)) then
      raise exception 'A market news table has no row level security: %', table_name;
    end if;
    if not exists (
      select 1 from pg_catalog.pg_policies as policy_row
      where policy_row.schemaname = 'app' and policy_row.tablename = table_name
        and policy_row.policyname = 'backup_select'
        and policy_row.roles = array['provena_backup']::name[]
    ) or exists (
      select 1 from pg_catalog.pg_policies as policy_row
      where policy_row.schemaname = 'app' and policy_row.tablename = table_name
        and policy_row.policyname <> 'backup_select'
    ) then
      raise exception 'A market news table does not have exactly the backup read policy: %',
        table_name;
    end if;
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_table_privilege(runtime_role.role_name,
        pg_catalog.to_regclass('app.' || table_name), 'select,insert,update,delete')
    ) or not pg_catalog.has_table_privilege('provena_backup',
      pg_catalog.to_regclass('app.' || table_name), 'select') then
      raise exception 'A market news table has the wrong table privileges: %', table_name;
    end if;
    if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = pg_catalog.to_regclass('app.' || table_name)
        and attribute_row.attnum > 0 and not attribute_row.attisdropped
        and attribute_row.attname ~ '(title|person|summary|headline|author|quote|body|content|description|text)'
    ) then
      raise exception 'A market news table has a column that could hold a title, a person or free text: %',
        table_name;
    end if;
  end loop;

  foreach door in array array[
    'private.enqueue_market_news_research(uuid)',
    'private.claim_market_news_research(uuid)',
    'private.begin_market_news_research(uuid,uuid)',
    'private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)',
    'private.begin_market_news_company_lookup(uuid,uuid,uuid,text)',
    'private.settle_market_news_company_lookup(uuid,text,text,text,text,bigint,boolean,text)',
    'private.release_market_news_research(uuid,uuid)',
    'private.complete_market_news_research(uuid,uuid,text)',
    'private.fail_market_news_research(uuid,uuid,text)',
    'private.dead_letter_market_news_research(uuid)'
  ] loop
    if not pg_catalog.has_function_privilege('provena_worker', door, 'EXECUTE') then
      raise exception 'The worker runtime cannot call a market news door: %', door;
    end if;
    if exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
    ) then
      raise exception 'A market news door is callable by a role other than the worker: %', door;
    end if;
  end loop;

  foreach helper in array array[
    'private.market_news_detail_strength(text,text)',
    'private.market_news_leader_role(text)',
    'private.market_news_dedupe_key(text,date)',
    'private.market_news_drop_counts_are_valid(jsonb)',
    'private.market_news_drop_counts_total(jsonb)',
    'private.market_news_bump_drop_counts(jsonb,text,integer)',
    'private.market_news_payload_item_is_valid(jsonb,text,date,date)',
    'private.insert_market_news_signal(uuid,text,text,date,text,jsonb,uuid,integer)',
    'private.end_market_news_job(uuid,text)',
    'private.end_market_news_task(uuid,text,text)',
    'private.interrupt_market_news_research(uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'A market news helper is callable by a runtime role: %', helper;
    end if;
  end loop;

  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'market_news_detail_strength', 'market_news_leader_role', 'market_news_dedupe_key',
        'market_news_drop_counts_are_valid', 'market_news_drop_counts_total',
        'market_news_bump_drop_counts', 'market_news_payload_item_is_valid',
        'insert_market_news_signal', 'end_market_news_job', 'end_market_news_task',
        'interrupt_market_news_research', 'enqueue_market_news_research',
        'claim_market_news_research', 'begin_market_news_research',
        'record_market_news_research', 'begin_market_news_company_lookup',
        'settle_market_news_company_lookup', 'release_market_news_research',
        'complete_market_news_research', 'fail_market_news_research',
        'dead_letter_market_news_research')
      and proc_row.prosecdef
      and proc_row.proconfig = array['search_path=""']) <> 21 then
    raise exception 'A market news function is not security definer with an empty search path.';
  end if;

  if (select pg_catalog.count(*)
    from app.autonomous_sourcing_policy_versions as policy_row
    where policy_row.version_number = 1
      and policy_row.market_news_industry_limit = 10
      and policy_row.market_news_lookback_days = 90
      and policy_row.market_news_dedupe_days = 14
      and policy_row.market_news_confirmations_per_task = 5) <> 1 then
    raise exception 'Policy version 1 does not carry the market news defaults.';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conname = 'job_runs_market_news_research_shape_check'
      and constraint_row.conrelid = 'app.job_runs'::pg_catalog.regclass
      and constraint_row.convalidated)
  then
    raise exception 'The market news research job shape check is missing or not validated.';
  end if;
end
$check$;

-- Purely additive for a deployed build: two new tables, four defaulted policy columns, four
-- defaulted or nullable run row columns and two nullable market company columns that no
-- deployed door lists or returns, a job shape check that constrains only a job type no deployed
-- writer writes, and twenty-one functions nothing deployed calls. Every table a deployed door
-- writes keeps accepting what it wrote, so the ledger floor stays at the previous head's. The
-- worker now calls doors that exist only here, so its own minimum moves to this revision;
-- the web runtime calls none of them, so neither its minimum nor the runtime floor moves.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261123082723', '20261117030958', null);

reset search_path;
reset role;

commit;
