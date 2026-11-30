# Context extraction

Context extraction reads each complete context item once and keeps the facts a model finds in it, each with quotes that are word for word in the stored text. The facts are what a Context Brain build composes from. They are separate from the Brain versions described in [context-brains.md](context-brains.md).

## Flow

1. `private.accept_context_item_part`, `private.store_member_context_item` and the sweep write the event `provena/context-item.extraction.requested.v1`. None of them writes an extraction row. See [client-context.md](client-context.md).
2. `extract-context-item-v1` in `apps/workflows/src/inngest/extract-context-item.ts` takes the event. With MCP Connect off it returns `disabled` before any step.
3. Step `start-context-item-extraction` calls `private.start_context_item_extraction`. The first delivery queues attempt 1 on the delivered event, plans the windows and claims the attempt for the Inngest run. The answer is ids and counts.
4. One step per window, `extract-context-window-<n>`, runs `runContextExtractionWindow` in `packages/application/src/context-item-extraction.ts`. It opens the window with `private.begin_context_extraction_window`, calls the model, grounds the answer and records it with `private.record_context_extraction_window`. The window text stays inside the step.
5. Step `complete-context-item-extraction` calls `private.complete_context_item_extraction`. The attempt becomes `extracted` and one `provena/context-brain.build.requested.v1` event is written for the Company Brain when a Company fact exists and for each Role Brain with a Role fact. `build-context-brain-v1` consumes both: the Company event builds the Company Brain and a Role event builds that Role's Brain. See [context-brain-builds.md](context-brain-builds.md).
6. After the retries are used, the failure handler calls `private.dead_letter_context_item_extraction` under the failed run's id.

## Components

| Layer                | File                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| Domain rules         | `packages/domain/src/context-item-extraction.ts`                                                             |
| Output contract      | `packages/contracts/src/context-item-extraction.ts`                                                          |
| Build event          | `packages/contracts/src/outbox-events.ts`                                                                    |
| Application commands | `packages/application/src/context-item-extraction.ts`                                                        |
| Store adapter        | `packages/database/src/context-item-extraction-repository.ts`                                                |
| Model adapter        | `packages/integrations/src/context-brain/openai-context-extraction.ts`                                       |
| Function and sweep   | `apps/workflows/src/inngest/extract-context-item.ts`, `apps/workflows/src/inngest/sweep-context-requests.ts` |
| Migration            | `supabase/migrations/20261129193058_context_item_extraction.sql`                                             |
| Database tests       | `supabase/tests/371_context_item_extraction.test.sql`                                                        |
| SQL and TS parity    | `scripts/database/context-item-extraction-catalogue.test.ts`                                                 |
| Fakes and fixtures   | `packages/testkit/src/context-brain-fakes.ts`, `packages/testkit/src/client-context-fixtures.ts`             |

## Data

| Table                                   | Holds                                                                                                                                  | Status                                                                           |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `app.context_item_extractions`          | One attempt per row: item, Company, Role, attempt number, its job run, pinned prompt version, window count and the counts of the read. | **status** `queued`, `extracting`, `extracted`, `extraction_failed`, `cancelled` |
| `app.context_item_extraction_windows`   | The windows planned for an attempt, with the AI run of the latest call and how many calls the window took.                             | **status** `pending`, `running`, `recorded`                                      |
| `app.context_facts`                     | A kept fact: scope, Role, section, subject, statement and the AI run that first produced it.                                           | **subject** `organisation`, `leadership`                                         |
| `app.context_fact_quotes`               | Up to five normalized quotes of a fact, each with its segment position.                                                                | none                                                                             |
| `app.context_extraction_daily_counters` | One row per Company with its UTC day and its model calls for the daily ceiling.                                                        | none                                                                             |

Each attempt has a job run of type `extract-context-item-v1`, lane `bulk`, subject `context_item_extraction`. `job_runs_context_item_extraction_shape_check` requires a request event on it and a claim token exactly while it is `processing`.

## Attempts and windows

- At most one attempt per item is live (`queued` or `extracting`) and at most one is `extracted`, by partial unique indexes. A retry never makes a second fact set.
- A failed or cancelled attempt has no facts. `private.end_context_item_extraction` deletes its quotes and facts in the transaction that ends it, cancels the still-processing AI run of any window and moves the job run to `failed`, `dead_lettered` or `cancelled`.
- `private.plan_context_extraction_windows` cuts the segments into windows of whole segments within the character budget `contextExtractionWindowMaximumCharacters`. The next window starts `contextExtractionWindowOverlapSegments` segments before the end of the last. More than `contextExtractionWindowsMaximum` windows ends the attempt as `item_too_large`.
- A window is called at most `contextExtractionWindowAttemptsMaximum` times. A call that never settled is cancelled when the next one begins.

## The model call

The prompt row `context_item_extraction` version 1 holds the template, the output schema, the model and the reasoning effort. `packages/integrations/src/context-brain/openai-context-extraction.ts` reads them from the row, sends one foreground Responses call with `store` off and no SDK retry, and refuses an effort other than `low`, `medium` or `high`. The item reaches the model only in the input, under `untrustedItem` and `untrustedTitle`, and the template says what those keys are. The answer must match `contextItemExtractionOutputSchema` in `packages/contracts/src/context-item-extraction.ts`, which is also the schema in the prompt row. Without `OPENAI_API_KEY` every window fails as `configuration_unavailable`. See [ai-platform.md](ai-platform.md).

Each call is an `ai_runs` row written by the begin door and settled by the record door, with the prompt version, the usage and the cost priced by `priceOpenAiRun`. `output_json` holds counts only. A call is settled and priced even when the attempt has moved on, because the provider charged it.

## What is kept

`groundContextExtractionWindow` in `packages/domain/src/context-item-extraction.ts` decides, and `private.context_extraction_fact_is_valid` checks the same rules again at the door.

| Rule            | Behaviour                                                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quote           | Kept only when its segment is inside the window and `contextQuoteAppearsInSegment` holds, with 12 to 600 characters once normalized. Stored normalized, never edited.        |
| Fact            | Dropped as `unquoted` when no quote is kept.                                                                                                                                 |
| Scope           | A Company fact names no Role and a Company section. A Role fact names a section of a Role Brain and a Role the model was given. A Role item may name only its own Role.      |
| Role reference  | The model sees `role_<n>` and the Role title. Code maps it back and rejects any other value. A Company item offers up to 25 Roles that are not archived.                     |
| Subject         | A fact only about a named person who is not leadership is `private_individual` and dropped.                                                                                  |
| Refused content | A statement that mentions age or gender or holds contact details is dropped, and so is a quote with contact details, by `contextBrainItemTextRefusal`. Counted as `refused`. |
| Merge           | One fact per scope, Role, section and lower-cased statement. Quotes are united up to five, across windows too, and each repeat is counted.                                   |

A Role archived while the call ran is the one exception: the door leaves out the facts of that Role when the item may name it, counts them as `scope` drops in the attempt and in the run's output, and the attempt goes on. Any other fact that fails the door's check, a Role of another Company included, ends the attempt as `context_extraction_facts_invalid` with nothing kept.

## Fence, lease and locks

The Inngest run id is stored on the job run when the attempt is claimed, with a lease of `contextExtractionLeaseSeconds` that each begin renews. A redelivery by the same run resumes. Another run gets `busy` while the lease lives and may take the attempt over after it lapses. A door called under a different run id answers `stale`.

Every door locks the item first (`for share`, or `for no key update` when it may queue an attempt), then the attempt, its job run, the window and the Company's counter row. A Member removal locks the item `for update`, so it waits for a door and a record never writes a fact for text that was just removed. An item that is no longer `complete` cancels the attempt as `item_unavailable`. The removal also ends a queued or running attempt of the item that way and deletes the item's facts and quotes, in the same transaction, so a call that returns afterwards answers `stale` and keeps nothing. A finished attempt row stays as the record of what ran.

## Spend

`private.begin_context_extraction_window` counts each call in `app.context_extraction_daily_counters`, locked for update, and refuses the call after `contextExtractionDailyCallCeilingPerCompany` in a UTC day. The attempt ends as `spend_ceiling_reached`. The sweep queues its next attempt on a later day. Function concurrency is four runs and two per Company.

## Failure, retry and the sweep

- A retryable provider failure is recorded, the window goes back to `pending` and the step throws so Inngest retries it. A failure that cannot be retried ends the attempt with the provider code.
- `private.dead_letter_context_item_extraction` ends a live attempt as `automatic_retries_exhausted` when the retries are used. An attempt another run holds is left alone.
- `private.retry_context_item_extraction` is a web door for any active Member. It queues the next attempt after a failed or cancelled one and writes one `context_item.extraction_retried` audit row. It has no caller.
- `private.requeue_context_item_extractions` is the third step of `sweep-context-requests-v1`. It queues attempt 1 for a complete item with none, writes another request event for an attempt stuck past its grace, and queues the next attempt after a `spend_ceiling_reached` failure of an earlier day.

## Content stays out of plumbing

Facts, quotes and item text are client text and count as personal data. They are stored only in `app.context_facts` and `app.context_fact_quotes` and returned by no door except the begin door to the step that reads the window. Events, step outputs, thrown messages, `ai_runs.output_json` and logs hold outcome names, ids and counts. `packages/testkit/test/context-item-extraction.test.ts` and `apps/workflows/src/inngest/extract-context-item.test.ts` check that planted personal data never leaves a command or a step.

## Invariants

- Every stored quote was found by position in the normalized text of its segment, inside the window, when it was written.
- A Role fact of a Role item names that item's Role, and a Role fact of a Company item names a Role of the Company that is not archived when it is stored.
- A redacted item has no fact and no quote.
- Every model call has one AI run, settled once with its cost.
- A door call is fenced by the run id on the job run.
- Facts belong to the attempt that wrote them and go with it when it fails.

## Known gaps

- A Member's removal and a client's deletion request delete the facts and quotes of an item and cancel its open extraction. A timed redaction cancels the open extraction but keeps the facts and quotes of finished ones, which the build input never reads again because it reads facts of complete items only. A Company deletion deletes the rest. See [client-context-retention.md](client-context-retention.md).
- No page or action calls the retry door, and no read door returns facts.
- No recorded evaluation measures how often a real model paraphrases a quote or follows text planted in an item.
