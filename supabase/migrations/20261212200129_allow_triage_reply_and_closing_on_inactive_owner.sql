begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- A candidate can answer weeks after their Role is archived. Until now every
-- Triage door refused such a thread as not found, so it stayed open in the
-- inbox, unread, with no way to answer or close it. Opening it, replying, a
-- reply draft and its discard, Decline and Not interested now work on it; every
-- other refusal each of these doors had is unchanged. A reply draft for such a
-- thread is written without the Role's selling points or booking link.
-- Submit, intros, Submit-note drafts, labels, tags, classification and
-- unmatched linking keep refusing an inactive Role or Company.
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
      ('private.request_message_draft(uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb,text,text)',
'  if not found or latest_reply_id is null
    or not private.triage_thread_owner_is_live(p_conversation_id)
  then',
'  if not found or latest_reply_id is null
    or (not is_reply and not private.triage_thread_owner_is_live(p_conversation_id))
  then'),
      ('private.claim_message_draft(uuid)',
'  -- A draft is for a live, open thread. One whose Role or Company went away,
  -- or whose thread was closed, while the job waited is finished here, before
  -- any provider is asked for a draft nobody can use.
  if current_conversation_id is null
    or not private.triage_thread_owner_is_live(current_conversation_id)',
'  -- A draft is for an open thread, and a Submit note also needs a live Role
  -- and Company. A job whose thread stopped qualifying while it waited is
  -- finished here, before any provider is asked for a draft nobody can use.
  if current_conversation_id is null
    or (job_record.kind <> ''candidate_reply''
      and not private.triage_thread_owner_is_live(current_conversation_id))'),
      -- Discard checks the owner itself rather than through the guard. A
      -- discarded reply draft must not be offered again, so it follows the claim.
      ('private.discard_message_draft(uuid,uuid,uuid,uuid,uuid)',
'  if exists (
      select 1 from app.roles as role_row
      where role_row.id = draft_record.role_id and role_row.archived_at is not null)
    or exists (
      select 1 from app.companies as company_row
      where company_row.id = draft_record.company_id
        and (company_row.status <> ''active''::app.company_status
          or company_row.archived_at is not null))
  then',
'  if draft_record.kind <> ''candidate_reply'' and (exists (
      select 1 from app.roles as role_row
      where role_row.id = draft_record.role_id and role_row.archived_at is not null)
    or exists (
      select 1 from app.companies as company_row
      where company_row.id = draft_record.company_id
        and (company_row.status <> ''active''::app.company_status
          or company_row.archived_at is not null)))
  then'),
      -- A reply drafted for a Role that is no longer live neither sells the
      -- Role nor offers its booking link.
      ('private.claim_message_draft(uuid)',
'      ''schedulingUrl'', private.candidacy_scheduling_url(job_record.candidacy_id, role_row.scheduling_url),',
'      ''schedulingUrl'', case when private.triage_thread_owner_is_live(current_conversation_id)
        then private.candidacy_scheduling_url(job_record.candidacy_id, role_row.scheduling_url) end,'),
      ('private.claim_message_draft(uuid)',
'          and item_row.section = ''selling_point''), ''[]''::jsonb),',
'          and item_row.section = ''selling_point''
          and private.triage_thread_owner_is_live(current_conversation_id)), ''[]''::jsonb),'),
      ('private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)',
'latest_reply_id is null or not private.triage_thread_owner_is_live(p_conversation_id) then',
'latest_reply_id is null then'),
      ('private.load_linkedin_triage_reply_state(uuid,uuid,uuid)',
'when thread_record.triage_state=''handled'' or not private.triage_thread_owner_is_live(p_conversation_id) then',
'when thread_record.triage_state=''handled'' then')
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
  'Whether a Triage thread''s Role and Company are live. Submit, intros, Submit-note drafts, labels, tags, classification and unmatched linking refuse a thread whose owner is not; opening, replies, reply drafts, Decline and Not interested do not, so a late reply to an archived Role can still be read, answered and closed. Discarding a reply draft checks the owner directly and follows the same split.';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261212200129', '20261130133859', null);

reset search_path;
reset role;

commit;
