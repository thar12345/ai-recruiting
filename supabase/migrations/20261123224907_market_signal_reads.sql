begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-658. The Beta screens read market signals, and a Member can mark a company listed. Three web doors
-- read the projection the signals apply door writes (is_live on each signal, the score and its day on the
-- company) and the change log, and a fourth door sets, changes or clears a company's listing day. The read
-- doors never derive liveness: they list the rows whose is_live is true and show a score only as fresh as
-- the openness helper of the market group says it still counts. Every read is one statement of a stable
-- function, so a company's score and its signals come from one snapshot and always agree.
--
-- The listing day gains an origin. A news source wrote it before (once, with its page and its AI run); a
-- Member writes it now, and after a Member decides, the origin stays 'member', even when the Member cleared
-- the day, so the news record door never writes again. The news door's guard moves from "no listing day" to
-- "no origin", and the signal input fingerprint covers the origin and the day, so an apply whose inputs were
-- read before a Member edit answers stale and re-reads instead of storing a score from the old listing state.
-- The score itself follows at the next daily evaluation: nothing here asks for an earlier one. The screen
-- says so only while it is true: the apply door now stamps when it evaluated a company, and the detail door
-- reports an edit as waiting for the evaluation only when that stamp does not yet follow it and the daily
-- evaluation would pick the company up.
--
-- Lock order. The Member door locks one market_companies row (for update) and then its own idempotency row,
-- and no run, job, reservation, signal or other market row. The signals apply door locks the same company
-- row and then that company's signals; the tracking pass locks the run row and then every market row in
-- ascending order of the Exa company id; the news record door locks the run, the reservation and then
-- the market rows in the same order. Each of them takes the company row before anything the Member door
-- could wait for, and the Member door holds nothing but that row while it waits for the idempotency row,
-- so no pair can form a cycle. The read doors take no lock at all.

do $check$
declare
  function_signature text;
  column_name text;
  constraint_name text;
begin
  foreach function_signature in array array[
    'private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)',
    'private.market_signal_input_fingerprint(uuid)',
    'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
    'private.read_market_signal_inputs(uuid,uuid,integer)',
    'private.settle_market_company_tracking(date)',
    'private.market_openness_is_fresh(date,date)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'A function the market signal reads rely on is missing: %', function_signature;
    end if;
  end loop;
  foreach column_name in array array[
    'market_companies.listed_on', 'market_companies.listed_on_source_url',
    'market_companies.listed_on_ai_run_id', 'market_companies.tracking_status',
    'market_companies.openness_score', 'market_companies.openness_scored_on',
    'market_companies.lock_version', 'market_companies.exa_company_id',
    'market_signals.is_live', 'market_signals.source_url', 'market_signals.evidence_json',
    'market_signals.origin', 'market_signals.strength', 'market_signals.occurred_on',
    'market_signal_changes.changed_on', 'market_signal_changes.reason',
    'autonomous_sourcing_target_companies.provider',
    'autonomous_sourcing_target_companies.provider_company_id',
    'members.display_name', 'members.email', 'roles.id'
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = (
          'app.' || pg_catalog.split_part(column_name, '.', 1))::pg_catalog.regclass
        and attribute_row.attname = pg_catalog.split_part(column_name, '.', 2)
        and not attribute_row.attisdropped)
    then
      raise exception 'A column the market signal reads rely on is missing: %', column_name;
    end if;
  end loop;
  foreach constraint_name in array array[
    'market_companies_listed_on_check', 'market_companies_listed_on_source_check',
    'market_companies_listed_on_ai_run_fkey'
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.market_companies'::pg_catalog.regclass
        and constraint_row.conname = constraint_name)
    then
      raise exception 'A constraint the market signal reads replace or keep is missing: %',
        constraint_name;
    end if;
  end loop;
  if exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.market_companies'::pg_catalog.regclass
        and attribute_row.attname in (
          'listed_on_origin', 'listed_on_set_by_member_id', 'listed_on_set_at',
          'openness_evaluated_at')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_proc as proc_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
      where namespace_row.nspname = 'private'
        and proc_row.proname in (
          'market_signal_score_state', 'market_signal_score_json', 'market_signal_json',
          'market_company_live_signals_json', 'load_market_signals_overview',
          'load_market_company_signals', 'load_autonomous_sourcing_target_market_signals',
          'set_market_company_listed_on'))
  then
    raise exception 'The market signal reads already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Where the listing day came from
-- ---------------------------------------------------------------------------

-- Only the news record door has ever written a listing day, always with its page and its AI run, so every
-- existing day is a news day. The member columns are null for it. A row whose listing day was set another
-- way would refuse the new check below and stop this migration.
alter table app.market_companies
  add column listed_on_origin text,
  add column listed_on_set_by_member_id uuid,
  add column listed_on_set_at timestamptz,
  add column openness_evaluated_at timestamptz,
  add constraint market_companies_listed_on_set_by_fkey
    foreign key (listed_on_set_by_member_id)
    references app.members (id) on delete restrict;

update app.market_companies as company_row
set listed_on_origin = 'news'
where company_row.listed_on is not null;

-- The one pairing of the origin with everything it explains. No origin: no day, no page, no run, no
-- Member. News: a day, its https page and its AI run, and no Member. Member: the Member and when, no page
-- and no run, and a day that may be null, which records that a Member said the company is not listed. The
-- page rules the earlier check held (https, at most 2048 characters) stay.
alter table app.market_companies
  drop constraint market_companies_listed_on_source_check,
  add constraint market_companies_listed_on_origin_check check (
    ((listed_on_origin is null
        and listed_on is null
        and listed_on_source_url is null
        and listed_on_ai_run_id is null
        and listed_on_set_by_member_id is null
        and listed_on_set_at is null)
      or (listed_on_origin = 'news'
        and listed_on is not null
        and listed_on_source_url is not null
        and listed_on_ai_run_id is not null
        and listed_on_set_by_member_id is null
        and listed_on_set_at is null)
      or (listed_on_origin = 'member'
        and listed_on_set_by_member_id is not null
        and listed_on_set_at is not null
        and listed_on_source_url is null
        and listed_on_ai_run_id is null))
    and (listed_on_source_url is null
      or (listed_on_source_url ~ '^https://'
        and pg_catalog.char_length(listed_on_source_url) <= 2048)));

comment on column app.market_companies.listed_on_origin is
  'PRO-658. Who decided the listing day: news (the news record door, once, with its page and AI run) or member (the door a Member uses on the company page). Null until someone decides. After a Member decides it stays member, even when the Member cleared the day, so the news door never writes again.';
comment on column app.market_companies.listed_on_set_by_member_id is
  'PRO-658. The Member who set, changed or cleared the listing day. Null unless the origin is member.';
comment on column app.market_companies.listed_on_set_at is
  'PRO-658. When that Member did it, from the clock while the company row was held, so that it orders against openness_evaluated_at. Null unless the origin is member.';
comment on column app.market_companies.listed_on is
  'PRO-655, PRO-658. The day the company was listed on an exchange, when a Member or a news source said so. A listed company has no stalled funding. Null when unknown, or when a Member said it is not listed (the origin is then member). Written only by the news record door and by private.set_market_company_listed_on, which both refuse a future day.';
comment on column app.market_companies.listed_on_source_url is
  'PRO-656, PRO-658. The https page a news source reported the listing at. Null with listed_on_ai_run_id, and set only when the origin is news. A Member''s decision clears it, because it no longer describes the stored day.';
comment on column app.market_companies.listed_on_ai_run_id is
  'PRO-656, PRO-658. The AI run that read the news that gave listed_on. Null with listed_on_source_url, and set only when the origin is news.';

-- When the signals apply door last evaluated the company, stamped from the clock under the company row's
-- lock, as the Member door stamps listed_on_set_at. The two stamps are therefore ordered by the lock, and a
-- later evaluation read the Member's edit: the apply door answers stale to inputs read before it. No row
-- is backfilled: no Member has set a day yet, and the next evaluation of a scored company stamps it.
alter table app.market_companies
  add constraint market_companies_openness_evaluated_check check (
    openness_evaluated_at is null or openness_score is not null);

comment on column app.market_companies.openness_evaluated_at is
  'PRO-658. The clock time at which private.apply_market_company_signals last stored this company''s score, taken while it held the company row. Null until the first evaluation after this column exists. The company page compares it with listed_on_set_at to say whether a Member''s listing day is already in the score. Never an input to a rule.';

-- ---------------------------------------------------------------------------
-- 2. The fingerprint covers the origin
-- ---------------------------------------------------------------------------

-- Same signature, return type and attributes as the first definition, one more input: a Member's decision
-- changes the origin even when it leaves the day as it was. The listing day was already an input, and so is
-- the row's lock version, which the Member door raises, so an apply read before the edit is refused twice
-- over. The digest is text of the same shape, so a worker that read one before this migration is told
-- stale once and reads again.
create or replace function private.market_signal_input_fingerprint(p_market_company_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.md5(pg_catalog.format('%s|%s|%s|%s|%s|%s|%s|%s|%s|%s',
    company_row.lock_version,
    company_row.tracking_status,
    company_row.listed_on,
    company_row.listed_on_origin,
    (select pg_catalog.count(*)
      from app.market_company_headcount_points as point_row
      where point_row.market_company_id = company_row.id),
    (select pg_catalog.to_char(
        pg_catalog.timezone('UTC', pg_catalog.max(point_row.created_at)),
        'YYYYMMDDHH24MISSUS')
      from app.market_company_headcount_points as point_row
      where point_row.market_company_id = company_row.id),
    (select snapshot_row.id
      from app.market_company_snapshots as snapshot_row
      where snapshot_row.market_company_id = company_row.id
        and snapshot_row.status = 'observed' and snapshot_row.matched
      order by snapshot_row.snapshot_on desc, snapshot_row.id desc
      limit 1),
    (select pg_catalog.to_char(
        pg_catalog.timezone('UTC', snapshot_row.settled_at), 'YYYYMMDDHH24MISSUS')
      from app.market_company_snapshots as snapshot_row
      where snapshot_row.market_company_id = company_row.id
        and snapshot_row.status = 'observed' and snapshot_row.matched
      order by snapshot_row.snapshot_on desc, snapshot_row.id desc
      limit 1),
    (select pg_catalog.count(*)
      from app.market_signals as signal_row
      where signal_row.market_company_id = company_row.id),
    (select pg_catalog.to_char(
        pg_catalog.timezone('UTC', pg_catalog.max(signal_row.updated_at)),
        'YYYYMMDDHH24MISSUS')
      from app.market_signals as signal_row
      where signal_row.market_company_id = company_row.id)))
  from app.market_companies as company_row
  where company_row.id = p_market_company_id;
$function$;

comment on function private.market_signal_input_fingerprint(uuid) is
  'PRO-655, PRO-658. A digest of everything an evaluation reads about one market company: its lock version, tracking status, listing day and the origin of that day, the count and latest time of its headcount points, its latest observed snapshot and its signals. The optimistic fence of private.apply_market_company_signals. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 3. The news record door writes a listing day only where nobody has decided
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a body that differs refuses the
-- migration instead of silently keeping the old guard. The signature, the result shape and the outcome set
-- stay as they were. A worker built for the earlier head calls this same door, so it writes the origin
-- without knowing it exists. A company a Member decided on (a day, or a clear) counts as a duplicate
-- listing, as one that already had a day did.
do $patch$
declare
  patches text[][] := array[
    array[
      'private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)',
      $old$      listed_on = (entry.listing_json ->> 'occurredOn')::pg_catalog.date,
$old$,
      $new$      listed_on = (entry.listing_json ->> 'occurredOn')::pg_catalog.date,
      listed_on_origin = 'news',
$new$
    ],
    array[
      'private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)',
      $old$      and company_row.listed_on is null;$old$,
      $new$      and company_row.listed_on_origin is null;$new$
    ],
    array[
      'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)',
      $old$    openness_rule_version = p_rule_version,
$old$,
      $new$    openness_rule_version = p_rule_version,
    openness_evaluated_at = pg_catalog.clock_timestamp(),
$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
  current_signature text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    if current_signature is distinct from patches[patch_index][1] then
      current_signature := patches[patch_index][1];
      select pg_catalog.pg_get_functiondef(
        current_signature::pg_catalog.regprocedure
      ) into strict definition;
    end if;
    marker := patches[patch_index][2];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    definition := pg_catalog.replace(definition, marker, patches[patch_index][3]);
    if patch_index = pg_catalog.array_length(patches, 1)
      or patches[patch_index + 1][1] is distinct from current_signature then
      execute definition;
    end if;
  end loop;
end
$patch$;

comment on function private.record_market_news_research(
  uuid, uuid, text, jsonb, jsonb, jsonb, jsonb, integer, text, integer, integer, text,
  integer, text, bigint, text) is
  'PRO-656, PRO-658. Worker only. Settles the one research call and its cost whatever the claim, because the provider was paid either way, and stores what grounding kept: each event as a not live signal with closed evidence under its company''s lock, each strong event for an untracked company as a candidate, and a listing day where nobody has decided one, with its origin set to news. A company whose listing day a Member set or cleared is never written. Checks every event against the grounding''s rules first and refuses what it could not have produced, including an event, a listing or a candidate under a company task that names another company; a failed call writes none of them. A call that already settled is replayed. Closed outcomes: recorded, replayed, stale, invalid_request, not_found.';

-- ---------------------------------------------------------------------------
-- 4. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Whether a company's score still counts on a day: the market group's own helper decides the two days, so
-- the ranking, the search snapshot and this screen read one rule. A company never scored has none.
create function private.market_signal_score_state(p_scored_on date, p_as_of date)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_scored_on is null then 'unscored'
    when private.market_openness_is_fresh(p_scored_on, p_as_of) then 'current'
    else 'stale'
  end;
$function$;

-- The number is part of the answer only while it counts; a stale score keeps its day so the screen can say
-- how old the signals it lists are.
create function private.market_signal_score_json(
  p_score integer,
  p_scored_on date,
  p_as_of date
)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'state', private.market_signal_score_state(p_scored_on, p_as_of),
    'opennessScore', case
      when private.market_signal_score_state(p_scored_on, p_as_of) = 'current'
      then p_score end,
    'scoredOn', p_scored_on);
$function$;

-- One signal as a screen draws it. The publisher is the host the news record door kept in the evidence;
-- a data rule has neither a page nor a publisher, and no figure of its evidence leaves the database.
create function private.market_signal_json(p_signal app.market_signals)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'signalId', p_signal.id,
    'kind', p_signal.kind,
    'strength', p_signal.strength,
    'origin', p_signal.origin,
    'occurredOn', p_signal.occurred_on,
    'sourceUrl', p_signal.source_url,
    'publisher', case when p_signal.origin = 'news_research'
      then p_signal.evidence_json ->> 'publisher' end);
$function$;

-- The live signals of one company, strongest first and the newest first inside a strength, cut at a limit
-- with the true count beside them so a screen never mistakes a cut list for the whole. Only rows the
-- evaluation marked live are read.
create function private.market_company_live_signals_json(
  p_market_company_id uuid,
  p_limit integer
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'liveSignalCount', (
      select pg_catalog.count(*)
      from app.market_signals as signal_row
      where signal_row.market_company_id = p_market_company_id and signal_row.is_live),
    'signals', coalesce((
      select pg_catalog.jsonb_agg(
        private.market_signal_json(ranked.signal_row) order by ranked.position)
      from (
        select signal_row as signal_row,
          pg_catalog.row_number() over (
            order by case signal_row.strength
                when 'high' then 3 when 'medium' then 2 else 1 end desc,
              signal_row.occurred_on desc, signal_row.id) as position
        from app.market_signals as signal_row
        where signal_row.market_company_id = p_market_company_id and signal_row.is_live
      ) as ranked
      where ranked.position <= p_limit), '[]'::jsonb),
    'signalsTruncated', (
      select pg_catalog.count(*)
      from app.market_signals as signal_row
      where signal_row.market_company_id = p_market_company_id and signal_row.is_live)
      > p_limit);
$function$;

-- ---------------------------------------------------------------------------
-- 5. Web doors that read
-- ---------------------------------------------------------------------------

-- The overview: every tracked company with its live signals and score, and today's changes. The day is the
-- UTC day of the transaction, the one clock the evaluation uses. Dormant companies are counted and not
-- listed. At most 200 companies, 50 signals each and 100 changes; the flags say when a list was cut.
-- Closed outcomes: loaded, actor_forbidden.
create function private.load_market_signals_overview(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (
  outcome text,
  summary_json jsonb,
  companies_json jsonb,
  changes_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  as_of date := (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::pg_catalog.date;
  tracked_total bigint;
  dormant_total bigint;
  latest_scored_on date;
  change_total bigint;
  listed_companies jsonb;
  listed_changes jsonb;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select
    pg_catalog.count(*) filter (where company_row.tracking_status = 'tracked'),
    pg_catalog.count(*) filter (where company_row.tracking_status = 'dormant'),
    pg_catalog.max(company_row.openness_scored_on)
      filter (where company_row.tracking_status = 'tracked')
  into tracked_total, dormant_total, latest_scored_on
  from app.market_companies as company_row;

  select pg_catalog.count(*) into change_total
  from app.market_signal_changes as change_row
  where change_row.changed_on = as_of;

  -- Current scores first, best first; every other company after them by name.
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'marketCompanyId', company_row.id,
      'name', company_row.name,
      'domain', company_row.domain,
      'score', private.market_signal_score_json(
        company_row.openness_score, company_row.openness_scored_on, as_of))
    || private.market_company_live_signals_json(company_row.id, 50)
    order by ranked.position), '[]'::jsonb)
  into listed_companies
  from (
    select tracked_row.id,
      pg_catalog.row_number() over (
        order by (private.market_signal_score_state(
            tracked_row.openness_scored_on, as_of) = 'current') desc,
          case when private.market_signal_score_state(
              tracked_row.openness_scored_on, as_of) = 'current'
            then tracked_row.openness_score end desc nulls last,
          tracked_row.name, tracked_row.id) as position
    from app.market_companies as tracked_row
    where tracked_row.tracking_status = 'tracked'
  ) as ranked
  join app.market_companies as company_row on company_row.id = ranked.id
  where ranked.position <= 200;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'changeId', change_row.id,
      'marketCompanyId', change_row.market_company_id,
      'companyName', company_row.name,
      'change', change_row.change,
      'reason', change_row.reason,
      'changedOn', change_row.changed_on,
      'signal', private.market_signal_json(signal_row))
    order by change_row.created_at desc, change_row.id), '[]'::jsonb)
  into listed_changes
  from (
    select today_row.id
    from app.market_signal_changes as today_row
    where today_row.changed_on = as_of
    order by today_row.created_at desc, today_row.id
    limit 100
  ) as limited
  join app.market_signal_changes as change_row on change_row.id = limited.id
  join app.market_companies as company_row on company_row.id = change_row.market_company_id
  join app.market_signals as signal_row on signal_row.id = change_row.market_signal_id;

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'asOf', as_of,
      'trackedCount', tracked_total,
      'dormantCount', dormant_total,
      'latestScoredOn', latest_scored_on,
      'companiesTruncated', tracked_total > 200,
      'changesTruncated', change_total > 100),
    listed_companies,
    listed_changes;
end
$function$;

-- One company: its live signals, its changes of the last 90 days and its listing day with who decided it.
-- A dormant company is found. Closed outcomes: loaded, actor_forbidden, not_found.
create function private.load_market_company_signals(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_market_company_id uuid
)
returns table (
  outcome text,
  company_json jsonb,
  signals_json jsonb,
  changes_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  as_of date := (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::pg_catalog.date;
  company_record app.market_companies%rowtype;
  live_signals jsonb;
  setter_name text;
  change_total bigint;
  listed_changes jsonb;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id;
  if company_record.id is null then
    return query select 'not_found'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  live_signals := private.market_company_live_signals_json(company_record.id, 100);

  select nullif(pg_catalog.btrim(member_row.display_name), '')
  into setter_name
  from app.members as member_row
  where member_row.id = company_record.listed_on_set_by_member_id;

  select pg_catalog.count(*) into change_total
  from app.market_signal_changes as change_row
  where change_row.market_company_id = company_record.id
    and change_row.changed_on >= as_of - 90;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'changeId', change_row.id,
      'marketCompanyId', change_row.market_company_id,
      'companyName', company_record.name,
      'change', change_row.change,
      'reason', change_row.reason,
      'changedOn', change_row.changed_on,
      'signal', private.market_signal_json(signal_row))
    order by change_row.changed_on desc, change_row.created_at desc, change_row.id),
    '[]'::jsonb)
  into listed_changes
  from (
    select recent_row.id
    from app.market_signal_changes as recent_row
    where recent_row.market_company_id = company_record.id
      and recent_row.changed_on >= as_of - 90
    order by recent_row.changed_on desc, recent_row.created_at desc, recent_row.id
    limit 100
  ) as limited
  join app.market_signal_changes as change_row on change_row.id = limited.id
  join app.market_signals as signal_row on signal_row.id = change_row.market_signal_id;

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'marketCompanyId', company_record.id,
      'name', company_record.name,
      'domain', company_record.domain,
      'trackingStatus', company_record.tracking_status,
      'score', private.market_signal_score_json(
        company_record.openness_score, company_record.openness_scored_on, as_of),
      'liveSignalCount', live_signals -> 'liveSignalCount',
      'signalsTruncated', live_signals -> 'signalsTruncated',
      'listedOn', company_record.listed_on,
      'listedOnSourceUrl', company_record.listed_on_source_url,
      'listedOnOrigin', company_record.listed_on_origin,
      'listedOnSetByName', setter_name,
      'listedOnSetAt', company_record.listed_on_set_at,
      'listedOnRefreshPending', company_record.listed_on_set_at is not null
        and not (company_record.tracking_status = 'dormant'
          and company_record.openness_score is not distinct from 0)
        and (company_record.openness_evaluated_at is null
          or company_record.openness_evaluated_at <= company_record.listed_on_set_at),
      'lockVersion', company_record.lock_version,
      'changesTruncated', change_total > 100),
    live_signals -> 'signals',
    listed_changes;
end
$function$;

-- The market side of a Role's target companies, for the Companies screen and the review cards, keyed by
-- the target ids the page already holds so no existing read door changes. An id of another Role is dropped
-- and never answered. market is null for a target that is not an Exa company or that no market company
-- matches; a dormant company is answered with its status and no live signal.
-- Closed outcomes: loaded, actor_forbidden, role_not_found, invalid_request.
create function private.load_autonomous_sourcing_target_market_signals(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_target_company_ids uuid[]
)
returns table (
  outcome text,
  companies_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  as_of date := (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::pg_catalog.date;
  listed_companies jsonb;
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

  if p_role_id is null
    or p_target_company_ids is null
    or pg_catalog.cardinality(p_target_company_ids) not between 1 and 200
    or exists (
      select 1 from pg_catalog.unnest(p_target_company_ids) as requested(target_id)
      where requested.target_id is null)
    or (select pg_catalog.count(distinct requested.target_id)
      from pg_catalog.unnest(p_target_company_ids) as requested(target_id))
      <> pg_catalog.cardinality(p_target_company_ids)
  then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;

  if not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'targetCompanyId', target_row.id,
      'market', case when market_row.id is null then null
        else pg_catalog.jsonb_build_object(
          'marketCompanyId', market_row.id,
          'trackingStatus', market_row.tracking_status,
          'score', private.market_signal_score_json(
            market_row.openness_score, market_row.openness_scored_on, as_of))
          || private.market_company_live_signals_json(market_row.id, 50) end)
    order by requested.position), '[]'::jsonb)
  into listed_companies
  from pg_catalog.unnest(p_target_company_ids) with ordinality as requested(target_id, position)
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = requested.target_id and target_row.role_id = p_role_id
  left join app.market_companies as market_row
    on target_row.provider = 'exa'
    and market_row.exa_company_id = target_row.provider_company_id;

  return query select 'loaded'::text, listed_companies;
end
$function$;

-- ---------------------------------------------------------------------------
-- 6. The web door that writes the listing day
-- ---------------------------------------------------------------------------

-- A Member sets, changes or clears the day a company was listed. A null day clears it. The order is the
-- Member door template's: the active pair, the input, the company row for update, the idempotency record,
-- the compare and set on the row's lock version, the write with its audit row, the stored record. The day
-- may be any day from 1900 up to the UTC day of the transaction; the future is refused here, as the check
-- on the column holds only the lower bound. The origin becomes member whatever it was, and the news page
-- and run, which no longer describe the day, are cleared. Nothing recomputes the score: the next daily
-- evaluation does, and the apply door answers stale to one that read the inputs before this write. The
-- time of the write is the clock while the row is held, not the transaction's start, so it orders against
-- the apply door's evaluation stamp by the row lock.
-- A Member who already left the day and the origin as asked gets unchanged: nothing is written and no
-- audit row is added, and the idempotency record is stored. The audit row holds ids, the day and the actor.
-- Closed outcomes: set, cleared, unchanged, conflict, idempotency_conflict, not_found, invalid_request,
-- actor_forbidden.
create function private.set_market_company_listed_on(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_market_company_id uuid,
  p_listed_on date,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  listed_on date,
  listed_on_origin text,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  today date := (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::pg_catalog.date;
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
    return query select 'actor_forbidden'::text, null::date, null::text, null::bigint, false;
    return;
  end if;

  if p_market_company_id is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null
    or (p_listed_on is not null
      and (p_listed_on < date '1900-01-01' or p_listed_on > today))
  then
    return query select 'invalid_request'::text, null::date, null::text, null::bigint, false;
    return;
  end if;

  select company_row.* into company_record
  from app.market_companies as company_row
  where company_row.id = p_market_company_id
  for update;
  if company_record.id is null then
    return query select 'not_found'::text, null::date, null::text, null::bigint, false;
    return;
  end if;

  request_scope := 'market_company.listed_on:' || company_record.id::text;
  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'set_market_company_listed_on',
      'actorMemberId', p_actor_member_id,
      'marketCompanyId', p_market_company_id,
      'listedOn', p_listed_on,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, company_record.listed_on,
        company_record.listed_on_origin, company_record.lock_version, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'listedOn')::pg_catalog.date,
        idempotency_record.response_json ->> 'listedOnOrigin',
        (idempotency_record.response_json ->> 'lockVersion')::pg_catalog.int8,
        true;
      return;
    end if;
  end if;

  if company_record.lock_version <> p_expected_lock_version then
    return query select 'conflict'::text, company_record.listed_on,
      company_record.listed_on_origin, company_record.lock_version, false;
    return;
  end if;

  if company_record.listed_on_origin = 'member'
    and company_record.listed_on is not distinct from p_listed_on then
    done_outcome := 'unchanged';
    next_lock := company_record.lock_version;
  else
    done_outcome := case when p_listed_on is null then 'cleared' else 'set' end;
    update app.market_companies as company_row set
      listed_on = p_listed_on,
      listed_on_origin = 'member',
      listed_on_source_url = null,
      listed_on_ai_run_id = null,
      listed_on_set_by_member_id = p_actor_member_id,
      listed_on_set_at = pg_catalog.clock_timestamp(),
      lock_version = company_row.lock_version + 1,
      updated_at = decided_time
    where company_row.id = company_record.id
    returning company_row.lock_version into next_lock;

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, request_id,
      correlation_id, before_json, after_json, occurred_at
    ) values (
      case when p_listed_on is null then 'market_signals.company_listed_on_cleared'
        else 'market_signals.company_listed_on_set' end,
      'market_company', company_record.id,
      'member'::app.actor_kind, p_actor_member_id, p_idempotency_key,
      p_correlation_id,
      pg_catalog.jsonb_build_object('listedOn', company_record.listed_on),
      pg_catalog.jsonb_build_object(
        'marketCompanyId', company_record.id,
        'listedOn', p_listed_on),
      decided_time
    );
  end if;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, command_hash, 'completed',
    'market_company', company_record.id,
    pg_catalog.jsonb_build_object(
      'outcome', done_outcome,
      'listedOn', p_listed_on,
      'listedOnOrigin', 'member',
      'lockVersion', next_lock),
    decided_time, decided_time, decided_time + interval '24 hours'
  );

  return query select done_outcome, p_listed_on, 'member'::text, next_lock, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments, grants and the post-check
-- ---------------------------------------------------------------------------

comment on function private.market_signal_score_state(date, date) is
  'PRO-658. unscored for a company never scored, current while the score still counts on the day (private.market_openness_is_fresh: scored on the day or up to two days before), else stale. Helper, granted to no runtime.';
comment on function private.market_signal_score_json(integer, date, date) is
  'PRO-658. A score as a screen reads it: its state, the number only while it is current, and the day it was scored on, null only for an unscored company. Helper, granted to no runtime.';
comment on function private.market_signal_json(app.market_signals) is
  'PRO-658. One market signal as a screen reads it: its id, kind, strength, origin, event day, source page and, for news, the publisher host from its evidence. No evidence figure leaves the database. Reads the projection; never derives liveness. Writes nothing. Helper, granted to no runtime.';
comment on function private.market_company_live_signals_json(uuid, integer) is
  'PRO-658. The live signals of one market company (the rows whose is_live is true), strongest first and newest first inside a strength, at most a limit of them, with the true count and whether the list was cut. Reads the projection; never derives liveness. Writes nothing. Helper, granted to no runtime.';
comment on function private.load_market_signals_overview(uuid, uuid) is
  'PRO-658. Web only. The tracked market companies, at most 200, current scores first and best first, then the rest by name, each with its score state and at most 50 live signals, a summary with the counts, the UTC day and whether a list was cut, and the signal changes of the UTC day, at most 100, newest first. Reads the projection and the change log; never derives liveness. Closed outcomes: loaded, actor_forbidden. Writes nothing.';
comment on function private.load_market_company_signals(uuid, uuid, uuid) is
  'PRO-658. Web only. One market company, tracked or dormant: its score state, at most 100 live signals, its signal changes of the last 90 days (at most 100, newest first), and its listing day with its origin, source page, the display name of the Member who set it (null when that Member has none, never the email) and when, whether that edit still waits for an evaluation (listedOnRefreshPending: false for a company the daily evaluation would not pick up, a dormant one scored zero, and for one evaluated after the edit), and the lock version a change must name. Reads the projection and the change log; never derives liveness. Closed outcomes: loaded, actor_forbidden, not_found. Writes nothing.';
comment on function private.load_autonomous_sourcing_target_market_signals(uuid, uuid, uuid, uuid[]) is
  'PRO-658. Web only. The market signals of up to 200 distinct target companies of one Role, in the order asked: the ids of another Role are dropped, and market is null for a target that is not an Exa company or that no market company matches. Reads the projection; never derives liveness. Closed outcomes: loaded, actor_forbidden, role_not_found, invalid_request. Writes nothing.';
comment on function private.set_market_company_listed_on(
  uuid, uuid, uuid, date, bigint, uuid, uuid) is
  'PRO-658. Web only. A Member sets, changes or clears the day a market company was listed (a null day clears it), from the day 1900-01-01 to the UTC day of the call. The company row is locked first and its lock version compared; the origin becomes member, the news page and run are cleared, one audit row holds ids, the day and the actor, and an idempotency record is kept for 24 hours. The score follows at the next daily evaluation. Stamps listed_on_set_at from the clock while it holds the row. Closed outcomes: set, cleared, unchanged, conflict, idempotency_conflict, not_found, invalid_request, actor_forbidden.';

revoke all privileges on function
  private.market_signal_score_state(date, date),
  private.market_signal_score_json(integer, date, date),
  private.market_signal_json(app.market_signals),
  private.market_company_live_signals_json(uuid, integer),
  private.load_market_signals_overview(uuid, uuid),
  private.load_market_company_signals(uuid, uuid, uuid),
  private.load_autonomous_sourcing_target_market_signals(uuid, uuid, uuid, uuid[]),
  private.set_market_company_listed_on(uuid, uuid, uuid, date, bigint, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.load_market_signals_overview(uuid, uuid),
  private.load_market_company_signals(uuid, uuid, uuid),
  private.load_autonomous_sourcing_target_market_signals(uuid, uuid, uuid, uuid[]),
  private.set_market_company_listed_on(uuid, uuid, uuid, date, bigint, uuid, uuid)
to provena_web;

do $check$
declare
  function_signature text;
  role_name text;
  door_body text;
  forbidden_word text;
begin
  foreach function_signature in array array[
    'private.market_signal_score_state(date,date)',
    'private.market_signal_score_json(integer,date,date)',
    'private.market_signal_json(app.market_signals)',
    'private.market_company_live_signals_json(uuid,integer)',
    'private.load_market_signals_overview(uuid,uuid)',
    'private.load_market_company_signals(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_target_market_signals(uuid,uuid,uuid,uuid[])',
    'private.set_market_company_listed_on(uuid,uuid,uuid,date,bigint,uuid,uuid)'
  ] loop
    foreach role_name in array array[
      'provena_worker', 'provena_release_operator', 'provena_backup', 'anon',
      'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin', 'public'
    ] loop
      if pg_catalog.has_function_privilege(
        role_name, function_signature::pg_catalog.regprocedure, 'EXECUTE')
      then
        raise exception 'A role other than the web runtime can execute a market signal object: % by %',
          function_signature, role_name;
      end if;
    end loop;
    if pg_catalog.has_function_privilege(
      'provena_web', function_signature::pg_catalog.regprocedure, 'EXECUTE')
      <> (function_signature like 'private.load\_%' or function_signature like 'private.set\_%')
    then
      raise exception 'The web runtime grant of a market signal object is wrong: %',
        function_signature;
    end if;
  end loop;

  foreach function_signature in array array[
    'private.load_market_signals_overview(uuid,uuid)',
    'private.load_market_company_signals(uuid,uuid,uuid)',
    'private.load_autonomous_sourcing_target_market_signals(uuid,uuid,uuid,uuid[])',
    'private.market_company_live_signals_json(uuid,integer)',
    'private.market_signal_json(app.market_signals)'
  ] loop
    if (select proc_row.provolatile from pg_catalog.pg_proc as proc_row
        where proc_row.oid = function_signature::pg_catalog.regprocedure) <> 's' then
      raise exception 'A market signal read is not stable: %', function_signature;
    end if;
    door_body := pg_catalog.lower(pg_catalog.pg_get_functiondef(
      function_signature::pg_catalog.regprocedure));
    foreach forbidden_word in array array[
      'insert into', 'update app.', 'delete from', 'fade', 'market_signal_rules_json'
    ] loop
      if pg_catalog.strpos(door_body, forbidden_word) > 0 then
        raise exception 'A market signal read writes or derives liveness: % mentions %',
          function_signature, forbidden_word;
      end if;
    end loop;
  end loop;
  if (select proc_row.provolatile from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(
        'private.set_market_company_listed_on(uuid,uuid,uuid,date,bigint,uuid,uuid)')) <> 'v' then
    raise exception 'The listing day door is not volatile.';
  end if;

  foreach function_signature in array array[
    'private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)|listed_on_origin = ''news''',
    'private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)|and company_row.listed_on_origin is null',
    'private.market_signal_input_fingerprint(uuid)|company_row.listed_on_origin',
    'private.apply_market_company_signals(uuid,text,date,uuid,jsonb,text,jsonb)|openness_evaluated_at = pg_catalog.clock_timestamp()'
  ] loop
    if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        pg_catalog.split_part(function_signature, '|', 1)::pg_catalog.regprocedure),
      pg_catalog.split_part(function_signature, '|', 2)) = 0
    then
      raise exception 'A body the market signal reads change does not carry its change: %',
        function_signature;
    end if;
  end loop;
  if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.record_market_news_research(uuid,uuid,text,jsonb,jsonb,jsonb,jsonb,integer,text,integer,integer,text,integer,text,bigint,text)'::pg_catalog.regprocedure),
      'and company_row.listed_on is null') > 0 then
    raise exception 'The news record door still guards on the listing day.';
  end if;

  if exists (
      select 1 from app.market_companies as company_row
      where company_row.listed_on is not null
        and company_row.listed_on_origin is distinct from 'news')
    then
    raise exception 'A market company has a listing day without the news origin.';
  end if;
end
$check$;

-- Purely additive for a deployed build. The four columns are nullable, and the origin check is
-- satisfied by every row that exists and by every write a deployed runtime can make: no runtime holds a
-- table privilege, the only door that has ever written a listing day is the news record door, and this
-- migration replaces that door in the same transaction with a body that writes the origin. Its signature,
-- result shape and outcomes are unchanged, so a worker built for the earlier head calls it as before. The
-- signals apply door is replaced the same way with one more column in its update, so a deployed worker
-- stamps the evaluation without knowing the column exists. The
-- fingerprint keeps its signature and shape and now covers the origin, so an apply that a deployed worker
-- read before this migration is answered stale once, which that worker handles by reading again. No
-- existing read door changes a key. Only the web build calls the four doors that exist only here, so the
-- head and the web minimum move to this revision; the worker minimum and the ledger floor stay at the
-- previous head's.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261123224907', '20261117030958', null);

reset search_path;
reset role;

commit;
