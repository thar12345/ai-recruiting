begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- M12 owns durable webhook intake and the observation contracts that sit on top
-- of it: the connection's public routing segment, the fenced accept/claim/
-- finalize commands, the identity matcher, the immutable observation with its
-- replay-safe application markers, the provisional enrollment-to-conversation
-- mapping, and the reply plus its Triage handoff written together.
--
-- M12 also owns replay-safe fact reducers so later consumers have one database
-- write path. The processor invokes only the SND-14 reply and unattributed
-- inbound reducers; other known facts remain `pending` until their feature
-- consumer owns the complete effect. A bounce writes no suppression; complaint suppression can
-- occur only through M11's shared cascade body, and V1 has no unsubscribe.
--
-- The route, `process-webhook-inbox-v1`, payload contracts and configuration
-- live outside this migration. Nothing here contacts a provider, sends mail, or
-- creates a subscription.
--
-- One decision that lease inherits, recorded here because it is not visible
-- from either file involved. The Sending processor must NOT route through the
-- generic `processWebhookDelivery` in `packages/application/src/webhook-inbox`,
-- for two independent reasons:
--
--   1. Its unknown-event branch raises an operator task keyed
--      `webhook_unknown_event_type:*`. SND-11 requires informational and
--      unknown facts to finalize without creating that generic task, so
--      reusing it would trade a correctness criterion for code reuse.
--   2. `decideWebhookProcessing` skips a delivery whose observation is older
--      than the last applied watermark for the same resource. A last-observation
--      watermark may not discard an older distinct fact: a late-arriving send
--      is still a send, and dropping it is how real sends go missing.
--
-- The generic pair belongs to another lane and HeyReach is a planned second
-- provider, so it is left in place rather than deleted.
--
-- A second decision the reader lanes inherit. `kind`, `source`,
-- `association_state` and `application_state` are closed sets enforced on
-- write. A reader must NOT re-validate a stored value against the set as it
-- stands when the read happens: a constraint governs what may be written from
-- now on and says nothing about what is already stored, so narrowing one later
-- must not make an existing observation unreadable. M12 itself never does this
-- — the only closed-set test in a command here checks a caller's argument to
-- `finalize_webhook_delivery`, not a stored row — and M13's facet reads and
-- SND-13's reducers must keep it that way. The failure mode is worse on a read
-- than on a write: a refused write is loud, while a reader that drops rows it
-- no longer recognises silently discards evidence.
-- (M8's publication reader had the writer-side narrowing applied to it and had
-- to be widened back to keep historical `bounce` and `unsubscribe` readable.)

-- ---------------------------------------------------------------------------
-- The connection's public routing segment
-- ---------------------------------------------------------------------------

-- A non-secret path segment, not a credential. The bearer is the whole
-- authentication; this only says which connection a delivery claims to be for,
-- and the route must answer an unknown segment and a wrong bearer identically
-- so the segment cannot be enumerated by anyone who does not already hold the
-- bearer.
alter table app.provider_connections
  add column public_id uuid not null default pg_catalog.gen_random_uuid();
alter table app.provider_connections
  add constraint provider_connections_public_id_key unique (public_id);

-- Instantly includes the workspace identifier in every observed callback. It is
-- non-secret connection identity, so latch the first authenticated value on the
-- existing global connection and require later deliveries to agree with it.
-- Keeping it in config_json preserves the pre-M12 connection row and probe
-- writer without creating a second source of connection truth.

comment on column app.provider_connections.public_id is
  'Non-secret routing segment for the inbound webhook path. Authenticates nothing: a delivery is authenticated by its bearer alone, and an unknown segment must be answered exactly as a wrong bearer is.';

create function private.has_instantly_webhook_connection(p_public_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1
    from app.provider_connections as connection
    where connection.public_id = p_public_id
      and connection.provider = 'instantly'
      and connection.revoked_at is null
  );
$function$;

-- ---------------------------------------------------------------------------
-- Inbox outcome vocabulary
-- ---------------------------------------------------------------------------

-- `last_error_code` cannot carry a successful outcome without lying about it,
-- and the acceptance requires an invalid known payload, an unmatched identity
-- and a retryable failure to stay distinct. A succeeded row therefore names why
-- it succeeded, and only a succeeded row may.
alter table app.webhook_inbox
  add column outcome_code text;
alter table app.webhook_inbox
  add constraint webhook_inbox_outcome_check check ((
    case
      when status = 'succeeded'
        then outcome_code in ('applied', 'informational', 'unknown_event', 'unmatched')
      else outcome_code is null
    end) is true);

comment on column app.webhook_inbox.outcome_code is
  'Why a succeeded delivery succeeded. `applied` changed state; `informational` and `unknown_event` deliberately changed none; `unmatched` found no enrollment. Null on every non-succeeded status, where `last_error_code` carries the failure instead.';

-- ---------------------------------------------------------------------------
-- Observations
-- ---------------------------------------------------------------------------

create table app.sending_observations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  provider_connection_id uuid not null,
  provider text not null,
  kind text not null,
  source text not null,
  -- Evidence references. A webhook-sourced observation names the inbox row it
  -- came from; a reconcile-sourced one has none and names its cursor instead.
  webhook_inbox_id uuid,
  provider_resource_type text,
  provider_resource_id text,
  provider_step_ordinal integer,
  -- Source-neutral identity evidence. Webhooks fill these from the immutable
  -- parsed payload; reconcile fills only the operands the provider observation
  -- actually carried. Null therefore means "not observed", never "matched".
  observed_provider_campaign_external_id text,
  observed_mailbox_address text,
  observed_lead_email text,
  observed_provena_enrollment_id uuid,
  -- Occurrence, resource creation and receipt are three different times and are
  -- kept apart on purpose: actual-day counting reads occurrence, and paging
  -- through provider history reads creation chronology.
  occurred_at timestamptz not null,
  resource_created_at timestamptz,
  received_at timestamptz not null default pg_catalog.transaction_timestamp(),
  -- Content identity. Two deliveries of the same fact collapse here, whatever
  -- path they arrived by, so a duplicate never counts twice.
  evidence_sha256 text not null,
  -- A second digest binds the normalized reply projection consumed by SND-14.
  -- The body itself remains only in the encrypted webhook inbox until reduction;
  -- this proves the reducer received the same content without duplicating reply
  -- text in the observation ledger.
  reply_content_sha256 text,
  association_state text not null default 'unresolved',
  sequence_enrollment_id uuid,
  campaign_version_id uuid,
  sequence_step_execution_id uuid,
  conflict_reason text,
  -- The application marker. A known fact whose consumer has not landed stays
  -- `pending` rather than being finalized as though it had been applied.
  application_state text not null,
  applied_at timestamptz,
  correlation_id uuid not null,
  constraint sending_observations_connection_fkey
    foreign key (provider_connection_id, provider)
    references app.provider_connections (id, provider) on delete restrict,
  constraint sending_observations_inbox_fkey
    foreign key (webhook_inbox_id, provider_connection_id)
    references app.webhook_inbox (id, provider_connection_id) on delete restrict,
  constraint sending_observations_enrollment_fkey
    foreign key (sequence_enrollment_id)
    references app.sequence_enrollments (id) on delete restrict,
  constraint sending_observations_evidence_key
    unique (provider_connection_id, evidence_sha256),
  constraint sending_observations_kind_check check ((
    kind in (
      'send', 'hard_bounce', 'reply', 'sequence_completed',
      'spam_complaint', 'stop_echo', 'unattributed_inbound',
      'informational', 'unknown_event')) is true),
  constraint sending_observations_source_check check ((
    source in ('webhook', 'reconcile')) is true),
  constraint sending_observations_evidence_sha_check check (
    evidence_sha256 ~ '^[0-9a-f]{64}$'),
  constraint sending_observations_reply_content_sha_check check (
    ((kind in ('reply', 'unattributed_inbound')) =
      (reply_content_sha256 is not null)
    and (reply_content_sha256 is null
      or reply_content_sha256 ~ '^[0-9a-f]{64}$')) is true),
  constraint sending_observations_step_ordinal_check check ((
    provider_step_ordinal is null
      or provider_step_ordinal between 0 and 10000) is true),
  constraint sending_observations_observed_identity_check check ((
    (observed_provider_campaign_external_id is null
      or (observed_provider_campaign_external_id = pg_catalog.btrim(
            observed_provider_campaign_external_id)
        and pg_catalog.length(observed_provider_campaign_external_id) between 1 and 200))
    and (observed_mailbox_address is null
      or (observed_mailbox_address = private.normalize_email(observed_mailbox_address)
        and pg_catalog.length(observed_mailbox_address) between 3 and 320))
    and (observed_lead_email is null
      or (observed_lead_email = private.normalize_email(observed_lead_email)
        and pg_catalog.length(observed_lead_email) between 3 and 320))) is true),
  -- A webhook-sourced fact must name the delivery it came from. Without this a
  -- fact could claim webhook provenance with no protected evidence behind it.
  constraint sending_observations_webhook_evidence_check check ((
    (source = 'webhook') = (webhook_inbox_id is not null)) is true),
  -- Neither webhook routing nor provider reconciliation may attribute a bounce
  -- without these two source-neutral operands. Reconcile needs no webhook row,
  -- but it must retain the identity the provider observation actually carried.
  constraint sending_observations_bounce_identity_check check ((
    kind <> 'hard_bounce' or association_state <> 'attributed'
      or (observed_provider_campaign_external_id is not null
        and observed_lead_email is not null)) is true),
  constraint sending_observations_association_check check ((
    case association_state
      when 'attributed' then sequence_enrollment_id is not null
      when 'conflict' then sequence_enrollment_id is null and conflict_reason is not null
      when 'unresolved' then sequence_enrollment_id is null and conflict_reason is null
      else false
    end) is true),
  -- Execution links are attribution, so they cannot exist without it. This is
  -- what stops an unresolved fact inventing a version or step to satisfy a
  -- required link.
  constraint sending_observations_execution_check check ((
    case
      when association_state = 'attributed' then true
      else campaign_version_id is null and sequence_step_execution_id is null
    end) is true),
  constraint sending_observations_application_check check ((
    case application_state
      when 'applied' then applied_at is not null
      when 'pending' then applied_at is null
      when 'not_applicable' then applied_at is null
      else false
    end) is true),
  -- An informational or unknown delivery changes nothing by construction, so it
  -- can never sit in the pending queue waiting for a consumer that will never
  -- come, and can never claim to have applied anything.
  constraint sending_observations_inert_kind_check check ((
    case
      when kind in ('informational', 'unknown_event')
        then application_state = 'not_applicable' and association_state = 'unresolved'
      else application_state <> 'not_applicable'
    end) is true)
);

-- Named on the terminal side for the same reason as the handoff index below: a
-- state added later is unknown to this predicate, and naming the live side would
-- drop it from the queue of facts awaiting a consumer. Naming the terminal side
-- means an unknown state reads as still awaiting one.
create index sending_observations_pending_idx
  on app.sending_observations (application_state, occurred_at, id)
  where application_state not in ('applied', 'not_applicable');
create index sending_observations_enrollment_idx
  on app.sending_observations (sequence_enrollment_id, occurred_at, id)
  where sequence_enrollment_id is not null;
create index sending_observations_resource_idx
  on app.sending_observations (provider_connection_id, provider_resource_type, provider_resource_id)
  where provider_resource_id is not null;
create index sending_observations_inbox_idx
  on app.sending_observations (webhook_inbox_id)
  where webhook_inbox_id is not null;

comment on table app.sending_observations is
  'One immutable provider fact. Facts are separated from the state transitions they justify: recording one never counts a delivery twice, and a terminal enrollment is not a reason to discard a send, reply or bounce that actually happened. Only the application and attribution markers move after insert.';
comment on column app.sending_observations.evidence_sha256 is
  'Content identity of the fact. The provider signs nothing and retries carry their original timestamps, so the replay defence is content, not transport metadata.';
comment on column app.sending_observations.reply_content_sha256 is
  'SHA-256 of the canonical SND-14 reply projection. It binds reducer inputs without copying reply bodies into the observation ledger.';
comment on column app.sending_observations.application_state is
  'Whether the consumer that owns this fact reduction has applied it. A known fact whose consumer has not landed stays pending; it is never finalized as applied to make an inbox row look complete.';
comment on column app.sending_observations.occurred_at is
  'The provider''s own time for the fact. Kept apart from resource_created_at and received_at because actual-day counting reads occurrence while provider paging reads creation.';
comment on column app.sending_observations.observed_provider_campaign_external_id is
  'Immutable source-neutral identity evidence. When present, reduction requires the exact external campaign mapping on the observation''s provider connection; null means the source did not carry this operand.';
comment on column app.sending_observations.observed_mailbox_address is
  'Immutable normalized mailbox identity observed by the source. Private PII: no runtime table reader is granted.';
comment on column app.sending_observations.observed_lead_email is
  'Immutable normalized recipient identity observed by the source. Private PII: no runtime table reader is granted.';
comment on column app.sending_observations.observed_provena_enrollment_id is
  'Immutable custom enrollment identifier observed by the source. It is attribution evidence, never authority.';

-- Fact columns are immutable; the two markers are not. Splitting them here
-- rather than freezing the whole row is what lets a later consumer settle an
-- attribution or record an application without a second, rewritable copy of the
-- fact existing anywhere.
create function private.protect_sending_observation()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000',
      message = 'Sending observations are immutable.';
  end if;
  if (old.id, old.provider_connection_id, old.provider, old.kind, old.source,
      old.webhook_inbox_id, old.provider_resource_type, old.provider_resource_id,
      old.provider_step_ordinal, old.observed_provider_campaign_external_id,
      old.observed_mailbox_address, old.observed_lead_email,
      old.observed_provena_enrollment_id,
      old.occurred_at, old.resource_created_at, old.received_at,
      old.evidence_sha256, old.reply_content_sha256, old.correlation_id)
     is distinct from
     (new.id, new.provider_connection_id, new.provider, new.kind, new.source,
      new.webhook_inbox_id, new.provider_resource_type, new.provider_resource_id,
      new.provider_step_ordinal, new.observed_provider_campaign_external_id,
      new.observed_mailbox_address, new.observed_lead_email,
      new.observed_provena_enrollment_id,
      new.occurred_at, new.resource_created_at, new.received_at,
      new.evidence_sha256, new.reply_content_sha256, new.correlation_id) then
    raise exception using errcode = '55000',
      message = 'Sending observation facts are immutable; only attribution and application markers may change.';
  end if;
  if old.application_state = 'applied' and new.application_state <> 'applied' then
    raise exception using errcode = '55000',
      message = 'An applied observation cannot be unapplied.';
  end if;
  return new;
end
$function$;

create trigger sending_observations_immutable
before update or delete on app.sending_observations
for each row execute function private.protect_sending_observation();

-- Canonicalization stays inside PostgreSQL so timestamp rendering and null
-- semantics cannot drift between the worker and reducers. The JSON text exists
-- only as transient digest input; no reply content is retained here.
create function private.reply_observation_content_sha256(
  p_external_message_id text,
  p_external_thread_id text,
  p_body_text text,
  p_content_unavailable boolean,
  p_subject text,
  p_reply_sender_address text,
  p_mailbox_address text,
  p_occurred_at timestamptz,
  p_address_differs boolean)
returns text language sql immutable set search_path = '' as $function$
  select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(
      'snd14-reply-content-v1',
      nullif(pg_catalog.btrim(p_external_message_id), ''),
      nullif(pg_catalog.btrim(p_external_thread_id), ''),
      coalesce(p_body_text, ''),
      coalesce(p_content_unavailable, true),
      p_subject,
      nullif(pg_catalog.lower(pg_catalog.btrim(p_reply_sender_address)), ''),
      nullif(pg_catalog.lower(pg_catalog.btrim(p_mailbox_address)), ''),
      extract(epoch from p_occurred_at),
      coalesce(p_address_differs, false))::text,
    'UTF8'), 'sha256'), 'hex')
$function$;
revoke all on function private.reply_observation_content_sha256(
  text,text,text,boolean,text,text,text,timestamptz,boolean) from public;

-- ---------------------------------------------------------------------------
-- Provisional conversations
-- ---------------------------------------------------------------------------

-- Delivery evidence resolves back to the observation that proved it.
--
-- SND-13's contract is idempotent on the observation: a replay must return the
-- original delivery row rather than write a second one. `webhook_inbox_id`
-- cannot serve, because it is null for a reconcile-sourced observation, and
-- `external_event_id` cannot either — the provider is not observed to supply an
-- event identifier and that column's unique index is partial, so leaving it null
-- deduplicates nothing. Without a link there is no way to find the original row
-- at all, and "return the one you wrote" is unimplementable.
alter table app.message_delivery_events
  add column sending_observation_id uuid;

alter table app.message_delivery_events
  add constraint message_delivery_events_observation_fkey
  foreign key (sending_observation_id)
  references app.sending_observations (id) on delete restrict;

-- The refusal, rather than the reducer's own branch, is what makes one
-- observation produce at most one delivery event. A branch is checked under
-- whatever isolation the caller happens to hold; this is checked by the
-- database, so two concurrent deliveries of one fact cannot both write.
create unique index message_delivery_events_observation_key
  on app.message_delivery_events (sending_observation_id)
  where sending_observation_id is not null;

-- One outbound message is one execution. The procedural checks give callers a
-- named conflict; this database invariant also closes the concurrent insert
-- race between attribution and bounce-first reduction.
create unique index sequence_step_executions_message_key
  on app.sequence_step_executions (
    message_id, provider_connection_id, channel, candidacy_id);

comment on column app.message_delivery_events.sending_observation_id is
  'The observation this delivery evidence was reduced from. Null for a row written before observations existed, or by a path that has none.';

alter table app.replies
  add column sending_observation_id uuid;
alter table app.replies
  add constraint replies_sending_observation_fkey
    foreign key (sending_observation_id)
    references app.sending_observations (id) on delete restrict;
create unique index replies_sending_observation_key
  on app.replies (sending_observation_id)
  where sending_observation_id is not null;

comment on column app.replies.sending_observation_id is
  'The exact reply observation reduced into this row. It is the replay key when Instantly supplies no external message id.';

create table app.enrollment_conversations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sequence_enrollment_id uuid not null,
  conversation_id uuid not null,
  company_id uuid not null,
  role_id uuid not null,
  candidacy_id uuid not null,
  campaign_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint enrollment_conversations_enrollment_key unique (sequence_enrollment_id),
  constraint enrollment_conversations_enrollment_fkey
    foreign key (sequence_enrollment_id)
    references app.sequence_enrollments (id) on delete restrict,
  -- The conversation's own scope key, so a mapping cannot claim an owner the
  -- conversation does not have.
  constraint enrollment_conversations_conversation_fkey
    foreign key (conversation_id, company_id, role_id, candidacy_id)
    references app.conversations (id, company_id, role_id, candidacy_id)
    on delete restrict
);

create index enrollment_conversations_conversation_idx
  on app.enrollment_conversations (conversation_id);

comment on table app.enrollment_conversations is
  'One enrollment to one provisional conversation, created before any provider thread exists. A null external thread is never its own dedupe key, so the conversation is identified by this mapping until real thread evidence binds it.';

-- ---------------------------------------------------------------------------
-- Reply classification handoff
-- ---------------------------------------------------------------------------

create table app.reply_classification_handoffs (
  message_id uuid primary key,
  state text not null default 'pending',
  dispatch_attempt integer not null default 1,
  dispatch_generation integer not null default 1,
  backfill_count integer not null default 0,
  last_error_code text,
  acknowledged_at timestamptz,
  acknowledged_generation integer,
  current_outbox_event_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  correlation_id uuid not null,
  constraint reply_classification_handoffs_reply_fkey
    foreign key (message_id) references app.replies (message_id) on delete restrict,
  constraint reply_classification_handoffs_state_check check ((
    state in ('pending', 'accepted', 'failed')) is true),
  constraint reply_classification_handoffs_attempt_check check (
    dispatch_attempt >= 1 and dispatch_generation >= 1
      and backfill_count between 0 and 2),
  -- Acknowledgement is Triage's, and it is scoped to the exact dispatch
  -- generation it answered. Publisher acceptance is not acknowledgement, so
  -- only an acknowledged handoff may be accepted.
  constraint reply_classification_handoffs_ack_check check ((
    case state
      when 'accepted'
        then acknowledged_at is not null and acknowledged_generation is not null
      else acknowledged_at is null and acknowledged_generation is null
    end) is true),
  constraint reply_classification_handoffs_ack_generation_check check ((
    acknowledged_generation is null
    or acknowledged_generation <= dispatch_generation) is true),
  constraint reply_classification_handoffs_current_outbox_fkey
    foreign key (current_outbox_event_id) references app.outbox_events (id)
    on delete restrict deferrable initially deferred
);

create table app.reply_handoff_dispatches (
  message_id uuid not null,
  dispatch_generation integer not null,
  outbox_event_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint reply_handoff_dispatches_pkey
    primary key (message_id, dispatch_generation),
  constraint reply_handoff_dispatches_handoff_fkey foreign key (message_id)
    references app.reply_classification_handoffs (message_id) on delete restrict,
  constraint reply_handoff_dispatches_outbox_key unique (outbox_event_id),
  constraint reply_handoff_dispatches_outbox_fkey foreign key (outbox_event_id)
    references app.outbox_events (id) on delete restrict,
  constraint reply_handoff_dispatches_generation_check check (
    dispatch_generation >= 1)
);

-- Named on the side the contract closes, not the side that is live. A partial
-- index enumerating the live states silently narrows when a state is added: the
-- scanner that reads through it stops offering work in the new state, which for
-- durable pending work means the handoff is forgotten rather than retried.
-- `reply_classification_handoffs_ack_check` ties `accepted` to having an
-- acknowledgement, so acceptance is closed by contract and safe to name; an
-- unrecognised state then reads as still-due, which waits rather than forgets.
create index reply_classification_handoffs_due_idx
  on app.reply_classification_handoffs (state, updated_at, message_id)
  where state <> 'accepted';

create index reply_handoff_dispatches_created_idx
  on app.reply_handoff_dispatches (created_at, message_id, dispatch_generation);

comment on table app.reply_classification_handoffs is
  'Durable pending work for Triage, which does not exist yet. A reply and its handoff are written together; the handoff stays pending until Triage acknowledges it for the exact dispatch generation. Publishing the event is not delivery, and no fixture destination is presented as a live one.';

-- Empty reply content is an evidence state, not message text. Existing rows are
-- available by construction; M12's reply writers set this explicitly.
alter table app.messages
  add column content_availability text not null default 'available';
alter table app.messages
  add constraint messages_content_availability_check check ((
    content_availability = 'available'
    or (content_availability = 'unavailable' and body_text = '')
  ) is true);
alter table app.replies add column external_thread_id_evidence text;
alter table app.replies add constraint replies_thread_evidence_check check (
  external_thread_id_evidence is null
  or pg_catalog.btrim(external_thread_id_evidence) <> '');

-- ---------------------------------------------------------------------------
-- Operator task subject
-- ---------------------------------------------------------------------------

-- The unmatched-identity task names the delivery it could not place. M9 owns
-- the task type vocabulary; this adds only a subject column beside it.
alter table app.operator_tasks
  add column webhook_inbox_id uuid;
alter table app.operator_tasks
  add constraint operator_tasks_webhook_inbox_fkey
    foreign key (webhook_inbox_id) references app.webhook_inbox (id) on delete restrict;

-- ---------------------------------------------------------------------------
-- Ownership, row-level security and grants
-- ---------------------------------------------------------------------------

alter table app.sending_observations enable row level security;
alter table app.enrollment_conversations enable row level security;
alter table app.reply_classification_handoffs enable row level security;
alter table app.reply_handoff_dispatches enable row level security;

revoke all privileges on table
  app.sending_observations,
  app.enrollment_conversations,
  app.reply_classification_handoffs,
  app.reply_handoff_dispatches
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant select on table app.sending_observations to provena_backup;
grant select on table app.enrollment_conversations to provena_backup;
grant select on table app.reply_classification_handoffs to provena_backup;
grant select on table app.reply_handoff_dispatches to provena_backup;

create policy sending_observations_backup_select on app.sending_observations
  as permissive for select to provena_backup using (true);
create policy enrollment_conversations_backup_select on app.enrollment_conversations
  as permissive for select to provena_backup using (true);
create policy reply_classification_handoffs_backup_select on app.reply_classification_handoffs
  as permissive for select to provena_backup using (true);
create policy reply_handoff_dispatches_backup_select on app.reply_handoff_dispatches
  as permissive for select to provena_backup using (true);

-- ---------------------------------------------------------------------------
-- Intake: accept
-- ---------------------------------------------------------------------------

-- One command writes the dedupe identity, the inbox row and the outbox wake, or
-- writes none of them. An accepted delivery that never enqueues its processing
-- is a silent loss; an outbox row without its payload is unprocessable.
--
-- The caller has already authenticated. `p_authenticated_at` is that fact, and
-- it is required rather than nullable: an unauthenticated delivery may never
-- reach durable storage, so there is no shape of this call that records one.
create function private.accept_webhook_event(
  p_provider text,
  p_connection_public_id uuid,
  p_event_type text,
  p_payload jsonb,
  p_payload_sha256 text,
  p_dedupe_key text,
  p_authenticated_at timestamptz,
  p_received_at timestamptz,
  p_correlation_id uuid)
returns table (outcome text, webhook_inbox_id uuid, outbox_event_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare
  connection_row app.provider_connections;
  dedupe_row app.webhook_dedupe_keys;
  existing_inbox_id uuid;
  payload_workspace_id text;
  new_inbox_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  select * into connection_row
  from app.provider_connections as connection
  where connection.public_id = p_connection_public_id
    and connection.provider = p_provider
    and connection.revoked_at is null
  for update;

  if not found then
    return query select 'connection_not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  -- Only a JSON string can latch connection identity. Malformed numbers or
  -- objects must not be coerced into a permanent identity.
  payload_workspace_id := case
    when pg_catalog.jsonb_typeof(p_payload -> 'workspace') = 'string'
      then nullif(pg_catalog.btrim(p_payload ->> 'workspace'), '')
    else null
  end;
  if payload_workspace_id is not null then
    if pg_catalog.length(payload_workspace_id) > 200 then
      raise exception using errcode = '22023',
        message = 'Webhook workspace identity is invalid.';
    end if;

    if nullif(connection_row.config_json ->> 'workspace_id', '') is null then
      update app.provider_connections as connection
      set config_json = pg_catalog.jsonb_set(
            connection.config_json, '{workspace_id}',
            pg_catalog.to_jsonb(payload_workspace_id), true),
          updated_at = pg_catalog.transaction_timestamp()
      where connection.id = connection_row.id
        and nullif(connection.config_json ->> 'workspace_id', '') is null
      returning * into connection_row;
    end if;
  end if;

  -- Content identity, not transport metadata. Instantly signs nothing, supplies
  -- no delivery id and retries carry the original timestamps, so the only
  -- defence against a replay is that the same content lands once.
  insert into app.webhook_dedupe_keys (
    provider_connection_id, event_type, payload_sha256, dedupe_key, expires_at)
  values (
    connection_row.id, p_event_type, p_payload_sha256, p_dedupe_key,
    p_received_at + interval '7 days')
  on conflict (provider_connection_id, dedupe_key) do update
  set event_type = excluded.event_type,
      payload_sha256 = excluded.payload_sha256,
      expires_at = excluded.expires_at,
      latest_webhook_inbox_id = null,
      created_at = p_received_at,
      updated_at = pg_catalog.transaction_timestamp()
  where app.webhook_dedupe_keys.expires_at <= p_received_at
  returning * into dedupe_row;

  if dedupe_row.id is null then
    select key_row.latest_webhook_inbox_id into existing_inbox_id
    from app.webhook_dedupe_keys as key_row
    where key_row.provider_connection_id = connection_row.id
      and key_row.dedupe_key = p_dedupe_key;
    return query select 'duplicate'::text, existing_inbox_id, null::uuid;
    return;
  end if;

  insert into app.webhook_inbox (
    id, provider_connection_id, provider, external_event_id, webhook_dedupe_key_id,
    event_type, payload_json, payload_sha256, signature_verified_at, received_at,
    next_attempt_at, retention_expires_at, correlation_id)
  values (
    new_inbox_id, connection_row.id, p_provider, null, dedupe_row.id,
    p_event_type, p_payload, p_payload_sha256, p_authenticated_at, p_received_at,
    p_received_at, p_received_at + interval '30 days', p_correlation_id);

  update app.webhook_dedupe_keys as key_row
  set latest_webhook_inbox_id = new_inbox_id,
      updated_at = pg_catalog.transaction_timestamp()
  where key_row.id = dedupe_row.id;

  -- The envelope carries identifiers only. No enrollment is matched at accept,
  -- so the aggregate identifiers stay null rather than guessing an owner.
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values (
    new_outbox_id,
    'webhook_inbox',
    new_inbox_id,
    'provena/webhook.process.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'companyId', null,
      'roleId', null,
      'candidacyId', null,
      'recordId', new_inbox_id,
      'providerConnectionId', connection_row.id),
    1,
    'webhook.process.requested.v1:' || new_inbox_id::text,
    p_correlation_id);

  return query select 'accepted'::text, new_inbox_id, new_outbox_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Intake: claim and finalize
-- ---------------------------------------------------------------------------

-- Scan-shaped, because the recovery cron must be able to re-drive a crashed
-- claim on any connection. That is also why the processor's concurrency bound
-- is global rather than keyed on the connection: a per-connection key bounds
-- only the event-triggered path, and this scan walks straight past it.
create function private.claim_webhook_deliveries(
  p_worker_id text,
  p_batch_size integer,
  p_lease_seconds integer,
  p_claim_token uuid,
  p_now timestamptz)
returns table (
  webhook_inbox_id uuid,
  provider_connection_id uuid,
  provider text,
  event_type text,
  payload_json jsonb,
  attempt_count integer,
  correlation_id uuid,
  received_at timestamptz,
  provider_workspace_id text)
language plpgsql security definer set search_path = '' as $function$
begin
  return query
  with claimable as (
    select inbox.id
    from app.webhook_inbox as inbox
    inner join app.provider_connections as connection
      on connection.id = inbox.provider_connection_id
      and connection.provider = inbox.provider
      and connection.revoked_at is null
    where inbox.status in ('pending', 'processing')
      and inbox.next_attempt_at <= p_now
      -- An expired lease is reclaimable. A crashed worker must not hold work
      -- for ever, and this is the only path that re-drives it.
      and (inbox.lease_expires_at is null or inbox.lease_expires_at <= p_now)
    order by inbox.next_attempt_at, inbox.id
    limit greatest(p_batch_size, 0)
    for update skip locked
  ), claimed as (
    update app.webhook_inbox as inbox
    set status = 'processing',
        claimed_by = p_worker_id,
        claim_token = p_claim_token,
        lease_expires_at = p_now + pg_catalog.make_interval(secs => p_lease_seconds),
        last_attempt_at = p_now,
        attempt_count = inbox.attempt_count + 1
    from claimable
    where inbox.id = claimable.id
    returning inbox.*
  )
  select claimed.id, claimed.provider_connection_id, claimed.provider,
    claimed.event_type, claimed.payload_json, claimed.attempt_count,
    claimed.correlation_id, claimed.received_at,
    nullif(connection.config_json ->> 'workspace_id', '')
  from claimed
  inner join app.provider_connections as connection
    on connection.id = claimed.provider_connection_id
    and connection.provider = claimed.provider
    and connection.revoked_at is null;
end
$function$;

-- Raw callbacks may contain addresses and message bodies. Redaction retains the
-- immutable content hash, routing identity, outcome and observation references
-- while removing the duplicated payload after its bounded retention window.
-- A terminally stuck delivery is dead-lettered before redaction so it can never
-- later be claimed with content that no longer exists.
alter table app.webhook_inbox add column payload_redacted_at timestamptz;

create function private.redact_expired_webhook_payloads(
  p_batch_size integer,
  p_now timestamptz)
returns table (redacted_count integer)
language plpgsql security definer set search_path = '' as $function$
declare
  affected integer;
begin
  if p_batch_size < 1 or p_batch_size > 250 or p_now is null then
    raise exception using errcode = '22023',
      message = 'Webhook redaction input is invalid.';
  end if;

  with expired as (
    select inbox.id
    from app.webhook_inbox as inbox
    where inbox.retention_expires_at <= p_now
      and inbox.payload_redacted_at is null
    order by inbox.retention_expires_at, inbox.id
    limit p_batch_size
    for update skip locked
  )
  update app.webhook_inbox as inbox
  set payload_json = '{"redacted":true}'::jsonb,
      payload_redacted_at = p_now,
      status = case when inbox.status in ('pending', 'processing')
        then 'dead_lettered'::app.work_status else inbox.status end,
      last_error_code = case when inbox.status in ('pending', 'processing')
        then 'payload_retention_expired' else inbox.last_error_code end,
      claimed_by = null,
      claim_token = null,
      lease_expires_at = null
  from expired
  where inbox.id = expired.id;
  get diagnostics affected = row_count;

  return query select affected;
end
$function$;

-- Finalization is fenced on the exact claim token. A worker whose lease expired
-- and was reclaimed elsewhere must not be able to finalize the row it lost.
create function private.finalize_webhook_delivery(
  p_webhook_inbox_id uuid,
  p_claim_token uuid,
  p_outcome_code text,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  updated_count integer;
begin
  if p_outcome_code not in ('applied', 'informational', 'unknown_event', 'unmatched') then
    return query select 'invalid_outcome'::text;
    return;
  end if;

  update app.webhook_inbox as inbox
  set status = 'succeeded',
      outcome_code = p_outcome_code,
      processed_at = p_now,
      claimed_by = null,
      claim_token = null,
      lease_expires_at = null,
      last_error_code = null
  where inbox.id = p_webhook_inbox_id
    and inbox.claim_token = p_claim_token;
  get diagnostics updated_count = row_count;

  return query select case when updated_count = 1 then 'finalized' else 'claim_lost' end;
end
$function$;

-- A retryable failure returns the row to the queue with its next attempt time;
-- an exhausted or permanent one dead-letters it. Both keep the payload, because
-- the delivery is the only copy of the content that exists: the provider's
-- activity log carries ids and status but no payload, so nothing is recoverable
-- from it.
create function private.record_webhook_failure(
  p_webhook_inbox_id uuid,
  p_claim_token uuid,
  p_error_code text,
  p_dead_letter boolean,
  p_next_attempt_at timestamptz,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  updated_count integer;
begin
  update app.webhook_inbox as inbox
  set status = case when p_dead_letter then 'dead_lettered'::app.work_status
                    else 'pending'::app.work_status end,
      last_error_code = p_error_code,
      last_attempt_at = p_now,
      next_attempt_at = case when p_dead_letter then inbox.next_attempt_at
                             else coalesce(p_next_attempt_at, p_now) end,
      claimed_by = null,
      claim_token = null,
      lease_expires_at = null
  where inbox.id = p_webhook_inbox_id
    and inbox.claim_token = p_claim_token;
  get diagnostics updated_count = row_count;

  return query select case when updated_count = 1 then 'recorded' else 'claim_lost' end;
end
$function$;

-- ---------------------------------------------------------------------------
-- Identity matcher
-- ---------------------------------------------------------------------------

-- A custom id alone is not authority. The declared connection, the provider
-- campaign and the historical address-to-enrollment mapping must agree, and a
-- supplied enrollment id must agree with them too rather than override them.
-- Missing or contradictory identity becomes unattributed evidence, never a
-- guessed match.
create function private.find_enrollment_for_webhook(
  p_provider_connection_id uuid,
  p_provider_campaign_external_id text,
  p_lead_email text,
  p_provena_enrollment_id uuid)
returns table (
  outcome text,
  sequence_enrollment_id uuid,
  campaign_membership_id uuid,
  company_id uuid,
  person_id uuid,
  sending_inbox_id uuid,
  provider_campaign_id uuid,
  -- Four values the reducers would otherwise each re-read. `channel` decides
  -- whether a fact has a provider campaign to act in at all; `mailbox_address`
  -- is the mailbox the send left from, which the day accounting is kept per;
  -- and `provider_lead_id` is the provider's own handle for this lead, which
  -- the reconcile needs and no webhook payload carries.
  channel text,
  mailbox_address text,
  provider_lead_id text)
language plpgsql security definer set search_path = '' as $function$
declare
  lead_address text;
  campaign_external_id text;
  match_count integer;
  matched app.sending_address_ownership;
begin
  lead_address := private.normalize_email(p_lead_email);
  campaign_external_id := nullif(pg_catalog.btrim(p_provider_campaign_external_id), '');
  if lead_address is null or lead_address = ''
    or campaign_external_id is null
    or pg_catalog.length(campaign_external_id) > 200 then
    return query select 'unmatched'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::text, null::text, null::text;
    return;
  end if;

  select pg_catalog.count(*) into match_count
  from app.sending_address_ownership as ownership
  inner join app.sequence_enrollments as enrollment
    on enrollment.id = ownership.sequence_enrollment_id
  inner join app.provider_campaigns as provider_campaign
    on provider_campaign.id = ownership.provider_campaign_id
   and provider_campaign.provider_connection_id = p_provider_connection_id
  inner join app.provider_object_mappings as campaign_mapping
    on campaign_mapping.id = provider_campaign.provider_mapping_id
   and campaign_mapping.provider_connection_id = p_provider_connection_id
   and campaign_mapping.object_type = 'campaign'
   and campaign_mapping.internal_type = 'provider_campaign'
   and campaign_mapping.internal_id = provider_campaign.id
   and campaign_mapping.external_id = campaign_external_id
  where ownership.normalized_email = lead_address
    and enrollment.provider_connection_id = p_provider_connection_id;

  if match_count = 0 then
    return query select 'unmatched'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::text, null::text, null::text;
    return;
  end if;

  -- Two owners for one address in one provider campaign is contradictory
  -- evidence, and retaining it as a conflict is the only safe answer: a
  -- cross-Company merge on an address match would be worse than no match.
  if match_count > 1 then
    return query select 'conflict'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::text, null::text, null::text;
    return;
  end if;

  select ownership.* into matched
  from app.sending_address_ownership as ownership
  inner join app.sequence_enrollments as enrollment
    on enrollment.id = ownership.sequence_enrollment_id
  inner join app.provider_campaigns as provider_campaign
    on provider_campaign.id = ownership.provider_campaign_id
   and provider_campaign.provider_connection_id = p_provider_connection_id
  inner join app.provider_object_mappings as campaign_mapping
    on campaign_mapping.id = provider_campaign.provider_mapping_id
   and campaign_mapping.provider_connection_id = p_provider_connection_id
   and campaign_mapping.object_type = 'campaign'
   and campaign_mapping.internal_type = 'provider_campaign'
   and campaign_mapping.internal_id = provider_campaign.id
   and campaign_mapping.external_id = campaign_external_id
  where ownership.normalized_email = lead_address
    and enrollment.provider_connection_id = p_provider_connection_id;

  -- A supplied enrollment id that disagrees with the address mapping is
  -- contradictory, not authoritative.
  if p_provena_enrollment_id is not null
     and p_provena_enrollment_id <> matched.sequence_enrollment_id then
    return query select 'conflict'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::text, null::text, null::text;
    return;
  end if;

  return query
  select
    'matched'::text,
    matched.sequence_enrollment_id,
    enrollment.campaign_membership_id,
    matched.company_id,
    matched.person_id,
    matched.sending_inbox_id,
    matched.provider_campaign_id,
    enrollment.channel::text,
    inbox.email::text,
    matched.provider_lead_id
  from app.sequence_enrollments as enrollment
  inner join app.sending_inboxes as inbox on inbox.id = matched.sending_inbox_id
  where enrollment.id = matched.sequence_enrollment_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Recording a fact
-- ---------------------------------------------------------------------------

create function private.record_sending_observation(
  p_provider_connection_id uuid,
  p_kind text,
  p_source text,
  p_webhook_inbox_id uuid,
  p_provider_resource_type text,
  p_provider_resource_id text,
  p_occurred_at timestamptz,
  p_resource_created_at timestamptz,
  p_evidence_sha256 text,
  p_sequence_enrollment_id uuid,
  p_conflict_reason text,
  p_correlation_id uuid,
  p_provider_step_ordinal integer default null,
  p_observed_provider_campaign_external_id text default null,
  p_observed_mailbox_address text default null,
  p_observed_lead_email text default null,
  p_observed_provena_enrollment_id uuid default null,
  p_reply_external_message_id text default null,
  p_reply_external_thread_id text default null,
  p_reply_body_text text default null,
  p_reply_content_unavailable boolean default null,
  p_reply_subject text default null,
  p_reply_sender_address text default null,
  p_reply_address_differs boolean default null)
returns table (outcome text, observation_id uuid, application_state text)
language plpgsql security definer set search_path = '' as $function$
declare
  connection_provider text;
  existing app.sending_observations;
  resolved_association text;
  resolved_application text;
  resolved_campaign_version_id uuid;
  resolved_execution_id uuid;
  normalized_observed_campaign_id text;
  normalized_observed_mailbox text;
  normalized_observed_lead text;
  reply_content_sha text;
  new_id uuid := pg_catalog.gen_random_uuid();
begin
  normalized_observed_campaign_id := nullif(
    pg_catalog.btrim(p_observed_provider_campaign_external_id), '');
  normalized_observed_mailbox := private.normalize_email(p_observed_mailbox_address);
  normalized_observed_lead := private.normalize_email(p_observed_lead_email);
  if p_kind in ('reply', 'unattributed_inbound') then
    reply_content_sha := private.reply_observation_content_sha256(
      p_reply_external_message_id, p_reply_external_thread_id,
      p_reply_body_text, p_reply_content_unavailable, p_reply_subject,
      p_reply_sender_address, p_observed_mailbox_address, p_occurred_at,
      p_reply_address_differs);
  elsif p_kind not in ('reply', 'unattributed_inbound') and (
    p_reply_external_message_id is not null
    or p_reply_external_thread_id is not null
    or p_reply_body_text is not null
    or p_reply_content_unavailable is not null
    or p_reply_subject is not null
    or p_reply_sender_address is not null
    or p_reply_address_differs is not null) then
    raise exception using errcode = '22023',
      message = 'Only reply observations may carry reply content evidence.';
  end if;
  if (p_observed_provider_campaign_external_id is not null
      and (normalized_observed_campaign_id is null
        or pg_catalog.length(normalized_observed_campaign_id) > 200))
    or (p_observed_mailbox_address is not null
      and (normalized_observed_mailbox is null
        or pg_catalog.length(normalized_observed_mailbox) not between 3 and 320))
    or (p_observed_lead_email is not null
      and (normalized_observed_lead is null
        or pg_catalog.length(normalized_observed_lead) not between 3 and 320)) then
    raise exception using errcode = '22023',
      message = 'Sending observation identity evidence is invalid.';
  end if;

  select connection.provider into connection_provider
  from app.provider_connections as connection
  where connection.id = p_provider_connection_id;

  if connection_provider is null then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;

  -- Concurrent deliveries of one physical fact must converge on the existing
  -- observation instead of racing into the unique evidence index. The exact
  -- connection and digest are still compared below; a hash collision only
  -- adds harmless serialization.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sending-observation:' || p_provider_connection_id::text || ':' ||
      p_evidence_sha256,
    0));

  -- Content identity settles duplicates before anything is written, so a
  -- redelivery of the same fact never increments a count a second time.
  select * into existing
  from app.sending_observations as observation
  where observation.provider_connection_id = p_provider_connection_id
    and observation.evidence_sha256 = p_evidence_sha256;

  if found then
    return query select 'duplicate'::text, existing.id, existing.application_state;
    return;
  end if;

  if p_kind in ('informational', 'unknown_event') then
    resolved_association := 'unresolved';
    resolved_application := 'not_applicable';
  elsif p_conflict_reason is not null then
    resolved_association := 'conflict';
    resolved_application := 'pending';
  elsif p_sequence_enrollment_id is not null then
    resolved_association := 'attributed';
    resolved_application := 'pending';
  else
    resolved_association := 'unresolved';
    resolved_application := 'pending';
  end if;

  -- The provider ordinal is evidence only when the enrollment's frozen release
  -- serialization maps it to exactly one source step and exactly one execution.
  -- Current campaign pointers are deliberately absent from this join.
  if resolved_association = 'attributed' and p_provider_step_ordinal is not null then
    select (pg_catalog.array_agg(matched.campaign_version_id))[1],
      (pg_catalog.array_agg(matched.execution_id))[1]
      into resolved_campaign_version_id, resolved_execution_id
    from (
      select enrollment.campaign_version_id,
        execution.id as execution_id
      from app.sequence_enrollments as enrollment
      inner join app.send_release_batches as batch
        on batch.id = enrollment.release_batch_id
      inner join app.provider_campaign_serializations as serialization
        on serialization.id = batch.serialization_id
       and serialization.source_version_id = enrollment.campaign_version_id
       and serialization.acknowledged_at is not null
      cross join lateral pg_catalog.jsonb_array_elements(
        serialization.step_mapping_json) as mapping(value)
      inner join app.campaign_steps as step
        on step.id = case
          when mapping.value->>'sourceStepId'
            ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          then (mapping.value->>'sourceStepId')::uuid end
       and step.campaign_version_id = enrollment.campaign_version_id
       and step.position = case
         when mapping.value->>'sourcePosition' ~ '^[0-9]+$'
         then (mapping.value->>'sourcePosition')::integer end
      inner join app.sequence_step_executions as execution
        on execution.sequence_enrollment_id = enrollment.id
       and execution.campaign_version_id = enrollment.campaign_version_id
       and execution.campaign_step_id = step.id
      where enrollment.id = p_sequence_enrollment_id
        and mapping.value->>'position' ~ '^[0-9]+$'
        and mapping.value->>'sourcePosition' ~ '^[0-9]+$'
        and mapping.value->>'sourceStepId'
          ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        and (mapping.value->>'position')::integer = p_provider_step_ordinal
    ) as matched
    having pg_catalog.count(*) = 1;
  end if;

  insert into app.sending_observations (
    id, provider_connection_id, provider, kind, source, webhook_inbox_id,
    provider_resource_type, provider_resource_id, occurred_at, resource_created_at,
    provider_step_ordinal, observed_provider_campaign_external_id,
    observed_mailbox_address, observed_lead_email, observed_provena_enrollment_id,
    evidence_sha256, reply_content_sha256, association_state,
    sequence_enrollment_id, campaign_version_id, sequence_step_execution_id,
    conflict_reason, application_state, correlation_id)
  values (
    new_id, p_provider_connection_id, connection_provider, p_kind, p_source,
    p_webhook_inbox_id, p_provider_resource_type, p_provider_resource_id,
    p_occurred_at, p_resource_created_at, p_provider_step_ordinal,
    normalized_observed_campaign_id, normalized_observed_mailbox,
    normalized_observed_lead, p_observed_provena_enrollment_id,
    p_evidence_sha256, reply_content_sha, resolved_association,
    case when resolved_association = 'attributed' then p_sequence_enrollment_id end,
    resolved_campaign_version_id, resolved_execution_id,
    case when resolved_association = 'conflict' then p_conflict_reason end,
    resolved_application, p_correlation_id);

  return query
  select
    case resolved_association
      when 'conflict' then 'conflict'
      when 'unresolved' then
        case when resolved_application = 'not_applicable'
          then 'recorded' else 'attribution_pending' end
      else 'recorded'
    end,
    new_id,
    resolved_application;
end
$function$;

-- The marker transition, kept separate from the fact so that applying a
-- reduction can never rewrite the evidence that justified it.
create function private.mark_sending_observation_applied(
  p_observation_id uuid,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  current_state text;
begin
  select observation.application_state into current_state
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if current_state is null then
    return query select 'not_found'::text;
    return;
  end if;

  if current_state = 'not_applicable' then
    return query select 'not_applicable'::text;
    return;
  end if;

  if current_state = 'applied' then
    return query select 'already_applied'::text;
    return;
  end if;

  update app.sending_observations as observation
  set application_state = 'applied', applied_at = p_now
  where observation.id = p_observation_id;

  return query select 'applied'::text;
end
$function$;

-- Bind the attribution a webhook send could not carry.
--
-- The observed `email_sent` payload has no message id, so every webhook-sourced
-- send is provisional when it arrives: the fact is recorded with its content
-- identity and no execution link, and only the reconcile's later read of the
-- provider's own email resource can say which step it was. This is the command
-- that settles it, once.
--
-- Settling is once by construction. A second settlement naming the same pair is
-- `already_settled` and writes nothing; one naming a different pair is a
-- `conflict` rather than a rebind, because two answers to "which step was this"
-- mean the evidence is wrong rather than that the newer one is right.
create function private.settle_sending_observation_attribution(
  p_observation_id uuid,
  p_sequence_step_execution_id uuid,
  p_campaign_version_id uuid,
  p_message_id uuid,
  p_external_message_id text,
  p_sent_body_text text,
  p_subject text,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  execution_row app.sequence_step_executions;
begin
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id;

  if not found then
    return query select 'not_found'::text;
    return;
  end if;

  select * into execution_row
  from app.sequence_step_executions as execution
  where execution.id = p_sequence_step_execution_id;

  if execution_row.id is not null then
    perform 1 from app.sequence_enrollments
      where id = execution_row.sequence_enrollment_id for update;
    perform 1 from app.sequence_step_executions
      where id = p_sequence_step_execution_id for update;
  end if;
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  -- Stated by the command rather than left to the execution-link check
  -- constraint, so the caller gets a named outcome instead of an error whose
  -- message is a constraint name.
  if observation_row.association_state <> 'attributed' then
    return query select 'not_attributed'::text;
    return;
  end if;

  if observation_row.sequence_step_execution_id is not null
    or observation_row.campaign_version_id is not null then
    return query select case
      when observation_row.sequence_step_execution_id
             is not distinct from p_sequence_step_execution_id
        and observation_row.campaign_version_id
             is not distinct from p_campaign_version_id
        and (p_message_id is null or exists (
          select 1
          from app.message_delivery_events as delivery
          inner join app.messages as message on message.id = delivery.message_id
          where delivery.sending_observation_id = p_observation_id
            and delivery.status = 'sent'
            and message.id = p_message_id
            and message.external_message_id = p_external_message_id
            and message.subject is not distinct from p_subject
            and message.body_text = p_sent_body_text))
      then 'already_settled' else 'conflict' end;
    return;
  end if;

  select * into execution_row
  from app.sequence_step_executions as execution
  where execution.id = p_sequence_step_execution_id;

  -- The execution has to belong to the enrollment the fact is attributed to and
  -- to the version being bound. An execution from another enrollment would
  -- attach this send to someone else's sequence.
  if not found
    or execution_row.sequence_enrollment_id
         is distinct from observation_row.sequence_enrollment_id
    or execution_row.campaign_version_id is distinct from p_campaign_version_id then
    return query select 'conflict'::text;
    return;
  end if;

  -- A message another execution already holds is never repointed, and this is
  -- refused before anything is written rather than skipped by a `coalesce`.
  --
  -- The reason is `record_hard_bounce`'s: Enrichment runs its evidence join —
  -- delivery to message to execution to enrollment to membership — *before* it
  -- reads its replay receipt, so moving the link under an applied bounce turns
  -- the replay of that bounce into `not_found`. An invalidation that happened
  -- would stop being able to prove it happened. A later attribution disagreeing
  -- with the link a bounce already hangs from is operator evidence, not a
  -- correction to apply, so the caller gets a named outcome and the rows stand.
  if p_message_id is not null and exists (
    select 1 from app.sequence_step_executions as holder
    where holder.message_id = p_message_id
      and holder.id <> p_sequence_step_execution_id)
  then
    return query select 'conflict'::text;
    return;
  end if;

  if p_message_id is not null and (
    p_external_message_id is null
    or pg_catalog.btrim(p_external_message_id) = ''
    or p_external_message_id <> pg_catalog.btrim(p_external_message_id)
    or p_sent_body_text is null
    or p_subject is null
  ) then
    return query select 'conflict'::text;
    return;
  end if;

  -- The external-message unique index is the final invariant, but letting two
  -- observations race into it would leak a 23505 instead of a domain outcome.
  -- Serialize only this provider/channel/message identity; after the winner
  -- commits, the holder check below makes every loser converge to `conflict`.
  if p_message_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'sending-external-message:' || observation_row.provider_connection_id::text
        || ':email:' || p_external_message_id,
      0));
  end if;

  -- The message is not caller-selected metadata. It must be the provisional
  -- outbound row this exact observation created, and any value already known
  -- on it must agree with the provider evidence being used to settle it.
  if p_message_id is not null and not exists (
    select 1
    from app.message_delivery_events as delivery
    inner join app.messages as message on message.id = delivery.message_id
    where delivery.sending_observation_id = p_observation_id
      and delivery.status = 'sent'
      and message.id = p_message_id
      and (message.external_message_id is null
        or message.external_message_id = p_external_message_id)
      and (message.subject is null or message.subject = p_subject)
      and (message.body_text = '' or message.body_text = p_sent_body_text)
  ) then
    return query select 'conflict'::text;
    return;
  end if;

  if p_message_id is not null and exists (
    select 1
    from app.messages as target
    inner join app.messages as holder
      on holder.provider_connection_id = target.provider_connection_id
     and holder.channel = target.channel
     and holder.external_message_id = p_external_message_id
     and holder.id <> target.id
    where target.id = p_message_id
  ) then
    return query select 'conflict'::text;
    return;
  end if;

  update app.sending_observations as observation
  set sequence_step_execution_id = p_sequence_step_execution_id,
      campaign_version_id = p_campaign_version_id
  where observation.id = p_observation_id;

  if p_message_id is not null then
    update app.messages as message
    set external_message_id = coalesce(message.external_message_id, p_external_message_id),
        subject = coalesce(message.subject, p_subject),
        body_text = case when message.body_text = '' then p_sent_body_text
          else message.body_text end
    where message.id = p_message_id
      and (message.external_message_id is null
        or message.external_message_id = p_external_message_id)
      and (message.subject is null or message.subject = p_subject)
      and (message.body_text = '' or message.body_text = p_sent_body_text);

    update app.sequence_step_executions as execution
    set status = 'sent',
        sent_at = coalesce(execution.sent_at, observation_row.occurred_at),
        message_id = coalesce(execution.message_id, p_message_id)
    where execution.id = p_sequence_step_execution_id;
  end if;

  return query select 'settled'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- Conversations
-- ---------------------------------------------------------------------------

create function private.ensure_enrollment_conversation(
  p_sequence_enrollment_id uuid,
  p_correlation_id uuid)
returns table (outcome text, conversation_id uuid, enrollment_conversation_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare
  enrollment_row app.sequence_enrollments;
  observation_row app.sending_observations;
  candidacy_role_id uuid;
  enrollment_campaign_id uuid;
  existing app.enrollment_conversations;
  new_conversation_id uuid := pg_catalog.gen_random_uuid();
  new_mapping_id uuid := pg_catalog.gen_random_uuid();
begin
  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id
  for update;

  if not found then
    return query select 'not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  select * into existing
  from app.enrollment_conversations as mapping
  where mapping.sequence_enrollment_id = p_sequence_enrollment_id;

  if found then
    return query select 'existing'::text, existing.conversation_id, existing.id;
    return;
  end if;

  select candidacy.role_id into candidacy_role_id
  from app.candidacies as candidacy
  where candidacy.id = enrollment_row.candidacy_id;

  -- The campaign comes from the enrollment's own version rather than from an
  -- argument: the caller knows the enrollment, and a campaign supplied beside it
  -- could disagree with the version the enrollment was released under.
  select campaign_version.campaign_id into enrollment_campaign_id
  from app.campaign_versions as campaign_version
  where campaign_version.id = enrollment_row.campaign_version_id;

  if candidacy_role_id is null or enrollment_row.company_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  -- Created without a provider thread. A null external_thread_id is never a
  -- dedupe key, so this mapping is what identifies the conversation until real
  -- thread evidence arrives.
  insert into app.conversations (
    id, company_id, role_id, candidacy_id, campaign_id, channel,
    provider_connection_id, external_thread_id, status)
  values (
    new_conversation_id, enrollment_row.company_id, candidacy_role_id,
    enrollment_row.candidacy_id, enrollment_campaign_id, enrollment_row.channel,
    enrollment_row.provider_connection_id, null, 'open');

  insert into app.enrollment_conversations (
    id, sequence_enrollment_id, conversation_id, company_id, role_id,
    candidacy_id, campaign_id)
  values (
    new_mapping_id, p_sequence_enrollment_id, new_conversation_id,
    enrollment_row.company_id, candidacy_role_id, enrollment_row.candidacy_id,
    enrollment_campaign_id);

  return query select 'created'::text, new_conversation_id, new_mapping_id;
end
$function$;

-- Binding is identity-consistent or it does not happen. A same-owner
-- provisional duplicate converges on the already-bound canonical conversation;
-- cross-owner evidence is retained as a refusal because a wrong merge would
-- put one Company's reply in another Company's conversation.
create function private.bind_sending_conversation_thread(
  p_conversation_id uuid,
  p_external_thread_id text,
  p_provider_connection_id uuid)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  conversation_row app.conversations;
  canonical_row app.conversations;
  normalized_thread_id text;
begin
  normalized_thread_id := nullif(pg_catalog.btrim(p_external_thread_id), '');
  if normalized_thread_id is null then
    return query select 'invalid_thread_id'::text;
    return;
  end if;

  select * into conversation_row
  from app.conversations as conversation
  where conversation.id = p_conversation_id;

  if not found then
    return query select 'not_found'::text;
    return;
  end if;

  if conversation_row.provider_connection_id <> p_provider_connection_id then
    return query select 'conflict'::text;
    return;
  end if;

  -- Two provisional conversations can discover the same provider thread at
  -- the same time. Serialize that identity before either transaction searches
  -- for or creates its canonical binding; a hash collision only adds harmless
  -- serialization and cannot merge identities because the exact values are
  -- still compared below.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_provider_connection_id::text || ':' || conversation_row.channel::text ||
      ':' || normalized_thread_id,
    0));

  -- Do not retain the target row while waiting for the thread identity. A
  -- competing provisional conversation may become canonical and then need to
  -- lock this row to merge it. Re-read and lock only after winning the shared
  -- identity lock so both paths use one global order.
  select * into conversation_row
  from app.conversations as conversation
  where conversation.id = p_conversation_id
  for update;

  if not found then
    return query select 'not_found'::text;
    return;
  end if;

  if conversation_row.provider_connection_id <> p_provider_connection_id then
    return query select 'conflict'::text;
    return;
  end if;

  if conversation_row.external_thread_id is not null then
    return query select case
      when conversation_row.external_thread_id = normalized_thread_id
        then 'already_bound' else 'conflict' end;
    return;
  end if;

  select * into canonical_row
  from app.conversations as other
  where other.external_thread_id = normalized_thread_id
    and other.provider_connection_id = p_provider_connection_id
    and other.channel = conversation_row.channel
    and other.id <> p_conversation_id
  for update;

  if found then
    if canonical_row.company_id is distinct from conversation_row.company_id
      or canonical_row.role_id is distinct from conversation_row.role_id
      or canonical_row.candidacy_id is distinct from conversation_row.candidacy_id
    then
      return query select 'conflict'::text;
      return;
    end if;

    update app.enrollment_conversations as mapping
    set conversation_id = canonical_row.id
    where mapping.conversation_id = conversation_row.id;

    update app.messages as message
    set conversation_id = canonical_row.id
    where message.conversation_id = conversation_row.id;

    update app.message_drafts as draft
    set conversation_id = canonical_row.id
    where draft.conversation_id = conversation_row.id;

    update app.submissions as submission
    set slack_conversation_id = canonical_row.id
    where submission.slack_conversation_id = conversation_row.id;

    delete from app.conversations as conversation
    where conversation.id = conversation_row.id;

    return query select 'merged'::text;
    return;
  end if;

  update app.conversations as conversation
  set external_thread_id = normalized_thread_id,
      updated_at = pg_catalog.transaction_timestamp()
  where conversation.id = p_conversation_id;

  return query select 'bound'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- Fact reducers
-- ---------------------------------------------------------------------------

-- Record that a send physically happened.
--
-- A webhook send is provisional by nature: the observed `email_sent` payload
-- carries `event_type`, `timestamp`, `campaign_id`, `campaign_name`,
-- `lead_email` and `step` and nothing else — no message identifier and no body
-- (`docs/plans/sending/requirements.md`, "Verify at Instantly"). The fact is
-- recorded either way, because the send happened; what stays unresolved is
-- which step and which copy version it was.
--
-- No execution is touched. The provider's `step` is not taken as evidence
-- either: the one recorded observation of that key's meaning is the reply case,
-- where it reported the step the lead was *on* rather than the step actioned,
-- and its send semantics were left explicitly unconfirmed. Choosing an
-- execution by our own scheduled order instead would assert that sends arrive
-- in order and that none was missed, which is the same guess wearing different
-- clothes. Sent history is therefore absent until the reconcile settles it
-- through `settle_sending_observation_attribution`, which architecture §3.6
-- prescribes, rather than imprecise.
--
-- This never moves `sequence_enrollments.status`. A send arriving after a
-- reply, a stop or a bounce is recorded in full and moves no lifecycle — it is
-- history catching up, not a state change — and that is enforced by this
-- function containing no write to that column rather than by a branch.
create function private.record_send_confirmed(
  p_sequence_enrollment_id uuid,
  p_observation_id uuid,
  p_external_message_id text,
  p_sent_body_text text,
  p_subject text,
  p_occurred_at timestamptz,
  p_freeze_first_sent_at timestamptz,
  p_correlation_id uuid)
returns table (
  outcome text,
  message_id uuid,
  sending_day date,
  ledger_counted boolean,
  sequence_step_execution_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare
  enrollment_row app.sequence_enrollments;
  observation_row app.sending_observations;
  policy_row record;
  conversation_result record;
  candidacy_role_id uuid;
  resolved_day date;
  adopted_message app.messages;
  existing_message_id uuid;
  linked_execution_id uuid;
  new_message_id uuid := pg_catalog.gen_random_uuid();
  counted boolean := false;
begin
  -- Every writer on this row takes the same lock: the observed six seconds
  -- between `email_sent` and `email_bounced` means the send and bounce writers
  -- race routinely rather than exceptionally.
  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id
  for update;

  if not found then
    return query select 'not_found'::text, null::uuid, null::date, false, null::uuid;
    return;
  end if;

  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  -- The caller's pairing is checked rather than trusted: an observation that
  -- names a different enrollment, or is not a send, cannot reduce here.
  if not found
    or observation_row.kind <> 'send'
    or observation_row.sequence_enrollment_id is distinct from p_sequence_enrollment_id
    or observation_row.provider_connection_id is distinct from enrollment_row.provider_connection_id
    or observation_row.occurred_at is distinct from p_occurred_at
    or (observation_row.observed_provena_enrollment_id is not null
      and observation_row.observed_provena_enrollment_id is distinct from p_sequence_enrollment_id)
    or (p_external_message_id is not null
      and p_external_message_id is distinct from (case
        when observation_row.provider_resource_type = 'email'
        then observation_row.provider_resource_id else null end))
    or (p_freeze_first_sent_at is not null
      and p_freeze_first_sent_at is distinct from observation_row.occurred_at) then
    return query select 'observation_mismatch'::text, null::uuid, null::date, false, null::uuid;
    return;
  end if;

  -- Replay is keyed on the observation, which is the reduction unit. A second
  -- delivery of the same send returns the message already written and counts
  -- nothing again.
  if observation_row.application_state = 'applied' then
    select delivery.message_id into existing_message_id
    from app.message_delivery_events as delivery
    where delivery.sending_observation_id = p_observation_id
      and delivery.status = 'sent'
    limit 1;
    return query select 'duplicate'::text, existing_message_id, null::date, false,
      observation_row.sequence_step_execution_id;
    return;
  end if;

  select * into policy_row from private.current_sending_policy();
  resolved_day := (p_occurred_at at time zone policy_row.send_time_zone)::date;

  select candidacy.role_id into candidacy_role_id
  from app.candidacies as candidacy
  where candidacy.id = enrollment_row.candidacy_id;

  if p_external_message_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'sending-external-message:' || enrollment_row.provider_connection_id::text ||
        ':' || enrollment_row.channel::text || ':' || p_external_message_id,
      0));
  end if;

  -- One physical send, one outbound row — adopted rather than deduplicated.
  --
  -- `record_hard_bounce` creates the outbound message itself when a bounce
  -- beats its own send, because a `bounced` execution requires `message_id` by
  -- check constraint and Enrichment reaches the address only through that link.
  -- The spike observed `email_bounced` six seconds after `email_sent` and the
  -- ordering is not guaranteed, so both writers race for the same row and
  -- whichever loses must attach rather than write a second one.
  --
  -- The key is NOT the execution. That would need both writers to resolve the
  -- same execution, and this command resolves none; "create only when the
  -- execution has none" is then satisfied by any execution that has none, which
  -- is every one of them. Nor can the key be a provider identifier: neither
  -- `email_sent` nor `email_bounced` carries one, so one physical send has no
  -- provider-side identity at all.
  --
  -- What is left is the shape only the bounce writer produces: an outbound
  -- message of this enrollment's person carrying a `bounced` delivery event and
  -- no `sent` one. A hard bounce moves the enrollment terminal and cancels its
  -- remaining executions, so there is at most one such row per enrollment.
  --
  -- The case this cannot distinguish, stated rather than assumed away: if an
  -- older step's `email_sent` were still undelivered when a later step bounced,
  -- this adopts the later step's row. Steps are at least a day apart and a
  -- failed webhook delivery was observed retrying an hour later, so it needs a
  -- multi-day delivery outage; the damage is then confined to sent history,
  -- which is already unresolved here, because the address is invalidated and
  -- the enrollment terminated by the bounce either way.
  select message.* into adopted_message
  from app.messages as message
  where message.person_id = enrollment_row.person_id
    and message.candidacy_id = enrollment_row.candidacy_id
    and message.direction = 'outbound'
    and message.channel = enrollment_row.channel
    and message.provider_connection_id = enrollment_row.provider_connection_id
    and exists (
      select 1 from app.message_delivery_events as bounced
      where bounced.message_id = message.id and bounced.status = 'bounced')
    and not exists (
      select 1 from app.message_delivery_events as sent
      where sent.message_id = message.id and sent.status = 'sent')
  order by message.occurred_at, message.id
  limit 1
  for update;

  if found then
    -- Upgraded in place with what the bounce writer could not know, and only
    -- where it knew nothing: the send is the authority on its own subject,
    -- body, provider identifier and send time, and on nothing already recorded.
    -- `delivery_status` is deliberately not among them — a send arriving after
    -- its bounce does not un-bounce the message.
    update app.messages as message
    set subject = coalesce(message.subject, p_subject),
        body_text = case
          when message.body_text = '' and p_sent_body_text is not null
          then p_sent_body_text else message.body_text end,
        external_message_id =
          coalesce(message.external_message_id, p_external_message_id),
        sent_at = coalesce(message.sent_at, p_occurred_at)
    where message.id = adopted_message.id;

    new_message_id := adopted_message.id;

    select execution.id into linked_execution_id
    from app.sequence_step_executions as execution
    where execution.message_id = adopted_message.id
      and execution.sequence_enrollment_id = p_sequence_enrollment_id
    limit 1;
  else
    select * into conversation_result
    from private.ensure_enrollment_conversation(p_sequence_enrollment_id, p_correlation_id);
    if conversation_result.outcome = 'not_found' then
      return query select 'not_found'::text, null::uuid, null::date, false, null::uuid;
      return;
    end if;

    -- `body_text` is not null, so an unavailable body is stored as the empty
    -- string. `webhook_inbox_id` is what lets a reader tell that apart from a
    -- message that genuinely said nothing: it resolves to the observation, which
    -- states whether content was ever available. Without the link the rule in
    -- architecture.md degrades into "empty means whatever the reader assumes".
    insert into app.messages (
      id, conversation_id, company_id, role_id, candidacy_id, person_id,
      channel, direction, sender_actor_kind, sender_sending_inbox_id,
      sender_provider_connection_id, subject, body_text, external_message_id,
      provider_connection_id, webhook_inbox_id, delivery_status, sent_at, occurred_at)
    values (
      new_message_id, conversation_result.conversation_id, enrollment_row.company_id,
      candidacy_role_id, enrollment_row.candidacy_id, enrollment_row.person_id,
      enrollment_row.channel, 'outbound', 'provider'::app.actor_kind,
      enrollment_row.sending_inbox_id, enrollment_row.provider_connection_id,
      p_subject, coalesce(p_sent_body_text, ''), p_external_message_id,
      enrollment_row.provider_connection_id, observation_row.webhook_inbox_id,
      'sent', p_occurred_at, p_occurred_at);
  end if;

  -- The shape M7's invalidation reads, and the twin of the bounce writer's row.
  insert into app.message_delivery_events (
    message_id, status, provider_connection_id, webhook_inbox_id,
    sending_observation_id, occurred_at)
  values (
    new_message_id, 'sent', enrollment_row.provider_connection_id,
    observation_row.webhook_inbox_id, p_observation_id, p_occurred_at);

  -- The observation carries the link the adopted row already had. This command
  -- creates no link of its own, so this can only ever repeat what the bounce
  -- writer established.
  if linked_execution_id is not null then
    update app.sending_observations as observation
    set sequence_step_execution_id = linked_execution_id
    where observation.id = p_observation_id;
  end if;

  -- Frozen once, in the predicate rather than in a branch, so two deliveries
  -- racing cannot both win.
  if p_freeze_first_sent_at is not null then
    update app.campaign_memberships as member
    set first_sent_at = p_freeze_first_sent_at
    where member.id = enrollment_row.campaign_membership_id
      and member.first_sent_at is null;
  end if;

  -- Counted only against a ledger row that exists. This function never creates
  -- one: the table requires a policy snapshot, a matching time zone, an
  -- allowance and a ramp day, and a reducer inventing those would be
  -- fabricating the allowance the send was supposedly made under. A send for a
  -- day nothing authorized is recorded as a fact and counted against nothing,
  -- which is visible rather than quietly wrong.
  update app.mailbox_send_ledger as ledger
  set sent_count = coalesce(ledger.sent_count, 0) + 1,
      last_run_at = p_occurred_at,
      updated_at = pg_catalog.transaction_timestamp()
  where ledger.sending_inbox_id = enrollment_row.sending_inbox_id
    and ledger.policy_day = resolved_day;
  counted := found;

  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  return query select 'recorded'::text, new_message_id, resolved_day, counted,
    linked_execution_id;
end
$function$;

-- Per-lead completion, which is a disposition rather than a provider status.
--
-- The trigger is `campaign_completed_for_lead_without_reply`, and V1-OUT-83 is
-- explicit that it is a confirmation and not the authority: the provider's lead
-- `status` reads Completed for a replied lead and a finished-without-reply lead
-- alike (observed), and the campaign-level `campaign_completed` may mean nothing
-- more than schedule expiry with unfinished leads. So every operand is re-read
-- from Provena's own durable facts under this function's own lock, and the
-- provider's own claim about the lead contributes nothing.
--
-- It writes a completion and nothing else: no reply, no stop, no suppression,
-- and no pipeline state — S7 keeps the candidacy `in_sequence`, because
-- completed-with-no-response is an enrollment disposition rather than a stage.
create function private.record_sequence_completed(
  p_sequence_enrollment_id uuid,
  p_observation_id uuid,
  p_occurred_at timestamptz,
  p_correlation_id uuid)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  enrollment_row app.sequence_enrollments;
  observation_row app.sending_observations;
  missing_step_count integer;
begin
  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id
  for update;

  if not found then
    return query select 'not_found'::text;
    return;
  end if;

  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if not found
    or observation_row.kind <> 'sequence_completed'
    or observation_row.sequence_enrollment_id is distinct from p_sequence_enrollment_id
    or observation_row.provider_connection_id is distinct from enrollment_row.provider_connection_id
    or observation_row.occurred_at is distinct from p_occurred_at
    or (observation_row.observed_provena_enrollment_id is not null
      and observation_row.observed_provena_enrollment_id is distinct from p_sequence_enrollment_id) then
    return query select 'observation_mismatch'::text;
    return;
  end if;

  -- Refusal order is load-bearing, not incidental. A replied enrollment is also
  -- not active, so checking activity first would answer every replied member
  -- with the generic refusal and lose the reason. Replay comes before both, so
  -- a redelivery of a completion already applied is never re-decided against
  -- operands that have moved since.
  if enrollment_row.status = 'completed_no_response' then
    perform private.mark_sending_observation_applied(
      p_observation_id, pg_catalog.transaction_timestamp());
    return query select 'already_completed'::text;
    return;
  end if;

  -- The reply is read as a recorded reply rather than as the `replied` status,
  -- so the two are independent: a reply recorded without its status move, or a
  -- status moved by something else, are different situations and this must not
  -- collapse them. `record_reply` writes `app.replies` in the same transaction
  -- as the inbound message, so the row is the fact.
  if exists (
    select 1
    from app.replies as reply
    inner join app.messages as message on message.id = reply.message_id
    inner join app.enrollment_conversations as mapping
      on mapping.conversation_id = message.conversation_id
    where mapping.sequence_enrollment_id = p_sequence_enrollment_id
      and message.direction = 'inbound')
  then
    perform private.mark_sending_observation_applied(
      p_observation_id, pg_catalog.transaction_timestamp());
    return query select 'refused_reply_recorded'::text;
    return;
  end if;

  if enrollment_row.status <> 'active' then
    if enrollment_row.status in (
      'bounced', 'failed', 'replied', 'stopped', 'suppressed'
    ) then
      perform private.mark_sending_observation_applied(
        p_observation_id, pg_catalog.transaction_timestamp());
    end if;
    return query select 'refused_enrollment_not_active'::text;
    return;
  end if;

  -- FINAL-STEP EVIDENCE. Every actual step, including the final step, must have
  -- a send observation settled onto an execution for that exact step. Repeated
  -- sends or attempts for one earlier step cannot satisfy a later step.
  select pg_catalog.count(*)::integer into missing_step_count
  from app.campaign_steps as step
  where step.campaign_version_id = enrollment_row.campaign_version_id
    and not exists (
      select 1
      from app.sequence_step_executions as execution
      inner join app.sending_observations as observation
        on observation.sequence_step_execution_id = execution.id
       and observation.sequence_enrollment_id = p_sequence_enrollment_id
       and observation.kind = 'send'
      where execution.sequence_enrollment_id = p_sequence_enrollment_id
        and execution.campaign_version_id = enrollment_row.campaign_version_id
        and execution.campaign_step_id = step.id);

  if missing_step_count <> 0 or not exists (
    select 1 from app.campaign_steps as step
    where step.campaign_version_id = enrollment_row.campaign_version_id) then
    return query select 'refused_final_step_evidence_unsupported'::text;
    return;
  end if;

  update app.sequence_enrollments as enrollment
  set status = 'completed_no_response',
      completed_at = p_occurred_at,
      updated_at = pg_catalog.transaction_timestamp()
  where enrollment.id = p_sequence_enrollment_id;

  update app.campaign_memberships as member
  set status = 'completed'
  where member.id = enrollment_row.campaign_membership_id;

  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  return query select 'completed'::text;
end
$function$;

-- Worker-only snapshots for the SND-12 reducers. These are hints for deciding
-- whether to invoke a command; each command repeats the checks under its own
-- enrollment lock and remains authoritative.
create function private.load_send_confirmation_snapshot(
  p_sequence_enrollment_id uuid)
returns jsonb
language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'status', enrollment.status::text,
    'firstSentAt', membership.first_sent_at,
    'mailboxAddress', inbox.email::text,
    'timeZone', policy.send_time_zone)
  from app.sequence_enrollments as enrollment
  inner join app.campaign_memberships as membership
    on membership.id = enrollment.campaign_membership_id
  inner join app.sending_inboxes as inbox
    on inbox.id = enrollment.sending_inbox_id
  cross join lateral private.current_sending_policy() as policy
  where enrollment.id = p_sequence_enrollment_id
$function$;

create function private.load_sequence_completion_snapshot(
  p_sequence_enrollment_id uuid)
returns jsonb
language sql stable security definer set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'status', enrollment.status::text,
    'hasRecordedReply', exists (
      select 1
      from app.replies as reply
      inner join app.messages as message on message.id = reply.message_id
      inner join app.enrollment_conversations as mapping
        on mapping.conversation_id = message.conversation_id
      where mapping.sequence_enrollment_id = enrollment.id
        and message.direction = 'inbound'),
    'allStepsSent',
      exists (
        select 1 from app.campaign_steps as actual_step
        where actual_step.campaign_version_id = enrollment.campaign_version_id)
      and not exists (
        select 1
        from app.campaign_steps as actual_step
        where actual_step.campaign_version_id = enrollment.campaign_version_id
          and not exists (
            select 1
            from app.sequence_step_executions as execution
            inner join app.sending_observations as observation
              on observation.sequence_step_execution_id = execution.id
             and observation.sequence_enrollment_id = enrollment.id
             and observation.kind = 'send'
            where execution.sequence_enrollment_id = enrollment.id
              and execution.campaign_version_id = enrollment.campaign_version_id
              and execution.campaign_step_id = actual_step.id)))
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id
$function$;

-- A hard bounce: the address died, and Sending's evidence of it.
--
-- This writes evidence and stops sending. It never suppresses a Person,
-- invalidates a contact or writes a membership status — the named-member
-- projection is Enrichment's, called after this with the row this returns.
--
-- It marks no execution `bounced` either. Which step bounced is sent-history
-- attribution and belongs to the send reducer; the provider gives no message
-- identifier to establish it, and asserting a step would be a guess written into
-- history. Cancelling the enrollment's non-terminal executions and moving the
-- enrollment is correct whichever step the provider was reporting.
-- It takes no enrollment argument. SND-13's port sends the enrollment the fact
-- was attributed to, and this command has no use for it: the enrollment is
-- resolved from the evidence and returned, and the reducer compares the two.
-- Accepting the caller's claim here and checking it would move that comparison
-- inside, leaving the reducer's own guard unable to fire — fencing that pretends
-- to a guarantee it no longer provides. A parameter that is accepted and ignored
-- is worse than one that is absent, because it reads as though it were honoured.
--
-- Reassignment must take this lock before changing the predecessor or inserting
-- its successor. It sits at the membership rank, after the membership row and
-- before any enrollment row, so bounce replay and reassignment cannot pass one
-- another between the two independently replayable receipts.
create function private.lock_sequence_membership_channel(
  p_campaign_membership_id uuid,
  p_channel text)
returns void
language plpgsql security definer set search_path = '' as $function$
begin
  if p_campaign_membership_id is null
    or p_channel is null
    or p_channel not in ('email', 'linkedin') then
    raise exception using errcode = '22023',
      message = 'Sequence membership lock input is invalid.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'sequence-membership-channel:' || p_campaign_membership_id::text || ':' || p_channel,
    0));
end
$function$;

comment on function private.lock_sequence_membership_channel(uuid,text) is
  'Mandatory serialization protocol for bounce reduction and the future SND-16 reassignment writer: after locking the membership and before any enrollment row, take this transaction advisory lock. This function does not implement reassignment and is not granted to a runtime role.';

create function private.record_hard_bounce(
  p_observation_id uuid,
  p_correlation_id uuid)
returns table (
  outcome text,
  delivery_event_id uuid,
  contact_method_id uuid,
  campaign_membership_id uuid,
  sequence_enrollment_id uuid,
  observed_at timestamptz)
language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  enrollment_row app.sequence_enrollments;
  successor_row app.sequence_enrollments;
  candidacy_role_id uuid;
  campaign_id uuid;
  resolved_provider_campaign_id uuid;
  sending_domain_id uuid;
  successor_id uuid;
  conversation_result record;
  existing_event app.message_delivery_events;
  adopted_message app.messages;
  candidate_count integer;
  target_message_id uuid;
  target_execution_id uuid;
  new_event_id uuid := pg_catalog.gen_random_uuid();
begin
  -- Discover identifiers without locks, then take every required rank in the
  -- shared order. Predicates are re-read after the complete lock set exists.
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id;

  if not found then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz;
    return;
  end if;

  if observation_row.kind <> 'hard_bounce' then
    return query select 'severity_unestablished'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::timestamptz;
    return;
  end if;

  -- The enrollment is resolved from the evidence, never from the caller's
  -- claim, and returned so the caller can compare the two. Evidence belonging to
  -- another enrollment would invalidate a third party's address with every layer
  -- agreeing: Enrichment checks that its own join is internally consistent, and
  -- never that it agrees with the enrollment anyone asked about. There is
  -- exactly one place those two facts can be compared, and returning the
  -- resolved value is what puts them there.
  if observation_row.sequence_enrollment_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz;
    return;
  end if;

  select enrollment.* into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = observation_row.sequence_enrollment_id;

  if not found then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::timestamptz;
    return;
  end if;

  select candidacy.role_id into candidacy_role_id
  from app.candidacies as candidacy where candidacy.id = enrollment_row.candidacy_id;
  select member.campaign_id into campaign_id
  from app.campaign_memberships as member
  where member.id = enrollment_row.campaign_membership_id;
  select inbox.sending_domain_id into sending_domain_id
  from app.sending_inboxes as inbox where inbox.id = enrollment_row.sending_inbox_id;

  select ownership.provider_campaign_id into resolved_provider_campaign_id
  from app.sending_address_ownership as ownership
  where ownership.sequence_enrollment_id = enrollment_row.id;

  perform 1 from app.companies where id = enrollment_row.company_id for share;
  perform 1 from app.roles where id = candidacy_role_id for key share;
  perform 1 from app.campaigns where id = campaign_id for key share;
  perform 1 from app.provider_campaigns
    where id = resolved_provider_campaign_id for key share;
  perform 1 from app.people where id = enrollment_row.person_id for no key update;
  perform 1 from app.sending_domains where id = sending_domain_id for key share;
  perform 1 from app.sending_inboxes where id = enrollment_row.sending_inbox_id for key share;
  perform 1 from app.candidacies where id = enrollment_row.candidacy_id for key share;
  perform 1 from app.contact_methods where id = enrollment_row.contact_method_id for key share;
  perform 1 from app.campaign_memberships
    where id = enrollment_row.campaign_membership_id for key share;

  -- Shared reassign/bounce serialization point. Discover the live successor only
  -- after it is held, otherwise a successor committed while the predecessor lock
  -- is awaited would be acquired later than messages and delivery rows.
  perform private.lock_sequence_membership_channel(
    enrollment_row.campaign_membership_id, enrollment_row.channel::text);
  select successor.id into successor_id
  from app.sequence_enrollments as successor
  where successor.campaign_membership_id = enrollment_row.campaign_membership_id
    and successor.channel = enrollment_row.channel
    and successor.id <> enrollment_row.id
    and successor.status in ('pending', 'active', 'stopping', 'paused')
    and successor.contact_method_id = enrollment_row.contact_method_id;

  perform 1 from app.sequence_enrollments as locked_enrollment
    where locked_enrollment.id = enrollment_row.id
       or locked_enrollment.id = successor_id
    order by locked_enrollment.id for update;
  perform 1 from app.sequence_step_executions as locked_execution
    where locked_execution.sequence_enrollment_id = enrollment_row.id
       or locked_execution.sequence_enrollment_id = successor_id
    order by locked_execution.id for update;

  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = observation_row.sequence_enrollment_id;
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if observation_row.sequence_enrollment_id is distinct from enrollment_row.id then
    return query select 'observation_mismatch'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::timestamptz;
    return;
  end if;

  -- Re-prove the complete persisted scope after all earlier-ranked locks. The
  -- observation's enrollment pointer is attribution, not authority: a worker or
  -- reconcile defect must not turn a fact from one connection/campaign/mailbox
  -- into delivery evidence for another address.
  if not exists (
    select 1
    from app.sequence_enrollments as scoped_enrollment
    inner join app.campaign_memberships as scoped_member
      on scoped_member.id = scoped_enrollment.campaign_membership_id
     and scoped_member.candidacy_id = scoped_enrollment.candidacy_id
     and scoped_member.person_id = scoped_enrollment.person_id
    inner join app.candidacies as scoped_candidacy
      on scoped_candidacy.id = scoped_enrollment.candidacy_id
     and scoped_candidacy.person_id = scoped_enrollment.person_id
     and scoped_candidacy.role_id = scoped_member.role_id
    inner join app.campaigns as scoped_campaign
      on scoped_campaign.id = scoped_member.campaign_id
     and scoped_campaign.role_id = scoped_member.role_id
     and scoped_campaign.company_id = scoped_enrollment.company_id
    inner join app.sending_inboxes as scoped_inbox
      on scoped_inbox.id = scoped_enrollment.sending_inbox_id
     and scoped_inbox.company_id = scoped_enrollment.company_id
     and scoped_inbox.provider_connection_id = observation_row.provider_connection_id
    inner join app.sending_domains as scoped_domain
      on scoped_domain.id = scoped_inbox.sending_domain_id
     and scoped_domain.role_id = scoped_member.role_id
     and scoped_domain.company_id = scoped_enrollment.company_id
    inner join app.contact_methods as scoped_contact
      on scoped_contact.id = scoped_enrollment.contact_method_id
     and scoped_contact.person_id = scoped_enrollment.person_id
    inner join app.sending_address_ownership as scoped_ownership
      on scoped_ownership.sequence_enrollment_id = scoped_enrollment.id
     and scoped_ownership.sending_inbox_id = scoped_enrollment.sending_inbox_id
     and scoped_ownership.company_id = scoped_enrollment.company_id
     and scoped_ownership.person_id = scoped_enrollment.person_id
     and scoped_ownership.normalized_email = scoped_contact.normalized_value
    inner join app.provider_campaigns as scoped_provider_campaign
      on scoped_provider_campaign.id = scoped_ownership.provider_campaign_id
     and scoped_provider_campaign.campaign_id = scoped_member.campaign_id
     and scoped_provider_campaign.role_id = scoped_member.role_id
     and scoped_provider_campaign.company_id = scoped_enrollment.company_id
     and scoped_provider_campaign.sending_inbox_id = scoped_enrollment.sending_inbox_id
     and scoped_provider_campaign.provider_connection_id = observation_row.provider_connection_id
    left join app.provider_object_mappings as scoped_campaign_mapping
      on scoped_campaign_mapping.id = scoped_provider_campaign.provider_mapping_id
     and scoped_campaign_mapping.provider_connection_id = observation_row.provider_connection_id
     and scoped_campaign_mapping.object_type = 'campaign'
     and scoped_campaign_mapping.internal_type = 'provider_campaign'
     and scoped_campaign_mapping.internal_id = scoped_provider_campaign.id
    where scoped_enrollment.id = observation_row.sequence_enrollment_id
      and scoped_enrollment.channel = 'email'
      and scoped_enrollment.provider_connection_id = observation_row.provider_connection_id
      and observation_row.association_state = 'attributed'
      and resolved_provider_campaign_id = scoped_provider_campaign.id
      and (observation_row.observed_provider_campaign_external_id is null
        or scoped_campaign_mapping.external_id
          = observation_row.observed_provider_campaign_external_id)
      and (observation_row.observed_mailbox_address is null
        or private.normalize_email(scoped_inbox.email::text)
          = observation_row.observed_mailbox_address)
      and (observation_row.observed_lead_email is null
        or (scoped_ownership.normalized_email = observation_row.observed_lead_email
          and scoped_contact.normalized_value = observation_row.observed_lead_email))
      and (observation_row.observed_provena_enrollment_id is null
        or scoped_enrollment.id = observation_row.observed_provena_enrollment_id)
  ) then
    return query select 'observation_mismatch'::text, null::uuid, null::uuid,
      null::uuid, enrollment_row.id, observation_row.occurred_at;
    return;
  end if;

  -- Replay is the observation, and it is answered from the stored row rather
  -- than re-derived, so a redelivery cannot answer with a different address than
  -- the invalidation it already caused was made against.
  select * into existing_event
  from app.message_delivery_events as delivery
  where delivery.sending_observation_id = p_observation_id;

  if found then
    new_event_id := existing_event.id;
    target_message_id := existing_event.message_id;
    select execution.id into target_execution_id
    from app.sequence_step_executions as execution
    where execution.sequence_enrollment_id = enrollment_row.id
      and execution.message_id = target_message_id;
    if target_execution_id is null then
      return query select 'observation_mismatch'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
  end if;

  -- Exact settled execution evidence wins and is never replaced by a temporal
  -- guess. A linked message must remain in the observation's recipient scope.
  if observation_row.sequence_step_execution_id is not null then
    select execution.id, execution.message_id
      into target_execution_id, target_message_id
    from app.sequence_step_executions as execution
    where execution.id = observation_row.sequence_step_execution_id
      and execution.sequence_enrollment_id = enrollment_row.id
      and execution.campaign_version_id = observation_row.campaign_version_id;
    if target_execution_id is null then
      return query select 'execution_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
  end if;

  if observation_row.provider_resource_type = 'email'
    and observation_row.provider_resource_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'sending-external-message:' || enrollment_row.provider_connection_id::text ||
        ':' || enrollment_row.channel::text || ':' ||
        observation_row.provider_resource_id,
      0));
  end if;

  -- Exact external identity proves the message when the provider supplies it.
  -- Its absence is valid: the observed Instantly payload usually has no email id.
  if observation_row.provider_resource_type = 'email'
    and observation_row.provider_resource_id is not null then
    select message.* into adopted_message
    from app.messages as message
    where message.provider_connection_id = enrollment_row.provider_connection_id
      and message.channel = enrollment_row.channel
      and message.external_message_id = observation_row.provider_resource_id
    for update;
    if adopted_message.id is not null then
      if adopted_message.person_id is distinct from enrollment_row.person_id
        or adopted_message.candidacy_id is distinct from enrollment_row.candidacy_id
        or adopted_message.direction <> 'outbound' then
        return query select 'message_unresolved'::text, null::uuid, null::uuid,
          null::uuid, enrollment_row.id, observation_row.occurred_at;
        return;
      end if;
      if target_message_id is not null
        and target_message_id is distinct from adopted_message.id then
        return query select 'observation_mismatch'::text, null::uuid, null::uuid,
          null::uuid, enrollment_row.id, observation_row.occurred_at;
        return;
      end if;
      target_message_id := adopted_message.id;
    end if;
  end if;

  if target_message_id is not null then
    select message.* into adopted_message
    from app.messages as message
    where message.id = target_message_id
    for update;
    if adopted_message.id is null
      or adopted_message.person_id is distinct from enrollment_row.person_id
      or adopted_message.candidacy_id is distinct from enrollment_row.candidacy_id
      or adopted_message.provider_connection_id
           is distinct from enrollment_row.provider_connection_id
      or adopted_message.channel is distinct from enrollment_row.channel
      or adopted_message.direction <> 'outbound'
      or (observation_row.provider_resource_type = 'email'
        and adopted_message.external_message_id is not null
        and adopted_message.external_message_id
          is distinct from observation_row.provider_resource_id) then
      return query select 'message_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
    if observation_row.provider_resource_type = 'email' then
      update app.messages
      set external_message_id = observation_row.provider_resource_id
      where id = target_message_id and external_message_id is null;
    end if;
  end if;

  -- Without exact identity, adoption is permitted only when there is exactly one
  -- clean sent candidate already linked to this enrollment. Timestamps constrain
  -- eligibility but never choose among multiple candidates.
  if target_message_id is null
    and observation_row.provider_resource_type is distinct from 'email' then
    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(message.id order by message.id))[1],
      (pg_catalog.array_agg(execution.id order by execution.id))[1]
      into candidate_count, target_message_id, target_execution_id
    from app.messages as message
    inner join app.sequence_step_executions as execution
      on execution.message_id = message.id
     and execution.sequence_enrollment_id = enrollment_row.id
    where message.person_id = enrollment_row.person_id
      and message.candidacy_id = enrollment_row.candidacy_id
      and message.direction = 'outbound'
      and message.channel = enrollment_row.channel
      and message.provider_connection_id = enrollment_row.provider_connection_id
      and message.occurred_at <= observation_row.occurred_at
      and exists (select 1 from app.message_delivery_events as sent
        where sent.message_id = message.id and sent.status = 'sent')
      and not exists (select 1 from app.message_delivery_events as bounced
        where bounced.message_id = message.id and bounced.status = 'bounced');
    if candidate_count > 1 then
      return query select 'message_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
  end if;

  if target_message_id is not null and target_execution_id is null then
    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(execution.id order by execution.id))[1]
      into candidate_count, target_execution_id
    from app.sequence_step_executions as execution
    where execution.message_id = target_message_id
      and execution.sequence_enrollment_id = enrollment_row.id;
    if candidate_count > 1 then
      return query select 'execution_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
  end if;

  -- The link, and the provisional message when the bounce beat its own send.
  --
  -- It cannot be waited out. A `bounced` execution requires `message_id` by
  -- check constraint, and Enrichment reaches the membership only by joining
  -- message to execution, so a bounce with no linked message never invalidates
  -- the address at all — it would surface as `not_found`, indistinguishable from
  -- a bad fixture. The spike observed the two events six seconds apart, so this
  -- is the ordinary ordering rather than a race.
  --
  -- Exact serialized step evidence may already have settled the execution. If
  -- not, a single eligible execution is safe to link; multiple candidates stay
  -- unresolved rather than inventing sent-history attribution.
  if target_execution_id is null then
    select pg_catalog.count(*)::integer,
      (pg_catalog.array_agg(execution.id order by execution.id))[1]
      into candidate_count, target_execution_id
    from app.sequence_step_executions as execution
    where execution.sequence_enrollment_id = enrollment_row.id
      and execution.message_id is null
      and (observation_row.sequence_step_execution_id is null
        or execution.id = observation_row.sequence_step_execution_id);

    if candidate_count > 1 then
      return query select 'execution_unresolved'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;

    -- Local release history can be behind the provider, so a bounce for an
    -- enrollment with no execution at all waits rather than refusing: the
    -- pending observation is the reconcile's recovery signal. This is a
    -- different situation from the ordering above and must not collapse into it.
    if target_execution_id is null then
      return query select 'execution_unresolved'::text, null::uuid, null::uuid,
        null::uuid, null::uuid, null::timestamptz;
      return;
    end if;

    if target_message_id is null then
      select * into conversation_result
      from private.ensure_enrollment_conversation(enrollment_row.id, p_correlation_id);
      if conversation_result.outcome = 'not_found' then
        return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
          null::uuid, null::timestamptz;
        return;
      end if;

      -- Every clause of Enrichment's predicate, because a row missing any one of
      -- them is invisible to the join and the address is silently never
      -- invalidated with nothing to show why. `body_text = ''` is permitted only
      -- alongside the observation link: the bounce proves a message was sent,
      -- not what it said.
      target_message_id := pg_catalog.gen_random_uuid();
      insert into app.messages (
        id, conversation_id, company_id, role_id, candidacy_id, person_id,
        channel, direction, sender_actor_kind, sender_sending_inbox_id,
        sender_provider_connection_id, body_text, provider_connection_id,
        webhook_inbox_id, delivery_status, occurred_at)
      values (
        target_message_id, conversation_result.conversation_id,
        enrollment_row.company_id, candidacy_role_id, enrollment_row.candidacy_id,
        enrollment_row.person_id, enrollment_row.channel, 'outbound',
        'provider'::app.actor_kind, enrollment_row.sending_inbox_id,
        enrollment_row.provider_connection_id, '',
        enrollment_row.provider_connection_id, observation_row.webhook_inbox_id,
        'bounced', observation_row.occurred_at);

      if observation_row.provider_resource_type = 'email' then
        update app.messages
        set external_message_id = observation_row.provider_resource_id
        where id = target_message_id;
      end if;
    end if;

    update app.sequence_step_executions as execution
    set message_id = target_message_id
    where execution.id = target_execution_id
      and execution.message_id is null;

    if not found and not exists (
      select 1 from app.sequence_step_executions
      where id = target_execution_id and message_id = target_message_id) then
      return query select 'observation_mismatch'::text, null::uuid, null::uuid,
        null::uuid, enrollment_row.id, observation_row.occurred_at;
      return;
    end if;
  end if;

  if existing_event.id is null then
    insert into app.message_delivery_events (
      id, message_id, status, provider_connection_id, webhook_inbox_id,
      sending_observation_id, failure_code, occurred_at)
    values (
      new_event_id, target_message_id, 'bounced',
      enrollment_row.provider_connection_id, observation_row.webhook_inbox_id,
      p_observation_id, 'hard_bounce', observation_row.occurred_at);
  end if;

  -- Stopped by naming the terminal side. An execution state this reducer has
  -- never heard of is stopped rather than silently left to send to a dead
  -- address, which is the direction the unknown value has to land on.
  update app.sequence_step_executions as execution
  set status = 'cancelled'
  where execution.sequence_enrollment_id = enrollment_row.id
    and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

  -- A replied, suppressed or stopped enrollment keeps its own disposition. The
  -- bounce is still persisted and the address is still invalidated; history is
  -- never rewritten to say the member bounced.
  if enrollment_row.status in ('pending', 'active', 'stopping', 'paused') then
    update app.sequence_enrollments as enrollment
    set status = 'bounced',
        completed_at = observation_row.occurred_at,
        updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = enrollment_row.id;
  end if;

  -- The reassignment case, which architecture.md states as two rows rather than
  -- one. When the bounce names an old lead, the membership's current enrollment
  -- is stopped only if it still sends to the same address. Collapsing this into
  -- "stop this membership's current enrollment" would end a live sequence to a
  -- working address on the strength of a bounce from a dead one.
  select * into successor_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = successor_id
    and enrollment.status in ('pending', 'active', 'stopping', 'paused')
    and enrollment.contact_method_id = enrollment_row.contact_method_id;

  if found then
    update app.sequence_step_executions as execution
    set status = 'cancelled'
    where execution.sequence_enrollment_id = successor_row.id
      and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

    update app.sequence_enrollments as enrollment
    set status = 'bounced',
        completed_at = observation_row.occurred_at,
        updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = successor_row.id;
  end if;

  return query select case when existing_event.id is null then 'recorded' else 'duplicate' end,
    new_event_id,
    enrollment_row.contact_method_id, enrollment_row.campaign_membership_id,
    enrollment_row.id, observation_row.occurred_at;
end
$function$;

-- A spam complaint, which suppresses at the Company and never here.
--
-- This function writes no suppression of its own. M11 owns the Company-scoped
-- cascade — the strong Company guard, sorted Person and contact-safety locks,
-- the descendant control intent — and a second writer reaching those rows in a
-- different order is a deadlock waiting for the first concurrent complaint.
-- Everything this does is resolve the fact's subject and delegate.
--
-- §9 records that the complaint source contract is unproven at the provider, so
-- nothing currently produces this observation. The reducer exists because the
-- alternative is a fact with no consumer arriving one day and being dropped.
create function private.record_spam_complaint(
  p_observation_id uuid,
  p_correlation_id uuid)
returns table (
  outcome text,
  suppression_id uuid,
  stopping_enrollment_count integer,
  queued_provider_stop_count integer)
language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  enrollment_row app.sequence_enrollments;
  applied record;
begin
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if not found
    or observation_row.kind <> 'spam_complaint'
    or observation_row.sequence_enrollment_id is null then
    return query select 'not_found'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = observation_row.sequence_enrollment_id;

  if not found then
    return query select 'not_found'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  -- M11 validates the protected webhook artifact itself. The observation
  -- remains this reducer's exact fact identity, while its immutable inbox link
  -- supplies M11's source and replay key.
  select * into applied
  from private.apply_triggered_company_suppression(
    observation_row.provider_connection_id,
    enrollment_row.company_id,
    enrollment_row.person_id,
    enrollment_row.contact_method_id,
    'complaint',
    'provider_event',
    observation_row.webhook_inbox_id,
    observation_row.occurred_at,
    p_correlation_id);

  return query select applied.outcome, applied.suppression_id,
    applied.stopping_enrollment_count, applied.queued_provider_stop_count;
end
$function$;

-- An inbound message that matched no enrollment.
--
-- It raises operator evidence and does nothing else. In particular it writes no
-- reply and no `app.replies` row: an unmatched inbound has no enrollment, so it
-- has no candidacy to move and no membership to complete, and manufacturing one
-- to give Triage something to read would attribute a stranger's mail to whoever
-- the address happened to resemble.
--
-- The provider was observed attaching replies by the replying address rather
-- than by thread, and a reply from a base address to a `+alias` lead landed on a
-- different lead in a different campaign. So an unmatched inbound is the
-- expected residue of that behaviour rather than a rare fault, and the task is
-- deduplicated on the observation so a redelivery does not raise a second one.
create function private.record_unattributed_inbound(
  p_observation_id uuid,
  p_external_message_id text,
  p_external_thread_id text,
  p_body_text text,
  p_content_unavailable boolean,
  p_subject text,
  p_sender_address text,
  p_mailbox_address text,
  p_occurred_at timestamptz,
  p_correlation_id uuid,
  p_address_differs boolean default false)
returns table (outcome text, message_id uuid, handoff_state text,
  outbox_event_id uuid, operator_task_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  inbox_row app.sending_inboxes;
  existing_message_id uuid;
  new_conversation_id uuid := pg_catalog.gen_random_uuid();
  new_message_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
  task_id uuid;
begin
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if not found or observation_row.kind <> 'unattributed_inbound' then
    return query select 'not_found'::text, null::uuid, null::text,
      null::uuid, null::uuid;
    return;
  end if;

  -- An observation that names an enrollment is not unattributed, whatever its
  -- kind says. Recording it here would leave a matched reply as operator
  -- evidence and never hand it to Triage.
  if observation_row.sequence_enrollment_id is not null then
    return query select 'observation_mismatch'::text, null::uuid, null::text,
      null::uuid, null::uuid;
    return;
  end if;

  if observation_row.occurred_at is distinct from p_occurred_at
    or observation_row.observed_mailbox_address
      is distinct from private.normalize_email(p_mailbox_address)
    or p_external_message_id is distinct from (case
      when observation_row.provider_resource_type = 'email'
      then observation_row.provider_resource_id else null end)
    or observation_row.reply_content_sha256 is distinct from
      private.reply_observation_content_sha256(
        p_external_message_id, p_external_thread_id, p_body_text,
        p_content_unavailable, p_subject, p_sender_address,
        p_mailbox_address, p_occurred_at, p_address_differs) then
    return query select 'observation_mismatch'::text, null::uuid, null::text,
      null::uuid, null::uuid;
    return;
  end if;

  select reply.message_id into existing_message_id
  from app.replies as reply
  where reply.sending_observation_id = p_observation_id;
  if existing_message_id is not null then
    return query select 'duplicate'::text, existing_message_id, handoff.state,
      null::uuid, null::uuid
    from app.reply_classification_handoffs as handoff
    where handoff.message_id = existing_message_id;
    return;
  end if;

  if p_external_message_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'sending-external-message:' || observation_row.provider_connection_id::text ||
        ':email:' || p_external_message_id,
      0));
    select message.id into existing_message_id
    from app.messages as message
    where message.provider_connection_id = observation_row.provider_connection_id
      and message.channel = 'email'
      and message.external_message_id = p_external_message_id;
    if existing_message_id is not null then
      return query select 'observation_mismatch'::text, null::uuid, null::text,
        null::uuid, null::uuid;
      return;
    end if;
  end if;

  -- Mailbox is recipient evidence, not authority to attach a Company, Role or
  -- candidacy. Ambiguous or absent evidence still preserves the ownerless reply.
  if nullif(pg_catalog.btrim(p_mailbox_address), '') is not null then
    select inbox.* into inbox_row
    from app.sending_inboxes as inbox
    where inbox.provider_connection_id = observation_row.provider_connection_id
      and pg_catalog.lower(inbox.email::text) =
        pg_catalog.lower(pg_catalog.btrim(p_mailbox_address))
    order by inbox.id
    limit 1;
  end if;

  insert into app.conversations (
    id, company_id, role_id, channel, provider_connection_id,
    external_thread_id, subject_snapshot, status, last_message_at)
  values (
    new_conversation_id, null, null, 'email',
    observation_row.provider_connection_id,
    null, p_subject, 'unmatched',
    p_occurred_at);

  insert into app.messages (
    id, conversation_id, company_id, role_id, candidacy_id, person_id,
    channel, direction, sender_actor_kind, sender_provider_connection_id,
    subject, body_text, content_availability,
    external_message_id, provider_connection_id, webhook_inbox_id,
    delivery_status, occurred_at)
  values (
    new_message_id, new_conversation_id, null, null, null, null,
    'email', 'inbound', 'provider', observation_row.provider_connection_id,
    p_subject, coalesce(p_body_text, ''),
    case when p_content_unavailable then 'unavailable' else 'available' end,
    p_external_message_id, observation_row.provider_connection_id,
    observation_row.webhook_inbox_id, 'delivered', p_occurred_at);

  if nullif(pg_catalog.btrim(p_sender_address), '') is not null then
    insert into app.message_participants (
      message_id, ordinal, role, actor_kind, address_snapshot)
    values (new_message_id, 0, 'from', 'system',
      pg_catalog.lower(pg_catalog.btrim(p_sender_address)));
  end if;
  if inbox_row.id is not null then
    insert into app.message_participants (
      message_id, ordinal, role, actor_kind, sending_inbox_id, address_snapshot)
    values (new_message_id, 0, 'to', 'provider', inbox_row.id,
      pg_catalog.lower(inbox_row.email::text));
  end if;

  insert into app.replies (
    message_id, campaign_id, match_status, triage_status, received_at,
    last_activity_at, address_differs, sending_observation_id,
    external_thread_id_evidence)
  values (new_message_id, null, 'unmatched', 'unread', p_occurred_at,
    p_occurred_at, coalesce(p_address_differs, false), p_observation_id,
    nullif(pg_catalog.btrim(p_external_thread_id), ''));

  insert into app.reply_classification_handoffs (
    message_id, state, correlation_id, current_outbox_event_id)
  values (new_message_id, 'pending', p_correlation_id, new_outbox_id);

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values (new_outbox_id, 'reply', new_message_id,
    'provena/reply.classify.requested.v1', pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', null, 'outboxEventId', new_outbox_id,
      'dispatchGeneration', 1, 'companyId', null, 'roleId', null,
      'candidacyId', null, 'recordId', new_message_id), 1,
    'reply.classify.requested.v1:' || new_message_id::text || ':1',
    p_correlation_id);

  insert into app.reply_handoff_dispatches (
    message_id, dispatch_generation, outbox_event_id)
  values (new_message_id, 1, new_outbox_id);

  -- A reconcile-sourced observation has no inbox row, so the task carries the
  -- connection instead. Both are real subjects; neither is invented.
  task_id := private.raise_operator_task(
    'manual_triage',
    'sending_unattributed_inbound:' || p_observation_id::text,
    case when observation_row.webhook_inbox_id is not null
      then 'webhook_inbox' else 'provider_connection' end,
    coalesce(observation_row.webhook_inbox_id, observation_row.provider_connection_id),
    'sending_unattributed_inbound');

  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  return query select 'recorded'::text, new_message_id, 'pending'::text,
    new_outbox_id, task_id;
end
$function$;

-- The provider echoing a stop we asked for.
--
-- The spike observed that writing an interest status fires `lead_not_interested`
-- back at us, so most of these are our own writes returning. This confirms
-- nothing. `record_enrollment_stopped` is the only thing that settles a stop,
-- and it requires the transition's claim token and a scoped readback naming the
-- provider campaign — an echo carries neither, and treating it as confirmation
-- would settle a stop on the evidence that we asked for one.
--
-- So this classifies and records. A matching open control is history that the
-- echo arrived; a stale generation is history of an earlier control; an echo for
-- an enrollment we never asked to stop is operator evidence, because someone
-- marked the lead not-interested in the provider's own interface and that is a
-- fact about a human action, not a new suppression to apply.
create function private.record_stop_echo(
  p_observation_id uuid,
  p_correlation_id uuid)
returns table (
  outcome text,
  enrollment_control_transition_id uuid,
  operator_task_id uuid)
language plpgsql security definer set search_path = '' as $function$
declare
  observation_row app.sending_observations;
  transition_row app.enrollment_control_transitions;
  task_id uuid;
begin
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;

  if not found
    or observation_row.kind <> 'stop_echo'
    or observation_row.sequence_enrollment_id is null then
    return query select 'not_found'::text, null::uuid, null::uuid;
    return;
  end if;

  -- The enrollment's newest control, whatever state it is in. Reading only the
  -- open ones would make a settled control indistinguishable from one that never
  -- existed, and those are the two answers this function exists to separate.
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.sequence_enrollment_id = observation_row.sequence_enrollment_id
    and transition.kind = 'stop'
  order by transition.control_generation desc
  limit 1;

  if not found then
    -- Nobody asked for this stop. Somebody used the provider's own interface,
    -- which is a fact about a human action and evidence for an operator; it is
    -- emphatically not a suppression for this reducer to apply, because the
    -- Company-scoped cascade is a much larger act than one lead being marked.
    task_id := private.raise_operator_task(
      'sending_attention',
      'sending_unrequested_stop_echo:' || p_observation_id::text,
      'sequence_enrollment',
      observation_row.sequence_enrollment_id,
      'sending_unrequested_stop_echo');

    perform private.mark_sending_observation_applied(
      p_observation_id, pg_catalog.transaction_timestamp());

    return query select 'unrequested'::text, null::uuid, task_id;
    return;
  end if;

  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  -- Naming the settled states rather than the live ones, so a control state this
  -- reducer has never heard of reads as still open. An unknown state answered as
  -- settled would report an echo as stale history and lose it.
  return query select
    case when transition_row.state in ('done', 'failed', 'superseded')
      then 'stale_control' else 'matched_open_control' end,
    transition_row.id, null::uuid;
end
$function$;

-- ---------------------------------------------------------------------------
-- Reply and its handoff
-- ---------------------------------------------------------------------------

-- The reply, its inbound message and the pending Triage handoff commit
-- together, with the IDs-only event. A reply recorded without its handoff is a
-- reply nobody will ever triage; a handoff without its reply has nothing to
-- classify. Neither half is allowed to exist alone.
create function private.record_reply(
  p_sequence_enrollment_id uuid,
  p_observation_id uuid,
  p_provider_connection_id uuid,
  p_provider_campaign_id uuid,
  p_lead_email text,
  p_mailbox_address text,
  p_provena_enrollment_id uuid,
  p_external_message_id text,
  p_external_thread_id text,
  p_body_text text,
  p_content_unavailable boolean,
  p_subject text,
  p_occurred_at timestamptz,
  p_address_differs boolean,
  p_webhook_inbox_id uuid,
  p_correlation_id uuid,
  p_reply_sender_address text default null)
returns table (
  outcome text,
  message_id uuid,
  handoff_state text,
  outbox_event_id uuid,
  queued_control_count integer,
  held_without_control_count integer)
language plpgsql security definer set search_path = '' as $function$
declare
  enrollment_row app.sequence_enrollments;
  observation_row app.sending_observations;
  source_scope record;
  supplied_campaign_scope record;
  identity_row record;
  conversation_result record;
  candidacy_role_id uuid;
  campaign_row_id uuid;
  existing_message_id uuid;
  descendant_row record;
  scoped_provider_campaign uuid;
  next_generation bigint;
  new_transition_id uuid;
  queued_count integer := 0;
  held_count integer := 0;
  new_message_id uuid := pg_catalog.gen_random_uuid();
  new_outbox_id uuid := pg_catalog.gen_random_uuid();
begin
  -- Discovery takes no locks. The complete parent/Person/descendant order below
  -- is the lock boundary; every predicate is re-read after it. In particular,
  -- never lock an enrollment here and then reach backwards for its Person.
  select enrollment.person_id, enrollment.sending_inbox_id,
    enrollment.provider_connection_id, enrollment.candidacy_id,
    enrollment.campaign_membership_id, membership.campaign_id,
    membership.role_id, role.company_id, inbox.sending_domain_id
  into source_scope
  from app.sequence_enrollments as enrollment
  join app.campaign_memberships as membership
    on membership.id = enrollment.campaign_membership_id
  join app.roles as role on role.id = membership.role_id
  left join app.sending_inboxes as inbox
    on inbox.id = enrollment.sending_inbox_id
  where enrollment.id = p_sequence_enrollment_id;

  if not found then
    return query select 'not_found'::text, null::uuid, null::text, null::uuid,
      null::integer, null::integer;
    return;
  end if;

  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id;

  select provider_campaign.company_id, provider_campaign.role_id,
    provider_campaign.campaign_id, provider_campaign.sending_inbox_id,
    provider_campaign.provider_connection_id, inbox.sending_domain_id,
    campaign_mapping.external_id as provider_campaign_external_id
  into supplied_campaign_scope
  from app.provider_campaigns as provider_campaign
  join app.sending_inboxes as inbox
    on inbox.id = provider_campaign.sending_inbox_id
  join app.provider_object_mappings as campaign_mapping
    on campaign_mapping.id = provider_campaign.provider_mapping_id
  where provider_campaign.id = p_provider_campaign_id;

  if observation_row.id is null
    or observation_row.kind <> 'reply'
    or observation_row.sequence_enrollment_id is distinct from p_sequence_enrollment_id
    or observation_row.provider_connection_id <> p_provider_connection_id
    or observation_row.webhook_inbox_id is distinct from p_webhook_inbox_id
    or observation_row.occurred_at is distinct from p_occurred_at
    or observation_row.observed_provider_campaign_external_id
      is distinct from supplied_campaign_scope.provider_campaign_external_id
    or observation_row.observed_lead_email
      is distinct from private.normalize_email(p_lead_email)
    or observation_row.observed_mailbox_address
      is distinct from private.normalize_email(p_mailbox_address)
    or observation_row.observed_provena_enrollment_id
      is distinct from p_provena_enrollment_id
    or (p_external_message_id is distinct from (case
      when observation_row.provider_resource_type = 'email'
      then observation_row.provider_resource_id else null end))
    or observation_row.reply_content_sha256 is distinct from
      private.reply_observation_content_sha256(
        p_external_message_id, p_external_thread_id, p_body_text,
        p_content_unavailable, p_subject, p_reply_sender_address,
        p_mailbox_address, p_occurred_at, p_address_differs) then
    return query select 'observation_mismatch'::text, null::uuid, null::text,
      null::uuid, null::integer, null::integer;
    return;
  end if;

  -- Canonical M11 lock order: connection and campaign parents, Person, safety
  -- descendants, then enrollment descendants and the observation. Both the
  -- supplied and discovered campaign scopes are locked because contradictory
  -- evidence must be fenced while it is refused too.
  perform 1 from app.provider_connections as connection
  where connection.id in (source_scope.provider_connection_id,
    p_provider_connection_id, observation_row.provider_connection_id,
    supplied_campaign_scope.provider_connection_id)
  order by connection.id for no key update;
  perform 1 from app.companies as company
  where company.id in (source_scope.company_id, supplied_campaign_scope.company_id)
  order by company.id for no key update;
  perform 1 from app.roles as role
  where role.id in (source_scope.role_id, supplied_campaign_scope.role_id)
  order by role.id for no key update;
  perform 1 from app.campaigns as campaign
  where campaign.id in (source_scope.campaign_id, supplied_campaign_scope.campaign_id)
  order by campaign.id for no key update;
  perform 1 from app.provider_campaigns as provider_campaign
  where provider_campaign.id = p_provider_campaign_id
  -- UPDATE conflicts with the FK key-share taken by a new historical ownership
  -- claim. That closes the predicate race where a second owner could appear
  -- after the matcher counted one but before this transaction committed.
  for update;
  perform 1 from app.people as person
  where person.id = source_scope.person_id
  for no key update;
  perform 1 from app.sending_domains as domain
  where domain.id in (source_scope.sending_domain_id,
    supplied_campaign_scope.sending_domain_id)
  order by domain.id for no key update;
  perform 1 from app.sending_inboxes as inbox
  where inbox.id in (source_scope.sending_inbox_id,
    supplied_campaign_scope.sending_inbox_id)
  order by inbox.id for no key update;
  perform 1 from app.sending_address_ownership as ownership
  join app.sequence_enrollments as owner_enrollment
    on owner_enrollment.id = ownership.sequence_enrollment_id
  where ownership.normalized_email = private.normalize_email(p_lead_email)
    and ownership.provider_campaign_id = p_provider_campaign_id
    and owner_enrollment.provider_connection_id = p_provider_connection_id
  order by ownership.id for no key update of ownership;
  perform 1 from app.candidacies as candidacy
  join app.roles as role on role.id = candidacy.role_id
  where candidacy.person_id = source_scope.person_id
    and role.company_id = source_scope.company_id
  order by candidacy.id for update of candidacy;
  perform 1 from app.contact_methods as contact
  where contact.person_id = source_scope.person_id
  order by contact.id for update;
  perform 1 from app.campaign_memberships as membership
  join app.roles as role on role.id = membership.role_id
  where membership.person_id = source_scope.person_id
    and role.company_id = source_scope.company_id
  order by membership.id for update of membership;
  perform 1 from app.sequence_enrollments as enrollment
  join app.campaign_memberships as membership
    on membership.id = enrollment.campaign_membership_id
  join app.roles as role on role.id = membership.role_id
  where enrollment.person_id = source_scope.person_id
    and role.company_id = source_scope.company_id
  order by enrollment.id for update of enrollment;
  perform 1 from app.sequence_step_executions as execution
  join app.sequence_enrollments as enrollment
    on enrollment.id = execution.sequence_enrollment_id
  join app.campaign_memberships as membership
    on membership.id = enrollment.campaign_membership_id
  join app.roles as role on role.id = membership.role_id
  where enrollment.person_id = source_scope.person_id
    and role.company_id = source_scope.company_id
  order by execution.id for update of execution;

  select * into enrollment_row
  from app.sequence_enrollments as enrollment
  where enrollment.id = p_sequence_enrollment_id;
  select * into observation_row
  from app.sending_observations as observation
  where observation.id = p_observation_id
  for update;
  select provider_campaign.company_id, provider_campaign.role_id,
    provider_campaign.campaign_id, provider_campaign.sending_inbox_id,
    provider_campaign.provider_connection_id, inbox.sending_domain_id,
    campaign_mapping.external_id as provider_campaign_external_id
  into supplied_campaign_scope
  from app.provider_campaigns as provider_campaign
  join app.sending_inboxes as inbox
    on inbox.id = provider_campaign.sending_inbox_id
  join app.provider_object_mappings as campaign_mapping
    on campaign_mapping.id = provider_campaign.provider_mapping_id
  where provider_campaign.id = p_provider_campaign_id;
  select enrollment.person_id, enrollment.sending_inbox_id,
    enrollment.provider_connection_id, enrollment.candidacy_id,
    enrollment.campaign_membership_id, membership.campaign_id,
    membership.role_id, role.company_id, inbox.sending_domain_id
  into source_scope
  from app.sequence_enrollments as enrollment
  join app.campaign_memberships as membership
    on membership.id = enrollment.campaign_membership_id
  join app.roles as role on role.id = membership.role_id
  left join app.sending_inboxes as inbox
    on inbox.id = enrollment.sending_inbox_id
  where enrollment.id = p_sequence_enrollment_id;

  select * into identity_row
  from private.find_enrollment_for_webhook(
    p_provider_connection_id, supplied_campaign_scope.provider_campaign_external_id,
    p_lead_email,
    p_provena_enrollment_id);

  if enrollment_row.id is null
    or observation_row.id is null
    or observation_row.kind <> 'reply'
    or observation_row.sequence_enrollment_id is distinct from p_sequence_enrollment_id
    or observation_row.provider_connection_id <> p_provider_connection_id
    or observation_row.webhook_inbox_id is distinct from p_webhook_inbox_id
    or observation_row.occurred_at is distinct from p_occurred_at
    or observation_row.observed_provider_campaign_external_id
      is distinct from supplied_campaign_scope.provider_campaign_external_id
    or observation_row.observed_lead_email
      is distinct from private.normalize_email(p_lead_email)
    or observation_row.observed_mailbox_address
      is distinct from private.normalize_email(p_mailbox_address)
    or observation_row.observed_provena_enrollment_id
      is distinct from p_provena_enrollment_id
    or (p_external_message_id is distinct from (case
      when observation_row.provider_resource_type = 'email'
      then observation_row.provider_resource_id else null end))
    or observation_row.reply_content_sha256 is distinct from
      private.reply_observation_content_sha256(
        p_external_message_id, p_external_thread_id, p_body_text,
        p_content_unavailable, p_subject, p_reply_sender_address,
        p_mailbox_address, p_occurred_at, p_address_differs)
    or identity_row.outcome is distinct from 'matched'
    or identity_row.sequence_enrollment_id is distinct from p_sequence_enrollment_id
    or identity_row.campaign_membership_id is distinct from source_scope.campaign_membership_id
    or identity_row.company_id is distinct from source_scope.company_id
    or identity_row.person_id is distinct from source_scope.person_id
    or identity_row.sending_inbox_id is distinct from source_scope.sending_inbox_id
    or identity_row.provider_campaign_id is distinct from p_provider_campaign_id
    or private.normalize_email(identity_row.mailbox_address)
      is distinct from private.normalize_email(p_mailbox_address)
    or supplied_campaign_scope.campaign_id is distinct from source_scope.campaign_id
    or supplied_campaign_scope.role_id is distinct from source_scope.role_id
    or supplied_campaign_scope.company_id is distinct from source_scope.company_id
    or supplied_campaign_scope.sending_inbox_id is distinct from source_scope.sending_inbox_id
    or supplied_campaign_scope.provider_connection_id is distinct from p_provider_connection_id
    or source_scope.provider_connection_id is distinct from p_provider_connection_id then
    return query select 'observation_mismatch'::text, null::uuid, null::text,
      null::uuid, null::integer, null::integer;
    return;
  end if;

  -- The observation is the replay key. Unlike provider message identity it is
  -- required for this reducer and remains available when Instantly sends null.
  select reply.message_id into existing_message_id
  from app.replies as reply
  where reply.sending_observation_id = p_observation_id;

  if existing_message_id is not null then
    return query
    select 'duplicate'::text, existing_message_id, handoff.state, null::uuid,
      null::integer, null::integer
    from app.reply_classification_handoffs as handoff
    where handoff.message_id = existing_message_id;
    return;
  end if;

  -- A provider message identifier may corroborate identity, but may not cause
  -- a different observation to adopt an unrelated reply.
  if p_external_message_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      'sending-external-message:' || enrollment_row.provider_connection_id::text ||
        ':email:' || p_external_message_id,
      0));
    select message.id into existing_message_id
    from app.messages as message
    where message.provider_connection_id = enrollment_row.provider_connection_id
      and message.channel = 'email'
      and message.external_message_id = p_external_message_id
    order by message.id
    limit 1;
    if existing_message_id is not null then
      return query select 'observation_mismatch'::text, null::uuid, null::text,
        null::uuid, null::integer, null::integer;
      return;
    end if;
  end if;

  select * into conversation_result
  from private.ensure_enrollment_conversation(p_sequence_enrollment_id, p_correlation_id);

  if conversation_result.outcome = 'not_found' then
    return query select 'not_found'::text, null::uuid, null::text, null::uuid,
      null::integer, null::integer;
    return;
  end if;

  select candidacy.role_id into candidacy_role_id
  from app.candidacies as candidacy
  where candidacy.id = enrollment_row.candidacy_id;

  select campaign_version.campaign_id into campaign_row_id
  from app.campaign_versions as campaign_version
  where campaign_version.id = enrollment_row.campaign_version_id;

  insert into app.messages (
    id, conversation_id, company_id, role_id, candidacy_id, person_id,
    channel, direction, sender_actor_kind, sender_person_id,
    subject, body_text, content_availability, external_message_id, provider_connection_id,
    webhook_inbox_id, delivery_status, occurred_at)
  values (
    new_message_id, conversation_result.conversation_id, source_scope.company_id,
    candidacy_role_id, enrollment_row.candidacy_id, enrollment_row.person_id,
    enrollment_row.channel, 'inbound', 'person'::app.actor_kind,
    enrollment_row.person_id, p_subject, p_body_text,
    case when p_content_unavailable then 'unavailable' else 'available' end,
    p_external_message_id,
    enrollment_row.provider_connection_id, p_webhook_inbox_id, 'delivered',
    p_occurred_at);

  insert into app.replies (
    message_id, campaign_id, match_status, triage_status, received_at,
    last_activity_at, address_differs, sending_observation_id,
    external_thread_id_evidence)
  values (
    new_message_id, campaign_row_id, 'matched', 'unread', p_occurred_at,
    p_occurred_at, coalesce(p_address_differs, false), p_observation_id,
    nullif(pg_catalog.btrim(p_external_thread_id), ''));

  -- Pending, and it stays pending. No classifier is registered, and publisher
  -- acceptance of the event below is not Triage's acknowledgement.
  insert into app.reply_classification_handoffs (
    message_id, state, correlation_id, current_outbox_event_id)
  values (new_message_id, 'pending', p_correlation_id, new_outbox_id);

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id)
  values (
    new_outbox_id,
    'reply',
    new_message_id,
    'provena/reply.classify.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', new_outbox_id,
      'dispatchGeneration', 1,
      'companyId', source_scope.company_id,
      'roleId', candidacy_role_id,
      'candidacyId', enrollment_row.candidacy_id,
      'recordId', new_message_id),
    1,
    'reply.classify.requested.v1:' || new_message_id::text || ':1',
    p_correlation_id);

  insert into app.reply_handoff_dispatches (
    message_id, dispatch_generation, outbox_event_id)
  values (new_message_id, 1, new_outbox_id);

  -- ---------------------------------------------------------------------
  -- The stop half.
  --
  -- A reply ends this enrollment and puts the Person's other live work at this
  -- Company on hold. It is expressed entirely as control INTENT: rows in
  -- `app.enrollment_control_transitions`, appended and never dispatched here.
  -- M11's §1.5 ordering is why — a cascade must never acquire another
  -- campaign's lock while holding Person, so the descendant work is appended
  -- for the control worker to pick up rather than performed inline. Each
  -- transition receives its registered IDs-only event in this transaction;
  -- recovery also needs that row's correlation identity when it reconstructs
  -- work before the generic dispatcher reaches the event.
  -- ---------------------------------------------------------------------

  update app.sequence_step_executions as execution
  set status = 'cancelled'
  where execution.sequence_enrollment_id = p_sequence_enrollment_id
    and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

  update app.campaign_memberships as member
  set status = 'completed'
  where member.id = enrollment_row.campaign_membership_id;

  -- `campaign_id` and `role_id` are the membership's, because an enrollment
  -- carries neither and a control transition's composite scope key needs both.
  for descendant_row in
    select enrollment.id, enrollment.channel, enrollment.sending_inbox_id,
      enrollment.company_id, enrollment.person_id, enrollment.contact_method_id,
      enrollment.campaign_membership_id, member.campaign_id, member.role_id,
      role.company_id as scope_company_id
    from app.sequence_enrollments as enrollment
    inner join app.campaign_memberships as member
      on member.id = enrollment.campaign_membership_id
    inner join app.roles as role on role.id = member.role_id
    where enrollment.person_id = enrollment_row.person_id
      and role.company_id = source_scope.company_id
      and enrollment.status in ('pending', 'active', 'stopping', 'paused')
    order by enrollment.id
  loop
    -- LinkedIn takes the hold and gets no transition. A control transition must
    -- name the provider campaign it acts in, and there is no LinkedIn provider
    -- campaign to name; writing one anyway would claim a stop was queued against
    -- a provider nothing has ever contacted. It is not counted as queued either,
    -- because a count that includes work nobody will do is the figure an
    -- operator would use to conclude the stop is in hand.
    new_transition_id := null;
    scoped_provider_campaign := null;

    if descendant_row.channel = 'email' then
      -- Resolved per enrollment, and against the enrollment's own mailbox, so a
      -- Role with several provider campaigns cannot have one enrollment's stop
      -- scoped to another's. A retired campaign still resolves: it is the right
      -- scope for a control about work it once held.
      select provider_campaign.id into scoped_provider_campaign
      from app.provider_campaigns as provider_campaign
      where provider_campaign.campaign_id = descendant_row.campaign_id
        and provider_campaign.sending_inbox_id = descendant_row.sending_inbox_id
      order by (provider_campaign.retired_at is null) desc,
        provider_campaign.retired_at desc,
        provider_campaign.id
      limit 1;

      if scoped_provider_campaign is null then
        perform private.raise_operator_task(
          'sending_attention',
          'enrollment_stop_unscopable:' || descendant_row.id::text,
          'sequence_enrollment', descendant_row.id,
          'provider_campaign_missing');
        if descendant_row.id <> p_sequence_enrollment_id then
          held_count := held_count + 1;
        end if;
      else
        select coalesce(pg_catalog.max(transition.control_generation), 0) + 1
        into next_generation
        from app.enrollment_control_transitions as transition
        where transition.sequence_enrollment_id = descendant_row.id;

        insert into app.enrollment_control_transitions (
          sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
          company_id, campaign_membership_id, person_id, contact_method_id,
          kind, cause, control_generation, desired_target, request_hash,
          actor_kind, actor_provider_connection_id)
        values (
          descendant_row.id, scoped_provider_campaign, descendant_row.campaign_id,
          descendant_row.role_id, descendant_row.scope_company_id,
          descendant_row.campaign_membership_id, descendant_row.person_id,
          descendant_row.contact_method_id, 'stop',
          case when descendant_row.id = p_sequence_enrollment_id
            then 'reply' else 'replied_on_other_role' end,
          next_generation, 'stopped',
          pg_catalog.encode(
            extensions.digest(
              descendant_row.id::text || ':' || next_generation::text
                || ':stop:reply',
              'sha256'),
            'hex'),
          'provider'::app.actor_kind, enrollment_row.provider_connection_id)
        on conflict do nothing
        returning app.enrollment_control_transitions.id into new_transition_id;

        if new_transition_id is not null then
          perform private.append_enrollment_control_event(
            new_transition_id, p_correlation_id);
          queued_count := queued_count + 1;
        else
          select transition.id into new_transition_id
          from app.enrollment_control_transitions as transition
          where transition.sequence_enrollment_id = descendant_row.id
            and transition.state in (
              'pending', 'dispatching', 'awaiting_confirmation', 'ambiguous')
          order by transition.control_generation desc
          limit 1;

          if new_transition_id is not null then
            perform private.append_enrollment_control_event(
              new_transition_id, p_correlation_id);
          end if;
        end if;
      end if;
    elsif descendant_row.id <> p_sequence_enrollment_id then
      held_count := held_count + 1;
    end if;

    -- The hold is the durable cross-enrollment fact for every other live row,
    -- including LinkedIn and email rows whose provider stop cannot be scoped.
    -- It is written even when an equivalent control already exists.
    if descendant_row.id <> p_sequence_enrollment_id then
      insert into app.enrollment_holds (
        sequence_enrollment_id, company_id, campaign_membership_id, cause,
        source_transition_id, applied_by_actor_kind,
        applied_by_provider_connection_id)
      values (
        descendant_row.id, descendant_row.scope_company_id,
        descendant_row.campaign_membership_id, 'replied_on_other_role',
        new_transition_id, 'provider'::app.actor_kind,
        enrollment_row.provider_connection_id)
      on conflict do nothing;
    end if;

    if descendant_row.id <> p_sequence_enrollment_id then
      update app.sequence_step_executions as execution
      set status = 'cancelled'
      where execution.sequence_enrollment_id = descendant_row.id
        and execution.status not in ('sent', 'delivered', 'bounced', 'cancelled', 'failed');

      update app.sequence_enrollments as enrollment
      set status = 'stopping',
          updated_at = pg_catalog.transaction_timestamp()
      where enrollment.id = descendant_row.id;
    end if;
  end loop;

  -- Moved AFTER the loop, deliberately. The loop reads the live statuses, so
  -- moving this enrollment to `replied` first would remove it from its own
  -- cascade and leave the `reply` cause unreachable in production while every
  -- test that supplied it still passed.
  --
  -- `stop_reason` is left null. Its closed set is `manual`, `role_archived`,
  -- `suppressed` and `reassigned`; a reply is none of those, and widening M10's
  -- vocabulary from here to make the column look filled would change a contract
  -- this migration does not own. The disposition is `replied`, which says it.
  if enrollment_row.status in ('pending', 'active', 'stopping', 'paused') then
    update app.sequence_enrollments as enrollment
    set status = 'replied',
        completed_at = p_occurred_at,
        updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = p_sequence_enrollment_id;
  end if;

  perform private.mark_sending_observation_applied(
    p_observation_id, pg_catalog.transaction_timestamp());

  return query select 'recorded'::text, new_message_id, 'pending'::text,
    new_outbox_id, queued_count, held_count;
end
$function$;

-- Append durable recovery intent for handoffs whose current generic-outbox
-- generation was published without acknowledgement or ended terminally. This
-- function never publishes and has no schedule of its own: SND-15's sole
-- reconcile scheduler invokes it. Fair oldest-first locking and a bounded page
-- let concurrent invocations drain without duplicate successor generations.
create function private.recover_reply_classification_handoffs(
  p_batch_size integer,
  p_now timestamptz)
returns table (message_id uuid, outcome text, outbox_event_id uuid,
  dispatch_generation integer)
language plpgsql security definer set search_path = '' as $function$
declare
  due record;
  next_outbox_id uuid;
  next_generation integer;
begin
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 50
    or p_now is null then
    raise exception using errcode = '22023',
      message = 'Reply handoff recovery input is invalid.';
  end if;

  for due in
    select handoff.*, event_row.status as outbox_status,
      event_row.published_at, event_row.id as current_event_id,
      message.company_id, message.role_id, message.candidacy_id
    from app.reply_classification_handoffs as handoff
    inner join app.outbox_events as event_row
      on event_row.id = handoff.current_outbox_event_id
    inner join app.messages as message on message.id = handoff.message_id
    where handoff.state = 'pending'
      and ((event_row.status = 'succeeded' and
            event_row.published_at <= p_now - interval '5 minutes')
        or event_row.status in ('failed', 'dead_lettered', 'cancelled'))
    order by coalesce(event_row.published_at, event_row.created_at),
      handoff.created_at, handoff.message_id
    limit p_batch_size
    for update of handoff skip locked
  loop
    if due.dispatch_attempt >= 8 then
      update app.reply_classification_handoffs as handoff
      set state = 'failed',
          last_error_code = 'reply_handoff_attempt_budget_exhausted',
          updated_at = p_now
      where handoff.message_id = due.message_id;
      perform private.raise_operator_task(
        'provider_failure', 'reply_handoff:' || due.message_id::text,
        'outbox_event', due.current_event_id,
        'reply_handoff_attempt_budget_exhausted');
      message_id := due.message_id;
      outcome := 'exhausted';
      outbox_event_id := null;
      dispatch_generation := due.dispatch_generation;
      return next;
      continue;
    end if;

    next_outbox_id := pg_catalog.gen_random_uuid();
    next_generation := due.dispatch_generation + 1;
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id, causation_id)
    values (next_outbox_id, 'reply', due.message_id,
      'provena/reply.classify.requested.v1', pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'correlationId', due.correlation_id,
        'causationId', due.current_event_id, 'outboxEventId', next_outbox_id,
        'dispatchGeneration', next_generation, 'companyId', due.company_id,
        'roleId', due.role_id, 'candidacyId', due.candidacy_id,
        'recordId', due.message_id), 1,
      'reply.classify.requested.v1:' || due.message_id::text || ':' ||
        next_generation::text,
      due.correlation_id, due.current_event_id);
    insert into app.reply_handoff_dispatches (
      message_id, dispatch_generation, outbox_event_id, created_at)
    values (due.message_id, next_generation, next_outbox_id, p_now);
    update app.reply_classification_handoffs as handoff
    set dispatch_attempt = handoff.dispatch_attempt + 1,
        dispatch_generation = next_generation,
        current_outbox_event_id = next_outbox_id,
        last_error_code = null,
        updated_at = p_now
    where handoff.message_id = due.message_id;
    message_id := due.message_id;
    outcome := 'queued';
    outbox_event_id := next_outbox_id;
    dispatch_generation := next_generation;
    return next;
  end loop;
end
$function$;

create function private.backfill_reply_classification_handoff(
  p_message_id uuid,
  p_now timestamptz,
  p_correlation_id uuid)
returns table (outcome text, outbox_event_id uuid, dispatch_generation integer)
language plpgsql security definer set search_path = '' as $function$
declare
  handoff_row app.reply_classification_handoffs;
  message_row app.messages;
  next_outbox_id uuid := pg_catalog.gen_random_uuid();
  next_generation integer;
begin
  if p_message_id is null or p_now is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Reply handoff backfill input is invalid.';
  end if;
  select * into handoff_row from app.reply_classification_handoffs as handoff
  where handoff.message_id = p_message_id for update;
  if not found then
    return query select 'not_found'::text, null::uuid, null::integer;
    return;
  end if;
  if handoff_row.state <> 'failed' then
    return query select 'not_failed'::text, null::uuid,
      handoff_row.dispatch_generation;
    return;
  end if;
  if handoff_row.backfill_count >= 2 then
    return query select 'backfill_budget_exhausted'::text, null::uuid,
      handoff_row.dispatch_generation;
    return;
  end if;
  select * into message_row from app.messages where id = p_message_id;
  next_generation := handoff_row.dispatch_generation + 1;
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id)
  values (next_outbox_id, 'reply', p_message_id,
    'provena/reply.classify.requested.v1', pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', handoff_row.current_outbox_event_id,
      'outboxEventId', next_outbox_id, 'dispatchGeneration', next_generation,
      'companyId', message_row.company_id, 'roleId', message_row.role_id,
      'candidacyId', message_row.candidacy_id, 'recordId', p_message_id), 1,
    'reply.classify.requested.v1:' || p_message_id::text || ':' ||
      next_generation::text,
    p_correlation_id, handoff_row.current_outbox_event_id);
  insert into app.reply_handoff_dispatches (
    message_id, dispatch_generation, outbox_event_id, created_at)
  values (p_message_id, next_generation, next_outbox_id, p_now);
  update app.reply_classification_handoffs as handoff
  set state = 'pending', dispatch_attempt = 1,
      dispatch_generation = next_generation,
      backfill_count = handoff.backfill_count + 1,
      current_outbox_event_id = next_outbox_id,
      last_error_code = null, updated_at = p_now,
      correlation_id = p_correlation_id
  where handoff.message_id = p_message_id;
  return query select 'queued'::text, next_outbox_id, next_generation;
end
$function$;

-- Triage's acknowledgement, scoped to the exact durable generation it answered.
-- A superseded generation remains acceptable when generic-outbox publication
-- evidence proves it was legitimately delivered before recovery advanced the
-- current pointer.
create function private.acknowledge_reply_handoff(
  p_message_id uuid,
  p_dispatch_generation integer,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  handoff_row app.reply_classification_handoffs;
begin
  select * into handoff_row
  from app.reply_classification_handoffs as handoff
  where handoff.message_id = p_message_id
  for update;

  if not found then
    return query select 'not_found'::text;
    return;
  end if;

  if handoff_row.state = 'accepted' then
    return query select 'already_accepted'::text;
    return;
  end if;

  -- A prior generation remains acceptable if the generic outbox publisher
  -- durably recorded that exact generation as published. A crash after publish
  -- may have caused recovery to mint a successor before this acknowledgement.
  if not exists (
    select 1 from app.reply_handoff_dispatches as dispatch
    inner join app.outbox_events as event_row
      on event_row.id = dispatch.outbox_event_id
    where dispatch.message_id = p_message_id
      and dispatch.dispatch_generation = p_dispatch_generation
      and event_row.status = 'succeeded'
      and event_row.published_at is not null
  ) then
    return query select 'stale_generation'::text;
    return;
  end if;

  update app.reply_classification_handoffs as handoff
  set state = 'accepted',
      acknowledged_at = p_now,
      acknowledged_generation = p_dispatch_generation,
      updated_at = p_now
  where handoff.message_id = p_message_id;

  return query select 'accepted'::text;
end
$function$;

-- ---------------------------------------------------------------------------
-- Resource cursors
-- ---------------------------------------------------------------------------

-- Fair claiming: the cursor least recently started goes first, so one busy
-- resource cannot starve the others, and an expired lease is reclaimable.
create function private.claim_sending_resource_cursor(
  p_provider_connection_id uuid,
  p_resource_type text,
  p_lease_owner text,
  p_lease_seconds integer,
  p_now timestamptz)
returns table (outcome text, cursor_id uuid, cursor_json jsonb, watermark_at timestamptz)
language plpgsql security definer set search_path = '' as $function$
declare
  claimed app.integration_sync_cursors;
begin
  insert into app.integration_sync_cursors (
    provider_connection_id, resource_type)
  values (p_provider_connection_id, p_resource_type)
  on conflict do nothing;

  update app.integration_sync_cursors as sync_cursor
  set lease_owner = p_lease_owner,
      lease_expires_at = p_now + pg_catalog.make_interval(secs => p_lease_seconds),
      last_started_at = p_now,
      updated_at = p_now
  where sync_cursor.id = (
    select inner_cursor.id
    from app.integration_sync_cursors as inner_cursor
    where inner_cursor.provider_connection_id = p_provider_connection_id
      and inner_cursor.resource_type = p_resource_type
      and (inner_cursor.lease_expires_at is null or inner_cursor.lease_expires_at <= p_now)
    order by inner_cursor.last_started_at asc nulls first, inner_cursor.id
    limit 1
    for update skip locked)
  returning * into claimed;

  if claimed.id is null then
    return query select 'unavailable'::text, null::uuid, null::jsonb, null::timestamptz;
    return;
  end if;

  return query select 'claimed'::text, claimed.id, claimed.cursor_json, claimed.watermark_at;
end
$function$;

-- A watermark records how far a poll got. It never moves backwards, and it is
-- explicitly not a filter on which facts may be recorded: an older distinct
-- fact arriving late is still a fact, and discarding it because a newer one was
-- seen first is how real sends go missing.
create function private.settle_sending_resource_cursor(
  p_cursor_id uuid,
  p_lease_owner text,
  p_cursor_json jsonb,
  p_watermark_at timestamptz,
  p_error_code text,
  p_now timestamptz)
returns table (outcome text)
language plpgsql security definer set search_path = '' as $function$
declare
  updated_count integer;
begin
  update app.integration_sync_cursors as sync_cursor
  set cursor_json = coalesce(p_cursor_json, sync_cursor.cursor_json),
      watermark_at = greatest(sync_cursor.watermark_at, p_watermark_at),
      last_succeeded_at = case when p_error_code is null then p_now
                               else sync_cursor.last_succeeded_at end,
      last_error_code = p_error_code,
      lease_owner = null,
      lease_expires_at = null,
      updated_at = p_now
  where sync_cursor.id = p_cursor_id
    and sync_cursor.lease_owner = p_lease_owner;
  get diagnostics updated_count = row_count;

  return query select case when updated_count = 1 then 'settled' else 'lease_lost' end;
end
$function$;

-- ---------------------------------------------------------------------------
-- The operator task gains a writer for the subject it already validates
-- ---------------------------------------------------------------------------

-- M9 widened the accepted subject types to include `webhook_inbox`, but the
-- insert has always been `(type, status, dedupe_key)`: `p_subject_id` is
-- validated and then dropped. So the column M12 adds above had no writer, and
-- the unmatched-identity task could name a type but never the delivery.
--
-- `create or replace` rather than drop and create, so the existing execute
-- grant to `provena_worker` is preserved rather than re-derived from memory —
-- re-granting by hand is how a role's access gets accidentally widened.
--
-- Only a `webhook_inbox` subject gains a stored link, because it is the only
-- one of the nine accepted types with a column on `app.operator_tasks`. Every
-- other caller's row is byte-identical to what it was before.
create or replace function private.raise_operator_task(
  p_type text,
  p_dedupe_key text,
  p_subject_type text,
  p_subject_id uuid,
  p_reason_code text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  task_id uuid;
begin
  if p_type is null
    or p_type not in (
      'post_approval_intro', 'pending_client_chase', 'manual_triage',
      'provider_failure', 'sending_attention'
    )
    or p_dedupe_key is null
    or pg_catalog.btrim(p_dedupe_key) = ''
    or pg_catalog.length(p_dedupe_key) > 200
    or p_subject_type is null
    or p_subject_type not in (
      'outbox_event', 'provider_effect', 'sending_domain', 'sending_inbox',
      'provider_campaign', 'sequence_enrollment', 'webhook_inbox',
      'mailbox_send_ledger', 'provider_connection'
    )
    or p_subject_id is null
    or p_reason_code is null
    or p_reason_code !~ '^[a-z0-9][a-z0-9_]{0,63}$' then
    raise exception using errcode = '22023',
      message = 'Operator task input is invalid.';
  end if;
  insert into app.operator_tasks (type, status, dedupe_key, webhook_inbox_id)
  values (
    p_type,
    'open',
    p_dedupe_key,
    case when p_subject_type = 'webhook_inbox' then p_subject_id end)
  on conflict (dedupe_key) where status = 'open' do nothing
  returning app.operator_tasks.id into task_id;
  if task_id is null then
    select task_row.id into task_id
    from app.operator_tasks as task_row
    where task_row.dedupe_key = p_dedupe_key
      and task_row.status = 'open';
  end if;
  return task_id;
end
$function$;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.protect_sending_observation(),
  private.has_instantly_webhook_connection(uuid),
  private.accept_webhook_event(text,uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid),
  private.claim_webhook_deliveries(text,integer,integer,uuid,timestamptz),
  private.redact_expired_webhook_payloads(integer,timestamptz),
  private.finalize_webhook_delivery(uuid,uuid,text,timestamptz),
  private.record_webhook_failure(uuid,uuid,text,boolean,timestamptz,timestamptz),
  private.find_enrollment_for_webhook(uuid,text,text,uuid),
  private.record_sending_observation(uuid,text,text,uuid,text,text,timestamptz,timestamptz,text,uuid,text,uuid,integer,text,text,text,uuid,text,text,text,boolean,text,text,boolean),
  private.mark_sending_observation_applied(uuid,timestamptz),
  private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz),
  private.ensure_enrollment_conversation(uuid,uuid),
  private.bind_sending_conversation_thread(uuid,text,uuid),
  private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text),
  private.record_send_confirmed(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid),
  private.record_sequence_completed(uuid,uuid,timestamptz,uuid),
  private.lock_sequence_membership_channel(uuid,text),
  private.load_send_confirmation_snapshot(uuid),
  private.load_sequence_completion_snapshot(uuid),
  private.record_hard_bounce(uuid,uuid),
  private.record_spam_complaint(uuid,uuid),
  private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean),
  private.record_stop_echo(uuid,uuid),
  private.acknowledge_reply_handoff(uuid,integer,timestamptz),
  private.recover_reply_classification_handoffs(integer,timestamptz),
  private.backfill_reply_classification_handoff(uuid,timestamptz,uuid),
  private.claim_sending_resource_cursor(uuid,text,text,integer,timestamptz),
  private.settle_sending_resource_cursor(uuid,text,jsonb,timestamptz,text,timestamptz)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- Every M12 command is worker-only. The Member-facing reads over this state are
-- M13's, and no web caller reaches these.
grant execute on function
  private.has_instantly_webhook_connection(uuid)
  to provena_worker;
grant execute on function
  private.accept_webhook_event(text,uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid)
  to provena_worker;
grant execute on function
  private.claim_webhook_deliveries(text,integer,integer,uuid,timestamptz)
  to provena_worker;
grant execute on function
  private.redact_expired_webhook_payloads(integer,timestamptz)
  to provena_worker;
grant execute on function
  private.finalize_webhook_delivery(uuid,uuid,text,timestamptz)
  to provena_worker;
grant execute on function
  private.record_webhook_failure(uuid,uuid,text,boolean,timestamptz,timestamptz)
  to provena_worker;
grant execute on function
  private.find_enrollment_for_webhook(uuid,text,text,uuid)
  to provena_worker;
grant execute on function
  private.record_sending_observation(uuid,text,text,uuid,text,text,timestamptz,timestamptz,text,uuid,text,uuid,integer,text,text,text,uuid,text,text,text,boolean,text,text,boolean)
  to provena_worker;
grant execute on function
  private.mark_sending_observation_applied(uuid,timestamptz)
  to provena_worker;
grant execute on function
  private.settle_sending_observation_attribution(uuid,uuid,uuid,uuid,text,text,text,timestamptz)
  to provena_worker;
grant execute on function
  private.ensure_enrollment_conversation(uuid,uuid)
  to provena_worker;
grant execute on function
  private.bind_sending_conversation_thread(uuid,text,uuid)
  to provena_worker;
grant execute on function
  private.record_reply(uuid,uuid,uuid,uuid,text,text,uuid,text,text,text,boolean,text,timestamptz,boolean,uuid,uuid,text)
  to provena_worker;
grant execute on function
  private.record_send_confirmed(uuid,uuid,text,text,text,timestamptz,timestamptz,uuid)
  to provena_worker;
grant execute on function
  private.record_sequence_completed(uuid,uuid,timestamptz,uuid)
  to provena_worker;
grant execute on function
  private.load_send_confirmation_snapshot(uuid)
  to provena_worker;
grant execute on function
  private.load_sequence_completion_snapshot(uuid)
  to provena_worker;
grant execute on function
  private.record_hard_bounce(uuid,uuid)
  to provena_worker;
grant execute on function
  private.record_spam_complaint(uuid,uuid)
  to provena_worker;
grant execute on function
  private.record_unattributed_inbound(uuid,text,text,text,boolean,text,text,text,timestamptz,uuid,boolean)
  to provena_worker;
grant execute on function
  private.record_stop_echo(uuid,uuid)
  to provena_worker;
grant execute on function
  private.acknowledge_reply_handoff(uuid,integer,timestamptz)
  to provena_worker;
grant execute on function
  private.recover_reply_classification_handoffs(integer,timestamptz)
  to provena_worker;
grant execute on function
  private.backfill_reply_classification_handoff(uuid,timestamptz,uuid)
  to provena_worker;
grant execute on function
  private.claim_sending_resource_cursor(uuid,text,text,integer,timestamptz)
  to provena_worker;
grant execute on function
  private.settle_sending_resource_cursor(uuid,text,jsonb,timestamptz,text,timestamptz)
  to provena_worker;

-- M12 introduces worker-only tables and commands, so the worker minimum moves
-- to this revision: a worker carrying the inbox processor against an older
-- database would fail on missing relations rather than refuse to start. The
-- database compatibility floor does not move. It is the opposite direction —
-- the oldest code this schema tolerates — and M12 is additive, so an older
-- worker is not broken by it, it simply does not drain the inbox, which is
-- exactly what durable intake exists to survive. The recorded floor is the
-- highest already applied; stored floors may not step backwards.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260908050000', '20260908022000', null);

reset search_path;
reset role;

commit;
