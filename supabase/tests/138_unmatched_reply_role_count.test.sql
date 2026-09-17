-- SND-T3a: the member facet counts an unmatched reply on the Role whose mailbox
-- received it. Every reply comes from record_unattributed_inbound and the
-- retirement from retire_role_sending, so each counted state has a producer.
begin;
select plan(17);
grant provena_web, provena_worker to postgres with inherit false, set true;

create function pg_temp.t3(n integer) returns uuid language sql immutable as $fn$
  select ('13800000-0000-4000-8000-' || pg_catalog.lpad(n::text,12,'0'))::uuid;
$fn$;
create function pg_temp.sha(seed text) returns text language sql immutable as $fn$
  select pg_catalog.encode(pg_catalog.sha256(seed::bytea),'hex');
$fn$;
create temporary table t3_results(name text primary key, value jsonb);
create temporary table t3_recorded(name text primary key, outcome text, message_id uuid);
create temporary table t3_baseline as
  select pg_catalog.count(*)::integer as unmatched from app.replies
  where match_status='unmatched';
grant select, insert on t3_results, t3_recorded, t3_baseline
  to provena_web, provena_worker, provena_migrator;

insert into auth.users(id) values(pg_temp.t3(1));
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values
  (pg_temp.t3(11),pg_temp.t3(1),'t3-cpl@example.test','Synthetic T3 CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
  (pg_temp.t3(21),'T3 Company A','t3-company-a','UTC',pg_temp.t3(11)),
  (pg_temp.t3(22),'T3 Company B','t3-company-b','UTC',pg_temp.t3(11));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
  (pg_temp.t3(31),pg_temp.t3(21),'T3 Role A1','active','UTC',pg_temp.t3(11)),
  (pg_temp.t3(32),pg_temp.t3(21),'T3 Role A2','active','UTC',pg_temp.t3(11)),
  (pg_temp.t3(33),pg_temp.t3(22),'T3 Role B1','active','UTC',pg_temp.t3(11));
insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,
  status,config_json,capabilities_json,connected_at,last_health_check_at,
  created_by_member_id) values(pg_temp.t3(41),'instantly','global','global',
  'Synthetic Instantly','connected','{}','{}',now(),now(),pg_temp.t3(11));
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.t3(51),pg_temp.t3(21),pg_temp.t3(31),'t3-a1-old.example'::extensions.citext,
   'ready',now()-interval '30 days',now()-interval '29 days',pg_temp.t3(41),pg_temp.t3(11)),
  (pg_temp.t3(52),pg_temp.t3(21),pg_temp.t3(32),'t3-a2.example'::extensions.citext,
   'ready',now()-interval '30 days',now()-interval '29 days',pg_temp.t3(41),pg_temp.t3(11)),
  (pg_temp.t3(53),pg_temp.t3(22),pg_temp.t3(33),'t3-b1.example'::extensions.citext,
   'ready',now()-interval '30 days',now()-interval '29 days',pg_temp.t3(41),pg_temp.t3(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
  warmup_health_score,health_status,provider_connection_id) values
  (pg_temp.t3(61),pg_temp.t3(51),pg_temp.t3(21),'ada','ada@t3-a1-old.example'::extensions.citext,
   'Ada','Fixture','Head of Talent','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.t3(41)),
  (pg_temp.t3(62),pg_temp.t3(52),pg_temp.t3(21),'bo','bo@t3-a2.example'::extensions.citext,
   'Bo','Fixture','Head of Talent','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.t3(41)),
  (pg_temp.t3(63),pg_temp.t3(53),pg_temp.t3(22),'cy','cy@t3-b1.example'::extensions.citext,
   'Cy','Fixture','Head of Talent','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.t3(41));
insert into app.campaigns(id,company_id,role_id,created_by_member_id) values
  (pg_temp.t3(71),pg_temp.t3(21),pg_temp.t3(31),pg_temp.t3(11)),
  (pg_temp.t3(72),pg_temp.t3(21),pg_temp.t3(32),pg_temp.t3(11)),
  (pg_temp.t3(73),pg_temp.t3(22),pg_temp.t3(33),pg_temp.t3(11));

-- One unattributed inbound through the real observation and reply producers.
reset role;
create function pg_temp.t3_inbound(p_name text, p_mailbox text) returns void
language plpgsql as $fn$
declare
  occurred timestamptz := '2026-09-10 12:00:00+00';
  observation uuid;
begin
  select recorded.observation_id into observation
  from private.record_sending_observation(
    pg_temp.t3(41),'unattributed_inbound','reconcile',null,'email',
    't3-message-' || p_name,occurred,null,pg_temp.sha('t3-' || p_name),null,null,
    pg_temp.t3(900),null,null,p_mailbox,null,null,
    't3-message-' || p_name,'t3-thread-' || p_name,'Who is this?',false,
    'Re: hello','stranger-' || p_name || '@example.test',false) as recorded;
  insert into t3_recorded
  select p_name,done.outcome,done.message_id
  from private.record_unattributed_inbound(
    observation,'t3-message-' || p_name,'t3-thread-' || p_name,'Who is this?',false,
    'Re: hello','stranger-' || p_name || '@example.test',p_mailbox,occurred,
    pg_temp.t3(900)) as done;
end
$fn$;
create function pg_temp.t3_facet(p_campaign uuid) returns jsonb language sql as $fn$
  select private.load_member_sending_facets(
    pg_temp.t3(11),pg_temp.t3(1),p_campaign,'{}'::uuid[]);
$fn$;
grant execute on function pg_temp.t3_inbound(text,text), pg_temp.t3_facet(uuid),
  pg_temp.t3(integer), pg_temp.sha(text) to provena_web, provena_worker;

set local role provena_worker;
select pg_temp.t3_inbound('a1-before-retire','ada@t3-a1-old.example');
select pg_temp.t3_inbound('a2','bo@t3-a2.example');
select pg_temp.t3_inbound('b1','cy@t3-b1.example');
select pg_temp.t3_inbound('no-mailbox','nobody@t3-unknown.example');
reset role;

select is((select pg_catalog.count(*)::integer from t3_recorded
    where outcome='recorded' and message_id is not null),4,
  'every fixture reply is written by the unattributed inbound producer');
select is((select pg_catalog.count(*)::integer from app.messages message
    join t3_recorded recorded on recorded.message_id=message.id
    where message.role_id is null and message.company_id is null),4,
  'the producer leaves an unmatched reply with no Company or Role of its own');

set local role provena_web;
insert into t3_results values
  ('a1',pg_temp.t3_facet(pg_temp.t3(71))),
  ('a2',pg_temp.t3_facet(pg_temp.t3(72))),
  ('b1',pg_temp.t3_facet(pg_temp.t3(73)));
reset role;

select is((select (value#>>'{summary,unmatchedReplyCount}')::integer
    from t3_results where name='a1'),1,
  'an unmatched reply to a Role''s mailbox counts once on that Role');
select is((select (value#>>'{summary,unmatchedReplyCount}')::integer
    from t3_results where name='a2'),1,
  'a sibling Role in the same Company counts only its own mailbox''s reply');
select is((select (value#>>'{summary,unmatchedReplyCount}')::integer
    from t3_results where name='b1'),1,
  'another Company''s Role counts only its own mailbox''s reply');

-- Retirement through its command, then a replacement domain as setup would leave.
set local role provena_web;
insert into t3_recorded
select 'retire',retired.outcome,null
from private.retire_role_sending(pg_temp.t3(11),pg_temp.t3(1),pg_temp.t3(31),pg_temp.t3(900))
  as retired;
reset role;
select is((select outcome from t3_recorded where name='retire'),'retired',
  'the Role''s first domain and mailbox are retired by the retirement command');

set local role provena_migrator;
insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
  provisioning_started_at,provider_connection_id,created_by_member_id) values
  (pg_temp.t3(54),pg_temp.t3(21),pg_temp.t3(31),'t3-a1-new.example'::extensions.citext,
   'ready',now()-interval '30 days',now()-interval '29 days',pg_temp.t3(41),pg_temp.t3(11));
insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
  first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
  warmup_health_score,health_status,provider_connection_id) values
  (pg_temp.t3(64),pg_temp.t3(54),pg_temp.t3(21),'ada','ada@t3-a1-new.example'::extensions.citext,
   'Ada','Fixture','Head of Talent','ready',true,now()-interval '500 hours',99,'healthy',pg_temp.t3(41));
reset role;

set local role provena_worker;
select pg_temp.t3_inbound('a1-after-retire','ada@t3-a1-old.example');
select pg_temp.t3_inbound('a1-new','ada@t3-a1-new.example');
reset role;

select is((select inbox.retired_at is not null and domain.retired_at is not null
    from app.message_participants recipient
    join app.sending_inboxes inbox on inbox.id=recipient.sending_inbox_id
    join app.sending_domains domain on domain.id=inbox.sending_domain_id
    where recipient.role='to' and recipient.message_id=(
      select message_id from t3_recorded where name='a1-after-retire')),true,
  'a reply to a retired mailbox still names that mailbox as its recipient');

set local role provena_web;
insert into t3_results values
  ('a1-after-retire',pg_temp.t3_facet(pg_temp.t3(71))),
  ('a2-after-retire',pg_temp.t3_facet(pg_temp.t3(72))),
  ('b1-after-retire',pg_temp.t3_facet(pg_temp.t3(73)));
reset role;

select is((select (value#>>'{summary,unmatchedReplyCount}')::integer
    from t3_results where name='a1-after-retire'),3,
  'replies to a retired mailbox, before and after retirement, stay on its Role beside the replacement mailbox''s');
select is((select (value#>>'{summary,unmatchedReplyCount}')::integer
    from t3_results where name='a2-after-retire'),1,
  'the sibling Role gains nothing from another Role''s mailboxes');
select is((select (value#>>'{summary,unmatchedReplyCount}')::integer
    from t3_results where name='b1-after-retire'),1,
  'the other Company''s Role gains nothing from Company A''s mailboxes');

-- Triage's manual link (link_unmatched_reply) is the producer of
-- manually_matched and is not on this branch, so only its match status is
-- written here; the recipient participant it leaves in place is unchanged.
set local role provena_migrator;
update app.replies set match_status='manually_matched'
where message_id=(select message_id from t3_recorded where name='a1-new');
reset role;

set local role provena_web;
insert into t3_results values
  ('a1-linked',pg_temp.t3_facet(pg_temp.t3(71))),
  ('settings',(select pg_catalog.to_jsonb(summary) from private.load_sending_connection_summary(
    pg_temp.t3(11),pg_temp.t3(1),'instantly') as summary));
reset role;

select is((select (value#>>'{summary,unmatchedReplyCount}')::integer
    from t3_results where name='a1-linked'),2,
  'a reply linked to a candidate leaves the unmatched count although its mailbox still resolves to the Role');
select is((select (value->>'global_unmatched_reply_count')::integer
    from t3_results where name='settings'),
  (select unmatched from t3_baseline)+5,
  'the Settings count stays global, including the reply that reached no known mailbox');

select is((select pg_catalog.count(*)::integer from app.replies reply
    join t3_recorded recorded on recorded.message_id=reply.message_id
    where reply.match_status='unmatched'
      and not exists(select 1 from app.message_participants recipient
        where recipient.message_id=reply.message_id and recipient.role='to'
          and recipient.sending_inbox_id is not null)),1,
  'a reply to an unknown mailbox is unmatched and belongs to no Role');

select is((select minimum_runtime_revision from app.schema_revisions
  where revision='20260917043000'),'20260917042941',
  'the Role derivation keeps the stored runtime compatibility floor');
select ok(pg_catalog.has_function_privilege('provena_web',
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated',
    'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'replacing the facet body keeps its runtime privileges');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc
  where proname='load_member_sending_facets'
    and pronamespace='private'::regnamespace),1,
  'the facet keeps one exact signature');
select ok((select prosecdef and proconfig=array['search_path=""']
    from pg_catalog.pg_proc
    where oid='private.load_member_sending_facets(uuid,uuid,uuid,uuid[])'::regprocedure),
  'the facet stays security definer with an empty search path');

select * from finish();
rollback;
