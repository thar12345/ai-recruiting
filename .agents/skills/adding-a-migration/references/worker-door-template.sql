-- Source: supabase/migrations/20260927120000_company_facts.sql
-- (private.company_facts_claim_job and private.record_company_credits_used).
-- Trimmed. The source revokes every role except provena_worker in its second
-- revoke list. This template lists provena_worker in both revokes so the grant
-- afterwards is the only thing that gives access.
--
-- A worker door never takes a Member pair. It takes the job id and the
-- claim_token the worker holds, and proves both before touching anything:
--   * the job row exists and has the expected job_type
--   * claim_token matches exactly
--   * status is processing
--   * the lease has not expired
-- A stale or reclaimed worker gets null or false back and writes nothing.
-- Fence every write on the claim, and make a replayed call harmless.

-- The shared fence. It is an internal helper, so it gets no grant.
create function private.<slice>_claim_job(
  p_job_id uuid,
  p_claim_token uuid
)
returns app.job_runs
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare job_record app.job_runs%rowtype;
begin
  if p_job_id is null or p_claim_token is null then
    return null;
  end if;
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = '<job-type-v1>'
  for share;
  if job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
    or job_record.status <> 'processing'::app.work_status
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return null;
  end if;
  return job_record;
end
$function$;

revoke all privileges on function private.<slice>_claim_job(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- A door the worker calls. Validate, fence, lock the scoped rows, write.
create function private.<worker_door>(
  p_job_id uuid,
  p_claim_token uuid,
  p_page_id uuid,
  p_amount bigint
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
begin
  if p_page_id is null or p_amount is null or p_amount < 0 then
    return false;
  end if;
  job_record := private.<slice>_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    return false;
  end if;
  select * into run_record from app.sourcing_runs
  where job_run_id = job_record.id
  for update;
  if run_record.id is null then
    return false;
  end if;
  update app.sourcing_runs
  set company_credits_used_milli = company_credits_used_milli + p_amount
  where id = run_record.id;
  return true;
end
$function$;

comment on function private.<worker_door>(uuid, uuid, uuid, bigint) is
  '<ticket>. Say what it records and that it is fenced by the calling step''s own job claim.';

revoke all privileges on function private.<worker_door>(uuid, uuid, uuid, bigint)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.<worker_door>(uuid, uuid, uuid, bigint)
to provena_worker;

-- Claim doors that mint the token and lease (see private.claim_sourcing_run_page
-- in supabase/migrations/20260929000000_sourcing_run_lineage.sql):
--   new_claim_token := pg_catalog.gen_random_uuid();
--   new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
--   update app.job_runs
--   set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
--     heartbeat_at = pg_catalog.transaction_timestamp()
--   where id = job_record.id;
-- A provider call is admitted first with private.claim_provider_effect. The call
-- itself runs outside any database transaction.
