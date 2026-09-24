begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Pending classification has no category yet. Keep failures and unavailable
-- content visible for human recovery, and never hide an existing human label.
create function private.triage_conversation_is_visible(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from app.conversations as conversation
    left join lateral (
      select reply.current_label, reply.classification_state
      from app.replies as reply
      join app.messages as message on message.id = reply.message_id
      where message.conversation_id = conversation.id
      order by reply.received_at desc, reply.message_id desc
      limit 1
    ) as latest_reply on true
    where conversation.id = p_conversation_id
      and (conversation.status = 'unmatched'
        or latest_reply.current_label is not null
        or latest_reply.classification_state in ('failed', 'not_enabled', 'awaiting_content'))
  );
$function$;
revoke all on function private.triage_conversation_is_visible(uuid)
  from public, anon, authenticated, service_role, authenticator,
    supabase_auth_admin, provena_web, provena_worker, provena_release_operator,
    provena_backup;

-- Apply the same latest-reply rule before pagination, category counts and the
-- navigation badge. No job row is required to recognize intake as pending.
do $reads$
declare
  signature text;
  definition text;
  needle constant text := 'where conversation.triage_state is not null';
begin
  foreach signature in array array[
    'private.load_triage_inbox(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer)',
    'private.load_triage_counts(uuid,uuid,text,uuid,uuid,text)',
    'private.load_triage_badge(uuid,uuid)'
  ] loop
    definition := pg_catalog.pg_get_functiondef(signature::regprocedure);
    if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, needle, '')))
      / pg_catalog.length(needle) <> 1 then
      raise exception 'Triage visibility boundary must match exactly once: %', signature;
    end if;
    execute pg_catalog.replace(definition, needle, needle ||
      E'\n      and private.triage_conversation_is_visible(conversation.id)');
  end loop;
end
$reads$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260921095000', '20260920150000', null);
reset role;
commit;
