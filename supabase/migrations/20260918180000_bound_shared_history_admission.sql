begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- The Triage admission signature changes and older workers would call the
-- retired one, so both deployables must be rebuilt before this revision.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260918180000','20260918180000',null);

-- A connection-wide cooldown that nothing lowers, clears or expires turns one
-- provider `Retry-After` into an indefinite stall for Triage and all three
-- Sending history consumers. The provider window this ledger models is sixty
-- seconds and the reconcile cron is five minutes: an hour is sixty windows and
-- twelve quiet runs, far past any legitimate backoff, and short enough that
-- mistaken or hostile guidance self-heals without hand-editing the row.
create function private.sending_email_endpoint_cooldown_horizon()
returns interval language sql immutable set search_path = '' as $function$
  select interval '1 hour';
$function$;

create or replace function private.record_triage_reply_history_cooldown(p_send_id uuid,p_retry_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $function$
declare connection_id uuid; existing_retry timestamptz; next_retry timestamptz;
begin
  if p_send_id is null or p_retry_at is null or not pg_catalog.isfinite(p_retry_at)
  then raise exception using errcode='22023',message='Triage history cooldown input is invalid.'; end if;
  -- The frozen send identifies the connection even when another worker settled
  -- it after this request was admitted. A late provider429 must not be lost.
  select provider_connection_id into connection_id from app.triage_reply_sends where id=p_send_id;
  if not found then raise exception using errcode='22023',message='Triage history cooldown scope is invalid.'; end if;
  perform private.lock_sending_email_endpoint_budget(connection_id);
  existing_retry:=private.sending_email_endpoint_cooldown(connection_id);
  -- Longer guidance still wins over shorter guidance, but never past the
  -- horizon: the shared row is the only cooldown no committed page clears.
  next_retry:=least(greatest(existing_retry,p_retry_at),
    pg_catalog.clock_timestamp()+private.sending_email_endpoint_cooldown_horizon());
  insert into app.integration_sync_cursors(provider_connection_id,resource_type,cursor_json)
  values(connection_id,'sending_email_endpoint_cooldown_v1',
    pg_catalog.jsonb_build_object('schemaVersion',1,'retryAt',next_retry))
  on conflict(provider_connection_id,resource_type) do update
    set cursor_json=excluded.cursor_json,updated_at=pg_catalog.clock_timestamp();
end
$function$;

-- Guidance persisted before the horizon existed would otherwise outlive it.
update app.integration_sync_cursors
set cursor_json=pg_catalog.jsonb_build_object('schemaVersion',1,'retryAt',
      pg_catalog.clock_timestamp()+private.sending_email_endpoint_cooldown_horizon()),
    updated_at=pg_catalog.clock_timestamp()
where resource_type='sending_email_endpoint_cooldown_v1'
  and pg_catalog.jsonb_typeof(cursor_json->'retryAt')='string'
  and private.parse_sending_history_retry_at(cursor_json->>'retryAt')
      >pg_catalog.clock_timestamp()+private.sending_email_endpoint_cooldown_horizon();

-- A worker wall clock cannot judge a deadline the database compares against
-- `clock_timestamp()`: a worker behind the database refuses every admission and
-- Triage reconciliation silently stops. Sending passes a database-granted lease
-- expiry; Triage has no lease, so it passes the budget it can still spend and
-- the database derives the deadline from its own clock. The elapsed-budget
-- answer is `expired`, kept distinct from the row-scoped `unavailable` so a
-- caller can skip one send without abandoning the rest of the batch.
drop function private.admit_triage_reply_history_read(uuid,text,text,timestamptz);
create function private.admit_triage_reply_history_read(
  p_send_id uuid,p_mailbox_address text,p_thread_id text,p_budget_ms integer)
returns table(outcome text,retry_at timestamptz)
language plpgsql security definer set search_path = '' as $function$
declare send_row app.triage_reply_sends; valid_until timestamptz; admitted record;
begin
  if p_send_id is null or nullif(pg_catalog.btrim(p_mailbox_address),'') is null
    or nullif(pg_catalog.btrim(p_thread_id),'') is null
    or pg_catalog.char_length(p_thread_id)>200 or p_budget_ms is null
    or p_budget_ms<1 or p_budget_ms>600000
  then raise exception using errcode='22023',message='Triage history admission input is invalid.'; end if;
  valid_until:=pg_catalog.clock_timestamp()+interval '1 millisecond'*p_budget_ms;
  select * into send_row from app.triage_reply_sends where id=p_send_id for update;
  if not found then return query select 'unavailable'::text,null::timestamptz; return; end if;
  if send_row.status<>'ambiguous' or send_row.ambiguous_at is null
    or send_row.ambiguous_at>pg_catalog.clock_timestamp()-interval '5 minutes'
  then return query select 'unavailable'::text,null::timestamptz; return; end if;
  if valid_until<=pg_catalog.clock_timestamp()
  then return query select 'expired'::text,null::timestamptz; return; end if;
  if not exists(
    select 1 from app.sending_inboxes i
    join app.messages m on m.id=send_row.reply_to_message_id
    join app.conversations c on c.id=m.conversation_id
    where i.id=send_row.sending_inbox_id
      and i.provider_connection_id=send_row.provider_connection_id
      and m.provider_connection_id=send_row.provider_connection_id
      and c.provider_connection_id=send_row.provider_connection_id
      and pg_catalog.lower(i.email::text)=p_mailbox_address
      and c.external_thread_id=p_thread_id)
  then return query select 'unavailable'::text,null::timestamptz; return; end if;
  perform private.lock_sending_email_endpoint_budget(send_row.provider_connection_id);
  -- The send row is held, but a conversation binding may have changed while
  -- the shared budget was locked. Read it again after that wait.
  if not exists(
    select 1 from app.sending_inboxes i
    join app.messages m on m.id=send_row.reply_to_message_id
    join app.conversations c on c.id=m.conversation_id
    where i.id=send_row.sending_inbox_id
      and i.provider_connection_id=send_row.provider_connection_id
      and m.provider_connection_id=send_row.provider_connection_id
      and c.provider_connection_id=send_row.provider_connection_id
      and pg_catalog.lower(i.email::text)=p_mailbox_address
      and c.external_thread_id=p_thread_id)
  then return query select 'unavailable'::text,null::timestamptz; return; end if;
  -- Every row-scoped refusal is already answered, so the internal deadline
  -- check can only mean the budget elapsed while the shared row was locked.
  select * into admitted from private.admit_sending_email_endpoint_read_internal(
    send_row.provider_connection_id,valid_until);
  return query select case when admitted.outcome='unavailable' then 'expired'::text
    else admitted.outcome end,admitted.retry_at;
end
$function$;

revoke all on function
  private.sending_email_endpoint_cooldown_horizon(),
  private.admit_triage_reply_history_read(uuid,text,text,integer),
  private.record_triage_reply_history_cooldown(uuid,timestamptz)
from public,anon,authenticated,provena_web,provena_worker,provena_backup;
grant execute on function
  private.admit_triage_reply_history_read(uuid,text,text,integer),
  private.record_triage_reply_history_cooldown(uuid,timestamptz)
to provena_worker;
reset search_path;
reset role;
commit;
