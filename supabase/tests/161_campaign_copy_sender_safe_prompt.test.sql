-- New machine drafting prompt is inert until an environment-owned activation.
begin;
select plan(5);
select is((select count(*)::integer from app.ai_prompt_versions
 where id='c6000000-0000-4000-8000-000000000002'
 and capability='campaign_copy_generation' and version_number=2
 and provider='openai' and model_default='gpt-5.6-luna'
 and activated_at is null and retired_at is null),1,
 'campaign copy v2 is seeded inactive with the existing provider/model');
select ok((select newer.output_schema_json=older.output_schema_json
 and newer.schema_hash=older.schema_hash
 and newer.schema_hash='8d5991f5ea37a1883aa9b23f67cfe1a5e70f0b6167c3e61c8a94b43b4c3ab3e3'
 and pg_catalog.encode(extensions.digest(pg_catalog.convert_to(newer.output_schema_json::text,'UTF8'),'sha256'),'hex')=newer.schema_hash
 from app.ai_prompt_versions newer cross join app.ai_prompt_versions older
 where newer.id='c6000000-0000-4000-8000-000000000002' and older.id='c6000000-0000-4000-8000-000000000001'),
 'the response schema is unchanged and its reviewed hash is truthful');
select is((select pg_catalog.encode(extensions.digest(pg_catalog.convert_to(prompt_template,'UTF8'),'sha256'),'hex')
 from app.ai_prompt_versions where id='c6000000-0000-4000-8000-000000000002'),
 'b47bfcb9cc5a605b7215e66d8417be38aed497a6e342749368415c59f4b44da7',
 'the immutable sender-safe instructions match the reviewed local inventory');
select is((select pg_catalog.array_agg(id order by id) from app.ai_prompt_versions
 where capability='campaign_copy_generation' and activated_at is not null and retired_at is null),
 array['c6000000-0000-4000-8000-000000000001'::uuid],
 'seeding v2 does not change the active prompt selected for new intent');
select ok(exists(select 1 from app.schema_revisions where revision='20260921090000'
 and minimum_runtime_revision='20260920150000'),
 'inactive prompt seeding does not raise the runtime floor');
select * from finish();
rollback;
