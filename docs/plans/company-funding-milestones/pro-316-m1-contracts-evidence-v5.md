# PRO-316 (M1): checklist contract `raisedWithinMonths`, evidence v5 and prompt v17 (schema only)

| Field                    | Value                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Status                   | `Active`                                                                                                                             |
| Owner                    | Shivam Suri (implementer: one agent, own worktree)                                                                                   |
| Tracking                 | [PRO-316](https://linear.app/provena-os/issue/PRO-316), project P-PRO-16                                                             |
| Target                   | [Company funding milestones](./plan.md), slice M1                                                                                    |
| Branch                   | `feat/pro-316-m1-contracts-evidence-v5`, cut from M0's branch `feat/pro-315-m0-run-caps`                                             |
| Pull request base        | M0's pull request (stacked). Retarget to `main` after M0 merges                                                                      |
| Verified repository base | `5e73c7bdacf47c5fae60786c72d7e2083559a8fb` for every line reference; M0 is planned ([M0 plan](./pro-315-m0-run-caps.md)), not landed |
| Last verified            | 2026-10-03                                                                                                                           |
| Review cadence           | Re-verify sections 2.5 and 3.9 against M0's branch head when this branch is cut, and after any M0 force-update                       |

## 1. Outcome

The contract and the storage shape for "raised a round within the last N
months" exist everywhere, and nothing sets or evaluates them:

- A `company_class` definition's predicate carries `raisedWithinMonths`
  (1 to 120, nullable, default null). Null places no condition.
- Stored checklist evidence is schema v5: v4's per-requirement keys plus
  `companyRoundOn` (an ISO day or null), always written null in this slice.
- Chat prompt v17 is active: v16's template byte for byte, and a schema whose
  definition predicate has the tenth required nullable key.

Meaning of the field, fixed here so M2 to M4 do not reinterpret it: set with
`fundingStages`, a round at one of those stages was announced in the last N
months; set with `fundingStages` null, any equity round; with the single
stage `ipo`, the IPO date. M2 (PRO-317) evaluates it, M3 (PRO-318) adds the
form field and the chips, M4 (PRO-319) teaches the model.

### Acceptance criteria

1. A stored spec whose definition predicate has no `raisedWithinMonths` parses
   and reads the field as null. A spec with the field null evaluates to the
   same bands, statuses, closeness and scores as before (project plan A4).
2. `sourcingChecklistSpecJsonSchema` and `estimateChecklistToolJsonSchema`
   carry `raisedWithinMonths` in the definition predicate's `properties` and
   `required`; the key sets of the zod predicate and the JSON Schema agree.
3. The evaluator and the judgement resolver write evidence `schemaVersion: 5`
   with `companyRoundOn: null` on every requirement. Stored v1 to v4 rows load
   and are upgraded to v5 at the two repository read boundaries.
4. Migration `20261005010000` admits v5 beside v1 to v4 in the evaluation
   constraint and in the two functions that check the version. Migration
   `20261005020000` retires prompt v16 and activates v17.
5. The drift test proves v17's template is v16's and its schema equals the
   application's, differing from v16's by exactly the one key.
6. A definition edit from the Sourcing tab that does not post the field keeps
   a stored value.
7. The evaluation fixture recorded on v16 replays unchanged.
8. `pnpm check` is green at every commit; `CI` and `Database` are green on the
   pull request head.

### Brief statements that were wrong or incomplete, and how each is settled

| Brief                                                                             | Finding at `5e73c7bda`                                                                                                                                                                                                                                                             | Settled as                                                                          |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| "the ISO-day validator to reuse (name the existing schema)"                       | `packages/contracts` has none. The only zod ISO-day schema is `dayString = z.iso.date()` in `packages/integrations/src/outreach/instantly/campaign-schemas.ts:11`, which contracts may not import. Everything else is a local regex (for example `sourcing-company-facts.ts:116`). | `z.iso.date()` inline (D1).                                                         |
| "`sourcingRunScoredRowSchema.checklistEvidence` validates v5 only"                | Today it validates the reader union, v1 to v4 (`sourcing-run.ts:365`), although two comments say "v4 only" (`sourcing-checklist.ts:1067-1068`, `:1219-1221`). The schema is used for its type only; nothing parses with it outside contract tests.                                 | Tightened to v5, which makes the comments true (D2).                                |
| "nothing evaluates or sets the field, so behaviour must be unchanged"             | The v17 schema makes the key required in the model's answer, so the untaught model can set it. T1 met the same gap by reading the untaught fields as undecided (`b8578c72b`).                                                                                                      | A non-null value leaves the requirement undecided until M2 (D4). Null is unchanged. |
| "`deploy-staging.yml` … which occurrences are head/floor pins"                    | None of its literals is derived from the head: the workflow reads the head and floors from `schema-compatibility.ts` (`deploy-staging.yml:252-269`). Five literals are the staging bridge's target. M0's plan (D2) re-pins that target to each new head and says M1 repeats it.    | Bridge target follows the head (D13, section 3.9).                                  |
| "`docs/DATABASE_ARCHITECTURE.md` §11"                                             | The evidence text is under "### 10. Strategy and sourcing", `candidate_evaluations` (`:1441-1466`). T1 did not edit it; it still says versions 1 to 3.                                                                                                                             | One corrected sentence (D19).                                                       |
| "Head and three floors move to `20261005020000`"                                  | True for the pull request. Each migration must also be the latest file when `pnpm lint:schema-compatibility` runs (`verify-schema-revision.ts`), so the pins pass through `20261005010000` in the first commit.                                                                    | Two pin moves, one per commit (D14).                                                |
| (not in the brief) the evidence byte limit                                        | zod counts compact JSON (16,384 bytes); the SQL backstop counts `jsonb::text`, which adds a space after every colon and comma. An every-field-maximal v5 row is 16,179 compact and 16,714 as `jsonb::text`.                                                                        | No limit change; the row is unreachable (section 3.2, D9).                          |
| (not in the brief) pgTAP `179` and `180` assert that a v5 row is refused          | `179:471-478`, `180:191-198`, and `180:19-41` matches the constraint and function text for "1 to 4" and "3, 4".                                                                                                                                                                    | Edited in place (section 5.6).                                                      |
| (not in the brief) `docs/OPERATIONS_RUNBOOKS.md:1096-1099` says "ship a v17 that" | The v16 rollback entry names v17 as a hypothetical. v17 now exists.                                                                                                                                                                                                                | Reworded, and a v17 paragraph added (section 8).                                    |

## 2. Current state (verified at `5e73c7bda`)

### 2.1 The definition predicate and its JSON Schema twin

- `companyClassPredicateSchema`, `packages/contracts/src/sourcing-checklist.ts:575-614`:
  nine keys, `.strict()`, then a `superRefine` for the headcount range. The
  three T1 keys use `.nullable().default(null)` (`:589-599`), which is why a
  stored six-key predicate still parses. Constants live at `:36-48`.
- JSON Schema twin, `$defs.checklistDefinition.properties.predicate`,
  `:1497-1522`: nine `properties`, nine `required`, no additional properties.
  A nullable scalar is `{ type: ["integer", "null"] }` (`:1502`,
  `:1507-1508`; convention at `:1320-1327`); a nullable array is `anyOf`
  (`:1269-1318`). The file uses no `minimum` or `maximum` anywhere.
- `estimateChecklistToolJsonSchema` reuses `sourcingChecklistSpecJsonSchema.$defs`
  (`packages/contracts/src/sourcing-chat-tools.ts:545-546`).
- Key parity is already tested:
  `packages/contracts/test/sourcing-checklist.test.ts:1389-1398` compares the
  parsed predicate's keys with the JSON Schema's `required` and `properties`.

### 2.2 Evidence: where each version is defined, written, read and upgraded

| Version | Detail schema (contracts)                                       | Requirement schema | Envelope                                          | Written by                                                                                                               |
| ------- | --------------------------------------------------------------- | ------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| v1      | `sourcingChecklistEvidenceDetailV1Schema`, `:1033-1040`         | `:1093-1100`       | `:1168-1180`                                      | Nothing                                                                                                                  |
| v2      | `sourcingChecklistEvidenceDetailV3Schema`, `:1050-1060`         | `:1102-1109`       | `sourcingChecklistEvidenceV2Schema`, `:1185-1197` | Nothing                                                                                                                  |
| v3      | same detail                                                     | `:1122-1130`       | `sourcingChecklistEvidenceV3Schema`, `:1202-1217` | Nothing                                                                                                                  |
| v4      | `sourcingChecklistEvidenceDetailSchema` (15 keys), `:1070-1091` | `:1132-1140`       | `sourcingChecklistEvidenceV4Schema`, `:1222-1237` | `sourcing-checklist-evaluator.ts:725-736` (`emptyEvidenceDetail` at `:93-109`) and `sourcing-checklist-judgement.ts:185` |

- `SourcingChecklistEvidence` is the v4 type (`:1235-1237`);
  `SourcingChecklistEvidenceDetail` the v4 detail (`:1089-1091`). The reader
  union `sourcingChecklistEvidenceSchema` is `:1248-1259`. Exports:
  `packages/contracts/src/index.ts:304-307` and `:339-342`.
- The byte limit is `maximumEvidenceBytes = 16_384` (`:44`), checked on
  `JSON.stringify` (`:1155-1166`).
- Readers, both in `packages/database` and both structural (the package does
  not import the zod schema): `readChecklistEvidence`,
  `sourcing-run-repository.ts:544-586` (accepts 1 to 4, passes 4 through,
  upgrades the rest) and `readCodeChecklistEvidence`,
  `sourcing-run-evaluation-repository.ts:115-136` (accepts 3 and 4). Both call
  `upgradeChecklistEvidenceToV4`
  (`packages/database/src/sourcing-checklist-evidence-upgrade.ts`, 51 lines).
- One integration check names the version:
  `apps/workflows/testkit/verify-sourcing-run-integration.ts:2863` fails unless
  the stored evidence is `schemaVersion` 4 (run by `pnpm test:integration`).
- No other TypeScript reads or writes an evidence version. The web
  (`sourcing-results.tsx:210-270`, `whyDetails`), the rescore
  (`sourcing-checklist-rescore.ts`), the judgement batch
  (`sourcing-run-evaluation.ts:399`), the local canary and the e2e fixture
  (`apps/web/e2e/sourcing-fixture.ts:1063`, `:1628`, which runs the real
  evaluator) take `SourcingChecklistEvidence` by type and name no version.

### 2.3 SQL that checks the evidence version

All three were last written by `20261003000000_sourcing_checklist_evidence_v4.sql`
(144 lines); no later migration touches them (`20261004000000` only recreates
`private.load_company_facts`; `20261004050000` is the prompt).

1. `candidate_evaluations_kind_check`, checklist arm (`:40-90`): the version
   is `= any (array[1, 2, 3, 4])` (`:81`); the evidence as `jsonb::text` is at
   most 16,384 bytes (`:82`); and `ai_run_id` is set exactly when the version
   is 3 or 4 and `judgement.state` is `complete` (`:83-86`).
2. `private.settle_sourcing_judgement_batch(uuid,integer,uuid,uuid,jsonb,jsonb,text,boolean,integer,integer,bigint)`:
   the body contains the text on `:110` of that file, a version check ending
   `not in (3, 4)` (patched in place at `:106-122`).
3. `private.sourcing_run_result_evaluation_complete(uuid)`: the body contains
   the text on `:128`, ending `in ('3','4')` (`:124-140`).

Nothing else in SQL reads the version: `persist_sourcing_run_chunk`, the
rescore and continuation carry, the finalize fallback and the results readers
copy or `jsonb_set` the evidence without inspecting it. pgTAP:
`180_sourcing_checklist_evidence_v4.test.sql` (244 lines, plan 10) and
`179_sourcing_judgement_requirements.test.sql:464-546`.

### 2.4 Prompt v16's migration and the drift test

`supabase/migrations/20261004050000_sourcing_chat_prompt_v16.sql` (166 lines):

| Lines   | Content                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------- |
| 8-15    | Header comment                                                                                                      |
| 17, 157 | `do $prompt_v16$` … `$prompt_v16$;`                                                                                 |
| 19      | `previous_id constant uuid := 'c7000000-0000-4000-8000-000000000015';`                                              |
| 21-81   | `new_prompt constant text := $prompt$…$prompt$;` (20 paragraphs)                                                    |
| 82      | `new_schema constant jsonb := $schema$…$schema$::jsonb;` (one line, 9,690 characters of JSON)                       |
| 87-101  | Locks v15 and raises `55000` unless it is the active `openai` / `gpt-6-sol` row                                     |
| 103-112 | Hashes the schema and the template                                                                                  |
| 114-141 | If a v16 row exists it must equal the seed (`23514` otherwise)                                                      |
| 142-155 | Otherwise retire v15 and insert `c7000000-0000-4000-8000-000000000016`, `'sourcing_chat_turn', 16`, effort `medium` |
| 159-160 | Ledger row `('20261004050000', '20261004050000', null)`                                                             |

Prompt row ids follow `c7000000-0000-4000-8000-0000000000NN`, `NN` the version.

How the embedded schema is produced: there is no generator script. The line is
compact JSON in the envelope's own key order (`type`, `additionalProperties`,
`required`, `properties`, `$defs`), with the checklist `$defs` hoisted to the
top level. It round-trips: `JSON.stringify(JSON.parse(line)) === line`
(checked). The substring `maxHeadcount` occurs exactly twice in it, once in
the predicate's `properties` and once in its `required`.

`scripts/database/sourcing-chat-prompt-schema-drift.test.ts` (nine tests):
`migrationUrl` (`:61-64`) feeds `readEmbeddedSchema()`, which tests 1, 2, 4
and 9 use; tests 3 and 5 to 8 name the v15 and v16 files explicitly.

### 2.5 Head, floor, bridge and prompt-version pins

Head and floors at `5e73c7bda` are all `20261004050000`. M0 moves each row
below to `20261005000000` (its plan, section 3.3); M1 starts from M0's values.

| Pin                                                   | Location at `5e73c7bda`                                                                                  | Kind               |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------ |
| `MAX_`, `MINIMUM_RUNTIME_`, `WEB_MIN_`, `WORKER_MIN_` | `packages/database/src/schema-compatibility.ts:2-5`                                                      | Head, three floors |
| Four expectations and the comment above them          | `packages/database/test/schema-compatibility.test.ts:148-153`                                            | Head, three floors |
| Migration inventory, last entry `select 281`          | `scripts/database/provision-hosted-database.test.ts:1976-1981`                                           | One entry per file |
| Revision count and both revisions                     | `supabase/tests/01_foundations_structure.test.sql:230-232`                                               | Head and floor     |
| Eight revision literals                               | `supabase/tests/02_foundations_privileges.test.sql:401`, `407`, `413`, `435`, `441`, `447`, `462`, `468` | Head and floor     |
| Newest revision and its description                   | `supabase/tests/63_sending_day_authorization_runtime.test.sql:8-9`                                       | Head               |
| Bridge target in the release check                    | `scripts/database/provision-hosted-database.ts:373-374`, `:441`; boundary list `:382-396`                | Bridge target      |
| Bridge boundaries the test accepts and refuses        | `scripts/database/provision-hosted-database.test.ts:2612-2626`, `:2637-2644`                             | Bridge target      |
| Bridge target in the workflow                         | `.github/workflows/deploy-staging.yml:526-527`, `:626-627`, `:629`                                       | Bridge target      |
| Bridge target the workflow test requires              | `scripts/infrastructure/staging-deployment-workflow.test.ts:824-825`                                     | Bridge target      |
| Head and floor prose                                  | `docs/SUPABASE_IMPLEMENTATION.md:1717-1728`                                                              | Docs               |

Every other revision literal in `deploy-staging.yml`, the provisioning script,
`prepare-staging-maintenance.ts`, `staging-maintenance-source-profile.ts` and
their tests is a bridge **source** or an older bridge and does not move (M0's
plan, section 2.3, lists them).

Prompt-version pins (all read the active `sourcing_chat_turn` row):

| File                                                            | Lines                        | Now                                                                           |
| --------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------- |
| `supabase/tests/140_sourcing_chat_agent.test.sql`               | `:6`, `:128-134`, `:185-195` | plan 29; `'16:openai:gpt-6-sol'`; "v15 … retired" is the newest retired check |
| `supabase/tests/150_sourcing_chat_resolve_tool.test.sql`        | `:449-455`                   | `'16:openai:gpt-6-sol'`                                                       |
| `supabase/tests/151_sourcing_chat_preview_tool.test.sql`        | `:483-489`                   | same                                                                          |
| `supabase/tests/152_sourcing_chat_explore_values_tool.test.sql` | `:223-229`                   | same                                                                          |
| `supabase/tests/153_sourcing_chat_find_companies_tool.test.sql` | `:223-229`                   | same                                                                          |
| `supabase/tests/154_sourcing_chat_web_search_tool.test.sql`     | `:298-304`                   | same                                                                          |
| `supabase/tests/177_sourcing_chat_questions_estimate.test.sql`  | `:34-40`                     | `'16'`                                                                        |

Not pins: the recorder and the canary read the active prompt row from the
local database (`sourcing-chat-eval-record.ts:835-860`,
`sourcing-canary-system.ts:491`). The evaluation fixture's
`recording.promptVersion` (16) is a fact about the recording, asserted at
`packages/integrations/test/sourcing-chat-evaluation.test.ts:1472`.

Lints that constrain commit order: `pnpm lint:schema-compatibility` requires
the newest migration file to equal `MAX_SCHEMA_REVISION`; the migration
inventory counts only git-tracked files, so `git add` a new migration before
running `pnpm lint` or `pnpm check`.

### 2.6 Consumers of the predicate

- `packages/application/src/sourcing-workspace.ts`:
  `describeChecklistDefinition` (`:1138-1166`, stored audit text);
  `SourcingChecklistDefinitionEditablePredicate` (`:1394-1395`), today the
  whole predicate; `replaceSourcingChecklistDefinition` (`:1405-1436`), which
  merges `{ ...definition.predicate, ...next.predicate }` (`:1426`). The type
  is also used at `:1410`, `:1519`, `:1765` and exported at `index.ts:1723`.
  T1 used a narrowed `Pick` here so its untaught fields survived an edit
  (`b8578c72b`); T6 widened it back when the form gained the inputs.
- `apps/web/src/features/roles/sourcing-actions.ts`: `tuningDefinitionSchema`
  (`:381-405`), `tuningDefinitionKeys` (`:406-423`), and the predicate object
  the action builds (`:493-513`), typed by the application type above.
- `apps/web/src/features/roles/sourcing-view-model.ts:150-155`: the view
  carries `SourcingChecklistCompanyClassPredicate` whole.
- `apps/web/src/features/roles/components/sourcing/sourcing-checklist.tsx:995-1058`
  renders the summary line; `DefinitionRow` (from `:1060`) is the form. Neither
  enumerates predicate keys exhaustively.
- `packages/application/src/sourcing-company-facts.ts:438-469`
  (`categoricalOutcome`) and `:741-815` (`assessEmployerDefinitionStint`)
  evaluate a definition.

### 2.7 What breaks: measured on a scratch copy

The section 3 contract changes were applied to a copy of the tree at
`5e73c7bda` outside the repository, and `tsc` and `vitest` were run per
package. With the source edits of sections 3.1 to 3.4 and 3.6 in place (3.5's
guard was not part of the run), the remaining failures were test files only:

- `packages/contracts`: no type error, no failure (481 pass).
- `packages/application`, type errors: `sourcing-chat-estimate.test.ts:446`;
  `sourcing-checklist-evaluator-inferred-gender.test.ts:257`, `:264`, `:270`;
  `sourcing-checklist-evaluator.test.ts:879`, `:1117`, `:1172`, `:1230`,
  `:1272`; `sourcing-checklist-judgement.test.ts:25`;
  `sourcing-company-facts-selection.test.ts:90`, `:363`, `:378`, `:393`,
  `:428`; `sourcing-company-facts.test.ts:154`, `:285`, `:317`. Runtime: 28
  failures in `sourcing-checklist-evaluator-age.test.ts`,
  `-inferred-gender.test.ts` and `-v4.test.ts` (all-null detail objects and
  version 4 literals).
- `packages/database`: no type error. Runtime, 8:
  `sourcing-run-evaluation-repository.test.ts:201`, `:278`, `:317`, `:323`;
  `sourcing-run-repository.test.ts:622`, `:684`, `:696`, `:708`.
- `packages/integrations`: none (1,272 pass, including the corpus replay).
- `apps/workflows`: none attributable to the change.
- `apps/web`, type errors: `sourcing-checklist.test.tsx:1007`, `:1063`;
  `sourcing-results.test.tsx:613`, `:628`, `:637`, `:700`, `:855`, `:918`,
  `:951`, `:976`, `:1035`; `sourcing-view-model.test.ts:695`, `:724`.
  Runtime: `sourcing-actions.test.ts:1706` (an exact predicate `toEqual`).
- `scripts`: `scripts/local/sourcing-canary.test.ts:266` (the literal at
  `:234`); and the drift test, until section 3.8.

No source file outside those named in section 3 needed a change. The scratch
copy ran on Node 20, so the `scripts/local` runtime tests could not load there;
run them on the repository's Node 24.

## 3. Design

### 3.1 The predicate field (`packages/contracts/src/sourcing-checklist.ts`)

Add beside the other maxima (`:47`):

```ts
const maximumRaisedWithinMonths = 120;
```

Add as the last key of `companyClassPredicateSchema`, after `maxHeadcount`
(`:599`), and extend the comment at `:587-588`:

```ts
    // PRO-316 (M1): "raised a round within the last N months". `null` places
    // no condition. Set with `fundingStages`, a round at one of those stages;
    // with `fundingStages` null, any equity round; `fundingStages: ["ipo"]`
    // reads the IPO date. Nothing evaluates it until PRO-317.
    raisedWithinMonths: z
      .number()
      .int()
      .min(1)
      .max(maximumRaisedWithinMonths)
      .nullable()
      .default(null),
```

JSON Schema, in `$defs.checklistDefinition.properties.predicate`: after
`maxHeadcount` in `properties` (`:1508`) add

```ts
            raisedWithinMonths: { type: ["integer", "null"] },
```

and append `"raisedWithinMonths"` as the last entry of `required` (`:1519`).
Last position in both matters: `required` is an array, and section 3.8's
recipe appends in the same place. No `minimum` or `maximum` (D3).
`estimateChecklistToolJsonSchema` follows through the shared `$defs`.

### 3.2 Evidence v5 (same file)

Rename the current detail schema to the historical name and build the current
one on it:

```ts
/** PRO-308 (T1) evidence v4 detail. Historical: kept so the v4 requirement
 * schema still accepts a stored row; nothing writes it any more. */
const sourcingChecklistEvidenceDetailV4Schema = z
  .object({/* the fifteen keys at :1072-1086, unchanged */})
  .strict();

/**
 * PRO-316 (M1) evidence v5 detail: the v4 keys plus `companyRoundOn`, the
 * ISO day (`YYYY-MM-DD`) of the funding round a "raised within" requirement
 * was decided on. Every key is present (nullable) so the shape stays closed;
 * the evaluator writes `companyRoundOn` null until PRO-317.
 * `sourcingRunScoredRowSchema.checklistEvidence` (`sourcing-run.ts`)
 * validates against the v5 envelope only; every fresh evaluation writes it.
 */
const sourcingChecklistEvidenceDetailSchema = z
  .object({
    ...sourcingChecklistEvidenceDetailV4Schema.shape,
    companyRoundOn: z.iso.date().nullable(),
  })
  .strict();
export type SourcingChecklistEvidenceDetail = z.infer<
  typeof sourcingChecklistEvidenceDetailSchema
>;
```

`z.iso.date()` (zod 4.4.3) accepts `2026-03-15` and refuses `2026-02-30`,
`2026-3-5`, a datetime and the empty string (checked).

Then:

- `sourcingChecklistRequirementEvidenceV4Schema` (`:1132-1140`) points its
  `evidence` at `sourcingChecklistEvidenceDetailV4Schema`. Add
  `sourcingChecklistRequirementEvidenceV5Schema`, identical but with
  `evidence: sourcingChecklistEvidenceDetailSchema`.
- `sourcingChecklistEvidenceV4Schema` (`:1222-1234`) stays exported; its doc
  comment becomes "Historical: nothing writes v4 any more…", and it gains
  `export type SourcingChecklistEvidenceV4 = z.infer<typeof sourcingChecklistEvidenceV4Schema>;`.
- Add `sourcingChecklistEvidenceV5Schema`: the V4 envelope with
  `schemaVersion: z.literal(5)` and the V5 requirement schema, the same
  `.strict().superRefine(checklistEvidenceByteLimitCheck)`.
  `SourcingChecklistEvidence` becomes its inferred type.
- The reader union (`:1248-1256`) gains the V5 member; its comment says "v1 to
  v4 historical, v5 current".
- `packages/contracts/src/index.ts`: export `sourcingChecklistEvidenceV5Schema`
  after `:307` and `type SourcingChecklistEvidenceV4` after `:341`.
- `packages/contracts/src/sourcing-run.ts:10` and `:365`: import and use
  `sourcingChecklistEvidenceV5Schema.nullable()` (D2).

Bytes. Twelve every-field-maximal v5 requirements are 16,179 bytes of compact
JSON (v4: 15,819), inside zod's 16,384. As `jsonb::text` the same row is
16,714 (v4: 16,330), over the SQL backstop. No row the product writes comes
near: a requirement carries either evidence figures or a judgement, never
both (a judgement rule is a requirement's whole rule and its evidence detail is
all null), so the largest real row is about 11,500 bytes as `jsonb::text`.
Limits stay as they are (D9); M2 and M3 add no key.

### 3.3 Writers (`packages/application`)

- `sourcing-checklist-evaluator.ts`: add `companyRoundOn: null` to
  `emptyEvidenceDetail` (alphabetical position, after `companyHeadcount`,
  `:95`); `schemaVersion: 5` at `:735`.
- `sourcing-checklist-judgement.ts:185`: `schemaVersion: 5`.
- `apps/workflows/testkit/verify-sourcing-run-integration.ts:2863`: `!== 5`.
- `employerDefinitionEvidence` (`sourcing-company-facts.ts:849-871`) is
  untouched: it returns a `Pick` that the evaluator spreads over
  `emptyEvidenceDetail`. M2 adds `companyRoundOn` to it.

### 3.4 Readers and the upgrade (`packages/database`)

`sourcing-checklist-evidence-upgrade.ts`: rename the function to
`upgradeChecklistEvidenceToV5` (D7) and add the v5 null:

```ts
/** The per-requirement evidence key schema v5 (PRO-316) added, null. */
const evidenceV5NullDetail = Object.freeze({ companyRoundOn: null });
```

In the requirement mapping spread `...evidenceV5NullDetail,` before
`...evidenceV4NullDetail,` (a stored value still wins, because `...evidence`
comes last), and set `schemaVersion: 5`. The `options` shape is unchanged; a
stored v4 row passes `{ addJudgement: false, addV2Detail: false }`.

- `readChecklistEvidence` (`sourcing-run-repository.ts:544-586`): accept
  `schemaVersion` 1 to 5, return a 5 as is, upgrade the rest with the same two
  options as today. Comment: "…a v3 row, a v4 row (PRO-308) or the current v5
  row (PRO-316: `companyRoundOn`)".
- `readCodeChecklistEvidence` (`sourcing-run-evaluation-repository.ts:115-136`):
  accept 3, 4 and 5, return a 5 as is, upgrade 3 and 4. Comment: a row staged
  before PRO-308 is v3 and one staged before PRO-316 is v4.

### 3.5 A non-null value is undecided until M2 (`sourcing-company-facts.ts`)

In `categoricalOutcome` (`:438-469`), T1's own pattern (`b8578c72b`):

```ts
// PRO-316 (M1): `raisedWithinMonths` is stored but not read until PRO-317.
// A definition that sets it has an undecided operand, so a requirement
// never passes on the other fields alone. A definite fail still decides.
const raisedWithin: Trilean = predicate.raisedWithinMonths === null ? 1 : null;
return andTrilean([
  notAcquired,
  notPublic,
  foundedAfter,
  minRaised,
  raisedWithin,
]);
```

`assessEmployerDefinitionStint` already returns `unresolvedOutcome` with
`needsHistory: false` for a null categorical (`:770-775`), so no history is
planned for such a definition. With the field null the function returns what
it returns today. M2 deletes these lines when it adds the round operand.

### 3.6 A definition edit keeps a stored value (`sourcing-workspace.ts`)

```ts
/** The predicate the definition edit form posts. Every field it carries is
 * required, so an edit states the stage and headcount range explicitly.
 * `raisedWithinMonths` (PRO-316) is absent until the form gains its input
 * (PRO-318): the merge in `replaceSourcingChecklistDefinition` keeps the
 * stored value. */
export type SourcingChecklistDefinitionEditablePredicate = Omit<
  SourcingChecklistDefinition["predicate"],
  "raisedWithinMonths"
>;
```

`replaceSourcingChecklistDefinition`'s merge (`:1426`) already preserves a key
the edit does not carry; nothing else changes there, in
`describeChecklistDefinition` (D6) or in `sourcing-actions.ts`, whose predicate
literal (`:493-513`) and key set (`:406-423`) compile unchanged against the
narrowed type. M3 removes the `Omit` when it adds the input.

### 3.7 Migration `supabase/migrations/20261005010000_sourcing_checklist_evidence_v5.sql`

Copy `20261003000000_sourcing_checklist_evidence_v4.sql` and change only:

- `:8-29`, the header comment: M1 (PRO-316); v5 adds one per-requirement
  key, `companyRoundOn`; nothing computes it; v1 to v4 stay valid and are
  upgraded on read; a row staged `awaiting_judgement` before this deploy is v3
  or v4 when a later settle reads it back, so the settle patch accepts 3, 4
  and 5. Drop the "one-time effect on the chat turn" paragraph; it belongs to
  section 3.8.
- `:31-32`: `values ('20261005010000', '20261005010000', null);`
- `:81`: `= any (array[1, 2, 3, 4, 5])`
- `:84`: `(checklist_evidence_json ->> 'schemaVersion')::integer in (3, 4, 5)`
- `:94-95`, the first column comment: the prefix gains "/ M1 (PRO-316) v5";
  add "v5 the funding round date (`companyRoundOn`, null until the ticket that
  computes it lands)"; "Nothing writes v1 to v4 any more."
- `:97-98`, the second column comment: "(schemaVersion 5, judgement.state
  "none"; a row staged before M1 (PRO-316) is schemaVersion 3 or 4 and is
  upgraded when read back)".
- `:109-110`: `marker` is
  `or (checklist_evidence_value->>'schemaVersion')::integer not in (3, 4)`
  and `replacement` is the same text ending `not in (3, 4, 5)`.
- `:127-128`: `marker` is
  `and ce.checklist_evidence_json->>'schemaVersion' in ('3','4')` and
  `replacement` is the same text ending `in ('3','4','5')`.

Everything else is byte-identical: the `begin` block, both timeouts, the role
and search path, the three other constraint arms, the exactly-one-occurrence
guards and their exception messages, the resets and `commit`. Both functions
are patched through `pg_get_functiondef` and `execute`, so their signatures,
owners, `security definer` and grants are untouched. No grant, RLS, Prisma
projection or backup classification changes: no object is added.

Check: `diff` of the two files shows only the lines listed above.

### 3.8 Migration `supabase/migrations/20261005020000_sourcing_chat_prompt_v17.sql`

Copy `20261004050000_sourcing_chat_prompt_v16.sql` and change only:

- Lines 8-15, the header comment: M1 (PRO-316); prompt v17 is schema-only:
  v16's template byte for byte, and a schema whose definition predicate gains
  the required nullable `raisedWithinMonths`; the template does not teach it
  (v18, PRO-319, does), and until PRO-317 a definition that sets it leaves its
  requirement undecided; retires v16 through the same retire-then-activate
  shape, `gpt-6-sol`, `medium`, `schema_version` 5. Then T1's one-time
  effect, restated: a stored definition lacks the key and the parsed spec
  carries it as null, so the first completed chat turn on a Role with a
  definition appends one version even if nothing else moved.
- Lines 17 and 157: `$prompt_v17$`.
- Line 19: `previous_id` is `'c7000000-0000-4000-8000-000000000016'`.
- Lines 21-81 (the template): unchanged, byte for byte.
- Line 82 (the schema): two insertions, below.
- Line 91: `version_number = 16`.
- Line 100: `'Sourcing chat turn prompt v17 requires the exact reviewed active v16 prompt.'`
- Lines 118 and 124: `version_number = 17`.
- Line 139: `'Sourcing chat turn prompt version 17 conflicts with the reviewed seed.'`
- Lines 151-152: `'c7000000-0000-4000-8000-000000000017'::uuid,` and
  `'sourcing_chat_turn', 17, 'openai', 'gpt-6-sol',`.
- Line 160: `values ('20261005020000', '20261005020000', null);`

The schema line (D21). Each of these two substrings occurs exactly once in
line 82; replace each:

| Find                                                                    | Replace with                                                                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `"maxHeadcount":{"type":["integer","null"]}},"required":["notAcquired"` | `"maxHeadcount":{"type":["integer","null"]},"raisedWithinMonths":{"type":["integer","null"]}},"required":["notAcquired"` |
| `"minHeadcount","maxHeadcount"],"type":"object"}}`                      | `"minHeadcount","maxHeadcount","raisedWithinMonths"],"type":"object"}}`                                                  |

The line grows by exactly 70 characters. On the scratch copy the result passed
the drift test's deep comparison with the section 3.1 contract.

Checks: `diff` of the two files shows only the lines listed above, and lines 21 to 81
do not appear in it.

### 3.9 Pins: what moves, when, and what stays

The pins move twice, once per feature commit (D14). Each literal starts at
whatever M0 left on its line, expected `20261005000000`.

| File                                                           | Commit 1 (`20261005010000`)                                                                                                                     | Commit 2 (`20261005020000`)                                                                               |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `packages/database/src/schema-compatibility.ts`                | Four constants                                                                                                                                  | Four constants                                                                                            |
| `packages/database/test/schema-compatibility.test.ts`          | Four expectations; append the first comment of section 6                                                                                        | Four expectations; append the second comment                                                              |
| `scripts/database/provision-hosted-database.test.ts` inventory | Append `20261005010000_sourcing_checklist_evidence_v5.sql`, name `sourcing_checklist_evidence_v5`, `select 283`                                 | Append `20261005020000_sourcing_chat_prompt_v17.sql`, name `sourcing_chat_prompt_v17`, `select 284`       |
| `supabase/tests/01_foundations_structure.test.sql`             | Count `283`, both revisions                                                                                                                     | Count `284`, both revisions                                                                               |
| `supabase/tests/02_foundations_privileges.test.sql`            | The eight literals                                                                                                                              | The eight literals                                                                                        |
| `supabase/tests/63_sending_day_authorization_runtime.test.sql` | The head; append ", and the checklist evidence v5 migration" to the description                                                                 | The head; append " and the schema-only chat prompt v17 migration"                                         |
| `scripts/database/provision-hosted-database.ts` (bridge)       | `toCurrent`, `toMinimum` and both literals of the `slackContractBridge` check; add `["20261005010000", "20261005010000"],` to the boundary list | Same four literals; add `["20261005020000", "20261005020000"],`                                           |
| `scripts/database/provision-hosted-database.test.ts` (bridge)  | Accepted list: add `["20261005010000", "20261005010000"]`. Refused list: add `["20261005010000", "20261005000000"]`                             | Accepted: add `["20261005020000", "20261005020000"]`. Refused: add `["20261005020000", "20261005010000"]` |
| `.github/workflows/deploy-staging.yml` (bridge)                | The five target literals (`:526-527`, `:626-627`, `:629` at `5e73c7bda`)                                                                        | The same five                                                                                             |
| `scripts/infrastructure/staging-deployment-workflow.test.ts`   | The two target strings (`:824-825`)                                                                                                             | The same two                                                                                              |
| `supabase/tests/140`, `150` to `154`, `177` (prompt version)   | Not touched                                                                                                                                     | `16` to `17` (section 5.6)                                                                                |

Stays, in both commits: M0's migration file, its ledger row and inventory
entry; every existing boundary row, including M0's
`["20261005000000", "20261005000000"]`; M0's comment in
`schema-compatibility.test.ts`; M0's revision assertion in pgTAP `176`; M0's
sentences in the docs; and every literal M0's plan (section 2.3) lists as a
bridge source or an older bridge. The workflow input's description
("reviewed October 5 head" after M0) stays: both M1 revisions are dated
October 5.

After each move, `git grep -n <previous head>` over `.github`, `packages`,
`scripts` and `supabase/tests` must list only the "stays" occurrences.

If M0 lands with D2(b) instead (bridge left at `20261004050000`, its test in
the "retired" form), skip the four bridge rows; nothing else here changes.

### 3.10 Compatibility

| Pairing                                                        | Result                                                                                                                                                                                                                               |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Old build, database at `20261005020000`                        | Refused at readiness: all three floors are the new head. It could not work anyway: the old readers throw on a v5 row, and the old strict predicate rejects the `raisedWithinMonths` key v17 makes the model send and M1 code stores. |
| New build, database at M0's head                               | Refused at readiness (the build's floor is above the database head). It would otherwise write v5 rows the constraint refuses.                                                                                                        |
| New web with old worker, or the reverse, on the new database   | Not a supported state: the floors exclude the old app at readiness, which does not stop a handler already running, so drain the old worker first. Deploy both under the maintenance cutover every floor move needs.                  |
| Rows staged `awaiting_judgement` as v3 or v4 before the deploy | Upgraded to v5 when the batch claim reads them; settle accepts 3, 4 and 5; the finalize fallback keeps the staged version, which the constraint admits.                                                                              |
| Stored v1 to v4 evaluations                                    | Never rewritten; upgraded on read.                                                                                                                                                                                                   |
| Stored specs without the key                                   | Parse with the key null. The next save of that Role's checklist writes it; the first completed chat turn on a Role with a definition appends one version (and so withdraws approval) even when nothing else moved.                   |

## 4. Implementation steps

`pnpm check` after steps 5 and 9. Stage new migration files before linting.

1. **Branch.** Cut from M0's branch head; record the SHA. Re-run the greps of
   section 2.5 and fix any line that M0 moved.
2. **Evidence contract.** Section 3.2, then `packages/contracts` tests (5.1).
3. **Evidence writers and readers.** Sections 3.3 and 3.4; application,
   database, web and `scripts/local` test fixtures (5.2 to 5.5: every
   all-null detail gains `companyRoundOn: null`, every typed evidence literal
   becomes `schemaVersion: 5`).
4. **Evidence migration and pins.** Section 3.7; pgTAP (5.6, the `179`, `180`
   and new `182` parts); section 3.9, commit 1 column.
5. **Commit 1** (section 12). `pnpm check`.
6. **Predicate contract.** Section 3.1, then contract tests (5.1).
7. **Guard, edit type and fixtures.** Sections 3.5 and 3.6; application and web
   tests (5.2, 5.4: every typed predicate literal gains
   `raisedWithinMonths: null`, plus the new cases).
8. **Prompt migration, drift test and pins.** Section 3.8; the drift test
   (5.5); pgTAP prompt pins (5.6); section 3.9, commit 2 column.
9. **Commit 2.** `pnpm check`.
10. **Docs.** Section 8. Commit 3.
11. **Gates.** Section 7.

Between steps 6 and 8 the drift test fails by design (the contract is ahead of
v16's schema); do not commit there.

## 5. Test plan

### 5.1 `packages/contracts`

`test/sourcing-checklist.test.ts`:

- "reads an old six-key definition back with three null fields" (`:1200`):
  retitle "… with four null fields" and add `raisedWithinMonths: null`.
- New, beside it (`definitionSpec` helper): a nine-key stored predicate (the
  v16-era shape) parses with `raisedWithinMonths: null`; `1`, `12` and `120`
  are kept; `0`, `121`, `-1`, `1.5` and `"12"` are refused; it is accepted
  with `fundingStages` null and with `fundingStages: ["ipo"]`.
- "requires exactly the keys the definition predicate zod schema knows"
  (`:1389`) passes unchanged and now covers ten keys. Add:
  `definitionDef.properties.predicate.properties.raisedWithinMonths` equals
  `{ type: ["integer", "null"] }` and is the last entry of `required`.
- Evidence. Keep the "evidence v4 and the reader union (PRO-308)" block
  (`:1412-1545`) unchanged as the historical proof. Add "evidence v5 and the
  reader union (PRO-316)", whose `evidenceDetailV5Nulls` is
  `evidenceDetailV4Nulls` plus `companyRoundOn: null`:
  - a v5 row with all sixteen keys parses under
    `sourcingChecklistEvidenceV5Schema` and the union;
  - `companyRoundOn: "2026-03-15"` parses; `"2026-02-30"`, `"2026-3-5"`,
    `"2026-03-15T00:00:00Z"`, `""` and `20260315` are refused;
  - a v5 row missing `companyRoundOn` is refused; a v4-shaped detail under
    `schemaVersion: 5` is refused; a v5-shaped detail under `schemaVersion: 4`
    is refused (strict);
  - a historical v4 row still parses under the union and under
    `sourcingChecklistEvidenceV4Schema`, and is refused by
    `sourcingChecklistEvidenceV5Schema`;
  - twelve every-field-maximal v5 requirements (the `:1502` fixture plus
    `companyRoundOn: "2026-03-15"`) are at most 16,384 bytes and parse.

`test/sourcing-run.test.ts`: a scored checklist row with v5 evidence parses;
the same row with v4 evidence is refused (D2).

`test/sourcing-chat-estimate-tool.test.ts:90-92`: add `"raisedWithinMonths"`
to the `arrayContaining`.

### 5.2 `packages/application`

Fixture edits (section 2.7 lists the lines):

- `allNullDetail` in `sourcing-checklist-evaluator-age.test.ts:18`,
  `-inferred-gender.test.ts:31`, `-v4.test.ts:21` and `emptyEvidence` in
  `sourcing-checklist-judgement.test.ts:7`: add `companyRoundOn: null`.
- `schemaVersion` 4 to 5: `-inferred-gender.test.ts:270`,
  `sourcing-checklist-judgement.test.ts:44`, `-v4.test.ts:166` and `:348`
  (`toBe(5)`).
- `sourcingChecklistEvidenceV4Schema` to `sourcingChecklistEvidenceV5Schema`
  where a test parses evaluator output: `-age.test.ts:4`, `:177`;
  `-inferred-gender.test.ts:4`, `:148`; `-v4.test.ts:4`, `:172`, `:310`
  (retitle "writes evidence that parses under the v5 schema"). The file name
  `sourcing-checklist-evaluator-v4.test.ts` stays.
- Typed predicate literals gain `raisedWithinMonths: null`:
  `sourcing-chat-estimate.test.ts:446-456`;
  `sourcing-checklist-evaluator.test.ts:767-781` (the shared
  `highGrowthDefinition`; the five errors at `:879` to `:1272` are spreads of
  it); `sourcing-company-facts-selection.test.ts:14-29` (the shared
  `highGrowth`; the errors at `:90` to `:428` are spreads of it);
  `sourcing-company-facts.test.ts:154-164`, `:285-295`, and the `definition()`
  helper at `:311-329`.

New cases:

- `sourcing-company-facts.test.ts`, with the `close()` helper: a Series C
  definition that passes a stint returns closeness `null` once
  `raisedWithinMonths: 12` is set; the same definition also requiring
  `notAcquired`, against an acquired company, still returns `0`; with
  `raisedWithinMonths: null` the result equals today's. And
  `planCompanyHistoryNeeds` names no company for a `while_there` definition
  that sets the field.
- `sourcing-checklist-evaluator-v4.test.ts`: an `employer_definition`
  requirement on such a definition is `unverified`, the row bands Near-miss,
  and its evidence has `companyRoundOn: null` and `companyStage: null`.
- `sourcing-checklist-evaluator.test.ts`: one existing checklist case also
  asserts `checklistEvidence.schemaVersion === 5` and that every requirement's
  evidence has the key `companyRoundOn` with value null.
- `sourcing-workspace.test.ts`, in "PRO-308 stored audit text and the
  definition-edit merge" (`:1700`): a spec whose stored definition has
  `raisedWithinMonths: 12`, edited through
  `replaceSourcingChecklistDefinition` with a nine-key predicate, keeps `12`;
  the same through `saveSourcingChecklistTuning` saves a spec with `12`; and
  `describeChecklistDefinition`'s text for it is unchanged from today's
  (pins D6).

### 5.3 `packages/database`

- `sourcing-run-repository.test.ts`: `expectedChecklistEvidence` (`:587-603`)
  becomes `schemaVersion: 5` with `companyRoundOn: null`; rename the block
  (`:642`) "checklist evidence upgrade to v5 (PRO-308, PRO-316)"; the v2 and
  v3 cases expect `schemaVersion: 5` and the extra null; "passes a v4 row
  through unchanged" becomes "upgrades a v4 row, keeping its values" (expects
  `schemaVersion: 5`, `estimatedAge: 31`, `companyRoundOn: null`); add "passes
  a v5 row through unchanged" (with `companyRoundOn: "2026-03-15"`, asserted
  by `toEqual`); "refuses a v5 row" becomes "refuses a v6 row". Keep a v1 case
  through `expectedChecklistEvidence`.
- `sourcing-run-evaluation-repository.test.ts`: the staged evidence at
  `:133-135` becomes v5 with `companyRoundOn: null`, so `:201` still expects a
  pass-through; rename the block at `:226` "…across the PRO-308 and PRO-316
  version bumps"; "upgrades a staged v3 row to v4" (`:276`) becomes "to v5"
  with the extra null; "passes a staged v4 row through" (`:304`) becomes
  "upgrades a staged v4 row to v5"; add "passes a staged v5 row through";
  "refuses a staged v5 row" (`:322`) becomes "refuses a staged v6 row". The
  settlement literal at `:365` becomes v5 too (it passes either way).
- `schema-compatibility.test.ts`: section 3.9.

### 5.4 `apps/web`

- `sourcing-results.test.tsx`: the evidence builders at `:553`, `:658` and
  `:874` become `schemaVersion: 5` with `companyRoundOn: null` (clears the nine
  type errors). No rendering assertion changes: `whyDetails` does not read the
  key.
- `sourcing-checklist.test.tsx:1007-1024` and `:1063-1080`, and
  `sourcing-view-model.test.ts:695-705` and `:724-734`: typed predicate
  literals gain `raisedWithinMonths: null`. The `renderDefinition` helper at
  `:1116-1147` compiles through its cast; add the key to its type and literal
  as well so the fixture matches the contract.
- `sourcing-actions.test.ts`: "saves a definition edit" (`:1676-1731`) adds
  `raisedWithinMonths: null` to the exact predicate. New case, "keeps a stored
  raisedWithinMonths the form does not post": `checklistWorkspace` with the
  `high-growth` definition's predicate carrying `raisedWithinMonths: 12`, the
  unchanged `tuningDefinitionForm()`, and the saved spec's predicate
  `objectContaining({ raisedWithinMonths: 12 })`. New case: a form that posts a
  `raisedWithinMonths` field is refused `invalid-request` (the exact key set).
- `apps/web/e2e`: no edit. `sourcing-fixture.ts` runs the real evaluator and
  the real SQL doors, so it writes v5 once both land; no spec asserts a
  version.

### 5.5 `scripts`

- `scripts/local/sourcing-canary.test.ts:234`: `schemaVersion: 5 as const`.
- `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`:
  - header comment: add "M1 (PRO-316) repoints this to prompt v17, a
    schema-only prompt whose template is v16's byte for byte and whose only
    schema change is the definition predicate's `raisedWithinMonths`. The
    teaching template is v18's.";
  - `migrationUrl` names `20261005020000_sourcing_chat_prompt_v17.sql`; the
    assert message and the titles of the four tests that use
    `readEmbeddedSchema()` say v17;
  - new test "prompt v17's template is identical to v16's": the
    `$prompt$…$prompt$;` captures of the two files are equal strings;
  - new test "prompt v17's schema is v16's plus raisedWithinMonths, byte for
    byte": applying section 3.8's two replacements to v16's captured schema
    string yields v17's captured string, and each find-string occurs once;
  - the five tests that name the v15 and v16 files stay as they are: they
    describe the template v17 carries (D15).
- `provision-hosted-database.test.ts` and
  `staging-deployment-workflow.test.ts`: section 3.9.

### 5.6 pgTAP

- New `supabase/tests/182_sourcing_checklist_evidence_v5.test.sql`, a copy of
  `180` with: fixture ids `…000000018201` to `…018208`, the email
  `checklist-evidence-v5-fixture@example.com`, the slug
  `checklist-evidence-v5-fixture`, idempotency key `r-checklist-evidence-v5`;
  the revision assertion for `20261005010000`; constraint patterns
  `%ARRAY[1, 2, 3, 4, 5]%` and `%ANY (ARRAY[3, 4, 5])%`; function patterns
  `%schemaVersion%not in (3, 4, 5)%` and `%in (''3'',''4'',''5'')%`; the chunk's
  first row v5 with `"companyRoundOn":null` after `"stageMeasured":null` and
  its second row the in-flight **v4** row (180's first row); stored-version
  assertions `'5:true:true'` (using `? 'companyRoundOn'`) and `'4:true'`; the
  refusal case sets `schemaVersion` `6`; the last three cases as in `180` on
  the v5 row. Plan 10.
- `180`: the constraint patterns and descriptions become "1 to 5" / "v3, v4 or
  v5" (`:19-28`); the function patterns become the v5 strings (`:30-41`); the
  refusal case sets `'6'` and says "a schemaVersion 6 evaluation is refused"
  (`:191-198`); add to the header comment "M1 (PRO-316) later admitted v5; the
  catalogue assertions state the current definitions." Plan stays 10.
- `179`: the comment at `:464-466` says the door admits v3, v4 and v5; the
  refused row (`:471`) becomes `"schemaVersion":6` and its description "a
  schemaVersion 6 settle row is refused"; the eligible row (`:487`) settles as
  `"schemaVersion":5` with `"companyRoundOn":null` in both requirements'
  evidence; the assertion at `:538-546` becomes `? 'companyRoundOn'`,
  `'5:true'`, "the row settled as v5 is stored as v5 beside its v3-staged
  batch peers". Plan stays 68.
- Prompt pins, commit 2: `140` plan 30, `'17:openai:gpt-6-sol'`, the comment
  gains "; M1 (PRO-316) retires v16 and activates the schema-only v17", the
  description "…version 17…, after M1 retires v16", and a new `ok` "the v16
  prompt is retired rather than deleted" after the v15 one; `150` to `154` the
  same value, comment and description; `177` `'17'` and "prompt v17 is the
  sole active sourcing chat turn prompt".
- `01`, `02`, `63`: section 3.9.

### 5.7 Corpus replay

`packages/integrations/test/fixtures/sourcing-chat-evaluation.json` is not
edited and nothing is re-recorded (D16). It replays because the recorded
answers lack the key and zod defaults it to null, and because T1 already made
the one comparison that needed it read its base through the schema
(`sourcing-chat-evaluation.test.ts`, `a759a5d36`). The scratch run passed all
1,272 integration tests with the new contract. The assertions at `:1469-1474`
stay: `promptVersion` 16 is what was recorded, exactly as T1 left 14 in place
under v15, and `templateHash` is checked for shape only (v17's template hash
equals v16's in any case). M4 re-records on v18.

## 6. Migration, schema floor and prompt drift

Two migrations, the 283rd and 284th revisions (after M0's 282nd). Each raises
the head and all three floors to itself (D12). Comments to append in
`packages/database/test/schema-compatibility.test.ts`, after M0's:

```ts
//
// M1 (PRO-316, 20261005010000) widens the checklist evidence constraint and
// the two judgement functions to admit schema v5 (`companyRoundOn`). A
// build that predates it cannot read a v5 row, so the head and every floor
// raise to it.
```

```ts
//
// 20261005020000 is the schema-only chat prompt v17, whose output schema
// makes `raisedWithinMonths` a required key of a definition predicate. An
// older build's strict predicate rejects that key, so the head and every
// floor follow it, as they did for v13 to v16.
```

Drift: section 5.5. No Prisma projection, grant, RLS or backup classification
changes. `pnpm lint:pg-catalog-names` needs no new name: both files reuse the
`pg_catalog` references of the files they are copied from.

## 7. Validation

Implementer, no local Supabase stack:

```sh
pnpm --filter @provena/contracts test
pnpm --filter @provena/application exec vitest run test/sourcing-checklist test/sourcing-company-facts test/sourcing-workspace test/sourcing-chat-estimate
pnpm --filter @provena/database exec vitest run test/sourcing-run-repository test/sourcing-run-evaluation-repository test/schema-compatibility
pnpm --filter @provena/integrations exec vitest run test/sourcing-chat-evaluation
pnpm --filter @provena/web exec vitest run src/features/roles
pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts scripts/database/provision-hosted-database.test.ts scripts/infrastructure/staging-deployment-workflow.test.ts scripts/local/sourcing-canary.test.ts
pnpm lint:schema-compatibility && pnpm lint:pg-catalog-names && pnpm lint:migration-authority
pnpm exec prettier --check AGENTS.md README.md docs && git diff --check
pnpm check
```

plus the two migration `diff` checks of sections 3.7 and 3.8. `pnpm check`
runs after commit 1 and again after commit 2.

Orchestrator:

| Scope    | Command                                                                                                                                                                                                       | Local Supabase stack |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| Database | `pnpm check:database:core` (pgTAP `01`, `02`, `63`, `140`, `150` to `154`, `177`, `179`, `180`, `182`; resets local data)                                                                                     | **Yes**              |
| Worker   | `pnpm local:setup`, then `pnpm test:integration` (the checklist scenario asserts stored evidence is v5)                                                                                                       | **Yes**              |
| Browser  | `pnpm local:setup`, `pnpm build:test`, then `pnpm --filter @provena/web exec playwright test e2e/sourcing-checklist.spec.ts e2e/sourcing-scan.spec.ts e2e/sourcing-lineage.spec.ts e2e/sourcing-chat.spec.ts` | **Yes**              |
| Remote   | `CI` and `Database` on the pull request head (`bash scripts/codex/ci-status.sh <PR>`)                                                                                                                         | No                   |

The integration check and the browser specs matter because they write
evidence through the real worker and the real doors: a v5 row the constraint
refused would fail them. Not required: `pnpm backup:recovery:smoke` (no backup
change). The implementer makes no provider
call and runs no stateful database command.

## 8. Documentation

**`AGENTS.md`**: one new paragraph directly after M0's paragraph (which follows
the T7 paragraph) and before "Verify this boundary…" (D17):

> The contract for "raised a round within the last N months" exists, and
> nothing sets or evaluates it yet (M1, PRO-316; migrations `20261005010000`
> and `20261005020000`). A `company_class` definition's predicate gains
> `raisedWithinMonths` (1 to 120, nullable, default null, so stored specs still
> parse); null places no condition, a value with `fundingStages` means a round
> at one of those stages, a value without means any equity round, and
> `fundingStages: ["ipo"]` reads the IPO date. Prompt v17 retires v16 through
> the same retire-then-activate shape with v16's template byte for byte and a
> schema that adds the key, on `gpt-6-sol` at `medium` effort and
> `schema_version` 5; the head and all three floors move to `20261005020000`
> and the staging bridge's target follows. Stored checklist evidence moves to
> schema v5, one more nullable per-requirement key, `companyRoundOn` (an ISO
> day), written as null; migration `20261005010000` admits it beside v1 to v4,
> which the database repositories upgrade on read. No template teaches the
> field and no form sets it. A definition that carries a value leaves its
> requirement undecided ("Not known") rather than passing on its other fields,
> and a definition edit from the Sourcing tab keeps a stored value. The first
> completed chat turn on a Role whose stored definition lacks the key appends
> one version. The evaluation fixture stays as recorded on v16 and still
> replays. Evaluation, the form field and chips, and the teaching prompt are
> PRO-317 to PRO-319.

**`README.md`**: in the S6 paragraph (`:1565-1567` at `5e73c7bda`) extend the
chain "then by v16 (PRO-314), which teaches them" with ", then by v17
(PRO-316), which keeps v16's template and adds one definition key nothing
reads yet". New paragraph after M0's:

> A company definition can now store "raised a round within the last N
> months" (`raisedWithinMonths`, PRO-316), and checklist evidence is schema v5
> with a `companyRoundOn` date. Nothing evaluates, teaches or edits the field
> yet: a definition that carries it reads "Not known". See `AGENTS.md`.

**`docs/SUPABASE_IMPLEMENTATION.md`**: after M0's paragraph add

> PRO-316 then adds two migrations: checklist evidence schema v5
> (`20261005010000`), which widens the evaluation constraint and the two
> judgement functions to admit it, and the schema-only sourcing chat prompt
> v17 (`20261005020000`). The head and every floor follow each, because a
> build that predates them can neither read a v5 evidence row nor parse the
> key v17 adds.

and in the next paragraph set the head and three minimums to
`20261005020000`, the revision count to 284, and the bridge sentence's last
boundary to `20261005020000`.

**`docs/DATABASE_ARCHITECTURE.md`**, `candidate_evaluations`, after the S6
sentence that ends "…`state = 'none'` row." (D19):

> T1 (PRO-308) and M1 (PRO-316) widen the same arm to `schemaVersion` 1 to 5
> and tie `ai_run_id` to a complete judgement on v3, v4 or v5 evidence. v4
> adds the age, graduation, gender and company stage and size figures; v5 adds
> `companyRoundOn`, the day of a funding round, a company fact and not personal
> data.

**`docs/OPERATIONS_RUNBOOKS.md`**, "Runbook: rolling back the
people-and-company-attribute chat prompt": replace "ship a v17 that carries
v15's template and schema byte for byte instead" with "ship a new version that
carries v15's template and schema byte for byte instead", and add after that
paragraph:

> Prompt v17 (PRO-316) keeps v16's template and adds one nullable key,
> `raisedWithinMonths`, to the definition predicate. To withdraw it, ship a
> forward migration whose new version carries v16's template and v16's schema
> byte for byte, and keep the PRO-316 code: its contract reads a missing key
> as null, so the older schema needs no code change. Do not revert the code
> once the release has served traffic. Checklist versions saved since then
> carry the key and evaluations are schema v5, and the earlier build can parse
> neither.

**`docs/plans/company-funding-milestones/`**: add this file; in `plan.md`
update M1's row (status, pull request), the validation table and the progress
log. Set this file's status to `Done` when M1 merges.

No edit: `docs/PRD.md` (no user-visible behaviour),
`docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` (no event or worker change),
ADRs.

## 9. Base and rebase

- Cut from `feat/pro-315-m0-run-caps` once M0's three commits exist. If M0 is
  rebased, rebase M1 onto it and repeat section 2.5's greps; conflicts are
  confined to the pin lines and the docs paragraphs, and M1's side is always
  "M0's value, then mine".
- Files both slices touch: the pin files of section 3.9,
  `packages/contracts/src/sourcing-run.ts` (M0 `:96`, M1 `:10` and `:365`),
  `packages/application/src/sourcing-company-facts.ts` (M0 the page-cap
  constant near `:1155`, M1 `:438-469`), `AGENTS.md`, `README.md`,
  `docs/SUPABASE_IMPLEMENTATION.md`, `docs/OPERATIONS_RUNBOOKS.md`, `plan.md`.
- If `main` moves the schema head, `deploy-staging.yml` or the provisioning
  script before M0 lands, M0 resolves it and M1 re-reads section 2.5.
- M2 and M3 start from M1's tip. They own: the round operand that replaces
  section 3.5's lines and fills `companyRoundOn` (M2); removing section 3.6's
  `Omit`, the form field and the chip text (M3).

## 10. Risks and rollback

| Risk                                                                                            | Mitigation                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI strict mode refuses the new schema                                                       | The entry is the exact form `foundedAfter`, `minHeadcount` and `maxHeadcount` already use in the accepted v15 and v16 schemas; no new keyword. M4's recording is the first live call. |
| The untaught model sets the key (it is required in its answer)                                  | Section 3.5: undecided, never a pass. A value outside 1 to 120 fails zod and takes the existing one repair round.                                                                     |
| A no-change chat turn on a Role with a definition appends a version once and withdraws approval | Same one-time effect as T1; stated in the migration comment and `AGENTS.md`.                                                                                                          |
| An in-flight `awaiting_judgement` row staged as v3 or v4                                        | Reader upgrades 3 and 4; settle and the constraint admit 3, 4 and 5; pgTAP `179` and `182` cover it.                                                                                  |
| A function body differs from the marker (another migration changed it first)                    | The exactly-one-occurrence guard aborts the migration. Verified absent at `5e73c7bda`; M0's migration replaces only `claim_sourcing_run_page`.                                        |
| A pin missed or a bridge source moved by mistake                                                | Section 3.9's grep after each move; the two infrastructure tests; pgTAP `01`, `02`, `63`.                                                                                             |
| The staging lane edits the bridge lines again before M1 merges                                  | Rebase, keep the lane's version except the target literals, re-run the two infrastructure tests. If the lane retired the bridge, drop the bridge rows of section 3.9.                 |
| Evidence grows past the SQL byte backstop                                                       | Section 3.2: the largest row the product can write is about 11,500 bytes as `jsonb::text`.                                                                                            |
| Mixed web and worker versions                                                                   | Section 3.10: the floors exclude the old build; release both under the maintenance cutover.                                                                                           |

Rollback, by how far the change has gone:

- Not applied to any hosted database: revert the pull request.
- Applied, and the new build has written nothing: revert the code and ship a
  forward migration that activates a new prompt version with v16's template
  and schema, moving the head, floors, bridge target and pgTAP pins. The
  evidence migration stays; admitting v5 harms nothing.
- The new build has saved a checklist version or an evaluation: roll forward
  only, as the runbook paragraph in section 8 says.

Never edit an applied migration.

## 11. Decisions

Each is taken as recommended; none is open.

| ID  | Decision                                               | Options                                                                                                                                                                                        | Taken and why                                                                                                                          |
| --- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Validator for `companyRoundOn`                         | (a) **Recommended:** `z.iso.date()` inline. (b) `z.string().regex(/^\d{4}-\d{2}-\d{2}$/u)`. (c) A new exported `isoDaySchema`.                                                                 | (a). Built into zod 4, refuses impossible dates, and is what the one existing zod day schema uses. (c) adds an export one field needs. |
| D2  | `sourcingRunScoredRowSchema.checklistEvidence`         | (a) **Recommended:** the v5 schema only. (b) Keep the reader union.                                                                                                                            | (a). The ticket and the code's own comments say so; the scratch run showed no new type error.                                          |
| D3  | JSON Schema entry                                      | (a) **Recommended:** `{ type: ["integer", "null"] }`. (b) Add `minimum: 1, maximum: 120`.                                                                                                      | (a). The stored schemas use no numeric bound keyword; an unproven keyword risks a `400` on every chat turn, as v9 to v12 did.          |
| D4  | A definition with a non-null value before M2           | (a) **Recommended:** an undecided operand in `categoricalOutcome`. (b) Ignore the field.                                                                                                       | (a). T1's precedent and the fail-closed rule: (b) would Match on stage alone under a spec that claims a window nobody shows or checks. |
| D5  | Keeping a stored value across an edit                  | (a) **Recommended:** `Omit` the key from the editable type; the existing merge keeps it. (b) The web action reads the stored value and re-posts it. (c) Add the form field now.                | (a). T1's shape; no web change. (c) is M3.                                                                                             |
| D6  | Audit text and the card summary line                   | (a) **Recommended:** unchanged; M2 owns `describeChecklistDefinition`, M3 the card. (b) Name the field in the audit text now.                                                                  | (a). The project plan assigns them, and a test pins that M1 leaves the text alone.                                                     |
| D7  | Upgrade function                                       | (a) **Recommended:** rename to `upgradeChecklistEvidenceToV5`, one step from any version. (b) Chain a second function after `…ToV4`.                                                           | (a). One spread more; two readers, two imports.                                                                                        |
| D8  | A v4 row at the read boundary                          | (a) **Recommended:** upgrade to v5. (b) Pass v4 through and widen the application type.                                                                                                        | (a). Every other reader keeps seeing one shape.                                                                                        |
| D9  | Evidence byte limits                                   | (a) **Recommended:** unchanged in zod and SQL. (b) Raise the SQL backstop above zod's limit.                                                                                                   | (a). The over-limit row cannot be produced; (b) rewrites a limit for a case that does not occur.                                       |
| D10 | Versions the settle door and completeness check accept | (a) **Recommended:** 3, 4 and 5. (b) 4 and 5.                                                                                                                                                  | (a). A v3 row staged before T1 may still be in flight; dropping 3 buys nothing.                                                        |
| D11 | pgTAP shape                                            | (a) **Recommended:** new `182` modelled on `180`; edit `179` and `180` in place. (b) Replace `180`.                                                                                            | (a). T1 did the same to `179`.                                                                                                         |
| D12 | Floors                                                 | (a) **Recommended:** both migrations raise the head and all three floors. (b) Head only for the prompt.                                                                                        | (a). An old build fails against either (section 3.10); every prompt migration since v13 has.                                           |
| D13 | Staging bridge target                                  | (a) **Recommended:** re-pin to each new head and add its boundary, as M0's D2 rules. (b) Leave it, so it refuses.                                                                              | (a). M0's ruling names M1; the staging release is in flight.                                                                           |
| D14 | Commit shape                                           | (a) **Recommended:** two vertical feature commits (evidence v5; field and prompt v17), each with its migration and pins, then docs. (b) One feature commit. (c) Migrations first, code second. | (a). Each commit is green and a working product. (c) leaves a commit whose prompt the code rejects; (b) hides two changes in one.      |
| D15 | Drift test's v15-to-v16 template tests                 | (a) **Recommended:** keep, and add the v17 identity and two-insertion tests. (b) Delete them.                                                                                                  | (a). They describe the template v17 carries; M4 rewrites them for v18.                                                                 |
| D16 | Evaluation fixture                                     | (a) **Recommended:** untouched; `promptVersion` 16 stays asserted. (b) Re-record on v17.                                                                                                       | (a). T1 did this under v15; M4 records on the teaching prompt.                                                                         |
| D17 | Where the `AGENTS.md` paragraph goes                   | (a) **Recommended:** a new paragraph after M0's, at the end of the Sourcing run. (b) Inside the S6 paragraph beside T1's sentences.                                                            | (a). T2 to T7 and M0 each appended there; the S6 paragraph is already five versions long.                                              |
| D18 | Runbook                                                | (a) **Recommended:** fix the "ship a v17" wording and add a v17 paragraph. (b) Leave it for M4's v18 entry.                                                                                    | (a). The current text names v17 as something that does not exist.                                                                      |
| D19 | `docs/DATABASE_ARCHITECTURE.md`                        | (a) **Recommended:** one sentence correcting "1-3" to the current versions. (b) No edit, as T1.                                                                                                | (a). The constraint is the document's subject and M1 changes it.                                                                       |
| D20 | Position of the new key                                | (a) **Recommended:** last in the zod object, in `properties` and in `required`. (b) Alphabetical.                                                                                              | (a). `required` is ordered, and section 3.8's recipe appends.                                                                          |
| D21 | Producing v17's schema line                            | (a) **Recommended:** two exact insertions into v16's line. (b) Rebuild the envelope from the contracts with `JSON.stringify`.                                                                  | (a). Byte-minimal, proven against the contract, and testable as a string equality.                                                     |

## 12. Commit plan

Messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`. No AI attribution of any
kind, in commits or the pull request. Stage explicit paths.

1. `feat(sourcing): store checklist evidence as schema v5 with a round date`

   Body: evidence v5 adds the nullable per-requirement key `companyRoundOn`,
   written null; the evaluator and the judgement resolver write v5 and the
   repositories upgrade stored v1 to v4 rows on read; migration
   `20261005010000` admits v5 in the evaluation constraint, the settle door and
   the completeness check; the head, the three floors and the staging bridge's
   target move to it.
   Files: `packages/contracts` (checklist, run, index, tests);
   `packages/application` (evaluator, judgement, tests); `packages/database`
   (upgrade, two repositories, compatibility, tests); `apps/web`
   (`sourcing-results.test.tsx`); `apps/workflows/testkit/verify-sourcing-run-integration.ts`;
   `scripts/local/sourcing-canary.test.ts`; the
   migration; pgTAP `01`, `02`, `63`, `179`, `180`, `182`; the provisioning
   script and test; `deploy-staging.yml` and its test.
   Footer: `Refs: PRO-316`

2. `feat(sourcing): add raisedWithinMonths to company definitions with chat prompt v17`

   Body: the predicate gains a nullable 1-to-120 month window that defaults to
   null, in zod and in the strict JSON Schema; nothing evaluates it, a
   definition that sets it is undecided, and a definition edit keeps a stored
   value; prompt v17 is v16's template with the widened schema; the head, the
   floors and the bridge target move to `20261005020000`.
   Files: `packages/contracts` (checklist, tests); `packages/application`
   (company facts, workspace, tests); `apps/web` (three test files); the drift
   test; the migration; pgTAP `01`, `02`, `63`, `140`, `150` to `154`, `177`;
   `schema-compatibility.ts` and its test; the provisioning script and test;
   `deploy-staging.yml` and its test.
   Footer: `Refs: PRO-316`

3. `docs(sourcing): record the raisedWithinMonths contract, evidence v5 and prompt v17`

   Files: `AGENTS.md`, `README.md`, `docs/SUPABASE_IMPLEMENTATION.md`,
   `docs/DATABASE_ARCHITECTURE.md`, `docs/OPERATIONS_RUNBOOKS.md`,
   `docs/plans/company-funding-milestones/`.
   Footer: `Refs: PRO-316`

`pnpm check` is green after each. After commit 1 the product writes and reads
v5 with prompt v16 still active, which is a complete state.

## 13. Handoff

The implementer reports: the pull request link and its base; M0's branch head
SHA at cut time and at the last rebase; the three commit SHAs; any line or
value in sections 2.5 and 3.9 that differed on M0's branch; the output of
every implementer command in section 7; the two migration `diff` outputs; and
the `git grep` results of section 3.9. The orchestrator adds the results of
`pnpm check:database:core`, `pnpm test:integration`, the four browser specs
(naming any taken from CI) and the `CI` and `Database` runs.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                                         | Next step            |
| ---------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| 2026-10-03 | `5e73c7bda` | Plan written. Scratch-copy run: contract changes applied outside the repository; `tsc` and `vitest` per package gave section 2.7; v17's schema line built by section 3.8's recipe passed the drift comparison. No repository file changed. | Cut the branch on M0 |
| 2026-10-03 | `5725bfd07` | Implemented on M0's tip `aadf2abf0`: evidence commit `f29b20ac4`, field and prompt v17 commit `5725bfd07`; `pnpm check` green at both. Database, integration and browser checks are the orchestrator's.                                    | Review               |
