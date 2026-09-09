begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

-- Outreach M10 (SND-08): freeze release decisions, address ownership and debits
-- atomically.
--
-- `private.release_members` is the only release-intent writer. It persists the
-- checks, the immutable batch, its frozen members, their pending enrollments,
-- the day's debits and the mailbox address ownership in one transaction, and it
-- contacts no provider. `private.settle_pending_enrollments` turns per-item
-- provider evidence into accepted, definitely-refused or still-pending facts.
--
-- Nothing here sends email, calls a provider, or registers background work. The
-- release worker that would drive these commands is SND-09.
--
-- No outbox row and no provider-campaign control request are appended. PRO-150:
-- an event type absent from every dispatcher's allowlist is never claimed and
-- never dead-lettered, so it accumulates silently. M9 omitted its appends for
-- the same reason. The control-lane enqueue belongs with the worker that claims
-- it; until then a prepared batch is discoverable by its own state, which is
-- what invariant I13 requires.

-- ---------------------------------------------------------------------------
-- Release batches
-- ---------------------------------------------------------------------------

-- A key on M9's table, added here because M10 is the first row that needs it.
--
-- Without it a batch could name provider campaign X while carrying a different
-- mailbox: the campaign composite key proves only the campaign, and the mailbox
-- composite key proves only the Company. Two Roles in one Company satisfy that
-- pair, so a batch could be released through the wrong Role's mailbox with every
-- existing constraint met. M9's own Role guard cannot see it, because the wrong
-- mailbox would sit on the batch rather than on the provider campaign.
alter table app.provider_campaigns
  add constraint provider_campaigns_id_inbox_key unique (id, sending_inbox_id);

-- M9 creates provider-campaign rows after moving the local campaign to launched,
-- so this must be a deferred transaction-end invariant. It closes the zero-
-- target path without rewriting M9: a launch that found only ready mailboxes
-- lacking provider connections rolls back instead of reporting local success.
do $block$
begin
  if exists (
    select 1 from app.campaigns as campaign
    where campaign.status = 'launched'::app.campaign_status
      and not exists (
        select 1 from app.provider_campaigns as provider_campaign
        where provider_campaign.campaign_id = campaign.id
          and provider_campaign.retired_at is null
      )
  ) then
    raise exception using errcode = '23514',
      message = 'M10 cannot preserve a launched campaign with no provider campaign.',
      hint = 'Pause or repair every zero-provider launched campaign before applying M10.';
  end if;
end
$block$;

create function private.guard_campaign_launch_has_provider_campaign()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.status = 'launched'::app.campaign_status
    and old.status is distinct from new.status
    and not exists (
      select 1 from app.provider_campaigns as provider_campaign
      where provider_campaign.campaign_id = new.id
        and provider_campaign.retired_at is null
    ) then
    raise exception using errcode = '23514',
      message = 'A launched campaign requires at least one provider campaign.';
  end if;
  return null;
end
$function$;

create constraint trigger campaign_launch_has_provider_campaign
  after update of status on app.campaigns
  deferrable initially deferred
  for each row
  when (new.status = 'launched'::app.campaign_status)
  execute function private.guard_campaign_launch_has_provider_campaign();

comment on function private.guard_campaign_launch_has_provider_campaign() is
  'Deferred launch invariant: M9 may update campaign state before inserting provider targets, but the transaction cannot commit a zero-provider launch.';

-- I12. One immutable batch per mailbox, run and slot. The batch is the frozen
-- decision: which mailbox, which day, which serialized copy, which sender, and
-- how many members were admitted. A replay of the same request returns this row
-- rather than picking members again, so the batch must record enough to be
-- settled long after the members have left the queue.
create table app.send_release_batches (
  id uuid not null default pg_catalog.gen_random_uuid(),
  company_id uuid not null,
  role_id uuid not null,
  campaign_id uuid not null,
  campaign_version_id uuid not null,
  provider_campaign_id uuid not null,
  sending_inbox_id uuid not null,
  ledger_day date not null,
  run_id uuid not null,
  slot_key text not null,
  request_hash text not null,
  serialization_id uuid not null,
  desired_generation bigint not null,
  sender_inputs_json jsonb not null,
  policy_snapshot_json jsonb not null,
  frozen_member_count integer not null,
  excluded_json jsonb not null,
  state text not null default 'prepared',
  failure_code text,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint send_release_batches_pkey primary key (id),
  -- I12's replay key. A second run in the same slot on the same mailbox is the
  -- same release, whatever the caller believes.
  constraint send_release_batches_slot_key unique (sending_inbox_id, run_id, slot_key),
  -- Lets a batch member and an enrollment prove they belong to this batch AND
  -- to its mailbox without re-joining. Without it an enrollment could name this
  -- batch while carrying a different mailbox, and I7's trigger would never see
  -- the mismatch because the mailbox never changed -- it was wrong on insert.
  constraint send_release_batches_id_inbox_key unique (id, sending_inbox_id),
  constraint send_release_batches_id_campaign_key unique (id, campaign_id),
  constraint send_release_batches_campaign_fkey
    foreign key (campaign_id, role_id, company_id)
    references app.campaigns (id, role_id, company_id) on delete restrict,
  constraint send_release_batches_version_fkey
    foreign key (campaign_version_id, campaign_id)
    references app.campaign_versions (id, campaign_id) on delete restrict,
  constraint send_release_batches_provider_campaign_fkey
    foreign key (provider_campaign_id, campaign_id)
    references app.provider_campaigns (id, campaign_id) on delete restrict,
  -- And the batch's mailbox is the provider campaign's mailbox. Two Roles in one
  -- Company satisfy every other key here; only this one refuses a batch released
  -- through a sibling Role's mailbox.
  constraint send_release_batches_provider_campaign_inbox_fkey
    foreign key (provider_campaign_id, sending_inbox_id)
    references app.provider_campaigns (id, sending_inbox_id) on delete restrict,
  constraint send_release_batches_inbox_fkey
    foreign key (sending_inbox_id, company_id)
    references app.sending_inboxes (id, company_id) on delete restrict,
  -- The day this batch spends against must be a day the ledger actually
  -- measured. M9 pins its authorization to the same key for the same reason.
  constraint send_release_batches_ledger_day_fkey
    foreign key (sending_inbox_id, ledger_day)
    references app.mailbox_send_ledger (sending_inbox_id, policy_day) on delete restrict,
  -- Single-column, because M9's serialization table carries no composite key
  -- this could use. It proves the serialization exists, NOT that it belongs to
  -- this provider campaign; `release_members` checks that itself rather than
  -- letting the key be read as more than it is.
  constraint send_release_batches_serialization_fkey
    foreign key (serialization_id) references app.provider_campaign_serializations (id)
    on delete restrict,
  constraint send_release_batches_slot_check check (
    pg_catalog.btrim(slot_key) <> '' and pg_catalog.length(slot_key) <= 64
  ),
  constraint send_release_batches_hash_check check (request_hash ~ '^[a-f0-9]{64}$'),
  constraint send_release_batches_generation_check check (desired_generation >= 1),
  constraint send_release_batches_sender_inputs_check check (
    pg_catalog.jsonb_typeof(sender_inputs_json) = 'object'
  ),
  constraint send_release_batches_policy_snapshot_check check (
    private.is_sending_policy_snapshot(policy_snapshot_json)
  ),
  constraint send_release_batches_excluded_check check (
    pg_catalog.jsonb_typeof(excluded_json) = 'object'
    and excluded_json ->> 'schemaVersion' = '1'
    and pg_catalog.jsonb_typeof(excluded_json -> 'excluded') = 'array'
  ),
  constraint send_release_batches_member_count_check check ((frozen_member_count >= 1) is true),
  constraint send_release_batches_state_check check (
    state in ('prepared', 'running', 'ambiguous', 'partially_settled', 'settled', 'failed')
  ),
  constraint send_release_batches_failure_check check ((
    (state = 'failed' and failure_code is not null)
    or (state <> 'failed' and failure_code is null)
  ) is true),
  constraint send_release_batches_failure_code_check check (
    failure_code is null or failure_code ~ '^[a-z0-9][a-z0-9_]{0,63}$'
  ),
  -- `settled` and `failed` are the only terminal states. `ambiguous` and
  -- `partially_settled` deliberately carry no settled_at: they are unfinished
  -- work that a recovery scan must still find.
  constraint send_release_batches_settled_check check ((
    (state in ('settled', 'failed')) = (settled_at is not null)
  ) is true)
);

-- I13. Every unfinished batch is discoverable without knowing its mailbox,
-- including one that was never pushed.
create index send_release_batches_open_idx
  on app.send_release_batches (state, created_at, id)
  where state in ('prepared', 'running', 'ambiguous', 'partially_settled');
create index send_release_batches_inbox_day_idx
  on app.send_release_batches (sending_inbox_id, ledger_day, created_at desc);
create index send_release_batches_provider_campaign_idx
  on app.send_release_batches (provider_campaign_id, created_at desc);

-- Publication time is a business timestamp shared by every row in one Publish
-- command. Preserve a separate row-creation timestamp so B3 has a durable
-- second ordering key rather than falling through to random UUID order.
alter table app.campaign_memberships
  add column created_at timestamptz;

-- The physical INSERT instant was not stored before M10. The immutable Publish
-- batch confirmation is the nearest trustworthy creation lineage; using the
-- migration clock would reorder old work according to deployment mechanics.
update app.campaign_memberships as membership
set created_at = publication.confirmed_at
from app.campaign_publication_batches as publication
where publication.id = membership.publication_batch_id;

do $block$
begin
  if exists (select 1 from app.campaign_memberships where created_at is null) then
    raise exception using errcode = '23514',
      message = 'Campaign membership creation lineage is incomplete.';
  end if;
end
$block$;

alter table app.campaign_memberships
  alter column created_at set default pg_catalog.clock_timestamp(),
  alter column created_at set not null;

create index campaign_memberships_release_queue_idx
  on app.campaign_memberships (campaign_id, status, published_at, created_at, id);

comment on table app.send_release_batches is
  'One immutable release decision per mailbox, run and slot. Frozen because it must be settleable after the members it names have left the queue. Its UUID is the subject of the instantly_leads_add control M9 reserved; this migration enqueues none.';
comment on column app.send_release_batches.ledger_day is
  'The policy day whose allowance this batch spends. Foreign-keyed to the measured ledger day, so a batch cannot debit a day the ledger never established.';
comment on column app.send_release_batches.sender_inputs_json is
  'Frozen sender identity inputs for the mailbox at release: the person the mailbox sends as. Pinned because the mailbox identity stays editable until it has sent, and a batch must render the closing it was released with.';
comment on column app.send_release_batches.policy_snapshot_json is
  'The exact day policy used to project every execution reservation in this batch. Separate from provider-facing sender inputs.';
comment on column app.send_release_batches.frozen_member_count is
  'Members admitted when the batch was written. A projection would drift; this is the number the release actually decided.';
comment on column app.send_release_batches.failure_code is
  'Required whenever state is failed -- and no function here ever sets failed. The column is reachable only by a writer that does not exist yet, which is deliberate rather than unfinished: whether a terminally failed batch returns its debited day capacity is an open compensation decision (PRO-153), and the code that settles it will need somewhere to say why the batch died. Two filters currently disagree about such a batch: the recovery scan excludes it by batch state while the day''s outstanding count still includes its unresolved members, so its capacity is spent and nothing will come back to release it.';
comment on constraint send_release_batches_slot_key on app.send_release_batches is
  'I12. The same mailbox, run and slot is the same release; a replay returns this batch and spends no new capacity.';

-- M4 predates the shared Outreach lock contract and begins by locking safety
-- descendants. Preserve its deployed body under a private legacy name, then
-- put the required Company -> Person guards in front of every live call. This
-- is a forward replacement; the applied M4 migration remains immutable.
alter function private.apply_company_suppression(
  uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid
) rename to apply_company_suppression_pre_m10;

create function private.apply_company_suppression(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid,
  p_display_name text,
  p_reason text,
  p_source_type text,
  p_identifiers jsonb,
  p_occurred_at timestamptz,
  p_correlation_id uuid
)
returns table (
  outcome text,
  suppression_id uuid,
  stopped_sequence_member_count integer,
  queued_provider_stop_count integer
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Invalid actors retain M4's controlled outcome without acquiring a Company
  -- write guard. The delegated body repeats this authorization check.
  if exists (
    select 1 from app.members as actor
    where actor.id = p_actor_member_id
      and actor.auth_user_id = p_actor_auth_user_id
      and actor.status = 'active'::app.member_status
  ) then
    perform 1 from app.companies as company
    where company.id = p_company_id
    for no key update;

    if found and pg_catalog.jsonb_typeof(p_identifiers) = 'array' then
      -- Resolve every Person the deployed body can select before it locks a
      -- safety subject or another descendant. UUID order makes overlapping
      -- requests deterministic.
      perform 1
      from app.people as person
      where person.id in (
        select contact.person_id
        from pg_catalog.jsonb_array_elements(p_identifiers) as entry
        join app.contact_methods as contact
          on entry ->> 'kind' = 'email'
          and contact.normalized_value = (entry ->> 'normalizedValue')::extensions.citext
        union
        select identifier.person_id
        from pg_catalog.jsonb_array_elements(p_identifiers) as entry
        join app.person_identifiers as identifier
          on entry ->> 'kind' = 'linkedin_url'
          and identifier.kind = 'linkedin_url'
          and identifier.normalized_value = entry ->> 'normalizedValue'
        union
        select suppression.person_id
        from pg_catalog.jsonb_array_elements(p_identifiers) as entry
        join app.company_suppression_identifiers as existing
          on existing.company_id = p_company_id
          and existing.kind = entry ->> 'kind'
          and existing.normalized_value = entry ->> 'normalizedValue'
        join app.company_suppressions as suppression
          on suppression.id = existing.suppression_id
        where suppression.person_id is not null
      )
      order by person.id
      for no key update;
    end if;
  end if;

  return query
  select applied.outcome, applied.suppression_id,
    applied.stopped_sequence_member_count, applied.queued_provider_stop_count
  from private.apply_company_suppression_pre_m10(
    p_actor_member_id, p_actor_auth_user_id, p_company_id, p_display_name,
    p_reason, p_source_type, p_identifiers, p_occurred_at, p_correlation_id
  ) as applied;
end
$function$;

comment on function private.apply_company_suppression(
  uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid
) is
  'M10 lock-order wrapper for the deployed suppression command. An authorized call guards Company then every resolvable Person before delegating to the unchanged suppression cascade.';

revoke all privileges on function private.apply_company_suppression_pre_m10(
  uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid
) from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
revoke all privileges on function private.apply_company_suppression(
  uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid
) from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function private.apply_company_suppression(
  uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid
) to provena_web;

-- ---------------------------------------------------------------------------
-- Release batch members
-- ---------------------------------------------------------------------------

-- The frozen per-member half of a batch. Every value the provider call needs is
-- pinned here, because the contact row, the person's name and the membership
-- can all change between release and settlement, and the batch must be pushed
-- and settled with the inputs it was decided on.
create table app.send_release_batch_members (
  id uuid not null default pg_catalog.gen_random_uuid(),
  release_batch_id uuid not null,
  sending_inbox_id uuid not null,
  sequence_enrollment_id uuid not null,
  campaign_membership_id uuid not null,
  candidacy_id uuid not null,
  person_id uuid not null,
  contact_method_id uuid not null,
  normalized_email text not null,
  frozen_first_name text,
  frozen_last_name text,
  outcome text not null default 'not_observed',
  evidence_kind text,
  provider_lead_id text,
  refusal_code text,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint send_release_batch_members_pkey primary key (id),
  constraint send_release_batch_members_enrollment_key
    unique (release_batch_id, sequence_enrollment_id),
  constraint send_release_batch_members_membership_key
    unique (release_batch_id, campaign_membership_id),
  -- The composite carries the mailbox, so a member row cannot belong to a batch
  -- on one mailbox while naming another.
  constraint send_release_batch_members_batch_fkey
    foreign key (release_batch_id, sending_inbox_id)
    references app.send_release_batches (id, sending_inbox_id) on delete restrict,
  constraint send_release_batch_members_enrollment_fkey
    foreign key (sequence_enrollment_id) references app.sequence_enrollments (id)
    on delete restrict,
  constraint send_release_batch_members_membership_fkey
    foreign key (campaign_membership_id, candidacy_id)
    references app.campaign_memberships (id, candidacy_id) on delete restrict,
  constraint send_release_batch_members_person_fkey
    foreign key (person_id) references app.people (id) on delete restrict,
  constraint send_release_batch_members_contact_fkey
    foreign key (contact_method_id) references app.contact_methods (id) on delete restrict,
  -- Idempotence of the shared normalizer, asserted as a stored invariant. A row
  -- whose address is not already in normal form would make the mailbox
  -- ownership key below compare two different spellings of one address.
  constraint send_release_batch_members_normalized_check check (
    normalized_email = private.normalize_email(normalized_email)
  ),
  -- Deliberately three outcomes and not a boolean. This vocabulary is NOT the
  -- one on app.send_execution_reservations.state, which shares the
  -- `definitely_refused` token and means something else: a reservation state
  -- describes an obligation Provena holds, an outcome here describes what the
  -- provider was observed to do with an input. Do not unify them.
  constraint send_release_batch_members_outcome_check check (
    outcome in ('not_observed', 'accepted', 'definitely_refused')
  ),
  constraint send_release_batch_members_evidence_kind_check check (
    evidence_kind is null or evidence_kind in ('per_item_response', 'complete_listing')
  ),
  -- Absence from a listing, however complete, is not a refusal. Only documented
  -- per-item response evidence can refuse an input; a listing can confirm an
  -- acceptance it contains but can never prove the provider rejected something.
  constraint send_release_batch_members_refusal_evidence_check check ((
    outcome <> 'definitely_refused'
    or (evidence_kind = 'per_item_response' and refusal_code is not null)
  ) is true),
  constraint send_release_batch_members_accepted_check check ((
    outcome <> 'accepted'
    or (evidence_kind is not null and provider_lead_id is not null and refusal_code is null)
  ) is true),
  -- `not_observed` is the unsettled state: it retains the add liability, so it
  -- must carry no settlement evidence at all.
  constraint send_release_batch_members_not_observed_check check ((
    outcome <> 'not_observed'
    or (evidence_kind is null and provider_lead_id is null
      and refusal_code is null and settled_at is null)
  ) is true),
  constraint send_release_batch_members_settled_check check ((
    (outcome in ('accepted', 'definitely_refused')) = (settled_at is not null)
  ) is true),
  constraint send_release_batch_members_lead_check check (
    provider_lead_id is null or pg_catalog.btrim(provider_lead_id) <> ''
  ),
  constraint send_release_batch_members_refusal_code_check check (
    refusal_code is null or refusal_code ~ '^[a-z0-9][a-z0-9_]{0,63}$'
  )
);

create index send_release_batch_members_batch_idx
  on app.send_release_batch_members (release_batch_id, id);
-- Recovery scans the unsettled half of a partly settled batch.
create index send_release_batch_members_unsettled_idx
  on app.send_release_batch_members (release_batch_id)
  where outcome = 'not_observed';

comment on table app.send_release_batch_members is
  'The frozen per-member inputs of one release and the individual outcome the provider evidence established. Names and address are pinned at release because the source rows stay editable.';
comment on column app.send_release_batch_members.outcome is
  'not_observed retains the add liability; accepted and definitely_refused are settled facts. Never a boolean: "we did not see it" and "the provider refused it" are different, and only the second may write a lead_rejected membership.';
comment on constraint send_release_batch_members_refusal_evidence_check
  on app.send_release_batch_members is
  'Missing from a bounded or eventually consistent listing is not_observed. Only per-item response evidence can establish a refusal.';
comment on constraint send_release_batch_members_normalized_check
  on app.send_release_batch_members is
  'The stored address is already in the shared suppression normal form, so mailbox address ownership compares one spelling.';

-- ---------------------------------------------------------------------------
-- Execution reservations
-- ---------------------------------------------------------------------------

-- One obligation per execution and day. A scheduled-to-sent change consumes the
-- obligation; it never frees a second new-lead slot, which is what makes the
-- day's accounting monotonic.
--
-- The shape of a revision is an inference, not the specification. Architecture
-- §3.2 requires "revisioned planned dates" that "preserve actual facts, update
-- only future estimates and detect overbooked days" but does not say whether a
-- recompute appends a row or bumps a column, nor who bumps it. This models it as
-- an immutable revision series per execution and day with the current revision
-- unsuperseded, matching how every other table in this chain treats history.
-- Recorded as a decision so a later reader does not mistake it for a reading.
create table app.send_execution_reservations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sequence_step_execution_id uuid not null,
  sequence_enrollment_id uuid not null,
  company_id uuid not null,
  sending_inbox_id uuid not null,
  ledger_day date not null,
  revision integer not null default 1,
  planned_send_at timestamptz not null,
  state text not null default 'scheduled',
  consumed_at timestamptz,
  released_at timestamptz,
  superseded_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint send_execution_reservations_pkey primary key (id),
  constraint send_execution_reservations_revision_key
    unique (sequence_step_execution_id, ledger_day, revision),
  constraint send_execution_reservations_execution_fkey
    foreign key (sequence_step_execution_id) references app.sequence_step_executions (id)
    on delete restrict,
  constraint send_execution_reservations_enrollment_fkey
    foreign key (sequence_enrollment_id) references app.sequence_enrollments (id)
    on delete restrict,
  constraint send_execution_reservations_inbox_fkey
    foreign key (sending_inbox_id, company_id)
    references app.sending_inboxes (id, company_id) on delete restrict,
  constraint send_execution_reservations_revision_check check ((revision >= 1) is true),
  -- This vocabulary is the obligation model in
  -- packages/domain/src/sending/day-accounting.ts, NOT the provider-outcome
  -- vocabulary on app.send_release_batch_members.outcome. They share the
  -- `definitely_refused` token and are deliberately distinct sets.
  constraint send_execution_reservations_state_check check (
    state in ('scheduled', 'ambiguous', 'definitely_refused')
  ),
  -- An obligation is consumed by a proven send or released by a proven refusal,
  -- never both, and a superseded revision is neither: it was replaced by a
  -- recompute before it resolved.
  constraint send_execution_reservations_resolution_check check ((
    (consumed_at is null or released_at is null)
    and (superseded_at is null or (consumed_at is null and released_at is null))
  ) is true)
);

-- At most one live obligation per execution and day.
create unique index send_execution_reservations_current_day_key
  on app.send_execution_reservations (sequence_step_execution_id, ledger_day)
  where superseded_at is null;
-- And at most one live obligation per execution across every day: a recompute
-- that moves an execution to another day must supersede or release the old
-- day's reservation, never leave two days both holding it. Without this the
-- weekend-convergence case double-counts one execution against two allowances.
create unique index send_execution_reservations_live_key
  on app.send_execution_reservations (sequence_step_execution_id)
  where superseded_at is null and consumed_at is null and released_at is null;
create index send_execution_reservations_day_idx
  on app.send_execution_reservations (sending_inbox_id, ledger_day)
  where superseded_at is null;

comment on table app.send_execution_reservations is
  'One immutable obligation per execution and planned policy day, including future days whose measured mailbox ledger does not exist yet. Revisioned by appending; a scheduled-to-sent change consumes the obligation and frees no second slot.';
comment on index app.send_execution_reservations_live_key is
  'One live obligation per execution across all days. A horizon recompute that moves an execution must supersede or release the day it left.';

-- ---------------------------------------------------------------------------
-- Mailbox address ownership
-- ---------------------------------------------------------------------------

-- I11. One normalized address per mailbox across the whole provider history.
--
-- The uniqueness is TOTAL and not partial on purpose. A terminal enrollment does
-- not release the address: Instantly attaches an inbound reply to a lead by the
-- replying address rather than by thread, so a second person given the same
-- address on the same mailbox would capture replies meant for the first, whose
-- lead may still exist at the provider. Contact-method uniqueness cannot supply
-- this, because different contact rows and different people hold one address.
create table app.sending_address_ownership (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sending_inbox_id uuid not null,
  company_id uuid not null,
  normalized_email text not null,
  person_id uuid not null,
  provider_campaign_id uuid not null,
  sequence_enrollment_id uuid not null,
  provider_lead_id text,
  claimed_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint sending_address_ownership_pkey primary key (id),
  constraint sending_address_ownership_mailbox_address_key
    unique (sending_inbox_id, normalized_email),
  constraint sending_address_ownership_enrollment_key unique (sequence_enrollment_id),
  constraint sending_address_ownership_inbox_fkey
    foreign key (sending_inbox_id, company_id)
    references app.sending_inboxes (id, company_id) on delete restrict,
  constraint sending_address_ownership_person_fkey
    foreign key (person_id) references app.people (id) on delete restrict,
  constraint sending_address_ownership_provider_campaign_fkey
    foreign key (provider_campaign_id) references app.provider_campaigns (id)
    on delete restrict,
  constraint sending_address_ownership_enrollment_fkey
    foreign key (sequence_enrollment_id) references app.sequence_enrollments (id)
    on delete restrict,
  constraint sending_address_ownership_normalized_check check (
    normalized_email = private.normalize_email(normalized_email)
  ),
  constraint sending_address_ownership_lead_check check (
    provider_lead_id is null or pg_catalog.btrim(provider_lead_id) <> ''
  )
);

create index sending_address_ownership_person_idx
  on app.sending_address_ownership (person_id, sending_inbox_id);
create index sending_address_ownership_address_idx
  on app.sending_address_ownership (normalized_email);

comment on table app.sending_address_ownership is
  'I11. One normalized address per mailbox across terminal history, mapped to the Company, Person, provider campaign and enrollment that own it. A conflicting claim holds release for an operator and invents no membership blocked reason.';
comment on constraint sending_address_ownership_mailbox_address_key
  on app.sending_address_ownership is
  'Total, not partial: a terminal enrollment does not release the address. The provider matches an inbound reply by address, and its lead may outlive Provena''s terminal row.';

-- ---------------------------------------------------------------------------
-- Enrollment: the mailbox it was released on, and the batch that released it
-- ---------------------------------------------------------------------------

-- The mailbox is chosen at release and every step the member receives comes from
-- it (V1-OUT-94). The columns are added nullable because a LinkedIn enrollment
-- has no mailbox; the channel check below is what makes the mailbox required
-- wherever it means anything.
--
-- The closed stop_reason list validates against existing rows rather than
-- remapping them, exactly as M1 closed the membership blocked vocabulary. No
-- command creates an enrollment today, so a validation failure here would be a
-- genuine finding about an environment, not a compatibility cost.
alter table app.sequence_enrollments
  add column company_id uuid references app.companies (id) on delete restrict,
  add column sending_inbox_id uuid,
  add column release_batch_id uuid,
  add column released_at timestamptz,
  add column provider_lead_id text,
  add column reassigned_from_enrollment_id uuid
    references app.sequence_enrollments (id) on delete restrict,
  add column last_reconciled_at timestamptz,
  add constraint sequence_enrollments_inbox_company_fkey
    foreign key (sending_inbox_id, company_id)
    references app.sending_inboxes (id, company_id) on delete restrict,
  -- Proves the enrollment and its batch agree on the mailbox. The immutability
  -- trigger cannot catch a mailbox that was wrong when the row was inserted;
  -- only a key can.
  add constraint sequence_enrollments_release_batch_fkey
    foreign key (release_batch_id, sending_inbox_id)
    references app.send_release_batches (id, sending_inbox_id) on delete restrict,
  add constraint sequence_enrollments_mailbox_channel_check check ((
    (channel = 'email' and sending_inbox_id is not null and company_id is not null)
    or (channel = 'linkedin' and sending_inbox_id is null)
  ) is true),
  add constraint sequence_enrollments_release_check check ((
    (release_batch_id is null) = (released_at is null)
  ) is true),
  add constraint sequence_enrollments_provider_lead_check check (
    provider_lead_id is null or pg_catalog.btrim(provider_lead_id) <> ''
  ),
  add constraint sequence_enrollments_stop_reason_check check (
    stop_reason is null
    or stop_reason in ('manual', 'role_archived', 'suppressed', 'reassigned')
  ),
  add constraint sequence_enrollments_reassign_check check (
    reassigned_from_enrollment_id is null or reassigned_from_enrollment_id <> id
  );

create index sequence_enrollments_inbox_status_idx
  on app.sequence_enrollments (sending_inbox_id, status)
  where status in ('pending', 'active', 'stopping', 'paused');
create index sequence_enrollments_release_batch_idx
  on app.sequence_enrollments (release_batch_id);

comment on column app.sequence_enrollments.sending_inbox_id is
  'The mailbox chosen at release. Immutable (I7): Reassign ends this enrollment and creates a successor linked through reassigned_from_enrollment_id, because every step a member receives must come from the mailbox they were released on.';
comment on column app.sequence_enrollments.stop_reason is
  'Closed to manual, role_archived, suppressed and reassigned. paused_reason stays a display projection of the orthogonal holds a later migration owns; it is not the source of truth for why a lead stopped.';
comment on constraint sequence_enrollments_release_batch_fkey on app.sequence_enrollments is
  'The enrollment and the batch that released it must name one mailbox. A trigger cannot police a value that was wrong on insert.';

-- I7. The mailbox is immutable once set, and so is the release the enrollment
-- was frozen into: a batch that can be repointed after the fact is not frozen.
--
-- This fires on UPDATE only. Insert-time correctness is the composite foreign
-- keys' job above, deliberately, so that no guard sits in front of them and
-- makes them look enforced when they are not.
create function private.guard_sequence_enrollment_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.sending_inbox_id is not null
    and new.sending_inbox_id is distinct from old.sending_inbox_id then
    raise exception using errcode = '23514',
      message = 'A sequence enrollment''s mailbox is immutable; reassign creates a successor.';
  end if;
  if old.company_id is not null and new.company_id is distinct from old.company_id then
    raise exception using errcode = '23514',
      message = 'A sequence enrollment''s Company is immutable.';
  end if;
  if old.release_batch_id is not null
    and (new.release_batch_id is distinct from old.release_batch_id
      or new.released_at is distinct from old.released_at) then
    raise exception using errcode = '23514',
      message = 'A released enrollment''s batch and release time are immutable.';
  end if;
  if old.campaign_membership_id is distinct from new.campaign_membership_id
    or old.person_id is distinct from new.person_id
    or old.candidacy_id is distinct from new.candidacy_id
    or old.channel is distinct from new.channel then
    raise exception using errcode = '23514',
      message = 'A sequence enrollment''s subject is immutable.';
  end if;
  new.updated_at := pg_catalog.transaction_timestamp();
  return new;
end
$function$;

create trigger sequence_enrollments_immutable
  before update on app.sequence_enrollments
  for each row execute function private.guard_sequence_enrollment_immutable();

comment on function private.guard_sequence_enrollment_immutable() is
  'I7 and the frozen release pointer. UPDATE only: insert-time mailbox and batch agreement is proven by composite foreign keys, which a BEFORE INSERT guard would shadow.';

-- Batch identity is frozen; only settlement may move.
create function private.guard_send_release_batch_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'A release batch is immutable history and is never deleted.';
  end if;
  if old.id is distinct from new.id
    or old.company_id is distinct from new.company_id
    or old.role_id is distinct from new.role_id
    or old.campaign_id is distinct from new.campaign_id
    or old.campaign_version_id is distinct from new.campaign_version_id
    or old.provider_campaign_id is distinct from new.provider_campaign_id
    or old.sending_inbox_id is distinct from new.sending_inbox_id
    or old.ledger_day is distinct from new.ledger_day
    or old.run_id is distinct from new.run_id
    or old.slot_key is distinct from new.slot_key
    or old.request_hash is distinct from new.request_hash
    or old.serialization_id is distinct from new.serialization_id
    or old.desired_generation is distinct from new.desired_generation
    or old.sender_inputs_json is distinct from new.sender_inputs_json
    or old.policy_snapshot_json is distinct from new.policy_snapshot_json
    or old.frozen_member_count is distinct from new.frozen_member_count
    or old.excluded_json is distinct from new.excluded_json
    or old.correlation_id is distinct from new.correlation_id
    or old.created_at is distinct from new.created_at then
    raise exception using errcode = '23514',
      message = 'A release batch''s frozen decision is immutable.';
  end if;
  -- A settled or failed batch is finished. Reopening it would let a second
  -- settlement spend the day's allowance again.
  if old.state in ('settled', 'failed') and new.state is distinct from old.state then
    raise exception using errcode = '23514',
      message = 'A settled release batch is terminal.';
  end if;
  new.updated_at := pg_catalog.transaction_timestamp();
  return new;
end
$function$;

create trigger send_release_batches_immutable
  before update or delete on app.send_release_batches
  for each row execute function private.guard_send_release_batch_immutable();

-- A frozen member's inputs never change; its outcome settles exactly once.
create function private.guard_send_release_batch_member_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'A frozen release member is immutable history and is never deleted.';
  end if;
  if old.id is distinct from new.id
    or old.release_batch_id is distinct from new.release_batch_id
    or old.sending_inbox_id is distinct from new.sending_inbox_id
    or old.sequence_enrollment_id is distinct from new.sequence_enrollment_id
    or old.campaign_membership_id is distinct from new.campaign_membership_id
    or old.candidacy_id is distinct from new.candidacy_id
    or old.person_id is distinct from new.person_id
    or old.contact_method_id is distinct from new.contact_method_id
    or old.normalized_email is distinct from new.normalized_email
    or old.frozen_first_name is distinct from new.frozen_first_name
    or old.frozen_last_name is distinct from new.frozen_last_name
    or old.created_at is distinct from new.created_at then
    raise exception using errcode = '23514',
      message = 'A frozen release member''s inputs are immutable.';
  end if;
  if old.outcome <> 'not_observed' and new.outcome is distinct from old.outcome then
    raise exception using errcode = '23514',
      message = 'A settled release member outcome is terminal.';
  end if;
  return new;
end
$function$;

create trigger send_release_batch_members_immutable
  before update or delete on app.send_release_batch_members
  for each row execute function private.guard_send_release_batch_member_immutable();

-- A reservation revision is history. It may be consumed, released or
-- superseded; its planned date and day never change, because that is what makes
-- "what did we believe on the day" answerable after a recompute.
create function private.guard_send_execution_reservation_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'A reservation revision is immutable history and is never deleted.';
  end if;
  if old.id is distinct from new.id
    or old.sequence_step_execution_id is distinct from new.sequence_step_execution_id
    or old.sequence_enrollment_id is distinct from new.sequence_enrollment_id
    or old.company_id is distinct from new.company_id
    or old.sending_inbox_id is distinct from new.sending_inbox_id
    or old.ledger_day is distinct from new.ledger_day
    or old.revision is distinct from new.revision
    or old.planned_send_at is distinct from new.planned_send_at
    or old.created_at is distinct from new.created_at then
    raise exception using errcode = '23514',
      message = 'A reservation revision''s planned date is immutable; a recompute appends.';
  end if;
  if (old.consumed_at is not null and new.consumed_at is distinct from old.consumed_at)
    or (old.released_at is not null and new.released_at is distinct from old.released_at)
    or (old.superseded_at is not null and new.superseded_at is distinct from old.superseded_at) then
    raise exception using errcode = '23514',
      message = 'A resolved reservation revision is terminal.';
  end if;
  return new;
end
$function$;

create trigger send_execution_reservations_immutable
  before update or delete on app.send_execution_reservations
  for each row execute function private.guard_send_execution_reservation_immutable();

-- Ownership is durable across terminal history: the row is never deleted and
-- never transferred. An identity conflict is resolved by an operator, not by
-- overwriting whoever holds the address.
create function private.guard_sending_address_ownership_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'Mailbox address ownership is preserved across terminal history and is never deleted.';
  end if;
  if old.id is distinct from new.id
    or old.sending_inbox_id is distinct from new.sending_inbox_id
    or old.company_id is distinct from new.company_id
    or old.normalized_email is distinct from new.normalized_email
    or old.person_id is distinct from new.person_id
    or old.provider_campaign_id is distinct from new.provider_campaign_id
    or old.sequence_enrollment_id is distinct from new.sequence_enrollment_id
    or old.claimed_at is distinct from new.claimed_at then
    raise exception using errcode = '23514',
      message = 'Mailbox address ownership is never transferred; a conflict is an operator decision.';
  end if;
  if old.provider_lead_id is not null
    and new.provider_lead_id is distinct from old.provider_lead_id then
    raise exception using errcode = '23514',
      message = 'A recorded provider lead association is preserved.';
  end if;
  new.updated_at := pg_catalog.transaction_timestamp();
  return new;
end
$function$;

create trigger sending_address_ownership_immutable
  before update or delete on app.sending_address_ownership
  for each row execute function private.guard_sending_address_ownership_immutable();

-- ---------------------------------------------------------------------------
-- Default-deny access
-- ---------------------------------------------------------------------------

alter table app.send_release_batches enable row level security;
revoke all privileges on table app.send_release_batches
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.send_release_batches to provena_backup;
create policy send_release_batches_backup_select on app.send_release_batches
as permissive for select to provena_backup using (true);

alter table app.send_release_batch_members enable row level security;
revoke all privileges on table app.send_release_batch_members
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.send_release_batch_members to provena_backup;
create policy send_release_batch_members_backup_select on app.send_release_batch_members
as permissive for select to provena_backup using (true);

alter table app.send_execution_reservations enable row level security;
revoke all privileges on table app.send_execution_reservations
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.send_execution_reservations to provena_backup;
create policy send_execution_reservations_backup_select on app.send_execution_reservations
as permissive for select to provena_backup using (true);

alter table app.sending_address_ownership enable row level security;
revoke all privileges on table app.sending_address_ownership
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.sending_address_ownership to provena_backup;
create policy sending_address_ownership_backup_select on app.sending_address_ownership
as permissive for select to provena_backup using (true);

-- ---------------------------------------------------------------------------
-- Release
-- ---------------------------------------------------------------------------

-- The canonical identity of a release request. Publish's hash over its own
-- selection, reused rather than re-ported, so a replay under a changed selection
-- is a conflict in both slices for the same reason.
create function private.send_release_request_hash(p_ids uuid[])
returns text
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.encode(extensions.digest(
    pg_catalog.array_to_json(array(
      select member_id from pg_catalog.unnest(p_ids) as ids(member_id) order by member_id
    ))::text,
    'sha256'
  ), 'hex');
$function$;

comment on function private.send_release_request_hash(uuid[]) is
  'Order-independent identity of a release selection. A replay whose membership set differs produces a different hash and is refused rather than releasing a second time.';

-- SQL counterpart of packages/domain normalizeSendingRecipientFirstName. The
-- release transaction cannot call TypeScript, so this function deliberately
-- applies the same NFKC, whitespace, minimum-length, letter, brace, Cc and Cf
-- rules before a name is frozen into a provider payload.
create function private.normalize_sending_recipient_first_name(input text)
returns text
language plpgsql
immutable
set search_path = ''
as $function$
declare
  normalized text;
  character text;
  codepoint integer;
begin
  if input is null then return null; end if;
  normalized := pg_catalog.regexp_replace(normalize(input, NFKC), '[[:space:]]+', ' ', 'g');
  normalized := pg_catalog.btrim(normalized);
  if pg_catalog.char_length(normalized) < 2
    or normalized !~ '[[:alpha:]]'
    or normalized ~ '[{}]' then
    return null;
  end if;

  for character in select value from pg_catalog.regexp_split_to_table(normalized, '') as value
  loop
    codepoint := pg_catalog.ascii(character);
    if codepoint between 0 and 31 or codepoint between 127 and 159
      or codepoint in (173, 1564, 1757, 1807, 6158, 65279, 65529, 65530, 65531, 69821, 69837, 917505)
      or codepoint between 1536 and 1541
      or codepoint between 2192 and 2193
      or codepoint = 2274
      or codepoint between 8203 and 8207
      or codepoint between 8234 and 8238
      or codepoint between 8288 and 8292
      or codepoint between 8294 and 8303
      or codepoint between 78896 and 78911
      or codepoint between 113824 and 113827
      or codepoint between 119155 and 119162
      or codepoint between 917536 and 917631 then
      return null;
    end if;
  end loop;
  return normalized;
end
$function$;

comment on function private.normalize_sending_recipient_first_name(text) is
  'Database executor of the canonical OUT-76 recipient-name policy. Returns one normalized provider payload value or null; callers never invent a greeting fallback.';

-- Project one absolute sequence offset onto the first open policy window on or
-- after that date. This is the SQL executor of domain projectSendingExecutionDays:
-- closed weekdays move forward, and future steps start at the exact stored wall
-- clock opening rather than inheriting the settlement time of day.
create function private.plan_sending_execution(
  p_policy_snapshot jsonb,
  p_start_day date,
  p_day_offset integer,
  p_not_before timestamptz
)
returns table(ledger_day date, planned_send_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  due_day date;
  candidate_day date;
  day_window record;
  move integer;
  time_zone_value text;
  window_start_minute_value integer;
  window_end_minute_value integer;
  weekdays_value smallint[];
begin
  if not private.is_sending_policy_snapshot(p_policy_snapshot)
    or p_start_day is null
    or p_day_offset is null
    or p_day_offset not between 0 and 14
    or p_not_before is null then
    raise exception using errcode = '22023', message = 'Execution planning input is invalid.';
  end if;

  time_zone_value := p_policy_snapshot -> 'dayPolicy' ->> 'timeZone';
  window_start_minute_value :=
    (p_policy_snapshot -> 'dayPolicy' ->> 'windowStartMinute')::integer;
  window_end_minute_value :=
    (p_policy_snapshot -> 'dayPolicy' ->> 'windowEndMinute')::integer;
  weekdays_value := array(
    select value::text::smallint
    from pg_catalog.jsonb_array_elements(p_policy_snapshot -> 'dayPolicy' -> 'weekdays')
    order by value::text::smallint
  );
  due_day := p_start_day + p_day_offset;

  for move in 0..7 loop
    candidate_day := due_day + move;
    select bounds.* into day_window
    from private.sending_day_window(
      candidate_day, time_zone_value, window_start_minute_value,
      window_end_minute_value, weekdays_value
    ) as bounds;
    if day_window.window_start_at is not null then
      ledger_day := candidate_day;
      planned_send_at := case when p_day_offset = 0
        then greatest(p_not_before, day_window.window_start_at)
        else day_window.window_start_at end;
      return next;
      return;
    end if;
  end loop;

  raise exception using errcode = '22023',
    message = 'Execution planning found no open policy day.';
end
$function$;

comment on function private.plan_sending_execution(jsonb, date, integer, timestamptz) is
  'Projects one sequence offset onto its next open policy window, including weekends, without requiring a future measured ledger row.';

-- Project a conservative allowance for a future open day. The current
-- positive-allowance day is durable evidence for the next ramp index. An
-- intervening day advances the index only when its completed ledger records a
-- positive allowance; unknown future days cannot earn ramp progress and can
-- form the seven-calendar-day zero run that restarts the target at ramp day 1.
create function private.project_sending_day_allowance(
  p_sending_inbox_id uuid,
  p_policy_snapshot jsonb,
  p_start_day date,
  p_start_ramp_day integer,
  p_start_allowance integer,
  p_start_sent integer,
  p_target_day date
)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  daily_cap integer;
  ramp_start integer;
  ramp_increment integer;
  ramp_restart_days integer;
  projected_ramp_day integer;
  target_ramp_day integer;
  provider_ceiling integer;
  candidate_day date;
  observed_sent integer;
  observed_allowance integer;
  zero_streak integer := 0;
  local_today date;
  time_zone_value text;
begin
  if p_sending_inbox_id is null
    or not private.is_sending_policy_snapshot(p_policy_snapshot)
    or p_start_day is null or p_target_day is null
    or p_target_day < p_start_day or p_target_day > p_start_day + 21
    or p_start_ramp_day is null or p_start_ramp_day < 1
    or p_start_allowance is null or p_start_allowance < 0
    or p_start_sent is null or p_start_sent < 0 then
    raise exception using errcode = '22023', message = 'Projected allowance input is invalid.';
  end if;

  daily_cap := (p_policy_snapshot -> 'dayPolicy' ->> 'dailyCap')::integer;
  ramp_start := (p_policy_snapshot -> 'dayPolicy' ->> 'rampStart')::integer;
  ramp_increment := (p_policy_snapshot -> 'dayPolicy' ->> 'rampIncrement')::integer;
  ramp_restart_days := (p_policy_snapshot -> 'dayPolicy' ->> 'rampRestartDays')::integer;
  time_zone_value := p_policy_snapshot -> 'dayPolicy' ->> 'timeZone';
  local_today := (now() at time zone time_zone_value)::date;
  select coalesce(inbox.provider_reported_daily_cap, daily_cap)
  into provider_ceiling
  from app.sending_inboxes as inbox
  where inbox.id = p_sending_inbox_id;
  if provider_ceiling is null then
    raise exception using errcode = '22023', message = 'Projected allowance mailbox is invalid.';
  end if;

  if p_target_day = p_start_day then
    return least(p_start_allowance, provider_ceiling);
  end if;

  projected_ramp_day := p_start_ramp_day;
  -- The active start day is already measured. Its zero-send fact is therefore
  -- the first calendar day of a possible restart run, while a positive send
  -- conclusively breaks that run.
  zero_streak := case when p_start_sent = 0 then 1 else 0 end;
  candidate_day := p_start_day + 1;

  while candidate_day < p_target_day loop
    -- A prior calendar day is complete only when its persisted count is known.
    -- A completed positive-allowance day advances C6's N even when it sent
    -- zero. Missing, current and future rows are unknown: they earn no ramp
    -- progress and are treated as possibly zero for the conservative bound.
    select ledger.sent_count, ledger.total_allowance
    into observed_sent, observed_allowance
    from app.mailbox_send_ledger as ledger
    where ledger.sending_inbox_id = p_sending_inbox_id
      and ledger.policy_day = candidate_day;

    if found and candidate_day < local_today and observed_sent is not null then
      if zero_streak >= ramp_restart_days then
        projected_ramp_day := 0;
      end if;
      if observed_allowance > 0 then
        projected_ramp_day := projected_ramp_day + 1;
      end if;
      if observed_sent = 0 then
        zero_streak := zero_streak + 1;
      else
        zero_streak := 0;
      end if;
    else
      zero_streak := zero_streak + 1;
    end if;

    candidate_day := candidate_day + 1;
  end loop;

  target_ramp_day := case when zero_streak >= ramp_restart_days
    then 1
    -- The current day is the one evidenced positive-allowance day that can
    -- advance an otherwise unknown projection. Intervening days advanced only
    -- through completed positive-allowance ledgers above.
    else projected_ramp_day + case when p_start_allowance > 0 then 1 else 0 end
  end;
  return least(daily_cap, provider_ceiling, private.sending_ramp_ceiling(
    daily_cap, ramp_start, ramp_increment, target_ramp_day));
end
$function$;

comment on function private.project_sending_day_allowance(uuid,jsonb,date,integer,integer,integer,date) is
  'Conservative allowance for one projected horizon day: min(policy, evidenced ramp and persisted provider cap). A measured zero-send start day counts toward the restart boundary; unknown intervening days earn no ramp progress and permit the worst valid seven-zero-day restart.';


-- Outstanding obligations for one mailbox: one identity per live
-- execution reservation plus one identity per projected step of every released
-- member whose provider add remains unobserved.
--
-- The two sets are mutually exclusive by batch-member outcome. Acceptance
-- atomically replaces all projected add liabilities with physical execution
-- reservations; a confirmed send consumes its one reservation while sent_count
-- becomes the fact. Distinct steps converging on one day remain distinct.
--
create function private.sending_outstanding_obligations(p_sending_inbox_id uuid)
returns table(obligation_key text, planned_day date)
language sql
stable
security definer
set search_path = ''
as $function$
  select 'reservation:' || reservation.sequence_step_execution_id::text,
    reservation.ledger_day
  from app.send_execution_reservations as reservation
  where reservation.sending_inbox_id = p_sending_inbox_id
    and reservation.superseded_at is null
    and reservation.consumed_at is null
    and reservation.released_at is null
  union all
  select 'unobserved:' || batch_member.id::text || ':' || step.id::text,
    planned.ledger_day
  from app.send_release_batch_members as batch_member
  join app.send_release_batches as batch
    on batch.id = batch_member.release_batch_id
  join app.campaign_steps as step
    on step.campaign_version_id = batch.campaign_version_id
  cross join lateral private.plan_sending_execution(
    batch.policy_snapshot_json, batch.ledger_day, step.day_offset, batch.created_at
  ) as planned
  where batch.sending_inbox_id = p_sending_inbox_id
    and batch_member.outcome = 'not_observed';
$function$;

comment on function private.sending_outstanding_obligations(uuid) is
  'One stable identity and earliest planned day for every unresolved physical reservation or projected step of an unobserved add. Representations are mutually exclusive.';

-- A day snapshot includes everything whose earliest day has arrived. Overdue
-- work therefore keeps consuming current/future headroom until its identity is
-- consumed, released or definitely refused.
create function private.sending_day_outstanding(
  p_sending_inbox_id uuid,
  p_ledger_day date
)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.count(*)::integer
  from private.sending_outstanding_obligations(p_sending_inbox_id) as obligation
  where obligation.planned_day <= p_ledger_day;
$function$;

comment on function private.sending_day_outstanding(uuid, date) is
  'Count of distinct unresolved physical obligations due on or before the named day. An overdue identity carries forward but appears only once in this snapshot.';

-- The maximum number of identical new enrollments that fits every day in the
-- complete pinned sequence horizon. Multiple steps shifted onto one weekday
-- consume multiple units per member on that day.
create function private.sending_horizon_admission_capacity(
  p_sending_inbox_id uuid,
  p_campaign_version_id uuid,
  p_policy_snapshot jsonb,
  p_start_day date,
  p_start_ramp_day integer,
  p_start_allowance integer,
  p_start_sent integer
)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  horizon record;
  candidate_day date;
  max_horizon_day date;
  day_allowance integer;
  day_sent integer;
  existing_due integer;
  prospective_due integer;
  result_capacity integer := 2147483647;
  saw_step boolean := false;
begin
  if p_sending_inbox_id is null or p_campaign_version_id is null
    or p_start_sent is null or p_start_sent < 0 then
    raise exception using errcode = '22023', message = 'Horizon capacity input is invalid.';
  end if;

  select pg_catalog.max(planned.ledger_day) into max_horizon_day
  from app.campaign_steps as step
  cross join lateral private.plan_sending_execution(
    p_policy_snapshot, p_start_day, step.day_offset, '-infinity'::timestamptz
  ) as planned
  where step.campaign_version_id = p_campaign_version_id;
  if max_horizon_day is null then
    raise exception using errcode = '23514', message = 'Campaign sequence has no steps.';
  end if;

  candidate_day := p_start_day;
  while candidate_day <= max_horizon_day loop
    select bounds.* into horizon
    from private.sending_day_window(
      candidate_day,
      p_policy_snapshot -> 'dayPolicy' ->> 'timeZone',
      (p_policy_snapshot -> 'dayPolicy' ->> 'windowStartMinute')::integer,
      (p_policy_snapshot -> 'dayPolicy' ->> 'windowEndMinute')::integer,
      array(select value::text::smallint
        from pg_catalog.jsonb_array_elements(p_policy_snapshot -> 'dayPolicy' -> 'weekdays')
        order by value::text::smallint)
    ) as bounds;
    if horizon.window_start_at is not null then
      saw_step := true;
      day_allowance := private.project_sending_day_allowance(
        p_sending_inbox_id, p_policy_snapshot, p_start_day, p_start_ramp_day,
        p_start_allowance, p_start_sent, candidate_day);
      if candidate_day = p_start_day then
        day_sent := p_start_sent;
      else
        select coalesce(ledger.sent_count, 0) into day_sent
        from app.mailbox_send_ledger as ledger
        where ledger.sending_inbox_id = p_sending_inbox_id
          and ledger.policy_day = candidate_day;
        day_sent := coalesce(day_sent, 0);
      end if;

      select pg_catalog.count(*)::integer into existing_due
      from private.sending_outstanding_obligations(p_sending_inbox_id) as obligation
      where obligation.planned_day <= candidate_day;
      select pg_catalog.count(*)::integer into prospective_due
      from app.campaign_steps as step
      cross join lateral private.plan_sending_execution(
        p_policy_snapshot, p_start_day, step.day_offset, '-infinity'::timestamptz
      ) as planned
      where step.campaign_version_id = p_campaign_version_id
        and planned.ledger_day <= candidate_day;

      if prospective_due > 0 then
        result_capacity := least(result_capacity, greatest(0,
          day_allowance - day_sent - existing_due) / prospective_due);
      elsif day_allowance - day_sent - existing_due < 0 then
        result_capacity := 0;
      end if;
    end if;
    candidate_day := candidate_day + 1;
  end loop;

  if not saw_step then
    raise exception using errcode = '23514', message = 'Campaign sequence has no open horizon.';
  end if;
  return result_capacity;
end
$function$;

/*
  Every horizon day takes one snapshot of stable obligation identities due on
  or before that day. This carries unresolved work forward without summing day
  snapshots (which would multiply one physical identity across the horizon),
  and unused earlier capacity is never banked for future work.
*/

comment on function private.sending_horizon_admission_capacity(
  uuid,uuid,jsonb,date,integer,integer,integer
) is
  'Maximum whole-member admission that fits every adjusted day in the pinned sequence horizon after measured sends and every existing physical obligation.';

-- The only release-intent writer.
--
-- Acquires the §1.5 lock ranks in order, rechecks every authoritative gate
-- against the locked rows, computes conservative remaining capacity from the
-- union of measured sends and outstanding obligations, and writes the batch, its
-- frozen members, their pending enrollments, the mailbox address ownership, the
-- membership transitions, the send-phase safety checks and the day's debit
-- atomically. It contacts no provider and appends no outbox row.
--
-- Worker-only. Release is not a Member action: there is no actor pair here
-- because the release worker, not a person, decides when a slot opens.
create function private.release_members(
  p_sending_inbox_id uuid,
  p_provider_campaign_id uuid,
  p_candidate_member_ids uuid[],
  p_run_id uuid,
  p_slot_key text,
  p_correlation_id uuid
)
returns table(
  outcome text,
  batch_id uuid,
  released_count integer,
  excluded_json jsonb,
  ledger_day date
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  provider_row app.provider_campaigns%rowtype;
  campaign_row app.campaigns%rowtype;
  role_row app.roles%rowtype;
  company_row app.companies%rowtype;
  brain_row app.role_brains%rowtype;
  inbox_row app.sending_inboxes%rowtype;
  ledger_row app.mailbox_send_ledger%rowtype;
  replay app.send_release_batches%rowtype;
  authorizing app.provider_campaign_transitions%rowtype;
  requested_ids uuid[];
  unknown_ids uuid[];
  people_ids uuid[];
  request_hash_value text;
  exclusions jsonb := '[]'::jsonb;
  decisions jsonb := '[]'::jsonb;
  eligible_ids uuid[] := array[]::uuid[];
  admitted_ids uuid[] := array[]::uuid[];
  candidate record;
  subject record;
  decision jsonb;
  suppression_id_value uuid;
  reason_value text;
  normalized_value text;
  owner_row app.sending_address_ownership%rowtype;
  -- Address to Person for the members already admitted by this loop. The stored
  -- ownership table cannot answer this: none of these rows is written yet, so
  -- two people carrying one address in a single request would both read the
  -- table as unowned and both be released onto the same mailbox.
  seen_addresses jsonb := '{}'::jsonb;
  batch_id_value uuid;
  enrollment_id_value uuid;
  capacity integer;
  outstanding integer;
  serialization_row app.provider_campaign_serializations%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
  authorization_now timestamptz;
  exclusions_document jsonb;
begin
  if p_sending_inbox_id is null
    or p_provider_campaign_id is null
    or p_run_id is null
    or p_correlation_id is null
    or nullif(pg_catalog.btrim(coalesce(p_slot_key, '')), '') is null
    or pg_catalog.length(p_slot_key) > 64
    or p_candidate_member_ids is null
    or pg_catalog.array_ndims(p_candidate_member_ids) <> 1
    or pg_catalog.cardinality(p_candidate_member_ids) not between 1 and 500
    or pg_catalog.array_position(p_candidate_member_ids, null) is not null
    or (select pg_catalog.count(distinct id) from pg_catalog.unnest(p_candidate_member_ids) as ids(id))
      <> pg_catalog.cardinality(p_candidate_member_ids)
  then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;

  requested_ids := array(
    select id from pg_catalog.unnest(p_candidate_member_ids) as ids(id) order by id
  );
  request_hash_value := private.send_release_request_hash(requested_ids);

  -- Discovery is identity-only; every predicate below is re-read after the
  -- complete lock set is held.
  select provider_campaign.* into provider_row
  from app.provider_campaigns as provider_campaign
  where provider_campaign.id = p_provider_campaign_id;

  if provider_row.id is null or provider_row.sending_inbox_id <> p_sending_inbox_id then
    return query select 'not_found'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;

  -- §1.5 rank order, strongest needed mode first within each rank.
  -- The same Company NO KEY UPDATE guard used by apply_company_suppression is
  -- the serialization point for a new Company suppression key. It is acquired
  -- before Role/campaign and global Person descendants per §1.5.
  select company.* into company_row from app.companies as company
    where company.id = provider_row.company_id for no key update;
  select role.* into role_row from app.roles as role
    where role.id = provider_row.role_id for share;
  select brain.* into brain_row from app.role_brains as brain
    where brain.role_id = provider_row.role_id for share;
  select campaign.* into campaign_row from app.campaigns as campaign
    where campaign.id = provider_row.campaign_id for no key update;
  select provider_campaign.* into provider_row from app.provider_campaigns as provider_campaign
    where provider_campaign.id = p_provider_campaign_id for no key update;

  if role_row.company_id is distinct from company_row.id
    or campaign_row.role_id is distinct from role_row.id
    or provider_row.sending_inbox_id <> p_sending_inbox_id then
    raise exception using errcode = '40001', message = 'release root identity changed';
  end if;

  -- Replay is answered from the frozen batch alone. The members it names have
  -- left the queue by now, so re-deriving anything here would report a different
  -- release than the one that happened.
  select batch.* into replay from app.send_release_batches as batch
  where batch.sending_inbox_id = p_sending_inbox_id
    and batch.run_id = p_run_id
    and batch.slot_key = p_slot_key;

  if replay.id is not null then
    if replay.request_hash is distinct from request_hash_value then
      return query select 'request_conflict'::text, null::uuid, null::integer, null::jsonb, null::date;
    else
      return query select 'replayed'::text, replay.id, replay.frozen_member_count,
        replay.excluded_json, replay.ledger_day;
    end if;
    return;
  end if;

  if role_row.id is null or role_row.status = 'archived'::app.role_status
    or company_row.status is distinct from 'active'::app.company_status then
    return query select 'role_not_found'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;
  if campaign_row.status is distinct from 'launched'::app.campaign_status then
    return query select 'campaign_not_live'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;
  if brain_row.current_version_id is null or brain_row.latest_approved_version_id is null
    or brain_row.latest_approved_version_id <> brain_row.current_version_id then
    return query select 'role_brain_not_approved'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;
  if campaign_row.current_version_id is null or campaign_row.client_reviewed_version_id is null
    or campaign_row.client_reviewed_version_id <> campaign_row.current_version_id then
    return query select 'client_review_required'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;

  -- Mailbox rank. A halted or non-ready mailbox is never released to
  -- (V1-OUT-90); the halt is Provena's stored state, not a provider fact.
  select inbox.* into inbox_row from app.sending_inboxes as inbox
    where inbox.id = p_sending_inbox_id for no key update;
  if inbox_row.id is null or inbox_row.company_id is distinct from company_row.id
    or inbox_row.retired_at is not null
    or inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status
    or inbox_row.halted_at is not null then
    return query select 'mailbox_not_releasable'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;

  -- Exact current-day authorization. Every operand is required; an absent one is
  -- never read as satisfied.
  if provider_row.retired_at is not null
    or provider_row.launch_state <> 'live'
    or provider_row.observed_state is distinct from 'active'
    or provider_row.authorization_state <> 'confirmed'
    or provider_row.authorized_ledger_day is null
    or provider_row.authorized_transition_id is null then
    return query select 'day_not_authorized'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;

  select transition.* into authorizing from app.provider_campaign_transitions as transition
  where transition.id = provider_row.authorized_transition_id;
  -- The authorization must belong to the generation currently in force. A
  -- control change bumps desired_generation, and the day it authorized dies with
  -- it; releasing under a superseded authorization is exactly the stale-control
  -- case the day protocol exists to prevent.
  if authorizing.id is null or authorizing.kind <> 'authorize_day'
    or authorizing.desired_generation <> provider_row.desired_generation then
    return query select 'day_not_authorized'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;

  -- Mailbox ledger rank.
  select ledger.* into ledger_row from app.mailbox_send_ledger as ledger
  where ledger.sending_inbox_id = p_sending_inbox_id
    and ledger.policy_day = provider_row.authorized_ledger_day
  for no key update;

  if ledger_row.id is null or ledger_row.company_id is distinct from company_row.id then
    return query select 'day_not_authorized'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;
  if ledger_row.window_start_at is null or ledger_row.window_end_at is null
    or provider_row.confirmed_window_start_at is distinct from ledger_row.window_start_at
    or provider_row.confirmed_window_end_at is distinct from ledger_row.window_end_at
    or provider_row.confirmed_daily_limit is distinct from ledger_row.total_allowance then
    return query select 'day_not_authorized'::text, null::uuid, null::integer, null::jsonb, null::date;
    return;
  end if;
  -- The current day is established by standing inside its stored window, not by
  -- arithmetic on a timezone. At expiry the authorization expires with it.
  -- A transaction may have waited behind the release locks. Decide against the
  -- wall clock at this exact gate, not its potentially stale start timestamp.
  authorization_now := pg_catalog.clock_timestamp();
  if authorization_now < ledger_row.window_start_at
    or authorization_now >= ledger_row.window_end_at then
    return query select 'outside_window'::text, null::uuid, null::integer, null::jsonb, ledger_row.policy_day;
    return;
  end if;
  -- An unmeasured day is not a zero day. Releasing into one would spend an
  -- allowance nobody can prove is unspent.
  if ledger_row.sent_count is null or ledger_row.over_allowance is not false then
    return query select 'day_evidence_incomplete'::text, null::uuid, null::integer, null::jsonb,
      ledger_row.policy_day;
    return;
  end if;

  if provider_row.serialized_version_id is null
    or provider_row.serialized_version_id <> campaign_row.current_version_id then
    return query select 'copy_not_serialized'::text, null::uuid, null::integer, null::jsonb,
      ledger_row.policy_day;
    return;
  end if;
  -- The single-column key on the batch proves only that the serialization row
  -- exists. Its ownership is checked here.
  select serialization.* into serialization_row
  from app.provider_campaign_serializations as serialization
  where serialization.provider_campaign_id = provider_row.id
    and serialization.source_version_id = provider_row.serialized_version_id
  order by serialization.requested_at desc, serialization.id
  limit 1;
  if serialization_row.id is null
    or serialization_row.acknowledged_at is null
    or serialization_row.desired_generation <> provider_row.desired_generation then
    return query select 'copy_not_serialized'::text, null::uuid, null::integer, null::jsonb,
      ledger_row.policy_day;
    return;
  end if;

  -- Conservative remaining capacity: the allowance less the union of measured
  -- sends and distinct outstanding obligations, clamped at zero. The union is
  -- the shared helper, so the figure admission enforces is the same figure the
  -- opening read reports.
  outstanding := private.sending_day_outstanding(p_sending_inbox_id, ledger_row.policy_day);
  capacity := greatest(0, ledger_row.total_allowance - ledger_row.sent_count - outstanding);
  if capacity = 0 then
    return query select 'no_capacity'::text, null::uuid, null::integer, null::jsonb, ledger_row.policy_day;
    return;
  end if;

  -- Requested IDs are an explicit boundary, not a best-effort filter. A mixed
  -- target/foreign/missing array must not silently shrink before the safety
  -- decision; identify every unusable ID with one non-disclosing reason.
  unknown_ids := array(
    select requested.id
    from pg_catalog.unnest(requested_ids) as requested(id)
    left join app.campaign_memberships as membership
      on membership.id = requested.id and membership.campaign_id = campaign_row.id
    where membership.id is null
    order by requested.id
  );
  if pg_catalog.cardinality(unknown_ids) > 0 then
    exclusions_document := pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'excluded', (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'membershipId', requested.id, 'reason', 'membership_not_found') order by requested.id)
        from pg_catalog.unnest(unknown_ids) as requested(id)
      )
    );
    return query select 'invalid_request'::text, null::uuid, null::integer,
      exclusions_document, ledger_row.policy_day;
    return;
  end if;

  -- Global Person guard, then the safety subjects. Both ranks are acquired for
  -- every requested member before any predicate is re-read.
  people_ids := array(
    select distinct membership.person_id from app.campaign_memberships as membership
    where membership.id = any(requested_ids) and membership.campaign_id = campaign_row.id
    order by membership.person_id
  );
  perform 1 from app.people as person where person.id = any(people_ids)
    order by person.id for no key update;

  -- A failed safety helper rolls back its own subject insertion and refuses the
  -- release closed. Durable writes below are outside this savepoint on purpose.
  begin
    for subject in
      select 'person'::text as kind, person_id::text as key
        from pg_catalog.unnest(people_ids) as people(person_id)
      union
      select identifier.kind, identifier.normalized_value
        from pg_catalog.unnest(people_ids) as people(person_id)
        cross join lateral private.person_contact_identifiers(person_id) as identifier
      order by kind, key
    loop
      insert into app.contact_safety_subjects(company_id, subject_kind, subject_key)
      values(company_row.id, subject.kind, subject.key)
      on conflict(company_id, subject_kind, subject_key) do nothing;
      perform 1 from app.contact_safety_subjects as safety
      where safety.company_id = company_row.id
        and safety.subject_kind = subject.kind
        and safety.subject_key = subject.key
      for update;
    end loop;

    perform 1 from app.campaign_memberships as membership
      where membership.id = any(requested_ids) order by membership.id for no key update;

    for candidate in
      select membership.*, contact.classification as contact_classification,
        contact.verification_status as contact_verification,
        contact.invalidated_at as contact_invalidated_at,
        contact.person_id as contact_person_id,
        contact.value::text as contact_value,
        private.normalize_sending_recipient_first_name(person.first_name) as person_first_name,
        person.last_name as person_last_name
      from app.campaign_memberships as membership
      join app.people as person on person.id = membership.person_id
      left join app.contact_methods as contact
        on contact.id = membership.selected_contact_method_id
      where membership.id = any(requested_ids) and membership.campaign_id = campaign_row.id
      order by membership.published_at, membership.created_at, membership.id
    loop
      suppression_id_value := private.find_person_suppression(company_row.id, candidate.person_id);
      normalized_value := private.normalize_email(candidate.contact_value);
      owner_row := null;
      if normalized_value is not null then
        select ownership.* into owner_row from app.sending_address_ownership as ownership
        where ownership.sending_inbox_id = p_sending_inbox_id
          and ownership.normalized_email = normalized_value;
      end if;

      reason_value := case
        when suppression_id_value is not null then 'suppressed'
        when candidate.status <> 'email_eligible'::app.campaign_member_status then 'not_queued'
        when candidate.person_first_name is null then 'first_name_unusable'
        when candidate.selected_contact_method_id is null
          or candidate.contact_person_id is distinct from candidate.person_id
          or candidate.contact_classification <> 'personal'
          or candidate.contact_verification <> 'verified'::app.contact_verification
          or candidate.contact_invalidated_at is not null
          or normalized_value is null then 'contact_ineligible'
        -- I11. Ownership is the exact historical enrollment/provider identity,
        -- not merely Person/address equality. A new enrollment cannot reuse it
        -- without the separate identity-resolution path that M10 does not own.
        when owner_row.id is not null then 'address_conflict'
        -- The same collision inside one request, which the table cannot yet see.
        when normalized_value is not null
          and seen_addresses ? normalized_value
          then 'address_conflict'
        else null end;

      if reason_value is null then
        eligible_ids := pg_catalog.array_append(eligible_ids, candidate.id);
        seen_addresses := seen_addresses
          || pg_catalog.jsonb_build_object(normalized_value, true);
      else
        exclusions := exclusions || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'membershipId', candidate.id, 'reason', reason_value));
      end if;

      decisions := decisions || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'membershipId', candidate.id,
        'candidacyId', candidate.candidacy_id,
        'personId', candidate.person_id,
        'suppressionId', suppression_id_value,
        'reason', reason_value,
        'normalizedEmail', normalized_value,
        'contactMethodId', candidate.selected_contact_method_id,
        'firstName', candidate.person_first_name,
        'lastName', candidate.person_last_name,
        'hashes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', identifier.kind,
          'sha256', pg_catalog.encode(extensions.digest(identifier.normalized_value, 'sha256'), 'hex'))
          order by identifier.kind, identifier.normalized_value)
          from private.person_contact_identifiers(candidate.person_id) as identifier), '[]'::jsonb)));
    end loop;
  exception
    when serialization_failure or deadlock_detected then raise;
    when others then
      -- V1-SRC-20 fails closed: the check could not run, so nothing is released
      -- and every requested member is named as unchecked rather than allowed.
      update app.campaign_memberships as membership
      set status = 'blocked'::app.campaign_member_status,
        blocked_reason = 'send_check_unavailable'
      where membership.id = any(requested_ids)
        and membership.campaign_id = campaign_row.id
        and membership.status = 'email_eligible'::app.campaign_member_status;
      return query select 'send_check_unavailable'::text, null::uuid, null::integer, null::jsonb,
        ledger_row.policy_day;
      return;
  end;

  -- Prove the provider-bound cohort fits every adjusted day before creating a
  -- batch. The tightest day wins; when two sequence steps converge on one day,
  -- each prospective member consumes two units there.
  capacity := least(capacity, private.sending_horizon_admission_capacity(
    p_sending_inbox_id, campaign_row.current_version_id,
    ledger_row.policy_snapshot_json, ledger_row.policy_day,
    ledger_row.ramp_day, ledger_row.total_allowance, ledger_row.sent_count));

  -- Oldest publication first, up to the day's remaining room. The remainder is
  -- deferred, not excluded: it stays queued for the next slot.
  admitted_ids := array(
    select membership.id from app.campaign_memberships as membership
    where membership.id = any(eligible_ids)
      order by membership.published_at, membership.created_at, membership.id
    limit capacity
  );
  for candidate in
    select membership.id from app.campaign_memberships as membership
    where membership.id = any(eligible_ids)
      and not (membership.id = any(admitted_ids))
    order by membership.published_at, membership.created_at, membership.id
  loop
    exclusions := exclusions || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'membershipId', candidate.id, 'reason', 'deferred_no_capacity'));
  end loop;

  exclusions_document := pg_catalog.jsonb_build_object('schemaVersion', 1, 'excluded', exclusions);

  -- A suppression found at send time blocks the member by name (V1-SRC-20).
  update app.campaign_memberships as membership
  set status = 'blocked'::app.campaign_member_status, blocked_reason = 'send_check_blocked'
  where membership.campaign_id = campaign_row.id
    and membership.id in (
      select (decision_row.value ->> 'membershipId')::uuid
      from pg_catalog.jsonb_array_elements(decisions) as decision_row
      where decision_row.value ->> 'reason' = 'suppressed'
    );

  if pg_catalog.cardinality(admitted_ids) > 0 then
    batch_id_value := pg_catalog.gen_random_uuid();
    insert into app.send_release_batches(
      id, company_id, role_id, campaign_id, campaign_version_id, provider_campaign_id,
      sending_inbox_id, ledger_day, run_id, slot_key, request_hash, serialization_id,
      desired_generation,
      sender_inputs_json, policy_snapshot_json, frozen_member_count, excluded_json, state,
      correlation_id)
    values(
      batch_id_value, company_row.id, role_row.id, campaign_row.id,
      campaign_row.current_version_id, provider_row.id, p_sending_inbox_id,
      ledger_row.policy_day, p_run_id, p_slot_key, request_hash_value, serialization_row.id,
      provider_row.desired_generation,
      pg_catalog.jsonb_build_object(
        'sendingInboxId', p_sending_inbox_id,
        'firstName', inbox_row.first_name,
        'lastName', inbox_row.last_name,
        'title', inbox_row.title),
      ledger_row.policy_snapshot_json,
      pg_catalog.cardinality(admitted_ids), exclusions_document, 'prepared', p_correlation_id);

    for decision in
      select decision_row.value from pg_catalog.jsonb_array_elements(decisions) as decision_row
      where (decision_row.value ->> 'membershipId')::uuid = any(admitted_ids)
      order by decision_row.value ->> 'membershipId'
    loop
      enrollment_id_value := pg_catalog.gen_random_uuid();
      insert into app.sequence_enrollments(
        id, campaign_membership_id, campaign_version_id, candidacy_id, person_id, channel,
        contact_method_id, status, provider_connection_id, idempotency_key,
        company_id, sending_inbox_id, release_batch_id, released_at)
      values(
        enrollment_id_value, (decision ->> 'membershipId')::uuid, campaign_row.current_version_id,
        (decision ->> 'candidacyId')::uuid, (decision ->> 'personId')::uuid, 'email',
        (decision ->> 'contactMethodId')::uuid, 'pending'::app.sequence_status,
        provider_row.provider_connection_id,
        'release:' || batch_id_value::text || ':' || (decision ->> 'membershipId'),
        company_row.id, p_sending_inbox_id, batch_id_value, now_value);

      insert into app.send_release_batch_members(
        release_batch_id, sending_inbox_id, sequence_enrollment_id, campaign_membership_id,
        candidacy_id, person_id, contact_method_id, normalized_email,
        frozen_first_name, frozen_last_name, outcome)
      values(
        batch_id_value, p_sending_inbox_id, enrollment_id_value,
        (decision ->> 'membershipId')::uuid, (decision ->> 'candidacyId')::uuid,
        (decision ->> 'personId')::uuid, (decision ->> 'contactMethodId')::uuid,
        decision ->> 'normalizedEmail',
        decision ->> 'firstName', decision ->> 'lastName',
        'not_observed');

      -- I11. The claim is durable from release, not from acceptance: an add that
      -- is in flight already owns the address, or a crash would let a second
      -- person be released onto it.
      insert into app.sending_address_ownership(
        sending_inbox_id, company_id, normalized_email, person_id,
        provider_campaign_id, sequence_enrollment_id)
      values(
        p_sending_inbox_id, company_row.id, decision ->> 'normalizedEmail',
        (decision ->> 'personId')::uuid, provider_row.id, enrollment_id_value)
      on conflict (sending_inbox_id, normalized_email) do nothing;

      -- Re-read the exact historical identity. `do nothing` is safe only when
      -- this transaction inserted the same Person, provider campaign and new
      -- enrollment; every pre-existing or concurrent owner requires the
      -- separate identity-resolution path and fails this release closed.
      select ownership.* into owner_row from app.sending_address_ownership as ownership
      where ownership.sending_inbox_id = p_sending_inbox_id
        and ownership.normalized_email = decision ->> 'normalizedEmail';
      if owner_row.person_id is distinct from (decision ->> 'personId')::uuid
        or owner_row.provider_campaign_id is distinct from provider_row.id
        or owner_row.sequence_enrollment_id is distinct from enrollment_id_value then
        raise exception using errcode = '23505',
          message = 'mailbox address is owned by another enrollment';
      end if;
    end loop;

    update app.campaign_memberships as membership
    set status = 'enrolled'::app.campaign_member_status
    where membership.id = any(admitted_ids) and membership.campaign_id = campaign_row.id;

    -- The debit. released_count is a projection of distinct frozen members, not
    -- a counter a replay could increment twice: a replay never reaches here.
    update app.mailbox_send_ledger as ledger
    set released_count = coalesce(ledger.released_count, 0) + pg_catalog.cardinality(admitted_ids),
      last_released_at = now_value,
      last_run_at = now_value,
      updated_at = now_value
    where ledger.id = ledger_row.id;
  else
    update app.mailbox_send_ledger as ledger
    set last_run_at = now_value, updated_at = now_value
    where ledger.id = ledger_row.id;
  end if;

  -- One send-phase safety row per checked member, whatever the outcome.
  for decision in select decision_row.value
    from pg_catalog.jsonb_array_elements(decisions) as decision_row
  loop
    insert into app.contact_safety_checks(company_id, person_id, candidacy_id, role_id,
      phase, matched_suppression_id, outcome, checked_identifier_hashes_json,
      checked_at, correlation_id)
    values(company_row.id, (decision ->> 'personId')::uuid, (decision ->> 'candidacyId')::uuid,
      role_row.id, 'send', (decision ->> 'suppressionId')::uuid,
      case when decision ->> 'suppressionId' is null then 'allowed' else 'blocked' end,
      decision -> 'hashes', now_value, p_correlation_id);
  end loop;

  -- An address conflict is an operator decision, never a silent skip.
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(exclusions) as excluded_row
    where excluded_row.value ->> 'reason' = 'address_conflict'
  ) then
    perform private.raise_operator_task(
      'sending_attention',
      'release_address_conflict:' || p_sending_inbox_id::text || ':' || ledger_row.policy_day::text,
      'sending_inbox', p_sending_inbox_id, 'address_ownership_conflict');
  end if;

  insert into app.audit_events(action, resource_type, resource_id, actor_kind,
    correlation_id, after_json, occurred_at)
  values(
    case when batch_id_value is null then 'sending.release_refused' else 'sending.members_released' end,
    'campaign', campaign_row.id, 'system'::app.actor_kind, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'batchId', batch_id_value,
      'sendingInboxId', p_sending_inbox_id,
      'ledgerDay', ledger_row.policy_day,
      'releasedCount', pg_catalog.cardinality(admitted_ids),
      'capacity', capacity,
      'excluded', exclusions_document),
    now_value);

  return query select
    case when batch_id_value is null then 'nothing_released' else 'released' end,
    batch_id_value, pg_catalog.cardinality(admitted_ids), exclusions_document,
    ledger_row.policy_day;
end
$function$;

comment on function private.release_members(uuid, uuid, uuid[], uuid, text, uuid) is
  'The only release-intent writer. Rechecks approval, review, lifecycle, normalized Company suppression, a same-Person personal verified noninvalid address and exact current-day window authorization under the §1.5 lock order, then freezes the batch, its members, their enrollments, the mailbox address ownership and the day''s debit atomically. Contacts no provider and appends no outbox row.';

revoke all privileges on function
  private.release_members(uuid, uuid, uuid[], uuid, text, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function
  private.release_members(uuid, uuid, uuid[], uuid, text, uuid)
to provena_worker;

revoke all privileges on function private.send_release_request_hash(uuid[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.send_release_request_hash(uuid[]) to provena_worker;

revoke all privileges on function private.normalize_sending_recipient_first_name(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.plan_sending_execution(jsonb, date, integer, timestamptz)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.project_sending_day_allowance(
  uuid,jsonb,date,integer,integer,integer,date
) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.sending_outstanding_obligations(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.sending_horizon_admission_capacity(
  uuid,uuid,jsonb,date,integer,integer,integer
) from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function private.guard_campaign_launch_has_provider_campaign()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- Settlement
-- ---------------------------------------------------------------------------

-- Turns per-item provider evidence into facts. Every input is evidence about one
-- frozen member; nothing here re-picks members, and an item this function has
-- never heard of is `not_found` rather than an error that loses the rest.
--
-- `p_items` is an array of objects carrying `sequenceEnrollmentId`, and for an
-- acceptance `providerLeadId` plus the identity the provider reported back:
-- `connectionId`, `providerCampaignId`, `sendingInboxId` and `normalizedEmail`.
-- A refusal carries `refusalCode`. Aggregate counts are deliberately not an
-- input: a bulk count can identify no member.
create function private.settle_pending_enrollments(
  p_release_batch_id uuid,
  p_evidence_kind text,
  p_listing_complete boolean,
  p_items jsonb,
  p_correlation_id uuid
)
returns table(sequence_enrollment_id uuid, outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  batch_row app.send_release_batches%rowtype;
  member_row app.send_release_batch_members%rowtype;
  mapping_row app.provider_object_mappings%rowtype;
  item jsonb;
  claimed_outcome text;
  item_enrollment_id uuid;
  transition_outcome text;
  step_row record;
  planned_row record;
  execution_id_value uuid;
  unsettled integer;
  refused integer;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_release_batch_id is null
    or p_evidence_kind is null
    or p_evidence_kind not in ('per_item_response', 'complete_listing')
    or p_listing_complete is null
    or p_items is null
    or pg_catalog.jsonb_typeof(p_items) <> 'array'
    or p_correlation_id is null then
    raise exception using errcode = '22023', message = 'Settlement input is invalid.';
  end if;

  select batch.* into batch_row from app.send_release_batches as batch
  where batch.id = p_release_batch_id for no key update;
  if batch_row.id is null then
    return;
  end if;

  -- Failed is a terminal batch state. Provider evidence arriving afterward
  -- cannot revive its members, create execution obligations or advance a
  -- candidacy. A future compensation command owns any explicit recovery.
  if batch_row.state = 'failed' then
    for item in select value from pg_catalog.jsonb_array_elements(p_items)
    loop
      item_enrollment_id := (item ->> 'sequenceEnrollmentId')::uuid;
      return query select item_enrollment_id, 'already_settled'::text;
    end loop;
    return;
  end if;

  for item in select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    item_enrollment_id := (item ->> 'sequenceEnrollmentId')::uuid;
    claimed_outcome := item ->> 'outcome';

    select batch_member.* into member_row from app.send_release_batch_members as batch_member
    where batch_member.release_batch_id = p_release_batch_id
      and batch_member.sequence_enrollment_id = item_enrollment_id
    for update;

    if member_row.id is null then
      return query select item_enrollment_id, 'not_found'::text;
      continue;
    end if;
    if member_row.outcome <> 'not_observed' then
      return query select item_enrollment_id, 'already_settled'::text;
      continue;
    end if;

    -- Absence from a listing is never a refusal, however complete the listing.
    -- Only documented per-item response evidence can refuse an input.
    if claimed_outcome = 'definitely_refused' and p_evidence_kind <> 'per_item_response' then
      return query select item_enrollment_id, 'pending_evidence'::text;
      continue;
    end if;

    if claimed_outcome = 'accepted' then
      -- Accepted identity must agree on every axis. A provider row that agrees
      -- on the address but not on the mailbox is a different lead.
      if (item ->> 'providerLeadId') is null
        or nullif(pg_catalog.btrim(item ->> 'providerLeadId'), '') is null
        or (item ->> 'connectionId')::uuid is distinct from
          (select provider_campaign.provider_connection_id from app.provider_campaigns as provider_campaign
            where provider_campaign.id = batch_row.provider_campaign_id)
        or (item ->> 'providerCampaignId')::uuid is distinct from batch_row.provider_campaign_id
        or (item ->> 'sendingInboxId')::uuid is distinct from batch_row.sending_inbox_id
        or (item ->> 'normalizedEmail') is distinct from member_row.normalized_email then
        return query select item_enrollment_id, 'pending_evidence'::text;
        continue;
      end if;

      -- Persist the provider lead identity before projecting acceptance. A
      -- conflicting external or internal mapping is ambiguous evidence, never a
      -- reason to adopt another enrollment's lead.
      insert into app.provider_object_mappings(
        provider_connection_id, object_type, internal_type, internal_id,
        external_id, external_parent_id, metadata_json, first_seen_at, last_synced_at)
      select provider_campaign.provider_connection_id, 'lead', 'sequence_enrollment',
        item_enrollment_id, item ->> 'providerLeadId', campaign_mapping.external_id,
        pg_catalog.jsonb_build_object('providerCampaignId', batch_row.provider_campaign_id),
        now_value, now_value
      from app.provider_campaigns as provider_campaign
      join app.provider_object_mappings as campaign_mapping
        on campaign_mapping.id = provider_campaign.provider_mapping_id
      where provider_campaign.id = batch_row.provider_campaign_id
      on conflict do nothing;

      select mapping.* into mapping_row
      from app.provider_object_mappings as mapping
      where mapping.provider_connection_id = (item ->> 'connectionId')::uuid
        and mapping.object_type = 'lead'
        and mapping.internal_type = 'sequence_enrollment'
        and mapping.internal_id = item_enrollment_id
        and mapping.external_id = item ->> 'providerLeadId'
      for update;
      if mapping_row.id is null then
        return query select item_enrollment_id, 'pending_evidence'::text;
        continue;
      end if;

      update app.send_release_batch_members as batch_member
      set outcome = 'accepted', evidence_kind = p_evidence_kind,
        provider_lead_id = item ->> 'providerLeadId', settled_at = now_value
      where batch_member.id = member_row.id;

      update app.sequence_enrollments as enrollment
      set status = 'active'::app.sequence_status,
        provider_lead_id = item ->> 'providerLeadId',
        provider_mapping_id = mapping_row.id,
        enrolled_at = coalesce(enrollment.enrolled_at, now_value),
        last_reconciled_at = now_value
      where enrollment.id = item_enrollment_id;

      update app.sending_address_ownership as ownership
      set provider_lead_id = item ->> 'providerLeadId'
      where ownership.sequence_enrollment_id = item_enrollment_id
        and ownership.provider_lead_id is null;

      -- Freeze and reserve the complete execution horizon against the batch's
      -- pinned policy and version. Future ledger rows are measurements, not a
      -- prerequisite for recording the obligation that they must later count.
      for step_row in
        select step.id, step.day_offset
        from app.campaign_steps as step
        where step.campaign_version_id = batch_row.campaign_version_id
        order by step.position
      loop
        execution_id_value := pg_catalog.gen_random_uuid();
        select planned.* into planned_row
        from private.plan_sending_execution(
          batch_row.policy_snapshot_json, batch_row.ledger_day,
          step_row.day_offset, pg_catalog.clock_timestamp()
        ) as planned;
        insert into app.sequence_step_executions(
          id, sequence_enrollment_id, campaign_version_id, provider_connection_id,
          channel, candidacy_id, campaign_step_id, status, scheduled_for,
          attempt_number)
        values(
          execution_id_value, item_enrollment_id, batch_row.campaign_version_id,
          (item ->> 'connectionId')::uuid, 'email', member_row.candidacy_id,
          step_row.id, 'scheduled', planned_row.planned_send_at, 1);

        insert into app.send_execution_reservations(
          sequence_step_execution_id, sequence_enrollment_id, company_id,
          sending_inbox_id, ledger_day, planned_send_at)
        values(
          execution_id_value, item_enrollment_id, batch_row.company_id,
          batch_row.sending_inbox_id, planned_row.ledger_day,
          planned_row.planned_send_at);
      end loop;

      select transitioned.outcome into transition_outcome from private.transition_candidate(
        member_row.candidacy_id, 'in_sequence'::app.candidate_pipeline_state,
        'system'::app.actor_kind, null, null, null, null,
        'campaign_membership', member_row.campaign_membership_id, null,
        null, now_value, p_correlation_id, null, '{}'::jsonb) as transitioned;
      if transition_outcome not in ('transitioned', 'already_applied') then
        raise exception using errcode = '23514', message = 'release settlement transition refused';
      end if;

      return query select item_enrollment_id, 'accepted'::text;

    elsif claimed_outcome = 'definitely_refused' then
      update app.send_release_batch_members as batch_member
      set outcome = 'definitely_refused', evidence_kind = p_evidence_kind,
        refusal_code = coalesce(nullif(pg_catalog.btrim(coalesce(item ->> 'refusalCode', '')), ''),
          'lead_rejected'),
        settled_at = now_value
      where batch_member.id = member_row.id;

      update app.sequence_enrollments as enrollment
      set status = 'failed'::app.sequence_status, completed_at = now_value,
        last_reconciled_at = now_value
      where enrollment.id = item_enrollment_id;

      update app.campaign_memberships as membership
      set status = 'blocked'::app.campaign_member_status, blocked_reason = 'lead_rejected'
      where membership.id = member_row.campaign_membership_id;

      return query select item_enrollment_id, 'definitely_refused'::text;
    else
      -- Anything else, including an item the caller could not classify, retains
      -- the add liability rather than resolving it.
      return query select item_enrollment_id, 'pending_evidence'::text;
    end if;
  end loop;

  select pg_catalog.count(*)::integer into unsettled
  from app.send_release_batch_members as batch_member
  where batch_member.release_batch_id = p_release_batch_id
    and batch_member.outcome = 'not_observed';
  select pg_catalog.count(*)::integer into refused
  from app.send_release_batch_members as batch_member
  where batch_member.release_batch_id = p_release_batch_id
    and batch_member.outcome = 'definitely_refused';

  -- A batch is settled only when nothing is still unobserved. An incomplete
  -- listing leaves it ambiguous even when every item it did carry was resolved,
  -- because the members it did not mention remain liabilities.
  if unsettled = 0 then
    update app.send_release_batches as batch
    set state = 'settled', settled_at = now_value
    where batch.id = p_release_batch_id and batch.state not in ('settled', 'failed');
  elsif unsettled < batch_row.frozen_member_count then
    update app.send_release_batches as batch
    set state = 'partially_settled'
    where batch.id = p_release_batch_id and batch.state not in ('settled', 'failed');
  elsif p_listing_complete is not true then
    update app.send_release_batches as batch
    set state = 'ambiguous'
    where batch.id = p_release_batch_id and batch.state not in ('settled', 'failed');
  end if;

  return;
end
$function$;

comment on function private.settle_pending_enrollments(uuid, text, boolean, jsonb, uuid) is
  'Per-item settlement of one frozen release batch. A terminal failed batch refuses all later evidence as already_settled and changes nothing. Absence from a listing is not_observed and never a refusal; only per-item response evidence refuses. Accepted identity must agree on connection, provider campaign, mailbox, normalized address and the Provena enrollment. Aggregate counts are not an input because they identify no member.';

revoke all privileges on function
  private.settle_pending_enrollments(uuid, text, boolean, jsonb, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function
  private.settle_pending_enrollments(uuid, text, boolean, jsonb, uuid)
to provena_worker;


-- ---------------------------------------------------------------------------
-- The worker handoff
-- ---------------------------------------------------------------------------

-- Recovery before fresh demand. `send_release_batches_open_idx` exists for this
-- query and nothing else; an index whose only purpose is a query nobody wrote is
-- a promise with no door.
--
-- I13: a batch is discoverable without knowing its mailbox, including one that
-- was never pushed. `prepared` is exactly that case -- durable intent that no
-- provider has heard of -- and it is listed first by age, so the oldest
-- unfinished work is recovered before any new batch is admitted.
create function private.list_unfinished_release_batches(p_limit integer)
returns table(
  release_batch_id uuid,
  sending_inbox_id uuid,
  provider_campaign_id uuid,
  company_id uuid,
  role_id uuid,
  ledger_day date,
  state text,
  frozen_member_count integer,
  unsettled_count integer,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select batch.id, batch.sending_inbox_id, batch.provider_campaign_id, batch.company_id,
    batch.role_id, batch.ledger_day, batch.state, batch.frozen_member_count,
    (select pg_catalog.count(*)::integer from app.send_release_batch_members as batch_member
      where batch_member.release_batch_id = batch.id
        and batch_member.outcome = 'not_observed'),
    batch.created_at
  from app.send_release_batches as batch
  where batch.state in ('prepared', 'running', 'ambiguous', 'partially_settled')
  order by batch.created_at, batch.id
  limit case when p_limit is null or p_limit < 1 then 50
    when p_limit > 500 then 500 else p_limit end;
$function$;

comment on function private.list_unfinished_release_batches(integer) is
  'Every batch that is not settled or failed, oldest first, with the count still carrying an add liability. Recovery reads this before fresh demand; a prepared batch the provider never heard of is included, which is what makes durable intent recoverable.';

-- The frozen payload, exactly as it was decided.
--
-- One row per frozen member, repeating the batch header, because a bulk add is
-- one request over the whole set and the caller needs both halves together.
-- Every value the provider call needs is pinned here rather than re-read: the
-- contact row, the Person's name and the mailbox identity all stay editable, and
-- a batch must be pushed with the inputs it was admitted on.
create function private.load_release_batch_payload(p_release_batch_id uuid)
returns table(
  release_batch_id uuid,
  state text,
  provider_campaign_id uuid,
  provider_campaign_external_id text,
  provider_connection_id uuid,
  desired_generation bigint,
  sending_inbox_id uuid,
  mailbox_email text,
  sender_inputs_json jsonb,
  ledger_day date,
  campaign_version_id uuid,
  correlation_id uuid,
  sequence_enrollment_id uuid,
  campaign_membership_id uuid,
  candidacy_id uuid,
  person_id uuid,
  normalized_email text,
  frozen_first_name text,
  frozen_last_name text,
  outcome text,
  provider_lead_id text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select batch.id, batch.state, batch.provider_campaign_id, mapping.external_id,
    provider_campaign.provider_connection_id, batch.desired_generation,
    batch.sending_inbox_id, inbox.email::text,
    batch.sender_inputs_json, batch.ledger_day, batch.campaign_version_id, batch.correlation_id,
    batch_member.sequence_enrollment_id, batch_member.campaign_membership_id,
    batch_member.candidacy_id, batch_member.person_id, batch_member.normalized_email,
    batch_member.frozen_first_name, batch_member.frozen_last_name,
    batch_member.outcome, batch_member.provider_lead_id
  from app.send_release_batches as batch
  join app.send_release_batch_members as batch_member
    on batch_member.release_batch_id = batch.id
  join app.provider_campaigns as provider_campaign
    on provider_campaign.id = batch.provider_campaign_id
  join app.sending_inboxes as inbox on inbox.id = batch.sending_inbox_id
  left join app.provider_object_mappings as mapping
    on mapping.id = provider_campaign.provider_mapping_id
  where batch.id = p_release_batch_id
  order by batch_member.id;
$function$;

comment on function private.load_release_batch_payload(uuid) is
  'The frozen decision and its members, one row each. Reads only what release pinned, never the live contact, mailbox, campaign version or provider generation, because a batch must be pushed with the inputs it was admitted on. The provider campaign external id is null until the campaign has been created at the provider.';

-- The queue `release_members` consumes.
--
-- Worker-only, and deliberately not the active-Member Publish read: nobody is
-- looking at a screen when a slot opens. Ordering is oldest publication first,
-- matching the order release admits in, so a caller that truncates this list
-- truncates the same tail release would have deferred.
--
-- This chooses candidates; it authorizes nothing. Every gate -- suppression,
-- contact eligibility, day authorization, capacity -- is rechecked inside
-- `release_members` under its locks, because anything read here is stale by the
-- time it is used.
create function private.list_releasable_members(
  p_provider_campaign_id uuid,
  p_limit integer
)
returns table(campaign_membership_id uuid, candidacy_id uuid, published_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $function$
  select membership.id, membership.candidacy_id, membership.published_at
  from app.provider_campaigns as provider_campaign
  join app.campaign_memberships as membership
    on membership.campaign_id = provider_campaign.campaign_id
  join app.people as person on person.id = membership.person_id
  where provider_campaign.id = p_provider_campaign_id
    and provider_campaign.retired_at is null
    and membership.status = 'email_eligible'::app.campaign_member_status
    and private.normalize_sending_recipient_first_name(person.first_name) is not null
    and not exists (
      select 1 from app.sequence_enrollments as enrollment
      where enrollment.campaign_membership_id = membership.id
        and enrollment.channel = 'email'
        and enrollment.status in ('pending', 'active', 'stopping', 'paused')
    )
    order by membership.published_at, membership.created_at, membership.id
  limit case when p_limit is null or p_limit < 1 then 100
    when p_limit > 500 then 500 else p_limit end;
$function$;

comment on function private.list_releasable_members(uuid, integer) is
  'Queued members for one provider campaign, oldest publication first: usable recipient name, email_eligible and no live enrollment. Name filtering precedes the bounded result so unusable rows cannot starve later candidates. Worker-only; release rechecks every gate under its own locks.';

-- The recheck between claiming the lane and the HTTP call.
--
-- `release_members` proves these operands when it admits, and
-- `claim_provider_campaign_control` proves lane order, generation and the effect
-- fence -- but neither stands between the claim and `addLeads`, and that gap is
-- where a suppression, a window expiry or a mailbox halt lands. Without a door
-- here, "verify again before HTTP" is a criterion a test could satisfy by
-- calling nothing.
--
-- Every outcome is a distinct refusal rather than a boolean, and every one of
-- them is a reason not to send that the caller must be able to name.
create function private.recheck_release_before_send(p_release_batch_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  batch_row app.send_release_batches%rowtype;
  provider_row app.provider_campaigns%rowtype;
  campaign_row app.campaigns%rowtype;
  role_row app.roles%rowtype;
  brain_row app.role_brains%rowtype;
  company_row app.companies%rowtype;
  inbox_row app.sending_inboxes%rowtype;
  ledger_row app.mailbox_send_ledger%rowtype;
  authorizing app.provider_campaign_transitions%rowtype;
  serialization_row app.provider_campaign_serializations%rowtype;
  now_value timestamptz;
begin
  if p_release_batch_id is null then
    return 'invalid_request';
  end if;

  select batch.* into batch_row from app.send_release_batches as batch
  where batch.id = p_release_batch_id;
  if batch_row.id is null then
    return 'batch_not_found';
  end if;
  if batch_row.state in ('settled', 'failed') then
    return 'batch_terminal';
  end if;
  -- Nothing is left to push. Recovery should settle it, not send it again.
  if not exists (
    select 1 from app.send_release_batch_members as batch_member
    where batch_member.release_batch_id = batch_row.id
      and batch_member.outcome = 'not_observed'
  ) then
    return 'nothing_unsettled';
  end if;

  select provider_campaign.* into provider_row from app.provider_campaigns as provider_campaign
  where provider_campaign.id = batch_row.provider_campaign_id;
  select campaign.* into campaign_row from app.campaigns as campaign
  where campaign.id = batch_row.campaign_id;
  select role.* into role_row from app.roles as role where role.id = batch_row.role_id;
  select brain.* into brain_row from app.role_brains as brain
  where brain.role_id = batch_row.role_id;
  select company.* into company_row from app.companies as company
  where company.id = batch_row.company_id;
  select inbox.* into inbox_row from app.sending_inboxes as inbox
  where inbox.id = batch_row.sending_inbox_id;

  if role_row.status = 'archived'::app.role_status
    or company_row.status is distinct from 'active'::app.company_status then
    return 'role_not_found';
  end if;
  if campaign_row.status is distinct from 'launched'::app.campaign_status then
    return 'campaign_not_live';
  end if;
  if brain_row.current_version_id is null
    or brain_row.latest_approved_version_id is null
    or brain_row.latest_approved_version_id <> brain_row.current_version_id then
    return 'role_brain_not_approved';
  end if;
  if campaign_row.current_version_id is null
    or campaign_row.current_version_id <> batch_row.campaign_version_id
    or campaign_row.client_reviewed_version_id is null
    or campaign_row.client_reviewed_version_id <> campaign_row.current_version_id
    or campaign_row.launched_version_id is distinct from campaign_row.current_version_id then
    return 'client_review_required';
  end if;
  if inbox_row.retired_at is not null
    or inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status
    or inbox_row.halted_at is not null then
    return 'mailbox_not_releasable';
  end if;

  if provider_row.retired_at is not null
    or provider_row.launch_state <> 'live'
    or provider_row.observed_state is distinct from 'active'
    or provider_row.authorization_state <> 'confirmed'
    or provider_row.authorized_ledger_day is distinct from batch_row.ledger_day
    or provider_row.authorized_transition_id is null then
    return 'day_not_authorized';
  end if;

  select transition.* into authorizing from app.provider_campaign_transitions as transition
  where transition.id = provider_row.authorized_transition_id;
  if authorizing.id is null or authorizing.kind <> 'authorize_day'
    or authorizing.desired_generation <> provider_row.desired_generation
    or provider_row.desired_generation <> batch_row.desired_generation then
    return 'day_not_authorized';
  end if;

  select serialization.* into serialization_row
  from app.provider_campaign_serializations as serialization
  where serialization.id = batch_row.serialization_id;
  if provider_row.serialized_version_id is null
    or provider_row.serialized_version_id <> batch_row.campaign_version_id
    or serialization_row.id is null
    or serialization_row.provider_campaign_id <> provider_row.id
    or serialization_row.source_version_id <> batch_row.campaign_version_id
    or serialization_row.acknowledged_at is null
    or serialization_row.desired_generation <> batch_row.desired_generation then
    return 'copy_not_serialized';
  end if;

  select ledger.* into ledger_row from app.mailbox_send_ledger as ledger
  where ledger.sending_inbox_id = batch_row.sending_inbox_id
    and ledger.policy_day = batch_row.ledger_day;
  if ledger_row.id is null
    or ledger_row.window_start_at is null or ledger_row.window_end_at is null
    or provider_row.confirmed_window_start_at is distinct from ledger_row.window_start_at
    or provider_row.confirmed_window_end_at is distinct from ledger_row.window_end_at
    or provider_row.confirmed_daily_limit is distinct from ledger_row.total_allowance then
    return 'day_not_authorized';
  end if;
  -- The window is the authorization's lifetime. A batch admitted inside it and
  -- pushed outside it is a send the provider was never authorized to make.
  now_value := pg_catalog.clock_timestamp();
  if now_value < ledger_row.window_start_at or now_value >= ledger_row.window_end_at then
    return 'outside_window';
  end if;

  -- Suppression is the operand most likely to have changed since admission, and
  -- the only one whose change must stop the whole request rather than defer it.
  if exists (
    select 1 from app.send_release_batch_members as batch_member
    where batch_member.release_batch_id = batch_row.id
      and batch_member.outcome = 'not_observed'
      and private.find_person_suppression(batch_row.company_id, batch_member.person_id) is not null
  ) then
    return 'suppression_found';
  end if;

  return 'clear';
end
$function$;

comment on function private.recheck_release_before_send(uuid) is
  'The last check between claiming the control lane and the provider call. Re-proves exact Brain approval, campaign/review/serialization version identity, lifecycle, mailbox releasability, the frozen provider generation, exact day authorization, the live window and Company suppression over the members still unsettled. Returns `clear` or the named reason not to send. It takes no locks and authorizes nothing: `clear` means no known reason to stop, never permission, because a check that ran a moment ago is the most any caller can hold before a network call. Do not treat this as a gate.';

revoke all privileges on function private.list_unfinished_release_batches(integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.list_unfinished_release_batches(integer) to provena_worker;

revoke all privileges on function private.load_release_batch_payload(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_release_batch_payload(uuid) to provena_worker;

revoke all privileges on function private.list_releasable_members(uuid, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.list_releasable_members(uuid, integer) to provena_worker;

revoke all privileges on function private.recheck_release_before_send(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.recheck_release_before_send(uuid) to provena_worker;

-- What a release slot can see before it decides to open one.
--
-- The candidate half is `list_releasable_members`; this is the other half. It
-- returns the operands an opening is planned from -- the measured day, its
-- window, the allowance, what has been spent and what is still owed -- and one
-- `opening_state` naming why the mailbox cannot open if it cannot.
--
-- That vocabulary is deliberately the same closed set `release_members` refuses
-- with, minus the per-member outcomes. Two vocabularies for one decision is how
-- a worker reports a reason the command would not have given.
--
-- It never re-runs the first-Launch eligible-member gate: an opening is about
-- the day, not about whether the campaign should exist. And it is a read, so a
-- caller must still let `release_members` decide under its locks -- the numbers
-- here are stale the moment they are returned.
create function private.load_release_opening(p_provider_campaign_id uuid)
returns table(
  provider_campaign_id uuid,
  campaign_id uuid,
  role_id uuid,
  company_id uuid,
  sending_inbox_id uuid,
  ledger_day date,
  window_start_at timestamptz,
  window_end_at timestamptz,
  total_allowance integer,
  ramp_day integer,
  sent_count integer,
  outstanding_count integer,
  remaining_capacity integer,
  queued_count integer,
  authorization_state text,
  opening_state text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  provider_row app.provider_campaigns%rowtype;
  campaign_row app.campaigns%rowtype;
  role_row app.roles%rowtype;
  company_row app.companies%rowtype;
  inbox_row app.sending_inboxes%rowtype;
  ledger_row app.mailbox_send_ledger%rowtype;
  authorizing app.provider_campaign_transitions%rowtype;
  outstanding integer;
  capacity integer;
  queued integer;
  verdict text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_provider_campaign_id is null then
    return;
  end if;

  select provider_campaign.* into provider_row from app.provider_campaigns as provider_campaign
  where provider_campaign.id = p_provider_campaign_id;
  if provider_row.id is null then
    return;
  end if;

  select campaign.* into campaign_row from app.campaigns as campaign
  where campaign.id = provider_row.campaign_id;
  select role.* into role_row from app.roles as role where role.id = provider_row.role_id;
  select company.* into company_row from app.companies as company
  where company.id = provider_row.company_id;
  select inbox.* into inbox_row from app.sending_inboxes as inbox
  where inbox.id = provider_row.sending_inbox_id;
  select ledger.* into ledger_row from app.mailbox_send_ledger as ledger
  where ledger.sending_inbox_id = provider_row.sending_inbox_id
    and ledger.policy_day = provider_row.authorized_ledger_day;

  outstanding := private.sending_day_outstanding(
    provider_row.sending_inbox_id, provider_row.authorized_ledger_day);

  -- Null rather than zero when the day is unmeasured. A worker must be able to
  -- tell "no room left" from "we cannot prove what has been sent"; collapsing
  -- them is how an unknown day gets planned against as an empty one.
  capacity := case
    when ledger_row.id is null or ledger_row.sent_count is null then null
    else greatest(0, ledger_row.total_allowance - ledger_row.sent_count - outstanding)
  end;

  select pg_catalog.count(*)::integer into queued
  from private.list_releasable_members(p_provider_campaign_id, 500);

  verdict := case
    when role_row.status = 'archived'::app.role_status
      or company_row.status is distinct from 'active'::app.company_status then 'role_not_found'
    when campaign_row.status is distinct from 'launched'::app.campaign_status then 'campaign_not_live'
    when inbox_row.retired_at is not null
      or inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status
      or inbox_row.halted_at is not null then 'mailbox_not_releasable'
    when provider_row.retired_at is not null
      or provider_row.launch_state <> 'live'
      or provider_row.observed_state is distinct from 'active'
      or provider_row.authorization_state <> 'confirmed'
      or provider_row.authorized_ledger_day is null
      or provider_row.authorized_transition_id is null
      or ledger_row.id is null then 'day_not_authorized'
    when ledger_row.window_start_at is null or ledger_row.window_end_at is null
      or provider_row.confirmed_window_start_at is distinct from ledger_row.window_start_at
      or provider_row.confirmed_window_end_at is distinct from ledger_row.window_end_at
      or provider_row.confirmed_daily_limit is distinct from ledger_row.total_allowance
      then 'day_not_authorized'
    when now_value < ledger_row.window_start_at
      or now_value >= ledger_row.window_end_at then 'outside_window'
    when ledger_row.sent_count is null or ledger_row.over_allowance is not false
      then 'day_evidence_incomplete'
    when capacity = 0 then 'no_capacity'
    else 'open'
  end;

  -- The generation fence, checked last because it needs the transition row and
  -- every earlier verdict is cheaper. A superseded authorization is not a
  -- different kind of failure from an absent one.
  if verdict = 'open' then
    select transition.* into authorizing from app.provider_campaign_transitions as transition
    where transition.id = provider_row.authorized_transition_id;
    if authorizing.id is null or authorizing.kind <> 'authorize_day'
      or authorizing.desired_generation <> provider_row.desired_generation then
      verdict := 'day_not_authorized';
    end if;
  end if;

  return query select
    provider_row.id, provider_row.campaign_id, provider_row.role_id, provider_row.company_id,
    provider_row.sending_inbox_id, ledger_row.policy_day,
    ledger_row.window_start_at, ledger_row.window_end_at,
    ledger_row.total_allowance::integer, ledger_row.ramp_day,
    ledger_row.sent_count, outstanding, capacity, queued,
    provider_row.authorization_state, verdict;
end
$function$;

comment on function private.load_release_opening(uuid) is
  'The operands a release slot is planned from: the measured day, its window, the allowance, what has been spent, what is still owed, the remaining room and how many members are queued. `opening_state` names why the mailbox cannot open, from the same closed set release_members refuses with. Remaining capacity is null on an unmeasured day, never zero, so "no room" and "we cannot prove what was sent" stay distinct. Acceptance does not return capacity and only a definite refusal does: an accepted lead is still an obligation, because the add landed and the send has not. Reading "settled" as "done" here is how a worker over-releases against a real provider cap. A read: release still decides under its own locks.';

revoke all privileges on function private.sending_day_outstanding(uuid, date)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.sending_day_outstanding(uuid, date) to provena_worker;

revoke all privileges on function private.load_release_opening(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_release_opening(uuid) to provena_worker;

-- M10 advances MAX and carries the highest floor already applied.
--
-- The recorded value is not "the floor this migration needs". Stored floors may
-- never step backwards: `01_foundations_structure` compares each row against its
-- predecessor with `lag`, and a later row naming an older revision fails that
-- assertion even though `max()` across the ledger still reports the right
-- effective floor. `max()` is exactly what hides the backwards step, which is
-- why the pairwise assertion exists separately. M7 raised the floor to its own
-- revision, so every later row carries at least that.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values('20260908030000', '20260908022000', null);

reset search_path;
reset role;
commit;
