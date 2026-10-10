# Schema revision and floor rules

Read this before you write the `app.schema_revisions` insert or edit
`packages/database/src/schema-compatibility.ts`. For a change whose point is to
raise a floor on purpose, use the skill `raising-the-schema-floor`.

## What each value means

- Ledger row: `insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)`.
  `revision` is the migration timestamp. `minimum_runtime_revision` is the
  oldest runtime build the database still serves. `release_sha` is `null` in a
  migration.
- `MAX_SCHEMA_REVISION`: the newest revision this build knows. It must equal the
  newest checked migration. `pnpm lint:schema-compatibility`
  (`scripts/database/verify-schema-revision.ts`) fails when it does not.
- `MINIMUM_RUNTIME_SCHEMA_REVISION`: the ledger floor of the head row.
  `supabase/tests/01_foundations_structure.test.sql` asserts the ledger's
  head and floor next to the revision count.
- `WEB_MIN_SCHEMA_REVISION` and `WORKER_MIN_SCHEMA_REVISION`: the oldest
  database head each runtime accepts. `apps/web/src/app/api/ready/route.ts` and
  `apps/workflows/src/app/api/ready/route.ts` report them, and
  `packages/database/src/client.ts` checks them.
- `MIN_SCHEMA_REVISION`: the oldest head any build accepts. It almost never
  moves.

`evaluateSchemaCompatibility` in `packages/database/src/schema-compatibility.ts`
declares a pair compatible only when the database floor is not above the
database head, the runtime minimum is not above the database head, and this
build's `MAX_SCHEMA_REVISION` is not below the database floor.

## Database rules the ledger enforces

`supabase/tests/01_foundations_structure.test.sql` proves these. Do not fight
them.

- Every applied migration has exactly one ledger row, and every row names an
  applied migration.
- The floor is never newer than its own revision.
- The floor is itself an applied revision.
- Floors never move backwards from one revision to the next.

## Choosing the values

| What the migration does                                                                                                           | Ledger floor                                                                                           | Constants                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Purely additive. A new table, a nullable column, a door nothing calls yet, a replaced function with the same signature and shape. | The previous head row's floor                                                                          | `MAX` moves. The other four stay.                                               |
| Both runtimes now call something that exists only here, or an older build would misread or lose what it calls.                    | This revision                                                                                          | `MAX`, `MINIMUM_RUNTIME`, `WEB_MIN` and `WORKER_MIN` all move to this revision. |
| Only one runtime depends on it (a web-only read, or a worker-only door).                                                          | This revision when the database must refuse older builds of that runtime, otherwise the previous floor | `MAX` moves. Only the depending runtime's minimum moves.                        |
| Drops a function, changes a return shape, or tightens a check an older build writes through.                                      | This revision                                                                                          | Move every floor of a runtime that called the old shape.                        |

Rules of thumb:

1. The head always moves. Every migration is the new `MAX`.
2. Floors move only when a runtime now depends on the revision, or when an
   older runtime would fail at a user's click instead of at readiness. Failing
   readiness is the intended outcome of a raised floor.
3. Purely additive keeps the old floor. Copy it from the previous head row, not
   from memory.
4. Web and worker floors can differ. Raise only the runtime that calls the
   changed door.
5. A prompt-only or data-only revision follows the same rules. Ask whether an
   older build reads what the new rows contain.
6. Write the reason for your choice in the rationale comment in
   `packages/database/test/schema-compatibility.test.ts`. The existing
   comments in that test are worked examples of each row in the table above.
7. Use a timestamp later than the current head. A row inserted behind an
   already-applied revision makes the ledger's floors decrease, which the
   ledger rules refuse. `supabase/migrations/20261002030000_reconcile_slack_intro_runtime_floor.sql`
   shows the repair: append a new row at the current effective floor and never
   rewrite a historical row.

## Finding the previous head and its floor

Use the checked constants and the previous migration, not memory.

```bash
sed -n 1,5p packages/database/src/schema-compatibility.ts
ls supabase/migrations | tail -2
grep -A1 "insert into app.schema_revisions" supabase/migrations/<previous migration file>
```

## After the values are chosen

1. Edit the migration insert.
2. Edit the five constants that need to move in
   `packages/database/src/schema-compatibility.ts`.
3. Edit the `expect(...)` lines and the rationale comment in
   `packages/database/test/schema-compatibility.test.ts`.
4. Move every head pin listed in `head-pins.md`.
5. Run `pnpm lint:schema-compatibility` and
   `pnpm --filter @provena/database test`.
