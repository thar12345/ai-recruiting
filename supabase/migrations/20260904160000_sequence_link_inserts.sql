begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- The two addresses the sequence editor's toolbar can insert
-- ---------------------------------------------------------------------------

-- `screens.md` SC9. One click puts the Role's job description address or the
-- Company's website into a body, so a CPL writing outreach does not have to
-- leave the editor to find either.
--
-- Neither address reached the Outreach tab before this. The JD address is on
-- `app.job_description_versions.source_url`, which 20260901150000 added and no
-- reader projected; the Company's domain is on `app.companies.primary_domain`,
-- which only the Company page and the Roles dashboard read. Both are loaded
-- here, in the sequence half's own function, rather than beside the sending
-- cards: the toolbar is inside the editor, and the two halves of the tab must
-- keep failing independently.
--
-- Nothing else about the loader changes. It is replaced rather than altered
-- because a function's result type cannot be widened in place.
drop function private.load_campaign_sequence(uuid, uuid, uuid);

create function private.load_campaign_sequence(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  campaign_id uuid,
  campaign_status app.campaign_status,
  lock_version bigint,
  current_version_id uuid,
  launched_version_id uuid,
  launched_at timestamptz,
  client_reviewed_version_id uuid,
  client_reviewed_at timestamptz,
  client_reviewed_by_name text,
  role_brain_approved boolean,
  job_description_url text,
  company_domain text,
  current_version_json jsonb,
  client_reviewed_version_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  campaign_record app.campaigns%rowtype;
  reviewer_name text;
  brain_approved boolean;
  job_description_address text;
  company_domain_name text;
  current_version jsonb;
  reviewed_version jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid,
      null::timestamptz, null::uuid, null::timestamptz, null::text,
      null::boolean, null::text, null::text, null::jsonb, null::jsonb;
    return;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  join app.companies as company_row
    on company_row.id = role_row.company_id
  where role_row.id = p_role_id
    and role_row.status <> 'archived'::app.role_status
    and company_row.status = 'active'::app.company_status;

  if role_record.id is null then
    return query select 'role_not_found'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid,
      null::timestamptz, null::uuid, null::timestamptz, null::text,
      null::boolean, null::text, null::text, null::jsonb, null::jsonb;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.latest_approved_version_id is not null
  );

  -- Null unless the job description arrived as a URL: a pasted or uploaded one
  -- has no address, and the toolbar hides the control rather than inserting an
  -- empty link. The fetch is deliberately not consulted -- the address is what
  -- the CPL typed at intake, and a page Provena could not read is still the
  -- page a candidate should be sent to.
  --
  -- `^https://` is re-checked rather than trusted. Create Role is the only
  -- writer and it already refuses anything else, but a body may hold only
  -- `https:` and `mailto:` links, and an insert that produced copy the save
  -- command then refused by name would blame a CPL for a link they never typed.
  select version_row.source_url into job_description_address
  from app.job_description_versions as version_row
  where version_row.id = role_record.current_job_description_id
    and version_row.role_id = role_record.id
    and version_row.source_kind = 'url'
    and version_row.source_url ~ '^https://';

  -- The bare hostname as it is stored. The scheme is not added here: what may
  -- be linked to is a copy-policy question, and `@provena/domain` owns it for
  -- the editor, the sanitiser and the save command alike.
  select nullif(pg_catalog.btrim(company_row.primary_domain::text), '')
  into company_domain_name
  from app.companies as company_row
  where company_row.id = role_record.company_id;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id;

  if campaign_record.id is null then
    return query select 'loaded'::text, null::uuid, null::app.campaign_status,
      null::bigint, null::uuid, null::uuid, null::timestamptz, null::uuid,
      null::timestamptz, null::text, brain_approved, job_description_address,
      company_domain_name, null::jsonb, null::jsonb;
    return;
  end if;

  select member_row.display_name into reviewer_name
  from app.members as member_row
  where member_row.id = campaign_record.client_reviewed_by_member_id;

  -- A version with no steps returns an empty `steps` array rather than no
  -- version: the pointer resolving and the copy existing are different facts,
  -- and the card has to be able to tell them apart.
  current_version := private.campaign_version_document(
    campaign_record.id, campaign_record.current_version_id
  );

  if campaign_record.client_reviewed_version_id is not null
    and campaign_record.client_reviewed_version_id
      is distinct from campaign_record.current_version_id
  then
    reviewed_version := private.campaign_version_document(
      campaign_record.id, campaign_record.client_reviewed_version_id
    );
  end if;

  return query select 'loaded'::text, campaign_record.id, campaign_record.status,
    campaign_record.lock_version, campaign_record.current_version_id,
    campaign_record.launched_version_id, campaign_record.launched_at,
    campaign_record.client_reviewed_version_id,
    campaign_record.client_reviewed_at, reviewer_name, brain_approved,
    job_description_address, company_domain_name,
    current_version, reviewed_version;
end
$function$;

comment on function private.load_campaign_sequence(uuid, uuid, uuid) is
  'The Role Outreach tab''s sequence half, loaded independently of its sending half.';

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

-- Dropping the loader dropped its grant with it, so the web runtime is given
-- the replacement explicitly. No other identity had it and none gains it.
revoke all privileges on function
  private.load_campaign_sequence(uuid, uuid, uuid)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_campaign_sequence(uuid, uuid, uuid)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904160000', '20260827114317', null);

reset search_path;
reset role;

commit;
