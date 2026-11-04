begin;
select plan(5);
select is((select minimum_runtime_revision from app.schema_revisions where revision='20261030230042'), '20261030202059', 'prompt-switch settlement preserves the V2 runtime floor');
select ok(exists(select 1 from pg_catalog.pg_proc where oid='private.claim_company_brain_generation_unfiltered(uuid,uuid,uuid,integer,text)'::pg_catalog.regprocedure and proowner='provena_migrator'::pg_catalog.regrole and prosecdef and proconfig=array['search_path=""']::text[]), 'the underlying claim retains migrator ownership and its empty search path');
select ok(pg_catalog.has_function_privilege('provena_worker','private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)','EXECUTE'), 'workers retain the filtered Company Brain claim door');
select ok(not pg_catalog.has_function_privilege('provena_web','private.claim_company_brain_generation(uuid,uuid,uuid,integer,text)','EXECUTE'), 'web cannot claim provider work');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.claim_company_brain_generation_unfiltered(uuid,uuid,uuid,integer,text)','EXECUTE'), 'workers cannot bypass the filtered claim door');
select * from finish();
rollback;
