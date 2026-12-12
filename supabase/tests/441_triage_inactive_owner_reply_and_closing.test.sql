-- Opening, replying, reply drafts and their discard, Decline and Not
-- interested accept a Triage thread whose Role is archived or whose Company is
-- inactive; Submit, intros,
-- Submit-note drafts, labels, tags, classification and unmatched linking keep
-- refusing it. Suites 135, 140, 144 and 326 prove the behaviour with real
-- producers; this suite pins which doors still call the owner guard and that
-- patching kept every door's grants.
begin;
select plan(9);
set local role provena_migrator;

create function pg_temp.calls_guard(p_signature text) returns boolean
language sql stable as $fn$
  select pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(p_signature::pg_catalog.regprocedure),
    'private.triage_thread_owner_is_live(') > 0
$fn$;

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261212200129'
    and revision.minimum_runtime_revision = '20261130133859'
    and revision.release_sha is null),
  'the revision row keeps the ledger floor');

select is(
  (select pg_catalog.array_agg(signature order by signature)
   from (values
     ('private.open_triage_thread(uuid,uuid,uuid,uuid)'),
     ('private.decline_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)'),
     ('private.close_triage_thread_not_interested(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)'),
     ('private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)'),
     ('private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)'),
     ('private.load_linkedin_triage_reply_state(uuid,uuid,uuid)')
   ) as door(signature)
   where pg_temp.calls_guard(door.signature)),
  null::text[],
  'opening, Decline, Not interested and both reply doors no longer call the owner guard');

select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.request_triage_reply_send_intro_core(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean)'::pg_catalog.regprocedure),
    'or (p_intro and not private.triage_thread_owner_is_live(p_conversation_id))') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.request_message_draft(uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb,text,text)'::pg_catalog.regprocedure),
    'or (not is_reply and not private.triage_thread_owner_is_live(p_conversation_id))') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.claim_message_draft(uuid)'::pg_catalog.regprocedure),
    'or (job_record.kind <> ''candidate_reply''') > 0,
  'intros, Submit-note draft requests and Submit-note draft claims still refuse an inactive owner');

select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.claim_message_draft(uuid)'::pg_catalog.regprocedure),
    '''schedulingUrl'', case when private.triage_thread_owner_is_live(current_conversation_id)') > 0
  and pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.claim_message_draft(uuid)'::pg_catalog.regprocedure),
    'and private.triage_thread_owner_is_live(current_conversation_id)), ''[]''::jsonb)') > 0,
  'a reply draft for an inactive owner leaves out the booking link and selling points');

select ok(
  pg_catalog.strpos(pg_catalog.pg_get_functiondef(
    'private.discard_message_draft(uuid,uuid,uuid,uuid,uuid)'::pg_catalog.regprocedure),
    'if draft_record.kind <> ''candidate_reply'' and (exists (') > 0,
  'a reply draft discards on an inactive owner; a Submit note still refuses');

select is(
  (select pg_catalog.array_agg(signature order by signature)
   from (values
     ('private.relabel_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,app.reply_label)'),
     ('private.tag_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,text,text,text)'),
     ('private.annotate_reply_label_event(uuid,uuid,uuid,text,uuid)'),
     ('private.request_reply_classification(uuid,uuid,uuid,boolean,uuid)'),
     ('private.submit_from_triage(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)'),
     ('private.link_unmatched_reply(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)'),
     ('private.dismiss_unmatched_reply(uuid,uuid,uuid,bigint,uuid,uuid,text)'),
     ('private.load_triage_thread_with_client_state(uuid,uuid,uuid)')
   ) as door(signature)
   where not pg_temp.calls_guard(door.signature)),
  null::text[],
  'labels, tags, classification, Submit, unmatched linking and the action read keep the guard');

select ok(
  pg_catalog.has_function_privilege('provena_web', 'private.open_triage_thread(uuid,uuid,uuid,uuid)', 'execute')
  and pg_catalog.has_function_privilege('provena_web', 'private.decline_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)', 'execute')
  and pg_catalog.has_function_privilege('provena_web', 'private.close_triage_thread_not_interested(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)', 'execute')
  and pg_catalog.has_function_privilege('provena_web', 'private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)', 'execute')
  and pg_catalog.has_function_privilege('provena_web', 'private.request_message_draft(uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb,text,text)', 'execute')
  and pg_catalog.has_function_privilege('provena_web', 'private.discard_message_draft(uuid,uuid,uuid,uuid,uuid)', 'execute')
  and pg_catalog.has_function_privilege('provena_web', 'private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)', 'execute')
  and pg_catalog.has_function_privilege('provena_web', 'private.load_linkedin_triage_reply_state(uuid,uuid,uuid)', 'execute')
  and pg_catalog.has_function_privilege('provena_worker', 'private.claim_message_draft(uuid)', 'execute'),
  'every patched door keeps its runtime grant');

select ok(
  not pg_catalog.has_function_privilege('provena_web', 'private.request_triage_reply_send_intro_core(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean)', 'execute')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.request_triage_reply_send_intro_core(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean)', 'execute')
  and not pg_catalog.has_function_privilege('provena_worker', 'private.decline_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)', 'execute')
  and not pg_catalog.has_function_privilege('provena_web', 'private.claim_message_draft(uuid)', 'execute')
  and not pg_catalog.has_function_privilege('authenticated', 'private.decline_triage_thread(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,text)', 'execute')
  and not pg_catalog.has_function_privilege('anon', 'private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)', 'execute'),
  'patching granted nothing new');

select ok(
  pg_catalog.obj_description('private.triage_thread_owner_is_live(uuid)'::pg_catalog.regprocedure, 'pg_proc')
    like '%opening, replies, reply drafts, Decline and Not interested do not%',
  'the guard documents which doors it still governs');

select * from finish();
rollback;
