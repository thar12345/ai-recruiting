begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-351 (sourcing judge training data): recruiters label the calibration
-- sample PRO-350 draws.
--
--   1. app.sourcing_label_samples gains the composite key a label uses to
--      carry the strategy version its sample was judged under.
--   2. app.sourcing_sample_labels keeps one immutable row per judgement
--      criterion plus one overall row per Member and sample.
--   3. private.load_sourcing_label_queue lists the samples a Member can still
--      label. It never returns the band, the sample kind, the rank, the
--      checklist evidence or the judge's verdicts, so a label stays unbiased.
--   4. private.label_sourcing_sample stores a Member's set of labels in one
--      transaction. It writes labelled_at on the sample and nothing else on it:
--      private.protect_sourcing_label_sample owns retain_until.
--
-- A label never creates a Candidacy, a state event or a review action and never
-- changes a result's disposition. Both doors are web only; no deployed build
-- calls them, so only the head moves.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Composite key on the samples
-- ---------------------------------------------------------------------------

alter table app.sourcing_label_samples
  add constraint sourcing_label_samples_id_version_key
    unique (id, strategy_version_id);

comment on constraint sourcing_label_samples_id_version_key on app.sourcing_label_samples is
  'PRO-351. Target of the composite foreign key that ties a label to the strategy version its sample was judged under.';

-- ---------------------------------------------------------------------------
-- 2. app.sourcing_sample_labels
-- ---------------------------------------------------------------------------

create table app.sourcing_sample_labels (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sample_id uuid not null,
  strategy_version_id uuid not null,
  strategy_criterion_id uuid,
  verdict text,
  overall_would_approve boolean,
  note text,
  actor_member_id uuid not null,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sourcing_sample_labels_pkey primary key (id),
  constraint sourcing_sample_labels_sample_criterion_actor_key
    unique nulls not distinct (sample_id, strategy_criterion_id, actor_member_id),
  constraint sourcing_sample_labels_sample_fkey
    foreign key (sample_id, strategy_version_id)
    references app.sourcing_label_samples (id, strategy_version_id) on delete restrict,
  constraint sourcing_sample_labels_criterion_fkey
    foreign key (strategy_criterion_id, strategy_version_id)
    references app.strategy_criteria (id, strategy_version_id) on delete restrict,
  constraint sourcing_sample_labels_actor_fkey
    foreign key (actor_member_id) references app.members (id) on delete restrict,
  constraint sourcing_sample_labels_verdict_check check (
    verdict is null or verdict in ('met', 'partly', 'not', 'not_enough_evidence')),
  constraint sourcing_sample_labels_shape_check check (
    (strategy_criterion_id is not null and verdict is not null
      and overall_would_approve is null and note is null)
    or (strategy_criterion_id is null and verdict is null
      and overall_would_approve is not null)),
  constraint sourcing_sample_labels_note_check check (
    note is null
    or (pg_catalog.btrim(note) = note and note <> '' and pg_catalog.char_length(note) <= 2000)),
  constraint sourcing_sample_labels_timing_check check (recorded_at >= occurred_at)
);

comment on table app.sourcing_sample_labels is
  'PRO-351. A Member''s calibration label on one sampled profile: one row per judgement criterion of the version the sample was judged under, plus one overall row (strategy_criterion_id null) that answers whether the Member would approve the profile for the Role. Written only by private.label_sourcing_sample, read by nothing in the product. Never creates a Candidacy or a state event. Immutable.';
comment on column app.sourcing_sample_labels.strategy_criterion_id is
  'Null on the overall row. The unique key treats null as a value, so a Member has exactly one overall row per sample.';
comment on column app.sourcing_sample_labels.verdict is
  'The verdict the Member picked, in the judge''s own vocabulary (met, partly, not, not_enough_evidence). Null on the overall row.';
comment on column app.sourcing_sample_labels.overall_would_approve is
  'On the overall row only: whether the Member would approve the profile for the Role.';
comment on column app.sourcing_sample_labels.note is
  'Member-typed free text on the overall row; it can name people. Classified exported like criterion_verdict_corrections.note. No retention door exists until the data-use governance decision (PRO-342).';
comment on column app.sourcing_sample_labels.occurred_at is
  'The transaction time of the labelling call.';

create index sourcing_sample_labels_sample_actor_idx
  on app.sourcing_sample_labels (sample_id, actor_member_id);
create index sourcing_sample_labels_version_criterion_idx
  on app.sourcing_sample_labels (strategy_version_id, strategy_criterion_id);

create trigger sourcing_sample_labels_immutable
  before update or delete on app.sourcing_sample_labels
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare table_name text;
begin
  foreach table_name in array array['sourcing_sample_labels'] loop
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
-- 3. The shape of p_criterion_verdicts
-- ---------------------------------------------------------------------------

create function private.sample_criterion_verdicts_v1_valid(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  entry jsonb;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'array'
    or pg_catalog.jsonb_array_length(p_value) > 12
  then return false; end if;

  for entry in select element.value from pg_catalog.jsonb_array_elements(p_value) as element(value)
  loop
    if pg_catalog.jsonb_typeof(entry) <> 'object'
      or not (entry ?& array['strategyCriterionId', 'verdict'])
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(entry)) <> 2
    then return false; end if;
    if pg_catalog.jsonb_typeof(entry -> 'strategyCriterionId') <> 'string'
      or entry ->> 'strategyCriterionId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then return false; end if;
    if pg_catalog.jsonb_typeof(entry -> 'verdict') <> 'string'
      or entry ->> 'verdict' not in ('met', 'partly', 'not', 'not_enough_evidence')
    then return false; end if;
  end loop;

  -- One verdict per criterion, whatever the letter case of its id.
  return (select pg_catalog.count(distinct (element.value ->> 'strategyCriterionId')::uuid)
    from pg_catalog.jsonb_array_elements(p_value) as element(value))
    = pg_catalog.jsonb_array_length(p_value);
exception when data_exception then return false;
end
$function$;

comment on function private.sample_criterion_verdicts_v1_valid(jsonb) is
  'PRO-351. Exact shape of p_criterion_verdicts for private.label_sourcing_sample: at most twelve objects with exactly strategyCriterionId (a uuid) and verdict (met, partly, not or not_enough_evidence), one per criterion. Helper; no runtime role calls it.';

revoke all privileges on function private.sample_criterion_verdicts_v1_valid(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- 4. Queue door (web only)
-- ---------------------------------------------------------------------------

create function private.load_sourcing_label_queue(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_run_id uuid,
  p_limit integer
)
returns table (outcome text, queue_json jsonb, sample_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  role_active boolean;
  brain_approved boolean;
  labellable boolean;
  count_record record;
begin
  if p_limit is null or p_limit not between 1 and 25 then
    return query select 'invalid_request'::text, null::jsonb, null::jsonb;
    return;
  end if;

  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb;
    return;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;

  if p_run_id is not null and not exists (
    select 1 from app.sourcing_runs as run_row
    where run_row.id = p_run_id and run_row.role_id = p_role_id
      and run_row.source = 'crust_search'::app.run_source
  ) then
    return query select 'run_not_found'::text, null::jsonb, null::jsonb;
    return;
  end if;

  select role_row.* into role_record from app.roles as role_row where role_row.id = p_role_id;
  select brain_row.* into brain_record
  from app.role_brains as brain_row where brain_row.role_id = p_role_id;
  role_active := role_record.status = 'active'::app.role_status;
  brain_approved := brain_record.id is not null
    and brain_record.current_version_id is not null
    and brain_record.latest_approved_version_id is not distinct from brain_record.current_version_id;
  labellable := role_active and brain_approved;

  -- The four buckets are disjoint and add up to sample_count: a sample the
  -- Member labelled counts as labelled even after its profile is redacted.
  with scoped as (
    select
      exists (
        select 1 from app.sourcing_sample_labels as label_row
        where label_row.sample_id = sample_row.id
          and label_row.actor_member_id = p_actor_member_id
      ) as labelled_by_actor,
      snapshot_row.profile_redacted_at is not null as redacted,
      private.find_person_suppression(role_record.company_id, sample_row.person_id) is not null
        as suppressed
    from app.sourcing_label_samples as sample_row
    join app.sourcing_runs as run_row
      on run_row.id = sample_row.sourcing_run_id
      and run_row.role_id = p_role_id
      and run_row.status = 'completed'::app.run_status
      and (p_run_id is null or run_row.id = p_run_id)
    join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = sample_row.profile_snapshot_id
      and snapshot_row.person_id = sample_row.person_id
    where sample_row.role_id = p_role_id
  )
  select
    pg_catalog.count(*)::integer as sample_count,
    pg_catalog.count(*) filter (where labelled_by_actor)::integer as labelled_count,
    pg_catalog.count(*) filter (where not labelled_by_actor and redacted)::integer
      as expired_count,
    pg_catalog.count(*) filter (where not labelled_by_actor and not redacted and suppressed)::integer
      as suppressed_count,
    pg_catalog.count(*) filter (where not labelled_by_actor and not redacted and not suppressed)::integer
      as remaining_count
  into count_record
  from scoped;

  return query select 'loaded'::text,
    pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'runId', p_run_id,
      'roleActive', role_active,
      'roleBrainApproved', brain_approved,
      'labellable', labellable,
      'sampleCount', count_record.sample_count,
      'labelledByYouCount', count_record.labelled_count,
      'expiredCount', count_record.expired_count,
      'suppressedCount', count_record.suppressed_count,
      'remainingCount', count_record.remaining_count),
    null::jsonb;

  if not labellable then
    return;
  end if;

  -- Neither the band nor the sample kind, rank, evidence or any verdict the
  -- judge gave leaves this door. The order interleaves the kinds and breaks
  -- ties by a hash of the sample id, so position says nothing about the band.
  return query
  select 'loaded'::text, null::jsonb,
    pg_catalog.jsonb_build_object(
      'sampleId', picked.sample_id,
      'sourcingRunId', picked.sourcing_run_id,
      'runNumber', picked.run_number,
      'profileSnapshotId', picked.profile_snapshot_id,
      'strategyVersionId', picked.strategy_version_id,
      'drawnAt', picked.drawn_at,
      'fullName', picked.full_name,
      'headline', picked.current_headline,
      'linkedinUrl', picked.linkedin_url,
      'profileSchemaVersion', picked.profile_schema_version,
      'profile', picked.profile_json,
      'criteria', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'strategyCriterionId', criterion_row.id,
            'role', judgement_criterion.role,
            'requirementId', judgement_criterion.requirement_id,
            'text', judgement_criterion.text_value)
          order by judgement_criterion.ordinal, criterion_row.id)
        from private.sourcing_version_judgement_criteria(picked.strategy_version_id)
          as judgement_criterion
        join app.strategy_criteria as criterion_row
          on criterion_row.strategy_version_id = picked.strategy_version_id
          and criterion_row.criterion_key = judgement_criterion.criterion_key
      ), '[]'::pg_catalog.jsonb))
  from (
    select
      sample_row.id as sample_id,
      sample_row.sourcing_run_id,
      sample_row.profile_snapshot_id,
      sample_row.strategy_version_id,
      sample_row.drawn_at,
      run_row.run_number,
      run_row.completed_at,
      person_row.full_name,
      person_row.current_headline,
      identifier_row.normalized_value as linkedin_url,
      snapshot_row.profile_schema_version,
      snapshot_row.profile_json,
      pg_catalog.row_number() over (
        partition by sample_row.sourcing_run_id, sample_row.sample_kind
        order by sample_row.id
      ) as kind_pick
    from app.sourcing_label_samples as sample_row
    join app.sourcing_runs as run_row
      on run_row.id = sample_row.sourcing_run_id
      and run_row.role_id = p_role_id
      and run_row.status = 'completed'::app.run_status
      and (p_run_id is null or run_row.id = p_run_id)
    join app.person_profile_snapshots as snapshot_row
      on snapshot_row.id = sample_row.profile_snapshot_id
      and snapshot_row.person_id = sample_row.person_id
    join app.people as person_row on person_row.id = sample_row.person_id
    left join lateral (
      select identifier.normalized_value
      from app.person_identifiers as identifier
      where identifier.person_id = sample_row.person_id
        and identifier.kind = 'linkedin_url'
        and identifier.provider_connection_id is null
      order by identifier.id
      limit 1
    ) as identifier_row on true
    where sample_row.role_id = p_role_id
      and snapshot_row.profile_redacted_at is null
      and not exists (
        select 1 from app.sourcing_sample_labels as label_row
        where label_row.sample_id = sample_row.id
          and label_row.actor_member_id = p_actor_member_id
      )
      and private.find_person_suppression(role_record.company_id, sample_row.person_id) is null
  ) as picked
  order by picked.completed_at desc, picked.kind_pick,
    pg_catalog.md5(picked.sample_id::text), picked.sample_id
  limit p_limit;
end
$function$;

revoke all privileges on function private.load_sourcing_label_queue(uuid, uuid, uuid, uuid, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_sourcing_label_queue(uuid, uuid, uuid, uuid, integer)
to provena_web;

comment on function private.load_sourcing_label_queue(uuid, uuid, uuid, uuid, integer) is
  'PRO-351. The calibration samples of a Role''s completed runs (all of them, or the one run p_run_id names) that the Member can still label, at most p_limit (1 to 25), as one counts row plus one row per sample. A sample is listed only while its profile snapshot is not redacted and no active Company suppression matches its person, and only while the Role is active and its Role Brain approved; the counts say why a queue is empty. A sample row carries the saved profile and the judgement criteria of the version it was judged under, and never the band, the sample kind, the rank, the checklist evidence or a judge verdict. Outcomes: loaded, invalid_request, actor_forbidden, role_not_found (missing Role or inactive Company), run_not_found. Active-Member-pair checked; web only; writes nothing.';

-- ---------------------------------------------------------------------------
-- 5. Label door (web only)
-- ---------------------------------------------------------------------------

create function private.label_sourcing_sample(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sample_id uuid,
  p_strategy_version_id uuid,
  p_criterion_verdicts jsonb,
  p_overall_would_approve boolean,
  p_note text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  label_count integer,
  sample_labelled_at timestamptz,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  brain_record app.role_brains%rowtype;
  sample_record app.sourcing_label_samples%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  normalized_note text;
  command_hash text;
  expected_ids uuid[];
  submitted_ids uuid[];
  written_count integer;
  first_label_rows integer;
  labelled_value timestamptz;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::integer, null::timestamptz, false;
    return;
  end if;

  normalized_note := nullif(pg_catalog.btrim(pg_catalog.normalize(p_note, 'NFC')), '');
  if p_role_id is null or p_sample_id is null or p_strategy_version_id is null
    or p_idempotency_key is null or p_correlation_id is null
    or p_overall_would_approve is null
    or not private.sample_criterion_verdicts_v1_valid(p_criterion_verdicts)
    or (normalized_note is not null and pg_catalog.char_length(normalized_note) > 2000)
  then
    return query select 'invalid_request'::text, null::integer, null::timestamptz, false;
    return;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    where role_row.id = p_role_id
      and company_row.status = 'active'::app.company_status
  ) then
    return query select 'role_not_found'::text, null::integer, null::timestamptz, false;
    return;
  end if;

  select role_row.* into role_record from app.roles as role_row where role_row.id = p_role_id;
  select brain_row.* into brain_record
  from app.role_brains as brain_row where brain_row.role_id = p_role_id;
  if role_record.status <> 'active'::app.role_status then
    return query select 'role_inactive'::text, null::integer, null::timestamptz, false;
    return;
  end if;
  if brain_record.id is null or brain_record.current_version_id is null
    or brain_record.latest_approved_version_id is distinct from brain_record.current_version_id
  then
    return query select 'role_brain_not_approved'::text, null::integer, null::timestamptz, false;
    return;
  end if;

  -- The row lock serialises two Members' first labels, so exactly one of them
  -- sets labelled_at.
  select sample_row.* into sample_record
  from app.sourcing_label_samples as sample_row
  where sample_row.id = p_sample_id and sample_row.role_id = p_role_id
  for update;
  if sample_record.id is null
    or sample_record.strategy_version_id <> p_strategy_version_id
  then
    return query select 'sample_not_found'::text, null::integer, null::timestamptz, false;
    return;
  end if;

  if private.find_person_suppression(role_record.company_id, sample_record.person_id) is not null then
    return query select 'suppressed'::text, null::integer, null::timestamptz, false;
    return;
  end if;
  if exists (
    select 1 from app.person_profile_snapshots as snapshot_row
    where snapshot_row.id = sample_record.profile_snapshot_id
      and snapshot_row.person_id = sample_record.person_id
      and snapshot_row.profile_redacted_at is not null
  ) then
    return query select 'profile_redacted'::text, null::integer, null::timestamptz, false;
    return;
  end if;

  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'label_sourcing_sample',
      'actorMemberId', p_actor_member_id,
      'sampleId', p_sample_id,
      'strategyVersionId', p_strategy_version_id,
      'criterionVerdicts', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'strategyCriterionId', pg_catalog.lower(element.value ->> 'strategyCriterionId'),
            'verdict', element.value ->> 'verdict')
          order by pg_catalog.lower(element.value ->> 'strategyCriterionId'))
        from pg_catalog.jsonb_array_elements(p_criterion_verdicts) as element(value)
      ), '[]'::pg_catalog.jsonb),
      'overallWouldApprove', p_overall_would_approve,
      'note', normalized_note)::text,
    'UTF8'), 'sha256'), 'hex');

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'sourcing_sample_label:' || p_sample_id::text || ':' || p_actor_member_id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from command_hash then
      return query select 'idempotency_conflict'::text, null::integer, null::timestamptz, false;
      return;
    end if;
    if idempotency_record.status = 'completed' then
      return query select idempotency_record.response_json ->> 'outcome',
        (idempotency_record.response_json ->> 'labelCount')::integer,
        (idempotency_record.response_json ->> 'labelledAt')::timestamptz,
        true;
      return;
    end if;
  end if;

  -- Labels are immutable and there is no relabel door.
  if exists (
    select 1 from app.sourcing_sample_labels as label_row
    where label_row.sample_id = p_sample_id
      and label_row.actor_member_id = p_actor_member_id
  ) then
    return query select 'already_labelled'::text, null::integer, null::timestamptz, false;
    return;
  end if;

  -- The submitted criteria must be exactly the judgement criteria of the
  -- version the sample was judged under: none missing, none extra.
  select coalesce(pg_catalog.array_agg(criterion_row.id order by criterion_row.id), array[]::uuid[])
  into expected_ids
  from private.sourcing_version_judgement_criteria(sample_record.strategy_version_id)
    as judgement_criterion
  join app.strategy_criteria as criterion_row
    on criterion_row.strategy_version_id = sample_record.strategy_version_id
    and criterion_row.criterion_key = judgement_criterion.criterion_key;
  select coalesce(
    pg_catalog.array_agg((element.value ->> 'strategyCriterionId')::uuid
      order by (element.value ->> 'strategyCriterionId')::uuid),
    array[]::uuid[])
  into submitted_ids
  from pg_catalog.jsonb_array_elements(p_criterion_verdicts) as element(value);
  if expected_ids is distinct from submitted_ids then
    return query select 'criteria_mismatch'::text, null::integer, null::timestamptz, false;
    return;
  end if;

  insert into app.sourcing_sample_labels (
    sample_id, strategy_version_id, strategy_criterion_id, verdict,
    overall_would_approve, note, actor_member_id, occurred_at
  )
  select p_sample_id, sample_record.strategy_version_id,
    (element.value ->> 'strategyCriterionId')::uuid, element.value ->> 'verdict',
    null::boolean, null::text, p_actor_member_id, now_value
  from pg_catalog.jsonb_array_elements(p_criterion_verdicts) as element(value);
  get diagnostics written_count = row_count;

  insert into app.sourcing_sample_labels (
    sample_id, strategy_version_id, strategy_criterion_id, verdict,
    overall_would_approve, note, actor_member_id, occurred_at
  ) values (
    p_sample_id, sample_record.strategy_version_id, null, null,
    p_overall_would_approve, normalized_note, p_actor_member_id, now_value
  );
  written_count := written_count + 1;

  -- Only labelled_at changes on the sample. private.protect_sourcing_label_sample
  -- shortens retain_until from it; greatest() keeps a worker clock that ran
  -- ahead of this database from breaking labelled_at >= drawn_at.
  update app.sourcing_label_samples
  set labelled_at = greatest(now_value, sample_record.drawn_at)
  where id = p_sample_id and labelled_at is null;
  get diagnostics first_label_rows = row_count;
  select sample_row.labelled_at into labelled_value
  from app.sourcing_label_samples as sample_row where sample_row.id = p_sample_id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'sourcing.sample_labelled', 'sourcing_label_sample', p_sample_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'sampleId', p_sample_id,
      'sampleKind', sample_record.sample_kind,
      'strategyVersionId', sample_record.strategy_version_id,
      'labelCount', written_count,
      'overallWouldApprove', p_overall_would_approve,
      'firstLabel', first_label_rows = 1),
    now_value
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    'sourcing_sample_label:' || p_sample_id::text || ':' || p_actor_member_id::text,
    p_idempotency_key::text, command_hash, 'completed', 'sourcing_label_sample', p_sample_id,
    pg_catalog.jsonb_build_object(
      'outcome', 'labelled',
      'labelCount', written_count,
      'labelledAt', labelled_value),
    now_value, now_value, now_value + interval '24 hours'
  );

  return query select 'labelled'::text, written_count, labelled_value, false;
end
$function$;

revoke all privileges on function private.label_sourcing_sample(uuid, uuid, uuid, uuid, uuid, jsonb, boolean, text, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.label_sourcing_sample(uuid, uuid, uuid, uuid, uuid, jsonb, boolean, text, uuid, uuid)
to provena_web;

comment on function private.label_sourcing_sample(uuid, uuid, uuid, uuid, uuid, jsonb, boolean, text, uuid, uuid) is
  'PRO-351. Stores the Member''s calibration label for one sample as a set: a verdict for each judgement criterion of the version the sample was judged under (p_criterion_verdicts, exactly that set) and one overall would-approve answer with an optional note. It sets labelled_at on the sample on the first label of any Member and writes nothing else on the sample; retain_until follows from the guard trigger. It creates no Candidacy, state event or review action and changes no result disposition. Writes one sourcing.sample_labelled audit event without the note and one completed idempotency record per sample and Member. Outcomes: labelled, invalid_request, actor_forbidden, role_not_found, role_inactive, role_brain_not_approved, sample_not_found (also a wrong strategy version), suppressed, profile_redacted, idempotency_conflict, already_labelled, criteria_mismatch. Active-Member-pair checked; web only.';

-- ---------------------------------------------------------------------------
-- 6. Self-check and revision
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.sourcing_sample_labels') is null then
    raise exception 'PRO-351: app.sourcing_sample_labels is missing';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.sourcing_label_samples'::pg_catalog.regclass
      and constraint_row.conname = 'sourcing_label_samples_id_version_key'
  ) then
    raise exception 'PRO-351: the sample composite key is missing';
  end if;
  if pg_catalog.to_regprocedure(
       'private.load_sourcing_label_queue(uuid,uuid,uuid,uuid,integer)') is null
    or pg_catalog.to_regprocedure(
       'private.label_sourcing_sample(uuid,uuid,uuid,uuid,uuid,jsonb,boolean,text,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.sample_criterion_verdicts_v1_valid(jsonb)') is null
  then
    raise exception 'PRO-351: a sample labelling function is missing';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgrelid = 'app.sourcing_sample_labels'::pg_catalog.regclass
      and trigger_row.tgname = 'sourcing_sample_labels_immutable'
      and not trigger_row.tgisinternal
  ) then
    raise exception 'PRO-351: the sourcing_sample_labels immutability trigger is missing';
  end if;
end
$check$;

-- Purely additive: a new table, a unique key on a table nothing deployed
-- reads, and two web doors no deployed build calls. The floor stays where the
-- previous head row put it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261012040000', '20261010000000', null);

reset search_path;
reset role;

commit;
