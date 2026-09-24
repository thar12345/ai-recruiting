begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Called only after the content hook holds the canonical reply lock. Never
-- acquire reply/job locks from inside the generic dispatcher's outbox lock.
create function private.recover_unpublished_reply_classification(p_message_id uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $function$
declare
  job_record app.reply_classification_jobs%rowtype;
  run_record app.job_runs%rowtype;
  settled text;
begin
  select job.* into job_record from app.reply_classification_jobs job
  where job.message_id = p_message_id
  order by job.attempt_number desc limit 1;
  if job_record.id is null then return false; end if;

  -- Same order as claim, completion and dead-letter; reload after any wait.
  select run.* into run_record from app.job_runs run
  where run.id = job_record.job_run_id for update;
  perform 1 from app.ai_runs ai where ai.id = job_record.ai_run_id for update;
  select job.* into job_record from app.reply_classification_jobs job
  where job.id = job_record.id for update;

  if job_record.message_id is distinct from p_message_id
    or run_record.job_type <> 'classify-reply-v1'
    or run_record.subject_type <> 'reply_classification_job'
    or run_record.subject_id is distinct from job_record.id
    or not exists (
      select 1 from app.outbox_events event
      where event.id = run_record.workflow_outbox_event_id
        and event.event_type = 'provena/triage-classification.run.requested.v1'
        and event.aggregate_type = 'reply'
        and event.aggregate_id = p_message_id
        and event.payload_json ->> 'recordId' = job_record.id::text
        and event.status in ('failed', 'dead_lettered', 'cancelled'))
  then return false; end if;

  -- A second sweep may have listed this reply before the first settled it.
  -- Replaying the recovered latest job must not queue an automatic successor.
  if job_record.status = 'dead_lettered' and run_record.status = 'dead_lettered'
    and run_record.error_code = 'workflow_retries_exhausted' then return true; end if;
  if job_record.completed_at is not null
    or not ((run_record.status = 'pending' and run_record.execution_attempt_count = 0)
      or (run_record.status = 'processing' and run_record.lease_expires_at is not null
        and run_record.lease_expires_at <= pg_catalog.transaction_timestamp()))
  then return false; end if;

  select result.outcome into settled
  from private.dead_letter_reply_classification(job_record.id) result;
  -- That command owns the existing terminal error, audit, lease release and
  -- late-event stale behavior. Original outbox failure and source rows stand.
  return settled = 'dead_lettered';
end
$function$;
revoke all on function private.recover_unpublished_reply_classification(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup, provena_release_operator;

create or replace function private.list_replies_due_for_classification(
  p_limit integer, p_classifier_enabled boolean)
returns table(message_id uuid)
language sql stable security definer set search_path = '' as $function$
  select reply.message_id
  from app.replies reply join app.messages message on message.id = reply.message_id
  where p_limit between 1 and 50
    and reply.triage_accepted_at is not null and reply.match_status <> 'unmatched'
    and (
      (reply.current_label_source is null and message.content_availability = 'available'
        and (reply.classification_state = 'awaiting_content'
          or (coalesce(p_classifier_enabled,false) and reply.classification_state = 'not_enabled'))
        and not exists(select 1 from app.reply_classification_jobs job
          where job.active_message_id = reply.message_id))
      or exists (
        select 1 from app.reply_classification_jobs job
        join app.job_runs run on run.id = job.job_run_id
        join app.outbox_events event on event.id = run.workflow_outbox_event_id
        where job.active_message_id = reply.message_id
          and run.job_type = 'classify-reply-v1'
          and run.subject_type = 'reply_classification_job' and run.subject_id = job.id
          and ((run.status = 'pending' and run.execution_attempt_count = 0)
            or (run.status = 'processing' and run.lease_expires_at is not null
              and run.lease_expires_at <= pg_catalog.transaction_timestamp()))
          and event.event_type = 'provena/triage-classification.run.requested.v1'
          and event.aggregate_type = 'reply' and event.aggregate_id = reply.message_id
          and event.payload_json ->> 'recordId' = job.id::text
          and event.status in ('failed','dead_lettered','cancelled')))
  order by reply.received_at, reply.message_id
  limit greatest(coalesce(p_limit,0),0)
$function$;

-- The existing five-minute Triage pass reaches one reply per transaction.
-- Recovery returns a refusal-like outcome and never queues paid work itself.
do $patch$
declare definition text; needle text;
begin
  definition := pg_catalog.pg_get_functiondef('private.request_reply_classification_for_content(uuid,boolean,uuid)'::regprocedure);
  needle := $old$  return query select * from private.request_reply_classification_internal($old$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))/pg_catalog.length(needle) <> 1 then
    raise exception 'Classification content hook recovery boundary changed';
  end if;
  execute pg_catalog.replace(definition,needle,$new$  if private.recover_unpublished_reply_classification(p_message_id) then
    return query select 'publication_failed'::text, null::uuid, null::uuid, null::integer, null::uuid;
    return;
  end if;

  return query select * from private.request_reply_classification_internal($new$);
end
$patch$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values ('20260921150000','20260921150000',null);
reset role;
commit;
