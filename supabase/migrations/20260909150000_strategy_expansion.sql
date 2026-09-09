-- A5-12: explicit, completion-pinned expansion proposals for thin Crust runs.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260909150000','20260908022000',null);

alter table app.strategy_expansion_proposals
  alter column ai_run_id drop not null,
  add column completion_revision_id uuid,
  add column completion_revision bigint,
  add column counts_checksum text,
  add column base_strategy_lock_version bigint,
  add column role_brain_version_id uuid,
  add column company_brain_version_id uuid,
  add column prompt_version_id uuid,
  add column policy_version integer not null default 1,
  add column qualified_count integer,
  add column median_evidence_coverage numeric(8,4),
  add column outcome text not null default 'pending_generation',
  add column proposal_checksum text,
  add column warnings_json jsonb not null default '[]'::jsonb,
  add column requested_by_member_id uuid,
  add column request_idempotency_key uuid,
  add column correlation_id uuid,
  add column generation integer not null default 1,
  add column workflow_run_id text,
  add column claim_token uuid,
  add column claim_expires_at timestamptz,
  add column member_reason text,
  add column action_idempotency_key uuid;

alter table app.strategy_expansion_proposals
  drop constraint strategy_expansion_proposals_status_check,
  drop constraint strategy_expansion_proposals_action_check,
  drop constraint strategy_expansion_proposals_result_check,
  add constraint strategy_expansion_proposals_status_check check (
    status in (
      'generating','pending','confirmed','edited','rejected','stale',
      'no_change','failed','evidence_limited'
    )
  ),
  add constraint strategy_expansion_proposals_action_check check (
    (status in ('generating','pending','stale','failed','evidence_limited','no_change')
      and acted_by_member_id is null and acted_at is null)
    or (status in ('confirmed','edited','rejected','no_change')
      and acted_by_member_id is not null and acted_at is not null
      and member_reason is not null and action_idempotency_key is not null)
  ),
  add constraint strategy_expansion_proposals_result_check check (
    (status in ('confirmed','edited') and result_strategy_version_id is not null)
    or (status not in ('confirmed','edited') and result_strategy_version_id is null)
  ),
  add constraint strategy_expansion_proposals_pin_check check (
    completion_revision is null or (
      completion_revision > 0
      and counts_checksum ~ '^[0-9a-f]{64}$'
      and base_strategy_lock_version >= 0
      and role_brain_version_id is not null
      and company_brain_version_id is not null
      and qualified_count >= 0 and qualified_count < 20
      and (median_evidence_coverage is null
        or median_evidence_coverage between 0 and 1)
      and policy_version = 1 and generation between 1 and 2
      and requested_by_member_id is not null
      and request_idempotency_key is not null
      and correlation_id is not null
    )
  ),
  add constraint strategy_expansion_proposals_outcome_check check (
    outcome in (
      'pending_generation','evidence_limited','proposed_change','no_change',
      'generation_failed'
    )
  ),
  add constraint strategy_expansion_proposals_proposal_check check (
    (outcome in ('proposed_change','no_change')
      and proposal_checksum ~ '^[0-9a-f]{64}$')
    or (outcome not in ('proposed_change','no_change')
      and proposal_checksum is null)
  ),
  add constraint strategy_expansion_proposals_claim_check check (
    (claim_token is null and claim_expires_at is null)
    or (claim_token is not null and claim_expires_at is not null
      and workflow_run_id is not null)
  ),
  add constraint strategy_expansion_proposals_completion_fkey
    foreign key(completion_revision_id)
    references app.sourcing_run_completion_revisions(id) on delete restrict,
  add constraint strategy_expansion_proposals_prompt_fkey
    foreign key(prompt_version_id)
    references app.ai_prompt_versions(id) on delete restrict,
  add constraint strategy_expansion_proposals_role_brain_version_fkey
    foreign key(role_brain_version_id)
    references app.role_brain_versions(id) on delete restrict,
  add constraint strategy_expansion_proposals_company_brain_version_fkey
    foreign key(company_brain_version_id)
    references app.company_brain_versions(id) on delete restrict,
  add constraint strategy_expansion_proposals_requester_fkey
    foreign key(requested_by_member_id)
    references app.members(id) on delete restrict;

-- A5-09 intentionally stored expansion as unavailable. A5-12 activates that
-- immutable projection from settled aggregate counts; it never re-reads people.
alter table app.sourcing_run_completion_revisions
  drop constraint sourcing_run_completion_revisions_values_check,
  add constraint sourcing_run_completion_revisions_values_check check(
    completion_revision>0 and run_generation>0
      and terminal_status in ('completed','failed','cancelled')
      and returned_count>=0 and result_count>=0 and quarantined_count>=0
      and net_new_count>=0 and eligible_count>=0
      and newly_surfaced_count>=0 and excluded_duplicate_count>=0
      and excluded_identity_conflict_count>=0
      and excluded_recent_contact_count>=0
      and excluded_suppressed_count>=0
      and historically_qualified_count>=0
      and scoring_pending_count>=0 and scoring_processing_count>=0
      and scoring_succeeded_count>=0
      and scoring_failed_count>=0 and scoring_dead_lettered_count>=0
      and scoring_cancelled_count>=0
      and tier_1_count>=0 and tier_2_count>=0 and tier_3_count>=0
      and limited_evidence_count>=0 and manual_review_count>=0
      and scoring_succeeded_count=tier_1_count+tier_2_count+tier_3_count
      and historically_qualified_count=tier_1_count+tier_2_count
      and (median_evidence_coverage is null
        or median_evidence_coverage between 0 and 1)
      and counts_checksum~'^[0-9a-f]{64}$'
      and (
        (expansion_trigger_status='eligible'
          and expansion_unavailable_reason='ready')
        or (expansion_trigger_status='evidence_limited'
          and expansion_unavailable_reason in(
            'coverage_below_minimum','no_eligible_signal'))
        or (expansion_trigger_status='not_eligible'
          and expansion_unavailable_reason in(
            'enough_qualified_candidates','import_run'))
        or (expansion_trigger_status='unavailable'
          and expansion_unavailable_reason in(
            'worker_not_implemented','run_not_successful','scoring_incomplete',
            'no_eligible_signal'))
      )
  );

create function private.set_strategy_expansion_completion_trigger()
returns trigger
language plpgsql
set search_path=''
as $function$
declare source_value app.run_source;
begin
  select source into source_value from app.sourcing_runs where id=new.sourcing_run_id;
  if source_value is distinct from 'crust_search'::app.run_source then
    new.expansion_trigger_status:='not_eligible';
    new.expansion_unavailable_reason:='import_run';
  elsif new.terminal_status<>'completed'::app.run_status then
    new.expansion_trigger_status:='unavailable';
    new.expansion_unavailable_reason:='run_not_successful';
  elsif new.scoring_pending_count>0 or new.scoring_processing_count>0 then
    new.expansion_trigger_status:='unavailable';
    new.expansion_unavailable_reason:='scoring_incomplete';
  elsif new.historically_qualified_count>=20 then
    new.expansion_trigger_status:='not_eligible';
    new.expansion_unavailable_reason:='enough_qualified_candidates';
  elsif new.eligible_count=0 or new.median_evidence_coverage is null then
    new.expansion_trigger_status:='evidence_limited';
    new.expansion_unavailable_reason:='no_eligible_signal';
  elsif new.median_evidence_coverage<0.5 then
    new.expansion_trigger_status:='evidence_limited';
    new.expansion_unavailable_reason:='coverage_below_minimum';
  else
    new.expansion_trigger_status:='eligible';
    new.expansion_unavailable_reason:='ready';
  end if;
  return new;
end
$function$;

alter table app.sourcing_run_completion_revisions
  disable trigger sourcing_run_completion_revisions_immutable;
update app.sourcing_run_completion_revisions completion
set (expansion_trigger_status,expansion_unavailable_reason)=(
  select case
    when run_row.source<>'crust_search'::app.run_source then 'not_eligible'
    when completion.terminal_status<>'completed'::app.run_status then 'unavailable'
    when completion.scoring_pending_count>0 or completion.scoring_processing_count>0 then 'unavailable'
    when completion.historically_qualified_count>=20 then 'not_eligible'
    when completion.eligible_count=0 or completion.median_evidence_coverage is null then 'evidence_limited'
    when completion.median_evidence_coverage<0.5 then 'evidence_limited'
    else 'eligible' end,
  case
    when run_row.source<>'crust_search'::app.run_source then 'import_run'
    when completion.terminal_status<>'completed'::app.run_status then 'run_not_successful'
    when completion.scoring_pending_count>0 or completion.scoring_processing_count>0 then 'scoring_incomplete'
    when completion.historically_qualified_count>=20 then 'enough_qualified_candidates'
    when completion.eligible_count=0 or completion.median_evidence_coverage is null then 'no_eligible_signal'
    when completion.median_evidence_coverage<0.5 then 'coverage_below_minimum'
    else 'ready' end
  from app.sourcing_runs run_row where run_row.id=completion.sourcing_run_id
);
alter table app.sourcing_run_completion_revisions
  enable trigger sourcing_run_completion_revisions_immutable;
create trigger sourcing_run_completion_expansion_trigger
before insert on app.sourcing_run_completion_revisions
for each row execute function private.set_strategy_expansion_completion_trigger();

create unique index strategy_expansion_proposals_exact_request_key
on app.strategy_expansion_proposals(
  triggering_run_id,completion_revision_id,base_strategy_version_id
)
where completion_revision_id is not null;

create unique index strategy_expansion_proposals_request_idempotency_key
on app.strategy_expansion_proposals(requested_by_member_id,role_id,request_idempotency_key)
where request_idempotency_key is not null;

create unique index strategy_expansion_proposals_action_idempotency_key
on app.strategy_expansion_proposals(acted_by_member_id,role_id,action_idempotency_key)
where action_idempotency_key is not null;

-- Seeded inactive. Hosted execution remains unavailable until the release gate
-- and this exact prompt version are explicitly activated.
insert into app.ai_prompt_versions(
  id,capability,version_number,provider,model_default,prompt_template,
  output_schema_json,schema_hash,created_at,activated_at,retired_at
) values (
  'a5120000-0000-4000-8000-000000000001','strategy_expansion',1,'openai',
  'gpt-5-mini',
  'Using only the exact Strategy, approved Brain facts, and aggregate completion counts supplied, propose a complete safe Strategy after-state. Never change suppression, identity, dedupe, contact, or outreach policy. Name each changed Filters or Criteria block, cite supplied source keys, and warn explicitly when a firm constraint changes. If no safe change exists, return the unchanged complete after-state.',
  '{"type":"object","additionalProperties":false,"required":["schemaVersion","afterState","changedBlocks","reason","sourceReferences","warnings"]}'::jsonb,
  private.strategy_sha256('strategy-expansion-v1-complete-after-state'),
  pg_catalog.transaction_timestamp(),null,null
) on conflict(id) do nothing;

alter table app.strategy_versions
  drop constraint strategy_versions_v2_shape_check,
  add constraint strategy_versions_v2_shape_check check (
    schema_version = 1 or (
      private.strategy_contract_pair_is_supported(
        filters_schema_version,mapping_contract_id
      )
      and criteria_schema_version = 1
      and role_id is not null and company_id is not null
      and role_brain_id is not null and company_brain_id is not null
      and company_brain_version_id is not null
      and content_checksum ~ '^[0-9a-f]{64}$'
      and grounding_checksum ~ '^[0-9a-f]{64}$'
      and creation_channel in (
        'brain_generation','direct_edit','agent_confirmed',
        'compatibility_review','expansion_confirmed'
      )
      and initiated_by_member_id is not null and generation_prompt is null
      and (
        (creation_channel='brain_generation'
          and source='brain_generated'::app.strategy_version_source
          and ai_run_id is not null and created_by_member_id is null
          and change_reason is null)
        or (creation_channel in ('direct_edit','agent_confirmed','compatibility_review')
          and source='human_edit'::app.strategy_version_source
          and created_by_member_id is not null and change_reason is not null)
        or (creation_channel='expansion_confirmed'
          and source='expansion'::app.strategy_version_source
          and ai_run_id is not null and created_by_member_id is not null
          and change_reason is not null)
      )
    )
  );

alter table app.feedback_events
  drop constraint feedback_events_strategy_edit_v1_shape_check,
  add constraint feedback_events_strategy_edit_v1_shape_check check (
    strategy_edit_schema_version is null or (
      candidacy_id is null and submission_id is null
      and strategy_version_id is not null and reason_code is null
      and reason_text=private.normalize_strategy_reason(reason_text)
      and actor_kind='member'::app.actor_kind and actor_member_id is not null
      and actor_person_id is null and external_actor_id is null
      and actor_provider_connection_id is null
      and source_type in (
        'strategy_direct_edit','strategy_agent_confirmation',
        'strategy_compatibility_review','strategy_expansion_confirmation'
      )
      and pg_catalog.jsonb_typeof(structured_feedback_json)='object'
    )
  );

create function private.strategy_expansion_output_is_valid(
  p_base_filters jsonb,p_base_criteria jsonb,p_role_brain_version_id uuid,
  p_company_brain_version_id uuid,p_aggregates jsonb,p_output jsonb
)
returns boolean
language plpgsql
stable
set search_path=''
as $function$
declare
  after_state jsonb;
  expected_blocks jsonb := '[]'::jsonb;
  hard_changed boolean;
begin
  if not private.strategy_json_has_exact_keys(
    p_output,array['schemaVersion','afterState','changedBlocks','reason','sourceReferences','warnings']::text[]
  ) or p_output->'schemaVersion'<>'1'::jsonb
    or pg_catalog.jsonb_typeof(p_output->'afterState')<>'object'
    or pg_catalog.jsonb_typeof(p_output->'changedBlocks')<>'array'
    or pg_catalog.jsonb_typeof(p_output->'sourceReferences')<>'array'
    or pg_catalog.jsonb_array_length(p_output->'sourceReferences') not between 1 and 20
    or pg_catalog.jsonb_typeof(p_output->'warnings')<>'array'
    or pg_catalog.jsonb_array_length(p_output->'warnings')>10
    or pg_catalog.jsonb_typeof(p_aggregates)<>'object'
    or private.normalize_strategy_reason(p_output->>'reason') is distinct from p_output->>'reason'
  then return false; end if;
  after_state:=p_output->'afterState';
  if not private.strategy_supported_content_is_valid(
    after_state->'filters',after_state->'criteria',2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2'
  ) then return false; end if;
  if p_base_filters is distinct from after_state->'filters' then
    expected_blocks:=expected_blocks||'"filters"'::jsonb;
  end if;
  if p_base_criteria is distinct from after_state->'criteria' then
    expected_blocks:=expected_blocks||'"criteria"'::jsonb;
  end if;
  if p_output->'changedBlocks' is distinct from expected_blocks then return false; end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_output->'sourceReferences') item(value)
    where not private.strategy_json_has_exact_keys(item.value,array['sourceKey','sourceKind']::text[])
      or item.value->>'sourceKind' not in ('aggregate','company_brain','role_brain','strategy')
      or private.normalize_strategy_reason(item.value->>'sourceKey') is null
      or (item.value->>'sourceKind'='aggregate'
        and not p_aggregates ? (item.value->>'sourceKey'))
      or (item.value->>'sourceKind'='role_brain' and not exists(
        select 1 from app.role_brain_items source_item
        where source_item.role_brain_version_id=p_role_brain_version_id
          and source_item.stable_key=item.value->>'sourceKey'))
      or (item.value->>'sourceKind'='company_brain' and not exists(
        select 1 from app.company_brain_items source_item
        where source_item.company_brain_version_id=p_company_brain_version_id
          and source_item.stable_key=item.value->>'sourceKey'))
      or (item.value->>'sourceKind'='strategy' and not (
        exists(select 1 from private.strategy_filter_leaf_map(p_base_filters) leaf
          where leaf.item_key=item.value->>'sourceKey')
        or exists(select 1 from pg_catalog.jsonb_array_elements(p_base_criteria->'items') criterion(value)
          where criterion.value->>'id'=item.value->>'sourceKey')))
  ) then return false; end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_output->'warnings') item(value)
    where not private.strategy_json_has_exact_keys(item.value,array['code','message','requiresAcknowledgement']::text[])
      or item.value->>'code' not in ('firm_constraint_changed','limited_recall_expected')
      or private.normalize_strategy_reason(item.value->>'message') is null
      or pg_catalog.jsonb_typeof(item.value->'requiresAcknowledgement')<>'boolean'
  ) then return false; end if;
  hard_changed:=p_base_filters->'hardConstraints'
    is distinct from after_state->'filters'->'hardConstraints';
  if hard_changed and not exists (
    select 1 from pg_catalog.jsonb_array_elements(p_output->'warnings') item(value)
    where item.value->>'code'='firm_constraint_changed'
      and item.value->'requiresAcknowledgement'='true'::jsonb
  ) then return false; end if;
  return true;
exception when others then return false;
end
$function$;

create function private.strategy_expansion_basis_is_current(p_proposal_id uuid)
returns boolean
language sql
stable
set search_path=''
as $function$
  select exists (
    select 1
    from app.strategy_expansion_proposals proposal
    join app.sourcing_run_completion_revisions completion
      on completion.id=proposal.completion_revision_id
    join app.sourcing_runs run_row on run_row.id=proposal.triggering_run_id
    join app.strategies strategy_row on strategy_row.role_id=proposal.role_id
    join app.strategy_versions version_row on version_row.id=proposal.base_strategy_version_id
    join app.roles role_row on role_row.id=proposal.role_id
    join app.role_brains role_brain on role_brain.role_id=proposal.role_id
    join app.company_brains company_brain on company_brain.company_id=role_row.company_id
    where proposal.id=p_proposal_id and proposal.basis_invalidated_at is null
      and run_row.source='crust_search'::app.run_source
      and completion.sourcing_run_id=run_row.id
      and completion.terminal_status='completed'::app.run_status
      and completion.counts_checksum=proposal.counts_checksum
      and completion.completion_revision=proposal.completion_revision
      and run_row.strategy_version_id=proposal.base_strategy_version_id
      and run_row.role_brain_version_id=proposal.role_brain_version_id
      and run_row.company_brain_version_id=proposal.company_brain_version_id
      and not exists (
        select 1 from app.sourcing_run_completion_revisions newer
        join app.sourcing_runs newer_run on newer_run.id=newer.sourcing_run_id
        where newer.role_id=proposal.role_id
          and row(newer.completed_at,newer.created_at,newer.id)>
            row(completion.completed_at,completion.created_at,completion.id)
      )
      and strategy_row.current_version_id=proposal.base_strategy_version_id
      and strategy_row.lock_version=proposal.base_strategy_lock_version
      and strategy_row.latest_approved_version_id=proposal.base_strategy_version_id
      and version_row.role_brain_version_id=proposal.role_brain_version_id
      and version_row.company_brain_version_id=proposal.company_brain_version_id
      and role_brain.current_version_id=proposal.role_brain_version_id
      and role_brain.latest_approved_version_id=proposal.role_brain_version_id
      and company_brain.current_version_id=proposal.company_brain_version_id
      and private.strategy_company_brain_version_is_ready(proposal.company_brain_version_id)
  )
$function$;

create function private.request_strategy_expansion(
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
  member_record app.members%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype;
  version_record app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_brain_version_record app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_brain_version_record app.company_brain_versions%rowtype;
  completion_record app.sourcing_run_completion_revisions%rowtype;
  run_record app.sourcing_runs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  existing app.strategy_expansion_proposals%rowtype;
  created_id uuid:=pg_catalog.gen_random_uuid();
  ai_id uuid:=pg_catalog.gen_random_uuid();
  outbox_id uuid:=pg_catalog.gen_random_uuid();
  coverage_limited boolean;
  explanation_value text;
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
  if member_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden');
  end if;
  select * into role_record from app.roles role_row where role_row.id=p_role_id for update;
  if role_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_record from app.companies company_row where company_row.id=role_record.company_id for update;
  if role_record.status<>'active' or role_record.archived_at is not null
    or company_record.status<>'active' or company_record.archived_at is not null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive'); end if;
  select * into strategy_record from app.strategies strategy_row
    where strategy_row.role_id=p_role_id and strategy_row.company_id=company_record.id for update;
  select * into version_record from app.strategy_versions version_row where version_row.id=p_base_strategy_version_id;
  select * into role_brain_record from app.role_brains brain_row
    where brain_row.role_id=p_role_id for share;
  select * into role_brain_version_record from app.role_brain_versions version_row
    where version_row.id=version_record.role_brain_version_id;
  select * into company_brain_record from app.company_brains brain_row
    where brain_row.company_id=company_record.id for share;
  select * into company_brain_version_record from app.company_brain_versions version_row
    where version_row.id=version_record.company_brain_version_id;
  select * into completion_record from app.sourcing_run_completion_revisions completion
    where completion.id=p_completion_revision_id and completion.sourcing_run_id=p_sourcing_run_id
      and completion.role_id=p_role_id for share;
  select * into run_record from app.sourcing_runs run_row
    where run_row.id=p_sourcing_run_id and run_row.role_id=p_role_id for share;
  if completion_record.id is null or run_record.id is null
    or run_record.source<>'crust_search'::app.run_source
    or completion_record.terminal_status<>'completed'::app.run_status
    or completion_record.counts_checksum<>p_counts_checksum
    or completion_record.scoring_pending_count<>0
    or completion_record.scoring_processing_count<>0
    or completion_record.expansion_trigger_status not in(
      'eligible','evidence_limited'
    )
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_eligible'); end if;
  if exists (
    select 1 from app.sourcing_run_completion_revisions newer
    where newer.role_id=p_role_id
      and row(newer.completed_at,newer.created_at,newer.id)>
        row(completion_record.completed_at,completion_record.created_at,completion_record.id)
  ) or strategy_record.current_version_id<>p_base_strategy_version_id
    or strategy_record.latest_approved_version_id<>p_base_strategy_version_id
    or strategy_record.lock_version<>p_strategy_root_lock_version
    or version_record.strategy_id is distinct from strategy_record.id
    or version_record.schema_version<>2 or version_record.filters_schema_version<>2
    or version_record.criteria_schema_version<>1
    or run_record.strategy_version_id is distinct from version_record.id
    or run_record.role_brain_version_id is distinct from version_record.role_brain_version_id
    or run_record.company_brain_version_id is distinct from version_record.company_brain_version_id
    or role_brain_record.current_version_id is distinct from version_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id is distinct from version_record.role_brain_version_id
    or role_brain_version_record.schema_version is distinct from 1
    or company_brain_record.current_version_id is distinct from version_record.company_brain_version_id
    or not private.strategy_company_brain_version_is_ready(company_brain_version_record.id)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  select * into existing from app.strategy_expansion_proposals proposal
    where proposal.requested_by_member_id=p_actor_member_id and proposal.role_id=p_role_id
      and proposal.request_idempotency_key=p_idempotency_key;
  if existing.id is not null then
    if existing.triggering_run_id<>p_sourcing_run_id
      or existing.completion_revision_id<>p_completion_revision_id
      or existing.counts_checksum<>p_counts_checksum
      or existing.base_strategy_version_id<>p_base_strategy_version_id
    then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'proposalId',existing.id,'outboxEventId',(
        select event_row.id from app.outbox_events event_row
        where event_row.aggregate_type='strategy_expansion'
          and event_row.aggregate_id=existing.id order by event_row.created_at limit 1
      ));
  end if;
  select * into existing from app.strategy_expansion_proposals proposal
    where proposal.triggering_run_id=p_sourcing_run_id
      and proposal.completion_revision_id=p_completion_revision_id
      and proposal.base_strategy_version_id=p_base_strategy_version_id;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'proposalId',existing.id,'outboxEventId',null);
  end if;
  coverage_limited:=completion_record.expansion_trigger_status='evidence_limited';
  if coverage_limited then
    explanation_value:=case when completion_record.eligible_count=0
      then 'No eligible evidence supports an automatic relaxation. Review safety and identity exclusions manually.'
      else 'Median positive-criterion evidence coverage is below 50%. Review limited evidence manually before changing Strategy.' end;
    insert into app.strategy_expansion_proposals(
      id,role_id,triggering_run_id,base_strategy_version_id,ai_run_id,
      proposed_diff_json,explanation,status,completion_revision_id,completion_revision,
      counts_checksum,base_strategy_lock_version,role_brain_version_id,
      company_brain_version_id,prompt_version_id,qualified_count,
      median_evidence_coverage,outcome,requested_by_member_id,
      request_idempotency_key,correlation_id
    ) values (
      created_id,p_role_id,p_sourcing_run_id,p_base_strategy_version_id,null,
      '{}'::jsonb,explanation_value,'evidence_limited',completion_record.id,
      completion_record.completion_revision,p_counts_checksum,strategy_record.lock_version,
      version_record.role_brain_version_id,version_record.company_brain_version_id,null,
      completion_record.historically_qualified_count,
      completion_record.median_evidence_coverage,'evidence_limited',member_record.id,
      p_idempotency_key,p_correlation_id
    );
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','evidence_limited','proposalId',created_id);
  end if;
  select * into prompt_record from app.ai_prompt_versions prompt
    where prompt.capability='strategy_expansion' and prompt.activated_at is not null
      and prompt.retired_at is null order by prompt.version_number desc limit 1;
  if prompt_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','unavailable');
  end if;
  insert into app.ai_runs(
    id,capability,prompt_version_id,provider,model,status,idempotency_key,input_manifest_json
  ) values (
    ai_id,'strategy_expansion',prompt_record.id,prompt_record.provider,prompt_record.model_default,
    'pending','strategy-expansion:'||created_id::text||':generation:1',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'proposalId',created_id,'roleId',p_role_id,
      'sourcingRunId',p_sourcing_run_id,'completionRevisionId',completion_record.id,
      'countsChecksum',p_counts_checksum,'strategyVersionId',version_record.id,
      'roleBrainVersionId',version_record.role_brain_version_id,
      'companyBrainVersionId',version_record.company_brain_version_id,
      'aggregates',pg_catalog.jsonb_build_object(
        'returnedCount',completion_record.returned_count,
        'eligibleCount',completion_record.eligible_count,
        'qualifiedCount',completion_record.historically_qualified_count,
        'tier1Count',completion_record.tier_1_count,'tier2Count',completion_record.tier_2_count,
        'tier3Count',completion_record.tier_3_count,
        'excludedDuplicateCount',completion_record.excluded_duplicate_count,
        'excludedIdentityConflictCount',completion_record.excluded_identity_conflict_count,
        'excludedRecentContactCount',completion_record.excluded_recent_contact_count,
        'excludedSuppressedCount',completion_record.excluded_suppressed_count,
        'medianEvidenceCoverage',completion_record.median_evidence_coverage
      )
    )
  );
  insert into app.ai_run_sources(ai_run_id,ordinal,source_type,source_id,content_checksum,source_label)
  values
    (ai_id,0,'sourcing_completion',completion_record.id,completion_record.counts_checksum,'completion_counts'),
    (ai_id,1,'strategy_version',version_record.id,version_record.content_checksum,'strategy'),
    (ai_id,2,'role_brain_version',version_record.role_brain_version_id,
      role_brain_version_record.content_checksum,'role_brain'),
    (ai_id,3,'company_brain_version',version_record.company_brain_version_id,
      company_brain_version_record.content_checksum,'company_brain');
  insert into app.strategy_expansion_proposals(
    id,role_id,triggering_run_id,base_strategy_version_id,ai_run_id,
    proposed_diff_json,explanation,status,completion_revision_id,completion_revision,
    counts_checksum,base_strategy_lock_version,role_brain_version_id,
    company_brain_version_id,prompt_version_id,qualified_count,
    median_evidence_coverage,outcome,requested_by_member_id,
    request_idempotency_key,correlation_id
  ) values (
    created_id,p_role_id,p_sourcing_run_id,p_base_strategy_version_id,ai_id,
    '{}'::jsonb,'Generating a bounded expansion proposal.','generating',
    completion_record.id,completion_record.completion_revision,p_counts_checksum,
    strategy_record.lock_version,version_record.role_brain_version_id,
    version_record.company_brain_version_id,prompt_record.id,
    completion_record.historically_qualified_count,
    completion_record.median_evidence_coverage,'pending_generation',member_record.id,
    p_idempotency_key,p_correlation_id
  );
  insert into app.outbox_events(
    id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,
    idempotency_key,correlation_id,causation_id
  ) values (
    outbox_id,'strategy_expansion',created_id,
    'provena/strategy-expansion.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,'recordId',created_id,'outboxEventId',outbox_id,
      'companyId',company_record.id,'roleId',p_role_id,'candidacyId',null,
      'correlationId',p_correlation_id,'causationId',null
    ),1,'strategy-expansion:'||created_id::text||':generation:1',p_correlation_id,null
  );
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','queued',
    'proposalId',created_id,'outboxEventId',outbox_id);
end
$function$;

create function private.claim_strategy_expansion(
  p_proposal_id uuid,p_outbox_event_id uuid,p_workflow_run_id text,
  p_claim_token uuid,p_lease_seconds integer,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  proposal app.strategy_expansion_proposals%rowtype;
  ai_record app.ai_runs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  version_record app.strategy_versions%rowtype;
  completion app.sourcing_run_completion_revisions%rowtype;
  input_value jsonb;
begin
  if p_proposal_id is null or p_outbox_event_id is null or p_claim_token is null
    or p_correlation_id is null or pg_catalog.btrim(coalesce(p_workflow_run_id,''))=''
    or p_lease_seconds not between 30 and 300
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into proposal from app.strategy_expansion_proposals row_value
    where row_value.id=p_proposal_id for update;
  if proposal.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  if proposal.status<>'generating' then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal'); end if;
  if not exists (
    select 1 from app.outbox_events event_row where event_row.id=p_outbox_event_id
      and event_row.aggregate_id=proposal.id and event_row.aggregate_type='strategy_expansion'
      and event_row.event_type='provena/strategy-expansion.generate.requested.v1'
      and event_row.correlation_id=p_correlation_id
  ) then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if not private.strategy_expansion_basis_is_current(proposal.id) then
    update app.strategy_expansion_proposals set status='stale',basis_invalidated_at=coalesce(basis_invalidated_at,pg_catalog.transaction_timestamp()),
      basis_invalidation_reason=coalesce(basis_invalidation_reason,'expansion_basis_changed'),claim_token=null,claim_expires_at=null
      where id=proposal.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if proposal.claim_token is not null and proposal.claim_expires_at>pg_catalog.transaction_timestamp()
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','claim_busy'); end if;
  select * into ai_record from app.ai_runs where id=proposal.ai_run_id for update;
  if proposal.claim_token is not null and ai_record.status='processing' then
    update app.ai_runs set status='failed',error_code='provider_call_ambiguous',
      error_detail=null,completed_at=pg_catalog.transaction_timestamp()
      where id=ai_record.id;
    update app.strategy_expansion_proposals set status='failed',
      outcome='generation_failed',
      explanation='The prior provider call could not be settled safely. Manual Strategy editing remains available.',
      claim_token=null,claim_expires_at=null where id=proposal.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_terminal');
  end if;
  update app.strategy_expansion_proposals set claim_token=p_claim_token,
    claim_expires_at=pg_catalog.transaction_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds),
    workflow_run_id=p_workflow_run_id where id=proposal.id;
  select * into prompt_record from app.ai_prompt_versions where id=proposal.prompt_version_id;
  select * into version_record from app.strategy_versions where id=proposal.base_strategy_version_id;
  select * into completion from app.sourcing_run_completion_revisions where id=proposal.completion_revision_id;
  update app.ai_runs set status='processing',started_at=coalesce(started_at,pg_catalog.transaction_timestamp()) where id=ai_record.id;
  input_value:=pg_catalog.jsonb_build_object(
    'proposalId',proposal.id,'roleId',proposal.role_id,
    'completionRevisionId',completion.id,'countsChecksum',completion.counts_checksum,
    'strategyVersionId',version_record.id,
    'baseContent',pg_catalog.jsonb_build_object(
      'filters',version_record.filters_json,
      'criteria',private.strategy_criteria_json_from_rows(version_record.id)
    ),
    'roleBrain',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'key',item.stable_key,'section',item.section,'text',item.display_text,
      'structuredValue',item.structured_value_json
    ) order by item.section,item.ordinal,item.id),'[]'::jsonb)
      from app.role_brain_items item where item.role_brain_version_id=proposal.role_brain_version_id),
    'companyBrain',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'key',item.stable_key,'section',item.section,'text',item.display_text,
      'structuredValue',item.structured_value_json
    ) order by item.section,item.ordinal,item.id),'[]'::jsonb)
      from app.company_brain_items item where item.company_brain_version_id=proposal.company_brain_version_id),
    'aggregates',ai_record.input_manifest_json->'aggregates'
  );
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','claimed',
    'claimToken',p_claim_token,'generation',proposal.generation,'input',input_value,
    'metadata',pg_catalog.jsonb_build_object('model',prompt_record.model_default,
      'promptTemplate',prompt_record.prompt_template,'maximumOutputTokens',4000));
end
$function$;

create function private.dead_letter_strategy_expansion(
  p_proposal_id uuid,p_outbox_event_id uuid,p_workflow_run_id text,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  proposal app.strategy_expansion_proposals%rowtype;
  event_record app.outbox_events%rowtype;
begin
  if p_proposal_id is null or p_outbox_event_id is null or p_correlation_id is null
    or pg_catalog.btrim(coalesce(p_workflow_run_id,''))=''
    or pg_catalog.char_length(p_workflow_run_id)>255
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_eligible'); end if;
  select * into proposal from app.strategy_expansion_proposals row_value
    where row_value.id=p_proposal_id for update;
  select * into event_record from app.outbox_events event_row
    where event_row.id=p_outbox_event_id
      and event_row.aggregate_type='strategy_expansion'
      and event_row.aggregate_id=p_proposal_id
      and event_row.event_type='provena/strategy-expansion.generate.requested.v1'
      and event_row.payload_schema_version=1
      and event_row.correlation_id=p_correlation_id;
  if proposal.id is null or event_record.id is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_eligible'); end if;
  if proposal.correlation_id<>p_correlation_id
    or (proposal.workflow_run_id is not null and proposal.workflow_run_id<>p_workflow_run_id)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','claim_lost'); end if;
  if proposal.status<>'generating'
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed'); end if;
  update app.ai_runs set status='cancelled',completed_at=pg_catalog.transaction_timestamp(),
    error_code='workflow_retries_exhausted',error_detail=null
    where id=proposal.ai_run_id and status in ('pending','processing');
  update app.strategy_expansion_proposals set status='failed',
    outcome='generation_failed',
    explanation='The expansion workflow exhausted its retries. Manual Strategy editing remains available.',
    claim_token=null,claim_expires_at=null where id=proposal.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','finalized');
end
$function$;

create function private.settle_strategy_expansion(
  p_proposal_id uuid,p_generation integer,p_claim_token uuid,p_output jsonb,
  p_error_code text,p_input_tokens integer,p_output_tokens integer,
  p_estimated_cost_milli_usd bigint,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  proposal app.strategy_expansion_proposals%rowtype;
  version_record app.strategy_versions%rowtype;
  criteria_value jsonb;
  checksum_value text;
  no_change boolean;
  stale_value boolean;
begin
  if p_proposal_id is null or p_claim_token is null or p_generation not between 1 and 2
    or p_correlation_id is null or p_input_tokens<0 or p_output_tokens<0
    or p_estimated_cost_milli_usd<0
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into proposal from app.strategy_expansion_proposals row_value where row_value.id=p_proposal_id for update;
  if proposal.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  if proposal.status<>'generating' then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if proposal.generation<>p_generation or proposal.claim_token<>p_claim_token
    or proposal.claim_expires_at<=pg_catalog.transaction_timestamp()
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  stale_value:=not private.strategy_expansion_basis_is_current(proposal.id);
  if p_error_code is not null or p_output is null then
    update app.ai_runs set status='failed',error_code=coalesce(p_error_code,'invalid_output'),
      error_detail=null,input_token_count=p_input_tokens,output_token_count=p_output_tokens,
      total_token_count=p_input_tokens+p_output_tokens,cost_minor=p_estimated_cost_milli_usd,
      completed_at=pg_catalog.transaction_timestamp() where id=proposal.ai_run_id;
    update app.strategy_expansion_proposals set status=case when stale_value then 'stale' else 'failed' end,
      outcome='generation_failed',explanation='The expansion proposal could not be generated. Manual Strategy editing remains available.',
      claim_token=null,claim_expires_at=null where id=proposal.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',case when stale_value then 'stale' else 'failed' end);
  end if;
  select * into version_record from app.strategy_versions where id=proposal.base_strategy_version_id;
  criteria_value:=private.strategy_criteria_json_from_rows(version_record.id);
  if not private.strategy_expansion_output_is_valid(
    version_record.filters_json,criteria_value,proposal.role_brain_version_id,
    proposal.company_brain_version_id,
    (select input_manifest_json->'aggregates' from app.ai_runs where id=proposal.ai_run_id),
    p_output
  ) then
    p_error_code:='invalid_output';
    update app.ai_runs set status='failed',error_code=p_error_code,error_detail=null,
      input_token_count=p_input_tokens,output_token_count=p_output_tokens,
      total_token_count=p_input_tokens+p_output_tokens,cost_minor=p_estimated_cost_milli_usd,
      completed_at=pg_catalog.transaction_timestamp() where id=proposal.ai_run_id;
    update app.strategy_expansion_proposals set status=case when stale_value then 'stale' else 'failed' end,
      outcome='generation_failed',explanation='The generated after-state failed validation. Manual Strategy editing remains available.',
      claim_token=null,claim_expires_at=null where id=proposal.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',case when stale_value then 'stale' else 'failed' end);
  end if;
  checksum_value:=private.strategy_sha256(private.strategy_canonical_json(p_output));
  no_change:=p_output->'changedBlocks'='[]'::jsonb;
  update app.ai_runs set status='succeeded',output_json=p_output,output_schema_version=1,
    error_code=null,error_detail=null,input_token_count=p_input_tokens,output_token_count=p_output_tokens,
    total_token_count=p_input_tokens+p_output_tokens,cost_minor=p_estimated_cost_milli_usd,
    completed_at=pg_catalog.transaction_timestamp() where id=proposal.ai_run_id;
  update app.strategy_expansion_proposals set
    proposed_diff_json=p_output,explanation=p_output->>'reason',
    status=case when stale_value then 'stale' when no_change then 'no_change' else 'pending' end,
    outcome=case when no_change then 'no_change' else 'proposed_change' end,
    proposal_checksum=checksum_value,warnings_json=p_output->'warnings',
    claim_token=null,claim_expires_at=null where id=proposal.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome',
    case when stale_value then 'stale' when no_change then 'no_change' else 'proposed' end);
end
$function$;

-- Existing continuation invalidation uses a closed historical reason. Expansion
-- confirmation additionally detects every basis change through the exact pins.
alter table app.strategy_expansion_proposals
  drop constraint strategy_expansion_proposals_basis_invalidation_check,
  add constraint strategy_expansion_proposals_basis_invalidation_check check (
    (basis_invalidated_at is null and basis_invalidation_reason is null)
    or (basis_invalidated_at is not null and basis_invalidation_reason in (
      'sourcing_run_continued','expansion_basis_changed'
    ))
  );

create function private.confirm_strategy_expansion(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_proposal_id uuid,
  p_completion_revision_id uuid,p_counts_checksum text,p_base_strategy_version_id uuid,
  p_strategy_root_lock_version bigint,p_proposal_checksum text,p_after_state jsonb,
  p_member_reason text,p_warning_acknowledged boolean,p_idempotency_key uuid,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare
  member_record app.members%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  proposal app.strategy_expansion_proposals%rowtype;
  strategy_record app.strategies%rowtype;
  base_version app.strategy_versions%rowtype;
  criteria_value jsonb;
  new_filters jsonb;
  new_criteria jsonb;
  content_checksum_value text;
  grounding_value jsonb;
  grounding_checksum_value text;
  changed_blocks jsonb:='[]'::jsonb;
  new_version_id uuid:=pg_catalog.gen_random_uuid();
  feedback_id uuid:=pg_catalog.gen_random_uuid();
  new_version_number integer;
  normalized_reason text;
  firm_changed boolean;
  action_status text;
begin
  normalized_reason:=private.normalize_strategy_reason(p_member_reason);
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or p_proposal_id is null or p_completion_revision_id is null
    or p_counts_checksum!~'^[0-9a-f]{64}$' or p_base_strategy_version_id is null
    or p_strategy_root_lock_version is null or p_strategy_root_lock_version<0
    or p_proposal_checksum!~'^[0-9a-f]{64}$' or normalized_reason is null
    or normalized_reason<>p_member_reason or p_warning_acknowledged is null
    or p_idempotency_key is null or p_correlation_id is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into member_record from app.members member_row where member_row.id=p_actor_member_id
    and member_row.auth_user_id=p_actor_auth_user_id and member_row.status='active' for share;
  if member_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into role_record from app.roles role_row where role_row.id=p_role_id for update;
  if role_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_record from app.companies company_row where company_row.id=role_record.company_id for update;
  select * into strategy_record from app.strategies strategy_row where strategy_row.role_id=p_role_id for update;
  select * into proposal from app.strategy_expansion_proposals row_value
    where row_value.id=p_proposal_id and row_value.role_id=p_role_id for update;
  if proposal.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  if proposal.status in ('confirmed','edited') and proposal.acted_by_member_id=p_actor_member_id
    and proposal.action_idempotency_key=p_idempotency_key
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
    'proposalId',proposal.id,'strategyVersionId',proposal.result_strategy_version_id); end if;
  if proposal.status<>'pending' then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
  if proposal.completion_revision_id<>p_completion_revision_id
    or proposal.counts_checksum<>p_counts_checksum
    or proposal.base_strategy_version_id<>p_base_strategy_version_id
    or proposal.base_strategy_lock_version<>p_strategy_root_lock_version
    or proposal.proposal_checksum<>p_proposal_checksum
    or not private.strategy_expansion_basis_is_current(proposal.id)
  then update app.strategy_expansion_proposals set status='stale',
      basis_invalidated_at=coalesce(basis_invalidated_at,pg_catalog.transaction_timestamp()),
      basis_invalidation_reason=coalesce(basis_invalidation_reason,'expansion_basis_changed') where id=proposal.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into base_version from app.strategy_versions where id=proposal.base_strategy_version_id;
  criteria_value:=private.strategy_criteria_json_from_rows(base_version.id);
  new_filters:=p_after_state->'filters'; new_criteria:=p_after_state->'criteria';
  if not private.strategy_json_has_exact_keys(p_after_state,array['filters','criteria']::text[])
    or not private.strategy_supported_content_is_valid(new_filters,new_criteria,2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2')
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  firm_changed:=base_version.filters_json->'hardConstraints'
    is distinct from new_filters->'hardConstraints';
  if firm_changed and not p_warning_acknowledged then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict');
  end if;
  if base_version.filters_json is distinct from new_filters then changed_blocks:=changed_blocks||'"filters"'::jsonb; end if;
  if criteria_value is distinct from new_criteria then changed_blocks:=changed_blocks||'"criteria"'::jsonb; end if;
  if changed_blocks='[]'::jsonb then
    update app.strategy_expansion_proposals set status='no_change',acted_by_member_id=member_record.id,
      acted_at=pg_catalog.transaction_timestamp(),member_reason=normalized_reason,
      action_idempotency_key=p_idempotency_key where id=proposal.id;
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','no_change','proposalId',proposal.id);
  end if;
  content_checksum_value:=private.strategy_content_checksum(new_filters,new_criteria);
  grounding_value:=private.strategy_direct_grounding_json(
    base_version.id,new_filters,new_criteria,normalized_reason
  );
  if not private.strategy_grounding_v1_is_valid(grounding_value,new_filters,new_criteria)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  grounding_checksum_value:=private.strategy_grounding_checksum(grounding_value);
  new_version_number:=base_version.version_number+1;
  insert into app.strategy_versions(
    id,strategy_id,version_number,parent_version_id,source,role_brain_version_id,
    company_brain_version_id,filters_json,filters_display_text,criteria_display_text,
    generation_prompt,change_reason,readable_diff_json,ai_run_id,created_by_member_id,
    schema_version,filters_schema_version,criteria_schema_version,mapping_contract_id,
    role_id,company_id,role_brain_id,company_brain_id,content_checksum,
    grounding_checksum,creation_channel,initiated_by_member_id
  ) values (
    new_version_id,strategy_record.id,new_version_number,base_version.id,'expansion',
    base_version.role_brain_version_id,base_version.company_brain_version_id,new_filters,
    private.render_strategy_filters_v1(new_filters),private.render_strategy_criteria_v1(new_criteria),
    null,normalized_reason,pg_catalog.jsonb_build_object('schemaVersion',1,
      'creationChannel','expansion_confirmed','changedBlocks',changed_blocks,
      'proposalId',proposal.id,'completionRevisionId',proposal.completion_revision_id),
    proposal.ai_run_id,member_record.id,2,2,1,
    'crust-person-search-2025-11-01.strategy-filters-v2',p_role_id,company_record.id,
    base_version.role_brain_id,base_version.company_brain_id,content_checksum_value,
    grounding_checksum_value,'expansion_confirmed',member_record.id
  );
  insert into app.strategy_criteria(
    strategy_version_id,criterion_key,label,description,effect,weight_label,weight,
    ordinal,source_role_brain_item_key,hard_constraint_filter_ids
  ) select new_version_id,item.value->>'id',item.value->>'label',item.value->>'description',
    item.value->>'effect',item.value->>'weightLabel',
    case when item.value->'magnitude'='null'::jsonb then null else (item.value->>'magnitude')::numeric end,
    (item.value->>'ordinal')::integer,null,array(select value from pg_catalog.jsonb_array_elements_text(
      item.value->'hardConstraintFilterIds') entry(value) order by value collate "C")
    from pg_catalog.jsonb_array_elements(new_criteria->'items') item(value);
  with old_items as (
    select 'filter'::text block_kind,leaf.item_key,leaf.item_value
      from private.strategy_filter_leaf_map(base_version.filters_json) leaf
    union all select 'criterion',item.value->>'id',item.value
      from pg_catalog.jsonb_array_elements(criteria_value->'items') item(value)
  ),new_items as (
    select 'filter'::text block_kind,leaf.item_key,leaf.item_value
      from private.strategy_filter_leaf_map(new_filters) leaf
    union all select 'criterion',item.value->>'id',item.value
      from pg_catalog.jsonb_array_elements(new_criteria->'items') item(value)
  ) insert into app.strategy_content_sources(
    strategy_version_id,block_kind,item_key,source_ordinal,source_kind,
    role_brain_version_id,role_brain_item_id,company_brain_version_id,
    company_brain_item_id,content_checksum
  ) select new_version_id,new_item.block_kind,new_item.item_key,source.source_ordinal,
      source.source_kind,source.role_brain_version_id,source.role_brain_item_id,
      source.company_brain_version_id,source.company_brain_item_id,source.content_checksum
    from new_items new_item join old_items old_item using(block_kind,item_key)
    join app.strategy_content_sources source on source.strategy_version_id=base_version.id
      and source.block_kind=new_item.block_kind and source.item_key=new_item.item_key
    where old_item.item_value=new_item.item_value
    union all select new_version_id,new_item.block_kind,new_item.item_key,0,'human_reason',
      null,null,null,null,private.strategy_sha256(normalized_reason)
    from new_items new_item left join old_items old_item using(block_kind,item_key)
    where old_item.item_key is null or old_item.item_value is distinct from new_item.item_value;
  insert into app.feedback_events(
    id,company_id,role_id,candidacy_id,submission_id,strategy_version_id,kind,
    reason_code,reason_text,structured_feedback_json,actor_kind,actor_member_id,
    actor_person_id,external_actor_id,actor_provider_connection_id,occurred_at,
    source_type,source_id,strategy_edit_schema_version
  ) values (
    feedback_id,company_record.id,p_role_id,null,null,new_version_id,'strategy_edit',null,
    normalized_reason,pg_catalog.jsonb_build_object('schemaVersion',1,
      'creationChannel','expansion_confirmed','changedBlocks',changed_blocks,
      'baseStrategyVersionId',base_version.id,'strategyVersionId',new_version_id,
      'proposalId',proposal.id,'completionRevisionId',proposal.completion_revision_id),
    'member',member_record.id,null,null,null,pg_catalog.transaction_timestamp(),
    'strategy_expansion_confirmation',proposal.id,1
  );
  update app.strategies set current_version_id=new_version_id,lock_version=lock_version+1,
    updated_at=pg_catalog.transaction_timestamp() where id=strategy_record.id;
  action_status:=case when p_after_state=proposal.proposed_diff_json->'afterState' then 'confirmed' else 'edited' end;
  update app.strategy_expansion_proposals set status=action_status,
    result_strategy_version_id=new_version_id,acted_by_member_id=member_record.id,
    acted_at=pg_catalog.transaction_timestamp(),member_reason=normalized_reason,
    action_idempotency_key=p_idempotency_key where id=proposal.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','confirmed',
    'proposalId',proposal.id,'strategyVersionId',new_version_id);
end
$function$;

create function private.reject_strategy_expansion(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_proposal_id uuid,
  p_proposal_checksum text,p_member_reason text,p_idempotency_key uuid,p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path=''
as $function$
declare member_record app.members%rowtype; proposal app.strategy_expansion_proposals%rowtype;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null or p_role_id is null
    or p_proposal_id is null or p_proposal_checksum!~'^[0-9a-f]{64}$'
    or private.normalize_strategy_reason(p_member_reason) is distinct from p_member_reason
    or p_idempotency_key is null or p_correlation_id is null
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input'); end if;
  select * into member_record from app.members row_value where row_value.id=p_actor_member_id
    and row_value.auth_user_id=p_actor_auth_user_id and row_value.status='active' for share;
  if member_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into proposal from app.strategy_expansion_proposals row_value
    where row_value.id=p_proposal_id and row_value.role_id=p_role_id for update;
  if proposal.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  if proposal.status='rejected' and proposal.acted_by_member_id=p_actor_member_id
    and proposal.action_idempotency_key=p_idempotency_key
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed','proposalId',proposal.id); end if;
  if proposal.status<>'pending' or proposal.proposal_checksum<>p_proposal_checksum
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','conflict'); end if;
  update app.strategy_expansion_proposals set status='rejected',acted_by_member_id=member_record.id,
    acted_at=pg_catalog.transaction_timestamp(),member_reason=p_member_reason,
    action_idempotency_key=p_idempotency_key where id=proposal.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','rejected','proposalId',proposal.id);
end
$function$;

create function private.load_strategy_expansion_workspace(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $function$
declare
  member_record app.members%rowtype; role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  strategy_record app.strategies%rowtype; completion app.sourcing_run_completion_revisions%rowtype;
  version_record app.strategy_versions%rowtype; role_brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  run_record app.sourcing_runs%rowtype; reason_value text:='no_completed_run'; eligible_value boolean:=false;
  proposal_values jsonb;
begin
  select * into member_record from app.members row_value where row_value.id=p_actor_member_id
    and row_value.auth_user_id=p_actor_auth_user_id and row_value.status='active';
  if member_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','forbidden'); end if;
  select * into role_record from app.roles row_value where row_value.id=p_role_id;
  if role_record.id is null then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found'); end if;
  select * into company_record from app.companies row_value where row_value.id=role_record.company_id;
  select * into strategy_record from app.strategies row_value where row_value.role_id=p_role_id;
  select * into version_record from app.strategy_versions row_value
    where row_value.id=strategy_record.current_version_id and row_value.strategy_id=strategy_record.id;
  select * into role_brain_record from app.role_brains row_value where row_value.role_id=p_role_id;
  select * into company_brain_record from app.company_brains row_value
    where row_value.company_id=role_record.company_id;
  select completion_row.* into completion from app.sourcing_run_completion_revisions completion_row
    where completion_row.role_id=p_role_id
    order by completion_row.completed_at desc,completion_row.created_at desc,completion_row.id desc limit 1;
  if completion.id is not null then select * into run_record from app.sourcing_runs where id=completion.sourcing_run_id; end if;
  if completion.id is not null then
    reason_value:=case
      when completion.expansion_trigger_status='eligible'
        and (role_record.status<>'active' or role_record.archived_at is not null
          or company_record.status<>'active' or company_record.archived_at is not null
          or strategy_record.current_version_id is null
          or strategy_record.latest_approved_version_id<>strategy_record.current_version_id
          or run_record.strategy_version_id is distinct from strategy_record.current_version_id
          or run_record.role_brain_version_id is distinct from version_record.role_brain_version_id
          or run_record.company_brain_version_id is distinct from version_record.company_brain_version_id
          or role_brain_record.current_version_id is distinct from version_record.role_brain_version_id
          or role_brain_record.latest_approved_version_id is distinct from version_record.role_brain_version_id
          or company_brain_record.current_version_id is distinct from version_record.company_brain_version_id
          or not private.strategy_company_brain_version_is_ready(company_brain_record.current_version_id))
        then 'strategy_not_ready'
      else completion.expansion_unavailable_reason end;
    eligible_value:=reason_value='ready';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'proposalId',proposal.id,'completionRevisionId',proposal.completion_revision_id,
      'countsChecksum',proposal.counts_checksum,'baseStrategyVersionId',proposal.base_strategy_version_id,
      'baseState',case when base_version.filters_schema_version=2 then pg_catalog.jsonb_build_object(
        'filters',base_version.filters_json,
        'criteria',private.strategy_criteria_json_from_rows(base_version.id)) else null end,
      'changedBlocks',coalesce(proposal.proposed_diff_json->'changedBlocks','[]'::jsonb),
      'qualifiedCount',proposal.qualified_count,'outcome',proposal.outcome,
      'status',case proposal.status when 'generating' then 'generating' when 'confirmed' then 'confirmed'
        when 'edited' then 'edited' when 'rejected' then 'rejected' when 'stale' then 'stale'
        when 'no_change' then 'no_change' when 'failed' then 'failed'
        when 'evidence_limited' then 'evidence_limited' else 'pending' end,
      'proposalChecksum',proposal.proposal_checksum,
      'afterState',case when proposal.outcome in ('proposed_change','no_change')
        then proposal.proposed_diff_json->'afterState' else null end,
      'explanation',proposal.explanation,'warnings',proposal.warnings_json,
      'firmConstraintWarning',exists(select 1 from pg_catalog.jsonb_array_elements(proposal.warnings_json) warning(value)
        where warning.value->>'code'='firm_constraint_changed'),
      'resultStrategyVersionId',proposal.result_strategy_version_id,
      'createdAt',pg_catalog.to_char(proposal.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) order by proposal.created_at desc,proposal.id desc),'[]'::jsonb) into proposal_values
    from (select * from app.strategy_expansion_proposals row_value where row_value.role_id=p_role_id
      order by row_value.created_at desc,row_value.id desc limit 20) proposal
    left join app.strategy_versions base_version on base_version.id=proposal.base_strategy_version_id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','ready','workspace',
    pg_catalog.jsonb_build_object('schemaVersion',1,'eligible',eligible_value,'reason',reason_value,
      'currentStrategyVersionId',strategy_record.current_version_id,
      'strategyRootLockVersion',strategy_record.lock_version,
      'latestCompletion',case when completion.id is null then null else pg_catalog.jsonb_build_object(
        'completionRevisionId',completion.id,'sourcingRunId',completion.sourcing_run_id,
        'countsChecksum',completion.counts_checksum,
        'qualifiedCount',completion.historically_qualified_count,
        'medianEvidenceCoverage',completion.median_evidence_coverage) end,
      'proposals',proposal_values));
end
$function$;

-- Expansion versions have their own provenance validator; existing A4 paths retain theirs.
alter function private.validate_strategy_v2_version(uuid)
  rename to validate_strategy_v2_version_pre_expansion;
create function private.validate_strategy_v2_version(p_strategy_version_id uuid)
returns void
language plpgsql
stable
set search_path=''
as $function$
declare version_record app.strategy_versions%rowtype;
begin
  if p_strategy_version_id is null then return; end if;
  select * into version_record from app.strategy_versions where id=p_strategy_version_id;
  if version_record.id is null then return; end if;
  if version_record.creation_channel is distinct from 'expansion_confirmed' then
    perform private.validate_strategy_v2_version_pre_expansion(p_strategy_version_id); return;
  end if;
  if version_record.source<>'expansion'::app.strategy_version_source
    or version_record.created_by_member_id is null or version_record.ai_run_id is null
    or not private.strategy_supported_content_is_valid(
      version_record.filters_json,private.strategy_criteria_json_from_rows(version_record.id),
      version_record.filters_schema_version,version_record.criteria_schema_version,
      version_record.mapping_contract_id)
    or not private.strategy_grounding_v1_is_valid(
      private.strategy_grounding_json_from_rows(version_record.id),version_record.filters_json,
      private.strategy_criteria_json_from_rows(version_record.id))
    or private.strategy_content_checksum(version_record.filters_json,
      private.strategy_criteria_json_from_rows(version_record.id))<>version_record.content_checksum
    or private.strategy_grounding_checksum(private.strategy_grounding_json_from_rows(version_record.id))
      <>version_record.grounding_checksum
    or not exists(select 1 from app.strategy_expansion_proposals proposal
      where proposal.result_strategy_version_id=version_record.id and proposal.ai_run_id=version_record.ai_run_id)
  then raise exception using errcode='23514',message='Invalid expansion-confirmed Strategy provenance.'; end if;
end
$function$;

alter table app.strategy_expansion_proposals enable row level security;
revoke all on app.strategy_expansion_proposals from public,anon,authenticated,
  service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,
  provena_backup;
grant select on app.strategy_expansion_proposals to provena_backup;
grant execute on function private.request_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid) to provena_web;
grant execute on function private.confirm_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,jsonb,text,boolean,uuid,uuid) to provena_web;
grant execute on function private.reject_strategy_expansion(uuid,uuid,uuid,uuid,text,text,uuid,uuid) to provena_web;
grant execute on function private.load_strategy_expansion_workspace(uuid,uuid,uuid) to provena_web;
grant execute on function private.claim_strategy_expansion(uuid,uuid,text,uuid,integer,uuid) to provena_worker;
grant execute on function private.dead_letter_strategy_expansion(uuid,uuid,text,uuid) to provena_worker;
grant execute on function private.settle_strategy_expansion(uuid,integer,uuid,jsonb,text,integer,integer,bigint,uuid) to provena_worker;

comment on function private.request_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,uuid,uuid) is
  'A5-12 protected request: pins an exact successful thin Crust completion and current approved Strategy; evidence-limited inputs spend no AI call.';
comment on function private.confirm_strategy_expansion(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,jsonb,text,boolean,uuid,uuid) is
  'A5-12 protected confirmation: exact pins, visible firm-warning acknowledgement, one unapproved immutable Strategy version and one Feedback Event.';

reset search_path;
reset role;

commit;
