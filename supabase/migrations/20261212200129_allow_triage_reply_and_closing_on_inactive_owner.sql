begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- A candidate can answer weeks after their Role is archived. Until now every
-- Triage door refused such a thread as not found, so it stayed open in the
-- inbox, unread, with no way to answer or close it. Opening it, a hand-written
-- reply, Decline and Not interested now work on it; every other refusal each
-- of these doors had is unchanged. Submit, intros, reply and Submit-note
-- drafts, labels, tags, classification and unmatched linking keep refusing an
-- inactive Role or Company: the reply prompt does not know the Role is closed,
-- so a drafted reply would keep recruiting for it.
--
-- Each door is patched in its applied definition, as
-- 20261002020000_slack_intro_send.sql does, so the edits that migration and
-- later ones made to these bodies are kept. Every patch must match once.
do $patch$
declare
  patch record;
  definition text;
begin
  for patch in
    select patch_row.signature, patch_row.before_text, patch_row.after_text
    from (values
      ('private.open_triage_thread(uuid,uuid,uuid,uuid)',
'  if not found or not private.triage_thread_owner_is_live(p_conversation_id) then',
'  if not found then'),
      ('private.decline_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)',
'  if not found or latest_reply_id is null
    or not private.triage_thread_owner_is_live(p_conversation_id)
  then',
'  if not found or latest_reply_id is null then'),
      ('private.close_triage_thread_not_interested(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)',
'  if scope_record.latest_reply_message_id is null
    or not private.triage_thread_owner_is_live(p_conversation_id)
  then',
'  if scope_record.latest_reply_message_id is null then'),
      -- The signature older web builds call. The current one reaches the core.
      ('private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)',
'  if not found or latest_reply_id is null
    or not private.triage_thread_owner_is_live(p_conversation_id)
  then',
'  if not found or latest_reply_id is null then'),
      ('private.request_triage_reply_send_intro_core(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean)',
'  if not found or latest_reply_id is null
    or not private.triage_thread_owner_is_live(p_conversation_id)
  then',
'  if not found or latest_reply_id is null
    or (p_intro and not private.triage_thread_owner_is_live(p_conversation_id))
  then'),
      ('private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)',
'latest_reply_id is null or not private.triage_thread_owner_is_live(p_conversation_id) then',
'latest_reply_id is null then'),
      ('private.load_linkedin_triage_reply_state(uuid,uuid,uuid)',
'when thread_record.triage_state=''handled'' or not private.triage_thread_owner_is_live(p_conversation_id) then',
'when thread_record.triage_state=''handled'' then'),
      -- The plain Email thread read now marks an inactive owner the way the
      -- Slack client-state read already does, by turning Submit and linking
      -- off, so the screen opens a hand-written reply whichever read it uses.
      -- The document keeps its keys, so a deployed web build still reads it.
      ('private.load_triage_thread(uuid,uuid,uuid)',
'    return pg_catalog.jsonb_set(original,''{thread}'',(original->''thread'')||''{"channel":"email"}''::jsonb,false);',
'    return pg_catalog.jsonb_set(original,''{thread}'',(original->''thread'')||''{"channel":"email"}''::jsonb
      ||case when private.triage_thread_owner_is_live(p_conversation_id) then ''{}''::jsonb
        else pg_catalog.jsonb_build_object(''availability'',(original#>''{thread,availability}'')
          ||''{"submission":false,"unmatchedLinking":false}''::jsonb) end,false);')
    ) as patch_row(signature, before_text, after_text)
  loop
    definition := pg_catalog.pg_get_functiondef(
      patch.signature::pg_catalog.regprocedure);
    if (pg_catalog.length(definition)
        - pg_catalog.length(pg_catalog.replace(definition, patch.before_text, '')))
      / pg_catalog.length(patch.before_text) <> 1
    then
      raise exception 'The inactive owner guard in % must match exactly once.',
        patch.signature;
    end if;
    execute pg_catalog.replace(definition, patch.before_text, patch.after_text);
  end loop;
end
$patch$;

comment on function private.triage_thread_owner_is_live(uuid) is
  'Whether a Triage thread''s Role and Company are live. Submit, intros, reply and Submit-note drafts, labels, tags, classification and unmatched linking refuse a thread whose owner is not; opening, hand-written replies, Decline and Not interested do not, so a late reply to an archived Role can still be read, answered and closed. Both Email thread reads turn Submit and linking off for such a thread.';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261212200129', '20261130133859', null);

reset search_path;
reset role;

commit;
