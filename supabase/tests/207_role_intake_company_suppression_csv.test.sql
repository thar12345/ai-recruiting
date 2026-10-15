begin;
select no_plan();
select ok(exists (select 1 from app.schema_revisions where revision = '20261014175208' and minimum_runtime_revision = '20261013221715'), 'CSV intake records an additive revision');

create temporary table csv_doors(signature text);
insert into csv_doors values
('private.create_role_draft_with_company_and_suppressions(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid,jsonb)'),
('private.preflight_create_role_draft_with_company_suppressions(uuid,uuid,text,uuid,text,text,text,text,text,text,text,text,text,smallint,uuid,uuid,jsonb)');
select ok(not exists (select 1 from csv_doors where pg_catalog.to_regprocedure(signature) is null), 'CSV doors exist');
select ok(not exists (select 1 from csv_doors where not pg_catalog.has_function_privilege('provena_web', signature, 'EXECUTE')), 'web can invoke CSV doors');
select ok(not exists (select 1 from csv_doors cross join pg_catalog.unnest(array['public','anon','authenticated','service_role','authenticator','supabase_auth_admin','provena_worker','provena_backup','provena_dataset_reader']) as roles(name) where pg_catalog.has_function_privilege(name, signature, 'EXECUTE')), 'API worker and backup roles cannot invoke CSV doors');
select ok(not exists (select 1 from csv_doors join pg_catalog.pg_proc as proc on proc.oid = pg_catalog.to_regprocedure(signature) where not proc.prosecdef or proc.proowner <> 'provena_migrator'::pg_catalog.regrole or proc.proconfig <> array['search_path=""']::text[]), 'CSV doors are empty-path migrator definers');

insert into auth.users(id) values ('00000000-0000-4000-8000-000000018801');
set local role provena_migrator;
insert into app.members(id,auth_user_id,email,display_name) values ('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801','csv-cpl@example.test','Synthetic CPL');
insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
('00000000-0000-4000-8000-000000018821','CSV Company','csv-company','America/Toronto','00000000-0000-4000-8000-000000018811'),
('00000000-0000-4000-8000-000000018822','Other CSV Company','other-csv-company','America/Toronto','00000000-0000-4000-8000-000000018811');
reset role;

create function pg_temp.csv_entries() returns jsonb language sql as $function$
select '[{"displayName":"Synthetic Email","identifiers":[{"kind":"email","rawValue":"csv+client@example.test","normalizedValue":"csv@example.test"}]},{"displayName":"Synthetic LinkedIn","identifiers":[{"kind":"linkedin_url","rawValue":"https://www.linkedin.com/in/csv-person/","normalizedValue":"linkedin.com/in/csv-person"}]}]'::jsonb
$function$;
create function pg_temp.csv_create(entries jsonb, key uuid, mode text default 'existing', company uuid default '00000000-0000-4000-8000-000000018821', member_id uuid default '00000000-0000-4000-8000-000000018811', training_use text default 'denied')
returns table(outcome text,role_id uuid,company_id uuid,role_brain_id uuid,job_description_version_id uuid,was_replayed boolean)
language sql as $function$
select * from private.create_role_draft_with_company_and_suppressions(member_id,'00000000-0000-4000-8000-000000018801',mode,company,case when mode='new' then 'Inline CSV Company' end,null,case when mode='new' then training_use end,'Synthetic CSV Role',null,null,'none',null,null,null,null,3::smallint,key,'00000000-0000-4000-8000-000000018891',entries)
$function$;
create function pg_temp.csv_preflight(entries jsonb, key uuid, mode text default 'existing', training_use text default null)
returns table(outcome text,role_id uuid,company_id uuid,role_brain_id uuid,job_description_version_id uuid,was_replayed boolean)
language sql as $function$
select * from private.preflight_create_role_draft_with_company_suppressions('00000000-0000-4000-8000-000000018811','00000000-0000-4000-8000-000000018801',mode,case when mode='existing' then '00000000-0000-4000-8000-000000018821'::uuid end,case when mode='new' then 'Inline CSV Company' end,null,training_use,'Synthetic CSV Role',null,null,'none',null,null,3::smallint,key,'00000000-0000-4000-8000-000000018891',entries)
$function$;

grant provena_web to postgres with inherit false, set true;
set local role provena_web;
select is((select outcome from pg_temp.csv_create('[{"displayName":"Synthetic Person","identifiers":[{"kind":"email","rawValue":"person@example.test","normalizedValue":"wrong@example.test"}]}]','00000000-0000-4000-8000-000000018839')), 'invalid_request', 'the SQL boundary refuses noncanonical identifier values');
select is((select outcome from pg_temp.csv_create('[{"displayName":"Synthetic Person","identifiers":[{"kind":"email","rawValue":"person@example.test","normalizedValue":"person@example.test"},{"kind":"email","rawValue":"other@example.test","normalizedValue":"other@example.test"}]}]','00000000-0000-4000-8000-000000018839')), 'invalid_request', 'the SQL boundary refuses duplicate identifier kinds');
select is((select outcome from pg_temp.csv_preflight(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018831')), 'ready', 'preflight permits valid imports');
select is((select outcome from pg_temp.csv_create(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018831')), 'created', 'creates a role with both identifier forms');
select is((select outcome from pg_temp.csv_create(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018831')), 'replayed', 'same intent replays');
select is((select outcome from pg_temp.csv_preflight(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018831')), 'replayed', 'same import preflight replays');
select is((select outcome from pg_temp.csv_create('[]','00000000-0000-4000-8000-000000018831')), 'idempotency_conflict', 'removing CSV on retry is refused');
select is((select outcome from pg_temp.csv_preflight('[]','00000000-0000-4000-8000-000000018831')), 'idempotency_conflict', 'preflight detects removed CSV');
select is((select outcome from pg_temp.csv_create(pg_temp.csv_entries() -> 0 || '[]'::jsonb,'00000000-0000-4000-8000-000000018831')), 'idempotency_conflict', 'changing rows on retry is refused');
select is((select outcome from pg_temp.csv_create(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018832')), 'created', 'duplicate suppression entries can be reused for another role');
select is((select outcome from pg_temp.csv_create(pg_temp.csv_entries() || '[{"displayName":"Invalid","identifiers":[]}]','00000000-0000-4000-8000-000000018833')), 'invalid_request', 'bad later row refuses whole import');
select is((select outcome from pg_temp.csv_create(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018834','existing','00000000-0000-4000-8000-000000018821','00000000-0000-4000-8000-000000018899')), 'actor_forbidden', 'invalid actor pair is refused');
select is((select outcome from pg_temp.csv_create(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018835','new',null)), 'created', 'inline Company receives the import');
select is((select outcome from pg_temp.csv_create(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018835','new',null,'00000000-0000-4000-8000-000000018811','allowed')), 'idempotency_conflict', 'CSV replay cannot change the Company opt-in');
select is((select outcome from pg_temp.csv_preflight(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018835','new','allowed')), 'idempotency_conflict', 'CSV preflight refuses a changed opt-in');
select is((select outcome from pg_temp.csv_preflight(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018835','new','denied')), 'replayed', 'CSV preflight preserves the original opt-in');
select is((select outcome from pg_temp.csv_preflight(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018838','new',null)), 'invalid_request', 'CSV preflight requires the Company opt-in');
select is((select outcome from pg_temp.csv_preflight(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018838','new','unknown')), 'invalid_request', 'CSV preflight refuses an unknown opt-in');
select is((select outcome from pg_temp.csv_create(pg_temp.csv_entries(),'00000000-0000-4000-8000-000000018838','new',null,'00000000-0000-4000-8000-000000018811',null)), 'invalid_request', 'CSV creation requires the Company opt-in');
select is((select outcome from pg_temp.csv_create('[]','00000000-0000-4000-8000-000000018836')), 'created', 'optional no-upload path works');
reset role;
select is((select count(*)::integer from app.company_suppressions where company_id = '00000000-0000-4000-8000-000000018821'),2,'replay and duplicate rows do not create extra suppressions');
select is((select count(*)::integer from app.company_suppressions where company_id = '00000000-0000-4000-8000-000000018822'),0,'other Company list is untouched');
select is((select count(*)::integer from app.roles where company_id = '00000000-0000-4000-8000-000000018821'),3,'failed CSV leaves no extra role');
select is((select count(*)::integer from app.idempotency_records where idempotency_key = '00000000-0000-4000-8000-000000018833'),0,'failed CSV leaves no receipt');
select ok((select pg_catalog.bool_and(reason = 'client_dnc' and source_type = 'manual_add' and is_active) from app.company_suppressions where company_id = '00000000-0000-4000-8000-000000018821'), 'imported entries are active client DNC suppressions');
select is((select count(*)::integer from app.company_suppressions as suppression join app.companies as company on company.id=suppression.company_id where company.name='Inline CSV Company'),2,'inline Company list persists both entries');
select is((select policy.training_use from app.company_data_use_policies as policy join app.companies as company on company.current_data_use_policy_id=policy.id where company.name='Inline CSV Company'), 'denied', 'CSV creation persists the explicit Company opt-in');
select ok((select response_json ? 'suppressionHash' from app.idempotency_records where scope='role.create_draft' and idempotency_key='00000000-0000-4000-8000-000000018831'),'receipt binds CSV hash');

set local role provena_migrator;
create function pg_temp.refuse_csv_entry() returns trigger language plpgsql as $function$
begin
  if new.display_name = 'Synthetic Refusal' then
    raise exception using errcode = 'PDC01', message = 'Synthetic refusal';
  end if;
  return new;
end
$function$;
create trigger synthetic_csv_refusal before insert on app.company_suppressions for each row execute function pg_temp.refuse_csv_entry();
set local role provena_web;
select is((select outcome from pg_temp.csv_create('[{"displayName":"Synthetic First","identifiers":[{"kind":"email","rawValue":"first@example.test","normalizedValue":"first@example.test"}]},{"displayName":"Synthetic Refusal","identifiers":[{"kind":"email","rawValue":"refusal@example.test","normalizedValue":"refusal@example.test"}]}]', '00000000-0000-4000-8000-000000018837')), 'invalid_request', 'a failure during later suppression persistence refuses the import');
reset role;
select is((select count(*)::integer from app.company_suppressions where company_id='00000000-0000-4000-8000-000000018821'),2,'later persistence failure rolls back earlier suppression entries');
select is((select count(*)::integer from app.roles where company_id='00000000-0000-4000-8000-000000018821'),3,'later persistence failure rolls back the new role');
select is((select count(*)::integer from app.idempotency_records where idempotency_key='00000000-0000-4000-8000-000000018837'),0,'later persistence failure rolls back the receipt');
select * from finish();
rollback;
