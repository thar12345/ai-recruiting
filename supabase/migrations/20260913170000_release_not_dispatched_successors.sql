begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

set role provena_migrator;
set search_path = '';

-- PRO-153. Preserve every ownership claim as immutable history while making the
-- current claim explicit. Only a proven non-dispatch may append a successor.
alter table app.sending_address_ownership
  drop constraint sending_address_ownership_mailbox_address_key,
  add column predecessor_ownership_id uuid,
  add constraint sending_address_ownership_predecessor_fkey
    foreign key (predecessor_ownership_id)
    references app.sending_address_ownership(id) on delete restrict,
  add constraint sending_address_ownership_predecessor_key
    unique (predecessor_ownership_id),
  add constraint sending_address_ownership_identity_key
    unique (id, sending_inbox_id, normalized_email),
  add constraint sending_address_ownership_predecessor_self_check
    check (predecessor_ownership_id is null or predecessor_ownership_id <> id);

create table app.sending_address_current_owners (
  sending_inbox_id uuid not null,
  normalized_email text not null,
  ownership_id uuid not null unique,
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  primary key (sending_inbox_id, normalized_email),
  unique (ownership_id, sending_inbox_id, normalized_email),
  foreign key (ownership_id, sending_inbox_id, normalized_email)
    references app.sending_address_ownership(id, sending_inbox_id, normalized_email)
    on delete restrict,
  foreign key (sending_inbox_id)
    references app.sending_inboxes(id) on delete restrict,
  check (normalized_email = private.normalize_email(normalized_email))
);

insert into app.sending_address_current_owners(
  sending_inbox_id, normalized_email, ownership_id)
select ownership.sending_inbox_id, ownership.normalized_email, ownership.id
from app.sending_address_ownership as ownership;

create function private.guard_sending_address_current_owner()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '23514',
      message = 'A mailbox address current-owner pointer is never deleted.';
  end if;
  if old.sending_inbox_id is distinct from new.sending_inbox_id
    or old.normalized_email is distinct from new.normalized_email then
    raise exception using errcode = '23514',
      message = 'A mailbox address current-owner identity is immutable.';
  end if;
  if old.ownership_id is distinct from new.ownership_id
    and not exists (
      select 1 from app.sending_address_ownership as successor
      where successor.id = new.ownership_id
        and successor.predecessor_ownership_id = old.ownership_id
        and successor.sending_inbox_id = old.sending_inbox_id
        and successor.normalized_email = old.normalized_email
    ) then
    raise exception using errcode = '23514',
      message = 'A mailbox address current owner advances only to its exact successor.';
  end if;
  new.updated_at := pg_catalog.transaction_timestamp();
  return new;
end
$function$;

create trigger sending_address_current_owners_guard
before update or delete on app.sending_address_current_owners
for each row execute function private.guard_sending_address_current_owner();

create or replace function private.guard_sending_address_ownership_immutable()
returns trigger language plpgsql security definer set search_path = ''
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
    or old.predecessor_ownership_id is distinct from new.predecessor_ownership_id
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

alter table app.send_release_batch_members
  add column predecessor_batch_member_id uuid,
  add constraint send_release_batch_members_predecessor_fkey
    foreign key (predecessor_batch_member_id)
    references app.send_release_batch_members(id) on delete restrict,
  add constraint send_release_batch_members_predecessor_key
    unique (predecessor_batch_member_id),
  add constraint send_release_batch_members_predecessor_self_check
    check (predecessor_batch_member_id is null or predecessor_batch_member_id <> id),
  drop constraint send_release_batch_members_outcome_check,
  drop constraint send_release_batch_members_evidence_kind_check,
  drop constraint send_release_batch_members_not_observed_check,
  drop constraint send_release_batch_members_settled_check,
  add constraint send_release_batch_members_outcome_check check (
    outcome in ('not_observed', 'accepted', 'definitely_refused', 'not_dispatched')
  ),
  add constraint send_release_batch_members_evidence_kind_check check (
    evidence_kind is null
      or evidence_kind in ('per_item_response', 'complete_listing', 'provider_not_dispatched')
  ),
  add constraint send_release_batch_members_not_observed_check check (
    outcome <> 'not_observed'
      or (evidence_kind is null and provider_lead_id is null
        and refusal_code is null and settled_at is null)
  ),
  add constraint send_release_batch_members_not_dispatched_check check (
    outcome <> 'not_dispatched'
      or (evidence_kind = 'provider_not_dispatched'
        and provider_lead_id is null and refusal_code is null and settled_at is not null)
  ),
  add constraint send_release_batch_members_settled_check check (
    (outcome in ('accepted', 'definitely_refused', 'not_dispatched'))
      = (settled_at is not null)
  );

create or replace function private.guard_send_release_batch_member_immutable()
returns trigger language plpgsql security definer set search_path = ''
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
    or old.predecessor_batch_member_id is distinct from new.predecessor_batch_member_id
    or old.created_at is distinct from new.created_at then
    raise exception using errcode = '23514',
      message = 'A frozen release member''s inputs and predecessor are immutable.';
  end if;
  if old.outcome <> 'not_observed' and new.outcome is distinct from old.outcome then
    raise exception using errcode = '23514',
      message = 'A settled release member outcome is terminal.';
  end if;
  return new;
end
$function$;

create table app.send_release_not_dispatched_settlements (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  request_id uuid not null unique
    references app.provider_campaign_control_requests(id) on delete restrict,
  release_batch_id uuid not null unique
    references app.send_release_batches(id) on delete restrict,
  owner_token uuid not null,
  owner_generation bigint not null check (owner_generation >= 1),
  effect_token uuid not null,
  effect_generation bigint not null check (effect_generation >= 1),
  settled_at timestamptz not null default pg_catalog.transaction_timestamp()
);

alter table app.sending_address_current_owners enable row level security;
alter table app.send_release_not_dispatched_settlements enable row level security;
revoke all on table app.sending_address_current_owners,
  app.send_release_not_dispatched_settlements
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant select on table app.sending_address_current_owners,
  app.send_release_not_dispatched_settlements to provena_backup;
create policy sending_address_current_owners_backup_select
  on app.sending_address_current_owners for select to provena_backup using (true);
create policy send_release_not_dispatched_settlements_backup_select
  on app.send_release_not_dispatched_settlements for select to provena_backup using (true);

-- A proven non-dispatch removes every future send obligation, but the failed
-- add still spent its original release-day capacity. Keep that debit local to
-- the exact batch ledger day so it neither refunds that day nor follows a
-- successor into later days.
create or replace function private.sending_day_outstanding(
  p_sending_inbox_id uuid,
  p_ledger_day date
)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select
    (select pg_catalog.count(*)::integer
     from private.sending_outstanding_obligations(p_sending_inbox_id) as obligation
     where obligation.planned_day <= p_ledger_day)
    +
    (select pg_catalog.count(*)::integer
     from app.send_release_batch_members as batch_member
     inner join app.send_release_batches as batch
       on batch.id = batch_member.release_batch_id
     where batch.sending_inbox_id = p_sending_inbox_id
       and batch.ledger_day = p_ledger_day
       and batch_member.outcome = 'not_dispatched');
$function$;

comment on function private.sending_day_outstanding(uuid, date) is
  'Count of unresolved physical obligations due on or before the named day plus proven non-dispatch debits on their exact original release day. Non-dispatch removes future obligations without refunding original-day capacity.';

create or replace function private.release_members(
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
  predecessor_member_row app.send_release_batch_members%rowtype;
  predecessor_ownership_id_value uuid;
  current_ownership_id_value uuid;
  new_ownership_id_value uuid;
  pointer_changed integer;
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
      predecessor_member_row := null;
      predecessor_ownership_id_value := null;
      if normalized_value is not null then
        select ownership.* into owner_row
        from app.sending_address_current_owners as current_owner
        join app.sending_address_ownership as ownership
          on ownership.id = current_owner.ownership_id
        where current_owner.sending_inbox_id = p_sending_inbox_id
          and current_owner.normalized_email = normalized_value
        for update of current_owner;

        if owner_row.id is not null then
          select batch_member.* into predecessor_member_row
          from app.send_release_batch_members as batch_member
          join app.send_release_batches as predecessor_batch
            on predecessor_batch.id = batch_member.release_batch_id
          join app.sequence_enrollments as predecessor_enrollment
            on predecessor_enrollment.id = batch_member.sequence_enrollment_id
          where batch_member.sequence_enrollment_id = owner_row.sequence_enrollment_id
            and batch_member.campaign_membership_id = candidate.id
            and batch_member.person_id = candidate.person_id
            and batch_member.contact_method_id = candidate.selected_contact_method_id
            and batch_member.normalized_email = normalized_value
            and batch_member.outcome = 'not_dispatched'
            and predecessor_batch.state = 'failed'
            and predecessor_batch.failure_code = 'provider_not_dispatched'
            and predecessor_batch.ledger_day < ledger_row.policy_day
            and predecessor_enrollment.status = 'failed'::app.sequence_status
            and predecessor_enrollment.provider_lead_id is null
            and not exists (
              select 1 from app.send_release_batch_members as successor
              where successor.predecessor_batch_member_id = batch_member.id
            )
            and not exists (
              select 1 from app.sending_address_ownership as successor
              where successor.predecessor_ownership_id = owner_row.id
            )
          for update of batch_member;
          if predecessor_member_row.id is not null then
            predecessor_ownership_id_value := owner_row.id;
          end if;
        end if;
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
        when owner_row.id is not null and predecessor_member_row.id is null
          then 'address_conflict'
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
        'predecessorBatchMemberId', predecessor_member_row.id,
        'predecessorOwnershipId', predecessor_ownership_id_value,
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
        frozen_first_name, frozen_last_name, outcome, predecessor_batch_member_id)
      values(
        batch_id_value, p_sending_inbox_id, enrollment_id_value,
        (decision ->> 'membershipId')::uuid, (decision ->> 'candidacyId')::uuid,
        (decision ->> 'personId')::uuid, (decision ->> 'contactMethodId')::uuid,
        decision ->> 'normalizedEmail',
        decision ->> 'firstName', decision ->> 'lastName',
        'not_observed', (decision ->> 'predecessorBatchMemberId')::uuid);

      -- I11. The claim is durable from release, not from acceptance: an add that
      -- is in flight already owns the address, or a crash would let a second
      -- person be released onto it.
      insert into app.sending_address_ownership(
        sending_inbox_id, company_id, normalized_email, person_id,
        provider_campaign_id, sequence_enrollment_id, predecessor_ownership_id)
      values(
        p_sending_inbox_id, company_row.id, decision ->> 'normalizedEmail',
        (decision ->> 'personId')::uuid, provider_row.id, enrollment_id_value,
        (decision ->> 'predecessorOwnershipId')::uuid)
      returning id into new_ownership_id_value;

      if (decision ->> 'predecessorOwnershipId') is null then
        insert into app.sending_address_current_owners(
          sending_inbox_id, normalized_email, ownership_id)
        values(p_sending_inbox_id, decision ->> 'normalizedEmail', new_ownership_id_value)
        on conflict (sending_inbox_id, normalized_email) do nothing;
      else
        update app.sending_address_current_owners as current_owner
        set ownership_id = new_ownership_id_value,
          updated_at = now_value
        where current_owner.sending_inbox_id = p_sending_inbox_id
          and current_owner.normalized_email = decision ->> 'normalizedEmail'
          and current_owner.ownership_id = (decision ->> 'predecessorOwnershipId')::uuid;
        get diagnostics pointer_changed = row_count;
        if pointer_changed <> 1 then
          raise exception using errcode = '40001',
            message = 'mailbox address successor lost its current-owner fence';
        end if;
      end if;

      select current_owner.ownership_id into current_ownership_id_value
      from app.sending_address_current_owners as current_owner
      where current_owner.sending_inbox_id = p_sending_inbox_id
        and current_owner.normalized_email = decision ->> 'normalizedEmail'
      for update;
      if current_ownership_id_value is distinct from new_ownership_id_value then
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


-- Address-only webhook evidence belongs to the current owner. Historical
-- ownership rows remain available to exact enrollment/provider-lead joins,
-- but counting them here would turn a valid successor into a false conflict.
create or replace function private.find_enrollment_for_webhook(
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
  left join app.sending_address_current_owners as current_owner
    on current_owner.sending_inbox_id = ownership.sending_inbox_id
   and current_owner.normalized_email = ownership.normalized_email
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
    and (current_owner.ownership_id = ownership.id
      or current_owner.ownership_id is null)
    and enrollment.provider_connection_id = p_provider_connection_id;

  if match_count = 0 then
    return query select 'unmatched'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::text, null::text, null::text;
    return;
  end if;
  if match_count > 1 then
    return query select 'conflict'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::text, null::text, null::text;
    return;
  end if;

  select ownership.* into matched
  from app.sending_address_ownership as ownership
  left join app.sending_address_current_owners as current_owner
    on current_owner.sending_inbox_id = ownership.sending_inbox_id
   and current_owner.normalized_email = ownership.normalized_email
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
    and (current_owner.ownership_id = ownership.id
      or current_owner.ownership_id is null)
    and enrollment.provider_connection_id = p_provider_connection_id;

  if p_provena_enrollment_id is not null
     and p_provena_enrollment_id <> matched.sequence_enrollment_id then
    return query select 'conflict'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::uuid, null::text, null::text, null::text;
    return;
  end if;

  return query
  select 'matched'::text, matched.sequence_enrollment_id,
    enrollment.campaign_membership_id, matched.company_id, matched.person_id,
    matched.sending_inbox_id, matched.provider_campaign_id,
    enrollment.channel::text, inbox.email::text, matched.provider_lead_id
  from app.sequence_enrollments as enrollment
  inner join app.sending_inboxes as inbox on inbox.id = matched.sending_inbox_id
  where enrollment.id = matched.sequence_enrollment_id;
end
$function$;

create function private.settle_release_not_dispatched(
  p_request_id uuid,
  p_owner_token uuid,
  p_owner_generation bigint,
  p_effect_token uuid,
  p_effect_generation bigint,
  p_release_batch_id uuid
)
returns text language plpgsql volatile security definer set search_path = ''
as $function$
declare
  batch_row app.send_release_batches%rowtype;
  control_row app.provider_campaign_control_requests%rowtype;
  receipt_row app.send_release_not_dispatched_settlements%rowtype;
  member_row app.send_release_batch_members%rowtype;
  membership_row app.campaign_memberships%rowtype;
  contact_row app.contact_methods%rowtype;
  control_result record;
  suppression_id_value uuid;
  still_safe boolean;
  now_at timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_request_id is null or p_owner_token is null
    or p_owner_generation is null or p_owner_generation < 1
    or p_effect_token is null or p_effect_generation is null
    or p_effect_generation < 1 or p_release_batch_id is null then
    raise exception using errcode = '22023',
      message = 'Release not-dispatched settlement input is invalid.';
  end if;

  select batch.* into batch_row from app.send_release_batches as batch
  where batch.id = p_release_batch_id;
  if batch_row.id is null then return 'missing'; end if;

  perform 1 from app.companies where id = batch_row.company_id for no key update;
  perform 1 from app.roles where id = batch_row.role_id for share;
  perform 1 from app.campaigns where id = batch_row.campaign_id for no key update;
  -- Match the canonical settlement helper's control-before-provider order.
  -- The unlocked batch read above discovers both identities; every predicate is
  -- rechecked after this complete lock set is held.
  select control.* into control_row
  from app.provider_campaign_control_requests as control
  where control.id = p_request_id
  for update;
  perform 1 from app.provider_campaigns
    where id = batch_row.provider_campaign_id for no key update;
  perform 1 from app.sending_inboxes
    where id = batch_row.sending_inbox_id for no key update;
  select batch.* into batch_row from app.send_release_batches as batch
    where batch.id = p_release_batch_id for no key update;

  select receipt.* into receipt_row
  from app.send_release_not_dispatched_settlements as receipt
  where receipt.release_batch_id = p_release_batch_id
     or receipt.request_id = p_request_id
  for update;
  if receipt_row.id is not null then
    if receipt_row.request_id = p_request_id
      and receipt_row.release_batch_id = p_release_batch_id
      and receipt_row.owner_token = p_owner_token
      and receipt_row.owner_generation = p_owner_generation
      and receipt_row.effect_token = p_effect_token
      and receipt_row.effect_generation = p_effect_generation
    then return 'settled'; end if;
    return 'stale';
  end if;

  if control_row.id is null then return 'missing'; end if;
  if control_row.subject_kind <> 'send_release_batch'
    or control_row.subject_id <> p_release_batch_id
    or control_row.operation <> 'leads_add'
    or control_row.provider_campaign_id <> batch_row.provider_campaign_id
    or control_row.state <> 'claimed'
    or control_row.dispatch_started_at is not null
    or control_row.claim_token is distinct from p_owner_token
    or control_row.claim_generation <> p_owner_generation
    or batch_row.state <> 'prepared'
  then return 'stale'; end if;

  -- A typed pre-request non-dispatch can only settle an effect that crossed
  -- SND-20B admission. Current claim fences are checked above and again by the
  -- canonical settlement helper; this immutable row proves the exact effect
  -- was authorized before the adapter decided no request was dispatched.
  if not exists (
    select 1
    from app.sending_release_effect_admissions as admission
    where admission.control_request_id = control_row.id
      and admission.provider_campaign_id = batch_row.provider_campaign_id
      and admission.subject_kind = 'send_release_batch'
      and admission.subject_id = batch_row.id
      and admission.effect_kind = 'leads_add'
      and admission.effect_scope = 'provider_effect:instantly'
      and admission.effect_key =
        'v1|instantly_leads_add|' || batch_row.id::text
  ) then
    return 'stale';
  end if;

  perform 1 from app.people
    where id in (
      select batch_member.person_id
      from app.send_release_batch_members as batch_member
      where batch_member.release_batch_id = batch_row.id
    )
    order by id for no key update;
  perform 1 from app.contact_safety_subjects as safety
    where safety.company_id = batch_row.company_id
      and (
        (safety.subject_kind = 'person' and safety.subject_key in (
          select batch_member.person_id::text
          from app.send_release_batch_members as batch_member
          where batch_member.release_batch_id = batch_row.id
        ))
        or (safety.subject_kind = 'email' and safety.subject_key in (
          select batch_member.normalized_email
          from app.send_release_batch_members as batch_member
          where batch_member.release_batch_id = batch_row.id
        ))
      )
    order by safety.subject_kind, safety.subject_key for update;
  perform 1 from app.campaign_memberships as membership
    where membership.id in (
      select batch_member.campaign_membership_id
      from app.send_release_batch_members as batch_member
      where batch_member.release_batch_id = batch_row.id
    )
    order by membership.id for no key update;
  perform 1 from app.send_release_batch_members as batch_member
    where batch_member.release_batch_id = batch_row.id
    order by batch_member.id for update;

  select * into control_result
  from private.settle_provider_campaign_control(
    p_request_id, p_owner_token, p_owner_generation,
    p_effect_token, p_effect_generation,
    'not_dispatched', 'not_dispatched', null
  );
  if control_result.outcome <> 'settled' then return control_result.outcome; end if;

  insert into app.send_release_not_dispatched_settlements(
    request_id, release_batch_id, owner_token, owner_generation,
    effect_token, effect_generation)
  values(p_request_id, p_release_batch_id, p_owner_token, p_owner_generation,
    p_effect_token, p_effect_generation);

  update app.send_release_batches
  set state = 'failed', failure_code = 'provider_not_dispatched',
    settled_at = now_at, updated_at = now_at
  where id = batch_row.id;

  for member_row in
    select batch_member.* from app.send_release_batch_members as batch_member
    where batch_member.release_batch_id = batch_row.id
    order by batch_member.id
  loop
    if member_row.outcome <> 'not_observed' then
      raise exception using errcode = '55000',
        message = 'A not-dispatched batch cannot contain observed member evidence.';
    end if;

    update app.send_release_batch_members
    set outcome = 'not_dispatched', evidence_kind = 'provider_not_dispatched',
      settled_at = now_at
    where id = member_row.id;

    update app.sequence_enrollments
    set status = 'failed'::app.sequence_status,
      completed_at = coalesce(completed_at, now_at),
      last_reconciled_at = now_at
    where id = member_row.sequence_enrollment_id
      and status = 'pending'::app.sequence_status
      and provider_lead_id is null;
    if not found then
      perform 1 from app.sequence_enrollments as enrollment
      where enrollment.id = member_row.sequence_enrollment_id
        and enrollment.status = 'stopping'::app.sequence_status
        and enrollment.stop_reason = 'suppressed'
        and enrollment.provider_lead_id is null;
      if not found then
        raise exception using errcode = '55000',
          message = 'A not-dispatched member no longer has its untouched enrollment.';
      end if;
    end if;

    select membership.* into membership_row
    from app.campaign_memberships as membership
    where membership.id = member_row.campaign_membership_id;
    select contact.* into contact_row
    from app.contact_methods as contact
    where contact.id = member_row.contact_method_id;

    suppression_id_value :=
      private.find_person_suppression(batch_row.company_id, member_row.person_id);
    still_safe := membership_row.status = 'enrolled'::app.campaign_member_status
      and membership_row.person_id = member_row.person_id
      and membership_row.candidacy_id = member_row.candidacy_id
      and membership_row.selected_contact_method_id = member_row.contact_method_id
      and contact_row.id is not null
      and contact_row.person_id = member_row.person_id
      and contact_row.kind = 'email'
      and contact_row.classification = 'personal'
      and contact_row.verification_status = 'verified'::app.contact_verification
      and contact_row.invalidated_at is null
      and private.normalize_email(contact_row.value::text) = member_row.normalized_email
      and suppression_id_value is null;

    update app.campaign_memberships
    set status = case when still_safe then 'email_eligible'::app.campaign_member_status
        else 'blocked'::app.campaign_member_status end,
      blocked_reason = case when still_safe then null
        when suppression_id_value is not null then 'send_check_blocked'
        else 'send_check_unavailable' end
    where id = member_row.campaign_membership_id
      and status = 'enrolled'::app.campaign_member_status;
    if not found then
      -- Revocation does not unwind a suppression cascade. The durable pair is
      -- therefore authoritative even when no active suppression remains.
      perform 1 from app.campaign_memberships as membership
      where membership.id = member_row.campaign_membership_id
        and membership.status = 'blocked'::app.campaign_member_status
        and membership.blocked_reason = 'suppressed';
      if not found then
        raise exception using errcode = '55000',
          message = 'A not-dispatched member no longer owns its releasable membership.';
      end if;
    end if;
  end loop;

  return 'settled';
end
$function$;

revoke all on function private.settle_release_not_dispatched(
  uuid, uuid, bigint, uuid, bigint, uuid)
from public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;
grant execute on function private.settle_release_not_dispatched(
  uuid, uuid, bigint, uuid, bigint, uuid) to provena_worker;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260913170000', '20260908022000', null);

reset search_path;
reset role;
commit;
