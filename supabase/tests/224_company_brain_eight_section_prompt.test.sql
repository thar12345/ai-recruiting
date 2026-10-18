begin;
select plan(7);

select is((select minimum_runtime_revision from app.schema_revisions where revision='20261018185034'),'20261018084503','eight-section writing preserves the native transport runtime floor');
select is((select version_number from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000007'),7,'eight-section writing has its own immutable version');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000007'),'837fbb6e6f7effb33ff4efc821641b926e73fad2d5096d0aaddbb78a053465d3','eight-section template matches its reviewed hash');
select is((select output_schema_json from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000007'),(select output_schema_json from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000006'),'eight-section writing leaves the native nine-section response schema unchanged');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000006'),'a14360f6e3647e0125f204fe124cb146bcdc2caee7c2c5aff971c4b61252dab2','the prior source-coherent template stays immutable');
select ok((select activated_at is null and retired_at is null and model_default='gpt-6-astra' and reasoning_effort='high' from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000007'),'the new strong-model prompt is an inactive seed');
select is((select count(*)::integer from app.ai_prompt_versions where capability='company_brain_generation' and activated_at is not null and retired_at is null),1,'eight-section seeding does not change the active prompt');

select * from finish();
rollback;
