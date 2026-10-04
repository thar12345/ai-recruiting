# PRO-321 (M6, second part): retry an invalid answer once so the v18 recording can complete

| Field                    | Value                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ticket                   | [PRO-321](https://linear.app/provena-os/issue/PRO-321), M6 of [the funding-milestones plan](plan.md)                                             |
| Delta on                 | [the first part's plan](pro-321-m6-v18-recording.md) ("the first plan"). Its Part B, gates, rule 5.1 and D1 to D22 stand, except F2 (section 4). |
| Branch                   | `feat/pro-321-m6b-v18-recording`, cut from `main` at `72e72e5ae`                                                                                 |
| Worktree                 | `/Users/shivamsuri/provena_src/provena-os/.claude/worktrees/pro-321-m6b`                                                                         |
| Verified repository base | `72e72e5ae` (2026-10-04), read-only. No provider call, database command or repository change was made.                                           |
| Part R                   | Provider-free: the recorder retry, the web-search status tally, their tests and docs. An implementer.                                            |
| Part B                   | Paid: the recording, the gates, C1 and C2. The orchestrator.                                                                                     |
| Owner authorisation      | The spend, inside the 200-credit and US$20 caps per run. Every decision in section 6 is taken as recommended.                                    |
| Stop rules               | At most two more full recordings and two more single-case rechecks. No prompt change, no `packages/` change, no fixture-format change.           |

## 1. Outcome

A full recording survives one refused answer: the recorder tries that turn once more, keeps the
refused attempt and its closed failure detail in the run file, and stops only on a second failure.
The fixture is then recorded on v18 under the first plan's gates G1 to G5.

## 2. Root cause

### 2.1 What the saved run file shows

`.provena-local-sourcing-eval/record-2026-10-04T16-15-31-246Z.json`, case `yc_batch_resolved`:

| Fact                                                                                                              | Reading                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The rounds carry `exchange` 0, 0, 1, 1: `web_search` + `explore_values`, then `web_search` + `estimate_checklist` | Two model responses, not four rounds. Each mixed one hosted search with one function call.                                                                                                     |
| 35,491 input tokens                                                                                               | Two responses. A one-response turn in this run is 15,414 to 15,440, a two-response turn 31,582, a three-response turn 47,182 or more. The extra 4,000 is the hosted search content.            |
| 395 output tokens, `output: null`                                                                                 | No final answer was written. The smallest completed turns in the run total 202 output tokens for a question and 722 for a checklist, and these 395 include the estimate call's 24-title draft. |
| `estimate_checklist`: 1 call, 0 results, 0 credits                                                                | No `function_call_output` exists for the call, because no third request was sent (`sourcing-chat-eval-capture.ts:70-86`, `:358`).                                                              |
| 21.3 seconds, round 2 of 4, at most 4 of 8 tool calls                                                             | No budget was near its limit.                                                                                                                                                                  |

So the turn ended **after the second response and before the executor ran**. The tool call never
came back to the model, refused or otherwise. Recording 1 has the same shape with `resolve` in
place of the estimate, which shows the function tool is incidental.

### 2.2 Why no refusal fits

Every way the executor can answer with no result and no spend returns a tool result, which the
adapter replays in a next request (`openai-sourcing-chat.ts:832-855`). That request never happened.

| Path (`packages/application/src/sourcing-chat-tools.ts` unless named)                                 | Model sees           | Possible in the recorder                                           | Fits |
| ----------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------ | ---- |
| Shared eight-call cap (`:1537-1543`), 25-query cap (`:1621-1629`), one estimate a turn (`:1143-1145`) | `cap_reached`        | Yes                                                                | No   |
| Invalid arguments (`:1151-1156`, `:1609-1617`)                                                        | `invalid_arguments`  | Yes                                                                | No   |
| Ungrounded company (`:1158-1164`)                                                                     | `ungrounded_company` | Yes                                                                | No   |
| Schema or compile failure of the draft (`:1166-1187`)                                                 | `spec_invalid`       | Yes                                                                | No   |
| Unchanged, already-estimated base (`:1189-1196`)                                                      | `unchanged`          | No: `baseVersionEstimated: false` (`record.ts:291`)                | No   |
| No company-facts bundle (`:1146-1148`)                                                                | `unavailable`        | No: always passed (`record.ts:390-406`)                            | No   |
| Admission gate (`:907-919`, `:928-932`, `:1198-1202`)                                                 | `unavailable`        | No: the harness always admits (`sourcing-turn-harness.ts:256-257`) | No   |
| Ledger refusal (`sourcing-turn-harness.ts:176-187`), then `:1227-1232`                                | `unavailable`        | Yes, but about 146 of 200 credits were left                        | No   |
| Provider error, the 10 s or 40 s call deadline (`:876`, `:1216`), `ceiling_too_small`                 | `unavailable`        | Yes                                                                | No   |
| **The executor never ran**: the adapter returned first                                                | Nothing              | Yes                                                                | Yes  |

A refused estimate that did come back looks different: `seniority_wording_mapped` in the same file
has an estimate with 0 results at exchange 1, then an `explore_values` round and a completed
answer.

### 2.3 What made it `sourcing_chat_output_invalid`

The code has ten closed reasons (`sourcing-chat-turn.ts:132-147`). Eight need a final answer with
no function call (`envelope_*` at `openai-sourcing-chat.ts:403-431`; `spec_*` and `questions_*` at
`sourcing-chat-turn.ts:945-1109`). The second response held a function call, so only the two
tool-loop protocol checks remain:

- `forced_final_returned_function_call` (`openai-sourcing-chat.ts:812-816`) needs `forceFinal`
  (`:691-694`): round five, fewer than 45 of 120 seconds left, or eight calls used. None held. A
  forced round is also sent with `tool_choice: "none"`, under which the completed hosted search
  seen in the second response could not have run.
- **`web_search_call_incomplete`** (`:771-776`, check at `:275-285`): some `web_search_call` item in
  the response has a status other than `completed`. This check runs before the function calls are
  read (`:795`) or executed (`:832`), returns directly, and is not retryable.

The capture keeps only completed searches (`sourcing-chat-eval-capture.ts:133`), so the item that
failed the check is not in the run file. The SDK's statuses are `in_progress`, `searching`,
`completed` and `failed` (`openai` 7.9.0, `responses.d.ts:2889`). The second request offered the
search with `max_tool_calls: 1`, because one of the turn's two searches was already used
(`:700-718`, `sourcing-chat-tools.ts:1739-1747`; pinned by `openai-sourcing-chat.test.ts:1246-1247`).
The likeliest source is a further built-in call the model attempted past that limit, or a search
the provider failed; which one is not known.

**The repair round did not run and could not have.** It exists only on the final-answer path
(`:600-607`, called at `:800-807`); its twenty-second condition was never evaluated. No refused
tool call forced a final answer, because there was no final answer.

### 2.4 Full recording against the nine passing runs

Nothing on this path is shared between turns. Each turn gets a new executor, turn port, OpenAI
client and tool ports (`sourcing-turn-harness.ts:388-432`, `sourcing-chat-turn.ts:1141-1158`), and the request body does not depend on
case order (`openai-sourcing-chat.ts:353-398`). What a run shares is the credit ledger, the
company-facts cache and that cache's request pacing (`sourcing-local-company-facts.ts:74`,
`:94-110`); all three sit behind the executor, which this turn never reached. A full recording and
a `--cases` run differ only in what happens after a turn (`record.ts:787-816`).

So the code does not explain two failures in two full recordings against none in nine other runs.
With equal odds that split has a probability of 1 in 55. Either it is chance, or something on the
provider's side differs six minutes into a run; the code cannot tell which. Earlier recordings show
the request passes when the searches fit the limit: on v16 this case made two searches in one
response under `max_tool_calls: 2`, and `award_list` made one search in each of two responses.

### 2.5 Conclusion

| Statement                                                                                          | Confidence                               |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| The turn was ended by an adapter protocol check on the second response, not by a refused tool call | High: tokens, missing output, zero spend |
| The reason is `web_search_call_incomplete`                                                         | About 85%, by elimination; not observed  |
| It is not a harness artefact                                                                       | High: no shared state on the path        |
| Why only full recordings                                                                           | Unknown                                  |

**Production can hit it.** The check is in the production adapter and nothing recorder-specific is
on the path. A Member turn in which the model searches the web can end as
`sourcing_chat_output_invalid` with `web_search_call_incomplete`; the worker retries only
retryable failures (`apps/workflows/src/inngest/respond-sourcing-chat.ts:94-110`), so the turn fails and the Member must send
the message again. That is recorded as a follow-up (5.3), not fixed here.

The next recording settles the reason: the failed attempt prints
`Failure detail: reason=<closed reason> ...` (`record.ts:617-630`).

## 3. Part R: the recorder change (provider-free)

No harness artefact exists to fix. The retry alone would have let both recordings continue past
turn 20, provided the second attempt behaves as the nine other runs did. No key, no database
command, no `pnpm local:setup`. Nothing under `packages/`, no prompt, no fixture format.
`pnpm check` green after each commit.

### R1. Retry an invalid answer once, in a full recording only

`scripts/local/sourcing-chat-eval-record.ts`:

1. Replace the set and its comment (`:607-615`):

   ```ts
   /** Failures a recording tries once more on the same ledger and cache. The
    * first three are provider-side, and the production worker retries them under
    * a fresh claim. `invalid_output` is terminal in production; a recording
    * retries it because one refused answer would otherwise cost the whole run,
    * and it keeps the refused attempt with its closed failure detail in
    * `retried`, so the retry is reported and never hidden. A provider refusal,
    * exhausted credits and missing configuration are never retried. */
   const retriedErrorCategories: ReadonlySet<string> = new Set([
     "invalid_output",
     "provider_failure",
     "rate_limit",
     "timeout",
   ]);
   ```

2. The loop (`:779-802`) keeps its shape: `args.comparison === null`, the category test,
   `budget.canStartAnotherTurn()`, `retried.push(entry.result)`, both `budget.recordTurn` calls and
   both `logFailureDetail` calls. Only its comment changes: "A provider-side failure says nothing
   about the answer, and one refused answer is not yet a finding. A recording tries the turn once
   more on the same ledger and cache; a comparison or named-case run never does, because a failed
   turn is the finding it measures." The abort checks at `:810-823` are unchanged, so a second
   failure stops the run.
3. `EvalRunReport.retried` (`:529-532`): "First attempts a recording discarded after a
   provider-side failure or a refused answer and tried once more; their spend is in the ledger and
   the USD tally, not in `results`."
4. `main` (`:1032-1036`):

   ```ts
   dependencies.log(
     `Retried once: ${report.retried
       .map(
         (entry) =>
           `${entry.caseId} (${entry.failureReason ?? entry.errorCode ?? "failed"})`,
       )
       .join(", ")}.`,
   );
   ```

5. Header comment (`:85-87`): "A recording tries a turn once more when it failed on the provider's
   side or its answer was refused as invalid output; a stopped run cannot be resumed."

`scripts/local/sourcing-chat-eval-record.test.ts`, with the existing fakes (`behaviour` already has
`"invalid"`):

- New, "retries a turn once after an invalid answer and keeps the refused attempt's failure
  detail": `asks_questions` is `"invalid"` on its first call only, `log` collects lines. Outcome
  `completed`; one fixture write; messages are `resolve_ramp, asks_questions, asks_questions`;
  every `results[].errorCategory` is null; the scratch file's `retried` has one entry with
  `caseId` `asks_questions`, `errorCategory` `invalid_output`, `errorCode`
  `sourcing_chat_output_invalid`, `failureReason` `spec_company_ungrounded`,
  `ungroundedCompanyIdCount` 3 and ten `failureIssues`; the contents do not match
  `/Secret Person Name|Expected string/u`; the lines hold exactly one `Failure detail:` line,
  directly followed by `Retrying asks_questions once after invalid_output.`
- Existing "keeps the closed failure detail of a failed turn ...": add that `asks_questions` was
  sent twice, that the message matches `/failed as invalid_output/u`, that `retried` has one entry
  and that two lines start with `Failure detail:`.
- New, "does not retry an invalid answer when another turn could pass the USD cap":
  `usdCapOverride: 1.0`, always `"invalid"`. Aborted; `asks_questions` sent once. This is also the
  proof that a failed attempt is charged: it has no reported usage and costs the 0.52 worst case.
- New, in "recordLive: a comparison run", "never retries an invalid answer": `resolve_ramp` is
  `"invalid"`. Completed; two messages; `results[0].errorCategory` is `invalid_output`; `retried`
  is empty.
- New, in "main" (mock `console.table` as the neighbouring test does): a run in which
  `asks_questions` is `"invalid"` once exits 0 and logs
  `Retried once: asks_questions (spec_company_ungrounded).`
- "never retries a refused answer" stays as it is.

### R2. Keep the failed attempt's hosted-search statuses

The capture drops the one item this failure turns on (2.3). A failing live turn is the only place
it can be seen, and it decides the production follow-up.

1. `scripts/local/sourcing-chat-eval-capture.ts`, below `webSearchesOf`:

   ```ts
   const closedToken = /^[a-z][a-z0-9_]{0,31}$/u;
   const maximumWebSearchCallStatuses = 20;

   /** Every hosted `web_search_call` item a turn's responses carried, in wire
    * order, as `<exchange index>:<action type>:<status>`. `webSearchesOf` keeps
    * only completed searches, which is what the fixture holds; this keeps what
    * the adapter's own completed-or-fail check reads, so a turn refused as
    * `web_search_call_incomplete` shows which call did not complete. Closed
    * tokens only: anything that is not lowercase snake_case reads `unknown`. */
   export function webSearchCallStatuses(
     exchanges: readonly SourcingChatWireExchange[],
   ): readonly string[] {
     const token = (value: unknown): string =>
       typeof value === "string" && closedToken.test(value) ? value : "unknown";
     return exchanges
       .flatMap((exchange, index) =>
         outputItems(exchange)
           .filter((item) => item["type"] === "web_search_call")
           .map((item) => {
             const action = item["action"];
             return `${index}:${token(isRecord(action) ? action["type"] : undefined)}:${token(item["status"])}`;
           }),
       )
       .slice(0, maximumWebSearchCallStatuses);
   }
   ```

2. `scripts/local/sourcing-chat-eval-core.ts`, `EvalRunCaseResult`: add
   `readonly webSearchCallStatuses?: readonly string[];` with the comment "Present only on a failed
   turn: each hosted search item as `<exchange>:<action type>:<status>`. Never written to the
   fixture."
3. `record.ts`, `recordOneCase` (`:473-479`): add
   `webSearchCallStatuses: webSearchCallStatuses(exchanges),` inside the failed-turn spread.
   `logFailureDetail`: append, after a single space,
   `webSearchCalls=${(result.webSearchCallStatuses ?? []).join(",") || "none"}` to the line.
4. Tests. `sourcing-chat-eval-capture.test.ts`: one case with two exchanges holding a completed
   search, a completed `open_page`, a `failed` search, an item with no action and an item whose
   status is `"Secret Name"`; the result is
   `["0:search:completed", "0:open_page:completed", "1:search:failed", "1:unknown:completed", "1:search:unknown"]`,
   and a twenty-first item is dropped. `sourcing-chat-eval-record.test.ts`: the pinned
   `Failure detail:` line gains ` webSearchCalls=none`, and the failed result's
   `webSearchCallStatuses` is `[]` while the completed one's is `undefined`.

Narrow tests for R1 and R2:
`pnpm exec tsx --test scripts/local/sourcing-chat-eval-record.test.ts scripts/local/sourcing-chat-eval-capture.test.ts scripts/local/sourcing-chat-eval-core.test.ts scripts/local/sourcing-chat-eval-compare.test.ts`,
then `pnpm check`.

### Part R hand-off

Push, open a draft pull request on `main` from `.github/PULL_REQUEST_TEMPLATE.md` (Plan: this
file; "recording pending"), report the SHAs and every command with its result. No AI attribution.

## 4. Part B: delta on the first plan's runbook

Run B0 to B8 of the first plan as written, in this worktree, with these changes. G1 to G5, rule
5.1, D9 and section 3.4 for `sf_startup_answered_with_estimate`, and C1 are unchanged.

**B0.** The path is `.../worktrees/pro-321-m6b`. Part R is pushed with `CI` and `Database` green.
The account holds at least 250 credits before each recording. The prompt check must print
`18|gpt-6-sol|medium|ca451a97...7a15`.

**B2.** The command is unchanged:

```sh
HEAD_SHA="$(git rev-parse HEAD)"
CRUST=... pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat "$HEAD_SHA"; echo "exit=$?"
```

Watch for a `Failure detail:` line followed by `Retrying <id> once after <category>.` Copy every
`Failure detail:` line into the report. Read `reason`:

| `reason`                              | Meaning                                                                                                        | Effect on the run                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `web_search_call_incomplete`          | Confirms section 2. `webSearchCalls` names the item: its exchange, action type and status.                     | None if the second attempt completes. C2 states it and adds the production follow-up (5.3).                       |
| `forced_final_returned_function_call` | The tool budget ran out and the model still called a tool. Section 2 is wrong about the reason, not the class. | The same. C2 states the reason seen.                                                                              |
| `envelope_*`, `spec_*`, `questions_*` | The model's final answer was refused after any repair round. `issues` gives the schema paths and codes.        | The case is judged on its second attempt. C2 names the case, the reason and the issue paths as a v18 observation. |
| `none`, with a provider-side category | The merged A2 retry.                                                                                           | As in the first plan.                                                                                             |

A retried case counts for G2 and G3 by the answer that was recorded (D4).

**B3.** Add after the first plan's one-liners; `summary.totalUsd` and the credit sum there cover
`results` only:

```sh
node -e '
const r=require(process.argv[1]);const t=r.retried??[];
for(const x of t)console.log("RETRIED",x.caseId,x.errorCategory,x.errorCode,"reason="+(x.failureReason??"none"),"webSearchCalls="+((x.webSearchCallStatuses??[]).join(",")||"none"),"credits="+(x.crustCreditsMilli/1000),"usd="+((x.usage.inputTokens*2+x.usage.outputTokens*10)/1e6).toFixed(3));
console.log("retried attempts",t.length,"credits",(t.reduce((s,x)=>s+x.crustCreditsMilli,0)/1000).toFixed(2));
' "$R"
```

It was run on 2026-10-04 against the saved run file of recording 2 and printed
`retried attempts 0 credits 0.00`.

**Failures.** F1 and F3 to F8 stand. F2 becomes:

| What happened                                                      | What to do                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A turn failed twice and the recording stopped (exit 1). No resume. | Read both `Failure detail:` lines and the last entries of `retried` and `results`. `credits` or `configuration`: fix it, then the second recording. Otherwise spend one recheck on that case alone (B5). It completes: the second recording. It fails: stop (F7); the failure is reproducible alone and is a finding. |
| The second recording stops on a twice-failed turn                  | Stop (F7). Report each reason and `webSearchCalls`. If it is the same turn, say the failure is tied to a full run and not to the case alone; the owner decides between the adapter follow-up (5.3) and another attempt.                                                                                               |

**Stop rules.** At most two full recordings and two single-case rechecks from here; the attempts of
the first part are not counted. A run that reaches its first provider call is a recording. No
third recording, no prompt change, no `expect` edit.

**Spend.**

| Step                                      | OpenAI expected | OpenAI maximum | Crustdata expected | Crustdata maximum |
| ----------------------------------------- | --------------- | -------------- | ------------------ | ----------------- |
| One full recording, 51 turns              | US$5.0 to 5.6   | US$20          | 170 to 197         | 200               |
| A retried turn like the one of 2026-10-04 | + US$0.08       | + US$0.52      | + 0                | + 14              |
| Each single-case recheck                  | + US$0.1 to 0.2 | + US$0.52      | + 3 to 12          | + 14              |
| Ceiling under the stop rules              | about US$11.5   | about US$41    | about 400          | 428               |

Measured so far on v18: 54.0 and 55.7 credits and US$1.97 and US$1.92 at turn 19. The failed turn
cost 35,491 input and 395 output tokens and no credits. A retried turn that had already run an
estimate re-issues its 3-credit sample; its company lookups are served from the run's cache. A
ledger that runs out before the last case is still F8, not a failure.

**Report (B8).** As the first plan says, plus: every `Failure detail:` line; the `RETRIED` lines;
whether the reason matched section 2; the retried attempts' credits and USD beside the run's totals.

## 5. Documentation

### 5.1 With R1 and R2

- `AGENTS.md`, the recorder paragraph: "trying a turn once more when it failed on the provider's
  side and keeping each failed turn's closed error code, failure reason, issue paths and
  ungrounded-id count in its scratch file" becomes "trying a turn once more when it failed on the
  provider's side or its answer was refused as invalid output (production retries only the first),
  and keeping each failed attempt's closed error code, failure reason, issue paths, ungrounded-id
  count and hosted-search call statuses in its scratch file".
- `docs/LOCAL_DEVELOPMENT_AND_TESTING.md`: "after one more try of a turn that failed on the
  provider's side" becomes "after one more try of a turn that failed on the provider's side or was
  refused as invalid output".
- `docs/OPERATIONS_RUNBOOKS.md`, recorder step 2: "A turn that fails on the provider's side
  (unavailable, timeout or rate limit) is tried once more on the same ledger; a second failure, or
  any other failure, stops the run" becomes "A turn that fails on the provider's side (unavailable,
  timeout or rate limit), or whose answer is refused as invalid output, is tried once more on the
  same ledger. The first attempt's spend counts, and its closed failure detail is kept under
  `retried` and printed as a `Failure detail:` line. A second failure, a provider refusal,
  exhausted credits or missing configuration stops the run". In the list of what the scratch file
  keeps, add "and the status of each hosted search call".

### 5.2 With C2 (replaces the "owed" statements; braces are measured)

The first plan's 6.3 to 6.5 apply with these anchors, because its stopped form was committed in
`ac9b7e11e`:

- `AGENTS.md`, recorder paragraph: "the v18 recording for PRO-319 has not completed, below" becomes
  "and on v18 for PRO-321, below".
- `AGENTS.md`, the M4 paragraph: replace from "Its forty-four carried-over live cases are still the
  v16 recording" through "The recording is still owed." with: "Fifty-one of them are recorded live
  on v18 ({date}, commit `{sha}`, PRO-321): {N} of the forty-four carried-over cases pass their
  `expect`, against forty-four of forty-four on v16, and {M} of the seven new ones (US${usd},
  {credits} credits). {Misses.} {Retries: "No turn was retried." or "`<id>` was tried a second time
  after `<reason>`; the second answer is the one recorded."} {Ledger.} {The
  `sf_startup_answered_with_estimate` sentence of the first plan's 6.3.} Three earlier attempts on
  2026-10-04 wrote no fixture: one stopped at its thirty-third turn on a provider failure (US$3.53,
  111.8 credits) and two at their twentieth, `yc_batch_resolved`, on
  `sourcing_chat_output_invalid` (US$1.92 and 55.7 credits; US$1.97 and 54.0 credits), ended by an
  adapter check on the second model response before any tool ran{: `<reason>`, if seen}. A
  seven-case run of the new cases had passed seven of seven (US$0.58, 40.3 credits)." Then the
  first plan's new paragraph (6.3 item 3), with "tries a turn once more when it failed on the
  provider's side or was refused as invalid output".
- `README.md`: "and the full v18 recording has not completed (three attempts, the last two stopping
  on an invalid answer for one case), so the fixture still carries the v16 recording" becomes ",
  and all fifty-one are recorded live on v18 ({date}, PRO-321): {N} of the forty-four carried-over
  cases and {M} of the seven new ones pass their `expect`".
- Runbook: "Two more attempts for PRO-321 the same day stopped at `yc_batch_resolved` on an invalid
  answer; the recording is still owed." becomes "Two more attempts for PRO-321 the same day stopped
  at `yc_batch_resolved` on an invalid answer; the fixture was recorded on v18 on {date}, spending
  {credits} of the 200 credits."
- `plan.md`: Status `Done`; Tracking "PRO-315 to PRO-321"; Last verified {date}. M4 row "Merged".
  M6 row "Lands with this pull request", pull requests "#656, #{PR}". Replace the validation row
  "PRO-321 recording attempts 1 and 2" with that row's facts plus "ended by an adapter check before
  any tool ran", and add "Full v18 recording (PRO-321) | 51 of 51 turns; G1 to G5 met; {N} of 44
  and {M} of 7; US${usd}, {credits} credits; {retries}; {refused estimates} | `{sha}`, {date}".
  Delete the follow-up "The v18 recording is owed ...". Add the rows of 5.3 and of the first plan's
  6.5. One progress-log row.
- Progress-log rows in this file, the first plan and `pro-319-m4-prompt-corpus-docs.md`.

After F7, C2 takes the first plan's stopped form (6.6): the "owed" sentences stay and gain the new
attempts with their reasons; Status stays `Active`.

### 5.3 Follow-ups added to `plan.md` (no tickets)

| Source | Follow-up                                                                                                                                                                                                                                                                                                                                                       |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M6     | {Only if seen:} A hosted search call that does not complete fails the whole chat turn for good (`web_search_call_incomplete`, `openai-sourcing-chat.ts:771-776`), before that response's function calls run, and the worker does not retry it. It stopped two recordings and a Member turn can hit it. Drop the unfinished call, or make the failure retryable. |
| M6     | A failed turn's hosted searches are not priced: the harness counts them from the completed turn's sources only (`sourcing-turn-harness.ts:296-304`).                                                                                                                                                                                                            |

## 6. Decisions

Each is taken as recommended. None is open.

| ID  | Decision                                            | Options                                                                                                      | Taken and why                                                                                                                                                                                            |
| --- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Which refused answers are retried                   | (a) **Recommended:** any `invalid_output`, once. (b) Only the two tool-loop reasons. (c) None.               | (a). The reason is inferred, not observed, so (b) could miss it. The first plan's F2 already treats a refused answer that passes alone as variance; (a) makes that check cost one turn instead of a run. |
| D2  | Where the retry applies                             | (a) **Recommended:** a full recording only. (b) Also named-case and comparison runs.                         | (a). In those runs a failed turn is the measurement.                                                                                                                                                     |
| D3  | A second failure of the same turn                   | (a) **Recommended:** stop the run, as the merged retry does. (b) More attempts.                              | (a). Two refusals in a row are a finding, and the run file then holds both reasons.                                                                                                                      |
| D4  | How a retried case counts for G2 and G3             | (a) **Recommended:** by the recorded answer; the retry is reported in the terminal and in C2. (b) As a miss. | (a). The fixture holds the second answer, and G2 and G3 judge the fixture. The refused attempt is kept in `retried`.                                                                                     |
| D5  | Record the hosted-search statuses (R2)              | (a) **Recommended:** yes, on failed turns, as closed tokens, in its own commit. (b) No.                      | (a). The capture drops the one item the failure turns on, the turn cannot be reproduced alone, and the production follow-up depends on it. It can be reverted without touching R1.                       |
| D6  | A pause before the retry                            | (a) **Recommended:** none. (b) Wait a fixed time.                                                            | (a). Nothing shows that time matters, and the merged retry has none.                                                                                                                                     |
| D7  | The adapter's terminal check                        | (a) **Recommended:** a follow-up in `plan.md`, written once the reason is seen. (b) Change the adapter here. | (a). This ticket changes no `packages/` behaviour, and the reason is not yet observed.                                                                                                                   |
| D8  | Rehearse `yc_batch_resolved` alone before recording | (a) **Recommended:** no. (b) Yes.                                                                            | (a). It passed nine of nine alone; a tenth run says nothing about turn 20 and would use a recheck.                                                                                                       |
| D9  | Case order                                          | (a) **Recommended:** unchanged. (b) Move `yc_batch_resolved`.                                                | (a). Nothing on the failing path depends on order, and moving it changes what the gates read.                                                                                                            |
| D10 | Where this plan lives                               | (a) **Recommended:** beside the first plan, in the first commit. (b) Appended to the first plan.             | (a). The first plan is a record of what was run; this is a separate delta.                                                                                                                               |

## 7. Commit plan

Messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`: body wrapped at 100 characters, footer
`Refs: PRO-321`, no AI attribution of any kind in a commit or the pull request. Stage explicit
paths.

1. `docs(plans): plan the retry of an invalid answer in the v18 recording`

   Files: this file.

2. R1: `feat(sourcing): retry an invalid answer once in a recording`

   Body: two v18 recordings stopped for good at one turn refused as invalid output, a turn that
   passed nine times when run again. A full recording now tries such a turn once more on the same
   ledger, as it already does for a provider-side failure; the refused attempt's spend counts and
   its closed failure detail is kept under retried. A second failure still stops the run, and a
   comparison or named-case run never retries.
   Files: `scripts/local/sourcing-chat-eval-record.ts`, `…-record.test.ts`, `AGENTS.md`,
   `docs/LOCAL_DEVELOPMENT_AND_TESTING.md`, `docs/OPERATIONS_RUNBOOKS.md`.

3. R2: `feat(sourcing): keep a failed recorder turn's hosted search statuses`

   Body: the capture keeps only completed searches, so a turn the adapter refused because a search
   did not complete could not show which one. A failed turn's result now lists each hosted search
   item as exchange, action type and status, closed tokens only, and prints them on its Failure
   detail line. Nothing is written to the fixture.
   Files: `scripts/local/sourcing-chat-eval-capture.ts`, `…-capture.test.ts`,
   `scripts/local/sourcing-chat-eval-core.ts`, `scripts/local/sourcing-chat-eval-record.ts`,
   `…-record.test.ts`, `docs/OPERATIONS_RUNBOOKS.md`.

4. C1: `test(sourcing): record the evaluation corpus live on prompt v18` (the first plan's C1).
5. C2: `docs(sourcing): record the measured results of the v18 recording` (the first plan's C2
   files, plus this file).

After F7 there is no C1, and C2's subject is
`docs(sourcing): record the further v18 recording attempts and what is still owed`.

No rebase, amend or force-push after B2; merge with a merge commit (the first plan's 9.2).
Rollback: revert R1 and R2; a fixture recorded with a retry is still a valid fixture.

## 8. Where the code contradicts the brief

1. The tool call did not come back with no result. It was never executed: the turn ended on the
   second model response, before the executor ran (2.1).
2. No final answer was produced, so no refused call led to a wrong final answer and the repair
   round was never eligible (2.3).
3. The "rounds" are two responses, each mixing a hosted search with a function call, not four.
4. The shared ledger, cache and pacing are behind the executor and cannot affect this failure
   (2.4). Nothing in the harness is per-run on this path, so there is no artefact to fix.
5. The estimate's draft spec is not evidence either way: it was never validated.
6. The merged retry's comment and the first plan's F2 say a refused answer is never retried. R1
   reverses that for a full recording only.
7. The first plan's C2 anchors (6.3, 6.4) predate the stopped-form docs of `ac9b7e11e`; 5.2 gives
   the current ones.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                  | Next step |
| ---------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 2026-10-04 | `72e72e5ae` | Plan written from a read-only review of `main` and of recording 2's saved run file. The B3 addition was run against that file. No provider call, no database command and no repository change other than this file. | Part R    |
| 2026-10-04 | `badba4eda` | Recording 3 on v18 completed (51 of 51; `award_list` retried once after `web_search_call_incomplete`, confirming the cause) but was not committed; the fixture is recorded on v19 under PRO-322.                    | None      |
