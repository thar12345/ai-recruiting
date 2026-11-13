begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- 20261102190552 recreated the filtered claim from text that predates
-- 20261030235629, which brought back the single-statement reasoning projection.
-- That statement's snapshot is taken before the inner claim waits on a prompt
-- switch, so it cannot see the committed successor the claim pins and returns
-- a null reasoning effort for a schema 3 prompt.
do $prompt_reasoning$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)'::pg_catalog.regprocedure
  );
  previous_declaration constant text := $declaration$  eligible text[];
begin$declaration$;
  current_declaration constant text := $declaration$  eligible text[];
  claimed_record record;
  selected_reasoning_effort text;
begin$declaration$;
  previous_query constant text := $query$  return query
  select claimed.outcome, claimed.job_id, claimed.company_id,
    claimed.company_brain_id, claimed.ai_run_id,
    claimed.execution_attempt_number, claimed.company_name,
    claimed.company_domain, claimed.prompt_version_id,
    claimed.prompt_template, claimed.provider, claimed.model,
    claimed.output_schema_version, claimed.output_schema_json,
    claimed.schema_hash, claimed.trigger_kind,
    case when claimed.outcome = 'claimed'
      and claimed.trigger_kind in (
        'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch'
      ) then eligible else claimed.requested_sections end,
    claimed.base_version_id, claimed.base_lock_version,
    claimed.lease_expires_at, claimed.existing_version_id,
    claimed.terminal_status, claimed.terminal_error_code,
    (select prompt.reasoning_effort from app.ai_prompt_versions as prompt where prompt.id = claimed.prompt_version_id)
  from private.claim_company_brain_generation_unfiltered(
    p_job_id, p_outbox_event_id, p_claim_token, p_lease_seconds,
    p_inngest_run_id
  ) as claimed;$query$;
  current_query constant text := $query$  select claimed.* into claimed_record
  from private.claim_company_brain_generation_unfiltered(
    p_job_id, p_outbox_event_id, p_claim_token, p_lease_seconds,
    p_inngest_run_id
  ) as claimed;

  -- The claim may wait for a newly inserted prompt. Read its metadata in a
  -- fresh statement so it uses the same committed successor as the claim.
  select prompt.reasoning_effort into selected_reasoning_effort
  from app.ai_prompt_versions as prompt
  where prompt.id = claimed_record.prompt_version_id;

  return query
  select claimed_record.outcome, claimed_record.job_id, claimed_record.company_id,
    claimed_record.company_brain_id, claimed_record.ai_run_id,
    claimed_record.execution_attempt_number, claimed_record.company_name,
    claimed_record.company_domain, claimed_record.prompt_version_id,
    claimed_record.prompt_template, claimed_record.provider, claimed_record.model,
    claimed_record.output_schema_version, claimed_record.output_schema_json,
    claimed_record.schema_hash, claimed_record.trigger_kind,
    case when claimed_record.outcome = 'claimed'
      and claimed_record.trigger_kind in (
        'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch'
      ) then eligible else claimed_record.requested_sections end,
    claimed_record.base_version_id, claimed_record.base_lock_version,
    claimed_record.lease_expires_at, claimed_record.existing_version_id,
    claimed_record.terminal_status, claimed_record.terminal_error_code,
    selected_reasoning_effort;$query$;
begin
  if definition is null
    or pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, previous_declaration, '')
    ) <> pg_catalog.length(previous_declaration)
    or pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, previous_query, '')
    ) <> pg_catalog.length(previous_query) then
    raise exception using errcode = '55000',
      message = 'Company Brain reasoning projection does not match the reviewed predecessor.';
  end if;
  execute pg_catalog.replace(
    pg_catalog.replace(definition, previous_declaration, current_declaration),
    previous_query, current_query
  );
end
$prompt_reasoning$;

do $check$
declare
  definition text := pg_catalog.pg_get_functiondef(
    'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)'::pg_catalog.regprocedure
  );
begin
  if pg_catalog.strpos(definition, 'into selected_reasoning_effort') = 0
    or pg_catalog.strpos(definition, '(select prompt.reasoning_effort') <> 0
    or not exists (
      select 1 from pg_catalog.pg_proc as proc
      where proc.oid = 'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)'::pg_catalog.regprocedure
        and proc.proowner = 'provena_migrator'::pg_catalog.regrole
        and proc.prosecdef
        and proc.proconfig = array['search_path=""']::text[]
    )
    or not pg_catalog.has_function_privilege('provena_worker',
      'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)', 'EXECUTE')
    or pg_catalog.has_function_privilege('provena_web',
      'private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)', 'EXECUTE') then
    raise exception using errcode = '55000',
      message = 'Company Brain claim reasoning settlement did not apply.';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261113220401', '20261101021046', null);

reset search_path;
reset role;
commit;
