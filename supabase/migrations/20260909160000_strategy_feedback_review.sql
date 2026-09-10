-- A5-13: a bounded, explicit feedback review before every repeat Crust run.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260909160000','20260908022000',null);

alter table app.job_runs
  drop constraint job_runs_trigger_kind_check,
  add constraint job_runs_trigger_kind_check check(
    trigger_kind is null or trigger_kind in(
      'initial','manual_initial_retry','legacy_start','scheduled_refresh',
      'manual_refresh','manual_legacy_reresearch','strategy_initial',
      'strategy_regeneration','strategy_manual_retry','strategy_agent_message',
      'strategy_agent_manual_retry','sourcing_run_initial','candidate_import_initial',
      'strategy_feedback_review_initial','strategy_feedback_review_retry'
    )
  ),
  add constraint job_runs_strategy_feedback_review_shape_check check(
    job_type<>'generate-strategy-feedback-review-v1' or(
      workload_lane='bulk' and subject_type='strategy_feedback_review'
      and attempt_number between 1 and 2
      and trigger_kind in(
        'strategy_feedback_review_initial','strategy_feedback_review_retry'
      )
      and input_json=pg_catalog.jsonb_build_object('reviewId',subject_id)
      and workflow_outbox_event_id is not null
    )
  );

alter table app.strategy_feedback_reviews
  add column completion_revision_id uuid,
  add column completion_revision bigint,
  add column counts_checksum text,
  add column base_strategy_lock_version bigint,
  add column role_brain_version_id uuid,
  add column company_brain_version_id uuid,
  add column prompt_version_id uuid,
  add column policy_version integer not null default 1,
  add column proposal_json jsonb,
  add column proposal_checksum text,
  add column warnings_json jsonb not null default '[]'::jsonb,
  add column error_code text,
  add column requested_by_member_id uuid,
  add column request_idempotency_key uuid,
  add column correlation_id uuid,
  add column job_run_id uuid,
  add column outbox_event_id uuid,
  add column generation integer not null default 1,
  add column workflow_run_id text,
  add column claim_token uuid,
  add column claim_expires_at timestamptz,
  add column generated_feedback_event_id uuid,
  add column action_idempotency_key uuid,
  add column member_reason text;

alter table app.strategy_feedback_reviews
  drop constraint strategy_feedback_reviews_status_check,
  drop constraint strategy_feedback_reviews_accepted_outcome_check,
  drop constraint strategy_feedback_reviews_action_check,
  drop constraint strategy_feedback_reviews_result_check,
  drop constraint strategy_feedback_reviews_basis_invalidation_check,
  drop constraint strategy_feedback_reviews_result_version_id_fkey,
  add constraint strategy_feedback_reviews_status_check check(
    status in('generating','pending','accepted','rejected','failed','stale')
  ),
  add constraint strategy_feedback_reviews_accepted_outcome_check check(
    status<>'accepted' or outcome is not null
  ),
  add constraint strategy_feedback_reviews_action_check check(
    (status in('generating','pending','failed')
      and acted_by_member_id is null and acted_at is null
      and action_idempotency_key is null and member_reason is null)
    or (status in('accepted','rejected')
      and acted_by_member_id is not null and acted_at is not null
      and action_idempotency_key is not null and member_reason is not null)
    or (status='stale' and(
      (acted_by_member_id is null and acted_at is null
        and action_idempotency_key is null and member_reason is null)
      or(acted_by_member_id is not null and acted_at is not null
        and action_idempotency_key is not null and member_reason is not null)
    ))
  ),
  add constraint strategy_feedback_reviews_result_check check(
    (result_strategy_version_id is null and generated_feedback_event_id is null)
    or(status in('accepted','stale') and outcome='strategy_changed'
      and result_strategy_version_id is not null
      and generated_feedback_event_id is not null)
  ),
  add constraint strategy_feedback_reviews_lineage_check check(
    completion_revision is null or(
      completion_revision>0 and counts_checksum~'^[0-9a-f]{64}$'
      and base_strategy_lock_version>=0
      and role_brain_version_id is not null
      and company_brain_version_id is not null
      and policy_version=1 and generation between 1 and 2
      and requested_by_member_id is not null
      and request_idempotency_key is not null and correlation_id is not null
    )
  ),
  add constraint strategy_feedback_reviews_proposal_check check(
    (outcome is null and proposal_json is null and proposal_checksum is null)
    or (outcome in('no_change','strategy_changed')
      and pg_catalog.jsonb_typeof(proposal_json)='object'
      and proposal_checksum~'^[0-9a-f]{64}$')
  ),
  add constraint strategy_feedback_reviews_claim_check check(
    (claim_token is null and claim_expires_at is null)
    or (claim_token is not null and claim_expires_at is not null
      and workflow_run_id is not null)
  ),
  add constraint strategy_feedback_reviews_invalidation_check check(
    (basis_invalidated_at is null and basis_invalidation_reason is null)
    or (basis_invalidated_at is not null and basis_invalidation_reason in(
      'sourcing_run_continued','feedback_added','completion_changed',
      'strategy_changed','brain_changed'
    ))
  ),
  add constraint strategy_feedback_reviews_completion_fkey
    foreign key(completion_revision_id)
    references app.sourcing_run_completion_revisions(id) on delete restrict,
  add constraint strategy_feedback_reviews_prompt_fkey
    foreign key(prompt_version_id)
    references app.ai_prompt_versions(id) on delete restrict,
  add constraint strategy_feedback_reviews_role_brain_version_fkey
    foreign key(role_brain_version_id)
    references app.role_brain_versions(id) on delete restrict,
  add constraint strategy_feedback_reviews_company_brain_version_fkey
    foreign key(company_brain_version_id)
    references app.company_brain_versions(id) on delete restrict,
  add constraint strategy_feedback_reviews_requested_by_fkey
    foreign key(requested_by_member_id) references app.members(id) on delete restrict,
  add constraint strategy_feedback_reviews_job_run_fkey
    foreign key(job_run_id) references app.job_runs(id) on delete restrict,
  add constraint strategy_feedback_reviews_outbox_event_fkey
    foreign key(outbox_event_id) references app.outbox_events(id) on delete restrict,
  add constraint strategy_feedback_reviews_generated_feedback_fkey
    foreign key(generated_feedback_event_id)
    references app.feedback_events(id) on delete restrict deferrable initially deferred,
  add constraint strategy_feedback_reviews_result_version_id_fkey
    foreign key(result_strategy_version_id)
    references app.strategy_versions(id) on delete restrict deferrable initially deferred;

create unique index strategy_feedback_reviews_request_idempotency_key
on app.strategy_feedback_reviews(requested_by_member_id,role_id,request_idempotency_key)
where request_idempotency_key is not null;

create unique index strategy_feedback_reviews_action_idempotency_key
on app.strategy_feedback_reviews(acted_by_member_id,role_id,action_idempotency_key)
where action_idempotency_key is not null;

create unique index strategy_feedback_reviews_one_open_idx
on app.strategy_feedback_reviews(role_id,after_sourcing_run_id)
where status in('generating','pending');

insert into app.ai_prompt_versions(
  id,capability,version_number,provider,model_default,prompt_template,
  output_schema_json,schema_hash,created_at,activated_at,retired_at
) values(
  'a5130000-0000-4000-8000-000000000001','strategy_feedback_review',1,
  'openai','gpt-5-mini',
  'Using only the exact approved Strategy and bounded feedback events supplied, propose a complete compiler-ready Strategy after-state. Cite exact feedback event IDs. Never weaken a firm hard constraint without an explicit acknowledgement warning. Exclude outreach-copy complaints and conversation text. If the evidence does not support a change, return the unchanged after-state.',
  '{"type":"object","additionalProperties":false,"required":["schemaVersion","afterState","changedBlocks","reason","sourceFeedbackEventIds","warnings"]}'::jsonb,
  private.strategy_sha256('strategy-feedback-review-v1-complete-after-state'),
  pg_catalog.transaction_timestamp(),null,null
) on conflict(id) do nothing;

alter table app.strategy_versions
  drop constraint strategy_versions_v2_shape_check,
  add constraint strategy_versions_v2_shape_check check(
    schema_version=1 or(
      private.strategy_contract_pair_is_supported(
        filters_schema_version,mapping_contract_id
      )
      and criteria_schema_version=1 and role_id is not null
      and company_id is not null and role_brain_id is not null
      and company_brain_id is not null and company_brain_version_id is not null
      and content_checksum~'^[0-9a-f]{64}$'
      and grounding_checksum~'^[0-9a-f]{64}$'
      and creation_channel in(
        'brain_generation','direct_edit','agent_confirmed',
        'compatibility_review','expansion_confirmed','feedback_confirmed'
      )
      and initiated_by_member_id is not null and generation_prompt is null
      and(
        (creation_channel='brain_generation'
          and source='brain_generated'::app.strategy_version_source
          and ai_run_id is not null and created_by_member_id is null
          and change_reason is null)
        or(creation_channel in(
            'direct_edit','agent_confirmed','compatibility_review'
          ) and source='human_edit'::app.strategy_version_source
          and created_by_member_id is not null and change_reason is not null)
        or(creation_channel='expansion_confirmed'
          and source='expansion'::app.strategy_version_source
          and ai_run_id is not null and created_by_member_id is not null
          and change_reason is not null)
        or(creation_channel='feedback_confirmed'
          and source='feedback_adjusted'::app.strategy_version_source
          and ai_run_id is not null and created_by_member_id is not null
          and change_reason is not null)
      )
    )
  );

alter table app.feedback_events
  drop constraint feedback_events_strategy_edit_schema_check,
  drop constraint feedback_events_strategy_edit_v1_shape_check,
  add constraint feedback_events_strategy_edit_schema_check check(
    strategy_edit_schema_version is null or(
      kind='strategy_edit'::app.feedback_kind
      and strategy_edit_schema_version in(1,2)
    )
  ),
  add constraint feedback_events_strategy_edit_v1_shape_check check(
    strategy_edit_schema_version is null or(
      candidacy_id is null and submission_id is null
      and strategy_version_id is not null and reason_code is null
      and reason_text=private.normalize_strategy_reason(reason_text)
      and actor_kind='member'::app.actor_kind and actor_member_id is not null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null
      and source_type in(
        'strategy_direct_edit','strategy_agent_confirmation',
        'strategy_compatibility_review','strategy_expansion_confirmation',
        'strategy_feedback_confirmation'
      )
      and pg_catalog.jsonb_typeof(structured_feedback_json)='object'
    )
  ),
  add constraint feedback_events_strategy_edit_v2_shape_check check(
    strategy_edit_schema_version<>2 or(
      source_type='strategy_feedback_confirmation'
      and structured_feedback_json->'schemaVersion'='2'::jsonb
      and private.strategy_json_has_exact_keys(
        structured_feedback_json,array[
          'schemaVersion','creationChannel','changedBlocks',
          'baseStrategyVersionId','strategyVersionId',
          'strategyFeedbackReviewId','sourceFeedbackEventIds'
        ]::text[]
      )
    )
  );

create unique index feedback_events_strategy_edit_v2_version_key
on app.feedback_events(strategy_version_id)
where kind='strategy_edit'::app.feedback_kind
  and strategy_edit_schema_version=2 and strategy_version_id is not null;

create function private.strategy_feedback_event_is_eligible(p_feedback app.feedback_events)
returns boolean
language sql
immutable
set search_path=''
as $function$
  select p_feedback.kind in(
      'cpl_rejection'::app.feedback_kind,'client_pass'::app.feedback_kind
    ) or(
      p_feedback.kind='strategy_edit'::app.feedback_kind
      and p_feedback.strategy_edit_schema_version in(1,2)
      and p_feedback.source_type in(
        'strategy_direct_edit','strategy_agent_confirmation',
        'strategy_compatibility_review','strategy_expansion_confirmation',
        'strategy_feedback_confirmation'
      )
    )
$function$;

create function private.strategy_feedback_review_output_is_valid(
  p_review_id uuid,p_base_filters jsonb,p_base_criteria jsonb,p_output jsonb
)
returns boolean
language plpgsql
stable
set search_path=''
as $function$
declare after_state jsonb; expected_blocks jsonb:='[]'::jsonb; hard_changed boolean;
begin
  if not private.strategy_json_has_exact_keys(p_output,array[
      'schemaVersion','afterState','changedBlocks','reason',
      'sourceFeedbackEventIds','warnings'
    ]::text[])
    or p_output->'schemaVersion'<>'1'::jsonb
    or pg_catalog.jsonb_typeof(p_output->'afterState')<>'object'
    or pg_catalog.jsonb_typeof(p_output->'changedBlocks')<>'array'
    or pg_catalog.jsonb_typeof(p_output->'sourceFeedbackEventIds')<>'array'
    or pg_catalog.jsonb_array_length(p_output->'sourceFeedbackEventIds') not between 1 and 50
    or pg_catalog.jsonb_typeof(p_output->'warnings')<>'array'
    or pg_catalog.jsonb_array_length(p_output->'warnings')>10
    or private.normalize_strategy_reason(p_output->>'reason')
      is distinct from p_output->>'reason'
  then return false; end if;
  after_state:=p_output->'afterState';
  if not private.strategy_supported_content_is_valid(
    after_state->'filters',after_state->'criteria',2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2'
  ) then return false; end if;
  if p_base_filters is distinct from after_state->'filters'
    then expected_blocks:=expected_blocks||'"filters"'::jsonb; end if;
  if p_base_criteria is distinct from after_state->'criteria'
    then expected_blocks:=expected_blocks||'"criteria"'::jsonb; end if;
  if p_output->'changedBlocks' is distinct from expected_blocks then return false; end if;
  if exists(
    select 1 from pg_catalog.jsonb_array_elements_text(
      p_output->'sourceFeedbackEventIds'
    ) source(value)
    where source.value!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or not exists(
        select 1 from app.strategy_feedback_review_inputs input_row
        where input_row.strategy_feedback_review_id=p_review_id
          and input_row.feedback_event_id=source.value::uuid
      )
  ) or(
    select pg_catalog.count(*) from pg_catalog.jsonb_array_elements_text(
      p_output->'sourceFeedbackEventIds'
    )
  )<>(
    select pg_catalog.count(distinct source.value)
    from pg_catalog.jsonb_array_elements_text(
      p_output->'sourceFeedbackEventIds'
    ) source(value)
  ) then return false; end if;
  if exists(
    select 1 from pg_catalog.jsonb_array_elements(p_output->'warnings') warning(value)
    where not private.strategy_json_has_exact_keys(
      warning.value,array['code','message','requiresAcknowledgement']::text[]
    ) or warning.value->>'code' not in(
      'firm_constraint_changed','limited_feedback_evidence'
    ) or private.normalize_strategy_reason(warning.value->>'message') is null
      or pg_catalog.jsonb_typeof(warning.value->'requiresAcknowledgement')<>'boolean'
  ) then return false; end if;
  hard_changed:=p_base_filters->'hardConstraints'
    is distinct from after_state->'filters'->'hardConstraints';
  if hard_changed and not exists(
    select 1 from pg_catalog.jsonb_array_elements(p_output->'warnings') warning(value)
    where warning.value->>'code'='firm_constraint_changed'
      and warning.value->'requiresAcknowledgement'='true'::jsonb
  ) then return false; end if;
  return true;
exception when others then return false;
end
$function$;

create function private.strategy_feedback_review_basis_is_current(p_review_id uuid)
returns boolean
language sql
stable
set search_path=''
as $function$
  select exists(
    select 1 from app.strategy_feedback_reviews review_row
    join app.sourcing_runs run_row on run_row.id=review_row.after_sourcing_run_id
    join app.sourcing_run_completion_revisions completion
      on completion.id=review_row.completion_revision_id
    join app.strategies strategy_row on strategy_row.role_id=review_row.role_id
    join app.strategy_versions version_row
      on version_row.id=review_row.base_strategy_version_id
    join app.roles role_row on role_row.id=review_row.role_id
    join app.companies company_row on company_row.id=role_row.company_id
    join app.members member_row on member_row.id=review_row.requested_by_member_id
    join app.role_brains role_brain on role_brain.role_id=review_row.role_id
    join app.company_brains company_brain on company_brain.company_id=role_row.company_id
    where review_row.id=p_review_id and review_row.basis_invalidated_at is null
      and role_row.status='active' and role_row.archived_at is null
      and company_row.status='active' and company_row.archived_at is null
      and member_row.status='active' and member_row.auth_user_id is not null
      and run_row.source='crust_search'::app.run_source
      and run_row.status='completed'::app.run_status
      and completion.sourcing_run_id=run_row.id
      and completion.completion_revision=review_row.completion_revision
      and completion.completion_revision=run_row.completion_revision
      and completion.counts_checksum=review_row.counts_checksum
      and completion.terminal_status='completed'::app.run_status
      and not exists(
        select 1 from app.sourcing_runs newer
        where newer.role_id=review_row.role_id
          and newer.source='crust_search'::app.run_source
          and newer.run_number>run_row.run_number
      )
      and strategy_row.current_version_id=review_row.base_strategy_version_id
      and strategy_row.latest_approved_version_id=review_row.base_strategy_version_id
      and strategy_row.lock_version=review_row.base_strategy_lock_version
      and version_row.role_brain_version_id=review_row.role_brain_version_id
      and version_row.company_brain_version_id=review_row.company_brain_version_id
      and role_brain.current_version_id=review_row.role_brain_version_id
      and role_brain.latest_approved_version_id=review_row.role_brain_version_id
      and company_brain.current_version_id=review_row.company_brain_version_id
      and private.strategy_company_brain_version_is_ready(
        review_row.company_brain_version_id
      )
  )
$function$;

create function private.request_strategy_feedback_review(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,
  p_sourcing_run_id uuid,p_completion_revision_id uuid,p_counts_checksum text,
  p_base_strategy_version_id uuid,p_strategy_root_lock_version bigint,
  p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  member_record app.members%rowtype; role_record app.roles%rowtype;
  company_record app.companies%rowtype; strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype; run_record app.sourcing_runs%rowtype;
  completion app.sourcing_run_completion_revisions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  existing app.strategy_feedback_reviews%rowtype;
  review_id uuid:=pg_catalog.gen_random_uuid(); ai_id uuid:=pg_catalog.gen_random_uuid();
  job_id uuid:=pg_catalog.gen_random_uuid(); outbox_id uuid:=pg_catalog.gen_random_uuid();
  cutoff_value timestamptz:=pg_catalog.clock_timestamp(); input_count_value integer;
  generation_value integer; base_state jsonb; no_change_output jsonb;
  checksum_value text; input_ids uuid[];
  role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or p_sourcing_run_id is null or p_completion_revision_id is null
    or p_counts_checksum!~'^[0-9a-f]{64}$' or p_base_strategy_version_id is null
    or p_strategy_root_lock_version is null or p_strategy_root_lock_version<0
    or p_idempotency_key is null or p_correlation_id is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into member_record from app.members member_row
    where member_row.id=p_actor_member_id and member_row.auth_user_id=p_actor_auth_user_id
      and member_row.status='active' for share;
  if member_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into role_record from app.roles row_value where row_value.id=p_role_id for update;
  if role_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_record from app.companies row_value where row_value.id=role_record.company_id for update;
  if role_record.status<>'active' or role_record.archived_at is not null
    or company_record.status<>'active' or company_record.archived_at is not null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;
  select * into strategy_record from app.strategies row_value
    where row_value.role_id=p_role_id for update;
  select * into version_record from app.strategy_versions row_value
    where row_value.id=p_base_strategy_version_id;
  select * into role_brain_record from app.role_brains row_value
    where row_value.role_id=p_role_id for share;
  select * into company_brain_record from app.company_brains row_value
    where row_value.company_id=role_record.company_id for share;
  select * into run_record from app.sourcing_runs row_value
    where row_value.id=p_sourcing_run_id and row_value.role_id=p_role_id for share;
  select * into completion from app.sourcing_run_completion_revisions row_value
    where row_value.id=p_completion_revision_id
      and row_value.sourcing_run_id=p_sourcing_run_id for share;
  if run_record.id is null or run_record.source<>'crust_search'::app.run_source
    or run_record.status<>'completed'::app.run_status or completion.id is null
    or completion.terminal_status<>'completed'::app.run_status
    or completion.counts_checksum<>p_counts_checksum
    or completion.completion_revision<>run_record.completion_revision
    or exists(select 1 from app.sourcing_runs newer where newer.role_id=p_role_id
      and newer.source='crust_search'::app.run_source
      and newer.run_number>run_record.run_number)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_eligible'); end if;
  if version_record.id is null or strategy_record.id is null
    or strategy_record.current_version_id is distinct from p_base_strategy_version_id
    or strategy_record.latest_approved_version_id is distinct from p_base_strategy_version_id
    or strategy_record.lock_version<>p_strategy_root_lock_version
    or version_record.schema_version<>2
    or version_record.filters_schema_version<>2
    or version_record.mapping_contract_id<>'crust-person-search-2025-11-01.strategy-filters-v2'
    or version_record.role_brain_version_id is distinct from role_brain_record.current_version_id
    or version_record.role_brain_version_id is distinct from role_brain_record.latest_approved_version_id
    or version_record.company_brain_version_id is distinct from company_brain_record.current_version_id
    or not private.strategy_company_brain_version_is_ready(version_record.company_brain_version_id)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into existing from app.strategy_feedback_reviews row_value
    where row_value.requested_by_member_id=p_actor_member_id
      and row_value.role_id=p_role_id
      and row_value.request_idempotency_key=p_idempotency_key;
  if existing.id is not null then
    if existing.after_sourcing_run_id<>p_sourcing_run_id
      or existing.completion_revision_id<>p_completion_revision_id
      or existing.base_strategy_version_id<>p_base_strategy_version_id
    then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'reviewId',existing.id,'outboxEventId',existing.outbox_event_id);
  end if;
  update app.strategy_feedback_reviews row_value set status='stale',
    basis_invalidated_at=coalesce(basis_invalidated_at,pg_catalog.transaction_timestamp()),
    basis_invalidation_reason=coalesce(basis_invalidation_reason,'strategy_changed'),
    claim_token=null,claim_expires_at=null
  where row_value.role_id=p_role_id and row_value.status in('generating','pending')
    and not private.strategy_feedback_review_basis_is_current(row_value.id);
  if exists(select 1 from app.strategy_feedback_reviews row_value
    where row_value.role_id=p_role_id and row_value.after_sourcing_run_id=p_sourcing_run_id
      and row_value.status in('generating','pending'))
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
  select coalesce(pg_catalog.array_agg(selected.id order by selected.recorded_at desc,selected.id desc),array[]::uuid[])
  into input_ids from (
    select feedback.id,feedback.recorded_at from app.feedback_events feedback
    where feedback.role_id=p_role_id and feedback.recorded_at<=cutoff_value
      and private.strategy_feedback_event_is_eligible(feedback)
    order by feedback.recorded_at desc,feedback.id desc limit 50
  ) selected;
  -- The paid allowance belongs to this exact decision. Free outcomes and a
  -- different immutable basis do not consume its one replacement allowance.
  select pg_catalog.count(*)::integer+1 into generation_value
  from app.strategy_feedback_reviews prior
  where prior.role_id=p_role_id and prior.after_sourcing_run_id=p_sourcing_run_id
    and prior.completion_revision_id=p_completion_revision_id
    and prior.base_strategy_version_id=p_base_strategy_version_id
    and prior.ai_run_id is not null
    and prior.error_code is distinct from 'configuration_unavailable'
    and input_ids=(select pg_catalog.array_agg(input_row.feedback_event_id order by input_row.ordinal)
      from app.strategy_feedback_review_inputs input_row where input_row.strategy_feedback_review_id=prior.id);
  if generation_value>2 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  insert into app.strategy_feedback_reviews(
    id,role_id,after_sourcing_run_id,base_strategy_version_id,feedback_cutoff_at,
    feedback_limit,input_count,ai_run_id,outcome,readable_diff_json,
    result_strategy_version_id,status,completion_revision_id,completion_revision,
    counts_checksum,base_strategy_lock_version,role_brain_version_id,
    company_brain_version_id,policy_version,requested_by_member_id,
    request_idempotency_key,correlation_id,generation
  ) values(
    review_id,p_role_id,p_sourcing_run_id,p_base_strategy_version_id,cutoff_value,
    50,0,null,null,null,null,'generating',completion.id,
    completion.completion_revision,p_counts_checksum,strategy_record.lock_version,
    version_record.role_brain_version_id,version_record.company_brain_version_id,1,
    member_record.id,p_idempotency_key,p_correlation_id,generation_value
  );
  insert into app.strategy_feedback_review_inputs(
    strategy_feedback_review_id,ordinal,feedback_event_id
  ) select review_id,selected.ordinality-1,selected.id
    from pg_catalog.unnest(input_ids) with ordinality selected(id,ordinality);
  select pg_catalog.count(*) into input_count_value
    from app.strategy_feedback_review_inputs input_row
    where input_row.strategy_feedback_review_id=review_id;
  update app.strategy_feedback_reviews set input_count=input_count_value where id=review_id;
  base_state:=pg_catalog.jsonb_build_object('filters',version_record.filters_json,
    'criteria',private.strategy_criteria_json_from_rows(version_record.id));
  if input_count_value=0 then
    no_change_output:=pg_catalog.jsonb_build_object(
      'schemaVersion',1,'afterState',base_state,'changedBlocks','[]'::jsonb,
      'reason','No eligible feedback was recorded at the review cutoff.',
      'sourceFeedbackEventIds','[]'::jsonb,'warnings','[]'::jsonb
    );
    checksum_value:=private.strategy_sha256(private.strategy_canonical_json(no_change_output));
    update app.strategy_feedback_reviews set outcome='no_change',status='pending',
      proposal_json=no_change_output,readable_diff_json=no_change_output,
      proposal_checksum=checksum_value where id=review_id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','no_change',
      'reviewId',review_id,'inputCount',0,'proposalChecksum',checksum_value);
  end if;
  select * into prompt_record from app.ai_prompt_versions prompt
    where prompt.capability='strategy_feedback_review'
      and prompt.activated_at is not null and prompt.retired_at is null
    order by prompt.version_number desc limit 1;
  if prompt_record.id is null then
    update app.strategy_feedback_reviews set status='failed',error_code='configuration_unavailable'
      where id=review_id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  insert into app.outbox_events(
    id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,
    idempotency_key,correlation_id,causation_id
  ) values(
    outbox_id,'strategy_feedback_review',review_id,
    'provena/strategy-feedback-review.generate.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'recordId',review_id,
      'outboxEventId',outbox_id,'companyId',company_record.id,'roleId',p_role_id,
      'candidacyId',null,'correlationId',p_correlation_id,'causationId',null),
    1,'strategy-feedback-review:'||review_id::text||':generation:'||generation_value::text,
    p_correlation_id,null
  );
  insert into app.job_runs(
    id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
    idempotency_key,input_json,correlation_id,trigger_kind,workflow_outbox_event_id
  ) values(
    job_id,'generate-strategy-feedback-review-v1','bulk','strategy_feedback_review',
    review_id,'pending',generation_value,
    'strategy-feedback-review:'||review_id::text||':generation:'||generation_value::text,
    pg_catalog.jsonb_build_object('reviewId',review_id),p_correlation_id,
    case when generation_value=1 then 'strategy_feedback_review_initial'
      else 'strategy_feedback_review_retry' end,outbox_id
  );
  insert into app.ai_runs(
    id,capability,prompt_version_id,provider,model,status,idempotency_key,
    input_manifest_json,job_run_id,execution_attempt_number
  ) values(
    ai_id,'strategy_feedback_review',prompt_record.id,prompt_record.provider,
    prompt_record.model_default,'pending',
    'strategy-feedback-review:'||review_id::text||':generation:'||generation_value::text,
    pg_catalog.jsonb_build_object('schemaVersion',1,'reviewId',review_id,
      'roleId',p_role_id,'sourcingRunId',p_sourcing_run_id,
      'completionRevisionId',completion.id,'strategyVersionId',version_record.id,
      'feedbackInputCount',input_count_value),job_id,generation_value
  );
  insert into app.ai_run_sources(
    ai_run_id,ordinal,source_type,source_id,content_checksum,source_label
  ) select ai_id,input_row.ordinal,'feedback_event',feedback.id,
    private.strategy_sha256(private.strategy_canonical_json(
      pg_catalog.jsonb_build_object('kind',feedback.kind,'reasonCode',feedback.reason_code,
        'reasonText',feedback.reason_text,'structuredFeedback',feedback.structured_feedback_json)
    )),'feedback_'||input_row.ordinal::text
    from app.strategy_feedback_review_inputs input_row
    join app.feedback_events feedback on feedback.id=input_row.feedback_event_id
    where input_row.strategy_feedback_review_id=review_id;
  insert into app.ai_run_sources(
    ai_run_id,ordinal,source_type,source_id,content_checksum,source_label
  ) values
    (ai_id,50,'sourcing_completion',completion.id,completion.counts_checksum,
      'completion'),
    (ai_id,51,'strategy_version',version_record.id,version_record.content_checksum,
      'strategy');
  update app.strategy_feedback_reviews set ai_run_id=ai_id,prompt_version_id=prompt_record.id,
    job_run_id=job_id,outbox_event_id=outbox_id where id=review_id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','queued',
    'reviewId',review_id,'outboxEventId',outbox_id,'inputCount',input_count_value);
end
$function$;

create function private.claim_strategy_feedback_review(
  p_review_id uuid,p_outbox_event_id uuid,p_workflow_run_id text,
  p_claim_token uuid,p_lease_seconds integer,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  review_row app.strategy_feedback_reviews%rowtype;
  prompt_row app.ai_prompt_versions%rowtype;
  version_row app.strategy_versions%rowtype; input_value jsonb;
begin
  if p_review_id is null or p_outbox_event_id is null or p_claim_token is null
    or p_correlation_id is null or pg_catalog.btrim(coalesce(p_workflow_run_id,''))=''
    or p_lease_seconds not between 30 and 300
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into review_row from app.strategy_feedback_reviews row_value
    where row_value.id=p_review_id for update;
  if review_row.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  if review_row.status<>'generating' then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal'); end if;
  if review_row.outbox_event_id<>p_outbox_event_id
    or review_row.correlation_id<>p_correlation_id
    or not exists(select 1 from app.outbox_events event_row
      where event_row.id=p_outbox_event_id and event_row.aggregate_id=p_review_id
        and event_row.aggregate_type='strategy_feedback_review'
        and event_row.event_type='provena/strategy-feedback-review.generate.requested.v1')
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if not private.strategy_feedback_review_basis_is_current(review_row.id) then
    update app.strategy_feedback_reviews set status='stale',
      basis_invalidated_at=coalesce(basis_invalidated_at,pg_catalog.transaction_timestamp()),
      basis_invalidation_reason=coalesce(basis_invalidation_reason,'strategy_changed'),
      claim_token=null,claim_expires_at=null where id=review_row.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if review_row.claim_token is not null
    and review_row.claim_expires_at>pg_catalog.transaction_timestamp()
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','claim_busy'); end if;
  if review_row.claim_token is not null and exists(select 1 from app.ai_runs run_row
    where run_row.id=review_row.ai_run_id and run_row.status='processing') then
    update app.ai_runs set status='failed',error_code='provider_call_ambiguous',
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.ai_run_id;
    update app.job_runs set status='failed',error_code='provider_call_ambiguous',
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.job_run_id;
    update app.strategy_feedback_reviews set status='failed',
      error_code='provider_call_ambiguous',claim_token=null,claim_expires_at=null
      where id=review_row.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal');
  end if;
  select * into prompt_row from app.ai_prompt_versions
    where id=review_row.prompt_version_id for share;
  if prompt_row.id is null or prompt_row.activated_at is null or prompt_row.retired_at is not null then
    update app.ai_runs set status='failed',error_code='configuration_unavailable',
      usage_measurement_status='unknown',completed_at=pg_catalog.transaction_timestamp()
      where id=review_row.ai_run_id;
    update app.job_runs set status='failed',error_code='configuration_unavailable',
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.job_run_id;
    update app.strategy_feedback_reviews set status='failed',error_code='configuration_unavailable',
      claim_token=null,claim_expires_at=null where id=review_row.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal');
  end if;
  update app.strategy_feedback_reviews set claim_token=p_claim_token,
    claim_expires_at=pg_catalog.transaction_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds),
    workflow_run_id=p_workflow_run_id where id=review_row.id;
  update app.ai_runs set status='processing',started_at=coalesce(started_at,pg_catalog.transaction_timestamp())
    where id=review_row.ai_run_id;
  update app.job_runs set status='processing',inngest_run_id=p_workflow_run_id,
    started_at=coalesce(started_at,pg_catalog.transaction_timestamp()),
    heartbeat_at=pg_catalog.transaction_timestamp() where id=review_row.job_run_id;
  select * into version_row from app.strategy_versions where id=review_row.base_strategy_version_id;
  input_value:=pg_catalog.jsonb_build_object(
    'reviewId',review_row.id,'roleId',review_row.role_id,
    'sourcingRunId',review_row.after_sourcing_run_id,
    'completionRevisionId',review_row.completion_revision_id,
    'strategyVersionId',version_row.id,
    'baseContent',pg_catalog.jsonb_build_object('filters',version_row.filters_json,
      'criteria',private.strategy_criteria_json_from_rows(version_row.id)),
    'feedbackInputs',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'feedbackEventId',feedback.id,'kind',feedback.kind,
      'reasonCode',feedback.reason_code,'reasonText',feedback.reason_text,
      'structuredFeedback',feedback.structured_feedback_json,
      'occurredAt',pg_catalog.to_char(feedback.occurred_at at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) order by input_row.ordinal),'[]'::jsonb)
      from app.strategy_feedback_review_inputs input_row
      join app.feedback_events feedback on feedback.id=input_row.feedback_event_id
      where input_row.strategy_feedback_review_id=review_row.id)
  );
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','claimed',
    'claimToken',p_claim_token,'generation',review_row.generation,'input',input_value,
    'metadata',pg_catalog.jsonb_build_object('model',prompt_row.model_default,
      'promptTemplate',prompt_row.prompt_template,'maximumOutputTokens',4000));
end
$function$;

create function private.settle_strategy_feedback_review(
  p_review_id uuid,p_generation integer,p_claim_token uuid,p_output jsonb,
  p_error_code text,p_input_tokens integer,p_output_tokens integer,
  p_estimated_cost_milli_usd bigint,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare review_row app.strategy_feedback_reviews%rowtype;
  version_row app.strategy_versions%rowtype; checksum_value text; no_change boolean;
begin
  if p_review_id is null or p_claim_token is null or p_generation not between 1 and 2
    or p_correlation_id is null or p_input_tokens<0 or p_output_tokens<0
    or p_estimated_cost_milli_usd<0
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into review_row from app.strategy_feedback_reviews row_value
    where row_value.id=p_review_id for update;
  if review_row.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  if review_row.status<>'generating' or review_row.generation<>p_generation
    or review_row.claim_token<>p_claim_token
    or review_row.claim_expires_at<=pg_catalog.transaction_timestamp()
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if p_error_code is not null or p_output is null then
    update app.ai_runs set status='failed',error_code=coalesce(p_error_code,'invalid_output'),
      input_token_count=p_input_tokens,output_token_count=p_output_tokens,
      total_token_count=p_input_tokens+p_output_tokens,cost_minor=p_estimated_cost_milli_usd,
      usage_measurement_status=case when p_input_tokens is null or p_output_tokens is null then 'unknown' else 'reported' end,
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.ai_run_id;
    update app.job_runs set status='failed',error_code=coalesce(p_error_code,'invalid_output'),
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.job_run_id;
    update app.strategy_feedback_reviews set status='failed',
      error_code=coalesce(p_error_code,'invalid_output'),claim_token=null,claim_expires_at=null
      where id=review_row.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','failed');
  end if;
  select * into version_row from app.strategy_versions where id=review_row.base_strategy_version_id;
  if not private.strategy_feedback_review_output_is_valid(review_row.id,
    version_row.filters_json,private.strategy_criteria_json_from_rows(version_row.id),p_output)
  then
    update app.ai_runs set status='failed',error_code='invalid_output',
      input_token_count=p_input_tokens,output_token_count=p_output_tokens,
      total_token_count=p_input_tokens+p_output_tokens,cost_minor=p_estimated_cost_milli_usd,
      usage_measurement_status=case when p_input_tokens is null or p_output_tokens is null then 'unknown' else 'reported' end,
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.ai_run_id;
    update app.job_runs set status='failed',error_code='invalid_output',
      completed_at=pg_catalog.transaction_timestamp() where id=review_row.job_run_id;
    update app.strategy_feedback_reviews set status='failed',error_code='invalid_output',
      claim_token=null,claim_expires_at=null where id=review_row.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','failed');
  end if;
  checksum_value:=private.strategy_sha256(private.strategy_canonical_json(p_output));
  no_change:=p_output->'changedBlocks'='[]'::jsonb;
  update app.ai_runs set status='succeeded',output_json=p_output,output_schema_version=1,
    error_code=null,input_token_count=p_input_tokens,output_token_count=p_output_tokens,
    total_token_count=p_input_tokens+p_output_tokens,cost_minor=p_estimated_cost_milli_usd,
      usage_measurement_status=case when p_input_tokens is null or p_output_tokens is null then 'unknown' else 'reported' end,
    completed_at=pg_catalog.transaction_timestamp() where id=review_row.ai_run_id;
  update app.job_runs set status='succeeded',output_summary_json=pg_catalog.jsonb_build_object(
      'outcome',case when no_change then 'no_change' else 'strategy_changed' end),
    completed_at=pg_catalog.transaction_timestamp() where id=review_row.job_run_id;
  update app.strategy_feedback_reviews set status='pending',
    outcome=case when no_change then 'no_change' else 'strategy_changed' end,
    proposal_json=p_output,readable_diff_json=p_output,proposal_checksum=checksum_value,
    warnings_json=p_output->'warnings',error_code=null,claim_token=null,claim_expires_at=null
    where id=review_row.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',
    case when no_change then 'no_change' else 'proposed' end);
end
$function$;

create function private.dead_letter_strategy_feedback_review(
  p_review_id uuid,p_outbox_event_id uuid,p_workflow_run_id text,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare review_row app.strategy_feedback_reviews%rowtype;
begin
  select * into review_row from app.strategy_feedback_reviews row_value
    where row_value.id=p_review_id for update;
  if review_row.id is null or review_row.outbox_event_id<>p_outbox_event_id
    or review_row.correlation_id<>p_correlation_id
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_eligible'); end if;
  if review_row.workflow_run_id is not null
    and review_row.workflow_run_id<>p_workflow_run_id
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','claim_lost'); end if;
  if review_row.status<>'generating'
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed'); end if;
  update app.ai_runs set status='cancelled',error_code='workflow_retries_exhausted',
    completed_at=pg_catalog.transaction_timestamp()
    where id=review_row.ai_run_id and status in('pending','processing');
  update app.job_runs set status='dead_lettered',error_code='workflow_retries_exhausted',
    completed_at=pg_catalog.transaction_timestamp()
    where id=review_row.job_run_id and status in('pending','processing');
  update app.strategy_feedback_reviews set status='failed',
    error_code='workflow_retries_exhausted',claim_token=null,claim_expires_at=null
    where id=review_row.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','finalized');
end
$function$;

create function private.accept_strategy_feedback_review(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_review_id uuid,
  p_base_strategy_version_id uuid,p_completion_revision_id uuid,p_counts_checksum text,
  p_strategy_root_lock_version bigint,p_proposal_checksum text,p_member_reason text,
  p_warning_acknowledged boolean,p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  member_row app.members%rowtype; role_row app.roles%rowtype;
  company_row app.companies%rowtype; review_row app.strategy_feedback_reviews%rowtype;
  strategy_row app.strategies%rowtype; base_version app.strategy_versions%rowtype;
  base_criteria jsonb; new_filters jsonb; new_criteria jsonb;
  changed_blocks jsonb:='[]'::jsonb; normalized_reason text;
  new_version_id uuid:=pg_catalog.gen_random_uuid(); feedback_id uuid:=pg_catalog.gen_random_uuid();
  new_version_number integer; content_checksum_value text; grounding_value jsonb;
  grounding_checksum_value text; firm_changed boolean;
  proposed_after_state jsonb;
begin
  normalized_reason:=private.normalize_strategy_reason(p_member_reason);
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or p_review_id is null or p_base_strategy_version_id is null
    or p_completion_revision_id is null or p_counts_checksum!~'^[0-9a-f]{64}$'
    or p_strategy_root_lock_version is null or p_strategy_root_lock_version<0
    or p_proposal_checksum!~'^[0-9a-f]{64}$' or normalized_reason is null
    or p_warning_acknowledged is null
    or normalized_reason<>p_member_reason
    or p_idempotency_key is null or p_correlation_id is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into member_row from app.members row_value where row_value.id=p_actor_member_id
    and row_value.auth_user_id=p_actor_auth_user_id and row_value.status='active' for share;
  if member_row.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into role_row from app.roles row_value where row_value.id=p_role_id for update;
  if role_row.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_row from app.companies row_value where row_value.id=role_row.company_id for update;
  select * into strategy_row from app.strategies row_value where row_value.role_id=p_role_id for update;
  select * into review_row from app.strategy_feedback_reviews row_value
    where row_value.id=p_review_id and row_value.role_id=p_role_id for update;
  if review_row.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  if review_row.status='accepted' and review_row.acted_by_member_id=p_actor_member_id
    and review_row.action_idempotency_key=p_idempotency_key
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
    'reviewId',review_row.id,'strategyVersionId',review_row.result_strategy_version_id); end if;
  if review_row.status<>'pending' or review_row.proposal_checksum<>p_proposal_checksum
    or review_row.base_strategy_version_id<>p_base_strategy_version_id
    or review_row.completion_revision_id<>p_completion_revision_id
    or review_row.counts_checksum<>p_counts_checksum
    or review_row.base_strategy_lock_version<>p_strategy_root_lock_version
    or not private.strategy_feedback_review_basis_is_current(review_row.id)
  then
    if review_row.status='pending' then update app.strategy_feedback_reviews set status='stale',
      basis_invalidated_at=coalesce(basis_invalidated_at,pg_catalog.transaction_timestamp()),
      basis_invalidation_reason=coalesce(basis_invalidation_reason,'strategy_changed')
      where id=review_row.id; end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into base_version from app.strategy_versions where id=review_row.base_strategy_version_id;
  base_criteria:=private.strategy_criteria_json_from_rows(base_version.id);
  proposed_after_state:=review_row.proposal_json->'afterState';
  if review_row.outcome='no_change' then
    update app.strategy_feedback_reviews set status='accepted',acted_by_member_id=member_row.id,
      acted_at=pg_catalog.transaction_timestamp(),member_reason=normalized_reason,
      action_idempotency_key=p_idempotency_key where id=review_row.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','accepted',
      'reviewId',review_row.id);
  end if;
  new_filters:=proposed_after_state->'filters'; new_criteria:=proposed_after_state->'criteria';
  if not private.strategy_supported_content_is_valid(new_filters,new_criteria,2,1,
      'crust-person-search-2025-11-01.strategy-filters-v2')
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  firm_changed:=base_version.filters_json->'hardConstraints'
    is distinct from new_filters->'hardConstraints';
  if firm_changed and (not p_warning_acknowledged or not exists(select 1
    from pg_catalog.jsonb_array_elements(review_row.warnings_json) warning(value)
    where warning.value->>'code'='firm_constraint_changed'
      and warning.value->'requiresAcknowledgement'='true'::jsonb))
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
  if base_version.filters_json is distinct from new_filters
    then changed_blocks:=changed_blocks||'"filters"'::jsonb; end if;
  if base_criteria is distinct from new_criteria
    then changed_blocks:=changed_blocks||'"criteria"'::jsonb; end if;
  if changed_blocks='[]'::jsonb
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
  content_checksum_value:=private.strategy_content_checksum(new_filters,new_criteria);
  grounding_value:=private.strategy_direct_grounding_json(
    base_version.id,new_filters,new_criteria,normalized_reason
  );
  grounding_checksum_value:=private.strategy_grounding_checksum(grounding_value);
  select coalesce(max(version_number),0)+1 into new_version_number
    from app.strategy_versions where strategy_id=strategy_row.id;
  update app.strategy_feedback_reviews set status='accepted',
    result_strategy_version_id=new_version_id,generated_feedback_event_id=feedback_id,
    acted_by_member_id=member_row.id,acted_at=pg_catalog.transaction_timestamp(),
    member_reason=normalized_reason,action_idempotency_key=p_idempotency_key
    where id=review_row.id;
  insert into app.strategy_versions(
    id,strategy_id,version_number,parent_version_id,source,role_brain_version_id,
    company_brain_version_id,filters_json,filters_display_text,criteria_display_text,
    generation_prompt,change_reason,readable_diff_json,ai_run_id,created_by_member_id,
    schema_version,filters_schema_version,criteria_schema_version,mapping_contract_id,
    role_id,company_id,role_brain_id,company_brain_id,content_checksum,
    grounding_checksum,creation_channel,initiated_by_member_id
  ) values(
    new_version_id,strategy_row.id,new_version_number,base_version.id,'feedback_adjusted',
    base_version.role_brain_version_id,base_version.company_brain_version_id,new_filters,
    private.render_strategy_filters_v1(new_filters),private.render_strategy_criteria_v1(new_criteria),
    null,normalized_reason,pg_catalog.jsonb_build_object('schemaVersion',2,
      'creationChannel','feedback_confirmed','changedBlocks',changed_blocks,
      'strategyFeedbackReviewId',review_row.id,
      'sourceFeedbackEventIds',review_row.proposal_json->'sourceFeedbackEventIds'),
    review_row.ai_run_id,member_row.id,2,2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2',p_role_id,company_row.id,
    base_version.role_brain_id,base_version.company_brain_id,content_checksum_value,
    grounding_checksum_value,'feedback_confirmed',member_row.id
  );
  insert into app.strategy_criteria(
    strategy_version_id,criterion_key,label,description,effect,weight_label,weight,
    ordinal,source_role_brain_item_key,hard_constraint_filter_ids
  ) select new_version_id,item.value->>'id',item.value->>'label',item.value->>'description',
    item.value->>'effect',item.value->>'weightLabel',
    case when item.value->'magnitude'='null'::jsonb then null
      else(item.value->>'magnitude')::numeric end,
    (item.value->>'ordinal')::integer,null,array(select value
      from pg_catalog.jsonb_array_elements_text(item.value->'hardConstraintFilterIds') entry(value)
      order by value collate "C")
    from pg_catalog.jsonb_array_elements(new_criteria->'items') item(value);
  with old_items as(
    select 'filter'::text block_kind,leaf.item_key,leaf.item_value
      from private.strategy_filter_leaf_map(base_version.filters_json) leaf
    union all select 'criterion',item.value->>'id',item.value
      from pg_catalog.jsonb_array_elements(base_criteria->'items') item(value)
  ),new_items as(
    select 'filter'::text block_kind,leaf.item_key,leaf.item_value
      from private.strategy_filter_leaf_map(new_filters) leaf
    union all select 'criterion',item.value->>'id',item.value
      from pg_catalog.jsonb_array_elements(new_criteria->'items') item(value)
  ) insert into app.strategy_content_sources(
    strategy_version_id,block_kind,item_key,source_ordinal,source_kind,
    role_brain_version_id,role_brain_item_id,company_brain_version_id,
    company_brain_item_id,member_message_id,content_checksum
  ) select new_version_id,new_item.block_kind,new_item.item_key,source.source_ordinal,
      source.source_kind,source.role_brain_version_id,source.role_brain_item_id,
      source.company_brain_version_id,source.company_brain_item_id,source.member_message_id,source.content_checksum
    from new_items new_item join old_items old_item using(block_kind,item_key)
    join app.strategy_content_sources source on source.strategy_version_id=base_version.id
      and source.block_kind=new_item.block_kind and source.item_key=new_item.item_key
    where old_item.item_value=new_item.item_value
    union all select new_version_id,new_item.block_kind,new_item.item_key,0,'human_reason',
      null,null,null,null,null,private.strategy_sha256(normalized_reason)
    from new_items new_item left join old_items old_item using(block_kind,item_key)
    where old_item.item_key is null or old_item.item_value is distinct from new_item.item_value;
  insert into app.feedback_events(
    id,company_id,role_id,candidacy_id,submission_id,strategy_version_id,kind,
    reason_code,reason_text,structured_feedback_json,actor_kind,actor_member_id,
    actor_person_id,external_actor_id,actor_provider_connection_id,occurred_at,
    source_type,source_id,strategy_edit_schema_version
  ) values(
    feedback_id,company_row.id,p_role_id,null,null,new_version_id,'strategy_edit',null,
    normalized_reason,pg_catalog.jsonb_build_object('schemaVersion',2,
      'creationChannel','feedback_confirmed','changedBlocks',changed_blocks,
      'baseStrategyVersionId',base_version.id,'strategyVersionId',new_version_id,
      'strategyFeedbackReviewId',review_row.id,
      'sourceFeedbackEventIds',review_row.proposal_json->'sourceFeedbackEventIds'),
    'member',member_row.id,null,null,null,pg_catalog.transaction_timestamp(),
    'strategy_feedback_confirmation',review_row.id,2
  );
  update app.strategies set current_version_id=new_version_id,lock_version=lock_version+1,
    updated_at=pg_catalog.transaction_timestamp() where id=strategy_row.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','accepted',
    'reviewId',review_row.id,'strategyVersionId',new_version_id);
end
$function$;

create function private.reject_strategy_feedback_review(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_review_id uuid,
  p_proposal_checksum text,p_member_reason text,p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare member_row app.members%rowtype; review_row app.strategy_feedback_reviews%rowtype;
begin
  if private.normalize_strategy_reason(p_member_reason) is distinct from p_member_reason
    or p_proposal_checksum!~'^[0-9a-f]{64}$' or p_idempotency_key is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into member_row from app.members row_value where row_value.id=p_actor_member_id
    and row_value.auth_user_id=p_actor_auth_user_id and row_value.status='active' for share;
  if member_row.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into review_row from app.strategy_feedback_reviews row_value
    where row_value.id=p_review_id and row_value.role_id=p_role_id for update;
  if review_row.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  if review_row.status='rejected' and review_row.action_idempotency_key=p_idempotency_key
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed','reviewId',review_row.id); end if;
  if review_row.status<>'pending' or review_row.proposal_checksum<>p_proposal_checksum
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
  update app.strategy_feedback_reviews set status='rejected',acted_by_member_id=member_row.id,
    acted_at=pg_catalog.transaction_timestamp(),member_reason=p_member_reason,
    action_idempotency_key=p_idempotency_key where id=review_row.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','rejected','reviewId',review_row.id);
end
$function$;

create function private.load_strategy_feedback_review_workspace(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $function$
declare member_row app.members%rowtype; role_row app.roles%rowtype;
  review_values jsonb; latest_crust app.sourcing_runs%rowtype;
  strategy_row app.strategies%rowtype;
  latest_completion app.sourcing_run_completion_revisions%rowtype;
  reason_value text;
begin
  select * into member_row from app.members row_value where row_value.id=p_actor_member_id
    and row_value.auth_user_id=p_actor_auth_user_id and row_value.status='active';
  if member_row.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into role_row from app.roles row_value where row_value.id=p_role_id;
  if role_row.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into latest_crust from app.sourcing_runs row_value where row_value.role_id=p_role_id
    and row_value.source='crust_search' order by row_value.run_number desc limit 1;
  select * into strategy_row from app.strategies row_value where row_value.role_id=p_role_id;
  if latest_crust.id is not null then
    select * into latest_completion from app.sourcing_run_completion_revisions row_value
      where row_value.sourcing_run_id=latest_crust.id
      order by row_value.completion_revision desc limit 1;
  end if;
  reason_value:=case
    when latest_crust.id is null then 'first_run'
    when latest_crust.status<>'completed'::app.run_status or latest_completion.id is null
      then 'awaiting_completion'
    when strategy_row.current_version_id is null
      or strategy_row.current_version_id is distinct from strategy_row.latest_approved_version_id
      then 'base_not_approved'
    when exists(select 1 from app.strategy_feedback_reviews accepted
      where accepted.role_id=p_role_id and accepted.after_sourcing_run_id=latest_crust.id
        and accepted.status='accepted') then 'accepted'
    when exists(select 1 from app.strategy_feedback_reviews stale_review
      where stale_review.role_id=p_role_id and stale_review.after_sourcing_run_id=latest_crust.id
        and stale_review.status='stale') then 'stale'
    else 'ready' end;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'reviewId',review_row.id,
    'completionRevisionId',review_row.completion_revision_id,
    'countsChecksum',review_row.counts_checksum,
    'baseStrategyVersionId',review_row.base_strategy_version_id,
    'inputCutoff',pg_catalog.to_char(review_row.feedback_cutoff_at at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'inputCount',review_row.input_count,'status',case
      when review_row.status in('generating','pending')
        and not private.strategy_feedback_review_basis_is_current(review_row.id)
      then 'stale' else review_row.status end,
    'outcome',case when review_row.outcome='strategy_changed' then 'changed' else 'no_change' end,
    'reviewChecksum',coalesce(review_row.proposal_checksum,pg_catalog.repeat('0',64)),
    'failureCode',review_row.error_code,
    'warnings',review_row.warnings_json,
    'diffLines',(
      case when coalesce(review_row.proposal_json->'changedBlocks','[]'::jsonb) ? 'filters'
        then pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'path','Filters','kind','changed',
          'before',private.render_strategy_filters_v1(base_version.filters_json),
          'after',private.render_strategy_filters_v1(review_row.proposal_json#>'{afterState,filters}'),
          'sourceFeedbackEventIds',coalesce(review_row.proposal_json->'sourceFeedbackEventIds','[]'::jsonb)
        )) else '[]'::jsonb end
      || case when coalesce(review_row.proposal_json->'changedBlocks','[]'::jsonb) ? 'criteria'
        then pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'path','Criteria','kind','changed',
          'before',private.render_strategy_criteria_v1(private.strategy_criteria_json_from_rows(base_version.id)),
          'after',private.render_strategy_criteria_v1(review_row.proposal_json#>'{afterState,criteria}'),
          'sourceFeedbackEventIds',coalesce(review_row.proposal_json->'sourceFeedbackEventIds','[]'::jsonb)
        )) else '[]'::jsonb end
    ),
    'createdAt',pg_catalog.to_char(review_row.created_at at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'sourceInputs',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'feedbackEventId',feedback.id,'kind',feedback.kind,
      'label',case feedback.kind
        when 'cpl_rejection'::app.feedback_kind then 'CPL rejection'
        when 'client_pass'::app.feedback_kind then 'Client pass'
        else 'Strategy edit' end,
      'reason',coalesce(nullif(feedback.reason_text,''),nullif(feedback.reason_code,''),
        'Structured feedback'),'sourceHref',null
    ) order by input_row.ordinal),'[]'::jsonb)
      from app.strategy_feedback_review_inputs input_row
      join app.feedback_events feedback on feedback.id=input_row.feedback_event_id
      where input_row.strategy_feedback_review_id=review_row.id)
  ) order by review_row.created_at desc,review_row.id desc),'[]'::jsonb)
  into review_values from(select * from app.strategy_feedback_reviews row_value
    where row_value.role_id=p_role_id order by row_value.created_at desc,row_value.id desc limit 20
  ) review_row join app.strategy_versions base_version
    on base_version.id=review_row.base_strategy_version_id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready','workspace',
    pg_catalog.jsonb_build_object('schemaVersion',1,
      'currentStrategyVersionId',strategy_row.current_version_id,
      'strategyRootLockVersion',strategy_row.lock_version,
      'reason',reason_value,
      'latestCompletion',case when latest_completion.id is null then null
        else pg_catalog.jsonb_build_object('completionRevisionId',latest_completion.id,
          'countsChecksum',latest_completion.counts_checksum,
          'sourcingRunId',latest_completion.sourcing_run_id) end,
      'reviews',review_values));
end
$function$;

create function private.invalidate_strategy_feedback_reviews_on_feedback()
returns trigger
language plpgsql
set search_path=''
as $function$
begin
  if private.strategy_feedback_event_is_eligible(new) then
    update app.strategy_feedback_reviews review_row set status='stale',
      basis_invalidated_at=coalesce(review_row.basis_invalidated_at,pg_catalog.transaction_timestamp()),
      basis_invalidation_reason=coalesce(review_row.basis_invalidation_reason,'feedback_added'),
      claim_token=null,claim_expires_at=null
    where review_row.role_id=new.role_id
      and review_row.status in('generating','pending','accepted')
      and review_row.generated_feedback_event_id is distinct from new.id
      and not exists(select 1 from app.strategy_feedback_review_inputs input_row
        where input_row.strategy_feedback_review_id=review_row.id
          and input_row.feedback_event_id=new.id);
  end if;
  return new;
end
$function$;

create trigger strategy_feedback_reviews_invalidate_on_feedback
after insert on app.feedback_events for each row
execute function private.invalidate_strategy_feedback_reviews_on_feedback();

create function private.invalidate_strategy_feedback_reviews_on_completion()
returns trigger
language plpgsql
set search_path=''
as $function$
begin
  update app.strategy_feedback_reviews review_row set status='stale',
    basis_invalidated_at=coalesce(review_row.basis_invalidated_at,pg_catalog.transaction_timestamp()),
    basis_invalidation_reason=coalesce(review_row.basis_invalidation_reason,'completion_changed'),
    claim_token=null,claim_expires_at=null
  where review_row.after_sourcing_run_id=new.sourcing_run_id
    and review_row.status in('generating','pending','accepted')
    and review_row.completion_revision_id is distinct from new.id
    and review_row.completion_revision<new.completion_revision;
  return new;
end
$function$;

create trigger strategy_feedback_reviews_invalidate_on_completion
after insert on app.sourcing_run_completion_revisions for each row
execute function private.invalidate_strategy_feedback_reviews_on_completion();

create function private.validate_repeat_sourcing_run_feedback_review()
returns trigger
language plpgsql
set search_path=''
as $function$
declare prior_run app.sourcing_runs%rowtype; review_row app.strategy_feedback_reviews%rowtype;
  completion app.sourcing_run_completion_revisions%rowtype;
begin
  if new.source<>'crust_search'::app.run_source then return new; end if;
  select * into prior_run from app.sourcing_runs row_value
    where row_value.role_id=new.role_id and row_value.source='crust_search'
    order by row_value.run_number desc limit 1;
  if prior_run.id is null then
    if new.strategy_feedback_review_id is not null
      then raise exception using errcode='23514',message='feedback_review_mismatch'; end if;
    return new;
  end if;
  select * into review_row from app.strategy_feedback_reviews row_value
    where row_value.id=new.strategy_feedback_review_id for update;
  select * into completion from app.sourcing_run_completion_revisions row_value
    where row_value.id=review_row.completion_revision_id;
  if review_row.id is null or review_row.status<>'accepted'
    or completion.id is null or review_row.completion_revision is null
    or review_row.counts_checksum is null or review_row.basis_invalidated_at is not null
    or review_row.role_id<>new.role_id
    or review_row.after_sourcing_run_id<>prior_run.id
    or completion.sourcing_run_id<>prior_run.id
    or completion.terminal_status<>'completed'::app.run_status
    or completion.completion_revision<>review_row.completion_revision
    or completion.completion_revision<>prior_run.completion_revision
    or completion.counts_checksum<>review_row.counts_checksum
    or((review_row.outcome='no_change'
        and review_row.base_strategy_version_id is distinct from new.strategy_version_id)
      or(review_row.outcome='strategy_changed'
        and review_row.result_strategy_version_id is distinct from new.strategy_version_id))
    or exists(select 1 from app.feedback_events feedback
      where feedback.role_id=new.role_id
        and private.strategy_feedback_event_is_eligible(feedback)
        and feedback.id is distinct from review_row.generated_feedback_event_id
        and feedback.recorded_at>review_row.feedback_cutoff_at)
  then raise exception using errcode='23514',message='feedback_review_required'; end if;
  return new;
end
$function$;

create trigger sourcing_runs_repeat_feedback_review_check
before insert on app.sourcing_runs for each row
execute function private.validate_repeat_sourcing_run_feedback_review();

create or replace function private.sourcing_feedback_readiness(
  p_role_id uuid,p_strategy_version_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $function$
declare prior_run app.sourcing_runs%rowtype; review_row app.strategy_feedback_reviews%rowtype;
begin
  select * into prior_run from app.sourcing_runs row_value
    where row_value.role_id=p_role_id and row_value.source='crust_search'
    order by row_value.run_number desc limit 1;
  if prior_run.id is null then return pg_catalog.jsonb_build_object('outcome','first_crust_run'); end if;
  select * into review_row from app.strategy_feedback_reviews row_value
    where row_value.role_id=p_role_id and row_value.after_sourcing_run_id=prior_run.id
      and row_value.status='accepted'
    order by row_value.acted_at desc nulls last,row_value.id desc limit 1;
  if prior_run.status<>'completed' or review_row.id is null
  then return pg_catalog.jsonb_build_object('outcome','required'); end if;
  if review_row.basis_invalidated_at is not null
    or((review_row.outcome='no_change'
        and review_row.base_strategy_version_id<>p_strategy_version_id)
      or(review_row.outcome='strategy_changed'
        and review_row.result_strategy_version_id<>p_strategy_version_id))
  then return pg_catalog.jsonb_build_object('outcome','stale'); end if;
  return pg_catalog.jsonb_build_object('outcome','accepted',
    'strategyFeedbackReviewId',review_row.id);
end
$function$;

-- Feedback-confirmed versions have exact review/AI/Feedback Event provenance.
alter function private.validate_strategy_v2_version(uuid)
  rename to validate_strategy_v2_version_pre_feedback_review;
create function private.validate_strategy_v2_version(p_strategy_version_id uuid)
returns void
language plpgsql
stable
set search_path=''
as $function$
declare version_row app.strategy_versions%rowtype;
begin
  if p_strategy_version_id is null then return; end if;
  select * into version_row from app.strategy_versions where id=p_strategy_version_id;
  if version_row.id is null then return; end if;
  if version_row.creation_channel is distinct from 'feedback_confirmed' then
    perform private.validate_strategy_v2_version_pre_feedback_review(p_strategy_version_id);
    return;
  end if;
  if version_row.source<>'feedback_adjusted'::app.strategy_version_source
    or version_row.created_by_member_id is null or version_row.ai_run_id is null
    or not private.strategy_supported_content_is_valid(version_row.filters_json,
      private.strategy_criteria_json_from_rows(version_row.id),
      version_row.filters_schema_version,version_row.criteria_schema_version,
      version_row.mapping_contract_id)
    or private.strategy_content_checksum(version_row.filters_json,
      private.strategy_criteria_json_from_rows(version_row.id))<>version_row.content_checksum
    or not exists(select 1 from app.strategy_feedback_reviews review_row
      where review_row.result_strategy_version_id=version_row.id
        and review_row.generated_feedback_event_id is not null
        and review_row.ai_run_id=version_row.ai_run_id
        and review_row.status in('accepted','stale')
        and review_row.acted_by_member_id=version_row.created_by_member_id
        and review_row.acted_at is not null)
  then raise exception using errcode='23514',
    message='Invalid feedback-confirmed Strategy provenance.'; end if;
end
$function$;

alter table app.strategy_feedback_reviews enable row level security;
alter table app.strategy_feedback_review_inputs enable row level security;
revoke all on app.strategy_feedback_reviews,app.strategy_feedback_review_inputs
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant select on app.strategy_feedback_reviews,app.strategy_feedback_review_inputs
  to provena_backup;
grant execute on function private.request_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid) to provena_web;
grant execute on function private.accept_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,uuid,text,bigint,text,text,boolean,uuid,uuid) to provena_web;
grant execute on function private.reject_strategy_feedback_review(uuid,uuid,uuid,uuid,text,text,uuid,uuid) to provena_web;
grant execute on function private.load_strategy_feedback_review_workspace(uuid,uuid,uuid) to provena_web;
grant execute on function private.claim_strategy_feedback_review(uuid,uuid,text,uuid,integer,uuid) to provena_worker;
grant execute on function private.settle_strategy_feedback_review(uuid,integer,uuid,jsonb,text,integer,integer,bigint,uuid) to provena_worker;
grant execute on function private.dead_letter_strategy_feedback_review(uuid,uuid,text,uuid) to provena_worker;

comment on function private.request_strategy_feedback_review(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid) is
  'A5-13 protected request: pins the latest completed Crust run, exact approved Strategy/Brains and deterministic latest fifty eligible Feedback Events.';
comment on function private.validate_repeat_sourcing_run_feedback_review() is
  'A5-13 start-time gate: repeat Crust runs require one exact accepted current review; only its own generated Feedback Event is exempt.';

reset search_path;
reset role;

commit;
