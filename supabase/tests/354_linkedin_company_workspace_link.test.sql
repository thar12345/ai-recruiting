begin;
select no_plan();
select ok(exists(select 1 from app.schema_revisions where revision='20261126221700' and minimum_runtime_revision='20261126221500' and release_sha is null),
  'company workspace link revision keeps the runtime floor');
select ok(pg_catalog.has_function_privilege('provena_release_operator','private.link_linkedin_company_workspace(uuid,text,uuid,uuid)','EXECUTE'),
  'the release operator can link a Company to the HeyReach workspace');
select ok(not pg_catalog.has_function_privilege(role_name,'private.link_linkedin_company_workspace(uuid,text,uuid,uuid)','EXECUTE'),role_name||' cannot link a workspace')
from pg_catalog.unnest(array['provena_web','provena_worker','provena_backup','authenticated','anon','service_role']) role_name;

grant provena_web,provena_release_operator to postgres with inherit false,set true;
create function pg_temp.lid(n integer) returns uuid language sql immutable as $function$
select ('35400000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$function$;
-- provena_release_operator cannot reach the pgTAP schema, so only the door
-- call switches role.
create function pg_temp.link(p_company integer,p_workspace text,p_actor integer) returns jsonb language plpgsql as $f$
declare result_value jsonb;
begin
  execute 'set local role provena_release_operator';
  execute 'select private.link_linkedin_company_workspace($1,$2,$3,$4)' into result_value
    using pg_temp.lid(p_company),p_workspace,pg_temp.lid(p_actor),pg_temp.lid(900);
  execute 'reset role';
  return result_value;
end
$f$;
grant execute on function pg_temp.lid(integer) to provena_release_operator,provena_web;

insert into auth.users(id) values(pg_temp.lid(1)),(pg_temp.lid(2));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values(pg_temp.lid(11),pg_temp.lid(1),'linkedin354@example.test','Operator Example');
insert into app.members(id,auth_user_id,email,display_name,status,revoked_at) values(pg_temp.lid(12),pg_temp.lid(2),'linkedin354-off@example.test','Former Member','revoked',now());
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
(pg_temp.lid(21),'Company A','linkedin354-a','UTC',pg_temp.lid(11)),(pg_temp.lid(22),'Company B','linkedin354-b','UTC',pg_temp.lid(11)),
(pg_temp.lid(23),'Company C','linkedin354-c','UTC',pg_temp.lid(11));
update app.companies set status='archived',archived_at=now() where id=pg_temp.lid(23);
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values(pg_temp.lid(31),pg_temp.lid(21),'Engineer','active','UTC',pg_temp.lid(11));
reset role;

create function pg_temp.invite() returns jsonb language plpgsql as $f$
declare result_value jsonb;
begin
  execute 'set local role provena_web';
  select private.command_client_linkedin_invitation(pg_temp.lid(11),pg_temp.lid(1),pg_catalog.jsonb_build_object('action','invite','companyId',pg_temp.lid(21),
    'roleId',pg_temp.lid(31),'invitationId',null,'expectedLockVersion',0,'expectedProfileUrl','https://www.linkedin.com/in/synthetic354/','senderTitle','',
    'proxyCountryCode','CA','tokenHash',pg_catalog.repeat('b',64),'idempotencyKey','invite354','correlationId',pg_temp.lid(901))) into result_value;
  execute 'reset role';
  return result_value;
end
$f$;

select is(pg_temp.invite()->>'outcome','workspace_unavailable','an unlinked Company cannot invite a hiring manager');

select is(pg_temp.link(21,'0123',11)->>'outcome','invalid_input','a workspace id with a leading zero is refused');
select is(pg_temp.link(21,'',11)->>'outcome','invalid_input','an empty workspace id is refused');
select is(pg_temp.link(21,'12345678901234567890',11)->>'outcome','invalid_input','a workspace id longer than 19 digits is refused');
select is(pg_temp.link(23,'354',11)->>'outcome','refused','an archived Company is refused');
select is(pg_temp.link(29,'354',11)->>'outcome','refused','an unknown Company is refused');
select is(pg_temp.link(21,'354',12)->>'outcome','refused','an inactive Member cannot link');
select is(pg_temp.link(21,'354',19)->>'outcome','refused','an unknown Member cannot link');
select is((select pg_catalog.count(*)::integer from app.linkedin_company_workspaces where company_id in (pg_temp.lid(21),pg_temp.lid(23))),0,'refusals write no link');

create temporary table results(name text primary key,result jsonb);
insert into results values('first',pg_temp.link(21,'354',11));
select is((select result->>'outcome' from results where name='first'),'linked','the first link succeeds');
select ok(exists(select 1 from app.linkedin_company_workspaces workspace join app.provider_connections connection on connection.id=workspace.provider_connection_id
    where workspace.company_id=pg_temp.lid(21) and workspace.provider_workspace_id='354' and workspace.status='ready'
      and connection.id=((select result from results where name='first')->>'providerConnectionId')::uuid
      and connection.provider='heyreach' and connection.scope_type='company' and connection.scope_key=pg_temp.lid(21)::text
      and connection.company_id=pg_temp.lid(21) and connection.status='connected' and connection.created_by_member_id=pg_temp.lid(11)),
  'the link is a ready workspace on a connected Company-scoped HeyReach connection');
select ok(exists(select 1 from app.audit_events where action='linkedin.company_workspace_linked' and resource_id=pg_temp.lid(21) and correlation_id=pg_temp.lid(900)
    and after_json=pg_catalog.jsonb_build_object('providerConnectionId',(select result->>'providerConnectionId' from results where name='first'),'linkedByMemberId',pg_temp.lid(11)::text)),
  'the link is audited without the workspace id');

select is(pg_temp.link(21,'354',11),pg_catalog.jsonb_build_object('outcome','unchanged','providerConnectionId',(select result->>'providerConnectionId' from results where name='first')),
  'linking again to the same workspace is unchanged');
select is(pg_temp.link(21,'355',11),pg_catalog.jsonb_build_object('outcome','conflict','providerConnectionId',(select result->>'providerConnectionId' from results where name='first')),
  'a different workspace for a linked Company is a conflict');
select is((select provider_workspace_id from app.linkedin_company_workspaces where company_id=pg_temp.lid(21)),'354','a conflict never replaces the link');
select is((select pg_catalog.count(*)::integer from app.provider_connections where company_id=pg_temp.lid(21)),1,'replays create no second connection');

select is(pg_temp.link(22,'354',11)->>'outcome','linked','a second Company can link to the same HeyReach workspace');
select isnt((select provider_connection_id from app.linkedin_company_workspaces where company_id=pg_temp.lid(22)),
  (select provider_connection_id from app.linkedin_company_workspaces where company_id=pg_temp.lid(21)),'each Company gets its own connection');

set local role provena_migrator;
update app.provider_connections set status='revoked',revoked_at=now() where company_id=pg_temp.lid(22);
reset role;
select is(pg_temp.link(22,'354',11)->>'outcome','conflict','a link whose connection is revoked is a conflict, not silently unchanged');

select is(pg_temp.invite()->>'outcome','accepted','a linked Company can invite a hiring manager');

select * from finish();
rollback;
