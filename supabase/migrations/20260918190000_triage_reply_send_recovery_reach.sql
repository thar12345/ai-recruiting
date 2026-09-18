begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- The floor stays where `20260918180000` put it when it dropped the
-- `timestamptz` signature of `admit_triage_reply_history_read`. Nothing here
-- removes a door an older build calls: the due listing keeps doing the same
-- per-send maintenance it did before, so a worker built before this revision
-- behaves exactly as it does today and needs no cutover.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260918190000','20260918180000',null);

-- ---------------------------------------------------------------------------
-- A queued reply send must reach a terminal state with the provider gates off
--
-- Expiry and the stuck operator task were reachable only through
-- `list_triage_reply_sends_due`, which the reconcile sweep calls only when
-- `isTriageReplySendAvailable` holds: the reply-send gate, the global Instantly
-- execution gate and the key. The web's Reply control is behind the reply-send
-- gate alone, so an environment with the web gate on and the worker's gate or
-- key absent queues sends that nothing ever settles. `send-triage-reply-v1`
-- consumes the delivery as `not_enabled` without claiming anything, and the
-- partial unique index `triage_reply_sends_one_live_key` then refuses every
-- later reply on that candidacy with `send_in_flight` for good, with no
-- operator task raised because the raise lived inside the same gated listing.
--
-- Neither expiry nor the task contacts a provider, so neither belongs behind a
-- provider gate. The rule moves into one helper with two callers: the gate-free
-- sweep below, which the worker runs whatever its gates say, and the due
-- listing, which keeps calling it so an already-deployed worker is unchanged.
-- ---------------------------------------------------------------------------

-- One unsettled send's age maintenance, and the only implementation of it.
-- Expiry needs the thread and the send row, which it takes here, and only
-- decides once it has established that no provider effect row exists: a send
-- given up on this way is one that provably never reached Instantly. A send
-- already settled, or ambiguous and therefore reconciliation's, is left alone.
create function private.maintain_stuck_triage_reply_send(p_send_id uuid, p_now timestamptz)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  send_record app.triage_reply_sends%rowtype;
  locked_record app.triage_reply_sends%rowtype;
begin
  select send_row.* into send_record
  from app.triage_reply_sends as send_row where send_row.id = p_send_id;

  -- `triage_reply_sends_completion_check` closes the unsettled set to `queued`,
  -- `claimed` and `ambiguous`, so naming the one status this helper must not
  -- touch leaves a status added later inside the maintenance rather than
  -- silently outside it.
  if send_record.id is null or send_record.completed_at is not null
    or send_record.status = 'ambiguous'
  then
    return 'none';
  end if;

  -- A reply nobody delivered in a day answers a conversation that has moved on;
  -- the claim would refuse it with `send_expired` anyway.
  if send_record.created_at <= p_now - interval '24 hours' then
    perform 1 from private.lock_triage_reply(send_record.reply_to_message_id, 'key_share');
    select send_row.* into locked_record from app.triage_reply_sends as send_row
    where send_row.id = p_send_id for update;
    if locked_record.status in ('queued', 'claimed')
      and (locked_record.status = 'queued'
        or locked_record.lease_expires_at <= pg_catalog.transaction_timestamp())
      and not exists (
        select 1 from app.idempotency_records as effect_row
        where effect_row.scope = 'provider_effect:instantly'
          and effect_row.idempotency_key = locked_record.provider_effect_key)
    then
      perform private.expire_triage_reply_send(p_send_id);
      return 'expired';
    end if;
  end if;

  if send_record.created_at <= p_now - interval '1 hour' then
    perform private.raise_triage_reply_send_task(p_send_id, 'triage_reply_send_stuck:');
    return 'tasked';
  end if;

  return 'none';
end
$function$;

-- Every unsettled send old enough to need maintenance, swept without asking
-- whether replies can be sent. Counts only: no send identifier leaves it, so
-- the worker step that calls it can log what it did. The one-hour task bound is
-- the earliest either rule applies, so a younger send is not read at all.
create function private.sweep_stuck_triage_reply_sends(p_limit integer, p_now timestamptz)
returns table (scanned integer, expired integer, tasked integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  due_record record;
  maintenance text;
begin
  if p_now is null or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Stuck Triage reply send sweep input is invalid.';
  end if;

  scanned := 0;
  expired := 0;
  tasked := 0;

  for due_record in
    select send_row.id
    from app.triage_reply_sends as send_row
    where send_row.completed_at is null
      and send_row.status <> 'ambiguous'
      and send_row.created_at <= p_now - interval '1 hour'
    order by send_row.created_at, send_row.id
    limit p_limit
  loop
    scanned := scanned + 1;
    maintenance := private.maintain_stuck_triage_reply_send(due_record.id, p_now);
    if maintenance = 'expired' then
      expired := expired + 1;
    elsif maintenance = 'tasked' then
      tasked := tasked + 1;
    end if;
  end loop;

  return next;
end
$function$;

-- Recovery's scan mirrors the claim's bound: a send unsettled for a day with no
-- provider effect row of its own is expired rather than handed back, because
-- the claim would refuse it anyway. A lapsed `claimed` row that does hold an
-- effect row is still returned, so the claim settles it `ambiguous`. The
-- maintenance itself is the shared helper's, which the gate-free sweep also
-- runs; this listing keeps calling it so a worker deployed before this revision
-- loses nothing.
create or replace function private.list_triage_reply_sends_due(p_limit integer, p_now timestamptz)
returns table (
  send_id uuid, company_id uuid, role_id uuid, candidacy_id uuid, status text,
  created_at timestamptz, lease_expires_at timestamptz, outbox_event_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  due_record record;
begin
  if p_now is null or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Due Triage reply send listing input is invalid.';
  end if;

  for due_record in
    select send_row.*
    from app.triage_reply_sends as send_row
    -- Due means unsettled and not reconciliation's. `ambiguous` is named
    -- because that is the side the contract closes:
    -- `triage_reply_sends_completion_check` ties the three unsettled statuses
    -- to a null `completed_at`, so excluding the one status recovery must not
    -- claim leaves a status added later recovered, where listing `queued` and
    -- `claimed` would leave it unsettled, unlisted and stuck for good.
    where send_row.completed_at is null
      and send_row.status <> 'ambiguous'
      and case send_row.status
        when 'claimed' then send_row.lease_expires_at <= p_now
        else send_row.created_at <= p_now - interval '5 minutes' end
    order by send_row.created_at, send_row.id
    limit p_limit
  loop
    -- Expired, not recovered: the claim would refuse it anyway.
    if private.maintain_stuck_triage_reply_send(due_record.id, p_now) = 'expired'
    then
      continue;
    end if;
    send_id := due_record.id;
    company_id := due_record.company_id;
    role_id := due_record.role_id;
    candidacy_id := due_record.candidacy_id;
    status := due_record.status;
    created_at := due_record.created_at;
    lease_expires_at := due_record.lease_expires_at;
    outbox_event_id := due_record.outbox_event_id;
    return next;
  end loop;
end
$function$;

-- ---------------------------------------------------------------------------
-- A closing chip is standard against its own outcome's set
--
-- The thread read labelled a chip `standard` when its code appeared anywhere in
-- a hand-merged array of all six Decline codes and all six Not-interested ones,
-- while `decline_triage_thread` and `close_triage_thread_not_interested` each
-- allow only their own six. The read is the one that has to hold for ever: the
-- feedback row is immutable, so a chip labelled against the wrong outcome's set
-- would break `load_triage_thread` for that conversation permanently. Branching
-- on the thread's own `close_outcome` is what the two commands already do.
-- ---------------------------------------------------------------------------
do $patch_triage_closing_chip_kind$
declare
  definition text;
  old_fragment constant text := $old$          -- The standard sets are closed; anything else a Decline stored is
          -- an anti-pattern item id, labelled by its immutable item.
          'kind', case when chip.code = any (array['too_senior', 'too_junior',
              'wrong_domain_or_industry', 'location_does_not_work',
              'comp_expectations_too_far_apart', 'not_a_fit_for_role', 'comp_too_low',
              'happy_where_they_are', 'not_looking', 'wrong_location', 'wrong_seniority',
              'bad_timing'])
            then 'standard' else 'anti_pattern' end,$old$;
  new_fragment constant text := $new$          -- Each outcome's standard set is closed and is the same allow-list
          -- its closing command enforces; anything else a Decline stored is an
          -- anti-pattern item id, labelled by its immutable item.
          'kind', case when chip.code = any (case thread_record.close_outcome
              when 'declined' then array['too_senior', 'too_junior',
                'wrong_domain_or_industry', 'location_does_not_work',
                'comp_expectations_too_far_apart', 'not_a_fit_for_role']
              else array['comp_too_low', 'happy_where_they_are', 'not_looking',
                'wrong_location', 'wrong_seniority', 'bad_timing'] end)
            then 'standard' else 'anti_pattern' end,$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.load_triage_thread(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, old_fragment, '')))
    / pg_catalog.length(old_fragment) <> 1
  then
    raise exception 'The Triage closing chip kind fragment must match exactly once.';
  end if;
  execute pg_catalog.replace(definition, old_fragment, new_fragment);
end
$patch_triage_closing_chip_kind$;

revoke all privileges on function
  private.maintain_stuck_triage_reply_send(uuid, timestamptz),
  private.sweep_stuck_triage_reply_sends(integer, timestamptz)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.sweep_stuck_triage_reply_sends(integer, timestamptz)
to provena_worker;

reset search_path;
reset role;
commit;
