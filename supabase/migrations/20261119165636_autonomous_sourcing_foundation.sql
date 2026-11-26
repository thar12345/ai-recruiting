begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-631. The tables the autonomous sourcing engine builds on, the policy row
-- that holds its tuning numbers, and the per-Role switch. Nothing runs yet: no
-- cycle is opened, no provider is called, and no outbox row is written.

do $check$
begin
  if pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.companies') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.role_brains') is null
    or pg_catalog.to_regclass('app.role_brain_versions') is null
    or pg_catalog.to_regclass('app.company_brains') is null
    or pg_catalog.to_regclass('app.people') is null
    or pg_catalog.to_regclass('app.person_profile_snapshots') is null
    or pg_catalog.to_regclass('app.candidacies') is null
    or pg_catalog.to_regclass('app.ai_runs') is null
    or pg_catalog.to_regclass('app.ai_prompt_versions') is null
    or pg_catalog.to_regclass('app.audit_events') is null
    or pg_catalog.to_regclass('app.idempotency_records') is null
    or pg_catalog.to_regprocedure('private.reject_immutable_product_row()') is null then
    raise exception 'A table the autonomous sourcing foundation relies on is missing.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Policy versions: the engine's tuning numbers, append-only
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_policy_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  version_number integer not null,
  origin text not null,
  cycle_cap_micro_usd bigint not null,
  monthly_role_cap_micro_usd bigint not null,
  profiles_per_company smallint not null,
  companies_per_cycle smallint not null,
  created_by_member_id uuid,
  change_reason text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_policy_versions_pkey primary key (id),
  constraint autonomous_sourcing_policy_versions_version_key unique (version_number),
  constraint autonomous_sourcing_policy_versions_creator_fkey
    foreign key (created_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_policy_versions_version_check check (version_number > 0),
  constraint autonomous_sourcing_policy_versions_origin_check check (
    origin in ('migration', 'operator')),
  constraint autonomous_sourcing_policy_versions_operator_check check (
    origin <> 'operator' or created_by_member_id is not null),
  constraint autonomous_sourcing_policy_versions_cycle_cap_check check (
    cycle_cap_micro_usd > 0),
  constraint autonomous_sourcing_policy_versions_monthly_cap_check check (
    monthly_role_cap_micro_usd > 0),
  constraint autonomous_sourcing_policy_versions_profiles_check check (
    profiles_per_company between 1 and 500),
  constraint autonomous_sourcing_policy_versions_companies_check check (
    companies_per_cycle between 1 and 200),
  constraint autonomous_sourcing_policy_versions_reason_check check (
    change_reason is null
    or (pg_catalog.btrim(change_reason) = change_reason and change_reason <> ''
      and pg_catalog.char_length(change_reason) <= 1000))
);

comment on table app.autonomous_sourcing_policy_versions is
  'PRO-631. The autonomous sourcing engine''s tuning numbers, one immutable row per version. The current policy is the row with the highest version_number (private.current_autonomous_sourcing_policy). Every cycle records the version it ran under. Version 1 is seeded by this migration with a fixed id, so a cycle that references it still finds it after a restore replays migrations: the table is migration-recreated, not exported. Holds no personal data.';
comment on column app.autonomous_sourcing_policy_versions.origin is
  'migration for the seeded version, operator for a version an operator command adds later.';
comment on column app.autonomous_sourcing_policy_versions.cycle_cap_micro_usd is
  'The most one cycle may spend, in millionths of a US dollar. 75000000 is $75.';
comment on column app.autonomous_sourcing_policy_versions.monthly_role_cap_micro_usd is
  'The most one Role may spend in a calendar month, in millionths of a US dollar, unless the Role''s settings row overrides it. 500000000 is $500.';
comment on column app.autonomous_sourcing_policy_versions.profiles_per_company is
  'The most profiles one search keeps for one target company.';
comment on column app.autonomous_sourcing_policy_versions.companies_per_cycle is
  'The most target companies one cycle searches.';
comment on column app.autonomous_sourcing_policy_versions.created_by_member_id is
  'The operator Member who added the version. Null for the migration seed.';

insert into app.autonomous_sourcing_policy_versions (
  id, version_number, origin, cycle_cap_micro_usd, monthly_role_cap_micro_usd,
  profiles_per_company, companies_per_cycle
) values (
  'a5000000-0000-4000-8000-000000000001', 1, 'migration',
  75000000, 500000000, 50, 15
);

create trigger autonomous_sourcing_policy_versions_immutable
  before update or delete on app.autonomous_sourcing_policy_versions
  for each row execute function private.reject_immutable_product_row();

-- ---------------------------------------------------------------------------
-- 2. Settings: one row per Role, created by its first switch
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_settings (
  role_id uuid not null,
  enabled boolean not null default false,
  monthly_cap_micro_usd bigint,
  pause_reason text,
  paused_at timestamptz,
  enabled_changed_by_member_id uuid not null,
  enabled_changed_at timestamptz not null,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_settings_pkey primary key (role_id),
  constraint autonomous_sourcing_settings_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_settings_member_fkey
    foreign key (enabled_changed_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_settings_monthly_cap_check check (
    monthly_cap_micro_usd is null or monthly_cap_micro_usd > 0),
  constraint autonomous_sourcing_settings_pause_reason_check check (
    pause_reason is null or pause_reason in (
      'queue_full', 'targets_exhausted', 'low_approval', 'monthly_cap_reached',
      'role_inactive', 'role_brain_not_approved')),
  constraint autonomous_sourcing_settings_pause_pair_check check (
    (pause_reason is null) = (paused_at is null)),
  constraint autonomous_sourcing_settings_pause_enabled_check check (
    pause_reason is null or enabled),
  constraint autonomous_sourcing_settings_lock_version_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_settings is
  'PRO-631. The autonomous sourcing switch of one Role, created by its first switch and never deleted. Written only by private.set_autonomous_sourcing; read through private.load_autonomous_sourcing_home. A Role with no row is off. Holds no personal data.';
comment on column app.autonomous_sourcing_settings.enabled is
  'Whether the engine may open cycles for the Role. Off stops new cycles and searches.';
comment on column app.autonomous_sourcing_settings.monthly_cap_micro_usd is
  'The Role''s own monthly spend cap in millionths of a US dollar. Null means the current policy''s monthly_role_cap_micro_usd.';
comment on column app.autonomous_sourcing_settings.pause_reason is
  'Why the engine paused itself while the switch stays on. Null while it is not paused. Switching on or off clears it.';
comment on column app.autonomous_sourcing_settings.enabled_changed_by_member_id is
  'The Member who last switched the Role on or off.';

-- ---------------------------------------------------------------------------
-- 3. Target companies
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_target_companies (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  provider text not null default 'exa',
  provider_company_id text,
  name text not null,
  domain text,
  source_group text not null,
  reason text,
  rank integer,
  pinned boolean not null default false,
  excluded boolean not null default false,
  status text not null default 'pending_lookup',
  approved_count integer not null default 0,
  rejected_count integer not null default 0,
  added_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint autonomous_sourcing_target_companies_pkey primary key (id),
  constraint autonomous_sourcing_target_companies_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_target_companies_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_target_companies_member_fkey
    foreign key (added_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_target_companies_provider_check check (provider in ('exa')),
  constraint autonomous_sourcing_target_companies_provider_company_check check (
    provider_company_id is null or pg_catalog.btrim(provider_company_id) <> ''),
  constraint autonomous_sourcing_target_companies_name_check check (
    pg_catalog.char_length(pg_catalog.btrim(name)) between 1 and 300),
  constraint autonomous_sourcing_target_companies_domain_check check (
    domain is null or pg_catalog.btrim(domain) <> ''),
  constraint autonomous_sourcing_target_companies_source_group_check check (
    source_group in ('mentioned', 'recommended', 'market')),
  constraint autonomous_sourcing_target_companies_status_check check (
    status in ('pending_lookup', 'not_found', 'queued', 'searching', 'exhausted', 'dropped')),
  constraint autonomous_sourcing_target_companies_rank_check check (
    rank is null or rank >= 0),
  constraint autonomous_sourcing_target_companies_counts_check check (
    approved_count >= 0 and rejected_count >= 0),
  constraint autonomous_sourcing_target_companies_lock_version_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_target_companies is
  'PRO-631. The ranked list of companies the engine searches for one Role. mentioned comes from the Role Brain, recommended from the target company agent, market from the market signals. Rows are Role-scoped: a company is a separate row for every Role. Holds company names, no personal data.';
comment on column app.autonomous_sourcing_target_companies.provider_company_id is
  'The data provider''s id for the company, null until the company has been looked up. A company the provider confirmed is unique per Role.';
comment on column app.autonomous_sourcing_target_companies.status is
  'pending_lookup until the provider has been asked about the company, not_found when it knows no such company, then queued, searching, exhausted or dropped.';
comment on column app.autonomous_sourcing_target_companies.excluded is
  'A Member or the Role Brain ruled the company out. It stays listed so it is not added again.';

create unique index autonomous_sourcing_target_companies_provider_key
  on app.autonomous_sourcing_target_companies (role_id, provider, provider_company_id)
  where provider_company_id is not null;
create index autonomous_sourcing_target_companies_role_status_idx
  on app.autonomous_sourcing_target_companies (role_id, status, rank);

-- ---------------------------------------------------------------------------
-- 4. Cycles
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_cycles (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  cycle_number integer not null,
  status text not null default 'queued',
  trigger text not null,
  policy_version_id uuid not null,
  learnings_version_id uuid,
  cost_micro_usd bigint not null default 0,
  companies_planned integer not null default 0,
  searches_count integer not null default 0,
  profiles_found integer not null default 0,
  judged_count integer not null default 0,
  queued_count integer not null default 0,
  failure_reason text,
  requested_by_member_id uuid,
  started_at timestamptz,
  completed_at timestamptz,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_cycles_pkey primary key (id),
  constraint autonomous_sourcing_cycles_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_cycles_role_number_key unique (role_id, cycle_number),
  constraint autonomous_sourcing_cycles_role_fkey
    foreign key (role_id) references app.roles (id) on delete restrict,
  constraint autonomous_sourcing_cycles_policy_fkey
    foreign key (policy_version_id)
    references app.autonomous_sourcing_policy_versions (id) on delete restrict,
  constraint autonomous_sourcing_cycles_member_fkey
    foreign key (requested_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_cycles_number_check check (cycle_number > 0),
  constraint autonomous_sourcing_cycles_status_check check (
    status in ('queued', 'planning', 'searching', 'judging', 'reviewing', 'completed', 'failed')),
  constraint autonomous_sourcing_cycles_trigger_check check (
    trigger in ('switch_on', 'threshold', 'manual')),
  constraint autonomous_sourcing_cycles_counts_check check (
    cost_micro_usd >= 0 and companies_planned >= 0 and searches_count >= 0
    and profiles_found >= 0 and judged_count >= 0 and queued_count >= 0),
  constraint autonomous_sourcing_cycles_failure_check check (
    failure_reason is null or (status = 'failed' and pg_catalog.btrim(failure_reason) <> '')),
  constraint autonomous_sourcing_cycles_completion_check check (
    (status in ('completed', 'failed')) = (completed_at is not null)),
  constraint autonomous_sourcing_cycles_lock_version_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_cycles is
  'PRO-631. One run of the engine for a Role: plan the target companies, search, judge, queue for review. Every cycle records the policy version it ran under, so a later tuning change never rewrites what an earlier cycle was allowed to spend. At most one cycle per Role is open at a time. Holds counts and cost, no personal data.';
comment on column app.autonomous_sourcing_cycles.policy_version_id is
  'The policy version in force when the cycle opened, from private.current_autonomous_sourcing_policy.';
comment on column app.autonomous_sourcing_cycles.learnings_version_id is
  'The learnings version the cycle read. Null until learnings exist; it carries no foreign key until the learnings table does.';
comment on column app.autonomous_sourcing_cycles.cost_micro_usd is
  'What the cycle has spent so far, in millionths of a US dollar.';
comment on column app.autonomous_sourcing_cycles.failure_reason is
  'A closed reason code, set only when the cycle failed.';
comment on column app.autonomous_sourcing_cycles.started_at is
  'When the cycle left the queue. Null while it is queued.';

create unique index autonomous_sourcing_cycles_one_open_key
  on app.autonomous_sourcing_cycles (role_id)
  where status not in ('completed', 'failed');

-- ---------------------------------------------------------------------------
-- 5. Persona versions, immutable
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_persona_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  target_company_id uuid not null,
  version_number integer not null,
  origin text not null,
  schema_version smallint not null,
  persona_json jsonb not null,
  rationale text,
  ai_run_id uuid,
  created_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_persona_versions_pkey primary key (id),
  constraint autonomous_sourcing_persona_versions_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_persona_versions_id_target_key unique (id, target_company_id),
  constraint autonomous_sourcing_persona_versions_target_version_key
    unique (target_company_id, version_number),
  constraint autonomous_sourcing_persona_versions_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict,
  constraint autonomous_sourcing_persona_versions_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_persona_versions_member_fkey
    foreign key (created_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_persona_versions_version_check check (version_number > 0),
  constraint autonomous_sourcing_persona_versions_origin_check check (
    origin in ('agent', 'human_edit')),
  constraint autonomous_sourcing_persona_versions_schema_check check (schema_version > 0),
  constraint autonomous_sourcing_persona_versions_json_check check (
    pg_catalog.jsonb_typeof(persona_json) = 'object'),
  constraint autonomous_sourcing_persona_versions_author_check check (
    (origin = 'human_edit' and created_by_member_id is not null)
    or (origin = 'agent' and created_by_member_id is null))
);

comment on table app.autonomous_sourcing_persona_versions is
  'PRO-631. The search persona for one target company: titles, locations, experience range, tenure. A change is a new version, never an update, so a search always points at the persona it ran. Immutable. Holds search criteria only; a persona never carries age or gender.';
comment on column app.autonomous_sourcing_persona_versions.persona_json is
  'The persona as the schema_version''s validated object. The code that writes it rejects protected attributes.';
comment on column app.autonomous_sourcing_persona_versions.origin is
  'agent for a persona the persona agent wrote, human_edit for one a Member changed.';

create trigger autonomous_sourcing_persona_versions_immutable
  before update or delete on app.autonomous_sourcing_persona_versions
  for each row execute function private.reject_immutable_product_row();

-- ---------------------------------------------------------------------------
-- 6. Searches
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_searches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  cycle_id uuid not null,
  target_company_id uuid not null,
  persona_version_id uuid not null,
  status text not null default 'planned',
  provider_cursor text,
  profiles_found integer not null default 0,
  cost_micro_usd bigint not null default 0,
  failure_reason text,
  dispatched_at timestamptz,
  settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint autonomous_sourcing_searches_pkey primary key (id),
  constraint autonomous_sourcing_searches_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_searches_cycle_target_key unique (cycle_id, target_company_id),
  constraint autonomous_sourcing_searches_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_searches_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict,
  constraint autonomous_sourcing_searches_persona_role_fkey
    foreign key (persona_version_id, role_id)
    references app.autonomous_sourcing_persona_versions (id, role_id) on delete restrict,
  constraint autonomous_sourcing_searches_persona_target_fkey
    foreign key (persona_version_id, target_company_id)
    references app.autonomous_sourcing_persona_versions (id, target_company_id)
    on delete restrict,
  constraint autonomous_sourcing_searches_status_check check (
    status in ('planned', 'dispatched', 'persisted', 'failed', 'ambiguous')),
  constraint autonomous_sourcing_searches_counts_check check (
    profiles_found >= 0 and cost_micro_usd >= 0),
  constraint autonomous_sourcing_searches_planned_check check (
    status <> 'planned' or (dispatched_at is null and settled_at is null)),
  constraint autonomous_sourcing_searches_lock_version_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_searches is
  'PRO-631. One search of one target company in one cycle, run with one persona version. The row is saved as planned before any paid call, so a retry finds the same search and never pays twice; ambiguous marks a call whose outcome is unknown. Holds counts, cost and an opaque provider cursor, no personal data.';
comment on column app.autonomous_sourcing_searches.provider_cursor is
  'The provider''s opaque cursor for the next page of the same search. Not an identifier of a person.';
comment on column app.autonomous_sourcing_searches.failure_reason is
  'A closed reason code, set when the search failed.';

create index autonomous_sourcing_searches_target_idx
  on app.autonomous_sourcing_searches (target_company_id);
create index autonomous_sourcing_searches_persona_idx
  on app.autonomous_sourcing_searches (persona_version_id);

-- ---------------------------------------------------------------------------
-- 7. Results
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_results (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  person_id uuid not null,
  profile_snapshot_id uuid,
  first_cycle_id uuid not null,
  search_id uuid not null,
  target_company_id uuid not null,
  status text not null default 'awaiting_judgement',
  reject_sample boolean not null default false,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  lock_version bigint not null default 0,
  constraint autonomous_sourcing_results_pkey primary key (id),
  constraint autonomous_sourcing_results_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_results_id_person_key unique (id, person_id),
  constraint autonomous_sourcing_results_role_person_key unique (role_id, person_id),
  constraint autonomous_sourcing_results_person_fkey
    foreign key (person_id) references app.people (id) on delete restrict,
  constraint autonomous_sourcing_results_snapshot_fkey
    foreign key (profile_snapshot_id, person_id)
    references app.person_profile_snapshots (id, person_id) on delete restrict,
  constraint autonomous_sourcing_results_cycle_fkey
    foreign key (first_cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_results_search_fkey
    foreign key (search_id, role_id)
    references app.autonomous_sourcing_searches (id, role_id) on delete restrict,
  constraint autonomous_sourcing_results_target_fkey
    foreign key (target_company_id, role_id)
    references app.autonomous_sourcing_target_companies (id, role_id) on delete restrict,
  constraint autonomous_sourcing_results_status_check check (
    status in ('awaiting_judgement', 'queued', 'hidden', 'not_judged')),
  constraint autonomous_sourcing_results_lock_version_check check (lock_version >= 0)
);

comment on table app.autonomous_sourcing_results is
  'PRO-631. A person a search found for a Role, one row per Role and person, so nobody is shown twice. It links to the shared person and profile snapshot rather than copying them. status tracks the judge: awaiting_judgement, queued for review, hidden (judged no), or not_judged after invalid judge output. Personal data lives only in the linked person and snapshot rows.';
comment on column app.autonomous_sourcing_results.reject_sample is
  'True when the judge said no and the result was drawn into the reviewer sample of judge rejections.';
comment on column app.autonomous_sourcing_results.first_cycle_id is
  'The cycle that first found the person. A later cycle never creates a second result.';

create index autonomous_sourcing_results_role_status_idx
  on app.autonomous_sourcing_results (role_id, status);
create index autonomous_sourcing_results_search_idx
  on app.autonomous_sourcing_results (search_id);

-- ---------------------------------------------------------------------------
-- 8. Judgement batches
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_judgement_batches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  cycle_id uuid not null,
  batch_index integer not null,
  status text not null default 'queued',
  claim_token uuid,
  lease_expires_at timestamptz,
  settled_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_judgement_batches_pkey primary key (id),
  constraint autonomous_sourcing_judgement_batches_id_role_key unique (id, role_id),
  constraint autonomous_sourcing_judgement_batches_id_cycle_key unique (id, cycle_id),
  constraint autonomous_sourcing_judgement_batches_cycle_index_key
    unique (cycle_id, batch_index),
  constraint autonomous_sourcing_judgement_batches_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_judgement_batches_index_check check (batch_index >= 0),
  constraint autonomous_sourcing_judgement_batches_status_check check (
    status in ('queued', 'claimed', 'persisted', 'failed')),
  constraint autonomous_sourcing_judgement_batches_claim_check check (
    status <> 'claimed' or (claim_token is not null and lease_expires_at is not null)),
  constraint autonomous_sourcing_judgement_batches_settlement_check check (
    (status in ('persisted', 'failed')) = (settled_at is not null))
);

comment on table app.autonomous_sourcing_judgement_batches is
  'PRO-631. A group of results one worker judges together, saved before the model is called. A worker claims a batch with a claim_token and a lease; a settled batch is never judged again. Holds no personal data.';
comment on column app.autonomous_sourcing_judgement_batches.claim_token is
  'Fences the worker that claimed the batch; a worker with another token cannot settle it.';

-- ---------------------------------------------------------------------------
-- 9. Judgements
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_judgements (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  result_id uuid not null,
  cycle_id uuid not null,
  batch_id uuid not null,
  attempt smallint not null default 1,
  status text not null,
  verdict text,
  must_have_readings_json jsonb,
  anti_patterns_json jsonb,
  reason text,
  prompt_version_id uuid not null,
  role_brain_version_id uuid not null,
  learnings_version_id uuid,
  ai_run_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_judgements_pkey primary key (id),
  constraint autonomous_sourcing_judgements_result_cycle_attempt_key
    unique (result_id, cycle_id, attempt),
  constraint autonomous_sourcing_judgements_result_fkey
    foreign key (result_id, role_id)
    references app.autonomous_sourcing_results (id, role_id) on delete restrict,
  constraint autonomous_sourcing_judgements_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_judgements_batch_role_fkey
    foreign key (batch_id, role_id)
    references app.autonomous_sourcing_judgement_batches (id, role_id) on delete restrict,
  constraint autonomous_sourcing_judgements_batch_cycle_fkey
    foreign key (batch_id, cycle_id)
    references app.autonomous_sourcing_judgement_batches (id, cycle_id) on delete restrict,
  constraint autonomous_sourcing_judgements_prompt_fkey
    foreign key (prompt_version_id) references app.ai_prompt_versions (id) on delete restrict,
  constraint autonomous_sourcing_judgements_brain_version_fkey
    foreign key (role_brain_version_id)
    references app.role_brain_versions (id) on delete restrict,
  constraint autonomous_sourcing_judgements_ai_run_fkey
    foreign key (ai_run_id) references app.ai_runs (id) on delete restrict,
  constraint autonomous_sourcing_judgements_attempt_check check (attempt > 0),
  constraint autonomous_sourcing_judgements_status_check check (status in ('judged', 'invalid')),
  constraint autonomous_sourcing_judgements_verdict_check check (
    verdict is null or verdict in ('strong', 'maybe', 'no')),
  constraint autonomous_sourcing_judgements_shape_check check (
    (status = 'judged' and verdict is not null and reason is not null)
    or (status = 'invalid' and verdict is null)),
  constraint autonomous_sourcing_judgements_reason_check check (
    reason is null
    or pg_catalog.char_length(pg_catalog.btrim(reason)) between 1 and 1000),
  constraint autonomous_sourcing_judgements_readings_check check (
    must_have_readings_json is null
    or pg_catalog.jsonb_typeof(must_have_readings_json) = 'array'),
  constraint autonomous_sourcing_judgements_anti_patterns_check check (
    anti_patterns_json is null
    or pg_catalog.jsonb_typeof(anti_patterns_json) = 'array')
);

comment on table app.autonomous_sourcing_judgements is
  'PRO-631. The judge''s output for one result in one cycle: a verdict of strong, maybe or no, a reading per must-have, the anti-patterns hit and a one-sentence reason. It records the prompt version, Role Brain version and learnings version it ran under. An invalid judge output is stored as invalid and retried as the next attempt. The reading and reason text can quote a profile, so it is personal data held by the same classification as the profile snapshot.';
comment on column app.autonomous_sourcing_judgements.must_have_readings_json is
  'One reading per must-have: met, not_met or cant_tell, with the evidence quoted for met and not_met. Null for an invalid judgement.';
comment on column app.autonomous_sourcing_judgements.anti_patterns_json is
  'The anti-patterns the profile hit, each with its evidence. Null for an invalid judgement.';
comment on column app.autonomous_sourcing_judgements.learnings_version_id is
  'The learnings version the judge read. Null until learnings exist; it carries no foreign key until the learnings table does.';

create index autonomous_sourcing_judgements_batch_idx
  on app.autonomous_sourcing_judgements (batch_id);

-- ---------------------------------------------------------------------------
-- 10. Review decisions, append-only
-- ---------------------------------------------------------------------------

create table app.autonomous_sourcing_review_decisions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  result_id uuid not null,
  person_id uuid not null,
  cycle_id uuid not null,
  decision text not null,
  quick_picks text[] not null default '{}'::text[],
  note text,
  judge_verdict text,
  reject_sample boolean not null default false,
  supersedes_decision_id uuid,
  candidacy_id uuid,
  decided_by_member_id uuid not null,
  decided_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint autonomous_sourcing_review_decisions_pkey primary key (id),
  constraint autonomous_sourcing_review_decisions_result_fkey
    foreign key (result_id, role_id)
    references app.autonomous_sourcing_results (id, role_id) on delete restrict,
  constraint autonomous_sourcing_review_decisions_result_person_fkey
    foreign key (result_id, person_id)
    references app.autonomous_sourcing_results (id, person_id) on delete restrict,
  constraint autonomous_sourcing_review_decisions_cycle_fkey
    foreign key (cycle_id, role_id)
    references app.autonomous_sourcing_cycles (id, role_id) on delete restrict,
  constraint autonomous_sourcing_review_decisions_supersedes_fkey
    foreign key (supersedes_decision_id)
    references app.autonomous_sourcing_review_decisions (id) on delete restrict,
  constraint autonomous_sourcing_review_decisions_candidacy_fkey
    foreign key (candidacy_id) references app.candidacies (id) on delete restrict,
  constraint autonomous_sourcing_review_decisions_member_fkey
    foreign key (decided_by_member_id) references app.members (id) on delete restrict,
  constraint autonomous_sourcing_review_decisions_decision_check check (
    decision in ('approved', 'rejected')),
  constraint autonomous_sourcing_review_decisions_quick_picks_check check (
    quick_picks <@ array[
      'wrong_level', 'wrong_background', 'wrong_company_type', 'job_hopper',
      'location', 'great_fit', 'strong_company', 'other']::text[]),
  constraint autonomous_sourcing_review_decisions_note_check check (
    note is null or pg_catalog.char_length(note) <= 2000),
  constraint autonomous_sourcing_review_decisions_reject_reason_check check (
    decision <> 'rejected'
    or pg_catalog.cardinality(quick_picks) > 0
    or (note is not null and pg_catalog.btrim(note) <> '')),
  constraint autonomous_sourcing_review_decisions_verdict_check check (
    judge_verdict is null or judge_verdict in ('strong', 'maybe', 'no')),
  constraint autonomous_sourcing_review_decisions_supersedes_self_check check (
    supersedes_decision_id is distinct from id)
);

comment on table app.autonomous_sourcing_review_decisions is
  'PRO-631. A Member''s approve or reject of one result, with quick-pick reasons and an optional note. Append-only: a changed mind is a new row that supersedes the old one, and a decision is superseded at most once. A rejection needs a quick pick or a note. Immutable. The note is Member-typed free text and can name people.';
comment on column app.autonomous_sourcing_review_decisions.quick_picks is
  'Reasons from the closed quick-pick list. Empty only on an approval.';
comment on column app.autonomous_sourcing_review_decisions.note is
  'Member-typed free text, at most 2000 characters. It can name people.';
comment on column app.autonomous_sourcing_review_decisions.judge_verdict is
  'What the judge said about the result when the Member decided: strong, maybe or no.';
comment on column app.autonomous_sourcing_review_decisions.candidacy_id is
  'The candidacy an approval created. Null for a rejection and until an approval has been applied.';
comment on column app.autonomous_sourcing_review_decisions.supersedes_decision_id is
  'The earlier decision this one replaces. A decision is superseded at most once.';

create unique index autonomous_sourcing_review_decisions_supersedes_key
  on app.autonomous_sourcing_review_decisions (supersedes_decision_id)
  where supersedes_decision_id is not null;
create index autonomous_sourcing_review_decisions_result_idx
  on app.autonomous_sourcing_review_decisions (role_id, result_id, decided_at);

create trigger autonomous_sourcing_review_decisions_immutable
  before update or delete on app.autonomous_sourcing_review_decisions
  for each row execute function private.reject_immutable_product_row();

-- ---------------------------------------------------------------------------
-- RLS, revokes and the backup read policy for every new table
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'autonomous_sourcing_settings',
    'autonomous_sourcing_target_companies',
    'autonomous_sourcing_cycles',
    'autonomous_sourcing_persona_versions',
    'autonomous_sourcing_searches',
    'autonomous_sourcing_results',
    'autonomous_sourcing_judgement_batches',
    'autonomous_sourcing_judgements',
    'autonomous_sourcing_review_decisions'
  ] loop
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
-- The current policy: a helper for the doors, granted to no runtime
-- ---------------------------------------------------------------------------

create function private.current_autonomous_sourcing_policy()
returns app.autonomous_sourcing_policy_versions
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
begin
  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  order by policy_row.version_number desc
  limit 1;
  if policy_record.id is null then
    raise exception using errcode = '55000',
      message = 'The autonomous sourcing policy has no version.';
  end if;
  return policy_record;
end
$function$;

-- ---------------------------------------------------------------------------
-- Web read: the policy and every active Role with its switch and readiness
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_home(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid
)
returns table (
  outcome text,
  policy_json jsonb,
  roles_json jsonb,
  truncated boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  listed_roles jsonb;
  listed_total bigint;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb, null::boolean;
    return;
  end if;

  select * into policy_record from private.current_autonomous_sourcing_policy();

  select
    coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'roleId', eligible.role_id,
        'roleTitle', eligible.role_title,
        'companyId', eligible.company_id,
        'companyName', eligible.company_name,
        'enabled', eligible.is_enabled,
        'lockVersion', eligible.setting_lock_version,
        'readiness', eligible.readiness,
        'pauseReason', eligible.pause_reason,
        'enabledChangedAt', eligible.enabled_changed_at)
      order by eligible.list_position) filter (where eligible.list_position <= 500),
      '[]'::jsonb),
    pg_catalog.count(*)
  into listed_roles, listed_total
  from (
    select
      role_row.id as role_id,
      role_row.title as role_title,
      company_row.id as company_id,
      company_row.name as company_name,
      coalesce(setting_row.enabled, false) as is_enabled,
      coalesce(setting_row.lock_version, 0) as setting_lock_version,
      case
        when brain_row.current_version_id is null
          or brain_row.latest_approved_version_id
            is distinct from brain_row.current_version_id
          then 'role_brain_not_approved'
        when company_brain_row.current_version_id is null
          then 'company_brain_missing'
        else 'ready'
      end as readiness,
      setting_row.pause_reason as pause_reason,
      setting_row.enabled_changed_at as enabled_changed_at,
      pg_catalog.row_number() over (
        order by company_row.name, role_row.title, role_row.id) as list_position
    from app.roles as role_row
    join app.companies as company_row on company_row.id = role_row.company_id
    left join app.autonomous_sourcing_settings as setting_row
      on setting_row.role_id = role_row.id
    left join app.role_brains as brain_row on brain_row.role_id = role_row.id
    left join app.company_brains as company_brain_row
      on company_brain_row.company_id = company_row.id
    where role_row.status = 'active'::app.role_status
      and role_row.archived_at is null
      and company_row.status = 'active'::app.company_status
      and company_row.archived_at is null
  ) as eligible;

  return query select
    'loaded'::text,
    pg_catalog.jsonb_build_object(
      'policyVersionId', policy_record.id,
      'versionNumber', policy_record.version_number,
      'cycleCapMicroUsd', policy_record.cycle_cap_micro_usd,
      'monthlyRoleCapMicroUsd', policy_record.monthly_role_cap_micro_usd,
      'profilesPerCompany', policy_record.profiles_per_company,
      'companiesPerCycle', policy_record.companies_per_cycle),
    listed_roles,
    listed_total > 500;
end
$function$;

-- ---------------------------------------------------------------------------
-- Web command: switch the engine on or off for one Role
-- ---------------------------------------------------------------------------

create function private.set_autonomous_sourcing(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_enabled boolean,
  p_expected_lock_version bigint,
  p_idempotency_key uuid,
  p_correlation_id uuid
)
returns table (
  outcome text,
  enabled boolean,
  lock_version bigint,
  was_replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  brain_record app.role_brains%rowtype;
  company_brain_record app.company_brains%rowtype;
  settings_record app.autonomous_sourcing_settings%rowtype;
  idempotency_record app.idempotency_records%rowtype;
  request_scope text;
  request_hash text;
  current_enabled boolean;
  current_lock bigint;
  next_lock bigint;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
  refusal text;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
    for share
  ) then
    return query select 'actor_forbidden'::text, null::boolean, null::bigint, false;
    return;
  end if;

  if p_role_id is null or p_enabled is null or p_expected_lock_version is null
    or p_expected_lock_version < 0 or p_idempotency_key is null
    or p_correlation_id is null then
    return query select 'invalid_request'::text, null::boolean, null::bigint, false;
    return;
  end if;

  -- Company, then Role, then the Role Brain and Company Brain, as every Member
  -- command locks. The Role lock also serializes the first insert of the row.
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::bigint, false;
    return;
  end if;
  select company_row.* into company_record
  from app.companies as company_row
  where company_row.id = role_record.company_id
  for share;
  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = p_role_id and role_row.company_id = company_record.id
  for no key update;
  if role_record.id is null then
    return query select 'role_not_found'::text, null::boolean, null::bigint, false;
    return;
  end if;
  select brain_row.* into brain_record
  from app.role_brains as brain_row
  where brain_row.role_id = p_role_id
  for share;
  select company_brain_row.* into company_brain_record
  from app.company_brains as company_brain_row
  where company_brain_row.company_id = company_record.id
  for share;
  select setting_row.* into settings_record
  from app.autonomous_sourcing_settings as setting_row
  where setting_row.role_id = p_role_id
  for update;

  current_enabled := coalesce(settings_record.enabled, false);
  current_lock := coalesce(settings_record.lock_version, 0);

  request_scope := 'autonomous_sourcing.set:' || p_role_id::text;
  request_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'command', 'set_autonomous_sourcing',
      'actorMemberId', p_actor_member_id,
      'roleId', p_role_id,
      'enabled', p_enabled,
      'expectedLockVersion', p_expected_lock_version)::text,
    'UTF8'), 'sha256'), 'hex');

  -- A repeat of a finished request answers before any check of the Role as it
  -- is now, so a retry reports what its first attempt did.
  select record_row.* into idempotency_record
  from app.idempotency_records as record_row
  where record_row.scope = request_scope
    and record_row.idempotency_key = p_idempotency_key::text
  for update;
  if idempotency_record.id is not null then
    if idempotency_record.request_hash is distinct from request_hash
      or idempotency_record.status <> 'completed'
      or idempotency_record.resource_type is distinct from 'autonomous_sourcing_settings'
      or idempotency_record.resource_id is distinct from p_role_id then
      return query select 'idempotency_conflict'::text, current_enabled, current_lock, false;
      return;
    end if;
    return query select 'replayed'::text,
      (idempotency_record.response_json ->> 'enabled')::boolean,
      (idempotency_record.response_json ->> 'lockVersion')::bigint,
      true;
    return;
  end if;

  -- Switching off is always allowed. Readiness gates switching on only.
  if p_enabled then
    refusal := case
      when role_record.status is distinct from 'active'::app.role_status
        or role_record.archived_at is not null
        or company_record.status is distinct from 'active'::app.company_status
        or company_record.archived_at is not null then 'role_inactive'
      when brain_record.current_version_id is null
        or brain_record.latest_approved_version_id
          is distinct from brain_record.current_version_id
        then 'role_brain_not_approved'
      when company_brain_record.current_version_id is null
        then 'company_brain_missing'
      else null
    end;
    if refusal is not null then
      return query select refusal, current_enabled, current_lock, false;
      return;
    end if;
  end if;

  -- The state already is what was asked for: nothing to write or audit. This
  -- comes before the compare-and-set, so a stale repeat never reports a conflict.
  if current_enabled = p_enabled then
    return query select 'unchanged'::text, current_enabled, current_lock, false;
    return;
  end if;

  if current_lock <> p_expected_lock_version then
    return query select 'state_conflict'::text, current_enabled, current_lock, false;
    return;
  end if;

  insert into app.autonomous_sourcing_settings as setting_row (
    role_id, enabled, pause_reason, paused_at, enabled_changed_by_member_id,
    enabled_changed_at, lock_version, created_at, updated_at
  ) values (
    p_role_id, p_enabled, null, null, p_actor_member_id,
    changed_time, 1, changed_time, changed_time
  )
  on conflict (role_id) do update
  set enabled = excluded.enabled,
      pause_reason = null,
      paused_at = null,
      enabled_changed_by_member_id = excluded.enabled_changed_by_member_id,
      enabled_changed_at = excluded.enabled_changed_at,
      lock_version = setting_row.lock_version + 1,
      updated_at = excluded.updated_at
  returning setting_row.lock_version into next_lock;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, request_id,
    correlation_id, before_json, after_json, occurred_at
  ) values (
    case when p_enabled then 'autonomous_sourcing.enabled'
      else 'autonomous_sourcing.disabled' end,
    'role', p_role_id, 'member'::app.actor_kind, p_actor_member_id,
    p_idempotency_key, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'enabled', current_enabled, 'lockVersion', current_lock),
    pg_catalog.jsonb_build_object(
      'enabled', p_enabled, 'lockVersion', next_lock),
    changed_time
  );

  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at
  ) values (
    request_scope, p_idempotency_key::text, request_hash, 'completed',
    'autonomous_sourcing_settings', p_role_id,
    pg_catalog.jsonb_build_object('enabled', p_enabled, 'lockVersion', next_lock),
    changed_time, changed_time, changed_time + interval '24 hours'
  );

  return query select
    case when p_enabled then 'enabled' else 'disabled' end::text,
    p_enabled, next_lock, false;
end
$function$;

-- ---------------------------------------------------------------------------
-- Comments, grants and self-check
-- ---------------------------------------------------------------------------

comment on function private.current_autonomous_sourcing_policy() is
  'PRO-631. The current autonomous sourcing policy: the app.autonomous_sourcing_policy_versions row with the highest version_number. Raises 55000 when there is none, which would break an invariant. A helper for the doors that open a cycle and stamp its policy_version_id; granted to no runtime role.';
comment on function private.load_autonomous_sourcing_home(uuid, uuid) is
  'PRO-631. Active-Member read for the Beta autonomous sourcing page: the current policy numbers and up to 500 active, unarchived Roles of active Companies, ordered by Company name, Role title and id, each with its switch, lock version (0 when it has no settings row), readiness (ready, role_brain_not_approved or company_brain_missing), pause reason and the time of the last switch. truncated is true when more than 500 Roles qualify. Writes nothing. Outcomes: loaded, actor_forbidden. Web only.';
comment on function private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid) is
  'PRO-631. Active-Member command that switches autonomous sourcing on or off for a Role. Switching on is refused unless the Role is active and unarchived in an active Company, its Role Brain is approved and current, and the Company has a current Company Brain; switching off is always allowed. A request that asks for the state the Role already has returns unchanged with no write, before the lock-version compare-and-set. A change writes the settings row, one autonomous_sourcing.enabled or autonomous_sourcing.disabled audit row and a 24 hour idempotency record; a repeat of a finished request returns replayed. It opens no cycle and writes no outbox row. Closed outcomes: enabled, disabled, unchanged, replayed, actor_forbidden, invalid_request, role_not_found, role_inactive, role_brain_not_approved, company_brain_missing, state_conflict, idempotency_conflict. Web only.';

revoke all privileges on function
  private.current_autonomous_sourcing_policy(),
  private.load_autonomous_sourcing_home(uuid, uuid),
  private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_autonomous_sourcing_home(uuid, uuid),
  private.set_autonomous_sourcing(uuid, uuid, uuid, boolean, bigint, uuid, uuid)
to provena_web;

do $check$
declare table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'autonomous_sourcing_settings',
    'autonomous_sourcing_target_companies',
    'autonomous_sourcing_cycles',
    'autonomous_sourcing_persona_versions',
    'autonomous_sourcing_searches',
    'autonomous_sourcing_results',
    'autonomous_sourcing_judgement_batches',
    'autonomous_sourcing_judgements',
    'autonomous_sourcing_review_decisions'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'Autonomous sourcing table app.% is missing.', table_name;
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure('private.load_autonomous_sourcing_home(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.set_autonomous_sourcing(uuid,uuid,uuid,boolean,bigint,uuid,uuid)') is null
    or (select pg_catalog.count(*) from app.autonomous_sourcing_policy_versions) <> 1
    or not exists (
      select 1 from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1 and policy_row.origin = 'migration'
        and policy_row.cycle_cap_micro_usd = 75000000
        and policy_row.monthly_role_cap_micro_usd = 500000000
        and policy_row.profiles_per_company = 50
        and policy_row.companies_per_cycle = 15) then
    raise exception 'The autonomous sourcing foundation objects are incomplete.';
  end if;
end
$check$;

-- Purely additive: ten new tables, one seed row and doors no older build calls.
-- Only the web build calls the two doors, so its minimum moves to this
-- revision; the worker minimum and the ledger floor stay put.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261119165636', '20261117030958', null);

reset search_path;
reset role;

commit;
