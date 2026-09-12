-- PRO-185: a scoring input that still cannot fit its request bounds ends with
-- its own closed outcome instead of reading as missing configuration. The
-- adapter's pre-dispatch size refusal settles a claimed attempt as
-- input_too_large, and exact pending work whose bounded input cannot be built
-- within the limit fails before any claim, attempt or AI run. Nothing here
-- calls a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260912163000','20260908022000',null);

alter table app.sourcing_evaluation_attempts
  drop constraint sourcing_evaluation_attempts_outcome_check,
  add constraint sourcing_evaluation_attempts_outcome_check check(
    outcome is null or outcome in (
      'succeeded','configuration_unavailable','insufficient_credit',
      'refusal','timeout','unknown','invalid_schema','invalid_evidence',
      'lifecycle_stopped','suppressed','retries_exhausted','input_too_large'
    )
  );

do $patch$
declare
  definition text;
  newline constant text:=pg_catalog.chr(10);
  marker text;
  replacement text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.settle_sourcing_candidate_evaluation_a508(uuid,uuid,text,jsonb,text,jsonb,text,text)'::regprocedure
  );
  marker:=
    '      ''lifecycle_stopped'',''suppressed'',''retries_exhausted'''||newline||
    '    ) or (p_error_code is not null';
  replacement:=
    '      ''lifecycle_stopped'',''suppressed'',''retries_exhausted'','||newline||
    '      ''input_too_large'''||newline||
    '    ) or (p_error_code is not null';
  if (pg_catalog.length(definition)
      -pg_catalog.length(pg_catalog.replace(definition,marker,'')))
    <>pg_catalog.length(marker) then
    raise exception 'PRO-185 settlement outcome marker mismatch';
  end if;
  execute pg_catalog.replace(definition,marker,replacement);
end
$patch$;

create function private.fail_sourcing_candidate_evaluation_input_too_large(
  p_work_item_id uuid,
  p_expected_generation bigint,
  p_expected_delivery_ordinal bigint,
  p_correlation_id uuid
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  admission jsonb;
  now_value timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_work_item_id is null or p_expected_generation is null
    or p_correlation_id is null or p_expected_delivery_ordinal is null
    or p_expected_delivery_ordinal not between 0 and 9007199254740991 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  -- The delivery-aware admission takes the canonical lock order (Company,
  -- Role, Run, Person/safety subjects, then work) and proves the exact
  -- generation, delivery ordinal, correlation and a pending work status.
  admission:=private.load_sourcing_evaluation_work_admission(
    p_work_item_id,p_expected_generation,p_expected_delivery_ordinal,
    p_correlation_id
  );
  if admission->>'outcome'<>'ready' then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,
      'outcome',case when admission->>'outcome' in (
          'inactive','not_found','stale','suppressed'
        ) then admission->>'outcome' else 'stale' end
    );
  end if;
  -- An attempt of this generation belongs to the claim path, which settles it.
  if exists(
    select 1 from app.sourcing_evaluation_attempts attempt_row
    where attempt_row.work_item_id=p_work_item_id
      and attempt_row.work_generation=p_expected_generation
  ) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  update app.sourcing_evaluation_work_items work_row set
    status='failed',failure_code='input_too_large',completed_at=now_value,
    recovery_at=null,updated_at=now_value,
    lock_version=work_row.lock_version+1
  where work_row.id=p_work_item_id
    and work_row.work_generation=p_expected_generation
    and work_row.status in ('awaiting_prompt','pending');
  if not found then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','failed','workItemId',p_work_item_id
  );
end
$function$;

comment on function private.fail_sourcing_candidate_evaluation_input_too_large(
  uuid,bigint,bigint,uuid
) is
  'Worker-only: fails exact pending Candidate-scoring work as input_too_large when its bounded input cannot fit the request limit. Creates no attempt or AI run.';

revoke all on function private.fail_sourcing_candidate_evaluation_input_too_large(
  uuid,bigint,bigint,uuid
) from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant execute on function private.fail_sourcing_candidate_evaluation_input_too_large(
  uuid,bigint,bigint,uuid
) to provena_worker;

reset search_path;
reset role;
commit;
