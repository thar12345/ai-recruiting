begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- This changes neither the web nor the worker contract. It closes the gap
-- between claiming an intro and its provider effect while preserving the
-- already-recorded 20260923220000 runtime floor.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260923230000', '20260923220000', null);

-- Lock the Role before the existing candidacy/thread/send lock order. A Role
-- archive takes the conflicting row lock first, then runs its submission
-- withdrawal trigger. Taking this lock later would invert that order.
do $patch_intro_claim_role_lock$
declare definition text; before_text text; after_text text;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.claim_triage_reply_send(uuid)'::pg_catalog.regprocedure);
  before_text := '  select lock_row.conversation_id into current_conversation_id';
  after_text := '  if send_record.is_intro then'
    || E'\n    perform 1 from app.roles as role_row'
    || E'\n    where role_row.id = send_record.role_id for share;'
    || E'\n  end if;\n\n' || before_text;
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, before_text, '')))
    / pg_catalog.length(before_text) <> 1 then
    raise exception 'The Triage claim lock point must match exactly once.';
  end if;
  execute pg_catalog.replace(definition, before_text, after_text);
end
$patch_intro_claim_role_lock$;

-- A queued intro has not reached the provider and may be refused by the
-- later claim. A claimed or ambiguous intro might already have sent; an
-- archive must wait for definite sent/failed/refused settlement.
create function private.refuse_role_archive_during_intro_send()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if exists (
    select 1 from app.triage_reply_sends as send_row
    where send_row.role_id = new.id
      and send_row.is_intro
      and send_row.status in ('claimed', 'ambiguous')
  ) then
    raise exception using errcode = '23514',
      message = 'Role archive is refused while an intro send is in flight.';
  end if;
  return new;
end
$function$;

create trigger roles_archive_refuses_inflight_intro
before update of status on app.roles
for each row when (old.status is distinct from new.status and new.status = 'archived')
execute function private.refuse_role_archive_during_intro_send();

revoke all on function private.refuse_role_archive_during_intro_send()
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

reset search_path;
reset role;
commit;
