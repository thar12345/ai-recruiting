begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- A sequence can be written, versioned and reloaded
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-8/10/28/32. `app.campaign_versions` and `app.campaign_steps` have
-- existed since the V1 baseline and have never been written by a product
-- command, so this is the migration that decides what a stored sequence is.
--
-- Three things change and they belong together, because each one alone leaves
-- a sequence that can be saved and not sent, or sent and not reviewed:
--
--   * a version records where it came from -- drafted, edited or restored --
--     the exact content it holds, and the Brains and job description it was
--     written against, so "this copy was written against Role Brain v2" stays
--     answerable for a version a human last touched;
--   * a step carries a subject only if it is the first, because the follow-ups
--     reply on its thread, and its body is bounded and free of markup outside
--     the five tags the sanitiser keeps;
--   * a version holds two or three steps, the first on day zero, offsets
--     strictly increasing to at most day fourteen, and `position` ranked by
--     day offset rather than set beside it.
--
-- The last group cannot be row-level checks: each one is a statement about a
-- version's whole step set. They are a deferrable initially deferred
-- constraint trigger, following `private.assert_domain_inbox_limit`, so the
-- invariant holds against any writer rather than only against a command that
-- remembers to check.
--
-- The trust boundary is stated once here. PostgreSQL has no HTML parser, so
-- the database is the authority on sequence shape -- counts, days, ordering,
-- subject presence, lengths, tag names -- and the sanitiser in
-- `packages/domain/src/campaign-copy` is the authority on markup: attributes,
-- schemes, nesting, entities, what is stripped. The markup check below is a
-- backstop that catches a bypassed sanitiser without pretending to replace it.
--
-- A version with no steps stays legal. `setup_role_sending` created one until
-- 20260904080000 and `app.campaign_versions` is immutable, so those rows
-- cannot be removed; they mean "no sequence written yet", which is a state and
-- not a fault. That is why the shape trigger hangs off `app.campaign_steps`
-- and not off the version.

-- ---------------------------------------------------------------------------
-- A version records its origin, its content and what it was written against
-- ---------------------------------------------------------------------------

-- Every column arrives with a default so the empty version-1 rows earlier
-- environments carry are filled without an update: `app.campaign_versions` is
-- immutable by trigger, so a backfill statement would be refused. The defaults
-- are then dropped, because a writer must state where a version came from
-- rather than inherit an assumption.
alter table app.campaign_versions
  add column origin text not null default 'cpl_edited',
  add column restored_from_version_id uuid,
  add column content_hash text not null default pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to('', 'UTF8')), 'hex'
  ),
  add column role_brain_version_id uuid,
  add column company_brain_version_id uuid,
  add column job_description_version_id uuid;

alter table app.campaign_versions
  alter column origin drop default,
  alter column content_hash drop default;

alter table app.campaign_versions
  add constraint campaign_versions_origin_check check (
    origin in ('agent_drafted', 'cpl_edited', 'restored')
  ),
  add constraint campaign_versions_restored_from_check check (
    (origin = 'restored') = (restored_from_version_id is not null)
  ),
  add constraint campaign_versions_content_hash_check check (
    content_hash ~ '^[0-9a-f]{64}$'
  ),
  add constraint campaign_versions_restored_from_fkey
    foreign key (restored_from_version_id, campaign_id)
    references app.campaign_versions (id, campaign_id) on delete restrict,
  add constraint campaign_versions_role_brain_version_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  add constraint campaign_versions_company_brain_version_fkey
    foreign key (company_brain_version_id)
    references app.company_brain_versions (id) on delete restrict,
  add constraint campaign_versions_job_description_version_fkey
    foreign key (job_description_version_id)
    references app.job_description_versions (id) on delete restrict;

comment on column app.campaign_versions.origin is
  'Who wrote this version: the drafting agent, a CPL, or a restore of an earlier one.';

comment on column app.campaign_versions.restored_from_version_id is
  'The version this one copies. Restoring appends rather than rewinding, so the lineage stays readable.';

comment on column app.campaign_versions.content_hash is
  'sha256 of the normalised sequence content. A save whose hash matches the current version writes nothing and leaves the client-review pointer intact.';

comment on column app.campaign_versions.role_brain_version_id is
  'The Role Brain this copy was written against. Copied forward on a CPL edit, so provenance survives a human touching agent-drafted words.';

comment on column app.campaign_versions.company_brain_version_id is
  'The Company Brain this copy was written against.';

comment on column app.campaign_versions.job_description_version_id is
  'The job description this copy was written against.';

-- ---------------------------------------------------------------------------
-- Exactly the first step carries a subject
-- ---------------------------------------------------------------------------

-- Widening a `not null` on a table with no rows. PRD V1-OUT-32: only the first
-- email carries a subject, because steps two and three reply on its thread and
-- a second subject would start a second conversation.
alter table app.campaign_steps
  alter column subject_template drop not null;

alter table app.campaign_steps
  add constraint campaign_steps_subject_check check (
    (position = 1
      and subject_template is not null
      and pg_catalog.btrim(subject_template) <> ''
      and pg_catalog.length(subject_template) <= 200)
    or (position > 1 and subject_template is null)
  ),
  add constraint campaign_steps_body_length_check check (
    pg_catalog.length(body_template) <= 10000
  ),
  -- The coarse markup backstop. PostgreSQL's advanced regular expressions
  -- support a negative lookahead, so this refuses any `<` that does not open
  -- one of the five allowed tag names without parsing HTML. The sanitiser
  -- escapes a literal `<` in a body to `&lt;`, so nothing legitimate is caught.
  add constraint campaign_steps_body_markup_check check (
    body_template !~ '<(?!/?(?:p|br|a|ul|li)(?:[ >/]|$))'
  );

-- PRD V1-OUT-8: the breakup is the last step, and being last is a fact about
-- the sequence rather than a flag a writer can contradict. The column was
-- never written.
alter table app.campaign_steps
  drop column is_breakup;

comment on column app.campaign_steps.subject_template is
  'The subject of the first email, and null on every follow-up: they reply on its thread.';

comment on constraint campaign_steps_body_markup_check on app.campaign_steps is
  'A backstop against a bypassed sanitiser, not a replacement for it: it refuses a tag name outside the five and says nothing about attributes, schemes or nesting.';

-- ---------------------------------------------------------------------------
-- Two or three steps, day zero first, strictly increasing, at most day fourteen
-- ---------------------------------------------------------------------------

-- These are statements about a version's whole step set, so they cannot be row
-- checks. A deferrable initially deferred constraint trigger sees the finished
-- set at commit, which is what lets a command write three steps in one
-- statement and still be refused if the set they form is not a sequence.
--
-- `position` is asserted to equal the rank by day offset rather than trusted:
-- a CPL who moves the third email to day one has changed which email goes out
-- second, and two columns that can disagree about the order are two columns
-- that eventually will.
create function private.assert_campaign_version_sequence_shape()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  step_count integer;
  first_day smallint;
  last_day smallint;
  misplaced integer;
begin
  select
    pg_catalog.count(*)::integer,
    pg_catalog.min(ranked.day_offset)::smallint,
    pg_catalog.max(ranked.day_offset)::smallint,
    pg_catalog.count(*) filter (where ranked.position <> ranked.rank)::integer
  into step_count, first_day, last_day, misplaced
  from (
    select
      step_row.position,
      step_row.day_offset,
      pg_catalog.row_number() over (
        order by step_row.day_offset
      )::smallint as rank
    from app.campaign_steps as step_row
    where step_row.campaign_version_id = new.campaign_version_id
  ) as ranked;

  if step_count < 2 or step_count > 3 then
    raise exception
      'campaign version % holds % steps; a sequence is two or three',
      new.campaign_version_id, step_count
      using errcode = 'check_violation';
  end if;

  if first_day <> 0 then
    raise exception
      'campaign version % starts on day %; the first step goes out on day 0',
      new.campaign_version_id, first_day
      using errcode = 'check_violation';
  end if;

  if last_day > 14 then
    raise exception
      'campaign version % ends on day %; the last step goes out by day 14',
      new.campaign_version_id, last_day
      using errcode = 'check_violation';
  end if;

  if misplaced > 0 then
    raise exception
      'campaign version % numbers a step against a different day order',
      new.campaign_version_id
      using errcode = 'check_violation';
  end if;

  return null;
end
$function$;

create constraint trigger campaign_steps_sequence_shape_check
  after insert on app.campaign_steps
  deferrable initially deferred
  for each row
  execute function private.assert_campaign_version_sequence_shape();

comment on trigger campaign_steps_sequence_shape_check on app.campaign_steps is
  'Two or three steps, the first on day 0, offsets strictly increasing to at most day 14, and position ranked by day offset. Deferred so a whole sequence is written in one statement and judged as a set.';

-- ---------------------------------------------------------------------------
-- The string a save compares against
-- ---------------------------------------------------------------------------

-- The ordered day offset, subject and sanitised body, and nothing else: a save
-- that only reordered the array, or that re-ran the sanitiser over an
-- unchanged body, must not append a version and must not clear a client's
-- review tick. The unit and record separators cannot appear in a sanitised
-- body, so no step can spell a field or step boundary.
--
-- This mirrors `normalizeCampaignSequenceContent` in `@provena/domain`, but the
-- database is the one that computes and compares: only one implementation ever
-- decides whether anything changed.
create function private.campaign_sequence_content_hash(p_steps jsonb)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        coalesce(
          (
            -- Concatenated rather than `concat_ws`, which drops a null
            -- argument and would silently shift the fields of a step that has
            -- no subject into the wrong places.
            select pg_catalog.string_agg(
              ((entry.value ->> 'dayOffset')::integer)::text
              || pg_catalog.chr(31)
              || coalesce(pg_catalog.btrim(entry.value ->> 'subject'), '')
              || pg_catalog.chr(31)
              || coalesce(entry.value ->> 'body', ''),
              pg_catalog.chr(30)
              order by (entry.value ->> 'dayOffset')::integer, entry.ordinality
            )
            from pg_catalog.jsonb_array_elements(p_steps)
              with ordinality as entry(value, ordinality)
          ),
          ''
        ),
        'UTF8'
      )
    ),
    'hex'
  )
$function$;

comment on function private.campaign_sequence_content_hash(jsonb) is
  'The sha256 a save compares against the current version to decide whether anything changed.';

-- ---------------------------------------------------------------------------
-- What makes a sequence sendable
-- ---------------------------------------------------------------------------

-- One definition of the launch gate's copy operand, because two copies of it
-- is how the gate came to disagree with itself in the first place: the screen
-- read the pointer and the database read the pointer, and neither read the
-- copy. `private.launch_campaign` and `private.load_role_outreach_summary`
-- both call this, so the card names the same unmet gate the command would.
--
-- Every clause counts rather than testing a row, so a blank or absent body or
-- subject shuts the gate instead of slipping through as unknown.
create function private.campaign_sequence_is_sendable(p_campaign_version_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (
    select 1
    from app.campaign_steps as step_row
    where step_row.campaign_version_id = p_campaign_version_id
    having pg_catalog.count(*) >= 2
      and pg_catalog.count(*) filter (
        where pg_catalog.btrim(step_row.body_template) <> ''
      ) = pg_catalog.count(*)
      and pg_catalog.count(*) filter (
        where step_row.position = 1
          and pg_catalog.btrim(coalesce(step_row.subject_template, '')) <> ''
      ) = 1
  )
$function$;

comment on function private.campaign_sequence_is_sendable(uuid) is
  'Whether a version holds the least that can be sent: two steps with a body each and a subject on the first.';

-- ---------------------------------------------------------------------------
-- Launch
-- ---------------------------------------------------------------------------

-- Otherwise as 20260904080000 left it; the copy gate is now the shared
-- function above rather than a second copy of its query.
create or replace function private.launch_campaign(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_campaign_id uuid,
  p_expected_lock_version bigint,
  p_correlation_id uuid
)
returns table (
  outcome text,
  unmet_gates text[],
  launched_campaign_status app.campaign_status,
  launched_lock_version bigint,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  projected_safe_to_send_at timestamptz,
  effective_daily_cap smallint,
  policy_minimum_warmup_hours integer,
  policy_minimum_health_score smallint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  campaign_record app.campaigns%rowtype;
  version_record app.campaign_versions%rowtype;
  inbox_record app.sending_inboxes%rowtype;
  policy_record record;
  gates text[] := array[]::text[];
  sendable_count integer := 0;
  resolved_cap smallint;
  safe_to_send timestamptz;
  previous_status app.campaign_status;
  published_members bigint;
  updated_lock_version bigint;
begin
  select policy_row.* into policy_record
  from private.current_sending_policy() as policy_row;

  if not exists (
    select 1 from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::text[], null::app.campaign_status,
      null::bigint, null::timestamptz, null::smallint, null::timestamptz, null::smallint,
      policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.id = p_campaign_id
  for update;

  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::text[], null::app.campaign_status,
      null::bigint, null::timestamptz, null::smallint, null::timestamptz, null::smallint,
      policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  previous_status := campaign_record.status;

  if p_expected_lock_version is not null
    and campaign_record.lock_version <> p_expected_lock_version
  then
    return query select 'conflict'::text, null::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  if previous_status in ('launched', 'paused') then
    return query select 'already_launched'::text, array[]::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  if previous_status = 'archived' then
    return query select 'campaign_archived'::text, null::text[], previous_status,
      campaign_record.lock_version, null::timestamptz, null::smallint, null::timestamptz,
      null::smallint, policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  select version_row.* into version_record
  from app.campaign_versions as version_row
  where version_row.id = campaign_record.current_version_id;

  -- The gate is the sequence, not the pointer at it.
  if not private.campaign_sequence_is_sendable(version_record.id) then
    gates := pg_catalog.array_append(gates, 'sequence_version');
  end if;

  -- How many of this Role's mailboxes can send today, and the one closest to
  -- ready for the refusal message.
  select pg_catalog.count(*)::integer into sendable_count
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where domain_row.role_id = campaign_record.role_id
    and inbox_row.retired_at is null
    and inbox_row.warmup_enabled
    and inbox_row.warmup_status not in ('paused', 'failed', 'retired')
    and private.inbox_warmup_is_ready(
      inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,
      policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score,
      pg_catalog.transaction_timestamp()
    );

  select inbox_row.* into inbox_record
  from app.sending_inboxes as inbox_row
  join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where domain_row.role_id = campaign_record.role_id
    and inbox_row.retired_at is null
  order by
    inbox_row.warmup_started_at desc nulls last,
    inbox_row.warmup_health_score desc nulls last,
    inbox_row.local_part collate pg_catalog."C"
  limit 1;

  if inbox_record.id is null then
    gates := pg_catalog.array_append(gates, 'sending_inbox');
  elsif sendable_count = 0 then
    safe_to_send := private.inbox_safe_to_send_at(
      inbox_record.warmup_started_at, policy_record.minimum_warmup_hours
    );

    if inbox_record.warmup_started_at is null then
      gates := pg_catalog.array_append(gates, 'warmup_not_started');
    elsif pg_catalog.transaction_timestamp() < safe_to_send then
      gates := pg_catalog.array_append(gates, 'warmup_time_floor');
    end if;

    if inbox_record.warmup_health_score is null then
      gates := pg_catalog.array_append(gates, 'warmup_health_unknown');
    elsif inbox_record.warmup_health_score < policy_record.minimum_health_score then
      gates := pg_catalog.array_append(gates, 'warmup_health');
    end if;

    if inbox_record.retired_at is not null
      or not inbox_record.warmup_enabled
      or inbox_record.warmup_status in ('paused', 'failed', 'retired')
    then
      gates := pg_catalog.array_append(gates, 'inbox_unusable');
    end if;
  else
    safe_to_send := private.inbox_safe_to_send_at(
      inbox_record.warmup_started_at, policy_record.minimum_warmup_hours
    );
  end if;

  -- Capacity is Provena's per-mailbox number times the mailboxes that can
  -- actually send today. A Role with nothing sendable has no capacity rather
  -- than a capacity of zero: zero would read as a measured throughput of none,
  -- and the difference matters to what the card tells the CPL.
  resolved_cap := case
    when sendable_count = 0 then null
    else (policy_record.inbox_daily_send_cap * sendable_count)::smallint
  end;

  if version_record.id is null
    or campaign_record.client_reviewed_version_id is null
    or campaign_record.client_reviewed_version_id <> version_record.id
  then
    gates := pg_catalog.array_append(gates, 'client_review');
  end if;

  select pg_catalog.count(*) into published_members
  from app.campaign_memberships as membership_row
  where membership_row.campaign_id = campaign_record.id;

  if published_members = 0 then
    gates := pg_catalog.array_append(gates, 'published_members');
  end if;

  if pg_catalog.array_length(gates, 1) is not null then
    return query select 'blocked'::text, gates, previous_status, campaign_record.lock_version,
      inbox_record.warmup_started_at, inbox_record.warmup_health_score, safe_to_send,
      resolved_cap, policy_record.minimum_warmup_hours, policy_record.minimum_health_score;
    return;
  end if;

  update app.campaigns as campaign_row
  set
    status = 'launched'::app.campaign_status,
    launched_version_id = version_record.id,
    launched_at = pg_catalog.transaction_timestamp(),
    lock_version = campaign_row.lock_version + 1
  where campaign_row.id = campaign_record.id
  returning campaign_row.lock_version into updated_lock_version;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'campaign.launched', 'campaign', campaign_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('status', previous_status),
    pg_catalog.jsonb_build_object(
      'status', 'launched',
      'publishedMembers', published_members,
      'sendableInboxes', sendable_count
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'launched'::text, array[]::text[], 'launched'::app.campaign_status,
    updated_lock_version, inbox_record.warmup_started_at, inbox_record.warmup_health_score,
    safe_to_send, resolved_cap, policy_record.minimum_warmup_hours,
    policy_record.minimum_health_score;
end
$function$;

-- ---------------------------------------------------------------------------
-- The Outreach tab's sending summary
-- ---------------------------------------------------------------------------

-- Otherwise as 20260904050000 left it. It gains the copy gate's operand so the
-- Launch card names the same unmet gate the launch command would, which it
-- could not do while the only fact it had was whether a version pointer
-- resolved.
drop function private.load_role_outreach_summary(uuid, uuid, uuid);

create function private.load_role_outreach_summary(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  role_id uuid,
  role_title text,
  company_id uuid,
  company_name text,
  company_slug text,
  hiring_manager_name text,
  hiring_manager_email text,
  sending_domain_id uuid,
  domain_name text,
  domain_status app.domain_status,
  domain_ordered_at timestamptz,
  domain_provisioning_started_at timestamptz,
  domain_failure_code text,
  campaign_id uuid,
  campaign_status app.campaign_status,
  campaign_lock_version bigint,
  current_version_id uuid,
  launched_version_id uuid,
  client_reviewed_version_id uuid,
  campaign_sequence_sendable boolean,
  published_member_count bigint,
  policy_minimum_warmup_hours integer,
  policy_minimum_health_score smallint,
  policy_inbox_daily_send_cap smallint
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    role_row.id,
    role_row.title,
    role_row.company_id,
    company_row.name,
    company_row.slug::text,
    role_row.hiring_manager_name,
    role_row.hiring_manager_email::text,
    domain_row.id,
    domain_row.domain_name::text,
    domain_row.status,
    domain_row.ordered_at,
    domain_row.provisioning_started_at,
    domain_row.failure_code,
    campaign_row.id,
    campaign_row.status,
    campaign_row.lock_version,
    campaign_row.current_version_id,
    campaign_row.launched_version_id,
    campaign_row.client_reviewed_version_id,
    private.campaign_sequence_is_sendable(campaign_row.current_version_id),
    coalesce(membership_count.total, 0),
    policy.minimum_warmup_hours,
    policy.minimum_health_score,
    policy.inbox_daily_send_cap
  from private.current_sending_policy() as policy
  left join app.roles as role_row
    on role_row.id = p_role_id
  left join app.companies as company_row
    on company_row.id = role_row.company_id
  left join app.campaigns as campaign_row
    on campaign_row.role_id = role_row.id
  -- A Role owns one domain, so this is a join rather than a pick.
  left join app.sending_domains as domain_row
    on domain_row.role_id = role_row.id
    and domain_row.retired_at is null
  left join lateral (
    select pg_catalog.count(*) as total
    from app.campaign_memberships as membership_row
    where membership_row.campaign_id = campaign_row.id
  ) as membership_count on true
  where exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  )
$function$;

-- ---------------------------------------------------------------------------
-- Reading a Role's sequence
-- ---------------------------------------------------------------------------

-- The sequence card's own loader. It is separate from the sending summary so a
-- sequence that cannot be read leaves the sending cards standing: the two
-- halves of the Outreach tab fail independently.
--
-- The steps come back as one ordered jsonb document rather than a row per
-- step, because a version with no steps is a legitimate state and a row-per-
-- step shape would have to fabricate a row to carry the campaign's own facts.
create function private.load_campaign_sequence(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  campaign_id uuid,
  campaign_status app.campaign_status,
  lock_version bigint,
  current_version_id uuid,
  launched_version_id uuid,
  launched_at timestamptz,
  client_reviewed_version_id uuid,
  client_reviewed_at timestamptz,
  client_reviewed_by_name text,
  role_brain_approved boolean,
  current_version_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  campaign_record app.campaigns%rowtype;
  reviewer_name text;
  brain_approved boolean;
  current_version jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid,
      null::timestamptz, null::uuid, null::timestamptz, null::text,
      null::boolean, null::jsonb;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.status <> 'archived'::app.role_status
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid,
      null::timestamptz, null::uuid, null::timestamptz, null::text,
      null::boolean, null::jsonb;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.latest_approved_version_id is not null
  );

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id;

  if campaign_record.id is null then
    return query select 'loaded'::text, null::uuid, null::app.campaign_status,
      null::bigint, null::uuid, null::uuid, null::timestamptz, null::uuid,
      null::timestamptz, null::text, brain_approved, null::jsonb;
    return;
  end if;

  select member_row.display_name into reviewer_name
  from app.members as member_row
  where member_row.id = campaign_record.client_reviewed_by_member_id;

  -- A version with no steps returns an empty `steps` array rather than no
  -- version: the pointer resolving and the copy existing are different facts,
  -- and the card has to be able to tell them apart.
  select pg_catalog.jsonb_build_object(
    'versionId', version_row.id,
    'versionNumber', version_row.version_number,
    'origin', version_row.origin,
    'createdAt', version_row.created_at,
    'authorName', author_row.display_name,
    'roleBrainVersionId', version_row.role_brain_version_id,
    'companyBrainVersionId', version_row.company_brain_version_id,
    'jobDescriptionVersionId', version_row.job_description_version_id,
    'steps', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'stepId', step_row.id,
          'position', step_row.position,
          'dayOffset', step_row.day_offset,
          'subject', step_row.subject_template,
          'body', step_row.body_template,
          'variables', step_row.template_variables_json
        ) order by step_row.position
      )
      from app.campaign_steps as step_row
      where step_row.campaign_version_id = version_row.id
    ), '[]'::jsonb)
  ) into current_version
  from app.campaign_versions as version_row
  join app.members as author_row
    on author_row.id = version_row.created_by_member_id
  where version_row.id = campaign_record.current_version_id
    and version_row.campaign_id = campaign_record.id;

  return query select 'loaded'::text, campaign_record.id, campaign_record.status,
    campaign_record.lock_version, campaign_record.current_version_id,
    campaign_record.launched_version_id, campaign_record.launched_at,
    campaign_record.client_reviewed_version_id,
    campaign_record.client_reviewed_at, reviewer_name, brain_approved,
    current_version;
end
$function$;

comment on function private.load_campaign_sequence(uuid, uuid, uuid) is
  'The Role Outreach tab''s sequence half, loaded independently of its sending half.';

-- ---------------------------------------------------------------------------
-- Saving a sequence
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-8/10/32 and V1-OUT-28. Every save appends an immutable version and
-- repoints the campaign at it, which is what clears the client-review tick
-- without a trigger anyone can forget: the reviewed pointer no longer equals
-- the current one, so the launch gate shuts.
--
-- Bodies arrive already sanitised. The command re-checks everything the
-- database can -- shape, days, ordering, subject presence, lengths -- and the
-- row constraints and the deferred shape trigger refuse the rest, so a
-- hand-crafted request reaching PostgreSQL directly is refused identically.
--
-- The approved Role Brain is re-checked here rather than left to the Outreach
-- tab's lock. That lock is a screen; this is the door. Approval fails closed.
--
-- Nothing here contacts a provider and nothing appends an outbox row: writing
-- copy is not an order.
create function private.save_campaign_sequence(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_current_version_id uuid,
  p_steps jsonb,
  p_origin text,
  p_restored_from_version_id uuid,
  p_provenance jsonb,
  p_idempotency_key text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  campaign_id uuid,
  version_id uuid,
  version_number integer,
  lock_version bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  campaign_record app.campaigns%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  step_count integer;
  content_hash text;
  request_hash text;
  new_campaign_id uuid;
  new_version_id uuid := pg_catalog.gen_random_uuid();
  new_version_number integer;
  updated_lock_version bigint;
  current_hash text;
  current_version_number integer;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  if p_idempotency_key is null
    or pg_catalog.btrim(p_idempotency_key) = ''
    or pg_catalog.length(p_idempotency_key) > 200
    or p_correlation_id is null
    or p_steps is null
    or pg_catalog.jsonb_typeof(p_steps) <> 'array'
    or p_origin is null
    or p_origin not in ('agent_drafted', 'cpl_edited', 'restored')
    or (p_origin = 'restored') <> (p_restored_from_version_id is not null)
    or (p_provenance is not null
      and pg_catalog.jsonb_typeof(p_provenance) <> 'object')
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select pg_catalog.count(*)::integer into step_count
  from pg_catalog.jsonb_array_elements(p_steps) as entry;

  if step_count < 2 or step_count > 3 then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- Every entry must be a whole day from zero to fourteen with a body, and a
  -- subject only where the derived first step is. Refusing here names the
  -- problem instead of raising a constraint violation the caller must decode;
  -- the constraints refuse the same things again and that refusal is the
  -- authority.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_steps) as entry
    where pg_catalog.jsonb_typeof(entry.value) <> 'object'
      or pg_catalog.jsonb_typeof(entry.value -> 'dayOffset') <> 'number'
      or (entry.value ->> 'dayOffset') !~ '^\d+$'
      or (entry.value ->> 'dayOffset')::integer > 14
      or coalesce(pg_catalog.btrim(entry.value ->> 'body'), '') = ''
      or pg_catalog.length(entry.value ->> 'body') > 10000
      or (entry.value ->> 'body') ~ '<(?!/?(?:p|br|a|ul|li)(?:[ >/]|$))'
      or (entry.value ? 'variables'
        and pg_catalog.jsonb_typeof(entry.value -> 'variables') <> 'array')
  ) then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- Distinct days, so the derived order is total and `position` has one
  -- answer; day zero present, so the sequence starts when the candidate is
  -- surfaced rather than three days later.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_steps) as entry
    group by (entry.value ->> 'dayOffset')::integer
    having pg_catalog.count(*) > 1
  ) or not exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_steps) as entry
    where (entry.value ->> 'dayOffset')::integer = 0
  ) then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- The subject belongs to the step that goes out first, which is the one on
  -- day zero however the caller ordered the array.
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_steps) as entry
    where case
      when (entry.value ->> 'dayOffset')::integer = 0 then
        coalesce(pg_catalog.btrim(entry.value ->> 'subject'), '') = ''
        or pg_catalog.length(pg_catalog.btrim(entry.value ->> 'subject')) > 200
      else
        entry.value ? 'subject'
          and pg_catalog.jsonb_typeof(entry.value -> 'subject') <> 'null'
    end
  ) then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.status <> 'archived'::app.role_status
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  -- PRD V1-OUT-27: nothing is written against a Brain nobody approved. The
  -- Outreach tab is locked until approval, but a lock is a screen and this is
  -- the door.
  if not exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.latest_approved_version_id is not null
  ) then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::integer, null::bigint;
    return;
  end if;

  content_hash := private.campaign_sequence_content_hash(p_steps);
  request_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(p_role_id::text || ':' || content_hash, 'UTF8')
    ),
    'hex'
  );

  -- A retry of a save that already landed answers with the version it wrote
  -- rather than being read as a second edit. The record is only written once
  -- the version is, further down, so a refusal never claims the key and leaves
  -- a corrected retry answering for a save that never happened.
  select existing_record.* into idempotency_record
  from app.idempotency_records as existing_record
  where existing_record.scope = 'campaign.save_sequence'
    and existing_record.idempotency_key = p_idempotency_key
  for update;

  if idempotency_record.id is not null then
    return query
    select
      'replayed'::text,
      (idempotency_record.response_json ->> 'campaignId')::uuid,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'versionNumber')::integer,
      (idempotency_record.response_json ->> 'lockVersion')::bigint;
    return;
  end if;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id
  for update;

  -- A campaign is opened by whichever comes first, writing copy or ordering a
  -- domain, because a CPL may reasonably draft the emails before the mailboxes
  -- exist. `campaigns_role_id_key` is what keeps that to one campaign.
  if campaign_record.id is null then
    if p_expected_current_version_id is not null
      or (p_expected_lock_version is not null and p_expected_lock_version <> 0)
    then
      return query select 'conflict'::text, null::uuid, null::uuid,
        null::integer, null::bigint;
      return;
    end if;

    new_campaign_id := pg_catalog.gen_random_uuid();
    insert into app.campaigns (
      id, company_id, role_id, status, created_by_member_id
    )
    values (
      new_campaign_id, role_record.company_id, p_role_id,
      'draft'::app.campaign_status, p_actor_member_id
    );

    select campaign_row.* into campaign_record
    from app.campaigns as campaign_row
    where campaign_row.id = new_campaign_id;
  else
    -- PRD V1-OUT-12: a launched campaign is sending, so its copy is settled
    -- until it is paused. An archived one is unreachable through the Role
    -- check above and refused here for the same reason: it is not being edited.
    if campaign_record.status in ('launched', 'archived') then
      return query select 'campaign_locked'::text, campaign_record.id, null::uuid,
        null::integer, campaign_record.lock_version;
      return;
    end if;

    if campaign_record.current_version_id
        is distinct from p_expected_current_version_id
      or (p_expected_lock_version is not null
        and campaign_record.lock_version <> p_expected_lock_version)
    then
      return query select 'conflict'::text, campaign_record.id, null::uuid,
        null::integer, campaign_record.lock_version;
      return;
    end if;
  end if;

  if p_restored_from_version_id is not null and not exists (
    select 1
    from app.campaign_versions as version_row
    where version_row.id = p_restored_from_version_id
      and version_row.campaign_id = campaign_record.id
  ) then
    return query select 'invalid_request'::text, campaign_record.id, null::uuid,
      null::integer, campaign_record.lock_version;
    return;
  end if;

  select version_row.content_hash, version_row.version_number
  into current_hash, current_version_number
  from app.campaign_versions as version_row
  where version_row.id = campaign_record.current_version_id;

  -- PRD V1-OUT-28: a save that changed nothing must not append a version,
  -- because appending one would move the current pointer away from the version
  -- a client signed off and shut the launch gate over a no-op.
  if current_hash = content_hash then
    return query select 'unchanged'::text, campaign_record.id,
      campaign_record.current_version_id, current_version_number,
      campaign_record.lock_version;
    return;
  end if;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into new_version_number
  from app.campaign_versions as version_row
  where version_row.campaign_id = campaign_record.id;

  insert into app.campaign_versions (
    id, campaign_id, company_id, version_number, parent_version_id,
    schema_version, created_by_member_id, origin, restored_from_version_id,
    content_hash, role_brain_version_id, company_brain_version_id,
    job_description_version_id
  )
  values (
    new_version_id,
    campaign_record.id,
    campaign_record.company_id,
    new_version_number,
    campaign_record.current_version_id,
    1,
    p_actor_member_id,
    p_origin,
    p_restored_from_version_id,
    content_hash,
    (p_provenance ->> 'roleBrainVersionId')::uuid,
    (p_provenance ->> 'companyBrainVersionId')::uuid,
    (p_provenance ->> 'jobDescriptionVersionId')::uuid
  );

  -- `position` is written as the rank by day offset, never as the caller gave
  -- it, and the deferred shape trigger checks that at commit.
  insert into app.campaign_steps (
    campaign_version_id, position, day_offset,
    subject_template, body_template, template_variables_json
  )
  select
    new_version_id,
    (pg_catalog.row_number() over (
      order by (entry.value ->> 'dayOffset')::integer
    ))::smallint,
    ((entry.value ->> 'dayOffset')::integer)::smallint,
    case
      when (entry.value ->> 'dayOffset')::integer = 0
        then pg_catalog.btrim(entry.value ->> 'subject')
      else null
    end,
    entry.value ->> 'body',
    coalesce(entry.value -> 'variables', '[]'::jsonb)
  from pg_catalog.jsonb_array_elements(p_steps) as entry;

  update app.campaigns as campaign_row
  set
    current_version_id = new_version_id,
    lock_version = campaign_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where campaign_row.id = campaign_record.id
  returning campaign_row.lock_version into updated_lock_version;

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  )
  values (
    'campaign.save_sequence',
    p_idempotency_key,
    request_hash,
    'completed',
    'campaign_version',
    new_version_id,
    pg_catalog.jsonb_build_object(
      'campaignId', campaign_record.id,
      'versionNumber', new_version_number,
      'lockVersion', updated_lock_version
    ),
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + '30 days'::interval
  );

  -- The copy itself is client-confidential, so the audit records that a
  -- version exists and where it came from and never what it says.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'campaign.sequence_saved', 'campaign_version', new_version_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'currentVersionId', campaign_record.current_version_id
    ),
    pg_catalog.jsonb_build_object(
      'versionNumber', new_version_number,
      'origin', p_origin,
      'stepCount', step_count
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'saved'::text, campaign_record.id, new_version_id,
    new_version_number, updated_lock_version;
end
$function$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.assert_campaign_version_sequence_shape(),
  private.campaign_sequence_content_hash(jsonb),
  private.campaign_sequence_is_sendable(uuid),
  private.launch_campaign(uuid, uuid, uuid, bigint, uuid),
  private.load_campaign_sequence(uuid, uuid, uuid),
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.save_campaign_sequence(
    uuid, uuid, uuid, bigint, uuid, jsonb, text, uuid, jsonb, text, uuid
  )
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.launch_campaign(uuid, uuid, uuid, bigint, uuid),
  private.load_campaign_sequence(uuid, uuid, uuid),
  private.load_role_outreach_summary(uuid, uuid, uuid),
  private.save_campaign_sequence(
    uuid, uuid, uuid, bigint, uuid, jsonb, text, uuid, jsonb, text, uuid
  )
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904100000', '20260827114317', null);

reset search_path;
reset role;

commit;
