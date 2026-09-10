-- SND-16/M13: protected Sending facets and confirmed-contact counts.
begin;
select plan(31);
grant provena_web, provena_worker, provena_backup to postgres
  with inherit false, set true;

select has_function('private','load_member_sending_facets',
  array['uuid','uuid','uuid','uuid[]'],
  'the member Sending facet has one exact protected signature');
select has_function('private','load_role_contact_counts',
  array['uuid','uuid','uuid'],
  'the Role count seam has one exact protected signature');
select has_function('private','stop_enrollment',
  array['uuid','uuid','uuid','uuid'],
  'Stop has one exact protected command signature');
select has_function('private','resume_enrollment',
  array['uuid','uuid','uuid','uuid'],
  'Resume has one exact protected command signature');
select has_function('private','reassign_enrollment',
  array['uuid','uuid','uuid','uuid','boolean','uuid'],
  'Reassign has one exact protected command signature');
select has_function('private','resume_mailbox_sends',
  array['uuid','uuid','uuid','uuid'],
  'Resume sends has one exact protected command signature');
select has_function('private','load_sending_connection_summary',
  array['uuid','uuid','text'],
  'M13 preserves the one protected Settings connection signature');
select has_function('private','load_mailbox_sending_block',
  array['uuid','uuid','uuid','timestamp with time zone'],
  'mailbox health has one exact protected Role-scoped signature');

select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'the web runtime can load scoped member Sending facets');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'the worker cannot load the CPL member facet');
select ok(not pg_catalog.has_function_privilege('service_role',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('authenticated',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE')
  and not pg_catalog.has_function_privilege('anon',
  'private.load_member_sending_facets(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'API roles cannot bypass the protected member facet');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_role_contact_counts(uuid,uuid,uuid)','EXECUTE'),
  'the web runtime can load confirmed Role contact counts');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.load_role_contact_counts(uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role',
  'private.load_role_contact_counts(uuid,uuid,uuid)','EXECUTE'),
  'worker and generic service roles cannot load CPL Role counts');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.stop_enrollment(uuid,uuid,uuid,uuid)','EXECUTE'),
  'the web runtime can request an exact enrollment Stop');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.stop_enrollment(uuid,uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role',
  'private.stop_enrollment(uuid,uuid,uuid,uuid)','EXECUTE'),
  'worker and generic service roles cannot impersonate a CPL Stop');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.resume_enrollment(uuid,uuid,uuid,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
  'private.reassign_enrollment(uuid,uuid,uuid,uuid,boolean,uuid)','EXECUTE')
  and pg_catalog.has_function_privilege('provena_web',
  'private.resume_mailbox_sends(uuid,uuid,uuid,uuid)','EXECUTE'),
  'the web runtime alone can execute the remaining CPL controls');
select ok(not pg_catalog.has_function_privilege('provena_worker',
  'private.resume_enrollment(uuid,uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.reassign_enrollment(uuid,uuid,uuid,uuid,boolean,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.resume_mailbox_sends(uuid,uuid,uuid,uuid)','EXECUTE'),
  'the worker cannot impersonate the remaining CPL controls');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_sending_connection_summary(uuid,uuid,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.load_sending_connection_summary(uuid,uuid,text)','EXECUTE'),
  'only the web runtime can read the widened Settings connection summary');
select ok(pg_catalog.has_function_privilege('provena_web',
  'private.load_mailbox_sending_block(uuid,uuid,uuid,timestamp with time zone)','EXECUTE')
  and not pg_catalog.has_function_privilege('provena_worker',
  'private.load_mailbox_sending_block(uuid,uuid,uuid,timestamp with time zone)','EXECUTE'),
  'only the web runtime can read protected mailbox health');

set local role provena_web;
select is(private.load_member_sending_facets(null,null,null,null)->>'outcome',
  'invalid_request','null facet scope fails closed');
select is(private.load_member_sending_facets(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003','{}'::uuid[])->>'outcome',
  'actor_forbidden','an unknown actor pair cannot read Sending facts');
select is(private.load_role_contact_counts(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003')->>'outcome',
  'actor_forbidden','an unknown actor pair cannot read Role contact counts');
select is(private.stop_enrollment(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',
  '65000000-0000-4000-8000-000000000004')->>'outcome',
  'not_found','an unknown actor pair cannot probe enrollment existence');
select is(private.resume_enrollment(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',
  '65000000-0000-4000-8000-000000000004')->>'outcome',
  'not_found','an unknown actor pair cannot probe Resume eligibility');
select is(private.reassign_enrollment(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',
  '65000000-0000-4000-8000-000000000004',true,
  '65000000-0000-4000-8000-000000000005')->>'outcome',
  'not_found','an unknown actor pair cannot probe Reassign eligibility');
select is(private.resume_mailbox_sends(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',
  '65000000-0000-4000-8000-000000000004')->>'outcome',
  'not_found','an unknown actor pair cannot probe a mailbox halt');
select is((select pg_catalog.count(*)::integer
  from private.load_sending_connection_summary(
    '65000000-0000-4000-8000-000000000001',
    '65000000-0000-4000-8000-000000000002','instantly')),0,
  'an unknown actor pair cannot read global connection or reply counts');
select is(private.load_mailbox_sending_block(
  '65000000-0000-4000-8000-000000000001',
  '65000000-0000-4000-8000-000000000002',
  '65000000-0000-4000-8000-000000000003',pg_catalog.transaction_timestamp())->>'outcome',
  'unavailable','an unknown actor pair cannot probe Role mailbox health');

set local role provena_migrator;
select is((select minimum_runtime_revision from app.schema_revisions
  where revision='20260908065000'),'20260908022000',
  'the facet migration preserves the database runtime compatibility floor');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc
  where oid='private.load_member_sending_facets(uuid,uuid,uuid,uuid[])'::regprocedure),1,
  'the facet signature is unique');
select is((select pg_catalog.count(*)::integer from pg_catalog.pg_proc
  where oid='private.load_role_contact_counts(uuid,uuid,uuid)'::regprocedure),1,
  'the Role count signature is unique');

select * from finish();
rollback;
