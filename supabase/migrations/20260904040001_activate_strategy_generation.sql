begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $preflight$
declare
  cross_scoped_roots bigint;
  cross_scoped_versions bigint;
  duplicate_version_runs bigint;
begin
  select pg_catalog.count(*) into cross_scoped_roots
  from app.strategies as strategy_row
  left join app.roles as role_row on role_row.id = strategy_row.role_id
  where role_row.id is null;

  select pg_catalog.count(*) into cross_scoped_versions
  from app.strategy_versions as version_row
  join app.strategies as strategy_row on strategy_row.id = version_row.strategy_id
  join app.role_brain_versions as role_version
    on role_version.id = version_row.role_brain_version_id
  join app.role_brains as role_brain
    on role_brain.id = role_version.role_brain_id
  left join app.roles as role_row
    on role_row.id = strategy_row.role_id
    and role_row.id = role_brain.role_id
  left join app.company_brain_versions as company_version
    on company_version.id = version_row.company_brain_version_id
  left join app.company_brains as company_brain
    on company_brain.id = company_version.company_brain_id
    and company_brain.company_id = role_row.company_id
  where role_row.id is null
    or (
      version_row.company_brain_version_id is not null
      and company_brain.id is null
    );

  select pg_catalog.count(*) into duplicate_version_runs
  from (
    select version_row.ai_run_id
    from app.strategy_versions as version_row
    where version_row.ai_run_id is not null
    group by version_row.ai_run_id
    having pg_catalog.count(*) > 1
  ) as duplicates;

  if cross_scoped_roots > 0 or cross_scoped_versions > 0
    or duplicate_version_runs > 0 then
    raise exception using
      errcode = '23514',
      message = pg_catalog.format(
        'Strategy generation preflight failed: roots=%s versions=%s ai_runs=%s',
        cross_scoped_roots,
        cross_scoped_versions,
        duplicate_version_runs
      );
  end if;
end
$preflight$;

alter table app.roles
  add constraint roles_id_company_id_key unique (id, company_id);

alter table app.strategies add column company_id uuid;

update app.strategies as strategy_row
set company_id = role_row.company_id
from app.roles as role_row
where role_row.id = strategy_row.role_id;

do $strategy_scope_backfill$
begin
  if exists (
    select 1
    from app.strategies as strategy_row
    join app.roles as role_row on role_row.id = strategy_row.role_id
    where strategy_row.company_id is null
      or strategy_row.company_id is distinct from role_row.company_id
  ) then
    raise exception using errcode = '23514',
      message = 'Strategy scope backfill did not converge.';
  end if;
end
$strategy_scope_backfill$;

alter table app.strategies
  alter column company_id set not null,
  add constraint strategies_id_role_company_key unique (
    id, role_id, company_id
  ),
  add constraint strategies_role_company_key unique (role_id, company_id),
  add constraint strategies_role_company_fkey
    foreign key (role_id, company_id)
    references app.roles (id, company_id) on delete restrict;

create function private.ensure_role_strategy_root()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into app.strategies (role_id, company_id)
  values (new.id, new.company_id)
  on conflict (role_id) do nothing;
  return null;
end
$function$;


revoke all privileges on function private.ensure_role_strategy_root()
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

create constraint trigger roles_ensure_strategy_root
after insert on app.roles
deferrable initially deferred
for each row execute function private.ensure_role_strategy_root();

insert into app.strategies (role_id, company_id)
select role_row.id, role_row.company_id
from app.roles as role_row
left join app.strategies as strategy_row on strategy_row.role_id = role_row.id
where strategy_row.id is null
on conflict (role_id) do nothing;

do $strategy_root_postcheck$
begin
  if exists (
    select 1
    from app.roles as role_row
    left join app.strategies as strategy_row
      on strategy_row.role_id = role_row.id
      and strategy_row.company_id = role_row.company_id
    where strategy_row.id is null
  ) then
    raise exception using errcode = '23514',
      message = 'Every Role must have one scoped Strategy root.';
  end if;
end
$strategy_root_postcheck$;

alter table app.role_brains
  add constraint role_brains_id_role_key unique (id, role_id);
alter table app.company_brains
  add constraint company_brains_id_company_key unique (id, company_id);
alter table app.role_brain_items
  add constraint role_brain_items_id_version_key unique (
    id, role_brain_version_id
  );
alter table app.ai_prompt_versions
  add constraint ai_prompt_versions_id_schema_hash_key unique (id, schema_hash);

alter table app.strategy_versions
  add column schema_version integer not null default 1,
  add column filters_schema_version integer,
  add column criteria_schema_version integer,
  add column mapping_contract_id text,
  add column role_id uuid,
  add column company_id uuid,
  add column role_brain_id uuid,
  add column company_brain_id uuid,
  add column content_checksum text,
  add column grounding_checksum text,
  add column creation_channel text,
  add column initiated_by_member_id uuid;

alter table app.strategy_versions alter column schema_version drop default;

alter table app.strategy_versions
  add constraint strategy_versions_schema_version_check check (
    schema_version in (1, 2)
  ),
  add constraint strategy_versions_v2_shape_check check (
    schema_version = 1
    or (
      filters_schema_version = 1
      and criteria_schema_version = 1
      and mapping_contract_id
        = 'crust-person-search-2025-11-01.strategy-filters-v1'
      and role_id is not null
      and company_id is not null
      and role_brain_id is not null
      and company_brain_id is not null
      and company_brain_version_id is not null
      and content_checksum ~ '^[0-9a-f]{64}$'
      and grounding_checksum ~ '^[0-9a-f]{64}$'
      and creation_channel in (
        'brain_generation', 'direct_edit', 'agent_confirmed'
      )
      and initiated_by_member_id is not null
      and generation_prompt is null
      and (
        (
          creation_channel = 'brain_generation'
          and source = 'brain_generated'::app.strategy_version_source
          and ai_run_id is not null
          and created_by_member_id is null
          and change_reason is null
        )
        or (
          creation_channel in ('direct_edit', 'agent_confirmed')
          and source = 'human_edit'::app.strategy_version_source
          and created_by_member_id is not null
          and change_reason is not null
        )
      )
    )
  ),
  add constraint strategy_versions_id_scope_checksum_key unique (
    id, strategy_id, role_id, company_id, content_checksum
  ),
  add constraint strategy_versions_strategy_scope_fkey
    foreign key (strategy_id, role_id, company_id)
    references app.strategies (id, role_id, company_id) on delete restrict,
  add constraint strategy_versions_role_brain_scope_fkey
    foreign key (role_brain_id, role_id)
    references app.role_brains (id, role_id) on delete restrict,
  add constraint strategy_versions_role_brain_version_scope_fkey
    foreign key (role_brain_version_id, role_brain_id)
    references app.role_brain_versions (id, role_brain_id) on delete restrict,
  add constraint strategy_versions_company_brain_scope_fkey
    foreign key (company_brain_id, company_id)
    references app.company_brains (id, company_id) on delete restrict,
  add constraint strategy_versions_company_brain_version_scope_fkey
    foreign key (company_brain_version_id, company_brain_id)
    references app.company_brain_versions (id, company_brain_id) on delete restrict,
  add constraint strategy_versions_initiated_by_member_fkey
    foreign key (initiated_by_member_id)
    references app.members (id) on delete restrict;

create unique index strategy_versions_ai_run_key
on app.strategy_versions (ai_run_id)
where ai_run_id is not null;

alter table app.strategy_criteria
  alter column weight_label drop not null,
  alter column weight drop not null,
  add column hard_constraint_filter_ids text[] not null default array[]::text[];

alter table app.strategy_criteria
  drop constraint strategy_criteria_weight_label_check,
  drop constraint strategy_criteria_weight_check,
  add constraint strategy_criteria_weight_label_v2_compatible_check check (
    weight_label is null or weight_label in ('low', 'medium', 'high', 'heavy')
  ),
  add constraint strategy_criteria_weight_v2_compatible_check check (
    weight is null or weight >= 0
  ),
  add constraint strategy_criteria_hard_ids_bounds_check check (
    pg_catalog.cardinality(hard_constraint_filter_ids) between 0 and 20
  );

create table app.strategy_content_sources (
  id uuid not null default pg_catalog.gen_random_uuid(),
  strategy_version_id uuid not null,
  block_kind text not null,
  item_key text not null,
  source_ordinal integer not null,
  source_kind text not null,
  role_brain_version_id uuid,
  role_brain_item_id uuid,
  company_brain_version_id uuid,
  company_brain_item_id uuid,
  content_checksum text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_content_sources_pkey primary key (id),
  constraint strategy_content_sources_identity_key unique (
    strategy_version_id, block_kind, item_key, source_ordinal
  ),
  constraint strategy_content_sources_block_check check (
    block_kind in ('filter', 'criterion')
  ),
  constraint strategy_content_sources_item_key_check check (
    item_key ~ '^[a-z][a-z0-9_]{0,63}$'
  ),
  constraint strategy_content_sources_ordinal_check check (
    source_ordinal >= 0 and source_ordinal < 20
  ),
  constraint strategy_content_sources_checksum_check check (
    content_checksum ~ '^[0-9a-f]{64}$'
  ),
  constraint strategy_content_sources_brain_xor_check check (
    (
      source_kind = 'role_brain_item'
      and role_brain_version_id is not null
      and role_brain_item_id is not null
      and company_brain_version_id is null
      and company_brain_item_id is null
    )
    or (
      source_kind = 'company_brain_item'
      and role_brain_version_id is null
      and role_brain_item_id is null
      and company_brain_version_id is not null
      and company_brain_item_id is not null
    )
  ),
  constraint strategy_content_sources_version_fkey
    foreign key (strategy_version_id)
    references app.strategy_versions (id) on delete restrict,
  constraint strategy_content_sources_role_item_fkey
    foreign key (role_brain_item_id, role_brain_version_id)
    references app.role_brain_items (id, role_brain_version_id)
    on delete restrict,
  constraint strategy_content_sources_company_item_fkey
    foreign key (company_brain_item_id, company_brain_version_id)
    references app.company_brain_items (id, company_brain_version_id)
    on delete restrict
);

alter table app.strategy_approvals
  add column approval_schema_version integer not null default 1,
  add column strategy_id uuid,
  add column role_id uuid,
  add column company_id uuid,
  add column strategy_content_checksum text,
  add constraint strategy_approvals_schema_version_check check (
    approval_schema_version in (1, 2)
  ),
  add constraint strategy_approvals_schema_shape_check check (
    (
      approval_schema_version = 1
      and strategy_id is null
      and role_id is null
      and company_id is null
      and strategy_content_checksum is null
    )
    or (
      approval_schema_version = 2
      and strategy_id is not null
      and role_id is not null
      and company_id is not null
      and strategy_content_checksum is not null
    )
  ),
  add constraint strategy_approvals_v2_checksum_check check (
    strategy_content_checksum is null
    or strategy_content_checksum ~ '^[0-9a-f]{64}$'
  ),
  add constraint strategy_approvals_v2_identity_key unique (
    strategy_version_id, strategy_id, role_id, company_id,
    strategy_content_checksum
  ),
  add constraint strategy_approvals_v2_version_fkey
    foreign key (
      strategy_version_id, strategy_id, role_id, company_id,
      strategy_content_checksum
    ) references app.strategy_versions (
      id, strategy_id, role_id, company_id, content_checksum
    ) on delete restrict;

alter table app.strategy_approvals
  alter column approval_schema_version drop default;

create table app.strategy_ai_submission_policies (
  id uuid not null,
  capability text not null,
  version_number integer not null,
  daily_submission_limit integer not null,
  definition_hash text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  activated_at timestamptz,
  retired_at timestamptz,
  constraint strategy_ai_submission_policies_pkey primary key (id),
  constraint strategy_ai_submission_policies_version_key unique (
    capability, version_number
  ),
  constraint strategy_ai_submission_policies_id_capability_key unique (
    id, capability
  ),
  constraint strategy_ai_submission_policies_capability_check check (
    capability in ('strategy_generation', 'strategy_agent_response')
  ),
  constraint strategy_ai_submission_policies_limit_check check (
    daily_submission_limit between 1 and 100
  ),
  constraint strategy_ai_submission_policies_hash_check check (
    definition_hash ~ '^[0-9a-f]{64}$'
  ),
  constraint strategy_ai_submission_policies_lifecycle_check check (
    (activated_at is null or activated_at >= created_at)
    and (
      retired_at is null
      or (activated_at is not null and retired_at >= activated_at)
    )
  )
);

create unique index strategy_ai_submission_policies_one_active_idx
on app.strategy_ai_submission_policies (capability)
where activated_at is not null and retired_at is null;

do $strategy_generation_policy$
declare
  policy_id constant uuid := 'a4000000-0000-4000-8000-000000000001';
  policy_definition jsonb := pg_catalog.jsonb_build_object(
    'capability', 'strategy_generation',
    'dailySubmissionLimit', 5,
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
    'f9bcf68aad03bcbd45f6d6c1b0f2f12130b6616929e344808b773a89ebfa4402'
  then
    raise exception using errcode = '23514',
      message = 'Strategy generation submission policy hash changed.';
  end if;

  select policy_row.* into existing
  from app.strategy_ai_submission_policies as policy_row
  where policy_row.capability = 'strategy_generation'
    and policy_row.version_number = 1;

  if existing.id is not null then
    if existing.id is distinct from policy_id
      or existing.daily_submission_limit <> 5
      or existing.definition_hash is distinct from expected_hash
      or existing.activated_at is null
      or existing.retired_at is not null then
      raise exception using errcode = '23514',
        message = 'Strategy generation submission policy conflicts with the reviewed seed.';
    end if;
  else
    insert into app.strategy_ai_submission_policies (
      id, capability, version_number, daily_submission_limit,
      definition_hash, activated_at
    ) values (
      policy_id, 'strategy_generation', 1, 5, expected_hash,
      pg_catalog.transaction_timestamp()
    );
  end if;
end
$strategy_generation_policy$;

create table app.strategy_ai_submission_buckets (
  id uuid not null default pg_catalog.gen_random_uuid(),
  capability text not null,
  member_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  bucket_date date not null,
  submission_policy_id uuid not null,
  submission_count integer not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_ai_submission_buckets_pkey primary key (id),
  constraint strategy_ai_submission_buckets_identity_key unique (
    capability, member_id, role_id, bucket_date
  ),
  constraint strategy_ai_submission_buckets_count_check check (
    submission_count >= 0
  ),
  constraint strategy_ai_submission_buckets_policy_fkey
    foreign key (submission_policy_id, capability)
    references app.strategy_ai_submission_policies (id, capability)
    on delete restrict,
  constraint strategy_ai_submission_buckets_member_fkey
    foreign key (member_id) references app.members (id) on delete restrict,
  constraint strategy_ai_submission_buckets_role_scope_fkey
    foreign key (role_id, company_id)
    references app.roles (id, company_id) on delete restrict
);

create table app.strategy_generation_jobs (
  job_run_id uuid not null,
  strategy_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  base_strategy_version_id uuid,
  base_snapshot_checksum text,
  base_strategy_lock_version bigint not null,
  role_brain_id uuid not null,
  role_brain_version_id uuid not null,
  role_brain_content_checksum text not null,
  role_brain_lock_version bigint not null,
  company_brain_id uuid not null,
  company_brain_version_id uuid not null,
  company_brain_content_checksum text not null,
  company_brain_lock_version bigint not null,
  requester_member_id uuid not null,
  prompt_version_id uuid not null,
  prompt_schema_hash text not null,
  submission_policy_id uuid not null,
  initial_outbox_event_id uuid not null,
  predecessor_job_run_id uuid,
  coverage_checksum text not null,
  input_manifest_checksum text not null,
  result_strategy_version_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_generation_jobs_pkey primary key (job_run_id),
  constraint strategy_generation_jobs_predecessor_key unique (
    predecessor_job_run_id
  ),
  constraint strategy_generation_jobs_base_pair_check check (
    (base_strategy_version_id is null and base_snapshot_checksum is null)
    or (
      base_strategy_version_id is not null
      and base_snapshot_checksum ~ '^[0-9a-f]{64}$'
    )
  ),
  constraint strategy_generation_jobs_bounds_check check (
    base_strategy_lock_version >= 0
    and role_brain_lock_version >= 0
    and company_brain_lock_version >= 0
    and role_brain_content_checksum ~ '^[0-9a-f]{64}$'
    and company_brain_content_checksum ~ '^[0-9a-f]{64}$'
    and prompt_schema_hash ~ '^[0-9a-f]{64}$'
    and coverage_checksum ~ '^[0-9a-f]{64}$'
    and input_manifest_checksum ~ '^[0-9a-f]{64}$'
  ),
  constraint strategy_generation_jobs_job_fkey
    foreign key (job_run_id) references app.job_runs (id) on delete restrict,
  constraint strategy_generation_jobs_strategy_scope_fkey
    foreign key (strategy_id, role_id, company_id)
    references app.strategies (id, role_id, company_id) on delete restrict,
  constraint strategy_generation_jobs_base_version_fkey
    foreign key (base_strategy_version_id, strategy_id)
    references app.strategy_versions (id, strategy_id) on delete restrict,
  constraint strategy_generation_jobs_role_brain_scope_fkey
    foreign key (role_brain_id, role_id)
    references app.role_brains (id, role_id) on delete restrict,
  constraint strategy_generation_jobs_role_version_fkey
    foreign key (role_brain_version_id, role_brain_id)
    references app.role_brain_versions (id, role_brain_id) on delete restrict,
  constraint strategy_generation_jobs_company_brain_scope_fkey
    foreign key (company_brain_id, company_id)
    references app.company_brains (id, company_id) on delete restrict,
  constraint strategy_generation_jobs_company_version_fkey
    foreign key (company_brain_version_id, company_brain_id)
    references app.company_brain_versions (id, company_brain_id) on delete restrict,
  constraint strategy_generation_jobs_requester_fkey
    foreign key (requester_member_id)
    references app.members (id) on delete restrict,
  constraint strategy_generation_jobs_prompt_fkey
    foreign key (prompt_version_id, prompt_schema_hash)
    references app.ai_prompt_versions (id, schema_hash) on delete restrict,
  constraint strategy_generation_jobs_policy_fkey
    foreign key (submission_policy_id)
    references app.strategy_ai_submission_policies (id) on delete restrict,
  constraint strategy_generation_jobs_initial_outbox_fkey
    foreign key (initial_outbox_event_id)
    references app.outbox_events (id) on delete restrict,
  constraint strategy_generation_jobs_predecessor_fkey
    foreign key (predecessor_job_run_id)
    references app.strategy_generation_jobs (job_run_id) on delete restrict,
  constraint strategy_generation_jobs_result_version_fkey
    foreign key (result_strategy_version_id, strategy_id)
    references app.strategy_versions (id, strategy_id)
    on delete restrict deferrable initially deferred
);

alter table app.job_runs
  drop constraint job_runs_trigger_kind_check,
  add constraint job_runs_trigger_kind_check check (
    trigger_kind is null or trigger_kind in (
      'initial', 'manual_initial_retry', 'legacy_start',
      'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch',
      'strategy_initial', 'strategy_regeneration',
      'strategy_manual_retry'
    )
  ),
  add constraint job_runs_strategy_generation_shape_check check (
    job_type <> 'generate-strategy-v1'
    or (
      workload_lane = 'bulk'
      and subject_type = 'strategy'
      and attempt_number between 1 and 3
      and execution_attempt_count between 0 and 6
      and trigger_kind in (
        'strategy_initial', 'strategy_regeneration', 'strategy_manual_retry'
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

create unique index job_runs_one_active_strategy_generation
on app.job_runs (subject_id)
where job_type = 'generate-strategy-v1'
  and subject_type = 'strategy'
  and status in ('pending', 'processing');

create index job_runs_strategy_generation_lease_idx
on app.job_runs (lease_expires_at)
where job_type = 'generate-strategy-v1'
  and subject_type = 'strategy'
  and status = 'processing';

create index strategy_generation_jobs_strategy_created_idx
on app.strategy_generation_jobs (strategy_id, created_at desc);

create index strategy_ai_submission_buckets_date_idx
on app.strategy_ai_submission_buckets (bucket_date, capability);

create function private.strategy_json_has_exact_keys(
  p_value jsonb,
  p_keys text[]
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $function$
  select pg_catalog.jsonb_typeof(p_value) = 'object'
    and (
      select pg_catalog.array_agg(key_name order by key_name collate "C")
      from pg_catalog.jsonb_object_keys(p_value) as keys(key_name)
    ) = (
      select pg_catalog.array_agg(key_name order by key_name collate "C")
      from pg_catalog.unnest(p_keys) as keys(key_name)
    )
$function$;

create function private.strategy_canonical_json(p_value jsonb)
returns text
language plpgsql
immutable
strict
set search_path = ''
as $function$
declare
  value_kind text := pg_catalog.jsonb_typeof(p_value);
  rendered text;
begin
  if value_kind = 'object' then
    select '{' || coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(entry.key_name)::text || ':'
        || private.strategy_canonical_json(entry.value),
      ',' order by entry.key_name collate "C"
    ), '') || '}'
    into rendered
    from pg_catalog.jsonb_each(p_value) as entry(key_name, value);
    return rendered;
  elsif value_kind = 'array' then
    select '[' || coalesce(pg_catalog.string_agg(
      private.strategy_canonical_json(entry.value),
      ',' order by entry.ordinality
    ), '') || ']'
    into rendered
    from pg_catalog.jsonb_array_elements(p_value)
      with ordinality as entry(value, ordinality);
    return rendered;
  end if;
  return p_value::text;
end
$function$;

create function private.strategy_sha256(p_value text)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $function$
  select pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(p_value, 'UTF8'), 'sha256'),
    'hex'
  )
$function$;

create function private.strategy_brain_coordinates_are_valid(p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
begin
  return private.strategy_json_has_exact_keys(
      p_value, array['latitude','longitude']::text[]
    )
    and pg_catalog.jsonb_typeof(p_value -> 'latitude') = 'number'
    and pg_catalog.jsonb_typeof(p_value -> 'longitude') = 'number'
    and (p_value ->> 'latitude')::numeric between -90 and 90
    and (p_value ->> 'longitude')::numeric between -180 and 180
    and (p_value ->> 'latitude')::numeric
      = pg_catalog.round((p_value ->> 'latitude')::numeric, 6)
    and (p_value ->> 'longitude')::numeric
      = pg_catalog.round((p_value ->> 'longitude')::numeric, 6);
exception when others then
  return false;
end
$function$;

create function private.strategy_company_brain_version_is_ready(
  p_company_brain_version_id uuid
)
returns boolean
language sql
stable
strict
set search_path = ''
as $function$
  select exists (
    select 1
    from app.company_brain_versions as version_row
    where version_row.id = p_company_brain_version_id
      and version_row.schema_version = 2
      and private.company_brain_v2_manifest_is_valid(
        version_row.section_coverage_json
      )
      and not exists (
        select 1
        from pg_catalog.jsonb_each(
          version_row.section_coverage_json
        ) section(name, value)
        where section.value ->> 'provenance' = 'legacy_unverified'
      )
      and not exists (
        select 1
        from app.company_brain_items as item_row
        where item_row.company_brain_version_id = version_row.id
          and item_row.origin_kind = 'legacy_unverified'
      )
  )
$function$;

create function private.strategy_content_checksum(
  p_filters jsonb,
  p_criteria jsonb
)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $function$
  select private.strategy_sha256(
    private.strategy_canonical_json(
      pg_catalog.jsonb_build_object(
        'content', pg_catalog.jsonb_build_object(
          'criteria', p_criteria,
          'filters', p_filters
        ),
        'mappingContractId',
          'crust-person-search-2025-11-01.strategy-filters-v1',
        'schemaVersion', 2
      )
    )
  )
$function$;

create function private.strategy_grounding_checksum(p_grounding jsonb)
returns text
language sql
immutable
strict
parallel safe
set search_path = ''
as $function$
  select private.strategy_sha256(
    private.strategy_canonical_json(
      pg_catalog.jsonb_build_object(
        'entries', coalesce(
          (
            select pg_catalog.jsonb_agg(entry.value order by
              case entry.value ->> 'block'
                when 'filters' then 0 else 1
              end,
              entry.value ->> 'itemKey' collate "C"
            )
            from pg_catalog.jsonb_array_elements(p_grounding -> 'entries')
              as entry(value)
          ),
          '[]'::jsonb
        ),
        'schemaVersion', 1
      )
    )
  )
$function$;

create function private.strategy_filter_leaf_is_valid(
  p_leaf jsonb,
  p_require_positive boolean,
  p_employment_scope text default null
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  leaf_kind text;
  leaf_field text;
  leaf_text text;
  leaf_scope text;
  array_length integer;
begin
  if pg_catalog.jsonb_typeof(p_leaf) <> 'object'
    or (p_leaf ->> 'id') !~ '^[a-z][a-z0-9_]{0,63}$' then
    return false;
  end if;

  leaf_kind := p_leaf ->> 'kind';
  leaf_field := p_leaf ->> 'field';
  leaf_scope := case
    when leaf_field like 'past_%' then 'past'
    when leaf_field like 'any_%' then 'any'
    else 'current'
  end;

  if p_employment_scope is not null and (
    leaf_field not in (
      'current_title', 'past_title', 'any_title',
      'current_company_name', 'past_company_name', 'any_company_name',
      'current_company_domain', 'past_company_domain', 'any_company_domain',
      'current_company_industry', 'past_company_industry',
      'any_company_industry', 'current_company_type',
      'current_company_headcount', 'current_role_tenure',
      'current_role_is_primary'
    )
    or leaf_scope <> p_employment_scope
  ) then
    return false;
  end if;

  if leaf_kind = 'text' then
    if not private.strategy_json_has_exact_keys(
      p_leaf, array['id','kind','field','match','polarity','value']::text[]
    ) or leaf_field not in (
      'current_title', 'past_title', 'any_title', 'headline',
      'profile_summary', 'current_role_description', 'skill'
    ) or p_leaf ->> 'match' not in ('all_words', 'phrase')
      or p_leaf ->> 'polarity' not in ('include', 'exclude')
      or (p_leaf ->> 'polarity' = 'exclude'
        and p_leaf ->> 'match' <> 'phrase') then
      return false;
    end if;
    leaf_text := p_leaf ->> 'value';
    if leaf_text is null
      or pg_catalog.normalize(leaf_text, 'NFC') <> leaf_text
      or pg_catalog.btrim(leaf_text) <> leaf_text
      or pg_catalog.char_length(leaf_text) not between 1 and 200
      or leaf_text ~ '[[:cntrl:]]'
      or pg_catalog.strpos(leaf_text, '|') > 0 then
      return false;
    end if;
    if p_require_positive and p_leaf ->> 'polarity' <> 'include' then
      return false;
    end if;
  elsif leaf_kind = 'set' then
    if not private.strategy_json_has_exact_keys(
      p_leaf, array['id','kind','field','polarity','values']::text[]
    ) or leaf_field not in (
      'current_title', 'past_title', 'any_title',
      'current_company_name', 'past_company_name', 'any_company_name',
      'current_company_domain', 'past_company_domain', 'any_company_domain',
      'current_company_industry', 'past_company_industry',
      'any_company_industry', 'current_company_type',
      'person_country', 'person_region', 'person_city'
    ) or p_leaf ->> 'polarity' not in ('include', 'exclude')
      or pg_catalog.jsonb_typeof(p_leaf -> 'values') <> 'array' then
      return false;
    end if;
    array_length := pg_catalog.jsonb_array_length(p_leaf -> 'values');
    if array_length not between 1 and 25
      or exists (
        select 1
        from pg_catalog.jsonb_array_elements(p_leaf -> 'values')
          with ordinality as item(value, ordinality)
        where pg_catalog.jsonb_typeof(item.value) <> 'string'
          or pg_catalog.btrim(item.value #>> '{}') <> item.value #>> '{}'
          or pg_catalog.normalize(item.value #>> '{}', 'NFC')
            <> item.value #>> '{}'
          or pg_catalog.char_length(item.value #>> '{}') not between 1 and 200
          or (item.value #>> '{}') ~ '[[:cntrl:]]'
          or pg_catalog.strpos(item.value #>> '{}', '|') > 0
      )
      or exists (
        select 1
        from (
          select item.value #>> '{}' as value,
            pg_catalog.lag(item.value #>> '{}') over (
              order by item.ordinality
            ) as prior
          from pg_catalog.jsonb_array_elements(p_leaf -> 'values')
            with ordinality as item(value, ordinality)
        ) as ordered
        where ordered.prior is not null
          and ordered.prior collate "C" >= ordered.value collate "C"
      ) then
      return false;
    end if;
    if leaf_field like '%_company_domain' and exists (
      select 1
      from pg_catalog.jsonb_array_elements_text(p_leaf -> 'values')
        as domain(value)
      where domain.value !~
        '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$'
    ) then
      return false;
    end if;
    if p_require_positive and p_leaf ->> 'polarity' <> 'include' then
      return false;
    end if;
  elsif leaf_kind = 'integer_bound' then
    if not private.strategy_json_has_exact_keys(
      p_leaf, array['id','kind','field','comparison','value']::text[]
    ) or leaf_field <> 'current_company_headcount'
      or p_leaf ->> 'comparison' not in ('gt','gte','lt','lte')
      or pg_catalog.jsonb_typeof(p_leaf -> 'value') <> 'number'
      or (p_leaf ->> 'value')::numeric <> pg_catalog.trunc(
        (p_leaf ->> 'value')::numeric
      )
      or (p_leaf ->> 'value')::numeric not between 1 and 10000000 then
      return false;
    end if;
  elsif leaf_kind = 'tenure_months' then
    if not private.strategy_json_has_exact_keys(
      p_leaf, array['id','kind','field','comparison','months']::text[]
    ) or leaf_field <> 'current_role_tenure'
      or p_leaf ->> 'comparison' not in ('gt','gte','lt','lte')
      or pg_catalog.jsonb_typeof(p_leaf -> 'months') <> 'number'
      or (p_leaf ->> 'months')::numeric <> pg_catalog.trunc(
        (p_leaf ->> 'months')::numeric
      )
      or (p_leaf ->> 'months')::numeric not between 0 and 600 then
      return false;
    end if;
  elsif leaf_kind = 'radius' then
    if not private.strategy_json_has_exact_keys(
      p_leaf,
      array['id','kind','field','relation','center','radiusKm']::text[]
    ) or leaf_field <> 'person_location'
      or p_leaf ->> 'relation' not in ('within','outside')
      or pg_catalog.jsonb_typeof(p_leaf -> 'radiusKm') <> 'number'
      or (p_leaf ->> 'radiusKm')::numeric not between 1 and 500
      or pg_catalog.jsonb_typeof(p_leaf -> 'center') <> 'object' then
      return false;
    end if;
    if p_leaf -> 'center' ->> 'kind' = 'label' then
      if not private.strategy_json_has_exact_keys(
        p_leaf -> 'center', array['kind','value']::text[]
      ) or pg_catalog.btrim(p_leaf -> 'center' ->> 'value')
          <> p_leaf -> 'center' ->> 'value'
        or pg_catalog.normalize(p_leaf -> 'center' ->> 'value', 'NFC')
          <> p_leaf -> 'center' ->> 'value'
        or pg_catalog.char_length(p_leaf -> 'center' ->> 'value')
          not between 1 and 200
        or (p_leaf -> 'center' ->> 'value') ~ '[[:cntrl:]]'
        or pg_catalog.strpos(p_leaf -> 'center' ->> 'value', '|') > 0 then
        return false;
      end if;
    elsif p_leaf -> 'center' ->> 'kind' = 'coordinates' then
      if not private.strategy_json_has_exact_keys(
        p_leaf -> 'center', array['kind','latitude','longitude']::text[]
      ) or pg_catalog.jsonb_typeof(p_leaf -> 'center' -> 'latitude')
          <> 'number'
        or pg_catalog.jsonb_typeof(p_leaf -> 'center' -> 'longitude')
          <> 'number'
        or (p_leaf -> 'center' ->> 'latitude')::numeric not between -90 and 90
        or (p_leaf -> 'center' ->> 'longitude')::numeric
          not between -180 and 180
        or (p_leaf -> 'center' ->> 'latitude')::numeric
          <> pg_catalog.round(
            (p_leaf -> 'center' ->> 'latitude')::numeric, 6
          )
        or (p_leaf -> 'center' ->> 'longitude')::numeric
          <> pg_catalog.round(
            (p_leaf -> 'center' ->> 'longitude')::numeric, 6
          ) then
        return false;
      end if;
    else
      return false;
    end if;
    if p_require_positive and p_leaf ->> 'relation' <> 'within' then
      return false;
    end if;
  elsif leaf_kind = 'boolean' then
    if not private.strategy_json_has_exact_keys(
      p_leaf, array['id','kind','field','value']::text[]
    ) or leaf_field <> 'current_role_is_primary'
      or p_leaf -> 'value' <> 'true'::jsonb then
      return false;
    end if;
  else
    return false;
  end if;

  return true;
exception when others then
  return false;
end
$function$;

create function private.strategy_filter_leaf_ids(p_node jsonb)
returns table (item_key text)
language plpgsql
immutable
set search_path = ''
as $function$
declare
  child jsonb;
begin
  if p_node ->> 'kind' in ('all','any') then
    for child in
      select item.value
      from pg_catalog.jsonb_array_elements(p_node -> 'children') item(value)
    loop
      return query select nested.item_key
      from private.strategy_filter_leaf_ids(child) as nested;
    end loop;
  elsif p_node ->> 'kind' in ('same_employment','same_employment_hard') then
    return query select nested.item_key
    from private.strategy_filter_leaf_ids(p_node -> 'predicate') as nested;
  else
    item_key := p_node ->> 'id';
    return next;
  end if;
end
$function$;

create function private.strategy_filter_document_scopes(p_node jsonb)
returns table (scope_name text)
language plpgsql
immutable
set search_path = ''
as $function$
declare
  field_name text;
begin
  if p_node ->> 'kind' = 'same_employment' then
    scope_name := p_node ->> 'scope';
    return next;
    return;
  elsif p_node ->> 'kind' in ('all','any') then
    return query
    select distinct nested.scope_name
    from pg_catalog.jsonb_array_elements(p_node -> 'children') item(value)
    cross join lateral private.strategy_filter_document_scopes(
      item.value
    ) as nested;
    return;
  end if;

  field_name := p_node ->> 'field';
  if field_name in (
    'current_title', 'past_title', 'any_title',
    'current_company_name', 'past_company_name', 'any_company_name',
    'current_company_domain', 'past_company_domain', 'any_company_domain',
    'current_company_industry', 'past_company_industry',
    'any_company_industry', 'current_company_type',
    'current_company_headcount', 'current_role_tenure',
    'current_role_is_primary'
  ) then
    scope_name := case
      when field_name like 'past_%' then 'past'
      when field_name like 'any_%' then 'any'
      else 'current'
    end;
    return next;
  end if;
end
$function$;

create function private.strategy_filter_group_is_valid(
  p_group jsonb,
  p_context text,
  p_scope text,
  p_depth integer
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  child jsonb;
  child_kind text;
  child_count integer;
begin
  if p_depth > 4
    or not private.strategy_json_has_exact_keys(
      p_group, array['id','kind','children']::text[]
    )
    or (p_group ->> 'id') !~ '^[a-z][a-z0-9_]{0,63}$'
    or p_group ->> 'kind' not in ('all','any')
    or pg_catalog.jsonb_typeof(p_group -> 'children') <> 'array' then
    return false;
  end if;
  child_count := pg_catalog.jsonb_array_length(p_group -> 'children');
  if child_count not between 1 and 20 then
    return false;
  end if;
  if p_context = 'document' and p_group ->> 'kind' = 'all'
    and exists (
      select 1
      from pg_catalog.jsonb_array_elements(p_group -> 'children') child(value)
      cross join lateral private.strategy_filter_document_scopes(
        child.value
      ) as child_scope
      group by child_scope.scope_name
      having pg_catalog.count(*) > 1
    ) then
    return false;
  end if;

  for child in
    select item.value
    from pg_catalog.jsonb_array_elements(p_group -> 'children') as item(value)
  loop
    child_kind := child ->> 'kind';
    if child_kind in ('all','any') then
      if not private.strategy_filter_group_is_valid(
        child, p_context, p_scope, p_depth + 1
      ) then
        return false;
      end if;
    elsif child_kind = 'same_employment' and p_context = 'document' then
      if p_depth >= 4
        or not private.strategy_json_has_exact_keys(
          child, array['id','kind','scope','predicate']::text[]
        )
        or (child ->> 'id') !~ '^[a-z][a-z0-9_]{0,63}$'
        or child ->> 'scope' not in ('current','past','any')
        or not private.strategy_filter_group_is_valid(
          child -> 'predicate', 'employment', child ->> 'scope', p_depth + 1
        )
        or (
          select pg_catalog.count(*)
          from private.strategy_filter_leaf_ids(child -> 'predicate')
        ) not between 2 and 20 then
        return false;
      end if;
    elsif not private.strategy_filter_leaf_is_valid(
      child,
      true,
      case when p_context = 'employment' then p_scope else null end
    ) then
      return false;
    end if;
  end loop;
  return true;
end
$function$;

create function private.strategy_filter_all_ids(p_node jsonb)
returns table (item_key text)
language plpgsql
immutable
set search_path = ''
as $function$
declare
  child jsonb;
begin
  item_key := p_node ->> 'id';
  return next;
  if p_node ->> 'kind' in ('all','any') then
    for child in
      select item.value
      from pg_catalog.jsonb_array_elements(p_node -> 'children') item(value)
    loop
      return query select nested.item_key
      from private.strategy_filter_all_ids(child) as nested;
    end loop;
  elsif p_node ->> 'kind' in ('same_employment','same_employment_hard') then
    return query select nested.item_key
    from private.strategy_filter_all_ids(p_node -> 'predicate') as nested;
  end if;
end
$function$;

create function private.strategy_hard_leaf_is_eligible(
  p_group jsonb,
  p_leaf_id text,
  p_all_ancestors boolean default true
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  child jsonb;
  all_path boolean := p_all_ancestors and p_group ->> 'kind' = 'all';
begin
  for child in
    select item.value
    from pg_catalog.jsonb_array_elements(p_group -> 'children') item(value)
  loop
    if child ->> 'kind' in ('all','any') then
      if private.strategy_hard_leaf_is_eligible(child, p_leaf_id, all_path) then
        return true;
      end if;
    elsif child ->> 'id' = p_leaf_id then
      return all_path;
    end if;
  end loop;
  return false;
end
$function$;

create function private.strategy_filters_v1_is_valid(p_filters jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  hard_clause jsonb;
  hard_id text;
  hard_count integer;
  leaf_count integer;
begin
  if not private.strategy_json_has_exact_keys(
    p_filters, array['schemaVersion','root','hardConstraints']::text[]
  ) or p_filters -> 'schemaVersion' <> '1'::jsonb
    or pg_catalog.jsonb_typeof(p_filters -> 'hardConstraints') <> 'array'
    or pg_catalog.jsonb_array_length(p_filters -> 'hardConstraints') > 20
    or not private.strategy_filter_group_is_valid(
      p_filters -> 'root', 'document', null, 1
    ) then
    return false;
  end if;

  for hard_clause in
    select item.value
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      as item(value)
  loop
    if hard_clause ->> 'kind' = 'same_employment_hard' then
      if not private.strategy_json_has_exact_keys(
        hard_clause,
        array['id','kind','scope','predicate','hardLeafIds']::text[]
      ) or (hard_clause ->> 'id') !~ '^[a-z][a-z0-9_]{0,63}$'
        or hard_clause ->> 'scope' not in ('current','past','any')
        or not private.strategy_filter_group_is_valid(
          hard_clause -> 'predicate', 'employment',
          hard_clause ->> 'scope', 2
        )
        or pg_catalog.jsonb_typeof(hard_clause -> 'hardLeafIds') <> 'array'
        or pg_catalog.jsonb_array_length(hard_clause -> 'hardLeafIds')
          not between 1 and 20
        or (
          select pg_catalog.count(*)
          from private.strategy_filter_leaf_ids(
            hard_clause -> 'predicate'
          )
        ) not between 1 and 20 then
        return false;
      end if;
      for hard_id in
        select value
        from pg_catalog.jsonb_array_elements_text(
          hard_clause -> 'hardLeafIds'
        ) as item(value)
      loop
        if hard_id !~ '^[a-z][a-z0-9_]{0,63}$'
          or not private.strategy_hard_leaf_is_eligible(
            hard_clause -> 'predicate', hard_id
          ) then
          return false;
        end if;
      end loop;
      if (
        select pg_catalog.count(*)
        from pg_catalog.jsonb_array_elements_text(
          hard_clause -> 'hardLeafIds'
        ) as item(value)
      ) <> (
        select pg_catalog.count(distinct item.value)
        from pg_catalog.jsonb_array_elements_text(
          hard_clause -> 'hardLeafIds'
        ) as item(value)
      ) then
        return false;
      end if;
      if exists (
        select 1
        from (
          select item.value,
            pg_catalog.lag(item.value) over (
              order by item.ordinality
            ) as prior
          from pg_catalog.jsonb_array_elements_text(
            hard_clause -> 'hardLeafIds'
          ) with ordinality as item(value, ordinality)
        ) ordered
        where ordered.prior is not null
          and ordered.prior collate "C" >= ordered.value collate "C"
      ) then
        return false;
      end if;
    elsif not private.strategy_filter_leaf_is_valid(
      hard_clause, false, null
    ) or (
      hard_clause ->> 'field' in (
        'current_title', 'past_title', 'any_title',
        'current_company_name', 'past_company_name', 'any_company_name',
        'current_company_domain', 'past_company_domain', 'any_company_domain',
        'current_company_industry', 'past_company_industry',
        'any_company_industry', 'current_company_type',
        'current_company_headcount', 'current_role_tenure',
        'current_role_is_primary'
      ) and (
        hard_clause ->> 'kind' not in ('text','set','radius')
        or coalesce(hard_clause ->> 'polarity', '') = 'include'
        or coalesce(hard_clause ->> 'relation', '') = 'within'
      )
    ) then
      return false;
    end if;
  end loop;

  select pg_catalog.count(*)::integer into leaf_count
  from (
    select item_key from private.strategy_filter_leaf_ids(p_filters -> 'root')
    union all
    select leaves.item_key
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      as clause(value)
    cross join lateral private.strategy_filter_leaf_ids(clause.value) as leaves
  ) as all_leaves;
  select pg_catalog.count(*)::integer into hard_count
  from (
    select clause.value ->> 'id' as item_key
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      as clause(value)
    where clause.value ->> 'kind' <> 'same_employment_hard'
    union all
    select hard.value
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      as clause(value)
    cross join lateral pg_catalog.jsonb_array_elements_text(
      clause.value -> 'hardLeafIds'
    ) as hard(value)
    where clause.value ->> 'kind' = 'same_employment_hard'
  ) as hard_ids;
  if leaf_count not between 1 and 40 or hard_count > 20 then
    return false;
  end if;

  if exists (
    select 1
    from (
      select root_scope.scope_name
      from private.strategy_filter_document_scopes(
        p_filters -> 'root'
      ) as root_scope
      union all
      select clause.value ->> 'scope'
      from pg_catalog.jsonb_array_elements(
        p_filters -> 'hardConstraints'
      ) as clause(value)
      where clause.value ->> 'kind' = 'same_employment_hard'
    ) scopes
    group by scopes.scope_name
    having pg_catalog.count(*) > 1
  ) then
    return false;
  end if;

  if (
    select pg_catalog.count(*)
    from (
      select item_key from private.strategy_filter_all_ids(p_filters -> 'root')
      union all
      select ids.item_key
      from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
        as clause(value)
      cross join lateral private.strategy_filter_all_ids(clause.value) as ids
    ) all_ids
  ) <> (
    select pg_catalog.count(distinct item_key)
    from (
      select item_key from private.strategy_filter_all_ids(p_filters -> 'root')
      union all
      select ids.item_key
      from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
        as clause(value)
      cross join lateral private.strategy_filter_all_ids(clause.value) as ids
    ) all_ids
  ) then
    return false;
  end if;

  return true;
exception when others then
  return false;
end
$function$;

create function private.strategy_criteria_v1_is_valid(
  p_criteria jsonb,
  p_filters jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $function$
declare
  criterion jsonb;
  ordinal integer := 0;
  magnitude integer;
  expected_label text;
  expected_hard_count integer;
  referenced_hard_count integer;
begin
  if not private.strategy_filters_v1_is_valid(p_filters)
    or not private.strategy_json_has_exact_keys(
      p_criteria, array['schemaVersion','items']::text[]
    )
    or p_criteria -> 'schemaVersion' <> '1'::jsonb
    or pg_catalog.jsonb_typeof(p_criteria -> 'items') <> 'array'
    or pg_catalog.jsonb_array_length(p_criteria -> 'items') not between 1 and 20
  then
    return false;
  end if;

  for criterion in
    select item.value
    from pg_catalog.jsonb_array_elements(p_criteria -> 'items')
      with ordinality as item(value, position)
    order by item.position
  loop
    if not private.strategy_json_has_exact_keys(
      criterion,
      array[
        'id','label','description','effect','magnitude','weightLabel',
        'hardConstraintFilterIds','ordinal'
      ]::text[]
    ) or (criterion ->> 'id') !~ '^[a-z][a-z0-9_]{0,63}$'
      or pg_catalog.jsonb_typeof(criterion -> 'label') <> 'string'
      or pg_catalog.jsonb_typeof(criterion -> 'description') <> 'string'
      or pg_catalog.normalize(criterion ->> 'label', 'NFC')
        <> criterion ->> 'label'
      or pg_catalog.normalize(criterion ->> 'description', 'NFC')
        <> criterion ->> 'description'
      or pg_catalog.btrim(criterion ->> 'label') <> criterion ->> 'label'
      or pg_catalog.btrim(criterion ->> 'description')
        <> criterion ->> 'description'
      or pg_catalog.char_length(criterion ->> 'label') not between 1 and 120
      or pg_catalog.char_length(criterion ->> 'description')
        not between 1 and 500
      or (criterion ->> 'label') ~ '[[:cntrl:]]'
      or (criterion ->> 'description') ~ '[[:cntrl:]]'
      or (criterion ->> 'label')
        ~ '(\(\.\)|\[\.\]|\(!\)|=>|=<|\||(^|[^a-z0-9_])[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+([^a-z0-9_]|$))'
      or (criterion ->> 'description')
        ~ '(\(\.\)|\[\.\]|\(!\)|=>|=<|\||(^|[^a-z0-9_])[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+([^a-z0-9_]|$))'
      or criterion ->> 'effect' not in ('positive','penalty','hard_exclude')
      or pg_catalog.jsonb_typeof(criterion -> 'ordinal') <> 'number'
      or (criterion ->> 'ordinal')::integer <> ordinal
      or pg_catalog.jsonb_typeof(
        criterion -> 'hardConstraintFilterIds'
      ) <> 'array'
      or pg_catalog.jsonb_array_length(
        criterion -> 'hardConstraintFilterIds'
      ) > 20 then
      return false;
    end if;

    if exists (
      select 1
      from (
        select hard.value,
          pg_catalog.lag(hard.value) over (
            order by hard.ordinality
          ) as prior
        from pg_catalog.jsonb_array_elements_text(
          criterion -> 'hardConstraintFilterIds'
        ) with ordinality as hard(value, ordinality)
      ) ordered
      where ordered.prior is not null
        and ordered.prior collate "C" >= ordered.value collate "C"
    ) then
      return false;
    end if;

    if criterion ->> 'effect' = 'hard_exclude' then
      if criterion -> 'magnitude' <> 'null'::jsonb
        or criterion -> 'weightLabel' <> 'null'::jsonb
        or pg_catalog.jsonb_array_length(
          criterion -> 'hardConstraintFilterIds'
        ) < 1 then
        return false;
      end if;
    else
      if pg_catalog.jsonb_typeof(criterion -> 'magnitude') <> 'number'
        or (criterion ->> 'magnitude')::integer not between 1 and 3
        or (criterion ->> 'magnitude')::numeric
          <> (criterion ->> 'magnitude')::integer
        or pg_catalog.jsonb_array_length(
          criterion -> 'hardConstraintFilterIds'
        ) <> 0 then
        return false;
      end if;
      magnitude := (criterion ->> 'magnitude')::integer;
      expected_label := case magnitude
        when 1 then 'low'
        when 2 then 'medium'
        when 3 then case criterion ->> 'effect'
          when 'penalty' then 'heavy' else 'high' end
      end;
      if criterion ->> 'weightLabel' is distinct from expected_label then
        return false;
      end if;
    end if;
    ordinal := ordinal + 1;
  end loop;

  if not exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_criteria -> 'items') item(value)
    where item.value ->> 'effect' = 'positive'
  ) or (
    select pg_catalog.count(*)
    from pg_catalog.jsonb_array_elements(p_criteria -> 'items') item(value)
  ) <> (
    select pg_catalog.count(distinct item.value ->> 'id')
    from pg_catalog.jsonb_array_elements(p_criteria -> 'items') item(value)
  ) then
    return false;
  end if;

  select pg_catalog.count(*)::integer into expected_hard_count
  from (
    select clause.value ->> 'id' as item_key
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      clause(value)
    where clause.value ->> 'kind' <> 'same_employment_hard'
    union all
    select hard.value
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      clause(value)
    cross join lateral pg_catalog.jsonb_array_elements_text(
      clause.value -> 'hardLeafIds'
    ) hard(value)
    where clause.value ->> 'kind' = 'same_employment_hard'
  ) expected;

  select pg_catalog.count(*)::integer into referenced_hard_count
  from pg_catalog.jsonb_array_elements(p_criteria -> 'items') criterion(value)
  cross join lateral pg_catalog.jsonb_array_elements_text(
    criterion.value -> 'hardConstraintFilterIds'
  ) hard(value);

  if expected_hard_count <> referenced_hard_count
    or exists (
      select 1
      from (
        select clause.value ->> 'id' as item_key
        from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
          clause(value)
        where clause.value ->> 'kind' <> 'same_employment_hard'
        union all
        select hard.value
        from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
          clause(value)
        cross join lateral pg_catalog.jsonb_array_elements_text(
          clause.value -> 'hardLeafIds'
        ) hard(value)
        where clause.value ->> 'kind' = 'same_employment_hard'
      ) expected
      left join lateral (
        select pg_catalog.count(*) as matches
        from pg_catalog.jsonb_array_elements(p_criteria -> 'items') criterion(value)
        cross join lateral pg_catalog.jsonb_array_elements_text(
          criterion.value -> 'hardConstraintFilterIds'
        ) hard(value)
        where hard.value = expected.item_key
      ) referenced on true
      where referenced.matches <> 1
    ) then
    return false;
  end if;
  return true;
exception when others then
  return false;
end
$function$;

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
  expected_count integer;
begin
  if not private.strategy_criteria_v1_is_valid(p_criteria, p_filters)
    or not private.strategy_json_has_exact_keys(
      p_grounding, array['schemaVersion','entries']::text[]
    )
    or p_grounding -> 'schemaVersion' <> '1'::jsonb
    or pg_catalog.jsonb_typeof(p_grounding -> 'entries') <> 'array' then
    return false;
  end if;

  select pg_catalog.count(*)::integer into expected_count
  from (
    select 'filters'::text as block_kind, item_key
    from private.strategy_filter_leaf_ids(p_filters -> 'root')
    union all
    select 'filters', leaves.item_key
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      clause(value)
    cross join lateral private.strategy_filter_leaf_ids(clause.value) leaves
    union all
    select 'criteria', item.value ->> 'id'
    from pg_catalog.jsonb_array_elements(p_criteria -> 'items') item(value)
  ) expected;

  if pg_catalog.jsonb_array_length(p_grounding -> 'entries')
    <> expected_count then
    return false;
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_grounding -> 'entries')
      with ordinality as current_entry(value, ordinality)
    join pg_catalog.jsonb_array_elements(p_grounding -> 'entries')
      with ordinality as previous_entry(value, ordinality)
      on previous_entry.ordinality + 1 = current_entry.ordinality
    where previous_entry.value ->> 'block' = 'criteria'
        and current_entry.value ->> 'block' = 'filters'
      or (
        previous_entry.value ->> 'block' = current_entry.value ->> 'block'
        and (previous_entry.value ->> 'itemKey') collate "C"
          >= (current_entry.value ->> 'itemKey') collate "C"
      )
  ) then
    return false;
  end if;

  for entry in
    select item.value
    from pg_catalog.jsonb_array_elements(p_grounding -> 'entries') item(value)
  loop
    if not private.strategy_json_has_exact_keys(
      entry, array['block','itemKey','sources']::text[]
    ) or entry ->> 'block' not in ('filters','criteria')
      or (entry ->> 'itemKey') !~ '^[a-z][a-z0-9_]{0,63}$'
      or pg_catalog.jsonb_typeof(entry -> 'sources') <> 'array'
      or pg_catalog.jsonb_array_length(entry -> 'sources') not between 1 and 20
    then
      return false;
    end if;
    for source in
      select item.value
      from pg_catalog.jsonb_array_elements(entry -> 'sources') item(value)
    loop
      if not private.strategy_json_has_exact_keys(
        source, array['sourceKind','sourceKey','contentChecksum']::text[]
      ) or source ->> 'sourceKind' not in (
        'role_brain_item','company_brain_item'
      ) or source ->> 'sourceKey' !~
        '^(role|company)_source_[0-9]{3}$'
        or source ->> 'contentChecksum' !~ '^[0-9a-f]{64}$' then
        return false;
      end if;
    end loop;
    if (
      select pg_catalog.count(*)
      from pg_catalog.jsonb_array_elements(entry -> 'sources') source(value)
    ) <> (
      select pg_catalog.count(distinct pg_catalog.jsonb_build_array(
        source.value ->> 'sourceKind', source.value ->> 'sourceKey',
        source.value ->> 'contentChecksum'
      ))
      from pg_catalog.jsonb_array_elements(entry -> 'sources') source(value)
    ) then
      return false;
    end if;
  end loop;

  if exists (
    select 1
    from (
      select 'filters'::text as block_kind, item_key
      from private.strategy_filter_leaf_ids(p_filters -> 'root')
      union all
      select 'filters', leaves.item_key
      from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
        clause(value)
      cross join lateral private.strategy_filter_leaf_ids(clause.value) leaves
      union all
      select 'criteria', item.value ->> 'id'
      from pg_catalog.jsonb_array_elements(p_criteria -> 'items') item(value)
    ) expected
    left join lateral (
      select pg_catalog.count(*) as matches
      from pg_catalog.jsonb_array_elements(p_grounding -> 'entries') entry(value)
      where entry.value ->> 'block' = expected.block_kind
        and entry.value ->> 'itemKey' = expected.item_key
    ) grounded on true
    where grounded.matches <> 1
  ) then
    return false;
  end if;
  return true;
exception when others then
  return false;
end
$function$;

create function private.strategy_generated_coordinates_are_grounded(
  p_filters jsonb,
  p_grounding jsonb,
  p_role_brain_version_id uuid,
  p_company_brain_version_id uuid
)
returns boolean
language sql
stable
strict
set search_path = ''
as $function$
  with coordinate_leaves as (
    select leaf.value
    from pg_catalog.jsonb_path_query(
      p_filters,
      '$.** ? (@.kind == "radius" && @.center.kind == "coordinates")'
        ::pg_catalog.jsonpath
    ) as leaf(value)
  ), grounding_sources as (
    select entry.value ->> 'itemKey' as item_key, source.value as source
    from pg_catalog.jsonb_array_elements(p_grounding -> 'entries')
      as entry(value)
    cross join lateral pg_catalog.jsonb_array_elements(
      entry.value -> 'sources'
    ) as source(value)
    where entry.value ->> 'block' = 'filters'
  ), role_aliases as (
    select 'role_source_' || pg_catalog.lpad(
        pg_catalog.row_number() over (order by
          pg_catalog.array_position(array[
            'must_have','nice_to_have','anti_pattern','target_company',
            'target_background','salary_band','location_rule','seniority',
            'selling_point'
          ]::text[], item_row.section), item_row.ordinal, item_row.id
        )::text, 3, '0'
      ) as source_key,
      case when private.strategy_brain_coordinates_are_valid(
        item_row.structured_value_json
      ) then (item_row.structured_value_json ->> 'latitude')::numeric end
        as latitude,
      case when private.strategy_brain_coordinates_are_valid(
        item_row.structured_value_json
      ) then (item_row.structured_value_json ->> 'longitude')::numeric end
        as longitude
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = p_role_brain_version_id
  ), company_aliases as (
    select 'company_source_' || pg_catalog.lpad(
        pg_catalog.row_number() over (order by
          pg_catalog.array_position(array[
            'what_they_do','stage_and_funding','competitor','talent_source',
            'selling_point'
          ]::text[], item_row.section), item_row.ordinal, item_row.id
        )::text, 3, '0'
      ) as source_key,
      case when private.strategy_brain_coordinates_are_valid(
        item_row.structured_value_json
      ) then (item_row.structured_value_json ->> 'latitude')::numeric end
        as latitude,
      case when private.strategy_brain_coordinates_are_valid(
        item_row.structured_value_json
      ) then (item_row.structured_value_json ->> 'longitude')::numeric end
        as longitude
    from app.company_brain_items as item_row
    where item_row.company_brain_version_id = p_company_brain_version_id
  )
  select not exists (
    select 1
    from coordinate_leaves as coordinate_leaf
    where not exists (
      select 1
      from grounding_sources as grounded
      left join role_aliases as role_alias
        on grounded.source ->> 'sourceKind' = 'role_brain_item'
        and role_alias.source_key = grounded.source ->> 'sourceKey'
      left join company_aliases as company_alias
        on grounded.source ->> 'sourceKind' = 'company_brain_item'
        and company_alias.source_key = grounded.source ->> 'sourceKey'
      where grounded.item_key = coordinate_leaf.value ->> 'id'
        and (
          (
            role_alias.source_key is not null
            and role_alias.latitude
              = (coordinate_leaf.value -> 'center' ->> 'latitude')::numeric
            and role_alias.longitude
              = (coordinate_leaf.value -> 'center' ->> 'longitude')::numeric
          )
          or (
            company_alias.source_key is not null
            and company_alias.latitude
              = (coordinate_leaf.value -> 'center' ->> 'latitude')::numeric
            and company_alias.longitude
              = (coordinate_leaf.value -> 'center' ->> 'longitude')::numeric
          )
        )
    )
  )
$function$;

create function private.strategy_generated_anti_patterns_are_grounded(
  p_criteria jsonb,
  p_grounding jsonb,
  p_role_brain_version_id uuid
)
returns boolean
language sql
stable
strict
set search_path = ''
as $function$
  with role_aliases as (
    select item_row.id, item_row.section,
      private.strategy_sha256(item_row.display_text) as content_checksum,
      'role_source_' || pg_catalog.lpad(
        pg_catalog.row_number() over (order by
          pg_catalog.array_position(array[
            'must_have','nice_to_have','anti_pattern','target_company',
            'target_background','salary_band','location_rule','seniority',
            'selling_point'
          ]::text[], item_row.section), item_row.ordinal, item_row.id
        )::text, 3, '0'
      ) as source_key
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = p_role_brain_version_id
  )
  select not exists (
    select 1
    from role_aliases as anti_pattern
    where anti_pattern.section = 'anti_pattern'
      and not exists (
        select 1
        from pg_catalog.jsonb_array_elements(
          p_criteria -> 'items'
        ) criterion(value)
        join lateral pg_catalog.jsonb_array_elements(
          p_grounding -> 'entries'
        ) entry(value)
          on entry.value ->> 'block' = 'criteria'
          and entry.value ->> 'itemKey' = criterion.value ->> 'id'
        cross join lateral pg_catalog.jsonb_array_elements(
          entry.value -> 'sources'
        ) source(value)
        where criterion.value ->> 'effect' in ('penalty','hard_exclude')
          and source.value ->> 'sourceKind' = 'role_brain_item'
          and source.value ->> 'sourceKey' = anti_pattern.source_key
          and source.value ->> 'contentChecksum'
            = anti_pattern.content_checksum
      )
  )
$function$;

create function private.render_strategy_filter_leaf(p_leaf jsonb)
returns text
language plpgsql
immutable
strict
set search_path = ''
as $function$
declare
  label text;
  rendered_values text;
  center_value text;
begin
  label := case p_leaf ->> 'field'
    when 'any_company_domain' then 'company domain in any employment'
    when 'any_company_industry' then 'company industry in any employment'
    when 'any_company_name' then 'company in any employment'
    when 'any_title' then 'title in any employment'
    when 'current_company_domain' then 'current company domain'
    when 'current_company_headcount' then 'current company headcount'
    when 'current_company_industry' then 'current company industry'
    when 'current_company_name' then 'current company'
    when 'current_company_type' then 'current company type'
    when 'current_role_description' then 'current role description'
    when 'current_role_is_primary' then 'current role is primary'
    when 'current_role_tenure' then 'current role tenure'
    when 'current_title' then 'current title'
    when 'headline' then 'headline'
    when 'past_company_domain' then 'past company domain'
    when 'past_company_industry' then 'past company industry'
    when 'past_company_name' then 'past company'
    when 'past_title' then 'past title'
    when 'person_city' then 'city'
    when 'person_country' then 'country'
    when 'person_location' then 'location'
    when 'person_region' then 'region'
    when 'profile_summary' then 'profile summary'
    when 'skill' then 'skill'
  end;
  if p_leaf ->> 'kind' = 'text' then
    return label || ' ' || case (p_leaf ->> 'polarity')
      when 'exclude' then 'excludes phrase'
      else case (p_leaf ->> 'match')
        when 'phrase' then 'includes phrase' else 'includes all words' end
    end || ' ' || pg_catalog.to_jsonb(p_leaf ->> 'value')::text;
  elsif p_leaf ->> 'kind' = 'set' then
    select pg_catalog.string_agg(item.value::text, ', ' order by item.ordinality)
    into rendered_values
    from pg_catalog.jsonb_array_elements(p_leaf -> 'values')
      with ordinality item(value, ordinality);
    return label || ' ' || case (p_leaf ->> 'polarity')
      when 'include' then 'is any of ' else 'is none of ' end || rendered_values;
  elsif p_leaf ->> 'kind' = 'integer_bound' then
    return label || ' ' || (p_leaf ->> 'comparison') || ' '
      || (p_leaf ->> 'value');
  elsif p_leaf ->> 'kind' = 'tenure_months' then
    return label || ' ' || (p_leaf ->> 'comparison') || ' '
      || (p_leaf ->> 'months') || ' months';
  elsif p_leaf ->> 'kind' = 'radius' then
    center_value := case (p_leaf -> 'center' ->> 'kind')
      when 'label' then pg_catalog.to_jsonb(
        p_leaf -> 'center' ->> 'value'
      )::text
      else (p_leaf -> 'center' ->> 'latitude') || ','
        || (p_leaf -> 'center' ->> 'longitude')
    end;
    return label || ' is ' || (p_leaf ->> 'relation') || ' '
      || (p_leaf ->> 'radiusKm') || ' km of ' || center_value;
  end if;
  return label;
end
$function$;

create function private.render_strategy_filter_group(
  p_group jsonb,
  p_employment boolean default false
)
returns text
language plpgsql
immutable
strict
set search_path = ''
as $function$
declare
  child jsonb;
  rendered text := '';
  separator text := '';
begin
  for child in
    select item.value
    from pg_catalog.jsonb_array_elements(p_group -> 'children')
      with ordinality item(value, position)
    order by item.position
  loop
    rendered := rendered || separator || case
      when child ->> 'kind' in ('all','any')
        then private.render_strategy_filter_group(child, p_employment)
      when child ->> 'kind' = 'same_employment'
        then 'same ' || (child ->> 'scope') || ' employment '
          || private.render_strategy_filter_group(child -> 'predicate', true)
      else private.render_strategy_filter_leaf(child)
    end;
    separator := case p_group ->> 'kind' when 'all' then ' AND ' else ' OR ' end;
  end loop;
  return '(' || rendered || ')';
end
$function$;

create function private.render_strategy_filters_v1(p_filters jsonb)
returns text
language plpgsql
immutable
strict
set search_path = ''
as $function$
declare
  clause jsonb;
  rendered text;
begin
  rendered := 'Targeting: '
    || private.render_strategy_filter_group(p_filters -> 'root');
  for clause in
    select item.value
    from pg_catalog.jsonb_array_elements(p_filters -> 'hardConstraints')
      with ordinality item(value, position)
    order by item.position
  loop
    rendered := rendered || E'\nHard constraint: ' || case
      when clause ->> 'kind' = 'same_employment_hard'
        then 'same ' || (clause ->> 'scope') || ' employment '
          || private.render_strategy_filter_group(clause -> 'predicate', true)
          || ' [hard: ' || (
            select pg_catalog.string_agg(value, ', ' order by ordinality)
            from pg_catalog.jsonb_array_elements_text(
              clause -> 'hardLeafIds'
            ) with ordinality as item(value, ordinality)
          ) || ']'
      else private.render_strategy_filter_leaf(clause)
    end;
  end loop;
  return rendered;
end
$function$;

create function private.render_strategy_criteria_v1(p_criteria jsonb)
returns text
language sql
immutable
strict
set search_path = ''
as $function$
  select pg_catalog.string_agg(
    item.ordinality::text || '. [' || case item.value ->> 'effect'
      when 'hard_exclude' then 'hard exclude: ' || (
        select pg_catalog.string_agg(hard.value, ', ' order by hard.ordinality)
        from pg_catalog.jsonb_array_elements_text(
          item.value -> 'hardConstraintFilterIds'
        ) with ordinality hard(value, ordinality)
      )
      else (item.value ->> 'effect') || ': '
        || (item.value ->> 'weightLabel')
    end || '] ' || (item.value ->> 'label') || ' — '
      || (item.value ->> 'description'),
    E'\n' order by item.ordinality
  )
  from pg_catalog.jsonb_array_elements(p_criteria -> 'items')
    with ordinality item(value, ordinality)
$function$;

create function private.strategy_legacy_snapshot_checksum(
  p_strategy_version_id uuid
)
returns text
language sql
stable
strict
set search_path = ''
as $function$
  select private.strategy_sha256(snapshot.value::text)
  from app.strategy_versions as version_row
  cross join lateral (
    select pg_catalog.jsonb_build_object(
      'schemaTag', 'legacy-strategy-v1-snapshot',
      'versionId', version_row.id,
      'strategyId', version_row.strategy_id,
      'versionNumber', version_row.version_number,
      'parentVersionId', version_row.parent_version_id,
      'source', version_row.source,
      'roleBrainVersionId', version_row.role_brain_version_id,
      'companyBrainVersionId', version_row.company_brain_version_id,
      'filtersJson', version_row.filters_json,
      'criteria', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'id', criterion_row.id,
            'criterionKey', criterion_row.criterion_key,
            'label', criterion_row.label,
            'description', criterion_row.description,
            'effect', criterion_row.effect,
            'weightLabel', criterion_row.weight_label,
            'weight', criterion_row.weight,
            'ordinal', criterion_row.ordinal,
            'sourceRoleBrainItemKey',
              criterion_row.source_role_brain_item_key
          ) order by criterion_row.ordinal,
            criterion_row.criterion_key collate "C", criterion_row.id
        )
        from app.strategy_criteria as criterion_row
        where criterion_row.strategy_version_id = version_row.id
      ), '[]'::jsonb)
    ) as value
  ) snapshot
  where version_row.id = p_strategy_version_id
    and version_row.schema_version = 1
$function$;

create function private.strategy_criteria_json_from_rows(
  p_strategy_version_id uuid
)
returns jsonb
language sql
stable
strict
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'items', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', criterion_row.criterion_key,
        'label', criterion_row.label,
        'description', criterion_row.description,
        'effect', criterion_row.effect,
        'magnitude', case when criterion_row.weight is null then null
          else criterion_row.weight::integer end,
        'weightLabel', criterion_row.weight_label,
        'hardConstraintFilterIds',
          pg_catalog.to_jsonb(criterion_row.hard_constraint_filter_ids),
        'ordinal', criterion_row.ordinal
      ) order by criterion_row.ordinal
    ), '[]'::jsonb)
  )
  from app.strategy_criteria as criterion_row
  where criterion_row.strategy_version_id = p_strategy_version_id
$function$;

create function private.strategy_grounding_json_from_rows(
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
    from app.strategy_versions as version_row
    where version_row.id = p_strategy_version_id
  ),
  role_aliases as (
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
    from app.role_brain_items as item_row
    cross join version_scope
    where item_row.role_brain_version_id
      = version_scope.role_brain_version_id
  ),
  company_aliases as (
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
    from app.company_brain_items as item_row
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
            else company_alias.source_key
          end,
          'contentChecksum', source_row.content_checksum
        ) order by source_row.source_ordinal
      ) as sources
    from app.strategy_content_sources as source_row
    left join role_aliases as role_alias
      on role_alias.id = source_row.role_brain_item_id
    left join company_aliases as company_alias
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
  expected_item_count integer;
  actual_item_count integer;
begin
  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = p_strategy_version_id;

  if version_record.id is null or version_record.schema_version = 1 then
    return;
  end if;

  if version_record.schema_version <> 2
    or version_record.filters_schema_version <> 1
    or version_record.criteria_schema_version <> 1
    or version_record.mapping_contract_id
      <> 'crust-person-search-2025-11-01.strategy-filters-v1'
    or version_record.role_id is null
    or version_record.company_id is null
    or version_record.role_brain_id is null
    or version_record.company_brain_id is null
    or version_record.company_brain_version_id is null
    or version_record.content_checksum !~ '^[0-9a-f]{64}$'
    or version_record.grounding_checksum !~ '^[0-9a-f]{64}$'
    or version_record.generation_prompt is not null
    or (
      version_record.version_number = 1
      and version_record.parent_version_id is not null
    )
    or (
      version_record.version_number > 1
      and not exists (
        select 1
        from app.strategy_versions as parent_row
        where parent_row.id = version_record.parent_version_id
          and parent_row.strategy_id = version_record.strategy_id
          and parent_row.version_number = version_record.version_number - 1
      )
    ) then
    raise exception using errcode = '23514',
      message = 'Strategy schema-v2 version metadata is invalid.';
  end if;

  criteria_json := private.strategy_criteria_json_from_rows(
    version_record.id
  );
  if not private.strategy_criteria_v1_is_valid(
    criteria_json, version_record.filters_json
  )
    or version_record.filters_display_text is distinct from
      private.render_strategy_filters_v1(version_record.filters_json)
    or version_record.criteria_display_text is distinct from
      private.render_strategy_criteria_v1(criteria_json)
    or version_record.content_checksum is distinct from
      private.strategy_content_checksum(
        version_record.filters_json, criteria_json
      ) then
    raise exception using errcode = '23514',
      message = 'Strategy schema-v2 canonical content is invalid.';
  end if;

  select pg_catalog.count(*)::integer into expected_item_count
  from (
    select item_key
    from private.strategy_filter_leaf_ids(version_record.filters_json -> 'root')
    union all
    select leaves.item_key
    from pg_catalog.jsonb_array_elements(
      version_record.filters_json -> 'hardConstraints'
    ) clause(value)
    cross join lateral private.strategy_filter_leaf_ids(clause.value) leaves
    union all
    select item.value ->> 'id'
    from pg_catalog.jsonb_array_elements(criteria_json -> 'items') item(value)
  ) expected;

  select pg_catalog.count(*)::integer into actual_item_count
  from (
    select source_row.block_kind, source_row.item_key
    from app.strategy_content_sources as source_row
    where source_row.strategy_version_id = version_record.id
    group by source_row.block_kind, source_row.item_key
  ) actual;

  if actual_item_count <> expected_item_count
    or exists (
      select 1
      from app.strategy_content_sources as source_row
      where source_row.strategy_version_id = version_record.id
        and (
          source_row.source_kind not in (
            'role_brain_item','company_brain_item'
          )
          or (
            source_row.source_kind = 'role_brain_item'
            and (
              source_row.role_brain_version_id is distinct from
                version_record.role_brain_version_id
              or source_row.content_checksum is distinct from (
                select private.strategy_sha256(item_row.display_text)
                from app.role_brain_items as item_row
                where item_row.id = source_row.role_brain_item_id
                  and item_row.role_brain_version_id
                    = source_row.role_brain_version_id
              )
            )
          )
          or (
            source_row.source_kind = 'company_brain_item'
            and (
              source_row.company_brain_version_id is distinct from
                version_record.company_brain_version_id
              or source_row.content_checksum is distinct from (
                select private.strategy_sha256(item_row.display_text)
                from app.company_brain_items as item_row
                where item_row.id = source_row.company_brain_item_id
                  and item_row.company_brain_version_id
                    = source_row.company_brain_version_id
              )
            )
          )
        )
    )
    or exists (
      select 1
      from (
        select source_row.block_kind, source_row.item_key,
          pg_catalog.count(*) as source_count,
          pg_catalog.min(source_row.source_ordinal) as minimum_ordinal,
          pg_catalog.max(source_row.source_ordinal) as maximum_ordinal
        from app.strategy_content_sources as source_row
        where source_row.strategy_version_id = version_record.id
        group by source_row.block_kind, source_row.item_key
      ) grouped
      where grouped.minimum_ordinal <> 0
        or grouped.maximum_ordinal <> grouped.source_count - 1
    ) then
    raise exception using errcode = '23514',
      message = 'Strategy schema-v2 source coverage is invalid.';
  end if;

  grounding_json := private.strategy_grounding_json_from_rows(
    version_record.id
  );
  if not private.strategy_grounding_v1_is_valid(
    grounding_json, version_record.filters_json, criteria_json
  ) or version_record.grounding_checksum is distinct from
    private.strategy_grounding_checksum(grounding_json) then
    raise exception using errcode = '23514',
      message = 'Strategy schema-v2 grounding checksum is invalid.';
  end if;

  if version_record.creation_channel = 'brain_generation' and (
    version_record.source <> 'brain_generated'::app.strategy_version_source
    or version_record.ai_run_id is null
    or version_record.created_by_member_id is not null
    or version_record.change_reason is not null
    or not private.strategy_generated_coordinates_are_grounded(
      version_record.filters_json,
      grounding_json,
      version_record.role_brain_version_id,
      version_record.company_brain_version_id
    )
    or not private.strategy_generated_anti_patterns_are_grounded(
      criteria_json,
      grounding_json,
      version_record.role_brain_version_id
    )
    or not exists (
      select 1
      from app.ai_runs as run_row
      join app.strategy_generation_jobs as detail_row
        on detail_row.job_run_id = run_row.job_run_id
        and detail_row.result_strategy_version_id = version_record.id
      where run_row.id = version_record.ai_run_id
        and run_row.capability = 'strategy_generation'
        and run_row.status = 'succeeded'::app.work_status
        and run_row.prompt_version_id = detail_row.prompt_version_id
        and detail_row.strategy_id = version_record.strategy_id
        and detail_row.requester_member_id
          = version_record.initiated_by_member_id
    )
  ) then
    raise exception using errcode = '23514',
      message = 'Generated Strategy provenance is invalid.';
  end if;
end
$function$;

create function private.validate_strategy_v2_version_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_table_name = 'strategy_versions' then
    perform private.validate_strategy_v2_version(new.id);
  elsif tg_table_name in ('strategy_criteria', 'strategy_content_sources') then
    perform private.validate_strategy_v2_version(new.strategy_version_id);
  else
    perform private.validate_strategy_v2_version(new.current_version_id);
  end if;
  return null;
end
$function$;

create constraint trigger strategy_versions_v2_aggregate_valid
after insert on app.strategy_versions
deferrable initially deferred
for each row execute function private.validate_strategy_v2_version_trigger();

create constraint trigger strategy_criteria_v2_aggregate_valid
after insert on app.strategy_criteria
deferrable initially deferred
for each row execute function private.validate_strategy_v2_version_trigger();

create constraint trigger strategy_content_sources_v2_aggregate_valid
after insert on app.strategy_content_sources
deferrable initially deferred
for each row execute function private.validate_strategy_v2_version_trigger();

create constraint trigger strategies_current_v2_aggregate_valid
after insert or update of current_version_id on app.strategies
deferrable initially deferred
for each row execute function private.validate_strategy_v2_version_trigger();

create function private.validate_strategy_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.approval_schema_version = 1 and not exists (
      select 1
      from app.strategy_versions as version_row
      where version_row.id = new.strategy_version_id
        and version_row.schema_version = 1
    ) then
    raise exception using errcode = '23514',
      message = 'Legacy Strategy approval provenance is invalid.';
  elsif new.approval_schema_version = 2 and not exists (
      select 1
      from app.strategy_versions as version_row
      where version_row.id = new.strategy_version_id
        and version_row.schema_version = 2
        and version_row.strategy_id = new.strategy_id
        and version_row.role_id = new.role_id
        and version_row.company_id = new.company_id
        and version_row.content_checksum = new.strategy_content_checksum
    ) then
    raise exception using errcode = '23514',
      message = 'Schema-v2 Strategy approval provenance is invalid.';
  end if;
  return new;
end
$function$;

create trigger strategy_approvals_validate
before insert on app.strategy_approvals
for each row execute function private.validate_strategy_approval();

alter table app.ai_runs
  add constraint ai_runs_strategy_generation_metadata_check check (
    capability <> 'strategy_generation'
    or (
      job_run_id is not null
      and execution_attempt_number between 1 and 6
      and usage_measurement_status is not null
      and cost_calculation_status is not null
      and tool_call_count = 0
    )
  );

create function private.protect_strategy_root()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'Strategy roots cannot be deleted.';
  end if;
  if row(new.id, new.role_id, new.company_id, new.created_at)
    is distinct from row(old.id, old.role_id, old.company_id, old.created_at)
    or new.lock_version <> old.lock_version + 1
    or new.updated_at < old.updated_at then
    raise exception using errcode = '55000',
      message = 'Strategy root identity and lock transitions are guarded.';
  end if;
  return new;
end
$function$;

create trigger strategies_guarded
before update or delete on app.strategies
for each row execute function private.protect_strategy_root();

create function private.protect_strategy_generation_job()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'Strategy generation details cannot be deleted.';
  end if;
  if row(
    new.job_run_id, new.strategy_id, new.role_id, new.company_id,
    new.base_strategy_version_id, new.base_snapshot_checksum,
    new.base_strategy_lock_version, new.role_brain_id,
    new.role_brain_version_id, new.role_brain_content_checksum,
    new.role_brain_lock_version, new.company_brain_id,
    new.company_brain_version_id, new.company_brain_content_checksum,
    new.company_brain_lock_version, new.requester_member_id,
    new.prompt_version_id, new.prompt_schema_hash, new.submission_policy_id,
    new.initial_outbox_event_id, new.predecessor_job_run_id,
    new.coverage_checksum, new.input_manifest_checksum, new.created_at
  ) is distinct from row(
    old.job_run_id, old.strategy_id, old.role_id, old.company_id,
    old.base_strategy_version_id, old.base_snapshot_checksum,
    old.base_strategy_lock_version, old.role_brain_id,
    old.role_brain_version_id, old.role_brain_content_checksum,
    old.role_brain_lock_version, old.company_brain_id,
    old.company_brain_version_id, old.company_brain_content_checksum,
    old.company_brain_lock_version, old.requester_member_id,
    old.prompt_version_id, old.prompt_schema_hash, old.submission_policy_id,
    old.initial_outbox_event_id, old.predecessor_job_run_id,
    old.coverage_checksum, old.input_manifest_checksum, old.created_at
  ) or old.result_strategy_version_id is not null
    or new.result_strategy_version_id is null then
    raise exception using errcode = '55000',
      message = 'Strategy generation intent and result are immutable.';
  end if;
  return new;
end
$function$;

create trigger strategy_generation_jobs_guarded
before update or delete on app.strategy_generation_jobs
for each row execute function private.protect_strategy_generation_job();

create function private.protect_strategy_submission_policy()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'Strategy submission policies cannot be deleted.';
  end if;
  if row(
    new.id, new.capability, new.version_number, new.daily_submission_limit,
    new.definition_hash, new.created_at
  ) is distinct from row(
    old.id, old.capability, old.version_number, old.daily_submission_limit,
    old.definition_hash, old.created_at
  ) or (
    old.activated_at is not null
    and new.activated_at is distinct from old.activated_at
  ) or (
    old.retired_at is not null
    and new.retired_at is distinct from old.retired_at
  ) or (old.activated_at is null and new.retired_at is not null) then
    raise exception using errcode = '55000',
      message = 'Strategy submission policy content and lifecycle are immutable.';
  end if;
  return new;
end
$function$;

create trigger strategy_ai_submission_policies_guarded
before update or delete on app.strategy_ai_submission_policies
for each row execute function private.protect_strategy_submission_policy();

create function private.protect_strategy_generation_job_run()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if old.job_type <> 'generate-strategy-v1' then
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
      message = 'Strategy generation job identity is immutable.';
  end if;
  return new;
end
$function$;

create trigger job_runs_strategy_generation_guarded
before update or delete on app.job_runs
for each row execute function private.protect_strategy_generation_job_run();

create function private.validate_strategy_idempotency_terminal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.scope ~ '^strategy\.(generate|generate_retry):'
    and exists (
      select 1
      from app.idempotency_records as record_row
      where record_row.id = new.id and record_row.status = 'processing'
    ) then
    raise exception using errcode = '23514',
      message = 'A4 idempotency claims cannot commit while processing.';
  end if;
  return null;
end
$function$;

create constraint trigger idempotency_records_strategy_terminal
after insert or update on app.idempotency_records
deferrable initially deferred
for each row execute function private.validate_strategy_idempotency_terminal();

create function private.validate_strategy_generation_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  affected_job_id uuid;
  job_record app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
begin
  if tg_table_name = 'strategy_generation_jobs' then
    affected_job_id := new.job_run_id;
  else
    affected_job_id := new.id;
  end if;

  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = affected_job_id;

  if detail_record.job_run_id is null then
    select job_row.* into job_record
    from app.job_runs as job_row
    where job_row.id = affected_job_id;
    if job_record.job_type = 'generate-strategy-v1' then
      raise exception using errcode = '23514',
        message = 'Strategy generation job detail is missing.';
    end if;
    return null;
  end if;

  if not exists (
    select 1
    from app.job_runs as job_row
    join app.outbox_events as initial_outbox
      on initial_outbox.id = detail_record.initial_outbox_event_id
    join app.ai_prompt_versions as prompt_row
      on prompt_row.id = detail_record.prompt_version_id
      and prompt_row.schema_hash = detail_record.prompt_schema_hash
      and prompt_row.capability = 'strategy_generation'
    join app.strategy_ai_submission_policies as policy_row
      on policy_row.id = detail_record.submission_policy_id
      and policy_row.capability = 'strategy_generation'
    where job_row.id = detail_record.job_run_id
      and job_row.job_type = 'generate-strategy-v1'
      and job_row.workload_lane = 'bulk'
      and job_row.subject_type = 'strategy'
      and job_row.subject_id = detail_record.strategy_id
      and job_row.input_json = pg_catalog.jsonb_build_object(
        'companyId', detail_record.company_id,
        'roleId', detail_record.role_id,
        'strategyId', detail_record.strategy_id
      )
      and initial_outbox.aggregate_type = 'strategy'
      and initial_outbox.aggregate_id = detail_record.strategy_id
      and initial_outbox.event_type = 'provena/strategy.generate.requested.v1'
      and initial_outbox.payload_schema_version = 1
      and initial_outbox.correlation_id = job_row.correlation_id
      and initial_outbox.payload_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'recordId', job_row.id,
        'outboxEventId', initial_outbox.id,
        'companyId', detail_record.company_id,
        'roleId', detail_record.role_id,
        'candidacyId', null,
        'correlationId', job_row.correlation_id,
        'causationId', initial_outbox.causation_id
      )
  ) then
    raise exception using errcode = '23514',
      message = 'Strategy generation job envelope or provenance is invalid.';
  end if;

  if exists (
    select 1
    from app.job_runs as job_row
    where job_row.id = detail_record.job_run_id
      and (job_row.status = 'succeeded') is distinct from
        (detail_record.result_strategy_version_id is not null)
  ) then
    raise exception using errcode = '23514',
      message = 'Strategy generation job result status is invalid.';
  end if;

  if detail_record.predecessor_job_run_id is null then
    if not exists (
      select 1
      from app.job_runs as job_row
      join app.outbox_events as initial_outbox
        on initial_outbox.id = detail_record.initial_outbox_event_id
      where job_row.id = detail_record.job_run_id
        and job_row.attempt_number = 1
        and job_row.trigger_kind in (
          'strategy_initial','strategy_regeneration'
        )
        and initial_outbox.causation_id is null
    ) then
      raise exception using errcode = '23514',
        message = 'Initial Strategy generation attempt is invalid.';
    end if;
  elsif not exists (
    select 1
    from app.strategy_generation_jobs as predecessor_detail
    join app.job_runs as predecessor_job
      on predecessor_job.id = predecessor_detail.job_run_id
    join app.job_runs as successor_job
      on successor_job.id = detail_record.job_run_id
    join app.outbox_events as initial_outbox
      on initial_outbox.id = detail_record.initial_outbox_event_id
    where predecessor_detail.job_run_id
        = detail_record.predecessor_job_run_id
      and predecessor_detail.strategy_id = detail_record.strategy_id
      and predecessor_detail.role_id = detail_record.role_id
      and predecessor_detail.company_id = detail_record.company_id
      and predecessor_detail.base_strategy_version_id
        is not distinct from detail_record.base_strategy_version_id
      and predecessor_detail.base_snapshot_checksum
        is not distinct from detail_record.base_snapshot_checksum
      and predecessor_detail.base_strategy_lock_version
        = detail_record.base_strategy_lock_version
      and predecessor_detail.role_brain_id = detail_record.role_brain_id
      and predecessor_detail.role_brain_version_id
        = detail_record.role_brain_version_id
      and predecessor_detail.role_brain_content_checksum
        = detail_record.role_brain_content_checksum
      and predecessor_detail.role_brain_lock_version
        = detail_record.role_brain_lock_version
      and predecessor_detail.company_brain_id = detail_record.company_brain_id
      and predecessor_detail.company_brain_version_id
        = detail_record.company_brain_version_id
      and predecessor_detail.company_brain_content_checksum
        = detail_record.company_brain_content_checksum
      and predecessor_detail.company_brain_lock_version
        = detail_record.company_brain_lock_version
      and predecessor_detail.coverage_checksum = detail_record.coverage_checksum
      and predecessor_detail.input_manifest_checksum
        = detail_record.input_manifest_checksum
      and predecessor_job.status in ('failed','dead_lettered')
      and predecessor_job.idempotency_key = successor_job.idempotency_key
      and successor_job.attempt_number = predecessor_job.attempt_number + 1
      and successor_job.trigger_kind = 'strategy_manual_retry'
      and successor_job.attempt_number <= 3
      and initial_outbox.causation_id
        = predecessor_job.workflow_outbox_event_id
  ) then
    raise exception using errcode = '23514',
      message = 'Strategy generation retry lineage is invalid.';
  end if;
  return null;
end
$function$;

create function private.validate_strategy_ai_run_provenance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  run_id uuid;
  run_record app.ai_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
begin
  if tg_table_name = 'ai_runs' then
    run_id := new.id;
  else
    run_id := new.ai_run_id;
  end if;
  select run_row.* into run_record
  from app.ai_runs as run_row
  where run_row.id = run_id;
  if run_record.id is null or run_record.capability <> 'strategy_generation' then
    return null;
  end if;
  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = run_record.job_run_id;
  if detail_record.job_run_id is null or not exists (
    select 1
    from app.ai_prompt_versions as prompt_row
    where prompt_row.id = detail_record.prompt_version_id
      and run_record.prompt_version_id = prompt_row.id
      and run_record.provider = prompt_row.provider
      and run_record.model = prompt_row.model_default
      and run_record.output_schema_version = 1
      and run_record.idempotency_key =
        'strategy-generation.execution:' || run_record.job_run_id::text
          || ':' || run_record.execution_attempt_number::text
      and run_record.input_manifest_json = pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'jobId', run_record.job_run_id,
        'strategyId', detail_record.strategy_id,
        'baseStrategyVersionId', detail_record.base_strategy_version_id,
        'baseSnapshotChecksum', detail_record.base_snapshot_checksum,
        'roleBrainVersionId', detail_record.role_brain_version_id,
        'roleBrainContentChecksum', detail_record.role_brain_content_checksum,
        'companyBrainVersionId', detail_record.company_brain_version_id,
        'companyBrainContentChecksum',
          detail_record.company_brain_content_checksum,
        'coverageChecksum', detail_record.coverage_checksum,
        'inputManifestChecksum', detail_record.input_manifest_checksum,
        'promptVersionId', prompt_row.id,
        'promptSchemaHash', prompt_row.schema_hash,
        'mappingContractId',
          'crust-person-search-2025-11-01.strategy-filters-v1'
      )
      and (
        select pg_catalog.count(*)
        from app.ai_run_sources as source_row
        where source_row.ai_run_id = run_record.id
      ) = 2
      and exists (
        select 1
        from app.ai_run_sources as source_row
        where source_row.ai_run_id = run_record.id
          and source_row.ordinal = 0
          and source_row.source_type = 'role_brain_version'
          and source_row.source_id = detail_record.role_brain_version_id
          and source_row.content_checksum
            = detail_record.role_brain_content_checksum
          and source_row.source_label = 'role_brain'
      )
      and exists (
        select 1
        from app.ai_run_sources as source_row
        where source_row.ai_run_id = run_record.id
          and source_row.ordinal = 1
          and source_row.source_type = 'company_brain_version'
          and source_row.source_id = detail_record.company_brain_version_id
          and source_row.content_checksum
            = detail_record.company_brain_content_checksum
          and source_row.source_label = 'company_brain'
      )
  ) then
    raise exception using errcode = '23514',
      message = 'Strategy generation AI provenance is invalid.';
  end if;
  return null;
end
$function$;

create constraint trigger strategy_ai_runs_provenance_valid
after insert or update on app.ai_runs
deferrable initially deferred
for each row execute function private.validate_strategy_ai_run_provenance();

create constraint trigger strategy_ai_run_sources_provenance_valid
after insert or update on app.ai_run_sources
deferrable initially deferred
for each row execute function private.validate_strategy_ai_run_provenance();

create function private.protect_strategy_ai_run_source()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if exists (
    select 1
    from app.ai_runs as run_row
    where run_row.id = old.ai_run_id
      and run_row.capability = 'strategy_generation'
  ) then
    raise exception using errcode = '55000',
      message = 'Strategy generation AI provenance is immutable.';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$function$;

create trigger strategy_ai_run_sources_immutable
before update or delete on app.ai_run_sources
for each row execute function private.protect_strategy_ai_run_source();

create constraint trigger strategy_generation_jobs_aggregate_valid
after insert or update of result_strategy_version_id
on app.strategy_generation_jobs
deferrable initially deferred
for each row execute function private.validate_strategy_generation_job();

create constraint trigger strategy_generation_job_runs_aggregate_valid
after insert or update on app.job_runs
deferrable initially deferred
for each row execute function private.validate_strategy_generation_job();

create function private.request_strategy_generation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_role_brain_version_id uuid,
  p_expected_company_brain_version_id uuid,
  p_expected_strategy_version_id uuid,
  p_expected_strategy_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  company_id uuid,
  role_id uuid,
  strategy_id uuid,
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
  base_version app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  policy_record app.strategy_ai_submission_policies%rowtype;
  bucket_record app.strategy_ai_submission_buckets%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  existing_job app.job_runs%rowtype;
  existing_detail app.strategy_generation_jobs%rowtype;
  request_hash text;
  request_scope text;
  base_checksum text;
  coverage_checksum text;
  input_manifest_checksum text;
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  new_claim boolean := false;
  bucket_created boolean := false;
  trigger_value text;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_expected_role_brain_version_id is null
    or p_expected_company_brain_version_id is null
    or p_expected_strategy_lock_version is null
    or p_expected_strategy_lock_version < 0
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = role_record.company_id;
  if strategy_record.id is null then
    return query select 'strategy_root_missing'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  request_scope := 'strategy.generate:' || p_actor_member_id::text
    || ':' || strategy_record.id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'action', 'request_generation',
      'actorMemberId', p_actor_member_id,
      'actorAuthUserId', p_actor_auth_user_id,
      'roleId', p_role_id,
      'strategyId', strategy_record.id,
      'expectedRoleBrainVersionId', p_expected_role_brain_version_id,
      'expectedCompanyBrainVersionId', p_expected_company_brain_version_id,
      'expectedStrategyVersionId', p_expected_strategy_version_id,
      'expectedStrategyLockVersion', p_expected_strategy_lock_version
    )
  ));

  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id
    and role_row.company_id = company_record.id
  for share;
  if company_record.id is null or company_record.status <> 'active'
    or company_record.archived_at is not null
    or role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  delete from app.idempotency_records as expired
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
  ) on conflict (scope, idempotency_key) do nothing
  returning * into idempotency_record;
  new_claim := idempotency_record.id is not null;

  if not new_claim then
    select record_row.* into idempotency_record
    from app.idempotency_records as record_row
    where record_row.scope = request_scope
      and record_row.idempotency_key = p_idempotency_key::text
    for update;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type <> 'job_run'
      or idempotency_record.resource_id is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;

    select member_row.* into actor_record
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share;
    if actor_record.id is null then
      return query select 'actor_forbidden'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    select company_row.* into company_record
    from app.companies as company_row
    where company_row.id = role_record.company_id
    for share;
    select role_row.* into role_record
    from app.roles as role_row
    where role_row.id = p_role_id
      and role_row.company_id = company_record.id
    for share;
    if company_record.id is null or company_record.status <> 'active'
      or company_record.archived_at is not null
      or role_record.id is null or role_record.status = 'archived'
      or role_record.archived_at is not null then
      return query select 'role_not_found'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;

    select job_row.* into existing_job
    from app.job_runs as job_row
    join app.strategy_generation_jobs as detail_row
      on detail_row.job_run_id = job_row.id
    where job_row.id = idempotency_record.resource_id
      and detail_row.strategy_id = strategy_record.id
      and detail_row.role_id = role_record.id
      and detail_row.company_id = role_record.company_id;
    if existing_job.id is not null then
      select detail_row.* into existing_detail
      from app.strategy_generation_jobs as detail_row
      where detail_row.job_run_id = existing_job.id;
    end if;
    if existing_job.id is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    return query select 'replayed'::text, existing_detail.company_id,
      existing_detail.role_id, existing_detail.strategy_id, existing_job.id,
      existing_detail.initial_outbox_event_id, existing_job.correlation_id,
      existing_job.attempt_number, true;
    return;
  end if;

  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if actor_record.id is null then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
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
  if company_record.id is null or company_record.status <> 'active'
    or company_record.archived_at is not null
    or role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_generation'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for key share;
  if prompt_record.id is null then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select bucket_row.* into bucket_record
  from app.strategy_ai_submission_buckets as bucket_row
  where bucket_row.capability = 'strategy_generation'
    and bucket_row.member_id = actor_record.id
    and bucket_row.role_id = role_record.id
      and bucket_row.bucket_date
        = (pg_catalog.transaction_timestamp() at time zone 'UTC')::date
  for update;
  if bucket_record.id is null then
    select policy_row.* into policy_record
    from app.strategy_ai_submission_policies as policy_row
    where policy_row.capability = 'strategy_generation'
      and policy_row.activated_at is not null
      and policy_row.retired_at is null
    for key share;
    if policy_record.id is null then
      delete from app.idempotency_records where id = idempotency_record.id;
      return query select 'rate_limited'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    insert into app.strategy_ai_submission_buckets (
      capability, member_id, role_id, company_id, bucket_date,
      submission_policy_id, submission_count
    ) values (
      'strategy_generation', actor_record.id, role_record.id,
      company_record.id,
      (pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
      policy_record.id, 0
    ) on conflict on constraint strategy_ai_submission_buckets_identity_key
      do nothing;
    bucket_created := found;
    select bucket_row.* into bucket_record
    from app.strategy_ai_submission_buckets as bucket_row
    where bucket_row.capability = 'strategy_generation'
      and bucket_row.member_id = actor_record.id
      and bucket_row.role_id = role_record.id
      and bucket_row.bucket_date
        = (pg_catalog.transaction_timestamp() at time zone 'UTC')::date
    for update;
  end if;
  select policy_row.* into policy_record
  from app.strategy_ai_submission_policies as policy_row
  where policy_row.id = bucket_record.submission_policy_id
    and policy_row.capability = 'strategy_generation'
  for key share;
  if bucket_record.submission_count >= policy_record.daily_submission_limit then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'rate_limited'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id
  for update;
  select version_row.* into role_version
  from app.role_brain_versions as version_row
  where version_row.id = p_expected_role_brain_version_id
    and version_row.role_brain_id = role_brain_record.id
  for share;
  if role_brain_record.id is null
    or role_brain_record.current_version_id
      is distinct from p_expected_role_brain_version_id
    or role_brain_record.latest_approved_version_id
      is distinct from p_expected_role_brain_version_id
    or role_version.id is null then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'role_brain_not_approved'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;
  if role_version.schema_version <> 1 then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'brain_schema_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select brain_row.* into company_brain_record
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id
  for update;
  select version_row.* into company_version
  from app.company_brain_versions as version_row
  where version_row.id = p_expected_company_brain_version_id
    and version_row.company_brain_id = company_brain_record.id
  for share;
  if company_brain_record.id is null
    or company_brain_record.current_version_id
      is distinct from p_expected_company_brain_version_id
    or company_version.id is null
    or not private.strategy_company_brain_version_is_ready(
      company_version.id
    ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'company_brain_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = strategy_record.id
    and strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id
  for update;
  if strategy_record.lock_version is distinct from
      p_expected_strategy_lock_version
    or strategy_record.current_version_id is distinct from
      p_expected_strategy_version_id then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'stale'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  if exists (
    select 1
    from app.job_runs as active_job
    where active_job.job_type = 'generate-strategy-v1'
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
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  if strategy_record.current_version_id is not null then
    select version_row.* into base_version
    from app.strategy_versions as version_row
    where version_row.id = strategy_record.current_version_id
      and version_row.strategy_id = strategy_record.id;
    if base_version.schema_version = 2
      and base_version.role_brain_version_id = role_version.id
      and base_version.company_brain_version_id = company_version.id then
      delete from app.idempotency_records where id = idempotency_record.id;
      if bucket_created then
        delete from app.strategy_ai_submission_buckets
        where id = bucket_record.id and submission_count = 0;
      end if;
      return query select 'strategy_current'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    base_checksum := case base_version.schema_version
      when 1 then private.strategy_legacy_snapshot_checksum(base_version.id)
      else base_version.content_checksum
    end;
  end if;

  select job_row.* into existing_job
  from app.job_runs as job_row
  join app.strategy_generation_jobs as detail_row
    on detail_row.job_run_id = job_row.id
  where detail_row.strategy_id = strategy_record.id
    and detail_row.base_strategy_version_id
      is not distinct from strategy_record.current_version_id
    and detail_row.base_snapshot_checksum is not distinct from base_checksum
    and detail_row.role_brain_version_id = role_version.id
    and detail_row.company_brain_version_id = company_version.id
  order by job_row.created_at desc, job_row.id desc
  limit 1;
  if existing_job.id is not null then
    select detail_row.* into existing_detail
    from app.strategy_generation_jobs as detail_row
    where detail_row.job_run_id = existing_job.id;
  end if;
  if existing_job.status in ('pending','processing') then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'already_active'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  elsif existing_job.status in ('failed','dead_lettered') then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'retry_required'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  coverage_checksum := private.strategy_sha256(
    private.strategy_canonical_json(pg_catalog.jsonb_build_object(
      'roleBrainCoverage', role_version.section_coverage_json,
      'companyBrainCoverage', company_version.section_coverage_json
    ))
  );
  input_manifest_checksum := private.strategy_sha256(
    private.strategy_canonical_json(pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'baseStrategyVersionId', strategy_record.current_version_id,
      'baseSnapshotChecksum', base_checksum,
      'roleBrainVersionId', role_version.id,
      'roleBrainContentChecksum', role_version.content_checksum,
      'companyBrainVersionId', company_version.id,
      'companyBrainContentChecksum', company_version.content_checksum,
      'coverageChecksum', coverage_checksum,
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v1'
    ))
  );
  trigger_value := case when strategy_record.current_version_id is null
    then 'strategy_initial' else 'strategy_regeneration' end;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  ) values (
    created_outbox_id, 'strategy', strategy_record.id,
    'provena/strategy.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'recordId', created_job_id,
      'outboxEventId', created_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'correlationId', p_correlation_id,
      'causationId', null
    ),
    1, 'strategy:generation:' || created_job_id::text || ':initial',
    p_correlation_id, null
  );

  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id,
    trigger_kind, workflow_outbox_event_id, created_at
  ) values (
    created_job_id, 'generate-strategy-v1', 'bulk', 'strategy',
    strategy_record.id, 'pending', 1,
    'strategy.generation:' || created_job_id::text,
    pg_catalog.jsonb_build_object(
      'companyId', company_record.id,
      'roleId', role_record.id,
      'strategyId', strategy_record.id
    ),
    p_correlation_id, trigger_value, created_outbox_id,
    pg_catalog.clock_timestamp()
  );

  insert into app.strategy_generation_jobs (
    job_run_id, strategy_id, role_id, company_id,
    base_strategy_version_id, base_snapshot_checksum,
    base_strategy_lock_version, role_brain_id, role_brain_version_id,
    role_brain_content_checksum, role_brain_lock_version,
    company_brain_id, company_brain_version_id,
    company_brain_content_checksum, company_brain_lock_version,
    requester_member_id, prompt_version_id, prompt_schema_hash,
    submission_policy_id, initial_outbox_event_id, predecessor_job_run_id,
    coverage_checksum, input_manifest_checksum
  ) values (
    created_job_id, strategy_record.id, role_record.id, company_record.id,
    strategy_record.current_version_id, base_checksum,
    strategy_record.lock_version, role_brain_record.id, role_version.id,
    role_version.content_checksum, role_brain_record.lock_version,
    company_brain_record.id, company_version.id,
    company_version.content_checksum, company_brain_record.lock_version,
    actor_record.id, prompt_record.id, prompt_record.schema_hash,
    bucket_record.submission_policy_id, created_outbox_id, null,
    coverage_checksum, input_manifest_checksum
  );

  update app.strategy_ai_submission_buckets as bucket_row
  set submission_count = bucket_row.submission_count + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where bucket_row.id = bucket_record.id;

  update app.idempotency_records as record_row
  set status = 'completed', resource_type = 'job_run',
    resource_id = created_job_id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome', 'created',
      'companyId', company_record.id,
      'roleId', role_record.id,
      'strategyId', strategy_record.id,
      'jobId', created_job_id,
      'outboxEventId', created_outbox_id,
      'correlationId', p_correlation_id,
      'attemptNumber', 1
    ), completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    request_id, correlation_id, after_json, occurred_at
  ) values (
    'strategy.generation_requested', 'job_run', created_job_id,
    'member', actor_record.id, p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'roleId', role_record.id,
      'companyId', company_record.id,
      'roleBrainVersionId', role_version.id,
      'companyBrainVersionId', company_version.id,
      'promptVersionId', prompt_record.id,
      'submissionPolicyId', bucket_record.submission_policy_id,
      'attemptNumber', 1
    ), pg_catalog.transaction_timestamp()
  );

  return query select 'created'::text, company_record.id, role_record.id,
    strategy_record.id, created_job_id, created_outbox_id, p_correlation_id,
    1, false;
end
$function$;

create function private.retry_strategy_generation(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_terminal_job_id uuid,
  p_expected_role_brain_version_id uuid,
  p_expected_company_brain_version_id uuid,
  p_expected_strategy_version_id uuid,
  p_expected_strategy_snapshot_checksum text,
  p_expected_strategy_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  company_id uuid,
  role_id uuid,
  strategy_id uuid,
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
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  policy_record app.strategy_ai_submission_policies%rowtype;
  bucket_record app.strategy_ai_submission_buckets%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  predecessor_job app.job_runs%rowtype;
  predecessor_detail app.strategy_generation_jobs%rowtype;
  replay_job app.job_runs%rowtype;
  replay_detail app.strategy_generation_jobs%rowtype;
  request_scope text;
  request_hash text;
  current_strategy_snapshot_checksum text;
  created_job_id uuid := pg_catalog.gen_random_uuid();
  created_outbox_id uuid := pg_catalog.gen_random_uuid();
  next_attempt integer;
  new_claim boolean := false;
  bucket_created boolean := false;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null or p_terminal_job_id is null
    or p_expected_role_brain_version_id is null
    or p_expected_company_brain_version_id is null
    or (
      p_expected_strategy_version_id is null
    ) is distinct from (
      p_expected_strategy_snapshot_checksum is null
    )
    or (
      p_expected_strategy_snapshot_checksum is not null
      and p_expected_strategy_snapshot_checksum !~ '^[0-9a-f]{64}$'
    )
    or p_expected_strategy_lock_version is null
    or p_expected_strategy_lock_version < 0
    or p_idempotency_key is null or p_correlation_id is null then
    return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;
  select role_row.* into role_record
  from app.roles as role_row where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = role_record.company_id;
  if strategy_record.id is null then
    return query select 'strategy_root_missing'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  request_scope := 'strategy.generate_retry:' || actor_record.id::text
    || ':' || strategy_record.id::text;
  request_hash := private.strategy_sha256(private.strategy_canonical_json(
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'action', 'retry_generation',
      'actorMemberId', p_actor_member_id,
      'actorAuthUserId', p_actor_auth_user_id,
      'roleId', p_role_id,
      'strategyId', strategy_record.id,
      'terminalJobId', p_terminal_job_id,
      'expectedRoleBrainVersionId', p_expected_role_brain_version_id,
      'expectedCompanyBrainVersionId', p_expected_company_brain_version_id,
      'expectedStrategyVersionId', p_expected_strategy_version_id,
      'expectedStrategySnapshotChecksum',
        p_expected_strategy_snapshot_checksum,
      'expectedStrategyLockVersion', p_expected_strategy_lock_version
    )
  ));

  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id
    and role_row.company_id = company_record.id
  for share;
  if company_record.id is null or company_record.status <> 'active'
    or company_record.archived_at is not null
    or role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null then
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  delete from app.idempotency_records as expired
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
  ) on conflict (scope, idempotency_key) do nothing
  returning * into idempotency_record;
  new_claim := idempotency_record.id is not null;

  if not new_claim then
    select record_row.* into idempotency_record
    from app.idempotency_records as record_row
    where record_row.scope = request_scope
      and record_row.idempotency_key = p_idempotency_key::text
    for update;
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type <> 'job_run'
      or idempotency_record.resource_id is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    select member_row.* into actor_record
    from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share;
    if actor_record.id is null then
      return query select 'actor_forbidden'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    select company_row.* into company_record
    from app.companies as company_row
    where company_row.id = role_record.company_id
    for share;
    select role_row.* into role_record
    from app.roles as role_row
    where role_row.id = p_role_id
      and role_row.company_id = company_record.id
    for share;
    if company_record.id is null or company_record.status <> 'active'
      or company_record.archived_at is not null
      or role_record.id is null or role_record.status = 'archived'
      or role_record.archived_at is not null then
      return query select 'role_not_found'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    select job_row.* into replay_job
    from app.job_runs as job_row
    join app.strategy_generation_jobs as detail_row
      on detail_row.job_run_id = job_row.id
    where job_row.id = idempotency_record.resource_id
      and detail_row.strategy_id = strategy_record.id
      and detail_row.role_id = role_record.id
      and detail_row.company_id = role_record.company_id;
    if replay_job.id is not null then
      select detail_row.* into replay_detail
      from app.strategy_generation_jobs as detail_row
      where detail_row.job_run_id = replay_job.id;
    end if;
    if replay_job.id is null then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    return query select 'replayed'::text, replay_detail.company_id,
      replay_detail.role_id, replay_detail.strategy_id, replay_job.id,
      replay_detail.initial_outbox_event_id, replay_job.correlation_id,
      replay_job.attempt_number, true;
    return;
  end if;

  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  select company_row.* into company_record
  from app.companies as company_row where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for share;
  if actor_record.id is null then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  elsif company_record.status <> 'active' or company_record.archived_at is not null
    or role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.capability = 'strategy_generation'
    and prompt_row.activated_at is not null
    and prompt_row.retired_at is null
  for key share;
  if prompt_record.id is null then
    delete from app.idempotency_records where id = idempotency_record.id;
    return query select 'prompt_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select bucket_row.* into bucket_record
  from app.strategy_ai_submission_buckets as bucket_row
  where bucket_row.capability = 'strategy_generation'
    and bucket_row.member_id = actor_record.id
    and bucket_row.role_id = role_record.id
    and bucket_row.bucket_date
      = (pg_catalog.transaction_timestamp() at time zone 'UTC')::date
  for update;
  if bucket_record.id is null then
    select policy_row.* into policy_record
    from app.strategy_ai_submission_policies as policy_row
    where policy_row.capability = 'strategy_generation'
      and policy_row.activated_at is not null
      and policy_row.retired_at is null
    for key share;
    if policy_record.id is null then
      delete from app.idempotency_records where id = idempotency_record.id;
      return query select 'rate_limited'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
      return;
    end if;
    insert into app.strategy_ai_submission_buckets (
      capability, member_id, role_id, company_id, bucket_date,
      submission_policy_id, submission_count
    ) values (
      'strategy_generation', actor_record.id, role_record.id,
      company_record.id,
      (pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
      policy_record.id, 0
    ) on conflict on constraint strategy_ai_submission_buckets_identity_key
      do nothing;
    bucket_created := found;
    select bucket_row.* into bucket_record
    from app.strategy_ai_submission_buckets as bucket_row
    where bucket_row.capability = 'strategy_generation'
      and bucket_row.member_id = actor_record.id
      and bucket_row.role_id = role_record.id
      and bucket_row.bucket_date
        = (pg_catalog.transaction_timestamp() at time zone 'UTC')::date
    for update;
  end if;
  select policy_row.* into policy_record
  from app.strategy_ai_submission_policies as policy_row
  where policy_row.id = bucket_record.submission_policy_id
    and policy_row.capability = 'strategy_generation'
  for key share;
  if bucket_record.submission_count >= policy_record.daily_submission_limit then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'rate_limited'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select job_row.* into predecessor_job
  from app.job_runs as job_row
  join app.strategy_generation_jobs as detail_row
    on detail_row.job_run_id = job_row.id
  where job_row.id = p_terminal_job_id
    and detail_row.strategy_id = strategy_record.id
    and detail_row.role_id = role_record.id
    and detail_row.company_id = company_record.id
  for update of job_row;
  if predecessor_job.id is not null then
    select detail_row.* into predecessor_detail
    from app.strategy_generation_jobs as detail_row
    where detail_row.job_run_id = predecessor_job.id
    for update;
  end if;
  if predecessor_job.id is null
    or predecessor_job.status not in ('failed','dead_lettered') then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'not_retryable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;
  if predecessor_job.attempt_number >= 3 then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'retry_exhausted'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;
  if exists (
    select 1 from app.strategy_generation_jobs as successor
    where successor.predecessor_job_run_id = predecessor_job.id
  ) or exists (
    select 1 from app.job_runs as later_job
    where later_job.job_type = predecessor_job.job_type
      and later_job.idempotency_key = predecessor_job.idempotency_key
      and later_job.attempt_number > predecessor_job.attempt_number
  ) or predecessor_job.id is distinct from (
    select latest_job.id
    from app.job_runs as latest_job
    join app.strategy_generation_jobs as latest_detail
      on latest_detail.job_run_id = latest_job.id
    where latest_detail.strategy_id = predecessor_detail.strategy_id
      and latest_detail.base_strategy_version_id
        is not distinct from predecessor_detail.base_strategy_version_id
      and latest_detail.base_snapshot_checksum
        is not distinct from predecessor_detail.base_snapshot_checksum
      and latest_detail.role_brain_version_id
        = predecessor_detail.role_brain_version_id
      and latest_detail.company_brain_version_id
        = predecessor_detail.company_brain_version_id
    order by latest_job.created_at desc, latest_job.id desc
    limit 1
  ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'not_retryable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains as brain_row where brain_row.id = predecessor_detail.role_brain_id
  for update;
  select version_row.* into role_version
  from app.role_brain_versions as version_row
  where version_row.id = predecessor_detail.role_brain_version_id
    and version_row.role_brain_id = role_brain_record.id
  for share;
  select brain_row.* into company_brain_record
  from app.company_brains as brain_row
  where brain_row.id = predecessor_detail.company_brain_id
  for update;
  select version_row.* into company_version
  from app.company_brain_versions as version_row
  where version_row.id = predecessor_detail.company_brain_version_id
    and version_row.company_brain_id = company_brain_record.id
  for share;
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = predecessor_detail.strategy_id
  for update;

  if strategy_record.current_version_id is not null then
    select case version_row.schema_version
      when 1 then private.strategy_legacy_snapshot_checksum(version_row.id)
      else version_row.content_checksum
    end into current_strategy_snapshot_checksum
    from app.strategy_versions as version_row
    where version_row.id = strategy_record.current_version_id
      and version_row.strategy_id = strategy_record.id;
  end if;

  if role_brain_record.current_version_id
      is distinct from p_expected_role_brain_version_id
    or role_brain_record.latest_approved_version_id
      is distinct from p_expected_role_brain_version_id
    or role_brain_record.lock_version
      is distinct from predecessor_detail.role_brain_lock_version
    or role_version.id is distinct from p_expected_role_brain_version_id
    or role_version.schema_version <> 1
    or role_version.content_checksum
      is distinct from predecessor_detail.role_brain_content_checksum
    or company_brain_record.current_version_id
      is distinct from p_expected_company_brain_version_id
    or company_brain_record.lock_version
      is distinct from predecessor_detail.company_brain_lock_version
    or company_version.id is distinct from p_expected_company_brain_version_id
    or company_version.content_checksum
      is distinct from predecessor_detail.company_brain_content_checksum
    or not private.strategy_company_brain_version_is_ready(
      company_version.id
    )
    or strategy_record.current_version_id
      is distinct from p_expected_strategy_version_id
    or current_strategy_snapshot_checksum
      is distinct from p_expected_strategy_snapshot_checksum
    or strategy_record.lock_version
      is distinct from p_expected_strategy_lock_version
    or predecessor_detail.base_strategy_version_id
      is distinct from p_expected_strategy_version_id
    or predecessor_detail.base_snapshot_checksum
      is distinct from p_expected_strategy_snapshot_checksum
    or predecessor_detail.base_strategy_lock_version
      is distinct from p_expected_strategy_lock_version
    or predecessor_detail.role_brain_version_id
      is distinct from p_expected_role_brain_version_id
    or predecessor_detail.company_brain_version_id
      is distinct from p_expected_company_brain_version_id then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'stale'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;
  if exists (
    select 1 from app.job_runs as active_job
    where active_job.job_type = 'generate-strategy-v1'
      and active_job.subject_id = strategy_record.id
      and active_job.status in ('pending','processing')
  ) then
    delete from app.idempotency_records where id = idempotency_record.id;
    if bucket_created then
      delete from app.strategy_ai_submission_buckets
      where id = bucket_record.id and submission_count = 0;
    end if;
    return query select 'already_active'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::uuid, null::integer, false;
    return;
  end if;

  next_attempt := predecessor_job.attempt_number + 1;
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id
  ) values (
    created_outbox_id, 'strategy', strategy_record.id,
    'provena/strategy.generate.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'recordId', created_job_id,
      'outboxEventId', created_outbox_id,
      'companyId', company_record.id,
      'roleId', role_record.id,
      'candidacyId', null,
      'correlationId', p_correlation_id,
      'causationId', predecessor_job.workflow_outbox_event_id
    ), 1,
    'strategy:generation:' || created_job_id::text || ':initial',
    p_correlation_id, predecessor_job.workflow_outbox_event_id
  );
  insert into app.job_runs (
    id, job_type, workload_lane, subject_type, subject_id, status,
    attempt_number, idempotency_key, input_json, correlation_id,
    trigger_kind, workflow_outbox_event_id, created_at
  ) values (
    created_job_id, 'generate-strategy-v1', 'bulk', 'strategy',
    strategy_record.id, 'pending', next_attempt,
    predecessor_job.idempotency_key,
    predecessor_job.input_json, p_correlation_id,
    'strategy_manual_retry', created_outbox_id,
    pg_catalog.clock_timestamp()
  );
  insert into app.strategy_generation_jobs (
    job_run_id, strategy_id, role_id, company_id,
    base_strategy_version_id, base_snapshot_checksum,
    base_strategy_lock_version, role_brain_id, role_brain_version_id,
    role_brain_content_checksum, role_brain_lock_version,
    company_brain_id, company_brain_version_id,
    company_brain_content_checksum, company_brain_lock_version,
    requester_member_id, prompt_version_id, prompt_schema_hash,
    submission_policy_id, initial_outbox_event_id, predecessor_job_run_id,
    coverage_checksum, input_manifest_checksum
  ) values (
    created_job_id, predecessor_detail.strategy_id,
    predecessor_detail.role_id, predecessor_detail.company_id,
    predecessor_detail.base_strategy_version_id,
    predecessor_detail.base_snapshot_checksum,
    predecessor_detail.base_strategy_lock_version,
    predecessor_detail.role_brain_id,
    predecessor_detail.role_brain_version_id,
    predecessor_detail.role_brain_content_checksum,
    predecessor_detail.role_brain_lock_version,
    predecessor_detail.company_brain_id,
    predecessor_detail.company_brain_version_id,
    predecessor_detail.company_brain_content_checksum,
    predecessor_detail.company_brain_lock_version,
    actor_record.id, prompt_record.id, prompt_record.schema_hash,
    bucket_record.submission_policy_id, created_outbox_id,
    predecessor_job.id, predecessor_detail.coverage_checksum,
    predecessor_detail.input_manifest_checksum
  );
  update app.strategy_ai_submission_buckets as bucket_row
  set submission_count = bucket_row.submission_count + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where bucket_row.id = bucket_record.id;
  update app.idempotency_records as record_row
  set status = 'completed', resource_type = 'job_run',
    resource_id = created_job_id,
    response_json = pg_catalog.jsonb_build_object(
      'outcome','created','companyId',company_record.id,
      'roleId',role_record.id,'strategyId',strategy_record.id,
      'jobId',created_job_id,'outboxEventId',created_outbox_id,
      'correlationId',p_correlation_id,'attemptNumber',next_attempt
    ), completed_at = pg_catalog.transaction_timestamp()
  where record_row.id = idempotency_record.id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    request_id, correlation_id, after_json, occurred_at
  ) values (
    'strategy.generation_retried','job_run',created_job_id,'member',
    actor_record.id,p_idempotency_key,p_correlation_id,
    pg_catalog.jsonb_build_object(
      'strategyId',strategy_record.id,'predecessorJobId',predecessor_job.id,
      'attemptNumber',next_attempt,'promptVersionId',prompt_record.id,
      'submissionPolicyId',bucket_record.submission_policy_id
    ),pg_catalog.transaction_timestamp()
  );
  return query select 'created'::text, company_record.id, role_record.id,
    strategy_record.id, created_job_id, created_outbox_id, p_correlation_id,
    next_attempt, false;
end
$function$;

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
  detail_record app.strategy_generation_jobs%rowtype;
  event_record app.outbox_events%rowtype;
begin
  if p_job_id is null or p_outbox_event_id is null
    or p_correlation_id is null or p_workflow_run_id is null
    or pg_catalog.btrim(p_workflow_run_id) <> p_workflow_run_id
    or pg_catalog.char_length(p_workflow_run_id) not between 1 and 255 then
    raise exception using errcode = '22023',
      message = 'Strategy workflow registration input is invalid.';
  end if;

  select job_row.* into target
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-strategy-v1'
    and job_row.subject_type = 'strategy'
  for update;
  if target.id is null then
    return query select 'not_found'::text, null::app.work_status, null::uuid;
    return;
  end if;
  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = target.id;

  if target.status in ('succeeded','failed','dead_lettered','cancelled') then
    return query select 'already_terminal'::text, target.status,
      detail_record.result_strategy_version_id;
    return;
  end if;

  select outbox_row.* into event_record
  from app.outbox_events as outbox_row
  where outbox_row.id = p_outbox_event_id
    and outbox_row.id = target.workflow_outbox_event_id
    and outbox_row.event_type = 'provena/strategy.generate.requested.v1'
    and outbox_row.aggregate_type = 'strategy'
    and outbox_row.aggregate_id = target.subject_id
    and outbox_row.payload_schema_version = 1
    and outbox_row.correlation_id = p_correlation_id
    and outbox_row.correlation_id = target.correlation_id
    and outbox_row.payload_json = pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'recordId', target.id,
      'outboxEventId', outbox_row.id,
      'companyId', detail_record.company_id,
      'roleId', detail_record.role_id,
      'candidacyId', null,
      'correlationId', target.correlation_id,
      'causationId', outbox_row.causation_id
    )
    and outbox_row.status in ('processing','succeeded')
  for share;
  if event_record.id is null then
    return query select 'duplicate_delivery'::text, target.status, null::uuid;
    return;
  end if;
  if target.inngest_run_id is not null
    and target.inngest_run_id is distinct from p_workflow_run_id then
    return query select 'duplicate_delivery'::text, target.status, null::uuid;
    return;
  end if;

  update app.job_runs as job_row
  set inngest_run_id = p_workflow_run_id
  where job_row.id = target.id;
  return query select case when target.inngest_run_id is null
      then 'registered' else 'replayed' end,
    target.status, detail_record.result_strategy_version_id;
end
$function$;

create function private.claim_strategy_generation(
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
  version_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  pre_detail app.strategy_generation_jobs%rowtype;
  target app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
  requester app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  policy_record app.strategy_ai_submission_policies%rowtype;
  event_record app.outbox_events%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  strategy_record app.strategies%rowtype;
  created_ai_run_id uuid := pg_catalog.gen_random_uuid();
  next_execution integer;
begin
  if p_job_id is null or p_outbox_event_id is null
    or p_workflow_run_id is null or p_correlation_id is null
    or p_claim_token is null or p_lease_seconds is distinct from 120
    or pg_catalog.btrim(p_workflow_run_id) <> p_workflow_run_id
    or pg_catalog.char_length(p_workflow_run_id) not between 1 and 255 then
    raise exception using errcode = '22023',
      message = 'Strategy generation claim input is invalid.';
  end if;

  select detail_row.* into pre_detail
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = p_job_id;
  if pre_detail.job_run_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::integer, null::app.work_status, null::text, null::uuid;
    return;
  end if;

  select member_row.* into requester
  from app.members as member_row
  where member_row.id = pre_detail.requester_member_id
  for share;
  select company_row.* into company_record
  from app.companies as company_row where company_row.id = pre_detail.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = pre_detail.role_id
    and role_row.company_id = pre_detail.company_id
  for share;
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = pre_detail.prompt_version_id
    and prompt_row.schema_hash = pre_detail.prompt_schema_hash
  for key share;
  select policy_row.* into policy_record
  from app.strategy_ai_submission_policies as policy_row
  where policy_row.id = pre_detail.submission_policy_id
  for key share;
  select job_row.* into target
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-strategy-v1'
    and job_row.subject_type = 'strategy'
  for update;
  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = target.id
  for share;
  select outbox_row.* into event_record
  from app.outbox_events as outbox_row
  where outbox_row.id = target.workflow_outbox_event_id
  for share;

  if target.id is null then
    return query select 'not_found'::text, null::uuid, null::uuid,
      null::integer, null::app.work_status, null::text, null::uuid;
    return;
  end if;
  if target.status = 'succeeded' and detail_record.result_strategy_version_id
    is not null then
    return query select 'replayed'::text, target.id, null::uuid,
      null::integer, target.status, target.error_code,
      detail_record.result_strategy_version_id;
    return;
  elsif target.status in ('failed','dead_lettered','cancelled') then
    return query select 'already_terminal'::text, target.id, null::uuid,
      null::integer, target.status, target.error_code,
      detail_record.result_strategy_version_id;
    return;
  elsif target.status = 'processing' then
    return query select 'busy'::text, target.id, null::uuid,
      null::integer, null::app.work_status, null::text, null::uuid;
    return;
  end if;

  if target.workflow_outbox_event_id is distinct from p_outbox_event_id
    or target.inngest_run_id is distinct from p_workflow_run_id
    or target.correlation_id is distinct from p_correlation_id
    or event_record.id is null
    or event_record.id is distinct from p_outbox_event_id
    or event_record.status not in ('processing','succeeded')
    or event_record.correlation_id is distinct from p_correlation_id then
    return query select 'not_found'::text, target.id, null::uuid,
      null::integer, null::app.work_status, null::text, null::uuid;
    return;
  end if;

  if requester.id is null
    or requester.status <> 'active'::app.member_status then
    update app.job_runs as job_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'requester_revoked'
    where job_row.id = target.id;
    return query select 'cancelled'::text, target.id, null::uuid,
      null::integer, 'cancelled'::app.work_status,
      'requester_revoked'::text, null::uuid;
    return;
  end if;
  if company_record.status <> 'active' or company_record.archived_at is not null
    or role_record.id is null or role_record.status = 'archived'
    or role_record.archived_at is not null then
    update app.job_runs as job_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'role_or_company_inactive'
    where job_row.id = target.id;
    return query select 'cancelled'::text, target.id, null::uuid,
      null::integer, 'cancelled'::app.work_status,
      'role_or_company_inactive'::text, null::uuid;
    return;
  end if;
  if prompt_record.id is null
    or prompt_record.capability <> 'strategy_generation'
    or prompt_record.activated_at is null
    or prompt_record.retired_at is not null then
    update app.job_runs as job_row set status = 'failed',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'prompt_retired'
    where job_row.id = target.id;
    return query select 'prompt_retired'::text, target.id, null::uuid,
      null::integer, 'failed'::app.work_status, 'prompt_retired'::text,
      null::uuid;
    return;
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains as brain_row where brain_row.id = detail_record.role_brain_id
  for update;
  select version_row.* into role_version
  from app.role_brain_versions as version_row
  where version_row.id = detail_record.role_brain_version_id
    and version_row.role_brain_id = role_brain_record.id
  for share;
  select brain_row.* into company_brain_record
  from app.company_brains as brain_row
  where brain_row.id = detail_record.company_brain_id
  for update;
  select version_row.* into company_version
  from app.company_brain_versions as version_row
  where version_row.id = detail_record.company_brain_version_id
    and version_row.company_brain_id = company_brain_record.id
  for share;
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = detail_record.strategy_id
  for update;

  if role_brain_record.current_version_id
      is distinct from detail_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id
      is distinct from detail_record.role_brain_version_id
    or role_brain_record.lock_version
      is distinct from detail_record.role_brain_lock_version
    or role_version.content_checksum
      is distinct from detail_record.role_brain_content_checksum
    or company_brain_record.current_version_id
      is distinct from detail_record.company_brain_version_id
    or company_brain_record.lock_version
      is distinct from detail_record.company_brain_lock_version
    or company_version.content_checksum
      is distinct from detail_record.company_brain_content_checksum
    or not private.strategy_company_brain_version_is_ready(
      company_version.id
    )
    or strategy_record.current_version_id
      is distinct from detail_record.base_strategy_version_id
    or strategy_record.lock_version
      is distinct from detail_record.base_strategy_lock_version then
    update app.job_runs as job_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'stale_input'
    where job_row.id = target.id;
    return query select 'stale_input'::text, target.id, null::uuid,
      null::integer, 'cancelled'::app.work_status, 'stale_input'::text,
      null::uuid;
    return;
  end if;

  if target.execution_attempt_count >= 6 then
    update app.job_runs as job_row set status = 'dead_lettered',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = 'automatic_retries_exhausted'
    where job_row.id = target.id;
    insert into app.operator_tasks (type, company_id, status, dedupe_key)
    values ('provider_failure', detail_record.company_id, 'open',
      'strategy_job:' || target.id::text)
    on conflict (dedupe_key) where status = 'open' do nothing;
    return query select 'already_terminal'::text, target.id, null::uuid,
      null::integer, 'dead_lettered'::app.work_status,
      'automatic_retries_exhausted'::text, null::uuid;
    return;
  end if;

  next_execution := target.execution_attempt_count + 1;
  insert into app.ai_runs (
    id, capability, prompt_version_id, provider, model, status,
    idempotency_key, input_manifest_json, output_schema_version,
    job_run_id, execution_attempt_number, tool_call_count,
    usage_measurement_status, cost_calculation_status, started_at
  ) values (
    created_ai_run_id, 'strategy_generation', prompt_record.id,
    prompt_record.provider, prompt_record.model_default, 'processing',
    'strategy-generation.execution:' || target.id::text || ':'
      || next_execution::text,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'jobId', target.id,
      'strategyId', detail_record.strategy_id,
      'baseStrategyVersionId', detail_record.base_strategy_version_id,
      'baseSnapshotChecksum', detail_record.base_snapshot_checksum,
      'roleBrainVersionId', detail_record.role_brain_version_id,
      'roleBrainContentChecksum', detail_record.role_brain_content_checksum,
      'companyBrainVersionId', detail_record.company_brain_version_id,
      'companyBrainContentChecksum', detail_record.company_brain_content_checksum,
      'coverageChecksum', detail_record.coverage_checksum,
      'inputManifestChecksum', detail_record.input_manifest_checksum,
      'promptVersionId', prompt_record.id,
      'promptSchemaHash', prompt_record.schema_hash,
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v1'
    ), 1, target.id, next_execution, 0, 'unknown', 'unknown',
    pg_catalog.transaction_timestamp()
  );
  insert into app.ai_run_sources (
    ai_run_id, ordinal, source_type, source_id, content_checksum, source_label
  ) values
    (created_ai_run_id, 0, 'role_brain_version', role_version.id,
      role_version.content_checksum, 'role_brain'),
    (created_ai_run_id, 1, 'company_brain_version', company_version.id,
      company_version.content_checksum, 'company_brain');
  update app.job_runs as job_row
  set status = 'processing',
    started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
    heartbeat_at = pg_catalog.transaction_timestamp(),
    claim_token = p_claim_token,
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '120 seconds',
    execution_attempt_count = next_execution,
    error_code = null
  where job_row.id = target.id;
  return query select 'claimed'::text, target.id, created_ai_run_id,
    next_execution, null::app.work_status, null::text, null::uuid;
end
$function$;

create function private.load_strategy_generation_input(
  p_job_id uuid,
  p_claim_token uuid
)
returns table (outcome text, input_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  role_items jsonb;
  company_items jsonb;
  role_coverage jsonb;
  company_coverage jsonb;
begin
  if p_job_id is null or p_claim_token is null then
    raise exception using errcode = '22023',
      message = 'Strategy generation input-load arguments are invalid.';
  end if;
  select job_row.* into target
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-strategy-v1';
  if target.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  elsif target.status <> 'processing' then
    return query select 'not_processing'::text, null::jsonb;
    return;
  elsif target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text, null::jsonb;
    return;
  end if;
  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = target.id;
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = detail_record.prompt_version_id
    and prompt_row.schema_hash = detail_record.prompt_schema_hash;
  if detail_record.job_run_id is null
    or not private.strategy_company_brain_version_is_ready(
      detail_record.company_brain_version_id
    ) then
    return query select 'claim_lost'::text, null::jsonb;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'contentChecksum', private.strategy_sha256(items.display_text),
      'coordinates', case
        when private.strategy_brain_coordinates_are_valid(
          items.structured_value_json
        ) then items.structured_value_json
        else null
      end,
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
    from app.role_brain_items as item_row
    where item_row.role_brain_version_id = detail_record.role_brain_version_id
  ) items;

  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'contentChecksum', private.strategy_sha256(items.display_text),
      'coordinates', case
        when private.strategy_brain_coordinates_are_valid(
          items.structured_value_json
        ) then items.structured_value_json
        else null
      end,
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
    from app.company_brain_items as item_row
    where item_row.company_brain_version_id
      = detail_record.company_brain_version_id
  ) items;

  select version_row.section_coverage_json into role_coverage
  from app.role_brain_versions as version_row
  where version_row.id = detail_record.role_brain_version_id;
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
  from app.company_brain_versions as version_row
  where version_row.id = detail_record.company_brain_version_id;

  return query
  select 'loaded'::text, pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'asOfDate', (pg_catalog.transaction_timestamp() at time zone 'UTC')::date,
    'company', pg_catalog.jsonb_build_object(
      'id', company_row.id, 'name', company_row.name
    ),
    'role', pg_catalog.jsonb_build_object(
      'id', role_row.id, 'title', role_row.title
    ),
    'strategy', pg_catalog.jsonb_build_object(
      'id', detail_record.strategy_id,
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v1'
    ),
    'prompt', pg_catalog.jsonb_build_object(
      'id', prompt_record.id,
      'model', prompt_record.model_default,
      'outputSchema', prompt_record.output_schema_json,
      'schemaHash', prompt_record.schema_hash,
      'schemaVersion', 1,
      'template', prompt_record.prompt_template
    ),
    'roleBrain', pg_catalog.jsonb_build_object(
      'id', detail_record.role_brain_id,
      'versionId', role_version.id,
      'versionNumber', role_version.version_number,
      'coverage', role_coverage,
      'items', role_items
    ),
    'companyBrain', pg_catalog.jsonb_build_object(
      'id', detail_record.company_brain_id,
      'versionId', company_version.id,
      'versionNumber', company_version.version_number,
      'coverage', company_coverage,
      'items', company_items
    )
  )
  from app.companies as company_row
  join app.roles as role_row
    on role_row.id = detail_record.role_id
    and role_row.company_id = company_row.id
  join app.role_brain_versions as role_version
    on role_version.id = detail_record.role_brain_version_id
  join app.company_brain_versions as company_version
    on company_version.id = detail_record.company_brain_version_id
  where company_row.id = detail_record.company_id;
end
$function$;

create function private.heartbeat_strategy_generation(
  p_job_id uuid,
  p_claim_token uuid,
  p_lease_seconds integer
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
begin
  if p_job_id is null or p_claim_token is null
    or p_lease_seconds is distinct from 120 then
    raise exception using errcode = '22023',
      message = 'Strategy generation heartbeat input is invalid.';
  end if;
  select job_row.* into target
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-strategy-v1'
  for update;
  if target.id is null or target.status <> 'processing' then
    return query select 'not_processing'::text;
    return;
  end if;
  if target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text;
    return;
  end if;
  update app.job_runs as job_row
  set heartbeat_at = pg_catalog.transaction_timestamp(),
    lease_expires_at = pg_catalog.transaction_timestamp() + interval '120 seconds'
  where job_row.id = target.id;
  return query select 'extended'::text;
end
$function$;

create function private.complete_strategy_generation(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_output_json jsonb,
  p_content_checksum text,
  p_grounding_checksum text,
  p_input_token_count integer,
  p_output_token_count integer,
  p_usage_measurement_status text,
  p_provider_response_id text
)
returns table (
  outcome text,
  version_id uuid,
  version_number integer,
  filter_count integer,
  criterion_count integer,
  source_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
  run_record app.ai_runs%rowtype;
  requester app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  base_version app.strategy_versions%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  prompt_record app.ai_prompt_versions%rowtype;
  filters_json jsonb;
  criteria_json jsonb;
  grounding_json jsonb;
  criterion jsonb;
  grounding_entry jsonb;
  grounding_source jsonb;
  created_version_id uuid := pg_catalog.gen_random_uuid();
  resolved_role_item_id uuid;
  resolved_company_item_id uuid;
  next_version integer;
  returned_filter_count integer;
  returned_criterion_count integer;
  returned_source_count integer;
  calculated_content_checksum text;
  calculated_grounding_checksum text;
  calculated_coverage_checksum text;
  calculated_manifest_checksum text;
  current_base_checksum text;
begin
  if p_job_id is null or p_ai_run_id is null or p_claim_token is null
    or p_input_token_count is null or p_input_token_count < 0
    or p_input_token_count > 100000000
    or p_output_token_count is null or p_output_token_count < 0
    or p_output_token_count > 100000000
    or p_usage_measurement_status not in ('unknown','reported')
    or (p_usage_measurement_status = 'unknown'
      and (p_input_token_count <> 0 or p_output_token_count <> 0))
    or p_content_checksum !~ '^[0-9a-f]{64}$'
    or p_grounding_checksum !~ '^[0-9a-f]{64}$'
    or (p_provider_response_id is not null and (
      pg_catalog.btrim(p_provider_response_id) <> p_provider_response_id
      or pg_catalog.char_length(p_provider_response_id) not between 1 and 255
    )) then
    raise exception using errcode = '22023',
      message = 'Strategy generation completion input is invalid.';
  end if;

  select job_row.* into target
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-strategy-v1'
    and job_row.subject_type = 'strategy'
  for update;
  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = target.id
  for share;
  select run_row.* into run_record
  from app.ai_runs as run_row
  where run_row.id = p_ai_run_id
    and run_row.job_run_id = target.id
    and run_row.execution_attempt_number = target.execution_attempt_count
  for update;

  if target.status = 'succeeded'
    and run_record.status = 'succeeded'
    and detail_record.result_strategy_version_id is not null then
    return query
    select 'replayed'::text, version_row.id, version_row.version_number,
      (target.output_summary_json ->> 'filterCount')::integer,
      (target.output_summary_json ->> 'criterionCount')::integer,
      (target.output_summary_json ->> 'sourceCount')::integer
    from app.strategy_versions as version_row
    where version_row.id = detail_record.result_strategy_version_id;
    return;
  end if;
  if target.id is null or detail_record.job_run_id is null
    or run_record.id is null or target.status <> 'processing'
    or run_record.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text, null::uuid, null::integer,
      0, 0, 0;
    return;
  end if;

  filters_json := p_output_json -> 'content' -> 'filters';
  criteria_json := p_output_json -> 'content' -> 'criteria';
  grounding_json := p_output_json -> 'grounding';
  if pg_catalog.octet_length(p_output_json::text) > 262144
    or not private.strategy_json_has_exact_keys(
      p_output_json, array['schemaVersion','content','grounding']::text[]
    )
    or p_output_json -> 'schemaVersion' <> '1'::jsonb
    or not private.strategy_json_has_exact_keys(
      p_output_json -> 'content', array['filters','criteria']::text[]
    )
    or not private.strategy_criteria_v1_is_valid(criteria_json, filters_json)
    or not private.strategy_grounding_v1_is_valid(
      grounding_json, filters_json, criteria_json
    )
    then
    update app.ai_runs as run_row
    set status = 'failed', completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'strategy_output_invalid', error_detail = null,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      provider_response_id = p_provider_response_id,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown'
    where run_row.id = run_record.id;
    update app.job_runs as job_row
    set status = 'failed', completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'strategy_output_invalid'
    where job_row.id = target.id;
    return query select 'invalid_content'::text, null::uuid, null::integer,
      0, 0, 0;
    return;
  end if;

  calculated_content_checksum := private.strategy_content_checksum(
    filters_json, criteria_json
  );
  calculated_grounding_checksum := private.strategy_grounding_checksum(
    grounding_json
  );
  if calculated_content_checksum is distinct from p_content_checksum
    or calculated_grounding_checksum is distinct from p_grounding_checksum then
    update app.ai_runs as run_row
    set status = 'failed', completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'strategy_checksum_mismatch', error_detail = null,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      provider_response_id = p_provider_response_id,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown'
    where run_row.id = run_record.id;
    update app.job_runs as job_row
    set status = 'failed', completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'strategy_checksum_mismatch'
    where job_row.id = target.id;
    return query select 'invalid_content'::text, null::uuid, null::integer,
      0, 0, 0;
    return;
  end if;

  select member_row.* into requester
  from app.members as member_row
  where member_row.id = detail_record.requester_member_id
  for share;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = detail_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = detail_record.role_id
    and role_row.company_id = detail_record.company_id
  for share;
  select prompt_row.* into prompt_record
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = detail_record.prompt_version_id
    and prompt_row.schema_hash = detail_record.prompt_schema_hash
  for key share;
  select brain_row.* into role_brain_record
  from app.role_brains as brain_row
  where brain_row.id = detail_record.role_brain_id
  for update;
  select version_row.* into role_version
  from app.role_brain_versions as version_row
  where version_row.id = detail_record.role_brain_version_id
    and version_row.role_brain_id = role_brain_record.id
  for share;
  select brain_row.* into company_brain_record
  from app.company_brains as brain_row
  where brain_row.id = detail_record.company_brain_id
  for update;
  select version_row.* into company_version
  from app.company_brain_versions as version_row
  where version_row.id = detail_record.company_brain_version_id
    and version_row.company_brain_id = company_brain_record.id
  for share;
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.id = detail_record.strategy_id
    and strategy_row.role_id = detail_record.role_id
    and strategy_row.company_id = detail_record.company_id
  for update;

  if prompt_record.id is null
    or prompt_record.capability <> 'strategy_generation'
    or prompt_record.activated_at is null
    or prompt_record.retired_at is not null then
    update app.ai_runs as run_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'prompt_retired', error_detail = null,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      provider_response_id = p_provider_response_id,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown'
    where run_row.id = run_record.id;
    update app.job_runs as job_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'prompt_retired'
    where job_row.id = target.id;
    return query select 'prompt_retired'::text, null::uuid, null::integer,
      0, 0, 0;
    return;
  end if;
  if requester.id is null or requester.status <> 'active'::app.member_status then
    update app.ai_runs as run_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'requester_revoked', error_detail = null,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      provider_response_id = p_provider_response_id,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown'
    where run_row.id = run_record.id;
    update app.job_runs as job_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'requester_revoked'
    where job_row.id = target.id;
    return query select 'requester_revoked'::text, null::uuid, null::integer,
      0, 0, 0;
    return;
  end if;
  if company_record.id is null or company_record.status <> 'active'
    or company_record.archived_at is not null or role_record.id is null
    or role_record.status = 'archived' or role_record.archived_at is not null then
    update app.ai_runs as run_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'role_or_company_inactive', error_detail = null,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      provider_response_id = p_provider_response_id,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown'
    where run_row.id = run_record.id;
    update app.job_runs as job_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'role_or_company_inactive'
    where job_row.id = target.id;
    return query select 'role_or_company_inactive'::text, null::uuid,
      null::integer, 0, 0, 0;
    return;
  end if;

  if detail_record.base_strategy_version_id is not null then
    select version_row.* into base_version
    from app.strategy_versions as version_row
    where version_row.id = detail_record.base_strategy_version_id
      and version_row.strategy_id = detail_record.strategy_id;
    current_base_checksum := case base_version.schema_version
      when 1 then private.strategy_legacy_snapshot_checksum(base_version.id)
      else base_version.content_checksum
    end;
  end if;
  calculated_coverage_checksum := private.strategy_sha256(
    private.strategy_canonical_json(pg_catalog.jsonb_build_object(
      'roleBrainCoverage', role_version.section_coverage_json,
      'companyBrainCoverage', company_version.section_coverage_json
    ))
  );
  calculated_manifest_checksum := private.strategy_sha256(
    private.strategy_canonical_json(pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id,
      'baseStrategyVersionId', detail_record.base_strategy_version_id,
      'baseSnapshotChecksum', detail_record.base_snapshot_checksum,
      'roleBrainVersionId', role_version.id,
      'roleBrainContentChecksum', role_version.content_checksum,
      'companyBrainVersionId', company_version.id,
      'companyBrainContentChecksum', company_version.content_checksum,
      'coverageChecksum', calculated_coverage_checksum,
      'mappingContractId',
        'crust-person-search-2025-11-01.strategy-filters-v1'
    ))
  );
  if role_brain_record.id is null or role_version.id is null
    or role_version.schema_version <> 1
    or role_brain_record.current_version_id
      is distinct from detail_record.role_brain_version_id
    or role_brain_record.latest_approved_version_id
      is distinct from detail_record.role_brain_version_id
    or role_brain_record.lock_version
      is distinct from detail_record.role_brain_lock_version
    or role_version.content_checksum
      is distinct from detail_record.role_brain_content_checksum
    or company_brain_record.id is null or company_version.id is null
    or company_brain_record.current_version_id
      is distinct from detail_record.company_brain_version_id
    or company_brain_record.lock_version
      is distinct from detail_record.company_brain_lock_version
    or company_version.content_checksum
      is distinct from detail_record.company_brain_content_checksum
    or not private.strategy_company_brain_version_is_ready(
      company_version.id
    )
    or strategy_record.id is null
    or strategy_record.current_version_id
      is distinct from detail_record.base_strategy_version_id
    or strategy_record.lock_version
      is distinct from detail_record.base_strategy_lock_version
    or current_base_checksum is distinct from detail_record.base_snapshot_checksum
    or calculated_coverage_checksum is distinct from detail_record.coverage_checksum
    or calculated_manifest_checksum
      is distinct from detail_record.input_manifest_checksum then
    update app.ai_runs as run_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'stale_input', error_detail = null,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      provider_response_id = p_provider_response_id,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown'
    where run_row.id = run_record.id;
    update app.job_runs as job_row set status = 'cancelled',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'stale_input'
    where job_row.id = target.id;
    return query select 'stale_input'::text, null::uuid, null::integer,
      0, 0, 0;
    return;
  end if;

  if exists (
    with role_aliases as (
      select item_row.id,
        'role_source_' || pg_catalog.lpad(
          pg_catalog.row_number() over (order by
            pg_catalog.array_position(array[
              'must_have','nice_to_have','anti_pattern','target_company',
              'target_background','salary_band','location_rule','seniority',
              'selling_point'
            ]::text[], item_row.section), item_row.ordinal, item_row.id
          )::text, 3, '0'
        ) as source_key,
        private.strategy_sha256(item_row.display_text) as content_checksum
      from app.role_brain_items as item_row
      where item_row.role_brain_version_id = role_version.id
    ), company_aliases as (
      select item_row.id,
        'company_source_' || pg_catalog.lpad(
          pg_catalog.row_number() over (order by
            pg_catalog.array_position(array[
              'what_they_do','stage_and_funding','competitor','talent_source',
              'selling_point'
            ]::text[], item_row.section), item_row.ordinal, item_row.id
          )::text, 3, '0'
        ) as source_key,
        private.strategy_sha256(item_row.display_text) as content_checksum
      from app.company_brain_items as item_row
      where item_row.company_brain_version_id = company_version.id
    ), supplied as (
      select source.value
      from pg_catalog.jsonb_array_elements(grounding_json -> 'entries') entry(value)
      cross join lateral pg_catalog.jsonb_array_elements(
        entry.value -> 'sources'
      ) source(value)
    )
    select 1 from supplied
    left join role_aliases on supplied.value ->> 'sourceKind'
        = 'role_brain_item'
      and role_aliases.source_key = supplied.value ->> 'sourceKey'
      and role_aliases.content_checksum
        = supplied.value ->> 'contentChecksum'
    left join company_aliases on supplied.value ->> 'sourceKind'
        = 'company_brain_item'
      and company_aliases.source_key = supplied.value ->> 'sourceKey'
      and company_aliases.content_checksum
        = supplied.value ->> 'contentChecksum'
    where (supplied.value ->> 'sourceKind' = 'role_brain_item'
        and role_aliases.id is null)
      or (supplied.value ->> 'sourceKind' = 'company_brain_item'
        and company_aliases.id is null)
  ) or not private.strategy_generated_coordinates_are_grounded(
    filters_json, grounding_json, role_version.id, company_version.id
  ) or not private.strategy_generated_anti_patterns_are_grounded(
    criteria_json, grounding_json, role_version.id
  ) then
    update app.ai_runs as run_row set status = 'failed',
      completed_at = pg_catalog.transaction_timestamp(),
      error_code = 'strategy_sources_invalid', error_detail = null,
      input_token_count = p_input_token_count,
      output_token_count = p_output_token_count,
      total_token_count = p_input_token_count + p_output_token_count,
      provider_response_id = p_provider_response_id,
      usage_measurement_status = p_usage_measurement_status,
      cost_calculation_status = 'unknown'
    where run_row.id = run_record.id;
    update app.job_runs as job_row set status = 'failed',
      completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'strategy_sources_invalid'
    where job_row.id = target.id;
    return query select 'invalid_content'::text, null::uuid, null::integer,
      0, 0, 0;
    return;
  end if;

  select coalesce(pg_catalog.max(version_row.version_number), 0) + 1
  into next_version
  from app.strategy_versions as version_row
  where version_row.strategy_id = strategy_record.id;
  select pg_catalog.count(*)::integer into returned_filter_count
  from (
    select item_key from private.strategy_filter_leaf_ids(filters_json -> 'root')
    union all
    select leaves.item_key
    from pg_catalog.jsonb_array_elements(filters_json -> 'hardConstraints') clause(value)
    cross join lateral private.strategy_filter_leaf_ids(clause.value) leaves
  ) filters;
  returned_criterion_count := pg_catalog.jsonb_array_length(
    criteria_json -> 'items'
  );
  select pg_catalog.count(*)::integer into returned_source_count
  from pg_catalog.jsonb_array_elements(grounding_json -> 'entries') entry(value)
  cross join lateral pg_catalog.jsonb_array_elements(
    entry.value -> 'sources'
  ) source(value);

  insert into app.strategy_versions (
    id, strategy_id, version_number, parent_version_id, source,
    role_brain_version_id, company_brain_version_id, filters_json,
    filters_display_text, criteria_display_text, generation_prompt,
    change_reason, readable_diff_json, ai_run_id, created_by_member_id,
    schema_version, filters_schema_version, criteria_schema_version,
    mapping_contract_id, role_id, company_id, role_brain_id,
    company_brain_id, content_checksum, grounding_checksum,
    creation_channel, initiated_by_member_id
  ) values (
    created_version_id, strategy_record.id, next_version,
    strategy_record.current_version_id, 'brain_generated',
    role_version.id, company_version.id, filters_json,
    private.render_strategy_filters_v1(filters_json),
    private.render_strategy_criteria_v1(criteria_json), null, null, null,
    run_record.id, null, 2, 1, 1,
    'crust-person-search-2025-11-01.strategy-filters-v1',
    role_record.id, company_record.id, role_brain_record.id,
    company_brain_record.id, calculated_content_checksum,
    calculated_grounding_checksum, 'brain_generation', requester.id
  );

  for criterion in
    select item.value
    from pg_catalog.jsonb_array_elements(criteria_json -> 'items') item(value)
  loop
    insert into app.strategy_criteria (
      strategy_version_id, criterion_key, label, description, effect,
      weight_label, weight, ordinal, source_role_brain_item_key,
      hard_constraint_filter_ids
    ) values (
      created_version_id, criterion ->> 'id', criterion ->> 'label',
      criterion ->> 'description', criterion ->> 'effect',
      criterion ->> 'weightLabel', (criterion ->> 'magnitude')::numeric,
      (criterion ->> 'ordinal')::integer, null,
      array(select value from pg_catalog.jsonb_array_elements_text(
        criterion -> 'hardConstraintFilterIds'
      ) item(value))
    );
  end loop;

  for grounding_entry in
    select entry.value
    from pg_catalog.jsonb_array_elements(grounding_json -> 'entries') entry(value)
  loop
    for grounding_source in
      select source.value
      from pg_catalog.jsonb_array_elements(
        grounding_entry -> 'sources'
      ) source(value)
    loop
      resolved_role_item_id := null;
      resolved_company_item_id := null;
      if grounding_source ->> 'sourceKind' = 'role_brain_item' then
        select ranked.id into resolved_role_item_id
        from (
          select item_row.id,
            'role_source_' || pg_catalog.lpad(
              pg_catalog.row_number() over (order by
                pg_catalog.array_position(array[
                  'must_have','nice_to_have','anti_pattern','target_company',
                  'target_background','salary_band','location_rule','seniority',
                  'selling_point'
                ]::text[], item_row.section), item_row.ordinal, item_row.id
              )::text, 3, '0'
            ) as source_key
          from app.role_brain_items as item_row
          where item_row.role_brain_version_id = role_version.id
        ) ranked
        where ranked.source_key = grounding_source ->> 'sourceKey';
      else
        select ranked.id into resolved_company_item_id
        from (
          select item_row.id,
            'company_source_' || pg_catalog.lpad(
              pg_catalog.row_number() over (order by
                pg_catalog.array_position(array[
                  'what_they_do','stage_and_funding','competitor','talent_source',
                  'selling_point'
                ]::text[], item_row.section), item_row.ordinal, item_row.id
              )::text, 3, '0'
            ) as source_key
          from app.company_brain_items as item_row
          where item_row.company_brain_version_id = company_version.id
        ) ranked
        where ranked.source_key = grounding_source ->> 'sourceKey';
      end if;
      insert into app.strategy_content_sources (
        strategy_version_id, block_kind, item_key, source_ordinal,
        source_kind, role_brain_version_id, role_brain_item_id,
        company_brain_version_id, company_brain_item_id, content_checksum
      ) values (
        created_version_id,
        case grounding_entry ->> 'block'
          when 'filters' then 'filter' else 'criterion' end,
        grounding_entry ->> 'itemKey',
        (select pg_catalog.count(*)::integer
          from app.strategy_content_sources as prior
          where prior.strategy_version_id = created_version_id
            and prior.block_kind = case grounding_entry ->> 'block'
              when 'filters' then 'filter' else 'criterion' end
            and prior.item_key = grounding_entry ->> 'itemKey'),
        grounding_source ->> 'sourceKind',
        case when resolved_role_item_id is null then null else role_version.id end,
        resolved_role_item_id,
        case when resolved_company_item_id is null then null else company_version.id end,
        resolved_company_item_id,
        grounding_source ->> 'contentChecksum'
      );
    end loop;
  end loop;

  update app.ai_runs as run_row
  set status = 'succeeded', output_json = p_output_json,
    output_schema_version = 1, error_code = null, error_detail = null,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    provider_response_id = p_provider_response_id,
    usage_measurement_status = p_usage_measurement_status,
    cost_calculation_status = 'unknown', tool_call_count = 0,
    completed_at = pg_catalog.transaction_timestamp()
  where run_row.id = run_record.id;
  update app.strategy_generation_jobs as detail_row
  set result_strategy_version_id = created_version_id
  where detail_row.job_run_id = detail_record.job_run_id;
  update app.strategies as strategy_row
  set current_version_id = created_version_id,
    lock_version = strategy_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where strategy_row.id = strategy_record.id;
  update app.job_runs as job_row
  set status = 'succeeded',
    output_summary_json = pg_catalog.jsonb_build_object(
      'outcome', 'created', 'versionId', created_version_id,
      'versionNumber', next_version, 'filterCount', returned_filter_count,
      'criterionCount', returned_criterion_count,
      'sourceCount', returned_source_count
    ), completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
    lease_expires_at = null, error_code = null
  where job_row.id = target.id;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    'strategy.generation_completed', 'strategy_version', created_version_id,
    'system', null, target.correlation_id,
    pg_catalog.jsonb_build_object(
      'baseStrategyVersionId', detail_record.base_strategy_version_id,
      'baseStrategyLockVersion', detail_record.base_strategy_lock_version
    ),
    pg_catalog.jsonb_build_object(
      'strategyId', strategy_record.id, 'versionNumber', next_version,
      'aiRunId', run_record.id, 'jobId', target.id,
      'contentChecksum', calculated_content_checksum,
      'groundingChecksum', calculated_grounding_checksum,
      'filterCount', returned_filter_count,
      'criterionCount', returned_criterion_count,
      'sourceCount', returned_source_count
    ), pg_catalog.transaction_timestamp()
  );
  return query select 'created'::text, created_version_id, next_version,
    returned_filter_count, returned_criterion_count, returned_source_count;
end
$function$;

create function private.recover_strategy_work(p_limit integer)
returns table (job_id uuid, outbox_event_id uuid, outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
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
  created_event_id uuid;
  invalid_code text;
begin
  if p_limit is null or p_limit < 1 or p_limit > 25 then
    raise exception using errcode = '22023',
      message = 'Strategy recovery input is invalid.';
  end if;

  for target in
    select job_row.*
    from app.job_runs as job_row
    join app.outbox_events as event_row
      on event_row.id = job_row.workflow_outbox_event_id
    where job_row.job_type = 'generate-strategy-v1'
      and job_row.subject_type = 'strategy'
      and (
        (job_row.status = 'processing'
          and job_row.lease_expires_at <= pg_catalog.transaction_timestamp())
        or (
          job_row.status = 'pending'
          and event_row.status = 'dead_lettered'
        )
        or (
          job_row.status = 'pending'
          and job_row.inngest_run_id is null
          and event_row.status = 'succeeded'
          and event_row.published_at <= pg_catalog.transaction_timestamp()
            - interval '10 minutes'
        )
      )
    order by job_row.created_at, job_row.id
    for update of job_row skip locked
    limit p_limit
  loop
    select detail_row.* into detail_record
    from app.strategy_generation_jobs as detail_row
    where detail_row.job_run_id = target.id
    for share;
    select event_row.* into event_record
    from app.outbox_events as event_row
    where event_row.id = target.workflow_outbox_event_id
    for share;
    if detail_record.job_run_id is null or event_record.id is null
      or event_record.event_type <> 'provena/strategy.generate.requested.v1'
      or event_record.aggregate_type <> 'strategy'
      or event_record.aggregate_id <> detail_record.strategy_id
      or event_record.payload_schema_version <> 1
      or event_record.correlation_id <> target.correlation_id
      or event_record.payload_json <> pg_catalog.jsonb_build_object(
        'schemaVersion', 1,
        'recordId', target.id,
        'outboxEventId', event_record.id,
        'companyId', detail_record.company_id,
        'roleId', detail_record.role_id,
        'candidacyId', null,
        'correlationId', target.correlation_id,
        'causationId', event_record.causation_id
      ) then
      continue;
    end if;

    if target.status = 'pending' and event_record.status = 'dead_lettered' then
      update app.job_runs as job_row
      set status = 'failed', completed_at = pg_catalog.transaction_timestamp(),
        heartbeat_at = pg_catalog.transaction_timestamp(),
        error_code = 'dispatch_dead_lettered'
      where job_row.id = target.id;
      insert into app.operator_tasks (type, company_id, status, dedupe_key)
      values ('provider_failure', detail_record.company_id, 'open',
        'outbox_event:' || event_record.id::text)
      on conflict (dedupe_key) where status = 'open' do nothing;
      job_id := target.id;
      outbox_event_id := event_record.id;
      outcome := 'dispatch_dead_lettered';
      return next;
      continue;
    end if;

    if target.status = 'processing' then
      update app.ai_runs as run_row
      set status = 'cancelled', completed_at = pg_catalog.transaction_timestamp(),
        error_code = 'claim_lease_expired', error_detail = null
      where run_row.job_run_id = target.id
        and run_row.execution_attempt_number = target.execution_attempt_count
        and run_row.status = 'processing';
      if target.execution_attempt_count >= 6 then
        update app.job_runs as job_row
        set status = 'dead_lettered',
          completed_at = pg_catalog.transaction_timestamp(),
          heartbeat_at = pg_catalog.transaction_timestamp(),
          claim_token = null, lease_expires_at = null,
          error_code = 'automatic_retries_exhausted'
        where job_row.id = target.id;
        insert into app.operator_tasks (type, company_id, status, dedupe_key)
        values ('provider_failure', detail_record.company_id, 'open',
          'strategy_job:' || target.id::text)
        on conflict (dedupe_key) where status = 'open' do nothing;
        job_id := target.id;
        outbox_event_id := null;
        outcome := 'dead_lettered';
        return next;
        continue;
      end if;

      select member_row.* into requester
      from app.members as member_row
      where member_row.id = detail_record.requester_member_id
      for share;
      select company_row.* into company_record
      from app.companies as company_row
      where company_row.id = detail_record.company_id
      for share;
      select role_row.* into role_record
      from app.roles as role_row
      where role_row.id = detail_record.role_id
        and role_row.company_id = detail_record.company_id
      for share;
      select prompt_row.* into prompt_record
      from app.ai_prompt_versions as prompt_row
      where prompt_row.id = detail_record.prompt_version_id
        and prompt_row.schema_hash = detail_record.prompt_schema_hash
      for key share;
      select brain_row.* into role_brain_record
      from app.role_brains as brain_row
      where brain_row.id = detail_record.role_brain_id
      for update;
      select version_row.* into role_version
      from app.role_brain_versions as version_row
      where version_row.id = detail_record.role_brain_version_id
      for share;
      select brain_row.* into company_brain_record
      from app.company_brains as brain_row
      where brain_row.id = detail_record.company_brain_id
      for update;
      select version_row.* into company_version
      from app.company_brain_versions as version_row
      where version_row.id = detail_record.company_brain_version_id
      for share;
      select strategy_row.* into strategy_record
      from app.strategies as strategy_row
      where strategy_row.id = detail_record.strategy_id
      for update;
      invalid_code := case
        when requester.id is null
          or requester.status <> 'active'::app.member_status
          then 'requester_revoked'
        when company_record.id is null or company_record.status <> 'active'
          or company_record.archived_at is not null or role_record.id is null
          or role_record.status = 'archived' or role_record.archived_at is not null
          then 'role_or_company_inactive'
        when prompt_record.id is null or prompt_record.capability
            <> 'strategy_generation' or prompt_record.activated_at is null
          or prompt_record.retired_at is not null then 'prompt_retired'
        when role_brain_record.current_version_id is distinct from
            detail_record.role_brain_version_id
          or role_brain_record.latest_approved_version_id is distinct from
            detail_record.role_brain_version_id
          or role_brain_record.lock_version is distinct from
            detail_record.role_brain_lock_version
          or role_version.content_checksum is distinct from
            detail_record.role_brain_content_checksum
          or company_brain_record.current_version_id is distinct from
            detail_record.company_brain_version_id
          or company_brain_record.lock_version is distinct from
            detail_record.company_brain_lock_version
          or company_version.content_checksum is distinct from
            detail_record.company_brain_content_checksum
          or not private.strategy_company_brain_version_is_ready(
            company_version.id
          )
          or strategy_record.current_version_id is distinct from
            detail_record.base_strategy_version_id
          or strategy_record.lock_version is distinct from
            detail_record.base_strategy_lock_version then 'stale_input'
        else null
      end;
      if invalid_code is not null then
        update app.job_runs as job_row
        set status = 'cancelled', completed_at = pg_catalog.transaction_timestamp(),
          heartbeat_at = pg_catalog.transaction_timestamp(),
          claim_token = null, lease_expires_at = null,
          error_code = invalid_code
        where job_row.id = target.id;
        continue;
      end if;

      created_event_id := pg_catalog.gen_random_uuid();
      insert into app.outbox_events (
        id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id, causation_id
      ) values (
        created_event_id, 'strategy', detail_record.strategy_id,
        'provena/strategy.generate.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1, 'recordId', target.id,
          'outboxEventId', created_event_id,
          'companyId', detail_record.company_id,
          'roleId', detail_record.role_id, 'candidacyId', null,
          'correlationId', target.correlation_id,
          'causationId', event_record.id
        ), 1,
        'strategy:generation:' || target.id::text || ':lease-recovery:'
          || target.execution_attempt_count::text,
        target.correlation_id, event_record.id
      );
      update app.job_runs as job_row
      set status = 'pending', completed_at = null, claim_token = null,
        lease_expires_at = null, inngest_run_id = null,
        workflow_outbox_event_id = created_event_id,
        preclaim_recovery_count = 0, error_code = 'claim_lease_expired'
      where job_row.id = target.id;
      job_id := target.id;
      outbox_event_id := created_event_id;
      outcome := 'requeued_expired';
      return next;
      continue;
    end if;

    if target.preclaim_recovery_count = 0 then
      created_event_id := pg_catalog.gen_random_uuid();
      insert into app.outbox_events (
        id, aggregate_type, aggregate_id, event_type, payload_json,
        payload_schema_version, idempotency_key, correlation_id, causation_id
      ) values (
        created_event_id, 'strategy', detail_record.strategy_id,
        'provena/strategy.generate.requested.v1',
        pg_catalog.jsonb_build_object(
          'schemaVersion', 1, 'recordId', target.id,
          'outboxEventId', created_event_id,
          'companyId', detail_record.company_id,
          'roleId', detail_record.role_id, 'candidacyId', null,
          'correlationId', target.correlation_id,
          'causationId', event_record.id
        ), 1,
        'strategy:generation:' || target.id::text || ':preclaim:'
          || event_record.id::text,
        target.correlation_id, event_record.id
      );
      update app.job_runs as job_row
      set workflow_outbox_event_id = created_event_id,
        preclaim_recovery_count = 1, error_code = 'workflow_start_delayed'
      where job_row.id = target.id;
      job_id := target.id;
      outbox_event_id := created_event_id;
      outcome := 'requeued_preclaim';
      return next;
    else
      update app.job_runs as job_row
      set status = 'dead_lettered',
        completed_at = pg_catalog.transaction_timestamp(),
        heartbeat_at = pg_catalog.transaction_timestamp(),
        error_code = 'workflow_start_unavailable'
      where job_row.id = target.id;
      insert into app.operator_tasks (type, company_id, status, dedupe_key)
      values ('provider_failure', detail_record.company_id, 'open',
        'strategy_job:' || target.id::text)
      on conflict (dedupe_key) where status = 'open' do nothing;
      job_id := target.id;
      outbox_event_id := null;
      outcome := 'dead_lettered';
      return next;
    end if;
  end loop;
end
$function$;

create function private.load_role_strategy_workspace(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (outcome text, workspace_json jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  actor_record app.members%rowtype;
  company_record app.companies%rowtype;
  role_record app.roles%rowtype;
  strategy_record app.strategies%rowtype;
  role_brain_record app.role_brains%rowtype;
  role_version app.role_brain_versions%rowtype;
  company_brain_record app.company_brains%rowtype;
  company_version app.company_brain_versions%rowtype;
  current_version app.strategy_versions%rowtype;
  current_run app.ai_runs%rowtype;
  approval_record app.strategy_approvals%rowtype;
  generation_record app.job_runs%rowtype;
  generation_detail app.strategy_generation_jobs%rowtype;
  current_content jsonb;
  current_grounding jsonb;
  current_version_json jsonb;
  current_run_json jsonb;
  approval_json jsonb;
  generation_json jsonb;
  role_brain_json jsonb;
  company_brain_json jsonb;
  workspace_state text;
  unavailable_reason text;
  returned_outcome text;
  coverage_state text := 'unavailable';
  generation_eligible boolean := false;
  generation_matches_current boolean := false;
  prerequisites_ready boolean := false;
  upstream_current boolean := false;
  expected_base_snapshot_checksum text;
begin
  if p_actor_member_id is null or p_actor_auth_user_id is null
    or p_role_id is null then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  select member_row.* into actor_record
  from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status;
  if actor_record.id is null then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id;
  if company_record.id is null then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;

  select brain_row.* into role_brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = role_record.id;
  select version_row.* into role_version
  from app.role_brain_versions as version_row
  where version_row.id = role_brain_record.current_version_id;
  select brain_row.* into company_brain_record
  from app.company_brains as brain_row
  where brain_row.company_id = company_record.id;
  select version_row.* into company_version
  from app.company_brain_versions as version_row
  where version_row.id = company_brain_record.current_version_id;
  select strategy_row.* into strategy_record
  from app.strategies as strategy_row
  where strategy_row.role_id = role_record.id
    and strategy_row.company_id = company_record.id;

  if strategy_record.id is not null then
    select version_row.* into current_version
    from app.strategy_versions as version_row
    where version_row.id = strategy_record.current_version_id
      and version_row.strategy_id = strategy_record.id;
    if current_version.id is not null then
      expected_base_snapshot_checksum := case current_version.schema_version
        when 1 then private.strategy_legacy_snapshot_checksum(current_version.id)
        else current_version.content_checksum
      end;
    end if;
    select job_row.* into generation_record
    from app.job_runs as job_row
    join app.strategy_generation_jobs as detail_row
      on detail_row.job_run_id = job_row.id
    where detail_row.strategy_id = strategy_record.id
    order by job_row.created_at desc, job_row.attempt_number desc, job_row.id desc
    limit 1;
    if generation_record.id is not null then
      select detail_row.* into generation_detail
      from app.strategy_generation_jobs as detail_row
      where detail_row.job_run_id = generation_record.id;
      generation_matches_current :=
        (
          generation_detail.base_strategy_version_id
            is not distinct from strategy_record.current_version_id
          and generation_detail.base_snapshot_checksum
            is not distinct from expected_base_snapshot_checksum
          and generation_detail.role_brain_version_id
            is not distinct from role_brain_record.current_version_id
          and generation_detail.company_brain_version_id
            is not distinct from company_brain_record.current_version_id
        ) or (
          generation_record.status = 'succeeded'
          and generation_detail.result_strategy_version_id
            is not distinct from strategy_record.current_version_id
          and generation_detail.role_brain_version_id
            is not distinct from role_brain_record.current_version_id
          and generation_detail.company_brain_version_id
            is not distinct from company_brain_record.current_version_id
        );
    end if;
  end if;

  if company_version.id is not null
    and private.strategy_company_brain_version_is_ready(
      company_version.id
    ) then
    select case
      when supported_count = 5 then 'all_supported'
      when supported_count = 0 then 'all_unknown'
      else 'partial'
    end into coverage_state
    from (
      select pg_catalog.count(*) filter (
        where section.value ->> 'coverage' = 'supported'
      )::integer as supported_count
      from pg_catalog.jsonb_each(
        company_version.section_coverage_json
      ) section(name, value)
    ) counted;
  end if;
  role_brain_json := pg_catalog.jsonb_build_object(
    'id', role_brain_record.id,
    'currentVersionId', role_brain_record.current_version_id,
    'currentSchemaVersion', role_version.schema_version,
    'latestApprovedVersionId', role_brain_record.latest_approved_version_id
  );
  company_brain_json := pg_catalog.jsonb_build_object(
    'id', company_brain_record.id,
    'currentVersionId', company_brain_record.current_version_id,
    'currentSchemaVersion', company_version.schema_version,
    'coverageState', coverage_state
  );

  if current_version.id is not null then
    select run_row.* into current_run
    from app.ai_runs as run_row
    where run_row.id = current_version.ai_run_id;
    current_run_json := case
      when current_run.id is null
        or current_run.usage_measurement_status not in ('reported','unknown')
        or current_run.input_token_count is null
        or current_run.output_token_count is null
        or (
          current_run.usage_measurement_status = 'unknown'
          and (
            current_run.input_token_count <> 0
            or current_run.output_token_count <> 0
          )
        ) then null
      else
      pg_catalog.jsonb_build_object(
        'id', current_run.id,
        'promptVersionId', current_run.prompt_version_id,
        'provider', current_run.provider,
        'model', current_run.model,
        'inputTokenCount', current_run.input_token_count,
        'outputTokenCount', current_run.output_token_count,
        'usageMeasurementStatus', current_run.usage_measurement_status
      ) end;
    if current_version.schema_version = 2 then
      current_content := pg_catalog.jsonb_build_object(
        'filters', current_version.filters_json,
        'criteria', private.strategy_criteria_json_from_rows(current_version.id)
      );
      current_grounding := private.strategy_grounding_json_from_rows(
        current_version.id
      );
    end if;
    current_version_json := pg_catalog.jsonb_build_object(
      'id', current_version.id,
      'versionNumber', current_version.version_number,
      'parentVersionId', current_version.parent_version_id,
      'schemaVersion', current_version.schema_version,
      'creationChannel', case when current_version.schema_version = 2
        then current_version.creation_channel else null end,
      'initiatedByMemberId', current_version.initiated_by_member_id,
      'roleBrainVersionId', current_version.role_brain_version_id,
      'companyBrainVersionId', current_version.company_brain_version_id,
      'filtersSchemaVersion', case when current_version.schema_version = 2
        then current_version.filters_schema_version else null end,
      'criteriaSchemaVersion', case when current_version.schema_version = 2
        then current_version.criteria_schema_version else null end,
      'mappingContractId', case when current_version.schema_version = 2
        then current_version.mapping_contract_id else null end,
      'content', case when current_version.schema_version = 2
        then current_content else null end,
      'contentChecksum', case when current_version.schema_version = 2
        then current_version.content_checksum else null end,
      'snapshotChecksum', expected_base_snapshot_checksum,
      'grounding', case when current_version.schema_version = 2
        then current_grounding else null end,
      'groundingChecksum', case when current_version.schema_version = 2
        then current_version.grounding_checksum else null end,
      'filtersDisplayText', current_version.filters_display_text,
      'criteriaDisplayText', current_version.criteria_display_text,
      'reason', current_version.change_reason,
      'aiRun', current_run_json,
      'createdAt', current_version.created_at
    );
  end if;

  if strategy_record.latest_approved_version_id is not null then
    select approval_row.* into approval_record
    from app.strategy_approvals as approval_row
    where approval_row.strategy_version_id
      = strategy_record.latest_approved_version_id;
    if approval_record.id is not null then
      approval_json := pg_catalog.jsonb_build_object(
        'id', approval_record.id,
        'versionId', approval_record.strategy_version_id,
        'contentChecksum', approval_record.strategy_content_checksum,
        'approvedByMemberId', approval_record.approved_by_member_id,
        'approvedAt', approval_record.approved_at
      );
    end if;
  end if;
  if generation_record.id is not null and (
    generation_matches_current
    or generation_record.status in ('pending','processing')
  ) then
    generation_json := pg_catalog.jsonb_build_object(
      'jobId', generation_record.id,
      'outboxEventId', generation_record.workflow_outbox_event_id,
      'correlationId', generation_record.correlation_id,
      'attemptNumber', generation_record.attempt_number,
      'executionAttemptCount', generation_record.execution_attempt_count,
      'status', generation_record.status,
      'errorCode', generation_record.error_code,
      'createdAt', generation_record.created_at,
      'startedAt', generation_record.started_at,
      'heartbeatAt', generation_record.heartbeat_at,
      'leaseExpiresAt', generation_record.lease_expires_at,
      'completedAt', generation_record.completed_at,
      'triggerKind', generation_record.trigger_kind,
      'promptVersionId', generation_detail.prompt_version_id,
      'retryEligible', coalesce(
        generation_record.status in ('failed','dead_lettered')
        and generation_record.attempt_number < 3
        and company_record.status = 'active'
        and company_record.archived_at is null
        and role_record.status <> 'archived'
        and role_record.archived_at is null
        and strategy_record.id is not null
        and role_brain_record.id = generation_detail.role_brain_id
        and role_brain_record.current_version_id
          = generation_detail.role_brain_version_id
        and role_brain_record.latest_approved_version_id
          = generation_detail.role_brain_version_id
        and role_brain_record.lock_version
          = generation_detail.role_brain_lock_version
        and role_version.id = generation_detail.role_brain_version_id
        and role_version.schema_version = 1
        and role_version.content_checksum
          = generation_detail.role_brain_content_checksum
        and company_brain_record.id = generation_detail.company_brain_id
        and company_brain_record.current_version_id
          = generation_detail.company_brain_version_id
        and company_brain_record.lock_version
          = generation_detail.company_brain_lock_version
        and company_version.id = generation_detail.company_brain_version_id
        and company_version.content_checksum
          = generation_detail.company_brain_content_checksum
        and private.strategy_company_brain_version_is_ready(
          company_version.id
        )
        and strategy_record.current_version_id
          is not distinct from generation_detail.base_strategy_version_id
        and strategy_record.lock_version
          = generation_detail.base_strategy_lock_version
        and exists (
          select 1
          from app.ai_prompt_versions as retry_prompt
          where retry_prompt.capability = 'strategy_generation'
            and retry_prompt.activated_at is not null
            and retry_prompt.retired_at is null
        )
        and not exists (
          select 1
          from app.job_runs as active_retry_job
          where active_retry_job.job_type = 'generate-strategy-v1'
            and active_retry_job.subject_id = strategy_record.id
            and active_retry_job.status in ('pending','processing')
        )
        and not exists (
          select 1
          from app.strategy_generation_jobs as successor
          where successor.predecessor_job_run_id = generation_record.id
        ), false
      )
    );
  end if;

  prerequisites_ready := role_brain_record.id is not null
    and role_version.id is not null and role_version.schema_version = 1
    and role_brain_record.current_version_id
      = role_brain_record.latest_approved_version_id
    and company_brain_record.id is not null and company_version.id is not null
    and private.strategy_company_brain_version_is_ready(
      company_version.id
    );
  upstream_current := prerequisites_ready
    and current_version.id is not null
    and current_version.schema_version = 2
    and current_version.role_brain_version_id = role_brain_record.current_version_id
    and current_version.company_brain_version_id
      = company_brain_record.current_version_id
    and current_version.filters_schema_version = 1
    and current_version.criteria_schema_version = 1
    and current_version.mapping_contract_id =
      'crust-person-search-2025-11-01.strategy-filters-v1';
  generation_eligible := company_record.status = 'active'
    and company_record.archived_at is null
    and role_record.status <> 'archived' and role_record.archived_at is null
    and strategy_record.id is not null and prerequisites_ready
    and not upstream_current
    and not exists (
      select 1 from app.job_runs as active_job
      where active_job.job_type = 'generate-strategy-v1'
        and active_job.subject_id = strategy_record.id
        and active_job.status in ('pending','processing')
    )
    and not exists (
      select 1 from (
        select exact_job.status
        from app.job_runs as exact_job
        join app.strategy_generation_jobs as exact_detail
          on exact_detail.job_run_id = exact_job.id
        where exact_detail.strategy_id = strategy_record.id
          and exact_detail.base_strategy_version_id
            is not distinct from strategy_record.current_version_id
          and exact_detail.base_snapshot_checksum
            is not distinct from expected_base_snapshot_checksum
          and exact_detail.role_brain_version_id
            = role_brain_record.current_version_id
          and exact_detail.company_brain_version_id
            = company_brain_record.current_version_id
        order by exact_job.created_at desc, exact_job.id desc
        limit 1
      ) as latest_exact
      where latest_exact.status in ('failed','dead_lettered')
    )
    and exists (
      select 1 from app.ai_prompt_versions as active_prompt
      where active_prompt.capability = 'strategy_generation'
        and active_prompt.activated_at is not null
        and active_prompt.retired_at is null
    );

  unavailable_reason := case
    when company_record.status <> 'active' or company_record.archived_at is not null
      or role_record.status = 'archived' or role_record.archived_at is not null
      then 'role_or_company_inactive'
    when strategy_record.id is null then 'strategy_root_missing'
    when current_version.id is null and (
      role_brain_record.id is null
      or role_brain_record.current_version_id is null
      or role_brain_record.current_version_id
        is distinct from role_brain_record.latest_approved_version_id
    ) then 'role_brain_not_approved'
    when current_version.id is null and role_version.schema_version <> 1
      then 'brain_schema_unavailable'
    when current_version.id is null and (
      company_brain_record.id is null or company_version.id is null
      or not private.strategy_company_brain_version_is_ready(
        company_version.id
      )
    ) then 'company_brain_unavailable'
    when current_version.id is null and not exists (
        select 1 from app.ai_prompt_versions as active_prompt
        where active_prompt.capability = 'strategy_generation'
          and active_prompt.activated_at is not null
          and active_prompt.retired_at is null
      ) then 'prompt_unavailable'
    else null
  end;

  if unavailable_reason is not null then
    returned_outcome := 'unavailable';
    workspace_state := 'unavailable';
  elsif generation_record.status in ('pending','processing') then
    returned_outcome := 'ready';
    workspace_state := case
      when generation_record.status = 'pending'
        and generation_record.attempt_number = 1
        and generation_record.execution_attempt_count = 0
        and generation_record.error_code is null
        and generation_record.started_at is null
        and generation_record.heartbeat_at is null then 'queued'
      when generation_record.status = 'processing'
        and generation_record.attempt_number = 1
        and generation_record.execution_attempt_count = 1
        and generation_record.error_code is null
        and generation_record.started_at is not null
        and generation_record.heartbeat_at is not null
        and generation_record.lease_expires_at is not null then 'processing'
      else 'retrying'
    end;
  elsif current_version.id is null and (
    generation_record.id is null
    or generation_record.status = 'cancelled'
    or not generation_matches_current
  ) then
    returned_outcome := 'not_started';
    workspace_state := 'not_started';
  elsif current_version.id is null then
    returned_outcome := 'ready';
    workspace_state := 'failed';
  elsif not upstream_current
    or current_version.filters_schema_version is distinct from 1
    or current_version.criteria_schema_version is distinct from 1
    or current_version.mapping_contract_id is distinct from
      'crust-person-search-2025-11-01.strategy-filters-v1' then
    returned_outcome := 'ready';
    workspace_state := 'stale';
  elsif strategy_record.latest_approved_version_id = current_version.id
    and approval_record.id is not null
    and approval_record.strategy_content_checksum
      = current_version.content_checksum then
    returned_outcome := 'ready';
    workspace_state := 'approved';
  else
    returned_outcome := 'ready';
    workspace_state := case current_version.creation_channel
      when 'brain_generation' then 'generated_unreviewed'
      else 'changed_unreviewed'
    end;
  end if;

  return query select returned_outcome,
    pg_catalog.jsonb_build_object(
      'company', pg_catalog.jsonb_build_object(
        'id', company_record.id, 'name', company_record.name,
        'status', company_record.status
      ),
      'role', pg_catalog.jsonb_build_object(
        'id', role_record.id, 'title', role_record.title,
        'status', role_record.status
      ),
      'strategy', case when strategy_record.id is null then null else
        pg_catalog.jsonb_build_object(
          'id', strategy_record.id, 'lockVersion', strategy_record.lock_version
        ) end,
      'roleBrain', role_brain_json,
      'companyBrain', company_brain_json,
      'currentVersion', current_version_json,
      'latestApproval', approval_json,
      'latestGeneration', generation_json,
      'state', workspace_state,
      'unavailableReason', unavailable_reason,
      'generationEligible', generation_eligible
    );
end
$function$;

create function private.fail_strategy_generation(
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
returns table (outcome text, job_status app.work_status)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  run_record app.ai_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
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
      'strategy_checksum_mismatch'
    )
    or p_retryable is distinct from (p_error_code in (
      'provider_rate_limited','provider_timeout','provider_unavailable'
    ))
    or p_input_token_count is null or p_input_token_count < 0
    or p_input_token_count > 100000000
    or p_output_token_count is null or p_output_token_count < 0
    or p_output_token_count > 100000000
    or p_usage_measurement_status not in ('unknown','reported')
    or (p_usage_measurement_status = 'unknown'
      and (p_input_token_count <> 0 or p_output_token_count <> 0))
    or (p_provider_response_id is not null and (
      pg_catalog.btrim(p_provider_response_id) <> p_provider_response_id
      or pg_catalog.char_length(p_provider_response_id) not between 1 and 255
    )) then
    raise exception using errcode = '22023',
      message = 'Strategy generation failure input is invalid.';
  end if;
  select job_row.* into target
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-strategy-v1'
    and job_row.subject_type = 'strategy'
  for update;
  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = target.id
  for share;
  select run_row.* into run_record
  from app.ai_runs as run_row
  where run_row.id = p_ai_run_id and run_row.job_run_id = target.id
    and run_row.execution_attempt_number = target.execution_attempt_count
  for update;
  if target.id is null or detail_record.job_run_id is null
    or run_record.id is null or target.status <> 'processing'
    or run_record.status <> 'processing'
    or target.claim_token is distinct from p_claim_token
    or target.lease_expires_at <= pg_catalog.transaction_timestamp() then
    return query select 'claim_lost'::text, null::app.work_status;
    return;
  end if;
  update app.ai_runs as run_row
  set status = 'failed', completed_at = pg_catalog.transaction_timestamp(),
    error_code = p_error_code, error_detail = null,
    input_token_count = p_input_token_count,
    output_token_count = p_output_token_count,
    total_token_count = p_input_token_count + p_output_token_count,
    provider_response_id = p_provider_response_id,
    usage_measurement_status = p_usage_measurement_status,
    cost_calculation_status = 'unknown', tool_call_count = 0
  where run_row.id = run_record.id;
  if p_retryable and target.execution_attempt_count < 6 then
    next_status := 'pending';
    update app.job_runs as job_row
    set status = next_status, completed_at = null,
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = p_error_code
    where job_row.id = target.id;
    return query select 'retry_scheduled'::text, next_status;
    return;
  elsif p_retryable then
    next_status := 'dead_lettered';
    update app.job_runs as job_row
    set status = next_status, completed_at = pg_catalog.transaction_timestamp(),
      heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
      lease_expires_at = null, error_code = 'automatic_retries_exhausted'
    where job_row.id = target.id;
    insert into app.operator_tasks (type, company_id, status, dedupe_key)
    values ('provider_failure', detail_record.company_id, 'open',
      'strategy_job:' || target.id::text)
    on conflict (dedupe_key) where status = 'open' do nothing;
    return query select 'dead_lettered'::text, next_status;
    return;
  end if;
  next_status := 'failed';
  update app.job_runs as job_row
  set status = next_status, completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
    lease_expires_at = null, error_code = p_error_code
  where job_row.id = target.id;
  return query select 'failed'::text, next_status;
end
$function$;

create function private.dead_letter_strategy_generation(
  p_job_id uuid,
  p_outbox_event_id uuid,
  p_workflow_run_id text,
  p_correlation_id uuid
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target app.job_runs%rowtype;
  detail_record app.strategy_generation_jobs%rowtype;
  event_record app.outbox_events%rowtype;
begin
  if p_job_id is null or p_outbox_event_id is null
    or p_correlation_id is null or p_workflow_run_id is null
    or pg_catalog.btrim(p_workflow_run_id) <> p_workflow_run_id
    or pg_catalog.char_length(p_workflow_run_id) not between 1 and 255 then
    raise exception using errcode = '22023',
      message = 'Strategy generation dead-letter input is invalid.';
  end if;
  select job_row.* into target
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'generate-strategy-v1'
    and job_row.subject_type = 'strategy'
  for update;
  select detail_row.* into detail_record
  from app.strategy_generation_jobs as detail_row
  where detail_row.job_run_id = target.id
  for share;
  select event_row.* into event_record
  from app.outbox_events as event_row
  where event_row.id = p_outbox_event_id
    and event_row.event_type = 'provena/strategy.generate.requested.v1'
    and event_row.aggregate_type = 'strategy'
    and event_row.aggregate_id = target.subject_id
    and event_row.payload_schema_version = 1
    and event_row.correlation_id = p_correlation_id
    and event_row.correlation_id = target.correlation_id
    and event_row.payload_json = pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'recordId', target.id,
      'outboxEventId', event_row.id,
      'companyId', detail_record.company_id,
      'roleId', detail_record.role_id,
      'candidacyId', null,
      'correlationId', target.correlation_id,
      'causationId', event_row.causation_id
    )
    and event_row.status in ('processing','succeeded')
  for share;
  if target.id is null or detail_record.job_run_id is null
    or event_record.id is null then
    return query select 'not_eligible'::text;
    return;
  elsif target.workflow_outbox_event_id is distinct from p_outbox_event_id
    or target.inngest_run_id is distinct from p_workflow_run_id
    or target.correlation_id is distinct from p_correlation_id then
    return query select 'claim_lost'::text;
    return;
  elsif target.status in ('succeeded','failed','dead_lettered','cancelled') then
    return query select 'replayed'::text;
    return;
  elsif target.status = 'processing'
    and target.lease_expires_at > pg_catalog.transaction_timestamp() then
    return query select 'not_eligible'::text;
    return;
  end if;
  update app.ai_runs as run_row
  set status = 'cancelled', completed_at = pg_catalog.transaction_timestamp(),
    error_code = 'workflow_retries_exhausted', error_detail = null
  where run_row.job_run_id = target.id and run_row.status = 'processing';
  update app.job_runs as job_row
  set status = 'dead_lettered', completed_at = pg_catalog.transaction_timestamp(),
    heartbeat_at = pg_catalog.transaction_timestamp(), claim_token = null,
    lease_expires_at = null, error_code = 'workflow_retries_exhausted'
  where job_row.id = target.id;
  insert into app.operator_tasks (type, company_id, status, dedupe_key)
  values ('provider_failure', detail_record.company_id, 'open',
    'strategy_job:' || target.id::text)
  on conflict (dedupe_key) where status = 'open' do nothing;
  return query select 'finalized'::text;
end
$function$;

alter function private.create_role_draft_core(
  uuid, uuid, uuid, text, text, text, text, text, text, text,
  text, smallint, uuid, uuid
) rename to create_role_draft_core_pre_strategy;

create function private.create_role_draft_core(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_title text,
  p_hiring_manager_name text,
  p_hiring_manager_email text,
  p_job_description_kind text,
  p_job_description_value text,
  p_extracted_job_description text,
  p_content_checksum text,
  p_scheduling_url text,
  p_weekly_target smallint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  company_id uuid,
  role_brain_id uuid,
  job_description_version_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  created record;
begin
  select result.* into created
  from private.create_role_draft_core_pre_strategy(
    p_actor_member_id, p_actor_auth_user_id, p_company_id, p_title,
    p_hiring_manager_name, p_hiring_manager_email, p_job_description_kind,
    p_job_description_value, p_extracted_job_description, p_content_checksum,
    p_scheduling_url, p_weekly_target, p_idempotency_key, p_correlation_id
  ) as result;
  if created.role_id is not null and created.company_id is not null then
    insert into app.strategies (role_id, company_id)
    values (created.role_id, created.company_id)
    on conflict on constraint strategies_role_id_key do nothing;
  end if;
  return query select created.outcome::text, created.role_id::uuid,
    created.company_id::uuid, created.role_brain_id::uuid,
    created.job_description_version_id::uuid, created.was_replayed::boolean;
end
$function$;

alter function private.create_role_draft_with_company_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text,
  text, text, text, smallint, uuid, uuid
) rename to create_role_draft_with_company_jd_pre_strategy;

create function private.create_role_draft_with_company_and_job_description(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_mode text,
  p_company_id uuid,
  p_company_name text,
  p_company_primary_domain text,
  p_title text,
  p_hiring_manager_name text,
  p_hiring_manager_email text,
  p_job_description_kind text,
  p_job_description_value text,
  p_extracted_job_description text,
  p_content_checksum text,
  p_scheduling_url text,
  p_weekly_target smallint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  role_id uuid,
  company_id uuid,
  role_brain_id uuid,
  job_description_version_id uuid,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  created record;
begin
  select result.* into created
  from private.create_role_draft_with_company_jd_pre_strategy(
    p_actor_member_id, p_actor_auth_user_id, p_company_mode, p_company_id,
    p_company_name, p_company_primary_domain, p_title,
    p_hiring_manager_name, p_hiring_manager_email, p_job_description_kind,
    p_job_description_value, p_extracted_job_description, p_content_checksum,
    p_scheduling_url, p_weekly_target, p_idempotency_key, p_correlation_id
  ) as result;
  if created.role_id is not null and created.company_id is not null then
    insert into app.strategies (role_id, company_id)
    values (created.role_id, created.company_id)
    on conflict on constraint strategies_role_id_key do nothing;
  end if;
  return query select created.outcome::text, created.role_id::uuid,
    created.company_id::uuid, created.role_brain_id::uuid,
    created.job_description_version_id::uuid, created.was_replayed::boolean;
end
$function$;

create function private.protect_strategy_submission_bucket()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    if old.submission_count <> 0 then
      raise exception using errcode = '55000',
        message = 'Used Strategy submission buckets cannot be deleted.';
    end if;
    return old;
  end if;
  if row(
    new.id, new.capability, new.member_id, new.role_id, new.company_id,
    new.bucket_date, new.submission_policy_id, new.created_at
  ) is distinct from row(
    old.id, old.capability, old.member_id, old.role_id, old.company_id,
    old.bucket_date, old.submission_policy_id, old.created_at
  ) or new.submission_count <> old.submission_count + 1
    or new.updated_at < old.updated_at then
    raise exception using errcode = '55000',
      message = 'Strategy submission bucket transitions are guarded.';
  end if;
  return new;
end
$function$;

create trigger strategy_ai_submission_buckets_guarded
before update or delete on app.strategy_ai_submission_buckets
for each row execute function private.protect_strategy_submission_bucket();

create trigger strategy_content_sources_immutable
before update or delete on app.strategy_content_sources
for each row execute function private.reject_immutable_product_row();

do $strategy_table_security$
declare
  table_name text;
begin
  foreach table_name in array array[
    'strategy_ai_submission_buckets',
    'strategy_ai_submission_policies',
    'strategy_content_sources',
    'strategy_generation_jobs'
  ]
  loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all privileges on table app.%I from public, anon, authenticated, service_role, authenticator, provena_web, provena_worker, provena_backup',
      table_name
    );
  end loop;
  foreach table_name in array array[
    'strategy_ai_submission_buckets',
    'strategy_content_sources',
    'strategy_generation_jobs'
  ]
  loop
    execute pg_catalog.format(
      'grant select on table app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy %I on app.%I as permissive for select to provena_backup using (true)',
      table_name || '_backup_select', table_name
    );
  end loop;
end
$strategy_table_security$;

revoke all privileges on function
  private.strategy_json_has_exact_keys(jsonb, text[]),
  private.strategy_canonical_json(jsonb),
  private.strategy_sha256(text),
  private.strategy_brain_coordinates_are_valid(jsonb),
  private.strategy_company_brain_version_is_ready(uuid),
  private.strategy_content_checksum(jsonb, jsonb),
  private.strategy_grounding_checksum(jsonb),
  private.strategy_filter_leaf_is_valid(jsonb, boolean, text),
  private.strategy_filter_leaf_ids(jsonb),
  private.strategy_filter_document_scopes(jsonb),
  private.strategy_filter_group_is_valid(jsonb, text, text, integer),
  private.strategy_filter_all_ids(jsonb),
  private.strategy_hard_leaf_is_eligible(jsonb, text, boolean),
  private.strategy_filters_v1_is_valid(jsonb),
  private.strategy_criteria_v1_is_valid(jsonb, jsonb),
  private.strategy_grounding_v1_is_valid(jsonb, jsonb, jsonb),
  private.strategy_generated_coordinates_are_grounded(jsonb, jsonb, uuid, uuid),
  private.strategy_generated_anti_patterns_are_grounded(jsonb, jsonb, uuid),
  private.render_strategy_filter_leaf(jsonb),
  private.render_strategy_filter_group(jsonb, boolean),
  private.render_strategy_filters_v1(jsonb),
  private.render_strategy_criteria_v1(jsonb),
  private.strategy_legacy_snapshot_checksum(uuid),
  private.strategy_criteria_json_from_rows(uuid),
  private.strategy_grounding_json_from_rows(uuid),
  private.validate_strategy_v2_version(uuid),
  private.validate_strategy_v2_version_trigger(),
  private.validate_strategy_approval(),
  private.protect_strategy_root(),
  private.protect_strategy_generation_job(),
  private.protect_strategy_submission_policy(),
  private.protect_strategy_generation_job_run(),
  private.validate_strategy_idempotency_terminal(),
  private.validate_strategy_generation_job(),
  private.validate_strategy_ai_run_provenance(),
  private.protect_strategy_ai_run_source(),
  private.protect_strategy_submission_bucket(),
  private.create_role_draft_core_pre_strategy(
    uuid, uuid, uuid, text, text, text, text, text, text, text,
    text, smallint, uuid, uuid
  ),
  private.create_role_draft_with_company_jd_pre_strategy(
    uuid, uuid, text, uuid, text, text, text, text, text, text, text,
    text, text, text, smallint, uuid, uuid
  ),
  private.create_role_draft_core(
    uuid, uuid, uuid, text, text, text, text, text, text, text,
    text, smallint, uuid, uuid
  ),
  private.create_role_draft_with_company_and_job_description(
    uuid, uuid, text, uuid, text, text, text, text, text, text, text,
    text, text, text, smallint, uuid, uuid
  ),
  private.load_role_strategy_workspace(uuid, uuid, uuid),
  private.request_strategy_generation(
    uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid
  ),
  private.retry_strategy_generation(
    uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, bigint, uuid, uuid
  ),
  private.register_strategy_workflow_run(uuid, uuid, text, uuid),
  private.claim_strategy_generation(
    uuid, uuid, text, uuid, uuid, integer
  ),
  private.load_strategy_generation_input(uuid, uuid),
  private.heartbeat_strategy_generation(uuid, uuid, integer),
  private.complete_strategy_generation(
    uuid, uuid, uuid, jsonb, text, text, integer, integer, text, text
  ),
  private.fail_strategy_generation(
    uuid, uuid, uuid, text, boolean, integer, integer, text, text
  ),
  private.dead_letter_strategy_generation(uuid, uuid, text, uuid),
  private.recover_strategy_work(integer)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.create_role_draft_with_company_and_job_description(
    uuid, uuid, text, uuid, text, text, text, text, text, text, text,
    text, text, text, smallint, uuid, uuid
  ),
  private.load_role_strategy_workspace(uuid, uuid, uuid),
  private.request_strategy_generation(
    uuid, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid
  ),
  private.retry_strategy_generation(
    uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, bigint, uuid, uuid
  )
to provena_web;

grant execute on function
  private.register_strategy_workflow_run(uuid, uuid, text, uuid),
  private.claim_strategy_generation(
    uuid, uuid, text, uuid, uuid, integer
  ),
  private.load_strategy_generation_input(uuid, uuid),
  private.heartbeat_strategy_generation(uuid, uuid, integer),
  private.complete_strategy_generation(
    uuid, uuid, uuid, jsonb, text, text, integer, integer, text, text
  ),
  private.fail_strategy_generation(
    uuid, uuid, uuid, text, boolean, integer, integer, text, text
  ),
  private.dead_letter_strategy_generation(uuid, uuid, text, uuid),
  private.recover_strategy_work(integer)
to provena_worker;

insert into app.schema_revisions (
  revision, minimum_runtime_revision, release_sha
) values ('20260904040001', '20260827114317', null);

reset search_path;
reset role;

commit;
