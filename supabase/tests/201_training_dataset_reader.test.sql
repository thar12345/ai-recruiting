-- PRO-359: the training dataset reader role, its column grants and row
-- filters, app.training_dataset_releases and the release door. The decision
-- fixture uses the real request, claim, persist and complete doors; the AI run
-- and review action rows that prove the row filters are inserted as the owner.
begin;

select plan(58);

create function pg_temp.tid(p_n integer) returns uuid language sql immutable as $fn$
  select ('00000000-0000-4000-8000-0000000201' || pg_catalog.lpad(p_n::text, 2, '0'))::uuid;
$fn$;

-- ---------------------------------------------------------------------------
-- Revision, table and constraints
-- ---------------------------------------------------------------------------

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261012220000'
    and revision.minimum_runtime_revision = '20261012204221'
    and revision.release_sha is null),
  'the dataset reader revision keeps the runtime floor of its predecessor');
select has_table('app', 'training_dataset_releases', 'the release table exists');
select columns_are('app', 'training_dataset_releases', array['id', 'as_of', 'source_project_ref',
  'source_environment', 'schema_revision', 'code_sha', 'projection_version', 'evaluator_version',
  'redaction_version', 'consent_policy_rule', 'pseudonym_key_id', 'selection_json', 'row_counts_json',
  'manifest_checksum', 'created_by_member_id', 'created_at'],
  'the release table has exactly its sixteen columns');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_attribute as attribute
  where attribute.attrelid = 'app.training_dataset_releases'::pg_catalog.regclass
    and attribute.attnum > 0 and not attribute.attisdropped and not attribute.attnotnull),
  0, 'every release column is required');
select is((select pg_catalog.array_agg(c.conname::text order by c.conname collate pg_catalog."C")
  from pg_catalog.pg_constraint as c
  where c.conrelid = 'app.training_dataset_releases'::pg_catalog.regclass),
  array['training_dataset_releases_as_of_check', 'training_dataset_releases_code_sha_check',
    'training_dataset_releases_consent_rule_check', 'training_dataset_releases_created_by_fkey',
    'training_dataset_releases_environment_check', 'training_dataset_releases_key_id_check',
    'training_dataset_releases_manifest_check', 'training_dataset_releases_manifest_key',
    'training_dataset_releases_pkey', 'training_dataset_releases_project_ref_check',
    'training_dataset_releases_row_counts_check', 'training_dataset_releases_schema_revision_check',
    'training_dataset_releases_selection_check', 'training_dataset_releases_versions_check'],
  'the release table carries exactly its named constraints');
select is((select c.confdeltype::text from pg_catalog.pg_constraint as c
  where c.conname = 'training_dataset_releases_created_by_fkey'
    and c.conrelid = 'app.training_dataset_releases'::pg_catalog.regclass),
  'r', 'the creator foreign key restricts deletes');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_trigger as t
  where t.tgrelid = 'app.training_dataset_releases'::pg_catalog.regclass
    and t.tgname = 'training_dataset_releases_immutable' and not t.tgisinternal
    and t.tgfoid = 'private.reject_immutable_product_row()'::pg_catalog.regprocedure
    and t.tgtype & 1 = 1 and t.tgtype & 2 = 2 and t.tgtype & 8 = 8 and t.tgtype & 16 = 16),
  1, 'the generic immutability trigger fires before every update and delete');
select ok((select relation.relrowsecurity from pg_catalog.pg_class as relation
  where relation.oid = 'app.training_dataset_releases'::pg_catalog.regclass),
  'row-level security is enabled on the release table');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_release_operator'), ('authenticated'),
    ('anon'), ('service_role'), ('provena_dataset_reader')) as runtime_role(role_name)
  cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) as privilege(privilege_name)
  where pg_catalog.has_table_privilege(runtime_role.role_name, 'app.training_dataset_releases',
    privilege.privilege_name)),
  0, 'no role but the backup role holds a table privilege on the release table');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.training_dataset_releases', 'select')
  and not pg_catalog.has_table_privilege('provena_backup', 'app.training_dataset_releases', 'insert'),
  'the backup role can read the release table and nothing else');
select is((select pg_catalog.array_agg(policy.polname::text order by policy.polname collate pg_catalog."C")
  from pg_catalog.pg_policy as policy
  where policy.polrelid = 'app.training_dataset_releases'::pg_catalog.regclass),
  array['backup_select', 'training_dataset_releases_dataset_reader_select'],
  'only the backup and dataset reader read policies exist on the release table');

-- ---------------------------------------------------------------------------
-- Column grants and policies
-- ---------------------------------------------------------------------------

select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  inner join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
  where namespace.nspname in ('app', 'private', 'public')
    and relation.relkind in ('p', 'r', 'v', 'm', 'f')
    and pg_catalog.has_table_privilege('provena_dataset_reader', relation.oid, 'SELECT')),
  0, 'the dataset reader holds no table-level SELECT anywhere');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class as relation
  inner join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
  cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER'))
    as privilege(privilege_name)
  where namespace.nspname in ('app', 'private', 'public')
    and relation.relkind in ('p', 'r')
    and (pg_catalog.has_table_privilege('provena_dataset_reader', relation.oid, privilege.privilege_name)
      or (privilege.privilege_name in ('INSERT', 'UPDATE', 'REFERENCES')
        and pg_catalog.has_any_column_privilege('provena_dataset_reader', relation.oid,
          privilege.privilege_name)))),
  0, 'the dataset reader can change nothing');
select is((
  select pg_catalog.jsonb_object_agg(granted.table_name, granted.column_names
    order by granted.table_name collate pg_catalog."C")
  from (
    select relation.relname::text as table_name,
      pg_catalog.jsonb_agg(attribute.attname::text order by attribute.attname collate pg_catalog."C")
        as column_names
    from pg_catalog.pg_attribute as attribute
    inner join pg_catalog.pg_class as relation on relation.oid = attribute.attrelid
    inner join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relkind in ('p', 'r')
      and attribute.attnum > 0
      and not attribute.attisdropped
      and pg_catalog.has_column_privilege('provena_dataset_reader', relation.oid, attribute.attnum, 'SELECT')
    group by relation.relname
  ) as granted),
  '{
    "ai_prompt_versions": ["activated_at", "capability", "id", "model_default", "output_schema_json", "prompt_template", "provider", "reasoning_effort", "retired_at", "schema_hash", "version_number"],
    "ai_run_sources": ["ai_run_id", "content_checksum", "ordinal", "source_id", "source_type"],
    "ai_runs": ["capability", "completed_at", "created_at", "id", "model", "output_json", "output_schema_version", "prompt_version_id", "provider", "status"],
    "candidacies": ["current_pipeline_state", "current_state_event_id", "id", "person_id", "role_id", "surfaced_at"],
    "candidate_evaluations": ["ai_run_id", "candidacy_id", "checklist_evidence_json", "created_at", "evaluation_kind", "id", "person_id", "profile_snapshot_id", "ranking_reason", "role_id", "score", "sourcing_run_result_id", "strategy_version_id", "thresholds_version", "tier"],
    "candidate_state_events": ["actor_kind", "candidacy_id", "company_id", "from_state", "id", "occurred_at", "role_id", "sequence_number", "source_type", "to_state"],
    "companies": ["created_at", "id", "name", "primary_domain", "status"],
    "company_brain_versions": ["company_brain_id", "content_checksum", "created_at", "id", "parent_version_id", "schema_version", "source", "version_number"],
    "criterion_evaluations": ["candidate_evaluation_id", "created_at", "evidence_json", "explanation", "id", "outcome", "score_contribution", "strategy_criterion_id", "strategy_version_id"],
    "criterion_verdict_corrections": ["actor_member_id", "candidate_evaluation_id", "criterion_evaluation_id", "human_verdict", "id", "judge_outcome", "note", "occurred_at", "review_action_id", "strategy_criterion_id", "strategy_version_id"],
    "feedback_events": ["actor_kind", "actor_member_id", "candidacy_id", "company_id", "id", "kind", "occurred_at", "reason_code", "reason_text", "role_brain_version_id", "role_id", "source_type", "strategy_version_id", "structured_feedback_json", "submission_id"],
    "messages": ["candidacy_id", "id"],
    "person_profile_snapshots": ["content_checksum", "country_code", "evidence_scope", "first_name", "full_name", "id", "last_name", "observed_at", "person_id", "profile_json", "profile_redacted_at", "profile_schema_version", "provider"],
    "replies": ["classification_state", "current_label", "current_label_source", "message_id", "predicted_label", "received_at"],
    "reply_label_events": ["from_label", "id", "occurred_at", "reply_message_id", "source", "to_label"],
    "review_actions": ["action", "actor_member_id", "bulk_operation_id", "candidacy_id", "decision_context_json", "feedback_event_id", "id", "occurred_at", "recorded_at", "sourcing_run_result_id", "supersedes_review_action_id"],
    "role_brain_versions": ["content_checksum", "created_at", "id", "parent_version_id", "role_brain_id", "schema_version", "source", "version_number"],
    "roles": ["activated_at", "archived_at", "company_id", "created_at", "id", "status", "title"],
    "sourcing_label_samples": ["draw_seed", "drawn_at", "id", "labelled_at", "person_id", "profile_snapshot_id", "retain_until", "role_id", "sample_kind", "sourcing_run_id", "sourcing_run_result_id", "strategy_version_id"],
    "sourcing_run_results": ["band", "candidacy_id", "carried_from_result_id", "code_checklist_evidence_json", "created_at", "eligibility", "id", "is_net_new", "match_rank", "match_score", "person_id", "profile_snapshot_id", "provider_rank", "review_disposition", "role_id", "signal_scores_json", "sourcing_run_id", "strategy_version_id"],
    "sourcing_runs": ["carried_result_count", "company_brain_version_id", "completed_at", "cost_cap_micro_usd", "cost_micro_usd", "created_at", "hidden_count", "id", "label_samples_drawn_at", "lineage_kind", "lineage_root_run_id", "match_count", "near_miss_count", "net_new_count", "page_size", "parent_run_id", "pool_as_of_date", "pool_total_count", "qualified_count", "requested_batch_size", "requested_match_count", "returned_count", "role_brain_version_id", "role_id", "run_number", "scanned_count", "source", "started_at", "status", "strategy_id", "strategy_version_id"],
    "sourcing_sample_labels": ["actor_member_id", "id", "note", "occurred_at", "overall_would_approve", "sample_id", "strategy_criterion_id", "strategy_version_id", "verdict"],
    "strategy_criteria": ["criterion_key", "description", "effect", "id", "label", "ordinal", "source_role_brain_item_key", "strategy_version_id", "weight", "weight_label"],
    "strategy_versions": ["ai_run_id", "company_brain_version_id", "created_at", "filters_json", "id", "parent_version_id", "prompt_text", "role_brain_version_id", "source", "strategy_id", "version_number"],
    "submission_decision_corrections": ["decision", "id", "occurred_at", "original_decision_id", "submission_id"],
    "submission_decisions": ["actor_kind", "decision", "decision_source", "feedback_event_id", "id", "occurred_at", "submission_id"],
    "submissions": ["attempt_number", "candidacy_id", "company_id", "decided_at", "id", "post_requested_at", "posted_at", "review_mode", "role_brain_version_id", "role_id", "status", "withdrawn_at"],
    "training_dataset_releases": ["as_of", "code_sha", "consent_policy_rule", "created_at", "created_by_member_id", "evaluator_version", "id", "manifest_checksum", "projection_version", "pseudonym_key_id", "redaction_version", "row_counts_json", "schema_revision", "selection_json", "source_environment", "source_project_ref"]
  }'::jsonb,
  'the dataset reader can read exactly the classified columns');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_attribute as attribute
  inner join pg_catalog.pg_class as relation on relation.oid = attribute.attrelid
  inner join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
  where namespace.nspname in ('private', 'public')
    and attribute.attnum > 0
    and pg_catalog.has_column_privilege('provena_dataset_reader', relation.oid, attribute.attnum, 'SELECT')),
  0, 'the dataset reader can read no column outside app');
select ok(not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.people', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.members', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.sourcing_chat_turns', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.audit_events', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.company_data_use_policies', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.role_brain_items', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.company_brain_items', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.intake_transcripts', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.transcript_lines', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.outbox_events', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.idempotency_records', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.job_runs', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.contact_methods', 'SELECT')
  and not pg_catalog.has_any_column_privilege('provena_dataset_reader', 'app.schema_revisions', 'SELECT'),
  'people, Members, chat, audit, consent, brain items, transcripts, queues and contacts are unreadable');
select ok(not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.messages', 'body_text', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.messages', 'subject', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.replies', 'classification_rationale', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.person_profile_snapshots', 'photo_url', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.person_profile_snapshots', 'current_headline', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.person_profile_snapshots', 'external_profile_id', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.candidate_state_events', 'reason', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.candidate_state_events', 'metadata_json', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.submissions', 'note_text', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.submissions', 'linkedin_url_snapshot', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.submission_decisions', 'note_text', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.submission_decision_corrections', 'note_text', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.strategy_versions', 'generation_prompt', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.strategy_versions', 'change_reason', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.sourcing_runs', 'provider_query_json', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.ai_runs', 'input_manifest_json', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.ai_runs', 'error_detail', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.ai_run_sources', 'source_label', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.roles', 'hiring_manager_name', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.roles', 'hiring_manager_email', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.companies', 'slug', 'SELECT')
  and not pg_catalog.has_column_privilege('provena_dataset_reader', 'app.sourcing_run_results', 'exclusion_reason', 'SELECT'),
  'message bodies, rationales, photos, notes, prompts, provider queries, labels and contact names are unreadable');
select ok(pg_catalog.has_column_privilege('provena_dataset_reader', 'app.person_profile_snapshots', 'full_name', 'SELECT')
  and pg_catalog.has_column_privilege('provena_dataset_reader', 'app.companies', 'name', 'SELECT')
  and pg_catalog.has_column_privilege('provena_dataset_reader', 'app.companies', 'primary_domain', 'SELECT')
  and pg_catalog.has_column_privilege('provena_dataset_reader', 'app.roles', 'title', 'SELECT')
  and pg_catalog.has_column_privilege('provena_dataset_reader', 'app.review_actions', 'recorded_at', 'SELECT'),
  'the names read only to scrub, the Role title and the decision recording time are readable');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_policy as policy
  where 'provena_dataset_reader'::pg_catalog.regrole = any(policy.polroles)),
  28, 'the dataset reader has one policy per granted table');
select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_policy as policy
  inner join pg_catalog.pg_class as relation on relation.oid = policy.polrelid
  where 'provena_dataset_reader'::pg_catalog.regrole = any(policy.polroles)
    and (policy.polname <> relation.relname || '_dataset_reader_select'
      or not policy.polpermissive or policy.polcmd <> 'r'
      or policy.polroles <> array['provena_dataset_reader'::pg_catalog.regrole]::oid[]
      or not pg_catalog.has_any_column_privilege('provena_dataset_reader', relation.oid, 'SELECT'))),
  0, 'each dataset reader policy is a permissive read for that role alone on a granted table');
select is((
  select pg_catalog.jsonb_object_agg(relation.relname::text,
    pg_catalog.pg_get_expr(policy.polqual, policy.polrelid))
  from pg_catalog.pg_policy as policy
  inner join pg_catalog.pg_class as relation on relation.oid = policy.polrelid
  where 'provena_dataset_reader'::pg_catalog.regrole = any(policy.polroles)
    and pg_catalog.pg_get_expr(policy.polqual, policy.polrelid) <> 'true'),
  pg_catalog.jsonb_build_object(
    'ai_prompt_versions', '(capability = ''sourcing_profile_judgement''::text)',
    'ai_run_sources', E'(EXISTS ( SELECT 1\n   FROM app.ai_runs judge_run\n  WHERE ((judge_run.id = ai_run_sources.ai_run_id) AND (judge_run.capability = ''sourcing_profile_judgement''::text))))',
    'ai_runs', '(capability = ''sourcing_profile_judgement''::text)',
    'review_actions', '(action = ANY (ARRAY[''approve''::app.review_action, ''reject''::app.review_action]))'),
  'exactly four dataset reader policies filter rows, with the documented filters');

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

select has_function('private', 'record_training_dataset_release',
  array['uuid', 'timestamp with time zone', 'text', 'text', 'text', 'text', 'integer', 'integer',
    'integer', 'text', 'text', 'jsonb', 'jsonb', 'text'], 'the release door exists');
select ok((select function_row.prosecdef and function_row.proconfig = array['search_path=""']
  from pg_catalog.pg_proc as function_row
  where function_row.oid = 'private.record_training_dataset_release(uuid,timestamptz,text,text,text,text,integer,integer,integer,text,text,jsonb,jsonb,text)'::pg_catalog.regprocedure),
  'the release door is security definer with an empty search path');
select function_privs_are('private', 'record_training_dataset_release',
  array['uuid', 'timestamp with time zone', 'text', 'text', 'text', 'text', 'integer', 'integer',
    'integer', 'text', 'text', 'jsonb', 'jsonb', 'text'],
  'provena_dataset_reader', array['EXECUTE'], 'the dataset reader can call the release door');
select is((select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
    ('provena_migrator'), ('authenticated'), ('anon'), ('service_role'), ('public')) as r(role_name)
  where pg_catalog.has_function_privilege(r.role_name,
    'private.record_training_dataset_release(uuid,timestamptz,text,text,text,text,integer,integer,integer,text,text,jsonb,jsonb,text)',
    'EXECUTE')),
  0, 'no other role can call the release door');
select ok(pg_catalog.has_function_privilege('provena_dataset_reader', 'app.current_backup_schema_state()', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_dataset_reader',
    'private.company_training_use_allowed_at(uuid,timestamptz)', 'EXECUTE'),
  'the dataset reader can read the schema state and the training consent helper');
select is((select pg_catalog.array_agg(function_row.oid::pg_catalog.regprocedure::text
    order by function_row.oid::pg_catalog.regprocedure::text collate pg_catalog."C")
  from pg_catalog.pg_proc as function_row
  inner join pg_catalog.pg_namespace as namespace on namespace.oid = function_row.pronamespace
  where namespace.nspname in ('app', 'private')
    and pg_catalog.has_function_privilege('provena_dataset_reader', function_row.oid, 'EXECUTE')),
  array['app.current_backup_schema_state()',
    'private.company_training_use_allowed_at(uuid,timestamp with time zone)',
    'private.record_training_dataset_release(uuid,timestamp with time zone,text,text,text,text,integer,integer,integer,text,text,jsonb,jsonb,text)'],
  'the dataset reader can execute exactly three functions');
select ok(not pg_catalog.has_function_privilege('provena_dataset_reader',
    'private.load_candidate_decision_lineage(uuid,uuid,timestamptz,integer,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_dataset_reader', 'private.current_schema_state()', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_dataset_reader', 'private.current_schema_revision()', 'EXECUTE'),
  'the dataset reader cannot call the worker lineage door or the runtime schema readers');

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (id) values (pg_temp.tid(1));
set local role provena_migrator;
insert into app.members (id, auth_user_id, email, display_name) values
  (pg_temp.tid(11), pg_temp.tid(1), 'dataset-reader-quill@example.test', 'Quill Dataset Member');
insert into app.members (id, email, display_name, status, revoked_at) values
  (pg_temp.tid(12), 'dataset-reader-revoked@example.test', 'Revoked Dataset Member', 'revoked',
   pg_catalog.now() - interval '1 day');
insert into app.companies (id, name, slug, time_zone, created_by_member_id) values
  (pg_temp.tid(21), 'Quill Dataset Co', 'quill-dataset-co', 'UTC', pg_temp.tid(11));
insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id) values
  (pg_temp.tid(31), pg_temp.tid(21), 'Quill Dataset Role', 'active', 'UTC', pg_temp.tid(11));
insert into app.role_brains (id, role_id) values (pg_temp.tid(40), pg_temp.tid(31));
insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, created_by_member_id)
  values (pg_temp.tid(41), pg_temp.tid(40), 1, 'human_edit', 1, 'quill-dataset-v1', '{}', pg_temp.tid(11));
update app.role_brains set current_version_id = pg_temp.tid(41), latest_approved_version_id = pg_temp.tid(41)
where id = pg_temp.tid(40);
insert into app.strategies (id, role_id) values (pg_temp.tid(42), pg_temp.tid(31));
insert into app.strategy_versions (id, strategy_id, version_number, source, role_brain_version_id,
  filters_json, filters_display_text, criteria_display_text, change_reason, created_by_member_id)
  values (pg_temp.tid(43), pg_temp.tid(42), 1, 'human_edit', pg_temp.tid(41),
    '{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}',
    'Engineer', 'None', 'Dataset reader fixture', pg_temp.tid(11));
update app.strategies set current_version_id = pg_temp.tid(43), latest_approved_version_id = pg_temp.tid(43)
where id = pg_temp.tid(42);

select requested.job_id as job, requested.run_id as run
from private.request_sourcing_run(pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31), pg_temp.tid(43),
  null, 300, null, 'quill-dataset-run', pg_catalog.gen_random_uuid()) as requested \gset
select claimed.claim_token as claim from private.claim_sourcing_run(:'job'::uuid) as claimed \gset
select pg_catalog.count(*) from private.persist_sourcing_run_chunk(:'job'::uuid, :'claim'::uuid,
  (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'providerRank', n, 'providerPersonId', 'quill-dataset-person-' || n,
    'linkedinUrl', 'https://www.linkedin.com/in/quill-dataset-' || n,
    'firstName', 'Quill', 'lastName', n::text, 'fullName', 'Quill Person ' || n,
    'headline', 'Quill Engineer', 'currentTitle', 'Engineer', 'currentCompanyName', 'Quill Fixture',
    'photoUrl', null,
    'profileJson', pg_catalog.jsonb_build_object('schemaVersion', 2,
      'fullName', 'Quill Person ' || n,
      'linkedinUrl', 'https://www.linkedin.com/in/quill-dataset-' || n,
      'currentEmployment', '[]'::jsonb, 'pastEmployment', '[]'::jsonb, 'schools', '[]'::jsonb),
    'contentChecksum', pg_catalog.md5('quill-dataset-' || n), 'matchRank', n,
    'matchScore', 90 - n,
    'signalScores', pg_catalog.jsonb_build_object('schemaVersion', 1, 'criteria', '[]'::jsonb,
      'judgementPending', 0,
      'facts', pg_catalog.jsonb_build_object(
        'tenure', pg_catalog.jsonb_build_object('averageMonths', null, 'currentMonths', null, 'employers', 0),
        'trajectory', pg_catalog.jsonb_build_object('label', 'unknown', 'promotions', 0, 'spanMonths', null))))
    order by n)
   from pg_catalog.generate_series(1, 2) as n)) \gset
select pg_catalog.count(*) from private.complete_sourcing_run(:'job'::uuid, :'claim'::uuid, 2, 2, null) \gset

select id as approved_result, candidacy_id as approved_candidacy from app.sourcing_run_results
where sourcing_run_id = :'run'::uuid and match_rank = 1 \gset
select id as skipped_result, candidacy_id as skipped_candidacy from app.sourcing_run_results
where sourcing_run_id = :'run'::uuid and match_rank = 2 \gset
insert into app.review_actions (id, sourcing_run_result_id, candidacy_id, action, actor_member_id, occurred_at)
values (pg_temp.tid(51), :'approved_result'::uuid, :'approved_candidacy'::uuid, 'approve', pg_temp.tid(11),
    pg_catalog.now() - interval '3 days'),
  (pg_temp.tid(52), :'skipped_result'::uuid, :'skipped_candidacy'::uuid, 'skip', pg_temp.tid(11),
    pg_catalog.now() - interval '3 days');

select prompt.id as judge_prompt, prompt.provider as judge_provider from app.ai_prompt_versions as prompt
where prompt.capability = 'sourcing_profile_judgement' order by prompt.version_number limit 1 \gset
select prompt.id as chat_prompt, prompt.provider as chat_provider from app.ai_prompt_versions as prompt
where prompt.capability = 'sourcing_chat_turn' order by prompt.version_number limit 1 \gset
insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status, idempotency_key,
  input_manifest_json, started_at, completed_at) values
  (pg_temp.tid(61), 'sourcing_profile_judgement', :'judge_prompt'::uuid, :'judge_provider', 'quill-model',
   'succeeded', 'quill-dataset-judge', '{}', pg_catalog.now(), pg_catalog.now()),
  (pg_temp.tid(62), 'sourcing_chat_turn', :'chat_prompt'::uuid, :'chat_provider', 'quill-model',
   'succeeded', 'quill-dataset-chat', '{}', pg_catalog.now(), pg_catalog.now());
insert into app.ai_run_sources (ai_run_id, ordinal, source_type, source_id, content_checksum, source_label) values
  (pg_temp.tid(61), 0, 'person_profile_snapshot', pg_temp.tid(71), 'quill-judge-source', 'Quill judge source'),
  (pg_temp.tid(62), 0, 'sourcing_chat_turn', pg_temp.tid(72), 'quill-chat-source', 'Quill chat source');

select pg_catalog.count(*)::integer as judge_prompt_count from app.ai_prompt_versions
where capability = 'sourcing_profile_judgement' \gset
reset role;

-- ---------------------------------------------------------------------------
-- Reading as the dataset reader
-- ---------------------------------------------------------------------------

-- The role cannot resolve pgTAP, so it records what it saw and the SQLSTATE of
-- each refused statement, and the owner asserts afterwards, as suite 97 does
-- for the release operator.
create temporary table reader_results (name text primary key, value text) on commit drop;
grant select, insert on reader_results to provena_dataset_reader, provena_migrator;
create function pg_temp.sqlstate_of(p_sql text) returns text language plpgsql as $fn$
begin
  execute p_sql;
  return 'none';
exception when others then
  return sqlstate;
end
$fn$;

\set code_sha '''0123456789abcdef0123456789abcdef01234567'''
\set key_id '''0123456789abcdef'''
\set manifest '''aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'''
\set project_ref '''abcdefghij0123456789'''

set local role provena_dataset_reader;
insert into reader_results values
  ('select_star', pg_temp.sqlstate_of('select * from app.sourcing_run_results')),
  ('people', pg_temp.sqlstate_of('select id from app.people')),
  ('members', pg_temp.sqlstate_of('select id from app.members')),
  ('unclassified_column', pg_temp.sqlstate_of('select id, note_text from app.submissions')),
  ('review_actions', (select pg_catalog.string_agg(review.id::text, ',' order by review.id)
    from app.review_actions as review
    where review.sourcing_run_result_id in (:'approved_result'::uuid, :'skipped_result'::uuid))),
  ('ai_runs', (select pg_catalog.string_agg(run.id::text, ',' order by run.id)
    from app.ai_runs as run where run.id in (pg_temp.tid(61), pg_temp.tid(62)))),
  ('ai_run_sources', (select pg_catalog.string_agg(source.ai_run_id::text, ',' order by source.ai_run_id)
    from app.ai_run_sources as source where source.ai_run_id in (pg_temp.tid(61), pg_temp.tid(62)))),
  ('prompt_versions', (select pg_catalog.count(*)::text from app.ai_prompt_versions)),
  ('other_prompt_versions', (select pg_catalog.count(*)::text from app.ai_prompt_versions
    where capability <> 'sourcing_profile_judgement')),
  ('run_results', (select pg_catalog.count(*)::text from app.sourcing_run_results as result
    where result.sourcing_run_id = :'run'::uuid)),
  ('company_name', (select company.name from app.companies as company where company.id = pg_temp.tid(21))),
  ('head', (select current_state.current_revision from app.current_backup_schema_state() as current_state)),
  ('consent', private.company_training_use_allowed_at(pg_temp.tid(21), pg_catalog.now())::text);

insert into reader_results
select 'recorded', release.outcome || ' ' || release.release_id::text
from private.record_training_dataset_release(pg_temp.tid(11), '2026-10-12 00:00:00+00',
  :project_ref, 'production', '20261121174920', :code_sha, 1, 6, 1,
  'company_training_use_allowed_at:v1', :key_id, '{"asOf":"2026-10-12T00:00:00Z"}',
  '{"decisions":1}', :manifest) as release;
insert into reader_results values
  ('own_history', (select pg_catalog.count(*)::text from app.training_dataset_releases as release
    where release.manifest_checksum = :manifest and release.created_by_member_id = pg_temp.tid(11))),
  ('direct_insert', pg_temp.sqlstate_of(pg_catalog.format(
    'insert into app.training_dataset_releases (as_of, source_project_ref, source_environment, schema_revision, code_sha, projection_version, evaluator_version, redaction_version, consent_policy_rule, pseudonym_key_id, selection_json, row_counts_json, manifest_checksum, created_by_member_id) values (%L, %L, %L, %L, %L, 1, 1, 1, %L, %L, %L, %L, %L, %L)',
    '2026-10-12 00:00:00+00', 'abcdefghij0123456789', 'production', '20261121174920',
    '0123456789abcdef0123456789abcdef01234567', 'company_training_use_allowed_at:v1', '0123456789abcdef',
    '{}', '{}', pg_catalog.repeat('b', 64), pg_temp.tid(11))));
insert into reader_results
select 'replayed', release.outcome || ' ' || release.release_id::text
from private.record_training_dataset_release(pg_temp.tid(11), '2026-10-12 00:00:00+00',
  :project_ref, 'production', '20261121174920', :code_sha, 1, 6, 1,
  'company_training_use_allowed_at:v1', :key_id, '{"asOf": "2026-10-12T00:00:00Z"}',
  '{"decisions": 1}', :manifest) as release;
insert into reader_results
select 'conflict', release.outcome || ' ' || coalesce(release.release_id::text, 'none')
from private.record_training_dataset_release(pg_temp.tid(11), '2026-10-12 00:00:00+00',
  :project_ref, 'production', '20261121174920', 'fedcba9876543210fedcba9876543210fedcba98', 1, 6, 1,
  'company_training_use_allowed_at:v1', :key_id, '{"asOf":"2026-10-12T00:00:00Z"}',
  '{"decisions":1}', :manifest) as release;
insert into reader_results
select 'schema_mismatch', release.outcome || ' ' || coalesce(release.release_id::text, 'none')
from private.record_training_dataset_release(pg_temp.tid(11), '2026-10-12 00:00:00+00',
  :project_ref, 'production', '20261012151000', :code_sha, 1, 6, 1,
  'company_training_use_allowed_at:v1', :key_id, '{}', '{}', pg_catalog.repeat('c', 64)) as release;
insert into reader_results
select 'revoked_actor', release.outcome || ' ' || coalesce(release.release_id::text, 'none')
from private.record_training_dataset_release(pg_temp.tid(12), '2026-10-12 00:00:00+00',
  :project_ref, 'production', '20261121174920', :code_sha, 1, 6, 1,
  'company_training_use_allowed_at:v1', :key_id, '{}', '{}', pg_catalog.repeat('d', 64)) as release;
insert into reader_results
select 'unknown_actor', release.outcome || ' ' || coalesce(release.release_id::text, 'none')
from private.record_training_dataset_release(pg_temp.tid(99), '2026-10-12 00:00:00+00',
  :project_ref, 'production', '20261121174920', :code_sha, 1, 6, 1,
  'company_training_use_allowed_at:v1', :key_id, '{}', '{}', pg_catalog.repeat('d', 64)) as release;
insert into reader_results
select malformed.name, pg_temp.sqlstate_of(pg_catalog.format(
  'select * from private.record_training_dataset_release(%L, %L, %L, %L, %L, %L, %s, 6, 1, %L, %L, %L, %L, %L)',
  pg_temp.tid(11), malformed.as_of, 'abcdefghij0123456789', malformed.environment, '20261121174920',
  malformed.code_sha, malformed.projection_version, malformed.consent_rule, malformed.key_id,
  malformed.selection, '{}', pg_catalog.repeat('e', 64)))
from (values
  ('staging', '2026-10-12 00:00:00+00'::timestamptz, 'staging', '0123456789abcdef0123456789abcdef01234567',
    1, 'company_training_use_allowed_at:v1', '0123456789abcdef', '{}'),
  ('bad_code_sha', '2026-10-12 00:00:00+00'::timestamptz, 'production', 'not-a-commit',
    1, 'company_training_use_allowed_at:v1', '0123456789abcdef', '{}'),
  ('bad_key_id', '2026-10-12 00:00:00+00'::timestamptz, 'production', '0123456789abcdef0123456789abcdef01234567',
    1, 'company_training_use_allowed_at:v1', 'secret-key', '{}'),
  ('bad_consent_rule', '2026-10-12 00:00:00+00'::timestamptz, 'production', '0123456789abcdef0123456789abcdef01234567',
    1, 'company_training_use_allowed_at:v2', '0123456789abcdef', '{}'),
  ('future_as_of', pg_catalog.now() + interval '1 day', 'production', '0123456789abcdef0123456789abcdef01234567',
    1, 'company_training_use_allowed_at:v1', '0123456789abcdef', '{}'),
  ('bad_projection_version', '2026-10-12 00:00:00+00'::timestamptz, 'production', '0123456789abcdef0123456789abcdef01234567',
    0, 'company_training_use_allowed_at:v1', '0123456789abcdef', '{}'),
  ('array_selection', '2026-10-12 00:00:00+00'::timestamptz, 'production', '0123456789abcdef0123456789abcdef01234567',
    1, 'company_training_use_allowed_at:v1', '0123456789abcdef', '[]')
) as malformed(name, as_of, environment, code_sha, projection_version, consent_rule, key_id, selection);
reset role;

set local role provena_migrator;
select is((select value from reader_results where name = 'select_star'), '42501',
  'select * fails on a table with an unclassified column because the role holds no table-level SELECT');
select is((select value from reader_results where name = 'people'), '42501', 'the role cannot read people');
select is((select value from reader_results where name = 'members'), '42501', 'the role cannot read Members');
select is((select value from reader_results where name = 'unclassified_column'), '42501',
  'the role cannot read an unclassified column of a granted table');
select is((select value from reader_results where name = 'review_actions'), pg_temp.tid(51)::text,
  'the role reads the Approve and never the Skip');
select is((select value from reader_results where name = 'ai_runs'), pg_temp.tid(61)::text,
  'the role reads the judge run and never the chat run');
select is((select value from reader_results where name = 'ai_run_sources'), pg_temp.tid(61)::text,
  'the role reads the judge run sources and never the chat run sources');
select is((select value from reader_results where name = 'prompt_versions'), :'judge_prompt_count',
  'the role reads every judge prompt version');
select is((select value from reader_results where name = 'other_prompt_versions'), '0',
  'the role reads no other prompt version');
select is((select value from reader_results where name = 'run_results'), '2',
  'the role reads unfiltered tables in full');
select is((select value from reader_results where name = 'company_name'), 'Quill Dataset Co',
  'the role reads the Company name it needs to scrub');
select is((select value from reader_results where name = 'head'), '20261121174920',
  'the role reads the head through the backup schema state function');
select is((select value from reader_results where name = 'consent'), 'false',
  'the role reads the consent helper, which is closed without a policy');

select split_part(value, ' ', 2) as recorded_id from reader_results where name = 'recorded' \gset
select is((select split_part(value, ' ', 1) from reader_results where name = 'recorded'), 'recorded',
  'a well-formed release is recorded');
select is((select value from reader_results where name = 'own_history'), '1',
  'the role reads its own release history');
select is((select value from reader_results where name = 'direct_insert'), '42501',
  'the role cannot write a release except through the door');
select is((select value from reader_results where name = 'replayed'), 'replayed ' || :'recorded_id',
  'the same release replays with the recorded id, whatever the JSON spacing');
select is((select value from reader_results where name = 'conflict'), 'conflict none',
  'the same manifest checksum with another code sha conflicts');
select is((select value from reader_results where name = 'schema_mismatch'), 'schema_mismatch none',
  'a release read under an older head is refused');
select is((select value from reader_results where name = 'revoked_actor'), 'actor_forbidden none',
  'a revoked Member cannot record a release');
select is((select value from reader_results where name = 'unknown_actor'), 'actor_forbidden none',
  'an unknown Member cannot record a release');
select is((select pg_catalog.jsonb_object_agg(name, value) from reader_results
  where name in ('staging', 'bad_code_sha', 'bad_key_id', 'bad_consent_rule', 'future_as_of',
    'bad_projection_version', 'array_selection')),
  '{"staging": "22023", "bad_code_sha": "22023", "bad_key_id": "22023", "bad_consent_rule": "22023", "future_as_of": "22023", "bad_projection_version": "22023", "array_selection": "22023"}'::jsonb,
  'a staging source and every malformed field raise 22023');
reset role;

-- ---------------------------------------------------------------------------
-- Stored state and immutability, as the owner
-- ---------------------------------------------------------------------------

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.training_dataset_releases), 1,
  'only the recorded release was stored');
select is((select pg_catalog.jsonb_build_object('action', audit.action, 'resourceType', audit.resource_type,
    'actorKind', audit.actor_kind, 'member', audit.member_id = pg_temp.tid(11),
    'keys', (select pg_catalog.jsonb_agg(key order by key) from pg_catalog.jsonb_object_keys(audit.after_json) as key))
  from app.audit_events as audit where audit.resource_id = :'recorded_id'::uuid),
  '{"action": "training_dataset.release_recorded", "resourceType": "training_dataset_release", "actorKind": "member", "member": true, "keys": ["asOf", "codeSha", "manifestChecksum", "pseudonymKeyId", "releaseId", "schemaRevision"]}'::jsonb,
  'the recording writes one audit event without counts or selection');
select is((select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action = 'training_dataset.release_recorded'), 1,
  'a replay, a conflict and every refusal write no audit event');
select throws_ok(pg_catalog.format(
  'update app.training_dataset_releases set code_sha = %L where id = %L',
  'fedcba9876543210fedcba9876543210fedcba98', :'recorded_id'),
  '55000', null, 'a release cannot be updated');
select throws_ok(pg_catalog.format('delete from app.training_dataset_releases where id = %L', :'recorded_id'),
  '55000', null, 'a release cannot be deleted');
select throws_ok(pg_catalog.format(
  'insert into app.training_dataset_releases (as_of, source_project_ref, source_environment, schema_revision, code_sha, projection_version, evaluator_version, redaction_version, consent_policy_rule, pseudonym_key_id, selection_json, row_counts_json, manifest_checksum, created_by_member_id) values (%L, %L, %L, %L, %L, 1, 1, 1, %L, %L, %L, %L, %L, %L)',
  '2026-10-12 00:00:00+00', 'abcdefghij0123456789', 'staging', '20261121174920',
  '0123456789abcdef0123456789abcdef01234567', 'company_training_use_allowed_at:v1', '0123456789abcdef',
  '{}', '{}', pg_catalog.repeat('f', 64), pg_temp.tid(11)),
  '23514', null, 'the table refuses a non-production source even from the owner');
select throws_ok(pg_catalog.format(
  'insert into app.training_dataset_releases (as_of, source_project_ref, source_environment, schema_revision, code_sha, projection_version, evaluator_version, redaction_version, consent_policy_rule, pseudonym_key_id, selection_json, row_counts_json, manifest_checksum, created_by_member_id) values (%L, %L, %L, %L, %L, 1, 1, 1, %L, %L, %L, %L, %L, %L)',
  pg_catalog.now() + interval '1 day', 'abcdefghij0123456789', 'production', '20261121174920',
  '0123456789abcdef0123456789abcdef01234567', 'company_training_use_allowed_at:v1', '0123456789abcdef',
  '{}', '{}', pg_catalog.repeat('f', 64), pg_temp.tid(11)),
  '23514', null, 'the table refuses an as-of instant after the row');
reset role;

grant provena_backup to postgres with inherit false, set true;
set local role provena_backup;
select pg_catalog.count(*) as backup_release_count from app.training_dataset_releases \gset
reset role;
select is(:'backup_release_count'::bigint, 1::bigint, 'the backup role reads the release ledger');

select * from finish();

rollback;
