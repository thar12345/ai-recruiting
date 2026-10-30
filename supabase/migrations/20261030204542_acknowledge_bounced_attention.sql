begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- A bounce is identified by its membership and the generation it reached on
-- entering the bounced state, so a member who leaves that state and bounces
-- again is a new bounce rather than one an earlier acknowledgement covers.
alter table app.campaign_memberships
  add column bounce_generation bigint not null default 0;

update app.campaign_memberships as membership
set bounce_generation = 1
where membership.status = 'blocked'::app.campaign_member_status
  and membership.blocked_reason = 'email_bounced';

alter table app.campaign_memberships
  add constraint campaign_memberships_bounce_generation_check check (
    bounce_generation >= 0
    and (
      bounce_generation >= 1
      or status <> 'blocked'::app.campaign_member_status
      or blocked_reason is distinct from 'email_bounced'
    )
  );

comment on column app.campaign_memberships.bounce_generation is
  'Count of entries into the email_bounced blocked state, maintained only by the campaign_memberships_bounce_generation trigger. Identifies one bounce for Outreach bounce acknowledgement; no runtime writes it.';

-- A data-only restore inserts rows that already carry a generation, which the
-- insert branch keeps. Only a live insert of a bounced row starts at one.
create function private.advance_campaign_membership_bounce_generation()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' then
    if new.status = 'blocked'::app.campaign_member_status
      and new.blocked_reason = 'email_bounced'
      and not (old.status = 'blocked'::app.campaign_member_status
        and old.blocked_reason is not distinct from 'email_bounced') then
      new.bounce_generation := old.bounce_generation + 1;
    else
      new.bounce_generation := old.bounce_generation;
    end if;
  elsif new.status = 'blocked'::app.campaign_member_status
    and new.blocked_reason = 'email_bounced'
    and new.bounce_generation = 0 then
    new.bounce_generation := 1;
  end if;
  return new;
end
$function$;

create trigger campaign_memberships_bounce_generation
  before insert or update on app.campaign_memberships
  for each row execute function private.advance_campaign_membership_bounce_generation();

create table app.campaign_bounce_acknowledgements (
  campaign_membership_id uuid not null,
  bounce_generation bigint not null,
  acknowledged_by_member_id uuid not null,
  acknowledged_at timestamptz not null default pg_catalog.transaction_timestamp(),
  correlation_id uuid not null,
  constraint campaign_bounce_acknowledgements_pkey
    primary key (campaign_membership_id, bounce_generation),
  constraint campaign_bounce_acknowledgements_generation_check
    check (bounce_generation >= 1),
  constraint campaign_bounce_acknowledgements_membership_fkey
    foreign key (campaign_membership_id)
    references app.campaign_memberships (id) on delete restrict,
  constraint campaign_bounce_acknowledgements_member_fkey
    foreign key (acknowledged_by_member_id)
    references app.members (id) on delete restrict
);

comment on table app.campaign_bounce_acknowledgements is
  'Role-wide acknowledgement that the team has seen one bounce, keyed by membership and bounce generation. Written only by private.acknowledge_campaign_bounces; read by the Outreach Members Attention tag. It never changes a membership, campaign or sending state.';

create index campaign_bounce_acknowledgements_member_idx
  on app.campaign_bounce_acknowledgements (acknowledged_by_member_id);

do $tables$
declare table_name text;
begin
  foreach table_name in array array['campaign_bounce_acknowledgements'] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_worker, provena_release_operator, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

create function private.campaign_unacknowledged_bounces(p_campaign_id uuid)
returns table(campaign_membership_id uuid, bounce_generation bigint)
language sql stable security definer set search_path = ''
as $function$
  select membership.id, membership.bounce_generation
  from app.campaign_memberships as membership
  where membership.campaign_id = p_campaign_id
    and membership.status = 'blocked'::app.campaign_member_status
    and membership.blocked_reason = 'email_bounced'
    and not exists (
      select 1 from app.campaign_bounce_acknowledgements as acknowledgement
      where acknowledgement.campaign_membership_id = membership.id
        and acknowledgement.bounce_generation = membership.bounce_generation
    )
$function$;

create function private.campaign_bounce_acknowledgement_token(
  p_campaign_id uuid, p_membership_ids uuid[], p_generations bigint[]
)
returns text language sql immutable security definer set search_path = ''
as $function$
  select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    p_campaign_id::text || '|' || (
      select pg_catalog.string_agg(
        bounce.membership_id::text || ':' || bounce.generation::text, ','
        order by bounce.membership_id)
      from rows from (pg_catalog.unnest(p_membership_ids), pg_catalog.unnest(p_generations))
        as bounce(membership_id, generation)
    ), 'UTF8'), 'sha256'), 'hex')
$function$;

create function private.load_campaign_bounce_acknowledgements(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid
)
returns table(outcome text, acknowledgement_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  campaign_id_value uuid;
  membership_ids uuid[];
  generations bigint[];
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::jsonb; return;
  end if;
  if not exists(select 1 from app.roles as role
    join app.companies as company on company.id = role.company_id where role.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb; return;
  end if;
  select campaign.id into campaign_id_value
    from app.campaigns as campaign where campaign.role_id = p_role_id;
  select pg_catalog.array_agg(bounce.campaign_membership_id order by bounce.campaign_membership_id),
    pg_catalog.array_agg(bounce.bounce_generation order by bounce.campaign_membership_id)
    into membership_ids, generations
    from private.campaign_unacknowledged_bounces(campaign_id_value) as bounce;
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'campaignId', campaign_id_value,
    'bounces', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'membershipId', membership.id,
        'acknowledged', not (membership.id = any(coalesce(membership_ids, array[]::uuid[]))))
        order by membership.id)
      from app.campaign_memberships as membership
      where membership.campaign_id = campaign_id_value
        and membership.status = 'blocked'::app.campaign_member_status
        and membership.blocked_reason = 'email_bounced'), '[]'::jsonb),
    'token', case when membership_ids is null then null
      else private.campaign_bounce_acknowledgement_token(
        campaign_id_value, membership_ids, generations) end);
end
$function$;

create function private.acknowledge_campaign_bounces(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid,
  p_token text, p_correlation_id uuid
)
returns table(outcome text, acknowledged_count integer)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  archived boolean;
  campaign_id_value uuid;
  membership_ids uuid[];
  generations bigint[];
  written integer;
begin
  perform 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status
    for share;
  if not found then
    return query select 'actor_forbidden'::text, 0; return;
  end if;
  if p_role_id is null or p_correlation_id is null or p_token is null
    or p_token !~ '^[0-9a-f]{64}$' then
    return query select 'invalid_request'::text, 0; return;
  end if;
  select role.status = 'archived'::app.role_status into archived
    from app.roles as role join app.companies as company on company.id = role.company_id
    where role.id = p_role_id
    for share of role;
  if not found then
    return query select 'not_found'::text, 0; return;
  end if;
  if archived then
    return query select 'archived'::text, 0; return;
  end if;
  select campaign.id into campaign_id_value
    from app.campaigns as campaign where campaign.role_id = p_role_id;
  if campaign_id_value is null then
    return query select 'already_acknowledged'::text, 0; return;
  end if;

  -- Serializes acknowledgers of one campaign. Bounce writers do not take it: a
  -- bounce committed before the read below changes the token and is refused as
  -- stale, and one committed after it is outside the acknowledged set.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'campaign_bounce_acknowledgement:' || campaign_id_value::text, 0));
  select pg_catalog.array_agg(bounce.campaign_membership_id order by bounce.campaign_membership_id),
    pg_catalog.array_agg(bounce.bounce_generation order by bounce.campaign_membership_id)
    into membership_ids, generations
    from private.campaign_unacknowledged_bounces(campaign_id_value) as bounce;
  if membership_ids is null then
    return query select 'already_acknowledged'::text, 0; return;
  end if;
  if private.campaign_bounce_acknowledgement_token(
    campaign_id_value, membership_ids, generations) <> p_token then
    return query select 'stale'::text, 0; return;
  end if;

  insert into app.campaign_bounce_acknowledgements (
    campaign_membership_id, bounce_generation, acknowledged_by_member_id,
    acknowledged_at, correlation_id
  )
  select bounce.membership_id, bounce.generation, p_actor_member_id,
    pg_catalog.transaction_timestamp(), p_correlation_id
  from rows from (pg_catalog.unnest(membership_ids), pg_catalog.unnest(generations))
    as bounce(membership_id, generation)
  on conflict on constraint campaign_bounce_acknowledgements_pkey do nothing;
  get diagnostics written = row_count;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id, correlation_id,
    after_json, occurred_at
  ) values (
    'campaign.bounces_acknowledged', 'campaign', campaign_id_value,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('roleId', p_role_id, 'acknowledgedCount', written),
    pg_catalog.transaction_timestamp()
  );

  return query select 'acknowledged'::text, written;
end
$function$;

comment on function private.advance_campaign_membership_bounce_generation() is
  'Trigger helper: advances bounce_generation on each entry into the email_bounced blocked state and keeps it unchanged otherwise.';
comment on function private.campaign_unacknowledged_bounces(uuid) is
  'Internal: current bounced memberships of one campaign whose current bounce generation has no acknowledgement.';
comment on function private.campaign_bounce_acknowledgement_token(uuid, uuid[], bigint[]) is
  'Internal: SHA-256 hex of the campaign and its sorted membership:generation pairs, so a token names exactly the bounces a page rendered.';
comment on function private.load_campaign_bounce_acknowledgements(uuid, uuid, uuid) is
  'Active-Member Role-scoped read of current bounces with their acknowledgement state and the token naming the unacknowledged ones. Outcomes: actor_forbidden, role_not_found, loaded. Read-only snapshot compatible; web only.';
comment on function private.acknowledge_campaign_bounces(uuid, uuid, uuid, text, uuid) is
  'Active-Member acknowledgement of exactly the unacknowledged bounces a rendered token names, shared by the whole Role. Outcomes: actor_forbidden, invalid_request, not_found, archived, stale, already_acknowledged, acknowledged. Idempotent, audited, and never changes a membership; web only.';

revoke all privileges on function
  private.advance_campaign_membership_bounce_generation(),
  private.campaign_unacknowledged_bounces(uuid),
  private.campaign_bounce_acknowledgement_token(uuid, uuid[], bigint[]),
  private.load_campaign_bounce_acknowledgements(uuid, uuid, uuid),
  private.acknowledge_campaign_bounces(uuid, uuid, uuid, text, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
grant execute on function
  private.load_campaign_bounce_acknowledgements(uuid, uuid, uuid),
  private.acknowledge_campaign_bounces(uuid, uuid, uuid, text, uuid)
to provena_web;

do $check$
begin
  if pg_catalog.to_regclass('app.campaign_bounce_acknowledgements') is null
    or pg_catalog.to_regprocedure('private.advance_campaign_membership_bounce_generation()') is null
    or pg_catalog.to_regprocedure('private.campaign_unacknowledged_bounces(uuid)') is null
    or pg_catalog.to_regprocedure('private.campaign_bounce_acknowledgement_token(uuid,uuid[],bigint[])') is null
    or pg_catalog.to_regprocedure('private.load_campaign_bounce_acknowledgements(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure('private.acknowledge_campaign_bounces(uuid,uuid,uuid,text,uuid)') is null
    or pg_catalog.to_regprocedure('extensions.digest(bytea,text)') is null then
    raise exception 'Bounce acknowledgement objects are incomplete.';
  end if;
  if exists (
    select 1 from app.campaign_memberships as membership
    where membership.status = 'blocked'::app.campaign_member_status
      and membership.blocked_reason = 'email_bounced'
      and membership.bounce_generation < 1
  ) then
    raise exception 'A bounced membership has no bounce generation.';
  end if;
end
$check$;

-- Additive for the database. Only this web build reads and calls the new
-- doors, so the web minimum moves and the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261030204542', '20261030175501', null);

reset search_path;
reset role;

commit;
