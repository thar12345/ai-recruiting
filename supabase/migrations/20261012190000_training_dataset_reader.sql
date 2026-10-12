begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- PRO-359 (training dataset export, T1): the read authority a production-only
-- export runs under.
--
--   1. provena_dataset_reader: a NOLOGIN group role that postgres may assume
--      explicitly and that nothing inherits. A production-only login is
--      provisioned outside migrations; no runtime holds this role.
--   2. Column-level SELECT on exactly the columns the export classifies, with
--      one <table>_dataset_reader_select policy per table. No table-level
--      SELECT anywhere, so `select *` fails and a new column is unreadable
--      until a later migration grants it.
--   3. app.training_dataset_releases: an immutable ledger of recorded
--      releases, written only by private.record_training_dataset_release.
--   4. EXECUTE on exactly three functions: the release door, the backup schema
--      state reader and the per-Company training consent helper.
--
-- Creating a role needs CREATEROLE, which provena_migrator lacks, so the role
-- blocks run as postgres before the migration assumes the owner role, as
-- 20260913160100_sending_release_capability_authority.sql does.
-- ---------------------------------------------------------------------------

do $migration$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'provena_dataset_reader') then
    create role provena_dataset_reader
      nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
  end if;
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'provena_dataset_reader'
    and (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit
      or rolreplication or rolbypassrls or rolconnlimit <> -1 or rolconfig is not null)) then
    raise exception 'The training dataset reader role has unsafe attributes.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_auth_members membership
    where membership.member = 'provena_dataset_reader'::pg_catalog.regrole
  ) or exists (
    select 1 from pg_catalog.pg_auth_members membership
    where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole
      and (
        membership.member <> 'postgres'::pg_catalog.regrole
        or membership.inherit_option
        or not (
          (not membership.admin_option and membership.set_option)
          or (membership.admin_option and not membership.set_option)
        )
      )
  ) or (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
        where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole) > 2
  then
    raise exception 'The training dataset reader role has unsafe memberships.';
  end if;
  alter role provena_dataset_reader connection limit -1 password null;
end
$migration$;
do $migration$
begin
  if not exists (
    select 1 from pg_catalog.pg_auth_members membership
    where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole
      and membership.member = 'postgres'::pg_catalog.regrole
      and membership.grantor = 'postgres'::pg_catalog.regrole
      and not membership.admin_option
      and not membership.inherit_option
      and membership.set_option
  ) then
    execute 'grant provena_dataset_reader to postgres with inherit false, set true';
  end if;
end
$migration$;
do $migration$
begin
  if (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
      where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole
        and membership.member = 'postgres'::pg_catalog.regrole
        and not membership.admin_option and not membership.inherit_option
        and membership.set_option) <> 1
    or (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
        where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole
          and membership.admin_option and not membership.inherit_option
          and not membership.set_option) > 1
    or exists (
      select 1 from pg_catalog.pg_auth_members membership
      where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole
        and (membership.member <> 'postgres'::pg_catalog.regrole
          or membership.inherit_option
          or not ((not membership.admin_option and membership.set_option)
            or (membership.admin_option and not membership.set_option)))
    )
    or (select pg_catalog.count(*) from pg_catalog.pg_auth_members membership
        where membership.roleid = 'provena_dataset_reader'::pg_catalog.regrole)
      not between 1 and 2 then
    raise exception 'The training dataset reader role membership could not be established safely.';
  end if;
end
$migration$;

set role provena_migrator;
set search_path = '';

-- The role resolves tables in app and the three functions in private. It
-- creates nothing.
grant usage on schema app to provena_dataset_reader;
grant usage on schema private to provena_dataset_reader;

-- ---------------------------------------------------------------------------
-- 1. app.training_dataset_releases
-- ---------------------------------------------------------------------------

create table app.training_dataset_releases (
  id uuid not null default pg_catalog.gen_random_uuid(),
  as_of timestamptz not null,
  source_project_ref text not null,
  source_environment text not null,
  schema_revision text not null,
  code_sha text not null,
  projection_version integer not null,
  evaluator_version integer not null,
  redaction_version integer not null,
  consent_policy_rule text not null,
  pseudonym_key_id text not null,
  selection_json jsonb not null,
  row_counts_json jsonb not null,
  manifest_checksum text not null,
  created_by_member_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint training_dataset_releases_pkey primary key (id),
  constraint training_dataset_releases_manifest_key unique (manifest_checksum),
  constraint training_dataset_releases_project_ref_check check (
    source_project_ref ~ '^[a-z0-9]{20}$'),
  constraint training_dataset_releases_environment_check check (
    source_environment = 'production'),
  constraint training_dataset_releases_schema_revision_check check (
    schema_revision ~ '^[0-9]{14}$'),
  constraint training_dataset_releases_code_sha_check check (
    code_sha ~ '^[0-9a-f]{40}$'),
  constraint training_dataset_releases_versions_check check (
    projection_version >= 1 and evaluator_version >= 1 and redaction_version >= 1),
  constraint training_dataset_releases_manifest_check check (
    manifest_checksum ~ '^[0-9a-f]{64}$'),
  constraint training_dataset_releases_key_id_check check (
    pseudonym_key_id ~ '^[0-9a-f]{16}$'),
  constraint training_dataset_releases_consent_rule_check check (
    consent_policy_rule = 'company_training_use_allowed_at:v1'),
  constraint training_dataset_releases_selection_check check (
    pg_catalog.jsonb_typeof(selection_json) = 'object'
    and pg_catalog.octet_length(selection_json::text) <= 65536),
  constraint training_dataset_releases_row_counts_check check (
    pg_catalog.jsonb_typeof(row_counts_json) = 'object'),
  constraint training_dataset_releases_as_of_check check (as_of <= created_at),
  constraint training_dataset_releases_created_by_fkey
    foreign key (created_by_member_id) references app.members (id) on delete restrict
);

comment on table app.training_dataset_releases is
  'PRO-359. One immutable row per training dataset release exported from production. Written only by private.record_training_dataset_release, which the production dataset reader calls after it writes a bundle; read by that role and the backup role. Kept indefinitely: the ledger is how a release and the Companies it covered are found again.';
comment on column app.training_dataset_releases.as_of is
  'The instant the release selects decisions up to. Never later than the row itself.';
comment on column app.training_dataset_releases.source_project_ref is
  'The Supabase project ref the export read. The export refuses any project but the pinned production one.';
comment on column app.training_dataset_releases.source_environment is
  'Always production: local and staging data are never a dataset source, so a row cannot describe one.';
comment on column app.training_dataset_releases.schema_revision is
  'The database head the export read under. The door refuses a revision other than the current head.';
comment on column app.training_dataset_releases.code_sha is
  'The commit of the export code that wrote the bundle.';
comment on column app.training_dataset_releases.projection_version is
  'The sourcing judge profile projection version the bundle''s profiles use.';
comment on column app.training_dataset_releases.evaluator_version is
  'The checklist evaluator version the bundle''s evidence was read under.';
comment on column app.training_dataset_releases.redaction_version is
  'The de-identification version the bundle was written with.';
comment on column app.training_dataset_releases.consent_policy_rule is
  'company_training_use_allowed_at:v1: a decision is exported only when its Company allows training use at the decision''s occurred_at and at the snapshot instant.';
comment on column app.training_dataset_releases.pseudonym_key_id is
  'The first 16 hex characters of the SHA-256 of the pseudonym key. Identifies the key without revealing it.';
comment on column app.training_dataset_releases.selection_json is
  'The selection the export applied: as-of bound, decision actions, consent rule, Company pseudonyms, split and coarsening rules. Pseudonyms only, never names.';
comment on column app.training_dataset_releases.row_counts_json is
  'Per-file row counts and suppression counters. Counts only.';
comment on column app.training_dataset_releases.manifest_checksum is
  'SHA-256 of the bundle manifest. A second call with the same checksum replays or conflicts; it never writes a second row.';
comment on column app.training_dataset_releases.created_by_member_id is
  'The Member who ran the export.';

create trigger training_dataset_releases_immutable
  before update or delete on app.training_dataset_releases
  for each row execute function private.reject_immutable_product_row();

do $tables$
declare table_name text;
begin
  foreach table_name in array array['training_dataset_releases'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup, provena_dataset_reader',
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
-- 2. Column grants and dataset reader policies
-- ---------------------------------------------------------------------------

-- The column list is the authority infrastructure/training-dataset classifies.
-- A column absent here is unreadable by the role. Four tables carry a row
-- filter so the role never reads a Skip, a non-judge AI run or prompt (sourcing
-- chat output is model-written free text), or the sources of such a run.
do $grants$
declare
  grant_row record;
  missing_column text;
  expected_count integer := 0;
begin
  for grant_row in
    select grant_list.table_name, grant_list.column_names, grant_list.row_filter
    from (values
      ('ai_prompt_versions', array['id', 'capability', 'version_number', 'provider', 'model_default',
        'prompt_template', 'output_schema_json', 'schema_hash', 'reasoning_effort', 'activated_at',
        'retired_at'], 'capability = ''sourcing_profile_judgement'''),
      ('ai_run_sources', array['ai_run_id', 'ordinal', 'source_type', 'source_id', 'content_checksum'],
        'exists (select 1 from app.ai_runs as judge_run where judge_run.id = ai_run_sources.ai_run_id and judge_run.capability = ''sourcing_profile_judgement'')'),
      ('ai_runs', array['id', 'capability', 'prompt_version_id', 'provider', 'model', 'status',
        'output_schema_version', 'output_json', 'created_at', 'completed_at'],
        'capability = ''sourcing_profile_judgement'''),
      ('candidacies', array['id', 'role_id', 'person_id', 'current_pipeline_state',
        'current_state_event_id', 'surfaced_at'], 'true'),
      ('candidate_evaluations', array['id', 'sourcing_run_result_id', 'role_id', 'person_id',
        'candidacy_id', 'strategy_version_id', 'profile_snapshot_id', 'ai_run_id', 'score', 'tier',
        'ranking_reason', 'thresholds_version', 'evaluation_kind', 'checklist_evidence_json',
        'created_at'], 'true'),
      ('candidate_state_events', array['id', 'candidacy_id', 'sequence_number', 'role_id', 'company_id',
        'from_state', 'to_state', 'actor_kind', 'source_type', 'occurred_at'], 'true'),
      ('companies', array['id', 'status', 'created_at', 'name', 'primary_domain'], 'true'),
      ('company_brain_versions', array['id', 'company_brain_id', 'version_number', 'parent_version_id',
        'source', 'schema_version', 'content_checksum', 'created_at'], 'true'),
      ('criterion_evaluations', array['id', 'candidate_evaluation_id', 'strategy_criterion_id',
        'strategy_version_id', 'outcome', 'score_contribution', 'explanation', 'evidence_json',
        'created_at'], 'true'),
      ('criterion_verdict_corrections', array['id', 'criterion_evaluation_id',
        'candidate_evaluation_id', 'strategy_criterion_id', 'strategy_version_id', 'review_action_id',
        'actor_member_id', 'judge_outcome', 'human_verdict', 'note', 'occurred_at'], 'true'),
      ('feedback_events', array['id', 'company_id', 'role_id', 'candidacy_id', 'submission_id',
        'strategy_version_id', 'kind', 'reason_code', 'reason_text', 'structured_feedback_json',
        'actor_kind', 'actor_member_id', 'occurred_at', 'source_type', 'role_brain_version_id'], 'true'),
      ('messages', array['id', 'candidacy_id'], 'true'),
      ('person_profile_snapshots', array['id', 'person_id', 'profile_schema_version',
        'content_checksum', 'observed_at', 'evidence_scope', 'profile_redacted_at', 'country_code',
        'profile_json', 'first_name', 'last_name', 'full_name'], 'true'),
      ('replies', array['message_id', 'predicted_label', 'current_label', 'current_label_source',
        'classification_state', 'received_at'], 'true'),
      ('reply_label_events', array['id', 'reply_message_id', 'from_label', 'to_label', 'source',
        'occurred_at'], 'true'),
      ('review_actions', array['id', 'sourcing_run_result_id', 'candidacy_id', 'action',
        'actor_member_id', 'feedback_event_id', 'bulk_operation_id', 'occurred_at', 'recorded_at',
        'decision_context_json'], 'action in (''approve'', ''reject'')'),
      ('role_brain_versions', array['id', 'role_brain_id', 'version_number', 'parent_version_id',
        'source', 'schema_version', 'content_checksum', 'created_at'], 'true'),
      ('roles', array['id', 'company_id', 'status', 'title', 'created_at', 'activated_at',
        'archived_at'], 'true'),
      ('sourcing_label_samples', array['id', 'sourcing_run_id', 'sourcing_run_result_id', 'role_id',
        'person_id', 'profile_snapshot_id', 'strategy_version_id', 'sample_kind', 'draw_seed',
        'drawn_at', 'retain_until', 'labelled_at'], 'true'),
      ('sourcing_run_results', array['id', 'sourcing_run_id', 'role_id', 'strategy_version_id',
        'person_id', 'candidacy_id', 'profile_snapshot_id', 'provider_rank', 'is_net_new',
        'eligibility', 'review_disposition', 'created_at', 'match_score', 'match_rank',
        'signal_scores_json', 'band', 'carried_from_result_id', 'code_checklist_evidence_json'], 'true'),
      ('sourcing_runs', array['id', 'role_id', 'run_number', 'source', 'strategy_id',
        'strategy_version_id', 'role_brain_version_id', 'company_brain_version_id',
        'requested_batch_size', 'status', 'returned_count', 'net_new_count', 'qualified_count',
        'started_at', 'completed_at', 'created_at', 'requested_match_count', 'page_size',
        'scanned_count', 'match_count', 'near_miss_count', 'hidden_count', 'pool_total_count',
        'parent_run_id', 'lineage_kind', 'lineage_root_run_id', 'pool_as_of_date',
        'carried_result_count', 'label_samples_drawn_at'], 'true'),
      ('sourcing_sample_labels', array['id', 'sample_id', 'strategy_criterion_id',
        'strategy_version_id', 'verdict', 'overall_would_approve', 'note', 'actor_member_id',
        'occurred_at'], 'true'),
      ('strategy_criteria', array['id', 'strategy_version_id', 'criterion_key', 'label',
        'description', 'effect', 'weight_label', 'weight', 'ordinal', 'source_role_brain_item_key'],
        'true'),
      ('strategy_versions', array['id', 'strategy_id', 'version_number', 'parent_version_id', 'source',
        'role_brain_version_id', 'company_brain_version_id', 'filters_json', 'ai_run_id',
        'created_at'], 'true'),
      ('submission_decision_corrections', array['id', 'submission_id', 'original_decision_id',
        'decision', 'occurred_at'], 'true'),
      ('submission_decisions', array['id', 'submission_id', 'decision', 'decision_source',
        'actor_kind', 'feedback_event_id', 'occurred_at'], 'true'),
      ('submissions', array['id', 'candidacy_id', 'attempt_number', 'role_id', 'company_id',
        'review_mode', 'role_brain_version_id', 'status', 'post_requested_at', 'posted_at',
        'decided_at', 'withdrawn_at'], 'true'),
      ('training_dataset_releases', array['id', 'as_of', 'source_project_ref', 'source_environment',
        'schema_revision', 'code_sha', 'projection_version', 'evaluator_version', 'redaction_version',
        'consent_policy_rule', 'pseudonym_key_id', 'selection_json', 'row_counts_json',
        'manifest_checksum', 'created_by_member_id', 'created_at'], 'true')
    ) as grant_list(table_name, column_names, row_filter)
  loop
    select column_name.value into missing_column
    from pg_catalog.unnest(grant_row.column_names) as column_name(value)
    where not exists (
      select 1 from pg_catalog.pg_attribute as attribute
      where attribute.attrelid = pg_catalog.to_regclass('app.' || grant_row.table_name)
        and attribute.attname = column_name.value
        and attribute.attnum > 0
        and not attribute.attisdropped
    )
    limit 1;
    if missing_column is not null then
      raise exception 'PRO-359: app.%.% is not a column', grant_row.table_name, missing_column;
    end if;
    execute pg_catalog.format(
      'grant select (%s) on app.%I to provena_dataset_reader',
      (select pg_catalog.string_agg(pg_catalog.quote_ident(column_name.value), ', ')
       from pg_catalog.unnest(grant_row.column_names) as column_name(value)),
      grant_row.table_name
    );
    execute pg_catalog.format(
      'create policy %I on app.%I for select to provena_dataset_reader using (%s)',
      grant_row.table_name || '_dataset_reader_select',
      grant_row.table_name,
      grant_row.row_filter
    );
    expected_count := expected_count + pg_catalog.array_length(grant_row.column_names, 1);
  end loop;

  if (
    select pg_catalog.count(*)
    from pg_catalog.pg_attribute as attribute
    inner join pg_catalog.pg_class as relation on relation.oid = attribute.attrelid
    inner join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relkind in ('p', 'r')
      and attribute.attnum > 0
      and not attribute.attisdropped
      and pg_catalog.has_column_privilege(
        'provena_dataset_reader', relation.oid, attribute.attnum, 'SELECT')
  ) <> expected_count then
    raise exception 'PRO-359: the dataset reader can read a column outside its grant list';
  end if;
  if exists (
    select 1
    from pg_catalog.pg_class as relation
    inner join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
    where namespace.nspname in ('app', 'private')
      and relation.relkind in ('p', 'r', 'v', 'm', 'f')
      and pg_catalog.has_table_privilege('provena_dataset_reader', relation.oid, 'SELECT')
  ) then
    raise exception 'PRO-359: the dataset reader holds a table-level SELECT';
  end if;
end
$grants$;

-- ---------------------------------------------------------------------------
-- 3. private.record_training_dataset_release
-- ---------------------------------------------------------------------------

create function private.record_training_dataset_release(
  p_actor_member_id uuid,
  p_as_of timestamptz,
  p_source_project_ref text,
  p_source_environment text,
  p_schema_revision text,
  p_code_sha text,
  p_projection_version integer,
  p_evaluator_version integer,
  p_redaction_version integer,
  p_consent_policy_rule text,
  p_pseudonym_key_id text,
  p_selection_json jsonb,
  p_row_counts_json jsonb,
  p_manifest_checksum text
)
returns table (outcome text, release_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  existing app.training_dataset_releases%rowtype;
  created_id uuid := pg_catalog.gen_random_uuid();
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_actor_member_id is null or p_as_of is null or p_source_project_ref is null
    or p_source_environment is null or p_schema_revision is null or p_code_sha is null
    or p_projection_version is null or p_evaluator_version is null
    or p_redaction_version is null or p_consent_policy_rule is null
    or p_pseudonym_key_id is null or p_selection_json is null or p_row_counts_json is null
    or p_manifest_checksum is null
    or not pg_catalog.isfinite(p_as_of) or p_as_of > now_value
    or p_source_project_ref !~ '^[a-z0-9]{20}$'
    or p_source_environment <> 'production'
    or p_schema_revision !~ '^[0-9]{14}$'
    or p_code_sha !~ '^[0-9a-f]{40}$'
    or p_projection_version < 1 or p_evaluator_version < 1 or p_redaction_version < 1
    or p_consent_policy_rule <> 'company_training_use_allowed_at:v1'
    or p_pseudonym_key_id !~ '^[0-9a-f]{16}$'
    or pg_catalog.jsonb_typeof(p_selection_json) <> 'object'
    or pg_catalog.octet_length(p_selection_json::text) > 65536
    or pg_catalog.jsonb_typeof(p_row_counts_json) <> 'object'
    or p_manifest_checksum !~ '^[0-9a-f]{64}$'
  then
    raise exception using errcode = '22023',
      message = 'The training dataset release is malformed.';
  end if;

  if not exists (
    select 1 from app.members as member
    where member.id = p_actor_member_id and member.status = 'active'
  ) then
    return query select 'actor_forbidden'::text, null::uuid;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'training_dataset_release:' || p_manifest_checksum, 0));

  select release.* into existing
  from app.training_dataset_releases as release
  where release.manifest_checksum = p_manifest_checksum;
  if found then
    if existing.as_of = p_as_of
      and existing.source_project_ref = p_source_project_ref
      and existing.source_environment = p_source_environment
      and existing.schema_revision = p_schema_revision
      and existing.code_sha = p_code_sha
      and existing.projection_version = p_projection_version
      and existing.evaluator_version = p_evaluator_version
      and existing.redaction_version = p_redaction_version
      and existing.consent_policy_rule = p_consent_policy_rule
      and existing.pseudonym_key_id = p_pseudonym_key_id
      and existing.selection_json = p_selection_json
      and existing.row_counts_json = p_row_counts_json
      and existing.created_by_member_id = p_actor_member_id
    then
      return query select 'replayed'::text, existing.id;
    else
      return query select 'conflict'::text, null::uuid;
    end if;
    return;
  end if;

  if p_schema_revision is distinct from (
    select pg_catalog.max(revision.revision) from app.schema_revisions as revision
  ) then
    return query select 'schema_mismatch'::text, null::uuid;
    return;
  end if;

  insert into app.training_dataset_releases (
    id, as_of, source_project_ref, source_environment, schema_revision, code_sha,
    projection_version, evaluator_version, redaction_version, consent_policy_rule,
    pseudonym_key_id, selection_json, row_counts_json, manifest_checksum,
    created_by_member_id, created_at
  ) values (
    created_id, p_as_of, p_source_project_ref, p_source_environment, p_schema_revision,
    p_code_sha, p_projection_version, p_evaluator_version, p_redaction_version,
    p_consent_policy_rule, p_pseudonym_key_id, p_selection_json, p_row_counts_json,
    p_manifest_checksum, p_actor_member_id, now_value
  );

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, after_json, occurred_at
  ) values (
    'training_dataset.release_recorded', 'training_dataset_release', created_id,
    'member', p_actor_member_id,
    pg_catalog.jsonb_build_object(
      'releaseId', created_id,
      'asOf', p_as_of,
      'schemaRevision', p_schema_revision,
      'codeSha', p_code_sha,
      'pseudonymKeyId', p_pseudonym_key_id,
      'manifestChecksum', p_manifest_checksum),
    now_value
  );

  return query select 'recorded'::text, created_id;
exception when check_violation then
  raise exception using errcode = '22023',
    message = 'The training dataset release is malformed.';
end
$function$;

comment on function private.record_training_dataset_release(uuid, timestamptz, text, text, text, text, integer, integer, integer, text, text, jsonb, jsonb, text) is
  'PRO-359. Records one training dataset release. Malformed input, including any source environment but production, raises 22023 and stores nothing. Outcomes: recorded (row and one training_dataset.release_recorded audit event without counts or selection), replayed (same manifest checksum and identical inputs; returns the existing id), conflict (same checksum, different inputs), actor_forbidden (the Member is not active), schema_mismatch (p_schema_revision is not the current head). Serialized per manifest checksum. Dataset reader only.';

-- ---------------------------------------------------------------------------
-- 4. Function grants: exactly three
-- ---------------------------------------------------------------------------

revoke all privileges on function private.record_training_dataset_release(uuid, timestamptz, text, text, text, text, integer, integer, integer, text, text, jsonb, jsonb, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_migrator, provena_web, provena_worker, provena_backup, provena_release_operator,
  provena_dataset_reader;
grant execute on function private.record_training_dataset_release(uuid, timestamptz, text, text, text, text, integer, integer, integer, text, text, jsonb, jsonb, text)
to provena_dataset_reader;
grant execute on function app.current_backup_schema_state() to provena_dataset_reader;
grant execute on function private.company_training_use_allowed_at(uuid, timestamptz)
to provena_dataset_reader;

comment on function private.company_training_use_allowed_at(uuid, timestamptz) is
  'PRO-348. True only when the data-use policy in force at p_at (the row with the greatest effective_from not after p_at, ties broken by recorded_at then id) is allowed. False, never null, when the Company or the instant is null or unknown, when no policy is effective yet, or when the effective policy is denied or unknown. Policy only: Company status does not change the answer. No runtime grant; security definer doors call it, and since PRO-359 the training dataset reader calls it directly to apply the export consent rule.';

-- ---------------------------------------------------------------------------
-- 5. Self-check and revision
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.training_dataset_releases') is null then
    raise exception 'PRO-359: app.training_dataset_releases is missing';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger as trigger_row
    where trigger_row.tgrelid = 'app.training_dataset_releases'::pg_catalog.regclass
      and trigger_row.tgname = 'training_dataset_releases_immutable'
      and not trigger_row.tgisinternal
  ) then
    raise exception 'PRO-359: the training_dataset_releases immutability trigger is missing';
  end if;
  if (
    select pg_catalog.count(*)
    from pg_catalog.pg_proc as function_row
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = function_row.pronamespace
    where namespace.nspname in ('app', 'private')
      and pg_catalog.has_function_privilege(
        'provena_dataset_reader', function_row.oid, 'EXECUTE')
  ) <> 3
    or not pg_catalog.has_function_privilege('provena_dataset_reader',
      'private.record_training_dataset_release(uuid,timestamptz,text,text,text,text,integer,integer,integer,text,text,jsonb,jsonb,text)',
      'EXECUTE')
    or not pg_catalog.has_function_privilege('provena_dataset_reader',
      'app.current_backup_schema_state()', 'EXECUTE')
    or not pg_catalog.has_function_privilege('provena_dataset_reader',
      'private.company_training_use_allowed_at(uuid,timestamptz)', 'EXECUTE')
  then
    raise exception 'PRO-359: the dataset reader must execute exactly its three functions';
  end if;
end
$check$;

-- Purely additive: a NOLOGIN role no runtime holds, column grants and policies
-- for that role only, a new table and a door only the export calls. Neither
-- runtime reads or writes anything introduced here, so the floor stays where
-- the previous head row put it.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261012190000', '20261012150000', null);

reset search_path;
reset role;

commit;
