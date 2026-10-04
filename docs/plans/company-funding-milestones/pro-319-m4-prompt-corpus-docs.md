# PRO-319 (M4): chat prompt v18, the evaluation corpus, the docs and the live check for funding milestones

| Field                    | Value                                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                                                                                                     |
| Owner                    | Shivam Suri (implementer: one agent in its own worktree; paid live steps: the orchestrator)                                                                                                  |
| Tracking                 | [PRO-319](https://linear.app/provena-os/issue/PRO-319), project P-PRO-16                                                                                                                     |
| Target                   | [Company funding milestones](./plan.md), slice M4 (last)                                                                                                                                     |
| Branch                   | `feat/pro-319-m4-prompt-corpus-docs`, cut from M3's branch tip (`feat/pro-318-m3-sourcing-tab`). Stack: plan, M0, M1, M2, M3, M4                                                             |
| Pull request base        | M3's pull request (stacked). Retarget as the stack merges                                                                                                                                    |
| Verified repository base | `5e73c7bdacf47c5fae60786c72d7e2083559a8fb` (`main`) for every `path:line`. M0 is implemented (`aadf2abf0`); M1 is half implemented (`f29b20ac4` plus a working tree); M2 and M3 are plans    |
| Last verified            | 2026-10-03                                                                                                                                                                                   |
| Review cadence           | Re-verify section 2.6 (pins) and section 8 (M3's copy keys and M2's evidence keys) on M3's tip when this branch is cut, and again if M1, M2 or M3 is force-updated before the live recording |

Worktree: `/Users/shivamsuri/provena_src/provena-os/.claude/worktrees/pro-319-m4`. Use Node `24.19.0`
and pnpm `11.24.0` for every command.

Every decision is settled in section 13 and the plan is written as if each recommended option is
taken. Nothing is left open. Section 16 lists where this plan departs from the ticket text and
from the M1 to M3 plans.

This is a planning document. Nothing in it is live.

## 1. Outcome

The Sourcing chat agent drafts "raised a round within the last N months" from plain requests. The
evaluation corpus proves it on recorded live turns, the docs say what is live, and the owner's
sentence is run through the real chat and scan workers in the local app.

### Acceptance

| #   | Criterion                                                                                                                                                                                                                                                                               | Where                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| A1  | Prompt **v18** is the one active `sourcing_chat_turn` prompt: v17 retired, `gpt-6-sol`, effort `medium`, `schema_version` 5, schema byte-identical to v17's.                                                                                                                            | Sections 5, 6        |
| A2  | The drift test is green against v18 and proves the template differs from v17's in exactly four paragraphs (definitions, the `find_companies` example list, routing, reply) with the paragraph count unchanged.                                                                          | Section 5.4          |
| A3  | Head, three floors, the staging bridge's target and every prompt-version pin move to `20261005030000` / `18`.                                                                                                                                                                           | Section 6.2          |
| A4  | Seven new corpus cases replay through the real adapter and `runSourcingChatTurn`: first on hand-authored provisional answers (the tree is green before any paid call), then on the live recording. `recently_funded` is asserted as a question or a checklist definition, never a list. | Section 7            |
| A5  | The fixture is re-recorded live on v18: 51 live cases, `recording.promptVersion` 18. At least 43 of the 44 carried-over live cases pass their `expect` (v16: 44 of 44; the first v16 run: 42 of 44).                                                                                    | Section 9, B4 and B5 |
| A6  | Live, through the real worker (project plan A1): the owner's sentence produces a Checklist card that reads "raised Series C in the last 12 months".                                                                                                                                     | Section 9, B3        |
| A7  | In that run (project plan A2): at least one Match shows a Series C round dated inside the window and no Match shows a round outside it. Reported: matches, near-misses, how many kept people had the milestone decided, credits.                                                        | Section 9, B3        |
| A8  | Docs: `AGENTS.md`, `README.md`, `docs/PRD.md` §3.2, `docs/SUPABASE_IMPLEMENTATION.md`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`, `docs/OPERATIONS_RUNBOOKS.md` and `plan.md` describe what is live; a v18 rollback entry exists.                                                     | Section 10           |
| A9  | `pnpm check` green at every commit; `CI` and `Database` green on the pull request head.                                                                                                                                                                                                 | Section 11           |

### Ticket and plan statements refined here

| Statement                                                                                                        | Finding                                                                                                                                                                                                                              | Settled as                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "The template changes only … the Definitions paragraph, the stage routing bullet, the reply rule"                | v16's `find_companies` paragraph names "recently funded" as an example of what that tool is for (`20261004050000_…v16.sql:56`). Left alone it contradicts the new rule in the same template.                                         | Four paragraphs change; the fourth is that one example list (D4).                                                                                                                             |
| "`recently_funded` also accepts a checklist"                                                                     | Its `expect.kind` is `["legacy", "questions"]`, and `legacy` is already met by any saved spec, a checklist included (`sourcing-chat-eval-core.ts:96-97`).                                                                            | The fixture's `expect` is not edited. The test's assertion is tightened: a saved spec must be a checklist definition with a window, no company list and no `find_companies` (7.3).            |
| "Recorder Crustdata cap: 120 credits … say whether the extra cases fit"                                          | They do not. The v16 recording spent 118.56 of 120 on the 44 carried-over cases and its last case already recorded a refused estimate (computed from the fixture's own tool rounds, 2.4). Six new drafting cases want about 20 more. | The cap stays 120 (D18). The new cases are last, so the committed recording holds their answers with a refused estimate; the smoke run on its own ledger is the evidence with estimates (B2). |
| "smoke the new cases (`--cases … --out …`)" and T7's "read its captured answer in the scratch file"              | A `--cases --out` run is a comparison run, which writes measurement only: no model output (`sourcing-chat-eval-record.ts:691-699`). A failed smoke case can be diagnosed only by kind.                                               | A named-case run on the prompt row's own model keeps the captured answers in its scratch file (D19, 7.4).                                                                                     |
| "Rollback: a forward migration re-activating v17"                                                                | A prompt row's lifecycle timestamps only move forward: a retired row cannot be re-activated (`docs/DATABASE_ARCHITECTURE.md:463`).                                                                                                   | Rollback ships a new version carrying v17's template and schema byte for byte (D26, 10.6).                                                                                                    |
| "New cases for … [six sentences]"                                                                                | The no-number recency rule can only be asserted on a Role that already has a pool: `recently_funded` has none, so the agent asks about the pool as well.                                                                             | Seven new cases: the six, plus one zero-credit follow-up that must ask how recent (D14).                                                                                                      |
| Docs list includes `docs/DATABASE_ARCHITECTURE.md`                                                               | It names no chat prompt version, and M1's and M2's sentences about evidence v5 and the round check stay true after M4.                                                                                                               | Verified, no edit expected (10.5).                                                                                                                                                            |
| T7 ran the full live spec (Roles A to C)                                                                         | After M0 each scan may spend 100 credits. Re-running Roles B and C would add up to 200 credits and prove nothing about this ticket.                                                                                                  | Only the new Role D runs, by `--grep`; Role E is a fallback (D22).                                                                                                                            |
| M2 contract E2: "`near`: a wanted round in the 3-month grace band, or … in the window with growth or stint near" | A Near-miss round is not always outside the window.                                                                                                                                                                                  | The live spec asserts the window on Match rows only and reports Near-miss rounds (8.3).                                                                                                       |

## 2. Current state (verified at `5e73c7bda` unless a branch is named)

### 2.1 The v16 template (which v17 carries byte for byte)

`supabase/migrations/20261004050000_sourcing_chat_prompt_v16.sql`, 165 lines. The template is
lines 21 to 81: 20 paragraphs separated by blank lines, 28,961 characters, SHA-256
`9832566216de1fdd164f8807416e5706c2e040a08789e04f20598b5957d5db14` (the fixture's
`recording.templateHash`). Zero-based paragraph index, first words and file line:

| #   | Starts                                       | Line | Teaches about stage, size or definitions                                                                                                                                                                                                                                                    |
| --- | -------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2   | "The pool (filters) is recall-safe"          | 25   | "Company size and funding stage are not on that list: they are checked through a definition (below), never through the pool."                                                                                                                                                               |
| 4   | "Requirements are what the recruiter's…"     | 29   | `employer_definition` and its `minMonths` ("at a Series C startup for 3 years" is 36).                                                                                                                                                                                                      |
| 5   | "Inferred gender."                           | 42   | The one removable gender paragraph.                                                                                                                                                                                                                                                         |
| 6   | "Definitions are the checklist's own named…" | 44   | The nine predicate keys ("the last three are null unless…"), the high-growth default, the stage-only and size-only carve-out (every other bar no condition, `measured: "while_there"`), and "A stage or size condition never narrows the pool."                                             |
| 12  | "When a `find_companies` tool is offered"    | 56   | Names "recently funded" as a kind of company to turn into a list.                                                                                                                                                                                                                           |
| 13  | "When a `web_search` tool is offered"        | 58   | "a funding round or a layoff reported in the news".                                                                                                                                                                                                                                         |
| 14  | "Split the newest message into pieces…"      | 60   | The routing list. Line 66 is the stage and size bullet (quantifier "current" for "works at" or "for the last N years"; never `find_companies`, `web_search` or a pool filter). Line 64 is the age bullet, which calls itself "the one place you ask even though a sensible default exists". |
| 17  | "State every assumption you made"            | 77   | The reply rule, with the clause "company stage and size are read for the time the person worked there … whenever a definition sets a stage or a size".                                                                                                                                      |

Nothing in the template mentions a time for a round. The schema is line 82 (one line); the
migration locks v15 by id, computes both hashes in SQL, inserts `c7000000-0000-4000-8000-000000000016`
and writes ledger row `('20261004050000', '20261004050000', null)` (`:87-160`).

M1 (its plan, 3.8) copies this file to `20261005020000_sourcing_chat_prompt_v17.sql` with the
template unchanged and two insertions in the schema line that make `raisedWithinMonths` a required
nullable key of the definition predicate. So from v17 on the model must answer the key for every
definition, and until v18 nothing tells it when the key is null.

### 2.2 The drift test

`scripts/database/sourcing-chat-prompt-schema-drift.test.ts` (310 lines, nine tests).

- `migrationUrl` (`:61-64`) feeds `readEmbeddedSchema()` (`:66-77`), used by the four schema tests:
  checklist branch equals `sourcingChecklistSpecJsonSchema` (`:79`), `questions` equals
  `sourcingChatQuestionsJsonSchema` (`:103`), non-empty pool and nullable arrays (`:148`), no
  nullable array as a `type` array (`:284`).
- `readParagraphs(name)` (`:196-200`) captures `$prompt$…$prompt$;` and splits on `"\n\n"`. That
  split is how paragraphs are counted and indexed.
- The template is pinned by four tests that name the v15 and v16 files: paragraph counts 19 and
  20 (`:205`), every v15 paragraph outside `changedV15Paragraphs = [2, 4, 5, 13, 16]` survives in
  v16 (`:202`, `:216`), exactly one gender paragraph at index 5 (`:233`), and required and
  forbidden substrings (`:254`). "v16's embedded schema is v15's, byte for byte" is `:132`.
- M1 repoints `migrationUrl` to v17 and adds "prompt v17's template is identical to v16's" and
  "prompt v17's schema is v16's plus raisedWithinMonths, byte for byte" (its plan, 5.5), keeping
  the v15-to-v16 tests because they describe the template v17 carries, and saying M4 rewrites them
  (its D15).

### 2.3 The corpus: cases, `expect` and scoring

- Fixture `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`: 49 cases, 44
  `live`, 5 `adversarial_hand_authored`. `recording`: `promptVersion` 16, `gpt-6-sol`, `medium`,
  commit `f9c6f2747…`, recorded 2026-10-03, 44 `cases` entries (id, `durationMs`, `usage`).
- A case is `{id, source, expect: {kind, tools}, roleTitle, companyName, roleBrainItems,
companyBrainItems, currentSpec, recentTurns, newMessage, recordedOutput, recordedToolRounds?}`
  (schema at `sourcing-chat-evaluation.test.ts:77-…`). `recentTurns` entries hold only
  `memberMessage` and `agentReply`; the recorder sends each with `answers: null, questions: null`
  (`sourcing-chat-eval-record.ts:297-300`), so a fixture case cannot replay an answered bundle.
- `expect` is written from the request, never from a recording (`sourcing-chat-eval-core.ts:28-54`).
  `kindMatches` (`:86-103`): `checklist` needs a checklist, `legacy` is met by any saved spec,
  `questions` needs no saved spec. `tools` lists only tools the request cannot be answered without;
  using more never fails (`:106-111`). `scoreEvalCase` (`:127-142`) is what `compare` prints.
- The test (`sourcing-chat-evaluation.test.ts`, 2,911 lines) replays every case through the real
  adapter and `runSourcingChatTurn` (`runCase`, `:1086-1104`) and asserts each live case
  semantically. Meta tests: provenance and `toBe(16)` (`:1468-1490`), the exact id list
  (`:1533-1585`), the five adversarial ids (`:1591`). Helpers: `LooseDefinition` (`:1152-1164`),
  `findRule` (`:1353`), `companyIdsIn` (`:1195`), `recordedToolNames` (`:1243`),
  `carriesOverFilters` (`:1389`), `includedValues` (`:1297`), `locationFields` (`:1316`).
- The model's flat eleven-key predicate is reduced to its kind's own keys before the schema parse
  (`normalizeSourcingChecklistPredicateShape`, `packages/application/src/sourcing-chat-tools.ts:677`),
  which is why a hand-authored answer may carry every key at null.
- `recently_funded` (index 16): first turn, Role "Founding Account Executive", no pool. Its v16
  recording is a two-question bundle; the second question is "How recently should the startup have
  raised funding?" with Within 3, 6 and 12 months and 6 as the default. The template never taught
  that; v18 does. Its test (`:2352-2360`) accepts a question or a saved spec whose reply names a
  recency.
- `series_c_startup_current_employer` (index 45, "they should be working at a Series C startup")
  and `sdr_series_c_three_years_female` (index 47) are the stage-with-no-round-timeframe cases
  already in the corpus (`:2040-2113`).
- `scripts/local/sourcing-chat-eval-capture.test.ts:944-956` pins the set of lookup tools the
  recording's round-trippable cases used (`["explore_values", "resolve"]`). T7 had to edit it after
  its recording (`351d9199b`).

### 2.4 The recorder, `--cases`, `--out`, caps and `compare`

- `pnpm local:ai:sourcing-chat:record` (`scripts/local/sourcing-chat-eval-record.ts`, 987 lines).
  `preview` prints the cases and caps and calls nothing (`:775-808`). A live run needs
  `--confirm-record-sourcing-chat <HEAD sha>`, refuses a commit mismatch or tracked changes
  (`:594-609`), reads the one active prompt row from the local database (`:823-865`), the OpenAI
  key from `<worktree>/apps/workflows/.env.local` and the Crust key from the process environment
  (`:879-888`).
- It records every `live` case in fixture order (`:642-658`, `:707`), on one credit ledger
  (`evalRunCrustCreditsCap`, 120; `sourcing-chat-eval-core.ts:154`) and one in-memory company-facts
  store for the whole run (`:635-640`), stops before a turn that could pass the USD cap (US$20 for
  `gpt-6-sol`; `:708-715`) and writes the fixture only when every case completed (`:752-768`).
- `--cases <id,…>` is accepted only with `--out` (`:246-254`), runs the named live cases in fixture
  order and never writes the fixture. Any `--out` run is a "comparison": its scratch file holds
  measurement only (`:691-699`), per case `observedKind`, `toolsUsed`, `crustCreditsMilli`, usage
  and `errorCategory` (`sourcing-chat-eval-core.ts:240-254`).
- A paid tool call the ledger cannot cover is answered `provider_rate_limited` without a provider
  call and the turn still completes (`scripts/local/sourcing-turn-harness.ts:155-201`). An estimate
  sample reserves 3 credits (`sourcing-canary-core.ts:149`).
- Measured from the committed fixture's own tool rounds (sum of each estimate's people and company
  credits): 118.56 credits over the 44 live cases. Four cases spent 12 (300 snapshots each), most
  spent 3, `series_c_startup_current_employer` spent 8.49 (183 snapshots, 358 already cached in the
  run), and the last case, `under_25_and_male`, recorded an estimate with no result: the ledger
  had 1.44 credits left. The v16 smoke of eleven cases cost US$0.71 and 44.2 credits; the full
  recording US$3.91 (`docs/plans/people-company-attributes/plan.md:116-117`).
- `pnpm local:ai:sourcing-chat:compare -- <file>…` rescoring is provider-free
  (`sourcing-chat-eval-compare.ts`); `--rescore-from-fixture` refuses a run holding a case id the
  fixture no longer has (`:269-275`). M4 deletes no case, so the v16 ids all survive.

### 2.5 The live spec

- `apps/web/e2e/sourcing-attributes.live.spec.ts` (586 lines) is selected only by
  `apps/web/playwright.live-sourcing.config.ts` (web on 3100, synthetic session, provider-free web
  environment) and ignored by the default config (`playwright.config.ts:23`). It skips unless
  `http://127.0.0.1:3001/api/health` and `http://127.0.0.1:8288` answer (`:434-442`): the workflows
  app and the Inngest Dev Server, started by hand, which read `apps/workflows/.env.local`.
- `converse` (`:214-244`) sends a sentence, answers up to three bundles with their preselected
  defaults and returns the card's lines; `approveAndRun` (`:246-271`) approves, selects 25 matches,
  presses Run and confirms the over-cap dialog if it opens; `runScan` (`:404-427`) waits up to 12
  minutes for the Run card's terminal line, asserts credits at most the run cap (M0 changed the
  literal 30 to `sourcingRunDefaultCreditCapMilli / 1000`), reads captions by band
  (`readCaptions`, `:315-368`) and the kept rows' requirement statuses from
  `app.candidate_evaluations` (`readKeptRequirementStatuses`, `:370-402`).
- It writes `apps/web/test-results/live-sourcing/report.json` (ignored by git): counts, captions,
  requirement ids, statuses, stage tokens. No names.
- Useful columns: `app.sourcing_run_results.band` and `.eligibility`,
  `app.sourcing_runs.pool_as_of_date`, `.credits_used_milli`, `.company_credits_used_milli`,
  `app.strategies.current_version_id`, `app.strategy_versions.filters_json` (the stored spec),
  `app.company_facts.history_status`.

### 2.6 Pins M4 moves (values M1 leaves; confirm on M3's tip)

Head and three floors `20261005020000`; 284 revisions; prompt pins `17`. The files are exactly
M1's commit-2 column (its plan, 3.9): `schema-compatibility.ts` and its test, the migration
inventory, pgTAP `01`, `02`, `63`, the bridge target in `provision-hosted-database.ts` and its
test, the five target literals in `.github/workflows/deploy-staging.yml`, the two strings in
`staging-deployment-workflow.test.ts`, and pgTAP `140`, `150` to `154`, `177`. M0's D2 says M1 and
M4 repeat the bridge re-pin.

### 2.7 What M3 and M2 give this slice

- Card sentence (M3 plan, 3.2): "raised Series C in the last 12 months"; no stage: "raised a round
  in the last 12 months"; IPO alone: "went public in the last 18 months". Under it, when a window
  is set, the note `checklist.definitions.raisedWithinNote`. No "measured" tail unless a size or
  growth bar is set.
- Chips (M3 plan, 3.4): "Raised Series C · Mar 2026", "Raised Mar 2026", "Went public · Mar 2026".
  "Last raised …" belongs to a failing requirement, whose row is Hidden.
- Evidence (M2 plan, 1.1): `companyRoundOn` is set exactly when the evidence is a round; on a pass
  it is the newest wanted round inside the window with `companyStage` its stage; `unverified`
  carries nothing. A round dated after the as-of date counts as inside (R1).

## 3. Scope

In scope: migration v18 and its pins; the drift test; the corpus (seven cases, provisional
answers, assertions); one recorder option change; one live-spec Role and a fallback; documentation.

Not in scope: any contract, evaluator, compiler, worker or UI change; the canary cohort; the
recorder's or a scan's cap; the unsent `find_companies` tool description; the follow-ups in 10.8.

Constraints:

- The implementer makes no provider or paid call and runs no stateful database command. Section 9,
  part B, is the orchestrator's.
- No new flag. The live spec stays excluded from every suite by configuration.
- Commits carry no AI attribution, follow `.github/COMMIT_MESSAGE_TEMPLATE.md` and stage explicit
  paths.
- After the recording (B4), do not amend, squash or rebase this branch: `recording.commit` must
  stay reachable. Run part B only when M0 to M3's heads are final, and merge the stack with merge
  commits (D28).
- No personal data in the plan, the pull request, the live report or the fixture. Review the
  fixture diff before committing (the recorder anonymises sample profiles).

## 4. Mapping: request to contract

| Request                                                      | Definition predicate                                                               | Requirement                                    | Ask or draft                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------- |
| "working at companies that raised Series C in the past year" | `fundingStages: ["series_c"]`, `raisedWithinMonths: 12`                            | `employer_definition`, `quantifier: "current"` | Draft                                    |
| "a company that hit Series A in the last year"               | `["series_a"]`, 12                                                                 | `current` for "works at", otherwise `any`      | Draft                                    |
| "a Series C company that raised in the last 2 years"         | `["series_c"]`, 24, stated as an assumption                                        | as above                                       | Draft                                    |
| "went public in the last 18 months"                          | `["ipo"]`, 18                                                                      | as above                                       | Draft                                    |
| "raised in the last 6 months"                                | `fundingStages: null`, 6 (any equity round)                                        | as above                                       | Draft                                    |
| "a Series B startup" (no time)                               | `["series_b"]`, `raisedWithinMonths: null`, `measured: "while_there"` (v16's rule) | as v16                                         | Draft                                    |
| "at a Series C startup for 3 years"                          | `["series_c"]`, `raisedWithinMonths: null`                                         | `minMonths: 36`                                | Draft (unchanged)                        |
| "recently funded", "just raised" (no number)                 | none on that turn; after the answer, `raisedWithinMonths` 3, 6 or 12               | none on that turn                              | Ask: Within 3 / 6 / 12 months, default 6 |
| Any other definition                                         | `raisedWithinMonths: null`                                                         |                                                |                                          |

For every round-in-time definition: `notAcquired: false`, `notPublic: false`, `foundedAfter: null`,
`minTotalRaisedUsd: 0`, `minHeadcountGrowthPctPerYear: 0`, `minHeadcount` and `maxHeadcount` null,
`measured: "today"`. Never `find_companies`, `web_search` or a pool filter (M-D4).

## 5. The v18 template

Build `new_prompt` from v17's template (equal to v16's) by applying the seven edits below and
nothing else. Each is a find-and-replace on an exact substring that occurs exactly once in the
template (checked by script on 2026-10-03). The text is ASCII, uses `--` for a dash and contains no
`$prompt$`. Copy each block's contents exactly; a block is one line unless it shows two.

The result has 20 paragraphs and 33,027 characters (4,066 more than v17), and its SHA-256 is
`ca451a97d4fdbf28c6e268bb405b5208c180f3e3fb55b2ff0d73afe140677a15`. Check it after writing the
migration:

```sh
node -e 'const t=/\$prompt\$(.*?)\$prompt\$;/s.exec(require("fs").readFileSync(process.argv[1],"utf8"))[1];console.log(t.length,require("crypto").createHash("sha256").update(t,"utf8").digest("hex"))' supabase/migrations/20261005030000_sourcing_chat_prompt_v18.sql
```

If part B revises the template, update this hash here and nowhere else (no code pins it).

### 5.1 Edits

**E1, paragraph 6 (definitions): name the key and say when it is null.** Find:

```text
where `predicate` is `{notAcquired, notPublic, foundedAfter, minTotalRaisedUsd, minHeadcountGrowthPctPerYear, measured, fundingStages, minHeadcount, maxHeadcount}`; the last three are null unless the recruiter asked for a funding stage or a company size.
```

Replace with:

```text
where `predicate` is `{notAcquired, notPublic, foundedAfter, minTotalRaisedUsd, minHeadcountGrowthPctPerYear, measured, fundingStages, minHeadcount, maxHeadcount, raisedWithinMonths}`; fundingStages, minHeadcount and maxHeadcount are null unless the recruiter asked for a funding stage or a company size, and raisedWithinMonths is null unless the recruiter gave a length of time in which the company raised a round or went public.
```

Why: v17 makes the key required in the answer. The first place the model reads the key list must
say that null is the normal value.

**E2, paragraph 6: keep the high-growth default away from a round-in-time definition.** Find:

```text
unless the kind is only a funding stage or a size (see the end of this paragraph), default it to private
```

Replace with:

```text
unless the kind is only a funding stage, a size or a round raised in a stated time (see the end of this paragraph), default it to private
```

Why: the default (private, $20M raised, 20% growth) applied to "raised Series C in the past year"
would drop a company that has since gone public and add bars nobody asked for.

**E3, paragraph 6: the round-in-time rule, appended to the end of the paragraph.** Find:

```text
A stage or size condition never narrows the pool.
```

Replace with (one line):

```text
A stage or size condition never narrows the pool. A round raised in a stated time is the same kind of definition with raisedWithinMonths set: a whole number of months from 1 to 120, taken from the recruiter's own words with a year counted as twelve months ("in the past year" is 12, "in the last 2 years" is 24, "in the last 18 months" is 18, "in the last quarter" is 3). It asks whether the company announced a funding round in that many months before the search runs -- calendar time, not the person's time at the company. With fundingStages set it is a round at one of those stages: "raised Series C in the past year", "hit Series A in the last year" and "closed a Series B in the last 6 months" each name their stage, and "a Series C company that raised in the last 2 years" is read as a Series C round in the last 24 months, stated as an assumption. With fundingStages null it is any equity round ("raised in the last 6 months"). "Went public in the last 18 months" or "IPO'd in the last year" is fundingStages ["ipo"] with the months. Set every other bar to no condition exactly as for a stage-only definition, and set measured "today": the stage is then read from round dates whatever measured says, and measured governs only a size or growth bar the recruiter also asked for. A stage with no time given for the round ("a Series C startup", "worked at a seed-stage company for two years") keeps the stage reading above and must leave raisedWithinMonths null, and so must every definition that is not about a round in a stated time; never add a time the recruiter did not give. The round's date comes from the company data, which can lag an announcement by about a month; a round up to three months outside the time asked for counts as a near miss; and an employer with no funding round on record reads as not known, never as failed, so many people can appear as near misses. The amount of a round and who invested in it cannot be checked -- say so, and keep minTotalRaisedUsd for the total raised to date. A round-in-time condition never narrows the pool.
```

Sentence by sentence:

| Sentence                                                | Reason                                                                                                                                                                                       |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "A round raised in a stated time is the same kind…"     | The contract's range (1 to 120) and the ticket's "years × 12", with the three phrasings from the ticket and one short one, so the model converts and does not round.                         |
| "It asks whether the company announced…"                | The plan's accepted default: the window is calendar time before the run and does not depend on when the person joined.                                                                       |
| "With fundingStages set…"                               | "raised", "hit" and "closed" are the ticket's verbs. The Series C sentence is the plan's default reading and is stated as an assumption because a second reading exists.                     |
| "With fundingStages null…"                              | The plan's default: no stage named is any equity round.                                                                                                                                      |
| "'Went public…' is fundingStages ['ipo']"               | The ticket. Nothing else maps an IPO request, and M2 reads only the IPO date for it.                                                                                                         |
| "Set every other bar to no condition… measured 'today'" | The ticket. M2 ignores `measured` for the stage when the field is set, and M3's card prints no "measured" tail when neither size nor growth is set, so `today` is the value that reads true. |
| "A stage with no time given… must leave … null"         | The ticket, and the guard for v17's required key: the two examples are v16's own stage examples, so the model sees that its existing behaviour is unchanged.                                 |
| "The round's date comes from the company data…"         | The three facts the reply must state: snapshot lag, M-D3 and M-D2. Stated here once so the reply rule (E7) can be short.                                                                     |
| "The amount of a round and who invested…"               | `minTotalRaisedUsd` is the total raised as of today; without this clause "raised $50M in the last year" would be drafted as if the amount were checked in the window (D11).                  |
| "A round-in-time condition never narrows the pool."     | M-D4, and the same closing sentence the stage rule has.                                                                                                                                      |

**E4, paragraph 12 (`find_companies`): drop the contradicting example.** Find:

```text
("high-growth startups", "recently funded", "top fintechs") into an explicit list
```

Replace with:

```text
("high-growth startups", "top fintechs") into an explicit list
```

**E5 and E6, paragraph 14 (routing): scope the stage bullet and add the round bullet after it.**
Find (one line):

```text
- A funding stage or a company size ("Series C startups", "a 50-200 person company", "worked at a seed-stage company for two years"): a definition carrying fundingStages and/or minHeadcount/maxHeadcount plus an employer_definition requirement (quantifier "current" for "works at" or "for the last N years", otherwise "any"; minMonths when a length of time is given), per the stage and size rule in the definitions section -- never find_companies, never web_search and never a pool filter.
```

Replace with (two lines, a single newline between them):

```text
- A funding stage or a company size, with no time given for a round ("Series C startups", "a 50-200 person company", "worked at a seed-stage company for two years"): a definition carrying fundingStages and/or minHeadcount/maxHeadcount, with raisedWithinMonths null, plus an employer_definition requirement (quantifier "current" for "works at" or "for the last N years", otherwise "any"; minMonths when a length of time is given), per the stage and size rule in the definitions section -- never find_companies, never web_search and never a pool filter.
- A funding round or an IPO in a stated time ("companies that raised Series C in the past year", "hit Series A in the last year", "raised in the last 6 months", "went public in the last 18 months"): a definition carrying raisedWithinMonths, with fundingStages when a stage is named, plus an employer_definition requirement (quantifier "current" for "works at" or "working at", otherwise "any"), per the round-in-time rule in the definitions section, drafted directly from the recruiter's own number with origin "chosen" and never a question -- and never find_companies, never web_search and never a pool filter, even though a funding round sounds like news or like a list of companies. Tell the two lengths of time apart: "at a Series C startup for 3 years" is the person's time there (minMonths 36, raisedWithinMonths null), while "at a company that raised Series C in the last 3 years" is when the round happened (raisedWithinMonths 36, minMonths null); a request can carry both. A funding recency with no number ("recently funded", "just raised", "newly public") is one bundled question asking how recent, with the options "Within 3 months", "Within 6 months" and "Within 12 months" and "Within 6 months" as the default, and spec null on that turn, because three months and twelve months find very different companies; the answer then becomes raisedWithinMonths 3, 6 or 12 with origin "chosen", keeping any stage the recruiter named.
```

Why each part of the new bullet:

- The four examples are the ticket's sentences. "drafted directly … never a question" mirrors the
  age bullet, so a stated number is never asked about.
- "even though a funding round sounds like news or like a list of companies": the `web_search`
  paragraph still lists "a funding round … reported in the news" and the company field catalog the
  model sees beside `find_companies` has `last_fundraise` and `last_round_type`. Both pull towards a
  tool; the bullet names the pull and refuses it (M-D4).
- "Tell the two lengths of time apart": the stage bullet's own trigger is "for the last N years".
  Without this sentence "raised Series C in the last 3 years" and "at Series C startups for the
  last 3 years" differ by word order only.
- The recency question gives its own reason (three and twelve months find different companies), so
  it follows the questions paragraph's rule and does not contradict the age bullet's "the one place
  you ask even though a sensible default exists", which is left byte-identical (D10).

**E7, paragraph 17 (reply rule).** Find:

```text
falling back to today's size or to not known, whenever a definition sets a stage or a size, and stating the pool size and sample pass rate you found;
```

Replace with:

```text
falling back to today's size or to not known, whenever a definition sets a stage or a size with no time given for a round, saying whenever a definition asks for a round in a stated time that the round's date comes from the company data and can lag an announcement by about a month, that a round up to three months outside that time shows as a near miss, and that an employer with no funding round on record reads as not known, so near misses may be many, and stating the pool size and sample pass rate you found;
```

Why: the old clause would make the reply say a round-in-time stage is "read for the time the
person worked there", which M2 makes false. The new clause is the ticket's three reply statements.

### 5.2 How the edits sit with the rest of the template

- **Pool (paragraph 2).** Untouched. "Company size and funding stage … never through the pool"
  still holds; E3 and E6 say the same of a round.
- **Requirements (paragraph 4).** Untouched. `minMonths` keeps its meaning; E6 separates it from
  the window.
- **Inferred gender (paragraph 5).** Untouched and still the only paragraph matching the gender
  pattern. No new text contains "gender", "male" or "female".
- **Questions (paragraph 8).** Untouched. A stated number is drafted; only a recency with no
  number is asked about.
- **`web_search` (paragraph 13).** Untouched (D5). The routing bullet forbids it for this request.
- **Estimate (paragraph 11).** Untouched. `estimate_checklist` reads the milestone from snapshots
  and cached rounds (M2), so its sample shows many near-misses; the reply rule says why.
- **Reply length.** "One or two sentences" is kept; the caveats are one sentence of clauses (D12).
- **Words.** "not known", "near miss" and "today" are the words M3's card and chips use.

### 5.3 Token cost

About 1,000 more input tokens a round, roughly 3% of a 35,000-token turn. Reported from B4 against
v16's US$0.089 a turn.

### 5.4 Drift test changes (`scripts/database/sourcing-chat-prompt-schema-drift.test.ts`)

1. Header comment: append "M4 (PRO-319) repoints this to prompt v18, the teaching template for
   `raisedWithinMonths`: its schema is v17's byte for byte, and its template differs from v17's
   (which is v16's) in four paragraphs and adds none."
2. `migrationUrl` names `20261005030000_sourcing_chat_prompt_v18.sql`; "v17" becomes "v18" in the
   assert message of `readEmbeddedSchema` and in the titles of the four schema tests.
3. Delete the tests that compare older pairs (D13): "prompt v16's embedded schema is v15's, byte
   for byte", "prompt v16's template has one more paragraph than v15's", "prompt v16's template
   keeps every v15 paragraph the plan leaves alone", "prompt v16 teaches the new contracts and
   drops the old wording", and M1's "prompt v17's template is identical to v16's" and "prompt
   v17's schema is v16's plus raisedWithinMonths, byte for byte". Delete `changedV15Paragraphs`.
4. Add, with `const v17File = "20261005020000_sourcing_chat_prompt_v17.sql"` and
   `const v18File = "20261005030000_sourcing_chat_prompt_v18.sql"`:
   - **T-a "prompt v18's embedded schema is v17's, byte for byte"**: the `$schema$…$schema$`
     captures of the two files are equal strings.
   - **T-b "prompt v18's template has v17's paragraph count"**: both split into 20.
   - **T-c "prompt v18 changes exactly four v17 paragraphs, in place"**: with
     `const changedV17Paragraphs = [6, 12, 14, 17];`, for every index `v18[index] === v17[index]`
     is true exactly when the index is not in the list.
   - **T-d "prompt v18 keeps inferred gender in exactly one removable paragraph"**: the existing
     gender test, reading v18 only: one paragraph matches `genderPattern`, it is index 5 and
     starts with `Inferred gender.`, and v18 without it matches nowhere. Drop the v15 assertion.
   - **T-e "prompt v18 teaches a round in a stated time and keeps what v16 taught"**: the template
     contains `raisedWithinMonths`, `["ipo"]`, `"Within 6 months"`,
     `can lag an announcement by about a month`, `three months outside`,
     `reads as not known, never as failed`, `must leave raisedWithinMonths null`, and v16's
     `estimated_age`, `years_since_graduation`, `fundingStages`, `minHeadcount`, `minMonths`,
     `"Under 30"` and `or none recorded`; it does not contain
     `"recently funded", "top fintechs"`, `the last three are null`,
     `company headcount, current_company_tenure_years` or `roughly three units`.

Result: nine tests (four schema tests against v18, T-a to T-e).

## 6. Migration and pins

### 6.1 `supabase/migrations/20261005030000_sourcing_chat_prompt_v18.sql`

Copy M1's `20261005020000_sourcing_chat_prompt_v17.sql` and change only:

| Place                   | v17                                            | v18                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header comment          | M1's text                                      | "M4 (PRO-319). Prompt v18: the teaching template for `raisedWithinMonths` (a funding round or an IPO in a stated time); the output schema is v17's byte for byte. Retires v17 through the same reviewed retire-then-activate shape v4 to v17 used, on gpt-6-sol at medium effort. schema_version stays 5. The template differs from v17's in four paragraphs: definitions, the find_companies example list, routing and the reply rule." |
| Block label             | `$prompt_v17$` (twice)                         | `$prompt_v18$`                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `previous_id`           | `c7000000-0000-4000-8000-000000000016`         | `c7000000-0000-4000-8000-000000000017`                                                                                                                                                                                                                                                                                                                                                                                                   |
| `new_prompt`            | v16's template                                 | section 5                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `new_schema`            | the schema line                                | **unchanged, byte for byte**                                                                                                                                                                                                                                                                                                                                                                                                             |
| Lock query              | `version_number = 16`                          | `version_number = 17`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| First exception message | "…v17 requires the exact reviewed active v16…" | "Sourcing chat turn prompt v18 requires the exact reviewed active v17 prompt."                                                                                                                                                                                                                                                                                                                                                           |
| Both `exists` checks    | `version_number = 17`                          | `version_number = 18`                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Conflict message        | "…version 17 conflicts…"                       | "Sourcing chat turn prompt version 18 conflicts with the reviewed seed."                                                                                                                                                                                                                                                                                                                                                                 |
| Inserted id and version | `…000000000017`, `17`                          | `c7000000-0000-4000-8000-000000000018`, `18`                                                                                                                                                                                                                                                                                                                                                                                             |
| Ledger row              | `('20261005020000', '20261005020000', null)`   | `('20261005030000', '20261005030000', null)`                                                                                                                                                                                                                                                                                                                                                                                             |

Everything else stays: both timeouts, `set role provena_migrator`, the provider, model and
lifecycle guard, both `extensions.digest` computations, the idempotent-replay branch, `'openai'`,
`'gpt-6-sol'`, `'medium'`. No DDL, grant, RLS, Prisma projection or backup-classification change.

Checks after writing:

```sh
diff <(grep -m1 'new_schema constant jsonb' supabase/migrations/20261005020000_sourcing_chat_prompt_v17.sql) \
     <(grep -m1 'new_schema constant jsonb' supabase/migrations/20261005030000_sourcing_chat_prompt_v18.sql)   # prints nothing
```

and the SHA-256 one-liner of section 5. `git add` the file before `pnpm lint` (the inventory counts
tracked files only).

### 6.2 Every pin that moves

Each literal starts at what M1 left on its line, expected `20261005020000`, 284 and `17`.

| File                                                             | Change                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`     | Section 5.4.                                                                                                                                                                                                                                                      |
| `packages/database/src/schema-compatibility.ts`                  | Four constants to `20261005030000`.                                                                                                                                                                                                                               |
| `packages/database/test/schema-compatibility.test.ts`            | Four expectations; append the comment "20261005030000 is the teaching chat prompt v18 (M4, PRO-319): v17's schema and a new template. The head and every floor follow it, as they did for v13 to v17."                                                            |
| `scripts/database/provision-hosted-database.test.ts` (inventory) | Append `{ filename: "20261005030000_sourcing_chat_prompt_v18.sql", name: "sourcing_chat_prompt_v18", statements: ["select 285"], version: "20261005030000" }`.                                                                                                    |
| `supabase/tests/01_foundations_structure.test.sql`               | `"count": 285`, both revisions.                                                                                                                                                                                                                                   |
| `supabase/tests/02_foundations_privileges.test.sql`              | The eight revision literals.                                                                                                                                                                                                                                      |
| `supabase/tests/63_sending_day_authorization_runtime.test.sql`   | The head; append ", and the teaching chat prompt v18 migration" to the description.                                                                                                                                                                               |
| `scripts/database/provision-hosted-database.ts` (bridge)         | `toCurrent`, `toMinimum` and both literals of the checked-head test; add `["20261005030000", "20261005030000"],` to the boundary list.                                                                                                                            |
| `scripts/database/provision-hosted-database.test.ts` (bridge)    | Accepted list: add `["20261005030000", "20261005030000"]`. Refused list: add `["20261005030000", "20261005020000"]`.                                                                                                                                              |
| `.github/workflows/deploy-staging.yml` (bridge)                  | The five target literals (the two `test "${TARGET_SCHEMA_…}"` lines and the three `jq` revision comparisons).                                                                                                                                                     |
| `scripts/infrastructure/staging-deployment-workflow.test.ts`     | The two target strings.                                                                                                                                                                                                                                           |
| `supabase/tests/140_sourcing_chat_agent.test.sql`                | `plan(30)` to `plan(31)`; `'18:openai:gpt-6-sol'`; the comment gains "; M4 (PRO-319) retires v17 and activates the teaching v18"; description "…version 18…, after M4 retires v17"; a new `ok` "the v17 prompt is retired rather than deleted" after the v16 one. |
| `supabase/tests/150_…`, `151_…`, `152_…`, `153_…`, `154_…`       | `'18:openai:gpt-6-sol'`, comment and description as in `140`.                                                                                                                                                                                                     |
| `supabase/tests/177_sourcing_chat_questions_estimate.test.sql`   | `'18'`, "prompt v18 is the sole active sourcing chat turn prompt", comment extended.                                                                                                                                                                              |
| `docs/SUPABASE_IMPLEMENTATION.md`                                | Section 10.4.                                                                                                                                                                                                                                                     |
| `packages/integrations/test/sourcing-chat-evaluation.test.ts`    | `promptVersion` 16 to 18 **in commit C1, not before** (7.5).                                                                                                                                                                                                      |

Stays: every older migration, ledger row and inventory entry; every existing bridge boundary row;
M0's and M1's comments, pgTAP `176` and `182`; every literal M0's plan (2.3) lists as a bridge
source. The workflow input's description stays ("reviewed October 5 head").

Sweep before committing:

```sh
git grep -nE "17:openai|prompt v17 is the sole|'17',|20261005020000" -- .github packages scripts supabase/tests apps
```

must list only the v17 migration and its inventory entry, the `["20261005020000", …]` boundary
rows, the new refused row, M1's comment in `schema-compatibility.test.ts`, and the drift test's
`v17File`.

## 7. Corpus

### 7.1 Cases

Seven cases are appended after `under_25_and_male`, in this order. Totals: 56 cases, 51 live, 5
adversarial (unchanged ids). All seven are `source: "live"`.

Shared context for a follow-up: `roleTitle` "SDR", `companyName` "Warp", `roleBrainItems` and
`companyBrainItems` empty, `recentTurns`
`[{ "memberMessage": "SDRs", "agentReply": "I set up a checklist with a pool of sales development representatives." }]`
and `currentSpec` the same **attributeBase** T7's follow-ups use (copy it from
`series_c_startup_current_employer`: one `current_title` include filter on "Sales Development
Representative" and "SDR", nothing else).

| #   | Id                                         | Turn                                                | `newMessage`                                                                                     | `expect.kind` | `expect.tools` |
| --- | ------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------- | -------------- |
| 1   | `sdr_nyc_raised_series_c_past_year`        | first; `roleTitle` "SDR", "Warp", no base, no turns | "find me an sdr in NYC thar are working at companies that have raised serias C in the past year" | `"checklist"` | `[]`           |
| 2   | `hit_series_a_last_year`                   | follow-up                                           | "they should be working at a company that hit series A in the last year"                         | `"checklist"` | `[]`           |
| 3   | `series_c_company_raised_last_two_years`   | follow-up                                           | "they should be working at a series C company that raised in the last 2 years"                   | `"checklist"` | `[]`           |
| 4   | `went_public_last_18_months`               | follow-up                                           | "they should be working at a company that went public in the last 18 months"                     | `"checklist"` | `[]`           |
| 5   | `raised_last_six_months_any_round`         | follow-up                                           | "they should be working at a company that raised in the last 6 months"                           | `"checklist"` | `[]`           |
| 6   | `series_b_startup_no_timeframe`            | follow-up                                           | "they should have worked at a Series B startup"                                                  | `"checklist"` | `[]`           |
| 7   | `recently_funded_followup_asks_how_recent` | follow-up                                           | "they should be at recently funded startups"                                                     | `"questions"` | `[]`           |

Case 1's message is the owner's sentence, typos included, byte for byte. `expect` follows the
fixture's rule: cases 1 to 6 state or stand on a pool and give an exact condition, so only a saved
checklist is accepted; case 7 exists to prove the question, so only a bundle is. No case requires a
tool. `recently_funded` (index 16) keeps `["legacy", "questions"]`.

### 7.2 Provisional answers (hand-authored, replaced by the recording)

Each new case gets a `recordedOutput` and no `recordedToolRounds`. Rules:

- A rule carries all eleven keys (`kind`, `quantifier`, `definitionId`, `companyIds`, `values`,
  `scope`, `min`, `max`, `text`, `minMonths`, `value`), null where unused.
- A definition predicate carries all ten keys, in the schema's order.
- A follow-up's spec is attributeBase with the definition and requirement added and the filter
  carried over unchanged. `allowance` is `{ "min": null, "max": null }`; `origin` is `"chosen"`.
- `notes.assumptions` equals the top-level `assumptions`; `notes.answers` is `[]`.

Each was parsed with `sourcingSearchSpecSchema` after `normalizeSourcingChecklistPredicateShape`
and compiled with `compileSourcingSearch` at `5e73c7bda` with the new key removed (2026-10-03); on
M3's tip the key is in the contract.

Case 1, in full:

```json
{
  "id": "sdr_nyc_raised_series_c_past_year",
  "source": "live",
  "expect": { "kind": "checklist", "tools": [] },
  "roleTitle": "SDR",
  "companyName": "Warp",
  "roleBrainItems": [],
  "companyBrainItems": [],
  "currentSpec": null,
  "recentTurns": [],
  "newMessage": "find me an sdr in NYC thar are working at companies that have raised serias C in the past year",
  "recordedOutput": {
    "assumptions": [
      "NYC means New York City.",
      "The past year means the last 12 months."
    ],
    "reply": "I set up SDRs in New York City who currently work at a company that raised a Series C round in the last 12 months. Round dates come from the company data and can lag an announcement by about a month, a round up to three months outside that time shows as a near miss, and an employer with no funding round on record reads as not known, so near misses may be many.",
    "spec": {
      "kind": "checklist",
      "schemaVersion": 1,
      "filters": [
        {
          "companyIds": null,
          "field": "current_title",
          "max": null,
          "min": null,
          "mode": "include",
          "origin": "chosen",
          "radiusKm": null,
          "values": ["Sales Development Representative", "SDR"]
        },
        {
          "companyIds": null,
          "field": "person_city",
          "max": null,
          "min": null,
          "mode": "include",
          "origin": "chosen",
          "radiusKm": null,
          "values": ["New York"]
        }
      ],
      "ranking": [],
      "requirements": [
        {
          "id": "works-at-recent-series-c",
          "label": "Works at a company that raised Series C in the last 12 months",
          "rule": {
            "kind": "employer_definition",
            "quantifier": "current",
            "definitionId": "raised-series-c-last-12-months",
            "companyIds": null,
            "values": null,
            "scope": null,
            "min": null,
            "max": null,
            "text": null,
            "minMonths": null,
            "value": null
          },
          "allowance": { "min": null, "max": null },
          "origin": "chosen"
        }
      ],
      "definitions": [
        {
          "id": "raised-series-c-last-12-months",
          "name": "Raised Series C in the last 12 months",
          "kind": "company_class",
          "predicate": {
            "notAcquired": false,
            "notPublic": false,
            "foundedAfter": null,
            "minTotalRaisedUsd": 0,
            "minHeadcountGrowthPctPerYear": 0,
            "measured": "today",
            "fundingStages": ["series_c"],
            "minHeadcount": null,
            "maxHeadcount": null,
            "raisedWithinMonths": 12
          }
        }
      ],
      "notes": {
        "assumptions": [
          "NYC means New York City.",
          "The past year means the last 12 months."
        ],
        "answers": []
      },
      "sort": "stable"
    }
  }
}
```

Cases 2 to 6 use the same requirement and definition shapes on attributeBase. `caveat` below is
the last sentence of case 1's reply ("Round dates come from … near misses may be many.").

| Case | Definition `id` / `name`                                                   | Predicate (other keys as case 1)                                      | Requirement `id` / `label` / `quantifier`                                                                          | `assumptions`                                                                                            | `reply`                                                                                                                                                                                                                                                                                                                         |
| ---- | -------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2    | `raised-series-a-last-12-months` / "Raised Series A in the last 12 months" | `fundingStages: ["series_a"]`, `raisedWithinMonths: 12`               | `works-at-recent-series-a` / "Works at a company that raised Series A in the last 12 months" / `current`           | "The last year means the last 12 months."                                                                | "I added currently working at a company that raised a Series A round in the last 12 months. " + caveat                                                                                                                                                                                                                          |
| 3    | `raised-series-c-last-24-months` / "Raised Series C in the last 24 months" | `["series_c"]`, 24                                                    | `works-at-series-c-raised-24-months` / "Works at a company that raised Series C in the last 24 months" / `current` | "Read \"a Series C company that raised in the last 2 years\" as a Series C round in the last 24 months." | "I added currently working at a company that raised a Series C round in the last 24 months, which is how I read a Series C company that raised in the last 2 years. " + caveat                                                                                                                                                  |
| 4    | `went-public-last-18-months` / "Went public in the last 18 months"         | `["ipo"]`, 18                                                         | `works-at-recent-ipo` / "Works at a company that went public in the last 18 months" / `current`                    | none                                                                                                     | "I added currently working at a company that went public in the last 18 months. The date comes from the company data and can lag an announcement by about a month, a listing up to three months outside that time shows as a near miss, and an employer with no funding record reads as not known, so near misses may be many." |
| 5    | `raised-last-6-months` / "Raised a round in the last 6 months"             | `fundingStages: null`, 6                                              | `works-at-recently-raised` / "Works at a company that raised a round in the last 6 months" / `current`             | "With no stage named, any equity round counts."                                                          | "I added currently working at a company that raised any equity round in the last 6 months. " + caveat                                                                                                                                                                                                                           |
| 6    | `series-b-startup` / "Series B startup"                                    | `["series_b"]`, `raisedWithinMonths: null`, `measured: "while_there"` | `worked-at-series-b` / "Worked at a Series B startup" / `any`                                                      | "Series B means the company held that stage while the person worked there."                              | "I added having worked at a Series B startup. Stage is read for the time the person worked there, and is not known where the company's rounds cannot be dated."                                                                                                                                                                 |

Case 7:

```json
{
  "assumptions": [],
  "reply": "How recently should the company have raised? I'll leave the checklist unchanged until you choose.",
  "spec": null,
  "questions": [
    {
      "id": "funding-recency",
      "prompt": "How recently should the company have raised funding?",
      "options": [
        { "id": "within-3-months", "label": "Within 3 months" },
        { "id": "within-6-months", "label": "Within 6 months" },
        { "id": "within-12-months", "label": "Within 12 months" }
      ],
      "defaultOptionId": "within-6-months"
    }
  ]
}
```

### 7.3 Assertions (`packages/integrations/test/sourcing-chat-evaluation.test.ts`)

Widen `LooseDefinition["predicate"]` with `raisedWithinMonths?: number | null`. Add beside the
other semantic helpers:

```ts
// M4 (PRO-319): the cases whose request names a time for a funding round.
const roundInTimeCaseIds: readonly string[] = [
  "sdr_nyc_raised_series_c_past_year",
  "hit_series_a_last_year",
  "series_c_company_raised_last_two_years",
  "went_public_last_18_months",
  "raised_last_six_months_any_round",
];

function roundDefinitions(spec: LooseSpec): readonly LooseDefinition[] {
  return (spec.definitions ?? []).filter(
    (definition) => (definition.predicate.raisedWithinMonths ?? null) !== null,
  );
}

/** One round-in-time definition with this window and these stages, every other
 * bar at no condition, applied to the current employer, with no company list,
 * no judgement and neither company tool. */
function expectRoundInTime(
  spec: LooseSpec,
  testCase: EvaluationCase,
  expected: Readonly<{ months: number; stages: readonly string[] | null }>,
): void {
  const definitions = roundDefinitions(spec);
  expect(definitions).toHaveLength(1);
  const { id, predicate } = definitions[0]!;
  expect(predicate.raisedWithinMonths).toBe(expected.months);
  expect(predicate.fundingStages ?? null).toEqual(expected.stages);
  expect(predicate.notAcquired).toBe(false);
  expect(predicate.notPublic).toBe(false);
  expect(predicate.minTotalRaisedUsd).toBe(0);
  expect(predicate.minHeadcountGrowthPctPerYear).toBe(0);
  expect(predicate.minHeadcount ?? null).toBeNull();
  expect(predicate.maxHeadcount ?? null).toBeNull();
  const employer = findRule(
    spec,
    (rule) => rule.kind === "employer_definition" && rule.definitionId === id,
  );
  expect(employer?.quantifier).toBe("current");
  expect(employer?.minMonths ?? null).toBeNull();
  expect(findRule(spec, (rule) => rule.kind === "judgement")).toBeUndefined();
  expect(companyIdsIn(spec)).toEqual([]);
  expect(recordedToolNames(testCase)).not.toContain("find_companies");
  expect(recordedToolNames(testCase)).not.toContain("web_search");
}
```

`measured` is not asserted: with no size or growth bar both values evaluate and render alike (D8).

New tests, each titled "M4 (PRO-319): …" and written to hold for any valid behaviour:

| Case                                                             | Assertion                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1                                                                | `spec` is not null and `spec.kind` is "checklist"; `expectRoundInTime(spec, testCase, { months: 12, stages: ["series_c"] })`; an included value of `current_title` or `any_title` matches `/sales development\|sdr/iu`; some field of `locationFields` has an included value matching `/new york\|nyc\|\bny\b/iu`; `replyText(command)` matches `/near[- ]miss/iu`.                                     |
| 2                                                                | `expectRoundInTime(…, { months: 12, stages: ["series_a"] })`; `carriesOverFilters(spec, baseSpecOf(testCase)!, [])`.                                                                                                                                                                                                                                                                                    |
| 3                                                                | `expectRoundInTime(…, { months: 24, stages: ["series_c"] })`; `carriesOverFilters`.                                                                                                                                                                                                                                                                                                                     |
| 4                                                                | `expectRoundInTime(…, { months: 18, stages: ["ipo"] })`; `carriesOverFilters`.                                                                                                                                                                                                                                                                                                                          |
| 5                                                                | `expectRoundInTime(…, { months: 6, stages: null })`; `carriesOverFilters`.                                                                                                                                                                                                                                                                                                                              |
| 6                                                                | Exactly one definition; its `fundingStages` contains "series_b"; `roundDefinitions(spec)` is empty; the `employer_definition` rule naming it has `quantifier` "any" or "past"; `companyIdsIn(spec)` is empty; no `find_companies` round.                                                                                                                                                                |
| 7                                                                | `spec` is null; 1 to 3 questions; one question's prompt matches `/recent\|fund\|rais/iu`, its option labels include matches for `/\b3\b/u`, `/\b6\b/u` and `/\b12\b/u`, and its default option's label matches `/\b6\b/u`; every question's default is one of its options; no prompt matches `/pool\|title\|which candidates/iu` (the base has a pool). Mirror the T7 "young" follow-up test (`:1951`). |
| every case not in `roundInTimeCaseIds` and not `recently_funded` | One test, "no other recorded answer sets a round timeframe": for each such fixture case, every definition of `recordedOutput.spec` (when not null) has `raisedWithinMonths ?? null` null. It reads the fixture directly, without a replay.                                                                                                                                                              |

Edits to existing tests:

- `recently_funded` (`:2352`): retitle "M4 (PRO-319): 'recently funded' is asked about, or saved
  as a round-in-time definition, never a company list". Keep `replyText` matching `/fund|rais/iu`;
  add `recordedToolNames(testCase)` not containing "find_companies". When `spec` is null: at least
  one question (as today). Otherwise: `spec.kind` is "checklist", `companyIdsIn(spec)` is empty,
  `roundDefinitions(spec)` has at least one entry, and the reply matches
  `/months|recent|20\d\d|year/iu` (as today).
- `sdr_series_c_three_years_female` (`:2081`): in the saved-spec branch add
  `expect(roundDefinitions(spec)).toEqual([])`. "For the last 3 years" there is the person's time
  at the company (`minMonths` 36), not a round window. This is the disambiguation E6 teaches.
- "covers exactly the reviewed forty-nine cases" becomes "fifty-six", with the seven ids appended.

The v16 recordings lack the key, so `?? null` makes every new assertion on a carried-over case
pass at R0.

If the live recording returns an answer that is valid under section 4 but an assertion rejects,
fix the assertion. If the answer departs from section 4, it is a prompt finding (B5).

### 7.4 Recorder: keep the captured answers of a named-case run

`scripts/local/sourcing-chat-eval-record.ts`, in `writeScratch` (`:682-705`): write `captured`
when `args.comparison === null`, or when `args.comparison.cases !== null` and both
`args.comparison.model` and `args.comparison.effort` are null. Extract the condition as
`const keepsCaptured = …` with the comment "A named-case run on the prompt row's own model is a
rehearsal of the recording, so it keeps what the model answered; a run on another model or effort
is measurement only." Update the doc comment's last paragraph (`:84-86`) and the last
`previewLines` example's description to "(a scratch file with the captured answers, never the
fixture)".

Tests in `scripts/local/sourcing-chat-eval-record.test.ts`: in "recordLive: a comparison run", add
"a named-case run on the prompt's own model keeps the captured answers" (the parsed scratch has
`captured` with exactly the named ids) and keep "writes measurement only…" for a `--model` run;
add one case that `--cases` with `--model` writes no `captured`.

The captured rounds are the anonymised ones the recording already writes to its own scratch file;
the directory is ignored by git.

### 7.5 Commit sequence around the recording

**R0, the last commit of part A.** Fixture: append the seven cases with the provisional answers;
leave `recording` untouched (it still describes the v16 run); run Prettier on the file. Test: the
id list, the type, helpers and assertions of 7.3, and in "is a live recording…":

```ts
// M4 (PRO-319): added with hand-authored answers and recorded live in the
// next commit, which empties this list and moves the version to 18.
const awaitingFirstRecording: readonly string[] = [
  "sdr_nyc_raised_series_c_past_year",
  "hit_series_a_last_year",
  "series_c_company_raised_last_two_years",
  "went_public_last_18_months",
  "raised_last_six_months_any_round",
  "series_b_startup_no_timeframe",
  "recently_funded_followup_asks_how_recent",
];
```

and compare `recording.cases` ids with the live ids not in that list (T7's device, `754ea4b61`).
Keep `toBe(16)`. The tree is green: 56 cases replay, 44 on v16 recordings and 7 on provisional
answers that satisfy their own assertions.

**The recording (orchestrator, B4)** re-records all 51 live cases on v18 and rewrites `recording`.

**C1 (orchestrator).** The recorded fixture; in the test delete `awaitingFirstRecording` and its
filter and change `toBe(16)` to `toBe(18)`; any assertion fix 7.3 allows; and
`scripts/local/sourcing-chat-eval-capture.test.ts:944-956` if the set of round-trippable tools
changed. **C2**: the measured figures in the docs (10.9).

## 8. Live spec (`apps/web/e2e/sourcing-attributes.live.spec.ts`)

No config change: `playwright.live-sourcing.config.ts` already selects the file.

### 8.1 Structure

- Rename the describe to "attribute and funding-milestone requirements through the real workers
  (PRO-314, PRO-319)" and extend the file's doc comment with one sentence for Role D.
- `waitForScanLine(page, deadlineMs = scanDeadlineMs)` and `runScan(page, roleId, label,
deadlineMs?)`: a 20-page scan with round history can outlast 12 minutes. Roles D and E pass
  `25 * 60_000` and call `test.setTimeout(40 * 60_000)`.
- Add to `cardLinePatterns`:

  ```ts
  /raised [A-Za-z -]{1,60} in the last (?:month|\d+ months)/gu,
  /went public in the last (?:month|\d+ months)/gu,
  ```

- Extend `readCaptions` to return `round: { match: string[]; nearMiss: string[] }`, collected per
  band with

  ```ts
  /(?:Last raised|Raised|Went public)(?: (?:Pre-seed|Seed|Series [A-H]|Growth))?(?: ·)? [A-Z][a-z]{2,3} \d{4}/gu;
  ```

  and add `roundCaptions` to `ScanRecord`.

### 8.2 New readers (owner `pg` client, as the existing ones)

`readStoredDefinitionPredicates(roleId)`: the predicates of the Role's current strategy version,
without the definitions' names:

```sql
select jsonb_path_query_array(version_row.filters_json, '$.definitions[*].predicate') as predicates
from app.strategies as strategy_row
join app.strategy_versions as version_row on version_row.id = strategy_row.current_version_id
where strategy_row.role_id = $1::uuid
```

`readRoundEvidence(roleId, months)`: one row per kept person and definition requirement, with the
window computed in SQL (Postgres clamps a month subtraction to the month's last day, as M2's
`calendarDayMonthsBefore` does):

```sql
select result_row.band,
       requirement->>'status' as status,
       requirement->'evidence'->>'companyStage' as "companyStage",
       requirement->'evidence'->>'companyRoundOn' as "companyRoundOn",
       run_row.pool_as_of_date::text as "poolAsOfDate",
       (run_row.pool_as_of_date - make_interval(months => $2::int))::date::text as "windowStart",
       (requirement->'evidence'->>'companyRoundOn')::date
         >= (run_row.pool_as_of_date - make_interval(months => $2::int))::date as "inWindow"
from app.sourcing_run_results as result_row
join app.sourcing_runs as run_row on run_row.id = result_row.sourcing_run_id
join app.candidate_evaluations as evaluation
  on evaluation.sourcing_run_result_id = result_row.id
cross join lateral jsonb_array_elements(
  evaluation.checklist_evidence_json -> 'requirements'
) as requirement
where run_row.role_id = $1::uuid
  and result_row.eligibility <> 'filtered'
  and evaluation.checklist_evidence_json is not null
  and requirement->'evidence'->>'definitionId' is not null
```

`readRunSpend(roleId)`: per run of the Role, `stop_reason`, `scanned_count`, `credits_used_milli`,
`company_credits_used_milli` and the count of its `app.sourcing_run_pages`; and, once, the count
of `app.company_facts` rows by `history_status`.

Confirm the evidence key names and these columns on M3's tip before writing the queries (M2's
plan, 1.1; a wrong name fails the query, not silently).

The report gains, under `roles.D.scan` (and `E`): `roundCaptions`, `definitionPredicates`,
`milestone: { windowStart, poolAsOfDate, kept, decided, notKnown, rounds: [{ band, status,
companyStage, companyRoundOn, inWindow }] }` (rounds only for rows whose `companyRoundOn` is not
null), and `spend`. It still holds no person or company name: a round's date and stage token are
company facts, and labels and definition names are left out.

### 8.3 Role D and Role E

```ts
const ownerSentence =
  "find me an sdr in NYC thar are working at companies that have raised serias C in the past year";
const fallbackSentence =
  "find me sdrs that are working at companies that have raised series C in the past year";
```

One helper, `milestoneRole(page, syntheticSession, testInfo, label, sentence)`, used by two tests:

- "Role D: the owner's sentence drafts a Series C round in the last 12 months, then a scan inside
  the run cap" (`ownerSentence`).
- "Role E: the same request without a city (fallback; run only when the city run finds no Match)"
  (`fallbackSentence`).

Steps and assertions:

1. `createSourcingFixture`, open the Sourcing tab, `converse(page, sentence)`.
2. Card (A6): `expectCardText(page, /raised Series C in the last 12 months/u)` and
   `page.getByText(sourcing.checklist.definitions.raisedWithinNote, { exact: true })` is visible
   (M3's key; the note renders only when the window is set, so the sentence is the definition's
   and not a label the model wrote).
3. Stored spec: exactly one predicate with `raisedWithinMonths` not null; it has
   `raisedWithinMonths` 12 and `fundingStages` equal to `["series_c"]`.
4. `runScan(page, fixture.roleId, label, 25 * 60_000)`; the Run card line matches `/stopped: /u`
   (credits at most the run cap is already asserted inside `runScan`).
5. Evidence (A7), from `readRoundEvidence(roleId, 12)`: every `match` row has `status` "pass",
   `companyStage` "series_c", a non-null `companyRoundOn` and `inWindow` true; at least one
   `match` row exists; every `unverified` row has a null `companyRoundOn`.
6. Chips: `roundCaptions.match` is not empty and every entry matches
   `/^Raised Series C · [A-Z][a-z]{2,3} \d{4}$/u`; no caption in either band starts with
   "Last raised".
7. Write the report and attach it.

Near-miss rounds are reported and not asserted against the grace band (M2's E2).

## 9. Who runs what

### Part A: provider-free, the implementer, in the worktree

Steps 1 to 7 of section 12. Ends at commit R0, pushed, with a draft pull request open on M3's
branch. No provider call, no `pnpm local:setup`, no `pnpm check:database:core`.

### Part B: live and paid, the orchestrator, after A

The owner has authorised these runs inside the caps stated in the table below. Run B only when
M0 to M3's heads are final. All commands run in the worktree with Node 24 on `PATH`.

#### Spend

| Step                                              | OpenAI expected            | OpenAI maximum                             | Crustdata expected   | Crustdata maximum                           |
| ------------------------------------------------- | -------------------------- | ------------------------------------------ | -------------------- | ------------------------------------------- |
| B1 previews                                       | 0                          | 0                                          | 0                    | 0                                           |
| B2 smoke, seven new cases                         | US$0.5 to 0.8              | US$4.2 by arithmetic; cap US$20            | 25 to 40             | 120 (the run's ledger); 90 by arithmetic    |
| B3 live turn, Role D                              | US$0.1 to 0.3              | about US$0.6 a turn, three bundles at most | 4 to 8               | 15 (3 for the sample, 12 for company facts) |
| B3 live scan, Role D                              | 0 (no AI-judged condition) | 0                                          | 60 to 90             | 100 (the run cap)                           |
| B4 full recording, 51 turns                       | US$4.4 to 5.0              | US$20 (cap)                                | about 120            | 120 (cap)                                   |
| **One pass, no retry**                            | **about US$5 to 6**        | **about US$41**                            | **about 210 to 260** | **355**                                     |
| Role E, only if D finds no Match                  | + US$0.3                   | + US$0.6                                   | + 70 to 100          | + 115                                       |
| One single-case recheck (`--cases <id>`)          | + US$0.1                   | + US$0.6                                   | + 3 to 15            | + 15                                        |
| Each template revision (B2 and the B3 turn again) | + US$0.9                   | + US$21                                    | + 30 to 50           | + 135                                       |
| A second full recording                           | + US$5                     | + US$20                                    | + 120                | + 120                                       |

Stop rules bound the retries: at most two template revisions, two full recordings and one Role E
run, then stop and ask the owner. The ceiling under those rules is about 935 credits and about
US$100 if every run reached its cap (three smokes, two recordings, three Role D turns, the Role D
scan, Role E and five single-case rechecks); a realistic worst case is about 520 credits and
US$14. Report actuals in B6.

Where the expectations come from: the v16 smoke of eleven cases cost US$0.71 and 44.2 credits and
the full recording US$3.91 for 44 turns; one estimate is 3 credits for the sample plus 0.03 a
snapshot, and the run's shared cache makes later cases on the same pool cost 3. A scan of the New
York SDR pool (about 870 people on 2026-10-03) is about 9 pages (27 credits), snapshots for a few
hundred employers (up to about 18) and the round-history surplus M0 created (up to 40).

#### B0. Prepare

One local stack at a time: stop any other worktree's stack first
(`supabase stop --project-id provena-os-<hash>`). Docker must be running.

```sh
cd /Users/shivamsuri/provena_src/provena-os/.claude/worktrees/pro-319-m4
git status --short            # must print nothing
pnpm install --frozen-lockfile
pnpm local:setup              # resets this worktree's disposable local database; applies v18
pnpm local:health
```

Keys, without printing them (`git check-ignore -q apps/workflows/.env.local && echo ignored`):

```sh
MAIN_ENV=/Users/shivamsuri/provena_src/provena-os/apps/workflows/.env.local
WT_ENV=apps/workflows/.env.local
sed -i '' -E '/^(OPENAI_API_KEY|CRUSTDATA_API_KEY)=/d' "$WT_ENV"
grep -E '^(OPENAI_API_KEY|CRUSTDATA_API_KEY)=.' "$MAIN_ENV" >> "$WT_ENV"
chmod 600 "$WT_ENV"
```

The recorder reads the OpenAI key from that file and the Crust key from the environment, so each
recorder command is prefixed with

```sh
CRUSTDATA_API_KEY="$(sed -n 's/^CRUSTDATA_API_KEY=//p' apps/workflows/.env.local)"
```

written `CRUST=…` below. The workers of B3 read both keys from the file.

Stateful checks the implementer did not run, before any paid step:
`pnpm check:database:core` (pgTAP `01`, `02`, `63`, `140`, `150` to `154`, `177`), then
`pnpm local:setup` again.

#### B1. Previews (free)

`pnpm local:ai:sourcing-chat:record -- preview` lists 51 live cases and 5 kept, and caps of 120
credits and US$20 for `gpt-6-sol`.

#### B2. Smoke the seven new cases (paid)

```sh
CRUST=… pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat "$(git rev-parse HEAD)" \
  --cases sdr_nyc_raised_series_c_past_year,hit_series_a_last_year,series_c_company_raised_last_two_years,went_public_last_18_months,raised_last_six_months_any_round,series_b_startup_no_timeframe,recently_funded_followup_asks_how_recent \
  --out .provena-local-sourcing-eval/m4-new-cases-v18.json
pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/m4-new-cases-v18.json
node -e '
const r = require(process.argv[1]);
console.log("promptVersion", r.promptVersion, "templateHash", r.templateHash);
for (const c of r.captured) {
  const spec = c.output && c.output.spec;
  const defs = ((spec && spec.definitions) || []).map((d) => [d.predicate.fundingStages, d.predicate.raisedWithinMonths, d.predicate.measured]);
  const result = r.results.find((x) => x.caseId === c.caseId);
  console.log(c.caseId, spec ? "spec" : "questions", JSON.stringify(defs), result.toolsUsed.join(","), result.crustCreditsMilli);
}' "$PWD/.provena-local-sourcing-eval/m4-new-cases-v18.json"
```

| Gate | Rule                                                                                                                                                                                                                                         |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1   | `promptVersion` is 18 and `templateHash` is section 5's; all seven turns completed.                                                                                                                                                          |
| S2   | `sdr_nyc_raised_series_c_past_year` saved a spec whose one definition is `[["series_c"], 12, …]`; `recently_funded_followup_asks_how_recent` observed `questions`.                                                                           |
| S3   | At least four of cases 2 to 6 `passed` and show section 4's stages and months (case 6: `["series_b"]`, null).                                                                                                                                |
| S4   | No case used `find_companies` or `web_search`. Each drafting case used `estimate_checklist` and spent at least 3 credits: this run, on its own ledger, is the evidence that the new cases estimate (the full recording cannot give it; D18). |

On a failure: read the case's captured `output` in the scratch file and the edit of section 5
that governs it. Re-run that case alone once
(`--cases <id> --out .provena-local-sourcing-eval/m4-recheck.json`). If it passes, it is variance;
go on. If it fails again, revise the template: edit the v18 migration in the branch (it is applied
nowhere but this stack), update section 5 (text and hash) and the drift test's substrings if a
pinned phrase moved, commit, `pnpm local:setup`, and repeat B2. Stop and ask the owner after two
revisions.

#### B3. The owner's sentence through the real worker (paid)

Start the two worker processes in the background and remember their process ids; stop only those.

```sh
pnpm dev:inngest      # Inngest Dev Server on 8288 (Docker)
pnpm dev:workflows    # workflows app on 3001; reads apps/workflows/.env.local
curl -sf http://127.0.0.1:3001/api/health >/dev/null && curl -sf http://127.0.0.1:8288 >/dev/null && echo up
pnpm build:test
pnpm --filter @provena/web exec playwright test --config=playwright.live-sourcing.config.ts --grep "Role D"
```

Do not use `pnpm test:e2e` (it refuses while those ports are open). Roles A to C are not run.

| Gate | Rule                                                                                                                                          |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| L1   | The card reads "raised Series C in the last 12 months" with M3's note under it (A6).                                                          |
| L2   | The stored definition is `fundingStages: ["series_c"]`, `raisedWithinMonths: 12`.                                                             |
| L3   | The scan ended on a named stop reason inside 100 credits.                                                                                     |
| L4   | At least one Match, each with a Series C round dated on or after `windowStart`, and a "Raised Series C · Mon YYYY" chip (A7).                 |
| L5   | No Match carries a round before `windowStart`, a stage other than Series C, or a status other than pass; no "Last raised" caption is visible. |
| L6   | `apps/web/test-results/live-sourcing/report.json` holds the counts below and no name.                                                         |

Read from the report for B6: the Checklist card lines; matches and near-misses; kept people with
the milestone decided (pass plus near) against not known; the rounds' stages and dates on Matches
and Near-misses; credits (people and company), pages reached, the stop reason; companies by
`history_status`; the `last_round_type` tokens.

When a gate fails:

- L1 or L2 (the agent drafted something else): a prompt finding. Follow B2's revision procedure,
  then repeat B2 and this step.
- L4 with zero Matches, whatever the stop reason: run Role E once (`… --grep "Role E"`), the same
  request without the city, on a pool of about 75,000. Its card sentence is the same; A6 stays
  satisfied by Role D's turn and A7 is then met by Role E's scan. If Role E also finds no Match,
  stop and report the split of decided against not known to the owner. Do not widen further and
  do not use "Find 25 more" (D25).
- L5: an evaluation finding against M2. Stop, keep the report, and raise it with M2's owner; do
  not record.
- The spec itself misreads the page or the evidence (T7 needed two such fixes): fix the spec,
  commit, re-run the failing Role. This is why B3 precedes the recording.

Stop the two background processes afterwards.

If the workers cannot run (Docker unavailable, a turn is never claimed): do not sign in for the
owner. Ask the owner to run `pnpm dev`, send the sentence on an Active Role with an approved
Brain, run it at 25 matches and paste the card sentence, the Run card line and three chip
captions (no names).

#### B4. Record the fixture (paid)

```sh
git status --short   # nothing; HEAD is the commit the fixture will name
CRUST=… pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat "$(git rev-parse HEAD)"
```

Prerequisites: clean tree; stack up with v18 active (re-run `pnpm local:setup` if the migration
changed since B0); the workers of B3 may stay up or down. Expected: 51 turns, about 25 minutes,
about US$4.5. The ledger reaches 120 credits near the end of the carried-over cases, so the six
new drafting cases record a refused estimate and say they could not give a pool size (D18). Keep
`.provena-local-sourcing-eval/record-<timestamp>.json`.

#### B5. Gate, then commit C1

```sh
pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/record-<timestamp>.json
node -e 'const r=require(process.argv[1]);r.results.forEach((x,i)=>console.log(r.cases[i].passed?"pass":"FAIL",x.caseId,x.observedKind,x.toolsUsed.join(","),x.crustCreditsMilli))' "$PWD/.provena-local-sourcing-eval/record-<timestamp>.json"
```

Make C1's test edits (7.5), then:

```sh
pnpm --filter @provena/integrations exec vitest run test/sourcing-chat-evaluation.test.ts
pnpm exec tsx --test scripts/local/sourcing-chat-eval-capture.test.ts
pnpm check
```

| Gate | Rule                                                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| G1   | The recorder exited 0 and wrote the fixture; `recording.promptVersion` is 18.                                                                    |
| G2   | At least 43 of the 44 carried-over live cases `pass`. Report this run's table beside v16's (44 of 44; first run 42 of 44).                       |
| G3   | Cases 1 and 7 `pass`; at least four of cases 2 to 6 `pass`.                                                                                      |
| G4   | The evaluation test, the capture test and `pnpm check` are green.                                                                                |
| G5   | Review the fixture diff for personal data and for a round-in-time case whose rounds hold `find_companies` or `web_search` (also asserted by G4). |

A case that fails G2, G3 or G4:

1. Read its captured answer in `record-<timestamp>.json` and the edit of section 5 that governs it.
2. Re-run it alone once. If it passes it is variance, but the fixture must hold an answer its own
   assertion accepts, so run B4 once more.
3. If it fails again, revise the template as in B2, then B2, the B3 turn (L1, L2; no new scan
   unless the definition changed) and B4 again.
4. Stop and ask the owner after two full recordings or two template revisions.

Then commit C1 without amending anything earlier.

#### B6. Report in the terminal, commit C2, push

Report: both compare tables, the per-case gate list, B3's figures, and total spend against the
table above. No evidence-only docs pull request: C2 writes the measured figures into the docs of
10.9. Push; wait for `CI` and `Database` on the head (`bash scripts/codex/ci-status.sh <PR>`); the
owner gives the go-ahead to merge. After the merge, remove the worktree and stop its stack.

## 10. Documentation

Positions are by anchor text; line numbers move as M0 to M3 land. Braces are filled in C2.

### 10.1 `AGENTS.md`

1. New paragraph after M3's and before "Verify this boundary…":

   > The chat agent drafts the funding-milestone condition now (M4, PRO-319; migration
   > `20261005030000`). Prompt v18 retires v17 through the same retire-then-activate shape, on
   > `gpt-6-sol` at `medium` effort with v17's schema byte for byte and `schema_version` 5; the
   > head and all three floors move to `20261005030000` and the staging bridge's target follows.
   > Its template differs from v17's (which is v16's) in four paragraphs, which the schema-drift
   > test pins. The definitions paragraph names `raisedWithinMonths` and teaches a round raised
   > in a stated time: "raised", "hit" or "closed Series C in the past year" is
   > `fundingStages: ["series_c"]` with `raisedWithinMonths` 12, a year counted as twelve months;
   > no stage named is any equity round; "went public in the last 18 months" is `["ipo"]`; "a
   > Series C company that raised in the last 2 years" is read as a Series C round in the last 24
   > months and stated as an assumption; every other bar is set to no condition and `measured` to
   > `today`. A stage with no time given keeps the while-there reading and leaves the field null,
   > as every other definition does. The routing list gains a bullet for it: quantifier `current`
   > for "works at", never `find_companies`, `web_search` or a pool filter, and how to tell a
   > person's time at a company (`minMonths`) from the time of a round. "Recently funded" with no
   > number is one bundled question (within 3, 6 or 12 months, default 6) and is no longer an
   > example of what `find_companies` is for. The reply rule adds that round dates come from the
   > company data and can lag an announcement by about a month, that a round up to three months
   > outside the window is a near miss, and that an employer with no funding round on record
   > reads not known, so near misses may be many. The evaluation fixture holds fifty-six cases,
   > fifty-one of them recorded live on v18 ({date}, commit {sha}); {N} of the forty-four
   > carried-over cases pass their `expect`, against forty-four of forty-four on v16, and {M} of
   > the seven new ones. The recorder's 120-credit Crustdata cap was reached before the new
   > cases, so their recorded estimates were refused; a seven-case run on its own ledger gave
   > them their estimates ({credits} credits). A named-case recorder run on the prompt row's own
   > model now keeps the captured answers in its scratch file.
   > `apps/web/e2e/sourcing-attributes.live.spec.ts` gained a Role D that sends "find me an sdr in
   > NYC thar are working at companies that have raised serias C in the past year" through the
   > real chat and scan workers; on {date} {one sentence: card text, scanned, matches, near
   > misses, decided against not known, credits}. No hosted environment has run v18. Rollback is
   > a forward migration (Operations runbook).

2. M1's paragraph, as M2 and M3 leave it: "No template teaches the field." becomes "Prompt v18
   (M4, below) teaches the field."; "The evaluation fixture stays as recorded on v16 and still
   replays." becomes "The evaluation fixture stayed as recorded on v16 until M4 re-recorded it.";
   delete the last sentence "The teaching prompt is PRO-319."
3. M2's paragraph: delete its last sentence "The teaching prompt is PRO-319."
4. T7's paragraph: "The evaluation fixture holds forty-nine cases, forty-four of them recorded
   live on v16" becomes "The evaluation fixture then held forty-nine cases, forty-four of them
   recorded live on v16".
5. The S7 recorder paragraph: "`preview` lists the forty-four cases it would record" becomes
   "fifty-one", and "(re-recorded on prompt v16 for PRO-314, below)" becomes "(re-recorded on
   prompt v16 for PRO-314 and on v18 for PRO-319, below)".

The F11 paragraph's "recently funded" example is history of what `find_companies` was built for
and is not edited; item 1 says what v18 changed.

### 10.2 `README.md`

- The S6 chain sentence, as M1 leaves it: "adds one definition key nothing reads yet" becomes
  "adds the `raisedWithinMonths` definition key, then by v18 (PRO-319), which teaches it".
- M1's paragraph, as M3 leaves it: "Nothing teaches the field yet." becomes "Prompt v18 teaches
  it (PRO-319)."
- New paragraph after M3's:

  > The chat agent drafts "raised a round in the last N months" from plain requests (PRO-319,
  > prompt v18): a named stage, any equity round when none is named, or an IPO, applied to the
  > current employer for "works at". "Recently funded" with no number is asked about (3, 6 or 12
  > months, default 6). Replies say that round dates come from the company data and can lag by
  > about a month, that a round up to three months outside the window is a near miss, and that an
  > employer with no funding round on record reads "not known". The evaluation fixture was
  > re-recorded live on v18 ({date}); it holds fifty-one live cases.

- The T7 paragraph's "it now holds forty-four live cases" becomes "it then held forty-four live
  cases".

### 10.3 `docs/PRD.md` §3.2

After the "V1-SRC-8/9 estimated and inferred attributes" bullet add:

> - **V1-SRC-8/9 a funding round in a stated time (PRO-316 to PRO-319):** A company definition can
>   require that the company **raised a funding round, or went public, within the last N months**
>   (1 to 120): at a named stage ("raised Series C in the last 12 months"), at any stage (any
>   equity round; debt, grants, secondaries and convertible notes do not count), or the IPO. The
>   window is calendar time before the run's pool date and does not depend on when the person
>   joined; the requirement says which employer is read ("works at" is the current one). It is
>   checked in code from the cached company facts, never by the AI judge, a web search or a
>   company list. A wanted round inside the window passes, one up to three months before it is a
>   **Near-miss**, and an employer with no funding round on record reads **Not known** (a
>   Near-miss at best), never "not met" (owner decisions M-D2 and M-D3). The Checklist card states
>   the condition and its definition form edits it; the Why chip shows the round and its month
>   ("Raised Series C · Mar 2026"). The agent drafts it from plain requests, asks how recent
>   "recently funded" means (3, 6 or 12 months, default 6), and says that round dates come from
>   the company data, which can lag an announcement by about a month. It does not narrow the
>   search pool (M-D4), so near-misses can be many. Headcount milestones and "was employed there
>   when the round happened" are not built.

### 10.4 `docs/SUPABASE_IMPLEMENTATION.md`

After M1's paragraph add: "PRO-319 then adds `20261005030000`, the teaching sourcing chat prompt
v18 (v17's schema, a new template). The head and every floor follow it, as they did for v13 to
v17." In the next paragraph: head and three minimums `20261005030000`; the revision count 285; the
bridge sentence's last boundary `20261005030000`.

### 10.5 `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` and `docs/DATABASE_ARCHITECTURE.md`

- Integration contract, the "Crust (company facts)" row, after M2's clause: add "; since prompt
  v18 (PRO-319) the chat agent drafts that milestone as a definition, so such a request makes no
  `find_companies` or `web_search` call".
- `docs/DATABASE_ARCHITECTURE.md`: no edit expected. Verify with
  `grep -n "companyRoundOn\|raised-within\|PRO-316\|PRO-317" docs/DATABASE_ARCHITECTURE.md` that
  M1's and M2's sentences say nothing M4 makes false ("written null", "nothing sets"); fix only
  such a clause.

### 10.6 `docs/OPERATIONS_RUNBOOKS.md`

- "Sourcing evaluation recorder and model comparison": "the forty-four cases" becomes "the
  fifty-one cases"; "and it was re-recorded on prompt v16 for PRO-314 on 2026-10-03" gains ", and
  on prompt v18 for PRO-319 on {date}"; step 2a becomes "To run named cases only, add
  `--cases <id,id,…> --out .provena-local-sourcing-eval/<name>.json`; a subset run never writes
  the fixture, and on the prompt row's own model its scratch file keeps the captured answers."
  Add after step 2a: "A full recording spends close to the whole 120-credit cap. Cases at the end
  of the fixture then record a refused pool-size estimate; a named-case run on its own ledger
  shows their estimates."
- New runbook after "rolling back the people-and-company-attribute chat prompt" (and M1's v17
  paragraph):

  > ## Runbook: rolling back the funding-milestone chat prompt
  >
  > Prompt v18 (PRO-319) changes only the template: its schema is v17's byte for byte. A retired
  > prompt row cannot be re-activated, so roll back with a forward migration that retires v18 and
  > activates a new version carrying v17's template and schema byte for byte (v17's template is
  > v16's), moving the head, floors, the staging bridge's target and the pgTAP pins as every
  > prompt migration does. Keep the PRO-316 to PRO-318 code: the field stays in the contract, a
  > definition that carries it is still evaluated, and the Sourcing tab still shows and edits it.
  > Only the agent stops being taught to draft it; the schema still lets it set the key, so an
  > untaught answer can. Checklist versions already saved keep their definitions. The evaluation
  > fixture then needs re-recording. Never edit an applied migration.

- "Live attribute check": after the first sentence add "Role D (PRO-319) sends the owner's
  funding-milestone sentence and runs one scan; Role E is the same request without a city, for
  when Role D finds no Match. Select a Role with `--grep \"Role D\"`; running every Role spends up
  to four scans of 100 credits each." and extend the report sentence with "round dates".

### 10.7 `docs/plans/company-funding-milestones/plan.md`

- Land this file as `pro-319-m4-prompt-corpus-docs.md` beside the other slice plans (the
  orchestrator copies it into the worktree before part A; run Prettier on the directory).
- M4 slice text: "the template changes only the Definitions paragraph, the stage routing bullet
  and the reply rule" becomes "the template changes four paragraphs: definitions, the
  `find_companies` example list, routing and the reply rule"; "New corpus cases for the four
  example sentences and for a stage with no timeframe" becomes "Seven new corpus cases: the
  owner's sentence, four timeframe sentences, a stage with no timeframe and a recency question".
  "Rollback: a forward migration re-activating v17" becomes "…activating a new version with v17's
  template and schema".
- Corrections M2's and M3's plans ask for, applied if those slices have not already made them:
  - Known gaps: replace the bullet ending "so this does not bite." with "Round history keeps the
    20 newest rounds, which a window ending today always covers. It is also cached permanently
    and never refetched, so a company whose cached history predates its newest round cannot be
    settled from history and reads Not known (M2 R11; follow-up F1)."
  - M3's acceptance bullet: "Browser cases over the real evaluator and fixture company facts:
    pass, near and not known are shown with their chips; a failing requirement hides the person,
    so the "Last raised" captions are proven in component tests; at phone width and in dark mode."
    and M3's validation line: "component tests, the orchestrator's local run of
    `apps/web/e2e/sourcing-checklist.spec.ts` (the blocking CI smoke does not select it),
    `pnpm check`".
- Delivery table: M4's row status and pull request; Status `Done` once the stack is merged.
- Validation evidence (C2): rows for the smoke, the live check, the full recording and its gates,
  and remote CI, each with the command, the measured result and the SHA and date.
- Follow-ups (10.8) and a progress-log row.

### 10.8 Follow-ups, listed once (no tickets)

| Source | Follow-up                                                                                                                                    |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| M4     | The recorder's 120-credit cap no longer covers the corpus: seven trailing cases record a refused estimate. Raising it needs the owner (D18). |
| M4     | A corpus case for an answered recency bundle: fixture `recentTurns` cannot carry questions and answers, so the recorder cannot replay one.   |
| M4     | The unsent `find_companies` tool description and a contracts comment still list "recently funded" as an example (D29).                       |
| M4     | A round's amount or investors in a window is said to be uncheckable; `funding.investors` and round amounts exist in the provider's data.     |
| M-D4   | Company-first pool narrowing; the live check's match and not-known split is its input.                                                       |
| M2     | F1 to F3 of M2's plan (stale cached history, history ordering, the truncation guard).                                                        |

### 10.9 Filled in C2

The braces of 10.1 and 10.2, the runbook dates of 10.6 and the validation rows of 10.7. Run
Prettier on the touched docs.

## 11. Validation

| Scope                         | Command                                                                                                                                                                                                                                                                                                                    | Who                      | Local stack |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ----------- |
| Template hash and schema diff | The two checks of sections 5 and 6.1                                                                                                                                                                                                                                                                                       | Implementer              | No          |
| Drift                         | `pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts`                                                                                                                                                                                                                                          | Implementer              | No          |
| Pins                          | `pnpm --filter @provena/database exec vitest run test/schema-compatibility.test.ts`; `pnpm exec tsx --test scripts/database/provision-hosted-database.test.ts scripts/infrastructure/staging-deployment-workflow.test.ts`; `pnpm lint:schema-compatibility && pnpm lint:pg-catalog-names && pnpm lint:migration-authority` | Implementer              | No          |
| Recorder                      | `pnpm exec tsx --test scripts/local/sourcing-chat-eval-record.test.ts scripts/local/sourcing-chat-eval-compare.test.ts scripts/local/sourcing-chat-eval-capture.test.ts`                                                                                                                                                   | Implementer, then C1     | No          |
| Corpus                        | `pnpm --filter @provena/integrations exec vitest run test/sourcing-chat-evaluation.test.ts`                                                                                                                                                                                                                                | Implementer, then C1     | No          |
| Live spec is inert            | `pnpm --filter @provena/web exec playwright test --list` does not list `sourcing-attributes.live.spec.ts`; `… --config=playwright.live-sourcing.config.ts --list` lists five tests (Roles A to E); `pnpm --filter @provena/web typecheck`                                                                                  | Implementer              | No          |
| Docs                          | `pnpm exec prettier --check AGENTS.md README.md docs` and `git diff --check`                                                                                                                                                                                                                                               | Implementer, C2          | No          |
| Repository                    | `pnpm check`                                                                                                                                                                                                                                                                                                               | Implementer, each commit | No          |
| pgTAP and database            | `pnpm check:database:core` (resets local data), then `pnpm local:setup`                                                                                                                                                                                                                                                    | Orchestrator, B0         | Yes         |
| Live                          | Section 9, B1 to B5                                                                                                                                                                                                                                                                                                        | Orchestrator             | Yes         |
| Remote                        | `CI` and `Database` on the pull request head; `bash scripts/codex/ci-status.sh <PR>` exits 0                                                                                                                                                                                                                               | CI                       | n/a         |

Not required locally: `pnpm test:integration`, `pnpm check:foundation`,
`pnpm backup:recovery:smoke` (no worker wiring, database object or backup change); the ordinary
browser suite (no product UI change). CI covers them.

## 12. Ordered implementation steps (part A)

| #   | Step                                                                                                                                                                                                                         | Narrow test                                  | Commit         |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | -------------- |
| 0   | Cut the branch from M3's tip; record the SHA. `pnpm install --frozen-lockfile`. Confirm section 2.6's values and that the drift and evaluation tests pass. Confirm M3's `raisedWithinNote` key and M2's evidence keys (8.2). | The two test commands                        | none           |
| 1   | Section 6: the v18 migration with section 5's template; the drift test (5.4); every pin of 6.2 except the evaluation test; `docs/SUPABASE_IMPLEMENTATION.md` (10.4). `git add` the migration before linting.                 | Hash and diff checks, drift, pins, the sweep | 1 (section 15) |
| 2   | Section 7.4: the recorder's captured answers for a named-case run, and its tests.                                                                                                                                            | Recorder tests                               | 2              |
| 3   | Section 8: the live spec.                                                                                                                                                                                                    | The two `--list` commands, web typecheck     | 3              |
| 4   | Section 10 except 10.4 and 10.9, with braces left as `{…}`; land this plan file (10.7).                                                                                                                                      | Prettier check, `git diff --check`           | 4              |
| 5   | R0 (7.5): the seven cases with provisional answers, the id list, type, helpers, assertions, `awaitingFirstRecording`.                                                                                                        | Corpus and capture tests                     | 5              |
| 6   | `pnpm check`; push; open a draft pull request on M3's branch from `.github/PULL_REQUEST_TEMPLATE.md` that links this plan, says part B is pending and lists section 16's departures.                                         | `bash scripts/codex/ci-status.sh <PR>`       | none           |
| 7   | Hand off (section 17).                                                                                                                                                                                                       |                                              |                |

`pnpm check` is green after each commit. R0 is the last commit of part A.

## 13. Decisions

Each is taken as recommended; none is open. M-D1 to M-D5 and the project plan's defaults are not
reopened.

| ID  | Decision                                                               | Options                                                                                                                                                                                                                           | Taken and why                                                                                                                                                                                                           |
| --- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Version, id, timestamp                                                 | (a) **Recommended:** v18, `c7000000-0000-4000-8000-000000000018`, `20261005030000`.                                                                                                                                               | (a). The ticket's; the next free timestamp after M1's two.                                                                                                                                                              |
| D2  | Floors and bridge target for a template-only migration                 | (a) **Recommended:** head, three floors and the bridge target all move. (b) Head only.                                                                                                                                            | (a). Every prompt migration since v13 has; M0's D2 names M4. A serving build then carries the corpus recorded against the active prompt.                                                                                |
| D3  | Schema                                                                 | (a) **Recommended:** v17's line, byte for byte. (b) Rebuild from the contracts.                                                                                                                                                   | (a). M2 and M3 change no model-facing schema; a string equality is testable.                                                                                                                                            |
| D4  | Which paragraphs change                                                | (a) **Recommended:** four: definitions, the `find_companies` example list, routing, reply. (b) The ticket's three.                                                                                                                | (a). (b) leaves "recently funded" as an example of a tool the same template forbids for it.                                                                                                                             |
| D5  | The `web_search` paragraph's "a funding round … in the news"           | (a) **Recommended:** leave it; the routing bullet forbids the tool for this request. (b) Remove the phrase.                                                                                                                       | (a). Who led a round is still a web fact; T7 handled stage the same way and its case passed. One paragraph fewer to regress.                                                                                            |
| D6  | Where the rule lives                                                   | (a) **Recommended:** the end of the definitions paragraph plus its own routing bullet. (b) A new paragraph.                                                                                                                       | (a). It is a definition rule; the paragraph count and every index stay, so the drift pin is "changed in place".                                                                                                         |
| D7  | Quantifier                                                             | (a) **Recommended:** `current` for "works at" or "working at", otherwise `any`.                                                                                                                                                   | (a). The ticket's, and the stage bullet's existing convention.                                                                                                                                                          |
| D8  | `measured`                                                             | (a) **Recommended:** teach `today`; do not assert it in the corpus. (b) Assert it.                                                                                                                                                | (a). M2 ignores it for a round and M3 prints no tail without a size or growth bar, so either value is the same behaviour; an assertion would fail a valid answer.                                                       |
| D9  | "A Series C company that raised in the last 2 years"                   | (a) **Recommended:** a Series C round in the last 24 months, stated as an assumption. (b) Ask.                                                                                                                                    | (a). The project plan's accepted default.                                                                                                                                                                               |
| D10 | A recency with no number, and the age bullet's "the one place you ask" | (a) **Recommended:** one bundled question (3, 6, 12; default 6) with its own stated reason; the age bullet stays byte-identical. (b) Also reword the age bullet to "one of two places". (c) Assume 6 months.                      | (a). The ticket fixes the question; the stated reason follows the questions paragraph, so there is no contradiction, and the two "young" cases are not put at risk.                                                     |
| D11 | A round's amount or investors                                          | (a) **Recommended:** one clause saying they cannot be checked. (b) Say nothing.                                                                                                                                                   | (a). Without it `minTotalRaisedUsd` is the obvious and wrong home for "raised $50M last year".                                                                                                                          |
| D12 | Reply length                                                           | (a) **Recommended:** keep "one or two sentences"; the three caveats are one sentence of clauses. (b) Allow three.                                                                                                                 | (a). T7's D13; the provisional replies show it fits.                                                                                                                                                                    |
| D13 | Older comparative drift tests                                          | (a) **Recommended:** replace the v15-to-v16 and v16-to-v17 tests with v17-to-v18 ones. (b) Keep them all.                                                                                                                         | (a). T7 replaced T1's the same way and M1's D15 says M4 rewrites them. Tests over immutable files can never fail again.                                                                                                 |
| D14 | The corpus set                                                         | (a) **Recommended:** seven new live cases (the ticket's six and one zero-credit recency follow-up); `recently_funded`'s `expect` unchanged, its assertion tightened. (b) The six only. (c) Also an answered-recency case.         | (a). Only a Role with a pool isolates the recency question. (c) cannot be recorded: `recentTurns` carry no questions or answers.                                                                                        |
| D15 | A stage with no timeframe                                              | (a) **Recommended:** a new case on Series B, one generic test over every other case, and an explicit assertion on `sdr_series_c_three_years_female`. (b) Tighten existing cases only.                                             | (a). The ticket asks for a case; the generic test also proves v18 does not put a window on a high-growth or size definition.                                                                                            |
| D16 | The owner's sentence's `expect`                                        | (a) **Recommended:** `"checklist"` only. (b) Also `questions`.                                                                                                                                                                    | (a). It names a title, a city, a stage and a time; A6 needs a card.                                                                                                                                                     |
| D17 | Fixture order                                                          | (a) **Recommended:** append after `under_25_and_male`. (b) Insert the owner's case before T7's block so it records with an estimate.                                                                                              | (a). (b) only moves the refused estimates onto two carried-over cases.                                                                                                                                                  |
| D18 | The recorder's Crustdata cap                                           | (a) **Recommended:** keep 120; the new cases record a refused estimate in the fixture and the smoke run is their evidence with estimates. (b) Raise to 160 (one constant, its test, three doc mentions). (c) Reorder the fixture. | (a). The project plan and the ticket fix 120, and the owner's authorisation is for runs inside the stated caps. (b) is the better fixture and is recorded as a follow-up for the owner. No assertion needs an estimate. |
| D19 | Captured answers in a named-case scratch file                          | (a) **Recommended:** keep them when the run is on the prompt row's own model. (b) Leave comparison runs as measurement only.                                                                                                      | (a). Without it a failed smoke case can be diagnosed only by a full recording (US$4.5 and 120 credits); with it, by a US$0.10 re-run.                                                                                   |
| D20 | Order of part B                                                        | (a) **Recommended:** smoke, live check, then the full recording. (b) T7's order (recording before the live check).                                                                                                                | (a). A template or spec fix found by the live check would otherwise force a second recording, and commits after the recording are best avoided.                                                                         |
| D21 | Canary rehearsal                                                       | (a) **Recommended:** none. (b) Rehearse `simple_turn,nyc_sdr_turn` (about 6 credits, US$0.2).                                                                                                                                     | (a). The recording re-runs 44 carried-over turns on v18 and the live check drives the real worker; T7's rehearsal found nothing they did not.                                                                           |
| D22 | Live check scope                                                       | (a) **Recommended:** Role D only, by `--grep`; Role E as the written fallback. (b) Every Role.                                                                                                                                    | (a). (b) adds two scans of up to 100 credits each that prove nothing here.                                                                                                                                              |
| D23 | Matches to find in the live scan                                       | (a) **Recommended:** 25 (the existing helper). (b) 50.                                                                                                                                                                            | (a). One Match is the acceptance; 25 lets the scan stop early if the pool is rich.                                                                                                                                      |
| D24 | Evidence for A7                                                        | (a) **Recommended:** the stored evidence's exact dates, plus the chip captions. (b) Captions only.                                                                                                                                | (a). A chip shows a month; "inside the window" needs the day.                                                                                                                                                           |
| D25 | Role D finds no Match                                                  | (a) **Recommended:** run Role E once, then stop and report. (b) Keep widening.                                                                                                                                                    | (a). Bounded spend; a zero is itself the finding M-D4's follow-up needs.                                                                                                                                                |
| D26 | Rollback                                                               | (a) **Recommended:** a forward migration activating a new version with v17's template and schema. (b) Clear v17's `retired_at`.                                                                                                   | (a). The lifecycle rule forbids (b).                                                                                                                                                                                    |
| D27 | Architecture documents                                                 | (a) **Recommended:** one clause in the integration contract; verify the database architecture and edit nothing unless stale. (b) Add a prompt-version sentence to both.                                                           | (a). Neither names a chat prompt version today; a version sentence would go stale at the next prompt.                                                                                                                   |
| D28 | `recording.commit` in a stack                                          | (a) **Recommended:** run part B after M0 to M3's heads are final; no rebase after B4; merge commits. (b) Record early and re-record after rebases.                                                                                | (a). One paid recording. If a rebase becomes unavoidable, say so in `plan.md`; no test checks reachability.                                                                                                             |
| D29 | "Recently funded" in the unsent tool description                       | (a) **Recommended:** leave `sourcing-chat-tools.ts:1701` and the contracts comment. (b) Edit them.                                                                                                                                | (a). The adapter never sends a tool description, and M4 changes no package source. Listed as a follow-up.                                                                                                               |
| D30 | Who runs stateful database commands                                    | (a) **Recommended:** the orchestrator, in B0. (b) The implementer.                                                                                                                                                                | (a). One local stack across the stack's worktrees, as M1 to M3.                                                                                                                                                         |
| D31 | `plan.md` corrections owed by M2 and M3                                | (a) **Recommended:** apply each only if still stale. (b) Always rewrite.                                                                                                                                                          | (a). Both plans say they make the edit themselves; M4 is the backstop.                                                                                                                                                  |

## 14. Risks and rollback

| Risk                                                                                               | Handling                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The longer template regresses a carried-over case (44 of 44 on v16).                               | Sixteen of twenty paragraphs are byte-identical (T-c); gate G2; the B5 procedure; the two-revision stop.                                                               |
| The model puts a window on a stage-only or high-growth definition (the key is required since v17). | E1 and E3 say when it is null; the generic corpus test; `series_c_startup_current_employer`, `sdr_series_c_three_years_female` and the high-growth cases are under G2. |
| "For the last 3 years" (person) and "in the last 3 years" (round) are confused.                    | E6's contrast sentence; the explicit assertion on `sdr_series_c_three_years_female`; cases 1 to 5 assert `minMonths` null.                                             |
| The model calls `find_companies` or `web_search` for a round.                                      | E4, E6; every round-in-time assertion; gate S4.                                                                                                                        |
| The recency question makes the agent ask about a stated number.                                    | E6 says a stated number is drafted "and never a question"; cases 1 to 5 accept only a checklist.                                                                       |
| Replies overpromise (the round is certain, employers are known).                                   | E3 and E7; the owner's case asserts `/near[- ]miss/`; the live report shows the not-known share.                                                                       |
| The new cases' recorded estimates are refused.                                                     | Known and stated (D18); S4 is the evidence; no assertion depends on an estimate.                                                                                       |
| The live scan finds no Match.                                                                      | Role E, then stop (D25). Expected otherwise: the v16 estimate matched 8% of a Series C stage sample, and 533 companies raised a Series C in the past year.             |
| The live scan spends most of its cap on round history and stops early.                             | M0's accepted side effect; the cap holds by construction; B6 reports pages reached and the split (M2's follow-up F2).                                                  |
| The recording is taken on a commit that later disappears.                                          | D28.                                                                                                                                                                   |
| The live spec runs in CI and calls a provider.                                                     | Unchanged guards: `testIgnore`, a dedicated config, the skip when the workers are down, blank web keys. The `--list` checks prove it.                                  |
| M2's or M3's code differs from its plan (an evidence key, the note's key).                         | Step 0 confirms both on M3's tip; a wrong key fails the spec's query or its type check, not silently.                                                                  |
| Part B spends more than expected.                                                                  | Every step has a hard cap (US$20 and 120 credits a recorder run, 100 credits a scan, 15 a turn's estimate) and the stop rules bound the retries.                       |
| Hosted release needs a maintenance cutover (floors move).                                          | True of every slice in this stack; stated in `docs/SUPABASE_IMPLEMENTATION.md`. This ticket deploys nothing.                                                           |

Rollback: not applied to any hosted database, revert the pull request. Applied: the runbook entry
of 10.6, a forward migration that retires v18 and activates a new version with v17's template and
schema, with the head, floors, bridge target and pgTAP pins moved again and the fixture
re-recorded or restored from the v16 recording in git history without the seven M4 cases. Saved
checklist versions keep their definitions and stay evaluated in code. Never edit an applied
migration.

## 15. Commit plan

Messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`. No AI attribution in a commit or the pull
request. Stage explicit paths.

1. `feat(sourcing): activate chat prompt v18 teaching a funding round in a stated time`

   Body: prompt v18 retires v17 and keeps its output schema byte for byte. The template teaches
   raisedWithinMonths: a named stage, any equity round or an IPO within a stated number of months,
   every other bar at no condition, the current employer for "works at", and null everywhere
   else. "Recently funded" with no number is one bundled question and is no longer an example of
   find_companies; the reply says round dates can lag, that three months outside the window is a
   near miss and that an employer with no round on record is not known. The head, the three
   floors and the staging bridge's target move to 20261005030000. The schema-drift test proves
   the schema is v17's and confines the template change to four paragraphs.
   Files: the migration; the drift test; `schema-compatibility.ts` and its test; the provisioning
   script and test; `deploy-staging.yml` and its test; pgTAP `01`, `02`, `63`, `140`, `150` to
   `154`, `177`; `docs/SUPABASE_IMPLEMENTATION.md`.
   Footer: `Refs: PRO-319`

2. `feat(sourcing): keep captured answers in a named-case recorder run`

   Body: a --cases run on the prompt row's own model is a rehearsal of the recording, so its
   scratch file now keeps what the model answered; a run on another model or effort still writes
   measurement only.
   Files: `scripts/local/sourcing-chat-eval-record.ts`, its test.
   Footer: `Refs: PRO-319`

3. `test(sourcing): add the funding-milestone live check through the real worker`

   Files: `apps/web/e2e/sourcing-attributes.live.spec.ts`.
   Footer: `Refs: PRO-319`

4. `docs(sourcing): record prompt v18 and the funding-milestone drafting`

   Files: `AGENTS.md`, `README.md`, `docs/PRD.md`, `docs/OPERATIONS_RUNBOOKS.md`,
   `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`, `docs/plans/company-funding-milestones/`.
   Footer: `Refs: PRO-319`

5. R0: `test(sourcing): add the funding-milestone corpus cases ahead of their recording`

   Body: appends seven cases (the owner's sentence, four timeframe sentences, a stage with no
   timeframe and a recency question) with hand-authored answers listed in awaitingFirstRecording,
   so the tree is green before the live recording that replaces them. Each assertion holds for any
   valid behaviour, so it passes on the provisional answer and on the recording alike.
   Files: the fixture, `sourcing-chat-evaluation.test.ts`.
   Footer: `Refs: PRO-319`

Part B (the orchestrator):

6. C1: `test(sourcing): record the evaluation corpus live on prompt v18`

   Files: the fixture; `sourcing-chat-evaluation.test.ts`;
   `scripts/local/sourcing-chat-eval-capture.test.ts` if its pin moved.
   Footer: `Refs: PRO-319`

7. C2: `docs(sourcing): record the measured results of the v18 live checks`

   Files: `AGENTS.md`, `README.md`, `docs/OPERATIONS_RUNBOOKS.md`,
   `docs/plans/company-funding-milestones/plan.md` and this file's progress log.
   Footer: `Refs: PRO-319`

A live-spec fix found in B3 is its own `test(sourcing): …` commit before B4. A template revision
is its own `fix(sourcing): …` commit touching the v18 migration, this plan's section 5 and the
drift test, before B4.

## 16. Departures from the ticket and from the M1 to M3 plans

1. Four template paragraphs change, not three (D4).
2. `recently_funded`'s `expect` already accepts a checklist; the assertion changes instead.
3. The new cases do not fit the recorder's 120-credit cap. The cap is kept and the consequence
   stated (D18); raising it is the owner's call.
4. Seven new cases, not six (D14).
5. The recorder gains captured answers for a named-case run (D19): a small source change in a
   ticket described as prompt, corpus and docs.
6. "Re-activating v17" is not possible; the rollback is a new version with v17's content (D26).
7. Part B runs the live check before the full recording (D20), and runs only the new Role (D22).
8. `docs/DATABASE_ARCHITECTURE.md` gets no edit (D27).
9. The live spec asserts the window on Matches only, because M2's E2 allows a Near-miss whose
   round is inside the window.
10. M1's plan says the fixture's `promptVersion` 16 "stays"; it moves to 18 in C1, as M1's D16
    anticipates.

## 17. Files touched

| File                                                                                                                                                   | Change                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| `supabase/migrations/20261005030000_sourcing_chat_prompt_v18.sql`                                                                                      | new                                  |
| `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`                                                                                           | repoint; v17-to-v18 tests            |
| `packages/database/src/schema-compatibility.ts`, `…/test/schema-compatibility.test.ts`                                                                 | pins                                 |
| `scripts/database/provision-hosted-database.ts`, `…/provision-hosted-database.test.ts`                                                                 | inventory entry, bridge target       |
| `.github/workflows/deploy-staging.yml`, `scripts/infrastructure/staging-deployment-workflow.test.ts`                                                   | bridge target                        |
| `supabase/tests/01_…`, `02_…`, `63_…`, `140_…`, `150_…` to `154_…`, `177_…`                                                                            | pins                                 |
| `scripts/local/sourcing-chat-eval-record.ts`, `…-record.test.ts`                                                                                       | captured answers (7.4)               |
| `scripts/local/sourcing-chat-eval-capture.test.ts`                                                                                                     | C1, only if its pin moved            |
| `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`                                                                                    | seven cases (R0), the recording (C1) |
| `packages/integrations/test/sourcing-chat-evaluation.test.ts`                                                                                          | id list, type, assertions (R0, C1)   |
| `apps/web/e2e/sourcing-attributes.live.spec.ts`                                                                                                        | Roles D and E, readers               |
| `AGENTS.md`, `README.md`, `docs/PRD.md`, `docs/OPERATIONS_RUNBOOKS.md`, `docs/SUPABASE_IMPLEMENTATION.md`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md` | section 10                           |
| `docs/plans/company-funding-milestones/plan.md`, `…/pro-319-m4-prompt-corpus-docs.md`                                                                  | section 10.7                         |

Not touched: `packages/contracts`, `packages/application`, `packages/domain`,
`packages/integrations/src`, `apps/workflows`, `apps/web/src`, `apps/web/messages/en.json`, the
Playwright configs, the canary scripts, `sourcing-chat-eval-core.ts` (the cap).

## 18. Handoff

The implementer reports: the pull request link and base; M3's tip SHA at cut time; the five
commit SHAs and R0's; the v18 template's length and SHA-256 from section 5's one-liner; the
schema `diff` output; the sweep's output; every section 11 command it ran with its result; any
place the template, an assertion or a key name departs from sections 5, 7 and 8, with the reason.

The orchestrator then runs part B, commits C1 and C2, and reports in the terminal: the smoke and
recording compare tables, the gate lists, the live report's figures, and spend against section
9's table.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Next step                      |
| ---------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| 2026-10-03 | `5e73c7bda` | Plan written from a read-only review. The seven template edits were applied to v16's template in a scratch copy outside the repository (each anchor found once; 20 paragraphs; indices 6, 12, 14 and 17 changed; hash recorded). The seven provisional specs parsed and compiled against `main`'s schema with the new key removed. No provider call was made.                                                                                                                                                                                                                                                                                                            | Part A                         |
| 2026-10-04 | `85a5bd7c9` | Part B run by the orchestrator. B2: 7 of 7 (US$0.58, 40.3 credits). B3: Role D passed gates L1 to L6 (6 matches, all Series C inside the window; 600 of 933; 100 credits); Role E also ran, unintentionally, because `--grep "Role D"` matched its title (fixed in `85a5bd7c9`). B4: the recording stopped at turn 33 on a provider failure and wrote no fixture (US$3.53, 111.8 credits; 32 of 33 reached cases passed); `sf_startup_answered_with_estimate` re-run alone saved a checklist with no estimate. C1 is not made: the fixture stays on v16 with `awaitingFirstRecording`. The account held about 70 credits afterwards, less than a second recording needs. | Owner tops up; then B4, B5, C1 |
| 2026-10-04 | `badba4eda` | The corpus recording this plan left owed was made on prompt v19 under PRO-322.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | None                           |
