begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

create function private.linkedin_reply_normalized_body(p_body text) returns text
language sql immutable security definer set search_path='' as $function$
  select case when body.normalized<>'' and pg_catalog.char_length(body.normalized)<=4000 and body.normalized !~ '[\x01-\x09\x0b-\x1f\x7f]'
    then body.normalized end
  from (select pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(pg_catalog.normalize(p_body,'NFC'),E'\r\n',E'\n'),E'\r',E'\n'),E' \n') as normalized) body;
$function$;
comment on function private.linkedin_reply_normalized_body(text) is 'The one LinkedIn reply text form: NFC, CRLF and lone CR as LF, outer spaces and newlines trimmed, 1 to 4000 characters, no control character but LF. Null when invalid. Sends store it and provider echoes are compared in it.';

create table app.linkedin_triage_replies (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid not null,
  candidacy_id uuid not null,
  person_id uuid not null,
  conversation_id uuid not null,
  poll_id uuid not null,
  sender_account_id uuid not null,
  physical_sender_id uuid not null,
  provider_connection_id uuid not null,
  provider_workspace_id text not null,
  provider_account_id text not null,
  provider_conversation_id text not null,
  body_text text not null,
  expected_latest_message_id uuid,
  author_member_id uuid not null,
  idempotency_key uuid not null,
  outbox_event_id uuid not null,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  state text not null default 'queued',
  refusal_code text,
  failure_code text,
  unknown_code text,
  unknown_at timestamptz,
  claim_token uuid,
  claim_generation bigint not null default 0,
  lease_expires_at timestamptz,
  possible_dispatch_at timestamptz,
  accepted_at timestamptz,
  confirmed_at timestamptz,
  sent_message_id uuid,
  echo_observation_id uuid,
  completed_at timestamptz,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  active_conversation_id uuid generated always as (case when state in ('queued','claimed','dispatching','unknown') then conversation_id end) stored,
  constraint linkedin_triage_replies_pkey primary key(id),
  constraint linkedin_triage_replies_outbox_event_key unique(outbox_event_id),
  constraint linkedin_triage_replies_sent_message_key unique(sent_message_id),
  constraint linkedin_triage_replies_echo_observation_key unique(echo_observation_id),
  constraint linkedin_triage_replies_company_fkey foreign key(company_id) references app.companies(id) on delete restrict,
  constraint linkedin_triage_replies_role_fkey foreign key(role_id,company_id) references app.roles(id,company_id) on delete restrict,
  constraint linkedin_triage_replies_candidacy_fkey foreign key(candidacy_id,person_id) references app.candidacies(id,person_id) on delete restrict,
  constraint linkedin_triage_replies_conversation_fkey foreign key(conversation_id,company_id,role_id,candidacy_id) references app.conversations(id,company_id,role_id,candidacy_id) on delete restrict,
  constraint linkedin_triage_replies_poll_fkey foreign key(poll_id) references app.linkedin_inbox_polls(id) on delete restrict,
  constraint linkedin_triage_replies_account_fkey foreign key(sender_account_id,company_id) references app.linkedin_sender_accounts(id,company_id) on delete restrict,
  constraint linkedin_triage_replies_sender_fkey foreign key(physical_sender_id) references app.linkedin_physical_senders(id) on delete restrict,
  constraint linkedin_triage_replies_connection_fkey foreign key(provider_connection_id) references app.provider_connections(id) on delete restrict,
  constraint linkedin_triage_replies_author_fkey foreign key(author_member_id) references app.members(id) on delete restrict,
  constraint linkedin_triage_replies_outbox_event_fkey foreign key(outbox_event_id) references app.outbox_events(id) on delete restrict,
  constraint linkedin_triage_replies_sent_message_fkey foreign key(sent_message_id) references app.messages(id) on delete restrict,
  constraint linkedin_triage_replies_echo_observation_fkey foreign key(echo_observation_id) references app.linkedin_message_observations(id) on delete restrict,
  constraint linkedin_triage_replies_state_check check(state in ('queued','claimed','dispatching','accepted','confirmed','unknown','unresolved','refused','failed')),
  constraint linkedin_triage_replies_body_check check(private.linkedin_reply_normalized_body(body_text) is not distinct from body_text),
  constraint linkedin_triage_replies_provider_ids_check check(provider_account_id ~ '^[1-9][0-9]{0,18}$' and provider_workspace_id ~ '^[1-9][0-9]{0,18}$'
    and pg_catalog.length(provider_conversation_id) between 1 and 4096),
  constraint linkedin_triage_replies_claim_check check((claim_token is null)=(lease_expires_at is null)
    and (claim_token is not null)=(state in ('claimed','dispatching')) and claim_generation>=0 and (state='queued' or claim_generation>0 or state='refused')),
  constraint linkedin_triage_replies_dispatch_check check((possible_dispatch_at is null)=(state in ('queued','claimed','refused'))),
  constraint linkedin_triage_replies_refusal_check check((state='refused')=(refusal_code is not null) and (refusal_code is null or refusal_code in (
    'thread_binding_unproven','history_unavailable','original_sender_unavailable','sender_incident_open','person_suppressed',
    'inbound_unreviewed','thread_contested','authority_unavailable','send_expired','thread_changed'))),
  constraint linkedin_triage_replies_failure_check check((state='failed')=(failure_code is not null) and (failure_code is null or failure_code in (
    'heyreach_reply_configuration_unavailable','heyreach_reply_input_invalid','heyreach_reply_deadline_expired_before_call',
    'provider_unauthorized','provider_not_found','provider_conflict','provider_rate_limited','provider_request_invalid'))),
  constraint linkedin_triage_replies_unknown_check check((unknown_code is null)=(unknown_at is null)
    and (state not in ('unknown','unresolved') or unknown_code is not null)
    and (unknown_code is null or state in ('unknown','unresolved','confirmed'))
    and (unknown_code is null or unknown_code in ('provider_timeout','provider_unavailable','provider_response_malformed','lease_lapsed'))),
  constraint linkedin_triage_replies_accepted_check check((state<>'accepted' or (accepted_at is not null and sent_message_id is not null))
    and (accepted_at is null or state in ('accepted','confirmed'))),
  constraint linkedin_triage_replies_confirmed_check check((state='confirmed')=(confirmed_at is not null) and (state='confirmed')=(echo_observation_id is not null)
    and (state<>'confirmed' or sent_message_id is not null) and (sent_message_id is null or state in ('accepted','confirmed'))),
  constraint linkedin_triage_replies_completion_check check((completed_at is not null)=(state in ('confirmed','refused','failed')))
);
comment on table app.linkedin_triage_replies is 'Member-authored LinkedIn reply intent from Triage. Freezes the exact text and the original verified physical sender, provider account and existing provider conversation from the bound inbox poll; never the browser identity or the Role''s current sender. Possible dispatch is durable before the provider request, and only the inbox echo confirms delivery.';
comment on column app.linkedin_triage_replies.possible_dispatch_at is 'Set once, in its own committed transaction, before the provider request may start. A send carrying it is never claimed or dispatched again.';
comment on column app.linkedin_triage_replies.active_conversation_id is 'The conversation while the send may still reach the candidate unseen (queued, claimed, dispatching, unknown). Prisma reads a partial unique index as total, so the one-live-send rule keys on a generated column.';
comment on column app.linkedin_triage_replies.unknown_code is 'Why the send may have been sent without proof. Kept once set, including after an echo confirms it.';
comment on column app.linkedin_triage_replies.company_id is 'Frozen bound-poll scope snapshot.';
comment on column app.linkedin_triage_replies.expected_latest_message_id is 'The newest message the Member saw when writing, verified at request time; null when the thread had none. A later inbound message refuses dispatch as thread_changed. No foreign key: a frozen snapshot, never a lock edge to messages.';
create unique index linkedin_triage_replies_one_live_key on app.linkedin_triage_replies(active_conversation_id);
create index linkedin_triage_replies_conversation_created_idx on app.linkedin_triage_replies(conversation_id,created_at desc,id desc);
create index linkedin_triage_replies_echo_idx on app.linkedin_triage_replies(poll_id,possible_dispatch_at,id) where echo_observation_id is null and state in ('dispatching','accepted','unknown','unresolved');
create index linkedin_triage_replies_unsettled_idx on app.linkedin_triage_replies(state,created_at,id) where state in ('queued','claimed','dispatching','accepted','unknown');
create index linkedin_triage_replies_author_idx on app.linkedin_triage_replies(author_member_id);
create index linkedin_triage_replies_account_idx on app.linkedin_triage_replies(sender_account_id);

alter table app.linkedin_triage_replies enable row level security;
revoke all on app.linkedin_triage_replies from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.linkedin_triage_replies to provena_backup;
create policy backup_select on app.linkedin_triage_replies for select to provena_backup using(true);

create function private.protect_linkedin_triage_reply() returns trigger
language plpgsql security definer set search_path='' as $function$
begin
  if tg_op='DELETE' then raise exception using errcode='55000',message='LinkedIn Triage replies are retained'; end if;
  if (new.id,new.company_id,new.role_id,new.candidacy_id,new.person_id,new.conversation_id,new.poll_id,new.sender_account_id,new.physical_sender_id,
      new.provider_connection_id,new.provider_workspace_id,new.provider_account_id,new.provider_conversation_id,new.body_text,new.expected_latest_message_id,new.author_member_id,
      new.idempotency_key,new.outbox_event_id,new.correlation_id,new.created_at)
    is distinct from (old.id,old.company_id,old.role_id,old.candidacy_id,old.person_id,old.conversation_id,old.poll_id,old.sender_account_id,old.physical_sender_id,
      old.provider_connection_id,old.provider_workspace_id,old.provider_account_id,old.provider_conversation_id,old.body_text,old.expected_latest_message_id,old.author_member_id,
      old.idempotency_key,old.outbox_event_id,old.correlation_id,old.created_at)
  then raise exception using errcode='55000',message='A LinkedIn Triage reply intent is frozen'; end if;
  if old.state in ('confirmed','refused','failed') then raise exception using errcode='55000',message='A settled LinkedIn Triage reply cannot change'; end if;
  if (old.possible_dispatch_at is not null and new.possible_dispatch_at is distinct from old.possible_dispatch_at)
    or (old.unknown_at is not null and (new.unknown_at,new.unknown_code) is distinct from (old.unknown_at,old.unknown_code))
    or (old.accepted_at is not null and new.accepted_at is distinct from old.accepted_at)
    or (old.sent_message_id is not null and new.sent_message_id is distinct from old.sent_message_id)
    or new.claim_generation<old.claim_generation
  then raise exception using errcode='55000',message='LinkedIn Triage reply evidence cannot be cleared or rewritten'; end if;
  if not ((old.state='queued' and new.state in ('claimed','refused'))
    or (old.state='claimed' and new.state in ('queued','dispatching','refused'))
    or (old.state='claimed' and new.state='claimed' and new.claim_generation>old.claim_generation)
    or (old.state='dispatching' and new.state in ('accepted','failed','unknown','confirmed'))
    or (old.state='accepted' and new.state='confirmed')
    or (old.state='unknown' and new.state in ('confirmed','unresolved'))
    or (old.state='unresolved' and new.state='confirmed'))
  then raise exception using errcode='55000',message='A LinkedIn Triage reply cannot move to that state'; end if;
  return new;
end
$function$;
comment on function private.protect_linkedin_triage_reply() is 'Frozen intent, forward-only states, no delete, and possible-dispatch evidence that can never be cleared. A send past the possible-dispatch mark can never be claimed again, which is what never resent rests on.';
create trigger linkedin_triage_replies_protected before update or delete on app.linkedin_triage_replies for each row execute function private.protect_linkedin_triage_reply();

create function private.linkedin_manual_reply_authority_is_current(p_poll_id uuid,p_author_member_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select false;
$function$;
comment on function private.linkedin_manual_reply_authority_is_current(uuid,uuid) is 'Whether the hiring manager''s standing authority covers a CPL writing as them on this thread. Deliberately false until that authority is recorded (PRO-616), so no reply dispatches even with the runtime gate on.';

create function private.linkedin_triage_reply_poll(p_conversation_id uuid) returns uuid
language sql stable security definer set search_path='' as $function$
  select case when pg_catalog.count(*)=1 then (pg_catalog.array_agg(poll.id))[1] end
  from app.linkedin_inbox_polls poll where poll.conversation_id=p_conversation_id and poll.mode='thread';
$function$;
comment on function private.linkedin_triage_reply_poll(uuid) is 'The one thread-bound inbox poll whose retained evidence proves the original sender account and provider conversation of a LinkedIn Triage thread. Null when none or several.';

create function private.linkedin_triage_latest_message(p_conversation_id uuid) returns uuid
language sql stable security definer set search_path='' as $function$
  select message.id from app.messages message where message.conversation_id=p_conversation_id order by message.occurred_at desc,message.id desc limit 1;
$function$;
comment on function private.linkedin_triage_latest_message(uuid) is 'The newest message a composer saw; a reply written against an older one is refused as thread_changed.';

create function private.linkedin_triage_inbound_after(p_conversation_id uuid,p_message_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.messages message
    left join app.messages seen on seen.id=p_message_id
    where message.conversation_id=p_conversation_id and message.direction='inbound'
      and (p_message_id is null or (message.occurred_at,message.id)>(seen.occurred_at,seen.id)));
$function$;
comment on function private.linkedin_triage_inbound_after(uuid,uuid) is 'Whether the candidate wrote after the message a reply was written against, in the request door''s occurred_at then id order. Outbound echoes and Member messages never count.';

create function private.linkedin_reply_inbound_unreviewed(p_poll_id uuid) returns boolean
language sql stable security definer set search_path='' as $function$
  select exists(select 1 from app.linkedin_inbox_polls poll
    join app.linkedin_inbox_polls scoped on scoped.provider_account_id=poll.provider_account_id and scoped.profile_url=poll.profile_url
    join app.linkedin_message_observations observation on observation.poll_id=scoped.id and observation.direction<>'outbound'
    left join app.linkedin_inbound_dispositions disposition on disposition.observation_id=observation.id
    where poll.id=p_poll_id and (disposition.observation_id is null or (disposition.disposition='quarantined'
      and not exists(select 1 from app.linkedin_reply_quarantine_resolutions resolution where resolution.observation_id=disposition.observation_id))));
$function$;
comment on function private.linkedin_reply_inbound_unreviewed(uuid) is 'A non-ME observation on this sender/profile (this poll or a contesting one) that is undisposed or quarantined without a Member resolution. As with linkedin_inbound_is_unsettled, a resolved quarantine no longer blocks.';

create function private.linkedin_triage_reply_refusal(p_conversation_id uuid,p_person_id uuid,p_author_member_id uuid) returns text
language plpgsql stable security definer set search_path='' as $function$
declare
  conversation_row app.conversations%rowtype;
  poll_row app.linkedin_inbox_polls%rowtype;
  account_row app.linkedin_sender_accounts%rowtype;
begin
  select * into conversation_row from app.conversations where id=p_conversation_id;
  select * into poll_row from app.linkedin_inbox_polls where id=private.linkedin_triage_reply_poll(p_conversation_id);
  if poll_row.id is null or conversation_row.id is null or conversation_row.channel<>'linkedin'
    or conversation_row.external_thread_id is distinct from poll_row.external_thread_id
    or conversation_row.provider_connection_id is distinct from poll_row.provider_connection_id
    or conversation_row.company_id is distinct from poll_row.company_id or conversation_row.role_id is distinct from poll_row.role_id
    or conversation_row.candidacy_id is distinct from poll_row.candidacy_id
    or not exists(select 1 from app.enrollment_conversations mapping where mapping.sequence_enrollment_id=poll_row.enrollment_id and mapping.conversation_id=p_conversation_id)
    or exists(select 1 from app.enrollment_conversations other where other.conversation_id=p_conversation_id and other.sequence_enrollment_id<>poll_row.enrollment_id)
    or p_person_id is distinct from (select enrollment.person_id from app.sequence_enrollments enrollment where enrollment.id=poll_row.enrollment_id)
  then return 'thread_binding_unproven'; end if;
  if poll_row.hold_reasons && array['thread_conflict','message_conflict','boundary_conflict']::text[] then return 'history_unavailable'; end if;
  select * into account_row from app.linkedin_sender_accounts where id=poll_row.sender_account_id;
  if not coalesce(private.linkedin_inbox_scope_is_usable(poll_row.id,poll_row.provider_workspace_id)
    and account_row.status='connected' and account_row.health_checked_at>pg_catalog.clock_timestamp()-interval '30 minutes'
    and account_row.physical_sender_id=poll_row.physical_sender_id and account_row.provider_account_id=poll_row.provider_account_id
    and account_row.provider_connection_id=poll_row.provider_connection_id,false)
  then return 'original_sender_unavailable'; end if;
  if exists(select 1 from app.linkedin_sender_incidents incident where incident.sender_account_id=poll_row.sender_account_id and incident.resolved_at is null) then return 'sender_incident_open'; end if;
  if private.find_person_suppression(poll_row.company_id,p_person_id) is not null
    or exists(select 1 from app.company_suppressions suppression
      join app.company_suppression_identifiers identifier on identifier.suppression_id=suppression.id
      where suppression.company_id=poll_row.company_id and suppression.is_active and identifier.kind='linkedin_url'
        and identifier.normalized_value=private.normalize_linkedin_url(poll_row.profile_url))
  then return 'person_suppressed'; end if;
  if private.linkedin_reply_inbound_unreviewed(poll_row.id) then return 'inbound_unreviewed'; end if;
  if private.linkedin_thread_contest_start(poll_row.id) is not null then return 'thread_contested'; end if;
  if not coalesce(private.linkedin_manual_reply_authority_is_current(poll_row.id,p_author_member_id),false) then return 'authority_unavailable'; end if;
  return null;
end
$function$;
comment on function private.linkedin_triage_reply_refusal(uuid,uuid,uuid) is 'Shared reply admission, at request and again under the possible-dispatch fence. Requires the unique uncontested thread binding, readable history, the original verified sender account healthy and unchanged with no open incident, no Company suppression (Person or exact LinkedIn URL), no unreviewed inbound and current hiring-manager authority. Never reads the Role''s current sender, never falls back to another account and deliberately ignores D14 outreach conflicts, calendars, campaign state and email.';

create function private.create_linkedin_triage_reply_message(p_send_id uuid,p_at timestamptz,p_delivered boolean) returns uuid
language plpgsql volatile security definer set search_path='' as $function$
declare send_row app.linkedin_triage_replies%rowtype; message_id_value uuid:=pg_catalog.gen_random_uuid();
begin
  select * into send_row from app.linkedin_triage_replies where id=p_send_id;
  insert into app.messages(id,conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,sender_member_id,subject,body_text,
    external_message_id,provider_connection_id,delivery_status,accepted_at,sent_at,delivered_at,occurred_at)
  values(message_id_value,send_row.conversation_id,send_row.company_id,send_row.role_id,send_row.candidacy_id,send_row.person_id,'linkedin','outbound','member'::app.actor_kind,
    send_row.author_member_id,null,send_row.body_text,null,send_row.provider_connection_id,case when p_delivered then 'delivered' else 'sent' end,
    case when p_delivered then null else p_at end,p_at,case when p_delivered then p_at end,p_at);
  update app.conversations set last_message_at=greatest(coalesce(last_message_at,p_at),p_at),updated_at=pg_catalog.transaction_timestamp() where id=send_row.conversation_id;
  return message_id_value;
end
$function$;
comment on function private.create_linkedin_triage_reply_message(uuid,timestamptz,boolean) is 'The one canonical message for a LinkedIn Triage reply, authored by the Member who wrote it. Caller holds the conversation and the send.';

create function private.reconcile_linkedin_reply_echo(p_observation_id uuid,p_poll_id uuid,p_fact jsonb) returns uuid
language plpgsql volatile security definer set search_path='' as $function$
declare
  send_row app.linkedin_triage_replies%rowtype;
  poll_row app.linkedin_inbox_polls%rowtype;
  body_value text:=private.linkedin_reply_normalized_body(p_fact->>'body');
  occurred_value timestamptz:=(p_fact->>'occurredAt')::timestamptz;
  message_id_value uuid;
begin
  -- Caller (inbox settlement) holds the poll and then the conversation; the send is locked last.
  if body_value is null then return null; end if;
  select * into poll_row from app.linkedin_inbox_polls where id=p_poll_id;
  select * into send_row from app.linkedin_triage_replies send
  where send.poll_id=p_poll_id and send.provider_account_id=poll_row.provider_account_id and send.provider_conversation_id=poll_row.external_thread_id
    and send.state in ('dispatching','accepted','unknown','unresolved') and send.echo_observation_id is null and send.body_text=body_value
    and occurred_value>=send.possible_dispatch_at-interval '5 minutes' and occurred_value<=send.possible_dispatch_at+interval '7 days'
  order by send.possible_dispatch_at,send.id limit 1 for update;
  if send_row.id is null then return null; end if;
  if send_row.sent_message_id is not null then
    message_id_value:=send_row.sent_message_id;
    update app.messages set delivery_status='delivered',delivered_at=occurred_value where id=message_id_value;
  else
    message_id_value:=private.create_linkedin_triage_reply_message(send_row.id,occurred_value,true);
  end if;
  update app.linkedin_triage_replies set state='confirmed',confirmed_at=pg_catalog.clock_timestamp(),echo_observation_id=p_observation_id,sent_message_id=message_id_value,
    claim_token=null,lease_expires_at=null,completed_at=pg_catalog.clock_timestamp(),updated_at=pg_catalog.clock_timestamp()
  where id=send_row.id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.triage_reply_confirmed','linkedin_triage_reply',send_row.id,'system',send_row.correlation_id,
    pg_catalog.jsonb_build_object('fromState',send_row.state,'observationId',p_observation_id,'messageId',message_id_value),pg_catalog.transaction_timestamp());
  return message_id_value;
end
$function$;
comment on function private.reconcile_linkedin_reply_echo(uuid,uuid,jsonb) is 'Settle a provider ME echo into the Triage reply it proves: same poll, provider account and conversation, equal normalized text, inside [possible dispatch - 5 minutes, + 7 days]; the oldest possible dispatch wins. Reuses the accepted message or creates the Member message, so one send never yields two messages. Null leaves the echo to the provider-message path.';

do $settle_echo$
declare
  definition_value text;
  insert_anchor text:='        insert into app.messages(conversation_id,company_id,role_id,candidacy_id,person_id,channel,direction,sender_actor_kind,sender_provider_connection_id,';
  returning_anchor text:=$anchor$        returning id into canonical_message_id;
$anchor$;
begin
  definition_value:=pg_catalog.pg_get_functiondef('private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,insert_anchor,'')))/pg_catalog.length(insert_anchor)<>1
    or (pg_catalog.length(definition_value)-pg_catalog.length(pg_catalog.replace(definition_value,returning_anchor,'')))/pg_catalog.length(returning_anchor)<>1
  then raise exception 'LinkedIn inbox echo anchor changed'; end if;
  definition_value:=pg_catalog.replace(definition_value,insert_anchor,$new$        canonical_message_id:=private.reconcile_linkedin_reply_echo(observation_id,poll_row.id,fact);
        if canonical_message_id is null then
$new$||insert_anchor);
  definition_value:=pg_catalog.replace(definition_value,returning_anchor,returning_anchor||$new$        end if;
$new$);
  execute definition_value;
end
$settle_echo$;
comment on function private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb) is 'Fence one exact original thread page, retain strictly post-boundary observations and canonicalize only proven ME ordinary text: an echo of a LinkedIn Triage reply settles into that reply''s Member message, any other ME text becomes a provider message. No inbound/reply/Triage inference. Stable identities deduplicate forever; contradictions hold without overwriting content or releasing outreach ownership.';

create function private.request_linkedin_triage_reply(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_conversation_id uuid,p_expected_lock_version bigint,
  p_expected_latest_message_id uuid,p_body_text text,p_idempotency_key uuid,p_correlation_id uuid,p_reply_enabled boolean) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare
  thread_record app.conversations%rowtype;
  poll_row app.linkedin_inbox_polls%rowtype;
  receipt app.idempotency_records%rowtype;
  latest_reply_id uuid;
  latest_message_id uuid;
  body_value text;
  scope_value text;
  command_hash text;
  person_id_value uuid;
  refusal text;
  active_send_id uuid;
  response_value jsonb;
  created_send_id uuid:=pg_catalog.gen_random_uuid();
  created_outbox_id uuid:=pg_catalog.gen_random_uuid();
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_conversation_id is null or p_expected_lock_version is null or p_expected_lock_version<0 or p_body_text is null
    or p_idempotency_key is null or p_correlation_id is null or p_reply_enabled is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  body_value:=private.linkedin_reply_normalized_body(p_body_text);
  if body_value is null then return '{"outcome":"invalid_body"}'::jsonb; end if;
  select * into thread_record from app.conversations where id=p_conversation_id and triage_state is not null;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  if thread_record.channel<>'linkedin' then return '{"outcome":"channel_unsupported"}'::jsonb; end if;
  -- Triage thread order: candidacy (update, so replies on sibling threads
  -- serialise), conversation, latest reply.
  select lock_row.latest_reply_message_id into latest_reply_id from private.lock_triage_thread(p_conversation_id,'update') lock_row;
  if not found or latest_reply_id is null or not private.triage_thread_owner_is_live(p_conversation_id) then return '{"outcome":"not_found"}'::jsonb; end if;
  select * into thread_record from app.conversations where id=p_conversation_id;
  scope_value:='linkedin_triage_reply:'||p_conversation_id::text;
  command_hash:=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object('command','request_linkedin_triage_reply',
    'actorMemberId',p_actor_member_id,'conversationId',p_conversation_id,'expectedLockVersion',p_expected_lock_version,
    'expectedLatestMessageId',p_expected_latest_message_id,
    'bodySha256',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body_value,'UTF8')),'hex'))::text,'UTF8')),'hex');
  select * into receipt from app.idempotency_records where scope=scope_value and idempotency_key=p_idempotency_key::text for update;
  if found then
    if receipt.request_hash is distinct from command_hash then return '{"outcome":"idempotency_conflict"}'::jsonb; end if;
    return receipt.response_json||'{"replayed":true}'::jsonb;
  end if;
  if thread_record.status='unmatched' then return '{"outcome":"thread_unmatched"}'::jsonb; end if;
  if thread_record.triage_state='handled' then return '{"outcome":"thread_closed"}'::jsonb; end if;
  if thread_record.triage_lock_version<>p_expected_lock_version then
    return pg_catalog.jsonb_build_object('outcome','lock_conflict','lockVersion',thread_record.triage_lock_version);
  end if;
  latest_message_id:=private.linkedin_triage_latest_message(p_conversation_id);
  if latest_message_id is distinct from p_expected_latest_message_id then
    return pg_catalog.jsonb_build_object('outcome','thread_changed','latestMessageId',latest_message_id);
  end if;
  if not p_reply_enabled then return '{"outcome":"reply_disabled"}'::jsonb; end if;
  select id into active_send_id from app.linkedin_triage_replies where active_conversation_id=p_conversation_id;
  if active_send_id is not null then return pg_catalog.jsonb_build_object('outcome','send_in_flight','sendId',active_send_id); end if;
  select person_id into person_id_value from app.candidacies where id=thread_record.candidacy_id;
  refusal:=private.linkedin_triage_reply_refusal(p_conversation_id,person_id_value,p_actor_member_id);
  if refusal is not null then return pg_catalog.jsonb_build_object('outcome','refused','refusalCode',refusal); end if;
  select * into poll_row from app.linkedin_inbox_polls where id=private.linkedin_triage_reply_poll(p_conversation_id);

  insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id,causation_id)
  values(created_outbox_id,'linkedin_triage_reply',created_send_id,'provena/linkedin-reply.send.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'correlationId',p_correlation_id,'causationId',null,'outboxEventId',created_outbox_id,
      'companyId',thread_record.company_id,'roleId',thread_record.role_id,'candidacyId',thread_record.candidacy_id,'recordId',created_send_id),
    1,'linkedin-reply.send.requested.v1:'||created_send_id::text,p_correlation_id,null);
  insert into app.linkedin_triage_replies(id,company_id,role_id,candidacy_id,person_id,conversation_id,poll_id,sender_account_id,physical_sender_id,provider_connection_id,
    provider_workspace_id,provider_account_id,provider_conversation_id,body_text,expected_latest_message_id,author_member_id,idempotency_key,outbox_event_id,correlation_id)
  values(created_send_id,thread_record.company_id,thread_record.role_id,thread_record.candidacy_id,person_id_value,p_conversation_id,poll_row.id,poll_row.sender_account_id,
    poll_row.physical_sender_id,poll_row.provider_connection_id,poll_row.provider_workspace_id,poll_row.provider_account_id,poll_row.external_thread_id,body_value,
    latest_message_id,p_actor_member_id,p_idempotency_key,created_outbox_id,p_correlation_id);
  update app.conversations set triage_lock_version=triage_lock_version+1,triage_last_actor_member_id=p_actor_member_id,updated_at=pg_catalog.transaction_timestamp()
  where id=p_conversation_id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
  values('linkedin.triage_reply_requested','linkedin_triage_reply',created_send_id,'member',p_actor_member_id,p_correlation_id,
    pg_catalog.jsonb_build_object('conversationId',p_conversation_id,'pollId',poll_row.id,'senderAccountId',poll_row.sender_account_id,'bodyLength',pg_catalog.char_length(body_value)),
    pg_catalog.transaction_timestamp());
  response_value:=pg_catalog.jsonb_build_object('outcome','queued','sendId',created_send_id,'outboxEventId',created_outbox_id,
    'lockVersion',thread_record.triage_lock_version+1,'replayed',false);
  insert into app.idempotency_records(scope,idempotency_key,request_hash,status,resource_type,resource_id,response_json,started_at,completed_at,expires_at)
  values(scope_value,p_idempotency_key::text,command_hash,'completed','linkedin_triage_reply',created_send_id,response_value,
    pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp(),pg_catalog.transaction_timestamp()+interval '24 hours');
  return response_value;
end
$function$;
comment on function private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean) is 'Member door. Persists one LinkedIn reply intent from the original verified sender into the existing provider conversation, with its ID-only outbox event, audit and idempotency receipt, and moves the Triage lock version. Refuses, never raises, on a stale view, a live send (including an unknown one) or any admission failure. Any hour; closed Roles reply while the Triage thread is open.';

create function private.load_linkedin_triage_reply_state(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_conversation_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
declare
  thread_record app.conversations%rowtype;
  poll_row app.linkedin_inbox_polls%rowtype;
  refusal text;
  active_send_id uuid;
  sends_value jsonb;
begin
  if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return '{"outcome":"actor_forbidden"}'::jsonb; end if;
  if p_conversation_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select * into thread_record from app.conversations where id=p_conversation_id and triage_state is not null;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  if thread_record.channel<>'linkedin' then return '{"outcome":"channel_unsupported"}'::jsonb; end if;
  select * into poll_row from app.linkedin_inbox_polls where id=private.linkedin_triage_reply_poll(p_conversation_id);
  select id into active_send_id from app.linkedin_triage_replies where active_conversation_id=p_conversation_id;
  refusal:=case
    when thread_record.status='unmatched' then 'thread_unmatched'
    when thread_record.triage_state='handled' or not private.triage_thread_owner_is_live(p_conversation_id) then 'thread_closed'
    when active_send_id is not null then 'send_in_flight'
    else private.linkedin_triage_reply_refusal(p_conversation_id,(select person_id from app.candidacies where id=thread_record.candidacy_id),p_actor_member_id) end;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('sendId',page.id,'state',page.state,'bodyText',page.body_text,
      'authorMemberId',page.author_member_id,'authorName',private.linkedin_member_label(page.author_member_id),'createdAt',page.created_at,
      'possibleDispatchAt',page.possible_dispatch_at,'acceptedAt',page.accepted_at,'confirmedAt',page.confirmed_at,'completedAt',page.completed_at,
      'refusalCode',page.refusal_code,'failureCode',page.failure_code,'unknownCode',page.unknown_code,'sentMessageId',page.sent_message_id)
      order by page.created_at desc,page.id desc),'[]'::jsonb)
  into sends_value
  from (select * from app.linkedin_triage_replies send where send.conversation_id=p_conversation_id order by send.created_at desc,send.id desc limit 20) page;
  return pg_catalog.jsonb_build_object('outcome','loaded','conversationId',p_conversation_id,'lockVersion',thread_record.triage_lock_version,
    'latestMessageId',private.linkedin_triage_latest_message(p_conversation_id),
    'composer',pg_catalog.jsonb_build_object('available',refusal is null,'refusalCode',refusal),
    'originalSenderName',(select account.full_name from app.linkedin_sender_accounts account where account.id=poll_row.sender_account_id),
    'sends',sends_value);
end
$function$;
comment on function private.load_linkedin_triage_reply_state(uuid,uuid,uuid) is 'Member read of a LinkedIn Triage thread''s composer availability (with its closed refusal code), the original sender''s name and the twenty newest sends. Ignores the runtime gate, which the web applies.';

create function private.claim_linkedin_triage_reply(p_send_id uuid,p_claim_token uuid,p_lease_seconds integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare send_row app.linkedin_triage_replies%rowtype; now_value timestamptz;
begin
  if p_send_id is null or p_claim_token is null or p_lease_seconds is null or p_lease_seconds not between 30 and 300 then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select * into send_row from app.linkedin_triage_replies where id=p_send_id;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  perform 1 from private.lock_triage_thread(send_row.conversation_id,'key_share');
  select * into send_row from app.linkedin_triage_replies where id=p_send_id for update;
  now_value:=pg_catalog.clock_timestamp();
  if send_row.state='dispatching' and send_row.lease_expires_at<=now_value then
    -- The request may have reached HeyReach. Never return the intent again.
    update app.linkedin_triage_replies set state='unknown',unknown_code='lease_lapsed',unknown_at=now_value,claim_token=null,lease_expires_at=null,updated_at=now_value where id=p_send_id;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('linkedin.triage_reply_unknown','linkedin_triage_reply',p_send_id,'system',send_row.correlation_id,'{"unknownCode":"lease_lapsed","decidedAt":"claim"}'::jsonb,pg_catalog.transaction_timestamp());
    return '{"outcome":"stale"}'::jsonb;
  end if;
  if send_row.state in ('claimed','dispatching') and send_row.lease_expires_at>now_value then
    return pg_catalog.jsonb_build_object('outcome','busy','retryAt',send_row.lease_expires_at);
  end if;
  if send_row.state not in ('queued','claimed') then return '{"outcome":"stale"}'::jsonb; end if;
  if send_row.created_at<=now_value-interval '24 hours' then
    update app.linkedin_triage_replies set state='refused',refusal_code='send_expired',claim_token=null,lease_expires_at=null,completed_at=now_value,updated_at=now_value where id=p_send_id;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('linkedin.triage_reply_refused','linkedin_triage_reply',p_send_id,'system',send_row.correlation_id,'{"refusalCode":"send_expired","decidedAt":"claim"}'::jsonb,pg_catalog.transaction_timestamp());
    return '{"outcome":"refused","code":"send_expired"}'::jsonb;
  end if;
  update app.linkedin_triage_replies set state='claimed',claim_token=p_claim_token,claim_generation=claim_generation+1,
    lease_expires_at=now_value+pg_catalog.make_interval(secs=>p_lease_seconds),updated_at=now_value
  where id=p_send_id returning * into send_row;
  return pg_catalog.jsonb_build_object('outcome','claimed','sendId',send_row.id,'claimToken',send_row.claim_token,'claimGeneration',send_row.claim_generation,
    'providerConnectionId',send_row.provider_connection_id,'workspaceId',send_row.provider_workspace_id,'senderAccountId',send_row.provider_account_id,
    'conversationId',send_row.provider_conversation_id,'bodyText',send_row.body_text,'correlationId',send_row.correlation_id);
end
$function$;
comment on function private.claim_linkedin_triage_reply(uuid,uuid,integer) is 'Worker door. Lease one queued (or lapsed, never-dispatched) send and hand back its protected frozen intent: the original provider account and conversation and the exact text. A lapsed claim past the possible-dispatch mark settles unknown and is never returned again; a day-old queued send is refused rather than sent late.';

create function private.mark_linkedin_triage_reply_dispatching(p_send_id uuid,p_claim_token uuid,p_claim_generation bigint) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare send_row app.linkedin_triage_replies%rowtype; poll_row app.linkedin_inbox_polls%rowtype; refusal text; now_value timestamptz;
begin
  if p_send_id is null or p_claim_token is null or p_claim_generation is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select * into send_row from app.linkedin_triage_replies where id=p_send_id;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  select * into poll_row from app.linkedin_inbox_polls where id=send_row.poll_id;
  -- Candidacy, enrollment, poll, conversation, latest reply, send, sender
  -- account: the inbox settlement and reply-scope prefix, then the Triage
  -- thread. Shared row locks make suppression, new inbound evidence and sender
  -- health/incident writers either finish first or wait for this decision.
  perform 1 from app.candidacies where id=send_row.candidacy_id for key share;
  perform 1 from app.sequence_enrollments where id=poll_row.enrollment_id for share;
  perform 1 from app.linkedin_inbox_polls where id=send_row.poll_id for share;
  perform 1 from private.lock_triage_thread(send_row.conversation_id,'key_share');
  select * into send_row from app.linkedin_triage_replies where id=p_send_id for update;
  perform 1 from app.linkedin_sender_accounts where id=send_row.sender_account_id for share;
  now_value:=pg_catalog.clock_timestamp();
  if send_row.state<>'claimed' or send_row.claim_token is distinct from p_claim_token or send_row.claim_generation<>p_claim_generation
    or send_row.lease_expires_at<=now_value then return '{"outcome":"stale"}'::jsonb; end if;
  refusal:=private.linkedin_triage_reply_refusal(send_row.conversation_id,send_row.person_id,send_row.author_member_id);
  if refusal is null and (select poll.id from app.linkedin_inbox_polls poll where poll.id=private.linkedin_triage_reply_poll(send_row.conversation_id)) is distinct from send_row.poll_id then
    refusal:='thread_binding_unproven';
  end if;
  -- A queued reply answers what the Member saw. If the candidate wrote since,
  -- it is refused unsent rather than delivered out of context.
  if refusal is null and private.linkedin_triage_inbound_after(send_row.conversation_id,send_row.expected_latest_message_id) then
    refusal:='thread_changed';
  end if;
  if refusal is not null then
    update app.linkedin_triage_replies set state='refused',refusal_code=refusal,claim_token=null,lease_expires_at=null,completed_at=now_value,updated_at=now_value where id=p_send_id;
    insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    values('linkedin.triage_reply_refused','linkedin_triage_reply',p_send_id,'system',send_row.correlation_id,
      pg_catalog.jsonb_build_object('refusalCode',refusal,'decidedAt','dispatch'),pg_catalog.transaction_timestamp());
    return pg_catalog.jsonb_build_object('outcome','refused','code',refusal);
  end if;
  update app.linkedin_triage_replies set state='dispatching',possible_dispatch_at=now_value,updated_at=now_value where id=p_send_id;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.triage_reply_dispatching','linkedin_triage_reply',p_send_id,'system',send_row.correlation_id,
    pg_catalog.jsonb_build_object('claimGeneration',send_row.claim_generation),pg_catalog.transaction_timestamp());
  return '{"outcome":"dispatching"}'::jsonb;
end
$function$;
comment on function private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint) is 'Worker door. Under the claim fence, rerun admission and refuse as thread_changed when the candidate wrote after the message the reply answers; a refusal is terminal and provably unsent. Otherwise durably record possible dispatch. The HTTP request may start only after this commits.';

create function private.record_linkedin_triage_reply_result(p_send_id uuid,p_claim_token uuid,p_claim_generation bigint,p_result jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare send_row app.linkedin_triage_replies%rowtype; kind_value text; now_value timestamptz; message_id_value uuid; next_state text;
begin
  kind_value:=p_result->>'kind';
  if p_send_id is null or p_claim_token is null or p_claim_generation is null or pg_catalog.jsonb_typeof(p_result) is distinct from 'object'
    or not ((kind_value='accepted' and private.linkedin_inbox_json_keys(p_result,array['kind']))
      or (kind_value='rejected' and private.linkedin_inbox_json_keys(p_result,array['kind','failureCode']) and p_result->>'failureCode' in (
        'heyreach_reply_configuration_unavailable','heyreach_reply_input_invalid','heyreach_reply_deadline_expired_before_call',
        'provider_unauthorized','provider_not_found','provider_conflict','provider_rate_limited','provider_request_invalid'))
      or (kind_value='ambiguous' and private.linkedin_inbox_json_keys(p_result,array['kind','unknownCode'])
        and p_result->>'unknownCode' in ('provider_timeout','provider_unavailable','provider_response_malformed')))
  then return '{"outcome":"invalid_request"}'::jsonb; end if;
  select * into send_row from app.linkedin_triage_replies where id=p_send_id;
  if not found then return '{"outcome":"not_found"}'::jsonb; end if;
  perform 1 from private.lock_triage_thread(send_row.conversation_id,'key_share');
  select * into send_row from app.linkedin_triage_replies where id=p_send_id for update;
  -- The echo can settle a send before the worker records the HTTP answer.
  if send_row.state='confirmed' and send_row.claim_generation=p_claim_generation then
    return '{"outcome":"recorded","state":"confirmed"}'::jsonb;
  end if;
  -- Fenced on the claim alone: a lapsed lease nobody settled still belongs to
  -- this worker, and the request has gone either way.
  if send_row.state<>'dispatching' or send_row.claim_token is distinct from p_claim_token or send_row.claim_generation<>p_claim_generation then
    return '{"outcome":"stale"}'::jsonb;
  end if;
  now_value:=pg_catalog.clock_timestamp();
  if kind_value='accepted' then
    message_id_value:=private.create_linkedin_triage_reply_message(p_send_id,now_value,false);
    update app.linkedin_triage_replies set state='accepted',accepted_at=now_value,sent_message_id=message_id_value,claim_token=null,lease_expires_at=null,updated_at=now_value where id=p_send_id;
    next_state:='accepted';
  elsif kind_value='rejected' then
    update app.linkedin_triage_replies set state='failed',failure_code=p_result->>'failureCode',claim_token=null,lease_expires_at=null,completed_at=now_value,updated_at=now_value where id=p_send_id;
    next_state:='failed';
  else
    update app.linkedin_triage_replies set state='unknown',unknown_code=p_result->>'unknownCode',unknown_at=now_value,claim_token=null,lease_expires_at=null,updated_at=now_value where id=p_send_id;
    next_state:='unknown';
  end if;
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  values('linkedin.triage_reply_'||next_state,'linkedin_triage_reply',p_send_id,'system',send_row.correlation_id,
    pg_catalog.jsonb_build_object('failureCode',p_result->>'failureCode','unknownCode',p_result->>'unknownCode','messageId',message_id_value),pg_catalog.transaction_timestamp());
  return pg_catalog.jsonb_build_object('outcome','recorded','state',next_state);
end
$function$;
comment on function private.record_linkedin_triage_reply_result(uuid,uuid,bigint,jsonb) is 'Worker door. Record one provider outcome under the claim fence: accepted creates the Member message (sent, not delivered), a definite rejection fails the send, ambiguity leaves it unknown for the echo to settle. A replay after the echo confirmed the send is a no-op.';

create function private.expedite_linkedin_reply_poll(p_send_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
begin
  if p_send_id is null then return '{"outcome":"invalid_request"}'::jsonb; end if;
  update app.linkedin_inbox_polls poll set next_poll_at=least(poll.next_poll_at,pg_catalog.clock_timestamp())
  from app.linkedin_triage_replies send where send.id=p_send_id and poll.id=send.poll_id;
  return case when found then '{"outcome":"expedited"}'::jsonb else '{"outcome":"not_found"}'::jsonb end;
end
$function$;
comment on function private.expedite_linkedin_reply_poll(uuid) is 'Worker door. Make the bound inbox poll due now so the reply echo is read soon. Locks only the poll; the read allowance still applies.';

create function private.sweep_linkedin_triage_replies(p_limit integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $function$
declare now_value timestamptz:=pg_catalog.clock_timestamp(); requeued integer; lapsed integer; unresolved integer; overdue integer;
begin
  if p_limit is null or p_limit not between 1 and 100 then return '{"outcome":"invalid_request"}'::jsonb; end if;
  -- Only the send rows are locked, so the sweep never orders against Triage or inbox writers.
  with due as (select id from app.linkedin_triage_replies where state='claimed' and lease_expires_at<=now_value order by lease_expires_at,id limit p_limit for update skip locked),
  changed as (update app.linkedin_triage_replies send set state='queued',claim_token=null,lease_expires_at=null,updated_at=now_value from due where send.id=due.id returning send.id)
  select pg_catalog.count(*)::integer into requeued from changed;
  with due as (select id,correlation_id from app.linkedin_triage_replies where state='dispatching' and lease_expires_at<=now_value order by lease_expires_at,id limit p_limit for update skip locked),
  changed as (update app.linkedin_triage_replies send set state='unknown',unknown_code='lease_lapsed',unknown_at=now_value,claim_token=null,lease_expires_at=null,updated_at=now_value
    from due where send.id=due.id returning send.id,send.correlation_id),
  audited as (insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    select 'linkedin.triage_reply_unknown','linkedin_triage_reply',changed.id,'system',changed.correlation_id,'{"unknownCode":"lease_lapsed","decidedAt":"sweep"}'::jsonb,pg_catalog.transaction_timestamp() from changed returning 1)
  select pg_catalog.count(*)::integer into lapsed from audited;
  with due as (select id from app.linkedin_triage_replies where state='unknown' and unknown_at<=now_value-interval '24 hours' order by unknown_at,id limit p_limit for update skip locked),
  changed as (update app.linkedin_triage_replies send set state='unresolved',updated_at=now_value from due where send.id=due.id returning send.id,send.company_id,send.correlation_id),
  tasks as (insert into app.operator_tasks(type,company_id,dedupe_key) select 'manual_triage',changed.company_id,'linkedin_reply_unresolved:'||changed.id::text from changed
    on conflict (dedupe_key) where status='open' do nothing returning 1),
  audited as (insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
    select 'linkedin.triage_reply_unresolved','linkedin_triage_reply',changed.id,'system',changed.correlation_id,'{}'::jsonb,pg_catalog.transaction_timestamp() from changed returning 1)
  select pg_catalog.count(*)::integer into unresolved from audited;
  with due as (select send.id,send.company_id from app.linkedin_triage_replies send join app.linkedin_inbox_polls poll on poll.id=send.poll_id
    where send.state='accepted' and send.accepted_at<=now_value-interval '30 minutes' and poll.last_succeeded_at>send.accepted_at
      and not exists(select 1 from app.operator_tasks task where task.dedupe_key='linkedin_reply_echo_overdue:'||send.id::text)
    order by send.accepted_at,send.id limit p_limit),
  tasks as (insert into app.operator_tasks(type,company_id,dedupe_key) select 'manual_triage',due.company_id,'linkedin_reply_echo_overdue:'||due.id::text from due
    on conflict (dedupe_key) where status='open' do nothing returning 1)
  select pg_catalog.count(*)::integer into overdue from tasks;
  -- A queued send nobody claimed for a day is refused, so it stops blocking the composer.
  with due as (select id,correlation_id from app.linkedin_triage_replies where state='queued' and created_at<=now_value-interval '24 hours' order by created_at,id limit p_limit for update skip locked),
  changed as (update app.linkedin_triage_replies send set state='refused',refusal_code='send_expired',completed_at=now_value,updated_at=now_value from due where send.id=due.id returning send.id,send.correlation_id)
  insert into app.audit_events(action,resource_type,resource_id,actor_kind,correlation_id,after_json,occurred_at)
  select 'linkedin.triage_reply_refused','linkedin_triage_reply',changed.id,'system',changed.correlation_id,'{"refusalCode":"send_expired","decidedAt":"sweep"}'::jsonb,pg_catalog.transaction_timestamp() from changed;
  return pg_catalog.jsonb_build_object('outcome','swept','counts',pg_catalog.jsonb_build_object('requeued',requeued,'lapsedUnknown',lapsed,'unresolved',unresolved,'echoOverdue',overdue));
end
$function$;
comment on function private.sweep_linkedin_triage_replies(integer) is 'Worker door, provider-free. Requeue lapsed claims that never reached possible dispatch, settle lapsed possible dispatches unknown, move day-old unknown sends to unresolved with manual Triage work, raise work for accepted sends with no echo thirty minutes after a later successful poll, and refuse day-old queued sends.';

create function private.list_linkedin_triage_replies_due(p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $function$
begin
  if p_limit is null or p_limit not between 1 and 100 then return '{"outcome":"invalid_request"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('outcome','listed','sends',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('sendId',page.id,'outboxEventId',page.outbox_event_id,
      'companyId',page.company_id,'roleId',page.role_id,'candidacyId',page.candidacy_id,'correlationId',page.correlation_id) order by page.created_at,page.id)
    from (select * from app.linkedin_triage_replies send where send.state='queued' and send.created_at<=pg_catalog.clock_timestamp()-interval '2 minutes'
      and send.created_at>pg_catalog.clock_timestamp()-interval '24 hours' order by send.created_at,send.id limit p_limit) page),'[]'::jsonb));
end
$function$;
comment on function private.list_linkedin_triage_replies_due(integer) is 'Worker door. Queued sends whose delivery may be re-emitted: older than two minutes, younger than a day. Identifiers only.';

do $permissions$
declare signature text;
begin
  foreach signature in array array[
    'private.linkedin_reply_normalized_body(text)',
    'private.protect_linkedin_triage_reply()',
    'private.linkedin_manual_reply_authority_is_current(uuid,uuid)',
    'private.linkedin_triage_reply_poll(uuid)',
    'private.linkedin_triage_latest_message(uuid)',
    'private.linkedin_triage_inbound_after(uuid,uuid)',
    'private.linkedin_reply_inbound_unreviewed(uuid)',
    'private.linkedin_triage_reply_refusal(uuid,uuid,uuid)',
    'private.create_linkedin_triage_reply_message(uuid,timestamptz,boolean)',
    'private.reconcile_linkedin_reply_echo(uuid,uuid,jsonb)',
    'private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb)',
    'private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)',
    'private.load_linkedin_triage_reply_state(uuid,uuid,uuid)',
    'private.claim_linkedin_triage_reply(uuid,uuid,integer)',
    'private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint)',
    'private.record_linkedin_triage_reply_result(uuid,uuid,bigint,jsonb)',
    'private.expedite_linkedin_reply_poll(uuid)',
    'private.sweep_linkedin_triage_replies(integer)',
    'private.list_linkedin_triage_replies_due(integer)'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup',signature);
  end loop;
end
$permissions$;
grant execute on function private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb) to provena_worker;
grant execute on function private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean),
  private.load_linkedin_triage_reply_state(uuid,uuid,uuid) to provena_web;
grant execute on function private.claim_linkedin_triage_reply(uuid,uuid,integer),private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint),
  private.record_linkedin_triage_reply_result(uuid,uuid,bigint,jsonb),private.expedite_linkedin_reply_poll(uuid),
  private.sweep_linkedin_triage_replies(integer),private.list_linkedin_triage_replies_due(integer) to provena_worker;

do $check$
begin
  if pg_catalog.to_regprocedure('private.lock_triage_thread(uuid,text)') is null
    or pg_catalog.to_regprocedure('private.triage_thread_owner_is_live(uuid)') is null
    or pg_catalog.to_regprocedure('private.linkedin_inbox_scope_is_usable(uuid,text)') is null
    or pg_catalog.to_regprocedure('private.linkedin_thread_contest_start(uuid)') is null
    or pg_catalog.to_regprocedure('private.find_person_suppression(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.normalize_linkedin_url(text)') is null
    or pg_catalog.to_regprocedure('private.linkedin_member_label(uuid)') is null
    or pg_catalog.to_regprocedure('private.linkedin_inbox_json_keys(jsonb,text[])') is null
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb)'::pg_catalog.regprocedure),'private.reconcile_linkedin_reply_echo(observation_id,poll_row.id,fact)')=0
    or private.linkedin_manual_reply_authority_is_current(null,null)
    or private.linkedin_reply_normalized_body(E'  Hello\r\nthere \n')<>E'Hello\nthere'
    or private.linkedin_reply_normalized_body(E'tab\there') is not null
    or private.linkedin_reply_normalized_body(pg_catalog.repeat('x',4001)) is not null
    or not pg_catalog.has_function_privilege('provena_worker','private.settle_linkedin_inbox_thread(uuid,uuid,bigint,jsonb)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_web','private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.request_linkedin_triage_reply(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,boolean)','EXECUTE')
    or not pg_catalog.has_function_privilege('provena_worker','private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_web','private.mark_linkedin_triage_reply_dispatching(uuid,uuid,bigint)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.linkedin_triage_reply_refusal(uuid,uuid,uuid)','EXECUTE')
    or pg_catalog.has_function_privilege('provena_worker','private.reconcile_linkedin_reply_echo(uuid,uuid,jsonb)','EXECUTE')
    or pg_catalog.has_table_privilege('provena_web','app.linkedin_triage_replies','SELECT')
    or pg_catalog.has_table_privilege('provena_worker','app.linkedin_triage_replies','SELECT')
  then raise exception 'LinkedIn Triage reply objects or grants invalid'; end if;
end
$check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261123055810','20261123050942',null);
reset search_path;
reset role;
commit;
