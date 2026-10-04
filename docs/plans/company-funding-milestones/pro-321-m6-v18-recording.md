# PRO-321 (M6): record the Sourcing chat evaluation corpus on prompt v18 with a 200-credit recorder cap

| Field                    | Value                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Ticket                   | [PRO-321](https://linear.app/provena-os/issue/PRO-321), M6 of [the funding-milestones plan](plan.md)          |
| Branch                   | `feat/pro-321-m6-v18-recording`, cut from `main` after PRO-320 (M5) merges                                    |
| Worktree                 | `/Users/shivamsuri/provena_src/provena-os/.claude/worktrees/pro-321-m6`                                       |
| Verified repository base | `4831ca2169fd478f3d8a5aea4a24f58a9ca1df8a` (`main`, 2026-10-04), read-only                                    |
| Part A                   | Provider-free: the cap, the recorder's failure handling, their tests and docs. A Sonnet implementer.          |
| Part B                   | Paid: the recording, `compare`, the gates, C1 and C2. The orchestrator.                                       |
| Owner authorisation      | The recording, inside a 200-credit Crustdata cap and the existing US$20 cap, on an account topped up to 1,074 |
| Stop rules               | At most two full recordings and two single-case rechecks. No prompt revision.                                 |
| Lands in the repository  | `docs/plans/company-funding-milestones/pro-321-m6-v18-recording.md` (commit A3)                               |

## 1. Outcome

The evaluation fixture is a live recording of all 51 live cases on prompt v18, the test no longer
carries `awaitingFirstRecording`, and every doc that says the recording is owed states the measured
result instead. The recorder's per-run Crustdata cap is 200 credits.

### Gates (the owner's, unchanged)

| Gate | Rule                                                                                                                                |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| G1   | The recorder exits 0 and writes the fixture; `recording.promptVersion` is 18.                                                       |
| G2   | At least 43 of the 44 carried-over live cases pass their `expect`.                                                                  |
| G3   | `sdr_nyc_raised_series_c_past_year` and `recently_funded_followup_asks_how_recent` pass; at least four of the other five new do.    |
| G4   | The evaluation test, the capture test and `pnpm check` are green.                                                                   |
| G5   | The fixture diff is reviewed for personal data and for a funding-milestone case whose rounds hold `find_companies` or `web_search`. |

G2 and G3 are read from the recording's own run file, against the `expect` each turn stored
(section 5, B3). G4 is a different measure: the evaluation test never asserts `expect`
(`sourcing-chat-evaluation.test.ts:58-61`), it asserts each case's own semantic invariants.

## 2. Current state (verified at `4831ca216`)

### 2.1 How the two caps are enforced: refusal for Crustdata, abort for USD

| Cap                   | Where                                                                                                                              | What happens at the cap                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crustdata, 120        | `evalRunCrustCreditsCap` (`scripts/local/sourcing-chat-eval-core.ts:154`); one ledger per run (`sourcing-chat-eval-record.ts:637`) | **Refusal, never an abort.** Each paid call reserves its worst case first (`createSourcingCanaryCreditLedger`, `sourcing-canary-core.ts:511-530`). A call the ledger cannot cover is not sent. The turn and the run go on.                                                                                                                                                                                                          |
| USD, 20 (`gpt-6-sol`) | `evalRunUsdCaps` (`core.ts:156-161`), `createEvalRunBudget` (`:198-212`)                                                           | **Abort before a turn.** Before each case, `spent + 0.52 <= cap` must hold (`record.ts:719-726`; 0.52 is one turn's worst case, `core.ts:166-181`, pinned in `core.test.ts:181`). Otherwise the run writes its scratch file as `aborted`, writes no fixture and exits 1. A turn with no reported usage is charged the worst case (`core.ts:207-209`). A model with no dated price is refused before any call (`record.ts:619-627`). |

The ledger's reservations, per call:

- An `estimate_checklist` sample reserves 3 credits and a `preview_people` sample 0.3
  (`sourcing-turn-harness.ts:176-187`); `find_companies` reserves 0.75 (`:216-224`). These three are
  never settled back, so each costs its full reservation in the ledger.
- A company-snapshot batch reserves 0.03 a company and a history batch 2 a company, and the unused
  part is returned once the provider reports the cost (`sourcing-local-company-facts.ts:235-272`).
- `resolve` and `explore_values` are free and are not gated.

What the model and the fixture see when the ledger refuses:

- The gated port answers `{ dispatched: false, errorCode: "provider_rate_limited", outcome: "failed" }`
  with no provider call (`sourcing-turn-harness.ts:180-187`, `:216-224`); a refused company batch
  answers with no results (`sourcing-local-company-facts.ts:238-241`, `:258-261`).
- The application turns that into the tool result `{ "status": "unavailable" }`
  (`packages/application/src/sourcing-chat-estimate.ts:205-212`,
  `sourcing-chat-tools.ts:1227-1232` for the estimate, `:1354-1356` for `find_companies`). The
  estimate's one slot for the turn is already spent (`:1208`).
- The turn completes. The recorded case holds an `estimate_checklist` round with its call and an
  empty `results` array (`sourcing-chat-eval-capture.ts:344-373`), a reply that says the pool size
  could not be checked, and zero credits. The v16 fixture's last case is the example:
  `under_25_and_male` has rounds `[estimate_checklist: 1 call, 0 results]` and the reply "The sample
  check was unavailable, so I can't give a pool size or pass rate."
- `toolsUsed` is read from the recorded rounds as well as the dispatch counters
  (`record.ts:451-458`), so a refused estimate still counts as `estimate_checklist` used for
  `expect.tools`.

Two statements in the repository are wrong about this and Part A corrects them: the preview line
"A run stops before a turn that could pass either" (`record.ts:803-809`) and the docs' "aborts
before a turn that could pass its 120-credit or per-model USD cap" (`AGENTS.md:2007`,
`docs/LOCAL_DEVELOPMENT_AND_TESTING.md:181`, `docs/OPERATIONS_RUNBOOKS.md:1052`). No code path
stops a run on the Crustdata cap.

### 2.2 What stops a recording, and whether it can resume

- A recording (no `--out`) aborts on the first turn that did not complete
  (`record.ts:747-753`) or whose output cannot be read back (`:754-760`). It writes the fixture only
  after every live case completed (`:763-778`).
- The scratch file is rewritten after every case with status `aborted` until the end (`:742`), and
  for a recording it keeps each captured answer and its rounds (`:687-716`).
- **There is no resume.** A second run starts at the first case with a new ledger (`:637`) and a
  new, empty company-facts cache (`:640-642`). A failed run costs the whole run again.
- A stored result carries `errorCategory` only (`core.ts:240-254`). The category comes from
  `safeErrorCategory` (`sourcing-turn-harness.ts:306-314`): `provider_failure` is everything that is
  not credits, rate limit, timeout, refusal, invalid output or configuration. It covers
  `provider_unavailable` (an OpenAI 5xx or connection error, or a response truncated at
  `max_output_tokens`, `openai-sourcing-chat.ts:759-764`), `provider_unknown_failure` (a thrown
  adapter error, `sourcing-chat-turn.ts:1222-1229`) and the authentication codes. The closed code
  itself is on the turn's execution (`TurnExecution extends SourcingCanaryFailureDetail`,
  `sourcing-turn-harness.ts:315`) and is dropped before the scratch file is written.
- The production worker retries a retryable failure twice under fresh claims
  (`apps/workflows/src/inngest/respond-sourcing-chat.ts:77`). The recorder retries nothing.

### 2.3 How a `--cases` / `--out` run differs

| Property         | Full recording (no `--out`)                     | `--out` run (with or without `--cases`)                                                             |
| ---------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Cases            | Every `live` case, in fixture order             | The named live cases in fixture order (`record.ts:657-660`); an unknown id is refused before a call |
| Fixture          | Written at the end                              | Never written (`:766-778`)                                                                          |
| A failed turn    | Aborts the run                                  | Recorded as `failed`; the run continues (`:744-753`)                                                |
| Captured answers | Kept in the scratch file                        | Kept only for a `--cases` run on the prompt row's own model and effort (`:687-691`)                 |
| Ledger and cache | One of each for the run                         | Its own fresh ledger and cache                                                                      |
| Commit and tree  | Exact commit, no tracked change (`:596-611`)    | The same check                                                                                      |
| Output path      | `.provena-local-sourcing-eval/record-<ts>.json` | The `--out` path, which must be under `.provena-local-sourcing-eval/` (`:237-246`)                  |

`--model`, `--effort` and `--cases` are refused without `--out` (`:248-256`). The tree check is
`git diff --quiet <commit> -- . ':(exclude)supabase/config.toml'`
(`sourcing-canary-system.ts:381-392`): untracked files are allowed, a modified tracked file is not.
So after a completed recording has rewritten the fixture, no further recorder run starts until the
fixture change is committed or set aside (section 5, B5).

### 2.4 What a live run needs

- **The local database, and nothing else of the local stack.** `readActivePrompt`
  (`record.ts:834-876`) connects to the fixed local owner URL
  (`scripts/database/local-database-connection.ts:1-32`, port 54322) and requires exactly one active
  `sourcing_chat_turn` prompt. It checks no version. The workflows app, Inngest and the web app are
  not used: a turn runs against an in-memory turn port (`sourcing-turn-harness.ts:246-291`).
- **The OpenAI key, from a file.** `readLocalAiCanaryCredential`
  (`scripts/local/ai-account-canary-system.ts:252-283`) reads
  `<worktree>/apps/workflows/.env.local` (`scripts/local/ai-config.ts:24-29`). The file must be a
  regular file with one link, mode exactly `0600`, at most 64 KiB and owned by the user (`:241-250`),
  and must hold exactly one `OPENAI_API_KEY=sk-...` line (`:270-277`). Never an environment variable.
- **The Crustdata key, from the process environment only.** `loadCrustProbeConfig` reads
  `process.env.CRUSTDATA_API_KEY` (`packages/config/src/crust-probe.ts:5-12`, `record.ts:890-899`).
  The env file is only where the orchestrator takes the value from to export it for one command.
- **Node 24.19.0.** The default shell's Node is 20, which pnpm 11 refuses.
- `preview` needs none of these (`record.ts:938-943`). Run on `main` on 2026-10-04 it printed 51
  live cases, 5 kept, and "Caps: 120 Crust credits; gpt-6-astra 90 USD, gpt-6-luna 2 USD, gpt-6-sol
  20 USD."

### 2.5 The fixture and its test today

- `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`: 56 cases, 51 `live`, 5
  `adversarial_hand_authored`. `recording` is the v16 run: `promptVersion` 16, `gpt-6-sol`,
  `medium`, commit `f9c6f2747c4b...`, 44 `cases` entries. The seven M4 cases (indices 49 to 55) hold
  hand-authored answers and no rounds.
- `packages/integrations/test/sourcing-chat-evaluation.test.ts`: `awaitingFirstRecording`
  (`:1515-1525`), `toBe(16)` (`:1531`), the filter that uses the list (`:1539-1546`), the id list
  (`:1595-1654`), the generic replay test (`:1810-1866`), the S4 assertion for
  `sf_startup_answered_with_estimate` (`:2895-2930`, which does not look at an estimate), the M4
  assertions (`:2204-2320`, `:2546`).
- `scripts/local/sourcing-chat-eval-capture.test.ts:945-956` pins the lookup tools the
  round-trippable live cases used, `["explore_values", "resolve"]`, with a comment about the v16
  recording.
- The v18 template in the migration hashes to
  `ca451a97d4fdbf28c6e268bb405b5208c180f3e3fb55b2ff0d73afe140677a15` (33,027 characters),
  recomputed on 2026-10-04 from `supabase/migrations/20261005030000_sourcing_chat_prompt_v18.sql`.

### 2.6 Every place the 120 figure is pinned

| Place                                                 | Text                                                                           | Changed by |
| ----------------------------------------------------- | ------------------------------------------------------------------------------ | ---------- |
| `scripts/local/sourcing-chat-eval-core.ts:148-154`    | The constant and its comment ("The Crust cap is 120 since PRO-314")            | A1         |
| `scripts/local/sourcing-chat-eval-core.test.ts:188`   | `assert.equal(evalRunCrustCreditsCap, 120)`                                    | A1         |
| `scripts/local/sourcing-chat-eval-record.test.ts:866` | `assert.match(text, /120 Crust credits/u)`                                     | A1         |
| `AGENTS.md:2007`                                      | "its 120-credit or per-model USD cap"                                          | A1         |
| `AGENTS.md:2924`                                      | "its per-run Crustdata cap is 120 credits." (the T7 paragraph)                 | A1         |
| `docs/LOCAL_DEVELOPMENT_AND_TESTING.md:181`           | "its 120-credit or per-model USD cap"                                          | A1         |
| `docs/OPERATIONS_RUNBOOKS.md:1049`                    | "caps (120 Crust credits for a run; ..."                                       | A1         |
| `docs/OPERATIONS_RUNBOOKS.md:1064`                    | "A full recording spends close to the whole 120-credit cap."                   | A1, C2     |
| `docs/plans/company-funding-milestones/plan.md:96`    | "Paid live runs stay inside the recorder's 120-credit cap and one scan's cap." | A1         |
| `docs/plans/company-funding-milestones/plan.md:352`   | The follow-up "The recorder's 120-credit cap no longer covers the corpus..."   | A1         |
| `docs/plans/company-funding-milestones/plan.md:356`   | The follow-up "The v18 recording is owed ... (about 120 credits ...)"          | C2         |

Not changed, because they are history: the PRO-315 to PRO-319 slice plans,
`docs/plans/people-company-attributes/plan.md:70` ("went from 40 to 120") and the PRO-314 slice
plan. `README.md` states no recorder cap. The record script reads the constant
(`record.ts:637`, `:672`, `:803`), so no other code changes. The canary's own 185-credit cap is a
different constant and is not touched.

### 2.7 What happened on 2026-10-04

From `plan.md:334-337` and the PRO-319 plan's last progress-log row:

- The seven new cases, run alone on v18 at `eb1025cd0`: 7 of 7, each drafting case with its
  estimate, US$0.58 and 40.3 credits.
- The full recording at `85a5bd7c9`: stopped at turn 33 of 51, `sf_startup_answered_with_estimate`,
  as `provider_failure`, after `resolve`, `explore_values` and `find_companies`. No fixture.
  US$3.53 and 111.8 credits. 32 of the 33 carried-over cases reached passed.
- That case re-run alone: a valid checklist, `resolve` and `explore_values`, no
  `estimate_checklist`.
- The run files were in the PRO-319 worktree, which is removed. Neither stored an error code.

For comparison, the v16 recording spent 73.8 credits over its first 32 turns and 85.8 over 33
(summed from the fixture's estimate rounds), and 118.56 in all.

## 3. `sf_startup_answered_with_estimate`: analysis

### 3.1 What the case sends

A first turn (`currentSpec` null) for Role "Software Engineer" at "Warp", one earlier turn (the
recruiter's request for SF software engineers who worked at Robinhood, Palantir or other
high-growth startups, answered "A few quick questions before I set this up.") and the new message
"San Francisco city is fine, measure growth as of today, and let's say no more than 4 years in a
role." `expect` is `{ "kind": "checklist", "tools": ["estimate_checklist"] }`. It is the only case
in the corpus whose `expect` requires the estimate.

### 3.2 What can be ruled out

- **Not a refused or unoffered estimate.** The recorder always passes a company-facts bundle
  (`record.ts:387-403`), so the tool is offered. It sends `baseVersionEstimated: false` and
  `currentSpec` null (`:287-289`), so the executor's "unchanged base" refusal
  (`sourcing-chat-tools.ts:1189-1196`) cannot fire. A refused call would still appear in
  `toolsUsed` (2.1), and the solo run's ledger was fresh. The model made no estimate call.
- **Not an answered bundle in the product's sense.** The recorder sends every earlier turn with
  `answers: null, questions: null` and the claim's own `answers: null` (`:286`, `:300-304`). The
  answers arrive as free text.
- **Not an edited instruction.** E1 to E7 change paragraphs 6, 12, 14 and 17 of the template. The
  estimate paragraph (11), the title-family paragraph (3, "then confirm your reading against
  estimate_checklist's sample") and paragraph 16 are byte-identical to v16. The template says
  nothing about how many tool calls a turn has.

### 3.3 The best explanation: the lookups use up the turn's tool budget

A turn has eight tool calls (`sourcingChatToolMaximumCallsPerTurn`,
`packages/contracts/src/sourcing-chat-tools.ts:96`; enforced at
`sourcing-chat-tools.ts:1536-1545`) and four tool rounds. Once either is spent, or fewer than 45
seconds of the 120-second deadline remain, the adapter sends the next request with
`tool_choice: "none"` (`openai-sourcing-chat.ts:187-189`, `:691-694`, `:839-841`). The estimate is
by instruction the last call, so it is the one that is lost.

Evidence:

- **v14, the saved run file in the main checkout**
  (`.provena-local-sourcing-eval/record-2026-09-29T03-15-34-392Z.json`). This case made eight
  lookup calls (`resolve` for company, location and title; two `explore_values`; `resolve`
  "Palantir Technologies"; two more `explore_values`), no estimate, in 54.7 seconds, and replied "I
  could not validate the pool size or sample pass rate here." It was the one miss of that run
  (`docs/plans/smart-sourcing-search.md:1163`), and T7's G2 named it the one miss tolerated without
  investigation (`pro-314-t7-prompt-corpus-docs.md:688`).
- **v16, the committed fixture.** 31 live cases saved a spec and 27 called the estimate. The four
  that did not had all spent the budget: `easy` and `top_fintechs` (7 calls over 4 tool rounds),
  `sf_startup_tenure_questions` (8 calls) and `growth_window_assumed_not_asked` (9 calls). No case
  with budget left skipped it. This case used 6 calls in 2 rounds and estimated; it was also the
  slowest turn of the recording (73.0 seconds).
- **The request is the most lookup-heavy in the corpus**: two named companies, one of which
  resolves to three exact-name matches, a city, a title family and its excluded titles.
- **v18, the stopped recording** used a third tool for this case, `find_companies`, which spends
  one more call and usually one more round.

What v18 may change is indirect. E2 and E3 lengthen the definitions paragraph this request's
"high-growth startups" reads, E4 leaves "high-growth startups" as the first `find_companies`
example, and every round carries about 1,000 more input tokens. Any of these can cost one more
lookup call or round. Nothing in v18 tells the model to skip the estimate.

What is not known: whether the solo v18 run hit the cap (its run file is gone), and what the
`provider_failure` in the stopped recording was (2.2). The recording answers the first; A2 makes
the second readable next time.

### 3.4 The gate for this case (decision D9)

Read the case from the recording's run file with the one-liner in B4. It prints the turn's total
tool calls, its tool rounds, its duration and whether an estimate was called.

| Outcome in the recording                                                                                                | Reading                                                             | What the orchestrator does                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S0: `passed` (a checklist, with an estimate call)                                                                       | It estimates on v18.                                                | Nothing. C2 says it estimated in the recording and skipped once alone on 2026-10-04.                                                                                                                                                             |
| S1: a checklist, no estimate call, and `forcedFinal` is true (8 or more calls, or 4 tool rounds, or 90 seconds or more) | The tool budget, as on v14. Not a prompt finding.                   | No recheck. `expect` stays as it is. The case is the one miss G2 tolerates. C2 lists it as a known miss with the measured call count, and the follow-up in 6.5 is kept.                                                                          |
| S2: a checklist, no estimate call, and `forcedFinal` is false                                                           | The model had budget and did not estimate.                          | Spend one single-case recheck (B5). If the recheck estimates: variance, the case is G2's tolerated miss. If it again skips with budget left: a v18 finding, still G2's tolerated miss; C2 and the terminal report say "2 of 2 with budget left". |
| S3: the turn fails (after its one automatic retry)                                                                      | A provider failure or a refused answer; the recording stopped here. | Failure F2 in section 5.                                                                                                                                                                                                                         |
| S4: not a checklist (a question bundle)                                                                                 | A kind miss on a request that answers every question it was asked.  | Treat as any other carried-over miss (F4). It is not the tolerated known miss.                                                                                                                                                                   |

In S1 and S2 the case uses G2's single tolerated miss, so any second carried-over miss fails G2.
`expect` is not edited in this ticket under any outcome. The evidence bar for editing it later is
in D9.

## 4. Part A (provider-free, the implementer)

No provider call, no key, no `pnpm local:setup`, no database command. Part A does not touch the
fixture, the evaluation test or any case's `expect`. Three commits; `pnpm check` green after each.

### A1. The cap, and a true statement of how it is enforced

1. `scripts/local/sourcing-chat-eval-core.ts:148-154`. Replace the comment and the constant:

   ```ts
   /** The caps a recording or comparison run is approved under: one Crust credit
    * ledger for the run, and a USD cap per model sized from the dated prices at
    * the adapter's own per-turn maxima. They are enforced differently. The ledger
    * refuses a paid tool call it cannot cover and the turn goes on without it, so
    * running out of credits never stops a run; the USD cap stops the run before a
    * turn that could pass it. The Crust cap is 200 since PRO-321 (2026-10-04):
    * the fixture holds 51 live cases, and a recording on prompt v18 had spent
    * 111.8 credits by its thirty-third turn. It was 120 from PRO-314 and 40
    * before that. */
   export const evalRunCrustCreditsCap = 200;
   ```

2. `scripts/local/sourcing-chat-eval-core.test.ts:188`: `assert.equal(evalRunCrustCreditsCap, 200);`.
3. `scripts/local/sourcing-chat-eval-record.ts`:
   - Header comment (`:82-84`): replace "Both modes hold a Crust credit ledger and a USD tally and
     stop before a turn that could pass the cap; a recording writes the fixture only when every
     live case completed." with "Both modes hold a Crust credit ledger and a USD tally. A paid tool
     call the ledger cannot cover is refused and its turn goes on without it; the run stops before
     a turn that could pass the USD cap; a recording writes the fixture only when every live case
     completed."
   - `previewLines` (`:803-809`): the sentence after the caps becomes "A paid tool call the Crust
     ledger cannot cover is refused and its turn goes on without it; a run stops before a turn that
     could pass the USD cap, and a recording writes the fixture only when every case completed."
4. `scripts/local/sourcing-chat-eval-record.test.ts:866`: `/200 Crust credits/u`, and add
   `assert.match(text, /refused and its turn goes on without it/u);`.
5. New `scripts/local/sourcing-turn-harness.test.ts` (picked up by `tsx --test scripts/**/*.test.ts`).
   It pins the refusal the docs now state. Three cases:

   ```ts
   import assert from "node:assert/strict";
   import { describe, it } from "node:test";

   import type {
     SourcingFindCompaniesPort,
     SourcingPeoplePreviewPort,
   } from "@provena/application";
   import { sourcingChatEstimateSampleSize } from "@provena/contracts";

   import { createSourcingCanaryCreditLedger } from "./sourcing-canary-core.js";
   import {
     creditGatedFindCompanies,
     creditGatedPreview,
     newInstrumentation,
   } from "./sourcing-turn-harness.js";

   type PreviewArguments = Parameters<
     SourcingPeoplePreviewPort["previewPeople"]
   >;
   type FindArguments = Parameters<SourcingFindCompaniesPort["findCompanies"]>;

   describe("the recorder's Crust credit ledger", () => {
     it("refuses an estimate sample it cannot cover, without calling the provider", async () => {
       let dispatched = 0;
       const inner: SourcingPeoplePreviewPort = {
         previewPeople: async () => {
           dispatched += 1;
           throw new Error("unreachable");
         },
         provider: "crust",
       };
       const ledger = createSourcingCanaryCreditLedger(2.99);
       const instrumentation = newInstrumentation();
       const outcome = await creditGatedPreview(
         inner,
         ledger,
         instrumentation,
         () => undefined,
       ).previewPeople(
         { limit: sourcingChatEstimateSampleSize } as PreviewArguments[0],
         {} as PreviewArguments[1],
       );
       assert.deepEqual(outcome, {
         creditsUsedMilli: null,
         dispatched: false,
         errorCode: "provider_rate_limited",
         outcome: "failed",
       });
       assert.equal(dispatched, 0);
       assert.equal(ledger.remainingCredits(), 2.99);
       assert.deepEqual(instrumentation.toolCounts, {});
     });
     // "refuses a company search it cannot cover": the same shape through
     // creditGatedFindCompanies with a 0.74-credit ledger.
     // "reserves three credits for a covered estimate sample and dispatches it":
     // a 3-credit ledger, an inner port that returns a failed, dispatched outcome;
     // the inner port was called once, the ledger holds 0, and toolCounts is
     // { estimate_checklist: 1 }.
   });
   ```

   Write the two commented cases out in full. If a cast does not type-check as written, keep the
   test's behaviour and adjust the cast; do not change `sourcing-turn-harness.ts`.

6. Docs, by anchor text (section 6.1).

Narrow tests:
`pnpm exec tsx --test scripts/local/sourcing-chat-eval-core.test.ts scripts/local/sourcing-chat-eval-record.test.ts scripts/local/sourcing-turn-harness.test.ts`.

### A2. Retry a provider failure once in a recording, and keep the closed error code

Why: one provider failure at turn 33 cost the whole 2026-10-04 run (US$3.53, 111.8 credits), the
stop rules allow two recordings, and the stored result could not say what failed (2.2). The
production worker retries the same failures (2.2).

1. `scripts/local/sourcing-chat-eval-core.ts`, `EvalRunCaseResult` (`:240-254`): add

   ```ts
   /** The turn's closed failure code (`provider_unavailable`,
    * `sourcing_chat_output_invalid`, ...); null when it completed. Absent from
    * run files written before PRO-321. */
   readonly errorCode?: string | null;
   ```

2. `scripts/local/sourcing-chat-eval-record.ts`:
   - `recordOneCase` (`:464-478`): add `errorCode: execution.errorCode,` to `result`. The value is
     already sanitised to a closed code (`sourcing-canary-core.ts:654-687`).
   - Above `recordLive`:

     ```ts
     /** Provider-side failures a fresh attempt can clear; the production worker
      * retries the same ones under a fresh claim. An answer the application
      * refused, a provider refusal, exhausted credits and missing configuration
      * are findings or setup faults and are never retried. */
     const retriedErrorCategories: ReadonlySet<string> = new Set([
       "provider_failure",
       "rate_limit",
       "timeout",
     ]);
     ```

   - `EvalRunReport` (`:505-523`): add `readonly retried: readonly EvalRunCaseResult[];`. In
     `recordLive` declare `const retried: EvalRunCaseResult[] = [];` beside `results` and return it
     from `reportOf`.
   - The loop (`:727-742`): build the options object once as `caseOptions`, then

     ```ts
     let entry = await recordOneCase(testCase, caseOptions);
     budget.recordTurn(
       evalTurnUsd(model, entry.result.usage, entry.result.usage.webSearches),
     );
     // A provider-side failure says nothing about the answer. A recording tries
     // the turn once more on the same ledger and cache; a comparison never does,
     // because a failed turn is the finding it measures.
     if (
       args.comparison === null &&
       entry.errorCategory !== null &&
       retriedErrorCategories.has(entry.errorCategory) &&
       budget.canStartAnotherTurn()
     ) {
       retried.push(entry.result);
       dependencies.log(
         `Retrying ${testCase.id} once after ${entry.errorCategory}.`,
       );
       entry = await recordOneCase(testCase, caseOptions);
       budget.recordTurn(
         evalTurnUsd(model, entry.result.usage, entry.result.usage.webSearches),
       );
     }
     results.push(entry.result);
     recorded.set(testCase.id, entry);
     writeScratch("aborted");
     ```

     The two abort checks that follow are unchanged, so a second failure stops the run as today.

   - `main` (`:969`): before the "Next: review the fixture diff" line, when
     `report.retried.length > 0`, log
     `Retried once after a provider failure: <ids joined by ", ">.`
   - Header comment: add "A recording tries a turn once more when it failed on the provider's side;
     a stopped run cannot be resumed."

3. `scripts/local/sourcing-chat-eval-record.test.ts`:
   - `providers`: widen `behaviour` to `"fail" | "ok" | "refuse"`; `"refuse"` returns
     `{ errorCode: "provider_refused", outcome: "failed", retryable: false }`. Widen `harness`'s
     parameter the same way.
   - New, in "recordLive: recording the fixture":
     - "retries a turn once after a provider failure and records the retry's answer": `behaviour`
       fails `asks_questions` on its first call only. The outcome is `completed`, one fixture write,
       `seen.messages` is `resolve_ramp, asks_questions, asks_questions`, the scratch file's
       `retried` maps to `[["asks_questions", "timeout", "provider_timeout"]]` (case id,
       `errorCategory`, `errorCode`) and every `results[].errorCategory` is null.
     - "never retries a refused answer": `"refuse"` for `asks_questions`. The outcome is `aborted`,
       the message matches `/failed as refusal/u`, `asks_questions` was sent once, `retried` is empty.
     - "does not retry when another turn could pass the USD cap": `usdCapOverride: 1.0`,
       `asks_questions` always fails. Aborted; `asks_questions` was sent once. (The first turn costs
       US$0.004 and a failed turn with no usage is charged 0.52, so 0.524 + 0.52 exceeds 1.0.)
   - Existing "writes nothing to the fixture when a case fails, and says which": add that
     `asks_questions` was sent twice and that the last scratch result's `errorCode` is
     `"provider_timeout"`.
   - Existing "keeps going past a failed turn: that failure is the finding": add
     `assert.equal(rig.seen.messages.length, 2);` (a comparison never retries).
   - The `RecordedCase` literal in "recordedFixtureFrom" needs no change (`errorCode` is optional).
4. Docs, by anchor text (section 6.2).

Narrow tests:
`pnpm exec tsx --test scripts/local/sourcing-chat-eval-record.test.ts scripts/local/sourcing-chat-eval-compare.test.ts scripts/local/sourcing-chat-eval-capture.test.ts`.

### A3. Land this plan

Copy this file to `docs/plans/company-funding-milestones/pro-321-m6-v18-recording.md`, add an M6
row to `plan.md`'s delivery table (section 6.4, the row only, status "In progress"), run Prettier
on the directory.

### Part A hand-off

Push, open a draft pull request on `main` from `.github/PULL_REQUEST_TEMPLATE.md` (Plan: this file;
Depends on: PRO-320 merged; "part B pending"), report the three SHAs and every command run with its
result. No AI attribution anywhere.

## 5. Part B (paid, the orchestrator)

All commands run in the worktree with Node 24 first on `PATH`:

```sh
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"; node --version   # v24.19.0
cd /Users/shivamsuri/provena_src/provena-os/.claude/worktrees/pro-321-m6
```

### Spend

| Step                                               | OpenAI expected   | OpenAI maximum                        | Crustdata expected | Crustdata maximum                                  |
| -------------------------------------------------- | ----------------- | ------------------------------------- | ------------------ | -------------------------------------------------- |
| B0 prepare, B1 preview and prompt check            | 0                 | 0                                     | 0                  | 0                                                  |
| B2 full recording, 51 turns                        | US$5.0 to 5.6     | US$20 (the cap; the run stops before) | 170 to 197         | 200 (the ledger)                                   |
| B3, B4, B6, B7, B8 (compare, gates, tests, review) | 0                 | 0                                     | 0                  | 0                                                  |
| **One pass**                                       | **about US$5.5**  | **US$20**                             | **about 185**      | **200**                                            |
| Each single-case recheck (at most two)             | + US$0.1 to 0.2   | + US$0.52 (one turn's worst case)     | + 3 to 12          | + 14 (12 for an estimate, 0.75, three 0.3 samples) |
| A second full recording (only after a failure)     | + US$5.0 to 5.6   | + US$20                               | + 170 to 197       | + 200                                              |
| **Ceiling under the stop rules**                   | **about US$11.5** | **about US$41**                       | **about 400**      | **428**                                            |

Where the expectations come from: v16 cost US$3.87 for 44 turns (US$0.088 a turn) and the stopped
v18 run US$3.53 for 33 (US$0.107 a turn). For credits: 111.8 at turn 33 on v18, up to 12 for that
turn's estimate, about 33 for the eleven remaining carried-over cases (29.8 measured on v16 plus the
estimate v16's ledger refused), and 25 to 40 for the seven new cases (40.3 on their own ledger; less
here because the attribute cases have already cached the shared pool's employers).

**The 200-credit cap may still bind for the last one to three cases.** That is not a gate failure:
those cases record a refused estimate (2.1), no assertion and no `expect` of theirs needs one, and
the seven-case run of 2026-10-04 is the evidence that they estimate. B3 counts them and C2 reports
them (D1, D18).

The account must hold at least 450 credits before B2 (the owner reported 1,074).

### B0. Prepare (free)

1. PRO-320 is merged, the branch was cut after it, and A1 to A3 are pushed with `CI` and `Database`
   green on the head.
2. If `main` has moved since the branch was cut, merge it now, before the recording, with a merge
   commit (`git fetch origin && git merge origin/main`), then `pnpm check`. Never after B2 (9.2).
3. One local stack at a time. Stop any other worktree's stack
   (`supabase stop --project-id provena-os-<hash>`); Docker must be running.

   ```sh
   git status --short            # prints nothing
   pnpm install --frozen-lockfile
   pnpm local:setup              # resets this worktree's disposable local database
   pnpm local:health
   ```

   Only the local database is needed. Do not start the workflows app, Inngest or the web app.

4. Keys, without printing them:

   ```sh
   MAIN_ENV=/Users/shivamsuri/provena_src/provena-os/apps/workflows/.env.local
   WT_ENV=apps/workflows/.env.local
   git check-ignore -q "$WT_ENV" && echo ignored
   sed -i '' -E '/^(OPENAI_API_KEY|CRUSTDATA_API_KEY)=/d' "$WT_ENV"
   grep -E '^(OPENAI_API_KEY|CRUSTDATA_API_KEY)=.' "$MAIN_ENV" >> "$WT_ENV"
   chmod 600 "$WT_ENV"
   grep -c -E '^OPENAI_API_KEY=sk-' "$WT_ENV"       # 1
   grep -c -E '^CRUSTDATA_API_KEY=.' "$WT_ENV"      # 1
   stat -f '%Lp %l' "$WT_ENV"                       # 600 1
   ```

   Every recorder command below is prefixed with
   `CRUSTDATA_API_KEY="$(sed -n 's/^CRUSTDATA_API_KEY=//p' apps/workflows/.env.local)"`, written
   `CRUST=...`.

5. The active prompt is v18 with the reviewed template:

   ```sh
   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -Atc "select version_number, model_default, reasoning_effort, encode(sha256(convert_to(prompt_template, 'UTF8')), 'hex') from app.ai_prompt_versions where capability = 'sourcing_chat_turn' and activated_at is not null and retired_at is null"
   # 18|gpt-6-sol|medium|ca451a97d4fdbf28c6e268bb405b5208c180f3e3fb55b2ff0d73afe140677a15
   ```

   One row, exactly that. Anything else: stop; nothing has been spent.

### B1. Preview (free)

`pnpm local:ai:sourcing-chat:record -- preview` lists 51 live cases and 5 kept, and "Caps: 200 Crust
credits; ... gpt-6-sol 20 USD".

### B2. Record (paid: about US$5.5 and 185 credits; at most US$20 and 200 credits)

```sh
git status --short                      # nothing
HEAD_SHA="$(git rev-parse HEAD)"; echo "$HEAD_SHA"
CRUST=... pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat "$HEAD_SHA"; echo "exit=$?"
```

About 20 to 25 minutes; run it with a 45-minute timeout or in the background and follow the
`Recording <id>...` lines. A `Retrying <id> once after ...` line is the A2 retry. On success it
prints "Recorded 51 cases on gpt-6-sol at medium effort. Results: <path>" and `exit=0`. Set

```sh
R="$PWD/.provena-local-sourcing-eval/record-<timestamp>.json"
FIXTURE="$PWD/packages/integrations/test/fixtures/sourcing-chat-evaluation.json"
```

Keep `$R`; it is ignored by git and is never committed.

### B3. Compare and read the gates (free)

```sh
# G1
node -e 'const r=require(process.argv[1]).recording;console.log(r.status,r.promptVersion,r.model,r.reasoningEffort,r.commit,r.templateHash,r.cases.length)' "$FIXTURE"
# recorded 18 gpt-6-sol medium <HEAD_SHA> ca451a97...7a15 51
git status --short                      # only the fixture is modified

pnpm local:ai:sourcing-chat:compare -- "$R"

# G2, G3, misses, spend
node -e '
const r=require(process.argv[1]);
const fresh=["sdr_nyc_raised_series_c_past_year","hit_series_a_last_year","series_c_company_raised_last_two_years","went_public_last_18_months","raised_last_six_months_any_round","series_b_startup_no_timeframe","recently_funded_followup_asks_how_recent"];
const must=["sdr_nyc_raised_series_c_past_year","recently_funded_followup_asks_how_recent"];
const all=r.results.map((x,i)=>({...x,...r.cases[i]}));
const carried=all.filter(x=>!fresh.includes(x.caseId));
const added=all.filter(x=>fresh.includes(x.caseId));
for(const x of all.filter(x=>!x.passed))console.log("MISS",x.caseId,"observed="+x.observedKind,"kindMet="+x.kindMet,"toolsMet="+x.toolsMet,"tools="+x.toolsUsed.join(","),"error="+(x.errorCategory??"none"),"code="+(x.errorCode??"none"));
const g2=carried.filter(x=>x.passed).length;
const g3a=must.every(id=>added.some(x=>x.caseId===id&&x.passed));
const g3b=added.filter(x=>!must.includes(x.caseId)&&x.passed).length;
console.log("status",r.status,"turns",all.length,"prompt",r.promptVersion,"template",r.templateHash.slice(0,12));
console.log("G2",g2+"/"+carried.length,carried.length===44&&g2>=43?"PASS":"FAIL");
console.log("G3","owner+recency",g3a,"others",g3b+"/5",g3a&&g3b>=4?"PASS":"FAIL");
console.log("credits",(all.reduce((s,x)=>s+x.crustCreditsMilli,0)/1000).toFixed(2),"usd",r.summary.totalUsd,"p50ms",r.summary.latencyP50Ms,"p95ms",r.summary.latencyP95Ms,"retried",(r.retried??[]).map(x=>x.caseId+":"+x.errorCode).join(",")||"none");
' "$R"

# Estimates that returned no result (not a gate; reported in C2)
node -e 'const r=require(process.argv[1]);let sum=0;for(const x of r.results){const cap=(r.captured??[]).find(c=>c.caseId===x.caseId);const empty=(cap?.rounds??[]).some(q=>q.tool==="estimate_checklist"&&q.results.length===0);if(empty)console.log("estimate with no result:",x.caseId,"credits before this turn:",(sum/1000).toFixed(2));sum+=x.crustCreditsMilli}console.log("total",(sum/1000).toFixed(2))' "$R"
```

An estimate with no result after about 196 credits is the ledger's refusal (fewer than 3 credits
left). One earlier in the run is the tool's own refusal, as `seniority_wording_mapped` had on v16,
and is not a ledger event.

The one-liners of B3, B4, B6 and B7 were run on 2026-10-04 against the saved v14 run file and the
committed fixture to check that they execute.

### B4. Settle `sf_startup_answered_with_estimate` (free unless S2)

```sh
node -e '
const r=require(process.argv[1]);const id="sf_startup_answered_with_estimate";
const res=r.results.find(x=>x.caseId===id);const cap=(r.captured??[]).find(x=>x.caseId===id);
const rounds=cap?cap.rounds:[];const calls=rounds.reduce((s,x)=>s+x.calls.length,0);
const exchanges=new Set(rounds.map(x=>x.exchange)).size;
const called=rounds.some(x=>x.tool==="estimate_checklist");
const answered=rounds.some(x=>x.tool==="estimate_checklist"&&x.results.length>0);
console.log(JSON.stringify({observed:res.observedKind,error:res.errorCategory,code:res.errorCode??null,tools:res.toolsUsed,calls,exchanges,durationMs:res.durationMs,estimateCalled:called,estimateAnswered:answered,forcedFinal:calls>=8||exchanges>=4||res.durationMs>=90000}));
' "$R"
```

Apply the table in 3.4. Record the printed line for C2.

### B5. A single-case recheck (paid; only where a failure step sends you here; at most two)

A recorder run needs a tree with no tracked change, and a completed recording has rewritten the
fixture. Set the recording aside by copying it; do not use `git stash`.

```sh
cp "$FIXTURE" .provena-local-sourcing-eval/fixture-recording-1.json
git checkout -- packages/integrations/test/fixtures/sourcing-chat-evaluation.json
git status --short                      # nothing
CRUST=... pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat "$(git rev-parse HEAD)" \
  --cases <id> --out .provena-local-sourcing-eval/recheck-1.json
pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/recheck-1.json
```

Read the captured answer in `recheck-1.json` (`captured[0].output`, `.rounds`) and, for
`sf_startup_answered_with_estimate`, run the B4 one-liner on it. To keep recording 1 afterwards:
`cp .provena-local-sourcing-eval/fixture-recording-1.json "$FIXTURE"`. HEAD has not moved, so the
fixture's `recording.commit` is still right.

### B6. C1: the test edits, then G4 (free)

`packages/integrations/test/sourcing-chat-evaluation.test.ts`:

1. Delete the comment and the `awaitingFirstRecording` array (`:1515-1525`).
2. `:1531`: `expect(fixture.recording.promptVersion).toBe(18);`.
3. `:1539-1546`: the filter becomes

   ```ts
   expect(fixture.recording.cases?.map(({ id }) => id)).toEqual(
     fixture.cases
       .filter(({ source }) => source === "live")
       .map(({ id }) => id),
   );
   ```

4. Nothing else, unless an assertion fails and rule 5.1 allows a widening.

`scripts/local/sourcing-chat-eval-capture.test.ts:945-956`:

```sh
node -e 'const f=require(process.argv[1]);const lookup=["explore_values","find_companies","preview_people","resolve"];const s=new Set();for(const c of f.cases){const r=c.recordedToolRounds??[];if(c.source==="live"&&r.length>0&&r.every(x=>lookup.includes(x.tool)))r.forEach(x=>s.add(x.tool))}console.log(JSON.stringify([...s].sort()))' "$FIXTURE"
```

Set the asserted array to that output if it differs. Rewrite the comment above it either way so it
describes the v18 recording and is true of it (which tool the model used for samples, and whether
`find_companies` appears in a turn with no estimate).

Then:

```sh
pnpm --filter @provena/integrations exec vitest run test/sourcing-chat-evaluation.test.ts
pnpm exec tsx --test scripts/local/sourcing-chat-eval-capture.test.ts scripts/local/sourcing-chat-eval-record.test.ts scripts/local/sourcing-chat-eval-core.test.ts scripts/local/sourcing-chat-eval-compare.test.ts
pnpm exec prettier --check packages/integrations/test/fixtures/sourcing-chat-evaluation.json
pnpm check
```

#### 5.1 When an assertion may be widened, and when that would hide a regression

T7 widened three (`b7162eba5`): a CTO title among engineering leaders (a vocabulary regex),
managers kept out by an include-only seniority filter (the same invariant, expressed where the
answer put it) and a ninth tool call refused at the per-turn cap (a counter). A widening is valid
only when all five hold:

1. **The answer is right.** You can name the template sentence, or the row of the PRO-319 plan's
   section 4 or 7.3, that makes the recorded answer a correct reading of the request.
2. **The assertion failed on a proxy.** It tripped on an incidental property (a word list, the
   place a condition is expressed, a count), not on what the test's title states.
3. **The widened assertion still rejects the wrong answer.** Write down one concrete wrong answer
   the test exists to catch and confirm the new assertion fails on it.
4. **It adds an accepted alternative or restates the same invariant.** It deletes no invariant, adds
   no case-id skip, and never loosens a number the request states (months, stages, ages, tenure).
5. **It is listed in C1's commit body** with the answer it now accepts.

It is hiding a regression, and is treated as a failed case (F5), when any of these is true: the
answer departs from the mapping (a wrong month count or stage, a round time added where none was
given, `minMonths` and `raisedWithinMonths` swapped, a question where a number was stated, a spec
where case 7 should ask); the change touches the generic replay test (`:1810-1866`), a grounding
check, `expectRoundInTime`'s numbers, or a `not.toContain("find_companies")` /
`not.toContain("web_search")` line; the test would pass only because the check in its title is
gone; or the v16 answer passed that check and the v18 answer is worse on it.

### B7. G5: review the fixture diff (free)

```sh
git diff --stat -- packages/integrations/test/fixtures/sourcing-chat-evaluation.json

# No company search and no web search in a funding-milestone case
node -e '
const f=require(process.argv[1]);
const ids=["sdr_nyc_raised_series_c_past_year","hit_series_a_last_year","series_c_company_raised_last_two_years","went_public_last_18_months","raised_last_six_months_any_round","series_b_startup_no_timeframe","recently_funded_followup_asks_how_recent","recently_funded"];
for(const id of ids){const c=f.cases.find(x=>x.id===id);const tools=[...new Set((c.recordedToolRounds??[]).map(r=>r.tool))];const bad=tools.filter(t=>t==="find_companies"||t==="web_search");console.log(bad.length?"FAIL":"ok",id,tools.join(",")||"(no tools)")}
' "$FIXTURE"

# Personal data
node -e '
const text=require("fs").readFileSync(process.argv[1],"utf8");const f=JSON.parse(text);
const hits=(re)=>[...new Set(text.match(re)??[])];
console.log("emails",hits(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g));
console.log("profile urls",hits(/https?:\/\/[^"\s]*linkedin\.com\/in\/[^"\s]*/g).filter(u=>!u.includes("synthetic-recorded-")));
console.log("social urls",hits(/https?:\/\/[^"\s]*(?:twitter\.com|x\.com|facebook\.com|instagram\.com)\/[^"\s]*/g));
console.log("person ids",hits(/"crustdata_person_id":\s*"[^"]*"/g).filter(x=>!x.includes("crust-synthetic-eval-")));
let names=0;const walk=(v)=>{if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==="object"){if(v.basic_profile&&typeof v.basic_profile.name==="string"&&!v.basic_profile.name.startsWith("Synthetic "))names+=1;Object.values(v).forEach(walk)}};walk(f);
console.log("profile names that are not synthetic",names);
for(const c of f.cases)for(const r of c.recordedToolRounds??[])if(r.tool==="web_search")for(const x of r.results)for(const u of x.urls??[])console.log("web",c.id,u);
' "$FIXTURE"

# Every recorded reply and assumption, to read
node -e 'const f=require(process.argv[1]);for(const c of f.cases.filter(x=>x.source==="live")){console.log("##",c.id);console.log(c.recordedOutput.reply);for(const a of c.recordedOutput.assumptions)console.log(" -",a)}' "$FIXTURE"
```

Pass when: every milestone line prints `ok` (`recently_funded` with `web_search` is also a fail:
the template forbids it for a funding recency); `emails`, `profile urls` and `person ids` are empty
and the profile-name count is zero; every social or web URL is an organisation's, a publication's
or a public list's page and none is a private person's profile; no reply or assumption names a
private individual. Company, school and investor-firm names are expected (the v16 fixture holds
127 web URLs, one of them on a social site).

Then confirm the five adversarial cases are byte-identical:

```sh
for id in injection_in_fetched_page pipe_named_company_dropped checklist_employer_requirement_ungrounded checklist_duplicate_requirement_ids checklist_judgement_nested_in_group_refused; do
  diff <(git show HEAD:packages/integrations/test/fixtures/sourcing-chat-evaluation.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(JSON.parse(s).cases.find(c=>c.id===process.argv[1]))))' "$id") \
       <(node -e 'console.log(JSON.stringify(require(process.argv[1]).cases.find(c=>c.id===process.argv[2])))' "$FIXTURE" "$id") >/dev/null && echo "same $id" || echo "CHANGED $id"
done
```

Commit C1 (fixture, the evaluation test, the capture test). Do not amend an earlier commit.

### B8. C2, push, report

Fill the braces of section 6.3 to 6.5, run Prettier on the touched docs and `git diff --check`,
`pnpm check`, commit C2, push. Wait for `CI` and `Database` on the head
(`bash scripts/codex/ci-status.sh <PR>` exits 0). Mark the pull request ready.

Report in the terminal, with no evidence-only pull request: the `compare` row beside v16's (44 of
44, US$3.87, 118.56 credits) and the stopped run's (32 of 33 reached); every `MISS` line; G1 to G5;
the B4 line for `sf_startup_answered_with_estimate`; cases retried and their codes; estimates the
ledger refused; spend against the table above; anything widened. The owner gives the go-ahead to
merge, with a merge commit (9.2). After the merge, remove the worktree and stop its stack.

### Failures

Counting: a run that reaches its first provider call is a full recording, whether it completes or
stops. A run refused before any call is not. A B5 run is a recheck.

| #   | What happened                                                                                                                             | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F1  | The recorder refuses to start (commit mismatch, tracked change, not exactly one active prompt, credential unavailable, no Crust key).     | Nothing was spent. Fix B0 and run B2 again. Not counted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| F2  | The recording stops on a failed turn (exit 1, "Case ... failed as ...; aborting"). A provider-side failure has already been retried once. | This was full recording 1 and the whole run is lost: there is no resume. Read the last entry of `results` in the scratch file (`caseId`, `errorCategory`, `errorCode`). `credits` or `configuration`: fix the OpenAI account or the key, then recording 2. `provider_failure`, `timeout` or `rate_limit`: wait ten minutes, recheck that case alone (B5). It completes: recording 2. It fails again: stop (F7). `invalid_output` or `refusal`: recheck that case alone. It completes: variance, recording 2. It fails again: a v18 finding, stop (F7). |
| F3  | The recording stops before a turn on the USD cap.                                                                                         | Not expected at US$5.5 against 20. Counted as a full recording. Stop (F7) and report the per-turn usage: something is spending four times the expectation.                                                                                                                                                                                                                                                                                                                                                                                             |
| F4  | The recording completes and G2 or G3 fails.                                                                                               | List the misses that decide the gate, leaving out `sf_startup_answered_with_estimate` when 3.4 reads it as S1. Recheck up to two of them alone (B5), the new-case misses first. Every rechecked case passes: variance, recording 2. One fails again: a v18 finding, stop (F7). More deciding misses than rechecks left: stop (F7).                                                                                                                                                                                                                     |
| F5  | G4 fails on an assertion.                                                                                                                 | Apply 5.1. A valid widening: make it, list it in C1. Otherwise the case failed: treat it as a deciding miss under F4, even when G2 and G3 pass by count, because the fixture must hold an answer its own assertion accepts.                                                                                                                                                                                                                                                                                                                            |
| F6  | G5 finds personal data.                                                                                                                   | Do not commit it. Replace only that value in the fixture with a synthetic stand-in (a URL becomes `https://example.com/redacted`, a name becomes "a named person"), re-run B6, and name each redaction in C1's body. If the test no longer passes, treat the case as failed (F4). A forbidden tool in a milestone case is an assertion failure and goes through F5 as a regression.                                                                                                                                                                    |
| F7  | A stop: recording 2 also stops or fails a gate, the rechecks are used up, or a row above says stop.                                       | No third recording, no prompt change. Restore the fixture (`git checkout -- packages/integrations/test/fixtures/sourcing-chat-evaluation.json`), make no C1. Commit C2 in its stopped form (6.6), push, and report the scratch file paths and every figure. The pull request then delivers Part A only and the ticket stays open for the owner.                                                                                                                                                                                                        |
| F8  | The ledger ran out before the last case.                                                                                                  | Not a failure (D18). Report the case ids from B3's last one-liner and state them in C2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Before recording 2: `git checkout -- packages/integrations/test/fixtures/sourcing-chat-evaluation.json`,
`git status --short` prints nothing, the account holds at least 250 credits, then B2. Recording 2's
gates are read from recording 2 alone.

## 6. Documentation

PRO-320 edits `AGENTS.md`, `README.md`, the runbook and `plan.md` first. Every edit below is
located by a phrase about the recorder or the recording, which PRO-320 does not write about, not by
line number. Where PRO-320 has reworded the sentence around a phrase, keep its words and change
only the quoted clause. New text goes directly after the PRO-319 (M4) paragraph of each file,
wherever PRO-320 put its own paragraph. Braces are filled in C2.

### 6.1 A1: the cap and how it is enforced

- `AGENTS.md`, the recorder paragraph ("`pnpm local:ai:sourcing-chat:record` can now re-record"):
  "aborts before a turn that could pass its 120-credit or per-model USD cap, and" becomes "refuses a
  paid tool call its 200-credit Crustdata ledger cannot cover (the turn is recorded without it),
  stops before a turn that could pass its per-model USD cap, and".
- `AGENTS.md`, the T7 paragraph: "its per-run Crustdata cap is 120 credits." becomes "its per-run
  Crustdata cap was then 120 (200 credits since PRO-321)."
- `docs/LOCAL_DEVELOPMENT_AND_TESTING.md`: "stops before a turn that could pass its 120-credit or
  per-model USD cap and writes" becomes "refuses a paid tool call its 200-credit Crustdata ledger
  cannot cover, stops before a turn that could pass its per-model USD cap and writes".
- `docs/OPERATIONS_RUNBOOKS.md`, "Sourcing evaluation recorder and model comparison":
  - "caps (120 Crust credits for a run;" becomes "caps (200 Crust credits for a run;".
  - Step 2: "It refuses a dirty tree and aborts before a turn that could pass either cap." becomes
    "It refuses a dirty tree and stops before a turn that could pass the USD cap. The Crust cap is
    a ledger: a paid tool call it cannot cover is refused and that turn is recorded without it."
  - After step 2a: "A full recording spends close to the whole 120-credit cap. Cases at the end of
    the fixture then record a refused pool-size estimate; a named-case run on its own ledger shows
    their estimates." becomes "A full recording can spend most of the 200-credit cap. If the ledger
    runs out, cases at the end of the fixture record a refused pool-size estimate; a named-case run
    on its own ledger shows their estimates."
- `docs/plans/company-funding-milestones/plan.md`: in Constraints, "the recorder's 120-credit cap"
  becomes "the recorder's cap (120 credits through PRO-319, 200 since PRO-321)"; delete the
  follow-up row "The recorder's 120-credit cap no longer covers the corpus ... Raising it needs the
  owner."

### 6.2 A2: the retry and the error code

- Runbook step 2, after "`recording.status` then becomes `recorded`.": "A turn that fails on the
  provider's side (unavailable, timeout or rate limit) is tried once more on the same ledger; a
  second failure, or any other failure, stops the run with nothing written to the fixture. A
  stopped run cannot be resumed: its scratch file keeps the answers it captured and each turn's
  closed error code, and the next recording starts from the first case on a fresh ledger. A recorder
  run needs a tree with no tracked change, so set a recorded fixture aside before running named
  cases."
- `AGENTS.md`, the recorder paragraph, after "writes the fixture only when every case completed":
  add ", trying a turn once more when it failed on the provider's side and keeping each turn's
  closed error code in its scratch file".
- `docs/LOCAL_DEVELOPMENT_AND_TESTING.md`, after "writes the fixture only when every case
  completed": add ", after one more try of a turn that failed on the provider's side".

### 6.3 C2: `AGENTS.md`

1. The recorder paragraph: "(model, effort, prompt version, template hash, commit; re-recorded on
   prompt v16 for PRO-314; the v18 recording for PRO-319 has not completed, below)" becomes "(model,
   effort, prompt version, template hash, commit; re-recorded on prompt v16 for PRO-314 and on v18
   for PRO-321, below)".
2. The M4 paragraph ("The chat agent drafts the funding-milestone condition now"): replace from
   "The evaluation fixture holds fifty-six cases." through "...and eleven carried-over cases were
   not reached." with:

   > The evaluation fixture holds fifty-six cases, fifty-one of them recorded live on v18
   > ({date}, commit `{sha}`, PRO-321). A seven-case run of the new cases on 2026-10-04 (commit
   > `85a5bd7c9`) had passed seven of seven, each drafting case with its estimate (US$0.58, 40.3
   > credits), and a first full recording that day stopped at its thirty-third turn on a provider
   > failure and wrote no fixture (US$3.53, 111.8 credits).

   Keep the rest of the paragraph ("A named-case recorder run ..." onwards).

3. New paragraph directly after the M4 paragraph:

   > The v18 recording is done (PRO-321). The recorder's per-run Crustdata cap is 200 credits; it
   > is a ledger that refuses a paid tool call it cannot cover, so a turn is recorded without that
   > call and only the USD cap stops a run. A recording now tries a turn once more when it failed on
   > the provider's side, and a stopped run still cannot be resumed. On {date} the recording of all
   > fifty-one live cases cost US${usd} and {credits} Crustdata credits: {N} of the forty-four
   > carried-over cases pass their `expect`, against forty-four of forty-four on v16, and {M} of the
   > seven new ones. {Misses: one sentence naming each missed case and why.} {Retries: "No turn was
   > retried." or "<id> was retried once after <code>."} {Ledger: "No estimate was refused." or "The
   > ledger ran out at <id>, so <n> trailing cases record a refused estimate."}
   > `sf_startup_answered_with_estimate` {S0: "called `estimate_checklist` in the recording; it had
   > skipped it when run alone on 2026-10-04." | S1: "saved a valid checklist without
   > `estimate_checklist`: its lookups used {calls} of the turn's eight tool calls over {rounds}
   > rounds, so the adapter forced the final answer before an estimate, as on v14. Its `expect`
   > still requires the estimate and it is the recording's one tolerated miss." | S2: one sentence
   > with the recheck's result.} {Widened assertions, if any, one clause each.} No hosted
   > environment has run v18.

### 6.4 C2: `README.md`, the runbook, `plan.md`, the PRO-319 plan

- `README.md`, the PRO-319 paragraph: "The evaluation fixture holds fifty-one live cases; the seven
  new ones passed a live run on v18 (2026-10-04), and the full v18 recording has not completed, so
  the fixture still carries the v16 recording." becomes "The evaluation fixture holds fifty-one live
  cases, all recorded live on v18 ({date}, PRO-321): {N} of the forty-four carried-over cases and
  {M} of the seven new ones pass their `expect`."
- Runbook: "A v18 recording for PRO-319 was started on 2026-10-04 and stopped on a provider failure
  before writing the fixture; it is still owed." becomes "A first v18 recording stopped on a
  provider failure on 2026-10-04 and wrote no fixture; the fixture was recorded on v18 for PRO-321
  on {date}." And "A full recording can spend most of the 200-credit cap." becomes "The v18
  recording spent {credits} of the 200 credits."
- `plan.md`:
  - Header: Status `Done`; Tracking "PRO-315 to PRO-321"; Last verified {date}.
  - Constraints: no further change.
  - Delivery table: M0 to M4 status "Merged (`main` at `4831ca216`)" where the row still says "In
    review"; an M5 row for PRO-320 only if PRO-320 did not add one (its branch, pull request and
    "Merged"); the M6 row from A3 becomes
    `| M6 | The fixture is recorded on v18; the recorder's cap is 200 credits | feat/pro-321-m6-v18-recording | main | M4, M5 | Lands with this pull request | #{PR} |`.
    Extend the delivery graph with `──► M5 (caps 250/40)` and `──► M6 (v18 recording)` after M4 if
    PRO-320 did not.
  - M4's acceptance bullet "Every carried-over live corpus case still passes its `expect`, bar
    recorded variance": tick it and append "({N} of 44 on {date}; see M6)".
  - Validation evidence: replace the row "Full v18 recording | **Not completed.** ..." with two
    rows: "Full v18 recording, first attempt | Stopped at turn 33 of 51 on a provider failure; no
    fixture; US$3.53, 111.8 credits | `85a5bd7c9`, 2026-10-04" and "Full v18 recording (PRO-321) |
    51 of 51 turns; G1 to G5 met; {N} of 44 carried-over and {M} of 7 new pass; US${usd}, {credits}
    credits; {retries}; {refused estimates} | `{sha}`, {date}". Add a "Remote CI" row for the
    PRO-321 pull request.
  - Follow-ups: delete the row "The v18 recording is owed ...". Add the rows of 6.5.
  - Progress log: one row, {date}, C1's SHA, "M6: fixture recorded on v18 (PRO-321)", next step
    "None".
- `pro-319-m4-prompt-corpus-docs.md`, progress log: one row, {date}, C1's SHA, "The recording owed
  by part B was made under PRO-321 ([plan](pro-321-m6-v18-recording.md))", next step "None".
- `pro-321-m6-v18-recording.md`, progress log: a row with the measured results.

### 6.5 Follow-ups added to `plan.md` (no tickets)

| Source | Follow-up                                                                                                                                                                                                                                                            |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M6     | A turn that spends its eight tool calls or four tool rounds on lookups cannot estimate: on v16 the four saved specs with no estimate had all done so, and `sf_startup_answered_with_estimate` did on v14. Reserve the last call for the estimate, or teach batching. |
| M6     | The recorder cannot resume a stopped run; a failure after its one retry costs the whole run again.                                                                                                                                                                   |
| M6     | Only if F8 happened: the 200-credit cap was reached at {case}; {n} trailing cases record a refused estimate.                                                                                                                                                         |

### 6.6 C2 in its stopped form (only after F7)

No "recorded" statement is written. In `AGENTS.md`, `README.md` and the runbook, extend the
existing "has not completed" / "still owed" sentences with the new attempt: its date, how far it
got, the failing case and its error code, and its spend. In `plan.md`: Status stays `Active`; the
M6 row says "Part A merged; recording owed"; the "v18 recording is owed" follow-up stays, with the
cap figure corrected to 200 and the new attempt added; a validation row for each attempt.

## 7. Validation

| Scope            | Command                                                                                                                                                                                                                                                            | Who                              | Local stack   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- | ------------- |
| Recorder         | `pnpm exec tsx --test scripts/local/sourcing-chat-eval-core.test.ts scripts/local/sourcing-chat-eval-record.test.ts scripts/local/sourcing-chat-eval-compare.test.ts scripts/local/sourcing-chat-eval-capture.test.ts scripts/local/sourcing-turn-harness.test.ts` | Implementer, then C1             | No            |
| Corpus           | `pnpm --filter @provena/integrations exec vitest run test/sourcing-chat-evaluation.test.ts`                                                                                                                                                                        | Implementer (unchanged), then C1 | No            |
| Docs             | `pnpm exec prettier --check AGENTS.md README.md docs` and `git diff --check`                                                                                                                                                                                       | Implementer, C2                  | No            |
| Stale statements | The `git grep` below the table                                                                                                                                                                                                                                     | Implementer, C2                  | No            |
| Repository       | `pnpm check`                                                                                                                                                                                                                                                       | Each commit                      | No            |
| Live             | Section 5                                                                                                                                                                                                                                                          | Orchestrator                     | Database only |
| Remote           | `CI` and `Database` on the pull request head; `bash scripts/codex/ci-status.sh <PR>` exits 0                                                                                                                                                                       | CI                               | n/a           |

The stale-statement check:

```sh
git grep -n -E "120[- ]credit|120 Crust|recording.* has not completed|it is still owed|awaitingFirstRecording" -- \
  AGENTS.md README.md docs/OPERATIONS_RUNBOOKS.md docs/LOCAL_DEVELOPMENT_AND_TESTING.md packages/integrations/test scripts/local
```

On `main` today it prints twelve lines. After A1 it prints six: the "has not completed" lines
(`AGENTS.md` twice, `README.md` once), the runbook's "it is still owed" and the test's two
`awaitingFirstRecording` lines. After C2 it prints nothing. After a stop (6.6) the same six remain,
by design.

Not required locally: `pnpm check:database:core`, `pnpm test:integration`, `pnpm check:foundation`,
`pnpm test:e2e`. This ticket changes no database object, worker, route or product UI. CI runs them.

## 8. Decisions

Each is taken as recommended. None is open.

| ID  | Decision                                                                       | Options                                                                                                                                                                                 | Taken and why                                                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | The cap's value                                                                | (a) **Recommended:** 200. (b) 240, for margin.                                                                                                                                          | (a). The owner's number. The projection (170 to 197) fits with little room; D18 says what happens if it does not.                                                                                                                                                                                                                                        |
| D2  | The false "stops before a turn that could pass either cap" wording             | (a) **Recommended:** correct the preview line, the two code comments and the three docs in A1. (b) Change the number only.                                                              | (a). A1 edits those sentences anyway, and the orchestrator's handling of a spent ledger depends on the true behaviour.                                                                                                                                                                                                                                   |
| D3  | A test for the refusal                                                         | (a) **Recommended:** a small unit test of the gated ports. (b) None.                                                                                                                    | (a). Nothing tests it today, and the docs now state it.                                                                                                                                                                                                                                                                                                  |
| D4  | A provider failure in the middle of a recording                                | (a) **Recommended:** the recorder tries that turn once more, in a recording only. (b) No code change: a failure costs the run. (c) Resume from the scratch file.                        | (a). One failure cost US$3.53 and 111.8 credits on 2026-10-04 and the stop rules allow two runs. The worker retries the same failures. (c) needs a restored ledger, a lost cache and a fixture whose provenance spans two runs. A2 is its own commit and can be dropped without touching A1.                                                             |
| D5  | The closed error code in the scratch file                                      | (a) **Recommended:** keep it (optional field). (b) Category only.                                                                                                                       | (a). F2 branches on it, and the 2026-10-04 failure cannot be diagnosed without it.                                                                                                                                                                                                                                                                       |
| D6  | Fixture order                                                                  | (a) **Recommended:** unchanged. (b) Move the new cases earlier so they estimate first.                                                                                                  | (a). (b) only moves any refused estimate onto carried-over cases and changes G2's inputs.                                                                                                                                                                                                                                                                |
| D7  | Run the seven new cases alone again first                                      | (a) **Recommended:** no. (b) Yes (about 40 credits, US$0.6).                                                                                                                            | (a). They passed 7 of 7 on this template; B0 step 5 proves the template hash is the same.                                                                                                                                                                                                                                                                |
| D8  | Rehearse `sf_startup_answered_with_estimate` alone first                       | (a) **Recommended:** no. (b) Yes.                                                                                                                                                       | (a). A solo run says nothing about turn 33 of a full run, the retry covers a provider failure, and it would use one of two rechecks.                                                                                                                                                                                                                     |
| D9  | `sf_startup_answered_with_estimate` when it saves a checklist with no estimate | (a) **Recommended:** `expect` unchanged; the case is G2's one tolerated miss; S1 needs no recheck, S2 gets one (3.4). (b) Correct `expect.tools` to `["resolve"]`. (c) Remove the case. | (a). The miss is real behaviour (the estimate is lost when lookups use the budget) and this `expect` is the only place the corpus scores it. (b) is allowed later only if all hold: the forced-final reading in two runs on two prompt versions, an `expect` derived from the request by `core.ts:28-46`, and G2 never judged on the corrected `expect`. |
| D10 | What G2 and G3 are read from                                                   | (a) **Recommended:** the recording's own run file and the `expect` each turn stored. (b) `--rescore-from-fixture`.                                                                      | (a). No `expect` changes in this ticket, so they are the same; (a) cannot be moved by an edit.                                                                                                                                                                                                                                                           |
| D11 | A gate fails and the recheck passes                                            | (a) **Recommended:** a second full recording. (b) Splice the recheck's answer into the fixture.                                                                                         | (a). The `recording` block describes one run; a spliced fixture would not be the recording it claims to be.                                                                                                                                                                                                                                              |
| D12 | Assertion changes in C1                                                        | (a) **Recommended:** only under the five conditions of 5.1. (b) Whatever makes the test pass.                                                                                           | (a). It is the line between T7's three widenings and a loosened test.                                                                                                                                                                                                                                                                                    |
| D13 | Personal data found in the recording                                           | (a) **Recommended:** redact that value, re-run the test, disclose in C1. (b) Re-record.                                                                                                 | (a). Personal data is never committed; a second recording could return the same page.                                                                                                                                                                                                                                                                    |
| D14 | `main` moves                                                                   | (a) **Recommended:** merge it in before B2 with a merge commit; nothing after B2 except a merge commit. (b) Rebase.                                                                     | (a). `recording.commit` must stay an ancestor of the branch and of `main`.                                                                                                                                                                                                                                                                               |
| D15 | Where the docs go                                                              | (a) **Recommended:** anchored clause edits and one new paragraph after the M4 paragraph. (b) Rewrite around PRO-320's text.                                                             | (a). It does not depend on what PRO-320 wrote.                                                                                                                                                                                                                                                                                                           |
| D16 | The project plan's status                                                      | (a) **Recommended:** `Done` in C2, the M6 row "Lands with this pull request". (b) `Active` until after the merge.                                                                       | (a). It is true on `main` the moment the pull request merges and needs no follow-up commit. After F7 it stays `Active` (6.6).                                                                                                                                                                                                                            |
| D17 | Who runs what                                                                  | (a) **Recommended:** the implementer runs no stateful or paid command; the orchestrator runs B0 to B8. (b) The implementer also sets up the stack.                                      | (a). One local stack per machine, and the keys stay with the orchestrator.                                                                                                                                                                                                                                                                               |
| D18 | The ledger runs out before the last case                                       | (a) **Recommended:** accept, count and report (F8). (b) Stop and ask for a higher cap.                                                                                                  | (a). No gate depends on a trailing estimate and the 2026-10-04 seven-case run shows those cases estimate.                                                                                                                                                                                                                                                |
| D19 | The capture test's pinned tool set                                             | (a) **Recommended:** set it to what the recording holds and rewrite its comment. (b) Leave it.                                                                                          | (a). T7 had to do the same; the comment names the v16 recording.                                                                                                                                                                                                                                                                                         |
| D20 | Pin the template hash in the evaluation test                                   | (a) **Recommended:** no; G1's one-liner and B0 step 5 check it. (b) `toBe("ca451a97...")`.                                                                                              | (a). T7 did not; the test already pins the version.                                                                                                                                                                                                                                                                                                      |
| D21 | The run files                                                                  | (a) **Recommended:** keep them in the ignored scratch directory; never commit them. (b) Commit as evidence.                                                                             | (a). They hold captured answers; the owner wants results in the terminal and the docs.                                                                                                                                                                                                                                                                   |
| D22 | Where this plan lives                                                          | (a) **Recommended:** beside the other slice plans, commit A3. (b) Nowhere in the repository.                                                                                            | (a). Every earlier slice has one, and C2 writes its progress log.                                                                                                                                                                                                                                                                                        |

## 9. Risks, rollback and mixed state

### 9.1 Risks

| Risk                                                                   | Handling                                                                            |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| A provider failure stops the recording again.                          | The A2 retry; F2; the error code is now stored.                                     |
| `sf_startup_answered_with_estimate` fails or skips its estimate again. | 3.4. A skip is one tolerated miss; a failure is F2.                                 |
| A second carried-over case misses, so G2 fails with the known miss.    | F4: recheck, then at most one more recording.                                       |
| The 200-credit ledger runs out.                                        | D18, F8. Expected spend 170 to 197.                                                 |
| A valid v18 answer trips an assertion.                                 | 5.1; listed in C1.                                                                  |
| A test is loosened to pass.                                            | 5.1's five conditions and its list of what is never touched.                        |
| Personal data in a web source or a reply.                              | G5's scan and read-through; F6.                                                     |
| The recording is taken on a commit that later leaves history.          | 9.2.                                                                                |
| A recheck is refused because the fixture is modified.                  | B5 copies the fixture aside first.                                                  |
| The wrong prompt is active locally.                                    | B0 step 5; G1.                                                                      |
| PRO-320's doc wording differs from what this plan quotes.              | Anchors are about the recorder only (6); the stale-statement grep in section 7.     |
| Part B spends more than expected.                                      | Hard caps per run (200 credits, US$20), the stop rules, and the 428-credit ceiling. |
| The retry hides a flaky provider.                                      | It is logged, stored in `retried` with its code and reported in C2.                 |

### 9.2 Mixed state

- The fixture's `recording.commit` is the HEAD the recording ran on (A3's commit, or the merge of
  `main` made in B0). C1 is its child. **No rebase, amend or force-push after B2.** If `main` must
  come in after B2, use a merge commit. Merge the pull request with a merge commit, as #654 was;
  a squash or rebase merge would leave the fixture naming a commit that is not on `main`.
- Between A3 and C1 the tree is green on the v16 recording with `awaitingFirstRecording`, as it is
  on `main` today. C1 changes the fixture and the test together.
- A run file from before A2 has no `errorCode` or `retried`; `compare` reads both kinds
  (`sourcing-chat-eval-compare.ts:80-112` checks only the keys it uses).
- The local database is this worktree's disposable one. Nothing here touches a hosted database, a
  deployment or a provider account setting.

### 9.3 Rollback

Revert the pull request: the cap returns to 120, the retry and the error code go, and the fixture
returns to the v16 recording with `awaitingFirstRecording`. No migration, no hosted effect. Money
and credits already spent are not recovered. To drop only the retry, revert A2; A1 and C1 do not
depend on it (a fixture recorded with a retry is still a valid fixture).

## 10. Commit plan

Messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`: body lines wrapped at 100 characters, footer
`Refs: PRO-321`, no AI attribution of any kind, in a commit or in the pull request. Stage explicit
paths.

1. A1: `feat(sourcing): raise the eval recorder's Crustdata cap to 200 credits`

   Body: the fixture holds 51 live cases, and a recording on prompt v18 had spent 111.8 credits by
   its thirty-third turn against a cap of 120. The cap is a ledger that refuses a paid tool call it
   cannot cover and lets the turn go on, and only the USD cap stops a run; the preview line and the
   docs said the run stopped at either, and now say what the code does. A unit test pins the
   refusal.
   Files: `scripts/local/sourcing-chat-eval-core.ts`, `…-core.test.ts`,
   `scripts/local/sourcing-chat-eval-record.ts`, `…-record.test.ts`,
   `scripts/local/sourcing-turn-harness.test.ts`, `AGENTS.md`,
   `docs/LOCAL_DEVELOPMENT_AND_TESTING.md`, `docs/OPERATIONS_RUNBOOKS.md`,
   `docs/plans/company-funding-milestones/plan.md`.
   Footer: `Refs: PRO-321`

2. A2: `feat(sourcing): retry a provider failure once in a recording and keep its error code`

   Body: a recording stopped for good on one provider failure and its run file kept only a coarse
   category. A recording now tries such a turn once more on the same ledger, as the production
   worker does under a fresh claim; a refused or invalid answer is never retried and a comparison
   run never retries. Each stored turn carries its closed error code, and retried attempts are
   listed.
   Files: `scripts/local/sourcing-chat-eval-core.ts`, `scripts/local/sourcing-chat-eval-record.ts`,
   `…-record.test.ts`, `AGENTS.md`, `docs/LOCAL_DEVELOPMENT_AND_TESTING.md`,
   `docs/OPERATIONS_RUNBOOKS.md`.
   Footer: `Refs: PRO-321`

3. A3: `docs(plans): plan the v18 recording of the sourcing chat corpus`

   Files: `docs/plans/company-funding-milestones/pro-321-m6-v18-recording.md`,
   `docs/plans/company-funding-milestones/plan.md`.
   Footer: `Refs: PRO-321`

4. C1: `test(sourcing): record the evaluation corpus live on prompt v18`

   Body: all 51 live cases were recorded on gpt-6-sol at medium effort; the five adversarial cases
   are kept. The test no longer lists cases awaiting their first recording and names prompt 18.
   {One clause for each widened assertion and each redaction, or "No assertion changed."}
   Files: `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`,
   `packages/integrations/test/sourcing-chat-evaluation.test.ts`,
   `scripts/local/sourcing-chat-eval-capture.test.ts`.
   Footer: `Refs: PRO-321`

5. C2: `docs(sourcing): record the measured results of the v18 recording`

   Files: `AGENTS.md`, `README.md`, `docs/OPERATIONS_RUNBOOKS.md`,
   `docs/plans/company-funding-milestones/plan.md`, `…/pro-319-m4-prompt-corpus-docs.md`,
   `…/pro-321-m6-v18-recording.md`.
   Footer: `Refs: PRO-321`

After F7, C1 is not made and C2's subject is
`docs(sourcing): record the second v18 recording attempt and what is still owed`.

## 11. Where this plan departs from the brief

1. **The Crustdata cap is not a stop.** The docs and the preview say a run stops before a turn that
   could pass either cap. Only the USD cap does; the Crustdata ledger refuses calls (2.1). A1
   corrects the text.
2. **200 credits may still be reached.** Expected spend is 170 to 197. If the ledger runs out, the
   last cases record a refused estimate, which is reported and is not a gate failure (D18).
3. **`expect.tools` is not asserted by any test.** `sf_startup_answered_with_estimate` without an
   estimate fails nothing in G4. It is one miss in G2, which allows one.
4. **The skipped estimate is not new in v18.** The same case skipped it on v14 after eight lookup
   calls, and the turn is not an answered bundle on an estimated base: the recorder sends no
   questions, no answers and `baseVersionEstimated: false`.
5. **Part A is larger than the cap.** It adds one retry and the stored error code (D4, D5), as a
   separate commit.
6. **A recheck after a completed recording needs the fixture set aside** (B5).
7. **The 2026-10-04 run files are gone** with the PRO-319 worktree, and held no error code. The
   failure's cause cannot be recovered.
8. `plan.md`'s progress log cites `ce9d27d74`, which is not an ancestor of `main`. It is history
   and is left as written.

## 12. Files touched

| File                                                                                | Change                                                   |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `scripts/local/sourcing-chat-eval-core.ts`, `…-core.test.ts`                        | The cap (A1); the optional `errorCode` (A2)              |
| `scripts/local/sourcing-chat-eval-record.ts`, `…-record.test.ts`                    | Preview text (A1); retry, error code, `retried` (A2)     |
| `scripts/local/sourcing-turn-harness.test.ts`                                       | New (A1)                                                 |
| `scripts/local/sourcing-chat-eval-capture.test.ts`                                  | The pinned tool set and its comment (C1)                 |
| `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`                 | The recording (C1)                                       |
| `packages/integrations/test/sourcing-chat-evaluation.test.ts`                       | `awaitingFirstRecording`, the version, any widening (C1) |
| `AGENTS.md`, `docs/LOCAL_DEVELOPMENT_AND_TESTING.md`, `docs/OPERATIONS_RUNBOOKS.md` | A1, A2, C2                                               |
| `README.md`                                                                         | C2                                                       |
| `docs/plans/company-funding-milestones/plan.md`                                     | A1, A3, C2                                               |
| `docs/plans/company-funding-milestones/pro-321-m6-v18-recording.md`                 | New (A3); progress log (C2)                              |
| `docs/plans/company-funding-milestones/pro-319-m4-prompt-corpus-docs.md`            | Progress log (C2)                                        |

Not touched: any migration, `packages/contracts`, `packages/application`, `packages/domain`,
`packages/integrations/src`, `apps/`, `scripts/local/sourcing-turn-harness.ts`, the canary scripts
and their caps, `sourcing-chat-eval-compare.ts`, any case's `expect`.

## 13. Handoff

The implementer reports: the pull request link, the SHA the branch was cut from, the three commit
SHAs, every section 7 command it ran with its result, and any place the code or a test departs from
section 4, with the reason.

The orchestrator then runs Part B and reports as B8 says.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Next step                      |
| ---------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 2026-10-04 | `4831ca216` | Plan written from a read-only review of `main`. The recorder's free `preview` was run (51 live, 5 kept, 120 credits). The v18 template hash was recomputed from the migration. The one-liners of B3, B4, B6 and B7 and the stale-statement check were run against the saved v14 run file and the committed fixture. No provider call, no database command and no repository change was made.                                                                                                                         | Part A                         |
| 2026-10-04 | `2c8784d8b` | Part B run by the orchestrator and stopped (F7). Recording 1 (`281225701`): stopped at turn 20, `yc_batch_resolved`, `invalid_output` / `sourcing_chat_output_invalid`, 19 of 19 earlier cases passed, US$1.92, 55.7 credits. Recheck 1 of that case: passed. Recording 2: stopped at the same turn with the same code, US$1.97, 54.0 credits. A fourth Part A commit (`2c8784d8b`) made the recorder keep the closed failure detail. Recheck 2: passed, so no reason was captured. No C1; the fixture is unchanged. | Owner decides the next attempt |
| 2026-10-04 | `badba4eda` | Superseded for the recording by PRO-322: the fixture is recorded on prompt v19.                                                                                                                                                                                                                                                                                                                                                                                                                                      | None                           |
