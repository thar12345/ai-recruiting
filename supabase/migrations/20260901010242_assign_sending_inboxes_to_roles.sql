begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- A Role holds its sending inboxes exclusively.
--
-- The cap is a property of the mailbox, so two Roles on one inbox would each
-- get half of what a weekly approval target needs: a three-step sequence turns
-- fifty published candidates into roughly a hundred and fifty sends, which is
-- one inbox's entire ceiling. Sharing is therefore refused, and a Role that
-- needs more throughput holds more inboxes.
--
-- Assignment lives here rather than on the campaign version because versions
-- are immutable: binding capacity to them would let a sequence edit change a
-- Role's throughput as a side effect. It also gives the warm spare a real state
-- rather than an absence, which is what keeps the four-to-five day warm-up off
-- the critical path for every Role after the first.
alter table app.sending_inboxes
  add column assigned_role_id uuid,
  add column assigned_at timestamptz,
  add constraint sending_inboxes_assigned_role_fkey
    foreign key (assigned_role_id) references app.roles (id) on delete restrict,
  -- One Role per inbox is the column itself; the pairing check stops a half
  -- written assignment claiming to be one.
  add constraint sending_inboxes_assignment_completeness_check check (
    (assigned_role_id is null) = (assigned_at is null)
  );

-- A Role's inboxes must belong to a domain that Role's Company owns. Without
-- this an inbox could be lent across clients, which the Company-scoped domain
-- model otherwise makes impossible.
create function private.assert_inbox_role_company()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.assigned_role_id is null then
    return new;
  end if;

  if not exists (
    select 1
    from app.roles as role_row
    where role_row.id = new.assigned_role_id
      and role_row.company_id = new.company_id
  ) then
    raise exception 'sending inbox % cannot be held by a Role at another Company',
      new.id
      using errcode = 'check_violation';
  end if;

  return new;
end
$function$;

create trigger sending_inboxes_assignment_company_check
  before insert or update of assigned_role_id, company_id
  on app.sending_inboxes
  for each row
  execute function private.assert_inbox_role_company();

create index sending_inboxes_assigned_role_idx
  on app.sending_inboxes (assigned_role_id)
  where assigned_role_id is not null;

-- Claim an unheld inbox for a Role. Refusing rather than reassigning is the
-- point: an inbox another Role is sending from is not available, and silently
-- moving it would split a daily cap nobody agreed to split.
create function private.assign_sending_inbox(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_sending_inbox_id uuid,
  p_role_id uuid
)
returns table (outcome text, held_by_role_id uuid)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  inbox_record app.sending_inboxes%rowtype;
  role_company_id uuid;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid;
    return;
  end if;

  select role_row.company_id
  into role_company_id
  from app.roles as role_row
  where role_row.id = p_role_id;

  if role_company_id is null then
    return query select 'role_not_found'::text, null::uuid;
    return;
  end if;

  select inbox_row.*
  into inbox_record
  from app.sending_inboxes as inbox_row
  where inbox_row.id = p_sending_inbox_id
  for update;

  if inbox_record.id is null or inbox_record.retired_at is not null then
    return query select 'inbox_not_found'::text, null::uuid;
    return;
  end if;

  if inbox_record.company_id <> role_company_id then
    return query select 'inbox_other_company'::text, null::uuid;
    return;
  end if;

  if inbox_record.assigned_role_id = p_role_id then
    return query select 'already_assigned'::text, p_role_id;
    return;
  end if;

  if inbox_record.assigned_role_id is not null then
    return query select 'inbox_held'::text, inbox_record.assigned_role_id;
    return;
  end if;

  update app.sending_inboxes as inbox_row
  set
    assigned_role_id = p_role_id,
    assigned_at = pg_catalog.transaction_timestamp()
  where inbox_row.id = p_sending_inbox_id;

  return query select 'assigned'::text, p_role_id;
end
$function$;

-- Return an inbox to the spare pool.
--
-- Archiving a Role is meant to stop its sequences, so the in-flight check below
-- should never fire. It is kept because nothing enforces that yet: no command
-- transitions a Role to archived and nothing stops a sequence, so this is
-- currently the only thing standing between an archived Role's live campaign
-- and the next Role taking its mailbox. Handing over a mailbox that is still
-- sending would split a daily cap with nothing saying so. When the archive
-- command lands and stops sequences itself, this becomes the assertion that it
-- did rather than a condition the operator has to satisfy.
create function private.release_sending_inbox(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_sending_inbox_id uuid
)
returns table (outcome text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  inbox_record app.sending_inboxes%rowtype;
  role_status app.role_status;
  in_flight integer;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text;
    return;
  end if;

  select inbox_row.*
  into inbox_record
  from app.sending_inboxes as inbox_row
  where inbox_row.id = p_sending_inbox_id
  for update;

  if inbox_record.id is null then
    return query select 'inbox_not_found'::text;
    return;
  end if;

  if inbox_record.assigned_role_id is null then
    return query select 'already_spare'::text;
    return;
  end if;

  select role_row.status
  into role_status
  from app.roles as role_row
  where role_row.id = inbox_record.assigned_role_id;

  if role_status is distinct from 'archived'::app.role_status then
    return query select 'role_not_archived'::text;
    return;
  end if;

  select pg_catalog.count(*)::integer
  into in_flight
  from app.campaigns as campaign_row
  left join app.campaign_memberships as membership_row
    on membership_row.campaign_id = campaign_row.id
    and membership_row.status in (
      'pending_enrichment'::app.campaign_member_status,
      'email_eligible'::app.campaign_member_status,
      'linkedin_only'::app.campaign_member_status,
      'enrolled'::app.campaign_member_status
    )
  where campaign_row.role_id = inbox_record.assigned_role_id
    and membership_row.id is not null;

  if in_flight > 0 then
    return query select 'campaign_in_flight'::text;
    return;
  end if;

  update app.sending_inboxes as inbox_row
  set assigned_role_id = null, assigned_at = null
  where inbox_row.id = p_sending_inbox_id;

  return query select 'released'::text;
end
$function$;

revoke all privileges on function
  private.assert_inbox_role_company(),
  private.assign_sending_inbox(uuid, uuid, uuid, uuid),
  private.release_sending_inbox(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.assign_sending_inbox(uuid, uuid, uuid, uuid),
  private.release_sending_inbox(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values ('20260901010242', '20260827114317', null);

reset search_path;
reset role;

commit;
