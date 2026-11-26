begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-645. A small sample of the people the judge turned away is shown to the
-- Member beside the people it kept, so a good person it got wrong can be found
-- and the judge can be measured against a person's own call. When a cycle ends,
-- finalized or dead-lettered, the database draws the sample in the same
-- transaction: the first few of the cycle's "no" results in a fixed order, as
-- many as the cycle's policy version says. A drawn result keeps its hidden
-- status and carries reject_sample, which the decide doors already copy onto the
-- decision. The five review doors admit a drawn result through one predicate,
-- and a new web read lists it after the strong and maybe cards. The cycles that
-- ended before this migration are drawn at the end of it.

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_policy_versions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_results') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_judgements') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_review_decisions') is null
    or pg_catalog.to_regprocedure(
      'private.finalize_autonomous_sourcing_cycle(uuid,uuid,text)') is null
    or pg_catalog.to_regprocedure(
      'private.dead_letter_autonomous_sourcing_cycle(uuid)') is null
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
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_target_is_excluded(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_target_exclusions(uuid)') is null
    or pg_catalog.to_regprocedure('private.autonomous_sourcing_result_reviewable(text)') is null
    or (select pg_catalog.count(*)
      from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid in (
          'app.autonomous_sourcing_results'::pg_catalog.regclass,
          'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass)
        and attribute_row.attname = 'reject_sample'
        and not attribute_row.attisdropped) <> 2 then
    raise exception 'An object the autonomous sourcing reject sample relies on is missing.';
  end if;
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_result_reviewable(text,boolean)') is not null
    or pg_catalog.to_regprocedure(
      'private.draw_autonomous_sourcing_reject_sample(uuid,timestamp with time zone)') is not null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where not attribute_row.attisdropped
        and ((attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
            and attribute_row.attname in ('reject_sample_percent', 'reject_sample_max'))
          or (attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
            and attribute_row.attname = 'reject_sample_drawn_at'))) then
    raise exception 'The autonomous sourcing reject sample already exists.';
  end if;
  -- Nothing writes the marker before this migration, so a true one is not ours.
  if exists (
    select 1 from app.autonomous_sourcing_results as result_row
    where result_row.reject_sample
  ) then
    raise exception 'A result already carries the reject sample marker.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. How big the sample is, and where the draw is recorded
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no
-- row trigger, so version 1 reads 10 and 10 without an update and every insert
-- that lists its own columns keeps working.
alter table app.autonomous_sourcing_policy_versions
  add column reject_sample_percent smallint not null default 10,
  add column reject_sample_max smallint not null default 10,
  add constraint autonomous_sourcing_policy_versions_reject_sample_check check (
    reject_sample_percent between 0 and 100 and reject_sample_max between 0 and 50);

comment on column app.autonomous_sourcing_policy_versions.reject_sample_percent is
  'The share, in whole percent, of a cycle''s judge "no" results drawn into the reviewer sample. The count is rounded up, so one "no" in a cycle is still drawn at 10 percent.';
comment on column app.autonomous_sourcing_policy_versions.reject_sample_max is
  'The most "no" results one cycle draws into the reviewer sample, whatever the share says.';

alter table app.autonomous_sourcing_cycles
  add column reject_sample_drawn_at timestamptz,
  add constraint autonomous_sourcing_cycles_reject_sample_drawn_check check (
    reject_sample_drawn_at is null or status in ('completed', 'failed'));

comment on column app.autonomous_sourcing_cycles.reject_sample_drawn_at is
  'Set once, in the transaction that ends the cycle, when its reject sample was drawn, possibly with zero results. A cycle that failed before it judged anyone is not drawn by a live path and may keep this null.';

alter table app.autonomous_sourcing_results
  add constraint autonomous_sourcing_results_reject_sample_check check (
    not reject_sample or status in ('hidden', 'approved', 'rejected'));

comment on column app.autonomous_sourcing_results.reject_sample is
  'True when the judge said no and the result was drawn into the reviewer sample of judge rejections. Written only by private.draw_autonomous_sourcing_reject_sample when a cycle ends and never unset. A drawn result keeps its hidden status until a Member decides it. Phase 5 leaves these out of shown approval rates.';
comment on column app.autonomous_sourcing_review_decisions.reject_sample is
  'Copied from the result by the approve and reject doors, so a decision on a drawn judge rejection stays marked. Phase 5 leaves these out of shown approval rates.';

-- ---------------------------------------------------------------------------
-- 2. The draw
-- ---------------------------------------------------------------------------

-- Draws the sample of one ended cycle. The pool is the results the cycle itself
-- judged "no" that are still hidden and not yet drawn, so a result judged in an
-- earlier cycle belongs to that cycle only. The size is the policy share rounded
-- up, capped at the policy maximum, and the order is the md5 of the cycle and
-- result ids: the same cycle draws the same people however often it is read, and
-- nobody can steer who is drawn. Suppression, the pipeline, redaction and an
-- exclusion are applied when the sample is read, so the count here is the
-- judge's, not the Member's. The cycle marker makes the draw once-only: a second
-- call finds it set and does nothing. Returns how many results were drawn.
create function private.draw_autonomous_sourcing_reject_sample(
  p_cycle_id uuid,
  p_now timestamptz
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record record;
  share_percent smallint;
  share_maximum smallint;
  pool_count integer;
  drawn_count integer;
begin
  update app.autonomous_sourcing_cycles as cycle_row set
    reject_sample_drawn_at = p_now
  where cycle_row.id = p_cycle_id
    and cycle_row.reject_sample_drawn_at is null
    and cycle_row.status in ('completed', 'failed')
  returning cycle_row.role_id, cycle_row.cycle_number, cycle_row.policy_version_id
  into cycle_record;
  if cycle_record.role_id is null then
    return 0;
  end if;

  select policy_row.reject_sample_percent, policy_row.reject_sample_max
  into strict share_percent, share_maximum
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;

  -- Integer arithmetic for the rounded-up share: 5 gives 1, 100 gives 10.
  with pool as (
    select pooled.id,
      pg_catalog.md5(p_cycle_id::text || ':' || pooled.id::text) as draw_key
    from app.autonomous_sourcing_results as pooled
    where pooled.role_id = cycle_record.role_id
      and pooled.status = 'hidden'
      and not pooled.reject_sample
      and exists (
        select 1 from app.autonomous_sourcing_judgements as judgement_row
        where judgement_row.result_id = pooled.id
          and judgement_row.cycle_id = p_cycle_id
          and judgement_row.status = 'judged'
          and judgement_row.verdict = 'no')
  ),
  sized as (
    select pg_catalog.count(*)::integer as pool_size,
      least(share_maximum, (pg_catalog.count(*) * share_percent + 99) / 100)::integer
        as draw_size
    from pool
  ),
  drawn as (
    update app.autonomous_sourcing_results as result_row set
      reject_sample = true,
      lock_version = result_row.lock_version + 1,
      updated_at = p_now
    where result_row.id in (
        select picked.id from pool as picked
        order by picked.draw_key, picked.id
        limit (select sized.draw_size from sized))
      and result_row.status = 'hidden'
      and not result_row.reject_sample
    returning result_row.id
  )
  select (select sized.pool_size from sized),
    (select pg_catalog.count(*)::integer from drawn)
  into pool_count, drawn_count;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, after_json, occurred_at
  ) values (
    'autonomous_sourcing.reject_sample_drawn', 'autonomous_sourcing_cycle',
    p_cycle_id, 'system'::app.actor_kind,
    pg_catalog.jsonb_build_object(
      'roleId', cycle_record.role_id,
      'cycleNumber', cycle_record.cycle_number,
      'poolCount', pool_count,
      'sampleCount', drawn_count),
    p_now);
  return drawn_count;
end
$function$;

comment on function private.draw_autonomous_sourcing_reject_sample(uuid, timestamp with time zone) is
  'PRO-645. Draws the reviewer sample of one ended cycle: the first least(maximum, ceil(percent of the pool)) of the results the cycle judged no that are still hidden and undrawn, in md5 order of the cycle and result ids, with the share and maximum of the cycle''s own policy version. Marks them reject_sample, sets the cycle''s reject_sample_drawn_at once, and writes one audit row with the Role, cycle number, pool size and sample size and no person data. A cycle that is not completed or failed, or was drawn already, does nothing and returns 0. Called by finalize and dead-letter in the transaction that ends the cycle. A helper; granted to no runtime role.';

-- ---------------------------------------------------------------------------
-- 3. Who can be reviewed
-- ---------------------------------------------------------------------------

-- The judge queued the result, or the result was drawn into the sample of judge
-- rejections and is still hidden. A hidden result that was not drawn is never
-- reviewable, and a decided one is not reviewable again here: the rejected-to-
-- approved change of mind is the approve door's own rule.
create function private.autonomous_sourcing_result_reviewable(
  p_status text,
  p_reject_sample boolean
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(
    p_status = 'queued' or (p_status = 'hidden' and coalesce(p_reject_sample, false)),
    false);
$function$;

-- ---------------------------------------------------------------------------
-- 4. The doors that end a cycle, and the doors that review
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a
-- replaced body that differs refuses the migration instead of silently skipping
-- a door. The signatures, result shapes and outcome sets stay as they were, so a
-- deployed worker or web build reads them the same way.
do $patch$
declare
  patches text[][] := array[
    -- The sample is drawn once the cycle is completed and before its job run is
    -- settled, under the cycle lock the door already holds.
    array[
      'private.finalize_autonomous_sourcing_cycle(uuid,uuid,text)',
      $old$  update app.job_runs as job_run_row set
    status = 'succeeded'::app.work_status,$old$,
      $new$  perform private.draw_autonomous_sourcing_reject_sample(
    cycle_record.id, finished_time);

  update app.job_runs as job_run_row set
    status = 'succeeded'::app.work_status,$new$
    ],
    array[
      'private.dead_letter_autonomous_sourcing_cycle(uuid)',
      $old$  update app.job_runs as job_run_row set
    status = 'dead_lettered'::app.work_status,$old$,
      $new$  perform private.draw_autonomous_sourcing_reject_sample(
    cycle_record.id, dead_lettered_time);

  update app.job_runs as job_run_row set
    status = 'dead_lettered'::app.work_status,$new$
    ],
    -- This read never lists a drawn result: the build that calls it does not know
    -- how to label one, and reads the sample through the second queue read.
    array[
      'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)',
      $old$private.autonomous_sourcing_result_reviewable(result_row.status)$old$,
      $new$private.autonomous_sourcing_result_reviewable(result_row.status, false)$new$
    ],
    array[
      'private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)',
      $old$  -- A result that is not reviewable or decided, such as a hidden one, is never
  -- read here.$old$,
      $new$  -- A result that is not reviewable or decided, such as a hidden one that was
  -- not drawn into the reject sample, is never read here.$new$
    ],
    array[
      'private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)',
      $old$private.autonomous_sourcing_result_reviewable(result_row.status)$old$,
      $new$private.autonomous_sourcing_result_reviewable(
      result_row.status, result_row.reject_sample)$new$
    ],
    array[
      'private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)',
      $old$private.autonomous_sourcing_result_reviewable(result_record.status)$old$,
      $new$private.autonomous_sourcing_result_reviewable(
      result_record.status, result_record.reject_sample)$new$
    ],
    array[
      'private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)',
      $old$private.autonomous_sourcing_result_reviewable(result_record.status)$old$,
      $new$private.autonomous_sourcing_result_reviewable(
        result_record.status, result_record.reject_sample)$new$
    ],
    array[
      'private.reject_autonomous_sourcing_result(uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)',
      $old$private.autonomous_sourcing_result_reviewable(result_record.status)$old$,
      $new$private.autonomous_sourcing_result_reviewable(
    result_record.status, result_record.reject_sample)$new$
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

-- Every caller asks the two-argument predicate now.
drop function private.autonomous_sourcing_result_reviewable(text);

-- ---------------------------------------------------------------------------
-- 5. Web read: the Role's review queue with the reject sample
-- ---------------------------------------------------------------------------

-- The first queue read with three more keys: a drawn result is listed after the
-- strong and maybe ones with rejectSample set, the summary counts how many are
-- listed, and a decision says whether it was on a drawn result. A drawn person
-- who is suppressed or in the pipeline now, whose target company an exclusion
-- covers, or whose profile is redacted is left out like any other waiting one.
create function private.load_autonomous_sourcing_review_queue_v2(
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
      result_row.reject_sample,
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
      and private.autonomous_sourcing_result_reviewable(result_row.status, result_row.reject_sample)
      and not exists (
        select 1
        from private.autonomous_sourcing_target_exclusions(p_role_id) as ruled
        where ruled.target_company_id = result_row.target_company_id)
  ),
  ordered as (
    select queued.*,
      pg_catalog.row_number() over (
        order by queued.reject_sample, (queued.verdict = 'strong') desc, queued.judged_at,
          queued.result_id
      ) as queue_position
    from queued
    where queued.visibility = 'listed'
  )
  select
    pg_catalog.jsonb_build_object(
      'waitingCount', (select pg_catalog.count(*) from ordered),
      'strongCount', (select pg_catalog.count(*) from ordered where ordered.verdict = 'strong'),
      'maybeCount', (select pg_catalog.count(*) from ordered where ordered.verdict = 'maybe'),
      'rejectSampleCount', (select pg_catalog.count(*) from ordered where ordered.reject_sample),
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
          'rejectSample', card.reject_sample,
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
      'rejectSample', current_row.reject_sample,
      'canApprove', current_row.decision = 'rejected'
        and result_row.status = 'rejected'
        and not private.autonomous_sourcing_target_is_excluded(
          p_role_id, result_row.target_company_id)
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

comment on function private.load_autonomous_sourcing_review_queue_v2(uuid, uuid, uuid) is
  'PRO-645. Active-Member read of one Role''s review queue with its reject sample: up to 50 waiting results, strong before maybe, then the oldest judgement first, and after them the results the judge turned away that were drawn into the reviewer sample, each with rejectSample set. Otherwise the same as the first queue read: the profile face the judge read, the final verdict and reason, a reading and the evidence for every must-have of the judgement''s pinned Role Brain version, the anti-patterns hit, and the company whose search found the person. A person who is suppressed or already in the pipeline, whose target company an exclusion covers, or whose profile is redacted is left out; the first two are counted in the summary, and the summary adds rejectSampleCount, the drawn results listed. Also the last 20 current decisions with whether a rejection can still be approved and whether the decision was on a drawn result. Reads live and writes nothing. Outcomes: loaded, actor_forbidden, role_not_found. Web only.';
comment on function private.autonomous_sourcing_result_reviewable(text, boolean) is
  'PRO-645. True for a result status a Member can review: queued, or hidden when the result was drawn into the reject sample. Every review door asks it. A helper; granted to no runtime role.';
comment on function private.load_autonomous_sourcing_review_queue(uuid, uuid, uuid) is
  'PRO-636. Active-Member read of one Role''s review queue: up to 50 queued results, strong before maybe and then the oldest judgement first, each with the profile face the judge read, the final verdict and reason, a reading and the evidence for every must-have of the judgement''s pinned Role Brain version, the anti-patterns hit, the company whose search found the person and that search. A person who is suppressed or already in the pipeline, or whose profile is redacted, is left out; the first two are counted in the summary. Also the last 20 current decisions with whether a rejection can still be approved. Reads live and writes nothing. It never lists a result drawn into the reject sample; load_autonomous_sourcing_review_queue_v2 does. Outcomes: loaded, actor_forbidden, role_not_found. Web only.';
comment on function private.load_autonomous_sourcing_result_profile(uuid, uuid, uuid, uuid) is
  'PRO-636. Active-Member read of the saved profile behind one reviewable or decided result of a Role, from the result''s own snapshot. A hidden result that was not drawn into the reject sample, or one of another Role, is not_found; a suppressed person is suppressed; a redacted or missing snapshot is profile_redacted. Writes nothing. Outcomes: loaded, actor_forbidden, not_found, suppressed, profile_redacted. Web only.';
comment on function private.record_autonomous_sourcing_result_shown(uuid, uuid, uuid, uuid) is
  'PRO-636. Active-Member command, called by the browser when a card becomes the current one: sets the result''s shown_at once and never moves it, so a repeat is already_recorded with the first time. The card is a queued result or a hidden one drawn into the reject sample. No audit row and no idempotency record, because the write is idempotent. Outcomes: recorded, already_recorded, actor_forbidden, not_found, not_reviewable. Web only.';

-- ---------------------------------------------------------------------------
-- 6. Cycles that ended before this migration
-- ---------------------------------------------------------------------------

-- Every ended cycle gets its marker and its sample, oldest first, so the samples
-- do not wait for the next cycle. The draw is deterministic and capped per
-- cycle.
do $backfill$
declare
  ended record;
begin
  for ended in
    select cycle_row.id
    from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.status in ('completed', 'failed')
      and cycle_row.reject_sample_drawn_at is null
    order by cycle_row.completed_at, cycle_row.id
  loop
    perform private.draw_autonomous_sourcing_reject_sample(
      ended.id, pg_catalog.transaction_timestamp());
  end loop;
end
$backfill$;

-- ---------------------------------------------------------------------------
-- 7. Grants and self-check
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.draw_autonomous_sourcing_reject_sample(uuid, timestamp with time zone),
  private.autonomous_sourcing_result_reviewable(text, boolean),
  private.load_autonomous_sourcing_review_queue_v2(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_autonomous_sourcing_review_queue_v2(uuid, uuid, uuid)
to provena_web;

do $check$
declare
  caller_pattern constant text :=
    'autonomous_sourcing_result_reviewable\(\s*[a-z_]+\.status\s*\)';
  door record;
begin
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_result_reviewable(text)') is not null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_result_reviewable(text,boolean)') is null
    or pg_catalog.to_regprocedure(
      'private.draw_autonomous_sourcing_reject_sample(uuid,timestamp with time zone)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)') is null then
    raise exception 'The autonomous sourcing reject sample objects are incomplete.';
  end if;

  if not exists (
      select 1 from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1
        and policy_row.reject_sample_percent = 10
        and policy_row.reject_sample_max = 10)
    or exists (
      select 1 from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
          'autonomous_sourcing_policy_versions_reject_sample_check',
          'autonomous_sourcing_cycles_reject_sample_drawn_check',
          'autonomous_sourcing_results_reject_sample_check')
        and not constraint_row.convalidated)
    or (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
          'autonomous_sourcing_policy_versions_reject_sample_check',
          'autonomous_sourcing_cycles_reject_sample_drawn_check',
          'autonomous_sourcing_results_reject_sample_check')) <> 3 then
    raise exception 'The autonomous sourcing reject sample columns or checks are incomplete.';
  end if;

  -- No ended cycle is left undrawn, and a drawn result is one of its cycle's "no".
  if exists (
    select 1 from app.autonomous_sourcing_cycles as cycle_row
    where cycle_row.status in ('completed', 'failed')
      and cycle_row.reject_sample_drawn_at is null) then
    raise exception 'An ended autonomous sourcing cycle was not drawn.';
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_results as result_row
    where result_row.reject_sample
      and not exists (
        select 1 from app.autonomous_sourcing_judgements as judgement_row
        where judgement_row.result_id = result_row.id
          and judgement_row.status = 'judged' and judgement_row.verdict = 'no')) then
    raise exception 'A drawn autonomous sourcing result was never judged no.';
  end if;

  -- No function still calls the one-argument predicate, every review door passes
  -- the sample flag, and the first queue read passes false.
  if exists (
    select 1 from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.prosrc ~ caller_pattern) then
    raise exception 'A function still calls the one-argument reviewable predicate.';
  end if;
  for door in
    select signature, pg_catalog.pg_get_functiondef(signature::pg_catalog.regprocedure) as body
    from (values
      ('private.load_autonomous_sourcing_result_profile(uuid,uuid,uuid,uuid)'),
      ('private.record_autonomous_sourcing_result_shown(uuid,uuid,uuid,uuid)'),
      ('private.approve_autonomous_sourcing_result(uuid,uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)'),
      ('private.reject_autonomous_sourcing_result(uuid,uuid,uuid,uuid,text[],text,integer,uuid,uuid)'),
      ('private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)')
    ) as review_door(signature)
  loop
    if door.body !~ 'autonomous_sourcing_result_reviewable\(\s*[a-z_]+\.status,\s*[a-z_]+\.reject_sample\s*\)' then
      raise exception '% does not pass the reject sample flag.', door.signature;
    end if;
  end loop;
  if pg_catalog.pg_get_functiondef(
      'private.load_autonomous_sourcing_review_queue(uuid,uuid,uuid)'::pg_catalog.regprocedure)
    !~ 'autonomous_sourcing_result_reviewable\(result_row\.status, false\)' then
    raise exception 'The first queue read does not exclude the reject sample.';
  end if;
  if pg_catalog.pg_get_functiondef(
      'private.finalize_autonomous_sourcing_cycle(uuid,uuid,text)'::pg_catalog.regprocedure)
    !~ 'draw_autonomous_sourcing_reject_sample'
    or pg_catalog.pg_get_functiondef(
      'private.dead_letter_autonomous_sourcing_cycle(uuid)'::pg_catalog.regprocedure)
    !~ 'draw_autonomous_sourcing_reject_sample' then
    raise exception 'A cycle end door does not draw the reject sample.';
  end if;
  if pg_catalog.pg_get_functiondef(
      'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)'::pg_catalog.regprocedure)
    !~ 'autonomous_sourcing_target_is_excluded'
    or pg_catalog.pg_get_functiondef(
      'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)'::pg_catalog.regprocedure)
    !~ 'autonomous_sourcing_target_exclusions' then
    raise exception 'The second queue read does not apply the exclusions.';
  end if;

  -- No runtime role may call a helper, and only the web runtime calls the read.
  if exists (
    select 1
    from (values
      ('private.draw_autonomous_sourcing_reject_sample(uuid,timestamp with time zone)'),
      ('private.autonomous_sourcing_result_reviewable(text,boolean)')
    ) as helper(signature)
    cross join (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, helper.signature, 'EXECUTE')
  ) then
    raise exception 'A reject sample helper is callable by a runtime role.';
  end if;
  if exists (
    select 1
    from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)', 'EXECUTE')
  ) or not pg_catalog.has_function_privilege('provena_web',
      'private.load_autonomous_sourcing_review_queue_v2(uuid,uuid,uuid)', 'EXECUTE') then
    raise exception 'The second queue read is not callable by exactly the web runtime.';
  end if;
end
$check$;

-- A new web read, two columns on the immutable policy row with defaults, a
-- nullable cycle column, three checks that hold over existing data, and bodies
-- of doors whose signatures, keys and outcomes are unchanged: the first queue
-- read keeps its keys and now lists no drawn result. The only function dropped
-- is a helper granted to no runtime. The web build reads the new queue, so its
-- minimum moves to this revision; no deployed worker or older build needs
-- anything here, so the worker minimum and the ledger floor stay.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261121174920', '20261117030958', null);

reset search_path;
reset role;

commit;
