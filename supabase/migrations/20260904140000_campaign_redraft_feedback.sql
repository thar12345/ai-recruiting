begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- A redraft carries the reason it was asked for
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-39. `20260904130000` created `app.campaign_copy_drafts` with a
-- `feedback_event_id` column that nothing could write, because the feedback
-- kind it points at did not exist. This adds the kind, the two pointers a
-- redraft complaint needs, the parameters that carry it, and the claim's read
-- of it.
--
-- Three things are decided here rather than in the worker or the browser:
--
--   * a redraft is refused without a reason, by the same constraint that
--     already requires one of a CPL rejection and a client pass;
--   * the complaint is stored against the exact version -- and, for a single
--     step, the exact step -- it is about, so "this copy was redrafted because
--     the subject was weak" stays answerable after the copy has moved on;
--   * nothing about the complaint travels in the outbox envelope. A CPL's
--     objection to copy is commentary on a message body and routinely quotes
--     one, and Inngest persists event data and step inputs, so the worker
--     reloads it in the claim exactly as it reloads the source material.

-- ---------------------------------------------------------------------------
-- The feedback kind
-- ---------------------------------------------------------------------------

-- The swap-type pattern this table's own history establishes
-- (20260830224500:73-91). The label order is preserved and the new one is
-- appended, because two pgTAP assertions compare the label array in
-- `enumsortorder`. Grants do not survive the swap and are re-granted below.
-- Everything that mentions `kind` has to go before the column changes type: a
-- check or an index predicate left in place compares the new enum against a
-- literal still typed as the old one, and the swap fails with `operator does
-- not exist: app.feedback_kind__new <> app.feedback_kind`. Two of the four
-- arrived after the baseline -- `feedback_events_candidate_reason_source_check`
-- in 20260830224500, and A4's edit check and partial unique index in
-- 20260904060001 -- which is why they are easy to miss. All four are restored
-- below, unchanged.
alter table app.feedback_events
  drop constraint feedback_events_reason_check,
  drop constraint feedback_events_candidate_reason_source_check,
  drop constraint feedback_events_strategy_edit_schema_check;

drop index app.feedback_events_strategy_edit_v1_version_key;

create type app.feedback_kind__new as enum (
  'cpl_rejection',
  'client_pass',
  'strategy_edit',
  'reply_label_correction',
  'manual_note',
  'triage_decline',
  'candidate_not_interested',
  'copy_redraft'
);

alter table app.feedback_events
  alter column kind type app.feedback_kind__new
    using kind::text::app.feedback_kind__new;

drop type app.feedback_kind;
alter type app.feedback_kind__new rename to feedback_kind;

grant usage on type app.feedback_kind
  to provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- What a redraft complaint points at
-- ---------------------------------------------------------------------------

-- `campaign_step_id` is paired with `campaign_version_id` in one composite
-- foreign key rather than carrying a key of its own, so a complaint can never
-- name a step from a different version than the one it says it is about. The
-- target key already exists as `campaign_steps_id_version_key`
-- (20260830020852:3074), so nothing is owed on `app.campaign_steps`.
alter table app.feedback_events
  add column campaign_version_id uuid,
  add column campaign_step_id uuid;

alter table app.feedback_events
  add constraint feedback_events_campaign_version_fkey
    foreign key (campaign_version_id)
    references app.campaign_versions (id) on delete restrict,
  add constraint feedback_events_campaign_step_fkey
    foreign key (campaign_step_id, campaign_version_id)
    references app.campaign_steps (id, campaign_version_id) on delete restrict;

-- PRD V1-OUT-39, mirroring V1-SRC-23: a redraft states what was wrong with the
-- copy before an agent is asked to rewrite it. A chip or free text satisfies
-- it; what the CPL wants instead is welcome and is not a reason on its own.
alter table app.feedback_events
  add constraint feedback_events_reason_check check (
    kind not in (
      'cpl_rejection',
      'client_pass',
      'strategy_edit',
      'triage_decline',
      'candidate_not_interested',
      'copy_redraft'
    )
    or coalesce(pg_catalog.btrim(reason_code), '') <> ''
    or coalesce(pg_catalog.btrim(reason_text), '') <> ''
  );

-- Restored unchanged from 20260830224500, which the swap had to drop. Only a
-- person marks a candidate not interested; the new kind does not touch that.
alter table app.feedback_events
  add constraint feedback_events_candidate_reason_source_check check (
    kind <> 'candidate_not_interested' or actor_kind = 'person'
  ),
  add constraint feedback_events_strategy_edit_schema_check check (
    strategy_edit_schema_version is null
    or (
      kind = 'strategy_edit'::app.feedback_kind
      and strategy_edit_schema_version = 1
    )
  );

create unique index feedback_events_strategy_edit_v1_version_key
on app.feedback_events (strategy_version_id)
where kind = 'strategy_edit'::app.feedback_kind
  and strategy_edit_schema_version = 1
  and strategy_version_id is not null;

-- The table's first kind-to-pointer constraint. No existing kind has one -- a
-- `strategy_edit` with a null `strategy_version_id` is accepted today -- and
-- retro-fitting the rule to five kinds nobody writes would be a wider change
-- than this slice can justify. A redraft is always about copy that exists, so
-- for the new kind the pointer is not optional.
alter table app.feedback_events
  add constraint feedback_events_copy_redraft_pointer_check check (
    kind <> 'copy_redraft' or campaign_version_id is not null
  );

comment on column app.feedback_events.campaign_version_id is
  'The campaign version a copy_redraft complaint is about. Null for every other kind.';

comment on column app.feedback_events.campaign_step_id is
  'The step a single-step redraft is about, paired with its version by a composite foreign key. Null for a whole-sequence redraft.';

comment on column app.campaign_copy_drafts.feedback_event_id is
  'The redraft complaint this request carries. Null for a first draft, which has no copy to object to; written for a redraft, which does.';

-- ---------------------------------------------------------------------------
-- Requesting a draft, with the complaint a redraft carries
-- ---------------------------------------------------------------------------

-- Replaced rather than altered: the parameter list changes, so `create or
-- replace` would install a second overload and leave the old one callable.
drop function private.request_campaign_copy_draft(
  uuid, uuid, uuid, text, uuid, smallint, jsonb, text, uuid, uuid
);

-- Writes the complaint, the draft, the job run, the AI run, the AI run's
-- sources and the outbox row in one transaction, and contacts no provider. The
-- event it appends carries identifiers only: the requested days, the step count
-- and the complaint stay here and are reloaded in the claim, because Inngest
-- persists step inputs and outputs.
--
-- PRD E5: a Company whose Brain is still being researched blocks drafting with
-- a wait rather than with a thin draft, so `company_brain_pending` is a refusal
-- the card can name and offer to retry, not a source the agent does without.
create function private.request_campaign_copy_draft(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_scope text,
  p_base_version_id uuid,
  p_base_step_position smallint,
  p_requested_day_offsets jsonb,
  p_trigger_kind text,
  p_feedback_reason_codes jsonb,
  p_feedback_reason_text text,
  p_feedback_wanted_text text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  draft_id uuid,
  job_id uuid,
  ai_run_id uuid,
  outbox_event_id uuid,
  campaign_id uuid,
  role_id uuid,
  company_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  campaign_record app.campaigns%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  brain_version_id uuid;
  brain_checksum text;
  company_brain_version_id uuid;
  company_brain_checksum text;
  jd_record app.job_description_versions%rowtype;
  created_draft_id uuid := pg_catalog.gen_random_uuid();
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_ai_run_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  created_feedback_id uuid;
  created_campaign_id uuid;
  requested_count smallint;
  requested_offsets smallint[];
  feedback_codes text[];
  feedback_note text;
  feedback_wanted text;
  feedback_step_id uuid;
  request_hash text;
begin
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;

  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  -- The days arrive as jsonb rather than as `smallint[]`, matching
  -- `save_campaign_sequence`'s `p_steps`: it is the shape every command in this
  -- codebase takes a list in, and the one the driver is known to bind.
  requested_count := case
    when pg_catalog.jsonb_typeof(p_requested_day_offsets) = 'array'
      then pg_catalog.jsonb_array_length(p_requested_day_offsets)::smallint
  end;

  -- Blank is absent. A complaint box holding nothing but spaces is not a
  -- reason, and it must reach the same refusal an empty one does rather than
  -- storing a reason that says nothing.
  feedback_note := nullif(
    pg_catalog.btrim(coalesce(p_feedback_reason_text, '')), ''
  );
  feedback_wanted := nullif(
    pg_catalog.btrim(coalesce(p_feedback_wanted_text, '')), ''
  );

  if p_feedback_reason_codes is not null
    and pg_catalog.jsonb_typeof(p_feedback_reason_codes) = 'array'
    and pg_catalog.jsonb_array_length(p_feedback_reason_codes) > 0
  then
    -- A non-string entry renders as text that no chip matches, so the
    -- allow-list below is what refuses it; there is no second check to keep in
    -- step with this one.
    select pg_catalog.array_agg(entry.value #>> '{}')
    into feedback_codes
    from pg_catalog.jsonb_array_elements(p_feedback_reason_codes) as entry;
  end if;

  if p_role_id is null or p_idempotency_key is null or p_correlation_id is null
    or p_scope is null or p_scope not in ('sequence', 'step')
    or p_trigger_kind is null or p_trigger_kind not in ('auto', 'manual')
    or requested_count is null or requested_count not between 2 and 3
    -- Every entry a whole day from zero to fourteen. Matched as text against a
    -- digit pattern, so a negative, a fraction and `1e1` are all refused.
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_requested_day_offsets) as entry
      where pg_catalog.jsonb_typeof(entry.value) <> 'number'
        or (entry.value #>> '{}') !~ '^\d+$'
        or (entry.value #>> '{}')::integer > 14
    )
    -- Distinct days, so the order the emails go out in has one answer, and day
    -- zero present, so the sequence starts when the candidate is surfaced.
    or exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_requested_day_offsets) as entry
      group by (entry.value #>> '{}')
      having pg_catalog.count(*) > 1
    )
    or not exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_requested_day_offsets) as entry
      where (entry.value #>> '{}')::integer = 0
    )
    or (p_scope = 'step') <> (p_base_step_position is not null)
    or (p_base_step_position is not null
      and (p_base_step_position not between 1 and requested_count
        or p_base_version_id is null))
    or (p_feedback_reason_codes is not null
      and pg_catalog.jsonb_typeof(p_feedback_reason_codes) <> 'array')
    -- The chip vocabulary, stated once here and once in `@provena/domain`. A
    -- chip nobody offered is a hand-crafted post, not a complaint.
    or (feedback_codes is not null and (
      pg_catalog.array_length(feedback_codes, 1) > 6
      or exists (
        select 1
        from pg_catalog.unnest(feedback_codes) as entry(code)
        where entry.code not in (
          'inaccurate',
          'too_generic',
          'too_long',
          'weak_subject',
          'wrong_emphasis',
          'wrong_tone'
        )
      )
      or (
        select pg_catalog.count(distinct entry.code)
        from pg_catalog.unnest(feedback_codes) as entry(code)
      ) <> pg_catalog.array_length(feedback_codes, 1)
    ))
    or pg_catalog.length(coalesce(feedback_note, '')) > 2000
    or pg_catalog.length(coalesce(feedback_wanted, '')) > 2000
    -- A first draft has no copy to object to, so a complaint attached to one is
    -- a request nobody could have made through the form.
    or (p_base_version_id is null and (
      feedback_codes is not null
      or feedback_note is not null
      or feedback_wanted is not null
    ))
    -- PRD V1-OUT-39. A redraft states what was wrong before the agent runs.
    or (p_base_version_id is not null
      and feedback_codes is null and feedback_note is null)
  then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  select pg_catalog.array_agg(
    ((entry.value #>> '{}')::integer)::smallint
    order by (entry.value #>> '{}')::integer
  )
  into requested_offsets
  from pg_catalog.jsonb_array_elements(p_requested_day_offsets) as entry;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.status <> 'archived'::app.role_status
    and company_row.status = 'active'::app.company_status
  for share of role_row;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;

  -- PRD V1-OUT-27. Nothing is written against a Brain nobody approved, and the
  -- approved version is the one the copy is drafted from rather than whatever
  -- the Brain currently says.
  select brain_row.latest_approved_version_id, version_row.content_checksum
  into brain_version_id, brain_checksum
  from app.role_brains as brain_row
  join app.role_brain_versions as version_row
    on version_row.id = brain_row.latest_approved_version_id
  where brain_row.role_id = role_record.id
  for share of brain_row, version_row;

  if brain_version_id is null then
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  select brain_row.current_version_id, version_row.content_checksum
  into company_brain_version_id, company_brain_checksum
  from app.company_brains as brain_row
  join app.company_brain_versions as version_row
    on version_row.id = brain_row.current_version_id
  where brain_row.company_id = company_record.id
  for share of brain_row, version_row;

  if company_brain_version_id is null then
    return query select 'company_brain_pending'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  -- A Role with no readable job description still drafts. The publish
  -- checklist is where a missing one is reported; refusing here would stop a
  -- CPL drafting from an intake the Brain already covers.
  select version_row.* into jd_record
  from app.job_description_versions as version_row
  where version_row.id = role_record.current_job_description_id
    and version_row.role_id = role_record.id
    and version_row.fetch_status = 'succeeded'::app.work_status
  for share;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'campaign_copy_generation'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for share;

  if prompt_record.id is null then
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  request_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'roleId', role_record.id,
          'scope', p_scope,
          'baseVersionId', p_base_version_id,
          'baseStepPosition', p_base_step_position,
          'roleBrainVersionId', brain_version_id,
          'companyBrainVersionId', company_brain_version_id,
          'promptVersionId', prompt_record.id
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    'campaign_copy_draft:' || role_record.id::text,
    p_idempotency_key::text,
    request_hash,
    'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  )
  on conflict (scope, idempotency_key) do nothing;

  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = 'campaign_copy_draft:' || role_record.id::text
    and record_row.idempotency_key = p_idempotency_key::text
  for update;

  if idempotency_record.request_hash is distinct from request_hash then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  if idempotency_record.status = 'completed' then
    return query select
      'replayed'::text,
      idempotency_record.resource_id,
      (idempotency_record.response_json ->> 'jobId')::uuid,
      (idempotency_record.response_json ->> 'aiRunId')::uuid,
      (idempotency_record.response_json ->> 'outboxEventId')::uuid,
      (idempotency_record.response_json ->> 'campaignId')::uuid,
      role_record.id,
      company_record.id,
      true;
    return;
  end if;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.role_id = role_record.id
  for update;

  -- A campaign is opened by whichever comes first: writing copy, ordering a
  -- domain, or asking for a draft. `campaigns_role_id_key` keeps that to one.
  if campaign_record.id is null then
    created_campaign_id := pg_catalog.gen_random_uuid();
    insert into app.campaigns (
      id, company_id, role_id, status, created_by_member_id
    )
    values (
      created_campaign_id, company_record.id, role_record.id,
      'draft'::app.campaign_status, actor_record.id
    );

    select campaign_row.* into campaign_record
    from app.campaigns as campaign_row
    where campaign_row.id = created_campaign_id;
  elsif campaign_record.status in ('launched', 'paused', 'archived') then
    -- PRD V1-OUT-12. A launched campaign is sending, so its copy is settled
    -- until it is paused, and a paused one is resumed rather than redrafted
    -- underneath the version a client signed off.
    return query select 'campaign_locked'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, campaign_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  if p_base_version_id is not null and not exists (
    select 1
    from app.campaign_versions as version_row
    where version_row.id = p_base_version_id
      and version_row.campaign_id = campaign_record.id
  ) then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, campaign_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  -- The step a single-step redraft names is resolved against the base version
  -- rather than trusted from the caller, so a complaint can only point at a
  -- step that version actually has.
  if p_base_step_position is not null then
    select step_row.id into feedback_step_id
    from app.campaign_steps as step_row
    where step_row.campaign_version_id = p_base_version_id
      and step_row.position = p_base_step_position;

    if feedback_step_id is null then
      return query select 'invalid_request'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, campaign_record.id, role_record.id,
        company_record.id, false;
      return;
    end if;
  end if;

  -- The partial unique index refuses the second of two concurrent requests;
  -- this reads the same fact so the ordinary second press is a named refusal
  -- rather than a constraint violation the caller has to decode.
  if exists (
    select 1
    from app.campaign_copy_drafts as draft_row
    where draft_row.campaign_id = campaign_record.id
      and draft_row.status in ('pending', 'processing')
  ) then
    return query select 'draft_in_flight'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, campaign_record.id, role_record.id,
      company_record.id, false;
    return;
  end if;

  -- PRD V1-OUT-39. The complaint is written before the draft that carries it,
  -- because the draft's foreign key points at it. `reason_code` carries the
  -- first chip so a reader with no interest in the rest still sees a reason;
  -- the whole set is kept in `structured_feedback_json` whatever the count,
  -- rather than only when more than one was picked, so exactly one column is
  -- authoritative for what was chosen.
  if feedback_codes is not null or feedback_note is not null then
    created_feedback_id := pg_catalog.gen_random_uuid();
    insert into app.feedback_events (
      id, company_id, role_id, campaign_version_id, campaign_step_id, kind,
      reason_code, reason_text, structured_feedback_json, actor_kind,
      actor_member_id, occurred_at, source_type, source_id
    ) values (
      created_feedback_id,
      company_record.id,
      role_record.id,
      p_base_version_id,
      feedback_step_id,
      'copy_redraft'::app.feedback_kind,
      feedback_codes[1],
      feedback_note,
      pg_catalog.jsonb_build_object(
        'complaints',
        pg_catalog.to_jsonb(coalesce(feedback_codes, array[]::text[])),
        'wantedInstead', feedback_wanted
      ),
      'member'::app.actor_kind,
      actor_record.id,
      pg_catalog.transaction_timestamp(),
      'campaign_copy_draft',
      created_draft_id
    );
  end if;

  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json
  ) values (
    created_ai_run_id,
    'campaign_copy_generation',
    prompt_record.id,
    prompt_record.provider,
    prompt_record.model_default,
    'pending'::app.work_status,
    p_idempotency_key::text,
    pg_catalog.jsonb_build_object(
      'campaignId', campaign_record.id,
      'roleId', role_record.id,
      'scope', p_scope,
      'roleBrainVersionId', brain_version_id,
      'companyBrainVersionId', company_brain_version_id,
      'jobDescriptionVersionId', jd_record.id,
      'feedbackEventId', created_feedback_id,
      'promptVersionId', prompt_record.id,
      'schemaVersion', 1
    )
  );

  insert into app.ai_run_sources (
    ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
  )
  values
    (created_ai_run_id, 0, 'role_brain_version', brain_version_id,
      brain_checksum, 'role_brain_version'),
    (created_ai_run_id, 1, 'company_brain_version', company_brain_version_id,
      company_brain_checksum, 'company_brain_version');

  if jd_record.id is not null then
    insert into app.ai_run_sources (
      ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
    ) values (
      created_ai_run_id, 2, 'job_description_version', jd_record.id,
      jd_record.content_checksum, 'job_description_version'
    );
  end if;

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id
  ) values (
    created_job_id,
    'draft-campaign-copy-v1',
    'bulk',
    'campaign_copy_draft',
    created_draft_id,
    'pending'::app.work_status,
    1,
    p_idempotency_key::text,
    pg_catalog.jsonb_build_object(
      'draftId', created_draft_id,
      'aiRunId', created_ai_run_id,
      'campaignId', campaign_record.id,
      'roleId', role_record.id,
      'companyId', company_record.id,
      'promptVersionId', prompt_record.id
    ),
    p_correlation_id
  );

  insert into app.campaign_copy_drafts (
    id, campaign_id, role_id, company_id, scope, base_version_id,
    base_step_position, requested_step_count, requested_day_offsets,
    job_run_id, ai_run_id, feedback_event_id, role_brain_version_id,
    company_brain_version_id, job_description_version_id, trigger_kind,
    correlation_id, created_by_member_id
  ) values (
    created_draft_id,
    campaign_record.id,
    role_record.id,
    company_record.id,
    p_scope,
    p_base_version_id,
    p_base_step_position,
    requested_count,
    requested_offsets,
    created_job_id,
    created_ai_run_id,
    created_feedback_id,
    brain_version_id,
    company_brain_version_id,
    jd_record.id,
    p_trigger_kind,
    p_correlation_id,
    actor_record.id
  );

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    created_outbox_id,
    'campaign',
    campaign_record.id,
    'provena/campaign-copy.draft.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', created_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'recordId', created_job_id
    ),
    1,
    'campaign-copy.draft.requested.v1:' || created_job_id::text,
    p_correlation_id
  );

  -- The copy itself is client-confidential and the complaint quotes it, so
  -- neither is audited. What is recorded is that a draft was asked for, against
  -- which versions, and which feedback row carries the reason.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'campaign.copy_draft_requested',
    'campaign_copy_draft',
    created_draft_id,
    'member'::app.actor_kind,
    actor_record.id,
    p_correlation_id,
    null,
    pg_catalog.jsonb_build_object(
      'campaignId', campaign_record.id,
      'roleId', role_record.id,
      'scope', p_scope,
      'triggerKind', p_trigger_kind,
      'requestedStepCount', requested_count,
      'jobId', created_job_id,
      'aiRunId', created_ai_run_id,
      'outboxEventId', created_outbox_id,
      'feedbackEventId', created_feedback_id,
      'roleBrainVersionId', brain_version_id,
      'companyBrainVersionId', company_brain_version_id,
      'jobDescriptionVersionId', jd_record.id
    ),
    pg_catalog.transaction_timestamp()
  );

  update app.idempotency_records as record_row
  set
    status = 'completed',
    resource_type = 'campaign_copy_draft',
    resource_id = created_draft_id,
    response_json = pg_catalog.jsonb_build_object(
      'campaignId', campaign_record.id,
      'jobId', created_job_id,
      'aiRunId', created_ai_run_id,
      'outboxEventId', created_outbox_id
    ),
    completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  return query select 'created'::text, created_draft_id, created_job_id,
    created_ai_run_id, created_outbox_id, campaign_record.id, role_record.id,
    company_record.id, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- Claiming a draft, with the complaint reloaded
-- ---------------------------------------------------------------------------

drop function private.claim_campaign_copy_draft(uuid);

-- Worker-only, and the only place the sources and the complaint are read.
-- Everything the prompt needs is loaded here rather than carried in the event:
-- the Brains' item text, the job description, the mailboxes' names and titles,
-- the requested days, and what the CPL said was wrong with the copy.
--
-- It returns one row per source line, the way `claim_role_brain_generation`
-- returns one row per transcript line, because a set of rows is what a claim
-- over heterogeneous sources honestly is. The repository regroups them.
create function private.claim_campaign_copy_draft(p_job_id uuid)
returns table (
  outcome text,
  job_id uuid,
  draft_id uuid,
  ai_run_id uuid,
  campaign_id uuid,
  role_id uuid,
  company_id uuid,
  prompt_version_id uuid,
  provider text,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  schema_version integer,
  scope text,
  base_step_position smallint,
  requested_day_offsets smallint[],
  role_title text,
  company_name text,
  company_domain text,
  job_description_source_url text,
  job_description_text text,
  redraft_complaints text[],
  redraft_note text,
  redraft_wanted text,
  source_kind text,
  source_ordinal integer,
  source_section text,
  source_text text
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  draft_record app.campaign_copy_drafts%rowtype;
  ai_record app.ai_runs%rowtype;
  feedback_record app.feedback_events%rowtype;
  complaint_codes text[];
  wanted_instead text;
begin
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'draft-campaign-copy-v1'
    and job_row.subject_type = 'campaign_copy_draft'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text,
      null::text, null::jsonb, null::integer, null::text, null::smallint,
      null::smallint[], null::text, null::text, null::text, null::text,
      null::text, null::text[], null::text, null::text, null::text,
      null::integer, null::text, null::text;
    return;
  end if;

  if job_record.status = 'succeeded'::app.work_status then
    return query select 'already_completed'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text,
      null::text, null::text, null::jsonb, null::integer, null::text,
      null::smallint, null::smallint[], null::text, null::text, null::text,
      null::text, null::text, null::text[], null::text, null::text, null::text,
      null::integer, null::text, null::text;
    return;
  end if;

  if job_record.status <> 'pending'::app.work_status then
    return query select 'stale'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text,
      null::text, null::jsonb, null::integer, null::text, null::smallint,
      null::smallint[], null::text, null::text, null::text, null::text,
      null::text, null::text[], null::text, null::text, null::text,
      null::integer, null::text, null::text;
    return;
  end if;

  -- A retryable failure returns the job to `pending` and deliberately leaves
  -- the draft `processing`, because it is still in flight and the one-active
  -- index has to keep saying so. The job's own status is the fence.
  select draft_row.* into draft_record
  from app.campaign_copy_drafts as draft_row
  where draft_row.id = job_record.subject_id
    and draft_row.job_run_id = job_record.id
    and draft_row.status in ('pending', 'processing')
  for update;

  select ai_row.* into ai_record
  from app.ai_runs as ai_row
  where ai_row.id = draft_record.ai_run_id
    and ai_row.status = 'pending'::app.work_status
  for update;

  if draft_record.id is null or ai_record.id is null then
    return query select 'stale'::text, job_record.id, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text,
      null::text, null::jsonb, null::integer, null::text, null::smallint,
      null::smallint[], null::text, null::text, null::text, null::text,
      null::text, null::text[], null::text, null::text, null::text,
      null::integer, null::text, null::text;
    return;
  end if;

  -- The complaint is read here rather than carried in the event: it is
  -- commentary on a message body and routinely quotes one, and Inngest persists
  -- event data and step inputs.
  if draft_record.feedback_event_id is not null then
    select feedback_row.* into feedback_record
    from app.feedback_events as feedback_row
    where feedback_row.id = draft_record.feedback_event_id
      and feedback_row.kind = 'copy_redraft'::app.feedback_kind;

    select pg_catalog.array_agg(
      entry.value #>> '{}' order by entry.ordinality
    )
    into complaint_codes
    from pg_catalog.jsonb_array_elements(
      case
        when pg_catalog.jsonb_typeof(
          feedback_record.structured_feedback_json -> 'complaints'
        ) = 'array'
          then feedback_record.structured_feedback_json -> 'complaints'
        else '[]'::jsonb
      end
    ) with ordinality as entry(value, ordinality);

    wanted_instead := feedback_record.structured_feedback_json
      ->> 'wantedInstead';
  end if;

  update app.job_runs as job_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = null
  where job_row.id = job_record.id;

  update app.ai_runs as ai_row
  set status = 'processing'::app.work_status,
    started_at = coalesce(ai_row.started_at, pg_catalog.transaction_timestamp()),
    error_code = null,
    error_detail = null
  where ai_row.id = ai_record.id;

  update app.campaign_copy_drafts as draft_row
  set status = 'processing',
    lock_version = draft_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where draft_row.id = draft_record.id;

  return query
  select
    'claimed'::text,
    job_record.id,
    draft_record.id,
    ai_record.id,
    draft_record.campaign_id,
    draft_record.role_id,
    draft_record.company_id,
    prompt_row.id,
    prompt_row.provider,
    ai_record.model,
    prompt_row.prompt_template,
    prompt_row.output_schema_json,
    1,
    draft_record.scope,
    draft_record.base_step_position,
    draft_record.requested_day_offsets,
    role_row.title,
    company_row.name,
    company_row.primary_domain::text,
    jd_row.source_url,
    jd_row.effective_text,
    complaint_codes,
    feedback_record.reason_text,
    wanted_instead,
    source_row.source_kind,
    source_row.source_ordinal,
    source_row.source_section,
    source_row.source_text
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  join app.ai_prompt_versions as prompt_row
    on prompt_row.id = ai_record.prompt_version_id
  left join app.job_description_versions as jd_row
    on jd_row.id = draft_record.job_description_version_id
  -- One flattened source set. The order is stable so the prompt a retry builds
  -- is the prompt the first attempt built.
  left join lateral (
    select
      'role_brain'::text as source_kind,
      item_row.ordinal as source_ordinal,
      item_row.section as source_section,
      item_row.display_text as source_text
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = draft_record.role_brain_version_id
    union all
    select
      'company_brain'::text,
      item_row.ordinal,
      item_row.section,
      item_row.display_text
    from app.company_brain_items as item_row
    where item_row.company_brain_version_id
      = draft_record.company_brain_version_id
    union all
    select
      'mailbox'::text,
      inbox_row.assigned_at_ordinal,
      'sender'::text,
      inbox_row.sender_name || ' -- ' || inbox_row.title
    from (
      select
        pg_catalog.btrim(
          coalesce(mailbox_row.first_name, '') || ' '
            || coalesce(mailbox_row.last_name, '')
        ) as sender_name,
        mailbox_row.title,
        (pg_catalog.row_number() over (
          order by mailbox_row.created_at, mailbox_row.id
        ))::integer as assigned_at_ordinal
      -- A mailbox belongs to a sending domain and the domain belongs to the
      -- Role, so ownership is reached through the domain rather than a column
      -- on the mailbox. A retired domain takes its mailboxes with it.
      from app.sending_inboxes as mailbox_row
      inner join app.sending_domains as domain_row
        on domain_row.id = mailbox_row.sending_domain_id
      where domain_row.role_id = draft_record.role_id
        and domain_row.retired_at is null
        and mailbox_row.retired_at is null
    ) as inbox_row
    -- A base version's steps are the material a redraft rewrites; a first
    -- draft has none and the lateral simply returns fewer rows.
    union all
    select
      'base_step'::text,
      step_row.position::integer,
      case when step_row.position = 1 then 'subject' else 'body' end,
      coalesce(step_row.subject_template || E'\n', '') || step_row.body_template
    from app.campaign_steps as step_row
    where step_row.campaign_version_id = draft_record.base_version_id
  ) as source_row on true
  where role_row.id = draft_record.role_id
    and company_row.id = draft_record.company_id
  order by source_row.source_kind, source_row.source_section,
    source_row.source_ordinal;
end
$function$;

-- ---------------------------------------------------------------------------
-- What the Sequence card shows while a draft runs, and after one fails
-- ---------------------------------------------------------------------------

-- `screens.md` A and SC2/SC3. The two drafting rows of the collapsed card are
-- facts about the latest draft rather than about the stored sequence, so they
-- are read separately from `load_campaign_sequence` and the two halves fail
-- independently: a draft state that cannot be read leaves the copy standing.
--
-- No copy and no complaint crosses this boundary. What it answers is which
-- state the card is in, and which versions the draft was written against.
create function private.load_campaign_copy_draft_state(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  draft_id uuid,
  status text,
  error_code text,
  scope text,
  base_step_position smallint,
  trigger_kind text,
  created_at timestamptz,
  completed_at timestamptz,
  produced_version_id uuid,
  role_brain_version_number integer,
  company_brain_version_number integer,
  job_description_version_number integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::text,
      null::text, null::text, null::smallint, null::text, null::timestamptz,
      null::timestamptz, null::uuid, null::integer, null::integer,
      null::integer;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.status <> 'archived'::app.role_status
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::text,
      null::text, null::text, null::smallint, null::text, null::timestamptz,
      null::timestamptz, null::uuid, null::integer, null::integer,
      null::integer;
    return;
  end if;

  -- A Role nothing has ever drafted answers `loaded` with an empty draft rather
  -- than a refusal: having no draft is a state the card draws.
  return query
  select
    'loaded'::text,
    draft_row.id,
    draft_row.status,
    draft_row.error_code,
    draft_row.scope,
    draft_row.base_step_position,
    draft_row.trigger_kind,
    draft_row.created_at,
    draft_row.completed_at,
    draft_row.produced_version_id,
    role_version_row.version_number,
    company_version_row.version_number,
    jd_row.version_number
  from (select 1) as anchor
  left join lateral (
    select latest_row.*
    from app.campaign_copy_drafts as latest_row
    where latest_row.role_id = role_record.id
    order by latest_row.created_at desc, latest_row.id desc
    limit 1
  ) as draft_row on true
  left join app.role_brain_versions as role_version_row
    on role_version_row.id = draft_row.role_brain_version_id
  left join app.company_brain_versions as company_version_row
    on company_version_row.id = draft_row.company_brain_version_id
  left join app.job_description_versions as jd_row
    on jd_row.id = draft_row.job_description_version_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.request_campaign_copy_draft(
    uuid, uuid, uuid, text, uuid, smallint, jsonb, text, jsonb, text, text,
    uuid, uuid
  ),
  private.claim_campaign_copy_draft(uuid),
  private.load_campaign_copy_draft_state(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.request_campaign_copy_draft(
    uuid, uuid, uuid, text, uuid, smallint, jsonb, text, jsonb, text, text,
    uuid, uuid
  ),
  private.load_campaign_copy_draft_state(uuid, uuid, uuid)
to provena_web;

grant execute on function private.claim_campaign_copy_draft(uuid)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904140000', '20260827114317', null);

reset search_path;
reset role;

commit;
