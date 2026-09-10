begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- PS27 needs an exact immutable artifact identity, not only the time at which
-- some export happened. A membership can be explicitly exported more than
-- once, so time and ID are selected from one deterministic latest row.
create or replace function private.load_campaign_members(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_offset integer, p_limit integer
)
returns table(outcome text, row_json jsonb, summary_json jsonb)
language plpgsql stable security definer set search_path = ''
as $function$
declare
  company_id_value uuid;
  archived boolean;
  campaign_id_value uuid;
  campaign_status_value app.campaign_status;
  total integer;
  unexported_linkedin_only_count integer;
begin
  if not exists(select 1 from app.members as actor where actor.id = p_actor_member_id
    and actor.auth_user_id = p_actor_auth_user_id and actor.status = 'active'::app.member_status) then
    return query select 'actor_forbidden'::text, null::jsonb, null::jsonb; return;
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception using errcode = '22023', message = 'invalid publication page';
  end if;
  select role.company_id, role.status = 'archived'::app.role_status into company_id_value, archived
    from app.roles as role join app.companies as company on company.id = role.company_id where role.id = p_role_id;
  if not found then return query select 'role_not_found'::text, null::jsonb, null::jsonb; return; end if;
  select campaign.id, campaign.status into campaign_id_value, campaign_status_value
    from app.campaigns as campaign where campaign.role_id = p_role_id;
  select
    pg_catalog.count(*)::integer,
    pg_catalog.count(*) filter (
      where membership.status = 'linkedin_only'::app.campaign_member_status
        and not exists (
          select 1 from app.export_rows as export_row
          where export_row.campaign_membership_id = membership.id
        )
    )::integer
    into total, unexported_linkedin_only_count
    from app.campaign_memberships as membership
    where membership.campaign_id = campaign_id_value;
  return query select 'loaded'::text, null::jsonb, pg_catalog.jsonb_build_object(
    'companyId', company_id_value, 'roleId', p_role_id, 'campaignId', campaign_id_value,
    'campaignStatus', campaign_status_value, 'roleArchived', archived,
    'statusCounts', private.campaign_member_status_counts(campaign_id_value, null),
    'unexportedLinkedinOnlyCount', unexported_linkedin_only_count,
    'totalMembers', total, 'offset', p_offset, 'limit', p_limit,
    'pageCount', (total + p_limit - 1) / p_limit,
    'members', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'membershipId', membership.id, 'status', membership.status, 'blockedReason', membership.blocked_reason)
      order by membership.id) from app.campaign_memberships as membership
      where membership.campaign_id = campaign_id_value), '[]'::jsonb));
  return query select 'loaded'::text, pg_catalog.jsonb_build_object(
    'membershipId', membership.id, 'candidacyId', membership.candidacy_id, 'personId', person.id,
    'fullName', person.full_name, 'currentTitle', person.current_title, 'currentCompanyName', person.current_company_name,
    'status', membership.status, 'blockedReason', membership.blocked_reason,
    'publishedAt', membership.published_at, 'enrichmentCompletedAt', membership.enrichment_completed_at,
    'linkedinOnlyAt', membership.linkedin_only_at, 'batchId', batch.id, 'batchConfirmedAt', batch.confirmed_at,
    'exportId', exported.id, 'exportedAt', exported.at, 'otherRoleTitle', other_role.title), null::jsonb
    from app.campaign_memberships as membership join app.people as person on person.id = membership.person_id
    join app.campaign_publication_batches as batch on batch.id = membership.publication_batch_id
    left join lateral (
      select role.title from app.campaign_memberships as other_membership
      join app.roles as role on role.id = other_membership.role_id
      where other_membership.person_id = person.id and role.company_id = company_id_value and role.id <> p_role_id
      order by other_membership.published_at desc, other_membership.id desc limit 1
    ) as other_role on true
    left join lateral (
      select export.id, export.created_at as at
      from app.export_rows as row join app.exports as export on export.id=row.export_id and export.campaign_id=row.campaign_id
      join app.file_artifacts as artifact on artifact.id=export.file_artifact_id and artifact.company_id=export.company_id and artifact.role_id=export.role_id
      where row.campaign_membership_id=membership.id and export.role_id=p_role_id and export.company_id=company_id_value
        and export.type='heyreach_candidates' and export.format_version=1 and artifact.bucket='heyreach-exports'
        and artifact.purpose='heyreach_export' and artifact.deleted_at is null
      order by export.created_at desc, export.id desc
      limit 1
    ) as exported on true
    left join lateral (
      select (work.state in ('failed', 'held')
        or (work.state = 'waiting' and attempt.status = 'failed'::app.work_status)) as failed
      from app.enrichment_work_items as work
      left join app.enrichment_attempts as attempt on attempt.id = work.current_attempt_id
      where work.campaign_membership_id = membership.id and work.generation = batch.enrichment_generation
    ) as enrichment on true
    where membership.campaign_id = campaign_id_value
    order by batch.confirmed_at desc, batch.id desc,
      case membership.status
        when 'blocked' then 0
        when 'pending_enrichment' then 1
        when 'linkedin_only' then 2
        when 'email_eligible' then 3
        when 'enrolled' then 4
        when 'completed' then 5
      end,
      case when membership.status='pending_enrichment' and coalesce(enrichment.failed, false) then 0 else 1 end,
      case when membership.status='linkedin_only' and exported.at is not null then 1 else 0 end,
      pg_catalog.lower(pg_catalog.btrim(person.full_name) collate pg_catalog."unicode") collate pg_catalog."C",
      membership.id
    offset p_offset limit p_limit;
end
$function$;

comment on function private.load_campaign_members(uuid, uuid, uuid, integer, integer) is
  'Active-Member scoped history ordered globally by newest batch, persisted status severity, current-generation enrichment failure, LinkedIn-only export state, case-insensitive name and stable ID before pagination; each row carries its deterministic latest valid export time and exact immutable export ID; exact whole-Role status and unexported LinkedIn-only operands and archived history remain readable.';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260908070000','20260908022000',null);

reset search_path;
reset role;

commit;
