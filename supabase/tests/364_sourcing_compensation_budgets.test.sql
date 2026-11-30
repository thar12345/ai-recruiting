begin;
select no_plan();

create function pg_temp.pay_policy() returns jsonb language sql immutable as $fn$
 select '{"budgets":[{"basis":"total","currency":"CAD","period":"annual","min":200000,"max":250000}],"source":"search_override","roleBrainVersionId":null}'::jsonb;
$fn$;

set local role provena_migrator;

select has_column('app','sourcing_runs','compensation_policy_json','searches retain the confirmed pay policy');
select has_column('app','autonomous_sourcing_cycles','compensation_policy_json','cycles retain the pinned role pay policy');
select ok(private.sourcing_compensation_policy_is_valid(null),'historical absent policy remains compatible');
select ok(private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()),'explicit annual total budget is valid');
select ok(not private.sourcing_compensation_policy_is_valid('[]'::jsonb),'a list cannot be a pay policy');
select ok(not private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()||'{"source":null}'::jsonb),'null policy source is invalid');
select ok(not private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()||'{"source":"disabled"}'::jsonb),'disabled policy cannot carry an amount');
select ok(not private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()||'{"unexpected":1}'::jsonb),'unrecognized policy keys are refused');
select ok(not private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()||'{"budgets":[{"basis":"total","currency":"CAD","period":"monthly","min":200000,"max":250000}]}'::jsonb),'monthly pay cannot be compared as annual');
select ok(not private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()||'{"budgets":[{"basis":"total","currency":"CAD","period":"annual","min":300000,"max":250000}]}'::jsonb),'reversed bounds are refused');
select ok(not private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()||'{"budgets":[{"basis":"total","currency":"CAD","period":"annual","min":null,"max":null}]}'::jsonb),'an unbounded interval cannot be a pay cap');
select ok(not private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()||'{"budgets":[{"basis":"total","currency":"CAD","period":"annual","min":0.5,"max":250000}]}'::jsonb),'fractional units are refused');
select ok(not private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()||'{"budgets":[{"basis":null,"currency":"CAD","period":"annual","min":null,"max":250000}]}'::jsonb),'null pay basis is refused');
select ok(not private.sourcing_compensation_policy_is_valid(pg_temp.pay_policy()||pg_catalog.jsonb_build_object('budgets',(pg_temp.pay_policy()->'budgets')||(pg_temp.pay_policy()->'budgets'))),'duplicate pay bases are refused');
select ok(private.sourcing_compensation_policy_is_valid('{"budgets":[],"source":"unresolved","roleBrainVersionId":null}'::jsonb),'unresolved budget leaves sourcing available');
select is(private.sourcing_compensation_budget_from_text('CAD 200k–250k annual total comp'),'{"basis":"total","currency":"CAD","period":"annual","min":200000,"max":250000}'::jsonb,'explicit annual total text is normalized');
select is(private.sourcing_compensation_budget_from_text('CAD 200–250k annual total comp'),'{"basis":"total","currency":"CAD","period":"annual","min":200000,"max":250000}'::jsonb,'shared thousands suffix applies to both endpoints');
select is(private.sourcing_compensation_budget_from_text('OTE CAD 190k base per year'),'{"basis":"base","currency":"CAD","period":"annual","min":null,"max":190000}'::jsonb,'OTE cannot shadow a recognized currency');
select is(private.sourcing_compensation_budget_from_text('$200k–250k annual total comp'),null::jsonb,'ambiguous currency leaves the budget unresolved');
select is(private.sourcing_compensation_budget_from_text('CAD 200k–250k total comp'),null::jsonb,'missing pay period leaves the budget unresolved');
select is(private.sourcing_compensation_budget_from_text('CAD 190k base and USD 250k total per year'),null::jsonb,'multiple currencies cannot become one cap');
select is(private.sourcing_compensation_budget_from_text('CAD 200k base and total per year'),null::jsonb,'ambiguous base and total wording stays unresolved');
select ok(not private.candidate_compensation_is_above_budget('36400000-0000-4000-8000-000000000001'::uuid,pg_temp.pay_policy()),'an absent estimate can never hide a candidate');
select ok(not pg_catalog.has_function_privilege('provena_web','private.candidate_compensation_is_above_budget(uuid,jsonb)','execute'),'raw snapshot comparison is private');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.role_compensation_policy(uuid)','execute'),'role policy helper is private');
select ok(pg_catalog.has_function_privilege('provena_web','private.load_sourcing_compensation_policy(uuid,uuid,uuid,uuid)','execute'),'web can read a scoped search policy');
select ok(not pg_catalog.has_function_privilege('provena_worker','private.load_sourcing_compensation_policy(uuid,uuid,uuid,uuid)','execute'),'worker cannot use the Member read door');
select ok(not pg_catalog.has_function_privilege('anon','private.load_sourcing_compensation_policy(uuid,uuid,uuid,uuid)','execute'),'anonymous callers cannot read pay policy');
select is((select outcome from private.load_sourcing_compensation_policy('36400000-0000-4000-8000-000000000001','36400000-0000-4000-8000-000000000002','36400000-0000-4000-8000-000000000003','36400000-0000-4000-8000-000000000004')),'actor_forbidden','unrecognized actor cannot read a role search');
select ok(pg_catalog.strpos(pg_catalog.pg_get_functiondef('private.load_sourcing_run_results_filtered_page(uuid,uuid,uuid,uuid,integer,integer,text,text,text,text,uuid,text)'::regprocedure),'above_budget')>0,'grouping happens in the authoritative results door');
reset role;
select * from finish();
rollback;
