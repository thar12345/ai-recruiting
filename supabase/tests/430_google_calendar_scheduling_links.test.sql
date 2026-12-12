begin;
select plan(22);

create function pg_temp.tid(n integer) returns uuid language sql immutable as $fn$
  select ('00000000-0000-4000-8000-' || pg_catalog.lpad((416000 + n)::text, 12, '0'))::uuid;
$fn$;

select ok(exists (select 1 from app.schema_revisions as revision
  where revision.revision = '20261210235213'
    and revision.minimum_runtime_revision = '20261130133859'
    and revision.release_sha is null),
  'the Google Calendar scheduling link revision keeps the previous floor');

select has_function('private', 'is_role_scheduling_url', array['text'],
  'the shared scheduling link check exists');

select is((
  select pg_catalog.count(*)::integer
  from (values ('provena_web'), ('provena_worker'), ('provena_backup'), ('authenticated'), ('anon'))
    as runtime_role(role_name)
  where pg_catalog.has_function_privilege(runtime_role.role_name,
    'private.is_role_scheduling_url(text)', 'EXECUTE')),
  0, 'no runtime or browser role can call the shared check directly');

set local role provena_migrator;

select is((
  select pg_catalog.array_agg(private.is_role_scheduling_url(link.url) order by link.position)
  from (values
    (1, 'https://calendar.google.com/calendar/u/0/appointments/schedules/AcZssZ2Ex_ample-1'),
    (2, 'https://calendar.google.com/calendar/appointments/schedules/AcZssZ2Example'),
    (3, 'https://Calendar.Google.com/calendar/u/2/appointments/schedules/AcZssZ2Example/?gv=true'),
    (4, 'https://calendar.app.google/Ab12Cd34Ef'),
    (5, 'https://cal.com/hiring-manager/intro'),
    (6, 'https://teams.calendly.com/recruiting/first-call?month=2026-09')
  ) as link(position, url)),
  array[true, true, true, true, true, true],
  'Google appointment schedule pages and short links count, and cal.com and Calendly still do');

select is((
  select pg_catalog.array_agg(private.is_role_scheduling_url(link.url) order by link.position)
  from (values
    (1, 'https://calendar.google.com/calendar/u/0/r/week'),
    (2, 'https://calendar.google.com/calendar/appointments/schedules/'),
    (3, 'https://calendar.google.com/appointments/schedules/AcZssZ2Example'),
    (4, 'https://calendar.google.com/calendar/appointments/schedules/AcZss/extra'),
    (5, 'https://team.calendar.google.com/calendar/appointments/schedules/AcZss'),
    (6, 'https://calendar.app.google/'),
    (7, 'https://calendar.app.google.evil.example/Ab12Cd34Ef'),
    (8, 'http://calendar.app.google/Ab12Cd34Ef'),
    (9, 'https://cal.com.evil.example/intro')
  ) as link(position, url)),
  array[false, false, false, false, false, false, false, false, false],
  'a private Google calendar view, an incomplete page and lookalike hosts do not count');

select is(private.is_role_scheduling_url(null), null::boolean,
  'a missing link is unknown rather than accepted');

reset role;

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row on namespace_row.oid = procedure_row.pronamespace
  where namespace_row.nspname = 'private'
    and procedure_row.proname in ('create_role_draft_core', 'preflight_create_role_draft',
      'normalize_inline_company_role_intent', 'update_role_scheduling_url')
    and procedure_row.prosrc like '%private.is_role_scheduling_url(%'),
  4, 'every door that checks a scheduling link uses the shared check');

select is((
  select pg_catalog.count(*)::integer
  from pg_catalog.pg_proc procedure_row
  join pg_catalog.pg_namespace namespace_row on namespace_row.oid = procedure_row.pronamespace
  where namespace_row.nspname = 'private'
    and (procedure_row.prosrc like '%calendly[.]com|cal[.]com%'
      or procedure_row.prosrc like '%cal[.]com|calendly[.]com%')
    and procedure_row.proname <> 'is_role_scheduling_url'),
  0, 'no door keeps its own copy of the scheduling host pattern');

select ok(
  pg_catalog.has_function_privilege('provena_web',
    'private.update_role_scheduling_url(uuid,uuid,uuid,text,text,uuid)', 'EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
    'private.preflight_create_role_draft(uuid,uuid,uuid,text,text,text,text,text,text,smallint,uuid,uuid)',
    'EXECUTE'),
  'the web runtime keeps its grants on the patched web doors');

select ok(
  not pg_catalog.has_function_privilege('provena_worker',
    'private.update_role_scheduling_url(uuid,uuid,uuid,text,text,uuid)', 'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
    'private.preflight_create_role_draft(uuid,uuid,uuid,text,text,text,text,text,text,smallint,uuid,uuid)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.create_role_draft_core(uuid,uuid,uuid,text,text,text,text,text,text,text,text,smallint,uuid,uuid)',
    'EXECUTE')
  and not pg_catalog.has_function_privilege('provena_web',
    'private.normalize_inline_company_role_intent(uuid,text,uuid,text,text,text,text,text,text,text,text,smallint,uuid,uuid)',
    'EXECUTE'),
  'patching grants nothing new to any runtime');

insert into auth.users (id) values (pg_temp.tid(1));

set local role provena_migrator;

insert into app.members (id, auth_user_id, email, display_name, status)
values (pg_temp.tid(11), pg_temp.tid(1), 'scheduling-links@example.test', 'Scheduling CPL', 'active');

insert into app.companies (id, name, slug, primary_domain, status, time_zone, created_by_member_id)
values (pg_temp.tid(21), 'Booking Page Company', 'booking-page-company', 'booking-page.example',
  'active', 'UTC', pg_temp.tid(11));

insert into app.roles (id, company_id, title, status, assigned_member_id, weekly_approval_target,
  time_zone, created_by_member_id)
values (pg_temp.tid(31), pg_temp.tid(21), 'Booking Page Role', 'draft', pg_temp.tid(11), 3,
  null, pg_temp.tid(11));

select is((
  select pg_catalog.array_agg(intent.is_valid order by link.position)
  from (values
    (1, 'https://calendar.google.com/calendar/u/0/appointments/schedules/AcZssZ2Example'),
    (2, 'https://calendar.google.com/calendar/u/0/r/week')
  ) as link(position, url)
  cross join lateral private.normalize_inline_company_role_intent(
    pg_temp.tid(11), 'new', null, 'Inline Booking Company', 'inline-booking.example',
    'Inline Booking Role', null, null, 'none', null, link.url, 3::smallint,
    pg_temp.tid(41), pg_temp.tid(51)) as intent),
  array[true, false],
  'creating a Role with a new Company accepts a Google booking page and refuses a private calendar view');

reset role;
grant provena_web to postgres with inherit false, set true;
set local role provena_web;

select is((select preflight.outcome from private.preflight_create_role_draft(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(21), 'Google Booking Role', null, null, 'none', null,
  'https://calendar.google.com/calendar/appointments/schedules/AcZssZ2Example', 3::smallint,
  pg_temp.tid(42), pg_temp.tid(52)) as preflight),
  'ready', 'creating a Role for an existing Company accepts a Google booking page');

select is((select preflight.outcome from private.preflight_create_role_draft(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(21), 'Google Calendar Role', null, null, 'none', null,
  'https://calendar.google.com/calendar/u/0/r/week', 3::smallint,
  pg_temp.tid(43), pg_temp.tid(53)) as preflight),
  'invalid_request', 'creating a Role for an existing Company refuses a private calendar view');

select is((select outcome from private.update_role_scheduling_url(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31), null,
  'https://calendar.google.com/calendar/u/0/r/week', pg_temp.tid(61))),
  'invalid_request', 'a private calendar view cannot become a Role scheduling link');

select is((select outcome from private.update_role_scheduling_url(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31), null,
  'https://calendar.google.com/calendar/u/1/appointments/schedules/AcZss', pg_temp.tid(62))),
  'updated', 'a Google appointment schedule page becomes the Role scheduling link');

select is((select outcome from private.update_role_scheduling_url(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31),
  'https://calendar.google.com/calendar/u/1/appointments/schedules/AcZss',
  'https://calendar.app.google/Ab12Cd34Ef', pg_temp.tid(63))),
  'updated', 'a Google short booking link replaces it');

select is((select outcome from private.update_role_scheduling_url(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31),
  'https://calendar.app.google/Ab12Cd34Ef',
  'https://calendar.app.google.evil.example/Ab12Cd34Ef', pg_temp.tid(64))),
  'invalid_request', 'a lookalike of the Google short link host is refused');

select is((select outcome from private.update_role_scheduling_url(
  pg_temp.tid(11), pg_temp.tid(1), pg_temp.tid(31),
  'https://calendar.app.google/Ab12Cd34Ef',
  'https://cal.com/hiring-manager/intro', pg_temp.tid(65))),
  'updated', 'a cal.com link is still accepted');

reset role;

select is((select role_row.scheduling_url from app.roles as role_row where role_row.id = pg_temp.tid(31)),
  'https://cal.com/hiring-manager/intro', 'the Role stores the last accepted link');

select is((
  select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action = 'role.scheduling_url_updated' and audit.resource_id = pg_temp.tid(31)),
  3, 'each accepted edit is audited and refused ones are not');

select is((
  select pg_catalog.count(*)::integer from app.audit_events as audit
  where audit.action = 'role.scheduling_url_updated' and audit.resource_id = pg_temp.tid(31)
    and audit.after_json::text ~ '(google|cal[.]com)'),
  0, 'the audit never copies the link');

select is((select role_row.status::text from app.roles as role_row where role_row.id = pg_temp.tid(31)),
  'draft', 'editing the link leaves the Role status alone');

select * from finish();
rollback;
