begin;
select plan(11);

select ok(exists (select 1 from app.schema_revisions where revision='20261030202059' and minimum_runtime_revision='20261030202059' and release_sha is null), 'inactive editorial seed shares the consolidated runtime boundary');
select is((select count(*)::integer from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000003' and capability='company_brain_generation' and version_number=3 and provider='openai' and model_default='gpt-6-astra' and reasoning_effort='high' and activated_at is null and retired_at is null),1,'reviewed editorial prompt is seeded inactive with unchanged model and effort');
select ok((select current_prompt.output_schema_json=previous_prompt.output_schema_json and current_prompt.schema_hash=previous_prompt.schema_hash from app.ai_prompt_versions as current_prompt cross join app.ai_prompt_versions as previous_prompt where current_prompt.id='a3000000-0000-4000-8000-000000000003' and previous_prompt.id='a3000000-0000-4000-8000-000000000002'),'editorial version preserves the exact structured research schema');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000003'),'cb6836074dbb8f9a5cf65a05c4db2f99b7b70631dc3f69d70535bbcada3a8c7b','editorial template matches the reviewed content hash');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex') from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000002'),'9f3a1ca3c3026fdb956bd27fff22de7531ea3a40a560b0f6662909cedf63e4aa','the previous immutable research prompt is unchanged');
select ok((select activated_at is null and retired_at is null from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000002'),'the previous inactive seed remains inactive');
select ok((select activated_at is not null and retired_at is not null from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000001'),'the original prompt remains retained after reviewed activation');
select is((select count(*)::integer from app.ai_prompt_versions where capability='company_brain_generation' and activated_at is not null and retired_at is null),1,'seeding does not activate another research prompt');
select is((select count(*)::integer from app.ai_prompt_versions as prompt cross join lateral pg_catalog.jsonb_object_keys(prompt.output_schema_json -> 'properties') as field where prompt.id='a3000000-0000-4000-8000-000000000003'),9,'the same nine research sections remain');
select is((select pg_catalog.split_part(prompt_template,E'\n\n',2) from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000003'),(select pg_catalog.split_part(prompt_template,E'\n\n',2) from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000002'),'identity disambiguation and untrusted-content instructions are unchanged');
select is((select pg_catalog.split_part(prompt_template,E'\n\n',5) from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000003'),(select pg_catalog.split_part(prompt_template,E'\n\n',5) from app.ai_prompt_versions where id='a3000000-0000-4000-8000-000000000002'),'source authority and material claim qualifications are unchanged');

select * from finish();
rollback;
