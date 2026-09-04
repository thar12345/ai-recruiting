begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $strategy_agent_preflight$
begin
  if exists (
    select 1
    from app.job_runs job_row
    where job_row.job_type in (
        'generate-strategy-v1', 'respond-to-strategy-message-v1'
      )
      and job_row.subject_type = 'strategy'
      and job_row.status in ('pending', 'processing')
    group by job_row.subject_id
    having pg_catalog.count(*) > 1
  ) then
    raise exception using errcode = '23514',
      message = 'Strategy agent preflight found duplicate active A4 work.';
  end if;
end
$strategy_agent_preflight$;

do $strategy_agent_policy$
declare
  policy_id constant uuid := 'a4000000-0000-4000-8000-000000000002';
  policy_definition jsonb := pg_catalog.jsonb_build_object(
    'capability', 'strategy_agent_response',
    'dailySubmissionLimit', 25,
    'versionNumber', 1
  );
  expected_hash text;
  existing app.strategy_ai_submission_policies%rowtype;
begin
  expected_hash := pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(policy_definition::text, 'UTF8'), 'sha256'
    ),
    'hex'
  );
  if expected_hash <>
    '43c2bea7a63fe7ca1c5b9aba34bc0d94936b0117cb9f7f680b3328e640c6018a'
  then
    raise exception using errcode = '23514',
      message = 'Strategy agent submission policy hash changed.';
  end if;

  select policy_row.* into existing
  from app.strategy_ai_submission_policies policy_row
  where policy_row.capability = 'strategy_agent_response'
    and policy_row.version_number = 1;

  if existing.id is not null then
    if existing.id is distinct from policy_id
      or existing.daily_submission_limit <> 25
      or existing.definition_hash is distinct from expected_hash
      or existing.activated_at is null
      or existing.retired_at is not null then
      raise exception using errcode = '23514',
        message = 'Strategy agent submission policy conflicts with the reviewed seed.';
    end if;
  else
    insert into app.strategy_ai_submission_policies (
      id, capability, version_number, daily_submission_limit,
      definition_hash, activated_at
    ) values (
      policy_id, 'strategy_agent_response', 1, 25, expected_hash,
      pg_catalog.transaction_timestamp()
    );
  end if;
end
$strategy_agent_policy$;

create table app.strategy_conversations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  strategy_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_conversations_pkey primary key (id),
  constraint strategy_conversations_strategy_key unique (strategy_id),
  constraint strategy_conversations_strategy_role_company_key unique (
    strategy_id, role_id, company_id
  ),
  constraint strategy_conversations_scope_key unique (
    id, strategy_id, role_id, company_id
  ),
  constraint strategy_conversations_strategy_scope_fkey
    foreign key (strategy_id, role_id, company_id)
    references app.strategies (id, role_id, company_id) on delete restrict,
  constraint strategy_conversations_creator_fkey
    foreign key (created_by_member_id)
    references app.members (id) on delete restrict
);

create table app.strategy_messages (
  id uuid not null default pg_catalog.gen_random_uuid(),
  conversation_id uuid not null,
  strategy_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  sequence_number integer not null,
  message_schema_version integer not null,
  message_role text not null,
  content text not null,
  member_id uuid,
  ai_run_id uuid,
  assistant_kind text,
  refusal_topic text,
  warning_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_messages_pkey primary key (id),
  constraint strategy_messages_sequence_key unique (
    conversation_id, sequence_number
  ),
  constraint strategy_messages_scope_key unique (
    id, conversation_id, strategy_id, role_id, company_id
  ),
  constraint strategy_messages_schema_check check (
    message_schema_version = 1
  ),
  constraint strategy_messages_sequence_check check (sequence_number >= 1),
  constraint strategy_messages_actor_shape_check check (
    (
      message_role = 'member'
      and member_id is not null
      and ai_run_id is null
      and assistant_kind is null
      and refusal_topic is null
      and warning_code is null
      and content is not distinct from private.normalize_strategy_reason(content)
    )
    or (
      message_role = 'assistant'
      and member_id is null
      and ai_run_id is not null
      and assistant_kind in (
        'grounded_explanation', 'pushback_warning',
        'out_of_scope_refusal', 'proposed_change'
      )
      and content = pg_catalog.normalize(content, 'NFC')
      and content = pg_catalog.btrim(content)
      and pg_catalog.char_length(content) between 1 and 4000
      and content !~ '[[:cntrl:]]'
      and (
        (
          assistant_kind = 'out_of_scope_refusal'
          and refusal_topic is not null
          and refusal_topic in (
            'rejection_diagnosis', 'feedback_corpus_analysis',
            'pipeline_performance', 'candidate_or_sourcing_execution',
            'outreach_or_messaging', 'unrelated'
          )
        )
        or (assistant_kind <> 'out_of_scope_refusal' and refusal_topic is null)
      )
      and (
        (assistant_kind = 'pushback_warning'
          and warning_code is not null
          and warning_code = 'brain_contradiction')
        or (assistant_kind <> 'pushback_warning' and warning_code is null)
      )
    )
  ),
  constraint strategy_messages_conversation_scope_fkey
    foreign key (conversation_id, strategy_id, role_id, company_id)
    references app.strategy_conversations (
      id, strategy_id, role_id, company_id
    ) on delete restrict,
  constraint strategy_messages_member_fkey
    foreign key (member_id) references app.members (id) on delete restrict,
  constraint strategy_messages_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict
);

create unique index strategy_messages_ai_run_key
on app.strategy_messages (ai_run_id)
where ai_run_id is not null;

create table app.strategy_agent_turns (
  job_run_id uuid not null,
  conversation_id uuid not null,
  strategy_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  member_message_id uuid not null,
  base_strategy_version_id uuid not null,
  base_strategy_content_checksum text not null,
  base_strategy_grounding_checksum text not null,
  base_strategy_lock_version bigint not null,
  role_brain_id uuid not null,
  role_brain_version_id uuid not null,
  role_brain_content_checksum text not null,
  role_brain_lock_version bigint not null,
  company_brain_id uuid not null,
  company_brain_version_id uuid not null,
  company_brain_content_checksum text not null,
  company_brain_lock_version bigint not null,
  message_history_through_sequence_number integer not null,
  strategy_history_through_version_number integer not null,
  history_manifest_checksum text not null,
  input_as_of_date date not null,
  input_company_name text not null,
  input_role_title text not null,
  input_envelope_checksum text not null,
  input_utf8_byte_count integer not null,
  input_code_point_count integer not null,
  requester_member_id uuid not null,
  prompt_version_id uuid not null,
  prompt_schema_hash text not null,
  submission_policy_id uuid not null,
  initial_outbox_event_id uuid not null,
  predecessor_job_run_id uuid,
  result_assistant_message_id uuid,
  result_proposal_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_agent_turns_pkey primary key (job_run_id),
  constraint strategy_agent_turns_predecessor_key unique (
    predecessor_job_run_id
  ),
  constraint strategy_agent_turns_result_message_key unique (
    result_assistant_message_id
  ),
  constraint strategy_agent_turns_result_proposal_key unique (
    result_proposal_id
  ),
  constraint strategy_agent_turns_bounds_check check (
    base_strategy_lock_version >= 0
    and role_brain_lock_version >= 0
    and company_brain_lock_version >= 0
    and message_history_through_sequence_number between 1 and 1000
    and strategy_history_through_version_number between 1 and 1000
    and base_strategy_content_checksum ~ '^[0-9a-f]{64}$'
    and base_strategy_grounding_checksum ~ '^[0-9a-f]{64}$'
    and role_brain_content_checksum ~ '^[0-9a-f]{64}$'
    and company_brain_content_checksum ~ '^[0-9a-f]{64}$'
    and history_manifest_checksum ~ '^[0-9a-f]{64}$'
    and input_envelope_checksum ~ '^[0-9a-f]{64}$'
    and pg_catalog.btrim(input_company_name) = input_company_name
    and pg_catalog.normalize(input_company_name,'NFC') = input_company_name
    and pg_catalog.char_length(input_company_name) between 1 and 500
    and pg_catalog.btrim(input_role_title) = input_role_title
    and pg_catalog.normalize(input_role_title,'NFC') = input_role_title
    and pg_catalog.char_length(input_role_title) between 1 and 500
    and prompt_schema_hash ~ '^[0-9a-f]{64}$'
    and input_utf8_byte_count between 1 and 900000
    and input_code_point_count between 1 and 250000
  ),
  constraint strategy_agent_turns_job_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint strategy_agent_turns_conversation_scope_fkey
    foreign key (conversation_id, strategy_id, role_id, company_id)
    references app.strategy_conversations (
      id, strategy_id, role_id, company_id
    ) on delete restrict,
  constraint strategy_agent_turns_member_message_scope_fkey
    foreign key (
      member_message_id, conversation_id, strategy_id, role_id, company_id
    ) references app.strategy_messages (
      id, conversation_id, strategy_id, role_id, company_id
    ) on delete restrict,
  constraint strategy_agent_turns_strategy_scope_fkey
    foreign key (strategy_id, role_id, company_id)
    references app.strategies (id, role_id, company_id) on delete restrict,
  constraint strategy_agent_turns_base_version_fkey
    foreign key (
      base_strategy_version_id, strategy_id, role_id, company_id,
      base_strategy_content_checksum
    ) references app.strategy_versions (
      id, strategy_id, role_id, company_id, content_checksum
    ) on delete restrict,
  constraint strategy_agent_turns_role_brain_scope_fkey
    foreign key (role_brain_id, role_id)
    references app.role_brains (id, role_id) on delete restrict,
  constraint strategy_agent_turns_role_version_fkey
    foreign key (role_brain_version_id, role_brain_id)
    references app.role_brain_versions (id, role_brain_id) on delete restrict,
  constraint strategy_agent_turns_company_brain_scope_fkey
    foreign key (company_brain_id, company_id)
    references app.company_brains (id, company_id) on delete restrict,
  constraint strategy_agent_turns_company_version_fkey
    foreign key (company_brain_version_id, company_brain_id)
    references app.company_brain_versions (id, company_brain_id) on delete restrict,
  constraint strategy_agent_turns_requester_fkey
    foreign key (requester_member_id)
    references app.members (id) on delete restrict,
  constraint strategy_agent_turns_prompt_fkey
    foreign key (prompt_version_id, prompt_schema_hash)
    references app.ai_prompt_versions (id, schema_hash) on delete restrict,
  constraint strategy_agent_turns_policy_fkey
    foreign key (submission_policy_id)
    references app.strategy_ai_submission_policies (id) on delete restrict,
  constraint strategy_agent_turns_initial_outbox_fkey
    foreign key (initial_outbox_event_id)
    references app.outbox_events (id) on delete restrict,
  constraint strategy_agent_turns_predecessor_fkey
    foreign key (predecessor_job_run_id)
    references app.strategy_agent_turns (job_run_id) on delete restrict,
  constraint strategy_agent_turns_result_message_fkey
    foreign key (result_assistant_message_id)
    references app.strategy_messages (id)
    on delete restrict deferrable initially deferred
);

create unique index strategy_agent_turns_one_lineage_result_idx
on app.strategy_agent_turns (member_message_id)
where result_assistant_message_id is not null;

create index strategy_agent_turns_strategy_created_idx
on app.strategy_agent_turns (strategy_id, created_at desc);

create index strategy_agent_turns_conversation_created_idx
on app.strategy_agent_turns (conversation_id, created_at desc);

create table app.strategy_message_sources (
  id uuid not null default pg_catalog.gen_random_uuid(),
  strategy_agent_turn_id uuid not null,
  assistant_message_id uuid not null,
  claim_key text not null,
  source_ordinal integer not null,
  source_kind text not null,
  role_brain_version_id uuid,
  role_brain_item_id uuid,
  company_brain_version_id uuid,
  company_brain_item_id uuid,
  strategy_version_id uuid,
  strategy_block_kind text,
  strategy_item_key text,
  member_message_id uuid,
  content_checksum text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_message_sources_pkey primary key (id),
  constraint strategy_message_sources_identity_key unique (
    assistant_message_id, claim_key, source_ordinal
  ),
  constraint strategy_message_sources_key_check check (
    claim_key ~ '^[a-z][a-z0-9_]{0,63}$'
    and (
      strategy_item_key is null
      or strategy_item_key ~ '^[a-z][a-z0-9_]{0,63}$'
    )
  ),
  constraint strategy_message_sources_bounds_check check (
    source_ordinal between 0 and 99
    and content_checksum ~ '^[0-9a-f]{64}$'
  ),
  constraint strategy_message_sources_xor_check check (
    (
      source_kind = 'role_brain_item'
      and role_brain_version_id is not null
      and role_brain_item_id is not null
      and company_brain_version_id is null
      and company_brain_item_id is null
      and strategy_version_id is null
      and strategy_block_kind is null
      and strategy_item_key is null
      and member_message_id is null
    ) or (
      source_kind = 'company_brain_item'
      and role_brain_version_id is null
      and role_brain_item_id is null
      and company_brain_version_id is not null
      and company_brain_item_id is not null
      and strategy_version_id is null
      and strategy_block_kind is null
      and strategy_item_key is null
      and member_message_id is null
    ) or (
      source_kind = 'strategy_item'
      and role_brain_version_id is null
      and role_brain_item_id is null
      and company_brain_version_id is null
      and company_brain_item_id is null
      and strategy_version_id is not null
      and strategy_block_kind in ('filters', 'criteria')
      and strategy_item_key is not null
      and member_message_id is null
    ) or (
      source_kind = 'member_message'
      and role_brain_version_id is null
      and role_brain_item_id is null
      and company_brain_version_id is null
      and company_brain_item_id is null
      and strategy_version_id is null
      and strategy_block_kind is null
      and strategy_item_key is null
      and member_message_id is not null
    )
  ),
  constraint strategy_message_sources_turn_fkey
    foreign key (strategy_agent_turn_id)
    references app.strategy_agent_turns (job_run_id) on delete restrict,
  constraint strategy_message_sources_assistant_fkey
    foreign key (assistant_message_id)
    references app.strategy_messages (id) on delete restrict,
  constraint strategy_message_sources_role_item_fkey
    foreign key (role_brain_item_id, role_brain_version_id)
    references app.role_brain_items (id, role_brain_version_id)
    on delete restrict,
  constraint strategy_message_sources_company_item_fkey
    foreign key (company_brain_item_id, company_brain_version_id)
    references app.company_brain_items (id, company_brain_version_id)
    on delete restrict,
  constraint strategy_message_sources_strategy_version_fkey
    foreign key (strategy_version_id)
    references app.strategy_versions (id) on delete restrict,
  constraint strategy_message_sources_member_message_fkey
    foreign key (member_message_id)
    references app.strategy_messages (id) on delete restrict
);

create table app.strategy_change_proposals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  proposal_schema_version integer not null,
  strategy_agent_turn_id uuid not null,
  conversation_id uuid not null,
  strategy_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  member_message_id uuid not null,
  assistant_message_id uuid not null,
  ai_run_id uuid not null,
  base_strategy_version_id uuid not null,
  base_strategy_content_checksum text not null,
  base_strategy_grounding_checksum text not null,
  base_strategy_lock_version bigint not null,
  changed_blocks text[] not null,
  proposed_filters_json jsonb,
  proposed_criteria_json jsonb,
  readable_diff_json jsonb not null,
  diff_checksum text not null,
  proposal_checksum text not null,
  requires_warning_acknowledgement boolean not null,
  status text not null,
  resolution_code text,
  resolved_by_member_id uuid,
  resolved_at timestamptz,
  applied_strategy_version_id uuid,
  feedback_event_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_change_proposals_pkey primary key (id),
  constraint strategy_change_proposals_assistant_key unique (
    assistant_message_id
  ),
  constraint strategy_change_proposals_assistant_scope_key unique (
    assistant_message_id, conversation_id, strategy_id, role_id, company_id
  ),
  constraint strategy_change_proposals_schema_check check (
    proposal_schema_version = 1
  ),
  constraint strategy_change_proposals_changed_blocks_check check (
    changed_blocks in (
      array['filters']::text[], array['criteria']::text[],
      array['filters','criteria']::text[]
    )
    and ('filters' = any(changed_blocks))
      = (proposed_filters_json is not null)
    and ('criteria' = any(changed_blocks))
      = (proposed_criteria_json is not null)
  ),
  constraint strategy_change_proposals_checksum_check check (
    base_strategy_lock_version >= 0
    and base_strategy_content_checksum ~ '^[0-9a-f]{64}$'
    and base_strategy_grounding_checksum ~ '^[0-9a-f]{64}$'
    and diff_checksum ~ '^[0-9a-f]{64}$'
    and proposal_checksum ~ '^[0-9a-f]{64}$'
  ),
  constraint strategy_change_proposals_status_check check (
    status in ('pending','confirmed','rejected','stale','no_change')
  ),
  constraint strategy_change_proposals_resolution_check check (
    (
      status = 'pending'
      and resolution_code is null
      and resolved_by_member_id is null
      and resolved_at is null
      and applied_strategy_version_id is null
      and feedback_event_id is null
    ) or (
      status = 'confirmed'
      and resolution_code = 'member_confirmed'
      and resolved_by_member_id is not null
      and resolved_at is not null
      and applied_strategy_version_id is not null
      and feedback_event_id is not null
    ) or (
      status = 'rejected'
      and resolution_code = 'member_rejected'
      and resolved_by_member_id is not null
      and resolved_at is not null
      and applied_strategy_version_id is null
      and feedback_event_id is null
    ) or (
      status = 'stale'
      and resolution_code in ('base_stale','upstream_stale')
      and resolved_by_member_id is not null
      and resolved_at is not null
      and applied_strategy_version_id is null
      and feedback_event_id is null
    ) or (
      status = 'no_change'
      and resolution_code = 'normalized_no_change'
      and resolved_at is not null
      and applied_strategy_version_id is null
      and feedback_event_id is null
    )
  ),
  constraint strategy_change_proposals_turn_fkey
    foreign key (strategy_agent_turn_id)
    references app.strategy_agent_turns (job_run_id) on delete restrict,
  constraint strategy_change_proposals_conversation_scope_fkey
    foreign key (conversation_id, strategy_id, role_id, company_id)
    references app.strategy_conversations (
      id, strategy_id, role_id, company_id
    ) on delete restrict,
  constraint strategy_change_proposals_member_message_scope_fkey
    foreign key (
      member_message_id, conversation_id, strategy_id, role_id, company_id
    ) references app.strategy_messages (
      id, conversation_id, strategy_id, role_id, company_id
    ) on delete restrict,
  constraint strategy_change_proposals_assistant_message_scope_fkey
    foreign key (
      assistant_message_id, conversation_id, strategy_id, role_id, company_id
    ) references app.strategy_messages (
      id, conversation_id, strategy_id, role_id, company_id
    ) on delete restrict,
  constraint strategy_change_proposals_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint strategy_change_proposals_base_version_fkey
    foreign key (
      base_strategy_version_id, strategy_id, role_id, company_id,
      base_strategy_content_checksum
    ) references app.strategy_versions (
      id, strategy_id, role_id, company_id, content_checksum
    ) on delete restrict,
  constraint strategy_change_proposals_resolver_fkey
    foreign key (resolved_by_member_id)
    references app.members (id) on delete restrict,
  constraint strategy_change_proposals_applied_version_fkey
    foreign key (applied_strategy_version_id)
    references app.strategy_versions (id)
    on delete restrict deferrable initially deferred,
  constraint strategy_change_proposals_feedback_fkey
    foreign key (feedback_event_id)
    references app.feedback_events (id)
    on delete restrict deferrable initially deferred
);

alter table app.strategy_agent_turns
  add constraint strategy_agent_turns_result_proposal_fkey
  foreign key (result_proposal_id)
  references app.strategy_change_proposals (id)
  on delete restrict deferrable initially deferred;

create index strategy_change_proposals_conversation_created_idx
on app.strategy_change_proposals (conversation_id, created_at desc);

create index strategy_change_proposals_pending_strategy_idx
on app.strategy_change_proposals (strategy_id, created_at desc)
where status = 'pending';

alter table app.strategy_content_sources
  add column member_message_id uuid;

alter table app.strategy_content_sources
  drop constraint strategy_content_sources_source_xor_check,
  add constraint strategy_content_sources_source_xor_check check (
    (
      source_kind = 'role_brain_item'
      and role_brain_version_id is not null
      and role_brain_item_id is not null
      and company_brain_version_id is null
      and company_brain_item_id is null
      and member_message_id is null
    ) or (
      source_kind = 'company_brain_item'
      and role_brain_version_id is null
      and role_brain_item_id is null
      and company_brain_version_id is not null
      and company_brain_item_id is not null
      and member_message_id is null
    ) or (
      source_kind = 'human_reason'
      and role_brain_version_id is null
      and role_brain_item_id is null
      and company_brain_version_id is null
      and company_brain_item_id is null
      and member_message_id is null
    ) or (
      source_kind = 'member_message'
      and role_brain_version_id is null
      and role_brain_item_id is null
      and company_brain_version_id is null
      and company_brain_item_id is null
      and member_message_id is not null
    )
  ),
  add constraint strategy_content_sources_member_message_fkey
    foreign key (member_message_id)
    references app.strategy_messages (id) on delete restrict;

alter table app.job_runs
  drop constraint job_runs_trigger_kind_check,
  add constraint job_runs_trigger_kind_check check (
    trigger_kind is null or trigger_kind in (
      'initial', 'manual_initial_retry', 'legacy_start',
      'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch',
      'strategy_initial', 'strategy_regeneration',
      'strategy_manual_retry', 'strategy_agent_message',
      'strategy_agent_manual_retry'
    )
  ),
  add constraint job_runs_strategy_agent_shape_check check (
    job_type <> 'respond-to-strategy-message-v1'
    or (
      workload_lane = 'interactive'
      and subject_type = 'strategy'
      and attempt_number between 1 and 3
      and execution_attempt_count between 0 and 6
      and trigger_kind in (
        'strategy_agent_message', 'strategy_agent_manual_retry'
      )
      and input_json = pg_catalog.jsonb_build_object(
        'companyId', input_json ->> 'companyId',
        'roleId', input_json ->> 'roleId',
        'strategyId', input_json ->> 'strategyId'
      )
      and input_json ->> 'strategyId' = subject_id::text
      and (
        (status = 'processing' and claim_token is not null)
        or (status <> 'processing' and claim_token is null)
      )
      and workflow_outbox_event_id is not null
      and preclaim_recovery_count between 0 and 1
    )
  );

drop index app.job_runs_one_active_strategy_generation;
drop index app.job_runs_one_active_company_brain_generation;

create unique index job_runs_one_active_company_brain_or_a4_strategy_work
on app.job_runs (subject_type, subject_id)
where status in ('pending','processing')
  and (
    (
      subject_type = 'company_brain'
      and job_type = 'generate-company-brain-v1'
    )
    or (
      subject_type = 'strategy'
      and job_type in (
        'generate-strategy-v1', 'respond-to-strategy-message-v1'
      )
    )
  );

create index job_runs_strategy_agent_lease_idx
on app.job_runs (lease_expires_at)
where job_type = 'respond-to-strategy-message-v1'
  and subject_type = 'strategy'
  and status = 'processing';

alter table app.ai_runs
  add constraint ai_runs_strategy_agent_metadata_check check (
    capability <> 'strategy_agent_response'
    or (
      job_run_id is not null
      and execution_attempt_number between 1 and 6
      and usage_measurement_status is not null
      and cost_calculation_status is not null
      and tool_call_count = 0
    )
  );

create function private.strategy_role_brain_source_key(
  p_version_id uuid,
  p_item_id uuid
)
returns text
language sql
stable
strict
set search_path = ''
as $function$
  select source_rows.source_key
  from (
    select item_row.id,
      'role_source_' || pg_catalog.lpad(
        pg_catalog.row_number() over (order by
          pg_catalog.array_position(array[
            'must_have','nice_to_have','anti_pattern','target_company',
            'target_background','salary_band','location_rule','seniority',
            'selling_point'
          ]::text[], item_row.section),
          item_row.ordinal, item_row.id
        )::text,
        3,
        '0'
      ) as source_key
    from app.role_brain_items item_row
    where item_row.role_brain_version_id = p_version_id
  ) source_rows
  where source_rows.id = p_item_id
$function$;

create function private.strategy_company_brain_source_key(
  p_version_id uuid,
  p_item_id uuid
)
returns text
language sql
stable
strict
set search_path = ''
as $function$
  select source_rows.source_key
  from (
    select item_row.id,
      'company_source_' || pg_catalog.lpad(
        pg_catalog.row_number() over (order by
          pg_catalog.array_position(array[
            'what_they_do','stage_and_funding','competitor','talent_source',
            'selling_point'
          ]::text[], item_row.section),
          item_row.ordinal, item_row.id
        )::text,
        3,
        '0'
      ) as source_key
    from app.company_brain_items item_row
    where item_row.company_brain_version_id = p_version_id
  ) source_rows
  where source_rows.id = p_item_id
$function$;

create function private.strategy_agent_message_source_key(
  p_source_kind text,
  p_role_brain_version_id uuid,
  p_role_brain_item_id uuid,
  p_company_brain_version_id uuid,
  p_company_brain_item_id uuid,
  p_strategy_version_id uuid,
  p_strategy_block_kind text,
  p_strategy_item_key text,
  p_member_message_id uuid
)
returns text
language plpgsql
stable
set search_path = ''
as $function$
declare
  source_key text;
begin
  if p_source_kind = 'role_brain_item' then
    return private.strategy_role_brain_source_key(
      p_role_brain_version_id, p_role_brain_item_id
    );
  elsif p_source_kind = 'company_brain_item' then
    return private.strategy_company_brain_source_key(
      p_company_brain_version_id, p_company_brain_item_id
    );
  elsif p_source_kind = 'strategy_item' then
    select 'strategy_source_' || pg_catalog.lpad(
      version_row.version_number::text, 3, '0'
    ) || '_' || p_strategy_block_kind || '_' || p_strategy_item_key
    into source_key
    from app.strategy_versions version_row
    where version_row.id = p_strategy_version_id;
    return source_key;
  elsif p_source_kind = 'member_message' then
    select 'member_message_' || pg_catalog.lpad(
      message_row.sequence_number::text, 4, '0'
    )
    into source_key
    from app.strategy_messages message_row
    where message_row.id = p_member_message_id;
    return source_key;
  end if;
  return null;
end
$function$;

create function private.fail_strategy_agent_turn(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_error_code text,
  p_retryable boolean,
  p_input_token_count integer,
  p_output_token_count integer,
  p_usage_measurement_status text,
  p_provider_response_id text
)
returns table(outcome text,job_status app.work_status)
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  target app.job_runs%rowtype;
  run_record app.ai_runs%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
  next_status app.work_status;
begin
  if p_job_id is null or p_ai_run_id is null or p_claim_token is null
    or p_retryable is null or p_error_code not in (
      'input_too_large','provider_not_configured',
      'provider_authentication_failed','provider_credits_exhausted',
      'provider_incomplete','provider_permission_denied',
      'provider_rate_limited','provider_refused','provider_timeout',
      'provider_unavailable','provider_unknown_failure',
      'strategy_output_invalid','strategy_sources_invalid',
      'strategy_checksum_mismatch','history_integrity_failed'
    ) or p_retryable is distinct from (p_error_code in (
      'provider_rate_limited','provider_timeout','provider_unavailable'
    )) or p_input_token_count is null or p_input_token_count<0
    or p_input_token_count>100000000 or p_output_token_count is null
    or p_output_token_count<0 or p_output_token_count>100000000
    or p_usage_measurement_status not in ('unknown','reported')
    or (p_usage_measurement_status='unknown'
      and (p_input_token_count<>0 or p_output_token_count<>0))
    or (p_provider_response_id is not null and (
      pg_catalog.btrim(p_provider_response_id)<>p_provider_response_id
      or pg_catalog.char_length(p_provider_response_id) not between 1 and 255
    )) then
    raise exception using errcode='22023',
      message='Strategy agent failure input is invalid.';
  end if;
  select job_row.* into target from app.job_runs job_row
  where job_row.id=p_job_id
    and job_row.job_type='respond-to-strategy-message-v1'
    and job_row.subject_type='strategy' for update;
  select turn_row.* into turn_record from app.strategy_agent_turns turn_row
  where turn_row.job_run_id=target.id for share;
  select run_row.* into run_record from app.ai_runs run_row
  where run_row.id=p_ai_run_id and run_row.job_run_id=target.id
    and run_row.execution_attempt_number=target.execution_attempt_count
  for update;
  if target.id is null or turn_record.job_run_id is null
    or run_record.id is null or target.status<>'processing'
    or run_record.status<>'processing'::app.work_status
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at<=pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text,null::app.work_status; return;
  end if;
  update app.ai_runs run_row set status='failed',
    completed_at=pg_catalog.transaction_timestamp(),error_code=p_error_code,
    error_detail=null,input_token_count=p_input_token_count,
    output_token_count=p_output_token_count,
    total_token_count=p_input_token_count+p_output_token_count,
    provider_response_id=p_provider_response_id,
    usage_measurement_status=p_usage_measurement_status,
    cost_calculation_status='unknown',tool_call_count=0
  where run_row.id=run_record.id;
  if p_retryable and target.execution_attempt_count<6 then
    next_status:='pending';
    update app.job_runs job_row set status=next_status,completed_at=null,
      heartbeat_at=pg_catalog.transaction_timestamp(),claim_token=null,
      lease_expires_at=null,error_code=p_error_code
    where job_row.id=target.id;
    return query select 'retry_scheduled'::text,next_status; return;
  elsif p_retryable then
    next_status:='dead_lettered';
    update app.job_runs job_row set status=next_status,
      completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),claim_token=null,
      lease_expires_at=null,error_code='automatic_retries_exhausted'
    where job_row.id=target.id;
    insert into app.operator_tasks(type,company_id,status,dedupe_key)
    values('provider_failure',turn_record.company_id,'open',
      'strategy_agent_job:'||target.id::text)
    on conflict(dedupe_key) where status='open' do nothing;
    return query select 'dead_lettered'::text,next_status; return;
  end if;
  next_status:='failed';
  update app.job_runs job_row set status=next_status,
    completed_at=pg_catalog.transaction_timestamp(),
    heartbeat_at=pg_catalog.transaction_timestamp(),claim_token=null,
    lease_expires_at=null,error_code=p_error_code
  where job_row.id=target.id;
  return query select 'failed'::text,next_status;
end
$function$;

create function private.dead_letter_strategy_agent_turn(
  p_job_id uuid,
  p_outbox_event_id uuid,
  p_workflow_run_id text,
  p_correlation_id uuid
)
returns table(outcome text)
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  target app.job_runs%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
  event_record app.outbox_events%rowtype;
begin
  if p_job_id is null or p_outbox_event_id is null
    or p_correlation_id is null or p_workflow_run_id is null
    or pg_catalog.btrim(p_workflow_run_id)<>p_workflow_run_id
    or pg_catalog.char_length(p_workflow_run_id) not between 1 and 255 then
    raise exception using errcode='22023',
      message='Strategy agent dead-letter input is invalid.';
  end if;
  select job_row.* into target from app.job_runs job_row
  where job_row.id=p_job_id
    and job_row.job_type='respond-to-strategy-message-v1'
    and job_row.subject_type='strategy' for update;
  select turn_row.* into turn_record from app.strategy_agent_turns turn_row
  where turn_row.job_run_id=target.id for share;
  select event_row.* into event_record from app.outbox_events event_row
  where event_row.id=p_outbox_event_id
    and event_row.event_type='provena/strategy-agent.respond.requested.v1'
    and event_row.aggregate_type='strategy'
    and event_row.aggregate_id=target.subject_id
    and event_row.payload_schema_version=1
    and event_row.correlation_id=p_correlation_id
    and event_row.correlation_id=target.correlation_id
    and event_row.payload_json=pg_catalog.jsonb_build_object(
      'schemaVersion',1,'recordId',target.id,
      'outboxEventId',event_row.id,'companyId',turn_record.company_id,
      'roleId',turn_record.role_id,'candidacyId',null,
      'correlationId',target.correlation_id,
      'causationId',event_row.causation_id
    ) and event_row.status in ('processing','succeeded') for share;
  if target.id is null or turn_record.job_run_id is null
    or event_record.id is null then
    return query select 'not_eligible'::text; return;
  elsif target.workflow_outbox_event_id is distinct from p_outbox_event_id
    or target.inngest_run_id is distinct from p_workflow_run_id
    or target.correlation_id is distinct from p_correlation_id then
    return query select 'claim_lost'::text; return;
  elsif target.status in ('succeeded','failed','dead_lettered','cancelled') then
    return query select 'replayed'::text; return;
  elsif target.status='processing'
    and target.lease_expires_at>pg_catalog.transaction_timestamp() then
    return query select 'not_eligible'::text; return;
  end if;
  update app.ai_runs run_row set status='cancelled',
    completed_at=pg_catalog.transaction_timestamp(),
    error_code='workflow_retries_exhausted',error_detail=null
  where run_row.job_run_id=target.id
    and run_row.status='processing'::app.work_status;
  update app.job_runs job_row set status='dead_lettered',
    completed_at=pg_catalog.transaction_timestamp(),
    heartbeat_at=pg_catalog.transaction_timestamp(),claim_token=null,
    lease_expires_at=null,error_code='workflow_retries_exhausted'
  where job_row.id=target.id;
  insert into app.operator_tasks(type,company_id,status,dedupe_key)
  values('provider_failure',turn_record.company_id,'open',
    'strategy_agent_job:'||target.id::text)
  on conflict(dedupe_key) where status='open' do nothing;
  return query select 'finalized'::text;
end
$function$;

create function private.reject_strategy_change_proposal(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_proposal_id uuid,
  p_proposal_checksum text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  proposal_id uuid,
  proposal_status text,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  proposal_record app.strategy_change_proposals%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  response jsonb;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_proposal_id is null
    or p_proposal_checksum !~ '^[0-9a-f]{64}$'
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text,null::uuid,null::uuid,
      null::text,false; return;
  end if;
  select member_row.* into actor_record from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active'::app.member_status;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,
      null::text,false; return;
  end if;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text,null::uuid,null::uuid,
      null::text,false; return;
  end if;
  select proposal_row.* into proposal_record
  from app.strategy_change_proposals proposal_row
  where proposal_row.id=p_proposal_id and proposal_row.role_id=role_record.id;
  if proposal_record.id is null then
    return query select 'proposal_not_found'::text,null::uuid,null::uuid,
      null::text,false; return;
  end if;
  request_scope := 'strategy.proposal_reject:' || actor_record.id::text
    || ':' || proposal_record.id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'action','reject_strategy_change_proposal',
      'actorMemberId',p_actor_member_id,
      'actorAuthUserId',p_actor_auth_user_id,'roleId',p_role_id,
      'proposalId',p_proposal_id,'proposalChecksum',p_proposal_checksum
    )
  ));

  select member_row.* into actor_record from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active'::app.member_status for share;
  select company_row.* into company_record from app.companies company_row
  where company_row.id=role_record.company_id for share;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id and role_row.company_id=company_record.id for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,
      null::text,false; return;
  elsif company_record.id is null or company_record.status<>'active'
    or company_record.archived_at is not null or role_record.id is null
    or role_record.status='archived' or role_record.archived_at is not null then
    return query select 'role_not_found'::text,null::uuid,null::uuid,
      null::text,false; return;
  end if;

  delete from app.idempotency_records expired
  where expired.scope=request_scope
    and expired.idempotency_key=p_idempotency_key::text
    and expired.expires_at<=pg_catalog.transaction_timestamp()
    and expired.status in ('completed','failed');
  insert into app.idempotency_records(
    scope,idempotency_key,request_hash,status,started_at,expires_at
  ) values (
    request_scope,p_idempotency_key::text,request_hash,'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp()+interval '24 hours'
  ) on conflict(scope,idempotency_key) do nothing
  returning * into idempotency_record;
  if idempotency_record.id is null then
    select record_row.* into idempotency_record
    from app.idempotency_records record_row
    where record_row.scope=request_scope
      and record_row.idempotency_key=p_idempotency_key::text for update;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status<>'completed'
      or idempotency_record.resource_type<>'strategy_change_proposal'
      or idempotency_record.resource_id is distinct from proposal_record.id
      or idempotency_record.response_json is null then
      return query select 'idempotency_conflict'::text,null::uuid,null::uuid,
        null::text,false; return;
    end if;
    response:=idempotency_record.response_json;
    if not exists(select 1 from app.strategy_change_proposals proposal_row
      where proposal_row.id=proposal_record.id
        and proposal_row.status='rejected'
        and proposal_row.proposal_checksum=p_proposal_checksum) then
      return query select 'idempotency_conflict'::text,null::uuid,null::uuid,
        null::text,false; return;
    end if;
    return query select 'replayed'::text,
      (response->>'strategyId')::uuid,(response->>'proposalId')::uuid,
      'rejected'::text,true; return;
  end if;

  perform 1 from app.role_brains brain_row
  where brain_row.role_id=role_record.id for update;
  perform 1 from app.company_brains brain_row
  where brain_row.company_id=company_record.id for update;
  select strategy_row.* into strategy_record from app.strategies strategy_row
  where strategy_row.id=proposal_record.strategy_id
    and strategy_row.role_id=role_record.id
    and strategy_row.company_id=company_record.id for update;
  select proposal_row.* into proposal_record
  from app.strategy_change_proposals proposal_row
  where proposal_row.id=p_proposal_id and proposal_row.role_id=role_record.id
  for update;
  if proposal_record.id is null
    or proposal_record.proposal_checksum is distinct from p_proposal_checksum then
    delete from app.idempotency_records where id=idempotency_record.id;
    return query select 'proposal_not_found'::text,null::uuid,null::uuid,
      null::text,false; return;
  elsif proposal_record.status<>'pending' then
    delete from app.idempotency_records where id=idempotency_record.id;
    return query select 'already_terminal'::text,null::uuid,null::uuid,
      null::text,false; return;
  end if;
  update app.strategy_change_proposals proposal_row
  set status='rejected',resolution_code='member_rejected',
    resolved_by_member_id=actor_record.id,
    resolved_at=pg_catalog.transaction_timestamp()
  where proposal_row.id=proposal_record.id;
  response:=pg_catalog.jsonb_build_object(
    'outcome','rejected','strategyId',strategy_record.id,
    'proposalId',proposal_record.id,'proposalStatus','rejected'
  );
  update app.idempotency_records record_row
  set status='completed',resource_type='strategy_change_proposal',
    resource_id=proposal_record.id,response_json=response,
    completed_at=pg_catalog.transaction_timestamp()
  where record_row.id=idempotency_record.id;
  insert into app.audit_events(
    action,resource_type,resource_id,actor_kind,member_id,
    request_id,correlation_id,before_json,after_json,occurred_at
  ) values (
    'strategy.proposal_rejected','strategy_change_proposal',proposal_record.id,
    'member',actor_record.id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object(
      'strategyId',strategy_record.id,'proposalStatus','pending'
    ),
    pg_catalog.jsonb_build_object(
      'strategyId',strategy_record.id,'proposalStatus','rejected'
    ),pg_catalog.transaction_timestamp()
  );
  return query select 'rejected'::text,strategy_record.id,
    proposal_record.id,'rejected'::text,false;
end
$function$;

create function private.confirm_strategy_change_proposal(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_proposal_id uuid,
  p_proposal_checksum text,
  p_expected_current_version_id uuid,
  p_expected_content_checksum text,
  p_expected_root_lock_version bigint,
  p_warning_acknowledged boolean,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  strategy_id uuid,
  proposal_id uuid,
  proposal_status text,
  strategy_version_id uuid,
  strategy_version_number integer,
  feedback_event_id uuid,
  content_checksum text,
  grounding_checksum text,
  strategy_root_lock_version bigint,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  strategy_record app.strategies%rowtype;
  proposal_record app.strategy_change_proposals%rowtype;
  member_message app.strategy_messages%rowtype;
  base_version app.strategy_versions%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_version app.company_brain_versions%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  response jsonb;
  base_criteria jsonb;
  new_filters jsonb;
  new_criteria jsonb;
  new_content_checksum text;
  new_grounding jsonb;
  new_grounding_checksum text;
  created_version_id uuid:=pg_catalog.gen_random_uuid();
  created_feedback_id uuid:=pg_catalog.gen_random_uuid();
  created_version_number integer;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_proposal_id is null
    or p_proposal_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_current_version_id is null
    or p_expected_content_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_root_lock_version is null or p_expected_root_lock_version<0
    or p_warning_acknowledged is null or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  end if;
  select member_row.* into actor_record from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active'::app.member_status;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  end if;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  end if;
  select proposal_row.* into proposal_record
  from app.strategy_change_proposals proposal_row
  where proposal_row.id=p_proposal_id and proposal_row.role_id=role_record.id;
  if proposal_record.id is null then
    return query select 'proposal_not_found'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  end if;
  request_scope := 'strategy.proposal_confirm:' || actor_record.id::text
    || ':' || proposal_record.id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'action','confirm_strategy_change_proposal',
      'actorMemberId',p_actor_member_id,
      'actorAuthUserId',p_actor_auth_user_id,'roleId',p_role_id,
      'proposalId',p_proposal_id,'proposalChecksum',p_proposal_checksum,
      'expectedCurrentVersionId',p_expected_current_version_id,
      'expectedContentChecksum',p_expected_content_checksum,
      'expectedRootLockVersion',p_expected_root_lock_version,
      'warningAcknowledged',p_warning_acknowledged
    )
  ));

  select member_row.* into actor_record from app.members member_row
  where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id
    and member_row.status='active'::app.member_status for share;
  select company_row.* into company_record from app.companies company_row
  where company_row.id=role_record.company_id for share;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id and role_row.company_id=company_record.id for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  elsif company_record.id is null or company_record.status<>'active'
    or company_record.archived_at is not null or role_record.id is null
    or role_record.status='archived' or role_record.archived_at is not null then
    return query select 'role_not_found'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  end if;

  delete from app.idempotency_records expired
  where expired.scope=request_scope
    and expired.idempotency_key=p_idempotency_key::text
    and expired.expires_at<=pg_catalog.transaction_timestamp()
    and expired.status in ('completed','failed');
  insert into app.idempotency_records(
    scope,idempotency_key,request_hash,status,started_at,expires_at
  ) values (
    request_scope,p_idempotency_key::text,request_hash,'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp()+interval '24 hours'
  ) on conflict(scope,idempotency_key) do nothing
  returning * into idempotency_record;
  if idempotency_record.id is null then
    select record_row.* into idempotency_record
    from app.idempotency_records record_row
    where record_row.scope=request_scope
      and record_row.idempotency_key=p_idempotency_key::text for update;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status<>'completed'
      or idempotency_record.resource_type<>'strategy_change_proposal'
      or idempotency_record.resource_id is distinct from proposal_record.id
      or idempotency_record.response_json is null then
      return query select 'idempotency_conflict'::text,null::uuid,null::uuid,
        null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
        null::bigint,false; return;
    end if;
    response:=idempotency_record.response_json;
    return query select 'replayed'::text,
      (response->>'strategyId')::uuid,(response->>'proposalId')::uuid,
      response->>'proposalStatus',
      (response->>'strategyVersionId')::uuid,
      (response->>'strategyVersionNumber')::integer,
      (response->>'feedbackEventId')::uuid,response->>'contentChecksum',
      response->>'groundingChecksum',
      (response->>'strategyRootLockVersion')::bigint,true;
    return;
  end if;

  select brain_row.* into role_brain_record from app.role_brains brain_row
  where brain_row.role_id=role_record.id for update;
  select brain_row.* into company_brain_record from app.company_brains brain_row
  where brain_row.company_id=company_record.id for update;
  select strategy_row.* into strategy_record from app.strategies strategy_row
  where strategy_row.id=proposal_record.strategy_id
    and strategy_row.role_id=role_record.id
    and strategy_row.company_id=company_record.id for update;
  select proposal_row.* into proposal_record
  from app.strategy_change_proposals proposal_row
  where proposal_row.id=p_proposal_id and proposal_row.role_id=role_record.id
  for update;
  if proposal_record.id is null
    or proposal_record.proposal_checksum is distinct from p_proposal_checksum then
    delete from app.idempotency_records where id=idempotency_record.id;
    return query select 'proposal_not_found'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  elsif proposal_record.status='no_change' then
    response:=pg_catalog.jsonb_build_object(
      'outcome','no_change','strategyId',proposal_record.strategy_id,
      'proposalId',proposal_record.id,'proposalStatus','no_change',
      'strategyVersionId',null,'strategyVersionNumber',null,
      'feedbackEventId',null,'contentChecksum',null,
      'groundingChecksum',null,'strategyRootLockVersion',null
    );
    update app.idempotency_records record_row set status='completed',
      resource_type='strategy_change_proposal',resource_id=proposal_record.id,
      response_json=response,completed_at=pg_catalog.transaction_timestamp()
    where record_row.id=idempotency_record.id;
    return query select 'no_change'::text,proposal_record.strategy_id,
      proposal_record.id,'no_change'::text,null::uuid,null::integer,
      null::uuid,null::text,null::text,null::bigint,false; return;
  elsif proposal_record.status<>'pending' then
    delete from app.idempotency_records where id=idempotency_record.id;
    return query select 'already_terminal'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  elsif proposal_record.requires_warning_acknowledgement
    and not p_warning_acknowledged then
    delete from app.idempotency_records where id=idempotency_record.id;
    return query select 'warning_acknowledgement_required'::text,
      null::uuid,null::uuid,null::text,null::uuid,null::integer,null::uuid,
      null::text,null::text,null::bigint,false; return;
  end if;
  select version_row.* into base_version from app.strategy_versions version_row
  where version_row.id=proposal_record.base_strategy_version_id
    and version_row.strategy_id=strategy_record.id;
  select message_row.* into member_message from app.strategy_messages message_row
  where message_row.id=proposal_record.member_message_id
    and message_row.message_role='member';
  select version_row.* into role_version from app.role_brain_versions version_row
  where version_row.id=role_brain_record.current_version_id;
  select version_row.* into company_version
  from app.company_brain_versions version_row
  where version_row.id=company_brain_record.current_version_id;
  if strategy_record.current_version_id is distinct from
      p_expected_current_version_id
    or strategy_record.current_version_id is distinct from base_version.id
    or strategy_record.lock_version is distinct from p_expected_root_lock_version
    or base_version.content_checksum is distinct from p_expected_content_checksum
    or base_version.content_checksum is distinct from
      proposal_record.base_strategy_content_checksum
    or base_version.grounding_checksum is distinct from
      proposal_record.base_strategy_grounding_checksum
    or proposal_record.base_strategy_lock_version is distinct from
      p_expected_root_lock_version then
    update app.strategy_change_proposals proposal_row
    set status='stale',resolution_code='base_stale',
      resolved_by_member_id=actor_record.id,
      resolved_at=pg_catalog.transaction_timestamp()
    where proposal_row.id=proposal_record.id;
    response:=pg_catalog.jsonb_build_object(
      'outcome','stale','strategyId',proposal_record.strategy_id,
      'proposalId',proposal_record.id,'proposalStatus','stale',
      'strategyVersionId',null,'strategyVersionNumber',null,
      'feedbackEventId',null,'contentChecksum',null,
      'groundingChecksum',null,'strategyRootLockVersion',null
    );
    update app.idempotency_records record_row set status='completed',
      resource_type='strategy_change_proposal',resource_id=proposal_record.id,
      response_json=response,completed_at=pg_catalog.transaction_timestamp()
    where record_row.id=idempotency_record.id;
    return query select 'stale'::text,proposal_record.strategy_id,
      proposal_record.id,'stale'::text,null::uuid,null::integer,
      null::uuid,null::text,null::text,null::bigint,false; return;
  end if;
  if role_brain_record.current_version_id is distinct from
      base_version.role_brain_version_id
    or role_brain_record.latest_approved_version_id is distinct from
      role_brain_record.current_version_id
    or role_version.schema_version<>1
    or company_brain_record.current_version_id is distinct from
      base_version.company_brain_version_id
    or not private.strategy_company_brain_version_is_ready(company_version.id)
  then
    update app.strategy_change_proposals proposal_row
    set status='stale',resolution_code='upstream_stale',
      resolved_by_member_id=actor_record.id,
      resolved_at=pg_catalog.transaction_timestamp()
    where proposal_row.id=proposal_record.id;
    response:=pg_catalog.jsonb_build_object(
      'outcome','stale','strategyId',proposal_record.strategy_id,
      'proposalId',proposal_record.id,'proposalStatus','stale',
      'strategyVersionId',null,'strategyVersionNumber',null,
      'feedbackEventId',null,'contentChecksum',null,
      'groundingChecksum',null,'strategyRootLockVersion',null
    );
    update app.idempotency_records record_row set status='completed',
      resource_type='strategy_change_proposal',resource_id=proposal_record.id,
      response_json=response,completed_at=pg_catalog.transaction_timestamp()
    where record_row.id=idempotency_record.id;
    return query select 'stale'::text,proposal_record.strategy_id,
      proposal_record.id,'stale'::text,null::uuid,null::integer,
      null::uuid,null::text,null::text,null::bigint,false; return;
  end if;

  base_criteria:=private.strategy_criteria_json_from_rows(base_version.id);
  new_filters:=coalesce(
    proposal_record.proposed_filters_json,base_version.filters_json
  );
  new_criteria:=coalesce(
    proposal_record.proposed_criteria_json,base_criteria
  );
  new_content_checksum:=private.strategy_content_checksum(
    new_filters,new_criteria
  );
  if member_message.id is null
    or not private.strategy_filters_v1_is_valid(new_filters)
    or not private.strategy_criteria_v1_is_valid(new_criteria,new_filters)
    or new_content_checksum=base_version.content_checksum then
    delete from app.idempotency_records where id=idempotency_record.id;
    return query select 'invalid_content'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  end if;
  created_version_number:=base_version.version_number+1;
  new_grounding:=private.strategy_agent_grounding_json(
    base_version.id,new_filters,new_criteria,member_message.content
  );
  if not private.strategy_grounding_v1_is_valid(
    new_grounding,new_filters,new_criteria
  ) then
    delete from app.idempotency_records where id=idempotency_record.id;
    return query select 'invalid_content'::text,null::uuid,null::uuid,
      null::text,null::uuid,null::integer,null::uuid,null::text,null::text,
      null::bigint,false; return;
  end if;
  new_grounding_checksum:=private.strategy_grounding_checksum(new_grounding);
  insert into app.strategy_versions(
    id,strategy_id,version_number,parent_version_id,source,
    role_brain_version_id,company_brain_version_id,filters_json,
    filters_display_text,criteria_display_text,generation_prompt,
    change_reason,readable_diff_json,ai_run_id,created_by_member_id,
    schema_version,filters_schema_version,criteria_schema_version,
    mapping_contract_id,role_id,company_id,role_brain_id,company_brain_id,
    content_checksum,grounding_checksum,creation_channel,
    initiated_by_member_id
  ) values (
    created_version_id,strategy_record.id,created_version_number,
    base_version.id,'human_edit',base_version.role_brain_version_id,
    base_version.company_brain_version_id,new_filters,
    private.render_strategy_filters_v1(new_filters),
    private.render_strategy_criteria_v1(new_criteria),null,
    member_message.content,proposal_record.readable_diff_json,
    proposal_record.ai_run_id,actor_record.id,2,1,1,
    'crust-person-search-2025-11-01.strategy-filters-v1',
    role_record.id,company_record.id,base_version.role_brain_id,
    base_version.company_brain_id,new_content_checksum,
    new_grounding_checksum,'agent_confirmed',member_message.member_id
  );
  with old_items as (
    select 'filter'::text as block_kind,leaf.item_key,leaf.item_value
    from private.strategy_filter_leaf_map(base_version.filters_json) leaf
    union all
    select 'criterion',item.value->>'id',item.value
    from pg_catalog.jsonb_array_elements(base_criteria->'items') item(value)
  ), new_items as (
    select 'filter'::text as block_kind,leaf.item_key,leaf.item_value
    from private.strategy_filter_leaf_map(new_filters) leaf
    union all
    select 'criterion',item.value->>'id',item.value
    from pg_catalog.jsonb_array_elements(new_criteria->'items') item(value)
  )
  insert into app.strategy_content_sources(
    strategy_version_id,block_kind,item_key,source_ordinal,source_kind,
    role_brain_version_id,role_brain_item_id,
    company_brain_version_id,company_brain_item_id,member_message_id,
    content_checksum
  )
  select created_version_id,new_item.block_kind,new_item.item_key,
    source_row.source_ordinal,source_row.source_kind,
    source_row.role_brain_version_id,source_row.role_brain_item_id,
    source_row.company_brain_version_id,source_row.company_brain_item_id,
    source_row.member_message_id,source_row.content_checksum
  from new_items new_item
  join old_items old_item on old_item.block_kind=new_item.block_kind
    and old_item.item_key=new_item.item_key
    and old_item.item_value=new_item.item_value
  join app.strategy_content_sources source_row
    on source_row.strategy_version_id=base_version.id
    and source_row.block_kind=new_item.block_kind
    and source_row.item_key=new_item.item_key
  union all
  select created_version_id,new_item.block_kind,new_item.item_key,
    0,'member_message',null,null,null,null,member_message.id,
    private.strategy_sha256(member_message.content)
  from new_items new_item
  left join old_items old_item on old_item.block_kind=new_item.block_kind
    and old_item.item_key=new_item.item_key
  where old_item.item_key is null
    or old_item.item_value is distinct from new_item.item_value;
  insert into app.strategy_criteria(
    strategy_version_id,criterion_key,label,description,effect,
    weight_label,weight,ordinal,source_role_brain_item_key,
    hard_constraint_filter_ids
  )
  select created_version_id,item.value->>'id',item.value->>'label',
    item.value->>'description',item.value->>'effect',
    item.value->>'weightLabel',case when item.value->'magnitude'='null'::jsonb
      then null else (item.value->>'magnitude')::numeric end,
    (item.value->>'ordinal')::integer,null,
    array(select entry.value from pg_catalog.jsonb_array_elements_text(
      item.value->'hardConstraintFilterIds'
    ) entry(value) order by entry.value collate "C")
  from pg_catalog.jsonb_array_elements(new_criteria->'items') item(value);
  insert into app.feedback_events(
    id,company_id,role_id,candidacy_id,submission_id,strategy_version_id,
    kind,reason_code,reason_text,structured_feedback_json,actor_kind,
    actor_member_id,actor_person_id,external_actor_id,
    actor_provider_connection_id,occurred_at,source_type,source_id,
    strategy_edit_schema_version
  ) values (
    created_feedback_id,company_record.id,role_record.id,null,null,
    created_version_id,'strategy_edit',null,member_message.content,
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'creationChannel','agent_confirmed',
      'changedBlocks',pg_catalog.to_jsonb(proposal_record.changed_blocks),
      'baseStrategyVersionId',base_version.id,
      'strategyVersionId',created_version_id,'proposalId',proposal_record.id,
      'assistantMessageId',proposal_record.assistant_message_id
    ),'member',actor_record.id,null,null,null,
    pg_catalog.transaction_timestamp(),'strategy_agent_confirmation',
    proposal_record.id,1
  );
  update app.strategy_change_proposals proposal_row
  set status='confirmed',resolution_code='member_confirmed',
    resolved_by_member_id=actor_record.id,
    resolved_at=pg_catalog.transaction_timestamp(),
    applied_strategy_version_id=created_version_id,
    feedback_event_id=created_feedback_id
  where proposal_row.id=proposal_record.id;
  perform private.validate_strategy_v2_version(created_version_id);
  update app.strategies strategy_row
  set current_version_id=created_version_id,
    lock_version=strategy_row.lock_version+1,
    updated_at=pg_catalog.transaction_timestamp()
  where strategy_row.id=strategy_record.id;
  response:=pg_catalog.jsonb_build_object(
    'outcome','confirmed','strategyId',strategy_record.id,
    'proposalId',proposal_record.id,'proposalStatus','confirmed',
    'strategyVersionId',created_version_id,
    'strategyVersionNumber',created_version_number,
    'feedbackEventId',created_feedback_id,
    'contentChecksum',new_content_checksum,
    'groundingChecksum',new_grounding_checksum,
    'strategyRootLockVersion',strategy_record.lock_version+1
  );
  update app.idempotency_records record_row
  set status='completed',resource_type='strategy_change_proposal',
    resource_id=proposal_record.id,response_json=response,
    completed_at=pg_catalog.transaction_timestamp()
  where record_row.id=idempotency_record.id;
  insert into app.audit_events(
    action,resource_type,resource_id,actor_kind,member_id,
    request_id,correlation_id,before_json,after_json,occurred_at
  ) values (
    'strategy.proposal_confirmed','strategy_change_proposal',proposal_record.id,
    'member',actor_record.id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object(
      'strategyId',strategy_record.id,'baseStrategyVersionId',base_version.id,
      'rootLockVersion',strategy_record.lock_version
    ),pg_catalog.jsonb_build_object(
      'strategyId',strategy_record.id,'strategyVersionId',created_version_id,
      'feedbackEventId',created_feedback_id,
      'rootLockVersion',strategy_record.lock_version+1
    ),pg_catalog.transaction_timestamp()
  );
  return query select 'confirmed'::text,strategy_record.id,
    proposal_record.id,'confirmed'::text,created_version_id,
    created_version_number,created_feedback_id,new_content_checksum,
    new_grounding_checksum,strategy_record.lock_version+1,false;
end
$function$;

create function private.strategy_agent_history_json(
  p_conversation_id uuid,
  p_strategy_id uuid,
  p_message_history_through_sequence_number integer,
  p_strategy_history_through_version_number integer,
  p_pending_message_id uuid default null,
  p_pending_message_content text default null,
  p_pending_member_id uuid default null
)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  with message_rows as (
    select message_row.id, message_row.sequence_number,
      message_row.message_role, message_row.content, message_row.member_id,
      message_row.ai_run_id, message_row.assistant_kind,
      message_row.refusal_topic, message_row.warning_code
    from app.strategy_messages message_row
    where message_row.conversation_id = p_conversation_id
      and message_row.strategy_id = p_strategy_id
      and message_row.sequence_number
        <= p_message_history_through_sequence_number
    union all
    select p_pending_message_id,
      p_message_history_through_sequence_number,
      'member'::text, p_pending_message_content, p_pending_member_id,
      null::uuid, null::text, null::text, null::text
    where p_pending_message_id is not null
      and not exists (
        select 1 from app.strategy_messages existing
        where existing.id = p_pending_message_id
      )
  ),
  messages as (
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', message_row.id,
        'sequenceNumber', message_row.sequence_number,
        'messageRole', message_row.message_role,
        'content', message_row.content,
        'memberId', message_row.member_id,
        'aiRunId', message_row.ai_run_id,
        'assistantKind', message_row.assistant_kind,
        'refusalTopic', message_row.refusal_topic,
        'warningCode', message_row.warning_code,
        'sources', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'claimKey', source_row.claim_key,
              'sourceOrdinal', source_row.source_ordinal,
              'sourceKind', source_row.source_kind,
              'sourceKey', private.strategy_agent_message_source_key(
                source_row.source_kind,
                source_row.role_brain_version_id,
                source_row.role_brain_item_id,
                source_row.company_brain_version_id,
                source_row.company_brain_item_id,
                source_row.strategy_version_id,
                source_row.strategy_block_kind,
                source_row.strategy_item_key,
                source_row.member_message_id
              ),
              'contentChecksum', source_row.content_checksum
            ) order by source_row.claim_key collate "C",
              source_row.source_ordinal
          )
          from app.strategy_message_sources source_row
          where source_row.assistant_message_id = message_row.id
        ), '[]'::jsonb)
      ) order by message_row.sequence_number, message_row.id
    ), '[]'::jsonb) as value
    from message_rows message_row
  ),
  version_rows as (
    select version_row.*
    from app.strategy_versions version_row
    where version_row.strategy_id = p_strategy_id
      and version_row.version_number
        <= p_strategy_history_through_version_number
  ),
  versions as (
    select coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', version_row.id,
        'versionNumber', version_row.version_number,
        'parentVersionId', version_row.parent_version_id,
        'creationChannel', version_row.creation_channel,
        'initiatedByMemberId', version_row.initiated_by_member_id,
        'createdByMemberId', version_row.created_by_member_id,
        'changeReason', version_row.change_reason,
        'contentChecksum', version_row.content_checksum,
        'groundingChecksum', version_row.grounding_checksum,
        'readableDiff', version_row.readable_diff_json,
        'sources', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'block', source_entry.value ->> 'block',
              'itemKey', source_entry.value ->> 'itemKey',
              'sourceOrdinal', source_value.ordinality - 1,
              'sourceKind', source_value.value ->> 'sourceKind',
              'sourceKey', source_value.value ->> 'sourceKey',
              'contentChecksum', source_value.value ->> 'contentChecksum'
            ) order by
              case source_entry.value ->> 'block'
                when 'filters' then 0 else 1
              end,
              source_entry.value ->> 'itemKey' collate "C",
              source_value.ordinality
          )
          from pg_catalog.jsonb_array_elements(
            private.strategy_grounding_json_from_rows(version_row.id)
              -> 'entries'
          ) source_entry(value)
          cross join lateral pg_catalog.jsonb_array_elements(
            source_entry.value -> 'sources'
          ) with ordinality source_value(value, ordinality)
        ), '[]'::jsonb)
      ) order by version_row.version_number, version_row.id
    ), '[]'::jsonb) as value
    from version_rows version_row
  )
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'conversationId', p_conversation_id,
    'messageHistoryThroughSequenceNumber',
      p_message_history_through_sequence_number,
    'strategyId', p_strategy_id,
    'strategyHistoryThroughVersionNumber',
      p_strategy_history_through_version_number,
    'messages', messages.value,
    'strategyVersions', versions.value
  )
  from messages cross join versions
$function$;

create function private.strategy_agent_proposal_checksum(
  p_strategy_id uuid,
  p_base_strategy_version_id uuid,
  p_base_content_checksum text,
  p_base_grounding_checksum text,
  p_base_strategy_lock_version bigint,
  p_member_message_id uuid,
  p_changed_blocks text[],
  p_filters jsonb,
  p_criteria jsonb,
  p_diff_checksum text,
  p_requires_warning_acknowledgement boolean
)
returns text
language sql
immutable
set search_path = ''
as $function$
  select private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'strategyId', p_strategy_id,
      'baseStrategyVersionId', p_base_strategy_version_id,
      'baseContentChecksum', p_base_content_checksum,
      'baseGroundingChecksum', p_base_grounding_checksum,
      'baseStrategyLockVersion', p_base_strategy_lock_version,
      'memberMessageId', p_member_message_id,
      'changedBlocks', pg_catalog.to_jsonb(p_changed_blocks),
      'filters', p_filters,
      'criteria', p_criteria,
      'diffChecksum', p_diff_checksum,
      'requiresWarningAcknowledgement',
        p_requires_warning_acknowledgement
    )
  ))
$function$;

alter function private.strategy_grounding_v1_is_valid(jsonb,jsonb,jsonb)
  rename to strategy_grounding_v1_is_valid_pre_agent;

create function private.strategy_grounding_v1_is_valid(
  p_grounding jsonb,
  p_filters jsonb,
  p_criteria jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  entry jsonb;
  source jsonb;
  rewritten_entries jsonb := '[]'::jsonb;
  rewritten_sources jsonb;
  rewritten_entry jsonb;
begin
  if pg_catalog.jsonb_typeof(p_grounding) <> 'object'
    or pg_catalog.jsonb_typeof(p_grounding -> 'entries') <> 'array' then
    return false;
  end if;
  for entry in
    select item.value
    from pg_catalog.jsonb_array_elements(p_grounding -> 'entries') item(value)
  loop
    rewritten_sources := '[]'::jsonb;
    if pg_catalog.jsonb_typeof(entry -> 'sources') <> 'array' then
      return false;
    end if;
    for source in
      select item.value
      from pg_catalog.jsonb_array_elements(entry -> 'sources') item(value)
    loop
      if source ->> 'sourceKind' = 'member_message' then
        if not private.strategy_json_has_exact_keys(
          source, array['sourceKind','sourceKey','contentChecksum']::text[]
        )
          or source ->> 'sourceKey' <> 'strategy_agent_member_message'
          or source ->> 'contentChecksum' !~ '^[0-9a-f]{64}$' then
          return false;
        end if;
        rewritten_sources := rewritten_sources || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'sourceKind', 'human_reason',
            'sourceKey', 'strategy_direct_edit_reason',
            'contentChecksum', source ->> 'contentChecksum'
          )
        );
      else
        rewritten_sources := rewritten_sources
          || pg_catalog.jsonb_build_array(source);
      end if;
    end loop;
    rewritten_entry := pg_catalog.jsonb_set(
      entry, '{sources}', rewritten_sources, false
    );
    rewritten_entries := rewritten_entries
      || pg_catalog.jsonb_build_array(rewritten_entry);
  end loop;
  return private.strategy_grounding_v1_is_valid_pre_agent(
    pg_catalog.jsonb_build_object(
      'schemaVersion', p_grounding -> 'schemaVersion',
      'entries', rewritten_entries
    ),
    p_filters,
    p_criteria
  );
exception when others then
  return false;
end
$function$;

create or replace function private.strategy_grounding_json_from_rows(
  p_strategy_version_id uuid
)
returns jsonb
language sql
stable
strict
set search_path = ''
as $function$
  with version_scope as (
    select version_row.role_brain_version_id,
      version_row.company_brain_version_id
    from app.strategy_versions version_row
    where version_row.id = p_strategy_version_id
  ),
  role_aliases as (
    select item_row.id,
      private.strategy_role_brain_source_key(
        item_row.role_brain_version_id, item_row.id
      ) as source_key
    from app.role_brain_items item_row
    cross join version_scope
    where item_row.role_brain_version_id
      = version_scope.role_brain_version_id
  ),
  company_aliases as (
    select item_row.id,
      private.strategy_company_brain_source_key(
        item_row.company_brain_version_id, item_row.id
      ) as source_key
    from app.company_brain_items item_row
    cross join version_scope
    where item_row.company_brain_version_id
      = version_scope.company_brain_version_id
  ),
  entries as (
    select source_row.block_kind,
      source_row.item_key,
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'sourceKind', source_row.source_kind,
          'sourceKey', case source_row.source_kind
            when 'role_brain_item' then role_alias.source_key
            when 'company_brain_item' then company_alias.source_key
            when 'member_message' then 'strategy_agent_member_message'
            else 'strategy_direct_edit_reason'
          end,
          'contentChecksum', source_row.content_checksum
        ) order by source_row.source_ordinal
      ) as sources
    from app.strategy_content_sources source_row
    left join role_aliases role_alias
      on role_alias.id = source_row.role_brain_item_id
    left join company_aliases company_alias
      on company_alias.id = source_row.company_brain_item_id
    where source_row.strategy_version_id = p_strategy_version_id
    group by source_row.block_kind, source_row.item_key
  )
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'entries', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'block', case entries.block_kind
          when 'filter' then 'filters' else 'criteria' end,
        'itemKey', entries.item_key,
        'sources', entries.sources
      ) order by case entries.block_kind when 'filter' then 0 else 1 end,
        entries.item_key collate "C"
    ), '[]'::jsonb)
  )
  from entries
$function$;

create or replace function private.strategy_direct_grounding_json(
  p_base_strategy_version_id uuid,
  p_new_filters jsonb,
  p_new_criteria jsonb,
  p_reason text
)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  with version_scope as (
    select version_row.role_brain_version_id,
      version_row.company_brain_version_id
    from app.strategy_versions version_row
    where version_row.id = p_base_strategy_version_id
  ),
  old_items as (
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value
    from app.strategy_versions version_row
    cross join lateral private.strategy_filter_leaf_map(
      version_row.filters_json
    ) leaf
    where version_row.id = p_base_strategy_version_id
    union all
    select 'criterion', item.value ->> 'id', item.value
    from pg_catalog.jsonb_array_elements(
      private.strategy_criteria_json_from_rows(
        p_base_strategy_version_id
      ) -> 'items'
    ) item(value)
  ),
  new_items as (
    select 'filter'::text as block_kind, leaf.item_key, leaf.item_value
    from private.strategy_filter_leaf_map(p_new_filters) leaf
    union all
    select 'criterion', item.value ->> 'id', item.value
    from pg_catalog.jsonb_array_elements(p_new_criteria -> 'items') item(value)
  ),
  planned_sources as (
    select new_item.block_kind, new_item.item_key,
      source_row.source_ordinal, source_row.source_kind,
      source_row.role_brain_item_id, source_row.company_brain_item_id,
      source_row.member_message_id, source_row.content_checksum
    from new_items new_item
    join old_items old_item
      on old_item.block_kind = new_item.block_kind
      and old_item.item_key = new_item.item_key
      and old_item.item_value = new_item.item_value
    join app.strategy_content_sources source_row
      on source_row.strategy_version_id = p_base_strategy_version_id
      and source_row.block_kind = new_item.block_kind
      and source_row.item_key = new_item.item_key
    union all
    select new_item.block_kind, new_item.item_key, 0, 'human_reason',
      null::uuid, null::uuid, null::uuid, private.strategy_sha256(p_reason)
    from new_items new_item
    left join old_items old_item
      on old_item.block_kind = new_item.block_kind
      and old_item.item_key = new_item.item_key
    where old_item.item_key is null
      or old_item.item_value is distinct from new_item.item_value
  ),
  role_aliases as (
    select item_row.id,
      private.strategy_role_brain_source_key(
        item_row.role_brain_version_id, item_row.id
      ) as source_key
    from app.role_brain_items item_row
    cross join version_scope
    where item_row.role_brain_version_id = version_scope.role_brain_version_id
  ),
  company_aliases as (
    select item_row.id,
      private.strategy_company_brain_source_key(
        item_row.company_brain_version_id, item_row.id
      ) as source_key
    from app.company_brain_items item_row
    cross join version_scope
    where item_row.company_brain_version_id
      = version_scope.company_brain_version_id
  ),
  entries as (
    select planned.block_kind, planned.item_key,
      pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sourceKind', planned.source_kind,
        'sourceKey', case planned.source_kind
          when 'role_brain_item' then role_alias.source_key
          when 'company_brain_item' then company_alias.source_key
          when 'member_message' then 'strategy_agent_member_message'
          else 'strategy_direct_edit_reason'
        end,
        'contentChecksum', planned.content_checksum
      ) order by planned.source_ordinal) as sources
    from planned_sources planned
    left join role_aliases role_alias
      on role_alias.id = planned.role_brain_item_id
    left join company_aliases company_alias
      on company_alias.id = planned.company_brain_item_id
    group by planned.block_kind, planned.item_key
  )
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'entries', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'block', case entries.block_kind
          when 'filter' then 'filters' else 'criteria' end,
        'itemKey', entries.item_key,
        'sources', entries.sources
      ) order by case entries.block_kind when 'filter' then 0 else 1 end,
        entries.item_key collate "C"
    ), '[]'::jsonb)
  )
  from entries
$function$;

create function private.strategy_agent_grounding_json(
  p_base_strategy_version_id uuid,
  p_new_filters jsonb,
  p_new_criteria jsonb,
  p_member_message text
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  grounding jsonb;
  entry jsonb;
  source jsonb;
  new_entries jsonb := '[]'::jsonb;
  new_sources jsonb;
begin
  grounding := private.strategy_direct_grounding_json(
    p_base_strategy_version_id,p_new_filters,p_new_criteria,p_member_message
  );
  for entry in select item.value
    from pg_catalog.jsonb_array_elements(grounding->'entries') item(value)
  loop
    new_sources := '[]'::jsonb;
    for source in select item.value
      from pg_catalog.jsonb_array_elements(entry->'sources') item(value)
    loop
      new_sources := new_sources || pg_catalog.jsonb_build_array(
        case when source->>'sourceKind'='human_reason' then
          pg_catalog.jsonb_build_object(
            'sourceKind','member_message',
            'sourceKey','strategy_agent_member_message',
            'contentChecksum',source->>'contentChecksum'
          ) else source end
      );
    end loop;
    new_entries := new_entries || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_set(entry,'{sources}',new_sources,false)
    );
  end loop;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'entries',new_entries
  );
end
$function$;

do $preserve_direct_edit_over_agent_sources$
declare
  original_definition text;
  updated_definition text;
begin
  original_definition := pg_catalog.pg_get_functiondef(
    'private.edit_strategy(uuid,uuid,uuid,uuid,text,bigint,text,jsonb,jsonb,text,uuid,uuid)'
      ::pg_catalog.regprocedure
  );
  updated_definition := pg_catalog.replace(
    original_definition,
    'company_brain_version_id, company_brain_item_id, content_checksum',
    'company_brain_version_id, company_brain_item_id, member_message_id, content_checksum'
  );
  updated_definition := pg_catalog.regexp_replace(
    updated_definition,
    $pattern$source_row[.]company_brain_version_id, source_row[.]company_brain_item_id,[[:space:]]+source_row[.]content_checksum$pattern$,
    E'source_row.company_brain_version_id, source_row.company_brain_item_id,\n    source_row.member_message_id, source_row.content_checksum',
    'g'
  );
  updated_definition := pg_catalog.regexp_replace(
    updated_definition,
    $pattern$0, 'human_reason', null, null, null, null,[[:space:]]+private[.]strategy_sha256[(]normalized_reason[)]$pattern$,
    $replacement$0, 'human_reason', null, null, null, null, null,
    private.strategy_sha256(normalized_reason)$replacement$,
    'g'
  );
  if updated_definition = original_definition
    or pg_catalog.strpos(updated_definition, 'source_row.member_message_id') = 0
    or pg_catalog.strpos(
      updated_definition,
      'company_brain_item_id, member_message_id, content_checksum'
    ) = 0
    or pg_catalog.strpos(
      updated_definition,
      '0, ''human_reason'', null, null, null, null, null,'
    ) = 0 then
    raise exception using errcode='23514',
      message='Could not preserve direct Strategy edits over agent sources.';
  end if;
  execute updated_definition;
end
$preserve_direct_edit_over_agent_sources$;

create function private.strategy_agent_lineage_is_valid(
  p_strategy_version_id uuid
)
returns boolean
language plpgsql
stable
strict
set search_path = ''
as $function$
declare
  version_record app.strategy_versions%rowtype;
  parent_record app.strategy_versions%rowtype;
  proposal_record app.strategy_change_proposals%rowtype;
  message_record app.strategy_messages%rowtype;
  parent_criteria jsonb;
  current_criteria jsonb;
  entry record;
  old_value jsonb;
  old_sources jsonb;
  new_sources jsonb;
  message_checksum text;
begin
  select version_row.* into version_record
  from app.strategy_versions version_row
  where version_row.id = p_strategy_version_id;
  select proposal_row.* into proposal_record
  from app.strategy_change_proposals proposal_row
  where proposal_row.applied_strategy_version_id = version_record.id
    and proposal_row.status = 'confirmed';
  select message_row.* into message_record
  from app.strategy_messages message_row
  where message_row.id = proposal_record.member_message_id
    and message_row.message_role = 'member';
  select version_row.* into parent_record
  from app.strategy_versions version_row
  where version_row.id = version_record.parent_version_id
    and version_row.strategy_id = version_record.strategy_id;

  if version_record.id is null
    or version_record.creation_channel <> 'agent_confirmed'
    or proposal_record.id is null
    or message_record.id is null
    or parent_record.id is null
    or parent_record.schema_version <> 2
    or proposal_record.base_strategy_version_id <> parent_record.id
    or version_record.change_reason is distinct from message_record.content
    or version_record.initiated_by_member_id is distinct from message_record.member_id
    or version_record.role_id is distinct from parent_record.role_id
    or version_record.company_id is distinct from parent_record.company_id
    or version_record.role_brain_id is distinct from parent_record.role_brain_id
    or version_record.company_brain_id is distinct from parent_record.company_brain_id
    or version_record.role_brain_version_id
      is distinct from parent_record.role_brain_version_id
    or version_record.company_brain_version_id
      is distinct from parent_record.company_brain_version_id
    or version_record.mapping_contract_id
      is distinct from parent_record.mapping_contract_id
    or version_record.content_checksum = parent_record.content_checksum then
    return false;
  end if;

  message_checksum := private.strategy_sha256(message_record.content);
  parent_criteria := private.strategy_criteria_json_from_rows(parent_record.id);
  current_criteria := private.strategy_criteria_json_from_rows(version_record.id);

  for entry in
    select leaf.item_key, leaf.item_value
    from private.strategy_filter_leaf_map(version_record.filters_json) leaf
  loop
    select leaf.item_value into old_value
    from private.strategy_filter_leaf_map(parent_record.filters_json) leaf
    where leaf.item_key = entry.item_key;
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'sourceOrdinal', source_row.source_ordinal,
      'sourceKind', source_row.source_kind,
      'roleBrainVersionId', source_row.role_brain_version_id,
      'roleBrainItemId', source_row.role_brain_item_id,
      'companyBrainVersionId', source_row.company_brain_version_id,
      'companyBrainItemId', source_row.company_brain_item_id,
      'memberMessageId', source_row.member_message_id,
      'contentChecksum', source_row.content_checksum
    ) order by source_row.source_ordinal) into new_sources
    from app.strategy_content_sources source_row
    where source_row.strategy_version_id = version_record.id
      and source_row.block_kind = 'filter'
      and source_row.item_key = entry.item_key;
    if old_value is not null and old_value = entry.item_value then
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sourceOrdinal', source_row.source_ordinal,
        'sourceKind', source_row.source_kind,
        'roleBrainVersionId', source_row.role_brain_version_id,
        'roleBrainItemId', source_row.role_brain_item_id,
        'companyBrainVersionId', source_row.company_brain_version_id,
        'companyBrainItemId', source_row.company_brain_item_id,
        'memberMessageId', source_row.member_message_id,
        'contentChecksum', source_row.content_checksum
      ) order by source_row.source_ordinal) into old_sources
      from app.strategy_content_sources source_row
      where source_row.strategy_version_id = parent_record.id
        and source_row.block_kind = 'filter'
        and source_row.item_key = entry.item_key;
      if new_sources is distinct from old_sources then return false; end if;
    elsif new_sources is distinct from pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'sourceOrdinal', 0,
        'sourceKind', 'member_message',
        'roleBrainVersionId', null,
        'roleBrainItemId', null,
        'companyBrainVersionId', null,
        'companyBrainItemId', null,
        'memberMessageId', message_record.id,
        'contentChecksum', message_checksum
      )
    ) then
      return false;
    end if;
    old_value := null; old_sources := null; new_sources := null;
  end loop;

  for entry in
    select item.value ->> 'id' as item_key, item.value as item_value
    from pg_catalog.jsonb_array_elements(current_criteria -> 'items') item(value)
  loop
    select item.value into old_value
    from pg_catalog.jsonb_array_elements(parent_criteria -> 'items') item(value)
    where item.value ->> 'id' = entry.item_key;
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'sourceOrdinal', source_row.source_ordinal,
      'sourceKind', source_row.source_kind,
      'roleBrainVersionId', source_row.role_brain_version_id,
      'roleBrainItemId', source_row.role_brain_item_id,
      'companyBrainVersionId', source_row.company_brain_version_id,
      'companyBrainItemId', source_row.company_brain_item_id,
      'memberMessageId', source_row.member_message_id,
      'contentChecksum', source_row.content_checksum
    ) order by source_row.source_ordinal) into new_sources
    from app.strategy_content_sources source_row
    where source_row.strategy_version_id = version_record.id
      and source_row.block_kind = 'criterion'
      and source_row.item_key = entry.item_key;
    if old_value is not null and old_value = entry.item_value then
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'sourceOrdinal', source_row.source_ordinal,
        'sourceKind', source_row.source_kind,
        'roleBrainVersionId', source_row.role_brain_version_id,
        'roleBrainItemId', source_row.role_brain_item_id,
        'companyBrainVersionId', source_row.company_brain_version_id,
        'companyBrainItemId', source_row.company_brain_item_id,
        'memberMessageId', source_row.member_message_id,
        'contentChecksum', source_row.content_checksum
      ) order by source_row.source_ordinal) into old_sources
      from app.strategy_content_sources source_row
      where source_row.strategy_version_id = parent_record.id
        and source_row.block_kind = 'criterion'
        and source_row.item_key = entry.item_key;
      if new_sources is distinct from old_sources then return false; end if;
    elsif new_sources is distinct from pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'sourceOrdinal', 0,
        'sourceKind', 'member_message',
        'roleBrainVersionId', null,
        'roleBrainItemId', null,
        'companyBrainVersionId', null,
        'companyBrainItemId', null,
        'memberMessageId', message_record.id,
        'contentChecksum', message_checksum
      )
    ) then
      return false;
    end if;
    old_value := null; old_sources := null; new_sources := null;
  end loop;
  return true;
exception when others then
  return false;
end
$function$;

alter function private.validate_strategy_v2_version(uuid)
  rename to validate_strategy_v2_version_pre_agent;

create function private.validate_strategy_v2_version(
  p_strategy_version_id uuid
)
returns void
language plpgsql
stable
set search_path = ''
as $function$
declare
  version_record app.strategy_versions%rowtype;
  criteria_json jsonb;
  grounding_json jsonb;
  proposal_record app.strategy_change_proposals%rowtype;
begin
  select version_row.* into version_record
  from app.strategy_versions version_row
  where version_row.id = p_strategy_version_id;
  if version_record.id is null or version_record.schema_version = 1 then
    return;
  end if;
  if version_record.creation_channel <> 'agent_confirmed' then
    perform private.validate_strategy_v2_version_pre_agent(
      p_strategy_version_id
    );
    return;
  end if;

  criteria_json := private.strategy_criteria_json_from_rows(version_record.id);
  grounding_json := private.strategy_grounding_json_from_rows(version_record.id);
  select proposal_row.* into proposal_record
  from app.strategy_change_proposals proposal_row
  where proposal_row.applied_strategy_version_id = version_record.id
    and proposal_row.status = 'confirmed';

  if version_record.schema_version <> 2
    or version_record.filters_schema_version <> 1
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id <>
      'crust-person-search-2025-11-01.strategy-filters-v1'
    or version_record.source <> 'human_edit'::app.strategy_version_source
    or version_record.ai_run_id is null
    or version_record.created_by_member_id is null
    or version_record.change_reason is distinct from
      private.normalize_strategy_reason(version_record.change_reason)
    or not private.strategy_criteria_v1_is_valid(
      criteria_json, version_record.filters_json
    )
    or version_record.filters_display_text is distinct from
      private.render_strategy_filters_v1(version_record.filters_json)
    or version_record.criteria_display_text is distinct from
      private.render_strategy_criteria_v1(criteria_json)
    or version_record.content_checksum is distinct from
      private.strategy_content_checksum(version_record.filters_json, criteria_json)
    or not private.strategy_grounding_v1_is_valid(
      grounding_json, version_record.filters_json, criteria_json
    )
    or version_record.grounding_checksum is distinct from
      private.strategy_grounding_checksum(grounding_json)
    or not private.strategy_agent_lineage_is_valid(version_record.id)
    or proposal_record.id is null
    or proposal_record.ai_run_id is distinct from version_record.ai_run_id
    or proposal_record.resolved_by_member_id
      is distinct from version_record.created_by_member_id
    or not exists (
      select 1
      from app.ai_runs run_row
      join app.strategy_agent_turns turn_row
        on turn_row.job_run_id = run_row.job_run_id
      where run_row.id = version_record.ai_run_id
        and run_row.capability = 'strategy_agent_response'
        and run_row.status = 'succeeded'::app.work_status
        and run_row.prompt_version_id = turn_row.prompt_version_id
        and turn_row.result_proposal_id = proposal_record.id
    )
    or not exists (
      select 1
      from app.feedback_events feedback_row
      where feedback_row.id = proposal_record.feedback_event_id
        and feedback_row.strategy_version_id = version_record.id
        and feedback_row.kind = 'strategy_edit'::app.feedback_kind
        and feedback_row.strategy_edit_schema_version = 1
        and feedback_row.source_type = 'strategy_agent_confirmation'
        and feedback_row.source_id = proposal_record.id
        and feedback_row.actor_member_id = version_record.created_by_member_id
        and feedback_row.reason_text = version_record.change_reason
        and feedback_row.role_id = version_record.role_id
        and feedback_row.company_id = version_record.company_id
    ) then
    raise exception using errcode = '23514',
      message = 'Agent-confirmed Strategy provenance is invalid.';
  end if;
end
$function$;

create trigger strategy_conversations_immutable
before update or delete on app.strategy_conversations
for each row execute function private.reject_immutable_product_row();

create trigger strategy_messages_immutable
before update or delete on app.strategy_messages
for each row execute function private.reject_immutable_product_row();

create trigger strategy_message_sources_immutable
before update or delete on app.strategy_message_sources
for each row execute function private.reject_immutable_product_row();

create function private.protect_strategy_agent_turn()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'Strategy agent turns cannot be deleted.';
  end if;
  if row(
    new.job_run_id, new.conversation_id, new.strategy_id, new.role_id,
    new.company_id, new.member_message_id, new.base_strategy_version_id,
    new.base_strategy_content_checksum,
    new.base_strategy_grounding_checksum,
    new.base_strategy_lock_version, new.role_brain_id,
    new.role_brain_version_id, new.role_brain_content_checksum,
    new.role_brain_lock_version, new.company_brain_id,
    new.company_brain_version_id, new.company_brain_content_checksum,
    new.company_brain_lock_version,
    new.message_history_through_sequence_number,
    new.strategy_history_through_version_number,
    new.history_manifest_checksum, new.input_as_of_date,
    new.input_company_name, new.input_role_title,
    new.input_envelope_checksum, new.input_utf8_byte_count,
    new.input_code_point_count, new.requester_member_id,
    new.prompt_version_id, new.prompt_schema_hash,
    new.submission_policy_id, new.initial_outbox_event_id,
    new.predecessor_job_run_id, new.created_at
  ) is distinct from row(
    old.job_run_id, old.conversation_id, old.strategy_id, old.role_id,
    old.company_id, old.member_message_id, old.base_strategy_version_id,
    old.base_strategy_content_checksum,
    old.base_strategy_grounding_checksum,
    old.base_strategy_lock_version, old.role_brain_id,
    old.role_brain_version_id, old.role_brain_content_checksum,
    old.role_brain_lock_version, old.company_brain_id,
    old.company_brain_version_id, old.company_brain_content_checksum,
    old.company_brain_lock_version,
    old.message_history_through_sequence_number,
    old.strategy_history_through_version_number,
    old.history_manifest_checksum, old.input_as_of_date,
    old.input_company_name, old.input_role_title,
    old.input_envelope_checksum, old.input_utf8_byte_count,
    old.input_code_point_count, old.requester_member_id,
    old.prompt_version_id, old.prompt_schema_hash,
    old.submission_policy_id, old.initial_outbox_event_id,
    old.predecessor_job_run_id, old.created_at
  ) or old.result_assistant_message_id is not null
    or new.result_assistant_message_id is null then
    raise exception using errcode = '55000',
      message = 'Strategy agent intent and result are immutable.';
  end if;
  return new;
end
$function$;

create trigger strategy_agent_turns_guarded
before update or delete on app.strategy_agent_turns
for each row execute function private.protect_strategy_agent_turn();

create function private.protect_strategy_change_proposal()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'Strategy change proposals cannot be deleted.';
  end if;
  if row(
    new.id, new.proposal_schema_version, new.strategy_agent_turn_id,
    new.conversation_id, new.strategy_id, new.role_id, new.company_id,
    new.member_message_id, new.assistant_message_id, new.ai_run_id,
    new.base_strategy_version_id, new.base_strategy_content_checksum,
    new.base_strategy_grounding_checksum, new.base_strategy_lock_version,
    new.changed_blocks, new.proposed_filters_json,
    new.proposed_criteria_json, new.readable_diff_json,
    new.diff_checksum, new.proposal_checksum,
    new.requires_warning_acknowledgement, new.created_at
  ) is distinct from row(
    old.id, old.proposal_schema_version, old.strategy_agent_turn_id,
    old.conversation_id, old.strategy_id, old.role_id, old.company_id,
    old.member_message_id, old.assistant_message_id, old.ai_run_id,
    old.base_strategy_version_id, old.base_strategy_content_checksum,
    old.base_strategy_grounding_checksum, old.base_strategy_lock_version,
    old.changed_blocks, old.proposed_filters_json,
    old.proposed_criteria_json, old.readable_diff_json,
    old.diff_checksum, old.proposal_checksum,
    old.requires_warning_acknowledgement, old.created_at
  ) or old.status <> 'pending'
    or new.status not in ('confirmed','rejected','stale','no_change') then
    raise exception using errcode = '55000',
      message = 'Strategy proposal transition is guarded.';
  end if;
  return new;
end
$function$;

create trigger strategy_change_proposals_guarded
before update or delete on app.strategy_change_proposals
for each row execute function private.protect_strategy_change_proposal();

create or replace function private.protect_strategy_generation_job_run()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if old.job_type not in (
    'generate-strategy-v1', 'respond-to-strategy-message-v1'
  ) then
    return new;
  end if;
  if tg_op = 'DELETE' or row(
    new.id, new.job_type, new.workload_lane, new.subject_type, new.subject_id,
    new.attempt_number, new.idempotency_key, new.input_json,
    new.correlation_id, new.created_at, new.trigger_kind,
    new.base_company_brain_version_id, new.base_company_brain_lock_version,
    new.refresh_bucket
  ) is distinct from row(
    old.id, old.job_type, old.workload_lane, old.subject_type, old.subject_id,
    old.attempt_number, old.idempotency_key, old.input_json,
    old.correlation_id, old.created_at, old.trigger_kind,
    old.base_company_brain_version_id, old.base_company_brain_lock_version,
    old.refresh_bucket
  ) then
    raise exception using errcode = '55000',
      message = 'A4 Strategy job identity is immutable.';
  end if;
  return new;
end
$function$;

create or replace function private.validate_strategy_idempotency_terminal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.scope ~ '^strategy\.(generate|generate_retry|edit|approve|agent_message|agent_retry|proposal_reject|proposal_confirm):'
    and exists (
      select 1
      from app.idempotency_records record_row
      where record_row.id = new.id and record_row.status = 'processing'
    ) then
    raise exception using errcode = '23514',
      message = 'A4 idempotency claims cannot commit while processing.';
  end if;
  return null;
end
$function$;

create function private.validate_strategy_agent_turn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  affected_job_id uuid;
  job_record app.job_runs%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
  history_json jsonb;
  reconstructed_input record;
begin
  if tg_table_name = 'strategy_agent_turns' then
    affected_job_id := new.job_run_id;
  else
    affected_job_id := new.id;
  end if;
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id = affected_job_id;
  select job_row.* into job_record
  from app.job_runs job_row
  where job_row.id = affected_job_id;

  if turn_record.job_run_id is null then
    if job_record.job_type = 'respond-to-strategy-message-v1' then
      raise exception using errcode = '23514',
        message = 'Strategy agent turn detail is missing.';
    end if;
    return null;
  end if;

  history_json := private.strategy_agent_history_json(
    turn_record.conversation_id,
    turn_record.strategy_id,
    turn_record.message_history_through_sequence_number,
    turn_record.strategy_history_through_version_number
  );
  select reconstructed.* into reconstructed_input
  from private.reconstruct_strategy_agent_input(
    turn_record.job_run_id
  ) reconstructed;
  if turn_record.history_manifest_checksum is distinct from
      private.strategy_sha256(private.strategy_canonical_json(history_json))
    or reconstructed_input.reconstructed_input_json is null
    or reconstructed_input.reconstructed_history_checksum is distinct from
      turn_record.history_manifest_checksum
    or reconstructed_input.reconstructed_envelope_checksum is distinct from
      turn_record.input_envelope_checksum
    or reconstructed_input.reconstructed_utf8_byte_count is distinct from
      turn_record.input_utf8_byte_count
    or reconstructed_input.reconstructed_code_point_count is distinct from
      turn_record.input_code_point_count
    or not exists (
      select 1
      from app.strategy_messages message_row
      where message_row.id = turn_record.member_message_id
        and message_row.message_role = 'member'
        and message_row.sequence_number
          = turn_record.message_history_through_sequence_number
    )
    or not exists (
      select 1
      from app.strategy_versions version_row
      where version_row.id = turn_record.base_strategy_version_id
        and version_row.version_number
          = turn_record.strategy_history_through_version_number
        and version_row.grounding_checksum
          = turn_record.base_strategy_grounding_checksum
    )
    or not exists (
      select 1
      from app.ai_prompt_versions prompt_row
      join app.strategy_ai_submission_policies policy_row
        on policy_row.id = turn_record.submission_policy_id
        and policy_row.capability = 'strategy_agent_response'
      join app.outbox_events initial_outbox
        on initial_outbox.id = turn_record.initial_outbox_event_id
      where prompt_row.id = turn_record.prompt_version_id
        and prompt_row.schema_hash = turn_record.prompt_schema_hash
        and prompt_row.capability = 'strategy_agent_response'
        and job_record.id = turn_record.job_run_id
        and job_record.job_type = 'respond-to-strategy-message-v1'
        and job_record.workload_lane = 'interactive'
        and job_record.subject_type = 'strategy'
        and job_record.subject_id = turn_record.strategy_id
        and job_record.input_json = pg_catalog.jsonb_build_object(
          'companyId', turn_record.company_id,
          'roleId', turn_record.role_id,
          'strategyId', turn_record.strategy_id
        )
        and initial_outbox.aggregate_type = 'strategy'
        and initial_outbox.aggregate_id = turn_record.strategy_id
        and initial_outbox.event_type
          = 'provena/strategy-agent.respond.requested.v1'
        and initial_outbox.payload_schema_version = 1
        and initial_outbox.correlation_id = job_record.correlation_id
        and initial_outbox.payload_json = pg_catalog.jsonb_build_object(
          'schemaVersion', 1,
          'recordId', job_record.id,
          'outboxEventId', initial_outbox.id,
          'companyId', turn_record.company_id,
          'roleId', turn_record.role_id,
          'candidacyId', null,
          'correlationId', job_record.correlation_id,
          'causationId', initial_outbox.causation_id
        )
    )
    or (job_record.status = 'succeeded') is distinct from
      (turn_record.result_assistant_message_id is not null)
    or (turn_record.result_proposal_id is not null
      and turn_record.result_assistant_message_id is null) then
    raise exception using errcode = '23514',
      message = 'Strategy agent turn envelope or history is invalid.';
  end if;

  if turn_record.predecessor_job_run_id is null then
    if job_record.attempt_number <> 1
      or job_record.trigger_kind <> 'strategy_agent_message'
      or not exists (
        select 1 from app.outbox_events outbox_row
        where outbox_row.id = turn_record.initial_outbox_event_id
          and outbox_row.causation_id = turn_record.member_message_id
      ) then
      raise exception using errcode = '23514',
        message = 'Initial Strategy agent turn is invalid.';
    end if;
  elsif not exists (
    select 1
    from app.strategy_agent_turns predecessor_turn
    join app.job_runs predecessor_job
      on predecessor_job.id = predecessor_turn.job_run_id
    join app.outbox_events initial_outbox
      on initial_outbox.id = turn_record.initial_outbox_event_id
    where predecessor_turn.job_run_id = turn_record.predecessor_job_run_id
      and predecessor_turn.member_message_id = turn_record.member_message_id
      and predecessor_turn.conversation_id = turn_record.conversation_id
      and predecessor_turn.strategy_id = turn_record.strategy_id
      and predecessor_turn.base_strategy_version_id
        = turn_record.base_strategy_version_id
      and predecessor_turn.base_strategy_content_checksum
        = turn_record.base_strategy_content_checksum
      and predecessor_turn.base_strategy_grounding_checksum
        = turn_record.base_strategy_grounding_checksum
      and predecessor_turn.base_strategy_lock_version
        = turn_record.base_strategy_lock_version
      and predecessor_turn.role_brain_version_id
        = turn_record.role_brain_version_id
      and predecessor_turn.company_brain_version_id
        = turn_record.company_brain_version_id
      and predecessor_turn.message_history_through_sequence_number
        = turn_record.message_history_through_sequence_number
      and predecessor_turn.strategy_history_through_version_number
        = turn_record.strategy_history_through_version_number
      and predecessor_turn.history_manifest_checksum
        = turn_record.history_manifest_checksum
      and predecessor_turn.input_as_of_date = turn_record.input_as_of_date
      and predecessor_turn.input_company_name = turn_record.input_company_name
      and predecessor_turn.input_role_title = turn_record.input_role_title
      and predecessor_turn.input_envelope_checksum
        = turn_record.input_envelope_checksum
      and predecessor_turn.input_utf8_byte_count
        = turn_record.input_utf8_byte_count
      and predecessor_turn.input_code_point_count
        = turn_record.input_code_point_count
      and (
        predecessor_job.status in ('failed','dead_lettered')
        or (
          predecessor_job.status='cancelled'
          and predecessor_job.error_code='requester_revoked'
        )
      )
      and predecessor_job.idempotency_key = job_record.idempotency_key
      and job_record.attempt_number = predecessor_job.attempt_number + 1
      and job_record.attempt_number <= 3
      and job_record.trigger_kind = 'strategy_agent_manual_retry'
      and initial_outbox.causation_id
        = predecessor_job.workflow_outbox_event_id
  ) then
    raise exception using errcode = '23514',
      message = 'Strategy agent retry lineage is invalid.';
  end if;
  return null;
end
$function$;

create constraint trigger strategy_agent_turns_aggregate_valid
after insert or update of result_assistant_message_id, result_proposal_id
on app.strategy_agent_turns
deferrable initially deferred
for each row execute function private.validate_strategy_agent_turn();

create constraint trigger strategy_agent_job_runs_aggregate_valid
after insert or update on app.job_runs
deferrable initially deferred
for each row execute function private.validate_strategy_agent_turn();

create function private.validate_strategy_message_sources()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  assistant_id uuid;
  message_record app.strategy_messages%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
begin
  if tg_table_name = 'strategy_messages' then
    assistant_id := new.id;
  else
    assistant_id := new.assistant_message_id;
  end if;
  select message_row.* into message_record
  from app.strategy_messages message_row
  where message_row.id = assistant_id;
  if message_record.id is null or message_record.message_role <> 'assistant' then
    return null;
  end if;
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row
  where turn_row.result_assistant_message_id = message_record.id;
  if turn_record.job_run_id is null
    or message_record.conversation_id <> turn_record.conversation_id
    or message_record.strategy_id <> turn_record.strategy_id
    or message_record.role_id <> turn_record.role_id
    or message_record.company_id <> turn_record.company_id
    or message_record.ai_run_id is distinct from (
      select run_row.id from app.ai_runs run_row
      where run_row.job_run_id = turn_record.job_run_id
        and run_row.status = 'succeeded'::app.work_status
    )
    or (
      message_record.assistant_kind = 'out_of_scope_refusal'
      and exists (
        select 1 from app.strategy_message_sources source_row
        where source_row.assistant_message_id = message_record.id
      )
    )
    or (
      message_record.assistant_kind <> 'out_of_scope_refusal'
      and not exists (
        select 1 from app.strategy_message_sources source_row
        where source_row.assistant_message_id = message_record.id
      )
    )
    or exists (
      select 1
      from app.strategy_message_sources source_row
      where source_row.assistant_message_id = message_record.id
        and source_row.strategy_agent_turn_id <> turn_record.job_run_id
    )
    or exists (
      select 1
      from (
        select source_row.claim_key,
          pg_catalog.count(*) as source_count,
          pg_catalog.min(source_row.source_ordinal) as minimum_ordinal,
          pg_catalog.max(source_row.source_ordinal) as maximum_ordinal
        from app.strategy_message_sources source_row
        where source_row.assistant_message_id = message_record.id
        group by source_row.claim_key
      ) grouped
      where grouped.minimum_ordinal <> 0
        or grouped.maximum_ordinal <> grouped.source_count - 1
    )
    or exists (
      select 1
      from app.strategy_message_sources source_row
      where source_row.assistant_message_id = message_record.id
        and (
          (
            source_row.source_kind = 'role_brain_item'
            and (
              source_row.role_brain_version_id
                is distinct from turn_record.role_brain_version_id
              or source_row.content_checksum is distinct from (
                select private.strategy_sha256(item_row.display_text)
                from app.role_brain_items item_row
                where item_row.id = source_row.role_brain_item_id
                  and item_row.role_brain_version_id
                    = source_row.role_brain_version_id
              )
            )
          ) or (
            source_row.source_kind = 'company_brain_item'
            and (
              source_row.company_brain_version_id
                is distinct from turn_record.company_brain_version_id
              or source_row.content_checksum is distinct from (
                select private.strategy_sha256(item_row.display_text)
                from app.company_brain_items item_row
                where item_row.id = source_row.company_brain_item_id
                  and item_row.company_brain_version_id
                    = source_row.company_brain_version_id
              )
            )
          ) or (
            source_row.source_kind = 'strategy_item'
            and not exists (
              select 1
              from app.strategy_versions version_row
              where version_row.id = source_row.strategy_version_id
                and version_row.strategy_id = turn_record.strategy_id
                and version_row.version_number
                  <= turn_record.strategy_history_through_version_number
                and (
                  (
                    source_row.strategy_block_kind = 'filters'
                    and exists (
                      select 1
                      from private.strategy_filter_leaf_map(
                        version_row.filters_json
                      ) leaf
                      where leaf.item_key = source_row.strategy_item_key
                        and source_row.content_checksum = private.strategy_sha256(
                          private.strategy_canonical_json(leaf.item_value)
                        )
                    )
                  ) or (
                    source_row.strategy_block_kind = 'criteria'
                    and exists (
                      select 1
                      from pg_catalog.jsonb_array_elements(
                        private.strategy_criteria_json_from_rows(version_row.id)
                          -> 'items'
                      ) item(value)
                      where item.value ->> 'id' = source_row.strategy_item_key
                        and source_row.content_checksum = private.strategy_sha256(
                          private.strategy_canonical_json(item.value)
                        )
                    )
                  )
                )
            )
          ) or (
            source_row.source_kind = 'member_message'
            and not exists (
              select 1
              from app.strategy_messages cited_message
              where cited_message.id = source_row.member_message_id
                and cited_message.conversation_id = turn_record.conversation_id
                and cited_message.message_role = 'member'
                and cited_message.sequence_number
                  <= turn_record.message_history_through_sequence_number
                and source_row.content_checksum
                  = private.strategy_sha256(cited_message.content)
            )
          )
        )
    ) then
    raise exception using errcode = '23514',
      message = 'Strategy assistant source provenance is invalid.';
  end if;
  return null;
end
$function$;

create constraint trigger strategy_messages_sources_valid
after insert on app.strategy_messages
deferrable initially deferred
for each row execute function private.validate_strategy_message_sources();

create constraint trigger strategy_message_sources_aggregate_valid
after insert on app.strategy_message_sources
deferrable initially deferred
for each row execute function private.validate_strategy_message_sources();

create function private.validate_strategy_change_proposal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  proposal_id uuid;
  proposal_record app.strategy_change_proposals%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
  assistant_record app.strategy_messages%rowtype;
  member_record app.strategy_messages%rowtype;
  base_version app.strategy_versions%rowtype;
  effective_filters jsonb;
  effective_criteria jsonb;
  effective_checksum text;
begin
  if tg_table_name = 'feedback_events' then
    if new.source_type <> 'strategy_agent_confirmation' then return null; end if;
    proposal_id := new.source_id;
  else
    proposal_id := new.id;
  end if;
  select proposal_row.* into proposal_record
  from app.strategy_change_proposals proposal_row
  where proposal_row.id = proposal_id;
  if proposal_record.id is null then
    if tg_table_name = 'feedback_events' then
      raise exception using errcode = '23514',
        message = 'Strategy agent Feedback proposal is missing.';
    end if;
    return null;
  end if;
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id = proposal_record.strategy_agent_turn_id;
  select message_row.* into assistant_record
  from app.strategy_messages message_row
  where message_row.id = proposal_record.assistant_message_id;
  select message_row.* into member_record
  from app.strategy_messages message_row
  where message_row.id = proposal_record.member_message_id;
  select version_row.* into base_version
  from app.strategy_versions version_row
  where version_row.id = proposal_record.base_strategy_version_id;
  effective_filters := coalesce(
    proposal_record.proposed_filters_json, base_version.filters_json
  );
  effective_criteria := coalesce(
    proposal_record.proposed_criteria_json,
    private.strategy_criteria_json_from_rows(base_version.id)
  );
  effective_checksum := private.strategy_content_checksum(
    effective_filters, effective_criteria
  );

  if turn_record.job_run_id is null
    or turn_record.result_assistant_message_id
      is distinct from assistant_record.id
    or turn_record.result_proposal_id is distinct from proposal_record.id
    or proposal_record.conversation_id <> turn_record.conversation_id
    or proposal_record.strategy_id <> turn_record.strategy_id
    or proposal_record.role_id <> turn_record.role_id
    or proposal_record.company_id <> turn_record.company_id
    or proposal_record.member_message_id <> turn_record.member_message_id
    or proposal_record.base_strategy_version_id
      <> turn_record.base_strategy_version_id
    or proposal_record.base_strategy_content_checksum
      <> turn_record.base_strategy_content_checksum
    or proposal_record.base_strategy_grounding_checksum
      <> turn_record.base_strategy_grounding_checksum
    or proposal_record.base_strategy_lock_version
      <> turn_record.base_strategy_lock_version
    or assistant_record.ai_run_id <> proposal_record.ai_run_id
    or assistant_record.assistant_kind not in (
      'proposed_change','pushback_warning'
    )
    or proposal_record.requires_warning_acknowledgement
      is distinct from (assistant_record.assistant_kind = 'pushback_warning')
    or member_record.message_role <> 'member'
    or base_version.schema_version <> 2
    or not private.strategy_filters_v1_is_valid(effective_filters)
    or not private.strategy_criteria_v1_is_valid(
      effective_criteria, effective_filters
    )
    or proposal_record.diff_checksum is distinct from private.strategy_sha256(
      private.strategy_canonical_json(proposal_record.readable_diff_json)
    )
    or proposal_record.proposal_checksum is distinct from
      private.strategy_agent_proposal_checksum(
        proposal_record.strategy_id,
        proposal_record.base_strategy_version_id,
        proposal_record.base_strategy_content_checksum,
        proposal_record.base_strategy_grounding_checksum,
        proposal_record.base_strategy_lock_version,
        proposal_record.member_message_id,
        proposal_record.changed_blocks,
        proposal_record.proposed_filters_json,
        proposal_record.proposed_criteria_json,
        proposal_record.diff_checksum,
        proposal_record.requires_warning_acknowledgement
      )
    or (proposal_record.status = 'no_change') is distinct from
      (effective_checksum = proposal_record.base_strategy_content_checksum)
    or (proposal_record.status = 'pending'
      and effective_checksum = proposal_record.base_strategy_content_checksum)
    or (
      proposal_record.status = 'confirmed'
      and not exists (
        select 1
        from app.strategy_versions version_row
        join app.feedback_events feedback_row
          on feedback_row.id = proposal_record.feedback_event_id
        where version_row.id = proposal_record.applied_strategy_version_id
          and version_row.strategy_id = proposal_record.strategy_id
          and version_row.parent_version_id
            = proposal_record.base_strategy_version_id
          and version_row.creation_channel = 'agent_confirmed'
          and version_row.content_checksum = effective_checksum
          and version_row.ai_run_id = proposal_record.ai_run_id
          and version_row.created_by_member_id
            = proposal_record.resolved_by_member_id
          and version_row.initiated_by_member_id = member_record.member_id
          and version_row.change_reason = member_record.content
          and feedback_row.strategy_version_id = version_row.id
          and feedback_row.strategy_edit_schema_version = 1
          and feedback_row.source_type = 'strategy_agent_confirmation'
          and feedback_row.source_id = proposal_record.id
          and feedback_row.actor_member_id
            = proposal_record.resolved_by_member_id
          and feedback_row.reason_text = member_record.content
      )
    ) then
    raise exception using errcode = '23514',
      message = 'Strategy change proposal aggregate is invalid.';
  end if;
  return null;
end
$function$;

create constraint trigger strategy_change_proposals_aggregate_valid
after insert or update on app.strategy_change_proposals
deferrable initially deferred
for each row execute function private.validate_strategy_change_proposal();

create constraint trigger feedback_events_strategy_agent_aggregate_valid
after insert on app.feedback_events
deferrable initially deferred
for each row execute function private.validate_strategy_change_proposal();

create function private.validate_strategy_agent_ai_run_provenance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  run_id uuid;
  run_record app.ai_runs%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
begin
  if tg_table_name = 'ai_runs' then run_id := new.id;
  else run_id := new.ai_run_id;
  end if;
  select run_row.* into run_record
  from app.ai_runs run_row where run_row.id = run_id;
  if run_record.id is null
    or run_record.capability <> 'strategy_agent_response' then
    return null;
  end if;
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id = run_record.job_run_id;
  if turn_record.job_run_id is null or not exists (
    select 1
    from app.ai_prompt_versions prompt_row
    where prompt_row.id = turn_record.prompt_version_id
      and run_record.prompt_version_id = prompt_row.id
      and prompt_row.capability = 'strategy_agent_response'
      and run_record.provider = prompt_row.provider
      and run_record.model = prompt_row.model_default
      and run_record.output_schema_version = 1
      and run_record.idempotency_key =
        'strategy-agent.execution:' || run_record.job_run_id::text
          || ':' || run_record.execution_attempt_number::text
      and run_record.input_manifest_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'jobId', run_record.job_run_id,
        'strategyId', turn_record.strategy_id,
        'baseStrategyVersionId', turn_record.base_strategy_version_id,
        'baseContentChecksum', turn_record.base_strategy_content_checksum,
        'baseGroundingChecksum', turn_record.base_strategy_grounding_checksum,
        'roleBrainVersionId', turn_record.role_brain_version_id,
        'roleBrainContentChecksum', turn_record.role_brain_content_checksum,
        'companyBrainVersionId', turn_record.company_brain_version_id,
        'companyBrainContentChecksum', turn_record.company_brain_content_checksum,
        'messageHistoryThroughSequenceNumber',
          turn_record.message_history_through_sequence_number,
        'strategyHistoryThroughVersionNumber',
          turn_record.strategy_history_through_version_number,
        'historyManifestChecksum', turn_record.history_manifest_checksum,
        'inputAsOfDate', turn_record.input_as_of_date,
        'inputEnvelopeChecksum', turn_record.input_envelope_checksum,
        'inputUtf8ByteCount', turn_record.input_utf8_byte_count,
        'inputCodePointCount', turn_record.input_code_point_count,
        'promptVersionId', prompt_row.id,
        'promptSchemaHash', prompt_row.schema_hash,
        'mappingContractId',
          'crust-person-search-2025-11-01.strategy-filters-v1'
      )
      and (
        select pg_catalog.count(*)
        from app.ai_run_sources source_row
        where source_row.ai_run_id = run_record.id
      ) = 3
      and exists (
        select 1 from app.ai_run_sources source_row
        where source_row.ai_run_id = run_record.id
          and source_row.ordinal = 0
          and source_row.source_type = 'role_brain_version'
          and source_row.source_id = turn_record.role_brain_version_id
          and source_row.content_checksum = turn_record.role_brain_content_checksum
          and source_row.source_label = 'role_brain'
      )
      and exists (
        select 1 from app.ai_run_sources source_row
        where source_row.ai_run_id = run_record.id
          and source_row.ordinal = 1
          and source_row.source_type = 'company_brain_version'
          and source_row.source_id = turn_record.company_brain_version_id
          and source_row.content_checksum
            = turn_record.company_brain_content_checksum
          and source_row.source_label = 'company_brain'
      )
      and exists (
        select 1 from app.ai_run_sources source_row
        where source_row.ai_run_id = run_record.id
          and source_row.ordinal = 2
          and source_row.source_type = 'strategy_agent_turn_history'
          and source_row.source_id = turn_record.job_run_id
          and source_row.content_checksum = turn_record.history_manifest_checksum
          and source_row.source_label = 'strategy_agent_history'
      )
  ) then
    raise exception using errcode = '23514',
      message = 'Strategy agent AI provenance is invalid.';
  end if;
  return null;
end
$function$;

create constraint trigger strategy_agent_ai_runs_provenance_valid
after insert or update on app.ai_runs
deferrable initially deferred
for each row execute function private.validate_strategy_agent_ai_run_provenance();

create constraint trigger strategy_agent_ai_run_sources_provenance_valid
after insert or update on app.ai_run_sources
deferrable initially deferred
for each row execute function private.validate_strategy_agent_ai_run_provenance();

create or replace function private.protect_strategy_ai_run_source()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if exists (
    select 1
    from app.ai_runs run_row
    where run_row.id = old.ai_run_id
      and run_row.capability in (
        'strategy_generation', 'strategy_agent_response'
      )
  ) then
    raise exception using errcode = '55000',
      message = 'A4 Strategy AI provenance is immutable.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$function$;

do $widen_generation_active_checks$
declare
  function_definition text;
  widened_definition text;
  function_oid regprocedure;
begin
  foreach function_oid in array array[
    'private.request_strategy_generation(uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)'::regprocedure,
    'private.retry_strategy_generation(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)'::regprocedure
  ]
  loop
    select pg_catalog.pg_get_functiondef(function_oid)
    into function_definition;
    widened_definition := pg_catalog.replace(
      function_definition,
      'where active_job.job_type = ''generate-strategy-v1''',
      'where active_job.job_type in (''generate-strategy-v1'', ''respond-to-strategy-message-v1'')'
    );
    if widened_definition = function_definition then
      raise exception using errcode = '23514',
        message = 'Expected generation active-job predicate was not found.';
    end if;
    execute widened_definition;
  end loop;
end
$widen_generation_active_checks$;

alter function private.register_strategy_workflow_run(uuid,uuid,text,uuid)
  rename to register_strategy_generation_workflow_run;

create function private.register_strategy_workflow_run(
  p_job_id uuid,
  p_outbox_event_id uuid,
  p_workflow_run_id text,
  p_correlation_id uuid
)
returns table (
  outcome text,
  job_status app.work_status,
  version_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
  event_record app.outbox_events%rowtype;
begin
  select job_row.* into target
  from app.job_runs job_row
  where job_row.id = p_job_id;
  if target.job_type = 'generate-strategy-v1' then
    return query select result.outcome, result.job_status, result.version_id
    from private.register_strategy_generation_workflow_run(
      p_job_id, p_outbox_event_id, p_workflow_run_id, p_correlation_id
    ) result;
    return;
  end if;
  if p_job_id is null or p_outbox_event_id is null
    or p_correlation_id is null or p_workflow_run_id is null
    or pg_catalog.btrim(p_workflow_run_id) <> p_workflow_run_id
    or pg_catalog.char_length(p_workflow_run_id) not between 1 and 255 then
    raise exception using errcode = '22023',
      message = 'Strategy workflow registration input is invalid.';
  end if;
  select job_row.* into target
  from app.job_runs job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'respond-to-strategy-message-v1'
    and job_row.subject_type = 'strategy'
  for update;
  if target.id is null then
    return query select 'not_found'::text, null::app.work_status, null::uuid;
    return;
  end if;
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id = target.id;
  if target.status in ('succeeded','failed','dead_lettered','cancelled') then
    return query select 'already_terminal'::text, target.status, null::uuid;
    return;
  end if;
  select outbox_row.* into event_record
  from app.outbox_events outbox_row
  where outbox_row.id = p_outbox_event_id
    and outbox_row.id = target.workflow_outbox_event_id
    and outbox_row.event_type = 'provena/strategy-agent.respond.requested.v1'
    and outbox_row.aggregate_type = 'strategy'
    and outbox_row.aggregate_id = target.subject_id
    and outbox_row.payload_schema_version = 1
    and outbox_row.correlation_id = p_correlation_id
    and outbox_row.correlation_id = target.correlation_id
    and outbox_row.payload_json = pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'recordId', target.id,
      'outboxEventId', outbox_row.id,
      'companyId', turn_record.company_id,
      'roleId', turn_record.role_id,
      'candidacyId', null,
      'correlationId', target.correlation_id,
      'causationId', outbox_row.causation_id
    )
    and outbox_row.status in ('processing','succeeded')
  for share;
  if event_record.id is null
    or (target.inngest_run_id is not null
      and target.inngest_run_id is distinct from p_workflow_run_id) then
    return query select 'duplicate_delivery'::text, target.status, null::uuid;
    return;
  end if;
  update app.job_runs job_row
  set inngest_run_id = p_workflow_run_id
  where job_row.id = target.id;
  return query select case when target.inngest_run_id is null
      then 'registered' else 'replayed' end,
    target.status, null::uuid;
end
$function$;

create function private.strategy_agent_input_json(
  p_as_of_date date,
  p_company_id uuid,
  p_role_id uuid,
  p_strategy_id uuid,
  p_strategy_version_id uuid,
  p_strategy_lock_version bigint,
  p_role_brain_id uuid,
  p_role_brain_version_id uuid,
  p_company_brain_id uuid,
  p_company_brain_version_id uuid,
  p_prompt_version_id uuid,
  p_history_json jsonb,
  p_history_manifest_checksum text,
  p_company_name text,
  p_role_title text,
  p_input_utf8_byte_count integer default null,
  p_input_code_point_count integer default null
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  role_items jsonb;
  company_items jsonb;
  role_coverage jsonb;
  company_coverage jsonb;
  criteria_json jsonb;
  grounding_json jsonb;
  result_json jsonb;
begin
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'contentChecksum', private.strategy_sha256(items.display_text),
      'coordinates', case
        when private.strategy_brain_coordinates_are_valid(
          items.structured_value_json
        ) then items.structured_value_json else null end,
      'ordinal', items.wire_ordinal,
      'section', items.section,
      'sourceKey', 'role_source_' || pg_catalog.lpad(
        items.source_number::text, 3, '0'
      ),
      'text', items.display_text
    ) order by items.source_number
  ), '[]'::jsonb) into role_items
  from (
    select item_row.*,
      (pg_catalog.row_number() over (
        partition by item_row.section order by item_row.ordinal, item_row.id
      ) - 1)::integer as wire_ordinal,
      pg_catalog.row_number() over (order by
        pg_catalog.array_position(array[
          'must_have','nice_to_have','anti_pattern','target_company',
          'target_background','salary_band','location_rule','seniority',
          'selling_point'
        ]::text[], item_row.section), item_row.ordinal, item_row.id
      ) as source_number
    from app.role_brain_items item_row
    where item_row.role_brain_version_id = p_role_brain_version_id
  ) items;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'contentChecksum', private.strategy_sha256(items.display_text),
      'coordinates', case
        when private.strategy_brain_coordinates_are_valid(
          items.structured_value_json
        ) then items.structured_value_json else null end,
      'ordinal', items.wire_ordinal,
      'section', items.section,
      'sourceKey', 'company_source_' || pg_catalog.lpad(
        items.source_number::text, 3, '0'
      ),
      'text', items.display_text
    ) order by items.source_number
  ), '[]'::jsonb) into company_items
  from (
    select item_row.*,
      (pg_catalog.row_number() over (
        partition by item_row.section order by item_row.ordinal, item_row.id
      ) - 1)::integer as wire_ordinal,
      pg_catalog.row_number() over (order by
        pg_catalog.array_position(array[
          'what_they_do','stage_and_funding','competitor','talent_source',
          'selling_point'
        ]::text[], item_row.section), item_row.ordinal, item_row.id
      ) as source_number
    from app.company_brain_items item_row
    where item_row.company_brain_version_id = p_company_brain_version_id
  ) items;

  select version_row.section_coverage_json into role_coverage
  from app.role_brain_versions version_row
  where version_row.id = p_role_brain_version_id;
  select pg_catalog.jsonb_build_object(
    'what_they_do', version_row.section_coverage_json
      -> 'what_they_do' ->> 'coverage',
    'stage_and_funding', version_row.section_coverage_json
      -> 'stage_and_funding' ->> 'coverage',
    'competitor', version_row.section_coverage_json
      -> 'competitor' ->> 'coverage',
    'talent_source', version_row.section_coverage_json
      -> 'talent_source' ->> 'coverage',
    'selling_point', version_row.section_coverage_json
      -> 'selling_point' ->> 'coverage'
  ) into company_coverage
  from app.company_brain_versions version_row
  where version_row.id = p_company_brain_version_id;
  criteria_json := private.strategy_criteria_json_from_rows(
    p_strategy_version_id
  );
  grounding_json := private.strategy_grounding_json_from_rows(
    p_strategy_version_id
  );

  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'asOfDate', p_as_of_date,
    'company', pg_catalog.jsonb_build_object(
      'id', company_row.id, 'name', p_company_name
    ),
    'role', pg_catalog.jsonb_build_object(
      'id', role_row.id, 'title', p_role_title
    ),
    'prompt', pg_catalog.jsonb_build_object(
      'id', prompt_row.id,
      'model', prompt_row.model_default,
      'outputSchema', prompt_row.output_schema_json,
      'schemaHash', prompt_row.schema_hash,
      'schemaVersion', 1,
      'template', prompt_row.prompt_template
    ),
    'roleBrain', pg_catalog.jsonb_build_object(
      'id', p_role_brain_id,
      'versionId', role_version.id,
      'versionNumber', role_version.version_number,
      'coverage', role_coverage,
      'items', role_items
    ),
    'companyBrain', pg_catalog.jsonb_build_object(
      'id', p_company_brain_id,
      'versionId', company_version.id,
      'versionNumber', company_version.version_number,
      'coverage', company_coverage,
      'items', company_items
    ),
    'strategy', pg_catalog.jsonb_build_object(
      'id', p_strategy_id,
      'versionId', strategy_version.id,
      'versionNumber', strategy_version.version_number,
      'rootLockVersion', p_strategy_lock_version,
      'contentChecksum', strategy_version.content_checksum,
      'groundingChecksum', strategy_version.grounding_checksum,
      'mappingContractId', strategy_version.mapping_contract_id,
      'content', pg_catalog.jsonb_build_object(
        'filters', strategy_version.filters_json,
        'criteria', criteria_json
      ),
      'grounding', grounding_json
    ),
    'conversation', pg_catalog.jsonb_build_object(
      'id', p_history_json -> 'conversationId',
      'messageHistoryThroughSequenceNumber',
        p_history_json -> 'messageHistoryThroughSequenceNumber',
      'messages', p_history_json -> 'messages'
    ),
    'history', pg_catalog.jsonb_build_object(
      'strategyHistoryThroughVersionNumber',
        p_history_json -> 'strategyHistoryThroughVersionNumber',
      'strategyVersions', p_history_json -> 'strategyVersions',
      'manifestChecksum', p_history_manifest_checksum
    ) || case
      when p_input_utf8_byte_count is not null
        and p_input_code_point_count is not null
      then pg_catalog.jsonb_build_object(
        'canonicalUtf8ByteCount', p_input_utf8_byte_count,
        'canonicalCodePointCount', p_input_code_point_count
      )
      else '{}'::jsonb
    end
  ) into result_json
  from app.companies company_row
  join app.roles role_row
    on role_row.id = p_role_id and role_row.company_id = company_row.id
  join app.role_brain_versions role_version
    on role_version.id = p_role_brain_version_id
  join app.company_brain_versions company_version
    on company_version.id = p_company_brain_version_id
  join app.strategy_versions strategy_version
    on strategy_version.id = p_strategy_version_id
      and strategy_version.strategy_id = p_strategy_id
  join app.ai_prompt_versions prompt_row
    on prompt_row.id = p_prompt_version_id
  where company_row.id = p_company_id
    and p_company_name is not null
    and pg_catalog.btrim(p_company_name) = p_company_name
    and pg_catalog.normalize(p_company_name,'NFC') = p_company_name
    and pg_catalog.char_length(p_company_name) between 1 and 500
    and p_role_title is not null
    and pg_catalog.btrim(p_role_title) = p_role_title
    and pg_catalog.normalize(p_role_title,'NFC') = p_role_title
    and pg_catalog.char_length(p_role_title) between 1 and 500;
  return result_json;
end
$function$;

create function private.strategy_agent_business_data_envelope(
  p_input_json jsonb
)
returns jsonb
language sql
immutable
strict
set search_path = ''
as $function$
  select pg_catalog.jsonb_set(
    p_input_json - 'prompt',
    '{history}',
    (p_input_json -> 'history')
      - 'canonicalUtf8ByteCount'
      - 'canonicalCodePointCount'
  )
$function$;

create function private.reconstruct_strategy_agent_input(p_job_id uuid)
returns table (
  reconstructed_input_json jsonb,
  reconstructed_history_checksum text,
  reconstructed_envelope_checksum text,
  reconstructed_utf8_byte_count integer,
  reconstructed_code_point_count integer
)
language plpgsql
stable
set search_path = ''
as $function$
declare
  turn_record app.strategy_agent_turns%rowtype;
  history_json jsonb;
  base_input_json jsonb;
  canonical_input text;
begin
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id = p_job_id;
  if turn_record.job_run_id is null then
    return query select null::jsonb,null::text,null::text,
      null::integer,null::integer;
    return;
  end if;
  history_json := private.strategy_agent_history_json(
    turn_record.conversation_id,turn_record.strategy_id,
    turn_record.message_history_through_sequence_number,
    turn_record.strategy_history_through_version_number
  );
  reconstructed_history_checksum := private.strategy_sha256(
    private.strategy_canonical_json(history_json)
  );
  base_input_json := private.strategy_agent_input_json(
    turn_record.input_as_of_date,turn_record.company_id,turn_record.role_id,
    turn_record.strategy_id,turn_record.base_strategy_version_id,
    turn_record.base_strategy_lock_version,turn_record.role_brain_id,
    turn_record.role_brain_version_id,turn_record.company_brain_id,
    turn_record.company_brain_version_id,turn_record.prompt_version_id,
    history_json,turn_record.history_manifest_checksum,
    turn_record.input_company_name,turn_record.input_role_title
  );
  if base_input_json is null then
    return query select null::jsonb,reconstructed_history_checksum,null::text,
      null::integer,null::integer;
    return;
  end if;
  canonical_input := private.strategy_canonical_json(
    private.strategy_agent_business_data_envelope(base_input_json)
  );
  reconstructed_envelope_checksum := private.strategy_sha256(canonical_input);
  reconstructed_utf8_byte_count := pg_catalog.octet_length(
    pg_catalog.convert_to(canonical_input,'UTF8')
  );
  reconstructed_code_point_count := pg_catalog.char_length(canonical_input);
  reconstructed_input_json := private.strategy_agent_input_json(
    turn_record.input_as_of_date,turn_record.company_id,turn_record.role_id,
    turn_record.strategy_id,turn_record.base_strategy_version_id,
    turn_record.base_strategy_lock_version,turn_record.role_brain_id,
    turn_record.role_brain_version_id,turn_record.company_brain_id,
    turn_record.company_brain_version_id,turn_record.prompt_version_id,
    history_json,turn_record.history_manifest_checksum,
    turn_record.input_company_name,turn_record.input_role_title,
    reconstructed_utf8_byte_count,reconstructed_code_point_count
  );
  return next;
end
$function$;

create function private.submit_strategy_agent_message(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_conversation_id uuid,
  p_expected_strategy_version_id uuid,
  p_expected_strategy_content_checksum text,
  p_expected_strategy_lock_version bigint,
  p_expected_role_brain_version_id uuid,
  p_expected_company_brain_version_id uuid,
  p_message text,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  company_id uuid,
  role_id uuid,
  strategy_id uuid,
  conversation_id uuid,
  member_message_id uuid,
  job_id uuid,
  outbox_event_id uuid,
  correlation_id uuid,
  attempt_number integer,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  conversation_record app.strategy_conversations%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  policy_record app.strategy_ai_submission_policies%rowtype;
  bucket_record app.strategy_ai_submission_buckets%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  replay_job app.job_runs%rowtype;
  replay_turn app.strategy_agent_turns%rowtype;
  normalized_message text;
  request_scope text;
  request_hash text;
  created_conversation_id uuid := pg_catalog.gen_random_uuid();
  created_message_id uuid := pg_catalog.gen_random_uuid();
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  next_sequence integer;
  history_json jsonb;
  history_checksum text;
  base_input_json jsonb;
  canonical_input text;
  input_as_of_date date;
  input_envelope_checksum text;
  input_byte_count integer;
  input_code_point_count integer;
  new_claim boolean := false;
  bucket_created boolean := false;
begin
  normalized_message := private.normalize_strategy_reason(p_message);
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_expected_strategy_version_id is null
    or p_expected_strategy_content_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_strategy_lock_version is null
    or p_expected_strategy_lock_version < 0
    or p_expected_role_brain_version_id is null
    or p_expected_company_brain_version_id is null
    or normalized_message is null
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  select role_row.* into role_record
  from app.roles role_row where role_row.id = p_role_id;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  elsif role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = role_record.company_id;
  if strategy_record.id is null then
    return query select 'strategy_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  request_scope := 'strategy.agent_message:' || p_actor_member_id::text
    || ':' || strategy_record.id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'action', 'submit_agent_message',
      'actorMemberId', p_actor_member_id,
      'actorAuthUserId', p_actor_auth_user_id,
      'roleId', p_role_id,
      'strategyId', strategy_record.id,
      'conversationId', p_conversation_id,
      'expectedStrategyVersionId', p_expected_strategy_version_id,
      'expectedStrategyContentChecksum',
        p_expected_strategy_content_checksum,
      'expectedStrategyLockVersion', p_expected_strategy_lock_version,
      'expectedRoleBrainVersionId', p_expected_role_brain_version_id,
      'expectedCompanyBrainVersionId', p_expected_company_brain_version_id,
      'message', normalized_message
    )
  ));

  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  select company_row.* into company_record
  from app.companies company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles role_row
  where role_row.id = p_role_id
    and role_row.company_id = company_record.id
  for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  elsif company_record.id is null or company_record.status <> 'active'
    or company_record.archived_at is not null
    or role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  delete from app.idempotency_records expired
  where expired.scope = request_scope
    and expired.idempotency_key = p_idempotency_key::text
    and expired.expires_at <= pg_catalog.transaction_timestamp()
    and expired.status in ('completed','failed');
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, started_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  ) on conflict (scope,idempotency_key) do nothing
  returning * into idempotency_record;
  new_claim := idempotency_record.id is not null;

  if not new_claim then
    select record_row.* into idempotency_record
    from app.idempotency_records record_row
    where record_row.scope = request_scope
      and record_row.idempotency_key = p_idempotency_key::text
    for update;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type <> 'job_run'
      or idempotency_record.resource_id is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
        null::uuid, null::integer, false;
      return;
    end if;
    select job_row.* into replay_job
    from app.job_runs job_row
    join app.strategy_agent_turns turn_row
      on turn_row.job_run_id = job_row.id
    where job_row.id = idempotency_record.resource_id
      and turn_row.strategy_id = strategy_record.id
      and turn_row.role_id = role_record.id
      and turn_row.company_id = company_record.id;
    select turn_row.* into replay_turn
    from app.strategy_agent_turns turn_row
    where turn_row.job_run_id = replay_job.id;
    if replay_job.id is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
        null::uuid, null::integer, false;
      return;
    end if;
    return query select 'replayed'::text, replay_turn.company_id,
      replay_turn.role_id, replay_turn.strategy_id,
      replay_turn.conversation_id, replay_turn.member_message_id,
      replay_job.id, replay_turn.initial_outbox_event_id,
      replay_job.correlation_id, replay_job.attempt_number, true;
    return;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions prompt_row
  where prompt_row.capability = 'strategy_agent_response'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for key share;
  if prompt_record.id is null then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  select bucket_row.* into bucket_record
  from app.strategy_ai_submission_buckets bucket_row
  where bucket_row.capability = 'strategy_agent_response'
    and bucket_row.member_id = actor_record.id
    and bucket_row.role_id = role_record.id
    and bucket_row.bucket_date
      = (pg_catalog.transaction_timestamp() at time zone 'UTC')::date
  for update;
  if bucket_record.id is null then
    select policy_row.* into policy_record
    from app.strategy_ai_submission_policies policy_row
    where policy_row.capability = 'strategy_agent_response'
      and policy_row.activated_at is not null
      and policy_row.retired_at is null
    for key share;
    if policy_record.id is null then
      delete from app.idempotency_records where id = idempotency_record.id;
      return query select 'rate_limited'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
        null::uuid, null::integer, false;
      return;
    end if;
    insert into app.strategy_ai_submission_buckets (
      capability, member_id, role_id, company_id, bucket_date,
      submission_policy_id, submission_count
    ) values (
      'strategy_agent_response', actor_record.id, role_record.id,
      company_record.id,
      (pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
      policy_record.id, 0
    ) on conflict on constraint strategy_ai_submission_buckets_identity_key
      do nothing;
    bucket_created := found;
    select bucket_row.* into bucket_record
    from app.strategy_ai_submission_buckets bucket_row
    where bucket_row.capability = 'strategy_agent_response'
      and bucket_row.member_id = actor_record.id
      and bucket_row.role_id = role_record.id
      and bucket_row.bucket_date
        = (pg_catalog.transaction_timestamp() at time zone 'UTC')::date
    for update;
  end if;
  select policy_row.* into policy_record
  from app.strategy_ai_submission_policies policy_row
  where policy_row.id = bucket_record.submission_policy_id
    and policy_row.capability = 'strategy_agent_response'
  for key share;
  if policy_record.id is null
    or bucket_record.submission_count >= policy_record.daily_submission_limit then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'rate_limited'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains brain_row
  where brain_row.role_id = role_record.id for update;
  select version_row.* into role_version
  from app.role_brain_versions version_row
  where version_row.id = p_expected_role_brain_version_id
    and version_row.role_brain_id = role_brain_record.id for share;
  select brain_row.* into company_brain_record
  from app.company_brains brain_row
  where brain_row.company_id = company_record.id for update;
  select version_row.* into company_version
  from app.company_brain_versions version_row
  where version_row.id = p_expected_company_brain_version_id
    and version_row.company_brain_id = company_brain_record.id for share;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.id = strategy_record.id
    and strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id for update;
  select version_row.* into version_record
  from app.strategy_versions version_row
  where version_row.id = p_expected_strategy_version_id
    and version_row.strategy_id = strategy_record.id;

  if role_brain_record.current_version_id
      is distinct from role_version.id
    or role_brain_record.latest_approved_version_id
      is distinct from role_version.id
    or role_version.schema_version <> 1
    or company_brain_record.current_version_id
      is distinct from company_version.id
    or not private.strategy_company_brain_version_is_ready(company_version.id)
    or strategy_record.current_version_id is distinct from version_record.id
    or strategy_record.lock_version
      is distinct from p_expected_strategy_lock_version
    or version_record.content_checksum
      is distinct from p_expected_strategy_content_checksum
    or version_record.schema_version <> 2
    or version_record.role_brain_version_id is distinct from role_version.id
    or version_record.company_brain_version_id
      is distinct from company_version.id
    or not private.strategy_v2_snapshot_is_supported(version_record.id) then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'stale'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  if exists (
    select 1 from app.job_runs active_job
    where active_job.job_type in (
        'generate-strategy-v1','respond-to-strategy-message-v1'
      )
      and active_job.subject_type = 'strategy'
      and active_job.subject_id = strategy_record.id
      and active_job.status in ('pending','processing')
  ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'already_active'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  if p_conversation_id is null then
    if exists (
      select 1 from app.strategy_conversations existing
      where existing.strategy_id = strategy_record.id
    ) then
      delete from app.idempotency_records where id = idempotency_record.id;
      if bucket_created then
        delete from app.strategy_ai_submission_buckets
        where id = bucket_record.id and submission_count = 0;
      end if;
      return query select 'conversation_conflict'::text,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    conversation_record.id := created_conversation_id;
    next_sequence := 1;
  else
    select conversation_row.* into conversation_record
    from app.strategy_conversations conversation_row
    where conversation_row.id = p_conversation_id
      and conversation_row.strategy_id = strategy_record.id
      and conversation_row.role_id = role_record.id
      and conversation_row.company_id = company_record.id
    for update;
    if conversation_record.id is null then
      delete from app.idempotency_records where id = idempotency_record.id;
      if bucket_created then
        delete from app.strategy_ai_submission_buckets
        where id = bucket_record.id and submission_count = 0;
      end if;
      return query select 'conversation_conflict'::text,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    select coalesce(pg_catalog.max(message_row.sequence_number),0) + 1
    into next_sequence
    from app.strategy_messages message_row
    where message_row.conversation_id = conversation_record.id;
  end if;
  if next_sequence > 1000 or version_record.version_number > 1000 then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'input_too_large'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  history_json := private.strategy_agent_history_json(
    conversation_record.id, strategy_record.id, next_sequence,
    version_record.version_number, created_message_id,
    normalized_message, actor_record.id
  );
  history_checksum := private.strategy_sha256(
    private.strategy_canonical_json(history_json)
  );
  input_as_of_date := (
    pg_catalog.transaction_timestamp() at time zone 'UTC'
  )::date;
  base_input_json := private.strategy_agent_input_json(
    input_as_of_date,
    company_record.id, role_record.id, strategy_record.id,
    version_record.id, strategy_record.lock_version,
    role_brain_record.id, role_version.id,
    company_brain_record.id, company_version.id,
    prompt_record.id, history_json, history_checksum,
    company_record.name,role_record.title
  );
  canonical_input := private.strategy_canonical_json(
    private.strategy_agent_business_data_envelope(base_input_json)
  );
  input_byte_count := pg_catalog.octet_length(
    pg_catalog.convert_to(canonical_input, 'UTF8')
  );
  input_code_point_count := pg_catalog.char_length(canonical_input);
  input_envelope_checksum := private.strategy_sha256(canonical_input);
  if base_input_json is null or input_byte_count > 900000
    or input_code_point_count > 250000 then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'input_too_large'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  if p_conversation_id is null then
    insert into app.strategy_conversations (
      id, strategy_id, role_id, company_id, created_by_member_id
    ) values (
      conversation_record.id, strategy_record.id, role_record.id,
      company_record.id, actor_record.id
    );
  end if;
  insert into app.strategy_messages (
    id, conversation_id, strategy_id, role_id, company_id,
    sequence_number, message_schema_version, message_role, content, member_id
  ) values (
    created_message_id, conversation_record.id, strategy_record.id,
    role_record.id, company_record.id, next_sequence, 1, 'member',
    normalized_message, actor_record.id
  );
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  ) values (
    created_outbox_id, 'strategy', strategy_record.id,
    'provena/strategy-agent.respond.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'recordId', created_job_id,
      'outboxEventId', created_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'correlationId', p_correlation_id,
      'causationId', created_message_id
    ), 1, 'strategy:agent:' || created_job_id::text || ':initial',
    p_correlation_id, created_message_id
  );
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id,
    trigger_kind, workflow_outbox_event_id, created_at
  ) values (
    created_job_id, 'respond-to-strategy-message-v1', 'interactive',
    'strategy', strategy_record.id, 'pending', 1,
    'strategy.agent:' || created_message_id::text,
    pg_catalog.jsonb_build_object(
      'companyId', company_record.id,
      'roleId', role_record.id,
      'strategyId', strategy_record.id
    ), p_correlation_id, 'strategy_agent_message', created_outbox_id,
    pg_catalog.transaction_timestamp()
  );
  insert into app.strategy_agent_turns (
    job_run_id, conversation_id, strategy_id, role_id, company_id,
    member_message_id, base_strategy_version_id,
    base_strategy_content_checksum, base_strategy_grounding_checksum,
    base_strategy_lock_version, role_brain_id, role_brain_version_id,
    role_brain_content_checksum, role_brain_lock_version,
    company_brain_id, company_brain_version_id,
    company_brain_content_checksum, company_brain_lock_version,
    message_history_through_sequence_number,
    strategy_history_through_version_number, history_manifest_checksum,
    input_as_of_date,input_company_name,input_role_title,
    input_envelope_checksum,
    input_utf8_byte_count, input_code_point_count, requester_member_id,
    prompt_version_id, prompt_schema_hash, submission_policy_id,
    initial_outbox_event_id, predecessor_job_run_id
  ) values (
    created_job_id, conversation_record.id, strategy_record.id,
    role_record.id, company_record.id, created_message_id,
    version_record.id, version_record.content_checksum,
    version_record.grounding_checksum, strategy_record.lock_version,
    role_brain_record.id, role_version.id, role_version.content_checksum,
    role_brain_record.lock_version, company_brain_record.id,
    company_version.id, company_version.content_checksum,
    company_brain_record.lock_version, next_sequence,
    version_record.version_number, history_checksum,input_as_of_date,
    company_record.name,role_record.title,input_envelope_checksum,input_byte_count,
    input_code_point_count, actor_record.id, prompt_record.id,
    prompt_record.schema_hash, bucket_record.submission_policy_id,
    created_outbox_id, null
  );
  update app.strategy_ai_submission_buckets bucket_row
  set submission_count = bucket_row.submission_count + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where bucket_row.id = bucket_record.id;
  update app.idempotency_records record_row
  set status = 'completed', resource_type = 'job_run',
    resource_id = created_job_id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'companyId', company_record.id,
      'roleId', role_record.id, 'strategyId', strategy_record.id,
      'conversationId', conversation_record.id,
      'memberMessageId', created_message_id, 'jobId', created_job_id,
      'outboxEventId', created_outbox_id,
      'correlationId', p_correlation_id, 'attemptNumber', 1
    ), completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    request_id, correlation_id, after_json, occurred_at
  ) values (
    'strategy.agent_message_requested', 'job_run', created_job_id,
    'member', actor_record.id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id, 'roleId', role_record.id,
      'companyId', company_record.id,
      'conversationId', conversation_record.id,
      'memberMessageId', created_message_id,
      'promptVersionId', prompt_record.id,
      'submissionPolicyId', bucket_record.submission_policy_id,
      'attemptNumber', 1, 'messageCodePointCount',
      pg_catalog.char_length(normalized_message),
      'inputAsOfDate',input_as_of_date,
      'inputEnvelopeChecksum',input_envelope_checksum,
      'inputUtf8ByteCount', input_byte_count,
      'inputCodePointCount', input_code_point_count
    ), pg_catalog.transaction_timestamp()
  );
  return query select 'created'::text, company_record.id, role_record.id,
    strategy_record.id, conversation_record.id, created_message_id,
    created_job_id, created_outbox_id, p_correlation_id, 1, false;
end
$function$;

create function private.retry_strategy_agent_turn(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_terminal_job_id uuid,
  p_expected_strategy_version_id uuid,
  p_expected_strategy_content_checksum text,
  p_expected_strategy_lock_version bigint,
  p_expected_role_brain_version_id uuid,
  p_expected_company_brain_version_id uuid,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  company_id uuid,
  role_id uuid,
  strategy_id uuid,
  conversation_id uuid,
  member_message_id uuid,
  job_id uuid,
  outbox_event_id uuid,
  correlation_id uuid,
  attempt_number integer,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  policy_record app.strategy_ai_submission_policies%rowtype;
  bucket_record app.strategy_ai_submission_buckets%rowtype;
  predecessor_job app.job_runs%rowtype;
  predecessor_turn app.strategy_agent_turns%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  replay_job app.job_runs%rowtype;
  replay_turn app.strategy_agent_turns%rowtype;
  request_scope text;
  request_hash text;
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  history_json jsonb;
  reconstructed_input record;
  new_claim boolean := false;
  bucket_created boolean := false;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_terminal_job_id is null
    or p_expected_strategy_version_id is null
    or p_expected_strategy_content_checksum !~ '^[0-9a-f]{64}$'
    or p_expected_strategy_lock_version is null
    or p_expected_strategy_lock_version < 0
    or p_expected_role_brain_version_id is null
    or p_expected_company_brain_version_id is null
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;
  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  select role_row.* into role_record
  from app.roles role_row where role_row.id = p_role_id;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = role_record.company_id;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  elsif role_record.id is null or strategy_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;
  request_scope := 'strategy.agent_retry:' || actor_record.id::text
    || ':' || strategy_record.id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'action', 'retry_agent_turn',
      'actorMemberId', p_actor_member_id,
      'actorAuthUserId', p_actor_auth_user_id,
      'roleId', p_role_id, 'strategyId', strategy_record.id,
      'terminalJobId', p_terminal_job_id,
      'expectedStrategyVersionId', p_expected_strategy_version_id,
      'expectedStrategyContentChecksum',
        p_expected_strategy_content_checksum,
      'expectedStrategyLockVersion', p_expected_strategy_lock_version,
      'expectedRoleBrainVersionId', p_expected_role_brain_version_id,
      'expectedCompanyBrainVersionId', p_expected_company_brain_version_id
    )
  ));

  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status for share;
  select company_row.* into company_record
  from app.companies company_row
  where company_row.id = role_record.company_id for share;
  select role_row.* into role_record
  from app.roles role_row
  where role_row.id = p_role_id
    and role_row.company_id = company_record.id for share;
  if actor_record.id is null or company_record.status <> 'active'
    or company_record.archived_at is not null
    or role_record.status = 'archived' or role_record.archived_at is not null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;
  delete from app.idempotency_records expired
  where expired.scope = request_scope
    and expired.idempotency_key = p_idempotency_key::text
    and expired.expires_at <= pg_catalog.transaction_timestamp()
    and expired.status in ('completed','failed');
  insert into app.idempotency_records (
    scope,idempotency_key,request_hash,status,started_at,expires_at
  ) values (
    request_scope,p_idempotency_key::text,request_hash,'processing',
    pg_catalog.transaction_timestamp(),
    pg_catalog.transaction_timestamp() + interval '24 hours'
  ) on conflict (scope,idempotency_key) do nothing
  returning * into idempotency_record;
  new_claim := idempotency_record.id is not null;
  if not new_claim then
    select record_row.* into idempotency_record
    from app.idempotency_records record_row
    where record_row.scope = request_scope
      and record_row.idempotency_key = p_idempotency_key::text for update;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type <> 'job_run' then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
        null::uuid, null::integer, false;
      return;
    end if;
    select job_row.* into replay_job
    from app.job_runs job_row
    where job_row.id = idempotency_record.resource_id;
    select turn_row.* into replay_turn
    from app.strategy_agent_turns turn_row
    where turn_row.job_run_id = replay_job.id
      and turn_row.strategy_id = strategy_record.id;
    if replay_turn.job_run_id is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
        null::uuid, null::integer, false;
      return;
    end if;
    return query select 'replayed'::text, replay_turn.company_id,
      replay_turn.role_id, replay_turn.strategy_id,
      replay_turn.conversation_id, replay_turn.member_message_id,
      replay_job.id, replay_turn.initial_outbox_event_id,
      replay_job.correlation_id, replay_job.attempt_number, true;
    return;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions prompt_row
  where prompt_row.capability = 'strategy_agent_response'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null for key share;
  if prompt_record.id is null then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;
  select bucket_row.* into bucket_record
  from app.strategy_ai_submission_buckets bucket_row
  where bucket_row.capability = 'strategy_agent_response'
    and bucket_row.member_id = actor_record.id
    and bucket_row.role_id = role_record.id
    and bucket_row.bucket_date
      = (pg_catalog.transaction_timestamp() at time zone 'UTC')::date
  for update;
  if bucket_record.id is null then
    select policy_row.* into policy_record
    from app.strategy_ai_submission_policies policy_row
    where policy_row.capability = 'strategy_agent_response'
      and policy_row.activated_at is not null
      and policy_row.retired_at is null for key share;
    if policy_record.id is null then
      delete from app.idempotency_records where id = idempotency_record.id;
      return query select 'rate_limited'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
        null::uuid, null::integer, false;
      return;
    end if;
    insert into app.strategy_ai_submission_buckets (
      capability,member_id,role_id,company_id,bucket_date,
      submission_policy_id,submission_count
    ) values (
      'strategy_agent_response',actor_record.id,role_record.id,
      company_record.id,
      (pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
      policy_record.id,0
    ) on conflict on constraint strategy_ai_submission_buckets_identity_key
      do nothing;
    bucket_created := found;
    select bucket_row.* into bucket_record
    from app.strategy_ai_submission_buckets bucket_row
    where bucket_row.capability = 'strategy_agent_response'
      and bucket_row.member_id = actor_record.id
      and bucket_row.role_id = role_record.id
      and bucket_row.bucket_date
        = (pg_catalog.transaction_timestamp() at time zone 'UTC')::date
    for update;
  end if;
  select policy_row.* into policy_record
  from app.strategy_ai_submission_policies policy_row
  where policy_row.id = bucket_record.submission_policy_id
    and policy_row.capability = 'strategy_agent_response' for key share;
  if policy_record.id is null
    or bucket_record.submission_count >= policy_record.daily_submission_limit then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0; end if;
    return query select 'rate_limited'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  select job_row.* into predecessor_job
  from app.job_runs job_row
  where job_row.id = p_terminal_job_id
    and job_row.job_type = 'respond-to-strategy-message-v1' for update;
  select turn_row.* into predecessor_turn
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id = predecessor_job.id;
  if predecessor_job.id is null
    or predecessor_turn.strategy_id <> strategy_record.id
    or not (
      predecessor_job.status in ('failed','dead_lettered')
      or (
        predecessor_job.status='cancelled'
        and predecessor_job.error_code='requester_revoked'
      )
    )
    or predecessor_job.attempt_number >= 3
    or predecessor_turn.result_assistant_message_id is not null
    or exists (select 1 from app.strategy_agent_turns successor
      where successor.predecessor_job_run_id = predecessor_job.id)
    or exists (
      select 1 from app.strategy_messages later_message
      where later_message.conversation_id = predecessor_turn.conversation_id
        and later_message.sequence_number
          > predecessor_turn.message_history_through_sequence_number
    ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0; end if;
    return query select 'retry_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains brain_row
  where brain_row.id = predecessor_turn.role_brain_id for update;
  select version_row.* into role_version
  from app.role_brain_versions version_row
  where version_row.id=predecessor_turn.role_brain_version_id
    and version_row.role_brain_id=predecessor_turn.role_brain_id for share;
  select brain_row.* into company_brain_record
  from app.company_brains brain_row
  where brain_row.id = predecessor_turn.company_brain_id for update;
  select version_row.* into company_version
  from app.company_brain_versions version_row
  where version_row.id=predecessor_turn.company_brain_version_id
    and version_row.company_brain_id=predecessor_turn.company_brain_id
  for share;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.id = predecessor_turn.strategy_id for update;
  select version_row.* into version_record
  from app.strategy_versions version_row
  where version_row.id = predecessor_turn.base_strategy_version_id;
  if strategy_record.current_version_id
      is distinct from p_expected_strategy_version_id
    or strategy_record.current_version_id
      is distinct from predecessor_turn.base_strategy_version_id
    or strategy_record.lock_version
      is distinct from p_expected_strategy_lock_version
    or strategy_record.lock_version
      is distinct from predecessor_turn.base_strategy_lock_version
    or version_record.content_checksum
      is distinct from p_expected_strategy_content_checksum
    or version_record.content_checksum
      is distinct from predecessor_turn.base_strategy_content_checksum
    or version_record.grounding_checksum
      is distinct from predecessor_turn.base_strategy_grounding_checksum
    or version_record.schema_version<>2
    or version_record.role_brain_version_id
      is distinct from predecessor_turn.role_brain_version_id
    or version_record.company_brain_version_id
      is distinct from predecessor_turn.company_brain_version_id
    or not private.strategy_v2_snapshot_is_supported(version_record.id)
    or role_brain_record.current_version_id
      is distinct from p_expected_role_brain_version_id
    or role_brain_record.latest_approved_version_id
      is distinct from p_expected_role_brain_version_id
    or role_brain_record.lock_version
      is distinct from predecessor_turn.role_brain_lock_version
    or role_version.id is null or role_version.schema_version<>1
    or role_version.content_checksum
      is distinct from predecessor_turn.role_brain_content_checksum
    or company_brain_record.current_version_id
      is distinct from p_expected_company_brain_version_id
    or company_brain_record.lock_version
      is distinct from predecessor_turn.company_brain_lock_version
    or company_version.id is null
    or company_version.content_checksum
      is distinct from predecessor_turn.company_brain_content_checksum
    or not private.strategy_company_brain_version_is_ready(company_version.id)
    or p_expected_role_brain_version_id
      is distinct from predecessor_turn.role_brain_version_id
    or p_expected_company_brain_version_id
      is distinct from predecessor_turn.company_brain_version_id
    or exists (
      select 1 from app.job_runs active_job
      where active_job.job_type in (
          'generate-strategy-v1','respond-to-strategy-message-v1'
        )
        and active_job.subject_type = 'strategy'
        and active_job.subject_id = strategy_record.id
        and active_job.status in ('pending','processing')
    ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0; end if;
    return query select 'stale'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::uuid,
      null::uuid, null::integer, false;
    return;
  end if;
  history_json := private.strategy_agent_history_json(
    predecessor_turn.conversation_id, predecessor_turn.strategy_id,
    predecessor_turn.message_history_through_sequence_number,
    predecessor_turn.strategy_history_through_version_number
  );
  if private.strategy_sha256(private.strategy_canonical_json(history_json))
      is distinct from predecessor_turn.history_manifest_checksum then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0; end if;
    return query select 'history_integrity_failed'::text,
      null::uuid,null::uuid,null::uuid,null::uuid,null::uuid,
      null::uuid,null::uuid,null::uuid,null::integer,false;
    return;
  end if;
  select reconstructed.* into reconstructed_input
  from private.reconstruct_strategy_agent_input(
    predecessor_turn.job_run_id
  ) reconstructed;
  if reconstructed_input.reconstructed_input_json is null
    or reconstructed_input.reconstructed_history_checksum is distinct from
      predecessor_turn.history_manifest_checksum
    or reconstructed_input.reconstructed_envelope_checksum is distinct from
      predecessor_turn.input_envelope_checksum
    or reconstructed_input.reconstructed_utf8_byte_count is distinct from
      predecessor_turn.input_utf8_byte_count
    or reconstructed_input.reconstructed_code_point_count is distinct from
      predecessor_turn.input_code_point_count then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0; end if;
    return query select 'history_integrity_failed'::text,
      null::uuid,null::uuid,null::uuid,null::uuid,null::uuid,
      null::uuid,null::uuid,null::uuid,null::integer,false;
    return;
  end if;

  insert into app.outbox_events (
    id,aggregate_type,aggregate_id,event_type,payload_json,
    payload_schema_version,idempotency_key,correlation_id,causation_id
  ) values (
    created_outbox_id,'strategy',strategy_record.id,
    'provena/strategy-agent.respond.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'recordId',created_job_id,
      'outboxEventId',created_outbox_id,'companyId',company_record.id,
      'roleId',role_record.id,'candidacyId',null,
      'correlationId',p_correlation_id,
      'causationId',predecessor_job.workflow_outbox_event_id
    ),1,'strategy:agent:' || created_job_id::text || ':retry',
    p_correlation_id,predecessor_job.workflow_outbox_event_id
  );
  insert into app.job_runs (
    id,job_type,workload_lane,subject_type,subject_id,status,
    attempt_number,idempotency_key,input_json,correlation_id,trigger_kind,
    workflow_outbox_event_id,created_at
  ) values (
    created_job_id,'respond-to-strategy-message-v1','interactive','strategy',
    strategy_record.id,'pending',predecessor_job.attempt_number + 1,
    predecessor_job.idempotency_key,
    pg_catalog.jsonb_build_object(
      'companyId',company_record.id,'roleId',role_record.id,
      'strategyId',strategy_record.id
    ),p_correlation_id,'strategy_agent_manual_retry',created_outbox_id,
    pg_catalog.transaction_timestamp()
  );
  insert into app.strategy_agent_turns (
    job_run_id,conversation_id,strategy_id,role_id,company_id,
    member_message_id,base_strategy_version_id,
    base_strategy_content_checksum,base_strategy_grounding_checksum,
    base_strategy_lock_version,role_brain_id,role_brain_version_id,
    role_brain_content_checksum,role_brain_lock_version,
    company_brain_id,company_brain_version_id,
    company_brain_content_checksum,company_brain_lock_version,
    message_history_through_sequence_number,
    strategy_history_through_version_number,history_manifest_checksum,
    input_as_of_date,input_company_name,input_role_title,
    input_envelope_checksum,
    input_utf8_byte_count,input_code_point_count,requester_member_id,
    prompt_version_id,prompt_schema_hash,submission_policy_id,
    initial_outbox_event_id,predecessor_job_run_id
  ) values (
    created_job_id,predecessor_turn.conversation_id,
    predecessor_turn.strategy_id,predecessor_turn.role_id,
    predecessor_turn.company_id,predecessor_turn.member_message_id,
    predecessor_turn.base_strategy_version_id,
    predecessor_turn.base_strategy_content_checksum,
    predecessor_turn.base_strategy_grounding_checksum,
    predecessor_turn.base_strategy_lock_version,
    predecessor_turn.role_brain_id,predecessor_turn.role_brain_version_id,
    predecessor_turn.role_brain_content_checksum,
    predecessor_turn.role_brain_lock_version,
    predecessor_turn.company_brain_id,
    predecessor_turn.company_brain_version_id,
    predecessor_turn.company_brain_content_checksum,
    predecessor_turn.company_brain_lock_version,
    predecessor_turn.message_history_through_sequence_number,
    predecessor_turn.strategy_history_through_version_number,
    predecessor_turn.history_manifest_checksum,
    predecessor_turn.input_as_of_date,predecessor_turn.input_company_name,
    predecessor_turn.input_role_title,
    predecessor_turn.input_envelope_checksum,
    predecessor_turn.input_utf8_byte_count,
    predecessor_turn.input_code_point_count,actor_record.id,prompt_record.id,
    prompt_record.schema_hash,bucket_record.submission_policy_id,
    created_outbox_id,predecessor_job.id
  );
  update app.strategy_ai_submission_buckets bucket_row
  set submission_count = bucket_row.submission_count + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where bucket_row.id = bucket_record.id;
  update app.idempotency_records record_row
  set status='completed',resource_type='job_run',resource_id=created_job_id,
    response_json=pg_catalog.jsonb_build_object(
      'outcome','created','companyId',company_record.id,
      'roleId',role_record.id,'strategyId',strategy_record.id,
      'conversationId',predecessor_turn.conversation_id,
      'memberMessageId',predecessor_turn.member_message_id,
      'jobId',created_job_id,'outboxEventId',created_outbox_id,
      'correlationId',p_correlation_id,
      'attemptNumber',predecessor_job.attempt_number + 1
    ),completed_at=pg_catalog.transaction_timestamp()
  where record_row.id=idempotency_record.id;
  insert into app.audit_events (
    action,resource_type,resource_id,actor_kind,member_id,request_id,
    correlation_id,after_json,occurred_at
  ) values (
    'strategy.agent_turn_retried','job_run',created_job_id,'member',
    actor_record.id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object(
      'strategyId',strategy_record.id,'roleId',role_record.id,
      'companyId',company_record.id,
      'conversationId',predecessor_turn.conversation_id,
      'memberMessageId',predecessor_turn.member_message_id,
      'predecessorJobId',predecessor_job.id,
      'attemptNumber',predecessor_job.attempt_number + 1,
      'promptVersionId',prompt_record.id,
      'submissionPolicyId',bucket_record.submission_policy_id
    ),pg_catalog.transaction_timestamp()
  );
  return query select 'created'::text,company_record.id,role_record.id,
    strategy_record.id,predecessor_turn.conversation_id,
    predecessor_turn.member_message_id,created_job_id,created_outbox_id,
    p_correlation_id,predecessor_job.attempt_number + 1,false;
end
$function$;

create function private.load_role_strategy_conversation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_before_sequence_number integer,
  p_before_message_id uuid
)
returns table (outcome text, conversation_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  conversation_record app.strategy_conversations%rowtype;
  message_page jsonb;
  page_count integer;
  next_sequence integer;
  next_id uuid;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if (p_before_sequence_number is null) <>
      (p_before_message_id is null)
    or (p_before_sequence_number is not null
      and p_before_sequence_number < 1) then
    return query select 'invalid_cursor'::text, null::jsonb;
    return;
  end if;
  select member_row.* into actor_record
  from app.members member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  select role_row.* into role_record
  from app.roles role_row where role_row.id = p_role_id;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = role_record.company_id;
  if role_record.id is null or strategy_record.id is null then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;
  select conversation_row.* into conversation_record
  from app.strategy_conversations conversation_row
  where conversation_row.strategy_id = strategy_record.id
    and conversation_row.role_id = role_record.id
    and conversation_row.company_id = role_record.company_id;
  if conversation_record.id is null then
    return query select 'not_started'::text,
      pg_catalog.jsonb_build_object(
        'schemaVersion',1,'companyId',role_record.company_id,
        'roleId',role_record.id,'strategyId',strategy_record.id,
        'conversationId',null,
        'promptAvailable',exists (
          select 1 from app.ai_prompt_versions prompt_row
          where prompt_row.capability='strategy_agent_response'
            and prompt_row.activated_at is not null
            and prompt_row.retired_at is null
        ),
        'messages','[]'::jsonb,'nextCursor',null
      );
    return;
  end if;
  if p_before_message_id is not null and not exists (
    select 1 from app.strategy_messages cursor_message
    where cursor_message.id = p_before_message_id
      and cursor_message.conversation_id = conversation_record.id
      and cursor_message.sequence_number = p_before_sequence_number
  ) then
    return query select 'invalid_cursor'::text, null::jsonb;
    return;
  end if;

  with selected as (
    select message_row.*
    from app.strategy_messages message_row
    where message_row.conversation_id = conversation_record.id
      and (
        p_before_sequence_number is null
        or (message_row.sequence_number,message_row.id)
          < (p_before_sequence_number,p_before_message_id)
      )
    order by message_row.sequence_number desc, message_row.id desc
    limit 51
  ), numbered as (
    select selected.*,
      pg_catalog.row_number() over (
        order by selected.sequence_number desc, selected.id desc
      ) as page_ordinal
    from selected
  ), rendered as (
    select numbered.*,
      case when numbered.message_role = 'member' then (
        select pg_catalog.jsonb_build_object(
          'jobId', job_row.id,
          'status', job_row.status,
          'attemptNumber', job_row.attempt_number,
          'executionAttemptCount', job_row.execution_attempt_count,
          'errorCode', job_row.error_code,
          'retryEligible',
          coalesce(
            (
              job_row.status in ('failed','dead_lettered')
              or (
                job_row.status='cancelled'
                and job_row.error_code='requester_revoked'
              )
            )
            and job_row.attempt_number < 3
            and role_record.status <> 'archived'
            and role_record.archived_at is null
            and turn_row.result_assistant_message_id is null
            and not exists (
              select 1 from app.strategy_agent_turns successor
              where successor.predecessor_job_run_id = job_row.id
            )
            and not exists (
              select 1 from app.strategy_messages later_message
              where later_message.conversation_id = conversation_record.id
                and later_message.sequence_number
                  > turn_row.message_history_through_sequence_number
            )
            and strategy_record.current_version_id
              = turn_row.base_strategy_version_id
            and strategy_record.lock_version
              = turn_row.base_strategy_lock_version
            and exists (
              select 1
              from app.companies company_row
              where company_row.id=role_record.company_id
                and company_row.status='active'
                and company_row.archived_at is null
            )
            and exists (
              select 1
              from app.role_brains brain_row
              join app.role_brain_versions version_row
                on version_row.id=turn_row.role_brain_version_id
                and version_row.role_brain_id=brain_row.id
              where brain_row.id=turn_row.role_brain_id
                and brain_row.role_id=role_record.id
                and brain_row.current_version_id=version_row.id
                and brain_row.latest_approved_version_id=version_row.id
                and brain_row.lock_version=turn_row.role_brain_lock_version
                and version_row.schema_version=1
                and version_row.content_checksum
                  =turn_row.role_brain_content_checksum
            )
            and exists (
              select 1
              from app.company_brains brain_row
              join app.company_brain_versions version_row
                on version_row.id=turn_row.company_brain_version_id
                and version_row.company_brain_id=brain_row.id
              where brain_row.id=turn_row.company_brain_id
                and brain_row.company_id=role_record.company_id
                and brain_row.current_version_id=version_row.id
                and brain_row.lock_version=turn_row.company_brain_lock_version
                and version_row.content_checksum
                  =turn_row.company_brain_content_checksum
                and private.strategy_company_brain_version_is_ready(
                  version_row.id
                )
            )
            and exists (
              select 1
              from app.strategy_versions version_row
              where version_row.id=turn_row.base_strategy_version_id
                and version_row.strategy_id=strategy_record.id
                and version_row.schema_version=2
                and version_row.role_brain_version_id
                  =turn_row.role_brain_version_id
                and version_row.company_brain_version_id
                  =turn_row.company_brain_version_id
                and version_row.content_checksum
                  =turn_row.base_strategy_content_checksum
                and version_row.grounding_checksum
                  =turn_row.base_strategy_grounding_checksum
                and private.strategy_v2_snapshot_is_supported(version_row.id)
            )
            and exists (
              select 1
              from app.ai_prompt_versions prompt_row
              where prompt_row.capability='strategy_agent_response'
                and prompt_row.activated_at is not null
                and prompt_row.retired_at is null
            )
            and (
              exists (
                select 1
                from app.strategy_ai_submission_buckets bucket_row
                join app.strategy_ai_submission_policies policy_row
                  on policy_row.id=bucket_row.submission_policy_id
                  and policy_row.capability=bucket_row.capability
                where bucket_row.capability='strategy_agent_response'
                  and bucket_row.member_id=actor_record.id
                  and bucket_row.role_id=role_record.id
                  and bucket_row.bucket_date=(
                    pg_catalog.transaction_timestamp() at time zone 'UTC'
                  )::date
                  and bucket_row.submission_count
                    < policy_row.daily_submission_limit
              ) or (
                not exists (
                  select 1
                  from app.strategy_ai_submission_buckets bucket_row
                  where bucket_row.capability='strategy_agent_response'
                    and bucket_row.member_id=actor_record.id
                    and bucket_row.role_id=role_record.id
                    and bucket_row.bucket_date=(
                      pg_catalog.transaction_timestamp() at time zone 'UTC'
                    )::date
                ) and exists (
                  select 1
                  from app.strategy_ai_submission_policies policy_row
                  where policy_row.capability='strategy_agent_response'
                    and policy_row.activated_at is not null
                    and policy_row.retired_at is null
                )
              )
            )
            and not exists (
              select 1
              from app.job_runs active_job
              where active_job.job_type in (
                'generate-strategy-v1','respond-to-strategy-message-v1'
              )
                and active_job.subject_type='strategy'
                and active_job.subject_id=strategy_record.id
                and active_job.status in ('pending','processing')
            ),
            false
          )
        )
        from app.strategy_agent_turns turn_row
        join app.job_runs job_row on job_row.id = turn_row.job_run_id
        where turn_row.member_message_id = numbered.id
        order by job_row.attempt_number desc, job_row.id desc
        limit 1
      ) else null end as turn_json,
      case when numbered.message_role = 'assistant' then (
        select pg_catalog.jsonb_build_object(
          'id', proposal_row.id,
          'proposalChecksum', proposal_row.proposal_checksum,
          'status', case when stale_state.derived_stale
            then 'stale' else proposal_row.status end,
          'persistedStatus',proposal_row.status,
          'derivedStale',stale_state.derived_stale,
          'originatingMemberMessageId',proposal_row.member_message_id,
          'originatingMemberMessage',originating_message.content,
          'baseStrategyVersionId', proposal_row.base_strategy_version_id,
          'baseVersionNumber', base_version.version_number,
          'baseFilters',case when 'filters'=any(proposal_row.changed_blocks)
            then base_version.filters_json else null end,
          'baseCriteria',case when 'criteria'=any(proposal_row.changed_blocks)
            then private.strategy_criteria_json_from_rows(base_version.id)
            else null end,
          'changedBlocks', pg_catalog.to_jsonb(proposal_row.changed_blocks),
          'filters', proposal_row.proposed_filters_json,
          'criteria', proposal_row.proposed_criteria_json,
          'readableDiff', proposal_row.readable_diff_json,
          'diffChecksum', proposal_row.diff_checksum,
          'requiresWarningAcknowledgement',
            proposal_row.requires_warning_acknowledgement,
          'resolutionCode',case
            when stale_state.base_stale then 'base_stale'
            when stale_state.upstream_stale then 'upstream_stale'
            else proposal_row.resolution_code end,
          'resolvedAt', proposal_row.resolved_at,
          'appliedStrategyVersionId',
            proposal_row.applied_strategy_version_id,
          'appliedStrategyVersionNumber', applied_version.version_number
        )
        from app.strategy_change_proposals proposal_row
        join app.strategy_versions base_version
          on base_version.id = proposal_row.base_strategy_version_id
        join app.strategy_messages originating_message
          on originating_message.id=proposal_row.member_message_id
          and originating_message.message_role='member'
        left join app.strategy_versions applied_version
          on applied_version.id = proposal_row.applied_strategy_version_id
        join app.strategy_agent_turns proposal_turn
          on proposal_turn.job_run_id=proposal_row.strategy_agent_turn_id
        left join app.strategy_versions current_strategy_version
          on current_strategy_version.id=strategy_record.current_version_id
        cross join lateral (
          select
            proposal_row.status='pending' and (
              strategy_record.current_version_id is distinct from
                proposal_row.base_strategy_version_id
              or strategy_record.lock_version is distinct from
                proposal_row.base_strategy_lock_version
              or current_strategy_version.content_checksum is distinct from
                proposal_row.base_strategy_content_checksum
              or current_strategy_version.grounding_checksum is distinct from
                proposal_row.base_strategy_grounding_checksum
            ) as base_stale,
            proposal_row.status='pending' and not (
              exists (
                select 1
                from app.role_brains brain_row
                join app.role_brain_versions version_row
                  on version_row.id=proposal_turn.role_brain_version_id
                  and version_row.role_brain_id=brain_row.id
                where brain_row.id=proposal_turn.role_brain_id
                  and brain_row.current_version_id=version_row.id
                  and brain_row.latest_approved_version_id=version_row.id
                  and brain_row.lock_version
                    =proposal_turn.role_brain_lock_version
                  and version_row.schema_version=1
                  and version_row.content_checksum
                    =proposal_turn.role_brain_content_checksum
              ) and exists (
                select 1
                from app.company_brains brain_row
                join app.company_brain_versions version_row
                  on version_row.id=proposal_turn.company_brain_version_id
                  and version_row.company_brain_id=brain_row.id
                where brain_row.id=proposal_turn.company_brain_id
                  and brain_row.current_version_id=version_row.id
                  and brain_row.lock_version
                    =proposal_turn.company_brain_lock_version
                  and version_row.content_checksum
                    =proposal_turn.company_brain_content_checksum
                  and private.strategy_company_brain_version_is_ready(
                    version_row.id
                  )
              )
            ) as upstream_stale
        ) raw_stale_state
        cross join lateral (
          select raw_stale_state.base_stale,
            raw_stale_state.upstream_stale,
            raw_stale_state.base_stale or raw_stale_state.upstream_stale
              as derived_stale
        ) stale_state
        where proposal_row.assistant_message_id = numbered.id
      ) else null end as proposal_json,
      case when numbered.message_role = 'assistant' then (
        select coalesce(pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'claimKey',source_row.claim_key,
            'sourceOrdinal',source_row.source_ordinal,
            'sourceKind',source_row.source_kind,
            'sourceKey',private.strategy_agent_message_source_key(
              source_row.source_kind,source_row.role_brain_version_id,
              source_row.role_brain_item_id,
              source_row.company_brain_version_id,
              source_row.company_brain_item_id,
              source_row.strategy_version_id,
              source_row.strategy_block_kind,
              source_row.strategy_item_key,source_row.member_message_id
            ),
            'contentChecksum',source_row.content_checksum
          ) order by source_row.claim_key collate "C",
            source_row.source_ordinal
        ),'[]'::jsonb)
        from app.strategy_message_sources source_row
        where source_row.assistant_message_id = numbered.id
      ) else '[]'::jsonb end as sources_json
    from numbered
    where numbered.page_ordinal <= 50
  )
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'id',rendered.id,'sequenceNumber',rendered.sequence_number,
      'messageRole',rendered.message_role,'content',rendered.content,
      'memberId',rendered.member_id,'assistantKind',rendered.assistant_kind,
      'refusalTopic',rendered.refusal_topic,
      'warningCode',rendered.warning_code,'createdAt',rendered.created_at,
      'sources',rendered.sources_json,'turn',rendered.turn_json,
      'proposal',rendered.proposal_json
    ) order by rendered.sequence_number,rendered.id
  ),'[]'::jsonb), (select pg_catalog.count(*) from selected)
  into message_page,page_count
  from rendered;

  if page_count > 50 then
    select message_row.sequence_number,message_row.id into next_sequence,next_id
    from app.strategy_messages message_row
    where message_row.conversation_id = conversation_record.id
      and (
        p_before_sequence_number is null
        or (message_row.sequence_number,message_row.id)
          < (p_before_sequence_number,p_before_message_id)
      )
    order by message_row.sequence_number desc,message_row.id desc
    offset 49 limit 1;
  end if;
  return query select 'ready'::text,pg_catalog.jsonb_build_object(
    'schemaVersion',1,'companyId',role_record.company_id,
    'roleId',role_record.id,'strategyId',strategy_record.id,
    'conversationId',conversation_record.id,
    'promptAvailable',exists (
      select 1 from app.ai_prompt_versions prompt_row
      where prompt_row.capability='strategy_agent_response'
        and prompt_row.activated_at is not null
        and prompt_row.retired_at is null
    ),
    'messages',message_page,
    'nextCursor',case when next_id is null then null else
      pg_catalog.jsonb_build_object(
        'sequenceNumber',next_sequence,'id',next_id
      ) end
  );
end
$function$;

create function private.claim_strategy_agent_turn(
  p_job_id uuid,
  p_outbox_event_id uuid,
  p_workflow_run_id text,
  p_correlation_id uuid,
  p_claim_token uuid,
  p_lease_seconds integer
)
returns table (
  outcome text,
  job_id uuid,
  ai_run_id uuid,
  execution_attempt_number integer,
  terminal_status app.work_status,
  error_code text,
  assistant_message_id uuid,
  proposal_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  pre_turn app.strategy_agent_turns%rowtype;
  target app.job_runs%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
  requester app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  event_record app.outbox_events%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  strategy_record app.strategies%rowtype;
  history_json jsonb;
  reconstructed_input record;
  created_ai_run_id uuid := pg_catalog.gen_random_uuid();
  next_execution integer;
begin
  if p_job_id is null or p_outbox_event_id is null
    or p_workflow_run_id is null or p_correlation_id is null
    or p_claim_token is null or p_lease_seconds is distinct from 120
    or pg_catalog.btrim(p_workflow_run_id) <> p_workflow_run_id
    or pg_catalog.char_length(p_workflow_run_id) not between 1 and 255 then
    raise exception using errcode = '22023',
      message = 'Strategy agent claim input is invalid.';
  end if;
  select turn_row.* into pre_turn
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id = p_job_id;
  if pre_turn.job_run_id is null then
    return query select 'not_found'::text,null::uuid,null::uuid,null::integer,
      null::app.work_status,null::text,null::uuid,null::uuid;
    return;
  end if;
  select member_row.* into requester
  from app.members member_row
  where member_row.id = pre_turn.requester_member_id for share;
  select company_row.* into company_record
  from app.companies company_row
  where company_row.id = pre_turn.company_id for share;
  select role_row.* into role_record
  from app.roles role_row
  where role_row.id = pre_turn.role_id
    and role_row.company_id = pre_turn.company_id for share;
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions prompt_row
  where prompt_row.id = pre_turn.prompt_version_id
    and prompt_row.schema_hash = pre_turn.prompt_schema_hash for key share;
  perform 1 from app.strategy_ai_submission_policies policy_row
  where policy_row.id = pre_turn.submission_policy_id for key share;
  select job_row.* into target
  from app.job_runs job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'respond-to-strategy-message-v1'
    and job_row.subject_type = 'strategy' for update;
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row
  where turn_row.job_run_id = target.id for share;
  select outbox_row.* into event_record
  from app.outbox_events outbox_row
  where outbox_row.id = target.workflow_outbox_event_id for share;
  if target.id is null then
    return query select 'not_found'::text,null::uuid,null::uuid,null::integer,
      null::app.work_status,null::text,null::uuid,null::uuid;
    return;
  elsif target.status = 'succeeded'
    and turn_record.result_assistant_message_id is not null then
    return query select 'replayed'::text,target.id,null::uuid,null::integer,
      target.status,target.error_code,turn_record.result_assistant_message_id,
      turn_record.result_proposal_id;
    return;
  elsif target.status in ('failed','dead_lettered','cancelled') then
    return query select 'already_terminal'::text,target.id,null::uuid,
      null::integer,target.status,target.error_code,
      turn_record.result_assistant_message_id,turn_record.result_proposal_id;
    return;
  elsif target.status = 'processing' then
    return query select 'busy'::text,target.id,null::uuid,null::integer,
      null::app.work_status,null::text,null::uuid,null::uuid;
    return;
  end if;
  if target.workflow_outbox_event_id is distinct from p_outbox_event_id
    or target.inngest_run_id is distinct from p_workflow_run_id
    or target.correlation_id is distinct from p_correlation_id
    or event_record.id is distinct from p_outbox_event_id
    or event_record.status not in ('processing','succeeded')
    or event_record.correlation_id is distinct from p_correlation_id then
    return query select 'not_found'::text,target.id,null::uuid,null::integer,
      null::app.work_status,null::text,null::uuid,null::uuid;
    return;
  end if;
  if requester.id is null
    or requester.status <> 'active'::app.member_status then
    update app.job_runs job_row set status='cancelled',
      completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),
      error_code='requester_revoked'
    where job_row.id=target.id;
    return query select 'cancelled'::text,target.id,null::uuid,null::integer,
      'cancelled'::app.work_status,'requester_revoked'::text,
      null::uuid,null::uuid;
    return;
  elsif company_record.status <> 'active'
    or company_record.archived_at is not null or role_record.id is null
    or role_record.status='archived' or role_record.archived_at is not null then
    update app.job_runs job_row set status='cancelled',
      completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),
      error_code='role_or_company_inactive'
    where job_row.id=target.id;
    return query select 'cancelled'::text,target.id,null::uuid,null::integer,
      'cancelled'::app.work_status,'role_or_company_inactive'::text,
      null::uuid,null::uuid;
    return;
  elsif prompt_record.id is null
    or prompt_record.capability <> 'strategy_agent_response'
    or prompt_record.activated_at is null or prompt_record.retired_at is not null then
    update app.job_runs job_row set status='failed',
      completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),error_code='prompt_retired'
    where job_row.id=target.id;
    return query select 'prompt_retired'::text,target.id,null::uuid,
      null::integer,'failed'::app.work_status,'prompt_retired'::text,
      null::uuid,null::uuid;
    return;
  end if;
  select brain_row.* into role_brain_record
  from app.role_brains brain_row
  where brain_row.id=turn_record.role_brain_id for update;
  select brain_row.* into company_brain_record
  from app.company_brains brain_row
  where brain_row.id=turn_record.company_brain_id for update;
  select strategy_row.* into strategy_record
  from app.strategies strategy_row
  where strategy_row.id=turn_record.strategy_id for update;
  history_json := private.strategy_agent_history_json(
    turn_record.conversation_id,turn_record.strategy_id,
    turn_record.message_history_through_sequence_number,
    turn_record.strategy_history_through_version_number
  );
  select reconstructed.* into reconstructed_input
  from private.reconstruct_strategy_agent_input(
    turn_record.job_run_id
  ) reconstructed;
  if private.strategy_sha256(private.strategy_canonical_json(history_json))
      is distinct from turn_record.history_manifest_checksum
    or reconstructed_input.reconstructed_input_json is null
    or reconstructed_input.reconstructed_history_checksum is distinct from
      turn_record.history_manifest_checksum
    or reconstructed_input.reconstructed_envelope_checksum is distinct from
      turn_record.input_envelope_checksum
    or reconstructed_input.reconstructed_utf8_byte_count is distinct from
      turn_record.input_utf8_byte_count
    or reconstructed_input.reconstructed_code_point_count is distinct from
      turn_record.input_code_point_count then
    update app.job_runs job_row set status='cancelled',
      completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),
      error_code='history_integrity_failed'
    where job_row.id=target.id;
    return query select 'history_integrity_failed'::text,target.id,
      null::uuid,null::integer,'cancelled'::app.work_status,
      'history_integrity_failed'::text,null::uuid,null::uuid;
    return;
  end if;
  if role_brain_record.current_version_id
      is distinct from turn_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id
      is distinct from turn_record.role_brain_version_id
    or role_brain_record.lock_version
      is distinct from turn_record.role_brain_lock_version
    or company_brain_record.current_version_id
      is distinct from turn_record.company_brain_version_id
    or company_brain_record.lock_version
      is distinct from turn_record.company_brain_lock_version
    or strategy_record.current_version_id
      is distinct from turn_record.base_strategy_version_id
    or strategy_record.lock_version
      is distinct from turn_record.base_strategy_lock_version then
    update app.job_runs job_row set status='cancelled',
      completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),error_code='stale_input'
    where job_row.id=target.id;
    return query select 'stale_input'::text,target.id,null::uuid,null::integer,
      'cancelled'::app.work_status,'stale_input'::text,null::uuid,null::uuid;
    return;
  end if;
  if target.execution_attempt_count >= 6 then
    update app.job_runs job_row set status='dead_lettered',
      completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),
      error_code='automatic_retries_exhausted'
    where job_row.id=target.id;
    insert into app.operator_tasks(type,company_id,status,dedupe_key)
    values('provider_failure',turn_record.company_id,'open',
      'strategy_job:' || target.id::text)
    on conflict(dedupe_key) where status='open' do nothing;
    return query select 'already_terminal'::text,target.id,null::uuid,
      null::integer,'dead_lettered'::app.work_status,
      'automatic_retries_exhausted'::text,null::uuid,null::uuid;
    return;
  end if;
  next_execution := target.execution_attempt_count + 1;
  insert into app.ai_runs(
    id,capability,prompt_version_id,provider,model,status,idempotency_key,
    input_manifest_json,output_schema_version,job_run_id,
    execution_attempt_number,tool_call_count,usage_measurement_status,
    cost_calculation_status,started_at
  ) values (
    created_ai_run_id,'strategy_agent_response',prompt_record.id,
    prompt_record.provider,prompt_record.model_default,'processing',
    'strategy-agent.execution:' || target.id::text || ':' || next_execution,
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'jobId',target.id,
      'strategyId',turn_record.strategy_id,
      'baseStrategyVersionId',turn_record.base_strategy_version_id,
      'baseContentChecksum',turn_record.base_strategy_content_checksum,
      'baseGroundingChecksum',turn_record.base_strategy_grounding_checksum,
      'roleBrainVersionId',turn_record.role_brain_version_id,
      'roleBrainContentChecksum',turn_record.role_brain_content_checksum,
      'companyBrainVersionId',turn_record.company_brain_version_id,
      'companyBrainContentChecksum',turn_record.company_brain_content_checksum,
      'messageHistoryThroughSequenceNumber',
        turn_record.message_history_through_sequence_number,
      'strategyHistoryThroughVersionNumber',
        turn_record.strategy_history_through_version_number,
      'historyManifestChecksum',turn_record.history_manifest_checksum,
      'inputAsOfDate',turn_record.input_as_of_date,
      'inputEnvelopeChecksum',turn_record.input_envelope_checksum,
      'inputUtf8ByteCount',turn_record.input_utf8_byte_count,
      'inputCodePointCount',turn_record.input_code_point_count,
      'promptVersionId',prompt_record.id,
      'promptSchemaHash',prompt_record.schema_hash,
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v1'
    ),1,target.id,next_execution,0,'unknown','unknown',
    pg_catalog.transaction_timestamp()
  );
  insert into app.ai_run_sources(
    ai_run_id,ordinal,source_type,source_id,content_checksum,source_label
  ) values
    (created_ai_run_id,0,'role_brain_version',turn_record.role_brain_version_id,
      turn_record.role_brain_content_checksum,'role_brain'),
    (created_ai_run_id,1,'company_brain_version',
      turn_record.company_brain_version_id,
      turn_record.company_brain_content_checksum,'company_brain'),
    (created_ai_run_id,2,'strategy_agent_turn_history',turn_record.job_run_id,
      turn_record.history_manifest_checksum,'strategy_agent_history');
  update app.job_runs job_row set status='processing',
    started_at=coalesce(job_row.started_at,pg_catalog.transaction_timestamp()),
    heartbeat_at=pg_catalog.transaction_timestamp(),claim_token=p_claim_token,
    lease_expires_at=pg_catalog.transaction_timestamp()+interval '120 seconds',
    execution_attempt_count=next_execution,error_code=null
  where job_row.id=target.id;
  return query select 'claimed'::text,target.id,created_ai_run_id,
    next_execution,null::app.work_status,null::text,null::uuid,null::uuid;
end
$function$;

create function private.load_strategy_agent_input(
  p_job_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
  input_json jsonb,
  input_envelope_checksum text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
  reconstructed_input record;
begin
  if p_job_id is null or p_claim_token is null then
    raise exception using errcode='22023',
      message='Strategy agent input-load arguments are invalid.';
  end if;
  select job_row.* into target from app.job_runs job_row
  where job_row.id=p_job_id
    and job_row.job_type='respond-to-strategy-message-v1';
  if target.id is null then
    return query select 'not_found'::text,null::jsonb,null::text; return;
  elsif target.status <> 'processing' then
    return query select 'not_processing'::text,null::jsonb,null::text; return;
  elsif target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text,null::jsonb,null::text; return;
  end if;
  select turn_row.* into turn_record
  from app.strategy_agent_turns turn_row where turn_row.job_run_id=target.id;
  select reconstructed.* into reconstructed_input
  from private.reconstruct_strategy_agent_input(target.id) reconstructed;
  if reconstructed_input.reconstructed_input_json is null
    or reconstructed_input.reconstructed_history_checksum is distinct from
      turn_record.history_manifest_checksum
    or reconstructed_input.reconstructed_envelope_checksum is distinct from
      turn_record.input_envelope_checksum
    or reconstructed_input.reconstructed_utf8_byte_count is distinct from
      turn_record.input_utf8_byte_count
    or reconstructed_input.reconstructed_code_point_count is distinct from
      turn_record.input_code_point_count then
    return query select 'history_integrity_failed'::text,null::jsonb,null::text;
    return;
  end if;
  return query select 'loaded'::text,
    reconstructed_input.reconstructed_input_json,
    turn_record.input_envelope_checksum;
end
$function$;

create function private.heartbeat_strategy_agent_turn(
  p_job_id uuid,p_claim_token uuid,p_lease_seconds integer
)
returns table(outcome text)
language plpgsql
volatile
security definer
set search_path=''
as $function$
begin
  if p_job_id is null or p_claim_token is null
    or p_lease_seconds is distinct from 120 then
    raise exception using errcode='22023',
      message='Strategy agent heartbeat input is invalid.';
  end if;
  update app.job_runs job_row set
    heartbeat_at=pg_catalog.transaction_timestamp(),
    lease_expires_at=pg_catalog.transaction_timestamp()+interval '120 seconds'
  where job_row.id=p_job_id
    and job_row.job_type='respond-to-strategy-message-v1'
    and job_row.status='processing'
    and job_row.claim_token=p_claim_token
    and job_row.lease_expires_at>pg_catalog.transaction_timestamp();
  if found then return query select 'extended'::text;
  elsif exists(select 1 from app.job_runs job_row
    where job_row.id=p_job_id and job_row.status='processing') then
    return query select 'claim_lost'::text;
  else return query select 'not_processing'::text;
  end if;
end
$function$;

create function private.fail_strategy_agent_completion_validation(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_error_code text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_usage_measurement_status text,
  p_provider_response_id text
)
returns void
language plpgsql
volatile
set search_path=''
as $function$
begin
  update app.ai_runs run_row
  set status='failed',completed_at=pg_catalog.transaction_timestamp(),
    error_code=p_error_code,error_detail=null,output_json=null,
    provider_response_id=p_provider_response_id,
    input_token_count=p_input_token_count,
    output_token_count=p_output_token_count,
    total_token_count=p_input_token_count+p_output_token_count,
    usage_measurement_status=p_usage_measurement_status,
    cost_calculation_status='unknown',tool_call_count=0
  where run_row.id=p_ai_run_id and run_row.status='processing';
  update app.job_runs job_row
  set status='failed',claim_token=null,lease_expires_at=null,
    completed_at=pg_catalog.transaction_timestamp(),
    heartbeat_at=pg_catalog.transaction_timestamp(),error_code=p_error_code
  where job_row.id=p_job_id and job_row.status='processing';
end
$function$;

create function private.complete_strategy_agent_turn(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_output_json jsonb,
  p_proposal_checksum text,
  p_diff_checksum text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_usage_measurement_status text,
  p_provider_response_id text
)
returns table (
  outcome text,
  assistant_message_id uuid,
  assistant_sequence_number integer,
  proposal_id uuid,
  proposal_status text,
  source_count integer
)
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  pre_turn app.strategy_agent_turns%rowtype;
  target app.job_runs%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
  run_record app.ai_runs%rowtype;
  requester app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  strategy_record app.strategies%rowtype;
  conversation_record app.strategy_conversations%rowtype;
  base_version app.strategy_versions%rowtype;
  output_kind text;
  proposal_json jsonb;
  changed_blocks text[];
  effective_filters jsonb;
  effective_criteria jsonb;
  effective_checksum text;
  readable_diff jsonb;
  calculated_diff_checksum text;
  calculated_proposal_checksum text;
  all_sources jsonb;
  source_value jsonb;
  source_kind text;
  source_checksum text;
  role_item_id uuid;
  company_item_id uuid;
  source_strategy_version_id uuid;
  source_member_message_id uuid;
  created_message_id uuid := pg_catalog.gen_random_uuid();
  created_proposal_id uuid := pg_catalog.gen_random_uuid();
  next_sequence integer;
  persisted_source_count integer := 0;
  resulting_proposal_status text;
  reconstructed_input record;
begin
  if p_job_id is null or p_ai_run_id is null or p_claim_token is null
    or p_output_json is null or p_input_token_count is null
    or p_input_token_count < 0 or p_input_token_count > 100000000
    or p_output_token_count is null or p_output_token_count < 0
    or p_output_token_count > 100000000
    or p_input_token_count::bigint + p_output_token_count::bigint
      > 2147483647
    or p_usage_measurement_status not in ('unknown','reported')
    or (p_usage_measurement_status='unknown'
      and (p_input_token_count<>0 or p_output_token_count<>0))
    or (p_provider_response_id is not null and (
      pg_catalog.btrim(p_provider_response_id)<>p_provider_response_id
      or pg_catalog.char_length(p_provider_response_id) not between 1 and 255
    )) then
    raise exception using errcode='22023',
      message='Strategy agent completion input is invalid.';
  end if;
  select turn_row.* into pre_turn from app.strategy_agent_turns turn_row
  where turn_row.job_run_id=p_job_id;
  if pre_turn.job_run_id is null then
    return query select 'not_found'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  end if;
  select member_row.* into requester from app.members member_row
  where member_row.id=pre_turn.requester_member_id for share;
  select company_row.* into company_record from app.companies company_row
  where company_row.id=pre_turn.company_id for share;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=pre_turn.role_id
    and role_row.company_id=pre_turn.company_id for share;
  select prompt_row.* into prompt_record from app.ai_prompt_versions prompt_row
  where prompt_row.id=pre_turn.prompt_version_id
    and prompt_row.schema_hash=pre_turn.prompt_schema_hash for key share;
  perform 1 from app.strategy_ai_submission_policies policy_row
  where policy_row.id=pre_turn.submission_policy_id for key share;
  select job_row.* into target from app.job_runs job_row
  where job_row.id=p_job_id
    and job_row.job_type='respond-to-strategy-message-v1' for update;
  select turn_row.* into turn_record from app.strategy_agent_turns turn_row
  where turn_row.job_run_id=target.id for share;
  select run_row.* into run_record from app.ai_runs run_row
  where run_row.id=p_ai_run_id and run_row.job_run_id=target.id
    and run_row.execution_attempt_number=target.execution_attempt_count
  for update;
  if target.id is null then
    return query select 'not_found'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  elsif target.status='succeeded'
    and turn_record.result_assistant_message_id is not null then
    return query select 'replayed'::text,
      turn_record.result_assistant_message_id,
      (select message_row.sequence_number from app.strategy_messages message_row
        where message_row.id=turn_record.result_assistant_message_id),
      turn_record.result_proposal_id,
      (select proposal_row.status from app.strategy_change_proposals proposal_row
        where proposal_row.id=turn_record.result_proposal_id),
      (select pg_catalog.count(*)::integer
        from app.strategy_message_sources source_row
        where source_row.assistant_message_id
          =turn_record.result_assistant_message_id);
    return;
  elsif target.status<>'processing' or run_record.id is null
    or run_record.status<>'processing'::app.work_status then
    return query select 'not_processing'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  elsif target.claim_token is distinct from p_claim_token
    or target.lease_expires_at<=pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  end if;
  select reconstructed.* into reconstructed_input
  from private.reconstruct_strategy_agent_input(target.id) reconstructed;
  if reconstructed_input.reconstructed_input_json is null
    or reconstructed_input.reconstructed_history_checksum is distinct from
      turn_record.history_manifest_checksum
    or reconstructed_input.reconstructed_envelope_checksum is distinct from
      turn_record.input_envelope_checksum
    or reconstructed_input.reconstructed_utf8_byte_count is distinct from
      turn_record.input_utf8_byte_count
    or reconstructed_input.reconstructed_code_point_count is distinct from
      turn_record.input_code_point_count then
    update app.ai_runs run_row set status='cancelled',
      completed_at=pg_catalog.transaction_timestamp(),
      error_code='history_integrity_failed',
      provider_response_id=p_provider_response_id,
      input_token_count=p_input_token_count,
      output_token_count=p_output_token_count,
      total_token_count=p_input_token_count+p_output_token_count,
      usage_measurement_status=p_usage_measurement_status
    where run_row.id=run_record.id;
    update app.job_runs job_row set status='cancelled',claim_token=null,
      lease_expires_at=null,completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),
      error_code='history_integrity_failed'
    where job_row.id=target.id;
    return query select 'stale_input'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer;
    return;
  end if;
  if requester.id is null
    or requester.status<>'active'::app.member_status then
    update app.ai_runs run_row set status='cancelled',completed_at=pg_catalog.transaction_timestamp(),
      error_code='requester_revoked',provider_response_id=p_provider_response_id,
      input_token_count=p_input_token_count,output_token_count=p_output_token_count,
      total_token_count=p_input_token_count+p_output_token_count,
      usage_measurement_status=p_usage_measurement_status
    where run_row.id=run_record.id;
    update app.job_runs job_row set status='cancelled',claim_token=null,
      lease_expires_at=null,completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),
      error_code='requester_revoked'
    where job_row.id=target.id;
    return query select 'requester_revoked'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  elsif company_record.id is null or company_record.status<>'active'
    or company_record.archived_at is not null or role_record.id is null
    or role_record.status='archived' or role_record.archived_at is not null then
    update app.ai_runs run_row set status='cancelled',completed_at=pg_catalog.transaction_timestamp(),
      error_code='role_or_company_inactive',provider_response_id=p_provider_response_id,
      input_token_count=p_input_token_count,output_token_count=p_output_token_count,
      total_token_count=p_input_token_count+p_output_token_count,
      usage_measurement_status=p_usage_measurement_status
    where run_row.id=run_record.id;
    update app.job_runs job_row set status='cancelled',claim_token=null,
      lease_expires_at=null,completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),
      error_code='role_or_company_inactive'
    where job_row.id=target.id;
    return query select 'role_inactive'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  elsif prompt_record.activated_at is null or prompt_record.retired_at is not null
    or prompt_record.capability<>'strategy_agent_response' then
    update app.ai_runs run_row set status='failed',completed_at=pg_catalog.transaction_timestamp(),
      error_code='prompt_retired',provider_response_id=p_provider_response_id,
      input_token_count=p_input_token_count,output_token_count=p_output_token_count,
      total_token_count=p_input_token_count+p_output_token_count,
      usage_measurement_status=p_usage_measurement_status
    where run_row.id=run_record.id;
    update app.job_runs job_row set status='failed',claim_token=null,
      lease_expires_at=null,completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),error_code='prompt_retired'
    where job_row.id=target.id;
    return query select 'prompt_retired'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  end if;
  select brain_row.* into role_brain_record from app.role_brains brain_row
  where brain_row.id=turn_record.role_brain_id for update;
  select brain_row.* into company_brain_record from app.company_brains brain_row
  where brain_row.id=turn_record.company_brain_id for update;
  select strategy_row.* into strategy_record from app.strategies strategy_row
  where strategy_row.id=turn_record.strategy_id for update;
  select version_row.* into base_version from app.strategy_versions version_row
  where version_row.id=turn_record.base_strategy_version_id;
  if role_brain_record.current_version_id
      is distinct from turn_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id
      is distinct from turn_record.role_brain_version_id
    or role_brain_record.lock_version
      is distinct from turn_record.role_brain_lock_version
    or company_brain_record.current_version_id
      is distinct from turn_record.company_brain_version_id
    or company_brain_record.lock_version
      is distinct from turn_record.company_brain_lock_version
    or strategy_record.current_version_id
      is distinct from turn_record.base_strategy_version_id
    or strategy_record.lock_version
      is distinct from turn_record.base_strategy_lock_version then
    update app.ai_runs run_row set status='cancelled',completed_at=pg_catalog.transaction_timestamp(),
      error_code='stale_input',provider_response_id=p_provider_response_id,
      input_token_count=p_input_token_count,output_token_count=p_output_token_count,
      total_token_count=p_input_token_count+p_output_token_count,
      usage_measurement_status=p_usage_measurement_status
    where run_row.id=run_record.id;
    update app.job_runs job_row set status='cancelled',claim_token=null,
      lease_expires_at=null,completed_at=pg_catalog.transaction_timestamp(),
      heartbeat_at=pg_catalog.transaction_timestamp(),error_code='stale_input'
    where job_row.id=target.id;
    return query select 'stale_input'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  end if;

  output_kind := p_output_json->>'kind';
  proposal_json := p_output_json->'proposal';
  if p_output_json->'schemaVersion'<>'1'::jsonb
    or output_kind not in (
      'grounded_explanation','pushback_warning',
      'out_of_scope_refusal','proposed_change'
    )
    or pg_catalog.jsonb_typeof(p_output_json->'sources')<>'array'
    or (p_output_json->>'message') is null
    or (p_output_json->>'message')<>pg_catalog.normalize(
      p_output_json->>'message','NFC'
    )
    or (p_output_json->>'message')<>pg_catalog.btrim(p_output_json->>'message')
    or pg_catalog.char_length(p_output_json->>'message') not between 1 and 4000
    or (p_output_json->>'message')~'[[:cntrl:]]'
    or (output_kind='out_of_scope_refusal' and (
      p_output_json->>'topic' not in (
        'rejection_diagnosis','feedback_corpus_analysis',
        'pipeline_performance','candidate_or_sourcing_execution',
        'outreach_or_messaging','unrelated'
      ) or pg_catalog.jsonb_array_length(p_output_json->'sources')<>0
      or proposal_json<>'null'::jsonb
    ))
    or pg_catalog.jsonb_array_length(p_output_json->'sources') > 100
    or (output_kind<>'out_of_scope_refusal'
      and pg_catalog.jsonb_array_length(p_output_json->'sources')<1)
    or (output_kind='grounded_explanation' and proposal_json<>'null'::jsonb)
    or (output_kind='pushback_warning' and
      p_output_json->>'warningCode'<>'brain_contradiction')
    or (output_kind='proposed_change'
      and pg_catalog.jsonb_typeof(proposal_json)<>'object')
    or (output_kind='grounded_explanation'
      and not private.strategy_json_has_exact_keys(
        p_output_json,
        array['schemaVersion','kind','message','proposal','sources']::text[]
      ))
    or (output_kind='pushback_warning'
      and not private.strategy_json_has_exact_keys(
        p_output_json,
        array[
          'schemaVersion','kind','message','proposal','sources','warningCode'
        ]::text[]
      ))
    or (output_kind='out_of_scope_refusal'
      and not private.strategy_json_has_exact_keys(
        p_output_json,
        array[
          'schemaVersion','kind','message','proposal','sources','topic'
        ]::text[]
      ))
    or (output_kind='proposed_change'
      and not private.strategy_json_has_exact_keys(
        p_output_json,
        array['schemaVersion','kind','message','proposal','sources']::text[]
      ))
    then
    perform private.fail_strategy_agent_completion_validation(
      target.id,run_record.id,'strategy_output_invalid',
      p_input_token_count,p_output_token_count,p_usage_measurement_status,
      p_provider_response_id
    );
    return query select 'invalid_output'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  end if;

  if pg_catalog.jsonb_typeof(proposal_json)='object' then
    if not private.strategy_json_has_exact_keys(
        proposal_json,
        array[
          'schemaVersion','changedBlocks','filters','criteria','sources'
        ]::text[]
      )
      or pg_catalog.jsonb_typeof(proposal_json->'changedBlocks')<>'array'
      or pg_catalog.jsonb_typeof(proposal_json->'sources')<>'array'
      or pg_catalog.jsonb_array_length(proposal_json->'sources') not between 1 and 100
    then
      perform private.fail_strategy_agent_completion_validation(
        target.id,run_record.id,'strategy_output_invalid',
        p_input_token_count,p_output_token_count,p_usage_measurement_status,
        p_provider_response_id
      );
      return query select 'invalid_output'::text,null::uuid,null::integer,
        null::uuid,null::text,null::integer; return;
    end if;
    select pg_catalog.array_agg(block.value order by block.ordinality)
    into changed_blocks
    from pg_catalog.jsonb_array_elements_text(proposal_json->'changedBlocks')
      with ordinality block(value,ordinality);
    effective_filters := case
      when proposal_json -> 'filters' is null
        or proposal_json -> 'filters' = 'null'::jsonb
      then base_version.filters_json
      else proposal_json -> 'filters'
    end;
    effective_criteria := case
      when proposal_json -> 'criteria' is null
        or proposal_json -> 'criteria' = 'null'::jsonb
      then private.strategy_criteria_json_from_rows(base_version.id)
      else proposal_json -> 'criteria'
    end;
    readable_diff := pg_catalog.jsonb_build_object(
      'schemaVersion',1,'changedBlocks',pg_catalog.to_jsonb(changed_blocks)
    );
    calculated_diff_checksum := private.strategy_sha256(
      private.strategy_canonical_json(readable_diff)
    );
    calculated_proposal_checksum := private.strategy_agent_proposal_checksum(
      turn_record.strategy_id,turn_record.base_strategy_version_id,
      turn_record.base_strategy_content_checksum,
      turn_record.base_strategy_grounding_checksum,
      turn_record.base_strategy_lock_version,turn_record.member_message_id,
      changed_blocks,proposal_json->'filters',proposal_json->'criteria',
      calculated_diff_checksum,output_kind='pushback_warning'
    );
    if proposal_json->'schemaVersion'<>'1'::jsonb
      or changed_blocks not in (
        array['filters']::text[],array['criteria']::text[],
        array['filters','criteria']::text[]
      )
      or ('filters'=any(changed_blocks))
        is distinct from ((proposal_json->'filters')<>'null'::jsonb)
      or ('criteria'=any(changed_blocks))
        is distinct from ((proposal_json->'criteria')<>'null'::jsonb)
      or not private.strategy_filters_v1_is_valid(effective_filters)
      or not private.strategy_criteria_v1_is_valid(
        effective_criteria,effective_filters
      )
      or p_diff_checksum is distinct from calculated_diff_checksum
      or p_proposal_checksum is distinct from calculated_proposal_checksum then
      perform private.fail_strategy_agent_completion_validation(
        target.id,run_record.id,'strategy_output_invalid',
        p_input_token_count,p_output_token_count,p_usage_measurement_status,
        p_provider_response_id
      );
      return query select 'invalid_output'::text,null::uuid,null::integer,
        null::uuid,null::text,null::integer; return;
    end if;
    effective_checksum := private.strategy_content_checksum(
      effective_filters,effective_criteria
    );
    resulting_proposal_status := case
      when effective_checksum=base_version.content_checksum then 'no_change'
      else 'pending' end;
  elsif p_proposal_checksum is not null or p_diff_checksum is not null then
    perform private.fail_strategy_agent_completion_validation(
      target.id,run_record.id,'strategy_checksum_mismatch',
      p_input_token_count,p_output_token_count,p_usage_measurement_status,
      p_provider_response_id
    );
    return query select 'invalid_output'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  end if;

  all_sources := p_output_json->'sources' || case
    when pg_catalog.jsonb_typeof(proposal_json)='object'
      then proposal_json->'sources' else '[]'::jsonb end;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(all_sources) item(value)
    group by item.value->>'claimKey'
    having pg_catalog.count(distinct private.strategy_canonical_json(item.value)) > 100
  ) then
    perform private.fail_strategy_agent_completion_validation(
      target.id,run_record.id,'strategy_sources_invalid',
      p_input_token_count,p_output_token_count,p_usage_measurement_status,
      p_provider_response_id
    );
    return query select 'invalid_output'::text,null::uuid,null::integer,
      null::uuid,null::text,null::integer; return;
  end if;
  for source_value in
    select distinct item.value
    from pg_catalog.jsonb_array_elements(all_sources) item(value)
  loop
    source_kind := source_value->>'sourceKind';
    if pg_catalog.jsonb_typeof(source_value)<>'object'
      or (source_value->>'claimKey') !~ '^[a-z][a-z0-9_]{0,63}$'
      or source_kind not in (
        'role_brain_item','company_brain_item','strategy_item','member_message'
      )
      or (source_kind in ('role_brain_item','company_brain_item') and (
        not private.strategy_json_has_exact_keys(
          source_value,array['claimKey','sourceKey','sourceKind']::text[]
        ) or source_value->>'sourceKey' is null
          or source_value->>'sourceKey'<>pg_catalog.normalize(
            source_value->>'sourceKey','NFC'
          ) or source_value->>'sourceKey'<>pg_catalog.btrim(
            source_value->>'sourceKey'
          ) or pg_catalog.char_length(source_value->>'sourceKey')>200
      ))
      or (source_kind='strategy_item' and (
        not private.strategy_json_has_exact_keys(
          source_value,
          array[
            'claimKey','sourceKind','versionNumber','block','itemKey'
          ]::text[]
        ) or source_value->>'versionNumber' !~ '^[1-9][0-9]{0,3}$'
          or (source_value->>'versionNumber')::integer > 1000
          or source_value->>'block' not in ('filters','criteria')
          or source_value->>'itemKey' !~ '^[a-z][a-z0-9_]{0,63}$'
      ))
      or (source_kind='member_message' and (
        not private.strategy_json_has_exact_keys(
          source_value,
          array['claimKey','sourceKind','sequenceNumber']::text[]
        ) or source_value->>'sequenceNumber' !~ '^[1-9][0-9]{0,3}$'
          or (source_value->>'sequenceNumber')::integer > 1000
      ))
    then
      perform private.fail_strategy_agent_completion_validation(
        target.id,run_record.id,'strategy_sources_invalid',
        p_input_token_count,p_output_token_count,p_usage_measurement_status,
        p_provider_response_id
      );
      return query select 'invalid_output'::text,null::uuid,null::integer,
        null::uuid,null::text,null::integer; return;
    end if;
    role_item_id:=null; company_item_id:=null;
    source_strategy_version_id:=null; source_member_message_id:=null;
    source_checksum:=null;
    if source_kind='role_brain_item' then
      select item_row.id,private.strategy_sha256(item_row.display_text)
      into role_item_id,source_checksum
      from app.role_brain_items item_row
      where item_row.role_brain_version_id=turn_record.role_brain_version_id
        and private.strategy_role_brain_source_key(
          item_row.role_brain_version_id,item_row.id
        )=source_value->>'sourceKey';
    elsif source_kind='company_brain_item' then
      select item_row.id,private.strategy_sha256(item_row.display_text)
      into company_item_id,source_checksum
      from app.company_brain_items item_row
      where item_row.company_brain_version_id
        =turn_record.company_brain_version_id
        and private.strategy_company_brain_source_key(
          item_row.company_brain_version_id,item_row.id
        )=source_value->>'sourceKey';
    elsif source_kind='strategy_item' then
      select version_row.id into source_strategy_version_id
      from app.strategy_versions version_row
      where version_row.strategy_id=turn_record.strategy_id
        and version_row.version_number=(source_value->>'versionNumber')::integer
        and version_row.version_number
          <=turn_record.strategy_history_through_version_number;
      if source_value->>'block'='filters' then
        select private.strategy_sha256(private.strategy_canonical_json(leaf.item_value))
        into source_checksum
        from app.strategy_versions version_row
        cross join lateral private.strategy_filter_leaf_map(
          version_row.filters_json
        ) leaf
        where version_row.id=source_strategy_version_id
          and leaf.item_key=source_value->>'itemKey';
      else
        select private.strategy_sha256(private.strategy_canonical_json(item.value))
        into source_checksum
        from pg_catalog.jsonb_array_elements(
          private.strategy_criteria_json_from_rows(source_strategy_version_id)
            ->'items'
        ) item(value)
        where item.value->>'id'=source_value->>'itemKey';
      end if;
    elsif source_kind='member_message' then
      select message_row.id,private.strategy_sha256(message_row.content)
      into source_member_message_id,source_checksum
      from app.strategy_messages message_row
      where message_row.conversation_id=turn_record.conversation_id
        and message_row.message_role='member'
        and message_row.sequence_number
          =(source_value->>'sequenceNumber')::integer
        and message_row.sequence_number
          <=turn_record.message_history_through_sequence_number;
    end if;
    if source_checksum is null then
      perform private.fail_strategy_agent_completion_validation(
        target.id,run_record.id,'strategy_sources_invalid',
        p_input_token_count,p_output_token_count,p_usage_measurement_status,
        p_provider_response_id
      );
      return query select 'invalid_output'::text,null::uuid,null::integer,
        null::uuid,null::text,null::integer; return;
    end if;
  end loop;

  select conversation_row.* into conversation_record
  from app.strategy_conversations conversation_row
  where conversation_row.id=turn_record.conversation_id for update;
  select coalesce(pg_catalog.max(message_row.sequence_number),0)+1
  into next_sequence from app.strategy_messages message_row
  where message_row.conversation_id=conversation_record.id;
  insert into app.strategy_messages(
    id,conversation_id,strategy_id,role_id,company_id,sequence_number,
    message_schema_version,message_role,content,ai_run_id,assistant_kind,
    refusal_topic,warning_code
  ) values (
    created_message_id,turn_record.conversation_id,turn_record.strategy_id,
    turn_record.role_id,turn_record.company_id,next_sequence,1,'assistant',
    p_output_json->>'message',run_record.id,output_kind,
    case when output_kind='out_of_scope_refusal'
      then p_output_json->>'topic' end,
    case when output_kind='pushback_warning'
      then 'brain_contradiction' end
  );

  with raw_sources as (
    select item.value,item.ordinality
    from pg_catalog.jsonb_array_elements(all_sources)
      with ordinality item(value,ordinality)
  ), unique_sources as (
    select distinct on (private.strategy_canonical_json(raw_sources.value))
      raw_sources.value,raw_sources.ordinality
    from raw_sources
    order by private.strategy_canonical_json(raw_sources.value),
      raw_sources.ordinality
  ), ordered_sources as (
    select unique_sources.value,
      (pg_catalog.row_number() over (
        partition by unique_sources.value->>'claimKey'
        order by unique_sources.ordinality
      )-1)::integer as source_ordinal
    from unique_sources
  )
  insert into app.strategy_message_sources(
    strategy_agent_turn_id,assistant_message_id,claim_key,source_ordinal,
    source_kind,role_brain_version_id,role_brain_item_id,
    company_brain_version_id,company_brain_item_id,strategy_version_id,
    strategy_block_kind,strategy_item_key,member_message_id,content_checksum
  )
  select turn_record.job_run_id,created_message_id,value->>'claimKey',
    source_ordinal,value->>'sourceKind',
    case when value->>'sourceKind'='role_brain_item'
      then turn_record.role_brain_version_id end,
    case when value->>'sourceKind'='role_brain_item' then (
      select item_row.id from app.role_brain_items item_row
      where item_row.role_brain_version_id=turn_record.role_brain_version_id
        and private.strategy_role_brain_source_key(
          item_row.role_brain_version_id,item_row.id
        )=value->>'sourceKey'
    ) end,
    case when value->>'sourceKind'='company_brain_item'
      then turn_record.company_brain_version_id end,
    case when value->>'sourceKind'='company_brain_item' then (
      select item_row.id from app.company_brain_items item_row
      where item_row.company_brain_version_id
        =turn_record.company_brain_version_id
        and private.strategy_company_brain_source_key(
          item_row.company_brain_version_id,item_row.id
        )=value->>'sourceKey'
    ) end,
    case when value->>'sourceKind'='strategy_item' then (
      select version_row.id from app.strategy_versions version_row
      where version_row.strategy_id=turn_record.strategy_id
        and version_row.version_number=(value->>'versionNumber')::integer
    ) end,
    case when value->>'sourceKind'='strategy_item' then value->>'block' end,
    case when value->>'sourceKind'='strategy_item' then value->>'itemKey' end,
    case when value->>'sourceKind'='member_message' then (
      select message_row.id from app.strategy_messages message_row
      where message_row.conversation_id=turn_record.conversation_id
        and message_row.message_role='member'
        and message_row.sequence_number=(value->>'sequenceNumber')::integer
    ) end,
    case value->>'sourceKind'
      when 'role_brain_item' then (
        select private.strategy_sha256(item_row.display_text)
        from app.role_brain_items item_row
        where item_row.role_brain_version_id=turn_record.role_brain_version_id
          and private.strategy_role_brain_source_key(
            item_row.role_brain_version_id,item_row.id
          )=value->>'sourceKey'
      )
      when 'company_brain_item' then (
        select private.strategy_sha256(item_row.display_text)
        from app.company_brain_items item_row
        where item_row.company_brain_version_id
          =turn_record.company_brain_version_id
          and private.strategy_company_brain_source_key(
            item_row.company_brain_version_id,item_row.id
          )=value->>'sourceKey'
      )
      when 'member_message' then (
        select private.strategy_sha256(message_row.content)
        from app.strategy_messages message_row
        where message_row.conversation_id=turn_record.conversation_id
          and message_row.message_role='member'
          and message_row.sequence_number=(value->>'sequenceNumber')::integer
      )
      else (
        select case value->>'block'
          when 'filters' then (
            select private.strategy_sha256(
              private.strategy_canonical_json(leaf.item_value)
            ) from private.strategy_filter_leaf_map(version_row.filters_json) leaf
            where leaf.item_key=value->>'itemKey'
          ) else (
            select private.strategy_sha256(
              private.strategy_canonical_json(item.value)
            ) from pg_catalog.jsonb_array_elements(
              private.strategy_criteria_json_from_rows(version_row.id)->'items'
            ) item(value) where item.value->>'id'=value->>'itemKey'
          ) end
        from app.strategy_versions version_row
        where version_row.strategy_id=turn_record.strategy_id
          and version_row.version_number=(value->>'versionNumber')::integer
      )
    end
  from ordered_sources;
  get diagnostics persisted_source_count = row_count;

  if pg_catalog.jsonb_typeof(proposal_json)='object' then
    insert into app.strategy_change_proposals(
      id,proposal_schema_version,strategy_agent_turn_id,conversation_id,
      strategy_id,role_id,company_id,member_message_id,assistant_message_id,
      ai_run_id,base_strategy_version_id,base_strategy_content_checksum,
      base_strategy_grounding_checksum,base_strategy_lock_version,
      changed_blocks,proposed_filters_json,proposed_criteria_json,
      readable_diff_json,diff_checksum,proposal_checksum,
      requires_warning_acknowledgement,status,resolution_code,resolved_at
    ) values (
      created_proposal_id,1,turn_record.job_run_id,turn_record.conversation_id,
      turn_record.strategy_id,turn_record.role_id,turn_record.company_id,
      turn_record.member_message_id,created_message_id,run_record.id,
      turn_record.base_strategy_version_id,
      turn_record.base_strategy_content_checksum,
      turn_record.base_strategy_grounding_checksum,
      turn_record.base_strategy_lock_version,changed_blocks,
      case when proposal_json->'filters'='null'::jsonb
        then null else proposal_json->'filters' end,
      case when proposal_json->'criteria'='null'::jsonb
        then null else proposal_json->'criteria' end,readable_diff,
      calculated_diff_checksum,calculated_proposal_checksum,
      output_kind='pushback_warning',resulting_proposal_status,
      case when resulting_proposal_status='no_change'
        then 'normalized_no_change' end,
      case when resulting_proposal_status='no_change'
        then pg_catalog.transaction_timestamp() end
    );
  else
    created_proposal_id:=null;
  end if;
  update app.ai_runs run_row set status='succeeded',output_json=p_output_json,
    completed_at=pg_catalog.transaction_timestamp(),error_code=null,
    provider_response_id=p_provider_response_id,
    input_token_count=p_input_token_count,output_token_count=p_output_token_count,
    total_token_count=p_input_token_count+p_output_token_count,
    usage_measurement_status=p_usage_measurement_status
  where run_row.id=run_record.id;
  update app.strategy_agent_turns turn_row
  set result_assistant_message_id=created_message_id,
    result_proposal_id=created_proposal_id
  where turn_row.job_run_id=target.id;
  update app.job_runs job_row set status='succeeded',claim_token=null,
    lease_expires_at=null,completed_at=pg_catalog.transaction_timestamp(),
    heartbeat_at=pg_catalog.transaction_timestamp(),error_code=null,
    output_summary_json=pg_catalog.jsonb_build_object(
      'schemaVersion',1,'assistantKind',output_kind,
      'assistantMessageId',created_message_id,
      'proposalId',created_proposal_id,
      'proposalStatus',resulting_proposal_status,
      'sourceCount',persisted_source_count
    )
  where job_row.id=target.id;
  return query select 'created'::text,created_message_id,next_sequence,
    created_proposal_id,resulting_proposal_status,persisted_source_count;
end
$function$;

alter function private.recover_strategy_work(integer)
  rename to recover_strategy_generation_work;

create function private.recover_strategy_agent_work(p_limit integer)
returns table(job_id uuid,outbox_event_id uuid,outcome text)
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  target app.job_runs%rowtype;
  turn_record app.strategy_agent_turns%rowtype;
  event_record app.outbox_events%rowtype;
  requester app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  strategy_record app.strategies%rowtype;
  base_version app.strategy_versions%rowtype;
  history_json jsonb;
  created_event_id uuid;
  invalid_code text;
  reconstructed_input record;
begin
  if p_limit is null or p_limit<1 or p_limit>25 then
    raise exception using errcode='22023',
      message='Strategy agent recovery input is invalid.';
  end if;
  for target in
    select job_row.* from app.job_runs job_row
    join app.outbox_events event_row
      on event_row.id=job_row.workflow_outbox_event_id
    where job_row.job_type='respond-to-strategy-message-v1'
      and job_row.subject_type='strategy' and (
        (job_row.status='processing'
          and job_row.lease_expires_at<=pg_catalog.transaction_timestamp())
        or (job_row.status='pending' and event_row.status='dead_lettered')
        or (job_row.status='pending' and job_row.inngest_run_id is null
          and event_row.status='succeeded'
          and event_row.published_at<=pg_catalog.transaction_timestamp()
            - interval '10 minutes')
      )
    order by job_row.created_at,job_row.id
    for update of job_row skip locked limit p_limit
  loop
    select turn_row.* into turn_record from app.strategy_agent_turns turn_row
    where turn_row.job_run_id=target.id for share;
    select event_row.* into event_record from app.outbox_events event_row
    where event_row.id=target.workflow_outbox_event_id for share;
    if turn_record.job_run_id is null or event_record.id is null
      or event_record.event_type<>'provena/strategy-agent.respond.requested.v1'
      or event_record.aggregate_type<>'strategy'
      or event_record.aggregate_id<>turn_record.strategy_id
      or event_record.payload_schema_version<>1
      or event_record.correlation_id<>target.correlation_id
      or event_record.payload_json<>pg_catalog.jsonb_build_object(
        'schemaVersion',1,'recordId',target.id,
        'outboxEventId',event_record.id,'companyId',turn_record.company_id,
        'roleId',turn_record.role_id,'candidacyId',null,
        'correlationId',target.correlation_id,
        'causationId',event_record.causation_id
      ) then
      continue;
    end if;
    if target.status='pending' and event_record.status='dead_lettered' then
      update app.job_runs job_row set status='failed',
        completed_at=pg_catalog.transaction_timestamp(),
        heartbeat_at=pg_catalog.transaction_timestamp(),
        error_code='dispatch_dead_lettered'
      where job_row.id=target.id;
      insert into app.operator_tasks(type,company_id,status,dedupe_key)
      values('provider_failure',turn_record.company_id,'open',
        'outbox_event:'||event_record.id::text)
      on conflict(dedupe_key) where status='open' do nothing;
      job_id:=target.id; outbox_event_id:=event_record.id;
      outcome:='dispatch_dead_lettered'; return next; continue;
    end if;
    if target.status='processing' then
      update app.ai_runs run_row set status='cancelled',
        completed_at=pg_catalog.transaction_timestamp(),
        error_code='claim_lease_expired',error_detail=null
      where run_row.job_run_id=target.id
        and run_row.execution_attempt_number=target.execution_attempt_count
        and run_row.status='processing'::app.work_status;
      if target.execution_attempt_count>=6 then
        update app.job_runs job_row set status='dead_lettered',
          completed_at=pg_catalog.transaction_timestamp(),
          heartbeat_at=pg_catalog.transaction_timestamp(),claim_token=null,
          lease_expires_at=null,error_code='automatic_retries_exhausted'
        where job_row.id=target.id;
        insert into app.operator_tasks(type,company_id,status,dedupe_key)
        values('provider_failure',turn_record.company_id,'open',
          'strategy_agent_job:'||target.id::text)
        on conflict(dedupe_key) where status='open' do nothing;
        job_id:=target.id; outbox_event_id:=null;
        outcome:='dead_lettered'; return next; continue;
      end if;
      select member_row.* into requester from app.members member_row
      where member_row.id=turn_record.requester_member_id for share;
      select company_row.* into company_record from app.companies company_row
      where company_row.id=turn_record.company_id for share;
      select role_row.* into role_record from app.roles role_row
      where role_row.id=turn_record.role_id
        and role_row.company_id=turn_record.company_id for share;
      select prompt_row.* into prompt_record
      from app.ai_prompt_versions prompt_row
      where prompt_row.id=turn_record.prompt_version_id
        and prompt_row.schema_hash=turn_record.prompt_schema_hash for key share;
      select brain_row.* into role_brain_record from app.role_brains brain_row
      where brain_row.id=turn_record.role_brain_id for update;
      select version_row.* into role_version
      from app.role_brain_versions version_row
      where version_row.id=turn_record.role_brain_version_id for share;
      select brain_row.* into company_brain_record
      from app.company_brains brain_row
      where brain_row.id=turn_record.company_brain_id for update;
      select version_row.* into company_version
      from app.company_brain_versions version_row
      where version_row.id=turn_record.company_brain_version_id for share;
      select strategy_row.* into strategy_record from app.strategies strategy_row
      where strategy_row.id=turn_record.strategy_id for update;
      select version_row.* into base_version from app.strategy_versions version_row
      where version_row.id=turn_record.base_strategy_version_id for share;
      history_json:=private.strategy_agent_history_json(
        turn_record.conversation_id,turn_record.strategy_id,
        turn_record.message_history_through_sequence_number,
        turn_record.strategy_history_through_version_number
      );
      select reconstructed.* into reconstructed_input
      from private.reconstruct_strategy_agent_input(target.id) reconstructed;
      invalid_code:=case
        when requester.id is null
          or requester.status<>'active'::app.member_status
          then 'requester_revoked'
        when company_record.id is null or company_record.status<>'active'
          or company_record.archived_at is not null or role_record.id is null
          or role_record.status='archived' or role_record.archived_at is not null
          then 'role_or_company_inactive'
        when prompt_record.id is null
          or prompt_record.capability<>'strategy_agent_response'
          or prompt_record.activated_at is null
          or prompt_record.retired_at is not null then 'prompt_retired'
        when private.strategy_sha256(
            private.strategy_canonical_json(history_json)
          ) is distinct from turn_record.history_manifest_checksum
          then 'history_integrity_failed'
        when reconstructed_input.reconstructed_input_json is null
          or reconstructed_input.reconstructed_history_checksum is distinct
            from turn_record.history_manifest_checksum
          or reconstructed_input.reconstructed_envelope_checksum is distinct
            from turn_record.input_envelope_checksum
          or reconstructed_input.reconstructed_utf8_byte_count is distinct
            from turn_record.input_utf8_byte_count
          or reconstructed_input.reconstructed_code_point_count is distinct
            from turn_record.input_code_point_count
          then 'history_integrity_failed'
        when role_brain_record.current_version_id is distinct from
            turn_record.role_brain_version_id
          or role_brain_record.latest_approved_version_id is distinct from
            turn_record.role_brain_version_id
          or role_brain_record.lock_version is distinct from
            turn_record.role_brain_lock_version
          or role_version.content_checksum is distinct from
            turn_record.role_brain_content_checksum
          or company_brain_record.current_version_id is distinct from
            turn_record.company_brain_version_id
          or company_brain_record.lock_version is distinct from
            turn_record.company_brain_lock_version
          or company_version.content_checksum is distinct from
            turn_record.company_brain_content_checksum
          or not private.strategy_company_brain_version_is_ready(
            company_version.id
          ) or strategy_record.current_version_id is distinct from
            turn_record.base_strategy_version_id
          or strategy_record.lock_version is distinct from
            turn_record.base_strategy_lock_version
          or base_version.content_checksum is distinct from
            turn_record.base_strategy_content_checksum
          or base_version.grounding_checksum is distinct from
            turn_record.base_strategy_grounding_checksum then 'stale_input'
        else null end;
      if invalid_code is not null then
        update app.job_runs job_row set status='cancelled',
          completed_at=pg_catalog.transaction_timestamp(),
          heartbeat_at=pg_catalog.transaction_timestamp(),claim_token=null,
          lease_expires_at=null,error_code=invalid_code
        where job_row.id=target.id;
        job_id:=target.id; outbox_event_id:=null;
        outcome:='cancelled'; return next; continue;
      end if;
      created_event_id:=pg_catalog.gen_random_uuid();
      insert into app.outbox_events(
        id,aggregate_type,aggregate_id,event_type,payload_json,
        payload_schema_version,idempotency_key,correlation_id,causation_id
      ) values (
        created_event_id,'strategy',turn_record.strategy_id,
        'provena/strategy-agent.respond.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion',1,'recordId',target.id,
          'outboxEventId',created_event_id,'companyId',turn_record.company_id,
          'roleId',turn_record.role_id,'candidacyId',null,
          'correlationId',target.correlation_id,
          'causationId',event_record.id
        ),1,'strategy:agent:'||target.id::text||':lease-recovery:'
          ||target.execution_attempt_count::text,
        target.correlation_id,event_record.id
      );
      update app.job_runs job_row set status='pending',completed_at=null,
        claim_token=null,lease_expires_at=null,inngest_run_id=null,
        workflow_outbox_event_id=created_event_id,
        preclaim_recovery_count=0,error_code='claim_lease_expired'
      where job_row.id=target.id;
      job_id:=target.id; outbox_event_id:=created_event_id;
      outcome:='requeued_expired'; return next; continue;
    end if;
    if target.preclaim_recovery_count=0 then
      created_event_id:=pg_catalog.gen_random_uuid();
      insert into app.outbox_events(
        id,aggregate_type,aggregate_id,event_type,payload_json,
        payload_schema_version,idempotency_key,correlation_id,causation_id
      ) values (
        created_event_id,'strategy',turn_record.strategy_id,
        'provena/strategy-agent.respond.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion',1,'recordId',target.id,
          'outboxEventId',created_event_id,'companyId',turn_record.company_id,
          'roleId',turn_record.role_id,'candidacyId',null,
          'correlationId',target.correlation_id,
          'causationId',event_record.id
        ),1,'strategy:agent:'||target.id::text||':preclaim:'
          ||event_record.id::text,target.correlation_id,event_record.id
      );
      update app.job_runs job_row
      set workflow_outbox_event_id=created_event_id,
        preclaim_recovery_count=1,error_code='workflow_start_delayed'
      where job_row.id=target.id;
      job_id:=target.id; outbox_event_id:=created_event_id;
      outcome:='requeued_preclaim'; return next;
    else
      update app.job_runs job_row set status='dead_lettered',
        completed_at=pg_catalog.transaction_timestamp(),
        heartbeat_at=pg_catalog.transaction_timestamp(),
        error_code='workflow_start_unavailable'
      where job_row.id=target.id;
      insert into app.operator_tasks(type,company_id,status,dedupe_key)
      values('provider_failure',turn_record.company_id,'open',
        'strategy_agent_job:'||target.id::text)
      on conflict(dedupe_key) where status='open' do nothing;
      job_id:=target.id; outbox_event_id:=null;
      outcome:='dead_lettered'; return next;
    end if;
  end loop;
end
$function$;

create function private.recover_strategy_work(p_limit integer)
returns table(job_id uuid,outbox_event_id uuid,outcome text)
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  returned_count integer:=0;
begin
  if p_limit is null or p_limit<1 or p_limit>25 then
    raise exception using errcode='22023',
      message='Strategy recovery input is invalid.';
  end if;
  return query select recovered.job_id,recovered.outbox_event_id,recovered.outcome
  from private.recover_strategy_generation_work(p_limit) recovered;
  get diagnostics returned_count=row_count;
  if returned_count<p_limit then
    return query select recovered.job_id,recovered.outbox_event_id,recovered.outcome
    from private.recover_strategy_agent_work(p_limit-returned_count) recovered;
  end if;
end
$function$;

do $strategy_agent_table_security$
declare
  table_name text;
begin
  foreach table_name in array array[
    'strategy_conversations','strategy_messages','strategy_agent_turns',
    'strategy_message_sources','strategy_change_proposals'
  ]
  loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security',table_name
    );
    execute pg_catalog.format(
      'revoke all privileges on table app.%I from public, anon, authenticated, service_role, authenticator, provena_web, provena_worker, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on table app.%I to provena_backup',table_name
    );
    execute pg_catalog.format(
      'create policy %I on app.%I as permissive for select to provena_backup using (true)',
      table_name||'_backup_select',table_name
    );
  end loop;
end
$strategy_agent_table_security$;

revoke all privileges on function
  private.strategy_role_brain_source_key(uuid,uuid),
  private.strategy_company_brain_source_key(uuid,uuid),
  private.strategy_agent_message_source_key(
    text,uuid,uuid,uuid,uuid,uuid,text,text,uuid
  ),
  private.strategy_agent_history_json(uuid,uuid,integer,integer,uuid,text,uuid),
  private.strategy_agent_proposal_checksum(
    uuid,uuid,text,text,bigint,uuid,text[],jsonb,jsonb,text,boolean
  ),
  private.strategy_grounding_v1_is_valid(jsonb,jsonb,jsonb),
  private.strategy_grounding_v1_is_valid_pre_agent(jsonb,jsonb,jsonb),
  private.strategy_grounding_json_from_rows(uuid),
  private.strategy_direct_grounding_json(uuid,jsonb,jsonb,text),
  private.strategy_agent_grounding_json(uuid,jsonb,jsonb,text),
  private.strategy_agent_lineage_is_valid(uuid),
  private.validate_strategy_v2_version(uuid),
  private.validate_strategy_v2_version_pre_agent(uuid),
  private.protect_strategy_agent_turn(),
  private.protect_strategy_change_proposal(),
  private.protect_strategy_generation_job_run(),
  private.validate_strategy_idempotency_terminal(),
  private.validate_strategy_agent_turn(),
  private.validate_strategy_message_sources(),
  private.validate_strategy_change_proposal(),
  private.validate_strategy_agent_ai_run_provenance(),
  private.protect_strategy_ai_run_source(),
  private.strategy_agent_input_json(
    date,uuid,uuid,uuid,uuid,bigint,uuid,uuid,uuid,uuid,uuid,jsonb,text,
    text,text,integer,integer
  ),
  private.strategy_agent_business_data_envelope(jsonb),
  private.reconstruct_strategy_agent_input(uuid),
  private.fail_strategy_agent_completion_validation(
    uuid,uuid,text,integer,integer,text,text
  ),
  private.submit_strategy_agent_message(
    uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,text,uuid,uuid
  ),
  private.retry_strategy_agent_turn(
    uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,uuid,uuid
  ),
  private.reject_strategy_change_proposal(uuid,uuid,uuid,uuid,text,uuid,uuid),
  private.confirm_strategy_change_proposal(
    uuid,uuid,uuid,uuid,text,uuid,text,bigint,boolean,uuid,uuid
  ),
  private.load_role_strategy_conversation(uuid,uuid,uuid,integer,uuid),
  private.register_strategy_generation_workflow_run(uuid,uuid,text,uuid),
  private.register_strategy_workflow_run(uuid,uuid,text,uuid),
  private.claim_strategy_agent_turn(uuid,uuid,text,uuid,uuid,integer),
  private.load_strategy_agent_input(uuid,uuid),
  private.heartbeat_strategy_agent_turn(uuid,uuid,integer),
  private.complete_strategy_agent_turn(
    uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text
  ),
  private.fail_strategy_agent_turn(
    uuid,uuid,uuid,text,boolean,integer,integer,text,text
  ),
  private.dead_letter_strategy_agent_turn(uuid,uuid,text,uuid),
  private.recover_strategy_generation_work(integer),
  private.recover_strategy_agent_work(integer),
  private.recover_strategy_work(integer)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

grant execute on function
  private.submit_strategy_agent_message(
    uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,text,uuid,uuid
  ),
  private.retry_strategy_agent_turn(
    uuid,uuid,uuid,uuid,uuid,text,bigint,uuid,uuid,uuid,uuid
  ),
  private.reject_strategy_change_proposal(uuid,uuid,uuid,uuid,text,uuid,uuid),
  private.confirm_strategy_change_proposal(
    uuid,uuid,uuid,uuid,text,uuid,text,bigint,boolean,uuid,uuid
  ),
  private.load_role_strategy_conversation(uuid,uuid,uuid,integer,uuid)
to provena_web;

grant execute on function
  private.register_strategy_workflow_run(uuid,uuid,text,uuid),
  private.claim_strategy_agent_turn(uuid,uuid,text,uuid,uuid,integer),
  private.load_strategy_agent_input(uuid,uuid),
  private.heartbeat_strategy_agent_turn(uuid,uuid,integer),
  private.complete_strategy_agent_turn(
    uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text
  ),
  private.fail_strategy_agent_turn(
    uuid,uuid,uuid,text,boolean,integer,integer,text,text
  ),
  private.dead_letter_strategy_agent_turn(uuid,uuid,text,uuid),
  private.recover_strategy_work(integer)
to provena_worker;

insert into app.schema_revisions(
  revision,minimum_runtime_revision,release_sha
) values ('20260904070001','20260827114317',null);

reset search_path;
reset role;

commit;
