begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- The release checks and the release itself called outreach_conflict_reason
-- once per person, and every call re-read and re-normalized the Company's
-- whole contact history, so activating one mailbox cost its live enrollments
-- times that history and outran the worker's statement timeout while the
-- admission door held its account and connection locks; releasing a slot paid
-- the same per candidate while holding its campaign, Company, Person and
-- membership locks. Both checks and the release now hand every person in their
-- scope to the set form in one call. The scope, the codes, their priority, the
-- null for a missing or unrelated control and the release's exclusion order are
-- unchanged; the set form answers each person exactly as the per-person form
-- did, independently of who else is in scope. The conflicts are materialized
-- because the planner otherwise pushes the outer "reason is not null" filter
-- into each branch and evaluates a batch's check twice.
create or replace function private.outreach_release_batch_conflict(p_release_batch_id uuid)
returns text
language sql stable security definer set search_path = '' as $function$
  select conflict.reason
  from app.send_release_batches batch
  cross join lateral private.outreach_conflict_reasons(batch.company_id,batch.role_id,array(
    select member.person_id from app.send_release_batch_members member
    where member.release_batch_id=batch.id and member.outcome='not_observed')) conflict
  where batch.id=p_release_batch_id and conflict.reason is not null
  order by case conflict.reason when 'prior_role_contact' then 1 when 'concurrent_outreach' then 2 else 3 end
  limit 1;
$function$;
comment on function private.outreach_release_batch_conflict(uuid) is 'Fresh company-scoped outreach policy over the exact unsettled frozen batch, read for all its members in one outreach_conflict_reasons call. Known contradictory contact holds dispatch without releasing uncertain ownership or creating suppression.';

create or replace function private.outreach_provider_effect_conflict(p_control_request_id uuid)
returns text
language sql stable security definer set search_path = '' as $function$
  with control as (
    select request.*,provider.campaign_id,provider.sending_inbox_id
    from app.provider_campaign_control_requests request
    join app.provider_campaigns provider on provider.id=request.provider_campaign_id
    where request.id=p_control_request_id
  ), conflicts as materialized (
    select private.outreach_release_batch_conflict(control.subject_id) as reason
    from control
    join app.send_release_batches batch on batch.id=control.subject_id and batch.provider_campaign_id=control.provider_campaign_id
    where control.operation='leads_add' and control.subject_kind='send_release_batch'
    union all
    select conflict.reason
    from control
    join app.campaigns campaign on campaign.id=control.campaign_id
    cross join lateral private.outreach_conflict_reasons(campaign.company_id,campaign.role_id,array(
      select enrollment.person_id
      from app.campaign_memberships membership
      join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id
      where membership.campaign_id=campaign.id
        and enrollment.channel='email' and enrollment.sending_inbox_id=control.sending_inbox_id
        and (
          (control.operation='activate' and control.subject_kind='provider_campaign_transition'
            and enrollment.status in ('pending','active','paused','stopping')
            and exists(select 1 from app.provider_campaign_transitions transition where transition.id=control.subject_id and transition.provider_campaign_id=control.provider_campaign_id))
          or (control.operation='lead_resume' and control.subject_kind='enrollment_control_transition'
            and exists(select 1 from app.enrollment_control_transitions transition where transition.id=control.subject_id
              and transition.sequence_enrollment_id=enrollment.id and transition.provider_campaign_id=control.provider_campaign_id and transition.kind='resume'))
        ))) conflict
    where control.operation in ('activate','lead_resume')
  )
  select reason from conflicts where reason is not null
  order by case reason when 'prior_role_contact' then 1 when 'concurrent_outreach' then 2 else 3 end
  limit 1;
$function$;
comment on function private.outreach_provider_effect_conflict(uuid) is 'Resolve only positive automated email effects to their canonical company/role/recipient scope and read every recipient in one outreach_conflict_reasons call. Pause, stop, provisioning, and manual conversation replies are not broadened into outreach policy.';

revoke all on function private.outreach_release_batch_conflict(uuid),private.outreach_provider_effect_conflict(uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

-- The release reads its candidates' policy once, before the candidate loop and
-- inside the same fail-closed block, so a failed check still blocks the request
-- as send_check_unavailable and releases nothing. The body is patched in place
-- so every other rule of the shipped release stays as it is.
do $release_policy$
declare
  signature constant text:='private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)';
  callers constant text[]:=array['public','anon','authenticated','service_role','authenticator','supabase_auth_admin',
    'provena_web','provena_worker','provena_release_operator','provena_backup','provena_migrator'];
  declaration_anchor constant text:='  contact_ownership_reason text;';
  loop_anchor constant text:=E'    for candidate in\n      select membership.*, contact.classification as contact_classification,';
  per_person_anchor constant text:='      contact_ownership_reason := private.outreach_conflict_reason(company_row.id, candidate.person_id, role_row.id);';
  definition text;
  privileges_before text[];
  privileges_after text[];
begin
  definition:=pg_catalog.pg_get_functiondef(signature::pg_catalog.regprocedure);
  if exists(select 1 from pg_catalog.unnest(array[declaration_anchor,loop_anchor,per_person_anchor]) anchor(value)
      where (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,anchor.value,'')))/pg_catalog.length(anchor.value)<>1) then
    raise exception 'Email release outreach policy anchors changed';
  end if;
  select pg_catalog.array_agg(caller.name order by caller.name) into privileges_before
  from pg_catalog.unnest(callers) caller(name) where pg_catalog.has_function_privilege(caller.name,signature,'EXECUTE');
  definition:=pg_catalog.replace(definition,declaration_anchor,declaration_anchor||E'\n  contact_ownership_reasons jsonb;');
  definition:=pg_catalog.replace(definition,loop_anchor,
    E'    -- One evaluation for every candidate. Nothing above or in the loop writes\n'
    ||E'    -- a row the policy reads, it reads only other Roles'' rows, and it answers\n'
    ||E'    -- each person independently, so this is what a call per candidate returned.\n'
    ||E'    contact_ownership_reasons := coalesce((select pg_catalog.jsonb_object_agg(conflict.person_id::text, conflict.reason)\n'
    ||E'      from private.outreach_conflict_reasons(company_row.id, role_row.id, people_ids) as conflict\n'
    ||E'      where conflict.reason is not null), ''{}''::jsonb);\n\n'
    ||loop_anchor);
  definition:=pg_catalog.replace(definition,per_person_anchor,
    '      contact_ownership_reason := contact_ownership_reasons ->> candidate.person_id::text;');
  execute definition;
  select pg_catalog.array_agg(caller.name order by caller.name) into privileges_after
  from pg_catalog.unnest(callers) caller(name) where pg_catalog.has_function_privilege(caller.name,signature,'EXECUTE');
  if privileges_after is distinct from privileges_before
    or (select procedure.proowner from pg_catalog.pg_proc procedure where procedure.oid=signature::pg_catalog.regprocedure)
      is distinct from 'provena_migrator'::pg_catalog.regrole then
    raise exception 'Email release % changed its owner or grants',signature;
  end if;
end
$release_policy$;

do $check$
declare
  signature text;
  definition text;
begin
  foreach signature in array array['private.outreach_release_batch_conflict(uuid)','private.outreach_provider_effect_conflict(uuid)'] loop
    if exists(select 1 from (values('public'),('anon'),('authenticated'),('service_role'),('authenticator'),('supabase_auth_admin'),
        ('provena_web'),('provena_worker'),('provena_release_operator'),('provena_backup')) caller(name)
      where pg_catalog.has_function_privilege(caller.name,signature,'EXECUTE')) then
      raise exception 'Outreach conflict helper % is callable outside its doors',signature;
    end if;
    if pg_catalog.strpos(pg_catalog.pg_get_functiondef(signature::pg_catalog.regprocedure),'outreach_conflict_reason(')>0 then
      raise exception 'Outreach conflict helper % still reads the per-person form',signature;
    end if;
  end loop;
  foreach signature in array array['private.admit_sending_release_effect_pre_scoped(uuid,uuid,bigint,uuid,bigint,text,uuid)',
      'private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid)','private.recheck_release_before_send(uuid)'] loop
    definition:=pg_catalog.pg_get_functiondef(signature::pg_catalog.regprocedure);
    if pg_catalog.strpos(definition,'private.outreach_provider_effect_conflict(')=0
      and pg_catalog.strpos(definition,'private.outreach_release_batch_conflict(')=0 then
      raise exception 'Release door % no longer runs the fresh outreach policy',signature;
    end if;
    if pg_catalog.strpos(definition,'outreach_conflict_reason(')>0 then
      raise exception 'Release door % reads the per-person outreach policy',signature;
    end if;
  end loop;
  definition:=pg_catalog.pg_get_functiondef('private.release_members_pre_scoped(uuid,uuid,uuid[],uuid,text,uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(definition,'outreach_conflict_reason(')>0
    or pg_catalog.strpos(definition,'private.outreach_conflict_reasons(company_row.id, role_row.id, people_ids)')=0 then
    raise exception 'Email release no longer reads its candidates'' outreach policy in one set call';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261206002915','20261130133859',null);

reset search_path;
reset role;
commit;
