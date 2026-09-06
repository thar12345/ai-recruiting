begin;

select plan(47);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904170000'
      and minimum_runtime_revision = '20260904170000'
  ),
  'Role Brain recovery advances the runtime floor for fenced worker calls'
);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260902150000'
      and minimum_runtime_revision = '20260827114317'
  ),
  'Role Brain generation records an additive schema revision'
);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260904160000'
      and minimum_runtime_revision = '20260827114317'
  ),
  'Role Brain provider failures record an additive schema revision'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.fail_role_brain_generation(uuid,uuid,uuid,text,boolean)'::pg_catalog.regprocedure
  ) like '%fail_role_brain_generation_legacy_20260904160000%'
  and pg_catalog.pg_get_functiondef(
    'private.fail_role_brain_generation_legacy_20260904160000(uuid,uuid,text,boolean)'::pg_catalog.regprocedure
  ) like all(array[
    '%provider_credits_exhausted%', '%provider_incomplete%',
    '%provider_permission_denied%'
  ]),
  'generation accepts every newly persisted provider failure code'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.request_role_brain_generation(uuid,uuid,uuid,uuid,uuid,uuid)',
      'private.claim_role_brain_generation(uuid,uuid,integer)',
      'private.complete_role_brain_generation(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint)',
      'private.fail_role_brain_generation(uuid,uuid,uuid,text,boolean)',
      'private.dead_letter_role_brain_generation(uuid)',
      'private.load_role_brain_generation_state(uuid,uuid,uuid)',
      'private.claim_outbox_events(integer,integer,text,uuid,text[])',
      'private.mark_outbox_published(uuid,uuid,uuid,timestamptz)',
      'private.fail_outbox_event(uuid,uuid,text,timestamptz,integer,text,timestamptz,text)',
      'private.raise_operator_alert(text,text,uuid,text,text)'
    ]) as signature(value)
    join pg_catalog.pg_proc as function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  10,
  'all generation and A2 dispatcher functions are empty-path migrator security definers'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.request_role_brain_generation(uuid,uuid,uuid,uuid,uuid,uuid)',
      'private.load_role_brain_generation_state(uuid,uuid,uuid)'
    ]) as signature(value)
    where pg_catalog.has_function_privilege('provena_web', signature.value, 'EXECUTE')
  ),
  2,
  'web receives only the guarded generation request and read commands'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.claim_role_brain_generation(uuid,uuid,integer)',
      'private.complete_role_brain_generation(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,integer,bigint)',
      'private.fail_role_brain_generation(uuid,uuid,uuid,text,boolean)',
      'private.dead_letter_role_brain_generation(uuid)',
      'private.claim_outbox_events(integer,integer,text,uuid,text[])',
      'private.mark_outbox_published(uuid,uuid,uuid,timestamptz)',
      'private.fail_outbox_event(uuid,uuid,text,timestamptz,integer,text,timestamptz,text)',
      'private.raise_operator_alert(text,text,uuid,text,text)'
    ]) as signature(value)
    where pg_catalog.has_function_privilege('provena_worker', signature.value, 'EXECUTE')
  ),
  8,
  'worker receives only A2 generation and A2 dispatcher commands'
);

select ok(
  not pg_catalog.has_table_privilege('provena_web', 'app.ai_runs', 'SELECT,INSERT,UPDATE,DELETE')
    and not pg_catalog.has_table_privilege('provena_worker', 'app.ai_runs', 'SELECT,INSERT,UPDATE,DELETE')
    and not pg_catalog.has_table_privilege('provena_worker', 'app.role_brain_versions', 'SELECT,INSERT,UPDATE,DELETE'),
  'runtime roles receive no direct generation table mutation grants'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'private.claim_outbox_events(integer,integer,text,uuid,text[])'::pg_catalog.regprocedure
  ) not like '%.requested.v1%',
  'the shared dispatcher claim contains no literal event name'
);

insert into auth.users (id)
values ('00000000-0000-4000-8000-000000001701');

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status)
values (
  '00000000-0000-4000-8000-000000001711',
  '00000000-0000-4000-8000-000000001701',
  'generation-cpl@example.com',
  'Generation CPL',
  'active'
);

insert into app.companies (id, name, slug, status, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000001721',
  'Generation Company',
  'generation-company',
  'active',
  '00000000-0000-4000-8000-000000001711'
);

insert into app.roles (
  id, company_id, title, status, weekly_approval_target, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001731',
  '00000000-0000-4000-8000-000000001721',
  'Generation Role',
  'draft',
  3,
  '00000000-0000-4000-8000-000000001711'
);

insert into app.role_brains (id, role_id)
values (
  '00000000-0000-4000-8000-000000001741',
  '00000000-0000-4000-8000-000000001731'
);

insert into app.intake_transcripts (
  id, role_id, version_number, source_kind, raw_text, captured_at,
  content_checksum, created_by_member_id
) values (
  '00000000-0000-4000-8000-000000001751',
  '00000000-0000-4000-8000-000000001731',
  1,
  'granola_paste',
  'Manager: Must have distributed systems experience.',
  '2026-09-02 12:00:00+00',
  pg_catalog.repeat('a', 64),
  '00000000-0000-4000-8000-000000001711'
);

insert into app.transcript_lines (
  id, transcript_id, line_number, speaker_label, text, content_checksum
) values (
  '00000000-0000-4000-8000-000000001752',
  '00000000-0000-4000-8000-000000001751',
  1,
  'Manager',
  'Must have distributed systems experience.',
  pg_catalog.repeat('b', 64)
);

create temporary table generation_request on commit drop as
select * from private.request_role_brain_generation(
  '00000000-0000-4000-8000-000000001711',
  '00000000-0000-4000-8000-000000001701',
  '00000000-0000-4000-8000-000000001731',
  '00000000-0000-4000-8000-000000001751',
  '00000000-0000-4000-8000-000000001761',
  '00000000-0000-4000-8000-000000001771'
);

select is((select outcome from generation_request), 'created',
  'an active paired Member atomically requests latest-transcript generation');

select is((select pg_catalog.count(*)::integer from app.ai_runs where capability = 'role_brain_generation'), 1,
  'the request creates one AI Run');

select is((select pg_catalog.count(*)::integer from app.job_runs where job_type = 'generate-role-brain-v1'), 1,
  'the request creates one durable Job');

select is((select pg_catalog.count(*)::integer from app.outbox_events where event_type = 'provena/role-brain.generate.requested.v1'), 1,
  'the request appends one A2 outbox event');

select ok(
  (select payload_json::text from app.outbox_events where event_type = 'provena/role-brain.generate.requested.v1')
    not like '%distributed systems%',
  'the strict event envelope contains no transcript text'
);

select ok(
  (select after_json::text from app.audit_events where action = 'role_brain.generation_requested')
    not like '%distributed systems%',
  'the request audit contains identifiers only'
);

select is(
  (
    select outcome from private.request_role_brain_generation(
      '00000000-0000-4000-8000-000000001711',
      '00000000-0000-4000-8000-000000001701',
      '00000000-0000-4000-8000-000000001731',
      '00000000-0000-4000-8000-000000001751',
      '00000000-0000-4000-8000-000000001761',
      '00000000-0000-4000-8000-000000001771'
    )
  ),
  'replayed',
  'an identical request replays without duplicate durable work'
);

select is((select pg_catalog.count(*)::integer from app.ai_runs where capability = 'role_brain_generation'), 1,
  'the idempotent replay keeps one logical AI Run');

insert into app.outbox_events (
  id, aggregate_type, aggregate_id, event_type, payload_json,
  payload_schema_version, idempotency_key, correlation_id
) values (
  '00000000-0000-4000-8000-000000001781',
  'provider_command',
  '00000000-0000-4000-8000-000000001782',
  'provena/provider-command.execute.requested.v1',
  '{"schemaVersion":1,"correlationId":"00000000-0000-4000-8000-000000001783","causationId":null,"outboxEventId":"00000000-0000-4000-8000-000000001781","companyId":null,"roleId":null,"candidacyId":null,"recordId":"00000000-0000-4000-8000-000000001782"}'::jsonb,
  1,
  'synthetic-b-event',
  '00000000-0000-4000-8000-000000001783'
);

create temporary table a2_claim on commit drop as
select * from private.claim_outbox_events(
  50,
  300,
  'pg-tap-a2-worker',
  '00000000-0000-4000-8000-000000001784',
  array[
    'provena/role-brain.diff.requested.v1',
    'provena/role-brain.generate.requested.v1'
  ]::text[]
);

select is((select pg_catalog.count(*)::integer from a2_claim), 1,
  'the A2 dispatcher claims one eligible event');

select is((select event_type from a2_claim), 'provena/role-brain.generate.requested.v1',
  'the claimed event is exactly the A2 generation event');

select is((select status::text from app.outbox_events where id = '00000000-0000-4000-8000-000000001781'), 'pending',
  'the synthetic B-owned event remains untouched');

select throws_ok(
  $$select * from private.claim_outbox_events(50, 300, 'worker', '00000000-0000-4000-8000-000000001785', array[]::text[])$$,
  '22023',
  'Outbox claim input is invalid.',
  'the database rejects a claim against an empty event list'
);

create temporary table generation_claim on commit drop as
select * from private.claim_role_brain_generation(
  (select job_id from generation_request),
  '00000000-0000-4000-8000-000000001786',
  120
);

select is((select outcome from generation_claim limit 1), 'claimed',
  'the worker claims the pending generation exactly once');

select is((select pg_catalog.count(*)::integer from generation_claim where line_id is not null), 1,
  'the sensitive claim reloads the immutable transcript line inside the worker step');

create temporary table grounded_draft (
  value jsonb not null
) on commit drop;

insert into grounded_draft (value)
select pg_catalog.jsonb_build_object(
  'coverage', pg_catalog.jsonb_build_object(
    'must_have', 'covered',
    'nice_to_have', 'not_covered',
    'anti_pattern', 'not_covered',
    'target_company', 'not_covered',
    'target_background', 'not_covered',
    'salary_band', 'not_covered',
    'location_rule', 'not_covered',
    'seniority', 'not_covered',
    'selling_point', 'not_covered'
  ),
  'items', pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'displayText', 'Distributed systems experience',
      'evidence', pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'excerpt', 'Must have distributed systems experience.',
          'lineId', '00000000-0000-4000-8000-000000001752',
          'lineNumber', 1
        )
      ),
      'ordinal', 0,
      'section', 'must_have',
      'stableKey', 'must_have:1'
    )
  )
);

create temporary table generation_completion on commit drop as
select * from private.complete_role_brain_generation(
  (select job_id from generation_request),
  (select ai_run_id from generation_request),
  '00000000-0000-4000-8000-000000001786',
  '00000000-0000-4000-8000-000000001751',
  '{"synthetic":"structured-output"}'::jsonb,
  (select value from grounded_draft),
  100,
  20,
  0
);

select is((select outcome from generation_completion), 'completed',
  'a valid grounded output completes atomically');

select is((select pg_catalog.count(*)::integer from app.role_brain_versions where role_brain_id = '00000000-0000-4000-8000-000000001741'), 1,
  'completion creates one immutable draft version');

select is(
  (
    select pg_catalog.count(*)::integer
    from app.role_brain_items as item_row
    join app.role_brain_item_evidence as evidence_row
      on evidence_row.role_brain_item_id = item_row.id
    where item_row.role_brain_version_id = (select version_id from generation_completion)
  ),
  1,
  'every AI item has same-transcript evidence'
);

select is((select current_version_id from app.role_brains where id = '00000000-0000-4000-8000-000000001741'),
  (select version_id from generation_completion),
  'completion advances the current pointer to the exact generated version');

select results_eq(
  $$select status::text, input_token_count, output_token_count, total_token_count
    from app.ai_runs where id = (select ai_run_id from generation_request)$$,
  $$values ('succeeded'::text, 100, 20, 120)$$,
  'AI provenance records controlled status and token counts'
);

select ok(
  (select output_summary_json::text from app.job_runs where id = (select job_id from generation_request))
    not like '%Distributed systems%',
  'the durable job summary contains no Brain or transcript text'
);

select ok(
  (select after_json::text from app.audit_events where action = 'role_brain.generation_completed')
    not like '%Distributed systems%',
  'the completion audit contains counts and identifiers only'
);

select is(
  (
    select outcome from private.complete_role_brain_generation(
      (select job_id from generation_request),
      (select ai_run_id from generation_request),
      '00000000-0000-4000-8000-000000001786',
      '00000000-0000-4000-8000-000000001751',
      '{"synthetic":"structured-output"}'::jsonb,
      (select value from grounded_draft),
      100,
      20,
      0
    )
  ),
  'replayed',
  'duplicate workflow completion replays without a second version'
);

select is((select pg_catalog.count(*)::integer from app.role_brain_versions where role_brain_id = '00000000-0000-4000-8000-000000001741'), 1,
  'duplicate completion leaves one logical Brain version');

select is(
  (
    select outcome from private.load_role_brain_generation_state(
      '00000000-0000-4000-8000-000000001711',
      '00000000-0000-4000-8000-000000001701',
      '00000000-0000-4000-8000-000000001731'
    ) limit 1
  ),
  'loaded',
  'the protected read returns the generated current version'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from private.load_role_brain_generation_state(
      '00000000-0000-4000-8000-000000001711',
      '00000000-0000-4000-8000-000000001701',
      '00000000-0000-4000-8000-000000001731'
    ) where evidence_line_id = '00000000-0000-4000-8000-000000001752'
  ),
  1,
  'the protected read returns only visible-version evidence excerpts'
);

select throws_ok(
  $$select * from private.complete_role_brain_generation(
    (select job_id from generation_request),
    (select ai_run_id from generation_request),
    '00000000-0000-4000-8000-000000001786',
    '00000000-0000-4000-8000-000000001751',
    '{"synthetic":"structured-output"}'::jsonb,
    pg_catalog.jsonb_set(
      (select value from grounded_draft),
      '{items,0,evidence,0,lineId}',
      '"00000000-0000-4000-8000-000000009999"'::jsonb
    ),
    100, 20, 0
  )$$,
  '22023',
  'Role Brain evidence is invalid.',
  'fabricated or cross-transcript evidence fails closed even on replay'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.role_brain_items
    where role_brain_version_id = (select version_id from generation_completion)
      and section = 'salary_band'
  ),
  0,
  'a not-covered salary section persists with zero salary items'
);
insert into app.roles (id, company_id, title, status, weekly_approval_target,
  created_by_member_id) values ('00000000-0000-4000-8000-000000001732',
  '00000000-0000-4000-8000-000000001721', 'Recovery Role', 'draft', 3,
  '00000000-0000-4000-8000-000000001711');
insert into app.role_brains (id, role_id) values (
  '00000000-0000-4000-8000-000000001742',
   '00000000-0000-4000-8000-000000001732');
insert into app.intake_transcripts (id, role_id, version_number, source_kind,
  raw_text, captured_at,
  content_checksum, created_by_member_id
) values ('00000000-0000-4000-8000-000000001753',
  '00000000-0000-4000-8000-000000001732', 1, 'granola_paste',
  'Manager: Version one.', '2026-09-02 13:00:00+00',
  pg_catalog.repeat('c', 64), '00000000-0000-4000-8000-000000001711');
insert into app.transcript_lines (id, transcript_id, line_number, speaker_label,
  text, content_checksum) values ('00000000-0000-4000-8000-000000001755',
  '00000000-0000-4000-8000-000000001753', 1, 'Manager', 'Version one.',
  pg_catalog.repeat('d', 64));
create temporary table recovery_v1 on commit drop as
select * from private.request_role_brain_generation(
  '00000000-0000-4000-8000-000000001711', '00000000-0000-4000-8000-000000001701',
  '00000000-0000-4000-8000-000000001732', '00000000-0000-4000-8000-000000001753',
  '00000000-0000-4000-8000-000000001762', '00000000-0000-4000-8000-000000001772');
insert into app.intake_transcripts (id, role_id, version_number, source_kind,
  raw_text, captured_at,
  content_checksum, created_by_member_id
) values ('00000000-0000-4000-8000-000000001754',
  '00000000-0000-4000-8000-000000001732', 2, 'granola_paste',
  'Manager: Version two.', '2026-09-02 14:00:00+00',
  pg_catalog.repeat('e', 64), '00000000-0000-4000-8000-000000001711');
insert into app.transcript_lines (id, transcript_id, line_number, speaker_label,
  text, content_checksum) values ('00000000-0000-4000-8000-000000001756',
  '00000000-0000-4000-8000-000000001754', 1, 'Manager', 'Version two.',
  pg_catalog.repeat('f', 64));
select results_eq($$select generation_status, generation_error_code from
    private.load_role_brain_generation_state(
      '00000000-0000-4000-8000-000000001711', '00000000-0000-4000-8000-000000001701',
      '00000000-0000-4000-8000-000000001732') limit 1$$,
  $$values ('cancelled'::text, 'stale_superseded'::text)$$,
  'a newer transcript projects the pending extraction as recoverable');
select is((select outcome from private.claim_role_brain_generation(
    (select job_id from recovery_v1), '00000000-0000-4000-8000-000000001787', 120)
  limit 1), 'stale',
  'claim retires superseded work without returning sensitive provider input');
select results_eq(
  $$select job_row.status::text, run_row.status::text,
      job_row.error_code, run_row.error_code
    from app.job_runs as job_row join app.ai_runs as run_row
      on run_row.id = (job_row.input_json ->> 'aiRunId')::uuid
    where job_row.id = (select job_id from recovery_v1)$$,
  $$values ('cancelled'::text, 'cancelled'::text,
    'stale_superseded'::text, 'stale_superseded'::text)$$,
  'supersession atomically preserves and terminalizes the old Job and AI Run'
);
select is((select source_id from app.ai_run_sources
    where ai_run_id = (select ai_run_id from recovery_v1)),
  '00000000-0000-4000-8000-000000001753'::uuid,
  'terminal recovery retains the old transcript source pin');
create temporary table recovery_v2 on commit drop as
select * from private.request_role_brain_generation(
  '00000000-0000-4000-8000-000000001711', '00000000-0000-4000-8000-000000001701',
  '00000000-0000-4000-8000-000000001732', '00000000-0000-4000-8000-000000001754',
  '00000000-0000-4000-8000-000000001763', '00000000-0000-4000-8000-000000001773');
select results_eq($$select attempt_number, input_json ->> 'predecessorJobId'
    from app.job_runs where id = (select job_id from recovery_v2)$$,
  $$select 2, (select job_id::text from recovery_v1)$$,
  'a fresh request after claim retirement retains predecessor lineage');
select results_eq($$select outcome, job_id from private.request_role_brain_generation(
    '00000000-0000-4000-8000-000000001711', '00000000-0000-4000-8000-000000001701',
    '00000000-0000-4000-8000-000000001732', '00000000-0000-4000-8000-000000001754',
    '00000000-0000-4000-8000-000000001763',
    '00000000-0000-4000-8000-000000001773')$$,
  $$select 'replayed'::text, job_id from recovery_v2$$,
  'the fresh request replays the same successor while it is active'
);
create temporary table recovery_claim on commit drop as
select * from private.claim_role_brain_generation((select job_id from recovery_v2),
  '00000000-0000-4000-8000-000000001788', 120);
update app.job_runs set lease_expires_at = pg_catalog.transaction_timestamp()
  - interval '1 second'
where id = (select job_id from recovery_v2);
create temporary table recovery_v3 on commit drop as
select * from private.request_role_brain_generation(
  '00000000-0000-4000-8000-000000001711', '00000000-0000-4000-8000-000000001701',
  '00000000-0000-4000-8000-000000001732', '00000000-0000-4000-8000-000000001754',
  '00000000-0000-4000-8000-000000001764', '00000000-0000-4000-8000-000000001774');
select results_eq(
  $$select attempt_number, input_json ->> 'predecessorJobId'
    from app.job_runs where id = (select job_id from recovery_v3)$$,
  $$select 3, (select job_id::text from recovery_v2)$$,
  'an expired claim is retired before one lineage-linked successor is created'
);
select is((select outcome from private.complete_role_brain_generation(
    (select job_id from recovery_v2), (select ai_run_id from recovery_v2),
    '00000000-0000-4000-8000-000000001788',
    '00000000-0000-4000-8000-000000001754', '{}'::jsonb, '{}'::jsonb,
    0, 0, 0
  )), 'stale',
  'late completion from the retired claim cannot create a Brain version'
);
select is((select pg_catalog.count(*)::integer from app.role_brain_versions
    where role_brain_id = '00000000-0000-4000-8000-000000001742'), 0,
  'recovery itself never reports or persists successful extraction'
);
select is((select outcome from private.request_role_brain_generation(
    '00000000-0000-4000-8000-000000001711', '00000000-0000-4000-8000-000000001701',
    '00000000-0000-4000-8000-000000001732', '00000000-0000-4000-8000-000000001754',
    '00000000-0000-4000-8000-000000001765',
    '00000000-0000-4000-8000-000000001775')), 'idempotency_conflict',
  'a healthy successor cannot be stolen by another recovery request'
);
select is((select pg_catalog.count(*)::integer from app.job_runs
   where subject_id = '00000000-0000-4000-8000-000000001742'
     and status in ('pending', 'processing')), 1,
  'recovery and replay leave at most one active generation job'
);
select * from finish();

rollback;
