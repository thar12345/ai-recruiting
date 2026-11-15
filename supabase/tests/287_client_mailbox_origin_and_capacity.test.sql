begin;
select plan(58);
grant provena_web, provena_worker to postgres with inherit false, set true;
set local time zone 'UTC';

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('27500000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;

insert into auth.users(id) values (pg_temp.tid(1)),(pg_temp.tid(2));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.tid(11),pg_temp.tid(1),'mailbox-capacity@example.test','Mailbox Fixture');
insert into app.members(id,auth_user_id,email,display_name,status,revoked_at) values
  (pg_temp.tid(12),pg_temp.tid(2),'mailbox-revoked@example.test','Revoked Fixture','revoked',now());
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.tid(21),'Mailbox Company','mailbox-capacity-company','UTC',pg_temp.tid(11)),
  (pg_temp.tid(22),'Other Mailbox Company','mailbox-capacity-other','UTC',pg_temp.tid(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.tid(31),pg_temp.tid(21),'Initial Role','active','UTC',pg_temp.tid(11)),
  (pg_temp.tid(32),pg_temp.tid(21),'Later Role','active','UTC',pg_temp.tid(11)),
  (pg_temp.tid(33),pg_temp.tid(22),'Other Company Role','active','UTC',pg_temp.tid(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,
  config_json,capabilities_json,connected_at,created_by_member_id) values
  (pg_temp.tid(41),'instantly','global','global','Synthetic Instantly','connected','{}','{}',now(),pg_temp.tid(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,created_by_member_id) values
  (pg_temp.tid(51),pg_temp.tid(21),pg_temp.tid(31),'capacity-client.example.test','ready',pg_temp.tid(11));
insert into app.sending_inboxes(id,company_id,sending_domain_id,local_part,email,first_name,last_name,title,
  warmup_status,warmup_enabled,warmup_started_at,provider_connection_id,provider_reported_daily_cap) values
  (pg_temp.tid(61),pg_temp.tid(21),pg_temp.tid(51),'provisioned','provisioned@capacity-client.example.test',
    'Synthetic','Sender','Recruiter','ready',true,now()-interval '30 days',pg_temp.tid(41),150);
-- Multiple null-domain inboxes must not hide a real purchased-domain overflow.
insert into app.sending_inboxes(id,company_id,origin,local_part,email,first_name,last_name,title,
  warmup_status,warmup_enabled,provider_connection_id,provider_reported_daily_cap)
select pg_temp.tid(61+n),pg_temp.tid(21),'client_connected','client'||n,'client'||n||'@business.example.test',
  'Synthetic','Client','Recruiter','ready',false,pg_temp.tid(41),
  case n when 2 then 40 when 3 then null else 150 end
from generate_series(1,4) as n;
set constraints all immediate;
insert into app.client_mailbox_assignments(id,sending_inbox_id,company_id,role_id,created_by_member_id)
values (pg_temp.tid(71),pg_temp.tid(62),pg_temp.tid(21),pg_temp.tid(31),pg_temp.tid(11));
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.tid(81),pg_temp.tid(21),pg_temp.tid(31),pg_temp.tid(11));
insert into app.provider_object_mappings(id,provider_connection_id,object_type,internal_type,
  internal_id,external_id,metadata_json,first_seen_at)
select pg_temp.tid(90+n),pg_temp.tid(41),'campaign','provider_campaign',pg_temp.tid(100+n),
  'client-capacity-campaign-'||n,'{}',now() from generate_series(1,4) as n;
insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id)
select pg_temp.tid(100+n),pg_temp.tid(81),pg_temp.tid(31),pg_temp.tid(21),pg_temp.tid(60+n),
  pg_temp.tid(41),pg_temp.tid(90+n) from generate_series(1,1) as n;

select throws_ok($$insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
  provider_connection_id,provider_mapping_id) values
  (pg_temp.tid(102),pg_temp.tid(81),pg_temp.tid(31),pg_temp.tid(21),pg_temp.tid(62),
    pg_temp.tid(41),pg_temp.tid(92))$$,
  '23514', 'Provider campaign mailbox belongs to a different Role.',
  'client campaign activation remains unavailable until the lifecycle is installed');

select ok(exists(select 1 from app.schema_revisions where revision='20261114221513'
  and minimum_runtime_revision='20261114221513'),'the changed reader contract advances the runtime floor');
select is(private.sending_inbox_daily_cap(pg_temp.tid(61)),150,'purchased inboxes retain the 150 product ceiling');
select is(private.sending_inbox_daily_cap(pg_temp.tid(62)),75,'client inboxes have the 75 product ceiling');
select ok((select sending_domain_id is null and warmup_started_at is null and not warmup_enabled
  from app.sending_inboxes where id=pg_temp.tid(62)),'a client inbox needs no domain or artificial warmup clock');
select throws_ok($$update app.sending_inboxes set origin='provisioned',sending_domain_id=pg_temp.tid(51)
  where id=pg_temp.tid(62)$$,'23514','Mailbox ownership and origin are immutable.',
  'origin cannot be relabeled to obtain a higher cap');
select throws_ok($$update app.sending_inboxes set company_id=pg_temp.tid(22) where id=pg_temp.tid(62)$$,
  '23514','Mailbox ownership and origin are immutable.','mailbox company cannot be changed');
select throws_ok($$update app.sending_inboxes set email='replacement@example.test' where id=pg_temp.tid(62)$$,
  '23514','Mailbox ownership and origin are immutable.','mailbox email cannot be replaced');
select throws_ok($$update app.sending_inboxes set warmup_enabled=true where id=pg_temp.tid(62)$$,
  '23514',null,'automatic warmup cannot be enabled on a client inbox');
select throws_ok($$update app.sending_inboxes set warmup_started_at=null where id=pg_temp.tid(61)$$,
  '23514',null,'a ready purchased inbox still requires its warmup clock');
select throws_ok($$insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
  values(pg_temp.tid(62),pg_temp.tid(21),pg_temp.tid(32),pg_temp.tid(11))$$,'23505',null,
  'one mailbox cannot have two active role assignments');
select throws_ok($$insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
  values(pg_temp.tid(63),pg_temp.tid(21),pg_temp.tid(33),pg_temp.tid(11))$$,'23503',null,
  'the role must belong to the mailbox company');
select throws_ok($$insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
  values(pg_temp.tid(63),pg_temp.tid(22),pg_temp.tid(33),pg_temp.tid(11))$$,'23514',null,
  'an assignment cannot borrow another company mailbox');
select throws_ok($$insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id)
  values(pg_temp.tid(61),pg_temp.tid(21),pg_temp.tid(31),pg_temp.tid(11))$$,'23514',null,
  'provisioned inboxes do not enter client assignment history');
select throws_ok($$update app.client_mailbox_assignments set role_id=pg_temp.tid(32) where id=pg_temp.tid(71)$$,
  '23514',null,'assignment history cannot be rewritten');
select throws_ok($$delete from app.client_mailbox_assignments where id=pg_temp.tid(71)$$,
  '23514',null,'assignment history cannot be deleted');

set local role provena_web;
select is((select count(*)::integer from private.load_role_sending_inboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(31))),
  2,'the role reader combines purchased and assigned client inboxes');
select is((select inbox_origin from private.load_role_sending_inboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(31))
  where inbox_id=pg_temp.tid(62)),'client_connected','the reader exposes the stored origin');
select is((select count(*)::integer from private.load_role_sending_inboxes(pg_temp.tid(11),pg_temp.tid(2),pg_temp.tid(31))),
  0,'a mismatched actor pair cannot read inboxes');
select is((select count(*)::integer from private.load_role_sending_inboxes(pg_temp.tid(12),pg_temp.tid(2),pg_temp.tid(31))),
  0,'a revoked Member cannot read inboxes');
select is((select count(*)::integer from private.load_role_sending_inboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(33))),
  0,'another company role does not inherit the mailbox');
set local role provena_migrator;
update app.client_mailbox_assignments set ended_at=now() where id=pg_temp.tid(71);
insert into app.client_mailbox_assignments(id,sending_inbox_id,company_id,role_id,created_by_member_id)
values(pg_temp.tid(72),pg_temp.tid(62),pg_temp.tid(21),pg_temp.tid(32),pg_temp.tid(11));
select throws_ok($$update app.client_mailbox_assignments set ended_at=null where id=pg_temp.tid(71)$$,
  '23514',null,'an ended assignment cannot be reopened');
select is((select count(*)::integer from app.client_mailbox_assignments where sending_inbox_id=pg_temp.tid(62)),
  2,'moving roles preserves both historical assignments');
set local role provena_web;
select is((select count(*)::integer from private.load_role_sending_inboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(31))
  where inbox_id=pg_temp.tid(62)),0,'an ended assignment disappears from the old role reader');
select is((select count(*)::integer from private.load_role_sending_inboxes(pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(32))
  where inbox_id=pg_temp.tid(62)),1,'the new role sees the same mailbox identity');

set local role provena_worker;
select ok((select sending_domain_id is null and origin='client_connected'
  from private.list_sending_inboxes_for_provider_sync(100) where sending_inbox_id=pg_temp.tid(62)),
  'worker sync includes connected mailboxes without a purchased domain');
select is((select inbox_status from private.record_sending_inbox_observation(pg_temp.tid(62),
  'ready','healthy',null,null,null,null,75::smallint,false,false,now())),
  'ready','a healthy connected mailbox can be observed ready without warmup evidence');
select is((select domain_status from private.record_sending_inbox_observation(pg_temp.tid(62),
  'ready','healthy',null,null,null,null,75::smallint,false,false,now())),null::text,
  'connected observations do not fabricate a domain status');
select is((select inbox_status from private.record_sending_inbox_observation(pg_temp.tid(62),
  'ready','healthy',null,null,null,null,null,false,false,now())),
  'failed','missing provider capacity fails connected readiness closed');
select is((select inbox_status from private.record_sending_inbox_observation(pg_temp.tid(62),
  'ready','healthy',null,null,null,null,75::smallint,true,false,now())),
  'failed','unexpected provider ramping fails connected readiness closed');
select throws_ok($$select * from private.record_sending_inbox_observation(pg_temp.tid(61),
  'ready','healthy',null,null,null,null,150::smallint,false,false,now())$$,
  '22023','A warming, ready, or paused observation must carry the warm-up start time.',
  'provisioned observations retain the warmup requirement');
set local role provena_migrator;
select ok((select safe_to_send_at is null from app.sending_inboxes where id=pg_temp.tid(62)),
  'connected readiness never invents a warmup deadline');
update app.sending_inboxes set provider_reported_daily_cap=150,slow_ramp_enabled=false where id=pg_temp.tid(62);
update app.sending_policy set send_time_zone='UTC',send_weekdays='{1,2,3,4,5,6,7}',
  window_start_minute=0,window_end_minute=1439,inbox_daily_send_cap=150,ramp_start=150 where id;
set local role provena_worker;
select is(private.ensure_mailbox_send_ledger(pg_temp.tid(101),'2026-11-14T12:00:00Z')->>'outcome',
  'ready','the protected worker door still plans provisioned mailbox days');
set local role provena_migrator;
-- Client campaign launch admission is deliberately still closed. These ledger
-- fixtures test storage guards and projection without bypassing that boundary.
insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,policy_snapshot_json,
  send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day,
  projected_followup_count,released_count,sent_count,carried_over_count,bounced_count,complained_count)
select company_id,pg_temp.tid(62),policy_day,
  jsonb_set(jsonb_set(jsonb_set(policy_snapshot_json,'{dayPolicy,dailyCap}','75'),
    '{readiness,inboxDailySendCap}','75'),'{dayPolicy,rampStart}','75'),
  send_time_zone,window_start_at,window_end_at,75,1,0,0,0,0,0,0
from app.mailbox_send_ledger where sending_inbox_id=pg_temp.tid(61);
select is((select total_allowance::integer from app.mailbox_send_ledger where sending_inbox_id=pg_temp.tid(61)),
  150,'provisioned day capacity remains 150');
select is(private.project_sending_day_allowance(pg_temp.tid(63),
  (select policy_snapshot_json from app.mailbox_send_ledger where sending_inbox_id=pg_temp.tid(62)),
  '2026-11-14',1,75,1,'2026-11-15'),40,
  'a lower observed provider cap tightens projected connected capacity');
select is(private.project_sending_day_allowance(pg_temp.tid(64),
  (select policy_snapshot_json from app.mailbox_send_ledger where sending_inbox_id=pg_temp.tid(62)),
  '2026-11-14',1,75,1,'2026-11-15'),0,
  'unknown provider capacity yields zero projected connected allowance');
select is(private.project_sending_day_allowance(pg_temp.tid(62),
  (select policy_snapshot_json from app.mailbox_send_ledger where sending_inbox_id=pg_temp.tid(61)),
  '2026-11-14',1,150,1,'2026-11-14'),75,
  'same-day projection clamps even an older 150 global snapshot');
select is(private.project_sending_day_allowance(pg_temp.tid(62),
  (select policy_snapshot_json from app.mailbox_send_ledger where sending_inbox_id=pg_temp.tid(61)),
  '2026-11-14',1,150,1,'2026-11-15'),75,
  'future projection also clamps an older global snapshot');
select throws_ok($$update app.mailbox_send_ledger set total_allowance=150
  where sending_inbox_id=pg_temp.tid(62)$$,'23514','Connected mailbox capacity cannot exceed 75.',
  'an amendment cannot raise existing connected allowance to 150');
select throws_ok($$update app.mailbox_send_ledger set policy_snapshot_json=(
  select policy_snapshot_json from app.mailbox_send_ledger where sending_inbox_id=pg_temp.tid(61))
  where sending_inbox_id=pg_temp.tid(62)$$,'23514','Connected mailbox capacity cannot exceed 75.',
  'a 150 snapshot cannot be written onto a connected ledger');
update app.mailbox_send_ledger set sent_count=7,released_count=9,projected_followup_count=2
  where sending_inbox_id=pg_temp.tid(62);
update app.client_mailbox_assignments set ended_at=now() where id=pg_temp.tid(72);
insert into app.client_mailbox_assignments(id,sending_inbox_id,company_id,role_id,created_by_member_id)
values(pg_temp.tid(73),pg_temp.tid(62),pg_temp.tid(21),pg_temp.tid(31),pg_temp.tid(11));
select throws_ok($$insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
  policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day)
  select company_id,sending_inbox_id,policy_day,policy_snapshot_json,send_time_zone,
    window_start_at,window_end_at,total_allowance,ramp_day from app.mailbox_send_ledger
  where sending_inbox_id=pg_temp.tid(62)$$,'23505',null,
  'a later role assignment cannot acquire a second day ledger for the same mailbox');
select is((select count(*)::integer from app.mailbox_send_ledger where sending_inbox_id=pg_temp.tid(62)),
  1,'assignment history changes preserve one mailbox day budget');
select ok((select total_allowance=75 and sent_count=7 and released_count=9 and projected_followup_count=2
  from app.mailbox_send_ledger where sending_inbox_id=pg_temp.tid(62)),
  'assignment history changes preserve prior sends and follow-up obligations');
update app.sending_policy set inbox_daily_send_cap=50,ramp_start=50 where id;
select is(private.sending_inbox_daily_cap(pg_temp.tid(62)),50,
  'a lower global policy also tightens the connected product ceiling');
update app.sending_policy set inbox_daily_send_cap=150,ramp_start=150 where id;
select throws_ok($$insert into app.sending_inboxes(company_id,sending_domain_id,local_part,email,first_name,last_name,title)
  select pg_temp.tid(21),pg_temp.tid(51),'extra'||n,'extra'||n||'@capacity-client.example.test',
  'Synthetic','Sender','Recruiter' from generate_series(1,3) as n$$,
  '23514',null,'four null-domain client inboxes cannot mask more than three purchased inboxes');

select ok((select relrowsecurity from pg_catalog.pg_class where oid='app.client_mailbox_assignments'::regclass),
  'client assignment history has RLS');
select ok(exists(select 1 from pg_catalog.pg_policies where schemaname='app'
  and tablename='client_mailbox_assignments' and policyname='backup_select' and roles='{provena_backup}'),
  'backup reads have a dedicated policy');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','authenticator',
  'supabase_auth_admin','provena_web','provena_worker','provena_release_operator']) caller(name)
  where has_table_privilege(caller.name,'app.client_mailbox_assignments','SELECT,INSERT,UPDATE,DELETE')),
  'runtime roles have no direct assignment-table access');
select ok(has_table_privilege('provena_backup','app.client_mailbox_assignments','SELECT')
  and not has_table_privilege('provena_backup','app.client_mailbox_assignments','INSERT,UPDATE,DELETE'),
  'backup may read but not mutate assignment history');
select ok(has_function_privilege('provena_web','private.load_role_sending_inboxes(uuid,uuid,uuid)','EXECUTE'),
  'the role reader is granted to the web runtime');
select ok(has_function_privilege('provena_worker','private.list_sending_inboxes_for_provider_sync(integer)','EXECUTE'),
  'provider sync is granted to the worker runtime');
select ok(not exists(select 1 from unnest(array['public','anon','authenticated','service_role','authenticator',
  'supabase_auth_admin','provena_worker','provena_backup','provena_release_operator']) caller(name)
  where has_function_privilege(caller.name,'private.load_role_sending_inboxes(uuid,uuid,uuid)','EXECUTE')),
  'the Member reader has no other runtime grant');
select ok(not exists(select 1 from unnest(array['public','anon','authenticated','service_role','authenticator',
  'supabase_auth_admin','provena_web','provena_backup','provena_release_operator']) caller(name)
  cross join unnest(array['private.list_sending_inboxes_for_provider_sync(integer)',
    'private.list_scoped_sending_sync_mailboxes(uuid,text)']) door(signature)
  where has_function_privilege(caller.name,door.signature,'EXECUTE')),
  'sync doors have no non-worker runtime grant');
select ok(not exists(select 1 from unnest(array['public','anon','authenticated','service_role','authenticator',
  'supabase_auth_admin','provena_web','provena_worker','provena_backup','provena_release_operator']) caller(name)
  cross join unnest(array['private.guard_sending_inbox_origin()','private.guard_client_mailbox_assignment()',
    'private.sending_inbox_daily_cap(uuid)','private.guard_connected_mailbox_ledger_capacity()']) door(signature)
  where has_function_privilege(caller.name,door.signature,'EXECUTE')),
  'origin, history and capacity helpers are not runtime doors');
select ok(not exists(select 1 from unnest(array['private.guard_sending_inbox_origin()',
  'private.guard_client_mailbox_assignment()','private.sending_inbox_daily_cap(uuid)',
  'private.guard_connected_mailbox_ledger_capacity()','private.load_role_sending_inboxes(uuid,uuid,uuid)',
  'private.list_sending_inboxes_for_provider_sync(integer)','private.list_scoped_sending_sync_mailboxes(uuid,text)']) door(signature)
  join pg_catalog.pg_proc p on p.oid=door.signature::regprocedure
  where not p.prosecdef or p.proowner<>'provena_migrator'::regrole or p.proconfig<>array['search_path=""']::text[]),
  'every new door and helper is a migrator-owned security definer with an empty path');
select is((select count(*)::integer from app.sending_inboxes where company_id=pg_temp.tid(21)),
  5,'failed domain insertion leaves all existing client and purchased inboxes intact');
select is((select count(*)::integer from app.client_mailbox_assignments where sending_inbox_id=pg_temp.tid(62) and ended_at is null),
  1,'all failed writes preserve exactly one current role owner');
select is((select provider_connection_id from app.sending_inboxes where id=pg_temp.tid(62)),
  pg_temp.tid(41),'role history changes retain the provider connection');
select * from finish();
rollback;
