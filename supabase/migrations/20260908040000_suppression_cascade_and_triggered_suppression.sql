begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

-- Every campaign-version pointer must validate at transaction end. Campaign
-- versions already point back to campaigns, so an immediate review pointer
-- makes a data-only recovery impossible regardless of table restore order.
alter table app.campaigns alter constraint campaigns_client_reviewed_version_fkey
  deferrable initially deferred;

-- Data-only recovery may copy durable campaign-control intent before its
-- provider campaign. Keep the edge enforced at transaction commit, matching
-- the other provider-campaign restore edges.
alter table app.provider_campaign_control_requests alter constraint
  provider_campaign_control_requests_provider_campaign_id_fkey
  deferrable initially deferred;

-- V1-OUT-22/24/82/92. Suppression converges here: the cascade that stops a
-- person's sequences becomes Company-scoped and gains real provider-stop
-- intent, and a worker-callable entry point joins the Member-actor one on the
-- same body so a provider complaint and Triage's Not Interested cannot drift.
--
-- Two stores arrive with it. `app.enrollment_control_transitions` is the
-- immutable per-request lead-control intent, and `app.enrollment_holds` records
-- independent reasons a lead is held. Neither is reachable from the web app:
-- the Member commands that drive them are migration 13.

-- ---------------------------------------------------------------------------
-- Enrollment control transitions
-- ---------------------------------------------------------------------------

-- One row per stop or resume request. Its id is the single-UUID effect subject
-- and the registered worker event record id -- so the same
-- enrollment's stop, resume and second stop are three subjects and the last
-- stop can never replay the first stop's completed effect.
--
-- This row, not the control request M9's lane derives from it, is the durable
-- safety intent. M9 abandons a control request whose generation a later Pause
-- superseded; if the intent lived there, a suppression queued at generation N
-- would be discarded when a Pause bumped the campaign to N+1, leaving the
-- person live at the provider while Provena's own rows read suppressed. The
-- transition therefore stays unsettled until the provider is read back, and for
-- the same reason it pins no provider-campaign generation of its own.
--
-- Recovery retains this transition and replaces only its settled or abandoned
-- M9 control request. M9 derives the provider effect key from this transition
-- and operation, so the replacement request reaches the same effect: an
-- unperformed effect may be performed, while a completed effect is claimed in
-- reconcile mode and only read back. A new user intent still receives a new
-- transition, which is what makes stop -> resume -> stop three subjects.
create table app.enrollment_control_transitions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sequence_enrollment_id uuid not null references app.sequence_enrollments(id)
    on delete restrict,
  -- Explicit provider campaign scope is mandatory (S7): a lead control that
  -- does not name the campaign it acts in can stop the wrong campaign's copy of
  -- the same person. The composite key proves the campaign, Role and Company
  -- agree without re-joining, and it targets the unique constraint rather than
  -- the partial live index, so a retired provider campaign still resolves --
  -- which is the right scope for a readback about work it once held.
  provider_campaign_id uuid not null,
  campaign_id uuid not null,
  role_id uuid not null,
  company_id uuid not null,
  campaign_membership_id uuid not null references app.campaign_memberships(id)
    on delete restrict,
  person_id uuid not null references app.people(id) on delete restrict,
  -- The address is addressed by id. No address text is stored here; the worker
  -- reloads it from the protected row inside its sensitive step.
  contact_method_id uuid references app.contact_methods(id) on delete restrict,
  kind text not null,
  cause text not null,
  -- Monotonic per enrollment, allocated under the enrollment row lock. This is
  -- the enrollment's own control ordering and is deliberately NOT a provider
  -- campaign generation: pinning one here is what makes a stop discardable
  -- across a Pause.
  control_generation bigint not null,
  desired_target text not null,
  request_hash text not null,
  state text not null default 'pending',
  resolution text,
  failure_code text,
  claimed_by text,
  claim_token uuid,
  lease_expires_at timestamptz,
  -- Readback evidence, retained as history whatever it proved.
  observed_interest_status integer,
  observed_lead_state text,
  observed_scope text,
  readback_at timestamptz,
  unconfirmed_attempts integer not null default 0,
  -- The registered IDs-only event is appended in the same transaction as the
  -- transition, so durable control intent cannot exist without dispatch work.
  outbox_event_id uuid references app.outbox_events(id) on delete restrict,
  actor_kind app.actor_kind not null,
  actor_member_id uuid references app.members(id) on delete restrict,
  actor_provider_connection_id uuid references app.provider_connections(id)
    on delete restrict,
  dispatched_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  settled_at timestamptz,
  constraint enrollment_control_transitions_pkey primary key (id),
  constraint enrollment_control_transitions_id_enrollment_key
    unique (id, sequence_enrollment_id),
  constraint enrollment_control_transitions_scope_fkey
    foreign key (provider_campaign_id, campaign_id, role_id, company_id)
    references app.provider_campaigns (id, campaign_id, role_id, company_id)
    on delete restrict,
  constraint enrollment_control_transitions_generation_key
    unique (sequence_enrollment_id, control_generation),
  constraint enrollment_control_transitions_kind_check check (
    kind in ('stop', 'resume')
  ),
  -- The reason the control exists. `suppression`, `manual` and `archive` are
  -- terminal intents; the rest are recoverable holds.
  constraint enrollment_control_transitions_cause_check check (
    cause in (
      'suppression', 'manual', 'archive', 'reply',
      'mailbox_unusable', 'mailbox_health', 'replied_on_other_role'
    )
  ),
  constraint enrollment_control_transitions_target_check check ((
    (kind = 'stop' and desired_target = 'stopped')
    or (kind = 'resume' and desired_target = 'active')
  ) is true),
  constraint enrollment_control_transitions_generation_range_check
    check ((control_generation >= 1) is true),
  constraint enrollment_control_transitions_hash_check check (
    request_hash ~ '^[a-f0-9]{64}$'
  ),
  constraint enrollment_control_transitions_state_check check (
    state in ('pending', 'running', 'ambiguous', 'done', 'failed', 'superseded')
  ),
  constraint enrollment_control_transitions_resolution_check check (
    resolution is null
    or resolution in ('confirmed', 'unconfirmed', 'refused', 'not_dispatched')
  ),
  constraint enrollment_control_transitions_failure_check check ((
    (state = 'failed' and failure_code is not null)
    or (state <> 'failed' and failure_code is null)
  ) is true),
  constraint enrollment_control_transitions_failure_code_check check (
    failure_code is null or failure_code ~ '^[a-z0-9][a-z0-9_]{0,63}$'
  ),
  constraint enrollment_control_transitions_claim_check check ((
    (claimed_by is null and claim_token is null and lease_expires_at is null)
    or (claimed_by is not null and claim_token is not null
      and lease_expires_at is not null)
  ) is true),
  constraint enrollment_control_transitions_settled_check check ((
    (state in ('done', 'failed', 'superseded')) = (settled_at is not null)
  ) is true),
  -- `done` is unreachable without evidence. An absent readback must never read
  -- as a satisfied operand: that is the difference between "the provider showed
  -- us it stopped" and "we have no idea".
  constraint enrollment_control_transitions_done_evidence_check check ((
    state <> 'done'
    or (resolution = 'confirmed' and readback_at is not null
      and observed_scope is not null)
  ) is true),
  constraint enrollment_control_transitions_scope_value_check check (
    observed_scope is null or observed_scope in ('lead', 'campaign')
  ),
  constraint enrollment_control_transitions_lead_state_check check (
    observed_lead_state is null
    or observed_lead_state in ('active', 'paused', 'stopped', 'completed', 'missing')
  ),
  constraint enrollment_control_transitions_attempts_check
    check ((unconfirmed_attempts >= 0) is true),
  constraint enrollment_control_transitions_actor_check check ((
    (actor_kind = 'member' and actor_member_id is not null
      and actor_provider_connection_id is null)
    or (actor_kind = 'provider' and actor_provider_connection_id is not null
      and actor_member_id is null)
    or (actor_kind = 'system' and actor_member_id is null
      and actor_provider_connection_id is null)
  ) is true)
);

-- At most one open control per enrollment. A second Stop while the first is
-- still unresolved is the same intent, not a new one; stop -> resume -> stop is
-- three rows because each settles before the next is created.
--
-- "Open" is written as "not terminal" rather than by listing the three open
-- states, and every predicate over a stored state in this migration is written
-- the same way. The two are equivalent today and fail in opposite directions
-- tomorrow: if a later migration adds a fourth non-terminal state, listing the
-- open ones leaves it outside this index and permits two open controls on one
-- enrollment, while listing the terminal ones covers it. A closed set is safe
-- to enumerate only on the side that is closed by contract -- and settlement is,
-- because `enrollment_control_transitions_settled_check` ties exactly these
-- three to settled_at.
--
-- The second key is NULL for settled history, so PostgreSQL permits every
-- terminal row while allowing only one `(enrollment, true)` open row. Keeping
-- the open marker as an expression also prevents schema clients from
-- misreading the enrollment foreign key itself as one-to-one.
create unique index enrollment_control_transitions_open_key
  on app.enrollment_control_transitions (
    sequence_enrollment_id,
    (case
      when state not in ('done', 'failed', 'superseded') then true
      else null
    end)
  );
create index enrollment_control_transitions_enrollment_idx
  on app.enrollment_control_transitions (sequence_enrollment_id, created_at desc, id);
create index enrollment_control_transitions_recovery_idx
  on app.enrollment_control_transitions (state, created_at, id)
  where state not in ('done', 'failed', 'superseded');
create index enrollment_control_transitions_campaign_idx
  on app.enrollment_control_transitions (provider_campaign_id, id);

-- A provider observation is a durable idempotency subject. This is deliberately
-- narrower than the Person uniqueness rule: concurrent deliveries of the same
-- inbox row must converge before identifier aggregation begins.
create unique index company_suppressions_provider_source_key
  on app.company_suppressions (source_type, source_id)
  where source_type = 'provider_event' and source_id is not null;

create table app.triggered_suppression_applications (
  id uuid not null default pg_catalog.gen_random_uuid(),
  source_webhook_inbox_id uuid not null,
  provider_connection_id uuid not null,
  company_id uuid not null,
  person_id uuid not null,
  contact_method_id uuid not null,
  suppression_id uuid not null,
  applied_at timestamptz not null default pg_catalog.transaction_timestamp(),
  correlation_id uuid not null,
  constraint triggered_suppression_applications_pkey primary key (id),
  constraint triggered_suppression_applications_source_key
    unique (source_webhook_inbox_id, provider_connection_id),
  constraint triggered_suppression_applications_source_fkey
    foreign key (source_webhook_inbox_id, provider_connection_id)
    references app.webhook_inbox (id, provider_connection_id) on delete restrict,
  constraint triggered_suppression_applications_contact_fkey
    foreign key (contact_method_id, person_id)
    references app.contact_methods (id, person_id) on delete restrict,
  constraint triggered_suppression_applications_suppression_fkey
    foreign key (suppression_id, company_id)
    references app.company_suppressions (id, company_id) on delete restrict
);

comment on table app.triggered_suppression_applications is
  'Immutable replay receipt joining one attributable Instantly complaint inbox row to the exact Company, Person, contact and suppression it affected.';

create function private.guard_triggered_suppression_application()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  raise exception using errcode = '23514',
    message = 'Triggered suppression applications are append-only.';
end
$function$;
create trigger triggered_suppression_applications_immutable
  before update or delete on app.triggered_suppression_applications
  for each row execute function private.guard_triggered_suppression_application();
revoke all privileges on function private.guard_triggered_suppression_application()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

comment on table app.enrollment_control_transitions is
  'Immutable per-request lead-control intent, and the durable safety intent behind a suppression stop. Its id is the single-UUID effect subject, so stop, resume and a second stop are three subjects. It outlives an abandoned provider control request by design.';
comment on column app.enrollment_control_transitions.control_generation is
  'Monotonic per enrollment. Deliberately not a provider-campaign generation: M9 abandons a control request minted against a superseded campaign generation, so a stop pinned to one would be discarded rather than retried.';
comment on column app.enrollment_control_transitions.provider_campaign_id is
  'Mandatory. The composite scope key targets provider_campaigns'' unique constraint rather than its partial live index, so a retired provider campaign still resolves and a readback about work it once held stays in scope.';
comment on column app.enrollment_control_transitions.outbox_event_id is
  'The registered IDs-only stop/resume event appended in the same transaction as the durable control intent.';

-- The intent is immutable. Only settlement and readback evidence may move, and
-- only forwards out of a non-terminal state.
create function private.guard_enrollment_control_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'Enrollment control transitions are append-only.';
  end if;
  if new.id is distinct from old.id
    or new.sequence_enrollment_id is distinct from old.sequence_enrollment_id
    or new.provider_campaign_id is distinct from old.provider_campaign_id
    or new.campaign_id is distinct from old.campaign_id
    or new.role_id is distinct from old.role_id
    or new.company_id is distinct from old.company_id
    or new.campaign_membership_id is distinct from old.campaign_membership_id
    or new.person_id is distinct from old.person_id
    or new.contact_method_id is distinct from old.contact_method_id
    or new.kind is distinct from old.kind
    or new.cause is distinct from old.cause
    or new.control_generation is distinct from old.control_generation
    or new.desired_target is distinct from old.desired_target
    or new.request_hash is distinct from old.request_hash
    or new.actor_kind is distinct from old.actor_kind
    or new.actor_member_id is distinct from old.actor_member_id
    or new.actor_provider_connection_id is distinct from old.actor_provider_connection_id
    or new.created_at is distinct from old.created_at then
    raise exception using errcode = '23514',
      message = 'Enrollment control transition inputs are immutable.';
  end if;
  if old.state in ('done', 'failed', 'superseded')
    and new.state is distinct from old.state then
    raise exception using errcode = '23514',
      message = 'Enrollment control transition is already settled.';
  end if;
  return new;
end
$function$;

create trigger enrollment_control_transitions_immutable
  before update or delete on app.enrollment_control_transitions
  for each row execute function private.guard_enrollment_control_transition();

-- M9's owner row is the cross-capability mutex. Protect the lease at the table
-- boundary so an older or future claimant cannot overwrite a live owner merely
-- because it forgot to repeat the lease predicate in application code. A
-- failed replacement rolls its surrounding effect claim back atomically.
create function private.guard_provider_campaign_owner_replacement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.owner_claim_token is not null
    and old.owner_lease_expires_at > pg_catalog.clock_timestamp()
    and new.owner_claim_token is not null
    and new.owner_claim_token is distinct from old.owner_claim_token then
    raise exception using errcode = '55P03',
      message = 'Provider campaign owner is already claimed.';
  end if;
  return new;
end
$function$;

create trigger provider_campaign_owner_replacement_guard
  before update of owner_claim_token on app.provider_campaigns
  for each row execute function private.guard_provider_campaign_owner_replacement();

revoke all privileges on function private.guard_provider_campaign_owner_replacement()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create function private.append_enrollment_control_event(
  p_transition_id uuid,
  p_correlation_id uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  event_id uuid;
  event_name text;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id
  for update;
  if transition_row.id is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Enrollment control event input is invalid.';
  end if;
  if transition_row.outbox_event_id is not null then
    return transition_row.outbox_event_id;
  end if;

  event_id := pg_catalog.gen_random_uuid();
  event_name := case transition_row.kind
    when 'stop' then 'provena/enrollment.stop.requested.v1'
    else 'provena/enrollment.resume.requested.v1'
  end;
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    event_id, 'enrollment_control_transition', transition_row.id, event_name,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1,
      'correlationId', p_correlation_id,
      'causationId', null,
      'outboxEventId', event_id,
      'companyId', transition_row.company_id,
      'roleId', transition_row.role_id,
      'candidacyId', null,
      'recordId', transition_row.id
    ),
    1,
    event_name || ':' || transition_row.id::text,
    p_correlation_id
  );
  update app.enrollment_control_transitions as transition
  set outbox_event_id = event_id
  where transition.id = transition_row.id;
  return event_id;
end
$function$;

revoke all privileges on function
  private.append_enrollment_control_event(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- Enrollment holds
-- ---------------------------------------------------------------------------

-- One row per active cause. The causes are orthogonal: a mailbox becoming
-- unusable, a health halt, and a reply on another Role are three independent
-- reasons a lead is held, and clearing one must never clear another. Role pause
-- is NOT a hold -- it is read from the campaign, so it cannot fall out of step
-- with the campaign's own status.
create table app.enrollment_holds (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sequence_enrollment_id uuid not null references app.sequence_enrollments(id)
    on delete restrict,
  company_id uuid not null references app.companies(id) on delete restrict,
  campaign_membership_id uuid not null references app.campaign_memberships(id)
    on delete restrict,
  cause text not null,
  source_transition_id uuid,
  applied_at timestamptz not null default pg_catalog.transaction_timestamp(),
  applied_by_actor_kind app.actor_kind not null,
  applied_by_member_id uuid references app.members(id) on delete restrict,
  applied_by_provider_connection_id uuid references app.provider_connections(id)
    on delete restrict,
  cleared_at timestamptz,
  cleared_by_member_id uuid references app.members(id) on delete restrict,
  constraint enrollment_holds_pkey primary key (id),
  constraint enrollment_holds_source_fkey
    foreign key (source_transition_id, sequence_enrollment_id)
    references app.enrollment_control_transitions (id, sequence_enrollment_id)
    on delete restrict,
  constraint enrollment_holds_cause_check check (
    cause in (
      'suppression', 'manual', 'archive',
      'mailbox_unusable', 'mailbox_health', 'replied_on_other_role'
    )
  ),
  -- A terminal intent is never lifted. Suppression in particular: nothing in
  -- the product may un-suppress a person by clearing a hold.
  constraint enrollment_holds_terminal_check check ((
    cause not in ('suppression', 'manual', 'archive')
    or (cleared_at is null and cleared_by_member_id is null)
  ) is true),
  constraint enrollment_holds_cleared_check check ((
    (cleared_at is null) = (cleared_by_member_id is null)
  ) is true),
  constraint enrollment_holds_actor_check check ((
    (applied_by_actor_kind = 'member' and applied_by_member_id is not null
      and applied_by_provider_connection_id is null)
    or (applied_by_actor_kind = 'provider'
      and applied_by_provider_connection_id is not null
      and applied_by_member_id is null)
    or (applied_by_actor_kind = 'system' and applied_by_member_id is null
      and applied_by_provider_connection_id is null)
  ) is true)
);

-- One active hold per cause per enrollment. Partial rather than total: a
-- cleared hold stays as history, and the same cause can legitimately recur.
create unique index enrollment_holds_active_cause_key
  on app.enrollment_holds (sequence_enrollment_id, cause)
  where cleared_at is null;
create index enrollment_holds_enrollment_idx
  on app.enrollment_holds (sequence_enrollment_id, applied_at desc, id);

comment on table app.enrollment_holds is
  'Independent reasons one lead is held. Causes are orthogonal and clearing one never clears another. Role pause is read from the campaign rather than stored here, so it cannot drift from the campaign status.';
comment on constraint enrollment_holds_terminal_check on app.enrollment_holds is
  'Suppression, manual stop and archive are terminal intents. No command may lift them, so no path un-suppresses a person by clearing a hold.';

create function private.guard_enrollment_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'Enrollment holds are append-only.';
  end if;
  if new.id is distinct from old.id
    or new.sequence_enrollment_id is distinct from old.sequence_enrollment_id
    or new.company_id is distinct from old.company_id
    or new.campaign_membership_id is distinct from old.campaign_membership_id
    or new.cause is distinct from old.cause
    or new.source_transition_id is distinct from old.source_transition_id
    or new.applied_at is distinct from old.applied_at
    or new.applied_by_actor_kind is distinct from old.applied_by_actor_kind
    or new.applied_by_member_id is distinct from old.applied_by_member_id
    or new.applied_by_provider_connection_id
      is distinct from old.applied_by_provider_connection_id then
    raise exception using errcode = '23514',
      message = 'Enrollment hold inputs are immutable.';
  end if;
  if old.cleared_at is not null and new.cleared_at is distinct from old.cleared_at then
    raise exception using errcode = '23514',
      message = 'Enrollment hold is already cleared.';
  end if;
  return new;
end
$function$;

create trigger enrollment_holds_immutable
  before update or delete on app.enrollment_holds
  for each row execute function private.guard_enrollment_hold();

-- ---------------------------------------------------------------------------
-- The shared cascade
-- ---------------------------------------------------------------------------

-- Extracted from `apply_company_suppression` so the Member-actor command and
-- the worker-callable one run one body (V1-OUT-92). Two things change from the
-- text it was extracted out of:
--
--   1. It is Company-scoped. The previous body updated every enrollment of a
--      matched Person anywhere, which reached into other Companies' sequences.
--      Suppression is per Company (S5); a person suppressed at one client is
--      not suppressed at another.
--   2. `queued_provider_stop_count` becomes real (V1-OUT-82): one immutable
--      control transition per email enrollment it stops.
--
-- It acquires no Company, Role, campaign or provider-campaign lock. The caller
-- holds the global Person guard by this point, and those ranks are earlier
-- (S1.5), so acquiring one here would invert the lock order. Appending
-- descendant control intent and letting a separate worker acquire the campaign
-- ancestors is the ordering the contract prescribes and the only one that
-- cannot deadlock against the release path.
create function private.cascade_company_suppression(
  p_company_id uuid,
  p_person_ids uuid[],
  p_suppression_id uuid,
  p_correlation_id uuid,
  p_actor_kind app.actor_kind,
  p_actor_member_id uuid,
  p_actor_provider_connection_id uuid,
  p_occurred_at timestamptz
)
returns table (
  blocked_member_count integer,
  stopping_enrollment_count integer,
  queued_provider_stop_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  blocked_members integer := 0;
  stopping_enrollments integer := 0;
  queued_stops integer := 0;
  enrollment_row record;
  scoped_provider_campaign uuid;
  next_generation bigint;
  new_transition_id uuid;
  open_transition app.enrollment_control_transitions%rowtype;
begin
  update app.campaign_memberships as membership
  set status = 'blocked'::app.campaign_member_status,
    blocked_reason = 'suppressed'
  where membership.person_id = any(p_person_ids)
    and membership.status in (
      'pending_enrichment', 'email_eligible', 'linkedin_only', 'enrolled'
    )
    and exists (
      select 1
      from app.campaigns as campaign
      join app.roles as role on role.id = campaign.role_id
      where campaign.id = membership.campaign_id
        and role.company_id = p_company_id
    );
  get diagnostics blocked_members = row_count;

  -- Company scope comes from the membership's campaign, never from
  -- `sequence_enrollments.company_id`: that column is null for a LinkedIn
  -- enrollment by M10's own channel check, so scoping on it would silently
  -- spare exactly the rows this cascade exists to stop.
  for enrollment_row in
    select
      enrollment.id,
      enrollment.channel,
      enrollment.sending_inbox_id,
      enrollment.contact_method_id,
      enrollment.person_id,
      enrollment.campaign_membership_id,
      membership.campaign_id,
      campaign.role_id,
      role.company_id
    from app.sequence_enrollments as enrollment
    join app.campaign_memberships as membership
      on membership.id = enrollment.campaign_membership_id
    join app.campaigns as campaign on campaign.id = membership.campaign_id
    join app.roles as role on role.id = campaign.role_id
    where enrollment.person_id = any(p_person_ids)
      and role.company_id = p_company_id
      and enrollment.status in ('pending', 'active', 'stopping', 'paused')
    order by enrollment.id
  loop
    update app.sequence_enrollments as enrollment
    set status = 'stopping'::app.sequence_status,
      stop_reason = 'suppressed',
      updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = enrollment_row.id;
    stopping_enrollments := stopping_enrollments + 1;

    new_transition_id := null;

    -- Only an email enrollment has a provider campaign to scope a stop to. A
    -- LinkedIn enrollment has no mailbox by M10's channel check and no wired
    -- provider stop path at all, so it takes the hold above and is counted as
    -- stopping, but produces no transition and is NOT counted as queued. A
    -- count that quietly inflates would report a cessation nobody performed.
    if enrollment_row.channel = 'email' then
      -- Prefer the live provider campaign; fall back to the most recently
      -- retired one, because history is the right scope for a readback about
      -- work that campaign once held.
      select provider_campaign.id into scoped_provider_campaign
      from app.provider_campaigns as provider_campaign
      where provider_campaign.campaign_id = enrollment_row.campaign_id
        and provider_campaign.sending_inbox_id = enrollment_row.sending_inbox_id
      order by (provider_campaign.retired_at is null) desc,
        provider_campaign.retired_at desc,
        provider_campaign.id
      limit 1;

      if scoped_provider_campaign is null then
        -- Explicit scope is mandatory, so there is nothing truthful to write.
        -- Skipping silently is the worst outcome available: the membership
        -- would read blocked while the lead ran on.
        perform private.raise_operator_task(
          'sending_attention',
          'enrollment_stop_unscopable:' || enrollment_row.id::text,
          'sequence_enrollment',
          enrollment_row.id,
          'provider_campaign_missing'
        );
      else
        select transition.* into open_transition
        from app.enrollment_control_transitions as transition
        where transition.sequence_enrollment_id = enrollment_row.id
          and transition.state not in ('done', 'failed', 'superseded')
        for update;

        -- Suppression is a permanent safety intent. A Resume cannot remain the
        -- current instruction after it arrives; retire it and append a new Stop.
        -- An existing Stop already performs the physical cessation, whatever
        -- its original cause. The suppression hold below then makes settlement
        -- project `suppressed`, so mandatory intent is never swallowed.
        if open_transition.id is not null and open_transition.kind = 'resume' then
          update app.enrollment_control_transitions as transition
          set state = 'superseded',
            resolution = case
              when transition.dispatched_at is null then 'not_dispatched'
              else 'unconfirmed'
            end,
            claim_token = null,
            claimed_by = null,
            lease_expires_at = null,
            settled_at = pg_catalog.transaction_timestamp()
          where transition.id = open_transition.id;
          open_transition := null;
        end if;

        if open_transition.id is not null then
          new_transition_id := open_transition.id;
          if open_transition.outbox_event_id is null then
            perform private.append_enrollment_control_event(
              new_transition_id, p_correlation_id
            );
            queued_stops := queued_stops + 1;
          end if;
        else
          select coalesce(pg_catalog.max(transition.control_generation), 0) + 1
          into next_generation
          from app.enrollment_control_transitions as transition
          where transition.sequence_enrollment_id = enrollment_row.id;

          insert into app.enrollment_control_transitions (
            sequence_enrollment_id, provider_campaign_id, campaign_id, role_id,
            company_id, campaign_membership_id, person_id, contact_method_id,
            kind, cause, control_generation, desired_target, request_hash,
            actor_kind, actor_member_id, actor_provider_connection_id
          )
          values (
          -- The enrollment's OWN Company, not the argument. They are equal
          -- while the loop's Company predicate holds, and writing the argument
          -- would make the composite key catch a scoping mistake as a mid-
          -- cascade foreign key error instead of letting the predicate that is
          -- supposed to prevent it be the thing under test.
          enrollment_row.id, scoped_provider_campaign, enrollment_row.campaign_id,
          enrollment_row.role_id, enrollment_row.company_id,
          enrollment_row.campaign_membership_id, enrollment_row.person_id,
          enrollment_row.contact_method_id, 'stop', 'suppression',
          next_generation, 'stopped',
          pg_catalog.encode(
            extensions.digest(
              enrollment_row.id::text || ':' || next_generation::text
                || ':stop:suppression',
              'sha256'
            ),
            'hex'
          ),
            p_actor_kind, p_actor_member_id, p_actor_provider_connection_id
          )
          returning app.enrollment_control_transitions.id into new_transition_id;

          perform private.append_enrollment_control_event(
            new_transition_id, p_correlation_id
          );
          queued_stops := queued_stops + 1;
        end if;
      end if;
    end if;

    -- A terminal intent, applied whatever channel the enrollment is on. It is
    -- what makes a LinkedIn enrollment read as held rather than as untouched.
    -- Written after the transition so its provenance is set on insert: the
    -- immutability trigger refuses a later backfill, deliberately, because a
    -- hold whose source can be repointed afterwards is not evidence of anything.
    insert into app.enrollment_holds (
      sequence_enrollment_id, company_id, campaign_membership_id, cause,
      source_transition_id, applied_by_actor_kind, applied_by_member_id,
      applied_by_provider_connection_id
    )
    values (
      enrollment_row.id, enrollment_row.company_id,
      enrollment_row.campaign_membership_id,
      'suppression', new_transition_id, p_actor_kind, p_actor_member_id,
      p_actor_provider_connection_id
    )
    on conflict do nothing;
  end loop;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    actor_provider_connection_id, correlation_id, after_json, occurred_at
  )
  values (
    'company_suppression.cascaded', 'company_suppression', p_suppression_id,
    p_actor_kind, p_actor_member_id, p_actor_provider_connection_id,
    p_correlation_id,
    -- Identifiers and counts only. No address, no name.
    pg_catalog.jsonb_build_object(
      'companyId', p_company_id,
      'personCount', pg_catalog.cardinality(p_person_ids),
      'blockedMemberCount', blocked_members,
      'stoppingEnrollmentCount', stopping_enrollments,
      'queuedProviderStopCount', queued_stops
    ),
    p_occurred_at
  );

  return query select blocked_members, stopping_enrollments, queued_stops;
end
$function$;

comment on function private.cascade_company_suppression(uuid, uuid[], uuid, uuid, app.actor_kind, uuid, uuid, timestamptz) is
  'The one Company-scoped suppression cascade body, shared by the Member-actor and worker-callable commands. Takes every normalized matching Person, because an identifier can match several. Appends descendant control intent only: it acquires no campaign ancestor, so it cannot invert the lock order against the release path.';

-- ---------------------------------------------------------------------------
-- The Member-actor command, on the shared body
-- ---------------------------------------------------------------------------

-- Replaced rather than dropped, so its grants survive and `provena_web` keeps
-- exactly the access it had. Every gate, outcome and lock of the migration-2
-- text is preserved; the tail delegates to the cascade above, and the accepted
-- reason vocabulary is corrected.
--
-- Migration 8 rewrote `company_suppressions_reason_check` to
-- client_dnc | manual | complaint | not_interested | other but left this
-- function validating the old list. The two have therefore never agreed:
-- `complaint` was refused as invalid_request even though the column accepts it,
-- and `unsubscribe` passed this validation only to die on the column's check --
-- a `private.*` function raising where it contracts to return a named outcome
-- row. Both are corrected here rather than in migration 8, which this function
-- rewrites anyway.
create or replace function private.apply_company_suppression(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid,
  p_display_name text, p_reason text, p_source_type text, p_identifiers jsonb,
  p_occurred_at timestamptz, p_correlation_id uuid
)
returns table(outcome text, suppression_id uuid,
  stopped_sequence_member_count integer, queued_provider_stop_count integer)
language plpgsql security definer set search_path = ''
as $function$
declare
  identifier jsonb;
  normalized text;
  target_id uuid;
  matched_ids uuid[];
  known_person_id uuid;
  people_ids uuid[];
  refreshed_people_ids uuid[];
  effective_identifiers jsonb;
  subject record;
  aggregate_record record;
  was_revoked boolean := false;
  added_count integer := 0;
  cascade_result record;
  result_outcome text;
  event_action text;
begin
  perform 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status for share;
  if not found then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, null::integer; return;
  end if;
  perform 1 from app.companies as company where company.id = p_company_id for no key update;
  if not found then
    return query select 'company_not_found'::text, null::uuid, null::integer, null::integer; return;
  end if;
  if p_identifiers is null or pg_catalog.jsonb_typeof(p_identifiers) <> 'array'
    or pg_catalog.jsonb_array_length(p_identifiers) = 0
    or p_correlation_id is null or p_occurred_at is null
    or p_reason is null
    or p_reason not in ('client_dnc', 'manual', 'complaint', 'not_interested', 'other')
    or nullif(pg_catalog.btrim(p_source_type), '') is null then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::integer; return;
  end if;
  for identifier in select value from pg_catalog.jsonb_array_elements(p_identifiers) loop
    normalized := case identifier ->> 'kind'
      when 'email' then private.normalize_email(identifier ->> 'rawValue')
      when 'linkedin_url' then private.normalize_linkedin_url(identifier ->> 'rawValue') else null end;
    if normalized is null or normalized is distinct from identifier ->> 'normalizedValue' then
      return query select 'invalid_request'::text, null::uuid, null::integer, null::integer; return;
    end if;
  end loop;
  matched_ids := array(select distinct existing.suppression_id
    from app.company_suppression_identifiers as existing
    join pg_catalog.jsonb_array_elements(p_identifiers) as supplied
      on existing.kind = supplied ->> 'kind' and existing.normalized_value = supplied ->> 'normalizedValue'
    where existing.company_id = p_company_id order by existing.suppression_id);
  target_id := matched_ids[1];
  select suppression.person_id into known_person_id from app.company_suppressions as suppression where suppression.id = target_id;
  select coalesce(pg_catalog.jsonb_agg(keys.identifier), '[]'::jsonb) into effective_identifiers from (
    select pg_catalog.jsonb_build_object('kind', entry ->> 'kind', 'normalizedValue', entry ->> 'normalizedValue') as identifier
      from pg_catalog.jsonb_array_elements(p_identifiers) as entry
    union
    select pg_catalog.jsonb_build_object('kind', existing.kind, 'normalizedValue', existing.normalized_value)
      from app.company_suppression_identifiers as existing where existing.suppression_id = any(matched_ids)
  ) as keys;
  people_ids := array(
    select id from private.find_suppression_person_ids(p_company_id, known_person_id, effective_identifiers) as people(id)
    union select suppression.person_id from app.company_suppressions as suppression
      where suppression.id = any(matched_ids) and suppression.person_id is not null
    order by id
  );
  perform 1 from app.people as person where person.id = any(people_ids) order by person.id for no key update;
  refreshed_people_ids := array(
    select id from private.find_suppression_person_ids(p_company_id, known_person_id, effective_identifiers) as people(id)
    union select suppression.person_id from app.company_suppressions as suppression
      where suppression.id = any(matched_ids) and suppression.person_id is not null
    order by id
  );
  if people_ids is distinct from refreshed_people_ids then
    raise exception using errcode = '40001', message = 'suppression person identity changed';
  end if;
  for subject in
    select 'person'::text as kind, id::text as key from pg_catalog.unnest(people_ids) as people(id)
    union
    select entry ->> 'kind', entry ->> 'normalizedValue' from pg_catalog.jsonb_array_elements(effective_identifiers) as entry
    order by kind, key
  loop
    insert into app.contact_safety_subjects(company_id, subject_kind, subject_key)
    values(p_company_id, subject.kind, subject.key) on conflict(company_id, subject_kind, subject_key) do nothing;
    perform 1 from app.contact_safety_subjects as safety where safety.company_id = p_company_id
      and safety.subject_kind = subject.kind and safety.subject_key = subject.key for update;
  end loop;
  -- Global Person locks serialize address invalidation; descendants are sorted
  -- before any updates. No Company/Role/campaign lock is acquired down here.
  perform 1 from app.candidacies as candidacy where exists(select 1 from app.roles as role where role.id = candidacy.role_id and role.company_id = p_company_id)
    and candidacy.person_id = any(people_ids) order by candidacy.id for update;
  perform 1 from app.contact_methods as contact where contact.person_id = any(people_ids) order by contact.id for update;
  perform 1 from app.campaign_memberships as membership where membership.person_id = any(people_ids)
    order by membership.id for update;
  perform 1 from app.sequence_enrollments as enrollment where enrollment.person_id = any(people_ids)
    order by enrollment.id for update;
  if target_id is null then
    target_id := pg_catalog.gen_random_uuid();
    insert into app.company_suppressions(id, company_id, display_name, reason, source_type,
      created_by_actor_kind, created_by_member_id)
    values(target_id, p_company_id, p_display_name, p_reason, p_source_type, 'member'::app.actor_kind, p_actor_member_id);
    result_outcome := 'created'; event_action := 'added';
  else
    for aggregate_record in select suppression.* from app.company_suppressions as suppression
      where suppression.id = any(matched_ids) order by suppression.id for update
    loop
      if not aggregate_record.is_active then
        was_revoked := true;
        update app.company_suppressions as suppression set is_active = true, revoked_at = null, revoked_by_member_id = null
          where suppression.id = aggregate_record.id;
        if aggregate_record.id <> target_id then
          insert into app.suppression_events(suppression_id, action, reason, actor_kind, actor_member_id, occurred_at, correlation_id)
          values(aggregate_record.id, 'reactivated', p_reason, 'member'::app.actor_kind, p_actor_member_id, p_occurred_at, p_correlation_id);
        end if;
      end if;
    end loop;
    result_outcome := case when was_revoked then 'reactivated' else 'already_suppressed' end;
    event_action := case when was_revoked then 'reactivated' else 'identifier_added' end;
  end if;
  for identifier in select value from pg_catalog.jsonb_array_elements(p_identifiers)
    order by value ->> 'kind', value ->> 'normalizedValue'
  loop
    insert into app.company_suppression_identifiers(suppression_id, company_id, kind, raw_value, normalized_value)
    values(target_id, p_company_id, identifier ->> 'kind', identifier ->> 'rawValue', identifier ->> 'normalizedValue')
    on conflict(company_id, kind, normalized_value) do nothing;
    if found then added_count := added_count + 1; end if;
  end loop;
  if result_outcome = 'already_suppressed' and added_count > 0 then result_outcome := 'identifiers_added'; end if;
  -- An optional aggregate Person is an optimization, never the complete set.
  -- Do not attach an arbitrary first Person when an identifier matches several.
  if pg_catalog.cardinality(people_ids) = 1 and known_person_id is null
    and not exists(select 1 from app.company_suppressions as suppression
      where suppression.company_id = p_company_id and suppression.person_id = people_ids[1]) then
    update app.company_suppressions as suppression set person_id = people_ids[1] where suppression.id = target_id;
  end if;
  insert into app.suppression_events(suppression_id, action, reason, actor_kind, actor_member_id, occurred_at, correlation_id)
  values(target_id, event_action, p_reason, 'member'::app.actor_kind, p_actor_member_id, p_occurred_at, p_correlation_id);
  select * into cascade_result from private.cascade_company_suppression(
    p_company_id, people_ids, target_id, p_correlation_id,
    'member'::app.actor_kind, p_actor_member_id, null, p_occurred_at);
  -- The historical operand is memberships plus enrollments, kept so existing
  -- callers and pgTAP 37/38 read the same number they always did.
  return query select result_outcome, target_id,
    cascade_result.blocked_member_count + cascade_result.stopping_enrollment_count,
    cascade_result.queued_provider_stop_count;
end
$function$;

comment on function private.apply_company_suppression(uuid, uuid, uuid, text, text, text, jsonb, timestamptz, uuid) is
  'Active-Member Company suppression; canonical all-Person resolution and Company/Person/safety/descendant lock order preserve publication safety. Company-scoped from M11: another Company''s memberships and enrollments are never touched. Reason vocabulary agrees with the column''s closed list.';

-- ---------------------------------------------------------------------------
-- The worker-callable command
-- ---------------------------------------------------------------------------

-- V1-OUT-92. A webhook worker has no Member, so it cannot use the command
-- above. This one takes the provider connection as actor, accepts attributable
-- complaint evidence only, and runs the identical cascade.
--
-- Reason is `complaint` and nothing else. A bounce does NOT suppress (D7): it
-- says the address is dead, not that the person objected, and it belongs to
-- contact invalidation. There is no unsubscribe signal in V1 at all.
create function private.apply_triggered_company_suppression(
  p_provider_connection_id uuid,
  p_company_id uuid,
  p_person_id uuid,
  p_contact_method_id uuid,
  p_reason text,
  p_source_type text,
  p_source_id uuid,
  p_occurred_at timestamptz,
  p_correlation_id uuid
)
returns table (
  outcome text,
  suppression_id uuid,
  stopping_enrollment_count integer,
  queued_provider_stop_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  target_id uuid;
  normalized_address text;
  people_ids uuid[];
  refreshed_people_ids uuid[];
  effective_identifiers jsonb;
  subject record;
  aggregate_record record;
  source_row app.webhook_inbox%rowtype;
  source_provider_campaign uuid;
  source_address text;
  replay_suppression_id uuid;
  was_revoked boolean := false;
  cascade_result record;
  result_outcome text;
  event_action text;
begin
  -- The actor is the connection. A revoked or unknown one authorizes nothing.
  perform 1 from app.provider_connections as connection
  where connection.id = p_provider_connection_id
    and connection.provider = 'instantly'
    and connection.status <> 'revoked'
  for share;
  if not found then
    return query select 'actor_forbidden'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  if p_reason is distinct from 'complaint'
    or p_source_type is distinct from 'provider_event'
    or p_source_id is null
    or p_occurred_at is null
    or p_correlation_id is null
    or p_contact_method_id is null then
    return query select 'invalid_request'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  perform 1 from app.companies as company where company.id = p_company_id for no key update;
  if not found then
    return query select 'company_not_found'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  select inbox.* into source_row
  from app.webhook_inbox as inbox
  where inbox.id = p_source_id
    and inbox.provider_connection_id = p_provider_connection_id
    and inbox.provider = 'instantly'
  for share;
  if source_row.id is null
    or source_row.event_type <> 'spam_complaint'
    or pg_catalog.jsonb_typeof(source_row.payload_json) <> 'object'
    or nullif(source_row.payload_json ->> 'campaign_id', '') is null
    or private.normalize_email(source_row.payload_json ->> 'lead_email') is null then
    return query select 'source_not_attributable'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  source_address := private.normalize_email(source_row.payload_json ->> 'lead_email');
  select provider_campaign.id into source_provider_campaign
  from app.provider_object_mappings as mapping
  join app.provider_campaigns as provider_campaign
    on provider_campaign.provider_mapping_id = mapping.id
  join app.sequence_enrollments as enrollment
    on enrollment.campaign_membership_id in (
      select membership.id from app.campaign_memberships as membership
      where membership.campaign_id = provider_campaign.campaign_id
        and membership.person_id = p_person_id
    )
    and enrollment.sending_inbox_id = provider_campaign.sending_inbox_id
    and enrollment.contact_method_id = p_contact_method_id
  join app.contact_methods as contact
    on contact.id = enrollment.contact_method_id
    and contact.person_id = enrollment.person_id
  where mapping.provider_connection_id = p_provider_connection_id
    and mapping.object_type = 'campaign'
    and mapping.external_id = source_row.payload_json ->> 'campaign_id'
    and provider_campaign.company_id = p_company_id
    and provider_campaign.provider_connection_id = p_provider_connection_id
    and contact.normalized_value = source_address
  limit 1;
  if source_provider_campaign is null then
    return query select 'source_not_attributable'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  select application.suppression_id into replay_suppression_id
  from app.triggered_suppression_applications as application
  where application.source_webhook_inbox_id = p_source_id;
  if replay_suppression_id is not null then
    return query select 'already_suppressed'::text, replay_suppression_id, 0, 0;
    return;
  end if;

  -- The address is addressed by id and must belong to the named Person. No
  -- address text crosses the call; the normalized value is read here.
  select contact.normalized_value into normalized_address
  from app.contact_methods as contact
  where contact.id = p_contact_method_id
    and contact.person_id = p_person_id
    and contact.kind = 'email';
  if normalized_address is null or normalized_address is distinct from source_address then
    return query select 'person_not_found'::text, null::uuid, null::integer, null::integer;
    return;
  end if;

  effective_identifiers := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('kind', 'email', 'normalizedValue', normalized_address)
  );

  people_ids := array(
    select id
    from private.find_suppression_person_ids(p_company_id, p_person_id, effective_identifiers) as people(id)
    union select p_person_id
    order by id
  );
  perform 1 from app.people as person
  where person.id = any(people_ids) order by person.id for no key update;
  refreshed_people_ids := array(
    select id
    from private.find_suppression_person_ids(p_company_id, p_person_id, effective_identifiers) as people(id)
    union select p_person_id
    order by id
  );
  if people_ids is distinct from refreshed_people_ids then
    raise exception using errcode = '40001', message = 'suppression person identity changed';
  end if;

  for subject in
    select 'person'::text as kind, id::text as key
    from pg_catalog.unnest(people_ids) as people(id)
    union
    select 'email'::text, normalized_address
    order by kind, key
  loop
    insert into app.contact_safety_subjects(company_id, subject_kind, subject_key)
    values(p_company_id, subject.kind, subject.key)
    on conflict(company_id, subject_kind, subject_key) do nothing;
    perform 1 from app.contact_safety_subjects as safety
    where safety.company_id = p_company_id
      and safety.subject_kind = subject.kind
      and safety.subject_key = subject.key for update;
  end loop;

  perform 1 from app.candidacies as candidacy
  where exists(select 1 from app.roles as role
    where role.id = candidacy.role_id and role.company_id = p_company_id)
    and candidacy.person_id = any(people_ids) order by candidacy.id for update;
  perform 1 from app.contact_methods as contact
  where contact.person_id = any(people_ids) order by contact.id for update;
  perform 1 from app.campaign_memberships as membership
  where membership.person_id = any(people_ids) order by membership.id for update;
  perform 1 from app.sequence_enrollments as enrollment
  where enrollment.person_id = any(people_ids) order by enrollment.id for update;

  -- Recheck after the canonical safety/Person/descendant locks. Two workers
  -- applying the same inbox row cannot both append suppression history.
  select application.suppression_id into replay_suppression_id
  from app.triggered_suppression_applications as application
  where application.source_webhook_inbox_id = p_source_id;
  if replay_suppression_id is not null then
    return query select 'already_suppressed'::text, replay_suppression_id, 0, 0;
    return;
  end if;

  select suppression.id into target_id
  from app.company_suppression_identifiers as existing
  join app.company_suppressions as suppression on suppression.id = existing.suppression_id
  where existing.company_id = p_company_id
    and existing.kind = 'email'
    and existing.normalized_value = normalized_address
  order by suppression.id
  limit 1;

  if target_id is null then
    target_id := pg_catalog.gen_random_uuid();
    insert into app.company_suppressions(
      id, company_id, person_id, reason, source_type, source_id,
      created_by_actor_kind, created_by_provider_connection_id
    )
    values(
      target_id, p_company_id,
      case when pg_catalog.cardinality(people_ids) = 1 then people_ids[1] else null end,
      p_reason, p_source_type, p_source_id,
      'provider'::app.actor_kind, p_provider_connection_id
    );
    result_outcome := 'created';
    event_action := 'added';
  else
    select suppression.* into aggregate_record
    from app.company_suppressions as suppression
    where suppression.id = target_id for update;
    if not aggregate_record.is_active then
      was_revoked := true;
      update app.company_suppressions as suppression
      set is_active = true, revoked_at = null, revoked_by_member_id = null
      where suppression.id = target_id;
    end if;
    result_outcome := case when was_revoked then 'reactivated' else 'already_suppressed' end;
    event_action := case when was_revoked then 'reactivated' else 'identifier_added' end;
  end if;

  insert into app.company_suppression_identifiers(
    suppression_id, company_id, kind, raw_value, normalized_value
  )
  values(target_id, p_company_id, 'email', normalized_address, normalized_address)
  on conflict(company_id, kind, normalized_value) do nothing;

  insert into app.suppression_events(
    suppression_id, action, reason, actor_kind, actor_provider_connection_id,
    occurred_at, correlation_id
  )
  values(
    target_id, event_action, p_reason, 'provider'::app.actor_kind,
    p_provider_connection_id, p_occurred_at, p_correlation_id
  );

  insert into app.triggered_suppression_applications (
    source_webhook_inbox_id, provider_connection_id, company_id, person_id,
    contact_method_id, suppression_id, correlation_id
  ) values (
    p_source_id, p_provider_connection_id, p_company_id, p_person_id,
    p_contact_method_id, target_id, p_correlation_id
  );

  select * into cascade_result from private.cascade_company_suppression(
    p_company_id, people_ids, target_id, p_correlation_id,
    'provider'::app.actor_kind, null, p_provider_connection_id, p_occurred_at);

  return query select result_outcome, target_id,
    cascade_result.stopping_enrollment_count,
    cascade_result.queued_provider_stop_count;
end
$function$;

comment on function private.apply_triggered_company_suppression(uuid, uuid, uuid, uuid, text, text, uuid, timestamptz, uuid) is
  'Worker-only Company suppression from attributable provider complaint evidence. Reason is complaint and nothing else: a bounce says an address is dead rather than that a person objected, and V1 has no unsubscribe signal. Replay is keyed on the source observation and writes nothing.';

-- ---------------------------------------------------------------------------
-- Holds
-- ---------------------------------------------------------------------------

create function private.apply_enrollment_hold(
  p_sequence_enrollment_id uuid,
  p_cause text,
  p_source_transition_id uuid,
  p_actor_kind app.actor_kind,
  p_actor_member_id uuid,
  p_actor_provider_connection_id uuid
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  scope_row record;
begin
  select enrollment.id, membership.id as membership_id, role.company_id
  into scope_row
  from app.sequence_enrollments as enrollment
  join app.campaign_memberships as membership
    on membership.id = enrollment.campaign_membership_id
  join app.campaigns as campaign on campaign.id = membership.campaign_id
  join app.roles as role on role.id = campaign.role_id
  where enrollment.id = p_sequence_enrollment_id
  for no key update of enrollment;
  if scope_row.id is null then
    return 'not_found';
  end if;

  insert into app.enrollment_holds (
    sequence_enrollment_id, company_id, campaign_membership_id, cause,
    source_transition_id, applied_by_actor_kind, applied_by_member_id,
    applied_by_provider_connection_id
  )
  values (
    p_sequence_enrollment_id, scope_row.company_id, scope_row.membership_id,
    p_cause, p_source_transition_id, p_actor_kind, p_actor_member_id,
    p_actor_provider_connection_id
  )
  on conflict do nothing;
  if found then
    return 'applied';
  end if;
  return 'already_held';
end
$function$;

-- Clearing names one cause and touches one row. It cannot lift a terminal
-- intent, and it cannot reach a different cause even by accident: the update
-- predicate is the cause, and the terminal check on the table refuses the write
-- regardless of what this function believes.
create function private.clear_enrollment_hold(
  p_sequence_enrollment_id uuid,
  p_cause text,
  p_actor_member_id uuid
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if p_cause in ('suppression', 'manual', 'archive') then
    return 'cause_not_clearable';
  end if;
  update app.enrollment_holds as hold
  set cleared_at = pg_catalog.transaction_timestamp(),
    cleared_by_member_id = p_actor_member_id
  where hold.sequence_enrollment_id = p_sequence_enrollment_id
    and hold.cause = p_cause
    and hold.cleared_at is null;
  if found then
    return 'cleared';
  end if;
  return 'not_held';
end
$function$;

-- Display projection with a deterministic priority, never a stored column. No
-- cause overwrites another; this only decides which one a screen names first.
create function private.enrollment_paused_reason(p_sequence_enrollment_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select hold.cause
  from app.enrollment_holds as hold
  where hold.sequence_enrollment_id = p_sequence_enrollment_id
    and hold.cleared_at is null
  order by case hold.cause
      when 'suppression' then 0
      when 'archive' then 1
      when 'manual' then 2
      when 'mailbox_unusable' then 3
      when 'mailbox_health' then 4
      when 'replied_on_other_role' then 5
    end,
    hold.applied_at,
    hold.id
  limit 1;
$function$;

comment on function private.enrollment_paused_reason(uuid) is
  'Deterministic display priority across coexisting holds. A projection only: it neither clears nor ranks away any other active cause, and Role pause is read from the campaign rather than from here.';

-- ---------------------------------------------------------------------------
-- Fenced readback writers
-- ---------------------------------------------------------------------------

create function private.enrollment_resume_is_eligible(p_transition_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from app.enrollment_control_transitions as transition
    join app.sequence_enrollments as enrollment
      on enrollment.id = transition.sequence_enrollment_id
    join app.campaign_memberships as membership
      on membership.id = enrollment.campaign_membership_id
    join app.campaigns as campaign on campaign.id = membership.campaign_id
    join app.roles as role on role.id = campaign.role_id
    join app.companies as company on company.id = role.company_id
    join app.sending_inboxes as inbox on inbox.id = enrollment.sending_inbox_id
    join app.sending_domains as domain on domain.id = inbox.sending_domain_id
      and domain.role_id = role.id
    join app.contact_methods as contact on contact.id = enrollment.contact_method_id
      and contact.person_id = enrollment.person_id
    join app.provider_campaigns as provider_campaign
      on provider_campaign.id = transition.provider_campaign_id
      and provider_campaign.campaign_id = campaign.id
      and provider_campaign.sending_inbox_id = inbox.id
    join app.provider_connections as connection
      on connection.id = provider_campaign.provider_connection_id
    where transition.id = p_transition_id
      and transition.kind = 'resume'
      and enrollment.status = 'paused'
      and enrollment.campaign_version_id = campaign.launched_version_id
      and membership.status = 'enrolled'
      and campaign.status = 'launched'
      and role.status = 'active'
      and company.status = 'active'
      and domain.retired_at is null
      and inbox.retired_at is null
      and inbox.warmup_status = 'ready'
      and inbox.health_status = 'healthy'
      and inbox.halted_at is null
      and contact.kind = 'email'
      and contact.classification = 'personal'
      and contact.verification_status = 'verified'
      and contact.invalidated_at is null
      and connection.provider = 'instantly'
      and connection.status = 'connected'
      and provider_campaign.retired_at is null
      and provider_campaign.launch_state = 'live'
      and provider_campaign.desired_state = 'active'
      and provider_campaign.observed_state = 'active'
      and not exists (
        select 1 from app.enrollment_holds as hold
        where hold.sequence_enrollment_id = transition.sequence_enrollment_id
          and hold.cleared_at is null
      )
      and not exists (
        select 1
        from app.company_suppressions as suppression
        left join app.company_suppression_identifiers as identifier
          on identifier.suppression_id = suppression.id
        where suppression.company_id = transition.company_id
          and suppression.is_active
          and (
            suppression.person_id = transition.person_id
            or (identifier.kind = 'email'
              and identifier.normalized_value = contact.normalized_value)
          )
      )
  );
$function$;

revoke all privileges on function private.enrollment_resume_is_eligible(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create function private.claim_enrollment_control_transition(
  p_transition_id uuid, p_worker_id text, p_claim_token uuid,
  p_lease_seconds integer
)
returns table (
  outcome text, transition_id uuid, kind text, cause text,
  control_generation bigint, provider_connection_id uuid,
  provider_campaign_id uuid,
  provider_campaign_external_id text,
  lead_email text, correlation_id uuid
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  owner_row app.provider_campaigns%rowtype;
  now_value timestamptz := pg_catalog.clock_timestamp();
  external_campaign text;
  address_value text;
  event_correlation uuid;
begin
  if p_transition_id is null or p_claim_token is null
    or nullif(pg_catalog.btrim(p_worker_id), '') is null
    or p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 300 then
    return query select 'invalid_request'::text, null::uuid, null::text,
      null::text, null::bigint, null::uuid, null::uuid, null::text, null::text, null::uuid;
    return;
  end if;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then
    return query select 'not_found'::text, null::uuid, null::text,
      null::text, null::bigint, null::uuid, null::uuid, null::text, null::text, null::uuid;
    return;
  end if;
  -- Provider campaign is the shared mutation owner across campaign controls,
  -- lead release, Stop and Resume. Acquire it before the transition row so all
  -- provider mutations use one parent-to-child lock order.
  select provider_campaign.* into owner_row
  from app.provider_campaigns as provider_campaign
  where provider_campaign.id = transition_row.provider_campaign_id
  for no key update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  select event.correlation_id into event_correlation
  from app.outbox_events as event where event.id = transition_row.outbox_event_id;
  if transition_row.state in ('done', 'failed', 'superseded') then
    return query select 'already_settled'::text, transition_row.id,
      transition_row.kind, transition_row.cause,
      transition_row.control_generation,
      (select campaign.provider_connection_id from app.provider_campaigns as campaign
        where campaign.id = transition_row.provider_campaign_id),
      transition_row.provider_campaign_id,
      null::text, null::text, event_correlation;
    return;
  end if;
  if transition_row.claim_token is not null
    and transition_row.lease_expires_at > now_value then
    return query select 'in_flight'::text, transition_row.id,
      transition_row.kind, transition_row.cause,
      transition_row.control_generation,
      (select campaign.provider_connection_id from app.provider_campaigns as campaign
        where campaign.id = transition_row.provider_campaign_id),
      transition_row.provider_campaign_id,
      null::text, null::text, event_correlation;
    return;
  end if;
  if transition_row.kind = 'resume'
    and not private.enrollment_resume_is_eligible(transition_row.id) then
    return query select 'ineligible'::text, transition_row.id,
      transition_row.kind, transition_row.cause,
      transition_row.control_generation, owner_row.provider_connection_id,
      transition_row.provider_campaign_id,
      null::text, null::text, event_correlation;
    return;
  end if;
  if owner_row.owner_claim_token is not null
    and owner_row.owner_lease_expires_at > now_value then
    return query select 'in_flight'::text, transition_row.id,
      transition_row.kind, transition_row.cause,
      transition_row.control_generation, owner_row.provider_connection_id,
      transition_row.provider_campaign_id,
      null::text, null::text, event_correlation;
    return;
  end if;
  select mapping.external_id, contact.normalized_value
  into external_campaign, address_value
  from app.provider_campaigns as provider_campaign
  join app.provider_object_mappings as mapping
    on mapping.id = provider_campaign.provider_mapping_id
    and mapping.provider_connection_id = provider_campaign.provider_connection_id
    and mapping.object_type = 'campaign'
  join app.contact_methods as contact
    on contact.id = transition_row.contact_method_id
    and contact.person_id = transition_row.person_id
  where provider_campaign.id = transition_row.provider_campaign_id;
  if external_campaign is null or address_value is null then
    return query select 'scope_unavailable'::text, transition_row.id,
      transition_row.kind, transition_row.cause,
      transition_row.control_generation,
      (select campaign.provider_connection_id from app.provider_campaigns as campaign
        where campaign.id = transition_row.provider_campaign_id),
      transition_row.provider_campaign_id,
      null::text, null::text, event_correlation;
    return;
  end if;
  update app.provider_campaigns as provider_campaign
  set owner_claim_token = p_claim_token,
    owner_claim_generation = coalesce(owner_row.owner_claim_generation, 0) + 1,
    owner_lease_expires_at = now_value
      + pg_catalog.make_interval(secs => p_lease_seconds),
    updated_at = now_value
  where provider_campaign.id = owner_row.id;
  update app.enrollment_control_transitions as transition
  set state = 'running', claimed_by = pg_catalog.btrim(p_worker_id),
    claim_token = p_claim_token,
    lease_expires_at = now_value + pg_catalog.make_interval(secs => p_lease_seconds)
  where transition.id = transition_row.id;
  return query select 'claimed'::text, transition_row.id,
    transition_row.kind, transition_row.cause,
    transition_row.control_generation,
    (select campaign.provider_connection_id from app.provider_campaigns as campaign
      where campaign.id = transition_row.provider_campaign_id),
    transition_row.provider_campaign_id,
    external_campaign, address_value,
    event_correlation;
end
$function$;

create function private.mark_enrollment_control_dispatched(
  p_transition_id uuid, p_claim_token uuid
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
begin
  update app.enrollment_control_transitions as transition
  set dispatched_at = pg_catalog.clock_timestamp()
  where transition.id = p_transition_id
    and transition.state = 'running'
    and transition.claim_token = p_claim_token
    and transition.lease_expires_at > pg_catalog.clock_timestamp();
  if found then return 'dispatched'; end if;
  return 'stale_claim';
end
$function$;

create function private.release_enrollment_control_claim(
  p_transition_id uuid, p_claim_token uuid
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then return 'stale_claim'; end if;
  perform 1 from app.provider_campaigns as provider_campaign
  where provider_campaign.id = transition_row.provider_campaign_id
  for no key update;
  update app.enrollment_control_transitions as transition
  set state = case when transition.dispatched_at is null then 'pending' else 'ambiguous' end,
    claimed_by = null, claim_token = null, lease_expires_at = null
  where transition.id = p_transition_id
    and transition.claim_token = p_claim_token
    and transition.state = 'running';
  if found then
    update app.provider_campaigns as provider_campaign
    set owner_claim_token = null, owner_claim_generation = null,
      owner_lease_expires_at = null,
      updated_at = pg_catalog.clock_timestamp()
    where provider_campaign.id = transition_row.provider_campaign_id
      and provider_campaign.owner_claim_token = p_claim_token;
    return 'released';
  end if;
  return 'stale_claim';
end
$function$;

revoke all privileges on function
  private.claim_enrollment_control_transition(uuid, text, uuid, integer),
  private.mark_enrollment_control_dispatched(uuid, uuid),
  private.release_enrollment_control_claim(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- A stop completes only on proof about THIS transition's provider campaign.
--
-- What does not confirm, each of which has been observed to look like success:
--   * absence of sends -- proves nothing was observed, not that nothing will be;
--   * a stale interest status from an earlier hold;
--   * a campaign-level Completed, which says nothing about one lead;
--   * evidence about a different provider campaign;
--   * anything at all while an add for this enrollment is still unresolved,
--     because a lead that may yet be created cannot have been stopped.
create function private.record_enrollment_stopped(
  p_transition_id uuid,
  p_claim_token uuid,
  p_control_generation bigint,
  p_scoped_readback jsonb
)
returns table (outcome text, unconfirmed_attempts integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  owner_row app.provider_campaigns%rowtype;
  readback_scope text;
  readback_campaign uuid;
  readback_interest integer;
  readback_state text;
  readback_observed_at timestamptz;
  confirmed boolean := false;
  attempts integer;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then
    return query select 'not_found'::text, null::integer;
    return;
  end if;
  select provider_campaign.* into owner_row
  from app.provider_campaigns as provider_campaign
  where provider_campaign.id = transition_row.provider_campaign_id
  for no key update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.kind <> 'stop' then
    return query select 'not_a_stop'::text, null::integer;
    return;
  end if;
  if transition_row.state in ('done', 'failed', 'superseded') then
    return query select 'already_settled'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  -- The fence is the transition's own generation, so a readback produced for an
  -- earlier control of the same enrollment cannot settle a later one.
  if transition_row.control_generation is distinct from p_control_generation then
    return query select 'stale_generation'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if transition_row.claim_token is distinct from p_claim_token
    or transition_row.lease_expires_at <= pg_catalog.clock_timestamp() then
    return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if owner_row.owner_claim_token is distinct from p_claim_token
    or owner_row.owner_lease_expires_at <= pg_catalog.clock_timestamp() then
    return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  if p_scoped_readback is null
    or pg_catalog.jsonb_typeof(p_scoped_readback) <> 'object'
    or p_scoped_readback ->> 'providerCampaignId' is null
    or p_scoped_readback ->> 'scope' is null
    or p_scoped_readback ->> 'observedAt' is null then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  begin
    readback_scope := p_scoped_readback ->> 'scope';
    readback_campaign := (p_scoped_readback ->> 'providerCampaignId')::uuid;
    readback_interest := (p_scoped_readback ->> 'leadInterestStatus')::integer;
    readback_state := p_scoped_readback ->> 'leadState';
    readback_observed_at := (p_scoped_readback ->> 'observedAt')::timestamptz;
  exception when invalid_text_representation or datetime_field_overflow then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end;

  if readback_scope not in ('lead', 'campaign') then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  -- Explicit provider campaign scope is mandatory in the evidence too, not only
  -- in the request.
  if readback_campaign is distinct from transition_row.provider_campaign_id then
    return query select 'scope_mismatch'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  -- An unresolved add retains liability. M10 defines `not_observed` as exactly
  -- that state: it carries no settlement evidence, so the add may yet have been
  -- performed. Cancellation cannot finish over it.
  if exists (
    select 1
    from app.send_release_batch_members as batch_member
    where batch_member.sequence_enrollment_id = transition_row.sequence_enrollment_id
      and batch_member.outcome = 'not_observed'
  ) then
    return query select 'pending_add_unresolved'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  -- The documented stop signal, and the only unambiguous one.
  if readback_interest = -1 and readback_scope = 'lead'
    and transition_row.dispatched_at is not null
    and readback_observed_at >= transition_row.dispatched_at then
    confirmed := true;
  -- A corroborated per-lead stopped/completed state also confirms, but only
  -- from a lead-scoped read taken after this control was dispatched. A
  -- campaign-scoped Completed is the generic case that must not confirm.
  elsif readback_scope = 'lead'
    and readback_state in ('stopped', 'completed')
    and transition_row.dispatched_at is not null
    and readback_observed_at >= transition_row.dispatched_at then
    confirmed := true;
  end if;

  if confirmed then
    update app.enrollment_control_transitions as transition
    set state = 'done',
      resolution = 'confirmed',
      observed_interest_status = readback_interest,
      observed_lead_state = readback_state,
      observed_scope = readback_scope,
      readback_at = readback_observed_at,
      claimed_by = null,
      claim_token = null,
      lease_expires_at = null,
      settled_at = pg_catalog.transaction_timestamp()
    where transition.id = p_transition_id;

    update app.provider_campaigns as provider_campaign
    set owner_claim_token = null, owner_claim_generation = null,
      owner_lease_expires_at = null,
      updated_at = pg_catalog.transaction_timestamp()
    where provider_campaign.id = transition_row.provider_campaign_id
      and provider_campaign.owner_claim_token = p_claim_token;

    update app.sequence_enrollments as enrollment
    set status = case
        when exists (
          select 1 from app.enrollment_holds as hold
          where hold.sequence_enrollment_id = transition_row.sequence_enrollment_id
            and hold.cause = 'suppression' and hold.cleared_at is null
        ) then 'suppressed'::app.sequence_status
        when transition_row.cause in ('manual', 'archive', 'reply')
          then 'stopped'::app.sequence_status
        else 'paused'::app.sequence_status
      end,
      completed_at = case
        when transition_row.cause in ('suppression', 'manual', 'archive', 'reply')
          or exists (
            select 1 from app.enrollment_holds as hold
            where hold.sequence_enrollment_id = transition_row.sequence_enrollment_id
              and hold.cause = 'suppression' and hold.cleared_at is null
          ) then pg_catalog.transaction_timestamp()
        else enrollment.completed_at
      end,
      paused_at = case
        when transition_row.cause in (
          'mailbox_unusable', 'mailbox_health', 'replied_on_other_role'
        ) then pg_catalog.transaction_timestamp()
        else enrollment.paused_at
      end,
      updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = transition_row.sequence_enrollment_id
      and enrollment.status = 'stopping';

    return query select 'stopped'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  -- Evidence is retained even when it proves nothing: the next reconcile needs
  -- to know what was already seen.
  update app.enrollment_control_transitions as transition
  set observed_interest_status = readback_interest,
    observed_lead_state = readback_state,
    observed_scope = readback_scope,
    readback_at = readback_observed_at,
    unconfirmed_attempts = transition.unconfirmed_attempts + 1
  where transition.id = p_transition_id
  returning transition.unconfirmed_attempts into attempts;

  -- Two unsuccessful reconciles raise an operator task. The transition stays
  -- open and liability is retained: keep reading.
  if attempts >= 2 then
    perform private.raise_operator_task(
      'sending_attention',
      'enrollment_stop_unconfirmed:' || p_transition_id::text,
      'sequence_enrollment',
      transition_row.sequence_enrollment_id,
      'stop_unconfirmed'
    );
  end if;

  return query select 'unconfirmed'::text, attempts;
end
$function$;

comment on function private.record_enrollment_stopped(uuid, uuid, bigint, jsonb) is
  'Settles a stop only on lead-scoped proof about this transition''s own provider campaign. Absent sends, a stale interest status, a campaign-level Completed, another campaign''s evidence and an unresolved add each leave it open. Two unsuccessful readbacks raise an operator task and retain liability.';

create function private.record_enrollment_resumed(
  p_transition_id uuid,
  p_claim_token uuid,
  p_control_generation bigint,
  p_scoped_readback jsonb
)
returns table (outcome text, unconfirmed_attempts integer)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  owner_row app.provider_campaigns%rowtype;
  readback_campaign uuid;
  readback_scope text;
  readback_state text;
  readback_interest integer;
  readback_observed_at timestamptz;
  attempts integer;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then
    return query select 'not_found'::text, null::integer;
    return;
  end if;
  select provider_campaign.* into owner_row
  from app.provider_campaigns as provider_campaign
  where provider_campaign.id = transition_row.provider_campaign_id
  for no key update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.kind <> 'resume' then
    return query select 'not_a_resume'::text, null::integer;
    return;
  end if;
  if transition_row.state in ('done', 'failed', 'superseded') then
    return query select 'already_settled'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if transition_row.control_generation is distinct from p_control_generation then
    return query select 'stale_generation'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if transition_row.claim_token is distinct from p_claim_token
    or transition_row.lease_expires_at <= pg_catalog.clock_timestamp() then
    return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if owner_row.owner_claim_token is distinct from p_claim_token
    or owner_row.owner_lease_expires_at <= pg_catalog.clock_timestamp() then
    return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if p_scoped_readback is null
    or pg_catalog.jsonb_typeof(p_scoped_readback) <> 'object'
    or p_scoped_readback ->> 'providerCampaignId' is null
    or p_scoped_readback ->> 'scope' is null
    or p_scoped_readback ->> 'observedAt' is null then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  begin
    readback_campaign := (p_scoped_readback ->> 'providerCampaignId')::uuid;
    readback_scope := p_scoped_readback ->> 'scope';
    readback_state := p_scoped_readback ->> 'leadState';
    readback_interest := (p_scoped_readback ->> 'leadInterestStatus')::integer;
    readback_observed_at := (p_scoped_readback ->> 'observedAt')::timestamptz;
  exception when invalid_text_representation or datetime_field_overflow then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end;
  if readback_campaign is distinct from transition_row.provider_campaign_id then
    return query select 'scope_mismatch'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  -- A provider readback is evidence, never authorization. Resume rechecks the
  -- complete local eligibility snapshot after taking the transition lock.
  if not private.enrollment_resume_is_eligible(transition_row.id) then
    return query select 'ineligible'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  if readback_scope = 'lead' and readback_state = 'active'
    and readback_interest is null
    and transition_row.dispatched_at is not null
    and readback_observed_at >= transition_row.dispatched_at then
    update app.enrollment_control_transitions as transition
    set state = 'done',
      resolution = 'confirmed',
      observed_lead_state = readback_state,
      observed_interest_status = readback_interest,
      observed_scope = readback_scope,
      readback_at = readback_observed_at,
      claimed_by = null,
      claim_token = null,
      lease_expires_at = null,
      settled_at = pg_catalog.transaction_timestamp()
    where transition.id = p_transition_id;
    update app.provider_campaigns as provider_campaign
    set owner_claim_token = null, owner_claim_generation = null,
      owner_lease_expires_at = null,
      updated_at = pg_catalog.transaction_timestamp()
    where provider_campaign.id = transition_row.provider_campaign_id
      and provider_campaign.owner_claim_token = p_claim_token;
    update app.sequence_enrollments as enrollment
    set status = 'active'::app.sequence_status,
      resumed_at = pg_catalog.transaction_timestamp(),
      updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = transition_row.sequence_enrollment_id
      and enrollment.status = 'paused';
    return query select 'resumed'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  update app.enrollment_control_transitions as transition
  set observed_lead_state = readback_state,
    observed_interest_status = readback_interest,
    observed_scope = readback_scope,
    readback_at = readback_observed_at,
    unconfirmed_attempts = transition.unconfirmed_attempts + 1
  where transition.id = p_transition_id
  returning transition.unconfirmed_attempts into attempts;
  return query select 'unconfirmed'::text, attempts;
end
$function$;

-- Recovery finds durable intent that no live control request is carrying --
-- including intent whose request M9 abandoned because a Pause superseded its
-- campaign generation. It reads only; re-enqueueing belongs to the worker
-- change that owns the provider effect key.
create function private.list_enrollment_control_recovery(p_limit integer)
returns table (
  transition_id uuid,
  sequence_enrollment_id uuid,
  provider_campaign_id uuid,
  kind text,
  cause text,
  control_generation bigint,
  unconfirmed_attempts integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    transition.id,
    transition.sequence_enrollment_id,
    transition.provider_campaign_id,
    transition.kind,
    transition.cause,
    transition.control_generation,
    transition.unconfirmed_attempts
  from app.enrollment_control_transitions as transition
  -- Both predicates name the TERMINAL states rather than the live ones. A
  -- reader that lists what it recognises drops what it does not, and here that
  -- would be durable safety intent going quietly unrecovered; naming the
  -- terminal states instead makes an unfamiliar state read as still open, which
  -- is the direction that waits rather than the direction that forgets.
  where transition.state not in ('done', 'failed', 'superseded')
    and not exists (
      select 1
      from app.provider_campaign_control_requests as control_request
      where control_request.subject_kind = 'enrollment_control_transition'
        and control_request.subject_id = transition.id
        and control_request.state not in ('settled', 'abandoned')
    )
  order by transition.created_at, transition.id
  limit least(coalesce(p_limit, 50), 500);
$function$;

comment on function private.list_enrollment_control_recovery(integer) is
  'Durable control intent no live request is carrying, including intent whose control request was abandoned when a Pause superseded its campaign generation. The transition is retained as the safety intent while recovery replaces only the derived request. Because the provider effect key is derived from the transition subject, a completed effect is reclaimed in reconcile mode and is never performed twice.';

-- ---------------------------------------------------------------------------
-- Grants, RLS and backup classification
-- ---------------------------------------------------------------------------

-- The SELECT grant alone is not enough. With row level security on and no
-- policy, provena_backup reads zero rows and the backup exports an empty table
-- without erroring, which is worse than failing.
alter table app.enrollment_control_transitions enable row level security;
revoke all privileges on table app.enrollment_control_transitions
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.enrollment_control_transitions to provena_backup;
create policy enrollment_control_transitions_backup_select
  on app.enrollment_control_transitions
  as permissive for select to provena_backup using (true);

alter table app.enrollment_holds enable row level security;
revoke all privileges on table app.enrollment_holds
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.enrollment_holds to provena_backup;
create policy enrollment_holds_backup_select on app.enrollment_holds
  as permissive for select to provena_backup using (true);

alter table app.triggered_suppression_applications enable row level security;
revoke all privileges on table app.triggered_suppression_applications
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant select on table app.triggered_suppression_applications to provena_backup;
create policy triggered_suppression_applications_backup_select
  on app.triggered_suppression_applications
  as permissive for select to provena_backup using (true);

revoke all privileges on function
  private.cascade_company_suppression(uuid, uuid[], uuid, uuid, app.actor_kind, uuid, uuid, timestamptz),
  private.append_enrollment_control_event(uuid, uuid),
  private.guard_enrollment_control_transition(),
  private.guard_enrollment_hold()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

revoke all privileges on function
  private.apply_triggered_company_suppression(uuid, uuid, uuid, uuid, text, text, uuid, timestamptz, uuid),
  private.apply_enrollment_hold(uuid, text, uuid, app.actor_kind, uuid, uuid),
  private.clear_enrollment_hold(uuid, text, uuid),
  private.enrollment_paused_reason(uuid),
  private.claim_enrollment_control_transition(uuid, text, uuid, integer),
  private.mark_enrollment_control_dispatched(uuid, uuid),
  private.release_enrollment_control_claim(uuid, uuid),
  private.record_enrollment_stopped(uuid, uuid, bigint, jsonb),
  private.record_enrollment_resumed(uuid, uuid, bigint, jsonb),
  private.list_enrollment_control_recovery(integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- Worker-only. The Member commands over these stores are migration 13; nothing
-- in the web app can reach them today.
grant execute on function
  private.apply_triggered_company_suppression(uuid, uuid, uuid, uuid, text, text, uuid, timestamptz, uuid),
  private.apply_enrollment_hold(uuid, text, uuid, app.actor_kind, uuid, uuid),
  private.clear_enrollment_hold(uuid, text, uuid),
  private.enrollment_paused_reason(uuid),
  private.record_enrollment_stopped(uuid, uuid, bigint, jsonb),
  private.record_enrollment_resumed(uuid, uuid, bigint, jsonb),
  private.list_enrollment_control_recovery(integer)
to provena_worker;

-- ---------------------------------------------------------------------------
-- Ordinal queue ownership, fencing, settlement and durable recovery

alter table app.enrollment_control_transitions
  drop constraint enrollment_control_transitions_failure_check,
  add column control_request_id uuid
    references app.provider_campaign_control_requests(id) on delete restrict,
  add column owner_claim_generation bigint,
  add column effect_claim_token uuid,
  add column effect_claim_generation bigint,
  add column claim_mode text,
  add column recovery_attempts integer not null default 0,
  add column recovery_reason text,
  add column recovery_not_before timestamptz,
  add constraint enrollment_control_transitions_control_request_key
    unique (control_request_id),
  add constraint enrollment_control_transitions_queue_claim_check check ((
    (claim_token is null and owner_claim_generation is null
      and effect_claim_token is null and effect_claim_generation is null
      and claim_mode is null)
    or (claim_token is not null and owner_claim_generation >= 1
      and effect_claim_token is not null and effect_claim_generation >= 1
      and claim_mode in ('perform', 'reconcile'))
  ) is true),
  add constraint enrollment_control_transitions_recovery_check check ((
    (recovery_reason is null and recovery_not_before is null)
    or (recovery_reason in ('ineligible', 'scope_unavailable')
      and recovery_not_before is not null)
  ) is true),
  add constraint enrollment_control_transitions_failure_check check ((
    (state = 'failed' and failure_code is not null)
    or (state = 'ambiguous'
      and failure_code = 'provider_rejected_permanently')
    or (state not in ('failed', 'ambiguous') and failure_code is null)
    or (state = 'ambiguous' and failure_code is null)
  ) is true);

comment on column app.enrollment_control_transitions.control_request_id is
  'Current M9 ordinal-lane request. A settled or abandoned attempt is replaced under the transition lock; the transition remains the durable safety intent.';
comment on column app.enrollment_control_transitions.claim_mode is
  'M9 effect claim mode. perform permits one provider mutation; reconcile permits readback only.';
comment on column app.enrollment_control_transitions.recovery_not_before is
  'Durable bounded recovery deferral for repairable deterministic outcomes. Direct event replay still re-evaluates immediately; the scheduled inventory observes this timestamp.';

-- Suppression supersedes Resume from inside the existing transition update.
-- Do not merely clear the transition token: that strands the M9 request and
-- provider owner ahead of the mandatory Stop. The cascade already holds the
-- enrollment and transition locks, so this trigger continues the single M11
-- order through request then provider. A queued, undispatched Resume is simply
-- abandoned; a claimed Resume is settled as not-dispatched or ambiguous with
-- its exact persisted owner/effect fences.
create or replace function private.guard_enrollment_control_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  request_row app.provider_campaign_control_requests%rowtype;
  settled record;
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'Enrollment control transitions are append-only.';
  end if;
  if new.id is distinct from old.id
    or new.sequence_enrollment_id is distinct from old.sequence_enrollment_id
    or new.provider_campaign_id is distinct from old.provider_campaign_id
    or new.campaign_id is distinct from old.campaign_id
    or new.role_id is distinct from old.role_id
    or new.company_id is distinct from old.company_id
    or new.campaign_membership_id is distinct from old.campaign_membership_id
    or new.person_id is distinct from old.person_id
    or new.contact_method_id is distinct from old.contact_method_id
    or new.kind is distinct from old.kind
    or new.cause is distinct from old.cause
    or new.control_generation is distinct from old.control_generation
    or new.desired_target is distinct from old.desired_target
    or new.request_hash is distinct from old.request_hash
    or new.actor_kind is distinct from old.actor_kind
    or new.actor_member_id is distinct from old.actor_member_id
    or new.actor_provider_connection_id is distinct from old.actor_provider_connection_id
    or new.created_at is distinct from old.created_at then
    raise exception using errcode = '23514',
      message = 'Enrollment control transition inputs are immutable.';
  end if;
  if old.state in ('done', 'failed', 'superseded')
    and new.state is distinct from old.state then
    raise exception using errcode = '23514',
      message = 'Enrollment control transition is already settled.';
  end if;

  if old.kind = 'resume' and old.state not in ('done', 'failed', 'superseded')
    and new.state = 'superseded' and old.control_request_id is not null then
    select request.* into request_row
    from app.provider_campaign_control_requests as request
    where request.id = old.control_request_id for update;

    if request_row.state = 'queued' then
      update app.provider_campaign_control_requests as request
      set state = 'abandoned', updated_at = pg_catalog.transaction_timestamp()
      where request.id = request_row.id;
    elsif request_row.state = 'claimed' then
      if old.claim_token is null
        or request_row.claim_token is distinct from old.claim_token
        or request_row.claim_generation is distinct from old.owner_claim_generation then
        raise exception using errcode = '55000',
          message = 'Claimed Resume queue fence is inconsistent.';
      end if;
      select * into settled from private.settle_provider_campaign_control(
        request_row.id, old.claim_token, old.owner_claim_generation,
        old.effect_claim_token, old.effect_claim_generation,
        case when old.dispatched_at is null then 'not_dispatched' else 'ambiguous' end,
        case when old.dispatched_at is null then 'not_dispatched' else 'provider_unknown' end,
        null
      );
      if settled.outcome <> 'settled' then
        raise exception using errcode = '55000',
          message = 'Claimed Resume could not be fenced before mandatory Stop.';
      end if;
    end if;

    new.claimed_by := null;
    new.claim_token := null;
    new.lease_expires_at := null;
    new.owner_claim_generation := null;
    new.effect_claim_token := null;
    new.effect_claim_generation := null;
    new.claim_mode := null;
  end if;
  return new;
end
$function$;

create function private.ensure_enrollment_control_request(p_transition_id uuid)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  request_row app.provider_campaign_control_requests%rowtype;
  provider_generation bigint;
  request_id uuid;
  enqueue_result record;
begin
  -- M11 lock order: enrollment (when needed), transition, control request,
  -- provider campaign. This helper starts at transition because it never locks
  -- an enrollment. No M11 path holds a later lock while requesting an earlier.
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.id is null then return null; end if;

  if transition_row.control_request_id is not null then
    select request.* into request_row
    from app.provider_campaign_control_requests as request
    where request.id = transition_row.control_request_id;
    if request_row.id is not null
      and request_row.state in ('queued', 'claimed') then
      return request_row.id;
    end if;
  end if;

  select campaign.desired_generation into provider_generation
  from app.provider_campaigns as campaign
  where campaign.id = transition_row.provider_campaign_id;
  if provider_generation is null then return null; end if;

  request_id := pg_catalog.gen_random_uuid();
  select * into enqueue_result
  from private.enqueue_provider_campaign_control(
    request_id, transition_row.provider_campaign_id,
    'enrollment_control_transition', transition_row.id,
    case transition_row.kind when 'stop' then 'lead_stop' else 'lead_resume' end,
    transition_row.request_hash, provider_generation
  );
  if enqueue_result.outcome <> 'enqueued' then return null; end if;

  update app.enrollment_control_transitions as transition
  set control_request_id = request_id
  where transition.id = transition_row.id;
  return request_id;
end
$function$;

create or replace function private.append_enrollment_control_event(
  p_transition_id uuid, p_correlation_id uuid
)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  event_id uuid;
  event_name text;
  request_id uuid;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.id is null or p_correlation_id is null then
    raise exception using errcode = '22023',
      message = 'Enrollment control event input is invalid.';
  end if;

  request_id := private.ensure_enrollment_control_request(transition_row.id);
  if request_id is null then
    raise exception using errcode = '55000',
      message = 'Enrollment control request could not be queued.';
  end if;
  if transition_row.outbox_event_id is not null then
    return transition_row.outbox_event_id;
  end if;

  event_id := pg_catalog.gen_random_uuid();
  event_name := case transition_row.kind
    when 'stop' then 'provena/enrollment.stop.requested.v1'
    else 'provena/enrollment.resume.requested.v1'
  end;
  insert into app.outbox_events(
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id
  ) values (
    event_id, 'enrollment_control_transition', transition_row.id, event_name,
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', null, 'outboxEventId', event_id,
      'companyId', transition_row.company_id, 'roleId', transition_row.role_id,
      'candidacyId', null, 'recordId', transition_row.id
    ), 1, event_name || ':' || transition_row.id::text, p_correlation_id
  );
  update app.enrollment_control_transitions as transition
  set outbox_event_id = event_id where transition.id = transition_row.id;
  return event_id;
end
$function$;

create function private.claim_enrollment_control_request(
  p_transition_id uuid, p_worker_id text, p_owner_token uuid,
  p_effect_token uuid, p_lease_seconds integer
)
returns table(
  outcome text, transition_id uuid, kind text, cause text,
  control_generation bigint, control_request_id uuid,
  owner_generation bigint, effect_claim_token uuid,
  effect_generation bigint, claim_mode text,
  provider_connection_id uuid, provider_campaign_id uuid,
  provider_campaign_external_id text, lead_email text, correlation_id uuid
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  enrollment_id uuid;
  queue_claim record;
  request_id uuid;
  external_campaign text;
  address_value text;
  event_correlation uuid;
begin
  if p_transition_id is null or p_owner_token is null or p_effect_token is null
    or nullif(pg_catalog.btrim(p_worker_id), '') is null
    or p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 300 then
    return query select 'invalid_request'::text, null::uuid, null::text, null::text,
      null::bigint, null::uuid, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, null::uuid, null::text, null::text, null::uuid;
    return;
  end if;

  select transition.sequence_enrollment_id into enrollment_id
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if enrollment_id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text,
      null::bigint, null::uuid, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, null::uuid, null::text, null::text, null::uuid;
    return;
  end if;

  -- Every M11 path that needs both locks takes enrollment before transition.
  -- Suppression and settlement use this order too, so mandatory safety intent
  -- never depends on a deadlock victim retry.
  perform 1 from app.sequence_enrollments as enrollment
  where enrollment.id = enrollment_id for update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.id is null then
    return query select 'not_found'::text, null::uuid, null::text, null::text,
      null::bigint, null::uuid, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, null::uuid, null::text, null::text, null::uuid;
    return;
  end if;
  if transition_row.state in ('done', 'failed', 'superseded') then
    return query select 'already_settled'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      transition_row.control_request_id, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;
  if transition_row.failure_code = 'provider_rejected_permanently' then
    return query select 'operator_required'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      transition_row.control_request_id, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;
  if transition_row.claim_token is not null
    and transition_row.lease_expires_at > pg_catalog.clock_timestamp() then
    return query select 'in_flight'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      transition_row.control_request_id, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;
  if transition_row.kind = 'resume'
    and not private.enrollment_resume_is_eligible(transition_row.id) then
    update app.enrollment_control_transitions as transition
    set recovery_attempts = transition.recovery_attempts + 1,
      recovery_reason = 'ineligible',
      recovery_not_before = pg_catalog.clock_timestamp()
        + interval '1 minute'
          * least(transition.recovery_attempts + 1, 15)
    where transition.id = transition_row.id;
    return query select 'ineligible'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      transition_row.control_request_id, null::bigint, null::uuid, null::bigint,
      null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;

  request_id := private.ensure_enrollment_control_request(transition_row.id);
  if request_id is null then
    update app.enrollment_control_transitions as transition
    set recovery_attempts = transition.recovery_attempts + 1,
      recovery_reason = 'scope_unavailable',
      recovery_not_before = pg_catalog.clock_timestamp()
        + interval '1 minute'
          * least(transition.recovery_attempts + 1, 15)
    where transition.id = transition_row.id;
    return query select 'scope_unavailable'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      null::uuid, null::bigint, null::uuid, null::bigint, null::text,
      null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;

  -- Reload scope before acquiring either queue fence. A malformed transition
  -- must not strand the ordinal lane or a provider effect claim.
  select mapping.external_id, contact.normalized_value, event.correlation_id
  into external_campaign, address_value, event_correlation
  from app.provider_campaigns as campaign
  join app.provider_object_mappings as mapping
    on mapping.id = campaign.provider_mapping_id
    and mapping.provider_connection_id = campaign.provider_connection_id
    and mapping.object_type = 'campaign'
  join app.contact_methods as contact
    on contact.id = transition_row.contact_method_id
    and contact.person_id = transition_row.person_id
  left join app.outbox_events as event on event.id = transition_row.outbox_event_id
  where campaign.id = transition_row.provider_campaign_id;
  if external_campaign is null or address_value is null then
    update app.enrollment_control_transitions as transition
    set recovery_attempts = transition.recovery_attempts + 1,
      recovery_reason = 'scope_unavailable',
      recovery_not_before = pg_catalog.clock_timestamp()
        + interval '1 minute'
          * least(transition.recovery_attempts + 1, 15)
    where transition.id = transition_row.id;
    return query select 'scope_unavailable'::text, transition_row.id,
      transition_row.kind, transition_row.cause, transition_row.control_generation,
      request_id, null::bigint, null::uuid, null::bigint, null::text,
      null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, event_correlation;
    return;
  end if;

  select * into queue_claim from private.claim_provider_campaign_control(
    request_id, p_owner_token, p_effect_token, p_lease_seconds
  );
  if queue_claim.outcome <> 'claimed' then
    if queue_claim.outcome not in ('predecessor_unresolved', 'in_flight', 'stale') then
      update app.enrollment_control_transitions as transition
      set recovery_attempts = transition.recovery_attempts + 1,
        recovery_reason = 'scope_unavailable',
        recovery_not_before = pg_catalog.clock_timestamp()
          + interval '1 minute'
            * least(transition.recovery_attempts + 1, 15)
      where transition.id = transition_row.id;
    end if;
    return query select
      case queue_claim.outcome
        when 'predecessor_unresolved' then 'predecessor_unresolved'
        when 'in_flight' then 'in_flight'
        when 'stale' then 'retry'
        else 'scope_unavailable'
      end,
      transition_row.id, transition_row.kind, transition_row.cause,
      transition_row.control_generation, request_id, null::bigint, null::uuid,
      null::bigint, null::text, null::uuid, transition_row.provider_campaign_id,
      null::text, null::text, null::uuid;
    return;
  end if;

  update app.enrollment_control_transitions as transition
  set state = 'running', claimed_by = pg_catalog.btrim(p_worker_id),
    claim_token = p_owner_token, lease_expires_at = queue_claim.expires_at,
    owner_claim_generation = queue_claim.owner_generation,
    effect_claim_token = p_effect_token,
    effect_claim_generation = queue_claim.effect_generation,
    claim_mode = queue_claim.mode,
    recovery_reason = null, recovery_not_before = null
  where transition.id = transition_row.id;

  return query select 'claimed'::text, transition_row.id,
    transition_row.kind, transition_row.cause, transition_row.control_generation,
    request_id, queue_claim.owner_generation, p_effect_token,
    queue_claim.effect_generation, queue_claim.mode,
    (select campaign.provider_connection_id from app.provider_campaigns as campaign
      where campaign.id = transition_row.provider_campaign_id),
    transition_row.provider_campaign_id, external_campaign, address_value,
    event_correlation;
end
$function$;

create function private.mark_enrollment_control_request_dispatched(
  p_transition_id uuid, p_claim_token uuid
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then return 'stale_claim'; end if;

  -- Suppression and settlement both lock enrollment before transition. The
  -- eligibility recheck therefore cannot deadlock with a suppression cascade.
  perform 1 from app.sequence_enrollments as enrollment
  where enrollment.id = transition_row.sequence_enrollment_id for update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;

  if not exists (
    select 1 from app.provider_campaign_control_requests as request
    where request.id = transition_row.control_request_id
      and request.state = 'claimed'
      and request.claim_token = p_claim_token
      and request.claim_generation = transition_row.owner_claim_generation
      and request.lease_expires_at > pg_catalog.clock_timestamp()
  ) then return 'stale_claim'; end if;

  if transition_row.kind = 'resume'
    and not private.enrollment_resume_is_eligible(transition_row.id) then
    if private.settle_enrollment_control_queue(
      p_transition_id, p_claim_token, 'not_dispatched', 'not_dispatched', null
    ) = 'stale_claim' then
      return 'stale_claim';
    end if;
    update app.enrollment_control_transitions as transition
    set state = 'pending', claimed_by = null, claim_token = null,
      lease_expires_at = null, owner_claim_generation = null,
      effect_claim_token = null, effect_claim_generation = null,
      claim_mode = null,
      recovery_attempts = transition.recovery_attempts + 1,
      recovery_reason = 'ineligible',
      recovery_not_before = pg_catalog.clock_timestamp()
        + interval '1 minute'
          * least(transition.recovery_attempts + 1, 15)
    where transition.id = transition_row.id;
    return 'ineligible';
  end if;

  update app.enrollment_control_transitions as transition
  set dispatched_at = pg_catalog.clock_timestamp()
  where transition.id = transition_row.id
    and transition.state = 'running'
    and transition.claim_token = p_claim_token
    and transition.claim_mode = 'perform'
    and transition.lease_expires_at > pg_catalog.clock_timestamp();
  if found then return 'dispatched'; end if;
  return 'stale_claim';
end
$function$;

create function private.release_enrollment_control_request(
  p_transition_id uuid, p_claim_token uuid
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  request_row app.provider_campaign_control_requests%rowtype;
  effect_name text;
  effect_key text;
  released boolean;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if transition_row.id is null
    or transition_row.claim_token is distinct from p_claim_token then
    return 'stale_claim';
  end if;
  select request.* into request_row
  from app.provider_campaign_control_requests as request
  where request.id = transition_row.control_request_id for update;
  if request_row.state <> 'claimed'
    or request_row.claim_token is distinct from p_claim_token
    or request_row.claim_generation is distinct from transition_row.owner_claim_generation then
    return 'stale_claim';
  end if;

  effect_name := case request_row.operation
    when 'lead_stop' then 'instantly_lead_stop' else 'instantly_lead_resume' end;
  effect_key := 'v1|' || effect_name || '|' || transition_row.id::text;
  select private.release_provider_effect_fenced(
    'provider_effect:instantly', effect_key, transition_row.effect_claim_token,
    transition_row.effect_claim_generation
  ) into released;
  if not released then return 'stale_claim'; end if;

  update app.provider_campaign_control_requests as request
  set state = 'queued', claim_token = null, claim_generation = null,
    lease_expires_at = null, updated_at = pg_catalog.transaction_timestamp()
  where request.id = request_row.id;
  update app.provider_campaigns as campaign
  set owner_claim_token = null, owner_claim_generation = null,
    owner_lease_expires_at = null, updated_at = pg_catalog.transaction_timestamp()
  where campaign.id = transition_row.provider_campaign_id
    and campaign.owner_claim_token = p_claim_token;
  update app.enrollment_control_transitions as transition
  set state = case when transition.dispatched_at is null then 'pending' else 'ambiguous' end,
    claimed_by = null, claim_token = null, lease_expires_at = null,
    owner_claim_generation = null, effect_claim_token = null,
    effect_claim_generation = null, claim_mode = null
  where transition.id = transition_row.id;
  return 'released';
end
$function$;

create function private.enrollment_control_queue_is_current(
  p_transition_id uuid, p_claim_token uuid
)
returns boolean
language sql stable security definer set search_path = ''
as $function$
  select exists (
    select 1
    from app.enrollment_control_transitions as transition
    join app.provider_campaign_control_requests as request
      on request.id = transition.control_request_id
    where transition.id = p_transition_id
      and transition.claim_token = p_claim_token
      and transition.lease_expires_at > pg_catalog.clock_timestamp()
      and request.state = 'claimed'
      and request.claim_token = transition.claim_token
      and request.claim_generation = transition.owner_claim_generation
      and request.lease_expires_at > pg_catalog.clock_timestamp()
  );
$function$;

create function private.settle_enrollment_control_queue(
  p_transition_id uuid, p_claim_token uuid,
  p_resolution text, p_reason text, p_external_id text
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  settled record;
begin
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null
    or not private.enrollment_control_queue_is_current(p_transition_id, p_claim_token) then
    return 'stale_claim';
  end if;
  select * into settled from private.settle_provider_campaign_control(
    transition_row.control_request_id, p_claim_token,
    transition_row.owner_claim_generation, transition_row.effect_claim_token,
    transition_row.effect_claim_generation, p_resolution, p_reason, p_external_id
  );
  if settled.outcome <> 'settled' then return 'stale_claim'; end if;
  return settled.projection;
end
$function$;

create function private.record_enrollment_control_failure(
  p_transition_id uuid, p_claim_token uuid, p_error_code text,
  p_permanent boolean
)
returns text
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  projection text;
begin
  if p_error_code is null or p_error_code !~ '^[a-z0-9][a-z0-9_]{0,63}$'
    or p_permanent is null then return 'invalid_request'; end if;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then return 'not_found'; end if;
  perform 1 from app.sequence_enrollments as enrollment
  where enrollment.id = transition_row.sequence_enrollment_id for update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;
  if not private.enrollment_control_queue_is_current(p_transition_id, p_claim_token) then
    return 'stale_claim';
  end if;

  projection := private.settle_enrollment_control_queue(
    p_transition_id, p_claim_token,
    case when p_permanent then 'rejected_permanently' else 'ambiguous' end,
    case when p_permanent then 'definite_rejection' else 'provider_unknown' end,
    null
  );
  if projection = 'stale_claim' then return projection; end if;

  update app.enrollment_control_transitions as transition
  set state = case when transition.kind = 'resume' and p_permanent
      then 'failed' else 'ambiguous' end,
    resolution = case when transition.kind = 'resume' and p_permanent
      then 'unconfirmed' else transition.resolution end,
    failure_code = case when p_permanent
      then 'provider_rejected_permanently' else null end,
    settled_at = case when transition.kind = 'resume' and p_permanent
      then pg_catalog.transaction_timestamp() else null end,
    claimed_by = null, claim_token = null, lease_expires_at = null,
    owner_claim_generation = null, effect_claim_token = null,
    effect_claim_generation = null, claim_mode = null,
    recovery_attempts = case
      when p_error_code = 'resume_ineligible_after_dispatch'
        then transition.recovery_attempts + 1
      else transition.recovery_attempts end,
    recovery_reason = case
      when p_error_code = 'resume_ineligible_after_dispatch' then 'ineligible'
      when p_permanent then null else transition.recovery_reason end,
    recovery_not_before = case
      when p_error_code = 'resume_ineligible_after_dispatch'
        then pg_catalog.clock_timestamp() + interval '1 minute'
          * least(transition.recovery_attempts + 1, 15)
      when p_permanent then null else transition.recovery_not_before end
  where transition.id = transition_row.id;

  if p_permanent then
    perform private.raise_operator_task(
      'sending_attention',
      'enrollment_control_permanent:' || p_transition_id::text,
      'sequence_enrollment', transition_row.sequence_enrollment_id,
      'provider_rejected_permanently'
    );
  end if;
  return case when p_permanent then 'operator_required' else 'retry' end;
end
$function$;

create function private.record_enrollment_control_readback(
  p_transition_id uuid, p_claim_token uuid, p_control_generation bigint,
  p_scoped_readback jsonb, p_expected_kind text
)
returns table(outcome text, unconfirmed_attempts integer)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  transition_row app.enrollment_control_transitions%rowtype;
  readback_campaign uuid;
  readback_scope text;
  readback_state text;
  readback_interest integer;
  readback_observed_at timestamptz;
  confirmed boolean := false;
  attempts integer;
  queue_projection text;
begin
  if p_expected_kind not in ('stop', 'resume') then
    return query select 'invalid_request'::text, null::integer;
    return;
  end if;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id;
  if transition_row.id is null then
    return query select 'not_found'::text, null::integer;
    return;
  end if;

  -- The common suppression/settlement order is enrollment then transition.
  -- Queue settlement follows those locks and cannot request either in reverse.
  perform 1 from app.sequence_enrollments as enrollment
  where enrollment.id = transition_row.sequence_enrollment_id for update;
  select transition.* into transition_row
  from app.enrollment_control_transitions as transition
  where transition.id = p_transition_id for update;

  if transition_row.kind <> p_expected_kind then
    return query select ('not_a_' || p_expected_kind)::text, null::integer;
    return;
  end if;
  if transition_row.state in ('done', 'failed', 'superseded') then
    return query select 'already_settled'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if transition_row.control_generation is distinct from p_control_generation then
    return query select 'stale_generation'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if not private.enrollment_control_queue_is_current(p_transition_id, p_claim_token) then
    return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if p_scoped_readback is null
    or pg_catalog.jsonb_typeof(p_scoped_readback) <> 'object'
    or p_scoped_readback ->> 'providerCampaignId' is null
    or p_scoped_readback ->> 'scope' is null
    or p_scoped_readback ->> 'observedAt' is null then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  begin
    readback_campaign := (p_scoped_readback ->> 'providerCampaignId')::uuid;
    readback_scope := p_scoped_readback ->> 'scope';
    readback_state := p_scoped_readback ->> 'leadState';
    readback_interest := (p_scoped_readback ->> 'leadInterestStatus')::integer;
    readback_observed_at := (p_scoped_readback ->> 'observedAt')::timestamptz;
  exception when invalid_text_representation or datetime_field_overflow then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end;
  if readback_scope <> 'lead' then
    return query select 'readback_invalid'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  if readback_campaign is distinct from transition_row.provider_campaign_id then
    return query select 'scope_mismatch'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  if p_expected_kind = 'resume'
    and not private.enrollment_resume_is_eligible(transition_row.id) then
    perform private.record_enrollment_control_failure(
      p_transition_id, p_claim_token, 'resume_ineligible_after_dispatch', false
    );
    return query select 'ineligible'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  if p_expected_kind = 'stop' and exists (
    select 1 from app.send_release_batch_members as member
    where member.sequence_enrollment_id = transition_row.sequence_enrollment_id
      and member.outcome = 'not_observed'
  ) then
    -- Corrected M10 is the explicit fan-in for reservation cancellation: it
    -- must cancel the accepted/day-zero reservation when this Stop confirms.
    -- Until that shape lands, an unresolved add keeps M11 Stop liability open;
    -- M11 does not guess at the old settlement contract.
    perform private.record_enrollment_control_failure(
      p_transition_id, p_claim_token, 'pending_add_unresolved', false
    );
    return query select 'pending_add_unresolved'::text,
      transition_row.unconfirmed_attempts;
    return;
  end if;

  confirmed := transition_row.dispatched_at is not null
    and readback_observed_at >= transition_row.dispatched_at
    and (
      (p_expected_kind = 'stop'
        and (readback_interest = -1 or readback_state in ('stopped', 'completed')))
      or (p_expected_kind = 'resume'
        and readback_state = 'active' and readback_interest is null)
    );

  if confirmed then
    queue_projection := private.settle_enrollment_control_queue(
      p_transition_id, p_claim_token, 'confirmed', 'readback', null
    );
    if queue_projection = 'stale_claim' then
      return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
      return;
    end if;
    if queue_projection <> 'current' then
      update app.enrollment_control_transitions as transition
      set state = 'ambiguous', claimed_by = null, claim_token = null,
        lease_expires_at = null, owner_claim_generation = null,
        effect_claim_token = null, effect_claim_generation = null,
        claim_mode = null
      where transition.id = transition_row.id;
      return query select 'stale_generation'::text,
        transition_row.unconfirmed_attempts;
      return;
    end if;

    update app.enrollment_control_transitions as transition
    set state = 'done', resolution = 'confirmed', failure_code = null,
      observed_interest_status = readback_interest,
      observed_lead_state = readback_state, observed_scope = readback_scope,
      readback_at = readback_observed_at, claimed_by = null,
      claim_token = null, lease_expires_at = null,
      owner_claim_generation = null, effect_claim_token = null,
      effect_claim_generation = null, claim_mode = null,
      settled_at = pg_catalog.transaction_timestamp()
    where transition.id = transition_row.id;

    if p_expected_kind = 'resume' then
      -- This projects lead-level Resume only. Corrected M10 remains the explicit
      -- fan-in that requires fresh current-day campaign authorization before a
      -- paused campaign itself may activate; no old authorization is reused here.
      update app.sequence_enrollments as enrollment
      set status = 'active'::app.sequence_status,
        resumed_at = pg_catalog.transaction_timestamp(),
        updated_at = pg_catalog.transaction_timestamp()
      where enrollment.id = transition_row.sequence_enrollment_id
        and enrollment.status = 'paused';
      return query select 'resumed'::text, transition_row.unconfirmed_attempts;
      return;
    end if;

    update app.sequence_enrollments as enrollment
    set status = case
        when exists (
          select 1 from app.enrollment_holds as hold
          where hold.sequence_enrollment_id = transition_row.sequence_enrollment_id
            and hold.cause = 'suppression' and hold.cleared_at is null
        ) then 'suppressed'::app.sequence_status
        when transition_row.cause in ('manual', 'archive', 'reply')
          then 'stopped'::app.sequence_status
        else 'paused'::app.sequence_status
      end,
      completed_at = case
        when transition_row.cause in ('suppression', 'manual', 'archive', 'reply')
          or exists (
            select 1 from app.enrollment_holds as hold
            where hold.sequence_enrollment_id = transition_row.sequence_enrollment_id
              and hold.cause = 'suppression' and hold.cleared_at is null
          ) then pg_catalog.transaction_timestamp()
        else enrollment.completed_at end,
      paused_at = case when transition_row.cause in (
          'mailbox_unusable', 'mailbox_health', 'replied_on_other_role'
        ) then pg_catalog.transaction_timestamp() else enrollment.paused_at end,
      updated_at = pg_catalog.transaction_timestamp()
    where enrollment.id = transition_row.sequence_enrollment_id
      and enrollment.status = 'stopping';
    return query select 'stopped'::text, transition_row.unconfirmed_attempts;
    return;
  end if;

  queue_projection := private.settle_enrollment_control_queue(
    p_transition_id, p_claim_token, 'ambiguous', 'readback_mismatch', null
  );
  if queue_projection = 'stale_claim' then
    return query select 'stale_claim'::text, transition_row.unconfirmed_attempts;
    return;
  end if;
  update app.enrollment_control_transitions as transition
  set state = 'ambiguous', observed_interest_status = readback_interest,
    observed_lead_state = readback_state, observed_scope = readback_scope,
    readback_at = readback_observed_at,
    unconfirmed_attempts = transition.unconfirmed_attempts + 1,
    claimed_by = null, claim_token = null, lease_expires_at = null,
    owner_claim_generation = null, effect_claim_token = null,
    effect_claim_generation = null, claim_mode = null
  where transition.id = transition_row.id
  returning transition.unconfirmed_attempts into attempts;
  if p_expected_kind = 'stop' and attempts >= 2 then
    perform private.raise_operator_task(
      'sending_attention', 'enrollment_stop_unconfirmed:' || p_transition_id::text,
      'sequence_enrollment', transition_row.sequence_enrollment_id,
      'stop_unconfirmed'
    );
  end if;
  return query select 'unconfirmed'::text, attempts;
end
$function$;

create or replace function private.record_enrollment_stopped(
  p_transition_id uuid, p_claim_token uuid, p_control_generation bigint,
  p_scoped_readback jsonb
)
returns table(outcome text, unconfirmed_attempts integer)
language sql volatile security definer set search_path = ''
as $function$
  select * from private.record_enrollment_control_readback(
    p_transition_id, p_claim_token, p_control_generation, p_scoped_readback, 'stop'
  );
$function$;

create or replace function private.record_enrollment_resumed(
  p_transition_id uuid, p_claim_token uuid, p_control_generation bigint,
  p_scoped_readback jsonb
)
returns table(outcome text, unconfirmed_attempts integer)
language sql volatile security definer set search_path = ''
as $function$
  select * from private.record_enrollment_control_readback(
    p_transition_id, p_claim_token, p_control_generation, p_scoped_readback, 'resume'
  );
$function$;

-- Recovery includes initial queued work, expired claims, and intent whose last
-- queue attempt settled or was abandoned. A permanent Stop remains open and is
-- returned as operator_required; it is never silently marked done or retried.
drop function private.list_enrollment_control_recovery(integer);
create function private.list_enrollment_control_recovery(p_limit integer)
returns table(
  transition_id uuid, recovery_kind text
)
language sql stable security definer set search_path = ''
as $function$
  select transition.id,
    case when transition.failure_code = 'provider_rejected_permanently'
      then 'operator_required' else 'process' end
  from app.enrollment_control_transitions as transition
  left join app.provider_campaign_control_requests as request
    on request.id = transition.control_request_id
  where transition.state not in ('done', 'failed', 'superseded')
    and (
      transition.failure_code = 'provider_rejected_permanently'
      or request.id is null
      or request.state in ('queued', 'settled', 'abandoned')
      or (request.state = 'claimed'
        and request.lease_expires_at <= pg_catalog.clock_timestamp())
    )
  order by transition.created_at, transition.id
  limit least(greatest(coalesce(p_limit, 50), 1), 500);
$function$;

comment on function private.list_enrollment_control_recovery(integer) is
  'Scheduled recovery inventory for every open transition not held by a live queue claim. Permanent mandatory Stops remain visible as operator_required instead of being abandoned.';

revoke all privileges on function
  private.claim_enrollment_control_transition(uuid, text, uuid, integer),
  private.mark_enrollment_control_dispatched(uuid, uuid),
  private.release_enrollment_control_claim(uuid, uuid),
  private.ensure_enrollment_control_request(uuid),
  private.claim_enrollment_control_request(uuid, text, uuid, uuid, integer),
  private.mark_enrollment_control_request_dispatched(uuid, uuid),
  private.release_enrollment_control_request(uuid, uuid),
  private.enrollment_control_queue_is_current(uuid, uuid),
  private.settle_enrollment_control_queue(uuid, uuid, text, text, text),
  private.record_enrollment_control_failure(uuid, uuid, text, boolean),
  private.record_enrollment_control_readback(uuid, uuid, bigint, jsonb, text),
  private.list_enrollment_control_recovery(integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant execute on function
  private.claim_enrollment_control_request(uuid, text, uuid, uuid, integer),
  private.mark_enrollment_control_request_dispatched(uuid, uuid),
  private.release_enrollment_control_request(uuid, uuid),
  private.record_enrollment_control_failure(uuid, uuid, text, boolean),
  private.list_enrollment_control_recovery(integer)
to provena_worker;

-- ---------------------------------------------------------------------------
-- Independent operator and fair runnable recovery inventories

drop function private.list_enrollment_control_recovery(integer);
create function private.list_enrollment_control_recovery(p_limit integer)
returns table(
  transition_id uuid, recovery_kind text
)
language sql stable security definer set search_path = ''
as $function$
  select transition.id, 'process'::text
  from app.enrollment_control_transitions as transition
  left join app.provider_campaign_control_requests as request
    on request.id = transition.control_request_id
  where transition.state not in ('done', 'failed', 'superseded')
    and transition.failure_code is distinct from 'provider_rejected_permanently'
    and (transition.recovery_not_before is null
      or transition.recovery_not_before <= pg_catalog.clock_timestamp())
    and (
      request.id is null
      or request.state in ('queued', 'settled', 'abandoned')
      or (request.state = 'claimed'
        and request.lease_expires_at <= pg_catalog.clock_timestamp())
    )
  order by transition.recovery_attempts, transition.created_at, transition.id
  limit least(greatest(coalesce(p_limit, 50), 1), 500);
$function$;

comment on function private.list_enrollment_control_recovery(integer) is
  'Fair runnable inventory for open controls not held by a live queue claim. Permanent operator rows are excluded; repairable deterministic failures stay audit-visible with persisted bounded backoff and attempts.';

create function private.list_enrollment_control_operator_attention(p_limit integer)
returns table(transition_id uuid)
language sql stable security definer set search_path = ''
as $function$
  select transition.id
  from app.enrollment_control_transitions as transition
  where transition.state not in ('done', 'failed', 'superseded')
    and transition.failure_code = 'provider_rejected_permanently'
  order by transition.created_at, transition.id
  limit least(greatest(coalesce(p_limit, 50), 1), 500);
$function$;

comment on function private.list_enrollment_control_operator_attention(integer) is
  'Independent bounded inventory of permanent mandatory Stops that retain open operator tasks. These rows never consume runnable recovery capacity.';

revoke all privileges on function
  private.list_enrollment_control_recovery(integer),
  private.list_enrollment_control_operator_attention(integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

grant execute on function
  private.list_enrollment_control_recovery(integer),
  private.list_enrollment_control_operator_attention(integer)
to provena_worker;

-- M11 is one unshipped logical revision. MAX advances while every runtime floor
-- remains unchanged; deployment must not admit workers before composition is live.
insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260908040000', '20260908022000', null);

reset search_path;
reset role;

commit;
