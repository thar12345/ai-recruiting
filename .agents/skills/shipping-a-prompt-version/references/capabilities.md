# Prompt capabilities

Every row below was checked against the migrations, the contracts package, the
adapters and the tests named in it. Contents:

- Table
- Reading the table
- Migration shapes by activation mode
- Capabilities with no adapter in the tree

## Table

| Capability                             | UUID scheme (`id`)                                                    | Activation mode                                                                                                                                                                                                             | Drift or pin tests                                                                                                                                                                                                                                                 | Contracts schema file                                                                             | Adapter file                                                                             |
| -------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `sourcing_chat_turn`                   | `c7000000-0000-4000-8000-0000000000NN`, NN is the version, two digits | Shipped active. Each version retires its predecessor in the same migration.                                                                                                                                                 | `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`; active version pinned in pgTAP `140`, `150`, `151`, `152`, `153`, `154` in `supabase/tests/`                                                                                                         | `packages/contracts/src/sourcing-search-spec.ts`, `packages/contracts/src/sourcing-checklist.ts`  | `packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts`                        |
| `agent_chat_turn`                      | `d1000000-0000-4000-8000-0000000000NN`, NN is the version, two digits | Seeded inactive, one version per migration; the earlier versions stay as they are and nothing retires them. A reviewed rollout activates one with the local prompt tooling.                                                 | `scripts/database/agent-chat-prompt-drift.test.ts` and its reader `scripts/local/agent-chat-prompt-template.ts`; `reviewedLocalPrompts` entry plus its test in `scripts/local/ai-prompts.test.ts`; one pgTAP suite per version, named `_agent_chat_turn_prompt_vN` | `packages/contracts/src/agent-chat-turn.ts`                                                       | `packages/integrations/src/agent-chat/ai-sdk-agent-model.ts`                             |
| `sourcing_strategy_analysis`           | `c8000000-0000-4000-8000-0000000000NN`, NN is the version             | Shipped active as v1 in `supabase/migrations/20261021003753_sourcing_strategy_analysis_prompt_v1.sql`, the first version, so it retires nothing. A later version retires its predecessor.                                   | `scripts/database/sourcing-strategy-analysis-prompt-schema-drift.test.ts`; active row pinned in pgTAP `227` in `supabase/tests/`                                                                                                                                   | `packages/contracts/src/sourcing-strategy-analysis.ts` (its `$defs` are the checklist spec's own) | `packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts` (the analysis profile) |
| `sourcing_profile_judgement`           | `f13a0000-0000-4000-8000-0000000000NN`, NN is the version             | Shipped active. v2 retires v1 in `supabase/migrations/20260930010000_sourcing_profile_judgement_prompt_v2.sql`.                                                                                                             | No drift test. Active row pinned in `supabase/tests/155_sourcing_profile_judgement.test.sql`                                                                                                                                                                       | `packages/contracts/src/sourcing-profile-judgement.ts`                                            | `packages/integrations/src/sourcing-judgement/openai-sourcing-profile-judge.ts`          |
| `campaign_copy_generation`             | v1 `c6000000-0000-4000-8000-000000000001`, v2 `...000000000002`       | v1 shipped active. v2 is seeded inactive in `supabase/migrations/20260921090000_campaign_copy_sender_safe_prompt.sql` and needs local activation.                                                                           | `reviewedLocalPrompts` entry plus its test in `scripts/local/ai-prompts.test.ts`; `supabase/tests/161_campaign_copy_sender_safe_prompt.test.sql`                                                                                                                   | `packages/contracts/src/campaign-copy-draft.ts`                                                   | `packages/integrations/src/campaign-copy/openai-campaign-copy.ts`                        |
| `autonomous_sourcing_persona`          | `a6000000-0000-4000-8000-0000000000NN`, NN is the version, two digits | Seeded inactive as v1 in `supabase/migrations/20261119224220_autonomous_sourcing_personas.sql`, then activated by `supabase/migrations/20261120105203_activate_autonomous_sourcing_persona_prompt.sql`.                     | `reviewedLocalPrompts` entry plus its test in `scripts/local/ai-prompts.test.ts`; `supabase/tests/315_autonomous_sourcing_personas.test.sql`, `supabase/tests/320_autonomous_sourcing_persona_prompt_activation.test.sql`                                          | `packages/contracts/src/autonomous-sourcing-persona.ts`                                           | `packages/integrations/src/autonomous-sourcing/openai-persona-agent.ts`                  |
| `autonomous_sourcing_judgement`        | `a7000000-0000-4000-8000-0000000000NN`, NN is the version, two digits | Seeded inactive as v1 in `supabase/migrations/20261120034822_autonomous_sourcing_judgement.sql`, then activated by `supabase/migrations/20261120105207_activate_autonomous_sourcing_judgement_prompt.sql`.                  | `reviewedLocalPrompts` entry plus its test in `scripts/local/ai-prompts.test.ts`; `supabase/tests/317_autonomous_sourcing_judgement.test.sql`, `supabase/tests/321_autonomous_sourcing_judgement_prompt_activation.test.sql`                                       | `packages/contracts/src/autonomous-sourcing-judgement.ts`                                         | `packages/integrations/src/autonomous-sourcing/openai-profile-judge.ts`                  |
| `autonomous_sourcing_target_companies` | `a8000000-0000-4000-8000-0000000000NN`, NN is the version, two digits | Seeded inactive as v1 in `supabase/migrations/20261121065835_autonomous_sourcing_target_company_prompt.sql`, then activated by `supabase/migrations/20261121141532_activate_autonomous_sourcing_target_company_prompt.sql`. | `reviewedLocalPrompts` entry plus its test in `scripts/local/ai-prompts.test.ts`; `supabase/tests/326_autonomous_sourcing_target_company_prompt.test.sql`, `supabase/tests/328_autonomous_sourcing_target_company_prompt_activation.test.sql`                      | `packages/contracts/src/autonomous-sourcing-target-companies.ts`                                  | `packages/integrations/src/autonomous-sourcing/openai-target-company-agent.ts`           |
| `autonomous_sourcing_learning`         | `a9000000-0000-4000-8000-0000000000NN`, NN is the version, two digits | Seeded inactive as v1 in `supabase/migrations/20261121232126_autonomous_sourcing_learning_prompt.sql`. Nothing activates it, so no learning run is queued until a reviewed rollout activates it.                            | `reviewedLocalPrompts` entry plus its tests in `scripts/local/ai-prompts.test.ts`; `supabase/tests/333_autonomous_sourcing_learning_prompt.test.sql`                                                                                                               | `packages/contracts/src/autonomous-sourcing-learning-agent.ts`                                    | `packages/integrations/src/autonomous-sourcing/openai-learning-agent.ts`                 |
| `market_news_research`                 | `aa000000-0000-4000-8000-0000000000NN`, NN is the version, two digits | Seeded inactive as v1 in `supabase/migrations/20261123072852_market_news_research_prompt.sql`. Nothing activates it and no function reads it, so no research is queued until a reviewed rollout activates it.               | `reviewedLocalPrompts` entry plus its tests in `scripts/local/ai-prompts.test.ts`; `supabase/tests/344_market_news_research_prompt.test.sql`                                                                                                                       | `packages/contracts/src/market-news-research.ts`                                                  | `packages/integrations/src/market-news/openai-market-news.ts`                            |
| `reply_classification`                 | `b7000000-0000-4000-8000-000000000001`                                | Seeded inactive in `supabase/migrations/20260917010000_triage_intake_and_inbox.sql`, then activated by `supabase/migrations/20260917060000_activate_triage_reply_classification_prompt.sql`.                                | `supabase/tests/143_triage_reply_classification_prompt_activation.test.sql`                                                                                                                                                                                        | `packages/contracts/src/triage-classification.ts`                                                 | `packages/integrations/src/triage/openai-reply-classifier.ts`                            |
| `triage_submission_note`               | `b7000000-0000-4000-8000-000000000002`                                | Seeded inactive in `supabase/migrations/20260917050000_triage_decisions_and_submission.sql`, then activated by `supabase/migrations/20260917090000_activate_triage_submission_note_prompt.sql`.                             | `supabase/tests/146_triage_submission_note_prompt_activation.test.sql`                                                                                                                                                                                             | `packages/contracts/src/triage-message-draft.ts`                                                  | `packages/integrations/src/triage/openai-message-drafter.ts`                             |
| `triage_reply_draft`                   | `b7000000-0000-4000-8000-000000000003`                                | Seeded inactive in `supabase/migrations/20260917070000_triage_reply_send.sql`, then activated by `supabase/migrations/20261020142140_activate_triage_reply_draft_prompt.sql`.                                               | `reviewedLocalPrompts` entry plus its test in `scripts/local/ai-prompts.test.ts`; `supabase/tests/144_triage_reply_send.test.sql`; `supabase/tests/218_triage_reply_draft_prompt_activation.test.sql`                                                              | `packages/contracts/src/triage-message-draft.ts`                                                  | `packages/integrations/src/triage/openai-message-drafter.ts`                             |
| `role_brain_generation`                | `a2000000-0000-4000-8000-000000000001`                                | Shipped active in `supabase/migrations/20260902150000_activate_role_brain_generation.sql`.                                                                                                                                  | `localAiPromptExpectations` in `scripts/local/ai-status.ts` pins id and model                                                                                                                                                                                      | `packages/contracts/src/role-brain-generation.ts`                                                 | `packages/integrations/src/role-brain/openai-role-brain.ts`                              |
| `role_brain_weekly_diff`               | `a2000000-0000-4000-8000-000000000002` (ordinal 2 for version 1)      | Shipped active in `supabase/migrations/20260902200000_activate_role_brain_weekly_diffs.sql`.                                                                                                                                | `localAiPromptExpectations` in `scripts/local/ai-status.ts`                                                                                                                                                                                                        | `packages/contracts/src/role-brain-diff.ts`                                                       | `packages/integrations/src/role-brain/openai-role-brain-diff.ts`                         |
| `company_brain_generation`             | `a3000000-0000-4000-8000-000000000001`                                | Shipped active in `supabase/migrations/20260903230000_activate_company_brain_generation.sql`.                                                                                                                               | `localAiPromptExpectations` in `scripts/local/ai-status.ts`                                                                                                                                                                                                        | `packages/contracts/src/company-brain-research.ts`                                                | `packages/integrations/src/company-brain/openai-company-brain.ts`                        |

## Reading the table

- Latest version. Find it with `ls supabase/migrations | grep -i prompt` and
  `grep -rl "capability = '<name>'" supabase/migrations`. The highest version
  number with `activated_at` set and `retired_at` null is live. Never assume a
  version from this file.
- Inactive means `activated_at` is null. The adapters and claim functions read
  only the single active row per capability, so an inactive row changes
  nothing until it is activated.
- Local activation only covers the nine pins in `reviewedLocalPrompts` in
  `scripts/local/ai-prompts.ts`: `company_brain_generation`,
  `campaign_copy_generation`, `agent_chat_turn`, `triage_reply_draft`,
  `autonomous_sourcing_persona`, `autonomous_sourcing_judgement`,
  `autonomous_sourcing_target_companies`, `autonomous_sourcing_learning` and
  `market_news_research`, one entry each, so a new version of one of them replaces its entry. Activation
  in any hosted environment is an environment-owned operation. `AGENTS.md`
  ("Security and authority") makes any hosted database change need explicit,
  task-specific approval.
- Reasoning effort. Only `openai-sourcing-chat.ts`,
  `openai-sourcing-profile-judge.ts`, `openai-persona-agent.ts`,
  `openai-profile-judge.ts`, `openai-target-company-agent.ts`,
  `openai-learning-agent.ts`, `openai-market-news.ts` and `ai-sdk-agent-model.ts` read
  `reasoning_effort` from the row. The first three fall back to `"low"`, the autonomous
  judge, the target company agent, the learning agent and the market news research to
  `"medium"` (the target company agent, the learning agent and the market news research
  refuse `minimal`);
  `ai-sdk-agent-model.ts` (`providerOptions`, around lines 254 to 262) leaves the
  effort out when it is null or not a known value.
  Every other adapter hardcodes `"low"`, so a stored effort on those
  capabilities changes nothing until the adapter changes.
- Model. A new `model_default` for any capability needs a dated price in
  `packages/domain/src/ai-model-prices.ts`, or its runs record `unpriced`
  and the recorder and comparison scorer treat it as unpriced. The recorder
  and comparison accept only the models in `sourcingEvalModels`
  (`scripts/local/sourcing-canary-core.ts`).
- The JSON schemas in `packages/contracts/src/` are hand written beside their
  zod schemas. They are not generated from zod. Contract tests in
  `packages/contracts/test/` hold each pair together.
- Role Brain and Company Brain adapters send a projection of the stored schema
  (`projectProviderSchema` in each adapter), so a schema edit also needs the
  adapter test fixtures to pass through that projection.
- The Role Brain, Company Brain and diff fixtures live in
  `packages/integrations/test/fixtures/` and are read by
  `openai-role-brain.test.ts`, `openai-role-brain-diff.test.ts` and
  `company-brain-evaluation.test.ts`.

## Migration shapes by activation mode

- Retire then activate (a successor replaces the active row): the template in
  `references/prompt-migration-template.sql`. Used by every `sourcing_chat_turn`
  version and by `sourcing_profile_judgement` v2.
- First row, shipped active: insert with `activated_at` set, after checking the
  expected hashes. See
  `supabase/migrations/20260920150000_sourcing_profile_judgement.sql`.
- Seed inactive: insert without `activated_at`, verify an existing row by id,
  provider, model and both hashes, and keep the previous runtime floor. See
  `supabase/migrations/20260921090000_campaign_copy_sender_safe_prompt.sql`.
- Activate a seeded row: a separate migration that locks the row, re-verifies
  its hashes, refuses a retired row or a second active row, then sets
  `activated_at`. See
  `supabase/migrations/20260917060000_activate_triage_reply_classification_prompt.sql`.

## Capabilities with no adapter in the tree

Earlier migrations seeded `strategy_generation`, `strategy_agent_response`,
`strategy_expansion`, `strategy_feedback_review` and `candidate_scoring` rows.
`supabase/migrations/20260917042941_remove_strategy_and_sourcing_lanes.sql`
deleted those rows with the immutability trigger disabled, and nothing under
`packages/*/src` or `apps/*/src` reads those capabilities. The criterion
evidence classifier was a code classifier, not a prompt row. Do not ship a new
version for a capability without first finding the adapter that would read it.
If none exists, stop and ask.
