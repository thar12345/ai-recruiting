begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- The prior web and worker binaries remain compatible during the cutover. The
-- new request overload is used only by the intro composer after this revision.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260923160000', '20260923140000', null);

alter table app.triage_reply_sends
  add column is_intro boolean not null default false,
  add column intro_submission_id uuid,
  add constraint triage_reply_sends_intro_scope_check check (
    is_intro = (intro_submission_id is not null)),
  add constraint triage_reply_sends_intro_submission_fkey
    foreign key (intro_submission_id, role_id, company_id)
    references app.submissions(id, role_id, company_id);
create unique index triage_reply_sends_one_sent_intro
  on app.triage_reply_sends(candidacy_id, status)
  where is_intro and status = 'sent';

-- The existing request inserts a queued row before its caller can label it.
-- This one intent-only queued update happens inside the overload's transaction.
create or replace function private.protect_triage_reply_send()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'Triage reply sends cannot be deleted.';
  end if;
  if old.status in ('sent', 'refused', 'failed') then
    raise exception using errcode = '55000', message = 'A settled Triage reply send cannot change.';
  end if;
  if new.id is distinct from old.id
    or new.company_id is distinct from old.company_id
    or new.role_id is distinct from old.role_id
    or new.candidacy_id is distinct from old.candidacy_id
    or new.reply_to_message_id is distinct from old.reply_to_message_id
    or new.reply_to_external_email_id is distinct from old.reply_to_external_email_id
    or new.sending_inbox_id is distinct from old.sending_inbox_id
    or new.provider_connection_id is distinct from old.provider_connection_id
    or new.draft_id is distinct from old.draft_id
    or new.subject is distinct from old.subject
    or new.body_text is distinct from old.body_text
    or new.requested_by_member_id is distinct from old.requested_by_member_id
    or new.outbox_event_id is distinct from old.outbox_event_id
    or new.correlation_id is distinct from old.correlation_id
    or new.created_at is distinct from old.created_at
  then
    raise exception using errcode = '55000', message = 'A Triage reply send''s intent is frozen.';
  end if;
  if old.status = 'queued' and new.status = 'queued'
    and not old.is_intro and new.is_intro
    and old.intro_submission_id is null and new.intro_submission_id is not null
    and new.updated_at is not distinct from old.updated_at
  then return new; end if;
  if new.is_intro is distinct from old.is_intro
    or new.intro_submission_id is distinct from old.intro_submission_id
    or not (
      (old.status = 'queued' and new.status in ('claimed', 'refused'))
      or (old.status = 'claimed' and new.status in ('claimed', 'sent', 'refused', 'failed', 'ambiguous'))
      or (old.status = 'ambiguous' and new.status in ('ambiguous', 'sent', 'failed')))
  then
    raise exception using errcode = '55000', message = 'A Triage reply send cannot move to that status.';
  end if;
  return new;
end
$function$;

-- Copy the established reply command into an ungranted core so an intro can
-- answer the submitted thread even if its Triage close has not been reversed.
-- Every other existing reply fence and provider-readiness check remains intact.
do $intro_reply_core$
declare definition text; before_text text; after_text text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean)'::pg_catalog.regprocedure);
  before_text:='private.request_triage_reply_send(';
  after_text:='private.request_triage_reply_send_intro_core(';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The Triage request name must match exactly once.';
  end if;
  definition:=pg_catalog.replace(definition,before_text,after_text);
  before_text:='p_reply_send_enabled boolean)';
  after_text:='p_reply_send_enabled boolean, p_intro boolean)';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The Triage request signature must match exactly once.';
  end if;
  definition:=pg_catalog.replace(definition,before_text,after_text);
  before_text:='if thread_record.triage_state = ''handled'' then';
  after_text:='if thread_record.triage_state = ''handled'' and not p_intro then';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The Triage closed-thread gate must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
end
$intro_reply_core$;

create function private.triage_intro_send_eligible(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from app.conversations conversation_row
    join app.candidacies candidate on candidate.id=conversation_row.candidacy_id
    join app.messages source_message on source_message.conversation_id=conversation_row.id
    join app.submissions submission_row
      on submission_row.submitted_from_reply_message_id=source_message.id
      and submission_row.candidacy_id=candidate.id
    join app.roles role_row on role_row.id=submission_row.role_id
      and role_row.status='active'
    join app.operator_tasks task_row on task_row.submission_id=submission_row.id
      and task_row.type='post_approval_intro' and task_row.status in ('open','dismissed')
    where conversation_row.id=p_conversation_id
      and conversation_row.status<>'unmatched'
      and candidate.current_pipeline_state='client_approved'
      and coalesce((select correction.decision from app.submission_decision_corrections correction
          where correction.submission_id=submission_row.id
          order by correction.submission_lock_version desc,correction.id desc limit 1),
        (select original.decision from app.submission_decisions original
          where original.submission_id=submission_row.id and original.decision_source='client'))='approve'
      and not exists (select 1 from app.triage_reply_sends send_row
        where send_row.candidacy_id=candidate.id and send_row.is_intro and send_row.status='sent')
  )
$function$;

create function private.triage_reply_delivered_text_for_send(
  p_is_intro boolean, p_body_text text, p_first_name text, p_last_name text,
  p_title text, p_company_name text)
returns text language sql immutable set search_path = '' as $function$
  select case when p_is_intro then p_body_text else
    private.triage_reply_delivered_text(p_body_text,p_first_name,p_last_name,p_title,p_company_name) end
$function$;

do $intro_reply_claim$
declare definition text; before_text text; after_text text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.claim_triage_reply_send(uuid)'::pg_catalog.regprocedure);
  before_text:='case when current_triage_state = ''handled'' then ''thread_closed'' end';
  after_text:='case when (current_triage_state = ''handled'' and not send_record.is_intro)'
    || ' or (send_record.is_intro and not private.triage_intro_send_eligible(current_conversation_id))'
    || ' then ''thread_closed'' end';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The Triage claim closed-thread gate must match exactly once.';
  end if;
  definition:=pg_catalog.replace(definition,before_text,after_text);
  before_text:='private.triage_reply_delivered_text(send_record.body_text,';
  after_text:='private.triage_reply_delivered_text_for_send(send_record.is_intro, send_record.body_text,';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The Triage claim recovery composer must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
end
$intro_reply_claim$;

create function private.request_triage_reply_send(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_conversation_id uuid,
  p_expected_lock_version bigint, p_idempotency_key uuid, p_correlation_id uuid,
  p_body_text text, p_draft_id uuid, p_reply_send_enabled boolean, p_intro boolean)
returns table(outcome text, send_id uuid, outbox_event_id uuid, was_replayed boolean)
language plpgsql volatile security definer set search_path = '' as $function$
declare requested record; submission_id_value uuid; refusal text;
begin
  if p_intro is null then
    raise exception using errcode='22023', message='Intro selection is invalid.';
  end if;
  -- The older request owns the candidate/thread/idempotency lock order and all
  -- the ordinary send checks. A rejected intro rolls back that entire request.
  begin
    select * into requested from private.request_triage_reply_send_intro_core(
      p_actor_member_id,p_actor_auth_user_id,p_conversation_id,
      p_expected_lock_version,p_idempotency_key,p_correlation_id,
      p_body_text,p_draft_id,p_reply_send_enabled,p_intro);
    if requested.outcome in ('queued','replayed') then
      if requested.outcome = 'replayed' then
        if (select send_row.is_intro from app.triage_reply_sends send_row
            where send_row.id=requested.send_id) is distinct from p_intro then
          return query select 'idempotency_conflict'::text,null::uuid,null::uuid,false;
          return;
        end if;
      elsif p_intro then
        if not private.triage_intro_send_eligible(p_conversation_id) then
          refusal:='intro_not_approved';
        end if;
        if exists(select 1 from app.triage_reply_sends send_row
          where send_row.candidacy_id=(select c.candidacy_id from app.conversations c
              where c.id=p_conversation_id)
            and send_row.is_intro and send_row.status='sent') then
          refusal:='intro_already_sent';
        elsif refusal is null then
          select submission_row.id into submission_id_value
          from app.submissions submission_row
          join app.messages source_message on source_message.id=submission_row.submitted_from_reply_message_id
          join app.operator_tasks task_row on task_row.submission_id=submission_row.id
            and task_row.type='post_approval_intro' and task_row.status in ('open','dismissed')
          join app.candidacies candidate on candidate.id=submission_row.candidacy_id
          where source_message.conversation_id=p_conversation_id
            and submission_row.candidacy_id=(select c.candidacy_id from app.conversations c
              where c.id=p_conversation_id)
            and coalesce((select correction.decision from app.submission_decision_corrections correction
                where correction.submission_id=submission_row.id
                order by correction.submission_lock_version desc,correction.id desc limit 1),
              (select original.decision from app.submission_decisions original
                where original.submission_id=submission_row.id and original.decision_source='client'))='approve'
            and candidate.current_pipeline_state='client_approved'::app.candidate_pipeline_state
          order by submission_row.attempt_number desc,submission_row.id desc limit 1;
          if submission_id_value is null then refusal:='intro_not_approved'; end if;
        end if;
        if refusal is not null then
          raise exception using errcode='P0004',message=refusal;
        end if;
        update app.triage_reply_sends send_row set
          is_intro=true,intro_submission_id=submission_id_value
        where send_row.id=requested.send_id and send_row.status='queued';
        if not found then raise exception using errcode='55000',
          message='The queued intro send changed before its intent was frozen.'; end if;
      end if;
    end if;
    return query select requested.outcome::text,requested.send_id::uuid,
      requested.outbox_event_id::uuid,requested.was_replayed::boolean;
  exception when sqlstate 'P0004' then
    get stacked diagnostics refusal=message_text;
    return query select refusal,null::uuid,null::uuid,false;
  end;
end
$function$;

-- The claim's return type stays compatible with the old worker. The new
-- repository reads this frozen bit in the same statement as its claim.
create function private.triage_reply_send_is_intro(p_send_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select coalesce((select send_row.is_intro from app.triage_reply_sends send_row
    where send_row.id=p_send_id),false)
$function$;

-- Only this path records a confirmed send, including late provider acceptance
-- and a matched ambiguous email. Candidate movement and task completion share
-- its transaction; a refused, failed or still-ambiguous send never calls it.
create function private.complete_triage_intro_send(p_send_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare send_record app.triage_reply_sends%rowtype; candidate_state app.candidate_pipeline_state;
  transitioned record;
begin
  select * into send_record from app.triage_reply_sends where id=p_send_id;
  if send_record.id is null or not send_record.is_intro or send_record.status<>'sent' then return; end if;
  select current_pipeline_state into candidate_state from app.candidacies
    where id=send_record.candidacy_id for update;
  if candidate_state='client_approved'::app.candidate_pipeline_state then
    select * into transitioned from private.transition_candidate(
      send_record.candidacy_id,'introduced'::app.candidate_pipeline_state,
      'system'::app.actor_kind,null,null,null,null,'triage_reply_send',send_record.id,
      null,null,send_record.sent_at,send_record.correlation_id,null,'{}'::jsonb);
    if transitioned.outcome not in ('transitioned','already_applied') then
      raise exception using errcode='23514',message='Intro pipeline transition refused.';
    end if;
  end if;
  if candidate_state in ('client_approved','introduced','scheduled','interviewing','offer') then
    perform private.complete_operator_task_for('submission',send_record.intro_submission_id,
      'post_approval_intro','intro_sent',send_record.correlation_id);
  end if;
end
$function$;

do $patch_intro_sent_record$
declare definition text; before_text text; after_text text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.record_triage_reply_sent_internal(uuid,uuid,text,text,text,timestamptz,text)'::pg_catalog.regprocedure);
  before_text:='  perform private.complete_triage_reply_send_stuck_task(p_send_id, send_record.correlation_id);';
  after_text:='  perform private.complete_triage_reply_send_stuck_task(p_send_id, send_record.correlation_id);'
    || E'\n  perform private.complete_triage_intro_send(p_send_id);';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The Triage sent-record hook must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
end
$patch_intro_sent_record$;

do $patch_intro_thread_read$
declare definition text; before_text text; after_text text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.load_triage_thread(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  before_text:=$old$      'roleTitle', (select role_row.title from app.roles as role_row
        where role_row.id = resolved_role_id),$old$;
  after_text:=$new$      'roleTitle', (select role_row.title from app.roles as role_row
        where role_row.id = resolved_role_id),
      'roleSchedulingUrl', (select role_row.scheduling_url from app.roles as role_row
        where role_row.id = resolved_role_id),
      'introSentAt', (select pg_catalog.min(send_row.sent_at)
        from app.triage_reply_sends send_row
        where send_row.candidacy_id=thread_record.candidacy_id
          and send_row.is_intro and send_row.status='sent'),$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The protected Triage thread read must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
end
$patch_intro_thread_read$;

do $patch_intro_reply_facts$
declare definition text; before_text text; after_text text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.triage_thread_reply_send_facts(uuid)'::pg_catalog.regprocedure);
  before_text:=$old$      'status', send_record.status,$old$;
  after_text:=$new$      'status', send_record.status,
      'isIntro', send_record.is_intro,$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The Triage reply facts must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
  definition:=pg_catalog.pg_get_functiondef(
    'private.triage_thread_reply_send_facts(uuid)'::pg_catalog.regprocedure);
  before_text:=$old$      'replyComposer', null,$old$;
  after_text:=$new$      'replyComposer', null,
      'introSendEligible', false,$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The absent Triage intro eligibility projection must match exactly once.';
  end if;
  definition:=pg_catalog.replace(definition,before_text,after_text);
  before_text:=$old$    'replyComposer', pg_catalog.jsonb_build_object($old$;
  after_text:=$new$    'introSendEligible', private.triage_intro_send_eligible(p_conversation_id),
    'replyComposer', pg_catalog.jsonb_build_object($new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The Triage intro eligibility projection must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
end
$patch_intro_reply_facts$;

-- Once an intro went out, a new inbound message still reopens Triage, but it
-- never spends a classifier call or treats that exchange as a fresh decision.
do $patch_intro_classification$
declare definition text; before_text text; after_text text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.request_reply_classification_internal(uuid,text,uuid,boolean,uuid,uuid)'::pg_catalog.regprocedure);
  before_text:=$old$  if reply_record.current_label_source = 'member' then$old$;
  after_text:=$new$  if exists(select 1 from app.candidacies candidate
      where candidate.id=message_record.candidacy_id
        and candidate.current_pipeline_state in ('introduced','scheduled','interviewing','offer')) then
    update app.replies reply_row set classification_state='not_enabled',classification_error_code=null
      where reply_row.message_id=p_message_id;
    return query select 'not_enabled'::text,null::uuid,null::uuid,null::integer,null::uuid;
    return;
  end if;

  if reply_record.current_label_source = 'member' then$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The reply classification gate must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
end
$patch_intro_classification$;

-- A correction to Pass can win before an intro is queued. Once the send is
-- live or ambiguous its provider outcome may still arrive, so fence that
-- correction until the send either fails/refuses or is proven sent.
do $patch_intro_correction$
declare definition text; before_text text; after_text text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.record_submission_decision_correction(uuid,uuid,uuid,text,text,bigint,uuid,uuid)'::pg_catalog.regprocedure);
  before_text:=$old$  if exists(select 1 from app.candidacies where id=s.candidacy_id and current_pipeline_state not in ('client_passed','client_approved')) then$old$;
  after_text:=$new$  if p_decision='pass' and exists(select 1 from app.triage_reply_sends send_row
      where send_row.candidacy_id=s.candidacy_id and send_row.is_intro
        and send_row.status in ('queued','claimed','ambiguous')) then
    return private.slack_outcome('correction_not_supported'); end if;
  if exists(select 1 from app.candidacies where id=s.candidacy_id and current_pipeline_state not in ('client_passed','client_approved')) then$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The correction intro fence must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
end
$patch_intro_correction$;

-- Archive is an internal system withdrawal. Keep the Member command's own
-- authorization door, but let its shared internal body record a system actor.
do $patch_archive_withdrawal$
declare definition text; before_text text; after_text text;
begin
  definition:=pg_catalog.pg_get_functiondef(
    'private.withdraw_submission_internal(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  before_text:='p_submission_id is null or p_actor_member_id is null or p_correlation_id is null';
  after_text:='p_submission_id is null or p_correlation_id is null';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The shared submission withdrawal input gate must match exactly once.';
  end if;
  definition:=pg_catalog.replace(definition,before_text,after_text);
  before_text:=$old$'member'::app.actor_kind, p_actor_member_id, p_correlation_id,$old$;
  after_text:=$new$case when p_actor_member_id is null then 'system'::app.actor_kind
      else 'member'::app.actor_kind end, p_actor_member_id, p_correlation_id,$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,before_text,'')))
    / pg_catalog.length(before_text)<>1 then
    raise exception 'The shared submission withdrawal audit must match exactly once.';
  end if;
  execute pg_catalog.replace(definition,before_text,after_text);
end
$patch_archive_withdrawal$;

-- A Role archive withdraws under a system audit actor, so its submission has
-- a timestamp but no fictitious Member. Member withdrawals still retain one.
alter table app.submissions drop constraint submissions_withdrawn_check;
alter table app.submissions add constraint submissions_withdrawn_check check (
  (status='withdrawn')=(withdrawn_at is not null)
  and (withdrawn_by_member_id is null or withdrawn_at is not null));
comment on column app.submissions.withdrawn_by_member_id is
  'The Member who withdrew it; null for a Role-archive system withdrawal.';

create function private.withdraw_pending_submissions_on_role_archive()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare pending_submission record; withdrawn record; correlation_id_value uuid:=pg_catalog.gen_random_uuid();
begin
  if old.status='archived'::app.role_status or new.status<>'archived'::app.role_status then
    return new;
  end if;
  for pending_submission in
    select submission_row.id from app.submissions submission_row
    where submission_row.role_id=new.id
      and submission_row.status in ('awaiting_delivery','posting','pending')
    order by submission_row.id
  loop
    select * into withdrawn from private.withdraw_submission_internal(
      pending_submission.id,null::uuid,correlation_id_value);
    if withdrawn.outcome not in ('withdrawn','not_pending') then
      raise exception using errcode='23514',message='Role archive could not withdraw a pending submission.';
    end if;
  end loop;
  -- Approved cards remain historical, but an archived Role has no intro to
  -- send. Retire its outstanding intro work under the same system action.
  perform private.complete_operator_task_for('submission',task_row.submission_id,
    'post_approval_intro','role_archived',correlation_id_value)
  from app.operator_tasks task_row
  where task_row.role_id=new.id and task_row.type='post_approval_intro'
    and task_row.status in ('open','dismissed');
  return new;
end
$function$;
create trigger roles_archive_withdraws_slack_submissions
after update of status on app.roles
for each row when (old.status is distinct from new.status and new.status='archived')
execute function private.withdraw_pending_submissions_on_role_archive();

revoke all on function
  private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean),
  private.request_triage_reply_send_intro_core(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean),
  private.triage_intro_send_eligible(uuid),
  private.triage_reply_delivered_text_for_send(boolean,text,text,text,text,text),
  private.triage_reply_send_is_intro(uuid),
  private.complete_triage_intro_send(uuid),
  private.withdraw_pending_submissions_on_role_archive()
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant execute on function
  private.request_triage_reply_send(uuid,uuid,uuid,bigint,uuid,uuid,text,uuid,boolean,boolean)
to provena_web;
grant execute on function private.triage_reply_send_is_intro(uuid) to provena_worker;

reset search_path;
reset role;
commit;
