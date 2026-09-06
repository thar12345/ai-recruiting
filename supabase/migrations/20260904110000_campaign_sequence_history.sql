begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- Every version a campaign has had, readable and restorable
-- ---------------------------------------------------------------------------

-- PRD V1-OUT-36 and `screens.md` SC20-SC22. 20260904090000 made a stored
-- sequence a thing that exists and gave the Outreach tab one door to read it
-- through -- `private.load_campaign_sequence`, which answers with the single
-- version the campaign currently points at. That is the right shape for the
-- card and the wrong shape for the history, which is the whole list.
--
-- This migration adds the one read that was missing and nothing else. There is
-- no command here, because restoring is not a new way to write a version: it
-- is `private.save_campaign_sequence` called with `origin = 'restored'` and
-- `restored_from_version_id` set, which the previous migration already
-- accepts. A second write path would be a second opinion about what a version
-- is, and the two would eventually disagree about the client-review pointer,
-- the content hash or the launched refusal.
--
-- `app.campaign_versions` is immutable and nothing deletes a row, so the list
-- is complete by construction: there is no soft-delete to filter and no
-- tombstone to render.

-- The list carries each version's steps rather than only its identity, so one
-- read serves both reading a version and restoring it. That matters for more
-- than round trips: it is what lets the restore command take a version
-- identifier from the browser and nothing else. The copy it writes forward is
-- the copy this function returned, so a body a caller invented cannot become a
-- stored version by being posted alongside the identifier.
--
-- It is therefore bounded. A Role edited for months would otherwise hand one
-- response every body it has ever stored, and `app.campaign_steps.body_template`
-- is allowed ten thousand characters. The caller asks for one more row than it
-- means to show and reports the overflow as "older versions are still stored",
-- so a bounded history is visibly bounded rather than quietly truncated.
--
-- The author is joined outward rather than inward. `created_by_member_id` is
-- `not null` with a foreign key, so an inner join drops nothing today; but the
-- failure it would cause -- a version missing from the list a CPL restores
-- from, with nothing said -- is bad enough that the join is written so it
-- cannot happen at all.
create function private.load_campaign_sequence_versions(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_limit integer
)
returns table (
  outcome text,
  campaign_id uuid,
  current_version_id uuid,
  launched_version_id uuid,
  client_reviewed_version_id uuid,
  versions_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  campaign_record app.campaigns%rowtype;
  version_limit integer;
  versions jsonb;
begin
  if not exists (
    select 1
    from app.members as actor_member
    where actor_member.id = p_actor_member_id
      and actor_member.auth_user_id = p_actor_auth_user_id
      and actor_member.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::jsonb;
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
    return query select 'role_not_found'::text, null::uuid, null::uuid,
      null::uuid, null::uuid, null::jsonb;
    return;
  end if;

  -- A caller that asks for nothing, for a negative number or for everything is
  -- answered within the bound rather than refused: the limit is this
  -- function's own protection, not a request the caller gets to set aside.
  -- `least`, `greatest` and `coalesce` are SQL expressions rather than catalog
  -- functions, so they are written unqualified under the empty search path.
  version_limit := least(greatest(coalesce(p_limit, 51), 1), 200);

  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row
  where campaign_row.role_id = p_role_id;

  -- A Role whose campaign has not been opened has no versions, which is a
  -- state and not a fault: the sheet says so rather than failing to read.
  if campaign_record.id is null then
    return query select 'loaded'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, '[]'::jsonb;
    return;
  end if;

  -- Each version is the same document `load_campaign_sequence` builds for the
  -- current one, so the adapter reads a list with the mapper it already has
  -- rather than a second shape that would have to be kept in step with it.
  --
  -- A version with no steps carries an empty `steps` array rather than being
  -- left out. `setup_role_sending` created one until 20260904080000 and those
  -- rows are immutable, so a Role can hold one; it is a version that exists and
  -- holds no copy, and the history has to be able to say that.
  select coalesce(
    pg_catalog.jsonb_agg(
      listed.document order by listed.version_number desc
    ),
    '[]'::jsonb
  ) into versions
  from (
    select
      version_row.version_number,
      pg_catalog.jsonb_build_object(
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
      ) as document
    from app.campaign_versions as version_row
    left join app.members as author_row
      on author_row.id = version_row.created_by_member_id
    where version_row.campaign_id = campaign_record.id
    order by version_row.version_number desc
    limit version_limit
  ) as listed;

  return query select 'loaded'::text, campaign_record.id,
    campaign_record.current_version_id, campaign_record.launched_version_id,
    campaign_record.client_reviewed_version_id, versions;
end
$function$;

comment on function
  private.load_campaign_sequence_versions(uuid, uuid, uuid, integer) is
  'Every version a Role''s campaign has had, newest first and bounded, with the pointers that mark which was reviewed and which launched.';

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function
  private.load_campaign_sequence_versions(uuid, uuid, uuid, integer)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

-- The history is a screen, and only the web deployable renders one. No worker
-- reads a Role's copy, and the backup identity's reach is narrower still.
grant execute on function
  private.load_campaign_sequence_versions(uuid, uuid, uuid, integer)
to provena_web;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260904110000', '20260827114317', null);

reset search_path;
reset role;

commit;
