begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Corrected history remains immutable evidence, but is not drafting content.
-- A legacy queued job retains its source lineage while its claim projects only
-- usable messages. The exact inbound it answers is mandatory, never replaced
-- by an older message when its body has not arrived.
create function private.message_draft_source_is_usable(p_message_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from app.messages message_row
    where message_row.id = p_message_id
      and message_row.content_availability = 'available'
      and pg_catalog.btrim(message_row.body_text, E' \t\n\r\f' || pg_catalog.chr(11) || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''
      and not exists (
        select 1 from app.triage_reply_send_history_corrections correction
        where correction.duplicate_message_id = message_row.id));
$function$;
revoke all on function private.message_draft_source_is_usable(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup, provena_release_operator;

alter table app.message_draft_jobs drop constraint message_draft_jobs_error_code_check;
alter table app.message_draft_jobs add constraint message_draft_jobs_error_code_check check (
  (status in ('failed', 'dead_lettered') and error_code in (
    'configuration_unavailable', 'draft_grounding_refused',
    'message_draft_input_unavailable', 'message_draft_output_invalid',
    'provider_authentication_failed', 'provider_credits_exhausted',
    'provider_permission_denied', 'provider_rate_limited', 'provider_refused',
    'provider_timeout', 'provider_unavailable', 'provider_unknown_failure',
    'workflow_retries_exhausted'))
  or (status not in ('failed', 'dead_lettered') and error_code is null));

-- Guard each replacement so an upstream definition change fails migration.
do $patch$
declare definition text; needle text; replacement text;
begin
  definition := pg_catalog.pg_get_functiondef('private.request_message_draft(uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb,text,text)'::regprocedure);
  needle := $old$thread_message.content_availability = 'available'$old$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))/pg_catalog.length(needle) <> 3 then
    raise exception 'request_message_draft source predicates changed';
  end if;
  definition := pg_catalog.replace(definition, needle,
    'private.message_draft_source_is_usable(thread_message.id)');
  needle := $old$  select candidacy_row.person_id into person_id_value$old$;
  replacement := $new$  if is_reply and not private.message_draft_source_is_usable(latest_reply_id) then
    return query select 'content_unavailable'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, false;
    return;
  end if;

  select candidacy_row.person_id into person_id_value$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))/pg_catalog.length(needle) <> 1 then raise exception 'request content guard anchor changed'; end if;
  execute pg_catalog.replace(definition,needle,replacement);

  definition := pg_catalog.pg_get_functiondef('private.fail_message_draft(uuid,uuid,uuid,text,boolean)'::regprocedure);
  needle := $old$'message_draft_output_invalid', 'provider_authentication_failed'$old$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))/pg_catalog.length(needle) <> 1 then raise exception 'draft failure taxonomy changed'; end if;
  execute pg_catalog.replace(definition,needle,
    $new$'message_draft_input_unavailable', 'message_draft_output_invalid', 'provider_authentication_failed'$new$);

  definition := pg_catalog.pg_get_functiondef('private.claim_message_draft(uuid)'::regprocedure);
  needle := $old$and source.source_type = 'message'$old$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))/pg_catalog.length(needle) <> 2 then
    raise exception 'claim_message_draft source predicates changed';
  end if;
  definition := pg_catalog.replace(definition,needle,
    $new$and source.source_type = 'message'
          and private.message_draft_source_is_usable(message_row.id)$new$);
  needle := $old$  -- The prompt pinned at request time; a later retirement does not matter.$old$;
  replacement := $new$  -- Never manufacture a reply to older content if the pinned inbound is
  -- unavailable or was not part of this job's immutable source manifest.
  if job_record.kind = 'candidate_reply' and not exists (
    select 1 from app.ai_run_sources source
    join app.messages message_row on message_row.id = source.source_id
    where source.ai_run_id = ai_run_record.id and source.source_type = 'message'
      and message_row.id = job_record.source_reply_message_id
      and message_row.conversation_id = current_conversation_id
      and message_row.direction = 'inbound'
      and private.message_draft_source_is_usable(message_row.id)) then
    perform private.fail_message_draft(job_record.id, ai_run_record.id,
      new_claim_token, 'message_draft_input_unavailable', false);
    return query select 'input_unavailable'::text, job_record.id, null::uuid, null::text,
      null::uuid, null::uuid, null::text, null::text, null::jsonb, null::jsonb,
      null::jsonb, null::uuid, null::timestamptz;
    return;
  end if;

  -- The prompt pinned at request time; a later retirement does not matter.$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,needle,'')))/pg_catalog.length(needle) <> 1 then raise exception 'claim content guard anchor changed'; end if;
  execute pg_catalog.replace(definition,needle,replacement);
end
$patch$;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values ('20260921140000','20260921140000',null);
reset role;
commit;
