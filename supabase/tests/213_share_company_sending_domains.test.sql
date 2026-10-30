begin;
select plan(35);
grant provena_web, provena_worker to postgres with inherit false, set true;

select ok(exists(select 1 from app.schema_revisions where revision = '20261016054857' and minimum_runtime_revision = '20261014222656'), 'company domains record an additive revision');
select has_table('app', 'company_sending_domains', 'company domains have one canonical table');
select ok((select relrowsecurity from pg_catalog.pg_class where oid = 'app.company_sending_domains'::regclass), 'company domains enforce RLS');
select ok(pg_catalog.has_table_privilege('provena_backup', 'app.company_sending_domains', 'SELECT'), 'backup can export company domains');
select ok(not pg_catalog.has_table_privilege('provena_web', 'app.company_sending_domains', 'SELECT'), 'web has no direct domain access');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.load_reusable_company_sending_domains(uuid,uuid,uuid)', 'EXECUTE') and not pg_catalog.has_function_privilege('provena_worker', 'private.load_reusable_company_sending_domains(uuid,uuid,uuid)', 'EXECUTE'), 'only the web runtime can list company domains');
select ok(pg_catalog.has_function_privilege('provena_web', 'private.reuse_company_sending_domain(uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid)', 'EXECUTE'), 'web can request domain reuse');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','authenticator','supabase_auth_admin','provena_worker','provena_backup','provena_release_operator']) r where pg_catalog.has_function_privilege(r, 'private.reuse_company_sending_domain(uuid,uuid,uuid,uuid,bigint,jsonb,uuid,uuid)', 'EXECUTE')), 'other runtimes cannot request domain reuse');

insert into auth.users(id) values('00000000-0000-4000-8000-000000018901');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name)
values('00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018901','company-domain@example.test','Company Domain Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values('00000000-0000-4000-8000-000000018903','Shared Domain Company','shared-domain-company','America/New_York','00000000-0000-4000-8000-000000018902'),
('00000000-0000-4000-8000-000000018904','Other Domain Company','other-domain-company','America/New_York','00000000-0000-4000-8000-000000018902');
update app.companies set primary_domain = slug::text || '.example.test' where primary_domain is null;

insert into app.roles(id,company_id,title,status,time_zone,hiring_manager_name,hiring_manager_email,created_by_member_id)
select ('00000000-0000-4000-8000-0000000189' || n::text)::uuid,
  case when n=14 then '00000000-0000-4000-8000-000000018904'::uuid else '00000000-0000-4000-8000-000000018903'::uuid end,
  'Shared domain role '||n, 'active','America/New_York','Synthetic Manager','manager@example.test','00000000-0000-4000-8000-000000018902'
from generate_series(11,14) n;
reset role;
create temp table company_domain_fixture(label text primary key,id uuid);
grant select,insert on company_domain_fixture to provena_web,provena_worker,provena_migrator;

set local role provena_web;
insert into company_domain_fixture
select 'domain',sending_domain_id from private.setup_role_sending(
  '00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018901',
  '00000000-0000-4000-8000-000000018911','shared.example.test',
  '[{"localPart":"alex","firstName":"Alex","lastName":"Example","title":"Founder"}]',
  'shared-domain-original','00000000-0000-4000-8000-000000018950');
select is((select domains_json from private.load_reusable_company_sending_domains('00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018901','00000000-0000-4000-8000-000000018912')), '[]'::jsonb, 'a requested but unconfirmed domain is not reusable');
set local role provena_worker;
select private.record_provider_connection_probe('instantly','connected',null);
select private.record_sending_domain_ordered((select id from company_domain_fixture where label='domain'),'shared.example.test');
set local role provena_migrator;
update app.sending_inboxes set warmup_status='ready',warmup_started_at=transaction_timestamp()-interval '30 days',warmup_health_score=100 where sending_domain_id=(select id from company_domain_fixture where label='domain');
select is((select count(*)::integer from app.company_sending_domains where domain_name='shared.example.test'),1,'new orders create a single company domain identity');
insert into company_domain_fixture select 'original-inbox',id from app.sending_inboxes where sending_domain_id=(select id from company_domain_fixture where label='domain');

reset role;
create function pg_temp.reuse_company_domain_test(target integer, expected bigint, boxes jsonb, request_id uuid)
returns table(outcome text,sending_domain_id uuid,outbox_event_ids uuid[])
language sql as $function$
  select * from private.reuse_company_sending_domain(
    '00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018901',
    ('00000000-0000-4000-8000-0000000189'||target::text)::uuid,
    (select id from company_domain_fixture where label='domain'),expected,boxes,request_id,
    '00000000-0000-4000-8000-000000018950');
$function$;

set local role provena_web;
select is((select outcome from private.reuse_company_sending_domain('00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018999','00000000-0000-4000-8000-000000018912',(select id from company_domain_fixture where label='domain'),0,'[]','00000000-0000-4000-8000-000000018951','00000000-0000-4000-8000-000000018950')), 'actor_forbidden','reuse checks the active actor pair before inputs');
select is((select outcome from pg_temp.reuse_company_domain_test(12,0,'[1]','00000000-0000-4000-8000-000000018951')), 'invalid_request','scalar mailbox entries return a closed refusal');
select is((select outcome from pg_temp.reuse_company_domain_test(99,0,'[{"localPart":"jamie","firstName":"Jamie","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018951')), 'role_not_found','a missing role cannot reuse a domain');
set local role provena_migrator;
update app.roles set status='archived',archived_at=transaction_timestamp() where id='00000000-0000-4000-8000-000000018913';
set local role provena_web;
select is((select outcome from pg_temp.reuse_company_domain_test(13,0,'[{"localPart":"jamie","firstName":"Jamie","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018951')), 'role_not_found','an archived role cannot reuse a domain');
set local role provena_migrator;
update app.roles set status='active',archived_at=null where id='00000000-0000-4000-8000-000000018913';
set local role provena_web;
select is((select pg_catalog.jsonb_array_length(domains_json) from private.load_reusable_company_sending_domains('00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018901','00000000-0000-4000-8000-000000018912')),1,'the second role sees its company domain');
select is((select domains_json from private.load_reusable_company_sending_domains('00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018901','00000000-0000-4000-8000-000000018914')), '[]'::jsonb,'another company cannot list this domain');
select is((select outcome from private.load_reusable_company_sending_domains('00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018999','00000000-0000-4000-8000-000000018912')), 'actor_forbidden','listing checks the active actor pair');
select is((select outcome from pg_temp.reuse_company_domain_test(14,0,'[{"localPart":"jamie","firstName":"Jamie","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018951')), 'domain_not_available','another company cannot attach the domain');
select is((select outcome from pg_temp.reuse_company_domain_test(12,1,'[{"localPart":"jamie","firstName":"Jamie","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018951')), 'conflict','a stale role revision cannot order inboxes');
select is((select outcome from pg_temp.reuse_company_domain_test(12,0,'[{"localPart":"alex","firstName":"Alex","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018951')), 'local_part_taken','an inbox already owned by another role cannot be shared');
select is((select outcome from pg_temp.reuse_company_domain_test(12,0,'[{"localPart":"jamie","firstName":"Jamie","lastName":"Example","title":"Founder"},{"localPart":"jamie","firstName":"Other","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018951')), 'invalid_request','duplicate inboxes in one order are refused');
insert into company_domain_fixture
select 'second-setup',sending_domain_id from pg_temp.reuse_company_domain_test(12,0,'[{"localPart":"jamie","firstName":"Jamie","lastName":"Example","title":"Founder"},{"localPart":"casey","firstName":"Casey","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018951');
select is((select outcome from pg_temp.reuse_company_domain_test(12,0,'[{"localPart":"jamie","firstName":"Jamie","lastName":"Example","title":"Founder"},{"localPart":"casey","firstName":"Casey","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018951')), 'already_set_up','an exact retry replays the committed order');
select is((select outcome from pg_temp.reuse_company_domain_test(12,0,'[{"localPart":"different","firstName":"Jamie","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018951')), 'conflict','an idempotency key cannot order different inboxes');
select is((select outcome from pg_temp.reuse_company_domain_test(12,1,'[{"localPart":"different","firstName":"Jamie","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018952')), 'role_already_set_up','a role cannot attach a second live setup');
select is((select outcome from private.add_role_sending_mailbox('00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018901','00000000-0000-4000-8000-000000018911','jamie','Jamie','Example','Founder','shared-domain-add-taken','00000000-0000-4000-8000-000000018950')), 'local_part_taken','later add-mailbox orders check addresses across all roles on the domain');
set local role provena_migrator;
select is((select count(*)::integer from app.company_sending_domains where domain_name='shared.example.test'),1,'reuse does not create another company domain');
select is((select count(*)::integer from app.sending_domains where domain_name='shared.example.test'),2,'each role has an independent sending setup');
select is((select count(*)::integer from app.sending_inboxes where sending_domain_id=(select id from company_domain_fixture where label='second-setup') and warmup_status='not_started' and warmup_started_at is null),2,'new role inboxes do not inherit existing warm-up');
select is((select count(*)::integer from app.sending_inboxes where sending_domain_id=(select id from company_domain_fixture where label='domain')),1,'the original role keeps its own mailbox');
select ok((select warmup_status='ready' and warmup_health_score=100 and warmup_started_at=transaction_timestamp()-interval '30 days' from app.sending_inboxes where id=(select id from company_domain_fixture where label='original-inbox')), 'the original inbox keeps its warm-up history and health');
select is((select count(*)::integer from app.outbox_events where payload_json->>'roleId'='00000000-0000-4000-8000-000000018912' and event_type='provena/role-sending.mailbox.requested.v1'),2,'reuse queues exactly one extra-account order per new inbox');
select is((select count(*)::integer from app.outbox_events where payload_json->>'roleId'='00000000-0000-4000-8000-000000018912' and event_type='provena/role-sending.setup.requested.v1'),0,'reuse never queues a new domain purchase');

set local role provena_web;
select * from private.retire_role_sending('00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018901','00000000-0000-4000-8000-000000018911','00000000-0000-4000-8000-000000018950');
select is((select pg_catalog.jsonb_array_length(domains_json) from private.load_reusable_company_sending_domains('00000000-0000-4000-8000-000000018902','00000000-0000-4000-8000-000000018901','00000000-0000-4000-8000-000000018913')),1,'retiring the original setup does not discard the company domain');
select is((select outcome from pg_temp.reuse_company_domain_test(13,0,'[{"localPart":"alex","firstName":"Alex","lastName":"Example","title":"Founder"}]','00000000-0000-4000-8000-000000018953')), 'local_part_taken','retired mailbox addresses remain exclusive');
set local role provena_migrator;
select is((select count(*)::integer from app.sending_inboxes where sending_domain_id=(select id from company_domain_fixture where label='second-setup') and retired_at is null),2,'retiring one role leaves the other role inboxes intact');

select * from finish();
rollback;
