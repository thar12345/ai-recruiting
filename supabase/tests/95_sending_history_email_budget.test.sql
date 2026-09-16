-- Durable email-history admission: no provider, clock supplied only by PostgreSQL.
begin;
select plan(25);
grant provena_worker,provena_web to postgres with inherit false,set true;

create function pg_temp.hb(n integer) returns uuid language sql immutable as $fn$
  select ('95000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
insert into auth.users(id) values(pg_temp.hb(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.hb(2),pg_temp.hb(1),'history-budget@example.test','History Budget');
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,created_by_member_id,connected_at)
values(pg_temp.hb(3),'instantly','global','global','History Budget','connected','{}','{}',pg_temp.hb(2),clock_timestamp());
insert into app.integration_sync_cursors(id,provider_connection_id,resource_type,cursor_json,
  watermark_at,lease_owner,lease_expires_at)
select pg_temp.hb(10+n),pg_temp.hb(3),
  private.sending_history_resource_key(pg_temp.hb(3),kind,pg_temp.hb(4)::text,'sender@example.test'),
  jsonb_build_object('schemaVersion',2,'kind',kind,'mailboxEmail','sender@example.test',
    'providerCampaignId',pg_temp.hb(4)::text,'cursor','page-7','previousCursors',jsonb_build_array('page-6'),
    'scanLowerBound','2026-09-01T00:00:00Z','scanUpperBound','2026-09-02T00:00:00Z','retryAt',null),
  '2026-09-01T00:00:00Z',pg_temp.hb(5)::text,clock_timestamp()+interval '4 minutes'
from (values(1,'inbound'),(2,'outbound'),(3,'attribution')) kinds(n,kind);
reset role;

select ok(has_function_privilege('provena_worker','private.admit_sending_history_email_read(uuid,text)','execute'),'worker may admit history reads');
select ok(not has_function_privilege('provena_web','private.admit_sending_history_email_read(uuid,text)','execute'),'web cannot admit history reads');
select ok(not has_function_privilege('anon','private.admit_sending_history_email_read(uuid,text)','execute'),'anon cannot admit history reads');
select ok(not has_function_privilege('authenticated','private.admit_sending_history_email_read(uuid,text)','execute'),'authenticated cannot admit history reads');

set local role provena_worker;
select is((select count(*)::integer from generate_series(1,20) n
  cross join lateral private.admit_sending_history_email_read(pg_temp.hb(11+(n%3)),pg_temp.hb(5)::text) admission
  where admission.outcome='admitted'),20,'twenty admissions share one budget across all three consumers');
select is((select outcome from private.admit_sending_history_email_read(pg_temp.hb(11),pg_temp.hb(5)::text)),
  'deferred','twenty-first admission is refused');
select ok((select retry_at>clock_timestamp() and retry_at<=clock_timestamp()+interval '60 seconds'
  from private.admit_sending_history_email_read(pg_temp.hb(12),pg_temp.hb(5)::text)),
  'refusal names the oldest rolling-window expiry');
reset role;
select is((select jsonb_array_length(cursor_json->'admittedAt') from app.integration_sync_cursors
  where provider_connection_id=pg_temp.hb(3) and resource_type='sending_email_endpoint_budget_v1'),20,'budget stores at most twenty timestamps');
select ok((select bool_and(cursor_json->>'cursor'='page-7' and cursor_json->>'scanUpperBound'='2026-09-02T00:00:00Z'
  and watermark_at='2026-09-01T00:00:00Z'::timestamptz) from app.integration_sync_cursors where id in(pg_temp.hb(11),pg_temp.hb(12),pg_temp.hb(13))),
  'admission and refusal preserve every page and watermark');
select is((select count(*)::integer from app.integration_sync_cursors where provider_connection_id=pg_temp.hb(3)
  and resource_type='sending_email_endpoint_budget_v1'),1,'one durable budget row serves every resource');

set local role provena_migrator;
update app.integration_sync_cursors set lease_owner=pg_temp.hb(6)::text where id=pg_temp.hb(11);
set local role provena_worker;
select is((select outcome from private.admit_sending_history_email_read(pg_temp.hb(11),pg_temp.hb(6)::text)),
  'deferred','a new run and claim cannot reset the window');
set local role provena_migrator;
update app.integration_sync_cursors set lease_expires_at=clock_timestamp()-interval '1 second' where id=pg_temp.hb(11);
set local role provena_worker;
select is((select outcome from private.admit_sending_history_email_read(pg_temp.hb(11),pg_temp.hb(6)::text)),
  'lease_lost','expired claims cannot obtain admission');
select is((select outcome from private.admit_sending_history_email_read(pg_temp.hb(12),pg_temp.hb(6)::text)),
  'lease_lost','another owner cannot use the current claim');
set local role provena_migrator;
update app.integration_sync_cursors set cursor_json='{"schemaVersion":1,"admittedAt":["invalid"]}'
where provider_connection_id=pg_temp.hb(3) and resource_type='sending_email_endpoint_budget_v1';
set local role provena_worker;
select throws_ok(format('select * from private.admit_sending_history_email_read(%L::uuid,%L)',pg_temp.hb(12),pg_temp.hb(5)),
  '22023','History admission state is invalid.','malformed budget cannot be treated as empty');

set local role provena_migrator;
update app.integration_sync_cursors set cursor_json='{"schemaVersion":1,"admittedAt":["today"]}'
where provider_connection_id=pg_temp.hb(3) and resource_type='sending_email_endpoint_budget_v1';
set local role provena_worker;
select throws_ok(format('select * from private.admit_sending_history_email_read(%L::uuid,%L)',pg_temp.hb(12),pg_temp.hb(5)),
  '22023','History admission state is invalid.','relative budget timestamps cannot free spent slots');
set local role provena_migrator;
update app.integration_sync_cursors set cursor_json='{"schemaVersion":1,"admittedAt":["2026-09-16"]}'
where provider_connection_id=pg_temp.hb(3) and resource_type='sending_email_endpoint_budget_v1';
set local role provena_worker;
select throws_ok(format('select * from private.admit_sending_history_email_read(%L::uuid,%L)',pg_temp.hb(12),pg_temp.hb(5)),
  '22023','History admission state is invalid.','date-only budget timestamps cannot free spent slots');

set local role provena_migrator;
update app.integration_sync_cursors set cursor_json=jsonb_build_object('schemaVersion',1,'admittedAt',
  (select jsonb_agg(clock_timestamp()-case when n=1 then interval '61 seconds' else interval '5 seconds' end)
    from generate_series(1,20) n))
where provider_connection_id=pg_temp.hb(3) and resource_type='sending_email_endpoint_budget_v1';
set local role provena_worker;
select is((select outcome from private.admit_sending_history_email_read(pg_temp.hb(12),pg_temp.hb(5)::text)),
  'admitted','only an expired rolling-window slot becomes reusable');
reset role;
select is((select jsonb_array_length(cursor_json->'admittedAt') from app.integration_sync_cursors
  where provider_connection_id=pg_temp.hb(3) and resource_type='sending_email_endpoint_budget_v1'),20,'replenishment prunes old timestamps without growing state');
set local role provena_migrator;
update app.integration_sync_cursors set cursor_json=jsonb_set(cursor_json,'{retryAt}',to_jsonb(clock_timestamp()+interval '2 days'))
where id=pg_temp.hb(13);
set local role provena_worker;
select is((select outcome from private.admit_sending_history_email_read(pg_temp.hb(12),pg_temp.hb(5)::text)),
  'deferred','another consumer cooldown is checked again at admission');
select ok((select retry_at>clock_timestamp()+interval '1 day' from private.admit_sending_history_email_read(pg_temp.hb(12),pg_temp.hb(5)::text)),
  'provider guidance longer than one day is preserved');
set local role provena_migrator;
update app.integration_sync_cursors set cursor_json=jsonb_set(cursor_json,'{retryAt}','"invalid"') where id=pg_temp.hb(13);
set local role provena_worker;
select throws_ok(format('select * from private.admit_sending_history_email_read(%L::uuid,%L)',pg_temp.hb(12),pg_temp.hb(5)),
  '22023','History cooldown state is invalid.','malformed shared cooldown fails closed');
set local role provena_migrator;
update app.provider_connections set status='revoked',revoked_at=clock_timestamp() where id=pg_temp.hb(3);
set local role provena_worker;
select throws_ok(format('select * from private.admit_sending_history_email_read(%L::uuid,%L)',pg_temp.hb(12),pg_temp.hb(5)),
  '22023','History admission scope is invalid.','revoked connections cannot admit reads');
set local role provena_migrator;
update app.provider_connections set status='connected',revoked_at=null where id=pg_temp.hb(3);
update app.integration_sync_cursors set lease_owner=pg_temp.hb(5)::text,lease_expires_at=clock_timestamp()+interval '4 minutes'
where provider_connection_id=pg_temp.hb(3) and resource_type='sending_email_endpoint_budget_v1';
reset role;
select throws_ok(format('select * from private.admit_sending_history_email_read(%L::uuid,%L)',
  (select id from app.integration_sync_cursors where provider_connection_id=pg_temp.hb(3) and resource_type='sending_email_endpoint_budget_v1'),pg_temp.hb(5)),
  '22023','History admission scope is invalid.','the dedicated budget resource cannot pose as a mailbox page');
set local role provena_web;
select throws_ok(format('select * from private.admit_sending_history_email_read(%L::uuid,%L)',pg_temp.hb(12),pg_temp.hb(5)),
  '42501',null,'web execution is refused');
reset role;
select ok(not has_table_privilege('provena_worker','app.integration_sync_cursors','UPDATE'),'worker gains no direct budget-row write');
select * from finish();
rollback;
