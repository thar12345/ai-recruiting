-- SND-07 worker-only runtime doors. Provider calls are not part of this test.
begin;
select plan(7);
grant provena_worker to postgres with inherit false, set true;

select is(
  (select revision from app.schema_revisions order by revision desc limit 1),
  '20260908062000',
  'the SND-07 runtime revision is current'
);

select is(
  (select pg_catalog.count(*)::integer from (values
    ('private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid)'),
    ('private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb)'),
    ('private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint)'),
    ('private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'),
    ('private.read_sending_day_control_settlement(uuid,uuid,bigint,uuid,bigint)'),
    ('private.read_completed_sending_day_control(uuid)'),
    ('private.load_sending_day_command(uuid,uuid,uuid)'),
    ('private.list_sending_day_renewals(integer)'),
    ('private.fail_sending_day_command(uuid,text)')
  ) door(signature)
  where pg_catalog.has_function_privilege('provena_worker',door.signature,'EXECUTE')),
  9,
  'the worker can execute every SND-07 protected door'
);

select is(
  (select pg_catalog.count(*)::integer from (values
    ('private.load_sending_day_control_candidate(uuid,uuid,text,uuid,uuid)'),
    ('private.enqueue_sending_day_control_candidate(uuid,uuid,uuid,text,text,bigint,bigint,uuid,text,jsonb,jsonb)'),
    ('private.recheck_sending_day_control(uuid,uuid,bigint,uuid,bigint)'),
    ('private.settle_sending_day_control(uuid,uuid,bigint,uuid,bigint,text,text,text,jsonb)'),
    ('private.read_sending_day_control_settlement(uuid,uuid,bigint,uuid,bigint)'),
    ('private.read_completed_sending_day_control(uuid)'),
    ('private.load_sending_day_command(uuid,uuid,uuid)'),
    ('private.list_sending_day_renewals(integer)'),
    ('private.fail_sending_day_command(uuid,text)')
  ) door(signature), (values('provena_web'),('authenticated'),('anon'),('service_role')) caller(name)
  where pg_catalog.has_function_privilege(caller.name,door.signature,'EXECUTE')),
  0,
  'web and generic API roles cannot execute SND-07 worker doors'
);

set local role provena_worker;

select throws_ok(
  $$select private.list_sending_day_renewals(201)$$,
  '22023','Sending day renewal limit is invalid.',
  'renewal discovery is bounded'
);

select is(
  private.load_sending_day_control_candidate(
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002','launch',
    '00000000-0000-4000-8000-000000000003',
    '00000000-0000-4000-8000-000000000004'
  )->>'outcome',
  'unavailable',
  'the worker loader fails closed when its immutable transition is absent'
);

select is(
  private.recheck_sending_day_control(
    '00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000005',1,
    '00000000-0000-4000-8000-000000000006',1
  )->>'reason',
  'missing',
  'the pre-HTTP recheck refuses a missing durable control'
);

select is(
  private.settle_sending_day_control(
    '00000000-0000-4000-8000-000000000004',
    '00000000-0000-4000-8000-000000000005',1,
    '00000000-0000-4000-8000-000000000006',1,
    'confirmed','readback','00000000-0000-4000-8000-000000000007',null
  )->>'outcome',
  'stale',
  'atomic settlement changes nothing without the exact durable owner and effect fences'
);

reset role;

select * from finish();
rollback;
