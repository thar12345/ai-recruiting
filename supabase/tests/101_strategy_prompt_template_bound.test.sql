-- PRO-216: every seeded Strategy prompt template fits the rule its worker
-- input loader applies (`strategyPromptTemplateMaximumCodePoints` in
-- packages/application/src/strategy-prompt-template.ts), so seeding a prompt
-- no worker could claim fails here, and both reviewed failure doors accept the
-- loader's closed cause. Synthetic identifiers only; no provider call.
begin;

select plan(9);

select ok(
  exists (
    select 1 from app.schema_revisions
    where revision = '20260913200000'
      and minimum_runtime_revision = '20260908022000'
  ),
  'the input-invalid cause preserves the runtime compatibility floor'
);

select is(
  (
    select pg_catalog.array_agg(distinct capability order by capability)
    from app.ai_prompt_versions
    where capability like 'strategy\_%'
  ),
  array[
    'strategy_agent_response', 'strategy_expansion',
    'strategy_feedback_review', 'strategy_generation'
  ]::text[],
  'the guard reads every seeded Strategy prompt capability the loaders claim'
);

select is(
  (
    select pg_catalog.count(*)
    from app.ai_prompt_versions
    where capability like 'strategy\_%'
      and pg_catalog.char_length(prompt_template) > 64000
  ),
  0::bigint,
  'no seeded Strategy prompt template exceeds the 64000 code point loader bound'
);

select is(
  (
    select pg_catalog.count(*)
    from app.ai_prompt_versions
    where capability like 'strategy\_%'
      and (
        pg_catalog.char_length(prompt_template) < 1
        or prompt_template ~ '^[[:space:]]'
        or prompt_template ~ '[[:space:]]$'
        or prompt_template is distinct from normalize(prompt_template, NFC)
      )
  ),
  0::bigint,
  'every seeded Strategy prompt template is non-empty, trimmed and NFC'
);

grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;

select results_eq(
  $$
    select outcome from private.fail_strategy_generation(
      'a2160000-0000-4000-9000-000000000001'::uuid,
      'a2160000-0000-4000-9000-000000000002'::uuid,
      'a2160000-0000-4000-9000-000000000003'::uuid,
      'strategy_input_invalid', false, 0, 0, 'unknown', null
    )
  $$,
  $$ values ('claim_lost'::text) $$,
  'the generation failure door accepts strategy_input_invalid as non-retryable'
);

select throws_ok(
  $$
    select * from private.fail_strategy_generation(
      'a2160000-0000-4000-9000-000000000001'::uuid,
      'a2160000-0000-4000-9000-000000000002'::uuid,
      'a2160000-0000-4000-9000-000000000003'::uuid,
      'strategy_input_invalid', true, 0, 0, 'unknown', null
    )
  $$,
  '22023',
  'Strategy generation failure input is invalid.',
  'the generation failure door never retries strategy_input_invalid'
);

select results_eq(
  $$
    select outcome from private.fail_strategy_agent_turn(
      'a2160000-0000-4000-9000-000000000004'::uuid,
      'a2160000-0000-4000-9000-000000000005'::uuid,
      'a2160000-0000-4000-9000-000000000006'::uuid,
      'strategy_input_invalid', false, 0, 0, 'unknown', null
    )
  $$,
  $$ values ('claim_lost'::text) $$,
  'the agent failure door accepts strategy_input_invalid as non-retryable'
);

select throws_ok(
  $$
    select * from private.fail_strategy_agent_turn(
      'a2160000-0000-4000-9000-000000000004'::uuid,
      'a2160000-0000-4000-9000-000000000005'::uuid,
      'a2160000-0000-4000-9000-000000000006'::uuid,
      'strategy_input_invalid', true, 0, 0, 'unknown', null
    )
  $$,
  '22023',
  'Strategy agent failure input is invalid.',
  'the agent failure door never retries strategy_input_invalid'
);

reset role;

select hasnt_function('private', 'pro_216_patch_function',
  'the migration-local patch helper is dropped');

select * from finish();
rollback;
