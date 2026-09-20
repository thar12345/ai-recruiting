begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- The floor stays where `20260918222914` put it. Everything here is an
-- addition: one widened check constraint that only this revision's own sweep
-- can write, and one new worker door. A build older than this revision never
-- calls the sweep and never writes the code, so it behaves exactly as it does
-- today and needs no cutover.
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260919150000','20260919120000',null);

-- ---------------------------------------------------------------------------
-- An ambiguous reply send must stop waiting eventually
--
-- `settle_unmatched_ambiguous_triage_reply_send` is the only door out of
-- `ambiguous` that does not need the email to be found, and reconciliation
-- reaches it only when the history search returns `none`: the whole of the
-- mailbox's sent mail in the thread was read and held no email from that
-- mailbox at all. Every other search outcome counts nothing and leaves the row
-- exactly as it was:
--
--   * `inconclusive` -- the mailbox did send something into the thread in the
--     window, but the subject or the normalised body differs. This is ordinary
--     provider behaviour, not an edge: the live spike already caught Instantly
--     rewrapping a stored body as HTML with the subject in a `<title>`, so the
--     body hash could never match while the candidate check still passed.
--   * `duplicate` -- more than one email matched.
--   * `unavailable` -- the history could not be read to its end.
--   * a thread with no provider identifier yet, which the worker skips.
--
-- Any of those repeats every run, for ever. `active_candidacy_id` treats
-- `ambiguous` as live, so `triage_reply_sends_one_live_key` then refuses that
-- candidacy's next reply permanently: the CPL cannot answer the candidate
-- again on any thread, and the only remedy is hand-written SQL. Reconciliation
-- is also gated on Instantly being configured, so a send that went ambiguous
-- before the key was removed is never even looked at.
--
-- The exit is a dwell, not a judgement. After six hours ambiguous -- roughly
-- ten times the half-hour reconciliation needs when it can decide, and some
-- twenty-four reconcile runs -- the send stops being live and carries
-- `provider_outcome_unknown`, which is deliberately not
-- `provider_lost_no_evidence`: that code means the history was read twice and
-- the email was provably not in it, and it is the one the screen reads as
-- "Instantly did not confirm it and no sent copy was found". The new code
-- claims nothing about the email. It records only that Provena stopped
-- waiting.
--
-- Nothing here can produce a second email. The status moves `ambiguous` ->
-- `failed`, which `protect_triage_reply_send` then freezes: a settled send
-- cannot change, and `claim_triage_reply_send` answers `stale` for any status
-- outside `queued`/`claimed`, so the row can never be claimed or executed
-- again. No provider is called and no outbox row is appended. The provider
-- effect row is deliberately left `processing` rather than completed -- the
-- email was never proven sent, so the claimed effect stays held as the durable
-- record that the outcome was never learned. Nothing here can assert delivery
-- either: `triage_reply_sends_sent_check` ties `sent` to a provider email
-- identifier this path never has, no `app.messages` row is written, so the
-- thread shows no outbound message, and `ambiguous_at`/`ambiguous_code` are
-- kept so the row still says it was ambiguous and why. The ambiguity's
-- operator task stays open, exactly as the two-pass failure leaves it open:
-- the row is unblocked, the question is not answered.
--
-- A new reply is a new row a Member composes deliberately, in front of a
-- banner that says the last one's fate is unknown.
-- ---------------------------------------------------------------------------

alter table app.triage_reply_sends
  drop constraint triage_reply_sends_error_code_check,
  -- `provider_outcome_unknown` is the dwell's alone: no provider returns it and
  -- `settle_triage_reply_send`, the worker's own settlement door, does not
  -- accept it.
  add constraint triage_reply_sends_error_code_check check (
    (status = 'refused' and error_code in (
      'mailbox_unusable', 'person_suppressed', 'provider_disconnected',
      'recipient_unverified', 'send_expired', 'thread_closed'))
    or (status = 'failed' and error_code in (
      'provider_conflict', 'provider_rate_limited', 'provider_request_invalid',
      'provider_unauthorized', 'provider_lost_no_evidence',
      'provider_outcome_unknown'))
    or (status not in ('refused', 'failed') and error_code is null));

-- Every send ambiguous longer than the dwell, settled without asking whether
-- Instantly is reachable: the decision reads no history and calls nothing, so
-- it must not sit behind the provider gates that keep reconciliation from
-- running at all in an environment with no key. Counts only, so the worker
-- step that calls it can say what it did without naming a send.
--
-- `reconcile_pass_count` is 0 or 1 on every ambiguous row, because the write
-- that makes it 2 settles the send `failed` in the same statement. If that ever
-- stopped holding, `triage_reply_sends_reconcile_check` would refuse this
-- update rather than let a `provider_outcome_unknown` row wear the two-pass
-- shape, and the sweep would fail loudly instead of writing a row that lies.
create function private.sweep_stale_ambiguous_triage_reply_sends(
  p_limit integer, p_now timestamptz)
returns table (scanned integer, resolved integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  due_record record;
  locked_record app.triage_reply_sends%rowtype;
  dwell constant interval := interval '6 hours';
begin
  if p_now is null or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Stale ambiguous Triage reply send sweep input is invalid.';
  end if;

  scanned := 0;
  resolved := 0;

  for due_record in
    select send_row.id, send_row.reply_to_message_id
    from app.triage_reply_sends as send_row
    where send_row.status = 'ambiguous'
      and send_row.ambiguous_at <= p_now - dwell
    order by send_row.ambiguous_at, send_row.id
    limit p_limit
  loop
    scanned := scanned + 1;
    -- Thread order first, as every Triage write on one reply takes it.
    perform 1 from private.lock_triage_reply(due_record.reply_to_message_id, 'key_share');
    select send_row.* into locked_record
    from app.triage_reply_sends as send_row
    where send_row.id = due_record.id
    for update;

    -- Re-read under the lock. Reconciliation may have found the email between
    -- the listing and here, and a proven send always wins over the dwell.
    if locked_record.status <> 'ambiguous'
      or locked_record.ambiguous_at > p_now - dwell
    then
      continue;
    end if;

    update app.triage_reply_sends as send_row set
      status = 'failed',
      error_code = 'provider_outcome_unknown',
      completed_at = pg_catalog.transaction_timestamp(),
      updated_at = pg_catalog.transaction_timestamp()
    where send_row.id = due_record.id;

    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, correlation_id,
      after_json, occurred_at
    ) values (
      'triage.reply_send_failed', 'triage_reply_send', due_record.id,
      'system'::app.actor_kind, locked_record.correlation_id,
      pg_catalog.jsonb_build_object(
        'errorCode', 'provider_outcome_unknown',
        'decidedAt', 'ambiguity_dwell',
        'ambiguousCode', locked_record.ambiguous_code,
        'reconcilePassCount', locked_record.reconcile_pass_count),
      pg_catalog.transaction_timestamp()
    );

    resolved := resolved + 1;
  end loop;

  return next;
end
$function$;

revoke all privileges on function
  private.sweep_stale_ambiguous_triage_reply_sends(integer, timestamptz)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.sweep_stale_ambiguous_triage_reply_sends(integer, timestamptz)
to provena_worker;

reset search_path;
reset role;
commit;
