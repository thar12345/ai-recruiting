-- PRO-512: prompt v26 goes with a smaller chat input. It keeps v25's schema,
-- model and reasoning effort, names jobDescriptionCut in the input paragraph,
-- and changes no other paragraph; it retires v25 and leaves the runtime floor
-- where v25 put it.
begin;

select plan(7);

select is(
  (select prompt_row.id::text || ':' || prompt_row.version_number::text
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.activated_at is not null and prompt_row.retired_at is null),
  'c7000000-0000-4000-8000-000000000026:26',
  'chat prompt v26 is the one active sourcing chat prompt'
);

select ok(
  exists (
    select 1 from app.ai_prompt_versions as prompt_row
    where prompt_row.id = 'c7000000-0000-4000-8000-000000000025'
      and prompt_row.capability = 'sourcing_chat_turn'
      and prompt_row.activated_at is not null and prompt_row.retired_at is not null
  ),
  'the reviewed v25 prompt is retired, not deleted, by the v26 that follows it'
);

select ok(
  (select v26.output_schema_json = v25.output_schema_json
      and v26.schema_hash = v25.schema_hash
      and v26.model_default = v25.model_default
      and v26.reasoning_effort = v25.reasoning_effort
      and v26.provider = v25.provider
    from app.ai_prompt_versions as v26, app.ai_prompt_versions as v25
    where v26.capability = 'sourcing_chat_turn' and v26.version_number = 26
      and v25.capability = 'sourcing_chat_turn' and v25.version_number = 25),
  'chat prompt v26 keeps v25''s schema, provider, model and effort'
);

select is(
  (select v26.model_default || ':' || v26.reasoning_effort
    from app.ai_prompt_versions as v26
    where v26.capability = 'sourcing_chat_turn' and v26.version_number = 26),
  'gpt-6-sol:medium',
  'chat prompt v26 runs gpt-6-sol at medium effort'
);

select ok(
  (select v26.prompt_template like '%jobDescriptionCut%'
      and v25.prompt_template not like '%jobDescriptionCut%'
    from app.ai_prompt_versions as v26, app.ai_prompt_versions as v25
    where v26.capability = 'sourcing_chat_turn' and v26.version_number = 26
      and v25.capability = 'sourcing_chat_turn' and v25.version_number = 25),
  'only v26 names jobDescriptionCut, the key that selects the smaller input'
);

select is(
  (select pg_catalog.array_length(
      pg_catalog.regexp_split_to_array(v26.prompt_template, E'\n\n'), 1)
    - pg_catalog.array_length(
      pg_catalog.regexp_split_to_array(v25.prompt_template, E'\n\n'), 1)
    from app.ai_prompt_versions as v26, app.ai_prompt_versions as v25
    where v26.capability = 'sourcing_chat_turn' and v26.version_number = 26
      and v25.capability = 'sourcing_chat_turn' and v25.version_number = 25),
  0,
  'chat prompt v26 has the same number of paragraphs as v25'
);

select ok(
  exists (
    select 1 from app.schema_revisions as revision
    where revision.revision = '20261104210400'
      and revision.minimum_runtime_revision = '20261101021046'
      and revision.release_sha is null
  ),
  'the v26 revision keeps the runtime floor at v25''s'
);

select * from finish();
rollback;
