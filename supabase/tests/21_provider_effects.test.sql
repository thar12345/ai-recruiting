begin;

select plan(56);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20260903022653'
      and revision.minimum_runtime_revision = '20260827114317'
      and revision.release_sha is null
  ),
  'the provider effect store records an additive schema revision'
);

create temporary table effect_functions (signature text primary key) on commit drop;

insert into effect_functions (signature)
values
  ('private.claim_provider_effect(text,text,text,integer)'),
  ('private.complete_provider_effect(text,text,text,text)'),
  ('private.fail_provider_effect(text,text,text)'),
  ('private.mark_provider_effect_ambiguous(text,text,text)'),
  ('private.release_provider_effect(text,text)');

select is(
  (
    select pg_catalog.count(*)::integer
    from effect_functions as expected
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = pg_catalog.to_regprocedure(expected.signature)
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
  ),
  5,
  'the five provider effect functions are empty-path migrator security definers'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.claim_provider_effect(text,text,text,integer)')
  ),
  'TABLE(outcome text, external_id text, error_code text)',
  'a claim returns the outcome with the stored external id or error code'
);

select is(
  pg_catalog.pg_get_function_result(
    pg_catalog.to_regprocedure('private.release_provider_effect(text,text)')
  ),
  'boolean',
  'a release reports whether a row was deleted'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from effect_functions as expected
    where expected.signature in (
      'private.complete_provider_effect(text,text,text,text)',
      'private.fail_provider_effect(text,text,text)',
      'private.mark_provider_effect_ambiguous(text,text,text)'
    )
      and pg_catalog.pg_get_function_result(
        pg_catalog.to_regprocedure(expected.signature)
      ) = 'void'
  ),
  3,
  'complete, fail, and mark ambiguous return nothing'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from effect_functions as expected
    where pg_catalog.has_function_privilege(
      'provena_worker', expected.signature, 'EXECUTE'
    )
  ),
  5,
  'the worker executes all five provider effect functions'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(
      array[
        'public', 'anon', 'authenticated', 'service_role', 'authenticator',
        'supabase_auth_admin', 'provena_web', 'provena_backup'
      ]
    ) as role_names(role_name)
    cross join effect_functions as expected
    where pg_catalog.has_function_privilege(
      role_names.role_name, expected.signature, 'EXECUTE'
    )
  ),
  'no API, Auth, web, or backup identity reaches a provider effect function'
);

select ok(
  not pg_catalog.has_table_privilege(
    'provena_worker', 'app.idempotency_records', 'SELECT,INSERT,UPDATE,DELETE'
  )
  and not pg_catalog.has_table_privilege(
    'provena_web', 'app.idempotency_records', 'SELECT,INSERT,UPDATE,DELETE'
  ),
  'the worker and web roles hold no direct idempotency record privilege'
);

-- A Create Role record already living in the table under its own scope. The
-- provider effect functions must neither read it as a claim nor touch it.
set local role provena_migrator;

insert into app.idempotency_records (
  scope, idempotency_key, request_hash, status, resource_type, resource_id,
  response_json, started_at, completed_at, expires_at
)
values (
  'role.create_draft',
  '00000000-0000-4000-8000-000000002101',
  'role-draft-fixture-request-hash',
  'completed',
  'role',
  '00000000-0000-4000-8000-000000002111',
  '{"outcome": "created"}'::jsonb,
  pg_catalog.transaction_timestamp() - interval '1 hour',
  pg_catalog.transaction_timestamp() - interval '1 hour',
  pg_catalog.transaction_timestamp() + interval '29 days'
);

reset role;

grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;

select is(
  (
    select claim.outcome
      || ':' || coalesce(claim.external_id, '')
      || ':' || coalesce(claim.error_code, '')
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      300
    ) as claim
  ),
  'claimed::',
  'the first claim of a key is claimed'
);

select is(
  (
    select claim.outcome
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      300
    ) as claim
  ),
  'in_flight',
  'a second claim inside the lease is in flight and makes no second call'
);

select is(
  (
    select claim.outcome
    from private.claim_provider_effect(
      'provider_effect:heyreach',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      300
    ) as claim
  ),
  'claimed',
  'the same key under another provider scope is a separate effect'
);

reset role;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.idempotency_records as effect_row
    where effect_row.scope = 'provider_effect:instantly'
      and effect_row.idempotency_key
        = 'v1|order_domain|00000000-0000-4000-8000-000000002101'
      and effect_row.request_hash
        = 'v1|order_domain|00000000-0000-4000-8000-000000002101'
      and effect_row.status = 'processing'
      and effect_row.started_at = pg_catalog.transaction_timestamp()
      and effect_row.expires_at
        = pg_catalog.transaction_timestamp() + interval '30 days'
      and effect_row.completed_at is null
      and effect_row.resource_type is null
      and effect_row.resource_id is null
      and effect_row.response_json is null
  ),
  1,
  'a claim stores the fingerprint, anchors the lease at now, and keeps the row thirty days'
);

set local role provena_worker;

select lives_ok(
  $$select private.mark_provider_effect_ambiguous(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002101',
    'provider_call_deadline_exceeded'
  )$$,
  'a held claim can be marked ambiguous'
);

select is(
  (
    select claim.outcome
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      300
    ) as claim
  ),
  'in_flight',
  'an ambiguous effect inside its lease is still held'
);

reset role;

select is(
  (
    select effect_row.response_json
    from app.idempotency_records as effect_row
    where effect_row.scope = 'provider_effect:instantly'
      and effect_row.idempotency_key
        = 'v1|order_domain|00000000-0000-4000-8000-000000002101'
      and effect_row.status = 'processing'
  ),
  pg_catalog.jsonb_build_object(
    'state', 'ambiguous',
    'reasonCode', 'provider_call_deadline_exceeded',
    'observedAt', pg_catalog.transaction_timestamp()
  ),
  'ambiguity is recorded with its reason and observation time while the row stays processing'
);

-- A provider effect outlives the run that recorded it, so a database the
-- deployed reconciliation has already worked against carries effects of its
-- own. Every effect this suite records names a fixture identifier, so the
-- counts below are over this suite's effects rather than over the table.
select is(
  (
    select pg_catalog.count(*)::integer
    from app.idempotency_records as effect_row
    where effect_row.scope like 'provider_effect:%'
      and effect_row.idempotency_key like '%|00000000-0000-4000-8000-%'
      and effect_row.response_json ->> 'state' = 'ambiguous'
  ),
  1,
  'an operator finds the stuck effect with one query on the ambiguous state'
);

-- A crashed holder: the lease anchor is older than the lease the next caller
-- brings, without waiting for the clock.
set local role provena_migrator;

update app.idempotency_records as effect_row
set started_at = effect_row.started_at - interval '10 minutes'
where effect_row.scope = 'provider_effect:instantly'
  and effect_row.idempotency_key
    = 'v1|order_domain|00000000-0000-4000-8000-000000002101';

reset role;
set local role provena_worker;

select is(
  (
    select claim.outcome
      || ':' || coalesce(claim.external_id, '')
      || ':' || coalesce(claim.error_code, '')
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      300
    ) as claim
  ),
  'expired_claim::',
  'a claim after the lease lapses takes the effect over'
);

select is(
  (
    select claim.outcome
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      300
    ) as claim
  ),
  'in_flight',
  'the takeover holds a fresh lease against the next caller'
);

reset role;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.idempotency_records as effect_row
    where effect_row.scope = 'provider_effect:instantly'
      and effect_row.idempotency_key
        = 'v1|order_domain|00000000-0000-4000-8000-000000002101'
      and effect_row.status = 'processing'
      and effect_row.started_at = pg_catalog.transaction_timestamp()
      and effect_row.expires_at
        = pg_catalog.transaction_timestamp() + interval '30 days'
      and effect_row.response_json is null
  ),
  1,
  'the takeover moves the lease anchor to now, renews retention, and clears the ambiguous marker'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.idempotency_records as effect_row
    where effect_row.scope like 'provider_effect:%'
      and effect_row.idempotency_key like '%|00000000-0000-4000-8000-%'
      and effect_row.response_json ->> 'state' = 'ambiguous'
  ),
  0,
  'no ambiguous effect remains after the takeover'
);

set local role provena_worker;

select lives_ok(
  $$select private.complete_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002101',
    'instantly-order-fixture-one',
    'dfy_email_account_order'
  )$$,
  'a held claim completes with the provider resource'
);

select is(
  (
    select claim.outcome
      || ':' || coalesce(claim.external_id, '')
      || ':' || coalesce(claim.error_code, '')
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      300
    ) as claim
  ),
  'completed:instantly-order-fixture-one:',
  'claiming a completed effect replays its external id'
);

select throws_ok(
  $$select private.complete_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002101',
    'instantly-order-fixture-two',
    'dfy_email_account_order'
  )$$,
  '55000',
  'Provider effect is not processing.',
  'a completed effect cannot be completed again'
);

select throws_ok(
  $$select private.fail_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002101',
    'instantly_order_rejected'
  )$$,
  '55000',
  'Provider effect is not processing.',
  'a completed effect cannot be failed'
);

select throws_ok(
  $$select private.mark_provider_effect_ambiguous(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002101',
    'provider_call_deadline_exceeded'
  )$$,
  '55000',
  'Provider effect is not processing.',
  'a completed effect cannot be marked ambiguous'
);

select is(
  private.release_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002101'
  ),
  false,
  'a completed effect is never released'
);

reset role;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.idempotency_records as effect_row
    where effect_row.scope = 'provider_effect:instantly'
      and effect_row.idempotency_key
        = 'v1|order_domain|00000000-0000-4000-8000-000000002101'
      and effect_row.status = 'completed'
      and effect_row.completed_at = pg_catalog.transaction_timestamp()
      and effect_row.response_json = pg_catalog.jsonb_build_object(
        'state', 'completed',
        'externalId', 'instantly-order-fixture-one',
        'resourceType', 'dfy_email_account_order'
      )
      and effect_row.resource_type is null
      and effect_row.resource_id is null
  ),
  1,
  'completion records the state, external id, and resource type in response_json only'
);

set local role provena_worker;

select is(
  (
    select claim.outcome
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002102',
      'v1|order_domain|00000000-0000-4000-8000-000000002102',
      300
    ) as claim
  ),
  'claimed',
  'a second effect is claimed independently'
);

select lives_ok(
  $$select private.fail_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002102',
    'instantly_order_rejected'
  )$$,
  'a held claim fails permanently with an error code'
);

select is(
  (
    select claim.outcome
      || ':' || coalesce(claim.external_id, '')
      || ':' || coalesce(claim.error_code, '')
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002102',
      'v1|order_domain|00000000-0000-4000-8000-000000002102',
      300
    ) as claim
  ),
  'failed_permanently::instantly_order_rejected',
  'claiming a failed effect replays its error code'
);

select throws_ok(
  $$select private.complete_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002102',
    'instantly-order-fixture-two',
    'dfy_email_account_order'
  )$$,
  '55000',
  'Provider effect is not processing.',
  'a failed effect cannot be completed'
);

select is(
  private.release_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002102'
  ),
  false,
  'a failed effect is never released'
);

reset role;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.idempotency_records as effect_row
    where effect_row.scope = 'provider_effect:instantly'
      and effect_row.idempotency_key
        = 'v1|order_domain|00000000-0000-4000-8000-000000002102'
      and effect_row.status = 'failed'
      and effect_row.completed_at = pg_catalog.transaction_timestamp()
      and effect_row.response_json = pg_catalog.jsonb_build_object(
        'state', 'failed',
        'errorCode', 'instantly_order_rejected'
      )
  ),
  1,
  'failure records the state and error code'
);

set local role provena_worker;

select is(
  (
    select claim.outcome
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002103',
      'v1|order_domain|00000000-0000-4000-8000-000000002103',
      300
    ) as claim
  ),
  'claimed',
  'a third effect is claimed'
);

select is(
  private.release_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002103'
  ),
  true,
  'a held claim is released after a definite rejection'
);

select is(
  (
    select claim.outcome
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002103',
      'v1|order_domain|00000000-0000-4000-8000-000000002103',
      300
    ) as claim
  ),
  'claimed',
  'a released effect can be claimed again'
);

select is(
  (
    select claim.outcome
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002103',
      'v1|order_domain|00000000-0000-4000-8000-000000002199',
      300
    ) as claim
  ),
  'fingerprint_conflict',
  'a different fingerprint under a processing key is a conflict'
);

select is(
  (
    select claim.outcome
      || ':' || coalesce(claim.external_id, '')
      || ':' || coalesce(claim.error_code, '')
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002101',
      'v1|order_domain|00000000-0000-4000-8000-000000002199',
      300
    ) as claim
  ),
  'fingerprint_conflict::',
  'a different fingerprint under a completed key is a conflict and replays nothing'
);

select is(
  (
    select claim.outcome
      || ':' || coalesce(claim.external_id, '')
      || ':' || coalesce(claim.error_code, '')
    from private.claim_provider_effect(
      'provider_effect:instantly',
      'v1|order_domain|00000000-0000-4000-8000-000000002102',
      'v1|order_domain|00000000-0000-4000-8000-000000002199',
      300
    ) as claim
  ),
  'fingerprint_conflict::',
  'a different fingerprint under a failed key is a conflict and replays nothing'
);

-- HeyReach's empty success body: the effect is accepted with no resource id.
select claim.outcome as heyreach_first_claim
from private.claim_provider_effect(
  'provider_effect:heyreach',
  'v1|send_message|00000000-0000-4000-8000-000000002104',
  'v1|send_message|00000000-0000-4000-8000-000000002104',
  30
) as claim
\gset

select private.complete_provider_effect(
  'provider_effect:heyreach',
  'v1|send_message|00000000-0000-4000-8000-000000002104',
  null,
  'sequence_message'
) as heyreach_completed
\gset

select is(
  (
    select claim.outcome
      || ':' || coalesce(claim.external_id, '')
      || ':' || coalesce(claim.error_code, '')
    from private.claim_provider_effect(
      'provider_effect:heyreach',
      'v1|send_message|00000000-0000-4000-8000-000000002104',
      'v1|send_message|00000000-0000-4000-8000-000000002104',
      3600
    ) as claim
  ),
  'completed::',
  'an effect completed without an external id replays completed with none'
);

select throws_ok(
  $$select * from private.claim_provider_effect(
    'provider_effect:Instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    300
  )$$,
  '22023',
  'Provider effect claim input is invalid.',
  'a scope outside provider_effect:<provider> is refused'
);

select throws_ok(
  $$select * from private.claim_provider_effect(
    'role.create_draft',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    300
  )$$,
  '22023',
  'Provider effect claim input is invalid.',
  'the Create Role scope cannot be claimed as a provider effect'
);

select throws_ok(
  $$select * from private.claim_provider_effect(
    'provider_effect:instantly',
    'order_domain|00000000-0000-4000-8000-000000002105',
    'order_domain|00000000-0000-4000-8000-000000002105',
    300
  )$$,
  '22023',
  'Provider effect claim input is invalid.',
  'a key without the v1 prefix is refused'
);

select throws_ok(
  $$select * from private.claim_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-0000000021AB',
    'v1|order_domain|00000000-0000-4000-8000-0000000021AB',
    300
  )$$,
  '22023',
  'Provider effect claim input is invalid.',
  'a key whose uuid is not lowercase hex is refused'
);

select throws_ok(
  $$select * from private.claim_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    '   ',
    300
  )$$,
  '22023',
  'Provider effect claim input is invalid.',
  'a blank fingerprint is refused'
);

select throws_ok(
  $$select * from private.claim_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    pg_catalog.repeat('fingerprint-too-long-', 25),
    300
  )$$,
  '22023',
  'Provider effect claim input is invalid.',
  'a fingerprint over 512 characters is refused'
);

select throws_ok(
  $$select * from private.claim_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    29
  )$$,
  '22023',
  'Provider effect claim input is invalid.',
  'a lease under thirty seconds is refused'
);

select throws_ok(
  $$select * from private.claim_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    3601
  )$$,
  '22023',
  'Provider effect claim input is invalid.',
  'a lease over an hour is refused'
);

select throws_ok(
  $$select private.complete_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002103',
    '   ',
    'dfy_email_account_order'
  )$$,
  '22023',
  'Provider effect completion input is invalid.',
  'a blank external id is refused; absence is null'
);

select throws_ok(
  $$select private.complete_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002103',
    'instantly-order-fixture-three',
    'DFY Order'
  )$$,
  '22023',
  'Provider effect completion input is invalid.',
  'a resource type outside the code shape is refused'
);

select throws_ok(
  $$select private.fail_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002103',
    'Order failed for casey.field'
  )$$,
  '22023',
  'Provider effect failure input is invalid.',
  'a free-text error code is refused'
);

select throws_ok(
  $$select private.mark_provider_effect_ambiguous(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002103',
    'Response lost for casey.field'
  )$$,
  '22023',
  'Provider effect ambiguity input is invalid.',
  'a free-text ambiguity reason is refused'
);

select throws_ok(
  $$select private.release_provider_effect(
    'provider_effect:instantly',
    '00000000-0000-4000-8000-000000002101'
  )$$,
  '22023',
  'Provider effect release input is invalid.',
  'a bare uuid is not a provider effect key'
);

select throws_ok(
  $$select private.complete_provider_effect(
    'provider_effect:instantly',
    'v1|order_domain|00000000-0000-4000-8000-000000002105',
    'instantly-order-fixture-five',
    'dfy_email_account_order'
  )$$,
  '55000',
  'Provider effect is not processing.',
  'an effect that was never claimed cannot be completed'
);

reset role;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.idempotency_records as effect_row
    where effect_row.scope = 'role.create_draft'
      and effect_row.idempotency_key = '00000000-0000-4000-8000-000000002101'
      and effect_row.request_hash = 'role-draft-fixture-request-hash'
      and effect_row.status = 'completed'
      and effect_row.resource_type = 'role'
      and effect_row.resource_id = '00000000-0000-4000-8000-000000002111'
      and effect_row.response_json = '{"outcome": "created"}'::jsonb
      and effect_row.started_at
        = pg_catalog.transaction_timestamp() - interval '1 hour'
      and effect_row.expires_at
        = pg_catalog.transaction_timestamp() + interval '29 days'
  ),
  1,
  'the Create Role record under its own scope is untouched'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.idempotency_records as effect_row
    where effect_row.scope like 'provider_effect:%'
      and effect_row.idempotency_key like '%|00000000-0000-4000-8000-%'
  ),
  5,
  'exactly the claimed effects exist and the released one was re-created once'
);

select * from finish();

rollback;
