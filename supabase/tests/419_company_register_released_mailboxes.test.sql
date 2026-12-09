-- Archiving a Role releases its mailboxes, and the Company register keeps
-- listing them with the time they were released instead of hiding them.
begin;
select plan(10);
grant provena_web to postgres with inherit false, set true;

create function pg_temp.u(n integer) returns uuid language sql immutable as $function$
  select ('00000000-0000-4000-8000-000000419' || pg_catalog.lpad(n::text, 3, '0'))::uuid
$function$;

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261209223436'
    and revision.minimum_runtime_revision = '20261130133859'
    and revision.release_sha is null),
  'the revision row keeps the previous runtime floor');
select has_function('private', 'load_company_sending_infrastructure',
  array['uuid', 'uuid', 'uuid'], 'the register read keeps its signature');
select ok(pg_catalog.pg_get_function_result(
    'private.load_company_sending_infrastructure(uuid,uuid,uuid)'::pg_catalog.regprocedure)
  like '%holding_role_title text, inbox_released_at timestamp with time zone)',
  'the release time is the last column, after every column a deployed web build reads');
select ok(pg_catalog.has_function_privilege('provena_web',
    'private.load_company_sending_infrastructure(uuid,uuid,uuid)', 'EXECUTE'),
  'the web runtime can read the register');
select is((select pg_catalog.array_agg(role_name order by role_name collate pg_catalog."C")
  from unnest(array['public', 'anon', 'authenticated', 'service_role', 'authenticator',
    'supabase_auth_admin', 'provena_worker', 'provena_backup',
    'provena_release_operator', 'provena_dataset_reader']) as role_name
  where pg_catalog.has_function_privilege(role_name,
    'private.load_company_sending_infrastructure(uuid,uuid,uuid)', 'EXECUTE')),
  null, 'no other role can read the register');

insert into auth.users(id) values (pg_temp.u(1));
set local role provena_migrator;
insert into app.members(id, auth_user_id, email, display_name)
values (pg_temp.u(11), pg_temp.u(1), 'register-released@example.test', 'Register Member');
insert into app.companies(id, name, slug, time_zone, created_by_member_id)
values (pg_temp.u(21), 'Register Released Company', 'register-released-company',
  'America/New_York', pg_temp.u(11));
update app.companies set primary_domain = slug::text || '.example.test'
where id = pg_temp.u(21);
insert into app.roles(id, company_id, title, status, time_zone, hiring_manager_name,
  hiring_manager_email, created_by_member_id)
values
  (pg_temp.u(31), pg_temp.u(21), 'Archived SDR', 'active', 'America/New_York',
    'Synthetic Manager', 'manager@example.test', pg_temp.u(11)),
  (pg_temp.u(32), pg_temp.u(21), 'Live AE', 'active', 'America/New_York',
    'Synthetic Manager', 'manager@example.test', pg_temp.u(11));
reset role;

set local role provena_web;
select private.setup_role_sending(
  pg_temp.u(11), pg_temp.u(1), pg_temp.u(31), 'released-register.example.test',
  '[{"localPart":"alex","firstName":"Alex","lastName":"Example","title":"Founder"},
    {"localPart":"blake","firstName":"Blake","lastName":"Example","title":"Founder"}]',
  'register-released-archived', pg_temp.u(90));
select private.setup_role_sending(
  pg_temp.u(11), pg_temp.u(1), pg_temp.u(32), 'live-register.example.test',
  '[{"localPart":"casey","firstName":"Casey","lastName":"Example","title":"Founder"}]',
  'register-released-live', pg_temp.u(90));

select ok((select pg_catalog.count(*) = 3 and pg_catalog.bool_and(loaded.inbox_released_at is null)
  from private.load_company_sending_infrastructure(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21)) as loaded),
  'before an archive no mailbox on the register is released');

select results_eq(
  $query$select outcome, released_inbox_count
    from private.archive_role(pg_temp.u(11), pg_temp.u(1), pg_temp.u(31), pg_temp.u(90))$query$,
  $expected$values ('archived'::text, 2)$expected$,
  'archiving the Role releases its two mailboxes');

select results_eq(
  $query$select loaded.inbox_email, loaded.holding_role_title, loaded.inbox_released_at is not null
    from private.load_company_sending_infrastructure(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21)) as loaded
    order by loaded.inbox_email collate pg_catalog."C"$query$,
  $expected$values
    ('alex@released-register.example.test'::text, 'Archived SDR'::text, true),
    ('blake@released-register.example.test'::text, 'Archived SDR'::text, true),
    ('casey@live-register.example.test'::text, 'Live AE'::text, false)$expected$,
  'released mailboxes stay listed under the archived Role and the live Role''s mailbox is not released');

reset role;
create temporary table stored_release on commit drop as
select inbox_row.id, inbox_row.released_at
from app.sending_inboxes as inbox_row
join app.sending_domains as domain_row on domain_row.id = inbox_row.sending_domain_id
where domain_row.company_id = pg_temp.u(21);
grant select on stored_release to provena_web;

set local role provena_web;
select is((select pg_catalog.count(*)::integer
  from private.load_company_sending_infrastructure(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21)) as loaded
  join stored_release on stored_release.id = loaded.inbox_id
  where loaded.inbox_released_at is not distinct from stored_release.released_at),
  3, 'the register reports each mailbox''s stored release time');

reset role;
set local role provena_migrator;
update app.sending_inboxes set retired_at = pg_catalog.transaction_timestamp()
where email = 'blake@released-register.example.test';
reset role;

set local role provena_web;
select is((select pg_catalog.array_agg(loaded.inbox_email order by loaded.inbox_email collate pg_catalog."C")
  from private.load_company_sending_infrastructure(pg_temp.u(11), pg_temp.u(1), pg_temp.u(21)) as loaded),
  array['alex@released-register.example.test', 'casey@live-register.example.test']::text[],
  'a retired mailbox leaves the register whether or not it was released');

select * from finish();
rollback;
