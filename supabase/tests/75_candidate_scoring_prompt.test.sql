begin;
select plan(17);
set local role provena_migrator;

select is((select version_number from app.ai_prompt_versions
  where id='a5080000-0000-4000-8000-000000000002'),2,
  'the corrected prompt is a new immutable version');
select is((select schema_hash from app.ai_prompt_versions
  where id='a5080000-0000-4000-8000-000000000002'),
  (select schema_hash from app.ai_prompt_versions
  where id='a5080000-0000-4000-8000-000000000001'),
  'the evidence output schema stays unchanged');
select is((select prompt_template_checksum from app.sourcing_scoring_cost_policies
  where version_number=2),(select private.strategy_sha256(prompt_template)
  from app.ai_prompt_versions where id='a5080000-0000-4000-8000-000000000002'),
  'the new cost policy pins the exact revised template');
select ok((select prompt_template like '%Evidence MUST NOT be empty%'
  and prompt_template like '%set every cited valueJson to JSON null%'
  and prompt_template like '%Evidence MUST be []%'
  and prompt_template like '%exact label%'
  from app.ai_prompt_versions where id='a5080000-0000-4000-8000-000000000002'),
  'the prompt states unknown, not-applicable and reason grounding rules');
select is((select pg_catalog.to_jsonb(policy)-'id'-'version_number'
  -'prompt_version_id'-'prompt_template_checksum'-'created_at'-'activated_at'-'retired_at'
  from app.sourcing_scoring_cost_policies policy where version_number=2),
  (select pg_catalog.to_jsonb(policy)-'id'-'version_number'
  -'prompt_version_id'-'prompt_template_checksum'-'created_at'-'activated_at'-'retired_at'
  from app.sourcing_scoring_cost_policies policy where version_number=1),
  'model, schema, rates, settings and conservative reservation are unchanged');
select ok((select activated_at is null and retired_at is null
  from app.ai_prompt_versions where id='a5080000-0000-4000-8000-000000000002'),
  'migration does not activate the prompt');
select ok((select activated_at is null and retired_at is null
  from app.sourcing_scoring_cost_policies where version_number=2),
  'migration does not activate the cost policy');
select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-10-v2',1,1,100,17600),
  'inactive policy cannot authorize a paid Search');
select throws_ok($$update app.sourcing_scoring_cost_policies
  set retired_at=transaction_timestamp(),activated_at=transaction_timestamp()
  where version_number=2$$,'55000',
  'Candidate-scoring policy content and lifecycle are immutable.',
  'an inactive policy cannot activate and retire in one write');
select throws_ok($$update app.sourcing_scoring_cost_policies
  set maximum_input_tokens=32000 where version_number=2$$,'55000',
  'Candidate-scoring policy content and lifecycle are immutable.',
  'even inactive cost content cannot be rewritten');
select lives_ok($$update app.sourcing_scoring_cost_policies
  set retired_at=transaction_timestamp() where version_number=1;
  update app.sourcing_scoring_cost_policies
  set activated_at=transaction_timestamp() where version_number=2$$,
  'an operator can retire the old policy and activate its successor');
select ok(not private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-10-v2',1,1,100,17600),
  'policy activation alone cannot bypass the prompt gate');
update app.ai_prompt_versions set retired_at=transaction_timestamp()
where capability='candidate_scoring' and activated_at is not null and retired_at is null;
update app.ai_prompt_versions set activated_at=transaction_timestamp()
where id='a5080000-0000-4000-8000-000000000002';
select ok(private.sourcing_scoring_policy_is_ready(
  'openai-gpt-5.6-terra-2026-09-10-v2',1,1,100,17600),
  'exact activated prompt and policy allow the original reservation');
select throws_ok($$update app.sourcing_scoring_cost_policies
  set retired_at=null where version_number=1$$,'55000',
  'Candidate-scoring policy content and lifecycle are immutable.',
  'retirement cannot be reversed');
select throws_ok($$update app.sourcing_scoring_cost_policies
  set activated_at=activated_at+interval '1 second' where version_number=2$$,
  '55000','Candidate-scoring policy content and lifecycle are immutable.',
  'activation timestamp cannot change');
select throws_ok($$delete from app.sourcing_scoring_cost_policies
  where version_number=2$$,'55000','Candidate-scoring policies cannot be deleted.',
  'policy history cannot be deleted');
select ok(not pg_catalog.has_table_privilege('provena_web',
  'app.sourcing_scoring_cost_policies','UPDATE')
  and not pg_catalog.has_table_privilege('provena_worker',
  'app.sourcing_scoring_cost_policies','UPDATE'),
  'runtime roles cannot activate or mutate scoring policies');

select * from finish();
rollback;
