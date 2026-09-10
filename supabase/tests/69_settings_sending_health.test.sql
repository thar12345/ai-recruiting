begin;

select plan(14);

select has_function('private', 'load_settings_sending_health',
  array['uuid','uuid','timestamp with time zone']);
select function_returns('private', 'load_settings_sending_health',
  array['uuid','uuid','timestamp with time zone'], 'jsonb');
select is((select prosecdef from pg_catalog.pg_proc
  where oid='private.load_settings_sending_health(uuid,uuid,timestamp with time zone)'::regprocedure),
  true, 'the Settings health read is a security definer');
select is((select proconfig from pg_catalog.pg_proc
  where oid='private.load_settings_sending_health(uuid,uuid,timestamp with time zone)'::regprocedure),
  array['search_path=""']::text[], 'the Settings health read has an empty search path');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_settings_sending_health(uuid,uuid,timestamp with time zone)','EXECUTE'),
  'the web runtime can read Settings health');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.load_settings_sending_health(uuid,uuid,timestamp with time zone)','EXECUTE'),
  'the worker cannot use the Member-facing read');
select ok(exists(select 1 from app.schema_revisions
  where revision='20260908074000' and minimum_runtime_revision='20260908022000'),
  'migration 074 records its compatible schema revision');

insert into auth.users(id) values ('69000000-0000-4000-8000-000000000001');
grant provena_web to postgres with inherit false, set true;
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  ('69000000-0000-4000-8000-000000000011',
   '69000000-0000-4000-8000-000000000001',
   'snd18@example.invalid','SND18 CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  ('69000000-0000-4000-8000-000000000021','SND18 Company','snd18-company',
   'America/Toronto','69000000-0000-4000-8000-000000000011');
insert into app.roles(id,company_id,title,status,time_zone,hiring_manager_name,
  hiring_manager_email,created_by_member_id) values
  ('69000000-0000-4000-8000-000000000031',
   '69000000-0000-4000-8000-000000000021','SND18 Role','active',
   'America/Toronto','SND18 Manager','manager@snd18.example.invalid',
   '69000000-0000-4000-8000-000000000011');
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  created_by_member_id) values
  ('69000000-0000-4000-8000-000000000041',
   '69000000-0000-4000-8000-000000000021',
   '69000000-0000-4000-8000-000000000031','snd18.example.invalid','warming',now(),
   '69000000-0000-4000-8000-000000000011');

set local role provena_web;
select is(private.load_settings_sending_health(
  '69000000-0000-4000-8000-000000000011',
  '69000000-0000-4000-8000-000000000001','2026-09-10 12:00:00+00')->>'outcome',
  'loaded','an active Member pair reads the estate');
select is(private.load_settings_sending_health(
  '69000000-0000-4000-8000-000000000012',
  '69000000-0000-4000-8000-000000000001','2026-09-10 12:00:00+00')->>'outcome',
  'unavailable','a mismatched active pair fails closed');
select is((private.load_settings_sending_health(
  '69000000-0000-4000-8000-000000000011',
  '69000000-0000-4000-8000-000000000001','2026-09-10 12:00:00+00')
  #>> '{today,kind}'),'measured','an empty estate has complete zero activity');

reset role;
set local role provena_migrator;
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status) values
  ('69000000-0000-4000-8000-000000000051',
   '69000000-0000-4000-8000-000000000041',
   '69000000-0000-4000-8000-000000000021','sender',
   'sender@snd18.example.invalid','SND18','Sender','Head of Talent','not_started');
insert into app.operator_tasks(type,status,dedupe_key,completed_at) values
  ('sending_attention','open','snd18-open-attention',null),
  ('sending_attention','completed','snd18-complete-attention',now())
on conflict do nothing;
set local role provena_web;
select is((private.load_settings_sending_health(
  '69000000-0000-4000-8000-000000000011',
  '69000000-0000-4000-8000-000000000001','2026-09-10 12:00:00+00')
  #>> '{today,kind}'),'unknown','one mailbox with no ledger is incomplete, not zero');
select is((private.load_settings_sending_health(
  '69000000-0000-4000-8000-000000000011',
  '69000000-0000-4000-8000-000000000001','2026-09-10 12:00:00+00')
  #>> '{mailboxes,0,complaints,kind}'),'unavailable',
  'complaint measurement remains explicitly unavailable');
select is((private.load_settings_sending_health(
  '69000000-0000-4000-8000-000000000011',
  '69000000-0000-4000-8000-000000000001','2026-09-10 12:00:00+00')
  #>> '{mailboxes,0,complaintRateThreshold}')::numeric,
  (select complaint_rate_halt from app.sending_policy order by effective_at desc,id desc limit 1),
  'Settings exposes the stored complaint threshold without inventing complaints');
select is((private.load_settings_sending_health(
  '69000000-0000-4000-8000-000000000011',
  '69000000-0000-4000-8000-000000000001','2026-09-10 12:00:00+00')
  ->> 'operatorAttentionCount')::integer,1,
  'Settings counts canonical open Sending operator tasks and excludes completed work');

reset role;
select * from finish();
rollback;
