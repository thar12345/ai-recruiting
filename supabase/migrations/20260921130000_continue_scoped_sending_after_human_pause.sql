begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- The original scope remains immutable. Only a human Resume, after an exact
-- confirmed ordinary Pause, can authorize the next generation of that same scope.
create table app.scoped_sending_generation_successors (
 grant_id uuid not null references app.scoped_sending_grants(id) on delete restrict,
 generation bigint not null,
 previous_generation bigint not null check(previous_generation>0),
 pause_generation bigint not null,
 pause_transition_id uuid not null unique references app.provider_campaign_transitions(id) on delete restrict,
 pause_control_request_id uuid not null unique references app.provider_campaign_control_requests(id) on delete restrict,
 pause_receipt_id uuid not null unique references app.provider_campaign_control_settlement_receipts(id) on delete restrict,
 resume_transition_id uuid not null unique references app.provider_campaign_transitions(id) on delete restrict,
 actor_member_id uuid not null references app.members(id) on delete restrict,
 actor_auth_user_id uuid not null,
 correlation_id uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(grant_id,generation),
 unique(grant_id,previous_generation),
 check(pause_generation=previous_generation+1 and generation=pause_generation+1)
);
alter table app.scoped_sending_generation_successors enable row level security;
revoke all on app.scoped_sending_generation_successors from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.scoped_sending_generation_successors to provena_backup;
create policy backup_select on app.scoped_sending_generation_successors for select to provena_backup using(true);
create trigger immutable_scoped_generation_successor before update or delete on app.scoped_sending_generation_successors
 for each row execute function private.reject_scoped_sending_authority_mutation();

create function private.scoped_sending_current_generation(p_grant_id uuid)
returns bigint language sql stable security definer set search_path='' as $fn$
 select coalesce((select max(generation) from app.scoped_sending_generation_successors where grant_id=g.id),g.source_generation)
 from app.scoped_sending_grants g where g.id=p_grant_id
$fn$;

create function private.prepare_scoped_sending_resume_generation(p_campaign_id uuid,p_actor_member_id uuid,p_actor_auth_user_id uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare g app.scoped_sending_grants%rowtype;c app.campaigns%rowtype;p app.provider_campaigns%rowtype;
 i app.sending_inboxes%rowtype;connection app.provider_connections%rowtype;mapping app.provider_object_mappings%rowtype;
 policy app.sending_policy%rowtype;pause_transition app.provider_campaign_transitions%rowtype;
 pause_control app.provider_campaign_control_requests%rowtype;pause_receipt app.provider_campaign_control_settlement_receipts%rowtype;
 generation_value bigint;now_value timestamptz;effective_until timestamptz;effective_policy jsonb;matched_members bigint;
begin
 select * into g from app.scoped_sending_grants where campaign_id=p_campaign_id;
 if g.id is null then return '{"kind":"unscoped"}';end if;
 if p_correlation_id is null then return null;end if;
 perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
 if not found then return null;end if;
 -- The caller already owns this campaign after its ordinary actor/CAS/review
 -- checks. Keep the established root order; revocation shares the final lock.
 select * into c from app.campaigns where id=p_campaign_id for update;
 select * into p from app.provider_campaigns where id=g.provider_campaign_id for update;
 select * into i from app.sending_inboxes where id=g.sending_inbox_id for update;
 select * into connection from app.provider_connections where id=g.provider_connection_id for share;
 perform pg_advisory_xact_lock(hashtextextended('scoped_sending_grant:'||g.id::text,0));
 -- Calendar restoration owns the grant before its policy write; keep that order.
 select * into policy from app.sending_policy where id for key share;
 now_value:=clock_timestamp();
 select coalesce(a.valid_until,g.valid_until),coalesce(a.effective_policy_json,g.policy_snapshot)
 into effective_until,effective_policy from (select 1) anchor left join app.scoped_sending_calendar_amendments a on a.grant_id=g.id;
 generation_value:=private.scoped_sending_current_generation(g.id);
 if c.id is null or c.status<>'paused' or c.current_version_id is distinct from g.source_version_id
  or p.id is null or p.retired_at is not null or p.campaign_id<>g.campaign_id or p.sending_inbox_id<>g.sending_inbox_id
  or p.provider_connection_id<>g.provider_connection_id or now_value>=effective_until
  or exists(select 1 from app.scoped_sending_grant_revocations where grant_id=g.id)
  or exists(select 1 from app.scoped_sending_stop_obligations where grant_id=g.id and reason in('revoked','failure'))
 then return null;end if;
 -- Preserve the first approved Resume/create path. No new receipt is needed:
 -- the original approval itself names this first generation, even before its day opens.
 if generation_value=g.source_generation and p.desired_generation+1=g.source_generation then
  return jsonb_build_object('kind','initial','grantId',g.id);
 end if;
 if p.desired_generation<>generation_value+1 or p.desired_state<>'paused' or p.launch_state<>'paused'
  or p.observed_state is distinct from 'paused' or p.observed_generation is distinct from p.desired_generation
  or c.launched_version_id is distinct from g.source_version_id or c.client_reviewed_version_id is distinct from g.source_version_id
  or c.client_reviewed_by_member_id is null or c.client_reviewed_at is null
  or i.id is null or i.retired_at is not null or i.halted_at is not null or i.provider_connection_id is distinct from g.provider_connection_id
  or not private.sending_mailbox_identity_verified(i.id)
  or connection.id is null or connection.provider<>'instantly' or connection.scope_type<>'global' or connection.scope_key<>'global'
  or connection.company_id is not null or connection.status<>'connected' or connection.revoked_at is not null or connection.last_error_code is not null
  or connection.last_health_check_at is null or connection.last_health_check_at not between now_value-interval '30 minutes' and now_value+interval '1 minute'
  or nullif(btrim(connection.config_json->>'workspace_id'),'') is distinct from g.provider_workspace_key
  or to_jsonb(policy) is distinct from effective_policy
 then return null;end if;
 select * into mapping from app.provider_object_mappings where id=p.provider_mapping_id for share;
 if mapping.id is null or mapping.deleted_at is not null or mapping.provider_connection_id<>g.provider_connection_id
  or mapping.object_type<>'campaign' or mapping.internal_type<>'provider_campaign' or mapping.internal_id<>p.id
  or not exists(select 1 from app.scoped_sending_campaign_bindings binding where binding.grant_id=g.id and binding.external_campaign_id=mapping.external_id)
  or not exists(select 1 from app.provider_campaign_serializations s where s.provider_campaign_id=p.id and s.desired_generation=generation_value
   and s.source_version_id=g.source_version_id and s.payload_hash=g.payload_sha256 and s.acknowledged_at is not null)
 then return null;end if;
 select count(*) into matched_members from app.scoped_sending_grant_members gm
  join app.campaign_memberships membership on membership.id=gm.campaign_membership_id and membership.campaign_id=g.campaign_id
  join app.contact_methods contact on contact.id=gm.contact_method_id and contact.person_id=membership.person_id
  where gm.grant_id=g.id and membership.selected_contact_method_id=gm.contact_method_id and lower(contact.normalized_value::text)=gm.contact_value;
 if matched_members<>g.member_count then return null;end if;
 -- No unresolved dispatch is converted into new permission. The historical
 -- rows, settled effects, admissions, releases and day counters remain in place.
 if exists(select 1 from app.provider_campaign_control_requests q where q.provider_campaign_id=p.id
   and (q.state not in('settled','abandoned') or (q.state='settled' and q.resolution not in('confirmed','absent','not_dispatched','rejected_permanently'))))
  or private.scoped_sending_workspace_has_unresolved_work(p.id)
 then return null;end if;
 select * into pause_transition from app.provider_campaign_transitions t
  where t.provider_campaign_id=p.id and t.kind='pause' and t.state='done' and t.desired_generation=p.desired_generation
   and t.created_by_member_id is not null;
 if pause_transition.id is null then return null;end if;
 select * into pause_control from app.provider_campaign_control_requests q
  where q.provider_campaign_id=p.id and q.subject_kind='provider_campaign_transition' and q.subject_id=pause_transition.id
   and q.operation='pause' and q.desired_generation=p.desired_generation and q.state='settled' and q.resolution='confirmed'
   and q.external_id=mapping.external_id order by q.control_ordinal desc limit 1;
 if pause_control.id is null then return null;end if;
 select * into pause_receipt from app.provider_campaign_control_settlement_receipts r
  where r.request_id=pause_control.id and r.resolution='confirmed' and r.projection='current' and r.reason='readback'
   and r.external_id=mapping.external_id order by r.settled_at desc,r.id desc limit 1;
 if pause_receipt.id is null or clock_timestamp()>=effective_until then return null;end if;
 return jsonb_build_object('kind','successor','grantId',g.id,'providerCampaignId',p.id,'previousGeneration',generation_value,
  'pauseGeneration',p.desired_generation,'generation',p.desired_generation+1,'pauseTransitionId',pause_transition.id,
  'pauseControlRequestId',pause_control.id,'pauseReceiptId',pause_receipt.id);
end $fn$;

create function private.append_scoped_sending_resume_generation(p_snapshot jsonb,p_actor_member_id uuid,p_actor_auth_user_id uuid,p_correlation_id uuid)
returns void language plpgsql volatile security definer set search_path='' as $fn$
declare g app.scoped_sending_grants%rowtype;p app.provider_campaigns%rowtype;t app.provider_campaign_transitions%rowtype;
begin
 if p_snapshot->>'kind' in('unscoped','initial') then return;end if;
 if p_snapshot->>'kind' is distinct from 'successor' then raise exception 'Scoped Resume snapshot is missing.';end if;
 select * into g from app.scoped_sending_grants where id=(p_snapshot->>'grantId')::uuid;
 select * into p from app.provider_campaigns where id=g.provider_campaign_id;
 select * into t from app.provider_campaign_transitions where provider_campaign_id=p.id
  and kind='resume' and step='update' and state='pending' and desired_generation=(p_snapshot->>'generation')::bigint;
 if t.id is null or t.created_by_member_id is distinct from p_actor_member_id or p.desired_state<>'active'
  or p.desired_generation is distinct from (p_snapshot->>'generation')::bigint
  or private.scoped_sending_current_generation(g.id) is distinct from (p_snapshot->>'previousGeneration')::bigint
  or clock_timestamp()>=(select coalesce(a.valid_until,g.valid_until) from (select 1) anchor left join app.scoped_sending_calendar_amendments a on a.grant_id=g.id)
  or not exists(select 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active')
 then raise exception 'Scoped Resume successor changed inside its transaction.';end if;
 insert into app.scoped_sending_generation_successors(grant_id,generation,previous_generation,pause_generation,pause_transition_id,
  pause_control_request_id,pause_receipt_id,resume_transition_id,actor_member_id,actor_auth_user_id,correlation_id)
 values(g.id,(p_snapshot->>'generation')::bigint,(p_snapshot->>'previousGeneration')::bigint,(p_snapshot->>'pauseGeneration')::bigint,
  (p_snapshot->>'pauseTransitionId')::uuid,(p_snapshot->>'pauseControlRequestId')::uuid,(p_snapshot->>'pauseReceiptId')::uuid,
  t.id,p_actor_member_id,p_actor_auth_user_id,p_correlation_id);
 insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
 values('sending.scoped_generation_continued','scoped_sending_grant',g.id,'member',p_actor_member_id,p_correlation_id,
  p_snapshot||jsonb_build_object('resumeTransitionId',t.id),clock_timestamp());
end $fn$;

-- Use only the latest explicitly authorized generation. Historical generations
-- are not admitted again; existing reconciliation/negative controls retain their doors.
grant execute on function private.list_scoped_sending_work(uuid,text,integer),private.repair_unused_scoped_sending_day_plan(uuid,text) to provena_migrator;
do $consumers$
declare signature text;definition text;expected_count integer;actual_count integer;
begin
 for signature,expected_count in select * from(values
  ('private.current_scoped_sending_authority(uuid,text)',2),
  ('private.admit_scoped_sending_control(uuid,uuid,uuid,bigint,uuid,bigint,text,uuid)',3),
  ('private.guard_scoped_sending_control_scope()',1),
  ('private.list_scoped_sending_day_commands(uuid,text,integer)',1),
  ('private.list_scoped_sending_work(uuid,text,integer)',1),
  ('private.repair_unused_scoped_sending_day_plan(uuid,text)',4)
 ) consumers(signature,expected_count) loop
  definition:=pg_get_functiondef(signature::regprocedure);
  actual_count:=(length(definition)-length(replace(definition,'g.source_generation','')))/length('g.source_generation');
  if actual_count<>expected_count then raise exception 'Scoped generation consumer drifted: % expected %, found %',signature,expected_count,actual_count;end if;
  execute replace(definition,'g.source_generation','private.scoped_sending_current_generation(g.id)');
 end loop;
end $consumers$;
revoke execute on function private.list_scoped_sending_work(uuid,text,integer),private.repair_unused_scoped_sending_day_plan(uuid,text) from provena_migrator;

-- Append the continuation inside the existing actor/CAS/review-checked human
-- transaction, after it writes the one new Resume intent and before it commits.
do $resume$
declare definition text;needle text;replacement text;
begin
 definition:=pg_get_functiondef('private.resume_campaign_pre_m13(uuid,uuid,uuid,bigint,uuid,jsonb,uuid)'::regprocedure);
 needle:='  target_campaign record;';
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Scoped Resume declaration changed.';end if;
 definition:=replace(definition,needle,needle||E'\n  scoped_resume_snapshot jsonb;');
 needle:=$old$  if exists(select 1 from app.scoped_sending_grants g where g.campaign_id=campaign_record.id)
    and not exists(select 1 from app.scoped_sending_grants g
      join app.provider_campaigns p on p.id=g.provider_campaign_id
      where g.campaign_id=campaign_record.id
        and g.source_version_id=campaign_record.current_version_id
        and g.source_generation=p.desired_generation+1
        and g.valid_until>pg_catalog.clock_timestamp()
        and p.retired_at is null
        and not exists(select 1 from app.scoped_sending_grant_revocations x where x.grant_id=g.id)
        and not exists(select 1 from app.scoped_sending_stop_obligations x where x.grant_id=g.id and x.reason='failure')) then$old$;
 replacement:=$new$  scoped_resume_snapshot:=private.prepare_scoped_sending_resume_generation(campaign_record.id,p_actor_member_id,p_actor_auth_user_id,p_correlation_id);
  if scoped_resume_snapshot is null then$new$;
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Scoped Resume authorization changed.';end if;
 definition:=replace(definition,needle,replacement);
 needle:='  insert into app.audit_events (';
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Scoped Resume audit boundary changed.';end if;
 definition:=replace(definition,needle,'  perform private.append_scoped_sending_resume_generation(scoped_resume_snapshot,p_actor_member_id,p_actor_auth_user_id,p_correlation_id);'||E'\n\n'||needle);
 execute definition;
end $resume$;
revoke all on function private.scoped_sending_current_generation(uuid),private.prepare_scoped_sending_resume_generation(uuid,uuid,uuid,uuid),
 private.append_scoped_sending_resume_generation(jsonb,uuid,uuid,uuid)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha) values('20260921130000','20260921110000',null);
reset role;
commit;
