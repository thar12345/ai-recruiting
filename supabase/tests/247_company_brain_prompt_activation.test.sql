begin;
select plan(9);

select is((select minimum_runtime_revision from app.schema_revisions where revision='20261030230359'), '20261030202059', 'activation preserves the compatible V2 runtime floor');
select is((select version_number from app.ai_prompt_versions where capability='company_brain_generation' and activated_at is not null and retired_at is null), 8, 'new Company Brain jobs use the reviewed native research prompt');
select ok((select activated_at is not null and retired_at is not null from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000001'), 'v1 history is retired rather than deleted');
select ok((select provider='openai' and model_default='gpt-6-astra' and reasoning_effort='high' from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000008'), 'activation retains the reviewed strong model and high reasoning');
select is((select schema_hash from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000008'), 'd7497c1d6cc05c9f1ad2cf2f442c77b92cc757c722065e7a965c26e91b01676a', 'the reviewed schema hash is unchanged');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(output_schema_json::text,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000008'), 'd7497c1d6cc05c9f1ad2cf2f442c77b92cc757c722065e7a965c26e91b01676a', 'stored schema bytes match the reviewed hash');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000008'), '67b1d11ee41150708cba345235023d60624331e579d3e58ac9c03dde7bc1d164', 'stored template bytes match the reviewed hash');
select is((select count(*)::integer from app.ai_prompt_versions where capability='company_brain_generation' and version_number between 2 and 7 and activated_at is null and retired_at is null), 6, 'intermediate research prompts remain inactive and immutable');
select is((select count(*)::integer from app.ai_prompt_versions where capability='company_brain_generation' and activated_at is not null and retired_at is null), 1, 'activation leaves exactly one active Company Brain prompt');

select * from finish();
rollback;
