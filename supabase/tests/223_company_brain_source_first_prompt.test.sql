begin;
select plan(7);

select is((select minimum_runtime_revision from app.schema_revisions where revision='20261018184351'),'20261018084503','source-first writing preserves the native transport runtime floor');
select is((select version_number from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000006'),6,'source-first writing has its own immutable version');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000006'),'a14360f6e3647e0125f204fe124cb146bcdc2caee7c2c5aff971c4b61252dab2','source-first template matches its reviewed hash');
select is((select output_schema_json from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000006'),(select output_schema_json from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000005'),'source-first writing leaves the native nine-section response schema unchanged');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000005'),'99e587ed72545db3c956c086ec81772be73ef6bfa3528e828fa320e491081850','the prior source-coherent template stays immutable');
select ok((select activated_at is null and retired_at is null and model_default='gpt-6-astra' and reasoning_effort='high' from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000006'),'the new strong-model prompt is an inactive seed');
select is((select count(*)::integer from app.ai_prompt_versions where capability='company_brain_generation' and activated_at is not null and retired_at is null),1,'source-first seeding does not change the active prompt');

select * from finish();
rollback;
