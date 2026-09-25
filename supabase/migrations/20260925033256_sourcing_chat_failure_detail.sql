begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- Sourcing chat failure diagnostics
-- ---------------------------------------------------------------------------

-- A sourcing chat turn can fail terminally as `sourcing_chat_output_invalid`
-- from several distinct checks (an unparseable envelope, a schema violation,
-- an ungrounded company id, a compile failure, and more) and, until now,
-- nothing recorded which one. `private.fail_sourcing_chat_turn` gains two
-- trailing optional parameters: a bounded, content-free `p_error_detail`
-- naming the exact reason (written to the existing `app.ai_runs.error_detail`
-- column, already documented as redacted/content-free), and `p_output_json`,
-- the model's rejected structured envelope (reply/assumptions/spec) when one
-- was parsed before the failure -- the same column shape a succeeded turn's
-- `complete_sourcing_chat_turn` already writes to `output_json`, never a tool
-- result. Both default to null so `respond-sourcing-chat-v1`'s existing
-- five-argument call keeps working unmodified. The function is dropped and
-- recreated (its argument list grows) so no ambiguous overload of the old
-- five-argument signature survives.

drop function private.fail_sourcing_chat_turn(uuid, uuid, uuid, text, boolean);

create function private.fail_sourcing_chat_turn(
  p_job_id uuid,
  p_ai_run_id uuid,
  p_claim_token uuid,
  p_error_code text,
  p_retryable boolean,
  p_error_detail text default null,
  p_output_json jsonb default null
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  turn_record app.sourcing_chat_turns%rowtype;
  ai_record app.ai_runs%rowtype;
begin
  if p_job_id is null or p_ai_run_id is null or p_retryable is null
    or p_error_code not in (
      'configuration_unavailable',
      'provider_authentication_failed',
      'provider_credits_exhausted',
      'provider_permission_denied',
      'provider_rate_limited',
      'provider_refused',
      'provider_timeout',
      'provider_unavailable',
      'provider_unknown_failure',
      'sourcing_chat_output_invalid'
    )
    or (p_error_detail is not null and pg_catalog.length(p_error_detail) > 2000)
    or (p_output_json is not null and (
      pg_catalog.jsonb_typeof(p_output_json) <> 'object'
      or pg_catalog.octet_length(
        pg_catalog.convert_to(p_output_json::text, 'UTF8')
      ) > 20000
    )) then
    raise exception using errcode = '22023',
      message = 'Sourcing chat turn failure input is invalid.';
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
  for update;

  if p_claim_token is null or job_record.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  if job_record.claim_token is distinct from p_claim_token then
    return query select 'stale'::text;
    return;
  end if;

  if job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return query select 'recoverable'::text;
    return;
  end if;

  select turn_row.* into turn_record
  from app.sourcing_chat_turns as turn_row
  where turn_row.job_run_id = job_record.id
  for update;

  select ai_row.* into ai_record
  from app.ai_runs as ai_row
  where ai_row.id = p_ai_run_id
    and ai_row.id = turn_record.ai_run_id
  for update;

  if job_record.status in ('succeeded', 'failed', 'dead_lettered', 'cancelled')
    or turn_record.status in ('succeeded', 'failed', 'dead_lettered') then
    return query select 'replayed'::text;
    return;
  end if;

  if turn_record.id is null or ai_record.id is null
    or job_record.status <> 'processing'::app.work_status
    or turn_record.status <> 'processing'
    or ai_record.status <> 'processing'::app.work_status then
    return query select 'not_found'::text;
    return;
  end if;

  update app.job_runs as job_row
  set status = case
      when p_retryable then 'pending'::app.work_status
      else 'failed'::app.work_status
    end,
    completed_at = case
      when p_retryable then null else pg_catalog.transaction_timestamp()
    end,
    heartbeat_at = pg_catalog.transaction_timestamp(),
    error_code = p_error_code,
    claim_token = null,
    lease_expires_at = null
  where job_row.id = job_record.id;

  update app.ai_runs as ai_row
  set status = case
      when p_retryable then 'pending'::app.work_status
      else 'failed'::app.work_status
    end,
    completed_at = case
      when p_retryable then null else pg_catalog.transaction_timestamp()
    end,
    error_code = p_error_code,
    error_detail = p_error_detail,
    output_json = p_output_json
  where ai_row.id = ai_record.id;

  update app.sourcing_chat_turns as turn_row
  set status = case when p_retryable then 'processing' else 'failed' end,
    error_code = case when p_retryable then null else p_error_code end,
    completed_at = case
      when p_retryable then null else pg_catalog.transaction_timestamp()
    end,
    lock_version = turn_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where turn_row.id = turn_record.id;

  return query select 'failed'::text;
end
$function$;

comment on function private.fail_sourcing_chat_turn(
  uuid, uuid, uuid, text, boolean, text, jsonb
) is
  'Records a named, allow-listed failure, optionally with a bounded, content-free reason (error_detail) and the model''s rejected envelope (output_json) when one was parsed. A retryable one leaves the job pending for the worker''s own failure handler to dead-letter, since respond-sourcing-chat-v1 carries no Inngest retry budget. The two trailing parameters default to null so an older five-argument caller keeps working.';

revoke all privileges on function
  private.fail_sourcing_chat_turn(uuid, uuid, uuid, text, boolean, text, jsonb)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_backup;

grant execute on function
  private.fail_sourcing_chat_turn(uuid, uuid, uuid, text, boolean, text, jsonb)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260925033256', '20260923073824', null);

reset search_path;
reset role;

commit;
