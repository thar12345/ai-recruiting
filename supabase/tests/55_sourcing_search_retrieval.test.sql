-- A5-06 provider-paid Search admission, normalized receipt, and chunk ingestion.
-- Structural and pure-contract checks only; no provider call is made here.
begin;

select no_plan();

grant provena_web to postgres with inherit false, set true;
grant provena_worker to postgres with inherit false, set true;

set local role provena_migrator;

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision='20260908230655'
      and minimum_runtime_revision='20260908022000'
  ),
  'A5-06 is additive and preserves the current runtime floor'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace namespace
      on namespace.oid=relation.relnamespace
    where namespace.nspname='app'
      and relation.relname in (
        'sourcing_search_receipts','sourcing_search_receipt_rows',
        'sourcing_search_quarantines','sourcing_search_profile_references',
        'sourcing_search_replacement_authorizations',
        'sourcing_search_settlements'
      )
      and relation.relkind='r' and relation.relrowsecurity
  ),
  6,
  'all six restricted Search evidence tables exist with RLS enabled'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'sourcing_search_receipts','sourcing_search_receipt_rows',
      'sourcing_search_quarantines','sourcing_search_profile_references',
      'sourcing_search_replacement_authorizations',
      'sourcing_search_settlements'
    ]) table_name
    cross join pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker'
    ]) caller(role_name)
    where pg_catalog.has_table_privilege(
      caller.role_name,'app.'||table_name,'SELECT,INSERT,UPDATE,DELETE'
    )
  ),
  'runtime and platform roles have no direct Search evidence table access'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'sourcing_search_receipts','sourcing_search_receipt_rows',
      'sourcing_search_quarantines','sourcing_search_profile_references',
      'sourcing_search_replacement_authorizations',
      'sourcing_search_settlements'
    ]) table_name
    where not pg_catalog.has_table_privilege(
        'provena_backup','app.'||table_name,'SELECT'
      )
      or pg_catalog.has_table_privilege(
        'provena_backup','app.'||table_name,'INSERT,UPDATE,DELETE'
      )
  ),
  'backup can read every retained Search evidence table and cannot mutate it'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_policies
    where schemaname='app'
      and tablename in (
        'sourcing_search_receipts','sourcing_search_receipt_rows',
        'sourcing_search_quarantines','sourcing_search_profile_references',
        'sourcing_search_replacement_authorizations',
        'sourcing_search_settlements'
      )
      and roles=array['provena_backup']::name[] and cmd='SELECT'
  ),
  6,
  'each Search evidence table has exactly one backup-only select policy'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.register_sourcing_run_workflow_v2(uuid,uuid,uuid,uuid,text,uuid)',
      'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)',
      'private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,uuid,uuid,uuid)',
      'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb)',
      'private.load_sourcing_search_receipt(uuid,bigint,integer,uuid)',
      'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)'
    ]) signature(value)
    join pg_catalog.pg_proc function_row
      on function_row.oid=signature.value::pg_catalog.regprocedure
    where function_row.proowner='provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig=array['search_path=""']::text[]
      and pg_catalog.has_function_privilege(
        'provena_worker',signature.value,'EXECUTE'
      )
  ),
  6,
  'the six worker doors are migrator-owned, hardened and worker-executable'
);

select ok(
  (
    select function_row.proowner='provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig=array['search_path=""']::text[]
      and pg_catalog.has_function_privilege(
        'provena_web',function_row.oid,'EXECUTE'
      )
    from pg_catalog.pg_proc function_row
    where function_row.oid=
      'private.retry_sourcing_run_missing(uuid,uuid,uuid,uuid,bigint,bigint,text,text,text,uuid,uuid)'
        ::pg_catalog.regprocedure
  ),
  'the aggregate Member Retry-missing door is hardened and web-executable'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.register_sourcing_run_workflow_v2(uuid,uuid,uuid,uuid,text,uuid)',
      'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)',
      'private.mark_sourcing_search_attempt_calling(uuid,uuid,uuid,bigint,uuid,uuid,uuid)',
      'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb)',
      'private.load_sourcing_search_receipt(uuid,bigint,integer,uuid)',
      'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)'
    ]) signature(value)
    cross join pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(
      caller.role_name,signature.value,'EXECUTE'
    )
  ),
  'no non-worker role can invoke Search workflow doors'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.sourcing_search_contains_contact_data(jsonb)',
      'private.sourcing_search_profile_record_valid(jsonb)',
      'private.sourcing_search_failure_code_valid(text)',
      'private.sourcing_search_settlement_valid(jsonb)',
      'private.protect_sourcing_search_history()'
    ]) signature(value)
    cross join pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(
      caller.role_name,signature.value,'EXECUTE'
    )
  ),
  'Search validation and retention helpers remain ungranted'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid in (
      'app.sourcing_search_receipts'::regclass,
      'app.sourcing_search_receipt_rows'::regclass,
      'app.sourcing_search_quarantines'::regclass,
      'app.sourcing_search_replacement_authorizations'::regclass,
      'app.sourcing_search_settlements'::regclass
    )
      and constraint_row.contype='c'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%generation >= 1%'
  ),
  5,
  'every generation-scoped Search table rejects generation zero'
);

select ok(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      like '%authorized_search_credit_ceiling_milli >= initial_search_credit_ceiling_milli%'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%initial_search_credit_ceiling_milli * 2%'
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid='app.sourcing_run_jobs'::regclass
      and constraint_row.conname='sourcing_run_jobs_bounds_check'
  )
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.protect_sourcing_run_job()'::pg_catalog.regprocedure
    ),
    'new.authorized_search_credit_ceiling_milli'
  )>0,
  'the immutable Run pin permits only the server-priced one-time ceiling increment'
);

select ok(
  (
    select pg_catalog.pg_get_constraintdef(constraint_row.oid)
      not like '%execution_attempt_count = 0%'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%execution_attempt_count >= 0%'
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%execution_attempt_count <= 8%'
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid='app.job_runs'::regclass
      and constraint_row.conname='job_runs_sourcing_run_shape_check'
  ),
  'the Sourcing job shape admits fenced execution counter increments'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid=
      'app.sourcing_search_replacement_authorizations'::regclass
      and constraint_row.conname=
        'sourcing_search_replacement_authorizations_run_key'
      and constraint_row.contype='u'
  )
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)'
        ::pg_catalog.regprocedure
    ),
    'attempt_number_value>2'
  )>0,
  'one authorization and at most two total attempts are enforced'
);

select ok(
  pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)'
        ::pg_catalog.regprocedure
    ),
    'p_maximum_rows not between 1 and 50'
  )>0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)'
        ::pg_catalog.regprocedure
    ),
    'limit p_maximum_rows for update'
  )>0,
  'receipt ingestion is durably checkpointed in chunks of at most fifty'
);

select ok(
  private.sourcing_search_contains_contact_data(
    '{"snapshot":{"email":"private@example.invalid"}}'::jsonb
  )
  and not private.sourcing_search_contains_contact_data(
    '{"snapshot":{"headline":"Engineer"}}'::jsonb
  ),
  'normalized persistence rejects contact-shaped keys recursively'
);

select ok(
  private.sourcing_search_failure_code_valid('provider_timeout')
  and private.sourcing_search_failure_code_valid('provider_not_configured')
  and not private.sourcing_search_failure_code_valid('raw_provider_error'),
  'settlement admits only closed provider failure codes'
);

select ok(
  not private.sourcing_search_settlement_valid(
    '{
      "outcome":"accepted","dispatched":true,
      "metadata":{"creditsUsedMilli":0,"privateRequestId":null,
        "rateRemaining":null,"retryAfterMs":null},
      "value":{"schemaVersion":1,"apiVersion":"2025-11-01",
        "observedAt":"2026-09-08T23:00:00.000Z",
        "responseChecksum":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "responseBytes":100,"totalCount":1,"nextCursor":null,
        "cursorState":"provider_exhausted","returnedCount":1,
        "profiles":[],"quarantines":[]}
    }'::jsonb
  ),
  'settlement refuses a receipt whose declared cardinality is not fully covered'
);

select ok(
  (
    select pg_catalog.strpos(definition,'where endpoint=''search'' and permit_id=p_permit_id')>0
      and pg_catalog.strpos(definition,'and attempt_id=p_attempt_id')>0
      and pg_catalog.strpos(definition,'and claim_token=p_claim_token')>0
    from (
      select pg_catalog.lower(pg_catalog.pg_get_functiondef(
        'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb)'
          ::pg_catalog.regprocedure
      )) definition
    ) source
  ),
  'settlement can release only its exact attempt, generation, claim and permit fence'
);

select ok(
  (
    select pg_catalog.strpos(definition,'set failure_code=error_value')>0
      and pg_catalog.strpos(definition,'set status=''running''')>0
      and pg_catalog.strpos(definition,'failure_code=null')>0
    from (
      select pg_catalog.lower(
        pg_catalog.pg_get_functiondef(
          'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb)'
            ::pg_catalog.regprocedure
        )||pg_catalog.pg_get_functiondef(
          'private.reserve_sourcing_search_attempt(uuid,bigint,integer,uuid)'
            ::pg_catalog.regprocedure
        )
      ) definition
    ) source
  ),
  'closed failures remain truthful on the Run and a paid retry clears that state'
);

select ok(
  (
    select pg_catalog.strpos(definition,'photo_url_value')>0
      and pg_catalog.strpos(definition,'''search''')>0
      and pg_catalog.strpos(
        definition,'photo_url,evidence_scope,profile_json'
      )>0
      and pg_catalog.strpos(
        definition,'photo_url=coalesce(photo_url_value,person_row.photo_url)'
      )>0
    from (
      select pg_catalog.lower(pg_catalog.pg_get_functiondef(
        'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)'
          ::pg_catalog.regprocedure
      )) definition
    ) source
  ),
  'ingestion preserves safe photo evidence in snapshot and Person projections'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid in (
      'app.sourcing_search_profile_references'::regclass,
      'app.sourcing_search_quarantines'::regclass,
      'app.sourcing_search_replacement_authorizations'::regclass,
      'app.sourcing_search_settlements'::regclass
    )
      and trigger_row.tgname like 'sourcing_search_%_immutable'
      and not trigger_row.tgisinternal
  ),
  4,
  'immutable Search evidence has exactly one retention trigger per table'
);

select ok(
  (
    select index_row.indisunique
      and pg_catalog.pg_get_expr(
        index_row.indpred,index_row.indrelid
      )='selected_for_ingestion'
    from pg_catalog.pg_index index_row
    where index_row.indexrelid=
      'app.sourcing_search_receipts_selected_run_generation_key'::regclass
  ),
  'only one selected receipt may drive ingestion for a Run generation'
);

select ok(
  (
    select pg_catalog.strpos(definition,'work_is_current')>0
      and pg_catalog.strpos(definition,'receipt_is_selected')>0
      and pg_catalog.strpos(
        definition,'''superseded'''
      )>0
      and pg_catalog.strpos(
        definition,'newer_attempt.attempt_number'
      )>0
    from (
      select pg_catalog.lower(pg_catalog.pg_get_functiondef(
        'private.settle_sourcing_search_attempt(uuid,uuid,uuid,bigint,integer,uuid,uuid,uuid,jsonb)'
          ::pg_catalog.regprocedure
      )) definition
    ) source
  ),
  'a late response is retained but cannot supersede newer selected work'
);

select ok(
  (
    select pg_catalog.strpos(definition,'selected_for_ingestion')>0
    from (
      select pg_catalog.lower(
        pg_catalog.pg_get_functiondef(
          'private.load_sourcing_search_receipt(uuid,bigint,integer,uuid)'
            ::pg_catalog.regprocedure
        )||pg_catalog.pg_get_functiondef(
          'private.ingest_sourcing_search_receipt_chunk(uuid,bigint,integer,integer,uuid)'
            ::pg_catalog.regprocedure
        )
      ) definition
    ) source
  ),
  'receipt reload and chunk ingestion read only the selected receipt'
);

select * from finish();
rollback;
