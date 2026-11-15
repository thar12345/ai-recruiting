begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

create function private.historical_reply_review_candidates(p_message_id uuid)
returns table(enrollment_id uuid, candidacy_id uuid, person_id uuid, company_id uuid,
  role_id uuid, campaign_id uuid, sending_inbox_id uuid)
language sql stable security definer set search_path = '' as $function$
  select e.id,e.candidacy_id,e.person_id,e.company_id,m.role_id,m.campaign_id,e.sending_inbox_id
  from app.replies reply
  join app.messages message on message.id=reply.message_id
  join app.sending_observations observation on observation.id=reply.sending_observation_id
    and observation.provider_connection_id=message.provider_connection_id
  join app.message_participants recipient on recipient.message_id=message.id and recipient.role='to'
  join app.sending_inboxes inbox on inbox.id=recipient.sending_inbox_id
    and inbox.provider_connection_id=observation.provider_connection_id
    and private.normalize_email(inbox.email::text)=observation.observed_mailbox_address
  cross join lateral private.reply_ownership_candidates(observation.provider_connection_id,
    observation.observed_mailbox_address,observation.observed_lead_email,
    (select sender.address_snapshot from app.message_participants sender
      where sender.message_id=message.id and sender.role='from' order by sender.ordinal limit 1)) candidate
  join app.sequence_enrollments e on e.id=candidate.sequence_enrollment_id
    and e.company_id=inbox.company_id and e.sending_inbox_id=inbox.id
  join app.sending_address_ownership ownership on ownership.sequence_enrollment_id=e.id
    and ownership.claimed_at<=observation.occurred_at and ownership.claimed_at<=message.occurred_at
  join app.campaign_memberships m on m.id=e.campaign_membership_id
    and m.candidacy_id=e.candidacy_id and m.person_id=e.person_id
  where reply.message_id=p_message_id and reply.match_status='unmatched'
    and message.direction='inbound' and message.channel='email'
    and observation.sequence_enrollment_id is null;
$function$;
comment on function private.historical_reply_review_candidates(uuid) is
  'Exact historical enrollment choices from the reply provider, recipient mailbox and address evidence, never its current mailbox assignment.';

create function private.historical_reply_review_is_pending(p_message_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from app.replies reply
    join app.messages message on message.id=reply.message_id
    join app.sending_observations observation on observation.id=reply.sending_observation_id
      and observation.provider_connection_id=message.provider_connection_id
    where reply.message_id=p_message_id and reply.match_status='unmatched'
      and message.direction='inbound' and message.channel='email'
      and observation.sequence_enrollment_id is null
      and reply.close_outcome is distinct from 'dismissed'
      and (exists(select 1 from app.reply_ownership_hold_obligations obligation
        where obligation.message_id=p_message_id and obligation.resolved_at is null)
        or exists(select 1 from private.historical_reply_review_candidates(p_message_id))));
$function$;
comment on function private.historical_reply_review_is_pending(uuid) is
  'Exact-message ownership review is independent of live follow-up holds; terminal history still needs an explicit decision.';

create function private.load_historical_reply_reviews(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_conversation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare thread_row app.conversations; replies_json jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id
    and auth_user_id=p_actor_auth_user_id and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  if p_conversation_id is null then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
  select * into thread_row from app.conversations where id=p_conversation_id and triage_state is not null;
  if not found then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'replyMessageId',reply.message_id,'receivedAt',reply.received_at,
    'senderAddress',(select address_snapshot from app.message_participants
      where message_id=reply.message_id and role='from' order by ordinal limit 1),
    'mailboxAddress',(select address_snapshot from app.message_participants
      where message_id=reply.message_id and role='to' order by ordinal limit 1),
    'candidates',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'enrollmentId',candidate.enrollment_id,'candidacyId',candidate.candidacy_id,
      'roleId',candidate.role_id,'roleTitle',role_row.title,'companyName',company.name,
      'candidateName',person.full_name,'enrolledAt',enrollment.enrolled_at)
      order by enrollment.enrolled_at,candidate.enrollment_id)
      from private.historical_reply_review_candidates(reply.message_id) candidate
      join app.sequence_enrollments enrollment on enrollment.id=candidate.enrollment_id
      join app.roles role_row on role_row.id=candidate.role_id
      join app.companies company on company.id=candidate.company_id
      join app.people person on person.id=candidate.person_id
      where role_row.archived_at is null and company.archived_at is null and company.status='active'),'[]'::jsonb))
    order by reply.received_at,reply.message_id),'[]'::jsonb) into replies_json
  from app.replies reply join app.messages message on message.id=reply.message_id
  where message.conversation_id=p_conversation_id and reply.match_status='unmatched'
    and private.historical_reply_review_is_pending(reply.message_id);
  return pg_catalog.jsonb_build_object('outcome','loaded','conversationId',thread_row.id,
    'triageLockVersion',thread_row.triage_lock_version,'replies',replies_json);
end
$function$;
comment on function private.load_historical_reply_reviews(uuid,uuid,uuid) is
  'Member read of every pending exact-message ownership review in a thread, including older replies in handled threads.';

create function private.review_historical_reply(
  p_actor_member_id uuid,p_actor_auth_user_id uuid,p_conversation_id uuid,p_message_id uuid,
  p_enrollment_id uuid,p_decision text,p_note text,p_expected_lock_version bigint,
  p_idempotency_key uuid,p_correlation_id uuid,p_classifier_enabled boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  reply_row app.replies; message_row app.messages; observation_row app.sending_observations;
  thread_row app.conversations; enrollment_row app.sequence_enrollments;
  candidate_row record; company_id_value uuid; inbox_id_value uuid; people_ids uuid[];
  target_id uuid; target_version bigint; command_hash text; normalized_note text;
  idempotency_row app.idempotency_records; response_json jsonb; from_address text;
  edge_id uuid; candidate_outcome text;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id
    and auth_user_id=p_actor_auth_user_id and status='active') then
    return pg_catalog.jsonb_build_object('outcome','actor_forbidden');
  end if;
  normalized_note:=nullif(pg_catalog.btrim(pg_catalog.normalize(coalesce(p_note,''),'NFC')),'');
  if p_conversation_id is null or p_message_id is null or p_expected_lock_version is null
    or p_expected_lock_version<0 or p_idempotency_key is null or p_correlation_id is null
    or p_classifier_enabled is null or p_decision is null or p_decision not in('link','dismiss')
    or (p_decision='link' and (p_enrollment_id is null or normalized_note is not null))
    or (p_decision='dismiss' and p_enrollment_id is not null)
    or pg_catalog.char_length(normalized_note)>2000 then
    return pg_catalog.jsonb_build_object('outcome','invalid_request');
  end if;
  command_hash:=pg_catalog.encode(extensions.digest(pg_catalog.jsonb_build_object(
    'command','review_historical_reply','actor',p_actor_member_id,'conversation',p_conversation_id,
    'message',p_message_id,'enrollment',p_enrollment_id,'decision',p_decision,
    'note',normalized_note,'version',p_expected_lock_version)::text,'sha256'),'hex');
  select * into idempotency_row from app.idempotency_records
    where scope='historical_reply:'||p_message_id::text and idempotency_key=p_idempotency_key::text;
  if found then
    if idempotency_row.request_hash is distinct from command_hash then
      return pg_catalog.jsonb_build_object('outcome','idempotency_conflict');
    end if;
    if idempotency_row.status='completed' then
      return idempotency_row.response_json||pg_catalog.jsonb_build_object('wasReplayed',true);
    end if;
  end if;
  select * into message_row from app.messages where id=p_message_id;
  select * into reply_row from app.replies where message_id=p_message_id;
  select * into observation_row from app.sending_observations where id=reply_row.sending_observation_id;
  if observation_row.id is null then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  select inbox.company_id,inbox.id into company_id_value,inbox_id_value
  from app.message_participants participant join app.sending_inboxes inbox on inbox.id=participant.sending_inbox_id
    and inbox.provider_connection_id=message_row.provider_connection_id
    and private.normalize_email(inbox.email::text)=observation_row.observed_mailbox_address
  where participant.message_id=p_message_id and participant.role='to' order by participant.ordinal limit 1;
  if company_id_value is null then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;

  -- The Company lane serializes ownership discovery and all candidate stop cascades.
  -- Parents precede Person/enrollment and finally thread/reply/obligation rows.
  perform 1 from app.provider_connections where id=message_row.provider_connection_id for no key update;
  perform 1 from app.companies where id=company_id_value for no key update;
  -- A concurrent identical command may have matched the reply while this lane waited.
  select * into idempotency_row from app.idempotency_records
    where scope='historical_reply:'||p_message_id::text and idempotency_key=p_idempotency_key::text;
  if found then
    if idempotency_row.request_hash is distinct from command_hash then
      return pg_catalog.jsonb_build_object('outcome','idempotency_conflict');
    end if;
    if idempotency_row.status='completed' then
      return idempotency_row.response_json||pg_catalog.jsonb_build_object('wasReplayed',true);
    end if;
  end if;
  perform 1 from app.roles where company_id=company_id_value order by id for no key update;
  perform 1 from app.campaigns where company_id=company_id_value order by id for no key update;
  perform 1 from app.provider_campaigns where company_id=company_id_value order by id for key share;
  select pg_catalog.array_agg(distinct person_id) into people_ids from (
    select candidate.person_id from private.historical_reply_review_candidates(p_message_id) candidate
    union select enrollment.person_id from app.reply_ownership_hold_obligations obligation
      join app.sequence_enrollments enrollment on enrollment.id=obligation.sequence_enrollment_id
      where obligation.message_id=p_message_id and enrollment.company_id=company_id_value) persons;
  perform 1 from app.people where id=any(people_ids) order by id for no key update;
  perform 1 from app.sending_domains where company_id=company_id_value order by id for no key update;
  perform 1 from app.sending_inboxes where company_id=company_id_value order by id for no key update;
  perform 1 from app.sending_address_ownership where company_id=company_id_value
    and person_id=any(people_ids) order by id for no key update;
  perform 1 from app.candidacies candidacy join app.roles role_row on role_row.id=candidacy.role_id
    where candidacy.person_id=any(people_ids) and role_row.company_id=company_id_value
    order by candidacy.id for update of candidacy;
  perform 1 from app.contact_methods where person_id=any(people_ids) order by id for update;
  perform 1 from app.campaign_memberships membership join app.roles role_row on role_row.id=membership.role_id
    where membership.person_id=any(people_ids) and role_row.company_id=company_id_value
    order by membership.id for update of membership;
  perform 1 from app.sequence_enrollments where company_id=company_id_value and person_id=any(people_ids)
    order by id for update;
  perform 1 from app.sequence_step_executions execution join app.sequence_enrollments enrollment
    on enrollment.id=execution.sequence_enrollment_id where enrollment.company_id=company_id_value
      and enrollment.person_id=any(people_ids) order by execution.id for update of execution;
  if p_decision='link' then
    select * into candidate_row from private.historical_reply_review_candidates(p_message_id)
      where enrollment_id=p_enrollment_id;
    if not found then return pg_catalog.jsonb_build_object('outcome','candidate_not_eligible'); end if;
    select * into enrollment_row from app.sequence_enrollments where id=p_enrollment_id;
    select conversation_id into target_id from app.enrollment_conversations where sequence_enrollment_id=p_enrollment_id;
  end if;
  perform 1 from app.conversations where id in(p_conversation_id,target_id) order by id for update;
  perform 1 from app.replies where message_id=p_message_id for update;
  select * into thread_row from app.conversations where id=p_conversation_id;
  select * into reply_row from app.replies where message_id=p_message_id;
  select * into message_row from app.messages where id=p_message_id;
  if thread_row.id is null or thread_row.triage_state is null
    or message_row.conversation_id is distinct from p_conversation_id then
    return pg_catalog.jsonb_build_object('outcome','not_found');
  end if;
  if not private.historical_reply_review_is_pending(p_message_id) then
    return pg_catalog.jsonb_build_object('outcome','not_pending');
  end if;
  if thread_row.triage_lock_version<>p_expected_lock_version then
    return pg_catalog.jsonb_build_object('outcome','triage_conflict','triageLockVersion',thread_row.triage_lock_version,
      'lastActorDisplayName',private.triage_member_display_name(thread_row.triage_last_actor_member_id));
  end if;
  if exists(select 1 from app.companies where id=company_id_value and (status<>'active' or archived_at is not null)) then
    return pg_catalog.jsonb_build_object('outcome','owner_inactive');
  end if;

  if p_decision='link' then
    if exists(select 1 from app.roles where id=candidate_row.role_id and archived_at is not null) then
      return pg_catalog.jsonb_build_object('outcome','owner_inactive');
    end if;
  end if;
  -- Provider thread binding can move an enrollment mapping without the ownership lane.
  -- Refuse a changed target before any review effect; never acquire a replacement out of order.
  if p_decision='link' and (
    target_id is distinct from (select conversation_id from app.enrollment_conversations where sequence_enrollment_id=p_enrollment_id)
    or (target_id is not null and not exists(select 1 from app.conversations where id=target_id))) then
    return pg_catalog.jsonb_build_object('outcome','triage_conflict','triageLockVersion',thread_row.triage_lock_version,
      'lastActorDisplayName',private.triage_member_display_name(thread_row.triage_last_actor_member_id));
  end if;
  perform private.resolve_reply_ownership_hold_obligations(p_message_id,p_actor_member_id);
  if p_decision='dismiss' then
    insert into app.triage_edge_cases(reply_message_id,candidacy_id,type,status,details_json,assigned_member_id,resolved_at)
      values(p_message_id,null,'not_a_candidate','resolved',pg_catalog.jsonb_build_object('detail',normalized_note),
        p_actor_member_id,pg_catalog.transaction_timestamp()) returning id into edge_id;
    update app.replies set triage_status='handled',handled_at=pg_catalog.transaction_timestamp(),
      handled_by_member_id=p_actor_member_id,close_outcome='dismissed',
      first_opened_at=coalesce(first_opened_at,pg_catalog.transaction_timestamp()) where message_id=p_message_id;
    -- Reviewing an older message does not overwrite the newest message's closing facts.
    -- Older pending reviews remain available on a handled thread.
    if p_message_id=(select r.message_id from app.replies r join app.messages m on m.id=r.message_id
      where m.conversation_id=p_conversation_id order by r.received_at desc,r.message_id desc limit 1) then
      target_version:=private.close_triage_thread_internal(p_conversation_id,p_message_id,'dismissed',
        p_actor_member_id,case when normalized_note is not null then pg_catalog.left(normalized_note,200) end,
        case when normalized_note is not null then 'text' end);
    else
      update app.conversations set triage_lock_version=triage_lock_version+1,
        triage_last_actor_member_id=p_actor_member_id,updated_at=pg_catalog.transaction_timestamp()
        where id=p_conversation_id returning triage_lock_version into target_version;
    end if;
    target_id:=p_conversation_id;
  else
    if target_id is null then
      select ensured.conversation_id into target_id from private.ensure_enrollment_conversation(p_enrollment_id,p_correlation_id) ensured;
    end if;
    select address_snapshot into from_address from app.message_participants
      where message_id=p_message_id and role='from' order by ordinal limit 1;
    update app.messages set conversation_id=target_id,company_id=candidate_row.company_id,
      role_id=candidate_row.role_id,candidacy_id=candidate_row.candidacy_id,person_id=candidate_row.person_id
      where id=p_message_id;
    update app.replies set match_status='manually_matched',campaign_id=candidate_row.campaign_id,
      linked_from_address=private.normalize_email(from_address),
      triage_accepted_at=coalesce(triage_accepted_at,pg_catalog.transaction_timestamp()),
      triage_accepted_by_member_id=case when triage_accepted_at is null then p_actor_member_id else triage_accepted_by_member_id end,
      triage_accept_actor=case when triage_accepted_at is null then 'member'::app.actor_kind else triage_accept_actor end
      where message_id=p_message_id;
    if target_id<>p_conversation_id then
      if not exists(select 1 from app.messages where conversation_id=p_conversation_id) then
        delete from app.conversations where id=p_conversation_id;
      else
        update app.conversations set last_inbound_at=(select pg_catalog.max(r.received_at)
          from app.replies r join app.messages m on m.id=r.message_id where m.conversation_id=p_conversation_id),
          triage_lock_version=triage_lock_version+1,triage_last_actor_member_id=p_actor_member_id,
          updated_at=pg_catalog.transaction_timestamp() where id=p_conversation_id;
      end if;
    end if;
    perform * from private.apply_reply_stop_cascade(p_enrollment_id,reply_row.received_at,p_correlation_id);
    perform * from private.transition_candidate(candidate_row.candidacy_id,'replied','member',p_actor_member_id,
      null,null,null,'reply',p_message_id,null,null,reply_row.received_at,p_correlation_id,null,'{}'::jsonb);
    perform * from private.request_reply_classification_internal(p_message_id,'intake',null,p_classifier_enabled,p_correlation_id,null);
    update app.conversations set triage_lock_version=triage_lock_version+1,
      triage_last_actor_member_id=p_actor_member_id,updated_at=pg_catalog.transaction_timestamp()
      where id=target_id returning triage_lock_version into target_version;
  end if;
  perform * from private.complete_operator_task('sending_unattributed_inbound:'||observation_row.id::text,
    case when p_decision='link' then 'completed' else 'dismissed' end,
    case when p_decision='link' then 'reply_linked' else 'reply_dismissed' end,p_correlation_id);
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
    values('triage.historical_reply_reviewed','reply',p_message_id,'member',p_actor_member_id,p_correlation_id,
      pg_catalog.jsonb_build_object('decision',p_decision,'enrollmentId',p_enrollment_id,
        'sourceConversationId',p_conversation_id,'targetConversationId',target_id,'edgeCaseId',edge_id),
      pg_catalog.transaction_timestamp());
  response_json:=pg_catalog.jsonb_build_object('outcome','reviewed','conversationId',target_id,
    'triageLockVersion',target_version,'wasReplayed',false,'decision',p_decision);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,
    response_json,started_at,completed_at,expires_at) values('historical_reply:'||p_message_id::text,
      p_idempotency_key::text,command_hash,'completed','reply',p_message_id,response_json,
      pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '24 hours');
  return response_json;
end
$function$;
comment on function private.review_historical_reply(uuid,uuid,uuid,uuid,uuid,text,text,bigint,uuid,uuid,boolean) is
  'Member CAS/idempotent exact-message dismissal or exact historical-enrollment link. Resolves only that reply, persists audit and stop/classification intent, never resumes sending.';

revoke all on function private.historical_reply_review_candidates(uuid),
  private.historical_reply_review_is_pending(uuid),
  private.load_historical_reply_reviews(uuid,uuid,uuid),
  private.review_historical_reply(uuid,uuid,uuid,uuid,uuid,text,text,bigint,uuid,uuid,boolean)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.load_historical_reply_reviews(uuid,uuid,uuid),
  private.review_historical_reply(uuid,uuid,uuid,uuid,uuid,text,text,bigint,uuid,uuid,boolean) to provena_web;


-- A late reply to a terminal predecessor still stops the Person's live siblings.
-- Its historical membership may now be shared with a successor, so only a live source completes it.
DO $cascade$
declare definition text; old_fragment text; new_fragment text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.apply_reply_stop_cascade(uuid,timestamptz,uuid)'::pg_catalog.regprocedure);
  old_fragment:='  where member.id = enrollment_row.campaign_membership_id;';
  new_fragment:=$new$  where member.id = enrollment_row.campaign_membership_id
    and enrollment_row.status in ('pending','active','stopping','paused');$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))/pg_catalog.length(old_fragment)<>1 then
    raise exception 'Historical reply cascade anchor missing';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end
$cascade$;

-- An old caller must not choose the newest enrollment implicitly for an ambiguous reply.
DO $legacy$
declare definition text; old_fragment text; new_fragment text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.link_unmatched_reply(uuid,uuid,uuid,uuid,bigint,uuid,uuid,boolean)'::pg_catalog.regprocedure);
  old_fragment:=E'    exit when attempt = 2;';
  new_fragment:=$new$    if private.historical_reply_review_is_pending(p_reply_message_id)
      or exists(select 1 from app.replies where message_id=p_reply_message_id and close_outcome='dismissed') then
      return query select 'membership_not_eligible'::text,null::bigint,null::text,null::uuid,false;
      return;
    end if;

    exit when attempt = 2;$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))/pg_catalog.length(old_fragment)<>1 then
    raise exception 'Historical link guard anchor missing';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end
$legacy$;

-- A single reviewed reply must not carry another message's closing facts when it moves.
DO $fold$
declare definition text; old_fragment text; new_fragment text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.fold_triage_thread_on_message_move()'::pg_catalog.regprocedure);
  old_fragment:=E'  if target_row.triage_state is null then';
  new_fragment:=$new$  if old.candidacy_id is null and new.candidacy_id is not null
    and private.historical_reply_review_is_pending(new.id) then
    source_row.triage_state:='unread';
    source_row.last_inbound_at:=moved_received_at;
    source_row.handled_at:=null; source_row.handled_by_member_id:=null;
    source_row.close_outcome:=null; source_row.close_reason_summary:=null; source_row.close_reason_source:=null;
    source_row.reopened_at:=null; source_row.reopened_from_outcome:=null;
    source_row.first_opened_at:=null; source_row.first_opened_by_member_id:=null;
  end if;
  if target_row.triage_state is null then$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))/pg_catalog.length(old_fragment)<>1 then
    raise exception 'Historical message fold anchor missing';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end
$fold$;

create function private.historical_reply_review_conversation_is_pending(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists(select 1 from app.messages message
    where message.conversation_id=p_conversation_id
      and private.historical_reply_review_is_pending(message.id));
$function$;
comment on function private.historical_reply_review_conversation_is_pending(uuid) is
  'Pending exact-message review keeps a handled thread discoverable without reopening its latest reply or clearing its closing facts.';
revoke all on function private.historical_reply_review_conversation_is_pending(uuid)
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
    provena_web,provena_worker,provena_release_operator,provena_backup;

DO $pending_review_inbox$
declare definition text; old_fragment text; new_fragment text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.load_triage_inbox(uuid,uuid,text,text,uuid,uuid,text,boolean,jsonb,integer)'::pg_catalog.regprocedure);
  old_fragment:='where (p_include_closed or thread.triage_state <> ''handled'')';
  new_fragment:='where (p_include_closed or thread.triage_state <> ''handled'' or private.historical_reply_review_conversation_is_pending(thread.conversation_id))';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))/pg_catalog.length(old_fragment)<>1 then
    raise exception 'Historical review inbox closed filter anchor missing';
  end if;
  definition:=pg_catalog.replace(definition,old_fragment,new_fragment);
  old_fragment:='limit 1))) as row_json';
  new_fragment:=$new$limit 1))) || case when private.historical_reply_review_conversation_is_pending(page.conversation_id)
            then '{"pendingHistoricalReplyReview":true}'::jsonb else '{}'::jsonb end as row_json$new$;
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))/pg_catalog.length(old_fragment)<>1 then
    raise exception 'Historical review inbox row anchor missing';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);

  definition:=pg_catalog.pg_get_functiondef('private.load_triage_counts(uuid,uuid,text,uuid,uuid,text)'::pg_catalog.regprocedure);
  old_fragment:='and conversation.triage_state <> ''handled''';
  new_fragment:='and (conversation.triage_state <> ''handled'' or private.historical_reply_review_conversation_is_pending(conversation.id))';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))/pg_catalog.length(old_fragment)<>1 then
    raise exception 'Historical review count anchor missing';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);

  definition:=pg_catalog.pg_get_functiondef('private.load_triage_badge(uuid,uuid)'::pg_catalog.regprocedure);
  old_fragment:='or (conversation.status = ''unmatched'' and conversation.triage_state <> ''handled''))';
  new_fragment:='or (conversation.status = ''unmatched'' and conversation.triage_state <> ''handled'') or private.historical_reply_review_conversation_is_pending(conversation.id))';
  if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,old_fragment,'')))/pg_catalog.length(old_fragment)<>1 then
    raise exception 'Historical review badge anchor missing';
  end if;
  execute pg_catalog.replace(definition,old_fragment,new_fragment);
end
$pending_review_inbox$;

DO $check$
begin
  if pg_catalog.to_regprocedure('private.review_historical_reply(uuid,uuid,uuid,uuid,uuid,text,text,bigint,uuid,uuid,boolean)') is null
    or pg_catalog.to_regclass('app.reply_ownership_hold_obligations') is null then
    raise exception 'Historical reply review dependencies missing';
  end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261114223831','20261114223831',null);
reset search_path;
reset role;
commit;
