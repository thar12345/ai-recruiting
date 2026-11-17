---
name: shipping-a-prompt-version
description: "Governs changes to AI prompt templates, output JSON schemas, model defaults and reasoning effort stored as versioned rows in app.ai_prompt_versions. Use when adding or changing a prompt version for sourcing chat, profile judgement, Role Brain, Company Brain, triage classification or drafting, or campaign copy, or when rolling one back."
---

# Shipping a prompt version

A prompt row is immutable and its lifecycle is one way. A change to the
template, the output schema, the model or the reasoning effort is always a NEW
row in a NEW Supabase migration. Never edit an applied migration, never insert
or update a row by hand, and never clear `retired_at`
(`private.protect_ai_prompt_version()` in
`supabase/migrations/20260925120000_sourcing_checklist_bands.sql`).

The table is `app.ai_prompt_versions`, created in
`supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`
and projected in `packages/database/prisma/schema.prisma`. Columns:
`id`, `capability`, `version_number`, `provider`, `model_default`,
`prompt_template`, `output_schema_json`, `schema_hash`, `reasoning_effort`,
`created_at`, `activated_at`, `retired_at`. `(capability, version_number)` is
unique. The partial unique index `ai_prompt_versions_one_active_idx` allows
one row per capability with `activated_at` set and `retired_at` null.

## Checklist

1. **Name the capability and the change.** Read `references/capabilities.md`
   when choosing the capability. Classify the change as template only, schema,
   model or effort, or activation only. Find the live version with
   `ls supabase/migrations | grep -i prompt` and by reading the newest migration
   that names the capability. If the table says the capability has no adapter,
   stop and ask.
2. **Decide the version number and UUID.** Version is the previous number plus
   one. Use the capability's UUID scheme from `references/capabilities.md`.
   Check the id is unused with `grep -r "<uuid>" supabase/migrations`.
3. **Create the migration.** Run `pnpm db:migration:new -- <lowercase_snake_case_name>`
   (usage in `scripts/database/create-migration.ts`). The `adding-a-migration`
   skill owns the generic mechanics: schema head, the runtime constants in
   `packages/database/src/schema-compatibility.ts`, hosted-database pins, pgTAP
   numbering and counts. Do not repeat them here.
4. **Write the prompt block.** Copy `references/prompt-migration-template.sql`
   and the previous version's text. Keep this contract:
   - Header: `begin;`, `set local lock_timeout = '5s'`,
     `set local statement_timeout = '30s'`, `set role provena_migrator`,
     `set search_path = ''`. Footer: `reset search_path`, `reset role`, `commit`.
   - Comment block: ticket id, what differs from the previous version, what is
     byte-identical, the model and effort, and whether `schema_version` stays.
     Keep it to rationale (`AGENTS.md`, "Architecture and implementation rules").
   - One `do $prompt_vN$` block with a fixed `uuid` literal for the previous id.
   - Lock the previous row `for update` and check id, capability, version,
     provider, model, `activated_at` set and `retired_at` null. Raise `55000`
     otherwise.
   - `schema_hash` and the template hash are SHA-256 hex from
     `extensions.digest(pg_catalog.convert_to(x, 'UTF8'), 'sha256')`. The schema
     hash is over the `jsonb` text form (`new_schema::text`), not the source
     text.
   - If version N already exists, require it to equal the reviewed row on
     provider, model, effort, schema, both hashes and lifecycle. Raise `23514`
     otherwise. If not, retire the previous row then insert the new active row,
     in this one transaction.
   - Keep the tags `$prompt$ ... $prompt$;` and
     `new_schema constant jsonb := $schema$ ... $schema$::jsonb;` exactly. The
     drift test parses them by regex.
   - `insert into app.schema_revisions` with `release_sha` null.
   - Template and fixtures hold synthetic text only. No secret or real person
     data (`AGENTS.md`, "Security and authority").
5. **Choose active or inactive, then the floor.** Shipping active means
   retire-then-activate (the template). Seeding inactive means insert without
   `activated_at` and keep the previous `minimum_runtime_revision`
   (`supabase/tests/161_campaign_copy_sender_safe_prompt.test.sql` asserts
   this). Every sourcing chat prompt migration sets `minimum_runtime_revision`
   equal to its own revision. Use the `raising-the-schema-floor` skill for the
   decision. The envelope `schema_version` is a separate number inside the claim
   function and `packages/database/src/sourcing-chat-turn-repository.ts`
   rejects any value but its own. Changing it is a larger change, shown in
   `supabase/migrations/20260927130000_sourcing_chat_prompt_v10.sql`.
6. **Update contracts when the output schema changes.** Edit the zod schema and
   its hand-written `*JsonSchema` in the same `packages/contracts/src/` file
   (files are in `references/capabilities.md`), then the contract test in
   `packages/contracts/test/`. Then embed the same JSON in the migration. The
   schema must stay valid for OpenAI strict structured outputs, and the drift
   test rejects `type: ["array", "null"]` forms.
7. **Update the drift tests (sourcing chat and agent chat).** For
   `sourcing_chat_turn`,
   `scripts/database/sourcing-chat-prompt-schema-drift.test.ts` reads the newest
   migration and asserts the embedded `$defs` and checklist branch deep-equal
   `sourcingChecklistSpecJsonSchema`, the embedded `questions` equals
   `sourcingChatQuestionsJsonSchema`, the checklist pool and nullable arrays
   have `minItems: 1`, and the template and schema relate to the previous
   version as claimed. Re-point `migrationUrl`, the previous and new file
   constants, the version in every test name and message, the paragraph counts
   and the changed-paragraph indexes. Run
   `pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts`.
   For `agent_chat_turn`, two files move together. The reader
   `scripts/local/agent-chat-prompt-template.ts` hard-codes the newest
   migration's URL and its `do $agent_chat_turn_vN$` block name, and the eval
   replay and the recorder both stand on it. Then
   `scripts/database/agent-chat-prompt-drift.test.ts` asserts the embedded
   schema equals the contracts constant, both hashes are computed in SQL, the
   row is seeded inactive with the reviewed id, version, model and effort, the
   ledger floor in the revision literal, and which sentences the template
   carries and no longer carries. Add one test that relates the new version to
   the previous one paragraph by paragraph, read with `templateOf`, and move the
   previous version's test onto its own migration file. Run
   `pnpm exec tsx --test scripts/database/agent-chat-prompt-drift.test.ts`. The
   other capabilities have no drift test.
8. **Update local activation pins (inactive seeds only).** An inactive row
   needs one entry per capability in `reviewedLocalPrompts` in
   `scripts/local/ai-prompts.ts` with `capability`, `id`, `model`, `provider`,
   `schemaHash`, `templateHash` and `version`. A new version replaces that
   capability's entry; it never adds a second one, because the readers take the
   first entry of the capability. Move its pin test in
   `scripts/local/ai-prompts.test.ts`, which reads the migration. For
   `agent_chat_turn` the eval fixture header moves with the pin:
   `recording.promptVersion` and `recording.templateHash` in
   `scripts/local/agent-chat-evaluation.json`, which
   `recordingProvenanceProblems` checks against the reviewed prompt. Preview
   with `pnpm local:ai:prompts -- preview`. Activate with
   `pnpm local:ai:prompts -- activate <id> --confirm-reviewed-local`, local
   disposable stack only. It refuses when the stored schema revision is not
   `MAX_SCHEMA_REVISION`. Role Brain and Company Brain pins live in
   `localAiPromptExpectations` in `scripts/local/ai-status.ts`.
9. **Update the adapter side.** Adapters take model, template, schema and
   (for sourcing chat and judgement) effort from the stored row, never a
   constant (`packages/integrations/src/**/openai-*.ts`). Update the adapter
   tests and fixtures listed in `references/capabilities.md`. A new model
   for any capability also needs a dated price in
   `packages/domain/src/ai-model-prices.ts`, or its runs record `unpriced`.
   A new model for the sourcing comparison also joins `sourcingEvalModels`
   in `scripts/local/sourcing-canary-core.ts` and `evalRunUsdCaps`.
10. **Update pgTAP.** The six suites `supabase/tests/140_sourcing_chat_agent.test.sql`
    and `150` to `154` assert the active `version:provider:model` string for
    sourcing chat. Change it, add a "retired rather than deleted" assertion in
    `140` for the withdrawn version and raise its `plan(...)`. Every
    `agent_chat_turn` version has its own suite,
    `supabase/tests/<next N>_agent_chat_turn_prompt_vN.test.sql` (find them with
    `ls supabase/tests | grep agent_chat_turn_prompt`; other suites sit between
    their numbers): copy the newest, then assert one row of
    that version with the reviewed id, inactive and not retired, that no other
    version is active, that transport and schema equal the previous version's,
    the template hash literal, the sentences it adds and the ones it drops, that
    the previous version's hash is unchanged, that a second row of the same
    version is refused with `23505`, and the revision row. The other
    capabilities' suites are in `references/capabilities.md`.
11. **Run the gates.** `pnpm test:scripts`, `pnpm --filter @provena/contracts test`,
    `pnpm --filter @provena/integrations test`, then `pnpm check`. For database
    objects also `pnpm test:ai-prompt-foundation` and `pnpm check:database:core`
    on a disposable local stack. Order and resets belong to the
    `validating-a-change` skill.
12. **Gather evidence.** Provider-free tests always. Live recording or a canary
    only with explicit approval that names the budget. Read
    `references/evidence-format.md` when preparing the handoff, and use the
    `running-ai-evals` skill to run anything.
13. **Write the rollback plan.** Read `references/rollback.md` when drafting the
    PR. A rollback is a new version that carries the previous template and
    schema byte for byte. State which version it restores and which pins move.

## Never

- Edit, rename or reorder an applied migration, or hand-edit a row, even
  locally. The table is `migration-recreated` in
  `infrastructure/backups/production-classification.json`.
- Treat a model comparison as permission to change the active prompt.
- Activate a prompt in a hosted environment without explicit approval.
- Put a model name, effort or schema in adapter code to avoid a migration.

## Handoffs

`adding-a-migration` for head, constants and pins. `raising-the-schema-floor` for
the floor. `running-ai-evals` for evidence. `validating-a-change` for gate order.
`finishing-a-change` for the commit and PR.
