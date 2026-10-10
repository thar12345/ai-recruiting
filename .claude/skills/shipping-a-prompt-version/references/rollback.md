# Rolling back a prompt version

Contents:

- Why rollback is a forward migration
- Procedure
- What stays behind
- Variants
- Verified commands

## Why rollback is a forward migration

- A row's content is immutable. `private.protect_ai_prompt_version()` in
  `supabase/migrations/20260925120000_sourcing_checklist_bands.sql` rejects any
  change to id, capability, version, provider, model, template, schema, hash,
  reasoning effort and creation time, and rejects deleting a row.
- Lifecycle timestamps are one way. `activated_at` and `retired_at` cannot be
  changed once set, and `retired_at` cannot be set on a row that was never
  activated. A retired row can never be activated again.
- `app.ai_runs` references the row with `on delete restrict`
  (`ai_runs_prompt_version_provider_fkey` in `packages/database/prisma/schema.prisma`).
- `app.ai_prompt_versions` is classified `migration-recreated` in
  `infrastructure/backups/production-classification.json`. A restore rebuilds
  it by replaying migrations, so a row inserted or edited by hand is lost.
- An applied migration is never edited. `AGENTS.md` makes Supabase SQL
  migrations the sole DDL authority, and `scripts/database/checked-migration-inventory.ts`
  checks the migration set.

So a rollback is a NEW version, with the next version number and the next
UUID, that carries the previous good version's template and schema byte for
byte. The bad version is retired by that same migration.

## Procedure

1. Pick the version to restore. Read its migration to get the template, the
   schema, the model and the reasoning effort. If the restored version was
   itself produced by a rollback or a schema-only change, follow the chain
   to the migration that holds the real text. For example, a schema-only
   version carries its predecessor's template, so its own migration holds the
   text to copy.
2. Run `pnpm db:migration:new -- <lowercase_snake_case_name>`, for example
   `sourcing_chat_prompt_v<N>` for the next version number.
3. Start from `references/prompt-migration-template.sql`. Paste the restored
   template and schema unchanged. The comment block says which version it
   restores and why, and that the schema, template, model and effort equal that
   version's.
4. Prove the copy is exact. For `sourcing_chat_turn`, add the byte-for-byte
   schema and paragraph-count tests to
   `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`, comparing the
   new migration with the restored one. For other capabilities, compare the
   two hashes in a throwaway query against the restored migration's text, or
   add a script test that reads both migrations the way
   `scripts/local/ai-prompts.test.ts` does.
5. Move the pins the generic way. Read the `adding-a-migration` skill for the
   head, the four runtime constants, the pgTAP numbering and counts, and the
   hosted-database pins. Read the `raising-the-schema-floor` skill for the
   floor decision. In the pgTAP suites that assert the active version, change
   the expected string to the new version number and add a "retired rather
   than deleted" assertion for the withdrawn one.
6. Decide what code rolls back. See "What stays behind".
7. Re-record the evaluation fixture if the capability has a recorded one. The
   recording block names the prompt version and template hash, and that no
   longer matches. Hand off to the `running-ai-evals` skill. Live recording
   needs explicit approval.
8. Run the gates from SKILL.md step 11. Deploy order and maintenance cutover
   belong to the `operating-runbooks` and `preflighting-a-release` skills.

## What stays behind

- Runs pin their prompt row when the request is written
  (`app.ai_runs.prompt_version_id`). The sourcing chat claim joins that
  pinned row (`supabase/migrations/20261008000000_sourcing_chat_threads.sql`).
  A turn requested before the switch finishes on the retired version.
- Data written under the newer schema stays. A saved strategy, evaluation or
  brief that carries a key the restored schema lacks must still parse. If the
  withdrawn version added a nullable key to the contract, keep the contract
  code that reads a missing key as null and do not revert the contract. Do not
  revert contract code once a release has served traffic with it, because the
  earlier build may parse neither the old nor the new data.
- A prompt rollback does not revert unrelated code. Behaviour that lives in
  application or adapter code is rolled back by reverting that code, as its
  own decision.

## Variants

- Withdraw one paragraph. Ship a new version whose template is the current one
  without that paragraph, schema unchanged. Update the paragraph index lists in
  the drift test. The sourcing chat test keeps the inferred-gender teaching in
  exactly one removable paragraph so it can be dropped alone.
- Withdraw a model or effort change only. New version, same template and
  schema, previous model and effort. Hash checks are unchanged because they
  cover template and schema only.
- Rolling back `sourcing_profile_judgement`. Before the migration lands, check
  for runs still holding `app.sourcing_run_results.eligibility =
'awaiting_judgement'` on a run in `evaluating`. An older build cannot
  resolve them. Let the evaluation worker finish or exhaust them, confirm none
  remain, then deploy. Do not update those rows by hand.
- A prompt seeded inactive needs no rollback where it was never activated.
  Leave it inactive. `pnpm local:ai:prompts` has no deactivate mode, so undo a
  local activation by resetting the disposable local stack. Resets belong to
  the `validating-a-change` skill.

## Verified commands

Each command below exists in `package.json` or under `scripts/`:

- `pnpm db:migration:new -- <lowercase_snake_case_name>`
  (`scripts/database/create-migration.ts`)
- `pnpm local:ai:prompts -- preview` (`scripts/local/ai-prompts.ts`)
- `pnpm local:ai:sourcing-chat:record` and
  `pnpm local:ai:sourcing-chat:compare -- [--rescore-from-fixture] <result.json> ...`
  (`scripts/local/sourcing-chat-eval-record.ts`,
  `scripts/local/sourcing-chat-eval-compare.ts`)
- `pnpm test:ai-prompt-foundation` (`scripts/local/verify-ai-prompt-lifecycle.ts`)
