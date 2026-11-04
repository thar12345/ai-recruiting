begin;
select plan(12);

select ok(exists (select 1 from app.schema_revisions where revision='20261030202059' and minimum_runtime_revision='20261030202059' and release_sha is null), 'native citation transport rejects pre-native runtime builds');
select ok((select minimum_runtime_revision > '20261030183436' from app.schema_revisions where revision='20261030202059'), 'the former JSON runtime maximum is below the new compatibility floor');
select is((select count(*)::integer from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000004' and capability='company_brain_generation' and version_number=4 and provider='openai' and model_default='gpt-6-astra' and reasoning_effort='high' and activated_at is null and retired_at is null),1,'native citation prompt is inactive with unchanged model and effort');
select is((select output_schema_json ->> 'x-provena-wire-format' from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000004'),'native-cited-sections-v1','the prompt explicitly declares its native wire format');
select ok((select (current_prompt.output_schema_json - 'x-provena-wire-format')=previous_prompt.output_schema_json from app.ai_prompt_versions as current_prompt cross join app.ai_prompt_versions as previous_prompt where current_prompt.id='a3000000-0000-4000-8000-000000000004' and previous_prompt.id='a3000000-0000-4000-8000-000000000003'),'the internal nine-section schema is unchanged');
select is((select schema_hash from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000004'),'d7497c1d6cc05c9f1ad2cf2f442c77b92cc757c722065e7a965c26e91b01676a','the wire schema matches its reviewed hash');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000004'),'c424a672a68fa380e07d0cdd24cefff51d404640dde13d2cb5cdc2b78bbf025a','the native citation template matches its reviewed hash');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000003'),'cb6836074dbb8f9a5cf65a05c4db2f99b7b70631dc3f69d70535bbcada3a8c7b','the prior editorial prompt is immutable');
select is((select count(*)::integer from app.ai_prompt_versions where capability='company_brain_generation' and version_number in (2,3,4) and activated_at is null and retired_at is null),3,'all reviewed research seeds remain inactive');
select ok((select activated_at is not null and retired_at is not null from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000001'),'the original prompt remains retained after reviewed activation');
select is((select count(*)::integer from app.ai_prompt_versions as prompt cross join lateral pg_catalog.jsonb_object_keys(prompt.output_schema_json -> 'properties') as field where prompt.id='a3000000-0000-4000-8000-000000000004'),9,'native transport preserves nine internal sections');
select is((select pg_catalog.split_part(prompt_template,E'\n\n',3) from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000004'),(select pg_catalog.split_part(prompt_template,E'\n\n',3) from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000003'),'research depth and primary-source guidance remain unchanged');

select * from finish();
rollback;
