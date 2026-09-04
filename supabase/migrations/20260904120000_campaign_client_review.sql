begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- A sequence can be client-reviewed, paused to edit and resumed
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-28 and V1-OUT-12. Three commands and no table DDL: every column
-- and both constraints the attestation needs were installed by
-- 20260830224500, which also recorded why the reviewed version is a pointer
-- rather than a boolean --
--
--   > a new version has a new id, so it no longer matches, and launch is
--   > refused.
--
-- That is the whole design, and it is why nothing below clears the tick when
-- copy changes. `save_campaign_sequence` appends a version and repoints the
-- campaign at it; the reviewed pointer stops equalling the current one by
-- arithmetic, and the launch gate shuts with no trigger and no caller
-- remembering to do it.
--
-- `campaigns_launch_requires_client_review_check` demands
-- `client_reviewed_version_id = launched_version_id` whenever the status is
-- `launched` or `paused`. That single fact decides the shape of all three
-- commands:
--
--   * ticking is refused while launched or paused, because the write the
--     constraint would reject is the write the tick is;
--   * saving while paused needs no combined command -- it moves
--     `current_version_id` alone, and the constraint says nothing about it;
--   * resuming is the only command that may move the review pointer on a
--     non-draft campaign, and it moves `status`, `launched_version_id` and
--     the three review columns in one `update`, which is the only ordering
--     the constraint permits.

-- ---------------------------------------------------------------------------
-- One version, as a document
-- ---------------------------------------------------------------------------

-- The loader built this inline for the current version. It is factored out
-- because the re-tick dialog needs the same document for the version the
-- client last signed off, and two hand-written copies of a step projection
-- would be two chances for the diff to compare unlike shapes.
create function private.campaign_version_document(
  p_campaign_id uuid,
  p_campaign_version_id uuid
)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'versionId', version_row.id,
    'versionNumber', version_row.version_number,
    'origin', version_row.origin,
    'createdAt', version_row.created_at,
    'authorName', author_row.display_name,
    'roleBrainVersionId', version_row.role_brain_version_id,
    'companyBrainVersionId', version_row.company_brain_version_id,
    'jobDescriptionVersionId', version_row.job_description_version_id,
    'steps', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'stepId', step_row.id,
          'position', step_row.position,
          'dayOffset', step_row.day_offset,
          'subject', step_row.subject_template,
          'body', step_row.body_template,
          'variables', step_row.template_variables_json
        ) order by step_row.position
      )
      from app.campaign_steps as step_row
      where step_row.campaign_version_id = version_row.id
    ), '[]'::jsonb)
  )
  from app.campaign_versions as version_row
  join app.members as author_row
    on author_row.id = version_row.created_by_member_id
  where version_row.id = p_campaign_version_id
    and version_row.campaign_id = p_campaign_id
$function$;

comment on function private.campaign_version_document(uuid, uuid) is
  'One stored version and its ordered steps, as the one document shape every sequence reader projects.';

-- ---------------------------------------------------------------------------
-- The sequence half of the Outreach tab
-- ---------------------------------------------------------------------------

-- Otherwise as 20260904090000 left it. It gains the copy the client last
-- signed off, because the re-tick dialog shows the CPL what changed since then
-- and the version it changed from is a fact about the campaign rather than
-- something a second round trip should go and find.
--
-- The document is null whenever the reviewed pointer is null or already equals
-- the current version: there is nothing to diff against in either case, and a
-- reader that sends the same copy twice is a reader inviting a diff of a
-- version against itself.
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
      null::boolean, null::jsonb, null::jsonb;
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
      null::boolean, null::jsonb, null::jsonb;
    return;
  end if;

  brain_approved := exists (
    select 1
    from app.role_brains as brain_row
    where brain_row.role_id = p_role_id
      and brain_row.latest_approved_version_id is not null
  );

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id;

  if campaign_record.id is null then
    return query select 'loaded'::text, null::uuid, null::app.campaign_status,
      null::bigint, null::uuid, null::uuid, null::timestamptz, null::uuid,
      null::timestamptz, null::text, brain_approved, null::jsonb, null::jsonb;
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
    current_version, reviewed_version;
end
$function$;

comment on function private.load_campaign_sequence(uuid, uuid, uuid) is
  'The Role Outreach tab''s sequence half, loaded independently of its sending half.';

-- ---------------------------------------------------------------------------
-- The client-review attestation
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-28 and D1/D6. Who attested which exact version, and when.
--
-- The three columns move together or not at all, which
-- `campaigns_client_review_completeness_check` already enforces: a tick writes
-- all three and an untick clears all three, so a campaign never carries a
-- reviewer without a version or a version without a time.
--
-- Any active Member may tick. There is no reviewer tier in V1, and inventing
-- one here would be a permission model the rest of the product does not have.
--
-- The refusal while launched or paused is not a policy this command chose. It
-- is `campaigns_launch_requires_client_review_check`: moving the reviewed
-- pointer away from the launched version on a live campaign is the write that
-- constraint exists to reject, so the command names it rather than letting a
-- constraint violation reach the caller as an exception.
create function private.set_campaign_client_review(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_expected_lock_version bigint,
  p_expected_version_id uuid,
  p_reviewed boolean,
  p_correlation_id uuid
)
returns table (
  outcome text,
  campaign_id uuid,
  lock_version bigint,
  client_reviewed_version_id uuid,
  client_reviewed_at timestamptz,
  client_reviewed_by_name text
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  campaign_record app.campaigns%rowtype;
  reviewer_name text;
  reviewed_at timestamptz;
  reviewed_version_id uuid;
  updated_lock_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::bigint,
      null::uuid, null::timestamptz, null::text;
    return;
  end if;

  if p_reviewed is null or p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid, null::bigint,
      null::uuid, null::timestamptz, null::text;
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
    return query select 'role_not_found'::text, null::uuid, null::bigint,
      null::uuid, null::timestamptz, null::text;
    return;
  end if;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id
  for update;

  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::uuid, null::bigint,
      null::uuid, null::timestamptz, null::text;
    return;
  end if;

  if campaign_record.status = 'archived'::app.campaign_status then
    return query select 'campaign_archived'::text, campaign_record.id,
      campaign_record.lock_version, campaign_record.client_reviewed_version_id,
      campaign_record.client_reviewed_at, null::text;
    return;
  end if;

  if campaign_record.status
    in ('launched'::app.campaign_status, 'paused'::app.campaign_status)
  then
    return query select 'campaign_live'::text, campaign_record.id,
      campaign_record.lock_version, campaign_record.client_reviewed_version_id,
      campaign_record.client_reviewed_at, null::text;
    return;
  end if;

  -- The tick is against an exact version, so the caller states which one it
  -- saw. A save that landed between the page render and the tick moves the
  -- current pointer, and attesting the version the CPL did not read is the one
  -- outcome this command exists to prevent.
  if campaign_record.current_version_id is distinct from p_expected_version_id
    or (p_expected_lock_version is not null
      and campaign_record.lock_version <> p_expected_lock_version)
  then
    return query select 'conflict'::text, campaign_record.id,
      campaign_record.lock_version, campaign_record.client_reviewed_version_id,
      campaign_record.client_reviewed_at, null::text;
    return;
  end if;

  if p_reviewed
    and not private.campaign_sequence_is_sendable(
      campaign_record.current_version_id
    )
  then
    return query select 'sequence_not_sendable'::text, campaign_record.id,
      campaign_record.lock_version, campaign_record.client_reviewed_version_id,
      campaign_record.client_reviewed_at, null::text;
    return;
  end if;

  reviewed_version_id := case
    when p_reviewed then campaign_record.current_version_id
  end;
  reviewed_at := case
    when p_reviewed then pg_catalog.transaction_timestamp()
  end;

  update app.campaigns as campaign_row
  set
    client_reviewed_version_id = reviewed_version_id,
    client_reviewed_by_member_id = case
      when p_reviewed then p_actor_member_id
    end,
    client_reviewed_at = reviewed_at,
    lock_version = campaign_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where campaign_row.id = campaign_record.id
  returning campaign_row.lock_version into updated_lock_version;

  if p_reviewed then
    select member_row.display_name into reviewer_name
    from app.members as member_row
    where member_row.id = p_actor_member_id;
  end if;

  -- The audit records which version was attested and never the copy in it,
  -- which is the client's rather than ours.
  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    case
      when p_reviewed then 'campaign.client_review_recorded'
      else 'campaign.client_review_withdrawn'
    end,
    'campaign', campaign_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'clientReviewedVersionId', campaign_record.client_reviewed_version_id
    ),
    pg_catalog.jsonb_build_object(
      'clientReviewedVersionId', reviewed_version_id
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select
    case when p_reviewed then 'reviewed' else 'withdrawn' end::text,
    campaign_record.id, updated_lock_version, reviewed_version_id, reviewed_at,
    reviewer_name;
end
$function$;

comment on function private.set_campaign_client_review(
  uuid, uuid, uuid, bigint, uuid, boolean, uuid
) is
  'Record or withdraw the client-review attestation against an exact version; refused while the campaign is live.';

-- ---------------------------------------------------------------------------
-- Pausing to edit
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-12. A launched campaign is sending the version it launched, so
-- its copy is settled until somebody stops it. Pausing moves the status alone:
-- `launched_version_id` and the three review columns stay exactly where they
-- were, which is what keeps
-- `campaigns_launch_requires_client_review_check` satisfied across the write
-- and what makes an unedited resume a status change and nothing else.
--
-- Nothing stores a reason. A paused campaign whose current version is ahead of
-- its launched one is one being edited, so the state is already in the data.
create function private.pause_campaign(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_campaign_id uuid,
  p_expected_lock_version bigint,
  p_correlation_id uuid
)
returns table (
  outcome text,
  campaign_id uuid,
  campaign_status app.campaign_status,
  lock_version bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  campaign_record app.campaigns%rowtype;
  updated_lock_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid,
      null::app.campaign_status, null::bigint;
    return;
  end if;

  if p_correlation_id is null then
    return query select 'invalid_request'::text, null::uuid,
      null::app.campaign_status, null::bigint;
    return;
  end if;

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.id = p_campaign_id
  for update;

  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::uuid,
      null::app.campaign_status, null::bigint;
    return;
  end if;

  if p_expected_lock_version is not null
    and campaign_record.lock_version <> p_expected_lock_version
  then
    return query select 'conflict'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version;
    return;
  end if;

  if campaign_record.status <> 'launched'::app.campaign_status then
    return query select 'not_launched'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version;
    return;
  end if;

  update app.campaigns as campaign_row
  set
    status = 'paused'::app.campaign_status,
    lock_version = campaign_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where campaign_row.id = campaign_record.id
  returning campaign_row.lock_version into updated_lock_version;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'campaign.paused', 'campaign', campaign_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object('status', campaign_record.status),
    pg_catalog.jsonb_build_object('status', 'paused'),
    pg_catalog.transaction_timestamp()
  );

  return query select 'paused'::text, campaign_record.id,
    'paused'::app.campaign_status, updated_lock_version;
end
$function$;

comment on function private.pause_campaign(uuid, uuid, uuid, bigint, uuid) is
  'Stop a launched campaign so its copy can be edited; the launched and reviewed pointers are left where they are.';

-- ---------------------------------------------------------------------------
-- Resuming
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-12 and V1-OUT-28. The only command that may move the review
-- pointer on a campaign that is not a draft, and the only ordering
-- `campaigns_launch_requires_client_review_check` permits: `status`,
-- `launched_version_id` and the three review columns move in one `update`, so
-- there is no instant at which the row carries a launched version nobody
-- attested.
--
-- `p_review` is null when the CPL is resuming what was already live, and
-- `{"clientReviewed": true}` when they are attesting the version they edited.
-- Resuming onto a version the client has not seen is refused rather than
-- silently carried, because the whole point of the pointer is that it names a
-- version somebody read.
--
-- Saving while paused is a plain `save_campaign_sequence`: it moves
-- `current_version_id` alone, which the constraint says nothing about. So the
-- screen's one button is two commands in sequence, and a save that lands with
-- a resume that does not leaves the campaign paused with the new copy stored
-- and the old version still live -- a state a CPL can retry from rather than a
-- torn one.
create function private.resume_campaign(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_campaign_id uuid,
  p_expected_lock_version bigint,
  p_expected_version_id uuid,
  p_review jsonb,
  p_correlation_id uuid
)
returns table (
  outcome text,
  campaign_id uuid,
  campaign_status app.campaign_status,
  lock_version bigint,
  launched_version_id uuid,
  client_reviewed_version_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  campaign_record app.campaigns%rowtype;
  attests boolean;
  reviewed_version_id uuid;
  reviewed_by_member_id uuid;
  reviewed_at timestamptz;
  updated_lock_version bigint;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  -- `p_review` is either absent or an object stating the attestation. The
  -- missing-key case is spelled out rather than left to a null comparison,
  -- because a guard that evaluates to null is a guard that does not fire.
  if p_correlation_id is null
    or (p_review is not null
      and (pg_catalog.jsonb_typeof(p_review) <> 'object'
        or coalesce(
          pg_catalog.jsonb_typeof(p_review -> 'clientReviewed'), 'null'
        ) <> 'boolean'))
  then
    return query select 'invalid_request'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  attests := coalesce((p_review ->> 'clientReviewed')::boolean, false);

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.id = p_campaign_id
  for update;

  if campaign_record.id is null then
    return query select 'campaign_not_found'::text, null::uuid,
      null::app.campaign_status, null::bigint, null::uuid, null::uuid;
    return;
  end if;

  if campaign_record.current_version_id is distinct from p_expected_version_id
    or (p_expected_lock_version is not null
      and campaign_record.lock_version <> p_expected_lock_version)
  then
    return query select 'conflict'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version,
      campaign_record.launched_version_id,
      campaign_record.client_reviewed_version_id;
    return;
  end if;

  if campaign_record.status <> 'paused'::app.campaign_status then
    return query select 'not_paused'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version,
      campaign_record.launched_version_id,
      campaign_record.client_reviewed_version_id;
    return;
  end if;

  -- The version about to go live is the one that has to be sendable, whether
  -- or not the pause was used to change it.
  if not private.campaign_sequence_is_sendable(
    campaign_record.current_version_id
  ) then
    return query select 'sequence_not_sendable'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version,
      campaign_record.launched_version_id,
      campaign_record.client_reviewed_version_id;
    return;
  end if;

  if not attests
    and campaign_record.current_version_id
      is distinct from campaign_record.launched_version_id
  then
    return query select 'client_review_required'::text, campaign_record.id,
      campaign_record.status, campaign_record.lock_version,
      campaign_record.launched_version_id,
      campaign_record.client_reviewed_version_id;
    return;
  end if;

  if attests then
    reviewed_version_id := campaign_record.current_version_id;
    reviewed_by_member_id := p_actor_member_id;
    reviewed_at := pg_catalog.transaction_timestamp();
  else
    -- The unedited resume: the attestation already names the version going
    -- live, so it is left alone rather than restamped with today's date and
    -- whoever pressed the button.
    reviewed_version_id := campaign_record.client_reviewed_version_id;
    reviewed_by_member_id := campaign_record.client_reviewed_by_member_id;
    reviewed_at := campaign_record.client_reviewed_at;
  end if;

  update app.campaigns as campaign_row
  set
    status = 'launched'::app.campaign_status,
    launched_version_id = campaign_record.current_version_id,
    client_reviewed_version_id = reviewed_version_id,
    client_reviewed_by_member_id = reviewed_by_member_id,
    client_reviewed_at = reviewed_at,
    lock_version = campaign_row.lock_version + 1,
    updated_at = pg_catalog.transaction_timestamp()
  where campaign_row.id = campaign_record.id
  returning campaign_row.lock_version into updated_lock_version;

  insert into app.audit_events (
    action, resource_type, resource_id, actor_kind, member_id,
    correlation_id, before_json, after_json, occurred_at
  )
  values (
    'campaign.resumed', 'campaign', campaign_record.id,
    'member'::app.actor_kind, p_actor_member_id, p_correlation_id,
    pg_catalog.jsonb_build_object(
      'status', campaign_record.status,
      'launchedVersionId', campaign_record.launched_version_id
    ),
    pg_catalog.jsonb_build_object(
      'status', 'launched',
      'launchedVersionId', campaign_record.current_version_id,
      'clientReviewRecorded', attests
    ),
    pg_catalog.transaction_timestamp()
  );

  return query select 'resumed'::text, campaign_record.id,
    'launched'::app.campaign_status, updated_lock_version,
    campaign_record.current_version_id, reviewed_version_id;
end
$function$;

comment on function private.resume_campaign(
  uuid, uuid, uuid, bigint, uuid, jsonb, uuid
) is
  'Send again from the current version, moving status, the launched pointer and the review attestation in one write.';

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.campaign_version_document(uuid, uuid),
  private.load_campaign_sequence(uuid, uuid, uuid),
  private.pause_campaign(uuid, uuid, uuid, bigint, uuid),
  private.resume_campaign(uuid, uuid, uuid, bigint, uuid, jsonb, uuid),
  private.set_campaign_client_review(
    uuid, uuid, uuid, bigint, uuid, boolean, uuid
  )
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_campaign_sequence(uuid, uuid, uuid),
  private.pause_campaign(uuid, uuid, uuid, bigint, uuid),
  private.resume_campaign(uuid, uuid, uuid, bigint, uuid, jsonb, uuid),
  private.set_campaign_client_review(
    uuid, uuid, uuid, bigint, uuid, boolean, uuid
  )
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904120000', '20260827114317', null);

reset search_path;
reset role;

commit;
