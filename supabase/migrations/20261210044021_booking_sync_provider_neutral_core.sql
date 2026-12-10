-- PRO-826: booking sync moves onto a provider-neutral core. The four cal.com
-- tables take provider-neutral names and a provider column, a Company and
-- hiring manager keep at most one live connection, tokens gain a refresh lease,
-- and every door the deployed build calls stays as a wrapper with its exact
-- signature and result keys. Inngest function ids and outbox event names keep
-- their cal.com spelling until the wrappers are dropped.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

do $check$
begin
  if pg_catalog.to_regclass('app.calcom_connect_invitations') is null
    or pg_catalog.to_regclass('app.calcom_accounts') is null
    or pg_catalog.to_regclass('app.calcom_bookings') is null
    or pg_catalog.to_regclass('app.calcom_booking_alerts') is null
    or pg_catalog.to_regclass('app.candidacy_booking_refs') is null
    or pg_catalog.to_regprocedure('private.accept_webhook_event(text,uuid,text,jsonb,text,text,timestamp with time zone,timestamp with time zone,uuid)') is null
    or pg_catalog.to_regprocedure('private.raise_calcom_task(text,text,uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.complete_calcom_task(text)') is null
    or pg_catalog.to_regprocedure('private.calcom_envelope_is_valid(text)') is null
    or pg_catalog.to_regprocedure('private.calcom_business_days(timestamp with time zone,timestamp with time zone,text)') is null
    or pg_catalog.to_regprocedure('private.transition_candidate(uuid,app.candidate_pipeline_state,app.actor_kind,uuid,uuid,uuid,uuid,text,uuid,text,bigint,timestamp with time zone,uuid,uuid,jsonb)') is null then
    raise exception 'booking sync core prerequisites are missing';
  end if;
end
$check$;

-- Provider identifiers. One function serves the table checks and the doors so
-- the two can never disagree about what a provider's identifier looks like.
create function private.booking_identifier_is_valid(p_provider text, p_kind text, p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select p_value is not null and case p_kind
    when 'booking_uid' then case p_provider
      when 'calcom' then p_value ~ '^[A-Za-z0-9_-]{1,128}$'
      when 'calendly' then p_value ~ '^https://api[.]calendly[.]com/scheduled_events/[A-Za-z0-9_-]{1,64}/invitees/[A-Za-z0-9_-]{1,64}$'
      when 'google_calendar' then (p_value ~ '^[A-Za-z0-9_-]+$' and pg_catalog.length(p_value) <= 1024)
      else false end
    when 'subscription' then case p_provider
      when 'calcom' then p_value ~ '^[A-Za-z0-9_-]{1,128}$'
      when 'calendly' then p_value ~ '^https://api[.]calendly[.]com/webhook_subscriptions/[A-Za-z0-9_-]{1,64}$'
      when 'google_calendar' then p_value ~ '^[A-Za-z0-9_-]{1,64}$'
      else false end
    when 'user' then case p_provider
      when 'calcom' then p_value ~ '^[0-9]{1,18}$'
      when 'calendly' then p_value ~ '^https://api[.]calendly[.]com/users/[A-Za-z0-9_-]{1,64}$'
      when 'google_calendar' then p_value ~ '^[0-9]{1,255}$'
      else false end
    else false end
$function$;

comment on function private.booking_identifier_is_valid(text, text, text) is
  'Internal. Whether a value is a well-formed booking uid, subscription id or user id for the provider: cal.com ids, Calendly API URIs or Google ids. No grant.';

create function private.scheduling_link_tool(p_url text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when p_url is null then null
    when p_url ~* '^https://(app[.])?cal[.](com|eu)/' then 'calcom'
    when p_url ~* '^https://(www[.])?calendly[.]com/' then 'calendly'
    when p_url ~* '^https://(calendar[.]app[.]google/|calendar[.]google[.]com/calendar/appointments/)' then 'google_calendar'
    else 'other' end
$function$;

comment on function private.scheduling_link_tool(text) is
  'Internal. The booking tool a Role scheduling link belongs to (calcom, calendly, google_calendar or other), for the personal-link rule and the Company card mismatch warning. No grant.';

-- Tables, constraints, indexes and triggers take their neutral names.
alter table app.calcom_connect_invitations rename to booking_connect_invitations;
alter table app.calcom_accounts rename to booking_accounts;
alter table app.calcom_bookings rename to meeting_bookings;
alter table app.calcom_booking_alerts rename to meeting_booking_alerts;

do $rename$
declare
  mapping record;
  item record;
begin
  for mapping in
    select * from (values
      ('app.booking_connect_invitations'::regclass, 'calcom_connect_invitations_', 'booking_connect_invitations_'),
      ('app.booking_accounts'::regclass, 'calcom_accounts_', 'booking_accounts_'),
      ('app.meeting_bookings'::regclass, 'calcom_bookings_', 'meeting_bookings_'),
      ('app.meeting_booking_alerts'::regclass, 'calcom_booking_alerts_', 'meeting_booking_alerts_')
    ) as m(relation, old_prefix, new_prefix)
  loop
    for item in
      select constraint_row.conname::text as name from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid = mapping.relation
        and pg_catalog.starts_with(constraint_row.conname::text, mapping.old_prefix)
    loop
      execute pg_catalog.format('alter table %s rename constraint %I to %I', mapping.relation, item.name,
        mapping.new_prefix || pg_catalog.substr(item.name, pg_catalog.length(mapping.old_prefix) + 1));
    end loop;
    for item in
      select index_class.relname::text as name from pg_catalog.pg_index as index_row
      join pg_catalog.pg_class as index_class on index_class.oid = index_row.indexrelid
      where index_row.indrelid = mapping.relation
        and pg_catalog.starts_with(index_class.relname::text, mapping.old_prefix)
    loop
      execute pg_catalog.format('alter index app.%I rename to %I', item.name,
        mapping.new_prefix || pg_catalog.substr(item.name, pg_catalog.length(mapping.old_prefix) + 1));
    end loop;
  end loop;
end
$rename$;

alter table app.oauth_states rename column calcom_invitation_id to booking_invitation_id;
alter table app.oauth_states rename constraint oauth_states_calcom_invitation_fkey to oauth_states_booking_invitation_fkey;
alter table app.oauth_states drop constraint oauth_states_calcom_invitation_check;
alter table app.oauth_states drop constraint oauth_states_provider_check;
alter table app.oauth_states add constraint oauth_states_provider_check check (provider in (
  'slack', 'crust', 'instantly', 'heyreach', 'clay', 'openai', 'granola', 'calcom', 'calendly', 'google_calendar'));
alter table app.oauth_states add constraint oauth_states_booking_invitation_check check (
  (provider in ('calcom', 'calendly', 'google_calendar')) = (booking_invitation_id is not null));
comment on column app.oauth_states.booking_invitation_id is
  'The booking connect link a booking-provider sign-in started from. Set exactly when the provider is a booking provider.';

alter table app.provider_connections drop constraint provider_connections_provider_check;
alter table app.provider_connections add constraint provider_connections_provider_check check (provider in (
  'slack', 'crust', 'instantly', 'heyreach', 'clay', 'openai', 'granola', 'exa', 'calcom', 'calendly', 'google_calendar'));
alter table app.provider_connections drop constraint provider_connections_scope_ownership_check;
-- A booking connection belongs to one Company and one hiring manager, so its
-- scope key is the Company id, a colon and the hiring manager email.
alter table app.provider_connections add constraint provider_connections_scope_ownership_check check (
  (scope_type = 'global' and company_id is null and scope_key = 'global')
  or (scope_type = 'company' and company_id is not null
    and provider not in ('calcom', 'calendly', 'google_calendar') and scope_key = company_id::text)
  or (scope_type = 'company' and company_id is not null
    and provider in ('calcom', 'calendly', 'google_calendar')
    and pg_catalog.starts_with(scope_key, company_id::text || ':') and pg_catalog.length(scope_key) > 38)
  or (scope_type = 'workspace' and provider not in ('calcom', 'calendly', 'google_calendar')));

-- Connection detail.
alter table app.booking_accounts
  add column provider text not null default 'calcom',
  add column retired_at timestamptz,
  add column subscription_creator text,
  add column subscription_resource_id text,
  add column subscription_expires_at timestamptz,
  add column sync_token text,
  add column token_lease_token uuid,
  add column token_lease_expires_at timestamptz;
alter table app.booking_accounts alter column provider drop default;
alter table app.booking_accounts rename column calcom_user_id to provider_user_id;
alter table app.booking_accounts alter column provider_user_id type text using provider_user_id::text;
alter table app.booking_accounts rename column calcom_email to provider_email;
alter table app.booking_accounts rename column webhook_id to subscription_id;
alter table app.booking_accounts rename constraint booking_accounts_calcom_email_check to booking_accounts_provider_email_check;
alter table app.booking_accounts drop constraint booking_accounts_webhook_check;
alter table app.booking_accounts drop constraint booking_accounts_company_email_key;

-- supabase/tests/422_booking_sync_core_legacy_rows.test.sql replays copies of
-- this statement and the task-kind statements below over legacy-shaped rows;
-- an edit to either must be mirrored there.
-- A disconnected connection keeps its row for its bookings but no longer holds
-- the hiring manager, so they can connect another provider. Neither does a
-- setup that failed for good on a connection that is not working and holds no
-- token, the same rule the setup settlement applies from now on. A failed row
-- that still holds a token stays live, so it can still be seen and
-- disconnected.
update app.booking_accounts as account
set retired_at = coalesce(connection.updated_at, pg_catalog.transaction_timestamp())
from app.provider_connections as connection
where connection.id = account.provider_connection_id
  and (connection.status = 'disconnected'
    or (account.work_operation is null and account.access_token_envelope is null
      and connection.status <> 'connected'));

alter table app.booking_accounts
  add constraint booking_accounts_provider_check check (provider in ('calcom', 'calendly', 'google_calendar')),
  add constraint booking_accounts_provider_key unique (provider_connection_id, provider),
  add constraint booking_accounts_connection_provider_fkey foreign key (provider_connection_id, provider)
    references app.provider_connections (id, provider) on delete restrict,
  add constraint booking_accounts_auth_kind_provider_check check (auth_kind = 'oauth' or provider = 'calcom'),
  add constraint booking_accounts_provider_user_check check (
    provider_user_id is null or private.booking_identifier_is_valid(provider, 'user', provider_user_id)),
  add constraint booking_accounts_subscription_check check (
    (subscription_id is null) = (webhook_secret_envelope is null)
    and (subscription_id is null or private.booking_identifier_is_valid(provider, 'subscription', subscription_id))),
  add constraint booking_accounts_subscription_creator_check check (subscription_creator is null
    or (provider = 'calendly'
      and subscription_creator ~ '^https://api[.]calendly[.]com/(users|organizations)/[A-Za-z0-9_-]{1,64}$')),
  add constraint booking_accounts_google_subscription_check check (
    (subscription_resource_id is null or (provider = 'google_calendar' and (subscription_resource_id ~ '^[[:graph:]]+$' and pg_catalog.length(subscription_resource_id) <= 512)))
    and (subscription_expires_at is null or provider = 'google_calendar')
    and (sync_token is null or (provider = 'google_calendar' and (sync_token ~ '^[[:graph:]]+$' and pg_catalog.length(sync_token) <= 2048)))),
  add constraint booking_accounts_token_lease_check check ((token_lease_token is null) = (token_lease_expires_at is null));
create unique index booking_accounts_live_key on app.booking_accounts (company_id, hiring_manager_email)
  where retired_at is null;

comment on table app.booking_accounts is
  'Booking-provider detail for one hiring manager connection (cal.com, Calendly or Google Calendar). Every secret is an app-side AES-256-GCM envelope (v1.<key version>.<nonce>.<ciphertext and tag>) under that provider''s token key; the database and backups never hold a readable token. A pending setup or teardown is durable intent the worker claims before calling the provider. A Company and hiring manager hold at most one live (unretired) row.';
comment on column app.booking_accounts.provider is
  'The booking provider; always equals the provider of the provider_connections row.';
comment on column app.booking_accounts.retired_at is
  'Set when the connection is disconnected. A retired row keeps its bookings but no longer counts as the hiring manager''s connection; reconnecting the same provider clears it.';
comment on column app.booking_accounts.provider_user_id is
  'The provider''s id for the connected user: a cal.com user id, a Calendly user URI or a Google subject.';
comment on column app.booking_accounts.provider_email is
  'The connected account''s own email, compared with the hiring manager email for the mismatch warning.';
comment on column app.booking_accounts.subscription_id is
  'The provider subscription Provena created: a cal.com webhook id, a Calendly subscription URI or a Google channel id.';
comment on column app.booking_accounts.webhook_secret_envelope is
  'Envelope of the per-connection signing secret (cal.com, Calendly) or channel token (Google).';
comment on column app.booking_accounts.subscription_creator is
  'Calendly only: the user or organization URI that owns the webhook subscription.';
comment on column app.booking_accounts.subscription_resource_id is
  'Google only: the watched resource id needed to stop a channel.';
comment on column app.booking_accounts.subscription_expires_at is
  'Google only: when the watch channel expires and must be renewed.';
comment on column app.booking_accounts.sync_token is
  'Google only: the opaque incremental sync token. Not a secret.';
comment on column app.booking_accounts.token_lease_token is
  'The holder of the token refresh lease. A refresh takes the lease first so a single-use refresh token is never spent twice.';

-- Bookings.
alter table app.meeting_bookings add column provider text not null default 'calcom';
alter table app.meeting_bookings alter column provider drop default;
alter table app.meeting_bookings rename column event_type_id to event_type_ref;
alter table app.meeting_bookings alter column event_type_ref type text using event_type_ref::text;
alter table app.meeting_bookings drop constraint meeting_bookings_status_check;
alter table app.meeting_bookings drop constraint meeting_bookings_uid_check;
alter table app.meeting_bookings
  add constraint meeting_bookings_provider_check check (provider in ('calcom', 'calendly', 'google_calendar')),
  add constraint meeting_bookings_account_provider_fkey foreign key (provider_connection_id, provider)
    references app.booking_accounts (provider_connection_id, provider) on delete restrict,
  add constraint meeting_bookings_status_check check (
    status in ('accepted', 'pending', 'cancelled', 'rejected', 'rescheduled')),
  add constraint meeting_bookings_uid_check check (
    private.booking_identifier_is_valid(provider, 'booking_uid', booking_uid)
    and (previous_uid is null or private.booking_identifier_is_valid(provider, 'booking_uid', previous_uid))),
  add constraint meeting_bookings_event_type_check check (
    event_type_ref is null or (event_type_ref ~ '^[[:graph:]]+$' and pg_catalog.length(event_type_ref) <= 512));

comment on table app.meeting_bookings is
  'Bookings from any booking provider that are provably Provena candidates: a valid reference or an attendee email of a candidate introduced at the same Company. Every other booking is dropped before any write. Holds no notes, names or raw payload.';
comment on column app.meeting_bookings.provider is
  'The booking provider; always equals the provider of the connection the booking came through.';
comment on column app.meeting_bookings.event_type_ref is
  'The provider''s event type: a cal.com event type id or a Calendly event type URI. Null for Google.';
comment on column app.meeting_bookings.status is
  'accepted, pending, cancelled, rejected or rescheduled. A rescheduled booking (Calendly) is waiting for its successor and still counts as kept.';
comment on table app.booking_connect_invitations is
  'Seven-day private link a Member sends a hiring manager so they can connect their booking tool for one Company. The provider is chosen on the page, so the link has none. Only the SHA-256 of the bearer token is stored.';
comment on table app.meeting_booking_alerts is
  'One internal Slack alert per kept booking and kind (booked, cancelled). The candidate''s name and the meeting time are read inside the worker''s claim; the row and its event hold identifiers only.';

-- Task kinds lose the cal.com prefix on every row, open or closed, so a
-- dismissed task keeps standing against its cause under the new kind.
alter table app.operator_tasks drop constraint operator_tasks_type_check;
update app.operator_tasks
set type = 'booking_ambiguous',
  dedupe_key = 'booking_ambiguous:' || pg_catalog.split_part(dedupe_key, ':', 2)
where type = 'calcom_booking_ambiguous';
update app.operator_tasks
set type = 'booking_connection_unhealthy',
  dedupe_key = 'booking_connection_unhealthy:' || pg_catalog.split_part(dedupe_key, ':', 2)
where type = 'calcom_connection_unhealthy';
alter table app.operator_tasks add constraint operator_tasks_type_check check (type in (
  'role_request_alert', 'post_approval_intro', 'pending_client_chase', 'manual_triage', 'provider_failure',
  'sending_attention', 'slack_channel_unhealthy', 'submission_delivery_failed', 'client_passed',
  'booking_ambiguous', 'candidate_meeting_cancelled', 'booking_connection_unhealthy', 'candidate_not_booked',
  'linkedin_sender_disconnected'));
-- A connection the backfill retired asks nothing of a Member, so its open
-- unhealthy task closes as the setup settlement closes one from now on.
update app.operator_tasks as task
set status = 'completed', completed_at = pg_catalog.transaction_timestamp()
from app.booking_accounts as account
where task.type = 'booking_connection_unhealthy' and task.status = 'open'
  and task.dedupe_key = 'booking_connection_unhealthy:' || account.provider_connection_id::text
  and account.retired_at is not null;

-- Internal helpers.
create function private.booking_pair_is_held_by_other_provider(p_company_id uuid, p_email text, p_provider text)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (select 1 from app.booking_accounts a
    where a.company_id = p_company_id and a.hiring_manager_email = p_email
      and a.retired_at is null and a.provider <> p_provider)
$function$;

comment on function private.booking_pair_is_held_by_other_provider(uuid, text, text) is
  'Internal. Whether the Company and hiring manager already have a live connection with a different booking provider. No grant.';

create function private.meeting_booking_candidates(p_booking_id uuid)
returns table(candidacy_id uuid, candidate_name text, role_title text, pipeline_state text)
language sql
stable
security definer
set search_path = ''
as $function$
  select distinct c.id, p.full_name, r.title, c.current_pipeline_state::text
  from app.meeting_bookings b
  join app.roles r on r.company_id = b.company_id
  join app.candidacies c on c.role_id = r.id
    and c.current_pipeline_state in ('client_approved', 'introduced', 'scheduled', 'interviewing', 'offer')
  join app.people p on p.id = c.person_id
  join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email' and m.invalidated_at is null
  where b.id = p_booking_id
    and pg_catalog.lower(m.normalized_value::text) = any (coalesce(b.attendee_emails, array[b.attendee_email]))
$function$;

comment on function private.meeting_booking_candidates(uuid) is
  'Internal. The candidacies at the booking''s own Company whose email is one of its attendees, offered when a Member resolves an ambiguous booking. No grant.';

create function private.role_has_connected_booking_provider(p_role_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (select 1 from app.roles r
    join app.booking_accounts a on a.company_id = r.company_id
      and a.hiring_manager_email = pg_catalog.lower(r.hiring_manager_email::text) and a.retired_at is null
    join app.provider_connections pc on pc.id = a.provider_connection_id and pc.status = 'connected'
    where r.id = p_role_id)
$function$;

comment on function private.role_has_connected_booking_provider(uuid) is
  'Internal. Whether the Role''s hiring manager has a live, connected booking connection of any provider. No grant.';

-- The move to scheduled. A booking moves its candidacy once: the transition
-- source is the booking, and a move recorded under the earlier cal.com source
-- counts as already applied.
create function private.schedule_candidacy_from_booking(
  p_candidacy_id uuid, p_booking_id uuid, p_actor_kind app.actor_kind, p_actor_member_id uuid,
  p_connection_id uuid, p_match_method text, p_correlation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare transition record;
begin
  if exists (select 1 from app.candidate_state_events e where e.source_type = 'calcom_booking'
    and e.source_id = p_booking_id and e.to_state = 'scheduled') then
    return true;
  end if;
  if not exists (select 1 from app.candidacies where id = p_candidacy_id and current_pipeline_state = 'introduced') then
    return false;
  end if;
  select * into transition from private.transition_candidate(p_candidacy_id, 'scheduled', p_actor_kind,
    p_actor_member_id, null, null, p_connection_id, 'meeting_booking', p_booking_id, null, null,
    pg_catalog.transaction_timestamp(), p_correlation_id, null,
    pg_catalog.jsonb_build_object('matchMethod', p_match_method));
  return transition.outcome in ('transitioned', 'already_applied');
end
$function$;

comment on function private.schedule_candidacy_from_booking(uuid, uuid, app.actor_kind, uuid, uuid, text, uuid) is
  'Internal. Moves an introduced candidacy to scheduled for a kept booking, idempotent through the booking as transition source (meeting_booking, or the earlier calcom_booking). Returns whether the move is applied. No grant.';

create function private.request_meeting_booking_alert(p_booking_id uuid, p_kind text, p_correlation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  alert_id uuid := pg_catalog.gen_random_uuid();
  outbox_id uuid := pg_catalog.gen_random_uuid();
  company uuid;
begin
  select company_id into company from app.meeting_bookings where id = p_booking_id;
  insert into app.meeting_booking_alerts (id, booking_id, company_id, kind, correlation_id)
  values (alert_id, p_booking_id, company, p_kind, p_correlation_id)
  on conflict (booking_id, kind) do nothing;
  if not found then return; end if;
  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id)
  values (outbox_id, 'calcom_booking_alert', alert_id, 'provena/calcom.booking.alert.requested.v1',
    pg_catalog.jsonb_build_object('schemaVersion', 1, 'correlationId', p_correlation_id,
      'causationId', null, 'outboxEventId', outbox_id, 'companyId', company, 'roleId', null,
      'candidacyId', null, 'recordId', alert_id),
    1, 'calcom.booking.alert.requested.v1:' || alert_id::text, p_correlation_id, null);
end
$function$;

comment on function private.request_meeting_booking_alert(uuid, text, uuid) is
  'Internal. Records one alert per booking and kind and writes provena/calcom.booking.alert.requested.v1 (the event keeps its cal.com name until the cal.com wrappers are dropped). No grant.';

create function private.meeting_booking_follow_up()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare role_value uuid;
begin
  select role_id into role_value from app.candidacies where id = new.candidacy_id;
  if new.match_state = 'ambiguous' and (tg_op = 'INSERT' or old.match_state is distinct from 'ambiguous') then
    perform private.raise_calcom_task('booking_ambiguous', 'booking_ambiguous:' || new.id::text,
      new.company_id, null, null);
  end if;
  if tg_op = 'UPDATE' and old.match_state = 'ambiguous' and new.match_state <> 'ambiguous' then
    perform private.complete_calcom_task('booking_ambiguous:' || new.id::text);
  end if;
  if new.candidacy_id is not null and new.status = 'accepted'
    and (tg_op = 'INSERT' or old.candidacy_id is null or old.status <> 'accepted') then
    perform private.request_meeting_booking_alert(new.id, 'booked', new.correlation_id);
  end if;
  -- A rescheduled booking is waiting for its successor, not cancelled: no
  -- alert and no task.
  if new.candidacy_id is not null and new.status = 'cancelled'
    and (tg_op = 'INSERT' or old.status <> 'cancelled' or old.candidacy_id is null) then
    perform private.request_meeting_booking_alert(new.id, 'cancelled', new.correlation_id);
    perform private.raise_calcom_task('candidate_meeting_cancelled',
      'candidate_meeting_cancelled:' || new.id::text, new.company_id, role_value, new.candidacy_id);
  end if;
  if tg_op = 'UPDATE' and old.status = 'cancelled' and new.status <> 'cancelled' then
    perform private.complete_calcom_task('candidate_meeting_cancelled:' || new.id::text);
  end if;
  return new;
end
$function$;

comment on function private.meeting_booking_follow_up() is
  'Trigger. Raises and closes the ambiguous-booking and cancelled-meeting tasks and requests the booked and cancelled alerts as a booking changes. No grant.';

create function private.booking_connection_health_follow_up()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.provider not in ('calcom', 'calendly', 'google_calendar') then return new; end if;
  -- A retired connection no longer holds the hiring manager, so its health
  -- asks nothing of a Member.
  if new.status in ('revoked', 'degraded') and old.status is distinct from new.status
    and not exists (select 1 from app.booking_accounts a
      where a.provider_connection_id = new.id and a.retired_at is not null) then
    perform private.raise_calcom_task('booking_connection_unhealthy',
      'booking_connection_unhealthy:' || new.id::text, new.company_id, null, null);
  elsif new.status in ('connected', 'disconnected') then
    perform private.complete_calcom_task('booking_connection_unhealthy:' || new.id::text);
  end if;
  return new;
end
$function$;

comment on function private.booking_connection_health_follow_up() is
  'Trigger. Raises a booking_connection_unhealthy task when a live booking connection turns revoked or degraded and closes it when the connection recovers or is disconnected. No grant.';

drop trigger calcom_bookings_follow_up on app.meeting_bookings;
create trigger meeting_bookings_follow_up after insert or update on app.meeting_bookings
  for each row execute function private.meeting_booking_follow_up();
drop trigger provider_connections_calcom_health on app.provider_connections;
create trigger provider_connections_booking_health after update of status on app.provider_connections
  for each row execute function private.booking_connection_health_follow_up();
alter trigger calcom_bookings_close_unbooked_task on app.meeting_bookings rename to meeting_bookings_close_unbooked_task;

create or replace function private.candidacy_has_kept_booking(p_candidacy_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (select 1 from app.meeting_bookings b where b.candidacy_id = p_candidacy_id
    and b.match_state in ('matched', 'linked') and b.status in ('accepted', 'pending', 'rescheduled'))
$function$;

comment on function private.candidacy_has_kept_booking(uuid) is
  'Internal. True while a matched or linked booking of any provider for the candidacy is accepted, pending or rescheduled.';

create or replace function private.close_unbooked_candidate_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_table_name = 'candidacies' then
    if old.current_pipeline_state = 'introduced' and new.current_pipeline_state <> 'introduced' then
      perform private.complete_calcom_task('candidate_not_booked:' || new.id::text);
    end if;
  elsif new.candidacy_id is not null and new.match_state in ('matched', 'linked')
    and new.status in ('accepted', 'pending', 'rescheduled') then
    perform private.complete_calcom_task('candidate_not_booked:' || new.candidacy_id::text);
  end if;
  return new;
end
$function$;

-- The candidate's personal link carries the reference only when the Role's
-- link is on the same tool as the hiring manager's live connection and has no
-- query of its own; Google matches by email, so its link stays plain.
create or replace function private.candidacy_scheduling_url(p_candidacy_id uuid, p_scheduling_url text)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when p_scheduling_url is null or p_candidacy_id is null then p_scheduling_url
    else coalesce((
      select p_scheduling_url
        || case a.provider when 'calcom' then '?metadata[provena_ref]=' else '?utm_content=' end
        || ref_row.ref
      from app.candidacies c
      join app.roles r on r.id = c.role_id
      join app.candidacy_booking_refs ref_row on ref_row.candidacy_id = c.id
      join app.booking_accounts a on a.company_id = r.company_id
        and a.hiring_manager_email = pg_catalog.lower(r.hiring_manager_email::text) and a.retired_at is null
      join app.provider_connections pc on pc.id = a.provider_connection_id
        and pc.status in ('connected', 'degraded')
      where c.id = p_candidacy_id
        and ((a.provider = 'calcom' and p_scheduling_url ~* '^https://(app\.)?cal\.(com|eu)/[^?#[:space:]]+$')
          or (a.provider = 'calendly' and p_scheduling_url ~* '^https://(www\.)?calendly\.com/[^?#[:space:]]+$'))),
      p_scheduling_url)
  end
$function$;

comment on function private.candidacy_scheduling_url(uuid, text) is
  'The per-candidacy booking link for intros and drafts: a cal.com link without a query gains metadata[provena_ref] and a calendly.com link without a query gains utm_content when the Role''s hiring manager has a live, connected or degraded connection on that same tool; any other link is returned unchanged.';

create or replace function private.raise_unbooked_candidate_tasks(p_now timestamptz, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare c record; raised integer := 0; closed integer := 0;
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023', message = 'Unbooked candidate sweep input is invalid.';
  end if;
  -- Close what no longer applies first, so a candidate who booked or moved on
  -- never keeps a task past one sweep even if a trigger was skipped.
  with stale as (
    update app.operator_tasks t set status = 'completed', completed_at = pg_catalog.transaction_timestamp()
    where t.type = 'candidate_not_booked' and t.status = 'open'
      and (not exists (select 1 from app.candidacies x where x.id = t.candidacy_id
             and x.current_pipeline_state = 'introduced')
        or private.candidacy_has_kept_booking(t.candidacy_id)
        or not private.role_has_connected_booking_provider(t.role_id))
    returning 1)
  select pg_catalog.count(*)::integer into closed from stale;
  for c in
    select x.id, x.role_id, r.company_id
    from app.candidacies x
    join app.roles r on r.id = x.role_id
    join app.companies co on co.id = r.company_id
    join app.candidate_state_events e on e.id = x.current_state_event_id and e.candidacy_id = x.id
    -- Joined once per sweep rather than checked per row; an unknown zone counts in UTC.
    left join pg_catalog.pg_timezone_names z on z.name = coalesce(r.time_zone, co.time_zone)
    where x.current_pipeline_state = 'introduced'
      and private.role_has_connected_booking_provider(r.id)
      and not private.candidacy_has_kept_booking(x.id)
      -- A Member's dismissal stands until the candidacy books or moves on.
      and not exists (select 1 from app.operator_tasks t
        where t.dedupe_key = 'candidate_not_booked:' || x.id::text and t.status in ('open', 'dismissed'))
      and private.calcom_business_days(e.occurred_at, p_now, coalesce(z.name, 'UTC')) >= 3
    order by e.occurred_at, x.id
    limit p_limit
  loop
    perform private.raise_calcom_task('candidate_not_booked', 'candidate_not_booked:' || c.id::text,
      c.company_id, c.role_id, c.id);
    raised := raised + 1;
  end loop;
  return pg_catalog.jsonb_build_object('schemaVersion', 1, 'raisedCount', raised, 'closedCount', closed);
end
$function$;

comment on function private.raise_unbooked_candidate_tasks(timestamptz, integer) is
  'Worker sweep: opens one task for each candidacy introduced three or more business days ago (Role time zone) with no kept booking while its hiring manager has a live, connected booking connection of any provider, unless a Member dismissed it; closes tasks whose candidacy booked, moved on or lost that connection.';

create or replace function private.claim_webhook_deliveries(
  p_provider text, p_worker_id text, p_batch_size integer, p_lease_seconds integer,
  p_claim_token uuid, p_now timestamptz)
returns table(webhook_inbox_id uuid, provider_connection_id uuid, provider text, event_type text,
  payload_json jsonb, attempt_count integer, correlation_id uuid, received_at timestamptz,
  provider_workspace_id text)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_provider is null or p_provider not in ('instantly', 'slack', 'calcom', 'calendly') then
    raise exception using errcode = '22023',
      message = 'Webhook claim provider is invalid.';
  end if;
  return query
  with claimable as (
    select inbox.id
    from app.webhook_inbox as inbox
    inner join app.provider_connections as connection
      on connection.id = inbox.provider_connection_id
      and connection.provider = inbox.provider
      and connection.revoked_at is null
    where inbox.provider = p_provider
      and inbox.status in ('pending', 'processing')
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

create or replace function private.slack_task_is_visible(p_task_id uuid, p_member_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists(select 1 from app.operator_tasks t left join app.roles r on r.id=t.role_id
    where t.id=p_task_id and t.type in ('post_approval_intro','pending_client_chase','client_passed',
      'submission_delivery_failed','slack_channel_unhealthy',
      'booking_ambiguous','candidate_meeting_cancelled','booking_connection_unhealthy',
      'candidate_not_booked')
    and (t.role_id is null or r.assigned_member_id is null or r.assigned_member_id=p_member_id))
$function$;

create or replace function private.slack_task_work_is_done(p_task_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case t.type
    when 'pending_client_chase' then s.status<>'pending'
    when 'submission_delivery_failed' then s.slack_message_external_id is not null
    when 'post_approval_intro' then c.current_pipeline_state in ('introduced','scheduled','interviewing','offer')
    when 'slack_channel_unhealthy' then exists(select 1 from app.slack_channels ch where ch.company_id=t.company_id
      and ch.retired_at is null and ch.status='connected')
    when 'booking_ambiguous' then not exists(select 1 from app.meeting_bookings b
      where b.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and b.match_state='ambiguous')
    when 'candidate_meeting_cancelled' then not exists(select 1 from app.meeting_bookings b
      where b.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and b.status='cancelled')
    when 'candidate_not_booked' then c.current_pipeline_state<>'introduced'
      or private.candidacy_has_kept_booking(c.id) or not private.role_has_connected_booking_provider(t.role_id)
    when 'booking_connection_unhealthy' then not exists(select 1 from app.provider_connections pc
      join app.booking_accounts a on a.provider_connection_id=pc.id and a.retired_at is null
      where pc.id::text=pg_catalog.split_part(t.dedupe_key,':',2) and pc.status in ('revoked','degraded'))
    else false end
  from app.operator_tasks t left join app.submissions s on s.id=t.submission_id
    left join app.candidacies c on c.id=t.candidacy_id where t.id=p_task_id
$function$;

-- Connection setup and teardown intent.
create function private.request_booking_connection_setup(
  p_invitation_id uuid, p_provider text, p_auth_kind text, p_credential_envelope text, p_verifier_envelope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  invite app.booking_connect_invitations%rowtype;
  connection_id uuid;
  account app.booking_accounts%rowtype;
  outbox_id uuid := pg_catalog.gen_random_uuid();
  scope_value text;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if p_provider is null or p_provider not in ('calcom', 'calendly', 'google_calendar')
    or p_auth_kind is null or p_auth_kind not in ('oauth', 'api_key')
    or (p_auth_kind = 'api_key' and p_provider <> 'calcom') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.booking_connect_invitations where id = p_invitation_id for update;
  if invite.id is null or invite.status not in ('pending', 'failed')
    or invite.expires_at <= now_value
    or not exists (select 1 from app.companies where id = invite.company_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  -- Serialises setups for one Company and hiring manager across providers, so
  -- two providers racing never both pass the check below. No two-session CI
  -- lane covers it yet: only cal.com can reach this door until the Calendly
  -- adapter ships, and PRO-828 adds the lane with its workflow steps.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'booking-connection:' || invite.company_id::text || ':' || invite.email, 0));
  if private.booking_pair_is_held_by_other_provider(invite.company_id, invite.email, p_provider) then
    return pg_catalog.jsonb_build_object('outcome', 'already_connected_other_provider');
  end if;
  scope_value := invite.company_id::text || ':' || invite.email;
  insert into app.provider_connections (
    provider, scope_type, scope_key, company_id, display_name, status,
    config_json, capabilities_json, created_by_member_id)
  values (p_provider, 'company', scope_value, invite.company_id,
    case p_provider when 'calcom' then 'cal.com' when 'calendly' then 'Calendly' else 'Google Calendar' end,
    'pending', '{}'::jsonb, '{}'::jsonb, invite.created_by_member_id)
  on conflict (provider, scope_type, scope_key) do nothing;
  select id into connection_id from app.provider_connections
  where provider = p_provider and scope_type = 'company' and scope_key = scope_value
  for update;

  select * into account from app.booking_accounts where provider_connection_id = connection_id for update;
  if account.provider_connection_id is not null and account.work_status = 'claimed' then
    return pg_catalog.jsonb_build_object('outcome', 'pending');
  end if;
  if account.provider_connection_id is null then
    insert into app.booking_accounts (
      provider_connection_id, provider, company_id, hiring_manager_email, auth_kind,
      work_operation, work_status, next_attempt_at,
      pending_credential_envelope, pending_verifier_envelope)
    values (connection_id, p_provider, invite.company_id, invite.email, p_auth_kind,
      'setup', 'pending', now_value, p_credential_envelope, p_verifier_envelope);
  else
    -- A reconnect keeps the earlier tokens and subscription until the new
    -- credential proves itself; the worker replaces the subscription.
    update app.booking_accounts set
      auth_kind = p_auth_kind, work_operation = 'setup', work_status = 'pending',
      next_attempt_at = now_value, attempt_count = 0, last_error_code = null,
      setup_generation = setup_generation + 1,
      pending_credential_envelope = p_credential_envelope,
      pending_verifier_envelope = p_verifier_envelope,
      retired_at = null,
      updated_at = now_value
    where provider_connection_id = connection_id
    returning * into account;
  end if;
  update app.provider_connections set
    status = case when status = 'connected' then status else 'pending'::app.connection_status end,
    revoked_at = case when status = 'connected' then revoked_at else null end,
    updated_at = now_value
  where id = connection_id;
  update app.booking_connect_invitations set status = 'connecting', provider_connection_id = connection_id
  where id = invite.id;

  insert into app.outbox_events (
    id, aggregate_type, aggregate_id, event_type, payload_json,
    payload_schema_version, idempotency_key, correlation_id, causation_id)
  values (
    outbox_id, 'provider_connection', connection_id,
    'provena/calcom.connection.setup.requested.v1',
    pg_catalog.jsonb_build_object(
      'schemaVersion', 1, 'correlationId', invite.correlation_id, 'causationId', null,
      'outboxEventId', outbox_id, 'companyId', invite.company_id, 'roleId', null,
      'candidacyId', null, 'recordId', connection_id),
    1,
    'calcom.connection.setup.requested.v1:' || connection_id::text || ':'
      || coalesce(account.setup_generation, 1)::text,
    invite.correlation_id, null);
  return pg_catalog.jsonb_build_object('outcome', 'accepted', 'outboxEventId', outbox_id,
    'correlationId', invite.correlation_id);
end
$function$;

comment on function private.request_booking_connection_setup(uuid, text, text, text, text) is
  'Internal. Binds a valid invitation to its hiring manager connection for one booking provider, stores the encrypted credential and writes provena/calcom.connection.setup.requested.v1 in the same transaction. Refuses with already_connected_other_provider while another provider is live for the Company and hiring manager. Outcomes: accepted, pending, unavailable, already_connected_other_provider. No grant.';

create function private.request_booking_teardown(p_connection_id uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  outbox_id uuid := pg_catalog.gen_random_uuid();
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  perform 1 from app.provider_connections where id = p_connection_id for update;
  if account.provider_connection_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if exists (select 1 from app.provider_connections where id = p_connection_id and status = 'disconnected')
    and account.work_operation is distinct from 'setup' then
    return pg_catalog.jsonb_build_object('outcome', 'already_disconnected');
  end if;
  update app.provider_connections set status = 'disconnected', updated_at = now_value
  where id = p_connection_id;
  update app.booking_connect_invitations set status = 'revoked', revoked_at = now_value
  where provider_connection_id = p_connection_id and status <> 'revoked';
  update app.booking_accounts set
    pending_credential_envelope = null, pending_verifier_envelope = null,
    -- A setup the worker holds becomes a teardown under the same claim, so
    -- whatever it creates at the provider is removed when it settles.
    work_operation = case when access_token_envelope is null and work_status <> 'claimed' then null
      else 'teardown' end,
    work_status = case when work_status = 'claimed' then 'claimed'
      when access_token_envelope is null then 'idle' else 'pending' end,
    next_attempt_at = case when access_token_envelope is null and work_status <> 'claimed' then null
      else now_value end,
    attempt_count = 0, setup_generation = setup_generation + 1,
    retired_at = coalesce(retired_at, now_value), updated_at = now_value
  where provider_connection_id = p_connection_id
  returning * into account;
  if account.work_operation = 'teardown' then
    insert into app.outbox_events (
      id, aggregate_type, aggregate_id, event_type, payload_json,
      payload_schema_version, idempotency_key, correlation_id, causation_id)
    values (outbox_id, 'provider_connection', p_connection_id,
      'provena/calcom.connection.setup.requested.v1',
      pg_catalog.jsonb_build_object(
        'schemaVersion', 1, 'correlationId', p_correlation_id, 'causationId', null,
        'outboxEventId', outbox_id, 'companyId', account.company_id, 'roleId', null,
        'candidacyId', null, 'recordId', p_connection_id),
      1, 'calcom.connection.setup.requested.v1:' || p_connection_id::text || ':'
        || account.setup_generation::text,
      p_correlation_id, null);
    return pg_catalog.jsonb_build_object('outcome', 'accepted', 'outboxEventId', outbox_id,
      'correlationId', p_correlation_id);
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'accepted', 'outboxEventId', null,
    'correlationId', p_correlation_id);
end
$function$;

comment on function private.request_booking_teardown(uuid, uuid) is
  'Internal. Marks a booking connection disconnected and retired at once (intake refuses it from this moment, and the hiring manager may connect another provider) and writes the teardown intent. No grant.';

-- Web doors.
create function private.create_booking_connect_invitation(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_email text,
  p_token_hash text, p_idempotency_key uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  idem app.idempotency_records%rowtype;
  command_hash text;
  created_id uuid := pg_catalog.gen_random_uuid();
  receipt jsonb;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or p_idempotency_key is null or p_correlation_id is null
    or normalized_email is null or pg_catalog.length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  perform 1 from app.companies where id = p_company_id and status = 'active' for update;
  if not found then return pg_catalog.jsonb_build_object('outcome', 'not_found'); end if;
  -- Only a hiring manager already named on one of this Company's live Roles can
  -- be invited, so a typo cannot open a connection for a stranger.
  if not exists (select 1 from app.roles where company_id = p_company_id
    and status <> 'archived' and pg_catalog.lower(hiring_manager_email::text) = normalized_email) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  command_hash := pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('command', 'create_booking_connect_invitation',
      'actorMemberId', p_actor_member_id, 'companyId', p_company_id,
      'email', normalized_email, 'tokenHash', p_token_hash)::text, 'UTF8'), 'sha256'), 'hex');
  select * into idem from app.idempotency_records
  where scope = 'booking-invitation:' || p_company_id::text
    and idempotency_key = p_idempotency_key::text for update;
  if idem.id is not null then
    if idem.request_hash <> command_hash then
      return pg_catalog.jsonb_build_object('outcome', 'idempotency_conflict');
    end if;
    return idem.response_json;
  end if;
  update app.booking_connect_invitations set status = 'revoked', revoked_at = now_value
  where company_id = p_company_id and email = normalized_email and status in ('pending', 'failed');
  insert into app.booking_connect_invitations (
    id, company_id, email, token_hash, created_by_member_id, correlation_id)
  values (created_id, p_company_id, normalized_email, p_token_hash, p_actor_member_id, p_correlation_id);
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id, after_json, occurred_at)
  values ('booking.invitation_created', 'booking_connect_invitation', created_id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('companyId', p_company_id), now_value);
  receipt := pg_catalog.jsonb_build_object('outcome', 'accepted', 'invitationId', created_id,
    'expiresAt', now_value + interval '7 days');
  insert into app.idempotency_records (
    scope, idempotency_key, request_hash, status, resource_type, resource_id,
    response_json, started_at, completed_at, expires_at)
  values ('booking-invitation:' || p_company_id::text, p_idempotency_key::text, command_hash,
    'completed', 'booking_connect_invitation', created_id, receipt, now_value, now_value,
    now_value + interval '24 hours');
  return receipt;
end
$function$;

comment on function private.create_booking_connect_invitation(uuid, uuid, uuid, text, text, uuid, uuid) is
  'Active-Member door. Creates a seven-day booking connect link for a hiring manager named on a live Role of an active Company and revokes their earlier unused links. Outcomes: accepted, actor_forbidden, invalid_request, not_found, idempotency_conflict. Web only.';

create function private.load_booking_connections(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or not exists (select 1 from app.companies where id = p_company_id) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyId', p_company_id,
    'hiringManagers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'email', person.email,
        'roleTitles', coalesce((select pg_catalog.jsonb_agg(r.title order by r.title, r.id)
          from app.roles r where r.company_id = p_company_id and r.status <> 'archived'
            and pg_catalog.lower(r.hiring_manager_email::text) = person.email), '[]'::jsonb),
        'roles', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('roleId', r.id,
            'title', r.title, 'linkTool', private.scheduling_link_tool(r.scheduling_url))
            order by r.title, r.id)
          from app.roles r where r.company_id = p_company_id and r.status <> 'archived'
            and pg_catalog.lower(r.hiring_manager_email::text) = person.email), '[]'::jsonb),
        -- The live connection, or else the most recently retired one.
        'connection', (
          select pg_catalog.jsonb_build_object('id', c.id, 'provider', a.provider, 'status', c.status::text,
            'workOperation', a.work_operation, 'lastErrorCode', a.last_error_code,
            'connectedAt', c.connected_at,
            'emailMismatch', a.provider_email is not null and pg_catalog.lower(a.provider_email) <> a.hiring_manager_email)
          from app.booking_accounts a join app.provider_connections c on c.id = a.provider_connection_id
          where a.company_id = p_company_id and a.hiring_manager_email = person.email
          order by (a.retired_at is null) desc, a.retired_at desc, a.provider_connection_id
          limit 1),
        'invitation', (
          select pg_catalog.jsonb_build_object('id', v.id,
            'status', case when v.status in ('pending', 'failed') and v.expires_at <= pg_catalog.statement_timestamp()
              then 'expired' else v.status end,
            'expiresAt', v.expires_at)
          from app.booking_connect_invitations v
          where v.company_id = p_company_id and v.email = person.email and v.status <> 'revoked'
          order by v.created_at desc, v.id limit 1))
        order by person.email)
      from (
        select pg_catalog.lower(r.hiring_manager_email::text) as email from app.roles r
        where r.company_id = p_company_id and r.status <> 'archived' and r.hiring_manager_email is not null
        union
        select a.hiring_manager_email from app.booking_accounts a where a.company_id = p_company_id
      ) as person), '[]'::jsonb));
end
$function$;

comment on function private.load_booking_connections(uuid, uuid, uuid) is
  'Active-Member read. Each hiring manager of a Company with their Roles and each Role''s link tool, their live booking connection (or else the most recently retired one) with its provider, and their latest link. Outcomes: loaded, actor_forbidden, not_found. Web only.';

create function private.load_booking_connect_invitation(p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  invite app.booking_connect_invitations%rowtype;
  account app.booking_accounts%rowtype;
  status_value text;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.booking_connect_invitations where token_hash = p_token_hash;
  if invite.id is null or invite.status = 'revoked' or invite.expires_at <= pg_catalog.statement_timestamp()
    or not exists (select 1 from app.companies where id = invite.company_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into account from app.booking_accounts where provider_connection_id = invite.provider_connection_id;
  status_value := invite.status;
  if invite.status = 'connected' and not exists (select 1 from app.provider_connections
    where id = invite.provider_connection_id and status = 'connected') then
    status_value := 'disconnected';
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'invitationId', invite.id,
    'companyName', (select name from app.companies where id = invite.company_id),
    'email', invite.email, 'expiresAt', invite.expires_at, 'status', status_value,
    'errorCode', case when invite.status = 'failed' then account.last_error_code else null end,
    'provider', account.provider,
    'liveProvider', (select a.provider from app.booking_accounts a where a.company_id = invite.company_id
      and a.hiring_manager_email = invite.email and a.retired_at is null));
end
$function$;

comment on function private.load_booking_connect_invitation(text) is
  'Public bearer read. The token hash binds exactly one invitation; unknown, expired and revoked links are indistinguishable. Also names the provider the link connected and the provider live for the hiring manager, if any. Web only.';

create function private.begin_booking_oauth(p_provider text, p_token_hash text, p_state_hash text, p_verifier_envelope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare invite app.booking_connect_invitations%rowtype;
begin
  if p_provider is null or p_provider not in ('calcom', 'calendly', 'google_calendar')
    or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
    or p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$' or p_state_hash = p_token_hash
    or not private.calcom_envelope_is_valid(p_verifier_envelope) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.booking_connect_invitations where token_hash = p_token_hash for update;
  if invite.id is null or invite.status not in ('pending', 'failed')
    or invite.expires_at <= pg_catalog.transaction_timestamp()
    or not exists (select 1 from app.companies where id = invite.company_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  if private.booking_pair_is_held_by_other_provider(invite.company_id, invite.email, p_provider) then
    return pg_catalog.jsonb_build_object('outcome', 'already_connected_other_provider');
  end if;
  insert into app.oauth_states (provider, state_hash, pkce_verifier_ciphertext_or_secret_ref,
    initiated_by_member_id, return_path, expires_at, booking_invitation_id)
  values (p_provider, p_state_hash, p_verifier_envelope, invite.created_by_member_id,
    case p_provider when 'calcom' then '/connect/calcom' else '/connect/calendar' end,
    pg_catalog.transaction_timestamp() + interval '10 minutes', invite.id);
  return pg_catalog.jsonb_build_object('outcome', 'accepted');
end
$function$;

comment on function private.begin_booking_oauth(text, text, text, text) is
  'Public bearer door. Records a ten-minute sign-in state for the chosen booking provider against a usable link. Outcomes: accepted, unavailable, already_connected_other_provider. Web only.';

create function private.complete_booking_oauth(p_provider text, p_state_hash text, p_code_envelope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare state_row app.oauth_states%rowtype;
begin
  if p_provider is null or p_provider not in ('calcom', 'calendly', 'google_calendar')
    or p_state_hash is null or p_state_hash !~ '^[a-f0-9]{64}$'
    or not private.calcom_envelope_is_valid(p_code_envelope) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  -- A state minted for one provider completes only at that provider's callback.
  select * into state_row from app.oauth_states
  where state_hash = p_state_hash and provider = p_provider for update;
  if state_row.id is null or state_row.consumed_at is not null
    or state_row.expires_at <= pg_catalog.transaction_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  update app.oauth_states set consumed_at = pg_catalog.transaction_timestamp(),
    pkce_verifier_ciphertext_or_secret_ref = null
  where id = state_row.id;
  return private.request_booking_connection_setup(state_row.booking_invitation_id, p_provider, 'oauth',
    p_code_envelope, state_row.pkce_verifier_ciphertext_or_secret_ref);
end
$function$;

comment on function private.complete_booking_oauth(text, text, text) is
  'Public callback door. Consumes the provider''s sign-in state once and requests setup with the encrypted code. Outcomes: accepted, pending, unavailable, already_connected_other_provider. Web only.';

create function private.disconnect_booking_connection(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_connection_id uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare result jsonb;
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_connection_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.provider_connections where id = p_connection_id
    and provider in ('calcom', 'calendly', 'google_calendar')) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  result := private.request_booking_teardown(p_connection_id, p_correlation_id);
  if result->>'outcome' = 'accepted' then
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, member_id, correlation_id, occurred_at)
    values ('booking.connection_disconnected', 'provider_connection', p_connection_id,
      'member'::app.actor_kind, p_actor_member_id, p_correlation_id, pg_catalog.transaction_timestamp());
  end if;
  return result;
end
$function$;

comment on function private.disconnect_booking_connection(uuid, uuid, uuid, uuid) is
  'Active-Member door. Disconnects and retires a booking connection of any provider and requests its teardown. Outcomes: accepted, already_disconnected, actor_forbidden, invalid_request, not_found. Web only.';

create function private.disconnect_booking_connection_by_invitation(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare invite app.booking_connect_invitations%rowtype; result jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select * into invite from app.booking_connect_invitations where token_hash = p_token_hash for update;
  if invite.id is null or invite.provider_connection_id is null or invite.status not in ('connected', 'connecting')
    or invite.expires_at <= pg_catalog.transaction_timestamp() then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  result := private.request_booking_teardown(invite.provider_connection_id, invite.correlation_id);
  if result->>'outcome' <> 'accepted' then return pg_catalog.jsonb_build_object('outcome', 'unavailable'); end if;
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, correlation_id, occurred_at)
  values ('booking.connection_disconnected', 'provider_connection', invite.provider_connection_id,
    'system'::app.actor_kind, invite.correlation_id, pg_catalog.transaction_timestamp());
  return result;
end
$function$;

comment on function private.disconnect_booking_connection_by_invitation(text) is
  'Public bearer door. Lets the hiring manager disconnect the connection their own link made. Outcomes: accepted, unavailable. Web only.';

create function private.load_role_meeting_bookings(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_role_id is null or not exists (select 1 from app.roles where id = p_role_id) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'roleId', p_role_id,
    'bookings', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('candidacyId', latest.candidacy_id,
        'startAt', latest.start_at, 'endAt', latest.end_at, 'status', latest.status,
        'provider', latest.provider)
        order by latest.candidacy_id)
      from (
        select distinct on (b.candidacy_id) b.candidacy_id, b.start_at, b.end_at, b.status, b.provider
        from app.meeting_bookings b join app.candidacies c on c.id = b.candidacy_id
        where c.role_id = p_role_id and b.match_state in ('matched', 'linked')
        order by b.candidacy_id, (b.status in ('accepted', 'pending', 'rescheduled')) desc,
          b.updated_at desc, b.id desc
      ) latest), '[]'::jsonb));
end
$function$;

comment on function private.load_role_meeting_bookings(uuid, uuid, uuid) is
  'Active-Member read. The latest kept (else latest) matched or linked booking per candidacy on a Role, with its provider. Outcomes: loaded, actor_forbidden, not_found. Web only.';

create function private.load_ambiguous_meeting_bookings(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_company_id is null or not exists (select 1 from app.companies where id = p_company_id) then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'bookings', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', b.id, 'provider', b.provider,
      'startAt', b.start_at, 'status', b.status, 'attendeeEmail', b.attendee_email,
      'options', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('candidacyId', o.candidacy_id,
        'candidateName', o.candidate_name, 'roleTitle', o.role_title, 'pipelineState', o.pipeline_state)
        order by o.role_title, o.candidate_name, o.candidacy_id)
        from private.meeting_booking_candidates(b.id) o), '[]'::jsonb))
      order by b.start_at, b.id)
    from app.meeting_bookings b where b.company_id = p_company_id and b.match_state = 'ambiguous'), '[]'::jsonb));
end
$function$;

comment on function private.load_ambiguous_meeting_bookings(uuid, uuid, uuid) is
  'Active-Member read. A Company''s ambiguous bookings of every provider with the candidacies a Member may link each to. Outcomes: loaded, actor_forbidden, not_found. Web only.';

create function private.resolve_meeting_booking(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_booking_id uuid, p_action text,
  p_candidacy_id uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare booking app.meeting_bookings%rowtype; now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_booking_id is null or p_correlation_id is null or p_action is null or p_action not in ('link', 'dismiss')
    or (p_action = 'link') <> (p_candidacy_id is not null) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select * into booking from app.meeting_bookings where id = p_booking_id for update;
  if booking.id is null then return pg_catalog.jsonb_build_object('outcome', 'not_found'); end if;
  if booking.match_state <> 'ambiguous' then
    return pg_catalog.jsonb_build_object('outcome', 'state_conflict');
  end if;
  if p_action = 'dismiss' then
    update app.meeting_bookings set match_state = 'dismissed', dismissed_at = now_value,
      dismissed_by_member_id = p_actor_member_id, updated_at = now_value where id = booking.id;
  else
    -- Only a candidacy whose email is the attendee's, at the booking's own
    -- Company, can be chosen.
    if not exists (select 1 from private.meeting_booking_candidates(booking.id) o where o.candidacy_id = p_candidacy_id) then
      return pg_catalog.jsonb_build_object('outcome', 'not_found');
    end if;
    update app.meeting_bookings set match_state = 'linked', candidacy_id = p_candidacy_id,
      linked_by_member_id = p_actor_member_id, updated_at = now_value where id = booking.id;
    if booking.status = 'accepted' then
      perform private.schedule_candidacy_from_booking(p_candidacy_id, booking.id, 'member',
        p_actor_member_id, null, 'member_link', p_correlation_id);
    end if;
  end if;
  insert into app.audit_events (action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at)
  values ('booking.booking_' || case p_action when 'link' then 'linked' else 'dismissed' end, 'meeting_booking',
    booking.id, 'member', p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('candidacyId', p_candidacy_id), now_value);
  return pg_catalog.jsonb_build_object('outcome', 'accepted');
end
$function$;

comment on function private.resolve_meeting_booking(uuid, uuid, uuid, text, uuid, uuid) is
  'Active-Member door. Links an ambiguous booking to one of its candidate candidacies (moving an introduced candidacy to scheduled when the booking is accepted) or dismisses it. Outcomes: accepted, actor_forbidden, invalid_request, not_found, state_conflict. Web only.';

-- submit_calcom_api_key keeps its name: only cal.com takes a pasted key.
create or replace function private.submit_calcom_api_key(p_token_hash text, p_key_envelope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare invite_id uuid; result jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
    or not private.calcom_envelope_is_valid(p_key_envelope) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  select id into invite_id from app.booking_connect_invitations where token_hash = p_token_hash;
  if invite_id is null then return pg_catalog.jsonb_build_object('outcome', 'unavailable'); end if;
  result := private.request_booking_connection_setup(invite_id, 'calcom', 'api_key', p_key_envelope, null);
  -- Every deployed reader of this door knows only accepted, pending and
  -- unavailable; a page can tell another provider is live from the link read.
  if result->>'outcome' = 'already_connected_other_provider' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  return result;
end
$function$;

comment on function private.submit_calcom_api_key(text, text) is
  'Public bearer door. Requests cal.com setup with an encrypted pasted API key. Outcomes: accepted, pending, unavailable (also while another provider is live for the hiring manager). Web only.';

-- Worker doors: connection work.
create function private.claim_booking_connection_work(p_provider text, p_connection_id uuid, p_claim_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare account app.booking_accounts%rowtype; connection app.provider_connections%rowtype;
begin
  if p_claim_token is null
    or (p_provider is not null and p_provider not in ('calcom', 'calendly', 'google_calendar')) then
    return null;
  end if;
  -- A claim older than the five-minute lease was interrupted. Setup may have
  -- created a subscription, so the retry replaces any at Provena's URL.
  update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
    next_attempt_at = pg_catalog.transaction_timestamp()
  where work_status = 'claimed' and claimed_at < pg_catalog.transaction_timestamp() - interval '5 minutes';
  select * into account from app.booking_accounts
  where work_status = 'pending' and next_attempt_at <= pg_catalog.transaction_timestamp()
    and (p_connection_id is null or provider_connection_id = p_connection_id)
    and (p_provider is null or provider = p_provider)
  order by next_attempt_at, provider_connection_id limit 1 for update skip locked;
  if account.provider_connection_id is null then return null; end if;
  select * into connection from app.provider_connections where id = account.provider_connection_id;
  update app.booking_accounts set work_status = 'claimed', claim_token = p_claim_token,
    claimed_at = pg_catalog.transaction_timestamp(), attempt_count = attempt_count + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where provider_connection_id = account.provider_connection_id;
  return pg_catalog.jsonb_build_object(
    'connectionId', account.provider_connection_id, 'publicId', connection.public_id,
    'provider', account.provider,
    'operation', account.work_operation, 'authKind', account.auth_kind,
    'attempt', account.attempt_count + 1,
    'credentialEnvelope', account.pending_credential_envelope,
    'verifierEnvelope', account.pending_verifier_envelope,
    'accessTokenEnvelope', account.access_token_envelope,
    'refreshTokenEnvelope', account.refresh_token_envelope,
    'accessTokenExpiresAt', account.access_token_expires_at,
    'subscriptionId', account.subscription_id,
    'subscriptionCreator', account.subscription_creator,
    'subscriptionResourceId', account.subscription_resource_id);
end
$function$;

comment on function private.claim_booking_connection_work(text, uuid, uuid) is
  'Worker door. Claims one due setup or teardown, of one provider or (null) any, for five minutes. Returns null when nothing is due. Worker only.';

create function private.settle_booking_connection_work(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  outcome_value text := p_result->>'outcome';
  now_value timestamptz := pg_catalog.transaction_timestamp();
  error_code text := p_result->>'errorCode';
begin
  select * into account from app.booking_accounts
  where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.work_status <> 'claimed'
    or account.claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  perform 1 from app.provider_connections where id = p_connection_id for update;
  if error_code is not null and error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'booking settlement error code is invalid';
  end if;

  if outcome_value = 'connected' and account.work_operation in ('setup', 'teardown') then
    if not private.calcom_envelope_is_valid(p_result->>'accessTokenEnvelope')
      or not private.calcom_envelope_is_valid(p_result->>'webhookSecretEnvelope')
      or not private.booking_identifier_is_valid(account.provider, 'subscription', p_result->>'subscriptionId')
      or (p_result->>'subscriptionCreator' is not null and (account.provider <> 'calendly'
        or p_result->>'subscriptionCreator' !~ '^https://api[.]calendly[.]com/(users|organizations)/[A-Za-z0-9_-]{1,64}$'))
      or (p_result->>'subscriptionResourceId' is not null and (account.provider <> 'google_calendar'
        or not (p_result->>'subscriptionResourceId' ~ '^[[:graph:]]+$' and pg_catalog.length(p_result->>'subscriptionResourceId') <= 512)))
      or (p_result->>'subscriptionExpiresAt' is not null and account.provider <> 'google_calendar')
      or (p_result->>'syncToken' is not null and (account.provider <> 'google_calendar'
        or not (p_result->>'syncToken' ~ '^[[:graph:]]+$' and pg_catalog.length(p_result->>'syncToken') <= 2048))) then
      raise exception 'booking settlement is malformed';
    end if;
  end if;

  if account.work_operation = 'setup' and outcome_value = 'connected' then
    if (p_result->>'refreshTokenEnvelope' is not null
        and not private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope'))
      or not private.booking_identifier_is_valid(account.provider, 'user', p_result->>'providerUserId') then
      raise exception 'booking settlement is malformed';
    end if;
    update app.booking_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, attempt_count = 0, last_error_code = null,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = p_result->>'accessTokenEnvelope',
      refresh_token_envelope = p_result->>'refreshTokenEnvelope',
      access_token_expires_at = (p_result->>'accessTokenExpiresAt')::timestamptz,
      provider_user_id = p_result->>'providerUserId',
      provider_email = nullif(pg_catalog.lower(pg_catalog.btrim(p_result->>'providerEmail')), ''),
      subscription_id = p_result->>'subscriptionId',
      webhook_secret_envelope = p_result->>'webhookSecretEnvelope',
      subscription_creator = p_result->>'subscriptionCreator',
      subscription_resource_id = p_result->>'subscriptionResourceId',
      subscription_expires_at = (p_result->>'subscriptionExpiresAt')::timestamptz,
      sync_token = p_result->>'syncToken',
      -- A catch-up still running holds the replaced credential, so it loses its
      -- claim rather than writing that credential over this one.
      reconcile_claim_token = null, reconcile_claimed_at = null,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set status = 'connected', connected_at = now_value,
      revoked_at = null, last_health_check_at = now_value, last_error_code = null, updated_at = now_value
    where id = p_connection_id;
    update app.booking_connect_invitations set status = 'connected'
    where provider_connection_id = p_connection_id and status = 'connecting';
    return 'settled';
  end if;

  -- A disconnect that arrived while setup was in flight: keep what setup
  -- created so the teardown can remove it, then let the teardown run.
  if account.work_operation = 'teardown' and outcome_value = 'connected' then
    update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
      next_attempt_at = now_value, attempt_count = 0,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = p_result->>'accessTokenEnvelope',
      refresh_token_envelope = case when private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope')
        then p_result->>'refreshTokenEnvelope' else null end,
      access_token_expires_at = (p_result->>'accessTokenExpiresAt')::timestamptz,
      subscription_id = p_result->>'subscriptionId',
      webhook_secret_envelope = p_result->>'webhookSecretEnvelope',
      subscription_creator = p_result->>'subscriptionCreator',
      subscription_resource_id = p_result->>'subscriptionResourceId',
      subscription_expires_at = (p_result->>'subscriptionExpiresAt')::timestamptz,
      reconcile_claim_token = null, reconcile_claimed_at = null,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    return 'settled';
  end if;

  if account.work_operation = 'teardown' and outcome_value in ('torn_down', 'failed') then
    -- With no access token there is nothing a retry could remove.
    if outcome_value = 'failed' and coalesce((p_result->>'retryable')::boolean, false)
      and account.attempt_count < 5 and account.access_token_envelope is not null then
      update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
        next_attempt_at = now_value + pg_catalog.make_interval(mins => 5 * account.attempt_count),
        last_error_code = error_code, updated_at = now_value
      where provider_connection_id = p_connection_id;
      return 'settled';
    end if;
    -- After the last attempt the secrets go regardless: the hiring manager can
    -- still revoke Provena's access at the provider, and Provena keeps nothing usable.
    update app.booking_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, attempt_count = 0,
      last_error_code = case when outcome_value = 'failed' then 'teardown_incomplete' else null end,
      pending_credential_envelope = null, pending_verifier_envelope = null,
      access_token_envelope = null, refresh_token_envelope = null, access_token_expires_at = null,
      subscription_id = null, webhook_secret_envelope = null, subscription_creator = null,
      subscription_resource_id = null, subscription_expires_at = null, sync_token = null,
      token_lease_token = null, token_lease_expires_at = null,
      -- A catch-up still running loses its claim, so it cannot write a token
      -- back once the secrets are gone.
      reconcile_claim_token = null, reconcile_claimed_at = null, updated_at = now_value
    where provider_connection_id = p_connection_id;
    return 'settled';
  end if;

  if account.work_operation = 'setup' and outcome_value = 'failed' then
    -- A consumed OAuth code cannot be exchanged twice, so only an untouched
    -- credential is retried.
    if coalesce((p_result->>'retryable')::boolean, false) and account.attempt_count < 5
      and not coalesce((p_result->>'credentialConsumed')::boolean, false) then
      update app.booking_accounts set work_status = 'pending', claim_token = null, claimed_at = null,
        next_attempt_at = now_value + pg_catalog.make_interval(mins => 2 * account.attempt_count),
        last_error_code = error_code, updated_at = now_value
      where provider_connection_id = p_connection_id;
      return 'settled';
    end if;
    update app.booking_accounts set
      work_operation = null, work_status = 'idle', claim_token = null, claimed_at = null,
      next_attempt_at = null, last_error_code = coalesce(error_code, 'setup_failed'),
      pending_credential_envelope = null, pending_verifier_envelope = null,
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set
      -- A rejected new credential leaves an earlier working connection as it
      -- was: its own token and subscription are untouched.
      status = case when coalesce((p_result->>'revoked')::boolean, false) then 'revoked'::app.connection_status
        else status end,
      revoked_at = case when coalesce((p_result->>'revoked')::boolean, false) then now_value else revoked_at end,
      last_health_check_at = now_value, last_error_code = coalesce(error_code, 'setup_failed'),
      updated_at = now_value
    where id = p_connection_id;
    -- A setup that failed for good on a connection that is not working and
    -- holds no token (a first attempt, or a reconnect after its teardown
    -- finished) releases the hiring manager to try another provider. A row that
    -- still holds a token stays live, so it can still be seen and disconnected.
    update app.booking_accounts set retired_at = now_value
    where provider_connection_id = p_connection_id and retired_at is null
      and access_token_envelope is null
      and not exists (select 1 from app.provider_connections
        where id = p_connection_id and status = 'connected');
    -- A retired connection no longer needs a new link, so its unhealthy task closes.
    if found then
      perform private.complete_calcom_task('booking_connection_unhealthy:' || p_connection_id::text);
    end if;
    update app.booking_connect_invitations set status = 'failed'
    where provider_connection_id = p_connection_id and status = 'connecting';
    return 'settled';
  end if;
  raise exception 'booking settlement outcome does not match the claimed work';
end
$function$;

comment on function private.settle_booking_connection_work(uuid, uuid, jsonb) is
  'Worker door. Fenced on the claim token: records a finished setup (tokens, provider user and email, subscription and its provider-specific detail), a teardown, or a failure. Returns settled or claim_lost. Worker only.';

-- Token refresh lease. A refresh takes the lease, saves the rotated tokens
-- only if the refresh envelope it started from is still the stored one, and
-- releases the lease.
create function private.take_booking_token_lease(p_connection_id uuid, p_lease_token uuid, p_lease_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare account app.booking_accounts%rowtype; now_value timestamptz := pg_catalog.clock_timestamp();
begin
  if p_connection_id is null or p_lease_token is null or p_lease_seconds is null
    or p_lease_seconds not between 10 and 300 then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  -- A teardown may need a fresh access token to remove the subscription, so
  -- a retired connection still being torn down can take the lease.
  if account.provider_connection_id is null or account.access_token_envelope is null
    or (account.work_operation is distinct from 'teardown' and (account.retired_at is not null
      or not exists (select 1 from app.provider_connections where id = p_connection_id
        and status in ('connected', 'degraded')))) then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  if account.token_lease_token is not null and account.token_lease_token <> p_lease_token
    and account.token_lease_expires_at > now_value then
    return pg_catalog.jsonb_build_object('outcome', 'busy', 'leaseExpiresAt', account.token_lease_expires_at);
  end if;
  update app.booking_accounts set token_lease_token = p_lease_token,
    token_lease_expires_at = now_value + pg_catalog.make_interval(secs => p_lease_seconds)
  where provider_connection_id = p_connection_id
  returning * into account;
  return pg_catalog.jsonb_build_object('outcome', 'taken', 'connectionId', account.provider_connection_id,
    'provider', account.provider, 'authKind', account.auth_kind,
    'accessTokenEnvelope', account.access_token_envelope,
    'refreshTokenEnvelope', account.refresh_token_envelope,
    'accessTokenExpiresAt', account.access_token_expires_at,
    'leaseExpiresAt', account.token_lease_expires_at);
end
$function$;

comment on function private.take_booking_token_lease(uuid, uuid, integer) is
  'Worker door. Takes (or extends) the token refresh lease of a live connection, or of one being torn down, for 10 to 300 seconds and returns its current token envelopes. Outcomes: taken, busy, unavailable, invalid_request. Worker only.';

create function private.store_booking_tokens(
  p_connection_id uuid, p_lease_token uuid, p_previous_refresh_envelope text,
  p_access_token_envelope text, p_refresh_token_envelope text, p_access_token_expires_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare account app.booking_accounts%rowtype;
begin
  if p_connection_id is null or p_lease_token is null
    or not private.calcom_envelope_is_valid(p_access_token_envelope)
    or (p_refresh_token_envelope is not null and not private.calcom_envelope_is_valid(p_refresh_token_envelope)) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  if account.token_lease_token is distinct from p_lease_token then
    return pg_catalog.jsonb_build_object('outcome', 'lease_lost');
  end if;
  if account.refresh_token_envelope is distinct from p_previous_refresh_envelope then
    return pg_catalog.jsonb_build_object('outcome', 'refresh_changed');
  end if;
  update app.booking_accounts set access_token_envelope = p_access_token_envelope,
    refresh_token_envelope = p_refresh_token_envelope,
    access_token_expires_at = p_access_token_expires_at,
    updated_at = pg_catalog.transaction_timestamp()
  where provider_connection_id = p_connection_id;
  return pg_catalog.jsonb_build_object('outcome', 'stored');
end
$function$;

comment on function private.store_booking_tokens(uuid, uuid, text, text, text, timestamptz) is
  'Worker door. Saves rotated tokens while the caller holds the refresh lease, compare-and-set on the refresh envelope it refreshed from. Outcomes: stored, lease_lost, refresh_changed, not_found, invalid_request. Worker only.';

create function private.release_booking_token_lease(p_connection_id uuid, p_lease_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_connection_id is null or p_lease_token is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  update app.booking_accounts set token_lease_token = null, token_lease_expires_at = null
  where provider_connection_id = p_connection_id and token_lease_token = p_lease_token;
  if not found then return pg_catalog.jsonb_build_object('outcome', 'not_held'); end if;
  return pg_catalog.jsonb_build_object('outcome', 'released');
end
$function$;

comment on function private.release_booking_token_lease(uuid, uuid) is
  'Worker door. Releases the token refresh lease if the caller still holds it. Outcomes: released, not_held, invalid_request. Worker only.';

-- Worker doors: webhooks and sync.
create function private.load_booking_webhook_secret(p_provider text, p_connection_public_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object('connectionId', c.id, 'secretEnvelope', a.webhook_secret_envelope)
  from app.provider_connections c join app.booking_accounts a on a.provider_connection_id = c.id
  where c.public_id = p_connection_public_id and c.provider = p_provider
    and p_provider in ('calcom', 'calendly', 'google_calendar')
    and c.status in ('connected', 'degraded') and c.revoked_at is null
    and a.webhook_secret_envelope is not null
$function$;

comment on function private.load_booking_webhook_secret(text, uuid) is
  'Worker door. The signing secret or channel token envelope of a connected or degraded booking connection by its public id, or null. Worker only.';

create function private.accept_booking_webhook(
  p_provider text, p_connection_public_id uuid, p_event_type text, p_payload jsonb, p_payload_sha256 text,
  p_dedupe_key text, p_authenticated_at timestamptz, p_received_at timestamptz, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare accepted record;
begin
  if p_provider is null or p_event_type is null
    or not ((p_provider = 'calcom' and p_event_type in ('BOOKING_CREATED', 'BOOKING_RESCHEDULED', 'BOOKING_CANCELLED'))
      or (p_provider = 'calendly' and p_event_type in ('invitee.created', 'invitee.canceled')))
    or p_payload is null or pg_catalog.jsonb_typeof(p_payload) <> 'object'
    or p_dedupe_key is null or p_dedupe_key !~ '^[a-f0-9]{64}$'
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[a-f0-9]{64}$' then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.provider_connections where public_id = p_connection_public_id
    and provider = p_provider and status in ('connected', 'degraded') and revoked_at is null) then
    return pg_catalog.jsonb_build_object('outcome', 'connection_not_found');
  end if;
  select * into accepted from private.accept_webhook_event(p_provider, p_connection_public_id, p_event_type,
    p_payload, p_payload_sha256, p_dedupe_key, p_authenticated_at, p_received_at, p_correlation_id);
  return pg_catalog.jsonb_build_object('outcome', accepted.outcome);
end
$function$;

comment on function private.accept_booking_webhook(text, uuid, text, jsonb, text, text, timestamptz, timestamptz, uuid) is
  'Worker door. Stores an authenticated, already-stripped cal.com or Calendly booking delivery in the shared webhook inbox for a live connection. Outcomes: accepted, duplicate, connection_not_found, invalid_request. Worker only.';

-- The common booking shape: uid, previousUid, status, startAt, endAt,
-- eventTypeRef, attendeeEmails, provenaRef, providerUpdatedAt. A tombstone is
-- uid and status cancelled only, and applies only to a stored uid.
create function private.apply_meeting_booking(p_connection_id uuid, p_booking jsonb, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  existing app.meeting_bookings%rowtype;
  provider_value text;
  uid_value text := p_booking->>'uid';
  previous_value text := nullif(p_booking->>'previousUid', '');
  status_value text := p_booking->>'status';
  tombstone boolean := pg_catalog.jsonb_typeof(p_booking) = 'object' and not (p_booking ? 'startAt');
  start_value timestamptz;
  end_value timestamptz;
  updated_value timestamptz;
  event_type_value text := nullif(p_booking->>'eventTypeRef', '');
  emails text[];
  matched_emails text[];
  match_count integer;
  ref_value text := nullif(p_booking->>'provenaRef', '');
  match_method_value text := 'email';
  transitioned boolean := false;
  matched_candidacy uuid;
  matched_email text;
  booking_id uuid;
  now_value timestamptz := pg_catalog.transaction_timestamp();
begin
  select provider into provider_value from app.booking_accounts where provider_connection_id = p_connection_id;
  provider_value := coalesce(provider_value, 'calcom');
  if p_connection_id is null or p_correlation_id is null or pg_catalog.jsonb_typeof(p_booking) is distinct from 'object'
    or not private.booking_identifier_is_valid(provider_value, 'booking_uid', uid_value) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end if;
  if tombstone then
    if status_value is distinct from 'cancelled' or exists (select 1 from pg_catalog.jsonb_object_keys(p_booking) k
      where k not in ('uid', 'status')) then
      return pg_catalog.jsonb_build_object('outcome', 'invalid');
    end if;
  else
    if (previous_value is not null and not private.booking_identifier_is_valid(provider_value, 'booking_uid', previous_value))
      or status_value is null or status_value not in ('accepted', 'pending', 'cancelled', 'rejected', 'rescheduled')
      or pg_catalog.jsonb_typeof(p_booking->'attendeeEmails') is distinct from 'array'
      or pg_catalog.jsonb_array_length(p_booking->'attendeeEmails') > 50
      or (event_type_value is not null and not (event_type_value ~ '^[[:graph:]]+$' and pg_catalog.length(event_type_value) <= 512)) then
      return pg_catalog.jsonb_build_object('outcome', 'invalid');
    end if;
    begin
      start_value := (p_booking->>'startAt')::timestamptz;
      end_value := (p_booking->>'endAt')::timestamptz;
      updated_value := (p_booking->>'providerUpdatedAt')::timestamptz;
    exception when others then
      return pg_catalog.jsonb_build_object('outcome', 'invalid');
    end;
    if start_value is null or end_value is null or end_value < start_value then
      return pg_catalog.jsonb_build_object('outcome', 'invalid');
    end if;
  end if;
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or not exists (select 1 from app.provider_connections
    where id = p_connection_id and provider = account.provider and status in ('connected', 'degraded')) then
    return pg_catalog.jsonb_build_object('outcome', 'connection_unavailable');
  end if;

  -- The original of a rescheduled booking reports itself cancelled; the row
  -- already follows the new uid, so that report is stale.
  select * into existing from app.meeting_bookings
  where provider_connection_id = p_connection_id and previous_uid = uid_value and booking_uid <> uid_value
  limit 1;
  if existing.id is not null then
    return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
  end if;

  if tombstone then
    select * into existing from app.meeting_bookings
    where provider_connection_id = p_connection_id and booking_uid = uid_value for update;
    if existing.id is null then
      return pg_catalog.jsonb_build_object('outcome', 'dropped');
    end if;
    update app.meeting_bookings set status = 'cancelled',
      cancelled_at = coalesce(cancelled_at, now_value), updated_at = now_value
    where id = existing.id;
    return pg_catalog.jsonb_build_object('outcome', 'updated', 'bookingId', existing.id,
      'candidacyId', existing.candidacy_id, 'matchState', existing.match_state, 'transitioned', false);
  end if;

  select pg_catalog.array_agg(distinct pg_catalog.lower(pg_catalog.btrim(value)))
  into emails from pg_catalog.jsonb_array_elements_text(p_booking->'attendeeEmails') as value
  where pg_catalog.length(value) between 3 and 254;

  select * into existing from app.meeting_bookings
  where provider_connection_id = p_connection_id
    and (booking_uid = uid_value or (previous_value is not null and booking_uid = previous_value))
  order by (booking_uid = uid_value) desc limit 1 for update;
  if existing.id is not null then
    if existing.provider_updated_at is not null and updated_value is not null
      and updated_value < existing.provider_updated_at then
      return pg_catalog.jsonb_build_object('outcome', 'stale', 'bookingId', existing.id);
    end if;
    update app.meeting_bookings set
      booking_uid = uid_value,
      previous_uid = case when booking_uid <> uid_value then booking_uid else previous_uid end,
      event_type_ref = coalesce(event_type_value, event_type_ref),
      status = status_value, start_at = start_value, end_at = end_value,
      cancelled_at = case when status_value = 'cancelled' then coalesce(cancelled_at, now_value) else null end,
      provider_updated_at = coalesce(updated_value, provider_updated_at),
      updated_at = now_value
    where id = existing.id;
    -- A booking stored first as pending, declined or rescheduled moves its
    -- candidacy when it becomes accepted.
    if status_value = 'accepted' and existing.status <> 'accepted'
      and existing.match_state in ('matched', 'linked') then
      transitioned := private.schedule_candidacy_from_booking(existing.candidacy_id, existing.id, 'provider',
        null, p_connection_id, existing.match_method, p_correlation_id);
    end if;
    return pg_catalog.jsonb_build_object('outcome', 'updated', 'bookingId', existing.id,
      'candidacyId', existing.candidacy_id, 'matchState', existing.match_state, 'transitioned', transitioned);
  end if;

  -- A reference resolves only to a candidacy on a Role of this connection's
  -- own Company; a reference from anywhere else matches nothing and the
  -- attendee email is tried instead.
  if ref_value is not null and ref_value ~ '^[A-Za-z0-9_-]{22}$' then
    select c.id into matched_candidacy
    from app.candidacy_booking_refs ref_row
    join app.candidacies c on c.id = ref_row.candidacy_id
    join app.roles r on r.id = c.role_id and r.company_id = account.company_id
    where ref_row.ref = ref_value
      and c.current_pipeline_state in ('client_approved', 'introduced', 'scheduled', 'interviewing', 'offer');
    if matched_candidacy is not null then
      match_count := 1;
      match_method_value := 'ref';
      select pg_catalog.lower(m.normalized_value::text) into matched_email
      from app.candidacies c join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email'
      where c.id = matched_candidacy and pg_catalog.lower(m.normalized_value::text) = any (coalesce(emails, array[]::text[]))
      limit 1;
    end if;
  end if;

  if match_method_value = 'email' then
    -- Candidates introduced (or later) on this Company's Roles whose email is
    -- an attendee. A Role of another Company never matches.
    select pg_catalog.count(distinct c.id), (pg_catalog.array_agg(distinct c.id))[1],
      (pg_catalog.array_agg(distinct pg_catalog.lower(m.normalized_value::text)))[1],
      pg_catalog.array_agg(distinct pg_catalog.lower(m.normalized_value::text))
    into match_count, matched_candidacy, matched_email, matched_emails
    from app.candidacies c
    join app.roles r on r.id = c.role_id and r.company_id = account.company_id
    join app.contact_methods m on m.person_id = c.person_id and m.kind = 'email' and m.invalidated_at is null
    where c.current_pipeline_state in ('introduced', 'scheduled', 'interviewing', 'offer')
      and pg_catalog.lower(m.normalized_value::text) = any (coalesce(emails, array[]::text[]));
  end if;
  if match_count = 0 then
    return pg_catalog.jsonb_build_object('outcome', 'dropped');
  end if;
  insert into app.meeting_bookings (
    provider_connection_id, provider, company_id, booking_uid, previous_uid, event_type_ref, status,
    start_at, end_at, attendee_email, attendee_emails, provena_ref, candidacy_id, match_method, match_state,
    provider_updated_at, cancelled_at, correlation_id)
  values (p_connection_id, account.provider, account.company_id, uid_value, previous_value, event_type_value,
    status_value, start_value, end_value, matched_email,
    case when match_count > 1 then matched_emails else null end,
    case when match_method_value = 'ref' then ref_value else null end,
    case when match_count = 1 then matched_candidacy else null end, match_method_value,
    case when match_count = 1 then 'matched' else 'ambiguous' end,
    updated_value, case when status_value = 'cancelled' then now_value else null end, p_correlation_id)
  returning id into booking_id;
  -- An accepted booking moves only an introduced candidacy, and only to
  -- scheduled. Any later stage is recorded on the booking and left alone.
  if match_count = 1 and status_value = 'accepted' then
    transitioned := private.schedule_candidacy_from_booking(matched_candidacy, booking_id, 'provider',
      null, p_connection_id, match_method_value, p_correlation_id);
  end if;
  return pg_catalog.jsonb_build_object('outcome', case when match_count = 1 then 'matched' else 'ambiguous' end,
    'bookingId', booking_id, 'candidacyId', case when match_count = 1 then matched_candidacy else null end,
    'matchState', case when match_count = 1 then 'matched' else 'ambiguous' end,
    'transitioned', transitioned);
end
$function$;

comment on function private.apply_meeting_booking(uuid, jsonb, uuid) is
  'Worker door. Applies one booking in the common shape, or a tombstone, from a live connection of any provider: matches by reference then attendee email, drops anything unmatched before a write, and moves an introduced candidacy to scheduled whenever a matched or linked booking becomes accepted. Outcomes: matched, ambiguous, updated, stale, dropped, connection_unavailable, invalid. Worker only.';

create function private.process_booking_webhook(p_webhook_inbox_id uuid, p_claim_token uuid, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare inbox app.webhook_inbox%rowtype; applied jsonb; inbox_outcome text;
begin
  select * into inbox from app.webhook_inbox where id = p_webhook_inbox_id
    and provider in ('calcom', 'calendly') for update;
  if inbox.id is null or inbox.claim_token is distinct from p_claim_token or inbox.status <> 'processing' then
    return pg_catalog.jsonb_build_object('outcome', 'claim_lost');
  end if;
  -- The cal.com inbox projection names its event type eventTypeId.
  applied := private.apply_meeting_booking(inbox.provider_connection_id,
    case when inbox.provider = 'calcom' and inbox.payload_json ? 'eventTypeId'
      then (inbox.payload_json - 'eventTypeId')
        || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('eventTypeRef', inbox.payload_json->>'eventTypeId'))
      else inbox.payload_json end,
    inbox.correlation_id);
  inbox_outcome := case applied->>'outcome'
    when 'matched' then 'applied' when 'ambiguous' then 'applied' when 'updated' then 'applied'
    when 'stale' then 'informational' when 'dropped' then 'unmatched'
    when 'connection_unavailable' then 'unmatched' else 'unknown_event' end;
  update app.webhook_inbox set status = 'succeeded', outcome_code = inbox_outcome, processed_at = p_now,
    claimed_by = null, claim_token = null, lease_expires_at = null, last_error_code = null,
    payload_json = case when inbox_outcome = 'applied' then payload_json else '{"redacted":true}'::jsonb end,
    payload_redacted_at = case when inbox_outcome = 'applied' then payload_redacted_at else p_now end
  where id = inbox.id;
  return applied || pg_catalog.jsonb_build_object('inboxOutcome', inbox_outcome);
end
$function$;

comment on function private.process_booking_webhook(uuid, uuid, timestamptz) is
  'Worker door. Applies one claimed cal.com or Calendly inbox delivery and settles it, redacting any payload that applied nothing. Worker only.';

create function private.claim_booking_sync(p_provider text, p_claim_token uuid, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare claimed jsonb;
begin
  if p_claim_token is null or p_limit is null or p_limit not between 1 and 50
    or (p_provider is not null and p_provider not in ('calcom', 'calendly', 'google_calendar')) then
    return '[]'::jsonb;
  end if;
  with due as (
    select a.provider_connection_id from app.booking_accounts a
    join app.provider_connections c on c.id = a.provider_connection_id and c.provider = a.provider
    where (p_provider is null or a.provider = p_provider)
      and c.status in ('connected', 'degraded') and a.retired_at is null and a.work_operation is null
      and a.access_token_envelope is not null
      and (a.reconciled_at is null or a.reconciled_at <= pg_catalog.transaction_timestamp() - interval '50 minutes')
      and (a.reconcile_claimed_at is null or a.reconcile_claimed_at <= pg_catalog.transaction_timestamp() - interval '10 minutes')
    order by a.reconciled_at nulls first, a.provider_connection_id
    limit p_limit for update of a skip locked
  ), updated as (
    update app.booking_accounts a set reconcile_claim_token = p_claim_token,
      reconcile_claimed_at = pg_catalog.transaction_timestamp()
    from due where a.provider_connection_id = due.provider_connection_id
    returning a.*
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'connectionId', u.provider_connection_id, 'provider', u.provider, 'authKind', u.auth_kind,
    'accessTokenEnvelope', u.access_token_envelope, 'refreshTokenEnvelope', u.refresh_token_envelope,
    'accessTokenExpiresAt', u.access_token_expires_at,
    'cursor', coalesce(u.booking_cursor, pg_catalog.transaction_timestamp() - interval '7 days'),
    'syncToken', u.sync_token)
    order by u.provider_connection_id), '[]'::jsonb)
  into claimed from updated u;
  return claimed;
end
$function$;

comment on function private.claim_booking_sync(text, uuid, integer) is
  'Worker door. Claims up to 50 live connections, of one provider or (null) any, due an hourly catch-up for ten minutes. Worker only.';

create function private.load_booking_sync_claim(p_connection_id uuid, p_claim_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'connectionId', a.provider_connection_id, 'provider', a.provider, 'authKind', a.auth_kind,
    'accessTokenEnvelope', a.access_token_envelope, 'refreshTokenEnvelope', a.refresh_token_envelope,
    'accessTokenExpiresAt', a.access_token_expires_at,
    'cursor', coalesce(a.booking_cursor, a.reconcile_claimed_at - interval '7 days'),
    'syncToken', a.sync_token)
  from app.booking_accounts a
  where a.provider_connection_id = p_connection_id and a.reconcile_claim_token = p_claim_token
    and a.access_token_envelope is not null
    and a.reconcile_claimed_at > pg_catalog.statement_timestamp() - interval '10 minutes'
$function$;

comment on function private.load_booking_sync_claim(uuid, uuid) is
  'Worker door. Re-reads one connection''s catch-up claim while it is held. Worker only.';

create function private.finish_booking_sync(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  account app.booking_accounts%rowtype;
  now_value timestamptz := pg_catalog.transaction_timestamp();
  error_code text := p_result->>'errorCode';
begin
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.reconcile_claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  if error_code is not null and error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'booking sync error code is invalid';
  end if;
  if p_result->>'outcome' = 'reconciled' then
    if p_result->>'syncToken' is not null and (account.provider <> 'google_calendar'
      or not (p_result->>'syncToken' ~ '^[[:graph:]]+$' and pg_catalog.length(p_result->>'syncToken') <= 2048)) then
      raise exception 'booking sync token is malformed';
    end if;
    update app.booking_accounts set reconcile_claim_token = null, reconcile_claimed_at = null,
      reconciled_at = now_value,
      booking_cursor = greatest(booking_cursor, (p_result->>'cursor')::timestamptz),
      sync_token = coalesce(p_result->>'syncToken', sync_token),
      updated_at = now_value
    where provider_connection_id = p_connection_id;
    update app.provider_connections set status = 'connected', last_health_check_at = now_value,
      last_error_code = null, updated_at = now_value
    where id = p_connection_id and status in ('connected', 'degraded');
    return 'settled';
  end if;
  update app.booking_accounts set reconcile_claim_token = null, reconcile_claimed_at = null,
    reconciled_at = now_value, updated_at = now_value
  where provider_connection_id = p_connection_id;
  update app.provider_connections set
    status = case when coalesce((p_result->>'revoked')::boolean, false) then 'revoked'::app.connection_status
      else 'degraded'::app.connection_status end,
    revoked_at = case when coalesce((p_result->>'revoked')::boolean, false) then now_value else revoked_at end,
    last_health_check_at = now_value, last_error_code = coalesce(error_code, 'booking_sync_failed'),
    updated_at = now_value
  where id = p_connection_id and status in ('connected', 'degraded');
  return 'settled';
end
$function$;

comment on function private.finish_booking_sync(uuid, uuid, jsonb) is
  'Worker door. Fenced on the catch-up claim: advances the cursor (and Google sync token) and marks the connection healthy, or marks it degraded or revoked. Tokens are saved only through store_booking_tokens. Returns settled or claim_lost. Worker only.';

create function private.claim_meeting_booking_alert(p_alert_id uuid, p_claim_token uuid, p_channel_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare alert app.meeting_booking_alerts%rowtype;
begin
  if p_claim_token is null then return null; end if;
  update app.meeting_booking_alerts set status = 'pending', claim_token = null, claimed_at = null
  where status = 'claimed' and claimed_at < pg_catalog.transaction_timestamp() - interval '2 minutes';
  select * into alert from app.meeting_booking_alerts
  where status = 'pending' and next_attempt_at <= pg_catalog.transaction_timestamp()
    and (p_alert_id is null or id = p_alert_id)
  order by next_attempt_at, id limit 1 for update skip locked;
  if alert.id is null then return null; end if;
  if alert.attempt_count >= 10 then
    update app.meeting_booking_alerts set status = 'dead_lettered', last_error_code = 'retry_budget_exhausted'
    where id = alert.id;
    return null;
  end if;
  -- Refused before any name is read: the alert goes only to an internal
  -- channel, never to one Provena shares with a client.
  if p_channel_id is null or exists (select 1 from app.slack_channels ch where ch.channel_id = p_channel_id) then
    update app.meeting_booking_alerts set status = 'skipped',
      last_error_code = case when p_channel_id is null then 'channel_not_configured' else 'client_channel_refused' end
    where id = alert.id;
    return pg_catalog.jsonb_build_object('outcome', 'refused', 'alertId', alert.id,
      'errorCode', case when p_channel_id is null then 'channel_not_configured' else 'client_channel_refused' end);
  end if;
  update app.meeting_booking_alerts set status = 'claimed', claim_token = p_claim_token,
    claimed_at = pg_catalog.transaction_timestamp(), attempt_count = attempt_count + 1
  where id = alert.id;
  return (select pg_catalog.jsonb_build_object('outcome', 'claimed', 'alertId', alert.id, 'kind', alert.kind,
      'candidateName', p.full_name, 'roleTitle', r.title, 'companyName', co.name,
      'startAt', b.start_at, 'timeZone', coalesce(r.time_zone, co.time_zone), 'roleId', r.id)
    from app.meeting_bookings b join app.candidacies c on c.id = b.candidacy_id
    join app.people p on p.id = c.person_id join app.roles r on r.id = c.role_id
    join app.companies co on co.id = r.company_id
    where b.id = alert.booking_id);
end
$function$;

comment on function private.claim_meeting_booking_alert(uuid, uuid, text) is
  'Worker door. Claims one due booking alert for two minutes, refusing a missing or client-shared channel before any name is read. Worker only.';

create function private.settle_meeting_booking_alert(p_alert_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare alert app.meeting_booking_alerts%rowtype; outcome_value text := p_result->>'outcome';
begin
  select * into alert from app.meeting_booking_alerts where id = p_alert_id for update;
  if alert.id is null or alert.status <> 'claimed' or alert.claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  if outcome_value = 'posted' then
    update app.meeting_booking_alerts set status = 'posted', claim_token = null, claimed_at = null,
      posted_at = pg_catalog.transaction_timestamp(), slack_message_ts = p_result->>'messageTs', last_error_code = null
    where id = alert.id;
  elsif outcome_value = 'skipped' then
    update app.meeting_booking_alerts set status = 'skipped', claim_token = null, claimed_at = null,
      last_error_code = p_result->>'errorCode' where id = alert.id;
  elsif outcome_value = 'retry' then
    update app.meeting_booking_alerts set status = 'pending', claim_token = null, claimed_at = null,
      next_attempt_at = pg_catalog.transaction_timestamp()
        + pg_catalog.make_interval(secs => greatest(30, least(3600, coalesce((p_result->>'retryAfterSeconds')::integer, 60)))),
      last_error_code = p_result->>'errorCode' where id = alert.id;
  else
    raise exception 'booking alert settlement is invalid';
  end if;
  return 'settled';
end
$function$;

comment on function private.settle_meeting_booking_alert(uuid, uuid, jsonb) is
  'Worker door. Fenced on the claim token: records a posted, skipped or retried booking alert. Returns settled or claim_lost. Worker only.';

create function private.redact_dismissed_meeting_bookings()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare affected integer;
begin
  update app.meeting_bookings set attendee_email = null, attendee_emails = null,
    updated_at = pg_catalog.transaction_timestamp()
  where match_state = 'dismissed' and (attendee_email is not null or attendee_emails is not null)
    and end_at < pg_catalog.transaction_timestamp() - interval '90 days';
  get diagnostics affected = row_count;
  return affected;
end
$function$;

comment on function private.redact_dismissed_meeting_bookings() is
  'Worker door. Clears attendee emails from dismissed bookings of every provider ninety days after they ended. Worker only.';

-- cal.com wrappers. Each keeps the signature and result keys the deployed
-- build reads and delegates to its neutral door. Every wrapper that reads or
-- claims connections or bookings sees only cal.com rows; the invitation and
-- alert wrappers pass through, because neither carries a provider.
create or replace function private.create_calcom_connect_invitation(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid, p_email text,
  p_token_hash text, p_idempotency_key uuid, p_correlation_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.create_booking_connect_invitation(p_actor_member_id, p_actor_auth_user_id, p_company_id,
    p_email, p_token_hash, p_idempotency_key, p_correlation_id)
$function$;

create or replace function private.load_calcom_connections(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare result jsonb := private.load_booking_connections(p_actor_member_id, p_actor_auth_user_id, p_company_id);
begin
  if result->>'outcome' <> 'loaded' then return result; end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'companyId', result->'companyId',
    'hiringManagers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'email', manager.value->'email', 'roleTitles', manager.value->'roleTitles',
        'connection', case when manager.value->'connection'->>'provider' = 'calcom'
          then (manager.value->'connection') - 'provider' else null end,
        'invitation', manager.value->'invitation') order by manager.ordinality)
      from pg_catalog.jsonb_array_elements(result->'hiringManagers') with ordinality as manager(value, ordinality)),
      '[]'::jsonb));
end
$function$;

create or replace function private.load_calcom_connect_invitation(p_token_hash text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select private.load_booking_connect_invitation(p_token_hash) - 'provider' - 'liveProvider'
$function$;

create or replace function private.begin_calcom_oauth(p_token_hash text, p_state_hash text, p_verifier_envelope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare result jsonb := private.begin_booking_oauth('calcom', p_token_hash, p_state_hash, p_verifier_envelope);
begin
  if result->>'outcome' = 'already_connected_other_provider' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  return result;
end
$function$;

create or replace function private.complete_calcom_oauth(p_state_hash text, p_code_envelope text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare result jsonb := private.complete_booking_oauth('calcom', p_state_hash, p_code_envelope);
begin
  if result->>'outcome' = 'already_connected_other_provider' then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  return result;
end
$function$;

create or replace function private.disconnect_calcom_connection(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_connection_id uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_connection_id is null or p_correlation_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.provider_connections where id = p_connection_id and provider = 'calcom') then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return private.disconnect_booking_connection(p_actor_member_id, p_actor_auth_user_id, p_connection_id,
    p_correlation_id);
end
$function$;

create or replace function private.disconnect_calcom_connection_by_invitation(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if exists (select 1 from app.booking_connect_invitations v
    join app.provider_connections c on c.id = v.provider_connection_id
    where v.token_hash = p_token_hash and c.provider <> 'calcom') then
    return pg_catalog.jsonb_build_object('outcome', 'unavailable');
  end if;
  return private.disconnect_booking_connection_by_invitation(p_token_hash);
end
$function$;

create or replace function private.load_role_calcom_bookings(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare result jsonb := private.load_role_meeting_bookings(p_actor_member_id, p_actor_auth_user_id, p_role_id);
begin
  if result->>'outcome' <> 'loaded' then return result; end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded', 'roleId', result->'roleId',
    'bookings', coalesce((select pg_catalog.jsonb_agg(item.value - 'provider' order by item.ordinality)
      from pg_catalog.jsonb_array_elements(result->'bookings') with ordinality as item(value, ordinality)
      where item.value->>'provider' = 'calcom'), '[]'::jsonb));
end
$function$;

create or replace function private.load_calcom_ambiguous_bookings(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare result jsonb := private.load_ambiguous_meeting_bookings(p_actor_member_id, p_actor_auth_user_id, p_company_id);
begin
  if result->>'outcome' <> 'loaded' then return result; end if;
  return pg_catalog.jsonb_build_object('outcome', 'loaded',
    'bookings', coalesce((select pg_catalog.jsonb_agg(item.value - 'provider' order by item.ordinality)
      from pg_catalog.jsonb_array_elements(result->'bookings') with ordinality as item(value, ordinality)
      where item.value->>'provider' = 'calcom'), '[]'::jsonb));
end
$function$;

create or replace function private.resolve_calcom_booking(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_booking_id uuid, p_action text,
  p_candidacy_id uuid, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from app.members where id = p_actor_member_id
    and auth_user_id = p_actor_auth_user_id and status = 'active') then
    return pg_catalog.jsonb_build_object('outcome', 'actor_forbidden');
  end if;
  if p_booking_id is null or p_correlation_id is null or p_action is null or p_action not in ('link', 'dismiss')
    or (p_action = 'link') <> (p_candidacy_id is not null) then
    return pg_catalog.jsonb_build_object('outcome', 'invalid_request');
  end if;
  if not exists (select 1 from app.meeting_bookings where id = p_booking_id and provider = 'calcom') then
    return pg_catalog.jsonb_build_object('outcome', 'not_found');
  end if;
  return private.resolve_meeting_booking(p_actor_member_id, p_actor_auth_user_id, p_booking_id, p_action,
    p_candidacy_id, p_correlation_id);
end
$function$;

create or replace function private.claim_calcom_connection_work(p_connection_id uuid, p_claim_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare result jsonb := private.claim_booking_connection_work('calcom', p_connection_id, p_claim_token);
begin
  if result is null then return null; end if;
  return pg_catalog.jsonb_build_object(
    'connectionId', result->'connectionId', 'publicId', result->'publicId',
    'operation', result->'operation', 'authKind', result->'authKind',
    'attempt', result->'attempt',
    'credentialEnvelope', result->'credentialEnvelope',
    'verifierEnvelope', result->'verifierEnvelope',
    'accessTokenEnvelope', result->'accessTokenEnvelope',
    'refreshTokenEnvelope', result->'refreshTokenEnvelope',
    'accessTokenExpiresAt', result->'accessTokenExpiresAt',
    'webhookId', result->'subscriptionId');
end
$function$;

create or replace function private.settle_calcom_connection_work(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from app.booking_accounts where provider_connection_id = p_connection_id
    and provider = 'calcom') then
    return 'claim_lost';
  end if;
  return private.settle_booking_connection_work(p_connection_id, p_claim_token,
    (p_result - 'calcomUserId' - 'calcomEmail' - 'webhookId'
      - 'providerUserId' - 'providerEmail' - 'subscriptionId' - 'subscriptionCreator'
      - 'subscriptionResourceId' - 'subscriptionExpiresAt' - 'syncToken')
    || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'providerUserId', p_result->'calcomUserId', 'providerEmail', p_result->'calcomEmail',
      'subscriptionId', p_result->'webhookId')));
end
$function$;

create or replace function private.claim_calcom_reconcile(p_claim_token uuid, p_limit integer)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(item.value - 'provider' - 'syncToken' order by item.ordinality), '[]'::jsonb)
  from pg_catalog.jsonb_array_elements(private.claim_booking_sync('calcom', p_claim_token, p_limit))
    with ordinality as item(value, ordinality)
$function$;

create or replace function private.load_calcom_reconcile_claim(p_connection_id uuid, p_claim_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select claim - 'provider' - 'syncToken'
  from (select private.load_booking_sync_claim(p_connection_id, p_claim_token) as claim) as loaded
  where loaded.claim->>'provider' = 'calcom'
$function$;

-- The deployed worker still saves refreshed cal.com tokens through the
-- reconcile result; the neutral door takes tokens only under the lease, so the
-- wrapper keeps that write while the catch-up still holds its claim. The
-- provider has already spent the earlier refresh token, so the rotated one is
-- saved for a reconnect or teardown that is still pending. A setup that settles
-- connected, or a teardown that finishes, drops the claim, so a catch-up never
-- writes the credential it refreshed over a newer one or after the secrets are
-- cleared.
create or replace function private.finish_calcom_reconcile(p_connection_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare account app.booking_accounts%rowtype; error_code text := p_result->>'errorCode';
begin
  select * into account from app.booking_accounts where provider_connection_id = p_connection_id for update;
  if account.provider_connection_id is null or account.provider <> 'calcom'
    or account.reconcile_claim_token is distinct from p_claim_token then
    return 'claim_lost';
  end if;
  if error_code is not null and error_code !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'calcom reconcile error code is invalid';
  end if;
  if p_result->>'outcome' = 'reconciled' and p_result ? 'accessTokenEnvelope' then
    if not private.calcom_envelope_is_valid(p_result->>'accessTokenEnvelope') then
      raise exception 'calcom reconcile token is malformed';
    end if;
    update app.booking_accounts set
      access_token_envelope = p_result->>'accessTokenEnvelope',
      refresh_token_envelope = case when private.calcom_envelope_is_valid(p_result->>'refreshTokenEnvelope')
        then p_result->>'refreshTokenEnvelope' else refresh_token_envelope end,
      access_token_expires_at = (p_result->>'accessTokenExpiresAt')::timestamptz
    where provider_connection_id = p_connection_id;
  end if;
  return private.finish_booking_sync(p_connection_id, p_claim_token,
    (p_result - 'accessTokenEnvelope' - 'refreshTokenEnvelope' - 'accessTokenExpiresAt' - 'syncToken')
    || case when p_result->>'outcome' = 'reconciled' then '{}'::jsonb
      else pg_catalog.jsonb_build_object('errorCode', coalesce(error_code, 'calcom_reconcile_failed')) end);
end
$function$;

create or replace function private.load_calcom_webhook_secret(p_connection_public_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select private.load_booking_webhook_secret('calcom', p_connection_public_id)
$function$;

create or replace function private.accept_calcom_webhook(
  p_connection_public_id uuid, p_event_type text, p_payload jsonb, p_payload_sha256 text,
  p_dedupe_key text, p_authenticated_at timestamptz, p_received_at timestamptz, p_correlation_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.accept_booking_webhook('calcom', p_connection_public_id, p_event_type, p_payload,
    p_payload_sha256, p_dedupe_key, p_authenticated_at, p_received_at, p_correlation_id)
$function$;

-- The old booking results carry no transitioned key on an update.
create function private.legacy_calcom_booking_result(p_result jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select case when p_result->>'outcome' = 'updated' then p_result - 'transitioned' else p_result end
$function$;

comment on function private.legacy_calcom_booking_result(jsonb) is
  'Internal. Projects a neutral booking result onto the keys the cal.com wrappers returned. No grant.';

create or replace function private.apply_calcom_booking(p_connection_id uuid, p_booking jsonb, p_correlation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare event_type_value bigint;
begin
  if p_connection_id is null or p_correlation_id is null or pg_catalog.jsonb_typeof(p_booking) is distinct from 'object'
    or p_booking->>'status' is null or p_booking->>'status' not in ('accepted', 'pending', 'cancelled', 'rejected')
    or not (p_booking ? 'startAt') then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end if;
  begin
    event_type_value := (p_booking->>'eventTypeId')::bigint;
  exception when others then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end;
  if exists (select 1 from app.booking_accounts where provider_connection_id = p_connection_id
    and provider <> 'calcom') then
    return pg_catalog.jsonb_build_object('outcome', 'connection_unavailable');
  end if;
  return private.legacy_calcom_booking_result(private.apply_meeting_booking(p_connection_id,
    (p_booking - 'eventTypeId' - 'eventTypeRef')
      || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('eventTypeRef', event_type_value::text)),
    p_correlation_id));
end
$function$;

create or replace function private.process_calcom_webhook(p_webhook_inbox_id uuid, p_claim_token uuid, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from app.webhook_inbox where id = p_webhook_inbox_id and provider = 'calcom') then
    return pg_catalog.jsonb_build_object('outcome', 'claim_lost');
  end if;
  return private.legacy_calcom_booking_result(
    private.process_booking_webhook(p_webhook_inbox_id, p_claim_token, p_now));
end
$function$;

-- Alerts carry nothing provider-specific, so the cal.com alert doors delegate
-- unfiltered; the deployed worker only ever reaches them through its own events.
create or replace function private.claim_calcom_booking_alert(p_alert_id uuid, p_claim_token uuid, p_channel_id text)
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.claim_meeting_booking_alert(p_alert_id, p_claim_token, p_channel_id)
$function$;

create or replace function private.settle_calcom_booking_alert(p_alert_id uuid, p_claim_token uuid, p_result jsonb)
returns text
language sql
security definer
set search_path = ''
as $function$
  select private.settle_meeting_booking_alert(p_alert_id, p_claim_token, p_result)
$function$;

create or replace function private.redact_dismissed_calcom_bookings()
returns integer
language sql
security definer
set search_path = ''
as $function$
  select private.redact_dismissed_meeting_bookings()
$function$;

do $comment$
declare item record;
begin
  for item in select * from (values
    ('private.create_calcom_connect_invitation(uuid,uuid,uuid,text,text,uuid,uuid)', 'create_booking_connect_invitation'),
    ('private.load_calcom_connections(uuid,uuid,uuid)', 'load_booking_connections'),
    ('private.load_calcom_connect_invitation(text)', 'load_booking_connect_invitation'),
    ('private.begin_calcom_oauth(text,text,text)', 'begin_booking_oauth'),
    ('private.complete_calcom_oauth(text,text)', 'complete_booking_oauth'),
    ('private.disconnect_calcom_connection(uuid,uuid,uuid,uuid)', 'disconnect_booking_connection'),
    ('private.disconnect_calcom_connection_by_invitation(text)', 'disconnect_booking_connection_by_invitation'),
    ('private.load_role_calcom_bookings(uuid,uuid,uuid)', 'load_role_meeting_bookings'),
    ('private.load_calcom_ambiguous_bookings(uuid,uuid,uuid)', 'load_ambiguous_meeting_bookings'),
    ('private.resolve_calcom_booking(uuid,uuid,uuid,text,uuid,uuid)', 'resolve_meeting_booking'),
    ('private.claim_calcom_connection_work(uuid,uuid)', 'claim_booking_connection_work'),
    ('private.settle_calcom_connection_work(uuid,uuid,jsonb)', 'settle_booking_connection_work'),
    ('private.claim_calcom_reconcile(uuid,integer)', 'claim_booking_sync'),
    ('private.load_calcom_reconcile_claim(uuid,uuid)', 'load_booking_sync_claim'),
    ('private.finish_calcom_reconcile(uuid,uuid,jsonb)', 'finish_booking_sync'),
    ('private.load_calcom_webhook_secret(uuid)', 'load_booking_webhook_secret'),
    ('private.accept_calcom_webhook(uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid)', 'accept_booking_webhook'),
    ('private.apply_calcom_booking(uuid,jsonb,uuid)', 'apply_meeting_booking'),
    ('private.process_calcom_webhook(uuid,uuid,timestamptz)', 'process_booking_webhook'),
    ('private.claim_calcom_booking_alert(uuid,uuid,text)', 'claim_meeting_booking_alert'),
    ('private.settle_calcom_booking_alert(uuid,uuid,jsonb)', 'settle_meeting_booking_alert'),
    ('private.redact_dismissed_calcom_bookings()', 'redact_dismissed_meeting_bookings')
  ) as w(signature, neutral) loop
    execute pg_catalog.format('comment on function %s is %L', item.signature,
      'Rolling-compatibility wrapper over private.' || item.neutral || ' for the build that predates the provider-neutral core: same signature and result keys. Dropped with the next schema floor raise.');
  end loop;
end
$comment$;

-- Helpers replaced by their neutral versions above.
drop function private.calcom_booking_follow_up();
drop function private.calcom_connection_health_follow_up();
drop function private.calcom_booking_candidates(uuid);
drop function private.role_has_connected_calcom(uuid);
drop function private.request_calcom_booking_alert(uuid, text, uuid);
drop function private.request_calcom_connection_setup(uuid, text, text, text);
drop function private.request_calcom_teardown(uuid, uuid);

do $grants$
declare f text;
begin
  foreach f in array array[
    'private.booking_identifier_is_valid(text,text,text)',
    'private.scheduling_link_tool(text)',
    'private.booking_pair_is_held_by_other_provider(uuid,text,text)',
    'private.meeting_booking_candidates(uuid)',
    'private.role_has_connected_booking_provider(uuid)',
    'private.schedule_candidacy_from_booking(uuid,uuid,app.actor_kind,uuid,uuid,text,uuid)',
    'private.request_meeting_booking_alert(uuid,text,uuid)',
    'private.meeting_booking_follow_up()',
    'private.booking_connection_health_follow_up()',
    'private.request_booking_connection_setup(uuid,text,text,text,text)',
    'private.request_booking_teardown(uuid,uuid)',
    'private.legacy_calcom_booking_result(jsonb)',
    'private.create_booking_connect_invitation(uuid,uuid,uuid,text,text,uuid,uuid)',
    'private.load_booking_connections(uuid,uuid,uuid)',
    'private.load_booking_connect_invitation(text)',
    'private.begin_booking_oauth(text,text,text,text)',
    'private.complete_booking_oauth(text,text,text)',
    'private.disconnect_booking_connection(uuid,uuid,uuid,uuid)',
    'private.disconnect_booking_connection_by_invitation(text)',
    'private.load_role_meeting_bookings(uuid,uuid,uuid)',
    'private.load_ambiguous_meeting_bookings(uuid,uuid,uuid)',
    'private.resolve_meeting_booking(uuid,uuid,uuid,text,uuid,uuid)',
    'private.claim_booking_connection_work(text,uuid,uuid)',
    'private.settle_booking_connection_work(uuid,uuid,jsonb)',
    'private.take_booking_token_lease(uuid,uuid,integer)',
    'private.store_booking_tokens(uuid,uuid,text,text,text,timestamptz)',
    'private.release_booking_token_lease(uuid,uuid)',
    'private.load_booking_webhook_secret(text,uuid)',
    'private.accept_booking_webhook(text,uuid,text,jsonb,text,text,timestamptz,timestamptz,uuid)',
    'private.apply_meeting_booking(uuid,jsonb,uuid)',
    'private.process_booking_webhook(uuid,uuid,timestamptz)',
    'private.claim_booking_sync(text,uuid,integer)',
    'private.load_booking_sync_claim(uuid,uuid)',
    'private.finish_booking_sync(uuid,uuid,jsonb)',
    'private.claim_meeting_booking_alert(uuid,uuid,text)',
    'private.settle_meeting_booking_alert(uuid,uuid,jsonb)',
    'private.redact_dismissed_meeting_bookings()'
  ] loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup', f);
  end loop;
end
$grants$;
grant execute on function
  private.create_booking_connect_invitation(uuid, uuid, uuid, text, text, uuid, uuid),
  private.load_booking_connections(uuid, uuid, uuid),
  private.load_booking_connect_invitation(text),
  private.begin_booking_oauth(text, text, text, text),
  private.complete_booking_oauth(text, text, text),
  private.disconnect_booking_connection(uuid, uuid, uuid, uuid),
  private.disconnect_booking_connection_by_invitation(text),
  private.load_role_meeting_bookings(uuid, uuid, uuid),
  private.load_ambiguous_meeting_bookings(uuid, uuid, uuid),
  private.resolve_meeting_booking(uuid, uuid, uuid, text, uuid, uuid)
to provena_web;
grant execute on function
  private.claim_booking_connection_work(text, uuid, uuid),
  private.settle_booking_connection_work(uuid, uuid, jsonb),
  private.take_booking_token_lease(uuid, uuid, integer),
  private.store_booking_tokens(uuid, uuid, text, text, text, timestamptz),
  private.release_booking_token_lease(uuid, uuid),
  private.load_booking_webhook_secret(text, uuid),
  private.accept_booking_webhook(text, uuid, text, jsonb, text, text, timestamptz, timestamptz, uuid),
  private.process_booking_webhook(uuid, uuid, timestamptz),
  private.claim_booking_sync(text, uuid, integer),
  private.load_booking_sync_claim(uuid, uuid),
  private.apply_meeting_booking(uuid, jsonb, uuid),
  private.finish_booking_sync(uuid, uuid, jsonb),
  private.claim_meeting_booking_alert(uuid, uuid, text),
  private.settle_meeting_booking_alert(uuid, uuid, jsonb),
  private.redact_dismissed_meeting_bookings()
to provena_worker;

-- SQL and plpgsql bodies resolve table names only when they run, so a body
-- that still names an old table would fail at a user's click, not here.
do $check$
declare stale text;
begin
  select pg_catalog.string_agg(procedure_row.oid::regprocedure::text, ', ' order by procedure_row.oid::regprocedure::text)
  into stale
  from pg_catalog.pg_proc as procedure_row
  join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = procedure_row.pronamespace
  where namespace_row.nspname in ('app', 'private', 'public')
    and procedure_row.prosrc ~ '(calcom_connect_invitations|calcom_accounts|calcom_bookings|calcom_booking_alerts|calcom_invitation_id)\M';
  if stale is not null then
    raise exception 'functions still name a renamed cal.com table: %', stale;
  end if;
  if exists (select 1 from pg_catalog.pg_proc where prosrc ~ '''calcom_(booking_ambiguous|connection_unhealthy)''') then
    raise exception 'a function still names a renamed cal.com task kind';
  end if;
  if exists (select 1 from pg_catalog.pg_class as class_row
      join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = class_row.relnamespace
      where namespace_row.nspname = 'app' and class_row.relname::text ~ '^calcom_')
    or exists (select 1 from pg_catalog.pg_constraint where conname::text ~ '^calcom_')
    or exists (select 1 from pg_catalog.pg_trigger where tgname::text ~ 'calcom') then
    raise exception 'a cal.com table, index, constraint or trigger name remains';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261210044021', '20261130133859', null);

reset search_path;
reset role;
commit;
