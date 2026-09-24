begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Binding the authenticated account identity does not resolve or authorize any
-- historical provider effect. Preserve unrelated liabilities verbatim. A
-- processing effect is unrelated only when its canonical effect key identifies
-- exactly one durable provider campaign; unknown ownership still refuses.
create function private.scoped_sending_workspace_has_unresolved_work(p_provider_campaign_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $function$
declare effect app.idempotency_records%rowtype;owners uuid[];
begin
 if p_provider_campaign_id is null or not exists(select 1 from app.provider_campaigns where id=p_provider_campaign_id) then return true;end if;
 if exists(select 1 from app.provider_campaign_control_requests q
   where q.provider_campaign_id=p_provider_campaign_id and q.state not in ('settled','abandoned')) then return true;end if;
 for effect in select * from app.idempotency_records where scope='provider_effect:instantly' and status='processing' loop
  select array_agg(distinct owner.provider_campaign_id) into owners from (
   select t.provider_campaign_id from app.provider_campaign_transitions t
    join app.provider_campaigns p on p.id=t.provider_campaign_id
    where effect.idempotency_key in (
     'v1|instantly_campaign_create|'||t.id::text,
     'v1|instantly_campaign_update|'||t.id::text,
     'v1|instantly_campaign_activate|'||t.id::text,
     'v1|instantly_campaign_pause|'||t.id::text)
   union all
   select b.provider_campaign_id from app.send_release_batches b
    join app.provider_campaigns p on p.id=b.provider_campaign_id
    where effect.idempotency_key='v1|instantly_leads_add|'||b.id::text
   union all
   select t.provider_campaign_id from app.enrollment_control_transitions t
    join app.provider_campaigns p on p.id=t.provider_campaign_id
    where effect.idempotency_key in ('v1|instantly_lead_resume|'||t.id::text,'v1|instantly_lead_stop|'||t.id::text)
  ) owner;
  if coalesce(cardinality(owners),0)<>1 or p_provider_campaign_id=any(owners) then return true;end if;
 end loop;
 return false;
end
$function$;
revoke all on function private.scoped_sending_workspace_has_unresolved_work(uuid)
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup,provena_release_operator;

-- Only these two first-time workspace guards change. Existing account-wide
-- authority/evidence refusals and the post-read adoption snapshot stay intact.
-- The migration role needs EXECUTE while replacing this owner-defined function;
-- restore the operator-only ACL before the transaction becomes visible.
grant execute on function private.bind_scoped_sending_adoption_workspace(jsonb,uuid,uuid,uuid,uuid,text) to provena_migrator;
do $guards$
declare definition text;needle text;
begin
 definition:=pg_get_functiondef('private.scoped_sending_adoption_needs_workspace(jsonb,uuid,uuid)'::regprocedure);
 needle:=$old$not exists(select 1 from app.idempotency_records e where e.scope='provider_effect:instantly' and e.status='processing')$old$;
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Workspace preflight effect guard changed.';end if;
 execute replace(definition,needle,'not private.scoped_sending_workspace_has_unresolved_work(p.id)');
 definition:=pg_get_functiondef('private.bind_scoped_sending_adoption_workspace(jsonb,uuid,uuid,uuid,uuid,text)'::regprocedure);
 needle:=$old$exists(select 1 from app.idempotency_records where scope='provider_effect:instantly' and status='processing')$old$;
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'Workspace binding effect guard changed.';end if;
 execute replace(definition,needle,$new$private.scoped_sending_workspace_has_unresolved_work((select p.id from app.provider_campaigns p
    where p.campaign_id=c.id and p.sending_inbox_id=i.id and p.provider_connection_id=connection.id and p.retired_at is null))$new$);
end
$guards$;
revoke execute on function private.bind_scoped_sending_adoption_workspace(jsonb,uuid,uuid,uuid,uuid,text) from provena_migrator;

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
 values('20260921020000','20260920150000',null);
reset role;
commit;
