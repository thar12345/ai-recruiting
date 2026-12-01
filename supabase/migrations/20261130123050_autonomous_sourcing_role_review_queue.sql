begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-795. The review queue of a Role in the persona mode, for the Client Placement Lead: the order,
-- the counts and everything on a card, read live, in one web door that writes nothing.
--
-- 1. Two helpers, granted to no runtime. The first says whether a person is behind an exclusion: the
--    target company a rule covers, a current employer the client or a rule of the Role blocks, or an
--    employer above the client's stage. The second lists the Role's reviewable results with their
--    newest judged judgement, the group each belongs to and whether the person is held back now.
-- 2. The door. Strong cards come first, then maybe cards, then the drawn rejections (second looks);
--    inside a group by the fit rank, then the oldest judgement, or on request by the willingness
--    score first. A score only orders inside a group: it never moves a card to another group and
--    never hides one, and the cards and every count are the same under both sorts. The door answers
--    one page, the whole list's counts, how many waiting people were held back since a time the
--    caller passes (the readAt of its previous read, so the read itself writes nothing), and this
--    Member's newest current decisions with whether each can still be taken back, read through the
--    one-click review's own undo test.
--
-- The door adds no table or column, and the queue doors of the per-company engine are not touched.
-- Rolling compatibility. Nothing calls the door yet and a build that does not know it is unaffected,
-- so only the head moves: the web build that draws the queue moves its own minimum.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
declare
  required_signature text;
  expectation record;
begin
  foreach required_signature in array array[
    'private.load_autonomous_sourcing_move_reads(uuid,uuid,uuid,uuid[])',
    'private.autonomous_sourcing_review_decision_undo_refusal(uuid,uuid,timestamp with time zone)',
    'private.autonomous_sourcing_review_decision_is_answer(text)',
    'private.autonomous_sourcing_undone_candidacy(uuid)',
    'private.autonomous_sourcing_result_reviewable(text,boolean)',
    'private.find_person_suppression(uuid,uuid)',
    'private.autonomous_sourcing_target_is_excluded(uuid,uuid)',
    'private.autonomous_sourcing_employer_state(uuid,jsonb)',
    'private.autonomous_sourcing_profile_current_employer(jsonb)',
    'private.autonomous_sourcing_role_blocked_employers(uuid)',
    'private.autonomous_sourcing_exclusion_matches(uuid,text,text,text,uuid,text,text,text,text)',
    'private.autonomous_sourcing_company_name_key(text)',
    'private.market_signal_score_json(integer,date,date)',
    'private.market_company_live_signals_json(uuid,integer)',
    'private.current_autonomous_sourcing_policy()'
  ] loop
    if pg_catalog.to_regprocedure(required_signature) is null then
      raise exception 'The role review queue relies on %, which is missing.', required_signature;
    end if;
  end loop;

  for expectation in
    select * from (values
      ('app.autonomous_sourcing_settings', 'persona_mode'),
      ('app.autonomous_sourcing_policy_versions', 'review_undo_hours'),
      ('app.autonomous_sourcing_policy_versions', 'move_read_enabled'),
      ('app.autonomous_sourcing_cycles', 'brief_id'),
      ('app.autonomous_sourcing_cycles', 'persona_mode'),
      ('app.autonomous_sourcing_briefs', 'brief_json'),
      ('app.autonomous_sourcing_role_persona_versions', 'label'),
      ('app.autonomous_sourcing_persona_searches', 'scope'),
      ('app.autonomous_sourcing_results', 'persona_search_id'),
      ('app.autonomous_sourcing_results', 'role_persona_version_id'),
      ('app.autonomous_sourcing_results', 'shown_at'),
      ('app.autonomous_sourcing_judgements', 'fit_schema_version'),
      ('app.autonomous_sourcing_judgements', 'fit_must_haves_json'),
      ('app.autonomous_sourcing_judgements', 'fit_nice_to_haves_json'),
      ('app.autonomous_sourcing_judgements', 'fit_anti_patterns_json'),
      ('app.autonomous_sourcing_judgements', 'still_to_check'),
      ('app.autonomous_sourcing_judgements', 'confidence'),
      ('app.autonomous_sourcing_judgements', 'fit_rank'),
      ('app.autonomous_sourcing_judgements', 'brief_id'),
      ('app.autonomous_sourcing_move_reads', 'judgement_id'),
      ('app.autonomous_sourcing_review_decisions', 'supersedes_decision_id'),
      ('app.market_companies', 'exa_company_id')
    ) as needed(relation_name, column_name)
  loop
    if not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = expectation.relation_name::pg_catalog.regclass
        and attribute_row.attname = expectation.column_name
        and not attribute_row.attisdropped
    ) then
      raise exception 'The role review queue relies on %.%, which is missing.',
        expectation.relation_name, expectation.column_name;
    end if;
  end loop;

  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    where proc_row.pronamespace = (select namespace_row.oid from pg_catalog.pg_namespace as namespace_row
        where namespace_row.nspname = 'private')
      and proc_row.proname in (
        'load_autonomous_sourcing_role_review_queue',
        'autonomous_sourcing_review_queue_employer_excluded',
        'autonomous_sourcing_role_review_queue_entries')
  ) then
    raise exception 'The role review queue objects already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- Whether a waiting person is behind an exclusion now: the target company a rule of the Role covers,
-- a current employer that the client or a rule of the Role blocks (matched as the persona search
-- matches it when it stores a person: the employer's company id and name, no domain or source text),
-- or an employer above the client's stage. Such a person is left out of the queue and not counted.
create function private.autonomous_sourcing_review_queue_employer_excluded(
  p_role_id uuid,
  p_target_company_id uuid,
  p_profile jsonb
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    (p_target_company_id is not null
      and private.autonomous_sourcing_target_is_excluded(p_role_id, p_target_company_id))
    or exists (
      select 1
      from private.autonomous_sourcing_profile_current_employer(p_profile) as employer
      cross join pg_catalog.jsonb_to_recordset(
        coalesce(private.autonomous_sourcing_role_blocked_employers(p_role_id), '[]'::pg_catalog.jsonb)
      ) as rule_row ("targetCompanyId" uuid, "providerCompanyId" text, domain text, name text)
      where private.autonomous_sourcing_exclusion_matches(
        rule_row."targetCompanyId", rule_row."providerCompanyId", rule_row.domain,
        private.autonomous_sourcing_company_name_key(rule_row.name),
        null, employer.provider_company_id, null, coalesce(employer.employer_name, ''), null))
    or private.autonomous_sourcing_employer_state(p_role_id, p_profile) = 'above',
    false);
$function$;

-- The results of a Role the queue can hold, one row each: a result a Member can review (queued, or
-- hidden and drawn into the reject sample) with a newest judged judgement and a profile that is not
-- redacted, whose chain of decisions does not end in an approval or a rejection, and who is not
-- behind an exclusion. group_rank is 1 for strong, 2 for maybe and 3 for a drawn rejection; a
-- result in none of them is not listed. visibility says whether the person can be shown now: a
-- suppressed person is held back, and so is one with a candidacy for the Role, except the candidacy
-- the result's own undone approval closed, which the card reopens. held_since is when the hold
-- began: the suppression's or the candidacy's creation.
create function private.autonomous_sourcing_role_review_queue_entries(p_role_id uuid)
returns table (
  result_id uuid,
  person_id uuid,
  judgement_id uuid,
  verdict text,
  reject_sample boolean,
  group_rank smallint,
  fit_rank smallint,
  judged_at timestamptz,
  visibility text,
  held_since timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select result_row.id, result_row.person_id, judgement_row.id, judgement_row.verdict,
    result_row.reject_sample,
    (case when result_row.reject_sample then 3
      when judgement_row.verdict = 'strong' then 1
      else 2 end)::smallint,
    judgement_row.fit_rank, judgement_row.created_at,
    case when suppression_row.id is not null then 'suppressed'
      when candidacy_row.created_at is not null then 'in_pipeline'
      else 'listed' end,
    coalesce(suppression_row.created_at, candidacy_row.created_at)
  from app.roles as role_row
  join app.autonomous_sourcing_results as result_row
    on result_row.role_id = role_row.id
  join lateral (
    select latest.id, latest.verdict, latest.fit_rank, latest.created_at
    from app.autonomous_sourcing_judgements as latest
    where latest.result_id = result_row.id and latest.status = 'judged'
    order by latest.created_at desc, latest.id desc
    limit 1
  ) as judgement_row on true
  join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = result_row.profile_snapshot_id
    and snapshot_row.person_id = result_row.person_id
    and snapshot_row.profile_redacted_at is null
  left join lateral (
    select suppression.id, suppression.created_at
    from app.company_suppressions as suppression
    where suppression.id = private.find_person_suppression(role_row.company_id, result_row.person_id)
  ) as suppression_row on true
  left join lateral (
    select pg_catalog.min(candidacy.created_at) as created_at
    from app.candidacies as candidacy
    where candidacy.role_id = role_row.id
      and candidacy.person_id = result_row.person_id
      and candidacy.id is distinct from
        private.autonomous_sourcing_undone_candidacy(result_row.id)
  ) as candidacy_row on true
  where role_row.id = p_role_id
    and private.autonomous_sourcing_result_reviewable(result_row.status, result_row.reject_sample)
    and (result_row.reject_sample or judgement_row.verdict in ('strong', 'maybe'))
    and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as decision_row
      where decision_row.result_id = result_row.id
        and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
        and not exists (
          select 1 from app.autonomous_sourcing_review_decisions as later_row
          where later_row.supersedes_decision_id = decision_row.id))
    and not private.autonomous_sourcing_review_queue_employer_excluded(
      p_role_id, result_row.target_company_id, snapshot_row.profile_json);
$function$;

-- ---------------------------------------------------------------------------
-- 2. The door
-- ---------------------------------------------------------------------------

-- The queue of a Role in the persona mode for an active Member. The willingness score is read only
-- while the current policy switches the read on, orders only inside a group, and is a Client
-- Placement Lead's alone. Nothing is written, locked or cached.
create function private.load_autonomous_sourcing_role_review_queue(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sort text,
  p_page_size integer,
  p_page_offset integer,
  p_dropped_since timestamptz
)
returns table (
  outcome text,
  summary_json jsonb,
  cards_json jsonb,
  decided_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  mode_value text;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  willingness_enabled_value boolean;
  undo_hours_value integer;
  applied_sort_value text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
  market_day_value date := (pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::pg_catalog.date;
  newest_brief_id_value uuid;
  total_value integer;
  strong_value integer;
  maybe_value integer;
  second_look_value integer;
  suppressed_value integer;
  in_pipeline_value integer;
  dropped_suppressed_value integer;
  dropped_in_pipeline_value integer;
  page_rows_value jsonb;
  page_ids_value uuid[];
  reads_value jsonb := '[]'::pg_catalog.jsonb;
  read_outcome_value text;
  cards_value jsonb;
  decided_value jsonb;
  summary_value jsonb;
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

  if p_role_id is null
    or p_sort is null or p_sort not in ('fit', 'willingness')
    or p_page_size is null or p_page_size not between 1 and 50
    or p_page_offset is null or p_page_offset not between 0 and 10000
    or (p_dropped_since is not null and p_dropped_since > now_value)
  then
    return query select 'invalid_request'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  if not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select setting_row.persona_mode into mode_value
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id;
  if mode_value is distinct from 'role_personas' then
    return query select 'not_role_personas'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  policy_record := private.current_autonomous_sourcing_policy();
  willingness_enabled_value := policy_record.move_read_enabled;
  undo_hours_value := policy_record.review_undo_hours::integer;
  applied_sort_value := case
    when p_sort = 'willingness' and willingness_enabled_value then 'willingness'
    else 'fit' end;

  -- The brief of the Role's newest persona round: a judgement that read another is an earlier one.
  select cycle_row.brief_id into newest_brief_id_value
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.role_id = p_role_id and cycle_row.persona_mode = 'role_personas'
  order by cycle_row.cycle_number desc
  limit 1;

  -- The list is read once. A held-back person is counted and left out; the order puts the group
  -- first under both sorts, so the score only ever orders inside it.
  with entries as materialized (
    select entry.*
    from private.autonomous_sourcing_role_review_queue_entries(p_role_id) as entry
  ),
  ordered as (
    select entry.result_id, entry.judgement_id, entry.group_rank,
      pg_catalog.row_number() over (
        order by entry.group_rank,
          case when applied_sort_value = 'willingness' then read_row.score end desc nulls last,
          entry.fit_rank desc nulls last, entry.judged_at, entry.result_id
      ) as queue_position
    from entries as entry
    left join app.autonomous_sourcing_move_reads as read_row
      on applied_sort_value = 'willingness'
      and read_row.result_id = entry.result_id
      and read_row.role_id = p_role_id
      and read_row.status = 'scored'
      and read_row.redacted_at is null
    where entry.visibility = 'listed'
  )
  select
    (select pg_catalog.count(*) from ordered)::integer,
    (select pg_catalog.count(*) from ordered where ordered.group_rank = 1)::integer,
    (select pg_catalog.count(*) from ordered where ordered.group_rank = 2)::integer,
    (select pg_catalog.count(*) from ordered where ordered.group_rank = 3)::integer,
    (select pg_catalog.count(*) from entries where entries.visibility = 'suppressed')::integer,
    (select pg_catalog.count(*) from entries where entries.visibility = 'in_pipeline')::integer,
    (select pg_catalog.count(*) from entries
      where entries.visibility = 'suppressed' and entries.held_since > p_dropped_since)::integer,
    (select pg_catalog.count(*) from entries
      where entries.visibility = 'in_pipeline' and entries.held_since > p_dropped_since)::integer,
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'resultId', ordered.result_id,
          'judgementId', ordered.judgement_id,
          'position', ordered.queue_position,
          'groupRank', ordered.group_rank)
        order by ordered.queue_position)
      from ordered
      where ordered.queue_position > p_page_offset
        and ordered.queue_position <= p_page_offset + p_page_size
    ), '[]'::pg_catalog.jsonb)
  into total_value, strong_value, maybe_value, second_look_value, suppressed_value,
    in_pipeline_value, dropped_suppressed_value, dropped_in_pipeline_value, page_rows_value;

  -- The willingness of the page's results comes from the willingness read's own web door, so what a
  -- card shows of it and when it is hidden are decided in one place.
  if willingness_enabled_value and pg_catalog.jsonb_array_length(page_rows_value) > 0 then
    select pg_catalog.array_agg((page_row.entry ->> 'resultId')::uuid)
    into page_ids_value
    from pg_catalog.jsonb_array_elements(page_rows_value) as page_row(entry);
    select door.outcome, door.reads_json into read_outcome_value, reads_value
    from private.load_autonomous_sourcing_move_reads(
      p_actor_member_id, p_actor_auth_user_id, p_role_id, page_ids_value) as door;
    if read_outcome_value is distinct from 'loaded' or reads_value is null then
      raise exception using errcode = '55000',
        message = 'The willingness read refused a page of the review queue.';
    end if;
  end if;

  select coalesce(pg_catalog.jsonb_agg(card.item order by card.queue_position), '[]'::pg_catalog.jsonb)
  into cards_value
  from (
    select page_row."position" as queue_position,
      pg_catalog.jsonb_build_object(
        'resultId', result_row.id,
        'judgementId', judgement_row.id,
        'willingnessReadId', case when willingness_enabled_value then (
          select read_row.id
          from app.autonomous_sourcing_move_reads as read_row
          where read_row.result_id = result_row.id
            and read_row.role_id = p_role_id
            and read_row.judgement_id = judgement_row.id
            and read_row.status <> 'reading') end,
        'position', page_row."position",
        'group', case page_row."groupRank"
          when 1 then 'strong' when 2 then 'maybe' else 'second_look' end,
        'verdict', judgement_row.verdict,
        'rejectSample', result_row.reject_sample,
        'reason', judgement_row.reason,
        'confidence', judgement_row.confidence,
        'cycleNumber', cycle_row.cycle_number,
        'judgedAt', judgement_row.created_at,
        'shownAt', result_row.shown_at,
        'earlierBrief', judgement_row.brief_id is null
          or judgement_row.brief_id is distinct from newest_brief_id_value,
        'profile', pg_catalog.jsonb_build_object(
          'fullName', snapshot_row.full_name,
          'headline', snapshot_row.current_headline,
          'location', snapshot_row.profile_json ->> 'location',
          'linkedinUrl', (
            select identifier_row.raw_value
            from app.person_identifiers as identifier_row
            where identifier_row.person_id = result_row.person_id
              and identifier_row.kind = 'linkedin_url'
            order by identifier_row.is_primary desc, identifier_row.last_seen_at desc,
              identifier_row.id
            limit 1),
          'profileSchemaVersion', snapshot_row.profile_schema_version,
          'profileJson', pg_catalog.jsonb_build_object(
            'schemaVersion', snapshot_row.profile_json -> 'schemaVersion',
            'fullName', coalesce(snapshot_row.profile_json -> 'fullName',
              pg_catalog.to_jsonb(snapshot_row.full_name)),
            'headline', snapshot_row.profile_json -> 'headline',
            'currentTitle', snapshot_row.profile_json -> 'currentTitle',
            'currentCompanyName', snapshot_row.profile_json -> 'currentCompanyName',
            'location', snapshot_row.profile_json -> 'location',
            'currentEmployment', snapshot_row.profile_json -> 'currentEmployment',
            'pastEmployment', snapshot_row.profile_json -> 'pastEmployment',
            'schools', snapshot_row.profile_json -> 'schools',
            'collectionEvidence', snapshot_row.profile_json -> 'collectionEvidence')),
        'mustHaves', case when judgement_row.fit_schema_version is not null then coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'key', reading.entry ->> 'key',
                'text', pg_catalog.left(coalesce(brief_item.item_text, reading.entry ->> 'key'), 1000),
                'reading', reading.entry ->> 'reading',
                'basis', reading.entry ->> 'basis',
                'quotes', reading.entry -> 'quotes',
                'inference', reading.entry -> 'inference')
              order by reading.entry_position)
            from pg_catalog.jsonb_array_elements(judgement_row.fit_must_haves_json)
              with ordinality as reading(entry, entry_position)
            left join lateral (
              select item.entry ->> 'text' as item_text
              from pg_catalog.jsonb_array_elements(brief_row.brief_json -> 'mustHaves') as item(entry)
              where item.entry ->> 'sourceKey' = reading.entry ->> 'key'
              limit 1) as brief_item on true
          ), '[]'::pg_catalog.jsonb)
          else coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'key', item_row.stable_key,
                'text', pg_catalog.left(item_row.display_text, 1000),
                'reading', reading.entry ->> 'reading',
                'basis', 'stated',
                'quotes', case when pg_catalog.jsonb_typeof(reading.entry -> 'evidence') = 'string'
                  then pg_catalog.jsonb_build_array(reading.entry -> 'evidence')
                  else '[]'::pg_catalog.jsonb end,
                'inference', null)
              order by item_row.ordinal)
            from pg_catalog.jsonb_array_elements(judgement_row.must_have_readings_json) as reading(entry)
            join app.role_brain_items as item_row
              on item_row.role_brain_version_id = judgement_row.role_brain_version_id
              and item_row.stable_key = reading.entry ->> 'stableKey'
          ), '[]'::pg_catalog.jsonb) end,
        'niceToHaves', case when judgement_row.fit_schema_version is not null then coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'key', reading.entry ->> 'key',
                'text', pg_catalog.left(coalesce(brief_item.item_text, reading.entry ->> 'key'), 1000),
                'reading', reading.entry ->> 'reading',
                'quotes', reading.entry -> 'quotes')
              order by reading.entry_position)
            from pg_catalog.jsonb_array_elements(judgement_row.fit_nice_to_haves_json)
              with ordinality as reading(entry, entry_position)
            left join lateral (
              select item.entry ->> 'text' as item_text
              from pg_catalog.jsonb_array_elements(brief_row.brief_json -> 'niceToHaves') as item(entry)
              where item.entry ->> 'sourceKey' = reading.entry ->> 'key'
              limit 1) as brief_item on true
          ), '[]'::pg_catalog.jsonb)
          else '[]'::pg_catalog.jsonb end,
        'antiPatterns', case when judgement_row.fit_schema_version is not null then coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'key', hit.entry ->> 'key',
                'text', pg_catalog.left(coalesce(brief_item.item_text, hit.entry ->> 'key'), 1000),
                'quotes', hit.entry -> 'quotes')
              order by hit.entry_position)
            from pg_catalog.jsonb_array_elements(judgement_row.fit_anti_patterns_json)
              with ordinality as hit(entry, entry_position)
            left join lateral (
              select item.entry ->> 'text' as item_text
              from pg_catalog.jsonb_array_elements(brief_row.brief_json -> 'antiPatterns') as item(entry)
              where item.entry ->> 'sourceKey' = hit.entry ->> 'key'
              limit 1) as brief_item on true
          ), '[]'::pg_catalog.jsonb)
          else coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'key', item_row.stable_key,
                'text', pg_catalog.left(item_row.display_text, 1000),
                'quotes', case when pg_catalog.jsonb_typeof(hit.entry -> 'evidence') = 'string'
                  then pg_catalog.jsonb_build_array(hit.entry -> 'evidence')
                  else '[]'::pg_catalog.jsonb end)
              order by item_row.ordinal)
            from pg_catalog.jsonb_array_elements(judgement_row.anti_patterns_json) as hit(entry)
            join app.role_brain_items as item_row
              on item_row.role_brain_version_id = judgement_row.role_brain_version_id
              and item_row.stable_key = hit.entry ->> 'stableKey'
          ), '[]'::pg_catalog.jsonb) end,
        'seniority', pg_catalog.jsonb_build_object(
          'level', judgement_row.seniority_level,
          'fit', judgement_row.seniority_fit,
          'band', case
            when judgement_row.seniority_fit is null then null
            when judgement_row.fit_schema_version is not null
              then nullif(brief_row.brief_json #> '{seniority,band}', 'null'::pg_catalog.jsonb)
            else version_row.seniority_band_json end),
        'stillToCheck', judgement_row.still_to_check,
        'fitRank', judgement_row.fit_rank,
        'foundBy', case
          when result_row.persona_search_id is not null then pg_catalog.jsonb_build_object(
            'kind', 'role_persona',
            'personaId', persona_version_row.persona_id,
            'personaVersionId', persona_version_row.id,
            'personaLabel', persona_version_row.label,
            'scope', persona_search_row.scope,
            'company', case when persona_search_row.scope = 'company' then
              pg_catalog.jsonb_build_object(
                'targetCompanyId', target_row.id,
                'name', target_row.name,
                'domain', target_row.domain) end)
          else pg_catalog.jsonb_build_object(
            'kind', 'company_search',
            'searchId', search_row.id,
            'personaVersionId', search_row.persona_version_id,
            'company', pg_catalog.jsonb_build_object(
              'targetCompanyId', target_row.id,
              'name', target_row.name,
              'domain', target_row.domain,
              'sourceGroup', target_row.source_group)) end,
        'employer', case
          when employer_row.employer_name is null and employer_row.provider_company_id is null
            then null
          else pg_catalog.jsonb_build_object(
            'name', employer_row.employer_name,
            'market', case when market_row.id is null then null else
              pg_catalog.jsonb_build_object(
                'marketCompanyId', market_row.id,
                'trackingStatus', market_row.tracking_status,
                'score', private.market_signal_score_json(
                  market_row.openness_score, market_row.openness_scored_on, market_day_value))
              || private.market_company_live_signals_json(market_row.id, 5) end) end,
        'willingness', case when not willingness_enabled_value then null else coalesce((
            select read_entry.entry
            from pg_catalog.jsonb_array_elements(reads_value) as read_entry(entry)
            where read_entry.entry ->> 'resultId' = result_row.id::text
            limit 1),
          pg_catalog.jsonb_build_object(
            'resultId', result_row.id,
            'status', null,
            'score', null,
            'band', null,
            'factors', '[]'::pg_catalog.jsonb,
            'summary', null,
            'signalsAsOf', null,
            'notAvailableReason', 'not_read')) end
      ) as item
    from pg_catalog.jsonb_to_recordset(page_rows_value) as page_row (
      "resultId" uuid, "judgementId" uuid, "position" bigint, "groupRank" smallint)
    join app.autonomous_sourcing_results as result_row
      on result_row.id = page_row."resultId" and result_row.role_id = p_role_id
    join app.autonomous_sourcing_judgements as judgement_row
      on judgement_row.id = page_row."judgementId"
    join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = judgement_row.cycle_id
    join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = result_row.profile_snapshot_id
    left join app.autonomous_sourcing_briefs as brief_row on brief_row.id = judgement_row.brief_id
    left join app.role_brain_versions as version_row
      on version_row.id = judgement_row.role_brain_version_id
    left join app.autonomous_sourcing_persona_searches as persona_search_row
      on persona_search_row.id = result_row.persona_search_id
    left join app.autonomous_sourcing_role_persona_versions as persona_version_row
      on persona_version_row.id = result_row.role_persona_version_id
    left join app.autonomous_sourcing_searches as search_row on search_row.id = result_row.search_id
    left join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = result_row.target_company_id
    left join lateral private.autonomous_sourcing_profile_current_employer(snapshot_row.profile_json)
      as employer_row on true
    left join app.market_companies as market_row
      on market_row.exa_company_id = employer_row.provider_company_id
  ) as card;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'decisionId', current_row.id,
      'resultId', current_row.result_id,
      'decision', current_row.decision,
      'quickPicks', pg_catalog.to_jsonb(current_row.quick_picks),
      'note', current_row.note,
      'decidedAt', current_row.decided_at,
      'fullName', snapshot_row.full_name,
      'candidacyId', current_row.candidacy_id,
      'rejectSample', current_row.reject_sample,
      'canUndo', can_undo.value,
      'undoUntil', case when can_undo.value
        then current_row.decided_at + undo_hours_value * interval '1 hour' end)
    order by current_row.decided_at desc, current_row.id desc), '[]'::pg_catalog.jsonb)
  into decided_value
  from (
    select decision_row.*
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.role_id = p_role_id
      and decision_row.decided_by_member_id = p_actor_member_id
      and private.autonomous_sourcing_review_decision_is_answer(decision_row.decision)
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id)
    order by decision_row.decided_at desc, decision_row.id desc
    limit 20
  ) as current_row
  join app.autonomous_sourcing_results as result_row on result_row.id = current_row.result_id
  join app.person_profile_snapshots as snapshot_row on snapshot_row.id = result_row.profile_snapshot_id
  cross join lateral (
    select private.autonomous_sourcing_review_decision_undo_refusal(
      current_row.id, p_actor_member_id, now_value) is null as value
  ) as can_undo;

  summary_value := pg_catalog.jsonb_build_object(
    'totalCount', total_value,
    'strongCount', strong_value,
    'maybeCount', maybe_value,
    'secondLookCount', second_look_value,
    'suppressedCount', suppressed_value,
    'inPipelineCount', in_pipeline_value,
    'droppedSince', case when p_dropped_since is null then null else
      pg_catalog.jsonb_build_object(
        'since', p_dropped_since,
        'suppressedCount', dropped_suppressed_value,
        'inPipelineCount', dropped_in_pipeline_value) end,
    'readAt', now_value,
    'appliedSort', applied_sort_value,
    'willingnessEnabled', willingness_enabled_value,
    'pageSize', p_page_size,
    'pageOffset', p_page_offset);

  return query select 'loaded'::text, summary_value, cards_value, decided_value;
end
$function$;

-- ---------------------------------------------------------------------------
-- 3. Comments
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_review_queue_employer_excluded(uuid, uuid, jsonb) is
  'PRO-795. True when a waiting person is behind an exclusion now: the target company a rule of the Role covers, a current employer the client or a rule of the Role blocks (matched as the persona search matches it at storage), or an employer above the client''s stage. The review queue leaves such a person out and does not count them. Helper, granted to no runtime role.';
comment on function private.autonomous_sourcing_role_review_queue_entries(uuid) is
  'PRO-795. The results of a Role the review queue can hold: reviewable (queued, or hidden and drawn into the reject sample) with a newest judged judgement and an unredacted profile, whose chain of decisions does not end in an approval or a rejection, and who is not behind an exclusion. Each has its group (1 strong, 2 maybe, 3 drawn rejection), the fit rank, the judgement time and whether the person is listed, suppressed or in the pipeline now (the candidacy the result''s own undone approval closed does not count) with the time that hold began. Helper, granted to no runtime role.';
comment on function private.load_autonomous_sourcing_role_review_queue(uuid, uuid, uuid, text, integer, integer, timestamp with time zone) is
  'PRO-795. Active-Member read of the review queue of a Role in the persona mode, for the Client Placement Lead only. Strong cards first, then maybe cards, then the drawn rejections (second looks); inside a group by fit rank then oldest judgement, or with sort willingness by the willingness score first, which orders inside a group and never moves a card across one or hides one. The sort is applied as fit while the current policy switches the willingness read off. One page (size 1 to 50, offset 0 to 10000) of cards, each with the judgement id, the willingness read id and its position in the whole list, the profile history, the verdict, reason and confidence, every must-have and nice-to-have with its reading and quotes, the anti-patterns, seniority, what is still to check, the persona that found the person by label and its search scope, the employer''s market signals, the willingness read or why there is none, and whether the judgement read an earlier brief than the Role''s newest persona round. Also the counts of the whole list, how many waiting people were held back since p_dropped_since (the readAt of the previous read) and this Member''s newest 20 current decisions with whether each can still be undone and until when. A person who is suppressed, in the pipeline, behind an exclusion or above the client''s stage, or whose profile is redacted, is left out. Reads live and writes nothing. Outcomes: loaded, actor_forbidden, invalid_request, role_not_found, not_role_personas. Web only.';

-- ---------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.autonomous_sourcing_review_queue_employer_excluded(uuid, uuid, jsonb),
  private.autonomous_sourcing_role_review_queue_entries(uuid),
  private.load_autonomous_sourcing_role_review_queue(uuid, uuid, uuid, text, integer, integer, timestamp with time zone)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.load_autonomous_sourcing_role_review_queue(uuid, uuid, uuid, text, integer, integer, timestamp with time zone)
to provena_web;

-- ---------------------------------------------------------------------------
-- 5. Post-check
-- ---------------------------------------------------------------------------

do $check$
declare
  function_signature text;
  role_name text;
begin
  foreach function_signature in array array[
    'private.autonomous_sourcing_review_queue_employer_excluded(uuid,uuid,jsonb)',
    'private.autonomous_sourcing_role_review_queue_entries(uuid)',
    'private.load_autonomous_sourcing_role_review_queue(uuid,uuid,uuid,text,integer,integer,timestamp with time zone)'
  ] loop
    if pg_catalog.to_regprocedure(function_signature) is null then
      raise exception 'The role review queue did not create %.', function_signature;
    end if;
    if not exists (
      select 1 from pg_catalog.pg_proc as proc_row
      where proc_row.oid = pg_catalog.to_regprocedure(function_signature)
        and proc_row.provolatile = 's' and proc_row.prosecdef
        and proc_row.proconfig = array['search_path=""']::text[]
    ) then
      raise exception 'The role review queue function % is not stable, security definer and pinned.',
        function_signature;
    end if;
    foreach role_name in array array['provena_web', 'provena_worker', 'provena_backup',
      'provena_release_operator', 'anon', 'authenticated', 'service_role', 'authenticator',
      'supabase_auth_admin', 'public'] loop
      if pg_catalog.has_function_privilege(role_name, function_signature, 'EXECUTE')
        is distinct from (role_name = 'provena_web'
          and function_signature like 'private.load_autonomous_sourcing_role_review_queue(%') then
        raise exception 'The role review queue function % has the wrong grant for %.',
          function_signature, role_name;
      end if;
    end loop;
  end loop;
end
$check$;

-- The door is a web read nothing calls yet and it adds no table or column, so a build that does
-- not know it is unaffected: the ledger floor and every runtime minimum stay where they were.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261130123050', '20261130074140', null);

reset search_path;
reset role;

commit;
