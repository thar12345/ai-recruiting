begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Additive: the reply-send facts gain one key inside an existing object and a
-- sender address that was null gains a value, so an older runtime reads this
-- database unchanged and the stored floor does not move.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260917100000','20260917042941',null);

-- The reply composer's header names the mailbox the reply leaves from
-- ("Reply as Sarah Chen · sarah@warpcareers.com", screens §J), but the facts
-- carried only the mailbox person's name and title, so the composer had no
-- address to show on any thread. `receivingMailboxAddress` is not that address:
-- the thread read resolves it from the `to` participant for an unmatched thread
-- alone, because a matched thread's mailbox is the one the reply send claims.
-- That mailbox is already in hand here, so its address rides beside the person.
do $patch$
declare
  definition text;
  old_fragment constant text := $old$      'sender', case when mailbox_record.id is not null then pg_catalog.jsonb_build_object(
        'firstName', mailbox_record.first_name,$old$;
  new_fragment constant text := $new$      'sender', case when mailbox_record.id is not null then pg_catalog.jsonb_build_object(
        'address', mailbox_record.email::text,
        'firstName', mailbox_record.first_name,$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.triage_thread_reply_send_facts(uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))
    / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'The reply composer sender requires one exact mailbox person boundary.';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end $patch$;

-- The same address is missing from the sent reply in the history. A reply is
-- attributed to the Member who sent it, so its message carries no mailbox and
-- names the mailbox on its `from` participant instead (AD9); the projection had
-- no arm for that actor and left the address null, which the history then read
-- as a reply from nobody in particular. The `from` participant's snapshot is
-- the address the provider was actually given, so it is the one to show.
do $patch_message_sender$
declare
  definition text;
  old_fragment constant text := $old$          when 'mailbox' then sender_inbox.email::text
          end,
        'recipientAddress', case sender.kind$old$;
  new_fragment constant text := $new$          when 'mailbox' then sender_inbox.email::text
          when 'member' then (
            select participant.address_snapshot from app.message_participants as participant
            where participant.message_id = message_row.id and participant.role = 'from'
            order by participant.ordinal limit 1)
          end,
        'recipientAddress', case sender.kind$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_triage_thread(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))
    / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'The sent reply address requires one exact message sender boundary.';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end $patch_message_sender$;

reset search_path;
reset role;
commit;
