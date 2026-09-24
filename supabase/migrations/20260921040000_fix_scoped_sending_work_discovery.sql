begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- Launch owns a dedicated pointer. Interactive/day commands instead own a
-- canonical aggregate/event association; Resume never populated that pointer.
-- Keep those two contracts separate and refuse ambiguous command envelopes.
grant execute on function private.list_scoped_sending_work(uuid,text,integer) to provena_migrator;
create or replace function private.list_scoped_sending_work(p_grant_id uuid,p_credential_sha256 text,p_limit integer)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare g app.scoped_sending_grants%rowtype;authority jsonb;transitions_value jsonb;member_ids jsonb;
begin
 if p_limit is null or p_limit not between 1 and 100 then return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;end if;
 select * into g from app.scoped_sending_grants where id=p_grant_id;
 if g.id is null or g.provider_credential_sha256 is distinct from p_credential_sha256 then
  return '{"schemaVersion":1,"outcome":"unavailable"}'::jsonb;end if;
 authority:=private.current_scoped_sending_authority(g.id,p_credential_sha256);
 select coalesce(jsonb_agg(jsonb_build_object('transitionId',selected.id,'outboxEventId',selected.event_id,
  'correlationId',selected.correlation_id,'kind',selected.kind) order by selected.created_at,selected.id),'[]') into transitions_value
 from (
  select t.id,t.kind,t.created_at,o.id as event_id,o.correlation_id
  from app.provider_campaign_transitions t
  join app.outbox_events o on o.aggregate_id=t.id and o.aggregate_type='provider_campaign_transition'
  where t.provider_campaign_id=g.provider_campaign_id
   and (t.kind in ('pause','halt') or (authority is not null and t.desired_generation=g.source_generation))
   and t.kind in ('launch','join','pause','halt','resume','resume_sends','authorize_day')
   and t.state not in ('failed','superseded')
   and (
    (t.kind in ('launch','join') and o.id=t.outbox_event_id and o.event_type='provena/provider-campaign.launch.requested.v1')
    or (t.kind not in ('launch','join') and o.event_type='provena/provider-command.execute.requested.v1'
     and o.idempotency_key='provider-command.execute.requested.v1:'||t.id::text
     and not exists(select 1 from app.outbox_events duplicate where duplicate.aggregate_type='provider_campaign_transition'
      and duplicate.aggregate_id=t.id and duplicate.event_type='provena/provider-command.execute.requested.v1' and duplicate.id<>o.id))
   )
   and o.payload_schema_version=1 and o.payload_json->'schemaVersion'='1'::jsonb
   and private.scoped_json_has_keys(o.payload_json,array['schemaVersion','outboxEventId','recordId','companyId','roleId','candidacyId','causationId','correlationId'])
   and o.payload_json->>'outboxEventId'=o.id::text and o.payload_json->>'recordId'=t.id::text
   and o.payload_json->>'companyId'=t.company_id::text and o.payload_json->>'roleId'=t.role_id::text
   and o.payload_json->>'correlationId'=o.correlation_id::text
   and o.payload_json->'candidacyId'='null'::jsonb
   and o.payload_json->>'causationId' is not distinct from o.causation_id::text
  order by t.created_at,t.id limit p_limit
 ) selected;
 select jsonb_agg(campaign_membership_id order by campaign_membership_id) into member_ids
  from app.scoped_sending_grant_members where grant_id=g.id;
 return jsonb_build_object('schemaVersion',1,'outcome','ready','grantId',g.id,'campaignId',g.campaign_id,
  'providerCampaignId',g.provider_campaign_id,'sendingInboxId',g.sending_inbox_id,'memberIds',member_ids,
  'currentDay',authority->>'policyDay','pendingTransitions',transitions_value);
end
$function$;
revoke execute on function private.list_scoped_sending_work(uuid,text,integer) from provena_migrator;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20260921040000','20260920150000',null);
reset role;
commit;
