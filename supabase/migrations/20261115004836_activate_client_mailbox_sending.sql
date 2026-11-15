begin;
set local lock_timeout='5s';
set local statement_timeout='120s';
set role provena_migrator;
set search_path='';

-- PostgreSQL validates replacements under the owner role. These operator-only
-- doors revoke even that role's execution; restore their ACL before commit.
grant execute on function private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid),
  private.amend_current_sending_day_capacity(uuid,uuid,uuid,date,bigint,uuid,uuid)
  to provena_migrator;

create function private.sending_inbox_is_assigned_to_role(p_inbox_id uuid,p_role_id uuid)
returns boolean language sql stable security definer set search_path='' as $function$
 select exists(select 1 from app.sending_inboxes i join app.roles r on r.id=p_role_id and r.company_id=i.company_id
 where i.id=p_inbox_id and case i.origin
 when 'provisioned' then exists(select 1 from app.sending_domains d where d.id=i.sending_domain_id
   and d.role_id=r.id and d.company_id=r.company_id and d.retired_at is null)
 when 'client_connected' then exists(select 1 from app.client_mailbox_assignments a
   where a.sending_inbox_id=i.id and a.role_id=r.id and a.company_id=i.company_id and a.ended_at is null)
 else false end);
$function$;
comment on function private.sending_inbox_is_assigned_to_role(uuid,uuid) is
 'Current company-scoped Role assignment for new outreach only; historical replies and enrollment controls do not use current assignment.';

create function private.sending_inbox_is_usable(p_inbox_id uuid,p_now timestamptz)
returns boolean language sql stable security definer set search_path='' as $function$
 select exists(select 1 from app.sending_inboxes i cross join app.sending_policy policy
 where policy.id and i.id=p_inbox_id and p_now is not null
 and i.retired_at is null and i.halted_at is null and private.sending_mailbox_identity_verified(i.id)
 and case i.origin when 'client_connected' then
   i.client_connection_status='connected' and i.health_status='healthy' and i.warmup_status='ready'
   and not i.slow_ramp_enabled and i.provider_reported_daily_cap>0
   and i.last_health_sync_at between p_now-interval '30 minutes' and p_now+interval '1 minute'
 when 'provisioned' then i.warmup_enabled and i.warmup_status not in('paused','failed','retired')
   and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
     policy.minimum_warmup_hours,policy.minimum_health_score,p_now)
   and exists(select 1 from app.sending_domains d where d.id=i.sending_domain_id and d.retired_at is null)
 else false end);
$function$;
comment on function private.sending_inbox_is_usable(uuid,timestamptz) is
 'Positive-send mailbox gate: client connections require verified identity, explicit disabled ramp, known capacity and healthy account evidence no older than 30 minutes with at most one minute future skew; provisioned warmup gates remain.';

create or replace function private.guard_provider_campaign_role()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
 -- An existing campaign keeps its historical mailbox through reassignment and
 -- negative-effect recovery; only creation or an identity change needs current ownership.
 if tg_op='UPDATE' and new.sending_inbox_id=old.sending_inbox_id
   and new.role_id=old.role_id and new.company_id=old.company_id then return new; end if;
 if not exists(select 1 from app.sending_inboxes i where i.id=new.sending_inbox_id and i.company_id=new.company_id
   and ((i.origin='client_connected' and private.sending_inbox_is_assigned_to_role(i.id,new.role_id))
     or (i.origin='provisioned' and exists(select 1 from app.sending_domains d
       where d.id=i.sending_domain_id and d.role_id=new.role_id)))) then
   raise exception using errcode='23514',message='Provider campaign mailbox belongs to a different Role.';
 end if;
 return new;
end
$function$;
comment on function private.guard_provider_campaign_role() is 'Requires current mailbox ownership for new provider campaigns while preserving existing historical campaign identity.';

create function private.sending_inbox_current_role(p_inbox_id uuid)
returns uuid language sql stable security definer set search_path='' as $function$
 select case i.origin when 'client_connected' then
   (select a.role_id from app.client_mailbox_assignments a where a.sending_inbox_id=i.id and a.company_id=i.company_id and a.ended_at is null)
 else (select d.role_id from app.sending_domains d where d.id=i.sending_domain_id and d.company_id=i.company_id) end
 from app.sending_inboxes i where i.id=p_inbox_id;
$function$;
comment on function private.sending_inbox_current_role(uuid) is
 'Receiving mailbox context for unmatched inbox display and explicit nonhistorical candidate search; never evidence of historical reply ownership.';

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where domain_row.role_id = campaign_record.role_id$old$,'')))/pg_catalog.length($old$join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where domain_row.role_id = campaign_record.role_id$old$)<>2 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where domain_row.role_id = campaign_record.role_id$old$,$new$where ((inbox_row.origin='client_connected' and private.sending_inbox_is_assigned_to_role(inbox_row.id,campaign_record.role_id)) or (inbox_row.origin='provisioned' and exists(select 1 from app.sending_domains d where d.id=inbox_row.sending_domain_id and d.role_id=campaign_record.role_id)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$join app.sending_domains as domain_row
      on domain_row.id = inbox_row.sending_domain_id
    where domain_row.role_id = campaign_record.role_id$old$,'')))/pg_catalog.length($old$join app.sending_domains as domain_row
      on domain_row.id = inbox_row.sending_domain_id
    where domain_row.role_id = campaign_record.role_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$join app.sending_domains as domain_row
      on domain_row.id = inbox_row.sending_domain_id
    where domain_row.role_id = campaign_record.role_id$old$,$new$where ((inbox_row.origin='client_connected' and private.sending_inbox_is_assigned_to_role(inbox_row.id,campaign_record.role_id)) or (inbox_row.origin='provisioned' and exists(select 1 from app.sending_domains d where d.id=inbox_row.sending_domain_id and d.role_id=campaign_record.role_id)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and inbox_row.warmup_enabled
    and private.sending_mailbox_identity_verified(inbox_row.id)
      and inbox_row.warmup_status not in ('paused', 'failed', 'retired')$old$,'')))/pg_catalog.length($old$and inbox_row.warmup_enabled
    and private.sending_mailbox_identity_verified(inbox_row.id)
      and inbox_row.warmup_status not in ('paused', 'failed', 'retired')$old$)<>1 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$and inbox_row.warmup_enabled
    and private.sending_mailbox_identity_verified(inbox_row.id)
      and inbox_row.warmup_status not in ('paused', 'failed', 'retired')$old$,$new$and ((inbox_row.origin='client_connected' and private.sending_inbox_is_usable(inbox_row.id,pg_catalog.transaction_timestamp())) or (inbox_row.origin='provisioned' and inbox_row.warmup_enabled and private.sending_mailbox_identity_verified(inbox_row.id) and inbox_row.warmup_status not in ('paused','failed','retired') and private.inbox_warmup_is_ready(inbox_row.warmup_started_at,inbox_row.warmup_health_score,policy_record.minimum_warmup_hours,policy_record.minimum_health_score,pg_catalog.transaction_timestamp())))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$    and inbox_row.warmup_enabled
    and private.sending_mailbox_identity_verified(inbox_row.id)
    and inbox_row.warmup_status not in ('paused', 'failed', 'retired')
$old$,'')))/pg_catalog.length($old$    and inbox_row.warmup_enabled
    and private.sending_mailbox_identity_verified(inbox_row.id)
    and inbox_row.warmup_status not in ('paused', 'failed', 'retired')
$old$)<>1 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$    and inbox_row.warmup_enabled
    and private.sending_mailbox_identity_verified(inbox_row.id)
    and inbox_row.warmup_status not in ('paused', 'failed', 'retired')
$old$,$new$    and ((inbox_row.origin='client_connected' and private.sending_inbox_is_usable(inbox_row.id,pg_catalog.transaction_timestamp())) or (inbox_row.origin='provisioned' and inbox_row.warmup_enabled and private.sending_mailbox_identity_verified(inbox_row.id) and inbox_row.warmup_status not in ('paused','failed','retired') and private.inbox_warmup_is_ready(inbox_row.warmup_started_at,inbox_row.warmup_health_score,policy_record.minimum_warmup_hours,policy_record.minimum_health_score,pg_catalog.transaction_timestamp())))
$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$    and private.inbox_warmup_is_ready(
      inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,
      policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score,
      pg_catalog.transaction_timestamp()
    )$old$,'')))/pg_catalog.length($old$    and private.inbox_warmup_is_ready(
      inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,
      policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score,
      pg_catalog.transaction_timestamp()
    )$old$)<>1 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$    and private.inbox_warmup_is_ready(
      inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,
      policy_record.minimum_warmup_hours,
      policy_record.minimum_health_score,
      pg_catalog.transaction_timestamp()
    )$old$,$new$$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$      and private.inbox_warmup_is_ready(
        inbox_row.warmup_started_at,
        inbox_row.warmup_health_score,
        policy_record.minimum_warmup_hours,
        policy_record.minimum_health_score,
        pg_catalog.transaction_timestamp()
      )$old$,'')))/pg_catalog.length($old$      and private.inbox_warmup_is_ready(
        inbox_row.warmup_started_at,
        inbox_row.warmup_health_score,
        policy_record.minimum_warmup_hours,
        policy_record.minimum_health_score,
        pg_catalog.transaction_timestamp()
      )$old$)<>1 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$      and private.inbox_warmup_is_ready(
        inbox_row.warmup_started_at,
        inbox_row.warmup_health_score,
        policy_record.minimum_warmup_hours,
        policy_record.minimum_health_score,
        pg_catalog.transaction_timestamp()
      )$old$,$new$$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$elsif sendable_count = 0 then
    safe_to_send$old$,'')))/pg_catalog.length($old$elsif sendable_count = 0 then
    safe_to_send$old$)<>1 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$elsif sendable_count = 0 then
    safe_to_send$old$,$new$elsif sendable_count = 0 and inbox_record.origin='client_connected' then
    gates:=pg_catalog.array_append(gates,'inbox_unusable');
  elsif sendable_count = 0 then
    safe_to_send$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$else (policy_record.inbox_daily_send_cap * sendable_count)::smallint$old$,'')))/pg_catalog.length($old$else (policy_record.inbox_daily_send_cap * sendable_count)::smallint$old$)<>1 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$else (policy_record.inbox_daily_send_cap * sendable_count)::smallint$old$,$new$else (select least(32767,sum(case when i.origin='provisioned' then policy_record.inbox_daily_send_cap else least(private.sending_inbox_daily_cap(i.id),coalesce(i.provider_reported_daily_cap,private.sending_inbox_daily_cap(i.id))) end))::smallint from app.sending_inboxes i where i.retired_at is null and ((i.origin='client_connected' and private.sending_inbox_is_assigned_to_role(i.id,campaign_record.role_id)) or (i.origin='provisioned' and exists(select 1 from app.sending_domains d where d.id=i.sending_domain_id and d.role_id=campaign_record.role_id))) and ((i.origin='client_connected' and private.sending_inbox_is_usable(i.id,pg_catalog.transaction_timestamp())) or (i.origin='provisioned' and i.warmup_enabled and private.sending_mailbox_identity_verified(i.id) and i.warmup_status not in ('paused','failed','retired') and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,policy_record.minimum_warmup_hours,policy_record.minimum_health_score,pg_catalog.transaction_timestamp()))))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$from app.sending_inboxes i join app.sending_domains d on d.id=i.sending_domain_id
    where d.role_id=campaign_record.role_id$old$,'')))/pg_catalog.length($old$from app.sending_inboxes i join app.sending_domains d on d.id=i.sending_domain_id
    where d.role_id=campaign_record.role_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$from app.sending_inboxes i join app.sending_domains d on d.id=i.sending_domain_id
    where d.role_id=campaign_record.role_id$old$,$new$from app.sending_inboxes i
    where ((i.origin='client_connected' and private.sending_inbox_is_assigned_to_role(i.id,campaign_record.role_id)) or (i.origin='provisioned' and exists(select 1 from app.sending_domains d where d.id=i.sending_domain_id and d.role_id=campaign_record.role_id)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='queue_ready_provider_campaign_joins';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$  join app.sending_domains d on d.role_id=c.role_id and d.retired_at is null
  join app.sending_inboxes i on i.sending_domain_id=d.id$old$,'')))/pg_catalog.length($old$  join app.sending_domains d on d.role_id=c.role_id and d.retired_at is null
  join app.sending_inboxes i on i.sending_domain_id=d.id$old$)<>1 then raise exception 'client_activation_patch_mismatch:queue_ready_provider_campaign_joins'; end if;
 execute pg_catalog.replace(definition,$old$  join app.sending_domains d on d.role_id=c.role_id and d.retired_at is null
  join app.sending_inboxes i on i.sending_domain_id=d.id$old$,$new$  join app.sending_inboxes i on private.sending_inbox_is_assigned_to_role(i.id,c.role_id)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='queue_ready_provider_campaign_joins';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$    join app.sending_domains d on d.role_id=c.role_id and d.retired_at is null
    join app.sending_inboxes i on i.sending_domain_id=d.id$old$,'')))/pg_catalog.length($old$    join app.sending_domains d on d.role_id=c.role_id and d.retired_at is null
    join app.sending_inboxes i on i.sending_domain_id=d.id$old$)<>1 then raise exception 'client_activation_patch_mismatch:queue_ready_provider_campaign_joins'; end if;
 execute pg_catalog.replace(definition,$old$    join app.sending_domains d on d.role_id=c.role_id and d.retired_at is null
    join app.sending_inboxes i on i.sending_domain_id=d.id$old$,$new$    join app.sending_inboxes i on private.sending_inbox_is_assigned_to_role(i.id,c.role_id)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='queue_ready_provider_campaign_joins';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and i.retired_at is null and i.halted_at is null and i.warmup_enabled and private.sending_mailbox_identity_verified(i.id)
    and i.warmup_status not in ('paused','failed','retired')
    and i.provider_connection_id is not null
    and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,pg_catalog.clock_timestamp())$old$,'')))/pg_catalog.length($old$and i.retired_at is null and i.halted_at is null and i.warmup_enabled and private.sending_mailbox_identity_verified(i.id)
    and i.warmup_status not in ('paused','failed','retired')
    and i.provider_connection_id is not null
    and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,pg_catalog.clock_timestamp())$old$)<>1 then raise exception 'client_activation_patch_mismatch:queue_ready_provider_campaign_joins'; end if;
 execute pg_catalog.replace(definition,$old$and i.retired_at is null and i.halted_at is null and i.warmup_enabled and private.sending_mailbox_identity_verified(i.id)
    and i.warmup_status not in ('paused','failed','retired')
    and i.provider_connection_id is not null
    and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,pg_catalog.clock_timestamp())$old$,$new$and private.sending_inbox_is_usable(i.id,pg_catalog.clock_timestamp()) and i.provider_connection_id is not null$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='queue_ready_provider_campaign_joins';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and i.retired_at is null and i.halted_at is null and i.warmup_enabled and private.sending_mailbox_identity_verified(i.id)
      and i.warmup_status not in ('paused','failed','retired')
      and i.provider_connection_id is not null
      and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
        policy_row.minimum_warmup_hours,policy_row.minimum_health_score,pg_catalog.clock_timestamp())$old$,'')))/pg_catalog.length($old$and i.retired_at is null and i.halted_at is null and i.warmup_enabled and private.sending_mailbox_identity_verified(i.id)
      and i.warmup_status not in ('paused','failed','retired')
      and i.provider_connection_id is not null
      and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
        policy_row.minimum_warmup_hours,policy_row.minimum_health_score,pg_catalog.clock_timestamp())$old$)<>1 then raise exception 'client_activation_patch_mismatch:queue_ready_provider_campaign_joins'; end if;
 execute pg_catalog.replace(definition,$old$and i.retired_at is null and i.halted_at is null and i.warmup_enabled and private.sending_mailbox_identity_verified(i.id)
      and i.warmup_status not in ('paused','failed','retired')
      and i.provider_connection_id is not null
      and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
        policy_row.minimum_warmup_hours,policy_row.minimum_health_score,pg_catalog.clock_timestamp())$old$,$new$and private.sending_inbox_is_usable(i.id,pg_catalog.clock_timestamp()) and i.provider_connection_id is not null$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='retry_unattempted_sending_launch';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$join app.sending_domains d on d.id = i.sending_domain_id
      where$old$,'')))/pg_catalog.length($old$join app.sending_domains d on d.id = i.sending_domain_id
      where$old$)<>1 then raise exception 'client_activation_patch_mismatch:retry_unattempted_sending_launch'; end if;
 execute pg_catalog.replace(definition,$old$join app.sending_domains d on d.id = i.sending_domain_id
      where$old$,$new$where$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='retry_unattempted_sending_launch';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and d.role_id = provider_row.role_id and d.retired_at is null$old$,'')))/pg_catalog.length($old$and d.role_id = provider_row.role_id and d.retired_at is null$old$)<>1 then raise exception 'client_activation_patch_mismatch:retry_unattempted_sending_launch'; end if;
 execute pg_catalog.replace(definition,$old$and d.role_id = provider_row.role_id and d.retired_at is null$old$,$new$and private.sending_inbox_is_assigned_to_role(i.id,provider_row.role_id)
        and (i.origin='provisioned' or private.sending_inbox_is_usable(i.id,pg_catalog.clock_timestamp()))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='recheck_sending_launch_control_pre_scoped';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$not i.warmup_enabled
    or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)$old$,'')))/pg_catalog.length($old$not i.warmup_enabled
    or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)$old$)<>1 then raise exception 'client_activation_patch_mismatch:recheck_sending_launch_control_pre_scoped'; end if;
 execute pg_catalog.replace(definition,$old$not i.warmup_enabled
    or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)$old$,$new$(i.origin='client_connected' and not private.sending_inbox_is_usable(i.id,now_at))
    or (i.origin='provisioned' and (not i.warmup_enabled
    or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='recheck_sending_day_control_pre_m13';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$not i.warmup_enabled or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)$old$,'')))/pg_catalog.length($old$not i.warmup_enabled or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)$old$)<>1 then raise exception 'client_activation_patch_mismatch:recheck_sending_day_control_pre_m13'; end if;
 execute pg_catalog.replace(definition,$old$not i.warmup_enabled or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)$old$,$new$(i.origin='client_connected' and not private.sending_inbox_is_usable(i.id,now_at))
    or (i.origin='provisioned' and (not i.warmup_enabled or i.warmup_status in ('paused','failed','retired')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='recheck_sending_launch_control_pre_scoped';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$or d.id is null or d.retired_at is not null or d.status not in ('warming','ready')
    or d.role_id<>t.role_id or d.company_id<>t.company_id
    or d.provider_connection_id is null or d.provider_connection_id<>p.provider_connection_id$old$,'')))/pg_catalog.length($old$or d.id is null or d.retired_at is not null or d.status not in ('warming','ready')
    or d.role_id<>t.role_id or d.company_id<>t.company_id
    or d.provider_connection_id is null or d.provider_connection_id<>p.provider_connection_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:recheck_sending_launch_control_pre_scoped'; end if;
 execute pg_catalog.replace(definition,$old$or d.id is null or d.retired_at is not null or d.status not in ('warming','ready')
    or d.role_id<>t.role_id or d.company_id<>t.company_id
    or d.provider_connection_id is null or d.provider_connection_id<>p.provider_connection_id$old$,$new$or not private.sending_inbox_is_assigned_to_role(i.id,t.role_id)
    or (i.origin='provisioned' and (d.id is null or d.retired_at is not null or d.status not in ('warming','ready')
      or d.company_id<>t.company_id or d.provider_connection_id is distinct from p.provider_connection_id))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='recheck_sending_day_control_pre_m13';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$or i.retired_at is not null or d.retired_at is not null
    or d.status not in ('warming','ready') or d.role_id<>p.role_id
    or d.company_id<>p.company_id or p.provider_connection_id is null$old$,'')))/pg_catalog.length($old$or i.retired_at is not null or d.retired_at is not null
    or d.status not in ('warming','ready') or d.role_id<>p.role_id
    or d.company_id<>p.company_id or p.provider_connection_id is null$old$)<>1 then raise exception 'client_activation_patch_mismatch:recheck_sending_day_control_pre_m13'; end if;
 execute pg_catalog.replace(definition,$old$or i.retired_at is not null or d.retired_at is not null
    or d.status not in ('warming','ready') or d.role_id<>p.role_id
    or d.company_id<>p.company_id or p.provider_connection_id is null$old$,$new$or i.retired_at is not null
    or (i.origin='provisioned' and (d.id is null or d.retired_at is not null or d.status not in ('warming','ready')
      or d.role_id<>p.role_id or d.company_id<>p.company_id)) or p.provider_connection_id is null$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='recheck_sending_day_control_pre_m13';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$or d.provider_connection_id is distinct from p.provider_connection_id$old$,'')))/pg_catalog.length($old$or d.provider_connection_id is distinct from p.provider_connection_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:recheck_sending_day_control_pre_m13'; end if;
 execute pg_catalog.replace(definition,$old$or d.provider_connection_id is distinct from p.provider_connection_id$old$,$new$or (i.origin='provisioned' and d.provider_connection_id is distinct from p.provider_connection_id)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_sending_launch_event_pre_scoped';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$not i.warmup_enabled
      or i.warmup_status in ('paused', 'failed', 'retired')
      or not private.inbox_warmup_is_ready(
        i.warmup_started_at,
        i.warmup_health_score,
        policy_row.minimum_warmup_hours,
        policy_row.minimum_health_score,
        pg_catalog.clock_timestamp()
      )$old$,'')))/pg_catalog.length($old$not i.warmup_enabled
      or i.warmup_status in ('paused', 'failed', 'retired')
      or not private.inbox_warmup_is_ready(
        i.warmup_started_at,
        i.warmup_health_score,
        policy_row.minimum_warmup_hours,
        policy_row.minimum_health_score,
        pg_catalog.clock_timestamp()
      )$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_sending_launch_event_pre_scoped'; end if;
 execute pg_catalog.replace(definition,$old$not i.warmup_enabled
      or i.warmup_status in ('paused', 'failed', 'retired')
      or not private.inbox_warmup_is_ready(
        i.warmup_started_at,
        i.warmup_health_score,
        policy_row.minimum_warmup_hours,
        policy_row.minimum_health_score,
        pg_catalog.clock_timestamp()
      )$old$,$new$(i.origin='client_connected' and not private.sending_inbox_is_usable(i.id,pg_catalog.clock_timestamp()))
    or (i.origin='provisioned' and (not i.warmup_enabled
      or i.warmup_status in ('paused', 'failed', 'retired')
      or not private.inbox_warmup_is_ready(
        i.warmup_started_at,
        i.warmup_health_score,
        policy_row.minimum_warmup_hours,
        policy_row.minimum_health_score,
        pg_catalog.clock_timestamp()
      )))
      or not private.sending_inbox_is_assigned_to_role(i.id,p.role_id)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_release_opening';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status$old$,'')))/pg_catalog.length($old$inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_release_opening'; end if;
 execute pg_catalog.replace(definition,$old$inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status$old$,$new$inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status
      or not private.sending_inbox_is_assigned_to_role(inbox_row.id,provider_row.role_id)
      or (inbox_row.origin='client_connected' and not private.sending_inbox_is_usable(inbox_row.id,now_value))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='release_members_pre_scoped';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status$old$,'')))/pg_catalog.length($old$inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status$old$)<>1 then raise exception 'client_activation_patch_mismatch:release_members_pre_scoped'; end if;
 execute pg_catalog.replace(definition,$old$inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status$old$,$new$inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status
      or not private.sending_inbox_is_assigned_to_role(inbox_row.id,provider_row.role_id)
      or (inbox_row.origin='client_connected' and not private.sending_inbox_is_usable(inbox_row.id,now_value))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='resume_enrollment';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$not inbox_row.warmup_enabled or inbox_row.warmup_status<>'ready'
    or not private.inbox_warmup_is_ready(inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())$old$,'')))/pg_catalog.length($old$not inbox_row.warmup_enabled or inbox_row.warmup_status<>'ready'
    or not private.inbox_warmup_is_ready(inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())$old$)<>1 then raise exception 'client_activation_patch_mismatch:resume_enrollment'; end if;
 execute pg_catalog.replace(definition,$old$not inbox_row.warmup_enabled or inbox_row.warmup_status<>'ready'
    or not private.inbox_warmup_is_ready(inbox_row.warmup_started_at,
      inbox_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())$old$,$new$(inbox_row.origin='client_connected' and not private.sending_inbox_is_usable(inbox_row.id,pg_catalog.transaction_timestamp()))
    or (inbox_row.origin='provisioned' and (not inbox_row.warmup_enabled or inbox_row.warmup_status<>'ready'
      or not private.inbox_warmup_is_ready(inbox_row.warmup_started_at,
        inbox_row.warmup_health_score,policy_row.minimum_warmup_hours,
        policy_row.minimum_health_score,pg_catalog.transaction_timestamp())))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_sending_day_control_candidate_pre_m13';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$or domain_row.retired_at is not null,$old$,'')))/pg_catalog.length($old$or domain_row.retired_at is not null,$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_sending_day_control_candidate_pre_m13'; end if;
 execute pg_catalog.replace(definition,$old$or domain_row.retired_at is not null,$old$,$new$or domain_row.retired_at is not null
        or (inbox_row.origin='client_connected' and not private.sending_inbox_is_usable(inbox_row.id,now_at)),$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='settle_sending_day_control_pre_m13';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and i.retired_at is null and d.retired_at is null and d.status in ('warming','ready')
    and d.role_id=p.role_id and d.company_id=p.company_id$old$,'')))/pg_catalog.length($old$and i.retired_at is null and d.retired_at is null and d.status in ('warming','ready')
    and d.role_id=p.role_id and d.company_id=p.company_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:settle_sending_day_control_pre_m13'; end if;
 execute pg_catalog.replace(definition,$old$and i.retired_at is null and d.retired_at is null and d.status in ('warming','ready')
    and d.role_id=p.role_id and d.company_id=p.company_id$old$,$new$and i.retired_at is null and (i.origin='client_connected' or (d.id is not null and d.retired_at is null and d.status in ('warming','ready')
    and d.role_id=p.role_id and d.company_id=p.company_id))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='settle_sending_day_control_pre_m13';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and d.provider_connection_id is not distinct from p.provider_connection_id$old$,'')))/pg_catalog.length($old$and d.provider_connection_id is not distinct from p.provider_connection_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:settle_sending_day_control_pre_m13'; end if;
 execute pg_catalog.replace(definition,$old$and d.provider_connection_id is not distinct from p.provider_connection_id$old$,$new$and (i.origin='client_connected' or d.provider_connection_id is not distinct from p.provider_connection_id)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='settle_sending_day_control_pre_m13';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and i.halted_at is null and i.warmup_enabled
        and i.warmup_status not in ('paused','failed','retired')
        and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
          policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)$old$,'')))/pg_catalog.length($old$and i.halted_at is null and i.warmup_enabled
        and i.warmup_status not in ('paused','failed','retired')
        and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
          policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)$old$)<>1 then raise exception 'client_activation_patch_mismatch:settle_sending_day_control_pre_m13'; end if;
 execute pg_catalog.replace(definition,$old$and i.halted_at is null and i.warmup_enabled
        and i.warmup_status not in ('paused','failed','retired')
        and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
          policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)$old$,$new$and ((i.origin='client_connected' and private.sending_inbox_is_usable(i.id,now_at))
        or (i.origin='provisioned' and i.halted_at is null and i.warmup_enabled
          and i.warmup_status not in ('paused','failed','retired')
          and private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
            policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_at)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='triage_reply_mailbox_refusal';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$or domain_row.id is null
      or domain_row.retired_at is not null
      or domain_row.status::text not in ('provisioning', 'warming', 'ready')$old$,'')))/pg_catalog.length($old$or domain_row.id is null
      or domain_row.retired_at is not null
      or domain_row.status::text not in ('provisioning', 'warming', 'ready')$old$)<>1 then raise exception 'client_activation_patch_mismatch:triage_reply_mailbox_refusal'; end if;
 execute pg_catalog.replace(definition,$old$or domain_row.id is null
      or domain_row.retired_at is not null
      or domain_row.status::text not in ('provisioning', 'warming', 'ready')$old$,$new$or (inbox_row.origin='provisioned' and (domain_row.id is null
        or domain_row.retired_at is not null or domain_row.status::text not in ('provisioning','warming','ready')))
      or (inbox_row.origin='client_connected' and not private.sending_inbox_is_usable(inbox_row.id,pg_catalog.transaction_timestamp()))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='recheck_release_before_send';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$or inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status$old$,'')))/pg_catalog.length($old$or inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status$old$)<>1 then raise exception 'client_activation_patch_mismatch:recheck_release_before_send'; end if;
 execute pg_catalog.replace(definition,$old$or inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status$old$,$new$or inbox_row.warmup_status <> 'ready'::app.inbox_warmup_status
    or not private.sending_inbox_is_assigned_to_role(inbox_row.id,batch_row.role_id)
    or (inbox_row.origin='client_connected' and not private.sending_inbox_is_usable(inbox_row.id,pg_catalog.transaction_timestamp()))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='enrollment_resume_is_eligible_pre_m13';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$join app.sending_domains as domain on domain.id = inbox.sending_domain_id
      and domain.role_id = role.id$old$,'')))/pg_catalog.length($old$join app.sending_domains as domain on domain.id = inbox.sending_domain_id
      and domain.role_id = role.id$old$)<>1 then raise exception 'client_activation_patch_mismatch:enrollment_resume_is_eligible_pre_m13'; end if;
 execute pg_catalog.replace(definition,$old$join app.sending_domains as domain on domain.id = inbox.sending_domain_id
      and domain.role_id = role.id$old$,$new$left join app.sending_domains as domain on domain.id = inbox.sending_domain_id
      and domain.role_id = role.id$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='enrollment_resume_is_eligible_pre_m13';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and domain.retired_at is null$old$,'')))/pg_catalog.length($old$and domain.retired_at is null$old$)<>1 then raise exception 'client_activation_patch_mismatch:enrollment_resume_is_eligible_pre_m13'; end if;
 execute pg_catalog.replace(definition,$old$and domain.retired_at is null$old$,$new$and (inbox.origin='client_connected' or (domain.id is not null and domain.retired_at is null))
      and (inbox.origin='provisioned' or private.sending_inbox_is_usable(inbox.id,pg_catalog.transaction_timestamp()))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='search_unmatched_link_candidates';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$select domain_row.role_id into resolved_role_id$old$,'')))/pg_catalog.length($old$select domain_row.role_id into resolved_role_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:search_unmatched_link_candidates'; end if;
 execute pg_catalog.replace(definition,$old$select domain_row.role_id into resolved_role_id$old$,$new$select private.sending_inbox_current_role(inbox.id) into resolved_role_id$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='search_unmatched_link_candidates';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$  join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
$old$,'')))/pg_catalog.length($old$  join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
$old$)<>1 then raise exception 'client_activation_patch_mismatch:search_unmatched_link_candidates'; end if;
 execute pg_catalog.replace(definition,$old$  join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
$old$,$new$$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='link_unmatched_reply';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$select domain_row.role_id into resolved_role_id$old$,'')))/pg_catalog.length($old$select domain_row.role_id into resolved_role_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:link_unmatched_reply'; end if;
 execute pg_catalog.replace(definition,$old$select domain_row.role_id into resolved_role_id$old$,$new$select private.sending_inbox_current_role(inbox.id) into resolved_role_id$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='link_unmatched_reply';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$  join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
$old$,'')))/pg_catalog.length($old$  join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
$old$)<>1 then raise exception 'client_activation_patch_mismatch:link_unmatched_reply'; end if;
 execute pg_catalog.replace(definition,$old$  join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
$old$,$new$$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='triage_thread_owner_is_live';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$select role_row.company_id, role_row.id$old$,'')))/pg_catalog.length($old$select role_row.company_id, role_row.id$old$)<>1 then raise exception 'client_activation_patch_mismatch:triage_thread_owner_is_live'; end if;
 execute pg_catalog.replace(definition,$old$select role_row.company_id, role_row.id$old$,$new$select inbox.company_id, role_row.id$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='triage_thread_owner_is_live';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$    left join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
    left join app.roles as role_row on role_row.id = domain_row.role_id$old$,'')))/pg_catalog.length($old$    left join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
    left join app.roles as role_row on role_row.id = domain_row.role_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:triage_thread_owner_is_live'; end if;
 execute pg_catalog.replace(definition,$old$    left join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
    left join app.roles as role_row on role_row.id = domain_row.role_id$old$,$new$    left join app.roles as role_row on role_row.id = private.sending_inbox_current_role(inbox.id)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_triage_thread';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$select role_row.company_id, role_row.id$old$,'')))/pg_catalog.length($old$select role_row.company_id, role_row.id$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_triage_thread'; end if;
 execute pg_catalog.replace(definition,$old$select role_row.company_id, role_row.id$old$,$new$select inbox.company_id, role_row.id$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_triage_thread';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$    left join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
    left join app.roles as role_row on role_row.id = domain_row.role_id$old$,'')))/pg_catalog.length($old$    left join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
    left join app.roles as role_row on role_row.id = domain_row.role_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_triage_thread'; end if;
 execute pg_catalog.replace(definition,$old$    left join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
    left join app.roles as role_row on role_row.id = domain_row.role_id$old$,$new$    left join app.roles as role_row on role_row.id = private.sending_inbox_current_role(inbox.id)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_triage_inbox';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$select role_row.company_id, role_row.id as role_id$old$,'')))/pg_catalog.length($old$select role_row.company_id, role_row.id as role_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_triage_inbox'; end if;
 execute pg_catalog.replace(definition,$old$select role_row.company_id, role_row.id as role_id$old$,$new$select inbox.company_id, role_row.id as role_id$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_triage_inbox';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$      join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
      join app.roles as role_row on role_row.id = domain_row.role_id$old$,'')))/pg_catalog.length($old$      join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
      join app.roles as role_row on role_row.id = domain_row.role_id$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_triage_inbox'; end if;
 execute pg_catalog.replace(definition,$old$      join app.sending_domains as domain_row on domain_row.id = inbox.sending_domain_id
      join app.roles as role_row on role_row.id = domain_row.role_id$old$,$new$      left join app.roles as role_row on role_row.id = private.sending_inbox_current_role(inbox.id)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_member_sending_facets';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and inbox.retired_at is null and inbox.warmup_enabled
        and inbox.warmup_status='ready' and inbox.health_status='healthy'
        and private.inbox_warmup_is_ready(inbox.warmup_started_at,
          inbox.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)$old$,'')))/pg_catalog.length($old$and inbox.retired_at is null and inbox.warmup_enabled
        and inbox.warmup_status='ready' and inbox.health_status='healthy'
        and private.inbox_warmup_is_ready(inbox.warmup_started_at,
          inbox.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_member_sending_facets'; end if;
 execute pg_catalog.replace(definition,$old$and inbox.retired_at is null and inbox.warmup_enabled
        and inbox.warmup_status='ready' and inbox.health_status='healthy'
        and private.inbox_warmup_is_ready(inbox.warmup_started_at,
          inbox.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)$old$,$new$and ((inbox.origin='client_connected' and private.sending_inbox_is_usable(inbox.id,observed_at_value))
        or (inbox.origin='provisioned' and inbox.retired_at is null and inbox.warmup_enabled
        and inbox.warmup_status='ready' and inbox.health_status='healthy'
        and private.inbox_warmup_is_ready(inbox.warmup_started_at,
          inbox.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_member_sending_facets';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$candidate.retired_at is null
        and candidate.warmup_enabled and candidate.warmup_status='ready'
        and candidate.health_status='healthy' and candidate.halted_at is null
        and pg_catalog.btrim(candidate.first_name)<>''
        and private.inbox_warmup_is_ready(candidate.warmup_started_at,
          candidate.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)$old$,'')))/pg_catalog.length($old$candidate.retired_at is null
        and candidate.warmup_enabled and candidate.warmup_status='ready'
        and candidate.health_status='healthy' and candidate.halted_at is null
        and pg_catalog.btrim(candidate.first_name)<>''
        and private.inbox_warmup_is_ready(candidate.warmup_started_at,
          candidate.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_member_sending_facets'; end if;
 execute pg_catalog.replace(definition,$old$candidate.retired_at is null
        and candidate.warmup_enabled and candidate.warmup_status='ready'
        and candidate.health_status='healthy' and candidate.halted_at is null
        and pg_catalog.btrim(candidate.first_name)<>''
        and private.inbox_warmup_is_ready(candidate.warmup_started_at,
          candidate.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)$old$,$new$((candidate.origin='client_connected' and private.sending_inbox_is_usable(candidate.id,observed_at_value)
        and pg_catalog.btrim(candidate.first_name)<>'')
        or (candidate.origin='provisioned' and candidate.retired_at is null
        and candidate.warmup_enabled and candidate.warmup_status='ready'
        and candidate.health_status='healthy' and candidate.halted_at is null
        and pg_catalog.btrim(candidate.first_name)<>''
        and private.inbox_warmup_is_ready(candidate.warmup_started_at,
          candidate.warmup_health_score,(select minimum_warmup_hours from app.sending_policy where id),
          (select minimum_health_score from app.sending_policy where id),observed_at_value)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_member_sending_facets';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$from app.sending_domains domain
      join app.sending_inboxes candidate on candidate.sending_domain_id=domain.id
      where domain.role_id=role_id_value and domain.retired_at is null$old$,'')))/pg_catalog.length($old$from app.sending_domains domain
      join app.sending_inboxes candidate on candidate.sending_domain_id=domain.id
      where domain.role_id=role_id_value and domain.retired_at is null$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_member_sending_facets'; end if;
 execute pg_catalog.replace(definition,$old$from app.sending_domains domain
      join app.sending_inboxes candidate on candidate.sending_domain_id=domain.id
      where domain.role_id=role_id_value and domain.retired_at is null$old$,$new$from app.sending_inboxes candidate
      where private.sending_inbox_is_assigned_to_role(candidate.id,role_id_value)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_member_sending_facets';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$      join app.sending_domains as domain on domain.id=inbox.sending_domain_id
$old$,'')))/pg_catalog.length($old$      join app.sending_domains as domain on domain.id=inbox.sending_domain_id
$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_member_sending_facets'; end if;
 execute pg_catalog.replace(definition,$old$      join app.sending_domains as domain on domain.id=inbox.sending_domain_id
$old$,$new$$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_member_sending_facets';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and domain.role_id=role_id_value);$old$,'')))/pg_catalog.length($old$and domain.role_id=role_id_value);$old$)<>1 then raise exception 'client_activation_patch_mismatch:load_member_sending_facets'; end if;
 execute pg_catalog.replace(definition,$old$and domain.role_id=role_id_value);$old$,$new$and private.sending_inbox_current_role(inbox.id)=role_id_value);$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='load_member_sending_facets';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$select 1 from app.sending_domains domain
      join app.sending_inboxes inbox on inbox.sending_domain_id=domain.id
      where domain.role_id=role_id_value and domain.retired_at is null$old$,'')))/pg_catalog.length($old$select 1 from app.sending_domains domain
      join app.sending_inboxes inbox on inbox.sending_domain_id=domain.id
      where domain.role_id=role_id_value and domain.retired_at is null$old$)<>2 then raise exception 'client_activation_patch_mismatch:load_member_sending_facets'; end if;
 execute pg_catalog.replace(definition,$old$select 1 from app.sending_domains domain
      join app.sending_inboxes inbox on inbox.sending_domain_id=domain.id
      where domain.role_id=role_id_value and domain.retired_at is null$old$,$new$select 1 from app.sending_inboxes inbox
      where private.sending_inbox_is_assigned_to_role(inbox.id,role_id_value)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='reassign_enrollment';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$or target_row.retired_at is not null or target_domain.retired_at is not null
    or target_domain.role_id is distinct from campaign_row.role_id
    or target_domain.company_id is distinct from campaign_row.company_id
    or not target_row.warmup_enabled or target_row.warmup_status<>'ready'
    or target_row.health_status<>'healthy' or target_row.halted_at is not null
    or nullif(pg_catalog.btrim(target_row.first_name),'') is null
    or policy_row.id is not true
    or not private.inbox_warmup_is_ready(target_row.warmup_started_at,
      target_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())
$old$,'')))/pg_catalog.length($old$or target_row.retired_at is not null or target_domain.retired_at is not null
    or target_domain.role_id is distinct from campaign_row.role_id
    or target_domain.company_id is distinct from campaign_row.company_id
    or not target_row.warmup_enabled or target_row.warmup_status<>'ready'
    or target_row.health_status<>'healthy' or target_row.halted_at is not null
    or nullif(pg_catalog.btrim(target_row.first_name),'') is null
    or policy_row.id is not true
    or not private.inbox_warmup_is_ready(target_row.warmup_started_at,
      target_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())
$old$)<>1 then raise exception 'client_activation_patch_mismatch:reassign_enrollment'; end if;
 execute pg_catalog.replace(definition,$old$or target_row.retired_at is not null or target_domain.retired_at is not null
    or target_domain.role_id is distinct from campaign_row.role_id
    or target_domain.company_id is distinct from campaign_row.company_id
    or not target_row.warmup_enabled or target_row.warmup_status<>'ready'
    or target_row.health_status<>'healthy' or target_row.halted_at is not null
    or nullif(pg_catalog.btrim(target_row.first_name),'') is null
    or policy_row.id is not true
    or not private.inbox_warmup_is_ready(target_row.warmup_started_at,
      target_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())
$old$,$new$or (target_row.origin='client_connected' and (not private.sending_inbox_is_assigned_to_role(target_row.id,campaign_row.role_id)
    or not private.sending_inbox_is_usable(target_row.id,pg_catalog.transaction_timestamp())
    or nullif(pg_catalog.btrim(target_row.first_name),'') is null
))
    or (target_row.origin='provisioned' and (target_row.retired_at is not null or target_domain.retired_at is not null
    or target_domain.role_id is distinct from campaign_row.role_id
    or target_domain.company_id is distinct from campaign_row.company_id
    or not target_row.warmup_enabled or target_row.warmup_status<>'ready'
    or target_row.health_status<>'healthy' or target_row.halted_at is not null
    or nullif(pg_catalog.btrim(target_row.first_name),'') is null
    or policy_row.id is not true
    or not private.inbox_warmup_is_ready(target_row.warmup_started_at,
      target_row.warmup_health_score,policy_row.minimum_warmup_hours,
      policy_row.minimum_health_score,pg_catalog.transaction_timestamp())
))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='approve_scoped_sending_grant';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d
    on d.id=inbox.sending_domain_id where inbox.id=(p_scope->>'sendingInboxId')::uuid
      and d.role_id=c.role_id and d.retired_at is null for no key update of inbox;$old$,'')))/pg_catalog.length($old$select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d
    on d.id=inbox.sending_domain_id where inbox.id=(p_scope->>'sendingInboxId')::uuid
      and d.role_id=c.role_id and d.retired_at is null for no key update of inbox;$old$)<>1 then raise exception 'client_activation_patch_mismatch:approve_scoped_sending_grant'; end if;
 execute pg_catalog.replace(definition,$old$select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d
    on d.id=inbox.sending_domain_id where inbox.id=(p_scope->>'sendingInboxId')::uuid
      and d.role_id=c.role_id and d.retired_at is null for no key update of inbox;$old$,$new$select inbox.* into i from app.sending_inboxes inbox
    where inbox.id=(p_scope->>'sendingInboxId')::uuid
      and private.sending_inbox_is_assigned_to_role(inbox.id,c.role_id) for no key update of inbox;$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='approve_scoped_sending_grant';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$or i.halted_at is not null or not i.warmup_enabled
    or i.warmup_status not in ('warming','ready')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy.minimum_warmup_hours,policy.minimum_health_score,now_value)$old$,'')))/pg_catalog.length($old$or i.halted_at is not null or not i.warmup_enabled
    or i.warmup_status not in ('warming','ready')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy.minimum_warmup_hours,policy.minimum_health_score,now_value)$old$)<>1 then raise exception 'client_activation_patch_mismatch:approve_scoped_sending_grant'; end if;
 execute pg_catalog.replace(definition,$old$or i.halted_at is not null or not i.warmup_enabled
    or i.warmup_status not in ('warming','ready')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy.minimum_warmup_hours,policy.minimum_health_score,now_value)$old$,$new$or (i.origin='client_connected' and not private.sending_inbox_is_usable(i.id,now_value))
    or (i.origin='provisioned' and (i.halted_at is not null or not i.warmup_enabled
    or i.warmup_status not in ('warming','ready')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy.minimum_warmup_hours,policy.minimum_health_score,now_value)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='approve_scoped_sending_grant';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$not between 1 and policy.inbox_daily_send_cap$old$,'')))/pg_catalog.length($old$not between 1 and policy.inbox_daily_send_cap$old$)<>1 then raise exception 'client_activation_patch_mismatch:approve_scoped_sending_grant'; end if;
 execute pg_catalog.replace(definition,$old$not between 1 and policy.inbox_daily_send_cap$old$,$new$not between 1 and (case when i.origin='client_connected' then least(75,policy.inbox_daily_send_cap,i.provider_reported_daily_cap) else policy.inbox_daily_send_cap end)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='approve_scoped_sending_adoption_grant';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d
    on d.id=inbox.sending_domain_id where inbox.id=(p_scope->>'sendingInboxId')::uuid
      and d.role_id=c.role_id and d.retired_at is null for no key update of inbox;$old$,'')))/pg_catalog.length($old$select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d
    on d.id=inbox.sending_domain_id where inbox.id=(p_scope->>'sendingInboxId')::uuid
      and d.role_id=c.role_id and d.retired_at is null for no key update of inbox;$old$)<>1 then raise exception 'client_activation_patch_mismatch:approve_scoped_sending_adoption_grant'; end if;
 execute pg_catalog.replace(definition,$old$select inbox.* into i from app.sending_inboxes inbox join app.sending_domains d
    on d.id=inbox.sending_domain_id where inbox.id=(p_scope->>'sendingInboxId')::uuid
      and d.role_id=c.role_id and d.retired_at is null for no key update of inbox;$old$,$new$select inbox.* into i from app.sending_inboxes inbox
    where inbox.id=(p_scope->>'sendingInboxId')::uuid
      and private.sending_inbox_is_assigned_to_role(inbox.id,c.role_id) for no key update of inbox;$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='approve_scoped_sending_adoption_grant';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$or i.halted_at is not null or not i.warmup_enabled
    or i.warmup_status not in ('warming','ready')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy.minimum_warmup_hours,policy.minimum_health_score,now_value)$old$,'')))/pg_catalog.length($old$or i.halted_at is not null or not i.warmup_enabled
    or i.warmup_status not in ('warming','ready')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy.minimum_warmup_hours,policy.minimum_health_score,now_value)$old$)<>1 then raise exception 'client_activation_patch_mismatch:approve_scoped_sending_adoption_grant'; end if;
 execute pg_catalog.replace(definition,$old$or i.halted_at is not null or not i.warmup_enabled
    or i.warmup_status not in ('warming','ready')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy.minimum_warmup_hours,policy.minimum_health_score,now_value)$old$,$new$or (i.origin='client_connected' and not private.sending_inbox_is_usable(i.id,now_value))
    or (i.origin='provisioned' and (i.halted_at is not null or not i.warmup_enabled
    or i.warmup_status not in ('warming','ready')
    or not private.inbox_warmup_is_ready(i.warmup_started_at,i.warmup_health_score,
      policy.minimum_warmup_hours,policy.minimum_health_score,now_value)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='approve_scoped_sending_adoption_grant';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$not between 1 and policy.inbox_daily_send_cap$old$,'')))/pg_catalog.length($old$not between 1 and policy.inbox_daily_send_cap$old$)<>1 then raise exception 'client_activation_patch_mismatch:approve_scoped_sending_adoption_grant'; end if;
 execute pg_catalog.replace(definition,$old$not between 1 and policy.inbox_daily_send_cap$old$,$new$not between 1 and (case when i.origin='client_connected' then least(75,policy.inbox_daily_send_cap,i.provider_reported_daily_cap) else policy.inbox_daily_send_cap end)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='create_local_outreach_acceptance_run';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$join app.sending_domains domain_row on domain_row.id=inbox.sending_domain_id
$old$,'')))/pg_catalog.length($old$join app.sending_domains domain_row on domain_row.id=inbox.sending_domain_id
$old$)<>2 then raise exception 'client_activation_patch_mismatch:create_local_outreach_acceptance_run'; end if;
 execute pg_catalog.replace(definition,$old$join app.sending_domains domain_row on domain_row.id=inbox.sending_domain_id
$old$,$new$$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='create_local_outreach_acceptance_run';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$inbox.id=$6 and domain_row.role_id=$4 and domain_row.company_id=$3 and domain_row.retired_at is null$old$,'')))/pg_catalog.length($old$inbox.id=$6 and domain_row.role_id=$4 and domain_row.company_id=$3 and domain_row.retired_at is null$old$)<>2 then raise exception 'client_activation_patch_mismatch:create_local_outreach_acceptance_run'; end if;
 execute pg_catalog.replace(definition,$old$inbox.id=$6 and domain_row.role_id=$4 and domain_row.company_id=$3 and domain_row.retired_at is null$old$,$new$inbox.id=$6 and private.sending_inbox_is_assigned_to_role(inbox.id,$4)$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='create_local_outreach_acceptance_run';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$and inbox.warmup_enabled and inbox.warmup_status='ready' and inbox.health_status='healthy'$old$,'')))/pg_catalog.length($old$and inbox.warmup_enabled and inbox.warmup_status='ready' and inbox.health_status='healthy'$old$)<>2 then raise exception 'client_activation_patch_mismatch:create_local_outreach_acceptance_run'; end if;
 execute pg_catalog.replace(definition,$old$and inbox.warmup_enabled and inbox.warmup_status='ready' and inbox.health_status='healthy'$old$,$new$and (inbox.origin='client_connected' or inbox.warmup_enabled) and inbox.warmup_status='ready' and inbox.health_status='healthy'$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='create_local_outreach_acceptance_run';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
          policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value)$old$,'')))/pg_catalog.length($old$private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
          policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value)$old$)<>1 then raise exception 'client_activation_patch_mismatch:create_local_outreach_acceptance_run'; end if;
 execute pg_catalog.replace(definition,$old$private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
          policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value)$old$,$new$((inbox.origin='client_connected' and private.sending_inbox_is_usable(inbox.id,now_value)) or (inbox.origin='provisioned' and private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
          policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='create_local_outreach_acceptance_run';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
        policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value)$old$,'')))/pg_catalog.length($old$private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
        policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value)$old$)<>1 then raise exception 'client_activation_patch_mismatch:create_local_outreach_acceptance_run'; end if;
 execute pg_catalog.replace(definition,$old$private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
        policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value)$old$,$new$((inbox.origin='client_connected' and private.sending_inbox_is_usable(inbox.id,now_value)) or (inbox.origin='provisioned' and private.inbox_warmup_is_ready(inbox.warmup_started_at,inbox.warmup_health_score,
        policy_row.minimum_warmup_hours,policy_row.minimum_health_score,now_value)))$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='amend_current_sending_day_capacity';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$if inbox_row.retired_at is not null or inbox_row.provider_reported_daily_cap is distinct from 150$old$,'')))/pg_catalog.length($old$if inbox_row.retired_at is not null or inbox_row.provider_reported_daily_cap is distinct from 150$old$)<>1 then raise exception 'client_activation_patch_mismatch:amend_current_sending_day_capacity'; end if;
 execute pg_catalog.replace(definition,$old$if inbox_row.retired_at is not null or inbox_row.provider_reported_daily_cap is distinct from 150$old$,$new$if inbox_row.origin<>'provisioned' or inbox_row.retired_at is not null or inbox_row.provider_reported_daily_cap is distinct from 150$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='launch_campaign';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row$old$,'')))/pg_catalog.length($old$  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row$old$)<>1 then raise exception 'client_activation_patch_mismatch:launch_campaign'; end if;
 execute pg_catalog.replace(definition,$old$  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row$old$,$new$  perform 1 from app.provider_connections where provider='instantly' and scope_type='global' order by id for no key update;
  perform 1 from app.companies where id=(select company_id from app.campaigns where id=p_campaign_id) for no key update;
  perform 1 from app.roles where id=(select role_id from app.campaigns where id=p_campaign_id) for no key update;
  select campaign_row.* into campaign_record
  from app.campaigns as campaign_row$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='retry_unattempted_sending_launch';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$  -- Match the ordered control claim: campaign, provider campaign, then intent.$old$,'')))/pg_catalog.length($old$  -- Match the ordered control claim: campaign, provider campaign, then intent.$old$)<>1 then raise exception 'client_activation_patch_mismatch:retry_unattempted_sending_launch'; end if;
 execute pg_catalog.replace(definition,$old$  -- Match the ordered control claim: campaign, provider campaign, then intent.$old$,$new$  perform 1 from app.provider_connections where id=(select p.provider_connection_id from app.provider_campaigns p
    join app.provider_campaign_transitions t on t.provider_campaign_id=p.id where t.id=p_transition_id) for no key update;
  perform 1 from app.companies where id=(select company_id from app.provider_campaign_transitions where id=p_transition_id) for no key update;
  perform 1 from app.roles where id=(select role_id from app.provider_campaign_transitions where id=p_transition_id) for no key update;$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='queue_ready_provider_campaign_joins';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$limit p_limit for update of i skip locked$old$,'')))/pg_catalog.length($old$limit p_limit for update of i skip locked$old$)<>1 then raise exception 'client_activation_patch_mismatch:queue_ready_provider_campaign_joins'; end if;
 execute pg_catalog.replace(definition,$old$limit p_limit for update of i skip locked$old$,$new$limit p_limit$new$);
end
$patch$;

do $patch$
declare definition text; signature regprocedure;
begin
 select p.oid::regprocedure into strict signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='queue_ready_provider_campaign_joins';
 definition:=pg_catalog.pg_get_functiondef(signature);
 if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,$old$    version_id := candidate.launched_version_id;$old$,'')))/pg_catalog.length($old$    version_id := candidate.launched_version_id;$old$)<>1 then raise exception 'client_activation_patch_mismatch:queue_ready_provider_campaign_joins'; end if;
 execute pg_catalog.replace(definition,$old$    version_id := candidate.launched_version_id;$old$,$new$    perform 1 from app.provider_connections where id=candidate.provider_connection_id for no key update skip locked;
    if not found then continue; end if;
    perform 1 from app.companies where id=candidate.company_id and status='active' for no key update skip locked;
    if not found then continue; end if;
    perform 1 from app.roles where id=candidate.role_id and status<>'archived' for no key update skip locked;
    if not found then continue; end if;
    select launched_version_id into version_id from app.campaigns where id=candidate.campaign_id and status='launched' for update skip locked;
    if not found then continue; end if;
    perform 1 from app.sending_inboxes where id=candidate.inbox_id for update skip locked;
    if not found then continue; end if;
    if not private.sending_inbox_is_assigned_to_role(candidate.inbox_id,candidate.role_id)
      or not private.sending_inbox_is_usable(candidate.inbox_id,pg_catalog.clock_timestamp())
      or exists(select 1 from app.scoped_sending_grants where campaign_id=candidate.campaign_id) then continue; end if;$new$);
end
$patch$;

CREATE OR REPLACE FUNCTION private.list_client_mailboxes_needing_initial_sync(p_limit integer)
 RETURNS TABLE(sending_inbox_id uuid, sending_domain_id uuid, email text, first_name text, last_name text, title text, warmup_status text, has_sent boolean, provider_mapping_id uuid, last_health_sync_at timestamp with time zone, identity_revision bigint, origin text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_limit is null or p_limit < 1 or p_limit > 10 then
    raise exception using errcode = '22023',
      message = 'Provider sync batch size must be between 1 and 10.';
  end if;

  return query
  select
    inbox_row.id,
    inbox_row.sending_domain_id,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.title,
    inbox_row.warmup_status::text,
    exists (
      select 1
      from app.messages as message_row
      where message_row.sender_sending_inbox_id = inbox_row.id
    ),
    inbox_row.provider_mapping_id,
    inbox_row.last_health_sync_at, inbox_row.identity_revision, inbox_row.origin
  from app.sending_inboxes as inbox_row
  left join app.sending_domains as domain_row
    on domain_row.id = inbox_row.sending_domain_id
  where inbox_row.retired_at is null and inbox_row.origin='client_connected'
    and inbox_row.client_connection_status='connected' and inbox_row.last_health_sync_at is null
    and (inbox_row.origin='client_connected' or (domain_row.retired_at is null
    and domain_row.status in (
      'requested'::app.domain_status,
      'provisioning'::app.domain_status,
      'warming'::app.domain_status,
      'ready'::app.domain_status
    )))
  order by inbox_row.last_health_sync_at asc nulls first, inbox_row.id
  limit p_limit;
end
$function$;
comment on function private.list_client_mailboxes_needing_initial_sync(integer) is 'Bounded worker initial observation for newly connected client mailboxes; regular sync handles subsequent observation and recovery.';
revoke all on function private.list_client_mailboxes_needing_initial_sync(integer)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.list_client_mailboxes_needing_initial_sync(integer) to provena_worker;

CREATE OR REPLACE FUNCTION private.load_role_sending_inboxes_for_activation(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid)
 RETURNS TABLE(inbox_id uuid, inbox_local_part text, inbox_email text, inbox_first_name text, inbox_last_name text, inbox_title text, inbox_warmup_status app.inbox_warmup_status, inbox_warmup_enabled boolean, inbox_warmup_started_at timestamp with time zone, inbox_warmup_health_score smallint, inbox_warmup_sent_count integer, inbox_warmup_inbox_count integer, inbox_slow_ramp_enabled boolean, inbox_provider_reported_daily_cap smallint, inbox_safe_to_send_at timestamp with time zone, inbox_health_status text, inbox_last_health_sync_at timestamp with time zone, inbox_has_sent boolean, inbox_retired_at timestamp with time zone, inbox_identity_status text, inbox_origin text, inbox_halted_at timestamp with time zone, inbox_client_connection_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    inbox_row.id,
    inbox_row.local_part,
    inbox_row.email::text,
    inbox_row.first_name,
    inbox_row.last_name,
    inbox_row.title,
    inbox_row.warmup_status,
    inbox_row.warmup_enabled,
    inbox_row.warmup_started_at,
    inbox_row.warmup_health_score,
    inbox_row.warmup_sent_count,
    inbox_row.warmup_inbox_count,
    inbox_row.slow_ramp_enabled,
    inbox_row.provider_reported_daily_cap,
    inbox_row.safe_to_send_at,
    inbox_row.health_status,
    inbox_row.last_health_sync_at,
    exists (
      select 1
      from app.messages as message_row
      where message_row.sender_sending_inbox_id = inbox_row.id
    ),
    inbox_row.retired_at, private.sending_mailbox_identity_status(inbox_row.id), inbox_row.origin, inbox_row.halted_at, inbox_row.client_connection_status
  from app.sending_inboxes as inbox_row
  join app.roles role_row on role_row.id=p_role_id and role_row.company_id=inbox_row.company_id
  where role_row.status<>'archived' and (
    exists(select 1 from app.sending_domains d where d.id=inbox_row.sending_domain_id and d.role_id=p_role_id and d.retired_at is null)
    or exists(select 1 from app.client_mailbox_assignments a where a.sending_inbox_id=inbox_row.id
      and a.role_id=p_role_id and a.company_id=role_row.company_id and a.ended_at is null))
    and exists (
      select 1
      from app.members as actor_member
      where actor_member.id = p_actor_member_id
        and actor_member.auth_user_id = p_actor_auth_user_id
        and actor_member.status = 'active'::app.member_status
    )
  order by inbox_row.local_part collate pg_catalog."C", inbox_row.id
$function$;
comment on function private.load_role_sending_inboxes_for_activation(uuid,uuid,uuid) is 'Active Member role mailbox projection including connected-account lifecycle, preserving the older reader for rolling runtimes.';
revoke all on function private.sending_inbox_current_role(uuid),private.load_role_sending_inboxes_for_activation(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;
grant execute on function private.load_role_sending_inboxes_for_activation(uuid,uuid,uuid) to provena_web;

revoke all on function private.sending_inbox_is_assigned_to_role(uuid,uuid),private.sending_inbox_is_usable(uuid,timestamptz)
 from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;

do $verify$
begin
 if pg_catalog.to_regprocedure('private.sending_inbox_is_usable(uuid,timestamp with time zone)') is null
   or pg_catalog.to_regprocedure('private.load_role_sending_inboxes_for_activation(uuid,uuid,uuid)') is null
   or not exists(select 1 from pg_catalog.pg_attribute where attrelid='app.sending_inboxes'::regclass
     and attname='client_connection_status' and not attisdropped) then
   raise exception 'client_mailbox_activation_dependencies_missing';
 end if;
end
$verify$;

revoke execute on function private.approve_scoped_sending_grant(jsonb,uuid,uuid,uuid,uuid),
  private.amend_current_sending_day_capacity(uuid,uuid,uuid,date,bigint,uuid,uuid)
  from provena_migrator;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20261115004836','20261115004836',null);
reset search_path;
reset role;
commit;
