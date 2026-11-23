begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

create function private.linkedin_members_projection(p_facts jsonb) returns jsonb language plpgsql immutable security definer set search_path='' as $f$
declare e jsonb:=p_facts->'enrollment'; r jsonb:=e->'request'; a jsonb:=e->'acceptance'; m jsonb:=e->'message'; stage_name text; holds text[]:=array[]::text[]; relevant boolean; pending boolean;
begin
 relevant:=e<>'null'::jsonb or p_facts->>'baseStatus'='linkedin_only';
 if (p_facts->>'campaignPaused')::boolean or e->>'status'='paused' then holds:=pg_catalog.array_append(holds,'paused'); end if;
 if e->>'status'='stopped' then holds:=pg_catalog.array_append(holds,'stopped'); end if;
 if e->>'status'='stopping' then holds:=pg_catalog.array_append(holds,'stopping'); end if;
 if (p_facts->>'suppressed')::boolean or e->>'status'='suppressed' then holds:=pg_catalog.array_append(holds,'suppressed'); end if;
 if (p_facts->>'replyDetected')::boolean or (e->>'status'='replied' and e->>'repliedAt' is null) then holds:=pg_catalog.array_append(holds,'reply_detected'); end if;
 if not (p_facts->>'roleActive')::boolean then holds:=pg_catalog.array_append(holds,'role_inactive'); end if;
 if (e<>'null'::jsonb and not (e->>'senderAvailable')::boolean) or (e='null'::jsonb and p_facts#>>'{admission,reason}'='sender_unavailable') then holds:=pg_catalog.array_append(holds,'sender_unavailable'); end if;
 if e='null'::jsonb then stage_name:=case when p_facts#>>'{admission,reason}' is not null and p_facts#>>'{admission,reason}' not in ('not_activated','role_unavailable','review_required','sender_unavailable','enrichment_incomplete') then 'excluded' else 'not_enrolled' end;
 elsif r='null'::jsonb or a='null'::jsonb or m='null'::jsonb then stage_name:='unavailable';
 else
  if r->>'state' in ('unknown','held') or a->>'state' in ('unknown','held') or m->>'state' in ('unknown','held') or e->>'status' in ('failed','bounced') or (e->>'status'='completed_no_response' and m->>'sentAt' is null) then holds:=pg_catalog.array_append(holds,'attention'); end if;
  if (e->>'status' in ('completed_no_response','bounced') and m->>'sentAt' is null) or (r->>'state'='confirmed' and r->>'sentAt' is null) or (m->>'state'='confirmed' and m->>'sentAt' is null) or (a->>'state'='confirmed' and a->>'observedAt' is null)
   or (r->>'sentAt' is not null and r->>'state'<>'confirmed') or (m->>'sentAt' is not null and m->>'state'<>'confirmed') or (a->>'observedAt' is not null and a->>'state'<>'confirmed')
   or (m->>'sentAt' is not null and a->>'observedAt' is null) or (m->>'eligibleAt' is not null and a->>'observedAt' is null) or ((e->>'conversationId' is null)<>(e->>'repliedAt' is null)) then stage_name:='unavailable';
  elsif e->>'repliedAt' is not null and e->>'conversationId' is not null then stage_name:='replied';
  elsif m->>'sentAt' is not null then stage_name:='message_sent';
  elsif a->>'observedAt' is not null and m->>'eligibleAt' is not null then stage_name:='followup_queued';
  elsif a->>'observedAt' is not null then stage_name:='queued';
  elsif r->>'sentAt' is not null then stage_name:='waiting_acceptance';
  else stage_name:='queued'; end if;
 end if;
 pending:=relevant and (p_facts->>'roleActive')::boolean and not (p_facts->>'suppressed')::boolean and not (p_facts->>'replyDetected')::boolean and case
 when e='null'::jsonb then (p_facts->>'roleActivated')::boolean and not (p_facts->>'campaignPaused')::boolean and (p_facts#>>'{admission,reason}' is null or p_facts#>>'{admission,reason}' in ('sender_unavailable','enrichment_incomplete','concurrent_outreach'))
 when e->>'status' in ('stopped','replied','suppressed','bounced','failed','completed_no_response') or stage_name='replied' then false
 when e->>'status'='stopping' or stage_name='waiting_acceptance' then true
 when (p_facts->>'campaignPaused')::boolean or e->>'status'='paused' then false
 else stage_name in ('queued','followup_queued','unavailable') end;
 return pg_catalog.jsonb_build_object('stage',stage_name,'holds',pg_catalog.to_jsonb(holds),'relevant',relevant,'pending',coalesce(pending,false));
end $f$;
comment on function private.linkedin_members_projection(jsonb) is 'One canonical stage/hold projection for page facts and full-role aggregates. Positive timestamps are contact evidence; provider state alone is not.';
revoke all on function private.linkedin_members_projection(jsonb) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;

create function private.load_linkedin_member_facts(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_membership_ids uuid[]) returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare company_id_value uuid; response jsonb;
begin
 if not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active') then return pg_catalog.jsonb_build_object('outcome','actor_forbidden'); end if;
 if p_membership_ids is null or pg_catalog.cardinality(p_membership_ids)>100 or exists(select 1 from pg_catalog.unnest(p_membership_ids) requested(id) where id is null) or (select pg_catalog.count(distinct id) from pg_catalog.unnest(p_membership_ids) requested(id))<>pg_catalog.cardinality(p_membership_ids) then return pg_catalog.jsonb_build_object('outcome','invalid_request'); end if;
 select role.company_id into company_id_value from app.roles role join app.companies company on company.id=role.company_id where role.id=p_role_id;
 if not found or exists(select 1 from pg_catalog.unnest(p_membership_ids) requested(id) where not exists(select 1 from app.campaign_memberships membership where membership.id=requested.id and membership.role_id=p_role_id)) then return pg_catalog.jsonb_build_object('outcome','not_found'); end if;
 with facts as materialized (
  select membership.id,pg_catalog.jsonb_build_object(
   'membershipId',membership.id,'baseStatus',membership.status,
   'admission',case when observation.campaign_membership_id is null then null else pg_catalog.jsonb_build_object('reason',observation.reason,'observedAt',observation.observed_at) end,
   'suppressed',private.find_person_suppression(company_id_value,membership.person_id) is not null,
   'replyDetected',coalesce(candidate.current_pipeline_state='replied' or enrollment.status='replied' or enrollment.stop_reason='reply_elsewhere',false),
   'roleActive',role.status='active' and company.status='active' and campaign.status<>'archived','roleActivated',coalesce(activation.enabled,false),'campaignPaused',campaign.status='paused',
   'enrollment',case when enrollment.id is null then null else pg_catalog.jsonb_build_object(
    'id',enrollment.id,'status',enrollment.status,'versionId',enrollment.linkedin_version_id,'versionNumber',version.version_number,
    'senderContext',pg_catalog.jsonb_build_object('id',context.id,'firstName',context.first_name,'title',context.title),
    'senderAccountId',enrollment.linkedin_sender_account_id,
    'senderAvailable',coalesce(account.status='connected' and account.provider_connection_id=enrollment.provider_connection_id and account.health_checked_at>pg_catalog.transaction_timestamp()-interval '30 minutes' and account.physical_sender_id=context.physical_sender_id and workspace.status='ready' and connection.status='connected' and connection.revoked_at is null,false),
    'healthCheckedAt',account.health_checked_at,'firstEligibleAt',enrollment.linkedin_first_eligible_at,'queueEnteredAt',enrollment.linkedin_queue_entered_at,
    'request',actions.request,'acceptance',actions.acceptance,'message',actions.message,
    'conversationId',null,'repliedAt',null) end) as value
  from app.campaign_memberships membership
  join app.roles role on role.id=membership.role_id and role.company_id=company_id_value
  join app.companies company on company.id=role.company_id
  join app.campaigns campaign on campaign.id=membership.campaign_id and campaign.role_id=role.id
  join app.candidacies candidate on candidate.id=membership.candidacy_id and candidate.role_id=role.id
  left join app.linkedin_role_activations activation on activation.role_id=role.id
  left join app.linkedin_admission_observations observation on observation.campaign_membership_id=membership.id
  left join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null
  left join app.linkedin_sequence_versions version on version.id=enrollment.linkedin_version_id and version.campaign_id=campaign.id
  left join app.linkedin_sequence_sender_contexts context on context.id=enrollment.linkedin_sender_context_id and context.campaign_id=campaign.id
  left join app.linkedin_sender_accounts account on account.id=enrollment.linkedin_sender_account_id and account.company_id=company_id_value
  left join app.linkedin_company_workspaces workspace on workspace.company_id=company_id_value and workspace.provider_connection_id=account.provider_connection_id
  left join app.provider_connections connection on connection.id=account.provider_connection_id and connection.provider='heyreach'
  left join lateral (
   select pg_catalog.jsonb_object_agg(action.kind,pg_catalog.jsonb_build_object('state',action.state,'attemptedAt',action.provider_attempted_at,'sentAt',action.actual_sent_at,'observedAt',action.observed_at,'eligibleAt',action.eligible_at)) as value
   from app.linkedin_enrollment_actions action where action.sequence_enrollment_id=enrollment.id
  ) action_values on true
  left join lateral (select action_values.value->'request' as request,action_values.value->'acceptance' as acceptance,action_values.value->'message' as message) actions on true
  where membership.role_id=p_role_id
 ), projected as materialized (select id,value,private.linkedin_members_projection(value) as projection from facts), relevant as (select * from projected where (projection->>'relevant')::boolean)
 select pg_catalog.jsonb_build_object('outcome','loaded','companyId',company_id_value,'roleId',p_role_id,'observedAt',pg_catalog.transaction_timestamp(),
 'members',coalesce((select pg_catalog.jsonb_agg(value order by id) from projected where id=any(p_membership_ids)),'[]'::jsonb),
 'summary',pg_catalog.jsonb_build_object('totalMembers',(select pg_catalog.count(*) from relevant),'pendingCount',(select pg_catalog.count(*) from relevant where (projection->>'pending')::boolean),
 'stageCounts',(select pg_catalog.jsonb_object_agg(name,(select pg_catalog.count(*) from relevant where projection->>'stage'=name)) from pg_catalog.unnest(array['not_enrolled','excluded','queued','waiting_acceptance','followup_queued','message_sent','replied','unavailable']) names(name)),
 'holdCounts',(select pg_catalog.jsonb_object_agg(name,(select pg_catalog.count(*) from relevant where (projection->'holds')?name)) from pg_catalog.unnest(array['paused','stopped','stopping','suppressed','reply_detected','sender_unavailable','role_inactive','attention']) names(name)))) into response;
 return response;
end $f$;
comment on function private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[]) is 'Member-authorized exact-page LinkedIn facts and full-role aggregates, independent of Email launch. Current schema has no proven managed LinkedIn thread binding; reply detection remains a channel-neutral hold, never a fabricated conversation.';
revoke all on function private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[]) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[]) to provena_web;

create function private.load_campaign_members_with_linkedin(p_actor_member_id uuid,p_actor_auth_user_id uuid,p_role_id uuid,p_offset integer,p_limit integer)
returns table(outcome text,row_json jsonb,summary_json jsonb) language sql stable security definer set search_path='' as $f$
 select base.outcome,case when base.row_json is null then null else base.row_json||pg_catalog.jsonb_build_object('managedLinkedIn',exists(
  select 1 from app.sequence_enrollments enrollment
  join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
  join app.roles role on role.id=membership.role_id and role.company_id=enrollment.company_id
  where membership.id=(base.row_json->>'membershipId')::uuid and membership.role_id=p_role_id
  and enrollment.channel='linkedin' and enrollment.linkedin_version_id is not null
 )) end,base.summary_json
 from private.load_campaign_members(p_actor_member_id,p_actor_auth_user_id,p_role_id,p_offset,p_limit) base
$f$;
comment on function private.load_campaign_members_with_linkedin(uuid,uuid,uuid,integer,integer) is 'Scoped Members base reader adds canonical managed-channel identity across all enrollment statuses. Legacy reader wire shape remains unchanged; optional LinkedIn facet failure cannot turn managed rows into Email controls.';
revoke all on function private.load_campaign_members_with_linkedin(uuid,uuid,uuid,integer,integer) from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant execute on function private.load_campaign_members_with_linkedin(uuid,uuid,uuid,integer,integer) to provena_web;

do $check$ begin
 if pg_catalog.to_regprocedure('private.load_campaign_members(uuid,uuid,uuid,integer,integer)') is null or pg_catalog.to_regprocedure('private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[])') is null or pg_catalog.to_regprocedure('private.load_campaign_members_with_linkedin(uuid,uuid,uuid,integer,integer)') is null then raise exception 'LinkedIn Members read dependencies missing'; end if;
 if pg_catalog.has_function_privilege('provena_worker','private.load_linkedin_member_facts(uuid,uuid,uuid,uuid[])','EXECUTE') or pg_catalog.has_function_privilege('authenticated','private.load_campaign_members_with_linkedin(uuid,uuid,uuid,integer,integer)','EXECUTE') then raise exception 'LinkedIn Members read scope widened'; end if;
end $check$;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20261122180000','20261117030958',null);
reset search_path;
reset role;
commit;
