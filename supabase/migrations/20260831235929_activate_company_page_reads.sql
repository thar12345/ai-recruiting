begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

-- The Company page has had no path to stored data: app.companies grants nothing
-- to provena_web and no protected function returned a Company, so the screen and
-- its suppression list were literals. These two reads open it.
--
-- Suppression persistence depends on the first of them. find_active_company
-- _suppressions takes a Company id, and nothing could turn the slug in the URL
-- into one, so the suppression slice could not finish without this door.

create function private.load_company_overview(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_slug text
)
returns table (
  company_id uuid,
  company_name text,
  company_slug text,
  company_status text,
  primary_domain text
)
language sql
security definer
set search_path = ''
as $function$
  select
    company_row.id,
    company_row.name,
    company_row.slug,
    company_row.status::text,
    company_row.primary_domain
  from app.companies as company_row
  where company_row.slug = p_company_slug
    and company_row.archived_at is null
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    );
$function$;

-- The Company register: every sending domain this Company holds, its inboxes,
-- and which Role currently sends from each. The Role is derived from the
-- campaign version that binds the inbox - the launched version when a campaign
-- has one, otherwise its highest-numbered version - because that binding is the
-- only place the association exists today. An inbox no version names is a spare.
create function private.load_company_sending_infrastructure(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_company_id uuid
)
returns table (
  domain_id uuid,
  domain_name text,
  domain_status text,
  domain_ordered_at timestamptz,
  inbox_id uuid,
  inbox_local_part text,
  inbox_email text,
  inbox_warmup_status text,
  inbox_warmup_started_at timestamptz,
  inbox_warmup_health_score smallint,
  inbox_safe_to_send_at timestamptz,
  inbox_provider_account_type text,
  inbox_daily_cap smallint,
  inbox_daily_cap_ceiling smallint,
  holding_role_id uuid,
  holding_role_title text
)
language sql
security definer
set search_path = ''
as $function$
  select
    domain_row.id,
    domain_row.domain_name::text,
    domain_row.status::text,
    domain_row.ordered_at,
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.warmup_status::text,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.safe_to_send_at,
    inbox_row.provider_account_type,
    inbox_row.daily_cap,
    inbox_row.daily_cap_ceiling,
    holder.role_id,
    holder.role_title
  from app.sending_domains as domain_row
  left join app.sending_inboxes as inbox_row
    on inbox_row.sending_domain_id = domain_row.id
    and inbox_row.retired_at is null
  left join lateral (
    select role_row.id as role_id, role_row.title as role_title
    from app.campaign_versions as version_row
    join app.campaigns as campaign_row
      on campaign_row.id = version_row.campaign_id
    join app.roles as role_row
      on role_row.id = campaign_row.role_id
    where inbox_row.id is not null
      and version_row.sending_inbox_id = inbox_row.id
      and (
        campaign_row.launched_version_id = version_row.id
        or campaign_row.launched_version_id is null
      )
    order by
      (campaign_row.launched_version_id = version_row.id) desc,
      version_row.version_number desc
    limit 1
  ) as holder on true
  where domain_row.company_id = p_company_id
    and domain_row.retired_at is null
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
  order by domain_row.created_at, inbox_row.local_part;
$function$;

revoke all privileges on function
  private.load_company_overview(uuid, uuid, text),
  private.load_company_sending_infrastructure(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

-- Both are operator reads on a CPL screen, so only the web runtime opens them.
grant execute on function
  private.load_company_overview(uuid, uuid, text),
  private.load_company_sending_infrastructure(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision,
  release_sha
)
values (
  '20260831235929',
  '20260827114317',
  null
);

reset search_path;
reset role;

commit;
