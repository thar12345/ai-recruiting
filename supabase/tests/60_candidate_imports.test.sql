-- A5-11 private candidate import intent, bounded lookup evidence and shared surface.
-- Synthetic rows only; this test performs no provider or network operation.
begin;

select no_plan();

grant provena_web,provena_worker to postgres with inherit false,set true;

create function pg_temp.a511_id(n integer)
returns uuid language sql immutable as $function$
  select ('60000000-0000-4000-8000-'||pg_catalog.lpad(n::text,12,'0'))::uuid
$function$;

insert into auth.users(id) values(pg_temp.a511_id(1));
set local role provena_migrator;

select ok(exists(
  select 1 from app.schema_revisions
  where revision='20260909140000'
    and minimum_runtime_revision='20260907221500'
),'A5-11 advances both runtime projections and preserves the database floor');

select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_class relation_row
  join pg_catalog.pg_namespace namespace_row
    on namespace_row.oid=relation_row.relnamespace
  where namespace_row.nspname='app'
    and relation_row.relname in(
      'candidate_import_row_revisions','candidate_import_lookup_receipts',
      'candidate_import_profile_references','candidate_import_jobs'
    ) and relation_row.relkind='r' and relation_row.relrowsecurity
    and not relation_row.relforcerowsecurity),4,
  'all four Candidate Import evidence tables use owner-bypass RLS for protected commands and restore');

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'candidate_import_row_revisions','candidate_import_lookup_receipts',
    'candidate_import_profile_references','candidate_import_jobs'
  ]) table_name
  cross join pg_catalog.unnest(array[
    'public','anon','authenticated','service_role','authenticator',
    'supabase_auth_admin','provena_web','provena_worker'
  ]) caller(role_name)
  where pg_catalog.has_table_privilege(
    caller.role_name,'app.'||table_name,'SELECT,INSERT,UPDATE,DELETE'
  )
),'runtime and platform roles have no direct Candidate Import table access');

select ok(not exists(
  select 1 from pg_catalog.unnest(array[
    'candidate_import_row_revisions','candidate_import_lookup_receipts',
    'candidate_import_profile_references','candidate_import_jobs'
  ]) table_name
  where not pg_catalog.has_table_privilege(
      'provena_backup','app.'||table_name,'SELECT'
    ) or pg_catalog.has_table_privilege(
      'provena_backup','app.'||table_name,'INSERT,UPDATE,DELETE'
    )
),'backup receives read-only access to immutable recovery evidence');

reset role;

select ok((select not public and file_size_limit=1048576
    and allowed_mime_types=array['text/csv']::text[]
  from storage.buckets where id='candidate-imports'),
  'the Candidate Import bucket is private and capped at one MiB of CSV');

select is((select pg_catalog.count(*)::integer from pg_catalog.pg_policies
  where schemaname='storage' and tablename='objects'
    and policyname in(
      'candidate_imports_member_insert','candidate_imports_member_select',
      'candidate_imports_member_delete'
    )),3,'private import objects have only scoped insert, read and cleanup policies');

select ok(
  pg_catalog.has_function_privilege(
    'provena_web',
    'private.commit_candidate_import(uuid,uuid,uuid,text,text,text,jsonb,jsonb,uuid,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web',
    'private.repair_candidate_import_row(uuid,uuid,uuid,uuid,uuid,integer,jsonb,text,uuid,uuid)',
    'EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_web','private.load_candidate_import_workspace(uuid,uuid,uuid)','EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'authenticated','private.authorize_candidate_import_object(uuid,text)','EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_worker','private.load_candidate_import_workspace(uuid,uuid,uuid)','EXECUTE'
  ),'Member commit, repair and reload doors are web-only');

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker','private.register_candidate_import_workflow(uuid,uuid,uuid,uuid,text,uuid)','EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker','private.load_candidate_import_work_page(uuid,bigint,integer,uuid)','EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker','private.settle_candidate_import_row(uuid,uuid,uuid,bigint,text,text,jsonb,text,jsonb,uuid)','EXECUTE'
  ) and pg_catalog.has_function_privilege(
    'provena_worker','private.surface_candidate_import_results(uuid,bigint,integer,uuid)','EXECUTE'
  ) and not pg_catalog.has_function_privilege(
    'provena_web','private.settle_candidate_import_row(uuid,uuid,uuid,bigint,text,text,jsonb,text,jsonb,uuid)','EXECUTE'
  ),'private reload, settlement and surface doors are worker-only');

select is((select pg_catalog.count(*)::integer
  from pg_catalog.pg_trigger trigger_row
  where trigger_row.tgrelid in(
    'app.candidate_import_row_revisions'::regclass,
    'app.candidate_import_lookup_receipts'::regclass,
    'app.candidate_import_profile_references'::regclass
  ) and trigger_row.tgname like 'candidate_import_%_immutable'
    and not trigger_row.tgisinternal),3,
  'row revisions, receipts and accepted profile references are immutable');

select ok(exists(
  select 1 from pg_catalog.pg_constraint constraint_row
  where constraint_row.conrelid='app.candidate_import_lookup_receipts'::regclass
    and constraint_row.conname='candidate_import_lookup_receipts_request_shape_check'
    and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%maximum_credits_milli = 60%'
    and pg_catalog.pg_get_constraintdef(constraint_row.oid) like '%maximum_credits_milli = 0%'
),'lookup receipts admit only exact limit-two Search or zero-dispatch URL evidence');

set local role provena_migrator;

select ok(private.candidate_import_normalized_row_valid(
  '{"company":"Analytical Engines","fullName":"Ada Lovelace","linkedInUrl":null,"location":"London","profileText":"Evidence","title":"Mathematician"}'::jsonb
) and private.candidate_import_normalized_row_valid(
  '{"company":null,"fullName":null,"linkedInUrl":"linkedin.com/in/url-only-candidate","location":null,"profileText":null,"title":null}'::jsonb
),'the SQL boundary accepts exact C7 name/company evidence and canonical URL-only rows');

select ok(not private.candidate_import_normalized_row_valid(
  '{"company":null,"fullName":"Ada Lovelace","linkedInUrl":null,"location":null,"profileText":null,"title":null}'::jsonb
) and not private.candidate_import_normalized_row_valid(
  '{"company":null,"fullName":null,"linkedInUrl":"https://example.test/person","location":null,"profileText":null,"title":null}'::jsonb
),'missing identity and arbitrary profile URLs fail closed');

reset role;
set local session_replication_role=replica;
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name)
values(pg_temp.a511_id(10),pg_temp.a511_id(1),'a511@example.test','A5-11 synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id)
values(pg_temp.a511_id(20),'A5-11 Company','a511-company','UTC',pg_temp.a511_id(10));
insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
values(pg_temp.a511_id(30),pg_temp.a511_id(20),'A5-11 Role','active','UTC',pg_temp.a511_id(10));
reset role;
reset session_replication_role;

set local role provena_migrator;
select ok(private.authorize_candidate_import_object(
  pg_temp.a511_id(1),pg_temp.a511_id(20)::text||'/'||pg_temp.a511_id(30)::text||'/'||
  pg_temp.a511_id(40)::text||'/candidates.csv'
),'an active Member can access only the exact Company/Role object namespace');
select ok(not private.authorize_candidate_import_object(
  pg_temp.a511_id(1),pg_temp.a511_id(20)::text||'/'||pg_temp.a511_id(31)::text||'/'||
  pg_temp.a511_id(40)::text||'/candidates.csv'
),'an unowned Role path is not authorized');
reset role;

set local role provena_web;
select private.load_candidate_import_workspace(
  pg_temp.a511_id(10),pg_temp.a511_id(1),pg_temp.a511_id(30)
) as workspace_result \gset
select is((:'workspace_result'::jsonb)->>'outcome','ready',
  'the protected workspace reloads an authorized Role with empty history');
select is(pg_catalog.jsonb_array_length(:'workspace_result'::jsonb#>'{workspace,imports}'),0,
  'an empty Role invents no import history');

select private.commit_candidate_import(
  pg_temp.a511_id(10),pg_temp.a511_id(1),pg_temp.a511_id(30),'linkedin_urls',
  repeat('a',64),repeat('b',64),
  '[{"rowNumber":1,"raw":{"linkedin_url":"https://linkedin.com/in/url-only-candidate"},"normalized":{"company":null,"fullName":null,"linkedInUrl":"linkedin.com/in/url-only-candidate","location":null,"profileText":null,"title":null}}]'::jsonb,null,
  pg_temp.a511_id(50),pg_temp.a511_id(51)
) as not_ready_result \gset
select is((:'not_ready_result'::jsonb)->>'outcome','strategy_not_ready',
  'a valid import cannot queue against a Role without an exact approved Strategy');

select is(private.commit_candidate_import(
  null,null,null,null,null,null,null,null,null,null
)->>'outcome','invalid_input','malformed commit input is rejected before writes');
select is(private.repair_candidate_import_row(
  null,null,null,null,null,null,null,null,null,null
)->>'outcome','invalid_input','malformed repair input is rejected before writes');
reset role;

set local role provena_worker;
select is(private.register_candidate_import_workflow(
  null,null,null,null,null,null
)->>'outcome','stale','malformed workflow registration fails closed');
select is(private.settle_candidate_import_row(
  null,null,null,null,null,null,null,null,null,null
)->>'outcome','stale','malformed row settlement fails closed');
select is(private.surface_candidate_import_results(
  null,null,null,null
)->>'outcome','stale','malformed surface work fails closed');
reset role;

set local role provena_migrator;
select is((select pg_catalog.count(*)::integer from app.imports
  where type in('candidate_csv','linkedin_urls')),0,
  'fail-closed calls append no import intent');
select is((select pg_catalog.count(*)::integer from app.outbox_events
  where event_type='provena/candidate-import.execute.requested.v1'),0,
  'fail-closed calls append no Candidate Import outbox event');
reset role;

select * from finish();
rollback;
