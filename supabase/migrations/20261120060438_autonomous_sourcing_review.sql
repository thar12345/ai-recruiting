begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-636. A Member reviews the Role's queue of judged results, strong ones
-- first, and approves or rejects each one. An approval opens the candidacy and
-- moves it to approved in one transaction, so an autonomous candidate is a
-- normal Ready pool candidate whose origin says how it arrived; the do-not-
-- contact list and the pipeline are checked at the moment of the decision.
-- A rejection opens no candidacy. A decision is never edited: a changed mind
-- from rejected to approved is a new decision that supersedes the old one.
-- Nothing here sends anything or writes a campaign, membership or outbox row.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_results') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_judgements') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_review_decisions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_companies') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_searches') is null
    or pg_catalog.to_regclass('app.candidacies') is null
    or pg_catalog.to_regclass('app.contact_safety_subjects') is null
    or pg_catalog.to_regclass('app.role_brain_items') is null
    or pg_catalog.to_regprocedure(
      'private.open_candidacy(uuid,uuid,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,timestamp with time zone,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure(
      'private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.person_contact_identifiers(uuid)') is null
    or pg_catalog.to_regprocedure('private.sourcing_approval_origin_complete(uuid)') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.candidacies'::pg_catalog.regclass
        and constraint_row.conname = 'candidacies_id_role_person_key')
    or not exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
        and constraint_row.conname = 'autonomous_sourcing_results_status_check')
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
        and attribute_row.attname in ('model_verdict', 'profile_snapshot_id')
        and not attribute_row.attisdropped
      having pg_catalog.count(*) = 2) then
    raise exception 'An object the autonomous sourcing review relies on is missing.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute as attribute_row
    where attribute_row.attrelid = 'app.candidacies'::pg_catalog.regclass
      and attribute_row.attname = 'origin'
      and not attribute_row.attisdropped) then
    raise exception 'The candidacy origin column already exists.';
  end if;
  -- The decision table gains a NOT NULL judgement and stricter keys, and no door
  -- before this migration writes a decision. A result is judged before it can be
  -- reviewed, so the table is empty.
  if exists (select 1 from app.autonomous_sourcing_review_decisions) then
    raise exception 'Autonomous sourcing review decisions already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Candidacies: how the candidacy entered the pipeline
-- ---------------------------------------------------------------------------

-- The default fills every existing row and every insert that names its columns,
-- which is how private.open_candidacy and the fixtures write.
alter table app.candidacies
  add column origin text not null default 'sourcing',
  add constraint candidacies_origin_check check (
    origin in ('sourcing', 'autonomous_sourcing'));

comment on column app.candidacies.origin is
  'PRO-636. How the candidacy entered the pipeline. autonomous_sourcing is written only by private.approve_autonomous_sourcing_result, right after it opens the candidacy; every other path keeps the default sourcing. A candidacy of either origin is a normal Ready pool candidate.';

-- ---------------------------------------------------------------------------
-- 2. Results: when a Member first had the card in front of them, and the two
--    states a decision leaves
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_results
  add column shown_at timestamptz,
  drop constraint autonomous_sourcing_results_status_check,
  add constraint autonomous_sourcing_results_status_check check (
    status in ('awaiting_judgement', 'queued', 'hidden', 'not_judged', 'approved', 'rejected')),
  add constraint autonomous_sourcing_results_shown_check check (
    shown_at is null or status in ('queued', 'hidden', 'approved', 'rejected'));

comment on table app.autonomous_sourcing_results is
  'PRO-631, PRO-636. A person a search found for a Role, one row per Role and person, so nobody is shown twice. It links to the shared person and profile snapshot rather than copying them. status tracks the judge and then the review: awaiting_judgement, queued for review, hidden (judged no), not_judged after invalid judge output, and approved or rejected once a Member decided. Personal data lives only in the linked person and snapshot rows.';
comment on column app.autonomous_sourcing_results.shown_at is
  'PRO-636. The first time a Member had the card in front of them, set once by private.record_autonomous_sourcing_result_shown. Null until then. Together with the decision''s decided_at and dwell_ms it measures how long review takes.';

-- ---------------------------------------------------------------------------
-- 3. Judgements: a key a decision's foreign key can scope to one result
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_judgements
  add constraint autonomous_sourcing_judgements_id_result_key unique (id, result_id);

-- ---------------------------------------------------------------------------
-- 4. Decisions: the judgement shown, the time spent, and keys scoped to one
--    result and one person
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_review_decisions
  add column judgement_id uuid not null,
  add column dwell_ms integer,
  add constraint autonomous_sourcing_review_decisions_id_result_key unique (id, result_id),
  add constraint autonomous_sourcing_review_decisions_judgement_fkey
    foreign key (judgement_id, result_id)
    references app.autonomous_sourcing_judgements (id, result_id) on delete restrict,
  add constraint autonomous_sourcing_review_decisions_dwell_check check (
    dwell_ms is null or dwell_ms between 0 and 3600000),
  drop constraint autonomous_sourcing_review_decisions_supersedes_fkey,
  add constraint autonomous_sourcing_review_decisions_supersedes_fkey
    foreign key (supersedes_decision_id, result_id)
    references app.autonomous_sourcing_review_decisions (id, result_id) on delete restrict,
  drop constraint autonomous_sourcing_review_decisions_candidacy_fkey,
  add constraint autonomous_sourcing_review_decisions_candidacy_fkey
    foreign key (candidacy_id, role_id, person_id)
    references app.candidacies (id, role_id, person_id) on delete restrict,
  add constraint autonomous_sourcing_review_decisions_candidacy_check check (
    (decision = 'approved') = (candidacy_id is not null));

create unique index autonomous_sourcing_review_decisions_one_original_key
  on app.autonomous_sourcing_review_decisions (result_id)
  where supersedes_decision_id is null;
create index autonomous_sourcing_review_decisions_judgement_idx
  on app.autonomous_sourcing_review_decisions (judgement_id);

comment on table app.autonomous_sourcing_review_decisions is
  'PRO-631, PRO-636. A Member''s approve or reject of one result, with quick-pick reasons from the list for its side and an optional note. Append-only: a changed mind is a new row that supersedes the old one, a decision is superseded at most once, and a result has one original decision. An approval carries the candidacy it opened and a rejection carries none. A rejection needs a quick pick or a note. Immutable. The note is Member-typed free text and can name people.';
comment on column app.autonomous_sourcing_review_decisions.candidacy_id is
  'PRO-636. The candidacy the approval opened, of the same Role and person. Null exactly for a rejection.';
comment on column app.autonomous_sourcing_review_decisions.judgement_id is
  'PRO-636. The judgement of the same result the Member saw when deciding, so a later phase reads exactly what was shown.';
comment on column app.autonomous_sourcing_review_decisions.dwell_ms is
  'PRO-636. How long the card was in front of the Member before they decided, in milliseconds, as the browser measured it and clamped to one hour. Null when the browser sent none. It is a measure of effort, never a gate.';
comment on column app.autonomous_sourcing_review_decisions.supersedes_decision_id is
  'PRO-631, PRO-636. The earlier decision of the same result this one replaces. A decision is superseded at most once.';
comment on index app.autonomous_sourcing_review_decisions_one_original_key is
  'PRO-636. One original decision per result: a decision that supersedes another is the only kind a result can hold beside its first.';

-- ---------------------------------------------------------------------------
-- 5. Helpers, granted to no runtime role
-- ---------------------------------------------------------------------------

-- The quick picks one side of the review may carry. An approval can say what it
-- liked and a rejection why it declined; other needs a note on either side.
-- The two literals are compared with the domain lists by a parity test.
create function private.autonomous_sourcing_review_picks_valid(
  p_decision text,
  p_picks text[]
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  allowed constant text[] := case p_decision
    when 'approved' then pg_catalog.string_to_array(
      $autonomous_approve_picks$great_fit,strong_company,other$autonomous_approve_picks$, ',')
    when 'rejected' then pg_catalog.string_to_array(
      $autonomous_reject_picks$wrong_level,wrong_background,wrong_company_type,job_hopper,location,other$autonomous_reject_picks$, ',')
  end;
begin
  if p_picks is null or allowed is null then
    return false;
  end if;
  if pg_catalog.cardinality(p_picks) = 0 then
    return true;
  end if;
  if pg_catalog.array_ndims(p_picks) <> 1
    or pg_catalog.array_lower(p_picks, 1) <> 1
    or pg_catalog.array_position(p_picks, null::text) is not null then
    return false;
  end if;
  return p_picks <@ allowed
    and (select pg_catalog.count(distinct pick.code)
      from pg_catalog.unnest(p_picks) as pick(code)) = pg_catalog.cardinality(p_picks);
end
$function$;

-- The one place that says which results a Member can review: the judge queued
-- them. Every review door asks it, so the sample of judge rejections can widen
-- it in one place.
create function private.autonomous_sourcing_result_reviewable(p_status text)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_status = 'queued';
$function$;

alter table app.autonomous_sourcing_review_decisions
  add constraint autonomous_sourcing_review_decisions_picks_check check (
    private.autonomous_sourcing_review_picks_valid(decision, quick_picks));

-- ---------------------------------------------------------------------------
-- 6. Web read: one Role's review queue
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_review_queue(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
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
  role_record app.roles%rowtype;
  listed_summary jsonb;
  listed_cards jsonb;
  listed_decided jsonb;
  shown_limit constant integer := 50;
  decided_limit constant integer := 20;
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

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  -- The queue is read live: a person who is suppressed or in the pipeline now is
  -- left out and counted, a redacted profile is left out, and nothing is cached.
  with queued as (
    select
      result_row.id as result_id,
      result_row.person_id,
      result_row.search_id,
      result_row.target_company_id,
      result_row.shown_at,
      judgement_row.id as judgement_id,
      judgement_row.cycle_id as judgement_cycle_id,
      judgement_row.verdict,
      judgement_row.reason,
      judgement_row.must_have_readings_json,
      judgement_row.anti_patterns_json,
      judgement_row.role_brain_version_id,
      judgement_row.created_at as judged_at,
      snapshot_row.full_name,
      snapshot_row.current_headline,
      snapshot_row.current_title,
      snapshot_row.current_company_name,
      snapshot_row.profile_json,
      case
        when private.find_person_suppression(role_record.company_id, result_row.person_id)
          is not null then 'suppressed'
        when exists (
          select 1 from app.candidacies as candidacy_row
          where candidacy_row.role_id = p_role_id
            and candidacy_row.person_id = result_row.person_id
        ) then 'in_pipeline'
        else 'listed'
      end as visibility
    from app.autonomous_sourcing_results as result_row
    join lateral (
      select latest.*
      from app.autonomous_sourcing_judgements as latest
      where latest.result_id = result_row.id and latest.status = 'judged'
      order by latest.created_at desc, latest.id desc
      limit 1
    ) as judgement_row on true
    join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = result_row.profile_snapshot_id
      and snapshot_row.person_id = result_row.person_id
      and snapshot_row.profile_redacted_at is null
    where result_row.role_id = p_role_id
      and private.autonomous_sourcing_result_reviewable(result_row.status)
  ),
  ordered as (
    select queued.*,
      pg_catalog.row_number() over (
        order by (queued.verdict = 'strong') desc, queued.judged_at, queued.result_id
      ) as queue_position
    from queued
    where queued.visibility = 'listed'
  )
  select
    pg_catalog.jsonb_build_object(
      'waitingCount', (select pg_catalog.count(*) from ordered),
      'strongCount', (select pg_catalog.count(*) from ordered where ordered.verdict = 'strong'),
      'maybeCount', (select pg_catalog.count(*) from ordered where ordered.verdict = 'maybe'),
      'suppressedCount', (select pg_catalog.count(*) from queued where queued.visibility = 'suppressed'),
      'inPipelineCount', (select pg_catalog.count(*) from queued where queued.visibility = 'in_pipeline'),
      'truncated', (select pg_catalog.count(*) from ordered) > shown_limit),
    coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'resultId', card.result_id,
          'cycleNumber', cycle_row.cycle_number,
          'judgedAt', card.judged_at,
          'shownAt', card.shown_at,
          'verdict', card.verdict,
          'reason', card.reason,
          'person', pg_catalog.jsonb_build_object(
            'fullName', card.full_name,
            'headline', card.current_headline,
            'currentTitle', card.current_title,
            'currentCompanyName', card.current_company_name,
            'location', card.profile_json ->> 'location',
            'photoUrl', card.profile_json ->> 'photoUrl',
            'linkedinUrl', (
              select identifier_row.raw_value
              from app.person_identifiers as identifier_row
              where identifier_row.person_id = card.person_id
                and identifier_row.kind = 'linkedin_url'
              order by identifier_row.is_primary desc, identifier_row.last_seen_at desc,
                identifier_row.id
              limit 1)),
          'mustHaves', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'stableKey', item_row.stable_key,
                'text', pg_catalog.left(item_row.display_text, 1000),
                'reading', reading.entry ->> 'reading',
                'evidence', reading.entry -> 'evidence')
              order by item_row.ordinal)
            from pg_catalog.jsonb_array_elements(card.must_have_readings_json) as reading(entry)
            join app.role_brain_items as item_row
              on item_row.role_brain_version_id = card.role_brain_version_id
              and item_row.stable_key = reading.entry ->> 'stableKey'
          ), '[]'::jsonb),
          'antiPatterns', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'stableKey', item_row.stable_key,
                'text', pg_catalog.left(item_row.display_text, 1000),
                'evidence', hit.entry -> 'evidence')
              order by item_row.ordinal)
            from pg_catalog.jsonb_array_elements(card.anti_patterns_json) as hit(entry)
            join app.role_brain_items as item_row
              on item_row.role_brain_version_id = card.role_brain_version_id
              and item_row.stable_key = hit.entry ->> 'stableKey'
          ), '[]'::jsonb),
          'company', pg_catalog.jsonb_build_object(
            'targetCompanyId', target_row.id,
            'name', target_row.name,
            'domain', target_row.domain,
            'sourceGroup', target_row.source_group),
          'search', pg_catalog.jsonb_build_object(
            'searchId', search_row.id,
            'personaVersionId', search_row.persona_version_id))
        order by card.queue_position)
      from ordered as card
      join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = card.judgement_cycle_id
      join app.autonomous_sourcing_target_companies as target_row
        on target_row.id = card.target_company_id
      join app.autonomous_sourcing_searches as search_row on search_row.id = card.search_id
      where card.queue_position <= shown_limit
    ), '[]'::jsonb)
  into listed_summary, listed_cards;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'decisionId', current_row.id,
      'resultId', current_row.result_id,
      'decision', current_row.decision,
      'quickPicks', pg_catalog.to_jsonb(current_row.quick_picks),
      'note', current_row.note,
      'decidedAt', current_row.decided_at,
      'decidedByName', coalesce(member_row.display_name, member_row.email::text),
      'fullName', snapshot_row.full_name,
      'candidacyId', current_row.candidacy_id,
      'canApprove', current_row.decision = 'rejected'
        and result_row.status = 'rejected'
        and private.find_person_suppression(role_record.company_id, current_row.person_id) is null
        and not exists (
          select 1 from app.candidacies as candidacy_row
          where candidacy_row.role_id = p_role_id
            and candidacy_row.person_id = current_row.person_id))
    order by current_row.decided_at desc, current_row.id), '[]'::jsonb)
  into listed_decided
  from (
    select decision_row.*
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.role_id = p_role_id
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as successor_row
        where successor_row.supersedes_decision_id = decision_row.id)
    order by decision_row.decided_at desc, decision_row.id
    limit decided_limit
  ) as current_row
  join app.autonomous_sourcing_results as result_row on result_row.id = current_row.result_id
  join app.person_profile_snapshots as snapshot_row
    on snapshot_row.id = result_row.profile_snapshot_id
  join app.members as member_row on member_row.id = current_row.decided_by_member_id;

  return query select 'loaded'::text, listed_summary, listed_cards, listed_decided;
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Web read: the saved profile behind one card
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_result_profile(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_result_id uuid
)
returns table (
  outcome text,
  profile_schema_version integer,
  profile_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  result_record app.autonomous_sourcing_results%rowtype;
  snapshot_record app.person_profile_snapshots%rowtype;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::integer, null::jsonb;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  -- A result that is not reviewable or decided, such as a hidden one, is never
  -- read here.
  select result_row.* into result_record
  from app.autonomous_sourcing_results as result_row
  where result_row.id = p_result_id
    and result_row.role_id = p_role_id
    and (private.autonomous_sourcing_result_reviewable(result_row.status)
      or result_row.status in ('approved', 'rejected'));
  if role_record.id is null or result_record.id is null then
    return query select 'not_found'::text, null::integer, null::jsonb;
    return;
  end if;
  if private.find_person_suppression(role_record.company_id, result_record.person_id)
    is not null then
    return query select 'suppressed'::text, null::integer, null::jsonb;
    return;
  end if;

  select snapshot_row.* into snapshot_record
  from app.person_profile_snapshots as snapshot_row
  where snapshot_row.id = result_record.profile_snapshot_id
    and snapshot_row.person_id = result_record.person_id;
  if snapshot_record.id is null or snapshot_record.profile_redacted_at is not null then
    return query select 'profile_redacted'::text, null::integer, null::jsonb;
    return;
  end if;

  return query select 'loaded'::text, snapshot_record.profile_schema_version,
    snapshot_record.profile_json;
end
$function$;

-- ---------------------------------------------------------------------------
-- 8. Web command: the card is in front of a Member
-- ---------------------------------------------------------------------------

create function private.record_autonomous_sourcing_result_shown(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_result_id uuid
)
returns table (
  outcome text,
  shown_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  result_record app.autonomous_sourcing_results%rowtype;
  shown_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::timestamptz;
    return;
  end if;

  select result_row.* into result_record
  from app.autonomous_sourcing_results as result_row
  where result_row.id = p_result_id and result_row.role_id = p_role_id
  for no key update;
  if result_record.id is null then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  if result_record.shown_at is not null then
    return query select 'already_recorded'::text, result_record.shown_at;
    return;
  end if;
  if not private.autonomous_sourcing_result_reviewable(result_record.status) then
    return query select 'not_reviewable'::text, null::timestamptz;
    return;
  end if;

  -- The write is idempotent, so it keeps no audit row and no idempotency record.
  update app.autonomous_sourcing_results as result_row set shown_at = shown_time
  where result_row.id = result_record.id;
  return query select 'recorded'::text, shown_time;
end
$function$;

-- ---------------------------------------------------------------------------
-- 9. Web command: approve a result into the Ready pool
-- ---------------------------------------------------------------------------

create function private.approve_autonomous_sourcing_result(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_result_id uuid,
  p_expected_decision_id uuid,
  p_quick_picks text[],
  p_note text,
  p_dwell_ms integer,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  decision_id uuid,
  candidacy_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  result_record app.autonomous_sourcing_results%rowtype;
  judgement_record app.autonomous_sourcing_judgements%rowtype;
  current_record app.autonomous_sourcing_review_decisions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  open_record record;
  transition_record record;
  subject record;
  person_id_value uuid;
  new_subject_id uuid;
  new_subject_ids uuid[] := array[]::uuid[];
  request_scope text;
  request_hash text;
  note_value text;
  sorted_picks text[];
  new_decision_id uuid := pg_catalog.gen_random_uuid();
  decided_time timestamptz := pg_catalog.transaction_timestamp();
  violated_constraint text;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid, false;
    return;
  end if;

  if p_role_id is null or p_result_id is null or p_quick_picks is null
    or p_idempotency_key is null or p_correlation_id is null
    or (p_dwell_ms is not null and p_dwell_ms not between 0 and 3600000) then
    return query select 'invalid_request'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- Company, then Role, in the order the other Role doors lock them.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for share;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- A note of only whitespace is no note.
  note_value := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  if p_note is not null and pg_catalog.regexp_replace(
    pg_catalog.replace(pg_catalog.replace(p_note, pg_catalog.chr(133), ''), pg_catalog.chr(65279), ''),
    '[[:space:]   -     　]', '', 'g') = '' then
    note_value := null;
  end if;
  select coalesce(pg_catalog.array_agg(pick.code order by pick.code), array[]::text[])
  into sorted_picks
  from pg_catalog.unnest(p_quick_picks) as pick(code);

  request_scope := 'autonomous_sourcing.review:' || p_actor_member_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'approve_autonomous_sourcing_result',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'resultId', p_result_id,
      'expectedDecisionId', p_expected_decision_id,
      'quickPicks', pg_catalog.to_jsonb(sorted_picks),
      'note', note_value,
      'dwellMs', p_dwell_ms)::text,
    'UTF8'), 'sha256'), 'hex');

  -- A repeat of a finished request answers before any check of the state as it
  -- is now, so a retry reports what its first attempt did.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_review_decision' then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'candidacyId')::uuid, true;
    return;
  end if;

  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid, null::uuid, false;
    return;
  end if;

  if pg_catalog.char_length(p_note) > 2000 then
    return query select 'note_too_long'::text, null::uuid, null::uuid, false;
    return;
  end if;
  if not private.autonomous_sourcing_review_picks_valid('approved', p_quick_picks) then
    return query select 'reason_invalid'::text, null::uuid, null::uuid, false;
    return;
  end if;
  if 'other' = any (p_quick_picks) and note_value is null then
    return query select 'reason_required'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- The person is found without a lock, then locked before anything that
  -- depends on them, in the order the reviewed approval locks them: the person,
  -- then the company's contact safety subjects, then the result. A suppression
  -- locks the same subjects, so an approval and a new suppression serialize.
  select result_row.person_id into person_id_value
  from app.autonomous_sourcing_results as result_row
  where result_row.id = p_result_id and result_row.role_id = p_role_id;
  if person_id_value is null then
    return query select 'not_found'::text, null::uuid, null::uuid, false;
    return;
  end if;
  perform 1 from app.people as person_row where person_row.id = person_id_value
  for no key update;
  for subject in
    select 'person'::text as kind, person_id_value::text as key
    union
    select identifier.kind, identifier.normalized_value
    from private.person_contact_identifiers(person_id_value) as identifier
    order by kind, key
  loop
    new_subject_id := null;
    insert into app.contact_safety_subjects (company_id, subject_kind, subject_key)
    values (company_record.id, subject.kind, subject.key)
    on conflict (company_id, subject_kind, subject_key) do nothing
    returning id into new_subject_id;
    if new_subject_id is not null then
      new_subject_ids := pg_catalog.array_append(new_subject_ids, new_subject_id);
    end if;
    perform 1 from app.contact_safety_subjects as subject_row
    where subject_row.company_id = company_record.id
      and subject_row.subject_kind = subject.kind
      and subject_row.subject_key = subject.key
    for update;
  end loop;

  select result_row.* into result_record
  from app.autonomous_sourcing_results as result_row
  where result_row.id = p_result_id
  for update;
  if result_record.id is null
    or result_record.role_id is distinct from p_role_id
    or result_record.person_id is distinct from person_id_value then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'state_conflict'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- A concurrent request with the same key finished while this one waited.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_review_decision' then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'candidacyId')::uuid, true;
    return;
  end if;

  -- The current decision is the one no other decision supersedes.
  select decision_row.* into current_record
  from app.autonomous_sourcing_review_decisions as decision_row
  where decision_row.result_id = p_result_id
    and not exists (
      select 1 from app.autonomous_sourcing_review_decisions as successor_row
      where successor_row.supersedes_decision_id = decision_row.id)
  order by decision_row.decided_at desc, decision_row.id desc
  limit 1;
  if current_record.id is not null and current_record.decision = 'approved' then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'already_approved'::text, null::uuid, null::uuid, false;
    return;
  end if;
  if current_record.id is distinct from p_expected_decision_id then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'state_conflict'::text, null::uuid, null::uuid, false;
    return;
  end if;
  if not (case when current_record.id is null
      then private.autonomous_sourcing_result_reviewable(result_record.status)
      else result_record.status = 'rejected' end) then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'not_reviewable'::text, null::uuid, null::uuid, false;
    return;
  end if;

  select judgement_row.* into judgement_record
  from app.autonomous_sourcing_judgements as judgement_row
  where judgement_row.result_id = p_result_id and judgement_row.status = 'judged'
  order by judgement_row.created_at desc, judgement_row.id desc
  limit 1;
  if judgement_record.id is null then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'not_reviewable'::text, null::uuid, null::uuid, false;
    return;
  end if;

  if private.find_person_suppression(company_record.id, person_id_value) is not null then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'suppressed'::text, null::uuid, null::uuid, false;
    return;
  end if;
  if exists (
    select 1 from app.candidacies as candidacy_row
    where candidacy_row.role_id = p_role_id and candidacy_row.person_id = person_id_value
  ) then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'already_in_pipeline'::text, null::uuid, null::uuid, false;
    return;
  end if;

  -- A candidacy another transaction is inserting right now surfaces as a unique
  -- violation of the Role and person key, which is the same refusal.
  begin
    select * into open_record from private.open_candidacy(
      p_role_id, person_id_value, 'member'::app.actor_kind, p_actor_member_id,
      null, null, null, 'autonomous_sourcing_result', p_result_id, decided_time,
      p_correlation_id,
      pg_catalog.jsonb_build_object('schemaVersion', 1, 'resultId', p_result_id));
  exception when unique_violation then
    get stacked diagnostics violated_constraint = constraint_name;
    if violated_constraint is distinct from 'candidacies_role_person_key' then
      raise;
    end if;
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'already_in_pipeline'::text, null::uuid, null::uuid, false;
    return;
  end;
  if open_record.outcome = 'already_open' then
    delete from app.contact_safety_subjects as subject_row where subject_row.id = any (new_subject_ids);
    return query select 'already_in_pipeline'::text, null::uuid, null::uuid, false;
    return;
  end if;
  if open_record.outcome is distinct from 'opened' then
    raise exception using errcode = '40001', message = 'autonomous candidacy open failed';
  end if;

  update app.candidacies as candidacy_row set
    origin = 'autonomous_sourcing',
    current_profile_snapshot_id = judgement_record.profile_snapshot_id
  where candidacy_row.id = open_record.candidacy_id;

  insert into app.autonomous_sourcing_review_decisions (
    id, role_id, result_id, person_id, cycle_id, decision, quick_picks, note,
    judge_verdict, reject_sample, supersedes_decision_id, candidacy_id,
    decided_by_member_id, decided_at, judgement_id, dwell_ms
  ) values (
    new_decision_id, p_role_id, p_result_id, person_id_value, judgement_record.cycle_id,
    'approved', p_quick_picks, note_value, judgement_record.verdict,
    result_record.reject_sample, current_record.id, open_record.candidacy_id,
    p_actor_member_id, decided_time, judgement_record.id, p_dwell_ms);

  select * into transition_record from private.transition_candidate(
    open_record.candidacy_id, 'cpl_approved'::app.candidate_pipeline_state,
    'member'::app.actor_kind, p_actor_member_id, null, null, null,
    'autonomous_sourcing_review_decision', new_decision_id, null, 0, decided_time,
    p_correlation_id, null,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'resultId', p_result_id,
      'decisionId', new_decision_id,
      'judgementId', judgement_record.id,
      'profileSnapshotId', judgement_record.profile_snapshot_id));
  if transition_record.outcome is distinct from 'transitioned' then
    raise exception using errcode = '40001', message = 'autonomous approval transition failed';
  end if;

  update app.autonomous_sourcing_results as result_row set
    status = 'approved',
    lock_version = result_row.lock_version + 1,
    updated_at = decided_time
  where result_row.id = p_result_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.result_approved', 'autonomous_sourcing_result', p_result_id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'resultId', p_result_id,
      'decisionId', new_decision_id,
      'candidacyId', open_record.candidacy_id,
      'openEventId', open_record.state_event_id,
      'approveEventId', transition_record.state_event_id,
      'supersedesDecisionId', current_record.id,
      'quickPicks', pg_catalog.to_jsonb(p_quick_picks)),
    decided_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_review_decision', new_decision_id,
    pg_catalog.jsonb_build_object('candidacyId', open_record.candidacy_id),
    decided_time, decided_time, decided_time + interval '24 hours');

  return query select 'approved'::text, new_decision_id, open_record.candidacy_id, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- 10. Web command: reject a result
-- ---------------------------------------------------------------------------

create function private.reject_autonomous_sourcing_result(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_result_id uuid,
  p_quick_picks text[],
  p_note text,
  p_dwell_ms integer,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  decision_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  result_record app.autonomous_sourcing_results%rowtype;
  judgement_record app.autonomous_sourcing_judgements%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  note_value text;
  sorted_picks text[];
  new_decision_id uuid := pg_catalog.gen_random_uuid();
  decided_time timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::uuid, false;
    return;
  end if;

  if p_role_id is null or p_result_id is null or p_quick_picks is null
    or p_idempotency_key is null or p_correlation_id is null
    or (p_dwell_ms is not null and p_dwell_ms not between 0 and 3600000) then
    return query select 'invalid_request'::text, null::uuid, false;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for share;
  if role_record.id is null then
    return query select 'not_found'::text, null::uuid, false;
    return;
  end if;

  note_value := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  if p_note is not null and pg_catalog.regexp_replace(
    pg_catalog.replace(pg_catalog.replace(p_note, pg_catalog.chr(133), ''), pg_catalog.chr(65279), ''),
    '[[:space:]   -     　]', '', 'g') = '' then
    note_value := null;
  end if;
  select coalesce(pg_catalog.array_agg(pick.code order by pick.code), array[]::text[])
  into sorted_picks
  from pg_catalog.unnest(p_quick_picks) as pick(code);

  request_scope := 'autonomous_sourcing.review:' || p_actor_member_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'reject_autonomous_sourcing_result',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'resultId', p_result_id,
      'quickPicks', pg_catalog.to_jsonb(sorted_picks),
      'note', note_value,
      'dwellMs', p_dwell_ms)::text,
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
        is distinct from 'autonomous_sourcing_review_decision' then
      return query select 'idempotency_conflict'::text, null::uuid, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id, true;
    return;
  end if;

  if role_record.status is distinct from 'active'::app.role_status
    or role_record.archived_at is not null
    or company_record.status is distinct from 'active'::app.company_status
    or company_record.archived_at is not null then
    return query select 'role_inactive'::text, null::uuid, false;
    return;
  end if;

  if pg_catalog.char_length(p_note) > 2000 then
    return query select 'note_too_long'::text, null::uuid, false;
    return;
  end if;
  if not private.autonomous_sourcing_review_picks_valid('rejected', p_quick_picks) then
    return query select 'reason_invalid'::text, null::uuid, false;
    return;
  end if;
  if (pg_catalog.cardinality(p_quick_picks) = 0 and note_value is null)
    or ('other' = any (p_quick_picks) and note_value is null) then
    return query select 'reason_required'::text, null::uuid, false;
    return;
  end if;

  select result_row.* into result_record
  from app.autonomous_sourcing_results as result_row
  where result_row.id = p_result_id and result_row.role_id = p_role_id
  for update;
  if result_record.id is null then
    return query select 'not_found'::text, null::uuid, false;
    return;
  end if;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type
        is distinct from 'autonomous_sourcing_review_decision' then
      return query select 'idempotency_conflict'::text, null::uuid, false;
      return;
    end if;
    return query select 'replayed'::text, idempotency_record.resource_id, true;
    return;
  end if;

  -- A decided result has a current decision, whichever way it went: a rejection
  -- is final, and a rejected result can only be approved.
  if exists (
    select 1 from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = p_result_id
  ) then
    return query select 'already_decided'::text, null::uuid, false;
    return;
  end if;
  if not private.autonomous_sourcing_result_reviewable(result_record.status) then
    return query select 'not_reviewable'::text, null::uuid, false;
    return;
  end if;

  select judgement_row.* into judgement_record
  from app.autonomous_sourcing_judgements as judgement_row
  where judgement_row.result_id = p_result_id and judgement_row.status = 'judged'
  order by judgement_row.created_at desc, judgement_row.id desc
  limit 1;
  if judgement_record.id is null then
    return query select 'not_reviewable'::text, null::uuid, false;
    return;
  end if;

  insert into app.autonomous_sourcing_review_decisions (
    id, role_id, result_id, person_id, cycle_id, decision, quick_picks, note,
    judge_verdict, reject_sample, decided_by_member_id, decided_at, judgement_id, dwell_ms
  ) values (
    new_decision_id, p_role_id, p_result_id, result_record.person_id,
    judgement_record.cycle_id, 'rejected', p_quick_picks, note_value,
    judgement_record.verdict, result_record.reject_sample, p_actor_member_id,
    decided_time, judgement_record.id, p_dwell_ms);

  update app.autonomous_sourcing_results as result_row set
    status = 'rejected',
    lock_version = result_row.lock_version + 1,
    updated_at = decided_time
  where result_row.id = p_result_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, after_json, occurred_at
  ) values (
    'autonomous_sourcing.result_rejected', 'autonomous_sourcing_result', p_result_id,
    'member'::app.actor_kind, p_actor_member_id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'resultId', p_result_id,
      'decisionId', new_decision_id,
      'quickPicks', pg_catalog.to_jsonb(p_quick_picks)),
    decided_time);

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_review_decision', new_decision_id,
    pg_catalog.jsonb_build_object('decisionId', new_decision_id),
    decided_time, decided_time, decided_time + interval '24 hours');

  return query select 'rejected'::text, new_decision_id, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_review_picks_valid(text, text[]) is
  'PRO-636. True when the quick picks are a one-dimensional list of distinct codes from the list for the decision''s side: great_fit, strong_company and other for an approval, wrong_level, wrong_background, wrong_company_type, job_hopper, location and other for a rejection. An empty list is valid; whether a reason is required is the door''s rule. The decision table''s check calls it, and so do the approve and reject doors. A helper; granted to no runtime role.';
comment on function private.autonomous_sourcing_result_reviewable(text) is
  'PRO-636. True for a result status a Member can review: queued. Every review door asks it. A helper; granted to no runtime role.';
comment on function private.load_autonomous_sourcing_review_queue(uuid, uuid, uuid) is
  'PRO-636. Active-Member read of one Role''s review queue: up to 50 queued results, strong before maybe and then the oldest judgement first, each with the profile face the judge read, the final verdict and reason, a reading and the evidence for every must-have of the judgement''s pinned Role Brain version, the anti-patterns hit, the company whose search found the person and that search. A person who is suppressed or already in the pipeline, or whose profile is redacted, is left out; the first two are counted in the summary. Also the last 20 current decisions with whether a rejection can still be approved. Reads live and writes nothing. Outcomes: loaded, actor_forbidden, role_not_found. Web only.';
comment on function private.load_autonomous_sourcing_result_profile(uuid, uuid, uuid, uuid) is
  'PRO-636. Active-Member read of the saved profile behind one reviewable or decided result of a Role, from the result''s own snapshot. A hidden result, or one of another Role, is not_found; a suppressed person is suppressed; a redacted or missing snapshot is profile_redacted. Writes nothing. Outcomes: loaded, actor_forbidden, not_found, suppressed, profile_redacted. Web only.';
comment on function private.record_autonomous_sourcing_result_shown(uuid, uuid, uuid, uuid) is
  'PRO-636. Active-Member command, called by the browser when a card becomes the current one: sets the result''s shown_at once and never moves it, so a repeat is already_recorded with the first time. No audit row and no idempotency record, because the write is idempotent. Outcomes: recorded, already_recorded, actor_forbidden, not_found, not_reviewable. Web only.';
comment on function private.approve_autonomous_sourcing_result(uuid, uuid, uuid, uuid, uuid, text[], text, integer, uuid, uuid) is
  'PRO-636. Active-Member command that approves one queued result, or a rejected one that p_expected_decision_id names, into the Ready pool in one transaction. It locks the company, Role, person, the company''s contact safety subjects and the result, in the order the reviewed approval does, then rechecks the do-not-contact list and the pipeline: suppressed or already_in_pipeline refuses and leaves nothing behind. Otherwise it opens the candidacy, sets its origin to autonomous_sourcing and its profile snapshot, stores the decision with the judgement shown and the browser''s dwell time, moves the candidacy to cpl_approved from a source that is not a review action, marks the result approved, and writes one audit row without the note and a 24 hour idempotency record. It sends nothing and writes no outbox, campaign, membership, feedback or review action row. A repeat of a finished request replays; the same key for another request is idempotency_conflict. Closed outcomes: approved, replayed, actor_forbidden, invalid_request, idempotency_conflict, not_found, role_inactive, note_too_long, reason_invalid, reason_required, state_conflict, already_approved, not_reviewable, suppressed, already_in_pipeline. Web only.';
comment on function private.reject_autonomous_sourcing_result(uuid, uuid, uuid, uuid, text[], text, integer, uuid, uuid) is
  'PRO-636. Active-Member command that rejects one queued result: the decision needs a quick pick or a note, the result becomes rejected, and no candidacy is opened. One audit row without the note and a 24 hour idempotency record. A rejection is final until a Member approves it, which is a new decision. It writes no outbox, campaign, membership, feedback or review action row. Closed outcomes: rejected, replayed, actor_forbidden, invalid_request, idempotency_conflict, not_found, role_inactive, note_too_long, reason_invalid, reason_required, already_decided, not_reviewable. Web only.';

revoke all privileges on function
  private.autonomous_sourcing_review_picks_valid(text, text[]),
  private.autonomous_sourcing_result_reviewable(text),
  private.load_autonomous_sourcing_review_queue(uuid, uuid, uuid),
  private.load_autonomous_sourcing_result_profile(uuid, uuid, uuid, uuid),
  private.record_autonomous_sourcing_result_shown(uuid, uuid, uuid, uuid),
  private.approve_autonomous_sourcing_result(uuid, uuid, uuid, uuid, uuid, text[], text, integer, uuid, uuid),
  private.reject_autonomous_sourcing_result(uuid, uuid, uuid, uuid, text[], text, integer, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_autonomous_sourcing_review_queue(uuid, uuid, uuid),
  private.load_autonomous_sourcing_result_profile(uuid, uuid, uuid, uuid),
  private.record_autonomous_sourcing_result_shown(uuid, uuid, uuid, uuid),
  private.approve_autonomous_sourcing_result(uuid, uuid, uuid, uuid, uuid, text[], text, integer, uuid, uuid),
  private.reject_autonomous_sourcing_result(uuid, uuid, uuid, uuid, text[], text, integer, uuid, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_review_picks_valid(text,text[])') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_result_reviewable(text)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.reject_autonomous_sourcing_result(uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_review_decisions_one_original_key') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_review_decisions_judgement_idx') is null
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.candidacies'::pg_catalog.regclass
        and attribute_row.attname = 'origin' and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
        and attribute_row.attname = 'shown_at' and not attribute_row.attisdropped)
    or not exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
        and attribute_row.attname in ('judgement_id', 'dwell_ms')
        and not attribute_row.attisdropped
      having pg_catalog.count(*) = 2)
    or exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
          'candidacies_origin_check',
          'autonomous_sourcing_results_status_check',
          'autonomous_sourcing_results_shown_check',
          'autonomous_sourcing_judgements_id_result_key',
          'autonomous_sourcing_review_decisions_id_result_key',
          'autonomous_sourcing_review_decisions_judgement_fkey',
          'autonomous_sourcing_review_decisions_dwell_check',
          'autonomous_sourcing_review_decisions_supersedes_fkey',
          'autonomous_sourcing_review_decisions_candidacy_fkey',
          'autonomous_sourcing_review_decisions_candidacy_check',
          'autonomous_sourcing_review_decisions_picks_check')
        and not constraint_row.convalidated)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
          'candidacies_origin_check',
          'autonomous_sourcing_results_shown_check',
          'autonomous_sourcing_judgements_id_result_key',
          'autonomous_sourcing_review_decisions_id_result_key',
          'autonomous_sourcing_review_decisions_judgement_fkey',
          'autonomous_sourcing_review_decisions_dwell_check',
          'autonomous_sourcing_review_decisions_candidacy_check',
          'autonomous_sourcing_review_decisions_picks_check')) <> 8 then
    raise exception 'The autonomous sourcing review objects are incomplete.';
  end if;

  -- No runtime role may call a helper, and only the web runtime calls a door.
  if exists (
    select 1
    from (values
      ('private.autonomous_sourcing_review_picks_valid(text,text[])'),
      ('private.autonomous_sourcing_result_reviewable(text)')
    ) as helper(signature)
    cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, helper.signature, 'EXECUTE')
  ) then
    raise exception 'A review helper is callable by a runtime role.';
  end if;
  if exists (
    select 1
    from (values
      ('private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)'),
      ('private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)'),
      ('private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)'),
      ('private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)'),
      ('private.reject_autonomous_sourcing_result(uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)')
    ) as door(signature)
    cross join (values ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, door.signature, 'EXECUTE')
  ) then
    raise exception 'A review door is callable by a role other than the web runtime.';
  end if;
end
$check$;

-- Purely additive for every build already running: a defaulted candidacy column,
-- a nullable result column, a wider result status check, new checks over an empty
-- decision table and five doors no deployed build calls. Only the web build calls
-- the doors, and it reads the two new result statuses, so the head and the web
-- minimum move to this revision. No older build writes a decision or reads a
-- result status, so the worker minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261120060438', '20261117030958', null);

reset search_path;
reset role;

commit;
