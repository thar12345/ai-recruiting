-- A5-05 protected Role activation and exact Crust sourcing request intent.
-- Synthetic identifiers only; this test neither admits nor calls a provider.
begin;

select no_plan();

grant provena_web to postgres with inherit false, set true;

set local role provena_migrator;

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260908180000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'A5-05 is additive and preserves the current runtime floor'
);

select ok(
  pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'
        ::pg_catalog.regprocedure
    ),
    $expected$when 'crust-person-search-2025-11-01.strategy-filters-v1' then 1$expected$
  ) > 0
  and pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.complete_strategy_generation(uuid,uuid,uuid,jsonb,text,text,integer,integer,text,text)'
        ::pg_catalog.regprocedure
    ),
    $corrupt$when private.strategy_prompt_mapping_contract_id(
      detail_record.prompt_version_id
    ) then 1$corrupt$
  ) = 0,
  'Strategy generation dispatches exact V1 and V2 prompts to their validators'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_class relation
    join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relname = 'sourcing_run_jobs'
      and relation.relkind = 'r'
      and relation.relrowsecurity
  ),
  'the immutable sourcing request pin table exists with RLS enabled'
);

select ok(
  pg_catalog.has_table_privilege(
    'provena_backup', 'app.sourcing_run_jobs', 'SELECT'
  )
  and not pg_catalog.has_table_privilege(
    'provena_backup', 'app.sourcing_run_jobs', 'INSERT,UPDATE,DELETE'
  )
  and not exists (
    select 1
    from pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker'
    ]) caller(role_name)
    where pg_catalog.has_table_privilege(
      caller.role_name, 'app.sourcing_run_jobs',
      'SELECT,INSERT,UPDATE,DELETE'
    )
  ),
  'runtime roles cannot read or mutate pins and backup remains read-only'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_policies
    where schemaname = 'app'
      and tablename = 'sourcing_run_jobs'
      and roles = array['provena_backup']::name[]
      and cmd = 'SELECT'
  ),
  1,
  'the pin table exposes one backup-only select policy'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid = 'app.sourcing_run_jobs'::regclass
      and constraint_row.contype = 'f'
  ),
  -- PRO-210 adds the pinned route policy to the lineage.
  12,
  'pins retain exact run, job, outbox, approval, Strategy, Brain and route policy lineage'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid = 'app.strategy_approvals'::regclass
      and constraint_row.conname = 'strategy_approvals_a5_identity_key'
      and constraint_row.contype = 'u'
  )
  and exists (
    select 1
    from pg_catalog.pg_constraint constraint_row
    where constraint_row.conrelid = 'app.sourcing_run_jobs'::regclass
      and constraint_row.conname = 'sourcing_run_jobs_strategy_approval_fkey'
      and constraint_row.contype = 'f'
  ),
  'one composite foreign key binds the exact approval identity and checksum'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.unnest(array[
      'private.load_sourcing_run_preparation(uuid,uuid,uuid)',
      'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,uuid)',
      'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
      'private.load_sourcing_run_summary(uuid,uuid,uuid)'
    ]) signature(value)
    join pg_catalog.pg_proc function_row
      on function_row.oid = signature.value::pg_catalog.regprocedure
    where function_row.proowner = 'provena_migrator'::pg_catalog.regrole
      and function_row.prosecdef
      and function_row.proconfig = array['search_path=""']::text[]
      and pg_catalog.has_function_privilege(
        'provena_web', signature.value, 'EXECUTE'
      )
  ),
  4,
  'the four Member doors are migrator-owned, hardened and web-executable'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.load_sourcing_run_preparation(uuid,uuid,uuid)',
      'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,uuid)',
      'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)',
      'private.load_sourcing_run_summary(uuid,uuid,uuid)'
    ]) signature(value)
    cross join pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_worker','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(
      caller.role_name, signature.value, 'EXECUTE'
    )
  ),
  'no other runtime or platform role can invoke the Member doors'
);

select ok(
  not exists (
    select 1
    from pg_catalog.unnest(array[
      'private.sourcing_strategy_snapshot(uuid,boolean)',
      'private.sourcing_exclusion_urls(uuid,uuid,timestamp with time zone)',
      'private.sourcing_request_v1_is_valid(jsonb)',
      'private.sourcing_indexed_checks_v1_is_valid(jsonb)',
      'private.sourcing_search_admission_proof_v2_is_valid(jsonb,jsonb,timestamp with time zone)',
      'private.sourcing_feedback_readiness(uuid,uuid)'
    ]) signature(value)
    cross join pg_catalog.unnest(array[
      'public','anon','authenticated','service_role','authenticator',
      'supabase_auth_admin','provena_web','provena_worker','provena_backup'
    ]) caller(role_name)
    where pg_catalog.has_function_privilege(
      caller.role_name, signature.value, 'EXECUTE'
    )
  ),
  'snapshot, exclusion, proof and validation helpers remain ungranted'
);

select ok(
  private.sourcing_request_v1_is_valid(
    '{
      "fields":[
        "crustdata_person_id","basic_profile.name",
        "basic_profile.headline","basic_profile.current_title",
        "basic_profile.location",
        "professional_network.profile_picture_permalink",
        "social_handles.professional_network_identifier.profile_url",
        "experience.employment_details.current",
        "experience.employment_details.past","education.schools"
      ],
      "filters":{"op":"and","conditions":[]},
      "limit":100,
      "sorts":[{"field":"crustdata_person_id","order":"asc"}]
    }'::jsonb
  )
  and not private.sourcing_request_v1_is_valid(
    '{
      "fields":["crustdata_person_id"],
      "filters":{},"limit":100,
      "sorts":[{"field":"crustdata_person_id","order":"asc"}]
    }'::jsonb
  ),
  'the stored wire request admits only the exact reviewed projection'
);

select ok(
  private.sourcing_indexed_checks_v1_is_valid('[]'::jsonb)
  and private.sourcing_indexed_checks_v1_is_valid(
    '[{
      "field":"current_title","filterId":"title",
      "requestedValue":"Engineer","status":"exact","suggestions":[]
    }]'::jsonb
  )
  and not private.sourcing_indexed_checks_v1_is_valid(
    '[{
      "field":"current_title","filterId":"title",
      "requestedValue":"Engineer","status":"suggested","suggestions":[]
    }]'::jsonb
  ),
  'only exact indexed-value checks cross the request boundary'
);

select ok(
  (
    select pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(function_row.oid),
      'pg_catalog.pg_timezone_names'
    ) > 0
      and pg_catalog.strpos(
        pg_catalog.pg_get_functiondef(function_row.oid),
        'time_zone=p_reviewed_time_zone'
      ) > 0
      and pg_catalog.strpos(
        pg_catalog.pg_get_functiondef(function_row.oid),
        'sourcing_strategy_snapshot(p_role_id,false)'
      ) > 0
    from pg_catalog.pg_proc function_row
    where function_row.oid =
      'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,uuid)'::regprocedure
  ),
  'activation validates and persists the reviewed IANA zone under exact pins'
);

select ok(
  (
    select pg_catalog.strpos(definition, 'from app.role_brains brain_row')
        < pg_catalog.strpos(definition, 'insert into app.idempotency_records')
      and pg_catalog.strpos(definition, 'from app.company_brains brain_row')
        < pg_catalog.strpos(definition, 'insert into app.idempotency_records')
      and pg_catalog.strpos(definition, 'from app.strategies strategy_row')
        < pg_catalog.strpos(definition, 'insert into app.idempotency_records')
      and pg_catalog.strpos(definition, $needle$'outcome','replayed'$needle$)
        < pg_catalog.strpos(definition, $needle$'outcome','already_active'$needle$)
    from (
      select pg_catalog.lower(pg_catalog.pg_get_functiondef(
        'private.activate_role_for_sourcing(uuid,uuid,uuid,bigint,text,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,uuid)'::regprocedure
      )) as definition
    ) source
  ),
  'activation locks its Brain and Strategy operands before idempotency while preserving replay'
);

select ok(
  (
    select pg_catalog.strpos(definition, 'for update') > 0
      and pg_catalog.strpos(
        definition, 'sourcing_strategy_snapshot(p_role_id,true)'
      ) > 0
      and pg_catalog.strpos(
        definition, 'current_context is distinct from p_capability_context'
      ) > 0
      and pg_catalog.strpos(
        definition, $needle$connection_row.provider='crust'$needle$
      ) > 0
      and pg_catalog.strpos(
        definition, 'request_exclusions is distinct from current_exclusions'
      ) > 0
      and pg_catalog.strpos(
        definition, $needle$'outcome','already_active'$needle$
      ) > 0
    from (
      select pg_catalog.lower(pg_catalog.pg_get_functiondef(
        'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)'::regprocedure
      )) as definition
    ) source
  ),
  'start locks and revalidates lifecycle, exact pins, capability and exclusions'
);

select ok(
  (
    select pg_catalog.strpos(definition, 'from app.role_brains brain_row')
        < pg_catalog.strpos(definition, 'from app.company_brains brain_row')
      and pg_catalog.strpos(definition, 'from app.company_brains brain_row')
        < pg_catalog.strpos(definition, 'from app.strategies strategy_row')
      and pg_catalog.strpos(definition, 'from app.strategies strategy_row')
        < pg_catalog.strpos(definition, 'from app.feedback_events feedback_row')
      and pg_catalog.strpos(definition, 'from app.feedback_events feedback_row')
        < pg_catalog.strpos(
          definition, 'from app.strategy_feedback_reviews review_row'
        )
      and pg_catalog.strpos(
        definition, 'from app.strategy_feedback_reviews review_row'
      ) < pg_catalog.strpos(definition, 'from app.provider_connections connection_row')
      and pg_catalog.strpos(definition, 'from app.provider_connections connection_row')
        < pg_catalog.strpos(definition, 'from app.sourcing_runs run_row')
      and pg_catalog.strpos(definition, 'from app.sourcing_runs run_row')
        < pg_catalog.strpos(definition, 'insert into app.idempotency_records')
      and pg_catalog.strpos(definition, $needle$'outcome','replayed'$needle$)
        < pg_catalog.strpos(definition, 'sourcing_strategy_snapshot(p_role_id,true)')
      and pg_catalog.strpos(definition, $needle$'outcome','replayed'$needle$)
        < pg_catalog.strpos(definition, $needle$'outcome','already_active'$needle$)
    from (
      select pg_catalog.lower(pg_catalog.pg_get_functiondef(
        'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)'::regprocedure
      )) as definition
    ) source
  ),
  'start locks ordered Strategy, feedback, capability, and Run operands before idempotency and fresh gates'
);

select ok(
  (
    select pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(function_row.oid),
      $needle$'recordId',created_run_id$needle$
    ) > 0
      and pg_catalog.strpos(
        pg_catalog.pg_get_functiondef(function_row.oid),
        $needle$'companyId',company_record.id$needle$
      ) > 0
    from pg_catalog.pg_proc function_row
    where function_row.oid =
      'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)'::regprocedure
  ),
  'the event record identity is the Run and its payload remains identifiers-only'
);

select ok(
  (
    select pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(function_row.oid),
      $needle$'apiVersion','2025-11-01','fields',p_request_json -> 'fields'$needle$
    ) > 0
      and pg_catalog.strpos(
        pg_catalog.pg_get_functiondef(function_row.oid),
        $needle$'schemaVersion',1,$needle$
      ) > 0
      and pg_catalog.strpos(
        pg_catalog.pg_get_functiondef(function_row.oid),
        $needle$'excludedLinkedInProfileUrls',current_exclusions$needle$
      ) > 0
    from pg_catalog.pg_proc function_row
    where function_row.oid =
      'private.request_sourcing_run(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,uuid,uuid,uuid,uuid,integer,integer,text,uuid,integer,date,jsonb,text,text,text,text,integer,integer,jsonb,text,jsonb,jsonb,text,text,bigint,bigint,integer,integer,integer,uuid,uuid)'::regprocedure
  ),
  'start recomputes projection and exclusion hashes over the public envelopes'
);

select ok(
  (
    select pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(function_row.oid),
      $needle$prompt_row.activated_at is not null and prompt_row.retired_at is null$needle$
    ) > 0
      and pg_catalog.strpos(
        pg_catalog.pg_get_functiondef(function_row.oid),
        $needle$'outcome','unavailable'$needle$
      ) > 0
    from pg_catalog.pg_proc function_row
    where function_row.oid =
      'private.load_sourcing_run_preparation(uuid,uuid,uuid)'::regprocedure
  ),
  'preparation withholds the scoring reservation without an active reviewed prompt'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.sourcing_run_jobs'::regclass
      and trigger_row.tgname = 'sourcing_run_jobs_immutable'
      and not trigger_row.tgisinternal
  )
  and exists (
    select 1 from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.sourcing_runs'::regclass
      and trigger_row.tgname = 'sourcing_runs_protect_inputs'
      and not trigger_row.tgisinternal
  )
  and exists (
    select 1 from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.outbox_events'::regclass
      and trigger_row.tgname = 'outbox_events_protect_sourcing_identity'
      and not trigger_row.tgisinternal
  ),
  'Run inputs, exact pins and IDs-only outbox identity are immutable'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.sourcing_runs'::regclass
      and trigger_row.tgname = 'sourcing_runs_require_job'
      and trigger_row.tgdeferrable
      and trigger_row.tginitdeferred
  )
  and exists (
    select 1
    from pg_catalog.pg_trigger trigger_row
    where trigger_row.tgrelid = 'app.idempotency_records'::regclass
      and trigger_row.tgname = 'idempotency_records_sourcing_terminal'
      and trigger_row.tgdeferrable
      and trigger_row.tginitdeferred
  )
  and
  pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(
      'private.validate_sourcing_idempotency_terminal()'::regprocedure
    ),
    $needle$where current_record.id=new.id and current_record.status='processing'$needle$
  ) > 0,
  'deferred aggregate and current-row terminal-idempotency checks close partial commits'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_indexes
    where schemaname = 'app'
      and tablename = 'sourcing_runs'
      and indexname = 'sourcing_runs_one_active_crust_idx'
      and indexdef like '%crust_search%'
      and indexdef like '%partially_completed%'
  ),
  'the baseline still permits at most one active Crust Run per Role'
);

set local role provena_web;

select is(
  private.load_sourcing_run_preparation(
    '54000000-0000-4000-8000-000000000001',
    '54000000-0000-4000-8000-000000000002',
    '54000000-0000-4000-8000-000000000003'
  ) ->> 'outcome',
  'forbidden',
  'preparation requires an exact active Member/auth pair'
);

select is(
  private.load_sourcing_run_summary(
    '54000000-0000-4000-8000-000000000001',
    '54000000-0000-4000-8000-000000000002',
    '54000000-0000-4000-8000-000000000003'
  ) ->> 'outcome',
  'forbidden',
  'summary requires an exact active Member/auth pair'
);

select is(
  private.activate_role_for_sourcing(
    null, null, null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null, null
  ) ->> 'outcome',
  'invalid_input',
  'activation rejects malformed input before reading or writing state'
);

select is(
  private.request_sourcing_run(
    null, null, null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null, null
  ) ->> 'outcome',
  'invalid_input',
  'start rejects malformed input before claiming idempotency or writing intent'
);

set local role provena_migrator;

select is(
  (
    select pg_catalog.count(*)::integer
    from app.sourcing_runs run_row
    where run_row.source = 'crust_search'
  ),
  0,
  'fail-closed calls append no Crust Run'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from app.outbox_events event_row
    where event_row.event_type = 'provena/sourcing-run.execute.requested.v1'
  ),
  0,
  'fail-closed calls append no sourcing outbox intent'
);

select ok((select pg_catalog.strpos(definition,
  $gate$if prior_run.status not in ('completed','failed','cancelled') then$gate$)>0
  and pg_catalog.strpos(definition,$review$where review_row.id=p_strategy_feedback_review_id$review$)>0
  from (select pg_catalog.pg_get_functiondef(procedure_row.oid) definition
    from pg_catalog.pg_proc procedure_row
    join pg_catalog.pg_namespace namespace_row on namespace_row.oid=procedure_row.pronamespace
    where namespace_row.nspname='private' and procedure_row.proname='request_sourcing_run') source),
  'command admission treats reviewed terminal runs as terminal and retains the exact review gate');

select * from finish();
rollback;
