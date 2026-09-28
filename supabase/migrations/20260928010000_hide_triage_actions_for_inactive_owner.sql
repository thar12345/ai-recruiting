begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Older runtimes reject a filled submission group when its action is off.
-- Require the matching runtime before exposing this read contract.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260928010000', '20260928010000', null);

create or replace function private.load_triage_thread_with_client_state(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare original jsonb; submission_id uuid;
begin
  original:=private.load_triage_thread(p_actor_member_id,p_actor_auth_user_id,p_conversation_id);
  if original->>'outcome'<>'loaded' then return pg_catalog.jsonb_build_object('schemaVersion',2,'outcome',original->>'outcome'); end if;
  -- All protected Triage mutations use this exact owner guard. Preserve the
  -- read's content, but remove action offers when the Role or Company is off.
  if not private.triage_thread_owner_is_live(p_conversation_id) then
    original:=pg_catalog.jsonb_set(original,'{thread,availability,submission}','false'::jsonb,false);
    original:=pg_catalog.jsonb_set(original,'{thread,availability,unmatchedLinking}','false'::jsonb,false);
  end if;
  select s.id into submission_id from app.submissions s join app.messages m on m.id=s.submitted_from_reply_message_id
    where m.conversation_id=p_conversation_id order by s.attempt_number desc,s.id desc limit 1;
  return pg_catalog.jsonb_build_object('schemaVersion',2,'outcome','loaded','triage',original,
    'clientState',private.slack_client_state_document(submission_id));
end
$function$;

reset search_path;
reset role;
commit;
