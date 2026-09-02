begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- A mailbox's person becomes a matter of record once it has sent.
--
-- Moving the sending identity onto the mailbox (20260902004107) gave up
-- something the campaign version had: `campaign_versions_immutable` meant a
-- version could never be edited, so "this batch went out as Sarah" stayed true
-- forever. A mailbox row carries no such protection, and `app.messages` points
-- at the mailbox rather than storing the name it used. Renaming a mailbox would
-- therefore rewrite who every message it already sent claims to be from.
--
-- The operating practice is to retire a mailbox and warm a replacement rather
-- than rename one, so this should never fire. It exists because the practice is
-- a convention and this is a guarantee, and because the cost of the convention
-- being broken once is silent and unrecoverable: nothing anywhere records the
-- name a sent message actually used.
--
-- Deliberately scoped to mailboxes that have sent. Freezing from creation would
-- mean a typo in a display name costs a warmed mailbox and four days of warm-up
-- to correct, which is a real price for no gain — nothing has been claimed to
-- anybody yet. Before the first send the identity is still a draft.
--
-- This is a stopgap the send path should retire. The durable fix is for a
-- message to record the display name and signature it actually used, so history
-- is what was said rather than a pointer to something that can move. Until that
-- exists, this keeps the pointer honest.
create function private.freeze_sent_sender_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- `is not distinct from` rather than `=` so the guard does not depend on both
  -- columns staying NOT NULL. Under `=`, a nullable column left unchanged as
  -- NULL would yield NULL, fall past this return, and raise on a mailbox that
  -- has sent — a failure that would only appear the day someone relaxed the
  -- column definition.
  --
  -- The early return matters because a trigger declared `of <columns>` fires on
  -- what the SET list names rather than on what actually changed, so a full-row
  -- write that carries the identity unchanged reaches here.
  if new.sender_display_name is not distinct from old.sender_display_name
    and new.signature_text is not distinct from old.signature_text
  then
    return new;
  end if;

  if exists (
    select 1
    from app.messages as message_row
    where message_row.sender_sending_inbox_id = old.id
  ) then
    raise exception
      'sending inbox % has sent, so the person it sends as is a matter of record; retire it and set up a replacement instead',
      old.id
      using errcode = 'check_violation';
  end if;

  return new;
end
$function$;

create trigger sending_inboxes_freeze_sent_identity
  before update of sender_display_name, signature_text
  on app.sending_inboxes
  for each row
  execute function private.freeze_sent_sender_identity();

comment on trigger sending_inboxes_freeze_sent_identity on app.sending_inboxes is
  'A mailbox that has sent cannot change who it sends as, because app.messages points at the mailbox rather than recording the name it used. Retire and replace instead of renaming.';

revoke all privileges on function private.freeze_sent_sender_identity()
from
  public,
  anon,
  authenticated,
  service_role,
  authenticator,
  supabase_auth_admin,
  provena_web,
  provena_worker,
  provena_backup;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values ('20260902043251', '20260827114317', null);

reset search_path;
reset role;

commit;
