begin;

select plan(74);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904210000'
      and minimum_runtime_revision = '20260904200000'
  ),
  'diff retries add a web-only recovery surface without raising the worker floor'
);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904200000'
      and minimum_runtime_revision = '20260904200000'
  ),
  'diff workers require the fenced claim and completion signatures'
);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904190000'
      and minimum_runtime_revision = '20260904180000'
  ),
  'diff attempt lineage is an additive schema revision'
);

select columns_are(
  'app', 'role_brain_change_sets', array[
    'id', 'role_brain_id', 'transcript_id', 'base_version_id', 'ai_run_id',
    'status', 'lock_version', 'created_by_member_id', 'correlation_id',
    'applied_version_id', 'error_code', 'created_at', 'updated_at',
    'completed_at', 'attempt_number', 'predecessor_change_set_id'
  ],
  'diff change sets expose only the reviewed attempt-lineage columns'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.role_brain_change_sets'::pg_catalog.regclass
      and conname = 'role_brain_change_sets_attempt_key'
  ) and exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.role_brain_change_sets'::pg_catalog.regclass
      and conname = 'role_brain_change_sets_predecessor_key'
  ) and exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'app.role_brain_change_sets'::pg_catalog.regclass
      and conname = 'role_brain_change_sets_predecessor_fkey'
  ),
  'attempt and predecessor constraints preserve one linear tuple history'
);

select ok(
  pg_catalog.pg_get_indexdef(
    'app.role_brain_change_sets_one_active_attempt'::pg_catalog.regclass
  ) like '%WHERE (status = ANY (ARRAY[''pending''::text, ''processing''::text]))%',
  'only one pending or processing attempt may own an exact tuple'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web', 'private.enforce_role_brain_diff_lineage()', 'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_worker', 'private.enforce_role_brain_diff_lineage()', 'EXECUTE'
  ),
  'the lineage trigger helper is unavailable to both runtimes'
);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260902200000'
      and minimum_runtime_revision = '20260827114317'
  ),
  'weekly Role Brain diffs record an additive schema revision'
);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904170000'
      and minimum_runtime_revision = '20260827114317'
  ),
  'weekly diff provider failures record an additive schema revision'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.fail_role_brain_diff_legacy_20260904170000(uuid,uuid,uuid,text,boolean)'::pg_catalog.regprocedure
  ) like all(array[
    '%provider_credits_exhausted%', '%provider_incomplete%',
    '%provider_permission_denied%'
  ]),
  'weekly diffs accept every newly persisted provider failure code'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.request_role_brain_diff(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)',
      'private.retry_role_brain_diff(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)',
      'private.load_role_brain_diff_recovery_state(uuid,uuid,uuid)',
      'private.decide_role_brain_diff_proposal(uuid,uuid,uuid,uuid,uuid,text,bigint,uuid)',
      'private.apply_role_brain_diff(uuid,uuid,uuid,uuid,bigint,uuid)',
      'private.load_role_brain_diff_workspace(uuid,uuid,uuid)',
      'private.claim_role_brain_diff(uuid,uuid,integer)',
      'private.complete_role_brain_diff(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint)',
      'private.fail_role_brain_diff(uuid,uuid,uuid,uuid,text,boolean)',
      'private.dead_letter_role_brain_diff(uuid)'
    ]) as signature(value)
    join pg_catalog.pg_proc as function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  10,
  'all weekly-diff commands are empty-path migrator security definers'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.request_role_brain_diff(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)',
      'private.retry_role_brain_diff(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)',
      'private.load_role_brain_diff_recovery_state(uuid,uuid,uuid)',
      'private.decide_role_brain_diff_proposal(uuid,uuid,uuid,uuid,uuid,text,bigint,uuid)',
      'private.apply_role_brain_diff(uuid,uuid,uuid,uuid,bigint,uuid)',
      'private.load_role_brain_diff_workspace(uuid,uuid,uuid)'
    ]) as signature(value)
    where pg_catalog.has_function_privilege(
      'provena_web', signature.value, 'EXECUTE'
    )
  ),
  6,
  'web receives only the guarded weekly-diff review surface'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.claim_role_brain_diff(uuid,uuid,integer)',
      'private.complete_role_brain_diff(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint)',
      'private.fail_role_brain_diff(uuid,uuid,uuid,uuid,text,boolean)',
      'private.dead_letter_role_brain_diff(uuid)'
    ]) as signature(value)
    where pg_catalog.has_function_privilege(
      'provena_worker', signature.value, 'EXECUTE'
    )
  ),
  4,
  'worker receives only the weekly-diff execution surface'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.claim_role_brain_diff_legacy_20260902200000(uuid)', 'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.complete_role_brain_diff_legacy_20260902200000(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint)',
    'EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_worker',
    'private.fail_role_brain_diff_legacy_20260904170000(uuid,uuid,uuid,text,boolean)',
    'EXECUTE'
  ),
  'worker cannot invoke any unfenced weekly-diff signature'
);

select ok(
  pg_catalog.to_regclass('app.job_runs_role_brain_diff_lease_idx') is not null,
  'processing diff leases have a dedicated recovery index'
);

select ok(
  not pg_catalog.has_table_privilege(
    'provena_web', 'app.role_brain_change_sets', 'SELECT,INSERT,UPDATE,DELETE'
  )
  and not pg_catalog.has_table_privilege(
    'provena_worker', 'app.role_brain_change_proposals',
    'SELECT,INSERT,UPDATE,DELETE'
  ),
  'runtime roles receive no direct weekly-diff table access'
);

select results_eq(
  $$select version_number, provider, model_default,
      output_schema_json #>> '{properties,proposals,items,properties,evidenceLineNumbers,uniqueItems}',
      activated_at is not null and retired_at is null
    from app.ai_prompt_versions
    where capability = 'role_brain_weekly_diff'$$,
  $$values (1, 'openai'::text, 'gpt-5.6-luna'::text, 'true'::text, true)$$,
  'weekly diffs pin the reviewed model and immutable runtime schema'
);

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000001901');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status)
values (
  '00000000-0000-4000-8000-000000001911',
  '00000000-0000-4000-8000-000000001901',
  'weekly-cpl@example.com',
  'Weekly CPL',
  'active'
);

insert into app.companies (id, name, slug, status, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000001921',
  'Weekly Company',
  'weekly-company',
  'active',
  '00000000-0000-4000-8000-000000001911'
);

insert into app.roles (
  id, company_id, title, status, weekly_approval_target, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001931',
  '00000000-0000-4000-8000-000000001921',
  'Weekly Role',
  'draft',
  3,
  '00000000-0000-4000-8000-000000001911'
);

insert into app.role_brains (id, role_id, lock_version)
values (
  '00000000-0000-4000-8000-000000001941',
  '00000000-0000-4000-8000-000000001931',
  1
);

insert into app.intake_transcripts (
  id, role_id, version_number, source_kind, raw_text, captured_at,
  content_checksum, created_by_member_id
) values
  (
    '00000000-0000-4000-8000-000000001951',
    '00000000-0000-4000-8000-000000001931',
    1,
    'granola_paste',
    'Synthetic initial intake.',
    '2026-09-01 12:00:00+00',
    pg_catalog.repeat('a', 64),
    '00000000-0000-4000-8000-000000001911'
  ),
  (
    '00000000-0000-4000-8000-000000001952',
    '00000000-0000-4000-8000-000000001931',
    2,
    'granola_paste',
    'Synthetic weekly sync.',
    '2026-09-02 12:00:00+00',
    pg_catalog.repeat('b', 64),
    '00000000-0000-4000-8000-000000001911'
  );

insert into app.transcript_lines (
  id, transcript_id, line_number, speaker_label, text, content_checksum
) values
  (
    '00000000-0000-4000-8000-000000001961',
    '00000000-0000-4000-8000-000000001951',
    1,
    'Hiring manager',
    'TypeScript is required.',
    pg_catalog.repeat('c', 64)
  ),
  (
    '00000000-0000-4000-8000-000000001962',
    '00000000-0000-4000-8000-000000001951',
    2,
    'Hiring manager',
    'Go is useful.',
    pg_catalog.repeat('d', 64)
  ),
  (
    '00000000-0000-4000-8000-000000001963',
    '00000000-0000-4000-8000-000000001952',
    1,
    'Hiring manager',
    'Distributed systems experience is now required with TypeScript.',
    pg_catalog.repeat('e', 64)
  ),
  (
    '00000000-0000-4000-8000-000000001964',
    '00000000-0000-4000-8000-000000001952',
    2,
    'Hiring manager',
    'Go is no longer useful for this role.',
    pg_catalog.repeat('f', 64)
  ),
  (
    '00000000-0000-4000-8000-000000001965',
    '00000000-0000-4000-8000-000000001952',
    3,
    'Hiring manager',
    'Flexible hours are a selling point.',
    pg_catalog.repeat('0', 64)
  );

insert into app.role_brain_versions (
  id, role_brain_id, version_number, source, schema_version,
  content_checksum, section_coverage_json, transcript_id, seniority_band_json
) values (
  '00000000-0000-4000-8000-000000001971',
  '00000000-0000-4000-8000-000000001941',
  1,
  'ai',
  1,
  pg_catalog.repeat('1', 64),
  '{"must_have":"covered","nice_to_have":"covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"not_covered","seniority":"not_covered","selling_point":"not_covered"}'::jsonb,
  '00000000-0000-4000-8000-000000001951',
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb
);

insert into app.role_brain_items (
  id, role_brain_version_id, stable_key, section, display_text,
  ordinal, origin_kind
) values
  (
    '00000000-0000-4000-8000-000000001981',
    '00000000-0000-4000-8000-000000001971',
    'must_have:1',
    'must_have',
    'TypeScript',
    0,
    'ai_extracted'
  ),
  (
    '00000000-0000-4000-8000-000000001982',
    '00000000-0000-4000-8000-000000001971',
    'nice_to_have:1',
    'nice_to_have',
    'Go',
    0,
    'ai_extracted'
  );

insert into app.role_brain_item_evidence (
  role_brain_item_id, transcript_line_id, supporting_excerpt
) values
  (
    '00000000-0000-4000-8000-000000001981',
    '00000000-0000-4000-8000-000000001961',
    'TypeScript is required.'
  ),
  (
    '00000000-0000-4000-8000-000000001982',
    '00000000-0000-4000-8000-000000001962',
    'Go is useful.'
  );

insert into app.role_brain_approvals (
  id, role_brain_version_id, approved_by_member_id, approved_at
) values (
  '00000000-0000-4000-8000-000000001991',
  '00000000-0000-4000-8000-000000001971',
  '00000000-0000-4000-8000-000000001911',
  '2026-09-01 13:00:00+00'
);

update app.role_brains
set current_version_id = '00000000-0000-4000-8000-000000001971',
  latest_approved_version_id = '00000000-0000-4000-8000-000000001971'
where id = '00000000-0000-4000-8000-000000001941';

select outcome as diff_request_outcome,
  change_set_id::text as diff_change_set_id,
  job_id::text as diff_job_id,
  ai_run_id::text as diff_ai_run_id
from private.request_role_brain_diff(
  '00000000-0000-4000-8000-000000001911',
  '00000000-0000-4000-8000-000000001901',
  '00000000-0000-4000-8000-000000001931',
  '00000000-0000-4000-8000-000000001952',
  '00000000-0000-4000-8000-000000001971',
  1,
  '00000000-0000-4000-8000-000000001901',
  '00000000-0000-4000-8000-000000001902'
) \gset

select is(
  :'diff_request_outcome'::text,
  'created'::text,
  'an active Member can persist a weekly comparison request'
);

select results_eq(
  pg_catalog.format(
    'select attempt_number, predecessor_change_set_id from app.role_brain_change_sets where id = %L::uuid',
    :'diff_change_set_id'
  ),
  $$values (1, null::uuid)$$,
  'existing request behavior creates the immutable first attempt only'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.role_brain_change_sets as set_row
    join app.job_runs as job_row
      on job_row.subject_id = set_row.id
      and job_row.subject_type = 'role_brain_change_set'
    join app.ai_runs as ai_row on ai_row.id = set_row.ai_run_id
    join app.outbox_events as event_row
      on event_row.aggregate_id = set_row.id
      and event_row.event_type = 'provena/role-brain.diff.requested.v1'
    where set_row.id = :'diff_change_set_id'::uuid
  ),
  1,
  'the request atomically persists change set, job, AI run, and outbox intent'
);

select ok(
  (
    select (
        select pg_catalog.count(*)
        from pg_catalog.jsonb_object_keys(event_row.payload_json)
      ) = 8
      and event_row.payload_json ->> 'recordId' = :'diff_job_id'
      and event_row.payload_json::text not like '%Synthetic%'
      and event_row.payload_json::text not like '%TypeScript%'
    from app.outbox_events as event_row
    where event_row.aggregate_id = :'diff_change_set_id'::uuid
      and event_row.event_type = 'provena/role-brain.diff.requested.v1'
  ),
  'the weekly-diff event contains identifiers and no transcript or Brain text'
);

select results_eq(
  $$select current_version_id, latest_approved_version_id
    from app.role_brains
    where id = '00000000-0000-4000-8000-000000001941'$$,
  $$values (
    '00000000-0000-4000-8000-000000001971'::uuid,
    '00000000-0000-4000-8000-000000001971'::uuid
  )$$,
  'requesting a diff changes neither current nor approved Brain state'
);

select is(
  (
    select outcome from private.request_role_brain_diff(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931',
      '00000000-0000-4000-8000-000000001952',
      '00000000-0000-4000-8000-000000001971',
      1,
      '00000000-0000-4000-8000-000000001903',
      '00000000-0000-4000-8000-000000001904'
    )
  ),
  'replayed',
  'the same Brain/transcript/base tuple is reused'
);

select outcome as diff_claim_outcome,
  pg_catalog.jsonb_array_length(base_items_json)::text as diff_base_count,
  pg_catalog.jsonb_array_length(transcript_lines_json)::text as diff_line_count,
  claim_token::text as diff_claim_token
from private.claim_role_brain_diff(
  :'diff_job_id'::uuid,
  '00000000-0000-4000-8000-000000001991'::uuid,
  120
) \gset

select is(:'diff_claim_outcome'::text, 'claimed'::text, 'the worker can claim the queued diff');
select is(:'diff_base_count'::integer, 2, 'the claim contains the exact current Brain items');
select is(:'diff_line_count'::integer, 3, 'the claim contains only the selected weekly transcript lines');
select is(
  :'diff_claim_token'::uuid,
  '00000000-0000-4000-8000-000000001991'::uuid,
  'the claim returns the exact stored worker fence'
);
select results_eq(
  pg_catalog.format(
    'select claim_token, execution_attempt_count from app.job_runs where id = %L::uuid',
    :'diff_job_id'
  ),
  $$values ('00000000-0000-4000-8000-000000001991'::uuid, 1)$$,
  'the job stores one bounded leased execution'
);

select is(
  (select outcome from private.claim_role_brain_diff(
    :'diff_job_id'::uuid,
    '00000000-0000-4000-8000-000000001989'::uuid, 120
  ) limit 1),
  'lease_active',
  'redelivery keeps a live execution retryable without replacing its fence'
);
select is(
  (select outcome from private.dead_letter_role_brain_diff(:'diff_job_id'::uuid)),
  'replayed',
  'workflow failure cannot dead-letter a claimant with a live lease'
);

select is(
  (select outcome from private.complete_role_brain_diff(
    :'diff_job_id'::uuid, :'diff_ai_run_id'::uuid,
    :'diff_change_set_id'::uuid,
    '00000000-0000-4000-8000-000000001990'::uuid,
    '00000000-0000-4000-8000-000000001952'::uuid,
    '{"proposals":[]}'::jsonb, '[]'::jsonb, 0, 0, 0
  )),
  'stale',
  'a completion with a different live claim token loses the fence'
);

select outcome as diff_complete_outcome, proposal_count as diff_proposal_count
from private.complete_role_brain_diff(
  :'diff_job_id'::uuid,
  :'diff_ai_run_id'::uuid,
  :'diff_change_set_id'::uuid,
  :'diff_claim_token'::uuid,
  '00000000-0000-4000-8000-000000001952',
  '{"proposals":[]}'::jsonb,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'beforeDisplayText', 'TypeScript',
      'evidence', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'excerpt', 'Distributed systems experience is now required with TypeScript.',
        'lineId', '00000000-0000-4000-8000-000000001963',
        'lineNumber', 1
      )),
      'operation', 'change',
      'ordinal', 0,
      'proposedDisplayText', 'TypeScript and distributed systems',
      'resultStableKey', 'must_have:1',
      'section', 'must_have',
      'targetStableKey', 'must_have:1'
    ),
    pg_catalog.jsonb_build_object(
      'beforeDisplayText', 'Go',
      'evidence', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'excerpt', 'Go is no longer useful for this role.',
        'lineId', '00000000-0000-4000-8000-000000001964',
        'lineNumber', 2
      )),
      'operation', 'remove',
      'ordinal', 1,
      'proposedDisplayText', null,
      'resultStableKey', 'nice_to_have:1',
      'section', 'nice_to_have',
      'targetStableKey', 'nice_to_have:1'
    ),
    pg_catalog.jsonb_build_object(
      'beforeDisplayText', null,
      'evidence', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'excerpt', 'Flexible hours are a selling point.',
        'lineId', '00000000-0000-4000-8000-000000001965',
        'lineNumber', 3
      )),
      'operation', 'add',
      'ordinal', 2,
      'proposedDisplayText', 'Flexible hours',
      'resultStableKey', 'selling_point:weekly:' || :'diff_change_set_id' || ':3',
      'section', 'selling_point',
      'targetStableKey', null
    )
  ),
  100,
  20,
  1
) \gset

select is(:'diff_complete_outcome'::text, 'completed'::text, 'grounded synthetic proposals become reviewable');
select is(:'diff_proposal_count'::integer, 3, 'all three operation kinds are persisted');

select results_eq(
  pg_catalog.format(
    'select status, lock_version, (select count(*)::integer from app.role_brain_change_proposals where change_set_id = %L::uuid), (select count(*)::integer from app.role_brain_change_proposal_evidence as evidence join app.role_brain_change_proposals as proposal on proposal.id = evidence.proposal_id where proposal.change_set_id = %L::uuid) from app.role_brain_change_sets where id = %L::uuid',
    :'diff_change_set_id', :'diff_change_set_id', :'diff_change_set_id'
  ),
  $$values ('reviewable'::text, 1::bigint, 3, 3)$$,
  'completion stores immutable proposals and same-transcript evidence'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_role_brain_diff_workspace(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931'
    )
    where outcome = 'loaded' and change_set_id = :'diff_change_set_id'::uuid
      and proposal_id is not null and evidence_line_id is not null
  ),
  3,
  'the guarded workspace loads reviewable proposals with evidence'
);

select is(
  (
    select outcome from private.apply_role_brain_diff(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931',
      :'diff_change_set_id'::uuid,
      1,
      '00000000-0000-4000-8000-000000001905'
    )
  ),
  'pending_decisions',
  'a change set cannot apply while any proposal is pending'
);

select id::text as change_proposal_id
from app.role_brain_change_proposals
where change_set_id = :'diff_change_set_id'::uuid and ordinal = 0 \gset
select id::text as remove_proposal_id
from app.role_brain_change_proposals
where change_set_id = :'diff_change_set_id'::uuid and ordinal = 1 \gset
select id::text as add_proposal_id
from app.role_brain_change_proposals
where change_set_id = :'diff_change_set_id'::uuid and ordinal = 2 \gset

select results_eq(
  pg_catalog.format(
    $$select outcome, decision, lock_version from private.decide_role_brain_diff_proposal(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931', %L::uuid, %L::uuid,
      'accepted', 1, '00000000-0000-4000-8000-000000001906'
    )$$,
    :'diff_change_set_id', :'change_proposal_id'
  ),
  $$values ('decided'::text, 'accepted'::text, 2::bigint)$$,
  'an exact-lock accept decision advances the change-set lock'
);

select results_eq(
  pg_catalog.format(
    $$select outcome, decision, lock_version from private.decide_role_brain_diff_proposal(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931', %L::uuid, %L::uuid,
      'accepted', 1, '00000000-0000-4000-8000-000000001907'
    )$$,
    :'diff_change_set_id', :'change_proposal_id'
  ),
  $$values ('replayed'::text, 'accepted'::text, 2::bigint)$$,
  'repeating the same final decision is idempotent'
);

select is(
  (
    select outcome from private.decide_role_brain_diff_proposal(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931',
      :'diff_change_set_id'::uuid,
      :'change_proposal_id'::uuid,
      'rejected',
      2,
      '00000000-0000-4000-8000-000000001908'
    )
  ),
  'conflict',
  'a final decision cannot be reversed'
);

select is(
  (
    select outcome from private.decide_role_brain_diff_proposal(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931',
      :'diff_change_set_id'::uuid,
      :'remove_proposal_id'::uuid,
      'rejected',
      2,
      '00000000-0000-4000-8000-000000001909'
    )
  ),
  'decided',
  'a removal proposal can be rejected independently'
);

select is(
  (
    select outcome from private.decide_role_brain_diff_proposal(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931',
      :'diff_change_set_id'::uuid,
      :'add_proposal_id'::uuid,
      'accepted',
      3,
      '00000000-0000-4000-8000-000000001910'
    )
  ),
  'decided',
  'an addition proposal can be accepted independently'
);

select outcome as diff_apply_outcome, version_id::text as applied_version_id,
  version_number as applied_version_number, accepted_count as applied_count
from private.apply_role_brain_diff(
  '00000000-0000-4000-8000-000000001911',
  '00000000-0000-4000-8000-000000001901',
  '00000000-0000-4000-8000-000000001931',
  :'diff_change_set_id'::uuid,
  4,
  '00000000-0000-4000-8000-000000001912'
) \gset

select is(:'diff_apply_outcome'::text, 'applied'::text, 'accepted proposals apply once');
select is(:'applied_version_number'::integer, 2, 'application creates the next immutable Brain version');
select is(:'applied_count'::integer, 2, 'only accepted proposals affect the new version');

select results_eq(
  pg_catalog.format(
    $$select source::text, parent_version_id, transcript_id, created_by_member_id
      from app.role_brain_versions where id = %L::uuid$$,
    :'applied_version_id'
  ),
  $$values (
    'human_edit'::text,
    '00000000-0000-4000-8000-000000001971'::uuid,
    '00000000-0000-4000-8000-000000001952'::uuid,
    '00000000-0000-4000-8000-000000001911'::uuid
  )$$,
  'the applied version preserves base lineage and weekly transcript provenance'
);

select is(
  (select seniority_band_json from app.role_brain_versions
    where id = :'applied_version_id'::uuid),
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb,
  'the applied version carries the seniority band of its base version'
);

select results_eq(
  pg_catalog.format(
    $$select stable_key, display_text, origin_kind, parent_item_id
      from app.role_brain_items where role_brain_version_id = %L::uuid
      order by stable_key$$,
    :'applied_version_id'
  ),
  pg_catalog.format(
    $$values
      ('must_have:1'::text, 'TypeScript and distributed systems'::text,
        'human_authored'::text, '00000000-0000-4000-8000-000000001981'::uuid),
      ('nice_to_have:1'::text, 'Go'::text, 'ai_extracted'::text,
        '00000000-0000-4000-8000-000000001982'::uuid),
      (%L::text, 'Flexible hours'::text, 'human_authored'::text, null::uuid)$$,
    'selling_point:weekly:' || :'diff_change_set_id' || ':3'
  ),
  'change and add operations preserve stable identity and item lineage'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.role_brain_item_evidence as evidence_row
    join app.role_brain_items as item_row
      on item_row.id = evidence_row.role_brain_item_id
    join app.transcript_lines as line_row
      on line_row.id = evidence_row.transcript_line_id
    where item_row.role_brain_version_id = :'applied_version_id'::uuid
      and line_row.transcript_id = '00000000-0000-4000-8000-000000001952'
  ),
  2,
  'changed and added items cite only the weekly transcript'
);

select results_eq(
  pg_catalog.format(
    $$select current_version_id, latest_approved_version_id, lock_version
      from app.role_brains where id = '00000000-0000-4000-8000-000000001941'$$
  ),
  pg_catalog.format(
    $$values (%L::uuid, '00000000-0000-4000-8000-000000001971'::uuid, 2::bigint)$$,
    :'applied_version_id'
  ),
  'application relocks the Brain while preserving the prior approved pointer'
);

select ok(
  not exists (
    select 1 from app.role_brain_approvals
    where role_brain_version_id = :'applied_version_id'::uuid
  ) and (
    select status = 'draft'::app.role_status from app.roles
    where id = '00000000-0000-4000-8000-000000001931'
  ),
  'a weekly diff never auto-approves or publishes the Role'
);

select is(
  (
    select outcome from private.apply_role_brain_diff(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931',
      :'diff_change_set_id'::uuid,
      4,
      '00000000-0000-4000-8000-000000001913'
    )
  ),
  'replayed',
  'repeating apply cannot create another version'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.role_brain_versions
    where role_brain_id = '00000000-0000-4000-8000-000000001941'
  ),
  2,
  'the accepted change set creates at most one version'
);

select ok(
  not exists (
    select 1 from app.audit_events
    where resource_id in (
      :'diff_change_set_id'::uuid,
      :'change_proposal_id'::uuid,
      :'remove_proposal_id'::uuid,
      :'add_proposal_id'::uuid
    ) and (
      coalesce(before_json, '{}'::jsonb)::text like '%TypeScript%'
      or coalesce(after_json, '{}'::jsonb)::text like '%Flexible hours%'
    )
  ),
  'weekly-diff audits contain identifiers and decisions but no transcript or Brain text'
);

insert into app.intake_transcripts (
  id, role_id, version_number, source_kind, raw_text, captured_at,
  content_checksum, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001953',
  '00000000-0000-4000-8000-000000001931',
  3,
  'granola_paste',
  'Second synthetic weekly sync.',
  '2026-09-03 12:00:00+00',
  pg_catalog.repeat('2', 64),
  '00000000-0000-4000-8000-000000001911'
);

insert into app.transcript_lines (
  id, transcript_id, line_number, speaker_label, text, content_checksum
) values (
  '00000000-0000-4000-8000-000000001966',
  '00000000-0000-4000-8000-000000001953',
  1,
  'Hiring manager',
  'Office snacks are available.',
  pg_catalog.repeat('3', 64)
);

select change_set_id::text as rejected_change_set_id,
  job_id::text as rejected_job_id, ai_run_id::text as rejected_ai_run_id
from private.request_role_brain_diff(
  '00000000-0000-4000-8000-000000001911',
  '00000000-0000-4000-8000-000000001901',
  '00000000-0000-4000-8000-000000001931',
  '00000000-0000-4000-8000-000000001953',
  :'applied_version_id'::uuid,
  2,
  '00000000-0000-4000-8000-000000001914',
  '00000000-0000-4000-8000-000000001915'
) \gset

select outcome, claim_token::text
from private.claim_role_brain_diff(
  :'rejected_job_id'::uuid,
  '00000000-0000-4000-8000-000000001992'::uuid,
  120
) \gset rejected_

select outcome from private.complete_role_brain_diff(
  :'rejected_job_id'::uuid,
  :'rejected_ai_run_id'::uuid,
  :'rejected_change_set_id'::uuid,
  :'rejected_claim_token'::uuid,
  '00000000-0000-4000-8000-000000001953',
  '{"proposals":[]}'::jsonb,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'beforeDisplayText', null,
    'evidence', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'excerpt', 'Office snacks are available.',
      'lineId', '00000000-0000-4000-8000-000000001966',
      'lineNumber', 1
    )),
    'operation', 'add',
    'ordinal', 0,
    'proposedDisplayText', 'Office snacks',
    'resultStableKey', 'selling_point:weekly:' || :'rejected_change_set_id' || ':1',
    'section', 'selling_point',
    'targetStableKey', null
  )),
  10,
  5,
  0
) \gset rejected_complete_

select id::text as rejected_proposal_id
from app.role_brain_change_proposals
where change_set_id = :'rejected_change_set_id'::uuid \gset

select lock_version as rejected_lock_version
from private.decide_role_brain_diff_proposal(
  '00000000-0000-4000-8000-000000001911',
  '00000000-0000-4000-8000-000000001901',
  '00000000-0000-4000-8000-000000001931',
  :'rejected_change_set_id'::uuid,
  :'rejected_proposal_id'::uuid,
  'rejected',
  1,
  '00000000-0000-4000-8000-000000001916'
) \gset

select results_eq(
  pg_catalog.format(
    $$select outcome, version_id, version_number, accepted_count
      from private.apply_role_brain_diff(
        '00000000-0000-4000-8000-000000001911',
        '00000000-0000-4000-8000-000000001901',
        '00000000-0000-4000-8000-000000001931',
        %L::uuid, %s,
        '00000000-0000-4000-8000-000000001917'
      )$$,
    :'rejected_change_set_id', :'rejected_lock_version'
  ),
  $$values ('applied'::text, null::uuid, null::integer, 0)$$,
  'an all-rejected change set applies without creating a Brain version'
);

select is(
  (
    select pg_catalog.count(*)::integer from app.role_brain_versions
    where role_brain_id = '00000000-0000-4000-8000-000000001941'
  ),
  2,
  'all-rejected review leaves immutable Brain history unchanged'
);

insert into app.intake_transcripts (
  id, role_id, version_number, source_kind, raw_text, captured_at,
  content_checksum, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001954',
  '00000000-0000-4000-8000-000000001931', 4, 'granola_paste',
  'Synthetic comparison that will lose its base.', '2026-09-04 12:00:00+00',
  pg_catalog.repeat('4', 64), '00000000-0000-4000-8000-000000001911'
);
insert into app.transcript_lines (
  id, transcript_id, line_number, speaker_label, text, content_checksum
) values (
  '00000000-0000-4000-8000-000000001967',
  '00000000-0000-4000-8000-000000001954', 1, 'Hiring manager',
  'This comparison must not overwrite a later Brain edit.',
  pg_catalog.repeat('5', 64)
);
select change_set_id::text as stale_change_set_id,
  job_id::text as stale_job_id, ai_run_id::text as stale_ai_run_id
from private.request_role_brain_diff(
  '00000000-0000-4000-8000-000000001911',
  '00000000-0000-4000-8000-000000001901',
  '00000000-0000-4000-8000-000000001931',
  '00000000-0000-4000-8000-000000001954',
  :'applied_version_id'::uuid, 2,
  '00000000-0000-4000-8000-000000001918',
  '00000000-0000-4000-8000-000000001919'
) \gset
select is((select outcome from private.claim_role_brain_diff(
    :'stale_job_id'::uuid,
    '00000000-0000-4000-8000-000000001993'::uuid, 120) limit 1), 'claimed',
  'the diff claims the exact requested Brain and transcript pins');

insert into app.role_brain_versions (
  id, role_brain_id, version_number, parent_version_id, source,
  schema_version, content_checksum, section_coverage_json,
  transcript_id, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001973',
  '00000000-0000-4000-8000-000000001941', 3,
  :'applied_version_id'::uuid, 'human_edit', 1, pg_catalog.repeat('6', 64),
  '{"must_have":"not_covered","nice_to_have":"not_covered","anti_pattern":"not_covered","target_company":"not_covered","target_background":"not_covered","salary_band":"not_covered","location_rule":"not_covered","seniority":"not_covered","selling_point":"not_covered"}'::jsonb,
  '00000000-0000-4000-8000-000000001954',
  '00000000-0000-4000-8000-000000001911'
);
update app.role_brains set
  current_version_id = '00000000-0000-4000-8000-000000001973',
  lock_version = lock_version + 1
where id = '00000000-0000-4000-8000-000000001941';

select is((select outcome from private.complete_role_brain_diff(
    :'stale_job_id'::uuid, :'stale_ai_run_id'::uuid,
    :'stale_change_set_id'::uuid,
    '00000000-0000-4000-8000-000000001993'::uuid,
    '00000000-0000-4000-8000-000000001954',
    '{"proposals":[]}'::jsonb, '[]'::jsonb, 10, 5, 0
  )), 'stale',
  'a Brain edit that wins after claim fences late diff completion');
select results_eq(
  pg_catalog.format($$select set_row.status::text, job_row.status::text,
      run_row.status::text,
      (select count(*)::integer from app.role_brain_change_proposals
        where change_set_id = set_row.id)
    from app.role_brain_change_sets as set_row
    join app.job_runs as job_row on job_row.subject_id = set_row.id
    join app.ai_runs as run_row on run_row.id = set_row.ai_run_id
    where set_row.id = %L::uuid$$, :'stale_change_set_id'),
  $$values ('stale'::text, 'cancelled'::text, 'cancelled'::text, 0)$$,
  'stale completion terminalizes every claimed row without proposals'
);
select results_eq(
  $$select current_version_id, latest_approved_version_id
    from app.role_brains
    where id = '00000000-0000-4000-8000-000000001941'$$,
  $$values ('00000000-0000-4000-8000-000000001973'::uuid,
    '00000000-0000-4000-8000-000000001971'::uuid)$$,
  'late completion preserves the winning edit and prior approved pointer'
);

insert into app.intake_transcripts (
  id, role_id, version_number, source_kind, raw_text, captured_at,
  content_checksum, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001955',
  '00000000-0000-4000-8000-000000001931', 5, 'granola_paste',
  'Synthetic comparison with an abandoned worker.', '2026-09-05 12:00:00+00',
  pg_catalog.repeat('7', 64), '00000000-0000-4000-8000-000000001911'
);
insert into app.transcript_lines (
  id, transcript_id, line_number, speaker_label, text, content_checksum
) values (
  '00000000-0000-4000-8000-000000001968',
  '00000000-0000-4000-8000-000000001955', 1, 'Hiring manager',
  'The abandoned attempt must remain attributable.',
  pg_catalog.repeat('8', 64)
);
select lock_version::text as recovery_brain_lock
from app.role_brains
where id = '00000000-0000-4000-8000-000000001941' \gset
select outcome as recovery_request_outcome, change_set_id::text as recovery_set_id,
  job_id::text as recovery_job_id, ai_run_id::text as recovery_ai_run_id
from private.request_role_brain_diff(
  '00000000-0000-4000-8000-000000001911',
  '00000000-0000-4000-8000-000000001901',
  '00000000-0000-4000-8000-000000001931',
  '00000000-0000-4000-8000-000000001955',
  '00000000-0000-4000-8000-000000001973',
  :'recovery_brain_lock'::bigint,
  '00000000-0000-4000-8000-000000001920',
  '00000000-0000-4000-8000-000000001921'
) \gset
select is(
  :'recovery_request_outcome'::text, 'created',
  'an exact current base can queue the abandoned-attempt fixture'
);
select is(
  (select outcome from private.claim_role_brain_diff(
    :'recovery_job_id'::uuid,
    '00000000-0000-4000-8000-000000001994'::uuid, 120
  ) limit 1),
  'claimed',
  'the abandoned-attempt fixture owns one live claim'
);
update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp()
  - interval '1 second'
where id = :'recovery_job_id'::uuid;
select is(
  (select outcome from private.complete_role_brain_diff(
    :'recovery_job_id'::uuid, :'recovery_ai_run_id'::uuid,
    :'recovery_set_id'::uuid,
    '00000000-0000-4000-8000-000000001994'::uuid,
    '00000000-0000-4000-8000-000000001955'::uuid,
    '{"proposals":[]}'::jsonb, '[]'::jsonb, 0, 0, 0
  )),
  'stale',
  'an expired matching claimant terminalizes its abandoned attempt'
);
select results_eq(
  pg_catalog.format($$select set_row.status::text, job_row.status::text,
      run_row.status::text, job_row.claim_token,
      brain_row.current_version_id, brain_row.latest_approved_version_id
    from app.role_brain_change_sets as set_row
    join app.job_runs as job_row on job_row.subject_id = set_row.id
    join app.ai_runs as run_row on run_row.id = set_row.ai_run_id
    join app.role_brains as brain_row on brain_row.id = set_row.role_brain_id
    where set_row.id = %L::uuid$$, :'recovery_set_id'),
  $$values ('failed'::text, 'failed'::text, 'failed'::text, null::uuid,
    '00000000-0000-4000-8000-000000001973'::uuid,
    '00000000-0000-4000-8000-000000001971'::uuid)$$,
  'expiry terminalizes all attempt rows and preserves both Brain pointers'
);
select is(
  (select outcome from private.claim_role_brain_diff(
    :'recovery_job_id'::uuid,
    '00000000-0000-4000-8000-000000001995'::uuid, 120
  ) limit 1),
  'stale',
  'redelivery observes the immutable terminal attempt'
);
select is(
  (select outcome from private.claim_role_brain_diff(
    :'recovery_job_id'::uuid,
    '00000000-0000-4000-8000-000000001996'::uuid, 120
  ) limit 1),
  'stale',
  'a second recoverer observes the same immutable terminal attempt'
);

select results_eq(
  $$select outcome, action_state, latest_transcript_id, retry_change_set_id,
      retry_attempt_number
    from private.load_role_brain_diff_recovery_state(
      '00000000-0000-4000-8000-000000001911',
      '00000000-0000-4000-8000-000000001901',
      '00000000-0000-4000-8000-000000001931'
    )$$,
  pg_catalog.format(
    $$values ('loaded'::text, 'retry_exact'::text,
      '00000000-0000-4000-8000-000000001955'::uuid, %L::uuid, 1)$$,
    :'recovery_set_id'
  ),
  'the recovery read exposes an exact terminal retry without transcript content'
);

select outcome as retry_outcome, change_set_id::text as retry_set_id,
  job_id::text as retry_job_id, ai_run_id::text as retry_ai_id,
  outbox_event_id::text as retry_outbox_id
from private.retry_role_brain_diff(
  '00000000-0000-4000-8000-000000001911',
  '00000000-0000-4000-8000-000000001901',
  '00000000-0000-4000-8000-000000001931', :'recovery_set_id'::uuid,
  '00000000-0000-4000-8000-000000001973',
  :'recovery_brain_lock'::bigint,
  '00000000-0000-4000-8000-000000001922',
  '00000000-0000-4000-8000-000000001923'
) \gset

select is(:'retry_outcome'::text, 'created',
  'an exact terminal attempt creates one protected successor');
select results_eq(
  pg_catalog.format(
    $$select attempt_number, predecessor_change_set_id, status
      from app.role_brain_change_sets where id = %L::uuid$$, :'retry_set_id'
  ),
  pg_catalog.format(
    $$values (2, %L::uuid, 'pending'::text)$$, :'recovery_set_id'
  ),
  'the successor retains the exact tuple lineage and leaves history terminal'
);
select ok(
  (select event_row.causation_id = predecessor_event.id
      and event_row.payload_json ->> 'causationId' = predecessor_event.id::text
      and event_row.payload_json ->> 'recordId' = :'retry_job_id'
      and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(
        event_row.payload_json)) = 8
    from app.outbox_events as event_row
    join app.outbox_events as predecessor_event
      on predecessor_event.aggregate_id = :'recovery_set_id'::uuid
      and predecessor_event.event_type = 'provena/role-brain.diff.requested.v1'
    where event_row.id = :'retry_outbox_id'::uuid),
  'the retry event is IDs-only and causally linked to its predecessor'
);
select is(
  (select outcome from private.retry_role_brain_diff(
    '00000000-0000-4000-8000-000000001911',
    '00000000-0000-4000-8000-000000001901',
    '00000000-0000-4000-8000-000000001931', :'recovery_set_id'::uuid,
    '00000000-0000-4000-8000-000000001973',
    :'recovery_brain_lock'::bigint,
    '00000000-0000-4000-8000-000000001924',
    '00000000-0000-4000-8000-000000001925'
  )),
  'replayed',
  'a second recoverer receives the already-created direct successor'
);
select is(
  (select change_set_id from private.request_role_brain_diff(
    '00000000-0000-4000-8000-000000001911',
    '00000000-0000-4000-8000-000000001901',
    '00000000-0000-4000-8000-000000001931',
    '00000000-0000-4000-8000-000000001955',
    '00000000-0000-4000-8000-000000001973',
    :'recovery_brain_lock'::bigint,
    '00000000-0000-4000-8000-000000001926',
    '00000000-0000-4000-8000-000000001927'
  )),
  :'retry_set_id'::uuid,
  'the original request surface deterministically replays the newest attempt'
);
select is(
  (select outcome from private.retry_role_brain_diff(
    '00000000-0000-4000-8000-000000001911',
    '00000000-0000-4000-8000-000000001901',
    '00000000-0000-4000-8000-000000001931', :'retry_set_id'::uuid,
    '00000000-0000-4000-8000-000000001973',
    :'recovery_brain_lock'::bigint,
    '00000000-0000-4000-8000-000000001928',
    '00000000-0000-4000-8000-000000001929'
  )),
  'not_retryable',
  'a pending successor cannot itself be retried'
);
select results_eq(
  $$select current_version_id, latest_approved_version_id
    from app.role_brains
    where id = '00000000-0000-4000-8000-000000001941'$$,
  $$values ('00000000-0000-4000-8000-000000001973'::uuid,
    '00000000-0000-4000-8000-000000001971'::uuid)$$,
  'retry creation changes neither current nor approved Brain pointers'
);
select is(
  (select action_state from private.load_role_brain_diff_recovery_state(
    '00000000-0000-4000-8000-000000001911',
    '00000000-0000-4000-8000-000000001901',
    '00000000-0000-4000-8000-000000001931'
  )),
  'none',
  'one active exact attempt suppresses every additional recovery action'
);

select * from finish();
rollback;
