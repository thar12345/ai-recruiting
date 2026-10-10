# Files that pin the schema head

Run `scripts/find-head-pins.sh <previous head revision>` first. It prints every
`file:line` under `supabase/tests`, `scripts`, `packages` and `.github` that
still names the previous head, and skips `node_modules` and
`supabase/migrations`. Then use this list to decide which hits to move.

Find the previous head with `sed -n 2p packages/database/src/schema-compatibility.ts`
before you edit that file. To see the list a past bump touched, run
`git log --format=%H -1 -- packages/database/src/schema-compatibility.ts` and
then `git show --stat <hash>`.

## Not every hit is a pin

Leave these alone.

- The previous revision's own pgTAP file asserts its own ledger row at its own
  revision. That row never changes.
- The reviewed-bridge lists in `scripts/database/provision-hosted-database.ts`
  and its test keep older boundaries on purpose. A bump appends one entry.
- Fixture inventories, and sentinel values such as `99999999999999` in
  `supabase/tests/02_foundations_privileges.test.sql`, are not pins.

## Moved on every head bump

| File                                                           | What it pins                                                                                                                                                                                                   |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/database/src/schema-compatibility.ts`                | The five revision constants. See `floor-rules.md`.                                                                                                                                                             |
| `packages/database/test/schema-compatibility.test.ts`          | The `expect(...)` values for the constants, and the rationale comment that explains the floor choice.                                                                                                          |
| `supabase/tests/01_foundations_structure.test.sql`             | One JSON assertion: ledger `count` (one more), `current_revision`, `minimum_runtime_revision`.                                                                                                                 |
| `supabase/tests/02_foundations_privileges.test.sql`            | The web, worker and backup assertions that read the head and the runtime floor through the schema state function. Several lines.                                                                               |
| `supabase/tests/63_sending_day_authorization_runtime.test.sql` | The latest ledger revision, plus a description sentence that lists the migrations. Extend the sentence.                                                                                                        |
| `scripts/database/provision-hosted-database.ts`                | The reviewed Slack contract bridge: the `toCurrent` and `toMinimum` target, the `boundaries` list (append the new pair), and the `checkedHead` and `checkedFloor` check in `verifyHostedReleaseCompatibility`. |
| `scripts/database/provision-hosted-database.test.ts`           | The `inventory` fixture (append a migration entry), and the two bridge boundary lists in the "current staging bridge accepts reviewed boundaries only" test.                                                   |
| `.github/workflows/deploy-staging.yml`                         | `TARGET_SCHEMA_HEAD`, `TARGET_SCHEMA_MINIMUM_RUNTIME` and the `jq` readiness assertions (`schemaRevision`, `minimumRuntimeSchemaRevision`, `runtimeMaximumSchemaRevision`).                                    |
| `scripts/infrastructure/staging-deployment-workflow.test.ts`   | The same `TARGET_SCHEMA_HEAD` and `TARGET_SCHEMA_MINIMUM_RUNTIME` strings, asserted verbatim.                                                                                                                  |

The pgTAP file for your own migration (see `pgtap-template.sql`) also asserts
the new ledger row.

## Release gates that name a literal head

These were added by a one-off release change and compare against a hard-coded
revision. Moving the head can make them fail closed, which is correct for a
gate that reviewed one specific transition. Do not edit them to make a test
pass. Read the plan for the release, and use the skills
`raising-the-schema-floor` and `preflighting-a-release`.

- `scripts/infrastructure/verify-sourcing-production-maintenance.ts`
  (`verifyCandidateReviewProductionMaintenance` compares `MAX_SCHEMA_REVISION`
  with a literal).
- `scripts/database/provision-hosted-database.ts`
  (`isReviewedCandidateReviewContractBridge` and the `reviewContractBridge`
  branch of `verifyHostedReleaseCompatibility`).
- `scripts/backup/staging-maintenance-source-profile.test.ts` and
  `scripts/database/provision-hosted-database.test.ts` (their candidate review
  bridge cases).

## After moving the pins

```bash
pnpm lint:schema-compatibility
pnpm test:scripts
pnpm --filter @provena/database test
```

Then run `scripts/find-head-pins.sh` again with the previous head. Every
remaining hit should be one of the intentional ones above.
