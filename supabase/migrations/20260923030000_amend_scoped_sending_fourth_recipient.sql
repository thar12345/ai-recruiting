begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set role provena_migrator;
set search_path='';

-- One additive recipient only. Original grant/copy/calendar/counters and all
-- previous members stay immutable; this receipt reserves three MORE emails.
create table app.scoped_sending_recipient_amendments (
 grant_id uuid primary key references app.scoped_sending_grants(id) on delete restrict,
 campaign_membership_id uuid not null unique references app.campaign_memberships(id) on delete restrict,
 contact_method_id uuid not null references app.contact_methods(id) on delete restrict,
 contact_value text not null check(contact_value=lower(btrim(contact_value)) and length(contact_value) between 3 and 254),
 reserved_liability smallint not null default 3 check(reserved_liability=3),
 actor_member_id uuid not null references app.members(id) on delete restrict,
 actor_auth_user_id uuid not null,
 idempotency_key uuid not null unique,
 correlation_id uuid not null,
 recorded_at timestamptz not null default clock_timestamp(),
 constraint scoped_recipient_member_key unique(grant_id,campaign_membership_id),
 constraint scoped_recipient_member_fkey foreign key(grant_id,campaign_membership_id)
  references app.scoped_sending_grant_members(grant_id,campaign_membership_id) deferrable initially deferred
);
alter table app.scoped_sending_recipient_amendments enable row level security;
revoke all on app.scoped_sending_recipient_amendments from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_release_operator,provena_backup;
grant select on app.scoped_sending_recipient_amendments to provena_backup;
create policy backup_select on app.scoped_sending_recipient_amendments for select to provena_backup using(true);
create trigger immutable_scoped_recipient_amendment before update or delete on app.scoped_sending_recipient_amendments
 for each row execute function private.reject_scoped_sending_authority_mutation();

create function private.scoped_sending_effective_member_count(p_grant uuid)
returns integer language sql stable set search_path='' as $fn$
 select g.member_count+case when exists(select 1 from app.scoped_sending_recipient_amendments a
   where a.grant_id=g.id and g.member_count=3) then 1 else 0 end
 from app.scoped_sending_grants g where g.id=p_grant;
$fn$;
revoke all on function private.scoped_sending_effective_member_count(uuid)
 from public,anon,authenticated,service_role,provena_web,provena_worker,provena_release_operator,provena_backup;

-- Every projection validates the same amended cardinality. The original
-- operator approval command remains limited to at most three recipients.
do $patch$
declare signature text;definition text;needle text:='g.member_count';
begin
 foreach signature in array array[
  'private.current_scoped_sending_authority(uuid,text)',
  'private.load_scoped_sending_provider_scope(uuid,text)',
  'private.prepare_scoped_sending_resume_generation(uuid,uuid,uuid,uuid)'
 ] loop
  if to_regprocedure(signature) is null then
   -- The Resume helper's exact name is checked below; no partial replacement.
   raise exception 'Missing scoped cardinality consumer: %',signature;
  end if;
  definition:=pg_get_functiondef(signature::regprocedure);
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
   raise exception 'Scoped cardinality consumer drifted: %',signature;
  end if;
  definition:=replace(definition,needle,'private.scoped_sending_effective_member_count(g.id)');
  if signature='private.current_scoped_sending_authority(uuid,text)' then
   if (length(definition)-length(replace(definition,'g.lifetime_liability_limit','')))/length('g.lifetime_liability_limit')<>1 then
    raise exception 'Scoped liability projection drifted';
   end if;
   definition:=replace(definition,'g.lifetime_liability_limit','private.scoped_sending_effective_member_count(g.id)*3');
  end if;
  execute definition;
 end loop;
end $patch$;

create function private.approve_scoped_sending_fourth_recipient(
 p_grant_id uuid,p_membership_id uuid,p_contact_id uuid,p_contact_value text,
 p_actor_member_id uuid,p_actor_auth_user_id uuid,p_idempotency_key uuid,p_correlation_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare g app.scoped_sending_grants%rowtype;a app.scoped_sending_recipient_amendments%rowtype;
 m app.campaign_memberships%rowtype;contact app.contact_methods%rowtype;authority jsonb;
begin
 if p_grant_id is null or p_membership_id is null or p_contact_id is null or p_idempotency_key is null
  or p_correlation_id is null or p_contact_value is null or p_contact_value<>lower(btrim(p_contact_value))
  or length(p_contact_value) not between 3 and 254 then return '{"outcome":"invalid_request"}'::jsonb;end if;
 perform 1 from app.members where id=p_actor_member_id and auth_user_id=p_actor_auth_user_id and status='active' for share;
 if not found then return '{"outcome":"actor_forbidden"}'::jsonb;end if;
 select * into g from app.scoped_sending_grants where id=p_grant_id;
 if g.id is null then return '{"outcome":"not_found"}'::jsonb;end if;
 -- Follow campaign -> provider -> inbox -> grant order used by release/control.
 perform 1 from app.campaigns where id=g.campaign_id for update;
 perform 1 from app.provider_campaigns where id=g.provider_campaign_id for update;
 perform 1 from app.sending_inboxes where id=g.sending_inbox_id for update;
 perform pg_advisory_xact_lock(hashtextextended('scoped_sending_grant:'||g.id::text,0));
 select * into a from app.scoped_sending_recipient_amendments where grant_id=g.id or idempotency_key=p_idempotency_key;
 if a.grant_id is not null then
  if a.grant_id=g.id and a.campaign_membership_id=p_membership_id and a.contact_method_id=p_contact_id
   and a.contact_value=p_contact_value and a.actor_member_id=p_actor_member_id and a.actor_auth_user_id=p_actor_auth_user_id
   and a.idempotency_key=p_idempotency_key then
   return jsonb_build_object('outcome','replayed','grantId',g.id,'membershipId',p_membership_id);
  end if;
  return '{"outcome":"amendment_conflict"}'::jsonb;
 end if;
 authority:=private.current_scoped_sending_authority(g.id,g.provider_credential_sha256);
 if authority is null or g.member_count<>3
  or (select count(*) from app.scoped_sending_grant_members where grant_id=g.id)<>3
  or not exists(select 1 from app.scoped_sending_campaign_bindings where grant_id=g.id)
  or exists(select 1 from app.provider_campaign_control_requests q where q.provider_campaign_id=g.provider_campaign_id
    and (q.state not in('settled','abandoned') or (q.state='settled' and q.resolution not in('confirmed','absent','not_dispatched','rejected_permanently'))))
  or private.scoped_sending_workspace_has_unresolved_work(g.provider_campaign_id)
 then return '{"outcome":"scope_unavailable"}'::jsonb;end if;
 select * into m from app.campaign_memberships where id=p_membership_id;
 if m.id is null then return '{"outcome":"member_unavailable"}'::jsonb;end if;
 perform 1 from app.people where id=m.person_id for no key update;
 select * into m from app.campaign_memberships where id=p_membership_id for update;
 select * into contact from app.contact_methods where id=p_contact_id for share;
 if m.campaign_id<>g.campaign_id or m.campaign_version_id<>g.source_version_id or m.status<>'email_eligible'
  or m.first_sent_at is not null or m.selected_contact_method_id is distinct from p_contact_id
  or contact.id is null or contact.person_id<>m.person_id or contact.kind<>'email'
  or contact.classification<>'personal' or contact.verification_status<>'verified' or contact.invalidated_at is not null
  or lower(contact.normalized_value::text)<>p_contact_value
  or private.find_person_suppression((select company_id from app.campaigns where id=g.campaign_id),m.person_id) is not null
  or exists(select 1 from app.sequence_enrollments where campaign_membership_id=m.id)
  or exists(select 1 from app.scoped_sending_grant_members where campaign_membership_id=m.id or (grant_id=g.id and contact_value=p_contact_value))
 then return '{"outcome":"member_unavailable"}'::jsonb;end if;
 insert into app.scoped_sending_recipient_amendments(grant_id,campaign_membership_id,contact_method_id,contact_value,
  actor_member_id,actor_auth_user_id,idempotency_key,correlation_id)
 values(g.id,m.id,contact.id,p_contact_value,p_actor_member_id,p_actor_auth_user_id,p_idempotency_key,p_correlation_id);
 insert into app.scoped_sending_grant_members(grant_id,campaign_membership_id,contact_method_id,contact_value)
 values(g.id,m.id,contact.id,p_contact_value);
 if private.current_scoped_sending_authority(g.id,g.provider_credential_sha256) is null then
  raise exception 'Fourth-recipient authority changed before commit';
 end if;
 insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,after_json,occurred_at)
 values('sending.scoped_recipient_added','scoped_sending_grant',g.id,'member',p_actor_member_id,p_correlation_id,
  jsonb_build_object('membershipId',m.id,'contactMethodId',contact.id,'memberCount',4,'lifetimeLiabilityLimit',12),clock_timestamp());
 return jsonb_build_object('outcome','approved','grantId',g.id,'membershipId',m.id);
end $fn$;
revoke all on function private.approve_scoped_sending_fourth_recipient(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid)
 from public,anon,authenticated,service_role,provena_web,provena_worker,provena_backup;
grant execute on function private.approve_scoped_sending_fourth_recipient(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid) to provena_release_operator;
revoke execute on function private.approve_scoped_sending_fourth_recipient(uuid,uuid,uuid,text,uuid,uuid,uuid,uuid) from provena_migrator;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260923030000','20260923020000',null);
reset search_path;
reset role;
commit;
