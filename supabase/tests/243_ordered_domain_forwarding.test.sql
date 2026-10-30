begin;
select plan(44);
grant provena_web, provena_worker to postgres with inherit false, set true;

select ok(exists(select 1 from app.schema_revisions where revision='20261030175501' and minimum_runtime_revision='20261030175501'), 'forwarding closes older worker runtimes before new purchases');
select has_column('app','company_sending_domains','forwarding_domain','physical company domains keep the forwarding snapshot');
select ok(pg_catalog.has_function_privilege('provena_web','private.setup_role_sending(uuid,uuid,uuid,extensions.citext,text,jsonb,text,uuid)','EXECUTE'), 'web can submit explicit forwarding');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','authenticator','supabase_auth_admin','provena_worker','provena_backup','provena_release_operator']) r where pg_catalog.has_function_privilege(r,'private.setup_role_sending(uuid,uuid,uuid,extensions.citext,text,jsonb,text,uuid)','EXECUTE')), 'other runtimes cannot order domains');
select ok(pg_catalog.has_function_privilege('provena_worker','private.load_role_sending_intent_with_forwarding(uuid)','EXECUTE') and not pg_catalog.has_function_privilege('provena_web','private.load_role_sending_intent_with_forwarding(uuid)','EXECUTE'), 'forwarding provisioning intent remains worker only');
select ok(pg_catalog.has_function_privilege('provena_web','private.load_role_outreach_summary_with_forwarding(uuid,uuid,uuid)','EXECUTE') and not pg_catalog.has_function_privilege('provena_worker','private.load_role_outreach_summary_with_forwarding(uuid,uuid,uuid)','EXECUTE'), 'forwarding display remains a Member read');
select ok(not pg_catalog.has_table_privilege('provena_web','app.company_sending_domains','SELECT') and not pg_catalog.has_table_privilege('provena_worker','app.company_sending_domains','UPDATE'), 'runtimes cannot bypass domain doors');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','authenticator','supabase_auth_admin','provena_web','provena_worker','provena_backup','provena_release_operator']) r where pg_catalog.has_function_privilege(r,'private.sending_forwarding_hostname(text)','EXECUTE') or pg_catalog.has_function_privilege(r,'private.is_valid_sending_forwarding_domain(text)','EXECUTE')), 'forwarding parsing helpers remain private');

insert into auth.users(id) values('00000000-0000-4000-8000-000000023601');
set local role provena_migrator;
select ok(private.is_valid_sending_forwarding_domain('other.example.test'), 'bare website domains remain valid');
select ok(private.is_valid_sending_forwarding_domain('http://other.example.test:8080/Careers?Team=Sales#Openings'), 'HTTP URLs preserve page, query, fragment and port');
select ok(not exists(select 1 from (values
  ('https://company.example.test/Careers<'),
  ('https://company.example.test/Careers>'),
  ('https://company.example.test/Careers"'),
  ('https://company.example.test/Careers`'),
  ('https://company.example.test/Careers{'),
  ('https://company.example.test/Careers}'),
  ('https://company.example.test/Careers^'),
  ('https://company.example.test/?Team=''Sales'),
  ('https://company.example.test/?Team=Sales?Title=''Manager'),
  ('https://company.example.test/#Openings`')
) destinations(value) where private.is_valid_sending_forwarding_domain(value)), 'URL components must already use canonical percent encoding');
select ok(private.is_valid_sending_forwarding_domain('https://company.example.test/Careers%3C%3E%22%60%7B%7D%5E''?Team=%27Sales`{}^#Openings%60{}^'''), 'serialized URLs retain characters allowed in each component');
select ok(not private.is_valid_sending_forwarding_domain('https://company.example.test/' || pg_catalog.repeat('x',2048)), 'serialized destinations are bounded');
insert into app.members(id,auth_user_id,email,display_name)
values('00000000-0000-4000-8000-000000023602','00000000-0000-4000-8000-000000023601','forwarding@example.test','Forwarding Member');
insert into app.companies(id,name,slug,time_zone,created_by_member_id,primary_domain)
values('00000000-0000-4000-8000-000000023603','Forwarding Company','forwarding-company','America/New_York','00000000-0000-4000-8000-000000023602','company.example.test');
insert into app.roles(id,company_id,title,status,time_zone,hiring_manager_name,hiring_manager_email,created_by_member_id)
select ('00000000-0000-4000-8000-0000000236'||n::text)::uuid,'00000000-0000-4000-8000-000000023603',
  'Forwarding role '||n,'active','America/New_York','Synthetic Manager','manager@example.test','00000000-0000-4000-8000-000000023602'
from generate_series(11,14) n;
reset role;
create temp table forwarding_result(outcome text,id uuid);
grant select,insert on forwarding_result to provena_web,provena_worker,provena_migrator;
create function pg_temp.order_forwarding(target text, role_number integer default 11, request_key text default 'forwarding-order')
returns table(outcome text,sending_domain_id uuid,campaign_id uuid,outbox_event_id uuid)
language sql as $function$
  select * from private.setup_role_sending('00000000-0000-4000-8000-000000023602','00000000-0000-4000-8000-000000023601',
    ('00000000-0000-4000-8000-0000000236'||role_number::text)::uuid,('sending-'||role_number||'.example.test')::extensions.citext,target,
    '[{"localPart":"alex","firstName":"Alex","lastName":"Example","title":"Founder"}]',request_key,'00000000-0000-4000-8000-000000023650');
$function$;
set local role provena_web;
select is((select outcome from private.setup_role_sending('00000000-0000-4000-8000-000000023602','00000000-0000-4000-8000-000000023699','00000000-0000-4000-8000-000000023611','sending-11.example.test','https://jobs.example.test:8443/Careers?Team=Sales#Openings','[]','forbidden','00000000-0000-4000-8000-000000023650')),'actor_forbidden','actor pair is checked before destination');
select is((select outcome from pg_temp.order_forwarding(null)),'invalid_request','a new purchase needs a destination');
select is((select outcome from pg_temp.order_forwarding('ftp://company.example.test/careers')),'invalid_request','non-web URL schemes are refused');
select is((select outcome from pg_temp.order_forwarding('127.0.0.1')),'invalid_request','IP forwarding is refused');
select is((select outcome from pg_temp.order_forwarding('sending-11.example.test')),'invalid_request','self forwarding is refused');
select is((select outcome from pg_temp.order_forwarding('https://sending-11.example.test/Careers?Team=Sales#Openings')),'invalid_request','a URL path cannot bypass self forwarding');
select is((select outcome from pg_temp.order_forwarding('https://person:password@company.example.test/careers')),'invalid_request','URL credentials are refused');
select is((select outcome from pg_temp.order_forwarding('https://company.example.test:65536/careers')),'invalid_request','an invalid destination port is refused');
select is((select outcome from pg_temp.order_forwarding('https://localhost/careers')),'invalid_request','a localhost URL is refused');
select is((select outcome from pg_temp.order_forwarding('https://company.example.test/Careers<')),'invalid_request','a noncanonical URL cannot create an immutable destination');

insert into forwarding_result select outcome,sending_domain_id from pg_temp.order_forwarding('https://jobs.example.test:8443/Careers?Team=Sales#Openings');
select is((select outcome from forwarding_result),'set_up','valid explicit destination orders the domain');
select is((select outcome from pg_temp.order_forwarding('https://jobs.example.test:8443/Careers?Team=Sales#Openings')),'already_set_up','unchanged replay returns the same order');
select is((select outcome from pg_temp.order_forwarding('other.example.test')),'invalid_request','changed destination cannot reuse the order identity');
select is((select outcome from pg_temp.order_forwarding('https://jobs.example.test:8443/Jobs?Team=Sales#Openings')),'invalid_request','changed page cannot reuse the order identity');
select is((select outcome from pg_temp.order_forwarding('https://jobs.example.test:8443/Careers?Team=Sales#Openings',99,'missing-role')),'role_not_found','missing role cannot create forwarding intent');
set local role provena_migrator;
select is((select forwarding_domain from app.company_sending_domains where id=(select id from forwarding_result)),'https://jobs.example.test:8443/Careers?Team=Sales#Openings','the physical company domain snapshots the explicit target');
select ok(not exists(select 1 from app.outbox_events where aggregate_id=(select id from forwarding_result) and payload_json::text like '%jobs.example.test%'),'outbox events carry no forwarding website');
update app.companies set primary_domain='changed.example.test' where id='00000000-0000-4000-8000-000000023603';
select is((select forwarding_domain from app.company_sending_domains where id=(select id from forwarding_result)),'https://jobs.example.test:8443/Careers?Team=Sales#Openings','company edits cannot change an accepted target');
select throws_ok($$update app.company_sending_domains set forwarding_domain='other.example.test' where id=(select id from forwarding_result)$$,'23514','A domain order forwarding destination cannot change.','the target is immutable even through a privileged write');
set local role provena_web;
select is((select outcome from private.setup_role_sending('00000000-0000-4000-8000-000000023602','00000000-0000-4000-8000-000000023601','00000000-0000-4000-8000-000000023611','sending-11.example.test','[{"localPart":"alex","firstName":"Alex","lastName":"Example","title":"Founder"}]','forwarding-order','00000000-0000-4000-8000-000000023650')),'already_set_up','rolling wrapper replays the snapshot after company edits');
select is((select outcome from private.setup_role_sending('00000000-0000-4000-8000-000000023602','00000000-0000-4000-8000-000000023601','00000000-0000-4000-8000-000000023612','sending-12.example.test','[{"localPart":"alex","firstName":"Alex","lastName":"Example","title":"Founder"}]','wrapper-order','00000000-0000-4000-8000-000000023650')),'set_up','rolling wrapper snapshots the company website for a new order');
select is((select company_primary_domain from private.load_role_outreach_summary_with_forwarding('00000000-0000-4000-8000-000000023602','00000000-0000-4000-8000-000000023601','00000000-0000-4000-8000-000000023611')),'changed.example.test','form default uses the current company website');
select is((select forwarding_domain from private.load_role_outreach_summary_with_forwarding('00000000-0000-4000-8000-000000023602','00000000-0000-4000-8000-000000023601','00000000-0000-4000-8000-000000023611')),'https://jobs.example.test:8443/Careers?Team=Sales#Openings','order display reads its frozen destination');
select is((select count(*)::integer from private.load_role_outreach_summary_with_forwarding('00000000-0000-4000-8000-000000023602','00000000-0000-4000-8000-000000023699','00000000-0000-4000-8000-000000023611')),0,'forbidden actor cannot read forwarding');
set local role provena_worker;
select is((select forwarding_domain from private.load_role_sending_intent_with_forwarding((select id from forwarding_result))),'https://jobs.example.test:8443/Careers?Team=Sales#Openings','worker loads the same immutable order target');
set local role provena_migrator;
insert into app.sending_domains(id,company_id,role_id,domain_name,status,created_by_member_id)
values('00000000-0000-4000-8000-000000023604','00000000-0000-4000-8000-000000023603','00000000-0000-4000-8000-000000023613','legacy.example.test','ready','00000000-0000-4000-8000-000000023602');
select is((select forwarding_domain from app.company_sending_domains where id='00000000-0000-4000-8000-000000023604'),null::text,'legacy domains keep unknown forwarding without inventing provider state');
update app.companies set primary_domain=null where id='00000000-0000-4000-8000-000000023603';
set local role provena_web;
select is((select outcome from private.setup_role_sending('00000000-0000-4000-8000-000000023602','00000000-0000-4000-8000-000000023601','00000000-0000-4000-8000-000000023614','sending-14.example.test','[{"localPart":"alex","firstName":"Alex","lastName":"Example","title":"Founder"}]','missing-website','00000000-0000-4000-8000-000000023650')),'invalid_request','rolling caller without a company website fails closed');
set local role provena_migrator;
select is((select count(*)::integer from app.sending_domains where role_id='00000000-0000-4000-8000-000000023614'),0,'missing destination creates no durable purchase intent');
update app.sending_domains set status='ready' where id=(select id from forwarding_result);
set local role provena_worker;
select private.record_provider_connection_probe('instantly','connected',null);
select lives_ok($$select private.record_sending_domain_ordered((select id from forwarding_result),'sending-11.example.test')$$,'a synced ready domain can settle its confirmed paid-order mapping');
set local role provena_migrator;
select is((select status::text from app.sending_domains where id=(select id from forwarding_result)),'ready','settlement preserves readiness observed before the order receipt');
select ok((select provider_mapping_id is not null from app.sending_domains where id=(select id from forwarding_result)),'readback settlement retains the domain provider mapping');

select * from finish();
rollback;
