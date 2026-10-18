begin;
select plan(7);

select is((select minimum_runtime_revision from app.schema_revisions where revision='20261018213944'),'20261018084503','source-coherent bullet writing preserves the native transport runtime floor');
select is((select version_number from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000008'),8,'source-coherent bullet writing has its own immutable version');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000008'),'67b1d11ee41150708cba345235023d60624331e579d3e58ac9c03dde7bc1d164','source-coherent bullet template matches its reviewed hash');
select is((select output_schema_json from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000008'),(select output_schema_json from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000007'),'source-coherent bullet writing leaves the native nine-section response schema unchanged');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000007'),'837fbb6e6f7effb33ff4efc821641b926e73fad2d5096d0aaddbb78a053465d3','the prior source-coherent template stays immutable');
select ok((select activated_at is null and retired_at is null and model_default='gpt-6-astra' and reasoning_effort='high' from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000008'),'the new strong-model prompt is an inactive seed');
select is((select count(*)::integer from app.ai_prompt_versions where capability='company_brain_generation' and activated_at is not null and retired_at is null),1,'source-coherent bullet seeding does not change the active prompt');

select * from finish();
rollback;
